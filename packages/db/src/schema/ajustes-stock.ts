import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, numeric, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { costoPromedioColumn, idColumn, montoColumn, timestampsColumns } from "./columns.helpers";
import { ajusteStockClaseEnum } from "./enums";
import { almacenes } from "./almacenes";
import { asientosContables } from "./asientos-contables";
import { centrosCosto } from "./centros-costo";
import { empresas } from "./empresas";
import { planCuentas } from "./plan-cuentas";
import { productos } from "./productos";
import { usuarios } from "./usuarios";

/**
 * Motivo de una entrada o salida de mercancías (merma, consumo interno, inventario inicial…). Su
 * cuenta es la contrapartida que se propone en cada línea.
 */
export const conceptosAjusteStock = pgTable(
  "conceptos_ajuste_stock",
  {
    id: idColumn(),
    empresaId: uuid("empresa_id")
      .notNull()
      .references(() => empresas.id, { onDelete: "cascade" }),
    clase: ajusteStockClaseEnum("clase").notNull(),
    nombre: text("nombre").notNull(),
    cuentaId: uuid("cuenta_id").references(() => planCuentas.id, { onDelete: "restrict" }),
    activo: boolean("activo").notNull().default(true),
    ...timestampsColumns,
  },
  (t) => [uniqueIndex("conceptos_ajuste_stock_nombre_unique").on(t.empresaId, t.clase, sql`lower(${t.nombre})`)],
);

/**
 * Entrada o Salida de mercancías sin documento de compra o venta (OIGN / OIGE de SAP B1). Mueve
 * stock y genera su asiento: inventario contra la cuenta de cada línea. No se edita: se anula con
 * reversa.
 */
export const ajustesStock = pgTable(
  "ajustes_stock",
  {
    id: idColumn(),
    empresaId: uuid("empresa_id")
      .notNull()
      .references(() => empresas.id, { onDelete: "cascade" }),
    clase: ajusteStockClaseEnum("clase").notNull(),
    codigo: text("codigo").notNull(),
    fecha: date("fecha").notNull(),
    conceptoId: uuid("concepto_id")
      .notNull()
      .references(() => conceptosAjusteStock.id, { onDelete: "restrict" }),
    glosa: text("glosa"),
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
    uniqueIndex("ajustes_stock_empresa_codigo_unique").on(t.empresaId, t.codigo),
    index("ajustes_stock_empresa_clase_fecha_idx").on(t.empresaId, t.clase, t.fecha),
    index("ajustes_stock_concepto_idx").on(t.conceptoId),
    index("ajustes_stock_asiento_idx").on(t.asientoId).where(sql`${t.asientoId} is not null`),
    index("ajustes_stock_asiento_reversa_idx").on(t.asientoReversaId).where(sql`${t.asientoReversaId} is not null`),
  ],
);

export const ajustesStockLineas = pgTable(
  "ajustes_stock_lineas",
  {
    id: idColumn(),
    ajusteId: uuid("ajuste_id")
      .notNull()
      .references(() => ajustesStock.id, { onDelete: "cascade" }),
    numeroLinea: integer("numero_linea").notNull(),
    productoId: uuid("producto_id")
      .notNull()
      .references(() => productos.id, { onDelete: "restrict" }),
    almacenId: uuid("almacen_id")
      .notNull()
      .references(() => almacenes.id, { onDelete: "restrict" }),
    cantidad: numeric("cantidad", { precision: 19, scale: 6 }).notNull(),
    /** En una entrada, el que se ingresó; en una salida, el promedio con que salió. */
    costoUnitario: costoPromedioColumn("costo_unitario").notNull(),
    costoTotal: montoColumn("costo_total").notNull(),
    cuentaId: uuid("cuenta_id")
      .notNull()
      .references(() => planCuentas.id, { onDelete: "restrict" }),
    centroCostoId: uuid("centro_costo_id").references(() => centrosCosto.id, { onDelete: "restrict" }),
    /** El movimiento de stock de la línea, para revertirlo al anular. */
    movimientoId: uuid("movimiento_id"),
  },
  (t) => [
    index("ajustes_stock_lineas_ajuste_idx").on(t.ajusteId),
    index("ajustes_stock_lineas_producto_idx").on(t.productoId),
    check("ajustes_stock_lineas_cantidad_positiva", sql`${t.cantidad} > 0`),
  ],
);
