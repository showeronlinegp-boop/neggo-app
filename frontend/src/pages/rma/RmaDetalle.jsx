import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import api from '../../api/client';
import { useTheme } from '../../theme/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import useIsMobile from '../../hooks/useIsMobile';
import Card from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Input from '../../components/common/Input';
import Modal from '../../components/common/Modal';
import ConfirmDialog from '../../components/common/ConfirmDialog';
import ProductThumb from '../../components/common/ProductThumb';
import * as Icon from '../../components/common/icons';
import { BuscarVenta, BuscarCompra, IngresosDelArticulo } from './BuscadoresComprobante';
import {
    ESTADO_RMA, MOTIVOS_RMA, RESOLUCIONES_RMA, ACCION_RMA, ROLES_ACCION,
    codigoCaso, fmtFecha, fmtFechaHora, fmtDias, labelDe, textoComprobante, estiloTextarea, estiloLabel,
} from './rmaUi';

// Detalle de un caso de garantía: los datos, la línea de avance y UNA sola acción grande según
// el estado (lo usa gente de mostrador: nunca todos los botones a la vez). Plan en docs/plan-rma.md.

const ACCION_EVENTO = {
    alta: 'Ingresó el producto',
    derivar: 'Se lo dio al proveedor',
    volvio: 'Volvió del proveedor',
    entregar: 'Se entregó al cliente',
    no_retirado: 'Marcado como no retirado',
    corregir: 'Corrigió el estado',
};

function Dato({ t, label, children, vacio = '—' }) {
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
            <span style={{ fontSize: t.font.size.xs, color: t.color.textMuted, textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: t.font.weight.semibold }}>{label}</span>
            <span style={{ fontSize: t.font.size.lg, color: children ? t.color.text : t.color.textFaint, overflowWrap: 'anywhere' }}>{children || vacio}</span>
        </div>
    );
}

/** Pasos de la línea de avance según el caso. */
function pasos(c) {
    const volvio = c.estado === 'rechazado' || c.resolucion === 'rechazado'
        ? { label: 'El proveedor no lo cubrió', tone: 'danger' }
        : { label: 'Volvió del proveedor', tone: 'success' };
    const orden = ['ingresado', 'en_proveedor', 'volvio', 'entregado'];
    const idx = { ingresado: 0, en_proveedor: 1, listo: 2, rechazado: 2, no_retirado: 2, entregado: 3 }[c.estado] ?? 0;
    const fechas = [c.created_at, c.derivado_at, c.recibido_at, c.entregado_at];
    const labels = ['Ingresó', 'Con el proveedor', volvio.label, 'Entregado al cliente'];
    return orden.map((k, i) => ({
        key: k, label: labels[i], fecha: i <= idx ? fechas[i] : null, hecho: i < idx || c.estado === 'entregado', actual: i === idx && c.estado !== 'entregado',
        tone: k === 'volvio' && i <= idx ? volvio.tone : null,
    }));
}

function Avance({ t, c }) {
    const lista = pasos(c);
    return (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
            {lista.map((p, i) => {
                const color = p.tone === 'danger' && (p.hecho || p.actual) ? t.color.danger : p.hecho ? t.color.success : p.actual ? t.color.primary : t.color.borderStrong;
                return (
                    <div key={p.key} style={{ display: 'flex', gap: 12 }}>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                            <div style={{
                                width: 22, height: 22, borderRadius: t.radius.full, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
                                border: `2px solid ${color}`, background: p.hecho ? color : t.color.surface, color: '#fff',
                            }}>
                                {p.hecho && <Icon.Check size={13} />}
                            </div>
                            {i < lista.length - 1 && <div style={{ width: 2, flex: 1, minHeight: 22, background: p.hecho ? color : t.color.border }} />}
                        </div>
                        <div style={{ paddingBottom: i < lista.length - 1 ? 14 : 0 }}>
                            <div style={{ fontSize: t.font.size.base, fontWeight: p.actual ? t.font.weight.semibold : t.font.weight.regular, color: p.hecho || p.actual ? t.color.text : t.color.textFaint }}>
                                {p.label}
                            </div>
                            {p.fecha && <div style={{ fontSize: t.font.size.xs, color: t.color.textMuted, ...t.numericStyle }}>{fmtFecha(p.fecha)}</div>}
                        </div>
                    </div>
                );
            })}
        </div>
    );
}

/** Campos del comprobante del cliente escrito a mano. */
function CamposComprobante({ t, v, set }) {
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: t.space[2] }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: t.space[2] }}>
                {[{ value: 'manual', label: 'Tengo el número' }, { value: 'sin_comprobante', label: 'No tiene comprobante' }].map((o) => (
                    <Button key={o.value} type="button" size="sm" variant={v.cliente_doc_tipo === o.value ? 'primary' : 'secondary'} onClick={() => set('cliente_doc_tipo', o.value)}>
                        {o.label}
                    </Button>
                ))}
            </div>
            {v.cliente_doc_tipo === 'manual' && (
                <div style={{ display: 'flex', gap: t.space[2], flexWrap: 'wrap' }}>
                    <Input placeholder="Ticket o factura" aria-label="Número de comprobante" value={v.cliente_doc_nombre || ''}
                        onChange={(e) => set('cliente_doc_nombre', e.target.value)} style={{ flex: 2, minWidth: 200 }} />
                    <Input type="date" aria-label="Fecha de compra" value={v.cliente_doc_fecha || ''}
                        onChange={(e) => set('cliente_doc_fecha', e.target.value)} style={{ flex: 1, minWidth: 150 }} />
                </div>
            )}
        </div>
    );
}

/** Proveedor (de la lista o escrito) + remito. */
function CamposProveedor({ t, v, set, proveedores }) {
    const otro = v.supplier_id === 'otro';
    const selectStyle = {
        height: t.layout.inputHeight, borderRadius: t.radius.sm, border: `1px solid ${t.color.borderStrong}`, padding: '0 10px',
        background: t.color.surface, color: t.color.text, fontFamily: t.font.family, fontSize: t.font.size.base, minWidth: 220, flex: 1,
    };
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: t.space[2] }}>
            <div style={{ display: 'flex', gap: t.space[2], flexWrap: 'wrap' }}>
                <select aria-label="Proveedor" value={v.supplier_id || ''} onChange={(e) => set('supplier_id', e.target.value)} style={selectStyle}>
                    <option value="">Elegí el proveedor…</option>
                    {proveedores.map((p) => <option key={p.id} value={String(p.id)}>{p.name}</option>)}
                    <option value="otro">Otro (lo escribo)</option>
                </select>
                {otro && (
                    <Input autoFocus placeholder="Nombre del proveedor" aria-label="Nombre del proveedor" value={v.proveedor_nombre || ''}
                        onChange={(e) => set('proveedor_nombre', e.target.value)} style={{ flex: 1, minWidth: 200 }} />
                )}
            </div>
            <div style={{ display: 'flex', gap: t.space[2], flexWrap: 'wrap' }}>
                <Input placeholder="Remito o factura de la compra (opcional)" aria-label="Remito del proveedor" value={v.proveedor_remito || ''}
                    onChange={(e) => set('proveedor_remito', e.target.value)} style={{ flex: 2, minWidth: 200 }} />
                <Input type="date" aria-label="Fecha de la compra al proveedor" value={v.proveedor_doc_fecha || ''}
                    onChange={(e) => set('proveedor_doc_fecha', e.target.value)} style={{ flex: 1, minWidth: 150 }} />
            </div>
        </div>
    );
}

/** Boleta del cliente: elegida de las ventas del artículo o cargada a mano. */
function SeccionComprobante({ t, c, v, setMany, set }) {
    if (v.modoDoc === 'lista') {
        return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <BuscarVenta company={c.company} productId={c.producto.odoo_product_id} partnerId={c.cliente.odoo_partner_id}
                    elegida={v.venta} onElegir={(venta) => setMany({ venta })} />
                <Button size="sm" variant="ghost" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => setMany({ modoDoc: 'manual', venta: null })}>
                    No está en la lista: lo cargo a mano
                </Button>
            </div>
        );
    }
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <CamposComprobante t={t} v={v} set={set} />
            <Button size="sm" variant="ghost" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => setMany({ modoDoc: 'lista' })}>
                Buscar en las ventas del artículo
            </Button>
        </div>
    );
}

/** Compra al proveedor: elegida de las compras e ingresos del artículo, o proveedor a mano. */
function SeccionProveedor({ t, c, v, setMany, set, proveedores, sugerir = false }) {
    if (v.modoProv === 'lista') {
        const fechaVenta = (v.modoDoc === 'lista' ? v.venta?.fecha : v.cliente_doc_fecha) || c.comprobante_cliente.fecha || null;
        return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <BuscarCompra company={c.company} productId={c.producto.odoo_product_id} fechaVenta={fechaVenta}
                    elegida={v.compra} onElegir={(compra) => setMany({ compra })} autoSugerir={sugerir && !v.compra} />
                {v.compra && (
                    <Input placeholder="Remito o factura del proveedor (opcional)" aria-label="Remito del proveedor" value={v.proveedor_remito || ''}
                        onChange={(e) => set('proveedor_remito', e.target.value)} />
                )}
                <Button size="sm" variant="ghost" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => setMany({ modoProv: 'manual', compra: null })}>
                    No está en la lista: elijo el proveedor a mano
                </Button>
            </div>
        );
    }
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <CamposProveedor t={t} v={v} set={set} proveedores={proveedores} />
            <Button size="sm" variant="ghost" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => setMany({ modoProv: 'lista' })}>
                Buscar en las compras del artículo
            </Button>
        </div>
    );
}

/** Boleta del cliente del formulario → API. */
function bodyComprobante(v) {
    if (v.modoDoc === 'lista') return v.venta ? { cliente_doc_tipo: v.venta.tipo, cliente_doc_odoo_id: v.venta.odoo_id } : {};
    if (!v.cliente_doc_tipo) return {};
    return { cliente_doc_tipo: v.cliente_doc_tipo, cliente_doc_nombre: v.cliente_doc_nombre, cliente_doc_fecha: v.cliente_doc_fecha };
}

/** Proveedor del formulario → API. Con una compra elegida, el proveedor lo completa el servidor. */
function bodyProveedor(v) {
    if (v.modoProv === 'lista') {
        if (!v.compra) return {};
        return { proveedor_doc_tipo: v.compra.tipo, proveedor_doc_ref_id: v.compra.ref_id, supplier_id: null, proveedor_nombre: null, proveedor_remito: v.proveedor_remito };
    }
    const comun = { proveedor_doc_tipo: 'manual', proveedor_remito: v.proveedor_remito, proveedor_doc_fecha: v.proveedor_doc_fecha };
    if (v.supplier_id === 'otro') return { ...comun, supplier_id: null, proveedor_nombre: v.proveedor_nombre };
    return { ...comun, supplier_id: v.supplier_id ? Number(v.supplier_id) : null };
}

const DOCS_ODOO = ['pos', 'venta'];
const COMPRAS_ELEGIDAS = ['compra_odoo', 'ingreso_app'];

function comprobanteListo(v) {
    if (v.modoDoc === 'lista') return !!v.venta;
    return !!v.cliente_doc_tipo && (v.cliente_doc_tipo !== 'manual' || !!(v.cliente_doc_nombre || '').trim());
}

function proveedorListo(v) {
    if (v.modoProv === 'lista') return !!v.compra;
    return (!!v.supplier_id && v.supplier_id !== 'otro') || (v.supplier_id === 'otro' && !!(v.proveedor_nombre || '').trim());
}

function valoresIniciales(c) {
    const doc = c.comprobante_cliente;
    const p = c.proveedor;
    return {
        modoDoc: doc.tipo && !DOCS_ODOO.includes(doc.tipo) ? 'manual' : 'lista',
        venta: DOCS_ODOO.includes(doc.tipo) ? { tipo: doc.tipo, odoo_id: doc.odoo_id, nombre: doc.nombre, fecha: doc.fecha, cliente: {} } : null,
        modoProv: p.doc_tipo === 'manual' || (!COMPRAS_ELEGIDAS.includes(p.doc_tipo) && p.nombre) ? 'manual' : 'lista',
        compra: COMPRAS_ELEGIDAS.includes(p.doc_tipo) ? { tipo: p.doc_tipo, ref_id: p.doc_ref_id, nombre: p.doc_nombre } : null,
        cliente_doc_tipo: DOCS_ODOO.includes(doc.tipo) ? '' : doc.tipo || '',
        cliente_doc_nombre: c.comprobante_cliente.nombre || '',
        cliente_doc_fecha: c.comprobante_cliente.fecha ? String(c.comprobante_cliente.fecha).slice(0, 10) : '',
        supplier_id: c.proveedor.supplier_id ? String(c.proveedor.supplier_id) : c.proveedor.nombre ? 'otro' : '',
        proveedor_nombre: c.proveedor.supplier_id ? '' : c.proveedor.nombre || '',
        proveedor_remito: c.proveedor.remito || '',
        proveedor_doc_fecha: c.proveedor.fecha ? String(c.proveedor.fecha).slice(0, 10) : '',
        numero_serie: c.numero_serie || '',
        cliente_telefono: c.cliente.telefono || '',
        motivo: c.motivo,
        motivo_detalle: c.motivo_detalle || '',
    };
}

function Pie({ onCancelar, onConfirmar, label, deshabilitado, trabajando, variant = 'primary' }) {
    return (
        <>
            <Button variant="ghost" type="button" onClick={onCancelar}>Cancelar</Button>
            <Button variant={variant} type="button" disabled={deshabilitado || trabajando} onClick={onConfirmar}>{trabajando ? 'Guardando…' : label}</Button>
        </>
    );
}

export default function RmaDetalle() {
    const { tokens: t } = useTheme();
    const { user } = useAuth();
    const { showToast } = useToast();
    const isMobile = useIsMobile();
    const navigate = useNavigate();
    const { id } = useParams();
    const [c, setC] = useState(null);
    const [error, setError] = useState(null);
    const [proveedores, setProveedores] = useState([]);
    const [modal, setModal] = useState(null); // derivar | volvio | entregar | no_retirado | corregir | editar | borrar
    const [form, setForm] = useState({});
    const [nota, setNota] = useState('');
    const [notaInterna, setNotaInterna] = useState('');
    const [trabajando, setTrabajando] = useState(false);
    const [errorModal, setErrorModal] = useState(null);

    const cargar = useCallback(async () => {
        const r = await api.get(`/rma/${id}`);
        if (!r.success) { setError(r.error || 'No se pudo leer el caso'); return; }
        setError(null);
        setC(r.data);
        setNotaInterna(r.data.nota || '');
    }, [id]);
    useEffect(() => { cargar(); }, [cargar]);
    useEffect(() => {
        api.get('/suppliers', { active: 'true' }).then((r) => { if (r.success) setProveedores(r.data || []); });
    }, []);

    const rol = user?.role;
    const puede = (accion) => (ROLES_ACCION[accion] || []).includes(rol);
    const set = (k, v) => setForm((x) => ({ ...x, [k]: v }));
    const setMany = (obj) => setForm((x) => ({ ...x, ...obj }));

    const abrir = (nombre) => {
        setForm(c ? valoresIniciales(c) : {});
        setNota('');
        setErrorModal(null);
        setModal(nombre);
    };

    const enviarAccion = async (accion, extra = {}) => {
        setTrabajando(true);
        setErrorModal(null);
        const r = await api.post(`/rma/${id}/accion`, { accion, nota, ...extra });
        setTrabajando(false);
        if (!r.success) { setErrorModal(r.error || 'No se pudo cambiar el estado'); return; }
        setModal(null);
        setC(r.data);
        setNotaInterna(r.data.nota || '');
        showToast(`Caso ${codigoCaso(r.data.id)}: ${ESTADO_RMA[r.data.estado]?.label || r.data.estado}`, 'success');
    };

    const derivar = () => enviarAccion('derivar', { ...bodyComprobante(form), ...bodyProveedor(form) });

    const descargarConstancia = async () => {
        setTrabajando(true);
        try {
            const res = await fetch(`/api/rma/${id}/constancia`, { headers: { Authorization: `Bearer ${api.getToken()}` } });
            if (!res.ok) {
                let msg = 'No se pudo armar la constancia';
                try { msg = (await res.json()).error || msg; } catch { /* no era JSON */ }
                throw new Error(msg);
            }
            const url = URL.createObjectURL(await res.blob());
            const a = document.createElement('a');
            a.href = url;
            a.download = `garantia-${String(id).padStart(4, '0')}.pdf`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 5000);
        } catch (err) {
            showToast(err.message, 'error');
        } finally {
            setTrabajando(false);
        }
    };

    const guardarDatos = async () => {
        setTrabajando(true);
        setErrorModal(null);
        const body = {
            ...bodyComprobante(form),
            ...bodyProveedor(form),
            numero_serie: form.numero_serie,
            cliente_telefono: form.cliente_telefono,
            motivo: form.motivo,
            motivo_detalle: form.motivo_detalle,
        };
        const r = await api.patch(`/rma/${id}`, body);
        setTrabajando(false);
        if (!r.success) { setErrorModal(r.error || 'No se pudieron guardar los datos'); return; }
        setModal(null);
        setC(r.data);
        showToast('Datos guardados', 'success');
    };

    const guardarNota = async () => {
        setTrabajando(true);
        const r = await api.patch(`/rma/${id}`, { nota: notaInterna });
        setTrabajando(false);
        if (!r.success) { showToast(r.error || 'No se pudo guardar la nota', 'error'); return; }
        setC(r.data);
        showToast('Nota guardada', 'success');
    };

    const borrar = async () => {
        const r = await api.del(`/rma/${id}`);
        setModal(null);
        if (!r.success) { showToast(r.error || 'No se pudo borrar el caso', 'error'); return; }
        showToast(`Caso ${codigoCaso(r.data.id)} borrado`, 'success');
        navigate('/rma');
    };

    const volver = (
        <Button variant="ghost" leftIcon={<Icon.ArrowLeft size={16} />} onClick={() => navigate('/rma')} style={{ marginBottom: 12, paddingLeft: 4 }}>
            Volver a la bandeja
        </Button>
    );
    const contenedor = { padding: isMobile ? 12 : `${t.layout.cardPadY}px ${t.layout.cardPadX}px`, maxWidth: 1200, margin: '0 auto', fontFamily: t.font.family };

    if (error) return <div style={contenedor}>{volver}<Card><div style={{ padding: 40, textAlign: 'center', color: t.color.danger }}>{error}</div></Card></div>;
    if (!c) return <div style={contenedor}>{volver}<Card><div style={{ padding: 40, textAlign: 'center', color: t.color.textMuted }}>Cargando…</div></Card></div>;

    const est = ESTADO_RMA[c.estado] || { label: c.estado, tone: 'muted', ayuda: '' };
    const principal = c.accion_principal;
    const puedePrincipal = principal && puede(principal);
    const cerrado = c.estado === 'entregado';
    const resolucion = c.resolucion ? labelDe(RESOLUCIONES_RMA, c.resolucion) : null;
    const motivo = [labelDe(MOTIVOS_RMA, c.motivo), c.motivo_detalle].filter(Boolean).join(': ');
    const proveedorTexto = c.proveedor.nombre
        ? [c.proveedor.nombre, c.proveedor.doc_nombre, c.proveedor.remito, c.proveedor.fecha ? fmtFecha(c.proveedor.fecha) : null].filter(Boolean).join(' · ')
        : null;

    const derivarListo = comprobanteListo(form) && proveedorListo(form);

    const lbl = estiloLabel(t);

    return (
        <div style={contenedor}>
            {volver}

            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16, marginBottom: 20 }}>
                <div style={{ display: 'flex', gap: 16, alignItems: 'center', minWidth: 0 }}>
                    <ProductThumb imageUrl={c.producto.image_url} size={isMobile ? 56 : 72} />
                    <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: t.font.size.sm, color: t.color.textMuted, ...t.numericStyle }}>
                            Caso {codigoCaso(c.id)} · {c.company === 'preventas' ? 'Precompras' : 'Neggo'}
                        </div>
                        <h1 style={{ margin: '2px 0', fontSize: isMobile ? 20 : t.font.size.xl, fontWeight: t.font.weight.semibold, color: t.color.text, letterSpacing: '-0.01em' }}>
                            {c.cantidad > 1 && <span style={t.numericStyle}>{c.cantidad} × </span>}{c.producto.nombre}
                        </h1>
                        <div style={{ fontFamily: t.font.mono, fontSize: t.font.size.xs, color: t.color.textMuted }}>
                            {c.producto.codigo || 'Sin código'}{c.producto.activo === false ? ' · archivado en Odoo' : ''}
                        </div>
                        <div style={{ fontSize: t.font.size.base, color: t.color.text, marginTop: 4 }}>
                            {c.cliente.nombre}{c.cliente.telefono ? <span style={{ color: t.color.textMuted }}> · {c.cliente.telefono}</span> : null}
                        </div>
                    </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: isMobile ? 'flex-start' : 'flex-end', gap: 10 }}>
                    <Badge tone={est.tone} style={{ fontSize: t.font.size.base, padding: '6px 14px' }}>{est.label}</Badge>
                    <Button size="sm" variant="secondary" leftIcon={<Icon.Download size={14} />} disabled={trabajando} onClick={descargarConstancia}>
                        Constancia para el cliente
                    </Button>
                </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'minmax(0, 1.5fr) minmax(300px, 1fr)', gap: 20, alignItems: 'start' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 20, order: isMobile ? 2 : 1 }}>
                    <Card>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                            <span style={{ fontSize: t.font.size.lg, fontWeight: t.font.weight.semibold, color: t.color.text }}>Datos del caso</span>
                            {!cerrado && <Button size="sm" variant="secondary" leftIcon={<Icon.Edit2 size={14} />} onClick={() => abrir('editar')}>Editar</Button>}
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 18 }}>
                            <Dato t={t} label="Comprobante del cliente" vacio="Sin cargar">{textoComprobante(c.comprobante_cliente)}</Dato>
                            <Dato t={t} label="Proveedor" vacio="Todavía no se le dio">{proveedorTexto}</Dato>
                            <Dato t={t} label="Qué le pasa">{motivo}</Dato>
                            <Dato t={t} label="N.º de serie">{c.numero_serie}</Dato>
                            {resolucion && <Dato t={t} label="Qué hizo el proveedor">{resolucion}</Dato>}
                            <Dato t={t} label="Ingresó">{[fmtFecha(c.created_at), c.creado_por ? `cargó ${c.creado_por}` : null].filter(Boolean).join(' · ')}</Dato>
                        </div>
                    </Card>

                    <Card>
                        <span style={{ ...lbl, fontSize: t.font.size.lg, fontWeight: t.font.weight.semibold, marginBottom: 4 }}>Boletas en las que entró</span>
                        <div style={{ fontSize: t.font.size.sm, color: t.color.textMuted, marginBottom: 4 }}>
                            Ingresos de mercadería de este artículo, confirmados o no, y órdenes de compra de Odoo.
                        </div>
                        <IngresosDelArticulo company={c.company} productId={c.producto.odoo_product_id}
                            fechaVenta={c.comprobante_cliente.fecha ? String(c.comprobante_cliente.fecha).slice(0, 10) : null} />
                    </Card>

                    <Card>
                        <span style={{ ...lbl, fontSize: t.font.size.lg, fontWeight: t.font.weight.semibold, marginBottom: 10 }}>Nota interna</span>
                        <textarea aria-label="Nota interna" value={notaInterna} onChange={(e) => setNotaInterna(e.target.value)}
                            placeholder="Lo que haga falta recordar del caso" style={estiloTextarea(t)} />
                        {notaInterna !== (c.nota || '') && (
                            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                                <Button size="sm" variant="ghost" onClick={() => setNotaInterna(c.nota || '')}>Descartar</Button>
                                <Button size="sm" variant="primary" disabled={trabajando} onClick={guardarNota}>Guardar nota</Button>
                            </div>
                        )}
                    </Card>

                    <Card>
                        <span style={{ ...lbl, fontSize: t.font.size.lg, fontWeight: t.font.weight.semibold, marginBottom: 12 }}>Historial</span>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                            {(c.eventos || []).slice().reverse().map((e) => (
                                <div key={e.id} style={{ display: 'flex', flexDirection: 'column', gap: 2, paddingBottom: 10, borderBottom: `1px solid ${t.color.border}` }}>
                                    <div style={{ fontSize: t.font.size.base, color: t.color.text }}>
                                        {ACCION_EVENTO[e.accion] || e.accion}
                                        {e.accion === 'corregir' && <span style={{ color: t.color.textMuted }}> → {ESTADO_RMA[e.estado_hasta]?.label || e.estado_hasta}</span>}
                                    </div>
                                    <div style={{ fontSize: t.font.size.xs, color: t.color.textMuted, ...t.numericStyle }}>
                                        {[fmtFechaHora(e.created_at), e.usuario].filter(Boolean).join(' · ')}
                                    </div>
                                    {e.nota && <div style={{ fontSize: t.font.size.sm, color: t.color.textMuted, fontStyle: 'italic' }}>{e.nota}</div>}
                                </div>
                            ))}
                        </div>
                    </Card>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 20, order: isMobile ? 1 : 2 }}>
                    <Card>
                        <span style={{ ...lbl, fontSize: t.font.size.lg, fontWeight: t.font.weight.semibold, marginBottom: 14 }}>Avance</span>
                        <Avance t={t} c={c} />
                        <div style={{ fontSize: t.font.size.sm, color: t.color.textMuted, margin: '16px 0', lineHeight: 1.45 }}>
                            {est.ayuda}{!cerrado && c.dias_en_estado > 0 ? ` Hace ${fmtDias(c.dias_en_estado)}.` : ''}
                        </div>
                        {principal && (
                            <Button variant={c.estado === 'rechazado' ? 'secondary' : 'primary'} disabled={!puedePrincipal} onClick={() => abrir(principal)}
                                style={{ width: '100%', height: 56, fontSize: t.font.size.lg, fontWeight: t.font.weight.semibold }}>
                                {c.estado === 'rechazado' ? 'Devolverlo al cliente sin arreglo' : ACCION_RMA[principal]}
                            </Button>
                        )}
                        {principal && !puedePrincipal && (
                            <div style={{ fontSize: t.font.size.sm, color: t.color.textMuted, marginTop: 8, textAlign: 'center' }}>Este paso lo hace el encargado.</div>
                        )}
                        {c.puede_no_retirado && puede('no_retirado') && (
                            <Button variant="ghost" onClick={() => abrir('no_retirado')} style={{ width: '100%', marginTop: 8 }}>
                                Marcar como no retirado
                            </Button>
                        )}
                        {cerrado && (
                            <div style={{ fontSize: t.font.size.base, color: t.color.success, textAlign: 'center', fontWeight: t.font.weight.semibold }}>
                                Caso cerrado el {fmtFecha(c.entregado_at)}
                            </div>
                        )}
                    </Card>

                    {rol === 'admin' && (
                        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                            {c.estado !== 'ingresado' && <Button size="sm" variant="ghost" onClick={() => abrir('corregir')}>Corregir estado</Button>}
                            {c.estado === 'ingresado' && <Button size="sm" variant="ghost" leftIcon={<Icon.Trash2 size={14} />} onClick={() => setModal('borrar')}>Borrar caso</Button>}
                        </div>
                    )}
                </div>
            </div>

            {/* Dárselo al proveedor */}
            <Modal open={modal === 'derivar'} onClose={() => setModal(null)} title="Dárselo al proveedor" subtitle={c.producto.nombre} width={600}
                footer={<Pie onCancelar={() => setModal(null)} onConfirmar={derivar} label="Ya se lo di al proveedor" deshabilitado={!derivarListo} trabajando={trabajando} />}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                    <div>
                        <span style={lbl}>Comprobante de compra del cliente</span>
                        <SeccionComprobante t={t} c={c} v={form} set={set} setMany={setMany} />
                    </div>
                    <div>
                        <span style={lbl}>Proveedor al que se lo das</span>
                        <SeccionProveedor t={t} c={c} v={form} set={set} setMany={setMany} proveedores={proveedores} sugerir />
                    </div>
                    <div>
                        <span style={lbl}>Nota (opcional)</span>
                        <textarea aria-label="Nota" value={nota} onChange={(e) => setNota(e.target.value)} style={{ ...estiloTextarea(t), minHeight: 56 }}
                            placeholder="Ej.: se lo llevó el viajante el martes" />
                    </div>
                    {errorModal && <div style={{ color: t.color.danger, fontSize: t.font.size.sm }}>{errorModal}</div>}
                </div>
            </Modal>

            {/* Volvió del proveedor */}
            <Modal open={modal === 'volvio'} onClose={() => setModal(null)} title="Volvió del proveedor" subtitle={`¿Qué hizo ${c.proveedor.nombre || 'el proveedor'}?`} width={560}
                footer={<Pie onCancelar={() => setModal(null)} onConfirmar={() => enviarAccion('volvio', { resolucion: form.resolucion })} label="Guardar"
                    deshabilitado={!form.resolucion || (form.resolucion === 'rechazado' && !nota.trim())} trabajando={trabajando} />}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 10 }}>
                        {RESOLUCIONES_RMA.map((r) => (
                            <Button key={r.value} type="button" variant={form.resolucion === r.value ? (r.value === 'rechazado' ? 'danger' : 'primary') : 'secondary'}
                                onClick={() => set('resolucion', r.value)} style={{ height: 52, fontSize: t.font.size.lg }}>
                                {r.label}
                            </Button>
                        ))}
                    </div>
                    <div>
                        <span style={lbl}>{form.resolucion === 'rechazado' ? '¿Por qué no lo cubrió?' : 'Nota (opcional)'}</span>
                        <textarea aria-label="Nota" value={nota} onChange={(e) => setNota(e.target.value)} style={{ ...estiloTextarea(t), minHeight: 56 }}
                            placeholder={form.resolucion === 'rechazado' ? 'Ej.: dice que es mal uso, tiene un golpe' : ''} />
                    </div>
                    {errorModal && <div style={{ color: t.color.danger, fontSize: t.font.size.sm }}>{errorModal}</div>}
                </div>
            </Modal>

            {/* Entregar, no retirado y corregir: confirmación con nota */}
            {['entregar', 'no_retirado', 'corregir'].map((accion) => {
                const textos = {
                    entregar: {
                        titulo: c.estado === 'rechazado' ? 'Devolverlo al cliente sin arreglo' : 'Entregar al cliente',
                        texto: `¿${c.cliente.nombre} ya se llevó el producto? Esto cierra el caso.`,
                        boton: 'Sí, ya lo retiró', nota: 'Nota (opcional)',
                    },
                    no_retirado: {
                        titulo: 'Marcar como no retirado', texto: `Pasaron ${fmtDias(c.dias_en_estado)} y ${c.cliente.nombre} no lo vino a buscar. El producto queda en el depósito y se puede entregar más adelante.`,
                        boton: 'Marcar no retirado', nota: 'Nota (opcional)',
                    },
                    corregir: {
                        titulo: 'Corregir estado', texto: 'Vuelve el caso al paso anterior. Usalo solo si se marcó algo por error.',
                        boton: 'Volver al paso anterior', nota: '¿Qué se marcó mal?',
                    },
                }[accion];
                const notaObligatoria = accion === 'corregir';
                return (
                    <Modal key={accion} open={modal === accion} onClose={() => setModal(null)} title={textos.titulo} width={500}
                        footer={<Pie onCancelar={() => setModal(null)} onConfirmar={() => enviarAccion(accion)} label={textos.boton}
                            deshabilitado={notaObligatoria && !nota.trim()} trabajando={trabajando} variant={accion === 'corregir' ? 'danger' : 'primary'} />}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                            <div style={{ fontSize: t.font.size.lg, color: t.color.text, lineHeight: 1.45 }}>{textos.texto}</div>
                            <div>
                                <span style={lbl}>{textos.nota}</span>
                                <textarea aria-label="Nota" value={nota} onChange={(e) => setNota(e.target.value)} style={{ ...estiloTextarea(t), minHeight: 56 }} />
                            </div>
                            {errorModal && <div style={{ color: t.color.danger, fontSize: t.font.size.sm }}>{errorModal}</div>}
                        </div>
                    </Modal>
                );
            })}

            {/* Editar datos */}
            <Modal open={modal === 'editar'} onClose={() => setModal(null)} title="Editar datos del caso" width={620}
                footer={<Pie onCancelar={() => setModal(null)} onConfirmar={guardarDatos} label="Guardar"
                    deshabilitado={(form.modoDoc === 'manual' && form.cliente_doc_tipo === 'manual' && !(form.cliente_doc_nombre || '').trim()) || (form.motivo === 'otro' && !(form.motivo_detalle || '').trim())}
                    trabajando={trabajando} />}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                    <div>
                        <span style={lbl}>Comprobante de compra del cliente</span>
                        <SeccionComprobante t={t} c={c} v={form} set={set} setMany={setMany} />
                    </div>
                    <div>
                        <span style={lbl}>Proveedor</span>
                        <SeccionProveedor t={t} c={c} v={form} set={set} setMany={setMany} proveedores={proveedores} />
                    </div>
                    <div>
                        <span style={lbl}>Qué le pasa</span>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                            {MOTIVOS_RMA.map((m) => (
                                <Button key={m.value} type="button" size="sm" variant={form.motivo === m.value ? 'primary' : 'secondary'} onClick={() => set('motivo', m.value)}>
                                    {m.label}
                                </Button>
                            ))}
                        </div>
                        <textarea aria-label="Detalle del problema" value={form.motivo_detalle || ''} onChange={(e) => set('motivo_detalle', e.target.value)}
                            style={{ ...estiloTextarea(t), minHeight: 56, marginTop: 8 }} placeholder="Detalle" />
                    </div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <Input placeholder="N.º de serie" aria-label="Número de serie" value={form.numero_serie || ''}
                            onChange={(e) => set('numero_serie', e.target.value)} style={{ flex: 1, minWidth: 180 }} />
                        <Input placeholder="Teléfono del cliente" aria-label="Teléfono del cliente" inputMode="tel" value={form.cliente_telefono || ''}
                            onChange={(e) => set('cliente_telefono', e.target.value)} style={{ flex: 1, minWidth: 180 }} />
                    </div>
                    {errorModal && <div style={{ color: t.color.danger, fontSize: t.font.size.sm }}>{errorModal}</div>}
                </div>
            </Modal>

            <ConfirmDialog isOpen={modal === 'borrar'} onClose={() => setModal(null)} onConfirm={borrar} danger
                title="Borrar caso" confirmLabel="Borrar"
                message={`Se borra el caso ${codigoCaso(c.id)} (${c.producto.nombre}). Usalo solo si se cargó por error.`} />
        </div>
    );
}
