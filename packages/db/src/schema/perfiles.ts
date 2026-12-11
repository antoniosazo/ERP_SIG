import { sql } from "drizzle-orm";
import { pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";
import { idColumn, timestampsColumns } from "./columns.helpers";
import { rolEnum } from "./enums";

/**
 * Perfiles de permisos de la firma (la tabla vive en la base de cada firma, así que son por firma).
 * Un perfil es un conjunto de permisos del catálogo (`@erp/shared` → `CATALOGO_PERMISOS`) que se
 * asigna a un usuario en cada empresa (`usuario_empresa.perfil_id`).
 *
 * Los perfiles base (`base` = Administrador, Contador o Asistente) reproducen los roles de siempre:
 * sus permisos salen del código (`PERMISOS_PERFIL_BASE`) y no se editan ni se borran; para
 * ajustarlos se crea una copia. Los demás guardan sus permisos en `permisos`.
 */
export const perfiles = pgTable(
  "perfiles",
  {
    id: idColumn(),
    nombre: text("nombre").notNull(),
    descripcion: text("descripcion"),
    base: rolEnum("base"),
    permisos: text("permisos").array().notNull().default(sql`'{}'::text[]`),
    ...timestampsColumns,
  },
  (t) => [
    uniqueIndex("perfiles_nombre_lower_unique").on(sql`lower(${t.nombre})`),
    uniqueIndex("perfiles_base_unique").on(t.base),
  ],
);
