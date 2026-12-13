ALTER TYPE "public"."determinacion_rol" ADD VALUE 'apertura' BEFORE 'activo_fijo';--> statement-breakpoint
ALTER TABLE "documentos_venta" ADD COLUMN "es_apertura" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "documentos_compra" ADD COLUMN "es_apertura" boolean DEFAULT false NOT NULL;