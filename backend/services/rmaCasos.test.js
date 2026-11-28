// Pruebas de las reglas de garantías (RMA): node services/rmaCasos.test.js
const assert = require('assert');
const { fecha, validarAlta, validarEdicion, validarAccion, accionPrincipal } = require('./rmaCasos');

const AHORA = new Date('2026-11-26T15:00:00Z');
const base = { company: 'neggo', cliente_nombre: ' Kiosco  Belgrano ', odoo_product_id: '73482', motivo: 'no_enciende' };

// Fechas
assert.strictEqual(fecha('2026-11-20'), '2026-11-20');
assert.strictEqual(fecha(''), null);
assert.ok(Number.isNaN(fecha('2026-02-30')));
assert.ok(Number.isNaN(fecha('20/11/2026')));

// Alta
const alta = validarAlta(base).value;
assert.strictEqual(alta.cliente_nombre, 'Kiosco Belgrano');
assert.strictEqual(alta.odoo_product_id, 73482);
assert.strictEqual(alta.cantidad, 1);
assert.strictEqual(alta.odoo_partner_id, null);
assert.ok(!('cliente_doc_tipo' in alta), 'sin comprobante cargado no se toca');
assert.ok(validarAlta({ ...base, company: 'otra' }).error);
assert.strictEqual(validarAlta({ ...base, company: 'preventas' }).value.company, 'preventas');
assert.strictEqual(validarAlta({ ...base, cliente_nombre: '  ' }).error, 'Falta el nombre del cliente');
assert.strictEqual(validarAlta({ ...base, odoo_product_id: null }).error, 'Elegí el producto');
assert.ok(validarAlta({ ...base, cantidad: '1,5' }).error);
assert.strictEqual(validarAlta({ ...base, motivo: 'otro' }).error, 'Contá qué le pasa al producto');
assert.ok(validarAlta({ ...base, motivo: 'otro', motivo_detalle: 'Hace ruido' }).value);
assert.strictEqual(validarAlta({ ...base, cliente_doc_tipo: 'manual' }).error, 'Escribí el número del ticket o la factura');
assert.deepStrictEqual(
    (({ cliente_doc_tipo, cliente_doc_nombre, cliente_doc_fecha }) => ({ cliente_doc_tipo, cliente_doc_nombre, cliente_doc_fecha }))(
        validarAlta({ ...base, cliente_doc_tipo: 'manual', cliente_doc_nombre: ' Fact B 0004-00018231 ', cliente_doc_fecha: '2026-10-01' }).value),
    { cliente_doc_tipo: 'manual', cliente_doc_nombre: 'Fact B 0004-00018231', cliente_doc_fecha: '2026-10-01' });
assert.strictEqual(validarAlta({ ...base, cliente_doc_tipo: 'sin_comprobante', cliente_doc_nombre: 'x' }).value.cliente_doc_nombre, null);
assert.strictEqual(validarAlta({ ...base, cliente_doc_tipo: 'pos' }).error, 'Elegí la venta del cliente');
assert.ok(validarAlta({ ...base, cliente_doc_tipo: 'otro' }).error);
{
    const v = validarAlta({ ...base, cliente_doc_tipo: 'pos', cliente_doc_odoo_id: '2596', cliente_doc_nombre: 'trucho' }).value;
    assert.deepStrictEqual([v.cliente_doc_tipo, v.cliente_doc_odoo_id, v.cliente_doc_nombre], ['pos', 2596, null], 'el número lo pone el servicio');
}

// Compra al proveedor elegida (OC de Odoo o ingreso de la app)
assert.strictEqual(validarEdicion('ingresado', { proveedor_doc_tipo: 'compra_odoo' }).error, 'Elegí la compra al proveedor');
assert.deepStrictEqual(validarEdicion('ingresado', { proveedor_doc_tipo: 'compra_odoo', proveedor_doc_ref_id: '34', proveedor_remito: 'R-9' }).value,
    { proveedor_remito: 'R-9', proveedor_doc_tipo: 'compra_odoo', proveedor_doc_ref_id: 34, proveedor_doc_nombre: null });
assert.deepStrictEqual(validarEdicion('ingresado', { proveedor_doc_tipo: 'manual', proveedor_remito: '' }).value,
    { proveedor_remito: null, proveedor_doc_tipo: null, proveedor_doc_ref_id: null, proveedor_doc_nombre: null });
assert.ok(validarEdicion('ingresado', { proveedor_doc_tipo: 'factura' }).error);

// Edición
assert.ok(validarEdicion('ingresado', {}).error);
assert.deepStrictEqual(validarEdicion('entregado', { nota: ' listo ' }).value, { nota: 'listo' });
assert.ok(validarEdicion('entregado', { numero_serie: 'X' }).error);
assert.deepStrictEqual(validarEdicion('ingresado', { supplier_id: '4' }).value, { supplier_id: 4, proveedor_nombre: null });
assert.deepStrictEqual(validarEdicion('ingresado', { supplier_id: null, proveedor_nombre: ' Babu ' }).value, { supplier_id: null, proveedor_nombre: 'Babu' });
assert.deepStrictEqual(validarEdicion('en_proveedor', { proveedor_remito: '0002-00041207' }).value,
    { proveedor_remito: '0002-00041207', proveedor_doc_tipo: 'manual' });
assert.deepStrictEqual(validarEdicion('en_proveedor', { proveedor_remito: '' }).value, { proveedor_remito: null, proveedor_doc_tipo: null });

// Derivar
const ingresado = { estado: 'ingresado', estado_at: '2026-11-25T10:00:00Z', cliente_doc_tipo: null, supplier_id: null, proveedor_nombre: null };
assert.strictEqual(validarAccion(ingresado, 'derivar', { supplier_id: 4 }, 'vendedor').status, 403);
assert.match(validarAccion(ingresado, 'derivar', { supplier_id: 4 }, 'operador').error, /comprobante del cliente/);
assert.match(validarAccion(ingresado, 'derivar', { cliente_doc_tipo: 'sin_comprobante' }, 'operador').error, /proveedor/);
const der = validarAccion(ingresado, 'derivar', { cliente_doc_tipo: 'sin_comprobante', supplier_id: 4, proveedor_remito: 'R-1' }, 'admin', { ahora: AHORA }).value;
assert.strictEqual(der.estado, 'en_proveedor');
assert.strictEqual(der.campos.supplier_id, 4);
assert.strictEqual(der.campos.proveedor_doc_tipo, 'manual');
assert.strictEqual(der.campos.derivado_at, AHORA);
assert.ok(validarAccion({ ...ingresado, cliente_doc_tipo: 'manual', proveedor_nombre: 'Babu' }, 'derivar', {}, 'operador').value, 'usa lo ya cargado');
assert.strictEqual(validarAccion({ ...ingresado, estado: 'en_proveedor' }, 'derivar', {}, 'admin').status, 409);
{
    const d = validarAccion(ingresado, 'derivar', { cliente_doc_tipo: 'venta', cliente_doc_odoo_id: 3762, proveedor_doc_tipo: 'ingreso_app', proveedor_doc_ref_id: 48 }, 'operador').value;
    assert.strictEqual(d.estado, 'en_proveedor', 'con la compra elegida el proveedor lo completa el servicio');
    assert.strictEqual(d.campos.proveedor_doc_ref_id, 48);
    assert.strictEqual(d.campos.cliente_doc_odoo_id, 3762);
}

// Volvió del proveedor
const enProv = { estado: 'en_proveedor', estado_at: '2026-11-20T10:00:00Z' };
assert.ok(validarAccion(enProv, 'volvio', {}, 'operador').error);
assert.strictEqual(validarAccion(enProv, 'volvio', { resolucion: 'reparado' }, 'operador').value.estado, 'listo');
assert.strictEqual(validarAccion(enProv, 'volvio', { resolucion: 'nota_credito' }, 'operador').value.estado, 'listo');
assert.match(validarAccion(enProv, 'volvio', { resolucion: 'rechazado' }, 'operador').error, /por qué/);
assert.strictEqual(validarAccion(enProv, 'volvio', { resolucion: 'rechazado', nota: 'Mal uso' }, 'operador').value.estado, 'rechazado');

// Entregar y no retirado
assert.strictEqual(validarAccion({ estado: 'listo' }, 'entregar', {}, 'vendedor').value.estado, 'entregado');
assert.strictEqual(validarAccion({ estado: 'no_retirado' }, 'entregar', {}, 'vendedor').value.estado, 'entregado');
assert.strictEqual(validarAccion({ estado: 'ingresado' }, 'entregar', {}, 'vendedor').status, 409);
assert.match(validarAccion({ estado: 'listo', estado_at: '2026-11-10T10:00:00Z' }, 'no_retirado', {}, 'vendedor', { ahora: AHORA }).error, /30 días/);
assert.strictEqual(validarAccion({ estado: 'rechazado', estado_at: '2026-10-20T10:00:00Z' }, 'no_retirado', {}, 'vendedor', { ahora: AHORA }).value.estado, 'no_retirado');

// Corregir (solo admin, con nota, vuelve al estado anterior del historial)
assert.strictEqual(validarAccion({ estado: 'listo' }, 'corregir', { nota: 'x' }, 'operador').status, 403);
assert.ok(validarAccion({ estado: 'listo' }, 'corregir', {}, 'admin').error);
assert.deepStrictEqual(validarAccion({ estado: 'listo' }, 'corregir', { nota: 'Me equivoqué' }, 'admin').value,
    { estado: 'en_proveedor', campos: { resolucion: null, recibido_at: null }, nota: 'Me equivoqué' });
assert.deepStrictEqual(validarAccion({ estado: 'entregado' }, 'corregir', { nota: 'x' }, 'admin', { anterior: 'rechazado' }).value.campos,
    { entregado_at: null });
assert.strictEqual(validarAccion({ estado: 'entregado' }, 'corregir', { nota: 'x' }, 'admin', { anterior: 'rechazado' }).value.estado, 'rechazado');
assert.strictEqual(validarAccion({ estado: 'en_proveedor' }, 'corregir', { nota: 'x' }, 'admin').value.estado, 'ingresado');
assert.strictEqual(validarAccion({ estado: 'ingresado' }, 'corregir', { nota: 'x' }, 'admin').status, 409);

assert.strictEqual(accionPrincipal('ingresado'), 'derivar');
assert.strictEqual(accionPrincipal('rechazado'), 'entregar');
assert.strictEqual(accionPrincipal('entregado'), null);

console.log('✅ rmaCasos: todas las pruebas pasaron');
