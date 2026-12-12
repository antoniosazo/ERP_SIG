import { sql } from "drizzle-orm";
import { boolean, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { idColumn, timestampsColumns } from "./columns.helpers";
import { empresas } from "./empresas";

/**
 * Almacenes de cada empresa; siempre hay uno principal. Las existencias todavía no se separan
 * por almacén (`producto_stock` sigue siendo un saldo por producto).
 */
export const almacenes = pgTable(
  "almacenes",
  {
    id: idColumn(),
    empresaId: uuid("empresa_id")
      .notNull()
      .references(() => empresas.id, { onDelete: "cascade" }),
    codigo: text("codigo").notNull(),
    nombre: text("nombre").notNull(),
    direccion: text("direccion"),
    comuna: text("comuna"),
    encargado: text("encargado"),
    esPrincipal: boolean("es_principal").notNull().default(false),
    estado: text("estado").notNull().default("Activo"),
    ...timestampsColumns,
  },
  (t) => [
    uniqueIndex("almacenes_empresa_codigo_unique").on(t.empresaId, t.codigo),
    uniqueIndex("almacenes_empresa_principal_unique").on(t.empresaId).where(sql`${t.esPrincipal}`),
  ],
);
