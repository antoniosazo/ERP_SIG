/**
 * La cuenta de cliente o proveedor de un documento es la que quedó en su asiento, no la que el
 * tercero tenga hoy: cobros, pagos y notas de crédito tienen que rebajar esa, o una cuenta queda
 * con saldo deudor y la otra con saldo acreedor para siempre.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import type { db, Tx } from "../client";
import { asientosLineas, documentosCompra, documentosVenta, planCuentas } from "../schema";

/**
 * Id de documento → cuentas de control de su asiento (lo normal es una). El lado y el tipo de
 * cuenta importan: otras líneas (costos, anticipos) también llevan al tercero.
 */
export async function cuentasDeControl(
  exec: Pick<typeof db, "select" | "selectDistinct"> | Tx,
  tabla: "venta" | "compra",
  documentoIds: string[],
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!documentoIds.length) return out;
  const documentos = tabla === "venta" ? documentosVenta : documentosCompra;
  // Venta: la factura carga al cliente (debe). Compra: abona al proveedor (haber).
  const lado = tabla === "venta" ? asientosLineas.montoDebeFuncional : asientosLineas.montoHaberFuncional;
  const filas = await exec
    .selectDistinct({ documentoId: documentos.id, cuentaId: asientosLineas.cuentaId, tipo: planCuentas.tipoCuenta })
    .from(documentos)
    .innerJoin(asientosLineas, and(
      eq(asientosLineas.asientoId, documentos.asientoId),
      eq(asientosLineas.terceroId, documentos.terceroId),
    ))
    .innerJoin(planCuentas, eq(planCuentas.id, asientosLineas.cuentaId))
    .where(and(inArray(documentos.id, documentoIds), sql`${lado} > 0`));
  const tipo = tabla === "venta" ? "Cliente" : "Proveedor";
  for (const id of documentoIds) {
    const delDocumento = filas.filter((f) => f.documentoId === id);
    const deControl = delDocumento.filter((f) => f.tipo === tipo);
    // Si a la cuenta le cambiaron el tipo después, sirve la que quede en ese lado con el tercero.
    const elegidas = deControl.length ? deControl : delDocumento;
    if (elegidas.length) out.set(id, elegidas.map((f) => f.cuentaId));
  }
  return out;
}
