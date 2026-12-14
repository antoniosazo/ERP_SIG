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
import { and, desc, eq, inArray, lte, or, sql } from "drizzle-orm";
import { db } from "../client";
import type { Tx } from "../client";
import { asientosLineas, documentosCompra, documentosVenta, empresas, monedas, pagos, pagosDocumentos, planCuentas, tiposCambio } from "../schema";
import { cuentasDeControl } from "./cuentas-control";

type Exec = Pick<typeof db, "select" | "selectDistinct"> | Tx;

export const redondearA = (x: number, decimales: number) => {
  const f = 10 ** decimales;
  return Math.round((x + Number.EPSILON) * f) / f;
};

/*
 * Regla de decimales: un monto nuevo (digitado, calculado o convertido) usa los decimales de su
 * moneda, según Administración → Monedas; los saldos ya guardados se leen con toda la precisión de
 * la base (4), para que las fracciones antiguas se puedan cerrar.
 */
const DECIMALES_EN_BASE = 4;

/** Para mostrar saldos: −0,5 y 0,5 redondean igual de lejos de cero. */
export const redondearSaldo = (x: number, decimales: number) => Math.sign(x) * redondearA(Math.abs(x), decimales) || 0;

/** Limpia el ruido de sumar en coma flotante sin perder nada de lo guardado. */
export const sinRuido = (x: number) => redondearA(x, DECIMALES_EN_BASE);

/** Para comparar saldos que salen de sumar valores guardados. */
export const RUIDO = 0.00001;

// El margen absorbe el ruido de sumar montos grandes en coma flotante.
export const cumpleDecimales = (n: number, decimales: number) => Math.abs(redondearA(n, decimales) - n) < 1e-6;

/**
 * Monto en moneda extranjera llevado a la funcional, redondeando desde la mitad hacia arriba.
 * Se multiplica en enteros (4 decimales del monto por 6 de la tasa): en coma flotante
 * 100,33 − 100 da 0,32999… y a 950 eso redondea a 313 en vez de 314.
 */
export function convertir(monto: number, tipoCambio: number, decimales: number): number {
  const exacto = BigInt(Math.round(monto * 1e4)) * BigInt(Math.round(tipoCambio * 1e6));
  const paso = BigInt(`1${"0".repeat(10 - decimales)}`);
  const negativo = exacto < BigInt(0);
  const unidades = Number(((negativo ? -exacto : exacto) + paso / BigInt(2)) / paso);
  return ((negativo ? -unidades : unidades) || 0) / 10 ** decimales;
}

export async function decimalesDe(exec: Exec, monedaId: string): Promise<number> {
  const [fila] = await exec.select({ decimales: monedas.decimales }).from(monedas).where(eq(monedas.id, monedaId));
  if (!fila) throw new Error("La moneda no existe.");
  return Math.min(fila.decimales, DECIMALES_EN_BASE);
}

/** Decimales de la moneda funcional y de los tipos de cambio de la empresa. */
export async function decimalesDeEmpresa(exec: Exec, empresaId: string) {
  const [fila] = await exec
    .select({ monedaId: monedas.id, codigo: monedas.codigo, funcional: monedas.decimales, tipoCambio: empresas.decimalesTipoCambio })
    .from(empresas)
    .innerJoin(monedas, eq(monedas.id, empresas.monedaFuncionalId))
    .where(eq(empresas.id, empresaId));
  if (!fila) throw new Error("La empresa no tiene una moneda funcional configurada.");
  return { ...fila, funcional: Math.min(fila.funcional, DECIMALES_EN_BASE) };
}

export function exigirDecimales(monto: number, decimales: number, etiqueta: string) {
  if (!cumpleDecimales(monto, decimales)) {
    throw new Error(`${etiqueta}: la moneda admite ${decimales} decimales (Administración → Monedas).`);
  }
}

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
    decimales: Math.min(funcional.decimales, DECIMALES_EN_BASE),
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
    f.debeFuncional ??= convertir(f.debe, tipoCambio, moneda.decimales);
    f.haberFuncional ??= convertir(f.haber, tipoCambio, moneda.decimales);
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
  const diferencia = sinRuido(filas.reduce((a, f) => a + f.debeFuncional! - f.haberFuncional!, 0));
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
 * Suma (debe − haber) de las líneas de la cuenta del cliente o proveedor en el asiento del
 * documento y en los de sus notas de crédito.
 */
async function saldoDeControl(
  exec: Exec,
  tabla: "venta" | "compra",
  documentoId: string,
  doc: { asientoId: string; terceroId: string },
  notas: string[],
) {
  // La cuenta es la que usó el documento, aunque después le hayan cambiado el tipo; las notas
  // antiguas pueden haber quedado en otra cuenta de control.
  const suyas = (await cuentasDeControl(exec, tabla, [documentoId])).get(documentoId) ?? [];
  const tipo = tabla === "venta" ? "Cliente" : "Proveedor";
  const enCuentas = suyas.length ? inArray(asientosLineas.cuentaId, suyas) : sql`false`;
  const lineas = await exec
    .select({ debe: asientosLineas.montoDebeFuncional, haber: asientosLineas.montoHaberFuncional })
    .from(asientosLineas)
    .innerJoin(planCuentas, eq(planCuentas.id, asientosLineas.cuentaId))
    .where(and(
      eq(asientosLineas.terceroId, doc.terceroId),
      or(
        and(eq(asientosLineas.asientoId, doc.asientoId), enCuentas),
        ...(notas.length ? [and(inArray(asientosLineas.asientoId, notas), or(eq(planCuentas.tipoCuenta, tipo), enCuentas))] : []),
      ),
    ));
  return lineas.reduce((a, l) => a + Number(l.debe) - Number(l.haber), 0);
}

/**
 * Valor en libros (moneda funcional) que le queda a una factura o nota de débito de compra en
 * moneda extranjera: lo que dicen su asiento (que ya trae los anticipos descontados) y los de
 * sus notas de crédito, menos los pagos vigentes.
 */
export async function valorLibroCompra(exec: Exec, empresaId: string, documentoId: string): Promise<number> {
  const [doc] = await exec
    .select({ asientoId: documentosCompra.asientoId, terceroId: documentosCompra.terceroId })
    .from(documentosCompra)
    .where(and(eq(documentosCompra.id, documentoId), eq(documentosCompra.empresaId, empresaId)));
  if (!doc?.asientoId) throw new Error("El documento no existe o no está contabilizado");
  const notas = await exec
    .select({ asientoId: documentosCompra.asientoId })
    .from(documentosCompra)
    .where(and(
      eq(documentosCompra.empresaId, empresaId),
      eq(documentosCompra.documentoBaseId, documentoId),
      eq(documentosCompra.docTipo, "nota_credito"),
      eq(documentosCompra.estado, "contabilizado"),
    ));
  const pagado = await exec
    .select({ monto: pagosDocumentos.montoAplicadoFuncional })
    .from(pagosDocumentos)
    .innerJoin(pagos, eq(pagos.id, pagosDocumentos.pagoId))
    .where(and(
      eq(pagos.empresaId, empresaId),
      eq(pagos.estado, "contabilizado"),
      eq(pagosDocumentos.documentoCompraId, documentoId),
    ));
  const saldo = await saldoDeControl(exec, "compra", documentoId, { asientoId: doc.asientoId, terceroId: doc.terceroId! }, notas.map((n) => n.asientoId!));
  return redondearA(-saldo - pagado.reduce((a, p) => a + Number(p.monto ?? 0), 0), 4);
}

/** Valor en libros que le queda a una factura de venta en moneda extranjera. */
export async function valorLibroVenta(exec: Exec, empresaId: string, documentoId: string): Promise<number> {
  const [doc] = await exec
    .select({ asientoId: documentosVenta.asientoId, terceroId: documentosVenta.terceroId })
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
  const cobrado = await exec
    .select({ monto: pagosDocumentos.montoAplicadoFuncional })
    .from(pagosDocumentos)
    .innerJoin(pagos, eq(pagos.id, pagosDocumentos.pagoId))
    .where(and(
      eq(pagos.empresaId, empresaId),
      eq(pagos.estado, "contabilizado"),
      eq(pagosDocumentos.documentoVentaId, documentoId),
    ));
  const saldo = await saldoDeControl(exec, "venta", documentoId, { asientoId: doc.asientoId, terceroId: doc.terceroId! }, notas.map((n) => n.asientoId!));
  return redondearA(saldo - cobrado.reduce((a, p) => a + Number(p.monto ?? 0), 0), 4);
}
