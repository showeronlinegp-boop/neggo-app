// Alertas por cambio de descuento (nota 263). Sin base de datos.
// node backend/services/alertasDescuento.test.js

const assert = require('assert');
const { armarAlertasDescuento } = require('./alertasDescuentoService');

const proveedor = { default_discount: 0, markup_neggo: 40, markup_preventas: 30 };
const base = { source: 'web', odoo_name: 'X', list_price: 2000, discount_override: null, markup_neggo_override: null, ya_pendiente: false };

// Lista 1000, sin descuento → costo 1015. Odoo tenía 915 (descuento 10 %) → +10,9 %
const sube = { ...base, supplier_product_id: 1, raw_price: '1000', odoo_product_id: 11, standard_price: '915' };
// Odoo ya en 1000 → +1,5 %, no llega al umbral
const igual = { ...base, supplier_product_id: 2, raw_price: '1000', odoo_product_id: 12, standard_price: '1000' };
// Copia de Odoo: no lleva descuento
const neggo = { ...sube, supplier_product_id: 3, source: 'neggo' };
// Descuento propio de la categoría: el del proveedor no lo toca
const override = { ...sube, supplier_product_id: 4, discount_override: '15' };
// Ya tiene una alerta pendiente
const pendiente = { ...sube, supplier_product_id: 5, ya_pendiente: true };
// Sin costo en Odoo: no hay contra qué comparar
const sinCosto = { ...sube, supplier_product_id: 6, standard_price: null };
// La misma oferta vinculada a dos productos de Odoo → una alerta con los dos
const doble = { ...sube, supplier_product_id: 7, odoo_product_id: 17 };
const doble2 = { ...doble, odoo_product_id: 18 };

const r = armarAlertasDescuento([sube, igual, neggo, override, pendiente, sinCosto, doble, doble2], proveedor);
assert.deepStrictEqual(r.map(a => a.supplier_product_id), [1, 7]);
assert.strictEqual(r[0].pct_change, 10.93);
assert.strictEqual(r[0].raw_price, 1000);
assert.strictEqual(r[0].linked[0].current_cost, '915');
assert.deepStrictEqual(r[1].linked.map(l => l.odoo_id), [17, 18]);

// Bajar el costo también avisa (subieron el descuento a 20 %)
const baja = armarAlertasDescuento([igual], { ...proveedor, default_discount: 20 });
assert.strictEqual(baja.length, 1);
assert.ok(baja[0].pct_change < -5);

// Neggo: la venta es el costo × markup, como en Odoo (lista 1000, desc 10 %, markup 40 %)
const { calculatePrices } = require('./rulesEngine');
const conDesc = calculatePrices({ raw_price: 1000, source: 'web' }, { default_discount: 10, markup_neggo: 40 }, {}, 'neggo');
assert.strictEqual(conDesc.cost, 915);
assert.strictEqual(conDesc.sale_price, 1281);
// Preventas sigue sobre la lista
const prev = calculatePrices({ raw_price: 1000, source: 'web' }, { default_discount: 10, markup_preventas: 25 }, {}, 'preventas');
assert.strictEqual(prev.sale_price, 1269);

console.log('✅ alertasDescuento: ok');
