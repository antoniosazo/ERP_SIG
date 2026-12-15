/** Aplicar después lo que un cobro dejó a cuenta, con una base real (necesita el Postgres local); sin él se omite. */
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { guardarDocumentoVentaSchema, type RegistrarPagoInput } from "@erp/shared";
import { config } from "dotenv";
import { and, eq, isNull, sql } from "drizzle-orm";
import pg from "pg";

config({ path: path.resolve(import.meta.dirname, "../../../../.env"), quiet: true });
process.env.FIRMAS_PROVEEDOR = "servidor";
const disponible = !!process.env.PLATAFORMA_DATABASE_URL && !!process.env.FIRMAS_DATABASE_URL;

describe("aplicar saldo a cuenta", { skip: !disponible && "sin Postgres local configurado" }, () => {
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
    firma = (await m.crearFirmaContable({ rut: `6${sufijo}-1`, razonSocial: "Aplicaciones", planContratado: "Basico", estado: "Activa" })).id;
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

  const cobrar = (monto: number, cambios: Partial<RegistrarPagoInput> = {}) =>
    m.registrarPago(empresa, {
      tipo: "Recibido", terceroId: cliente, fechaPago: "2026-04-02", fechaContabilizacion: "2026-04-02",
      medios: [{ metodoPagoId: metodo.banco, monto }], aplicaciones: [], ...cambios,
    }, ctx).then((r) => r.pago);
  let folio = 0;
  const facturar = async (monto: number) => {
    const [tipo] = await m.db.select().from(m.tiposDocumento).where(eq(m.tiposDocumento.codigoSii, "34"));
    const [clp] = await m.db.select().from(m.monedas).where(and(eq(m.monedas.empresaId, empresa), eq(m.monedas.codigo, "CLP")));
    const { docId } = await m.crearYGuardarDocumentoVenta(empresa, "Factura", guardarDocumentoVentaSchema.parse({
      terceroId: cliente, tipoDocumentoId: tipo!.id, folio: String(++folio), fechaEmision: "2026-04-10", fechaVencimiento: "2026-04-10", fechaContabilizacion: "2026-04-10",
      monedaId: clp!.id, tipoCambio: 1, lineas: [{ glosa: "Servicio", cuentaIngresoId: cta.ingreso, cantidad: 1, precioUnitario: monto, esExento: true }],
    }), ctx, true);
    return docId;
  };
  const saldoDe = async (id: string) => (await m.listarDocumentosAbiertos(empresa, "Recibido", cliente)).find((d) => d.id === id)?.saldo ?? 0;
  const lineasContables = async () => Number((await m.db.execute(sql`select count(*) as n from asientos_lineas`)).rows[0]!.n);
  const aplicar = (pagoId: string, documentoId: string, monto: number) => m.aplicarSaldoPago(empresa, pagoId, [{ documentoId, monto }], ctx);

  test("el anticipo del cliente salda la factura sin generar asientos, y se puede quitar", async () => {
    await m.conFirma(firma, async () => {
      const anticipo = await cobrar(1000);
      const factura = await facturar(700);
      assert.equal((await m.cuentaCorrienteTercero(empresa, cliente, "2026-12-31"))!.anticiposPorCobrar, -1000);
      const lineas = await lineasContables();

      await aplicar(anticipo.id, factura, 700);
      assert.equal(await saldoDe(factura), 0);
      let d = (await m.obtenerPagoConDetalle(anticipo.id, empresa))!;
      assert.equal(d.anticipo, 300);
      assert.equal(await lineasContables(), lineas);
      assert.equal((await m.cuentaCorrienteTercero(empresa, cliente, "2026-12-31"))!.anticiposPorCobrar, -300);
      // La factura pagada con el anticipo no se anula sin quitar antes la aplicación.
      await assert.rejects(m.anularDocumentoVenta(factura, empresa, "x", "2026-04-11", ctx), /pago/i);

      await m.quitarAplicacionPago(empresa, anticipo.id, factura, ctx);
      assert.equal(await saldoDe(factura), 700);
      d = (await m.obtenerPagoConDetalle(anticipo.id, empresa))!;
      assert.equal(d.anticipo, 1000);
      assert.equal(d.aplicaciones.length, 0);

      // Anular el cobro reabre lo que se le haya aplicado después.
      await aplicar(anticipo.id, factura, 700);
      await m.anularPago(anticipo.id, empresa, "Error", ctx);
      assert.equal(await saldoDe(factura), 700);
    });
  });

  test("lo que no se puede aplicar", async () => {
    await m.conFirma(firma, async () => {
      const anticipo = await cobrar(500);
      const factura = await facturar(800);
      await assert.rejects(aplicar(anticipo.id, factura, 600), /supera lo disponible/);
      await assert.rejects(aplicar(anticipo.id, factura, 0), /cuánto aplicar/);
      await aplicar(anticipo.id, factura, 500);
      await assert.rejects(aplicar(anticipo.id, factura, 1), /supera lo disponible/);
      const grande = await cobrar(900);
      await assert.rejects(aplicar(grande.id, factura, 400), /supera su saldo/);

      const otro = (await m.crearTercero(empresa, { rut: "77222222-3", razonSocial: "Otro SA", tipoTercero: "Cliente" })).id;
      await m.db.update(m.terceros).set({ cuentaContableAsociadaId: cta.clientes }).where(eq(m.terceros.id, otro));
      const ajeno = await cobrar(500, { terceroId: otro });
      await assert.rejects(aplicar(ajeno.id, factura, 100), /de otro tercero/);
      await assert.rejects(m.quitarAplicacionPago(empresa, ajeno.id, factura, ctx), /no tiene nada aplicado/);
      await m.anularPago(ajeno.id, empresa, "x", ctx);
      await assert.rejects(aplicar(ajeno.id, factura, 100), /anulado/);
      await assert.rejects(m.aplicarSaldoPago("00000000-0000-4000-8000-000000000099", anticipo.id, [{ documentoId: factura, monto: 1 }], ctx), /no existe en esta empresa/);
      const directo = await cobrar(10, { terceroId: undefined, cuentas: [{ cuentaId: cta.ingreso, monto: 10 }] });
      await assert.rejects(aplicar(directo.id, factura, 10), /directo a cuentas/);
    });
  });

  test("un cheque protestado reabre también lo aplicado después, y ya no se cambia", async () => {
    await m.conFirma(firma, async () => {
      const anticipo = await cobrar(400, { medios: [{ metodoPagoId: metodo.cheque, monto: 400, chequeNumero: "1" }] });
      const factura = await facturar(400);
      await aplicar(anticipo.id, factura, 400);
      const [cheque] = await m.db.select().from(m.cheques).where(eq(m.cheques.pagoId, anticipo.id));
      await m.registrarDeposito(empresa, { cuentaBancariaId: banco, fecha: "2026-04-12", fechaContabilizacion: "2026-04-12", chequeIds: [cheque!.id] }, ctx);
      await m.protestarCheque(cheque!.id, empresa, { fecha: "2026-04-13", motivo: "Sin fondos", gastosProtesto: 0 }, ctx);
      assert.equal(await saldoDe(factura), 400);
      await assert.rejects(m.quitarAplicacionPago(empresa, anticipo.id, factura, ctx), /protestado/);
      await assert.rejects(aplicar(anticipo.id, factura, 1), /protestado/);
    });
  });

  test("protestar un cheque por parte del cobro reabre lo mismo que carga al cliente", async () => {
    await m.conFirma(firma, async () => {
      const probar = async (cheques: number[], transferencia: number) => {
        const facturas: string[] = [];
        for (let i = 0; i < 4; i++) facturas.push(await facturar(1));
        const pago = await cobrar(4, {
          medios: [
            ...cheques.map((monto, i) => ({ metodoPagoId: metodo.cheque, monto, chequeNumero: `p${facturas[0]}-${i}` })),
            ...(transferencia ? [{ metodoPagoId: metodo.banco, monto: transferencia }] : []),
          ],
          aplicaciones: facturas.map((documentoId) => ({ documentoId, monto: 1 })),
        });
        const filas = await m.db.select().from(m.cheques).where(eq(m.cheques.pagoId, pago.id));
        await m.registrarDeposito(empresa, { cuentaBancariaId: banco, fecha: "2026-04-12", fechaContabilizacion: "2026-04-12", chequeIds: filas.map((c) => c.id) }, ctx);
        for (const c of filas) await m.protestarCheque(c.id, empresa, { fecha: "2026-04-13", motivo: "Sin fondos", gastosProtesto: 0 }, ctx);
        const cargos = await m.db.execute(sql`select coalesce(sum(l.monto_debe_funcional), 0) as total from asientos_lineas l
          join cheques c on c.asiento_protesto_id = l.asiento_id where c.pago_id = ${pago.id} and l.cuenta_id = ${cta.clientes}`);
        const saldos: number[] = [];
        for (const f of facturas) saldos.push(await saldoDe(f));
        return { cargado: Number(cargos.rows[0]!.total), saldos };
      };
      const parte = await probar([2], 2);
      assert.equal(parte.cargado, 2);
      assert.equal(parte.saldos.reduce((a, x) => a + x, 0), 2);
      assert.ok(parte.saldos.every((x) => x >= 0 && x <= 1));
      const todo = await probar([1, 3], 0);
      assert.equal(todo.cargado, 4);
      assert.deepEqual(todo.saldos, [1, 1, 1, 1]);
    });
  });

  /** Deposita y protesta todos los cheques del cobro; devuelve lo cargado a cada cuenta del cliente. */
  const protestarTodo = async (pagoId: string) => {
    const filas = await m.db.select().from(m.cheques).where(eq(m.cheques.pagoId, pagoId));
    await m.registrarDeposito(empresa, { cuentaBancariaId: banco, fecha: "2026-04-12", fechaContabilizacion: "2026-04-12", chequeIds: filas.map((c) => c.id) }, ctx);
    for (const c of filas) await m.protestarCheque(c.id, empresa, { fecha: "2026-04-13", motivo: "Sin fondos", gastosProtesto: 0 }, ctx);
    const cargos = await m.db.execute(sql`select l.cuenta_id as cuenta, sum(l.monto_debe_funcional) as total from asientos_lineas l
      join cheques c on c.asiento_protesto_id = l.asiento_id and l.tercero_id = c.tercero_id where c.pago_id = ${pagoId} group by l.cuenta_id`);
    return new Map(cargos.rows.map((r) => [r.cuenta as string, Number(r.total)]));
  };

  test("protestar un cobro completo reabre también las fracciones antiguas", async () => {
    await m.conFirma(firma, async () => {
      const facturas: string[] = [];
      for (let i = 0; i < 4; i++) {
        const id = await facturar(1);
        // Como quedaban antes: un saldo con fracciones de peso.
        await m.db.update(m.documentosVenta).set({ montoTotal: "0.5" }).where(eq(m.documentosVenta.id, id));
        facturas.push(id);
      }
      const pago = await cobrar(2, {
        medios: ["f1", "f2"].map((chequeNumero) => ({ metodoPagoId: metodo.cheque, monto: 1, chequeNumero })),
        aplicaciones: facturas.map((documentoId) => ({ documentoId, monto: 0.5 })),
      });
      const cargos = await protestarTodo(pago.id);
      assert.equal(cargos.get(cta.clientes), 2);
      for (const f of facturas) assert.equal(await saldoDe(f), 0.5);
    });
  });

  test("tras un protesto, el anticipo que se muestra es el que de verdad sigue a favor del cliente", async () => {
    await m.conFirma(firma, async () => {
      const anticipos = async (pagoId: string) => [
        (await m.obtenerPagoConDetalle(pagoId, empresa))!.anticipo,
        (await m.listarPagos(empresa, "Recibido")).find((p) => p.id === pagoId)!.anticipo,
      ];
      const cobro = async (chequeMonto: number, transferencia: number) => {
        const facturas: string[] = [];
        for (let i = 0; i < 4; i++) facturas.push(await facturar(1));
        return cobrar(chequeMonto + transferencia, {
          medios: [
            { metodoPagoId: metodo.cheque, monto: chequeMonto, chequeNumero: `t${facturas[0]}` },
            ...(transferencia ? [{ metodoPagoId: metodo.banco, monto: transferencia }] : []),
          ],
          aplicaciones: facturas.map((documentoId) => ({ documentoId, monto: 1 })),
        });
      };
      // De 8, 4 a facturas y 4 a cuenta: el cheque de 6 se lleva 3 de cada parte.
      const parcial = await cobro(6, 2);
      assert.deepEqual(await anticipos(parcial.id), [4, 4]);
      await protestarTodo(parcial.id);
      assert.deepEqual(await anticipos(parcial.id), [1, 1]);
      assert.equal(Number((await m.obtenerPagoConDetalle(parcial.id, empresa))!.pago.montoAplicado), 1);
      assert.equal(Number((await m.listarPagos(empresa, "Recibido")).find((p) => p.id === parcial.id)!.montoAplicado), 1);
      // Protestado todo el cobro, no queda nada a favor.
      const completo = await cobro(10, 0);
      await protestarTodo(completo.id);
      assert.deepEqual(await anticipos(completo.id), [0, 0]);
    });
  });

  test("protestar devuelve a cada cuenta del cliente lo que el cobro le abonó", async () => {
    await m.conFirma(firma, async () => {
      const [modelo] = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.id, cta.clientes));
      const { id: _id, createdAt: _c, updatedAt: _u, ...resto } = modelo!;
      const otraCuenta = (await m.db.insert(m.planCuentas).values({ ...resto, codigoCuenta: "C.8", nombreCuenta: "C.8" }).returning())[0]!.id;
      const usar = (cuentaId: string) => m.db.update(m.terceros).set({ cuentaContableAsociadaId: cuentaId }).where(eq(m.terceros.id, cliente));
      const deA = await facturar(100);
      await usar(otraCuenta);
      const [deB1, deB2] = [await facturar(120), await facturar(50)];
      const pago = await cobrar(300, {
        medios: ["a1", "a2"].map((chequeNumero) => ({ metodoPagoId: metodo.cheque, monto: 150, chequeNumero })),
        aplicaciones: [{ documentoId: deA, monto: 100 }, { documentoId: deB1, monto: 120 }],
      });
      await m.quitarAplicacionPago(empresa, pago.id, deA, ctx);
      await aplicar(pago.id, deB2, 50);
      const cargos = await protestarTodo(pago.id);
      assert.deepEqual([cargos.get(cta.clientes), cargos.get(otraCuenta)], [100, 200]);
      await usar(cta.clientes);
    });
  });

  test("dos aplicaciones al mismo documento se ven juntas; una cuenta distinta se rechaza", async () => {
    await m.conFirma(firma, async () => {
      const anticipo = await cobrar(900);
      const factura = await facturar(900);
      await aplicar(anticipo.id, factura, 500);
      await aplicar(anticipo.id, factura, 100);
      const d = (await m.obtenerPagoConDetalle(anticipo.id, empresa))!;
      assert.deepEqual(d.aplicaciones.map((a) => a.montoAplicado), [600]);
      const enFactura = await m.pagosDeDocumentoVenta(empresa, factura);
      assert.deepEqual(enFactura.map((p) => Number(p.montoAplicado)), [600]);
      await m.quitarAplicacionPago(empresa.toUpperCase(), anticipo.id.toUpperCase(), factura, ctx);
      assert.equal(await saldoDe(factura), 900);

      // El cliente cambia de cuenta: la factura nueva queda en otra y no se calza sin asiento.
      await m.db.update(m.terceros).set({ cuentaContableAsociadaId: cta.banco2 }).where(eq(m.terceros.id, cliente));
      await m.db.update(m.planCuentas).set({ tipoCuenta: "Cliente" }).where(eq(m.planCuentas.id, cta.banco2));
      const nueva = await facturar(100);
      await assert.rejects(aplicar(anticipo.id, nueva, 100), /otra cuenta contable/);
      await m.db.update(m.terceros).set({ cuentaContableAsociadaId: cta.clientes }).where(eq(m.terceros.id, cliente));
    });
  });

  test("si el cliente cambia de cuenta, cada cobro descarga la cuenta donde está la factura", async () => {
    await m.conFirma(firma, async () => {
      const [modelo] = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.id, cta.clientes));
      const { id: _id, createdAt: _c, updatedAt: _u, ...resto } = modelo!;
      const nuevos = (await m.db.insert(m.planCuentas).values({ ...resto, codigoCuenta: "C.7", nombreCuenta: "C.7" }).returning())[0]!.id;
      const cambiar = (cuentaId: string) => m.db.update(m.terceros).set({ cuentaContableAsociadaId: cuentaId }).where(eq(m.terceros.id, cliente));
      const saldo = async (cuentaId: string) => {
        const lineas = await m.db.select().from(m.asientosLineas).where(eq(m.asientosLineas.cuentaId, cuentaId));
        return lineas.reduce((a, l) => a + Number(l.montoDebeFuncional) - Number(l.montoHaberFuncional), 0);
      };
      const inicioA = await saldo(cta.clientes);
      const delta = async () => [await saldo(cta.clientes) - inicioA, await saldo(nuevos)];

      const enA = await facturar(100);
      await cambiar(nuevos);
      const enB = await facturar(200);
      // La nota de crédito rebaja la cuenta de su factura, no la actual del cliente.
      const [tipoNc] = await m.db.select().from(m.tiposDocumento).where(eq(m.tiposDocumento.codigoSii, "61"));
      const nota = await m.crearNotaCreditoDesdeFactura(empresa, enA, tipoNc!.id, 10, ctx);
      await m.db.update(m.documentosVenta).set({ folio: "7001" }).where(eq(m.documentosVenta.id, nota.id));
      await m.contabilizarDocumentoVenta(nota.id, empresa, ctx);
      assert.deepEqual(await delta(), [90, 200]);

      const pago = await cobrar(340, {
        medios: [{ metodoPagoId: metodo.cheque, monto: 340, chequeNumero: "77" }],
        aplicaciones: [{ documentoId: enA, monto: 90 }, { documentoId: enB, monto: 200 }],
      });
      assert.deepEqual(await delta(), [0, -50], "lo que sobra queda en la cuenta actual");

      // Lo que quedó a cuenta está en la cuenta nueva: no alcanza para una factura de la antigua.
      await cambiar(cta.clientes);
      const otraA = await facturar(30);
      await cambiar(nuevos);
      await assert.rejects(aplicar(pago.id, otraA, 30), /otra cuenta contable/);
      const otraB = await facturar(20);
      await aplicar(pago.id, otraB, 20);

      const [cheque] = await m.db.select().from(m.cheques).where(eq(m.cheques.pagoId, pago.id));
      await m.registrarDeposito(empresa, { cuentaBancariaId: banco, fecha: "2026-04-12", fechaContabilizacion: "2026-04-12", chequeIds: [cheque!.id] }, ctx);
      await assert.rejects(m.protestarCheque(cheque!.id, empresa, { fecha: "2999-01-01", motivo: "Sin fondos", gastosProtesto: 0 }, ctx), /no puede ser futura/);
      await m.protestarCheque(cheque!.id, empresa, { fecha: "2026-04-13", motivo: "Sin fondos", gastosProtesto: 0 }, ctx);
      assert.deepEqual(await delta(), [120, 220], "cada cuenta recupera lo que el cobro le había descargado");
      assert.deepEqual([await saldoDe(enA), await saldoDe(enB), await saldoDe(otraB)], [90, 200, 20]);

      // Aunque después reclasifiquen la cuenta, su factura se sigue cobrando ahí.
      await m.db.update(m.planCuentas).set({ tipoCuenta: "Otra" }).where(eq(m.planCuentas.id, cta.clientes));
      const antes = await delta();
      await cobrar(30, { aplicaciones: [{ documentoId: otraA, monto: 30 }] });
      assert.deepEqual(await delta(), [antes[0]! - 30, antes[1]]);
      await m.db.update(m.planCuentas).set({ tipoCuenta: "Cliente" }).where(eq(m.planCuentas.id, cta.clientes));
      await cambiar(cta.clientes);
    });
  });

  test("un documento de venta no contabiliza en una cuenta de orden", async () => {
    await m.conFirma(firma, async () => {
      const [antes] = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.id, cta.ingreso));
      await m.db.update(m.planCuentas).set({ clase: "Cuentas de Orden" }).where(eq(m.planCuentas.id, cta.ingreso));
      await assert.rejects(facturar(100), /es de orden/);
      await m.db.update(m.planCuentas).set({ clase: antes!.clase }).where(eq(m.planCuentas.id, cta.ingreso));
    });
  });
});
