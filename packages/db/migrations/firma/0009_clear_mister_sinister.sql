CREATE TABLE "almacenes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"codigo" text NOT NULL,
	"nombre" text NOT NULL,
	"direccion" text,
	"comuna" text,
	"encargado" text,
	"es_principal" boolean DEFAULT false NOT NULL,
	"estado" text DEFAULT 'Activo' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "almacenes" ADD CONSTRAINT "almacenes_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "almacenes_empresa_codigo_unique" ON "almacenes" USING btree ("empresa_id","codigo");--> statement-breakpoint
CREATE UNIQUE INDEX "almacenes_empresa_principal_unique" ON "almacenes" USING btree ("empresa_id") WHERE "almacenes"."es_principal";
--> statement-breakpoint
-- Las empresas que ya existen parten con su almacén principal.
INSERT INTO "almacenes" ("empresa_id", "codigo", "nombre", "es_principal") SELECT "id", 'PRINCIPAL', 'Almacén principal', true FROM "empresas";
