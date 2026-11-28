import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../api/client';
import { useTheme } from '../../theme/ThemeContext';
import { fmtInt } from '../../theme/tokens';
import useIsMobile from '../../hooks/useIsMobile';
import Card from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Input from '../../components/common/Input';
import ProductThumb from '../../components/common/ProductThumb';
import * as Icon from '../../components/common/icons';
import RmaNuevo from './RmaNuevo';
import { ESTADO_RMA, FILTROS_RMA, EMPRESAS_RMA, codigoCaso, fmtDias, labelDe } from './rmaUi';

// Bandeja de garantías (RMA): pantalla de entrada del módulo. Un renglón por producto que trajo
// un cliente; se abre el caso para hacer el paso que sigue. Plan en docs/plan-rma.md.

const DIAS_ALERTA_PROVEEDOR = 15;

function Fila({ t, c, isMobile, onAbrir }) {
    const [hover, setHover] = useState(false);
    const est = ESTADO_RMA[c.estado] || { label: c.estado, tone: 'muted' };
    const demorado = c.estado === 'en_proveedor' && c.dias_en_estado >= DIAS_ALERTA_PROVEEDOR;
    const faltaDoc = c.estado === 'ingresado' && !c.comprobante_cliente.tipo;
    return (
        <button type="button" onClick={onAbrir} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
            style={{
                display: 'grid', alignItems: 'center', gap: isMobile ? 8 : 16, width: '100%', textAlign: 'left',
                gridTemplateColumns: isMobile ? '1fr auto' : 'minmax(0, 2.2fr) minmax(0, 1.4fr) 190px 90px',
                padding: isMobile ? '12px' : '12px 20px', border: 'none', borderBottom: `1px solid ${t.color.border}`,
                background: hover ? t.color.surface2 : 'transparent', cursor: 'pointer', fontFamily: t.font.family, color: t.color.text,
            }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                <ProductThumb imageUrl={c.producto.image_url} size={isMobile ? 44 : 40} />
                <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: t.font.size.base, fontWeight: t.font.weight.medium, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {c.cantidad > 1 && <span style={t.numericStyle}>{c.cantidad} × </span>}{c.producto.nombre}
                    </div>
                    <div style={{ fontFamily: t.font.mono, fontSize: t.font.size.xs, color: t.color.textMuted }}>
                        {[codigoCaso(c.id), c.producto.codigo].filter(Boolean).join(' · ')}
                    </div>
                    {isMobile && <div style={{ fontSize: t.font.size.sm, color: t.color.textMuted, marginTop: 2 }}>{c.cliente.nombre}</div>}
                </div>
            </div>
            {!isMobile && (
                <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: t.font.size.base, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.cliente.nombre}</div>
                    <div style={{ fontSize: t.font.size.xs, color: t.color.textMuted }}>
                        {[c.company === 'preventas' ? 'Precompras' : 'Neggo', c.proveedor.nombre ? `Prov.: ${c.proveedor.nombre}` : null].filter(Boolean).join(' · ')}
                    </div>
                </div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: isMobile ? 'flex-end' : 'flex-start', gap: 4 }}>
                <Badge tone={est.tone}>{est.label}</Badge>
                {faltaDoc && <span style={{ fontSize: t.font.size.xs, color: t.color.warn }}>Falta el comprobante</span>}
                {c.puede_no_retirado && <span style={{ fontSize: t.font.size.xs, color: t.color.accent }}>Hace más de 30 días</span>}
                {isMobile && <span style={{ fontSize: t.font.size.xs, color: demorado ? t.color.warn : t.color.textMuted, ...t.numericStyle }}>{fmtDias(c.dias_en_estado)}</span>}
            </div>
            {!isMobile && (
                <div style={{ fontSize: t.font.size.sm, color: demorado ? t.color.warn : t.color.textMuted, fontWeight: demorado ? t.font.weight.semibold : t.font.weight.regular, textAlign: 'right', ...t.numericStyle }}>
                    {c.estado === 'entregado' ? '' : fmtDias(c.dias_en_estado)}
                </div>
            )}
        </button>
    );
}

export default function RmaBandeja() {
    const { tokens: t } = useTheme();
    const isMobile = useIsMobile();
    const navigate = useNavigate();
    const [grupo, setGrupo] = useState('abiertos');
    const [company, setCompany] = useState('');
    const [q, setQ] = useState('');
    const [qFiltro, setQFiltro] = useState('');
    const [casos, setCasos] = useState(null);
    const [conteo, setConteo] = useState(null);
    const [error, setError] = useState(null);
    const [nuevo, setNuevo] = useState(false);

    useEffect(() => {
        const timer = setTimeout(() => setQFiltro(q.trim()), 300);
        return () => clearTimeout(timer);
    }, [q]);

    const cargar = useCallback(async () => {
        setError(null);
        const [lista, cuenta] = await Promise.all([
            api.get('/rma', { grupo, company, q: qFiltro }),
            api.get('/rma/conteo', { company, q: qFiltro }),
        ]);
        if (lista.success) setCasos(lista.data || []);
        else { setCasos([]); setError(lista.error || 'No se pudieron leer las garantías'); }
        if (cuenta.success) setConteo(cuenta.data);
    }, [grupo, company, qFiltro]);
    useEffect(() => { setCasos(null); cargar(); }, [cargar]);

    const titulo = labelDe(FILTROS_RMA, grupo);

    return (
        <div style={{ padding: isMobile ? 12 : `${t.layout.cardPadY}px ${t.layout.cardPadX}px`, maxWidth: 1200, margin: '0 auto', fontFamily: t.font.family }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 20 }}>
                <div>
                    <h1 style={{ margin: 0, fontSize: isMobile ? 22 : t.font.size['2xl'], fontWeight: t.font.weight.semibold, color: t.color.text, letterSpacing: '-0.02em' }}>
                        Garantías (RMA)
                    </h1>
                    <div style={{ fontSize: t.font.size.sm, color: t.color.textMuted, marginTop: 4 }}>
                        Un caso por producto que trae un cliente: se le reclama al proveedor y después se le responde al cliente.
                    </div>
                </div>
                <Button variant="primary" leftIcon={<Icon.Plus size={18} />} onClick={() => setNuevo(true)} style={{ height: 44, fontSize: t.font.size.lg, padding: '0 20px' }}>
                    Nuevo caso
                </Button>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: t.space[2], marginBottom: t.space[6] }}>
                {FILTROS_RMA.map((f) => {
                    const n = conteo ? conteo[f.value] : null;
                    return (
                        <Button key={f.value} variant={grupo === f.value ? 'primary' : 'secondary'} onClick={() => setGrupo(f.value)}
                            style={{ borderRadius: t.radius.full, height: 38 }}>
                            {f.label}
                            {n !== null && n !== undefined && f.value !== 'entregado' && (
                                <span style={{ ...t.numericStyle, opacity: 0.8 }}>{fmtInt(n)}</span>
                            )}
                        </Button>
                    );
                })}
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: t.space[2], marginBottom: t.space[6], alignItems: 'center' }}>
                <Input leftIcon={<Icon.Search size={16} />} placeholder="Buscar por cliente, producto, código, serie o n.º de caso"
                    aria-label="Buscar caso" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 1, minWidth: 240, maxWidth: 520 }} />
                <div style={{ display: 'flex', gap: t.space[1] }}>
                    {[{ value: '', label: 'Las dos empresas' }, ...EMPRESAS_RMA].map((e) => (
                        <Button key={e.value || 'todas'} size="sm" variant={company === e.value ? 'primary' : 'ghost'} onClick={() => setCompany(e.value)}>
                            {e.label}
                        </Button>
                    ))}
                </div>
            </div>

            <Card padding={false}>
                {!isMobile && (
                    <div style={{
                        display: 'grid', gridTemplateColumns: 'minmax(0, 2.2fr) minmax(0, 1.4fr) 190px 90px', gap: 16, padding: '10px 20px',
                        borderBottom: `1px solid ${t.color.border}`, fontSize: t.font.size.xs, fontWeight: t.font.weight.semibold,
                        color: t.color.textMuted, textTransform: 'uppercase', letterSpacing: '0.04em',
                    }}>
                        <span>Producto</span>
                        <span>Cliente</span>
                        <span>Estado</span>
                        <span style={{ textAlign: 'right' }}>{grupo === 'entregado' ? '' : 'Hace'}</span>
                    </div>
                )}
                {casos === null ? (
                    <div style={{ padding: 40, textAlign: 'center', color: t.color.textMuted }}>Cargando…</div>
                ) : error ? (
                    <div style={{ padding: 40, textAlign: 'center', color: t.color.danger }}>{error}</div>
                ) : casos.length === 0 ? (
                    <div style={{ padding: isMobile ? 28 : 48, textAlign: 'center', color: t.color.textMuted, lineHeight: 1.5 }}>
                        {qFiltro
                            ? 'No hay casos que coincidan con la búsqueda.'
                            : grupo === 'abiertos'
                                ? 'No hay garantías abiertas. Cuando un cliente traiga un producto, tocá «Nuevo caso».'
                                : `No hay casos en «${titulo}».`}
                    </div>
                ) : (
                    casos.map((c) => <Fila key={c.id} t={t} c={c} isMobile={isMobile} onAbrir={() => navigate(`/rma/${c.id}`)} />)
                )}
            </Card>
            {casos && casos.length >= 300 && (
                <div style={{ fontSize: t.font.size.sm, color: t.color.textMuted, marginTop: 8 }}>Se muestran los primeros 300: usá el buscador para encontrar el resto.</div>
            )}

            <RmaNuevo open={nuevo} onClose={() => setNuevo(false)} onCreado={(c) => { setNuevo(false); navigate(`/rma/${c.id}`); }} />
        </div>
    );
}
