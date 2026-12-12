ALTER TABLE "consultas_asistente" ADD COLUMN "firma_contable_id" uuid;--> statement-breakpoint
ALTER TABLE "consultas_asistente" ADD COLUMN "empresa" text;--> statement-breakpoint
ALTER TABLE "consultas_asistente" ADD COLUMN "pantalla" text;--> statement-breakpoint
ALTER TABLE "consultas_asistente" ADD COLUMN "pregunta" text;--> statement-breakpoint
ALTER TABLE "consultas_asistente" ADD COLUMN "respuesta" text;--> statement-breakpoint
ALTER TABLE "consultas_asistente" ADD COLUMN "voto" smallint;--> statement-breakpoint
ALTER TABLE "consultas_asistente" ADD CONSTRAINT "consultas_asistente_firma_contable_id_firmas_contables_id_fk" FOREIGN KEY ("firma_contable_id") REFERENCES "public"."firmas_contables"("id") ON DELETE cascade ON UPDATE no action;