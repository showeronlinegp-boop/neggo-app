// Servicio de Sync Preventas — lee de preventas_sync_state (pre-computado)
// El recomputo está en preventasMatchService.js

const { callOdoo, getCompanyIds } = require('../config/odoo');
const { COSTO_EXPR, PRECIO_EXPR, isRecomputing } = require('./preventasMatchService');
const { esFotoStorage, leerFotoStorage, urlDescargable } = require('./fotoStorage');
const {
    motivoSinPrecio, motivoSinCategoria, motivoBloqueo, categoriaPublicacion, claveCategoria,
    motivoOmitir, motivoRevision, tipoRevision, motivoOdoo, yaHechoEnOdoo, motivoSinFoto, ESTADOS_ODOO, ESTADOS_ARCHIVAN,
    CATEGORIA_PROVEEDOR_SQL, FOTO_PROVEEDOR_SQL, SIN_FOTO_DISPONIBLE_SQL, neggoFotoSubq,
} = require('./preventasSyncGuards');

// =============================================
// getProductsToSync — lectura paginada (rápida)
// =============================================
const GRUPO_ESTADOS = {
    nuevos:     ['solo_scraper'],
    matcheados: ['activar', 'publicar', 'categoria', 'sin_cambios', 'precio_sube', 'precio_baja'],
    // Activos en Odoo con stock en el proveedor que no se ven en la web (nota 200)
    publicar:   ['publicar'],
    // Publicados sin categoría interna o web, que se puede completar con la regla (nota 200)
    categoria:  ['categoria'],
    // Vinculados cuyo precio cambió (sube o baja): la vista "Cambiar precio" de la pantalla
    precio:     ['precio_sube', 'precio_baja'],
    // sin_foto: activos sin foto en Odoo, en el proveedor ni en Neggo (nota 203)
    inactivar:  ['inactivar', 'sin_foto', 'solo_odoo', 'fuera_preventas'],
    // Productos de Preventas sin proveedor con fuente activa: solo consulta, nunca se aplican
    sin_fuente: ['sin_fuente'],
    // Lo que no necesita ninguna acción: la vista "Al día" de la pantalla
    al_dia:     ['sin_cambios', 'sin_fuente'],
};

// Regla de categoría del proveedor para la categoría de la oferta: de ahí sale la categoría de
// Preventas con la que se crea y se publica (nota 200). Las ofertas sin categoría buscan la regla
// "(Sin categoría)" del proveedor. Alias propio (scc): el "scr" de los precios no cambia.
const REGLA_CATEGORIA_JOIN = `
        LEFT JOIN supplier_category_rules scc
            ON scc.supplier_id = pss.supplier_id
            AND scc.source_category = ${CATEGORIA_PROVEEDOR_SQL}
            AND scc.active = true`;
const REGLA_CATEGORIA_COLS = `
            scc.odoo_categ_id_preventas,
            scc.dest_category_preventas AS regla_categoria_preventas`;

// Estados que nunca generan una acción en Odoo
const ESTADOS_SIN_ACCION = ['sin_cambios', 'sin_fuente'];
// Estados que archivan productos en Odoo: en bulk exigen elegir un proveedor
const ESTADOS_INACTIVACION = ESTADOS_ARCHIVAN;

// Template del producto de Neggo con foto vinculado a la oferta de la fila (nota 203). Necesita pss.
const NEGGO_FOTO_SUBQ = neggoFotoSubq('pss.supplier_product_id');

// Vinculado a un producto activo de Odoo Preventas que no tiene foto, y el proveedor o el producto
// de Neggo vinculado sí tienen una. Fuera de Preventas o por archivar no cuentan (notas 182 y 203).
// Necesita pss, sp y opc en el FROM.
const SIN_FOTO_SQL = `(pss.supplier_product_id IS NOT NULL AND pss.odoo_product_id IS NOT NULL
    AND opc.active = true AND opc.has_image = false
    AND pss.estado <> ALL(ARRAY['${ESTADOS_ARCHIVAN.join("', '")}'])
    AND (${FOTO_PROVEEDOR_SQL} OR EXISTS (${NEGGO_FOTO_SUBQ})))`;

// Crear sin foto se bloquea (nota 203): solo se calcula para las filas a crear
const SIN_FOTO_DISPONIBLE_COL = `CASE WHEN pss.estado = 'solo_scraper' THEN ${SIN_FOTO_DISPONIBLE_SQL} END AS sin_foto_disponible`;

// El par proveedor ↔ producto de Preventas está confirmado en la tabla maestra de vínculos:
// ya se revisó que es el mismo producto (nota 143)
const VINCULO_CONFIRMADO_EXPR = `EXISTS (
    SELECT 1 FROM product_mappings pm
    WHERE pm.supplier_product_id = pss.supplier_product_id
      AND pm.odoo_product_id = pss.odoo_product_id
      AND pm.odoo_company = 'preventas' AND pm.estado = 'confirmado'
)`;

// Filtros de búsqueda y tipo de vínculo, compartidos por el listado y el "Aplicar" en bloque
// (así el bloque aplica exactamente lo que se ve filtrado, nota 145).
// Necesita sp (supplier_products) y opc (odoo_products_cache) en el FROM. Devuelve el próximo $n.
function agregarBusquedaYVinculo(where, params, { matchType, search } = {}) {
    if (matchType && matchType !== 'todos') {
        if (matchType === 'sin_match') {
            where.push(`pss.match_type IS NULL`);
        } else {
            params.push(matchType);
            where.push(`pss.match_type = $${params.length}`);
        }
    }
    if (search && String(search).trim()) {
        params.push(`%${String(search).trim().toLowerCase()}%`);
        const n = params.length;
        where.push(`(
            LOWER(sp.name)          LIKE $${n}   OR
            LOWER(sp.sku)           LIKE $${n}   OR
            LOWER(opc.name)         LIKE $${n}   OR
            LOWER(opc.external_id)  LIKE $${n}   OR
            LOWER(opc.internal_ref) LIKE $${n}
        )`);
    }
    return params.length + 1;
}

async function getProductsToSync(pool, filters = {}) {
    const { limit = 100, offset = 0, supplierId, grupo, estado, matchType, search, sinVendor, sinFoto, supplierProductId } = filters;
    const where = [];
    const params = [];
    let idx = 1;

    // Una sola oferta (para devolver la fila cómo quedó después de una decisión)
    if (supplierProductId) {
        where.push(`pss.supplier_product_id = $${idx++}`);
        params.push(parseInt(supplierProductId, 10));
    }

    // estado tiene prioridad sobre grupo (más específico)
    if (estado && estado !== 'todos') {
        where.push(`pss.estado = $${idx++}`);
        params.push(estado);
    } else if (grupo && grupo !== 'todos' && GRUPO_ESTADOS[grupo]) {
        where.push(`pss.estado = ANY($${idx++}::text[])`);
        params.push(GRUPO_ESTADOS[grupo]);
    }
    if (supplierId) {
        where.push(`pss.supplier_id = $${idx++}`);
        params.push(parseInt(supplierId, 10));
    }
    if (sinVendor) {
        where.push(`pss.match_type IS NOT NULL`);
        where.push(`pss.supplier_product_id IS NOT NULL`);
        where.push(`(opc.vendor_name IS NULL OR opc.vendor_name = '')`);
    }
    if (sinFoto) where.push(SIN_FOTO_SQL);
    idx = agregarBusquedaYVinculo(where, params, { matchType, search });

    const whereClause = where.length ? 'WHERE ' + where.join(' AND ') : '';

    // Count total para paginación — mismo FROM+JOIN que la query principal
    const countParams = [...params];
    const { rows: countRows } = await pool.query(`
        SELECT COUNT(*)::INTEGER AS total
        FROM preventas_sync_state pss
        LEFT JOIN supplier_products sp  ON sp.id  = pss.supplier_product_id
        LEFT JOIN suppliers s           ON s.id   = COALESCE(sp.supplier_id, pss.supplier_id)
        LEFT JOIN odoo_products_cache opc
            ON opc.odoo_id = pss.odoo_product_id AND opc.company = 'preventas'
        ${whereClause}
    `, countParams);

    params.push(parseInt(limit, 10));
    params.push(parseInt(offset, 10));

    const { rows } = await pool.query(`
        SELECT
            pss.id,
            pss.estado,
            pss.match_type,
            pss.match_score,
            pss.costo,
            pss.precio_preventas,
            pss.computed_at,
            sp.id           AS supplier_product_id,
            sp.sku          AS scraper_sku,
            sp.name         AS scraper_name,
            sp.image_url,
            sp.raw_price,
            sp.available,
            sp.source_category,
            s.id            AS supplier_id,
            s.name          AS supplier_name,
            opc.odoo_id     AS odoo_product_id,
            opc.name        AS odoo_nombre,
            opc.external_id AS odoo_ref,
            opc.list_price  AS odoo_list_price,
            opc.standard_price AS odoo_standard_price,
            opc.active      AS odoo_active,
            opc.categ_name  AS odoo_categoria,
            opc.vendor_name AS odoo_vendor_name,
            opc.template_id AS odoo_template_id,
            opc.has_image   AS odoo_has_image,
            opc.is_published AS odoo_is_published,
            opc.web_categ_name AS odoo_categoria_web,
            ${REGLA_CATEGORIA_COLS},
            ${VINCULO_CONFIRMADO_EXPR} AS vinculo_confirmado,
            -- Sin foto en Odoo (o todavía no está) y el proveedor no tiene: la de Neggo (nota 203)
            CASE WHEN opc.has_image IS NOT TRUE AND pss.supplier_product_id IS NOT NULL AND NOT ${FOTO_PROVEEDOR_SQL}
                 THEN (${NEGGO_FOTO_SUBQ}) END AS neggo_foto_template_id,
            ${SIN_FOTO_DISPONIBLE_COL}
        FROM preventas_sync_state pss
        LEFT JOIN supplier_products sp  ON sp.id  = pss.supplier_product_id
        LEFT JOIN suppliers s           ON s.id   = COALESCE(sp.supplier_id, pss.supplier_id)
        LEFT JOIN odoo_products_cache opc
            ON opc.odoo_id = pss.odoo_product_id AND opc.company = 'preventas'
        ${REGLA_CATEGORIA_JOIN}
        ${whereClause}
        ORDER BY
            CASE pss.estado
                WHEN 'activar'      THEN 1
                WHEN 'publicar'     THEN 1
                WHEN 'precio_sube'  THEN 2
                WHEN 'precio_baja'  THEN 3
                WHEN 'inactivar'    THEN 4
                WHEN 'sin_foto'     THEN 4
                WHEN 'solo_scraper' THEN 5
                WHEN 'solo_odoo'    THEN 6
                WHEN 'fuera_preventas' THEN 6
                ELSE                     7
            END,
            s.name ASC NULLS LAST,
            sp.name ASC NULLS LAST
        LIMIT $${idx++} OFFSET $${idx++}
    `, params);

    // bloqueo_motivo: nunca se aplica (ni confirmando) · revision_motivo: hay que confirmarlo
    // revision_tipo: 'vinculo' (de a uno) | 'costo' (se puede aceptar en bloque a propósito)
    for (const row of rows) {
        row.bloqueo_motivo = motivoBloqueo(row);
        row.categoria_publicacion = categoriaPublicacion(row);
        row.revision_motivo = row.bloqueo_motivo ? null : motivoRevision(row);
        row.revision_tipo = row.bloqueo_motivo ? null : tipoRevision(row);
    }

    // Qué haría el "Aplicar" en bloque con estos mismos filtros
    const aplicables = sinVendor || sinFoto ? null : await contarAplicables(pool, whereClause, countParams, bloqueArchiva({ supplierId, grupo, estado }));

    return { rows, total: countRows[0]?.total || 0, aplicables };
}

// El bloque archiva si se eligió un proveedor o si la vista pide archivar a propósito
// (tarjeta "Archivar" o una de sus pestañas). "Aplicar todo" sin proveedor nunca archiva (nota 185).
function bloqueArchiva({ supplierId, grupo, estado }) {
    if (supplierId) return true;
    if (estado && estado !== 'todos') return ESTADOS_INACTIVACION.includes(estado);
    if (grupo && grupo !== 'todos' && GRUPO_ESTADOS[grupo]) return GRUPO_ESTADOS[grupo].some(e => ESTADOS_INACTIVACION.includes(e));
    return false;
}

// Cuenta, dentro de la vista filtrada, cuántos cambios aplicaría el bloque y cuántos piden revisión.
// Mismas reglas que applyChanges: archiva solo si bloqueArchiva lo permite.
async function contarAplicables(pool, whereClause, params, archiva) {
    const extra = [`pss.estado != ALL($${params.length + 1}::text[])`];
    const p = [...params, archiva ? ESTADOS_SIN_ACCION : [...ESTADOS_SIN_ACCION, ...ESTADOS_INACTIVACION]];
    const where = whereClause ? `${whereClause} AND ${extra.join(' AND ')}` : `WHERE ${extra.join(' AND ')}`;
    const { rows } = await pool.query(`
        SELECT pss.estado, pss.match_type, pss.match_score, pss.costo, pss.precio_preventas,
               sp.name AS scraper_name, opc.name AS odoo_nombre, opc.standard_price AS odoo_standard_price,
               opc.categ_name AS odoo_categoria, ${REGLA_CATEGORIA_COLS},
               ${VINCULO_CONFIRMADO_EXPR} AS vinculo_confirmado,
               ${SIN_FOTO_DISPONIBLE_COL}
        FROM preventas_sync_state pss
        LEFT JOIN supplier_products sp  ON sp.id  = pss.supplier_product_id
        LEFT JOIN suppliers s           ON s.id   = COALESCE(sp.supplier_id, pss.supplier_id)
        LEFT JOIN odoo_products_cache opc
            ON opc.odoo_id = pss.odoo_product_id AND opc.company = 'preventas'
        ${REGLA_CATEGORIA_JOIN}
        ${where}
    `, p);
    const r = { listos: 0, revision_costo: 0, revision_vinculo: 0, sin_precio: 0, sin_categoria: 0, sin_foto: 0 };
    for (const row of rows) {
        if (motivoSinPrecio(row)) { r.sin_precio++; continue; }
        if (motivoSinCategoria(row)) { r.sin_categoria++; continue; }
        if (motivoSinFoto(row)) { r.sin_foto++; continue; }
        const tipo = tipoRevision(row);
        if (tipo === 'vinculo') r.revision_vinculo++;
        else if (tipo === 'costo') r.revision_costo++;
        else r.listos++;
    }
    return r;
}

// =============================================
// getResumen — conteo instantáneo
// =============================================
async function getResumen(pool, supplierId = null) {
    const sid = supplierId ? parseInt(supplierId, 10) : null;
    const where = sid ? 'WHERE supplier_id = $1' : '';
    const p = sid ? [sid] : [];
    const spWhere = sid ? 'AND supplier_id = $1' : '';

    const sinVendorWhere = sid
        ? 'AND pss.supplier_id = $1'
        : '';

    const [statsRes, totalRes, lastRes, matchRes, scraperTotalRes, scraperMatchRes, scraperDisponiblesRes, odooTotalRes, odooActiveRes, sinVendorRes, sinFotoRes] = await Promise.all([
        pool.query(`SELECT estado, COUNT(*)::INTEGER AS count FROM preventas_sync_state ${where} GROUP BY estado`, p),
        pool.query(`SELECT COUNT(*)::INTEGER AS total FROM preventas_sync_state ${where}`, p),
        pool.query(`SELECT MAX(computed_at) AS last_computed FROM preventas_sync_state ${where}`, p),
        pool.query(`SELECT COALESCE(match_type, 'sin_match') AS match_type, COUNT(*)::INTEGER AS count FROM preventas_sync_state ${where} GROUP BY match_type`, p),
        pool.query(`SELECT COUNT(*)::INTEGER AS total FROM supplier_products WHERE true ${spWhere}`, p),
        pool.query(`SELECT COUNT(*)::INTEGER AS total FROM preventas_sync_state WHERE estado = ANY(ARRAY['activar','sin_cambios','precio_sube','precio_baja']) ${spWhere}`, p),
        pool.query(`SELECT COUNT(*)::INTEGER AS total FROM supplier_products WHERE available = true ${spWhere}`, p),
        pool.query(`SELECT COUNT(*)::INTEGER AS total FROM odoo_products_cache WHERE company = 'preventas'`),
        pool.query(`SELECT active, COUNT(*)::INTEGER AS count FROM odoo_products_cache WHERE company = 'preventas' GROUP BY active`),
        pool.query(`
            SELECT COUNT(*)::INTEGER AS total
            FROM preventas_sync_state pss
            JOIN supplier_products sp ON sp.id = pss.supplier_product_id
            JOIN odoo_products_cache opc ON opc.odoo_id = pss.odoo_product_id AND opc.company = 'preventas'
            WHERE pss.match_type IS NOT NULL
              AND pss.supplier_product_id IS NOT NULL
              AND (opc.vendor_name IS NULL OR opc.vendor_name = '')
              ${sinVendorWhere}
        `, p),
        pool.query(`
            SELECT COUNT(*)::INTEGER AS total
            FROM preventas_sync_state pss
            JOIN supplier_products sp ON sp.id = pss.supplier_product_id
            JOIN odoo_products_cache opc ON opc.odoo_id = pss.odoo_product_id AND opc.company = 'preventas'
            WHERE ${SIN_FOTO_SQL} ${sinVendorWhere}
        `, p),
    ]);

    const scraperTotal       = scraperTotalRes.rows[0]?.total       || 0;
    const scraperConMatch    = scraperMatchRes.rows[0]?.total        || 0;
    const scraperDisponibles = scraperDisponiblesRes.rows[0]?.total  || 0;

    const resumen = {
        total:                totalRes.rows[0]?.total || 0,
        last_computed:        lastRes.rows[0]?.last_computed || null,
        match_types:          {},
        scraper_total:        scraperTotal,
        scraper_disponibles:  scraperDisponibles,
        scraper_con_match:    scraperConMatch,
        scraper_sin_match:    scraperTotal - scraperConMatch,
        odoo_total:           odooTotalRes.rows[0]?.total || 0,
        odoo_activos:         odooActiveRes.rows.find(r => r.active === true)?.count  || 0,
        odoo_inactivos:       odooActiveRes.rows.find(r => r.active === false)?.count || 0,
        odoo_matcheados:      scraperConMatch,
    };
    resumen.sin_vendor = sinVendorRes.rows[0]?.total || 0;
    resumen.sin_foto = sinFotoRes.rows[0]?.total || 0;
    for (const r of statsRes.rows) resumen[r.estado] = r.count;
    for (const r of matchRes.rows)  resumen.match_types[r.match_type] = r.count;
    return resumen;
}

// =============================================
// rechazarVinculo — "No es este" (nota 179): la oferta del proveedor NO es ese producto de Odoo.
// Queda rechazado en la tabla maestra (product_mappings de Preventas) para que el recálculo no lo
// vuelva a proponer, y la fila se separa al momento, sin esperar un recálculo:
//   · la oferta pasa a "Crear en Odoo" (o "Al día" si el proveedor no va a Preventas / no hay stock)
//   · el producto de Odoo queda sin proveedor ('sin_fuente', nunca se aplica nada) hasta el próximo
//     recálculo, que decide si otra oferta lo reclama o si va a archivar
// No escribe en Odoo. Devuelve { supplier_product_id } o lanza un error con status.
// =============================================
async function rechazarVinculo(pool, { supplierProductId, userId }) {
    if (isRecomputing()) {
        throw Object.assign(new Error('Hay un recálculo en curso: probá de nuevo cuando termine'), { status: 409 });
    }
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const { rows: [fila] } = await client.query(`
            SELECT pss.id, pss.supplier_product_id, pss.odoo_product_id, pss.supplier_id,
                   pss.match_type, pss.match_score,
                   (s.va_a_preventas IS TRUE AND sp.available IS TRUE) AS puede_crear,
                   opc.internal_ref
            FROM preventas_sync_state pss
            JOIN supplier_products sp ON sp.id = pss.supplier_product_id
            LEFT JOIN suppliers s ON s.id = sp.supplier_id
            LEFT JOIN odoo_products_cache opc ON opc.odoo_id = pss.odoo_product_id AND opc.company = 'preventas'
            WHERE pss.supplier_product_id = $1
            FOR UPDATE OF pss
        `, [supplierProductId]);
        if (!fila) throw Object.assign(new Error('Ese producto ya no está en la lista: recalculá'), { status: 404 });
        if (!fila.odoo_product_id) throw Object.assign(new Error('Ese producto no está vinculado con ninguno de Odoo'), { status: 400 });

        const puntaje = fila.match_score != null ? Number(fila.match_score) / 100 : null;

        // Rechazado en la tabla maestra: ningún método lo vuelve a proponer (sinRechazo en el matching)
        await client.query(`
            INSERT INTO product_mappings
                (supplier_product_id, odoo_product_id, odoo_company, odoo_internal_ref,
                 match_type, match_confidence, active, estado, metodo, es_habitual)
            VALUES ($1, $2, 'preventas', $3, COALESCE($4, 'sync_preventas'), $5, false, 'rechazado', $4, false)
            ON CONFLICT (supplier_product_id, odoo_product_id, odoo_company) DO UPDATE
                SET estado = 'rechazado', active = false, es_habitual = false
        `, [fila.supplier_product_id, fila.odoo_product_id, fila.internal_ref, fila.match_type, puntaje]);
        await client.query(`
            INSERT INTO match_decisiones (supplier_product_id, odoo_product_id, odoo_company, decision, metodo, puntaje, user_id)
            VALUES ($1, $2, 'preventas', 'rechazado', $3, $4, $5)
        `, [fila.supplier_product_id, fila.odoo_product_id, fila.match_type, puntaje, userId || null]);

        // La oferta queda sola: para crear (el costo y el precio ya estaban calculados)
        await client.query(`
            UPDATE preventas_sync_state
            SET odoo_product_id = NULL, match_type = NULL, match_score = NULL,
                estado = $2, computed_at = NOW()
            WHERE id = $1
        `, [fila.id, fila.puede_crear ? 'solo_scraper' : 'sin_cambios']);
        // El producto de Odoo queda sin oferta, sin acción hasta el próximo recálculo
        await client.query(`
            INSERT INTO preventas_sync_state (odoo_product_id, supplier_id, estado, computed_at)
            VALUES ($1, $2, 'sin_fuente', NOW())
            ON CONFLICT DO NOTHING
        `, [fila.odoo_product_id, fila.supplier_id]);

        await client.query('COMMIT');
        console.log(`✅ Preventas Sync: "No es este" oferta ${fila.supplier_product_id} ≠ Odoo ${fila.odoo_product_id} (usuario ${userId})`);
        return { supplier_product_id: fila.supplier_product_id, estado: fila.puede_crear ? 'solo_scraper' : 'sin_cambios' };
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
}

// =============================================
// applyChanges — aplica en Odoo y actualiza sync_state
// filters:  { grupo, estado, supplierId, matchType, search } para aplicar la vista filtrada sin IDs
// opciones: { confirmar } — aplica también lo que requiere revisión (solo para un producto)
//           { aceptarCambioCosto } — acepta los cambios de costo grandes (en bloque o selección);
//             los vínculos dudosos se siguen salteando
//
// Antes de escribir, cada producto pasa por las protecciones de preventasSyncGuards:
// datos inválidos o viejos, revisión manual, cambios hechos en Odoo y duplicados.
// Lo que no pasa queda 'omitido' con su motivo y no se toca en Odoo.
// =============================================
async function applyChanges(pool, supplierProductIds = [], odooProductIds = [], filters = {}, opciones = {}) {
    const companyIds = await getCompanyIds();
    const preventasCompanyId = companyIds.preventas;
    if (!preventasCompanyId) throw new Error('No se encontró la empresa Preventas en Odoo');

    const SELECT_COLS = `
        SELECT pss.*, sp.sku AS scraper_sku, sp.name AS scraper_name,
               sp.image_url, sp.available, sp.raw_price,
               opc.name AS odoo_nombre, opc.external_id AS odoo_ref,
               opc.internal_ref AS odoo_internal_ref,
               opc.template_id AS odoo_template_id,
               opc.has_image AS odoo_has_image,
               opc.active AS odoo_active, opc.standard_price AS odoo_standard_price,
               ${REGLA_CATEGORIA_COLS},
               opc.categ_name AS odoo_categoria,
               opc.is_published AS odoo_is_published,
               opc.web_categ_id AS odoo_web_categ_id,
               (sp.id IS NOT NULL) AS sp_existe,
               -- Costo y precio con el precio scrapeado de AHORA (detecta cálculos viejos)
               ${COSTO_EXPR} AS costo_actual,
               ${PRECIO_EXPR} AS precio_actual,
               EXISTS (
                   SELECT 1 FROM scraping_runs r
                   WHERE r.supplier_id = pss.supplier_id AND r.status IN ('running', 'queued')
               ) AS proveedor_scrapeando,
               ${VINCULO_CONFIRMADO_EXPR} AS vinculo_confirmado,
               ${SIN_FOTO_DISPONIBLE_COL},
               -- Al crear sin foto del proveedor se usa la del producto de Neggo vinculado (nota 203)
               CASE WHEN pss.estado = 'solo_scraper' AND NOT ${FOTO_PROVEEDOR_SQL}
                    THEN (${NEGGO_FOTO_SUBQ}) END AS neggo_foto_template_id
        FROM preventas_sync_state pss
        LEFT JOIN supplier_products sp ON sp.id = pss.supplier_product_id
        LEFT JOIN suppliers s ON s.id = sp.supplier_id
        LEFT JOIN odoo_products_cache opc ON opc.odoo_id = pss.odoo_product_id AND opc.company = 'preventas'
        LEFT JOIN supplier_category_rules scr
            ON scr.supplier_id = pss.supplier_id
            AND scr.source_category = sp.source_category
            AND scr.active = true
        ${REGLA_CATEGORIA_JOIN}
    `;

    let targets;
    if (supplierProductIds.length > 0 || odooProductIds.length > 0) {
        // IDs específicos (selección manual o por página)
        const { rows: allRows } = await pool.query(`
            ${SELECT_COLS}
            WHERE (
                ($1::INTEGER[] IS NOT NULL AND pss.supplier_product_id = ANY($1::INTEGER[]))
                OR ($2::INTEGER[] IS NOT NULL AND pss.odoo_product_id  = ANY($2::INTEGER[]))
            )
        `, [
            supplierProductIds.length ? supplierProductIds : null,
            odooProductIds.length     ? odooProductIds     : null,
        ]);
        targets = allRows;
    } else {
        // Aplicar grupo/estado completo (sin paginación)
        const { grupo, estado, supplierId } = filters;
        const conditions = [`pss.estado != ALL($1::text[])`];
        const params = [ESTADOS_SIN_ACCION];
        let idx = 2;

        let estadosPedidos = null; // null = todos los estados con acción
        if (estado && estado !== 'todos') {
            estadosPedidos = [estado];
        } else if (grupo && grupo !== 'todos' && GRUPO_ESTADOS[grupo]) {
            estadosPedidos = GRUPO_ESTADOS[grupo];
        }

        // "Aplicar todo" sin proveedor: se aplica todo menos las inactivaciones. Desde la vista
        // "Archivar" sí se archiva de todos los proveedores juntos (nota 185)
        if (!bloqueArchiva({ supplierId, grupo, estado })) {
            conditions.push(`pss.estado != ALL($${idx++}::text[])`);
            params.push(ESTADOS_INACTIVACION);
        }

        if (estadosPedidos) {
            const estados = estadosPedidos.filter(e => !ESTADOS_SIN_ACCION.includes(e));
            if (estados.length === 0) {
                return { ok: 0, error: 0, skipped: 0, detalles: [] };
            }
            conditions.push(`pss.estado = ANY($${idx++}::text[])`);
            params.push(estados);
        }

        if (supplierId) {
            conditions.push(`pss.supplier_id = $${idx++}`);
            params.push(parseInt(supplierId, 10));
        }
        // Lo mismo que se ve filtrado en la pantalla (búsqueda y tipo de vínculo)
        idx = agregarBusquedaYVinculo(conditions, params, { matchType: filters.matchType, search: filters.search });

        const { rows: allRows } = await pool.query(`
            ${SELECT_COLS}
            WHERE ${conditions.join(' AND ')}
        `, params);
        targets = allRows;
    }

    const resultados = { ok: 0, error: 0, skipped: 0, omitidos: 0, ya_estaban: 0, detalles: [] };
    const ctx = { allowed_company_ids: [preventasCompanyId] };
    const confirmar = opciones.confirmar === true;

    // Estado actual en Odoo de los productos a tocar (no confiar solo en el cache)
    const odooActual = await leerEstadoOdoo(
        targets.filter(p => p.odoo_product_id && ESTADOS_ODOO.includes(p.estado)).map(p => p.odoo_product_id),
        ctx
    );
    // Archivar por falta de foto: antes se pregunta a Odoo si ya tiene una (nota 203)
    await marcarFotoEnOdoo(odooActual, targets.filter(p => p.estado === 'sin_foto' && p.odoo_template_id), ctx, pool);

    for (const prod of targets) {
        if (ESTADOS_SIN_ACCION.includes(prod.estado)) { resultados.skipped++; continue; }

        try {
            // Ya está hecho en Odoo (nota 278): se corrige la caché y la fila, sin escribir en Odoo
            const yaHecho = prod.odoo_product_id ? yaHechoEnOdoo(prod, odooActual.get(prod.odoo_product_id) || null) : null;
            if (yaHecho) {
                await corregirYaHecho(pool, prod, yaHecho.cache);
                resultados.ya_estaban++;
                resultados.detalles.push({
                    sku:       prod.scraper_sku || prod.odoo_ref,
                    nombre:    prod.scraper_name || prod.odoo_nombre,
                    estado:    prod.estado,
                    resultado: 'ya_estaba',
                    motivo:    yaHecho.motivo,
                });
                continue;
            }

            const motivo = motivoOmitir(prod)
                || (confirmar ? null : motivoRevision(prod, { aceptarCambioCosto: opciones.aceptarCambioCosto === true }))
                || (prod.odoo_product_id ? motivoOdoo(prod, odooActual.get(prod.odoo_product_id) || null) : null)
                || (prod.estado === 'solo_scraper' ? await buscarDuplicadoEnOdoo(prod, ctx, pool) : null);
            if (motivo) {
                resultados.omitidos++;
                resultados.detalles.push({
                    sku:       prod.scraper_sku || prod.odoo_ref,
                    nombre:    prod.scraper_name || prod.odoo_nombre,
                    estado:    prod.estado,
                    resultado: 'omitido',
                    motivo,
                });
                continue;
            }

            // aviso: se aplicó, pero algo quedó a medias (ej. publicado sin categoría web)
            const aviso = await ejecutarAccion(prod, preventasCompanyId, pool);
            resultados.ok++;
            resultados.detalles.push({
                sku:       prod.scraper_sku || prod.odoo_ref,
                nombre:    prod.scraper_name || prod.odoo_nombre,
                estado:    prod.estado,
                resultado: 'ok',
                ...(aviso ? { aviso } : {}),
            });
        } catch (err) {
            console.error(`❌ Error en ${prod.scraper_sku || prod.odoo_ref}:`, err.message);
            resultados.error++;
            resultados.detalles.push({
                sku:       prod.scraper_sku || prod.odoo_ref,
                nombre:    prod.scraper_name || prod.odoo_nombre,
                estado:    prod.estado,
                resultado: 'error',
                error:     err.message,
            });
        }
    }

    console.log(`✅ Apply Preventas: ${resultados.ok} ok, ${resultados.error} errores, ${resultados.omitidos} omitidos por protección, ${resultados.ya_estaban} ya estaban hechos en Odoo`);
    return resultados;
}

/**
 * La fila pedía algo que Odoo ya tiene hecho (nota 278): se pone la caché como está en Odoo y la
 * fila pasa a "Al día", para que no vuelva a aparecer en cada Aplicar. No escribe en Odoo.
 * cache: { active?, is_published? }
 */
async function corregirYaHecho(pool, prod, cache) {
    // Por template si se conoce (archivar/activar afecta todas las variantes), si no por variante
    const params = [prod.odoo_template_id || prod.odoo_product_id];
    const where = prod.odoo_template_id ? 'template_id = $1' : 'odoo_id = $1';
    const sets = [];
    if (typeof cache.active === 'boolean')       { params.push(cache.active);       sets.push(`active = $${params.length}`); }
    if (typeof cache.is_published === 'boolean') { params.push(cache.is_published); sets.push(`is_published = $${params.length}`); }
    if (sets.length) {
        await pool.query(`UPDATE odoo_products_cache SET ${sets.join(', ')} WHERE ${where} AND company = 'preventas'`, params);
    }
    await pool.query(`UPDATE preventas_sync_state SET estado = 'sin_cambios' WHERE id = $1`, [prod.id]);
    console.log(`📦 Ya hecho en Odoo: ${prod.odoo_ref || prod.scraper_sku || prod.odoo_product_id} (${prod.estado}) → caché corregida`);
}

// ─── Protecciones que consultan Odoo ──────────────────────────────────────────

/**
 * Lee de Odoo costo y estado (activo/archivado) de los productos, en lotes.
 * Si Odoo no responde se corta el apply: sin el estado real no se escribe nada.
 * @returns {Map<number, {standard_price, active}>} — un ID ausente = ya no existe en Odoo
 */
async function leerEstadoOdoo(odooIds, ctx) {
    const mapa = new Map();
    const ids = [...new Set(odooIds)];
    const LOTE = 200;
    for (let i = 0; i < ids.length; i += LOTE) {
        const filas = await callOdoo('product.product', 'search_read',
            [[['id', 'in', ids.slice(i, i + LOTE)]]],
            { fields: ['id', 'standard_price', 'active', 'is_published'], context: { ...ctx, active_test: false } });
        for (const f of filas) mapa.set(f.id, { standard_price: f.standard_price, active: f.active, is_published: f.is_published });
    }
    return mapa;
}

/**
 * A los productos por archivar sin foto (nota 203) les marca tiene_foto en el mapa de leerEstadoOdoo
 * si en Odoo ya tienen foto, y corrige la caché para que dejen de figurar. Si Odoo no responde se
 * corta el apply: sin saberlo no se archiva nada.
 */
async function marcarFotoEnOdoo(odooActual, prods, ctx, pool) {
    const templateIds = [...new Set(prods.map(p => p.odoo_template_id))];
    const conFoto = new Set();
    const LOTE = 50;
    for (let i = 0; i < templateIds.length; i += LOTE) {
        const filas = await callOdoo('product.template', 'read', [templateIds.slice(i, i + LOTE), ['image_128']],
            { context: { ...ctx, active_test: false } });
        for (const f of filas || []) if (f.image_128) conFoto.add(f.id);
    }
    for (const p of prods) {
        const odoo = odooActual.get(p.odoo_product_id);
        if (odoo && conFoto.has(p.odoo_template_id)) odoo.tiene_foto = true;
    }
    if (conFoto.size) {
        await pool.query(
            `UPDATE odoo_products_cache SET has_image = true WHERE template_id = ANY($1::int[]) AND company = 'preventas'`,
            [[...conFoto]]
        );
    }
}

// Referencia interna que se le pone en Odoo a un producto creado desde el scraper
const refPreventas = sku => (sku.startsWith('PRE') ? sku : `PRE${sku}`);

/**
 * Antes de crear: si el código ya existe en Odoo (cache, default_code o external ID),
 * no se crea un duplicado. Devuelve el motivo para omitir o null.
 */
async function buscarDuplicadoEnOdoo(prod, ctx, pool) {
    const ref = refPreventas(prod.scraper_sku);
    const sugerencia = 'recalculá para vincularlo en vez de crearlo de nuevo';

    const { rows } = await pool.query(`
        SELECT odoo_id FROM odoo_products_cache
        WHERE company = 'preventas'
          AND (ext_id_clean = UPPER($1)
               OR UPPER(REGEXP_REPLACE(internal_ref, '[^A-Za-z0-9]', '', 'g'))
                  = UPPER(REGEXP_REPLACE($2, '[^A-Za-z0-9]', '', 'g')))
        LIMIT 1
    `, [prod.scraper_sku, ref]);
    if (rows[0]) return `Ya existe en Odoo (producto ${rows[0].odoo_id}): ${sugerencia}`;

    const porCodigo = await callOdoo('product.product', 'search_read',
        [[['default_code', '=', ref]]],
        { fields: ['id'], limit: 1, context: { ...ctx, active_test: false } });
    if (porCodigo.length) return `Ya existe en Odoo con el código ${ref} (producto ${porCodigo[0].id}): ${sugerencia}`;

    const porExtId = await callOdoo('ir.model.data', 'search_read',
        [[['name', '=', prod.scraper_sku], ['model', '=', 'product.product']]],
        { fields: ['res_id'], limit: 1 });
    if (porExtId.length) return `Ya existe en Odoo con el ID externo ${prod.scraper_sku} (producto ${porExtId[0].res_id}): ${sugerencia}`;

    return null;
}

// ─── ejecutarAccion ────────────────────────────────────────────────────────────

async function ejecutarAccion(prod, preventasCompanyId, pool) {
    const ctx = { allowed_company_ids: [preventasCompanyId] };

    // Crear y publicar (nota 200): se crea y queda publicado en la web con su categoría
    if (prod.estado === 'solo_scraper') {
        const { templateId, variantId } = await crearEnOdoo(prod, preventasCompanyId, pool);
        return publicarEnWeb({ ...prod, odoo_product_id: variantId, odoo_web_categ_id: null }, templateId, ctx, pool);
    }

    // Publicar (nota 200): activo en Odoo y con stock en el proveedor, pero no se veía en la web
    if (prod.estado === 'publicar') {
        const templateId = prod.odoo_template_id || await templateDeVariante(prod.odoo_product_id);
        if (!templateId) throw new Error(`Producto ${prod.odoo_ref || prod.odoo_product_id} sin template en Odoo`);
        const aviso = await publicarEnWeb(prod, templateId, ctx, pool);
        await pool.query(`UPDATE preventas_sync_state SET estado = 'sin_cambios' WHERE id = $1`, [prod.id]);
        return aviso;
    }

    // Completar categoría (nota 200): ya publicado, le falta la categoría interna o la web
    if (prod.estado === 'categoria') {
        const templateId = prod.odoo_template_id || await templateDeVariante(prod.odoo_product_id);
        if (!templateId) throw new Error(`Producto ${prod.odoo_ref || prod.odoo_product_id} sin template en Odoo`);
        const aviso = await completarCategoria(prod, templateId, ctx, pool);
        await pool.query(`UPDATE preventas_sync_state SET estado = 'sin_cambios' WHERE id = $1`, [prod.id]);
        return aviso;
    }

    // ─── Archivar / desarchivar — usa action_archive/unarchive en product.template
    // para que afecte el template y todas sus variantes (comportamiento correcto en Odoo).
    if (ESTADOS_INACTIVACION.includes(prod.estado)) {
        const templateId = prod.odoo_template_id;
        if (!templateId) {
            throw new Error(`Producto ${prod.odoo_ref || prod.odoo_product_id} sin template_id en cache — hacé un sync de Odoo primero`);
        }

        console.log(`📦 inactivar: llamando Odoo write active=false → template ${templateId}, ctx:`, JSON.stringify(ctx));
        const writeResult = await callOdoo('product.template', 'write', [[templateId], { active: false }], { context: ctx });
        console.log(`📦 inactivar: Odoo respondió:`, JSON.stringify(writeResult));
        console.log(`✅ inactivar: template ${templateId} (${prod.odoo_ref || prod.scraper_sku}) inactivado en Odoo Preventas`);

        await pool.query(
            `UPDATE odoo_products_cache SET active = false WHERE template_id = $1 AND company = 'preventas'`,
            [templateId]
        );
        await pool.query(
            `UPDATE preventas_sync_state SET estado = 'sin_cambios' WHERE id = $1`, [prod.id]
        );
        return;
    }

    if (prod.estado === 'activar') {
        const templateId = prod.odoo_template_id;
        if (templateId) {
            await callOdoo('product.template', 'action_unarchive', [[templateId]], { context: ctx });
            console.log(`✅ activar: template ${templateId} (${prod.odoo_ref || prod.scraper_sku}) desarchivado en Odoo Preventas`);
            await pool.query(
                `UPDATE odoo_products_cache SET active = true WHERE template_id = $1 AND company = 'preventas'`,
                [templateId]
            );
        } else {
            await callOdoo('product.product', 'write',
                [[prod.odoo_product_id], { active: true }], { context: ctx });
            await pool.query(
                `UPDATE odoo_products_cache SET active = true WHERE odoo_id = $1 AND company = 'preventas'`,
                [prod.odoo_product_id]
            );
        }
        // Activar y publicar (nota 200)
        const aviso = await publicarEnWeb(prod, templateId || await templateDeVariante(prod.odoo_product_id), ctx, pool);
        await pool.query(
            `UPDATE preventas_sync_state SET estado = 'sin_cambios' WHERE id = $1`, [prod.id]
        );
        return aviso;
    }

    // Construir los cambios a enviar a Odoo (precio + categ + ref)
    const updates = {};

    switch (prod.estado) {
        case 'precio_sube':
        case 'precio_baja':
            updates.lst_price      = Number(prod.precio_preventas);
            updates.standard_price = Number(prod.costo);
            break;
    }

    // Actualizar categoría en Odoo si la regla la define
    if (prod.odoo_categ_id_preventas) {
        updates.categ_id = prod.odoo_categ_id_preventas;
    }

    // Write-back de código de referencia: si Odoo no tiene default_code, agregarlo.
    // Formato Preventas: PRE + SKU del proveedor.
    let refCode = null;
    if (prod.odoo_product_id && !prod.odoo_internal_ref && prod.scraper_sku) {
        refCode = prod.scraper_sku.startsWith('PRE')
            ? prod.scraper_sku
            : `PRE${prod.scraper_sku}`;
        updates.default_code = refCode;
    }

    // Ejecutar update en Odoo solo si hay algo que cambiar
    if (Object.keys(updates).length > 0) {
        await callOdoo('product.product', 'write',
            [[prod.odoo_product_id], updates], { context: ctx });
        console.log(`✅ ${prod.estado} aplicado: ${prod.scraper_sku || prod.odoo_ref} ${JSON.stringify(updates)}`);
    }

    // Actualizar cache con los nuevos precios para que el recomputo no revierta el estado
    if (updates.standard_price !== undefined && prod.odoo_product_id) {
        await pool.query(
            `UPDATE odoo_products_cache
             SET standard_price = $1, list_price = $2
             WHERE odoo_id = $3 AND company = 'preventas'`,
            [updates.standard_price, updates.lst_price ?? null, prod.odoo_product_id]
        );
    }

    // Actualizar cache local con ref si se escribió
    if (refCode) {
        await pool.query(
            `UPDATE odoo_products_cache SET internal_ref = $1 WHERE odoo_id = $2 AND company = 'preventas'`,
            [refCode, prod.odoo_product_id]
        );
        console.log(`🔗 Referencia escrita: ${refCode} → producto ${prod.odoo_product_id}`);
    }

    // Sincronizar imagen solo si Odoo no tiene una y tenemos URL del scraper
    if (prod.image_url && !prod.odoo_has_image && prod.odoo_template_id) {
        await syncImage(prod.odoo_template_id, prod.image_url, ctx, pool, prod.odoo_product_id);
    }

    await pool.query(
        `UPDATE preventas_sync_state SET estado = 'sin_cambios' WHERE id = $1`, [prod.id]);
}

// ─── crearEnOdoo ──────────────────────────────────────────────────────────────

async function crearEnOdoo(prod, preventasCompanyId, pool) {
    const ctx = { allowed_company_ids: [preventasCompanyId] };

    // Formato Preventas: PRE + SKU del proveedor (que ya tiene el prefijo del proveedor)
    // Ej: scraper_sku="CAST001" → internalRef="PRECAST001"
    const internalRef = refPreventas(prod.scraper_sku);

    // Defensa final: nunca crear un producto a $0 (applyChanges ya lo filtra antes)
    const listPrice = Number(prod.precio_preventas);
    const costPrice = Number(prod.costo);
    if (!(listPrice > 0) || !(costPrice > 0)) {
        throw new Error(`Precio inválido para crear ${prod.scraper_sku}: costo=${prod.costo}, precio=${prod.precio_preventas}`);
    }

    const templateData = {
        name:           prod.scraper_name,
        default_code:   internalRef,
        list_price:     listPrice,
        standard_price: costPrice,
        company_id:     preventasCompanyId,
        type:           'consu',
        active:         true,
    };
    if (prod.odoo_categ_id_preventas) {
        templateData.categ_id = prod.odoo_categ_id_preventas;
    }

    const templateId = await callOdoo('product.template', 'create', [templateData], { context: ctx });

    const variants = await callOdoo('product.product', 'search_read',
        [[['product_tmpl_id', '=', templateId]]],
        { fields: ['id'], context: ctx, limit: 1 }
    );
    const variantId = variants[0]?.id;
    if (!variantId) throw new Error(`No se encontró variante para template ${templateId}`);

    // Usar search_read + create para evitar error si el external ID ya existe
    // (puede pasar si el run anterior falló a mitad)
    const existingExtId = await callOdoo('ir.model.data', 'search_read',
        [[['name', '=', prod.scraper_sku], ['model', '=', 'product.product'], ['module', '=', '__import__']]],
        { fields: ['id'], limit: 1, context: ctx }
    );
    if (existingExtId.length === 0) {
        await callOdoo('ir.model.data', 'create', [{
            name:   prod.scraper_sku,
            model:  'product.product',
            res_id: variantId,
            module: '__import__',
        }], { context: ctx });
    }

    // Actualizar sync_state: ya está relacionado
    await pool.query(`
        UPDATE preventas_sync_state
        SET odoo_product_id = $1, match_type = 'exact_sku', match_score = 100, estado = 'sin_cambios'
        WHERE id = $2
    `, [variantId, prod.id]);

    // Insertar en cache local (con el template, para la foto y "Actualizar foto en Odoo").
    // $6 se castea a text en los dos usos: sin el cast Postgres lo deduce varchar en la
    // columna y text en REGEXP_REPLACE, y falla todo el INSERT (nota 182)
    await pool.query(`
        INSERT INTO odoo_products_cache
            (odoo_id, company, name, internal_ref, list_price, standard_price, active,
             external_id, ext_id_clean, template_id, has_image, synced_at)
        VALUES ($1, 'preventas', $2, $3, $4, $5, true,
                $6::text, UPPER(REGEXP_REPLACE($6::text, '[^A-Z0-9]', '', 'g')), $7, false, NOW())
        ON CONFLICT (odoo_id, company) DO UPDATE SET
            name = EXCLUDED.name, internal_ref = EXCLUDED.internal_ref,
            list_price = EXCLUDED.list_price, standard_price = EXCLUDED.standard_price,
            external_id = EXCLUDED.external_id, ext_id_clean = EXCLUDED.ext_id_clean,
            template_id = EXCLUDED.template_id,
            active = true, synced_at = NOW()
    `, [variantId, prod.scraper_name, internalRef,
        Number(prod.precio_preventas) || 0, Number(prod.costo) || 0, prod.scraper_sku, templateId]);

    // Sin foto del proveedor, la del producto de Neggo vinculado (nota 203)
    const foto = prod.neggo_foto_template_id ? `/api/products/odoo-image/neggo/${prod.neggo_foto_template_id}` : prod.image_url;
    if (foto) await syncImage(templateId, foto, ctx, pool, variantId);
    console.log(`✅ Creado en Odoo Preventas: ${prod.scraper_sku} (variant: ${variantId})`);
    return { templateId, variantId };
}

// ─── Publicar en la web de Precompras (nota 200) ──────────────────────────────
// La regla de categoría vale para la categoría interna y para la web: las dos se llaman igual en
// Odoo (product.category y product.public.category, con ids distintos), así que la web se busca
// por nombre. Si no hay una categoría web con ese nombre, se publica igual y se avisa.

const CATEGORIAS_WEB_TTL_MS = 10 * 60 * 1000;
let categoriasWebCache = { at: 0, lista: null };

/** Categorías web que puede usar Precompras: las de todas las tiendas o las de la suya */
async function categoriasWeb(ctx) {
    if (categoriasWebCache.lista && Date.now() - categoriasWebCache.at < CATEGORIAS_WEB_TTL_MS) {
        return categoriasWebCache.lista;
    }
    const [publicas, webs] = await Promise.all([
        callOdoo('product.public.category', 'search_read', [[]], { fields: ['id', 'name', 'website_id'], context: ctx }),
        callOdoo('website', 'search_read', [[['company_id', 'in', ctx.allowed_company_ids]]], { fields: ['id'], context: ctx }),
    ]);
    const propias = new Set(webs.map(w => w.id));
    const lista = publicas
        .filter(c => !c.website_id || propias.has(Array.isArray(c.website_id) ? c.website_id[0] : c.website_id))
        // Primero las de todas las tiendas (ej. "Navidad" está repetida en la de Neggo)
        .sort((a, b) => Number(!!a.website_id) - Number(!!b.website_id));
    categoriasWebCache = { at: Date.now(), lista };
    return lista;
}

/** Categoría web con el mismo nombre que la de Preventas, o null */
async function categoriaWebPara(nombre, ctx) {
    const clave = claveCategoria(nombre);
    if (!clave) return null;
    return (await categoriasWeb(ctx)).find(c => claveCategoria(c.name) === clave) || null;
}

/**
 * Publica el producto en la web de Precompras con la categoría de la regla (o la que ya tenía).
 * Devuelve un aviso si quedó publicado sin categoría web, o null.
 */
async function publicarEnWeb(prod, templateId, ctx, pool) {
    if (!templateId) throw new Error(`Producto ${prod.odoo_ref || prod.scraper_sku} sin template: no se pudo publicar`);
    const categoria = categoriaPublicacion(prod);
    const valores = { website_published: true };
    // La categoría interna de la regla pisa la de Odoo (igual que al actualizar precio)
    if (prod.odoo_categ_id_preventas) valores.categ_id = prod.odoo_categ_id_preventas;

    let web = null;
    if (!prod.odoo_web_categ_id) {
        web = await categoriaWebPara(categoria, ctx);
        // [4, id] agrega sin borrar otras: [6, 0, ...] falla si alguna está en uso (ver Ingreso)
        if (web) valores.public_categ_ids = [[4, web.id]];
    }

    await callOdoo('product.template', 'write', [[templateId], valores], { context: ctx });
    await pool.query(
        `UPDATE odoo_products_cache
         SET is_published = true,
             web_categ_id   = COALESCE($2, web_categ_id),
             web_categ_name = COALESCE($3, web_categ_name)
         WHERE template_id = $1 AND company = 'preventas'`,
        [templateId, web?.id || null, web?.name || null]
    );
    console.log(`✅ Publicado en la web: ${prod.scraper_sku || prod.odoo_ref} (template ${templateId})${web ? ` en "${web.name}"` : ''}`);

    if (!prod.odoo_web_categ_id && !web) {
        return `Publicado sin categoría web: en Odoo no hay una categoría web "${String(categoria).split('/').pop().trim()}"`;
    }
    return null;
}

// Producto de Odoo sin categoría interna ("All" es la de Odoo por defecto: no cuenta)
const sinCategoriaInterna = nombre => !String(nombre || '').trim() || /^all(\s*\/|$)/i.test(String(nombre).trim());

/**
 * Completa lo que le falta a un producto ya publicado: la categoría interna (de la regla) y la web
 * (la que se llama igual). No cambia una categoría que ya tenga. Devuelve un aviso o null.
 */
async function completarCategoria(prod, templateId, ctx, pool) {
    const categoria = categoriaPublicacion(prod);
    const valores = {};
    const faltaInterna = sinCategoriaInterna(prod.odoo_categoria);
    if (faltaInterna && prod.odoo_categ_id_preventas) valores.categ_id = prod.odoo_categ_id_preventas;

    let web = null;
    if (!prod.odoo_web_categ_id) {
        web = await categoriaWebPara(categoria, ctx);
        if (web) valores.public_categ_ids = [[4, web.id]];
    }

    if (Object.keys(valores).length > 0) {
        await callOdoo('product.template', 'write', [[templateId], valores], { context: ctx });
        await pool.query(
            `UPDATE odoo_products_cache
             SET categ_id_odoo  = COALESCE($2, categ_id_odoo),
                 categ_name     = COALESCE($3, categ_name),
                 web_categ_id   = COALESCE($4, web_categ_id),
                 web_categ_name = COALESCE($5, web_categ_name)
             WHERE template_id = $1 AND company = 'preventas'`,
            [templateId, valores.categ_id || null, valores.categ_id ? (prod.regla_categoria_preventas || null) : null,
             web?.id || null, web?.name || null]
        );
        console.log(`✅ Categoría completada: ${prod.scraper_sku || prod.odoo_ref} (template ${templateId})`
            + `${valores.categ_id ? ` interna "${prod.regla_categoria_preventas}"` : ''}${web ? ` web "${web.name}"` : ''}`);
    }

    if (!prod.odoo_web_categ_id && !web) {
        return `Sin categoría web: en Odoo no hay una categoría web "${String(categoria).split('/').pop().trim()}"`;
    }
    return null;
}

// Imagen de un producto de Neggo: se copia directo desde Odoo (la URL local es un proxy relativo)
const NEGGO_IMAGE_RE = /^\/api\/products\/odoo-image\/neggo\/(\d+)$/;

async function getImageBase64(imageUrl) {
    const m = imageUrl.match(NEGGO_IMAGE_RE);
    if (m) {
        const { neggo: neggoId } = await getCompanyIds();
        const data = await callOdoo('product.template', 'read',
            [[parseInt(m[1], 10)], ['image_1920']], { context: { allowed_company_ids: [neggoId] } });
        return data?.[0]?.image_1920 || null;
    }
    // Foto de una lista (PDF / Excel) guardada en la app: se lee del disco (nota 175)
    if (esFotoStorage(imageUrl)) {
        const buffer = await leerFotoStorage(imageUrl);
        if (!buffer) console.warn(`⚠️ No está la foto en el disco: ${imageUrl}`);
        return buffer ? buffer.toString('base64') : null;
    }
    const res = await fetch(urlDescargable(imageUrl));
    if (!res.ok) {
        console.warn(`⚠️ No se pudo descargar imagen: ${imageUrl} (${res.status})`);
        return null;
    }
    return Buffer.from(await res.arrayBuffer()).toString('base64');
}

async function syncImage(templateId, imageUrl, ctx, pool, variantId) {
    try {
        let base64 = await getImageBase64(imageUrl);
        if (!base64) return;
        // AVIF → JPG (Odoo no lo toma); lo que no es foto no se sube (nota 183)
        base64 = await fotoCompatibleBase64(base64);
        // Escribir en product.template con el template ID correcto
        await callOdoo('product.template', 'write', [[templateId], { image_1920: base64 }], { context: ctx });
        // Marcar has_image = true en cache para no re-subir en futuros applies
        if (pool && variantId) {
            await pool.query(
                `UPDATE odoo_products_cache SET has_image = true WHERE odoo_id = $1 AND company = 'preventas'`,
                [variantId]
            );
        }
        console.log(`🖼️ Imagen sincronizada: template ${templateId}`);
    } catch (err) {
        console.warn(`⚠️ No se pudo sincronizar imagen para template ${templateId}:`, err.message);
    }
}

// =============================================
// actualizarFotoOdoo — "Actualizar foto en Odoo" (nota 181)
// Pisa la foto del producto de Odoo Preventas con la del proveedor, aunque Odoo ya tenga una
// (al aplicar, la foto solo se sube si Odoo no tiene). Escribe en Odoo: image_1920 del template.
// Devuelve { template_id } o lanza un error con status.
// =============================================
const { olvidarFotoOdoo } = require('./odooImageService');
const { fotoCompatibleBase64 } = require('./fotoFormato');

// Template de una variante de Preventas leído de Odoo (solo lectura). null si ya no existe.
async function templateDeVariante(variantId) {
    const { preventas: preventasId } = await getCompanyIds();
    const rows = await callOdoo('product.product', 'read', [[variantId], ['product_tmpl_id']],
        { context: { allowed_company_ids: [preventasId], active_test: false } });
    const tmpl = rows?.[0]?.product_tmpl_id;
    return Array.isArray(tmpl) ? tmpl[0] : (tmpl || null);
}

async function actualizarFotoOdoo(pool, { supplierProductId }) {
    const { rows: [fila] } = await pool.query(`
        SELECT sp.image_url, opc.template_id, pss.odoo_product_id
        FROM preventas_sync_state pss
        JOIN supplier_products sp ON sp.id = pss.supplier_product_id
        LEFT JOIN odoo_products_cache opc ON opc.odoo_id = pss.odoo_product_id AND opc.company = 'preventas'
        WHERE pss.supplier_product_id = $1
        LIMIT 1
    `, [supplierProductId]);
    if (!fila) throw Object.assign(new Error('Ese producto ya no está en la lista: recalculá'), { status: 404 });
    if (!fila.odoo_product_id) throw Object.assign(new Error('Ese producto todavía no está en Odoo'), { status: 400 });
    // Recién creado y todavía no está en el cache de Odoo: el template se lee de Odoo (nota 182)
    if (!fila.template_id) fila.template_id = await templateDeVariante(fila.odoo_product_id);
    if (!fila.template_id) throw Object.assign(new Error('El producto ya no está en Odoo: sincronizá Odoo'), { status: 400 });
    if (!fila.image_url) throw Object.assign(new Error('El proveedor no tiene foto de este producto'), { status: 400 });
    // Placeholder de Tiendanube: pasa como foto pero no es la del producto
    if (/no-photo/i.test(fila.image_url)) {
        throw Object.assign(new Error('La foto del proveedor es el cartel "sin foto" de su web'), { status: 400 });
    }

    let base64 = null;
    try {
        base64 = await getImageBase64(fila.image_url);
    } catch (err) {
        console.warn(`⚠️ No se pudo leer la foto ${fila.image_url}:`, err.message);
    }
    if (!base64) throw Object.assign(new Error('No se pudo descargar la foto del proveedor'), { status: 502 });
    // AVIF (Alif, Nurcell) → JPG; si no es una foto, el error dice qué llegó (nota 183)
    base64 = await fotoCompatibleBase64(base64);

    const { preventas: preventasId } = await getCompanyIds();
    if (!preventasId) throw Object.assign(new Error('No se encontró la empresa Preventas en Odoo'), { status: 503 });
    await callOdoo('product.template', 'write', [[fila.template_id], { image_1920: base64 }],
        { context: { allowed_company_ids: [preventasId] } });
    await pool.query(
        `UPDATE odoo_products_cache SET has_image = true WHERE template_id = $1 AND company = 'preventas'`,
        [fila.template_id]
    );
    // La copia en disco quedó vieja: el próximo pedido la compara con Odoo y la refresca
    olvidarFotoOdoo('preventas', 'template', fila.template_id);
    console.log(`🖼️ Foto actualizada en Odoo Preventas: template ${fila.template_id} (oferta ${supplierProductId})`);
    return { template_id: fila.template_id };
}

module.exports = { getProductsToSync, applyChanges, getResumen, rechazarVinculo, actualizarFotoOdoo, getImageBase64, SIN_FOTO_SQL, FOTO_PROVEEDOR_SQL, NEGGO_FOTO_SUBQ };
