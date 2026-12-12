import { date, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { idColumn, timestampsColumns } from "./columns.helpers";
import { carpetaImportacionEstadoEnum } from "./enums";
import { empresas } from "./empresas";

/** Agrupa los documentos y costos de un embarque (IMP-2026-001). No contabiliza nada. */
export const carpetasImportacion = pgTable(
  "carpetas_importacion",
  {
    id: idColumn(),
    empresaId: uuid("empresa_id")
      .notNull()
      .references(() => empresas.id, { onDelete: "cascade" }),
    codigo: text("codigo").notNull(),
    descripcion: text("descripcion").notNull(),
    referencia: text("referencia"),
    fechaApertura: date("fecha_apertura").notNull(),
    estado: carpetaImportacionEstadoEnum("estado").notNull().default("abierta"),
    ...timestampsColumns,
  },
  (t) => [uniqueIndex("carpetas_importacion_empresa_codigo_unique").on(t.empresaId, t.codigo)],
);
