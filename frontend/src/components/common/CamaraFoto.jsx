import { useState, useEffect, useRef, useCallback } from 'react';
import { useTheme } from '../../theme/ThemeContext';
import Button from './Button';
import * as Icon from './icons';

const SOPORTA_CAMARA = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

// Traduce los errores de getUserMedia a algo que se entienda
function mensajeError(err) {
    if (!window.isSecureContext) return 'El navegador solo deja usar la cámara entrando por http://localhost. Elegí un archivo.';
    switch (err?.name) {
        case 'NotAllowedError': return 'No diste permiso para usar la cámara. Habilitala en el candadito de la barra de direcciones o elegí un archivo.';
        case 'NotFoundError': return 'No encontramos ninguna cámara en esta PC. Elegí un archivo.';
        case 'NotReadableError': return 'La cámara la está usando otro programa. Cerralo y tocá «Reintentar», o elegí un archivo.';
        default: return err?.message || 'No se pudo abrir la cámara. Elegí un archivo.';
    }
}

// Ventana para sacar una foto con la cámara de la PC (o elegir un archivo).
// onFoto(file) recibe un File JPEG listo para subir; la ventana se cierra sola.
export default function CamaraFoto({ open, onClose, onFoto, titulo = 'Sacar foto' }) {
    const { tokens: t } = useTheme();
    const videoRef = useRef(null);
    const streamRef = useRef(null);
    const canvasRef = useRef(null);
    const fileRef = useRef(null);
    const [estado, setEstado] = useState('abriendo'); // abriendo | vivo | sacada | error
    const [error, setError] = useState(null);
    const [preview, setPreview] = useState(null);

    const apagar = useCallback(() => {
        streamRef.current?.getTracks().forEach(tr => tr.stop());
        streamRef.current = null;
    }, []);

    const prender = useCallback(async () => {
        setError(null);
        setPreview(null);
        if (!SOPORTA_CAMARA) {
            setEstado('error');
            setError(mensajeError(null));
            return;
        }
        setEstado('abriendo');
        try {
            apagar();
            const stream = await navigator.mediaDevices.getUserMedia({
                video: { width: { ideal: 1920 }, height: { ideal: 1080 }, facingMode: { ideal: 'environment' } },
                audio: false,
            });
            streamRef.current = stream;
            if (videoRef.current) {
                videoRef.current.srcObject = stream;
                await videoRef.current.play();
            }
            setEstado('vivo');
        } catch (err) {
            apagar();
            setEstado('error');
            setError(mensajeError(err));
        }
    }, [apagar]);

    // Prender al abrir, apagar al cerrar o desmontar
    useEffect(() => {
        if (!open) return undefined;
        prender();
        return apagar;
    }, [open, prender, apagar]);

    // Escape cierra solo esta ventana (en captura, para que no cierre el modal de atrás)
    useEffect(() => {
        if (!open) return undefined;
        const onKey = (e) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            onClose?.();
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [open, onClose]);

    if (!open) return null;

    const sacar = () => {
        const video = videoRef.current;
        if (!video?.videoWidth) return;
        const canvas = canvasRef.current;
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        canvas.getContext('2d').drawImage(video, 0, 0);
        setPreview(canvas.toDataURL('image/jpeg', 0.9));
        setEstado('sacada');
    };

    const otraVez = () => {
        setPreview(null);
        setEstado(streamRef.current ? 'vivo' : 'abriendo');
        if (!streamRef.current) prender();
    };

    const entregar = (file) => {
        apagar();
        onClose?.();
        onFoto?.(file);
    };

    const usarEsta = () => {
        canvasRef.current.toBlob((blob) => {
            if (!blob) return;
            entregar(new File([blob], `foto-${Date.now()}.jpg`, { type: 'image/jpeg' }));
        }, 'image/jpeg', 0.9);
    };

    const elegirArchivo = (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (file) entregar(file);
    };

    const marco = {
        width: '100%', aspectRatio: '4 / 3', borderRadius: t.radius.md, overflow: 'hidden',
        background: t.color.surface2, border: `1px solid ${t.color.border}`,
        display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative',
    };

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-label={titulo}
            onClick={(e) => {
                // No dejar que el clic llegue a la fila o tarjeta donde está la miniatura
                e.stopPropagation();
                if (e.target === e.currentTarget) onClose?.();
            }}
            style={{
                position: 'fixed', inset: 0, zIndex: 300, background: 'rgba(20,20,18,0.55)',
                display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '6vh 16px',
            }}
        >
            <div style={{
                width: '100%', maxWidth: 640, background: t.color.surface, borderRadius: t.radius.lg,
                border: `1px solid ${t.color.border}`, boxShadow: t.shadow.pop, fontFamily: t.font.family,
                display: 'flex', flexDirection: 'column', maxHeight: '88vh', overflow: 'hidden',
            }}>
                <div style={{
                    padding: '14px 18px', borderBottom: `1px solid ${t.color.border}`,
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
                }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: t.font.size.lg, fontWeight: t.font.weight.semibold, color: t.color.text }}>
                        <Icon.Camera size={18} /> {titulo}
                    </div>
                    <button type="button" onClick={onClose} aria-label="Cerrar" style={{
                        width: 30, height: 30, borderRadius: t.radius.sm, border: 'none', background: 'transparent',
                        color: t.color.textMuted, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}>
                        <Icon.X size={16} />
                    </button>
                </div>

                <div style={{ padding: 18, overflowY: 'auto' }}>
                    <div style={marco}>
                        <video
                            ref={videoRef}
                            muted
                            playsInline
                            style={{ width: '100%', height: '100%', objectFit: 'contain', display: estado === 'vivo' ? 'block' : 'none' }}
                        />
                        {estado === 'sacada' && preview && (
                            <img src={preview} alt="Foto sacada" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                        )}
                        {estado === 'abriendo' && (
                            <span style={{ color: t.color.textMuted, fontSize: t.font.size.sm }}>Abriendo la cámara…</span>
                        )}
                        {estado === 'error' && (
                            <span style={{ color: t.color.danger, fontSize: t.font.size.sm, textAlign: 'center', padding: 16, lineHeight: 1.4 }}>{error}</span>
                        )}
                    </div>
                    <canvas ref={canvasRef} style={{ display: 'none' }} />
                    <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={elegirArchivo} style={{ display: 'none' }} />
                </div>

                <div style={{
                    padding: '12px 18px', borderTop: `1px solid ${t.color.border}`, background: t.color.surface2,
                    display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8,
                }}>
                    <Button variant="ghost" onClick={() => fileRef.current?.click()}>Elegir archivo</Button>
                    <div style={{ display: 'flex', gap: 8 }}>
                        {estado === 'error' && SOPORTA_CAMARA && (
                            <Button variant="secondary" onClick={prender}>Reintentar</Button>
                        )}
                        {estado === 'vivo' && (
                            <Button variant="primary" onClick={sacar} leftIcon={<Icon.Camera size={16} />}>Sacar foto</Button>
                        )}
                        {estado === 'sacada' && (
                            <>
                                <Button variant="secondary" onClick={otraVez}>Otra vez</Button>
                                <Button variant="primary" onClick={usarEsta}>Usar esta</Button>
                            </>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
