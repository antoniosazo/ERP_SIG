ALTER TYPE "public"."determinacion_rol" ADD VALUE 'anticipo_proveedor' BEFORE 'cuenta_compensacion_capitalizacion';--> statement-breakpoint
ALTER TYPE "public"."documento_compra_tipo" ADD VALUE 'anticipo';--> statement-breakpoint
CREATE TABLE "compra_anticipos_aplicaciones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"factura_id" uuid NOT NULL,
	"anticipo_id" uuid NOT NULL,
	"monto" numeric(18, 4) NOT NULL,
	"monto_proveedor_funcional" numeric(18, 4),
	"monto_anticipo_funcional" numeric(18, 4)
);
--> statement-breakpoint
ALTER TABLE "documentos_compra" ADD COLUMN "pedido_anticipo_id" uuid;--> statement-breakpoint
ALTER TABLE "compra_anticipos_aplicaciones" ADD CONSTRAINT "compra_anticipos_aplicaciones_factura_id_documentos_compra_id_fk" FOREIGN KEY ("factura_id") REFERENCES "public"."documentos_compra"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compra_anticipos_aplicaciones" ADD CONSTRAINT "compra_anticipos_aplicaciones_anticipo_id_documentos_compra_id_fk" FOREIGN KEY ("anticipo_id") REFERENCES "public"."documentos_compra"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documentos_compra" ADD CONSTRAINT "documentos_compra_pedido_anticipo_id_documentos_compra_id_fk" FOREIGN KEY ("pedido_anticipo_id") REFERENCES "public"."documentos_compra"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
INSERT INTO "tipos_documento" ("codigo_sii", "nombre", "tipo_operacion", "afecto_iva", "documento_relacionable") VALUES
	('ANT', 'Factura de anticipo a proveedor', 'Compra', false, true)
ON CONFLICT ("codigo_sii") DO NOTHING;
