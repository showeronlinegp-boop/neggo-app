-- Migración 070: encargar desde Productos (nota 253)
--
-- Desde la pantalla Productos se puede sumar a Reposición › Pendientes un producto de
-- proveedor con una cantidad. Si está vinculado a Neggo entra como cualquier ítem (odoo_id).
-- Si todavía no está en el catálogo de Neggo entra como «nuevo»: sin odoo_id, con el
-- producto del proveedor y una copia de nombre, código, foto, proveedor y precio (la
-- limpieza de los scrapers puede borrar el supplier_product y el encargue tiene que seguir).
-- Cuando después se vincula a Neggo, la cola lo pasa sola al producto de Odoo.
-- Idempotente: la corre ensureSchema de reposicionService.

ALTER TABLE reposicion_items ALTER COLUMN odoo_id DROP NOT NULL;

ALTER TABLE reposicion_items ADD COLUMN IF NOT EXISTS supplier_product_id INTEGER
    REFERENCES supplier_products(id) ON DELETE SET NULL;
ALTER TABLE reposicion_items ADD COLUMN IF NOT EXISTS nuevo_nombre    VARCHAR(500);
ALTER TABLE reposicion_items ADD COLUMN IF NOT EXISTS nuevo_sku       VARCHAR(200);
ALTER TABLE reposicion_items ADD COLUMN IF NOT EXISTS nuevo_image_url TEXT;
ALTER TABLE reposicion_items ADD COLUMN IF NOT EXISTS nuevo_proveedor VARCHAR(200);
ALTER TABLE reposicion_items ADD COLUMN IF NOT EXISTS nuevo_precio    NUMERIC(14, 2);

-- Un ítem sin producto de Odoo tiene que tener al menos el nombre copiado
ALTER TABLE reposicion_items DROP CONSTRAINT IF EXISTS reposicion_items_producto_check;
ALTER TABLE reposicion_items ADD CONSTRAINT reposicion_items_producto_check
    CHECK (odoo_id IS NOT NULL OR nuevo_nombre IS NOT NULL);

-- Un solo nuevo abierto por producto de proveedor
CREATE UNIQUE INDEX IF NOT EXISTS uq_reposicion_nuevo_abierto
    ON reposicion_items (supplier_product_id)
    WHERE odoo_id IS NULL AND estado IN ('pendiente', 'encargado');

CREATE INDEX IF NOT EXISTS idx_reposicion_supplier_product
    ON reposicion_items (supplier_product_id)
    WHERE supplier_product_id IS NOT NULL;
