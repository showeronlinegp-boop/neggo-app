// Corrección masiva de precios y costos en Odoo (nota 271).
// Cada tanda (lote) guarda los valores de antes de cada producto y se escribe en Odoo de a uno,
// en segundo plano (miles de productos tardan más que el tiempo de espera de nginx). La pantalla
// consulta el avance. Deshacer vuelve a escribir los valores de antes; solo la última tanda
// de cada empresa, para no pisar una corrección más nueva sobre los mismos productos.
// Cálculo y validación en preciosMasivos.js.

const fs = require('fs');
const path = require('path');
const pool = require('../config/database');
const odooService = require('./odooService');
const { validar, calcular } = require('./preciosMasivos');

const SCHEMA = fs.readFileSync(path.join(__dirname, '..', 'sql', 'migrations', '071_precios_masivos.sql'), 'utf8');

let schemaReady = null;
function ensureSchema(db = pool) {
    if (!schemaReady) {
        schemaReady = db.query(SCHEMA).catch((err) => {
            schemaReady = null;
            throw err;
        });
    }
    return schemaReady;
}

class PreciosMasivosError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

// Lotes que este proceso está escribiendo ahora (si el backend se reinicia, se retoman al consultar)
const corriendo = new Set();

async function filasDeCache(company, ids) {
    const { rows } = await pool.query(
        `SELECT odoo_id, name, internal_ref, standard_price, list_price
           FROM odoo_products_cache
          WHERE company = $1 AND odoo_id = ANY($2::int[])
          ORDER BY name`,
        [company, ids]
    );
    return rows;
}

function armar(body) {
    const { error, value } = validar(body);
    if (error) throw new PreciosMasivosError(error);
    return value;
}

// Resumen para el cartel de confirmación: cuántos cambian, cuántos quedan por debajo del costo
async function previsualizar(body) {
    await ensureSchema();
    const params = armar(body);
    const filas = await filasDeCache(params.company, params.odoo_ids);
    const calc = filas.map(f => calcular(f, params));
    const cambian = calc.filter(c => c.cambia);
    return {
        tildados: params.odoo_ids.length,
        encontrados: filas.length,
        cambian: cambian.length,
        sin_cambio: calc.length - cambian.length,
        bajo_costo: cambian.filter(c => c.bajo_costo).length,
        ejemplos: cambian.slice(0, 5),
    };
}

async function aplicar(body, userId) {
    await ensureSchema();
    const params = armar(body);
    const filas = await filasDeCache(params.company, params.odoo_ids);
    const cambian = filas.map(f => calcular(f, params)).filter(c => c.cambia);
    if (cambian.length === 0) throw new PreciosMasivosError('Con esos valores ningún producto cambia');

    const client = await pool.connect();
    let loteId;
    try {
        await client.query('BEGIN');
        const { rows: abiertos } = await client.query(
            `SELECT id FROM precios_masivos_lotes
              WHERE company = $1 AND estado IN ('en_curso', 'deshaciendo') FOR UPDATE`,
            [params.company]
        );
        if (abiertos.length) throw new PreciosMasivosError('Hay otra corrección escribiéndose en Odoo para esta empresa: esperá a que termine', 409);

        const { rows } = await client.query(
            `INSERT INTO precios_masivos_lotes (company, costo_pct, precio_pct, redondeo, total, created_by)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
            [params.company, params.costo_pct, params.precio_pct, params.redondeo, cambian.length, userId || null]
        );
        loteId = rows[0].id;
        await client.query(
            `INSERT INTO precios_masivos_items
                 (lote_id, odoo_id, nombre, ref, costo_antes, costo_nuevo, precio_antes, precio_nuevo)
             SELECT $1, x.odoo_id, x.nombre, x.ref, x.costo_antes, x.costo_nuevo, x.precio_antes, x.precio_nuevo
               FROM jsonb_to_recordset($2::jsonb) AS x(odoo_id int, nombre text, ref text,
                    costo_antes numeric, costo_nuevo numeric, precio_antes numeric, precio_nuevo numeric)`,
            [loteId, JSON.stringify(cambian)]
        );
        await client.query('COMMIT');
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }

    console.log(`📦 Corrección masiva #${loteId} [${params.company}]: ${cambian.length} productos (costo ${params.costo_pct ?? '—'}%, precio ${params.precio_pct ?? '—'}%, redondeo ${params.redondeo})`);
    procesar(loteId);
    return obtener(loteId);
}

// Escribe en Odoo los ítems que faltan del lote (aplicar o deshacer, según el estado del lote)
function procesar(loteId) {
    if (corriendo.has(loteId)) return;
    corriendo.add(loteId);
    procesarLote(loteId)
        .catch(err => console.error(`❌ Corrección masiva #${loteId}: ${err.message}`))
        .finally(() => corriendo.delete(loteId));
}

async function procesarLote(loteId) {
    const { rows: [lote] } = await pool.query(`SELECT id, company, estado FROM precios_masivos_lotes WHERE id = $1`, [loteId]);
    if (!lote || !['en_curso', 'deshaciendo'].includes(lote.estado)) return;
    const deshaciendo = lote.estado === 'deshaciendo';

    const { rows: items } = await pool.query(
        `SELECT * FROM precios_masivos_items WHERE lote_id = $1 AND estado = $2 ORDER BY id`,
        [loteId, deshaciendo ? 'ok' : 'pendiente']
    );
    let errores = 0;
    for (const it of items) {
        // Al deshacer se escriben los valores de antes, solo de los campos que se habían cambiado
        const costo = it.costo_nuevo == null ? null : (deshaciendo ? it.costo_antes : it.costo_nuevo);
        const precio = it.precio_nuevo == null ? null : (deshaciendo ? it.precio_antes : it.precio_nuevo);
        try {
            await odooService.writeProductPrices(it.odoo_id, { standard_price: costo, list_price: precio }, lote.company);
            await pool.query(
                `UPDATE odoo_products_cache
                    SET standard_price = COALESCE($1, standard_price), list_price = COALESCE($2, list_price)
                  WHERE odoo_id = $3 AND company = $4`,
                [costo, precio, it.odoo_id, lote.company]
            );
            await pool.query(`UPDATE precios_masivos_items SET estado = $1, error = NULL WHERE id = $2`,
                [deshaciendo ? 'deshecho' : 'ok', it.id]);
        } catch (err) {
            errores++;
            console.error(`❌ Corrección masiva #${loteId}: producto ${it.odoo_id} — ${err.message}`);
            await pool.query(`UPDATE precios_masivos_items SET estado = $1, error = $2 WHERE id = $3`,
                [deshaciendo ? 'error_deshacer' : 'error', String(err.message).slice(0, 500), it.id]);
        }
    }

    await pool.query(
        deshaciendo
            ? `UPDATE precios_masivos_lotes SET estado = 'deshecho', deshecho_at = NOW() WHERE id = $1`
            : `UPDATE precios_masivos_lotes SET estado = 'aplicado', terminado_at = NOW() WHERE id = $1`,
        [loteId]
    );
    const que = deshaciendo ? 'deshecha' : 'aplicada';
    console.log(`${errores ? '⚠️' : '✅'} Corrección masiva #${loteId} ${que}: ${items.length - errores} bien, ${errores} con error`);
}

const SELECT_LOTE = `
    SELECT l.*, COALESCE(u.display_name, u.username) AS creado_por,
           COUNT(i.id) FILTER (WHERE i.estado = 'pendiente')::int       AS pendientes,
           COUNT(i.id) FILTER (WHERE i.estado = 'ok')::int              AS ok,
           COUNT(i.id) FILTER (WHERE i.estado = 'error')::int           AS errores,
           COUNT(i.id) FILTER (WHERE i.estado = 'deshecho')::int        AS deshechos,
           COUNT(i.id) FILTER (WHERE i.estado = 'error_deshacer')::int  AS errores_deshacer
      FROM precios_masivos_lotes l
      LEFT JOIN users u ON u.id = l.created_by
      LEFT JOIN precios_masivos_items i ON i.lote_id = l.id`;

// Si el backend se reinició a mitad de una tanda, se retoma al consultarla
function retomar(lotes) {
    for (const l of lotes) {
        if (['en_curso', 'deshaciendo'].includes(l.estado) && !corriendo.has(l.id)) procesar(l.id);
    }
}

async function ultimoAplicadoId(company) {
    const { rows } = await pool.query(
        `SELECT id FROM precios_masivos_lotes WHERE company = $1 AND estado <> 'deshecho'
          ORDER BY created_at DESC, id DESC LIMIT 1`,
        [company]
    );
    return rows[0]?.id || null;
}

async function listar(company) {
    await ensureSchema();
    if (!['neggo', 'preventas'].includes(company)) throw new PreciosMasivosError('Empresa inválida');
    const { rows } = await pool.query(
        `${SELECT_LOTE} WHERE l.company = $1 GROUP BY l.id, u.display_name, u.username ORDER BY l.created_at DESC, l.id DESC LIMIT 30`,
        [company]
    );
    retomar(rows);
    const ultimo = await ultimoAplicadoId(company);
    return rows.map(l => ({ ...l, se_puede_deshacer: l.id === ultimo && l.estado === 'aplicado' }));
}

async function obtener(loteId) {
    await ensureSchema();
    const { rows: [lote] } = await pool.query(`${SELECT_LOTE} WHERE l.id = $1 GROUP BY l.id, u.display_name, u.username`, [loteId]);
    if (!lote) throw new PreciosMasivosError('No se encontró esa corrección', 404);
    retomar([lote]);
    const { rows: items } = await pool.query(
        `SELECT odoo_id, nombre, ref, costo_antes, costo_nuevo, precio_antes, precio_nuevo, estado, error
           FROM precios_masivos_items WHERE lote_id = $1 ORDER BY (estado LIKE 'error%') DESC, nombre LIMIT 500`,
        [loteId]
    );
    const ultimo = await ultimoAplicadoId(lote.company);
    return { ...lote, se_puede_deshacer: lote.id === ultimo && lote.estado === 'aplicado', items };
}

async function deshacer(loteId, userId) {
    await ensureSchema();
    const { rows: [lote] } = await pool.query(`SELECT id, company, estado FROM precios_masivos_lotes WHERE id = $1`, [loteId]);
    if (!lote) throw new PreciosMasivosError('No se encontró esa corrección', 404);
    if (lote.estado !== 'aplicado') throw new PreciosMasivosError('Esa corrección no se puede deshacer ahora (está escribiéndose o ya se deshizo)', 409);
    if (await ultimoAplicadoId(lote.company) !== lote.id) {
        throw new PreciosMasivosError('Solo se puede deshacer la última corrección: hay una más nueva que habría que deshacer antes', 409);
    }
    const { rowCount } = await pool.query(
        `UPDATE precios_masivos_lotes SET estado = 'deshaciendo', deshecho_by = $2 WHERE id = $1 AND estado = 'aplicado'`,
        [loteId, userId || null]
    );
    if (!rowCount) throw new PreciosMasivosError('Esa corrección ya se está deshaciendo', 409);
    console.log(`📦 Deshaciendo corrección masiva #${loteId} [${lote.company}]`);
    procesar(loteId);
    return obtener(loteId);
}

module.exports = { ensureSchema, previsualizar, aplicar, listar, obtener, deshacer, PreciosMasivosError };
