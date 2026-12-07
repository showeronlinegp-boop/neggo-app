// CRUD de proveedores — tabla suppliers
const express = require('express');
const router = express.Router();
const pool = require('../config/database');
const { authenticate, requireRole } = require('../middleware/auth');
const { ok, fail } = require('../utils/response');
const { getProductCategories, getPartners, getPartnerById } = require('../services/odooService');
const { getAvailableKeys } = require('../scrapers/registry');
const NeggoScraper = require('../scrapers/neggoScraper');
const { getDeletePreview, deleteSupplier } = require('../services/supplierDeleteService');
const { scheduleRecompute } = require('../services/preventasMatchService');
const { SIN_CATEGORIA, CATEGORIA_PROVEEDOR_SQL } = require('../services/preventasSyncGuards');
const { normalizarCondiciones, guardarCondiciones } = require('../services/supplierCondiciones');
const multer = require('multer');
const { enqueueRun } = require('../services/scrapingService');
const { generarAlertasPorDescuento } = require('../services/alertasDescuentoService');
const {
    esLista,
    previsualizar: previsualizarLista,
    guardarPendiente: guardarListaPendiente,
    leerPendiente: leerListaPendiente,
    confirmarPendiente: confirmarListaPendiente,
} = require('../services/listaService');

// Columnas que devuelve la API de proveedores
const SUPPLIER_COLS = `
    id, name, prefix, website_url, scraper_key, price_format,
    default_discount, markup_neggo, markup_preventas,
    scrape_config, last_scraped_at, active, scrape_enabled, va_a_preventas, preventas_fuente,
    odoo_vendor_name, pedido_minimo, flete_pct, demora_dias, acepta_auto, condiciones_nota,
    created_at, updated_at
`;

// Categorías del proveedor con productos disponibles y sin regla activa.
// Se calcula en vivo: apenas se crea la regla, la categoría deja de figurar como pendiente.
const UNMAPPED_SQL = `
    SELECT sp.supplier_id, s.name AS supplier_name, sp.source_category,
           COUNT(*)::INTEGER AS product_count,
           (ARRAY_AGG(sp.name ORDER BY sp.name))[1:3] AS sample_products
    FROM supplier_products sp
    JOIN suppliers s ON s.id = sp.supplier_id AND s.active = true
    WHERE sp.available = true
      AND NULLIF(TRIM(sp.source_category), '') IS NOT NULL
      AND NOT EXISTS (
          SELECT 1 FROM supplier_category_rules scr
          WHERE scr.supplier_id = sp.supplier_id
            AND scr.source_category = sp.source_category
            AND scr.active = true
      )
`;

// Valida scraper_key: vacío/null = sin fuente, o una clave registrada
function validarScraperKey(key) {
    if (key === null || key === undefined || key === '') return null;
    if (!getAvailableKeys().includes(key)) {
        return `Fuente de scraping desconocida: "${key}". Opciones: ${getAvailableKeys().join(', ')}`;
    }
    return null;
}

// Agrega los campos calculados que usa el frontend:
// - scraper_available: la fuente tiene un scraper registrado (se puede ejecutar)
// - is_stale: scrapea pero hace más de 7 días que no corre (una lista Excel vale hasta la próxima)
function withComputed(row) {
    const scraperAvailable = !!row.scraper_key && getAvailableKeys().includes(row.scraper_key);
    const last = row.last_scraped_at ? new Date(row.last_scraped_at).getTime() : null;
    const isStale = row.active && row.scrape_enabled && scraperAvailable && !esLista(row)
        && (last === null || Date.now() - last > 7 * 24 * 60 * 60 * 1000);
    return { ...row, scraper_available: scraperAvailable, is_stale: isStale };
}

// =============================================
// GET / — Lista todos los proveedores
// Query params: ?active=true|false (sin filtro = todos)
//               ?counts=true → suma product_count y available_count (productos scrapeados, nota 138)
// =============================================
router.get('/', authenticate, async (req, res) => {
    try {
        let query = `SELECT ${SUPPLIER_COLS} FROM suppliers`;
        if (req.query.counts === 'true') {
            // sinOdoo=true: no cuenta las ofertas copiadas de Odoo (source neggo, nota 260)
            const filtroFuente = req.query.sinOdoo === 'true' ? `WHERE source IS DISTINCT FROM 'neggo'` : '';
            query = `SELECT ${SUPPLIER_COLS},
                            COALESCE(pc.product_count, 0)::INTEGER   AS product_count,
                            COALESCE(pc.available_count, 0)::INTEGER AS available_count
                     FROM suppliers
                     LEFT JOIN (
                         SELECT supplier_id,
                                COUNT(*) AS product_count,
                                COUNT(*) FILTER (WHERE available = true) AS available_count
                         FROM supplier_products
                         ${filtroFuente}
                         GROUP BY supplier_id
                     ) pc ON pc.supplier_id = suppliers.id`;
        }
        const params = [];

        if (req.query.active !== undefined) {
            query += ` WHERE active = $1`;
            params.push(req.query.active === 'true');
        }

        // El catálogo web es lo que se vincula con Odoo. La fuente de Preventas
        // (neggo_scraper) no decide quién aparece: Renacer y Pan Lin la usan y
        // además tienen ofertas web para relacionar.
        if (req.query.catalogo === 'web') {
            query += `${params.length ? ' AND' : ' WHERE'} EXISTS (
                SELECT 1 FROM supplier_products spw
                WHERE spw.supplier_id = suppliers.id AND spw.source = 'web'
            )`;
        }

        query += ` ORDER BY name ASC`;

        const result = await pool.query(query, params);
        return ok(res, result.rows.map(withComputed));
    } catch (error) {
        console.error('❌ Error al listar proveedores:', error.message);
        return fail(res, 'Error al obtener proveedores', 500);
    }
});

// =============================================
// GET /unmapped-summary — Resumen global de categorías sin regla
// Retorna el total y el detalle por proveedor (badge del sidebar y de la lista)
// =============================================
router.get('/unmapped-summary', authenticate, async (req, res) => {
    try {
        const { rows } = await pool.query(`
            SELECT supplier_id, supplier_name, COUNT(*)::INTEGER AS unmapped_count
            FROM (${UNMAPPED_SQL} GROUP BY sp.supplier_id, s.name, sp.source_category) u
            GROUP BY supplier_id, supplier_name
            ORDER BY supplier_name
        `);
        const totalUnmapped = rows.reduce((sum, r) => sum + r.unmapped_count, 0);
        return ok(res, { totalUnmapped, bySupplier: rows });
    } catch (error) {
        console.error('❌ Error al obtener resumen de categorías sin mapear:', error.message);
        return fail(res, 'Error al obtener resumen', 500);
    }
});

// =============================================
// GET /pending-categories — Categorías sin regla de todos los proveedores
// Con hasta 3 productos de ejemplo para decidir la categoría de Odoo, y la propuesta de Claude
// si ya la revisó (scripts/categoriasClaude.js, nota 131)
// =============================================
router.get('/pending-categories', authenticate, async (req, res) => {
    try {
        const { rows } = await pool.query(`
            SELECT u.*,
                   crs.odoo_categ_id_neggo     AS sug_categ_neggo,
                   crs.odoo_categ_id_preventas AS sug_categ_preventas,
                   crs.confianza               AS sug_confianza,
                   crs.motivo                  AS sug_motivo,
                   (crs.revisada_at IS NOT NULL) AS sug_revisada
            FROM (
                ${UNMAPPED_SQL}
                GROUP BY sp.supplier_id, s.name, sp.source_category
            ) u
            LEFT JOIN category_rule_suggestions crs
                   ON crs.supplier_id = u.supplier_id AND crs.source_category = u.source_category
            ORDER BY u.supplier_name, u.source_category
        `);
        return ok(res, rows);
    } catch (error) {
        console.error('❌ Error al obtener categorías pendientes:', error.message);
        return fail(res, 'Error al obtener categorías pendientes', 500);
    }
});

// =============================================
// GET /pending-categories/preventas — Categorías que frenan subidas a Preventas (nota 200)
// Las del proveedor con productos para crear, activar o publicar en Sync Preventas, o ya en Odoo,
// que no tienen categoría de Preventas (sin regla, o regla sin la de Preventas). Los que ya están en
// Odoo solo cuentan si tampoco tienen categoría ahí. Las ofertas sin categoría van a "(Sin categoría)".
// Pre-matching de la categoría de Preventas, en este orden:
//   1. la que más se repite entre los productos de esa categoría del proveedor que ya están en Odoo
//   2. la regla que otros proveedores le pusieron a una categoría con el mismo nombre
// La propuesta de Claude (category_rule_suggestions) se devuelve aparte, como en /pending-categories.
// =============================================
router.get('/pending-categories/preventas', authenticate, async (req, res) => {
    const CAT = CATEGORIA_PROVEEDOR_SQL;
    try {
        const { rows } = await pool.query(`
            WITH frenados AS (
                SELECT pss.supplier_id, ${CAT} AS source_category, sp.name, pss.estado
                FROM preventas_sync_state pss
                JOIN supplier_products sp ON sp.id = pss.supplier_product_id
                JOIN suppliers s ON s.id = pss.supplier_id AND s.active = true AND s.va_a_preventas = true
                LEFT JOIN odoo_products_cache opc
                       ON opc.odoo_id = pss.odoo_product_id AND opc.company = 'preventas'
                LEFT JOIN supplier_category_rules scc
                       ON scc.supplier_id = pss.supplier_id AND scc.source_category = ${CAT} AND scc.active = true
                WHERE scc.odoo_categ_id_preventas IS NULL
                  AND (pss.estado = 'solo_scraper'
                       -- Para activar o publicar, o ya en Odoo con stock: frena si tampoco tiene
                       -- categoría interna (no hay de dónde completarla)
                       OR ((pss.estado IN ('activar', 'publicar') OR (opc.active = true AND sp.available = true))
                           AND (NULLIF(TRIM(opc.categ_name), '') IS NULL OR opc.categ_name ~* '^all(\\s*/|$)')))
            ),
            grupos AS (
                SELECT supplier_id, source_category,
                       COUNT(*)::INTEGER AS product_count,
                       COUNT(*) FILTER (WHERE estado = 'solo_scraper')::INTEGER AS para_crear,
                       COUNT(*) FILTER (WHERE estado <> 'solo_scraper')::INTEGER AS para_publicar,
                       (ARRAY_AGG(name ORDER BY name))[1:3] AS sample_products
                FROM frenados
                GROUP BY supplier_id, source_category
            ),
            -- 1. Lo que ya está en Odoo Preventas de esa categoría del proveedor
            en_odoo AS (
                SELECT DISTINCT ON (supplier_id, source_category)
                       supplier_id, source_category, categ_id_odoo, categ_name, n, total
                FROM (
                    SELECT pss.supplier_id, ${CAT} AS source_category, opc.categ_id_odoo, opc.categ_name,
                           COUNT(*) AS n,
                           SUM(COUNT(*)) OVER (PARTITION BY pss.supplier_id, ${CAT}) AS total
                    FROM preventas_sync_state pss
                    JOIN supplier_products sp ON sp.id = pss.supplier_product_id
                    JOIN odoo_products_cache opc
                      ON opc.odoo_id = pss.odoo_product_id AND opc.company = 'preventas'
                    WHERE opc.categ_id_odoo IS NOT NULL
                      AND NULLIF(TRIM(opc.categ_name), '') IS NOT NULL
                      AND opc.categ_name !~* '^all(\\s*/|$)'
                    GROUP BY 1, 2, 3, 4
                ) x
                ORDER BY supplier_id, source_category, n DESC
            ),
            -- 2. Reglas de otros proveedores para una categoría con el mismo nombre
            otras_reglas AS (
                SELECT DISTINCT ON (g.supplier_id, g.source_category)
                       g.supplier_id, g.source_category, r.odoo_categ_id_preventas, r.dest_category_preventas,
                       COUNT(*) AS n
                FROM grupos g
                JOIN supplier_category_rules r
                  ON LOWER(TRIM(r.source_category)) = LOWER(TRIM(g.source_category))
                 AND r.supplier_id <> g.supplier_id AND r.active = true AND r.odoo_categ_id_preventas IS NOT NULL
                WHERE g.source_category <> $1
                GROUP BY 1, 2, 3, 4
                ORDER BY g.supplier_id, g.source_category, COUNT(*) DESC
            )
            SELECT g.*, s.name AS supplier_name,
                   scc.id AS regla_id, (scc.ignored IS TRUE) AS regla_ignorada,
                   scc.odoo_categ_id_neggo AS regla_categ_neggo, scc.dest_category_neggo AS regla_dest_neggo,
                   crs.odoo_categ_id_neggo     AS sug_categ_neggo,
                   crs.odoo_categ_id_preventas AS sug_categ_preventas,
                   crs.confianza               AS sug_confianza,
                   crs.motivo                  AS sug_motivo,
                   (crs.revisada_at IS NOT NULL) AS sug_revisada,
                   COALESCE(eo.categ_id_odoo, orr.odoo_categ_id_preventas) AS pre_categ_preventas,
                   COALESCE(eo.categ_name, orr.dest_category_preventas)    AS pre_nombre,
                   CASE WHEN eo.categ_id_odoo IS NOT NULL THEN 'odoo'
                        WHEN orr.odoo_categ_id_preventas IS NOT NULL THEN 'otros_proveedores' END AS pre_origen,
                   eo.n::INTEGER AS pre_votos, eo.total::INTEGER AS pre_total
            FROM grupos g
            JOIN suppliers s ON s.id = g.supplier_id
            LEFT JOIN supplier_category_rules scc
                   ON scc.supplier_id = g.supplier_id AND scc.source_category = g.source_category AND scc.active = true
            LEFT JOIN category_rule_suggestions crs
                   ON crs.supplier_id = g.supplier_id AND crs.source_category = g.source_category
            LEFT JOIN en_odoo eo ON eo.supplier_id = g.supplier_id AND eo.source_category = g.source_category
            LEFT JOIN otras_reglas orr ON orr.supplier_id = g.supplier_id AND orr.source_category = g.source_category
            ORDER BY s.name, g.product_count DESC
        `, [SIN_CATEGORIA]);
        return ok(res, rows);
    } catch (error) {
        console.error('❌ Error al obtener categorías que frenan Preventas:', error.message);
        return fail(res, 'Error al obtener categorías pendientes de Preventas', 500);
    }
});

// =============================================
// GET /odoo-categories?company=neggo|preventas
// Árbol de categorías de productos de Odoo (para mapear reglas de categoría)
// Debe ir ANTES de /:id para que Express no interprete "odoo-categories" como un ID
// =============================================
router.get('/odoo-categories', authenticate, async (req, res) => {
    try {
        const { company = 'neggo' } = req.query;
        if (!['neggo', 'preventas'].includes(company)) {
            return fail(res, 'company debe ser "neggo" o "preventas"');
        }
        const categories = await getProductCategories(company);
        return ok(res, categories);
    } catch (error) {
        console.error('❌ Error al obtener categorías Odoo:', error.message);
        return fail(res, 'Error al obtener categorías de Odoo', 500);
    }
});

// =============================================
// GET /odoo-partners?q=texto — Busca proveedores en Odoo (solo lectura)
// Para la fuente interna: indica de qué partner de Odoo salen los productos
// =============================================
router.get('/odoo-partners', authenticate, requireRole('admin'), async (req, res) => {
    try {
        const q = String(req.query.q || '').trim();
        if (q.length < 2) return ok(res, []);
        const partners = await getPartners({ type: 'supplier', search: q });
        return ok(res, partners.map(p => ({ id: p.id, name: p.name })));
    } catch (error) {
        console.error('❌ Error al buscar proveedores en Odoo:', error.message);
        return fail(res, 'Error al buscar en Odoo', 500);
    }
});

// =============================================
// GET /odoo-partners/:partnerId — Nombre de un partner de Odoo (solo lectura)
// =============================================
router.get('/odoo-partners/:partnerId', authenticate, requireRole('admin'), async (req, res) => {
    try {
        const partner = await getPartnerById(parseInt(req.params.partnerId, 10));
        if (!partner) return fail(res, 'Proveedor no encontrado en Odoo', 404);
        return ok(res, { id: partner.id, name: partner.name });
    } catch (error) {
        console.error('❌ Error al leer proveedor de Odoo:', error.message);
        return fail(res, 'Error al consultar Odoo', 500);
    }
});

// =============================================
// GET /scraper-keys — Fuentes de scraping disponibles (para el selector del form)
// Debe ir ANTES de /:id
// =============================================
router.get('/scraper-keys', authenticate, async (req, res) => {
    return ok(res, getAvailableKeys());
});

// =============================================
// GET /:id — Detalle de un proveedor
// =============================================
router.get('/:id', authenticate, async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT ${SUPPLIER_COLS} FROM suppliers WHERE id = $1`,
            [req.params.id]
        );

        if (result.rows.length === 0) {
            return fail(res, 'Proveedor no encontrado', 404);
        }

        return ok(res, withComputed(result.rows[0]));
    } catch (error) {
        console.error('❌ Error al obtener proveedor:', error.message);
        return fail(res, 'Error al obtener proveedor', 500);
    }
});

// =============================================
// POST / — Crear proveedor (solo admin)
// =============================================
router.post('/', authenticate, requireRole('admin'), async (req, res) => {
    try {
        const {
            name, prefix, website_url, scraper_key, price_format,
            default_discount, markup_neggo, markup_preventas, scrape_enabled, odoo_partner_id
        } = req.body;

        // Validaciones obligatorias
        if (!name || !name.trim()) {
            return fail(res, 'El campo name es obligatorio');
        }
        if (!prefix || !prefix.trim()) {
            return fail(res, 'El campo prefix es obligatorio');
        }
        const errorKey = validarScraperKey(scraper_key);
        if (errorKey) return fail(res, errorKey);
        // Condiciones de compra (opcionales): se validan antes de escribir nada
        let condiciones = null;
        if (req.body.condiciones !== undefined) {
            const r = normalizarCondiciones(req.body.condiciones);
            if (r.error) return fail(res, r.error);
            condiciones = r.valores;
        }

        const scrapeConfig = odoo_partner_id ? { odoo_partner_id: parseInt(odoo_partner_id, 10) } : {};

        const result = await pool.query(
            `INSERT INTO suppliers
                (name, prefix, website_url, scraper_key, price_format,
                 default_discount, markup_neggo, markup_preventas, scrape_enabled, scrape_config)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
             RETURNING ${SUPPLIER_COLS}`,
            [
                name.trim(),
                prefix.trim(),
                website_url || null,
                scraper_key || null,
                price_format || 'ar',
                default_discount ?? 0,
                markup_neggo ?? 0,
                markup_preventas ?? 0,
                // Por defecto se habilita si tiene fuente
                scraper_key ? (scrape_enabled !== undefined ? !!scrape_enabled : true) : false,
                JSON.stringify(scrapeConfig)
            ]
        );

        let creado = result.rows[0];
        if (condiciones) {
            await guardarCondiciones(pool, creado.id, condiciones);
            creado = (await pool.query(`SELECT ${SUPPLIER_COLS} FROM suppliers WHERE id = $1`, [creado.id])).rows[0];
        }

        console.log(`✅ Proveedor creado: ${creado.name} (id: ${creado.id})`);
        return ok(res, withComputed(creado), 201);
    } catch (error) {
        if (error.code === '23505') {
            // unique_violation — name ya existe
            return fail(res, 'Ya existe un proveedor con ese nombre');
        }
        console.error('❌ Error al crear proveedor:', error.message);
        return fail(res, 'Error al crear proveedor', 500);
    }
});

// =============================================
// GET /:id/unmapped-categories — Categorías sin regla para un proveedor
// =============================================
router.get('/:id/unmapped-categories', authenticate, async (req, res) => {
    try {
        const { rows } = await pool.query(`
            ${UNMAPPED_SQL}
              AND sp.supplier_id = $1
            GROUP BY sp.supplier_id, s.name, sp.source_category
            ORDER BY sp.source_category
        `, [req.params.id]);
        return ok(res, rows);
    } catch (error) {
        console.error('❌ Error al obtener categorías sin mapear:', error.message);
        return fail(res, 'Error al obtener categorías', 500);
    }
});

// =============================================
// PUT /:id — Editar proveedor (solo admin)
// Solo se pisan los campos que vienen en el body.
// odoo_partner_id se guarda dentro de scrape_config (lo usa la fuente interna Neggo).
// =============================================
router.put('/:id', authenticate, requireRole('admin'), async (req, res) => {
    try {
        const { id } = req.params;

        const existing = await pool.query('SELECT id, default_discount FROM suppliers WHERE id = $1', [id]);
        if (existing.rows.length === 0) {
            return fail(res, 'Proveedor no encontrado', 404);
        }

        const {
            name, prefix, website_url, scraper_key, price_format,
            default_discount, markup_neggo, markup_preventas,
            active, scrape_enabled, odoo_partner_id
        } = req.body;

        const errorKey = validarScraperKey(scraper_key);
        if (errorKey) return fail(res, errorKey);
        // Condiciones de compra: si vienen, reemplazan las 6 columnas (vacío = se borra)
        let condiciones = null;
        if (req.body.condiciones !== undefined) {
            const r = normalizarCondiciones(req.body.condiciones);
            if (r.error) return fail(res, r.error);
            condiciones = r.valores;
        }

        const result = await pool.query(
            `UPDATE suppliers SET
                name              = COALESCE($1, name),
                prefix            = COALESCE($2, prefix),
                website_url       = COALESCE($3, website_url),
                -- scraper_key: si viene en el body se pisa (vacío = sin fuente); si no, se mantiene
                scraper_key       = CASE WHEN $11::BOOLEAN THEN $4 ELSE scraper_key END,
                -- sin fuente no se puede scrapear
                scrape_enabled    = CASE WHEN $11::BOOLEAN AND $4 IS NULL THEN false
                                         ELSE COALESCE($12, scrape_enabled) END,
                price_format      = COALESCE($5, price_format),
                default_discount  = COALESCE($6, default_discount),
                markup_neggo      = COALESCE($7, markup_neggo),
                markup_preventas  = COALESCE($8, markup_preventas),
                active            = COALESCE($9, active),
                scrape_config     = CASE
                    WHEN NOT $13::BOOLEAN THEN scrape_config
                    WHEN $14::INTEGER IS NULL THEN COALESCE(scrape_config, '{}'::jsonb) - 'odoo_partner_id'
                    ELSE jsonb_set(COALESCE(scrape_config, '{}'::jsonb), '{odoo_partner_id}', to_jsonb($14::INTEGER))
                END,
                updated_at        = NOW()
             WHERE id = $10
             RETURNING ${SUPPLIER_COLS}`,
            [
                name?.trim() || null,
                prefix?.trim() || null,
                website_url !== undefined ? website_url : null,
                scraper_key ? scraper_key : null,
                price_format || null,
                default_discount ?? null,
                markup_neggo ?? null,
                markup_preventas ?? null,
                active ?? null,
                id,
                scraper_key !== undefined,
                scrape_enabled !== undefined ? !!scrape_enabled : null,
                odoo_partner_id !== undefined,
                odoo_partner_id ? parseInt(odoo_partner_id, 10) : null
            ]
        );

        let actualizado = result.rows[0];
        if (condiciones) {
            await guardarCondiciones(pool, id, condiciones);
            actualizado = (await pool.query(`SELECT ${SUPPLIER_COLS} FROM suppliers WHERE id = $1`, [id])).rows[0];
        }

        console.log(`✅ Proveedor actualizado: id ${id}`);

        // Cambió el descuento: la lista no cambia y el scraper no avisa, así que se
        // revisan acá los costos de los habituales contra Odoo (nota 263)
        let alertasDescuento = null;
        if (Number(existing.rows[0].default_discount) !== Number(actualizado.default_discount)) {
            try {
                alertasDescuento = await generarAlertasPorDescuento(id);
            } catch (err) {
                console.error('❌ Error al generar alertas por descuento:', err.message);
            }
        }
        return ok(res, { ...withComputed(actualizado), alertas_descuento: alertasDescuento });
    } catch (error) {
        if (error.code === '23505') {
            return fail(res, 'Ya existe un proveedor con ese nombre');
        }
        console.error('❌ Error al actualizar proveedor:', error.message);
        return fail(res, 'Error al actualizar proveedor', 500);
    }
});

// =============================================
// POST /:id/scraping/toggle — Activa/pausa el scraping del proveedor (solo admin)
// Body opcional: { enabled: true|false } — sin body invierte el valor actual.
// Solo se puede activar si la fuente tiene un scraper registrado.
// =============================================
router.post('/:id/scraping/toggle', authenticate, requireRole('admin'), async (req, res) => {
    try {
        const { id } = req.params;
        const { enabled } = req.body || {};

        const { rows: current } = await pool.query(
            'SELECT id, name, scraper_key, scrape_enabled FROM suppliers WHERE id = $1',
            [id]
        );
        if (current.length === 0) {
            return fail(res, 'Proveedor no encontrado', 404);
        }
        const target = enabled === undefined ? !current[0].scrape_enabled : !!enabled;
        if (target && !getAvailableKeys().includes(current[0].scraper_key)) {
            return fail(res, `"${current[0].name}" no tiene una fuente con scraper: elegí una antes de activarlo`);
        }

        const { rows } = await pool.query(
            `UPDATE suppliers SET scrape_enabled = $2, updated_at = NOW()
             WHERE id = $1
             RETURNING ${SUPPLIER_COLS}`,
            [id, target]
        );
        const s = rows[0];
        console.log(`${s.scrape_enabled ? '✅' : '⚠️'} Scraping de "${s.name}" ${s.scrape_enabled ? 'activado' : 'pausado'}`);
        return ok(res, withComputed(s));
    } catch (error) {
        console.error('❌ Error al cambiar estado de scraping:', error.message);
        return fail(res, 'Error al cambiar estado de scraping', 500);
    }
});

// =============================================
// POST /:id/preventas/toggle — Prende/apaga "Va a Preventas" (solo admin)
// Body opcional: { enabled: true|false } — sin body invierte el valor actual.
// Lo scrapeado sigue yendo a Vínculos; esto decide solo qué entra a Sync Preventas.
// Al cambiarlo se recalcula Sync Preventas: apagado propone archivar lo que sigue activo.
// =============================================
router.post('/:id/preventas/toggle', authenticate, requireRole('admin'), async (req, res) => {
    try {
        const { id } = req.params;
        const { enabled } = req.body || {};

        const { rows: current } = await pool.query(
            'SELECT id, va_a_preventas FROM suppliers WHERE id = $1', [id]
        );
        if (current.length === 0) {
            return fail(res, 'Proveedor no encontrado', 404);
        }
        const target = enabled === undefined ? !current[0].va_a_preventas : !!enabled;

        const { rows } = await pool.query(
            `UPDATE suppliers SET va_a_preventas = $2, updated_at = NOW()
             WHERE id = $1
             RETURNING ${SUPPLIER_COLS}`,
            [id, target]
        );
        const s = rows[0];
        console.log(`${s.va_a_preventas ? '✅' : '⚠️'} "${s.name}" ${s.va_a_preventas ? 'va' : 'no va'} a Preventas`);
        if (target !== current[0].va_a_preventas) scheduleRecompute(pool);
        return ok(res, withComputed(s));
    } catch (error) {
        console.error('❌ Error al cambiar "Va a Preventas":', error.message);
        return fail(res, 'Error al cambiar "Va a Preventas"', 500);
    }
});

// =============================================
// POST /:id/preventas/fuente — De dónde toma Preventas los datos de un proveedor web (solo admin, nota 127)
// Body: { fuente: 'web' | 'neggo' }
//   web   → lo scrapeado de la web
//   neggo → los productos de Neggo del proveedor en Odoo; la web se sigue scrapeando para
//           Reposición y Vínculos pero no entra a Sync Preventas
// Al pasar a Neggo se leen sus productos de Odoo en el momento (solo lectura) y se recalcula
// Sync Preventas; de ahí en más se actualizan en cada scraping del proveedor.
// =============================================
router.post('/:id/preventas/fuente', authenticate, requireRole('admin'), async (req, res) => {
    try {
        const { id } = req.params;
        const { fuente } = req.body || {};
        if (!['web', 'neggo'].includes(fuente)) {
            return fail(res, 'La fuente de Preventas tiene que ser "web" o "neggo"', 400);
        }

        const { rows: current } = await pool.query(
            'SELECT id, scraper_key, preventas_fuente, scrape_config FROM suppliers WHERE id = $1', [id]
        );
        if (current.length === 0) {
            return fail(res, 'Proveedor no encontrado', 404);
        }
        if (current[0].scraper_key === 'neggo_scraper') {
            return fail(res, 'Este proveedor ya toma sus productos de Neggo', 400);
        }
        if (fuente === 'neggo' && !parseInt(current[0].scrape_config?.odoo_partner_id, 10)) {
            return fail(res, 'Primero elegí el proveedor de Odoo en la ficha: sin eso no se sabe qué productos de Neggo le corresponden', 400);
        }

        const { rows } = await pool.query(
            `UPDATE suppliers SET preventas_fuente = $2, updated_at = NOW()
             WHERE id = $1
             RETURNING ${SUPPLIER_COLS}`,
            [id, fuente]
        );
        const s = rows[0];
        console.log(`✅ "${s.name}" toma Preventas desde ${fuente === 'neggo' ? 'Neggo (Odoo)' : 'la web'}`);

        if (fuente !== current[0].preventas_fuente) {
            if (fuente === 'neggo') {
                // En segundo plano: leer de Odoo puede tardar unos segundos
                setImmediate(async () => {
                    try {
                        await new NeggoScraper(s, pool).actualizarParaPreventas(null);
                    } catch (err) {
                        console.error(`❌ Productos de Neggo de "${s.name}":`, err.message);
                    }
                    scheduleRecompute(pool);
                });
            } else {
                scheduleRecompute(pool);
            }
        }
        return ok(res, withComputed(s));
    } catch (error) {
        console.error('❌ Error al cambiar la fuente de Preventas:', error.message);
        return fail(res, 'Error al cambiar la fuente de Preventas', 500);
    }
});

// =============================================
// Lista Excel (nota 175): el proveedor no tiene web y manda cada tanto una lista.
// 1. POST /:id/lista/previsualizar (multipart, campo "archivo") → la guarda como pendiente y
//    devuelve qué pasaría: nuevos, cambios de precio, cuáles no vinieron. No toca productos.
// 2. POST /:id/lista/confirmar { nombre } → la pendiente pasa a ser la lista vigente y se encola
//    un run del scraper de listas (queda en Scraping como cualquier scrapeo).
// =============================================
const uploadLista = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 40 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        // Excel o PDF (nota 288: Pan Lin a veces la manda impresa a PDF)
        const ok = /\.(xlsx|pdf)$/i.test(file.originalname || '');
        cb(ok ? null : Object.assign(new Error('Subí la lista en Excel (.xlsx) o PDF'), { statusCode: 400 }), ok);
    },
});

async function proveedorConLista(id) {
    const { rows } = await pool.query(`SELECT ${SUPPLIER_COLS} FROM suppliers WHERE id = $1`, [id]);
    if (rows.length === 0) return { error: 'Proveedor no encontrado', status: 404 };
    if (!esLista(rows[0])) {
        return { error: 'La fuente de este proveedor no es "Lista Excel": cambiala en la ficha antes de subir una lista', status: 400 };
    }
    return { supplier: rows[0] };
}

router.post('/:id/lista/previsualizar', authenticate, requireRole('admin'), (req, res, next) => {
    uploadLista.single('archivo')(req, res, err => {
        if (err) return fail(res, err.code === 'LIMIT_FILE_SIZE' ? 'El archivo pesa más de 40 MB' : err.message, err.statusCode || 400);
        next();
    });
}, async (req, res) => {
    try {
        const { supplier, error, status } = await proveedorConLista(req.params.id);
        if (error) return fail(res, error, status);
        if (!req.file) return fail(res, 'Falta el archivo de la lista');

        let resumen;
        try {
            resumen = await previsualizarLista(pool, supplier, req.file.buffer);
        } catch (err) {
            return fail(res, err.message, 400);
        }
        await guardarListaPendiente(supplier.id, req.file.buffer);
        console.log(`📦 Lista de "${supplier.name}" para confirmar: ${resumen.filas} productos, ${resumen.nuevos} nuevos, ${resumen.se_archivan} no vinieron`);
        return ok(res, { ...resumen, nombre: req.file.originalname });
    } catch (error) {
        console.error('❌ Error al previsualizar la lista:', error.message);
        return fail(res, 'Error al leer la lista', 500);
    }
});

router.post('/:id/lista/confirmar', authenticate, requireRole('admin'), async (req, res) => {
    try {
        const { supplier, error, status } = await proveedorConLista(req.params.id);
        if (error) return fail(res, error, status);
        if (!(await leerListaPendiente(supplier.id))) {
            return fail(res, 'No hay una lista para confirmar: subila de nuevo', 400);
        }
        const { rows: activos } = await pool.query(
            `SELECT id FROM scraping_runs WHERE supplier_id = $1 AND status IN ('queued', 'running') LIMIT 1`,
            [supplier.id]
        );
        if (activos.length > 0) return fail(res, `Ya se está cargando una lista de "${supplier.name}" (run ${activos[0].id})`, 409);

        const archivo = await confirmarListaPendiente(supplier.id);
        const info = {
            archivo,
            nombre: String(req.body?.nombre || '').slice(0, 200) || null,
            subida_at: new Date().toISOString(),
            subida_por: req.user?.id || null,
        };
        await pool.query(
            `UPDATE suppliers SET
                scrape_config = jsonb_set(COALESCE(scrape_config, '{}'::jsonb), '{lista}', $2::jsonb),
                scrape_enabled = true, updated_at = NOW()
             WHERE id = $1`,
            [supplier.id, JSON.stringify(info)]
        );
        const run = await enqueueRun(pool, supplier.id, req.user?.id || null);
        console.log(`✅ Lista de "${supplier.name}" confirmada (${archivo}): run ${run.runId}`);
        return ok(res, { ...run, lista: info });
    } catch (error) {
        console.error('❌ Error al confirmar la lista:', error.message);
        return fail(res, error.message || 'Error al confirmar la lista', error.statusCode || 500);
    }
});

// =============================================
// DELETE /:id/products — Elimina TODOS los productos scrapeados de un proveedor (solo admin)
// Borra supplier_products físicamente (cascada elimina price_history, product_mappings, etc.)
// El proveedor en sí NO se toca — queda activo, solo se limpian sus productos.
// =============================================
router.delete('/:id/products', authenticate, requireRole('admin'), async (req, res) => {
    try {
        const { id } = req.params;

        const supplierCheck = await pool.query('SELECT id, name FROM suppliers WHERE id = $1', [id]);
        if (supplierCheck.rows.length === 0) {
            return fail(res, 'Proveedor no encontrado', 404);
        }
        const supplierName = supplierCheck.rows[0].name;

        const { rowCount } = await pool.query(
            'DELETE FROM supplier_products WHERE supplier_id = $1',
            [id]
        );

        console.log(`⚠️ ${rowCount} productos eliminados del proveedor "${supplierName}" (id: ${id})`);
        return ok(res, { deleted: rowCount, supplier: supplierName });
    } catch (error) {
        console.error('❌ Error al eliminar productos del proveedor:', error.message);
        return fail(res, 'Error al eliminar productos del proveedor', 500);
    }
});

// =============================================
// GET /:id/delete-preview — Qué pasaría al eliminar el proveedor (solo admin)
// Cuenta sus productos en Odoo Neggo y dice si está bloqueado (se usa en Preventas)
// =============================================
router.get('/:id/delete-preview', authenticate, requireRole('admin'), async (req, res) => {
    try {
        return ok(res, await getDeletePreview(req.params.id));
    } catch (error) {
        console.error('❌ Error al preparar eliminación de proveedor:', error.message);
        return fail(res, error.status ? error.message : 'Error al consultar el proveedor', error.status || 500);
    }
});

// =============================================
// POST /:id/delete — Elimina el proveedor definitivamente (solo admin)
// Body: { replacement_supplier_id } — obligatorio si tiene productos en Odoo Neggo.
// En Odoo Neggo esos productos pasan al proveedor de reemplazo; Preventas no se toca.
// =============================================
router.post('/:id/delete', authenticate, requireRole('admin'), async (req, res) => {
    try {
        const { replacement_supplier_id } = req.body || {};
        return ok(res, await deleteSupplier(req.params.id, replacement_supplier_id));
    } catch (error) {
        console.error('❌ Error al eliminar proveedor:', error.message);
        return fail(res, error.status ? error.message : `Error al eliminar proveedor: ${error.message}`, error.status || 500);
    }
});

// =============================================
// DELETE /:id — Desactiva el proveedor
// Pone active=false y pausa el scraping. Los productos, vínculos y reglas quedan:
// reactivar vuelve a dejar el catálogo usable. El borrado de productos es DELETE /:id/products.
// =============================================
router.delete('/:id', authenticate, requireRole('admin'), async (req, res) => {
    try {
        const { id } = req.params;

        const supplierRes = await pool.query(
            'SELECT id, name FROM suppliers WHERE id = $1',
            [id]
        );
        if (supplierRes.rows.length === 0) {
            return fail(res, 'Proveedor no encontrado', 404);
        }
        const { name } = supplierRes.rows[0];

        await pool.query(
            'UPDATE suppliers SET active = false, scrape_enabled = false, updated_at = NOW() WHERE id = $1',
            [id]
        );

        console.log(`⚠️ Proveedor desactivado: "${name}" (id: ${id}) — el catálogo se conserva`);
        return ok(res, { id: parseInt(id), name, active: false, scrape_enabled: false, deleted_products: 0 });
    } catch (error) {
        console.error('❌ Error al desactivar proveedor:', error.message);
        return fail(res, 'Error al desactivar proveedor', 500);
    }
});

module.exports = router;
