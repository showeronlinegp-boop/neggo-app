// Rutas de alertas de precio
//
// GET  /api/alerts           — lista con filtros (status, type, supplierId, limit, offset)
// GET  /api/alerts/summary   — conteo para dashboard
// PUT  /api/alerts/:id/approve — aprobar alerta (admin)
// PUT  /api/alerts/:id/dismiss — descartar alerta (admin)

const express = require('express');
const router = express.Router();
const pool = require('../config/database');
const { authenticate, requireRole } = require('../middleware/auth');
const { ok, fail, paginated } = require('../utils/response');
const { approveAlert, dismissAlert, getAlertSummary } = require('../services/priceAlertService');
const { calculatePrices } = require('../services/rulesEngine');
const { evaluarPack } = require('../services/packAlerta');

const redondear = (n) => Math.round(n * 100) / 100;

// Foto de Odoo de cada producto vinculado (nota 289). odoo_templates trae
// { "<empresa>:<odoo_id>": template_id } de la caché; sin foto en Odoo no hay URL.
function conFotoOdoo(linked, odooTemplates) {
    const templates = odooTemplates || {};
    return linked.map(l => {
        const templateId = templates[`${l.company}:${l.odoo_id}`];
        return { ...l, image_url: templateId ? `/api/products/odoo-image/${l.company}/${templateId}` : null };
    });
}

// Agrega a la alerta el costo propio (lista del proveedor menos descuento, nota 215) y,
// para cada producto de Odoo vinculado, el costo y la venta que escribiría "Aprobar".
// Si en Odoo se vende fraccionado lo que el proveedor vende en caja, esos precios van
// por unidad y el vínculo trae el pack (nota 283).
function conCostoPropio(row) {
    const {
        source, default_discount, markup_neggo, markup_preventas,
        discount_override, markup_neggo_override, markup_preventas_override,
        linked_odoo_products, pack_cantidad, pack_origen, odoo_templates, ...alerta
    } = row;
    const linked = conFotoOdoo(Array.isArray(linked_odoo_products) ? linked_odoo_products : [], odoo_templates);
    if (alerta.old_price == null || alerta.new_price == null) {
        return { ...alerta, linked_products: linked };
    }

    const regla = { discount_override, markup_neggo_override, markup_preventas_override };
    const proveedor = { default_discount, markup_neggo, markup_preventas };
    const company = alerta.company === 'preventas' ? 'preventas' : 'neggo';
    const nuevo = calculatePrices({ raw_price: alerta.new_price, source }, proveedor, regla, company);
    const factor = 1 - nuevo.discount_pct / 100;
    // Cambio de descuento (nota 263): la lista es la misma; "antes" es el costo de Odoo
    const costoOdoo = linked.find(l => l.current_cost != null)?.current_cost;
    const porDescuento = alerta.alert_type === 'discount_change' && costoOdoo != null;
    // El costo actual de Odoo salió del precio anterior: con ese se compara la caja
    const netoAnterior = Number(alerta.old_price) * factor;

    return {
        ...alerta,
        discount_pct: nuevo.discount_pct,
        old_cost: porDescuento ? redondear(Number(costoOdoo)) : redondear(Number(alerta.old_price) * factor),
        new_cost: porDescuento ? nuevo.cost : redondear(Number(alerta.new_price) * factor),
        linked_products: linked.map(l => {
            const pack = evaluarPack({
                packCantidad: pack_cantidad, packOrigen: pack_origen, nombreOferta: alerta.product_name,
                netoOferta: netoAnterior, costoOdoo: l.current_cost,
            });
            const porUnidad = calculatePrices(
                { raw_price: Number(alerta.new_price) / pack.cantidad, source }, proveedor, regla, company
            );
            return { ...l, pack, approve_cost: porUnidad.cost, approve_price: porUnidad.sale_price };
        }),
    };
}

// =============================================
// GET /api/alerts/summary
// Conteo para dashboard — definir ANTES de /:id para evitar conflicto
// =============================================

router.get('/summary', authenticate, async (req, res) => {
    try {
        const summary = await getAlertSummary();
        return ok(res, summary);
    } catch (err) {
        console.error('❌ Error al obtener resumen de alertas:', err.message);
        return fail(res, 'Error al obtener resumen de alertas', 500);
    }
});

// =============================================
// GET /api/alerts
// Lista de alertas con JOIN a supplier_products y suppliers
//
// Query params:
//   status     — 'pending' | 'approved' | 'dismissed'
//   type       — 'price_increase' | 'price_decrease' | 'out_of_stock' | 'back_in_stock'
//   supplierId — filtra por proveedor
//   limit      — default 50, max 200
//   offset     — default 0
// =============================================

router.get('/', authenticate, async (req, res) => {
    const {
        status,
        type,
        supplierId,
        company,
        limit: rawLimit = '50',
        offset: rawOffset = '0'
    } = req.query;

    const limit = Math.min(Math.max(parseInt(rawLimit, 10) || 50, 1), 200);
    const offset = Math.max(parseInt(rawOffset, 10) || 0, 0);

    try {
        const conditions = [];
        const params = [];
        let idx = 1;

        // Filtro de status: por defecto solo 'pending' (alertas que requieren acción)
        if (status) {
            conditions.push(`pa.status = $${idx++}`);
            params.push(status);
        } else {
            conditions.push(`pa.status = 'pending'`);
        }

        // Filtro de empresa: por defecto solo 'neggo' (las que el admin debe revisar)
        // Pasar ?company=preventas para ver el historial de actualizaciones automáticas
        if (company) {
            conditions.push(`pa.company = $${idx++}`);
            params.push(company);
        } else if (!status) {
            // Sin ningún filtro explícito: mostrar solo Neggo pending (vista default del sidebar)
            conditions.push(`pa.company = 'neggo'`);
        }

        if (type) {
            conditions.push(`pa.alert_type = $${idx++}`);
            params.push(type);
        }

        if (supplierId) {
            conditions.push(`sp.supplier_id = $${idx++}`);
            params.push(parseInt(supplierId, 10));
        }

        const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

        const { rows } = await pool.query(
            `SELECT
                pa.id,
                pa.alert_type,
                pa.old_price,
                pa.new_price,
                pa.pct_change,
                pa.status,
                pa.company,
                pa.reviewed_at,
                pa.notes,
                pa.created_at,
                pa.linked_odoo_products,
                -- Revisor
                u.display_name AS reviewed_by_name,
                -- Producto proveedor
                sp.id           AS supplier_product_id,
                sp.sku          AS supplier_sku,
                sp.name         AS product_name,
                sp.source_category,
                sp.available,
                sp.image_url,
                sp.product_url,
                sp.source,
                sp.pack_cantidad,
                sp.pack_origen,
                -- Proveedor
                s.id            AS supplier_id,
                s.name          AS supplier_name,
                s.prefix        AS supplier_prefix,
                s.default_discount,
                s.markup_neggo,
                s.markup_preventas,
                -- Web del proveedor (nota 281): si no hay link al producto se abre el sitio
                NULLIF(BTRIM(s.website_url), '') AS supplier_website,
                (NULLIF(BTRIM(COALESCE(s.scrape_config->>'password', '')), '') IS NOT NULL) AS supplier_pide_clave,
                -- Regla de categoría (pisa descuento y markup, igual que al aprobar)
                scr.discount_override,
                scr.markup_neggo_override,
                scr.markup_preventas_override,
                -- Template de Odoo de cada vinculado, para mostrar su foto (nota 289)
                (SELECT jsonb_object_agg(opc.company || ':' || opc.odoo_id, opc.template_id)
                   FROM jsonb_array_elements(
                            CASE WHEN jsonb_typeof(pa.linked_odoo_products) = 'array'
                                 THEN pa.linked_odoo_products ELSE '[]'::jsonb END) l
                   JOIN odoo_products_cache opc
                     ON opc.company = l->>'company'
                    AND opc.odoo_id = CASE WHEN l->>'odoo_id' ~ '^[0-9]+$' THEN (l->>'odoo_id')::int END
                  WHERE opc.template_id IS NOT NULL
                    AND opc.has_image IS NOT FALSE
                ) AS odoo_templates
             FROM price_alerts pa
             JOIN supplier_products sp ON pa.supplier_product_id = sp.id
             JOIN suppliers s ON sp.supplier_id = s.id
             LEFT JOIN users u ON pa.reviewed_by = u.id
             LEFT JOIN LATERAL (
                SELECT r.discount_override, r.markup_neggo_override, r.markup_preventas_override
                FROM supplier_category_rules r
                WHERE r.supplier_id = sp.supplier_id
                  AND r.source_category = sp.source_category
                  AND r.active = true AND r.ignored = false
                LIMIT 1
             ) scr ON true
             ${where}
             ORDER BY pa.created_at DESC
             LIMIT $${idx} OFFSET $${idx + 1}`,
            [...params, limit, offset]
        );

        const { rows: countRows } = await pool.query(
            `SELECT COUNT(*) AS total
             FROM price_alerts pa
             JOIN supplier_products sp ON pa.supplier_product_id = sp.id
             ${where}`,
            params
        );

        return paginated(res, rows.map(conCostoPropio), countRows[0].total, limit, offset);

    } catch (err) {
        console.error('❌ Error al listar alertas:', err.message);
        return fail(res, 'Error al obtener alertas', 500);
    }
});

// =============================================
// PUT /api/alerts/:id/approve
// Aprobar alerta — solo admin
// =============================================

router.put('/:id/approve', authenticate, requireRole('admin'), async (req, res) => {
    const alertId = parseInt(req.params.id, 10);

    if (isNaN(alertId)) {
        return fail(res, 'ID de alerta inválido', 400);
    }

    try {
        const result = await approveAlert(alertId, req.user.id);
        console.log(`✅ Alerta ${alertId} aprobada por usuario ${req.user.id}`);
        return ok(res, result);
    } catch (err) {
        console.error(`❌ Error al aprobar alerta ${alertId}:`, err.message);
        // Devolver 400 para errores de negocio, 500 para técnicos
        const status = err.message.includes('no encontrada') || err.message.includes('ya fue procesada')
            || err.message.includes('Revisá el vínculo') ? 400 : 500;
        return fail(res, err.message || 'Error al aprobar la alerta', status);
    }
});

// =============================================
// PUT /api/alerts/:id/pack
// Cargar a mano cuántas unidades de Odoo trae la oferta de la alerta (nota 284).
// Queda en supplier_products con pack_origen 'manual': manda sobre lo que se deduce del
// nombre y el costo, y la tabla maestra no lo vuelve a pisar.
// Body: { cantidad: entero >= 1 }  (1 = se vende igual que la lista del proveedor)
// =============================================

router.put('/:id/pack', authenticate, requireRole('admin'), async (req, res) => {
    const alertId = parseInt(req.params.id, 10);
    const cantidad = Number(req.body?.cantidad);

    if (isNaN(alertId)) return fail(res, 'ID de alerta inválido', 400);
    if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > 10000) {
        return fail(res, 'La cantidad tiene que ser un número entero entre 1 y 10000', 400);
    }

    try {
        const { rows } = await pool.query(
            `UPDATE supplier_products sp
                SET pack_cantidad = $1, pack_origen = 'manual'
               FROM price_alerts pa
              WHERE pa.id = $2 AND pa.supplier_product_id = sp.id
          RETURNING sp.id, sp.name, sp.pack_cantidad, sp.pack_origen`,
            [cantidad, alertId]
        );
        if (!rows.length) return fail(res, 'Alerta no encontrada', 404);
        console.log(`📦 Pack de "${rows[0].name}" (oferta ${rows[0].id}) cargado a mano: ${cantidad} — alerta ${alertId}, usuario ${req.user.id}`);
        return ok(res, rows[0]);
    } catch (err) {
        console.error(`❌ Error al cargar el pack de la alerta ${alertId}:`, err.message);
        return fail(res, 'Error al guardar el pack', 500);
    }
});

// =============================================
// PUT /api/alerts/:id/dismiss
// Descartar alerta — solo admin
// Body opcional: { note: string }
// =============================================

router.put('/:id/dismiss', authenticate, requireRole('admin'), async (req, res) => {
    const alertId = parseInt(req.params.id, 10);
    const { note = null } = req.body;

    if (isNaN(alertId)) {
        return fail(res, 'ID de alerta inválido', 400);
    }

    try {
        const result = await dismissAlert(alertId, req.user.id, note);
        console.log(`✅ Alerta ${alertId} descartada por usuario ${req.user.id}`);
        return ok(res, result);
    } catch (err) {
        console.error(`❌ Error al descartar alerta ${alertId}:`, err.message);
        const status = err.message.includes('no encontrada') || err.message.includes('ya fue procesada') ? 400 : 500;
        return fail(res, err.message || 'Error al descartar la alerta', status);
    }
});

module.exports = router;
