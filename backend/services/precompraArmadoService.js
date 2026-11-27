// Nota 274: qué parte de un pedido de Preventas ya entró en un ingreso.
// En Ingreso (pestaña Preventa) se tilda, por cotización, a qué cliente van las unidades que
// se separan para Precompra. Eso queda en ingreso_items.preventa_asignaciones; los vínculos
// manuales («Vincular cotización») quedan en preventa_links. Acá se cruzan las dos cosas con
// las líneas del pedido en Armado. Solo lectura: no escribe en Odoo.

const pool = require('../config/database');

const MAX_ASIGNACIONES = 200;

function entero(value) {
    const n = parseInt(value, 10);
    return Number.isFinite(n) ? n : 0;
}

/**
 * Limpia lo que manda la tarjeta de Preventa: une repetidos (misma cotización y producto),
 * descarta lo que no tiene cotización o cantidad y no deja pasar más que el tope.
 * Sin I/O.
 * @param {Array} raw — [{quotation_id, quotation_name, client, preventas_product_id, qty}]
 * @param {number|null} tope — unidades separadas para Precompra (null = sin tope)
 */
function normalizarAsignaciones(raw, tope = null) {
    if (!Array.isArray(raw)) return [];
    const porClave = new Map();
    for (const a of raw.slice(0, MAX_ASIGNACIONES)) {
        if (!a || typeof a !== 'object') continue;
        const quotationId = entero(a.quotation_id);
        const qty = entero(a.qty);
        if (quotationId <= 0 || qty <= 0) continue;
        const productId = entero(a.preventas_product_id) || null;
        const clave = `${quotationId}|${productId || ''}`;
        const prev = porClave.get(clave);
        if (prev) {
            prev.qty += qty;
            continue;
        }
        porClave.set(clave, {
            quotation_id: quotationId,
            quotation_name: a.quotation_name ? String(a.quotation_name).slice(0, 50) : null,
            client: a.client ? String(a.client).slice(0, 200) : null,
            preventas_product_id: productId,
            qty,
        });
    }
    return recortar([...porClave.values()], tope);
}

/** Deja la suma de qty en el tope, sacando de las últimas. Sin I/O. */
function recortar(asignaciones, tope) {
    if (tope == null) return asignaciones;
    let queda = Math.max(0, entero(tope));
    const out = [];
    for (const a of asignaciones) {
        const toma = Math.min(entero(a.qty), queda);
        if (toma <= 0) continue;
        out.push({ ...a, qty: toma });
        queda -= toma;
    }
    return out;
}

/**
 * Nota 276: reconstruye lo tildado en la tarjeta de Preventa cuando solo quedó el total
 * (renglones tildados antes de la nota 274). Repite lo que muestra la tarjeta al abrirla:
 * junta las líneas del mismo cliente, estado y producto, y reparte el total en orden.
 * Sin I/O.
 * @param {Array} cotizaciones — las de preventa-odoo-match para el renglón, en el mismo orden
 * @param {number} confirmado — preventa_qty_confirmed del renglón
 */
function asignacionesDesdeTarjeta(cotizaciones, confirmado) {
    const grupos = new Map();
    for (const c of cotizaciones || []) {
        const clave = c.product_id
            ? `${c.client || ''}|||${c.state}|||${c.product_id}`
            : `${c.client || ''}|||${c.state}|||__line_${c.line_id}`;
        if (!grupos.has(clave)) grupos.set(clave, []);
        grupos.get(clave).push(c);
    }
    let queda = Math.max(0, entero(confirmado));
    const out = [];
    for (const lineas of grupos.values()) {
        if (queda <= 0) break;
        const totalGrupo = lineas.reduce((s, l) => s + entero(l.quantity), 0);
        let delGrupo = Math.min(queda, totalGrupo);
        queda -= delGrupo;
        for (const l of lineas) {
            if (delGrupo <= 0) break;
            const toma = Math.min(delGrupo, entero(l.quantity));
            if (toma <= 0) continue;
            out.push({
                quotation_id: entero(l.quotation_id),
                quotation_name: l.quotation_name || null,
                client: l.client || null,
                preventas_product_id: entero(l.product_id) || null,
                qty: toma,
            });
            delGrupo -= toma;
        }
    }
    return normalizarAsignaciones(out);
}

/**
 * Lo que un renglón de ingreso asignó a cotizaciones. Los tildes de la tarjeta mandan;
 * si no hay, se usan los vínculos manuales ya repartidos (shares de capPreventaShares).
 * El tope es lo separado para Precompra en todo el código (puede estar en varios renglones).
 * Sin I/O.
 */
function asignacionesDeRenglon(item, shares, topeCodigo) {
    const tildes = Array.isArray(item.preventa_asignaciones) ? item.preventa_asignaciones : [];
    if (tildes.length > 0) return recortar(tildes.filter(a => entero(a.quotation_id) > 0), topeCodigo);
    return (shares || []).filter(l => entero(l.quotation_id) > 0 && entero(l.qty) > 0);
}

/**
 * Cruza las líneas de un pedido con lo asignado en ingresos. Si el producto está en varias
 * líneas, se llenan en orden. Sin I/O.
 * @param {Array<{id, odoo_product_id, qty_pedida}>} items
 * @param {Array<{product_id, qty, ingreso_id, comprobante, estado}>} asignaciones — de este pedido
 * @returns {{ porItem: Map<number, object>, resumen: object }}
 */
function cruzarLineas(items, asignaciones) {
    const quedan = new Map();
    for (const a of asignaciones || []) {
        if (!a.product_id || !(Number(a.qty) > 0)) continue;
        if (!quedan.has(a.product_id)) quedan.set(a.product_id, []);
        quedan.get(a.product_id).push({ ...a, queda: Number(a.qty) });
    }
    const porItem = new Map();
    const resumen = { n_lineas: 0, completas: 0, parciales: 0, sin_confirmar: 0, qty: 0, qty_pedida: 0 };
    const ordenados = [...(items || [])].sort((a, b) => a.id - b.id);
    for (const it of ordenados) {
        const pedida = Math.max(0, Number(it.qty_pedida) || 0);
        resumen.n_lineas += 1;
        resumen.qty_pedida += pedida;
        let qty = 0;
        let qtyConfirmada = 0;
        const ingresos = [];
        for (const a of quedan.get(it.odoo_product_id) || []) {
            if (qty >= pedida) break;
            if (a.queda <= 0) continue;
            const toma = Math.min(a.queda, pedida - qty);
            a.queda -= toma;
            qty += toma;
            if (a.estado === 'confirmado') qtyConfirmada += toma;
            if (!ingresos.some(i => i.ingreso_id === a.ingreso_id)) {
                ingresos.push({ ingreso_id: a.ingreso_id, comprobante: a.comprobante || null, estado: a.estado });
            }
        }
        if (qty <= 0) continue;
        const completa = qty >= pedida;
        porItem.set(it.id, { qty, qty_confirmada: qtyConfirmada, completa, ingresos });
        resumen.qty += qty;
        if (completa) resumen.completas += 1;
        else resumen.parciales += 1;
        if (qtyConfirmada < qty) resumen.sin_confirmar += 1;
    }
    return { porItem, resumen };
}

/**
 * Asignaciones de ingresos (no rechazados) a estas órdenes de Preventas.
 * @returns {Map<number, Array<{product_id, qty, ingreso_id, comprobante, estado, at}>>}
 *   clave = odoo_sale_order_id; más viejas primero
 */
async function asignacionesDeOrdenes(orderIds, db = pool) {
    const ids = [...new Set((orderIds || []).map(entero).filter(n => n > 0))];
    if (!ids.length) return new Map();
    // Se importa acá para no cargar el servicio de ingreso (y Odoo) en los tests de funciones puras
    const { capPreventaShares } = require('./ingresoService');
    const { rows } = await db.query(
        `SELECT ii.id, ii.ingreso_id, ii.cantidad, ii.preventa_qty_confirmed, ii.preventa_links,
                ii.preventa_asignaciones, ii.preventas_product_id, ii.preventas_product_name,
                im.comprobante_numero, im.estado, im.created_at,
                (SELECT COALESCE(SUM(s.preventa_qty_confirmed), 0) FROM ingreso_items s
                  WHERE s.ingreso_id = ii.ingreso_id
                    AND (s.id = ii.id OR (NULLIF(TRIM(ii.codigo), '') IS NOT NULL
                         AND UPPER(TRIM(s.codigo)) = UPPER(TRIM(ii.codigo))))) AS tope_codigo
           FROM ingreso_items ii
           JOIN ingreso_mercaderia im ON im.id = ii.ingreso_id
          WHERE im.estado IS DISTINCT FROM 'rechazado'
            AND (
                EXISTS (SELECT 1 FROM jsonb_array_elements(
                            CASE WHEN jsonb_typeof(ii.preventa_asignaciones) = 'array' THEN ii.preventa_asignaciones ELSE '[]'::jsonb END) e
                         WHERE (e->>'quotation_id') ~ '^[0-9]+$' AND (e->>'quotation_id')::int = ANY($1::int[]))
             OR EXISTS (SELECT 1 FROM jsonb_array_elements(
                            CASE WHEN jsonb_typeof(ii.preventa_links) = 'array' THEN ii.preventa_links ELSE '[]'::jsonb END) e
                         WHERE (e->>'quotation_id') ~ '^[0-9]+$' AND (e->>'quotation_id')::int = ANY($1::int[]))
            )
          ORDER BY im.created_at, ii.id`,
        [ids]
    );
    const buscadas = new Set(ids);
    const mapa = new Map();
    for (const r of rows) {
        const asignadas = asignacionesDeRenglon(r, capPreventaShares(r), Number(r.tope_codigo) || 0);
        for (const a of asignadas) {
            const orderId = entero(a.quotation_id);
            const productId = entero(a.preventas_product_id) || entero(r.preventas_product_id);
            if (!buscadas.has(orderId) || !productId) continue;
            if (!mapa.has(orderId)) mapa.set(orderId, []);
            mapa.get(orderId).push({
                product_id: productId,
                qty: entero(a.qty),
                ingreso_id: r.ingreso_id,
                comprobante: r.comprobante_numero || null,
                estado: r.estado,
                at: r.created_at,
            });
        }
    }
    return mapa;
}

/** Agrega `precompra` a cada ítem de un pedido de Preventas y `precompra_resumen` al pedido. */
async function completarPedido(envio) {
    if (!envio || envio.company_key !== 'preventas') return envio;
    const mapa = await asignacionesDeOrdenes([envio.odoo_sale_order_id]);
    const { porItem, resumen } = cruzarLineas(envio.items || [], mapa.get(envio.odoo_sale_order_id) || []);
    return {
        ...envio,
        items: (envio.items || []).map(it => ({ ...it, precompra: porItem.get(it.id) || null })),
        precompra_resumen: resumen,
    };
}

/** Agrega `precompra_resumen` a los pedidos de Preventas de un listado. */
async function completarListado(rows, db = pool) {
    const preventas = (rows || []).filter(r => r.company_key === 'preventas');
    if (!preventas.length) return rows;
    const mapa = await asignacionesDeOrdenes(preventas.map(r => r.odoo_sale_order_id), db);
    const conDatos = preventas.filter(r => mapa.has(r.odoo_sale_order_id));
    if (!conDatos.length) return rows;
    const { rows: items } = await db.query(
        `SELECT id, envio_id, odoo_product_id, qty_pedida FROM pedido_envio_items WHERE envio_id = ANY($1::int[])`,
        [conDatos.map(r => r.id)]
    );
    const porEnvio = new Map();
    for (const it of items) {
        if (!porEnvio.has(it.envio_id)) porEnvio.set(it.envio_id, []);
        porEnvio.get(it.envio_id).push(it);
    }
    return rows.map((r) => {
        if (r.company_key !== 'preventas' || !mapa.has(r.odoo_sale_order_id)) return r;
        const { resumen } = cruzarLineas(porEnvio.get(r.id) || [], mapa.get(r.odoo_sale_order_id));
        return { ...r, precompra_resumen: resumen };
    });
}

module.exports = {
    normalizarAsignaciones,
    asignacionesDesdeTarjeta,
    asignacionesDeRenglon,
    cruzarLineas,
    asignacionesDeOrdenes,
    completarPedido,
    completarListado,
};
