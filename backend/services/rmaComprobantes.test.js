// Pruebas del armado de comprobantes por artículo (RMA fase 2): node services/rmaComprobantes.test.js
const assert = require('assert');
const { fechaAr, limpiarFactura, armarVentas, coincideVenta, armarCompras, compraSugerida } = require('./rmaComprobantes');

// Fechas de Odoo (UTC) a día de Argentina
assert.strictEqual(fechaAr('2026-11-26 21:56:03'), '2026-11-26');
assert.strictEqual(fechaAr('2026-11-27 02:10:00'), '2026-11-26', 'a la madrugada UTC todavía es el día anterior en AR');
assert.strictEqual(fechaAr(null), null);
assert.strictEqual(limpiarFactura('0001/2026/02648 (neggo - 000240)'), '0001/2026/02648');
assert.strictEqual(limpiarFactura(false), null);

// Ventas: ticket con dos renglones, venta cobrada en el PdV (no se repite), venta facturada, cliente de roturas
const ventas = armarVentas({
    posLineas: [
        { order_id: [2596, 'neggo - 000240'], qty: 1, price_subtotal_incl: 100 },
        { order_id: [2596, 'neggo - 000240'], qty: 2, price_subtotal_incl: 200 },
        { order_id: [2600, 'neggo - 000250'], qty: 1, price_subtotal_incl: 90, sale_order_origin_id: [3800, 'S03800'] },
        { order_id: [2700, 'neggo - 000300'], qty: 1, price_subtotal_incl: 90 },
    ],
    posOrdenes: [
        { id: 2596, name: 'neggo - 000240', pos_reference: '2618-1-000240', date_order: '2026-11-20 15:00:00', partner_id: [120, 'Enrique Anastasini'], account_move: [8021, '0001/2026/02648 (neggo - 000240)'] },
        { id: 2600, name: 'neggo - 000250', pos_reference: null, date_order: '2026-11-21 15:00:00', partner_id: [7, 'Kiosco Belgrano'], account_move: false },
        { id: 2700, name: 'neggo - 000300', date_order: '2026-11-22 15:00:00', partner_id: [1516, 'RMA'], account_move: false },
    ],
    ventaLineas: [
        { order_id: [3800, 'S03800'], product_uom_qty: 1, price_total: 90 },
        { order_id: [3801, 'S03801'], product_uom_qty: 4, price_total: 400 },
        { order_id: [3802, 'S03802'], product_uom_qty: 1, price_total: 100 },
        { order_id: [3803, 'S03803'], product_uom_qty: 8, price_total: 800 },
    ],
    ventas: [
        { id: 3800, name: 'S03800', date_order: '2026-11-21 14:00:00', partner_id: [7, 'Kiosco Belgrano'], pos_order_count: 0, invoice_ids: [] },
        { id: 3801, name: 'S03801', date_order: '2026-11-10 14:00:00', partner_id: [8, 'Feriante M. Correa'], pos_order_count: 0, invoice_ids: [9001] },
        { id: 3802, name: 'S03802', date_order: '2026-11-11 14:00:00', partner_id: [9, 'Otro'], pos_order_count: 1, invoice_ids: [] },
        { id: 3803, name: 'S03803', date_order: '2026-11-25 14:00:00', partner_id: [748, 'Maria marta derrico'], pos_order_count: 1, invoice_ids: [] },
    ],
    facturas: { 9001: 'FAC B 0004-00018231' },
    ticketsDeVenta: { 3803: { nombre: 'neggo - 000171', factura: '0001/2026/02503 (S03803)' } },
    excluirPartners: [1516],
});
assert.deepStrictEqual(ventas.map((v) => `${v.tipo}-${v.odoo_id}`),
    ['venta-3803', 'pos-2600', 'pos-2596', 'venta-3802', 'venta-3801'], 'ordenadas por fecha, sin repetidas ni roturas');
// nota 292: cobradas en el PdV con «Anticipo» (el ticket no trae el artículo) → quedan como venta, con el ticket
assert.strictEqual(ventas[0].referencia, 'neggo - 000171');
assert.strictEqual(ventas[0].factura, '0001/2026/02503');
assert.strictEqual(ventas[0].cantidad, 8);
assert.ok(coincideVenta(ventas[0], '000171'));
assert.strictEqual(ventas[3].referencia, null);
ventas.splice(3, 1);
ventas.shift();
assert.strictEqual(ventas[1].cantidad, 3);
assert.strictEqual(ventas[1].total, 300);
assert.strictEqual(ventas[1].factura, '0001/2026/02648');
assert.strictEqual(ventas[1].fecha, '2026-11-20');
assert.strictEqual(ventas[2].factura, 'FAC B 0004-00018231');
assert.deepStrictEqual(ventas[0].cliente, { id: 7, nombre: 'Kiosco Belgrano' });
assert.ok(coincideVenta(ventas[1], 'anastas'));
assert.ok(coincideVenta(ventas[1], '000240'));
assert.ok(coincideVenta(ventas[1], '02648'));
assert.ok(!coincideVenta(ventas[1], 'belgrano'));

// Compras: OC con su ingreso, ingreso suelto, proveedor mapeado
const compras = armarCompras({
    ocLineas: [
        { order_id: [34, 'P00034'], product_qty: 10, qty_received: 10, price_unit: 5000 },
        { order_id: [40, 'P00040'], product_qty: 5, qty_received: 0, price_unit: 5200 },
    ],
    ocs: [
        { id: 34, name: 'P00034', date_order: '2026-09-01 12:00:00', date_approve: '2026-09-02 12:00:00', partner_id: [48, 'Impotekno'] },
        { id: 40, name: 'P00040', date_order: '2026-11-25 12:00:00', date_approve: false, partner_id: [55, 'Sin mapear SA'] },
    ],
    ingresos: [
        { id: 12, fecha: new Date('2026-09-05T15:00:00Z'), comprobante_tipo: 'factura', comprobante_numero: 'A-0001', estado: 'confirmado', supplier_id: 4, supplier_name: 'Impotekno', odoo_purchase_order_id: 34, cantidad: 10, precio_unitario: 5000 },
        { id: 48, fecha: new Date('2026-10-20T15:00:00Z'), comprobante_tipo: 'factura', comprobante_numero: null, estado: 'confirmado', supplier_id: 6, supplier_name: 'Babu', odoo_purchase_order_id: null, cantidad: 3, precio_unitario: 4800 },
    ],
    proveedorDePartner: { 48: { supplier_id: 4, nombre: 'Impotekno' } },
});
assert.deepStrictEqual(compras.map((c) => `${c.tipo}-${c.ref_id}`), ['compra_odoo-40', 'ingreso_app-48', 'compra_odoo-34']);
assert.deepStrictEqual(compras[2].proveedor, { supplier_id: 4, nombre: 'Impotekno', odoo_partner_id: 48 });
assert.strictEqual(compras[2].ingreso.comprobante, 'factura A-0001', 'la OC trae el ingreso que la recibió');
assert.strictEqual(compras[2].fecha, '2026-09-02');
assert.deepStrictEqual(compras[0].proveedor, { supplier_id: null, nombre: 'Sin mapear SA', odoo_partner_id: 55 });
assert.strictEqual(compras[1].nombre, 'Ingreso #48');
assert.strictEqual(compras[1].proveedor.nombre, 'Babu');

assert.strictEqual(compraSugerida(compras, '2026-11-01'), 'ingreso_app-48', 'la última antes de la venta');
assert.strictEqual(compraSugerida(compras, '2026-08-01'), null);
assert.strictEqual(compraSugerida(compras, null), 'compra_odoo-40');
assert.strictEqual(compraSugerida([], '2026-11-01'), null);

console.log('✅ rmaComprobantes: todas las pruebas pasaron');
