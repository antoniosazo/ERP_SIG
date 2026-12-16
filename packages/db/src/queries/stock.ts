import { and, asc, desc, eq, getTableColumns, sql } from "drizzle-orm";
import { db } from "../client";
import type { Tx } from "../client";
import { ajustesStock, almacenes, documentosCompra, documentosVenta, preciosEntrega, productoStock, productos, productosGrupos, revalorizacionesStock, stockMovimientos, trasladosStock } from "../schema";
import { cantidadConSigno, resolverAlmacen } from "./almacenes";

const redondear = (x: number, decimales = 4) => {
  const f = 10 ** decimales;
  return Math.round((x + Number.EPSILON) * f) / f;
};

/** Media unidad del sexto decimal, que es lo que guardan las cantidades. */
const HOLGURA = 0.0000005;

/** El costo promedio se guarda con más decimales que un monto (ver `costoPromedioColumn`). */
const redondearPromedio = (x: number) => redondear(x, 10);

/**
 * Costo de sacar `cantidad` de un saldo: lo que baja su valor. Así las salidas parciales suman
 * exactamente el valor del inventario y la última se lleva lo que dejó el redondeo.
 */
export function costoDeSalida(saldo: number, promedio: number, cantidad: number): number {
  return redondear(redondear(saldo * promedio) - redondear(redondear(saldo - cantidad, 6) * promedio));
}

/**
 * Saldo y promedio después de que entra mercadería. El valor que había se toma redondeado, para que
 * lo que sube el inventario sea exactamente el costo de la entrada.
 */
export function saldoTrasEntrada(saldo: number, promedio: number, cantidad: number, costoTotal: number) {
  const nuevaCantidad = redondear(saldo + cantidad, 6);
  return {
    cantidad: nuevaCantidad,
    promedio: nuevaCantidad > 0 ? redondearPromedio((redondear(saldo * promedio) + costoTotal) / nuevaCantidad) : 0,
  };
}

/** Lo que vale una entrada a un costo unitario. */
export const costoDeEntrada = (cantidad: number, costoUnitario: number) => redondear(cantidad * costoUnitario);

type Exec = Pick<typeof db, "select"> | Tx;

/**
 * Hora en que se registra cada movimiento. `now()` es la del inicio de la transacción: una que esperó
 * un bloqueo quedaría antes que la que pasó primero, y las líneas de un documento quedarían empatadas.
 */
const registradoAhora = sql`clock_timestamp()`;

/** Los movimientos de un precio de entrega o traslado anulado se anulan entre sí: no cuentan. */
export const movimientoVigente = sql`not exists (
  select 1 from ${preciosEntrega} where ${preciosEntrega.id} = ${stockMovimientos.origenId}
    and ${preciosEntrega.estado} = 'anulado' and ${stockMovimientos.origenTabla} = 'precios_entrega'
) and not exists (
  select 1 from ${trasladosStock} where ${trasladosStock.id} = ${stockMovimientos.origenId}
    and ${trasladosStock.estado} = 'anulado' and ${stockMovimientos.origenTabla} = 'traslados_stock'
)`;

/**
 * Para preguntar si algo se movió después: un ajuste, una revalorización, una entrada de mercadería,
 * una nota de crédito de compra o un documento de venta anulados tampoco estorban.
 * No sirve para validar fechas, porque su reversa sí cambia el stock en la fecha en que se anuló.
 */
export const movimientoQueImpideAnular = sql`${movimientoVigente} and not exists (
  select 1 from ${ajustesStock} where ${ajustesStock.id} = ${stockMovimientos.origenId}
    and ${ajustesStock.estado} = 'anulado' and ${stockMovimientos.origenTabla} = 'ajustes_stock'
) and not exists (
  select 1 from ${revalorizacionesStock} where ${revalorizacionesStock.id} = ${stockMovimientos.origenId}
    and ${revalorizacionesStock.estado} = 'anulado' and ${stockMovimientos.origenTabla} = 'revalorizaciones_stock'
) and not exists (
  select 1 from ${documentosCompra} where ${documentosCompra.id} = ${stockMovimientos.origenId}
    and ${documentosCompra.estado} = 'anulado' and ${documentosCompra.docTipo} in ('nota_credito', 'entrada_mercaderia')
    and ${stockMovimientos.origenTabla} = 'documentos_compra'
) and not exists (
  select 1 from ${documentosVenta} where ${documentosVenta.id} = ${stockMovimientos.origenId}
    and ${documentosVenta.estado} = 'anulado' and ${stockMovimientos.origenTabla} = 'documentos_venta'
)`;

/**
 * Suma (o resta) valor al inventario sin cambiar la cantidad y recalcula el promedio.
 * Requiere saldo mayor que cero.
 */
export async function aplicarAjusteValorStock(
  tx: Tx,
  empresaId: string,
  productoId: string,
  ajuste: { monto: number } & OrigenMov,
) {
  const [saldo] = await tx
    .select()
    .from(productoStock)
    .where(and(eq(productoStock.empresaId, empresaId), eq(productoStock.productoId, productoId)))
    .for("update");
  const cantidad = saldo ? Number(saldo.cantidad) : 0;
  if (!saldo || cantidad <= 0.000001) throw new Error("No queda stock al que sumarle el costo.");
  const valor = redondear(cantidad * Number(saldo.costoPromedio)) + ajuste.monto;
  if (valor < -0.01) throw new Error("El ajuste dejaría el inventario con valor negativo.");
  const nuevoProm = redondearPromedio(Math.max(valor, 0) / cantidad);
  await tx
    .update(productoStock)
    .set({ costoPromedio: nuevoProm.toString(), updatedAt: new Date() })
    .where(eq(productoStock.id, saldo.id));
  await tx.insert(stockMovimientos).values({
    createdAt: registradoAhora,
    empresaId,
    productoId,
    fecha: ajuste.fecha,
    tipo: "ajuste",
    cantidad: "0",
    costoUnitario: "0",
    costoTotal: ajuste.monto.toString(),
    saldoCantidad: cantidad.toString(),
    saldoCostoPromedio: nuevoProm.toString(),
    origenTabla: ajuste.origenTabla ?? null,
    origenId: ajuste.origenId ?? null,
    asientoId: ajuste.asientoId ?? null,
    glosa: ajuste.glosa ?? null,
  });
}

/**
 * Lo anulado después no estorba para anular, pero su reversa cambió el stock en su fecha: anular con
 * una fecha anterior podría dejar Existencias en negativo entre ambas.
 */
export async function exigirAnulacionAlDia(
  tx: Tx,
  empresaId: string,
  movimiento: { id: string; productoId: string; origenId: string | null },
  fecha: string,
) {
  const [ultimo] = await tx
    .select({ fecha: sql<string | null>`max(${stockMovimientos.fecha})` })
    .from(stockMovimientos)
    .where(and(
      eq(stockMovimientos.empresaId, empresaId),
      eq(stockMovimientos.productoId, movimiento.productoId),
      sql`${stockMovimientos.createdAt} > (select m.created_at from ${stockMovimientos} m where m.id = ${movimiento.id})`,
      sql`${stockMovimientos.origenId} is distinct from ${movimiento.origenId}`,
    ));
  if (ultimo?.fecha && fecha < ultimo.fecha) {
    throw new Error(`La fecha de anulación no puede ser anterior al ${ultimo.fecha}: ese día se anuló un movimiento posterior de este artículo.`);
  }
}

/** El saldo de un producto, tomado hasta confirmar. */
async function saldoBloqueado(tx: Tx, empresaId: string, productoId: string) {
  const [saldo] = await tx
    .select()
    .from(productoStock)
    .where(and(eq(productoStock.empresaId, empresaId), eq(productoStock.productoId, productoId)))
    .for("update");
  return { saldo, cantidad: saldo ? Number(saldo.cantidad) : 0, promedio: saldo ? Number(saldo.costoPromedio) : 0 };
}

/** Fija el promedio y deja en el Kardex cuánto cambió el valor, sin mover cantidad. */
async function fijarCostoPromedio(
  tx: Tx,
  empresaId: string,
  productoId: string,
  cambio: { saldoId: string; cantidad: number; costo: number; monto: number } & OrigenMov,
) {
  await tx.update(productoStock).set({ costoPromedio: cambio.costo.toString(), updatedAt: new Date() }).where(eq(productoStock.id, cambio.saldoId));
  const [mov] = await tx.insert(stockMovimientos).values({
    createdAt: registradoAhora,
    empresaId,
    productoId,
    fecha: cambio.fecha,
    tipo: "ajuste",
    cantidad: "0",
    costoUnitario: "0",
    costoTotal: cambio.monto.toString(),
    saldoCantidad: cambio.cantidad.toString(),
    saldoCostoPromedio: cambio.costo.toString(),
    origenTabla: cambio.origenTabla ?? null,
    origenId: cambio.origenId ?? null,
    asientoId: cambio.asientoId ?? null,
    glosa: cambio.glosa ?? null,
  }).returning({ id: stockMovimientos.id });
  return mov!.id;
}

/**
 * Revalorización por cambio de precio: el stock que hay pasa a valer `costoNuevo` cada unidad.
 * El monto es lo que cambia el valor redondeado, igual que en una salida, para que el mayor lo siga.
 */
export async function aplicarCambioPrecioStock(
  tx: Tx,
  empresaId: string,
  productoId: string,
  cambio: { costoNuevo: number } & OrigenMov,
) {
  const { saldo, cantidad, promedio } = await saldoBloqueado(tx, empresaId, productoId);
  const monto = redondear(redondear(cantidad * cambio.costoNuevo) - redondear(cantidad * promedio));
  const [prod] = await tx.select({ codigo: productos.codigo }).from(productos).where(eq(productos.id, productoId));
  if (!saldo || cantidad <= 0) throw new Error(`El artículo ${prod?.codigo ?? productoId} no tiene stock que revalorizar.`);
  if (!monto) throw new Error(`El costo nuevo de ${prod?.codigo ?? productoId} no cambia el valor de su stock.`);
  const { costoNuevo, ...origen } = cambio;
  const movimientoId = await fijarCostoPromedio(tx, empresaId, productoId, { saldoId: saldo.id, cantidad, costo: costoNuevo, monto, ...origen });
  return { monto, cantidad, costoAnterior: promedio, movimientoId };
}

/** Devuelve el promedio que había. Solo si el stock y el costo siguen como los dejó la revalorización. */
export async function aplicarReversaCambioPrecio(
  tx: Tx,
  empresaId: string,
  linea: { productoId: string; cantidad: number; costoAnterior: number; costoNuevo: number; monto: number },
  origen: OrigenMov,
) {
  const { saldo, cantidad, promedio } = await saldoBloqueado(tx, empresaId, linea.productoId);
  if (!saldo || Math.abs(cantidad - linea.cantidad) > HOLGURA || Math.abs(cantidad * (promedio - linea.costoNuevo)) > 0.01) {
    throw new Error("No se puede anular: el stock o el costo del artículo cambiaron después de la revalorización.");
  }
  await fijarCostoPromedio(tx, empresaId, linea.productoId, { saldoId: saldo.id, cantidad, costo: linea.costoAnterior, monto: -linea.monto, ...origen });
}

/** Existencias de un producto en un almacén: la suma de sus movimientos. */
export async function stockEnAlmacen(exec: Exec, empresaId: string, productoId: string, almacenId: string): Promise<number> {
  const [row] = await exec
    .select({ cantidad: sql<string>`coalesce(sum(${cantidadConSigno}), 0)` })
    .from(stockMovimientos)
    .where(and(
      eq(stockMovimientos.empresaId, empresaId),
      eq(stockMovimientos.productoId, productoId),
      eq(stockMovimientos.almacenId, almacenId),
    ));
  return redondear(Number(row?.cantidad ?? 0), 6);
}

/** Saldo actual de un producto en toda la empresa; el costo promedio es único. */
export async function obtenerStock(
  exec: Exec,
  empresaId: string,
  productoId: string,
): Promise<{ cantidad: number; costoPromedio: number } | null> {
  const [row] = await exec
    .select({ cantidad: productoStock.cantidad, costoPromedio: productoStock.costoPromedio })
    .from(productoStock)
    .where(and(eq(productoStock.empresaId, empresaId), eq(productoStock.productoId, productoId)));
  return row ? { cantidad: Number(row.cantidad), costoPromedio: Number(row.costoPromedio) } : null;
}

type OrigenMov = {
  fecha: string;
  origenTabla?: string | null;
  origenId?: string | null;
  glosa?: string | null;
  asientoId?: string | null;
};

/**
 * Entrada de stock con valoración a promedio ponderado móvil:
 * `nuevoProm = (qtyPrev·promPrev + cantidad·costoUnitario) / (qtyPrev + cantidad)`.
 * Debe llamarse dentro de una transacción. Devuelve el costo total de la entrada y el
 * saldo resultante.
 */
export async function aplicarEntradaStock(
  tx: Tx,
  empresaId: string,
  productoId: string,
  entrada: { cantidad: number; costoUnitario: number; almacenId: string } & OrigenMov,
) {
  const [saldo] = await tx
    .select()
    .from(productoStock)
    .where(and(eq(productoStock.empresaId, empresaId), eq(productoStock.productoId, productoId)))
    .for("update");

  const qtyPrev = saldo ? Number(saldo.cantidad) : 0;
  const promPrev = saldo ? Number(saldo.costoPromedio) : 0;
  const costoTotal = costoDeEntrada(entrada.cantidad, entrada.costoUnitario);
  const { cantidad: nuevaQty, promedio: nuevoProm } = saldoTrasEntrada(qtyPrev, promPrev, entrada.cantidad, costoTotal);

  if (saldo) {
    await tx
      .update(productoStock)
      .set({ cantidad: nuevaQty.toString(), costoPromedio: nuevoProm.toString(), updatedAt: new Date() })
      .where(eq(productoStock.id, saldo.id));
  } else {
    await tx
      .insert(productoStock)
      .values({
        empresaId,
        productoId,
        cantidad: nuevaQty.toString(),
        costoPromedio: nuevoProm.toString(),
      });
  }

  const [mov] = await tx.insert(stockMovimientos).values({
    createdAt: registradoAhora,
    empresaId,
    productoId,
    almacenId: entrada.almacenId,
    fecha: entrada.fecha,
    tipo: "entrada",
    cantidad: entrada.cantidad.toString(),
    costoUnitario: entrada.costoUnitario.toString(),
    costoTotal: costoTotal.toString(),
    saldoCantidad: nuevaQty.toString(),
    saldoCostoPromedio: nuevoProm.toString(),
    origenTabla: entrada.origenTabla ?? null,
    origenId: entrada.origenId ?? null,
    asientoId: entrada.asientoId ?? null,
    glosa: entrada.glosa ?? null,
  }).returning({ id: stockMovimientos.id });

  return { costoTotal, saldoCantidad: nuevaQty, saldoCostoPromedio: nuevoProm, movimientoId: mov!.id };
}

/**
 * Revierte una entrada previa (anulación de Entrada de Mercadería): quita la cantidad y
 * descuenta el valor original de la capa, recalculando el promedio del saldo restante.
 */
export async function aplicarReversaEntrada(
  tx: Tx,
  empresaId: string,
  movimientoOrigenId: string,
  fecha: string,
  asientoId?: string,
) {
  const [mov] = await tx
    .select()
    .from(stockMovimientos)
    .where(and(eq(stockMovimientos.id, movimientoOrigenId), eq(stockMovimientos.empresaId, empresaId)));
  if (!mov) throw new Error("El movimiento de stock a revertir no existe");
  if (mov.tipo !== "entrada") throw new Error("Solo se revierten movimientos de entrada");
  const posteriores = await tx
    .select({ id: stockMovimientos.id, origenId: stockMovimientos.origenId })
    .from(stockMovimientos)
    .where(and(
      eq(stockMovimientos.empresaId, empresaId),
      eq(stockMovimientos.productoId, mov.productoId),
      sql`${stockMovimientos.createdAt} > (select m.created_at from ${stockMovimientos} m where m.id = ${mov.id})`,
      movimientoQueImpideAnular,
    ));
  if (posteriores.some((p) => p.origenId !== mov.origenId)) {
    throw new Error(
      "No se puede anular la entrada porque el artículo tiene movimientos de stock posteriores.",
    );
  }
  await exigirAnulacionAlDia(tx, empresaId, mov, fecha);

  const [saldo] = await tx
    .select()
    .from(productoStock)
    .where(
      and(
        eq(productoStock.empresaId, empresaId),
        eq(productoStock.productoId, mov.productoId),
      ),
    )
    .for("update");

  const qtyPrev = saldo ? Number(saldo.cantidad) : 0;
  const promPrev = saldo ? Number(saldo.costoPromedio) : 0;
  const cant = Number(mov.cantidad);
  const costoTotal = Number(mov.costoTotal);
  const enAlmacen = mov.almacenId ? await stockEnAlmacen(tx, empresaId, mov.productoId, mov.almacenId) : qtyPrev;
  if (!saldo || qtyPrev + HOLGURA < cant || enAlmacen + HOLGURA < cant) {
    throw new Error(
      "No se puede anular la entrada porque parte de la mercadería ya no está disponible.",
    );
  }
  const nuevaQty = redondear(qtyPrev - cant, 6);
  const valor = redondear(qtyPrev * promPrev) - costoTotal;
  if (valor < -0.01) {
    throw new Error("No se puede anular la entrada porque produciría un valor de inventario negativo.");
  }
  const nuevoProm = nuevaQty > 0 ? redondearPromedio(Math.max(valor, 0) / nuevaQty) : 0;

  if (saldo) {
    await tx
      .update(productoStock)
      .set({
        cantidad: nuevaQty.toString(),
        costoPromedio: nuevoProm.toString(),
        updatedAt: new Date(),
      })
      .where(eq(productoStock.id, saldo.id));
  }

  await tx.insert(stockMovimientos).values({
    createdAt: registradoAhora,
    empresaId,
    productoId: mov.productoId,
    almacenId: mov.almacenId,
    fecha,
    tipo: "salida",
    cantidad: cant.toString(),
    costoUnitario: mov.costoUnitario,
    costoTotal: costoTotal.toString(),
    saldoCantidad: nuevaQty.toString(),
    saldoCostoPromedio: nuevoProm.toString(),
    origenTabla: mov.origenTabla,
    origenId: mov.origenId,
    asientoId: asientoId ?? null,
    glosa: `Reversa de entrada — ${mov.glosa ?? ""}`.trim(),
  });

  return { saldoCantidad: nuevaQty, saldoCostoPromedio: nuevoProm };
}

/**
 * Salida de stock al costo promedio vigente (venta de inventario). El promedio no cambia.
 * Debe llamarse dentro de una transacción.
 */
export async function aplicarSalidaStock(
  tx: Tx,
  empresaId: string,
  productoId: string,
  salida: { cantidad: number; almacenId: string } & OrigenMov,
) {
  const [saldo] = await tx
    .select()
    .from(productoStock)
    .where(and(eq(productoStock.empresaId, empresaId), eq(productoStock.productoId, productoId)))
    .for("update");

  const qtyPrev = saldo ? Number(saldo.cantidad) : 0;
  const prom = saldo ? Number(saldo.costoPromedio) : 0;
  // El saldo de la empresa está bloqueado: nadie más mueve este producto mientras se suma.
  const enAlmacen = await stockEnAlmacen(tx, empresaId, productoId, salida.almacenId);
  const disponible = Math.min(qtyPrev, enAlmacen);
  if (salida.cantidad > disponible + HOLGURA) {
    const [prod] = await tx.select({ codigo: productos.codigo }).from(productos).where(eq(productos.id, productoId));
    const [almacen] = await tx.select({ codigo: almacenes.codigo }).from(almacenes).where(eq(almacenes.id, salida.almacenId));
    throw new Error(
      `No hay stock suficiente de ${prod?.codigo ?? productoId} en el almacén ${almacen?.codigo ?? ""} (disponible ${disponible}, se necesitan ${salida.cantidad}).`,
    );
  }

  const costoUnitario = prom;
  const costoTotal = costoDeSalida(qtyPrev, prom, salida.cantidad);
  const nuevaQty = redondear(qtyPrev - salida.cantidad, 6);

  if (saldo) {
    await tx
      .update(productoStock)
      .set({ cantidad: nuevaQty.toString(), updatedAt: new Date() })
      .where(eq(productoStock.id, saldo.id));
  } else {
    await tx
      .insert(productoStock)
      .values({ empresaId, productoId, cantidad: nuevaQty.toString(), costoPromedio: "0" });
  }

  const [mov] = await tx.insert(stockMovimientos).values({
    createdAt: registradoAhora,
    empresaId,
    productoId,
    almacenId: salida.almacenId,
    fecha: salida.fecha,
    tipo: "salida",
    cantidad: salida.cantidad.toString(),
    costoUnitario: costoUnitario.toString(),
    costoTotal: costoTotal.toString(),
    saldoCantidad: nuevaQty.toString(),
    saldoCostoPromedio: prom.toString(),
    origenTabla: salida.origenTabla ?? null,
    origenId: salida.origenId ?? null,
    asientoId: salida.asientoId ?? null,
    glosa: salida.glosa ?? null,
  }).returning({ id: stockMovimientos.id });

  return { costoUnitario, costoTotal, saldoCantidad: nuevaQty, movimientoId: mov!.id };
}

/**
 * Revierte una salida previa (anulación de una venta de inventario): repone la cantidad
 * a su costo original y recalcula el promedio.
 */
export async function aplicarReversaSalida(
  tx: Tx,
  empresaId: string,
  movimientoOrigenId: string,
  fecha: string,
  asientoId?: string,
) {
  const [mov] = await tx
    .select()
    .from(stockMovimientos)
    .where(and(eq(stockMovimientos.id, movimientoOrigenId), eq(stockMovimientos.empresaId, empresaId)));
  if (!mov) throw new Error("El movimiento de stock a revertir no existe");
  if (mov.tipo !== "salida") throw new Error("Solo se revierten movimientos de salida");
  // La mercadería vuelve a su almacén: no puede quedar en uno inactivo.
  if (mov.almacenId) await resolverAlmacen(tx, empresaId, mov.almacenId);

  const [saldo] = await tx
    .select()
    .from(productoStock)
    .where(and(eq(productoStock.empresaId, empresaId), eq(productoStock.productoId, mov.productoId)))
    .for("update");

  const qtyPrev = saldo ? Number(saldo.cantidad) : 0;
  const promPrev = saldo ? Number(saldo.costoPromedio) : 0;
  const cant = Number(mov.cantidad);
  const costoTotal = Number(mov.costoTotal);
  const { cantidad: nuevaQty, promedio: nuevoProm } = saldoTrasEntrada(qtyPrev, promPrev, cant, costoTotal);

  if (saldo) {
    await tx
      .update(productoStock)
      .set({ cantidad: nuevaQty.toString(), costoPromedio: nuevoProm.toString(), updatedAt: new Date() })
      .where(eq(productoStock.id, saldo.id));
  } else {
    await tx
      .insert(productoStock)
      .values({ empresaId, productoId: mov.productoId, cantidad: nuevaQty.toString(), costoPromedio: nuevoProm.toString() });
  }

  await tx.insert(stockMovimientos).values({
    createdAt: registradoAhora,
    empresaId,
    productoId: mov.productoId,
    almacenId: mov.almacenId,
    fecha,
    tipo: "entrada",
    cantidad: cant.toString(),
    costoUnitario: mov.costoUnitario,
    costoTotal: costoTotal.toString(),
    saldoCantidad: nuevaQty.toString(),
    saldoCostoPromedio: nuevoProm.toString(),
    origenTabla: mov.origenTabla,
    origenId: mov.origenId,
    asientoId: asientoId ?? null,
    glosa: `Reversa de salida — ${mov.glosa ?? ""}`.trim(),
  });

  return { saldoCantidad: nuevaQty, saldoCostoPromedio: nuevoProm };
}

/**
 * Pasa mercadería de un almacén a otro: una salida y una entrada al costo promedio. No toca
 * `producto_stock`, porque el total de la empresa y su promedio no cambian.
 */
export async function aplicarTrasladoStock(
  tx: Tx,
  empresaId: string,
  productoId: string,
  traslado: { cantidad: number; origenAlmacenId: string; destinoAlmacenId: string } & OrigenMov,
) {
  // El mismo bloqueo que las demás operaciones: nadie mueve el producto mientras se suma.
  const [saldo] = await tx
    .select()
    .from(productoStock)
    .where(and(eq(productoStock.empresaId, empresaId), eq(productoStock.productoId, productoId)))
    .for("update");
  const total = saldo ? Number(saldo.cantidad) : 0;
  const promedio = saldo ? Number(saldo.costoPromedio) : 0;
  const disponible = Math.min(total, await stockEnAlmacen(tx, empresaId, productoId, traslado.origenAlmacenId));
  if (traslado.cantidad > disponible + HOLGURA) {
    const [prod] = await tx.select({ codigo: productos.codigo }).from(productos).where(eq(productos.id, productoId));
    const [almacen] = await tx.select({ codigo: almacenes.codigo }).from(almacenes).where(eq(almacenes.id, traslado.origenAlmacenId));
    throw new Error(
      `No hay stock suficiente de ${prod?.codigo ?? productoId} en el almacén ${almacen?.codigo ?? ""} (disponible ${disponible}, se necesitan ${traslado.cantidad}).`,
    );
  }
  const movimiento = (almacenId: string, tipo: "entrada" | "salida") => ({
    createdAt: registradoAhora,
    empresaId,
    productoId,
    almacenId,
    fecha: traslado.fecha,
    tipo,
    cantidad: traslado.cantidad.toString(),
    costoUnitario: promedio.toString(),
    costoTotal: redondear(traslado.cantidad * promedio).toString(),
    saldoCantidad: total.toString(),
    saldoCostoPromedio: promedio.toString(),
    origenTabla: traslado.origenTabla ?? null,
    origenId: traslado.origenId ?? null,
    glosa: traslado.glosa ?? null,
  });
  // De a uno, para que la salida quede registrada antes que la entrada.
  await tx.insert(stockMovimientos).values(movimiento(traslado.origenAlmacenId, "salida"));
  await tx.insert(stockMovimientos).values(movimiento(traslado.destinoAlmacenId, "entrada"));
}

/** Movimientos de un producto, más recientes primero, con el saldo de su almacén. */
export async function listarKardex(empresaId: string, productoId: string) {
  return db
    .select({
      ...getTableColumns(stockMovimientos),
      almacenCodigo: almacenes.codigo,
      // Como el saldo de la empresa, se acumula en el orden en que se registraron los movimientos.
      saldoAlmacen: sql<string | null>`case when ${stockMovimientos.almacenId} is null then null else
        sum(${cantidadConSigno}) over (partition by ${stockMovimientos.almacenId} order by ${stockMovimientos.createdAt}, ${stockMovimientos.id}) end`,
    })
    .from(stockMovimientos)
    .leftJoin(almacenes, eq(almacenes.id, stockMovimientos.almacenId))
    .where(and(eq(stockMovimientos.empresaId, empresaId), eq(stockMovimientos.productoId, productoId)))
    .orderBy(desc(stockMovimientos.fecha), desc(stockMovimientos.createdAt));
}

/** Existencias por producto y almacén (sin los que están en cero). */
export async function listarStockPorAlmacen(empresaId: string) {
  return db
    .select({
      productoId: stockMovimientos.productoId,
      almacenId: almacenes.id,
      almacenCodigo: almacenes.codigo,
      almacenNombre: almacenes.nombre,
      cantidad: sql<string>`sum(${cantidadConSigno})`,
    })
    .from(stockMovimientos)
    .innerJoin(almacenes, eq(almacenes.id, stockMovimientos.almacenId))
    .where(eq(stockMovimientos.empresaId, empresaId))
    .groupBy(stockMovimientos.productoId, almacenes.id)
    .having(sql`abs(sum(${cantidadConSigno})) > 0.000001`)
    .orderBy(asc(almacenes.codigo));
}

/** Saldos de inventario de la empresa (solo productos con fila de stock). */
export async function listarStockDeEmpresa(empresaId: string) {
  return db
    .select({
      productoId: productoStock.productoId,
      codigo: productos.codigo,
      nombre: productos.nombre,
      grupoId: productos.grupoId,
      grupoNombre: productosGrupos.nombre,
      cantidad: productoStock.cantidad,
      costoPromedio: productoStock.costoPromedio,
      valor: sql<string>`(${productoStock.cantidad} * ${productoStock.costoPromedio})`,
    })
    .from(productoStock)
    .innerJoin(productos, eq(productoStock.productoId, productos.id))
    .innerJoin(productosGrupos, eq(productos.grupoId, productosGrupos.id))
    .where(eq(productoStock.empresaId, empresaId))
    .orderBy(asc(productos.codigo));
}
