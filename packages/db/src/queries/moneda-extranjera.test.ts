/** Compra en dólares de punta a punta con una base real (necesita el Postgres local); sin él se omite. */
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { crearProductoGrupoSchema, crearProductoSchema, guardarDocumentoCompraSchema, guardarDocumentoVentaSchema } from "@erp/shared";
import { config } from "dotenv";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import pg from "pg";

config({ path: path.resolve(import.meta.dirname, "../../../../.env"), quiet: true });
process.env.FIRMAS_PROVEEDOR = "servidor";
const disponible = !!process.env.PLATAFORMA_DATABASE_URL && !!process.env.FIRMAS_DATABASE_URL;

describe("compras en moneda extranjera", { skip: !disponible && "sin Postgres local configurado" }, () => {
  const sufijo = Date.now().toString().slice(-7);
  const ctx = { usuarioId: "00000000-0000-4000-8000-000000000001", usuarioNombre: "Prueba" } as never;
  let m: typeof import("../index");
  let firma: string;
  let empresa: string;
  let clp: string;
  let usd: string;
  let proveedor: string;
  let producto: string;
  let metodoBanco: string;
  const cta = {} as Record<"existencias" | "grir" | "proveedores" | "precio" | "cambio" | "banco" | "gasto" | "anticipo" | "costos" | "iva", string>;
  const tipoDoc = {} as Record<string, string>;

  before(async () => {
    m = await import("../index");
    await m.migrarPlataforma();
    firma = (await m.crearFirmaContable({ rut: `7${sufijo}-1`, razonSocial: "Comex", planContratado: "Basico", estado: "Activa" })).id;
    await m.conFirma(firma, async () => {
      const [moneda] = await m.db.select().from(m.monedas).where(and(isNull(m.monedas.empresaId), eq(m.monedas.codigo, "CLP")));
      await m.db.insert(m.usuarios).values({ id: (ctx as { usuarioId: string }).usuarioId, nombre: "Prueba", email: "prueba@example.com" });
      const [plantilla] = await m.db.select().from(m.planCuentasPlantillas).limit(1);
      empresa = (await m.crearEmpresaConInicializacion({ rut: "76000000-0", razonSocial: "Importadora", giro: "x", regimenTributario: "General", monedaFuncionalId: moneda!.id, permiteMultimoneda: true, aplicaIfrs: false, planCuentasPlantillaId: plantilla!.id, fechaPrimerPeriodoContable: "2026-01-01", estado: "Activa" } as never)).id;
      await m.generarEjercicio(empresa, 2026);
      await m.db.update(m.periodosContables).set({ estado: "Desbloqueado" }).where(eq(m.periodosContables.empresaId, empresa));
      const monedas = await m.db.select().from(m.monedas).where(eq(m.monedas.empresaId, empresa));
      clp = monedas.find((x) => x.codigo === "CLP")!.id;
      usd = monedas.find((x) => x.codigo === "USD")!.id;

      // Cuentas propias de la prueba, copiadas de una cuenta imputable de la plantilla.
      const plan = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresa));
      const base = plan.find((c) => c.codigoCuenta === "2.1.1")!;
      const nueva = async (codigoCuenta: string, cambios: Partial<typeof m.planCuentas.$inferInsert>) => {
        const { id: _id, createdAt: _c, updatedAt: _u, ...resto } = base;
        const [c] = await m.db.insert(m.planCuentas).values({ ...resto, codigoCuenta, nombreCuenta: codigoCuenta, ...cambios }).returning();
        return c!.id;
      };
      const activo = { clase: "Activo", tipoCuenta: "Otra" } as never;
      cta.existencias = await nueva("T.1", activo);
      cta.grir = await nueva("T.2", { tipoCuenta: "Otra" } as never);
      cta.proveedores = await nueva("T.3", { modoMoneda: "Cualquiera" });
      cta.precio = await nueva("T.4", { clase: "Costos y Gastos", tipoCuenta: "Otra" } as never);
      cta.cambio = await nueva("T.5", { clase: "Costos y Gastos", tipoCuenta: "Otra" } as never);
      cta.banco = await nueva("T.6", activo);
      cta.gasto = await nueva("T.7", { clase: "Costos y Gastos", tipoCuenta: "Otra" } as never);
      cta.anticipo = await nueva("T.8", activo);
      cta.costos = await nueva("T.9", activo);
      cta.iva = await nueva("T.10", activo);
      await m.db.update(m.impuestos).set({ cuentaContableId: cta.iva }).where(and(eq(m.impuestos.empresaId, empresa), eq(m.impuestos.tipo, "IVA Crédito")));
      await m.guardarReglaDeterminacion(empresa, { contexto: "compra", rol: "anticipo_proveedor", cuentaId: cta.anticipo });
      await m.guardarReglaDeterminacion(empresa, { contexto: "compra", rol: "gr_ir", cuentaId: cta.grir });
      await m.guardarReglaDeterminacion(empresa, { contexto: "compra", rol: "diferencia_cambio", cuentaId: cta.cambio });

      const grupo = await m.crearProductoGrupo(empresa, crearProductoGrupoSchema.parse({ codigo: "IMP", nombre: "Importados", cuentaDiferenciaPrecioDefaultId: cta.precio }));
      producto = (await m.crearProducto(empresa, crearProductoSchema.parse({ nombre: "Repuesto", grupoId: grupo.id, esCompra: true, esInventario: true }))).id;
      proveedor = (await m.crearTercero(empresa, { rut: "55555555-5", razonSocial: "Acme Inc", tipoTercero: "Proveedor", esExtranjero: true })).id;
      // Varios proveedores extranjeros comparten el RUT genérico.
      await m.crearTercero(empresa, { rut: "55555555-5", razonSocial: "Otro Ltd", tipoTercero: "Proveedor", esExtranjero: true });
      await m.db.update(m.terceros).set({ cuentaContableAsociadaId: cta.proveedores, monedaId: usd }).where(eq(m.terceros.id, proveedor));
      const [metodo] = await m.db.insert(m.metodosPago).values({ empresaId: empresa, nombre: "Transferencia USD", tipo: "Transferencia", sentido: "Efectuado", cuentaContableId: cta.banco }).returning();
      metodoBanco = metodo!.id;
      for (const t of await m.db.select().from(m.tiposDocumento)) tipoDoc[t.codigoSii] = t.id;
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

  const lineasDe = (id: string) =>
    m.db.select().from(m.documentosCompraLineas).where(eq(m.documentosCompraLineas.documentoCompraId, id)).orderBy(asc(m.documentosCompraLineas.numeroLinea));

  /** Saldo (debe − haber) en pesos de cada cuenta de la prueba. */
  async function saldos() {
    const lineas = await m.db.select().from(m.asientosLineas);
    return Object.fromEntries(
      Object.entries(cta).map(([nombre, id]) => [
        nombre,
        lineas.filter((l) => l.cuentaId === id).reduce((a, l) => a + Number(l.montoDebeFuncional) - Number(l.montoHaberFuncional), 0),
      ]),
    ) as Record<keyof typeof cta, number>;
  }
  /** Cambio en los saldos que produjo una operación. */
  async function delta<T>(operacion: () => Promise<T>) {
    const antes = await saldos();
    const resultado = await operacion();
    const despues = await saldos();
    const cambio = Object.fromEntries(
      Object.entries(despues).map(([k, v]) => [k, v - antes[k as keyof typeof cta]]).filter(([, v]) => v !== 0),
    );
    return { resultado, cambio };
  }

  /** Marca una línea del asiento como conciliada (lo que mira la protección) y exige que la operación se rechace. */
  async function rechazaPorConciliado(asientoId: string, operacion: () => Promise<unknown>) {
    const [linea] = await m.db.select().from(m.asientosLineas).where(eq(m.asientosLineas.asientoId, asientoId)).limit(1);
    let [cuenta] = await m.db.select().from(m.cuentasBancarias).limit(1);
    if (!cuenta) {
      const [banco] = await m.db.select().from(m.bancos).limit(1);
      [cuenta] = await m.db.insert(m.cuentasBancarias).values({ empresaId: empresa, bancoId: banco!.id, numeroCuenta: "9", monedaId: clp, cuentaContableId: cta.banco }).returning();
    }
    const [grupo] = await m.db.insert(m.conciliaciones).values({ empresaId: empresa, cuentaBancariaId: cuenta!.id }).returning();
    await m.db.insert(m.conciliacionesContables).values({ conciliacionId: grupo!.id, asientoLineaId: linea!.id });
    await assert.rejects(operacion(), /conciliad/);
    await m.db.delete(m.conciliaciones).where(eq(m.conciliaciones.id, grupo!.id));
  }

  async function guardar(
    id: string,
    docTipo: "pedido" | "entrada_mercaderia" | "factura" | "nota_credito",
    datos: { fecha: string; tc: number; precio: number; cantidad: number; folio?: string; tipo?: string; base?: string; servicio?: boolean; moneda?: string; anticipos?: { anticipoId: string; monto: number }[] },
  ) {
    const lineas = await lineasDe(id);
    const input = guardarDocumentoCompraSchema.parse({
      docTipo,
      modalidad: datos.servicio ? "Servicio" : "Artículo",
      terceroId: proveedor,
      tipoDocumentoId: datos.tipo ? tipoDoc[datos.tipo] : null,
      folio: datos.folio ?? null,
      fechaEmision: datos.fecha,
      fechaVencimiento: datos.fecha,
      fechaContabilizacion: datos.fecha,
      monedaId: datos.moneda ?? usd,
      tipoCambio: datos.tc,
      anticipos: datos.anticipos,
      documentoBaseId: datos.base ?? null,
      lineas: (lineas.length ? lineas : [null]).map((l) => ({
        glosa: "Repuesto",
        productoId: datos.servicio ? null : (l?.productoId ?? producto),
        cuentaImputacionId: l?.cuentaImputacionId ?? (datos.servicio ? cta.gasto : cta.existencias),
        cantidad: datos.cantidad,
        precioUnitario: datos.precio,
        esExento: true,
      })),
    });
    await m.guardarDocumentoCompraYFinalizar(id, empresa, input, ctx, true);
    return id;
  }

  async function recibir(cantidad: number, precio: number, tc: number) {
    const pedido = await m.crearDocumentoCompra(empresa, { docTipo: "pedido", terceroId: proveedor } as never, ctx);
    await guardar(pedido.id, "pedido", { fecha: "2026-03-01", tc: 880, precio, cantidad });
    const [linea] = await lineasDe(pedido.id);
    const entrada = await m.traerDesdeDocumento(empresa, { documentoBaseId: pedido.id, docTipoDestino: "entrada_mercaderia", lineas: [{ lineaBaseId: linea!.id, cantidad }] }, ctx);
    return { id: entrada.id, contabilizar: () => guardar(entrada.id, "entrada_mercaderia", { fecha: "2026-03-02", tc, precio, cantidad, tipo: "EXT" }) };
  }

  async function facturar(entradaId: string, cantidad: number, precio: number, tc: number, folio: string) {
    const [linea] = await lineasDe(entradaId);
    const factura = await m.traerDesdeDocumento(empresa, { documentoBaseId: entradaId, docTipoDestino: "factura", tipoDocumentoId: tipoDoc.EXT, lineas: [{ lineaBaseId: linea!.id, cantidad }] }, ctx);
    return { id: factura.id, contabilizar: () => guardar(factura.id, "factura", { fecha: "2026-03-10", tc, precio, cantidad, folio, tipo: "EXT" }) };
  }

  const pagar = (documentoId: string, monto: number, tipoCambio: number, fecha = "2026-04-01") =>
    m.registrarPago(empresa, {
      tipo: "Efectuado",
      terceroId: proveedor,
      fechaPago: fecha,
      fechaContabilizacion: fecha,
      tipoCambio,
      medios: [{ metodoPagoId: metodoBanco, monto }],
      aplicaciones: [{ documentoId, monto }],
    }, ctx);

  test("recepción, factura y pago a tasas distintas", async () => {
    await m.conFirma(firma, async () => {
      // 100 USD recibidos a 900, facturados como 110 USD a 950 y pagados a 980.
      const entrada = await recibir(100, 1, 900);
      const recepcion = await delta(entrada.contabilizar);
      assert.deepEqual(recepcion.cambio, { existencias: 90000, grir: -90000 });
      const [stock] = await m.db.select().from(m.productoStock).where(eq(m.productoStock.productoId, producto));
      assert.equal(Number(stock!.costoPromedio), 900);

      const factura = await facturar(entrada.id, 100, 1.1, 950, "INV-1");
      const registro = await delta(factura.contabilizar);
      assert.deepEqual(registro.cambio, { grir: 90000, precio: 9500, cambio: 5000, proveedores: -104500 });

      const [abierto] = await m.listarDocumentosAbiertos(empresa, "Efectuado", proveedor);
      assert.equal(abierto!.monedaExtranjera, "USD");
      assert.equal(abierto!.saldo, 110);

      const pago = await delta(() => pagar(factura.id, 110, 980));
      assert.deepEqual(pago.cambio, { proveedores: 104500, cambio: 3300, banco: -107800 });
      const final = await saldos();
      assert.equal(final.grir, 0);
      assert.equal(final.proveedores, 0);
      assert.equal(final.existencias, 90000);

      const lineas = await m.db.select().from(m.asientosLineas).where(eq(m.asientosLineas.documentoReferenciaId, factura.id));
      const deProveedor = lineas.find((l) => l.cuentaId === cta.proveedores)!;
      assert.equal(deProveedor.monedaOrigenId, usd);
      assert.equal(Number(deProveedor.montoHaberOrigen), 110);
      const deGrir = lineas.find((l) => l.cuentaId === cta.grir)!;
      assert.equal(deGrir.monedaOrigenId, clp);
    });
  });

  test("facturas parciales, abono, nota de crédito y saldo final sin pesos sueltos", async () => {
    await m.conFirma(firma, async () => {
      const antes = await saldos();
      const entrada = await recibir(3, 33.33, 907.35);
      await entrada.contabilizar();
      const primera = await facturar(entrada.id, 1, 33.33, 951.77, "INV-2");
      await primera.contabilizar();
      const segunda = await facturar(entrada.id, 2, 33.33, 951.77, "INV-3");
      await segunda.contabilizar();
      assert.equal((await saldos()).grir, antes.grir, "GR-IR queda en cero tras facturar todo");

      await pagar(segunda.id, 10.01, 966.43);
      const nota = await m.crearDocumentoCompra(empresa, { docTipo: "nota_credito", terceroId: proveedor, tipoDocumentoId: tipoDoc["EXT-NC"], documentoBaseId: segunda.id } as never, ctx);
      // Se indica otra tasa: la nota usa igual la de su factura.
      await guardar(nota.id, "nota_credito", { fecha: "2026-03-20", tc: 999, precio: 5.55, cantidad: 1, folio: "NC-1", tipo: "EXT-NC", base: segunda.id, servicio: true });
      const [guardada] = await m.db.select().from(m.documentosCompra).where(eq(m.documentosCompra.id, nota.id));
      assert.equal(Number(guardada!.tipoCambio), 951.77);
      await pagar(segunda.id, 51.1, 940.02);
      assert.equal((await saldos()).proveedores, antes.proveedores - Math.round(33.33 * 951.77), "solo queda la primera factura");
      await pagar(primera.id, 33.33, 933.1);
      assert.equal((await saldos()).proveedores, antes.proveedores);

      // Todo asiento cuadra en pesos.
      const porAsiento = new Map<string, number>();
      for (const l of await m.db.select().from(m.asientosLineas)) {
        porAsiento.set(l.asientoId, (porAsiento.get(l.asientoId) ?? 0) + Number(l.montoDebeFuncional) - Number(l.montoHaberFuncional));
      }
      assert.deepEqual([...porAsiento.values()].filter((v) => v !== 0), []);
    });
  });

  test("las anulaciones devuelven los saldos en pesos sin dejar diferencias", async () => {
    await m.conFirma(firma, async () => {
      const antes = await saldos();
      const entrada = await recibir(3, 33.33, 907.35);
      await entrada.contabilizar();
      const recibido = await saldos();
      const factura = await facturar(entrada.id, 3, 33.33, 951.77, "INV-5");
      await factura.contabilizar();
      const facturado = await saldos();

      const abono = await pagar(factura.id, 10.01, 966.43);
      const cuenta = await m.cuentaCorrienteTercero(empresa, proveedor, "2026-12-31");
      assert.equal(cuenta!.anticiposPorPagar, 0);
      await m.anularPago(abono.pago.id, empresa, "Prueba", ctx);
      assert.deepEqual(await saldos(), facturado);

      const total = await pagar(factura.id, 99.99, 940.02);
      assert.equal((await saldos()).proveedores, antes.proveedores);
      await m.anularPago(total.pago.id, empresa, "Prueba", ctx);

      await m.anularDocumentoCompra(factura.id, empresa, "Prueba", "2026-04-02", ctx);
      assert.deepEqual(await saldos(), recibido);
      await m.anularDocumentoCompra(entrada.id, empresa, "Prueba", "2026-04-02", ctx);
      assert.deepEqual(await saldos(), antes);
    });
  });

  /** Orden → anticipo → recepción → factura sin contabilizar. */
  async function ordenConAnticipo(cantidad: number, precio: number, monto: number, moneda: string, tasas: { anticipo: number; recepcion: number }) {
    const pedido = await m.crearDocumentoCompra(empresa, { docTipo: "pedido", terceroId: proveedor } as never, ctx);
    await guardar(pedido.id, "pedido", { fecha: "2026-03-01", tc: moneda === clp ? 1 : 880, precio, cantidad, moneda });
    const anticipo = await m.crearAnticipoCompra(empresa, { pedidoId: pedido.id, monto, fecha: "2026-03-01", tipoCambio: moneda === clp ? null : tasas.anticipo }, ctx);
    const [linea] = await lineasDe(pedido.id);
    const entrada = await m.traerDesdeDocumento(empresa, { documentoBaseId: pedido.id, docTipoDestino: "entrada_mercaderia", lineas: [{ lineaBaseId: linea!.id, cantidad }] }, ctx);
    await guardar(entrada.id, "entrada_mercaderia", { fecha: "2026-03-02", tc: tasas.recepcion, precio, cantidad, tipo: "EXT", moneda });
    return { pedido, anticipo, entradaId: entrada.id };
  }

  const facturarCon = async (entradaId: string, cantidad: number, precio: number, tc: number, folio: string, anticipos: { anticipoId: string; monto: number }[], moneda = usd) => {
    const [linea] = await lineasDe(entradaId);
    const factura = await m.traerDesdeDocumento(empresa, { documentoBaseId: entradaId, docTipoDestino: "factura", tipoDocumentoId: tipoDoc.EXT, lineas: [{ lineaBaseId: linea!.id, cantidad }] }, ctx);
    return { id: factura.id, contabilizar: () => guardar(factura.id, "factura", { fecha: "2026-03-10", tc, precio, cantidad, folio, tipo: "EXT", anticipos, moneda }) };
  };

  test("anticipo en dólares: se paga, se descuenta y todo queda en cero", async () => {
    await m.conFirma(firma, async () => {
      const antes = await saldos();
      let anticipoId = "";
      const alta = await delta(async () => {
        const r = await ordenConAnticipo(100, 1, 50, usd, { anticipo: 920, recepcion: 900 });
        anticipoId = r.anticipo.id;
        return r;
      });
      const { entradaId, pedido } = alta.resultado;
      assert.deepEqual(alta.cambio, { anticipo: 46000, proveedores: -46000, existencias: 90000, grir: -90000 });
      // El anticipo no consume las cantidades de la orden.
      assert.deepEqual(await m.listarAnticiposDisponibles(empresa, proveedor, usd), [], "sin pagar no se puede descontar");

      const pago1 = await delta(() => pagar(anticipoId, 50, 930, "2026-03-05"));
      assert.deepEqual(pago1.cambio, { proveedores: 46000, cambio: 500, banco: -46500 });
      const [disponible] = await m.listarAnticiposDisponibles(empresa, proveedor, usd);
      assert.equal(disponible!.disponible, 50);
      await assert.rejects(m.crearAnticipoCompra(empresa, { pedidoId: pedido.id, monto: 51, fecha: "2026-03-01", tipoCambio: 920 }, ctx), /orden de compra abierta/);

      const factura = await facturarCon(entradaId, 100, 1.1, 950, "INV-A1", [{ anticipoId, monto: 50 }]);
      const registro = await delta(factura.contabilizar);
      assert.deepEqual(registro.cambio, { grir: 90000, precio: 9500, cambio: 3500, proveedores: -57000, anticipo: -46000 });
      const [abierto] = await m.listarDocumentosAbiertos(empresa, "Efectuado", proveedor);
      assert.equal(abierto!.saldo, 60);
      assert.equal((await m.cuentaCorrienteTercero(empresa, proveedor, "2026-12-31"))!.anticiposPorPagar, 0);

      // Aplicado: ni el pago del anticipo ni el anticipo se pueden anular.
      await assert.rejects(m.anularPago(pago1.resultado.pago.id, empresa, "Prueba", ctx), /anula primero la factura/);
      await assert.rejects(m.anularDocumentoCompra(anticipoId, empresa, "Prueba", "2026-04-02", ctx), /pagos aplicados|descontado/);

      const pago2 = await delta(() => pagar(factura.id, 60, 980));
      assert.deepEqual(pago2.cambio, { proveedores: 57000, cambio: 1800, banco: -58800 });
      const final = await saldos();
      for (const c of ["proveedores", "anticipo", "grir"] as const) assert.equal(final[c], antes[c], c);

      // Al anular la factura el anticipo vuelve a quedar disponible.
      await m.anularPago(pago2.resultado.pago.id, empresa, "Prueba", ctx);
      await m.anularDocumentoCompra(factura.id, empresa, "Prueba", "2026-04-02", ctx);
      assert.equal((await m.listarAnticiposDisponibles(empresa, proveedor, usd))[0]!.disponible, 50);
      await m.anularPago(pago1.resultado.pago.id, empresa, "Prueba", ctx);
      await m.anularDocumentoCompra(anticipoId, empresa, "Prueba", "2026-04-02", ctx);
      assert.equal((await saldos()).anticipo, antes.anticipo);
    });
  });

  test("anticipo repartido en dos facturas parciales, sin pesos sueltos", async () => {
    await m.conFirma(firma, async () => {
      const antes = await saldos();
      const { anticipo, entradaId } = await ordenConAnticipo(3, 33.33, 33.34, usd, { anticipo: 917.77, recepcion: 907.35 });
      await pagar(anticipo.id, 33.34, 923.11, "2026-03-05");
      const primera = await facturarCon(entradaId, 1, 33.33, 951.77, "INV-A2", [{ anticipoId: anticipo.id, monto: 11.11 }]);
      await primera.contabilizar();
      const segunda = await facturarCon(entradaId, 2, 33.33, 944.13, "INV-A3", [{ anticipoId: anticipo.id, monto: 22.23 }]);
      await segunda.contabilizar();
      assert.equal((await saldos()).anticipo, antes.anticipo);
      await pagar(primera.id, 22.22, 960.5);
      await pagar(segunda.id, 44.43, 939.9);
      const final = await saldos();
      for (const c of ["proveedores", "anticipo", "grir"] as const) assert.equal(final[c], antes[c], c);
    });
  });

  test("anticipo en pesos del 30 %, y no se descuenta más de lo pagado", async () => {
    await m.conFirma(firma, async () => {
      const antes = await saldos();
      const abierta = await m.crearDocumentoCompra(empresa, { docTipo: "pedido", terceroId: proveedor } as never, ctx);
      await guardar(abierta.id, "pedido", { fecha: "2026-03-01", tc: 1, precio: 100, cantidad: 1, moneda: clp });
      await m.crearAnticipoCompra(empresa, { pedidoId: abierta.id, monto: 60, fecha: "2026-03-01" }, ctx);
      await assert.rejects(m.crearAnticipoCompra(empresa, { pedidoId: abierta.id, monto: 41, fecha: "2026-03-01" }, ctx), /supera/);
      await assert.rejects(m.anularDocumentoCompra(abierta.id, empresa, "Prueba", "2026-04-02", ctx), /sigue activo/);
      const despues = await saldos();
      antes.proveedores = despues.proveedores;
      antes.anticipo = despues.anticipo;
      const { anticipo, entradaId } = await ordenConAnticipo(10, 1000, 3000, clp, { anticipo: 1, recepcion: 1 });
      await m.registrarPago(empresa, { tipo: "Efectuado", terceroId: proveedor, fechaPago: "2026-03-05", fechaContabilizacion: "2026-03-05", medios: [{ metodoPagoId: metodoBanco, monto: 1000 }], aplicaciones: [{ documentoId: anticipo.id, monto: 1000 }] }, ctx);
      const factura = await facturarCon(entradaId, 10, 1000, 1, "INV-A4", [{ anticipoId: anticipo.id, monto: 3000 }], clp);
      await assert.rejects(factura.contabilizar(), /solo se descuenta lo pagado/);
      await m.registrarPago(empresa, { tipo: "Efectuado", terceroId: proveedor, fechaPago: "2026-03-06", fechaContabilizacion: "2026-03-06", medios: [{ metodoPagoId: metodoBanco, monto: 2000 }], aplicaciones: [{ documentoId: anticipo.id, monto: 2000 }] }, ctx);
      await factura.contabilizar();
      const saldo = (await m.saldosDocumentos(m.db, empresa, "compra", [factura.id])).get(factura.id)!;
      assert.equal(saldo.saldo, 7000);
      const final = await saldos();
      assert.equal(final.anticipo, antes.anticipo);
      assert.equal(final.proveedores, antes.proveedores - 7000);
    });
  });

  test("avisa qué falta: anticipo, tasa y cuenta del proveedor", async () => {
    await m.conFirma(firma, async () => {
      const entrada = await recibir(10, 1, 900);
      await entrada.contabilizar();
      const factura = await facturar(entrada.id, 10, 1, 900, "INV-4");
      await m.db.update(m.terceros).set({ cuentaContableAsociadaId: null }).where(eq(m.terceros.id, proveedor));
      await assert.rejects(factura.contabilizar(), /Cualquiera/);
      await m.db.update(m.terceros).set({ cuentaContableAsociadaId: cta.proveedores }).where(eq(m.terceros.id, proveedor));
      await factura.contabilizar();
      await assert.rejects(pagar(factura.id, 10, 1), /tipo de cambio/);
      await assert.rejects(
        m.registrarPago(empresa, { tipo: "Efectuado", terceroId: proveedor, fechaPago: "2026-04-01", fechaContabilizacion: "2026-04-01", tipoCambio: 950, medios: [{ metodoPagoId: metodoBanco, monto: 15 }], aplicaciones: [{ documentoId: factura.id, monto: 10 }] }, ctx),
        /anticipos en moneda extranjera/,
      );
    });
  });

  test("carpeta de importación y DIN: costos, IVA crédito, pago y resumen", async () => {
    await m.conFirma(firma, async () => {
      const carpeta = await m.crearCarpetaImportacion(empresa, { descripcion: "Embarque 1", fechaApertura: "2026-05-02" }, ctx);
      assert.equal(carpeta.codigo, "IMP-2026-001");
      assert.equal(m.TIPOS_DTE_BANDEJA.has(914), false, "la DIN no entra por la bandeja del SII");
      const agente = (await m.crearTercero(empresa, { rut: "77111111-6", razonSocial: "Agente de Aduana", tipoTercero: "Proveedor" })).id;
      await m.db.update(m.terceros).set({ cuentaContableAsociadaId: cta.proveedores }).where(eq(m.terceros.id, agente));
      const din = { carpetaId: carpeta.id, terceroId: agente, folio: "3010-1", fecha: "2026-05-02", cif: 10000, derecho: 600, iva: 2014 };

      await assert.rejects(m.crearDin(empresa, din, ctx), /costos de importación/);
      await m.guardarReglaDeterminacion(empresa, { contexto: "compra", rol: "costos_importacion", cuentaId: cta.costos });
      await assert.rejects(m.crearDin(empresa, { ...din, carpetaId: "00000000-0000-4000-8000-0000000000ff" }, ctx), /no existe/);
      await assert.rejects(m.crearDin(empresa, { ...din, derecho: 0, iva: 0 }, ctx), /Indica el IVA/);

      const { resultado: doc, cambio } = await delta(() => m.crearDin(empresa, din, ctx));
      assert.deepEqual(cambio, { costos: 600, iva: 2014, proveedores: -2614 });
      assert.equal(Number(doc.montoTotal), 2614);
      await assert.rejects(m.crearDin(empresa, din, ctx), /ya está registrada/);

      const pago = await m.registrarPago(empresa, { tipo: "Efectuado", terceroId: agente, fechaPago: "2026-05-03", fechaContabilizacion: "2026-05-03", medios: [{ metodoPagoId: metodoBanco, monto: 2614 }], aplicaciones: [{ documentoId: doc.id, monto: 2614 }] }, ctx);
      await assert.rejects(m.anularDocumentoCompra(doc.id, empresa, "error", "2026-05-04", ctx), /pagos aplicados/);
      await m.anularPago(pago.pago.id, empresa, "error", ctx);
      await m.anularDocumentoCompra(doc.id, empresa, "error", "2026-05-04", ctx);
      const otra = await m.crearDin(empresa, { ...din, derecho: 650 }, ctx);
      assert.equal(otra.folio, "3010-1");

      // La orden puesta en la carpeta la heredan el anticipo, la entrada y la factura.
      const orden = await m.crearDocumentoCompra(empresa, { docTipo: "pedido", terceroId: proveedor } as never, ctx);
      await guardar(orden.id, "pedido", { fecha: "2026-05-05", tc: 900, precio: 10, cantidad: 10 });
      await m.asignarCarpetaDocumento(empresa, orden.id, carpeta.id, ctx);
      const anticipo = await m.crearAnticipoCompra(empresa, { pedidoId: orden.id, monto: 10, fecha: "2026-05-05", tipoCambio: 900 }, ctx);
      const entrada = await m.traerDesdeDocumento(empresa, { documentoBaseId: orden.id, docTipoDestino: "entrada_mercaderia", lineas: [{ lineaBaseId: (await lineasDe(orden.id))[0]!.id, cantidad: 10 }] }, ctx);
      await guardar(entrada.id, "entrada_mercaderia", { fecha: "2026-05-06", tc: 900, precio: 10, cantidad: 10, tipo: "EXT" });
      assert.equal(anticipo.carpetaId, carpeta.id);
      assert.equal(entrada.carpetaId, carpeta.id);

      const vista = (await m.obtenerCarpetaImportacion(empresa, carpeta.id))!;
      assert.equal(vista.resumen.mercaderia, 90000);
      assert.equal(vista.resumen.costos, 650);
      assert.equal(vista.resumen.ivaImportacion, 2014);
      assert.equal(vista.resumen.total, 90650);

      // Sacar y volver a poner la orden arrastra lo que quedó suelto.
      for (const d of vista.documentos.filter((d) => d.docTipo !== "din" && d.estado !== "anulado")) {
        await m.asignarCarpetaDocumento(empresa, d.id, null, ctx);
      }
      assert.equal(await m.asignarCarpetaDocumento(empresa, entrada.id, carpeta.id, ctx), 3);

      await m.cambiarEstadoCarpeta(empresa, carpeta.id, "cerrada", ctx);
      await assert.rejects(m.asignarCarpetaDocumento(empresa, orden.id, null, ctx), /cerrada/);
      await assert.rejects(m.crearDin(empresa, { ...din, folio: "3010-2" }, ctx), /cerrada/);
    });
  });

  test("precio de entrega: reparte al inventario y a costo de venta, con sus guardas", async () => {
    await m.conFirma(firma, async () => {
      await m.db.delete(m.reglasDeterminacionCuenta).where(and(eq(m.reglasDeterminacionCuenta.empresaId, empresa), eq(m.reglasDeterminacionCuenta.rol, "costo_venta")));
      await m.guardarReglaDeterminacion(empresa, { contexto: "venta", rol: "costo_venta", cuentaId: cta.gasto });
      const [{ grupoId }] = await m.db.select({ grupoId: m.productos.grupoId }).from(m.productos).where(eq(m.productos.id, producto)) as [{ grupoId: string }];
      const nuevoProducto = async (nombre: string, peso?: number) =>
        (await m.crearProducto(empresa, crearProductoSchema.parse({ nombre, grupoId, esCompra: true, esInventario: true, peso }))).id;
      const a = await nuevoProducto("Pieza A", 1);
      const b = await nuevoProducto("Pieza B");
      const agente = (await m.crearTercero(empresa, { rut: "77222222-2", razonSocial: "Fletes", tipoTercero: "Proveedor" })).id;
      await m.db.update(m.terceros).set({ cuentaContableAsociadaId: cta.proveedores }).where(eq(m.terceros.id, agente));

      const carpeta = await m.crearCarpetaImportacion(empresa, { descripcion: "Reparto", fechaApertura: "2026-06-01" }, ctx);
      const din = await m.crearDin(empresa, { carpetaId: carpeta.id, terceroId: agente, folio: "4000", fecha: "2026-06-01", derecho: 600, iva: 100 }, ctx);
      const din2 = await m.crearDin(empresa, { carpetaId: carpeta.id, terceroId: agente, folio: "4001", fecha: "2026-06-01", otros: 800, iva: 0 }, ctx);

      // A: 10 un. a 100 pesos; B: 30 un. a 100 pesos (valor 1.000 y 3.000).
      const recibir = async (productoId: string, cantidad: number) => {
        const orden = await m.crearDocumentoCompra(empresa, { docTipo: "pedido", terceroId: proveedor } as never, ctx);
        const entradaLinea = { glosa: "Pieza", productoId, cuentaImputacionId: cta.existencias, cantidad, precioUnitario: 100, esExento: true };
        const base = { modalidad: "Artículo", terceroId: proveedor, fechaEmision: "2026-06-02", fechaVencimiento: "2026-06-02", fechaContabilizacion: "2026-06-02", monedaId: clp, tipoCambio: 1, lineas: [entradaLinea] };
        await m.guardarDocumentoCompraYFinalizar(orden.id, empresa, guardarDocumentoCompraSchema.parse({ ...base, docTipo: "pedido", tipoDocumentoId: null }), ctx, true);
        await m.asignarCarpetaDocumento(empresa, orden.id, carpeta.id, ctx);
        const entrada = await m.traerDesdeDocumento(empresa, { documentoBaseId: orden.id, docTipoDestino: "entrada_mercaderia", lineas: [{ lineaBaseId: (await lineasDe(orden.id))[0]!.id, cantidad }] }, ctx);
        await m.guardarDocumentoCompraYFinalizar(entrada.id, empresa, guardarDocumentoCompraSchema.parse({ ...base, docTipo: "entrada_mercaderia", tipoDocumentoId: tipoDoc.EXT }), ctx, true);
        return entrada.id;
      };
      const entradaA = await recibir(a, 10);
      await recibir(b, 30);
      const stock = async (id: string) => (await m.obtenerStock(m.db, empresa, id))!;
      // Se venden 4 de las 10 piezas A antes del reparto.
      await m.db.transaction(async (tx) => m.aplicarSalidaStock(tx, empresa, a, { almacenId: (await m.resolverAlmacen(tx, empresa, null)).id, cantidad: 4, fecha: "2026-06-03", origenTabla: "documentos_venta", origenId: "00000000-0000-4000-8000-00000000000a" }));

      const reparto = { carpetaId: carpeta.id, fecha: "2026-06-04", criterio: "valor" as const, documentoIds: [din.id, din2.id] };
      await assert.rejects(m.crearPrecioEntrega(empresa, { ...reparto, criterio: "peso" }, ctx), /Falta el peso del producto/);
      // La venta es del día 3: repartir con fecha anterior descuadraría el kardex.
      await assert.rejects(m.crearPrecioEntrega(empresa, { ...reparto, fecha: "2026-06-02" }, ctx), /anterior al último movimiento/);
      const previa = await m.vistaPreviaPrecioEntrega(empresa, reparto);
      assert.equal(previa.total, 1400);
      assert.deepEqual(previa.lineas.map((l) => [l.asignado, l.aExistencias, l.aCostoVenta]), [[350, 210, 140], [1050, 1050, 0]]);

      const { resultado: pe, cambio } = await delta(() => m.crearPrecioEntrega(empresa, reparto, ctx));
      assert.deepEqual(cambio, { existencias: 1260, gasto: 140, costos: -1400 });
      assert.equal((await stock(a)).costoPromedio, 135);
      assert.equal((await stock(b)).costoPromedio, 135);
      await assert.rejects(m.crearPrecioEntrega(empresa, reparto, ctx), /ya se repartió/);
      const vista = (await m.obtenerCarpetaImportacion(empresa, carpeta.id))!;
      assert.equal(vista.resumen.distribuido, 1400);
      assert.equal(vista.resumen.porDistribuir, 0);
      await assert.rejects(m.anularDocumentoCompra(din.id, empresa, "x", "2026-06-05", ctx), /anula primero ese reparto/);
      await assert.rejects(m.anularDocumentoCompra(entradaA, empresa, "x", "2026-06-05", ctx), /anula primero ese reparto/);
      await assert.rejects(m.asignarCarpetaDocumento(empresa, din.id, null, ctx), /anula primero ese reparto/);

      const [reparto1] = await m.db.select().from(m.preciosEntrega).where(eq(m.preciosEntrega.id, pe.id));
      await rechazaPorConciliado(reparto1!.asientoId!, () => m.anularPrecioEntrega(empresa, pe.id, "2026-06-05", ctx));

      const reversa = await delta(() => m.anularPrecioEntrega(empresa, pe.id, "2026-06-05", ctx));
      assert.deepEqual(reversa.cambio, { existencias: -1260, gasto: -140, costos: 1400 });
      assert.equal((await stock(a)).costoPromedio, 100);
      assert.equal((await stock(b)).costoPromedio, 100);

      // Liberados los costos, se reparten por cantidad y después se deshace todo hasta la entrada.
      const otra = await m.crearPrecioEntrega(empresa, { ...reparto, criterio: "cantidad", documentoIds: [din.id] }, ctx);
      assert.equal(Number(otra.montoTotal), 600);
      const flete = await m.crearPrecioEntrega(empresa, { ...reparto, documentoIds: [din2.id] }, ctx);
      await assert.rejects(m.anularPrecioEntrega(empresa, otra.id, "2026-06-06", ctx), /movimientos de stock posteriores/);
      await m.anularPrecioEntrega(empresa, flete.id, "2026-06-06", ctx);
      await m.anularPrecioEntrega(empresa, otra.id, "2026-06-06", ctx);
      // Los repartos anulados no impiden anular la recepción más reciente.
      const entradaB = (await m.obtenerCarpetaImportacion(empresa, carpeta.id))!.documentos.filter((d) => d.docTipo === "entrada_mercaderia").find((d) => d.id !== entradaA)!;
      await m.anularDocumentoCompra(entradaB.id, empresa, "x", "2026-06-07", ctx);
      assert.equal((await stock(b)).cantidad, 0);
    });
  });

  // ── Correcciones de la revisión del 12-12-2026 ───────────────────────────

  /** Toma un bloqueo en otra conexión, lanza la operación y confirma que espera por él. */
  async function mientrasBloqueado(sentencia: string, valores: unknown[], operaciones: () => Promise<unknown>[]) {
    const [fila] = await m.dbPlataforma.select().from(m.plataforma.firmasContables).where(eq(m.plataforma.firmasContables.id, firma));
    const url = new URL(process.env.FIRMAS_DATABASE_URL!);
    url.pathname = `/${(fila as { baseDatos: string }).baseDatos}`;
    const otro = new pg.Client({ connectionString: url.toString() });
    await otro.connect();
    try {
      await otro.query("begin");
      assert.ok((await otro.query(sentencia, valores)).rowCount, "no encontró la fila a bloquear");
      let terminadas = 0;
      const enCurso = operaciones().map((p) => p.finally(() => terminadas++));
      const resultados = Promise.allSettled(enCurso);
      await new Promise((r) => setTimeout(r, 700));
      const esperando = terminadas === 0;
      await otro.query("commit");
      return { esperando, resultados: await resultados };
    } finally {
      await otro.end();
    }
  }

  /** El candado que toma toda operación contable o de stock de la empresa. */
  const CANDADO = "select pg_advisory_xact_lock(hashtextextended($1, 0))";
  const candado = () => [`operaciones:${empresa}`];

  const proveedorLocal = async (rut: string, nombre: string) => {
    const id = (await m.crearTercero(empresa, { rut, razonSocial: nombre, tipoTercero: "Proveedor" })).id;
    await m.db.update(m.terceros).set({ cuentaContableAsociadaId: cta.proveedores }).where(eq(m.terceros.id, id));
    return id;
  };

  /** Documento de servicio en pesos con una sola línea, ya contabilizado. */
  async function servicio(datos: { docTipo: "factura" | "nota_credito"; tercero: string; folio: string; fecha: string; monto: number; cuenta: string; base?: string; carpeta?: string; tipo?: string; impuestoId?: string }) {
    const tipoDocumentoId = tipoDoc[datos.tipo ?? (datos.docTipo === "factura" ? "33" : "61")];
    const doc = await m.crearDocumentoCompra(empresa, { docTipo: datos.docTipo, terceroId: datos.tercero, tipoDocumentoId, documentoBaseId: datos.base } as never, ctx);
    if (datos.carpeta) await m.asignarCarpetaDocumento(empresa, doc.id, datos.carpeta, ctx);
    await m.guardarDocumentoCompraYFinalizar(doc.id, empresa, guardarDocumentoCompraSchema.parse({
      docTipo: datos.docTipo, modalidad: "Servicio", terceroId: datos.tercero, tipoDocumentoId, folio: datos.folio,
      fechaEmision: datos.fecha, fechaVencimiento: datos.fecha, fechaContabilizacion: datos.fecha, monedaId: clp, tipoCambio: 1,
      documentoBaseId: datos.base ?? null,
      lineas: [{ glosa: "Servicio", cuentaImputacionId: datos.cuenta, cantidad: 1, precioUnitario: datos.monto, esExento: !datos.impuestoId, impuestoId: datos.impuestoId ?? null }],
    }), ctx, true);
    return doc.id;
  }

  test("nota de crédito extranjera mayor que el saldo: no inventa diferencia de cambio", async () => {
    await m.conFirma(firma, async () => {
      const entrada = await recibir(100, 1, 950);
      await entrada.contabilizar();
      const factura = await facturar(entrada.id, 100, 1, 950, "INV-R1");
      await factura.contabilizar();
      await pagar(factura.id, 80, 950);
      const nota = await m.crearDocumentoCompra(empresa, { docTipo: "nota_credito", terceroId: proveedor, tipoDocumentoId: tipoDoc["EXT-NC"], documentoBaseId: factura.id } as never, ctx);
      const { cambio } = await delta(() => guardar(nota.id, "nota_credito", { fecha: "2026-03-20", tc: 950, precio: 50, cantidad: 1, folio: "NC-R1", tipo: "EXT-NC", base: factura.id, servicio: true }));
      assert.deepEqual(cambio, { gasto: -47500, proveedores: 47500 });
    });
  });

  test("un documento de proveedor extranjero no admite IVA crédito", async () => {
    await m.conFirma(firma, async () => {
      const [iva] = await m.db.select().from(m.impuestos).where(and(eq(m.impuestos.empresaId, empresa), eq(m.impuestos.tipo, "IVA Crédito")));
      await assert.rejects(
        servicio({ docTipo: "factura", tercero: proveedor, folio: "INV-R3", fecha: "2026-03-10", monto: 1000, cuenta: cta.gasto, tipo: "EXT", impuestoId: iva!.id }),
        /no lleva IVA/,
      );
    });
  });

  test("una factura no descuenta un anticipo pagado después de su fecha", async () => {
    await m.conFirma(firma, async () => {
      const { anticipo, entradaId } = await ordenConAnticipo(10, 100, 300, clp, { anticipo: 1, recepcion: 1 });
      await m.registrarPago(empresa, { tipo: "Efectuado", terceroId: proveedor, fechaPago: "2026-04-01", fechaContabilizacion: "2026-04-01", medios: [{ metodoPagoId: metodoBanco, monto: 300 }], aplicaciones: [{ documentoId: anticipo.id, monto: 300 }] }, ctx);
      const factura = await facturarCon(entradaId, 10, 100, 1, "INV-R10", [{ anticipoId: anticipo.id, monto: 300 }], clp);
      await assert.rejects(factura.contabilizar(), /pagado a la fecha/);
    });
  });

  test("anular el pago de un anticipo espera a quien lo está descontando", async () => {
    await m.conFirma(firma, async () => {
      const { anticipo } = await ordenConAnticipo(10, 100, 300, clp, { anticipo: 1, recepcion: 1 });
      const { pago } = await m.registrarPago(empresa, { tipo: "Efectuado", terceroId: proveedor, fechaPago: "2026-03-05", fechaContabilizacion: "2026-03-05", medios: [{ metodoPagoId: metodoBanco, monto: 300 }], aplicaciones: [{ documentoId: anticipo.id, monto: 300 }] }, ctx);
      const r = await mientrasBloqueado(CANDADO, candado(), () => [m.anularPago(pago.id, empresa, "Prueba", ctx)]);
      assert.ok(r.esperando, "anuló sin esperar su turno");
      assert.equal(r.resultados[0]!.status, "fulfilled");
    });
  });

  test("dos altas simultáneas de la misma DIN: queda una sola", async () => {
    await m.conFirma(firma, async () => {
      await m.guardarReglaDeterminacion(empresa, { contexto: "compra", rol: "costos_importacion", cuentaId: cta.costos });
      const uno = await proveedorLocal("76111111-6", "Aduana Uno");
      const dos = await proveedorLocal("76222222-1", "Aduana Dos");
      const din = { folio: "9000", fecha: "2026-05-02", derecho: 100, iva: 0 };
      const r = await mientrasBloqueado(
        "select 1 from series_numeracion where empresa_id = $1 and ambito = 'compra' and clave = 'din' for update",
        [empresa],
        () => [m.crearDin(empresa, { ...din, terceroId: uno }, ctx), m.crearDin(empresa, { ...din, terceroId: dos }, ctx)],
      );
      assert.deepEqual(r.resultados.map((x) => x.status).sort(), ["fulfilled", "rejected"]);
      assert.match(String((r.resultados.find((x) => x.status === "rejected") as PromiseRejectedResult).reason), /ya está registrada/);
    });
  });

  test("anular una DIN espera al reparto que tiene tomada la carpeta", async () => {
    await m.conFirma(firma, async () => {
      const carpeta = await m.crearCarpetaImportacion(empresa, { descripcion: "Bloqueo", fechaApertura: "2026-05-02" }, ctx);
      const agente = await proveedorLocal("76333333-7", "Aduana Tres");
      const din = await m.crearDin(empresa, { carpetaId: carpeta.id, terceroId: agente, folio: "9100", fecha: "2026-05-02", derecho: 100, iva: 0 }, ctx);
      const r = await mientrasBloqueado(CANDADO, candado(), () => [m.anularDocumentoCompra(din.id, empresa, "x", "2026-05-03", ctx), m.asignarCarpetaDocumento(empresa, din.id, null, ctx)]);
      assert.ok(r.esperando, "no esperó su turno");
    });
  });

  /** Carpeta con una pieza recibida en pesos (10 unidades a 100) en la fecha indicada. */
  async function carpetaConRecepcion(descripcion: string, fecha: string) {
    const carpeta = await m.crearCarpetaImportacion(empresa, { descripcion, fechaApertura: fecha }, ctx);
    return { carpeta, pieza: await recibirEnCarpeta(carpeta.id, descripcion, fecha) };
  }

  async function recibirEnCarpeta(carpetaId: string, descripcion: string, fecha: string) {
    const [{ grupoId }] = await m.db.select({ grupoId: m.productos.grupoId }).from(m.productos).where(eq(m.productos.id, producto)) as [{ grupoId: string }];
    const pieza = (await m.crearProducto(empresa, crearProductoSchema.parse({ nombre: descripcion, grupoId, esCompra: true, esInventario: true }))).id;
    const base = {
      modalidad: "Artículo", terceroId: proveedor, fechaEmision: fecha, fechaVencimiento: fecha, fechaContabilizacion: fecha, monedaId: clp, tipoCambio: 1,
      lineas: [{ glosa: "Pieza", productoId: pieza, cuentaImputacionId: cta.existencias, cantidad: 10, precioUnitario: 100, esExento: true }],
    };
    const orden = await m.crearDocumentoCompra(empresa, { docTipo: "pedido", terceroId: proveedor } as never, ctx);
    await m.guardarDocumentoCompraYFinalizar(orden.id, empresa, guardarDocumentoCompraSchema.parse({ ...base, docTipo: "pedido", tipoDocumentoId: null }), ctx, true);
    await m.asignarCarpetaDocumento(empresa, orden.id, carpetaId, ctx);
    const entrada = await m.traerDesdeDocumento(empresa, { documentoBaseId: orden.id, docTipoDestino: "entrada_mercaderia", lineas: [{ lineaBaseId: (await lineasDe(orden.id))[0]!.id, cantidad: 10 }] }, ctx);
    await m.guardarDocumentoCompraYFinalizar(entrada.id, empresa, guardarDocumentoCompraSchema.parse({ ...base, docTipo: "entrada_mercaderia", tipoDocumentoId: tipoDoc.EXT }), ctx, true);
    return pieza;
  }

  test("el precio de entrega no se fecha antes del costo que reparte", async () => {
    await m.conFirma(firma, async () => {
      const { carpeta } = await carpetaConRecepcion("Fechas", "2026-07-10");
      const agente = await proveedorLocal("76444444-2", "Aduana Cuatro");
      const din = await m.crearDin(empresa, { carpetaId: carpeta.id, terceroId: agente, folio: "9200", fecha: "2026-07-20", derecho: 100, iva: 0 }, ctx);
      await assert.rejects(
        m.crearPrecioEntrega(empresa, { carpetaId: carpeta.id, fecha: "2026-07-15", criterio: "valor", documentoIds: [din.id] }, ctx),
        /anterior a los costos/,
      );
    });
  });

  test("una nota de crédito de flete posterior al reparto se descuenta del inventario", async () => {
    await m.conFirma(firma, async () => {
      const { carpeta, pieza } = await carpetaConRecepcion("Flete rebajado", "2026-08-01");
      const fletes = await proveedorLocal("76555555-8", "Fletes Cinco");
      const factura = await servicio({ docTipo: "factura", tercero: fletes, folio: "F-1", fecha: "2026-08-02", monto: 100, cuenta: cta.costos, carpeta: carpeta.id });
      const reparto = { carpetaId: carpeta.id, fecha: "2026-08-03", criterio: "valor" as const };
      await m.crearPrecioEntrega(empresa, { ...reparto, documentoIds: [factura] }, ctx);
      const nota = await servicio({ docTipo: "nota_credito", tercero: fletes, folio: "NC-F", fecha: "2026-08-04", monto: 40, cuenta: cta.costos, base: factura, carpeta: carpeta.id });
      const { resultado: pe, cambio } = await delta(() => m.crearPrecioEntrega(empresa, { ...reparto, fecha: "2026-08-05", documentoIds: [nota] }, ctx));
      assert.deepEqual(cambio, { existencias: -40, costos: 40 });
      assert.equal((await m.obtenerStock(m.db, empresa, pieza))!.costoPromedio, 106);
      assert.equal((await m.obtenerCarpetaImportacion(empresa, carpeta.id))!.resumen.porDistribuir, 0);
      await m.anularPrecioEntrega(empresa, pe.id, "2026-08-06", ctx);
      assert.equal((await m.obtenerStock(m.db, empresa, pieza))!.costoPromedio, 110);
    });
  });

  const nuevaCuenta = async (codigoCuenta: string, cambios: Record<string, unknown>) => {
    const [modelo] = await m.db.select().from(m.planCuentas).where(and(eq(m.planCuentas.empresaId, empresa), eq(m.planCuentas.codigoCuenta, "2.1.1")));
    const { id: _id, createdAt: _c, updatedAt: _u, ...resto } = modelo!;
    return (await m.db.insert(m.planCuentas).values({ ...resto, codigoCuenta, nombreCuenta: codigoCuenta, ...cambios } as never).returning())[0]!.id;
  };

  const pagarEnPesos = (anticipoId: string, monto: number, fecha: string) =>
    m.registrarPago(empresa, { tipo: "Efectuado", terceroId: proveedor, fechaPago: fecha, fechaContabilizacion: fecha, medios: [{ metodoPagoId: metodoBanco, monto }], aplicaciones: [{ documentoId: anticipoId, monto }] }, ctx);

  test("el pago que respalda un anticipo a la fecha de la factura no se anula, ni la factura se adelanta", async () => {
    await m.conFirma(firma, async () => {
      const { anticipo, entradaId } = await ordenConAnticipo(10, 100, 300, clp, { anticipo: 1, recepcion: 1 });
      const primero = await pagarEnPesos(anticipo.id, 150, "2026-03-05");
      await pagarEnPesos(anticipo.id, 150, "2026-04-01");
      const factura = await facturarCon(entradaId, 10, 100, 1, "INV-R8", [{ anticipoId: anticipo.id, monto: 150 }], clp);
      await factura.contabilizar();
      await assert.rejects(m.anularPago(primero.pago.id, empresa, "x", ctx), /anula primero la factura/);
      await assert.rejects(
        m.actualizarFechasDocumentoCompra(factura.id, empresa, { fechaVencimiento: "2026-03-10", fechaContabilizacion: "2026-03-02" }, ctx),
        /anticipo/,
      );
    });
  });

  test("lo pagado a cuenta se aplica después a un anticipo; si ya se descontó, no se puede quitar", async () => {
    await m.conFirma(firma, async () => {
      const { anticipo, entradaId } = await ordenConAnticipo(10, 100, 300, clp, { anticipo: 1, recepcion: 1 });
      const { pago } = await m.registrarPago(empresa, { tipo: "Efectuado", terceroId: proveedor, fechaPago: "2026-03-05", fechaContabilizacion: "2026-03-05", medios: [{ metodoPagoId: metodoBanco, monto: 300 }], aplicaciones: [] }, ctx);
      await m.aplicarSaldoPago(empresa, pago.id, [{ documentoId: anticipo.id, monto: 300 }], ctx);
      const factura = await facturarCon(entradaId, 10, 100, 1, "INV-AP1", [{ anticipoId: anticipo.id, monto: 300 }], clp);
      await factura.contabilizar();
      await assert.rejects(m.quitarAplicacionPago(empresa, pago.id, anticipo.id, ctx), /anula primero la factura/);
      await assert.rejects(m.anularPago(pago.id, empresa, "x", ctx), /anula primero la factura/);
    });
  });

  test("un costo ya repartido no cambia de fecha", async () => {
    await m.conFirma(firma, async () => {
      const { carpeta } = await carpetaConRecepcion("Fecha movida", "2026-07-10");
      const fletes = await proveedorLocal("76666666-4", "Fletes Seis");
      const factura = await servicio({ docTipo: "factura", tercero: fletes, folio: "F-9", fecha: "2026-07-25", monto: 100, cuenta: cta.costos, carpeta: carpeta.id });
      await m.crearPrecioEntrega(empresa, { carpetaId: carpeta.id, fecha: "2026-07-26", criterio: "valor", documentoIds: [factura] }, ctx);
      await assert.rejects(
        m.actualizarFechasDocumentoCompra(factura, empresa, { fechaVencimiento: "2026-07-30", fechaContabilizacion: "2026-07-30" }, ctx),
        /precio de entrega/,
      );
    });
  });

  test("un borrador extranjero guardado con IVA no se contabiliza", async () => {
    await m.conFirma(firma, async () => {
      const tipoDocumentoId = tipoDoc.EXT;
      const doc = await m.crearDocumentoCompra(empresa, { docTipo: "factura", terceroId: proveedor, tipoDocumentoId } as never, ctx);
      await m.guardarDocumentoCompra(doc.id, empresa, guardarDocumentoCompraSchema.parse({
        docTipo: "factura", modalidad: "Servicio", terceroId: proveedor, tipoDocumentoId, folio: "INV-R11",
        fechaEmision: "2026-03-10", fechaVencimiento: "2026-03-10", fechaContabilizacion: "2026-03-10", monedaId: clp, tipoCambio: 1,
        lineas: [{ glosa: "Servicio", cuentaImputacionId: cta.gasto, cantidad: 1, precioUnitario: 1000, esExento: true }],
      }), ctx);
      const [iva] = await m.db.select().from(m.impuestos).where(and(eq(m.impuestos.empresaId, empresa), eq(m.impuestos.tipo, "IVA Crédito")));
      await m.db.update(m.documentosCompraLineas).set({ impuestoId: iva!.id, esExento: false, montoImpuesto: "190" }).where(eq(m.documentosCompraLineas.documentoCompraId, doc.id));
      await assert.rejects(m.contabilizarDocumentoCompra(doc.id, empresa, ctx), /no lleva IVA/);
    });
  });

  test("la rebaja de un flete vuelve a las mismas mercaderías que lo recibieron", async () => {
    await m.conFirma(firma, async () => {
      const { carpeta, pieza } = await carpetaConRecepcion("Rebaja propia", "2026-08-10");
      const fletes = await proveedorLocal("76777777-K", "Fletes Siete");
      const factura = await servicio({ docTipo: "factura", tercero: fletes, folio: "F-7", fecha: "2026-08-11", monto: 100, cuenta: cta.costos, carpeta: carpeta.id });
      const reparto = { carpetaId: carpeta.id, criterio: "valor" as const };
      await m.crearPrecioEntrega(empresa, { ...reparto, fecha: "2026-08-12", documentoIds: [factura] }, ctx);
      const posterior = await recibirEnCarpeta(carpeta.id, "Llegó después", "2026-08-13");
      const nota = await servicio({ docTipo: "nota_credito", tercero: fletes, folio: "NC-7", fecha: "2026-08-14", monto: 100, cuenta: cta.costos, base: factura, carpeta: carpeta.id });
      await m.crearPrecioEntrega(empresa, { ...reparto, fecha: "2026-08-15", documentoIds: [nota] }, ctx);
      const costo = async (id: string) => (await m.obtenerStock(m.db, empresa, id))!.costoPromedio;
      assert.equal(await costo(pieza), 100);
      assert.equal(await costo(posterior), 100);
    });
  });

  test("venta en dólares: el costo del asiento es el del kardex, sin multiplicarlo por la tasa", async () => {
    await m.conFirma(firma, async () => {
      const { pieza } = await carpetaConRecepcion("Venta en dólares", "2026-09-01");
      const [{ grupoId }] = await m.db.select({ grupoId: m.productos.grupoId }).from(m.productos).where(eq(m.productos.id, pieza)) as [{ grupoId: string }];
      const existencias = await nuevaCuenta("V.3", { clase: "Activo", tipoCuenta: "Otra", modoMoneda: "Cualquiera" });
      const costoVenta = await nuevaCuenta("V.4", { clase: "Costos y Gastos", tipoCuenta: "Otra", modoMoneda: "Cualquiera" });
      await m.db.update(m.productosGrupos).set({ cuentaInventarioDefaultId: existencias, cuentaCostoVentaDefaultId: costoVenta }).where(eq(m.productosGrupos.id, grupoId));
      await m.db.update(m.productos).set({ esVenta: true }).where(eq(m.productos.id, pieza));
      const porCobrar = await nuevaCuenta("V.1", { clase: "Activo", tipoCuenta: "Cliente", modoMoneda: "Cualquiera" });
      const ingreso = await nuevaCuenta("V.2", { clase: "Ingresos", tipoCuenta: "Otra", modoMoneda: "Cualquiera" });
      const cliente = (await m.crearTercero(empresa, { rut: "79333333-1", razonSocial: "Cliente", tipoTercero: "Cliente" })).id;
      await m.db.update(m.terceros).set({ cuentaContableAsociadaId: porCobrar }).where(eq(m.terceros.id, cliente));
      let folio = 0;
      /** Vende una unidad en dólares y devuelve las líneas de costo y existencias del asiento. */
      const vender = async () => {
        const { docId } = await m.crearYGuardarDocumentoVenta(empresa, "Factura", guardarDocumentoVentaSchema.parse({
          terceroId: cliente, tipoDocumentoId: tipoDoc["34"], folio: String(++folio), fechaEmision: "2026-09-02", fechaVencimiento: "2026-09-02", fechaContabilizacion: "2026-09-02",
          monedaId: usd, tipoCambio: 950, lineas: [{ productoId: pieza, cuentaIngresoId: ingreso, cantidad: 1, precioUnitario: 5, esExento: true }],
        }), ctx, true);
        const [doc] = await m.db.select().from(m.documentosVenta).where(eq(m.documentosVenta.id, docId));
        const lineas = await m.db.select().from(m.asientosLineas).where(eq(m.asientosLineas.asientoId, doc!.asientoId!));
        return [costoVenta, existencias].map((id) => lineas.find((l) => l.cuentaId === id)!);
      };
      const [costo, salida] = await vender();
      assert.deepEqual([Number(costo!.montoDebeFuncional), Number(salida!.montoHaberFuncional)], [100, 100]);
      assert.equal(costo!.monedaOrigenId, usd);
      assert.equal(Number(costo!.montoDebeOrigen), 0.1053);

      // Un costo que en dólares redondea a cero no se pierde.
      await m.db.update(m.productoStock).set({ costoPromedio: "0.01" }).where(eq(m.productoStock.productoId, pieza));
      const [minimo] = await vender();
      assert.equal(Number(minimo!.montoDebeFuncional), 0.01);

      // Con su asiento conciliado, ni la fecha de la venta ni una baja de activo fijo se tocan.
      const [venta] = await m.db.select().from(m.documentosVenta).where(eq(m.documentosVenta.folio, "1"));
      await rechazaPorConciliado(venta!.asientoId!, () =>
        m.actualizarFechasDocumentoVenta(venta!.id, empresa, { fechaVencimiento: "2026-09-30", fechaContabilizacion: "2026-09-03" }, ctx));
      const [baja] = await m.db.insert(m.activosFijosDocumentos)
        .values({ empresaId: empresa, numero: 1, anio: 2026, tipoDoc: "BAJA_CAST", estado: "contabilizado", fecha: "2026-09-02", asientoId: venta!.asientoId })
        .returning();
      await rechazaPorConciliado(venta!.asientoId!, () => m.anularDocumentoActivoFijo(baja!.id, empresa, { motivo: "x" } as never, ctx));
      await m.db.insert(m.cierresEjercicio).values({ empresaId: empresa, anio: 2026, cuentaResultadoId: ingreso, montoResultado: "0", estado: "contabilizado", asientoId: venta!.asientoId });
      await rechazaPorConciliado(venta!.asientoId!, () => m.reabrirEjercicio(empresa, 2026, "x", ctx));
      await m.db.delete(m.cierresEjercicio).where(eq(m.cierresEjercicio.empresaId, empresa));
    });
  });

  test("un descubierto antiguo no permite quitar el respaldo de otra factura, ni impide moverla", async () => {
    await m.conFirma(firma, async () => {
      const { anticipo, entradaId } = await ordenConAnticipo(10, 100, 300, clp, { anticipo: 1, recepcion: 1 });
      const viejo = await pagarEnPesos(anticipo.id, 100, "2026-03-05");
      const primera = await facturarCon(entradaId, 5, 100, 1, "INV-R20", [{ anticipoId: anticipo.id, monto: 100 }], clp);
      await primera.contabilizar();
      // Así pudo quedar antes de la corrección: el pago es posterior a la factura que lo descontó.
      await m.db.update(m.pagos).set({ fechaContabilizacion: "2026-03-20" }).where(eq(m.pagos.id, viejo.pago.id));
      const nuevo = await pagarEnPesos(anticipo.id, 100, "2026-03-20");
      const segunda = await facturarCon(entradaId, 5, 100, 1, "INV-R21", [{ anticipoId: anticipo.id, monto: 100 }], clp);
      await m.db.update(m.documentosCompra).set({ fechaContabilizacion: "2026-03-30" }).where(eq(m.documentosCompra.id, segunda.id));
      await guardar(segunda.id, "factura", { fecha: "2026-03-30", tc: 1, precio: 100, cantidad: 5, folio: "INV-R21", tipo: "EXT", anticipos: [{ anticipoId: anticipo.id, monto: 100 }], moneda: clp });

      await assert.rejects(m.anularPago(nuevo.pago.id, empresa, "x", ctx), /anula primero la factura/);
      const mover = () => m.actualizarFechasDocumentoCompra(segunda.id, empresa, { fechaVencimiento: "2026-03-31", fechaContabilizacion: "2026-03-31" }, ctx);
      const [factura] = await m.db.select().from(m.documentosCompra).where(eq(m.documentosCompra.id, segunda.id));
      await rechazaPorConciliado(factura!.asientoId!, mover);
      await mover();
    });
  });

  test("la rebaja sigue el reparto original aunque ese reparto tuviera otros ajustes", async () => {
    await m.conFirma(firma, async () => {
      const { carpeta, pieza } = await carpetaConRecepcion("Rebaja mixta", "2026-10-01");
      const fletes = await proveedorLocal("76888888-5", "Fletes Ocho");
      const flete = (folio: string, fecha: string, monto: number, base?: string) =>
        servicio({ docTipo: base ? "nota_credito" : "factura", tercero: fletes, folio, fecha, monto, cuenta: cta.costos, carpeta: carpeta.id, base });
      const reparto = { carpetaId: carpeta.id, criterio: "valor" as const };
      const chico = await flete("F-81", "2026-10-02", 80);
      await m.crearPrecioEntrega(empresa, { ...reparto, fecha: "2026-10-03", documentoIds: [chico] }, ctx);
      const posterior = await recibirEnCarpeta(carpeta.id, "Segunda llegada", "2026-10-04");
      const grande = await flete("F-82", "2026-10-05", 100);
      const rebajaChico = await flete("NC-81", "2026-10-05", 80, chico);
      await m.crearPrecioEntrega(empresa, { ...reparto, fecha: "2026-10-06", documentoIds: [grande, rebajaChico] }, ctx);
      const costo = async (id: string) => (await m.obtenerStock(m.db, empresa, id))!.costoPromedio;
      assert.deepEqual([await costo(pieza), await costo(posterior)], [105, 105]);
      const rebajaGrande = await flete("NC-82", "2026-10-07", 100, grande);
      await m.crearPrecioEntrega(empresa, { ...reparto, fecha: "2026-10-08", documentoIds: [rebajaGrande] }, ctx);
      assert.deepEqual([await costo(pieza), await costo(posterior)], [100, 100]);
    });
  });

  test("cobros en dólares: la cuenta del cliente queda en cero y la diferencia va a cambio", async () => {
    await m.conFirma(firma, async () => {
      const porCobrar = await nuevaCuenta("C.1", { clase: "Activo", tipoCuenta: "Cliente", modoMoneda: "Cualquiera" });
      const ingreso = await nuevaCuenta("C.2", { clase: "Ingresos", tipoCuenta: "Otra", modoMoneda: "Cualquiera" });
      const banco = await nuevaCuenta("C.3", { clase: "Activo", tipoCuenta: "Otra", modoMoneda: "Cualquiera" });
      const cliente = (await m.crearTercero(empresa, { rut: "78444444-8", razonSocial: "Cliente USD", tipoTercero: "Cliente" })).id;
      await m.db.update(m.terceros).set({ cuentaContableAsociadaId: porCobrar }).where(eq(m.terceros.id, cliente));
      const [metodo] = await m.db.insert(m.metodosPago).values({ empresaId: empresa, nombre: "Cobro USD", tipo: "Transferencia", sentido: "Recibido", cuentaContableId: banco }).returning();

      let folio = 100;
      const vender = async (precio: number, tipoCambio: number) =>
        (await m.crearYGuardarDocumentoVenta(empresa, "Factura", guardarDocumentoVentaSchema.parse({
          terceroId: cliente, tipoDocumentoId: tipoDoc["34"], folio: String(++folio), fechaEmision: "2026-05-02", fechaVencimiento: "2026-05-02", fechaContabilizacion: "2026-05-02",
          monedaId: usd, tipoCambio, lineas: [{ cuentaIngresoId: ingreso, glosa: "Servicio", cantidad: 1, precioUnitario: precio, esExento: true }],
        }), ctx, true)).docId;
      const cobrar = (documentoId: string, monto: number, tipoCambio: number) =>
        m.registrarPago(empresa, {
          tipo: "Recibido", terceroId: cliente, fechaPago: "2026-05-10", fechaContabilizacion: "2026-05-10", tipoCambio,
          medios: [{ metodoPagoId: metodo!.id, monto }], aplicaciones: [{ documentoId, monto }],
        }, ctx);
      /** Saldos debe − haber de una cuenta: en pesos y en la moneda de cada línea. */
      const saldoDe = async (cuentaId: string) => {
        const lineas = await m.db.select().from(m.asientosLineas).where(eq(m.asientosLineas.cuentaId, cuentaId));
        const suma = (f: (l: (typeof lineas)[number]) => number) => Math.round(lineas.reduce((a, l) => a + f(l), 0) * 10000) / 10000;
        return {
          pesos: suma((l) => Number(l.montoDebeFuncional) - Number(l.montoHaberFuncional)),
          usd: suma((l) => (l.monedaOrigenId === usd ? Number(l.montoDebeOrigen) - Number(l.montoHaberOrigen) : 0)),
        };
      };
      const cuadra = async (asientoId: string) => {
        const lineas = await m.db.select().from(m.asientosLineas).where(eq(m.asientosLineas.asientoId, asientoId));
        assert.equal(Math.round(lineas.reduce((a, l) => a + Number(l.montoDebeFuncional) - Number(l.montoHaberFuncional), 0) * 10000) + 0, 0);
      };

      // Cobro completo a una tasa mayor: ganancia (haber en diferencia de cambio).
      const primera = await vender(1234.56, 943.27);
      assert.deepEqual(await saldoDe(porCobrar), { pesos: 1164523, usd: 1234.56 });
      const cambioAntes = (await saldoDe(cta.cambio)).pesos;
      const total = await cobrar(primera, 1234.56, 951.13);
      await cuadra(total.pago.asientoId!);
      assert.deepEqual(await saldoDe(porCobrar), { pesos: 0, usd: 0 });
      assert.equal((await saldoDe(banco)).pesos, 1174227);
      assert.equal(Math.round(((await saldoDe(cta.cambio)).pesos - cambioAntes) * 10000) / 10000, -9704);

      // Cobro parcial, nota de crédito y saldo final: sin restos.
      const segunda = await vender(1000.01, 943.27);
      await cuadra((await cobrar(segunda, 300.33, 930.11)).pago.asientoId!);
      const nota = await m.crearNotaCreditoDesdeFactura(empresa, segunda, tipoDoc["61"]!, 200.02, ctx);
      await m.db.update(m.documentosVenta).set({ folio: "9001" }).where(eq(m.documentosVenta.id, nota.id));
      await m.contabilizarDocumentoVenta(nota.id, empresa, ctx);
      const ficha = await m.cuentaCorrienteTercero(empresa, cliente, "2026-12-31");
      assert.ok(Math.abs(ficha!.anticiposPorCobrar) < 0.5, "las facturas en dólares se suman por su valor en libros");
      await assert.rejects(cobrar(segunda, 500, 960.5), /supera su saldo/);
      const antesDelFinal = await saldoDe(porCobrar);
      assert.equal(antesDelFinal.usd, 499.66);
      const final = await cobrar(segunda, 499.66, 960.5);
      await cuadra(final.pago.asientoId!);
      assert.deepEqual(await saldoDe(porCobrar), { pesos: 0, usd: 0 });

      // Anular lo reabre con el mismo valor en libros.
      await m.anularPago(final.pago.id, empresa, "x", ctx);
      assert.deepEqual(await saldoDe(porCobrar), antesDelFinal);
      await cobrar(segunda, 499.66, 900);
      assert.deepEqual(await saldoDe(porCobrar), { pesos: 0, usd: 0 });

      // Medios que no cubren lo aplicado, ni por un centavo.
      const tercera = await vender(10, 900.4);
      await assert.rejects(
        m.registrarPago(empresa, {
          tipo: "Recibido", terceroId: cliente, fechaPago: "2026-05-10", fechaContabilizacion: "2026-05-10", tipoCambio: 950,
          medios: [{ metodoPagoId: metodo!.id, monto: 9.99 }], aplicaciones: [{ documentoId: tercera, monto: 10 }],
        }, ctx),
      );

      // Tampoco se aplica un centavo más que el saldo, y el centavo que queda sigue a la vista.
      await assert.rejects(cobrar(tercera, 10.01, 950), /supera su saldo/);
      const resto = await vender(0.03, 900.4);
      await cobrar(resto, 0.02, 950);
      assert.ok((await m.listarDocumentosAbiertos(empresa, "Recibido", cliente)).some((d) => d.id === resto));
      await cobrar(resto, 0.01, 950);
      assert.deepEqual(await saldoDe(porCobrar), { pesos: 9004, usd: 10 });

      // Nueve cobros de un dólar y una nota de crédito que cierra el resto: ni un peso suelto,
      // y la nota toma la tasa de su factura aunque se pida otra.
      for (let i = 0; i < 9; i++) await cobrar(tercera, 1, 950);
      const cierre = await m.crearNotaCreditoDesdeFactura(empresa, tercera, tipoDoc["61"]!, 1, ctx);
      const [nc] = await m.db.select().from(m.documentosVenta).where(eq(m.documentosVenta.id, cierre.id));
      const lineasNc = await m.db.select().from(m.documentosVentaLineas).where(eq(m.documentosVentaLineas.documentoVentaId, cierre.id));
      await m.guardarDocumentoVenta(cierre.id, empresa, guardarDocumentoVentaSchema.parse({
        terceroId: cliente, tipoDocumentoId: tipoDoc["61"], folio: "9002", documentoReferenciaId: tercera,
        fechaEmision: nc!.fechaEmision, fechaVencimiento: nc!.fechaVencimiento, fechaContabilizacion: "2026-05-12",
        monedaId: usd, tipoCambio: 1000, lineas: lineasNc.map((l) => ({ cuentaIngresoId: l.cuentaIngresoId, glosa: l.glosa, cantidad: Number(l.cantidad), precioUnitario: Number(l.precioUnitario), esExento: true })),
      }), ctx);
      await m.contabilizarDocumentoVenta(cierre.id, empresa, ctx);
      const [guardada] = await m.db.select().from(m.documentosVenta).where(eq(m.documentosVenta.id, cierre.id));
      assert.equal(Number(guardada!.tipoCambio), 900.4);
      assert.deepEqual(await saldoDe(porCobrar), { pesos: 0, usd: 0 });
    });
  });

  test("tras cambiar de cuenta, el pago y el cobro en dólares siguen la cuenta del documento", async () => {
    await m.conFirma(firma, async () => {
      const saldo = async (cuentaId: string) => {
        const lineas = await m.db.select().from(m.asientosLineas).where(eq(m.asientosLineas.cuentaId, cuentaId));
        return Math.round(lineas.reduce((a, l) => a + Number(l.montoDebeFuncional) - Number(l.montoHaberFuncional), 0) * 10000) / 10000 + 0;
      };
      const cambiar = (terceroId: string, cuentaId: string) =>
        m.db.update(m.terceros).set({ cuentaContableAsociadaId: cuentaId }).where(eq(m.terceros.id, terceroId));

      // Compra.
      const proveedores2 = await nuevaCuenta("T.30", { modoMoneda: "Cualquiera" });
      const entrada = await recibir(10, 1, 900);
      await entrada.contabilizar();
      const antes = await saldo(cta.proveedores);
      const factura = await facturar(entrada.id, 10, 1, 950, "INV-CTA");
      await factura.contabilizar();
      await cambiar(proveedor, proveedores2);
      await pagar(factura.id, 10, 980);
      assert.equal(await saldo(cta.proveedores), antes);
      assert.equal(await saldo(proveedores2), 0);
      await cambiar(proveedor, cta.proveedores);

      // Venta.
      const porCobrar = await nuevaCuenta("C.11", { clase: "Activo", tipoCuenta: "Cliente", modoMoneda: "Cualquiera" });
      const porCobrar2 = await nuevaCuenta("C.12", { clase: "Activo", tipoCuenta: "Cliente", modoMoneda: "Cualquiera" });
      const ingreso = await nuevaCuenta("C.13", { clase: "Ingresos", tipoCuenta: "Otra", modoMoneda: "Cualquiera" });
      const banco = await nuevaCuenta("C.14", { clase: "Activo", tipoCuenta: "Otra", modoMoneda: "Cualquiera" });
      const cliente = (await m.crearTercero(empresa, { rut: "78555555-K", razonSocial: "Cliente dos cuentas", tipoTercero: "Cliente" })).id;
      await cambiar(cliente, porCobrar);
      const [metodo] = await m.db.insert(m.metodosPago).values({ empresaId: empresa, nombre: "Cobro dos cuentas", tipo: "Transferencia", sentido: "Recibido", cuentaContableId: banco }).returning();
      const { docId } = await m.crearYGuardarDocumentoVenta(empresa, "Factura", guardarDocumentoVentaSchema.parse({
        terceroId: cliente, tipoDocumentoId: tipoDoc["34"], folio: "500", fechaEmision: "2026-05-02", fechaVencimiento: "2026-05-02", fechaContabilizacion: "2026-05-02",
        monedaId: usd, tipoCambio: 943.27, lineas: [{ cuentaIngresoId: ingreso, glosa: "Servicio", cantidad: 1, precioUnitario: 1234.56, esExento: true }],
      }), ctx, true);
      await cambiar(cliente, porCobrar2);
      await m.registrarPago(empresa, {
        tipo: "Recibido", terceroId: cliente, fechaPago: "2026-05-10", fechaContabilizacion: "2026-05-10", tipoCambio: 951.13,
        medios: [{ metodoPagoId: metodo!.id, monto: 1234.56 }], aplicaciones: [{ documentoId: docId, monto: 1234.56 }],
      }, ctx);
      assert.equal(await saldo(porCobrar), 0);
      assert.equal(await saldo(porCobrar2), 0);
    });
  });

  test("el reparto en pesos nunca deja una parte con el signo contrario", () => {
    assert.deepEqual(m.repartirPorMayorResto(2, [1, 1, 1, 1], 0), [1, 1, 0, 0]);
    assert.deepEqual(m.repartirPorMayorResto(-2, [1, 1, 1, 1], 0), [-1, -1, 0, 0]);
    assert.deepEqual(m.repartirPorMayorResto(100, [1, 0, 1, 1], 0), [34, 0, 33, 33]);
    assert.deepEqual(m.repartirPorMayorResto(0.05, [1, 2], 2), [0.02, 0.03]);
    assert.deepEqual(m.repartirPorMayorResto(-1000, [1, 1, 1, 1], 0), [-250, -250, -250, -250]);
    // El reparto suma exactamente el total que se le pide, también con medios negativos.
    assert.equal(m.repartirPorMayorResto(-2, [1, 1, 1], 0).reduce((a, b) => a + b, 0), -2);
  });

  test("un ajuste pequeño sobre muchas unidades no se pierde en el costo promedio", async () => {
    await m.conFirma(firma, async () => {
      const grupo = await m.crearProductoGrupo(empresa, crearProductoGrupoSchema.parse({ codigo: "GRA", nombre: "A granel" }));
      const tornillo = (await m.crearProducto(empresa, crearProductoSchema.parse({ nombre: "Tornillo", grupoId: grupo.id, esCompra: true, esInventario: true }))).id;
      const [almacen] = await m.db.select().from(m.almacenes).where(and(eq(m.almacenes.empresaId, empresa), eq(m.almacenes.esPrincipal, true)));
      await m.db.transaction(async (tx) => {
        const mov = { almacenId: almacen!.id, fecha: "2026-11-01" };
        await m.aplicarEntradaStock(tx, empresa, tornillo, { ...mov, cantidad: 1_000_000, costoUnitario: 100 });
        await m.aplicarAjusteValorStock(tx, empresa, tornillo, { fecha: mov.fecha, monto: 40 });
        assert.equal((await m.obtenerStock(tx, empresa, tornillo))!.costoPromedio, 100.00004);
        const salida = await m.aplicarSalidaStock(tx, empresa, tornillo, { ...mov, cantidad: 1_000_000 });
        assert.equal(salida.costoTotal, 100_000_040);
      });
    });
  });

  test("vender de a una unidad no deja el ajuste perdido en existencias", async () => {
    await m.conFirma(firma, async () => {
      const grupo = await m.crearProductoGrupo(empresa, crearProductoGrupoSchema.parse({ codigo: "UNI", nombre: "Por unidad" }));
      const clavo = (await m.crearProducto(empresa, crearProductoSchema.parse({ nombre: "Clavo", grupoId: grupo.id, esCompra: true, esInventario: true }))).id;
      const [almacen] = await m.db.select().from(m.almacenes).where(and(eq(m.almacenes.empresaId, empresa), eq(m.almacenes.esPrincipal, true)));
      await m.db.transaction(async (tx) => {
        const mov = { almacenId: almacen!.id, fecha: "2026-11-02" };
        await m.aplicarEntradaStock(tx, empresa, clavo, { ...mov, cantidad: 3, costoUnitario: 100 });
        await m.aplicarAjusteValorStock(tx, empresa, clavo, { fecha: mov.fecha, monto: 0.0001 });
        let total = 0;
        for (let i = 0; i < 3; i++) total += (await m.aplicarSalidaStock(tx, empresa, clavo, { ...mov, cantidad: 1 })).costoTotal;
        assert.equal(Math.round(total * 10000), 3_000_001);
      });
    });
  });

  test("sin pesos como moneda funcional no hay tipo de cambio automático ni declaración de ingreso", async () => {
    await m.conFirma(firma, async () => {
      const { tipoCambioDelDia } = await import("./moneda-extranjera");
      await m.db.insert(m.tiposCambio).values([
        { monedaId: usd, fecha: "2026-01-02", valorEnClp: "950", origen: "Manual" },
        { monedaId: clp, fecha: "2026-01-02", valorEnClp: "1", origen: "Manual" },
      ]);
      assert.equal(await tipoCambioDelDia(m.db, usd, "2026-01-02"), 950);
      await m.db.update(m.empresas).set({ monedaFuncionalId: usd }).where(eq(m.empresas.id, empresa));
      try {
        assert.equal(await tipoCambioDelDia(m.db, clp, "2026-01-02"), null);
        await assert.rejects(
          m.crearDin(empresa, { terceroId: proveedor, folio: "1", fecha: "2026-03-10", cargos: 1000, iva: 190 } as never, ctx),
          /moneda funcional CLP|pesos/,
        );
      } finally {
        await m.db.update(m.empresas).set({ monedaFuncionalId: clp }).where(eq(m.empresas.id, empresa));
        await m.db.delete(m.tiposCambio).where(inArray(m.tiposCambio.monedaId, [usd, clp]));
      }
    });
  });

  test("no se crea ni se cambia una empresa a una moneda funcional distinta del peso", async () => {
    await m.conFirma(firma, async () => {
      const [plantillaUsd] = await m.db.select().from(m.monedas).where(and(isNull(m.monedas.empresaId), eq(m.monedas.codigo, "USD")));
      const [plantilla] = await m.db.select().from(m.planCuentasPlantillas).limit(1);
      await assert.rejects(
        m.crearEmpresaConInicializacion({ rut: "76111111-6", razonSocial: "En dólares", giro: "x", regimenTributario: "General", monedaFuncionalId: plantillaUsd!.id, permiteMultimoneda: true, aplicaIfrs: false, planCuentasPlantillaId: plantilla!.id, fechaPrimerPeriodoContable: "2026-01-01", estado: "Activa" } as never),
        /peso chileno/,
      );
      // Sin asientos, para que sea esta regla la que responda y no la de «ya tiene transacciones».
      const [clpPlantilla] = await m.db.select().from(m.monedas).where(and(isNull(m.monedas.empresaId), eq(m.monedas.codigo, "CLP")));
      const nueva = await m.crearEmpresaConInicializacion({ rut: "76222222-1", razonSocial: "En pesos", giro: "x", regimenTributario: "General", monedaFuncionalId: clpPlantilla!.id, permiteMultimoneda: true, aplicaIfrs: false, planCuentasPlantillaId: plantilla!.id, fechaPrimerPeriodoContable: "2026-01-01", estado: "Activa" } as never);
      const [suUsd] = await m.db.select().from(m.monedas).where(and(eq(m.monedas.empresaId, nueva.id), eq(m.monedas.codigo, "USD")));
      const actual = (await m.obtenerEmpresa(nueva.id))!;
      await assert.rejects(
        m.actualizarEmpresa(nueva.id, { razonSocial: "En pesos", giro: "x", regimenTributario: "General", monedaFuncionalId: suUsd!.id, permiteMultimoneda: true, aplicaIfrs: false, estado: "Activa" } as never),
        /peso chileno/,
      );
      assert.equal((await m.obtenerEmpresa(nueva.id))!.monedaFuncionalId, actual.monedaFuncionalId);
    });
  });

  test("solo el RUT genérico de extranjeros se puede repetir, y el SII no lo asigna a nadie", async () => {
    await m.conFirma(firma, async () => {
      await m.crearTercero(empresa, { rut: "77123123-K", razonSocial: "Nacional", tipoTercero: "Proveedor" });
      await assert.rejects(m.crearTercero(empresa, { rut: "77123123-K", razonSocial: "Copia", tipoTercero: "Proveedor", esExtranjero: true }));
      const antes = (await m.db.select().from(m.terceros).where(eq(m.terceros.empresaId, empresa))).length;
      const r = await m.importarDocumentosRcv(empresa, "compra", "2026-03", [
        { rutContraparte: "55.555.555-5", nombreContraparte: "Quien sea", tipoDte: 33, folio: "9001", fechaEmision: "2026-03-10", montoExento: 0, montoNeto: 1000, montoIva: 190, montoTotal: 1190 },
      ], ctx);
      assert.equal(r.errores, 1);
      assert.match(r.detalle[0]!.resultado, /genérico/);
      assert.equal((await m.db.select().from(m.terceros).where(eq(m.terceros.empresaId, empresa))).length, antes);
    });
  });

  test("lo que llega del SII queda en pesos aunque el proveedor prefiera dólares", async () => {
    await m.conFirma(firma, async () => {
      const id = (await m.crearTercero(empresa, { rut: "76555444-3", razonSocial: "Prefiere USD", tipoTercero: "Proveedor" })).id;
      await m.db.update(m.terceros).set({ monedaId: usd }).where(eq(m.terceros.id, id));
      await m.guardarReglaDeterminacion(empresa, { contexto: "compra", rol: "gasto", cuentaId: cta.gasto });
      const dte = { rutContraparte: "76555444-3", tipoDte: 34, folio: "9200", fechaEmision: "2026-03-10", montoExento: 119000, montoNeto: 0, montoIva: 0, montoTotal: 119000 };
      await m.importarDocumentosRcv(empresa, "compra", "2026-03", [dte], ctx);
      const [doc] = await m.db.select().from(m.documentosCompra).where(and(eq(m.documentosCompra.empresaId, empresa), eq(m.documentosCompra.terceroId, id)));
      assert.deepEqual([doc!.monedaId, Number(doc!.tipoCambio), Number(doc!.montoTotal)], [clp, 1, 119000]);
    });
  });

  test("una nota de crédito en dólares no puede superar el saldo ni por un centavo", async () => {
    await m.conFirma(firma, async () => {
      const base = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresa));
      const { id: _id, createdAt: _c, updatedAt: _u, ...resto } = base.find((c) => c.codigoCuenta === "2.1.1")!;
      const nueva = async (codigoCuenta: string, cambios: object) =>
        (await m.db.insert(m.planCuentas).values({ ...resto, codigoCuenta, nombreCuenta: codigoCuenta, modoMoneda: "Cualquiera", ...cambios }).returning())[0]!.id;
      const porCobrar = await nueva("N.1", { clase: "Activo", tipoCuenta: "Cliente" });
      const ingreso = await nueva("N.2", { clase: "Ingresos", tipoCuenta: "Otra" });
      const cliente = (await m.crearTercero(empresa, { rut: "78555555-4", razonSocial: "Cliente NC", tipoTercero: "Cliente" })).id;
      await m.db.update(m.terceros).set({ cuentaContableAsociadaId: porCobrar }).where(eq(m.terceros.id, cliente));
      const { docId } = await m.crearYGuardarDocumentoVenta(empresa, "Factura", guardarDocumentoVentaSchema.parse({
        terceroId: cliente, tipoDocumentoId: tipoDoc["34"], folio: "9100", fechaEmision: "2026-05-02", fechaVencimiento: "2026-05-02", fechaContabilizacion: "2026-05-02",
        monedaId: usd, tipoCambio: 950, lineas: [{ cuentaIngresoId: ingreso, glosa: "Servicio", cantidad: 1, precioUnitario: 100, esExento: true }],
      }), ctx, true);
      await assert.rejects(m.crearNotaCreditoDesdeFactura(empresa, docId, tipoDoc["61"]!, 100.01, ctx), /no superar/);

      // En UF, con cuatro decimales, tampoco por milésimas.
      const uf = (await m.db.select().from(m.monedas).where(and(eq(m.monedas.empresaId, empresa), eq(m.monedas.codigo, "UF"))))[0]!.id;
      const enUf = await m.crearYGuardarDocumentoVenta(empresa, "Factura", guardarDocumentoVentaSchema.parse({
        terceroId: cliente, tipoDocumentoId: tipoDoc["34"], folio: "9101", fechaEmision: "2026-05-02", fechaVencimiento: "2026-05-02", fechaContabilizacion: "2026-05-02",
        monedaId: uf, tipoCambio: 38000, lineas: [{ cuentaIngresoId: ingreso, glosa: "Servicio", cantidad: 1, precioUnitario: 1, esExento: true }],
      }), ctx, true);
      await assert.rejects(m.crearNotaCreditoDesdeFactura(empresa, enUf.docId, tipoDoc["61"]!, 1.004, ctx), /no superar/);
    });
  });

  test("una salida anulada no estorba al reparto, salvo para fecharlo antes de su reversa", async () => {
    await m.conFirma(firma, async () => {
      const { carpeta, pieza } = await carpetaConRecepcion("Reparto y ajuste", "2026-08-03");
      const agente = await proveedorLocal("76555555-9", "Aduana Cinco");
      const din = await m.crearDin(empresa, { carpetaId: carpeta.id, terceroId: agente, folio: "9500", fecha: "2026-08-03", derecho: 100, iva: 0 }, ctx);
      const concepto = (await m.listarConceptosAjuste(empresa, "salida"))[0]!.id;
      const sacarYAnular = async (fecha: string, fechaReversa: string) => {
        const s = await m.crearAjusteStock(empresa, { clase: "salida", fecha, conceptoId: concepto, lineas: [{ productoId: pieza, cantidad: 10, cuentaId: cta.gasto }] }, ctx);
        await m.anularAjusteStock(empresa, s.id, "salida", { motivo: "x", fechaReversa }, ctx);
      };
      await sacarYAnular("2026-08-05", "2026-08-20");
      const reparto = (fecha: string) => m.crearPrecioEntrega(empresa, { carpetaId: carpeta.id, fecha, criterio: "valor", documentoIds: [din.id] }, ctx);
      // El día 10 el stock estaba fuera: el saldo que hoy se ve es el repuesto el 20.
      await assert.rejects(reparto("2026-08-10"), /anterior al último movimiento/);
      const hecho = await reparto("2026-08-20");
      await sacarYAnular("2026-08-21", "2026-08-21");
      await m.anularPrecioEntrega(empresa, hecho.id, "2026-08-22", ctx);
    });
  });

  test("el reparto tampoco se fecha entre una revalorización y su reversa", async () => {
    await m.conFirma(firma, async () => {
      const { carpeta, pieza } = await carpetaConRecepcion("Reparto y revalorización", "2026-09-03");
      const agente = await proveedorLocal("76888888-4", "Aduana Seis");
      const din = await m.crearDin(empresa, { carpetaId: carpeta.id, terceroId: agente, folio: "9600", fecha: "2026-09-03", derecho: 100, iva: 0 }, ctx);
      const [{ grupoId }] = await m.db.select({ grupoId: m.productos.grupoId }).from(m.productos).where(eq(m.productos.id, pieza)) as [{ grupoId: string }];
      await m.db.update(m.productosGrupos).set({ cuentaAumentoLibroMayorDefaultId: cta.gasto, cuentaReduccionLibroMayorDefaultId: cta.gasto }).where(eq(m.productosGrupos.id, grupoId));
      const r = await m.crearRevalorizacion(empresa, { fecha: "2026-09-05", lineas: [{ productoId: pieza, costoNuevo: 150 }] }, ctx);
      await m.anularRevalorizacion(empresa, r.id, { motivo: "x", fechaReversa: "2026-09-20" }, ctx);
      const reparto = (fecha: string) => m.crearPrecioEntrega(empresa, { carpetaId: carpeta.id, fecha, criterio: "valor", documentoIds: [din.id] }, ctx);
      await assert.rejects(reparto("2026-09-10"), /anterior al último movimiento/);
      await reparto("2026-09-20");
    });
  });

  test("el reparto no se anula con fecha anterior a la anulación de algo posterior", async () => {
    await m.conFirma(firma, async () => {
      const { carpeta, pieza } = await carpetaConRecepcion("Anular reparto", "2026-10-03");
      const agente = await proveedorLocal("76999999-K", "Aduana Siete");
      const din = await m.crearDin(empresa, { carpetaId: carpeta.id, terceroId: agente, folio: "9700", fecha: "2026-10-03", derecho: 100, iva: 0 }, ctx);
      const pe = await m.crearPrecioEntrega(empresa, { carpetaId: carpeta.id, fecha: "2026-10-04", criterio: "valor", documentoIds: [din.id] }, ctx);
      const r = await m.crearRevalorizacion(empresa, { fecha: "2026-10-05", lineas: [{ productoId: pieza, costoNuevo: 150 }] }, ctx);
      await m.anularRevalorizacion(empresa, r.id, { motivo: "x", fechaReversa: "2026-10-20" }, ctx);
      await assert.rejects(m.anularPrecioEntrega(empresa, pe.id, "2026-10-10", ctx), /anterior al 2026-10-20/);
      await m.anularPrecioEntrega(empresa, pe.id, "2026-10-20", ctx);
    });
  });

  test("devolver mercadería comprada en dólares: Existencias baja lo que dice el kardex, en pesos", async () => {
    await m.conFirma(firma, async () => {
      const entrada = await recibir(10, 5, 900);
      await entrada.contabilizar();
      const factura = await facturar(entrada.id, 10, 5, 950, "DEV-1");
      await factura.contabilizar();
      const nota = await m.crearDocumentoCompra(empresa, { docTipo: "nota_credito", terceroId: proveedor, tipoDocumentoId: tipoDoc["EXT-NC"], documentoBaseId: factura.id } as never, ctx);
      const devolver = () => guardar(nota.id, "nota_credito", { fecha: new Date().toISOString().slice(0, 10), tc: 999, precio: 5, cantidad: 4, folio: "NC-DEV", tipo: "EXT-NC", base: factura.id });
      const { cambio } = await delta(devolver);
      const [mov] = await m.db.select().from(m.stockMovimientos).where(eq(m.stockMovimientos.origenId, nota.id));
      const costo = Number(mov!.costoTotal);
      assert.equal(mov!.tipo, "salida");
      // El proveedor se abona a la tasa de la factura (4 × 5 × 950) y el resto es diferencia de precio.
      const cerca = (real: number | undefined, esperado: number) => assert.ok(Math.abs((real ?? 0) - esperado) < 1, `${real} ≠ ${esperado}`);
      cerca(cambio.existencias, -costo);
      cerca(cambio.proveedores, 19_000);
      cerca(cambio.precio, costo - 19_000);
      assert.equal(cambio.cambio, undefined);

      const anulada = await delta(() => m.anularDocumentoCompra(nota.id, empresa, "prueba", new Date().toISOString().slice(0, 10), ctx));
      cerca(anulada.cambio.existencias, costo);
      cerca(anulada.cambio.proveedores, -19_000);

      // Partir la misma devolución en dos líneas deja exactamente el mismo asiento.
      const otra = await m.crearDocumentoCompra(empresa, { docTipo: "nota_credito", terceroId: proveedor, tipoDocumentoId: tipoDoc["EXT-NC"], documentoBaseId: factura.id } as never, ctx);
      const hoy = new Date().toISOString().slice(0, 10);
      const enDos = guardarDocumentoCompraSchema.parse({
        docTipo: "nota_credito", modalidad: "Artículo", terceroId: proveedor, tipoDocumentoId: tipoDoc["EXT-NC"], folio: "NC-DEV2", fechaEmision: hoy, fechaVencimiento: hoy, fechaContabilizacion: hoy, monedaId: usd, tipoCambio: 999, documentoBaseId: factura.id,
        lineas: [1, 3].map((cantidad) => ({ glosa: "Repuesto", productoId: producto, cuentaImputacionId: cta.existencias, cantidad, precioUnitario: 5, esExento: true })),
      });
      const partida = await delta(() => m.guardarDocumentoCompraYFinalizar(otra.id, empresa, enDos, ctx, true));
      for (const k of ["existencias", "proveedores", "precio"] as const) cerca(partida.cambio[k], cambio[k] ?? 0);
      assert.equal(partida.cambio.cambio, undefined);
    });
  });
});

test("convertir redondea una sola vez y no pierde pesos al restar saldos", async () => {
  const { convertir } = await import("./moneda-extranjera");
  assert.equal(convertir(100.33 - 100, 950, 0), 314);
  assert.equal(convertir(0.01, 949.99996, 0), 9);
  assert.equal(convertir(1.2345, 40000.5, 4), 49380.6173);
  assert.equal(convertir(-0.33, 950, 0), -314);
});
