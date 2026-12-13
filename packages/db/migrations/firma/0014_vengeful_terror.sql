CREATE TABLE "conciliaciones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"cuenta_bancaria_id" uuid NOT NULL,
	"usuario_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "conciliaciones_cartola" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conciliacion_id" uuid NOT NULL,
	"movimiento_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "conciliaciones_contables" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conciliacion_id" uuid NOT NULL,
	"asiento_linea_id" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "conciliaciones" ADD CONSTRAINT "conciliaciones_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conciliaciones" ADD CONSTRAINT "conciliaciones_cuenta_bancaria_id_cuentas_bancarias_id_fk" FOREIGN KEY ("cuenta_bancaria_id") REFERENCES "public"."cuentas_bancarias"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conciliaciones" ADD CONSTRAINT "conciliaciones_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conciliaciones_cartola" ADD CONSTRAINT "conciliaciones_cartola_conciliacion_id_conciliaciones_id_fk" FOREIGN KEY ("conciliacion_id") REFERENCES "public"."conciliaciones"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conciliaciones_cartola" ADD CONSTRAINT "conciliaciones_cartola_movimiento_id_cartolas_movimientos_id_fk" FOREIGN KEY ("movimiento_id") REFERENCES "public"."cartolas_movimientos"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conciliaciones_contables" ADD CONSTRAINT "conciliaciones_contables_conciliacion_id_conciliaciones_id_fk" FOREIGN KEY ("conciliacion_id") REFERENCES "public"."conciliaciones"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conciliaciones_contables" ADD CONSTRAINT "conciliaciones_contables_asiento_linea_id_asientos_lineas_id_fk" FOREIGN KEY ("asiento_linea_id") REFERENCES "public"."asientos_lineas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conciliaciones_cuenta_idx" ON "conciliaciones" USING btree ("cuenta_bancaria_id");--> statement-breakpoint
CREATE UNIQUE INDEX "conciliaciones_cartola_movimiento_unique" ON "conciliaciones_cartola" USING btree ("movimiento_id");--> statement-breakpoint
CREATE UNIQUE INDEX "conciliaciones_contables_linea_unique" ON "conciliaciones_contables" USING btree ("asiento_linea_id");