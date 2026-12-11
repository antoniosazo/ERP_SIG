CREATE TABLE "perfiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nombre" text NOT NULL,
	"descripcion" text,
	"base" "rol",
	"permisos" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "usuario_empresa" ADD COLUMN "perfil_id" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "perfiles_nombre_lower_unique" ON "perfiles" USING btree (lower("nombre"));--> statement-breakpoint
CREATE UNIQUE INDEX "perfiles_base_unique" ON "perfiles" USING btree ("base");--> statement-breakpoint
ALTER TABLE "usuario_empresa" ADD CONSTRAINT "usuario_empresa_perfil_id_perfiles_id_fk" FOREIGN KEY ("perfil_id") REFERENCES "public"."perfiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- Perfiles base: los tres roles de siempre. Sus permisos salen del código (PERMISOS_PERFIL_BASE).
INSERT INTO "perfiles" ("nombre", "descripcion", "base") VALUES
	('Administrador', 'Acceso completo a la empresa.', 'Administrador'),
	('Contador', 'Todo, salvo anular documentos, editar la empresa, cerrar el ejercicio y reabrir períodos.', 'Contador'),
	('Asistente', 'Solo consulta las pantallas, sin modificar datos.', 'Asistente');--> statement-breakpoint
-- Cada asignación toma el perfil base de su rol: nadie gana ni pierde acceso.
UPDATE "usuario_empresa" ue SET "perfil_id" = p."id" FROM "perfiles" p WHERE p."base" = ue."rol";
