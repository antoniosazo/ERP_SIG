/** Conciliación bancaria con una base real (necesita el Postgres local); sin él se omite. */
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import type { RegistrarPagoInput } from "@erp/shared";
import { config } from "dotenv";
import { and, eq, isNull } from "drizzle-orm";
import pg from "pg";
import type { DatosConciliacion } from "./conciliacion";

config({ path: path.resolve(import.meta.dirname, "../../../../.env"), quiet: true });
process.env.FIRMAS_PROVEEDOR = "servidor";
const disponible = !!process.env.PLATAFORMA_DATABASE_URL && !!process.env.FIRMAS_DATABASE_URL;

describe("conciliación bancaria", { skip: !disponible && "sin Postgres local configurado" }, () => {
  const sufijo = Date.now().toString().slice(-7);
  const ctx = { usuarioId: "00000000-0000-4000-8000-000000000001", usuarioNombre: "Prueba" } as never;
  let m: typeof import("../index");
  let firma: string;
  let empresa: string;
  let banco: string; // cuenta bancaria conciliable
  let otro: string; // otra cuenta bancaria, con su propia cuenta contable
  let usd: string;
  let cliente: string;
  const cta = {} as Record<"banco" | "banco2" | "cartera" | "gasto" | "ingreso" | "clientes", string>;
  const metodo = {} as Record<"banco" | "banco2" | "cheque", string>;

  before(async () => {
    m = await import("../index");
    await m.migrarPlataforma();
    firma = (await m.crearFirmaContable({ rut: `8${sufijo}-1`, razonSocial: "Conciliación", planContratado: "Basico", estado: "Activa" })).id;
    await m.conFirma(firma, async () => {
      const [clp] = await m.db.select().from(m.monedas).where(and(isNull(m.monedas.empresaId), eq(m.monedas.codigo, "CLP")));
      await m.db.insert(m.usuarios).values({ id: (ctx as { usuarioId: string }).usuarioId, nombre: "Prueba", email: "prueba@example.com" });
      const [plantilla] = await m.db.select().from(m.planCuentasPlantillas).limit(1);
      empresa = (await m.crearEmpresaConInicializacion({ rut: "76000000-0", razonSocial: "Conciliadora", giro: "x", regimenTributario: "General", monedaFuncionalId: clp!.id, permiteMultimoneda: true, aplicaIfrs: false, planCuentasPlantillaId: plantilla!.id, fechaPrimerPeriodoContable: "2026-01-01", estado: "Activa" } as never)).id;
      await m.generarEjercicio(empresa, 2026);
      await m.db.update(m.periodosContables).set({ estado: "Desbloqueado" }).where(eq(m.periodosContables.empresaId, empresa));
      const monedas = await m.db.select().from(m.monedas).where(eq(m.monedas.empresaId, empresa));
      const pesos = monedas.find((x) => x.codigo === "CLP")!.id;

      const plan = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresa));
      const base = plan.find((c) => c.codigoCuenta === "2.1.1")!;
      const nueva = async (codigoCuenta: string, cambios: Record<string, unknown>) => {
        const { id: _id, createdAt: _c, updatedAt: _u, ...resto } = base;
        const [c] = await m.db.insert(m.planCuentas).values({ ...resto, clase: "Activo", tipoCuenta: "Otra", ...cambios, codigoCuenta, nombreCuenta: codigoCuenta } as never).returning();
        return c!.id;
      };
      cta.banco = await nueva("C.1", { tipoCuenta: "Banco" });
      cta.banco2 = await nueva("C.2", { tipoCuenta: "Banco" });
      cta.cartera = await nueva("C.3", {});
      cta.gasto = await nueva("C.4", { clase: "Costos y Gastos" });
      cta.ingreso = await nueva("C.5", { clase: "Ingresos" });
      cta.clientes = await nueva("C.6", { tipoCuenta: "Cliente" });

      cliente = (await m.crearTercero(empresa, { rut: "76111111-6", razonSocial: "Cliente SA", tipoTercero: "Cliente" })).id;
      await m.db.update(m.terceros).set({ cuentaContableAsociadaId: cta.clientes }).where(eq(m.terceros.id, cliente));

      const [b] = await m.db.select().from(m.bancos).limit(1);
      const cuenta = async (numeroCuenta: string, cuentaContableId: string, extra: Record<string, unknown> = {}) =>
        (await m.db.insert(m.cuentasBancarias).values({ empresaId: empresa, bancoId: b!.id, numeroCuenta, monedaId: pesos, cuentaContableId, ...extra }).returning())[0]!.id;
      banco = await cuenta("1", cta.banco, { saldoInicialConciliado: "1000", fechaSaldoInicial: "2026-03-31" });
      otro = await cuenta("2", cta.banco2);
      usd = await cuenta("3", cta.cartera, { monedaId: monedas.find((x) => x.codigo === "USD")!.id });

      const nuevoMetodo = async (valores: Record<string, unknown>) =>
        (await m.db.insert(m.metodosPago).values({ empresaId: empresa, sentido: "Ambos", ...valores } as never).returning())[0]!.id;
      metodo.banco = await nuevoMetodo({ nombre: "Transferencia", tipo: "Transferencia", cuentaBancariaId: banco });
      metodo.banco2 = await nuevoMetodo({ nombre: "Transferencia 2", tipo: "Transferencia", cuentaBancariaId: otro });
      metodo.cheque = await nuevoMetodo({ nombre: "Cheque", tipo: "Cheque", cuentaContableId: cta.cartera });
    });
  });

  after(async () => {
    if (!m) return;
    const { firmasContables } = m.plataforma;
    const [fila] = await m.dbPlataforma.select().from(firmasContables).where(eq(firmasContables.id, firma));
    await m.dbPlataforma.delete(firmasContables).where(eq(firmasContables.id, firma));
    await m.cerrarConexiones();
    const base = (fila as { baseDatos?: string } | undefined)?.baseDatos;
    if (!base) return;
    const servidor = new pg.Client({ connectionString: process.env.FIRMAS_DATABASE_URL });
    await servidor.connect();
    await servidor.query(`drop database if exists "${base}" with (force)`);
    await servidor.end();
  });

  const pago = (tipo: "Recibido" | "Efectuado", monto: number, fecha: string, cambios: Partial<RegistrarPagoInput> = {}) =>
    m.registrarPago(empresa, {
      tipo,
      fechaPago: fecha,
      fechaContabilizacion: fecha,
      medios: [{ metodoPagoId: metodo.banco, monto }],
      aplicaciones: [],
      cuentas: [{ cuentaId: tipo === "Recibido" ? cta.ingreso : cta.gasto, monto }],
      ...cambios,
    }, ctx).then((r) => r.pago);
  const enBanco = async (monto: number, fecha: string, extra: { nroDocumento?: string; cuenta?: string } = {}) => {
    const { cartola } = await m.agregarMovimientoManual(empresa, extra.cuenta ?? banco, { fecha, monto, descripcion: `Mov ${monto} ${fecha}`, nroDocumento: extra.nroDocumento }, ctx);
    const [mov] = await m.db.select().from(m.cartolasMovimientos).where(eq(m.cartolasMovimientos.cartolaId, cartola.id));
    return mov!.id;
  };
  const ver = (hasta: string) => m.datosConciliacion(empresa, banco, hasta);
  /** El saldo del banco sale del de libros más las partidas pendientes, haya o no calces. */
  function cuadra(d: DatosConciliacion) {
    const r = d.resumen;
    assert.equal(r.saldoBanco, r.saldoLibros - r.diferenciaApertura - r.pendienteLibros + r.pendienteCartola);
    return r;
  }
  const lineaDe = (d: DatosConciliacion, monto: number) => {
    const l = d.lineas.find((x) => x.monto === monto && !x.conciliacionId);
    assert.ok(l, `no hay línea pendiente de ${monto}`);
    return l.id;
  };
  const conciliar = (movimientoIds: string[], lineaIds: string[], cuentaBancariaId = banco) =>
    m.conciliar(empresa, cuentaBancariaId, [{ movimientoIds, lineaIds }], ctx);

  test("informe, sugerencias, calce y deshacer", async () => {
    await m.conFirma(firma, async () => {
      await pago("Recibido", 900, "2026-03-01"); // anterior al saldo inicial: forma la apertura
      await pago("Recibido", 500, "2026-04-02");
      await pago("Efectuado", 200, "2026-04-03");
      await pago("Efectuado", 70, "2026-04-30");
      const abono = await enBanco(500, "2026-04-02");
      const cargo = await enBanco(-200, "2026-04-04");
      const comision = await enBanco(-15, "2026-04-05");

      let d = await ver("2026-04-30");
      assert.deepEqual(d.lineas.map((l) => l.monto).sort((a, b) => a - b), [-200, -70, 500]);
      assert.equal(d.movimientos.length, 3);
      let r = cuadra(d);
      assert.deepEqual(
        [r.saldoBanco, r.saldoLibros, r.diferenciaApertura, r.pendienteLibros, r.pendienteCartola],
        [1285, 1130, -100, 230, 285],
      );
      assert.equal(d.sugerencias.length, 2);
      assert.deepEqual(d.sugerencias.flatMap((s) => s.movimientoIds).sort(), [abono, cargo].sort());

      await m.conciliar(empresa, banco, d.sugerencias, ctx);
      d = await ver("2026-04-30");
      assert.deepEqual(d.movimientos.map((x) => x.id), [comision]);
      assert.deepEqual(d.lineas.map((l) => l.monto), [-70]);
      assert.equal(d.conciliados.length, 2);
      r = cuadra(d);
      assert.deepEqual([r.pendienteLibros, r.pendienteCartola], [-70, -15]);

      await m.deshacerConciliacion(empresa, d.conciliados[0]!.id, ctx);
      d = await ver("2026-04-30");
      assert.equal(d.conciliados.length, 1);
      cuadra(d);
      await m.conciliar(empresa, banco, d.sugerencias, ctx);
    });
  });

  test("registrar desde la cartola concilia en la misma operación, o no deja nada", async () => {
    await m.conFirma(firma, async () => {
      const [mov] = (await ver("2026-04-30")).movimientos;
      const antes = (await m.db.select().from(m.pagos)).length;
      await assert.rejects(pago("Efectuado", 14, "2026-04-05", { movimientoCartolaId: mov!.id }), /no suma/);
      await assert.rejects(pago("Efectuado", 15, "2026-04-05", { movimientoCartolaId: mov!.id, medios: [{ metodoPagoId: metodo.banco2, monto: 15 }] }), /cuenta contable del banco/);
      assert.equal((await m.db.select().from(m.pagos)).length, antes);

      await pago("Efectuado", 15, "2026-04-05", { movimientoCartolaId: mov!.id });
      const d = await ver("2026-04-30");
      assert.equal(d.movimientos.length, 0);
      cuadra(d);
    });
  });

  test("registrar desde la cartola rechaza otra empresa y un movimiento ya conciliado", async () => {
    await m.conFirma(firma, async () => {
      const mov = await enBanco(-33, "2026-05-06");
      assert.equal(await m.obtenerMovimientoPorRegistrar("00000000-0000-4000-8000-000000000099", mov), null);
      assert.equal((await m.obtenerMovimientoPorRegistrar(empresa, mov))?.monto, -33);
      await pago("Efectuado", 33, "2026-05-06", { movimientoCartolaId: mov });
      assert.equal(await m.obtenerMovimientoPorRegistrar(empresa, mov), null);

      const antes = (await m.db.select().from(m.pagos)).length;
      await assert.rejects(pago("Efectuado", 33, "2026-05-06", { movimientoCartolaId: mov }), /ya está conciliada/);
      await assert.rejects(pago("Efectuado", 33, "2026-05-06", { movimientoCartolaId: "00000000-0000-4000-8000-000000000099" }), /no existe en esta empresa/);
      assert.equal((await m.db.select().from(m.pagos)).length, antes);
    });
  });

  test("lo conciliado no se puede anular; un pago anulado se calza consigo mismo", async () => {
    await m.conFirma(firma, async () => {
      const p = await pago("Efectuado", 33, "2026-05-02");
      const mov = await enBanco(-33, "2026-05-02");
      await conciliar([mov], [lineaDe(await ver("2026-05-31"), -33)]);
      await assert.rejects(m.anularPago(p.id, empresa, "Error", ctx), /conciliad/);

      const grupo = (await ver("2026-05-31")).conciliados.find((c) => c.movimientos.some((x) => x.id === mov))!;
      await m.deshacerConciliacion(empresa, grupo.id, ctx);
      await m.anularPago(p.id, empresa, "Error", ctx);
      let d = await ver("2026-05-31");
      const anulacion = d.sugerencias.find((s) => s.motivo === "anulación")!;
      assert.equal(anulacion.movimientoIds.length, 0);
      assert.equal(anulacion.lineaIds.length, 2);
      assert.ok(!d.sugerencias.some((s) => s.movimientoIds.includes(mov)), "un pago anulado no se propone contra el banco");
      await m.conciliar(empresa, banco, [anulacion], ctx);
      d = await ver("2026-05-31");
      cuadra(d);
      // El movimiento del banco queda pendiente: nada en libros lo respalda.
      assert.ok(d.movimientos.some((x) => x.id === mov));
    });
  });

  test("tampoco se revierte un asiento manual ni un depósito conciliado", async () => {
    await m.conFirma(firma, async () => {
      const asiento = await m.guardarAsientoManual(empresa, {
        fecha: "2026-06-01", glosa: "Interés", tipo: "traspaso", libro: "Ambos", contabilizar: true,
        lineas: [{ cuentaId: cta.banco, debe: 8, haber: 0 }, { cuentaId: cta.ingreso, debe: 0, haber: 8 }],
      }, null, ctx);
      await conciliar([await enBanco(8, "2026-06-01")], [lineaDe(await ver("2026-06-30"), 8)]);
      await assert.rejects(m.anularAsientoManual(empresa, asiento.id, { fecha: "2026-06-02", motivo: "x" }, ctx), /conciliad/);

      const cobro = await pago("Recibido", 120, "2026-06-03", {
        cuentas: undefined, terceroId: cliente,
        medios: [{ metodoPagoId: metodo.cheque, monto: 120, chequeNumero: "77" }],
      });
      const [cheque] = await m.db.select().from(m.cheques).where(eq(m.cheques.pagoId, cobro.id));
      const deposito = await m.registrarDeposito(empresa, { cuentaBancariaId: banco, fecha: "2026-06-04", fechaContabilizacion: "2026-06-04", chequeIds: [cheque!.id] }, ctx);
      const depositoId = (deposito as { id?: string; deposito?: { id: string } }).id ?? (deposito as { deposito: { id: string } }).deposito.id;
      await conciliar([await enBanco(120, "2026-06-05")], [lineaDe(await ver("2026-06-30"), 120)]);
      await assert.rejects(m.anularDeposito(depositoId, empresa, "x", ctx), /conciliad/);
      // Sin el calce se anula, también con una sola conexión (FIRMAS_DB_POOL_MAX=1).
      const grupo = (await ver("2026-06-30")).conciliados.find((g) => g.lineas.some((l) => l.monto === 120))!;
      await m.deshacerConciliacion(empresa, grupo.id, ctx);
      await m.anularDeposito(depositoId, empresa, "x", ctx);
    });
  });

  test("varios pagos contra un movimiento, y la fecha de corte", async () => {
    await m.conFirma(firma, async () => {
      await pago("Efectuado", 30, "2026-07-30");
      await pago("Efectuado", 40, "2026-07-31");
      const mov = await enBanco(-70, "2026-08-02");
      const d = await ver("2026-08-31");
      await conciliar([mov], [lineaDe(d, -30), lineaDe(d, -40)]);

      // Al 31 de julio los pagos aún no habían pasado por el banco.
      const julio = await ver("2026-07-31");
      assert.deepEqual(julio.lineas.filter((l) => l.fecha >= "2026-07-01").map((l) => [l.monto, !!l.conciliacionId]), [[-30, true], [-40, true]]);
      cuadra(julio);
      const agosto = await ver("2026-08-31");
      assert.equal(agosto.lineas.filter((l) => l.fecha >= "2026-07-01").length, 0);
      cuadra(agosto);
    });
  });

  test("calces que se rechazan y cuentas que no se pueden conciliar", async () => {
    await m.conFirma(firma, async () => {
      await pago("Efectuado", 25, "2026-09-01");
      const mov = await enBanco(-26, "2026-09-01");
      const ajeno = await enBanco(-25, "2026-09-01", { cuenta: otro });
      const d = await ver("2026-09-30");
      const linea = lineaDe(d, -25);
      await assert.rejects(conciliar([mov], [linea]), /no suma/);
      await assert.rejects(conciliar([mov], []), /no suma/);
      await assert.rejects(conciliar([], [linea]), /no suma/);
      await assert.rejects(conciliar([ajeno], [linea]), /no está disponible/);
      await assert.rejects(conciliar([d.conciliados[0]!.movimientos[0]!.id], [linea]), /no está disponible|ya está/);

      await assert.rejects(m.datosConciliacion(empresa, usd, "2026-09-30"), /pesos|moneda funcional/);
      const compartida = (await m.db.select().from(m.cuentasBancarias).where(eq(m.cuentasBancarias.id, otro)))[0]!;
      await m.db.update(m.cuentasBancarias).set({ cuentaContableId: cta.banco }).where(eq(m.cuentasBancarias.id, otro));
      await assert.rejects(ver("2026-09-30"), /misma cuenta contable/);
      await m.db.update(m.cuentasBancarias).set({ cuentaContableId: compartida.cuentaContableId }).where(eq(m.cuentasBancarias.id, otro));

      const [cb] = await m.db.select().from(m.cuentasBancarias).where(eq(m.cuentasBancarias.id, banco));
      await assert.rejects(m.actualizarCuentaBancariaEmpresa(banco, empresa, {
        bancoId: cb!.bancoId, tipoCuenta: cb!.tipoCuenta, numeroCuenta: cb!.numeroCuenta, monedaId: cb!.monedaId,
        cuentaContableId: cb!.cuentaContableId, activa: true, saldoInicialConciliado: 1000, fechaSaldoInicial: "2026-05-01",
      }, ctx), /conciliaciones/);
    });
  });

  test("corte anterior al saldo inicial, anulaciones falsas, destino bancario y cuentas compartidas", async () => {
    await m.conFirma(firma, async () => {
      await assert.rejects(ver("2026-03-30"), /anterior al saldo inicial/);

      // Entrada y salida dentro de un mismo asiento: no es una anulación.
      await m.guardarAsientoManual(empresa, {
        fecha: "2026-10-01", glosa: "Ida y vuelta", tipo: "traspaso", libro: "Ambos", contabilizar: true,
        lineas: [{ cuentaId: cta.banco, debe: 500.5, haber: 0 }, { cuentaId: cta.banco, debe: 0, haber: 500.5 }],
      }, null, ctx);
      const d = await ver("2026-10-31");
      const propias = d.lineas.filter((l) => Math.abs(l.monto) === 500.5).map((l) => l.id);
      assert.equal(propias.length, 2);
      assert.ok(!d.sugerencias.some((s) => s.lineaIds.some((id) => propias.includes(id))));

      const mov = await enBanco(-61, "2026-10-02");
      await assert.rejects(
        pago("Recibido", 61, "2026-10-02", { movimientoCartolaId: mov, medios: [{ metodoPagoId: metodo.banco2, monto: 61 }], cuentas: [{ cuentaId: cta.banco, monto: 61 }] }),
        /medio de pago/,
      );

      const [b] = await m.db.select().from(m.bancos).limit(1);
      const [clp] = await m.db.select().from(m.cuentasBancarias).where(eq(m.cuentasBancarias.id, banco));
      const datos = { bancoId: b!.id, tipoCuenta: "Corriente" as const, numeroCuenta: "99", monedaId: clp!.monedaId, cuentaContableId: cta.banco, activa: true, saldoInicialConciliado: 0 };
      await assert.rejects(m.crearCuentaBancariaEmpresa(empresa, datos), /elige otra cuenta contable/);
      await assert.rejects(m.actualizarCuentaBancariaEmpresa(otro, empresa, { ...datos, numeroCuenta: "2" }), /elige otra cuenta contable/);
    });
  });

  test("un pago directo en pesos no admite decimales, y revertir un asiento de ida y vuelta se puede calzar", async () => {
    await m.conFirma(firma, async () => {
      await assert.rejects(pago("Efectuado", 100, "2026-11-02", { medios: [{ metodoPagoId: metodo.banco, monto: 99.996 }] }), /admite 0 decimales/);
      const p = await pago("Efectuado", 100, "2026-11-02");
      const lineas = await m.db.select().from(m.asientosLineas).where(eq(m.asientosLineas.asientoId, p.asientoId!));
      assert.deepEqual(lineas.map((l) => Number(l.montoDebeFuncional) - Number(l.montoHaberFuncional)).sort((a, b) => a - b), [-100, 100]);

      const asiento = await m.guardarAsientoManual(empresa, {
        fecha: "2026-11-03", glosa: "Ida y vuelta anulada", tipo: "traspaso", libro: "Ambos", contabilizar: true,
        lineas: [{ cuentaId: cta.banco, debe: 700.5, haber: 0 }, { cuentaId: cta.banco, debe: 0, haber: 700.5 }],
      }, null, ctx);
      await m.anularAsientoManual(empresa, asiento.id, { fecha: "2026-11-04", motivo: "x" }, ctx);
      const d = await ver("2026-11-30");
      assert.equal(d.sugerencias.find((s) => s.motivo === "anulación" && s.lineaIds.length === 4)?.movimientoIds.length, 0);
    });
  });

  test("registrar desde la cartola un cobro a un cliente", async () => {
    await m.conFirma(firma, async () => {
      const mov = await enBanco(4321, "2026-11-10");
      const p = await pago("Recibido", 4321, "2026-11-10", { cuentas: undefined, terceroId: cliente, movimientoCartolaId: mov });
      assert.equal(p.terceroId, cliente);
      const d = await ver("2026-11-30");
      const grupo = d.conciliados.find((g) => g.movimientos.some((x) => x.id === mov));
      assert.deepEqual(grupo?.lineas.map((l) => l.monto), [4321]);
      cuadra(d);
    });
  });
});
