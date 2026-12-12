import { date, index, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { idColumn, montoColumn, timestampsColumns } from "./columns.helpers";
import { criterioRepartoEnum, precioEntregaEstadoEnum } from "./enums";
import { asientosContables } from "./asientos-contables";
import { carpetasImportacion } from "./carpetas-importacion";
import { documentosCompra } from "./documentos-compra";
import { empresas } from "./empresas";
import { productos } from "./productos";
import { usuarios } from "./usuarios";

/** Precio de entrega: reparte costos de importación en el inventario recibido. */
export const preciosEntrega = pgTable(
  "precios_entrega",
  {
    id: idColumn(),
    empresaId: uuid("empresa_id")
      .notNull()
      .references(() => empresas.id, { onDelete: "cascade" }),
    carpetaId: uuid("carpeta_id")
      .notNull()
      .references(() => carpetasImportacion.id, { onDelete: "restrict" }),
    codigo: text("codigo").notNull(),
    fecha: date("fecha").notNull(),
    criterio: criterioRepartoEnum("criterio").notNull(),
    estado: precioEntregaEstadoEnum("estado").notNull().default("contabilizado"),
    montoTotal: montoColumn("monto_total").notNull(),
    asientoId: uuid("asiento_id").references(() => asientosContables.id, { onDelete: "set null" }),
    asientoReversaId: uuid("asiento_reversa_id").references(() => asientosContables.id, { onDelete: "set null" }),
    usuarioCreacionId: uuid("usuario_creacion_id").references(() => usuarios.id, { onDelete: "set null" }),
    ...timestampsColumns,
  },
  (t) => [uniqueIndex("precios_entrega_empresa_codigo_unique").on(t.empresaId, t.codigo)],
);

/** Costo tomado de cada documento. */
export const preciosEntregaFuentes = pgTable(
  "precios_entrega_fuentes",
  {
    id: idColumn(),
    precioEntregaId: uuid("precio_entrega_id")
      .notNull()
      .references(() => preciosEntrega.id, { onDelete: "cascade" }),
    documentoId: uuid("documento_id")
      .notNull()
      .references(() => documentosCompra.id, { onDelete: "restrict" }),
    monto: montoColumn("monto").notNull(),
  },
  (t) => [index("precios_entrega_fuentes_documento_idx").on(t.documentoId)],
);

/** Reparto por recepción y producto. */
export const preciosEntregaLineas = pgTable(
  "precios_entrega_lineas",
  {
    id: idColumn(),
    precioEntregaId: uuid("precio_entrega_id")
      .notNull()
      .references(() => preciosEntrega.id, { onDelete: "cascade" }),
    entradaId: uuid("entrada_id")
      .notNull()
      .references(() => documentosCompra.id, { onDelete: "restrict" }),
    productoId: uuid("producto_id")
      .notNull()
      .references(() => productos.id, { onDelete: "restrict" }),
    cantidad: montoColumn("cantidad").notNull(),
    valor: montoColumn("valor").notNull(),
    asignado: montoColumn("asignado").notNull(),
    aExistencias: montoColumn("a_existencias").notNull(),
    aCostoVenta: montoColumn("a_costo_venta").notNull(),
  },
  (t) => [index("precios_entrega_lineas_entrada_idx").on(t.entradaId)],
);
