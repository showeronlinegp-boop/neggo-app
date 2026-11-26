-- Migración 072: garantías de clientes (módulo RMA, fase 1). Plan en docs/plan-rma.md.
--
-- Un caso = un producto que trae un cliente por garantía. Se le reclama al proveedor y después
-- se le da la respuesta al cliente (nunca se cambia en el momento con stock).
--   ingresado     → lo tenemos nosotros, todavía no se le entregó al proveedor
--   en_proveedor  → se le entregó al proveedor, esperamos respuesta
--   listo         → volvió del proveedor (reparado, cambiado o nota de crédito): falta entregar
--   rechazado     → el proveedor no lo cubrió: se le devuelve al cliente sin arreglo
--   no_retirado   → pasaron 30 días listo o rechazado y el cliente no vino
--   entregado     → el cliente lo retiró (cerrado)
-- company = empresa que se lo vendió al cliente: 'neggo' o 'preventas' (Precompras).
-- odoo_product_id es de esa empresa (odoo_products_cache.odoo_id + company).
-- Las roturas internas NO van acá: siguen con el cliente «RMA» de Odoo.
-- Solo vive en la app: no escribe en Odoo. Idempotente: la corre el servicio la primera vez que se usa.

CREATE TABLE IF NOT EXISTS rma_casos (
    id                   SERIAL PRIMARY KEY,
    company              VARCHAR(20) NOT NULL DEFAULT 'neggo' CHECK (company IN ('neggo', 'preventas')),
    estado               VARCHAR(20) NOT NULL DEFAULT 'ingresado'
                         CHECK (estado IN ('ingresado', 'en_proveedor', 'listo', 'rechazado', 'no_retirado', 'entregado')),
    estado_at            TIMESTAMP NOT NULL DEFAULT NOW(),
    -- Cliente: partner de Odoo o de mostrador (sin partner)
    odoo_partner_id      INTEGER,
    cliente_nombre       VARCHAR(255) NOT NULL CHECK (length(btrim(cliente_nombre)) > 0),
    cliente_telefono     VARCHAR(50),
    -- Producto (copia del nombre y el código para la bandeja)
    odoo_product_id      INTEGER NOT NULL,
    producto_nombre      VARCHAR(500) NOT NULL,
    producto_codigo      VARCHAR(100),
    cantidad             INTEGER NOT NULL DEFAULT 1 CHECK (cantidad > 0),
    numero_serie         VARCHAR(100),
    motivo               VARCHAR(40) NOT NULL,
    motivo_detalle       TEXT,
    -- Comprobante con el que el cliente lo compró
    cliente_doc_tipo     VARCHAR(20) CHECK (cliente_doc_tipo IN ('pos', 'venta', 'manual', 'sin_comprobante')),
    cliente_doc_odoo_id  INTEGER,
    cliente_doc_nombre   VARCHAR(100),
    cliente_doc_fecha    DATE,
    -- Proveedor al que se le reclama
    supplier_id          INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
    proveedor_nombre     VARCHAR(200),
    proveedor_doc_tipo   VARCHAR(20) CHECK (proveedor_doc_tipo IN ('compra_odoo', 'ingreso_app', 'manual')),
    proveedor_doc_ref_id INTEGER,
    proveedor_doc_nombre VARCHAR(100),
    proveedor_remito     VARCHAR(100),
    proveedor_doc_fecha  DATE,
    -- Resultado
    resolucion           VARCHAR(20) CHECK (resolucion IN ('reparado', 'cambiado', 'nota_credito', 'rechazado')),
    derivado_at          TIMESTAMP,
    recibido_at          TIMESTAMP,
    entregado_at         TIMESTAMP,
    nota                 TEXT,
    created_by           INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at           TIMESTAMP DEFAULT NOW(),
    updated_at           TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rma_casos_estado ON rma_casos (estado);
CREATE INDEX IF NOT EXISTS idx_rma_casos_partner ON rma_casos (odoo_partner_id);
CREATE INDEX IF NOT EXISTS idx_rma_casos_producto ON rma_casos (company, odoo_product_id);
CREATE INDEX IF NOT EXISTS idx_rma_casos_supplier ON rma_casos (supplier_id);
CREATE INDEX IF NOT EXISTS idx_rma_casos_cliente_doc ON rma_casos (cliente_doc_tipo, cliente_doc_odoo_id);
CREATE INDEX IF NOT EXISTS idx_rma_casos_created_by ON rma_casos (created_by);

-- Historial: cada cambio de estado (y cada corrección) con quién y cuándo
CREATE TABLE IF NOT EXISTS rma_eventos (
    id           SERIAL PRIMARY KEY,
    caso_id      INTEGER NOT NULL REFERENCES rma_casos(id) ON DELETE CASCADE,
    estado_desde VARCHAR(20),
    estado_hasta VARCHAR(20) NOT NULL,
    accion       VARCHAR(30) NOT NULL,
    nota         TEXT,
    user_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at   TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rma_eventos_caso ON rma_eventos (caso_id);
CREATE INDEX IF NOT EXISTS idx_rma_eventos_user ON rma_eventos (user_id);

-- Fase 2: partner de Odoo del proveedor cuando la compra se eligió de una orden de compra
ALTER TABLE rma_casos ADD COLUMN IF NOT EXISTS odoo_supplier_partner_id INTEGER;
