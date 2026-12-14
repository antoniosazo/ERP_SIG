/** Inventario inicial desde Excel con una base real (necesita el Postgres local); sin él se omite. */
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { calcularDigitoVerificador, crearAlmacenSchema, crearProductoGrupoSchema, crearProductoSchema, type FilaCarga } from "@erp/shared";
import { config } from "dotenv";
import { and, eq, isNull } from "drizzle-orm";
import pg from "pg";

config({ path: path.resolve(import.meta.dirname, "../../../../.env"), quiet: true });
process.env.FIRMAS_PROVEEDOR = "servidor";
const disponible = !!process.env.PLATAFORMA_DATABASE_URL && !!process.env.FIRMAS_DATABASE_URL;

describe("inventario inicial", { skip: !disponible && "sin Postgres local configurado" }, () => {
  const sufijo = Date.now().toString().slice(-7);
  const ctx = { usuarioId: "00000000-0000-4000-8000-000000000009", usuarioNombre: "Prueba" };
  const CLIENTE = `76111111-${calcularDigitoVerificador("76111111")}`;
  let m: typeof import("../index");
  let firma: string;
  let empresa: string;
  const cta = {} as Record<"existencias" | "puente" | "otraPuente" | "clientes", string>;
  const prod = {} as Record<"a" | "b", { id: string; codigo: string }>;

  before(async () => {
    m = await import("../index");
    await m.migrarPlataforma();
    firma = (await m.crearFirmaContable({ rut: `1${sufijo}-1`, razonSocial: "Inventario inicial", planContratado: "Basico", estado: "Activa" })).id;
    await m.conFirma(firma, async () => {
      const [clp] = await m.db.select().from(m.monedas).where(and(isNull(m.monedas.empresaId), eq(m.monedas.codigo, "CLP")));
      await m.db.insert(m.usuarios).values({ id: ctx.usuarioId, nombre: "Prueba", email: "inventario@example.com" });
      const [plantilla] = await m.db.select().from(m.planCuentasPlantillas).limit(1);
      empresa = (await m.crearEmpresaConInicializacion({ rut: "76000000-0", razonSocial: "Stock", giro: "x", regimenTributario: "General", monedaFuncionalId: clp!.id, permiteMultimoneda: false, aplicaIfrs: false, planCuentasPlantillaId: plantilla!.id, fechaPrimerPeriodoContable: "2026-01-01", estado: "Activa" } as never, ctx as never)).id;
      await m.generarEjercicio(empresa, 2026);
      await m.db.update(m.periodosContables).set({ estado: "Desbloqueado" }).where(eq(m.periodosContables.empresaId, empresa));
      const plan = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresa));
      const base = plan.find((c) => c.codigoCuenta === "2.1.1")!;
      const nueva = async (codigoCuenta: string, cambios: Record<string, unknown>) => {
        const { id: _id, createdAt: _c, updatedAt: _u, ...resto } = base;
        const [c] = await m.db.insert(m.planCuentas).values({ ...resto, clase: "Activo", tipoCuenta: "Otra", ...cambios, codigoCuenta, nombreCuenta: codigoCuenta } as never).returning();
        return c!.id;
      };
      cta.existencias = await nueva("I.1", {});
      cta.puente = await nueva("I.2", { clase: "Patrimonio" });
      cta.otraPuente = await nueva("I.3", { clase: "Patrimonio" });
      cta.clientes = await nueva("I.4", { tipoCuenta: "Cliente" });
      await m.guardarReglaDeterminacion(empresa, { contexto: "venta", rol: "cuenta_por_cobrar", cuentaId: cta.clientes });
      await m.crearTercero(empresa, { rut: CLIENTE, razonSocial: "Cliente Uno", tipoTercero: "Cliente" });
      const grupo = await m.crearProductoGrupo(empresa, crearProductoGrupoSchema.parse({ codigo: "G", nombre: "Grupo", cuentaInventarioDefaultId: cta.existencias }));
      for (const [k, nombre] of [["a", "Tornillo"], ["b", "Tuerca"]] as const) {
        const p = await m.crearProducto(empresa, crearProductoSchema.parse({ nombre, grupoId: grupo.id, esInventario: true }));
        prod[k] = { id: p.id, codigo: p.codigo };
      }
      await m.crearAlmacen(empresa, crearAlmacenSchema.parse({ codigo: "B2", nombre: "Bodega 2" }), ctx as never);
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
  const cargar = (datos: FilaCarga[], confirmar = true, cuentaAperturaId = cta.puente) =>
    m.cargarInventario(empresa, datos, { fechaApertura: "2026-01-01", cuentaAperturaId }, confirmar, ctx as never);
  const porCobrar = (folio: string, cuentaAperturaId: string) =>
    m.cargarSaldos(empresa, "porCobrar", filas({ rut: CLIENTE, tipoDocumento: "33", folio, fechaEmision: "2025-12-01", saldo: "10" }), { fechaApertura: "2026-01-01", cuentaAperturaId }, true, ctx as never, true);

  async function saldo(cuentaId: string) {
    const lineas = await m.db.select().from(m.asientosLineas).where(eq(m.asientosLineas.cuentaId, cuentaId));
    return lineas.reduce((a, l) => a + Number(l.montoDebeFuncional) - Number(l.montoHaberFuncional), 0);
  }
  const stock = async (productoId: string) => {
    const [s] = await m.db.select().from(m.productoStock).where(eq(m.productoStock.productoId, productoId));
    return s ? [Number(s.cantidad), Number(s.costoPromedio)] : [0, 0];
  };
  const entradas = () => m.listarAjustesStock(empresa, "entrada");

  test("revisa sin grabar e informa los errores por fila", async () => {
    await m.conFirma(firma, async () => {
      const r = await cargar(filas(
        { codigo: prod.a.codigo, cantidad: "10", costoUnitario: "100" },
        { codigo: "NO-EXISTE", cantidad: "1", costoUnitario: "1" },
        { codigo: prod.b.codigo, cantidad: "0", costoUnitario: "1" },
        { codigo: prod.b.codigo, cantidad: "1.0000001", costoUnitario: "1" },
        { codigo: prod.b.codigo, cantidad: "1", costoUnitario: "0.00001" },
        { codigo: prod.b.codigo, cantidad: "1", costoUnitario: "1", almacen: "XX" },
        { codigo: prod.a.codigo, cantidad: "1", costoUnitario: "1" },
      ), false);
      assert.deepEqual(r.errores.map((e) => e.fila), [3, 4, 5, 6, 7, 8]);
      assert.equal((await entradas()).length, 0);
      const igual = await m.cargarInventario(empresa, filas({ codigo: prod.a.codigo, cantidad: "1", costoUnitario: "1" }), { fechaApertura: "2026-01-01", cuentaAperturaId: cta.existencias }, false, ctx as never, true);
      assert.match(igual.errores[0]!.mensaje, /es la de Existencias/);
    });
  });

  test("carga dos almacenes: stock, costo promedio y asiento contra la cuenta puente", async () => {
    await m.conFirma(firma, async () => {
      const datos = filas(
        { codigo: prod.a.codigo, cantidad: "10", costoUnitario: "100" },
        { codigo: prod.a.codigo.toLowerCase(), almacen: "b2", cantidad: "30", costoUnitario: "200" },
      );
      const r = await cargar(datos);
      assert.deepEqual([r.grabado, r.nuevas, r.totales], [true, 2, [{ moneda: "CLP", monto: 7000 }]]);
      assert.deepEqual(await stock(prod.a.id), [40, 175]);
      assert.deepEqual([await saldo(cta.existencias), await saldo(cta.puente)], [7000, -7000]);
      const [doc] = await entradas();
      assert.deepEqual([doc!.concepto, doc!.esApertura, doc!.fecha, doc!.lineas.map((l) => l.almacen).sort().length], ["Inventario inicial", true, "2026-01-01", 2]);

      const otra = await cargar(datos);
      assert.deepEqual([otra.nuevas, otra.omitidas.length, otra.grabado], [0, 2, false]);
    });
  });

  test("la cuenta puente es la misma para saldos e inventario, en los dos sentidos", async () => {
    await m.conFirma(firma, async () => {
      await assert.rejects(porCobrar("1", cta.otraPuente), /misma cuenta puente/);
      assert.equal((await porCobrar("1", cta.puente)).grabado, true);
      await assert.rejects(m.cargarInventario(empresa, filas({ codigo: prod.b.codigo, cantidad: "1", costoUnitario: "1" }), { fechaApertura: "2026-01-01", cuentaAperturaId: cta.otraPuente }, false, ctx as never, true), /misma cuenta puente/);
    });
  });

  test("anulada con la fecha de apertura se vuelve a cargar; anulada después, avisa", async () => {
    await m.conFirma(firma, async () => {
      const datos = filas({ codigo: prod.b.codigo, cantidad: "5", costoUnitario: "40" });
      await cargar(datos);
      const vigente = async () => (await entradas()).find((d) => d.estado !== "anulado" && d.lineas.some((l) => l.productoCodigo === prod.b.codigo))!;
      await m.anularAjusteStock(empresa, (await vigente()).id, "entrada", { motivo: "mal", fechaReversa: "2026-01-01" }, ctx as never);
      assert.deepEqual(await stock(prod.b.id), [0, 0]);
      assert.equal((await cargar(datos)).grabado, true);
      assert.deepEqual(await stock(prod.b.id), [5, 40]);

      await m.anularAjusteStock(empresa, (await vigente()).id, "entrada", { motivo: "mal", fechaReversa: "2026-02-01" }, ctx as never);
      const r = await cargar(datos, false);
      assert.match(r.errores[0]!.mensaje, /posteriores a la apertura/);
    });
  });

  test("una entrada posterior es un error, no una omisión", async () => {
    await m.conFirma(firma, async () => {
      const [grupo] = await m.db.select().from(m.productosGrupos).where(eq(m.productosGrupos.empresaId, empresa));
      const p = await m.crearProducto(empresa, crearProductoSchema.parse({ nombre: "Posterior", grupoId: grupo!.id, esInventario: true }));
      const [merma] = (await m.listarConceptosAjuste(empresa, "entrada")).filter((c) => c.nombre === "Otro");
      await m.crearAjusteStock(empresa, { clase: "entrada", fecha: "2026-02-01", conceptoId: merma!.id, lineas: [{ productoId: p.id, cantidad: 1, costoUnitario: 1, cuentaId: cta.puente }] }, ctx as never);
      const r = await cargar(filas({ codigo: p.codigo, cantidad: "1", costoUnitario: "1" }), false);
      assert.deepEqual([r.omitidas.length, r.errores.length], [0, 1]);
      assert.match(r.errores[0]!.mensaje, /posteriores a la apertura/);
    });
  });

  test("salidas desde la apertura, códigos con tilde y movimientos de otro almacén", async () => {
    await m.conFirma(firma, async () => {
      const [grupo] = await m.db.select().from(m.productosGrupos).where(eq(m.productosGrupos.empresaId, empresa));
      const [b2] = await m.db.select().from(m.almacenes).where(and(eq(m.almacenes.empresaId, empresa), eq(m.almacenes.codigo, "B2")));
      const nuevo = async (codigo: string) => (await m.db.insert(m.productos).values({ empresaId: empresa, codigo, nombre: codigo, grupoId: grupo!.id, esInventario: true }).returning())[0]!.id;
      const conTilde = await nuevo("AÑO");
      const sinTilde = await nuevo("ANO");
      assert.equal((await cargar(filas({ codigo: "AÑO", cantidad: "1", costoUnitario: "10" }))).grabado, true);
      assert.deepEqual([(await stock(conTilde))[0], (await stock(sinTilde))[0]], [1, 0]);
      assert.match((await cargar(filas({ codigo: "año", cantidad: "1", costoUnitario: "1" }), false)).errores[0]!.mensaje, /más de un producto/);

      const vendido = await nuevo("VEN");
      const [otro] = (await m.listarConceptosAjuste(empresa, "entrada")).filter((c) => c.nombre === "Otro");
      const [merma] = (await m.listarConceptosAjuste(empresa, "salida")).filter((c) => c.nombre === "Merma");
      const mover = (clase: "entrada" | "salida", conceptoId: string) =>
        m.crearAjusteStock(empresa, { clase, fecha: "2026-01-01", conceptoId, lineas: [{ productoId: vendido, almacenId: b2!.id, cantidad: 1, costoUnitario: clase === "entrada" ? 5 : null, cuentaId: cta.puente }] }, ctx as never);
      await mover("entrada", otro!.id);
      const salida = await mover("salida", merma!.id);
      const fila = filas({ codigo: "VEN", cantidad: "1", costoUnitario: "1" });
      assert.match((await cargar(fila, false)).errores[0]!.mensaje, /salidas desde la fecha/);
      await m.anularAjusteStock(empresa, salida.id, "salida", { motivo: "x", fechaReversa: "2026-01-01" }, ctx as never);
      assert.equal((await cargar(fila, false)).nuevas, 1);

      // Un movimiento sin almacén, como el de una revalorización, no cuenta como stock del principal.
      await m.db.insert(m.stockMovimientos).values({ empresaId: empresa, productoId: vendido, almacenId: null, fecha: "2025-12-31", tipo: "ajuste", cantidad: "0", costoUnitario: "0", costoTotal: "1", saldoCantidad: "1", saldoCostoPromedio: "6" } as never);
      assert.equal((await cargar(fila, false)).nuevas, 1);
    });
  });

  test("los almacenes de un producto quedan en la misma entrada", async () => {
    await m.conFirma(firma, async () => {
      const [grupo] = await m.db.select().from(m.productosGrupos).where(eq(m.productosGrupos.empresaId, empresa));
      await m.db.insert(m.productos).values(Array.from({ length: 200 }, (_, i) => ({ empresaId: empresa, codigo: `D${i}`, nombre: `D ${i}`, grupoId: grupo!.id, esInventario: true })));
      const datos = [...Array.from({ length: 200 }, (_, i) => ({ codigo: `D${i}`, cantidad: "1", costoUnitario: "1" })), { codigo: "D0", almacen: "B2", cantidad: "1", costoUnitario: "1" }];
      assert.equal((await cargar(filas(...datos))).grabado, true);
      const con = (await entradas()).filter((d) => d.lineas.some((l) => l.productoCodigo === "D0"));
      assert.deepEqual([con.length, con[0]!.lineas.filter((l) => l.productoCodigo === "D0").length], [1, 2]);
    });
  });

  test("más de 200 líneas quedan en varias entradas", async () => {
    await m.conFirma(firma, async () => {
      const [grupo] = await m.db.select().from(m.productosGrupos).where(eq(m.productosGrupos.empresaId, empresa));
      await m.db.insert(m.productos).values(Array.from({ length: 2000 }, (_, i) => ({ empresaId: empresa, codigo: `M${i}`, nombre: `M ${i}`, grupoId: grupo!.id, esInventario: true })));
      const antes = (await entradas()).length;
      const inicio = Date.now();
      const r = await cargar(filas(...Array.from({ length: 2000 }, (_, i) => ({ codigo: `M${i}`, cantidad: "2", costoUnitario: "10" }))));
      console.log(`2000 filas en ${Date.now() - inicio} ms`);
      assert.deepEqual([r.grabado, r.nuevas], [true, 2000]);
      assert.equal((await entradas()).length - antes, 10);
    });
  });
});
