// Lectura de listas de precios en PDF (nota 288).
// Pan Lin a veces manda la lista impresa a PDF (el mismo Excel, con sus columnas y fotos).
// Con poppler se sacan las palabras con su posición (pdftotext -bbox) y las fotos con la suya
// (pdftohtml -xml); se arman las mismas filas que salen del Excel y se reconocen igual.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { detectarColumnas, armarFilas, precio } = require('./listaExcel');

const ejecutar = promisify(execFile);

const esPdf = buffer => Buffer.isBuffer(buffer) && buffer.subarray(0, 5).toString('latin1') === '%PDF-';

const desescapar = s => s
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');

// =============================================
// Salida de poppler → objetos
// =============================================

/** Palabras por página de `pdftotext -bbox` */
function parsearPalabras(html) {
    const paginas = [];
    for (const pag of html.split(/<page\b/).slice(1)) {
        const palabras = [];
        for (const m of pag.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([\s\S]*?)<\/word>/g)) {
            const t = desescapar(m[5]).trim();
            if (t) palabras.push({ x0: +m[1], y0: +m[2], x1: +m[3], y1: +m[4], t });
        }
        paginas.push(palabras);
    }
    return paginas;
}

/** Fotos por página (número de página → lista) de `pdftohtml -xml` */
function parsearImagenes(xml) {
    const porPagina = new Map();
    for (const pag of xml.split(/<page\b/).slice(1)) {
        const num = Number((pag.match(/^\s*number="(\d+)"/) || [])[1]);
        const imgs = [];
        for (const m of pag.matchAll(/<image top="(-?\d+)" left="(-?\d+)" width="(\d+)" height="(\d+)" src="([^"]+)"\/>/g)) {
            const [top, left, w, h] = [+m[1], +m[2], +m[3], +m[4]];
            imgs.push({ x0: left, y0: top, x1: left + w, y1: top + h, src: desescapar(m[5]) });
        }
        if (num) porPagina.set(num, imgs);
    }
    return porPagina;
}

// =============================================
// Palabras → celdas
// =============================================

const centroX = p => (p.x0 + p.x1) / 2;
const centroY = p => (p.y0 + p.y1) / 2;
const esCjk = c => /[　-鿿＀-￯]/.test(c || '');

// Une dos renglones de una misma celda. El Excel corta la línea al imprimir:
// "0030TOALLA" + "RAYADA" lleva espacio; "玉米粒包边毛巾B-" + "22 920611" o dos chinos no.
function unirRenglones(a, b) {
    if (!a) return b;
    if (!b) return a;
    const fin = a.slice(-1);
    const ini = b[0];
    return fin === '-' || esCjk(fin) || esCjk(ini) ? `${a}${b}` : `${a} ${b}`;
}

/** Texto de una celda: palabras agrupadas en renglones (de arriba a abajo, de izquierda a derecha) */
function textoCelda(palabras) {
    const orden = [...palabras].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
    const renglones = [];
    for (const p of orden) {
        const r = renglones.find(x => Math.abs(x.y - p.y0) < 3);
        if (r) r.ps.push(p);
        else renglones.push({ y: p.y0, ps: [p] });
    }
    return renglones
        .map(r => r.ps.sort((a, b) => a.x0 - b.x0).map(p => p.t).join(' '))
        .reduce(unirRenglones, '');
}

/**
 * Busca los encabezados en la página: la palabra "precio" y las que están a su altura.
 * Las palabras cercanas se juntan en una celda ("Nombre De" / "Producto").
 * @returns {{ celdas: Array<{ texto, cx }>, abajo: number } | null}
 */
function encabezadosDePagina(palabras) {
    // Puede haber "PRECIO" en el título ("LISTA DE PRECIO"): gana la primera que arma columnas
    for (const p of palabras.filter(w => /^precios?:?$/i.test(w.t))) {
        const enc = encabezadosEn(palabras, p);
        if (enc) return enc;
    }
    return null;
}

function encabezadosEn(palabras, p) {
    const banda = palabras.filter(w => w.y0 < p.y1 + 14 && w.y1 > p.y0 - 14);
    const grupos = [];
    for (const w of [...banda].sort((a, b) => a.x0 - b.x0)) {
        const g = grupos.find(x => w.x0 <= x.x1 + 8 && w.x1 >= x.x0 - 8);
        if (g) { g.ps.push(w); g.x0 = Math.min(g.x0, w.x0); g.x1 = Math.max(g.x1, w.x1); }
        else grupos.push({ x0: w.x0, x1: w.x1, ps: [w] });
    }
    const celdas = grupos.map(g => ({ texto: textoCelda(g.ps), cx: (g.x0 + g.x1) / 2 }));
    const det = detectarColumnas([celdas.map(c => c.texto)]);
    if (!det) return null;
    return { celdas, det, abajo: Math.max(...banda.map(w => w.y1)) };
}

// La clase es una palabra ("BAZAR", "Cocina"), pero en el PDF se le pega el final del texto que el
// Excel tenía debajo de la foto: "920611 BAZAR", "8903226BAZAR", "X12 Cocina", "9904114 Sin Foto".
// Se sacan los números, lo chino y lo que tenga dígitos; "Foto" suelto es el resto de "Sin Foto".
function limpiarClase(t) {
    const limpio = String(t || '').split(/\s+/)
        .map(w => w.replace(/^[\d\W_]+/, ''))
        .filter(w => w && !/\d/.test(w) && ![...w].some(esCjk))
        .join(' ');
    return /^(sin )?foto$/i.test(limpio) ? 'Sin Foto' : limpio;
}

// Índice de columna de una palabra: la del encabezado con centro más cercano
function columnaDe(x, celdas) {
    let mejor = 0;
    for (let i = 1; i < celdas.length; i++) {
        if (Math.abs(celdas[i].cx - x) < Math.abs(celdas[mejor].cx - x)) mejor = i;
    }
    return mejor;
}

/**
 * Arma las filas de una página. Cada precio marca una fila; el resto de las palabras va a la
 * fila con el precio más cercano en altura (los nombres largos ocupan dos renglones).
 * Lo que queda lejos de todo precio igual se arma como fila (sin precio → se informa salteada).
 */
function filasDePagina(palabras, imagenes, enc, desdeY) {
    const { celdas, det } = enc;
    const cPrecio = det.columnas.precio;
    const cuerpo = palabras.filter(w => centroY(w) > desdeY);
    const anclas = cuerpo
        .filter(w => columnaDe(centroX(w), celdas) === cPrecio && precio(w.t))
        .map(w => centroY(w))
        .sort((a, b) => a - b);
    const saltos = anclas.slice(1).map((y, i) => y - anclas[i]).sort((a, b) => a - b);
    const alto = saltos.length ? saltos[Math.floor(saltos.length / 2)] : 60;
    const alcance = Math.max(12, alto * 0.55);

    const filas = anclas.map(y => ({ y, palabras: [] }));
    const sueltas = [];
    for (const w of cuerpo) {
        const y = centroY(w);
        let mejor = null;
        for (const f of filas) if (!mejor || Math.abs(f.y - y) < Math.abs(mejor.y - y)) mejor = f;
        if (mejor && Math.abs(mejor.y - y) <= alcance) mejor.palabras.push(w);
        else sueltas.push(w);
    }
    // Palabras sin precio cerca: se agrupan por cercanía para que la fila aparezca como salteada
    for (const w of sueltas.sort((a, b) => centroY(a) - centroY(b))) {
        const ult = filas.find(f => f.suelta && Math.abs(f.y - centroY(w)) <= alcance);
        if (ult) ult.palabras.push(w);
        else filas.push({ y: centroY(w), palabras: [w], suelta: true });
    }
    filas.sort((a, b) => a.y - b.y);

    const cFoto = celdas.findIndex(c => /foto/i.test(c.texto));
    return filas.map(f => {
        const porColumna = celdas.map(() => []);
        for (const w of f.palabras) porColumna[columnaDe(centroX(w), celdas)].push(w);
        const celdasFila = porColumna.map(textoCelda);
        if (det.columnas.categoria != null) {
            celdasFila[det.columnas.categoria] = limpiarClase(celdasFila[det.columnas.categoria]);
        }
        // Foto: la imagen más grande cuyo centro cae en la fila (y en la columna de fotos, si hay)
        const candidatas = imagenes.filter(img => Math.abs(centroY(img) - f.y) <= alcance
            && (cFoto < 0 || columnaDe(centroX(img), celdas) === cFoto));
        const foto = candidatas.sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0))[0] || null;
        return { celdas: celdasFila, foto };
    });
}

/**
 * Convierte palabras e imágenes de todas las páginas en filas crudas como las del Excel.
 * Los encabezados suelen estar solo en la primera página: las siguientes usan los últimos vistos.
 * @returns {{ crudas: Array<Array<string>>, det, meta: Array<{ pagina, foto }> }}
 */
function armarCrudas(paginas, imagenesPorPagina = new Map()) {
    let enc = null;
    const crudas = [];
    const meta = [];
    paginas.forEach((palabras, i) => {
        const propio = encabezadosDePagina(palabras);
        if (propio) {
            if (!enc) { crudas.push(propio.celdas.map(c => c.texto)); meta.push(null); }
            enc = propio;
        }
        if (!enc) return; // páginas antes de los encabezados (carátula)
        const desdeY = propio ? propio.abajo : 0;
        for (const f of filasDePagina(palabras, imagenesPorPagina.get(i + 1) || [], enc, desdeY)) {
            crudas.push(f.celdas);
            meta.push({ pagina: i + 1, foto: f.foto });
        }
    });
    if (!enc) return { crudas, det: null, meta };
    return { crudas, det: { ...enc.det, filaEncabezado: 0 }, meta };
}

// =============================================
// Lectura completa
// =============================================

/**
 * Lee una lista en PDF. Misma salida que leerLista del Excel.
 * @param {Buffer} buffer — el .pdf
 * @param {{ conFotos?: boolean }} [opciones]
 */
async function leerListaPdf(buffer, { conFotos = true } = {}) {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'lista-pdf-'));
    try {
        const pdf = path.join(dir, 'lista.pdf');
        await fs.promises.writeFile(pdf, buffer);
        try {
            await ejecutar('pdftotext', ['-bbox', pdf, path.join(dir, 'palabras.html')], { timeout: 120000 });
        } catch (err) {
            if (err.code === 'ENOENT') throw new Error('Falta poppler en el servidor para leer PDF (pdftotext)');
            throw new Error(`No se pudo leer el PDF: ${(err.stderr || err.message || '').toString().trim().slice(0, 200)}`);
        }
        const paginas = parsearPalabras(await fs.promises.readFile(path.join(dir, 'palabras.html'), 'utf8'));

        let imagenes = new Map();
        if (conFotos) {
            try {
                await ejecutar('pdftohtml', ['-xml', '-zoom', '1', '-q', pdf, path.join(dir, 'img')],
                    { timeout: 300000, maxBuffer: 16 * 1024 * 1024 });
                imagenes = parsearImagenes(await fs.promises.readFile(path.join(dir, 'img.xml'), 'utf8'));
            } catch (err) {
                console.warn(`⚠️ No se pudieron leer las fotos del PDF: ${err.message}`);
            }
        }

        const { crudas, det, meta } = armarCrudas(paginas, imagenes);
        if (!det) throw new Error('No encontré los encabezados en el PDF: hace falta una columna de nombre y otra de precio');

        // Fotos: se leen del disco antes de borrar la carpeta temporal
        const fotos = new Map();
        for (let i = 1; i < meta.length; i++) {
            const img = meta[i]?.foto;
            if (!img) continue;
            const ruta = path.resolve(dir, path.basename(img.src));
            try {
                fotos.set(i, { buffer: await fs.promises.readFile(ruta), ext: (path.extname(ruta).slice(1) || 'jpg').toLowerCase() });
            } catch (_) { /* foto que poppler no pudo extraer */ }
        }

        const { filas, salteadas } = armarFilas(crudas, det, {
            filaHoja: i => i - 1, // filas numeradas desde 1 debajo del encabezado
            foto: (_, i) => fotos.get(i) || null,
            donde: i => `pág. ${meta[i]?.pagina}: `,
        });
        return { hoja: `PDF (${paginas.length} páginas)`, filas, salteadas };
    } finally {
        fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
}

/** Lee una lista en Excel o PDF según su contenido */
async function leerListaArchivo(buffer, opciones) {
    if (esPdf(buffer)) return leerListaPdf(buffer, opciones);
    return require('./listaExcel').leerLista(buffer, opciones);
}

module.exports = {
    esPdf,
    leerListaPdf,
    leerListaArchivo,
    parsearPalabras,
    parsearImagenes,
    armarCrudas,
    unirRenglones,
    limpiarClase,
};
