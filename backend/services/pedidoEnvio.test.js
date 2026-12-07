// Reglas de armado/control: cantidades, preview de saldar, match de barcode.
// Sin base ni Odoo. node backend/services/pedidoEnvio.test.js

const assert = require('assert');
const {
    clampQty,
    qtyEntera,
    tabDeEstado,
    normalizarCode,
    itemPorCodigo,
    itemParaEscaneo,
    previewSaldar,
    qtyCampoDeFase,
    topeDeFase,
    refPendientes,
    ordenFacturada,
    ordenCobradaAparte,
    ordenEnviosYaHechos,
    clasificarEnvios,
    etapaDesdeOdoo,
    estadoSegunOdoo,
    qtyDesdeMoves,
    fuentesDeQty,
    planIgualar,
    controladoSinEntregar,
    esLineaEnvio,
    esCotizacionParaArmar,
    odooNecesitaConfirmar,
    odooYaConfirmada,
    armandoRequiereConfirmado,
    primerPickingSalida,
    planQtyMovesArmado,
    yaHechoPorItem,
    itemsSinLoHecho,
    hayFaltanteEnMoves,
    esWizardBackorder,
    auditarTerminarArmado,
    auditarEmpezarArmar,
    auditarSaldar,
    auditarCancelarOrden,
    seguirArmandoEnApp,
    conservarArmadoDeApp,
    planReabrirArmado,
    entregasAbiertas,
    entregaParaCerrar,
    envio1HechoAnterior,
    envio1Validado,
    validarSalidaAlSaldar,
    validarEnvio1AlTerminar,
    condicionesListado,
    ordenListado,
    ETIQUETA_PENDIENTES,
    asegurarBackorder,
    ordenesBorradasEnOdoo,
    syncDesdeOdoo,
} = require('./pedidoEnvioService');

function testClamp() {
    assert.strictEqual(clampQty(-1, 5), 0);
    assert.strictEqual(clampQty(3, 5), 3);
    assert.strictEqual(clampQty(9, 5), 5);
    assert.strictEqual(clampQty('2.6', 5), 3);
    assert.strictEqual(clampQty(null, 5), 0);
}

function testTabs() {
    assert.strictEqual(tabDeEstado('pendiente'), 'armar');
    assert.strictEqual(tabDeEstado('armando'), 'armar');
    assert.strictEqual(tabDeEstado('armado'), 'controlar');
    assert.strictEqual(tabDeEstado('controlando'), 'controlar');
    assert.strictEqual(tabDeEstado('saldado'), 'hechos');
}

function testListado() {
    const companies = ['neggo', 'preventas'];
    const pedidos = condicionesListado({ companies });
    assert.deepStrictEqual(pedidos.params, [companies]);
    assert.ok(pedidos.where.includes('e.cotizacion_enviada_at IS NULL'));
    assert.ok(pedidos.where.includes("e.estado <> 'cancelado'"));
    assert.ok(pedidos.where.some((w) => w.includes("invoice_status") && w.includes('odoo_pos_count')));
    assert.ok(!pedidos.where.some((w) => w.includes('odoo_picking_done_count')));
    assert.ok(pedidos.where.includes("COALESCE(e.odoo_state, '') <> 'cancel'"));
    // La solapa Pendientes mira el pedido de pendientes, no el estado del original
    assert.ok(!condicionesListado({ companies, solapa: 'pendientes' }).where.some((w) => w.includes("<> 'cancel'")));

    const esperando = condicionesListado({ companies, solapa: 'esperando_pago', q: 'S04', dias: '7' });
    assert.deepStrictEqual(esperando.params, [companies, '%S04%', 7]);
    assert.ok(esperando.where.includes('e.cotizacion_enviada_at IS NOT NULL AND e.pago_recibido_at IS NULL'));

    const conPagados = condicionesListado({ companies, incluirPagados: true });
    assert.ok(conPagados.where.includes('(e.cotizacion_enviada_at IS NULL OR e.pago_recibido_at IS NOT NULL)'));

    // Nota 277: Facturados muestra justo lo que Pedidos esconde (factura o POS), con búsqueda
    const facturados = condicionesListado({ companies, solapa: 'facturados', q: 'S04' });
    assert.deepStrictEqual(facturados.params, [companies, '%S04%']);
    assert.ok(facturados.where.some((w) => w.startsWith('(COALESCE(e.invoice_status') && w.includes('odoo_pos_count')));
    assert.ok(!facturados.where.some((w) => w.startsWith('NOT ')));
    assert.ok(!facturados.where.some((w) => w.includes('cotizacion_enviada_at')));
    assert.ok(!ordenListado('nuevos', 'facturados').includes("x.estado = 'saldado'"));

    // Días inválidos no filtran
    assert.strictEqual(condicionesListado({ companies, dias: 'x' }).params.length, 1);

    assert.ok(ordenListado(undefined, 'pedidos').includes('x.date_order ASC'));
    assert.ok(ordenListado(undefined, 'pedidos').includes("x.estado = 'saldado'"));
    assert.ok(ordenListado('nuevos', 'pedidos').includes('x.date_order DESC'));
    assert.ok(ordenListado('viejos', 'esperando_pago').includes('x.cotizacion_enviada_at ASC'));
}

function testBarcode() {
    assert.strictEqual(normalizarCode('000123'), '123');
    assert.strictEqual(normalizarCode(' 7790 '), '7790');
    const items = [
        { id: 1, barcode: '7790123', internal_ref: 'NEG-1', product_name: 'A' },
        { id: 2, barcode: '00055', internal_ref: 'X', product_name: 'B' },
    ];
    assert.strictEqual(itemPorCodigo(items, '7790123').id, 1);
    assert.strictEqual(itemPorCodigo(items, 'NEG-1').id, 1);
    assert.strictEqual(itemPorCodigo(items, '55').id, 2);
    assert.strictEqual(itemPorCodigo(items, 'nope'), null);
}

function testPreviewCompleto() {
    const plan = previewSaldar([
        { id: 1, odoo_line_id: 10, odoo_product_id: 100, product_name: 'A', qty_pedida: 5, qty_controlada: 5, price_unit: 10 },
    ]);
    assert.strictEqual(plan.queda.length, 0);
    assert.strictEqual(plan.pendientes.length, 0);
    assert.strictEqual(plan.iguales.length, 1);
    assert.strictEqual(plan.cancela_original, false);
}

function testPreviewParcial() {
    const plan = previewSaldar([
        { id: 1, odoo_line_id: 10, odoo_product_id: 100, product_name: 'A', qty_pedida: 5, qty_controlada: 3, price_unit: 10 },
        { id: 2, odoo_line_id: 11, odoo_product_id: 101, product_name: 'B', qty_pedida: 2, qty_controlada: 0, price_unit: 4 },
        { id: 3, odoo_line_id: 12, odoo_product_id: 102, product_name: 'C', qty_pedida: 1, qty_controlada: 1, price_unit: 8 },
    ]);
    assert.strictEqual(plan.iguales.length, 1);
    assert.strictEqual(plan.queda.length, 2);
    assert.deepStrictEqual(plan.queda.map((l) => [l.odoo_line_id, l.qty_nueva]), [[10, 3], [11, 0]]);
    assert.deepStrictEqual(plan.pendientes.map((l) => [l.odoo_product_id, l.qty_pendiente]), [[100, 2], [101, 2]]);
    assert.strictEqual(plan.cancela_original, false);
}

function testPreviewNadaControlado() {
    const plan = previewSaldar([
        { id: 1, odoo_line_id: 10, odoo_product_id: 100, product_name: 'A', qty_pedida: 5, qty_controlada: 0, price_unit: 10 },
    ]);
    assert.strictEqual(plan.cancela_original, true);
    assert.strictEqual(plan.pendientes[0].qty_pendiente, 5);
    assert.strictEqual(plan.queda[0].qty_nueva, 0);
}

function testFaseQty() {
    assert.strictEqual(qtyCampoDeFase('armando'), 'qty_armada');
    assert.strictEqual(qtyCampoDeFase('controlando'), 'qty_controlada');
    // Con el envío 1 validado, en el control el tope es lo armado
    const it = { qty_pedida: 3, qty_armada: 1 };
    assert.strictEqual(topeDeFase(it, 'controlando', true), 1);
    assert.strictEqual(topeDeFase({ qty_pedida: 1, qty_armada: 0 }, 'controlando', true), 0);
    assert.strictEqual(topeDeFase(it, 'controlando', false), 3);
    assert.strictEqual(topeDeFase(it, 'armando', true), 3);
    // Nota 294: lo armado de más (pedido 1, armado 20) se controla entero
    const extra = { qty_pedida: 1, qty_armada: 20 };
    assert.strictEqual(topeDeFase(extra, 'controlando', true), 20);
    assert.strictEqual(topeDeFase(extra, 'controlando', false), 20);
    assert.strictEqual(topeDeFase(extra, 'armando', true), 1);
}

function item(over = {}) {
    return {
        id: 1,
        odoo_line_id: 10,
        odoo_product_id: 100,
        product_name: 'A',
        qty_pedida: 5,
        qty_controlada: 5,
        price_unit: 10,
        ...over,
    };
}

function odooLine(over = {}) {
    return {
        id: 10,
        product_id: 100,
        product_name: 'A',
        quantity: 5,
        qty_delivered: 0,
        qty_invoiced: 0,
        ...over,
    };
}

function odooOrder(over = {}) {
    return {
        id: 1,
        name: 'S0001',
        state: 'sale',
        locked: false,
        invoice_status: 'to invoice',
        lines: [odooLine()],
        ...over,
    };
}

function auditar(items, odoo, extraEnvio = {}) {
    const envio = { items, odoo_order_name: 'S0001', ...extraEnvio };
    return auditarSaldar({ envio, odoo, plan: previewSaldar(items) });
}

function testRefPendientes() {
    assert.strictEqual(refPendientes('S0001'), 'Pendientes de S0001');
}

// El pedido de pendientes lleva la etiqueta "Pendiente" (nueva o reusada) y
// se crea igual si la etiqueta no existe. Odoo y la base mockeados.
async function testEtiquetaPendientes() {
    const odooService = require('./odooService');
    const pool = require('../config/database');
    const originales = { ...odooService };
    const queryOriginal = pool.query;
    pool.query = async () => ({ rows: [] });

    const envio = { id: 1, partner_id: 9, company_key: 'neggo', odoo_order_name: 'S0001' };
    const plan = { pendientes: [{ odoo_product_id: 5, product_name: 'X', qty_pendiente: 2, price_unit: 10 }] };
    let creado = null;
    let etiquetado = null;
    odooService.createSaleOrder = async (partnerId, lines, companyKey, extra) => {
        creado = extra;
        return { id: 50, name: 'S0050' };
    };
    odooService.addSaleOrderTags = async (orderId, tagIds) => { etiquetado = { orderId, tagIds }; return true; };

    try {
        assert.strictEqual(ETIQUETA_PENDIENTES, 'Pendiente');

        odooService.findSaleTagIdByName = async (name) => (name === 'Pendiente' ? 6 : null);
        odooService.findSaleOrdersByOriginRef = async () => [];
        assert.deepStrictEqual(await asegurarBackorder(envio, plan), { id: 50, name: 'S0050' });
        assert.deepStrictEqual(creado.tag_ids, [6]);

        odooService.findSaleOrdersByOriginRef = async () => [{ id: 40, name: 'S0040' }];
        assert.deepStrictEqual(await asegurarBackorder(envio, plan), { id: 40, name: 'S0040' });
        assert.deepStrictEqual(etiquetado, { orderId: 40, tagIds: [6] });

        // Sin etiqueta en Odoo (o error buscándola): se crea sin tags.
        odooService.findSaleOrdersByOriginRef = async () => [];
        odooService.findSaleTagIdByName = async () => { throw new Error('caído'); };
        creado = null;
        await asegurarBackorder(envio, plan);
        assert.deepStrictEqual(creado.tag_ids, []);
    } finally {
        Object.assign(odooService, originales);
        pool.query = queryOriginal;
    }
}

function testOrdenesBorradasEnOdoo() {
    // 1 se leyó, 2 se pasó de empresa (existe), 3 ya no está
    assert.deepStrictEqual(ordenesBorradasEnOdoo([1, 2, 3], [1], [2]), [3]);
    assert.deepStrictEqual(ordenesBorradasEnOdoo([], [], []), []);
}

// Nota 164: una orden borrada en Odoo se cancela sólo en la app; una que está en otra
// empresa se deja como está. Odoo y la base mockeados.
async function testSyncCancelaOrdenBorrada() {
    const odooService = require('./odooService');
    const pool = require('../config/database');
    const originales = { ...odooService };
    const queryOriginal = pool.query;
    const connectOriginal = pool.connect;
    const logOriginal = console.log;
    const enTx = [];

    pool.query = async (sql) => (sql.includes('SELECT odoo_sale_order_id, estado')
        ? { rows: [
            { odoo_sale_order_id: 10, estado: 'pendiente' },
            { odoo_sale_order_id: 20, estado: 'saldado' },
        ] }
        : { rows: [] });
    pool.connect = async () => ({
        release() {},
        query: async (sql, params) => {
            enTx.push({ sql, params });
            return sql.includes('SELECT id, odoo_sale_order_id, odoo_order_name')
                ? { rows: [{ id: 7, odoo_sale_order_id: 10, odoo_order_name: 'S0010', estado: 'pendiente' }] }
                : { rows: [] };
        },
    });
    odooService.getSaleOrdersWithLines = async () => [];
    odooService.getSaleOrderHeaders = async () => [];
    odooService.saleOrderIdsExistentes = async () => [20];
    console.log = () => {};

    try {
        const r = await syncDesdeOdoo('neggo', 1);
        assert.strictEqual(r.borradas, 1);
        const busqueda = enTx.find((q) => q.sql.includes('SELECT id, odoo_sale_order_id, odoo_order_name'));
        assert.deepStrictEqual(busqueda.params[1], [10]);
        const cancelar = enTx.find((q) => q.sql.includes("SET estado = 'cancelado'"));
        assert.deepStrictEqual(cancelar.params[0], [7]);
    } finally {
        Object.assign(odooService, originales);
        pool.query = queryOriginal;
        pool.connect = connectOriginal;
        console.log = logOriginal;
    }
}

function testAuditarIgual() {
    const r = auditar([item()], odooOrder());
    assert.strictEqual(r.ok, true);
    assert.deepStrictEqual(r.writes, []);
    assert.strictEqual(r.alreadyCancelled, false);
}

function testAuditarEscribeParcialYCero() {
    const items = [
        item({ qty_controlada: 3 }),
        item({
            id: 2, odoo_line_id: 11, odoo_product_id: 101,
            product_name: 'B', qty_pedida: 2, qty_controlada: 0,
        }),
    ];
    const odoo = odooOrder({
        lines: [
            odooLine(),
            odooLine({ id: 11, product_id: 101, product_name: 'B', quantity: 2 }),
        ],
    });
    const r = auditar(items, odoo);
    assert.strictEqual(r.ok, true);
    assert.deepStrictEqual(r.writes.map((w) => [w.odoo_line_id, w.qty]), [[10, 3], [11, 0]]);
}

function testAuditarYaAplicado() {
    const items = [item({ qty_controlada: 3 })];
    const r = auditar(items, odooOrder({ lines: [odooLine({ quantity: 3 })] }));
    assert.strictEqual(r.ok, true);
    assert.deepStrictEqual(r.writes, []);
}

function testAuditarDrift() {
    const r = auditar([item({ qty_controlada: 3 })], odooOrder({ lines: [odooLine({ quantity: 4 })] }));
    assert.strictEqual(r.ok, false);
    assert.match(r.error, /cantidad 4/);
}

function testCotizacionParaArmar() {
    assert.strictEqual(esCotizacionParaArmar(odooOrder({ state: 'sent' })), true);
    // Orden de venta confirmada directo en Odoo, sin factura ni POS: también se arma
    assert.strictEqual(esCotizacionParaArmar(odooOrder({ state: 'sale' })), true);
    assert.strictEqual(esCotizacionParaArmar(odooOrder({ state: 'sale', pos_order_count: 1 })), false);
    assert.strictEqual(esCotizacionParaArmar(odooOrder({ state: 'cancel' })), false);
    assert.strictEqual(esCotizacionParaArmar(odooOrder({ state: 'sent', invoice_status: 'invoiced' })), false);
    // Sólo arranca con cotizaciones enviadas (el pedido de pendientes en borrador espera en su solapa)
    assert.strictEqual(esCotizacionParaArmar(odooOrder({ state: 'draft' })), false);
    const pend = { client_order_ref: 'Pendientes de S00042' };
    assert.strictEqual(esCotizacionParaArmar(odooOrder({ state: 'sent', ...pend })), true);
    assert.strictEqual(ordenFacturada(odooOrder({ invoice_status: 'invoiced' })), true);
    assert.strictEqual(ordenFacturada(odooOrder({ lines: [odooLine({ qty_invoiced: 1 })] })), true);
    // Con factura (aunque sea borrador) o derivada al POS no se arma
    assert.strictEqual(esCotizacionParaArmar(odooOrder({ state: 'sent', invoice_count: 1 })), false);
    assert.strictEqual(ordenCobradaAparte(odooOrder({ invoice_status: 'to invoice', invoice_count: 1 })), true);
    assert.strictEqual(esCotizacionParaArmar(odooOrder({ state: 'sent', pos_order_count: 1 })), false);
    assert.strictEqual(ordenCobradaAparte(odooOrder({ pos_order_count: 1 })), true);
    assert.strictEqual(ordenCobradaAparte(odooOrder({})), false);
    // La base son los envíos de Odoo: 2 validados no se arma
    assert.strictEqual(ordenEnviosYaHechos(odooOrder({ done_picking_count: 2 })), true);
    assert.strictEqual(ordenEnviosYaHechos(odooOrder({ done_picking_count: 1 })), false);
    assert.strictEqual(esCotizacionParaArmar(odooOrder({ state: 'sent', done_picking_count: 2 })), false);
    // Con 2 hechos pero un Recolectar nuevo abierto (agregaron productos) se arma (nota #90, S04305)
    const reabierta = odooOrder({ state: 'sale', done_picking_count: 2, pickings: [
        { id: 1, state: 'done', picking_type_code: 'internal' },
        { id: 2, state: 'done', picking_type_code: 'outgoing' },
        { id: 3, state: 'assigned', picking_type_code: 'internal' },
    ] });
    assert.strictEqual(ordenEnviosYaHechos(reabierta), false);
    assert.strictEqual(auditarEmpezarArmar(reabierta).ok, true);
    const yaEnviada = auditarEmpezarArmar(odooOrder({ state: 'sale', done_picking_count: 2 }));
    assert.strictEqual(yaEnviada.ok, false);
    assert.match(yaEnviada.error, /envíos hechos/);
    const facturada = auditarEmpezarArmar(odooOrder({ state: 'sale', invoice_status: 'invoiced' }));
    assert.strictEqual(facturada.ok, false);
    assert.match(facturada.error, /factura|POS/);
}

function testEtapaDesdeEnviosOdoo() {
    const nahue = clasificarEnvios([
        { id: 6335, state: 'cancel', picking_type_code: 'internal' },
        { id: 6333, state: 'done', picking_type_code: 'internal' },
        { id: 6334, state: 'done', picking_type_code: 'outgoing' },
    ]);
    assert.deepStrictEqual(nahue, { para_armar: false, reabierto: false, envio1_done: true, envio1_hecho: true, envio2_done: true });
    assert.strictEqual(etapaDesdeOdoo({ pickings: [
        { id: 6333, state: 'done', picking_type_code: 'internal' },
        { id: 6334, state: 'done', picking_type_code: 'outgoing' },
    ] }), 'saldado');

    assert.strictEqual(etapaDesdeOdoo({ pickings: [
        { id: 1, state: 'assigned', picking_type_code: 'internal' },
    ] }), 'pendiente');
    assert.strictEqual(etapaDesdeOdoo({ pickings: [
        { id: 1, state: 'done', picking_type_code: 'internal' },
        { id: 2, state: 'assigned', picking_type_code: 'outgoing' },
    ] }), 'armado');
    assert.strictEqual(etapaDesdeOdoo({ pickings: [
        { id: 1, state: 'done', picking_type_code: 'internal' },
    ] }), 'armado');
    assert.strictEqual(etapaDesdeOdoo({ done_picking_count: 2 }), 'saldado');
    assert.strictEqual(etapaDesdeOdoo({ done_picking_count: 1 }), 'armado');
    assert.strictEqual(etapaDesdeOdoo({ state: 'sent' }), 'pendiente');
    // Factura/POS no son etapa: el listado las saca, el envío sigue mandando el estado
    assert.strictEqual(etapaDesdeOdoo({ state: 'sale', pos_order_count: 1 }), 'pendiente');
    assert.strictEqual(etapaDesdeOdoo({ state: 'sale', invoice_status: 'invoiced' }), 'pendiente');
    assert.strictEqual(etapaDesdeOdoo({
        invoice_status: 'invoiced',
        pickings: [
            { id: 1, state: 'done', picking_type_code: 'internal' },
            { id: 2, state: 'done', picking_type_code: 'outgoing' },
        ],
    }), 'saldado');

    assert.strictEqual(estadoSegunOdoo('pendiente', 'saldado'), 'saldado');
    assert.strictEqual(estadoSegunOdoo('pendiente', 'armado'), 'armado');
    assert.strictEqual(estadoSegunOdoo('armando', 'armado'), 'armado');
    assert.strictEqual(estadoSegunOdoo('controlando', 'armado'), 'controlando');
    assert.strictEqual(estadoSegunOdoo('armando', 'pendiente'), 'armando');
    assert.strictEqual(estadoSegunOdoo('saldado', 'pendiente'), 'saldado');
    assert.strictEqual(estadoSegunOdoo('cancelado', 'saldado'), 'cancelado');

    // 1 paso: la entrega hecha es el armado; se controla en la app
    assert.strictEqual(etapaDesdeOdoo({ pickings: [
        { id: 1, state: 'done', picking_type_code: 'outgoing' },
    ] }), 'armado');
    assert.strictEqual(etapaDesdeOdoo({ pickings: [
        { id: 1, state: 'assigned', picking_type_code: 'outgoing' },
    ] }), 'pendiente');
}

// En Odoo agregaron productos después de armar: abre un Recolectar nuevo y vuelve a armar
function testReabiertoPorProductosNuevos() {
    const reabierto = [
        { id: 1, state: 'done', picking_type_code: 'internal' },
        { id: 2, state: 'done', picking_type_code: 'outgoing' },
        { id: 3, state: 'assigned', picking_type_code: 'internal' },
        { id: 4, state: 'waiting', picking_type_code: 'outgoing' },
    ];
    assert.strictEqual(clasificarEnvios(reabierto).reabierto, true);
    assert.strictEqual(etapaDesdeOdoo({ pickings: reabierto }), 'rearmar');
    assert.strictEqual(estadoSegunOdoo('saldado', 'rearmar'), 'pendiente');
    assert.strictEqual(estadoSegunOdoo('armado', 'rearmar'), 'pendiente');
    assert.strictEqual(estadoSegunOdoo('controlando', 'rearmar'), 'pendiente');
    // Si ya lo están armando, no se suelta
    assert.strictEqual(estadoSegunOdoo('armando', 'rearmar'), 'armando');
    assert.strictEqual(estadoSegunOdoo('pendiente', 'rearmar'), 'pendiente');
    // Recolectar cancelado no reabre
    assert.strictEqual(etapaDesdeOdoo({ pickings: [
        { id: 1, state: 'done', picking_type_code: 'internal' },
        { id: 2, state: 'done', picking_type_code: 'outgoing' },
        { id: 3, state: 'cancel', picking_type_code: 'internal' },
    ] }), 'saldado');
}

// Nota #90 (S03550): al sumar mercadería lo que ya salió queda hecho; se arma lo nuevo y lo incompleto
function testRearmarSoloLoQueFalta() {
    const items = [
        { id: 1, odoo_line_id: 101, odoo_product_id: 11, product_name: 'Cepillo Espejo', qty_pedida: 3 },
        { id: 2, odoo_line_id: 102, odoo_product_id: 12, product_name: 'Billetera', qty_pedida: 6 },
        { id: 3, odoo_line_id: 103, odoo_product_id: 13, product_name: 'Alicate (nuevo)', qty_pedida: 6 },
    ];
    const pickings = [
        { id: 1, state: 'done', picking_type_code: 'internal', moves: [
            { id: 10, sale_line_id: 101, product_id: 11, quantity: 2 },
            { id: 11, sale_line_id: 102, product_id: 12, quantity: 6 },
        ] },
        { id: 2, state: 'assigned', picking_type_code: 'outgoing', moves: [] },
        { id: 3, state: 'assigned', picking_type_code: 'internal', moves: [] },
    ];
    const hecho = yaHechoPorItem(items, pickings);
    assert.deepStrictEqual(hecho.get(1), { arm: 2, ctrl: 0 });
    assert.deepStrictEqual(hecho.get(2), { arm: 6, ctrl: 0 });
    assert.deepStrictEqual(hecho.get(3), { arm: 0, ctrl: 0 });

    // Completó el cepillo (3/3) y armó 6 alicates: al envío abierto va 1 cepillo y 6 alicates
    const cargado = items.map((it) => ({ ...it, qty_armada: it.id === 2 ? 6 : it.id === 1 ? 3 : 6 }));
    const resto = itemsSinLoHecho(cargado, hecho, 'qty_armada');
    assert.deepStrictEqual(resto.map((it) => it.qty_armada), [1, 0, 6]);

    // El Recolectar nuevo sólo trae el alicate: el cepillo queda como sobrante a sumar
    const abiertos = [{ id: 30, sale_line_id: 103, product_id: 13, product_uom_qty: 6, state: 'assigned' }];
    const plan = planQtyMovesArmado(abiertos, resto);
    assert.deepStrictEqual(plan.writes.map((w) => [w.id, w.quantity]), [[30, 6]]);
    assert.deepStrictEqual(plan.sobrantes, [{ sale_line_id: 101, product_id: 11, product_name: 'Cepillo Espejo', qty: 1 }]);
    assert.strictEqual(plan.hayFaltante, false);

    // Sin escanear el incompleto no se suma nada
    const sinCepillo = itemsSinLoHecho(cargado.map((it) => (it.id === 1 ? { ...it, qty_armada: 2 } : it)), hecho, 'qty_armada');
    assert.strictEqual(planQtyMovesArmado(abiertos, sinCepillo).sobrantes.length, 0);

    // Ya entregado en una vuelta anterior (2 pasos): cuenta como controlado
    const conEntrega = [
        ...pickings.slice(0, 1),
        { id: 2, state: 'done', picking_type_code: 'outgoing', moves: [
            { id: 20, sale_line_id: 101, product_id: 11, quantity: 2 },
            { id: 21, sale_line_id: 102, product_id: 12, quantity: 6 },
        ] },
    ];
    assert.deepStrictEqual(yaHechoPorItem(items, conEntrega).get(2), { arm: 6, ctrl: 6 });
    // 1 paso: la entrega es el armado, no hay control previo en Odoo
    const unPaso = [{ id: 5, state: 'done', picking_type_code: 'outgoing', moves: [
        { id: 50, sale_line_id: 101, product_id: 11, quantity: 3 },
    ] }];
    assert.deepStrictEqual(yaHechoPorItem(items, unPaso).get(1), { arm: 3, ctrl: 0 });
}

// Lo escaneado en la app no se pisa con lo de Odoo hasta que termina la etapa
function testFuentesDeQty() {
    const pickings = [
        { id: 1, state: 'done', picking_type_code: 'internal', moves: [{ id: 10, quantity: 2 }] },
        { id: 2, state: 'done', picking_type_code: 'outgoing', moves: [{ id: 20, quantity: 1 }] },
    ];
    assert.strictEqual(fuentesDeQty('armando', pickings).arm.length, 0);
    assert.strictEqual(fuentesDeQty('pendiente', pickings).arm.length, 0);
    assert.strictEqual(fuentesDeQty('armado', pickings).arm.length, 1);
    assert.strictEqual(fuentesDeQty('controlando', pickings).ctrl.length, 0);
    assert.strictEqual(fuentesDeQty('saldado', pickings).ctrl.length, 1);
    // 1 paso: la entrega es el armado y no hay envío de control
    const unPaso = [pickings[1]];
    assert.strictEqual(fuentesDeQty('armado', unPaso).arm[0].id, 20);
    assert.strictEqual(fuentesDeQty('saldado', unPaso).ctrl.length, 0);
}

// Al cerrar el control: pedida = entregada y el resto al pedido de pendientes
function testPlanIgualar() {
    const plan = planIgualar({
        lines: [
            { id: 1, product_id: 10, product_name: 'Taza', quantity: 6, qty_delivered: 6, unit_price: 100 },
            { id: 2, product_id: 11, product_name: 'Vaso', quantity: 4, qty_delivered: 1, unit_price: 50 },
            { id: 3, product_id: 12, product_name: 'Plato', quantity: 3, qty_delivered: 0, unit_price: 80 },
            { id: 4, product_id: 99, product_name: 'Down payment', quantity: 1, qty_delivered: 0 },
            { id: 5, product_id: null, product_name: 'Nota', quantity: 0 },
        ],
    });
    assert.deepStrictEqual(plan.writes.map((w) => [w.odoo_line_id, w.qty]), [[2, 1], [3, 0]]);
    assert.deepStrictEqual(
        plan.pendientes.map((p) => [p.odoo_product_id, p.qty_pendiente, p.price_unit]),
        [[11, 3, 50], [12, 3, 80]]
    );
    // Ya igualada (reintento): no escribe nada
    const igual = planIgualar({ lines: [{ id: 1, product_id: 10, quantity: 2, qty_delivered: 2 }] });
    assert.strictEqual(igual.writes.length + igual.pendientes.length, 0);
}

function testQtyDesdeMoves() {
    const items = [
        { id: 1, odoo_line_id: 74168, odoo_product_id: 68122, qty_pedida: 2 },
        { id: 2, odoo_line_id: 74179, odoo_product_id: 46148, qty_pedida: 2 },
        { id: 3, odoo_line_id: 99, odoo_product_id: 1, qty_pedida: 5 },
    ];
    const rec = [
        { sale_line_id: 74168, product_id: 68122, quantity: 2, state: 'done' },
        { sale_line_id: 74179, product_id: 46148, quantity: 2, state: 'done' },
        { sale_line_id: 88, product_id: 1, quantity: 3, state: 'cancel' },
    ];
    const armadas = qtyDesdeMoves(items, rec);
    assert.deepStrictEqual(armadas.map((x) => [x.id, x.qty]), [[1, 2], [2, 2], [3, 0]]);

    const porProducto = qtyDesdeMoves(
        [{ id: 9, odoo_line_id: null, odoo_product_id: 50, qty_pedida: 4 }],
        [{ sale_line_id: null, product_id: 50, quantity: 3, state: 'done' }]
    );
    assert.strictEqual(porProducto[0].qty, 3);
}

function testReabrirArmado() {
    const items = [
        { id: 1, odoo_line_id: 10 },
        { id: 2, odoo_line_id: 20 },
        { id: 3, odoo_line_id: 30, faltante_motivo: 'archivado' },
        { id: 4, odoo_line_id: 40, faltante_motivo: 'reponer' },
    ];
    const lineas = [
        { id: 10, quantity: 12, product_name: 'Armado completo' },
        { id: 20, quantity: 10, product_name: 'Sin armar' },
        { id: 30, quantity: 5, product_name: 'Archivado' },
        { id: 40, quantity: 3, product_name: 'Incompleto' },
        { id: 50, quantity: 1, product_name: 'Sin ítem en la app' },
    ];
    const hecho = new Map([[1, { arm: 12, ctrl: 0 }], [4, { arm: 1, ctrl: 0 }]]);
    // La cantidad no cambia: se reescribe la de Odoo para que abra el envío con lo que falta
    assert.deepStrictEqual(planReabrirArmado(lineas, items, hecho), [
        { odoo_line_id: 20, qty: 10, product_name: 'Sin armar' },
        { odoo_line_id: 40, qty: 3, product_name: 'Incompleto' },
    ]);
    // Todo armado: no hay nada que reabrir
    assert.deepStrictEqual(planReabrirArmado(lineas.slice(0, 1), items, hecho), []);

    const abiertas = entregasAbiertas([
        { name: 'PICK', picking_type_code: 'internal', state: 'assigned' },
        { name: 'OUT1', picking_type_code: 'outgoing', state: 'assigned' },
        { name: 'OUT2', picking_type_code: 'outgoing', state: 'done' },
        { name: 'OUT3', picking_type_code: 'outgoing', state: 'cancel' },
        { name: 'OUT4', picking_type_code: 'outgoing', state: 'confirmed' },
    ]);
    assert.deepStrictEqual(abiertas.map((p) => p.name), ['OUT1', 'OUT4']);
}

function testSeguirArmandoSobreviveAlSync() {
    // «Seguir armando» con el envío validado por la app: el sync no lo saca (nota 172)
    assert.strictEqual(seguirArmandoEnApp('armando', 'done', 'armado'), true);
    // Lo validaron directo en Odoo con la app armando: Odoo empuja a armado
    assert.strictEqual(seguirArmandoEnApp('armando', 'assigned', 'armado'), false);
    assert.strictEqual(seguirArmandoEnApp('armando', null, 'armado'), false);
    // La entrega ya salió en Odoo: manda Odoo
    assert.strictEqual(seguirArmandoEnApp('armando', 'done', 'saldado'), false);
    assert.strictEqual(seguirArmandoEnApp('armado', 'done', 'armado'), false);

    // Lo cargado después de validar no baja; lo que Odoo tenga de más, sube
    assert.deepStrictEqual(
        conservarArmadoDeApp(
            [{ id: 1, qty_armada: '10.00' }, { id: 2, qty_armada: '0.00' }, { id: 3, qty_armada: '12.00' }],
            [{ id: 1, qty: 0 }, { id: 2, qty: 4 }, { id: 3, qty: 12 }]
        ),
        [{ id: 1, qty: 10 }, { id: 2, qty: 4 }, { id: 3, qty: 12 }]
    );
}

function testAuditarCancelarOrden() {
    const envio = (extra = {}) => ({ estado: 'pendiente', odoo_order_name: 'S00001', ...extra });

    assert.strictEqual(auditarCancelarOrden({ envio: null, odoo: null }).statusCode, 404);

    const controlando = auditarCancelarOrden({ envio: envio({ estado: 'controlando' }), odoo: { state: 'sale' } });
    assert.strictEqual(controlando.ok, false);
    assert.match(controlando.error, /controlando/);

    assert.strictEqual(auditarCancelarOrden({ envio: envio(), odoo: null }).statusCode, 404);

    const sent = auditarCancelarOrden({ envio: envio(), odoo: { name: 'S00001', state: 'sent' } });
    assert.deepStrictEqual(sent, { ok: true, alreadyCancelled: false });

    const armando = auditarCancelarOrden({ envio: envio({ estado: 'armando' }), odoo: { name: 'S00001', state: 'sale' } });
    assert.strictEqual(armando.ok, true);

    const yaCancelada = auditarCancelarOrden({ envio: envio(), odoo: { name: 'S00001', state: 'cancel' } });
    assert.deepStrictEqual(yaCancelada, { ok: true, alreadyCancelled: true });

    const facturada = auditarCancelarOrden({ envio: envio(), odoo: { name: 'S00001', state: 'sale', invoice_status: 'invoiced' } });
    assert.strictEqual(facturada.ok, false);
    assert.match(facturada.error, /facturada/);

    assert.strictEqual(auditarCancelarOrden({ envio: envio(), odoo: { name: 'S00001', state: 'done' } }).ok, false);

    const validado = auditarCancelarOrden({
        envio: envio({ estado: 'armando', odoo_picking_state: 'done', odoo_picking_name: 'WH/OUT/00010' }),
        odoo: { name: 'S00001', state: 'sale' },
    });
    assert.strictEqual(validado.ok, false);
    assert.match(validado.error, /WH\/OUT\/00010/);
}

function testConfirmarAlEmpezar() {
    assert.strictEqual(odooNecesitaConfirmar('draft'), true);
    assert.strictEqual(odooNecesitaConfirmar('sent'), true);
    assert.strictEqual(odooNecesitaConfirmar('sale'), false);
    assert.strictEqual(odooNecesitaConfirmar('done'), false);
    assert.strictEqual(odooYaConfirmada('sale'), true);
    assert.strictEqual(odooYaConfirmada('done'), true);
    assert.strictEqual(odooYaConfirmada('sent'), false);

    assert.strictEqual(auditarEmpezarArmar(null).ok, false);
    assert.strictEqual(auditarEmpezarArmar(null).statusCode, 404);

    const cancelada = auditarEmpezarArmar(odooOrder({ state: 'cancel' }));
    assert.strictEqual(cancelada.ok, false);
    assert.match(cancelada.error, /cancelada/);

    const rara = auditarEmpezarArmar(odooOrder({ state: 'waiting' }));
    assert.strictEqual(rara.ok, false);
    assert.match(rara.error, /waiting/);

    const draft = auditarEmpezarArmar(odooOrder({ state: 'draft' }));
    assert.strictEqual(draft.ok, true);
    assert.strictEqual(draft.needsConfirm, true);

    const sent = auditarEmpezarArmar(odooOrder({ state: 'sent' }));
    assert.strictEqual(sent.ok, true);
    assert.strictEqual(sent.needsConfirm, true);

    const sale = auditarEmpezarArmar(odooOrder({ state: 'sale' }));
    assert.strictEqual(sale.ok, true);
    assert.strictEqual(sale.needsConfirm, false);

    assert.strictEqual(armandoRequiereConfirmado({ estado: 'pendiente', odoo_state: 'sent' }).ok, true);
    assert.strictEqual(armandoRequiereConfirmado({ estado: 'armando', odoo_state: 'sale' }).ok, true);
    assert.strictEqual(armandoRequiereConfirmado({ estado: 'armando', odoo_state: 'done' }).ok, true);
    const sinConfirmar = armandoRequiereConfirmado({ estado: 'armando', odoo_state: 'sent', odoo_order_name: 'S0001' });
    assert.strictEqual(sinConfirmar.ok, false);
    assert.match(sinConfirmar.error, /confirmado/);
    assert.strictEqual(armandoRequiereConfirmado({ estado: 'armando', odoo_state: null }).ok, false);
}

function testPrimerPickingSalida() {
    assert.strictEqual(primerPickingSalida([]), null);
    assert.strictEqual(primerPickingSalida(null), null);
    const primero = primerPickingSalida([
        { id: 88, name: 'WH/IN/0001', picking_type_code: 'incoming' },
        { id: 91, name: 'WH/OUT/0002', picking_type_code: 'outgoing' },
        { id: 90, name: 'WH/OUT/0001', picking_type_code: 'outgoing' },
    ]);
    assert.strictEqual(primero.id, 90);
    assert.strictEqual(primero.name, 'WH/OUT/0001');

    const pickShip = primerPickingSalida([
        { id: 12, name: 'pre/OUT/1', picking_type_code: 'outgoing', state: 'waiting' },
        { id: 10, name: 'pre/PICK/1', picking_type_code: 'internal', state: 'assigned' },
        { id: 11, name: 'pre/PICK/2', picking_type_code: 'internal', state: 'cancel' },
    ]);
    assert.strictEqual(pickShip.id, 10);
    assert.strictEqual(pickShip.name, 'pre/PICK/1');
    assert.strictEqual(pickShip.state, 'assigned');

    const suelto = primerPickingSalida([{ id: 5, name: 'OUT/1' }]);
    assert.strictEqual(suelto.id, 5);
    assert.strictEqual(suelto.name, 'OUT/1');
}

function testPlanQtyMovesArmado() {
    const items = [
        { odoo_line_id: 10, odoo_product_id: 100, qty_pedida: 5, qty_armada: 3 },
        { odoo_line_id: 11, odoo_product_id: 101, qty_pedida: 2, qty_armada: 0 },
        { odoo_line_id: 12, odoo_product_id: 102, qty_pedida: 1, qty_armada: 1 },
    ];
    const moves = [
        { id: 1, sale_line_id: 10, product_id: 100, product_uom_qty: 5, state: 'assigned' },
        { id: 2, sale_line_id: 11, product_id: 101, product_uom_qty: 2, state: 'assigned' },
        { id: 3, sale_line_id: 12, product_id: 102, product_uom_qty: 1, state: 'assigned' },
        { id: 4, sale_line_id: 99, product_id: 999, product_uom_qty: 4, state: 'cancel' },
    ];
    const plan = planQtyMovesArmado(moves, items);
    assert.deepStrictEqual(plan.writes.map((w) => [w.id, w.quantity, w.demand]), [
        [1, 3, 5],
        [2, 0, 2],
        [3, 1, 1],
    ]);
    assert.strictEqual(plan.hayFaltante, true);
    assert.strictEqual(plan.hayAlgo, true);
    assert.strictEqual(hayFaltanteEnMoves(plan.writes), true);

    const completo = planQtyMovesArmado(
        [{ id: 1, sale_line_id: 10, product_id: 100, product_uom_qty: 5, state: 'assigned' }],
        [{ odoo_line_id: 10, odoo_product_id: 100, qty_pedida: 5, qty_armada: 5 }]
    );
    assert.strictEqual(completo.hayFaltante, false);
    assert.strictEqual(completo.writes[0].quantity, 5);

    const porProducto = planQtyMovesArmado(
        [{ id: 8, sale_line_id: null, product_id: 100, product_uom_qty: 5, state: 'assigned' }],
        [{ odoo_line_id: 10, odoo_product_id: 100, qty_pedida: 5, qty_armada: 2 }]
    );
    assert.strictEqual(porProducto.writes[0].quantity, 2);

    const vacio = planQtyMovesArmado(
        [{ id: 1, sale_line_id: 10, product_id: 100, product_uom_qty: 5, state: 'assigned' }],
        [{ odoo_line_id: 10, odoo_product_id: 100, qty_pedida: 5, qty_armada: 0 }]
    );
    assert.strictEqual(vacio.hayAlgo, false);
    assert.strictEqual(vacio.hayFaltante, true);

    // Entrega (2 pasos): se usa lo controlado, no lo armado
    const salida = planQtyMovesArmado(
        [{ id: 9, sale_line_id: 10, product_id: 100, product_uom_qty: 5, state: 'assigned' }],
        [{ odoo_line_id: 10, odoo_product_id: 100, qty_pedida: 5, qty_armada: 5, qty_controlada: 4 }],
        'qty_controlada'
    );
    assert.strictEqual(salida.writes[0].quantity, 4);
    assert.strictEqual(salida.hayFaltante, true);
}

// Nota #97: se pueden cargar unidades de más; salen en el envío y la orden sube al igualar
function testUnidadesExtra() {
    assert.strictEqual(qtyEntera(7), 7);
    assert.strictEqual(qtyEntera(-2), 0);
    assert.strictEqual(qtyEntera('2.6'), 3);

    // Las extra van al último move de la línea
    const plan = planQtyMovesArmado(
        [
            { id: 1, sale_line_id: 10, product_id: 100, product_uom_qty: 3, state: 'assigned' },
            { id: 2, sale_line_id: 10, product_id: 100, product_uom_qty: 2, state: 'assigned' },
            { id: 3, sale_line_id: 11, product_id: 101, product_uom_qty: 1, state: 'assigned' },
        ],
        [
            { odoo_line_id: 10, odoo_product_id: 100, qty_pedida: 5, qty_armada: 7 },
            { odoo_line_id: 11, odoo_product_id: 101, qty_pedida: 1, qty_armada: 1 },
        ]
    );
    assert.deepStrictEqual(plan.writes.map((w) => [w.id, w.quantity]), [[1, 3], [2, 4], [3, 1]]);
    assert.strictEqual(plan.hayFaltante, false);

    // Por producto (move sin línea de venta)
    const porProducto = planQtyMovesArmado(
        [{ id: 8, sale_line_id: null, product_id: 100, product_uom_qty: 5, state: 'assigned' }],
        [{ odoo_line_id: 10, odoo_product_id: 100, qty_pedida: 5, qty_armada: 6 }]
    );
    assert.strictEqual(porProducto.writes[0].quantity, 6);

    // Lo hecho en Odoo con extra no se recorta al leerlo
    const leidas = qtyDesdeMoves(
        [{ id: 1, odoo_line_id: 10, odoo_product_id: 100, qty_pedida: 5 }],
        [{ id: 1, sale_line_id: 10, product_id: 100, quantity: 5 }, { id: 2, sale_line_id: 10, product_id: 100, quantity: 2 }]
    );
    assert.strictEqual(leidas[0].qty, 7);

    // Control con extra: la orden sube, sin pendientes
    const prev = previewSaldar([
        { id: 1, odoo_line_id: 10, odoo_product_id: 100, product_name: 'A', qty_pedida: 5, qty_controlada: 7, price_unit: 10 },
    ]);
    assert.deepStrictEqual(prev.queda.map((l) => [l.odoo_line_id, l.qty_nueva]), [[10, 7]]);
    assert.strictEqual(prev.pendientes.length, 0);

    const igualar = planIgualar({
        lines: [
            { id: 1, product_id: 10, product_name: 'Taza', quantity: 6, qty_delivered: 8, unit_price: 100 },
            { id: 2, product_id: 11, product_name: 'Vaso', quantity: 4, qty_delivered: 1, unit_price: 50 },
        ],
    });
    assert.deepStrictEqual(igualar.writes.map((w) => [w.odoo_line_id, w.qty]), [[1, 8], [2, 1]]);
    assert.deepStrictEqual(igualar.pendientes.map((p) => [p.odoo_line_id, p.qty_pendiente]), [[2, 3]]);
}

function testWizardBackorder() {
    assert.strictEqual(esWizardBackorder(true), false);
    assert.strictEqual(esWizardBackorder(null), false);
    assert.strictEqual(esWizardBackorder({ type: 'ir.actions.act_window', res_model: 'stock.backorder.confirmation' }), true);
    assert.strictEqual(esWizardBackorder({ type: 'ir.actions.act_window', res_model: 'stock.immediate.transfer' }), false);
}

// Secuencia que odooService.validateSalePicking debe seguir en Odoo 19
// cuando qty < demanda y el tipo de operación está en create_backorder=ask.
function testMockOdooValidateFlow() {
    const calls = [];
    function fakeOdoo(model, method, args) {
        calls.push(`${model}.${method}`);
        if (model === 'stock.move' && method === 'write') {
            assert.strictEqual(args[1].picked, true);
            assert.ok(Object.prototype.hasOwnProperty.call(args[1], 'quantity'));
            return true;
        }
        if (model === 'stock.picking' && method === 'button_validate') {
            return {
                type: 'ir.actions.act_window',
                res_model: 'stock.backorder.confirmation',
                context: { button_validate_picking_ids: args[0] },
            };
        }
        if (model === 'stock.backorder.confirmation' && method === 'create') return 77;
        if (model === 'stock.backorder.confirmation' && method === 'process') return true;
        throw new Error(`call no mockeado: ${model}.${method}`);
    }

    fakeOdoo('stock.move', 'write', [[1], { quantity: 3, picked: true }]);
    const wizard = fakeOdoo('stock.picking', 'button_validate', [[10]]);
    assert.strictEqual(esWizardBackorder(wizard), true);
    assert.deepStrictEqual(wizard.context.button_validate_picking_ids, [10]);
    const wizId = fakeOdoo('stock.backorder.confirmation', 'create', [{}]);
    const done = fakeOdoo('stock.backorder.confirmation', 'process', [[wizId]]);
    assert.strictEqual(done, true);
    assert.deepStrictEqual(calls, [
        'stock.move.write',
        'stock.picking.button_validate',
        'stock.backorder.confirmation.create',
        'stock.backorder.confirmation.process',
    ]);
}

function testAuditarTerminarArmado() {
    const envio = { estado: 'armando', odoo_picking_id: 10, odoo_picking_name: 'pre/PICK/1' };
    assert.strictEqual(auditarTerminarArmado({ envio, picking: { id: 10, state: 'assigned' } }).ok, true);
    assert.strictEqual(auditarTerminarArmado({ envio, picking: { id: 10, state: 'done' } }).alreadyDone, true);

    const sinPicking = auditarTerminarArmado({ envio: { estado: 'armando' }, picking: null });
    assert.strictEqual(sinPicking.ok, false);
    assert.match(sinPicking.error, /envío 1/);

    const noArmando = auditarTerminarArmado({ envio: { estado: 'pendiente', odoo_picking_id: 1 }, picking: { id: 1 } });
    assert.strictEqual(noArmando.ok, false);

    const cancelado = auditarTerminarArmado({
        envio: { estado: 'armando', odoo_picking_id: 1, odoo_picking_name: 'X' },
        picking: { id: 1, name: 'X', state: 'cancel' },
    });
    assert.strictEqual(cancelado.ok, false);
    assert.match(cancelado.error, /cancelado/);
}

function testAuditarSent() {
    const r = auditar([item()], odooOrder({ state: 'sent' }));
    assert.strictEqual(r.ok, true);
}

function testAuditarFacturada() {
    const porEstado = auditar([item()], odooOrder({ invoice_status: 'invoiced' }));
    assert.strictEqual(porEstado.ok, false);
    assert.match(porEstado.error, /facturada/);

    const porLinea = auditar([item()], odooOrder({ lines: [odooLine({ qty_invoiced: 1 })] }));
    assert.strictEqual(porLinea.ok, false);
    assert.match(porLinea.error, /facturada/);
}

function testAuditarEntregadaYLocked() {
    const entregada = auditar([item()], odooOrder({ lines: [odooLine({ qty_delivered: 1 })] }));
    assert.strictEqual(entregada.ok, false);
    assert.match(entregada.error, /entregada/);

    const locked = auditar([item()], odooOrder({ locked: true }));
    assert.strictEqual(locked.ok, false);
    assert.match(locked.error, /bloqueada/);
}

function testAuditarCancelada() {
    const nada = [item({ qty_controlada: 0 })];
    const reintento = auditar(nada, odooOrder({ state: 'cancel' }));
    assert.strictEqual(reintento.ok, true);
    assert.strictEqual(reintento.alreadyCancelled, true);
    assert.deepStrictEqual(reintento.writes, []);

    const noEraCancelar = auditar([item()], odooOrder({ state: 'cancel' }));
    assert.strictEqual(noEraCancelar.ok, false);
    assert.match(noEraCancelar.error, /cancel/);
}

function testAuditarLineasDeMasYDeMenos() {
    const falta = auditar([item()], odooOrder({ lines: [] }));
    assert.strictEqual(falta.ok, false);
    assert.match(falta.error, /no está el renglón/);

    const sobra = auditar(
        [item()],
        odooOrder({
            lines: [
                odooLine(),
                odooLine({ id: 99, product_id: 200, product_name: 'Z' }),
            ],
        })
    );
    assert.strictEqual(sobra.ok, false);
    assert.match(sobra.error, /renglón que acá no está/);

    const producto = auditar([item()], odooOrder({ lines: [odooLine({ product_id: 999 })] }));
    assert.strictEqual(producto.ok, false);
    assert.match(producto.error, /cambió el producto/);
}

function testAuditarIgnoraDownPayment() {
    const r = auditar(
        [item()],
        odooOrder({
            lines: [
                odooLine(),
                odooLine({ id: 50, product_id: 9, product_name: 'Down Payment', quantity: 1 }),
            ],
        })
    );
    assert.strictEqual(r.ok, true);
}

// Nota 168: envío y retiro son servicios sin stock: no se arman ni pasan a pendientes
function testLineasDeEnvio() {
    assert.strictEqual(esLineaEnvio({ product_name: 'Pick up in store' }), true);
    assert.strictEqual(esLineaEnvio({ product_name: '[Delivery_007] Standard delivery' }), true);
    assert.strictEqual(esLineaEnvio({ product_name: 'Otro transporte', is_delivery: true }), true);
    assert.strictEqual(esLineaEnvio({ product_name: 'Descuento' }), false);
    assert.strictEqual(esLineaEnvio({ product_name: 'Cable USB' }), false);

    const plan = planIgualar({
        lines: [
            { id: 1, product_id: 10, product_name: 'Taza', quantity: 2, qty_delivered: 1, unit_price: 100 },
            { id: 2, product_id: 32300, product_name: 'Pick up in store', quantity: 1, qty_delivered: 0, is_delivery: true },
        ],
    });
    assert.deepStrictEqual(plan.writes.map((w) => w.odoo_line_id), [1]);
    assert.deepStrictEqual(plan.pendientes.map((p) => p.odoo_line_id), [1]);

    // La orden trae la línea de retiro y acá ya no está: no es un renglón "editado en Odoo"
    const r = auditar(
        [item()],
        odooOrder({
            lines: [
                odooLine(),
                odooLine({ id: 50, product_id: 32300, product_name: 'Pick up in store', quantity: 1, is_delivery: true }),
            ],
        })
    );
    assert.strictEqual(r.ok, true);
    // Con qty_delivered en la línea de retiro tampoco frena el cierre
    const conEntregada = auditar(
        [item()],
        odooOrder({
            lines: [
                odooLine(),
                odooLine({ id: 50, product_id: 32300, product_name: 'Pick up in store', quantity: 1, qty_delivered: 1, is_delivery: true }),
            ],
        })
    );
    assert.strictEqual(conEntregada.ok, true);
}

function testAuditarSinOdoo() {
    const r = auditar([item()], null);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.statusCode, 404);
}

// Nota 166: una cotización enviada de la web conserva la fecha del carrito original,
// así que las enviadas se buscan sin tope de fecha. Odoo y la base mockeados.
async function testSyncEnviadasSinTopeDeFecha() {
    const odooService = require('./odooService');
    const pool = require('../config/database');
    const originales = { ...odooService };
    const queryOriginal = pool.query;
    const connectOriginal = pool.connect;
    const logOriginal = console.log;
    const busquedas = [];

    pool.query = async () => ({ rows: [] });
    pool.connect = async () => ({ release() {}, query: async () => ({ rows: [] }) });
    odooService.getSaleOrdersWithLines = async (company, opciones) => {
        busquedas.push(opciones);
        return [];
    };
    odooService.getSaleOrderHeaders = async () => [];
    console.log = () => {};

    try {
        await syncDesdeOdoo('neggo', 1);
        const enviadas = busquedas.find((b) => (b.states || []).includes('sent'));
        const confirmadas = busquedas.find((b) => (b.states || []).includes('sale'));
        assert.strictEqual(enviadas.days, null);
        assert.strictEqual(confirmadas.days, 7);
    } finally {
        Object.assign(odooService, originales);
        pool.query = queryOriginal;
        pool.connect = connectOriginal;
        console.log = logOriginal;
    }
}

// Nota 191 (S04349): «Seguir armando» ata el pedido al Recolectar nuevo, que queda abierto.
// El control y el cierre tienen que seguir viendo el envío 1 ya validado.
const PICK_HECHO = { id: 6793, name: 'WH/PICK/02772', state: 'done', picking_type_code: 'internal' };
const PICK_REABIERTO = { id: 6798, name: 'WH/PICK/02774', state: 'assigned', picking_type_code: 'internal' };
const OUT_ABIERTA = { id: 6797, name: 'WH/OUT/02912', state: 'assigned', picking_type_code: 'outgoing' };

function testNota191Unitarios() {
    // El atado es el reabierto, pero ya hay un envío hecho: el control es sobre lo armado
    const envio = { odoo_picking_state: 'assigned', odoo_picking_done_count: 1 };
    assert.strictEqual(envio1Validado(envio), true);
    assert.strictEqual(envio1Validado({ odoo_picking_state: 'assigned', odoo_picking_done_count: 0 }), false);
    assert.strictEqual(envio1Validado({ odoo_picking_state: 'done' }), true);
    const alargue = { qty_pedida: 2, qty_armada: 1 };
    assert.strictEqual(topeDeFase(alargue, 'controlando', envio1Validado(envio)), 1);

    assert.strictEqual(clasificarEnvios([PICK_HECHO, PICK_REABIERTO, OUT_ABIERTA]).envio1_hecho, true);
    assert.strictEqual(clasificarEnvios([PICK_REABIERTO]).envio1_hecho, false);

    // La entrega sale de los envíos de la orden
    assert.deepStrictEqual(entregaParaCerrar([PICK_HECHO, PICK_REABIERTO, OUT_ABIERTA]),
        { tipo: 'abierta', picking: OUT_ABIERTA });
    assert.strictEqual(entregaParaCerrar([PICK_HECHO]).tipo, 'ninguna');
    assert.strictEqual(entregaParaCerrar([{ ...OUT_ABIERTA, state: 'done' }]).tipo, 'un_paso');
    assert.strictEqual(entregaParaCerrar([PICK_HECHO, { ...OUT_ABIERTA, state: 'done' }]).tipo, 'hecha');
    assert.strictEqual(entregaParaCerrar([PICK_HECHO, OUT_ABIERTA, { ...OUT_ABIERTA, id: 7000 }]).tipo, 'varias');
    // Una entrega cancelada no cuenta
    assert.strictEqual(entregaParaCerrar([PICK_HECHO, { ...OUT_ABIERTA, state: 'cancel' }]).tipo, 'ninguna');

    // El validado anterior al reabierto
    assert.strictEqual(envio1HechoAnterior([PICK_HECHO, PICK_REABIERTO, OUT_ABIERTA], 6798).id, 6793);
    assert.strictEqual(envio1HechoAnterior([PICK_REABIERTO, OUT_ABIERTA], 6798), null);

    // Igualar: sólo las subidas piden no abastecer
    const plan = planIgualar({ lines: [
        { id: 1, product_id: 10, quantity: 2, qty_delivered: 1 },
        { id: 2, product_id: 11, quantity: 3, qty_delivered: 4 },
    ] });
    assert.deepStrictEqual(plan.writes.map((w) => [w.odoo_line_id, w.qty, !!w.sube]), [[1, 1, false], [2, 4, true]]);
}

// Al cerrar se valida WH/OUT aunque el envío atado sea el Recolectar reabierto
async function testSaldarTrasSeguirArmando() {
    const odooService = require('./odooService');
    const originales = { ...odooService };
    const escritas = [];
    let validada = null;
    odooService.getSaleOrderHeader = async () => ({ pickings: [
        { ...PICK_HECHO, moves: [{ sale_line_id: 7, product_id: 70, quantity: 1, state: 'done' }] },
        { ...PICK_REABIERTO, moves: [] },
        { ...OUT_ABIERTA, moves: [] },
    ] });
    odooService.getPickingMoves = async (id) => {
        assert.strictEqual(id, 6797);
        return [{ id: 88129, sale_line_id: 7, product_id: 70, product_uom_qty: 1, quantity: 1, state: 'assigned' }];
    };
    odooService.writePickingMoveQuantities = async (w) => { escritas.push(...w); };
    odooService.validateSalePicking = async (id) => { validada = id; return { picking: { ...OUT_ABIERTA, state: 'done' } }; };
    try {
        const envio = {
            odoo_sale_order_id: 4349, company_key: 'neggo', odoo_order_name: 'S04349',
            odoo_picking_id: 6798, odoo_picking_state: 'assigned', odoo_picking_done_count: 1,
            items: [{ id: 1, odoo_line_id: 7, odoo_product_id: 70, qty_pedida: 2, qty_armada: 1, qty_controlada: 1 }],
        };
        const header = await odooService.getSaleOrderHeader();
        const r = await validarSalidaAlSaldar(envio, header);
        assert.strictEqual(validada, 6797);
        assert.strictEqual(r.picking.state, 'done');
        assert.strictEqual(escritas.length, 1);

        // Sin entrega en Odoo no se cierra a ciegas
        await assert.rejects(
            validarSalidaAlSaldar(envio, { pickings: [PICK_HECHO] }),
            /No encontré la entrega/
        );
    } finally {
        Object.assign(odooService, originales);
    }
}

// Terminar sin nada nuevo en el reabierto: se cancela y vuelve al validado
async function testTerminarSinNadaCancelaReabierto() {
    const odooService = require('./odooService');
    const originales = { ...odooService };
    const logOriginal = console.log;
    let cancelado = null;
    odooService.getPicking = async () => ({ ...PICK_REABIERTO });
    odooService.getPickingMoves = async () => [
        { id: 88137, sale_line_id: 7, product_id: 70, product_uom_qty: 1, quantity: 0, state: 'assigned' },
    ];
    odooService.getSaleOrderHeader = async () => ({ pickings: [
        { ...PICK_HECHO, moves: [{ sale_line_id: 7, product_id: 70, quantity: 1, state: 'done' }] },
        { ...PICK_REABIERTO, moves: [] },
        { ...OUT_ABIERTA, moves: [] },
    ] });
    odooService.cancelPicking = async (id) => { cancelado = id; return { ...PICK_REABIERTO, state: 'cancel' }; };
    odooService.validateSalePicking = async () => { throw new Error('no tiene que validar'); };
    console.log = () => {};
    try {
        const r = await validarEnvio1AlTerminar({
            id: 890, estado: 'armando', odoo_state: 'sale', odoo_sale_order_id: 4349, company_key: 'neggo', odoo_order_name: 'S04349',
            odoo_picking_id: 6798, odoo_picking_name: 'WH/PICK/02774', odoo_picking_state: 'assigned',
            items: [{ id: 1, odoo_line_id: 7, odoo_product_id: 70, qty_pedida: 2, qty_armada: 1 }],
        });
        assert.strictEqual(cancelado, 6798);
        assert.strictEqual(r.picking.id, 6793);
        assert.strictEqual(r.cancelado, 'WH/PICK/02774');
    } finally {
        Object.assign(odooService, originales);
        console.log = logOriginal;
    }
}

testClamp();
testTabs();
testListado();
testBarcode();
testPreviewCompleto();
testPreviewParcial();
testPreviewNadaControlado();
testFaseQty();
testRefPendientes();
testAuditarIgual();
testAuditarEscribeParcialYCero();
testAuditarYaAplicado();
testAuditarDrift();
testCotizacionParaArmar();
testEtapaDesdeEnviosOdoo();
testQtyDesdeMoves();
testReabiertoPorProductosNuevos();
// Nota 297 (S04740): el cable estaba en 2 líneas (1 y 2). Se armaron 2 en la de 2; la de 1 no se
// armó y su move se canceló. La app le copiaba los 2 por producto, el control se cargó ahí y al
// saldar la entrega salió sin cable y la orden lo sacó: mercadería sin cobrar.
function testNota297ProductoRepetido() {
    const items = [
        { id: 1, odoo_line_id: 84027, odoo_product_id: 500, qty_pedida: 1 },
        { id: 2, odoo_line_id: 84028, odoo_product_id: 500, qty_pedida: 2 },
    ];
    const rec = [
        { sale_line_id: 84027, product_id: 500, quantity: 0, state: 'cancel' },
        { sale_line_id: 84028, product_id: 500, quantity: 2, state: 'done' },
    ];
    // Cada línea lee lo suyo: la de 1 queda en 0, no hereda los 2 de la otra
    assert.deepStrictEqual(qtyDesdeMoves(items, rec).map((x) => [x.id, x.qty]), [[1, 0], [2, 2]]);

    // Si igual se controló en la otra línea, la entrega lo saca por la línea del producto
    const salida = planQtyMovesArmado(
        [{ id: 9, sale_line_id: 84028, product_id: 500, product_uom_qty: 2, state: 'assigned' }],
        [
            { odoo_line_id: 84027, odoo_product_id: 500, qty_pedida: 1, qty_controlada: 2 },
            { odoo_line_id: 84028, odoo_product_id: 500, qty_pedida: 2, qty_controlada: 0 },
        ],
        'qty_controlada'
    );
    assert.deepStrictEqual(salida.writes.map((w) => [w.id, w.quantity]), [[9, 2]]);
    assert.strictEqual(salida.sobrantes.length, 0);

    // Lo controlado de un producto sin línea en la entrega queda como sobrante (saldar frena)
    const sinLinea = planQtyMovesArmado(
        [{ id: 9, sale_line_id: 84028, product_id: 500, product_uom_qty: 2, state: 'assigned' }],
        [{ odoo_line_id: 84086, odoo_product_id: 600, product_name: 'Cordón 60', qty_pedida: 1, qty_controlada: 1 }],
        'qty_controlada'
    );
    assert.deepStrictEqual(sinLinea.sobrantes.map((s) => [s.product_id, s.qty]), [[600, 1]]);

    // Escaneo: va a la línea que tiene lugar, no a la primera
    const tope = (it) => Math.max(0, Number(it.qty_armada) || 0);
    const conArmado = [
        { id: 1, internal_ref: 'CAB', qty_armada: 0, qty_controlada: 0 },
        { id: 2, internal_ref: 'CAB', qty_armada: 2, qty_controlada: 0 },
    ];
    assert.strictEqual(itemParaEscaneo(conArmado, 'CAB', 'qty_controlada', tope).id, 2);
    conArmado[1].qty_controlada = 2;
    assert.strictEqual(itemParaEscaneo(conArmado, 'CAB', 'qty_controlada', tope).id, 2);
    assert.strictEqual(itemParaEscaneo(conArmado, 'NADA', 'qty_controlada', tope), null);

    // Saldar no iguala si lo controlado no figura entregado en Odoo
    const odoo = { lines: [
        { id: 84028, product_id: 500, product_name: 'Cable', quantity: 2, qty_delivered: 0 },
        { id: 84086, product_id: 600, product_name: 'Cordón 60', quantity: 1, qty_delivered: 0 },
        { id: 84018, product_id: 700, product_name: 'Cucharita', quantity: 1, qty_delivered: 1 },
    ] };
    const faltan = controladoSinEntregar([
        { odoo_product_id: 500, product_name: 'Cable', qty_controlada: 1 },
        { odoo_product_id: 500, product_name: 'Cable', qty_controlada: 1 },
        { odoo_product_id: 600, product_name: 'Cordón 60', qty_controlada: 1 },
        { odoo_product_id: 700, product_name: 'Cucharita', qty_controlada: 1 },
    ], odoo);
    assert.deepStrictEqual(faltan.map((f) => [f.product_id, f.controlada, f.entregada]), [[500, 2, 0], [600, 1, 0]]);
    // Lo no controlado sí puede ir a pendientes
    assert.deepStrictEqual(controladoSinEntregar([{ odoo_product_id: 500, qty_controlada: 0 }], odoo), []);
}

testNota297ProductoRepetido();
testRearmarSoloLoQueFalta();
testFuentesDeQty();
testPlanIgualar();
testConfirmarAlEmpezar();
testPrimerPickingSalida();
testPlanQtyMovesArmado();
testUnidadesExtra();
testWizardBackorder();
testMockOdooValidateFlow();
testAuditarTerminarArmado();
testAuditarSent();
testAuditarFacturada();
testAuditarEntregadaYLocked();
testAuditarCancelada();
testAuditarLineasDeMasYDeMenos();
testAuditarIgnoraDownPayment();
testLineasDeEnvio();
testAuditarSinOdoo();
testAuditarCancelarOrden();
testOrdenesBorradasEnOdoo();
testSeguirArmandoSobreviveAlSync();
testReabrirArmado();
testNota191Unitarios();
testEtiquetaPendientes()
    .then(testSyncCancelaOrdenBorrada)
    .then(testSyncEnviadasSinTopeDeFecha)
    .then(testSaldarTrasSeguirArmando)
    .then(testTerminarSinNadaCancelaReabierto)
    .then(() => console.log('ok pedidoEnvio.test.js'))
    .catch((err) => { console.error(err); process.exit(1); });
