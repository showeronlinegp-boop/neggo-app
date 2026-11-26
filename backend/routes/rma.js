// Garantías de clientes (módulo RMA, docs/plan-rma.md). No escribe en Odoo.
// GET    /api/rma?grupo=&company=&q=        — bandeja (grupo: abiertos|ingresado|en_proveedor|listo|rechazado|no_retirado|entregado)
// GET    /api/rma/conteo?company=&q=        — cuántos hay en cada chip
// GET    /api/rma/productos?company=&q=     — buscador de productos del catálogo de esa empresa
// GET    /api/rma/clientes?q=               — buscador de clientes de Odoo
// GET    /api/rma/ventas?company=&product_id=&partner_id=&q=   — quién compró el artículo (tickets y ventas de Odoo)
// GET    /api/rma/compras?company=&product_id=&fecha_venta=    — de qué compra salió (OC de Odoo e ingresos de la app)
// GET    /api/rma/:id/constancia            — PDF para darle al cliente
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
const comprobantes = require('../services/rmaOdooService');
const { pdfConstancia } = require('../services/rmaConstancia');

const router = express.Router();
router.use(authenticate, requireRole('admin', 'operador', 'vendedor'));

function handle(res, err, generic) {
    if (err instanceof rma.RmaError || err instanceof comprobantes.ComprobanteError) return fail(res, err.message, err.status);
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

router.get('/ventas', async (req, res) => {
    try {
        const { company, product_id, partner_id, q } = req.query;
        return ok(res, await comprobantes.ventasDeArticulo({ company: String(company || 'neggo'), productId: product_id, partnerId: partner_id || null, q }));
    } catch (err) {
        return handle(res, err, 'No se pudieron buscar las ventas en Odoo');
    }
});

router.get('/compras', async (req, res) => {
    try {
        const { company, product_id, fecha_venta } = req.query;
        const fecha = /^\d{4}-\d{2}-\d{2}$/.test(String(fecha_venta || '')) ? String(fecha_venta) : null;
        return ok(res, await comprobantes.comprasDeArticulo({ company: String(company || 'neggo'), productId: product_id, fechaVenta: fecha }));
    } catch (err) {
        return handle(res, err, 'No se pudieron buscar las compras del artículo');
    }
});

router.get('/:id/constancia', async (req, res) => {
    try {
        const caso = await rma.detalle(req.params.id);
        const pdf = await pdfConstancia(caso);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="garantia-${String(caso.id).padStart(4, '0')}.pdf"`);
        return res.end(pdf);
    } catch (err) {
        return handle(res, err, 'No se pudo armar la constancia');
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
