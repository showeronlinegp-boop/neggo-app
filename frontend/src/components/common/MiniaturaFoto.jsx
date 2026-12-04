import { useState } from 'react';
import { useTheme } from '../../theme/ThemeContext';
import ProductThumb from './ProductThumb';
import * as Icon from './icons';
import CamaraFoto from './CamaraFoto';

// Miniatura que abre la foto en grande; sin foto, si se puede, es el botón para cargarla
// (con la cámara de la PC o eligiendo un archivo)
export default function MiniaturaFoto({ p, size, onVerFoto, onSubirFoto, subiendoFoto }) {
    const { tokens: t } = useTheme();
    const [camara, setCamara] = useState(false);
    const subiendo = subiendoFoto === p.odoo_id;
    const ventanaCamara = onSubirFoto && (
        <CamaraFoto
            open={camara}
            onClose={() => setCamara(false)}
            onFoto={file => onSubirFoto(p, file)}
            titulo={p.image_url ? 'Cambiar la foto' : 'Cargar la foto'}
        />
    );
    if (!p.image_url && onSubirFoto) {
        return (
            <>
            <button
                type="button"
                onClick={() => setCamara(true)}
                disabled={subiendo}
                aria-label={`Cargar foto de ${p.name}`}
                title="Cargar foto en Odoo"
                style={{
                    width: size, height: size, flexShrink: 0, boxSizing: 'border-box',
                    display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2,
                    borderRadius: t.radius.sm, border: `1px dashed ${t.color.borderStrong}`,
                    background: t.color.surface2, color: t.color.primary,
                    cursor: subiendo ? 'default' : 'pointer', opacity: subiendo ? 0.6 : 1, padding: 0,
                    fontFamily: t.font.family, fontSize: 9, fontWeight: t.font.weight.semibold,
                }}
            >
                {subiendo ? '…' : (
                    <>
                        <Icon.Camera size={Math.round(size * 0.38)} />
                        {size >= 48 && <span>Foto</span>}
                    </>
                )}
            </button>
            {ventanaCamara}
            </>
        );
    }
    if (!p.image_url) return <ProductThumb imageUrl={p.image_url} size={size} />;
    return (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, flexShrink: 0 }}>
            <button
                type="button"
                onClick={() => onVerFoto(p)}
                aria-label={`Ver foto de ${p.name}`}
                title="Ver foto en grande"
                style={{
                    padding: 0, border: 'none', background: 'none', cursor: 'zoom-in',
                    borderRadius: t.radius.sm, flexShrink: 0, lineHeight: 0,
                }}
            >
                <ProductThumb imageUrl={p.image_url} size={size} />
            </button>
            {onSubirFoto && (
                <button
                    type="button"
                    onClick={() => setCamara(true)}
                    disabled={subiendo}
                    aria-label={`Cambiar foto de ${p.name}`}
                    title="Cambiar la foto en Odoo"
                    style={{
                        fontFamily: t.font.family, fontSize: 9, fontWeight: t.font.weight.semibold,
                        color: t.color.primary, cursor: subiendo ? 'default' : 'pointer',
                        opacity: subiendo ? 0.6 : 1, padding: 0, border: 'none', background: 'none',
                    }}
                >
                    {subiendo ? '…' : 'Cambiar'}
                </button>
            )}
            {ventanaCamara}
        </div>
    );
}
