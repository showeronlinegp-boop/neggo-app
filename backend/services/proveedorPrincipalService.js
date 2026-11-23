// Proveedor principal de un producto de Neggo en Odoo (product.supplierinfo).
// Lo usan Ingreso (proveedor del comprobante) y Reposición › Armar pedido para los
// «Sin proveedor» (nota 254). El sync toma como principal el de menor sequence, así que el
// elegido queda primero y los que ya tenía pasan a alternativos.

const pool = require('../config/database');
const odoo = require('../config/odoo');

function depsPorDefecto() {
    return { callOdoo: odoo.callOdoo, getCompanyIds: odoo.getCompanyIds, query: (sql, params) => pool.query(sql, params) };
}

/** Contexto de Odoo de la empresa Neggo. */
async function contextoNeggo(deps) {
    const companyIds = await deps.getCompanyIds();
    const companyId = companyIds.neggo;
    if (!companyId) throw Object.assign(new Error('Company Neggo no encontrada'), { statusCode: 503 });
    return { companyId, ctx: { context: { allowed_company_ids: [companyId] } } };
}

/**
 * Contacto de Odoo con ese nombre EXACTO (sin distinguir mayúsculas).
 * Con 'ilike' (contiene) "ZLE" encontraba primero a la clienta "Yamii GonZLEz".
 */
async function buscarPartner(nombre, deps, ctx) {
    const limpio = String(nombre || '').trim();
    if (!limpio) throw Object.assign(new Error('Falta el proveedor'), { statusCode: 400 });
    const partners = await deps.callOdoo('res.partner', 'search_read',
        [[['name', '=ilike', limpio]]],
        { fields: ['id', 'name'], order: 'id asc', limit: 1, context: ctx.context }
    );
    if (!partners.length) {
        throw Object.assign(new Error(`No hay un contacto llamado exactamente "${limpio}" en Odoo Neggo`), { statusCode: 404 });
    }
    return { id: partners[0].id, name: partners[0].name };
}

/** Deja al partner como principal del producto. Devuelve si ya era proveedor. */
async function dejarPrincipal(odooId, partner, deps, { companyId, ctx }) {
    const { rows: [cache] } = await deps.query(
        `SELECT template_id FROM odoo_products_cache WHERE odoo_id = $1 AND company = 'neggo'`,
        [odooId]
    );
    let templateId = cache?.template_id;
    if (!templateId) {
        const [prod] = await deps.callOdoo('product.product', 'read', [[odooId], ['product_tmpl_id']], ctx);
        templateId = prod?.product_tmpl_id?.[0];
    }
    if (!templateId) throw Object.assign(new Error('No se pudo resolver el template del producto'), { statusCode: 500 });

    const existing = await deps.callOdoo('product.supplierinfo', 'search_read',
        [[['product_tmpl_id', '=', templateId], ['partner_id', '=', partner.id], ['company_id', '=', companyId]]],
        { fields: ['id'], context: ctx.context }
    );
    const otros = await deps.callOdoo('product.supplierinfo', 'search_read',
        [[['product_tmpl_id', '=', templateId]]],
        { fields: ['id', 'partner_id', 'sequence'], context: ctx.context }
    );
    const ownIds = new Set(existing.map(e => e.id));
    const ajenos = otros.filter(o => !ownIds.has(o.id));
    // Sequence estrictamente menor que la de los demás para quedar primero
    const sequence = ajenos.length ? Math.min(...ajenos.map(o => o.sequence ?? 1)) - 1 : 1;

    const yaExistia = existing.length > 0;
    if (!yaExistia) {
        await deps.callOdoo('product.supplierinfo', 'create',
            [{ product_tmpl_id: templateId, partner_id: partner.id, price: 0, min_qty: 0, company_id: companyId, sequence }],
            ctx
        );
    } else if (ajenos.length) {
        await deps.callOdoo('product.supplierinfo', 'write', [existing.map(e => e.id), { sequence }], ctx);
    }
    if (ajenos.length) {
        const alternativos = [...new Set(ajenos.map(o => o.partner_id?.[1]).filter(Boolean))].join(', ');
        console.log(`📦 Producto Odoo ${odooId}: "${partner.name}" pasa a principal; alternativos: ${alternativos}`);
    }

    // La caché local se actualiza ya, sin esperar el próximo sync
    await deps.query(
        `UPDATE odoo_products_cache SET vendor_name = $1 WHERE odoo_id = $2 AND company = 'neggo'`,
        [partner.name, odooId]
    );
    console.log(`✅ Proveedor "${partner.name}" asignado a producto Odoo ${odooId}${yaExistia ? ' (ya existía)' : ''}`);
    return { yaExistia };
}

/** Un producto (Ingreso). Devuelve { vendor_name, already_existed }. */
async function asignarProveedorPrincipal(odooId, proveedor, deps = depsPorDefecto()) {
    const contexto = await contextoNeggo(deps);
    const partner = await buscarPartner(proveedor, deps, contexto.ctx);
    const { yaExistia } = await dejarPrincipal(odooId, partner, deps, contexto);
    return { vendor_name: partner.name, already_existed: yaExistia };
}

/**
 * Varios productos al mismo proveedor (Reposición, nota 254). Uno que falla no frena al resto.
 * @returns {{ vendor_name, asignados: number[], errores: Array<{ odoo_id, error }> }}
 */
async function asignarProveedorALote(odooIds, proveedor, deps = depsPorDefecto()) {
    const ids = [...new Set((Array.isArray(odooIds) ? odooIds : []).map(Number))].filter(n => Number.isInteger(n) && n > 0);
    if (!ids.length) throw Object.assign(new Error('Elegí al menos un producto'), { statusCode: 400 });
    const contexto = await contextoNeggo(deps);
    const partner = await buscarPartner(proveedor, deps, contexto.ctx);
    const asignados = [];
    const errores = [];
    for (const id of ids) {
        try {
            await dejarPrincipal(id, partner, deps, contexto);
            asignados.push(id);
        } catch (err) {
            console.error(`❌ No se pudo asignar "${partner.name}" al producto Odoo ${id}:`, err.message);
            errores.push({ odoo_id: id, error: err.message });
        }
    }
    return { vendor_name: partner.name, asignados, errores };
}

module.exports = { asignarProveedorPrincipal, asignarProveedorALote };
