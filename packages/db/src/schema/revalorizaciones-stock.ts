import { sql } from "drizzle-orm";
import { date, index, integer, numeric, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { costoPromedioColumn, idColumn, montoColumn, timestampsColumns } from "./columns.helpers";
import { asientosContables } from "./asientos-contables";
import { empresas } from "./empresas";
import { planCuentas } from "./plan-cuentas";
import { productos } from "./productos";
import { usuarios } from "./usuarios";

/**
 * Revalorización de inventario por cambio de precio (como ORMV de SAP B1): cambia el costo promedio
 * del stock que hay y contabiliza la diferencia. No se edita: se anula con reversa.
 */
export const revalorizacionesStock = pgTable(
  "revalorizaciones_stock",
  {
    id: idColumn(),
    empresaId: uuid("empresa_id")
      .notNull()
      .references(() => empresas.id, { onDelete: "cascade" }),
    codigo: text("codigo").notNull(),
    fecha: date("fecha").notNull(),
    glosa: text("glosa"),
    /** Cuánto sube (o baja, en negativo) el valor del inventario. */
    montoTotal: montoColumn("monto_total").notNull(),
    estado: text("estado").notNull().default("contabilizado"),
    asientoId: uuid("asiento_id").references(() => asientosContables.id, { onDelete: "set null" }),
    asientoReversaId: uuid("asiento_reversa_id").references(() => asientosContables.id, { onDelete: "set null" }),
    fechaReversa: date("fecha_reversa"),
    motivoAnulacion: text("motivo_anulacion"),
    usuarioCreacionId: uuid("usuario_creacion_id").references(() => usuarios.id, { onDelete: "set null" }),
    ...timestampsColumns,
  },
  (t) => [
    uniqueIndex("revalorizaciones_stock_empresa_codigo_unique").on(t.empresaId, t.codigo),
    index("revalorizaciones_stock_asiento_idx").on(t.asientoId).where(sql`${t.asientoId} is not null`),
    index("revalorizaciones_stock_asiento_reversa_idx").on(t.asientoReversaId).where(sql`${t.asientoReversaId} is not null`),
  ],
);

export const revalorizacionesStockLineas = pgTable(
  "revalorizaciones_stock_lineas",
  {
    id: idColumn(),
    revalorizacionId: uuid("revalorizacion_id")
      .notNull()
      .references(() => revalorizacionesStock.id, { onDelete: "cascade" }),
    numeroLinea: integer("numero_linea").notNull(),
    productoId: uuid("producto_id")
      .notNull()
      .references(() => productos.id, { onDelete: "restrict" }),
    /** El stock que había al revalorizar. */
    cantidad: numeric("cantidad", { precision: 19, scale: 6 }).notNull(),
    costoAnterior: costoPromedioColumn("costo_anterior").notNull(),
    costoNuevo: costoPromedioColumn("costo_nuevo").notNull(),
    monto: montoColumn("monto").notNull(),
    /** La cuenta de aumento o de reducción del grupo de artículos, según el signo. */
    cuentaId: uuid("cuenta_id")
      .notNull()
      .references(() => planCuentas.id, { onDelete: "restrict" }),
    movimientoId: uuid("movimiento_id").notNull(),
  },
  (t) => [
    index("revalorizaciones_stock_lineas_documento_idx").on(t.revalorizacionId),
    index("revalorizaciones_stock_lineas_producto_idx").on(t.productoId),
  ],
);
