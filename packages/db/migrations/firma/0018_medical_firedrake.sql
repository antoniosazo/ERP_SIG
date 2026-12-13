CREATE TYPE "public"."ajuste_stock_clase" AS ENUM('entrada', 'salida');--> statement-breakpoint
CREATE TABLE "ajustes_stock" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"clase" "ajuste_stock_clase" NOT NULL,
	"codigo" text NOT NULL,
	"fecha" date NOT NULL,
	"concepto_id" uuid NOT NULL,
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
CREATE TABLE "ajustes_stock_lineas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ajuste_id" uuid NOT NULL,
	"numero_linea" integer NOT NULL,
	"producto_id" uuid NOT NULL,
	"almacen_id" uuid NOT NULL,
	"cantidad" numeric(19, 6) NOT NULL,
	"costo_unitario" numeric(24, 10) NOT NULL,
	"costo_total" numeric(18, 4) NOT NULL,
	"cuenta_id" uuid NOT NULL,
	"centro_costo_id" uuid,
	"movimiento_id" uuid,
	CONSTRAINT "ajustes_stock_lineas_cantidad_positiva" CHECK ("ajustes_stock_lineas"."cantidad" > 0)
);
--> statement-breakpoint
CREATE TABLE "conceptos_ajuste_stock" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"clase" "ajuste_stock_clase" NOT NULL,
	"nombre" text NOT NULL,
	"cuenta_id" uuid,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ajustes_stock" ADD CONSTRAINT "ajustes_stock_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ajustes_stock" ADD CONSTRAINT "ajustes_stock_concepto_id_conceptos_ajuste_stock_id_fk" FOREIGN KEY ("concepto_id") REFERENCES "public"."conceptos_ajuste_stock"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ajustes_stock" ADD CONSTRAINT "ajustes_stock_asiento_id_asientos_contables_id_fk" FOREIGN KEY ("asiento_id") REFERENCES "public"."asientos_contables"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ajustes_stock" ADD CONSTRAINT "ajustes_stock_asiento_reversa_id_asientos_contables_id_fk" FOREIGN KEY ("asiento_reversa_id") REFERENCES "public"."asientos_contables"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ajustes_stock" ADD CONSTRAINT "ajustes_stock_usuario_creacion_id_usuarios_id_fk" FOREIGN KEY ("usuario_creacion_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ajustes_stock_lineas" ADD CONSTRAINT "ajustes_stock_lineas_ajuste_id_ajustes_stock_id_fk" FOREIGN KEY ("ajuste_id") REFERENCES "public"."ajustes_stock"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ajustes_stock_lineas" ADD CONSTRAINT "ajustes_stock_lineas_producto_id_productos_id_fk" FOREIGN KEY ("producto_id") REFERENCES "public"."productos"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ajustes_stock_lineas" ADD CONSTRAINT "ajustes_stock_lineas_almacen_id_almacenes_id_fk" FOREIGN KEY ("almacen_id") REFERENCES "public"."almacenes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ajustes_stock_lineas" ADD CONSTRAINT "ajustes_stock_lineas_cuenta_id_plan_cuentas_id_fk" FOREIGN KEY ("cuenta_id") REFERENCES "public"."plan_cuentas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ajustes_stock_lineas" ADD CONSTRAINT "ajustes_stock_lineas_centro_costo_id_centros_costo_id_fk" FOREIGN KEY ("centro_costo_id") REFERENCES "public"."centros_costo"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conceptos_ajuste_stock" ADD CONSTRAINT "conceptos_ajuste_stock_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conceptos_ajuste_stock" ADD CONSTRAINT "conceptos_ajuste_stock_cuenta_id_plan_cuentas_id_fk" FOREIGN KEY ("cuenta_id") REFERENCES "public"."plan_cuentas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ajustes_stock_empresa_codigo_unique" ON "ajustes_stock" USING btree ("empresa_id","codigo");--> statement-breakpoint
CREATE INDEX "ajustes_stock_empresa_clase_fecha_idx" ON "ajustes_stock" USING btree ("empresa_id","clase","fecha");--> statement-breakpoint
CREATE INDEX "ajustes_stock_concepto_idx" ON "ajustes_stock" USING btree ("concepto_id");--> statement-breakpoint
CREATE INDEX "ajustes_stock_asiento_idx" ON "ajustes_stock" USING btree ("asiento_id") WHERE "ajustes_stock"."asiento_id" is not null;--> statement-breakpoint
CREATE INDEX "ajustes_stock_asiento_reversa_idx" ON "ajustes_stock" USING btree ("asiento_reversa_id") WHERE "ajustes_stock"."asiento_reversa_id" is not null;--> statement-breakpoint
CREATE INDEX "ajustes_stock_lineas_ajuste_idx" ON "ajustes_stock_lineas" USING btree ("ajuste_id");--> statement-breakpoint
CREATE INDEX "ajustes_stock_lineas_producto_idx" ON "ajustes_stock_lineas" USING btree ("producto_id");--> statement-breakpoint
CREATE UNIQUE INDEX "conceptos_ajuste_stock_nombre_unique" ON "conceptos_ajuste_stock" USING btree ("empresa_id","clase",lower("nombre"));--> statement-breakpoint
-- Escrito a mano: los conceptos iniciales de las empresas que ya existen (las nuevas los reciben al crearse).
INSERT INTO "conceptos_ajuste_stock" ("empresa_id", "clase", "nombre")
SELECT e.id, c.clase::"ajuste_stock_clase", c.nombre
FROM "empresas" e
CROSS JOIN (VALUES
  ('entrada', 'Inventario inicial'), ('entrada', 'Sobrante en toma física'), ('entrada', 'Otro'),
  ('salida', 'Merma'), ('salida', 'Faltante en toma física'), ('salida', 'Consumo interno'),
  ('salida', 'Muestra o donación'), ('salida', 'Otro')
) AS c(clase, nombre);
