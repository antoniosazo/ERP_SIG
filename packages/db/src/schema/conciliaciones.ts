import { index, pgTable, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { idColumn, timestampsColumns } from "./columns.helpers";
import { asientosLineas } from "./asientos-lineas";
import { cartolasMovimientos } from "./cartolas-movimientos";
import { cuentasBancarias } from "./cuentas-bancarias";
import { empresas } from "./empresas";
import { usuarios } from "./usuarios";

/**
 * Conciliación bancaria: un grupo calza movimientos de cartola con líneas contables de la cuenta
 * del banco (N a M). La suma de ambos lados es igual; un lado puede ir vacío solo si el otro suma
 * cero (un pago y su anulación). "Conciliado" se deduce de pertenecer a un grupo.
 */
export const conciliaciones = pgTable(
  "conciliaciones",
  {
    id: idColumn(),
    empresaId: uuid("empresa_id")
      .notNull()
      .references(() => empresas.id, { onDelete: "cascade" }),
    cuentaBancariaId: uuid("cuenta_bancaria_id")
      .notNull()
      .references(() => cuentasBancarias.id, { onDelete: "restrict" }),
    usuarioId: uuid("usuario_id").references(() => usuarios.id, { onDelete: "set null" }),
    ...timestampsColumns,
  },
  (t) => [index("conciliaciones_cuenta_idx").on(t.cuentaBancariaId)],
);

export const conciliacionesCartola = pgTable(
  "conciliaciones_cartola",
  {
    id: idColumn(),
    conciliacionId: uuid("conciliacion_id")
      .notNull()
      .references(() => conciliaciones.id, { onDelete: "cascade" }),
    movimientoId: uuid("movimiento_id")
      .notNull()
      .references(() => cartolasMovimientos.id, { onDelete: "restrict" }),
  },
  (t) => [uniqueIndex("conciliaciones_cartola_movimiento_unique").on(t.movimientoId)],
);

export const conciliacionesContables = pgTable(
  "conciliaciones_contables",
  {
    id: idColumn(),
    conciliacionId: uuid("conciliacion_id")
      .notNull()
      .references(() => conciliaciones.id, { onDelete: "cascade" }),
    asientoLineaId: uuid("asiento_linea_id")
      .notNull()
      .references(() => asientosLineas.id, { onDelete: "restrict" }),
  },
  (t) => [uniqueIndex("conciliaciones_contables_linea_unique").on(t.asientoLineaId)],
);
