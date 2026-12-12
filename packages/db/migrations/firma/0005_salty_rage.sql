DROP INDEX "terceros_empresa_rut_unique";--> statement-breakpoint
ALTER TABLE "pagos_documentos" ADD COLUMN "monto_aplicado_funcional" numeric(18, 4);--> statement-breakpoint
ALTER TABLE "terceros" ADD COLUMN "es_extranjero" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "terceros" ADD COLUMN "identificacion_extranjera" text;--> statement-breakpoint
CREATE UNIQUE INDEX "terceros_empresa_rut_unique" ON "terceros" USING btree ("empresa_id","rut") WHERE not "terceros"."es_extranjero";--> statement-breakpoint
INSERT INTO "tipos_documento" ("codigo_sii", "nombre", "tipo_operacion", "afecto_iva", "documento_relacionable") VALUES
	('EXT', 'Factura de proveedor extranjero', 'Compra', false, true),
	('EXT-NC', 'Nota de crédito de proveedor extranjero', 'Compra', false, true),
	('EXT-ND', 'Nota de débito de proveedor extranjero', 'Compra', false, true)
ON CONFLICT ("codigo_sii") DO NOTHING;
