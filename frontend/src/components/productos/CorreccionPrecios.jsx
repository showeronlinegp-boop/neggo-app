// Corrección masiva de precios y costos en Odoo (nota 271), para Productos Odoo.
// CorreccionPrecios: % de costo y/o precio de venta + redondeo → cartel de confirmación → avance.
// HistorialPrecios: las últimas tandas de la empresa, con Deshacer en la última.
import { useState, useEffect, useRef } from 'react';
import api from '../../api/client';
import { useTheme } from '../../theme/ThemeContext';
import { fmtAR } from '../../theme/tokens';
import Modal from '../common/Modal';
import Button from '../common/Button';
import Input from '../common/Input';
import Select from '../common/Select';
import Badge from '../common/Badge';
import ConfirmDialog from '../common/ConfirmDialog';

const REDONDEOS = [
    { value: '0', label: 'Sin redondear' },
    { value: '10', label: 'A $10' },
    { value: '50', label: 'A $50' },
    { value: '100', label: 'A $100' },
];

const EMPRESA = { neggo: 'Neggo', preventas: 'Preventas' };

const fmtPct = (v) => {
    if (v === null || v === undefined) return null;
    const n = Number(v);
    return `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('es-AR')}%`;
};

// "Costo +8% · Precio −5% · redondeo $100"
export function describirLote(l) {
    const partes = [];
    if (l.costo_pct != null) partes.push(`Costo ${fmtPct(l.costo_pct)}`);
    if (l.precio_pct != null && Number(l.precio_pct) !== 0) partes.push(`Precio ${fmtPct(l.precio_pct)}`);
    if (Number(l.redondeo) > 0) partes.push(`precio redondeado a $${l.redondeo}`);
    return partes.join(' · ');
}

const fmtFecha = (iso) => iso
    ? new Date(iso).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
    : '—';

// Consulta una tanda cada 1,5 s mientras se está escribiendo en Odoo
function useSeguirLote(loteId, onFin) {
    const [lote, setLote] = useState(null);
    const finRef = useRef(onFin);
    finRef.current = onFin;
    useEffect(() => {
        if (!loteId) { setLote(null); return undefined; }
        let vivo = true;
        let timer = null;
        const leer = async () => {
            const res = await api.get(`/precios-masivos/${loteId}`);
            if (!vivo) return;
            if (res.success) {
                setLote(res.data);
                if (['en_curso', 'deshaciendo'].includes(res.data.estado)) timer = setTimeout(leer, 1500);
                else finRef.current?.(res.data);
            } else timer = setTimeout(leer, 3000);
        };
        leer();
        return () => { vivo = false; clearTimeout(timer); };
    }, [loteId]);
    return lote;
}

function Avance({ lote, t }) {
    const deshaciendo = lote.estado === 'deshaciendo' || lote.estado === 'deshecho';
    const hechos = deshaciendo ? lote.deshechos + lote.errores_deshacer : lote.ok + lote.errores;
    const total = deshaciendo ? lote.ok + lote.deshechos + lote.errores_deshacer : lote.total;
    const errores = deshaciendo ? lote.errores_deshacer : lote.errores;
    const pct = total ? Math.round((hechos / total) * 100) : 100;
    const terminado = lote.estado === 'aplicado' || lote.estado === 'deshecho';
    const conError = (lote.items || []).filter(i => i.estado === 'error' || i.estado === 'error_deshacer');
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: t.space[3], fontFamily: t.font.family }}>
            <div style={{ fontSize: t.font.size.sm, color: t.color.text, ...t.numericStyle }}>
                {terminado
                    ? (deshaciendo ? 'Listo: se volvieron a poner los valores de antes en Odoo.' : 'Listo: los cambios ya están en Odoo.')
                    : (deshaciendo ? 'Volviendo a los valores de antes en Odoo…' : 'Escribiendo en Odoo…')}
                {' '}<span style={{ color: t.color.textMuted }}>{hechos.toLocaleString('es-AR')} de {total.toLocaleString('es-AR')}</span>
            </div>
            <div style={{ height: 8, background: t.color.surface2, borderRadius: t.radius.sm, overflow: 'hidden' }}>
                <div style={{ width: `${pct}%`, height: '100%', background: errores ? t.color.warn : t.color.primary, transition: 'width .3s' }} />
            </div>
            {errores > 0 && (
                <div style={{ background: t.color.dangerSoft, color: t.color.danger, padding: '10px 12px', borderRadius: t.radius.sm, fontSize: t.font.size.sm }}>
                    {errores.toLocaleString('es-AR')} {errores === 1 ? 'producto no se pudo' : 'productos no se pudieron'} escribir en Odoo:
                    <ul style={{ margin: `${t.space[2]}px 0 0`, paddingLeft: 18 }}>
                        {conError.slice(0, 8).map(i => (
                            <li key={i.odoo_id}>{i.nombre} — {i.error}</li>
                        ))}
                    </ul>
                </div>
            )}
        </div>
    );
}

export default function CorreccionPrecios({ isOpen, onClose, company, odooIds, onTerminado }) {
    const { tokens: t } = useTheme();
    const [costoPct, setCostoPct] = useState('');
    const [precioPct, setPrecioPct] = useState('');
    const [redondeo, setRedondeo] = useState('0');
    const [error, setError] = useState(null);
    const [calculando, setCalculando] = useState(false);
    const [previa, setPrevia] = useState(null);
    const [loteId, setLoteId] = useState(null);

    useEffect(() => {
        if (isOpen) { setError(null); setPrevia(null); setLoteId(null); }
    }, [isOpen]);

    const lote = useSeguirLote(loteId, (l) => onTerminado?.(l));
    const cuerpo = () => ({ company, odoo_ids: odooIds, costo_pct: costoPct, precio_pct: precioPct, redondeo: Number(redondeo) });

    const revisar = async () => {
        setError(null); setCalculando(true);
        const res = await api.post('/precios-masivos/previa', cuerpo());
        setCalculando(false);
        if (!res.success) { setError(res.error || 'No se pudo calcular la corrección'); return; }
        if (!res.data.cambian) { setError('Con esos valores ningún producto cambia (sin costo o precio cargado, o ya estaban así).'); return; }
        setPrevia(res.data);
    };

    const aplicar = async () => {
        setPrevia(null); setError(null); setCalculando(true);
        const res = await api.post('/precios-masivos', cuerpo());
        setCalculando(false);
        if (!res.success) { setError(res.error || 'No se pudo arrancar la corrección'); return; }
        setLoteId(res.data.id);
    };

    const escribiendo = lote && lote.estado === 'en_curso';
    const cerrar = () => { if (!escribiendo) onClose(); };

    const mensaje = previa && (() => {
        const lineas = [`Vas a cambiar ${previa.cambian.toLocaleString('es-AR')} ${previa.cambian === 1 ? 'producto' : 'productos'} en Odoo ${EMPRESA[company]}: ${describirLote({ costo_pct: costoPct === '' ? null : costoPct.replace(',', '.'), precio_pct: precioPct === '' ? null : precioPct.replace(',', '.'), redondeo })}.`];
        if (previa.sin_cambio) lineas.push(`${previa.sin_cambio.toLocaleString('es-AR')} de los tildados quedan igual (sin costo o precio cargado, o ya estaban así).`);
        if (previa.encontrados < previa.tildados) lineas.push(`${(previa.tildados - previa.encontrados).toLocaleString('es-AR')} no están en la copia local de Odoo y se saltean.`);
        if (previa.bajo_costo) lineas.push(`⚠️ ${previa.bajo_costo.toLocaleString('es-AR')} ${previa.bajo_costo === 1 ? 'queda' : 'quedan'} con el precio de venta por debajo del costo.`);
        const ej = previa.ejemplos[0];
        if (ej) {
            const c = ej.costo_nuevo != null ? ` costo ${fmtAR(ej.costo_antes)} → ${fmtAR(ej.costo_nuevo)}` : '';
            const p = ej.precio_nuevo != null ? ` precio ${fmtAR(ej.precio_antes)} → ${fmtAR(ej.precio_nuevo)}` : '';
            lineas.push(`Ejemplo: «${ej.nombre}»${c}${c && p ? ',' : ''}${p}.`);
        }
        lineas.push('Queda en el historial y la podés deshacer.');
        return lineas.join('\n');
    })();

    const campo = { display: 'flex', flexDirection: 'column', gap: t.space[1], flex: '1 1 140px', fontFamily: t.font.family };
    const rotulo = { fontSize: t.font.size.xs, color: t.color.textMuted, fontWeight: t.font.weight.medium };

    return (
        <>
            <Modal
                isOpen={isOpen}
                onClose={cerrar}
                title="Corregir precios y costos"
                subtitle={`${odooIds.length.toLocaleString('es-AR')} ${odooIds.length === 1 ? 'producto tildado' : 'productos tildados'} · Odoo ${EMPRESA[company]}`}
                size="md"
                footer={lote ? (
                    <Button variant="primary" disabled={escribiendo} onClick={onClose}>{escribiendo ? 'Escribiendo…' : 'Cerrar'}</Button>
                ) : (
                    <>
                        <Button variant="ghost" onClick={onClose}>Cancelar</Button>
                        <Button variant="primary" disabled={calculando} onClick={revisar}>{calculando ? 'Calculando…' : 'Aplicar en Odoo'}</Button>
                    </>
                )}
            >
                {lote ? <Avance lote={lote} t={t} /> : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: t.space[4], fontFamily: t.font.family }}>
                        <div style={{ fontSize: t.font.size.sm, color: t.color.textMuted, lineHeight: 1.5 }}>
                            Poné cuánto sube (8) o baja (−5) cada valor, en %. Lo que dejes vacío no se toca.
                            El redondeo es solo para el precio de venta; el costo queda con centavos.
                        </div>
                        <div style={{ display: 'flex', gap: t.space[3], flexWrap: 'wrap' }}>
                            <label style={campo}>
                                <span style={rotulo}>Costo (%)</span>
                                <Input value={costoPct} onChange={e => setCostoPct(e.target.value)} placeholder="Ej. 8 o -5" inputMode="decimal" />
                            </label>
                            <label style={campo}>
                                <span style={rotulo}>Precio de venta (%)</span>
                                <Input value={precioPct} onChange={e => setPrecioPct(e.target.value)} placeholder="Ej. 10" inputMode="decimal" />
                            </label>
                            <div style={campo}>
                                <span style={rotulo}>Redondear precio de venta</span>
                                <Select value={redondeo} onChange={setRedondeo} options={REDONDEOS} />
                            </div>
                        </div>
                        {error && (
                            <div style={{ background: t.color.dangerSoft, color: t.color.danger, padding: '10px 12px', borderRadius: t.radius.sm, fontSize: t.font.size.sm }}>
                                {error}
                            </div>
                        )}
                    </div>
                )}
            </Modal>
            <ConfirmDialog
                isOpen={!!previa}
                onClose={() => setPrevia(null)}
                onConfirm={aplicar}
                danger={!!previa?.bajo_costo}
                title="Aplicar en Odoo"
                confirmLabel="Sí, aplicar"
                message={<span style={{ whiteSpace: 'pre-line' }}>{mensaje}</span>}
            />
        </>
    );
}

const ESTADO = {
    en_curso: { tone: 'primary', label: 'Escribiendo' },
    aplicado: { tone: 'success', label: 'Aplicada' },
    deshaciendo: { tone: 'warn', label: 'Deshaciendo' },
    deshecho: { tone: 'muted', label: 'Deshecha' },
};

export function HistorialPrecios({ isOpen, onClose, company, onCambio }) {
    const { tokens: t } = useTheme();
    const [lotes, setLotes] = useState([]);
    const [cargando, setCargando] = useState(false);
    const [error, setError] = useState(null);
    const [confirmar, setConfirmar] = useState(null);
    const [deshaciendoId, setDeshaciendoId] = useState(null);

    const cargar = async () => {
        setCargando(true); setError(null);
        const res = await api.get('/precios-masivos', { company });
        setCargando(false);
        if (res.success) setLotes(res.data || []);
        else setError(res.error || 'No se pudo leer el historial');
    };

    useEffect(() => {
        if (isOpen) { setDeshaciendoId(null); cargar(); }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, company]);

    const lote = useSeguirLote(deshaciendoId, () => { cargar(); onCambio?.(); });

    const deshacer = async () => {
        const l = confirmar;
        setConfirmar(null); setError(null);
        const res = await api.post(`/precios-masivos/${l.id}/deshacer`);
        if (!res.success) { setError(res.error || 'No se pudo deshacer'); return; }
        setDeshaciendoId(l.id);
    };

    const td = { padding: '8px 10px', fontSize: t.font.size.sm, borderBottom: `1px solid ${t.color.border}`, verticalAlign: 'middle', fontFamily: t.font.family, color: t.color.text };

    return (
        <>
            <Modal isOpen={isOpen} onClose={onClose} title="Correcciones de precios" subtitle={`Odoo ${EMPRESA[company]}`} size="lg"
                footer={<Button variant="ghost" onClick={onClose}>Cerrar</Button>}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: t.space[3], fontFamily: t.font.family }}>
                    {lote && <Avance lote={lote} t={t} />}
                    {error && (
                        <div style={{ background: t.color.dangerSoft, color: t.color.danger, padding: '10px 12px', borderRadius: t.radius.sm, fontSize: t.font.size.sm }}>{error}</div>
                    )}
                    {cargando && !lotes.length ? (
                        <div style={{ padding: 30, textAlign: 'center', color: t.color.textMuted }}>Cargando…</div>
                    ) : !lotes.length ? (
                        <div style={{ padding: 30, textAlign: 'center', color: t.color.textMuted }}>Todavía no hiciste correcciones masivas en {EMPRESA[company]}.</div>
                    ) : (
                        <div style={{ overflowX: 'auto' }}>
                            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                                <tbody>
                                    {lotes.map(l => (
                                        <tr key={l.id}>
                                            <td style={{ ...td, color: t.color.textMuted, whiteSpace: 'nowrap', ...t.numericStyle }}>{fmtFecha(l.created_at)}</td>
                                            <td style={td}>
                                                <div style={{ fontWeight: t.font.weight.medium }}>{describirLote(l)}</div>
                                                <div style={{ fontSize: t.font.size.xs, color: t.color.textMuted, ...t.numericStyle }}>
                                                    {Number(l.total).toLocaleString('es-AR')} productos{l.creado_por ? ` · ${l.creado_por}` : ''}
                                                    {l.errores ? ` · ${l.errores} con error` : ''}
                                                </div>
                                            </td>
                                            <td style={{ ...td, textAlign: 'center' }}>
                                                <Badge tone={ESTADO[l.estado]?.tone || 'muted'} dot>{ESTADO[l.estado]?.label || l.estado}</Badge>
                                            </td>
                                            <td style={{ ...td, textAlign: 'right' }}>
                                                {l.se_puede_deshacer && (
                                                    <Button size="sm" variant="secondary" disabled={!!deshaciendoId && lote?.estado === 'deshaciendo'}
                                                        onClick={() => setConfirmar(l)}>
                                                        Deshacer
                                                    </Button>
                                                )}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                            <div style={{ fontSize: t.font.size.xs, color: t.color.textFaint, marginTop: t.space[2] }}>
                                Solo se puede deshacer la última corrección: si hay una más nueva, deshacé esa primero.
                            </div>
                        </div>
                    )}
                </div>
            </Modal>
            <ConfirmDialog
                isOpen={!!confirmar}
                onClose={() => setConfirmar(null)}
                onConfirm={deshacer}
                danger
                title="Deshacer en Odoo"
                confirmLabel="Sí, deshacer"
                message={confirmar
                    ? `Se vuelven a escribir en Odoo el costo y el precio que tenían antes los ${Number(confirmar.ok).toLocaleString('es-AR')} productos de «${describirLote(confirmar)}». Si alguien los cambió a mano después, se pisa.`
                    : ''}
            />
        </>
    );
}
