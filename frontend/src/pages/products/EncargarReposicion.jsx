import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../theme/ThemeContext';
import { fmtInt } from '../../theme/tokens';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Input from '../../components/common/Input';
import * as Icon from '../../components/common/icons';

/**
 * «Encargar» desde el detalle de Productos (nota 253): suma el producto de proveedor a
 * Reposición › Pendientes con una cantidad. Vinculado a Neggo entra como ese producto
 * (con el proveedor de Odoo); si no, entra como nuevo con el proveedor de la fila.
 * `version` cambia cuando se vincula desde el detalle, para volver a leer el estado.
 */
export default function EncargarReposicion({ product, version = 0, onCambio }) {
    const { tokens: t } = useTheme();
    const { showToast } = useToast();
    const { user } = useAuth();
    const puede = user?.role === 'admin' || user?.role === 'operador';

    const [estado, setEstado] = useState(null);
    const [cantidad, setCantidad] = useState('');
    const [guardando, setGuardando] = useState(false);
    const [error, setError] = useState(null);

    useEffect(() => {
        if (!puede) return;
        let vivo = true;
        api.get('/reposicion/encargo', { supplier_product_id: product.id }).then(res => {
            if (!vivo) return;
            if (res.success) {
                setEstado(res.data);
                setCantidad(res.data.item?.qty_decidida ? String(res.data.item.qty_decidida) : '');
                setError(null);
            } else setError(res.error || 'No se pudo leer Reposición');
        });
        return () => { vivo = false; };
    }, [product.id, version, puede]);

    if (!puede) return null;

    const item = estado?.item;
    const encargado = item?.estado === 'encargado';
    const qty = Number(cantidad);
    const valida = Number.isInteger(qty) && qty > 0;
    const sinCambio = item && Number(item.qty_decidida) === qty;

    async function encargar(e) {
        e.preventDefault();
        if (!valida || guardando) return;
        setGuardando(true);
        const res = await api.post('/reposicion/encargar', { supplier_product_id: product.id, cantidad: qty });
        setGuardando(false);
        if (!res.success) { showToast(res.error || 'No se pudo encargar', 'error'); return; }
        const { accion, item: nuevo } = res.data;
        showToast(accion === 'actualizado'
            ? `Cantidad cambiada a ${fmtInt(qty)} en Reposición`
            : `Sumado a Reposición › Pendientes (${nuevo.vendor_name})`, 'success');
        setEstado(prev => ({ ...prev, item: { id: nuevo.id, estado: nuevo.estado, qty_decidida: nuevo.qty_decidida } }));
        onCambio?.();
    }

    const titulo = { fontSize: t.font.size.sm, fontWeight: t.font.weight.semibold, marginBottom: t.space[3], color: t.color.text, fontFamily: t.font.family };
    const texto = { fontSize: t.font.size.sm, color: t.color.textMuted, fontFamily: t.font.family };

    return (
        <div>
            <div style={titulo}>Encargar al proveedor</div>
            {error ? (
                <div style={{ ...texto, color: t.color.danger }}>{error}</div>
            ) : !estado ? (
                <div style={texto}>Cargando…</div>
            ) : (
                <div style={{
                    background: t.color.surface2, borderRadius: t.radius.sm, border: `1px solid ${t.color.border}`,
                    padding: t.space[5], display: 'flex', flexDirection: 'column', gap: t.space[3],
                }}>
                    <div style={{ ...texto, display: 'flex', alignItems: 'center', gap: t.space[2], flexWrap: 'wrap' }}>
                        {estado.es_nuevo ? (
                            <>
                                <Badge tone="accent">Nuevo</Badge>
                                <span>No está en el catálogo de Neggo: entra a Reposición con los datos de <b style={{ color: t.color.text }}>{estado.proveedor}</b>. Cuando lo vincules a Neggo pasa solo al producto de Odoo.</span>
                            </>
                        ) : (
                            <>
                                <Badge tone="primary">Neggo</Badge>
                                <span>Entra como <b style={{ color: t.color.text }}>{estado.odoo_name}</b>, con el proveedor que tiene en Odoo.</span>
                            </>
                        )}
                    </div>

                    {item && (
                        <div style={{ ...texto, display: 'flex', alignItems: 'center', gap: t.space[2], flexWrap: 'wrap' }}>
                            <Badge tone={encargado ? 'accent' : 'warn'} dot>{encargado ? 'Encargado' : 'Pendiente'}</Badge>
                            <span style={t.numericStyle}>
                                {item.qty_decidida != null ? `${fmtInt(item.qty_decidida)} u.` : 'sin cantidad'}
                            </span>
                            <Link to="/reposicion" style={{ color: t.color.primary, fontSize: t.font.size.sm }}>Ver en Reposición</Link>
                        </div>
                    )}

                    {estado.es_liquidar ? (
                        <div style={texto}>Es de Liquidar: no se repone.</div>
                    ) : encargado ? (
                        <div style={texto}>Ya se lo pediste al proveedor. Si no llega, volvelo a pendientes desde Reposición.</div>
                    ) : (
                        <form onSubmit={encargar} style={{ display: 'flex', alignItems: 'center', gap: t.space[3], flexWrap: 'wrap' }}>
                            <Input
                                inputMode="numeric"
                                placeholder="Cantidad"
                                aria-label="Cantidad a encargar"
                                value={cantidad}
                                onChange={e => setCantidad(e.target.value.replace(/\D/g, ''))}
                                style={{ width: 120, ...t.numericStyle }}
                            />
                            <Button size="sm" type="submit" leftIcon={<Icon.ShoppingCart size={13} />}
                                disabled={!valida || guardando || sinCambio}>
                                {guardando ? 'Guardando…' : item ? 'Cambiar cantidad' : 'Sumar a Reposición'}
                            </Button>
                        </form>
                    )}
                </div>
            )}
        </div>
    );
}
