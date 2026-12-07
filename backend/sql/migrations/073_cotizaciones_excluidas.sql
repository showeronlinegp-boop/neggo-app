-- Migración 073: cotizaciones fuera de Pedidos por proveedor (nota 291)
--
-- Cotizaciones de Odoo Preventas que el equipo saca a mano de la pantalla
-- Pedidos por proveedor (/preventas/ordenes-odoo): siguen vivas en Odoo y se ven
-- en Cotizaciones, pero sus líneas no se suman a lo que hay que pedirle a cada proveedor.
-- Solo vive en la app: no escribe en Odoo. Idempotente: la corre el servicio la primera vez que se usa.

CREATE TABLE IF NOT EXISTS cotizaciones_excluidas (
    id             SERIAL PRIMARY KEY,
    odoo_order_id  INTEGER NOT NULL UNIQUE CHECK (odoo_order_id > 0),
    order_name     VARCHAR(64),
    excluded_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at     TIMESTAMP DEFAULT NOW()
);
