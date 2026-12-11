-- Asignaciones que hayan quedado sin perfil (escritas por código anterior a los perfiles): el base de su rol.
UPDATE "usuario_empresa" ue SET "perfil_id" = p."id" FROM "perfiles" p WHERE ue."perfil_id" IS NULL AND p."base" = ue."rol";--> statement-breakpoint
ALTER TABLE "usuario_empresa" ALTER COLUMN "rol" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "usuario_empresa" ALTER COLUMN "perfil_id" SET NOT NULL;
