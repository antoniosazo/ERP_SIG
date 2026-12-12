CREATE TYPE "public"."carpeta_importacion_estado" AS ENUM('abierta', 'cerrada');--> statement-breakpoint
ALTER TYPE "public"."determinacion_rol" ADD VALUE 'costos_importacion' BEFORE 'cuenta_compensacion_capitalizacion';--> statement-breakpoint
ALTER TYPE "public"."documento_compra_tipo" ADD VALUE 'din';--> statement-breakpoint
CREATE TABLE "carpetas_importacion" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"codigo" text NOT NULL,
	"descripcion" text NOT NULL,
	"referencia" text,
	"fecha_apertura" date NOT NULL,
	"estado" "carpeta_importacion_estado" DEFAULT 'abierta' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "compra_din" (
	"documento_id" uuid PRIMARY KEY NOT NULL,
	"cif_usd" numeric(18, 4),
	"cif" numeric(18, 4) DEFAULT '0' NOT NULL,
	"derecho" numeric(18, 4) DEFAULT '0' NOT NULL,
	"otros" numeric(18, 4) DEFAULT '0' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "documentos_compra" ADD COLUMN "carpeta_id" uuid;--> statement-breakpoint
ALTER TABLE "carpetas_importacion" ADD CONSTRAINT "carpetas_importacion_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compra_din" ADD CONSTRAINT "compra_din_documento_id_documentos_compra_id_fk" FOREIGN KEY ("documento_id") REFERENCES "public"."documentos_compra"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "carpetas_importacion_empresa_codigo_unique" ON "carpetas_importacion" USING btree ("empresa_id","codigo");--> statement-breakpoint
ALTER TABLE "documentos_compra" ADD CONSTRAINT "documentos_compra_carpeta_id_carpetas_importacion_id_fk" FOREIGN KEY ("carpeta_id") REFERENCES "public"."carpetas_importacion"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
INSERT INTO "tipos_documento" ("codigo_sii", "nombre", "tipo_operacion", "afecto_iva", "documento_relacionable")
VALUES ('914', 'Declaración de ingreso (DIN)', 'Compra', true, true)
ON CONFLICT DO NOTHING;
