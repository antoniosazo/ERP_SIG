CREATE TABLE "revalorizaciones_stock" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"codigo" text NOT NULL,
	"fecha" date NOT NULL,
	"glosa" text,
	"monto_total" numeric(18, 4) NOT NULL,
	"estado" text DEFAULT 'contabilizado' NOT NULL,
	"asiento_id" uuid,
	"asiento_reversa_id" uuid,
	"fecha_reversa" date,
	"motivo_anulacion" text,
	"usuario_creacion_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "revalorizaciones_stock_lineas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"revalorizacion_id" uuid NOT NULL,
	"numero_linea" integer NOT NULL,
	"producto_id" uuid NOT NULL,
	"cantidad" numeric(19, 6) NOT NULL,
	"costo_anterior" numeric(24, 10) NOT NULL,
	"costo_nuevo" numeric(24, 10) NOT NULL,
	"monto" numeric(18, 4) NOT NULL,
	"cuenta_id" uuid NOT NULL,
	"movimiento_id" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "revalorizaciones_stock" ADD CONSTRAINT "revalorizaciones_stock_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revalorizaciones_stock" ADD CONSTRAINT "revalorizaciones_stock_asiento_id_asientos_contables_id_fk" FOREIGN KEY ("asiento_id") REFERENCES "public"."asientos_contables"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revalorizaciones_stock" ADD CONSTRAINT "revalorizaciones_stock_asiento_reversa_id_asientos_contables_id_fk" FOREIGN KEY ("asiento_reversa_id") REFERENCES "public"."asientos_contables"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revalorizaciones_stock" ADD CONSTRAINT "revalorizaciones_stock_usuario_creacion_id_usuarios_id_fk" FOREIGN KEY ("usuario_creacion_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revalorizaciones_stock_lineas" ADD CONSTRAINT "revalorizaciones_stock_lineas_revalorizacion_id_revalorizaciones_stock_id_fk" FOREIGN KEY ("revalorizacion_id") REFERENCES "public"."revalorizaciones_stock"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revalorizaciones_stock_lineas" ADD CONSTRAINT "revalorizaciones_stock_lineas_producto_id_productos_id_fk" FOREIGN KEY ("producto_id") REFERENCES "public"."productos"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revalorizaciones_stock_lineas" ADD CONSTRAINT "revalorizaciones_stock_lineas_cuenta_id_plan_cuentas_id_fk" FOREIGN KEY ("cuenta_id") REFERENCES "public"."plan_cuentas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "revalorizaciones_stock_empresa_codigo_unique" ON "revalorizaciones_stock" USING btree ("empresa_id","codigo");--> statement-breakpoint
CREATE INDEX "revalorizaciones_stock_asiento_idx" ON "revalorizaciones_stock" USING btree ("asiento_id") WHERE "revalorizaciones_stock"."asiento_id" is not null;--> statement-breakpoint
CREATE INDEX "revalorizaciones_stock_asiento_reversa_idx" ON "revalorizaciones_stock" USING btree ("asiento_reversa_id") WHERE "revalorizaciones_stock"."asiento_reversa_id" is not null;--> statement-breakpoint
CREATE INDEX "revalorizaciones_stock_lineas_documento_idx" ON "revalorizaciones_stock_lineas" USING btree ("revalorizacion_id");--> statement-breakpoint
CREATE INDEX "revalorizaciones_stock_lineas_producto_idx" ON "revalorizaciones_stock_lineas" USING btree ("producto_id");