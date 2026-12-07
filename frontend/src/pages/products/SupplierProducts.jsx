import { useState, useEffect, useRef } from 'react';
import api from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { useScrapingContext } from '../../context/ScrapingContext';
import { useTheme } from '../../theme/ThemeContext';
import { fmtAR } from '../../theme/tokens';
import DataTable from '../../components/common/DataTable';
import Modal from '../../components/common/Modal';
import Card from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Input from '../../components/common/Input';
import Select from '../../components/common/Select';
import Toggle from '../../components/common/Toggle';
import FotoAmpliada from '../../components/common/FotoAmpliada';
import * as Icon from '../../components/common/icons';
import VincularOdooDetalle from './VincularOdooDetalle';
import { FotoBoton } from './VincularTablaMaestra';
import EncargarReposicion from './EncargarReposicion';

const fmt = v => v != null && v !== '' ? fmtAR(v) : '—';

export default function SupplierProducts() {
    const { tokens: t } = useTheme();
    const { showToast } = useToast();
    const { activeRuns } = useScrapingContext();

    const [data, setData] = useState([]);
    const [loading, setLoading] = useState(true);
    const [suppliers, setSuppliers] = useState([]);
    const [supplierId, setSupplierId] = useState('');
    const [search, setSearch] = useState('');
    const [onlyAvailable, setOnlyAvailable] = useState(false);
    const [company, setCompany] = useState('neggo');
    const [page, setPage] = useState(1);
    const [total, setTotal] = useState(0);
    const [detail, setDetail] = useState(null);
    // Foto abierta en grande: { imageUrl, nombre, detalle } (nota 258)
    const [foto, setFoto] = useState(null);
    const abrirFoto = p => setFoto({ imageUrl: p.image_url, nombre: p.name, detalle: [p.sku, p.supplier_name].filter(Boolean).join(' · ') });
    const [history, setHistory] = useState([]);
    // Filtro por vínculo con el catálogo (nota 253): '' | 'vinculado' | 'sin'
    const [vinculo, setVinculo] = useState('');
    // Sube al vincular desde el detalle: el bloque Encargar vuelve a leer a qué producto va
    const [versionVinculo, setVersionVinculo] = useState(0);
    const autoRefreshRef = useRef(null);

    const activeSupplierIds = Object.keys(activeRuns).map(Number);
    const selectedId = supplierId ? parseInt(supplierId, 10) : null;
    const isScrapingActive = selectedId ? !!activeRuns[selectedId] : activeSupplierIds.length > 0;
    const scrapingSupplier = !selectedId && activeSupplierIds.length === 1 ? String(activeSupplierIds[0]) : null;
    const effectiveSupplierId = supplierId || scrapingSupplier || '';

    // Con counts: cantidad de productos por proveedor para el desplegable (nota 138)
    // Sin las ofertas copiadas de Odoo (source neggo): ya están en el catálogo (nota 260)
    useEffect(() => { api.get('/suppliers', { counts: true, sinOdoo: true }).then(r => r.success && setSuppliers(r.data || [])); }, []);
    useEffect(() => { setPage(1); }, [effectiveSupplierId, search, onlyAvailable, vinculo]);
    useEffect(() => { fetchData(); }, [effectiveSupplierId, search, onlyAvailable, vinculo, page]);

    useEffect(() => {
        if (autoRefreshRef.current) { clearInterval(autoRefreshRef.current); autoRefreshRef.current = null; }
        if (isScrapingActive) autoRefreshRef.current = setInterval(fetchData, 3000);
        return () => { if (autoRefreshRef.current) clearInterval(autoRefreshRef.current); };
    }, [activeRuns, effectiveSupplierId]);

    async function fetchData() {
        setLoading(true);
        const res = await api.get('/products/supplier', {
            supplierId: effectiveSupplierId || undefined,
            search: search || undefined,
            available: onlyAvailable || undefined,
            vinculo: vinculo || undefined,
            source: 'sin_neggo',
            sort: isScrapingActive ? 'new' : 'name',
            limit: 20,
            offset: (page - 1) * 20,
        });
        if (res.success) { setData(res.data || []); setTotal(res.pagination?.total || res.data?.length || 0); }
        else showToast(res.error || 'Error al cargar productos', 'error');
        setLoading(false);
    }

    async function openDetail(row) {
        setDetail(row);
        setHistory([]);
        const hRes = await api.get(`/products/supplier/${row.id}/price-history`);
        if (hRes.success) setHistory(hRes.data || []);
    }

    // Cantidad por proveedor: con "solo disponibles" cuenta los que tienen stock
    const cantidad = s => (onlyAvailable ? s.available_count : s.product_count) || 0;
    const fmtCant = n => Number(n).toLocaleString('es-AR');
    const totalProductos = suppliers.reduce((acc, s) => acc + cantidad(s), 0);
    const supplierOptions = [
        { value: '', label: `Todos los proveedores (${fmtCant(totalProductos)})` },
        ...suppliers.filter(s => s.product_count > 0 || String(s.id) === supplierId).map(s => ({ value: String(s.id), label: `${s.name} (${fmtCant(cantidad(s))})` })),
    ];

    const cols = [
        {
            key: 'name',
            label: 'Producto',
            render: (v, row) => (
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <FotoBoton tokens={t} imageUrl={row.image_url} nombre={v} size={36} onAbrir={() => abrirFoto(row)} />
                    <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: t.font.weight.medium, color: t.color.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 280, fontFamily: t.font.family }}>
                            {v || '—'}
                        </div>
                        <div style={{ fontSize: t.font.size.xs, color: t.color.textFaint, marginTop: 2, fontFamily: t.font.mono }}>
                            {row.sku || ''}
                        </div>
                    </div>
                </div>
            ),
        },
        { key: 'supplier_name', label: 'Proveedor' },
        {
            key: 'raw_price',
            label: 'Precio prov.',
            render: v => (
                <span style={{ textAlign: 'right', display: 'block', color: t.color.textMuted, ...t.numericStyle }}>
                    {fmt(v)}
                </span>
            ),
        },
        {
            key: 'costo',
            label: 'Costo',
            render: v => (
                <span style={{ textAlign: 'right', display: 'block', color: t.color.textMuted, ...t.numericStyle }}>
                    {fmt(v)}
                </span>
            ),
        },
        {
            key: company === 'neggo' ? 'precio_neggo' : 'precio_preventas',
            label: company === 'neggo' ? 'Venta Neggo' : 'Venta Preventas',
            render: v => (
                <span style={{
                    textAlign: 'right', display: 'block',
                    fontWeight: t.font.weight.semibold,
                    color: company === 'neggo' ? t.color.primary : t.color.accent,
                    ...t.numericStyle,
                }}>
                    {fmt(v)}
                </span>
            ),
        },
        {
            key: 'available',
            label: 'Stock',
            render: v => v
                ? <Badge tone="success" dot>stock</Badge>
                : <Badge tone="danger" dot>sin stock</Badge>,
        },
        {
            // Vínculo con el catálogo y si ya está en Reposición (nota 253)
            key: 'vinculo',
            label: 'Vínculo',
            render: (v, row) => (
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
                    {v === 'vinculado' ? <Badge tone="success" dot>vinculado</Badge>
                        : v === 'sugerido' ? <Badge tone="warn" dot>sugerido</Badge>
                        : <Badge tone="muted" dot>sin vincular</Badge>}
                    {row.en_reposicion && (
                        <Badge tone="accent" style={t.numericStyle}>
                            {row.en_reposicion.estado === 'encargado' ? 'encargado' : 'a encargar'}
                            {row.en_reposicion.qty != null ? ` × ${Number(row.en_reposicion.qty).toLocaleString('es-AR')}` : ''}
                        </Badge>
                    )}
                </div>
            ),
        },
    ];

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: t.space[5] }}>

            {/* Filtros */}
            <Card padding={false} style={{ padding: t.space[5] }}>
                <div style={{ display: 'flex', gap: t.space[3], flexWrap: 'wrap', alignItems: 'center' }}>
                    <Input
                        value={search}
                        onChange={e => setSearch(e.target.value)}
                        placeholder="Buscar por nombre o SKU…"
                        leftIcon={<Icon.Search size={15} />}
                        style={{ flex: '1 1 260px', minWidth: 180 }}
                    />
                    <Select
                        value={effectiveSupplierId}
                        onChange={v => setSupplierId(v)}
                        options={supplierOptions}
                        placeholder="Todos los proveedores"
                        style={{ width: 200 }}
                    />
                    <Select
                        value={vinculo}
                        onChange={v => setVinculo(v)}
                        options={[
                            { value: '', label: 'Vinculados y sin vincular' },
                            { value: 'vinculado', label: 'Solo vinculados' },
                            { value: 'sin', label: 'Sin vincular' },
                            // Reposición (nota 256)
                            { value: 'en_reposicion', label: 'En Reposición' },
                            { value: 'vinculado_fuera', label: 'Vinculados fuera de Reposición' },
                        ]}
                        style={{ width: 240 }}
                    />

                    {/* Selector empresa */}
                    <div style={{
                        display: 'flex',
                        background: t.color.surface2,
                        borderRadius: t.radius.sm,
                        padding: 3,
                        border: `1px solid ${t.color.border}`,
                        flexShrink: 0,
                    }}>
                        {['neggo', 'preventas'].map(c => (
                            <button
                                key={c}
                                type="button"
                                onClick={() => setCompany(c)}
                                style={{
                                    padding: '0 14px',
                                    height: 32,
                                    borderRadius: t.radius.sm - 1,
                                    fontSize: t.font.size.sm,
                                    fontWeight: t.font.weight.medium,
                                    fontFamily: t.font.family,
                                    background: company === c ? t.color.surface : 'transparent',
                                    color: company === c ? t.color.text : t.color.textMuted,
                                    boxShadow: company === c ? '0 1px 2px rgba(0,0,0,0.06)' : 'none',
                                    textTransform: 'capitalize',
                                    cursor: 'pointer',
                                }}
                            >
                                {c}
                            </button>
                        ))}
                    </div>

                    <label style={{
                        display: 'flex', alignItems: 'center', gap: 8,
                        fontSize: t.font.size.sm, color: t.color.textMuted,
                        fontFamily: t.font.family, cursor: 'pointer',
                        flexShrink: 0,
                    }}>
                        <Toggle checked={onlyAvailable} onChange={setOnlyAvailable} size="sm" />
                        Solo con stock
                    </label>
                </div>
            </Card>

            {/* Cabecera de resultados */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 4px' }}>
                <div style={{ fontSize: t.font.size.sm, color: t.color.textMuted, fontFamily: t.font.family }}>
                    <span style={{ color: t.color.text, fontWeight: t.font.weight.semibold, ...t.numericStyle }}>
                        {total.toLocaleString('es-AR')}
                    </span>
                    {' '}productos · precio:{' '}
                    <span style={{ color: t.color.text, fontWeight: t.font.weight.medium, textTransform: 'capitalize' }}>
                        {company}
                    </span>
                    {isScrapingActive && (
                        <Badge tone="primary" style={{ marginLeft: 10 }}>⏳ Actualizando…</Badge>
                    )}
                </div>
                <Button size="sm" variant="ghost" onClick={fetchData} leftIcon={<Icon.Refresh size={13} />}>
                    Actualizar
                </Button>
            </div>

            {/* Tabla */}
            <DataTable
                columns={cols}
                data={data}
                loading={loading}
                onRowClick={openDetail}
                pagination={{ page, pageSize: 20, total }}
                onPageChange={setPage}
            />

            {/* Modal detalle */}
            <Modal
                isOpen={!!detail}
                onClose={() => setDetail(null)}
                title={detail?.name || 'Detalle del producto'}
                subtitle={detail ? `${detail.supplier_name} · ${detail.sku}` : ''}
                size="lg"
            >
                {detail && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: t.space[8] }}>

                        {/* Header */}
                        <div style={{ display: 'flex', gap: t.space[6], alignItems: 'center' }}>
                            <FotoBoton tokens={t} imageUrl={detail.image_url} nombre={detail.name} size={64} onAbrir={() => abrirFoto(detail)} />
                            <div style={{ flex: 1 }}>
                                <div style={{ fontSize: t.font.size.sm, color: t.color.textMuted, fontFamily: t.font.family }}>
                                    {detail.source_category || 'Sin categoría'}
                                </div>
                                <div style={{ fontSize: t.font.size.base, fontWeight: t.font.weight.medium, marginBottom: t.space[2], fontFamily: t.font.family, color: t.color.text }}>
                                    {detail.supplier_name}
                                </div>
                                <Badge tone={detail.available ? 'success' : 'danger'} dot>
                                    {detail.available ? 'En stock' : 'Sin stock'}
                                </Badge>
                            </div>
                        </div>

                        {/* Cálculo de precios */}
                        <div>
                            <div style={{ fontSize: t.font.size.sm, fontWeight: t.font.weight.semibold, marginBottom: t.space[3], color: t.color.text, fontFamily: t.font.family }}>
                                Cálculo de precio
                            </div>
                            <div style={{
                                background: t.color.surface2,
                                borderRadius: t.radius.sm,
                                border: `1px solid ${t.color.border}`,
                                padding: t.space[5],
                            }}>
                                <PriceRow label="Precio proveedor" value={fmt(detail.raw_price)} tokens={t} />
                                {detail.offer_price && <PriceRow label="Precio oferta" value={fmt(detail.offer_price)} tokens={t} muted />}
                                <PriceRow label="Costo final" value={fmt(detail.costo)} tokens={t} />
                                <div style={{ borderTop: `1px solid ${t.color.border}`, margin: `${t.space[2]}px 0` }} />
                                <PriceRow label="Precio venta Neggo" value={fmt(detail.precio_neggo)} tokens={t} bold />
                                <div style={{ borderTop: `1px solid ${t.color.border}`, margin: `${t.space[2]}px 0` }} />
                                <PriceRow label="Precio venta Preventas" value={fmt(detail.precio_preventas)} tokens={t} bold />
                            </div>
                        </div>

                        {/* Historial de precios */}
                        {history.length > 0 && (
                            <div>
                                <div style={{ fontSize: t.font.size.sm, fontWeight: t.font.weight.semibold, marginBottom: t.space[3], color: t.color.text, fontFamily: t.font.family }}>
                                    Historial de precios
                                </div>
                                <div style={{ border: `1px solid ${t.color.border}`, borderRadius: t.radius.sm, overflow: 'hidden' }}>
                                    <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                                        <thead>
                                            <tr style={{ background: t.color.surface2 }}>
                                                {['Fecha', 'Precio', 'Oferta'].map(h => (
                                                    <th key={h} style={{ padding: '8px 12px', textAlign: 'left', fontSize: t.font.size.xs, color: t.color.textMuted, fontWeight: t.font.weight.semibold, textTransform: 'uppercase', letterSpacing: '0.04em', fontFamily: t.font.family }}>
                                                        {h}
                                                    </th>
                                                ))}
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {history.slice(0, 10).map((h, i) => (
                                                <tr key={h.id} style={{ borderTop: `1px solid ${t.color.border}` }}>
                                                    <td style={{ padding: '8px 12px', fontSize: t.font.size.sm, fontFamily: t.font.mono, color: t.color.textMuted }}>
                                                        {new Date(h.scraped_at).toLocaleDateString('es-AR')}
                                                    </td>
                                                    <td style={{ padding: '8px 12px', fontSize: t.font.size.sm, ...t.numericStyle, color: t.color.text }}>
                                                        {fmt(h.price)}
                                                    </td>
                                                    <td style={{ padding: '8px 12px', fontSize: t.font.size.sm, ...t.numericStyle, color: t.color.textMuted }}>
                                                        {h.offer_price ? fmt(h.offer_price) : '—'}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        )}

                        {/* Vinculados a Odoo, con buscador para vincular desde acá (nota 212) */}
                        <VincularOdooDetalle key={detail.id} product={detail} companyInicial={company}
                            onVinculado={() => { setVersionVinculo(n => n + 1); fetchData(); }} />

                        {/* Encargar al proveedor → Reposición › Pendientes (nota 253) */}
                        <EncargarReposicion key={`enc-${detail.id}`} product={detail} version={versionVinculo} onCambio={fetchData} />
                    </div>
                )}
            </Modal>

            {/* Encima del Modal: Escape y clic afuera cierran solo la foto */}
            <FotoAmpliada imageUrl={foto?.imageUrl} nombre={foto?.nombre} detalle={foto?.detalle} onClose={() => setFoto(null)} />
        </div>
    );
}

function PriceRow({ label, value, tokens: t, muted, bold }) {
    return (
        <div style={{ display: 'flex', justifyContent: 'space-between', padding: `4px 0`, fontSize: t.font.size.sm, fontFamily: t.font.family }}>
            <span style={{ color: muted ? t.color.textMuted : t.color.text }}>{label}</span>
            <span style={{ fontWeight: bold ? t.font.weight.semibold : t.font.weight.medium, color: muted ? t.color.textMuted : t.color.text, ...t.numericStyle }}>
                {value}
            </span>
        </div>
    );
}
