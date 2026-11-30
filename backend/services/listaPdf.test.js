// Listas de precios en PDF (nota 288). Sin DB, Odoo ni poppler: palabras con posición a mano.
// node backend/services/listaPdf.test.js
// Las coordenadas salen de la lista real de Pan Lin impresa a PDF (Lista20261127.pdf).

const assert = require('assert');
const { armarFilas } = require('./listaExcel');
const { esPdf, parsearPalabras, parsearImagenes, armarCrudas, unirRenglones, limpiarClase } = require('./listaPdf');

// ─── Detección del formato ──────────────────────────────────────────────────────
assert.strictEqual(esPdf(Buffer.from('%PDF-1.7\n...')), true);
assert.strictEqual(esPdf(Buffer.from('PK\u0003\u0004')), false);

// ─── Renglones cortados por la impresión ────────────────────────────────────────
assert.strictEqual(unirRenglones('0030TOALLA', 'RAYADA'), '0030TOALLA RAYADA');
assert.strictEqual(unirRenglones('玉米粒包边毛巾B-', '22 920611'), '玉米粒包边毛巾B-22 920611');
assert.strictEqual(unirRenglones('杏仁鎏金猫眼假指', '甲950916'), '杏仁鎏金猫眼假指甲950916');

// ─── Clase con restos de la columna de fotos ────────────────────────────────────
assert.strictEqual(limpiarClase('BAZAR'), 'BAZAR');
assert.strictEqual(limpiarClase('920611 BAZAR'), 'BAZAR');
assert.strictEqual(limpiarClase('8903226BAZAR'), 'BAZAR');
assert.strictEqual(limpiarClase('X12 Cocina'), 'Cocina');
assert.strictEqual(limpiarClase('9904114 Sin Foto'), 'Sin Foto');
assert.strictEqual(limpiarClase('Foto'), 'Sin Foto');
assert.strictEqual(limpiarClase(''), '');

// ─── Salida de poppler ──────────────────────────────────────────────────────────
const w = (x0, y0, x1, y1, t) => `<word xMin="${x0}" yMin="${y0}" xMax="${x1}" yMax="${y1}">${t}</word>`;
const html = `<doc><page width="595" height="842">
${w(234, 115, 268, 128, 'LISTA')}${w(271, 115, 287, 128, 'DE')}${w(290, 115, 335, 128, 'PRECIO')}
${w(59, 190, 104, 205, 'Nombre')}${w(107, 190, 141, 205, 'Chino')}
${w(160, 182, 206, 197, 'Nombre')}${w(209, 182, 224, 197, 'De')}${w(167, 198, 218, 213, 'Producto')}
${w(264, 190, 305, 205, 'Precios')}${w(355, 190, 399, 205, 'FOTOS')}${w(444, 190, 495, 205, 'CLASES')}
${w(65, 255, 133, 266, 'S02剪刀980131')}${w(154, 255, 207, 266, '0024TIJERA')}${w(212, 255, 228, 266, 'S02')}
${w(272, 255, 293, 266, '1030')}${w(340, 254, 414, 266, 'S02剪刀980131')}${w(452, 254, 487, 266, 'BAZAR')}
${w(58, 311, 142, 322, '玉米粒包边毛巾B-')}${w(76, 323, 123, 334, '22 920611')}
${w(166, 311, 219, 322, '0030TOALLA')}${w(177, 323, 208, 334, 'RAYADA')}
${w(274, 318, 295, 329, '2700')}${w(311, 316, 384, 330, '玉米粒包边毛巾')}${w(384, 318, 400, 329, '920611')}
${w(452, 318, 487, 329, 'BAZAR')}
${w(160, 380, 220, 391, '0099SIN PRECIO')}
</page><page width="595" height="842">
${w(160, 60, 215, 71, '0224VELA')}${w(272, 60, 293, 71, '1060')}${w(445, 60, 490, 71, 'Mascota')}
</page></doc>`;
const paginas = parsearPalabras(html);
assert.strictEqual(paginas.length, 2);
assert.strictEqual(paginas[0][0].t, 'LISTA');

const xml = `<page number="1" position="absolute" top="0" left="0" height="841" width="595">
<image top="230" left="332" width="89" height="60" src="x/img-1_1.jpg"/>
<image top="10" left="20" width="500" height="60" src="x/img-1_2.jpg"/>
</page>`;
const imagenes = parsearImagenes(xml);
assert.strictEqual(imagenes.get(1).length, 2);

// El "PRECIO" del título no confunde: los encabezados son los de la tabla
const { crudas, det, meta } = armarCrudas(paginas, imagenes);
assert.ok(det, 'encuentra los encabezados');
assert.deepStrictEqual(crudas[0], ['Nombre Chino', 'Nombre De Producto', 'Precios', 'FOTOS', 'CLASES']);
assert.deepStrictEqual(det.columnas, { zh: 0, nombre: 1, precio: 2, categoria: 4 });
// Fila de un renglón y fila de dos renglones (nombre y chino cortados)
assert.deepStrictEqual(crudas[1].filter((_, i) => i !== 3), ['S02剪刀980131', '0024TIJERA S02', '1030', 'BAZAR']);
assert.deepStrictEqual(crudas[2].filter((_, i) => i !== 3), ['玉米粒包边毛巾B-22 920611', '0030TOALLA RAYADA', '2700', 'BAZAR']);
// La foto va a la fila cuya altura cubre (no la del título)
assert.strictEqual(meta[1].foto.src, 'x/img-1_1.jpg');
assert.strictEqual(meta[2].foto, null);
// Las páginas sin encabezado usan las columnas de la primera
assert.deepStrictEqual(crudas[4].filter((_, i) => i !== 3), ['', '0224VELA', '1060', 'Mascota']);
assert.strictEqual(meta[4].pagina, 2);

// Mismo armado que el Excel: código separado, sin precio = salteada con su página
const { filas, salteadas } = armarFilas(crudas, det, { filaHoja: i => i - 1, donde: i => `pág. ${meta[i].pagina}: ` });
assert.deepStrictEqual(filas.map(f => [f.codigo, f.nombre, f.precio, f.categoria]), [
    ['0024', 'TIJERA S02', 1030, 'BAZAR'],
    ['0030', 'TOALLA RAYADA', 2700, 'BAZAR'],
    ['0224', 'VELA', 1060, 'Mascota'],
]);
assert.deepStrictEqual(salteadas, [{ fila: 3, motivo: 'pág. 1: "0099SIN PRECIO" sin precio' }]);

console.log('✅ listaPdf.test.js: todo bien');
