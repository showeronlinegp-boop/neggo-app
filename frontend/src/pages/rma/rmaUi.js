// Textos y colores compartidos del módulo de garantías (RMA, docs/plan-rma.md)

export const ESTADO_RMA = {
    ingresado:    { label: 'Ingresado',            tone: 'muted',   ayuda: 'Lo tenemos nosotros: todavía no se le dio al proveedor.' },
    en_proveedor: { label: 'Con el proveedor',     tone: 'warn',    ayuda: 'Se le dio al proveedor: esperamos que lo devuelva.' },
    listo:        { label: 'Listo para entregar',  tone: 'primary', ayuda: 'Volvió del proveedor: avisale al cliente que lo pase a buscar.' },
    rechazado:    { label: 'Rechazado',            tone: 'danger',  ayuda: 'El proveedor no lo cubrió: se le devuelve al cliente sin arreglo.' },
    no_retirado:  { label: 'No retirado',          tone: 'accent',  ayuda: 'Pasaron 30 días y el cliente no vino a buscarlo.' },
    entregado:    { label: 'Entregado',            tone: 'success', ayuda: 'El cliente lo retiró. Caso cerrado.' },
};

// Chips de la bandeja (el valor es el grupo que entiende GET /api/rma)
export const FILTROS_RMA = [
    { value: 'abiertos',     label: 'Abiertos' },
    { value: 'ingresado',    label: 'Para dar al proveedor' },
    { value: 'en_proveedor', label: 'Con el proveedor' },
    { value: 'listo',        label: 'Para entregar' },
    { value: 'rechazado',    label: 'Rechazados' },
    { value: 'no_retirado',  label: 'No retirados' },
    { value: 'entregado',    label: 'Entregados' },
];

export const MOTIVOS_RMA = [
    { value: 'no_enciende', label: 'No enciende' },
    { value: 'falla',       label: 'Anda mal' },
    { value: 'roto',        label: 'Está roto' },
    { value: 'incompleto',  label: 'Le falta algo' },
    { value: 'otro',        label: 'Otro' },
];

export const RESOLUCIONES_RMA = [
    { value: 'reparado',     label: 'Lo arregló',          tone: 'success' },
    { value: 'cambiado',     label: 'Lo cambió por otro',  tone: 'success' },
    { value: 'nota_credito', label: 'Hizo nota de crédito', tone: 'primary' },
    { value: 'rechazado',    label: 'No lo cubrió',        tone: 'danger' },
];

export const EMPRESAS_RMA = [
    { value: 'neggo',     label: 'Neggo' },
    { value: 'preventas', label: 'Precompras' },
];

export const ACCION_RMA = {
    derivar:  'Dárselo al proveedor',
    volvio:   'Volvió del proveedor',
    entregar: 'Entregar al cliente',
};

// Quién puede hacer cada paso (igual que backend/services/rmaCasos.js)
export const ROLES_ACCION = {
    derivar: ['admin', 'operador'],
    volvio: ['admin', 'operador'],
    entregar: ['admin', 'operador', 'vendedor'],
    no_retirado: ['admin', 'operador', 'vendedor'],
    corregir: ['admin'],
};

export function labelDe(lista, value) {
    return (lista.find((x) => x.value === value) || {}).label || value || '';
}

export function codigoCaso(id) {
    return `#${String(id).padStart(4, '0')}`;
}

/** '2026-11-26' o ISO → '26/11/2026' */
export function fmtFecha(v) {
    if (!v) return '';
    const s = String(v);
    const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T12:00:00`) : new Date(s);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function fmtFechaHora(v) {
    if (!v) return '';
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function fmtDias(n) {
    if (!n) return 'hoy';
    return n === 1 ? '1 día' : `${n} días`;
}

/** Texto corto del comprobante del cliente. */
export function textoComprobante(doc) {
    if (!doc || !doc.tipo) return null;
    if (doc.tipo === 'sin_comprobante') return 'Sin comprobante';
    return [doc.nombre, doc.fecha ? fmtFecha(doc.fecha) : null].filter(Boolean).join(' · ');
}

/** Estilo común de los <textarea> del módulo. */
export function estiloTextarea(t) {
    return {
        width: '100%', boxSizing: 'border-box', minHeight: 72, resize: 'vertical',
        padding: '8px 12px', borderRadius: t.radius.sm, border: `1px solid ${t.color.borderStrong}`,
        background: t.color.surface, color: t.color.text, fontFamily: t.font.family, fontSize: t.font.size.base,
        lineHeight: 1.45, outline: 'none',
    };
}

export function estiloLabel(t) {
    return { display: 'block', fontSize: t.font.size.sm, fontWeight: t.font.weight.medium, color: t.color.text, marginBottom: 6 };
}
