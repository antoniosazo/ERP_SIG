/** Balance de apertura desde Excel con una base real (necesita el Postgres local); sin él se omite. */
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { calcularDigitoVerificador, crearProductoGrupoSchema, crearProductoSchema, type FilaCarga } from "@erp/shared";
import { config } from "dotenv";
import { and, eq, isNull } from "drizzle-orm";
import pg from "pg";

config({ path: path.resolve(import.meta.dirname, "../../../../.env"), quiet: true });
process.env.FIRMAS_PROVEEDOR = "servidor";
const disponible = !!process.env.PLATAFORMA_DATABASE_URL && !!process.env.FIRMAS_DATABASE_URL;

const rut = (cuerpo: number) => `${cuerpo}-${calcularDigitoVerificador(String(cuerpo))}`;

describe("balance de apertura", { skip: !disponible && "sin Postgres local configurado" }, () => {
  const sufijo = Date.now().toString().slice(-7);
  const ctx = { usuarioId: "00000000-0000-4000-8000-000000000010", usuarioNombre: "Prueba" };
  const CLIENTE = rut(76111111);
  const PROVEEDOR = rut(76222222);
  const SOCIO = rut(11111111);
  let m: typeof import("../index");
  let firma: string;
  let empresa: string;
  const cta = {} as Record<"banco" | "bancoUsd" | "clientes" | "proveedores" | "existencias" | "puente" | "otraPuente" | "capital" | "socios" | "venta", string>;
  let usd: string;
  let codigoProducto: string;

  before(async () => {
    m = await import("../index");
    await m.migrarPlataforma();
    firma = (await m.crearFirmaContable({ rut: `5${sufijo}-1`, razonSocial: "Balance inicial", planContratado: "Basico", estado: "Activa" })).id;
    await m.conFirma(firma, async () => {
      const [clp] = await m.db.select().from(m.monedas).where(and(isNull(m.monedas.empresaId), eq(m.monedas.codigo, "CLP")));
      await m.db.insert(m.usuarios).values({ id: ctx.usuarioId, nombre: "Prueba", email: "balance@example.com" });
      const [plantilla] = await m.db.select().from(m.planCuentasPlantillas).limit(1);
      empresa = (await m.crearEmpresaConInicializacion({ rut: "76000000-0", razonSocial: "Balance", giro: "x", regimenTributario: "General", monedaFuncionalId: clp!.id, permiteMultimoneda: true, aplicaIfrs: false, planCuentasPlantillaId: plantilla!.id, fechaPrimerPeriodoContable: "2026-01-01", estado: "Activa" } as never, ctx as never)).id;
      await m.generarEjercicio(empresa, 2026);
      await m.db.update(m.periodosContables).set({ estado: "Desbloqueado" }).where(eq(m.periodosContables.empresaId, empresa));
      usd = (await m.db.select().from(m.monedas).where(and(eq(m.monedas.empresaId, empresa), eq(m.monedas.codigo, "USD"))))[0]!.id;
      const plan = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresa));
      const base = plan.find((c) => c.codigoCuenta === "2.1.1")!;
      const nueva = async (codigoCuenta: string, cambios: Record<string, unknown>) => {
        const { id: _id, createdAt: _c, updatedAt: _u, ...resto } = base;
        const [c] = await m.db.insert(m.planCuentas).values({ ...resto, clase: "Activo", tipoCuenta: "Otra", modoMoneda: "Cualquiera", ...cambios, codigoCuenta, nombreCuenta: codigoCuenta } as never).returning();
        return c!.id;
      };
      cta.banco = await nueva("B.1", { tipoCuenta: "Banco" });
      cta.bancoUsd = await nueva("B.2", { tipoCuenta: "Banco", modoMoneda: "Extranjera fija", monedaFijaId: usd });
      cta.clientes = await nueva("B.3", { tipoCuenta: "Cliente" });
      cta.proveedores = await nueva("B.4", { clase: "Pasivo", tipoCuenta: "Proveedor" });
      cta.existencias = await nueva("B.5", {});
      cta.puente = await nueva("B.6", { clase: "Patrimonio" });
      cta.otraPuente = await nueva("B.7", { clase: "Patrimonio" });
      cta.capital = await nueva("B.8", { clase: "Patrimonio" });
      cta.socios = await nueva("B.9", { requiereAnalisisTerceros: true });
      cta.venta = await nueva("B.10", { clase: "Ingresos" });
      await m.guardarReglaDeterminacion(empresa, { contexto: "venta", rol: "cuenta_por_cobrar", cuentaId: cta.clientes });
      await m.guardarReglaDeterminacion(empresa, { contexto: "compra", rol: "cuenta_por_pagar", cuentaId: cta.proveedores });
      await m.crearTercero(empresa, { rut: CLIENTE, razonSocial: "Cliente", tipoTercero: "Cliente" });
      await m.crearTercero(empresa, { rut: PROVEEDOR, razonSocial: "Proveedor", tipoTercero: "Proveedor" });
      await m.crearTercero(empresa, { rut: SOCIO, razonSocial: "Socio", tipoTercero: "Otro" });
      const grupo = await m.crearProductoGrupo(empresa, crearProductoGrupoSchema.parse({ codigo: "G", nombre: "Grupo", cuentaInventarioDefaultId: cta.existencias }));
      codigoProducto = (await m.crearProducto(empresa, crearProductoSchema.parse({ nombre: "Tornillo", grupoId: grupo.id, esInventario: true }))).codigo;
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

  const filas = (...valores: Record<string, string>[]): FilaCarga[] => valores.map((v, i) => ({ fila: i + 2, valores: v }));
  const apertura = (cuentaAperturaId = cta.puente, fechaApertura = "2026-01-01") => ({ fechaApertura, cuentaAperturaId });
  const cargar = (datos: FilaCarga[], confirmar = true, a = apertura()) => m.cargarBalance(empresa, datos, a, confirmar, ctx as never, true);
  const debe = (codigo: string, monto: string, extra: Record<string, string> = {}) => ({ codigo, saldoDeudor: monto, ...extra });
  const haber = (codigo: string, monto: string, extra: Record<string, string> = {}) => ({ codigo, saldoAcreedor: monto, ...extra });
  const puente = async () => (await m.cuadraturaApertura(empresa, cta.puente))?.saldo ?? 0;

  /** Clientes 1.000, proveedores 400 e inventario 500, más banco 200, banco USD 90.000, socios 50. */
  const completo = () =>
    filas(
      debe("B.3", "1000"),
      haber("B.4", "400"),
      debe("B.5", "500"),
      debe("B.1", "200"),
      debe("B.2", "90000", { saldoMoneda: "100" }),
      debe("B.9", "50", { rut: SOCIO }),
      haber("B.8", "91350"),
    );

  test("cuentas de control e inventario sin su detalle cargado no se aceptan", async () => {
    await m.conFirma(firma, async () => {
      const r = await cargar(completo(), false);
      assert.deepEqual(r.errores.map((e) => e.fila), [2, 3, 4]);
      assert.match(r.errores[2]!.mensaje, /Existencias/);
    });
  });

  test("con los documentos y el inventario cargados, el balance deja la cuenta puente en cero", async () => {
    await m.conFirma(firma, async () => {
      const ver = async (p: Promise<{ grabado: boolean; errores: unknown }>) => { const x = await p; assert.deepEqual([x.errores, x.grabado], [[], true]); };
      const doc = (folio: string, r: string, saldo: string) => filas({ rut: r, tipoDocumento: "33", folio, fechaEmision: "2025-12-01", saldo });
      await ver(m.cargarSaldos(empresa, "porCobrar", doc("1", CLIENTE, "1000"), apertura(), true, ctx as never, true));
      await ver(m.cargarSaldos(empresa, "porPagar", doc("2", PROVEEDOR, "400"), apertura(), true, ctx as never, true));
      await ver(m.cargarInventario(empresa, filas({ codigo: codigoProducto, cantidad: "5", costoUnitario: "100" }), apertura(), true, ctx as never, true));
      assert.equal(await puente(), -1100);

      const revision = await cargar(completo(), false);
      assert.deepEqual([revision.errores, revision.puente, revision.nuevas, revision.omitidas.length], [[], 0, 4, 3]);
      assert.deepEqual(revision.cuadre.map((c) => [c.cuenta, c.balance, c.cargado]), [["B.3", 1000, 1000], ["B.4", -400, -400], ["B.5", 500, 500]]);
      assert.deepEqual(revision.totales, [{ moneda: "CLP", monto: 91750 }]);

      // Lo que dice el balance y no está cargado queda a la vista en la cuenta puente.
      const distinto = await cargar(filas(debe("B.3", "1500"), haber("B.4", "400"), debe("B.5", "500"), haber("B.8", "1600")), false);
      assert.deepEqual([distinto.puente, distinto.avisos.length > 0], [500, true]);

      const antes = (await m.db.select().from(m.asientosContables)).length;
      assert.equal((await cargar(completo())).grabado, true);
      assert.equal((await m.db.select().from(m.asientosContables)).length, antes + 1);
      assert.equal(await puente(), 0);
      const usdLinea = (await m.db.select().from(m.asientosLineas).where(eq(m.asientosLineas.cuentaId, cta.bancoUsd)))[0]!;
      assert.deepEqual([Number(usdLinea.montoDebeOrigen), Number(usdLinea.tipoCambioAplicado), usdLinea.monedaOrigenId], [100, 900, usd]);
      const c = (await m.cuadraturaApertura(empresa, cta.puente))!;
      assert.deepEqual(c.partes.map((p) => [p.origen, p.saldo]), [["Balance de apertura", 1100], ["Facturas por cobrar", -1000], ["Facturas por pagar", 400], ["Inventario", -500]]);
      await assert.rejects(cargar(completo(), false), /Ya hay un balance de apertura/);
    });
  });

  test("se anula como asiento, con su fecha, y se vuelve a cargar; la cuenta puente no cambia", async () => {
    await m.conFirma(firma, async () => {
      // El asiento del balance cuenta para elegir la cuenta puente.
      await assert.rejects(
        m.cargarSaldos(empresa, "porCobrar", filas({ rut: CLIENTE, tipoDocumento: "33", folio: "9", fechaEmision: "2025-12-01", saldo: "1" }), apertura(cta.otraPuente), false, ctx as never, true),
        /misma cuenta puente/,
      );
      const [asiento] = await m.db.select().from(m.asientosContables).where(and(eq(m.asientosContables.origen, "apertura"), isNull(m.asientosContables.documentoOrigenTabla)));
      const antes = await m.cuadraturaApertura(empresa, cta.puente);
      await assert.rejects(m.anularAsientoManual(empresa, asiento!.id, { motivo: "mal", fecha: "2026-02-01" }, ctx as never), /misma fecha/);
      await m.anularAsientoManual(empresa, asiento!.id, { motivo: "mal", fecha: "2026-01-01" }, ctx as never);
      assert.equal(await puente(), -1100);
      assert.equal((await cargar(completo())).grabado, true);
      assert.equal(await puente(), 0);
      // La reversa se cuenta junto a lo que anuló: la cuadratura queda igual que antes.
      assert.deepEqual(await m.cuadraturaApertura(empresa, cta.puente), antes);
    });
  });

  test("errores por fila, resultado al 1 de enero, balance descuadrado y filas sin saldo", async () => {
    await m.conFirma(firma, async () => {
      // Se anula el balance vigente para poder probar los errores de un archivo nuevo.
      const todos = await m.db.select().from(m.asientosContables);
      const anulados = new Set(todos.filter((x) => x.documentoOrigenTabla === "asientos_contables").map((x) => x.documentoOrigenId));
      const vigente = todos.find((x) => x.origen === "apertura" && x.documentoOrigenTabla === null && !anulados.has(x.id));
      await m.anularAsientoManual(empresa, vigente!.id, { motivo: "x", fecha: "2026-01-01" }, ctx as never);
      const r = await cargar(
        filas(
          debe("B.6", "1"),
          debe("B.10", "1"),
          debe("B.9", "1"),
          debe("B.2", "900"),
          debe("B.1", "10", { saldoMoneda: "1" }),
          debe("B.1", "1.5"),
          { codigo: "B.8", saldoDeudor: "1", saldoAcreedor: "1" },
          debe("NO", "1"),
          haber("B.8", "5"),
          haber("B.8", "5"),
          { codigo: "B.8" },
        ),
        false,
      );
      assert.deepEqual(r.errores.map((e) => e.fila), [2, 3, 4, 5, 6, 7, 8, 9, 11]);
      assert.equal(r.omitidas.length, 1);
      // Ya hay facturas e inventario al 1 de enero: otra fecha de apertura no se acepta.
      await assert.rejects(cargar(filas(debe("B.1", "10"), haber("B.8", "10")), false, apertura(cta.puente, "2026-01-02")), /usa esa fecha/);
      const mal = await cargar(filas(debe("B.1", "10"), haber("B.8", "9")), false);
      assert.match(mal.errores[0]!.mensaje, /no cuadra/);
    });
  });

  test("sin productos: resultado a mitad de año, avisos de duplicado y el inventario ya no se suma encima", async () => {
    await m.conFirma(firma, async () => {
      const [clp] = await m.db.select().from(m.monedas).where(and(isNull(m.monedas.empresaId), eq(m.monedas.codigo, "CLP")));
      const [plantilla] = await m.db.select().from(m.planCuentasPlantillas).limit(1);
      const otra = (await m.crearEmpresaConInicializacion({ rut: "77000000-K", razonSocial: "Sin documentos", giro: "x", regimenTributario: "General", monedaFuncionalId: clp!.id, permiteMultimoneda: false, aplicaIfrs: false, planCuentasPlantillaId: plantilla!.id, fechaPrimerPeriodoContable: "2026-01-01", estado: "Activa" } as never, ctx as never)).id;
      await m.generarEjercicio(otra, 2026);
      await m.db.update(m.periodosContables).set({ estado: "Desbloqueado" }).where(eq(m.periodosContables.empresaId, otra));
      const base = (await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, otra))).find((c) => c.codigoCuenta === "2.1.1")!;
      const nueva = async (codigoCuenta: string, cambios: Record<string, unknown>) => {
        const { id: _id, createdAt: _c, updatedAt: _u, ...resto } = base;
        const [c] = await m.db.insert(m.planCuentas).values({ ...resto, clase: "Activo", tipoCuenta: "Otra", modoMoneda: "Cualquiera", ...cambios, codigoCuenta, nombreCuenta: codigoCuenta } as never).returning();
        return c!.id;
      };
      const existencias = await nueva("C.1", {});
      const puenteOtra = await nueva("C.2", { clase: "Patrimonio" });
      await nueva("C.3", { clase: "Patrimonio" });
      await nueva("C.4", { clase: "Ingresos" });
      const grupo = await m.crearProductoGrupo(otra, crearProductoGrupoSchema.parse({ codigo: "G", nombre: "Grupo", cuentaInventarioDefaultId: existencias }));

      // Un saldo registrado a mano antes: el balance se sumaría encima.
      const [previo] = await m.db.insert(m.asientosContables).values({ empresaId: otra, correlativo: 900, fecha: "2026-07-01", glosa: "a mano", tipo: "manual", origen: "manual", estado: "contabilizado" } as never).returning();
      await m.db.insert(m.asientosLineas).values({ asientoId: previo!.id, cuentaId: existencias, montoDebeOrigen: "5", montoHaberOrigen: "0", monedaOrigenId: clp!.id, tipoCambioAplicado: "1", montoDebeFuncional: "5", montoHaberFuncional: "0" } as never);

      const fecha = { fechaApertura: "2026-07-01", cuentaAperturaId: puenteOtra };
      await nueva("O.1", { clase: "Cuentas de Orden" });
      await nueva("O.2", { clase: "Cuentas de Orden" });
      const conOrden = (contra: string) => m.cargarBalance(otra, filas(debe("O.1", "70"), haber(contra, "70")), fecha, false, ctx as never, true);
      assert.match((await conOrden("C.3")).errores[0]!.mensaje, /cuentas de orden deben cuadrar entre sí/);
      assert.deepEqual([(await conOrden("O.2")).errores, (await conOrden("O.2")).puente], [[], 0]);
      const r = await m.cargarBalance(otra, filas(debe("C.1", "500"), haber("C.3", "400"), haber("C.4", "100")), fecha, true, ctx as never, true);
      assert.deepEqual([r.errores, r.grabado], [[], true]);
      assert.ok(r.avisos.some((a) => /se suma encima/.test(a) && a.includes("C.1")));
      assert.ok(r.avisos.some((a) => /inventario por producto/.test(a)));

      const producto = await m.crearProducto(otra, crearProductoSchema.parse({ nombre: "Clavo", grupoId: grupo.id, esInventario: true }));
      const inventario = await m.cargarInventario(otra, filas({ codigo: producto.codigo, cantidad: "1", costoUnitario: "500" }), fecha, true, ctx as never, true);
      assert.equal(inventario.grabado, false);
      assert.match(inventario.errores[0]!.mensaje, /ya registró saldo/);
    });
  });
});
