#!/usr/bin/env node
// Completa la ciudad de los posibles clientes (crm_leads) que no la tienen, por la
// característica del celular (zona del bot y mapa nacional de config/caracteristicasAr.json).
// Solo toca los que tienen la ciudad vacía: nunca pisa una cargada.
//
//   docker compose exec -T backend node scripts/ciudadPorCaracteristica.js            (muestra qué haría)
//   docker compose exec -T backend node scripts/ciudadPorCaracteristica.js --aplicar  (lo guarda)

const pool = require('../config/database');
const { localidadPorCaracteristica } = require('../services/agenteLeads');

pool.removeAllListeners('connect');

async function main() {
    const aplicar = process.argv.includes('--aplicar');
    const { rows } = await pool.query(
        `SELECT id, phone_key FROM crm_leads WHERE NULLIF(TRIM(city), '') IS NULL ORDER BY id`);

    const porCiudad = new Map();
    const cambios = [];
    let sinDato = 0;
    for (const r of rows) {
        const ciudad = localidadPorCaracteristica(r.phone_key);
        if (!ciudad) { sinDato++; continue; }
        cambios.push({ id: r.id, ciudad });
        porCiudad.set(ciudad, (porCiudad.get(ciudad) || 0) + 1);
    }

    console.log(`📦 ${rows.length} posibles clientes sin ciudad: ${cambios.length} se completan, ${sinDato} sin dato (número raro o característica desconocida)`);
    const top = [...porCiudad.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25);
    for (const [ciudad, n] of top) console.log(`   ${String(n).padStart(5)}  ${ciudad}`);

    if (!aplicar) {
        console.log('⚠️ No se guardó nada. Corré con --aplicar para guardarlo.');
        return;
    }
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query("SET LOCAL statement_timeout = '60s'");
        for (let i = 0; i < cambios.length; i += 500) {
            const lote = cambios.slice(i, i + 500);
            await client.query(
                `UPDATE crm_leads l SET city = v.ciudad
                   FROM UNNEST($1::int[], $2::text[]) AS v(id, ciudad)
                  WHERE l.id = v.id AND NULLIF(TRIM(l.city), '') IS NULL`,
                [lote.map((c) => c.id), lote.map((c) => c.ciudad)]);
        }
        await client.query('COMMIT');
        console.log(`✅ ${cambios.length} ciudades guardadas`);
    } catch (err) {
        await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }
}

main()
    .catch((err) => { console.error('❌', err.message); process.exitCode = 1; })
    .finally(() => pool.end());
