// Pruebas de la corrección masiva de precios (nota 271): node services/preciosMasivos.test.js
const assert = require('assert');
const { parsePct, redondear, validar, calcular } = require('./preciosMasivos');

assert.strictEqual(parsePct(''), null);
assert.strictEqual(parsePct(' 8,5 '), 8.5);
assert.strictEqual(parsePct('-5%'), -5);
assert.strictEqual(parsePct('+10'), 10);
assert.ok(Number.isNaN(parsePct('diez')));

assert.strictEqual(redondear(1234.567, 0), 1234.57);
assert.strictEqual(redondear(1234.5, 10), 1230);
assert.strictEqual(redondear(1235, 10), 1240);
assert.strictEqual(redondear(1260, 100), 1300);
assert.strictEqual(redondear(20, 100), 100, 'un precio positivo no queda en 0');

const base = { company: 'neggo', odoo_ids: [3, '3', 7] };
assert.strictEqual(validar({ ...base, company: 'otra', costo_pct: 5 }).error, 'Elegí la empresa: Neggo o Preventas');
assert.strictEqual(validar({ company: 'neggo', odoo_ids: [], costo_pct: 5 }).error, 'Tildá al menos un producto');
assert.ok(validar({ ...base, odoo_ids: [1, -2], costo_pct: 5 }).error);
assert.ok(validar({ ...base }).error, 'sin cambios no se aplica');
assert.ok(validar({ ...base, costo_pct: '0', precio_pct: '' }).error, '0% no es un cambio');
assert.ok(validar({ ...base, costo_pct: 'mucho' }).error);
assert.ok(validar({ ...base, precio_pct: -95 }).error);
assert.ok(validar({ ...base, precio_pct: 5, redondeo: 25 }).error);
assert.ok(validar({ ...base, odoo_ids: Array.from({ length: 3001 }, (_, i) => i + 1), costo_pct: 5 }).error);
assert.deepStrictEqual(validar({ ...base, costo_pct: '8' }).value,
    { company: 'neggo', odoo_ids: [3, 7], costo_pct: 8, precio_pct: null, redondeo: 0 });
assert.deepStrictEqual(validar({ ...base, redondeo: '100' }).value,
    { company: 'neggo', odoo_ids: [3, 7], costo_pct: null, precio_pct: 0, redondeo: 100 }, 'redondear solo');

const fila = { odoo_id: '9', name: 'Termo', internal_ref: 'T1', standard_price: '1000', list_price: '1500' };
let r = calcular(fila, { costo_pct: 10, precio_pct: null, redondeo: 0 });
assert.strictEqual(r.costo_nuevo, 1100);
assert.strictEqual(r.precio_nuevo, null, 'el precio no se toca');
assert.strictEqual(r.cambia, true);
assert.strictEqual(r.bajo_costo, false);

r = calcular(fila, { costo_pct: null, precio_pct: 8, redondeo: 100 });
assert.strictEqual(r.precio_nuevo, 1600, '1620 redondeado a 100');
assert.strictEqual(r.costo_nuevo, null);

r = calcular(fila, { costo_pct: 60, precio_pct: null, redondeo: 0 });
assert.strictEqual(r.bajo_costo, true, 'costo 1600 > precio 1500');

r = calcular({ ...fila, list_price: '1500' }, { costo_pct: null, precio_pct: 0, redondeo: 100 });
assert.strictEqual(r.cambia, false, 'ya estaba redondeado');

r = calcular({ ...fila, standard_price: '0', list_price: null }, { costo_pct: 10, precio_pct: 10, redondeo: 0 });
assert.strictEqual(r.cambia, false, 'sin costo ni precio no hay de dónde calcular');

console.log('✅ preciosMasivos: todas las pruebas pasaron');
