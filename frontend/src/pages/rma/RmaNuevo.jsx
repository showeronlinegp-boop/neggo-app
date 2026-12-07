import { useEffect, useState } from 'react';
import api from '../../api/client';
import { useTheme } from '../../theme/ThemeContext';
import Modal from '../../components/common/Modal';
import Button from '../../components/common/Button';
import Input from '../../components/common/Input';
import ProductThumb from '../../components/common/ProductThumb';
import * as Icon from '../../components/common/icons';
import { BuscarVenta } from './BuscadoresComprobante';
import { EMPRESAS_RMA, MOTIVOS_RMA, estiloLabel, estiloTextarea, fmtFecha } from './rmaUi';

// Alta de un caso de garantía: un producto que trae un cliente. Se busca por ARTÍCULO: primero el
// producto y después quién lo compró (tickets y ventas de Odoo), que trae el cliente y la boleta.
// Si no aparece, el cliente y el comprobante se cargan a mano (o el comprobante después).

/** Busca con una pausa corta mientras se escribe. */
function useBusqueda(url, q, extra) {
    const [res, setRes] = useState({ q: '', items: [], cargando: false, error: null });
    useEffect(() => {
        const term = q.trim();
        if (term.length < 2) { setRes({ q: term, items: [], cargando: false, error: null }); return undefined; }
        setRes((r) => ({ ...r, cargando: true }));
        let vivo = true;
        const timer = setTimeout(async () => {
            const r = await api.get(url, { q: term, ...extra });
            if (!vivo) return;
            setRes({ q: term, items: r.success ? r.data || [] : [], cargando: false, error: r.success ? null : r.error });
        }, 300);
        return () => { vivo = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [url, q, JSON.stringify(extra)]);
    return res;
}

function Lista({ t, children }) {
    return (
        <div style={{ marginTop: 6, border: `1px solid ${t.color.border}`, borderRadius: t.radius.sm, maxHeight: 240, overflowY: 'auto', background: t.color.surface }}>
            {children}
        </div>
    );
}

function Opcion({ t, onClick, children }) {
    const [hover, setHover] = useState(false);
    return (
        <button type="button" onClick={onClick} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
            style={{
                display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left', padding: '8px 12px',
                border: 'none', borderBottom: `1px solid ${t.color.border}`, cursor: 'pointer', fontFamily: t.font.family,
                background: hover ? t.color.surface2 : 'transparent', color: t.color.text,
            }}>
            {children}
        </button>
    );
}

function Elegido({ t, onCambiar, children }) {
    return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', border: `1px solid ${t.color.primary}`, borderRadius: t.radius.sm, background: t.color.primarySoft }}>
            <div style={{ flex: 1, minWidth: 0 }}>{children}</div>
            <Button size="sm" variant="ghost" type="button" onClick={onCambiar}>Cambiar</Button>
        </div>
    );
}

// doc: 'odoo' (elegido de la lista de ventas) | 'despues' | 'manual' | 'sin_comprobante'
const VACIO = {
    company: 'neggo', mostrador: false, partner: null, cliente_nombre: '', cliente_telefono: '',
    producto: null, venta: null, cantidad: '1', motivo: '', motivo_detalle: '', numero_serie: '',
    doc: 'odoo', cliente_doc_nombre: '', cliente_doc_fecha: '', nota: '',
};

function esGenerico(cliente) {
    return !cliente || !cliente.id || /consumidor final/i.test(cliente.nombre || '');
}

export default function RmaNuevo({ open, onClose, onCreado }) {
    const { tokens: t } = useTheme();
    const [f, setF] = useState(VACIO);
    const [qCliente, setQCliente] = useState('');
    const [qProducto, setQProducto] = useState('');
    const [guardando, setGuardando] = useState(false);
    const [error, setError] = useState(null);
    const clientes = useBusqueda('/rma/clientes', f.mostrador || f.partner ? '' : qCliente, {});
    const productos = useBusqueda('/rma/productos', f.producto ? '' : qProducto, { company: f.company });

    useEffect(() => {
        if (!open) return;
        setF(VACIO); setQCliente(''); setQProducto(''); setError(null);
    }, [open]);

    const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
    const lbl = estiloLabel(t);

    const elegirVenta = (v) => {
        const generico = esGenerico(v.cliente);
        setF((x) => ({
            ...x, venta: v, doc: 'odoo',
            partner: generico ? null : { id: v.cliente.id, nombre: v.cliente.nombre, telefono: null },
            mostrador: generico,
            cantidad: x.cantidad,
        }));
    };

    const cambiarProducto = () => {
        setF((x) => ({ ...x, producto: null, venta: null, doc: 'odoo' }));
        setQProducto('');
    };

    const guardar = async (e) => {
        e.preventDefault();
        setError(null);
        const body = {
            company: f.company,
            odoo_partner_id: f.mostrador ? null : f.partner?.id || null,
            cliente_nombre: f.mostrador ? f.cliente_nombre : f.partner?.nombre,
            cliente_telefono: f.mostrador ? f.cliente_telefono : f.partner?.telefono || null,
            odoo_product_id: f.producto?.odoo_id,
            cantidad: f.cantidad,
            motivo: f.motivo,
            motivo_detalle: f.motivo_detalle,
            numero_serie: f.numero_serie,
            nota: f.nota,
        };
        if (f.doc === 'odoo' && f.venta) Object.assign(body, { cliente_doc_tipo: f.venta.tipo, cliente_doc_odoo_id: f.venta.odoo_id });
        if (f.doc === 'manual') Object.assign(body, { cliente_doc_tipo: 'manual', cliente_doc_nombre: f.cliente_doc_nombre, cliente_doc_fecha: f.cliente_doc_fecha });
        if (f.doc === 'sin_comprobante') body.cliente_doc_tipo = 'sin_comprobante';
        setGuardando(true);
        const r = await api.post('/rma', body);
        setGuardando(false);
        if (!r.success) { setError(r.error || 'No se pudo guardar el caso'); return; }
        onCreado?.(r.data);
    };

    const clienteListo = f.mostrador ? f.cliente_nombre.trim() : f.partner;
    const listo = clienteListo && f.producto && f.motivo && (f.motivo !== 'otro' || f.motivo_detalle.trim())
        && (f.doc !== 'manual' || f.cliente_doc_nombre.trim());
    const enLista = f.doc === 'odoo';

    const seccion = { display: 'flex', flexDirection: 'column', gap: 4 };

    return (
        <Modal open={open} onClose={onClose} title="Nueva garantía" subtitle="Un caso por cada producto que trae el cliente" width={660}
            footer={(
                <>
                    <Button variant="ghost" type="button" onClick={onClose}>Cancelar</Button>
                    <Button variant="primary" type="submit" form="rma-nuevo" disabled={!listo || guardando}>
                        {guardando ? 'Guardando…' : 'Guardar caso'}
                    </Button>
                </>
            )}>
            <form id="rma-nuevo" onSubmit={guardar} style={{ display: 'flex', flexDirection: 'column', gap: t.space[8], fontFamily: t.font.family }}>
                <div style={seccion}>
                    <span style={lbl}>¿Quién se lo vendió?</span>
                    <div style={{ display: 'flex', gap: t.space[2] }}>
                        {EMPRESAS_RMA.map((e) => (
                            <Button key={e.value} type="button" variant={f.company === e.value ? 'primary' : 'secondary'}
                                style={{ flex: 1, height: 44, fontSize: t.font.size.lg }}
                                onClick={() => { setF((x) => ({ ...x, company: e.value, producto: null, venta: null, doc: 'odoo' })); setQProducto(''); }}>
                                {e.label}
                            </Button>
                        ))}
                    </div>
                </div>

                <div style={seccion}>
                    <span style={lbl}>Artículo</span>
                    {f.producto ? (
                        <Elegido t={t} onCambiar={cambiarProducto}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                <ProductThumb imageUrl={f.producto.image_url} size={40} />
                                <div style={{ minWidth: 0 }}>
                                    <div style={{ fontWeight: t.font.weight.semibold, color: t.color.text }}>{f.producto.name}</div>
                                    {f.producto.internal_ref && <div style={{ fontFamily: t.font.mono, fontSize: t.font.size.xs, color: t.color.textMuted }}>{f.producto.internal_ref}</div>}
                                </div>
                            </div>
                        </Elegido>
                    ) : (
                        <div>
                            <Input autoFocus leftIcon={<Icon.Search size={16} />} placeholder="Nombre, código o código de barras"
                                aria-label="Buscar producto" value={qProducto} onChange={(e) => setQProducto(e.target.value)} />
                            {productos.q.length >= 2 && (
                                <Lista t={t}>
                                    {productos.cargando && <div style={{ padding: 10, color: t.color.textMuted, fontSize: t.font.size.sm }}>Buscando…</div>}
                                    {!productos.cargando && productos.items.length === 0 && (
                                        <div style={{ padding: 10, color: t.color.textMuted, fontSize: t.font.size.sm }}>
                                            No está en el catálogo de {f.company === 'neggo' ? 'Neggo' : 'Precompras'}. ¿Lo vendió la otra empresa?
                                        </div>
                                    )}
                                    {productos.items.map((p) => (
                                        <Opcion key={p.odoo_id} t={t} onClick={() => set('producto', p)}>
                                            <ProductThumb imageUrl={p.image_url} size={36} />
                                            <div style={{ minWidth: 0, flex: 1 }}>
                                                <div style={{ fontSize: t.font.size.base }}>{p.name}</div>
                                                <div style={{ fontFamily: t.font.mono, fontSize: t.font.size.xs, color: t.color.textMuted }}>
                                                    {p.internal_ref || '—'}{p.active ? '' : ' · archivado'}
                                                </div>
                                            </div>
                                        </Opcion>
                                    ))}
                                </Lista>
                            )}
                        </div>
                    )}
                </div>

                {f.producto && enLista && (
                    <div style={seccion}>
                        <span style={lbl}>¿Quién lo compró?</span>
                        <span style={{ fontSize: t.font.size.sm, color: t.color.textMuted, marginBottom: 4 }}>
                            Tocá la venta: se cargan el cliente y el comprobante.
                        </span>
                        <BuscarVenta company={f.company} productId={f.producto.odoo_id} elegida={f.venta} onElegir={elegirVenta} />
                        <Button size="sm" variant="ghost" type="button" style={{ alignSelf: 'flex-start', marginTop: 4 }}
                            onClick={() => setF((x) => ({ ...x, venta: null, doc: 'despues' }))}>
                            No la encuentro: cargo el cliente a mano
                        </Button>
                    </div>
                )}

                {f.producto && (!enLista || f.venta) && (
                    <div style={seccion}>
                        <span style={lbl}>Cliente</span>
                        {f.mostrador ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: t.space[2] }}>
                                {f.venta && <span style={{ fontSize: t.font.size.sm, color: t.color.textMuted }}>La venta es a {f.venta.cliente.nombre || 'un cliente sin nombre'}: escribí quién lo trae.</span>}
                                <div style={{ display: 'flex', gap: t.space[2], flexWrap: 'wrap' }}>
                                    <Input placeholder="Nombre y apellido" aria-label="Nombre del cliente" value={f.cliente_nombre}
                                        onChange={(e) => set('cliente_nombre', e.target.value)} style={{ flex: 2, minWidth: 200 }} />
                                    <Input placeholder="Teléfono" aria-label="Teléfono" inputMode="tel" value={f.cliente_telefono}
                                        onChange={(e) => set('cliente_telefono', e.target.value)} style={{ flex: 1, minWidth: 140 }} />
                                </div>
                                {!f.venta && (
                                    <Button size="sm" variant="ghost" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => set('mostrador', false)}>
                                        Buscar un cliente de Odoo
                                    </Button>
                                )}
                            </div>
                        ) : f.partner ? (
                            <Elegido t={t} onCambiar={() => { setF((x) => ({ ...x, partner: null, venta: null, doc: x.doc === 'odoo' ? 'despues' : x.doc })); setQCliente(''); }}>
                                <div style={{ fontWeight: t.font.weight.semibold, color: t.color.text }}>{f.partner.nombre}</div>
                                <div style={{ fontSize: t.font.size.xs, color: t.color.textMuted }}>
                                    {f.venta
                                        ? `${f.venta.nombre}${f.venta.factura ? ` · Fact. ${f.venta.factura}` : ''} · ${fmtFecha(f.venta.fecha)}`
                                        : [f.partner.telefono, f.partner.ciudad].filter(Boolean).join(' · ')}
                                </div>
                            </Elegido>
                        ) : (
                            <div>
                                <Input autoFocus leftIcon={<Icon.Search size={16} />} placeholder="Nombre, teléfono o CUIT"
                                    aria-label="Buscar cliente" value={qCliente} onChange={(e) => setQCliente(e.target.value)} />
                                {clientes.q.length >= 2 && (
                                    <Lista t={t}>
                                        {clientes.cargando && <div style={{ padding: 10, color: t.color.textMuted, fontSize: t.font.size.sm }}>Buscando en Odoo…</div>}
                                        {!clientes.cargando && clientes.error && <div style={{ padding: 10, color: t.color.danger, fontSize: t.font.size.sm }}>{clientes.error}</div>}
                                        {!clientes.cargando && !clientes.error && clientes.items.length === 0 && (
                                            <div style={{ padding: 10, color: t.color.textMuted, fontSize: t.font.size.sm }}>No encontré ese cliente en Odoo.</div>
                                        )}
                                        {clientes.items.map((c) => (
                                            <Opcion key={c.id} t={t} onClick={() => set('partner', c)}>
                                                <div style={{ minWidth: 0 }}>
                                                    <div style={{ fontSize: t.font.size.base }}>{c.nombre}</div>
                                                    <div style={{ fontSize: t.font.size.xs, color: t.color.textMuted }}>{[c.telefono, c.ciudad].filter(Boolean).join(' · ')}</div>
                                                </div>
                                            </Opcion>
                                        ))}
                                    </Lista>
                                )}
                                <Button size="sm" variant="ghost" type="button" style={{ marginTop: 6 }}
                                    onClick={() => setF((x) => ({ ...x, mostrador: true, cliente_nombre: qCliente.trim() }))}>
                                    Es un cliente de mostrador (no está en Odoo)
                                </Button>
                            </div>
                        )}
                    </div>
                )}

                {f.producto && !enLista && (
                    <div style={seccion}>
                        <span style={lbl}>Comprobante de compra del cliente</span>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: t.space[2] }}>
                            {[
                                { value: 'despues', label: 'Lo cargo después' },
                                { value: 'manual', label: 'Tengo el número' },
                                { value: 'sin_comprobante', label: 'No tiene comprobante' },
                            ].map((o) => (
                                <Button key={o.value} type="button" size="sm" variant={f.doc === o.value ? 'primary' : 'secondary'} onClick={() => set('doc', o.value)}>
                                    {o.label}
                                </Button>
                            ))}
                            <Button type="button" size="sm" variant="ghost" onClick={() => setF((x) => ({ ...x, doc: 'odoo', venta: null }))}>
                                Volver a la lista de ventas
                            </Button>
                        </div>
                        {f.doc === 'manual' && (
                            <div style={{ display: 'flex', gap: t.space[2], marginTop: t.space[2], flexWrap: 'wrap' }}>
                                <Input placeholder="Ticket o factura (ej. Fact. B 0004-00018231)" aria-label="Número de comprobante"
                                    value={f.cliente_doc_nombre} onChange={(e) => set('cliente_doc_nombre', e.target.value)} style={{ flex: 2, minWidth: 220 }} />
                                <Input type="date" aria-label="Fecha de compra" value={f.cliente_doc_fecha}
                                    onChange={(e) => set('cliente_doc_fecha', e.target.value)} style={{ flex: 1, minWidth: 150 }} />
                            </div>
                        )}
                    </div>
                )}

                {f.producto && (
                    <div style={{ display: 'flex', gap: t.space[2], flexWrap: 'wrap' }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: t.font.size.sm, color: t.color.textMuted }}>
                            Cantidad
                            <Input inputMode="numeric" aria-label="Cantidad" value={f.cantidad} onChange={(e) => set('cantidad', e.target.value)}
                                style={{ width: 70, ...t.numericStyle }} />
                        </label>
                        <Input placeholder="N.º de serie (si tiene)" aria-label="Número de serie" value={f.numero_serie}
                            onChange={(e) => set('numero_serie', e.target.value)} style={{ flex: 1, minWidth: 180 }} />
                    </div>
                )}

                <div style={seccion}>
                    <span style={lbl}>¿Qué le pasa?</span>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: t.space[2] }}>
                        {MOTIVOS_RMA.map((m) => (
                            <Button key={m.value} type="button" variant={f.motivo === m.value ? 'primary' : 'secondary'}
                                style={{ height: 42, fontSize: t.font.size.base }} onClick={() => set('motivo', m.value)}>
                                {m.label}
                            </Button>
                        ))}
                    </div>
                    <textarea aria-label="Detalle del problema" placeholder={f.motivo === 'otro' ? 'Contá qué le pasa' : 'Detalle (opcional)'}
                        value={f.motivo_detalle} onChange={(e) => set('motivo_detalle', e.target.value)}
                        style={{ ...estiloTextarea(t), marginTop: t.space[2], minHeight: 56 }} />
                </div>

                <div style={seccion}>
                    <span style={lbl}>Nota interna (opcional)</span>
                    <textarea aria-label="Nota interna" value={f.nota} onChange={(e) => set('nota', e.target.value)}
                        placeholder="Ej.: viene sin caja, tiene un golpe en la tapa" style={{ ...estiloTextarea(t), minHeight: 56 }} />
                </div>

                {error && <div style={{ color: t.color.danger, fontSize: t.font.size.sm }}>{error}</div>}
            </form>
        </Modal>
    );
}
