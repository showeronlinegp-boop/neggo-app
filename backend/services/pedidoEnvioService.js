// Armado y control de pedidos (2-step adentro de Neggo App).
// Al empezar a armar: confirma la sale.order en Odoo (si no está sale/done)
// y ata el envío 1 (primer picking de la orden: Recolectar en pick_ship,
// outgoing en ship_only). Lo deja ABIERTO. No crea pickings extra.
// Al terminar el armado: escribe stock.move.quantity = qty_armada, picked,
// y valida el envío 1. Si falta mercadería Odoo abre backorder (ask).
// Armado → control en la app. Al saldar: si el envío 1 ya está done, no
// reescribe líneas; si no, la sale.order queda con lo controlado y un
// pedido draft con pendientes. Archivar/reponer reusa reposicionService.

const fs = require('fs');
const path = require('path');
const pool = require('../config/database');
const precompraArmado = require('./precompraArmadoService');
const odooService = require('./odooService');

const SCHEMA_032 = fs.readFileSync(
    path.join(__dirname, '..', 'sql', 'migrations', '032_pedido_envios.sql'), 'utf8'
);
const SCHEMA_034 = fs.readFileSync(
    path.join(__dirname, '..', 'sql', 'migrations', '034_pedido_envios_odoo_state.sql'), 'utf8'
);
const SCHEMA_035 = fs.readFileSync(
    path.join(__dirname, '..', 'sql', 'migrations', '035_pedido_envios_picking.sql'), 'utf8'
);
const SCHEMA_036 = fs.readFileSync(
    path.join(__dirname, '..', 'sql', 'migrations', '036_pedido_envios_picking_state.sql'), 'utf8'
);
const SCHEMA_037 = fs.readFileSync(
    path.join(__dirname, '..', 'sql', 'migrations', '037_pedido_envios_cotizacion.sql'), 'utf8'
);
const SCHEMA_038 = fs.readFileSync(
    path.join(__dirname, '..', 'sql', 'migrations', '038_pedido_envios_pago.sql'), 'utf8'
);
const SCHEMA_039 = fs.readFileSync(
    path.join(__dirname, '..', 'sql', 'migrations', '039_pedido_envios_factura_pos.sql'), 'utf8'
);
const SCHEMA_040 = fs.readFileSync(
    path.join(__dirname, '..', 'sql', 'migrations', '040_pedido_envios_picking_done.sql'), 'utf8'
);
const SCHEMA_041 = fs.readFileSync(
    path.join(__dirname, '..', 'sql', 'migrations', '041_pedido_envios_estado_desde_odoo.sql'), 'utf8'
);

const ESTADOS = ['pendiente', 'armando', 'armado', 'controlando', 'saldado'];
const COMPANIES = new Set(['neggo', 'preventas']);
// facturados (nota 277): los que ya salieron por factura o POS, sólo para consultar su armado
const SOLAPAS = new Set(['pedidos', 'esperando_pago', 'pendientes', 'facturados']);
// Pedido de pendientes vivo en Odoo (cotización todavía sin confirmar ni cancelar)
const PENDIENTES_VIVOS = ['draft', 'sent'];
const MOTIVOS = new Set(['archivado', 'reponer', 'faltante']);

const SELECT_ENVIO = `
    SELECT e.*,
           ua.display_name AS assembled_by_name,
           uc.display_name AS checked_by_name,
           us.display_name AS saldado_by_name,
           uq.display_name AS cotizacion_enviada_by_name,
           up.display_name AS pago_recibido_by_name
      FROM pedido_envios e
      LEFT JOIN users ua ON ua.id = e.assembled_by
      LEFT JOIN users uc ON uc.id = e.checked_by
      LEFT JOIN users us ON us.id = e.saldado_by
      LEFT JOIN users uq ON uq.id = e.cotizacion_enviada_by
      LEFT JOIN users up ON up.id = e.pago_recibido_by
`;

function httpError(message, statusCode) {
    const err = new Error(message);
    err.statusCode = statusCode;
    return err;
}

function companyKeyOf(value) {
    const k = String(value || 'neggo').toLowerCase();
    if (!COMPANIES.has(k)) throw httpError('Empresa inválida: usá neggo o preventas', 400);
    return k;
}

function num(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
}

function clampQty(value, max) {
    const tope = Math.max(0, num(max));
    const v = Math.round(num(value));
    if (v < 0) return 0;
    if (v > tope) return tope;
    return v;
}

// Cantidad cargada, sin tope: se pueden sumar unidades extra a lo pedido
function qtyEntera(value) {
    const v = Math.round(num(value));
    return v < 0 ? 0 : v;
}

function tabDeEstado(estado) {
    if (estado === 'pendiente' || estado === 'armando') return 'armar';
    if (estado === 'armado' || estado === 'controlando') return 'controlar';
    return 'hechos';
}

function normalizarCode(s) {
    const raw = String(s || '').trim();
    if (!raw) return '';
    const sinCeros = raw.replace(/^0+/, '');
    return sinCeros || raw;
}

function itemsPorCodigo(items, code) {
    const raw = String(code || '').trim();
    if (!raw) return [];
    const n = normalizarCode(raw);
    return (items || []).filter((it) => {
        const codes = [it.barcode, it.internal_ref]
            .filter(Boolean)
            .map((c) => String(c).trim());
        return codes.includes(raw) || codes.map(normalizarCode).includes(n);
    });
}

function itemPorCodigo(items, code) {
    return itemsPorCodigo(items, code)[0] || null;
}

// Si el pedido repite el producto en varias líneas, el escaneo va a la primera que todavía
// tiene lugar en la fase; si están todas completas, a la última que se puede cargar (nota 297).
function itemParaEscaneo(items, code, campo, topeDe) {
    const candidatos = itemsPorCodigo(items, code);
    if (!candidatos.length) return null;
    const conLugar = candidatos.find((it) => num(it[campo]) < topeDe(it));
    if (conLugar) return conLugar;
    const cargables = candidatos.filter((it) => topeDe(it) > 0);
    return cargables.length ? cargables[cargables.length - 1] : candidatos[0];
}

function qtyCampoDeFase(estado) {
    if (estado === 'controlando') return 'qty_controlada';
    return 'qty_armada';
}

// Cuánto se espera en la fase (completo). Con el envío 1 validado, en el control
// sólo se cuenta lo armado (con las extra que se sumaron al armar, nota 294): lo demás quedó
// en el backorder del envío 1 (pendiente de armar). Sin validar, lo pedido o lo armado si es más.
// Se puede cargar de más: las extra salen en el envío y al cerrar la orden se iguala a lo entregado.
function topeDeFase(item, estado, validado) {
    const pedida = num(item.qty_pedida);
    if (estado === 'controlando' && validado) {
        return Math.max(0, num(item.qty_armada));
    }
    if (estado === 'controlando') {
        return Math.max(pedida, num(item.qty_armada));
    }
    return pedida;
}

// ¿Hay un envío 1 validado? El envío atado puede ser el que abrió «Seguir armando»
// (abierto), con el primero ya validado: eso lo dice el conteo de envíos hechos (nota 191).
function envio1Validado(envio) {
    return !!envio && (envio.odoo_picking_state === 'done' || num(envio.odoo_picking_done_count) >= 1);
}

function previewSaldar(items) {
    const queda = [];
    const pendientes = [];
    const iguales = [];
    for (const it of items || []) {
        const pedida = num(it.qty_pedida);
        const controlada = qtyEntera(it.qty_controlada);
        const resto = Math.max(0, Math.round((pedida - controlada) * 100) / 100);
        if (controlada === pedida) {
            iguales.push({
                id: it.id,
                odoo_line_id: it.odoo_line_id,
                odoo_product_id: it.odoo_product_id,
                product_name: it.product_name,
                qty_pedida: pedida,
                qty_nueva: controlada,
            });
        } else {
            queda.push({
                id: it.id,
                odoo_line_id: it.odoo_line_id,
                odoo_product_id: it.odoo_product_id,
                product_name: it.product_name,
                qty_pedida: pedida,
                qty_nueva: controlada,
            });
        }
        if (resto > 0) {
            pendientes.push({
                id: it.id,
                odoo_line_id: it.odoo_line_id,
                odoo_product_id: it.odoo_product_id,
                product_name: it.product_name,
                price_unit: num(it.price_unit),
                qty_pedida: pedida,
                qty_controlada: controlada,
                qty_pendiente: resto,
            });
        }
    }
    return {
        queda,
        pendientes,
        iguales,
        cancela_original: iguales.length === 0 && queda.every((l) => l.qty_nueva <= 0),
    };
}

const SALDAR_LOCK = 832019;

function qtyCasiIgual(a, b) {
    return Math.abs(num(a) - num(b)) < 0.0001;
}

function esLineaDownPayment(line) {
    return /down payment/i.test(String(line?.product_name || line?.name || ''));
}

// Envío o retiro (Standard delivery, Pick up in store): es un servicio sin stock, no se arma
// ni pasa a pendientes. También por nombre: las copias en pedidos de pendientes pierden is_delivery.
function esLineaEnvio(line) {
    if (line?.is_delivery) return true;
    return /standard delivery|pick up in store/i.test(String(line?.product_name || line?.name || ''));
}

function refPendientes(orderName) {
    return `Pendientes de ${orderName || ''}`.trim();
}

function ordenFacturada(odoo) {
    if (!odoo) return false;
    if (odoo.invoice_status === 'invoiced') return true;
    return (odoo.lines || []).some((l) => num(l.qty_invoiced) > 0);
}

// Factura en Odoo o comprobante al POS: se resolvió allá, desaparece de Armado y control.
function ordenCobradaAparte(odoo) {
    if (!odoo) return false;
    return ordenFacturada(odoo) || num(odoo.invoice_count) > 0 || num(odoo.pos_order_count) > 0;
}

function sqlFueraPorFacturaOPos() {
    return `(COALESCE(e.invoice_status, '') = 'invoiced'
        OR COALESCE(e.odoo_invoice_count, 0) > 0
        OR COALESCE(e.odoo_pos_count, 0) > 0)`;
}

// La base son los envíos de Odoo: 2 o más validados = ya se resolvió allá,
// salvo que Odoo haya abierto un Recolectar nuevo (agregaron productos).
function ordenEnviosYaHechos(odoo) {
    if (num(odoo?.done_picking_count) < 2) return false;
    return !(odoo.pickings && clasificarEnvios(odoo.pickings).para_armar);
}

// Envío 1 = Recolectar (internal), envío 2 = Entrega (outgoing). En depósito de
// 1 paso la entrega es el envío 1. Cancelados no cuentan.
// Un envío 1 abierto = hay algo para armar (también si en Odoo agregaron productos
// después de armar: Odoo abre un Recolectar nuevo).
function clasificarEnvios(pickings) {
    const vivos = (pickings || []).filter((p) => p && p.state && p.state !== 'cancel');
    const rec = vivos.filter((p) => p.picking_type_code === 'internal');
    const out = vivos.filter((p) => p.picking_type_code === 'outgoing');
    const abierto = (rows) => rows.some((p) => p.state !== 'done');
    const hecho = (rows) => rows.some((p) => p.state === 'done');
    const env1 = rec.length ? rec : out;
    return {
        para_armar: abierto(env1),
        reabierto: abierto(env1) && hecho(env1),
        envio1_done: hecho(env1) && !abierto(env1),
        // Algún envío 1 validado, aunque haya otro abierto («Seguir armando»)
        envio1_hecho: hecho(env1),
        envio2_done: rec.length > 0 && out.length > 0 && !abierto(out),
    };
}

// El listado es el reflejo de los envíos de Odoo. No se inventan envíos acá.
//    sin envíos o envío 1 abierto                → pendiente   Para armar
//    envío 1 abierto y otro ya hecho             → rearmar     Para armar (agregaron productos)
//    envío 1 cerrado, envío 2 no                 → armado      Para controlar
//    envío 1 y 2 cerrados                        → saldado     Controlado
// Factura o POS no es una etapa: desaparece del listado.
function etapaDesdeOdoo(odoo) {
    if (!odoo) return 'pendiente';
    if (odoo.pickings) {
        const c = clasificarEnvios(odoo.pickings);
        if (c.reabierto) return 'rearmar';
        if (c.para_armar) return 'pendiente';
        if (c.envio2_done) return 'saldado';
        if (c.envio1_done) return 'armado';
        return 'pendiente';
    }
    const done = num(odoo.done_picking_count);
    if (done >= 2) return 'saldado';
    if (done >= 1) return 'armado';
    return 'pendiente';
}

// Odoo empuja para adelante. Sólo vuelve a «Para armar» si Odoo abrió un envío nuevo.
function estadoSegunOdoo(local, etapa) {
    const loc = String(local || 'pendiente');
    if (loc === 'cancelado') return 'cancelado';
    const rank = { pendiente: 0, armando: 1, armado: 2, controlando: 3, saldado: 4 };
    if (etapa === 'rearmar') return (rank[loc] || 0) >= 2 ? 'pendiente' : loc;
    if (etapa === 'saldado') return 'saldado';
    if (etapa === 'armado') return (rank[loc] || 0) >= 2 ? loc : 'armado';
    if (loc === 'armando') return 'armando';
    return loc || 'pendiente';
}

// Cantidad hecha en Odoo (stock.move.quantity) → ítems locales, por línea y si no por producto.
// Una línea con moves propios (aunque estén cancelados) se lee sólo por línea: si el pedido
// repite el producto, la otra línea no se lleva lo de ésta (nota 297: el cable de 1 que no
// se armó figuraba con los 2 armados de la otra línea y el control se cargó ahí).
function qtyDesdeMoves(items, moves) {
    const todos = (moves || []).filter(Boolean);
    const lineasDeItems = new Set((items || []).map((it) => it.odoo_line_id).filter(Boolean));
    const lineasConMove = new Set(todos.map((m) => m.sale_line_id).filter(Boolean));
    const porLinea = new Map();
    const porProd = new Map();
    for (const m of todos.filter((x) => x.state !== 'cancel')) {
        const q = num(m.quantity);
        if (m.sale_line_id) porLinea.set(m.sale_line_id, (porLinea.get(m.sale_line_id) || 0) + q);
        // Por producto sólo lo que no es de otra línea del pedido
        if (m.product_id && !(m.sale_line_id && lineasDeItems.has(m.sale_line_id))) {
            porProd.set(m.product_id, (porProd.get(m.product_id) || 0) + q);
        }
    }
    return (items || []).map((it) => {
        let q = 0;
        if (it.odoo_line_id && lineasConMove.has(it.odoo_line_id)) q = porLinea.get(it.odoo_line_id) || 0;
        else if (it.odoo_product_id && porProd.has(it.odoo_product_id)) q = porProd.get(it.odoo_product_id);
        return { id: it.id, qty: qtyEntera(q) };
    });
}

function movesDePickings(pickings, code) {
    return (pickings || [])
        .filter((p) => p && p.state === 'done' && (!code || p.picking_type_code === code))
        .flatMap((p) => p.moves || []);
}

// Qué fuente de Odoo manda en cada estado. Mientras se arma o se controla,
// lo escaneado vive en la app y se escribe en Odoo al terminar la etapa.
function fuentesDeQty(estado, pickings) {
    const recMoves = movesDePickings(pickings, 'internal');
    const outMoves = movesDePickings(pickings, 'outgoing');
    const dosPasos = (pickings || []).some((p) => p && p.picking_type_code === 'internal');
    const yaArmado = estado === 'armado' || estado === 'controlando' || estado === 'saldado';
    return {
        arm: yaArmado ? (dosPasos ? recMoves : outMoves) : [],
        ctrl: estado === 'saldado' && dosPasos ? outMoves : [],
    };
}

// Lo que ya salió en envíos validados, por ítem: armado (envío 1) y controlado
// (entrega, sólo en 2 pasos). Al rearmar es el piso: se arma sólo lo que falta.
function yaHechoPorItem(items, pickings) {
    const dosPasos = (pickings || []).some((p) => p && p.picking_type_code === 'internal');
    const arm = qtyDesdeMoves(items, movesDePickings(pickings, dosPasos ? 'internal' : 'outgoing'));
    const ctrl = dosPasos ? qtyDesdeMoves(items, movesDePickings(pickings, 'outgoing')) : [];
    const ctrlPorId = new Map(ctrl.map((q) => [q.id, q.qty]));
    return new Map(arm.map((q) => [q.id, { arm: q.qty, ctrl: ctrlPorId.get(q.id) || 0 }]));
}

// Ítems con la cantidad de la fase menos lo que ya salió: lo que hay que escribir en el envío abierto.
function itemsSinLoHecho(items, hecho, campo) {
    const clave = campo === 'qty_controlada' ? 'ctrl' : 'arm';
    return (items || []).map((it) => ({
        ...it,
        [campo]: Math.max(0, qtyEntera(it[campo]) - num(hecho.get(it.id)?.[clave])),
    }));
}

// «Seguir armando» con el envío 1 ya validado por la app: el estado queda en armando aunque
// Odoo lo vea armado. Si lo validaron directo en Odoo, acá sigue abierto y Odoo empuja a armado.
function seguirArmandoEnApp(localEstado, pickingStateLocal, etapa) {
    return localEstado === 'armando' && pickingStateLocal === 'done' && etapa === 'armado';
}

// Lo armado después de validar el envío 1 vive sólo en la app: Odoo no lo baja, sólo lo sube.
function conservarArmadoDeApp(items, qtys) {
    const actual = new Map((items || []).map((it) => [it.id, qtyEntera(it.qty_armada)]));
    return (qtys || []).map((q) => ({ id: q.id, qty: Math.max(q.qty, actual.get(q.id) || 0) }));
}

async function aplicarQtysDesdeEnvios(db, envioId, estado, odoo) {
    if (!envioId || !odoo) return;
    const { arm, ctrl } = fuentesDeQty(estado, odoo.pickings || []);
    if (!arm.length && !ctrl.length) return;

    const { rows: items } = await db.query(
        `SELECT i.id, i.odoo_line_id, i.odoo_product_id, i.qty_pedida, i.qty_armada, e.odoo_picking_state
           FROM pedido_envio_items i
           JOIN pedido_envios e ON e.id = i.envio_id
          WHERE i.envio_id = $1`,
        [envioId]
    );
    if (!items.length) return;

    // Un UPDATE por campo, sólo donde cambió
    for (const [campo, moves] of [['qty_armada', arm], ['qty_controlada', ctrl]]) {
        if (!moves.length) continue;
        const desdeOdoo = qtyDesdeMoves(items, moves);
        const qtys = campo === 'qty_armada' && items[0].odoo_picking_state === 'done'
            ? conservarArmadoDeApp(items, desdeOdoo)
            : desdeOdoo;
        await db.query(
            `UPDATE pedido_envio_items i
                SET ${campo} = v.qty
               FROM unnest($1::int[], $2::numeric[]) AS v(id, qty)
              WHERE i.id = v.id AND i.${campo} IS DISTINCT FROM v.qty`,
            [qtys.map((q) => q.id), qtys.map((q) => q.qty)]
        );
    }
}

async function persistirEstadoDesdeOdoo(db, envioId, localEstado, odoo) {
    const etapa = etapaDesdeOdoo(odoo);
    if (envioId && localEstado === 'armando' && etapa === 'armado') {
        const { rows: [local] } = await db.query(
            'SELECT odoo_picking_state FROM pedido_envios WHERE id = $1',
            [envioId]
        );
        if (seguirArmandoEnApp(localEstado, local?.odoo_picking_state, etapa)) return localEstado;
    }
    const nuevo = estadoSegunOdoo(localEstado, etapa);
    if (!envioId || nuevo === localEstado) return nuevo;
    if (nuevo === 'pendiente') {
        // Odoo abrió un envío nuevo (agregaron productos): lo que ya salió queda hecho
        // y se arma sólo lo nuevo y lo que quedó incompleto
        await db.query(
            `UPDATE pedido_envios
                SET estado = 'pendiente',
                    odoo_picking_id = NULL,
                    odoo_picking_name = NULL,
                    odoo_picking_state = NULL,
                    odoo_picking_backorder_id = NULL,
                    odoo_picking_backorder_name = NULL,
                    saldado_at = NULL,
                    updated_at = NOW()
              WHERE id = $1 AND estado <> 'cancelado'`,
            [envioId]
        );
        const { rows: items } = await db.query(
            `SELECT id, odoo_line_id, odoo_product_id, qty_pedida
               FROM pedido_envio_items WHERE envio_id = $1`,
            [envioId]
        );
        const hecho = yaHechoPorItem(items, odoo?.pickings || []);
        await db.query(
            `UPDATE pedido_envio_items i
                SET qty_armada = v.arm, qty_controlada = v.ctrl
               FROM unnest($1::int[], $2::numeric[], $3::numeric[]) AS v(id, arm, ctrl)
              WHERE i.id = v.id`,
            [
                items.map((it) => it.id),
                items.map((it) => hecho.get(it.id)?.arm || 0),
                items.map((it) => hecho.get(it.id)?.ctrl || 0),
            ]
        );
        return nuevo;
    }
    if (nuevo === 'saldado') {
        await db.query(
            `UPDATE pedido_envios
                SET estado = 'saldado',
                    saldado_at = COALESCE(saldado_at, NOW()),
                    updated_at = NOW()
              WHERE id = $1 AND estado <> 'cancelado'`,
            [envioId]
        );
    } else {
        await db.query(
            `UPDATE pedido_envios
                SET estado = $2, updated_at = NOW()
              WHERE id = $1 AND estado <> 'cancelado'`,
            [envioId, nuevo]
        );
    }
    return nuevo;
}

// Para armar: cotización enviada u orden de venta confirmada, sin factura ni POS ni
// 2 envíos hechos en Odoo. El pedido de pendientes en borrador espera en la solapa
// Pendientes; entra cuando se envía.
function esCotizacionParaArmar(odoo) {
    return !!odoo && (odoo.state === 'sent' || odoo.state === 'sale')
        && !ordenCobradaAparte(odoo) && !ordenEnviosYaHechos(odoo);
}

// Al cerrar el control: la orden queda con lo que salió (pedida = entregada) y
// lo que no salió va al pedido de pendientes. Sale de Odoo, no de la app. Sin I/O.
function planIgualar(odoo) {
    const writes = [];
    const pendientes = [];
    for (const l of lineasProductoOdoo(odoo)) {
        const pedida = num(l.quantity);
        const entregada = Math.max(0, num(l.qty_delivered));
        if (entregada > pedida + 0.0001) {
            // Salieron unidades extra: la orden sube a lo entregado
            writes.push({ odoo_line_id: l.id, qty: entregada, product_name: l.product_name, sube: true });
            continue;
        }
        if (entregada + 0.0001 >= pedida) continue;
        writes.push({ odoo_line_id: l.id, qty: entregada, product_name: l.product_name });
        pendientes.push({
            odoo_line_id: l.id,
            odoo_product_id: l.product_id,
            product_name: l.product_name,
            price_unit: num(l.unit_price),
            qty_pedida: pedida,
            qty_pendiente: Math.round((pedida - entregada) * 100) / 100,
        });
    }
    return { writes, pendientes };
}

function odooNecesitaConfirmar(state) {
    const s = String(state || '');
    return s === 'draft' || s === 'sent';
}

function odooYaConfirmada(state) {
    const s = String(state || '');
    return s === 'sale' || s === 'done';
}

function armandoRequiereConfirmado(envio) {
    if (!envio || envio.estado !== 'armando') return { ok: true };
    if (odooYaConfirmada(envio.odoo_state)) return { ok: true };
    const nombre = envio.odoo_order_name || 'este pedido';
    return {
        ok: false,
        error: `${nombre} tiene que estar confirmado en Odoo para armarlo`,
        statusCode: 409,
    };
}

function exigirArmandoConfirmado(envio) {
    const r = armandoRequiereConfirmado(envio);
    if (!r.ok) throw httpError(r.error, r.statusCode);
}

function primerPickingSalida(pickings) {
    const vivos = (pickings || [])
        .filter((p) => p && Number.isInteger(Number(p.id)))
        .filter((p) => p.state !== 'cancel')
        .filter((p) => {
            const code = p.picking_type_code;
            return !code || code === 'outgoing' || code === 'internal';
        })
        .slice()
        .sort((a, b) => Number(a.id) - Number(b.id));
    if (!vivos.length) return null;
    const first = vivos[0];
    return {
        id: Number(first.id),
        name: first.name || null,
        state: first.state || null,
        picking_type_code: first.picking_type_code || null,
    };
}

function esWizardBackorder(result) {
    return !!(result && typeof result === 'object' && result.type === 'ir.actions.act_window'
        && result.res_model === 'stock.backorder.confirmation');
}

function hayFaltanteEnMoves(writes) {
    return (writes || []).some((w) => num(w.quantity) + 0.0001 < num(w.demand));
}

// qty_armada (o qty_controlada) → stock.move.quantity, matcheando sale_line_id y si no product_id.
function planQtyMovesArmado(moves, items, campo = 'qty_armada') {
    const restantesLinea = new Map();
    const restantesProd = new Map();
    for (const it of items || []) {
        const qty = qtyEntera(it[campo]);
        if (it.odoo_line_id) {
            restantesLinea.set(it.odoo_line_id, (restantesLinea.get(it.odoo_line_id) || 0) + qty);
        }
        if (it.odoo_product_id) {
            restantesProd.set(it.odoo_product_id, (restantesProd.get(it.odoo_product_id) || 0) + qty);
        }
    }

    const writes = [];
    const ultimoPorLinea = new Map();
    const ultimoPorProd = new Map();
    for (const mv of (moves || []).filter((m) => m && m.state !== 'cancel')) {
        const demand = Math.max(0, num(mv.product_uom_qty));
        let take = 0;
        let porLinea = false;
        if (mv.sale_line_id && restantesLinea.has(mv.sale_line_id)) {
            const hay = restantesLinea.get(mv.sale_line_id);
            take = Math.min(demand, hay);
            restantesLinea.set(mv.sale_line_id, hay - take);
            if (mv.product_id && restantesProd.has(mv.product_id)) {
                restantesProd.set(mv.product_id, Math.max(0, restantesProd.get(mv.product_id) - take));
            }
            porLinea = true;
        } else if (mv.product_id && restantesProd.has(mv.product_id)) {
            const hay = restantesProd.get(mv.product_id);
            take = Math.min(demand, hay);
            restantesProd.set(mv.product_id, hay - take);
        }
        const w = {
            id: mv.id,
            quantity: take,
            demand,
            sale_line_id: mv.sale_line_id || null,
            product_id: mv.product_id || null,
        };
        writes.push(w);
        if (porLinea) ultimoPorLinea.set(mv.sale_line_id, w);
        // Último move del producto, sea o no de su línea: lo cargado en otra línea del mismo
        // producto que no tiene move acá sale igual y no se pierde (nota 297)
        if (mv.product_id && restantesProd.has(mv.product_id)) ultimoPorProd.set(mv.product_id, w);
    }
    // Unidades extra (más que lo pedido): van al último move de su línea o de su producto
    for (const [lineId, resto] of restantesLinea) {
        const w = ultimoPorLinea.get(lineId);
        if (!w || resto <= 0) continue;
        w.quantity += resto;
        if (w.product_id && restantesProd.has(w.product_id)) {
            restantesProd.set(w.product_id, Math.max(0, restantesProd.get(w.product_id) - resto));
        }
    }
    for (const [prodId, resto] of restantesProd) {
        const w = ultimoPorProd.get(prodId);
        if (w && resto > 0) w.quantity += resto;
    }
    // Lo cargado que no tiene línea en el envío (lo incompleto de un envío anterior)
    const enEnvio = (moves || []).filter((m) => m && m.state !== 'cancel');
    const sobrantes = (items || [])
        .filter((it) => it.odoo_line_id && it.odoo_product_id)
        .filter((it) => !enEnvio.some((m) => m.sale_line_id === it.odoo_line_id || m.product_id === it.odoo_product_id))
        .map((it) => ({
            sale_line_id: it.odoo_line_id,
            product_id: it.odoo_product_id,
            product_name: it.product_name,
            qty: qtyEntera(it[campo]),
        }))
        .filter((s) => s.qty > 0);
    return {
        writes,
        sobrantes,
        hayFaltante: hayFaltanteEnMoves(writes),
        hayAlgo: writes.some((w) => num(w.quantity) > 0) || sobrantes.length > 0,
    };
}

function auditarTerminarArmado({ envio, picking }) {
    if (!envio) return { ok: false, error: 'Pedido no encontrado', statusCode: 404 };
    if (envio.estado !== 'armando') {
        return { ok: false, error: 'Sólo se valida el envío 1 al terminar el armado', statusCode: 409 };
    }
    if (!picking?.id && !envio.odoo_picking_id) {
        return {
            ok: false,
            error: 'Este pedido todavía no tiene envío 1 en Odoo. Confirmalo y volvé a terminar el armado.',
            statusCode: 409,
        };
    }
    if ((picking?.state || envio.odoo_picking_state) === 'cancel') {
        return {
            ok: false,
            error: `El envío 1 ${picking?.name || envio.odoo_picking_name || ''} está cancelado en Odoo`.trim(),
            statusCode: 409,
        };
    }
    return { ok: true, alreadyDone: (picking?.state || envio.odoo_picking_state) === 'done' };
}

function auditarEmpezarArmar(odoo) {
    if (!odoo) return { ok: false, error: 'No encontré la orden en Odoo', statusCode: 404 };
    if (odoo.state === 'cancel') {
        return {
            ok: false,
            error: `La orden ${odoo.name || ''} en Odoo está cancelada, no se puede armar`.replace(/\s+/g, ' ').trim(),
            statusCode: 409,
        };
    }
    if (ordenCobradaAparte(odoo)) {
        return {
            ok: false,
            error: `${odoo.name || 'Este pedido'} ya tiene factura o comprobante en el POS, no se arma acá`,
            statusCode: 409,
        };
    }
    if (ordenEnviosYaHechos(odoo)) {
        return {
            ok: false,
            error: `${odoo.name || 'Este pedido'} ya tiene ${odoo.done_picking_count} envíos hechos en Odoo, no se arma acá`,
            statusCode: 409,
        };
    }
    if (odooNecesitaConfirmar(odoo.state) || odooYaConfirmada(odoo.state)) {
        return { ok: true, needsConfirm: odooNecesitaConfirmar(odoo.state) };
    }
    return {
        ok: false,
        error: `La orden ${odoo.name || ''} en Odoo está en estado ${odoo.state}, no se puede armar`,
        statusCode: 409,
    };
}

// Eliminar una orden que no se va a hacer = cancelar la sale.order en Odoo.
// Sólo mientras está para armar, sin facturar y con el envío 1 sin validar.
function auditarCancelarEstado(envio) {
    if (!envio) return { ok: false, error: 'Pedido no encontrado', statusCode: 404 };
    if (envio.estado === 'pendiente' || envio.estado === 'armando') return { ok: true };
    return {
        ok: false,
        error: `${envio.odoo_order_name || 'El pedido'} ya está ${envio.estado}, sólo se eliminan pedidos para armar`,
        statusCode: 409,
    };
}

function auditarCancelarOrden({ envio, odoo }) {
    const porEstado = auditarCancelarEstado(envio);
    if (!porEstado.ok) return porEstado;
    if (!odoo) return { ok: false, error: 'No encontré la orden en Odoo', statusCode: 404 };
    const nombre = odoo.name || envio.odoo_order_name || '';
    if (odoo.state === 'cancel') return { ok: true, alreadyCancelled: true };
    if (odoo.invoice_status === 'invoiced') {
        return { ok: false, error: `${nombre} ya está facturada en Odoo, no se puede eliminar`, statusCode: 409 };
    }
    if (odoo.state === 'done') {
        return { ok: false, error: `${nombre} está bloqueada en Odoo, no se puede eliminar`, statusCode: 409 };
    }
    if (envio.odoo_picking_state === 'done') {
        return {
            ok: false,
            error: `El envío ${envio.odoo_picking_name || ''} de ${nombre} ya está validado en Odoo, no se puede eliminar`
                .replace(/\s+/g, ' '),
            statusCode: 409,
        };
    }
    return { ok: true, alreadyCancelled: false };
}

function errorDesdeOdoo(err, fallback) {
    if (err?.statusCode) return err;
    const msg = String(err?.message || '');
    const red = /ECONNREFUSED|ETIMEDOUT|ENOTFOUND|fetch failed|network|socket|HTTP \d|después de \d+ intentos/i.test(msg)
        || msg.startsWith('HTTP');
    if (red || !msg) {
        return httpError('No pude hablar con Odoo. Probá de nuevo en un rato.', 503);
    }
    return httpError(`${fallback}: ${msg}`, 502);
}

async function leerHeaderOdoo(envio) {
    try {
        return await odooService.getSaleOrderHeader(envio.odoo_sale_order_id, envio.company_key);
    } catch (err) {
        throw errorDesdeOdoo(err, 'No pude hablar con Odoo para confirmar el pedido');
    }
}

async function buscarEnvio1(envio) {
    try {
        const raw = await odooService.getFirstOutgoingPicking(
            envio.odoo_sale_order_id,
            envio.company_key,
            envio.odoo_order_name
        );
        return primerPickingSalida(raw ? [raw] : []) || (raw?.id ? {
            id: Number(raw.id),
            name: raw.name || null,
            state: raw.state || null,
            picking_type_code: raw.picking_type_code || null,
        } : null);
    } catch (err) {
        throw errorDesdeOdoo(err, 'No pude leer el envío 1 en Odoo');
    }
}

function esperar(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function confirmarEnOdooParaArmar(envio) {
    let header = await leerHeaderOdoo(envio);
    const audit = auditarEmpezarArmar(header);
    if (!audit.ok) throw httpError(audit.error, audit.statusCode || 409);

    if (audit.needsConfirm) {
        try {
            await odooService.confirmSaleOrder(envio.odoo_sale_order_id, envio.company_key);
        } catch (err) {
            throw errorDesdeOdoo(err, `Odoo no pudo confirmar ${envio.odoo_order_name || 'el pedido'}`);
        }
        header = await leerHeaderOdoo(envio);
    }
    if (!odooYaConfirmada(header?.state)) {
        throw httpError(
            `Odoo no confirmó ${envio.odoo_order_name || 'el pedido'} (sigue en ${header?.state || 'sin estado'}). No se puede armar.`,
            409
        );
    }
    if (envio.id) {
        await persistirOdooPicking(envio.id, {
            odoo_state: header.state,
            invoice_status: header.invoice_status || null,
        });
    }
    return header;
}

async function asegurarConfirmacionYPicking(envio) {
    if (!envio.odoo_sale_order_id) {
        throw httpError('Este pedido no tiene orden de Odoo', 400);
    }

    const header = await confirmarEnOdooParaArmar(envio);
    const odooState = header.state;
    const invoiceStatus = header.invoice_status || envio.invoice_status || null;

    if (envio.odoo_picking_id) {
        return {
            picking: {
                id: envio.odoo_picking_id,
                name: envio.odoo_picking_name || null,
                state: envio.odoo_picking_state || null,
            },
            odoo_state: odooState,
            invoice_status: invoiceStatus,
        };
    }

    let picking = await buscarEnvio1(envio);
    if (!picking?.id) {
        await esperar(500);
        picking = await buscarEnvio1(envio);
    }
    if (!picking?.id) {
        throw httpError(
            `Odoo no creó el envío 1 de ${envio.odoo_order_name || 'este pedido'}. Revisá el pedido ahí y volvé a intentar.`,
            409
        );
    }

    return {
        picking,
        odoo_state: odooState,
        invoice_status: invoiceStatus,
    };
}

async function persistirOdooPicking(envioId, patch) {
    if (!patch) return;
    const sets = ['updated_at = NOW()'];
    const params = [envioId];
    if (patch.picking?.id) {
        params.push(patch.picking.id);
        sets.push(`odoo_picking_id = COALESCE(odoo_picking_id, $${params.length})`);
        params.push(patch.picking.name || null);
        sets.push(`odoo_picking_name = COALESCE(odoo_picking_name, $${params.length})`);
    }
    if (patch.picking?.state || patch.odoo_picking_state) {
        params.push(patch.picking?.state || patch.odoo_picking_state);
        sets.push(`odoo_picking_state = $${params.length}`);
    }
    if (patch.odoo_state) {
        params.push(patch.odoo_state);
        sets.push(`odoo_state = $${params.length}`);
    }
    if (patch.invoice_status != null) {
        params.push(patch.invoice_status);
        sets.push(`invoice_status = $${params.length}`);
    }
    if (patch.backorder?.id) {
        params.push(patch.backorder.id);
        sets.push(`odoo_picking_backorder_id = COALESCE(odoo_picking_backorder_id, $${params.length})`);
        params.push(patch.backorder.name || null);
        sets.push(`odoo_picking_backorder_name = COALESCE(odoo_picking_backorder_name, $${params.length})`);
    }
    if (sets.length === 1) return;
    await pool.query(`UPDATE pedido_envios SET ${sets.join(', ')} WHERE id = $1`, params);
}

async function loHechoEnOdoo(envio) {
    let header = null;
    try {
        header = await odooService.getSaleOrderHeader(envio.odoo_sale_order_id, envio.company_key);
    } catch (err) {
        throw errorDesdeOdoo(err, 'No pude leer los envíos hechos en Odoo');
    }
    return yaHechoPorItem(envio.items || [], header?.pickings || []);
}

// El último envío 1 ya validado de la orden, sin contar el abierto. Sin I/O.
function envio1HechoAnterior(pickings, abiertoId) {
    const vivos = (pickings || []).filter((p) => p && p.state !== 'cancel');
    const dosPasos = vivos.some((p) => p.picking_type_code === 'internal');
    const code = dosPasos ? 'internal' : 'outgoing';
    return vivos
        .filter((p) => p.picking_type_code === code && p.state === 'done' && Number(p.id) !== Number(abiertoId))
        .sort((a, b) => Number(a.id) - Number(b.id))
        .pop() || null;
}

async function envio1Anterior(envio, abiertoId) {
    let header = null;
    try {
        header = await odooService.getSaleOrderHeader(envio.odoo_sale_order_id, envio.company_key);
    } catch (err) {
        throw errorDesdeOdoo(err, 'No pude leer los envíos en Odoo');
    }
    return envio1HechoAnterior(header?.pickings, abiertoId);
}

async function validarEnvio1AlTerminar(envio) {
    let pickingRef = envio.odoo_picking_id
        ? { id: envio.odoo_picking_id, name: envio.odoo_picking_name || null, state: envio.odoo_picking_state || null }
        : null;
    let odooState = envio.odoo_state || null;
    let invoiceStatus = envio.invoice_status || null;

    if (!pickingRef?.id) {
        const linked = await asegurarConfirmacionYPicking(envio);
        pickingRef = linked.picking;
        odooState = linked.odoo_state;
        invoiceStatus = linked.invoice_status;
        await persistirOdooPicking(envio.id, linked);
    }

    let picking = null;
    try {
        picking = await odooService.getPicking(pickingRef.id, envio.company_key);
    } catch (err) {
        throw errorDesdeOdoo(err, 'No pude leer el envío 1 en Odoo');
    }

    const audit = auditarTerminarArmado({ envio, picking: picking || pickingRef });
    if (!audit.ok) throw httpError(audit.error, audit.statusCode || 409);

    if (audit.alreadyDone || picking?.state === 'done') {
        let backorder = null;
        try {
            backorder = await odooService.getPickingBackorder(pickingRef.id, envio.company_key);
        } catch {
            backorder = null;
        }
        return {
            picking: picking || pickingRef,
            backorder,
            odoo_state: odooState,
            invoice_status: invoiceStatus,
            alreadyDone: true,
        };
    }

    let moves = [];
    try {
        moves = await odooService.getPickingMoves(pickingRef.id, envio.company_key);
    } catch (err) {
        throw errorDesdeOdoo(err, 'No pude leer las líneas del envío 1');
    }

    // Si el pedido se rearma, en el envío abierto va sólo lo que falta de lo que ya salió
    const items = itemsSinLoHecho(envio.items, await loHechoEnOdoo(envio), 'qty_armada');
    let plan = planQtyMovesArmado(moves, items);
    if (!plan.hayAlgo) {
        // «Seguir armando» abrió este envío y no se armó nada más: se cancela y el pedido
        // vuelve al envío ya validado. Abierto, Odoo lo mostraría para rearmar y la entrega
        // no se encontraría al cerrar (nota 191).
        const anterior = await envio1Anterior(envio, pickingRef.id);
        if (anterior) {
            try {
                await odooService.cancelPicking(pickingRef.id, envio.company_key);
            } catch (err) {
                throw errorDesdeOdoo(err, `Odoo no pudo cancelar ${pickingRef.name || 'el envío abierto'}`);
            }
            console.log(`📦 Armado: ${envio.odoo_order_name} sin nada nuevo, cancelé ${pickingRef.name} y vuelve a ${anterior.name}`);
            return {
                picking: anterior,
                backorder: null,
                odoo_state: odooState,
                invoice_status: invoiceStatus,
                cancelado: pickingRef.name || String(pickingRef.id),
            };
        }
        return {
            picking: picking || pickingRef,
            backorder: null,
            odoo_state: odooState,
            invoice_status: invoiceStatus,
            skippedEmpty: true,
        };
    }

    try {
        if (plan.sobrantes.length) {
            // Lo incompleto de un envío anterior no tiene línea en el abierto: se la agrega
            await odooService.addPickingMoves(pickingRef.id, plan.sobrantes, envio.company_key);
            moves = await odooService.getPickingMoves(pickingRef.id, envio.company_key);
            plan = planQtyMovesArmado(moves, items);
        }
        await odooService.writePickingMoveQuantities(plan.writes, envio.company_key);
        // Sin backorder: lo que no se armó va al pedido de pendientes al cerrar el control
        const validated = await odooService.validateSalePicking(pickingRef.id, envio.company_key, {
            createBackorder: false,
        });
        return {
            picking: validated.picking || picking || pickingRef,
            backorder: validated.backorder || null,
            odoo_state: odooState,
            invoice_status: invoiceStatus,
            alreadyDone: !!validated.alreadyDone,
            hayFaltante: plan.hayFaltante,
        };
    } catch (err) {
        throw errorDesdeOdoo(err, `Odoo no pudo validar el envío 1 de ${envio.odoo_order_name || 'este pedido'}`);
    }
}

// La entrega abierta no tiene nada para escribir. Si lo suyo ya está controlado es porque
// salió en una entrega anterior: esta está de más y controlar otra vez no lo resuelve.
function mensajeNadaParaEntregar(items, moves, nombreSalida) {
    const vivos = (moves || []).filter((m) => m && m.state !== 'cancel');
    const yaControlado = (mv) => (items || []).some((it) => qtyEntera(it.qty_controlada) > 0
        && ((mv.sale_line_id && it.odoo_line_id === mv.sale_line_id)
            || (mv.product_id && it.odoo_product_id === mv.product_id)));
    if (vivos.length && vivos.every(yaControlado)) {
        return `Lo controlado ya salió en una entrega anterior de esta orden. ${nombreSalida || 'Esta entrega'} está de más: hay que cancelarla en Odoo.`;
    }
    return `No hay nada controlado para entregar en ${nombreSalida || 'la entrega de Odoo'}. Controlá los productos antes de cerrar.`;
}

function listaProductos(filas) {
    return filas.map((f) => `«${f.product_name || `producto ${f.product_id}`}» (${f.detalle})`).join(', ');
}

function mensajeControladoSinLugar(sobrantes, nombreSalida) {
    const filas = sobrantes.map((s) => ({ ...s, detalle: `${s.qty} controlado` }));
    return `No cerré nada: ${listaProductos(filas)} no tiene línea en ${nombreSalida || 'la entrega de Odoo'}. `
        + 'Si se cerrara así, la orden lo sacaría y se iría sin cobrar. Revisá la entrega en Odoo.';
}

// Productos que la app controló más de lo que Odoo da por entregado. Al igualar la orden a lo
// entregado, eso saldría de la orden y la mercadería se iría sin cobrar (nota 297). Sin I/O.
function controladoSinEntregar(items, odoo) {
    const controlado = new Map();
    for (const it of items || []) {
        if (!it.odoo_product_id) continue;
        const q = qtyEntera(it.qty_controlada);
        if (q <= 0) continue;
        const prev = controlado.get(it.odoo_product_id) || { product_name: it.product_name, qty: 0 };
        prev.qty += q;
        controlado.set(it.odoo_product_id, prev);
    }
    const entregado = new Map();
    for (const l of lineasProductoOdoo(odoo)) {
        if (!l.product_id) continue;
        entregado.set(l.product_id, (entregado.get(l.product_id) || 0) + Math.max(0, num(l.qty_delivered)));
    }
    const faltan = [];
    for (const [productId, c] of controlado) {
        const e = entregado.get(productId) || 0;
        if (c.qty > e + 0.0001) {
            faltan.push({ product_id: productId, product_name: c.product_name, controlada: c.qty, entregada: e });
        }
    }
    return faltan;
}

function mensajeControladoSinEntregar(faltan, orderName) {
    const filas = faltan.map((f) => ({ ...f, detalle: `controlado ${f.controlada}, entregado en Odoo ${f.entregada}` }));
    return `No toqué ${orderName || 'la orden'}: ${listaProductos(filas)}. `
        + 'Si la igualaba a lo entregado, eso salía de la orden y se iba sin cobrar. Revisá las entregas en Odoo.';
}

// Depósito 2 pasos: el envío 1 es el Recolectar (internal), validado al terminar
// el armado. Al cerrar el control se valida la entrega (outgoing) con lo
// controlado, sin backorder: lo que falta va al pedido de pendientes. En 1 paso no hace nada.
function entregasAbiertas(pickings) {
    return (pickings || []).filter((p) => p
        && p.picking_type_code === 'outgoing'
        && p.state !== 'done'
        && p.state !== 'cancel');
}

// Qué entrega se valida al cerrar el control, mirando los envíos de la orden y no el envío
// atado en la app: «Seguir armando» lo cambia por el Recolectar nuevo, que no tiene entrega
// (nota 191). Sin I/O.
//    1 paso (sin Recolectar)          → un_paso   (la entrega fue el envío 1)
//    una entrega abierta               → abierta
//    varias abiertas                   → varias    (no se cierra: lo de la otra iría a pendientes)
//    ninguna abierta y alguna hecha    → hecha     (reintento o la validaron en Odoo)
//    ninguna                           → ninguna   (no se cierra a ciegas)
function entregaParaCerrar(pickings) {
    const vivos = (pickings || []).filter((p) => p && p.state !== 'cancel');
    if (!vivos.some((p) => p.picking_type_code === 'internal')) return { tipo: 'un_paso' };
    const abiertas = entregasAbiertas(vivos);
    if (abiertas.length > 1) return { tipo: 'varias', abiertas };
    if (abiertas.length === 1) return { tipo: 'abierta', picking: abiertas[0] };
    const hecha = vivos.filter((p) => p.picking_type_code === 'outgoing' && p.state === 'done').pop();
    return hecha ? { tipo: 'hecha', picking: hecha } : { tipo: 'ninguna' };
}

async function validarSalidaAlSaldar(envio, header) {
    const cierre = entregaParaCerrar(header?.pickings);
    if (cierre.tipo === 'un_paso') return null;
    if (cierre.tipo === 'hecha') return { picking: cierre.picking, backorder: null, alreadyDone: true };
    if (cierre.tipo === 'varias') {
        throw httpError(
            `${envio.odoo_order_name || 'Esta orden'} tiene ${cierre.abiertas.length} entregas abiertas en Odoo (${cierre.abiertas.map((p) => p.name).join(', ')}). No cerré nada: hay que dejar una sola.`,
            409
        );
    }
    if (cierre.tipo === 'ninguna') {
        throw httpError(
            `No encontré la entrega de ${envio.odoo_order_name || 'esta orden'} en Odoo. No cerré nada: revisá los envíos ahí.`,
            409
        );
    }
    const salida = cierre.picking;

    let moves = [];
    try {
        moves = await odooService.getPickingMoves(salida.id, envio.company_key);
    } catch (err) {
        throw errorDesdeOdoo(err, `No pude leer las líneas de ${salida.name || 'la entrega'}`);
    }
    const items = itemsSinLoHecho(envio.items, await loHechoEnOdoo(envio), 'qty_controlada');
    const plan = planQtyMovesArmado(moves, items, 'qty_controlada');
    if (!plan.hayAlgo) {
        throw httpError(mensajeNadaParaEntregar(envio.items, moves, salida.name), 409);
    }
    if (plan.sobrantes.length) {
        // Lo controlado sin línea en la entrega no saldría y al igualar la orden lo sacaría:
        // mercadería que se va sin cobrar (nota 297). No se valida nada.
        throw httpError(mensajeControladoSinLugar(plan.sobrantes, salida.name), 409);
    }

    try {
        await odooService.writePickingMoveQuantities(plan.writes, envio.company_key);
        const validated = await odooService.validateSalePicking(salida.id, envio.company_key, {
            createBackorder: false,
        });
        return {
            picking: validated.picking || salida,
            backorder: validated.backorder || null,
            alreadyDone: !!validated.alreadyDone,
            hayFaltante: plan.hayFaltante,
        };
    } catch (err) {
        throw errorDesdeOdoo(err, `Odoo no pudo validar ${salida.name || 'la entrega'}`);
    }
}

function lineasProductoOdoo(odoo) {
    return (odoo?.lines || []).filter((l) => l.product_id && !esLineaDownPayment(l) && !esLineaEnvio(l));
}

function auditarFallo(error, statusCode = 409) {
    return { ok: false, error, statusCode, alreadyCancelled: false, writes: [] };
}

function objetivoPorItem(item, plan) {
    const todas = [...(plan.queda || []), ...(plan.iguales || [])];
    const marcada = todas.find((l) => l.odoo_line_id === item.odoo_line_id);
    if (marcada) return marcada.qty_nueva;
    return qtyEntera(item.qty_controlada);
}

// Compara el envío local contra la sale.order viva. Sin I/O.
function auditarSaldar({ envio, odoo, plan }) {
    if (!odoo) return auditarFallo('No encontré la orden en Odoo', 404);

    if (odoo.state === 'cancel') {
        if (plan.cancela_original) {
            return { ok: true, alreadyCancelled: true, writes: [] };
        }
        return auditarFallo(
            `La orden ${odoo.name} en Odoo está en estado cancel, no se puede saldar`
        );
    }

    if (odoo.locked) {
        return auditarFallo(
            `La orden ${odoo.name} está bloqueada en Odoo. Desbloqueala ahí y volvé a saldar.`
        );
    }

    const lineas = lineasProductoOdoo(odoo);
    if (ordenFacturada(odoo)) {
        return auditarFallo(
            `La orden ${odoo.name} ya está facturada en Odoo. No la tocamos.`
        );
    }
    if (lineas.some((l) => num(l.qty_delivered) > 0)) {
        return auditarFallo(
            'Esta orden ya tiene cantidad entregada en Odoo. No la tocamos para no romper el stock.'
        );
    }
    if (odoo.state !== 'sent' && odoo.state !== 'sale') {
        return auditarFallo(
            `La orden ${odoo.name} en Odoo está en estado ${odoo.state}, no se puede saldar`
        );
    }

    const items = envio.items || [];
    const odooById = new Map(lineas.map((l) => [l.id, l]));
    const localById = new Map(items.map((it) => [it.odoo_line_id, it]));

    for (const it of items) {
        const o = odooById.get(it.odoo_line_id);
        if (!o) {
            return auditarFallo(
                `En Odoo no está el renglón de «${it.product_name}». Alguien editó la orden después de traerla.`
            );
        }
        if (o.product_id !== it.odoo_product_id) {
            return auditarFallo(
                `En Odoo cambió el producto de «${it.product_name}». No escribimos cantidades viejas.`
            );
        }
    }
    for (const o of lineas) {
        if (!localById.has(o.id)) {
            return auditarFallo(
                `En Odoo hay un renglón que acá no está (${o.product_name}). Alguien editó la orden después de traerla.`
            );
        }
    }

    const writes = [];
    for (const it of items) {
        const o = odooById.get(it.odoo_line_id);
        const target = objetivoPorItem(it, plan);
        const odooQty = num(o.quantity);
        const pedida = num(it.qty_pedida);
        if (qtyCasiIgual(odooQty, target)) continue;
        if (qtyCasiIgual(odooQty, pedida)) {
            writes.push({
                odoo_line_id: it.odoo_line_id,
                qty: target,
                product_name: it.product_name,
            });
            continue;
        }
        return auditarFallo(
            `Odoo tiene cantidad ${odooQty} en «${it.product_name}», nosotros partimos de ${pedida}. Alguien editó la orden después de traerla.`
        );
    }

    return { ok: true, alreadyCancelled: false, writes };
}

async function ensureSchema(db = pool) {
    await db.query(SCHEMA_032);
    await db.query(SCHEMA_034);
    await db.query(SCHEMA_035);
    await db.query(SCHEMA_036);
    await db.query(SCHEMA_037);
    await db.query(SCHEMA_038);
    await db.query(SCHEMA_039);
    await db.query(SCHEMA_040);
    await db.query(SCHEMA_041);
}

if (!String(process.argv[1] || '').includes('.test.js')) {
    ensureSchema().catch((err) => {
        console.error('❌ Schema pedido_envios:', err.message);
    });
}

async function logActividad(userId, action, envioId, metadata) {
    await pool.query(
        `INSERT INTO activity_log (user_id, module, action, entity_type, entity_id, metadata)
         VALUES ($1, 'armado_pedidos', $2, 'pedido_envio', $3, $4)`,
        [userId || null, action, envioId || null, JSON.stringify(metadata || {})]
    ).catch((err) => console.error('⚠️ activity log armado:', err.message));
}

async function cachePorProductos(companyKey, productIds) {
    const ids = [...new Set((productIds || []).map(Number).filter(Number.isInteger))];
    if (ids.length === 0) return new Map();
    const { rows } = await pool.query(
        `SELECT odoo_id, name, barcode, internal_ref, image_url, active
           FROM odoo_products_cache
          WHERE company = $1 AND odoo_id = ANY($2::int[])`,
        [companyKey, ids]
    );
    return new Map(rows.map((r) => [r.odoo_id, r]));
}

async function upsertItems(client, envioId, companyKey, lines, { freezeQty = false } = {}) {
    const utiles = (lines || []).filter((l) => {
        if (num(l.quantity) <= 0) return false;
        const nombre = String(l.product_name || '');
        if (/down payment/i.test(nombre)) return false;
        return !esLineaEnvio(l);
    });
    const cache = await cachePorProductos(companyKey, utiles.map((l) => l.product_id));
    const lineIds = [];
    for (const line of utiles) {
        const prod = cache.get(line.product_id) || {};
        lineIds.push(line.id);
        await client.query(
            `INSERT INTO pedido_envio_items (
                 envio_id, odoo_line_id, odoo_product_id, product_name,
                 barcode, internal_ref, image_url, price_unit, qty_pedida
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
             ON CONFLICT (envio_id, odoo_line_id) DO UPDATE SET
                 odoo_product_id = EXCLUDED.odoo_product_id,
                 product_name    = EXCLUDED.product_name,
                 barcode         = COALESCE(EXCLUDED.barcode, pedido_envio_items.barcode),
                 internal_ref    = COALESCE(EXCLUDED.internal_ref, pedido_envio_items.internal_ref),
                 image_url       = COALESCE(EXCLUDED.image_url, pedido_envio_items.image_url),
                 price_unit      = EXCLUDED.price_unit,
                 qty_pedida      = CASE WHEN $10 THEN pedido_envio_items.qty_pedida ELSE EXCLUDED.qty_pedida END`,
            [
                envioId,
                line.id,
                line.product_id,
                line.product_name || prod.name || `Producto ${line.product_id}`,
                prod.barcode || null,
                prod.internal_ref || null,
                prod.image_url || null,
                num(line.unit_price),
                num(line.quantity),
                freezeQty,
            ]
        );
    }
    if (lineIds.length > 0) {
        await client.query(
            `DELETE FROM pedido_envio_items
              WHERE envio_id = $1 AND NOT (odoo_line_id = ANY($2::int[]))`,
            [envioId, lineIds]
        );
    } else {
        await client.query('DELETE FROM pedido_envio_items WHERE envio_id = $1', [envioId]);
    }
}

function companiesDe(value) {
    const k = String(value || 'ambas').toLowerCase();
    if (k === 'ambas') return [...COMPANIES];
    return [companyKeyOf(k)];
}

// WHERE del listado sin el filtro de estado (así sirve también para los conteos).
// Solapa "pedidos": lo que no tiene cotización enviada (más los pagados si se piden).
// Solapa "esperando_pago": cotización enviada y pago todavía no recibido.
function condicionesListado({ solapa = 'pedidos', companies, q = '', dias = null, incluirPagados = false }) {
    const params = [companies];
    // Los cancelados (pedido que no se hace) no se listan
    const where = ['e.company_key = ANY($1::text[])', "e.estado <> 'cancelado'"];
    const texto = String(q || '').trim();
    if (texto) {
        params.push(`%${texto}%`);
        where.push(`(e.odoo_order_name ILIKE $${params.length} OR e.partner_name ILIKE $${params.length})`);
    }
    const nDias = parseInt(dias, 10);
    if (Number.isFinite(nDias) && nDias > 0) {
        params.push(nDias);
        where.push(`e.date_order >= NOW() - ($${params.length}::int * INTERVAL '1 day')`);
    }
    if (solapa === 'pendientes') {
        // Lo que no salió quedó en el pedido de pendientes. Se ve aunque el original ya esté facturado.
        params.push(PENDIENTES_VIVOS);
        where.push(`e.backorder_odoo_id IS NOT NULL
            AND COALESCE(e.pendientes_odoo_state, 'draft') = ANY($${params.length}::text[])`);
        return { where, params };
    }
    if (solapa === 'facturados') {
        // Historial: lo que se resolvió en Odoo con factura o POS. No se arma más, sólo se consulta.
        where.push(sqlFueraPorFacturaOPos());
        return { where, params };
    }
    // Factura o POS en Odoo: ya no se arma/controla acá.
    where.push(`NOT ${sqlFueraPorFacturaOPos()}`);
    // Cancelada en Odoo (aunque acá haya quedado armada o controlada): no se lista
    where.push("COALESCE(e.odoo_state, '') <> 'cancel'");
    // Sólo arranca con cotizaciones enviadas: una que volvió a borrador en Odoo no se arma
    where.push(`NOT (e.estado = 'pendiente' AND COALESCE(e.odoo_state, '') = 'draft')`);
    if (solapa === 'esperando_pago') {
        where.push('e.cotizacion_enviada_at IS NOT NULL AND e.pago_recibido_at IS NULL');
    } else if (incluirPagados) {
        where.push('(e.cotizacion_enviada_at IS NULL OR e.pago_recibido_at IS NOT NULL)');
    } else {
        where.push('e.cotizacion_enviada_at IS NULL');
    }
    return { where, params };
}

function ordenListado(orden, solapa) {
    // En "Esperando pago" la fecha que manda es la del envío de la cotización
    const fecha = solapa === 'esperando_pago' ? 'x.cotizacion_enviada_at' : 'x.date_order';
    // En Facturados todos están cerrados: no hay cola de controlados al final
    const cola = solapa === 'facturados' ? '' : `CASE WHEN x.estado = 'saldado' THEN 1 ELSE 0 END, `;
    const ordenes = {
        viejos: `${cola}${fecha} ASC NULLS LAST, x.id ASC`,
        nuevos: `${cola}${fecha} DESC NULLS LAST, x.id DESC`,
        monto: `${cola}x.amount_total DESC NULLS LAST, x.id ASC`,
        unidades: `${cola}qty_pedida DESC, x.id ASC`,
    };
    return ordenes[orden] || ordenes.viejos;
}

async function listar({
    solapa = 'pedidos',
    companyKey = 'ambas',
    estado = 'todos',
    q = '',
    dias = null,
    orden = 'viejos',
    incluirPagados = false,
    offset = 0,
    limit = 100,
} = {}) {
    const sol = SOLAPAS.has(solapa) ? solapa : 'pedidos';
    const est = ESTADOS.includes(estado) ? estado : 'todos';
    const lim = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 200);
    const off = Math.max(parseInt(offset, 10) || 0, 0);
    const base = { companies: companiesDe(companyKey), q, dias, incluirPagados };
    const { where, params } = condicionesListado({ ...base, solapa: sol });

    // Conteos por estado para los filtros
    const { rows: porEstado } = await pool.query(
        `SELECT e.estado, COUNT(*)::int AS n FROM pedido_envios e
          WHERE ${where.join(' AND ')} GROUP BY e.estado`,
        params
    );
    const conteos = { todos: 0 };
    ESTADOS.forEach((s) => { conteos[s] = 0; });
    porEstado.forEach((r) => {
        conteos[r.estado] = r.n;
        conteos.todos += r.n;
    });

    // Totales de las otras solapas (para el número de cada solapa)
    const solapas = { [sol]: conteos.todos };
    for (const otraSolapa of SOLAPAS) {
        if (otraSolapa === sol) continue;
        const otra = condicionesListado({ ...base, solapa: otraSolapa });
        const { rows: [{ n }] } = await pool.query(
            `SELECT COUNT(*)::int AS n FROM pedido_envios e WHERE ${otra.where.join(' AND ')}`,
            otra.params
        );
        solapas[otraSolapa] = n;
    }

    const listaWhere = [...where];
    const listaParams = [...params];
    if (est !== 'todos') {
        listaParams.push(est);
        listaWhere.push(`e.estado = $${listaParams.length}`);
    }
    listaParams.push(lim, off);
    const { rows } = await pool.query(
        `WITH s AS (
            SELECT envio_id,
                   COUNT(*)::int AS n_items,
                   COALESCE(SUM(qty_pedida), 0) AS qty_pedida,
                   COALESCE(SUM(qty_armada), 0) AS qty_armada,
                   COALESCE(SUM(qty_controlada), 0) AS qty_controlada,
                   COALESCE(SUM(GREATEST(qty_pedida - qty_controlada, 0)), 0) AS qty_pendiente
              FROM pedido_envio_items
             GROUP BY envio_id
        )
        SELECT x.*,
               COALESCE(s.n_items, 0) AS n_items,
               COALESCE(s.qty_pedida, 0) AS qty_pedida,
               COALESCE(s.qty_armada, 0) AS qty_armada,
               COALESCE(s.qty_controlada, 0) AS qty_controlada,
               COALESCE(s.qty_pendiente, 0) AS qty_pendiente
          FROM (${SELECT_ENVIO} WHERE ${listaWhere.join(' AND ')}) x
          LEFT JOIN s ON s.envio_id = x.id
         ORDER BY ${ordenListado(orden, sol)}
         LIMIT $${listaParams.length - 1} OFFSET $${listaParams.length}`,
        listaParams
    );

    let conIngresos = rows;
    try {
        conIngresos = await precompraArmado.completarListado(rows);
    } catch (err) {
        console.warn(`⚠️ Armado: no se pudo cruzar con los ingresos de Precompra: ${err.message}`);
    }

    return {
        items: conIngresos.map((r) => ({ ...r, tab: tabDeEstado(r.estado) })),
        conteos,
        total: est === 'todos' ? conteos.todos : conteos[est],
        solapas,
        offset: off,
        limit: lim,
    };
}

// Nota 274: en pedidos de Preventas, qué líneas ya entraron en un ingreso asignado a la cotización.
// Si falla, el pedido se muestra igual.
async function conPrecompra(envio) {
    try {
        return await precompraArmado.completarPedido(envio);
    } catch (err) {
        console.warn(`⚠️ Armado: no se pudo cruzar ${envio.odoo_order_name} con los ingresos de Precompra: ${err.message}`);
        return envio;
    }
}

async function obtener(id, { syncOdoo = false } = {}) {
    const { rows: [envio] } = await pool.query(`${SELECT_ENVIO} WHERE e.id = $1`, [id]);
    if (!envio) throw httpError('Pedido no encontrado', 404);
    const { rows } = await pool.query(
        `SELECT i.*, opc.active AS product_active
           FROM pedido_envio_items i
           LEFT JOIN odoo_products_cache opc
             ON opc.odoo_id = i.odoo_product_id AND opc.company = $2
          WHERE i.envio_id = $1
          ORDER BY i.id`,
        [id, envio.company_key]
    );
    // Los que se trajeron antes de excluir las líneas de envío siguen en la tabla hasta el próximo sync
    const items = rows.filter((it) => !esLineaEnvio(it));
    const base = await conPrecompra({ ...envio, items, preview: previewSaldar(items) });

    const faltaEnvio1 = base.estado === 'armando'
        && (!base.odoo_picking_id || !odooYaConfirmada(base.odoo_state));
    if (!syncOdoo || !faltaEnvio1) return base;

    try {
        const patch = await asegurarConfirmacionYPicking(base);
        await persistirOdooPicking(base.id, patch);
        return obtener(id);
    } catch (err) {
        return { ...base, odoo_sync_error: err.message };
    }
}

// Órdenes que seguimos en la app y Odoo ya no devolvió, ni buscándolas en todas las empresas:
// las borraron allá. Sin I/O.
function ordenesBorradasEnOdoo(esperadas, leidas, existentes) {
    const leidasSet = new Set(leidas);
    const existentesSet = new Set(existentes);
    return esperadas.filter((id) => !leidasSet.has(id) && !existentesSet.has(id));
}

// Trae de Odoo las cotizaciones enviadas y las órdenes de venta confirmadas en la última
// semana, y actualiza las que ya están acá. Los activos (para armar / controlar) vienen
// con líneas; los controlados sólo con sus envíos, que alcanza para ver si se facturaron
// o si Odoo abrió un envío nuevo.
async function syncDesdeOdoo(companyKey = 'neggo', userId = null) {
    const company = companyKeyOf(companyKey);
    const enviadas = [
        // Sin tope de fecha: una cotización de la web conserva la fecha del carrito original,
        // aunque el cliente la haya enviado hoy. Las enviadas son pocas.
        ...await odooService.getSaleOrdersWithLines(company, {
            states: ['sent'],
            days: null,
            limit: 80,
        }),
        // Confirmadas directo en Odoo (sin pasar por enviada). Casi todas se cobran en el
        // POS enseguida: con la última semana alcanza para no perder las nuevas.
        ...await odooService.getSaleOrdersWithLines(company, {
            states: ['sale'],
            days: 7,
            limit: 80,
        }),
    ];
    const { rows: locales } = await pool.query(
        `SELECT odoo_sale_order_id, estado FROM pedido_envios
          WHERE company_key = $1 AND odoo_sale_order_id IS NOT NULL
            AND estado <> 'cancelado'
            AND (
                estado IN ('pendiente', 'armando', 'armado', 'controlando')
                OR (
                    estado = 'saldado'
                    AND COALESCE(invoice_status, '') <> 'invoiced'
                    AND COALESCE(odoo_invoice_count, 0) = 0
                    AND COALESCE(odoo_pos_count, 0) = 0
                )
            )
          ORDER BY (estado = 'saldado'), date_order DESC NULLS LAST`,
        [company]
    );
    const activos = locales.filter((r) => r.estado !== 'saldado').map((r) => r.odoo_sale_order_id);
    const controlados = locales.filter((r) => r.estado === 'saldado').map((r) => r.odoo_sale_order_id);
    const porId = new Map(enviadas.map((o) => [o.id, o]));
    const conLineas = activos.filter((id) => !porId.has(id)).slice(0, 80);
    if (conLineas.length) {
        const vivos = await odooService.getSaleOrdersWithLines(company, { ids: conLineas, days: null, limit: conLineas.length });
        for (const o of vivos) porId.set(o.id, o);
    }
    let cabeceras = [
        ...await odooService.getSaleOrderHeaders(company, activos.filter((id) => !porId.has(id))),
        ...await odooService.getSaleOrderHeaders(
            company,
            controlados.filter((id) => !porId.has(id)),
            { withMoves: false }
        ),
    ];
    // Controlados a los que Odoo les abrió un envío nuevo: vuelven a armar con sus líneas
    const reabiertos = cabeceras.filter((c) => etapaDesdeOdoo(c) === 'rearmar' && !ordenCobradaAparte(c)).map((c) => c.id);
    if (reabiertos.length) {
        const vivos = await odooService.getSaleOrdersWithLines(company, { ids: reabiertos, days: null, limit: reabiertos.length });
        for (const o of vivos) porId.set(o.id, o);
        cabeceras = cabeceras.filter((c) => !porId.has(c.id));
    }
    const orders = [...porId.values()];
    const esperadas = [...activos, ...controlados];
    const leidasEnOdoo = [...porId.keys(), ...cabeceras.map((c) => c.id)];
    const sinLeer = esperadas.filter((id) => !leidasEnOdoo.includes(id));
    const borradas = ordenesBorradasEnOdoo(
        esperadas,
        leidasEnOdoo,
        await odooService.saleOrderIdsExistentes(sinLeer)
    );
    const pendientes = await estadosPendientes(company);

    let creados = 0;
    let actualizados = 0;
    let filasBorradas = [];
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        for (const order of orders) {
            const { rows: [existente] } = await client.query(
                `SELECT id, estado FROM pedido_envios
                  WHERE company_key = $1 AND odoo_sale_order_id = $2`,
                [company, order.id]
            );
            const paraArmar = esCotizacionParaArmar(order);
            // Cancelada desde la app: no vuelve salvo que en Odoo la reactiven como cotización enviada
            if (existente?.estado === 'cancelado' && !paraArmar) continue;
            if (!existente && (!paraArmar || !lineasProductoOdoo(order).length)) continue;

            let envioId;
            const etapa = etapaDesdeOdoo(order);
            const soltarArmando = existente?.estado === 'armando'
                && odooNecesitaConfirmar(order.state)
                && etapa === 'pendiente';
            if (!existente) {
                const { rows: [row] } = await client.query(
                    `INSERT INTO pedido_envios (
                         company_key, odoo_sale_order_id, odoo_order_name,
                         partner_id, partner_name, date_order, amount_total,
                         odoo_state, invoice_status, odoo_invoice_count, odoo_pos_count,
                         odoo_picking_done_count
                     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
                     RETURNING id`,
                    [
                        company, order.id, order.name,
                        order.partner_id, order.client,
                        order.date || null, num(order.total),
                        order.state || null, order.invoice_status || null,
                        num(order.invoice_count), num(order.pos_order_count),
                        num(order.done_picking_count),
                    ]
                );
                envioId = row.id;
                creados++;
            } else {
                await client.query(
                    `UPDATE pedido_envios
                        SET odoo_order_name = $2,
                            partner_id = $3,
                            partner_name = $4,
                            date_order = $5,
                            amount_total = $6,
                            odoo_state = $7,
                            invoice_status = $8,
                            odoo_invoice_count = $9,
                            odoo_pos_count = $10,
                            odoo_picking_done_count = $11,
                            updated_at = NOW()
                      WHERE id = $1`,
                    [
                        existente.id, order.name, order.partner_id, order.client,
                        order.date || null, num(order.total),
                        order.state || null, order.invoice_status || null,
                        num(order.invoice_count), num(order.pos_order_count),
                        num(order.done_picking_count),
                    ]
                );
                envioId = existente.id;
                actualizados++;
                if (existente.estado === 'cancelado') {
                    await client.query(
                        `UPDATE pedido_envios SET estado = 'pendiente', updated_at = NOW()
                          WHERE id = $1 AND estado = 'cancelado'`,
                        [existente.id]
                    );
                }
                if (soltarArmando) {
                    await client.query(
                        `UPDATE pedido_envios
                            SET estado = 'pendiente',
                                odoo_picking_id = NULL,
                                odoo_picking_name = NULL,
                                odoo_picking_state = NULL,
                                updated_at = NOW()
                          WHERE id = $1 AND estado = 'armando'`,
                        [existente.id]
                    );
                }
            }
            const localEstado = !existente
                ? 'pendiente'
                : (soltarArmando || existente.estado === 'cancelado' ? 'pendiente' : existente.estado);
            const nuevo = await persistirEstadoDesdeOdoo(client, envioId, localEstado, order);
            if (order.lines?.length) {
                // Mientras se arma o se controla no se tocan las cantidades pedidas
                await upsertItems(client, envioId, company, order.lines, {
                    freezeQty: nuevo !== 'pendiente',
                });
            }
            await aplicarQtysDesdeEnvios(client, envioId, nuevo, order);
        }
        if (cabeceras.length) {
            const { rows: filas } = await client.query(
                `SELECT id, odoo_sale_order_id, estado FROM pedido_envios
                  WHERE company_key = $1 AND odoo_sale_order_id = ANY($2::int[])
                    AND estado <> 'cancelado'`,
                [company, cabeceras.map((c) => c.id)]
            );
            const cabPorId = new Map(cabeceras.map((c) => [c.id, c]));
            for (const row of filas) {
                const cab = cabPorId.get(row.odoo_sale_order_id);
                const { rowCount } = await client.query(
                    `UPDATE pedido_envios
                        SET odoo_state = $2,
                            invoice_status = $3,
                            odoo_invoice_count = $4,
                            odoo_pos_count = $5,
                            odoo_picking_done_count = $6,
                            updated_at = NOW()
                      WHERE id = $1
                        AND (odoo_state IS DISTINCT FROM $2
                          OR invoice_status IS DISTINCT FROM $3
                          OR odoo_invoice_count IS DISTINCT FROM $4
                          OR odoo_pos_count IS DISTINCT FROM $5
                          OR odoo_picking_done_count IS DISTINCT FROM $6)`,
                    [row.id, cab.state || null, cab.invoice_status, cab.invoice_count, cab.pos_order_count, cab.done_picking_count]
                );
                const nuevo = await persistirEstadoDesdeOdoo(client, row.id, row.estado, cab);
                if (rowCount || nuevo !== row.estado) actualizados++;
                await aplicarQtysDesdeEnvios(client, row.id, nuevo, cab);
            }
        }
        if (borradas.length) {
            // Se cancelan acá para que salgan del listado; la fila queda como registro
            const { rows } = await client.query(
                `SELECT id, odoo_sale_order_id, odoo_order_name, estado FROM pedido_envios
                  WHERE company_key = $1 AND odoo_sale_order_id = ANY($2::int[])
                    AND estado <> 'cancelado'`,
                [company, borradas]
            );
            filasBorradas = rows;
            await client.query(
                `UPDATE pedido_envios
                    SET estado = 'cancelado', odoo_state = 'cancel', updated_at = NOW()
                  WHERE id = ANY($1::int[])`,
                [filasBorradas.map((f) => f.id)]
            );
        }
        for (const p of pendientes) {
            await client.query(
                `UPDATE pedido_envios SET pendientes_odoo_state = $2
                  WHERE company_key = $1 AND backorder_odoo_id = $3
                    AND pendientes_odoo_state IS DISTINCT FROM $2`,
                [company, p.state || null, p.id]
            );
        }
        await client.query('COMMIT');
    } catch (err) {
        await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }
    for (const f of filasBorradas) {
        console.log(`⚠️ Pedido ${f.odoo_order_name} ya no existe en Odoo: sale del listado`);
        await logActividad(userId, 'ORDEN_BORRADA_EN_ODOO', f.id, {
            odoo_sale_order_id: f.odoo_sale_order_id,
            odoo_order_name: f.odoo_order_name,
            estado_previo: f.estado,
        });
    }
    const leidos = orders.length + cabeceras.length;
    await logActividad(userId, 'SYNC', null, {
        company, creados, actualizados, leidos, reabiertos: reabiertos.length, borradas: filasBorradas.length,
    });
    return { creados, actualizados, leidos, borradas: filasBorradas.length };
}

// Estado en Odoo de los pedidos de pendientes que siguen vivos (para la solapa Pendientes)
async function estadosPendientes(company) {
    const { rows } = await pool.query(
        `SELECT DISTINCT backorder_odoo_id AS id FROM pedido_envios
          WHERE company_key = $1 AND backorder_odoo_id IS NOT NULL
            AND COALESCE(pendientes_odoo_state, 'draft') = ANY($2::text[])`,
        [company, PENDIENTES_VIVOS]
    );
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const cabs = await odooService.getSaleOrderHeaders(company, ids, { withMoves: false });
    const vistos = new Set(cabs.map((c) => c.id));
    // Borrado en Odoo: ya no es un pendiente
    return [...cabs, ...ids.filter((id) => !vistos.has(id)).map((id) => ({ id, state: 'cancel' }))];
}

// Líneas con unidades sin armar. Lo archivado no vuelve a armarse.
function planReabrirArmado(lineas, items, hecho) {
    const porLinea = new Map((items || []).map((it) => [it.odoo_line_id, it]));
    return (lineas || []).flatMap((l) => {
        const it = porLinea.get(l.id);
        const pedida = num(l.quantity);
        if (!it || it.faltante_motivo === 'archivado') return [];
        if (num(hecho?.get(it.id)?.arm) >= pedida) return [];
        return [{ odoo_line_id: l.id, qty: pedida, product_name: l.product_name }];
    });
}

// Terminar valida el envío 1 sin backorder, así que lo no armado queda sin envío. Al reescribir
// la línea, Odoo abre un Recolectar con lo que falta y al validarlo le pasa esas unidades a la
// entrega. Devuelve null si no falta nada: en ese caso se sigue sólo en la app.
async function reabrirEnvio1EnOdoo(envio) {
    let lineas = [];
    try {
        const [orden] = await odooService.getSaleOrdersWithLines(envio.company_key, {
            ids: [envio.odoo_sale_order_id],
            days: null,
            limit: 1,
        });
        lineas = lineasProductoOdoo(orden);
    } catch (err) {
        throw errorDesdeOdoo(err, 'No pude leer la orden en Odoo');
    }
    const plan = planReabrirArmado(lineas, envio.items, await loHechoEnOdoo(envio));
    if (!plan.length) return null;

    try {
        for (const w of plan) {
            await odooService.writeSaleOrderLineQty(w.odoo_line_id, w.qty, envio.company_key);
        }
    } catch (err) {
        throw errorDesdeOdoo(err, `Odoo no pudo reabrir el armado de ${envio.odoo_order_name || 'la orden'}`);
    }

    let picking = await buscarEnvio1(envio);
    if (picking?.state === 'done') {
        await esperar(500);
        picking = await buscarEnvio1(envio);
    }
    if (!picking?.id || picking.state === 'done') {
        throw httpError(
            `Odoo no abrió un envío nuevo con lo que falta de ${envio.odoo_order_name || 'este pedido'}. Revisalo ahí antes de seguir.`,
            409
        );
    }
    console.log(`📦 Armado: ${envio.odoo_order_name} sigue en ${picking.name}, con ${plan.length} línea(s) por armar`);
    return picking;
}

async function cambiarEstado(id, estado, userId) {
    if (!ESTADOS.includes(estado)) throw httpError('Estado inválido', 400);
    const envio = await obtener(id);
    const actual = envio.estado;
    const ok =
        (actual === 'pendiente' && estado === 'armando')
        || (actual === 'armando' && (estado === 'armado' || estado === 'pendiente' || estado === 'armando'))
        || (actual === 'armado' && (estado === 'controlando' || estado === 'armando'))
        || (actual === 'controlando' && estado === 'armado');
    if (!ok) throw httpError(`No se puede pasar de ${actual} a ${estado}`, 409);

    if (estado === 'armando' && actual === 'armado' && envio.odoo_picking_state === 'done') {
        const nuevo = await reabrirEnvio1EnOdoo(envio);
        if (nuevo) {
            envio.odoo_picking_id = nuevo.id;
            envio.odoo_picking_name = nuevo.name || null;
            envio.odoo_picking_state = nuevo.state || null;
            await pool.query(
                `UPDATE pedido_envios
                    SET odoo_picking_id = $2,
                        odoo_picking_name = $3,
                        odoo_picking_state = $4,
                        odoo_picking_backorder_id = NULL,
                        odoo_picking_backorder_name = NULL,
                        -- el envío atado pasa a ser el abierto; el validado sigue contando (nota 191)
                        odoo_picking_done_count = GREATEST(COALESCE(odoo_picking_done_count, 0), 1),
                        updated_at = NOW()
                  WHERE id = $1`,
                [id, envio.odoo_picking_id, envio.odoo_picking_name, envio.odoo_picking_state]
            );
        }
    }

    let odooPatch = null;
    if (estado === 'armando') {
        if (!odooYaConfirmada(envio.odoo_state) || !envio.odoo_picking_id) {
            odooPatch = await asegurarConfirmacionYPicking(envio);
        }
        const state = odooPatch?.odoo_state || envio.odoo_state;
        if (!odooYaConfirmada(state)) {
            throw httpError(
                `El pedido ${envio.odoo_order_name || ''} tiene que estar confirmado en Odoo para armarlo`.replace(/\s+/g, ' ').trim(),
                409
            );
        }
    } else if (estado === 'armado' && actual === 'armando') {
        odooPatch = await validarEnvio1AlTerminar(envio);
    }
    // Lo entregado en una vuelta anterior ya está controlado; el resto arranca en 0
    const hechoCtrl = estado === 'controlando' && actual === 'armado' && num(envio.odoo_picking_done_count) >= 2
        ? await loHechoEnOdoo(envio)
        : new Map();

    const sets = ['estado = $2', 'updated_at = NOW()'];
    const params = [id, estado];
    if (estado === 'armando') {
        sets.push('assembled_by = $3', 'assembled_at = COALESCE(assembled_at, NOW())');
        params.push(userId);
    } else if (estado === 'armado' && actual === 'armando') {
        sets.push('assembled_by = COALESCE(assembled_by, $3)', 'assembled_at = COALESCE(assembled_at, NOW())');
        params.push(userId);
    } else if (estado === 'controlando') {
        sets.push('checked_by = $3', 'checked_at = NOW()');
        params.push(userId);
    }
    if (odooPatch?.picking?.id && odooPatch.cancelado) {
        // Se canceló el envío que abrió «Seguir armando»: vuelve al ya validado
        params.push(odooPatch.picking.id);
        sets.push(`odoo_picking_id = $${params.length}`);
        params.push(odooPatch.picking.name || null);
        sets.push(`odoo_picking_name = $${params.length}`);
    } else if (odooPatch?.picking?.id) {
        params.push(odooPatch.picking.id);
        sets.push(`odoo_picking_id = COALESCE(odoo_picking_id, $${params.length})`);
        params.push(odooPatch.picking.name || null);
        sets.push(`odoo_picking_name = COALESCE(odoo_picking_name, $${params.length})`);
    }
    if (odooPatch?.picking?.state) {
        params.push(odooPatch.picking.state);
        sets.push(`odoo_picking_state = $${params.length}`);
    }
    if (odooPatch?.backorder?.id) {
        params.push(odooPatch.backorder.id);
        sets.push(`odoo_picking_backorder_id = COALESCE(odoo_picking_backorder_id, $${params.length})`);
        params.push(odooPatch.backorder.name || null);
        sets.push(`odoo_picking_backorder_name = COALESCE(odoo_picking_backorder_name, $${params.length})`);
    }
    if (odooPatch?.odoo_state) {
        params.push(odooPatch.odoo_state);
        sets.push(`odoo_state = $${params.length}`);
    }
    if (odooPatch?.invoice_status != null) {
        params.push(odooPatch.invoice_status);
        sets.push(`invoice_status = $${params.length}`);
    }

    await pool.query(
        `UPDATE pedido_envios SET ${sets.join(', ')} WHERE id = $1`,
        params
    );

    if (estado === 'controlando' && actual === 'armado') {
        const items = envio.items || [];
        await pool.query(
            `UPDATE pedido_envio_items i SET qty_controlada = v.qty
               FROM unnest($1::int[], $2::numeric[]) AS v(id, qty)
              WHERE i.id = v.id`,
            [items.map((it) => it.id), items.map((it) => hechoCtrl.get(it.id)?.ctrl || 0)]
        );
    }

    await logActividad(userId, `ESTADO_${estado.toUpperCase()}`, id, {
        de: actual,
        a: estado,
        odoo_picking: odooPatch?.picking?.name || envio.odoo_picking_name || null,
        odoo_picking_state: odooPatch?.picking?.state || null,
        picking_backorder: odooPatch?.backorder?.name || null,
        picking_cancelado: odooPatch?.cancelado || null,
    });
    const data = await obtener(id);
    return odooPatch?.cancelado ? { ...data, envio_cancelado: odooPatch.cancelado } : data;
}

async function marcasCotizacionPago(id) {
    const { rows: [envio] } = await pool.query(`${SELECT_ENVIO} WHERE e.id = $1`, [id]);
    return {
        id: envio.id,
        estado: envio.estado,
        cotizacion_enviada_at: envio.cotizacion_enviada_at,
        cotizacion_enviada_by: envio.cotizacion_enviada_by,
        cotizacion_enviada_by_name: envio.cotizacion_enviada_by_name,
        pago_recibido_at: envio.pago_recibido_at,
        pago_recibido_by: envio.pago_recibido_by,
        pago_recibido_by_name: envio.pago_recibido_by_name,
    };
}

// Marca/desmarca que la cotización ya se le mandó al cliente (solo en la app, no toca Odoo).
// Solo con el pedido controlado (saldado). Desmarcar también borra el pago recibido.
async function marcarCotizacionEnviada(id, enviada, userId) {
    const { rows: [actual] } = await pool.query('SELECT estado FROM pedido_envios WHERE id = $1', [id]);
    if (!actual) throw httpError('Pedido no encontrado', 404);
    if (enviada && actual.estado !== 'saldado') {
        throw httpError('La cotización se marca como enviada cuando el pedido ya está controlado', 409);
    }
    await pool.query(
        `UPDATE pedido_envios
            SET cotizacion_enviada_at = CASE WHEN $2 THEN COALESCE(cotizacion_enviada_at, NOW()) END,
                cotizacion_enviada_by = CASE WHEN $2 THEN COALESCE(cotizacion_enviada_by, $3) END,
                pago_recibido_at = CASE WHEN $2 THEN pago_recibido_at END,
                pago_recibido_by = CASE WHEN $2 THEN pago_recibido_by END,
                updated_at = NOW()
          WHERE id = $1`,
        [id, Boolean(enviada), userId]
    );
    await logActividad(userId, enviada ? 'COTIZACION_ENVIADA' : 'COTIZACION_NO_ENVIADA', id, {});
    return marcasCotizacionPago(id);
}

// Marca/desmarca que el cliente ya pagó (solo en la app, no toca Odoo)
async function marcarPagoRecibido(id, recibido, userId) {
    const { rows: [actual] } = await pool.query(
        'SELECT cotizacion_enviada_at FROM pedido_envios WHERE id = $1', [id]
    );
    if (!actual) throw httpError('Pedido no encontrado', 404);
    if (recibido && !actual.cotizacion_enviada_at) {
        throw httpError('Primero marcá la cotización como enviada', 409);
    }
    await pool.query(
        `UPDATE pedido_envios
            SET pago_recibido_at = CASE WHEN $2 THEN COALESCE(pago_recibido_at, NOW()) END,
                pago_recibido_by = CASE WHEN $2 THEN COALESCE(pago_recibido_by, $3) END,
                updated_at = NOW()
          WHERE id = $1`,
        [id, Boolean(recibido), userId]
    );
    await logActividad(userId, recibido ? 'PAGO_RECIBIDO' : 'PAGO_NO_RECIBIDO', id, {});
    return marcasCotizacionPago(id);
}

async function cancelarOrden(id, userId) {
    const { rows: [envio] } = await pool.query(`${SELECT_ENVIO} WHERE e.id = $1`, [id]);
    const porEstado = auditarCancelarEstado(envio);
    if (!porEstado.ok) throw httpError(porEstado.error, porEstado.statusCode);

    let odoo;
    try {
        odoo = await odooService.getSaleOrderHeader(envio.odoo_sale_order_id, envio.company_key);
    } catch (err) {
        throw errorDesdeOdoo(err, 'No pude leer la orden en Odoo');
    }
    const audit = auditarCancelarOrden({ envio, odoo });
    if (!audit.ok) throw httpError(audit.error, audit.statusCode);

    if (!audit.alreadyCancelled) {
        try {
            await odooService.cancelSaleOrder(envio.odoo_sale_order_id, envio.company_key);
        } catch (err) {
            throw errorDesdeOdoo(err, 'Odoo no dejó cancelar la orden');
        }
    }

    await pool.query(
        `UPDATE pedido_envios
            SET estado = 'cancelado',
                odoo_state = 'cancel',
                updated_at = NOW()
          WHERE id = $1`,
        [id]
    );
    await logActividad(userId, 'CANCELAR_ORDEN', id, {
        odoo_sale_order_id: envio.odoo_sale_order_id,
        odoo_order_name: envio.odoo_order_name,
        estado_previo: envio.estado,
        ya_cancelada: audit.alreadyCancelled,
    });
    return { id, odoo_order_name: envio.odoo_order_name, estado: 'cancelado', ya_cancelada: audit.alreadyCancelled };
}

async function setQty(itemId, campo, qty, userId) {
    if (campo !== 'qty_armada' && campo !== 'qty_controlada') {
        throw httpError('Campo de cantidad inválido', 400);
    }
    const { rows: [item] } = await pool.query(
        `SELECT i.*, e.estado, e.id AS envio_id, e.odoo_state, e.odoo_order_name, e.odoo_picking_state, e.odoo_picking_done_count
           FROM pedido_envio_items i
           JOIN pedido_envios e ON e.id = i.envio_id
          WHERE i.id = $1`,
        [itemId]
    );
    if (!item) throw httpError('Ítem no encontrado', 404);
    exigirArmandoConfirmado(item);
    if (campo === 'qty_armada' && item.estado !== 'armando') {
        throw httpError('Sólo se arma en la etapa de armado', 409);
    }
    if (campo === 'qty_controlada' && item.estado !== 'controlando') {
        throw httpError('Sólo se controla en la etapa de control', 409);
    }
    const nueva = qtyEntera(qty);
    if (nueva > 0 && campo === 'qty_controlada' && topeDeFase(item, item.estado, envio1Validado(item)) <= 0) {
        throw httpError(`«${item.product_name}» no se armó: está pendiente de armar`, 409);
    }
    await pool.query(
        `UPDATE pedido_envio_items SET ${campo} = $2 WHERE id = $1`,
        [itemId, nueva]
    );
    await pool.query('UPDATE pedido_envios SET updated_at = NOW() WHERE id = $1', [item.envio_id]);
    await logActividad(userId, 'SET_QTY', item.envio_id, {
        item_id: itemId, campo, qty: nueva, product: item.product_name,
    });
    return obtener(item.envio_id);
}

async function escanear(envioId, code, userId) {
    const envio = await obtener(envioId);
    const campo = qtyCampoDeFase(envio.estado);
    if (envio.estado !== 'armando' && envio.estado !== 'controlando') {
        throw httpError('Escaneá cuando el pedido está en armado o control', 409);
    }
    exigirArmandoConfirmado(envio);
    const validado = envio1Validado(envio);
    const topeDe = (it) => topeDeFase(it, envio.estado, validado);
    const item = itemParaEscaneo(envio.items, code, campo, topeDe);
    if (!item) throw httpError(`El código ${String(code || '').trim()} no está en este pedido`, 404);
    const actual = num(item[campo]);
    const tope = topeDe(item);
    if (tope <= 0) {
        throw httpError(`«${item.product_name}» no se armó: está pendiente de armar`, 409);
    }
    return setQty(item.id, campo, actual + 1, userId);
}

async function marcarFaltante(itemId, motivo, userId, qty = null) {
    if (!MOTIVOS.has(motivo)) throw httpError('Motivo inválido', 400);
    const { rows: [item] } = await pool.query(
        `SELECT i.*, e.estado, e.id AS envio_id, e.company_key, e.odoo_state, e.odoo_order_name, e.odoo_picking_state, e.odoo_picking_done_count
           FROM pedido_envio_items i
           JOIN pedido_envios e ON e.id = i.envio_id
          WHERE i.id = $1`,
        [itemId]
    );
    if (!item) throw httpError('Ítem no encontrado', 404);
    exigirArmandoConfirmado(item);
    if (item.estado !== 'armando' && item.estado !== 'controlando') {
        throw httpError('Sólo se marca faltante durante el armado o el control', 409);
    }
    if (!item.odoo_product_id) throw httpError('Este renglón no tiene producto de Odoo', 400);

    const campo = item.estado === 'controlando' ? 'qty_controlada' : 'qty_armada';
    const qtyFinal = qty == null
        ? num(item[campo])
        : clampQty(qty, topeDeFase(item, item.estado, envio1Validado(item)));

    if (item.company_key === 'neggo') {
        const reposicion = require('./reposicionService');
        if (motivo === 'archivado') {
            try {
                await reposicion.archivarYEncolar(item.odoo_product_id, userId);
            } catch (err) {
                if (err.statusCode !== 409) throw err;
            }
        } else if (motivo === 'reponer') {
            try {
                await reposicion.agregarReponer(item.odoo_product_id, userId, `Pedido ${item.envio_id}`, 'reponer');
            } catch (err) {
                if (err.statusCode !== 409) throw err;
            }
        }
    }

    await pool.query(
        `UPDATE pedido_envio_items
            SET faltante_motivo = $2,
                ${campo} = $3
          WHERE id = $1`,
        [itemId, motivo, qtyFinal]
    );
    await logActividad(userId, 'FALTANTE', item.envio_id, {
        item_id: itemId, motivo, product: item.product_name, qty: qtyFinal,
    });
    return obtener(item.envio_id);
}

/**
 * Deshace "Archivar" desde el armado (nota 173): reactiva el producto en Odoo, lo vuelve a
 * poner en el PdV, lo saca de la cola de reposición y le quita la marca a la línea.
 * Las cantidades contadas no se tocan. Vale en cualquier etapa: es una acción sobre el producto.
 */
async function desarchivar(itemId, userId) {
    const { rows: [item] } = await pool.query(
        `SELECT i.id, i.envio_id, i.odoo_product_id, i.product_name, i.faltante_motivo, e.company_key
           FROM pedido_envio_items i
           JOIN pedido_envios e ON e.id = i.envio_id
          WHERE i.id = $1`,
        [itemId]
    );
    if (!item) throw httpError('Ítem no encontrado', 404);
    if (item.company_key !== 'neggo') throw httpError('Sólo se desarchiva en Neggo', 400);
    if (item.faltante_motivo !== 'archivado') throw httpError(`«${item.product_name}» no está marcado como archivado`, 409);
    if (!item.odoo_product_id) throw httpError('Este renglón no tiene producto de Odoo', 400);

    const reposicion = require('./reposicionService');
    try {
        await reposicion.activarYResolver(item.odoo_product_id);
    } catch (err) {
        // Ya activo (lo reactivaron en Odoo o desde Reposición): sólo falta limpiar la marca
        if (err.statusCode !== 409) throw err;
    }

    await pool.query(
        `UPDATE pedido_envio_items SET faltante_motivo = NULL WHERE id = $1`,
        [itemId]
    );
    await logActividad(userId, 'DESARCHIVAR', item.envio_id, {
        item_id: itemId, product: item.product_name, odoo_product_id: item.odoo_product_id,
    });
    return obtener(item.envio_id);
}

async function preview(id) {
    const envio = await obtener(id);
    return { ...previewSaldar(envio.items), envio_id: envio.id, odoo_order_name: envio.odoo_order_name };
}

async function withSaldarLock(envioId, fn) {
    const client = await pool.connect();
    try {
        await client.query('SELECT pg_advisory_lock($1, $2)', [SALDAR_LOCK, envioId]);
        return await fn();
    } finally {
        await client.query('SELECT pg_advisory_unlock($1, $2)', [SALDAR_LOCK, envioId]).catch(() => {});
        client.release();
    }
}

async function persistBackorder(envioId, backorder) {
    if (!backorder?.id) return;
    await pool.query(
        `UPDATE pedido_envios
            SET backorder_odoo_id = $2,
                backorder_odoo_name = $3,
                updated_at = NOW()
          WHERE id = $1`,
        [envioId, backorder.id, backorder.name || null]
    );
}

// Etiqueta de Odoo que marca los pedidos creados con lo que quedó pendiente.
const ETIQUETA_PENDIENTES = 'Pendiente';

// Si la etiqueta no está o Odoo falla al buscarla, el pedido se crea igual.
async function etiquetaPendientesId() {
    try {
        const tagId = await odooService.findSaleTagIdByName(ETIQUETA_PENDIENTES);
        if (!tagId) console.warn(`⚠️ No existe la etiqueta "${ETIQUETA_PENDIENTES}" en Odoo; el pedido de pendientes va sin etiqueta`);
        return tagId || null;
    } catch (err) {
        console.warn(`⚠️ No pude buscar la etiqueta "${ETIQUETA_PENDIENTES}" en Odoo:`, err.message);
        return null;
    }
}

async function asegurarBackorder(envio, plan) {
    if (envio.backorder_odoo_id) {
        return { id: envio.backorder_odoo_id, name: envio.backorder_odoo_name };
    }
    if (!envio.partner_id) {
        throw httpError('La orden no tiene cliente en Odoo; no puedo armar los pendientes', 409);
    }

    const origin = envio.odoo_order_name;
    const clientOrderRef = refPendientes(envio.odoo_order_name);
    const existentes = await odooService.findSaleOrdersByOriginRef(envio.company_key, {
        origin,
        clientOrderRef,
        states: ['draft', 'sent'],
    });
    const tagId = await etiquetaPendientesId();
    if (existentes.length > 0) {
        const reused = { id: existentes[0].id, name: existentes[0].name };
        if (tagId) {
            try {
                await odooService.addSaleOrderTags(reused.id, [tagId], envio.company_key);
            } catch (err) {
                console.warn(`⚠️ No pude etiquetar ${reused.name} como "${ETIQUETA_PENDIENTES}":`, err.message);
            }
        }
        await persistBackorder(envio.id, reused);
        return reused;
    }

    const created = await odooService.createSaleOrder(
        envio.partner_id,
        plan.pendientes.map((p) => ({
            product_id: p.odoo_product_id,
            name: p.product_name,
            quantity: p.qty_pendiente,
            unit_price: p.price_unit,
        })),
        envio.company_key,
        {
            origin,
            client_order_ref: clientOrderRef,
            note: `Pendientes del control de ${envio.odoo_order_name} en Neggo App.`,
            tag_ids: tagId ? [tagId] : [],
        }
    );
    await persistBackorder(envio.id, created);
    return created;
}

// Después de la entrega: la orden queda igual a lo entregado y lo que no salió
// va al pedido de pendientes. Si ya tiene factura no se toca.
async function igualarYPendientes(envio) {
    let odoo = null;
    try {
        [odoo] = await odooService.getSaleOrdersWithLines(envio.company_key, {
            ids: [envio.odoo_sale_order_id],
            days: null,
        });
    } catch (err) {
        throw errorDesdeOdoo(err, 'No pude leer la orden en Odoo para igualarla');
    }
    if (!odoo) throw httpError('No encontré la orden en Odoo', 404);
    if (ordenFacturada(odoo)) return { backorder: null, writes: [] };

    // Lo controlado tiene que haber salido: si no, igualar lo saca de la orden (nota 297)
    const faltan = controladoSinEntregar(envio.items, odoo);
    if (faltan.length) {
        console.warn(`⚠️ Saldar ${envio.odoo_order_name}: controlado sin entregar en Odoo`, JSON.stringify(faltan));
        throw httpError(mensajeControladoSinEntregar(faltan, odoo.name || envio.odoo_order_name), 409);
    }

    const plan = planIgualar(odoo);
    // Primero el pedido de pendientes: si algo falla después, al reintentar se reusa
    const backorder = plan.pendientes.length ? await asegurarBackorder(envio, plan) : null;
    try {
        // Sólo al subir (unidades extra) se pide no abastecer: si no, Odoo abre otro Recolectar
        // (nota 169). Al bajar, Odoo saca lo que sobra de un Recolectar que quedó abierto (nota 191).
        for (const w of plan.writes) {
            await odooService.writeSaleOrderLineQty(w.odoo_line_id, w.qty, envio.company_key,
                w.sube ? { sinAbastecer: true } : {});
        }
    } catch (err) {
        throw errorDesdeOdoo(err, `Odoo no pudo igualar las cantidades de ${envio.odoo_order_name || 'la orden'}`);
    }
    return { backorder, writes: plan.writes };
}

async function saldar(id, userId) {
    const envioId = Number(id);
    if (!Number.isInteger(envioId) || envioId <= 0) throw httpError('Pedido inválido', 400);
    return withSaldarLock(envioId, () => saldarLocked(envioId, userId));
}

async function saldarLocked(id, userId) {
    const envio = await obtener(id);
    if (envio.estado === 'saldado') return envio;
    if (envio.estado !== 'controlando') {
        throw httpError('El pedido tiene que estar en control para saldarlo', 409);
    }
    if (!envio.odoo_sale_order_id) throw httpError('Este pedido no tiene orden de Odoo', 400);

    const plan = previewSaldar(envio.items);
    // Se decide con los envíos de Odoo, no con el envío atado en la app (nota 191)
    let header = null;
    try {
        header = await odooService.getSaleOrderHeader(envio.odoo_sale_order_id, envio.company_key);
    } catch (err) {
        throw errorDesdeOdoo(err, 'No pude leer los envíos en Odoo');
    }
    const pickingYaValidado = clasificarEnvios(header?.pickings).envio1_hecho
        || envio.odoo_picking_state === 'done';

    let backorder = null;
    let salida = null;
    let igualadas = [];
    if (pickingYaValidado) {
        salida = await validarSalidaAlSaldar(envio, header);
        const cierre = await igualarYPendientes(envio);
        backorder = cierre.backorder;
        igualadas = cierre.writes;
    } else {
        const vivos = await odooService.getSaleOrdersWithLines(envio.company_key, {
            ids: [envio.odoo_sale_order_id],
            days: null,
        });
        const audit = auditarSaldar({ envio, odoo: vivos[0], plan });
        if (!audit.ok) throw httpError(audit.error, audit.statusCode || 409);

        for (const linea of audit.writes) {
            await odooService.writeSaleOrderLineQty(linea.odoo_line_id, linea.qty, envio.company_key);
        }

        if (plan.pendientes.length > 0) {
            backorder = await asegurarBackorder(envio, plan);
        }

        if (plan.cancela_original && !audit.alreadyCancelled) {
            await odooService.cancelSaleOrder(envio.odoo_sale_order_id, envio.company_key);
        }
    }

    await pool.query(
        `UPDATE pedido_envios
            SET estado = 'saldado',
                saldado_at = NOW(),
                saldado_by = $2,
                checked_by = COALESCE(checked_by, $2),
                checked_at = COALESCE(checked_at, NOW()),
                backorder_odoo_id = COALESCE($3, backorder_odoo_id),
                backorder_odoo_name = COALESCE($4, backorder_odoo_name),
                updated_at = NOW()
          WHERE id = $1`,
        [id, userId, backorder?.id || null, backorder?.name || null]
    );
    await logActividad(userId, 'SALDAR', id, {
        odoo_order: envio.odoo_order_name,
        backorder: backorder?.name || envio.backorder_odoo_name || null,
        queda: plan.queda.length,
        pendientes: plan.pendientes.length,
        cancelo: plan.cancela_original,
        odoo_salida: salida?.picking?.name || null,
        odoo_salida_backorder: salida?.backorder?.name || null,
        lineas_igualadas: igualadas.length,
    });
    const final = await obtener(id);
    return salida ? { ...final, odoo_salida: salida } : final;
}

module.exports = {
    ESTADOS,
    ensureSchema,
    clampQty,
    qtyEntera,
    tabDeEstado,
    normalizarCode,
    itemPorCodigo,
    itemParaEscaneo,
    previewSaldar,
    qtyCampoDeFase,
    topeDeFase,
    envio1Validado,
    refPendientes,
    ordenFacturada,
    ordenCobradaAparte,
    sqlFueraPorFacturaOPos,
    ordenEnviosYaHechos,
    clasificarEnvios,
    entregaParaCerrar,
    envio1HechoAnterior,
    validarSalidaAlSaldar,
    validarEnvio1AlTerminar,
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
    listar,
    obtener,
    ordenesBorradasEnOdoo,
    syncDesdeOdoo,
    cambiarEstado,
    marcarCotizacionEnviada,
    marcarPagoRecibido,
    condicionesListado,
    ordenListado,
    cancelarOrden,
    setQty,
    escanear,
    marcarFaltante,
    desarchivar,
    preview,
    saldar,
    igualarYPendientes,
    mensajeNadaParaEntregar,
    ETIQUETA_PENDIENTES,
    asegurarBackorder,
};
