import { sql } from "drizzle-orm";
import { check, date, index, integer, numeric, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { idColumn, timestampsColumns } from "./columns.helpers";
import { almacenes } from "./almacenes";
import { empresas } from "./empresas";
import { productos } from "./productos";
import { usuarios } from "./usuarios";

/**
 * Traslado de mercadería entre almacenes. No genera asiento ni cambia el costo: solo deja un
 * movimiento de salida en el origen y uno de entrada en el destino.
 */
export const trasladosStock = pgTable(
  "traslados_stock",
  {
    id: idColumn(),
    empresaId: uuid("empresa_id")
      .notNull()
      .references(() => empresas.id, { onDelete: "cascade" }),
    codigo: text("codigo").notNull(),
    fecha: date("fecha").notNull(),
    almacenOrigenId: uuid("almacen_origen_id")
      .notNull()
      .references(() => almacenes.id),
    almacenDestinoId: uuid("almacen_destino_id")
      .notNull()
      .references(() => almacenes.id),
    folioGuia: text("folio_guia"),
    glosa: text("glosa"),
    estado: text("estado").notNull().default("contabilizado"),
    fechaReversa: date("fecha_reversa"),
    motivoAnulacion: text("motivo_anulacion"),
    usuarioCreacionId: uuid("usuario_creacion_id").references(() => usuarios.id, { onDelete: "set null" }),
    ...timestampsColumns,
  },
  (t) => [
    uniqueIndex("traslados_stock_empresa_codigo_unique").on(t.empresaId, t.codigo),
    check("traslados_stock_almacenes_distintos", sql`${t.almacenOrigenId} <> ${t.almacenDestinoId}`),
  ],
);

export const trasladosStockLineas = pgTable(
  "traslados_stock_lineas",
  {
    id: idColumn(),
    trasladoId: uuid("traslado_id")
      .notNull()
      .references(() => trasladosStock.id, { onDelete: "cascade" }),
    numeroLinea: integer("numero_linea").notNull(),
    productoId: uuid("producto_id")
      .notNull()
      .references(() => productos.id),
    cantidad: numeric("cantidad", { precision: 19, scale: 6 }).notNull(),
  },
  (t) => [
    index("traslados_stock_lineas_traslado_idx").on(t.trasladoId),
    check("traslados_stock_lineas_cantidad_positiva", sql`${t.cantidad} > 0`),
  ],
);
