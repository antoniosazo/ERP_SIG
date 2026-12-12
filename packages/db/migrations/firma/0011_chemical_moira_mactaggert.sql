CREATE TABLE "traslados_stock" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"codigo" text NOT NULL,
	"fecha" date NOT NULL,
	"almacen_origen_id" uuid NOT NULL,
	"almacen_destino_id" uuid NOT NULL,
	"folio_guia" text,
	"glosa" text,
	"estado" text DEFAULT 'contabilizado' NOT NULL,
	"fecha_reversa" date,
	"motivo_anulacion" text,
	"usuario_creacion_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "traslados_stock_almacenes_distintos" CHECK ("traslados_stock"."almacen_origen_id" <> "traslados_stock"."almacen_destino_id")
);
--> statement-breakpoint
CREATE TABLE "traslados_stock_lineas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"traslado_id" uuid NOT NULL,
	"numero_linea" integer NOT NULL,
	"producto_id" uuid NOT NULL,
	"cantidad" numeric(19, 6) NOT NULL,
	CONSTRAINT "traslados_stock_lineas_cantidad_positiva" CHECK ("traslados_stock_lineas"."cantidad" > 0)
);
--> statement-breakpoint
ALTER TABLE "traslados_stock" ADD CONSTRAINT "traslados_stock_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "traslados_stock" ADD CONSTRAINT "traslados_stock_almacen_origen_id_almacenes_id_fk" FOREIGN KEY ("almacen_origen_id") REFERENCES "public"."almacenes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "traslados_stock" ADD CONSTRAINT "traslados_stock_almacen_destino_id_almacenes_id_fk" FOREIGN KEY ("almacen_destino_id") REFERENCES "public"."almacenes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "traslados_stock" ADD CONSTRAINT "traslados_stock_usuario_creacion_id_usuarios_id_fk" FOREIGN KEY ("usuario_creacion_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "traslados_stock_lineas" ADD CONSTRAINT "traslados_stock_lineas_traslado_id_traslados_stock_id_fk" FOREIGN KEY ("traslado_id") REFERENCES "public"."traslados_stock"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "traslados_stock_lineas" ADD CONSTRAINT "traslados_stock_lineas_producto_id_productos_id_fk" FOREIGN KEY ("producto_id") REFERENCES "public"."productos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "traslados_stock_empresa_codigo_unique" ON "traslados_stock" USING btree ("empresa_id","codigo");--> statement-breakpoint
CREATE INDEX "traslados_stock_lineas_traslado_idx" ON "traslados_stock_lineas" USING btree ("traslado_id");