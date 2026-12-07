// Pruebas del HTML de la constancia de garantía: node services/rmaConstancia.test.js
const assert = require('assert');
const { htmlConstancia } = require('./rmaConstancia');

const caso = {
    id: 7, company: 'neggo', created_at: '2026-11-26T15:00:00Z', cantidad: 1, numero_serie: 'SN-1',
    cliente: { nombre: 'Kiosco <Belgrano>', telefono: '2477 123456' },
    producto: { nombre: 'Parlante BT', codigo: 'IT-X811' },
    motivo: 'otro', motivo_detalle: 'Hace ruido',
    comprobante_cliente: { tipo: 'pos', nombre: 'neggo - 000240', fecha: '2026-11-20' },
};
const html = htmlConstancia(caso);
assert.ok(html.includes('#0007'));
assert.ok(html.includes('Kiosco &lt;Belgrano&gt;'), 'escapa el HTML');
assert.ok(!html.includes('<Belgrano>'));
assert.ok(html.includes('Otro: Hace ruido'));
assert.ok(html.includes('neggo - 000240 · 20/11/2026'));
assert.ok(html.includes('26/11/2026'));
assert.ok(html.includes('Neggo Mayorista'));
assert.ok(htmlConstancia({ ...caso, company: 'preventas', comprobante_cliente: { tipo: 'sin_comprobante' }, numero_serie: null }).includes('Sin comprobante'));
assert.ok(!htmlConstancia({ ...caso, numero_serie: null }).includes('N.º de serie'), 'sin serie no se muestra el renglón');

console.log('✅ rmaConstancia: todas las pruebas pasaron');
