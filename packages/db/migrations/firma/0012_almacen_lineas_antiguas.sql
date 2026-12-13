-- Las ventas anteriores al stock por almacén quedaron sin almacén en la línea: se toma del kardex,
-- para que una nota de crédito devuelva la mercadería al almacén del que salió.
UPDATE "documentos_venta_lineas" l SET "almacen_id" = m."almacen_id"
FROM "stock_movimientos" m
WHERE l."almacen_id" IS NULL
  AND m."origen_tabla" = 'documentos_venta' AND m."origen_id" = l."documento_venta_id"
  AND m."producto_id" = l."producto_id" AND m."tipo" <> 'ajuste' AND m."almacen_id" IS NOT NULL;
--> statement-breakpoint
-- Devoluciones en borrador creadas desde esas ventas: toman el almacén de la factura que corrigen.
UPDATE "documentos_venta_lineas" l SET "almacen_id" = m."almacen_id"
FROM "documentos_venta" d, "stock_movimientos" m
WHERE l."almacen_id" IS NULL AND d."id" = l."documento_venta_id" AND d."estado" = 'borrador'
  AND d."clase" = 'Nota de Crédito'
  AND m."origen_tabla" = 'documentos_venta' AND m."origen_id" = d."documento_referencia_id"
  AND m."producto_id" = l."producto_id" AND m."tipo" = 'salida'
  AND m."almacen_id" IN (SELECT a."id" FROM "almacenes" a WHERE a."estado" = 'Activo');
