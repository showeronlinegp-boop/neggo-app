// ¿Vendemos fraccionado? (nota 283). Sin DB ni Odoo.
// node backend/services/packAlerta.test.js
// Casos de las alertas pendientes del 2026-11-30.

const assert = require('assert');
const { evaluarPack, motivoDudoso } = require('./packAlerta');

// Mali, descuento 8,25 %: neto = lista × 0,9175
const neto = (lista) => lista * 0.9175;

// x50 BOLIGRAFO BIC OPACO ROJO ($27.000) ↔ "Bic Opaca Roja" a $573,30 en Odoo: caja de 50 ya decidida
let p = evaluarPack({ packCantidad: 50, packOrigen: 'ambos', nombreOferta: 'x50 BOLIGRAFO BIC OPACO ROJO', netoOferta: neto(27000), costoOdoo: 573.30 });
assert.deepStrictEqual([p.cantidad, p.estado], [50, 'fraccionado']);

// LAPICES BIC EVOLUTION COLORIN x12 ($2.500) ↔ "Lapiz Bic Evolution Colorin x12" a $2.487: misma caja
p = evaluarPack({ packCantidad: 1, packOrigen: 'costo', nombreOferta: 'LAPICES DE COLORES BIC EVOLUTION COLORIN x12 LARGOS', netoOferta: neto(2500), costoOdoo: 2487.40 });
assert.deepStrictEqual([p.cantidad, p.estado], [1, 'mismo']);

// Pack sin decidir en la oferta: se decide al vuelo con nombre + costo
p = evaluarPack({ packCantidad: 1, packOrigen: null, nombreOferta: 'x36 RESALTADOR FINO FILGO SURTIDO', netoOferta: neto(9720), costoOdoo: 253.14 });
assert.deepStrictEqual([p.cantidad, p.estado], [36, 'fraccionado']);

// x100 FOLIO ↔ "Folio Comun N°3 x12": ni 1 ni 100 → dudoso, no se aprueba
p = evaluarPack({ packCantidad: 1, packOrigen: 'dudoso', nombreOferta: 'x100 FOLIO ESCOLAR COMUN', netoOferta: neto(4400), costoOdoo: 327.69 });
assert.strictEqual(p.estado, 'dudoso');
assert.strictEqual(p.cantidad, 1);
assert.match(motivoDudoso(p, 'Folio Comun N°3 x12'), /dice x100.*Revisá el vínculo/);

// Sin "xN" en el nombre y el costo da 1 → se vende igual
p = evaluarPack({ packCantidad: 1, packOrigen: null, nombreOferta: 'Set de cuchillas', netoOferta: 10000, costoOdoo: 9800 });
assert.deepStrictEqual([p.cantidad, p.estado], [1, 'mismo']);

// Sin "xN" pero la oferta vale 10 veces el costo de Odoo → dudoso
p = evaluarPack({ packCantidad: 1, packOrigen: null, nombreOferta: 'Microfibra Filgo azul', netoOferta: 4000, costoOdoo: 400 });
assert.strictEqual(p.estado, 'dudoso');

// Sin costo en Odoo ni pack en el nombre: se vende igual
p = evaluarPack({ packCantidad: 1, packOrigen: null, nombreOferta: 'Goma', netoOferta: 500, costoOdoo: null });
assert.deepStrictEqual([p.cantidad, p.estado], [1, 'mismo']);

// Pack manual manda aunque el costo diga otra cosa
p = evaluarPack({ packCantidad: 12, packOrigen: 'manual', nombreOferta: 'Caja corrector', netoOferta: 3000, costoOdoo: 3000 });
assert.deepStrictEqual([p.cantidad, p.estado], [12, 'fraccionado']);

console.log('✅ packAlerta: todos los casos pasan');
