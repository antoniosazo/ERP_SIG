/** Revalorización de inventario con una base real (necesita el Postgres local); sin él se omite. */
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { crearProductoGrupoSchema, crearProductoSchema } from "@erp/shared";
import { config } from "dotenv";
import { and, eq, isNull } from "drizzle-orm";
import pg from "pg";

config({ path: path.resolve(import.meta.dirname, "../../../../.env"), quiet: true });
process.env.FIRMAS_PROVEEDOR = "servidor";
const disponible = !!process.env.PLATAFORMA_DATABASE_URL && !!process.env.FIRMAS_DATABASE_URL;

describe("revalorización de inventario", { skip: !disponible && "sin Postgres local configurado" }, () => {
  const sufijo = Date.now().toString().slice(-7);
  const ctx = { usuarioId: "00000000-0000-4000-8000-000000000005", usuarioNombre: "Prueba" } as never;
  let m: typeof import("../index");
  let firma: string;
  let empresa: string;
  let otra: string;
  let principal: string;
  let grupo: string;
  let centro: string;
  let concepto: string;
  const cta = {} as Record<"existencias" | "aumento" | "reduccion" | "salida" | "ajena" | "inactiva", string>;

  before(async () => {
    m = await import("../index");
    await m.migrarPlataforma();
    firma = (await m.crearFirmaContable({ rut: `3${sufijo}-1`, razonSocial: "Revalorizaciones", planContratado: "Basico", estado: "Activa" })).id;
    await m.conFirma(firma, async () => {
      const [clp] = await m.db.select().from(m.monedas).where(and(isNull(m.monedas.empresaId), eq(m.monedas.codigo, "CLP")));
      await m.db.insert(m.usuarios).values({ id: (ctx as { usuarioId: string }).usuarioId, nombre: "Prueba", email: "revalorizaciones@example.com" });
      const [plantilla] = await m.db.select().from(m.planCuentasPlantillas).limit(1);
      const crear = async (rut: string) =>
        (await m.crearEmpresaConInicializacion({ rut, razonSocial: `Empresa ${rut}`, giro: "x", regimenTributario: "General", monedaFuncionalId: clp!.id, permiteMultimoneda: false, aplicaIfrs: false, planCuentasPlantillaId: plantilla!.id, fechaPrimerPeriodoContable: "2026-01-01", estado: "Activa" } as never, ctx)).id;
      empresa = await crear("76000000-0");
      otra = await crear("77111111-6");
      await m.generarEjercicio(empresa, 2026);
      await m.db.update(m.periodosContables).set({ estado: "Desbloqueado" }).where(eq(m.periodosContables.empresaId, empresa));

      const plan = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresa));
      const modelo = plan.find((c) => c.codigoCuenta === "2.1.1")!;
      const nueva = async (codigoCuenta: string, cambios: Record<string, unknown> = {}, empresaId = empresa) => {
        const { id: _i, createdAt: _c, updatedAt: _u, ...resto } = modelo;
        return (await m.db.insert(m.planCuentas).values({ ...resto, empresaId, codigoCuenta, nombreCuenta: codigoCuenta, clase: "Activo", tipoCuenta: "Otra", ...cambios } as never).returning())[0]!.id;
      };
      cta.existencias = await nueva("R.1");
      cta.aumento = await nueva("R.2", { clase: "Ingresos" });
      cta.reduccion = await nueva("R.3", { clase: "Costos y Gastos", requiereCentroCosto: true });
      cta.salida = await nueva("R.4", { clase: "Costos y Gastos" });
      cta.ajena = await nueva("R.5", {}, otra);
      cta.inactiva = await nueva("R.6", { activa: false });
      centro = (await m.db.insert(m.centrosCosto).values({ empresaId: empresa, codigo: "BOD", nombre: "Bodega" }).returning())[0]!.id;
      grupo = (await m.crearProductoGrupo(empresa, crearProductoGrupoSchema.parse({
        codigo: "G", nombre: "Grupo", cuentaInventarioDefaultId: cta.existencias, cuentaAumentoLibroMayorDefaultId: cta.aumento,
        cuentaReduccionLibroMayorDefaultId: cta.reduccion, centroCostoDefaultId: centro,
      }))).id;
      principal = (await m.db.select().from(m.almacenes).where(and(eq(m.almacenes.empresaId, empresa), eq(m.almacenes.esPrincipal, true))))[0]!.id;
      concepto = (await m.listarConceptosAjuste(empresa, "salida"))[0]!.id;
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

  /** Un producto con `cantidad` unidades a `costo`. */
  const conStock = async (nombre: string, cantidad: number, costo: number) => {
    const id = (await m.crearProducto(empresa, crearProductoSchema.parse({ nombre, grupoId: grupo, esCompra: true, esVenta: true, esInventario: true }))).id;
    if (cantidad) await m.db.transaction((tx) => m.aplicarEntradaStock(tx, empresa, id, { cantidad, costoUnitario: costo, almacenId: principal, fecha: "2026-03-01" }));
    return id;
  };
  const revalorizar = (lineas: { productoId: string; costoNuevo: number }[], fecha = "2026-03-10") => m.crearRevalorizacion(empresa, { fecha, lineas }, ctx);
  const anular = (id: string, fechaReversa = "2026-03-10") => m.anularRevalorizacion(empresa, id, { motivo: "Error", fechaReversa }, ctx);
  const salida = (productoId: string, cantidad: number, fecha: string) =>
    m.crearAjusteStock(empresa, { clase: "salida", fecha, conceptoId: concepto, lineas: [{ productoId, cantidad, cuentaId: cta.salida }] }, ctx);
  const nombreCuenta = (id: string) => Object.entries(cta).find(([, v]) => v === id)?.[0] ?? id;
  const asiento = async (asientoId: string) =>
    (await m.db.select().from(m.asientosLineas).where(eq(m.asientosLineas.asientoId, asientoId)))
      .map((l) => [nombreCuenta(l.cuentaId), Number(l.montoDebeFuncional), Number(l.montoHaberFuncional), l.centroCostoId])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])) || Number(b[1]) - Number(a[1]));
  const stock = async (productoId: string) => {
    const s = await m.obtenerStock(m.db, empresa, productoId);
    return [s?.cantidad ?? 0, s?.costoPromedio ?? 0];
  };

  test("sube y baja el costo, y contabiliza cada diferencia contra la cuenta de su sentido", async () => {
    await m.conFirma(firma, async () => {
      const a = await conStock("A", 10, 100);
      const b = await conStock("B", 4, 500);
      const r = await revalorizar([{ productoId: a, costoNuevo: 130 }, { productoId: b, costoNuevo: 450 }]);
      assert.equal(r.codigo, "REV-2026-001");
      assert.equal(Number(r.montoTotal), 100);
      assert.deepEqual(await asiento(r.asientoId!), [
        ["aumento", 0, 300, centro],
        ["existencias", 300, 0, null],
        ["existencias", 0, 200, null],
        ["reduccion", 200, 0, centro],
      ]);
      assert.deepEqual(await stock(a), [10, 130]);
      // Desde el asiento se llega al documento, y no se puede anular por Contabilidad.
      assert.deepEqual((await m.obtenerAsiento(empresa, r.asientoId!))!.referencias.map((x) => [x.tabla, x.etiqueta]), [["revalorizaciones_stock", "Revalorización REV-2026-001"]]);
      await assert.rejects(m.anularAsientoManual(empresa, r.asientoId!, { fecha: "2026-03-10", motivo: "x" } as never, ctx), /documento origen/);
      assert.deepEqual(await stock(b), [4, 450]);
      const [mov] = await m.listarKardex(empresa, a);
      assert.deepEqual([mov!.tipo, Number(mov!.cantidad), Number(mov!.costoTotal), mov!.origenTabla], ["ajuste", 0, 300, "revalorizaciones_stock"]);
      assert.deepEqual((await m.listarRevalorizaciones(empresa)).map((x) => [x.codigo, x.lineas.length]), [["REV-2026-001", 2]]);
    });
  });

  test("al vender todo después, el inventario queda en cero en stock y en el mayor", async () => {
    await m.conFirma(firma, async () => {
      const a = await conStock("Exacto", 3.5, 100);
      // 3,5 × 100,0001 no cabe en 4 decimales: redondear cada salida por separado dejaría un resto.
      const r = await revalorizar([{ productoId: a, costoNuevo: 100.0001 }]);
      // Como un precio de entrega posterior, que suma 10 al valor.
      await m.db.transaction((tx) => m.aplicarAjusteValorStock(tx, empresa, a, { monto: 10, fecha: "2026-03-10" }));
      const asientos = [r.asientoId!];
      for (let i = 0; i < 7; i++) asientos.push((await salida(a, 0.5, "2026-03-11")).asientoId!);
      let mayor = 350 + 10;
      for (const id of asientos) {
        for (const l of (await asiento(id)).filter((x) => x[0] === "existencias")) mayor += Number(l[1]) - Number(l[2]);
      }
      assert.equal(Math.round(mayor * 10_000) + 0, 0);
      assert.equal((await stock(a))[0], 0);
    });
  });

  test("una entrada posterior anulada no impide anular, aunque el promedio quede con decimales", async () => {
    await m.conFirma(firma, async () => {
      const a = await conStock("Fracción", 0.333333, 100);
      const r = await revalorizar([{ productoId: a, costoNuevo: 130 }]);
      const entrada = (await m.listarConceptosAjuste(empresa, "entrada"))[0]!.id;
      const e = await m.crearAjusteStock(empresa, { clase: "entrada", fecha: "2026-03-10", conceptoId: entrada, lineas: [{ productoId: a, cantidad: 1, costoUnitario: 20, cuentaId: cta.salida }] }, ctx);
      await m.anularAjusteStock(empresa, e.id, "entrada", { motivo: "x", fechaReversa: "2026-03-10" }, ctx);
      assert.notEqual((await stock(a))[1], 130);
      await anular(r.id);
      assert.deepEqual(await stock(a), [0.333333, 100]);
    });
  });

  test("no se anula una entrada con fecha anterior a la anulación de la revalorización", async () => {
    await m.conFirma(firma, async () => {
      const a = await conStock("Fechas", 0, 0);
      const concepto = (await m.listarConceptosAjuste(empresa, "entrada"))[0]!.id;
      const e = await m.crearAjusteStock(empresa, { clase: "entrada", fecha: "2026-03-10", conceptoId: concepto, lineas: [{ productoId: a, cantidad: 10, costoUnitario: 100, cuentaId: cta.salida }] }, ctx);
      const r = await revalorizar([{ productoId: a, costoNuevo: 0 }]);
      await anular(r.id, "2026-03-20");
      // Como la anulación de una compra, que no mira el último movimiento: el día 15 el stock valía cero.
      const [linea] = await m.db.select().from(m.ajustesStockLineas).where(eq(m.ajustesStockLineas.ajusteId, e.id));
      await assert.rejects(m.db.transaction((tx) => m.aplicarReversaEntrada(tx, empresa, linea!.movimientoId!, "2026-03-15")), /anterior al 2026-03-20/);
      await m.anularAjusteStock(empresa, e.id, "entrada", { motivo: "x", fechaReversa: "2026-03-20" }, ctx);
    });
  });

  test("anular devuelve el costo exacto y el asiento inverso", async () => {
    await m.conFirma(firma, async () => {
      // Un promedio con muchos decimales tiene que volver tal cual.
      const a = await conStock("Decimales", 3, 100);
      await m.db.transaction((tx) => m.aplicarEntradaStock(tx, empresa, a, { cantidad: 4, costoUnitario: 33, almacenId: principal, fecha: "2026-03-01" }));
      const antes = await stock(a);
      const r = await revalorizar([{ productoId: a, costoNuevo: 80 }]);
      const anulada = await anular(r.id);
      assert.equal(anulada.estado, "anulado");
      assert.deepEqual(await stock(a), antes);
      const ida = await asiento(r.asientoId!);
      const vuelta = await asiento(anulada.asientoReversaId!);
      assert.deepEqual(vuelta.map((l) => [l[0], l[2], l[1], l[3]]).sort(), [...ida].sort());
      await assert.rejects(anular(r.id), /ya está anulada/);
    });
  });

  test("con movimientos posteriores no se anula; una revalorización anulada no estorba", async () => {
    await m.conFirma(firma, async () => {
      const a = await conStock("Cadena", 5, 100);
      const primera = await revalorizar([{ productoId: a, costoNuevo: 110 }]);
      const segunda = await revalorizar([{ productoId: a, costoNuevo: 120 }]);
      await assert.rejects(anular(primera.id), /posteriores/);
      await anular(segunda.id);
      await anular(primera.id);
      assert.deepEqual(await stock(a), [5, 100]);
      const tercera = await revalorizar([{ productoId: a, costoNuevo: 90 }]);
      await salida(a, 1, "2026-03-11");
      await assert.rejects(anular(tercera.id, "2026-03-11"), /posteriores/);
    });
  });

  test("una revalorización anulada no impide anular la entrada anterior", async () => {
    await m.conFirma(firma, async () => {
      const a = await conStock("Entrada", 0, 0);
      const entrada = (await m.listarConceptosAjuste(empresa, "entrada"))[0]!.id;
      const e = await m.crearAjusteStock(empresa, { clase: "entrada", fecha: "2026-03-10", conceptoId: entrada, lineas: [{ productoId: a, cantidad: 2, costoUnitario: 50, cuentaId: cta.salida }] }, ctx);
      const r = await revalorizar([{ productoId: a, costoNuevo: 70 }]);
      await assert.rejects(m.anularAjusteStock(empresa, e.id, "entrada", { motivo: "x", fechaReversa: "2026-03-10" }, ctx), /posteriores/);
      await anular(r.id);
      await m.anularAjusteStock(empresa, e.id, "entrada", { motivo: "x", fechaReversa: "2026-03-10" }, ctx);
      assert.deepEqual(await stock(a), [0, 0]);
    });
  });

  test("rechaza lo que no corresponde sin mover nada", async () => {
    await m.conFirma(firma, async () => {
      const a = await conStock("Rechazos", 2, 100);
      const sinStock = await conStock("Vacío", 0, 0);
      const rastro = async () => [(await m.db.select().from(m.revalorizacionesStock)).length, (await m.db.select().from(m.asientosContables)).length, (await m.db.select().from(m.stockMovimientos)).length];
      const antes = await rastro();
      await assert.rejects(revalorizar([{ productoId: a, costoNuevo: 100 }]), /no cambia el valor/);
      // La primera línea alcanza a moverse antes de que falle la segunda.
      await assert.rejects(revalorizar([{ productoId: a, costoNuevo: 120 }, { productoId: sinStock, costoNuevo: 10 }]), /no tiene stock/);
      await assert.rejects(revalorizar([{ productoId: a, costoNuevo: 120 }, { productoId: a, costoNuevo: 130 }]), /una sola vez/);
      await assert.rejects(revalorizar([{ productoId: a, costoNuevo: 1.00001 }]), /hasta 4 decimales/);
      await assert.rejects(revalorizar([{ productoId: a, costoNuevo: 120 }], "2026-02-01"), /anterior al último movimiento/);
      const marzo = and(eq(m.periodosContables.empresaId, empresa), eq(m.periodosContables.mes, 3));
      await m.db.update(m.periodosContables).set({ estado: "Bloqueado" }).where(marzo);
      await assert.rejects(revalorizar([{ productoId: a, costoNuevo: 120 }]), /bloqueado/);
      await m.db.update(m.periodosContables).set({ estado: "Desbloqueado" }).where(marzo);
      await m.db.update(m.periodosContables).set({ estado: "Desbloqueado" }).where(eq(m.periodosContables.empresaId, otra));
      await assert.rejects(m.crearRevalorizacion(otra, { fecha: "2026-01-10", lineas: [{ productoId: a, costoNuevo: 1 }] }, ctx), /de esta empresa/);

      const delGrupo = (cambios: Record<string, string | null>) => m.db.update(m.productosGrupos).set(cambios).where(eq(m.productosGrupos.id, grupo));
      for (const [cambios, error] of [
        [{ cuentaAumentoLibroMayorDefaultId: cta.ajena }, /no sirve/],
        [{ cuentaAumentoLibroMayorDefaultId: cta.inactiva }, /no sirve/],
        [{ cuentaAumentoLibroMayorDefaultId: null }, /falta la cuenta de aumento/],
        [{ cuentaAumentoLibroMayorDefaultId: cta.existencias }, /no puede ser la de Existencias/],
        [{ cuentaAumentoLibroMayorDefaultId: cta.reduccion, centroCostoDefaultId: null }, /exige un centro de costo/],
      ] as const) {
        await delGrupo(cambios);
        await assert.rejects(revalorizar([{ productoId: a, costoNuevo: 120 }]), error);
        await delGrupo({ cuentaAumentoLibroMayorDefaultId: cta.aumento, centroCostoDefaultId: centro });
      }
      await delGrupo({ cuentaAumentoLibroMayorDefaultId: cta.reduccion });
      await m.db.update(m.centrosCosto).set({ estado: "Inactivo" }).where(eq(m.centrosCosto.id, centro));
      await assert.rejects(revalorizar([{ productoId: a, costoNuevo: 120 }]), /centro de costo activo/);
      await assert.rejects(m.crearAjusteStock(empresa, { clase: "salida", fecha: "2026-03-10", conceptoId: concepto, lineas: [{ productoId: a, cantidad: 1, cuentaId: cta.salida, centroCostoId: centro }] }, ctx), /inactivo/);
      await m.db.update(m.centrosCosto).set({ estado: "Activo" }).where(eq(m.centrosCosto.id, centro));
      await delGrupo({ cuentaAumentoLibroMayorDefaultId: cta.aumento });
      assert.deepEqual(await rastro(), antes);
      assert.deepEqual(await stock(a), [2, 100]);
    });
  });

  test("con costo cero el stock queda sin valor y se puede volver a subir", async () => {
    await m.conFirma(firma, async () => {
      const a = await conStock("Obsoleto", 4, 25);
      const r = await revalorizar([{ productoId: a, costoNuevo: 0 }]);
      assert.equal(Number(r.montoTotal), -100);
      assert.deepEqual(await stock(a), [4, 0]);
      assert.equal(Number((await revalorizar([{ productoId: a, costoNuevo: 5 }])).montoTotal), 20);
    });
  });
});
