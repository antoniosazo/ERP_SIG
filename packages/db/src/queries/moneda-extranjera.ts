/**
 * Contabilización en moneda extranjera.
 *
 * Criterio: cada documento se registra al tipo de cambio de su fecha. Las partidas no
 * monetarias (existencias, GR-IR, gasto) conservan ese valor; la diferencia que aparece al
 * facturar o pagar a otro tipo de cambio va a la cuenta de diferencia de cambio. Los saldos
 * abiertos no se revalorizan (pendiente: ajuste de cierre).
 *
 * Los documentos en moneda funcional no pasan por aquí.
 */
import { and, desc, eq, inArray, lte, sql } from "drizzle-orm";
import { db } from "../client";
import type { Tx } from "../client";
import { asientosLineas, documentosCompra, documentosVenta, empresas, monedas, pagos, pagosDocumentos, planCuentas, tiposCambio } from "../schema";
import { aplicacionesVigentes } from "./anticipos-compra";

type Exec = Pick<typeof db, "select"> | Tx;

export const redondearA = (x: number, decimales: number) => {
  const f = 10 ** decimales;
  return Math.round((x + Number.EPSILON) * f) / f;
};

export type ContextoMoneda = {
  funcionalId: string;
  /** Decimales de la moneda funcional (CLP: 0). */
  decimales: number;
  codigo: string;
  extranjera: boolean;
};

export async function contextoMoneda(exec: Exec, empresaId: string, monedaId: string): Promise<ContextoMoneda> {
  const [empresa] = await exec
    .select({ funcionalId: empresas.monedaFuncionalId })
    .from(empresas)
    .where(eq(empresas.id, empresaId));
  if (!empresa?.funcionalId) throw new Error("La empresa no tiene una moneda funcional configurada.");
  const filas = await exec
    .select({ id: monedas.id, codigo: monedas.codigo, decimales: monedas.decimales })
    .from(monedas)
    .where(and(eq(monedas.empresaId, empresaId), inArray(monedas.id, [empresa.funcionalId, monedaId])));
  const funcional = filas.find((m) => m.id === empresa.funcionalId);
  const moneda = filas.find((m) => m.id === monedaId);
  if (!funcional || !moneda) throw new Error("La moneda no pertenece a esta empresa.");
  return {
    funcionalId: funcional.id,
    decimales: funcional.decimales,
    codigo: moneda.codigo,
    extranjera: moneda.id !== funcional.id,
  };
}

/** Diferencia que se tolera al comparar saldos: media unidad mínima de la moneda, a lo más 0,005. */
export async function holguraDe(exec: Exec, monedaId: string): Promise<number> {
  const [fila] = await exec.select({ decimales: monedas.decimales }).from(monedas).where(eq(monedas.id, monedaId));
  return Math.min(0.005, 0.5 / 10 ** Math.min(fila?.decimales ?? 0, 4));
}

/**
 * Último tipo de cambio registrado hasta la fecha (null si no hay ninguno). Los tipos de cambio se
 * guardan en pesos: si la empresa lleva otra moneda funcional no sirven y hay que ingresarlo a mano.
 */
export async function tipoCambioDelDia(exec: Exec, monedaId: string, fecha: string): Promise<number | null> {
  const [funcional] = await exec
    .select({ codigo: monedas.codigo })
    .from(empresas)
    .innerJoin(monedas, eq(monedas.id, empresas.monedaFuncionalId))
    .where(sql`${empresas.id} = (select empresa_id from monedas where id = ${monedaId})`);
  if (funcional?.codigo !== "CLP") return null;
  const [fila] = await exec
    .select({ valor: tiposCambio.valorEnClp })
    .from(tiposCambio)
    .where(and(eq(tiposCambio.monedaId, monedaId), lte(tiposCambio.fecha, fecha)))
    .orderBy(desc(tiposCambio.fecha))
    .limit(1);
  return fila ? Number(fila.valor) : null;
}

export type FilaConMoneda = {
  cuentaId: string;
  centroCostoId: string | null;
  terceroId: string | null;
  glosa: string;
  /** Monto en la moneda del documento; tras convertir, en la moneda en que se registra la línea. */
  debe: number;
  haber: number;
  debeFuncional?: number;
  haberFuncional?: number;
  monedaId?: string;
  tipoCambio?: number;
  /** Saldo por pagar o cobrar: debe quedar en la moneda del documento. */
  monetaria?: boolean;
};

/**
 * Completa cada línea con su monto funcional. Las cuentas que solo admiten moneda funcional
 * se registran en pesos; las demás, en la moneda del documento con su equivalente. Lo que no
 * cuadre en pesos (cambio de tasa entre documentos o redondeo) va a diferencia de cambio.
 */
export function convertirAFuncional(
  filas: FilaConMoneda[],
  opciones: {
    moneda: ContextoMoneda;
    monedaDocumentoId: string;
    tipoCambio: number;
    /** Ids de las cuentas que solo admiten la moneda funcional. */
    soloFuncional: Set<string>;
    cuentaDiferenciaCambio: string | null;
  },
): string | null {
  const { moneda, monedaDocumentoId, tipoCambio, soloFuncional } = opciones;
  for (const f of filas) {
    f.debeFuncional ??= redondearA(f.debe * tipoCambio, moneda.decimales);
    f.haberFuncional ??= redondearA(f.haber * tipoCambio, moneda.decimales);
    if (soloFuncional.has(f.cuentaId) && !f.monetaria) {
      f.debe = f.debeFuncional;
      f.haber = f.haberFuncional;
      f.monedaId = moneda.funcionalId;
      f.tipoCambio = 1;
    } else {
      f.monedaId = monedaDocumentoId;
      f.tipoCambio = tipoCambio;
    }
  }
  const diferencia = redondearA(
    filas.reduce((a, f) => a + f.debeFuncional! - f.haberFuncional!, 0),
    moneda.decimales,
  );
  if (diferencia === 0) return null;
  if (!opciones.cuentaDiferenciaCambio) {
    return "Configura la cuenta de diferencia de cambio en Determinación de cuentas.";
  }
  const debe = diferencia < 0 ? -diferencia : 0;
  const haber = diferencia > 0 ? diferencia : 0;
  filas.push({
    cuentaId: opciones.cuentaDiferenciaCambio,
    centroCostoId: null,
    terceroId: null,
    glosa: "Diferencia de cambio",
    debe,
    haber,
    debeFuncional: debe,
    haberFuncional: haber,
    monedaId: moneda.funcionalId,
    tipoCambio: 1,
  });
  return null;
}

/**
 * Valor en libros (moneda funcional) que le queda a una factura o nota de débito de compra en
 * moneda extranjera: su valor contabilizado, menos notas de crédito y pagos vigentes.
 */
export async function valorLibroCompra(
  exec: Exec,
  empresaId: string,
  documentoId: string,
  decimales: number,
): Promise<number> {
  const [doc] = await exec
    .select({ total: documentosCompra.montoTotal, tc: documentosCompra.tipoCambio })
    .from(documentosCompra)
    .where(and(eq(documentosCompra.id, documentoId), eq(documentosCompra.empresaId, empresaId)));
  if (!doc) throw new Error("El documento no existe");
  const notas = await exec
    .select({ total: documentosCompra.montoTotal, tc: documentosCompra.tipoCambio })
    .from(documentosCompra)
    .where(and(
      eq(documentosCompra.empresaId, empresaId),
      eq(documentosCompra.documentoBaseId, documentoId),
      eq(documentosCompra.docTipo, "nota_credito"),
      eq(documentosCompra.estado, "contabilizado"),
    ));
  const aplicados = await exec
    .select({ monto: pagosDocumentos.montoAplicadoFuncional })
    .from(pagosDocumentos)
    .innerJoin(pagos, eq(pagos.id, pagosDocumentos.pagoId))
    .where(and(
      eq(pagos.empresaId, empresaId),
      eq(pagos.estado, "contabilizado"),
      eq(pagosDocumentos.documentoCompraId, documentoId),
    ));
  const libro = (d: { total: string; tc: string }) => redondearA(Number(d.total) * Number(d.tc), decimales);
  const anticipos = await aplicacionesVigentes(exec, empresaId, "facturaId", [documentoId]);
  return redondearA(
    libro(doc) -
      notas.reduce((a, n) => a + libro(n), 0) -
      aplicados.reduce((a, p) => a + Number(p.monto ?? 0), 0) -
      anticipos.reduce((a, p) => a + Number(p.proveedor ?? 0), 0),
    decimales,
  );
}

/**
 * Lo mismo para una factura o nota de débito de venta. Parte de lo que su asiento dejó en la
 * cuenta del cliente (las ventas se contabilizan con cuatro decimales, sin redondear a la
 * moneda funcional), menos sus notas de crédito y los cobros vigentes: así la cuenta queda en cero.
 */
export async function valorLibroVenta(exec: Exec, empresaId: string, documentoId: string): Promise<number> {
  const [doc] = await exec
    .select({ asientoId: documentosVenta.asientoId })
    .from(documentosVenta)
    .where(and(eq(documentosVenta.id, documentoId), eq(documentosVenta.empresaId, empresaId)));
  if (!doc?.asientoId) throw new Error("El documento no existe o no está contabilizado");
  const notas = await exec
    .select({ asientoId: documentosVenta.asientoId })
    .from(documentosVenta)
    .where(and(
      eq(documentosVenta.empresaId, empresaId),
      eq(documentosVenta.documentoReferenciaId, documentoId),
      eq(documentosVenta.clase, "Nota de Crédito"),
      eq(documentosVenta.estado, "contabilizado"),
    ));
  const lineas = await exec
    .select({ debe: asientosLineas.montoDebeFuncional, haber: asientosLineas.montoHaberFuncional })
    .from(asientosLineas)
    .innerJoin(planCuentas, eq(planCuentas.id, asientosLineas.cuentaId))
    .where(and(
      inArray(asientosLineas.asientoId, [doc.asientoId, ...notas.map((n) => n.asientoId!)]),
      eq(planCuentas.tipoCuenta, "Cliente"),
    ));
  const cobrado = await exec
    .select({ monto: pagosDocumentos.montoAplicadoFuncional })
    .from(pagosDocumentos)
    .innerJoin(pagos, eq(pagos.id, pagosDocumentos.pagoId))
    .where(and(
      eq(pagos.empresaId, empresaId),
      eq(pagos.estado, "contabilizado"),
      eq(pagosDocumentos.documentoVentaId, documentoId),
    ));
  return redondearA(
    lineas.reduce((a, l) => a + Number(l.debe) - Number(l.haber), 0) -
      cobrado.reduce((a, p) => a + Number(p.monto ?? 0), 0),
    4,
  );
}
