// Comprobantes por artículo para el módulo RMA (fase 2). SOLO LECTURA de Odoo y de los ingresos de la app.
//  - ventasDeArticulo: quién compró el artículo (tickets del PdV + ventas confirmadas), para elegir la boleta del cliente
//  - comprasDeArticulo: de qué compra salió (órdenes de compra de Odoo + ingresos de mercadería de la app)
//  - leerVenta / leerCompra: releen el comprobante elegido para guardar número y fecha sin confiar en el navegador
// El armado de filas (sin I/O) está en rmaComprobantes.js.

const pool = require('../config/database');
const { callOdoo, getCompanyIds } = require('../config/odoo');
const armado = require('./rmaComprobantes');

const POS_STATES = ['paid', 'done', 'invoiced'];
const OC_STATES = ['purchase', 'done'];
const PARTNER_ROTURAS = 1516; // cliente «RMA» de Odoo: roturas internas
const DIAS_VENTAS = 730;
const LIMITE_LINEAS = 300;

class ComprobanteError extends Error {
    constructor(message, status = 422) {
        super(message);
        this.status = status;
    }
}

async function companyId(company) {
    const ids = await getCompanyIds();
    const id = ids[company];
    if (!id) throw new ComprobanteError('Empresa inválida');
    return id;
}

function desdeOdoo(dias) {
    const d = new Date(Date.now() - dias * 86400000);
    return d.toISOString().slice(0, 19).replace('T', ' ');
}

async function leerPorIds(model, ids, fields, ctx) {
    const unicos = [...new Set(ids.filter(Boolean))];
    if (!unicos.length) return [];
    return callOdoo(model, 'read', [unicos, fields], ctx);
}

/**
 * Ventas cobradas en el PdV cuyo ticket no trae el artículo (se cobró el «Anticipo (PdV)», nota 292):
 * número y factura del ticket para la fila de la venta. → { [sale.order id]: { nombre, factura } }
 */
async function ticketsDeVentas(ventas, posLineas, ctx) {
    const conTicket = new Set(posLineas.map((l) => armado.m2oId(l.sale_order_origin_id)).filter(Boolean));
    const ids = ventas.filter((v) => (v.pos_order_count || 0) > 0 && !conTicket.has(v.id)).map((v) => v.id);
    if (!ids.length) return {};
    const lineas = await callOdoo('pos.order.line', 'search_read', [[['sale_order_origin_id', 'in', ids]]],
        { fields: ['order_id', 'sale_order_origin_id'], ...ctx });
    const tickets = await leerPorIds('pos.order', lineas.map((l) => armado.m2oId(l.order_id)), ['id', 'name', 'account_move', 'state'], ctx);
    const ticket = new Map(tickets.filter((t) => t.state !== 'cancel').map((t) => [t.id, t]));
    const out = {};
    for (const l of lineas) {
        const t = ticket.get(armado.m2oId(l.order_id));
        const vid = armado.m2oId(l.sale_order_origin_id);
        if (t && vid && !out[vid]) out[vid] = { nombre: t.name, factura: armado.m2oName(t.account_move) || null };
    }
    return out;
}

/**
 * Ventas del artículo en la empresa (últimos 2 años), una fila por comprobante.
 * partnerId acota a un cliente; q filtra por cliente, número, ticket o factura.
 */
async function ventasDeArticulo({ company, productId, partnerId = null, q = '' }) {
    const pid = Number(productId);
    if (!Number.isInteger(pid) || pid <= 0) throw new ComprobanteError('Elegí el producto');
    const cid = await companyId(company);
    const ctx = { context: { allowed_company_ids: [cid] } };
    const desde = desdeOdoo(DIAS_VENTAS);
    const porCliente = partnerId ? [['order_id.partner_id', '=', Number(partnerId)]] : [];

    const [posLineas, ventaLineas] = await Promise.all([
        callOdoo('pos.order.line', 'search_read', [[
            ['product_id', '=', pid], ['order_id.company_id', '=', cid], ['order_id.state', 'in', POS_STATES],
            ['order_id.date_order', '>=', desde], ...porCliente,
        ]], { fields: ['order_id', 'qty', 'price_subtotal_incl', 'sale_order_origin_id'], limit: LIMITE_LINEAS, order: 'id desc', ...ctx }),
        callOdoo('sale.order.line', 'search_read', [[
            ['product_id', '=', pid], ['order_id.company_id', '=', cid], ['order_id.state', '=', 'sale'],
            ['order_id.date_order', '>=', desde], ...porCliente,
        ]], { fields: ['order_id', 'product_uom_qty', 'price_total'], limit: LIMITE_LINEAS, order: 'id desc', ...ctx }),
    ]);

    const [posOrdenes, ventas] = await Promise.all([
        leerPorIds('pos.order', posLineas.map((l) => armado.m2oId(l.order_id)),
            ['id', 'name', 'pos_reference', 'date_order', 'partner_id', 'account_move'], ctx),
        leerPorIds('sale.order', ventaLineas.map((l) => armado.m2oId(l.order_id)),
            ['id', 'name', 'date_order', 'partner_id', 'pos_order_count', 'invoice_ids'], ctx),
    ]);
    const facturaIds = ventas.flatMap((v) => v.invoice_ids || []);
    const facturas = {};
    if (facturaIds.length) {
        const movs = await leerPorIds('account.move', facturaIds, ['id', 'name', 'state'], ctx);
        for (const m of movs) if (m.state !== 'cancel' && m.name && m.name !== '/') facturas[m.id] = m.name;
    }

    const ticketsDeVenta = await ticketsDeVentas(ventas, posLineas, ctx);

    const filas = armado.armarVentas({ posLineas, posOrdenes, ventaLineas, ventas, facturas, ticketsDeVenta, excluirPartners: [PARTNER_ROTURAS] });
    return filas.filter((f) => armado.coincideVenta(f, q)).slice(0, 60);
}

/** Proveedor de la app que corresponde a cada partner de Odoo (por los ingresos o por el nombre). */
async function proveedoresDePartners(partners, db = pool) {
    const out = {};
    const ids = Object.keys(partners).map(Number);
    if (!ids.length) return out;
    const { rows: porIngreso } = await db.query(
        `SELECT im.odoo_partner_id, im.supplier_id, s.name, COUNT(*)::int AS n
           FROM ingreso_mercaderia im JOIN suppliers s ON s.id = im.supplier_id
          WHERE im.odoo_partner_id = ANY($1::int[])
          GROUP BY 1, 2, 3 ORDER BY n DESC`, [ids]);
    for (const r of porIngreso) if (!out[r.odoo_partner_id]) out[r.odoo_partner_id] = { supplier_id: r.supplier_id, nombre: r.name };
    const faltan = ids.filter((id) => !out[id] && partners[id]);
    if (faltan.length) {
        const nombres = faltan.map((id) => String(partners[id]).trim().toLowerCase());
        const { rows } = await db.query(
            `SELECT id, name, lower(name) AS n1, lower(odoo_vendor_name) AS n2 FROM suppliers
              WHERE lower(name) = ANY($1::text[]) OR lower(odoo_vendor_name) = ANY($1::text[])
              ORDER BY active DESC, id`, [nombres]);
        for (const id of faltan) {
            const n = String(partners[id]).trim().toLowerCase();
            const s = rows.find((r) => r.n2 === n) || rows.find((r) => r.n1 === n);
            if (s) out[id] = { supplier_id: s.id, nombre: s.name };
        }
    }
    return out;
}

/** Ingresos de mercadería de la app que trajeron el artículo (columnas según la empresa). */
async function ingresosDeArticulo(company, productId, db = pool) {
    const preventas = company === 'preventas';
    const { rows } = await db.query(
        `SELECT im.id, COALESCE(im.confirmed_at, im.created_at) AS fecha, im.comprobante_tipo, im.comprobante_numero, im.estado,
                im.supplier_id, s.name AS supplier_name,
                ${preventas ? 'im.odoo_purchase_order_id_preventas' : 'im.odoo_purchase_order_id'} AS odoo_purchase_order_id,
                SUM(ii.cantidad)::int AS cantidad, MAX(ii.precio_unitario) AS precio_unitario
           FROM ingreso_items ii
           JOIN ingreso_mercaderia im ON im.id = ii.ingreso_id
           LEFT JOIN suppliers s ON s.id = im.supplier_id
          WHERE COALESCE(ii.estado_item, '') <> 'rejected'
            AND ${preventas
        ? `(ii.preventas_product_id = $1 OR (ii.odoo_company = 'preventas' AND ii.odoo_product_id = $1))`
        : `ii.odoo_product_id = $1 AND COALESCE(ii.odoo_company, 'neggo') = 'neggo'`}
          GROUP BY im.id, s.name
          ORDER BY fecha DESC
          LIMIT 60`, [productId]);
    return rows;
}

/**
 * Compras del artículo: OC confirmadas de Odoo + ingresos de la app. fechaVenta (YYYY-MM-DD) elige la sugerida.
 * Devuelve { filas, sugerida } (sugerida = `${tipo}-${ref_id}`).
 */
async function comprasDeArticulo({ company, productId, fechaVenta = null }, db = pool) {
    const pid = Number(productId);
    if (!Number.isInteger(pid) || pid <= 0) throw new ComprobanteError('Elegí el producto');
    const cid = await companyId(company);
    const ctx = { context: { allowed_company_ids: [cid] } };

    const [ocLineas, ingresos] = await Promise.all([
        callOdoo('purchase.order.line', 'search_read', [[
            ['product_id', '=', pid], ['order_id.company_id', '=', cid], ['order_id.state', 'in', OC_STATES],
        ]], { fields: ['order_id', 'product_qty', 'qty_received', 'price_unit'], limit: LIMITE_LINEAS, order: 'id desc', ...ctx }),
        ingresosDeArticulo(company, pid, db),
    ]);
    const ocs = await leerPorIds('purchase.order', ocLineas.map((l) => armado.m2oId(l.order_id)),
        ['id', 'name', 'date_order', 'date_approve', 'partner_id'], ctx);
    const partners = {};
    for (const o of ocs) if (armado.m2oId(o.partner_id)) partners[armado.m2oId(o.partner_id)] = armado.m2oName(o.partner_id);
    const proveedorDePartner = await proveedoresDePartners(partners, db);

    const filas = armado.armarCompras({ ocLineas, ocs, ingresos, proveedorDePartner }).slice(0, 60);
    return { filas, sugerida: armado.compraSugerida(filas, fechaVenta) };
}

/** Relee un ticket o una venta elegida: verifica empresa y artículo. → { nombre, fecha, cliente } */
async function leerVenta(company, tipo, odooId, productId) {
    const cid = await companyId(company);
    const ctx = { context: { allowed_company_ids: [cid] } };
    const id = Number(odooId);
    const model = tipo === 'pos' ? 'pos.order' : 'sale.order';
    const fields = tipo === 'pos' ? ['id', 'name', 'date_order', 'partner_id', 'company_id', 'account_move'] : ['id', 'name', 'date_order', 'partner_id', 'company_id', 'invoice_ids'];
    const [doc] = await callOdoo(model, 'search_read', [[['id', '=', id], ['company_id', '=', cid]]], { fields, limit: 1, ...ctx });
    if (!doc) throw new ComprobanteError('No encontré ese comprobante en Odoo para esa empresa');
    const lineModel = tipo === 'pos' ? 'pos.order.line' : 'sale.order.line';
    const tiene = await callOdoo(lineModel, 'search_count', [[['order_id', '=', id], ['product_id', '=', Number(productId)]]], ctx);
    if (!tiene) throw new ComprobanteError('Ese comprobante no tiene el producto del caso');
    let nombre = doc.name;
    if (tipo === 'pos' && armado.m2oName(doc.account_move)) nombre = `${doc.name} · Fact. ${armado.limpiarFactura(armado.m2oName(doc.account_move))}`;
    return {
        nombre: String(nombre).slice(0, 100),
        fecha: armado.fechaAr(doc.date_order),
        cliente: { id: armado.m2oId(doc.partner_id), nombre: armado.m2oName(doc.partner_id) },
    };
}

/** Relee una compra elegida (OC de Odoo o ingreso de la app). → { nombre, fecha, proveedor: { supplier_id, nombre, odoo_partner_id } } */
async function leerCompra(company, tipo, refId, productId, db = pool) {
    const id = Number(refId);
    if (tipo === 'ingreso_app') {
        const filas = await ingresosDeArticulo(company, Number(productId), db);
        const i = filas.find((f) => f.id === id);
        if (!i) throw new ComprobanteError('Ese ingreso no trajo el producto del caso');
        return {
            nombre: `Ingreso #${i.id}${i.comprobante_numero ? ` · ${i.comprobante_numero}` : ''}`.slice(0, 100),
            fecha: armado.fechaAr(i.fecha),
            proveedor: { supplier_id: i.supplier_id || null, nombre: i.supplier_name || null, odoo_partner_id: null },
        };
    }
    const cid = await companyId(company);
    const ctx = { context: { allowed_company_ids: [cid] } };
    const [oc] = await callOdoo('purchase.order', 'search_read', [[['id', '=', id], ['company_id', '=', cid]]],
        { fields: ['id', 'name', 'date_order', 'date_approve', 'partner_id'], limit: 1, ...ctx });
    if (!oc) throw new ComprobanteError('No encontré esa orden de compra en Odoo para esa empresa');
    const tiene = await callOdoo('purchase.order.line', 'search_count', [[['order_id', '=', id], ['product_id', '=', Number(productId)]]], ctx);
    if (!tiene) throw new ComprobanteError('Esa orden de compra no tiene el producto del caso');
    const partnerId = armado.m2oId(oc.partner_id);
    const mapa = (await proveedoresDePartners({ [partnerId]: armado.m2oName(oc.partner_id) }, db))[partnerId];
    return {
        nombre: oc.name,
        fecha: armado.fechaAr(oc.date_approve || oc.date_order),
        proveedor: { supplier_id: mapa ? mapa.supplier_id : null, nombre: mapa ? mapa.nombre : armado.m2oName(oc.partner_id), odoo_partner_id: partnerId },
    };
}

module.exports = { ventasDeArticulo, comprasDeArticulo, leerVenta, leerCompra, ComprobanteError };
