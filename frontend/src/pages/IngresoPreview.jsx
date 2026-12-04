import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ingresoAPI } from '../api/ingresoClient';
import api from '../api/client';
import { getTokens } from '../theme/tokens';
import { useDraggable } from '../hooks/useDraggable';
import useIsMobile from '../hooks/useIsMobile';
import CamaraFoto from '../components/common/CamaraFoto';
import { useAuth } from '../context/AuthContext';
import { textoReparto } from './admin/whatsappUtils';

// Mapeamos todos los colores del sistema viejo a tokens del nuevo sistema.
// Usamos getTokens a nivel de módulo para que las constantes de componente
// class (ScanToast, OdooImage) que no pueden usar hooks también accedan a ellos.
const _tk = getTokens('light');
const C = {
    primary:   _tk.color.primary,
    secondary: _tk.color.accent,
    bg:        _tk.color.surface2,
    white:     _tk.color.surface,
    text:      _tk.color.text,
    gray:      _tk.color.textMuted,
    border:    _tk.color.border,
    error:     _tk.color.danger,
    errorBg:   _tk.color.dangerSoft,
    success:   _tk.color.success,
    successBg: _tk.color.successSoft,
    warning:   _tk.color.warn,
    warningBg: _tk.color.warnSoft,
    infoBg:    _tk.color.primarySoft,
    blue:      _tk.color.primary,
    checkedBg: _tk.color.successSoft,
    // Violeta de Preventas: no hay token, es el mismo que usa la pestaña Preventa
    preventa:  '#7B1FA2',
};

// La cantidad confirmada de un código es la suma de todos sus renglones.
function preventaConfirmada(items, pi) {
    const code = (pi?.codigo || '').trim().toUpperCase();
    if (!code) {
        const one = items.find(i => i.id === pi?.ingreso_item_id);
        return parseInt(one?.preventa_qty_confirmed, 10) || 0;
    }
    return items.reduce((sum, i) => (
        (i.codigo || '').trim().toUpperCase() === code
            ? sum + (parseInt(i.preventa_qty_confirmed, 10) || 0)
            : sum
    ), 0);
}

const fmtARS = (v) =>
    v != null ? `$${Number(v).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—';

const pctDiff = (a, b) => {
    if (!a || !b || a === 0) return null;
    return ((b - a) / a * 100).toFixed(1);
};

const TAP = {
    minHeight: 44,
    padding: '10px 12px',
    fontSize: '13px',
    fontWeight: 'bold',
    borderRadius: '8px',
    cursor: 'pointer',
};

function tapStyle(tone = 'ghost', extra = {}) {
    const tones = {
        ghost:   { backgroundColor: C.white, color: C.text, border: `1px solid ${C.border}` },
        primary: { backgroundColor: C.primary, color: C.white, border: `1px solid ${C.primary}` },
        accent:  { backgroundColor: C.secondary, color: C.white, border: `1px solid ${C.secondary}` },
        success: { backgroundColor: C.success, color: C.white, border: `1px solid ${C.success}` },
        danger:  { backgroundColor: C.white, color: C.error, border: `1px solid ${C.error}` },
        blue:    { backgroundColor: C.white, color: C.blue, border: `1px solid ${C.blue}` },
        muted:   { backgroundColor: C.white, color: C.gray, border: `1px solid ${C.border}` },
    };
    return { ...TAP, flex: 1, ...tones[tone], ...extra };
}

function Fold({ title, open, onToggle, children, hint }) {
    return (
        <div style={{ borderTop: `1px solid ${C.border}` }}>
            <button type="button" onClick={onToggle} style={{
                width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                padding: '12px 14px', background: 'none', border: 'none', cursor: 'pointer',
                minHeight: 44, fontFamily: 'inherit',
            }}>
                <span>
                    <span style={{ fontSize: '13px', fontWeight: 600, color: C.text }}>{title}</span>
                    {hint && !open && (
                        <span style={{ fontSize: '12px', color: C.gray, marginLeft: 8 }}>{hint}</span>
                    )}
                </span>
                <span style={{ color: C.gray, fontSize: 14 }}>{open ? '▴' : '▾'}</span>
            </button>
            {open && <div style={{ padding: '0 14px 14px' }}>{children}</div>}
        </div>
    );
}

// =============================================
// Toast de scanner HID
// =============================================
function ScanToast({ toast }) {
    const isMobile = useIsMobile();
    if (!toast) return null;
    return (
        <div style={{
            position: 'fixed', bottom: isMobile ? 88 : 24, right: isMobile ? 12 : 24, left: isMobile ? 12 : 'auto',
            backgroundColor: toast.ok ? '#1B5E20' : '#B71C1C',
            color: C.white, padding: '12px 18px', borderRadius: '8px',
            boxShadow: '0 4px 20px rgba(0,0,0,0.35)', zIndex: 9999,
            fontSize: '14px', fontWeight: 'bold',
            display: 'flex', alignItems: 'center', gap: '10px', maxWidth: isMobile ? 'none' : '380px',
        }}>
            <span style={{ fontSize: '22px' }}>{toast.ok ? '📦' : '❌'}</span>
            <span>{toast.msg}</span>
        </div>
    );
}

// =============================================
// Imagen lazy de producto Odoo
// =============================================
function OdooImage({ odooId, company = 'neggo', size = 64, version = 0 }) {
    const [failed, setFailed] = useState(false);
    useEffect(() => { setFailed(false); }, [odooId, version]);

    if (!odooId || failed) {
        return (
            <div style={{
                width: size, height: size, flexShrink: 0,
                backgroundColor: '#F0F0F0', borderRadius: '6px',
                border: `1px solid ${C.border}`,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: Math.round(size * 0.44) + 'px', color: '#CCC'
            }}>📦</div>
        );
    }

    const baseUrl = `/api/ingreso/odoo-image/${odooId}`;
    const params  = ['fresh=1'];
    if (company !== 'neggo') params.push(`company=${company}`);
    if (version > 0)         params.push(`v=${version}`);
    const src = `${baseUrl}?${params.join('&')}`;

    return (
        <img
            src={src}
            alt=""
            loading="lazy"
            onError={() => setFailed(true)}
            style={{
                width: size, height: size, flexShrink: 0,
                objectFit: 'contain', borderRadius: '6px',
                border: `1px solid ${C.border}`, backgroundColor: '#FAFAFA'
            }}
        />
    );
}

// =============================================
// Input de pack con estado local (permite borrar al tipear)
// =============================================
function PackInput({ value, onSave }) {
    const [local, setLocal] = useState(String(value || 1));

    useEffect(() => { setLocal(String(value || 1)); }, [value]);

    const commit = () => {
        const v = Math.max(1, parseInt(local, 10) || 1);
        setLocal(String(v));
        if (v !== value) onSave(v);
    };

    return (
        <input
            type="number"
            min="1"
            value={local}
            onChange={(e) => setLocal(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => e.key === 'Enter' && commit()}
            onClick={(e) => e.stopPropagation()}
            style={{
                width: '46px', padding: '3px 5px', textAlign: 'center',
                border: `1px solid ${parseInt(local) > 1 ? C.success : C.border}`,
                borderRadius: '4px', fontSize: '13px', fontWeight: 'bold',
                backgroundColor: parseInt(local) > 1 ? C.successBg : C.white
            }}
        />
    );
}

// =============================================
// Contador de recepción física
// =============================================
function ReceivedCounter({ item, onUpdate, isHighlighted }) {
    const isMobile   = useIsMobile();
    const qty        = parseInt(item.cantidad || 0, 10);
    const received   = parseInt(item.received_qty || 0, 10);
    const isComplete = received >= qty;
    const isOver     = received > qty;
    const progress   = qty > 0 ? Math.min(100, (received / qty) * 100) : 0;

    const markComplete = (e) => {
        e.stopPropagation();
        onUpdate(item.id, { received_qty: isComplete ? 0 : qty });
    };

    const checkBtn = (size) => ({
        width: size, height: size, borderRadius: '50%',
        border: `2px solid ${isComplete ? C.success : C.border}`,
        backgroundColor: isComplete ? C.success : 'transparent',
        color: isComplete ? C.white : C.gray,
        fontSize: Math.round(size * 0.5) + 'px', cursor: 'pointer',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        transition: 'all 0.2s', flexShrink: 0
    });

    const numInput = (w, p, fs) => ({
        width: w, textAlign: 'center',
        border: `1px solid ${isOver ? C.warning : isComplete ? C.success : C.border}`,
        borderRadius: '4px', padding: p, fontSize: fs, fontWeight: 'bold',
        color: isOver ? C.warning : isComplete ? C.success : C.text,
        backgroundColor: 'transparent'
    });

    if (isMobile) {
        return (
            <div style={{
                display: 'flex', alignItems: 'center', gap: '10px',
                padding: '10px 12px', borderBottom: `1px solid ${C.border}`,
                backgroundColor: isHighlighted ? '#BBDEFB' : isComplete ? '#F1F8E9' : C.white,
                transition: 'background-color 0.3s'
            }}>
                <button onClick={markComplete} title={isComplete ? 'Desmarcar recibido' : 'Marcar como recibido completo'} style={checkBtn(38)}>✓</button>
                <span style={{ fontSize: '12px', color: C.gray, flexShrink: 0 }}>Recibido:</span>
                <input
                    type="number" min="0" value={received}
                    onChange={(e) => onUpdate(item.id, { received_qty: Math.max(0, parseInt(e.target.value, 10) || 0) })}
                    onClick={(e) => e.stopPropagation()}
                    style={numInput('50px', '5px', '15px')}
                />
                <span style={{ fontSize: '13px', color: C.gray }}>/ {qty}</span>
                <div style={{ flex: 1, height: '5px', backgroundColor: C.border, borderRadius: '3px', overflow: 'hidden', minWidth: '40px' }}>
                    <div style={{ width: `${progress}%`, height: '100%', backgroundColor: isOver ? C.warning : isComplete ? C.success : C.primary, transition: 'width 0.3s' }} />
                </div>
                {isComplete && <span style={{ fontSize: '11px', fontWeight: 'bold', color: C.success, flexShrink: 0 }}>✓ OK</span>}
            </div>
        );
    }

    return (
        <div style={{
            display: 'flex', flexDirection: 'column', alignItems: 'center',
            justifyContent: 'center', gap: '4px', padding: '8px 6px',
            borderRight: `1px solid ${C.border}`, minWidth: '78px',
            backgroundColor: isHighlighted ? '#BBDEFB' : isComplete ? '#F1F8E9' : C.white,
            borderRadius: '6px 0 0 6px', transition: 'background-color 0.3s'
        }}>
            <button onClick={markComplete} title={isComplete ? 'Desmarcar recibido' : 'Marcar como recibido completo'} style={checkBtn(32)}>✓</button>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '2px' }}>
                <input
                    type="number" min="0" value={received}
                    onChange={(e) => onUpdate(item.id, { received_qty: Math.max(0, parseInt(e.target.value, 10) || 0) })}
                    onClick={(e) => e.stopPropagation()}
                    style={numInput('34px', '2px', '13px')}
                />
                <span style={{ fontSize: '10px', color: C.gray }}>/{qty}</span>
            </div>
            <div style={{ width: '52px', height: '3px', backgroundColor: C.border, borderRadius: '2px', overflow: 'hidden' }}>
                <div style={{ width: `${progress}%`, height: '100%', backgroundColor: isOver ? C.warning : isComplete ? C.success : C.primary, transition: 'width 0.3s' }} />
            </div>
        </div>
    );
}

// =============================================
// Modal búsqueda y vinculación (activos + inactivos)
// =============================================
// Dato chico del ítem (etiqueta arriba, valor abajo) para el recuadro del modal
function DatoItem({ label, value, color }) {
    return (
        <div style={{ display: 'flex', flexDirection: 'column', minWidth: '70px' }}>
            <span style={{ fontSize: '10px', color: C.gray, textTransform: 'uppercase', letterSpacing: '0.3px' }}>{label}</span>
            <strong style={{ fontSize: '13px', color: color || C.text, fontVariantNumeric: 'tabular-nums' }}>{value}</strong>
        </div>
    );
}

// Por qué apareció cada resultado en el modal de vinculación
const MOTIVO_VINCULO = {
    codigo:          'Mismo código',
    codigo_parecido: 'Código parecido',
    nombre:          'Nombre parecido',
};

function ProductSearchModal({ item, costos, onPackChange, onLink, onCancel }) {
    // Vacío = sugerencias armadas con el código y la descripción del ítem
    const isMobile = useIsMobile();
    const [search, setSearch]     = useState('');
    const [results, setResults]   = useState([]);
    const [loading, setLoading]   = useState(false);
    const [selected, setSelected] = useState(null);
    const { onDragStart, dragStyle, containerStyle, overlayStyle } = useDraggable();
    const sugiriendo = search.trim().length < 2;

    useEffect(() => {
        const params = sugiriendo
            ? { company: 'neggo', codigo: item?.codigo || '', descripcion: item?.descripcion || '', limit: 20 }
            : { company: 'neggo', q: search, limit: 20 };
        const t = setTimeout(async () => {
            setLoading(true);
            try {
                const res = await api.get('/products/odoo/link-suggestions', params);
                if (res.success) setResults(res.data || []);
            } catch (_) {}
            finally { setLoading(false); }
        }, sugiriendo ? 0 : 350);
        return () => clearTimeout(t);
    }, [search, sugiriendo, item?.codigo, item?.descripcion]);

    return (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: isMobile ? 'stretch' : 'center', justifyContent: 'center', zIndex: 1000, ...overlayStyle }}>
            <div style={{
                backgroundColor: C.white,
                borderRadius: isMobile ? 0 : '8px',
                padding: isMobile ? '16px 14px calc(16px + env(safe-area-inset-bottom))' : '24px',
                width: isMobile ? '100%' : '540px',
                maxWidth: isMobile ? '100vw' : '92vw',
                height: isMobile ? '100%' : 'auto',
                maxHeight: isMobile ? '100%' : '90vh',
                overflow: 'auto',
                boxShadow: '0 8px 32px rgba(0,0,0,0.25)',
                ...(isMobile ? {} : containerStyle),
            }}>
                <h3 onMouseDown={onDragStart} style={{ marginBottom: '4px', color: C.primary, fontSize: '16px', ...dragStyle }}>🔗 Vincular a producto existente</h3>
                <p style={{ fontSize: '12px', color: C.gray, marginBottom: '12px' }}>
                    Incluye activos e inactivos. La vinculación se persiste para futuras facturas del mismo proveedor.
                </p>

                <div style={{ backgroundColor: C.infoBg, borderRadius: '4px', padding: '8px 12px', marginBottom: '12px', fontSize: '12px', color: C.blue }}>
                    <strong>Ítem:</strong> {item?.codigo && <code style={{ marginRight: '6px' }}>{item.codigo}</code>}{item?.descripcion}
                    {costos && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 16px', marginTop: '8px', paddingTop: '8px', borderTop: `1px solid ${C.border}` }}>
                            <DatoItem label="Cantidad" value={item?.cantidad ?? '—'} />
                            <DatoItem label="Precio factura" value={fmtARS(item?.precio_unitario)} />
                            {/* Pack editable: si viene por pack, divide el precio y recalcula la comparación con Odoo */}
                            <div style={{ display: 'flex', flexDirection: 'column', minWidth: '70px' }}>
                                <span style={{ fontSize: '10px', color: C.gray, textTransform: 'uppercase', letterSpacing: '0.3px' }}>Pack ÷</span>
                                {onPackChange
                                    ? <PackInput value={costos.packSize} onSave={onPackChange} />
                                    : <strong style={{ fontSize: '13px', color: C.text, fontVariantNumeric: 'tabular-nums' }}>{costos.packSize}</strong>}
                            </div>
                            {costos.packSize > 1 && (
                                <DatoItem label="Unitario" value={fmtARS(costos.costoUnitario)} />
                            )}
                            {costos.effectiveDiscount > 0 && (
                                <DatoItem label={`Con dto −${costos.effectiveDiscount}%`} value={fmtARS(costos.costoConDescuento)} color={C.success} />
                            )}
                            {costos.envioUnitario > 0 && (
                                <DatoItem label="Costo real (+envío)" value={fmtARS(costos.costoConEnvio)} />
                            )}
                        </div>
                    )}
                </div>

                <input
                    autoFocus
                    type="text"
                    placeholder="Buscá por código o por palabras del nombre, en cualquier orden..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    style={{ width: '100%', padding: isMobile ? '12px' : '10px 12px', minHeight: isMobile ? 44 : undefined, border: `1px solid ${C.border}`, borderRadius: 8, fontSize: 16, boxSizing: 'border-box', marginBottom: 10 }}
                />

                {loading && <p style={{ fontSize: '12px', color: C.gray }}>Buscando...</p>}

                {!loading && sugiriendo && results.length > 0 && (
                    <p style={{ fontSize: '11px', color: C.gray, marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.3px' }}>
                        Sugerencias para este ítem
                    </p>
                )}

                {results.length > 0 && (
                    <div style={{ border: `1px solid ${C.border}`, borderRadius: 8, maxHeight: isMobile ? 'calc(100vh - 340px)' : 300, overflowY: 'auto', marginBottom: 14 }}>
                        {results.map(p => (
                            <div
                                key={p.odoo_id}
                                onClick={() => setSelected(p)}
                                style={{
                                    padding: isMobile ? '12px' : '8px 12px', cursor: 'pointer', minHeight: isMobile ? 56 : undefined,
                                    backgroundColor: selected?.odoo_id === p.odoo_id ? C.infoBg : 'transparent',
                                    borderBottom: `1px solid ${C.border}`, fontSize: '13px',
                                    display: 'flex', gap: '10px', alignItems: 'center'
                                }}
                            >
                                <OdooImage odooId={p.odoo_id} size={40} />
                                <div style={{ flex: 1, minWidth: 0 }}>
                                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                                        <span style={{ fontWeight: 'bold', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</span>
                                        <span style={{
                                            fontSize: '10px', fontWeight: 'bold', padding: '1px 7px', borderRadius: '3px', flexShrink: 0,
                                            backgroundColor: p.active ? C.successBg : C.warningBg,
                                            color: p.active ? C.success : C.warning
                                        }}>
                                            {p.active ? 'ACTIVO' : 'INACTIVO'}
                                        </span>
                                    </div>
                                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center', fontSize: '11px', color: C.gray }}>
                                        {p.internal_ref && <span>Ref: {p.internal_ref}</span>}
                                        {MOTIVO_VINCULO[p.motivo] && (
                                            <span style={{ padding: '0 6px', borderRadius: '3px', border: `1px solid ${C.border}` }}>
                                                {MOTIVO_VINCULO[p.motivo]}
                                            </span>
                                        )}
                                    </div>
                                </div>
                                <div style={{ textAlign: 'right', fontSize: '12px', color: C.gray, flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
                                    <div>{p.standard_price ? fmtARS(p.standard_price) : '—'}</div>
                                    {(() => {
                                        // Diferencia entre el costo de Odoo y el costo de esta factura
                                        const d = costos ? pctDiff(parseFloat(p.standard_price || 0), costos.costoConEnvio) : null;
                                        if (d === null) return null;
                                        const lejos = Math.abs(parseFloat(d)) > 15;
                                        return (
                                            <div title="Costo de la factura vs. costo actual en Odoo" style={{ fontSize: '10px', fontWeight: 'bold', color: lejos ? C.warning : C.success }}>
                                                {parseFloat(d) > 0 ? '+' : ''}{d}%
                                            </div>
                                        );
                                    })()}
                                </div>
                            </div>
                        ))}
                    </div>
                )}

                {!loading && results.length === 0 && (
                    <p style={{ fontSize: '12px', color: C.gray, marginBottom: '14px' }}>
                        {sugiriendo
                            ? 'No encontramos nada parecido a este ítem. Probá escribiendo otras palabras.'
                            : `Sin resultados para "${search}"`}
                    </p>
                )}

                {selected && (
                    <div style={{ backgroundColor: C.successBg, border: `1px solid #A5D6A7`, borderRadius: '4px', padding: '10px 12px', marginBottom: '14px', fontSize: '13px' }}>
                        ✅ <strong>{selected.name}</strong>
                        {!selected.active && <span style={{ color: C.warning, marginLeft: '8px' }}>(inactivo — podés reactivarlo después)</span>}
                    </div>
                )}

                <div style={{ display: 'flex', gap: 8, justifyContent: isMobile ? 'stretch' : 'flex-end' }}>
                    <button onClick={onCancel} style={{ padding: '12px 20px', minHeight: 48, flex: isMobile ? 1 : undefined, backgroundColor: C.bg, border: `1px solid ${C.border}`, borderRadius: 8, cursor: 'pointer', fontSize: 14 }}>
                        Cancelar
                    </button>
                    <button
                        onClick={() => selected && onLink(selected)}
                        disabled={!selected}
                        style={{ padding: '12px 20px', minHeight: 48, flex: isMobile ? 1 : undefined, backgroundColor: selected ? C.primary : '#ccc', color: C.white, border: 'none', borderRadius: 8, cursor: selected ? 'pointer' : 'not-allowed', fontSize: 14, fontWeight: 'bold' }}
                    >
                        {isMobile ? 'Vincular' : 'Vincular y guardar'}
                    </button>
                </div>
            </div>
        </div>
    );
}

// =============================================
// Helper precio lista
// =============================================
function calcPrecioLista(costoUnitario, discountOverride, defaultDiscount, markupOverride, defaultMarkup) {
    const discount = discountOverride !== null && discountOverride !== undefined ? parseFloat(discountOverride) : (defaultDiscount || 0);
    const markup   = markupOverride   !== null && markupOverride   !== undefined ? parseFloat(markupOverride)   : (defaultMarkup   || 0);
    const costo    = discount > 0 ? costoUnitario * (1 - discount / 100) : costoUnitario;
    return markup > 0 ? Math.ceil(costo * (1 + markup / 100)) : null;
}

// =============================================
// Una oferta del proveedor: foto, nombre, SKU, precio y lo que conviene saber antes de elegirla
function FilaOferta({ oferta, ocupado, onElegir }) {
    const etiqueta = (texto, fondo, color) => (
        <span style={{ fontSize: '10px', fontWeight: 'bold', padding: '1px 6px', borderRadius: '3px', backgroundColor: fondo, color, whiteSpace: 'nowrap' }}>{texto}</span>
    );
    return (
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', padding: '6px 8px', border: `1px solid ${C.border}`, borderRadius: '8px', backgroundColor: C.white }}>
            {oferta.image_url ? (
                <img src={oferta.image_url} alt="" loading="lazy" onError={(e) => { e.target.style.visibility = 'hidden'; }}
                    style={{ width: 36, height: 36, objectFit: 'contain', borderRadius: '4px', flexShrink: 0 }} />
            ) : <div style={{ width: 36, height: 36, flexShrink: 0, borderRadius: '4px', backgroundColor: C.bg }} />}
            <div style={{ flex: 1, minWidth: 0 }}>
                <div title={oferta.name} style={{ fontSize: '12px', fontWeight: 'bold', color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{oferta.name}</div>
                <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap', fontSize: '11px', color: C.gray }}>
                    <code style={{ fontFamily: _tk.font.mono }}>{oferta.sku}</code>
                    <span style={{ fontVariantNumeric: 'tabular-nums' }}>{oferta.raw_price != null ? fmtARS(oferta.raw_price) : '—'}</span>
                    {oferta.mismo_precio && etiqueta('Mismo precio', C.successBg, C.success)}
                    {!oferta.available && etiqueta('Agotada', C.warningBg, C.warning)}
                    {oferta.rechazada && etiqueta('Rechazada antes', C.errorBg, C.error)}
                </div>
                {oferta.vinculada_con && (
                    <div style={{ fontSize: '11px', color: C.warning, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={oferta.vinculada_con}>
                        Ya vinculada con {oferta.vinculada_con}
                    </div>
                )}
            </div>
            <button type="button" onClick={() => onElegir(oferta)} disabled={ocupado}
                style={{ padding: '4px 10px', fontSize: '11px', fontWeight: 'bold', borderRadius: '4px', border: `1px solid ${C.secondary}`, backgroundColor: C.white, color: C.secondary, cursor: ocupado ? 'default' : 'pointer', flexShrink: 0 }}>
                Vincular
            </button>
        </div>
    );
}

// Buscador entre todos los artículos del proveedor del ingreso, agotados incluidos
function BuscarOfertaModal({ item, ingreso, ocupado, onElegir, onCancel }) {
    const isMobile = useIsMobile();
    const { onDragStart, dragStyle, containerStyle, overlayStyle } = useDraggable();
    const [q, setQ] = useState('');
    const [ofertas, setOfertas] = useState([]);
    const [cargando, setCargando] = useState(true);
    const [error, setError] = useState(null);

    useEffect(() => {
        let vigente = true;
        const t = setTimeout(async () => {
            setCargando(true);
            try {
                const res = await ingresoAPI.getOfertasRenglon(ingreso.id, item.id, q.trim());
                if (!vigente) return;
                if (res.success) { setOfertas(res.data.ofertas || []); setError(null); }
                else setError(res.error || 'No se pudieron traer las ofertas');
            } catch (err) {
                if (vigente) setError(err.message || 'No se pudieron traer las ofertas');
            } finally {
                if (vigente) setCargando(false);
            }
        }, q ? 300 : 0);
        return () => { vigente = false; clearTimeout(t); };
    }, [q, ingreso.id, item.id]);

    return (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: isMobile ? 'stretch' : 'center', justifyContent: 'center', zIndex: 1000, ...overlayStyle }}>
            <div style={{ backgroundColor: C.white, borderRadius: isMobile ? 0 : '8px', padding: isMobile ? '16px 14px' : '24px', width: isMobile ? '100%' : '560px', maxWidth: isMobile ? '100vw' : '92vw', height: isMobile ? '100%' : 'auto', maxHeight: isMobile ? '100%' : '90vh', display: 'flex', flexDirection: 'column', boxShadow: '0 8px 32px rgba(0,0,0,0.25)', ...(isMobile ? {} : containerStyle) }}>
                <h3 onMouseDown={onDragStart} style={{ marginBottom: '4px', color: C.primary, fontSize: '16px', ...dragStyle }}>Vincular con un artículo de {ingreso.supplier_name}</h3>
                <p style={{ fontSize: '12px', color: C.gray, marginBottom: '10px' }}>
                    <strong style={{ color: C.text }}>{item.odoo_product_name}</strong> · Factura: {item.descripcion} ({fmtARS(item.precio_unitario)})
                </p>
                <input autoFocus type="text" value={q} onChange={(e) => setQ(e.target.value)}
                    placeholder="Buscá por nombre o SKU…"
                    style={{ padding: '8px 10px', border: `1px solid ${C.border}`, borderRadius: '4px', fontSize: '14px', marginBottom: '10px' }} />
                <div style={{ flex: 1, minHeight: '120px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '12px' }}>
                    {error ? <p style={{ fontSize: '13px', color: C.error }}>{error}</p>
                        : cargando && ofertas.length === 0 ? <p style={{ fontSize: '13px', color: C.gray }}>Buscando…</p>
                        : ofertas.length === 0 ? <p style={{ fontSize: '13px', color: C.gray }}>{q.trim() ? 'No hay artículos que coincidan.' : 'No hay sugerencias: escribí para buscar.'}</p>
                        : ofertas.map(o => <FilaOferta key={o.id} oferta={o} ocupado={ocupado} onElegir={onElegir} />)}
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <button type="button" onClick={onCancel} style={{ padding: '8px 16px', backgroundColor: C.bg, border: `1px solid ${C.border}`, borderRadius: '4px', cursor: 'pointer', fontSize: '13px' }}>Cerrar</button>
                </div>
            </div>
        </div>
    );
}

// Vínculo del producto con el proveedor del ingreso: lo muestra o deja generarlo (nota 162)
function VinculoProveedor({ item, ingreso, onCambio, foto }) {
    const [confirmarFoto, setConfirmarFoto] = useState(false);
    const [sugerencia, setSugerencia] = useState(null);
    const [catalogo, setCatalogo] = useState(null);
    const [buscando, setBuscando] = useState(false);
    const [ocupado, setOcupado] = useState(false);
    const [error, setError] = useState(null);
    const vinculo = item.vinculo;
    const aplica = Boolean(ingreso?.supplier_id && item.odoo_product_id && (item.odoo_company || 'neggo') === 'neggo');
    const sinVinculo = aplica && !vinculo;

    useEffect(() => {
        if (!sinVinculo) return undefined;
        let vigente = true;
        ingresoAPI.getOfertasRenglon(ingreso.id, item.id)
            .then(res => {
                if (!vigente || !res.success) return;
                setCatalogo(res.data.catalogo);
                setSugerencia(res.data.ofertas?.[0] || null);
            })
            .catch(() => {});
        return () => { vigente = false; };
    }, [sinVinculo, ingreso?.id, item.id, item.odoo_product_id]);

    if (!aplica) return null;

    const ejecutar = async (accion) => {
        setOcupado(true);
        setError(null);
        try {
            const res = await accion();
            if (!res.success) { setError(res.error || 'No se pudo guardar'); return; }
            setBuscando(false);
            await onCambio?.();
        } catch (err) {
            setError(err.message || 'No se pudo guardar');
        } finally {
            setOcupado(false);
        }
    };
    const elegir = (oferta) => ejecutar(() => ingresoAPI.vincularOferta(ingreso.id, item.id, oferta.id));

    const caja = { border: `1px solid ${vinculo ? C.success : C.border}`, backgroundColor: vinculo ? C.successBg : C.white, borderRadius: '6px', padding: '8px 10px', marginBottom: '10px' };
    const botonTexto = { padding: 0, border: 'none', background: 'none', fontSize: '11px', fontWeight: 'bold', cursor: ocupado ? 'default' : 'pointer' };

    return (
        <div style={caja}>
            {vinculo ? (
                <>
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '11px', fontWeight: 'bold', color: C.success }}>
                            🔗 {vinculo.metodo === 'ingreso_codigo' ? 'Vinculado solo por código exacto' : 'Vinculado'}
                        </span>
                        {vinculo.puede_deshacer && (
                            <button type="button" disabled={ocupado} onClick={() => ejecutar(() => ingresoAPI.deshacerVinculo(ingreso.id, item.id))} style={{ ...botonTexto, color: C.error }}>
                                {ocupado ? '⏳' : 'Deshacer'}
                            </button>
                        )}
                    </div>
                    <div title={vinculo.name} style={{ fontSize: '12px', color: C.text, marginTop: '2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{vinculo.name}</div>
                    <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap', fontSize: '11px', color: C.gray }}>
                        <code style={{ fontFamily: _tk.font.mono }}>{vinculo.sku}</code>
                        <span style={{ fontVariantNumeric: 'tabular-nums' }}>{vinculo.raw_price != null ? fmtARS(vinculo.raw_price) : '—'}</span>
                        {!vinculo.available && <span style={{ fontSize: '10px', fontWeight: 'bold', padding: '1px 6px', borderRadius: '3px', backgroundColor: C.warningBg, color: C.warning }}>Agotada en la web</span>}
                    </div>
                    {vinculo.image_url && foto && (
                        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginTop: '6px' }}>
                            <img src={vinculo.image_url} alt={vinculo.name} loading="lazy" onError={(e) => { e.target.style.visibility = 'hidden'; }}
                                style={{ width: 56, height: 56, objectFit: 'contain', borderRadius: '4px', border: `1px solid ${C.border}`, backgroundColor: C.white, flexShrink: 0 }} />
                            {foto.ok ? (
                                <span style={{ fontSize: '11px', fontWeight: 'bold', color: C.success }}>✅ Foto guardada en Odoo</span>
                            ) : confirmarFoto ? (
                                <>
                                    <span style={{ fontSize: '11px', color: C.text }}>¿Reemplazar la foto actual en Odoo?</span>
                                    <button type="button" onClick={() => { setConfirmarFoto(false); foto.usar(); }} style={{ ...botonTexto, color: C.error }}>Sí, reemplazar</button>
                                    <button type="button" onClick={() => setConfirmarFoto(false)} style={{ ...botonTexto, color: C.gray }}>No</button>
                                </>
                            ) : (
                                <button type="button" disabled={foto.subiendo}
                                    onClick={() => (foto.tiene ? setConfirmarFoto(true) : foto.usar())}
                                    style={{ padding: '4px 10px', fontSize: '11px', fontWeight: 'bold', borderRadius: '4px', border: `1px solid ${C.blue}`, backgroundColor: C.white, color: C.blue, cursor: foto.subiendo ? 'default' : 'pointer' }}>
                                    {foto.subiendo ? '⏳ Subiendo…' : 'Usar esta foto en Neggo'}
                                </button>
                            )}
                        </div>
                    )}
                </>
            ) : catalogo === 0 ? (
                <span style={{ fontSize: '11px', color: C.gray }}>Sin vínculo: {ingreso.supplier_name} no tiene artículos cargados de su web.</span>
            ) : (
                <>
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center', justifyContent: 'space-between', marginBottom: sugerencia ? '6px' : 0 }}>
                        <span style={{ fontSize: '11px', fontWeight: 'bold', color: C.warning }}>Sin vínculo con {ingreso.supplier_name}</span>
                        <button type="button" disabled={ocupado} onClick={() => setBuscando(true)} style={{ ...botonTexto, color: C.primary }}>
                            {sugerencia ? 'Buscar otro' : 'Buscar'}
                        </button>
                    </div>
                    {sugerencia && <FilaOferta oferta={sugerencia} ocupado={ocupado} onElegir={elegir} />}
                </>
            )}
            {error && <div style={{ fontSize: '11px', color: C.error, marginTop: '4px' }}>{error}</div>}
            {buscando && <BuscarOfertaModal item={item} ingreso={ingreso} ocupado={ocupado} onElegir={elegir} onCancel={() => setBuscando(false)} />}
        </div>
    );
}

// Columna derecha de un ítem sin vincular: las primeras sugerencias del
// modal de vinculación, para vincular con un clic. Si no hay, no se muestra.
// =============================================
const MAX_SUGERENCIAS_TARJETA = 3;

function SugerenciasVinculo({ item, excluirOdooId, isMobile, onLink }) {
    const [sugerencias, setSugerencias] = useState([]);
    const [vinculando, setVinculando]   = useState(null);

    useEffect(() => {
        if (!item.codigo && !item.descripcion) { setSugerencias([]); return; }
        let vigente = true;
        api.get('/products/odoo/link-suggestions', {
            company: 'neggo', codigo: item.codigo || '', descripcion: item.descripcion || '',
            limit: MAX_SUGERENCIAS_TARJETA + 1,
        })
            .then(res => {
                if (!vigente || !res.success) return;
                // El parecido que ya se ofrece para confirmar no se repite acá
                const lista = (res.data || []).filter(p => p.odoo_id !== excluirOdooId);
                setSugerencias(lista.slice(0, MAX_SUGERENCIAS_TARJETA));
            })
            .catch(() => {});
        return () => { vigente = false; };
    }, [item.codigo, item.descripcion, excluirOdooId]);

    if (sugerencias.length === 0) return null;

    const vincular = async (p) => {
        setVinculando(p.odoo_id);
        try { await onLink(p); } finally { setVinculando(null); }
    };

    return (
        <div style={{ flex: isMobile ? 'none' : 1, padding: isMobile ? '10px 12px 12px' : '12px 14px', backgroundColor: '#FAFAFA', borderLeft: isMobile ? 'none' : `1px solid ${C.border}`, borderTop: isMobile ? `1px solid ${C.border}` : 'none', minWidth: 0 }}>
            <p style={{ fontSize: '11px', color: C.gray, margin: '0 0 8px', fontWeight: 600 }}>
                ¿Es alguno de estos?
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: isMobile ? '8px' : '6px' }}>
                {sugerencias.map(p => (
                    <div key={p.odoo_id} style={{ display: 'flex', gap: '8px', alignItems: 'center', padding: isMobile ? '8px' : '6px 8px', border: `1px solid ${C.border}`, borderRadius: '8px', backgroundColor: C.white }}>
                        <OdooImage odooId={p.odoo_id} size={isMobile ? 44 : 36} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                            <div title={p.name} style={{ fontSize: '13px', fontWeight: 'bold', color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {p.name}
                            </div>
                            <div style={{ display: 'flex', gap: '6px', alignItems: 'center', fontSize: '11px', color: C.gray, flexWrap: 'wrap' }}>
                                {p.internal_ref && <code style={{ fontFamily: 'monospace' }}>{p.internal_ref}</code>}
                                {MOTIVO_VINCULO[p.motivo] && <span>· {MOTIVO_VINCULO[p.motivo]}</span>}
                                {!p.active && <span style={{ color: C.error, fontWeight: 'bold' }}>· INACTIVO</span>}
                            </div>
                        </div>
                        <button
                            onClick={() => vincular(p)}
                            disabled={vinculando !== null}
                            title="Vincular este ítem a este producto"
                            style={isMobile
                                ? { ...tapStyle('accent', { flex: 'none', padding: '8px 12px' }), cursor: vinculando !== null ? 'default' : 'pointer' }
                                : { padding: '4px 10px', fontSize: '11px', fontWeight: 'bold', borderRadius: '4px', border: `1px solid ${C.secondary}`, backgroundColor: C.white, color: C.secondary, cursor: vinculando !== null ? 'default' : 'pointer', flexShrink: 0 }}
                        >
                            {vinculando === p.odoo_id ? '⏳' : (isMobile ? 'Sí' : 'Vincular')}
                        </button>
                    </div>
                ))}
            </div>
        </div>
    );
}

// =============================================
// Tarjeta de ítem
// =============================================
// Compara nombres de proveedor ignorando mayúsculas, acentos y signos ("PAN LIN S.A." ≈ "Pan Lin")
const normalizarProveedor = (s) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const esMismoProveedor = (a, b) => {
    const na = normalizarProveedor(a);
    const nb = normalizarProveedor(b);
    return !!na && !!nb && (na.includes(nb) || nb.includes(na));
};

function ItemCard({ item, ingreso, onItemUpdate, onReject, onReactivate, reactivating, onArchivar, archivando, onReponer, reponiendo, onLinked, onCreated, creating, lastScannedId, preventaMatchMap = {}, onUpdateOdooProduct, onUploadSupplierPhoto, onUploadPhoto, onAssignSupplier, onAssignWebCateg, onPublishWhatsApp, costoEnvio = 0, totalFacturaMonto = 0, onPreventaBadgeClick, odooCategories = [], odooWebCategories = [], onVinculoCambio, onUsarFotoVinculo, onPreventaLink }) {
    const isMobile = useIsMobile();
    const [linkingOpen, setLinkingOpen] = useState(false);
    // Archivar pide un segundo toque: escribe en Odoo y saca el producto del PdV
    const [confirmArchivar, setConfirmArchivar] = useState(false);
    const [precioVentaInput, setPrecioVentaInput] = useState('');
    const [editandoPrecio, setEditandoPrecio] = useState(false);
    const [uploadingPhoto, setUploadingPhoto] = useState(false);
    const [photoOk, setPhotoOk] = useState(false);
    const [photoVersion, setPhotoVersion] = useState(0);
    const [assigningSupplier, setAssigningSupplier] = useState(false);
    const [assigningWebCateg, setAssigningWebCateg] = useState(false);
    // Confirmación de match fuzzy del proveedor (local, no se persiste)
    const [supplierMatchConfirmed, setSupplierMatchConfirmed] = useState(
        item.supplier_match_level === 'exact_code' || item.supplier_match_level === 'manual'
    );

    const [photoError, setPhotoError] = useState(null);
    const [camaraAbierta, setCamaraAbierta] = useState(false);

    // Sube la foto (del proveedor o un archivo elegido) y refresca la imagen de Odoo
    const subirFoto = async (upload) => {
        setUploadingPhoto(true);
        setPhotoOk(false);
        setPhotoError(null);
        try {
            const result = await upload();
            if (!result?.success) {
                setPhotoError(result?.error || 'No se pudo guardar la foto');
                return;
            }
            setPhotoOk(true);
            setPhotoVersion(v => v + 1); // fuerza reload de la imagen en Odoo
            setTimeout(() => setPhotoOk(false), 4000);
        } catch (err) {
            setPhotoError(err.message || 'No se pudo guardar la foto');
        } finally {
            setUploadingPhoto(false);
        }
    };

    const handleUploadPhoto = () => subirFoto(onUploadSupplierPhoto);

    // Foto sacada con la cámara o archivo elegido en la ventana de la cámara
    const usarArchivo = (file) => {
        if (!file) return;
        if (file.size > 5 * 1024 * 1024) {
            setPhotoError('La foto no puede pesar más de 5MB');
            return;
        }
        subirFoto(() => onUploadPhoto(file));
    };

    const tieneFoto = !!item.odoo_has_image;
    const puedeCargarFoto = !!onUploadPhoto && (item.odoo_company || 'neggo') === 'neggo';
    const ventanaCamara = puedeCargarFoto && (
        <CamaraFoto
            open={camaraAbierta}
            onClose={() => setCamaraAbierta(false)}
            onFoto={usarArchivo}
            titulo={tieneFoto ? 'Cambiar la foto en Odoo' : 'Cargar la foto en Odoo'}
        />
    );
    const fotoVinculo = onUsarFotoVinculo
        ? { usar: () => subirFoto(onUsarFotoVinculo), subiendo: uploadingPhoto, ok: photoOk, tiene: tieneFoto }
        : null;

    // Edición inline de nombre, ref y barcode de Odoo
    const [nombreInput, setNombreInput]   = useState('');
    const [editandoNombre, setEditandoNombre] = useState(false);
    const [refInput, setRefInput]         = useState('');
    const [editandoRef, setEditandoRef]   = useState(false);
    const [barcodeInput, setBarcodeInput] = useState('');
    const [editandoBarcode, setEditandoBarcode] = useState(false);
    const [savingOdoo, setSavingOdoo]     = useState(false);

    // Campos adicionales de Odoo (template-level)
    const [editandoCateg, setEditandoCateg]         = useState(false);
    const [editandoWebCateg, setEditandoWebCateg]   = useState(false);
    const [foldPrecios, setFoldPrecios]             = useState(false);
    const [foldOdoo, setFoldOdoo]                   = useState(false);

    const saveOdooField = async (field, value) => {
        setSavingOdoo(true);
        try {
            await onUpdateOdooProduct({ [field]: value });
        } catch (_) {}
        finally { setSavingOdoo(false); }
    };

    const saveOdooFields = async (fields) => {
        setSavingOdoo(true);
        try { await onUpdateOdooProduct(fields); } catch (_) {}
        finally { setSavingOdoo(false); }
    };

    // Guarda el nombre solo si cambió y no quedó vacío (Enter y blur pueden llegar los dos)
    const empezarEdicionNombre = () => {
        if (!onUpdateOdooProduct) return;
        setNombreInput(item.odoo_product_name || '');
        setEditandoNombre(true);
    };
    const guardarNombre = async () => {
        if (!editandoNombre) return;
        setEditandoNombre(false);
        const nuevo = nombreInput.trim();
        if (!nuevo || nuevo === (item.odoo_product_name || '')) return;
        await saveOdooField('name', nuevo);
    };
    const inputNombre = (fontSize) => (
        <input
            autoFocus
            value={nombreInput}
            onChange={(e) => setNombreInput(e.target.value)}
            onBlur={guardarNombre}
            onKeyDown={(e) => { if (e.key === 'Enter') guardarNombre(); if (e.key === 'Escape') setEditandoNombre(false); }}
            title="Enter para guardar en Odoo · Esc para cancelar"
            style={{ width: '100%', boxSizing: 'border-box', padding: '3px 6px', border: `2px solid ${C.primary}`, borderRadius: '4px', fontSize, fontWeight: 'bold', color: C.text }}
        />
    );

    const packSize      = Math.max(1, parseInt(item.pack_size || 1, 10));
    const costoUnitario = parseFloat(item.precio_unitario || 0) / packSize;

    // Descuento y markup efectivos (override o default del proveedor)
    const effectiveDiscount = item.discount_override !== null && item.discount_override !== undefined
        ? parseFloat(item.discount_override)
        : (ingreso.default_discount || 0);
    const effectiveMarkup = item.markup_override !== null && item.markup_override !== undefined
        ? parseFloat(item.markup_override)
        : (ingreso.default_markup || 0);

    // Costo con descuento aplicado
    const costoConDescuento = effectiveDiscount > 0
        ? Math.round(costoUnitario * (1 - effectiveDiscount / 100) * 100) / 100
        : costoUnitario;

    // Porción del envío proporcional al total de la factura completa
    const participacion = (totalFacturaMonto > 0 && item.subtotal > 0)
        ? parseFloat(item.subtotal) / totalFacturaMonto
        : 0;
    const envioUnitario = (costoEnvio > 0 && item.cantidad > 0)
        ? Math.round(costoEnvio * participacion / (item.cantidad * packSize) * 100) / 100
        : 0;
    // Costo real de la factura = descuento + porción de envío (ambos ya son por unidad individual)
    const costoConEnvio = Math.round((costoConDescuento + envioUnitario) * 100) / 100;

    // Precio de venta sugerido (basado en costo total con envío)
    const nuevoPrecioLista = effectiveMarkup > 0
        ? Math.ceil(costoConEnvio * (1 + effectiveMarkup / 100))
        : null;

    const costoAnterior = parseFloat(item.precio_odoo_anterior || 0);
    const diff = costoAnterior > 0 ? pctDiff(costoAnterior, costoConEnvio) : null;
    const hayAlerta = diff !== null && Math.abs(parseFloat(diff)) > 5;

    // Cuando el usuario edita el precio de venta directamente,
    // recalcula el markup implícito sobre el costo total (con descuento + envío)
    const handlePrecioBlur = () => {
        const v = parseFloat(precioVentaInput);
        if (!isNaN(v) && v > 0 && costoConEnvio > 0) {
            const impliedMarkup = Math.round((v / costoConEnvio - 1) * 10000) / 100;
            onItemUpdate(item.id, { markup_override: Math.max(0, impliedMarkup) });
        }
        setEditandoPrecio(false);
    };

    const isMatched  = item.estado_item === 'matched';
    const isNew      = item.estado_item === 'pending' || item.estado_item === 'no_match';
    const isRejected = item.estado_item === 'rejected';
    const isInactive = isMatched && item.odoo_active === false;
    const isHighlighted = item.id === lastScannedId;
    const isComplete = isMatched && (item.received_qty || 0) >= item.cantidad;
    // Archivar solo productos de Neggo activos (Preventas se archiva desde Sync Preventas)
    const puedeArchivar = Boolean(onArchivar) && isMatched && !isInactive && item.odoo_product_id
        && (item.odoo_company || 'neggo') === 'neggo';
    const archivarAhora = () => { setConfirmArchivar(false); onArchivar(item); };

    let borderColor = isHighlighted ? C.blue : isNew ? '#EF9A9A' : isInactive ? '#FFB74D' : isComplete ? C.success : C.border;
    let bgColor     = isHighlighted ? '#EBF5FF' : isComplete ? '#F1F8E9' : C.white;

    const linkingModal = linkingOpen && (
        <ProductSearchModal
            item={item}
            costos={{ packSize, costoUnitario, effectiveDiscount, costoConDescuento, envioUnitario, costoConEnvio }}
            onPackChange={(v) => onItemUpdate(item.id, { pack_size: v })}
            onLink={async (product) => {
                setLinkingOpen(false);
                await onLinked(item.id, product.odoo_id);
            }}
            onCancel={() => setLinkingOpen(false)}
        />
    );

    if (isMobile) {
        const qty = parseInt(item.cantidad || 0, 10);
        const received = parseInt(item.received_qty || 0, 10);
        const toggleRecibido = (e) => {
            e.stopPropagation();
            onItemUpdate(item.id, { received_qty: isComplete ? 0 : qty });
        };
        return (
            <div
                data-itemid={item.id}
                style={{
                    backgroundColor: bgColor,
                    border: `1.5px solid ${borderColor}`,
                    borderRadius: 12,
                    overflow: 'hidden',
                    boxShadow: isHighlighted ? `0 0 0 3px ${C.blue}33` : '0 1px 4px rgba(0,0,0,0.08)',
                }}
            >
                <div style={{ padding: '12px 12px 10px', display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                    {isMatched && (
                        <button
                            type="button"
                            onClick={toggleRecibido}
                            title={isComplete ? 'Desmarcar recibido' : 'Marcar recibido'}
                            style={{
                                width: 44, height: 44, borderRadius: 10, flexShrink: 0,
                                border: `2px solid ${isComplete ? C.success : C.border}`,
                                backgroundColor: isComplete ? C.success : C.white,
                                color: isComplete ? C.white : C.gray,
                                fontSize: 18, fontWeight: 700, cursor: 'pointer',
                            }}
                        >✓</button>
                    )}
                    <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 4 }}>
                            <span style={{ fontSize: 12, fontWeight: 700, fontFamily: 'monospace', backgroundColor: '#ECEFF1', color: '#455A64', padding: '3px 8px', borderRadius: 6 }}>
                                {item.codigo || 'S/COD'}
                            </span>
                            {isNew && (
                                <span style={{ fontSize: 11, fontWeight: 700, backgroundColor: C.errorBg, color: C.error, padding: '3px 8px', borderRadius: 6 }}>Para vincular</span>
                            )}
                            {isRejected && (
                                <span style={{ fontSize: 11, fontWeight: 700, backgroundColor: C.error, color: '#fff', padding: '3px 8px', borderRadius: 6 }}>Rechazado</span>
                            )}
                            {isMatched && (
                                <span style={{
                                    fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 6,
                                    backgroundColor: isInactive ? C.warningBg : C.successBg,
                                    color: isInactive ? C.warning : C.success,
                                }}>
                                    {isInactive ? 'Inactivo' : 'Activo'}
                                </span>
                            )}
                            {isMatched && (
                                <span style={{ fontSize: 12, color: isComplete ? C.success : C.gray, fontWeight: 600, fontVariantNumeric: 'tabular-nums', marginLeft: 'auto' }}>
                                    {received}/{qty}
                                </span>
                            )}
                        </div>
                        <p style={{ fontWeight: 700, fontSize: 15, color: C.text, margin: 0, lineHeight: 1.35 }}>
                            {item.descripcion}
                        </p>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 12px', marginTop: 8, fontSize: 13, color: C.gray, alignItems: 'center' }}>
                            <span>Cant. <strong style={{ color: C.text }}>{item.cantidad}</strong></span>
                            <span>Precio <strong style={{ color: C.text }}>{fmtARS(item.precio_unitario)}</strong></span>
                            {packSize > 1 && <span>Unit. <strong style={{ color: C.text }}>{fmtARS(costoUnitario)}</strong></span>}
                        </div>
                    </div>
                </div>

                {item.supplier_match_level === 'fuzzy' && !supplierMatchConfirmed && item.supplier_product_id && (
                    <div style={{ margin: '0 12px 10px', padding: 10, borderRadius: 8, backgroundColor: C.warningBg, border: `1px solid ${C.warning}` }}>
                        <p style={{ margin: '0 0 8px', fontSize: 12, color: C.text }}>
                            ¿Es este del proveedor? <strong>{item.supplier_product_name_matched}</strong>
                        </p>
                        <div style={{ display: 'flex', gap: 8 }}>
                            <button type="button" onClick={() => setSupplierMatchConfirmed(true)} style={tapStyle('success')}>Sí</button>
                            <button type="button" onClick={() => onItemUpdate(item.id, { supplier_product_id: null })} style={tapStyle('danger')}>No</button>
                        </div>
                    </div>
                )}

                {isMatched && (
                    <div style={{ margin: '0 12px 10px', padding: 10, borderRadius: 10, backgroundColor: '#FAFAFA', border: `1px solid ${C.border}`, display: 'flex', gap: 10 }}>
                        <OdooImage odooId={item.odoo_product_id} version={photoVersion} size={56} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: 11, color: C.gray, fontWeight: 600, marginBottom: 2 }}>En Odoo</div>
                            {editandoNombre ? inputNombre('14px') : (
                                <p onClick={empezarEdicionNombre} style={{ margin: 0, fontSize: 14, fontWeight: 700, color: C.text, lineHeight: 1.3, cursor: onUpdateOdooProduct ? 'pointer' : 'default' }}>
                                    {item.odoo_product_name}
                                    {onUpdateOdooProduct && <span style={{ color: C.gray, fontWeight: 'normal', marginLeft: 4 }}>✏</span>}
                                </p>
                            )}
                            <div style={{ fontSize: 12, color: C.gray, marginTop: 4, fontFamily: 'monospace' }}>
                                {item.odoo_internal_ref || 'Sin ref'}
                                {item.odoo_barcode ? ` · ${item.odoo_barcode}` : ''}
                            </div>
                        </div>
                    </div>
                )}

                {isMatched && (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, padding: '0 12px 10px' }}>
                        <div style={{ backgroundColor: C.white, border: `1px solid ${hayAlerta ? '#FFB74D' : C.border}`, borderRadius: 8, padding: '8px 10px' }}>
                            <div style={{ fontSize: 11, color: C.gray, fontWeight: 600 }}>Costo a aplicar</div>
                            <div style={{ fontSize: 16, fontWeight: 700, color: C.text, fontVariantNumeric: 'tabular-nums' }}>{fmtARS(costoConEnvio)}</div>
                            {diff !== null && (
                                <div style={{ fontSize: 11, fontWeight: 700, color: parseFloat(diff) > 0 ? C.warning : C.success }}>
                                    {parseFloat(diff) > 0 ? '▲' : '▼'} {Math.abs(diff)}% vs Odoo
                                </div>
                            )}
                        </div>
                        <div style={{ backgroundColor: C.white, border: `1px solid ${C.border}`, borderRadius: 8, padding: '8px 10px' }}>
                            <div style={{ fontSize: 11, color: C.gray, fontWeight: 600 }}>Lista sugerida</div>
                            <div style={{ fontSize: 16, fontWeight: 700, color: C.blue, fontVariantNumeric: 'tabular-nums' }}>
                                {nuevoPrecioLista ? fmtARS(nuevoPrecioLista) : '—'}
                            </div>
                            <div style={{ fontSize: 11, color: C.gray }}>PVP hoy {fmtARS(item.odoo_list_price)}</div>
                        </div>
                    </div>
                )}

                {isMatched && (
                    <Fold
                        title="Ajustar precios"
                        open={foldPrecios}
                        onToggle={() => setFoldPrecios(v => !v)}
                        hint={`Dto ${effectiveDiscount}% · Mkp ${effectiveMarkup}%`}
                    >
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <span style={{ fontSize: 12, color: C.gray, width: 56 }}>Pack ÷</span>
                                <PackInput value={packSize} onSave={(v) => onItemUpdate(item.id, { pack_size: v })} />
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <span style={{ fontSize: 12, color: C.gray, width: 56 }}>Dto %</span>
                                <input
                                    type="number"
                                    value={item.discount_override !== null && item.discount_override !== undefined ? item.discount_override : ''}
                                    placeholder={String(ingreso.default_discount || 0)}
                                    min="0" max="100" step="0.5"
                                    onChange={(e) => {
                                        const v = e.target.value === '' ? null : parseFloat(e.target.value);
                                        onItemUpdate(item.id, { discount_override: v });
                                    }}
                                    style={{ flex: 1, minHeight: 40, padding: '8px 10px', border: `1px solid ${C.border}`, borderRadius: 8, fontSize: 14 }}
                                />
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <span style={{ fontSize: 12, color: C.gray, width: 56 }}>Mkp %</span>
                                <input
                                    type="number"
                                    value={item.markup_override !== null && item.markup_override !== undefined ? item.markup_override : ''}
                                    placeholder={String(ingreso.default_markup || 0)}
                                    min="0" step="0.5"
                                    onChange={(e) => {
                                        const v = e.target.value === '' ? null : parseFloat(e.target.value);
                                        onItemUpdate(item.id, { markup_override: v });
                                    }}
                                    style={{ flex: 1, minHeight: 40, padding: '8px 10px', border: `1px solid ${C.border}`, borderRadius: 8, fontSize: 14 }}
                                />
                            </div>
                            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, minHeight: 40 }}>
                                <input type="checkbox" checked={Boolean(item.apply_cost)} onChange={(e) => onItemUpdate(item.id, { apply_cost: e.target.checked })} style={{ width: 18, height: 18 }} />
                                Aplicar costo a Odoo
                            </label>
                            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, minHeight: 40 }}>
                                <input type="checkbox" checked={Boolean(item.apply_price)} onChange={(e) => onItemUpdate(item.id, { apply_price: e.target.checked })} style={{ width: 18, height: 18 }} />
                                Aplicar precio de lista
                            </label>
                        </div>
                    </Fold>
                )}

                {isMatched && (
                    <Fold title="Datos de Odoo" open={foldOdoo} onToggle={() => setFoldOdoo(v => !v)} hint={item.odoo_categ_name || ''}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                            <div style={{ display: 'flex', gap: 16 }}>
                                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, minHeight: 40 }}>
                                    <input type="checkbox" checked={item.odoo_available_in_pos ?? false} disabled={!onUpdateOdooProduct}
                                        onChange={e => saveOdooField('available_in_pos', e.target.checked)} style={{ width: 18, height: 18 }} />
                                    POS
                                </label>
                                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, minHeight: 40 }}>
                                    <input type="checkbox" checked={item.odoo_is_published ?? false} disabled={!onUpdateOdooProduct}
                                        onChange={e => saveOdooField('is_published', e.target.checked)} style={{ width: 18, height: 18 }} />
                                    Web
                                </label>
                            </div>
                            {onUploadPhoto && (item.odoo_company || 'neggo') === 'neggo' && (
                                <div style={{ display: 'flex', gap: 8 }}>
                                    {ventanaCamara}
                                    <button type="button" onClick={() => setCamaraAbierta(true)} disabled={uploadingPhoto} style={tapStyle('blue')}>
                                        {uploadingPhoto ? '⏳' : photoOk ? '✅ Guardada' : tieneFoto ? '📷 Cambiar foto' : '📷 Cargar foto'}
                                    </button>
                                    {onPublishWhatsApp && tieneFoto && (
                                        <button type="button" onClick={onPublishWhatsApp} style={tapStyle('primary')}>📣 WhatsApp</button>
                                    )}
                                </div>
                            )}
                            {photoError && <span style={{ fontSize: 12, color: C.error }}>{photoError}</span>}
                        </div>
                    </Fold>
                )}

                {isNew && !isRejected && (
                    <div style={{ padding: '0 12px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {item.match_level === 'fuzzy_name' && item.odoo_product_id && (
                            <div style={{ padding: 10, borderRadius: 8, backgroundColor: C.warningBg, fontSize: 13 }}>
                                Parecido: <strong>{item.odoo_product_name}</strong>
                                <button type="button" onClick={() => onLinked(item.id, item.odoo_product_id)} style={{ ...tapStyle('success'), marginTop: 8, width: '100%' }}>
                                    Confirmar este
                                </button>
                            </div>
                        )}
                        <div style={{ display: 'flex', gap: 8 }}>
                            <button type="button" onClick={() => setLinkingOpen(true)} style={tapStyle('accent')}>🔗 Vincular</button>
                            <button type="button" onClick={() => onCreated(item.id)} disabled={creating === item.id} style={tapStyle('primary', { opacity: creating === item.id ? 0.6 : 1 })}>
                                {creating === item.id ? '⏳' : '+ Crear'}
                            </button>
                            {onPreventaLink && (
                                <button type="button" onClick={() => onPreventaLink(item)} title="Vincular a una cotización de Preventas" style={tapStyle('ghost', { color: C.preventa, border: `1px solid ${C.preventa}` })}>
                                    🛒 Preventa
                                </button>
                            )}
                            {/* Con unidades en preventa no se ofrece: esa cantidad sigue contando para preventa */}
                            {!(item.preventa_qty_confirmed > 0) && (
                                <button type="button" onClick={() => onReject(item.id)} style={tapStyle('danger')}>Descartar</button>
                            )}
                        </div>
                        {item.error_match && <span style={{ fontSize: 12, color: C.error }}>{item.error_match}</span>}
                    </div>
                )}

                {isNew && !isRejected && (
                    <SugerenciasVinculo
                        item={item}
                        excluirOdooId={item.match_level === 'fuzzy_name' ? item.odoo_product_id : null}
                        isMobile
                        onLink={(p) => onLinked(item.id, p.odoo_id)}
                    />
                )}

                {isMatched && (
                    <div style={{ padding: '12px 12px 0', borderTop: `1px solid ${C.border}` }}>
                        <VinculoProveedor item={item} ingreso={ingreso} onCambio={onVinculoCambio} foto={fotoVinculo} />
                    </div>
                )}

                {isMatched && (
                    <div style={{ display: 'flex', gap: 8, padding: 12, borderTop: `1px solid ${C.border}` }}>
                        {isInactive && (
                            <button type="button" onClick={() => onReactivate(item.id, item.odoo_product_id)} disabled={reactivating === item.id} style={tapStyle('success')}>
                                {reactivating === item.id ? '⏳' : 'Reactivar'}
                            </button>
                        )}
                        {puedeArchivar && (confirmArchivar ? (
                            <>
                                <button type="button" onClick={archivarAhora} style={tapStyle('danger')}>Sí, archivar</button>
                                <button type="button" onClick={() => setConfirmArchivar(false)} style={tapStyle('muted')}>No</button>
                            </>
                        ) : (
                            <button type="button" onClick={() => setConfirmArchivar(true)} disabled={archivando === item.id} style={tapStyle('muted')}>
                                {archivando === item.id ? '⏳' : 'Archivar'}
                            </button>
                        ))}
                        <button type="button" onClick={() => setLinkingOpen(true)} style={tapStyle('blue')}>Cambiar</button>
                        <button type="button" onClick={() => onLinked(item.id, null)} style={tapStyle('muted')}>Soltar</button>
                        <button type="button" onClick={() => onReject(item.id)} style={tapStyle('danger', { flex: 'none' })}>✕</button>
                    </div>
                )}
                {linkingModal}
            </div>
        );
    }

    return (
        <div
            data-itemid={item.id}
            style={{
                backgroundColor: bgColor,
                border: `1.5px solid ${borderColor}`,
                borderRadius: '8px',
                display: 'flex',
                flexDirection: isMobile ? 'column' : 'row',
                gap: '0',
                alignItems: 'stretch',
                overflow: 'hidden',
                boxShadow: isHighlighted ? `0 0 0 3px ${C.blue}33` : '0 1px 4px rgba(0,0,0,0.08)',
                transition: 'all 0.3s'
            }}
        >
            {/* COLUMNA IZQUIERDA: Recibido (solo para matcheados) */}
            {isMatched && (
                <ReceivedCounter item={item} onUpdate={onItemUpdate} isHighlighted={isHighlighted} />
            )}

            {/* COLUMNA CENTRO: datos del CSV */}
            <div style={{ flex: 1, padding: '12px 14px', minWidth: 0 }}>
                {/* Código + badge */}
                <div style={{ display: 'flex', gap: '6px', alignItems: 'center', marginBottom: '5px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '10px', fontWeight: 'bold', fontFamily: 'monospace', backgroundColor: '#ECEFF1', color: '#455A64', padding: '2px 7px', borderRadius: '3px' }}>
                        {item.codigo || 'S/COD'}
                    </span>
                    {isRejected && (
                        <span style={{ fontSize: '10px', fontWeight: 'bold', backgroundColor: C.error, color: '#fff', padding: '2px 7px', borderRadius: '3px' }}>
                            RECHAZADO
                        </span>
                    )}
                    {item.confidence_match > 0 && item.confidence_match < 0.88 && (
                        <span style={{ fontSize: '10px', color: C.gray }}>⚠ {Math.round(item.confidence_match * 100)}% confianza</span>
                    )}
                    {(() => {
                        const confirmed  = item.preventa_qty_confirmed || 0;
                        const matchInfo  = preventaMatchMap[item.id];
                        const cotizado   = matchInfo?.total_cotizado || 0;
                        if (!confirmed && !cotizado) return null;
                        const isConfirmed = confirmed > 0;
                        return (
                            <span
                                onClick={() => onPreventaBadgeClick && onPreventaBadgeClick(item)}
                                title="Ver detalle del pedido preventa"
                                style={{
                                    display: 'inline-flex', alignItems: 'center', gap: '5px',
                                    fontSize: '10px', fontWeight: 'bold',
                                    backgroundColor: isConfirmed ? '#EDE7F6' : '#FFF8E1',
                                    color: isConfirmed ? '#6A1B9A' : '#E65100',
                                    padding: '2px 8px', borderRadius: '3px',
                                    border: `1px solid ${isConfirmed ? '#CE93D8' : '#FFCC02'}`,
                                    cursor: 'pointer',
                                    userSelect: 'none',
                                }}
                            >
                                🛒 PEDIDO PREVENTA
                                <span style={{
                                    backgroundColor: isConfirmed ? '#7B1FA2' : '#FF8F00',
                                    color: '#fff',
                                    padding: '1px 5px', borderRadius: '2px', fontSize: '9px',
                                    fontWeight: 'bold',
                                }}>
                                    {isConfirmed ? `${confirmed}/${item.cantidad}` : `x${cotizado}`}
                                </span>
                            </span>
                        );
                    })()}
                </div>

                <p style={{ fontWeight: 'bold', fontSize: '13px', color: C.text, margin: '0 0 8px', lineHeight: '1.35' }}>
                    {item.descripcion}
                </p>

                {/* Panel triangulación proveedor */}
                {item.supplier_product_id && (
                    <div style={{
                        border: `1px solid ${item.supplier_match_level === 'exact_code' || item.supplier_match_level === 'manual' ? '#A5D6A7' : '#FFE082'}`,
                        backgroundColor: item.supplier_match_level === 'exact_code' || item.supplier_match_level === 'manual' ? '#F1F8E9' : '#FFFDE7',
                        borderRadius: '6px', padding: '8px 10px', marginBottom: '8px',
                        display: 'flex', gap: '10px', alignItems: 'flex-start'
                    }}>
                        {/* Imagen del proveedor */}
                        {item.supplier_image_url ? (
                            <img
                                src={item.supplier_image_url}
                                alt=""
                                loading="lazy"
                                onError={(e) => { e.target.style.display = 'none'; }}
                                style={{ width: '52px', height: '52px', objectFit: 'contain', borderRadius: '4px', border: `1px solid ${C.border}`, flexShrink: 0, backgroundColor: C.white }}
                            />
                        ) : (
                            isMatched && puedeCargarFoto ? (
                                <button
                                    type="button"
                                    onClick={() => setCamaraAbierta(true)}
                                    disabled={uploadingPhoto}
                                    title="Sacar una foto con la cámara y cargarla en Odoo"
                                    style={{ width: '52px', height: '52px', backgroundColor: C.infoBg, border: `1px dashed ${C.blue}`, borderRadius: '4px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '20px', flexShrink: 0, cursor: uploadingPhoto ? 'default' : 'pointer', padding: 0 }}
                                >📷</button>
                            ) : (
                                <div style={{ width: '52px', height: '52px', backgroundColor: '#EEE', borderRadius: '4px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '20px', flexShrink: 0 }}>📷</div>
                            )
                        )}

                        <div style={{ flex: 1, minWidth: 0 }}>
                            {/* Badge de match */}
                            <div style={{ display: 'flex', gap: '6px', alignItems: 'center', marginBottom: '3px', flexWrap: 'wrap' }}>
                                <span style={{
                                    fontSize: '10px', fontWeight: 'bold', padding: '2px 7px', borderRadius: '3px',
                                    backgroundColor: item.supplier_match_level === 'exact_code' ? C.successBg : item.supplier_match_level === 'manual' ? C.infoBg : C.warningBg,
                                    color: item.supplier_match_level === 'exact_code' ? C.success : item.supplier_match_level === 'manual' ? C.blue : C.warning
                                }}>
                                    {item.supplier_match_level === 'exact_code' ? '✓ SKU exacto'
                                     : item.supplier_match_level === 'manual' ? '⚡ Manual'
                                     : `≈ Similar ${Math.round(item.supplier_confidence * 100)}%`}
                                </span>
                                {item.supplier_sku && (
                                    <code style={{ fontSize: '10px', color: C.gray }}>{item.supplier_sku}</code>
                                )}
                            </div>

                            {/* Nombre del producto proveedor */}
                            <p style={{ fontSize: '11px', color: C.text, margin: '0 0 4px', lineHeight: '1.3', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {item.supplier_product_name_matched}
                            </p>

                            {/* ¿Es correcto? — solo para fuzzy sin confirmar */}
                            {item.supplier_match_level === 'fuzzy' && !supplierMatchConfirmed && (
                                <div style={{ display: 'flex', gap: '6px', marginTop: '4px' }}>
                                    <button
                                        onClick={() => setSupplierMatchConfirmed(true)}
                                        style={{ padding: '2px 10px', fontSize: '11px', fontWeight: 'bold', borderRadius: '4px', border: `1px solid ${C.success}`, backgroundColor: C.successBg, color: C.success, cursor: 'pointer' }}
                                    >
                                        ✓ Es correcto
                                    </button>
                                    <button
                                        onClick={() => onItemUpdate(item.id, { supplier_product_id: null })}
                                        style={{ padding: '2px 10px', fontSize: '11px', fontWeight: 'bold', borderRadius: '4px', border: `1px solid ${C.error}`, backgroundColor: C.errorBg, color: C.error, cursor: 'pointer' }}
                                    >
                                        ✗ No es este
                                    </button>
                                </div>
                            )}

                            {/* Botón subir foto */}
                            {isMatched && item.supplier_image_url && (
                                <button
                                    onClick={handleUploadPhoto}
                                    disabled={uploadingPhoto || photoOk}
                                    style={{
                                        marginTop: '5px', padding: '3px 10px', fontSize: '11px', fontWeight: 'bold',
                                        borderRadius: '4px', cursor: uploadingPhoto || photoOk ? 'default' : 'pointer',
                                        border: `1px solid ${photoOk ? C.success : C.blue}`,
                                        backgroundColor: photoOk ? C.successBg : C.infoBg,
                                        color: photoOk ? C.success : C.blue
                                    }}
                                >
                                    {photoOk ? '✅ Foto subida a Odoo' : uploadingPhoto ? '⏳ Subiendo...' : '📷 Subir foto a Odoo'}
                                </button>
                            )}
                        </div>
                    </div>
                )}

                {/* Cantidad + Precio factura + Pack */}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', marginBottom: '8px' }}>
                    <span style={{ fontSize: '12px', color: C.gray }}>
                        Cant.: <strong style={{ color: C.text, fontVariantNumeric: 'tabular-nums' }}>{item.cantidad}</strong>
                    </span>
                    <span style={{ fontSize: '12px', color: C.gray }}>
                        Precio: <strong style={{ color: C.text }}>{fmtARS(item.precio_unitario)}</strong>
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', border: `1px solid ${C.border}`, borderRadius: '4px', padding: '2px 8px', backgroundColor: '#FAFAFA' }}>
                        <span style={{ fontSize: '11px', color: C.gray, fontWeight: 'bold' }}>÷</span>
                        <PackInput value={packSize} onSave={(v) => onItemUpdate(item.id, { pack_size: v })} />
                    </div>
                    {packSize > 1 && (
                        <span style={{ fontSize: '12px', color: C.gray }}>
                            Unit: <strong>{fmtARS(costoUnitario)}</strong>
                        </span>
                    )}
                </div>

                {/* Cálculo de precios: descuento → costo neto → markup → lista */}
                {isMatched && (
                    <div style={{ borderTop: `1px dashed ${C.border}`, paddingTop: '8px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        {/* Descuento */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <span style={{ fontSize: '11px', color: C.gray, width: '50px' }}>Dto %</span>
                                <input
                                    type="number"
                                    value={item.discount_override !== null && item.discount_override !== undefined ? item.discount_override : ''}
                                    placeholder={String(ingreso.default_discount || 0)}
                                    min="0" max="100" step="0.5"
                                    onChange={(e) => {
                                        const v = e.target.value === '' ? null : parseFloat(e.target.value);
                                        onItemUpdate(item.id, { discount_override: v });
                                    }}
                                    style={{ width: '54px', padding: '3px 6px', border: `1px solid ${C.border}`, borderRadius: '4px', fontSize: '12px', textAlign: 'right' }}
                                />
                            </div>
                            <span style={{ fontSize: '11px', color: C.gray }}>→</span>
                            <span style={{ fontSize: '12px' }}>
                                Costo neto: <strong style={{ color: effectiveDiscount > 0 ? C.success : C.text }}>{fmtARS(costoConDescuento)}</strong>
                            </span>
                        </div>

                        {/* Envío prorrateado — solo se muestra si hay costo de envío */}
                        {envioUnitario > 0 && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', paddingLeft: '58px' }}>
                                <span style={{ fontSize: '11px', color: C.gray }}>→</span>
                                <span style={{ fontSize: '12px' }}>
                                    🚚 Envío: <strong style={{ color: '#7B61FF' }}>+{fmtARS(envioUnitario)}</strong>
                                    <span style={{ color: C.gray, marginLeft: '6px' }}>= </span>
                                    <strong style={{ color: C.text }}>Costo real: {fmtARS(costoConEnvio)}</strong>
                                </span>
                            </div>
                        )}

                        {/* Markup + precio editable */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <span style={{ fontSize: '11px', color: C.gray, width: '50px' }}>Mkp %</span>
                                <input
                                    type="number"
                                    value={item.markup_override !== null && item.markup_override !== undefined ? item.markup_override : ''}
                                    placeholder={String(ingreso.default_markup || 0)}
                                    min="0" step="0.5"
                                    onChange={(e) => {
                                        const v = e.target.value === '' ? null : parseFloat(e.target.value);
                                        onItemUpdate(item.id, { markup_override: v });
                                        setEditandoPrecio(false);
                                    }}
                                    style={{ width: '54px', padding: '3px 6px', border: `1px solid ${C.border}`, borderRadius: '4px', fontSize: '12px', textAlign: 'right' }}
                                />
                            </div>
                            <span style={{ fontSize: '11px', color: C.gray }}>→</span>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                                <span style={{ fontSize: '11px', color: C.blue, fontWeight: 'bold' }}>Lista:</span>
                                {editandoPrecio ? (
                                    <input
                                        autoFocus
                                        type="number"
                                        min="0"
                                        value={precioVentaInput}
                                        onChange={(e) => setPrecioVentaInput(e.target.value)}
                                        onBlur={handlePrecioBlur}
                                        onKeyDown={(e) => e.key === 'Enter' && handlePrecioBlur()}
                                        style={{ width: '80px', padding: '3px 6px', border: `2px solid ${C.blue}`, borderRadius: '4px', fontSize: '13px', fontWeight: 'bold', color: C.blue, textAlign: 'right' }}
                                    />
                                ) : (
                                    <span
                                        onClick={() => { setPrecioVentaInput(String(nuevoPrecioLista || '')); setEditandoPrecio(true); }}
                                        title="Click para editar el precio de venta"
                                        style={{ fontSize: '13px', fontWeight: 'bold', color: nuevoPrecioLista ? C.blue : C.gray, cursor: 'pointer', borderBottom: `1px dashed ${C.blue}`, paddingBottom: '1px' }}
                                    >
                                        {nuevoPrecioLista ? fmtARS(nuevoPrecioLista) : '—'}
                                    </span>
                                )}
                                {!editandoPrecio && nuevoPrecioLista && (
                                    <span style={{ fontSize: '10px', color: C.gray }}>✏</span>
                                )}
                            </div>
                        </div>

                        {/* Apply checkboxes */}
                        <div style={{ display: 'flex', gap: '12px', marginTop: '2px' }}>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11px', cursor: 'pointer' }}>
                                <input type="checkbox" checked={Boolean(item.apply_cost)} onChange={(e) => onItemUpdate(item.id, { apply_cost: e.target.checked })} />
                                Aplicar costo
                            </label>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11px', cursor: 'pointer' }}>
                                <input type="checkbox" checked={Boolean(item.apply_price)} onChange={(e) => onItemUpdate(item.id, { apply_price: e.target.checked })} />
                                Aplicar lista
                            </label>
                        </div>
                    </div>
                )}

                {/* Acciones para nuevos */}
                {isNew && !isRejected && (
                    <div style={{ marginTop: '10px', display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                        {item.match_level === 'fuzzy_name' && item.odoo_product_id && (
                            <>
                                <span style={{ fontSize: '12px', color: C.text }}>
                                    Parecido: <strong>{item.odoo_product_name}</strong>
                                    {item.confidence_match > 0 ? ` (${Math.round(item.confidence_match * 100)}%)` : ''}. Hay que confirmarlo.
                                </span>
                                <button
                                    onClick={() => onLinked(item.id, item.odoo_product_id)}
                                    style={{ padding: '6px 14px', fontSize: '12px', fontWeight: 'bold', borderRadius: '4px', border: `1px solid ${C.success}`, backgroundColor: C.success, color: C.white, cursor: 'pointer' }}
                                >
                                    Confirmar
                                </button>
                            </>
                        )}
                        <button
                            onClick={() => setLinkingOpen(true)}
                            style={{ padding: '6px 14px', fontSize: '12px', fontWeight: 'bold', borderRadius: '4px', border: `1px solid ${C.secondary}`, backgroundColor: C.secondary, color: C.white, cursor: 'pointer' }}
                        >
                            🔗 Vincular
                        </button>
                        <button
                            onClick={() => onCreated(item.id)}
                            disabled={creating === item.id}
                            style={{ padding: '6px 14px', fontSize: '12px', fontWeight: 'bold', borderRadius: '4px', border: `1px solid ${creating === item.id ? '#ccc' : C.primary}`, backgroundColor: creating === item.id ? '#f5f5f5' : C.primary, color: creating === item.id ? '#aaa' : C.white, cursor: creating === item.id ? 'not-allowed' : 'pointer' }}
                        >
                            {creating === item.id ? '⏳ Creando...' : '+ Crear en Odoo'}
                        </button>
                        {onPreventaLink && (
                            <button
                                onClick={() => onPreventaLink(item)}
                                title="Vincular a una cotización de Preventas"
                                style={{ padding: '6px 14px', fontSize: '12px', fontWeight: 'bold', borderRadius: '4px', border: `1px solid ${C.preventa}`, backgroundColor: C.white, color: C.preventa, cursor: 'pointer' }}
                            >
                                🛒 Vincular a Preventa
                            </button>
                        )}
                        {/* Con unidades en preventa no se ofrece: esa cantidad sigue contando para preventa */}
                        {!(item.preventa_qty_confirmed > 0) && (
                            <button
                                onClick={() => onReject(item.id)}
                                style={{ padding: '6px 14px', fontSize: '12px', fontWeight: 'bold', borderRadius: '4px', border: `1px solid ${C.error}`, backgroundColor: 'transparent', color: C.error, cursor: 'pointer' }}
                            >
                                Descartar
                            </button>
                        )}
                        {item.error_match && (
                            <span style={{ fontSize: '11px', color: C.error, alignSelf: 'center' }}>{item.error_match}</span>
                        )}
                    </div>
                )}
            </div>

            {/* COLUMNA DERECHA para nuevos: sugerencias de vinculación */}
            {isNew && !isRejected && (
                <SugerenciasVinculo
                    item={item}
                    excluirOdooId={item.match_level === 'fuzzy_name' ? item.odoo_product_id : null}
                    isMobile={isMobile}
                    onLink={(p) => onLinked(item.id, p.odoo_id)}
                />
            )}

            {/* FLECHA separadora */}
            {isMatched && !isMobile && (
                <div style={{ display: 'flex', alignItems: 'center', padding: '0 8px', color: '#BDBDBD', fontSize: '18px', flexShrink: 0 }}>
                    →
                </div>
            )}

            {/* COLUMNA DERECHA: datos de Odoo */}
            {isMatched && (
                <div style={{ flex: isMobile ? 'none' : 1, padding: '12px 14px', backgroundColor: '#FAFAFA', borderLeft: isMobile ? 'none' : `1px solid ${C.border}`, borderTop: isMobile ? `1px solid ${C.border}` : 'none', minWidth: 0 }}>
                    <VinculoProveedor item={item} ingreso={ingreso} onCambio={onVinculoCambio} foto={fotoVinculo} />
                    <div style={{ display: 'flex', gap: '10px' }}>
                        {/* Imagen + cargar o cambiar la foto en Odoo */}
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px', flexShrink: 0, width: '84px' }}>
                            <OdooImage odooId={item.odoo_product_id} version={photoVersion} />
                            {onUploadPhoto && (item.odoo_company || 'neggo') === 'neggo' && (
                                <>
                                    {ventanaCamara}
                                    <button
                                        onClick={() => setCamaraAbierta(true)}
                                        disabled={uploadingPhoto}
                                        title={tieneFoto ? 'Reemplazar la foto del producto en Odoo' : 'Cargar una foto al producto en Odoo'}
                                        style={{
                                            padding: '3px 6px', fontSize: '10px', fontWeight: 'bold', borderRadius: '4px',
                                            cursor: uploadingPhoto ? 'default' : 'pointer', whiteSpace: 'nowrap',
                                            border: `1px solid ${photoOk ? C.success : tieneFoto ? C.border : C.blue}`,
                                            backgroundColor: photoOk ? C.successBg : tieneFoto ? C.white : C.infoBg,
                                            color: photoOk ? C.success : tieneFoto ? C.gray : C.blue,
                                        }}
                                    >
                                        {uploadingPhoto ? '⏳ Subiendo...' : photoOk ? '✅ Guardada' : tieneFoto ? '📷 Cambiar' : '📷 Cargar foto'}
                                    </button>
                                </>
                            )}
                            {photoError && (
                                <span style={{ fontSize: '10px', color: C.error, textAlign: 'center', lineHeight: '1.2' }}>{photoError}</span>
                            )}
                            {onPublishWhatsApp && tieneFoto && (item.odoo_company || 'neggo') === 'neggo' && (
                                <button
                                    onClick={onPublishWhatsApp}
                                    title="Programar la publicación de este producto en el grupo de WhatsApp"
                                    style={{ padding: '3px 6px', fontSize: '10px', fontWeight: 'bold', borderRadius: '4px', cursor: 'pointer', whiteSpace: 'nowrap', border: `1px solid ${C.primary}`, backgroundColor: C.white, color: C.primary }}
                                >
                                    📣 WhatsApp
                                </button>
                            )}
                        </div>

                        <div style={{ flex: 1, minWidth: 0 }}>
                            {/* Estado */}
                            <span style={{
                                fontSize: '10px', fontWeight: 'bold', padding: '2px 7px', borderRadius: '3px',
                                backgroundColor: isInactive ? C.warningBg : C.successBg,
                                color: isInactive ? C.warning : C.success
                            }}>
                                {isInactive ? 'INACTIVO' : 'ACTIVO'}
                            </span>

                            {/* Nombre */}
                            {editandoNombre ? (
                                <div style={{ margin: '6px 0 8px' }}>{inputNombre('12px')}</div>
                            ) : (
                                <p
                                    onClick={empezarEdicionNombre}
                                    style={{ fontSize: '12px', fontWeight: 'bold', color: C.text, margin: '6px 0 8px', lineHeight: '1.3', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', cursor: onUpdateOdooProduct ? 'pointer' : 'default' }}
                                    title={onUpdateOdooProduct ? `${item.odoo_product_name} — click para editar el nombre` : item.odoo_product_name}
                                >
                                    {item.odoo_product_name}
                                    {onUpdateOdooProduct && <span style={{ color: C.gray, fontWeight: 'normal', marginLeft: '4px' }}>✏</span>}
                                </p>
                            )}

                            {/* Ref interna (editable) */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', marginBottom: '4px' }}>
                                <span style={{ fontSize: '10px', color: C.gray, width: '28px', flexShrink: 0 }}>Ref</span>
                                {editandoRef ? (
                                    <input
                                        autoFocus
                                        value={refInput}
                                        onChange={(e) => setRefInput(e.target.value)}
                                        onBlur={async () => { await saveOdooField('default_code', refInput); setEditandoRef(false); }}
                                        onKeyDown={async (e) => { if (e.key === 'Enter') { await saveOdooField('default_code', refInput); setEditandoRef(false); } if (e.key === 'Escape') setEditandoRef(false); }}
                                        style={{ flex: 1, padding: '2px 6px', border: `2px solid ${C.primary}`, borderRadius: '4px', fontSize: '11px', fontFamily: 'monospace' }}
                                    />
                                ) : (
                                    <span
                                        onClick={() => { setRefInput(item.odoo_internal_ref || ''); setEditandoRef(true); }}
                                        title="Click para editar la referencia interna"
                                        style={{ fontSize: '11px', fontFamily: 'monospace', color: item.odoo_internal_ref ? C.text : C.gray, cursor: 'pointer', borderBottom: `1px dashed ${C.border}`, flex: 1 }}
                                    >
                                        {item.odoo_internal_ref || 'Sin referencia ✏'}
                                        {item.odoo_internal_ref && <span style={{ color: C.gray, marginLeft: '4px' }}>✏</span>}
                                    </span>
                                )}
                            </div>

                            {/* Barcode (editable) */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', marginBottom: '8px' }}>
                                <span style={{ fontSize: '10px', color: C.gray, width: '28px', flexShrink: 0 }}>EAN</span>
                                {editandoBarcode ? (
                                    <input
                                        autoFocus
                                        value={barcodeInput}
                                        onChange={(e) => setBarcodeInput(e.target.value)}
                                        onBlur={async () => { await saveOdooField('barcode', barcodeInput); setEditandoBarcode(false); }}
                                        onKeyDown={async (e) => { if (e.key === 'Enter') { await saveOdooField('barcode', barcodeInput); setEditandoBarcode(false); } if (e.key === 'Escape') setEditandoBarcode(false); }}
                                        style={{ flex: 1, padding: '2px 6px', border: `2px solid ${C.primary}`, borderRadius: '4px', fontSize: '11px', fontFamily: 'monospace' }}
                                    />
                                ) : (
                                    <span
                                        onClick={() => { setBarcodeInput(item.odoo_barcode || ''); setEditandoBarcode(true); }}
                                        title="Click para editar el código de barras"
                                        style={{ fontSize: '11px', fontFamily: 'monospace', color: item.odoo_barcode ? C.text : C.gray, cursor: 'pointer', borderBottom: `1px dashed ${C.border}`, flex: 1 }}
                                    >
                                        {item.odoo_barcode || 'Sin código de barras ✏'}
                                        {item.odoo_barcode && <span style={{ color: C.gray, marginLeft: '4px' }}>✏</span>}
                                    </span>
                                )}
                                {savingOdoo && <span style={{ fontSize: '10px', color: C.gray }}>⏳</span>}
                            </div>

                            {/* Campos adicionales de Odoo */}
                            <div style={{ borderTop: `1px solid ${C.border}`, paddingTop: '8px', marginBottom: '8px', display: 'flex', flexDirection: 'column', gap: '5px' }}>

                                {/* Toggles: POS + Web */}
                                <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                                    <label style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '11px', cursor: onUpdateOdooProduct ? 'pointer' : 'default', userSelect: 'none', color: C.text }}>
                                        <input
                                            type="checkbox"
                                            checked={item.odoo_available_in_pos ?? false}
                                            disabled={!onUpdateOdooProduct}
                                            onChange={e => saveOdooField('available_in_pos', e.target.checked)}
                                            style={{ cursor: onUpdateOdooProduct ? 'pointer' : 'default' }}
                                        />
                                        POS
                                    </label>
                                    <label style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '11px', cursor: onUpdateOdooProduct ? 'pointer' : 'default', userSelect: 'none', color: C.text }}>
                                        <input
                                            type="checkbox"
                                            checked={item.odoo_is_published ?? false}
                                            disabled={!onUpdateOdooProduct}
                                            onChange={e => saveOdooField('is_published', e.target.checked)}
                                            style={{ cursor: onUpdateOdooProduct ? 'pointer' : 'default' }}
                                        />
                                        Web
                                    </label>
                                </div>

                                {/* Categoría de producto */}
                                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                    <span style={{ fontSize: '10px', color: C.gray, width: '34px', flexShrink: 0 }}>Categ</span>
                                    {editandoCateg && odooCategories.length > 0 ? (
                                        <select
                                            autoFocus
                                            defaultValue={item.odoo_categ_id || ''}
                                            onBlur={e => {
                                                const opt = odooCategories.find(c => c.id === parseInt(e.target.value, 10));
                                                if (opt) saveOdooFields({ categ_id: opt.id, categ_name: opt.complete_name || opt.name });
                                                setEditandoCateg(false);
                                            }}
                                            onChange={e => {
                                                const opt = odooCategories.find(c => c.id === parseInt(e.target.value, 10));
                                                if (opt) saveOdooFields({ categ_id: opt.id, categ_name: opt.complete_name || opt.name });
                                                setEditandoCateg(false);
                                            }}
                                            style={{ flex: 1, padding: '2px 4px', border: `2px solid ${C.primary}`, borderRadius: '4px', fontSize: '11px' }}
                                        >
                                            <option value="">— seleccionar —</option>
                                            {odooCategories.map(c => <option key={c.id} value={c.id}>{c.complete_name || c.name}</option>)}
                                        </select>
                                    ) : (
                                        <span
                                            onClick={() => onUpdateOdooProduct && setEditandoCateg(true)}
                                            title={onUpdateOdooProduct ? 'Click para editar la categoría' : undefined}
                                            style={{ fontSize: '11px', color: item.odoo_categ_name ? C.text : C.gray, cursor: onUpdateOdooProduct ? 'pointer' : 'default', borderBottom: onUpdateOdooProduct ? `1px dashed ${C.border}` : 'none', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                                        >
                                            {item.odoo_categ_name || 'Sin categoría'}
                                            {onUpdateOdooProduct && <span style={{ color: C.gray, marginLeft: '4px' }}>✏</span>}
                                        </span>
                                    )}
                                </div>

                                {/* Categoría web */}
                                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                    <span style={{ fontSize: '10px', color: C.gray, width: '34px', flexShrink: 0 }}>Web</span>
                                    {editandoWebCateg && odooWebCategories.length > 0 ? (
                                        <select
                                            autoFocus
                                            defaultValue={item.odoo_web_categ_id || ''}
                                            onBlur={e => {
                                                const opt = odooWebCategories.find(c => c.id === parseInt(e.target.value, 10));
                                                saveOdooFields({ website_categ_id: opt?.id || null, web_categ_name: opt?.name || null });
                                                setEditandoWebCateg(false);
                                            }}
                                            onChange={e => {
                                                const opt = odooWebCategories.find(c => c.id === parseInt(e.target.value, 10));
                                                saveOdooFields({ website_categ_id: opt?.id || null, web_categ_name: opt?.name || null });
                                                setEditandoWebCateg(false);
                                            }}
                                            style={{ flex: 1, padding: '2px 4px', border: `2px solid ${C.primary}`, borderRadius: '4px', fontSize: '11px' }}
                                        >
                                            <option value="">— sin categoría web —</option>
                                            {odooWebCategories.map(c => <option key={c.id} value={c.id}>{c.complete_name || c.name}</option>)}
                                        </select>
                                    ) : (
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flex: 1, minWidth: 0 }}>
                                            <span
                                                onClick={() => onUpdateOdooProduct && setEditandoWebCateg(true)}
                                                title={onUpdateOdooProduct ? 'Click para editar la categoría web' : undefined}
                                                style={{ fontSize: '11px', color: item.odoo_web_categ_name ? C.text : C.gray, cursor: onUpdateOdooProduct ? 'pointer' : 'default', borderBottom: onUpdateOdooProduct ? `1px dashed ${C.border}` : 'none', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                                            >
                                                {item.odoo_web_categ_name || 'Sin categoría web'}
                                                {onUpdateOdooProduct && <span style={{ color: C.gray, marginLeft: '4px' }}>✏</span>}
                                            </span>
                                            {/* Botón para asignar categ. web buscando por nombre de la categ. interna */}
                                            {!item.odoo_web_categ_id && item.odoo_categ_id && onAssignWebCateg && (
                                                <button
                                                    onClick={async () => {
                                                        setAssigningWebCateg(true);
                                                        try { await onAssignWebCateg(item.id); }
                                                        catch (_) {}
                                                        finally { setAssigningWebCateg(false); }
                                                    }}
                                                    disabled={assigningWebCateg}
                                                    title={`Buscar categoría web por nombre "${item.odoo_categ_name}" y asignarla`}
                                                    style={{ fontSize: '10px', padding: '1px 6px', borderRadius: '3px', border: `1px solid ${C.primary}`, backgroundColor: 'transparent', color: C.primary, cursor: assigningWebCateg ? 'not-allowed' : 'pointer', opacity: assigningWebCateg ? 0.5 : 1, whiteSpace: 'nowrap', flexShrink: 0 }}
                                                >
                                                    {assigningWebCateg ? '⏳' : '↓ Categ.'}
                                                </button>
                                            )}
                                        </div>
                                    )}
                                </div>

                                {/* Proveedor — muestra siempre; si no hay y hay proveedor en el ingreso, permite asignar */}
                                {(item.odoo_vendor_name || (ingreso.supplier_id && item.odoo_product_id)) && (
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                        <span style={{ fontSize: '10px', color: C.gray, width: '34px', flexShrink: 0 }}>Prov</span>
                                        {item.odoo_vendor_name ? (
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flex: 1, minWidth: 0 }}>
                                                <span style={{ fontSize: '11px', color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.odoo_vendor_name}</span>
                                                {/* Otro proveedor en Odoo: ofrecer dejar el del ingreso como principal */}
                                                {onAssignSupplier && ingreso.supplier_name && !esMismoProveedor(item.odoo_vendor_name, ingreso.supplier_name) && (
                                                    <button
                                                        onClick={async () => {
                                                            setAssigningSupplier(true);
                                                            try { await onAssignSupplier(item.id); }
                                                            catch (_) {}
                                                            finally { setAssigningSupplier(false); }
                                                        }}
                                                        disabled={assigningSupplier}
                                                        title={`Dejar "${ingreso.supplier_name}" como proveedor principal en Odoo ("${item.odoo_vendor_name}" queda como alternativo)`}
                                                        style={{ fontSize: '10px', padding: '1px 6px', borderRadius: '3px', border: `1px solid ${C.blue}`, backgroundColor: 'transparent', color: C.blue, cursor: assigningSupplier ? 'not-allowed' : 'pointer', opacity: assigningSupplier ? 0.5 : 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '120px', marginLeft: 'auto' }}
                                                    >
                                                        {assigningSupplier ? '⏳' : `+ ${ingreso.supplier_name}`}
                                                    </button>
                                                )}
                                            </div>
                                        ) : (
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flex: 1 }}>
                                                <span style={{ fontSize: '11px', color: C.gray, fontStyle: 'italic' }}>Sin proveedor</span>
                                                {onAssignSupplier && (
                                                    <button
                                                        onClick={async () => {
                                                            setAssigningSupplier(true);
                                                            try { await onAssignSupplier(item.id); }
                                                            catch (_) {}
                                                            finally { setAssigningSupplier(false); }
                                                        }}
                                                        disabled={assigningSupplier}
                                                        title={`Asignar "${ingreso.supplier_name}" como proveedor en Odoo`}
                                                        style={{ fontSize: '10px', padding: '1px 6px', borderRadius: '3px', border: `1px solid ${C.blue}`, backgroundColor: 'transparent', color: C.blue, cursor: assigningSupplier ? 'not-allowed' : 'pointer', opacity: assigningSupplier ? 0.5 : 1, whiteSpace: 'nowrap', flexShrink: 0 }}
                                                    >
                                                        {assigningSupplier ? '⏳' : '+ Asignar'}
                                                    </button>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>

                            {/* Costo Odoo + PVP + delta */}
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '5px', marginBottom: '8px' }}>
                                <div style={{ backgroundColor: C.white, border: `1px solid ${hayAlerta ? '#FFB74D' : C.border}`, borderRadius: '4px', padding: '5px 8px' }}>
                                    <div style={{ fontSize: '9px', color: C.gray, textTransform: 'uppercase', fontWeight: 'bold', marginBottom: '2px' }}>Costo Odoo</div>
                                    <div style={{ fontSize: '12px', fontWeight: 'bold', color: hayAlerta ? C.warning : C.text }}>{fmtARS(costoAnterior)}</div>
                                    {diff !== null && (
                                        <div style={{ fontSize: '10px', fontWeight: 'bold', color: parseFloat(diff) > 0 ? C.warning : C.success }}>
                                            {parseFloat(diff) > 0 ? '▲' : '▼'} {Math.abs(diff)}%
                                        </div>
                                    )}
                                </div>
                                <div style={{ backgroundColor: C.white, border: `1px solid ${C.border}`, borderRadius: '4px', padding: '5px 8px' }}>
                                    <div style={{ fontSize: '9px', color: C.gray, textTransform: 'uppercase', fontWeight: 'bold', marginBottom: '2px' }}>PVP Odoo actual</div>
                                    <div style={{ fontSize: '12px', fontWeight: 'bold', color: C.blue }}>{fmtARS(item.odoo_list_price)}</div>
                                </div>
                            </div>

                            {/* Acciones */}
                            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                {isInactive && (
                                    <button onClick={() => onReactivate(item.id, item.odoo_product_id)} disabled={reactivating === item.id}
                                        style={{ padding: '4px 10px', fontSize: '11px', fontWeight: 'bold', borderRadius: '4px', border: `1px solid ${C.success}`, backgroundColor: C.success, color: C.white, cursor: reactivating === item.id ? 'not-allowed' : 'pointer', opacity: reactivating === item.id ? 0.6 : 1 }}>
                                        {reactivating === item.id ? '⏳' : '⚡ Reactivar'}
                                    </button>
                                )}
                                {item.odoo_product_id && (
                                    <button onClick={() => onReponer?.(item)} disabled={reponiendo === item.id}
                                        title="Sumar a la cola de Reposición"
                                        style={{ padding: '4px 10px', fontSize: '11px', fontWeight: 'bold', borderRadius: '4px', border: `1px solid ${C.primary}`, backgroundColor: 'transparent', color: C.primary, cursor: reponiendo === item.id ? 'not-allowed' : 'pointer', opacity: reponiendo === item.id ? 0.6 : 1 }}>
                                        {reponiendo === item.id ? '⏳' : '📦 Reponer'}
                                    </button>
                                )}
                                {puedeArchivar && (confirmArchivar ? (
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '11px', color: C.text }}>
                                        ¿Archivar en Odoo?
                                        <button onClick={archivarAhora}
                                            style={{ padding: '4px 10px', fontSize: '11px', fontWeight: 'bold', borderRadius: '4px', border: `1px solid ${C.error}`, backgroundColor: C.error, color: C.white, cursor: 'pointer' }}>
                                            Sí, archivar
                                        </button>
                                        <button onClick={() => setConfirmArchivar(false)}
                                            style={{ padding: '4px 10px', fontSize: '11px', fontWeight: 'bold', borderRadius: '4px', border: `1px solid ${C.gray}`, backgroundColor: 'transparent', color: C.gray, cursor: 'pointer' }}>
                                            No
                                        </button>
                                    </span>
                                ) : (
                                    <button onClick={() => setConfirmArchivar(true)} disabled={archivando === item.id}
                                        title="Archivar el producto en Odoo Neggo (lo saca del PdV y lo suma a Reposición como agotado)"
                                        style={{ padding: '4px 10px', fontSize: '11px', fontWeight: 'bold', borderRadius: '4px', border: `1px solid ${C.warning}`, backgroundColor: 'transparent', color: C.warning, cursor: archivando === item.id ? 'not-allowed' : 'pointer', opacity: archivando === item.id ? 0.6 : 1 }}>
                                        {archivando === item.id ? '⏳ Archivando...' : '🗄 Archivar'}
                                    </button>
                                ))}
                                <button onClick={() => setLinkingOpen(true)}
                                    style={{ padding: '4px 10px', fontSize: '11px', fontWeight: 'bold', borderRadius: '4px', border: `1px solid ${C.blue}`, backgroundColor: 'transparent', color: C.blue, cursor: 'pointer' }}>
                                    🔗 Cambiar
                                </button>
                                <button onClick={() => onLinked(item.id, null)}
                                    style={{ padding: '4px 10px', fontSize: '11px', fontWeight: 'bold', borderRadius: '4px', border: `1px solid ${C.gray}`, backgroundColor: 'transparent', color: C.gray, cursor: 'pointer' }}>
                                    ✕ Desvincular
                                </button>
                                <button onClick={() => onReject(item.id)}
                                    style={{ padding: '4px 10px', fontSize: '11px', fontWeight: 'bold', borderRadius: '4px', border: `1px solid ${C.error}`, backgroundColor: 'transparent', color: C.error, cursor: 'pointer' }}>
                                    Rechazar
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {linkingModal}
        </div>
    );
}

// =============================================
// Barra de filtros
// =============================================
function FilterBar({ filterText, setFilterText, filterMissingBarcode, setFilterMissingBarcode, filterMissingRef, setFilterMissingRef, filterCostDiff, setFilterCostDiff }) {
    const isMobile = useIsMobile();
    const active = filterMissingBarcode || filterMissingRef || filterCostDiff || filterText;

    const chipStyle = (on, warn) => ({
        padding: isMobile ? '10px 12px' : '6px 12px',
        fontSize: '12px', fontWeight: 'bold',
        borderRadius: '8px', cursor: 'pointer', whiteSpace: 'nowrap',
        minHeight: isMobile ? 40 : undefined,
        border: `1px solid ${on ? (warn ? C.warning : C.primary) : C.border}`,
        backgroundColor: on ? (warn ? C.warningBg : '#EEF2FF') : C.white,
        color: on ? (warn ? C.warning : C.primary) : C.gray
    });

    return (
        <div style={{ display: 'flex', gap: '8px', padding: isMobile ? '10px 12px' : '10px 16px', borderTop: `1px solid ${C.border}`, backgroundColor: '#FAFAFA', flexWrap: 'wrap', alignItems: 'center' }}>
            <input
                type="text"
                placeholder={isMobile ? '🔍 Buscar…' : '🔍 Filtrar por código, descripción o nombre Odoo...'}
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                style={{ flex: '1 1 100%', minWidth: 0, padding: isMobile ? '10px 12px' : '7px 12px', border: `1px solid ${C.border}`, borderRadius: '8px', fontSize: '14px', boxSizing: 'border-box' }}
            />
            <button onClick={() => setFilterMissingBarcode(!filterMissingBarcode)} style={chipStyle(filterMissingBarcode, false)} title="Solo sin EAN en Odoo">
                📷 Sin EAN
            </button>
            <button onClick={() => setFilterMissingRef(!filterMissingRef)} style={chipStyle(filterMissingRef, false)} title="Solo sin referencia interna">
                # Sin Ref
            </button>
            <button onClick={() => setFilterCostDiff(!filterCostDiff)} style={chipStyle(filterCostDiff, true)} title="Solo con diferencia de costo >5%">
                ▲ Dif. Costo
            </button>
            {active && (
                <button
                    onClick={() => { setFilterText(''); setFilterMissingBarcode(false); setFilterMissingRef(false); setFilterCostDiff(false); }}
                    style={{ ...chipStyle(true, false), borderColor: C.error, backgroundColor: C.errorBg, color: C.error }}
                >
                    ✕ Limpiar
                </button>
            )}
        </div>
    );
}

// =============================================
// Modal crear producto en Odoo
// =============================================
function CreateOdooModal({ item, ingreso, onConfirm, onCancel }) {
    const { onDragStart, dragStyle, containerStyle, overlayStyle } = useDraggable();
    const markup      = ingreso?.default_markup || 0;
    const prefix      = ingreso?.supplier_prefix || '';

    // Costo real = precio_unitario / pack_size → descuento → + porción de envío
    const packSize        = Math.max(1, parseInt(item.pack_size || 1, 10));
    const costoBase       = parseFloat(item.precio_unitario || 0) / packSize;
    const discount        = item.discount_override !== null && item.discount_override !== undefined
        ? parseFloat(item.discount_override)
        : (ingreso?.default_discount || 0);
    const costoConDto     = discount > 0
        ? Math.round(costoBase * (1 - discount / 100) * 100) / 100
        : costoBase;
    const totalMonto      = parseFloat(ingreso?.total_monto || 0);
    const costoEnvio      = parseFloat(ingreso?.costo_envio || 0);
    const participacion   = (totalMonto > 0 && item.subtotal > 0)
        ? parseFloat(item.subtotal) / totalMonto
        : 0;
    const envioUnitario   = (costoEnvio > 0 && item.cantidad > 0)
        ? Math.round(costoEnvio * participacion / (item.cantidad * packSize) * 100) / 100
        : 0;
    const cost            = Math.round((costoConDto + envioUnitario) * 100) / 100;
    const suggested       = markup > 0 ? Math.round(cost * (1 + markup / 100) * 100) / 100 : cost;

    const [name, setName]           = useState(item.descripcion || '');
    const [salePrice, setSalePrice] = useState(String(suggested || ''));
    const [ref, setRef]             = useState(
        prefix && item.codigo ? `${prefix}-${item.codigo}` : item.codigo || ''
    );
    const [barcode, setBarcode]     = useState('');
    const [publishPos, setPublishPos] = useState(true);
    const [publishWeb, setPublishWeb] = useState(false);

    // Búsqueda de categorías Odoo
    const [categSearch, setCategSearch] = useState('');
    const [categResults, setCategResults] = useState([]);
    const [selectedCateg, setSelectedCateg] = useState(null);
    const [loadingCateg, setLoadingCateg] = useState(false);
    const [autoWebCategId, setAutoWebCategId] = useState(null);

    useEffect(() => {
        if (!categSearch || categSearch.length < 2) { setCategResults([]); return; }
        const t = setTimeout(async () => {
            setLoadingCateg(true);
            try {
                const res = await api.get('/products/odoo/categories', { search: categSearch });
                if (res.success) setCategResults(res.data || []);
            } catch (_) {}
            finally { setLoadingCateg(false); }
        }, 350);
        return () => clearTimeout(t);
    }, [categSearch]);

    const inputStyle = {
        width: '100%', padding: '8px 10px',
        border: `1px solid ${C.border}`, borderRadius: '4px',
        fontSize: '13px', boxSizing: 'border-box'
    };
    const labelStyle = { fontSize: '11px', color: C.gray, marginBottom: '3px', display: 'block' };

    return (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, ...overlayStyle }}>
            <div style={{ backgroundColor: C.white, borderRadius: '10px', padding: '26px', width: '480px', maxWidth: '94vw', boxShadow: '0 10px 40px rgba(0,0,0,0.25)', maxHeight: '90vh', overflowY: 'auto', ...containerStyle }}>
                <h3 onMouseDown={onDragStart} style={{ color: C.primary, fontSize: '16px', margin: '0 0 4px', ...dragStyle }}>+ Crear producto en Odoo</h3>
                <p style={{ color: C.gray, fontSize: '12px', margin: '0 0 18px' }}>
                    Código CSV: <code style={{ backgroundColor: '#ECEFF1', padding: '1px 6px', borderRadius: '3px' }}>{item.codigo || 'S/COD'}</code>
                </p>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                    {/* Nombre */}
                    <div>
                        <label style={labelStyle}>Nombre del producto *</label>
                        <input style={inputStyle} value={name} onChange={e => setName(e.target.value)} />
                    </div>

                    {/* Precio costo + venta */}
                    <div style={{ display: 'flex', gap: '10px' }}>
                        <div style={{ flex: 1 }}>
                            <label style={labelStyle}>
                                Costo real
                                {packSize > 1 && <span style={{ color: C.blue }}> (÷{packSize})</span>}
                                {discount > 0 && <span style={{ color: C.success }}> −{discount}%</span>}
                                {envioUnitario > 0 && <span style={{ color: '#7B61FF' }}> +envío</span>}
                            </label>
                            <input style={{ ...inputStyle, backgroundColor: C.bg, color: C.gray }} value={fmtARS(cost)} disabled />
                        </div>
                        <div style={{ flex: 1 }}>
                            <label style={labelStyle}>Precio de venta *</label>
                            <input style={inputStyle} type="number" min="0" step="0.01"
                                value={salePrice} onChange={e => setSalePrice(e.target.value)} />
                        </div>
                    </div>

                    {/* Referencia interna */}
                    <div>
                        <label style={labelStyle}>Referencia interna {prefix && <span style={{ color: C.blue }}>(prefijo: {prefix})</span>}</label>
                        <input style={inputStyle} value={ref} onChange={e => setRef(e.target.value)} />
                    </div>

                    {/* Código de barra */}
                    <div>
                        <label style={labelStyle}>Código de barras (EAN)</label>
                        <input style={inputStyle} value={barcode} onChange={e => setBarcode(e.target.value)} placeholder="Opcional" />
                    </div>

                    {/* Categoría Odoo */}
                    <div>
                        <label style={labelStyle}>Categoría en Odoo</label>
                        {selectedCateg ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 10px', backgroundColor: C.infoBg, borderRadius: '4px', border: `1px solid #90CAF9`, fontSize: '13px' }}>
                                <span style={{ flex: 1, color: C.blue }}>{selectedCateg.complete_name}</span>
                                {autoWebCategId && <span style={{ fontSize: '11px', color: C.success }}>✓ categ. web asignada</span>}
                                <button onClick={() => { setSelectedCateg(null); setCategSearch(''); setAutoWebCategId(null); }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: C.gray, fontSize: '14px' }}>✕</button>
                            </div>
                        ) : (
                            <>
                                <input style={inputStyle} placeholder="Buscar categoría..."
                                    value={categSearch} onChange={e => setCategSearch(e.target.value)} />
                                {loadingCateg && <p style={{ fontSize: '11px', color: C.gray, margin: '4px 0' }}>Buscando...</p>}
                                {categResults.length > 0 && (
                                    <div style={{ border: `1px solid ${C.border}`, borderRadius: '4px', maxHeight: '140px', overflowY: 'auto', marginTop: '4px' }}>
                                        {categResults.map(c => (
                                            <div key={c.id} onClick={() => {
                                                setSelectedCateg(c);
                                                setCategResults([]);
                                                setCategSearch('');
                                                // Auto-buscar categoría web con el mismo nombre
                                                api.get('/products/odoo/web-categories', { search: c.name }).then(res => {
                                                    if (res.success && res.data?.length > 0) {
                                                        const exact = res.data.find(w => w.name.toLowerCase() === c.name.toLowerCase());
                                                        setAutoWebCategId((exact || res.data[0]).id);
                                                    }
                                                }).catch(() => {});
                                            }}
                                                style={{ padding: '7px 10px', cursor: 'pointer', fontSize: '12px', borderBottom: `1px solid ${C.border}` }}
                                                onMouseEnter={e => e.currentTarget.style.backgroundColor = C.infoBg}
                                                onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}
                                            >
                                                {c.complete_name}
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </>
                        )}
                    </div>

                    {/* Publicaciones */}
                    <div style={{ display: 'flex', gap: '20px', paddingTop: '4px' }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', cursor: 'pointer' }}>
                            <input type="checkbox" checked={publishPos} onChange={e => setPublishPos(e.target.checked)} />
                            Publicar en punto de venta
                        </label>
                        <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', cursor: 'pointer' }}>
                            <input type="checkbox" checked={publishWeb} onChange={e => setPublishWeb(e.target.checked)} />
                            Publicar en web
                        </label>
                    </div>
                </div>

                <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end', marginTop: '22px' }}>
                    <button onClick={onCancel}
                        style={{ padding: '9px 20px', borderRadius: '6px', border: `1px solid ${C.border}`, backgroundColor: C.white, color: C.text, cursor: 'pointer', fontSize: '14px' }}>
                        Cancelar
                    </button>
                    <button
                        onClick={() => onConfirm({
                            name: name.trim(),
                            sale_price: parseFloat(salePrice) || undefined,
                            default_code: ref.trim(),
                            barcode: barcode.trim() || undefined,
                            categ_id: selectedCateg?.id || undefined,
                            website_categ_id: autoWebCategId || undefined,
                            publish_pos: publishPos,
                            publish_web: publishWeb,
                        })}
                        disabled={!name.trim()}
                        style={{ padding: '9px 20px', borderRadius: '6px', border: 'none', backgroundColor: C.primary, color: C.white, cursor: name.trim() ? 'pointer' : 'not-allowed', fontSize: '14px', fontWeight: 'bold', opacity: name.trim() ? 1 : 0.6 }}>
                        Crear en Odoo
                    </button>
                </div>
            </div>
        </div>
    );
}

// =============================================
// Modal partner Odoo (purchase.order)
// =============================================
function PartnerModal({ onConfirm, onCancel, titulo, subtitulo }) {
    const [search, setSearch]     = useState('');
    const [partners, setPartners] = useState([]);
    const [loading, setLoading]   = useState(false);
    const [selected, setSelected] = useState(null);
    const { onDragStart, dragStyle, containerStyle, overlayStyle } = useDraggable();

    useEffect(() => {
        if (!search || search.length < 2) { setPartners([]); return; }
        const t = setTimeout(async () => {
            setLoading(true);
            try {
                const res = await api.get('/products/odoo/partners', { search, limit: 10 });
                if (res.success) setPartners(res.data || []);
            } catch (_) {}
            finally { setLoading(false); }
        }, 400);
        return () => clearTimeout(t);
    }, [search]);

    return (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, ...overlayStyle }}>
            <div style={{ backgroundColor: C.white, borderRadius: '8px', padding: '24px', width: '480px', maxWidth: '90vw', boxShadow: '0 8px 32px rgba(0,0,0,0.2)', ...containerStyle }}>
                <h3 onMouseDown={onDragStart} style={{ marginBottom: '16px', color: C.primary, ...dragStyle }}>{titulo || '🔗 Vincular proveedor en Odoo'}</h3>
                <p style={{ fontSize: '13px', color: C.gray, marginBottom: '16px' }}>
                    {subtitulo || 'Buscá el proveedor para crear la orden de compra. Podés omitir este paso.'}
                </p>
                <input autoFocus type="text" placeholder="Buscar proveedor..." value={search} onChange={(e) => setSearch(e.target.value)}
                    style={{ width: '100%', padding: '10px 12px', border: `1px solid ${C.border}`, borderRadius: '4px', fontSize: '14px', boxSizing: 'border-box', marginBottom: '12px' }} />
                {loading && <p style={{ fontSize: '13px', color: C.gray }}>Buscando...</p>}
                {partners.length > 0 && (
                    <div style={{ border: `1px solid ${C.border}`, borderRadius: '4px', maxHeight: '200px', overflowY: 'auto', marginBottom: '16px' }}>
                        {partners.map(p => (
                            <div key={p.id} onClick={() => setSelected(p)}
                                style={{ padding: '10px 12px', cursor: 'pointer', backgroundColor: selected?.id === p.id ? C.infoBg : 'transparent', borderBottom: `1px solid ${C.border}`, fontSize: '13px' }}>
                                <strong>{p.name}</strong>
                                {p.vat && <span style={{ color: C.gray, marginLeft: '8px' }}>{p.vat}</span>}
                            </div>
                        ))}
                    </div>
                )}
                {selected && (
                    <div style={{ backgroundColor: C.successBg, border: `1px solid #A5D6A7`, borderRadius: '4px', padding: '10px 12px', marginBottom: '16px', fontSize: '13px' }}>
                        ✅ Seleccionado: <strong>{selected.name}</strong>
                    </div>
                )}
                <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                    <button onClick={onCancel} style={{ padding: '10px 20px', backgroundColor: C.bg, border: `1px solid ${C.border}`, borderRadius: '4px', cursor: 'pointer', fontSize: '14px' }}>
                        Omitir
                    </button>
                    <button onClick={() => onConfirm(selected?.id || null)}
                        style={{ padding: '10px 20px', backgroundColor: C.primary, color: C.white, border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '14px', fontWeight: 'bold' }}>
                        Confirmar ingreso
                    </button>
                </div>
            </div>
        </div>
    );
}

// =============================================
// Modal "Revisá los vínculos hechos a mano" (tabla maestra, nota 107)
// Solo los renglones con producto de Odoo u oferta elegidos a mano, una sola vez.
// Destildar no frena el ingreso: ese vínculo no entra a la tabla maestra.
// =============================================
function RevisionVinculosModal({ renglones, onContinue, onCancel }) {
    // Los de nombre parecido arrancan sin tildar: se vinculan solo si alguien los elige
    const [tildados, setTildados] = useState(() => new Set(renglones.filter(r => r.supplier_match_level !== 'fuzzy').map(r => r.item_id)));
    const { onDragStart, dragStyle, containerStyle, overlayStyle } = useDraggable();
    const todos = tildados.size === renglones.length;

    const toggle = (id) => setTildados(prev => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id); else next.add(id);
        return next;
    });

    return (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, ...overlayStyle }}>
            <div style={{ backgroundColor: C.white, borderRadius: '8px', padding: '24px', width: '720px', maxWidth: '95vw', maxHeight: '90vh', display: 'flex', flexDirection: 'column', boxShadow: '0 8px 32px rgba(0,0,0,0.2)', ...containerStyle }}>
                <h3 onMouseDown={onDragStart} style={{ marginBottom: '8px', color: C.primary, ...dragStyle }}>Revisá los vínculos antes de confirmar</h3>
                <p style={{ fontSize: '13px', color: C.gray, marginBottom: '12px' }}>
                    Los tildados quedan en la tabla maestra (este producto es esta oferta del proveedor) y no se vuelven a preguntar.
                    Si destildás uno, el ingreso se confirma igual, pero ese vínculo no se guarda.
                </p>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', fontWeight: 600, marginBottom: '8px', cursor: 'pointer' }}>
                    <input type="checkbox" checked={todos}
                        onChange={() => setTildados(todos ? new Set() : new Set(renglones.map(r => r.item_id)))} />
                    Todos ({tildados.size} de {renglones.length})
                </label>
                <div style={{ overflowY: 'auto', border: `1px solid ${C.border}`, borderRadius: '4px', marginBottom: '16px' }}>
                    {renglones.map(r => (
                        <label key={r.item_id} style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '10px 12px', borderBottom: `1px solid ${C.border}`, cursor: 'pointer', backgroundColor: tildados.has(r.item_id) ? C.white : C.bg }}>
                            <input type="checkbox" checked={tildados.has(r.item_id)} onChange={() => toggle(r.item_id)} />
                            <div style={{ flex: '1 1 0', minWidth: 0, fontSize: '12px', color: C.gray }}>
                                <div style={{ fontFamily: _tk.font.mono }}>{r.codigo || '—'}</div>
                                <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.descripcion}</div>
                            </div>
                            <OdooImage odooId={r.odoo_product_id} size={40} />
                            <div style={{ flex: '2 1 0', minWidth: 0, fontSize: '13px' }}>
                                <div style={{ color: C.text, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.odoo_product_name}</div>
                                <div style={{ fontFamily: _tk.font.mono, fontSize: '11px', color: C.gray }}>{r.internal_ref || '—'}</div>
                            </div>
                            <div style={{ flex: '2 1 0', minWidth: 0, fontSize: '12px' }}>
                                <div style={{ color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.oferta_nombre}</div>
                                {r.supplier_match_level === 'fuzzy' && (
                                    <div style={{ fontSize: '11px', fontWeight: 600, color: C.warning }}>Nombre parecido {Math.round(r.supplier_confidence * 100)}%</div>
                                )}
                                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', color: C.gray }}>
                                    <span style={{ fontFamily: _tk.font.mono, fontSize: '11px' }}>{r.sku}</span>
                                    <span style={{ fontVariantNumeric: 'tabular-nums' }}>{r.oferta_precio != null ? fmtARS(r.oferta_precio) : '—'}</span>
                                </div>
                            </div>
                        </label>
                    ))}
                </div>
                <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                    <button onClick={onCancel} style={{ padding: '10px 20px', backgroundColor: C.bg, border: `1px solid ${C.border}`, borderRadius: '4px', cursor: 'pointer', fontSize: '14px' }}>
                        Cancelar
                    </button>
                    <button onClick={() => onContinue([...tildados])}
                        style={{ padding: '10px 20px', backgroundColor: C.primary, color: C.white, border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '14px', fontWeight: 'bold' }}>
                        Continuar
                    </button>
                </div>
            </div>
        </div>
    );
}

// =============================================
// Modal para vincular manualmente un ítem a una cotización de Preventas
// =============================================
function PreventaLinkModal({ item, quotations, loading, incluyeOrdenes, onSave, onCancel }) {
    const [search, setSearch]     = useState('');
    const [selected, setSelected] = useState(null); // { quotation, line }
    const [qty, setQty]           = useState('');
    const { onDragStart, dragStyle, containerStyle, overlayStyle } = useDraggable();

    const todasLasLineas = quotations.flatMap(q =>
        (q.lines || []).map(l => ({ ...l, quotation: q }))
    );

    const filtradas = search.length >= 2
        ? todasLasLineas.filter(l => {
            const s = search.toLowerCase();
            return (l.product_name || '').toLowerCase().includes(s)
                || (l.quotation.client || '').toLowerCase().includes(s)
                || (l.quotation.name || '').toLowerCase().includes(s);
          })
        : todasLasLineas;

    const handleSelect = (line) => {
        setSelected(line);
        setQty(String(Math.min(line.quantity, remainingQty)));
    };

    const linkedQty   = (item.preventa_links || []).reduce((s, l) => s + (l.qty || 0), 0);
    const remainingQty = item.cantidad - linkedQty;

    const handleSave = () => {
        if (!selected) return;
        const q = Math.max(0, Math.min(parseInt(qty) || 0, remainingQty));
        onSave(item.id, {
            preventas_product_id:   selected.product_id,
            preventas_product_name: selected.product_name,
            quotation_id:   selected.quotation?.id   || null,
            quotation_name: selected.quotation?.name || null,
            client:         selected.quotation?.client || null,
            unit_price:     selected.unit_price != null ? selected.unit_price : null,
            qty: q,
        });
    };

    return (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100, ...overlayStyle }}>
            <div style={{ backgroundColor: C.white, borderRadius: '10px', padding: '24px', width: '600px', maxWidth: '95vw', boxShadow: '0 10px 40px rgba(0,0,0,0.25)', maxHeight: '90vh', display: 'flex', flexDirection: 'column', gap: '14px', ...containerStyle }}>
                <h3 onMouseDown={onDragStart} style={{ color: '#7B1FA2', margin: 0, ...dragStyle }}>🔗 Vincular a {incluyeOrdenes ? 'cotización u orden' : 'cotización'} de Preventas</h3>
                <p style={{ margin: 0, fontSize: '13px', color: C.gray }}>
                    Ítem: <strong>{item.descripcion}</strong> · En factura: <strong>{item.cantidad}</strong> uds
                    {linkedQty > 0 && <span style={{ color: '#7B1FA2', fontWeight: 'bold' }}> · Ya asignadas: {linkedQty} · Disponibles: {remainingQty}</span>}
                </p>

                <input
                    autoFocus
                    type="text"
                    placeholder={`Buscar por producto, cliente o ${incluyeOrdenes ? 'número de cotización u orden' : 'cotización'}...`}
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    style={{ padding: '9px 12px', border: `1px solid ${C.border}`, borderRadius: '4px', fontSize: '13px' }}
                />

                {loading ? (
                    <p style={{ textAlign: 'center', color: C.gray }}>⏳ Cargando {incluyeOrdenes ? 'cotizaciones y órdenes' : 'cotizaciones'}...</p>
                ) : (
                    <div style={{ overflowY: 'auto', flex: 1, maxHeight: '340px', border: `1px solid ${C.border}`, borderRadius: '6px' }}>
                        {filtradas.length === 0 ? (
                            <p style={{ textAlign: 'center', color: C.gray, padding: '24px', fontSize: '13px' }}>
                                {search.length < 2 ? 'Escribí al menos 2 caracteres para buscar.' : 'Sin resultados.'}
                            </p>
                        ) : filtradas.map((l, i) => {
                            const isSel = selected?.id === l.id;
                            return (
                                <div key={i} onClick={() => handleSelect(l)}
                                    style={{ display: 'flex', gap: '10px', alignItems: 'center', padding: '9px 12px', cursor: 'pointer', borderBottom: `1px solid ${C.border}`, backgroundColor: isSel ? '#EDE7F6' : 'transparent', transition: 'background 0.1s' }}>
                                    <div style={{ flex: 1 }}>
                                        <div style={{ fontWeight: 'bold', fontSize: '13px', color: isSel ? '#6A1B9A' : C.text }}>{l.product_name}</div>
                                        <div style={{ fontSize: '11px', color: C.gray }}>
                                            {l.quotation.name} · 👤 {l.quotation.client || 'Sin cliente'} · {l.quotation.date ? new Date(l.quotation.date).toLocaleDateString('es-AR') : ''}
                                            {l.quotation.state === 'sale' && (
                                                <span style={{ marginLeft: '6px', fontSize: '10px', padding: '1px 6px', borderRadius: '8px', backgroundColor: C.warningBg, color: C.warning }}>Orden de venta</span>
                                            )}
                                        </div>
                                    </div>
                                    <span style={{ fontSize: '12px', color: '#7B1FA2', fontWeight: 'bold', flexShrink: 0 }}>x{l.quantity}</span>
                                    <span style={{ fontSize: '11px', color: C.blue, flexShrink: 0 }}>${Number(l.unit_price || 0).toLocaleString('es-AR')}</span>
                                    {isSel && <span style={{ color: '#2E7D32', fontSize: '16px' }}>✓</span>}
                                </div>
                            );
                        })}
                    </div>
                )}

                {!incluyeOrdenes && !loading && (
                    <p style={{ margin: 0, fontSize: '12px', color: C.gray }}>
                        Solo ves cotizaciones enviadas. Para ver también las órdenes de venta, cerrá esta ventana y prendé "Incluir órdenes de venta sin factura".
                    </p>
                )}

                {selected && (
                    <div style={{ display: 'flex', gap: '10px', alignItems: 'center', backgroundColor: '#F3E5F5', borderRadius: '6px', padding: '10px 14px', fontSize: '13px' }}>
                        <span style={{ flex: 1, color: '#4A148C' }}>Cantidad a confirmar para <strong>{selected.product_name}</strong>:</span>
                        <input
                            type="number" min="0" max={remainingQty}
                            value={qty}
                            onChange={e => setQty(e.target.value)}
                            style={{ width: '60px', padding: '5px 8px', border: `1.5px solid #7B1FA2`, borderRadius: '4px', fontSize: '14px', fontWeight: 'bold', textAlign: 'center' }}
                        />
                        <span style={{ color: C.gray }}>/ {remainingQty} disponibles</span>
                    </div>
                )}

                <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                    <button onClick={onCancel} style={{ padding: '9px 20px', border: `1px solid ${C.border}`, borderRadius: '4px', background: C.bg, cursor: 'pointer', fontSize: '14px' }}>Cancelar</button>
                    <button
                        onClick={handleSave}
                        disabled={!selected || !qty}
                        style={{ padding: '9px 20px', border: 'none', borderRadius: '4px', backgroundColor: selected && qty ? '#7B1FA2' : '#ccc', color: C.white, cursor: selected && qty ? 'pointer' : 'not-allowed', fontSize: '14px', fontWeight: 'bold' }}
                    >Vincular</button>
                </div>
            </div>
        </div>
    );
}

// =============================================
// Tarjeta de ítem en el tab Preventa
// =============================================
function PreventaItemCard({ pi, confirmed, imagenId, insuficiente, discount = 0, asignaciones = [], onConfirm }) {
    const [saving, setSaving] = useState(false);
    const saveTimer = useRef(null);
    const userModified = useRef(false);

    // Combinar líneas del mismo cliente con el mismo artículo (mismo product_id)
    const cotizacionesMerged = (() => {
        const groups = new Map();
        for (const c of pi.cotizaciones) {
            const gKey = c.product_id
                ? `${c.client || ''}|||${c.state}|||${c.product_id}`
                : `${c.client || ''}|||${c.state}|||__line_${c.line_id}`;
            const linea = { quotation_id: c.quotation_id, quotation_name: c.quotation_name, client: c.client, product_id: c.product_id, quantity: c.quantity };
            if (groups.has(gKey)) {
                const g = groups.get(gKey);
                g.quantity += c.quantity;
                g.subtotal = (g.subtotal || 0) + (c.subtotal || 0);
                if (!g._quotation_names.includes(c.quotation_name)) g._quotation_names.push(c.quotation_name);
                g._lineas.push(linea);
            } else {
                groups.set(gKey, { ...c, _rowKey: `${c.quotation_id}-${c.line_id}`, _quotation_names: [c.quotation_name], _lineas: [linea] });
            }
        }
        return [...groups.values()];
    })();

    // Nota 274: lo tildado por cotización queda guardado (preventa_asignaciones) para cruzarlo en Armado
    const guardadas = Array.isArray(asignaciones) ? asignaciones : [];
    const esDeLinea = (a, l) => Number(a.quotation_id) === Number(l.quotation_id)
        && (!a.preventas_product_id || !l.product_id || Number(a.preventas_product_id) === Number(l.product_id));

    // Estado por cliente: checked (confirmado) + qty (cuánto — default = cotizado completo)
    const initState = (confirmedTotal) => {
        if (guardadas.length > 0) {
            const s = {};
            for (const c of cotizacionesMerged) {
                const qty = guardadas
                    .filter(a => c._lineas.some(l => esDeLinea(a, l)))
                    .reduce((sum, a) => sum + (parseInt(a.qty, 10) || 0), 0);
                s[c._rowKey] = qty > 0 ? { checked: true, qty: Math.min(qty, c.quantity) } : { checked: false, qty: c.quantity };
            }
            return s;
        }
        let remaining = confirmedTotal || 0;
        const s = {};
        for (const c of cotizacionesMerged) {
            const key = c._rowKey;
            if (remaining > 0) {
                const assign = Math.min(remaining, c.quantity);
                s[key] = { checked: true, qty: assign };
                remaining -= assign;
            } else {
                s[key] = { checked: false, qty: c.quantity };
            }
        }
        return s;
    };

    const [rows, setRows] = useState(() => initState(confirmed));
    // Solo re-inicializar desde el servidor si el usuario no modificó el estado local.
    // Sin este guard, initState pisa la selección del usuario porque distribuye el total
    // de forma greedy desde el índice 0, ignorando qué ítems específicos se marcaron.
    useEffect(() => {
        if (!userModified.current) {
            setRows(initState(confirmed));
        }
    }, [confirmed]);

    const calcTotal = (s) => Math.min(
        Object.values(s).reduce((sum, v) => sum + (v.checked ? v.qty : 0), 0),
        pi.ingreso_cantidad
    );

    // Una fila puede juntar varias cotizaciones del mismo cliente: se llenan en orden.
    // Lo guardado de cotizaciones que ya no aparecen (confirmadas, cerradas) se conserva.
    const asignacionesDe = (s) => {
        const out = [];
        for (const c of cotizacionesMerged) {
            const row = s[c._rowKey];
            if (!row?.checked) continue;
            let queda = row.qty;
            for (const l of c._lineas) {
                if (queda <= 0) break;
                const toma = Math.min(queda, l.quantity);
                out.push({ quotation_id: l.quotation_id, quotation_name: l.quotation_name, client: l.client, preventas_product_id: l.product_id || null, qty: toma });
                queda -= toma;
            }
        }
        const visibles = cotizacionesMerged.flatMap(c => c._lineas);
        const fuera = guardadas.filter(a => !visibles.some(l => esDeLinea(a, l)));
        return [...out, ...fuera];
    };

    const totalConfirmado = calcTotal(rows);
    const disponibles     = pi.ingreso_cantidad - totalConfirmado;

    const persist = (newRows) => {
        userModified.current = true;
        clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(async () => {
            setSaving(true);
            await onConfirm(calcTotal(newRows), asignacionesDe(newRows));
            setSaving(false);
        }, 400);
    };

    // Toggle checkbox: confirmar/desconfirmar con el qty actual del input
    const toggleCheck = (key) => {
        const next = { ...rows, [key]: { ...rows[key], checked: !rows[key].checked } };
        setRows(next);
        persist(next);
    };

    // Editar cantidad: si está checked, auto-guarda; si no, solo actualiza el input
    const handleQtyChange = (key, maxQty, rawVal) => {
        const val = Math.max(1, Math.min(maxQty, parseInt(rawVal) || 1));
        const next = { ...rows, [key]: { ...rows[key], qty: val } };
        setRows(next);
        if (rows[key].checked) persist(next); // auto-guarda si ya estaba confirmado
    };

    return (
        <div style={{ backgroundColor: C.white, border: `1.5px solid ${insuficiente ? '#EF9A9A' : '#CE93D8'}`, borderLeft: `4px solid ${insuficiente ? C.error : '#7B1FA2'}`, borderRadius: '8px', overflow: 'hidden', boxShadow: '0 1px 4px rgba(0,0,0,0.07)' }}>
            {/* Cabecera */}
            <div style={{ display: 'flex', gap: '14px', padding: '14px 16px', alignItems: 'flex-start' }}>
                <OdooImage odooId={imagenId} company="preventas" size={72} />
                <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '4px' }}>
                        {pi.codigo && <span style={{ fontSize: '10px', fontFamily: 'monospace', backgroundColor: '#ECEFF1', padding: '2px 7px', borderRadius: '3px', color: '#455A64' }}>{pi.codigo}</span>}
                        {insuficiente && <span style={{ fontSize: '10px', fontWeight: 'bold', backgroundColor: C.errorBg, color: C.error, padding: '2px 7px', borderRadius: '3px' }}>⚠ demanda supera stock</span>}
                    </div>
                    <p style={{ fontWeight: 'bold', fontSize: '14px', color: C.text, margin: '0 0 8px', lineHeight: '1.35' }}>
                        {pi.odoo_product_name || pi.descripcion}
                    </p>
                    <div style={{ display: 'flex', gap: '16px', fontSize: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
                        <span style={{ color: C.gray }}>En factura: <strong style={{ color: C.text }}>{pi.ingreso_cantidad}</strong></span>
                        <span style={{ color: '#7B1FA2', fontWeight: 'bold' }}>Cotizado: {pi.total_cotizado}</span>
                        {pi.precio_factura > 0 && (() => {
                            const costoNeto = discount > 0
                                ? Math.round(pi.precio_factura * (1 - discount / 100) * 100) / 100
                                : pi.precio_factura;
                            return (
                                <span style={{ color: C.gray }}>
                                    Costo: <strong style={{ color: C.text, fontFamily: 'monospace' }}>${Number(costoNeto).toLocaleString('es-AR')}</strong>
                                    {discount > 0 && <span style={{ fontSize: '10px', color: C.gray }}> ({discount}% dto)</span>}
                                </span>
                            );
                        })()}
                        {totalConfirmado > 0
                            ? <span style={{ color: C.success, fontWeight: 'bold' }}>✅ Separado: {totalConfirmado} · {disponibles} disponibles</span>
                            : <span style={{ color: C.gray }}>Sin separar aún</span>}
                        {saving && <span style={{ color: C.gray, fontSize: '11px' }}>⏳</span>}
                    </div>
                </div>
                {totalConfirmado > 0 && (
                    <button
                        onClick={() => {
                            const reset = Object.fromEntries(
                                cotizacionesMerged.map(c => [c._rowKey, { checked: false, qty: c.quantity }])
                            );
                            setRows(reset);
                            persist(reset);
                        }}
                        style={{ fontSize: '11px', color: C.gray, background: 'none', border: `1px solid ${C.border}`, borderRadius: '4px', cursor: 'pointer', padding: '4px 8px', flexShrink: 0 }}
                    >
                        Resetear
                    </button>
                )}
            </div>

            {/* Filas de clientes */}
            <div style={{ borderTop: `1px solid #F3E5F5`, padding: '8px 16px', display: 'flex', flexDirection: 'column', gap: '6px', backgroundColor: '#FAFAFA' }}>
                {cotizacionesMerged.map((c, i) => {
                    const key      = c._rowKey;
                    const row      = rows[key] || { checked: false, qty: c.quantity };
                    const isParcial = row.checked && row.qty < c.quantity;

                    return (
                        <div key={i} style={{
                            display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 12px',
                            backgroundColor: row.checked ? '#E8F5E9' : '#F3E5F5',
                            border: `1.5px solid ${isParcial ? '#FFE082' : row.checked ? '#A5D6A7' : '#E1BEE7'}`,
                            borderRadius: '6px', fontSize: '12px', flexWrap: 'wrap',
                            opacity: saving ? 0.7 : 1, transition: 'all 0.15s',
                        }}>

                            {/* Checkbox — confirma con el qty que tenga el input */}
                            <div
                                onClick={() => toggleCheck(key)}
                                style={{
                                    width: '18px', height: '18px', borderRadius: '4px', flexShrink: 0, cursor: 'pointer',
                                    border: `2px solid ${row.checked ? '#2E7D32' : '#CE93D8'}`,
                                    backgroundColor: row.checked ? '#2E7D32' : 'transparent',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    color: '#fff', fontSize: '11px', fontWeight: 'bold',
                                }}
                            >{row.checked ? '✓' : ''}</div>

                            {/* Input parcial — cantidad confirmable */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '3px', flexShrink: 0 }}>
                                <button
                                    onClick={() => handleQtyChange(key, c.quantity, row.qty - 1)}
                                    style={{ width: '20px', height: '20px', borderRadius: '3px', border: `1px solid ${C.border}`, background: C.white, cursor: 'pointer', fontSize: '13px', lineHeight: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 'bold' }}
                                >−</button>
                                <input
                                    type="number" min="1" max={c.quantity}
                                    value={row.qty}
                                    onClick={e => e.stopPropagation()}
                                    onChange={e => handleQtyChange(key, c.quantity, e.target.value)}
                                    style={{ width: '38px', textAlign: 'center', padding: '2px 3px', border: `1.5px solid ${isParcial ? '#FFC107' : row.checked ? '#2E7D32' : C.border}`, borderRadius: '4px', fontSize: '13px', fontWeight: 'bold' }}
                                />
                                <button
                                    onClick={() => handleQtyChange(key, c.quantity, row.qty + 1)}
                                    style={{ width: '20px', height: '20px', borderRadius: '3px', border: `1px solid ${C.border}`, background: C.white, cursor: 'pointer', fontSize: '13px', lineHeight: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 'bold' }}
                                >+</button>
                                <span style={{ fontSize: '10px', color: C.gray }}>/{c.quantity}</span>
                            </div>

                            <span style={{ fontWeight: 'bold', color: row.checked ? '#2E7D32' : '#4A148C', minWidth: '80px' }}>{c._quotation_names.join(' + ')}</span>
                            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                                <span style={{ color: C.text }}>👤 {c.client || 'Sin cliente'}</span>
                                {c.product_name && <span style={{ fontSize: '11px', color: '#7B1FA2', fontStyle: 'italic', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.product_name}</span>}
                            </div>
                            <span style={{ color: C.gray, fontSize: '11px' }}>{c.date ? new Date(c.date).toLocaleDateString('es-AR') : '—'}</span>
                            <span style={{ fontSize: '10px', padding: '1px 6px', borderRadius: '8px', backgroundColor: c.state === 'draft' || c.state === 'sale' ? C.warningBg : C.infoBg, color: c.state === 'draft' || c.state === 'sale' ? C.warning : C.blue }}>
                                {c.state === 'sale' ? 'Orden de venta' : c.state === 'draft' ? 'Borrador' : 'Enviada'}
                            </span>
                            <span style={{ fontSize: '10px', padding: '1px 6px', borderRadius: '8px', backgroundColor: '#E8F5E9', color: '#2E7D32' }}>
                                {c.match_type === 'pre_prefijo_codigo' || c.match_type === 'pre_codigo' ? '🎯 código' : `≈ nombre ${Math.round(c.match_score * 100)}%`}
                            </span>
                            {(() => {
                                const costoBruto = parseFloat(pi.precio_factura || 0);
                                const costo  = discount > 0
                                    ? Math.round(costoBruto * (1 - discount / 100) * 100) / 100
                                    : costoBruto;
                                const precio = parseFloat(c.unit_price || 0);
                                const margen = costo > 0 && precio > 0
                                    ? Math.round((precio - costo) / costo * 100)
                                    : null;
                                const margenColor = margen === null ? C.gray
                                    : margen >= 20 ? '#2E7D32'
                                    : margen >= 0  ? '#E65100'
                                    : C.error;
                                return (
                                    <span style={{ fontSize: '11px', fontFamily: 'monospace', display: 'flex', gap: '4px', alignItems: 'center', flexShrink: 0 }}>
                                        {costo > 0 && <span style={{ color: C.gray }}>${Number(costo).toLocaleString('es-AR')}</span>}
                                        {costo > 0 && precio > 0 && <span style={{ color: C.gray }}>→</span>}
                                        <span style={{ color: C.blue, fontWeight: 'bold' }}>${Number(precio).toLocaleString('es-AR')}</span>
                                        {margen !== null && (
                                            <span style={{ color: margenColor, fontWeight: 'bold', fontSize: '11px' }}>
                                                ({margen >= 0 ? '+' : ''}{margen}%)
                                            </span>
                                        )}
                                    </span>
                                );
                            })()}
                            {row.checked && (
                                <span style={{ fontSize: '10px', fontWeight: 'bold', flexShrink: 0, padding: '2px 8px', borderRadius: '8px', color: isParcial ? '#E65100' : '#2E7D32', backgroundColor: isParcial ? '#FFF3E0' : '#C8E6C9' }}>
                                    {isParcial ? `⚡ ${row.qty}/${c.quantity}` : '✅ COMPLETO'}
                                </span>
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

// =============================================
// Modal de detalle de preventa — abierto al tocar el badge desde cualquier tab
// =============================================
function PreventaDetailModal({ item, pi, confirmed, discount, onConfirm, onClose, onOpenLink }) {
    const { onDragStart, dragStyle, containerStyle, overlayStyle } = useDraggable();
    const imagenId     = pi?.cotizaciones?.[0]?.product_id || null;
    const insuficiente = pi ? pi.total_cotizado > pi.ingreso_cantidad : false;

    return (
        <div
            onClick={e => e.target === e.currentTarget && onClose()}
            style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100, ...overlayStyle }}
        >
            <div style={{ backgroundColor: C.white, borderRadius: '10px', width: '740px', maxWidth: '95vw', maxHeight: '90vh', overflow: 'auto', boxShadow: '0 10px 40px rgba(0,0,0,0.25)', ...containerStyle }}>
                <div onMouseDown={onDragStart} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 20px', borderBottom: `1px solid #E1BEE7`, backgroundColor: '#F3E5F5', borderRadius: '10px 10px 0 0', ...dragStyle }}>
                    <h3 style={{ margin: 0, color: '#4A148C', fontSize: '15px' }}>🛒 Pedido Preventa · {item.descripcion}</h3>
                    <button onClick={onClose} style={{ background: 'none', border: 'none', fontSize: '20px', cursor: 'pointer', color: C.gray, lineHeight: 1 }}>✕</button>
                </div>

                <div style={{ padding: '16px' }}>
                    {pi ? (
                        <PreventaItemCard
                            pi={pi}
                            confirmed={confirmed}
                            imagenId={imagenId}
                            insuficiente={insuficiente}
                            discount={discount}
                            onConfirm={onConfirm}
                        />
                    ) : (
                        <div style={{ backgroundColor: C.white, border: `1.5px solid #CE93D8`, borderLeft: `4px solid #7B1FA2`, borderRadius: '8px', padding: '16px' }}>
                            <p style={{ margin: '0 0 6px', fontWeight: 'bold', fontSize: '14px', color: C.text }}>{item.descripcion}</p>
                            <p style={{ margin: '0 0 4px', fontSize: '13px', color: C.gray }}>
                                Vinculado a: <strong style={{ color: '#4A148C' }}>{item.preventas_product_name}</strong>
                            </p>
                            <p style={{ margin: '0 0 14px', fontSize: '13px', color: C.gray }}>
                                Cantidad confirmada: <strong>{item.preventa_qty_confirmed}</strong> / {item.cantidad}
                            </p>
                            <div style={{ display: 'flex', gap: '8px' }}>
                                <button
                                    onClick={onOpenLink}
                                    style={{ fontSize: '12px', padding: '5px 14px', borderRadius: '4px', border: 'none', backgroundColor: '#7B1FA2', color: C.white, cursor: 'pointer', fontWeight: 'bold' }}
                                >Cambiar vinculación</button>
                                <button
                                    onClick={() => { onConfirm(0); onClose(); }}
                                    style={{ fontSize: '12px', padding: '5px 14px', borderRadius: '4px', border: `1px solid ${C.border}`, backgroundColor: 'transparent', color: C.gray, cursor: 'pointer' }}
                                >Quitar</button>
                            </div>
                        </div>
                    )}
                </div>

                <div style={{ padding: '12px 20px', borderTop: `1px solid ${C.border}`, display: 'flex', justifyContent: 'flex-end' }}>
                    <button onClick={onClose} style={{ padding: '9px 24px', border: `1px solid ${C.border}`, borderRadius: '4px', background: C.bg, cursor: 'pointer', fontSize: '14px' }}>
                        Cerrar
                    </button>
                </div>
            </div>
        </div>
    );
}

// =============================================
// Componente principal
// =============================================
// =============================================
// Modal: programar la publicación de WhatsApp de un producto del ingreso
// Se abre desde el botón 📣 de cada tarjeta (productos de Neggo con foto en Odoo).
// Va a la cola de WhatsApp (Admin → WhatsApp) con el texto "Ingreso..." arriba.
// =============================================

// "AAAA-MM-DDTHH:mm" en la hora local del navegador, para el input datetime-local
function fechaLocalInput(date) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function WhatsAppIngresoModal({ ingresoId, item, onClose, onScheduled }) {
    const { onDragStart, dragStyle, containerStyle, overlayStyle } = useDraggable();
    const conPrecio = Number(item.odoo_list_price) > 0;

    const [cuando, setCuando]       = useState(() => fechaLocalInput(new Date(Date.now() + 10 * 60 * 1000)));
    const [ahora, setAhora]         = useState(false);
    const [enviando, setEnviando]   = useState(false);
    const [error, setError]         = useState(null);

    const programar = async () => {
        setEnviando(true);
        setError(null);
        try {
            const body = { item_ids: [item.id] };
            if (ahora) body.send_now = true; else body.scheduled_at = cuando;
            const result = await ingresoAPI.scheduleWhatsApp(ingresoId, body);
            if (!result.success) {
                setError(result.error || 'No se pudo programar la publicación');
                return;
            }
            const { total, omitidos = [] } = result.data;
            if (!total && omitidos.length) {
                setError('Este producto no se puede publicar: le falta la foto o el precio en Odoo');
                return;
            }
            onScheduled(`📣 ${item.odoo_product_name} quedó en la cola de WhatsApp. ${textoReparto([result.data.plan])} Lo ves en Admin → WhatsApp.`);
        } catch (err) {
            setError(err.message || 'Error de conexión');
        } finally {
            setEnviando(false);
        }
    };

    return (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, ...overlayStyle }}>
            <div style={{ backgroundColor: C.white, borderRadius: '8px', padding: '20px', width: '480px', maxWidth: '92vw', maxHeight: '88vh', display: 'flex', flexDirection: 'column', boxShadow: '0 8px 32px rgba(0,0,0,0.2)', ...containerStyle }}>
                <h3 onMouseDown={onDragStart} style={{ margin: '0 0 6px', color: C.primary, ...dragStyle }}>📣 Publicar en WhatsApp</h3>
                <p style={{ fontSize: '12px', color: C.gray, margin: '0 0 12px' }}>
                    Sale con foto, nombre y precio de venta, con «Ingreso...» arriba.
                </p>

                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 10px', border: `1px solid ${C.border}`, borderRadius: '6px', marginBottom: '12px', fontSize: '12px' }}>
                    <OdooImage odooId={item.odoo_product_id} size={48} />
                    <span style={{ flex: 1, minWidth: 0 }}>
                        <span style={{ display: 'block', fontWeight: 'bold', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.odoo_product_name}</span>
                        <span style={{ display: 'block', fontFamily: 'monospace', fontSize: '10px', color: C.gray }}>{item.odoo_internal_ref || item.codigo || ''}</span>
                    </span>
                    <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 'bold', color: conPrecio ? C.text : C.error }}>
                        {conPrecio ? fmtARS(item.odoo_list_price) : 'Sin precio'}
                    </span>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', marginBottom: '12px', fontSize: '13px' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                        <input type="checkbox" checked={ahora} onChange={(e) => setAhora(e.target.checked)} />
                        Sumar a lo de hoy
                    </label>
                    <span style={{ color: C.gray, fontSize: '12px' }}>Se reparte con el resto de lunes a sábado de 9 a 18.</span>
                    {!ahora && (
                        <label style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            Fecha y hora
                            <input
                                type="datetime-local"
                                value={cuando}
                                onChange={(e) => setCuando(e.target.value)}
                                style={{ padding: '4px 6px', border: `1px solid ${C.border}`, borderRadius: '4px', fontSize: '13px' }}
                            />
                        </label>
                    )}
                </div>

                {error && (
                    <div style={{ backgroundColor: C.errorBg, color: C.error, borderRadius: '4px', padding: '8px 10px', fontSize: '12px', marginBottom: '12px' }}>
                        ❌ {error}
                    </div>
                )}

                <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                    <button onClick={onClose} style={{ padding: '10px 18px', backgroundColor: C.bg, border: `1px solid ${C.border}`, borderRadius: '4px', cursor: 'pointer', fontSize: '14px' }}>
                        Cancelar
                    </button>
                    <button
                        onClick={programar}
                        disabled={enviando || !conPrecio || (!ahora && !cuando)}
                        style={{
                            padding: '10px 18px', backgroundColor: C.primary, color: C.white, border: 'none', borderRadius: '4px',
                            fontSize: '14px', fontWeight: 'bold',
                            cursor: enviando || !conPrecio ? 'default' : 'pointer',
                            opacity: enviando || !conPrecio ? 0.6 : 1,
                        }}
                    >
                        {enviando ? '⏳ Programando...' : ahora ? 'Publicar ahora' : 'Programar'}
                    </button>
                </div>
            </div>
        </div>
    );
}

export default function IngresoPreview() {
    const { ingresoId } = useParams();
    const navigate = useNavigate();

    const rematchDone = useRef(false);

    const [loading, setLoading]       = useState(true);
    const [confirming, setConfirming] = useState(false);
    const [mergingDupes, setMergingDupes] = useState(false);

    const [odooCategories, setOdooCategories]       = useState([]);
    const [odooWebCategories, setOdooWebCategories] = useState([]);
    const [generatingOC, setGeneratingOC] = useState(false);
    const [showGenerateOCModal, setShowGenerateOCModal] = useState(false);
    const [syncingOdoo, setSyncingOdoo] = useState(false);
    const [supplementingNeggoOC, setSupplementingNeggoOC] = useState(false);
    const [preventaLinkItem, setPreventaLinkItem]       = useState(null);
    const [allQuotations, setAllQuotations]             = useState([]);
    const [loadingQuotations, setLoadingQuotations]     = useState(false);
    const [error, setError]           = useState(null);
    const [success, setSuccess]       = useState(null);
    const [ingreso, setIngreso]       = useState(null);
    const [items, setItems]           = useState([]);
    const [activeTab, setActiveTab]   = useState('activos');
    const [showPartnerModal, setShowPartnerModal] = useState(false);
    const [revisionRenglones, setRevisionRenglones] = useState(null);   // vínculos manuales a revisar
    const [vinculosRevisados, setVinculosRevisados] = useState([]);    // ids tildados en la revisión
    const [whatsAppItem, setWhatsAppItem]         = useState(null);
    const { user } = useAuth();
    const [reactivating, setReactivating] = useState(null);
    const [reponiendo, setReponiendo] = useState(null);
    const [archivando, setArchivando] = useState(null);
    const [creating, setCreating]         = useState(null);
    const [createModal, setCreateModal]   = useState(null);

    // Preventa
    const [preventaItems, setPreventaItems]         = useState([]);
    const [loadingPreventa, setLoadingPreventa]     = useState(false);
    const [preventaLoaded, setPreventaLoaded]       = useState(false);
    const [incluirOrdenes, setIncluirOrdenes]       = useState(false);
    const preventaPedido = useRef(0);
    const [preventaDetailItem, setPreventaDetailItem] = useState(null);

    // Scanner HID
    const [lastScannedId, setLastScannedId] = useState(null);
    const [scanToast, setScanToast]         = useState(null);
    const barcodeBuffer = useRef('');
    const lastKeyTime   = useRef(0);

    // Costo de envío
    const [costoEnvio, setCostoEnvio]     = useState(0);
    const [envioInput, setEnvioInput]     = useState('');
    const [savingEnvio, setSavingEnvio]   = useState(false);

    // Descuento de la boleta (nota 298): vacío = usa el del proveedor
    const [dtoBoletaInput, setDtoBoletaInput] = useState('');
    const [savingDtoBoleta, setSavingDtoBoleta] = useState(false);

    // Filtros del tab preventa
    const [filterPreventaText, setFilterPreventaText]       = useState('');
    const [filterPreventaPending, setFilterPreventaPending] = useState(false);
    const [filterPreventaClient, setFilterPreventaClient]   = useState('');

    // Filtros
    const [filterText, setFilterText]                     = useState('');
    const [filterMissingBarcode, setFilterMissingBarcode] = useState(false);
    const [filterMissingRef, setFilterMissingRef]         = useState(false);
    const [filterCostDiff, setFilterCostDiff]             = useState(false);

    const isMobile = useIsMobile();

    const loadPreview = useCallback(async ({ silent = false } = {}) => {
        if (!silent) setLoading(true);
        try {
            // El código exacto se vincula solo; si falla, igual se muestra el ingreso
            const exactos = await ingresoAPI.vincularExactos(ingresoId).catch(() => null);
            if (exactos?.data?.creados > 0) {
                setSuccess(`🔗 ${exactos.data.creados} vinculado(s) por código exacto. Podés deshacerlo en cada producto.`);
            }
            const result = await ingresoAPI.getPreview(ingresoId);
            if (result.success) {
                setIngreso(result.data.ingreso);
                setItems(result.data.items || []);
                const envio = parseFloat(result.data.ingreso?.costo_envio || 0);
                setCostoEnvio(envio);
                setEnvioInput(envio > 0 ? String(envio) : '');
                const dtoBoleta = result.data.ingreso?.descuento_boleta;
                setDtoBoletaInput(dtoBoleta === null || dtoBoleta === undefined ? '' : String(dtoBoleta));
            } else {
                setError(result.error || 'Error cargando ingreso');
            }
        } catch (err) {
            setError(err.message || 'Error de conexión');
        } finally {
            if (!silent) setLoading(false);
        }
    }, [ingresoId]);

    useEffect(() => { loadPreview(); }, [loadPreview]);

    // Después de cargar una foto, el producto ya se puede publicar en WhatsApp
    const marcarConFoto = useCallback((itemId) => {
        setItems(prev => prev.map(i => (i.id === itemId ? { ...i, odoo_has_image: true } : i)));
    }, []);

    useEffect(() => {
        Promise.all([
            api.get('/products/odoo/categories'),
            api.get('/products/odoo/web-categories'),
        ]).then(([cats, webCats]) => {
            if (cats.success)    setOdooCategories(cats.data || []);
            if (webCats.success) setOdooWebCategories(webCats.data || []);
        }).catch(() => {});
    }, []);

    // Re-match en background: una sola vez tras la carga, si hay pendientes o
    // vínculos hechos solo por descripción de compra que nadie tildó.
    useEffect(() => {
        if (rematchDone.current || loading || !ingreso) return;
        const hasPending = items.some(i => i.codigo && (
            i.estado_item === 'pending' || i.estado_item === 'no_match'
            || (i.match_level === 'desc_purchase' && !i.checked)
        ));
        if (!hasPending) return;
        rematchDone.current = true;
        ingresoAPI.rematch(ingresoId).then(res => {
            if (res.success && res.data?.length > 0) {
                setItems(prev => prev.map(i => {
                    const rm = res.data.find(r => r.id === i.id);
                    return rm ? { ...i, ...rm } : i;
                }));
            }
        }).catch(() => {});
    }, [loading, ingreso, items, ingresoId]);

    const handleItemUpdate = useCallback(async (itemId, data) => {
        // Optimistic update inmediato
        setItems(prev => prev.map(i => i.id === itemId ? { ...i, ...data } : i));
        try {
            const res = await ingresoAPI.updateItem(ingresoId, itemId, data);
            if (res.success) {
                const serverFields = res.data?.item  || {};
                const odooApplied  = res.data?.odoo_applied;
                const siblings     = Array.isArray(res.data?.siblings) ? res.data.siblings : [];
                const merge = { ...serverFields };
                if (odooApplied) {
                    merge.precio_odoo_anterior = odooApplied.cost;
                    merge.odoo_list_price      = odooApplied.list_price;
                }
                if (Object.keys(merge).length > 0 || siblings.length > 0) {
                    setItems(prev => prev.map(i => {
                        const sibling = siblings.find(s => s.id === i.id);
                        if (sibling) return { ...i, preventa_qty_confirmed: sibling.preventa_qty_confirmed };
                        return i.id === itemId ? { ...i, ...merge } : i;
                    }));
                }
            }
        } catch (err) {
            setError(`Error actualizando item: ${err.message}`);
            loadPreview({ silent: true });
        }
    }, [ingresoId, loadPreview]);

    const handleScan = useCallback((code) => {
        const cleanCode = code.trim();
        const found = items.find(i =>
            i.codigo === cleanCode ||
            i.odoo_barcode === cleanCode ||
            i.odoo_internal_ref === cleanCode
        );
        if (!found) {
            setScanToast({ ok: false, msg: `"${cleanCode}" no encontrado en esta factura` });
            setTimeout(() => setScanToast(null), 3000);
            return;
        }
        const newQty = (found.received_qty || 0) + 1;
        handleItemUpdate(found.id, { received_qty: newQty });
        setLastScannedId(found.id);
        if (found.estado_item === 'matched') {
            setActiveTab(found.odoo_active !== false ? 'activos' : 'inactivos');
        }
        setScanToast({ ok: true, msg: `${found.odoo_product_name || found.descripcion} · +1 → ${newQty}/${found.cantidad}` });
        setTimeout(() => setScanToast(null), 3000);
    }, [items, handleItemUpdate]);

    useEffect(() => {
        const onKeyDown = (e) => {
            if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
            const now = Date.now();
            if (now - lastKeyTime.current > 100) barcodeBuffer.current = '';
            lastKeyTime.current = now;
            if (e.key === 'Enter') {
                if (barcodeBuffer.current.length > 2) handleScan(barcodeBuffer.current.trim());
                barcodeBuffer.current = '';
            } else if (e.key.length === 1) {
                barcodeBuffer.current += e.key;
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [handleScan]);

    useEffect(() => {
        if (!lastScannedId) return;
        const t = setTimeout(() => {
            document.querySelector(`[data-itemid="${lastScannedId}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 150);
        return () => clearTimeout(t);
    }, [lastScannedId, activeTab]);

    const handleLinked = useCallback(async (itemId, odooProductId) => {
        try {
            const res = await ingresoAPI.updateItem(ingresoId, itemId, { odoo_product_id: odooProductId });
            if (res.success) {
                const msg = odooProductId
                    ? '✅ Vinculación guardada — se va a matchear automáticamente en futuras facturas del mismo proveedor.'
                    : '🔗 Vínculo eliminado — el ítem volvió a "Nuevos".';
                setSuccess(msg);
                loadPreview({ silent: true });
            } else {
                setError(res.error || 'Error al vincular');
            }
        } catch (err) { setError(err.message); }
    }, [ingresoId, loadPreview]);

    const handleReject = useCallback(async (itemId) => {
        await handleItemUpdate(itemId, { estado_item: 'rejected', motivo_rechazo: 'Rechazado manualmente' });
    }, [handleItemUpdate]);

    const handleRestore = useCallback(async (itemId) => {
        await handleItemUpdate(itemId, { estado_item: 'restore' });
    }, [handleItemUpdate]);

    const handleReactivate = useCallback(async (itemId, odooProductId) => {
        setReactivating(itemId);
        try {
            const res = await api.post(`/ingreso/${ingresoId}/items/${itemId}/reactivate`, { odoo_product_id: odooProductId });
            if (res.success) {
                setSuccess('Producto reactivado en Odoo. Si estaba en Reposición, lo ves destacado para marcarlo «Ya llegó».');
                setItems(prev => prev.map(i => i.id === itemId ? { ...i, odoo_active: true } : i));
            } else setError(res.error || 'Error reactivando');
        } catch (err) { setError(err.message); }
        finally { setReactivating(null); }
    }, [ingresoId]);

    // Archiva en Odoo Neggo (PdV off + archivado + cola de Reposición) y pasa el ítem a Inactivos
    const handleArchivar = useCallback(async (item) => {
        if (!item?.odoo_product_id) return;
        setArchivando(item.id);
        try {
            const res = await api.patch(`/products/odoo/${item.odoo_product_id}/archive`, { company: 'neggo', archived: true });
            if (res.success) {
                setSuccess(`«${item.odoo_product_name || item.descripcion}» quedó archivado en Odoo y entró a Reposición como agotado. Lo ves en Inactivos.`);
                setItems(prev => prev.map(i => i.odoo_product_id === item.odoo_product_id && (i.odoo_company || 'neggo') === 'neggo' ? { ...i, odoo_active: false } : i));
            } else setError(res.error || 'No se pudo archivar en Odoo');
        } catch (err) { setError(err.message); }
        finally { setArchivando(null); }
    }, []);

    const handleReponer = useCallback(async (item) => {
        if (!item?.odoo_product_id) return;
        setReponiendo(item.id);
        try {
            const res = await api.post('/reposicion', { odoo_id: item.odoo_product_id });
            if (res.success) {
                const como = res.data?.origen === 'archivado' ? 'agotado' : 'queda poco';
                setSuccess(`«${item.odoo_product_name || item.descripcion}» entró a Reposición como «${como}».`);
            } else setError(res.error || 'No se pudo marcar para reponer');
        } catch (err) { setError(err.message); }
        finally { setReponiendo(null); }
    }, []);

    const handleCreateOdoo = useCallback((itemId) => {
        const item = items.find(i => i.id === itemId);
        if (!item) return;
        setCreateModal(item);
    }, [items]);

    const handleCreateOdooConfirm = useCallback(async (fields) => {
        if (!createModal) return;
        setCreating(createModal.id);
        setCreateModal(null);
        try {
            const res = await api.post(`/ingreso/${ingresoId}/items/${createModal.id}/create-odoo`, fields);
            if (res.success) {
                setSuccess(`✅ Producto "${res.data.odoo_product_name}" (${res.data.default_code}) creado en Odoo`);
                loadPreview({ silent: true });
            } else {
                setError(res.error || 'Error creando producto en Odoo');
            }
        } catch (err) { setError(err.message); }
        finally { setCreating(null); }
    }, [createModal, ingresoId, loadPreview]);

    const loadPreventaItems = useCallback(async () => {
        if (preventaLoaded) return;
        // Si cambian el switch mientras carga, la respuesta vieja se descarta
        const pedido = ++preventaPedido.current;
        setLoadingPreventa(true);
        try {
            const res = await ingresoAPI.getPreventaOdooMatch(ingresoId, { incluirOrdenes });
            if (pedido === preventaPedido.current && res.success) setPreventaItems(res.data || []);
        } catch (_) {}
        finally {
            if (pedido === preventaPedido.current) { setLoadingPreventa(false); setPreventaLoaded(true); }
        }
    }, [ingresoId, preventaLoaded, incluirOrdenes]);

    useEffect(() => {
        if (activeTab === 'preventa') loadPreventaItems();
    }, [activeTab, loadPreventaItems]);

    // Vínculos manuales viejos no guardaron el precio de venta: lo buscamos una vez en las
    // cotizaciones/órdenes de Odoo (clave cotización|producto) para poder comparar con el costo.
    const [preciosVinculos, setPreciosVinculos] = useState(null);
    const faltaPrecioVinculo = items.some(i => (i.preventa_links || []).some(l => l.unit_price == null && l.quotation_id));
    useEffect(() => {
        if (activeTab !== 'preventa' || !faltaPrecioVinculo || preciosVinculos) return;
        let cancelado = false;
        api.get('/preventas/odoo-quotations?incluir_ordenes=1')
            .then(res => {
                if (cancelado) return;
                const mapa = {};
                for (const q of (res.success ? res.data || [] : [])) {
                    for (const l of (q.lines || [])) mapa[`${q.id}|${l.product_id}`] = l.unit_price;
                }
                setPreciosVinculos(mapa);
            })
            .catch(() => { if (!cancelado) setPreciosVinculos({}); });
        return () => { cancelado = true; };
    }, [activeTab, faltaPrecioVinculo, preciosVinculos]);

    // Carga proactiva del match de preventa para mostrar el tag en todas las pestañas
    useEffect(() => {
        if (!loading && ingreso && !preventaLoaded) loadPreventaItems();
    }, [loading, ingreso, preventaLoaded, loadPreventaItems]);

    const handleConfirmClick = async () => {
        // Un ítem pending bloquea solo si no tiene ningún plan de preventa
        // (sin preventa_qty_confirmed ni preventas_product_id)
        const bloqueantes = items.filter(i =>
            i.estado_item === 'pending' &&
            !(i.preventa_qty_confirmed > 0) &&
            !i.preventas_product_id
        );
        if (bloqueantes.length > 0) {
            setError(`Hay ${bloqueantes.length} item(s) sin resolver en "Nuevos". Vincinalos, creálos en Odoo, asignálos a preventa o rechazálos antes de confirmar.`);
            return;
        }
        // Paso previo: revisar los vínculos hechos a mano (si no hay ninguno, sigue directo)
        try {
            const res = await ingresoAPI.getVinculosARevisar(ingresoId);
            if (res.success && res.data.length > 0) {
                setRevisionRenglones(res.data);
                return;
            }
        } catch (_) { /* sin revisión: los manuales no entran a la tabla maestra esta vez */ }
        setVinculosRevisados([]);
        setShowPartnerModal(true);
    };

    const handleRevisionContinue = (tildados) => {
        setVinculosRevisados(tildados);
        setRevisionRenglones(null);
        setShowPartnerModal(true);
    };

    const handleConfirm = async (odooPartnerId) => {
        setShowPartnerModal(false);
        setConfirming(true);
        setError(null);
        try {
            const result = await ingresoAPI.confirmIngreso(ingresoId, {
                odoo_partner_id: odooPartnerId,
                vinculos_revisados: vinculosRevisados,
            });
            if (result.success) {
                const partes = ['✅ Confirmado.'];
                if (result.data.odoo_purchase_order_id)           partes.push(`OC Neggo: #${result.data.odoo_purchase_order_id}.`);
                if (result.data.odoo_purchase_order_id_preventas) partes.push(`OC Preventas: #${result.data.odoo_purchase_order_id_preventas}.`);
                partes.push(`${result.data.updated_products_count} productos actualizados.`);
                const v = result.data.vinculos;
                if (v && (v.creados + v.confirmados) > 0) partes.push(`${v.creados + v.confirmados} vínculos nuevos en la tabla maestra.`);
                const msg = partes.join(' ');
                navigate('/ingreso', { state: { message: msg } });
            } else setError(result.error || 'Error al confirmar');
        } catch (err) { setError(err.message); }
        finally { setConfirming(false); }
    };

    const handleMergeDuplicates = async () => {
        setMergingDupes(true);
        setError(null);
        try {
            const res = await ingresoAPI.mergeDuplicateItems(ingresoId);
            if (res.success) {
                setSuccess(res.data.message);
                if (res.data.merged_groups > 0) {
                    await loadPreview({ silent: true });
                    setPreventaLoaded(false); // fuerza reload del tab preventa
                }
            } else setError(res.error || 'Error al fusionar duplicados');
        } catch (err) { setError(err.message); }
        finally { setMergingDupes(false); }
    };

    const handleOpenPreventaLink = async (item) => {
        setPreventaLinkItem(item);
        if (allQuotations.length === 0) {
            setLoadingQuotations(true);
            try {
                const res = await api.get(`/preventas/odoo-quotations${incluirOrdenes ? '?incluir_ordenes=1' : ''}`);
                if (res.success) setAllQuotations(res.data || []);
                else setError(res.error || 'No pude traer las cotizaciones de Odoo');
            } catch (err) { setError(err.message); }
            finally { setLoadingQuotations(false); }
        }
    };

    const handleSavePreventaLink = async (itemId, preventasProductId, preventasProductName, qty) => {
        try {
            const res = await api.patch(`/ingreso/${ingresoId}/items/${itemId}/preventa-link`, {
                preventas_product_id:   preventasProductId,
                preventas_product_name: preventasProductName,
                preventa_qty_confirmed: qty,
            });
            if (res.success) {
                setItems(prev => prev.map(i => i.id === itemId
                    ? { ...i, preventas_product_id: preventasProductId, preventas_product_name: preventasProductName, preventa_qty_confirmed: qty }
                    : i
                ));
                setPreventaLinkItem(null);
            } else setError(res.error || 'Error al vincular');
        } catch (err) { setError(err.message); }
    };

    const handleAddPreventaLink = async (itemId, linkData) => {
        try {
            const res = await api.post(`/ingreso/${ingresoId}/items/${itemId}/preventa-links`, linkData);
            if (res.success) {
                setItems(prev => prev.map(i => i.id === itemId ? { ...i, ...res.data.item } : i));
                setPreventaLinkItem(null);
            } else setError(res.error || 'Error al agregar link de preventa');
        } catch (err) { setError(err.message); }
    };

    const handleRemovePreventaLink = async (itemId, linkId) => {
        try {
            const res = await api.del(`/ingreso/${ingresoId}/items/${itemId}/preventa-links/${linkId}`);
            if (res.success) {
                setItems(prev => prev.map(i => i.id === itemId ? { ...i, ...res.data.item } : i));
            } else setError(res.error || 'Error al eliminar link de preventa');
        } catch (err) { setError(err.message); }
    };

    const handleGenerateOC = async (odooPartnerId) => {
        if (!odooPartnerId) return;
        setShowGenerateOCModal(false);
        setGeneratingOC(true);
        setError(null);
        try {
            const result = await api.post(`/ingreso/${ingresoId}/generate-oc`, { odoo_partner_id: odooPartnerId });
            if (result.success) {
                const partes = ['✅ OC generada.'];
                if (result.data.odoo_purchase_order_id)           partes.push(`OC Neggo: #${result.data.odoo_purchase_order_id}.`);
                if (result.data.odoo_purchase_order_id_preventas) partes.push(`OC Preventas: #${result.data.odoo_purchase_order_id_preventas}.`);
                if (!result.data.odoo_purchase_order_id && !result.data.odoo_purchase_order_id_preventas) {
                    partes[0] = '⚠️ OC procesada pero sin líneas — revisá que los productos tengan equivalente en Odoo.';
                }
                setSuccess(partes.join(' '));
                loadPreview({ silent: true });
            } else setError(result.error || 'Error generando OC');
        } catch (err) { setError(err.message); }
        finally { setGeneratingOC(false); }
    };

    const handleSupplementNeggoOC = async () => {
        if (!window.confirm('¿Agregás las líneas faltantes a la OC de Neggo en Odoo?')) return;
        setSupplementingNeggoOC(true);
        setError(null);
        try {
            const result = await api.post(`/ingreso/${ingresoId}/supplement-neggo-oc`);
            if (result.success) {
                const added = result.data.added;
                setSuccess(added > 0
                    ? `✅ ${added} línea(s) agregada(s) a OC Neggo #${result.data.oc_neggo_id}.`
                    : `ℹ️ ${result.data.message}`
                );
            } else setError(result.error || 'Error al suplementar OC');
        } catch (err) { setError(err.message); }
        finally { setSupplementingNeggoOC(false); }
    };

    const handleSyncOdoo = async () => {
        setSyncingOdoo(true);
        setError(null);
        try {
            const result = await ingresoAPI.syncOdooPrices(ingresoId);
            if (result.success) {
                setSuccess(`🔄 ${result.data.message} — recargando vista...`);
                await loadPreview({ silent: true });
            } else setError(result.error || 'Error sincronizando precios');
        } catch (err) { setError(err.message); }
        finally { setSyncingOdoo(false); }
    };

    const applyFilters = useCallback((list) => {
        return list.filter(item => {
            if (filterText.trim()) {
                const t = filterText.toLowerCase();
                if (!(
                    (item.codigo || '').toLowerCase().includes(t) ||
                    item.descripcion.toLowerCase().includes(t) ||
                    (item.odoo_product_name || '').toLowerCase().includes(t)
                )) return false;
            }
            if (item.odoo_product_id) {
                if (filterMissingBarcode && item.odoo_barcode) return false;
                if (filterMissingRef    && item.odoo_internal_ref) return false;
                if (filterCostDiff) {
                    const prev = parseFloat(item.precio_odoo_anterior || 0);
                    if (prev > 0) {
                        const pack = Math.max(1, parseInt(item.pack_size || 1, 10));
                        const diff = Math.abs(parseFloat(item.precio_unitario) / pack - prev) / prev;
                        if (diff <= 0.05) return false;
                    }
                }
            }
            return true;
        });
    }, [filterText, filterMissingBarcode, filterMissingRef, filterCostDiff]);

    const handleEnvioChange = useCallback(async (rawValue) => {
        setEnvioInput(rawValue);
        const val = parseFloat(rawValue.replace(',', '.')) || 0;
        setCostoEnvio(val);
        if (ingreso?.estado !== 'pending') return;
        setSavingEnvio(true);
        try {
            await api.patch(`/ingreso/${ingresoId}`, { costo_envio: val });
        } catch (_) {}
        finally { setSavingEnvio(false); }
    }, [ingresoId, ingreso?.estado]);

    // Guarda el descuento de la boleta al salir del campo. Vacío = vuelve al del proveedor.
    // Los costos se recalculan en pantalla con ingreso.default_discount (el efectivo).
    const handleDtoBoletaSave = useCallback(async () => {
        if (ingreso?.estado !== 'pending') return;
        const raw = dtoBoletaInput.trim().replace(',', '.');
        const valor = raw === '' ? null : Number(raw);
        if (valor !== null && (!Number.isFinite(valor) || valor < 0 || valor > 100)) {
            setError('El descuento de la boleta tiene que ser un % entre 0 y 100');
            return;
        }
        const actual = ingreso.descuento_boleta ?? null;
        if (valor === actual) return;
        setSavingDtoBoleta(true);
        try {
            const res = await api.patch(`/ingreso/${ingresoId}`, { descuento_boleta: valor });
            if (!res.success) { setError(res.error || 'No se pudo guardar el descuento de la boleta'); return; }
            const guardado = res.data?.descuento_boleta ?? null;
            setIngreso(prev => ({
                ...prev,
                descuento_boleta: guardado,
                default_discount: guardado === null ? (prev.supplier_discount || 0) : guardado,
            }));
            setDtoBoletaInput(guardado === null ? '' : String(guardado));
        } catch (err) {
            setError(err.message || 'No se pudo guardar el descuento de la boleta');
        } finally { setSavingDtoBoleta(false); }
    }, [ingresoId, ingreso, dtoBoletaInput]);

    const handleUpdateOdooProduct = useCallback(async (itemId, fields) => {
        try {
            const result = await api.patch(`/ingreso/${ingresoId}/items/${itemId}/odoo-product`, fields);
            if (!result.success) {
                setError(result.error || 'Error al guardar en Odoo');
                return;
            }
            const localUpdates = {};
            if (fields.name            !== undefined) localUpdates.odoo_product_name    = fields.name;
            if (fields.default_code    !== undefined) localUpdates.odoo_internal_ref    = fields.default_code    || null;
            if (fields.barcode         !== undefined) localUpdates.odoo_barcode         = fields.barcode         || null;
            if (fields.available_in_pos !== undefined) localUpdates.odoo_available_in_pos = Boolean(fields.available_in_pos);
            if (fields.is_published    !== undefined) localUpdates.odoo_is_published    = Boolean(fields.is_published);
            if (fields.categ_id        !== undefined) localUpdates.odoo_categ_id        = fields.categ_id        || null;
            if (fields.categ_name      !== undefined) localUpdates.odoo_categ_name      = fields.categ_name      || null;
            if (fields.website_categ_id !== undefined) localUpdates.odoo_web_categ_id   = fields.website_categ_id || null;
            if (fields.web_categ_name  !== undefined) localUpdates.odoo_web_categ_name  = fields.web_categ_name  || null;
            if (Object.keys(localUpdates).length > 0) {
                setItems(prev => prev.map(i => i.id === itemId ? { ...i, ...localUpdates } : i));
            }
        } catch (err) {
            setError(`Error al guardar en Odoo: ${err.message}`);
        }
    }, [ingresoId]);

    if (loading) return <div style={{ padding: '48px', textAlign: 'center', color: C.gray }}>⏳ Cargando...</div>;
    if (!ingreso) return <div style={{ padding: '24px', color: C.error }}>{error || 'Ingreso no encontrado'}</div>;

    // Ítems totalmente asignados a preventa no aparecen en los tabs de Neggo —
    // mostrarlos impulsaría a crear/activar productos sin stock real para Neggo.
    const tieneUnidadesParaNeggo = (i) => (i.preventa_qty_confirmed || 0) < i.cantidad;

    const activos    = items.filter(i => i.estado_item === 'matched' && i.odoo_active !== false && tieneUnidadesParaNeggo(i));
    const inactivos  = items.filter(i => i.estado_item === 'matched' && i.odoo_active === false  && tieneUnidadesParaNeggo(i));
    const nuevos     = items.filter(i => (i.estado_item === 'pending' || i.estado_item === 'no_match') && tieneUnidadesParaNeggo(i));
    const rechazados = items.filter(i => i.estado_item === 'rejected');

    const filteredActivos   = applyFilters(activos);
    const filteredInactivos = applyFilters(inactivos);
    const filteredNuevos    = filterText.trim()
        ? nuevos.filter(i => {
            const t = filterText.toLowerCase();
            return (i.codigo || '').toLowerCase().includes(t) || i.descripcion.toLowerCase().includes(t);
          })
        : nuevos;

    const pendingCount = nuevos.length;
    const canConfirm   = pendingCount === 0 && ingreso.estado === 'pending';

    const hasDuplicateCodes = (() => {
        const seen = new Set();
        return items.some(i => {
            if (!i.codigo) return false;
            const k = i.codigo.toUpperCase();
            if (seen.has(k)) return true;
            seen.add(k);
            return false;
        });
    })();

    // Divisor para el prorrateo de envío: total de la factura completa
    const totalFacturaMonto = parseFloat(ingreso.total_monto || 0);

    const itemsControlables = activos.length + inactivos.length;
    const itemsRecibidos    = items.filter(i => i.estado_item === 'matched' && (i.received_qty || 0) >= i.cantidad).length;

    const anyFilter = filterText || filterMissingBarcode || filterMissingRef || filterCostDiff;

    const preventaMatchMap = preventaItems.reduce((acc, pi) => {
        acc[pi.ingreso_item_id] = pi;
        return acc;
    }, {});

    const cardProps = {
        ingreso, onItemUpdate: handleItemUpdate,
        onVinculoCambio: () => loadPreview({ silent: true }),
        onReject: handleReject, onReactivate: handleReactivate,
        reactivating, onArchivar: handleArchivar, archivando,
        onReponer: handleReponer, reponiendo,
        onLinked: handleLinked, onCreated: handleCreateOdoo,
        creating, lastScannedId,
        preventaMatchMap,
        costoEnvio,
        totalFacturaMonto,
        onUpdateOdooProduct: null,
        onUploadSupplierPhoto: null,
        onPreventaBadgeClick: (item) => setPreventaDetailItem(item),
        onPreventaLink: (item) => handleOpenPreventaLink(item),
        odooCategories,
        odooWebCategories,
    };

    // Ítems sin match automático por código: se vinculan a mano a una cotización.
    // Va también cuando ningún artículo matcheó (ej. todos nuevos).
    const seccionVinculoManual = (() => {
        const matchedIds = new Set(preventaItems.map(pi => pi.ingreso_item_id));
        const sinMatch = items.filter(i =>
            i.estado_item !== 'rejected' && !matchedIds.has(i.id)
        );
        if (sinMatch.length === 0) return null;
        return (
            <div style={{ marginTop: '12px', borderTop: `2px dashed #E1BEE7`, paddingTop: '12px' }}>
                <p style={{ fontSize: '12px', color: '#7B1FA2', fontWeight: 'bold', marginBottom: '8px' }}>
                    🔍 Sin match automático — podés vincularlos manualmente a {incluirOrdenes ? 'una cotización u orden' : 'una cotización'}
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {sinMatch.map(item => {
                        // Links efectivos: array nuevo o legado de campo único
                        const links = Array.isArray(item.preventa_links) && item.preventa_links.length > 0
                            ? item.preventa_links
                            : item.preventas_product_id
                                ? [{ id: `legacy-${item.id}`, preventas_product_name: item.preventas_product_name, qty: item.preventa_qty_confirmed || 0, legacy: true }]
                                : [];
                        const totalLinked = links.reduce((s, l) => s + (l.qty || 0), 0);
                        const remaining   = item.cantidad - totalLinked;
                        const hasLinks    = links.length > 0;
                        // Costo de compra por unidad, con el descuento del ítem o del ingreso
                        const dtoItem   = item.discount_override != null
                            ? parseFloat(item.discount_override)
                            : parseFloat(ingreso.default_discount || 0);
                        const packItem  = Math.max(1, parseInt(item.pack_size || 1, 10));
                        const costoItem = Math.round(parseFloat(item.precio_unitario || 0) / packItem * (1 - (dtoItem || 0) / 100) * 100) / 100;

                        return (
                            <div key={item.id} style={{ display: 'flex', flexDirection: 'column', gap: '6px', padding: '10px 14px', backgroundColor: hasLinks ? '#F9FBE7' : C.white, border: `1px solid ${hasLinks ? '#C5E1A5' : C.border}`, borderRadius: '6px', fontSize: '13px' }}>
                                {/* Fila superior: código + descripción + cantidad total */}
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                    {item.codigo && <span style={{ fontFamily: 'monospace', fontSize: '11px', backgroundColor: '#ECEFF1', padding: '2px 6px', borderRadius: '3px', color: '#455A64' }}>{item.codigo}</span>}
                                    <span style={{ flex: 1, fontWeight: 'bold', color: C.text }}>{item.descripcion}</span>
                                    <span style={{ color: C.gray, fontSize: '12px', fontFamily: 'monospace' }}>x{item.cantidad}</span>
                                    {costoItem > 0 && (
                                        <span style={{ color: C.gray, fontSize: '12px' }}>
                                            Costo: <strong style={{ color: C.text, fontFamily: 'monospace', fontVariantNumeric: 'tabular-nums' }}>${Number(costoItem).toLocaleString('es-AR')}</strong>
                                            {dtoItem > 0 && <span style={{ fontSize: '10px' }}> ({dtoItem}% dto)</span>}
                                        </span>
                                    )}
                                    {hasLinks && (
                                        <span style={{ fontSize: '11px', fontWeight: 'bold', color: remaining === 0 ? C.success : C.warning }}>
                                            {totalLinked}/{item.cantidad} asignadas
                                        </span>
                                    )}
                                </div>

                                {/* Lista de links */}
                                {links.map(link => (
                                    <div key={link.id} style={{ display: 'flex', alignItems: 'center', gap: '8px', backgroundColor: '#E8F5E9', border: `1px solid #A5D6A7`, borderRadius: '4px', padding: '5px 10px', fontSize: '12px' }}>
                                        <span style={{ color: '#2E7D32', flexShrink: 0 }}>✅</span>
                                        <span style={{ flex: 1, color: '#2E7D32', fontWeight: 'bold' }}>{link.preventas_product_name || '—'}</span>
                                        {link.quotation_name && <span style={{ color: C.gray, fontSize: '11px' }}>{link.quotation_name}{link.client ? ` · ${link.client}` : ''}</span>}
                                        {(() => {
                                            // Precio de venta: el guardado en el vínculo o, en los viejos, el de la línea en Odoo
                                            const precioRaw = link.unit_price != null
                                                ? link.unit_price
                                                : preciosVinculos?.[`${link.quotation_id}|${link.preventas_product_id}`];
                                            const precio = parseFloat(precioRaw || 0);
                                            if (!(precio > 0)) {
                                                if (link.unit_price == null && link.quotation_id && !preciosVinculos) {
                                                    return <span style={{ color: C.gray, fontSize: '11px', flexShrink: 0 }}>⏳ precio</span>;
                                                }
                                                return null;
                                            }
                                            const margen = costoItem > 0 ? Math.round((precio - costoItem) / costoItem * 100) : null;
                                            const margenColor = margen === null ? C.gray
                                                : margen >= 20 ? '#2E7D32'
                                                : margen >= 0  ? '#E65100'
                                                : C.error;
                                            return (
                                                <span title="Costo de compra → precio de venta en la cotización (margen sobre el costo)" style={{ fontSize: '11px', fontFamily: 'monospace', fontVariantNumeric: 'tabular-nums', display: 'flex', gap: '4px', alignItems: 'center', flexShrink: 0 }}>
                                                    {costoItem > 0 && <span style={{ color: C.gray }}>${Number(costoItem).toLocaleString('es-AR')}</span>}
                                                    {costoItem > 0 && <span style={{ color: C.gray }}>→</span>}
                                                    <span style={{ color: C.blue, fontWeight: 'bold' }}>${Number(precio).toLocaleString('es-AR')}</span>
                                                    {margen !== null && (
                                                        <span style={{ color: margenColor, fontWeight: 'bold' }}>({margen >= 0 ? '+' : ''}{margen}%)</span>
                                                    )}
                                                </span>
                                            );
                                        })()}
                                        <span style={{ color: C.text, fontFamily: 'monospace', fontWeight: 'bold', flexShrink: 0 }}>x{link.qty}</span>
                                        <button
                                            onClick={() => link.legacy
                                                ? handleSavePreventaLink(item.id, null, null, 0)
                                                : handleRemovePreventaLink(item.id, link.id)
                                            }
                                            style={{ background: 'none', border: 'none', color: C.gray, cursor: 'pointer', fontSize: '14px', lineHeight: 1, padding: '0 2px', flexShrink: 0 }}
                                            title="Quitar este link"
                                        >✕</button>
                                    </div>
                                ))}

                                {/* Botón agregar */}
                                {remaining > 0 && (
                                    <button
                                        onClick={() => handleOpenPreventaLink(item)}
                                        style={{ alignSelf: 'flex-start', fontSize: '11px', padding: '4px 12px', borderRadius: '4px', border: 'none', backgroundColor: '#7B1FA2', color: C.white, cursor: 'pointer', fontWeight: 'bold' }}
                                    >
                                        {hasLinks ? `+ Agregar otra cotización (${remaining} restantes)` : '+ Vincular cotización'}
                                    </button>
                                )}
                            </div>
                        );
                    })}
                </div>
            </div>
        );
    })();

    const TABS = [
        { key: 'activos',    label: `Activos (${anyFilter ? `${filteredActivos.length}/` : ''}${activos.length})`,       color: C.success },
        { key: 'inactivos',  label: `Inactivos (${anyFilter ? `${filteredInactivos.length}/` : ''}${inactivos.length})`, color: C.warning },
        { key: 'nuevos',     label: `Nuevos (${nuevos.length})`,                                                          color: pendingCount > 0 ? C.error : C.blue },
        { key: 'preventa',   label: `Preventa${preventaLoaded && preventaItems.length > 0 ? ` (${preventaItems.length})` : ''}`, color: '#7B1FA2' },
    ];
    if (rechazados.length > 0) TABS.push({ key: 'rechazados', label: `Rechazados (${rechazados.length})`, color: C.error });

    const currentItems = activeTab === 'activos' ? filteredActivos : activeTab === 'inactivos' ? filteredInactivos : activeTab === 'nuevos' ? filteredNuevos : rechazados;

    return (
        <div style={{ maxWidth: '1200px', margin: isMobile ? '-22px -28px 0' : '0 auto', padding: isMobile ? '0 0 96px' : '24px', backgroundColor: C.bg }}>
            <ScanToast toast={scanToast} />
            {revisionRenglones && <RevisionVinculosModal renglones={revisionRenglones} onContinue={handleRevisionContinue} onCancel={() => setRevisionRenglones(null)} />}
            {showPartnerModal && <PartnerModal onConfirm={handleConfirm} onCancel={() => setShowPartnerModal(false)} />}
            {showGenerateOCModal && <PartnerModal onConfirm={handleGenerateOC} onCancel={() => setShowGenerateOCModal(false)} titulo="Generar OC en Odoo" subtitulo="Seleccioná el proveedor para crear la orden de compra." />}
            {whatsAppItem && (
                <WhatsAppIngresoModal
                    ingresoId={ingresoId}
                    item={whatsAppItem}
                    onClose={() => setWhatsAppItem(null)}
                    onScheduled={(msg) => { setWhatsAppItem(null); setSuccess(msg); }}
                />
            )}
            {preventaLinkItem && (
                <PreventaLinkModal
                    item={preventaLinkItem}
                    quotations={allQuotations}
                    incluyeOrdenes={incluirOrdenes}
                    loading={loadingQuotations}
                    onSave={handleAddPreventaLink}
                    onCancel={() => setPreventaLinkItem(null)}
                />
            )}
            {preventaDetailItem && (() => {
                const currentItem = items.find(i => i.id === preventaDetailItem.id) || preventaDetailItem;
                const pi          = preventaMatchMap[currentItem.id];
                const confirmed   = preventaConfirmada(items, { codigo: currentItem.codigo, ingreso_item_id: currentItem.id });
                const discount    = currentItem.discount_override != null
                    ? parseFloat(currentItem.discount_override)
                    : parseFloat(ingreso.default_discount || 0);
                return (
                    <PreventaDetailModal
                        item={currentItem}
                        pi={pi}
                        confirmed={confirmed}
                        discount={discount}
                        onConfirm={(qty) => handleItemUpdate(currentItem.id, { preventa_qty_confirmed: qty })}
                        onClose={() => setPreventaDetailItem(null)}
                        onOpenLink={() => {
                            setPreventaDetailItem(null);
                            handleOpenPreventaLink(currentItem);
                        }}
                    />
                );
            })()}
            {createModal && (
                <CreateOdooModal
                    item={createModal}
                    ingreso={ingreso}
                    onConfirm={handleCreateOdooConfirm}
                    onCancel={() => setCreateModal(null)}
                />
            )}

            {/* Header */}
            <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: isMobile ? 12 : 20, gap: 12, padding: isMobile ? '12px 12px 0' : 0 }}>
                <div>
                    {!isMobile && (
                        <h1 style={{ color: C.primary, fontSize: '20px', margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                            📋 Ingreso #{ingreso.id}
                            {ingreso.estado === 'confirmado' && (
                                <span style={{ fontSize: '12px', fontWeight: 'bold', padding: '3px 8px', borderRadius: '3px', backgroundColor: C.successBg, color: C.success }}>
                                    CONFIRMADO
                                </span>
                            )}
                        </h1>
                    )}
                    {isMobile && (
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                            <div style={{ fontSize: 16, fontWeight: 700, color: C.primary }}>
                                #{ingreso.id} {ingreso.supplier_name || ''}
                            </div>
                            {ingreso.estado === 'confirmado' && (
                                <span style={{ fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 6, backgroundColor: C.successBg, color: C.success }}>
                                    CONFIRMADO
                                </span>
                            )}
                        </div>
                    )}
                    <div style={{ fontSize: isMobile ? 13 : 13, color: C.gray, display: 'flex', gap: isMobile ? '8px 12px' : 16, flexWrap: 'wrap' }}>
                        <span><strong>{ingreso.comprobante_tipo?.toUpperCase()}</strong>{ingreso.comprobante_numero ? ` · ${ingreso.comprobante_numero}` : ''}</span>
                        {!isMobile && ingreso.supplier_name && <span>🏭 {ingreso.supplier_name}</span>}
                        <span>💰 {fmtARS(ingreso.total_monto)}</span>
                        <span>📅 {new Date(ingreso.created_at).toLocaleDateString('es-AR')}</span>
                        {ingreso.odoo_purchase_order_id && <span style={{ color: C.success }}>🔗 OC Neggo #{ingreso.odoo_purchase_order_id}</span>}
                        {ingreso.odoo_purchase_order_id_preventas && <span style={{ color: '#7B1FA2' }}>🛒 OC Preventas #{ingreso.odoo_purchase_order_id_preventas}</span>}
                        {ingreso.estado === 'confirmado' && !ingreso.odoo_purchase_order_id && !ingreso.odoo_purchase_order_id_preventas && (
                            <span style={{ color: '#E65100', fontSize: '12px' }}>⚠️ Sin OC en Odoo</span>
                        )}
                    </div>
                    {!isMobile && (
                        <div style={{ fontSize: '11px', color: C.gray, marginTop: '4px' }}>
                            💡 Lector activo — escanear fuera de un campo incrementa la cantidad recibida
                        </div>
                    )}
                </div>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: isMobile ? 'stretch' : 'flex-start', width: isMobile ? '100%' : 'auto' }}>
                    {ingreso.supplier_name && (
                        <div style={{ display: 'flex', gap: 12, backgroundColor: C.white, borderRadius: 8, padding: isMobile ? '10px 12px' : '10px 16px', boxShadow: '0 1px 3px rgba(0,0,0,0.1)', fontSize: 13, flex: isMobile ? 1 : undefined }}>
                            <div>
                                <div style={{ color: C.gray, fontSize: 11 }}>DTO. PROVEEDOR</div>
                                <div style={{ fontWeight: 'bold', fontSize: 16, color: ingreso.descuento_boleta !== null && ingreso.descuento_boleta !== undefined ? C.gray : C.text, textDecoration: ingreso.descuento_boleta !== null && ingreso.descuento_boleta !== undefined ? 'line-through' : 'none' }}>
                                    {ingreso.supplier_discount || 0}%
                                </div>
                            </div>
                            <div style={{ width: 1, backgroundColor: C.border }} />
                            <div title="Si lo cargás, reemplaza al descuento del proveedor solo en esta boleta. Vacío = usa el del proveedor.">
                                <div style={{ color: C.gray, fontSize: 11 }}>DTO. BOLETA</div>
                                {ingreso.estado === 'pending' ? (
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                                        <input
                                            type="number"
                                            min="0"
                                            max="100"
                                            step="0.01"
                                            value={dtoBoletaInput}
                                            onChange={e => setDtoBoletaInput(e.target.value)}
                                            onBlur={handleDtoBoletaSave}
                                            onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                                            placeholder="—"
                                            style={{ width: 60, padding: '2px 6px', border: `1px solid ${C.border}`, borderRadius: 4, fontSize: 14, fontWeight: 'bold', fontVariantNumeric: 'tabular-nums' }}
                                        />
                                        <span style={{ fontWeight: 'bold', fontSize: 14 }}>%</span>
                                        {savingDtoBoleta && <span style={{ fontSize: 11, color: C.gray }}>⏳</span>}
                                    </div>
                                ) : (
                                    <div style={{ fontWeight: 'bold', fontSize: 16 }}>
                                        {ingreso.descuento_boleta !== null && ingreso.descuento_boleta !== undefined ? `${ingreso.descuento_boleta}%` : '—'}
                                    </div>
                                )}
                            </div>
                            <div style={{ width: 1, backgroundColor: C.border }} />
                            <div><div style={{ color: C.gray, fontSize: 11 }}>MARKUP</div><div style={{ fontWeight: 'bold', fontSize: 16 }}>{ingreso.default_markup || 0}%</div></div>
                        </div>
                    )}

                    {/* Costo de envío */}
                    <div style={{ backgroundColor: C.white, borderRadius: 8, padding: isMobile ? '10px 12px' : '10px 16px', boxShadow: '0 1px 3px rgba(0,0,0,0.1)', minWidth: isMobile ? 0 : 160, flex: isMobile ? 1 : undefined }}>
                        <div style={{ color: C.gray, fontSize: '11px', marginBottom: '4px' }}>🚚 COSTO ENVÍO</div>
                        {ingreso.estado === 'pending' ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <span style={{ color: C.gray, fontSize: '13px' }}>$</span>
                                <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    value={envioInput}
                                    onChange={e => handleEnvioChange(e.target.value)}
                                    placeholder="0"
                                    style={{ width: '90px', padding: '4px 6px', border: `1px solid ${C.border}`, borderRadius: '4px', fontSize: '14px', fontWeight: 'bold' }}
                                />
                                {savingEnvio && <span style={{ fontSize: '11px', color: C.gray }}>⏳</span>}
                            </div>
                        ) : (
                            <div style={{ fontWeight: 'bold', fontSize: '16px', color: costoEnvio > 0 ? C.text : C.gray }}>
                                {costoEnvio > 0 ? fmtARS(costoEnvio) : '—'}
                            </div>
                        )}
                    </div>
                    {itemsControlables > 0 && (
                        <div style={{ backgroundColor: C.white, borderRadius: 8, padding: isMobile ? '10px 12px' : '10px 16px', boxShadow: '0 1px 3px rgba(0,0,0,0.1)', minWidth: isMobile ? 0 : 160, flex: isMobile ? '1 1 100%' : undefined }}>
                            <div style={{ color: C.gray, fontSize: '11px', marginBottom: '4px' }}>RECEPCIÓN FÍSICA</div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <div style={{ flex: 1, backgroundColor: C.border, borderRadius: '4px', height: '6px', overflow: 'hidden' }}>
                                    <div style={{ width: `${(itemsRecibidos / itemsControlables) * 100}%`, height: '100%', backgroundColor: C.success, transition: 'width 0.3s' }} />
                                </div>
                                <span style={{ fontWeight: 'bold', fontSize: '14px', color: itemsRecibidos === itemsControlables ? C.success : C.text }}>
                                    {itemsRecibidos}/{itemsControlables}
                                </span>
                            </div>
                        </div>
                    )}

                    {/* Sync precios Odoo */}
                    <button
                        onClick={handleSyncOdoo}
                        disabled={syncingOdoo}
                        title="Traer precios actuales de Odoo para todos los ítems matcheados"
                        style={{
                            backgroundColor: syncingOdoo ? '#ccc' : C.white,
                            color: syncingOdoo ? C.gray : C.primary,
                            border: `1px solid ${syncingOdoo ? '#ccc' : C.primary}`,
                            borderRadius: 8, padding: isMobile ? '10px 12px' : '10px 14px',
                            fontSize: 12, fontWeight: 'bold',
                            cursor: syncingOdoo ? 'not-allowed' : 'pointer',
                            boxShadow: '0 1px 3px rgba(0,0,0,0.1)',
                            display: 'flex', flexDirection: isMobile ? 'row' : 'column', alignItems: 'center', gap: isMobile ? 8 : 2,
                            whiteSpace: 'nowrap',
                            minHeight: isMobile ? 44 : undefined,
                            width: isMobile ? '100%' : undefined,
                        }}
                    >
                        <span style={{ fontSize: 16 }}>{syncingOdoo ? '⏳' : '🔄'}</span>
                        <span>{syncingOdoo ? 'Sincronizando...' : 'Sync Odoo'}</span>
                    </button>
                </div>
            </div>

            {/* Alertas */}
            {error && (
                <div style={{ backgroundColor: C.errorBg, color: C.error, padding: '12px 16px', borderRadius: '6px', marginBottom: '16px', fontSize: '14px' }}>
                    ❌ {error}
                    <button onClick={() => setError(null)} style={{ float: 'right', background: 'none', border: 'none', cursor: 'pointer', color: C.error, fontWeight: 'bold' }}>✕</button>
                </div>
            )}
            {success && (
                <div style={{ backgroundColor: C.successBg, color: C.success, padding: '12px 16px', borderRadius: '6px', marginBottom: '16px', fontSize: '14px' }}>
                    {success}
                    <button onClick={() => setSuccess(null)} style={{ float: 'right', background: 'none', border: 'none', cursor: 'pointer', color: C.success, fontWeight: 'bold' }}>✕</button>
                </div>
            )}

            {/* Panel tabs + contenido */}
            <div style={{ backgroundColor: C.white, borderRadius: isMobile ? 0 : 8, boxShadow: isMobile ? 'none' : '0 2px 4px rgba(0,0,0,0.1)', marginBottom: 16 }}>
                {/* Tabs */}
                <div style={{
                    display: 'flex', borderBottom: `1px solid ${C.border}`, overflowX: 'auto',
                    position: isMobile ? 'sticky' : 'static', top: 0, zIndex: 5, backgroundColor: C.white,
                    WebkitOverflowScrolling: 'touch',
                }}>
                    {TABS.map(tab => (
                        <button
                            key={tab.key}
                            onClick={() => setActiveTab(tab.key)}
                            style={{
                                padding: isMobile ? '12px 14px' : '14px 20px',
                                border: 'none',
                                borderBottom: activeTab === tab.key ? `3px solid ${tab.color}` : '3px solid transparent',
                                background: 'none', cursor: 'pointer',
                                fontWeight: activeTab === tab.key ? 'bold' : 'normal',
                                color: activeTab === tab.key ? tab.color : C.gray,
                                fontSize: isMobile ? 13 : 14, whiteSpace: 'nowrap', transition: 'all 0.15s',
                                minHeight: 44, flex: isMobile ? '1 0 auto' : undefined,
                            }}
                        >
                            {tab.label}
                        </button>
                    ))}
                </div>

                {/* Filtros (tabs con items Odoo o nuevos) */}
                {(activeTab === 'activos' || activeTab === 'inactivos') && (
                    <FilterBar
                        filterText={filterText} setFilterText={setFilterText}
                        filterMissingBarcode={filterMissingBarcode} setFilterMissingBarcode={setFilterMissingBarcode}
                        filterMissingRef={filterMissingRef} setFilterMissingRef={setFilterMissingRef}
                        filterCostDiff={filterCostDiff} setFilterCostDiff={setFilterCostDiff}
                    />
                )}
                {activeTab === 'nuevos' && (
                    <div style={{ padding: '10px 16px', borderTop: `1px solid ${C.border}`, backgroundColor: '#FAFAFA' }}>
                        <input type="text" placeholder="🔍 Filtrar nuevos..."
                            value={filterText} onChange={(e) => setFilterText(e.target.value)}
                            style={{ width: '100%', maxWidth: '360px', padding: '7px 12px', border: `1px solid ${C.border}`, borderRadius: '4px', fontSize: '13px', boxSizing: 'border-box' }} />
                    </div>
                )}

                {/* Barra de progreso por tab (activos/inactivos). En celular ya está en el header. */}
                {!isMobile && (activeTab === 'activos' || activeTab === 'inactivos') && currentItems.length > 0 && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '8px 16px', borderTop: `1px solid ${C.border}`, fontSize: '12px', color: C.gray, backgroundColor: '#FAFAFA' }}>
                        <span>Recepción:</span>
                        {(() => {
                            const src = activeTab === 'activos' ? filteredActivos : filteredInactivos;
                            const done = src.filter(i => (i.received_qty || 0) >= i.cantidad).length;
                            return (
                                <>
                                    <div style={{ flex: 1, maxWidth: '200px', backgroundColor: C.border, borderRadius: '4px', height: '6px', overflow: 'hidden' }}>
                                        <div style={{ width: `${src.length > 0 ? (done / src.length) * 100 : 0}%`, height: '100%', backgroundColor: C.success, transition: 'width 0.3s' }} />
                                    </div>
                                    <span style={{ fontWeight: 'bold', color: done === src.length ? C.success : C.text }}>{done}/{src.length}</span>
                                </>
                            );
                        })()}
                    </div>
                )}

                {/* Tab Preventa */}
                {activeTab === 'preventa' && (
                    <div style={{ padding: '16px' }}>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '10px', minHeight: 44, marginBottom: '8px', fontSize: '13px', color: C.text, cursor: 'pointer', userSelect: 'none' }}>
                            <button
                                type="button"
                                role="switch"
                                aria-checked={incluirOrdenes}
                                onClick={() => { setIncluirOrdenes(v => !v); setPreventaLoaded(false); setAllQuotations([]); }}
                                style={{ position: 'relative', width: 36, height: 20, padding: 0, border: 'none', borderRadius: 10, backgroundColor: incluirOrdenes ? C.success : C.border, cursor: 'pointer', flexShrink: 0, transition: 'background-color 0.15s' }}
                            >
                                <span style={{ position: 'absolute', top: 2, left: incluirOrdenes ? 18 : 2, width: 16, height: 16, borderRadius: '50%', backgroundColor: C.white, transition: 'left 0.15s' }} />
                            </button>
                            Incluir órdenes de venta sin factura
                        </label>
                        {loadingPreventa ? (
                            <p style={{ textAlign: 'center', color: C.gray, padding: '32px' }}>⏳ Consultando {incluirOrdenes ? 'cotizaciones y órdenes' : 'cotizaciones'} en Odoo Preventas...</p>
                        ) : preventaItems.length === 0 ? (
                            <div style={{ textAlign: 'center', padding: '48px', color: C.gray }}>
                                <div style={{ fontSize: '40px', marginBottom: '12px' }}>🛒</div>
                                <p style={{ fontWeight: 'bold' }}>Ningún artículo de esta factura aparece en {incluirOrdenes ? 'cotizaciones abiertas ni en órdenes sin factura' : 'cotizaciones abiertas'} de Odoo Preventas.</p>
                                <p style={{ fontSize: '13px' }}>Se compara por código. Un nombre parecido no alcanza para proponerla.</p>
                                {seccionVinculoManual && <div style={{ textAlign: 'left' }}>{seccionVinculoManual}</div>}
                            </div>
                        ) : (() => {
                            const totalSeparado = items.reduce((s, i) => s + (parseInt(i.preventa_qty_confirmed, 10) || 0), 0);
                            const pendienteCount = preventaItems.filter(pi => preventaConfirmada(items, pi) <= 0).length;

                            const clientesUnicos = [...new Set(
                                preventaItems.flatMap(pi => pi.cotizaciones.map(c => c.client).filter(Boolean))
                            )].sort();

                            const filteredPreventa = preventaItems.filter(pi => {
                                const nombre = (pi.odoo_product_name || pi.descripcion || '').toLowerCase();
                                if (filterPreventaText && !nombre.includes(filterPreventaText.toLowerCase())) return false;
                                if (filterPreventaPending && preventaConfirmada(items, pi) > 0) return false;
                                if (filterPreventaClient && !pi.cotizaciones.some(c => c.client === filterPreventaClient)) return false;
                                return true;
                            });

                            return (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                                    {/* Resumen global */}
                                    <div style={{ backgroundColor: '#EDE7F6', borderRadius: '8px', padding: '12px 16px', fontSize: '13px', color: '#4527A0', display: 'flex', gap: '24px', flexWrap: 'wrap', alignItems: 'center' }}>
                                        <span><strong>{preventaItems.length}</strong> artículo{preventaItems.length !== 1 ? 's' : ''} en {incluirOrdenes ? 'cotizaciones y órdenes' : 'cotizaciones'}</span>
                                        <span>Total cotizado: <strong>{preventaItems.reduce((s, pi) => s + pi.total_cotizado, 0)}</strong> uds</span>
                                        <span>Separados: <strong style={{ color: totalSeparado > 0 ? '#2E7D32' : '#4527A0' }}>{totalSeparado}</strong> uds</span>
                                        {pendienteCount > 0 && <span style={{ color: C.warning }}>⏳ {pendienteCount} sin separar</span>}
                                    </div>

                                    {/* Filtros */}
                                    <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                                        <input
                                            type="text"
                                            placeholder="🔍 Buscar artículo..."
                                            value={filterPreventaText}
                                            onChange={e => setFilterPreventaText(e.target.value)}
                                            style={{ padding: '7px 12px', border: `1px solid ${C.border}`, borderRadius: '4px', fontSize: '13px', width: '220px' }}
                                        />
                                        <select
                                            value={filterPreventaClient}
                                            onChange={e => setFilterPreventaClient(e.target.value)}
                                            style={{ padding: '7px 10px', border: `1px solid ${C.border}`, borderRadius: '4px', fontSize: '13px', color: filterPreventaClient ? C.text : C.gray, backgroundColor: C.white, cursor: 'pointer' }}
                                        >
                                            <option value="">👤 Todos los clientes</option>
                                            {clientesUnicos.map(cl => (
                                                <option key={cl} value={cl}>{cl}</option>
                                            ))}
                                        </select>
                                        <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', cursor: 'pointer', userSelect: 'none' }}>
                                            <input
                                                type="checkbox"
                                                checked={filterPreventaPending}
                                                onChange={e => setFilterPreventaPending(e.target.checked)}
                                            />
                                            Solo pendientes ({pendienteCount})
                                        </label>
                                        {(filterPreventaText || filterPreventaPending || filterPreventaClient) && (
                                            <button
                                                onClick={() => { setFilterPreventaText(''); setFilterPreventaPending(false); setFilterPreventaClient(''); }}
                                                style={{ fontSize: '12px', color: C.gray, background: 'none', border: `1px solid ${C.border}`, borderRadius: '4px', padding: '4px 8px', cursor: 'pointer' }}
                                            >
                                                Limpiar filtros
                                            </button>
                                        )}
                                        {filteredPreventa.length !== preventaItems.length && (
                                            <span style={{ fontSize: '12px', color: C.gray }}>Mostrando {filteredPreventa.length} de {preventaItems.length}</span>
                                        )}
                                    </div>

                                    {filteredPreventa.length === 0 ? (
                                        <p style={{ textAlign: 'center', color: C.gray, padding: '24px' }}>Sin resultados para los filtros aplicados.</p>
                                    ) : filteredPreventa.map(pi => {
                                        const ingresoItem  = items.find(i => i.id === pi.ingreso_item_id);
                                        const confirmed    = preventaConfirmada(items, pi);
                                        const insuficiente = pi.total_cotizado > pi.ingreso_cantidad;
                                        const imagenId     = pi.cotizaciones[0]?.product_id || null;
                                        const discount     = ingresoItem?.discount_override != null
                                            ? parseFloat(ingresoItem.discount_override)
                                            : parseFloat(ingreso.default_discount || 0);
                                        return (
                                            <PreventaItemCard
                                                key={pi.ingreso_item_id}
                                                pi={pi}
                                                confirmed={confirmed}
                                                imagenId={imagenId}
                                                insuficiente={insuficiente}
                                                discount={discount}
                                                asignaciones={ingresoItem?.preventa_asignaciones}
                                                onConfirm={(qty, asignaciones) => handleItemUpdate(pi.ingreso_item_id, { preventa_qty_confirmed: qty, preventa_asignaciones: asignaciones })}
                                            />
                                        );
                                    })}

                                    {seccionVinculoManual}
                                </div>
                            );
                        })()}
                    </div>
                )}

                {/* Lista de tarjetas */}
                {activeTab !== 'preventa' && (
                <div style={{ padding: isMobile ? '10px' : '16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {currentItems.length === 0 ? (
                        <p style={{ textAlign: 'center', color: C.gray, padding: '32px' }}>
                            {anyFilter ? 'No hay ítems que coincidan con el filtro.' : 'No hay ítems en esta pestaña.'}
                        </p>
                    ) : (
                        currentItems.map(item => (
                            activeTab === 'rechazados' ? (
                                <div key={item.id} style={{ display: 'flex', gap: '12px', padding: '12px 14px', backgroundColor: C.errorBg, border: `1px solid #FFCDD2`, borderRadius: '8px', fontSize: '13px', alignItems: 'center' }}>
                                    <code style={{ color: C.gray }}>{item.codigo || '—'}</code>
                                    <span style={{ fontWeight: 'bold', flex: 1 }}>{item.descripcion}</span>
                                    <span style={{ color: C.gray }}>x{item.cantidad}</span>
                                    <span style={{ color: C.error, flex: 1 }}>{item.motivo_rechazo}</span>
                                    {ingreso.estado === 'pending' && (
                                        <button
                                            onClick={() => handleRestore(item.id)}
                                            style={{ padding: '4px 12px', fontSize: '12px', backgroundColor: C.white, color: C.primary, border: `1px solid ${C.primary}`, borderRadius: '4px', cursor: 'pointer', whiteSpace: 'nowrap' }}
                                        >
                                            ↩ Restaurar
                                        </button>
                                    )}
                                </div>
                            ) : (
                                <ItemCard
                                    key={item.id}
                                    item={item}
                                    {...cardProps}
                                    onUpdateOdooProduct={(fields) => handleUpdateOdooProduct(item.id, fields)}
                                    onUploadSupplierPhoto={async () => {
                                        const result = await api.post(`/ingreso/${ingresoId}/items/${item.id}/upload-supplier-photo`, {});
                                        if (result.success) marcarConFoto(item.id);
                                        return result;
                                    }}
                                    onUploadPhoto={async (file) => {
                                        const result = await ingresoAPI.uploadPhoto(ingresoId, item.id, file);
                                        if (result.success) marcarConFoto(item.id);
                                        return result;
                                    }}
                                    onUsarFotoVinculo={async () => {
                                        const result = await ingresoAPI.usarFotoVinculo(ingresoId, item.id);
                                        if (result.success) marcarConFoto(item.id);
                                        return result;
                                    }}
                                    onPublishWhatsApp={user?.role === 'admin' ? () => setWhatsAppItem(item) : null}
                                    onAssignSupplier={ingreso.supplier_id ? async (itemId) => {
                                        try {
                                            const result = await ingresoAPI.assignSupplier(ingresoId, itemId);
                                            if (result.success) {
                                                setItems(prev => prev.map(i =>
                                                    i.id === itemId ? { ...i, odoo_vendor_name: result.data.vendor_name } : i
                                                ));
                                            } else {
                                                setError(result.error || 'Error al asignar proveedor');
                                            }
                                        } catch (err) {
                                            setError(`Error al asignar proveedor: ${err.message}`);
                                        }
                                    } : null}
                                    onAssignWebCateg={async (itemId) => {
                                        try {
                                            const result = await ingresoAPI.assignWebCategFromProduct(ingresoId, itemId);
                                            if (result.success) {
                                                setItems(prev => prev.map(i =>
                                                    i.id === itemId
                                                        ? { ...i, odoo_web_categ_id: result.data.web_categ_id, odoo_web_categ_name: result.data.web_categ_name }
                                                        : i
                                                ));
                                            } else {
                                                setError(result.error || 'Error al asignar categoría web');
                                            }
                                        } catch (err) {
                                            setError(`Error al asignar categoría web: ${err.message}`);
                                        }
                                    }}
                                />
                            )
                        ))
                    )}
                </div>
                )}
            </div>

            {/* Footer */}
            {ingreso.estado === 'pending' && (
                <div style={isMobile ? {
                    position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 30,
                    backgroundColor: C.white, padding: '10px 12px calc(10px + env(safe-area-inset-bottom))',
                    borderTop: `1px solid ${C.border}`,
                    boxShadow: '0 -8px 24px rgba(28,28,26,0.12)',
                    display: 'flex', flexDirection: 'column', gap: 8,
                } : {
                    backgroundColor: C.white, borderRadius: 8, padding: 16,
                    boxShadow: '0 2px 4px rgba(0,0,0,0.1)',
                    display: 'flex', flexDirection: 'row', gap: 10, alignItems: 'center', flexWrap: 'wrap',
                }}>
                    {isMobile && pendingCount > 0 && (
                        <span style={{ fontSize: 12, color: C.warning }}>⚠️ {pendingCount} sin vincular en Nuevos</span>
                    )}
                    <div style={{ display: 'flex', gap: 8, width: isMobile ? '100%' : 'auto', flexWrap: 'wrap' }}>
                        <button
                            onClick={handleConfirmClick}
                            disabled={confirming || !canConfirm}
                            style={{ backgroundColor: confirming || !canConfirm ? '#ccc' : C.primary, color: C.white, border: 'none', padding: '14px 20px', borderRadius: 8, fontSize: 15, fontWeight: 'bold', cursor: confirming || !canConfirm ? 'not-allowed' : 'pointer', flex: isMobile ? 1 : undefined, minHeight: 48 }}
                        >
                            {confirming ? '⏳ Confirmando...' : isMobile ? '✓ Confirmar' : '✓ Confirmar e importar'}
                        </button>
                        {hasDuplicateCodes && (
                            <button
                                onClick={handleMergeDuplicates}
                                disabled={mergingDupes}
                                title="Fusiona artículos con el mismo código sumando cantidades y unidades recibidas"
                                style={{ backgroundColor: mergingDupes ? '#ccc' : '#E65100', color: C.white, border: 'none', padding: isMobile ? '14px 12px' : '12px 20px', borderRadius: 8, fontSize: 14, fontWeight: 'bold', cursor: mergingDupes ? 'not-allowed' : 'pointer' }}
                            >
                                {mergingDupes ? '⏳' : isMobile ? 'Fusionar' : '⚡ Fusionar duplicados'}
                            </button>
                        )}
                        <button onClick={() => navigate('/ingreso')} style={{ backgroundColor: C.bg, color: C.text, border: `1px solid ${C.border}`, padding: isMobile ? '14px 16px' : '12px 20px', borderRadius: 8, fontSize: 14, cursor: 'pointer', textAlign: 'center', minHeight: isMobile ? 48 : undefined }}>
                            Volver
                        </button>
                    </div>
                    {!isMobile && pendingCount > 0 && (
                        <span style={{ fontSize: '13px', color: C.warning }}>⚠️ {pendingCount} ítem(s) sin resolver en "Nuevos".</span>
                    )}
                    {!isMobile && canConfirm && itemsRecibidos < itemsControlables && (
                        <span style={{ fontSize: '13px', color: C.gray }}>💡 Recibiste {itemsRecibidos}/{itemsControlables} ítems físicamente. Podés confirmar igual.</span>
                    )}
                </div>
            )}
            {ingreso.estado === 'confirmado' && (
                <div style={{ backgroundColor: C.white, borderRadius: '8px', padding: '16px 20px', boxShadow: '0 2px 4px rgba(0,0,0,0.1)', display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                    <div style={{ backgroundColor: C.successBg, color: C.success, padding: '10px 16px', borderRadius: '6px', fontSize: '14px', fontWeight: 'bold' }}>
                        ✅ Confirmado el {new Date(ingreso.confirmed_at).toLocaleString('es-AR')}
                    </div>
                    {!ingreso.odoo_purchase_order_id && !ingreso.odoo_purchase_order_id_preventas && (
                        <button
                            onClick={() => setShowGenerateOCModal(true)}
                            disabled={generatingOC}
                            style={{ backgroundColor: generatingOC ? '#ccc' : '#E65100', color: C.white, border: 'none', padding: '10px 20px', borderRadius: '4px', fontSize: '14px', fontWeight: 'bold', cursor: generatingOC ? 'not-allowed' : 'pointer' }}
                        >
                            {generatingOC ? '⏳ Generando...' : '🔗 Generar OC en Odoo'}
                        </button>
                    )}
                    {ingreso.odoo_purchase_order_id && (
                        <button
                            onClick={handleSupplementNeggoOC}
                            disabled={supplementingNeggoOC}
                            title="Agrega a la OC de Neggo los ítems matched que no están en ella"
                            style={{ backgroundColor: supplementingNeggoOC ? '#ccc' : '#1565C0', color: C.white, border: 'none', padding: '10px 20px', borderRadius: '4px', fontSize: '14px', fontWeight: 'bold', cursor: supplementingNeggoOC ? 'not-allowed' : 'pointer' }}
                        >
                            {supplementingNeggoOC ? '⏳ Procesando...' : '➕ Completar OC Neggo'}
                        </button>
                    )}
                    <button onClick={() => navigate('/ingreso')} style={{ backgroundColor: C.bg, color: C.text, border: `1px solid ${C.border}`, padding: '10px 16px', borderRadius: '4px', fontSize: '14px', cursor: 'pointer' }}>
                        Volver
                    </button>
                </div>
            )}
        </div>
    );
}
