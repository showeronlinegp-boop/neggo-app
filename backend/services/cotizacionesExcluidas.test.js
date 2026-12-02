// Cotizaciones fuera de Pedidos por proveedor (nota 291). Sin base ni Odoo.
// node backend/services/cotizacionesExcluidas.test.js

const assert = require('assert');
const Module = require('module');

// La parte pura no usa la base: se evita conectar al pool.
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
    if (request.endsWith('config/database')) return { query: async () => ({ rows: [] }) };
    return origLoad.apply(this, arguments);
};
const { marcarCotizaciones, sinExcluidas, marcarExcluida } = require('./cotizacionesExcluidasService');
Module._load = origLoad;

const quotations = [{ id: 10, name: 'S03366' }, { id: 11, name: 'S03367' }, { id: '12', name: 'S03368' }];
const excluidas = new Set([10, 12]);

assert.deepStrictEqual(sinExcluidas(quotations, excluidas).map(q => q.name), ['S03367']);
assert.deepStrictEqual(sinExcluidas(quotations, new Set()).length, 3);
assert.deepStrictEqual(sinExcluidas(null, excluidas), []);
assert.deepStrictEqual(marcarCotizaciones(quotations, excluidas).map(q => q.excluida), [true, false, true]);
// No cambia el array original
assert.strictEqual(quotations[0].excluida, undefined);

(async () => {
    await assert.rejects(() => marcarExcluida('abc', true), /inválida/);
    await assert.rejects(() => marcarExcluida(0, true), /inválida/);
    console.log('✅ cotizacionesExcluidas: todo OK');
})().catch((err) => { console.error('❌', err); process.exit(1); });
