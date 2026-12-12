ALTER TABLE "documentos_venta_lineas" ADD COLUMN "almacen_id" uuid;--> statement-breakpoint
ALTER TABLE "documentos_compra_lineas" ADD COLUMN "almacen_id" uuid;--> statement-breakpoint
ALTER TABLE "stock_movimientos" ADD COLUMN "almacen_id" uuid;--> statement-breakpoint
ALTER TABLE "documentos_venta_lineas" ADD CONSTRAINT "documentos_venta_lineas_almacen_id_almacenes_id_fk" FOREIGN KEY ("almacen_id") REFERENCES "public"."almacenes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documentos_compra_lineas" ADD CONSTRAINT "documentos_compra_lineas_almacen_id_almacenes_id_fk" FOREIGN KEY ("almacen_id") REFERENCES "public"."almacenes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movimientos" ADD CONSTRAINT "stock_movimientos_almacen_id_almacenes_id_fk" FOREIGN KEY ("almacen_id") REFERENCES "public"."almacenes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_movimientos_empresa_almacen_idx" ON "stock_movimientos" USING btree ("empresa_id","almacen_id","producto_id");
--> statement-breakpoint
-- Toda empresa necesita un almacén principal para recibir el stock que ya existe.
INSERT INTO "almacenes" ("empresa_id", "codigo", "nombre", "es_principal")
SELECT e."id", 'PRINCIPAL', 'Almacén principal', true FROM "empresas" e
WHERE NOT EXISTS (SELECT 1 FROM "almacenes" a WHERE a."empresa_id" = e."id" AND a."es_principal")
ON CONFLICT DO NOTHING;--> statement-breakpoint
UPDATE "stock_movimientos" m SET "almacen_id" = a."id" FROM "almacenes" a
WHERE a."empresa_id" = m."empresa_id" AND a."es_principal" AND m."almacen_id" IS NULL AND m."tipo" <> 'ajuste';--> statement-breakpoint
-- Red de seguridad: ningún movimiento de cantidad queda sin almacén (p. ej. código anterior aún desplegado).
CREATE FUNCTION "stock_movimiento_almacen_principal"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.almacen_id IS NULL AND NEW.tipo <> 'ajuste' THEN
    SELECT id INTO NEW.almacen_id FROM almacenes WHERE empresa_id = NEW.empresa_id AND es_principal;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "stock_movimientos_almacen_principal" BEFORE INSERT ON "stock_movimientos"
FOR EACH ROW EXECUTE FUNCTION "stock_movimiento_almacen_principal"();
