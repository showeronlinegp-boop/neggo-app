import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api/client';
import { useTheme } from '../../theme/ThemeContext';
import { fmtAR, fmtInt } from '../../theme/tokens';
import Badge from '../../components/common/Badge';
import Input from '../../components/common/Input';
import * as Icon from '../../components/common/icons';
import { fmtFecha } from './rmaUi';

// Buscadores por ARTÍCULO del módulo de garantías (fase 2):
//  - BuscarVenta: quién compró el artículo (tickets del PdV y ventas de Odoo) → boleta del cliente
//  - BuscarCompra: de qué compra salió (órdenes de compra de Odoo e ingresos de mercadería) → reclamo al proveedor
//  - IngresosDelArticulo: las mismas compras, solo para mirar, en la ficha del caso (nota 295)

export function claveVenta(f) {
    return f ? `${f.tipo}-${f.odoo_id}` : null;
}

export function claveCompra(f) {
    return f ? `${f.tipo}-${f.ref_id}` : null;
}

/** "factura 0001-123" → "Factura 0001-123"; sin número → "Factura sin número". */
function textoBoleta(ingreso) {
    if (!ingreso) return null;
    const txt = String(ingreso.comprobante || '').trim();
    if (!txt) return 'Boleta sin cargar';
    const conMayus = txt.charAt(0).toUpperCase() + txt.slice(1);
    return ingreso.numero ? conMayus : `${conMayus} sin número`;
}

/** Badge del estado del ingreso de la app: confirmado o todavía sin confirmar. */
function EstadoIngreso({ ingreso }) {
    if (!ingreso) return null;
    return ingreso.estado === 'confirmado'
        ? <Badge tone="success">Confirmado</Badge>
        : <Badge tone="warn">Sin confirmar</Badge>;
}

/** Trae las compras del artículo (OC de Odoo + ingresos de la app, confirmados o no). */
function useComprasDelArticulo(company, productId, fechaVenta) {
    const [estado, setEstado] = useState({ cargando: true, filas: [], sugerida: null, error: null });
    useEffect(() => {
        if (!productId) return undefined;
        let vivo = true;
        setEstado((e) => ({ ...e, cargando: true, error: null }));
        api.get('/rma/compras', { company, product_id: productId, fecha_venta: fechaVenta }).then((r) => {
            if (!vivo) return;
            setEstado({
                cargando: false,
                filas: r.success ? r.data.filas || [] : [],
                sugerida: r.success ? r.data.sugerida : null,
                error: r.success ? null : r.error || 'No se pudieron buscar las compras',
            });
        });
        return () => { vivo = false; };
    }, [company, productId, fechaVenta]);
    return estado;
}

function Caja({ t, children }) {
    return (
        <div style={{ border: `1px solid ${t.color.border}`, borderRadius: t.radius.sm, maxHeight: 280, overflowY: 'auto', background: t.color.surface }}>
            {children}
        </div>
    );
}

function Mensaje({ t, children, tono }) {
    return <div style={{ padding: 12, fontSize: t.font.size.sm, color: tono === 'error' ? t.color.danger : t.color.textMuted, lineHeight: 1.45 }}>{children}</div>;
}

function Fila({ t, elegida, onClick, children }) {
    const [hover, setHover] = useState(false);
    return (
        <button type="button" onClick={onClick} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
            style={{
                display: 'flex', alignItems: 'center', gap: 12, width: '100%', textAlign: 'left', padding: '10px 12px',
                border: 'none', borderBottom: `1px solid ${t.color.border}`, cursor: 'pointer', fontFamily: t.font.family, color: t.color.text,
                background: elegida ? t.color.primarySoft : hover ? t.color.surface2 : 'transparent',
                boxShadow: elegida ? `inset 3px 0 0 ${t.color.primary}` : 'none',
            }}>
            <div style={{
                width: 20, height: 20, borderRadius: t.radius.full, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
                border: `2px solid ${elegida ? t.color.primary : t.color.borderStrong}`, background: elegida ? t.color.primary : 'transparent', color: '#fff',
            }}>
                {elegida && <Icon.Check size={12} />}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>{children}</div>
        </button>
    );
}

/** Ventas del artículo. partnerId acota a un cliente (si ya se sabe quién es). */
export function BuscarVenta({ company, productId, partnerId = null, elegida, onElegir }) {
    const { tokens: t } = useTheme();
    const [q, setQ] = useState('');
    const [qFiltro, setQFiltro] = useState('');
    const [estado, setEstado] = useState({ cargando: true, filas: [], error: null });

    useEffect(() => {
        const timer = setTimeout(() => setQFiltro(q.trim()), 350);
        return () => clearTimeout(timer);
    }, [q]);

    useEffect(() => {
        if (!productId) return undefined;
        let vivo = true;
        setEstado((e) => ({ ...e, cargando: true, error: null }));
        api.get('/rma/ventas', { company, product_id: productId, partner_id: partnerId, q: qFiltro }).then((r) => {
            if (!vivo) return;
            setEstado({ cargando: false, filas: r.success ? r.data || [] : [], error: r.success ? null : r.error || 'No se pudieron buscar las ventas' });
        });
        return () => { vivo = false; };
    }, [company, productId, partnerId, qFiltro]);

    const sel = claveVenta(elegida);
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {!partnerId && (
                <Input leftIcon={<Icon.Search size={16} />} placeholder="Filtrar por cliente, n.º de ticket o factura"
                    aria-label="Filtrar ventas" value={q} onChange={(e) => setQ(e.target.value)} />
            )}
            <Caja t={t}>
                {estado.cargando ? <Mensaje t={t}>Buscando en Odoo quién lo compró…</Mensaje>
                    : estado.error ? <Mensaje t={t} tono="error">{estado.error}</Mensaje>
                        : estado.filas.length === 0 ? (
                            <Mensaje t={t}>
                                {qFiltro ? 'Ninguna venta coincide con el filtro.'
                                    : partnerId ? 'No encontré ventas de este artículo a este cliente en los últimos 2 años.'
                                        : 'No encontré ventas de este artículo en los últimos 2 años.'}
                            </Mensaje>
                        ) : estado.filas.map((f) => (
                            <Fila key={claveVenta(f)} t={t} elegida={sel === claveVenta(f)} onClick={() => onElegir(f)}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline' }}>
                                    <span style={{ fontSize: t.font.size.base, fontWeight: t.font.weight.medium, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                        {f.cliente.nombre || 'Sin cliente'}
                                    </span>
                                    <span style={{ fontSize: t.font.size.sm, color: t.color.textMuted, flexShrink: 0, ...t.numericStyle }}>{fmtFecha(f.fecha)}</span>
                                </div>
                                <div style={{ fontSize: t.font.size.xs, color: t.color.textMuted, ...t.numericStyle }}>
                                    <span style={{ fontFamily: t.font.mono }}>{f.nombre}</span>
                                    {f.factura ? ` · Fact. ${f.factura}` : ''}
                                    {` · ${fmtInt(f.cantidad)} u. · ${fmtAR(f.total)}`}
                                    {f.tipo === 'venta' ? ' · venta' : ' · ticket'}
                                </div>
                            </Fila>
                        ))}
            </Caja>
        </div>
    );
}

/**
 * Compras del artículo. fechaVenta ordena la sugerencia (la última compra antes de la venta).
 * Con autoSugerir, si todavía no hay nada elegido, elige la sugerida al cargar.
 */
export function BuscarCompra({ company, productId, fechaVenta = null, elegida, onElegir, autoSugerir = false }) {
    const { tokens: t } = useTheme();
    const estado = useComprasDelArticulo(company, productId, fechaVenta);
    const sugerido = useRef(false);

    useEffect(() => {
        if (estado.cargando || !autoSugerir || elegida || !estado.sugerida || sugerido.current) return;
        sugerido.current = true;
        const f = estado.filas.find((x) => claveCompra(x) === estado.sugerida);
        if (f) onElegir(f);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [estado]);

    const sel = claveCompra(elegida);
    return (
        <Caja t={t}>
            {estado.cargando ? <Mensaje t={t}>Buscando las compras de este artículo…</Mensaje>
                : estado.error ? <Mensaje t={t} tono="error">{estado.error}</Mensaje>
                    : estado.filas.length === 0 ? <Mensaje t={t}>No encontré compras ni ingresos de este artículo. Cargá el proveedor a mano.</Mensaje>
                        : estado.filas.map((f) => (
                            <Fila key={claveCompra(f)} t={t} elegida={sel === claveCompra(f)} onClick={() => onElegir(f)}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                                    <span style={{ fontSize: t.font.size.base, fontWeight: t.font.weight.medium, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                        {f.proveedor.nombre || 'Proveedor sin nombre'}
                                    </span>
                                    <span style={{ display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0 }}>
                                        {estado.sugerida === claveCompra(f) && <Badge tone="primary">Sugerida</Badge>}
                                        {f.tipo === 'ingreso_app' && <EstadoIngreso ingreso={f.ingreso} />}
                                        <span style={{ fontSize: t.font.size.sm, color: t.color.textMuted, ...t.numericStyle }}>{fmtFecha(f.fecha)}</span>
                                    </span>
                                </div>
                                <div style={{ fontSize: t.font.size.xs, color: t.color.textMuted, ...t.numericStyle }}>
                                    <span style={{ fontFamily: t.font.mono }}>{f.nombre}</span>
                                    {f.tipo === 'compra_odoo' ? ' · orden de compra' : ' · ingreso de mercadería'}
                                    {f.ingreso && f.tipo === 'compra_odoo' ? ` · ingresó en el #${f.ingreso.id}` : ''}
                                    {f.ingreso && f.ingreso.numero ? ` · ${f.ingreso.numero}` : ''}
                                    {` · ${fmtInt(f.cantidad)} u.`}
                                    {f.precio ? ` · ${fmtAR(f.precio)} c/u` : ''}
                                </div>
                            </Fila>
                        ))}
        </Caja>
    );
}

/**
 * Solo para mirar: en qué boletas entró el artículo (ingresos de mercadería de la app, confirmados o no,
 * y órdenes de compra de Odoo). Cada ingreso abre su pantalla de Ingreso de mercadería.
 */
export function IngresosDelArticulo({ company, productId, fechaVenta = null }) {
    const { tokens: t } = useTheme();
    const estado = useComprasDelArticulo(company, productId, fechaVenta);
    const linkStyle = { color: t.color.primary, fontWeight: t.font.weight.medium, textDecoration: 'none' };

    if (estado.cargando) return <Mensaje t={t}>Buscando en qué boletas entró este artículo…</Mensaje>;
    if (estado.error) return <Mensaje t={t} tono="error">{estado.error}</Mensaje>;
    if (!estado.filas.length) return <Mensaje t={t}>Este artículo no aparece en ningún ingreso de mercadería ni orden de compra.</Mensaje>;

    return (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
            {estado.filas.map((f) => {
                const ing = f.ingreso;
                const esIngreso = f.tipo === 'ingreso_app';
                return (
                    <div key={claveCompra(f)} style={{ display: 'flex', flexDirection: 'column', gap: 3, padding: '10px 0', borderBottom: `1px solid ${t.color.border}` }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                            <span style={{ fontSize: t.font.size.base, fontWeight: t.font.weight.medium, color: t.color.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {f.proveedor.nombre || 'Proveedor sin nombre'}
                            </span>
                            <span style={{ display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0 }}>
                                {estado.sugerida === claveCompra(f) && <Badge tone="primary">Más probable</Badge>}
                                {ing ? <EstadoIngreso ingreso={ing} /> : null}
                                <span style={{ fontSize: t.font.size.sm, color: t.color.textMuted, ...t.numericStyle }}>{fmtFecha(f.fecha)}</span>
                            </span>
                        </div>
                        <div style={{ fontSize: t.font.size.sm, color: t.color.text, ...t.numericStyle }}>
                            {ing ? textoBoleta(ing) : 'Orden de compra de Odoo, sin ingreso cargado en la app'}
                            <span style={{ color: t.color.textMuted }}>
                                {` · ${fmtInt(f.cantidad)} u.`}
                                {f.precio ? ` · ${fmtAR(f.precio)} c/u` : ''}
                            </span>
                        </div>
                        <div style={{ fontSize: t.font.size.xs, color: t.color.textMuted, display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                            {ing && <Link to={`/ingreso/${ing.id}`} style={linkStyle}>Ver ingreso #{ing.id}</Link>}
                            {!esIngreso && <span style={{ fontFamily: t.font.mono }}>{f.nombre} · orden de compra</span>}
                        </div>
                    </div>
                );
            })}
        </div>
    );
}
