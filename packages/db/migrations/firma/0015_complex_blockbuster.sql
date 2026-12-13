DROP INDEX "terceros_empresa_rut_unique";--> statement-breakpoint
ALTER TABLE "producto_stock" ALTER COLUMN "costo_promedio" SET DATA TYPE numeric(24, 10);--> statement-breakpoint
ALTER TABLE "producto_stock" ALTER COLUMN "costo_promedio" SET DEFAULT '0';--> statement-breakpoint
ALTER TABLE "stock_movimientos" ALTER COLUMN "saldo_costo_promedio" SET DATA TYPE numeric(24, 10);--> statement-breakpoint
CREATE UNIQUE INDEX "terceros_empresa_rut_unico" ON "terceros" USING btree ("empresa_id","rut") WHERE "terceros"."rut" <> '55555555-5';