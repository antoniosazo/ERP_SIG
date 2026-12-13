/** Entrada y Salida de mercancías por ajuste con una base real (necesita el Postgres local); sin él se omite. */
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { crearAlmacenSchema, crearProductoGrupoSchema, crearProductoSchema, type AjusteStockInput } from "@erp/shared";
import { config } from "dotenv";
import { and, eq, isNull, sql } from "drizzle-orm";
import pg from "pg";

config({ path: path.resolve(import.meta.dirname, "../../../../.env"), quiet: true });
process.env.FIRMAS_PROVEEDOR = "servidor";
const disponible = !!process.env.PLATAFORMA_DATABASE_URL && !!process.env.FIRMAS_DATABASE_URL;

describe("entrada y salida de mercancías", { skip: !disponible && "sin Postgres local configurado" }, () => {
  const sufijo = Date.now().toString().slice(-7);
  const ctx = { usuarioId: "00000000-0000-4000-8000-000000000004", usuarioNombre: "Prueba" } as never;
  let m: typeof import("../index");
  let firma: string;
  let empresa: string;
  let otra: string;
  let principal: string;
  let bodega: string;
  let producto: string;
  let segundo: string;
  const cta = {} as Record<"existencias" | "existencias2" | "apertura" | "merma" | "conCentro" | "conSocio" | "ajena", string>;
  let centro: string;
  const concepto = {} as Record<"inicial" | "otroEntrada" | "merma" | "consumo", string>;

  before(async () => {
    m = await import("../index");
    await m.migrarPlataforma();
    firma = (await m.crearFirmaContable({ rut: `4${sufijo}-1`, razonSocial: "Ajustes de stock", planContratado: "Basico", estado: "Activa" })).id;
    await m.conFirma(firma, async () => {
      const [clp] = await m.db.select().from(m.monedas).where(and(isNull(m.monedas.empresaId), eq(m.monedas.codigo, "CLP")));
      await m.db.insert(m.usuarios).values({ id: (ctx as { usuarioId: string }).usuarioId, nombre: "Prueba", email: "ajustes@example.com" });
      const [plantilla] = await m.db.select().from(m.planCuentasPlantillas).limit(1);
      const crear = async (rut: string) =>
        (await m.crearEmpresaConInicializacion({ rut, razonSocial: `Empresa ${rut}`, giro: "x", regimenTributario: "General", monedaFuncionalId: clp!.id, permiteMultimoneda: false, aplicaIfrs: false, planCuentasPlantillaId: plantilla!.id, fechaPrimerPeriodoContable: "2026-01-01", estado: "Activa" } as never, ctx)).id;
      empresa = await crear("76000000-0");
      otra = await crear("77111111-6");
      await m.generarEjercicio(empresa, 2026);
      await m.db.update(m.periodosContables).set({ estado: "Desbloqueado" }).where(eq(m.periodosContables.empresaId, empresa));

      const plan = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresa));
      const modelo = plan.find((c) => c.codigoCuenta === "2.1.1")!;
      const nueva = async (codigoCuenta: string, cambios: Record<string, unknown>, empresaId = empresa) => {
        const { id: _i, createdAt: _c, updatedAt: _u, ...resto } = modelo;
        return (await m.db.insert(m.planCuentas).values({ ...resto, empresaId, codigoCuenta, nombreCuenta: codigoCuenta, clase: "Activo", tipoCuenta: "Otra", ...cambios } as never).returning())[0]!.id;
      };
      cta.existencias = await nueva("A.1", {});
      cta.existencias2 = await nueva("A.2", {});
      cta.apertura = await nueva("A.3", { clase: "Patrimonio" });
      cta.merma = await nueva("A.4", { clase: "Costos y Gastos" });
      cta.conCentro = await nueva("A.5", { clase: "Costos y Gastos", requiereCentroCosto: true });
      cta.conSocio = await nueva("A.6", { requiereAnalisisTerceros: true });
      cta.ajena = await nueva("A.7", {}, otra);
      centro = (await m.db.insert(m.centrosCosto).values({ empresaId: empresa, codigo: "ADM", nombre: "Administración" }).returning())[0]!.id;

      const grupo = await m.crearProductoGrupo(empresa, crearProductoGrupoSchema.parse({ codigo: "G", nombre: "Grupo", cuentaInventarioDefaultId: cta.existencias }));
      // Sin cuenta propia: usa la de existencias general.
      const grupo2 = await m.crearProductoGrupo(empresa, crearProductoGrupoSchema.parse({ codigo: "G2", nombre: "Grupo 2" }));
      await m.guardarReglaDeterminacion(empresa, { contexto: "compra", rol: "inventario", cuentaId: cta.existencias2 });
      producto = (await m.crearProducto(empresa, crearProductoSchema.parse({ nombre: "Bomba", grupoId: grupo.id, esCompra: true, esVenta: true, esInventario: true }))).id;
      segundo = (await m.crearProducto(empresa, crearProductoSchema.parse({ nombre: "Válvula", grupoId: grupo2.id, esCompra: true, esVenta: true, esInventario: true }))).id;
      principal = (await m.db.select().from(m.almacenes).where(and(eq(m.almacenes.empresaId, empresa), eq(m.almacenes.esPrincipal, true))))[0]!.id;
      bodega = (await m.crearAlmacen(empresa, crearAlmacenSchema.parse({ codigo: "B2", nombre: "Bodega 2" }), ctx)).id;

      const conceptos = await m.listarConceptosAjuste(empresa);
      const id = (clase: string, nombre: string) => conceptos.find((c) => c.clase === clase && c.nombre === nombre)!.id;
      concepto.inicial = id("entrada", "Inventario inicial");
      concepto.otroEntrada = id("entrada", "Otro");
      concepto.merma = id("salida", "Merma");
      concepto.consumo = id("salida", "Consumo interno");
      await m.editarConceptoAjuste(empresa, concepto.inicial, { nombre: "Inventario inicial", cuentaId: cta.apertura, activo: true }, ctx);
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

  const doc = (clase: "entrada" | "salida", conceptoId: string, lineas: AjusteStockInput["lineas"], fecha = "2026-03-10"): AjusteStockInput => ({ clase, fecha, conceptoId, lineas });
  const nombreCuenta = (id: string) => Object.entries(cta).find(([, v]) => v === id)?.[0] ?? id;
  const asiento = async (asientoId: string) =>
    (await m.db.select().from(m.asientosLineas).where(eq(m.asientosLineas.asientoId, asientoId)))
      .map((l) => [nombreCuenta(l.cuentaId), Number(l.montoDebeFuncional), Number(l.montoHaberFuncional), l.centroCostoId])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])) || Number(b[1]) - Number(a[1]));
  const stock = async (productoId = producto) => {
    const s = await m.obtenerStock(m.db, empresa, productoId);
    return [s?.cantidad ?? 0, s?.costoPromedio ?? 0];
  };

  test("la empresa nueva trae sus conceptos de entrada y de salida", async () => {
    await m.conFirma(firma, async () => {
      const conceptos = await m.listarConceptosAjuste(otra);
      assert.deepEqual(conceptos.filter((c) => c.clase === "entrada").map((c) => c.nombre), ["Inventario inicial", "Otro", "Sobrante en toma física"]);
      assert.equal(conceptos.filter((c) => c.clase === "salida").length, 5);
      assert.ok(conceptos.every((c) => c.cuentaId === null && c.activo));
    });
  });

  test("la entrada suma stock a su costo y contabiliza inventario contra la cuenta de cada línea", async () => {
    await m.conFirma(firma, async () => {
      const e = await m.crearAjusteStock(empresa, doc("entrada", concepto.inicial, [
        { productoId: producto, cantidad: 10, costoUnitario: 1000, cuentaId: cta.apertura },
        { productoId: producto, almacenId: bodega, cantidad: 5, costoUnitario: 1300, cuentaId: cta.apertura },
        { productoId: segundo, cantidad: 2, costoUnitario: 500, cuentaId: cta.merma },
      ]), ctx);
      assert.equal(e.codigo, "EAJ-2026-001");
      assert.equal(Number(e.montoTotal), 17_500);
      assert.deepEqual(await asiento(e.asientoId!), [
        ["apertura", 0, 16_500, null],
        ["existencias", 16_500, 0, null],
        ["existencias2", 1_000, 0, null],
        ["merma", 0, 1_000, null],
      ]);
      // (10 × 1.000 + 5 × 1.300) / 15
      assert.deepEqual(await stock(), [15, 1100]);
      assert.equal(await m.stockEnAlmacen(m.db, empresa, producto, bodega), 5);
      const [a] = await m.db.select().from(m.asientosContables).where(eq(m.asientosContables.id, e.asientoId!));
      assert.equal(a!.documentoOrigenTabla, "ajustes_stock");
      assert.deepEqual((await m.listarAjustesStock(empresa, "entrada")).map((x) => [x.codigo, x.concepto, x.lineas.length]), [["EAJ-2026-001", "Inventario inicial", 3]]);
    });
  });

  test("la salida sale al costo promedio, con el centro de costo en la contrapartida", async () => {
    await m.conFirma(firma, async () => {
      const s = await m.crearAjusteStock(empresa, doc("salida", concepto.consumo, [
        { productoId: producto, cantidad: 3, cuentaId: cta.conCentro, centroCostoId: centro },
      ], "2026-03-11"), ctx);
      assert.equal(s.codigo, "SAJ-2026-001");
      assert.deepEqual(await asiento(s.asientoId!), [
        ["conCentro", 3_300, 0, centro],
        ["existencias", 0, 3_300, null],
      ]);
      assert.deepEqual(await stock(), [12, 1100]);
      const [l] = await m.db.select().from(m.ajustesStockLineas).where(eq(m.ajustesStockLineas.ajusteId, s.id));
      assert.equal(Number(l!.costoUnitario), 1100);
    });
  });

  test("rechaza lo que no corresponde sin mover nada", async () => {
    await m.conFirma(firma, async () => {
      const antes = await stock();
      const entrada = (cambios: Partial<AjusteStockInput["lineas"][number]>, conceptoId = concepto.otroEntrada, clase: "entrada" | "salida" = "entrada") =>
        m.crearAjusteStock(empresa, doc(clase, conceptoId, [{ productoId: producto, cantidad: 1, costoUnitario: clase === "entrada" ? 10 : undefined, cuentaId: cta.merma, ...cambios }], "2026-03-12"), ctx);
      await assert.rejects(entrada({}, concepto.merma), /concepto no existe para este tipo/);
      await assert.rejects(entrada({ cuentaId: cta.conCentro }), /exige un centro de costo/);
      await assert.rejects(entrada({ cuentaId: cta.conSocio }), /exige un socio de negocio/);
      await assert.rejects(entrada({ cuentaId: cta.ajena }), /no pertenece a esta empresa/);
      await assert.rejects(entrada({ cantidad: 100 }, concepto.merma, "salida"), /No hay stock suficiente/);
      await assert.rejects(entrada({ almacenId: bodega, cantidad: 6 }, concepto.merma, "salida"), /No hay stock suficiente/);
      await assert.rejects(m.crearAjusteStock(empresa, doc("entrada", concepto.otroEntrada, [{ productoId: producto, cantidad: 1, costoUnitario: 10, cuentaId: cta.merma }], "2026-03-01"), ctx), /anterior al último movimiento/);
      await assert.rejects(m.crearAjusteStock(empresa, doc("entrada", concepto.otroEntrada, [{ productoId: producto, cantidad: 1, cuentaId: cta.merma }]), ctx), /costo unitario/);
      await m.editarConceptoAjuste(empresa, concepto.otroEntrada, { nombre: "Otro", cuentaId: null, activo: false }, ctx);
      await assert.rejects(entrada({}), /inactivo/);
      await m.editarConceptoAjuste(empresa, concepto.otroEntrada, { nombre: "Otro", cuentaId: null, activo: true }, ctx);
      await assert.rejects(m.crearConceptoAjuste(empresa, { clase: "salida", nombre: "merma", activo: true }, ctx), /Ya hay un concepto/);
      assert.deepEqual(await stock(), antes);
      assert.equal((await m.listarAjustesStock(empresa, "entrada")).length, 1);
    });
  });

  test("anular deshace stock y asiento; una entrada ya consumida no se anula", async () => {
    await m.conFirma(firma, async () => {
      const [salida] = await m.listarAjustesStock(empresa, "salida");
      const anulada = await m.anularAjusteStock(empresa, salida!.id, "salida", { motivo: "Error", fechaReversa: "2026-03-12" }, ctx);
      assert.equal(anulada.estado, "anulado");
      assert.deepEqual(await asiento(anulada.asientoReversaId!), [
        ["conCentro", 0, 3_300, centro],
        ["existencias", 3_300, 0, null],
      ]);
      assert.deepEqual(await stock(), [15, 1100]);
      await assert.rejects(m.anularAjusteStock(empresa, salida!.id, "entrada", { motivo: "x", fechaReversa: "2026-03-12" }, ctx), /no existe/);
      await assert.rejects(m.anularAjusteStock(empresa, salida!.id, "salida", { motivo: "Otra vez", fechaReversa: "2026-03-12" }, ctx), /ya está anulado/);

      // Una entrada nueva que después se consume.
      const e = await m.crearAjusteStock(empresa, doc("entrada", concepto.otroEntrada, [{ productoId: segundo, cantidad: 4, costoUnitario: 800, cuentaId: cta.merma }], "2026-03-13"), ctx);
      await m.crearAjusteStock(empresa, doc("salida", concepto.merma, [{ productoId: segundo, cantidad: 5, cuentaId: cta.merma }], "2026-03-14"), ctx);
      await assert.rejects(m.anularAjusteStock(empresa, e.id, "entrada", { motivo: "x", fechaReversa: "2026-03-15" }, ctx), /movimientos de stock posteriores|ya no está disponible/);

      // La primera tampoco: la Válvula, que entró con ella, se movió después.
      const [primera] = (await m.listarAjustesStock(empresa, "entrada")).filter((x) => x.codigo === "EAJ-2026-001");
      await assert.rejects(m.anularAjusteStock(empresa, primera!.id, "entrada", { motivo: "x", fechaReversa: "2026-03-15" }, ctx), /posteriores/);

      // Una entrada sin nada después se anula y el promedio vuelve a ser el de antes.
      const nueva = await m.crearAjusteStock(empresa, doc("entrada", concepto.otroEntrada, [{ productoId: producto, cantidad: 5, costoUnitario: 2000, cuentaId: cta.merma }], "2026-03-15"), ctx);
      assert.deepEqual(await stock(), [20, 1325]);
      await m.anularAjusteStock(empresa, nueva.id, "entrada", { motivo: "Costo mal ingresado", fechaReversa: "2026-03-15" }, ctx);
      assert.deepEqual(await stock(), [15, 1100]);
    });
  });

  test("una salida anulada no impide anular la entrada que la precedió", async () => {
    await m.conFirma(firma, async () => {
      const [grupo] = await m.db.select().from(m.productosGrupos).where(and(eq(m.productosGrupos.empresaId, empresa), eq(m.productosGrupos.nombre, "Grupo")));
      const filtro = (await m.crearProducto(empresa, crearProductoSchema.parse({ nombre: "Filtro", grupoId: grupo!.id, esCompra: true, esVenta: true, esInventario: true }))).id;
      const e = await m.crearAjusteStock(empresa, doc("entrada", concepto.otroEntrada, [{ productoId: filtro, cantidad: 3, costoUnitario: 100, cuentaId: cta.merma }], "2026-03-16"), ctx);
      const s = await m.crearAjusteStock(empresa, doc("salida", concepto.merma, [{ productoId: filtro, cantidad: 1, cuentaId: cta.merma }], "2026-03-16"), ctx);
      await m.anularAjusteStock(empresa, s.id, "salida", { motivo: "x", fechaReversa: "2026-03-16" }, ctx);
      await m.anularAjusteStock(empresa, e.id, "entrada", { motivo: "x", fechaReversa: "2026-03-16" }, ctx);
      assert.deepEqual(await stock(filtro), [0, 0]);
    });
  });

  test("dos salidas a la vez no dejan el stock en negativo", async () => {
    await m.conFirma(firma, async () => {
      const [cantidad] = await stock();
      const mitad = Math.floor(Number(cantidad) / 2) + 1;
      const dos = await Promise.allSettled([1, 2].map(() =>
        m.crearAjusteStock(empresa, doc("salida", concepto.merma, [{ productoId: producto, cantidad: mitad, cuentaId: cta.merma }], "2026-03-20"), ctx)));
      assert.deepEqual(dos.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
      assert.match(String((dos.find((r) => r.status === "rejected") as PromiseRejectedResult).reason), /No hay stock suficiente/);
      const codigos = (await m.listarAjustesStock(empresa, "salida")).map((x) => x.codigo);
      assert.equal(new Set(codigos).size, codigos.length);
    });
  });

  const nuevoProducto = async (nombre: string) => {
    const [grupo] = await m.db.select().from(m.productosGrupos).where(and(eq(m.productosGrupos.empresaId, empresa), eq(m.productosGrupos.nombre, "Grupo")));
    return (await m.crearProducto(empresa, crearProductoSchema.parse({ nombre, grupoId: grupo!.id, esCompra: true, esVenta: true, esInventario: true }))).id;
  };
  /** Cuánto hay de cada cosa que un documento deja escrita. */
  const rastro = async () => [
    (await m.db.select().from(m.ajustesStock)).length,
    (await m.db.select().from(m.ajustesStockLineas)).length,
    (await m.db.select().from(m.asientosContables)).length,
    (await m.db.select().from(m.stockMovimientos)).length,
  ];
  const linea = (productoId: string, cambios: Partial<AjusteStockInput["lineas"][number]> = {}) => ({ productoId, cantidad: 1, costoUnitario: 10, cuentaId: cta.merma, ...cambios });
  const entradaDe = (lineas: AjusteStockInput["lineas"]) => m.crearAjusteStock(empresa, doc("entrada", concepto.otroEntrada, lineas, "2026-03-21"), ctx);
  const salidaDe = (lineas: AjusteStockInput["lineas"]) =>
    m.crearAjusteStock(empresa, doc("salida", concepto.merma, lineas.map((l) => ({ ...l, costoUnitario: undefined })), "2026-03-21"), ctx);

  test("un documento rechazado a medias no deja nada escrito", async () => {
    await m.conFirma(firma, async () => {
      const uno = await nuevoProducto("Correa");
      await entradaDe([linea(uno)]);
      const antes = await rastro();
      // La segunda línea del mismo producto falla cuando la primera ya movió stock.
      await assert.rejects(salidaDe([linea(uno), linea(uno)]), /No hay stock suficiente/);
      // Un millonésimo más que lo que hay.
      await assert.rejects(salidaDe([linea(uno, { cantidad: 1.000001 })]), /No hay stock suficiente/);
      await assert.rejects(entradaDe([linea(uno, { cantidad: 0.0000005 })]), /hasta 6 decimales/);
      await assert.rejects(entradaDe([linea(uno, { costoUnitario: 0.00001 })]), /hasta 4 decimales/);
      await assert.rejects(entradaDe([linea(uno, { cuentaId: cta.existencias })]), /no puede ser la de Existencias/);
      assert.deepEqual(await rastro(), antes);
      assert.deepEqual(await stock(uno), [1, 10]);
    });
  });

  test("no contabiliza en una cuenta de existencias de otra empresa", async () => {
    await m.conFirma(firma, async () => {
      const uno = await nuevoProducto("Sello");
      const delGrupo = eq(m.productosGrupos.cuentaInventarioDefaultId, cta.existencias);
      const [grupo] = await m.db.update(m.productosGrupos).set({ cuentaInventarioDefaultId: cta.ajena }).where(delGrupo).returning();
      try {
        await assert.rejects(entradaDe([linea(uno)]), /cuenta de Existencias/);
      } finally {
        await m.db.update(m.productosGrupos).set({ cuentaInventarioDefaultId: cta.existencias }).where(eq(m.productosGrupos.id, grupo!.id));
      }
    });
  });

  test("las líneas de un documento quedan en orden en el Kardex", async () => {
    await m.conFirma(firma, async () => {
      const uno = await nuevoProducto("Perno");
      await entradaDe([1, 2, 3, 4, 5, 6].map((cantidad) => linea(uno, { cantidad })));
      const kardex = (await m.listarKardex(empresa, uno)).reverse();
      assert.deepEqual(kardex.map((k) => [Number(k.cantidad), Number(k.saldoCantidad), Number(k.saldoAlmacen)]),
        [[1, 1, 1], [2, 3, 3], [3, 6, 6], [4, 10, 10], [5, 15, 15], [6, 21, 21]]);
      // En la base, con microsegundos: ninguna empatada.
      const horas = await m.db.selectDistinct({ t: m.stockMovimientos.createdAt }).from(m.stockMovimientos).where(eq(m.stockMovimientos.productoId, uno));
      assert.ok(horas.length > 1);
      const [{ n }] = (await m.db.execute(sql`select count(distinct created_at)::int n from stock_movimientos where producto_id = ${uno}`)).rows as [{ n: number }];
      assert.equal(n, 6);
    });
  });

  test("la mercadería sin costo también puede salir, sin asiento, y anularse", async () => {
    await m.conFirma(firma, async () => {
      const uno = await nuevoProducto("Muestra");
      // Como la deja una compra a costo cero.
      await m.db.transaction((tx) => m.aplicarEntradaStock(tx, empresa, uno, { cantidad: 2, costoUnitario: 0, almacenId: principal, fecha: "2026-03-20" }));
      const [, , asientos] = await rastro();
      const s = await salidaDe([linea(uno)]);
      assert.equal(s.asientoId, null);
      assert.equal(Number(s.montoTotal), 0);
      assert.deepEqual(await stock(uno), [1, 0]);
      const anulada = await m.anularAjusteStock(empresa, s.id, "salida", { motivo: "x", fechaReversa: "2026-03-21" }, ctx);
      assert.equal(anulada.asientoReversaId, null);
      assert.deepEqual(await stock(uno), [2, 0]);
      assert.equal((await rastro())[2], asientos);
    });
  });

  // Necesita dos conexiones: una bloquea el mes mientras la otra registra.
  test("un mes que se está bloqueando no admite el documento", { skip: process.env.FIRMAS_DB_POOL_MAX === "1" }, async () => {
    await m.conFirma(firma, async () => {
      const uno = await nuevoProducto("Polea");
      const marzo = and(eq(m.periodosContables.empresaId, empresa), eq(m.periodosContables.mes, 3));
      let intento!: Promise<unknown>;
      try {
        await m.db.transaction(async (tx) => {
          await tx.update(m.periodosContables).set({ estado: "Bloqueado" }).where(marzo);
          intento = assert.rejects(entradaDe([linea(uno)]), /está bloqueado/);
          await new Promise((listo) => setTimeout(listo, 500));
        });
        await intento;
      } finally {
        await m.db.update(m.periodosContables).set({ estado: "Desbloqueado" }).where(marzo);
      }
    });
  });
});
