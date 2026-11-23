// Proveedor principal en Odoo Neggo con Odoo y base simulados (nota 254).
// node backend/services/proveedorPrincipal.test.js

const assert = require('assert');
const { asignarProveedorPrincipal, asignarProveedorALote } = require('./proveedorPrincipalService');

function armar({ partners = [{ id: 7, name: 'Parnassa' }], infos = [], templates = { 1: 10, 2: 20 }, rompe = new Set() } = {}) {
    const creados = [];
    const escritos = [];
    const cache = [];
    const deps = {
        getCompanyIds: async () => ({ neggo: 1, preventas: 2 }),
        async query(sql, params) {
            if (/^\s*SELECT/.test(sql)) {
                if (rompe.has(params[0])) throw new Error('base caída');
                const t = templates[params[0]];
                return { rows: t ? [{ template_id: t }] : [] };
            }
            cache.push(params);
            return { rows: [] };
        },
        async callOdoo(model, method, args) {
            if (model === 'res.partner') {
                const nombre = args[0][0][2].toLowerCase();
                return partners.filter(p => p.name.toLowerCase() === nombre);
            }
            if (model === 'product.product') return [{ product_tmpl_id: [99, 'x'] }];
            if (model === 'product.supplierinfo' && method === 'search_read') {
                const dominio = args[0];
                const tmpl = dominio[0][2];
                const partner = dominio.find(d => d[0] === 'partner_id');
                return infos.filter(i => i.tmpl === tmpl && (!partner || i.partner_id[0] === partner[2]));
            }
            if (method === 'create') { creados.push(args[0]); return 1; }
            if (method === 'write') { escritos.push(args); return true; }
            throw new Error(`llamada inesperada ${model}.${method}`);
        },
    };
    return { deps, creados, escritos, cache };
}

(async () => {
    // Sin proveedor: lo crea como único (sequence 1) y actualiza la caché
    {
        const m = armar();
        const r = await asignarProveedorALote([1, 2, 2], 'parnassa', m.deps);
        assert.deepStrictEqual(r.asignados, [1, 2]);
        assert.strictEqual(r.vendor_name, 'Parnassa');
        assert.strictEqual(m.creados.length, 2);
        assert.deepStrictEqual(m.creados.map(c => [c.product_tmpl_id, c.partner_id, c.company_id, c.sequence]), [[10, 7, 1, 1], [20, 7, 1, 1]]);
        assert.deepStrictEqual(m.cache, [['Parnassa', 1], ['Parnassa', 2]]);
    }

    // Con otro proveedor cargado: el nuevo queda primero
    {
        const m = armar({ infos: [{ id: 5, tmpl: 10, partner_id: [3, 'ZLE'], sequence: 4 }] });
        await asignarProveedorPrincipal(1, 'Parnassa', m.deps);
        assert.strictEqual(m.creados[0].sequence, 3);
    }

    // Ya era proveedor pero no principal: solo sube su sequence
    {
        const m = armar({ infos: [
            { id: 5, tmpl: 10, partner_id: [3, 'ZLE'], sequence: 1 },
            { id: 6, tmpl: 10, partner_id: [7, 'Parnassa'], sequence: 5 },
        ] });
        const r = await asignarProveedorPrincipal(1, 'Parnassa', m.deps);
        assert.strictEqual(r.already_existed, true);
        assert.strictEqual(m.creados.length, 0);
        assert.deepStrictEqual(m.escritos[0][1], { sequence: 0 });
    }

    // Sin template en la caché: lo lee de Odoo
    {
        const m = armar({ templates: {} });
        await asignarProveedorALote([3], 'Parnassa', m.deps);
        assert.strictEqual(m.creados[0].product_tmpl_id, 99);
    }

    // Un producto que falla no frena al resto
    {
        const m = armar({ rompe: new Set([1]) });
        const r = await asignarProveedorALote([1, 2], 'Parnassa', m.deps);
        assert.deepStrictEqual(r.asignados, [2]);
        assert.deepStrictEqual(r.errores, [{ odoo_id: 1, error: 'base caída' }]);
    }

    // Proveedor que no existe con ese nombre exacto → 404, no toca nada
    {
        const m = armar();
        await assert.rejects(asignarProveedorALote([1], 'Parnas', m.deps), e => e.statusCode === 404);
        assert.strictEqual(m.creados.length, 0);
    }

    // Sin productos o sin proveedor → 400
    {
        const m = armar();
        await assert.rejects(asignarProveedorALote([], 'Parnassa', m.deps), e => e.statusCode === 400);
        await assert.rejects(asignarProveedorALote([1], '  ', m.deps), e => e.statusCode === 400);
    }

    console.log('✅ proveedorPrincipal: todos los casos pasan');
})().catch(err => { console.error('❌', err); process.exit(1); });
