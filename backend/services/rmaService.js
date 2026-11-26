// Garantías de clientes (módulo RMA, docs/plan-rma.md). Solo la base de la app: no escribe en Odoo.
// Reglas y validación en rmaCasos.js. Lee Odoo solo para buscar clientes.

const fs = require('fs');
const path = require('path');
const pool = require('../config/database');
const { callOdoo } = require('../config/odoo');
const reglas = require('./rmaCasos');

const SCHEMA = fs.readFileSync(path.join(__dirname, '..', 'sql', 'migrations', '072_rma.sql'), 'utf8');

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

class RmaError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

// Partner de Odoo para roturas internas: no es un cliente y no va en garantías
const PARTNER_ROTURAS = 1516;
const NOMBRES_EXCLUIDOS = ['rma', 'consumidor final'];

const SELECT = `
    SELECT c.*, u.username AS creado_por, opc.image_url, opc.active AS producto_activo,
           COALESCE(s.name, c.proveedor_nombre) AS proveedor
      FROM rma_casos c
      LEFT JOIN users u ON u.id = c.created_by
      LEFT JOIN suppliers s ON s.id = c.supplier_id
      LEFT JOIN odoo_products_cache opc ON opc.odoo_id = c.odoo_product_id AND opc.company = c.company`;

function formatear(r, ahora = new Date()) {
    const dias = reglas.diasDesde(r.estado_at, ahora);
    return {
        id: r.id,
        company: r.company,
        estado: r.estado,
        estado_at: r.estado_at,
        dias_en_estado: dias,
        puede_no_retirado: ['listo', 'rechazado'].includes(r.estado) && dias >= reglas.DIAS_NO_RETIRADO,
        accion_principal: reglas.accionPrincipal(r.estado),
        cliente: { odoo_partner_id: r.odoo_partner_id, nombre: r.cliente_nombre, telefono: r.cliente_telefono },
        producto: {
            odoo_product_id: r.odoo_product_id,
            nombre: r.producto_nombre,
            codigo: r.producto_codigo,
            image_url: r.image_url || null,
            activo: r.producto_activo,
        },
        cantidad: r.cantidad,
        numero_serie: r.numero_serie,
        motivo: r.motivo,
        motivo_detalle: r.motivo_detalle,
        comprobante_cliente: {
            tipo: r.cliente_doc_tipo,
            odoo_id: r.cliente_doc_odoo_id,
            nombre: r.cliente_doc_nombre,
            fecha: r.cliente_doc_fecha,
        },
        proveedor: {
            supplier_id: r.supplier_id,
            nombre: r.proveedor || null,
            doc_tipo: r.proveedor_doc_tipo,
            doc_nombre: r.proveedor_doc_nombre,
            remito: r.proveedor_remito,
            fecha: r.proveedor_doc_fecha,
        },
        resolucion: r.resolucion,
        derivado_at: r.derivado_at,
        recibido_at: r.recibido_at,
        entregado_at: r.entregado_at,
        nota: r.nota,
        creado_por: r.creado_por || null,
        created_at: r.created_at,
    };
}

// Chips de la bandeja
const GRUPOS = {
    abiertos: ['ingresado', 'en_proveedor', 'listo', 'rechazado', 'no_retirado'],
    ingresado: ['ingresado'],
    en_proveedor: ['en_proveedor'],
    listo: ['listo'],
    rechazado: ['rechazado'],
    no_retirado: ['no_retirado'],
    entregado: ['entregado'],
};

function filtros({ company, q } = {}, params) {
    const where = [];
    if (reglas.COMPANIES.includes(company)) {
        params.push(company);
        where.push(`c.company = $${params.length}`);
    }
    const term = String(q || '').trim();
    if (term) {
        const n = Number(term.replace(/^#/, ''));
        params.push(`%${term}%`);
        const like = `$${params.length}`;
        const porId = Number.isInteger(n) && n > 0 ? (params.push(n), ` OR c.id = $${params.length}`) : '';
        where.push(`(c.cliente_nombre ILIKE ${like} OR c.producto_nombre ILIKE ${like} OR c.producto_codigo ILIKE ${like}
                     OR c.numero_serie ILIKE ${like} OR c.cliente_doc_nombre ILIKE ${like} OR c.proveedor_remito ILIKE ${like}${porId})`);
    }
    return where;
}

/** Bandeja. grupo = abiertos | ingresado | en_proveedor | listo | rechazado | no_retirado | entregado */
async function listar({ grupo = 'abiertos', company, q } = {}, db = pool) {
    await ensureSchema(db);
    const estados = GRUPOS[grupo] || GRUPOS.abiertos;
    const params = [estados];
    const where = ['c.estado = ANY($1::text[])', ...filtros({ company, q }, params)];
    const orden = grupo === 'entregado' ? 'c.entregado_at DESC NULLS LAST, c.id DESC' : 'c.estado_at, c.id';
    const { rows } = await db.query(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY ${orden} LIMIT 300`, params);
    const ahora = new Date();
    return rows.map((r) => formatear(r, ahora));
}

/** Cuántos hay en cada chip (con los mismos filtros de empresa y búsqueda). */
async function contar({ company, q } = {}, db = pool) {
    await ensureSchema(db);
    const params = [];
    const where = filtros({ company, q }, params);
    const { rows } = await db.query(
        `SELECT c.estado, COUNT(*)::int AS n FROM rma_casos c ${where.length ? `WHERE ${where.join(' AND ')}` : ''} GROUP BY c.estado`, params);
    const out = Object.fromEntries(Object.keys(GRUPOS).map((g) => [g, 0]));
    for (const r of rows) {
        out[r.estado] = r.n;
        if (GRUPOS.abiertos.includes(r.estado)) out.abiertos += r.n;
    }
    return out;
}

async function fila(id, db, lock = false) {
    const n = Number(id);
    if (!Number.isInteger(n) || n <= 0) throw new RmaError('Caso inválido', 422);
    const { rows: [r] } = await db.query(`SELECT * FROM rma_casos WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [n]);
    if (!r) throw new RmaError('No existe ese caso', 404);
    return r;
}

async function uno(id, db = pool) {
    const { rows: [r] } = await db.query(`${SELECT} WHERE c.id = $1`, [id]);
    if (!r) throw new RmaError('No existe ese caso', 404);
    return formatear(r);
}

/** Detalle: el caso + su historial. */
async function detalle(id, db = pool) {
    await ensureSchema(db);
    const caso = await fila(id, db);
    const out = await uno(caso.id, db);
    const { rows } = await db.query(
        `SELECT e.id, e.estado_desde, e.estado_hasta, e.accion, e.nota, e.created_at, u.username AS usuario
           FROM rma_eventos e LEFT JOIN users u ON u.id = e.user_id
          WHERE e.caso_id = $1 ORDER BY e.created_at, e.id`, [caso.id]);
    out.eventos = rows;
    return out;
}

async function nombreProveedor(supplierId, db) {
    const { rows: [s] } = await db.query('SELECT name FROM suppliers WHERE id = $1', [supplierId]);
    if (!s) throw new RmaError('No existe ese proveedor', 422);
    return s.name;
}

async function crear(body, userId, db = pool) {
    const { value, error } = reglas.validarAlta(body);
    if (error) throw new RmaError(error, 422);
    await ensureSchema(db);
    const { rows: [prod] } = await db.query(
        'SELECT name, internal_ref FROM odoo_products_cache WHERE odoo_id = $1 AND company = $2', [value.odoo_product_id, value.company]);
    if (!prod) throw new RmaError(`Ese producto no está en el catálogo de ${value.company === 'neggo' ? 'Neggo' : 'Precompras'}`, 422);
    if (value.odoo_partner_id === PARTNER_ROTURAS) throw new RmaError('El cliente «RMA» es para roturas internas: elegí al cliente que lo trajo', 422);

    const campos = { ...value, producto_nombre: prod.name || `Producto ${value.odoo_product_id}`, producto_codigo: prod.internal_ref || null, created_by: userId || null };
    const cols = Object.keys(campos);
    const client = await db.connect();
    try {
        await client.query('BEGIN');
        const { rows: [r] } = await client.query(
            `INSERT INTO rma_casos (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
            cols.map((k) => campos[k]));
        await client.query(
            `INSERT INTO rma_eventos (caso_id, estado_desde, estado_hasta, accion, nota, user_id) VALUES ($1, NULL, 'ingresado', 'alta', NULL, $2)`,
            [r.id, userId || null]);
        await client.query('COMMIT');
        console.log(`📦 Garantía #${r.id} (${value.company}): ${campos.producto_nombre} de ${value.cliente_nombre}`);
        return await uno(r.id, db);
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
}

async function editar(id, body, db = pool) {
    await ensureSchema(db);
    const actual = await fila(id, db);
    const { value, error } = reglas.validarEdicion(actual.estado, body);
    if (error) throw new RmaError(error, 422);
    if (value.supplier_id) await nombreProveedor(value.supplier_id, db);
    const cols = Object.keys(value);
    await db.query(
        `UPDATE rma_casos SET ${cols.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = NOW() WHERE id = $1`,
        [actual.id, ...cols.map((k) => value[k])]);
    return detalle(actual.id, db);
}

/** Avanza (o corrige) el estado. En transacción con FOR UPDATE: dos clicks no avanzan dos veces. */
async function accion(id, nombre, body, user, db = pool) {
    await ensureSchema(db);
    const client = await db.connect();
    try {
        await client.query('BEGIN');
        const caso = await fila(id, client, true);
        let anterior = null;
        if (nombre === 'corregir') {
            const { rows: [ev] } = await client.query(
                `SELECT estado_desde FROM rma_eventos WHERE caso_id = $1 AND estado_hasta = $2 AND estado_desde IS NOT NULL
                  ORDER BY created_at DESC, id DESC LIMIT 1`, [caso.id, caso.estado]);
            anterior = ev ? ev.estado_desde : null;
        }
        const { value, error, status } = reglas.validarAccion(caso, nombre, body || {}, user?.role, { anterior });
        if (error) throw new RmaError(error, status);
        if (value.campos.supplier_id) await nombreProveedor(value.campos.supplier_id, client);

        const campos = { ...value.campos, estado: value.estado };
        const cols = Object.keys(campos);
        await client.query(
            `UPDATE rma_casos SET ${cols.map((k, i) => `${k} = $${i + 2}`).join(', ')}, estado_at = NOW(), updated_at = NOW() WHERE id = $1`,
            [caso.id, ...cols.map((k) => campos[k])]);
        await client.query(
            'INSERT INTO rma_eventos (caso_id, estado_desde, estado_hasta, accion, nota, user_id) VALUES ($1, $2, $3, $4, $5, $6)',
            [caso.id, caso.estado, value.estado, nombre, value.nota, user?.id || null]);
        await client.query('COMMIT');
        console.log(`✅ Garantía #${caso.id}: ${caso.estado} → ${value.estado} (${nombre})`);
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
    return detalle(id, db);
}

/** Borrar un caso cargado por error: solo admin y solo mientras no se derivó. */
async function borrar(id, user, db = pool) {
    await ensureSchema(db);
    if (user?.role !== 'admin') throw new RmaError('Solo un administrador puede borrar un caso', 403);
    const actual = await fila(id, db);
    if (actual.estado !== 'ingresado') throw new RmaError('Solo se borra un caso que todavía no se le dio al proveedor', 409);
    await db.query('DELETE FROM rma_casos WHERE id = $1', [actual.id]);
    console.log(`⚠️ Garantía #${actual.id} borrada por ${user.username}`);
    return { id: actual.id };
}

/** Productos del catálogo de la empresa (incluye archivados: pudo venderse antes de archivarlo). */
async function buscarProductos(company, q, db = pool) {
    const term = String(q || '').trim();
    if (term.length < 2) return [];
    if (!reglas.COMPANIES.includes(company)) throw new RmaError('Empresa inválida', 422);
    const { rows } = await db.query(
        `SELECT odoo_id, name, internal_ref, barcode, image_url, active
           FROM odoo_products_cache
          WHERE company = $1 AND (name ILIKE $2 OR internal_ref ILIKE $2 OR barcode = $3)
          ORDER BY (barcode = $3) DESC, active DESC, name
          LIMIT 20`, [company, `%${term}%`, term]);
    return rows;
}

/** Clientes de Odoo por nombre, teléfono o CUIT (sin el partner de roturas ni Consumidor final). */
async function buscarClientes(q) {
    const term = String(q || '').trim();
    if (term.length < 2) return [];
    const rows = await callOdoo('res.partner', 'search_read', [[
        ['active', '=', true], ['id', '!=', PARTNER_ROTURAS],
        '|', '|', ['name', 'ilike', term], ['phone', 'ilike', term], ['vat', 'ilike', term],
    ]], { fields: ['id', 'name', 'phone', 'city'], limit: 20, order: 'name asc' });
    return (rows || [])
        .filter((p) => !NOMBRES_EXCLUIDOS.includes(String(p.name || '').trim().toLowerCase()))
        .slice(0, 15)
        .map((p) => ({ id: p.id, nombre: p.name, telefono: p.phone || null, ciudad: p.city || null }));
}

module.exports = {
    ensureSchema, listar, contar, detalle, crear, editar, accion, borrar, buscarProductos, buscarClientes, RmaError,
};
