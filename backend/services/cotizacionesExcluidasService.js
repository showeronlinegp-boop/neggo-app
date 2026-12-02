// Cotizaciones de Preventas que no se suman en Pedidos por proveedor (nota 291).
// Se marcan desde /preventas/cotizaciones. Solo vive en la app: no toca Odoo.

const fs = require('fs');
const path = require('path');
const pool = require('../config/database');

const MIGRACION = fs.readFileSync(path.join(__dirname, '..', 'sql', 'migrations', '073_cotizaciones_excluidas.sql'), 'utf8');
let schemaReady = null;

function ensureSchema() {
    if (!schemaReady) {
        schemaReady = pool.query(MIGRACION).catch((err) => {
            schemaReady = null;
            throw err;
        });
    }
    return schemaReady;
}

/** Ids de sale.order (Preventas) que quedaron fuera de Pedidos por proveedor. */
async function listarExcluidas() {
    await ensureSchema();
    const { rows } = await pool.query('SELECT odoo_order_id FROM cotizaciones_excluidas');
    return new Set(rows.map(r => Number(r.odoo_order_id)));
}

/**
 * Saca (excluir=true) o vuelve a sumar (excluir=false) una cotización.
 * @returns {Promise<boolean>} el estado final: true = fuera de Pedidos por proveedor
 */
async function marcarExcluida(odooOrderId, excluir, { orderName = null, userId = null } = {}) {
    const id = Number(odooOrderId);
    if (!Number.isInteger(id) || id <= 0) {
        const err = new Error('Cotización inválida');
        err.statusCode = 400;
        throw err;
    }
    await ensureSchema();
    if (excluir) {
        await pool.query(
            `INSERT INTO cotizaciones_excluidas (odoo_order_id, order_name, excluded_by)
             VALUES ($1, $2, $3)
             ON CONFLICT (odoo_order_id) DO NOTHING`,
            [id, orderName ? String(orderName).slice(0, 64) : null, userId || null]
        );
    } else {
        await pool.query('DELETE FROM cotizaciones_excluidas WHERE odoo_order_id = $1', [id]);
    }
    return !!excluir;
}

/** Marca cada cotización con `excluida` (no filtra). */
function marcarCotizaciones(quotations, excluidas) {
    return (quotations || []).map(q => ({ ...q, excluida: excluidas.has(Number(q.id)) }));
}

/** Deja solo las cotizaciones que se suman en Pedidos por proveedor. */
function sinExcluidas(quotations, excluidas) {
    return (quotations || []).filter(q => !excluidas.has(Number(q.id)));
}

module.exports = { listarExcluidas, marcarExcluida, marcarCotizaciones, sinExcluidas };
