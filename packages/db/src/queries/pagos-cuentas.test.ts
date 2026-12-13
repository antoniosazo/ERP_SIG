/** Cobros y pagos directos a cuentas contables, con una base real (necesita el Postgres local); sin él se omite. */
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { registrarPagoSchema, type RegistrarPagoInput } from "@erp/shared";
import { config } from "dotenv";
import { and, asc, eq, isNull } from "drizzle-orm";
import pg from "pg";

config({ path: path.resolve(import.meta.dirname, "../../../../.env"), quiet: true });
process.env.FIRMAS_PROVEEDOR = "servidor";
const disponible = !!process.env.PLATAFORMA_DATABASE_URL && !!process.env.FIRMAS_DATABASE_URL;

describe("pagos directos a cuentas contables", { skip: !disponible && "sin Postgres local configurado" }, () => {
  const sufijo = Date.now().toString().slice(-7);
  const ctx = { usuarioId: "00000000-0000-4000-8000-000000000001", usuarioNombre: "Prueba" } as never;
  let m: typeof import("../index");
  let firma: string;
  let empresa: string;
  let proveedor: string;
  let centro: string;
  const cta = {} as Record<"banco" | "bancoUsd" | "gasto" | "conCentro" | "conSocio" | "ingreso" | "clientes" | "proveedores" | "titulo" | "extranjera", string>;
  const metodo = {} as Record<"transferencia" | "cheque" | "usd", string>;

  before(async () => {
    m = await import("../index");
    await m.migrarPlataforma();
    firma = (await m.crearFirmaContable({ rut: `6${sufijo}-1`, razonSocial: "Tesorería", planContratado: "Basico", estado: "Activa" })).id;
    await m.conFirma(firma, async () => {
      const [moneda] = await m.db.select().from(m.monedas).where(and(isNull(m.monedas.empresaId), eq(m.monedas.codigo, "CLP")));
      await m.db.insert(m.usuarios).values({ id: (ctx as { usuarioId: string }).usuarioId, nombre: "Prueba", email: "prueba@example.com" });
      const [plantilla] = await m.db.select().from(m.planCuentasPlantillas).limit(1);
      empresa = (await m.crearEmpresaConInicializacion({ rut: "76000000-0", razonSocial: "Pagos", giro: "x", regimenTributario: "General", monedaFuncionalId: moneda!.id, permiteMultimoneda: true, aplicaIfrs: false, planCuentasPlantillaId: plantilla!.id, fechaPrimerPeriodoContable: "2026-01-01", estado: "Activa" } as never)).id;
      await m.generarEjercicio(empresa, 2026);
      await m.db.update(m.periodosContables).set({ estado: "Desbloqueado" }).where(eq(m.periodosContables.empresaId, empresa));
      const usd = (await m.db.select().from(m.monedas).where(eq(m.monedas.empresaId, empresa))).find((x) => x.codigo === "USD")!.id;

      const plan = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresa));
      const base = plan.find((c) => c.codigoCuenta === "2.1.1")!;
      const nueva = async (codigoCuenta: string, cambios: Record<string, unknown>) => {
        const { id: _id, createdAt: _c, updatedAt: _u, ...resto } = base;
        const [c] = await m.db.insert(m.planCuentas).values({ ...resto, clase: "Activo", tipoCuenta: "Otra", ...cambios, codigoCuenta, nombreCuenta: codigoCuenta } as never).returning();
        return c!.id;
      };
      cta.banco = await nueva("P.1", { tipoCuenta: "Banco" });
      cta.bancoUsd = await nueva("P.2", { tipoCuenta: "Banco" });
      cta.gasto = await nueva("P.3", { clase: "Costos y Gastos" });
      cta.conCentro = await nueva("P.4", { clase: "Costos y Gastos", requiereCentroCosto: true });
      cta.conSocio = await nueva("P.5", { requiereAnalisisTerceros: true });
      cta.ingreso = await nueva("P.6", { clase: "Ingresos" });
      cta.clientes = await nueva("P.7", { tipoCuenta: "Cliente" });
      cta.proveedores = await nueva("P.8", { clase: "Pasivo", tipoCuenta: "Proveedor" });
      cta.titulo = await nueva("P.9", { nivelImputable: false });
      cta.extranjera = await nueva("P.10", { modoMoneda: "Extranjera fija", monedaFijaId: usd });

      centro = (await m.db.insert(m.centrosCosto).values({ empresaId: empresa, codigo: "ADM", nombre: "Administración" }).returning())[0]!.id;
      proveedor = (await m.crearTercero(empresa, { rut: "76222222-K", razonSocial: "Socio SA", tipoTercero: "Proveedor" })).id;

      const [banco] = await m.db.select().from(m.bancos).limit(1);
      const [cuentaUsd] = await m.db.insert(m.cuentasBancarias).values({ empresaId: empresa, bancoId: banco!.id, numeroCuenta: "1", monedaId: usd, cuentaContableId: cta.bancoUsd }).returning();
      const nuevoMetodo = async (valores: Record<string, unknown>) =>
        (await m.db.insert(m.metodosPago).values({ empresaId: empresa, sentido: "Ambos", ...valores } as never).returning())[0]!.id;
      metodo.transferencia = await nuevoMetodo({ nombre: "Transferencia", tipo: "Transferencia", cuentaContableId: cta.banco });
      metodo.cheque = await nuevoMetodo({ nombre: "Cheque", tipo: "Cheque", cuentaContableId: cta.banco });
      metodo.usd = await nuevoMetodo({ nombre: "Banco USD", tipo: "Transferencia", cuentaBancariaId: cuentaUsd!.id });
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

  const entrada = (
    tipo: "Recibido" | "Efectuado",
    cuentas: NonNullable<RegistrarPagoInput["cuentas"]>,
    cambios: Partial<RegistrarPagoInput> = {},
  ): RegistrarPagoInput => ({
    tipo,
    fechaPago: "2026-04-01",
    fechaContabilizacion: "2026-04-01",
    medios: [{ metodoPagoId: metodo.transferencia, monto: cuentas.reduce((a, c) => a + c.monto, 0) }],
    aplicaciones: [],
    cuentas,
    ...cambios,
  });
  const nombre = (id: string) => Object.entries(cta).find(([, v]) => v === id)![0];
  const lineas = async (asientoId: string) =>
    (await m.db.select().from(m.asientosLineas).where(eq(m.asientosLineas.asientoId, asientoId)))
      .map((l) => [nombre(l.cuentaId), Number(l.montoDebeFuncional), Number(l.montoHaberFuncional), l.centroCostoId])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));

  test("pago a varias cuentas: asiento, lista, detalle, auditoría y anulación", async () => {
    await m.conFirma(firma, async () => {
      const { pago } = await m.registrarPago(empresa, entrada("Efectuado", [
        { cuentaId: cta.gasto, monto: 1500, glosa: "Comisión" },
        { cuentaId: cta.conCentro, monto: 500, centroCostoId: centro },
      ]), ctx);
      assert.equal(pago.terceroId, null);
      assert.deepEqual(await lineas(pago.asientoId!), [
        ["banco", 0, 2000, null],
        ["conCentro", 500, 0, centro],
        ["gasto", 1500, 0, null],
      ]);

      const fila = (await m.listarPagos(empresa, "Efectuado")).find((p) => p.id === pago.id);
      assert.ok(fila, "el pago sin tercero aparece en la lista");
      assert.equal(fila.tercero, null);
      assert.equal(fila.anticipo, 0, "no es un anticipo");
      assert.equal(fila.cuentas, "P.3 P.3, P.4 P.4");

      const d = (await m.obtenerPagoConDetalle(pago.id, empresa))!;
      assert.equal(d.tercero, null);
      assert.equal(d.anticipo, 0);
      assert.deepEqual(d.cuentas.map((c) => [c.cuentaCodigo, Number(c.monto), c.centroCosto, c.glosa]), [
        ["P.3", 1500, null, "Comisión"],
        ["P.4", 500, "ADM Administración", null],
      ]);

      const [registro] = await m.db.select().from(m.bitacoraAuditoria).where(eq(m.bitacoraAuditoria.registroId, pago.id));
      assert.match(JSON.stringify(registro), /P\.3/);

      await m.anularPago(pago.id, empresa, "Error", ctx);
      const [anulado] = await m.db.select().from(m.pagos).where(eq(m.pagos.id, pago.id));
      assert.equal(anulado!.estado, "anulado");
      assert.deepEqual(await lineas(anulado!.asientoReversaId!), [
        ["banco", 2000, 0, null],
        ["conCentro", 0, 500, centro],
        ["gasto", 0, 1500, null],
      ]);
    });
  });

  test("cobro directo a una cuenta de ingreso, y cuenta que exige socio", async () => {
    await m.conFirma(firma, async () => {
      const { pago } = await m.registrarPago(empresa, entrada("Recibido", [{ cuentaId: cta.ingreso, monto: 800 }]), ctx);
      assert.deepEqual(await lineas(pago.asientoId!), [["banco", 800, 0, null], ["ingreso", 0, 800, null]]);

      await assert.rejects(m.registrarPago(empresa, entrada("Efectuado", [{ cuentaId: cta.conSocio, monto: 1 }]), ctx), /exige socio/);
      const conSocio = await m.registrarPago(empresa, entrada("Efectuado", [{ cuentaId: cta.conSocio, monto: 100, terceroId: proveedor }]), ctx);
      const l = await m.db.select().from(m.asientosLineas).where(eq(m.asientosLineas.asientoId, conSocio.pago.asientoId!));
      assert.equal(l.find((x) => x.cuentaId === cta.conSocio)!.terceroId, proveedor);
    });
  });

  test("lo que no se puede pagar directo a una cuenta", async () => {
    await m.conFirma(firma, async () => {
      const antes = (await m.db.select().from(m.pagos)).length;
      const falla = (cuentas: NonNullable<RegistrarPagoInput["cuentas"]>, error: RegExp, cambios: Partial<RegistrarPagoInput> = {}) =>
        assert.rejects(m.registrarPago(empresa, entrada("Efectuado", cuentas, cambios), ctx), error);
      const una = (cuentaId: string, extra = {}) => [{ cuentaId, monto: 100, ...extra }];

      await falla(una(cta.proveedores, { terceroId: proveedor }), /cliente o proveedor/);
      await falla(una(cta.clientes), /cliente o proveedor/);
      await falla(una(cta.titulo), /título/);
      await falla(una(cta.extranjera), /moneda extranjera/);
      await falla(una(cta.conCentro), /centro de costo/);
      await falla(una(cta.banco), /misma cuenta/);
      await falla(una(cta.gasto), /cheque/i, { medios: [{ metodoPagoId: metodo.cheque, monto: 100, chequeNumero: "1" }] });
      await falla(una(cta.gasto), /otra moneda/, { medios: [{ metodoPagoId: metodo.usd, monto: 100 }] });
      await falla(una(cta.gasto), /igual/, { medios: [{ metodoPagoId: metodo.transferencia, monto: 90 }] });
      await falla(una(cta.gasto), /no lleva cliente/, { terceroId: proveedor });
      await assert.rejects(m.registrarPago(empresa, { ...entrada("Efectuado", []), medios: [{ metodoPagoId: metodo.transferencia, monto: 100 }] }, ctx), /cliente o proveedor, o las cuentas/);

      await m.db.update(m.periodosContables).set({ estado: "Bloqueado" }).where(and(eq(m.periodosContables.empresaId, empresa), eq(m.periodosContables.mes, 5)));
      await falla(una(cta.gasto), /bloqueado/, { fechaPago: "2026-05-02", fechaContabilizacion: "2026-05-02" });
      assert.equal((await m.db.select().from(m.pagos)).length, antes, "ningún intento dejó datos");
    });
  });

  test("un cobro directo no entra en un periodo bloqueado excepto ventas; el de un cliente sí", async () => {
    await m.conFirma(firma, async () => {
      const cliente = (await m.crearTercero(empresa, { rut: "76111111-6", razonSocial: "Cliente SA", tipoTercero: "Cliente" })).id;
      await m.db.update(m.terceros).set({ cuentaContableAsociadaId: cta.clientes }).where(eq(m.terceros.id, cliente));
      const junio = { fechaPago: "2026-06-02", fechaContabilizacion: "2026-06-02" };
      const previo = await m.registrarPago(empresa, entrada("Recibido", [{ cuentaId: cta.ingreso, monto: 10 }], junio), ctx);
      await m.db.update(m.periodosContables).set({ estado: "Bloqueado excepto ventas" }).where(and(eq(m.periodosContables.empresaId, empresa), eq(m.periodosContables.mes, 6)));

      await assert.rejects(m.registrarPago(empresa, entrada("Recibido", [{ cuentaId: cta.ingreso, monto: 10 }], junio), ctx), /bloqueado/);
      await assert.rejects(m.anularPago(previo.pago.id, empresa, "Error", ctx), /bloqueado/);
      await m.registrarPago(empresa, {
        tipo: "Recibido", terceroId: cliente, ...junio, aplicaciones: [],
        medios: [{ metodoPagoId: metodo.transferencia, monto: 10 }],
      }, ctx);
    });
  });

  test("el formulario y el servidor aceptan las mismas dos formas", () => {
    const base = entrada("Efectuado", [{ cuentaId: "00000000-0000-4000-8000-000000000002", monto: 10 }], {
      medios: [{ metodoPagoId: "00000000-0000-4000-8000-000000000003", monto: 10 }],
    });
    assert.equal(registrarPagoSchema.safeParse(base).success, true);
    assert.equal(registrarPagoSchema.safeParse({ ...base, cuentas: [] }).success, false);
    assert.equal(registrarPagoSchema.safeParse({ ...base, tipoCambio: 900 }).success, false);
  });
});
