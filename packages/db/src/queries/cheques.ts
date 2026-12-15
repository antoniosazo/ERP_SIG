import { hoyEnChile, type ProtestarChequeInput, type RegistrarDepositoInput } from "@erp/shared";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "../client";
import {
  asientosContables,
  asientosLineas,
  bancos,
  cheques,
  cuentasBancarias,
  depositos,
  depositosCheques,
  empresas,
  pagos,
  pagosDocumentos,
  pagosMedios,
  planCuentas,
  terceros,
} from "../schema";
import { bloquearOperaciones } from "./bloqueos";
import { exigirSinConciliar } from "./conciliacion";
import { registrarAuditoria, type AuditoriaCtx } from "./auditoria";
import { registrarAuditoriaCreacionAsiento, siguienteCorrelativoAsiento } from "./asientos";
import { obtenerAsientoCompraContabilizado } from "./documentos-compra";
import { periodoDe } from "./periodos";
import { sembrarSeriesPago, siguienteCodigo } from "./series";
import { RUIDO, decimalesDeEmpresa, exigirDecimales, redondearA, sinRuido } from "./moneda-extranjera";
import { cuentasDeControl } from "./cuentas-control";


/** Depósitos y protestos son movimientos de cobranza: solo los bloquea un período "Bloqueado". */
async function validarPeriodo(empresaId: string, fecha: string, exec?: Parameters<typeof periodoDe>[2]) {
  const per = await periodoDe(empresaId, fecha, exec);
  if (!per) throw new Error("No hay un período contable para esa fecha. Genera el ejercicio.");
  if (per.estado === "Bloqueado") {
    throw new Error(`El período ${per.anio}-${String(per.mes).padStart(2, "0")} está bloqueado.`);
  }
}

// ── Lecturas ────────────────────────────────────────────────────────────────

export async function listarCheques(
  empresaId: string,
  filtro: { tipo?: "Recibido" | "Emitido"; estado?: string } = {},
) {
  const condiciones = [eq(cheques.empresaId, empresaId)];
  if (filtro.tipo) condiciones.push(eq(cheques.tipo, filtro.tipo));
  if (filtro.estado) condiciones.push(eq(cheques.estado, filtro.estado as never));
  return db
    .select({
      id: cheques.id,
      tipo: cheques.tipo,
      numero: cheques.numero,
      terceroId: cheques.terceroId,
      tercero: terceros.razonSocial,
      banco: bancos.nombre,
      monto: cheques.monto,
      fechaEmision: cheques.fechaEmision,
      fechaCobro: cheques.fechaCobro,
      estado: cheques.estado,
      pagoId: cheques.pagoId,
      pagoNumero: pagos.numeroInterno,
      depositoId: cheques.depositoId,
      fechaProtesto: cheques.fechaProtesto,
      motivoProtesto: cheques.motivoProtesto,
    })
    .from(cheques)
    .innerJoin(terceros, eq(terceros.id, cheques.terceroId))
    .innerJoin(pagos, eq(pagos.id, cheques.pagoId))
    .leftJoin(bancos, eq(bancos.id, cheques.bancoId))
    .where(and(...condiciones))
    .orderBy(asc(cheques.fechaCobro), desc(cheques.fechaEmision), asc(cheques.numero));
}

export async function listarDepositos(empresaId: string) {
  return db
    .select({
      id: depositos.id,
      numeroInterno: depositos.numeroInterno,
      fecha: depositos.fecha,
      montoTotal: depositos.montoTotal,
      estado: depositos.estado,
      glosa: depositos.glosa,
      banco: bancos.nombre,
      cuentaNumero: cuentasBancarias.numeroCuenta,
      cuentaAlias: cuentasBancarias.alias,
    })
    .from(depositos)
    .innerJoin(cuentasBancarias, eq(cuentasBancarias.id, depositos.cuentaBancariaId))
    .innerJoin(bancos, eq(bancos.id, cuentasBancarias.bancoId))
    .where(eq(depositos.empresaId, empresaId))
    .orderBy(desc(depositos.fecha), desc(depositos.numeroInterno));
}

export async function obtenerDepositoConDetalle(depositoId: string, empresaId: string) {
  const [deposito] = await db
    .select()
    .from(depositos)
    .where(and(eq(depositos.id, depositoId), eq(depositos.empresaId, empresaId)));
  if (!deposito) return null;
  const [cuenta] = await db
    .select({
      id: cuentasBancarias.id,
      banco: bancos.nombre,
      numeroCuenta: cuentasBancarias.numeroCuenta,
      alias: cuentasBancarias.alias,
    })
    .from(cuentasBancarias)
    .innerJoin(bancos, eq(bancos.id, cuentasBancarias.bancoId))
    .where(eq(cuentasBancarias.id, deposito.cuentaBancariaId));
  const items = await db
    .select({
      id: cheques.id,
      numero: cheques.numero,
      tercero: terceros.razonSocial,
      terceroId: cheques.terceroId,
      banco: bancos.nombre,
      monto: depositosCheques.monto,
      fechaCobro: cheques.fechaCobro,
      estado: cheques.estado,
    })
    .from(depositosCheques)
    .innerJoin(cheques, eq(cheques.id, depositosCheques.chequeId))
    .innerJoin(terceros, eq(terceros.id, cheques.terceroId))
    .leftJoin(bancos, eq(bancos.id, cheques.bancoId))
    .where(eq(depositosCheques.depositoId, depositoId));
  const asiento = deposito.asientoId ? await obtenerAsientoCompraContabilizado(deposito.asientoId, empresaId) : null;
  const reversa = deposito.asientoReversaId
    ? await obtenerAsientoCompraContabilizado(deposito.asientoReversaId, empresaId)
    : null;
  return { deposito, cuenta: cuenta ?? null, cheques: items, asiento, reversa };
}

// ── Depósito ────────────────────────────────────────────────────────────────

export async function registrarDeposito(empresaId: string, input: RegistrarDepositoInput, ctx: AuditoriaCtx) {
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    await validarPeriodo(empresaId, input.fechaContabilizacion, tx);
    const [empresa] = await tx
      .select({ monedaFuncionalId: empresas.monedaFuncionalId })
      .from(empresas)
      .where(eq(empresas.id, empresaId));
    const [cb] = await tx
      .select()
      .from(cuentasBancarias)
      .where(and(eq(cuentasBancarias.id, input.cuentaBancariaId), eq(cuentasBancarias.empresaId, empresaId)));
    if (!cb) throw new Error("La cuenta bancaria no pertenece a esta empresa");
    if (!cb.activa) throw new Error("La cuenta bancaria está inactiva");
    if (cb.monedaId !== empresa?.monedaFuncionalId) {
      throw new Error("Los depósitos en cuentas de moneda extranjera aún no están habilitados");
    }

    const ids = [...new Set(input.chequeIds)];
    const selec = await tx
      .select({
        id: cheques.id,
        tipo: cheques.tipo,
        estado: cheques.estado,
        numero: cheques.numero,
        monto: cheques.monto,
        fechaCobro: cheques.fechaCobro,
        cuentaCartera: pagosMedios.cuentaId,
      })
      .from(cheques)
      .innerJoin(pagosMedios, eq(pagosMedios.id, cheques.pagoMedioId))
      .where(and(eq(cheques.empresaId, empresaId), inArray(cheques.id, ids)))
      .for("update", { of: cheques });
    if (selec.length !== ids.length) throw new Error("Algún cheque no existe en esta empresa");
    for (const c of selec) {
      if (c.tipo !== "Recibido") throw new Error(`El cheque N° ${c.numero} es emitido: solo se depositan cheques recibidos`);
      if (c.estado !== "en_cartera") throw new Error(`El cheque N° ${c.numero} no está en cartera (${c.estado})`);
      if (c.fechaCobro && c.fechaCobro > input.fecha) {
        throw new Error(`El cheque N° ${c.numero} es a fecha: se puede depositar desde el ${c.fechaCobro}`);
      }
    }

    const total = sinRuido(selec.reduce((a, c) => a + Number(c.monto), 0));
    await sembrarSeriesPago(tx, empresaId);
    const numeroInterno = await siguienteCodigo(tx, empresaId, "pago", "deposito");
    const [dep] = await tx
      .insert(depositos)
      .values({
        empresaId,
        numeroInterno,
        fecha: input.fecha,
        fechaContabilizacion: input.fechaContabilizacion,
        cuentaBancariaId: cb.id,
        montoTotal: total.toString(),
        glosa: input.glosa || null,
        estado: "contabilizado",
        usuarioId: ctx?.usuarioId ?? null,
      })
      .returning();
    if (!dep) throw new Error("No se pudo registrar el depósito");
    await tx.insert(depositosCheques).values(selec.map((c) => ({ depositoId: dep.id, chequeId: c.id, monto: c.monto })));

    // Asiento: Dr banco / Cr cuenta de cartera de cada cheque (agrupado por cuenta).
    const glosa = `Depósito de cheques ${numeroInterno} (${selec.length})`;
    const correlativo = await siguienteCorrelativoAsiento(tx, empresaId, Number(input.fechaContabilizacion.slice(0, 4)));
    const [asiento] = await tx
      .insert(asientosContables)
      .values({
        empresaId,
        usuarioId: ctx.usuarioId,
        correlativo,
        fecha: input.fechaContabilizacion,
        glosa,
        tipo: "traspaso",
        origen: "depósito de cheques",
        estado: "contabilizado",
        documentoOrigenId: dep.id,
        documentoOrigenTabla: "depositos",
      })
      .returning();
    if (!asiento) throw new Error("No se pudo crear el asiento del depósito");
    const porCuenta = new Map<string, number>();
    for (const c of selec) porCuenta.set(c.cuentaCartera, (porCuenta.get(c.cuentaCartera) ?? 0) + Number(c.monto));
    const linea = (cuentaId: string, debe: number, haber: number, texto: string) => ({
      asientoId: asiento.id,
      cuentaId,
      terceroId: null,
      glosa: texto,
      montoDebeOrigen: debe.toString(),
      montoHaberOrigen: haber.toString(),
      monedaOrigenId: empresa!.monedaFuncionalId,
      tipoCambioAplicado: "1",
      montoDebeFuncional: debe.toString(),
      montoHaberFuncional: haber.toString(),
      documentoReferenciaId: dep.id,
    });
    await tx.insert(asientosLineas).values([
      linea(cb.cuentaContableId, total, 0, glosa),
      ...[...porCuenta.entries()].map(([cuentaId, monto]) => linea(cuentaId, 0, sinRuido(monto), "Cheques en cartera")),
    ]);
    await registrarAuditoriaCreacionAsiento(tx, empresaId, asiento.id, ctx);

    await tx
      .update(cheques)
      .set({ estado: "depositado", depositoId: dep.id, updatedAt: new Date() })
      .where(inArray(cheques.id, ids));
    const [final] = await tx.update(depositos).set({ asientoId: asiento.id }).where(eq(depositos.id, dep.id)).returning();
    if (ctx) {
      await registrarAuditoria(tx, {
        empresaId,
        ctx,
        tabla: "depositos",
        registroId: dep.id,
        etiqueta: `Depósito ${numeroInterno}`,
        accion: "crear",
        despues: {
          ...final,
          asientoCorrelativo: correlativo,
          cuentaBancaria: cb.numeroCuenta,
          cheques: selec.map((c) => ({ numero: c.numero, monto: Number(c.monto) })),
        },
      });
      for (const c of selec) {
        await registrarAuditoria(tx, {
          empresaId,
          ctx,
          tabla: "cheques",
          registroId: c.id,
          etiqueta: `Cheque N° ${c.numero}`,
          accion: "cambio_estado",
          antes: { estado: "en_cartera" },
          despues: { estado: "depositado", deposito: numeroInterno },
        });
      }
    }
    return { deposito: final!, correlativoAsiento: correlativo };
  });
}

export async function anularDeposito(depositoId: string, empresaId: string, motivo: string, ctx: AuditoriaCtx) {
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    const [dep] = await tx
      .select()
      .from(depositos)
      .where(and(eq(depositos.id, depositoId), eq(depositos.empresaId, empresaId)))
      .for("update");
    if (!dep) throw new Error("El depósito no existe en esta empresa");
    if (dep.estado === "anulado") throw new Error("El depósito ya está anulado");
    if (!dep.asientoId) throw new Error("El depósito no tiene asiento que revertir");
    await exigirSinConciliar(tx, dep.asientoId);
    await validarPeriodo(empresaId, dep.fechaContabilizacion, tx);

    const items = await tx.select().from(cheques).where(eq(cheques.depositoId, depositoId));
    const protestado = items.find((c) => c.estado !== "depositado");
    if (protestado) {
      throw new Error(`El cheque N° ${protestado.numero} está ${protestado.estado}: no se puede anular el depósito.`);
    }

    const original = await tx.select().from(asientosLineas).where(eq(asientosLineas.asientoId, dep.asientoId));
    const [cab] = await tx.select().from(asientosContables).where(eq(asientosContables.id, dep.asientoId));
    const correlativo = await siguienteCorrelativoAsiento(tx, empresaId, Number(dep.fechaContabilizacion.slice(0, 4)));
    const [reversa] = await tx
      .insert(asientosContables)
      .values({
        empresaId,
        usuarioId: ctx.usuarioId,
        correlativo,
        fecha: dep.fechaContabilizacion,
        glosa: `Reversa: ${cab?.glosa ?? dep.numeroInterno}`,
        tipo: "ajuste",
        origen: "anulación depósito",
        estado: "contabilizado",
        documentoOrigenId: dep.id,
        documentoOrigenTabla: "depositos",
      })
      .returning();
    if (!reversa) throw new Error("No se pudo crear el asiento de reversa");
    await tx.insert(asientosLineas).values(
      original.map((l) => ({
        asientoId: reversa.id,
        cuentaId: l.cuentaId,
        centroCostoId: l.centroCostoId,
        terceroId: l.terceroId,
        glosa: `Reversa: ${l.glosa ?? ""}`.trim(),
        montoDebeOrigen: l.montoHaberOrigen,
        montoHaberOrigen: l.montoDebeOrigen,
        monedaOrigenId: l.monedaOrigenId,
        tipoCambioAplicado: l.tipoCambioAplicado,
        montoDebeFuncional: l.montoHaberFuncional,
        montoHaberFuncional: l.montoDebeFuncional,
        documentoReferenciaId: dep.id,
      })),
    );
    await registrarAuditoriaCreacionAsiento(tx, empresaId, reversa.id, { ...ctx, motivo });
    // Los cheques vuelven a cartera.
    await tx
      .update(cheques)
      .set({ estado: "en_cartera", depositoId: null, updatedAt: new Date() })
      .where(eq(cheques.depositoId, depositoId));
    const [act] = await tx
      .update(depositos)
      .set({ estado: "anulado", motivoAnulacion: motivo, asientoReversaId: reversa.id, updatedAt: new Date() })
      .where(eq(depositos.id, depositoId))
      .returning();
    if (ctx) {
      await registrarAuditoria(tx, {
        empresaId,
        ctx: { ...ctx, motivo },
        tabla: "depositos",
        registroId: dep.id,
        etiqueta: `Depósito ${dep.numeroInterno}`,
        accion: "cambio_estado",
        antes: { estado: dep.estado },
        despues: { estado: "anulado", reversa: correlativo },
      });
      for (const c of items) {
        await registrarAuditoria(tx, {
          empresaId,
          ctx: { ...ctx, motivo },
          tabla: "cheques",
          registroId: c.id,
          etiqueta: `Cheque N° ${c.numero}`,
          accion: "cambio_estado",
          antes: { estado: "depositado", deposito: dep.numeroInterno },
          despues: { estado: "en_cartera", motivo: `Anulación del depósito ${dep.numeroInterno}` },
        });
      }
    }
    return act!;
  });
}

// ── Protesto: el banco devuelve el cheque y la deuda del cliente se reabre ──

/**
 * Reparte `monto` en proporción a los pesos, con los decimales de la moneda. Redondea el acumulado
 * y no cada parte: así suma exacto y ninguna parte entera supera su peso.
 */
function repartir(monto: number, pesos: number[], decimales: number) {
  const total = sinRuido(pesos.reduce((a, p) => a + p, 0));
  if (Math.abs(monto - total) <= RUIDO) return pesos;
  let acumulado = 0;
  let antes = 0;
  const partes = pesos.map((peso, i) => {
    acumulado = sinRuido(acumulado + peso);
    const hasta = i === pesos.length - 1 ? monto : Math.min(monto, redondearA((monto * acumulado) / total, decimales));
    const parte = Math.min(peso, Math.max(0, sinRuido(hasta - antes)));
    antes = sinRuido(antes + parte);
    return parte;
  });
  // Con saldos antiguos fraccionados el tope puede dejar algo sin repartir: va donde quede espacio.
  return partes.map((parte, i) => {
    const mas = Math.max(0, Math.min(sinRuido(pesos[i]! - parte), sinRuido(monto - antes)));
    antes = sinRuido(antes + mas);
    return sinRuido(parte + mas);
  });
}

export async function protestarCheque(
  chequeId: string,
  empresaId: string,
  input: ProtestarChequeInput,
  ctx: AuditoriaCtx,
) {
  return db.transaction(async (tx) => {
    // Un protesto ya ocurrió: con fecha futura reabriría la factura hoy y su asiento solo existiría después.
    if (input.fecha > hoyEnChile()) throw new Error("La fecha del protesto no puede ser futura");
    await bloquearOperaciones(tx, empresaId);
    await validarPeriodo(empresaId, input.fecha, tx);
    const [cheque] = await tx
      .select()
      .from(cheques)
      .where(and(eq(cheques.id, chequeId), eq(cheques.empresaId, empresaId)))
      .for("update");
    if (!cheque) throw new Error("El cheque no existe en esta empresa");
    if (cheque.tipo !== "Recibido") throw new Error("Solo se protestan cheques recibidos");
    if (cheque.estado !== "depositado" || !cheque.depositoId) {
      throw new Error("Solo se puede protestar un cheque depositado");
    }
    const [dep] = await tx.select().from(depositos).where(eq(depositos.id, cheque.depositoId));
    if (!dep || dep.estado !== "contabilizado") throw new Error("El depósito del cheque no está vigente");
    if (input.fecha < dep.fecha) throw new Error("La fecha del protesto no puede ser anterior al depósito");
    const [cb] = await tx.select().from(cuentasBancarias).where(eq(cuentasBancarias.id, dep.cuentaBancariaId));
    if (!cb) throw new Error("La cuenta bancaria del depósito no existe");

    const [pago] = await tx.select().from(pagos).where(eq(pagos.id, cheque.pagoId));
    if (!pago || pago.estado !== "contabilizado") throw new Error("El pago del cheque no está vigente");
    const [empresa] = await tx
      .select({ monedaFuncionalId: empresas.monedaFuncionalId })
      .from(empresas)
      .where(eq(empresas.id, empresaId));

    // Las cuentas del cliente son las mismas con que se contabilizó el cobro.
    const lineasCliente = await tx
      .select({ cuentaId: asientosLineas.cuentaId, haber: asientosLineas.montoHaberFuncional })
      .from(asientosLineas)
      .where(and(eq(asientosLineas.asientoId, pago.asientoId!), eq(asientosLineas.terceroId, cheque.terceroId)));
    if (!lineasCliente.length) throw new Error("No se encontró la cuenta del cliente en el asiento del cobro");

    const monto = Number(cheque.monto);
    const { funcional: decimales } = await decimalesDeEmpresa(tx, empresaId);
    const gastos = input.gastosProtesto ?? 0;
    exigirDecimales(gastos, decimales, "Gastos de protesto");
    if (gastos > 0) {
      if (!input.cuentaGastoId) throw new Error("Indica la cuenta de gasto para los gastos de protesto");
      const [cg] = await tx
        .select({ activa: planCuentas.activa, imp: planCuentas.nivelImputable, clase: planCuentas.clase, codigo: planCuentas.codigoCuenta })
        .from(planCuentas)
        .where(and(eq(planCuentas.id, input.cuentaGastoId), eq(planCuentas.empresaId, empresaId)));
      if (!cg || !cg.activa || !cg.imp) throw new Error("La cuenta de gasto del protesto no está disponible");
      if (cg.clase !== "Costos y Gastos") throw new Error(`La cuenta ${cg.codigo} debe ser de costos y gastos`);
    }

    // ── Asiento: Dr cliente (+ gasto) / Cr banco ──
    const glosa = `Protesto cheque N° ${cheque.numero} — pago ${pago.numeroInterno}`;
    const correlativo = await siguienteCorrelativoAsiento(tx, empresaId, Number(input.fecha.slice(0, 4)));
    const [asiento] = await tx
      .insert(asientosContables)
      .values({
        empresaId,
        usuarioId: ctx.usuarioId,
        correlativo,
        fecha: input.fecha,
        glosa,
        tipo: "ajuste",
        origen: "protesto de cheque",
        estado: "contabilizado",
        documentoOrigenId: cheque.id,
        documentoOrigenTabla: "cheques",
      })
      .returning();
    if (!asiento) throw new Error("No se pudo crear el asiento del protesto");
    const linea = (cuentaId: string, debe: number, haber: number, terceroId: string | null, texto: string) => ({
      asientoId: asiento.id,
      cuentaId,
      terceroId,
      glosa: texto,
      montoDebeOrigen: debe.toString(),
      montoHaberOrigen: haber.toString(),
      monedaOrigenId: empresa!.monedaFuncionalId,
      tipoCambioAplicado: "1",
      montoDebeFuncional: debe.toString(),
      montoHaberFuncional: haber.toString(),
      documentoReferenciaId: cheque.id,
    });
    // ── Qué se reabre: la parte del pago que representan los cheques protestados hasta aquí,
    // menos lo que ya reabrieron los anteriores. Ningún documento vuelve más de lo que se le aplicó.
    const apl = await tx.select().from(pagosDocumentos).where(eq(pagosDocumentos.pagoId, pago.id));
    const porDocumento = new Map<string, number>();
    for (const a of apl) {
      const id = (a.documentoVentaId ?? a.documentoCompraId)!;
      porDocumento.set(id, sinRuido((porDocumento.get(id) ?? 0) + Number(a.montoAplicado)));
    }
    const vigentes = [...porDocumento].filter(([, v]) => v > RUIDO);
    const resta = sinRuido(vigentes.reduce((a, [, v]) => a + v, 0));
    const aplicado = sinRuido(apl.filter((a) => !a.chequeId).reduce((a, x) => a + Number(x.montoAplicado), 0));
    const protestados = await tx
      .select({ monto: cheques.monto })
      .from(cheques)
      .where(and(eq(cheques.pagoId, pago.id), eq(cheques.estado, "protestado")));
    const acumulado = sinRuido(protestados.reduce((a, c) => a + Number(c.monto), monto));
    const totalPago = Number(pago.montoTotal);
    let objetivo = 0;
    if (totalPago > 0 && resta > 0) {
      const hasta = Math.abs(acumulado - totalPago) <= RUIDO ? aplicado : redondearA((aplicado * acumulado) / totalPago, decimales);
      objetivo = Math.max(0, Math.min(resta, monto, sinRuido(hasta - (aplicado - resta))));
    }
    const reversas = repartir(objetivo, vigentes.map(([, v]) => v), decimales);

    // Cada documento se carga en su cuenta. Lo que era saldo a cuenta, en las cuentas donde todavía
    // sobra: lo abonado por el cobro, menos lo que sigue aplicado y lo ya cargado como sobrante.
    const cuentasDoc = await cuentasDeControl(tx, "venta", [...porDocumento.keys()]);
    const libre = new Map<string, number>();
    const mover = (cuentaId: string, valor: number) => libre.set(cuentaId, sinRuido((libre.get(cuentaId) ?? 0) + valor));
    for (const l of lineasCliente) mover(l.cuentaId, Number(l.haber));
    const anteriores = await tx
      .select({ cuentaId: asientosLineas.cuentaId, debe: asientosLineas.montoDebeFuncional })
      .from(asientosLineas)
      .innerJoin(cheques, eq(cheques.asientoProtestoId, asientosLineas.asientoId))
      .where(and(eq(cheques.pagoId, pago.id), eq(cheques.estado, "protestado"), eq(asientosLineas.terceroId, cheque.terceroId)));
    for (const l of anteriores) mover(l.cuentaId, -Number(l.debe));
    for (const [id, valor] of porDocumento) {
      const cuentaId = cuentasDoc.get(id)?.[0];
      if (cuentaId) mover(cuentaId, -valor);
    }
    const cargos = new Map<string, number>();
    const cargar = (cuentaId: string, valor: number) => cargos.set(cuentaId, sinRuido((cargos.get(cuentaId) ?? 0) + valor));
    vigentes.forEach(([id], i) => {
      if (reversas[i]! > RUIDO) cargar(cuentasDoc.get(id)?.[0] ?? lineasCliente[0]!.cuentaId, reversas[i]!);
    });
    let aCuenta = sinRuido(monto - reversas.reduce((a, r) => a + r, 0));
    const porSobrante = [...libre].sort((a, b) => b[1] - a[1]);
    for (const [cuentaId, cabe] of porSobrante) {
      const parte = Math.min(aCuenta, Math.max(0, cabe));
      if (parte > RUIDO) cargar(cuentaId, parte);
      aCuenta = sinRuido(aCuenta - parte);
    }
    if (aCuenta > RUIDO) cargar(porSobrante[0]![0], aCuenta);

    if (Math.abs([...cargos.values()].reduce((a, x) => a + x, 0) - monto) > RUIDO) {
      throw new Error("No se pudo repartir el protesto entre las cuentas del cliente.");
    }
    await tx.insert(asientosLineas).values([
      ...[...cargos].map(([cuentaId, valor]) => linea(cuentaId, valor, 0, cheque.terceroId, glosa)),
      ...(gastos > 0 ? [linea(input.cuentaGastoId!, gastos, 0, null, `Gastos de protesto cheque N° ${cheque.numero}`)] : []),
      linea(cb.cuentaContableId, 0, sinRuido(monto + gastos), null, glosa),
    ]);
    await registrarAuditoriaCreacionAsiento(tx, empresaId, asiento.id, { ...ctx, motivo: input.motivo });

    // ── Reabre la deuda ──
    const filas = vigentes
      .map(([id], i) => ({ id, r: reversas[i]! }))
      .filter((x) => x.r > RUIDO)
      .map((x) => ({
        pagoId: pago.id,
        documentoCompraId: null,
        documentoVentaId: x.id,
        montoAplicado: (-x.r).toString(),
        chequeId: cheque.id,
      }));
    if (filas.length) await tx.insert(pagosDocumentos).values(filas);
    const reabiertos = filas.map((f) => ({ documentoId: f.documentoVentaId, monto: -Number(f.montoAplicado) }));

    const [act] = await tx
      .update(cheques)
      .set({
        estado: "protestado",
        fechaProtesto: input.fecha,
        motivoProtesto: input.motivo,
        asientoProtestoId: asiento.id,
        updatedAt: new Date(),
      })
      .where(eq(cheques.id, chequeId))
      .returning();
    if (ctx) {
      await registrarAuditoria(tx, {
        empresaId,
        ctx: { ...ctx, motivo: input.motivo },
        tabla: "cheques",
        registroId: cheque.id,
        etiqueta: `Cheque N° ${cheque.numero}`,
        accion: "cambio_estado",
        antes: { estado: cheque.estado },
        despues: { estado: "protestado", asientoCorrelativo: correlativo, gastosProtesto: gastos, deudaReabierta: reabiertos },
      });
    }
    return act!;
  });
}
