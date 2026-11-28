// Corrección masiva de precios y costos en Odoo (nota 271), desde Productos Odoo.
// POST /api/precios-masivos/previa           — { company, odoo_ids, costo_pct?, precio_pct?, redondeo? } → resumen
// POST /api/precios-masivos                  — igual que previa; crea la tanda y la escribe en Odoo en segundo plano
// GET  /api/precios-masivos?company=neggo    — últimas tandas de la empresa (historial)
// GET  /api/precios-masivos/:id              — una tanda con su avance y sus productos
// POST /api/precios-masivos/:id/deshacer     — vuelve a escribir en Odoo los valores de antes (solo la última)
// Escribe precios en Odoo: solo admin.

const express = require('express');
const { authenticate, requireRole } = require('../middleware/auth');
const { ok, fail } = require('../utils/response');
const precios = require('../services/preciosMasivosService');

const router = express.Router();
router.use(authenticate, requireRole('admin'));

function handle(res, err, generic) {
    if (err instanceof precios.PreciosMasivosError) return fail(res, err.message, err.status);
    console.error(`❌ ${generic}:`, err.message);
    return fail(res, generic, 500);
}

const idValido = (v) => {
    const n = Number(v);
    return Number.isInteger(n) && n > 0 ? n : null;
};

router.post('/previa', async (req, res) => {
    try {
        return ok(res, await precios.previsualizar(req.body || {}));
    } catch (err) {
        return handle(res, err, 'No se pudo calcular la corrección');
    }
});

router.post('/', async (req, res) => {
    try {
        return ok(res, await precios.aplicar(req.body || {}, req.user?.id));
    } catch (err) {
        return handle(res, err, 'No se pudo arrancar la corrección de precios');
    }
});

router.get('/', async (req, res) => {
    try {
        return ok(res, await precios.listar(String(req.query.company || '')));
    } catch (err) {
        return handle(res, err, 'No se pudo leer el historial de correcciones');
    }
});

router.get('/:id', async (req, res) => {
    const id = idValido(req.params.id);
    if (!id) return fail(res, 'Id inválido');
    try {
        return ok(res, await precios.obtener(id));
    } catch (err) {
        return handle(res, err, 'No se pudo leer la corrección');
    }
});

router.post('/:id/deshacer', async (req, res) => {
    const id = idValido(req.params.id);
    if (!id) return fail(res, 'Id inválido');
    try {
        return ok(res, await precios.deshacer(id, req.user?.id));
    } catch (err) {
        return handle(res, err, 'No se pudo deshacer la corrección');
    }
});

module.exports = router;
