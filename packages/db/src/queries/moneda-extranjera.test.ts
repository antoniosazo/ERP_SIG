/** Compra en dólares de punta a punta con una base real (necesita el Postgres local); sin él se omite. */
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { crearProductoGrupoSchema, crearProductoSchema, guardarDocumentoCompraSchema } from "@erp/shared";
import { config } from "dotenv";
import { and, asc, eq, isNull } from "drizzle-orm";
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

  const pagar = (documentoId: string, monto: number, tipoCambio: number) =>
    m.registrarPago(empresa, {
      tipo: "Efectuado",
      terceroId: proveedor,
      fechaPago: "2026-04-01",
      fechaContabilizacion: "2026-04-01",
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

      const pago1 = await delta(() => pagar(anticipoId, 50, 930));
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
      await pagar(anticipo.id, 33.34, 923.11);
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
});
