// Posibles clientes de la API del agente. Sin base ni Odoo. node backend/services/agenteLeads.test.js

const assert = require('assert');
const L = require('./agenteLeads');
const V = require('./agenteLeadsValidacion');

const HOY = '2026-11-04';
let n = 0;
function test(nombre, fn) {
    fn();
    n++;
    console.log(`✅ ${nombre}`);
}

// ── Zona ─────────────────────────────────────────────────────
test('zona: Pergamino, Junín y San Nicolás son prioridad 1; Rosario prioridad 2', () => {
    assert.deepStrictEqual(L.zonaDe('2477519062'), { prioridad: 1, localidad: 'Pergamino', caracteristica: '2477' });
    assert.strictEqual(L.zonaDe('2364123456').localidad, 'Junín');
    assert.strictEqual(L.zonaDe('3364123456').localidad, 'San Nicolás');
    assert.strictEqual(L.zonaDe('3415123456').prioridad, 2);
});

test('zona: fuera de los 150 km queda afuera', () => {
    assert.strictEqual(L.zonaDe('3815123456'), null); // Tucumán
    assert.strictEqual(L.zonaDe('1123456789'), null); // AMBA
    assert.strictEqual(L.zonaDe('2324123456').localidad, 'Mercedes'); // borde, sumado por Mariano
    assert.strictEqual(L.zonaDe(null), null);
});

test('excluidos: churn siempre, y los de fuera de zona', () => {
    assert.strictEqual(L.motivoExcluido({ phoneKey: '2477519062', estadoAgenda: 'churn' }), 'churn');
    assert.strictEqual(L.motivoExcluido({ phoneKey: '3815123456', estadoAgenda: 'nri' }), 'fuera_de_zona');
    assert.strictEqual(L.motivoExcluido({ phoneKey: '2477519062', estadoAgenda: 'nri' }), null);
    // Entró por el WhatsApp del negocio: lo sigue el equipo, aunque esté en zona (Churn gana)
    assert.strictEqual(L.motivoExcluido({ phoneKey: '2477519062', estadoAgenda: null, source: 'whatsapp' }), 'escribio_al_negocio');
    assert.strictEqual(L.motivoExcluido({ phoneKey: '2477519062', estadoAgenda: 'churn', source: 'whatsapp' }), 'churn');
});

// ── Cadencia ─────────────────────────────────────────────────
test('cadencia: pendiente → presentación hoy', () => {
    assert.strictEqual(L.tocaHoy({ hoy: HOY }), 'presentacion');
});

test('cadencia: recordatorio a los 7 días de la presentación, no antes', () => {
    assert.strictEqual(L.tocaHoy({ etapa: 'presentacion', fechaUltimoEnvio: '2026-10-29', hoy: HOY }), null);
    assert.strictEqual(L.tocaHoy({ etapa: 'presentacion', fechaUltimoEnvio: '2026-10-28', hoy: HOY }), 'recordatorio');
});

test('cadencia: cierre a los 14 días del recordatorio y después nada', () => {
    assert.strictEqual(L.tocaHoy({ etapa: 'recordatorio', fechaUltimoEnvio: '2026-10-21', hoy: HOY }), 'cierre');
    assert.strictEqual(L.tocaHoy({ etapa: 'recordatorio', fechaUltimoEnvio: '2026-10-22', hoy: HOY }), null);
    assert.strictEqual(L.tocaHoy({ etapa: 'cierre', fechaUltimoEnvio: '2026-01-01', hoy: HOY }), null);
});

test('cadencia: la presentación mandada a mano desde la app cuenta', () => {
    assert.strictEqual(L.tocaHoy({ presentacionManual: '2026-11-01', hoy: HOY }), null);
    assert.strictEqual(L.tocaHoy({ presentacionManual: '2026-10-20', hoy: HOY }), 'recordatorio');
});

test('cadencia: se frena si contestó, si no quiere, si está bloqueado o finalizado', () => {
    assert.strictEqual(L.tocaHoy({ hoy: HOY, respondio: true }), null);
    assert.strictEqual(L.tocaHoy({ hoy: HOY, noContactar: true }), null);
    assert.strictEqual(L.tocaHoy({ hoy: HOY, bloqueado: true }), null);
    assert.strictEqual(L.tocaHoy({ hoy: HOY, etapa: 'finalizado' }), null);
});

// ── Tope y cola ──────────────────────────────────────────────
test('tope: 15 por defecto, respeta la variable y 0 apaga', () => {
    assert.strictEqual(L.topeDiario({}), 15);
    assert.strictEqual(L.topeDiario({ AGENTE_LEADS_TOPE_DIARIO: '10' }), 10);
    assert.strictEqual(L.topeDiario({ AGENTE_LEADS_TOPE_DIARIO: '0' }), 0);
    assert.strictEqual(L.topeDiario({ AGENTE_LEADS_TOPE_DIARIO: 'x' }), 15);
    assert.strictEqual(L.topeDiario({ AGENTE_LEADS_TOPE_DIARIO: '9999' }), L.TOPE_MAX);
    assert.strictEqual(L.quedanHoy(15, 16), 0);
});

test('cola: seguimientos primero, después zona 1, estado y con nombre', () => {
    const z1 = { prioridad: 1 };
    const z2 = { prioridad: 2 };
    const cola = [
        { id: 1, toca_hoy: 'presentacion', zona: z2, estado_agenda: 'recuperar', nombre: 'A' },
        { id: 2, toca_hoy: 'presentacion', zona: z1, estado_agenda: 'nri', nombre: null },
        { id: 3, toca_hoy: 'presentacion', zona: z1, estado_agenda: 'nri', nombre: 'Beto' },
        { id: 4, toca_hoy: 'presentacion', zona: z1, estado_agenda: 'lead', nombre: null },
        { id: 5, toca_hoy: 'recordatorio', desde: '2026-11-02', zona: z2 },
        { id: 6, toca_hoy: 'cierre', desde: '2026-10-30', zona: z1 },
    ].sort(L.compararCola);
    assert.deepStrictEqual(cola.map((x) => x.id), [6, 5, 4, 3, 2, 1]);
});

test('cola: la característica en foco va antes que todo (seguimientos y presentaciones)', () => {
    const z1 = { prioridad: 1, caracteristica: '2477' };
    const salto = { prioridad: 2, caracteristica: '2474', foco: true };
    const cola = [
        { id: 1, toca_hoy: 'cierre', desde: '2026-10-30', zona: z1 },
        { id: 2, toca_hoy: 'presentacion', zona: z1, nombre: 'A', sumado_por_equipo: '2026-11-23T12:00:00.000Z' },
        { id: 3, toca_hoy: 'presentacion', zona: salto, nombre: null },
        { id: 4, toca_hoy: 'recordatorio', desde: '2026-11-10', zona: salto },
    ].sort(L.compararCola);
    assert.deepStrictEqual(cola.map((x) => x.id), [4, 3, 1, 2]);
});

test('foco: sale de leadsZona.json (Salto) y se ignora lo que no es característica', () => {
    assert.strictEqual(L.enFoco(L.zonaDe('2474123456')), true);
    assert.strictEqual(L.enFoco(L.zonaDe('2477123456')), false);
    assert.strictEqual(L.enFoco(null), false);
    assert.deepStrictEqual([...L.cargarFoco({ foco: ['2474', 'x', 341] })], ['2474', '341']);
    assert.strictEqual(L.cargarFoco({}).size, 0);
});

test('resultado: no_contactar y ya_en_odoo no se pisan; sin_respuesta sí', () => {
    assert.strictEqual(L.errorResultado(null, 'interesado'), null);
    assert.strictEqual(L.errorResultado('sin_respuesta', 'interesado'), null);
    assert.ok(L.errorResultado('no_contactar', 'interesado'));
    assert.ok(L.errorResultado('ya_en_odoo', 'no_interesado'));
});

// ── Validación ───────────────────────────────────────────────
test('validación: query de leads', () => {
    const ok = V.validarQueryLeads({ para_hoy: 'true', no_contactar: 'todos', limit: '15' });
    assert.deepStrictEqual(ok.errors, []);
    assert.strictEqual(ok.value.para_hoy, true);
    assert.strictEqual(ok.value.no_contactar, null);
    assert.strictEqual(ok.value.limit, 15);
    assert.strictEqual(V.validarQueryLeads({}).value.no_contactar, undefined);
    assert.strictEqual(V.validarQueryLeads({ etapa: 'dia_7' }).errors[0].campo, 'etapa');
    assert.strictEqual(V.validarQueryLeads({ para_hoy: 'si' }).errors[0].campo, 'para_hoy');
});

test('validación: envío pide etapa de leads, mensaje e id_externo; nada de IVA', () => {
    assert.deepStrictEqual(V.validarEnvioLead({ etapa: 'presentacion', mensaje: 'Hola', id_externo: 'grok-lead-1-p' }).errors, []);
    const mal = V.validarEnvioLead({ etapa: 'dia_1', mensaje: '', otro: 1 });
    assert.deepStrictEqual(mal.errors.map((e) => e.campo).sort(), ['etapa', 'id_externo', 'mensaje', 'otro']);
    assert.strictEqual(V.validarEnvioLead({ etapa: 'cierre', mensaje: 'Precio + IVA', id_externo: 'x' }).errors[0].campo, 'mensaje');
});

test('validación: mensaje de la charla', () => {
    const now = new Date('2026-11-04T15:00:00Z');
    assert.deepStrictEqual(V.validarMensajeLead({ tipo: 'recibido', mensaje: 'Me interesa' }, now).errors, []);
    assert.strictEqual(V.validarMensajeLead({ tipo: 'recibido', mensaje: 'x', fecha: '2026-12-01T10:00:00-03:00' }, now).errors[0].campo, 'fecha');
    assert.strictEqual(V.validarMensajeLead({ tipo: 'otro', mensaje: 'x' }, now).errors[0].campo, 'tipo');
});

test('validación: PATCH de lead', () => {
    assert.deepStrictEqual(V.validarLeadPatch({ resultado: 'interesado', nota: 'Quiere lista de bazar' }).errors, []);
    assert.deepStrictEqual(V.validarLeadPatch({ no_contactar: true }).errors, []);
    assert.strictEqual(V.validarLeadPatch({ resultado: 'no_contactar' }).errors[0].campo, 'resultado');
    assert.strictEqual(V.validarLeadPatch({ nota: 'solo nota' }).errors[0].campo, 'body');
    assert.ok(V.validarLeadPatch({ no_contactar: true, resultado: 'interesado' }).errors.length);
});

// ── Alta manual (3.8.0) ──────────────────────────────────────
test('origen: solo agente_manual es manual; agenda y altas de la app son agenda', () => {
    assert.strictEqual(L.origenDe('agente_manual'), 'manual');
    assert.strictEqual(L.origenDe('google_contacts'), 'agenda');
    assert.strictEqual(L.origenDe('manual'), 'agenda');
    assert.strictEqual(L.origenDe(null), 'agenda');
});

test('manual: fuera de zona no se excluye, Churn sí; los de agenda siguen igual', () => {
    assert.strictEqual(L.motivoExcluido({ phoneKey: '3815123456', estadoAgenda: null, origen: 'manual' }), null);
    assert.strictEqual(L.motivoExcluido({ phoneKey: '3815123456', estadoAgenda: 'churn', origen: 'manual' }), 'churn');
    assert.strictEqual(L.motivoExcluido({ phoneKey: '3815123456', estadoAgenda: null }), 'fuera_de_zona');
    assert.strictEqual(L.motivoExcluido({ phoneKey: '3815123456', estadoAgenda: null, origen: 'agenda' }), 'fuera_de_zona');
});

test('característica: 11, de 3 y de 4 dígitos', () => {
    assert.strictEqual(L.caracteristicaDe('1123456789'), '11');
    assert.strictEqual(L.caracteristicaDe('3815123456'), '381');
    assert.strictEqual(L.caracteristicaDe('2477632211'), '2477');
    assert.strictEqual(L.caracteristicaDe('2966123456'), '2966');
    assert.strictEqual(L.caracteristicaDe('123'), null);
});

test('zonaLead: en el mapa igual que siempre; manual fuera del mapa = prioridad 2', () => {
    assert.deepStrictEqual(L.zonaLead({ phoneKey: '2477632211', origen: 'manual' }), { prioridad: 1, localidad: 'Pergamino', caracteristica: '2477' });
    assert.deepStrictEqual(L.zonaLead({ phoneKey: '3815123456', origen: 'manual', ciudad: 'Tucumán' }), { prioridad: 2, localidad: 'Tucumán', caracteristica: '381' });
    assert.deepStrictEqual(L.zonaLead({ phoneKey: '1123456789', origen: 'manual' }), { prioridad: 2, localidad: null, caracteristica: '11' });
    assert.strictEqual(L.zonaLead({ phoneKey: '3815123456', origen: 'agenda' }), null);
});

test('ciudad del alta: la del body gana; si no, la zona; si no, el mapa nacional; si no, null', () => {
    assert.deepStrictEqual(L.ciudadAlta({ ciudad: null, phoneKey: '2477632211' }), { ciudad: 'Pergamino', inferida: true });
    assert.deepStrictEqual(L.ciudadAlta({ ciudad: 'Rojas', phoneKey: '2477632211' }), { ciudad: 'Rojas', inferida: true });
    assert.deepStrictEqual(L.ciudadAlta({ ciudad: null, phoneKey: '3415123456' }), { ciudad: 'Rosario', inferida: true });
    assert.deepStrictEqual(L.ciudadAlta({ ciudad: null, phoneKey: '3815123456' }), { ciudad: 'San Miguel de Tucumán', inferida: true });
    assert.deepStrictEqual(L.ciudadAlta({ ciudad: null, phoneKey: '1123456789' }), { ciudad: 'Buenos Aires (AMBA)', inferida: true });
    assert.deepStrictEqual(L.ciudadAlta({ ciudad: null, phoneKey: '9999123456' }), { ciudad: null, inferida: false });
});

test('localidad por característica: zona primero, después el mapa nacional de la más larga a la más corta', () => {
    assert.strictEqual(L.localidadPorCaracteristica('2478123456'), 'Arrecifes / Capitán Sarmiento');
    assert.strictEqual(L.localidadPorCaracteristica('2284123456'), 'Olavarría');
    assert.strictEqual(L.localidadPorCaracteristica('2202123456'), 'González Catán');
    assert.strictEqual(L.localidadPorCaracteristica('2201234567'), 'Merlo');
    assert.strictEqual(L.localidadPorCaracteristica('2995123456'), 'Neuquén');
    // Concordia y Santiago del Estero tienen números locales que empiezan con 4 y 5
    assert.strictEqual(L.localidadPorCaracteristica('3454123456'), 'Concordia');
    assert.strictEqual(L.localidadPorCaracteristica('3855123456'), 'Santiago del Estero');
    assert.strictEqual(L.localidadPorCaracteristica('12345'), null);
    assert.strictEqual(L.localidadPorCaracteristica(null), null);
});

test('cola: un manual fuera del mapa va con las presentaciones de prioridad 2', () => {
    const base = { toca_hoy: 'presentacion', estado_agenda: null, nombre: 'x' };
    const cola = [
        { ...base, id: 3, zona: { prioridad: 2 } },
        { ...base, id: 2, zona: { prioridad: 1 } },
        { ...base, id: 1, toca_hoy: 'recordatorio', desde: '2026-11-01', zona: { prioridad: 2 } },
    ].sort(L.compararCola);
    assert.deepStrictEqual(cola.map((x) => x.id), [1, 2, 3]);
});

test('validación: alta manual normaliza el celular y completa nombre con contacto', () => {
    const ok = V.validarLeadNuevo({ contacto: 'Lucía Fernández', nombre: 'Bazar Lucía', telefono: '02477 15-632211', direccion: 'Alem 1200', rubro: 'Bazar' });
    assert.deepStrictEqual(ok.errors, []);
    assert.strictEqual(ok.value.phone_key, '2477632211');
    assert.strictEqual(ok.value.nombre, 'Bazar Lucía');
    assert.strictEqual(ok.value.ciudad, null);
    const sinNombre = V.validarLeadNuevo({ contacto: 'Lucía', telefono: '+54 9 2477 63-2211' });
    assert.strictEqual(sinNombre.value.nombre, 'Lucía');
    assert.strictEqual(sinNombre.value.phone_key, '2477632211');
});

test('validación: alta manual rechaza teléfono inválido, U+FFFD y campos de más', () => {
    assert.strictEqual(V.validarLeadNuevo({ contacto: 'X', telefono: '1234' }).errors[0].campo, 'telefono');
    assert.strictEqual(V.validarLeadNuevo({ contacto: 'Luc�a', telefono: '2477632211' }).errors[0].campo, 'contacto');
    const extra = V.validarLeadNuevo({ contacto: 'X', telefono: '2477632211', origen: 'agenda', etapa: 'cierre' });
    assert.deepStrictEqual(extra.errors.map((e) => e.campo).sort(), ['etapa', 'origen']);
    assert.deepStrictEqual(V.validarLeadNuevo({ telefono: '2477632211' }).errors.map((e) => e.campo), ['contacto']);
    assert.strictEqual(V.validarLeadNuevo({ contacto: 'X', telefono: '2477632211', rubro: 'r'.repeat(101) }).errors[0].campo, 'rubro');
    assert.strictEqual(V.validarLeadNuevo([]).errors[0].campo, 'body');
});

test('validación: si_existe y origen en los query', () => {
    assert.strictEqual(V.validarQueryAlta({}).value.devolverExistente, false);
    assert.strictEqual(V.validarQueryAlta({ si_existe: 'devolver' }).value.devolverExistente, true);
    assert.strictEqual(V.validarQueryAlta({ si_existe: 'pisar' }).errors[0].campo, 'si_existe');
    assert.strictEqual(V.validarQueryLeads({ origen: 'manual' }).value.origen, 'manual');
    assert.strictEqual(V.validarQueryLeads({ origen: 'web' }).errors[0].campo, 'origen');
});

// ── Sumados desde el tablero (nota 249) ──────────────────────
test('sumado: pasa la zona y escribio_al_negocio, nunca Churn', () => {
    assert.strictEqual(L.motivoExcluido({ phoneKey: '3815123456', estadoAgenda: null, sumado: true }), null);
    assert.strictEqual(L.motivoExcluido({ phoneKey: '2477519062', estadoAgenda: null, source: 'whatsapp', sumado: true }), null);
    assert.strictEqual(L.motivoExcluido({ phoneKey: '2477519062', estadoAgenda: 'churn', sumado: true }), 'churn');
});

test('sumado: va primero entre las presentaciones, después de los seguimientos', () => {
    const z1 = { prioridad: 1 };
    const z2 = { prioridad: 2 };
    const cola = [
        { id: 1, toca_hoy: 'presentacion', zona: z1, estado_agenda: 'lead', nombre: 'A' },
        { id: 2, toca_hoy: 'presentacion', zona: z2, nombre: null, sumado_por_equipo: '2026-11-23T13:00:00.000Z' },
        { id: 3, toca_hoy: 'presentacion', zona: null, nombre: null, sumado_por_equipo: '2026-11-23T12:00:00.000Z' },
        { id: 4, toca_hoy: 'recordatorio', desde: '2026-11-02', zona: z2 },
    ].sort(L.compararCola);
    assert.deepStrictEqual(cola.map((x) => x.id), [4, 3, 2, 1]);
});

test('estadoBot: quién se puede sumar al bot', () => {
    assert.strictEqual(L.estadoBot({ phoneKey: '2477519062' }).estado, 'disponible');
    assert.deepStrictEqual(L.estadoBot({ phoneKey: null }), { estado: 'no_puede', motivo: 'sin_telefono' });
    assert.strictEqual(L.estadoBot({ phoneKey: '2477519062', noContactar: true }).motivo, 'no_contactar');
    assert.strictEqual(L.estadoBot({ phoneKey: '2477519062', estadoAgenda: 'churn' }).motivo, 'no_contactar');
    assert.strictEqual(L.estadoBot({ phoneKey: '2477519062', crmEtapa: 'templado' }).motivo, 'lo_sigue_el_equipo');
    assert.strictEqual(L.estadoBot({ phoneKey: '2477519062', respondioAlBot: true }).motivo, 'respondio_al_bot');
    assert.strictEqual(L.estadoBot({ phoneKey: '2477519062', etapa: 'presentacion' }).estado, 'en_cadencia');
    assert.strictEqual(L.estadoBot({ phoneKey: '2477519062', etapa: 'finalizado' }).estado, 'terminado');
    assert.strictEqual(L.estadoBot({ phoneKey: '2477519062', sumado: true }).estado, 'sumado');
});

test('ficha comercial: sin perfil da nulls y la primera pregunta de Conocer', () => {
    const f = L.fichaComercial(null, { city: null, rubro: null }, [{ id: 1, pregunta: '¿Mínimo?', respuesta: '$50.000' }]);
    assert.strictEqual(f.resumen, null);
    assert.strictEqual(f.resumen_por, null);
    assert.strictEqual(f.ciudad, null);
    assert.strictEqual(f.objetivos.siguiente.id, 'ubicacion');
    assert.strictEqual(f.objetivos.conocer[0].pregunta.startsWith('¿De qué ciudad'), true);
    assert.deepStrictEqual(f.objetivos.informar, [{ id: 1, pregunta: '¿Mínimo?', respuesta: '$50.000', hecho: false }]);
    assert.strictEqual(f.objetivos.listo_para_precios, false);
});

test('ficha comercial: resumen vacío es null, el perfil pisa al lead y lo informado cuenta', () => {
    const perfil = { resumen: '   ', resumen_por: 'manual', resumen_at: '2026-11-23T12:43:18Z', ciudad: 'Pergamino', tiene_local: 'local', intereses: 'bazar' };
    const f = L.fichaComercial(perfil, { city: 'Rojas', rubro: 'Ferretería' },
        [{ id: 7, pregunta: '¿Mínimo?', respuesta: '$50.000' }], new Map([[7, { fuente: 'bot', fecha: '2026-11-20' }]]));
    assert.strictEqual(f.resumen, null);
    assert.strictEqual(f.resumen_at, null);
    assert.strictEqual(f.ciudad, 'Pergamino');
    assert.strictEqual(f.rubro, 'Ferretería');
    assert.strictEqual(f.objetivos.conocer[0].valor, 'Pergamino · tiene local');
    assert.strictEqual(f.objetivos.informar[0].hecho, true);
    assert.strictEqual(f.objetivos.siguiente, null);
    assert.strictEqual(f.objetivos.listo_para_precios, true);
    const conResumen = L.fichaComercial({ resumen: 'Tiene ferretería', resumen_por: 'claude', resumen_at: '2026-11-22T21:50:35Z' }, {});
    assert.strictEqual(conResumen.resumen, 'Tiene ferretería');
    assert.strictEqual(conResumen.resumen_at, '2026-11-22T21:50:35.000Z');
});

console.log(`\n✅ ${n} tests de leads OK`);
