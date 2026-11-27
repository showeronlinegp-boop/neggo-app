#!/usr/bin/env node
// Nota 276: completa preventa_asignaciones en los renglones de ingreso que se tildaron en la
// pestaña Preventa antes de la nota 274 (solo quedó el total). Reparte el total igual que la
// tarjeta al abrirla, con las cotizaciones abiertas de hoy. Así Armado los ve como ingresados.
// Solo lee Odoo; escribe en la base de la app y únicamente en renglones sin asignaciones ni
// vínculos manuales.
//
//   docker compose exec -T backend node scripts/precompraAsignacionesViejas.js            (muestra)
//   docker compose exec -T backend node scripts/precompraAsignacionesViejas.js --aplicar  (guarda)

const jwt = require('jsonwebtoken');
const pool = require('../config/database');
const { asignacionesDesdeTarjeta } = require('../services/precompraArmadoService');

pool.removeAllListeners('connect');

const aplicar = process.argv.includes('--aplicar');
const BASE = `http://localhost:${process.env.PORT || 3000}/api`;

// La lógica del match vive en la ruta: se consulta al backend que corre en este mismo contenedor
async function matchDeIngreso(ingresoId, token) {
    const res = await fetch(`${BASE}/ingreso/${ingresoId}/preventa-odoo-match`, {
        headers: { Authorization: `Bearer ${token}` },
    });
    const json = await res.json();
    if (!json.success) throw new Error(json.error || `HTTP ${res.status}`);
    return json.data || [];
}

async function main() {
    const token = jwt.sign(
        { id: 0, username: 'script-nota-276', role: 'admin' },
        process.env.JWT_SECRET || 'dev_secret',
        { expiresIn: '30m' }
    );
    const { rows: pendientes } = await pool.query(
        `SELECT ii.id, ii.ingreso_id, ii.preventa_qty_confirmed
           FROM ingreso_items ii
           JOIN ingreso_mercaderia im ON im.id = ii.ingreso_id
          WHERE im.estado IS DISTINCT FROM 'rechazado'
            AND ii.preventa_qty_confirmed > 0
            AND COALESCE(jsonb_array_length(CASE WHEN jsonb_typeof(ii.preventa_asignaciones) = 'array' THEN ii.preventa_asignaciones END), 0) = 0
            AND COALESCE(jsonb_array_length(CASE WHEN jsonb_typeof(ii.preventa_links) = 'array' THEN ii.preventa_links END), 0) = 0
          ORDER BY ii.ingreso_id, ii.id`
    );
    const porIngreso = new Map();
    for (const r of pendientes) {
        if (!porIngreso.has(r.ingreso_id)) porIngreso.set(r.ingreso_id, new Map());
        porIngreso.get(r.ingreso_id).set(r.id, r);
    }
    console.log(`📦 ${pendientes.length} renglones con Precompra sin cotización en ${porIngreso.size} ingresos`);

    let completados = 0;
    let sinCotizacion = 0;
    for (const [ingresoId, renglones] of porIngreso) {
        let match;
        try {
            match = await matchDeIngreso(ingresoId, token);
        } catch (err) {
            console.error(`❌ Ingreso ${ingresoId}: ${err.message}`);
            continue;
        }
        const porItem = new Map(match.map(pi => [pi.ingreso_item_id, pi]));
        for (const r of renglones.values()) {
            const pi = porItem.get(r.id);
            const asignaciones = pi ? asignacionesDesdeTarjeta(pi.cotizaciones, r.preventa_qty_confirmed) : [];
            if (!asignaciones.length) {
                sinCotizacion += 1;
                continue;
            }
            const detalle = asignaciones.map(a => `${a.quotation_name} ${a.client || ''} x${a.qty}`).join(', ');
            console.log(`  ingreso ${ingresoId} · renglón ${r.id} (${pi.codigo}) → ${detalle}`);
            if (aplicar) {
                // Se vuelve a chequear que siga vacío por si alguien tildó mientras corría
                await pool.query(
                    `UPDATE ingreso_items SET preventa_asignaciones = $1::jsonb
                      WHERE id = $2
                        AND COALESCE(jsonb_array_length(CASE WHEN jsonb_typeof(preventa_asignaciones) = 'array' THEN preventa_asignaciones END), 0) = 0`,
                    [JSON.stringify(asignaciones), r.id]
                );
            }
            completados += 1;
        }
    }
    console.log(`${aplicar ? '✅ Guardados' : '📦 Para guardar'}: ${completados} · ⚠️ sin cotización abierta que coincida: ${sinCotizacion}`);
    if (!aplicar && completados) console.log('Corré de nuevo con --aplicar para guardarlos.');
}

main()
    .then(() => pool.end())
    .catch(async (err) => {
        console.error('❌', err.message);
        await pool.end();
        process.exit(1);
    });
