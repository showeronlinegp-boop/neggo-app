// Arma las listas de comprobantes de un artículo para el módulo RMA (fase 2): quién lo compró
// (tickets del PdV y ventas de Odoo) y de qué compra salió (órdenes de compra de Odoo e ingresos
// de mercadería de la app). Sin I/O: recibe lo leído y devuelve filas. Lo lee rmaOdooService.js.

const AR_OFFSET_MS = -3 * 60 * 60 * 1000;

function m2oId(v) {
    return Array.isArray(v) ? v[0] : v || null;
}

function m2oName(v) {
    return Array.isArray(v) ? v[1] : null;
}

/** '2026-11-26 21:56:03' (UTC de Odoo) o Date → '2026-11-26' en hora de Argentina. */
function fechaAr(v) {
    if (!v) return null;
    const d = v instanceof Date ? v : new Date(`${String(v).replace(' ', 'T')}Z`);
    if (Number.isNaN(d.getTime())) return null;
    return new Date(d.getTime() + AR_OFFSET_MS).toISOString().slice(0, 10);
}

/** '0001/2026/02648 (neggo - 000240)' → '0001/2026/02648' */
function limpiarFactura(nombre) {
    if (!nombre) return null;
    return String(nombre).replace(/\s*\(.*\)\s*$/, '').trim() || null;
}

function num(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
}

/**
 * Ventas de un artículo, una fila por comprobante (si el ticket tiene dos renglones del artículo se suman).
 *  posLineas: pos.order.line [{ order_id, qty, price_subtotal_incl, sale_order_origin_id }]
 *  posOrdenes: pos.order [{ id, name, pos_reference, date_order, partner_id, account_move }]
 *  ventaLineas: sale.order.line [{ order_id, product_uom_qty, price_total }]
 *  ventas: sale.order [{ id, name, date_order, partner_id, pos_order_count, invoice_ids }]
 *  facturas: { [account.move id]: nombre }
 *  ticketsDeVenta: { [sale.order id]: { nombre, factura } } ticket del PdV que cobró la venta
 * Una venta cobrada en el PdV aparece una sola vez: como ticket si el ticket trae el artículo; si el
 * ticket solo trae el «Anticipo (PdV)», como venta con el número y la factura del ticket (nota 292).
 */
function armarVentas({ posLineas = [], posOrdenes = [], ventaLineas = [], ventas = [], facturas = {}, ticketsDeVenta = {}, excluirPartners = [] }) {
    const filas = new Map();
    const ordenPos = new Map(posOrdenes.map((o) => [o.id, o]));
    const ventasCobradasEnPos = new Set();

    for (const l of posLineas) {
        const o = ordenPos.get(m2oId(l.order_id));
        if (!o) continue;
        const origen = m2oId(l.sale_order_origin_id);
        if (origen) ventasCobradasEnPos.add(origen);
        const clave = `pos-${o.id}`;
        const f = filas.get(clave) || {
            tipo: 'pos',
            odoo_id: o.id,
            nombre: o.name,
            referencia: o.pos_reference || null,
            fecha: fechaAr(o.date_order),
            fecha_hora: o.date_order,
            cliente: { id: m2oId(o.partner_id), nombre: m2oName(o.partner_id) },
            factura: limpiarFactura(m2oName(o.account_move)),
            cantidad: 0,
            total: 0,
        };
        f.cantidad += num(l.qty);
        f.total += num(l.price_subtotal_incl);
        filas.set(clave, f);
    }

    const venta = new Map(ventas.map((v) => [v.id, v]));
    for (const l of ventaLineas) {
        const v = venta.get(m2oId(l.order_id));
        if (!v) continue;
        if (ventasCobradasEnPos.has(v.id)) continue;
        const clave = `venta-${v.id}`;
        const facturaId = (v.invoice_ids || []).find((id) => facturas[id]);
        const ticket = ticketsDeVenta[v.id] || null;
        const f = filas.get(clave) || {
            tipo: 'venta',
            odoo_id: v.id,
            nombre: v.name,
            referencia: ticket ? ticket.nombre : null,
            fecha: fechaAr(v.date_order),
            fecha_hora: v.date_order,
            cliente: { id: m2oId(v.partner_id), nombre: m2oName(v.partner_id) },
            factura: facturaId ? limpiarFactura(facturas[facturaId]) : limpiarFactura(ticket && ticket.factura),
            cantidad: 0,
            total: 0,
        };
        f.cantidad += num(l.product_uom_qty);
        f.total += num(l.price_total);
        filas.set(clave, f);
    }

    return [...filas.values()]
        .filter((f) => !excluirPartners.includes(f.cliente.id) && f.cantidad > 0)
        .sort((a, b) => String(b.fecha_hora).localeCompare(String(a.fecha_hora)))
        .map(({ fecha_hora, ...f }) => ({ ...f, total: Math.round(f.total * 100) / 100 }));
}

/** Texto para filtrar la lista (cliente, número, ticket, factura). */
function coincideVenta(fila, q) {
    const term = String(q || '').trim().toLowerCase();
    if (!term) return true;
    return [fila.cliente.nombre, fila.nombre, fila.referencia, fila.factura]
        .some((s) => s && String(s).toLowerCase().includes(term));
}

/**
 * Compras de un artículo, una fila por orden de compra o por ingreso sin orden.
 *  ocLineas: purchase.order.line [{ order_id, product_qty, qty_received, price_unit }]
 *  ocs: purchase.order [{ id, name, date_order, date_approve, partner_id }]
 *  ingresos: filas de la app [{ id, fecha, comprobante_tipo, comprobante_numero, estado, supplier_id, supplier_name,
 *            odoo_purchase_order_id, cantidad, precio_unitario }]
 *  proveedorDePartner: { [odoo partner id]: { supplier_id, nombre } } (proveedor de la app que corresponde)
 * Si un ingreso apunta a una OC de la lista, se muestra una sola fila (la OC, con el ingreso adentro).
 */
function armarCompras({ ocLineas = [], ocs = [], ingresos = [], proveedorDePartner = {} }) {
    const filas = new Map();
    const oc = new Map(ocs.map((o) => [o.id, o]));

    for (const l of ocLineas) {
        const o = oc.get(m2oId(l.order_id));
        if (!o) continue;
        const partnerId = m2oId(o.partner_id);
        const mapa = proveedorDePartner[partnerId] || null;
        const clave = `oc-${o.id}`;
        const f = filas.get(clave) || {
            tipo: 'compra_odoo',
            ref_id: o.id,
            nombre: o.name,
            fecha: fechaAr(o.date_approve || o.date_order),
            proveedor: {
                supplier_id: mapa ? mapa.supplier_id : null,
                nombre: mapa ? mapa.nombre : m2oName(o.partner_id),
                odoo_partner_id: partnerId,
            },
            cantidad: 0,
            recibido: 0,
            precio: num(l.price_unit) || null,
            ingreso: null,
        };
        f.cantidad += num(l.product_qty);
        f.recibido += num(l.qty_received);
        filas.set(clave, f);
    }

    for (const i of ingresos) {
        const ocId = i.odoo_purchase_order_id || null;
        const enOc = ocId ? filas.get(`oc-${ocId}`) : null;
        const resumen = {
            id: i.id,
            comprobante: [i.comprobante_tipo, i.comprobante_numero].filter(Boolean).join(' '),
            numero: i.comprobante_numero || null,
            estado: i.estado,
        };
        if (enOc) {
            if (!enOc.ingreso) enOc.ingreso = resumen;
            if (!enOc.proveedor.supplier_id && i.supplier_id) enOc.proveedor = { ...enOc.proveedor, supplier_id: i.supplier_id, nombre: i.supplier_name || enOc.proveedor.nombre };
            continue;
        }
        const clave = `ingreso-${i.id}`;
        const f = filas.get(clave) || {
            tipo: 'ingreso_app',
            ref_id: i.id,
            nombre: `Ingreso #${i.id}`,
            fecha: fechaAr(i.fecha),
            proveedor: { supplier_id: i.supplier_id || null, nombre: i.supplier_name || null, odoo_partner_id: null },
            cantidad: 0,
            recibido: null,
            precio: num(i.precio_unitario) || null,
            ingreso: resumen,
        };
        f.cantidad += num(i.cantidad);
        filas.set(clave, f);
    }

    return [...filas.values()].sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
}

/**
 * La compra más probable: la más reciente anterior (o del mismo día) a la venta al cliente;
 * sin fecha de venta, la más reciente. Devuelve la clave `${tipo}-${ref_id}` o null.
 */
function compraSugerida(filas, fechaVenta) {
    if (!filas.length) return null;
    const candidata = fechaVenta ? filas.find((f) => f.fecha && f.fecha <= fechaVenta) : filas[0];
    return candidata ? `${candidata.tipo}-${candidata.ref_id}` : null;
}

module.exports = { fechaAr, limpiarFactura, armarVentas, coincideVenta, armarCompras, compraSugerida, m2oId, m2oName };
