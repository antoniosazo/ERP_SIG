/** Devolución de mercadería con nota de crédito de compra, de punta a punta con una base real (necesita el Postgres local); sin él se omite. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { crearAlmacenSchema, crearProductoGrupoSchema, crearProductoSchema, guardarDocumentoCompraSchema } from "@erp/shared";
import { config } from "dotenv";
import { and, eq, isNull } from "drizzle-orm";
import pg from "pg";

config({ path: path.resolve(import.meta.dirname, "../../../../.env"), quiet: true });
process.env.FIRMAS_PROVEEDOR = "servidor";
const disponible = !!process.env.PLATAFORMA_DATABASE_URL && !!process.env.FIRMAS_DATABASE_URL;

describe("devolución de mercadería al proveedor", { skip: !disponible && "sin Postgres local configurado" }, () => {
  const sufijo = Date.now().toString().slice(-7);
  const ctx = { usuarioId: "00000000-0000-4000-8000-000000000003", usuarioNombre: "Prueba" } as never;
  let m: typeof import("../index");
  let firma: string;
  const empresas: string[] = [];

  before(async () => {
    m = await import("../index");
    await m.migrarPlataforma();
    firma = (await m.crearFirmaContable({ rut: `6${sufijo}-1`, razonSocial: "Devoluciones", planContratado: "Basico", estado: "Activa" })).id;
    await m.conFirma(firma, async () => {
      const [clp] = await m.db.select().from(m.monedas).where(and(isNull(m.monedas.empresaId), eq(m.monedas.codigo, "CLP")));
      await m.db.insert(m.usuarios).values({ id: (ctx as { usuarioId: string }).usuarioId, nombre: "Prueba", email: "devoluciones@example.com" });
      const [plantilla] = await m.db.select().from(m.planCuentasPlantillas).limit(1);
      for (const rut of ["76000000-0"]) {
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

  test("la nota de crédito saca la mercadería del stock y el mayor sigue igual al kardex", async () => {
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
      const diferencia = await nueva("T.3", { clase: "Costos y Gastos", tipoCuenta: "Otra" });
      const gasto = await nueva("T.4", { clase: "Costos y Gastos", tipoCuenta: "Otra" });
      await m.guardarReglaDeterminacion(empresa, { contexto: "compra", rol: "gr_ir", cuentaId: grir });
      const grupo = await m.crearProductoGrupo(empresa, crearProductoGrupoSchema.parse({ codigo: "G", nombre: "Grupo", cuentaInventarioDefaultId: existencias, cuentaDiferenciaPrecioDefaultId: diferencia }));
      const nuevoProducto = async (nombre: string) =>
        (await m.crearProducto(empresa, crearProductoSchema.parse({ nombre, grupoId: grupo.id, esCompra: true, esInventario: true }))).id;
      const bomba = await nuevoProducto("Bomba");
      const otro = await nuevoProducto("Otro");
      const proveedor = (await m.crearTercero(empresa, { rut: "78222222-7", razonSocial: "Proveedor", tipoTercero: "Proveedor" })).id;
      const tipo: Record<string, string> = {};
      for (const t of await m.db.select().from(m.tiposDocumento)) tipo[t.codigoSii] = t.id;
      const principal = (await m.listarAlmacenes(empresa))[0]!.id;
      const sucursal = (await m.crearAlmacen(empresa, crearAlmacenSchema.parse({ codigo: "SUC", nombre: "Sucursal" }), ctx)).id;

      const comun = { fechaEmision: "2026-03-02", fechaVencimiento: "2026-04-02", fechaContabilizacion: "2026-03-02", monedaId: clp!.id, tipoCambio: 1 };
      const lineasDe = (docId: string) => m.db.select().from(m.documentosCompraLineas).where(eq(m.documentosCompraLineas.documentoCompraId, docId));
      const hoy = new Date().toISOString().slice(0, 10);
      const guardar = (id: string, datos: Record<string, unknown>) =>
        m.guardarDocumentoCompraYFinalizar(id, empresa, guardarDocumentoCompraSchema.parse({ ...comun, terceroId: proveedor, ...datos }), ctx, true);

      let folio = 0;
      /** Pedido → entrada → factura de Bombas. */
      const comprar = async (cantidad: number, precio: number, productoId = bomba) => {
        const lineas = [{ productoId, almacenId: sucursal, cuentaImputacionId: existencias, cantidad, precioUnitario: precio, esExento: true }];
        const orden = await m.crearDocumentoCompra(empresa, { docTipo: "pedido", terceroId: proveedor } as never, ctx);
        await guardar(orden.id, { docTipo: "pedido", tipoDocumentoId: null, lineas });
        const entrada = await m.traerDesdeDocumento(empresa, { documentoBaseId: orden.id, docTipoDestino: "entrada_mercaderia", lineas: [{ lineaBaseId: (await lineasDe(orden.id))[0]!.id, cantidad }] }, ctx);
        await guardar(entrada.id, { docTipo: "entrada_mercaderia", tipoDocumentoId: tipo.EXT, lineas });
        const factura = await m.traerDesdeDocumento(empresa, { documentoBaseId: entrada.id, docTipoDestino: "factura", tipoDocumentoId: tipo["34"], lineas: [{ lineaBaseId: (await lineasDe(entrada.id))[0]!.id, cantidad }] } as never, ctx);
        await guardar(factura.id, { docTipo: "factura", tipoDocumentoId: tipo["34"], folio: String(++folio), lineas });
        return { entrada: entrada.id, factura: factura.id };
      };
      /** Nota de crédito de mercadería sobre una factura; la cuenta escrita en la línea no importa. */
      const devolver = async (factura: string, partes: { cantidad: number; precio: number; productoId?: string; almacenId?: string }[], fecha = hoy) => {
        const nota = await m.crearDocumentoCompra(empresa, { docTipo: "nota_credito", terceroId: proveedor, tipoDocumentoId: tipo["61"], documentoBaseId: factura } as never, ctx);
        const guardada = () => guardar(nota.id, {
          docTipo: "nota_credito", tipoDocumentoId: tipo["61"], folio: `N${++folio}`, documentoBaseId: factura,
          fechaEmision: fecha, fechaVencimiento: fecha, fechaContabilizacion: fecha,
          lineas: partes.map((p) => ({ productoId: p.productoId ?? bomba, almacenId: p.almacenId ?? null, cuentaImputacionId: gasto, cantidad: p.cantidad, precioUnitario: p.precio, esExento: true })),
        });
        return { id: nota.id, contabilizar: guardada };
      };

      const stock = async () => (await m.obtenerStock(m.db, empresa, bomba))!;
      /** Saldo deudor de una cuenta en el mayor. */
      const saldo = async (cuentaId: string) => {
        const filas = await m.db.select({ debe: m.asientosLineas.montoDebeFuncional, haber: m.asientosLineas.montoHaberFuncional })
          .from(m.asientosLineas).where(eq(m.asientosLineas.cuentaId, cuentaId));
        return Math.round(filas.reduce((a, f) => a + Number(f.debe) - Number(f.haber), 0) * 10_000) / 10_000;
      };
      const cuadraConKardex = async () => {
        const s = await stock();
        assert.equal(await saldo(existencias), Math.round(s.cantidad * s.costoPromedio * 10_000) / 10_000);
      };

      const compra = await comprar(10, 1000);
      // Con movimientos posteriores, una devolución atrasada no entra.
      await assert.rejects((await devolver(compra.factura, [{ cantidad: 1, precio: 1000 }], "2026-03-01")).contabilizar(), /anterior al último movimiento/);
      await assert.rejects((await devolver(compra.factura, [{ cantidad: 10.000001, precio: 1 }])).contabilizar(), /quedan 10 unidades/);
      const primera = await devolver(compra.factura, [{ cantidad: 3, precio: 1000 }], "2026-03-02");
      await primera.contabilizar();
      assert.deepEqual([(await stock()).cantidad, (await stock()).costoPromedio], [7, 1000]);
      assert.equal(await saldo(diferencia), 0);
      assert.equal(await saldo(gasto), 0, "la línea se imputó a Existencias, no a la cuenta escrita");
      await cuadraConKardex();
      const [guardada] = await lineasDe(primera.id);
      assert.deepEqual([guardada!.cuentaImputacionId, guardada!.almacenId], [existencias, sucursal]);

      // Rechazos: nada se mueve.
      await assert.rejects((await devolver(compra.factura, [{ cantidad: 8, precio: 100 }])).contabilizar(), /quedan 7 unidades por devolver, no 8/);
      await assert.rejects((await devolver(compra.factura, [{ cantidad: 4, precio: 100 }, { cantidad: 4, precio: 100 }])).contabilizar(), /quedan 7 unidades por devolver, no 8/);
      await assert.rejects((await devolver(compra.factura, [{ cantidad: 1, precio: 100, productoId: otro }])).contabilizar(), /no entró a inventario/);
      await assert.rejects((await devolver(compra.factura, [{ cantidad: 1, precio: 100, almacenId: principal }])).contabilizar(), /en el almacén PRINCIPAL \(disponible 0/);
      assert.equal((await stock()).cantidad, 7);

      // Diferencia de precio: con un promedio de 1.200, devolver a 1.000 lo que vale 1.200 es pérdida.
      const segunda = await comprar(7, 1400);
      assert.equal((await stock()).costoPromedio, 1200);
      const cara = await devolver(compra.factura, [{ cantidad: 2, precio: 1000 }, { cantidad: 3, precio: 1000 }], "2026-03-02");
      await cara.contabilizar();
      assert.deepEqual([(await stock()).cantidad, (await stock()).costoPromedio], [9, 1200]);
      assert.equal(await saldo(diferencia), 1000);
      await cuadraConKardex();

      // Anular la nota devuelve la mercadería al costo con que salió.
      const anular = (id: string) => m.anularDocumentoCompra(id, empresa, "prueba", hoy, ctx);
      await assert.rejects(anular(segunda.entrada), /sigue activo|facturada/);
      // Con un movimiento posterior, tampoco se anula con una fecha anterior a él.
      const tardia = await devolver(compra.factura, [{ cantidad: 1, precio: 1000 }], "2026-03-20");
      await tardia.contabilizar();
      await assert.rejects(m.anularDocumentoCompra(cara.id, empresa, "prueba", "2026-03-10", ctx), /anterior al último movimiento/);
      await anular(tardia.id);
      await anular(cara.id);
      assert.deepEqual([(await stock()).cantidad, (await stock()).costoPromedio], [14, 1200]);
      assert.equal(await saldo(diferencia), 0);
      await cuadraConKardex();
      // Y lo anulado vuelve a estar disponible para devolver.
      const otraVez = await devolver(compra.factura, [{ cantidad: 7, precio: 1000 }]);
      await otraVez.contabilizar();
      assert.equal((await stock()).cantidad, 7);
      await anular(otraVez.id);

      // Toda la cadena se puede deshacer aunque una nota haya movido stock (con un producto propio).
      // Un producto que pasó a controlar inventario después de su factura no entró con ella.
      const suelto = await nuevoProducto("Suelto");
      await m.db.update(m.productos).set({ esInventario: false }).where(eq(m.productos.id, suelto));
      const antigua = await m.crearDocumentoCompra(empresa, { docTipo: "factura", terceroId: proveedor, tipoDocumentoId: tipo["34"] } as never, ctx);
      await guardar(antigua.id, { docTipo: "factura", tipoDocumentoId: tipo["34"], folio: "900", lineas: [{ productoId: suelto, cuentaImputacionId: gasto, cantidad: 2, precioUnitario: 500, esExento: true }] });
      await m.db.update(m.productos).set({ esInventario: true }).where(eq(m.productos.id, suelto));
      await assert.rejects((await devolver(antigua.id, [{ cantidad: 1, precio: 500, productoId: suelto }])).contabilizar(), /no entró a inventario/);

      // El mismo producto en dos almacenes con cuentas distintas: se abona la del almacén que devuelve.
      const otraCuenta = await nueva("T.5", { clase: "Activo", tipoCuenta: "Otra" });
      const par = await nuevoProducto("Par");
      const enDos = [
        { productoId: par, almacenId: principal, cuentaImputacionId: existencias, cantidad: 1, precioUnitario: 100, esExento: true },
        { productoId: par, almacenId: sucursal, cuentaImputacionId: otraCuenta, cantidad: 1, precioUnitario: 100, esExento: true },
      ];
      const pedido = await m.crearDocumentoCompra(empresa, { docTipo: "pedido", terceroId: proveedor } as never, ctx);
      await guardar(pedido.id, { docTipo: "pedido", tipoDocumentoId: null, lineas: enDos });
      const recibida = await m.traerDesdeDocumento(empresa, { documentoBaseId: pedido.id, docTipoDestino: "entrada_mercaderia", lineas: (await lineasDe(pedido.id)).map((l) => ({ lineaBaseId: l.id, cantidad: 1 })) }, ctx);
      await guardar(recibida.id, { docTipo: "entrada_mercaderia", tipoDocumentoId: tipo.EXT, lineas: enDos });
      const facturada = await m.traerDesdeDocumento(empresa, { documentoBaseId: recibida.id, docTipoDestino: "factura", tipoDocumentoId: tipo["34"], lineas: (await lineasDe(recibida.id)).map((l) => ({ lineaBaseId: l.id, cantidad: 1 })) } as never, ctx);
      await guardar(facturada.id, { docTipo: "factura", tipoDocumentoId: tipo["34"], folio: "901", lineas: enDos });
      const deLaSucursal = await devolver(facturada.id, [{ cantidad: 1, precio: 100, productoId: par, almacenId: sucursal }]);
      await deLaSucursal.contabilizar();
      assert.equal((await lineasDe(deLaSucursal.id))[0]!.cuentaImputacionId, otraCuenta);
      assert.equal(await saldo(otraCuenta), 0);

      // Dos cuentas en el mismo almacén: una línea no puede repartirse, dos sí.
      const mixto = await nuevoProducto("Mixto");
      const juntas = [existencias, otraCuenta].map((cuentaImputacionId) => ({ productoId: mixto, almacenId: principal, cuentaImputacionId, cantidad: 1, precioUnitario: 100, esExento: true }));
      const oc = await m.crearDocumentoCompra(empresa, { docTipo: "pedido", terceroId: proveedor } as never, ctx);
      await guardar(oc.id, { docTipo: "pedido", tipoDocumentoId: null, lineas: juntas });
      const em = await m.traerDesdeDocumento(empresa, { documentoBaseId: oc.id, docTipoDestino: "entrada_mercaderia", lineas: (await lineasDe(oc.id)).map((l) => ({ lineaBaseId: l.id, cantidad: 1 })) }, ctx);
      await guardar(em.id, { docTipo: "entrada_mercaderia", tipoDocumentoId: tipo.EXT, lineas: juntas });
      const fc = await m.traerDesdeDocumento(empresa, { documentoBaseId: em.id, docTipoDestino: "factura", tipoDocumentoId: tipo["34"], lineas: (await lineasDe(em.id)).map((l) => ({ lineaBaseId: l.id, cantidad: 1 })) } as never, ctx);
      await guardar(fc.id, { docTipo: "factura", tipoDocumentoId: tipo["34"], folio: "902", lineas: juntas });
      const antes = [await saldo(existencias), await saldo(otraCuenta)];
      await assert.rejects((await devolver(fc.id, [{ cantidad: 2, precio: 100, productoId: mixto }])).contabilizar(), /más de una cuenta de Existencias/);
      await (await devolver(fc.id, [{ cantidad: 1, precio: 100, productoId: mixto }])).contabilizar();
      await (await devolver(fc.id, [{ cantidad: 1, precio: 100, productoId: mixto }])).contabilizar();
      assert.deepEqual([await saldo(existencias), await saldo(otraCuenta)], [antes[0]! - 100, antes[1]! - 100]);

      // Una línea chica antes de una grande no le quita su cuenta.
      const orden2 = await nuevoProducto("Orden");
      const desiguales = [[existencias, 2], [otraCuenta, 1]].map(([cuentaImputacionId, cantidad]) => ({ productoId: orden2, almacenId: principal, cuentaImputacionId, cantidad, precioUnitario: 100, esExento: true }));
      const oc2 = await m.crearDocumentoCompra(empresa, { docTipo: "pedido", terceroId: proveedor } as never, ctx);
      await guardar(oc2.id, { docTipo: "pedido", tipoDocumentoId: null, lineas: desiguales });
      const em2 = await m.traerDesdeDocumento(empresa, { documentoBaseId: oc2.id, docTipoDestino: "entrada_mercaderia", lineas: (await lineasDe(oc2.id)).map((l) => ({ lineaBaseId: l.id, cantidad: Number(l.cantidad) })) }, ctx);
      await guardar(em2.id, { docTipo: "entrada_mercaderia", tipoDocumentoId: tipo.EXT, lineas: desiguales });
      const fc2 = await m.traerDesdeDocumento(empresa, { documentoBaseId: em2.id, docTipoDestino: "factura", tipoDocumentoId: tipo["34"], lineas: (await lineasDe(em2.id)).map((l) => ({ lineaBaseId: l.id, cantidad: Number(l.cantidad) })) } as never, ctx);
      await guardar(fc2.id, { docTipo: "factura", tipoDocumentoId: tipo["34"], folio: "903", lineas: desiguales });
      await (await devolver(fc2.id, [{ cantidad: 1, precio: 100, productoId: orden2 }, { cantidad: 2, precio: 100, productoId: orden2 }])).contabilizar();
      assert.equal((await m.obtenerStock(m.db, empresa, orden2))!.cantidad, 0);

      // Una nota que no movió stock no consume unidades devolvibles.
      const dudoso = await nuevoProducto("Dudoso");
      const cuarta = await comprar(2, 100, dudoso);
      await m.db.update(m.productos).set({ esInventario: false }).where(eq(m.productos.id, dudoso));
      await (await devolver(cuarta.factura, [{ cantidad: 1, precio: 1, productoId: dudoso }])).contabilizar();
      await m.db.update(m.productos).set({ esInventario: true }).where(eq(m.productos.id, dudoso));
      await (await devolver(cuarta.factura, [{ cantidad: 2, precio: 50, productoId: dudoso }])).contabilizar();
      assert.equal((await m.obtenerStock(m.db, empresa, dudoso))!.cantidad, 0);

      // La devolución no se fecha antes que su factura, aunque no haya movimientos posteriores.
      const tarde = await nuevoProducto("Tarde");
      const quinta = await comprar(1, 100, tarde);
      await m.db.update(m.documentosCompra).set({ fechaContabilizacion: "2026-03-10" }).where(eq(m.documentosCompra.id, quinta.factura));
      await assert.rejects((await devolver(quinta.factura, [{ cantidad: 1, precio: 100, productoId: tarde }], "2026-03-05")).contabilizar(), /anterior a la de su factura/);

      const antesExistencias = await saldo(existencias);
      const tercera = await comprar(10, 500, otro);
      const devuelta = await devolver(tercera.factura, [{ cantidad: 4, precio: 500, productoId: otro }]);
      await devuelta.contabilizar();
      await assert.rejects(anular(tercera.factura), /sigue activo/);
      await anular(devuelta.id);
      await anular(tercera.factura);
      await anular(tercera.entrada);
      assert.equal((await m.obtenerStock(m.db, empresa, otro))!.cantidad, 0);
      assert.equal(await saldo(existencias), antesExistencias);

      // Una entrada anulada no estorba para anular las anteriores del mismo artículo.
      const doble = await nuevoProducto("Doble");
      const entrar = async (cantidad: number, precio: number) => {
        const lineas = [{ productoId: doble, almacenId: sucursal, cuentaImputacionId: existencias, cantidad, precioUnitario: precio, esExento: true }];
        const orden = await m.crearDocumentoCompra(empresa, { docTipo: "pedido", terceroId: proveedor } as never, ctx);
        await guardar(orden.id, { docTipo: "pedido", tipoDocumentoId: null, lineas });
        const entrada = await m.traerDesdeDocumento(empresa, { documentoBaseId: orden.id, docTipoDestino: "entrada_mercaderia", lineas: [{ lineaBaseId: (await lineasDe(orden.id))[0]!.id, cantidad }] }, ctx);
        await guardar(entrada.id, { docTipo: "entrada_mercaderia", tipoDocumentoId: tipo.EXT, lineas });
        return entrada.id;
      };
      const antesDeDoble = await saldo(existencias);
      const [anterior, posterior] = [await entrar(2, 100), await entrar(3, 400)];
      await assert.rejects(anular(anterior), /movimientos de stock posteriores/);
      await anular(posterior);
      await anular(anterior);
      assert.equal((await m.obtenerStock(m.db, empresa, doble))!.cantidad, 0);
      assert.equal(await saldo(existencias), antesDeDoble);

      // Una línea sin artículo no puede tocar Existencias: ni la del grupo ni la general.
      const general = await nueva("T.9", { clase: "Activo", tipoCuenta: "Otra" });
      await m.guardarReglaDeterminacion(empresa, { contexto: "compra", rol: "inventario", cuentaId: general });
      const rebajada = await comprar(2, 1000);
      const rebaja = async (cuentaImputacionId: string) => {
        const nota = await m.crearDocumentoCompra(empresa, { docTipo: "nota_credito", terceroId: proveedor, tipoDocumentoId: tipo["61"], documentoBaseId: rebajada.factura } as never, ctx);
        return guardar(nota.id, {
          docTipo: "nota_credito", tipoDocumentoId: tipo["61"], folio: `N${++folio}`, documentoBaseId: rebajada.factura, modalidad: "Servicio",
          fechaEmision: hoy, fechaVencimiento: hoy, fechaContabilizacion: hoy,
          lineas: [{ glosa: "Rebaja de precio", cuentaImputacionId, cantidad: 1, precioUnitario: 100, esExento: true }],
        });
      };
      const antesRebaja = await saldo(existencias);
      await assert.rejects(rebaja(existencias), /Línea 1: la cuenta es de Existencias/);
      await assert.rejects(rebaja(general), /Línea 1: la cuenta es de Existencias/);
      const antesGasto = await saldo(gasto);
      await rebaja(gasto);
      assert.equal(await saldo(existencias), antesRebaja);
      assert.equal(await saldo(gasto), antesGasto - 100);

      // Cambiar la cuenta del grupo no libera la anterior, que tiene la mercadería cargada.
      await m.db.update(m.productosGrupos).set({ cuentaInventarioDefaultId: general }).where(eq(m.productosGrupos.id, grupo.id));
      await assert.rejects(rebaja(existencias), /la cuenta es de Existencias/);
      await m.db.update(m.productosGrupos).set({ cuentaInventarioDefaultId: existencias }).where(eq(m.productosGrupos.id, grupo.id));

      // La diferencia de precio de una devolución no puede caer en Existencias.
      await m.db.update(m.productosGrupos).set({ cuentaDiferenciaPrecioDefaultId: general }).where(eq(m.productosGrupos.id, grupo.id));
      await assert.rejects((await devolver(rebajada.factura, [{ cantidad: 1, precio: 1200 }])).contabilizar(), /diferencia de precio del grupo es una cuenta de Existencias/);
      await m.db.update(m.productosGrupos).set({ cuentaDiferenciaPrecioDefaultId: diferencia }).where(eq(m.productosGrupos.id, grupo.id));
    });
  });
});
