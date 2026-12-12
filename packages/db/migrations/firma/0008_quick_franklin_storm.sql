CREATE TYPE "public"."criterio_reparto" AS ENUM('valor', 'cantidad', 'peso', 'volumen');--> statement-breakpoint
CREATE TYPE "public"."precio_entrega_estado" AS ENUM('contabilizado', 'anulado');--> statement-breakpoint
CREATE TABLE "precios_entrega" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"carpeta_id" uuid NOT NULL,
	"codigo" text NOT NULL,
	"fecha" date NOT NULL,
	"criterio" "criterio_reparto" NOT NULL,
	"estado" "precio_entrega_estado" DEFAULT 'contabilizado' NOT NULL,
	"monto_total" numeric(18, 4) NOT NULL,
	"asiento_id" uuid,
	"asiento_reversa_id" uuid,
	"usuario_creacion_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "precios_entrega_fuentes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"precio_entrega_id" uuid NOT NULL,
	"documento_id" uuid NOT NULL,
	"monto" numeric(18, 4) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "precios_entrega_lineas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"precio_entrega_id" uuid NOT NULL,
	"entrada_id" uuid NOT NULL,
	"producto_id" uuid NOT NULL,
	"cantidad" numeric(18, 4) NOT NULL,
	"valor" numeric(18, 4) NOT NULL,
	"asignado" numeric(18, 4) NOT NULL,
	"a_existencias" numeric(18, 4) NOT NULL,
	"a_costo_venta" numeric(18, 4) NOT NULL
);
--> statement-breakpoint
ALTER TABLE "productos" ADD COLUMN "peso" numeric(18, 4);--> statement-breakpoint
ALTER TABLE "productos" ADD COLUMN "volumen" numeric(18, 4);--> statement-breakpoint
ALTER TABLE "precios_entrega" ADD CONSTRAINT "precios_entrega_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precios_entrega" ADD CONSTRAINT "precios_entrega_carpeta_id_carpetas_importacion_id_fk" FOREIGN KEY ("carpeta_id") REFERENCES "public"."carpetas_importacion"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precios_entrega" ADD CONSTRAINT "precios_entrega_asiento_id_asientos_contables_id_fk" FOREIGN KEY ("asiento_id") REFERENCES "public"."asientos_contables"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precios_entrega" ADD CONSTRAINT "precios_entrega_asiento_reversa_id_asientos_contables_id_fk" FOREIGN KEY ("asiento_reversa_id") REFERENCES "public"."asientos_contables"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precios_entrega" ADD CONSTRAINT "precios_entrega_usuario_creacion_id_usuarios_id_fk" FOREIGN KEY ("usuario_creacion_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precios_entrega_fuentes" ADD CONSTRAINT "precios_entrega_fuentes_precio_entrega_id_precios_entrega_id_fk" FOREIGN KEY ("precio_entrega_id") REFERENCES "public"."precios_entrega"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precios_entrega_fuentes" ADD CONSTRAINT "precios_entrega_fuentes_documento_id_documentos_compra_id_fk" FOREIGN KEY ("documento_id") REFERENCES "public"."documentos_compra"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precios_entrega_lineas" ADD CONSTRAINT "precios_entrega_lineas_precio_entrega_id_precios_entrega_id_fk" FOREIGN KEY ("precio_entrega_id") REFERENCES "public"."precios_entrega"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precios_entrega_lineas" ADD CONSTRAINT "precios_entrega_lineas_entrada_id_documentos_compra_id_fk" FOREIGN KEY ("entrada_id") REFERENCES "public"."documentos_compra"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precios_entrega_lineas" ADD CONSTRAINT "precios_entrega_lineas_producto_id_productos_id_fk" FOREIGN KEY ("producto_id") REFERENCES "public"."productos"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "precios_entrega_empresa_codigo_unique" ON "precios_entrega" USING btree ("empresa_id","codigo");--> statement-breakpoint
CREATE INDEX "precios_entrega_fuentes_documento_idx" ON "precios_entrega_fuentes" USING btree ("documento_id");--> statement-breakpoint
CREATE INDEX "precios_entrega_lineas_entrada_idx" ON "precios_entrega_lineas" USING btree ("entrada_id");