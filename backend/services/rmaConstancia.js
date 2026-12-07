// Constancia de ingreso por garantía (RMA fase 2): PDF A5 para darle al cliente cuando deja el producto.
// htmlConstancia es puro (se prueba aislado); pdfConstancia lo imprime con el Chrome headless (browserless).

const MOTIVOS = { no_enciende: 'No enciende', falla: 'Anda mal', roto: 'Está roto', incompleto: 'Le falta algo', otro: 'Otro' };
const EMPRESAS = { neggo: 'Neggo Mayorista', preventas: 'Neggo Precompras' };

function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fecha(v) {
    if (!v) return '';
    const s = String(v);
    const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T12:00:00-03:00`) : new Date(v);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Argentina/Buenos_Aires' });
}

function codigo(id) {
    return `#${String(id).padStart(4, '0')}`;
}

/** caso = lo que devuelve rmaService.detalle */
function htmlConstancia(caso) {
    const doc = caso.comprobante_cliente || {};
    const comprobante = doc.tipo === 'sin_comprobante' ? 'Sin comprobante' : [doc.nombre, doc.fecha ? fecha(doc.fecha) : null].filter(Boolean).join(' · ');
    const motivo = [MOTIVOS[caso.motivo] || caso.motivo, caso.motivo_detalle].filter(Boolean).join(': ');
    const fila = (label, valor) => (valor ? `<tr><th>${esc(label)}</th><td>${esc(valor)}</td></tr>` : '');
    return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><title>Constancia ${esc(codigo(caso.id))}</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: 'Inter', -apple-system, 'Helvetica Neue', Arial, sans-serif; color: #1c1c1a; font-size: 10pt; }
  .top { background: #1f3a68; color: #fff; padding: 16px 24px; display: flex; justify-content: space-between; align-items: flex-end; }
  .top h1 { margin: 0; font-size: 13pt; font-weight: 600; }
  .top .emp { font-size: 8pt; opacity: .85; letter-spacing: .04em; text-transform: uppercase; }
  .top .num { font-size: 16pt; font-weight: 700; font-variant-numeric: tabular-nums; }
  .body { padding: 18px 24px 0; }
  table { width: 100%; border-collapse: collapse; }
  th { text-align: left; width: 34%; color: #6b6a64; font-weight: 500; font-size: 8.5pt; padding: 7px 0; vertical-align: top; border-bottom: 1px solid #e8e3d8; }
  td { padding: 7px 0; border-bottom: 1px solid #e8e3d8; font-size: 10pt; }
  .mono { font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 8.5pt; color: #6b6a64; }
  .aviso { margin: 16px 0 0; padding: 10px 12px; background: #f5f3ee; border-radius: 5px; font-size: 9pt; line-height: 1.45; }
  .firmas { display: flex; gap: 32px; margin: 42px 0 0; }
  .firmas div { flex: 1; border-top: 1px solid #9a988f; padding-top: 4px; font-size: 8pt; color: #6b6a64; text-align: center; }
  .pie { text-align: center; font-size: 7.5pt; color: #9a988f; margin-top: 18px; }
</style></head>
<body>
  <div class="top">
    <div><div class="emp">${esc(EMPRESAS[caso.company] || 'Neggo')}</div><h1>Constancia de ingreso por garantía</h1></div>
    <div class="num">${esc(codigo(caso.id))}</div>
  </div>
  <div class="body">
    <table>
      ${fila('Fecha de ingreso', fecha(caso.created_at))}
      ${fila('Cliente', caso.cliente && caso.cliente.nombre)}
      ${fila('Teléfono', caso.cliente && caso.cliente.telefono)}
      <tr><th>Producto</th><td>${caso.cantidad > 1 ? `${esc(caso.cantidad)} × ` : ''}${esc(caso.producto && caso.producto.nombre)}${caso.producto && caso.producto.codigo ? `<div class="mono">${esc(caso.producto.codigo)}</div>` : ''}</td></tr>
      ${fila('N.º de serie', caso.numero_serie)}
      ${fila('Qué le pasa', motivo)}
      ${fila('Comprobante de compra', comprobante)}
    </table>
    <div class="aviso">
      Recibimos el producto para gestionar la garantía con el proveedor. Te vamos a avisar cuando tengamos la respuesta.
      Para retirarlo traé esta constancia. Pasados 30 días desde el aviso, si no lo retirás, queda en depósito a tu disposición.
    </div>
    <div class="firmas"><div>Firma del cliente</div><div>Recibió (Neggo)</div></div>
    <div class="pie">Neggo Mayorista · Pergamino, Buenos Aires</div>
  </div>
</body></html>`;
}

async function pdfConstancia(caso) {
    const puppeteer = require('puppeteer-core');
    const ws = process.env.CHROME_WS_ENDPOINT;
    if (!ws) throw new Error('CHROME_WS_ENDPOINT no configurado');
    const browser = await puppeteer.connect({ browserWSEndpoint: ws });
    try {
        const page = await browser.newPage();
        await page.setContent(htmlConstancia(caso), { waitUntil: 'load' });
        const pdf = await page.pdf({ format: 'A5', printBackground: true, margin: { top: '0mm', right: '0mm', bottom: '10mm', left: '0mm' } });
        await page.close();
        return pdf;
    } finally {
        await browser.disconnect().catch(() => {});
    }
}

module.exports = { htmlConstancia, pdfConstancia };
