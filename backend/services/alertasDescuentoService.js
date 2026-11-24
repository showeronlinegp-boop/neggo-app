// Alertas por cambio de descuento del proveedor (nota 263)
//
// Las alertas de precio nacen cuando el scraper ve cambiar la lista del proveedor.
// Si lo que cambia es el descuento (Proveedores → editar), la lista queda igual y no
// se creaba ninguna alerta aunque el costo de Neggo cambiara. Acá, al guardar un
// descuento distinto, se compara el costo nuevo de cada producto habitual de Neggo
// con el costo que tiene Odoo y se crea una alerta pendiente si difiere ≥ 5 %.
//
// La alerta guarda old_price = new_price = lista actual: al aprobarla, approveAlert
// recalcula con el descuento vigente y escribe en Odoo como cualquier otra.

const pool = require('../config/database');
const { calculatePrices } = require('./rulesEngine');

const TIPO = 'discount_change';
const UMBRAL_PCT = 5;

/**
 * Arma las alertas a crear (función pura, sin base).
 * @param {Array} filas  - una por vínculo habitual de Neggo: supplier_product_id, name, raw_price,
 *                         source, odoo_product_id, odoo_name, standard_price, list_price,
 *                         discount_override, markup_neggo_override, ya_pendiente
 * @param {object} proveedor - { default_discount, markup_neggo, markup_preventas }
 * @returns {Array} [{ supplier_product_id, raw_price, pct_change, linked }]
 */
function armarAlertasDescuento(filas, proveedor, umbral = UMBRAL_PCT) {
    const porOferta = new Map();
    for (const f of filas) {
        const raw = Number(f.raw_price);
        const costoOdoo = Number(f.standard_price);
        if (!(raw > 0) || !(costoOdoo > 0)) continue;
        // Las copias de Odoo (source neggo) no llevan descuento
        if (f.source === 'neggo') continue;
        // Con descuento propio de la categoría, el del proveedor no lo toca
        if (f.discount_override != null) continue;
        // Si ya hay una alerta pendiente, al aprobarla se usa el descuento nuevo
        if (f.ya_pendiente) continue;

        const p = calculatePrices(
            { raw_price: raw, source: f.source },
            proveedor,
            { markup_neggo_override: f.markup_neggo_override },
            'neggo'
        );
        const pct = ((p.cost - costoOdoo) / costoOdoo) * 100;
        if (Math.abs(pct) < umbral) continue;

        const linked = {
            odoo_id: f.odoo_product_id,
            company: 'neggo',
            name: f.odoo_name,
            current_cost: f.standard_price,
            current_price: f.list_price,
        };
        const previa = porOferta.get(f.supplier_product_id);
        if (previa) {
            previa.linked.push(linked);
        } else {
            porOferta.set(f.supplier_product_id, {
                supplier_product_id: f.supplier_product_id,
                raw_price: raw,
                pct_change: Math.round(pct * 100) / 100,
                linked: [linked],
            });
        }
    }
    return [...porOferta.values()];
}

/**
 * Genera las alertas por descuento de un proveedor. Antes borra las pendientes del
 * mismo tipo de ese proveedor (quedaron viejas: se calcularon con otro descuento).
 * No escribe en Odoo.
 * @returns {Promise<number>} cantidad de alertas creadas
 */
async function generarAlertasPorDescuento(supplierId) {
    const { rows: prov } = await pool.query(
        'SELECT id, name, default_discount, markup_neggo, markup_preventas FROM suppliers WHERE id = $1',
        [supplierId]
    );
    if (prov.length === 0) return 0;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query(`
            DELETE FROM price_alerts pa
            USING supplier_products sp
            WHERE sp.id = pa.supplier_product_id AND sp.supplier_id = $1
              AND pa.alert_type = $2 AND pa.status = 'pending'
        `, [supplierId, TIPO]);

        const { rows: filas } = await client.query(`
            SELECT sp.id AS supplier_product_id, sp.name, sp.raw_price, sp.source,
                   pm.odoo_product_id, opc.name AS odoo_name, opc.standard_price, opc.list_price,
                   scr.discount_override, scr.markup_neggo_override,
                   EXISTS (
                       SELECT 1 FROM price_alerts pa
                       WHERE pa.supplier_product_id = sp.id
                         AND pa.status = 'pending' AND pa.company = 'neggo'
                   ) AS ya_pendiente
            FROM product_mappings pm
            JOIN supplier_products sp ON sp.id = pm.supplier_product_id
            JOIN odoo_products_cache opc
                 ON opc.odoo_id = pm.odoo_product_id AND opc.company = pm.odoo_company
            LEFT JOIN LATERAL (
                SELECT r.discount_override, r.markup_neggo_override
                FROM supplier_category_rules r
                WHERE r.supplier_id = sp.supplier_id
                  AND r.source_category = sp.source_category
                  AND r.active = true AND r.ignored = false
                LIMIT 1
            ) scr ON true
            WHERE sp.supplier_id = $1
              AND pm.odoo_company = 'neggo' AND pm.active = true AND pm.es_habitual = true
        `, [supplierId]);

        const alertas = armarAlertasDescuento(filas, prov[0]);
        for (const a of alertas) {
            await client.query(`
                INSERT INTO price_alerts
                    (supplier_product_id, alert_type, old_price, new_price, pct_change,
                     linked_odoo_products, company, status)
                VALUES ($1, $2, $3, $3, $4, $5, 'neggo', 'pending')
            `, [a.supplier_product_id, TIPO, a.raw_price, a.pct_change, JSON.stringify(a.linked)]);
        }
        await client.query('COMMIT');

        console.log(`🔔 Descuento de "${prov[0].name}" en ${prov[0].default_discount}%: ${alertas.length} alertas de costo creadas`);
        return alertas.length;
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
}

module.exports = { armarAlertasDescuento, generarAlertasPorDescuento, TIPO, UMBRAL_PCT };
