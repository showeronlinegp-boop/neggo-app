// Nota 274: cruce de lo asignado a Precompra en ingresos con las líneas de Armado.
// Sin base ni Odoo. node backend/services/precompraArmado.test.js

const assert = require('assert');
const { normalizarAsignaciones, asignacionesDesdeTarjeta, asignacionesDeRenglon, cruzarLineas } = require('./precompraArmadoService');

// normalizarAsignaciones: une repetidos, descarta basura y respeta el tope
{
    const r = normalizarAsignaciones([
        { quotation_id: 3366, quotation_name: 'S03366', client: 'Nuria', preventas_product_id: 70686, qty: 2 },
        { quotation_id: '3366', preventas_product_id: 70686, qty: 1 },
        { quotation_id: 4549, preventas_product_id: 70686, qty: 3 },
        { quotation_id: 0, qty: 5 },
        { quotation_id: 4558, qty: 0 },
        null,
    ]);
    assert.deepStrictEqual(r.map(a => [a.quotation_id, a.qty]), [[3366, 3], [4549, 3]]);
    assert.strictEqual(r[0].client, 'Nuria');

    const conTope = normalizarAsignaciones([
        { quotation_id: 1, qty: 4 }, { quotation_id: 2, qty: 4 },
    ], 5);
    assert.deepStrictEqual(conTope.map(a => [a.quotation_id, a.qty]), [[1, 4], [2, 1]]);
    assert.deepStrictEqual(normalizarAsignaciones('x'), []);
}

// asignacionesDeRenglon: los tildes mandan; sin tildes, los vínculos con cotización
{
    const tildes = asignacionesDeRenglon(
        { preventa_asignaciones: [{ quotation_id: 1, qty: 3 }, { quotation_id: 2, qty: 3 }] },
        [{ quotation_id: 9, qty: 6 }],
        4
    );
    assert.deepStrictEqual(tildes.map(a => [a.quotation_id, a.qty]), [[1, 3], [2, 1]]);

    const links = asignacionesDeRenglon(
        { preventa_asignaciones: [] },
        [{ quotation_id: 9, qty: 2 }, { quotation_id: null, qty: 5 }],
        10
    );
    assert.deepStrictEqual(links.map(a => [a.quotation_id, a.qty]), [[9, 2]]);
}

// cruzarLineas: completa, parcial, sin confirmar y producto repetido en dos líneas
{
    const items = [
        { id: 1, odoo_product_id: 100, qty_pedida: 2 },
        { id: 2, odoo_product_id: 200, qty_pedida: 5 },
        { id: 3, odoo_product_id: 300, qty_pedida: 1 },
        { id: 4, odoo_product_id: 100, qty_pedida: 3 },
    ];
    const { porItem, resumen } = cruzarLineas(items, [
        { product_id: 100, qty: 4, ingreso_id: 10, comprobante: 'A-1', estado: 'confirmado' },
        { product_id: 200, qty: 2, ingreso_id: 11, comprobante: null, estado: 'pending' },
    ]);
    assert.deepStrictEqual(porItem.get(1), { qty: 2, qty_confirmada: 2, completa: true, ingresos: [{ ingreso_id: 10, comprobante: 'A-1', estado: 'confirmado' }] });
    assert.strictEqual(porItem.get(4).qty, 2);
    assert.strictEqual(porItem.get(4).completa, false);
    assert.strictEqual(porItem.get(2).qty_confirmada, 0);
    assert.strictEqual(porItem.has(3), false);
    assert.deepStrictEqual(resumen, { n_lineas: 4, completas: 1, parciales: 2, sin_confirmar: 1, qty: 6, qty_pedida: 11 });
}

// cruzarLineas: sin asignaciones
{
    const { porItem, resumen } = cruzarLineas([{ id: 1, odoo_product_id: 1, qty_pedida: 1 }], []);
    assert.strictEqual(porItem.size, 0);
    assert.strictEqual(resumen.completas + resumen.parciales, 0);
}

// asignacionesDesdeTarjeta (nota 276): reparte el total como la tarjeta, juntando el mismo cliente
{
    const cots = [
        { quotation_id: 3366, quotation_name: 'S03366', client: 'Nuria', state: 'sent', line_id: 1, product_id: 45199, quantity: 1 },
        { quotation_id: 4000, quotation_name: 'S04000', client: 'Ana', state: 'sent', line_id: 2, product_id: 45199, quantity: 2 },
        { quotation_id: 4100, quotation_name: 'S04100', client: 'Nuria', state: 'sent', line_id: 3, product_id: 45199, quantity: 2 },
        { quotation_id: 4200, quotation_name: 'S04200', client: 'Leo', state: 'sent', line_id: 4, product_id: 45199, quantity: 5 },
    ];
    // Nuria (3366 + 4100) va primero como una sola fila, después Ana
    const r = asignacionesDesdeTarjeta(cots, 4);
    assert.deepStrictEqual(r.map(a => [a.quotation_id, a.qty]), [[3366, 1], [4100, 2], [4000, 1]]);
    assert.deepStrictEqual(asignacionesDesdeTarjeta(cots, 0), []);
    assert.strictEqual(asignacionesDesdeTarjeta(cots, 99).reduce((s, a) => s + a.qty, 0), 10);
}

console.log('✅ precompraArmado: todos los tests pasan');
