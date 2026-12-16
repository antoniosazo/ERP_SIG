/** Stock por almacén de punta a punta con una base real (necesita el Postgres local); sin él se omite. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { crearAlmacenSchema, crearProductoGrupoSchema, crearProductoSchema, guardarDocumentoCompraSchema, guardarDocumentoVentaSchema } from "@erp/shared";
import { config } from "dotenv";
import { and, eq, isNull } from "drizzle-orm";
import pg from "pg";

config({ path: path.resolve(import.meta.dirname, "../../../../.env"), quiet: true });
process.env.FIRMAS_PROVEEDOR = "servidor";
const disponible = !!process.env.PLATAFORMA_DATABASE_URL && !!process.env.FIRMAS_DATABASE_URL;

describe("stock por almacén", { skip: !disponible && "sin Postgres local configurado" }, () => {
  const sufijo = Date.now().toString().slice(-7);
  const ctx = { usuarioId: "00000000-0000-4000-8000-000000000003", usuarioNombre: "Prueba" } as never;
  let m: typeof import("../index");
  let firma: string;
  const empresas: string[] = [];

  before(async () => {
    m = await import("../index");
    await m.migrarPlataforma();
    firma = (await m.crearFirmaContable({ rut: `5${sufijo}-1`, razonSocial: "Stock por almacén", planContratado: "Basico", estado: "Activa" })).id;
    await m.conFirma(firma, async () => {
      const [clp] = await m.db.select().from(m.monedas).where(and(isNull(m.monedas.empresaId), eq(m.monedas.codigo, "CLP")));
      await m.db.insert(m.usuarios).values({ id: (ctx as { usuarioId: string }).usuarioId, nombre: "Prueba", email: "almacenes@example.com" });
      const [plantilla] = await m.db.select().from(m.planCuentasPlantillas).limit(1);
      for (const rut of ["76000000-0", "77111111-6"]) {
        empresas.push((await m.crearEmpresaConInicializacion({ rut, razonSocial: `Empresa ${rut}`, giro: "x", regimenTributario: "General", monedaFuncionalId: clp!.id, permiteMultimoneda: false, aplicaIfrs: false, planCuentasPlantillaId: plantilla!.id, fechaPrimerPeriodoContable: "2026-01-01", estado: "Activa" } as never)).id);
      }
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

  /** Lo que dejó armado la primera prueba, para las siguientes. */
  let caso: {
    empresa: string; principal: string; sucursal: string; grupoId: string; hoy: string;
    recibir: (almacenId: string | null, cantidad: number, precio: number, productoId?: string) => Promise<string>;
    vender: (almacenId: string | null, cantidad: number, productoId?: string) => Promise<{ docId: string }>;
    tipoNota: string;
  };

  async function conexionFirma() {
    const [fila] = await m.dbPlataforma.select().from(m.plataforma.firmasContables).where(eq(m.plataforma.firmasContables.id, firma));
    const url = new URL(process.env.FIRMAS_DATABASE_URL!);
    url.pathname = `/${(fila as { baseDatos: string }).baseDatos}`;
    const cliente = new pg.Client({ connectionString: url.toString() });
    await cliente.connect();
    return cliente;
  }

  test("cada documento mueve su almacén y el costo promedio es único", async () => {
    await m.conFirma(firma, async () => {
      const empresa = empresas[0]!;
      await m.generarEjercicio(empresa, 2026);
      await m.db.update(m.periodosContables).set({ estado: "Desbloqueado" }).where(eq(m.periodosContables.empresaId, empresa));
      const [clp] = await m.db.select().from(m.monedas).where(and(eq(m.monedas.empresaId, empresa), eq(m.monedas.codigo, "CLP")));
      const plan = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresa));
      const modelo = plan.find((c) => c.codigoCuenta === "2.1.1")!;
      const nueva = async (codigoCuenta: string, cambios: Record<string, unknown>) => {
        const { id: _i, createdAt: _c, updatedAt: _u, ...resto } = modelo;
        return (await m.db.insert(m.planCuentas).values({ ...resto, codigoCuenta, nombreCuenta: codigoCuenta, ...cambios } as never).returning())[0]!.id;
      };
      const existencias = await nueva("T.1", { clase: "Activo", tipoCuenta: "Otra" });
      const grir = await nueva("T.2", { tipoCuenta: "Otra" });
      const porCobrar = await nueva("T.3", { clase: "Activo", tipoCuenta: "Cliente" });
      const ingreso = await nueva("T.4", { clase: "Ingresos", tipoCuenta: "Otra" });
      const costo = await nueva("T.5", { clase: "Costos y Gastos", tipoCuenta: "Otra" });
      await m.guardarReglaDeterminacion(empresa, { contexto: "compra", rol: "gr_ir", cuentaId: grir });
      const grupo = await m.crearProductoGrupo(empresa, crearProductoGrupoSchema.parse({ codigo: "G", nombre: "Grupo", cuentaInventarioDefaultId: existencias, cuentaCostoVentaDefaultId: costo }));
      const producto = (await m.crearProducto(empresa, crearProductoSchema.parse({ nombre: "Bomba", grupoId: grupo.id, esCompra: true, esVenta: true, esInventario: true }))).id;
      const proveedor = (await m.crearTercero(empresa, { rut: "78222222-7", razonSocial: "Proveedor", tipoTercero: "Proveedor" })).id;
      const cliente = (await m.crearTercero(empresa, { rut: "79333333-1", razonSocial: "Cliente", tipoTercero: "Cliente" })).id;
      await m.db.update(m.terceros).set({ cuentaContableAsociadaId: porCobrar }).where(eq(m.terceros.id, cliente));
      const tipo: Record<string, string> = {};
      for (const t of await m.db.select().from(m.tiposDocumento)) tipo[t.codigoSii] = t.id;

      const principal = (await m.listarAlmacenes(empresa))[0]!.id;
      const sucursal = (await m.crearAlmacen(empresa, crearAlmacenSchema.parse({ codigo: "SUC", nombre: "Sucursal" }), ctx)).id;
      const ajeno = (await m.listarAlmacenes(empresas[1]!))[0]!.id;
      const comun = { fechaEmision: "2026-03-02", fechaVencimiento: "2026-04-02", fechaContabilizacion: "2026-03-02", monedaId: clp!.id, tipoCambio: 1 };

      const recibir = async (almacenId: string | null, cantidad: number, precio: number, productoId = producto) => {
        const lineas = [{ productoId, almacenId, cuentaImputacionId: existencias, cantidad, precioUnitario: precio, esExento: true }];
        const orden = await m.crearDocumentoCompra(empresa, { docTipo: "pedido", terceroId: proveedor } as never, ctx);
        await m.guardarDocumentoCompraYFinalizar(orden.id, empresa, guardarDocumentoCompraSchema.parse({ ...comun, docTipo: "pedido", terceroId: proveedor, tipoDocumentoId: null, lineas }), ctx, true);
        const [base] = await m.db.select().from(m.documentosCompraLineas).where(eq(m.documentosCompraLineas.documentoCompraId, orden.id));
        const entrada = await m.traerDesdeDocumento(empresa, { documentoBaseId: orden.id, docTipoDestino: "entrada_mercaderia", lineas: [{ lineaBaseId: base!.id, cantidad }] }, ctx);
        const [copiada] = await m.db.select().from(m.documentosCompraLineas).where(eq(m.documentosCompraLineas.documentoCompraId, entrada.id));
        assert.equal(copiada!.almacenId, almacenId);
        await m.guardarDocumentoCompraYFinalizar(entrada.id, empresa, guardarDocumentoCompraSchema.parse({ ...comun, docTipo: "entrada_mercaderia", terceroId: proveedor, tipoDocumentoId: tipo.EXT, lineas }), ctx, true);
        return entrada.id;
      };
      let folio = 0;
      const vender = (almacenId: string | null, cantidad: number, productoId = producto) =>
        m.crearYGuardarDocumentoVenta(empresa, "Factura", guardarDocumentoVentaSchema.parse({ ...comun, terceroId: cliente, tipoDocumentoId: tipo["34"], folio: String(++folio), lineas: [{ productoId, almacenId, cuentaIngresoId: ingreso, cantidad, precioUnitario: 500, esExento: true }] }), ctx, true);
      // Las existencias por almacén deben sumar siempre el total de la empresa.
      const saldos = async () => {
        const porAlmacen = Object.fromEntries((await m.listarStockPorAlmacen(empresa)).map((f) => [f.almacenCodigo, Number(f.cantidad)]));
        const total = (await m.obtenerStock(m.db, empresa, producto))!;
        assert.equal(Object.values(porAlmacen).reduce((a, b) => a + b, 0), total.cantidad);
        return porAlmacen;
      };

      caso = { empresa, principal, sucursal, grupoId: grupo.id, recibir, vender, hoy: new Date().toISOString().slice(0, 10), tipoNota: tipo["61"]! };
      await assert.rejects(recibir(ajeno, 1, 100), /no existe en esta empresa/);
      await recibir(null, 2, 100); // sin almacén: entra al principal
      await recibir(sucursal, 8, 200);
      assert.deepEqual(await saldos(), { PRINCIPAL: 2, SUC: 8 });
      assert.equal((await m.obtenerStock(m.db, empresa, producto))!.costoPromedio, 180);

      await assert.rejects(vender(principal, 3), /en el almacén PRINCIPAL \(disponible 2/);
      await assert.rejects(vender(null, 3), /en el almacén PRINCIPAL/);
      const venta = await vender(sucursal, 5);
      assert.deepEqual(await saldos(), { PRINCIPAL: 2, SUC: 3 });

      const nota = await m.crearNotaCreditoDesdeFactura(empresa, venta.docId, tipo["61"]!, 1000, ctx);
      const [lineaNota] = await m.db.select().from(m.documentosVentaLineas).where(eq(m.documentosVentaLineas.documentoVentaId, nota.id));
      assert.equal(lineaNota!.almacenId, sucursal);
      await m.db.update(m.documentosVenta).set({ folio: "900" }).where(eq(m.documentosVenta.id, nota.id));
      await m.contabilizarDocumentoVenta(nota.id, empresa, ctx);
      assert.deepEqual(await saldos(), { PRINCIPAL: 2, SUC: 5 });

      const otra = await vender(sucursal, 1);
      await m.anularDocumentoVenta(otra.docId, empresa, "prueba", "2026-03-02", ctx);
      assert.deepEqual(await saldos(), { PRINCIPAL: 2, SUC: 5 });

      const datos = crearAlmacenSchema.parse({ codigo: "SUC", nombre: "Sucursal", estado: "Inactivo" });
      await assert.rejects(m.actualizarAlmacen(sucursal, empresa, datos, ctx), /todavía tiene stock/);
      const kardex = await m.listarKardex(empresa, producto);
      assert.equal(kardex.filter((k) => k.almacenCodigo === null).length, 0);
      assert.equal(Math.max(...kardex.filter((k) => k.almacenCodigo === "SUC").map((k) => Number(k.saldoAlmacen))), 8);

      // ── Traslados ──
      // La nota de crédito quedó con la fecha de hoy: los traslados no pueden ser anteriores.
      const hoy = new Date().toISOString().slice(0, 10);
      const costo0 = (await m.obtenerStock(m.db, empresa, producto))!;
      const mover = (origen: string, destino: string, cantidad: number, fecha = hoy, prod = producto) =>
        m.crearTraslado(empresa, { fecha, almacenOrigenId: origen, almacenDestinoId: destino, folioGuia: "1234", lineas: [{ productoId: prod, cantidad }] }, ctx);
      await assert.rejects(mover(principal, sucursal, 3), /en el almacén PRINCIPAL \(disponible 2/);
      await assert.rejects(mover(principal, principal, 1), /distinto del origen/);
      await assert.rejects(mover(principal, ajeno, 1), /no existe en esta empresa/);
      await assert.rejects(mover(sucursal, principal, 1, "2026-03-01"), /anterior al último movimiento/);
      await assert.rejects(mover(sucursal, principal, 1, "2027-01-02"), /periodo/i);
      const servicio = (await m.crearProducto(empresa, crearProductoSchema.parse({ nombre: "Flete", grupoId: grupo.id, tipo: "Servicio", esVenta: true }))).id;
      await assert.rejects(mover(sucursal, principal, 1, hoy, servicio), /productos de inventario/);
      const inactivo = (await m.crearAlmacen(empresa, crearAlmacenSchema.parse({ codigo: "VIEJO", nombre: "Viejo", estado: "Inactivo" }), ctx)).id;
      await assert.rejects(mover(sucursal, inactivo, 1), /inactivo/);

      const traslado = await mover(sucursal, principal, 4);
      assert.match(traslado.codigo, /^TRA-2026-001$/);
      assert.deepEqual(await saldos(), { PRINCIPAL: 6, SUC: 1 });
      assert.deepEqual(await m.obtenerStock(m.db, empresa, producto), costo0);
      const filas = (await m.listarKardex(empresa, producto)).filter((k) => k.origenId === traslado.id);
      assert.deepEqual(filas.map((k) => [k.almacenCodigo, k.tipo, Number(k.saldoAlmacen)]).sort(), [["PRINCIPAL", "entrada", 6], ["SUC", "salida", 1]]);

      // Anular: devuelve la mercadería, salvo que en el destino ya no esté.
      const vendida = await vender(principal, 5);
      const anulacion = { motivo: "error", fechaReversa: hoy };
      await assert.rejects(m.anularTraslado(empresa, traslado.id, anulacion, ctx), /No hay stock suficiente/);
      await m.anularDocumentoVenta(vendida.docId, empresa, "prueba", "2026-03-02", ctx);
      await m.anularTraslado(empresa, traslado.id, anulacion, ctx);
      assert.deepEqual(await saldos(), { PRINCIPAL: 2, SUC: 5 });
      await assert.rejects(m.anularTraslado(empresa, traslado.id, anulacion, ctx), /ya está anulado/);
      await m.generarEjercicio(empresas[1]!, 2026);
      await m.db.update(m.periodosContables).set({ estado: "Desbloqueado" }).where(eq(m.periodosContables.empresaId, empresas[1]!));
      await assert.rejects(m.anularTraslado(empresas[1]!, traslado.id, anulacion, ctx), /no existe/);

      // Vaciado el almacén, ya se puede desactivar.
      await mover(sucursal, principal, 5);
      await m.actualizarAlmacen(sucursal, empresa, datos, ctx);
      assert.equal((await m.listarTraslados(empresa)).length, 2);

      // Sin almacén (código anterior): el trigger pone el principal.
      const [mov] = await m.db.insert(m.stockMovimientos).values({ empresaId: empresa, productoId: producto, fecha: "2026-03-02", tipo: "entrada", cantidad: "0", costoUnitario: "0", costoTotal: "0", saldoCantidad: "0", saldoCostoPromedio: "0" }).returning();
      assert.equal(mov!.almacenId, principal);

      // Una venta anulada no estorba para anular la entrada anterior.
      const repuesto = await nuevoProducto("Repuesto");
      const deExistencias = async () => (await m.db.select().from(m.asientosLineas).where(eq(m.asientosLineas.cuentaId, existencias)))
        .reduce((a, f) => a + Number(f.montoDebeFuncional) - Number(f.montoHaberFuncional), 0);
      const antes = await deExistencias();
      const recibida = await recibir(principal, 2, 100, repuesto);
      const vendido = await vender(principal, 1, repuesto);
      const anular = () => m.anularDocumentoCompra(recibida, empresa, "prueba", hoy, ctx);
      await assert.rejects(anular(), /movimientos de stock posteriores/);
      await m.anularDocumentoVenta(vendido.docId, empresa, "prueba", "2026-03-02", ctx);
      await anular();
      assert.equal((await m.obtenerStock(m.db, empresa, repuesto))!.cantidad, 0);
      assert.equal(await deExistencias(), antes);
    });
  });

  const nuevoProducto = async (nombre: string) =>
    (await m.crearProducto(caso.empresa, crearProductoSchema.parse({ nombre, grupoId: caso.grupoId, esCompra: true, esVenta: true, esInventario: true }))).id;

  test("un traslado no se fecha dentro del intervalo de otro anulado", async () => {
    await m.conFirma(firma, async () => {
      const pieza = await nuevoProducto("Intervalo");
      await caso.recibir(null, 5, 100, pieza);
      const otra = await m.crearAlmacen(caso.empresa, crearAlmacenSchema.parse({ codigo: "OTRA", nombre: "Otra" }), ctx);
      const mover = (fecha: string) =>
        m.crearTraslado(caso.empresa, { fecha, almacenOrigenId: caso.principal, almacenDestinoId: otra.id, lineas: [{ productoId: pieza, cantidad: 5 }] }, ctx);
      const primero = await mover("2026-03-10");
      await m.anularTraslado(caso.empresa, primero.id, { motivo: "error", fechaReversa: "2026-03-20" }, ctx);
      await assert.rejects(mover("2026-03-15"), /anterior al último movimiento/);
      await mover("2026-03-20");
    });
  });

  test("la venta usa en el asiento el mismo costo que en el kardex aunque cambie mientras tanto", async () => {
    await m.conFirma(firma, async () => {
      const pieza = await nuevoProducto("Costo en carrera");
      await caso.recibir(null, 5, 100, pieza);
      const otro = await conexionFirma();
      try {
        await otro.query("begin");
        await otro.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`operaciones:${caso.empresa}`]);
        const venta = caso.vender(null, 1, pieza);
        await new Promise((r) => setTimeout(r, 700));
        await otro.query("update producto_stock set costo_promedio = 130 where producto_id = $1", [pieza]);
        await otro.query("commit");
        const { docId } = await venta;
        const [movimiento] = await m.db.select().from(m.stockMovimientos).where(and(eq(m.stockMovimientos.productoId, pieza), eq(m.stockMovimientos.tipo, "salida")));
        const [doc] = await m.db.select().from(m.documentosVenta).where(eq(m.documentosVenta.id, docId));
        const lineas = await m.db.select().from(m.asientosLineas).where(eq(m.asientosLineas.asientoId, doc!.asientoId!));
        assert.equal(Number(movimiento!.costoTotal), 130);
        assert.ok(lineas.some((l) => Number(l.montoDebeFuncional) === 130), "el asiento no usó el costo vigente");
      } finally {
        await otro.end();
      }
    });
  });

  test("la devolución de una venta sin almacén en la línea vuelve al almacén del que salió", async () => {
    await m.conFirma(firma, async () => {
      const pieza = await nuevoProducto("Venta antigua");
      await caso.recibir(caso.principal, 5, 100, pieza);
      const anterior = await caso.vender(caso.principal, 2, pieza);
      const segunda = await caso.vender(caso.principal, 1, pieza);
      // Así quedaron las ventas anteriores a la migración de almacenes: la línea sin almacén.
      for (const v of [anterior, segunda]) {
        await m.db.update(m.documentosVentaLineas).set({ almacenId: null }).where(eq(m.documentosVentaLineas.documentoVentaId, v.docId));
      }
      const nota = await m.crearNotaCreditoDesdeFactura(caso.empresa, anterior.docId, caso.tipoNota, 1000, ctx);
      const [linea] = await m.db.select().from(m.documentosVentaLineas).where(eq(m.documentosVentaLineas.documentoVentaId, nota.id));
      assert.equal(linea!.almacenId, caso.principal);

      // Un borrador de devolución creado antes de la migración quedó también sin almacén.
      await m.db.update(m.documentosVentaLineas).set({ almacenId: null }).where(eq(m.documentosVentaLineas.documentoVentaId, nota.id));

      // La migración rellena las líneas antiguas desde la salida del kardex.
      const sql = readFileSync(path.resolve(import.meta.dirname, "../../migrations/firma/0012_almacen_lineas_antiguas.sql"), "utf8");
      const cliente = await conexionFirma();
      try {
        for (const sentencia of sql.split("--> statement-breakpoint")) await cliente.query(sentencia);
      } finally {
        await cliente.end();
      }
      const [rellena] = await m.db.select().from(m.documentosVentaLineas).where(eq(m.documentosVentaLineas.documentoVentaId, segunda.docId));
      assert.equal(rellena!.almacenId, caso.principal);
      const [borrador] = await m.db.select().from(m.documentosVentaLineas).where(eq(m.documentosVentaLineas.documentoVentaId, nota.id));
      assert.equal(borrador!.almacenId, caso.principal, "el borrador de devolución");
    });
  });
});
