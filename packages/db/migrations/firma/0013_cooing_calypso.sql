CREATE TABLE "pagos_cuentas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pago_id" uuid NOT NULL,
	"numero_linea" integer NOT NULL,
	"cuenta_id" uuid NOT NULL,
	"centro_costo_id" uuid,
	"tercero_id" uuid,
	"glosa" text,
	"monto" numeric(18, 4) NOT NULL,
	CONSTRAINT "pagos_cuentas_monto_positivo" CHECK ("pagos_cuentas"."monto" > 0)
);
--> statement-breakpoint
ALTER TABLE "pagos" ALTER COLUMN "tercero_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "pagos_cuentas" ADD CONSTRAINT "pagos_cuentas_pago_id_pagos_id_fk" FOREIGN KEY ("pago_id") REFERENCES "public"."pagos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pagos_cuentas" ADD CONSTRAINT "pagos_cuentas_cuenta_id_plan_cuentas_id_fk" FOREIGN KEY ("cuenta_id") REFERENCES "public"."plan_cuentas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pagos_cuentas" ADD CONSTRAINT "pagos_cuentas_centro_costo_id_centros_costo_id_fk" FOREIGN KEY ("centro_costo_id") REFERENCES "public"."centros_costo"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pagos_cuentas" ADD CONSTRAINT "pagos_cuentas_tercero_id_terceros_id_fk" FOREIGN KEY ("tercero_id") REFERENCES "public"."terceros"("id") ON DELETE restrict ON UPDATE no action;