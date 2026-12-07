# Plan — Módulo RMA (garantías / service)

Base: "Plan de desarrollo — Módulo RMA (Service).md" + "Propuesta visual — Módulo RMA.html" (bandeja y detalle).
Este plan los baja a lo que ya existe en neggo-app (`origin/master` 912792d, 2026-11-26) y a lo que hay de verdad en Odoo.

## 0. Lo que encontré antes de planificar

| Tema | Qué hay hoy | Qué cambia en el plan |
| --- | --- | --- |
| Cliente "RMA" en Odoo | Existe el cliente **"RMA"** (partner 1516), con 3 órdenes de venta (S03762, S04168, S03761). **Es solo para roturas internas** (confirmado por Mariano, 2026-11-26), no para garantías de clientes. El CRM, las métricas y el bot ya lo excluyen. | El módulo no lo usa ni lo toca, y lo excluye de los buscadores de comprobantes. El módulo RMA es solo para garantías que trae un cliente. |
| Comprobantes del cliente | Neggo: ~1.077 tickets de PdV, ~763 órdenes de venta y ~1.036 facturas desde agosto. | El buscador de comprobantes del cliente tiene que mirar **PdV y órdenes de venta**, no solo facturas. Las ventas derivadas al PdV aparecen dos veces (venta + ticket): hay que mostrar una sola. |
| Comprobantes del proveedor | **0 facturas de proveedor en Odoo.** Hay órdenes de compra (54 en Neggo desde agosto) y pocas recepciones (23). En la app, `ingreso_mercaderia` tiene 57 ingresos desde el 19/10, pero `comprobante_numero` está vacío en todos. | El "Remito 0002-00041207" del prototipo hoy no existe en ningún lado. Se vincula a la **OC de Odoo** o al **ingreso de la app**, y el número de remito/factura se escribe a mano. Conviene que Ingreso empiece a guardar el número (el campo ya existe). |
| Buscadores reutilizables | Productos: `reposicion.buscarProductos` (`GET /api/reposicion/buscar`). Clientes: `GET /api/products/odoo/partners`. Odoo: `callOdoo` de `config/odoo.js` con `allowed_company_ids`. | No hace falta un canal nuevo a Odoo; el alta ya puede usar buscadores reales desde la fase 1. |
| Roles | `admin`, `vendedor`, `operador`. | Mostrador = `vendedor`; encargado = `operador`; `admin` puede todo. |
| Migraciones | Última en master 069; 070 aplicada (nota 253); 071 reservada (nota 271). | RMA usa **072** (confirmarlo al abrir la rama). |
| Diseño | El prototipo usa Inter y verde `#2F6F4E`. La app tiene `frontend/src/theme/tokens.js`. | Se toma la **estructura** del prototipo, con los colores y tipografía de los tokens. Reglas duras: thumb + nombre + SKU mono, tabular-nums, voseo. |

## 1. Alcance

Un caso = un producto que trae un cliente. Ciclo:

1. **Alta**: empresa que lo vendió (**Neggo** o **Precompras**, dos botones grandes, Neggo por defecto), cliente (de Odoo, o mostrador con nombre y teléfono), producto (de Odoo, buscado en la empresa elegida), motivo, cantidad (por defecto 1), n.º de serie opcional, nota.
2. **Comprobante del cliente**: elegir el ticket o la venta donde lo compró (o marcar "sin comprobante" con una nota que lo explique).
3. **Derivar al proveedor**: elegir proveedor y la compra (OC de Odoo o ingreso de la app) + n.º de remito a mano.
4. **Recibir del proveedor**: con resolución: reparado / cambiado por otro / nota de crédito / rechazado.
5. **Entregar al cliente**: cierra el caso.

Ramas: **rechazado por el proveedor** (se avisa al cliente y se entrega igual, sin arreglo, o queda en no retirado) y **no retirado** (pasados N días desde que quedó listo).

Fuera de alcance de este plan: roturas internas (siguen con el cliente "RMA" de Odoo), cambios en el momento con stock y cualquier escritura en Odoo (ver D1 y D2), avisos automáticos por WhatsApp (riesgo de bloqueo del número; en la fase 3 va solo un link `wa.me` que se toca a mano).

## 2. Estados

Recomiendo sacar "Vinculado a boleta cliente" como estado: vincular es cargar un dato, no un paso físico. Con eso la persona de mostrador avanza un paso menos y la bandeja sigue pudiendo filtrar "falta el comprobante".

| Estado (`estado`) | Etiqueta | Acción grande del detalle | Rol | Siguiente |
| --- | --- | --- | --- | --- |
| `ingresado` | Ingresado | "Derivar al proveedor" (pide comprobante del cliente vinculado o "sin comprobante") | operador/admin | `en_proveedor` |
| `en_proveedor` | Con el proveedor | "Marcar que volvió del proveedor" (elige resolución) | operador/admin | `listo` o `rechazado` |
| `listo` | Listo para entregar | "Entregar al cliente" | vendedor/operador/admin | `entregado` |
| `rechazado` | Rechazado por el proveedor | "Entregar al cliente sin arreglo" | vendedor/operador/admin | `entregado` |
| `entregado` | Entregado | — (caso cerrado) | — | — |
| `no_retirado` | No retirado | "Entregar al cliente" | vendedor/operador/admin | `entregado` |

- `no_retirado` se marca a mano desde `listo`/`rechazado` (en la fase 3, con un aviso automático en la bandeja a los 30 días).
- Una acción secundaria chica, "Corregir estado", solo para admin, vuelve un paso atrás dejando nota obligatoria.
- Toda transición queda en `rma_eventos` con usuario, fecha y nota.
- La máquina de estados va en una función pura (`transicionValida(estado, accion, rol)`) con tests `node --test`.

## 3. Modelo de datos (migración 072)

```sql
CREATE TABLE IF NOT EXISTS rma_casos (
    id SERIAL PRIMARY KEY,
    company VARCHAR(20) NOT NULL DEFAULT 'neggo',   -- 'neggo' o 'preventas' (Precompras)
    estado VARCHAR(20) NOT NULL DEFAULT 'ingresado',
    -- Cliente: partner de Odoo o mostrador
    odoo_partner_id INTEGER,
    cliente_nombre VARCHAR(255) NOT NULL,
    cliente_telefono VARCHAR(50),
    -- Producto (copia del nombre y código para la bandeja)
    odoo_product_id INTEGER NOT NULL,
    producto_nombre VARCHAR(500) NOT NULL,
    producto_codigo VARCHAR(100),
    cantidad INTEGER NOT NULL DEFAULT 1,
    numero_serie VARCHAR(100),
    motivo VARCHAR(40) NOT NULL,          -- no_enciende, falla_parcial, roto, incompleto, otro
    motivo_detalle TEXT,
    -- Comprobante del cliente
    cliente_doc_tipo VARCHAR(20),         -- pos, venta, manual, sin_comprobante
    cliente_doc_odoo_id INTEGER,
    cliente_doc_nombre VARCHAR(100),      -- "Shop/0412" / "S03762" / lo que se escribió
    cliente_doc_fecha DATE,
    -- Proveedor
    supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
    odoo_supplier_partner_id INTEGER,
    proveedor_doc_tipo VARCHAR(20),       -- compra_odoo, ingreso_app, manual
    proveedor_doc_ref_id INTEGER,         -- purchase.order id o ingreso_mercaderia.id
    proveedor_doc_nombre VARCHAR(100),    -- "P00321" / "Ingreso #48"
    proveedor_remito VARCHAR(100),        -- número de remito/factura escrito a mano
    proveedor_doc_fecha DATE,
    -- Resultado
    resolucion VARCHAR(20),               -- reparado, cambiado, nota_credito, rechazado
    derivado_at TIMESTAMP,
    recibido_at TIMESTAMP,
    entregado_at TIMESTAMP,
    nota TEXT,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_rma_casos_estado ON rma_casos (estado);
CREATE INDEX IF NOT EXISTS idx_rma_casos_partner ON rma_casos (odoo_partner_id);
CREATE INDEX IF NOT EXISTS idx_rma_casos_producto ON rma_casos (odoo_product_id);
CREATE INDEX IF NOT EXISTS idx_rma_casos_supplier ON rma_casos (supplier_id);
CREATE INDEX IF NOT EXISTS idx_rma_casos_cliente_doc ON rma_casos (cliente_doc_tipo, cliente_doc_odoo_id);

CREATE TABLE IF NOT EXISTS rma_eventos (
    id SERIAL PRIMARY KEY,
    caso_id INTEGER NOT NULL REFERENCES rma_casos(id) ON DELETE CASCADE,
    estado_desde VARCHAR(20),
    estado_hasta VARCHAR(20) NOT NULL,
    accion VARCHAR(30) NOT NULL,
    nota TEXT,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_rma_eventos_caso ON rma_eventos (caso_id);
```

Diferencia con el plan original: además del ID de Odoo se guarda **una copia corta** (número y fecha del comprobante, nombre y código del producto). Así la bandeja no consulta Odoo en cada renglón, y el caso sigue legible si alguien borra o cambia la orden en Odoo (ya pasó, nota 164). Lo demás (líneas, importes) se trae en vivo al abrir el detalle.

Fase 3 suma `rma_fotos (id, caso_id → CASCADE, path, created_at)` en `/storage/rma/`.

## 4. Integración con Odoo (solo lectura)

Todo por `callOdoo` de `config/odoo.js`, con `allowed_company_ids` y `statement_timeout`/límite en cada búsqueda.

**Dos empresas.** Cada caso es de Neggo (company 1) o de Precompras (company 50, `getCompanyIds()`), y todas las búsquedas se filtran por la empresa del caso:
- Los productos son distintos en cada empresa (en Precompras llevan código `PRE…`): el buscador de productos del alta busca en la empresa elegida, y `odoo_product_id` es siempre de esa empresa.
- Precompras no usa PdV (0 tickets): sus comprobantes del cliente son solo órdenes de venta (y su factura si tiene).
- Del lado proveedor, Precompras tiene sus propias OC (22 desde agosto) y los ingresos de la app la apuntan en `odoo_purchase_order_id_preventas`.
- Bandeja: chip o columna "Empresa" para filtrar.

**Comprobantes del cliente** — `GET /api/rma/comprobantes-cliente?partner_id=&product_id=&desde=`
- `pos.order.line` con `product_id` y `order_id.partner_id` (estado pagado/facturado), y `sale.order.line` de órdenes `state = 'sale'`.
- Dedupe de ventas derivadas al PdV (mismo criterio que `odoo-pos-derivados`: venta con `pos_order_count` → se muestra el ticket).
- Si la venta tiene factura, se muestra su número como etiqueta ("Fact. B 0004-…").
- Cliente de mostrador (sin partner): misma búsqueda por producto + rango de fechas, con el número de ticket como filtro.
- Excluir el partner "RMA" (1516) de los resultados.
- Respuesta: `[{ tipo, odoo_id, nombre, fecha, cantidad, precio, factura }]`, ordenado por fecha desc, tope 20.

**Compras al proveedor** — `GET /api/rma/compras-proveedor?product_id=&supplier_id=`
- `purchase.order.line` con `product_id` (OC confirmadas), con proveedor y fecha.
- `ingreso_items` con `odoo_product_id` (Neggo) o `preventas_product_id` (Precompras) + `ingreso_mercaderia` (proveedor, fecha, OC vinculada de esa empresa); si un ingreso ya apunta a una OC de la lista, se muestra una sola vez.
- Sugerencia: el proveedor de la compra más reciente anterior a la venta al cliente queda preseleccionado.

## 5. Backend

- `backend/sql/migrations/072_rma.sql` (lo de arriba).
- `backend/services/rmaEstados.js` — máquina de estados pura + tests (`rmaEstados.test.js`).
- `backend/services/rmaService.js` — alta, listado con filtros y conteos por estado, detalle, transición (en transacción: UPDATE del caso + INSERT del evento, con `SELECT … FOR UPDATE` para que dos clicks no avancen dos veces).
- `backend/services/rmaOdooService.js` — las dos búsquedas de la sección 4, con la lógica de dedupe separada en funciones puras testeables.
- `backend/routes/rma.js`, montado en `/api/rma` con `authenticate`:
  - `GET /` (filtros `estado`, `q`, `supplier_id`; devuelve también `conteos`)
  - `GET /:id` (caso + eventos + datos en vivo del comprobante)
  - `POST /` (alta, rol vendedor/operador/admin)
  - `PATCH /:id` (datos editables: nota, serie, comprobantes mientras no esté entregado)
  - `POST /:id/accion` `{ accion, datos, nota }` (rol según la tabla de estados)
  - `GET /comprobantes-cliente`, `GET /compras-proveedor`
- Respuestas `{ success, data, error }`, logs con emojis, actividad por `activityLog`.

## 6. Frontend

- `frontend/src/api/rmaClient.js`.
- `frontend/src/pages/rma/RmaBandeja.jsx` — `/rma`, pantalla de entrada. Chips: Todos · Falta comprobante · Con el proveedor · Para entregar · Rechazados · No retirados (con conteo). Tabla: thumb + producto + código mono, cliente, estado (badge con tokens), días en el estado actual (en `warn` pasados 15 días con el proveedor). Botón "+ Nuevo caso".
- `frontend/src/pages/rma/RmaNuevo.jsx` — modal o página corta: buscar cliente (o "Cliente de mostrador"), buscar producto, motivo con botones grandes, serie y nota. Al guardar abre el detalle.
- `frontend/src/pages/rma/RmaDetalle.jsx` — `/rma/:id`, como el prototipo: tarjeta Vinculación (comprobante del cliente, compra al proveedor, motivo), nota interna, línea de avance, **una sola acción grande** según el estado, historial abajo.
- `frontend/src/pages/rma/BuscarComprobante.jsx` — el selector de comprobantes (sirve para cliente y proveedor, cambia la fuente).
- Ruta y menú: grupo "Depósito" → "Garantías (RMA)", ícono existente (`Icon.Refresh` o el que haya; ojo nombres inexistentes → React #130), roles `admin`, `vendedor`, `operador`.
- Letra y botones grandes en el detalle (lo usa alguien de ~55 años): acción principal de 48 px de alto mínimo, texto ≥ 15 px.

## 7. Fases

**Fase 1 — Uso diario (1 PR)**
- Migración 072, máquina de estados con **todas** las ramas (rechazado y no retirado salen casi gratis si se hacen ahora; sumarlas después obliga a tocar estados con casos vivos).
- Alta con buscadores reales de cliente y producto (ya existen).
- Comprobante del cliente y compra al proveedor **a mano** (tipo `manual` + texto).
- Bandeja, detalle, historial.
- Prueba: 3 casos de punta a punta en localhost (uno reparado, uno rechazado, uno de mostrador).

**Fase 2 — Búsqueda por artículo (hecha 2026-11-26)**
- Decisión de Mariano: se busca por **artículo**. En el alta se elige el producto y aparece quién lo compró (tickets del PdV y ventas de Odoo de los últimos 2 años, filtrables por cliente, ticket o factura); tocar la venta carga el cliente y la boleta. Si no aparece, cliente y comprobante a mano.
- Del lado proveedor, las compras del artículo: órdenes de compra de Odoo + ingresos de mercadería de la app (una sola fila si el ingreso recibió esa OC). Se sugiere la última compra anterior a la venta. Con la compra elegida el proveedor se completa solo (por los ingresos o por el nombre del proveedor en la app).
- El servidor relee el comprobante elegido (empresa y que tenga el artículo) y guarda número y fecha: no confía en el navegador.
- Ingreso de mercadería **no se toca**: el número de comprobante no hace falta porque se busca por artículo.
- Constancia de ingreso en PDF (A5) para imprimir o mandar por WhatsApp a mano.
- API: `GET /api/rma/ventas`, `GET /api/rma/compras`, `GET /api/rma/:id/constancia`. Columna nueva `odoo_supplier_partner_id` (en la misma 072).

**Fase 3 — Robustez y números**
- Fotos al ingresar (`rma_fotos`, la cámara del celu necesita HTTPS).
- Aviso de no retirado a los 30 días.
- Reportes: casos por proveedor, % rechazado, días promedio con el proveedor.
- Link `wa.me` para avisar "ya está listo" (manual).

## 8. Decisiones abiertas (para Mariano)

Resueltas (Mariano, 2026-11-26):
- **D1. Stock en Odoo → no se toca.** El cliente "RMA" es solo para roturas internas. El módulo queda de solo lectura contra Odoo: el producto del cliente nunca es stock nuestro, y si el proveedor lo cambia, la unidad nueva va directo al cliente.
- **D2. Sin cambio en el momento.** Siempre se le reclama al proveedor y después se le da la respuesta al cliente: el flujo lineal de la sección 2 alcanza.

- **D3. Las dos empresas.** Entran garantías de Neggo y de Precompras (ver sección 4).
- **D4. Sin estado "Vinculado a boleta".** "Ingresado" quiere decir que todavía no se le entregó al proveedor; el comprobante del cliente es un dato que se carga antes de derivar.
- **D5. No retirado a los 30 días** de quedar listo (o rechazado).

No queda ninguna decisión abierta: se puede arrancar la fase 1.
