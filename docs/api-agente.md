# API del agente (Grok Bot)

API REST para que Grok Bot haga el seguimiento por WhatsApp de los **clientes nuevos** de Neggo: un mensaje el día 1, el día 7 y el día 15 después de la primera compra.

- Va bajo `/api/agente`. Especificación completa en `GET /api/agente/openapi.json` y Swagger UI en `GET /api/agente/docs`. Las dos son públicas y no tienen datos.
- **No escribe nada en Odoo.** Lee Odoo y la base local. Solo escribe en `crm_bot_seguimiento`, `crm_bot_interacciones` y `crm_bot_feedback`, y en `crm_events` cuando un cliente pide que no le escriban.
- Código: `backend/routes/agente.js`, `backend/services/agenteService.js`, `agenteNuevos.js` (cálculo y cadencia, lógica pura), `agenteImportantes.js` (clientes importantes, fase 1), `agenteInactivos.js` (clientes inactivos, lógica pura) y `agenteValidacion.js`. Config: `backend/config/importantes.json` y `backend/config/inactivos.json`. Migraciones `048_agente_bot.sql`, `049_agente_envios.sql`, `050_agente_reservas.sql` y `059_agente_inactivos.sql`.
- Versión viva: **3.8.0** (alta manual de posibles clientes, `POST /leads`). 3.7.0: clientes inactivos. 3.6.0: posibles clientes, ver al final. Antes, 3.5.0. `GET /clientes/importantes` (solo lectura) y bloque `importante` en `GET /clientes/{id}`. Pedidos activos: por defecto se excluyen de la lista los que tienen cotización enviada u orden abierta con saldo; ver sección abajo. Clientes inactivos con su propio seguimiento (primer y segundo toque): ver sección abajo.
- Servidor de prueba (solo `/api/agente`, sin jobs): `node backend/scripts/agentePrueba.js` con `DATABASE_URL` apuntando a una copia de la base.

## Configuración

En el `.env`:

```
# Generar con: openssl rand -hex 32
AGENTE_API_KEY=...
# Opcional: base del link a la tienda (si no, usa ODOO_URL)
WHATSAPP_SHOP_URL=
```

Sin `AGENTE_API_KEY`, o con menos de 32 caracteres, todos los endpoints de datos responden **503** (`API del agente deshabilitada`). Así nunca queda abierta. Después de cambiar la clave hay que recrear el backend (`docker compose up -d backend`) y recargar nginx.

Cómo la alcanza Grok (red local o Cloudflare Tunnel) está fuera de este cambio.

## La cadencia la calcula la API

- **Día N** = fecha de la primera compra + N, en hora de Argentina. Si el cliente vuelve a comprar, la cadencia sigue igual.
- Cada mensaje se puede mandar en un rango de días:

  | Mensaje | Días |
  |---|---|
  | `dia_1` | 1 a 6 |
  | `dia_7` | 7 a 14 |
  | `dia_15` | 15 a 20 |

  El margen cubre fines de semana y feriados. Si el cliente entra tarde (por ejemplo, el día 9), le toca el mensaje de ese rango y los anteriores se saltean.
- Cada cliente trae `toca_hoy` (`dia_1`, `dia_7`, `dia_15` o `null`), `vence` (el último día para mandarlo), `dias_desde_compra`, `respuesta_pendiente` y `puede_enviar_ahora`. Este último vale `true` si le toca algo, tiene teléfono válido, no hay una respuesta sin atender y estamos en horario.
- `seguimiento.etapa` es la **última etapa enviada**: `pendiente` (todavía nada) → `dia_1` → `dia_7` → `dia_15`. `finalizado` quiere decir que la cadencia está cerrada (no contactar, o la cerró el equipo).
- **Horario de envío:** lunes a viernes de 9 a 18, hora de Argentina. No se tienen en cuenta los feriados (decisión del equipo). Fuera de ese horario, la reserva devuelve 409 `fuera_de_horario`, y `meta.abre_a` dice cuándo vuelve a abrir.
- La ventana de `clientes/nuevos` es de **21 días** por defecto, para que el día 15 no se pierda.

## Envío en dos pasos

Así un mensaje no sale sin poder registrarse:

1. **Reservar:** `POST /clientes/{id}/envios` con `{ etapa, mensaje, id_externo, productos_recomendados }`.
   - Valida todo con la hora del servidor: horario, no contactar, teléfono, respuesta pendiente, que la etapa sea la que toca y que no se haya enviado ni esté reservada.
   - Bloquea la etapa durante 10 minutos (`reservado_hasta`).
2. **Mandar el WhatsApp.** El bot de envío puede consultar `GET /envios/{id_externo}`:
   - `reservado`: lo puede mandar.
   - `enviado`: ya salió, no lo tiene que repetir.
   - `cancelado` o `vencido`: no lo tiene que mandar.
3. **Confirmar** con `POST /envios/{id_externo}/confirmar`. Guarda la hora del servidor, avanza la etapa y calcula la próxima acción. Se confirma aunque la reserva haya vencido o el cliente haya pedido no contactar en el medio: el mensaje salió y tiene que quedar registrado. Si el WhatsApp no salió, `POST /envios/{id_externo}/cancelar` libera la etapa.

Todos los pasos se pueden reintentar con el mismo `id_externo` y el mismo contenido: devuelven lo ya hecho con `repetido: true` y no duplican nada. Un índice único impide tener dos reservas o envíos activos de la misma etapa.

- Si se repite el `id_externo` con otro mensaje, otra etapa u otros productos, la API responde 409 `id_externo_distinto`.
- Una reserva cancelada (409 `reserva_cancelada`) o vencida (409 `reserva_vencida`) no se reusa: hay que reservar con un `id_externo` nuevo.
- Si el cliente pide no contactar mientras tiene una reserva activa, la reserva pasa a `cancelado` con `motivo_cancelacion: no_contactar` y el bot no la manda. Si ya la había mandado, se puede confirmar igual.
- La ficha muestra `reserva_activa`, y mientras exista, `puede_enviar_ahora` es false.
- Confirmar y cancelar responden 200; `repetido` dice si ya estaba hecho.
- `AGENTE_RESERVA_SEGUNDOS` acorta el tiempo de la reserva para pruebas (por defecto, 600).

`POST /clientes/{id}/interacciones` queda para la conversación: las respuestas del cliente (`recibido`) y lo que Grok contesta fuera de la cadencia. Acepta `id_externo` opcional para no duplicar.

**Respuesta pendiente:** si el cliente contestó después del último mensaje enviado, no se puede reservar el siguiente (409 `respuesta_pendiente`). Grok primero contesta, o marca la respuesta como revisada con `POST /clientes/{id}/revisado`. El filtro `clientes/nuevos?con_respuesta_pendiente=true` trae a los que contestaron.

## No contactar

- `PATCH /clientes/{id}` con `no_contactar: true` pone la etapa en `finalizado`, borra la próxima acción y deja una nota en la ficha del cliente en el CRM.
- Desde ahí, todo envío da 409 y la etapa no se puede reabrir.
- **El agente no lo puede desmarcar** (409). Lo hace el equipo.
- Las respuestas de WhatsApp las recibe Grok en su propio WhatsApp. Detectar un "no me escriban más" es tarea de Grok, que en ese caso lo marca.
- Antes de cada mensaje, Grok vuelve a pedir `GET /clientes/{id}`, que está en vivo y sin caché.

## Otras reglas

- **Compra** = ticket del POS de Neggo en `paid`, `done` o `invoiced`, con la misma definición que el CRM. Si varios tickets cobran el mismo pedido de venta (seña y saldo), son **una sola compra**. Cada compra trae `vendedor` y `formas_pago`. El `monto` es lo que se cobró en el ticket: incluye señas y envíos, que no aparecen en `productos` (ahí solo van los productos físicos).
- Quedan afuera "Consumidor Final", "RMA" y los tickets sin cliente. Preventas no cuenta.
- **Rubro:** es el del **módulo comercial** (Clientes): la categoría en la que más compró en los últimos 12 meses. Si el cliente todavía no está en el cálculo diario (compró por primera vez hoy), se calcula con la misma regla. `categorias_compradas` muestra el reparto por rubro con porcentajes.
- **Precios:** son el precio final, con IVA incluido.
- **Productos:** se ordenan por facturación de los últimos 90 días (`orden=vendidos` ordena por unidades). `rubro` acepta hasta 5 rubros separados por coma; uno que no existe da 422 con la lista de los válidos. `precio_min` filtra por precio. `excluir_compras_de={cliente}` saca lo que el cliente ya compró y `solo_publicados=true` deja los que tienen link e imagen. Cada producto trae `precio_actualizado`, que es cuándo se leyó el precio de Odoo. En Odoo no hay presentación mayorista (bulto, cantidad mínima): si existe, está en el nombre. Vienen `product_id`, que es el mismo id que los productos de las compras, y `template_id`, que es el de la URL y la imagen. Los nombres llegan sin el código interno `[BB88150]`.
- **Stock:** Neggo no lleva stock en Odoo (archivar = agotado). `stock: true` quiere decir "disponible".
- `clientes/nuevos` lee las compras en vivo de Odoo con una caché de 5 minutos (`?refresh=1` la saltea). La etapa, `no_contactar` y `toca_hoy` se leen siempre al momento. Por defecto no vienen los que pidieron no recibir mensajes (`no_contactar=todos` trae a todos). Con `para_hoy=true` vienen solo los que tienen un mensaje para hoy. El orden es estable: fecha de primera compra desc y después id.
- Fechas en hora de Argentina (UTC−3): `YYYY-MM-DD` y datetimes `2026-10-22T10:15:00-03:00`. `ultimo_contacto` nunca retrocede.
- Textos en UTF-8. Si llegan con caracteres rotos, se rechazan con 422.
- `telefono: null` quiere decir que el número de Odoo no es un celular válido: no se le escribe. `contacto: null` quiere decir que no se sabe el nombre de la persona: se saluda sin nombre.

## Errores

| Código | Cuándo |
|---|---|
| 401 | Falta la API key o es incorrecta |
| 404 | Cliente o ruta inexistente |
| 409 | La operación no corresponde (ver `codigo`) |
| 422 | Validación: `details` es `[{ campo, error }]` |
| 502 | Odoo no responde (`No pude leer Odoo`) |
| 503 | `AGENTE_API_KEY` sin configurar |
| 500 | Cualquier otro error |

Todos los errores traen `codigo`, que es estable:

- **En los 409:** `fuera_de_horario`, `no_contactar`, `sin_telefono`, `respuesta_pendiente`, `etapa_no_corresponde`, `ya_enviado`, `etapa_reservada`, `reserva_cancelada`, `reserva_vencida`, `transicion_invalida`, `id_externo_usado`, `id_externo_distinto`.
- **El resto:** `api_key_invalida`, `no_encontrado`, `datos_invalidos`, `odoo_caido`, `deshabilitada`, `error_interno`.

## Ejemplos curl

```bash
API=http://localhost:3000/api/agente
KEY=tu_api_key

# A quién le toca un mensaje hoy
curl -s -H "Authorization: Bearer $KEY" "$API/clientes/nuevos?para_hoy=true"

# Ficha en vivo, justo antes de mandar
curl -s -H "Authorization: Bearer $KEY" "$API/clientes/123"

# 1) Reservar el mensaje del día 7 (reintentar con el mismo id_externo no duplica)
curl -s -X POST -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"etapa":"dia_7","mensaje":"¡Hola José! ¿Cómo te fue con...?","id_externo":"grok-123-dia_7","productos_recomendados":[33882]}' \
  "$API/clientes/123/envios"

# 2) El bot de WhatsApp chequea antes de mandar
curl -s -H "Authorization: Bearer $KEY" "$API/envios/grok-123-dia_7"

# 3) Salió: confirmar. Si no salió: cancelar
curl -s -X POST -H "Authorization: Bearer $KEY" "$API/envios/grok-123-dia_7/confirmar"
curl -s -X POST -H "Authorization: Bearer $KEY" "$API/envios/grok-123-dia_7/cancelar"

# El cliente contestó y no hace falta responder: marcar revisado
curl -s -X POST -H "Authorization: Bearer $KEY" "$API/clientes/123/revisado"

# Respuesta del cliente
curl -s -X POST -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"tipo":"recibido","mensaje":"Bien, gracias","id_externo":"wa-3EB0C1"}' \
  "$API/clientes/123/interacciones"

# Productos que más facturan de sus 2 rubros principales, sin lo que ya compró, publicados
curl -s -H "Authorization: Bearer $KEY" "$API/productos?rubro=Tecnolog%C3%ADa,Bazar&excluir_compras_de=123&solo_publicados=true&precio_min=3000"

# El cliente pidió que no le escriban más
curl -s -X PATCH -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"no_contactar":true}' "$API/clientes/123"

# Guardar el nombre de la persona con la que se habla
curl -s -X PATCH -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"contacto":"José Pérez"}' "$API/clientes/123"

# Cerrar la cadencia a mano
curl -s -X PATCH -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"etapa":"finalizado"}' "$API/clientes/123/seguimiento"

# Feedback del agente sobre la API, y leerlo
curl -s -X POST -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"tipo":"falta","endpoint":"/productos","mensaje":"Me sirve el precio por bulto"}' "$API/feedback"
curl -s -H "Authorization: Bearer $KEY" "$API/feedback"
```

En Windows, `curl` manda los argumentos de `-d` en la codificación de la consola y las tildes llegan rotas (la API responde 422). Para probar textos con tildes, guardá el JSON en un archivo UTF-8 y mandalo con `--data-binary @archivo.json`.

## Pedidos activos (3.5.0)

Para no escribirle a un cliente que ya tiene algo en curso en Odoo, la lista de importantes mira `sale.order` de la company Neggo **en vivo** (fuera del caché de 5 minutos).

Un pedido cuenta como activo si cumple **alguno**:

1. **cotizacion_enviada:** `state = sent` y `date_order` dentro de los últimos `pedido_activo.dias_cotizacion` días (default 30).
2. **orden_abierta:** `state = sale`, `date_order` dentro de `pedido_activo.dias_orden` días (default 60), y saldo sin cobrar `amount_unpaid` ≥ `saldo_minimo` (default $50.000; `saldo_minimo_pct` default 0, si es > 0 el umbral es el mayor de los dos). Las cotizaciones enviadas cuentan sin importar el monto. Motivo: en Neggo se cobra en el POS (seña + saldo sobre la misma orden); restos chicos de redondeo no cuentan. `delivery_status` / `invoice_status` no sirven.
3. **borrador:** `state = draft` solo si `pedido_activo.incluir_borradores` es true (default false); misma ventana que la cotización.

Config en `backend/config/importantes.json` → `pedido_activo` (`excluir_por_defecto` default true). Matching: `partner_id child_of` los ids de la lista; si el partner no está en la lista, se usa `commercial_partner_id` o `parent_id`. Companies: Neggo y, si `pedido_activo.incluir_preventas` (default true), también Preventas (company "Precompras"), donde viven las órdenes de preventa con seña + saldo; cada pedido trae `compania: neggo | preventas`.

- `GET /clientes/importantes`: cada ítem trae `pedido_activo` (`null` o `{ tiene: true, pedidos: [...] }` ordenados por fecha desc). Query `incluir_pedido_activo` (default `false`): si es false y `excluir_por_defecto`, se sacan de la lista **después** de motivo / no_contactar / con_respuesta_pendiente y **antes** de paginar. `meta.excluidos_pedido_activo` (siempre) y `meta.filtros.incluir_pedido_activo`.
- `GET /clientes/{id}`: `data.pedido_activo` y, si hay bloque importante, `data.importante.pedido_activo`.

### Changelog 3.5.0

- Nuevo bloque `pedido_activo` en importantes y en la ficha del cliente.
- Query `incluir_pedido_activo` y `meta.excluidos_pedido_activo` en `GET /clientes/importantes`.
- Config `pedido_activo` en `importantes.json` (umbrales de saldo y ventanas).

## Clientes inactivos (3.7.0)

`inactivo = dias_sin_comprar > dias_min AND dias_sin_comprar <= dias_max AND total_historico >= monto_historico_min AND cantidad_compras >= compras_min AND NOT excluido`.

- Mismas compras que nuevos e importantes (tickets del POS de Neggo; seña y saldo de un pedido = una compra). `dias_sin_comprar` en hora de Argentina; 60 días justos no entran.
- Excluidos (en este orden, cada uno cuenta una vez en `meta.excluidos`): marca manual (`PATCH /clientes/{id}/inactivo`), pedido activo (misma regla que importantes), cadencia de nuevos (primera compra en los últimos 21 días y etapa distinta de finalizado) y quien hoy es importante con los defaults de `importantes.json`.
- Config en `backend/config/inactivos.json`: `dias_min` 60, `dias_max` 365, `monto_historico_min` 0, `compras_min` 1, `reintento_dias` 15, `max_toques` 2 (1 o 2), `pausa_entre_flujos_dias` 3. Una clave fuera de rango usa el default y avisa en el log.
- La lectura de Odoo (un año y un día de clientes, con toda su historia) se comparte con importantes en la misma caché de 5 minutos: la primera llamada tarda lo mismo que importantes (~19 s medidos el 04/11/2026) y las siguientes ~0,3 s. Los pedidos activos se leen en vivo.
- `intervalo_habitual_dias`: mediana de días entre compras de **toda la historia** (en importantes es de los últimos 365 días), null con menos de 3 compras. `top_productos`: hasta 10, por veces y después por cantidad; empate, el id más chico. `categorias_compradas`: de toda la historia.

Seguimiento (tabla `crm_bot_seguimiento_inactivo`, envíos en `crm_bot_interacciones` con `flujo = 'inactivos'`, `tipo_inactivo` y `ciclo_desde` = fecha de la última compra):

1. `primer_toque`: es inactivo y no recibió ningún toque desde su última compra.
2. `segundo_toque`: desde el primer toque pasaron `reintento_dias` sin respuesta ni compra.
3. Con `max_toques` toques el ciclo se cierra. Si contesta después de un toque, no hay más toques en ese ciclo (mientras la respuesta está pendiente, `toca_hoy` es null).
4. Si vuelve a comprar sale de la lista; cuando pase otra vez los 60 días arranca otro ciclo (el guardado es de otra compra y no cuenta).
5. Convivencia: un mensaje por día entre todos los flujos (`ya_contactado_hoy`) y pausa de `pausa_entre_flujos_dias` desde el último enviado de cualquier flujo (`pausa_entre_flujos`). Una sola reserva activa por cliente, de cualquier flujo (también se chequea al reservar de nuevos).
6. `vence` = hoy + 2 días hábiles.

`POST /clientes/{id}/envios` acepta `tipo_inactivo` en lugar de `etapa` (exactamente uno, si no 422). `POST /envios/{id}/confirmar` acepta `enviado_at` opcional (no futuro, con 1 minuto de margen, ni anterior a la reserva) para los dos flujos. `GET /clientes/{id}` trae el bloque `inactivo`. `GET /clientes/inactivos/resumen` es el tablero; `recuperados_30d` cuenta a los que recibieron un toque confirmado y volvieron a comprar dentro de los 30 días siguientes, con esa compra en los últimos 30 días.

### Changelog 3.7.0

- `GET /clientes/inactivos`, `GET /clientes/inactivos/resumen`, `PATCH /clientes/{id}/inactivo`, `PATCH /clientes/{id}/seguimiento-inactivo`.
- `tipo_inactivo` en envíos; `flujo` y `tipo_inactivo` en `Interaccion` y en `reserva_activa`; `enviado_at` en confirmar.
- Códigos nuevos: `no_es_inactivo`, `ciclo_cerrado`, `tipo_no_corresponde`, `en_flujo_nuevos`, `ya_contactado_hoy`, `pausa_entre_flujos`.
- Migración 059.

## Cómo lo usa Grok

Flujo diario, de lunes a viernes de 9 a 18:

1. Pide `clientes/nuevos?para_hoy=true` y ordena por `vence`, para atender primero a los que se les termina el rango.
2. Atiende a los que tienen `respuesta_pendiente`: contesta (`POST interacciones`, `enviado`) o marca `POST clientes/{id}/revisado`.
3. Para cada cliente con `puede_enviar_ahora: true`:
   1. `GET clientes/{id}` para confirmar al momento.
   2. Arma el mensaje con las compras, el `rubro` y `categorias_compradas`. Para el día 15 pide `productos?rubro=<sus 2 o 3 rubros>&excluir_compras_de=<id>&solo_publicados=true`.
   3. Reserva con `POST clientes/{id}/envios` (`etapa = toca_hoy`, `id_externo` propio, `productos_recomendados`).
   4. Manda el WhatsApp, solo si la reserva dio 201 o 200.
   5. Confirma con `POST envios/{id_externo}/confirmar`. Si no salió, cancela.
4. Cuando el cliente contesta, hace `POST interacciones` con `tipo: "recibido"`. Si se presenta, guarda su nombre con `PATCH clientes/{id}` (`contacto`).
5. Si el cliente pide que no le escriban, hace `PATCH clientes/{id}` con `no_contactar: true`.
6. Si un dato no le alcanza o algo no anda, lo cuenta en `POST feedback`.

## Posibles clientes (3.6.0)

Seguimiento por WhatsApp de los **posibles clientes** (`crm_leads`): contactos que todavía no compraron (de la agenda o de visitas). Código: `services/agenteLeads.js` (cadencia, zona y cola, lógica pura), `agenteLeadsService.js`, `agenteLeadsValidacion.js`. Migración `060_agente_leads.sql` (tablas `crm_bot_lead_seguimiento` y `crm_bot_lead_mensajes`, aparte de las de clientes).

**A quién se le escribe**
- Solo a los celulares de la **zona**: `backend/config/leadsZona.json` (150 km de Pergamino). Va primero `prioridad_1` (Pergamino, Rojas, Junín, San Nicolás, Colón, Arrecifes y Venado Tuerto) y después `prioridad_2`. Para sumar una característica, se agrega ahí y se reinicia el backend.
- **Foco**: las características de `foco` en `leadsZona.json` (hoy `2474`, Salto) van **antes que todos** en `GET /leads?para_hoy=true`: primero sus recordatorios y cierres, después sus presentaciones, y recién ahí el resto de la cola como siempre. El tope de 15 por día no cambia. Cada lead trae `zona.foco`. Para sacarlo, dejar `"foco": []` y reiniciar el backend.
- **Nunca a los de Churn** (nos bloquearon o no quieren que los contactemos). El que le pide al bot que no le escriba **pasa a Churn**.
- NRI = no les llegan las difusiones (no agendaron el número): entran.
- **Nunca a los que entraron por el WhatsApp del negocio** (3.10.0, `source = 'whatsapp'`): escribieron o les escribió el equipo, así que ya los sigue una persona. No aparecen en `GET /leads` y la reserva da 409 `escribio_al_negocio`. Se cuentan en `excluidos.escribio_al_negocio` del resumen.
- **Sumados por el equipo** (nota 249): desde el tablero de WhatsApp el equipo puede sumar prospectos que no contestaron. Esos traen `sumado_por_equipo` (fecha) y van **primeros** entre las presentaciones de `GET /leads?para_hoy=true`, aunque hayan entrado por el WhatsApp del negocio o estén fuera de la zona (Churn y `no_contactar` siguen afuera). Ya les escribieron desde el número del negocio y no contestaron: presentate igual que siempre.
- Ni a los que **ya compraron**: salen del listado y se siguen como clientes. Se cruza con la lista de Clientes en cada `GET /leads` y en vivo con Odoo (POS de Neggo) antes de cada envío. Un contacto de Odoo que nunca compró sigue como posible cliente. Tampoco a los que el equipo movió de Frío en el CRM.

**Tope diario:** `AGENTE_LEADS_TOPE_DIARIO` en el `.env` (por defecto **15**; 0 apaga los envíos). Cuenta todos los mensajes de la cadencia del día, confirmados y reservas vigentes. Las respuestas de la charla no cuentan. Un pedido de más da 409 `tope_diario`.

**Cadencia:** `presentacion` → `recordatorio` (7 días después) → `cierre` (14 días después del recordatorio). Al confirmar el cierre, el resultado queda `sin_respuesta`. Una presentación mandada a mano desde la app (nota #81) cuenta como la presentación. Si contesta, la cadencia se frena: Grok sigue la charla y marca el resultado.

**Resultado** (`PATCH /leads/{id}`):
- `resultado: interesado` → pasa a **Templado** en el CRM y el equipo recibe una acción de WhatsApp para hoy en Mi día.
- `resultado: no_interesado` → **Descartado**.
- `no_contactar: true` → Descartado, **Churn** y no se le escribe más (el agente no lo puede desmarcar).
- `nota` opcional: queda en la ficha.

**Odoo:** la API no escribe en Odoo. Los posibles clientes se cargan en Odoo cuando compran, como siempre, y ahí salen solos del listado (por teléfono). `GET /leads` dispara el sync de clientes si pasaron 24 h.

**En la app:** Clientes → pestaña **Bot de leads** (cuántos van hoy contra el tope, respuestas sin atender, últimos mensajes y la zona).

### Cómo lo usa Grok (posibles clientes)

1. `GET /leads?con_respuesta_pendiente=true`: contesta (`POST /leads/{id}/mensajes`, `enviado`) o marca `POST /leads/{id}/revisado`. Cuando sabe cómo terminó, hace `PATCH /leads/{id}` con `resultado` o `no_contactar`.
2. `GET /leads?para_hoy=true&limit=<meta.quedan_hoy>`: la cola ya viene ordenada.
3. Para cada uno con `puede_enviar_ahora`: `GET /leads/{id}` → `POST /leads/{id}/envios` (`etapa = toca_hoy`) → manda el WhatsApp → `POST /leads/envios/{id_externo}/confirmar` (o `cancelar`).
4. Cuando contesta: `POST /leads/{id}/mensajes` con `tipo: "recibido"`.

```bash
curl -s -H "Authorization: Bearer $KEY" "$API/leads?para_hoy=true&limit=15"
curl -s -X POST -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"etapa":"presentacion","mensaje":"Buenas, ¿todo bien? Soy Mariano de Neggo Mayorista…","id_externo":"grok-lead-183-presentacion"}' \
  "$API/leads/183/envios"
curl -s -X POST -H "Authorization: Bearer $KEY" "$API/leads/envios/grok-lead-183-presentacion/confirmar"
curl -s -X PATCH -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"resultado":"interesado","nota":"Tiene un bazar en Rojas, quiere la lista"}' "$API/leads/183"
```

Códigos 409 propios: `tope_diario`, `ya_en_odoo`, `fuera_de_zona`, `churn`, `seguido_por_el_equipo`, `respondio` (además de los de envíos: `fuera_de_horario`, `no_contactar`, `etapa_no_corresponde`, `ya_enviado`, `etapa_reservada`, `reserva_cancelada`, `reserva_vencida`, `id_externo_usado`, `id_externo_distinto`).

## Alta manual de posibles clientes (3.8.0)

`POST /leads` da de alta un posible cliente que Mariano le pasa al bot (`origen: "manual"`). Migración `062_agente_leads_alta.sql` (columnas `direccion` y `rubro` en `crm_leads`); se guarda con `source = agente_manual`. Los demás (agenda de Google y altas desde la app) salen como `origen: "agenda"` y no cambian.

- Body: `contacto` y `telefono` obligatorios; `nombre` (si no viene, = contacto), `direccion`, `rubro`, `ciudad`. Nada más (`additionalProperties: false`). El teléfono se normaliza con el mismo validador de celular que el resto.
- Ciudad: la del body gana; si no, la localidad de la característica en `config/leadsZona.json` (2477 → Pergamino). Si no está en el mapa: `ciudad: null` y `advertencias: [{codigo: "ciudad_no_inferida"}]`.
- Entra a la cola de hoy (`toca_hoy: presentacion`) **aunque esté fuera de la zona**: `POST /leads/{id}/envios` no le da `fuera_de_zona`. Fuera del mapa, `zona.prioridad` = 2 solo para ordenar. Churn, `no_contactar`, tope, horario y el chequeo en vivo de Odoo siguen igual.
- El alta no ocupa lugar del tope (lo ocupan la reserva y el envío).
- Chequeos, en orden: ya compró en el POS de Neggo (en vivo; Odoo caído → 502 y no crea) → 409 `ya_en_odoo` + `cliente_id`; lead con `no_contactar` → 409 `no_contactar` + `lead_id`; Churn → 409 `churn`; lead existente → 409 `lead_existente` + `lead_id` + `data`, o 200 `existente: true` con `?si_existe=devolver`.
- Queda una nota en la ficha del CRM ("Alta manual por Grok Bot"). No escribe en Odoo.
- `GET /leads?origen=manual|agenda` filtra; `Lead` trae `origen`, `rubro` y `direccion`.

```bash
curl -s -X POST -H "Authorization: Bearer $KEY" -H "Content-Type: application/json"   -d '{"contacto":"Lucía Fernández","nombre":"Bazar Lucía","telefono":"02477 15-632211","direccion":"Alem 1200","rubro":"Bazar"}'   "$API/leads"
```

## Chats sin número del WhatsApp del negocio (3.11.0)

WhatsApp manda casi todos los chats viejos con un código (`…@lid`) y sin el teléfono. Por privacidad no hay forma de pedirle el número a partir del código: hay que mirarlo en WhatsApp Web del negocio.

- `GET /whatsapp/chats-sin-numero?solo_prospectos=true&page=&limit=` lista esos chats, primero los más recientes. Por defecto sin los que ya se sabe que son clientes de Odoo (`solo_prospectos=false` los incluye). Nunca trae proveedores.
- Cada elemento: `chat` (el código, solo el número: desde 3.14.0 sale sin `@lid`), `buscar_en_whatsapp` (igual a `chat`), `nombre_whatsapp` (el nombre que se puso; puede ser null), `prospecto_id`, `cliente_id`, `primer_mensaje_at`, `ultimo_mensaje_at`, `escribio_ultimo` (`contacto` | `neggo`), `solo_escribimos_nosotros` y `en_conversaciones` (si es true, la charla de esos días está en `GET /whatsapp/conversaciones`).
- Para encontrarlo en WhatsApp Web **del negocio**: poné en la lupa el `chat` (ej. `190525437137127`) y se abre ese chat. `GET /whatsapp/conversaciones` también da los chats sin número así. Chequeá con la fecha del último mensaje. Abrí la info del contacto: si muestra el teléfono, devolvelo. Casi ninguno tiene `nombre_whatsapp`: el id es la forma de buscarlo.
- Devolver: `POST /whatsapp/identidades` con `{ "chat": "190525437137127", "numero": "+5492477…", "nombre": "Fernanda (despensa)" }` (o `cliente_id` si sabés qué cliente de Odoo es). Mandá lo que veas: si WhatsApp Web no muestra el teléfono, alcanza con el `nombre` (el del encabezado del chat o el de la info del contacto). Solo cambia lo que mandás: no borra el nombre ni el cliente que ya tenía. El `nombre` pasa también al prospecto de ese chat (la respuesta trae `prospecto_renombrado` con su id, o null). Enseguida corre el cruce: si el número es de un cliente de Odoo, el prospecto pasa a cliente; si no, el prospecto queda con su teléfono.
- No hay que mandarle nada al contacto para esto.
- En `POST /whatsapp/identidades` el `chat` va tal como salió (solo el número). Con `@lid` al final también se acepta.

## Preguntas frecuentes (3.12.0)

El equipo carga en la app (Clientes › Respuestas) las preguntas que más hacen los clientes y el mensaje que va como respuesta: mínimo de compra, horario, dónde estamos, envíos, formas de pago, etc.

- `GET /respuestas` las devuelve en el orden que eligió el equipo: `id`, `pregunta`, `respuesta` (el mensaje tal cual, con sus renglones), `informar_a_todos` y `actualizado_at`. Solo las activas y con texto. Solo lectura.
- Si te preguntan algo de eso, usá ese texto (podés adaptar el saludo, no los datos). Así el bot y el equipo dicen lo mismo.
- `informar_a_todos: true` = objetivo de nutrición: a cada prospecto hay que contárselo aunque no pregunte.
- Los textos cambian: leelos de nuevo cada día.

## Ficha comercial de los posibles clientes (3.15.0)

Lo que el equipo sabe de cada prospecto, de la ficha de Clientes › Chats: el resumen para vender (lo arma Claude cada noche con la charla del WhatsApp del negocio, o una persona a mano), los datos que se fueron juntando y qué objetivo de nutrición falta. Sirve para que el mensaje no repita preguntas ya contestadas y apunte a lo que le interesa. Solo lectura: se edita en la app.

- `GET /leads` (cada elemento de la página) y `GET /leads/{id}` traen el bloque `ficha`, siempre con el mismo formato (nulls si no hay nada cargado):
  - `resumen`, `resumen_at`, `resumen_por` (`claude` | `manual`).
  - `ciudad`, `tiene_local` (`local` | `online` | `los_dos` | null), `rubro`, `intereses`, `proveedor_actual`, `trabas`, `volumen`, `compromisos`, `actualizado_at`. `ciudad` y `rubro` caen a los del alta si la ficha no los tiene.
  - `objetivos.conocer`: `ubicacion` y `rubro`, cada uno con `hecho`, `valor` y la `pregunta` sugerida para averiguarlo.
  - `objetivos.informar`: las preguntas frecuentes `informar_a_todos` (`id`, `pregunta`, `respuesta`, `hecho`): `hecho: false` = todavía no se le contó.
  - `objetivos.siguiente` (`{ grupo, id, titulo }` o null) y `objetivos.listo_para_precios` (ya se conoce y se le informó todo).
- Usalo para armar el mensaje, no lo copies textual: el resumen es una nota interna del equipo.
- Los que escribieron al WhatsApp del negocio siguen fuera de la cadencia (`escribio_al_negocio`): ahí la ficha la usa el equipo.
