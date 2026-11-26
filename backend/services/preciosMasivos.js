// Corrección masiva de precios y costos (nota 271): validación y cálculo, sin base ni Odoo.
// Se suben o bajan costo y/o precio de venta un porcentaje; el precio de venta se puede redondear.
// El costo se redondea siempre a centavos (redondearlo a $10 movería el margen sin querer).

const COMPANIES = ['neggo', 'preventas'];
const REDONDEOS = [0, 1, 10, 50, 100];
const MAX_PRODUCTOS = 3000;
const PCT_MIN = -90;
const PCT_MAX = 500;

// '8', '-5', '8,5', 8 → número; vacío → null; texto raro → NaN
function parsePct(v) {
    if (v === null || v === undefined) return null;
    const s = String(v).trim().replace(',', '.').replace('%', '');
    if (s === '') return null;
    if (!/^[+-]?\d+(\.\d+)?$/.test(s)) return NaN;
    return Number(s);
}

const a2 = (n) => Math.round(n * 100) / 100;

// Redondea al múltiplo más cercano del paso; un precio positivo nunca queda en 0
function redondear(valor, paso) {
    if (!paso) return a2(valor);
    const r = Math.round(valor / paso) * paso;
    return valor > 0 && r <= 0 ? paso : r;
}

function validar(body = {}) {
    const company = String(body.company || '');
    if (!COMPANIES.includes(company)) return { error: 'Elegí la empresa: Neggo o Preventas' };

    const ids = Array.isArray(body.odoo_ids) ? body.odoo_ids : [];
    const unicos = [...new Set(ids.map(Number))];
    if (unicos.length === 0) return { error: 'Tildá al menos un producto' };
    if (unicos.some(n => !Number.isInteger(n) || n <= 0)) return { error: 'Hay productos con un id inválido' };
    if (unicos.length > MAX_PRODUCTOS) return { error: `Son muchos productos juntos: el máximo es ${MAX_PRODUCTOS.toLocaleString('es-AR')} por tanda` };

    const costoPct = parsePct(body.costo_pct);
    const precioPct = parsePct(body.precio_pct);
    for (const [nombre, v] of [['costo', costoPct], ['precio de venta', precioPct]]) {
        if (Number.isNaN(v)) return { error: `El porcentaje de ${nombre} tiene que ser un número (ej. 8 o -5)` };
        if (v !== null && (v < PCT_MIN || v > PCT_MAX)) return { error: `El porcentaje de ${nombre} tiene que estar entre ${PCT_MIN}% y +${PCT_MAX}%` };
    }

    const redondeo = Number(body.redondeo || 0);
    if (!REDONDEOS.includes(redondeo)) return { error: 'Redondeo inválido' };

    const tocaCosto = costoPct !== null && costoPct !== 0;
    const tocaPrecio = (precioPct !== null && precioPct !== 0) || redondeo > 0;
    if (!tocaCosto && !tocaPrecio) return { error: 'Cargá un porcentaje de costo o de precio de venta, o elegí un redondeo' };

    return {
        value: {
            company,
            odoo_ids: unicos,
            costo_pct: tocaCosto ? costoPct : null,
            precio_pct: tocaPrecio ? (precioPct || 0) : null,
            redondeo,
        },
    };
}

// Fila de la caché → valores nuevos. null en *_nuevo = ese campo no cambia.
function calcular(fila, { costo_pct, precio_pct, redondeo }) {
    const costoAntes = fila.standard_price == null ? null : Number(fila.standard_price);
    const precioAntes = fila.list_price == null ? null : Number(fila.list_price);

    let costoNuevo = null;
    if (costo_pct !== null && costoAntes > 0) {
        const n = a2(costoAntes * (1 + costo_pct / 100));
        if (n !== a2(costoAntes)) costoNuevo = n;
    }
    let precioNuevo = null;
    if (precio_pct !== null && precioAntes > 0) {
        const n = redondear(precioAntes * (1 + precio_pct / 100), redondeo);
        if (n !== a2(precioAntes)) precioNuevo = n;
    }
    const costoFinal = costoNuevo ?? costoAntes;
    const precioFinal = precioNuevo ?? precioAntes;
    return {
        odoo_id: Number(fila.odoo_id),
        nombre: fila.name || null,
        ref: fila.internal_ref || null,
        costo_antes: costoAntes,
        costo_nuevo: costoNuevo,
        precio_antes: precioAntes,
        precio_nuevo: precioNuevo,
        cambia: costoNuevo !== null || precioNuevo !== null,
        // Queda vendiéndose por debajo del costo (vale la pena avisar antes de aplicar)
        bajo_costo: costoFinal > 0 && precioFinal > 0 && precioFinal < costoFinal,
    };
}

module.exports = { parsePct, redondear, validar, calcular, REDONDEOS, MAX_PRODUCTOS };
