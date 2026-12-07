import { useState, useEffect } from 'react';
import api from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { useTheme } from '../../theme/ThemeContext';
import { fmtAR, fmtPct } from '../../theme/tokens';
import Tabs from '../../components/common/Tabs';
import Card from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Input from '../../components/common/Input';
import Modal from '../../components/common/Modal';
import ConfirmDialog from '../../components/common/ConfirmDialog';
import FotoAmpliada from '../../components/common/FotoAmpliada';
import { FotoBoton } from '../products/VincularTablaMaestra';
import * as Icon from '../../components/common/icons';
import { linkDelProducto } from '../reposicion/pedidoDestino';

const TABS = [
    { value: 'pending',   label: 'Pendientes' },
    { value: 'approved',  label: 'Aprobadas' },
    { value: 'dismissed', label: 'Descartadas' },
];

export default function PriceAlerts() {
    const { tokens: t } = useTheme();
    const { showToast } = useToast();

    const [activeTab, setActiveTab] = useState('pending');
    const [data, setData] = useState([]);
    const [loading, setLoading] = useState(true);
    const [summary, setSummary] = useState({});
    const [page, setPage] = useState(1);
    const [total, setTotal] = useState(0);
    const [confirmApprove, setConfirmApprove] = useState(null);
    const [dismissModal, setDismissModal] = useState(null);
    const [dismissNote, setDismissNote] = useState('');
    const [actionLoading, setActionLoading] = useState(false);
    // Aprobación en bloque (nota 282): ids tildados de la página actual
    const [seleccion, setSeleccion] = useState(() => new Set());
    const [confirmBloque, setConfirmBloque] = useState(false);
    const [progreso, setProgreso] = useState(null); // { hechas, total } mientras aprueba

    useEffect(() => { fetchSummary(); }, []);
    useEffect(() => { setPage(1); }, [activeTab]);
    useEffect(() => { fetchData(); }, [activeTab, page]);
    useEffect(() => { setSeleccion(new Set()); }, [activeTab, page]);

    async function fetchSummary() {
        const res = await api.get('/alerts/summary');
        if (res.success) setSummary(res.data || {});
    }

    async function fetchData() {
        setLoading(true);
        const res = await api.get('/alerts', { status: activeTab, limit: 20, offset: (page - 1) * 20 });
        if (res.success) { setData(res.data || []); setTotal(res.pagination?.total || res.data?.length || 0); }
        else showToast(res.error || 'Error al cargar alertas', 'error');
        setLoading(false);
    }

    async function handleApprove() {
        setActionLoading(true);
        const res = await api.put(`/alerts/${confirmApprove.id}/approve`);
        setActionLoading(false); setConfirmApprove(null);
        if (res.success) { showToast('Alerta aprobada — Odoo actualizado', 'success'); fetchData(); fetchSummary(); }
        else showToast(res.error || 'Error al aprobar', 'error');
    }

    function toggleSeleccion(id) {
        setSeleccion(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id); else next.add(id);
            return next;
        });
    }

    // Las de pack dudoso no se pueden aprobar (nota 283): no entran en "todas"
    const aprobables = data.filter(a => !esDudosa(a));
    const todasElegidas = aprobables.length > 0 && aprobables.every(a => seleccion.has(a.id));
    function toggleTodas() {
        setSeleccion(todasElegidas ? new Set() : new Set(aprobables.map(a => a.id)));
    }

    // Aprueba de a una (cada aprobación escribe en Odoo); sigue aunque alguna falle
    async function handleApproveBloque() {
        const ids = data.filter(a => seleccion.has(a.id)).map(a => a.id);
        if (!ids.length) return;
        setProgreso({ hechas: 0, total: ids.length });
        const errores = [];
        for (let i = 0; i < ids.length; i++) {
            const res = await api.put(`/alerts/${ids[i]}/approve`);
            if (!res.success) {
                const nombre = data.find(a => a.id === ids[i])?.product_name || `#${ids[i]}`;
                errores.push(`${nombre}: ${res.error || 'error'}`);
            }
            setProgreso({ hechas: i + 1, total: ids.length });
        }
        setProgreso(null); setConfirmBloque(false); setSeleccion(new Set());
        const ok = ids.length - errores.length;
        if (ok > 0) showToast(`${ok} ${ok === 1 ? 'alerta aprobada' : 'alertas aprobadas'} — Odoo actualizado`, 'success');
        if (errores.length) showToast(`No se pudieron aprobar ${errores.length}: ${errores.slice(0, 3).join(' · ')}${errores.length > 3 ? '…' : ''}`, 'error');
        // Si se aprobó toda la página y no era la primera, volver una atrás
        if (ok === data.length && page > 1 && page >= Math.ceil(total / 20)) setPage(p => p - 1);
        else fetchData();
        fetchSummary();
    }

    async function handleDismiss() {
        setActionLoading(true);
        const res = await api.put(`/alerts/${dismissModal.id}/dismiss`, { note: dismissNote });
        setActionLoading(false); setDismissModal(null); setDismissNote('');
        if (res.success) { showToast('Alerta descartada', 'success'); fetchData(); fetchSummary(); }
        else showToast(res.error || 'Error al descartar', 'error');
    }

    const tabs = TABS.map(tab => ({
        ...tab,
        count: summary[tab.value] ?? undefined,
    }));

    const totalPages = Math.ceil(total / 20) || 1;

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: t.space[5] }}>

            <Tabs tabs={tabs} value={activeTab} onChange={setActiveTab} />

            {/* Grid de cards */}
            {loading ? (
                <SkeletonGrid tokens={t} />
            ) : data.length === 0 ? (
                <EmptyState tokens={t} tab={activeTab} />
            ) : (
                <>
                    {activeTab === 'pending' && (
                        <div style={{
                            display: 'flex', alignItems: 'center', gap: t.space[3], flexWrap: 'wrap',
                            padding: '10px 16px',
                            background: seleccion.size ? t.color.surface2 : 'transparent',
                            border: `1px solid ${t.color.border}`,
                            borderRadius: t.radius.md,
                            fontFamily: t.font.family, fontSize: t.font.size.sm, color: t.color.text,
                        }}>
                            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                                <input
                                    type="checkbox" checked={todasElegidas} onChange={toggleTodas}
                                    style={{ width: 16, height: 16, accentColor: t.color.primary, cursor: 'pointer' }}
                                />
                                Seleccionar todas las de esta página
                            </label>
                            <span style={{ flex: 1, color: t.color.textMuted, ...t.numericStyle }}>
                                {seleccion.size > 0 && `${seleccion.size} ${seleccion.size === 1 ? 'elegida' : 'elegidas'}`}
                            </span>
                            {seleccion.size > 0 && (
                                <>
                                    <Button size="sm" variant="ghost" onClick={() => setSeleccion(new Set())}>
                                        Limpiar
                                    </Button>
                                    <Button
                                        size="sm" variant="primary"
                                        leftIcon={<Icon.Check size={13} />}
                                        onClick={() => setConfirmBloque(true)}
                                    >
                                        Aprobar {seleccion.size} y actualizar Odoo
                                    </Button>
                                </>
                            )}
                        </div>
                    )}

                    <div style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fill, minmax(360px, 1fr))',
                        gap: t.space[5],
                    }}>
                        {data.map(alert => (
                            <AlertCard
                                key={alert.id}
                                alert={alert}
                                tab={activeTab}
                                tokens={t}
                                selected={seleccion.has(alert.id)}
                                onToggle={() => toggleSeleccion(alert.id)}
                                onApprove={() => setConfirmApprove(alert)}
                                onDismiss={() => { setDismissModal(alert); setDismissNote(''); }}
                                onPackGuardado={fetchData}
                            />
                        ))}
                    </div>

                    {/* Paginación */}
                    {totalPages > 1 && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 0' }}>
                            <span style={{ fontSize: t.font.size.sm, color: t.color.textMuted, fontFamily: t.font.family }}>
                                Página {page} de {totalPages} · {total} alertas
                            </span>
                            <div style={{ display: 'flex', gap: t.space[2] }}>
                                <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>
                                    ← Anterior
                                </Button>
                                <Button size="sm" variant="secondary" disabled={page >= totalPages} onClick={() => setPage(p => p + 1)}>
                                    Siguiente →
                                </Button>
                            </div>
                        </div>
                    )}
                </>
            )}

            {/* Confirm aprobar */}
            <ConfirmDialog
                isOpen={!!confirmApprove}
                onClose={() => setConfirmApprove(null)}
                onConfirm={handleApprove}
                title="Aprobar cambio de precio"
                message={`¿Aprobás el cambio de precio de "${confirmApprove?.product_name}"? Esto actualiza los precios en Odoo.`}
                confirmLabel={actionLoading ? 'Aprobando…' : 'Aprobar y actualizar Odoo'}
            />

            {/* Confirm aprobar en bloque */}
            <Modal
                isOpen={confirmBloque}
                onClose={() => { if (!progreso) setConfirmBloque(false); }}
                title="Aprobar cambios de precio"
                size="sm"
                footer={
                    <>
                        <Button variant="ghost" onClick={() => setConfirmBloque(false)} disabled={!!progreso}>Cancelar</Button>
                        <Button variant="primary" onClick={handleApproveBloque} disabled={!!progreso}>
                            {progreso ? `Aprobando ${progreso.hechas}/${progreso.total}…` : `Aprobar ${seleccion.size} y actualizar Odoo`}
                        </Button>
                    </>
                }
            >
                <p style={{ fontSize: t.font.size.base, color: t.color.text, margin: 0, lineHeight: 1.5, fontFamily: t.font.family }}>
                    ¿Aprobás el cambio de precio de {seleccion.size} {seleccion.size === 1 ? 'producto' : 'productos'}? Esto actualiza los precios en Odoo, de a uno. No cierres la página hasta que termine.
                </p>
            </Modal>

            {/* Modal descartar */}
            <Modal
                isOpen={!!dismissModal}
                onClose={() => setDismissModal(null)}
                title="Descartar alerta"
                subtitle={dismissModal?.product_name}
                size="sm"
                footer={
                    <>
                        <Button variant="ghost" onClick={() => setDismissModal(null)}>Cancelar</Button>
                        <Button variant="danger" onClick={handleDismiss} disabled={actionLoading}>
                            {actionLoading ? 'Descartando…' : 'Descartar'}
                        </Button>
                    </>
                }
            >
                <div>
                    <label style={{
                        display: 'block', marginBottom: t.space[2],
                        fontSize: t.font.size.sm, fontWeight: t.font.weight.medium,
                        color: t.color.textMuted, fontFamily: t.font.family,
                    }}>
                        Nota (opcional)
                    </label>
                    <textarea
                        value={dismissNote}
                        onChange={e => setDismissNote(e.target.value)}
                        placeholder="Motivo del descarte…"
                        rows={3}
                        style={{
                            width: '100%',
                            padding: '8px 12px',
                            border: `1px solid ${t.color.borderStrong}`,
                            borderRadius: t.radius.sm,
                            fontSize: t.font.size.base,
                            fontFamily: t.font.family,
                            color: t.color.text,
                            background: t.color.surface,
                            resize: 'vertical',
                            boxSizing: 'border-box',
                            outline: 'none',
                        }}
                    />
                </div>
            </Modal>
        </div>
    );
}

// ─── Card de alerta ─────────────────────────────────────────────────────────────
function AlertCard({ alert, tab, tokens: t, selected, onToggle, onApprove, onDismiss, onPackGuardado }) {
    const isOoS = alert.alert_type === 'out_of_stock' || alert.type === 'out_of_stock';
    const pct   = Number(alert.pct_change ?? alert.price_change_pct ?? 0);
    const up    = pct > 0;
    const tone  = isOoS ? 'danger' : (up ? 'danger' : 'success');
    const linked = alert.linked_products || alert.products || [];
    const hasCost = alert.old_cost != null && alert.new_cost != null;
    // Nota 263: la lista no cambió, cambió el descuento del proveedor
    const porDescuento = alert.alert_type === 'discount_change' && hasCost;
    // Link al producto en la web del proveedor (nota 281), mismo criterio que Armar pedido
    const link = linkDelProducto(
        { url: alert.product_url },
        { tipo: alert.supplier_pide_clave ? 'clave' : 'abierta', sitio: alert.supplier_website },
        alert.supplier_name,
    );
    // La ayuda de Armar pedido habla de «Vínculos»; acá el link sale de la oferta misma
    const web = link && !link.alProducto
        ? { ...link, ayuda: 'No tenemos el link a este producto: se abre la web general del proveedor.' }
        : link;
    // Pack dudoso (nota 283): no se sabe si Odoo vende por unidad; el backend no deja aprobar
    const dudosa = esDudosa(alert);
    // Foto en grande: la del proveedor (cabecera) o la de Odoo de un vinculado (nota 289)
    const [foto, setFoto] = useState(null);

    return (
        <Card padding={false} style={{
            display: 'flex', flexDirection: 'column',
            ...(selected ? { boxShadow: `0 0 0 2px ${t.color.primary}` } : {}),
        }}>

            {/* Header */}
            <div style={{
                padding: `14px 16px`,
                borderBottom: `1px solid ${t.color.border}`,
                display: 'flex', alignItems: 'center', gap: 12,
            }}>
                {tab === 'pending' && onToggle && (
                    <input
                        type="checkbox" checked={!!selected} onChange={onToggle}
                        disabled={dudosa && !selected}
                        title={dudosa ? 'Revisá el pack del vínculo antes de aprobar' : undefined}
                        aria-label={`Elegir ${alert.product_name || 'alerta'}`}
                        style={{ width: 16, height: 16, flexShrink: 0, accentColor: t.color.primary, cursor: dudosa ? 'not-allowed' : 'pointer' }}
                    />
                )}
                <FotoBoton
                    tokens={t}
                    imageUrl={alert.image_url}
                    nombre={alert.product_name}
                    size={42}
                    onAbrir={() => setFoto({
                        imageUrl: alert.image_url,
                        nombre: alert.product_name,
                        detalle: ['Foto del proveedor', alert.supplier_name, alert.supplier_sku].filter(Boolean).join(' · '),
                    })}
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{
                        fontSize: t.font.size.sm, fontWeight: t.font.weight.semibold,
                        lineHeight: 1.3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                        color: t.color.text, fontFamily: t.font.family,
                    }}>
                        {alert.product_name || '—'}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 3 }}>
                        <span style={{ fontSize: t.font.size.xs, color: t.color.textMuted, fontFamily: t.font.family }}>
                            {alert.supplier_name}
                        </span>
                        {alert.supplier_sku && (
                            <>
                                <span style={{ fontSize: t.font.size.xs, color: t.color.textFaint }}>·</span>
                                <span style={{ fontSize: t.font.size.xs, color: t.color.textFaint, fontFamily: t.font.mono }}>
                                    {alert.supplier_sku}
                                </span>
                            </>
                        )}
                        {web && (
                            <>
                                <span style={{ fontSize: t.font.size.xs, color: t.color.textFaint }}>·</span>
                                <a href={web.href} target="_blank" rel="noreferrer" title={web.ayuda}
                                    style={{ fontSize: t.font.size.xs, color: web.alProducto ? t.color.primary : t.color.textMuted, fontFamily: t.font.family, whiteSpace: 'nowrap' }}>
                                    {web.texto}
                                </a>
                            </>
                        )}
                    </div>
                </div>
                {/* Delta */}
                {isOoS ? (
                    <Badge tone="danger" dot>sin stock</Badge>
                ) : (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4, color: up ? t.color.danger : t.color.success, fontWeight: t.font.weight.semibold, flexShrink: 0 }}>
                        {up
                            ? <Icon.TrendUp size={14} color={t.color.danger} />
                            : <Icon.TrendDown size={14} color={t.color.success} />
                        }
                        <span style={{ fontSize: 14, ...t.numericStyle }}>{fmtPct(pct)}</span>
                    </div>
                )}
            </div>

            {/* Comparativa de precios */}
            {!isOoS && alert.old_price != null && alert.new_price != null && (
                <div style={{ padding: '14px 16px' }}>
                    <div style={{ fontSize: t.font.size.xs, color: t.color.textMuted, marginBottom: 6, fontFamily: t.font.family }}>
                        {porDescuento
                            ? `Cambió el descuento: costo en Odoo → lista −${Number(alert.discount_pct)}%`
                            : hasCost ? `Tu costo (lista −${Number(alert.discount_pct)}%)` : 'Precio del proveedor'}
                    </div>
                    <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                        <div style={{ flex: 1 }}>
                            <div style={{ fontSize: t.font.size.xs, color: t.color.textMuted, marginBottom: 2, fontFamily: t.font.family }}>{porDescuento ? 'En Odoo' : 'Antes'}</div>
                            <div style={{ fontSize: 17, fontWeight: t.font.weight.medium, color: t.color.textMuted, textDecoration: 'line-through', ...t.numericStyle }}>
                                {fmtAR(hasCost ? alert.old_cost : alert.old_price)}
                            </div>
                        </div>
                        <Icon.ArrowRight size={16} color={t.color.textFaint} />
                        <div style={{ flex: 1 }}>
                            <div style={{ fontSize: t.font.size.xs, color: t.color.textMuted, marginBottom: 2, fontFamily: t.font.family }}>Ahora</div>
                            <div style={{
                                fontSize: 17, fontWeight: t.font.weight.semibold,
                                color: up ? t.color.danger : t.color.success,
                                ...t.numericStyle,
                            }}>
                                {fmtAR(hasCost ? alert.new_cost : alert.new_price)}
                            </div>
                        </div>
                    </div>
                    {porDescuento && (
                        <div style={{ fontSize: t.font.size.xs, color: t.color.textFaint, marginTop: 6, fontFamily: t.font.family }}>
                            Lista del proveedor (sin cambios):{' '}
                            <span style={t.numericStyle}>{fmtAR(alert.new_price)}</span>
                        </div>
                    )}
                    {!porDescuento && hasCost && Number(alert.discount_pct) !== 0 && (
                        <div style={{ fontSize: t.font.size.xs, color: t.color.textFaint, marginTop: 6, fontFamily: t.font.family }}>
                            Lista del proveedor:{' '}
                            <span style={t.numericStyle}>{fmtAR(alert.old_price)} → {fmtAR(alert.new_price)}</span>
                        </div>
                    )}
                </div>
            )}

            {/* Vinculados a Odoo */}
            {linked.length > 0 && (
                <div style={{
                    padding: '12px 16px',
                    background: t.color.surface2,
                    borderTop: `1px solid ${t.color.border}`,
                }}>
                    <div style={{
                        fontSize: t.font.size.xs, color: t.color.textMuted,
                        marginBottom: 8, fontWeight: t.font.weight.semibold,
                        textTransform: 'uppercase', letterSpacing: '0.04em',
                        fontFamily: t.font.family,
                    }}>
                        Vinculados a Odoo · {linked.length}
                    </div>
                    {linked.map((l, i) => (
                        <div key={i} style={{
                            display: 'flex', alignItems: 'center', gap: 8,
                            padding: '6px 0',
                            borderTop: i > 0 ? `1px solid ${t.color.border}` : 'none',
                        }}>
                            <Badge
                                tone={l.company === 'neggo' ? 'primary' : 'accent'}
                                style={{ minWidth: 70, justifyContent: 'center' }}
                            >
                                {l.company}
                            </Badge>
                            <FotoBoton
                                tokens={t}
                                imageUrl={l.image_url}
                                nombre={l.name || l.odoo_product_name}
                                size={36}
                                onAbrir={() => setFoto({
                                    imageUrl: l.image_url,
                                    nombre: l.name || l.odoo_product_name,
                                    detalle: `Foto de Odoo · ${l.company === 'neggo' ? 'Neggo' : 'Preventas'}`,
                                })}
                            />
                            <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ fontSize: t.font.size.sm, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: t.color.text, fontFamily: t.font.family }}>
                                    {l.name || l.odoo_product_name}
                                </div>
                                {tab === 'pending' && <PackLinea pack={l.pack} alertId={alert.id} onGuardado={onPackGuardado} tokens={t} />}
                            </div>
                            {tab === 'pending' && l.approve_cost != null ? (
                                <span style={{ fontSize: t.font.size.xs, color: t.color.textMuted, textAlign: 'right', lineHeight: 1.5, ...t.numericStyle }}>
                                    {l.current_cost != null && <>costo {fmtAR(l.current_cost)} → </>}
                                    {l.current_cost == null && 'costo '}
                                    <span style={{ color: t.color.text, fontWeight: t.font.weight.semibold }}>{fmtAR(l.approve_cost)}</span>
                                    <br />
                                    {l.current_price != null && <>venta {fmtAR(l.current_price)} → </>}
                                    {l.current_price == null && 'venta '}
                                    <span style={{ color: t.color.text, fontWeight: t.font.weight.semibold }}>{fmtAR(l.approve_price)}</span>
                                </span>
                            ) : (l.currentCost ?? l.current_cost) != null && (
                                <span style={{ fontSize: t.font.size.xs, color: t.color.textMuted, ...t.numericStyle }}>
                                    costo {fmtAR(l.currentCost ?? l.current_cost)}
                                </span>
                            )}
                        </div>
                    ))}
                </div>
            )}

            {/* Acciones / estado */}
            <div style={{
                padding: '12px 16px',
                display: 'flex', gap: 8, alignItems: 'center',
                borderTop: `1px solid ${t.color.border}`,
                marginTop: 'auto',
            }}>
                {tab !== 'pending' ? (
                    <div style={{
                        flex: 1, display: 'flex', alignItems: 'center', gap: 8,
                        fontSize: t.font.size.sm, color: t.color.textMuted, fontFamily: t.font.family,
                    }}>
                        {tab === 'approved' ? (
                            <><Icon.Check size={14} color={t.color.success} /> Aprobada</>
                        ) : (
                            <><Icon.X size={14} color={t.color.textFaint} /> Descartada</>
                        )}
                        {alert.created_at && (
                            <span style={{ color: t.color.textFaint }}>
                                · {new Date(alert.created_at).toLocaleDateString('es-AR')}
                            </span>
                        )}
                    </div>
                ) : (
                    <>
                        <Button
                            size="sm" variant="ghost"
                            leftIcon={<Icon.X size={13} />}
                            onClick={onDismiss}
                            style={{ flex: 1 }}
                        >
                            Descartar
                        </Button>
                        <Button
                            size="sm" variant="primary"
                            leftIcon={<Icon.Check size={13} />}
                            onClick={onApprove}
                            disabled={dudosa}
                            title={dudosa ? 'Revisá el pack del vínculo antes de aprobar' : undefined}
                            style={{ flex: 2 }}
                        >
                            Aprobar y actualizar Odoo
                        </Button>
                    </>
                )}
            </div>

            <FotoAmpliada
                imageUrl={foto?.imageUrl}
                nombre={foto?.nombre}
                detalle={foto?.detalle}
                onClose={() => setFoto(null)}
            />
        </Card>
    );
}

// ─── ¿Vendemos fraccionado? (nota 283) ───────────────────────────────────────────

function esDudosa(alert) {
    return (alert.linked_products || []).some(l => l.pack?.estado === 'dudoso');
}

// Debajo del producto de Odoo: si la caja del proveedor se vende por unidad, la misma caja o no se sabe.
// "Cambiar" / "Cargar el pack" deja corregirlo a mano (nota 284).
function PackLinea({ pack, alertId, onGuardado, tokens: t }) {
    const [editando, setEditando] = useState(false);
    if (!pack) return null;
    const base = { fontSize: t.font.size.xs, fontFamily: t.font.family, marginTop: 2, lineHeight: 1.4 };
    const link = {
        background: 'none', border: 'none', padding: 0, marginLeft: 6, cursor: 'pointer',
        color: t.color.primary, fontSize: t.font.size.xs, fontFamily: t.font.family,
        fontWeight: t.font.weight.semibold, textDecoration: 'underline',
    };
    const boton = (texto) => !editando && (
        <button type="button" style={link} onClick={() => setEditando(true)}>{texto}</button>
    );
    const editor = editando && (
        <PackEditor pack={pack} alertId={alertId} tokens={t}
            onCancelar={() => setEditando(false)}
            onGuardado={() => { setEditando(false); onGuardado?.(); }} />
    );

    let linea;
    if (pack.estado === 'fraccionado') {
        linea = (
            <div style={{ ...base, color: t.color.primary, fontWeight: t.font.weight.semibold }}>
                Fraccionado: caja de {pack.cantidad} → vendemos por unidad{boton('Cambiar')}
            </div>
        );
    } else if (pack.estado === 'dudoso') {
        linea = (
            <div style={{ ...base, color: t.color.danger }}>
                ¿Fraccionado? {pack.por_nombre ? `La oferta dice x${pack.por_nombre}` : 'La oferta no dice el pack'}
                {pack.ratio ? ` y el costo de Odoo da ${String(pack.ratio).replace('.', ',')} unidades` : ''}.
                {boton('Cargar el pack')}
            </div>
        );
    } else {
        linea = (
            <div style={{ ...base, color: t.color.textMuted }}>
                {pack.por_nombre
                    ? `No fraccionado: vendemos la misma caja (x${pack.por_nombre})`
                    : 'Se vende igual que en la lista del proveedor'}
                {boton('Cambiar')}
            </div>
        );
    }
    return <>{linea}{editor}</>;
}

// Cuántas unidades del producto de Odoo trae lo que lista el proveedor (nota 284). Se guarda en la
// oferta, así que vale para todos sus vínculos y para las próximas alertas.
function PackEditor({ pack, alertId, onCancelar, onGuardado, tokens: t }) {
    const { showToast } = useToast();
    const inicial = pack.estado === 'fraccionado' ? pack.cantidad
        : (pack.por_nombre || (pack.ratio ? Math.max(1, Math.round(pack.ratio)) : 1));
    const [valor, setValor] = useState(String(inicial));
    const [guardando, setGuardando] = useState(false);

    // Atajos: "se vende igual" y lo que sugieren el nombre y el costo
    const sugerencias = [...new Set([
        1,
        pack.por_nombre,
        pack.ratio && Math.round(pack.ratio) > 1 ? Math.round(pack.ratio) : null,
    ].filter(Boolean))];

    async function guardar(cantidad) {
        const n = Number(cantidad);
        if (!Number.isInteger(n) || n < 1) { showToast('Poné un número entero, 1 o más', 'error'); return; }
        setGuardando(true);
        const res = await api.put(`/alerts/${alertId}/pack`, { cantidad: n });
        setGuardando(false);
        if (res.success) {
            showToast(n === 1 ? 'Listo: se vende igual que en la lista' : `Listo: caja de ${n}, vendemos por unidad`, 'success');
            onGuardado();
        } else showToast(res.error || 'No se pudo guardar el pack', 'error');
    }

    const texto = { fontSize: t.font.size.xs, fontFamily: t.font.family, color: t.color.textMuted, lineHeight: 1.4 };
    return (
        <div style={{
            marginTop: 6, padding: '8px 10px',
            background: t.color.surface, border: `1px solid ${t.color.border}`, borderRadius: t.radius.sm,
            display: 'flex', flexDirection: 'column', gap: 6,
        }}>
            <div style={texto}>¿Cuántas unidades de este producto trae lo que lista el proveedor?</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {sugerencias.map(n => (
                    <Button key={n} size="sm" variant="ghost" disabled={guardando} onClick={() => guardar(n)}>
                        {n === 1 ? 'Se vende igual (1)' : `Caja de ${n}`}
                    </Button>
                ))}
            </div>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                <Input
                    type="number" min="1" step="1" value={valor}
                    onChange={e => setValor(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') guardar(valor); }}
                    style={{ width: 90, ...t.numericStyle }}
                    aria-label="Unidades por caja"
                />
                <Button size="sm" variant="primary" disabled={guardando} onClick={() => guardar(valor)}>
                    {guardando ? 'Guardando…' : 'Guardar'}
                </Button>
                <Button size="sm" variant="ghost" disabled={guardando} onClick={onCancelar}>Cancelar</Button>
            </div>
            <div style={{ ...texto, color: t.color.textFaint }}>
                Se guarda en la oferta del proveedor y vale para las próximas alertas. Si el producto vinculado
                no es el mismo, descartá la alerta y corregí el vínculo.
            </div>
        </div>
    );
}

// ─── Empty state ─────────────────────────────────────────────────────────────────
function EmptyState({ tokens: t, tab }) {
    const msgs = {
        pending:   'No hay alertas pendientes — todo al día.',
        approved:  'No hay alertas aprobadas en este período.',
        dismissed: 'No hay alertas descartadas.',
    };
    return (
        <Card style={{ padding: '60px 24px', textAlign: 'center' }}>
            <div style={{
                width: 48, height: 48, borderRadius: t.radius.full,
                background: t.color.surface2, color: t.color.textMuted,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                margin: '0 auto 14px',
            }}>
                <Icon.Bell size={20} />
            </div>
            <div style={{ fontSize: 15, fontWeight: t.font.weight.medium, color: t.color.text, marginBottom: 4, fontFamily: t.font.family }}>
                Todo al día
            </div>
            <div style={{ fontSize: t.font.size.sm, color: t.color.textMuted, fontFamily: t.font.family }}>
                {msgs[tab]}
            </div>
        </Card>
    );
}

// ─── Skeleton loading ────────────────────────────────────────────────────────────
function SkeletonGrid({ tokens: t }) {
    return (
        <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(360px, 1fr))',
            gap: t.space[5],
        }}>
            {Array.from({ length: 4 }).map((_, i) => (
                <Card key={i} padding={false} style={{ height: 200 }}>
                    <div style={{ padding: 16, display: 'flex', gap: 12, alignItems: 'center', borderBottom: `1px solid ${t.color.border}` }}>
                        <div style={{ width: 42, height: 42, borderRadius: t.radius.sm, background: t.color.surface2 }} />
                        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
                            <div style={{ height: 12, background: t.color.surface2, borderRadius: t.radius.sm, width: '70%' }} />
                            <div style={{ height: 10, background: t.color.surface2, borderRadius: t.radius.sm, width: '45%' }} />
                        </div>
                    </div>
                    <div style={{ padding: '14px 16px', display: 'flex', gap: 16 }}>
                        <div style={{ flex: 1, height: 32, background: t.color.surface2, borderRadius: t.radius.sm }} />
                        <div style={{ width: 24, height: 24, background: t.color.surface2, borderRadius: t.radius.sm, alignSelf: 'center' }} />
                        <div style={{ flex: 1, height: 32, background: t.color.surface2, borderRadius: t.radius.sm }} />
                    </div>
                </Card>
            ))}
        </div>
    );
}
