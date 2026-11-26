// Servicio de integración con Odoo 19
// Cubre productos, partners, órdenes de compra y cotizaciones de venta

const { callOdoo, getCompanyIds } = require('../config/odoo');
const { conLeyendaNoUsar } = require('../utils/noUsar');

// =============================================
// Helpers internos
// =============================================

/**
 * Resuelve companyKey ('neggo' | 'preventas') al ID numérico de Odoo.
 * Lanza error claro si la clave no existe en el cache.
 *
 * @param {string} companyKey
 * @returns {Promise<number>}
 */
async function resolveCompanyId(companyKey) {
    const ids = await getCompanyIds();
    const id = ids[companyKey];
    if (!id) {
        throw new Error(`Company key inválida o no encontrada en Odoo: "${companyKey}"`);
    }
    return id;
}

/**
 * Construye el kwargs con context multi-empresa para Odoo.
 *
 * @param {number} companyId
 * @param {object} [extraKwargs={}]
 * @returns {object}
 */
function withCompany(companyId, extraKwargs = {}) {
    return {
        ...extraKwargs,
        context: {
            ...(extraKwargs.context || {}),
            allowed_company_ids: [companyId]
        }
    };
}

// =============================================
// PRODUCTOS
// =============================================

/**
 * Trae productos de Odoo paginados, filtrados por empresa.
 * Soporta búsqueda por nombre/referencia interna y por categoría.
 *
 * @param {string} companyKey — 'neggo' | 'preventas'
 * @param {object} opts
 * @param {number} [opts.offset=0]
 * @param {number} [opts.limit=100]
 * @param {string} [opts.search=''] — filtra por name o default_code
 * @param {number|null} [opts.category=null] — ID de categ_id
 * @returns {Promise<Array>}
 */
async function getProducts(companyKey, { offset = 0, limit = 100, search = '', category = null } = {}) {
    const companyId = await resolveCompanyId(companyKey);

    const domain = [['company_id', '=', companyId], ['active', '=', true]];

    if (search) {
        domain.push('|');
        domain.push(['name', 'ilike', search]);
        domain.push(['default_code', 'ilike', search]);
    }

    if (category !== null) {
        domain.push(['categ_id', '=', category]);
    }

    const fields = [
        'id', 'name', 'default_code', 'barcode',
        'list_price', 'standard_price', 'categ_id',
        'qty_available', 'active', 'company_id'
    ];

    return callOdoo(
        'product.product',
        'search_read',
        [domain],
        withCompany(companyId, { fields, offset, limit })
    );
}

/**
 * Trae un producto completo por ID.
 *
 * @param {number} productId
 * @param {string} companyKey
 * @returns {Promise<object|null>}
 */
async function getProductById(productId, companyKey) {
    const companyId = await resolveCompanyId(companyKey);

    const fields = [
        'id', 'name', 'default_code', 'barcode',
        'list_price', 'standard_price', 'categ_id',
        'qty_available', 'active', 'company_id',
        'description', 'type', 'uom_id'
    ];

    const results = await callOdoo(
        'product.product',
        'search_read',
        [[['id', '=', productId], ['company_id', '=', companyId]]],
        withCompany(companyId, { fields, limit: 1 })
    );

    return results.length > 0 ? results[0] : null;
}

/**
 * Actualiza standard_price (costo) y list_price (precio de venta) de un producto.
 * Si se provee categId, también actualiza categ_id en Odoo.
 *
 * @param {number} productId
 * @param {number} cost — standard_price
 * @param {number} salePrice — list_price
 * @param {string} companyKey
 * @param {number|null} [categId=null] — categ_id de Odoo (opcional)
 * @returns {Promise<boolean>} true si Odoo confirmó la escritura
 */
async function updateProductPrices(productId, cost, salePrice, companyKey, categId = null) {
    const companyId = await resolveCompanyId(companyKey);

    const vals = {};
    const costN = Number(cost);
    const saleN = salePrice == null || salePrice === '' ? null : Number(salePrice);
    if (Number.isFinite(costN)) vals.standard_price = costN;
    if (Number.isFinite(saleN)) vals.list_price = saleN;
    if (categId) vals.categ_id = categId;
    if (Object.keys(vals).length === 0) return false;

    const result = await callOdoo(
        'product.product',
        'write',
        [[productId], vals],
        withCompany(companyId)
    );

    console.log(`✅ Precios actualizados en Odoo — producto ${productId} [${companyKey}]: costo=${cost}, venta=${salePrice}${categId ? `, categ=${categId}` : ''}`);
    return result;
}

/**
 * Escribe costo y/o precio de venta de un producto, solo los campos que vienen (nota 271).
 * A diferencia de updateProductPrices, un costo vacío no se manda (no lo pisa con 0).
 *
 * @param {number} productId — product.product id
 * @param {{standard_price?: number|null, list_price?: number|null}} campos
 * @param {string} companyKey — 'neggo' | 'preventas'
 */
async function writeProductPrices(productId, campos, companyKey) {
    const vals = {};
    for (const k of ['standard_price', 'list_price']) {
        const v = campos[k];
        if (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v))) vals[k] = Number(v);
    }
    if (Object.keys(vals).length === 0) return false;
    const companyId = await resolveCompanyId(companyKey);
    return callOdoo('product.product', 'write', [[productId], vals], withCompany(companyId));
}

/**
 * Trae el árbol de categorías de productos de Odoo para una empresa.
 * Usa el campo complete_name que incluye la ruta completa (ej: "All / Electrónica / Audio").
 *
 * @param {string} companyKey — 'neggo' | 'preventas'
 * @returns {Promise<Array<{id, name, complete_name}>>}
 */
async function getProductCategories(companyKey) {
    const companyId = await resolveCompanyId(companyKey);
    return callOdoo(
        'product.category',
        'search_read',
        [[]],
        withCompany(companyId, {
            fields: ['id', 'name', 'complete_name'],
            limit: 500,
            order: 'complete_name asc'
        })
    );
}

/**
 * Actualiza la cantidad (stock) de un producto en Odoo
 * Se suma la cantidad delta al stock actual
 *
 * @param {number} productId
 * @param {number} quantityDelta — cantidad a sumar (puede ser negativa)
 * @param {string} companyKey — 'neggo' | 'preventas'
 * @returns {Promise<{success, new_qty, old_qty}>}
 */
async function updateProductQty(productId, quantityDelta, companyKey) {
    const companyId = await resolveCompanyId(companyKey);

    // Traer cantidad actual en Odoo
    const currentProduct = await callOdoo(
        'product.product',
        'read',
        [[productId], ['qty_available']],
        withCompany(companyId)
    );

    if (!currentProduct || currentProduct.length === 0) {
        throw new Error(`Producto ${productId} no encontrado en Odoo`);
    }

    const oldQty = currentProduct[0].qty_available || 0;
    const newQty = oldQty + quantityDelta;

    // Escribir nueva cantidad
    await callOdoo(
        'product.product',
        'write',
        [[productId], { qty_available: newQty }],
        withCompany(companyId)
    );

    console.log(`✅ Stock actualizado en Odoo — producto ${productId} [${companyKey}]: ${oldQty} → ${newQty}`);

    return {
        success: true,
        old_qty: oldQty,
        new_qty: newQty
    };
}

/**
 * Crea un producto en Odoo.
 * Usa product.template (no product.product) para soportar detailed_type en Odoo 17+/19.
 * En Odoo 17+, type='product' fue eliminado; la forma correcta es detailed_type='product'
 * sobre product.template. Retorna el ID del product.product (variante) recién creado.
 *
 * @param {object} values — campos del producto (name, default_code, detailed_type, etc.)
 * @param {string} companyKey
 * @returns {Promise<number>} ID del product.product creado
 */
async function createProduct(values, companyKey) {
    const companyId = await resolveCompanyId(companyKey);

    const { standard_price, ...templateValues } = values;
    const productData = { ...templateValues, company_id: companyId };

    // 1. Crear product.template
    const tmplId = await callOdoo(
        'product.template',
        'create',
        [productData],
        withCompany(companyId)
    );

    if (!tmplId) throw new Error('No se pudo crear el template del producto');

    // 2. Obtener el product.product via búsqueda por product_tmpl_id (más robusto que leer product_variant_ids)
    const variants = await callOdoo(
        'product.product',
        'search_read',
        [[['product_tmpl_id', '=', tmplId]]],
        withCompany(companyId, { fields: ['id'], limit: 1 })
    );

    const newId = variants?.[0]?.id;
    if (!newId) throw new Error(`Template ${tmplId} creado pero sin variante product.product`);

    // 3. Escribir standard_price explícitamente en la variante — en Odoo a veces no se propaga desde el template
    if (standard_price !== undefined) {
        try {
            await callOdoo(
                'product.product',
                'write',
                [[newId], { standard_price }],
                withCompany(companyId)
            );
        } catch (e) {
            console.warn(`⚠️ No se pudo setear standard_price en variante ${newId}:`, e.message);
        }
    }

    console.log(`✅ Producto creado en Odoo [${companyKey}] — template: ${tmplId}, variante: ${newId}`);
    return newId;
}

// =============================================
// PARTNERS
// =============================================

/**
 * Busca clientes en Odoo dentro de una empresa específica.
 * No filtra por customer_rank porque en muchas instalaciones no está seteado.
 *
 * @param {string} companyKey — 'neggo' | 'preventas'
 * @param {object} opts
 * @param {string} [opts.search='']
 * @param {number} [opts.limit=30]
 * @returns {Promise<Array>}
 */
async function getCustomers(companyKey, { search = '', limit = 30 } = {}) {
    const companyId = await resolveCompanyId(companyKey);

    // No filtramos por company_id en el domain — dejamos que allowed_company_ids
    // del contexto maneje la visibilidad multi-empresa. Filtrar por company_id
    // excluía clientes creados bajo otra empresa del grupo (ej: Neggo).
    const domain = [['active', '=', true]];
    if (search) domain.push(['name', 'ilike', search.trim()]);

    const fields = ['id', 'name', 'email', 'phone', 'vat', 'city', 'customer_rank'];

    return callOdoo(
        'res.partner',
        'search_read',
        [domain],
        withCompany(companyId, { fields, limit, order: 'customer_rank desc, name asc' })
    );
}

/**
 * Crea una orden de venta (sale.order) en Odoo con sus líneas.
 * Retorna { id, name } donde name es el número de orden (ej: "S00042").
 *
 * @param {number} partnerId — ID del cliente en Odoo
 * @param {Array<{ product_id: number|false, name: string, quantity: number, unit_price: number }>} lines
 * @param {string} companyKey — 'neggo' | 'preventas'
 * @returns {Promise<{ id: number, name: string }>}
 */
async function createSaleOrder(partnerId, lines, companyKey, extra = {}) {
    const companyId = await resolveCompanyId(companyKey);

    const orderLines = lines.map(line => [0, 0, {
        product_id:       line.product_id || false,
        name:             line.name,
        product_uom_qty:  line.quantity,
        price_unit:       line.unit_price,
    }]);

    const values = {
        partner_id: partnerId,
        order_line: orderLines,
    };
    if (extra.origin) values.origin = extra.origin;
    if (extra.client_order_ref) values.client_order_ref = extra.client_order_ref;
    if (extra.note) values.note = extra.note;
    if (Array.isArray(extra.tag_ids) && extra.tag_ids.length > 0) {
        values.tag_ids = [[6, 0, extra.tag_ids]];
    }

    const orderId = await callOdoo(
        'sale.order',
        'create',
        [values],
        withCompany(companyId)
    );

    if (!orderId) throw new Error('Odoo no retornó un ID de orden de venta');

    const [orderData] = await callOdoo(
        'sale.order',
        'read',
        [[orderId], ['name']],
        withCompany(companyId)
    );

    const name = orderData?.name || `S${String(orderId).padStart(5, '0')}`;

    console.log(`✅ Sale order creada en Odoo [${companyKey}] — ID: ${orderId}, nombre: ${name}, partner: ${partnerId}, líneas: ${lines.length}`);
    return { id: orderId, name };
}

/**
 * Busca una etiqueta de ventas (crm.tag) por nombre, sin distinguir
 * mayúsculas. Devuelve el id o null si no existe. No la crea.
 */
async function findSaleTagIdByName(name) {
    if (!name) return null;
    const tags = await callOdoo(
        'crm.tag',
        'search_read',
        [[['name', '=ilike', name]]],
        { fields: ['id', 'name'], order: 'id asc', limit: 1 }
    ) || [];
    return tags[0]?.id || null;
}

/**
 * De estas sale.order, devuelve los ids de las que tienen la etiqueta. Solo lectura.
 */
async function findSaleOrderIdsWithTag(orderIds, tagName, companyKey) {
    if (!Array.isArray(orderIds) || orderIds.length === 0) return [];
    const companyId = await resolveCompanyId(companyKey);
    return await callOdoo(
        'sale.order',
        'search',
        [[['id', 'in', orderIds], ['tag_ids.name', '=ilike', tagName]]],
        withCompany(companyId)
    ) || [];
}

/**
 * Agrega etiquetas a una sale.order sin sacarle las que ya tiene.
 */
async function addSaleOrderTags(orderId, tagIds, companyKey) {
    if (!orderId || !Array.isArray(tagIds) || tagIds.length === 0) return false;
    const companyId = await resolveCompanyId(companyKey);
    await callOdoo(
        'sale.order',
        'write',
        [[orderId], { tag_ids: tagIds.map((id) => [4, id]) }],
        withCompany(companyId)
    );
    return true;
}

/**
 * Crea un nuevo cliente (res.partner) en Odoo como partner global (sin company_id)
 * para que sea accesible desde todas las empresas.
 *
 * @param {{ name: string, phone?: string, mobile?: string, email?: string }} data
 * @param {string} companyKey
 * @returns {Promise<{ id: number, name: string }>}
 */
async function createCustomer(data, companyKey) {
    const companyId = await resolveCompanyId(companyKey);

    const partnerId = await callOdoo(
        'res.partner',
        'create',
        [{
            name:          data.name,
            phone:         data.phone || false,
            email:         data.email || false,
            company_id:    false,
            customer_rank: 1,
        }],
        withCompany(companyId)
    );

    if (!partnerId) throw new Error('Odoo no retornó un ID para el nuevo cliente');
    console.log(`✅ Cliente creado en Odoo [global] — ID: ${partnerId}, nombre: ${data.name}`);
    return { id: partnerId, name: data.name };
}

/**
 * Trae un partner por ID con sus campos de contacto.
 * Útil para refrescar datos de cliente desde Odoo.
 *
 * @param {number} partnerId
 * @param {string} companyKey
 * @returns {Promise<object|null>}
 */
async function getCustomerById(partnerId, companyKey) {
    const companyId = await resolveCompanyId(companyKey);
    const results = await callOdoo(
        'res.partner',
        'read',
        [[partnerId], ['id', 'name', 'phone', 'email', 'city', 'vat', 'company_id']],
        withCompany(companyId)
    );
    return results?.[0] ?? null;
}

/**
 * Garantiza que un partner sea accesible en la empresa indicada.
 * Primero intenta leer por ID. Si no es visible, busca por nombre exacto.
 * Si tampoco existe, lo crea como partner global.
 *
 * @param {number} partnerId
 * @param {string} partnerName
 * @param {string} companyKey — 'neggo' | 'preventas'
 * @returns {Promise<number>} ID del partner (puede ser el original u otro)
 */
async function ensurePartner(partnerId, partnerName, companyKey) {
    const companyId = await resolveCompanyId(companyKey);

    // Leer el partner e inspeccionar su company_id
    try {
        const [p] = await callOdoo(
            'res.partner',
            'read',
            [[partnerId], ['id', 'name', 'company_id']],
            withCompany(companyId)
        ) || [];
        if (p) {
            const pCompany = Array.isArray(p.company_id) ? p.company_id[0] : p.company_id;

            // Global o misma empresa → compatible, usar tal cual
            if (!pCompany || pCompany === companyId) return partnerId;

            // Pertenece a otra empresa → intentar hacerlo global usando
            // el contexto de su empresa original (que es donde tenemos acceso)
            console.log(`⚠️ Partner ${partnerId} "${partnerName}" pertenece a empresa ${pCompany}, haciéndolo global`);
            try {
                await callOdoo(
                    'res.partner',
                    'write',
                    [[partnerId], { company_id: false }],
                    { context: { allowed_company_ids: [pCompany] } }
                );
                console.log(`✅ Partner ${partnerId} "${partnerName}" ahora es global`);
                return partnerId;
            } catch (writeErr) {
                console.log(`⚠️ No se pudo hacer global (${writeErr.message}), creando partner nuevo`);
            }
        }
    } catch {}

    // Buscar partner compatible (global o de la empresa destino) por nombre exacto
    const found = await callOdoo(
        'res.partner',
        'search_read',
        [[
            ['name', '=', partnerName],
            ['active', '=', true],
            '|',
            ['company_id', '=', false],
            ['company_id', '=', companyId],
        ]],
        withCompany(companyId, { fields: ['id', 'name'], limit: 1 })
    );
    if (found?.length) {
        console.log(`📦 Partner "${partnerName}" compatible en [${companyKey}]: ID ${found[0].id}`);
        return found[0].id;
    }

    // Última opción: crear globalmente con los datos del partner original
    let createData = { name: partnerName };
    try {
        const [orig] = await callOdoo(
            'res.partner',
            'read',
            [[partnerId], ['name', 'phone', 'email', 'city', 'vat']],
            withCompany(companyId)
        ) || [];
        if (orig) createData = { name: orig.name, phone: orig.phone || undefined, email: orig.email || undefined };
    } catch {}

    const created = await createCustomer(createData, companyKey);
    console.log(`✅ Partner "${partnerName}" creado globalmente para [${companyKey}]: ID ${created.id}`);
    return created.id;
}

/**
 * Reemplaza todas las líneas de un sale.order existente.
 * Usa (5,0,0) para borrar las existentes y (0,0,{...}) para agregar las nuevas.
 * Solo válido mientras la orden está en estado draft (cotización).
 *
 * @param {number} odooOrderId
 * @param {Array<{ product_id: number|false, name: string, quantity: number, unit_price: number }>} lines
 * @param {string} companyKey
 */
async function updateSaleOrderLines(odooOrderId, lines, companyKey) {
    const companyId = await resolveCompanyId(companyKey);
    const orderLines = [
        [5, 0, 0],
        ...lines.map(l => [0, 0, {
            product_id:      l.product_id || false,
            name:            l.name,
            product_uom_qty: l.quantity,
            price_unit:      l.unit_price,
        }])
    ];
    await callOdoo(
        'sale.order',
        'write',
        [[odooOrderId], { order_line: orderLines }],
        withCompany(companyId)
    );
    console.log(`✅ Líneas actualizadas [${companyKey}] orden ${odooOrderId}: ${lines.length} ítems`);
}

/**
 * Confirma una orden de venta (draft → sale).
 *
 * @param {number} odooOrderId
 * @param {string} companyKey
 */
/**
 * Archiva o desarchiva un producto en Odoo (active = false/true).
 * Opera sobre product.product (variante) y también sobre product.template.
 * Al archivar lo saca del PdV antes; al restaurar lo vuelve a poner en el PdV.
 *
 * @param {number} odooProductId — ID de product.product
 * @param {string} companyKey    — 'neggo' | 'preventas'
 * @param {boolean} archived     — true = archivar, false = restaurar
 */
async function setProductArchived(odooProductId, companyKey, archived = true) {
    const companyId = await resolveCompanyId(companyKey);
    // Sin active_test:false, search/read no ven productos ya archivados y Activar
    // escribía active en la variante (el template seguía apagado y no iba al PdV).
    const ctx = withCompany(companyId, { context: { active_test: false } });

    const variants = await callOdoo(
        'product.product',
        'read',
        [[odooProductId], ['product_tmpl_id', 'active']],
        ctx
    );
    if (!variants?.[0]) {
        throw new Error(`No encontré el producto ${odooProductId} en Odoo`);
    }
    const tmplRaw = variants[0].product_tmpl_id;
    const tmplId = Array.isArray(tmplRaw) ? tmplRaw[0] : tmplRaw;
    const posModel = tmplId ? 'product.template' : 'product.product';
    const posId = tmplId || odooProductId;

    // Odoo no deja archivar productos disponibles en el PdV mientras haya sesiones
    // abiertas: primero se saca el producto del PdV y recién después se archiva.
    if (archived) {
        await callOdoo(posModel, 'write', [[posId], { available_in_pos: false }], ctx);
        if (tmplId) {
            await callOdoo('product.template', 'action_archive', [[tmplId]], ctx);
        } else {
            await callOdoo('product.product', 'write', [[odooProductId], { active: false }], ctx);
        }
    } else {
        if (tmplId) {
            await callOdoo('product.template', 'action_unarchive', [[tmplId]], ctx);
        }
        await callOdoo('product.product', 'write', [[odooProductId], { active: true }], ctx);
        await callOdoo(posModel, 'write', [[posId], { available_in_pos: true }], ctx);
    }

    console.log(`✅ Producto odoo_id=${odooProductId} (tmpl=${tmplId}) ${archived ? 'archivado' : 'restaurado'} en Odoo [${companyKey}]`);
}

/**
 * Marca un producto "[NO USAR]" en Odoo (nota 118): le antepone la leyenda al nombre y lo archiva
 * si estaba activo. No toca precio, foto ni categoría; sacando la leyenda vuelve a la app.
 *
 * @param {number} odooProductId — ID de product.product
 * @param {string} companyKey    — 'neggo' | 'preventas'
 * @returns {Promise<{ nombreAnterior: string, nombre: string, archivado: boolean }>}
 */
async function marcarNoUsar(odooProductId, companyKey = 'neggo') {
    const companyId = await resolveCompanyId(companyKey);
    const ctx = withCompany(companyId, { context: { active_test: false } });

    const [producto] = await callOdoo(
        'product.product',
        'read',
        [[odooProductId], ['name', 'product_tmpl_id', 'active']],
        ctx
    );
    if (!producto) {
        throw new Error(`No encontré el producto ${odooProductId} en Odoo`);
    }
    const tmplRaw = producto.product_tmpl_id;
    const tmplId = Array.isArray(tmplRaw) ? tmplRaw[0] : tmplRaw;
    const nombre = conLeyendaNoUsar(producto.name);

    // El nombre vive en el template (la variante lo hereda)
    if (nombre !== producto.name) {
        if (tmplId) await callOdoo('product.template', 'write', [[tmplId], { name: nombre }], ctx);
        else await callOdoo('product.product', 'write', [[odooProductId], { name: nombre }], ctx);
    }
    if (producto.active) await setProductArchived(odooProductId, companyKey, true);

    console.log(`✅ Producto odoo_id=${odooProductId} marcado "[NO USAR]" en Odoo [${companyKey}]: "${producto.name}" → "${nombre}"`);
    return { nombreAnterior: producto.name, nombre, archivado: producto.active };
}

async function confirmSaleOrder(odooOrderId, companyKey) {
    const companyId = await resolveCompanyId(companyKey);
    await callOdoo(
        'sale.order',
        'action_confirm',
        [[odooOrderId]],
        withCompany(companyId)
    );
    console.log(`✅ Sale order ${odooOrderId} confirmada en Odoo [${companyKey}]`);
}

async function getSaleOrderHeader(odooOrderId, companyKey) {
    const companyId = await resolveCompanyId(companyKey);
    const rows = await callOdoo(
        'sale.order',
        'read',
        [[odooOrderId], ['id', 'name', 'state', 'invoice_status', 'invoice_count', 'invoice_ids', 'pos_order_count', 'picking_ids']],
        withCompany(companyId)
    );
    const row = rows?.[0];
    if (!row) return null;
    const picking_ids = Array.isArray(row.picking_ids) ? row.picking_ids : [];
    const invoice_ids = Array.isArray(row.invoice_ids) ? row.invoice_ids : [];
    const [withCount] = await attachDonePickingCounts(companyKey, [{ id: row.id, picking_ids }]);
    return {
        id: row.id,
        name: row.name,
        state: row.state,
        invoice_status: row.invoice_status || null,
        invoice_count: contarFacturas(row),
        invoice_ids,
        pos_order_count: Number(row.pos_order_count) || 0,
        picking_ids,
        pickings: withCount?.pickings || [],
        done_picking_count: withCount?.done_picking_count || 0,
    };
}

function contarFacturas(row) {
    const ids = Array.isArray(row?.invoice_ids) ? row.invoice_ids.filter(Boolean) : [];
    return Math.max(Number(row?.invoice_count) || 0, ids.length);
}

function mapMoveRow(r) {
    if (!r || r.id == null) return null;
    return {
        id: r.id,
        product_id: Array.isArray(r.product_id) ? r.product_id[0] : r.product_id,
        product_uom_qty: Number(r.product_uom_qty) || 0,
        quantity: Number(r.quantity) || 0,
        picked: !!r.picked,
        state: r.state || null,
        sale_line_id: Array.isArray(r.sale_line_id) ? r.sale_line_id[0] : (r.sale_line_id || null),
        picking_id: Array.isArray(r.picking_id) ? r.picking_id[0] : (r.picking_id || null),
    };
}

function mapPickingRow(row) {
    if (!row || row.id == null) return null;
    return {
        id: row.id,
        name: row.name || null,
        state: row.state || null,
        picking_type_code: row.picking_type_code || null,
        origin: row.origin || null,
        backorder_id: Array.isArray(row.backorder_id) ? row.backorder_id[0] : (row.backorder_id || null),
    };
}

function pickingEsEnvio1(row) {
    if (!row || row.state === 'cancel') return false;
    const code = row.picking_type_code;
    return !code || code === 'outgoing' || code === 'internal';
}

// Envíos de cada orden. Con withMoves trae las líneas de los envíos hechos
// (lo armado / controlado); sin eso alcanza para saber la etapa.
async function attachDonePickingCounts(companyKey, orders, { withMoves = true } = {}) {
    const allIds = [...new Set((orders || []).flatMap((o) => o.picking_ids || []).filter(Boolean))];
    let rows = [];
    const companyId = allIds.length ? await resolveCompanyId(companyKey) : null;
    if (allIds.length) {
        rows = await readByIds(
            'stock.picking',
            allIds,
            ['id', 'name', 'state', 'picking_type_code', 'backorder_id'],
            { allowed_company_ids: [companyId] }
        ) || [];
    }
    const conLineas = withMoves
        ? rows.filter((r) => r.state === 'done' && pickingEsEnvio1(r)).map((r) => r.id)
        : [];
    const movesByPicking = new Map();
    // Sin límite: un tope por lote cortaba líneas de pedidos grandes
    for (let i = 0; i < conLineas.length; i += 40) {
        const chunk = conLineas.slice(i, i + 40);
        const batch = await callOdoo(
            'stock.move',
            'search_read',
            [[['picking_id', 'in', chunk], ['state', '!=', 'cancel']]],
            withCompany(companyId, {
                fields: ['id', 'picking_id', 'product_id', 'product_uom_qty', 'quantity', 'picked', 'state', 'sale_line_id'],
            })
        ) || [];
        for (const m of batch) {
            const mapped = mapMoveRow(m);
            if (!mapped?.picking_id) continue;
            if (!movesByPicking.has(mapped.picking_id)) movesByPicking.set(mapped.picking_id, []);
            movesByPicking.get(mapped.picking_id).push(mapped);
        }
    }
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const o of orders || []) {
        const ids = o.picking_ids || [];
        o.pickings = ids.map((id) => byId.get(id)).filter(Boolean).map((r) => ({
            ...mapPickingRow(r),
            moves: movesByPicking.get(r.id) || [],
        }));
        o.done_picking_count = o.pickings.filter((p) => p.state === 'done' && pickingEsEnvio1(p)).length;
    }
    return orders;
}

function esAccionWizard(result) {
    return !!(result && typeof result === 'object' && result.type === 'ir.actions.act_window' && result.res_model);
}

/**
 * Primer transfer de la orden (envío 1). En depósito 2 pasos (pick_ship)
 * Odoo crea Recolectar (internal) al confirmar; el outgoing aparece después
 * de validar el pick. No crea pickings: solo lee el que Odoo armó.
 */
async function getFirstOutgoingPicking(odooOrderId, companyKey, orderName = null) {
    const companyId = await resolveCompanyId(companyKey);
    const header = await getSaleOrderHeader(odooOrderId, companyKey);
    const name = orderName || header?.name || null;
    const fields = ['id', 'name', 'state', 'picking_type_code', 'origin', 'backorder_id'];
    const kwargs = withCompany(companyId, { fields, order: 'id asc', limit: 40 });

    let rows = [];
    try {
        rows = await callOdoo(
            'stock.picking',
            'search_read',
            [[['sale_id', '=', odooOrderId], ['state', '!=', 'cancel']]],
            kwargs
        ) || [];
    } catch {
        rows = [];
    }

    const pickingIds = header?.picking_ids || [];
    if (!rows.length && pickingIds.length) {
        rows = await callOdoo(
            'stock.picking',
            'search_read',
            [[['id', 'in', pickingIds], ['state', '!=', 'cancel']]],
            kwargs
        ) || [];
    }
    if (!rows.length && name) {
        rows = await callOdoo(
            'stock.picking',
            'search_read',
            [[
                ['company_id', '=', companyId],
                ['origin', '=', name],
                ['state', '!=', 'cancel'],
            ]],
            kwargs
        ) || [];
    }
    const sorted = rows.filter(pickingEsEnvio1).slice().sort((a, b) => a.id - b.id);
    // 2 pasos: el Recolectar abierto. 1 paso: la entrega abierta. Si agregaron
    // productos en Odoo después de armar, el abierto es el nuevo. Si no, el primero.
    const hayInternal = sorted.some((r) => r.picking_type_code === 'internal');
    const code = hayInternal ? 'internal' : 'outgoing';
    const abierto = sorted.find((r) => r.state !== 'done' && (!r.picking_type_code || r.picking_type_code === code));
    return mapPickingRow(abierto || sorted[0]);
}

async function getPicking(pickingId, companyKey) {
    const companyId = await resolveCompanyId(companyKey);
    const rows = await callOdoo(
        'stock.picking',
        'read',
        [[pickingId], ['id', 'name', 'state', 'picking_type_code', 'origin', 'backorder_id']],
        withCompany(companyId)
    );
    return mapPickingRow(rows?.[0]);
}

async function getPickingMoves(pickingId, companyKey) {
    const companyId = await resolveCompanyId(companyKey);
    const rows = await callOdoo(
        'stock.move',
        'search_read',
        [[['picking_id', '=', pickingId]]],
        withCompany(companyId, {
            fields: ['id', 'product_id', 'product_uom_qty', 'quantity', 'picked', 'state', 'sale_line_id'],
            order: 'id asc',
        })
    ) || [];
    return rows.map(mapMoveRow).filter(Boolean);
}

async function writePickingMoveQuantities(writes, companyKey) {
    const companyId = await resolveCompanyId(companyKey);
    for (const w of writes || []) {
        if (!Number.isInteger(Number(w.id))) continue;
        await callOdoo(
            'stock.move',
            'write',
            [[Number(w.id)], { quantity: Number(w.quantity) || 0, picked: true }],
            withCompany(companyId)
        );
    }
}

const CAMPOS_MOVE_MOLDE = [
    'id', 'picking_id', 'picking_type_id', 'product_id', 'product_uom', 'product_uom_qty', 'state',
    'location_id', 'location_dest_id', 'location_final_id', 'procure_method',
    'reference_ids', 'rule_id', 'warehouse_id', 'origin', 'partner_id', 'sale_line_id',
];

function m2oId(v) {
    return Array.isArray(v) ? v[0] : (v || null);
}

// Copia de un move de la misma línea de venta, apuntando a otro envío
function moveDesdeMolde(molde, { pickingId, qty, companyId, picking = null }) {
    return {
        picking_id: pickingId,
        picking_type_id: m2oId(picking?.picking_type_id) || m2oId(molde.picking_type_id),
        product_id: m2oId(molde.product_id),
        product_uom: m2oId(molde.product_uom),
        product_uom_qty: qty,
        location_id: m2oId(picking?.location_id) || m2oId(molde.location_id),
        location_dest_id: m2oId(picking?.location_dest_id) || m2oId(molde.location_dest_id),
        location_final_id: m2oId(molde.location_final_id) || false,
        procure_method: molde.procure_method || 'make_to_stock',
        reference_ids: [[6, 0, molde.reference_ids || []]],
        rule_id: m2oId(molde.rule_id) || false,
        warehouse_id: m2oId(molde.warehouse_id) || false,
        origin: molde.origin || false,
        partner_id: m2oId(molde.partner_id) || false,
        sale_line_id: m2oId(molde.sale_line_id),
        company_id: companyId,
    };
}

// Odoo 19 en 2 pasos: el move del Recolectar lleva el destino final (clientes) y la
// entrega se crea al validarlo. Pasa cuando el destino final no es la salida del envío.
function empujaAlValidar(molde, picking) {
    const final = m2oId(molde?.location_final_id);
    const salida = m2oId(picking?.location_dest_id) || m2oId(molde?.location_dest_id);
    return !!final && !!salida && final !== salida;
}

/**
 * Agrega al envío abierto (Recolectar, o entrega en 1 paso) las unidades de
 * líneas que no tienen move ahí: lo incompleto de un envío anterior validado
 * sin backorder. En 2 pasos también suma esas unidades a la entrega abierta,
 * para que el control las pueda entregar; si no hay, Odoo la arma al validar. adds: [{ sale_line_id, qty, product_name }].
 */
async function addPickingMoves(pickingId, adds, companyKey) {
    const companyId = await resolveCompanyId(companyKey);
    const kwargs = withCompany(companyId);
    const campos = ['id', 'name', 'state', 'picking_type_id', 'picking_type_code', 'location_id', 'location_dest_id'];
    const [picking] = await callOdoo('stock.picking', 'read', [[pickingId], campos], kwargs) || [];
    if (!picking) throw new Error(`No encontré el envío ${pickingId} en Odoo`);
    const lineIds = [...new Set((adds || []).map((a) => a.sale_line_id).filter(Boolean))];
    if (!lineIds.length) return [];

    const moves = await callOdoo(
        'stock.move',
        'search_read',
        // Con cancelados: lo que salió en 0 queda cancelado y sirve igual de molde
        [[['sale_line_id', 'in', lineIds]]],
        withCompany(companyId, { fields: CAMPOS_MOVE_MOLDE, order: 'id desc' })
    ) || [];
    const tipoEnvio = m2oId(picking.picking_type_id);
    const dosPasos = picking.picking_type_code === 'internal';

    // 2 pasos: la entrega abierta a la que apuntan los otros moves del envío
    let entrega = null;
    if (dosPasos) {
        const delEnvio = await callOdoo(
            'stock.move',
            'search_read',
            [[['picking_id', '=', pickingId], ['state', '!=', 'cancel']]],
            withCompany(companyId, { fields: ['id', 'move_dest_ids'] })
        ) || [];
        const destIds = [...new Set(delEnvio.flatMap((m) => m.move_dest_ids || []))];
        const destinos = destIds.length
            ? await callOdoo('stock.move', 'read', [destIds, ['id', 'picking_id', 'state']], kwargs) || []
            : [];
        const entregaId = destinos
            .filter((m) => m.state !== 'done' && m.state !== 'cancel')
            .map((m) => m2oId(m.picking_id))
            .find(Boolean) || null;
        if (entregaId) {
            [entrega] = await callOdoo('stock.picking', 'read', [[entregaId], campos], kwargs) || [];
        }
    }

    const creados = [];
    const entregasTocadas = new Set();
    for (const add of adds) {
        const qty = Number(add.qty) || 0;
        if (qty <= 0) continue;
        const nombre = add.product_name || `la línea ${add.sale_line_id}`;
        const deLinea = moves.filter((m) => m2oId(m.sale_line_id) === add.sale_line_id);
        if (!deLinea.length) {
            throw new Error(`«${nombre}» no mueve stock en Odoo (suele ser un servicio, no mercadería). Dejalo en 0 para terminar el armado`);
        }
        const molde = deLinea.find((m) => m2oId(m.picking_type_id) === tipoEnvio);
        if (!molde) throw new Error(`No encontré cómo sumar «${nombre}» al envío ${picking.name}`);

        let salidaId = null;
        if (dosPasos) {
            const deSalida = deLinea.filter((m) => m2oId(m.picking_type_id) !== tipoEnvio
                && m2oId(m.location_id) === m2oId(molde.location_dest_id));
            const abierta = deSalida.find((m) => m.state !== 'done' && m.state !== 'cancel');
            if (abierta) {
                await callOdoo('stock.move', 'write', [[abierta.id], {
                    product_uom_qty: (Number(abierta.product_uom_qty) || 0) + qty,
                }], kwargs);
                salidaId = abierta.id;
                entregasTocadas.add(m2oId(abierta.picking_id));
            } else if (deSalida.length && entrega) {
                salidaId = await callOdoo('stock.move', 'create', [moveDesdeMolde(deSalida[0], {
                    pickingId: entrega.id, qty, companyId, picking: entrega,
                })], kwargs);
                entregasTocadas.add(entrega.id);
            } else if (!empujaAlValidar(molde, picking)) {
                throw new Error(`No encontré la entrega abierta para sumar «${nombre}»`);
            }
            // Si no, el move va sin destino: Odoo crea (o completa) la entrega al validar
            // el Recolectar, igual que con lo que él mismo reabre
        }

        const vals = moveDesdeMolde(molde, { pickingId, qty, companyId, picking });
        if (salidaId) vals.move_dest_ids = [[4, salidaId]];
        const id = await callOdoo('stock.move', 'create', [vals], kwargs);
        creados.push({ id, sale_line_id: add.sale_line_id, qty, salida_id: salidaId });
    }

    if (creados.length) {
        // Los moves nuevos nacen en borrador: se confirman con su envío
        await callOdoo('stock.picking', 'action_confirm', [[pickingId]], kwargs);
        if (entregasTocadas.size) {
            await callOdoo('stock.picking', 'action_confirm', [[...entregasTocadas]], kwargs);
        }
        console.log(`📦 Odoo: sumé ${creados.length} línea(s) incompleta(s) al envío ${picking.name}`);
    }
    return creados;
}

function wizardContext(companyId, pickingId, action) {
    const fromAction = (action && typeof action.context === 'object' && action.context) || {};
    return {
        ...fromAction,
        allowed_company_ids: [companyId],
        button_validate_picking_ids: [pickingId],
        default_pick_ids: [[4, pickingId]],
    };
}

async function resolverWizardValidate(action, pickingId, companyKey, { createBackorder = true } = {}) {
    const companyId = await resolveCompanyId(companyKey);
    const model = action?.res_model;
    const ctx = wizardContext(companyId, pickingId, action);

    if (model === 'stock.backorder.confirmation') {
        const wizId = await callOdoo(
            'stock.backorder.confirmation',
            'create',
            [{
                pick_ids: [[6, 0, [pickingId]]],
                backorder_confirmation_line_ids: [[0, 0, {
                    picking_id: pickingId,
                    to_backorder: !!createBackorder,
                }]],
            }],
            { context: ctx }
        );
        const method = createBackorder ? 'process' : 'process_cancel_backorder';
        return callOdoo('stock.backorder.confirmation', method, [[wizId]], { context: ctx });
    }

    if (model === 'stock.immediate.transfer') {
        const wizId = await callOdoo(
            'stock.immediate.transfer',
            'create',
            [{ pick_ids: [[6, 0, [pickingId]]] }],
            { context: ctx }
        );
        return callOdoo('stock.immediate.transfer', 'process', [[wizId]], { context: ctx });
    }

    throw new Error(
        `Odoo pidió un asistente (${model || 'desconocido'}) al validar el envío y no lo sé completar.`
    );
}

async function getPickingBackorder(pickingId, companyKey) {
    const companyId = await resolveCompanyId(companyKey);
    const rows = await callOdoo(
        'stock.picking',
        'search_read',
        [[['backorder_id', '=', pickingId]]],
        withCompany(companyId, {
            fields: ['id', 'name', 'state', 'picking_type_code', 'origin', 'backorder_id'],
            order: 'id asc',
            limit: 5,
        })
    ) || [];
    const vivo = rows.find((r) => r.state !== 'cancel') || rows[0];
    return mapPickingRow(vivo);
}

/**
 * Depósito 2 pasos: el envío de salida (outgoing) que sale del picking dado,
 * siguiendo move_dest_ids. Si hay varios, el primero sin validar. Solo lee.
 */
async function getSalidaDePicking(pickingId, companyKey) {
    const companyId = await resolveCompanyId(companyKey);
    const moves = await callOdoo(
        'stock.move',
        'search_read',
        [[['picking_id', '=', pickingId]]],
        withCompany(companyId, { fields: ['id', 'move_dest_ids'] })
    ) || [];
    const destIds = [...new Set(moves.flatMap((m) => m.move_dest_ids || []))];
    if (!destIds.length) return null;

    const dests = await callOdoo(
        'stock.move',
        'read',
        [destIds, ['id', 'picking_id']],
        withCompany(companyId)
    ) || [];
    const pickingIds = [...new Set(dests
        .map((d) => (Array.isArray(d.picking_id) ? d.picking_id[0] : d.picking_id))
        .filter(Boolean))];
    if (!pickingIds.length) return null;

    const rows = await callOdoo(
        'stock.picking',
        'search_read',
        [[['id', 'in', pickingIds], ['picking_type_code', '=', 'outgoing'], ['state', '!=', 'cancel']]],
        withCompany(companyId, {
            fields: ['id', 'name', 'state', 'picking_type_code', 'origin', 'backorder_id'],
            order: 'id asc',
        })
    ) || [];
    const pendiente = rows.find((r) => r.state !== 'done');
    return mapPickingRow(pendiente || rows[0]);
}

/**
 * Valida el envío 1. En Odoo 19 la cantidad hecha es stock.move.quantity
 * (no quantity_done). Si falta mercadería, Odoo abre stock.backorder.confirmation.
 * createBackorder=true deja el resto en un backorder; false lo cancela.
 */
async function validateSalePicking(pickingId, companyKey, { createBackorder = true } = {}) {
    const companyId = await resolveCompanyId(companyKey);
    const kwargs = withCompany(companyId);

    let picking = await getPicking(pickingId, companyKey);
    if (!picking) throw new Error(`No encontré el envío ${pickingId} en Odoo`);
    if (picking.state === 'done') {
        return { alreadyDone: true, picking, backorder: await getPickingBackorder(pickingId, companyKey) };
    }
    if (picking.state === 'cancel') {
        throw new Error(`El envío ${picking.name || pickingId} está cancelado en Odoo`);
    }

    if (picking.state === 'draft') {
        await callOdoo('stock.picking', 'action_confirm', [[pickingId]], kwargs);
        picking = await getPicking(pickingId, companyKey) || picking;
    }
    if (picking.state && picking.state !== 'assigned' && picking.state !== 'done') {
        try {
            await callOdoo('stock.picking', 'action_assign', [[pickingId]], kwargs);
        } catch {
            // sin stock reservable: igual intentamos validar con lo marcado
        }
        picking = await getPicking(pickingId, companyKey) || picking;
    }

    let result = await callOdoo('stock.picking', 'button_validate', [[pickingId]], kwargs);
    if (esAccionWizard(result)) {
        result = await resolverWizardValidate(result, pickingId, companyKey, { createBackorder });
        if (esAccionWizard(result)) {
            result = await resolverWizardValidate(result, pickingId, companyKey, { createBackorder });
        }
    }

    picking = await getPicking(pickingId, companyKey) || picking;
    const backorder = await getPickingBackorder(pickingId, companyKey);
    return { alreadyDone: false, picking, backorder, wizardHandled: true, result };
}

// Cancela un envío abierto que quedó sin nada para hacer (el Recolectar que abre «Seguir
// armando» cuando al final no se arma nada más). Un envío validado no se toca.
async function cancelPicking(pickingId, companyKey) {
    const companyId = await resolveCompanyId(companyKey);
    const picking = await getPicking(pickingId, companyKey);
    if (!picking) throw new Error(`No encontré el envío ${pickingId} en Odoo`);
    if (picking.state === 'cancel') return picking;
    if (picking.state === 'done') throw new Error(`El envío ${picking.name || pickingId} ya está validado en Odoo`);
    await callOdoo('stock.picking', 'action_cancel', [[pickingId]], withCompany(companyId));
    return await getPicking(pickingId, companyKey) || picking;
}

/**
 * Cancela una orden de venta en Odoo.
 * Si la orden está confirmada ('sale'), intenta cancelarla con action_cancel.
 *
 * @param {number} odooOrderId
 * @param {string} companyKey
 * @returns {Promise<boolean>}
 */
async function cancelSaleOrder(odooOrderId, companyKey) {
    const companyId = await resolveCompanyId(companyKey);

    const result = await callOdoo(
        'sale.order',
        'action_cancel',
        [[odooOrderId]],
        withCompany(companyId, { context: { disable_cancel_warning: true } })
    );

    // Odoo 17/18 devolvía el wizard. En 19 action_cancel cancela directo.
    // Si vuelve un act_window, no se canceló: fallar en vez de seguir.
    if (result && typeof result === 'object' && result.type === 'ir.actions.act_window') {
        throw new Error(
            'Odoo pidió un asistente para cancelar; la orden no se canceló.'
        );
    }

    console.log(`✅ Sale order ${odooOrderId} cancelada en Odoo [${companyKey}]`);
    return true;
}

/**
 * Trae partners de Odoo filtrados por tipo.
 *
 * @param {object} opts
 * @param {'customer'|'supplier'} [opts.type='customer']
 * @param {string} [opts.search=''] — filtra por nombre o email
 * @returns {Promise<Array>}
 */
async function getPartners({ type = 'customer', search = '' } = {}) {
    // Buscar por nombre — no filtramos por supplier_rank/customer_rank porque
    // en muchas instalaciones de Odoo esos flags no están seteados correctamente.
    const domain = search
        ? [['name', 'ilike', search]]
        : [];

    const fields = [
        'id', 'name', 'email', 'phone',
        'supplier_rank', 'customer_rank', 'company_id',
        'street', 'city', 'vat'
    ];

    return callOdoo(
        'res.partner',
        'search_read',
        [domain],
        { fields, limit: 50, order: 'name asc' }
    );
}

/**
 * Trae un partner por ID con todos sus campos relevantes.
 *
 * @param {number} partnerId
 * @returns {Promise<object|null>}
 */
async function getPartnerById(partnerId) {
    const fields = [
        'id', 'name', 'email', 'phone',
        'supplier_rank', 'customer_rank', 'company_id',
        'street', 'city', 'country_id', 'vat',
        'comment', 'active'
    ];

    const results = await callOdoo(
        'res.partner',
        'search_read',
        [[['id', '=', partnerId]]],
        { fields, limit: 1 }
    );

    return results.length > 0 ? results[0] : null;
}

// =============================================
// ÓRDENES DE COMPRA
// =============================================

/**
 * Crea una orden de compra (purchase.order) con sus líneas.
 *
 * @param {number} partnerId — ID del proveedor en Odoo
 * @param {Array<{ product_id: number, name: string, quantity: number, unit_price: number }>} lines
 * @param {string} companyKey
 * @returns {Promise<number>} ID de la orden creada
 */
async function createPurchaseOrder(partnerId, lines, companyKey) {
    const companyId = await resolveCompanyId(companyKey);

    // Construir líneas en formato Odoo (comando 0 = create)
    const orderLines = lines.map(line => [0, 0, {
        product_id: line.product_id,
        name: line.name,
        product_qty: line.quantity,
        price_unit: line.unit_price
    }]);

    const orderId = await callOdoo(
        'purchase.order',
        'create',
        [{
            partner_id: partnerId,
            order_line: orderLines,
            company_id: companyId
        }],
        withCompany(companyId)
    );

    console.log(`✅ Orden de compra creada en Odoo [${companyKey}] — ID: ${orderId}, partner: ${partnerId}, líneas: ${lines.length}`);
    return orderId;
}

/**
 * Agrega líneas a una orden de compra existente (que esté en estado borrador).
 *
 * @param {number} orderId
 * @param {Array<{ product_id: number, name: string, quantity: number, unit_price: number }>} lines
 * @param {string} companyKey
 * @returns {Promise<boolean>}
 */
async function addLinesToPurchaseOrder(orderId, lines, companyKey) {
    const companyId = await resolveCompanyId(companyKey);

    const orderLines = lines.map(line => [0, 0, {
        product_id: line.product_id,
        name: line.name,
        product_qty: line.quantity,
        price_unit: line.unit_price
    }]);

    await callOdoo(
        'purchase.order',
        'write',
        [[orderId], { order_line: orderLines }],
        withCompany(companyId)
    );

    console.log(`✅ Agregadas ${lines.length} líneas a OC ${orderId} en Odoo [${companyKey}]`);
    return true;
}

/**
 * Confirma una orden de compra (botón Confirmar en Odoo).
 *
 * @param {number} orderId
 * @param {string} companyKey
 * @returns {Promise<boolean>}
 */
async function confirmPurchaseOrder(orderId, companyKey) {
    const companyId = await resolveCompanyId(companyKey);

    const result = await callOdoo(
        'purchase.order',
        'button_confirm',
        [[orderId]],
        withCompany(companyId)
    );

    console.log(`✅ Orden de compra ${orderId} confirmada en Odoo [${companyKey}]`);
    return result;
}

// =============================================
// COTIZACIONES DE VENTA
// =============================================

/**
 * Trae órdenes de venta de Odoo para un partner, con filtros opcionales.
 *
 * @param {number} partnerId
 * @param {object} opts
 * @param {string|null} [opts.status=null] — estado Odoo ('draft', 'sale', 'done', 'cancel')
 * @param {string|null} [opts.from=null] — fecha ISO desde
 * @param {string|null} [opts.to=null] — fecha ISO hasta
 * @returns {Promise<Array>}
 */
async function getSaleOrders(partnerId, { status = null, from = null, to = null } = {}) {
    const domain = [['partner_id', '=', partnerId]];

    if (status) {
        domain.push(['state', '=', status]);
    }

    if (from) {
        domain.push(['date_order', '>=', from]);
    }

    if (to) {
        domain.push(['date_order', '<=', to]);
    }

    const fields = [
        'id', 'name', 'partner_id', 'state',
        'date_order', 'amount_total', 'amount_untaxed',
        'order_line', 'company_id'
    ];

    return callOdoo(
        'sale.order',
        'search_read',
        [domain],
        { fields, order: 'date_order desc', limit: 100 }
    );
}

const QUOTATION_PAGE = 200;
const QUOTATION_PAGE_CAP = 20000;

/**
 * Lee search_read de a una página. Corta si Odoo repite la página
 * (offset ignorado) para no entrar en un bucle.
 */
async function readAllPages(fetchPage, pageSize = QUOTATION_PAGE) {
    const all = [];
    const seen = new Set();
    let offset = 0;

    while (offset <= QUOTATION_PAGE_CAP) {
        const rows = (await fetchPage(offset, pageSize)) || [];
        let added = 0;
        for (const row of rows) {
            if (row && row.id != null) {
                if (seen.has(row.id)) continue;
                seen.add(row.id);
            }
            all.push(row);
            added++;
        }
        if (rows.length < pageSize || added === 0) break;
        offset += pageSize;
    }

    return all;
}

async function readByIds(model, ids, fields, context) {
    const chunkSize = 80;
    const all = [];
    for (let i = 0; i < ids.length; i += chunkSize) {
        const chunk = ids.slice(i, i + chunkSize);
        const rows = await callOdoo(
            model,
            'search_read',
            [[['id', 'in', chunk]]],
            { fields, limit: chunk.length, context }
        );
        if (rows && rows.length) all.push(...rows);
    }
    return all;
}

// Línea de nota o de sección: Odoo manda product_id en false. No es un producto.
function normalizeQuotationLine(line, defaultCodes) {
    const productId = Array.isArray(line.product_id) ? line.product_id[0] : null;
    if (!productId) return null;
    return {
        id:           line.id,
        product_id:   productId,
        product_name: Array.isArray(line.product_id) ? line.product_id[1] : line.name,
        external_id:  defaultCodes[productId] || null,
        quantity:     line.product_uom_qty,
        unit_price:   line.price_unit,
        subtotal:     line.price_subtotal,
    };
}

// Orden que sigue viva: sin factura (ni parcial ni borrador) y sin comprobante del POS.
function ordenSinFacturaNiPos(orden) {
    return orden.invoice_status !== 'invoiced'
        && contarFacturas(orden) === 0
        && !(Number(orden.pos_order_count) > 0);
}

// Línea de orden de venta con lo que falta entregar; null si no queda nada.
function lineaOrdenPendiente(line, defaultCodes) {
    const normalized = normalizeQuotationLine(line, defaultCodes);
    if (!normalized) return null;
    const pedida = Number(line.product_uom_qty) || 0;
    const pendiente = pedida - (Number(line.qty_delivered) || 0);
    if (pendiente <= 0) return null;
    return {
        ...normalized,
        quantity: pendiente,
        subtotal: (Number(line.price_subtotal) || 0) * (pendiente / pedida),
    };
}

const WEEKLY_SALES_TTL_MS = 10 * 60 * 1000;
const WEEKLY_SALES_ERROR_TTL_MS = 2 * 60 * 1000;
let weeklySoldCache = null;

function odooProductId(value) {
    if (Array.isArray(value)) return value[0] || null;
    return value || null;
}

function sumQtyByProduct(lines, qtyField) {
    const qtyById = new Map();
    for (const line of lines) {
        const pid = Number(odooProductId(line.product_id));
        const qty = Number(line[qtyField]) || 0;
        if (!pid || qty <= 0) continue;
        qtyById.set(pid, (qtyById.get(pid) || 0) + qty);
    }
    return qtyById;
}

function mergeQtyMaps(into, from) {
    for (const [id, qty] of from) into.set(id, (into.get(id) || 0) + qty);
    return into;
}

/**
 * Cantidades vendidas en los últimos 7 días (empresa Neggo por defecto).
 * Suma líneas de sale.order confirmadas y, si existe, de pos.order.
 * Solo lee Odoo. Cachea 10 minutos para no pegarle en cada modal.
 *
 * @returns {Promise<{ qtyById: Map<number, number>, error: string|null, desde: string }>}
 */
async function getWeeklySoldQty(companyKey = 'neggo') {
    const now = Date.now();
    if (weeklySoldCache && weeklySoldCache.companyKey === companyKey) {
        const ttl = weeklySoldCache.error ? WEEKLY_SALES_ERROR_TTL_MS : WEEKLY_SALES_TTL_MS;
        if (now - weeklySoldCache.at < ttl) return weeklySoldCache;
    }

    const since = new Date(now - 7 * 24 * 60 * 60 * 1000);
    const desde = since.toISOString().slice(0, 19).replace('T', ' ');

    try {
        const companyId = await resolveCompanyId(companyKey);
        const context = { allowed_company_ids: [companyId], active_test: false };
        const qtyById = new Map();

        const saleLines = await readAllPages((offset, limit) => callOdoo(
            'sale.order.line',
            'search_read',
            [[
                ['order_id.company_id', '=', companyId],
                ['order_id.state', 'in', ['sale', 'done']],
                ['order_id.date_order', '>=', desde],
                ['product_id', '!=', false],
            ]],
            { fields: ['id', 'product_id', 'product_uom_qty'], limit, offset, context }
        ));
        mergeQtyMaps(qtyById, sumQtyByProduct(saleLines, 'product_uom_qty'));

        try {
            const posLines = await readAllPages((offset, limit) => callOdoo(
                'pos.order.line',
                'search_read',
                [[
                    ['order_id.company_id', '=', companyId],
                    ['order_id.state', 'in', ['paid', 'done', 'invoiced']],
                    ['order_id.date_order', '>=', desde],
                    ['product_id', '!=', false],
                ]],
                { fields: ['id', 'product_id', 'qty'], limit, offset, context }
            ));
            mergeQtyMaps(qtyById, sumQtyByProduct(posLines, 'qty'));
        } catch (err) {
            console.warn(`⚠️ POS no disponible para ventas de la semana: ${err.message}`);
        }

        weeklySoldCache = { at: now, companyKey, qtyById, error: null, desde };
        return weeklySoldCache;
    } catch (err) {
        console.error('❌ Ventas de la semana (reposición):', err.message);
        weeklySoldCache = { at: now, companyKey, qtyById: new Map(), error: err.message, desde };
        return weeklySoldCache;
    }
}

/**
 * Trae las cotizaciones de venta de la empresa Preventas (por defecto draft + sent),
 * con sus líneas de productos. Pagina de a 200 hasta agotarlas.
 *
 * @param {string[]} [states] - estados de sale.order a traer
 * @param {{ sinFactura?: boolean }} [opts] - sinFactura: solo órdenes sin factura ni POS,
 *   con la cantidad que falta entregar en cada línea
 * @returns {Promise<Array>}
 */
async function getPreventasQuotations(states = ['draft', 'sent'], { sinFactura = false } = {}) {
    const companyId = await resolveCompanyId('preventas');
    const context = { allowed_company_ids: [companyId] };

    const domain = [['state', 'in', states], ['company_id', '=', companyId]];
    const fields = ['id', 'name', 'partner_id', 'date_order', 'amount_total', 'amount_untaxed', 'state', 'order_line'];
    if (sinFactura) {
        // invoice_count no está almacenado en Odoo: se filtra en Node, no en el dominio
        domain.push(['invoice_status', '!=', 'invoiced']);
        fields.push('invoice_status', 'invoice_count', 'invoice_ids', 'pos_order_count');
    }

    const leidas = await readAllPages((offset, limit) => callOdoo(
        'sale.order',
        'search_read',
        [domain],
        {
            fields,
            order:  'id asc',
            limit,
            offset,
            context,
        }
    ));
    const orders = sinFactura ? leidas.filter(ordenSinFacturaNiPos) : leidas;

    if (orders.length === 0) return [];

    const allLineIds = [...new Set(orders.flatMap(o => o.order_line || []))];
    const lines = allLineIds.length > 0
        ? await readByIds(
            'sale.order.line',
            allLineIds,
            ['id', 'order_id', 'product_id', 'product_uom_qty', 'price_unit', 'price_subtotal', 'name', ...(sinFactura ? ['qty_delivered'] : [])],
            context
        )
        : [];

    const productIds = [...new Set(
        lines.map(l => (Array.isArray(l.product_id) ? l.product_id[0] : null)).filter(Boolean)
    )];
    const defaultCodes = {};
    const artCodeRe = /\bArt\.\s+(\S+)\s*$/i;
    if (productIds.length > 0) {
        const products = await readByIds(
            'product.product',
            productIds,
            ['id', 'default_code', 'name'],
            context
        );
        for (const p of products) {
            if (p.default_code) {
                defaultCodes[p.id] = p.default_code;
            } else if (p.name) {
                // Fallback: extraer "Art. XXXXX" del nombre y anteponer PRE
                // Ej: "PLANCHA Art. ITP113238" → external_id = "PREITP113238"
                const m = p.name.match(artCodeRe);
                if (m) defaultCodes[p.id] = `PRE${m[1]}`;
            }
        }
        const conRef = Object.keys(defaultCodes).length;
        console.log(`📦 Referencias cargadas: ${conRef}/${productIds.length} productos (default_code o Art. del nombre)`);
    }

    const linesByOrder = {};
    let skipped = 0;
    for (const line of lines) {
        const orderId = Array.isArray(line.order_id) ? line.order_id[0] : line.order_id;
        const normalized = sinFactura
            ? lineaOrdenPendiente(line, defaultCodes)
            : normalizeQuotationLine(line, defaultCodes);
        if (!normalized) {
            if (!Array.isArray(line.product_id)) skipped++;
            continue;
        }
        if (!linesByOrder[orderId]) linesByOrder[orderId] = [];
        linesByOrder[orderId].push(normalized);
    }
    if (skipped > 0) {
        console.log(`📋 Líneas de Odoo sin producto omitidas: ${skipped}`);
    }

    orders.sort((a, b) => String(b.date_order || '').localeCompare(String(a.date_order || '')) || b.id - a.id);
    console.log(`📋 Cotizaciones Preventas leídas: ${orders.length}`);

    return orders.map(o => ({
        id:         o.id,
        name:       o.name,
        client:     Array.isArray(o.partner_id) ? o.partner_id[1] : null,
        partner_id: Array.isArray(o.partner_id) ? o.partner_id[0] : null,
        date:       o.date_order,
        total:      o.amount_total,
        subtotal:   o.amount_untaxed,
        state:      o.state,
        lines:      linesByOrder[o.id] || [],
    }));
}

/**
 * Órdenes de venta con líneas, por empresa. Para armado/control.
 * No usa updateSaleOrderLines (ese helper borra todas las líneas).
 *
 * @param {'neggo'|'preventas'} companyKey
 * @param {{ states?: string[], days?: number|null, ids?: number[]|null }} [opts]
 */
async function getSaleOrdersWithLines(companyKey, {
    states = ['sale'],
    days = 30,
    ids = null,
    limit = 80,
} = {}) {
    const companyId = await resolveCompanyId(companyKey);
    const context = { allowed_company_ids: [companyId] };
    const domain = [['company_id', '=', companyId]];

    if (ids && ids.length) {
        domain.push(['id', 'in', ids]);
    } else {
        domain.push(['state', 'in', states]);
        if (days) {
            const from = new Date();
            from.setDate(from.getDate() - Number(days));
            domain.push(['date_order', '>=', from.toISOString().slice(0, 10)]);
        }
    }

    const pageSize = ids && ids.length ? ids.length : Math.min(Number(limit) || 80, 80);
    const orders = await callOdoo(
        'sale.order',
        'search_read',
        [domain],
        {
            fields: [
                'id', 'name', 'partner_id', 'date_order', 'amount_total',
                'amount_untaxed', 'state', 'order_line', 'origin', 'client_order_ref',
                'invoice_status', 'locked', 'invoice_count', 'invoice_ids', 'pos_order_count', 'picking_ids',
            ],
            order: 'date_order desc',
            limit: pageSize,
            context,
        }
    ) || [];

    if (orders.length === 0) return [];

    const allLineIds = [...new Set(orders.flatMap(o => o.order_line || []))];
    const lines = allLineIds.length > 0
        ? await readByIds(
            'sale.order.line',
            allLineIds,
            ['id', 'order_id', 'product_id', 'product_uom_qty', 'qty_delivered', 'qty_invoiced', 'price_unit', 'price_subtotal', 'name', 'is_delivery'],
            context
        )
        : [];

    const linesByOrder = {};
    for (const line of lines) {
        const orderId = Array.isArray(line.order_id) ? line.order_id[0] : line.order_id;
        const productId = Array.isArray(line.product_id) ? line.product_id[0] : null;
        if (!productId) continue;
        if (!linesByOrder[orderId]) linesByOrder[orderId] = [];
        linesByOrder[orderId].push({
            id:            line.id,
            product_id:    productId,
            product_name:  Array.isArray(line.product_id) ? line.product_id[1] : line.name,
            quantity:      Number(line.product_uom_qty) || 0,
            qty_delivered: Number(line.qty_delivered) || 0,
            qty_invoiced:  Number(line.qty_invoiced) || 0,
            unit_price:    Number(line.price_unit) || 0,
            subtotal:      Number(line.price_subtotal) || 0,
            is_delivery:   !!line.is_delivery,
        });
    }

    const mapped = orders.map(o => ({
        id:               o.id,
        name:             o.name,
        client:           Array.isArray(o.partner_id) ? o.partner_id[1] : null,
        partner_id:       Array.isArray(o.partner_id) ? o.partner_id[0] : null,
        date:             o.date_order,
        total:            o.amount_total,
        subtotal:         o.amount_untaxed,
        state:            o.state,
        origin:           o.origin || null,
        client_order_ref: o.client_order_ref || null,
        invoice_status:   o.invoice_status || null,
        locked:           !!o.locked,
        invoice_count:    contarFacturas(o),
        invoice_ids:      Array.isArray(o.invoice_ids) ? o.invoice_ids : [],
        pos_order_count:  Number(o.pos_order_count) || 0,
        picking_ids:      Array.isArray(o.picking_ids) ? o.picking_ids : [],
        lines:            linesByOrder[o.id] || [],
    }));
    return attachDonePickingCounts(companyKey, mapped);
}

/**
 * Solo el encabezado (estado, facturación, POS) de varias sale.order, sin líneas.
 * Sirve para refrescar muchos pedidos de una sin bajar todo el detalle.
 */
async function getSaleOrderHeaders(companyKey, ids, { withMoves = true } = {}) {
    if (!ids || ids.length === 0) return [];
    const companyId = await resolveCompanyId(companyKey);
    const rows = await readByIds(
        'sale.order',
        ids,
        ['id', 'state', 'invoice_status', 'invoice_count', 'invoice_ids', 'pos_order_count', 'picking_ids'],
        { allowed_company_ids: [companyId] }
    );
    const mapped = rows.map(o => ({
        id:              o.id,
        state:           o.state,
        invoice_status:  o.invoice_status || null,
        invoice_count:   contarFacturas(o),
        invoice_ids:     Array.isArray(o.invoice_ids) ? o.invoice_ids : [],
        pos_order_count: Number(o.pos_order_count) || 0,
        picking_ids:     Array.isArray(o.picking_ids) ? o.picking_ids : [],
    }));
    return attachDonePickingCounts(companyKey, mapped, { withMoves });
}

// De estos ids, cuáles siguen existiendo en Odoo en cualquier empresa. Sirve para no
// confundir una orden borrada con una que se pasó de empresa.
async function saleOrderIdsExistentes(ids) {
    if (!ids || ids.length === 0) return [];
    const companies = Object.values(await getCompanyIds());
    return await callOdoo(
        'sale.order',
        'search',
        [[['id', 'in', ids]]],
        { context: { allowed_company_ids: companies } }
    ) || [];
}

async function findSaleOrdersByOriginRef(companyKey, {
    origin,
    clientOrderRef,
    states = ['draft', 'sent'],
} = {}) {
    if (!origin || !clientOrderRef) return [];
    const companyId = await resolveCompanyId(companyKey);
    const orders = await callOdoo(
        'sale.order',
        'search_read',
        [[
            ['company_id', '=', companyId],
            ['origin', '=', origin],
            ['client_order_ref', '=', clientOrderRef],
            ['state', 'in', states],
        ]],
        withCompany(companyId, {
            fields: ['id', 'name', 'state', 'origin', 'client_order_ref'],
            order: 'id asc',
            limit: 20,
        })
    ) || [];
    return orders.map((o) => ({
        id: o.id,
        name: o.name,
        state: o.state,
        origin: o.origin || null,
        client_order_ref: o.client_order_ref || null,
    }));
}

// sinAbastecer: la cantidad refleja lo que ya salió, así que Odoo no tiene que abrir envíos.
// Sin esto, al subir una línea confirmada Odoo compara contra el Recolectar y genera uno nuevo.
async function writeSaleOrderLineQty(lineId, qty, companyKey, { sinAbastecer = false } = {}) {
    const companyId = await resolveCompanyId(companyKey);
    await callOdoo(
        'sale.order.line',
        'write',
        [[lineId], { product_uom_qty: qty }],
        withCompany(companyId, sinAbastecer ? { context: { skip_procurement: true } } : {})
    );
}

async function unlinkSaleOrderLines(lineIds, companyKey) {
    const ids = (lineIds || []).filter(id => Number.isInteger(id));
    if (ids.length === 0) return;
    const companyId = await resolveCompanyId(companyKey);
    await callOdoo(
        'sale.order.line',
        'unlink',
        [ids],
        withCompany(companyId)
    );
}

module.exports = {
    // Productos
    getProducts,
    getProductById,
    updateProductPrices,
    writeProductPrices,
    updateProductQty,
    createProduct,
    getProductCategories,
    setProductArchived,
    marcarNoUsar,
    // Partners
    getPartners,
    getPartnerById,
    getCustomers,
    getCustomerById,
    createCustomer,
    ensurePartner,
    // Órdenes de compra
    updateSaleOrderLines,
    confirmSaleOrder,
    getSaleOrderHeader,
    attachDonePickingCounts,
    getFirstOutgoingPicking,
    getPicking,
    getPickingMoves,
    writePickingMoveQuantities,
    addPickingMoves,
    empujaAlValidar,
    validateSalePicking,
    cancelPicking,
    getPickingBackorder,
    getSalidaDePicking,
    esAccionWizard,
    createPurchaseOrder,
    addLinesToPurchaseOrder,
    confirmPurchaseOrder,
    // Órdenes de venta
    createSaleOrder,
    findSaleTagIdByName,
    findSaleOrderIdsWithTag,
    addSaleOrderTags,
    cancelSaleOrder,
    getSaleOrders,
    getSaleOrdersWithLines,
    getSaleOrderHeaders,
    saleOrderIdsExistentes,
    findSaleOrdersByOriginRef,
    writeSaleOrderLineQty,
    unlinkSaleOrderLines,
    getPreventasQuotations,
    ordenSinFacturaNiPos,
    lineaOrdenPendiente,
    getWeeklySoldQty,
    readAllPages,
    normalizeQuotationLine,
    sumQtyByProduct,
};

