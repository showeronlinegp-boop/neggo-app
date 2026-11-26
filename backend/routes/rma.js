// Garantías de clientes (módulo RMA, docs/plan-rma.md). No escribe en Odoo.
// GET    /api/rma?grupo=&company=&q=        — bandeja (grupo: abiertos|ingresado|en_proveedor|listo|rechazado|no_retirado|entregado)
// GET    /api/rma/conteo?company=&q=        — cuántos hay en cada chip
// GET    /api/rma/productos?company=&q=     — buscador de productos del catálogo de esa empresa
// GET    /api/rma/clientes?q=               — buscador de clientes de Odoo
// GET    /api/rma/:id                       — caso + historial
// POST   /api/rma                           — alta
// PATCH  /api/rma/:id                       — datos (nota, serie, comprobantes, proveedor…)
// POST   /api/rma/:id/accion                — { accion: derivar|volvio|entregar|no_retirado|corregir, ...datos, nota? }
// DELETE /api/rma/:id                       — solo admin y solo si sigue «ingresado»
// Mostrador (vendedor) da de alta y entrega; derivar y recibir del proveedor es del encargado (operador).

const express = require('express');
const { authenticate, requireRole } = require('../middleware/auth');
const { ok, fail } = require('../utils/response');
const rma = require('../services/rmaService');

const router = express.Router();
router.use(authenticate, requireRole('admin', 'operador', 'vendedor'));

function handle(res, err, generic) {
    if (err instanceof rma.RmaError) return fail(res, err.message, err.status);
    console.error(`❌ ${generic}:`, err.message);
    return fail(res, generic, 500);
}

router.get('/', async (req, res) => {
    try {
        const { grupo, company, q } = req.query;
        return ok(res, await rma.listar({ grupo: String(grupo || 'abiertos'), company, q }));
    } catch (err) {
        return handle(res, err, 'No se pudieron leer las garantías');
    }
});

router.get('/conteo', async (req, res) => {
    try {
        return ok(res, await rma.contar({ company: req.query.company, q: req.query.q }));
    } catch (err) {
        return handle(res, err, 'No se pudieron contar las garantías');
    }
});

router.get('/productos', async (req, res) => {
    try {
        return ok(res, await rma.buscarProductos(String(req.query.company || 'neggo'), req.query.q));
    } catch (err) {
        return handle(res, err, 'No se pudieron buscar los productos');
    }
});

router.get('/clientes', async (req, res) => {
    try {
        return ok(res, await rma.buscarClientes(req.query.q));
    } catch (err) {
        return handle(res, err, 'No se pudieron buscar los clientes en Odoo');
    }
});

router.get('/:id', async (req, res) => {
    try {
        return ok(res, await rma.detalle(req.params.id));
    } catch (err) {
        return handle(res, err, 'No se pudo leer el caso');
    }
});

router.post('/', async (req, res) => {
    try {
        return ok(res, await rma.crear(req.body || {}, req.user?.id), 201);
    } catch (err) {
        return handle(res, err, 'No se pudo guardar el caso');
    }
});

router.patch('/:id', async (req, res) => {
    try {
        return ok(res, await rma.editar(req.params.id, req.body || {}));
    } catch (err) {
        return handle(res, err, 'No se pudo cambiar el caso');
    }
});

router.post('/:id/accion', async (req, res) => {
    try {
        const body = req.body || {};
        return ok(res, await rma.accion(req.params.id, String(body.accion || ''), body, req.user));
    } catch (err) {
        return handle(res, err, 'No se pudo cambiar el estado del caso');
    }
});

router.delete('/:id', async (req, res) => {
    try {
        return ok(res, await rma.borrar(req.params.id, req.user));
    } catch (err) {
        return handle(res, err, 'No se pudo borrar el caso');
    }
});

module.exports = router;
