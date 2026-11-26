// Reglas de los casos de garantía (módulo RMA, docs/plan-rma.md). Sin base ni Odoo: se prueba aislado.
// Estados: ingresado → en_proveedor → listo | rechazado → entregado; listo/rechazado → no_retirado (30 días).

const COMPANIES = ['neggo', 'preventas'];
const ESTADOS = ['ingresado', 'en_proveedor', 'listo', 'rechazado', 'no_retirado', 'entregado'];
const MOTIVOS = ['no_enciende', 'falla', 'roto', 'incompleto', 'otro'];
const RESOLUCIONES = ['reparado', 'cambiado', 'nota_credito', 'rechazado'];
// En la fase 1 el comprobante del cliente se escribe a mano (pos/venta llegan con el buscador de Odoo)
const DOCS_CLIENTE_MANUALES = ['manual', 'sin_comprobante'];
const DIAS_NO_RETIRADO = 30;

// Qué rol puede hacer cada acción y desde qué estado
const ACCIONES = {
    derivar:     { desde: ['ingresado'], roles: ['admin', 'operador'] },
    volvio:      { desde: ['en_proveedor'], roles: ['admin', 'operador'] },
    entregar:    { desde: ['listo', 'rechazado', 'no_retirado'], roles: ['admin', 'operador', 'vendedor'] },
    no_retirado: { desde: ['listo', 'rechazado'], roles: ['admin', 'operador', 'vendedor'] },
    corregir:    { desde: ['en_proveedor', 'listo', 'rechazado', 'no_retirado', 'entregado'], roles: ['admin'] },
};

// Estado anterior "normal" por si el historial no lo tiene (corregir)
const ANTERIOR = { en_proveedor: 'ingresado', listo: 'en_proveedor', rechazado: 'en_proveedor', no_retirado: 'listo', entregado: 'listo' };

function texto(v, max) {
    if (v === undefined || v === null) return null;
    const s = String(v).replace(/\s+/g, ' ').trim();
    return s ? s.slice(0, max) : null;
}

function textoLargo(v, max) {
    if (v === undefined || v === null) return null;
    const s = String(v).trim();
    return s ? s.slice(0, max) : null;
}

function entero(v) {
    if (v === undefined || v === null || v === '') return null;
    const n = Number(v);
    return Number.isInteger(n) && n > 0 ? n : NaN;
}

/** 'YYYY-MM-DD' válida o null; NaN si vino algo que no es fecha. */
function fecha(v) {
    if (v === undefined || v === null || v === '') return null;
    const s = String(v).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return NaN;
    const d = new Date(`${s}T12:00:00Z`);
    return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? NaN : s;
}

/** Comprobante del cliente escrito a mano: { cliente_doc_tipo, cliente_doc_nombre, cliente_doc_fecha }. */
function docCliente(body) {
    if (!('cliente_doc_tipo' in body)) return { value: {} };
    const tipo = body.cliente_doc_tipo || null;
    if (tipo === null) return { value: { cliente_doc_tipo: null, cliente_doc_nombre: null, cliente_doc_fecha: null, cliente_doc_odoo_id: null } };
    if (!DOCS_CLIENTE_MANUALES.includes(tipo)) return { error: 'Tipo de comprobante inválido' };
    if (tipo === 'sin_comprobante') {
        return { value: { cliente_doc_tipo: tipo, cliente_doc_nombre: null, cliente_doc_fecha: null, cliente_doc_odoo_id: null } };
    }
    const nombre = texto(body.cliente_doc_nombre, 100);
    if (!nombre) return { error: 'Escribí el número del ticket o la factura' };
    const f = fecha(body.cliente_doc_fecha);
    if (Number.isNaN(f)) return { error: 'La fecha de compra no es válida' };
    return { value: { cliente_doc_tipo: tipo, cliente_doc_nombre: nombre, cliente_doc_fecha: f, cliente_doc_odoo_id: null } };
}

/** Proveedor y su comprobante: { supplier_id?, proveedor_nombre?, proveedor_remito?, proveedor_doc_fecha? }. */
function proveedor(body) {
    const value = {};
    if ('supplier_id' in body || 'proveedor_nombre' in body) {
        const sid = entero(body.supplier_id);
        if (Number.isNaN(sid)) return { error: 'Proveedor inválido' };
        value.supplier_id = sid;
        value.proveedor_nombre = sid ? null : texto(body.proveedor_nombre, 200); // con supplier_id el nombre lo pone el servicio
    }
    if ('proveedor_remito' in body) value.proveedor_remito = texto(body.proveedor_remito, 100);
    if ('proveedor_doc_fecha' in body) {
        const f = fecha(body.proveedor_doc_fecha);
        if (Number.isNaN(f)) return { error: 'La fecha de la compra al proveedor no es válida' };
        value.proveedor_doc_fecha = f;
    }
    if ('proveedor_remito' in value || 'proveedor_doc_fecha' in value) {
        value.proveedor_doc_tipo = value.proveedor_remito || value.proveedor_doc_fecha ? 'manual' : null;
    }
    return { value };
}

/** Alta. El nombre y el código del producto los completa el servicio desde el catálogo. */
function validarAlta(body = {}) {
    const company = body.company || 'neggo';
    if (!COMPANIES.includes(company)) return { error: 'Elegí quién lo vendió: Neggo o Precompras' };
    const partner = entero(body.odoo_partner_id);
    if (Number.isNaN(partner)) return { error: 'Cliente inválido' };
    const cliente = texto(body.cliente_nombre, 255);
    if (!cliente) return { error: 'Falta el nombre del cliente' };
    const producto = entero(body.odoo_product_id);
    if (!producto) return { error: 'Elegí el producto' };
    const cantidad = body.cantidad === undefined || body.cantidad === '' ? 1 : entero(body.cantidad);
    if (!cantidad) return { error: 'La cantidad tiene que ser un número entero mayor a cero' };
    if (!MOTIVOS.includes(body.motivo)) return { error: 'Elegí el motivo' };
    const detalle = textoLargo(body.motivo_detalle, 1000);
    if (body.motivo === 'otro' && !detalle) return { error: 'Contá qué le pasa al producto' };
    const doc = docCliente(body);
    if (doc.error) return { error: doc.error };
    return {
        value: {
            company,
            odoo_partner_id: partner,
            cliente_nombre: cliente,
            cliente_telefono: texto(body.cliente_telefono, 50),
            odoo_product_id: producto,
            cantidad,
            numero_serie: texto(body.numero_serie, 100),
            motivo: body.motivo,
            motivo_detalle: detalle,
            nota: textoLargo(body.nota, 2000),
            ...doc.value,
        },
    };
}

/** Edición de datos (no cambia el estado). Un caso entregado solo deja cambiar la nota. */
function validarEdicion(estado, body = {}) {
    const value = {};
    if ('nota' in body) value.nota = textoLargo(body.nota, 2000);
    if (estado === 'entregado') {
        if (Object.keys(body).some((k) => k !== 'nota')) return { error: 'El caso ya está cerrado: solo se puede cambiar la nota' };
        if (!('nota' in body)) return { error: 'No hay nada para cambiar' };
        return { value };
    }
    if ('cliente_nombre' in body) {
        const c = texto(body.cliente_nombre, 255);
        if (!c) return { error: 'Falta el nombre del cliente' };
        value.cliente_nombre = c;
    }
    if ('cliente_telefono' in body) value.cliente_telefono = texto(body.cliente_telefono, 50);
    if ('numero_serie' in body) value.numero_serie = texto(body.numero_serie, 100);
    if ('cantidad' in body) {
        const n = entero(body.cantidad);
        if (!n) return { error: 'La cantidad tiene que ser un número entero mayor a cero' };
        value.cantidad = n;
    }
    if ('motivo' in body) {
        if (!MOTIVOS.includes(body.motivo)) return { error: 'Motivo inválido' };
        value.motivo = body.motivo;
    }
    if ('motivo_detalle' in body) value.motivo_detalle = textoLargo(body.motivo_detalle, 1000);
    const doc = docCliente(body);
    if (doc.error) return { error: doc.error };
    Object.assign(value, doc.value);
    const prov = proveedor(body);
    if (prov.error) return { error: prov.error };
    Object.assign(value, prov.value);
    if (!Object.keys(value).length) return { error: 'No hay nada para cambiar' };
    return { value };
}

function diasDesde(iso, ahora = new Date()) {
    if (!iso) return 0;
    return Math.floor((ahora.getTime() - new Date(iso).getTime()) / 86400000);
}

/**
 * Acción sobre un caso → { value: { estado, campos, nota } } o { error, status }.
 * caso: fila actual. anterior: estado previo según el historial (solo para corregir).
 * campos: columnas a escribir además de estado/estado_at.
 */
function validarAccion(caso, accion, body = {}, rol, { ahora = new Date(), anterior = null } = {}) {
    const regla = ACCIONES[accion];
    if (!regla) return { error: 'Acción inválida', status: 422 };
    if (!regla.roles.includes(rol)) return { error: 'Tu usuario no puede hacer este paso', status: 403 };
    if (!regla.desde.includes(caso.estado)) return { error: 'El caso ya cambió de estado: recargá la página', status: 409 };
    const nota = textoLargo(body.nota, 2000);

    if (accion === 'derivar') {
        const doc = docCliente(body);
        if (doc.error) return { error: doc.error, status: 422 };
        const docTipo = 'cliente_doc_tipo' in doc.value ? doc.value.cliente_doc_tipo : caso.cliente_doc_tipo;
        if (!docTipo) return { error: 'Antes de derivarlo cargá el comprobante del cliente (o marcá «Sin comprobante»)', status: 422 };
        const prov = proveedor(body);
        if (prov.error) return { error: prov.error, status: 422 };
        const sid = 'supplier_id' in prov.value ? prov.value.supplier_id : caso.supplier_id;
        const pnombre = 'proveedor_nombre' in prov.value ? prov.value.proveedor_nombre : caso.proveedor_nombre;
        if (!sid && !pnombre) return { error: 'Elegí a qué proveedor se lo das', status: 422 };
        return { value: { estado: 'en_proveedor', campos: { ...doc.value, ...prov.value, derivado_at: ahora }, nota } };
    }

    if (accion === 'volvio') {
        if (!RESOLUCIONES.includes(body.resolucion)) return { error: 'Elegí qué hizo el proveedor', status: 422 };
        if (body.resolucion === 'rechazado' && !nota) return { error: 'Anotá por qué lo rechazó el proveedor', status: 422 };
        const estado = body.resolucion === 'rechazado' ? 'rechazado' : 'listo';
        return { value: { estado, campos: { resolucion: body.resolucion, recibido_at: ahora }, nota } };
    }

    if (accion === 'entregar') {
        return { value: { estado: 'entregado', campos: { entregado_at: ahora }, nota } };
    }

    if (accion === 'no_retirado') {
        const dias = diasDesde(caso.estado_at, ahora);
        if (dias < DIAS_NO_RETIRADO) {
            return { error: `Se marca como no retirado a los ${DIAS_NO_RETIRADO} días de que quedó listo (van ${dias})`, status: 422 };
        }
        return { value: { estado: 'no_retirado', campos: {}, nota } };
    }

    // corregir: vuelve al estado anterior y borra las fechas del paso que se deshace
    if (!nota) return { error: 'Anotá por qué corregís el estado', status: 422 };
    const destino = anterior && ESTADOS.includes(anterior) && anterior !== caso.estado ? anterior : ANTERIOR[caso.estado];
    const campos = {};
    if (caso.estado === 'entregado') campos.entregado_at = null;
    if (destino === 'en_proveedor') Object.assign(campos, { resolucion: null, recibido_at: null });
    if (destino === 'ingresado') Object.assign(campos, { derivado_at: null, resolucion: null, recibido_at: null });
    return { value: { estado: destino, campos, nota } };
}

/** Qué acción principal muestra el detalle según el estado (una sola, bien grande). */
function accionPrincipal(estado) {
    return {
        ingresado: 'derivar',
        en_proveedor: 'volvio',
        listo: 'entregar',
        rechazado: 'entregar',
        no_retirado: 'entregar',
    }[estado] || null;
}

module.exports = {
    COMPANIES, ESTADOS, MOTIVOS, RESOLUCIONES, ACCIONES, DIAS_NO_RETIRADO,
    fecha, validarAlta, validarEdicion, validarAccion, accionPrincipal, diasDesde,
};
