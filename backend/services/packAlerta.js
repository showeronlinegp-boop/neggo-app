// ¿Vendemos fraccionado lo que el proveedor vende en caja? (nota 283)
//
// Una alerta de precio compara la lista del proveedor, que muchas veces es la caja ("x50 BOLIGRAFO"),
// con un producto de Odoo que se vende por unidad ("Bic Opaca Roja"). Para aprobarla hay que dividir
// costo y venta por las unidades de la caja; si no, a Odoo le llega el costo de la caja entera.
//
// Señales, las mismas de la tabla maestra (nota 107):
//   - pack decidido en la oferta (pack_origen 'ambos' o 'manual')
//   - nombre de la oferta "xN" + neto de la oferta ÷ costo actual de Odoo ≈ N

const { packFromName, costRatio, decidirPack } = require('./tablaMaestraService');

/**
 * @param {object} p
 * @param {number} p.packCantidad   supplier_products.pack_cantidad
 * @param {string|null} p.packOrigen supplier_products.pack_origen
 * @param {string} p.nombreOferta    nombre en la lista del proveedor
 * @param {number} p.netoOferta      lista del proveedor menos descuento (sin flete), del precio
 *                                   con el que se cargó el costo actual de Odoo
 * @param {number|null} p.costoOdoo  costo actual del producto en Odoo (por la unidad que vende)
 * @returns {{ cantidad: number, estado: 'fraccionado'|'mismo'|'dudoso', por_nombre: number|null, ratio: number|null }}
 *   cantidad: unidades de Odoo que trae la oferta (1 si se vende igual).
 *   dudoso: el nombre y el costo no coinciden; no se puede aprobar sin revisar el pack.
 */
function evaluarPack({ packCantidad, packOrigen, nombreOferta, netoOferta, costoOdoo }) {
    const porNombre = packFromName(nombreOferta);
    const r = costRatio(costoOdoo, netoOferta);
    const ratio = r === null ? null : Math.round(r * 100) / 100;
    const n = Number(packCantidad) || 1;

    // Pack cargado a mano o con las dos señales: manda eso
    if (packOrigen === 'manual' || (packOrigen === 'ambos' && n > 1)) {
        return { cantidad: n, estado: n > 1 ? 'fraccionado' : 'mismo', por_nombre: porNombre, ratio };
    }

    const decision = decidirPack(porNombre, r);
    if (!decision) return { cantidad: 1, estado: 'mismo', por_nombre: porNombre, ratio };
    if (decision.origen === 'ambos') {
        return { cantidad: decision.cantidad, estado: 'fraccionado', por_nombre: porNombre, ratio };
    }
    if (decision.origen === 'costo') return { cantidad: 1, estado: 'mismo', por_nombre: porNombre, ratio };
    return { cantidad: 1, estado: 'dudoso', por_nombre: porNombre, ratio };
}

// Texto corto para el error de "Aprobar" y los logs
function motivoDudoso(pack, nombreOdoo) {
    const nombre = pack.por_nombre ? `dice x${pack.por_nombre}` : 'no dice el pack';
    const costo = pack.ratio ? `el costo de Odoo da ${String(pack.ratio).replace('.', ',')} unidades` : 'Odoo no tiene costo';
    return `No sé si "${nombreOdoo || 'el producto de Odoo'}" se vende por unidad: la oferta ${nombre} y ${costo}. Revisá el vínculo antes de aprobar.`;
}

module.exports = { evaluarPack, motivoDudoso };
