-- Migración 071: correcciones masivas de precios y costos (nota 271)
--
-- Desde Productos Odoo se tildan productos y se sube o baja un % el costo y/o el precio de venta
-- (con redondeo opcional del precio). Cada tanda queda guardada con los valores de antes de cada
-- producto, para poder deshacerla (se vuelven a escribir en Odoo los valores anteriores).
--   lote.estado: en_curso → aplicado → deshaciendo → deshecho
--   item.estado: pendiente → ok | error ; al deshacer ok → deshecho | error_deshacer
-- costo_nuevo / precio_nuevo en NULL = ese campo no cambió en ese producto.
-- Idempotente: la corre el servicio la primera vez que se usa.

CREATE TABLE IF NOT EXISTS precios_masivos_lotes (
    id            SERIAL PRIMARY KEY,
    company       VARCHAR(20) NOT NULL CHECK (company IN ('neggo', 'preventas')),
    costo_pct     NUMERIC(8, 2),
    precio_pct    NUMERIC(8, 2),
    redondeo      INTEGER NOT NULL DEFAULT 0,
    estado        VARCHAR(20) NOT NULL DEFAULT 'en_curso'
                  CHECK (estado IN ('en_curso', 'aplicado', 'deshaciendo', 'deshecho')),
    total         INTEGER NOT NULL DEFAULT 0,
    created_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
    deshecho_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at    TIMESTAMP DEFAULT NOW(),
    terminado_at  TIMESTAMP,
    deshecho_at   TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_precios_masivos_lotes_company ON precios_masivos_lotes (company, created_at DESC);

CREATE TABLE IF NOT EXISTS precios_masivos_items (
    id            SERIAL PRIMARY KEY,
    lote_id       INTEGER NOT NULL REFERENCES precios_masivos_lotes(id) ON DELETE CASCADE,
    odoo_id       INTEGER NOT NULL,
    nombre        TEXT,
    ref           TEXT,
    costo_antes   NUMERIC(14, 2),
    costo_nuevo   NUMERIC(14, 2),
    precio_antes  NUMERIC(14, 2),
    precio_nuevo  NUMERIC(14, 2),
    estado        VARCHAR(20) NOT NULL DEFAULT 'pendiente'
                  CHECK (estado IN ('pendiente', 'ok', 'error', 'deshecho', 'error_deshacer')),
    error         TEXT,
    created_at    TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_precios_masivos_items_lote ON precios_masivos_items (lote_id, estado);
CREATE INDEX IF NOT EXISTS idx_precios_masivos_items_odoo ON precios_masivos_items (odoo_id);
