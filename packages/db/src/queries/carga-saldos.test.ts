/** Saldos iniciales por cobrar y por pagar con una base real (necesita el Postgres local); sin él se omite. */
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { calcularDigitoVerificador, guardarDocumentoCompraSchema, guardarDocumentoVentaSchema, type FilaCarga, type SaldoCarga } from "@erp/shared";
import { config } from "dotenv";
import { and, eq, isNull } from "drizzle-orm";
import pg from "pg";

config({ path: path.resolve(import.meta.dirname, "../../../../.env"), quiet: true });
process.env.FIRMAS_PROVEEDOR = "servidor";
const disponible = !!process.env.PLATAFORMA_DATABASE_URL && !!process.env.FIRMAS_DATABASE_URL;

const rut = (cuerpo: number) => `${cuerpo}-${calcularDigitoVerificador(String(cuerpo))}`;

describe("saldos iniciales por cobrar y por pagar", { skip: !disponible && "sin Postgres local configurado" }, () => {
  const sufijo = Date.now().toString().slice(-7);
  const ctx = { usuarioId: "00000000-0000-4000-8000-000000000008", usuarioNombre: "Prueba" };
  const CLIENTE = rut(76111111);
  const PROVEEDOR = rut(76222222);
  let m: typeof import("../index");
  let firma: string;
  let empresa: string;
  let metodo: string;
  const cta = {} as Record<"banco" | "clientes" | "proveedores" | "puente" | "otraPuente" | "cambio" | "ingreso", string>;

  before(async () => {
    m = await import("../index");
    await m.migrarPlataforma();
    firma = (await m.crearFirmaContable({ rut: `2${sufijo}-1`, razonSocial: "Saldos", planContratado: "Basico", estado: "Activa" })).id;
    await m.conFirma(firma, async () => {
      const [clp] = await m.db.select().from(m.monedas).where(and(isNull(m.monedas.empresaId), eq(m.monedas.codigo, "CLP")));
      await m.db.insert(m.usuarios).values({ id: ctx.usuarioId, nombre: "Prueba", email: "saldos@example.com" });
      const [plantilla] = await m.db.select().from(m.planCuentasPlantillas).limit(1);
      empresa = (await m.crearEmpresaConInicializacion({ rut: "76000000-0", razonSocial: "Apertura", giro: "x", regimenTributario: "General", monedaFuncionalId: clp!.id, permiteMultimoneda: true, aplicaIfrs: false, planCuentasPlantillaId: plantilla!.id, fechaPrimerPeriodoContable: "2026-01-01", estado: "Activa" } as never, ctx as never)).id;
      await m.generarEjercicio(empresa, 2026);
      await m.db.update(m.periodosContables).set({ estado: "Desbloqueado" }).where(eq(m.periodosContables.empresaId, empresa));

      const plan = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresa));
      const base = plan.find((c) => c.codigoCuenta === "2.1.1")!;
      const nueva = async (codigoCuenta: string, cambios: Record<string, unknown>) => {
        const { id: _id, createdAt: _c, updatedAt: _u, ...resto } = base;
        const [c] = await m.db.insert(m.planCuentas).values({ ...resto, clase: "Activo", tipoCuenta: "Otra", modoMoneda: "Cualquiera", ...cambios, codigoCuenta, nombreCuenta: codigoCuenta } as never).returning();
        return c!.id;
      };
      cta.banco = await nueva("P.1", { tipoCuenta: "Banco" });
      cta.clientes = await nueva("P.2", { tipoCuenta: "Cliente" });
      cta.proveedores = await nueva("P.3", { clase: "Pasivo", tipoCuenta: "Proveedor" });
      cta.puente = await nueva("P.4", { clase: "Patrimonio" });
      cta.otraPuente = await nueva("P.5", { clase: "Patrimonio" });
      cta.cambio = await nueva("P.6", { clase: "Costos y Gastos" });
      cta.ingreso = await nueva("P.7", { clase: "Ingresos" });
      await m.guardarReglaDeterminacion(empresa, { contexto: "venta", rol: "cuenta_por_cobrar", cuentaId: cta.clientes });
      await m.guardarReglaDeterminacion(empresa, { contexto: "compra", rol: "cuenta_por_pagar", cuentaId: cta.proveedores });
      await m.guardarReglaDeterminacion(empresa, { contexto: "venta", rol: "diferencia_cambio", cuentaId: cta.cambio });
      await m.guardarReglaDeterminacion(empresa, { contexto: "compra", rol: "diferencia_cambio", cuentaId: cta.cambio });
      metodo = (await m.db.insert(m.metodosPago).values({ empresaId: empresa, nombre: "Transferencia", tipo: "Transferencia", sentido: "Ambos", cuentaContableId: cta.banco }).returning())[0]!.id;
      const { id } = await m.crearTercero(empresa, { rut: CLIENTE, razonSocial: "Cliente Uno", tipoTercero: "Cliente" });
      await m.db.update(m.terceros).set({ condicionPagoDias: 30 }).where(eq(m.terceros.id, id));
      await m.crearTercero(empresa, { rut: PROVEEDOR, razonSocial: "Proveedor Uno", tipoTercero: "Proveedor" });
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
  const cargar = (tipo: SaldoCarga, datos: FilaCarga[], confirmar = true, cuentaAperturaId = cta.puente) =>
    m.cargarSaldos(empresa, tipo, datos, { fechaApertura: "2026-01-01", cuentaAperturaId }, confirmar, ctx as never);
  const fila = (v: Record<string, string>) => ({ tipoDocumento: "33", fechaEmision: "2025-11-15", ...v });

  /** Saldo (debe − haber) en pesos de una cuenta. */
  async function saldo(cuentaId: string) {
    const lineas = await m.db.select().from(m.asientosLineas).where(eq(m.asientosLineas.cuentaId, cuentaId));
    return lineas.reduce((a, l) => a + Number(l.montoDebeFuncional) - Number(l.montoHaberFuncional), 0);
  }
  async function socio(rutSocio: string) {
    return (await m.db.select().from(m.terceros).where(and(eq(m.terceros.empresaId, empresa), eq(m.terceros.rut, rutSocio))))[0]!.id;
  }
  const pagar = (tipo: "Recibido" | "Efectuado", terceroId: string, documentoId: string, monto: number, tipoCambio = 1) =>
    m.registrarPago(empresa, { tipo, terceroId, fechaPago: "2026-02-10", fechaContabilizacion: "2026-02-10", tipoCambio, medios: [{ metodoPagoId: metodo, monto }], aplicaciones: [{ documentoId, monto }] }, ctx as never);

  test("revisa sin grabar e informa los errores por fila", async () => {
    await m.conFirma(firma, async () => {
      const r = await cargar("porCobrar", filas(
        fila({ rut: CLIENTE, folio: "1", saldo: "1000" }),
        fila({ rut: rut(76999999), folio: "2", saldo: "1000" }),
        fila({ rut: CLIENTE, folio: "3", saldo: "-5" }),
        fila({ rut: CLIENTE, folio: "4", saldo: "10.5" }),
        fila({ rut: CLIENTE, folio: "5", saldo: "10", tipoDocumento: "61" }),
        fila({ rut: CLIENTE, folio: "6", saldo: "10", fechaEmision: "2026-01-02" }),
        fila({ rut: CLIENTE, folio: "7", saldo: "10", moneda: "USD" }),
        fila({ rut: CLIENTE, folio: "1", saldo: "10" }),
      ), false);
      assert.deepEqual(r.errores.map((e) => e.fila), [3, 4, 5, 6, 7, 8, 9]);
      assert.equal(r.grabado, false);
      // Con errores no se graba nada, ni la fila buena.
      assert.equal((await cargar("porCobrar", filas(fila({ rut: CLIENTE, folio: "1", saldo: "1000" }), fila({ rut: CLIENTE, folio: "", saldo: "1" })))).grabado, false);
      assert.equal((await m.db.select().from(m.documentosVenta)).length, 0);
      await assert.rejects(cargar("porCobrar", filas(fila({ rut: CLIENTE, folio: "1", saldo: "1" })), false, cta.banco), /no sirve de puente/);
    });
  });

  test("factura por cobrar: queda pendiente y se cobra en dos partes", async () => {
    await m.conFirma(firma, async () => {
      const datos = filas(fila({ rut: CLIENTE, folio: "100", saldo: "5000" }));
      const r = await cargar("porCobrar", datos);
      assert.deepEqual([r.grabado, r.nuevas, r.totales], [true, 1, [{ moneda: "CLP", monto: 5000 }]]);
      assert.deepEqual([await saldo(cta.clientes), await saldo(cta.puente)], [5000, -5000]);

      const cliente = await socio(CLIENTE);
      const [doc] = await m.listarDocumentosAbiertos(empresa, "Recibido", cliente);
      assert.deepEqual([doc!.folio, doc!.total, doc!.saldo, doc!.fechaVencimiento], ["100", 5000, 5000, "2025-12-15"]);
      await pagar("Recibido", cliente, doc!.id, 2000);
      assert.equal((await m.listarDocumentosAbiertos(empresa, "Recibido", cliente))[0]!.saldo, 3000);
      await assert.rejects(m.anularDocumentoVenta(doc!.id, empresa, "error", "2026-02-11", ctx as never), /pagos aplicados/);
      await pagar("Recibido", cliente, doc!.id, 3000);
      assert.deepEqual(await m.listarDocumentosAbiertos(empresa, "Recibido", cliente), []);
      assert.deepEqual([await saldo(cta.clientes), await saldo(cta.puente), await saldo(cta.banco)], [0, -5000, 5000]);

      const otra = await cargar("porCobrar", datos);
      assert.deepEqual([otra.nuevas, otra.omitidas.length, otra.grabado], [0, 1, false]);
      // Ya hay saldos contra esta cuenta puente: no se puede partir en dos.
      await assert.rejects(cargar("porCobrar", filas(fila({ rut: CLIENTE, folio: "101", saldo: "1" })), false, cta.otraPuente), /misma cuenta puente/);
    });
  });

  test("factura por pagar en dólares: el pago a otra tasa deja diferencia de cambio", async () => {
    await m.conFirma(firma, async () => {
      const r = await cargar("porPagar", filas(fila({ rut: PROVEEDOR, folio: "200", saldo: "100", moneda: "USD", tipoCambio: "900" })));
      assert.deepEqual([r.errores, r.grabado], [[], true]);
      assert.equal(await saldo(cta.proveedores), -90000);
      const proveedor = await socio(PROVEEDOR);
      const [doc] = await m.listarDocumentosAbiertos(empresa, "Efectuado", proveedor);
      assert.deepEqual([doc!.saldo, doc!.monedaExtranjera, doc!.tipoCambio], [100, "USD", 900]);
      await pagar("Efectuado", proveedor, doc!.id, 100, 950);
      assert.deepEqual(await m.listarDocumentosAbiertos(empresa, "Efectuado", proveedor), []);
      assert.deepEqual([await saldo(cta.proveedores), await saldo(cta.cambio)], [0, 5000]);

      const nota = filas(fila({ rut: PROVEEDOR, folio: "201", saldo: "300", tipoDocumento: "56" }));
      assert.equal((await cargar("porPagar", nota)).grabado, true);
      const [debito] = await m.listarDocumentosAbiertos(empresa, "Efectuado", proveedor);
      assert.deepEqual([debito!.tipo, debito!.saldo], ["Nota de Débito", 300]);
      await m.anularDocumentoCompra(debito!.id, empresa, "no era", "2026-01-01", ctx as never);
      assert.equal(await saldo(cta.proveedores), 0);
      assert.equal((await cargar("porPagar", nota)).grabado, true);
    });
  });

  test("folios con ceros, decimales de más, socios bloqueados y cambios de cuenta puente", async () => {
    await m.conFirma(firma, async () => {
      const repetida = await cargar("porCobrar", filas(fila({ rut: CLIENTE, folio: "000100", saldo: "10" })), false);
      assert.deepEqual([repetida.nuevas, repetida.omitidas.length], [0, 1]);
      const uf = await cargar("porCobrar", filas(fila({ rut: CLIENTE, folio: "150", saldo: "1.23456", moneda: "UF", tipoCambio: "40000" })), false);
      assert.match(uf.errores[0]!.mensaje, /admite 4 decimales/);
      const tasa = await cargar("porCobrar", filas(fila({ rut: CLIENTE, folio: "150", saldo: "1", moneda: "USD", tipoCambio: "900.1234567" })), false);
      assert.match(tasa.errores[0]!.mensaje, /hasta 6 decimales/);
      await m.db.update(m.terceros).set({ bloqueado: true }).where(eq(m.terceros.rut, CLIENTE));
      assert.match((await cargar("porCobrar", filas(fila({ rut: CLIENTE, folio: "151", saldo: "10" })), false)).errores[0]!.mensaje, /bloqueado/);
      await m.db.update(m.terceros).set({ bloqueado: false }).where(eq(m.terceros.rut, CLIENTE));
      await assert.rejects(m.cargarSaldos(empresa, "porCobrar", filas(fila({ rut: CLIENTE, folio: "152", saldo: "1" })), { fechaApertura: "2026-02-31", cuentaAperturaId: cta.puente }, false, ctx as never), /no existe/);
      await assert.rejects(cargar("porCobrar", filas(fila({ rut: CLIENTE, folio: "152", saldo: "1" })), false, cta.cambio), /no sirve de puente/);
      await assert.rejects(m.guardarReglaDeterminacion(empresa, { contexto: "general", rol: "apertura", cuentaId: cta.cambio }), /no sirve de puente/);
      // Cambiar la regla a mano no permite cargar contra otra cuenta.
      await m.guardarReglaDeterminacion(empresa, { contexto: "general", rol: "apertura", cuentaId: cta.otraPuente });
      await assert.rejects(cargar("porCobrar", filas(fila({ rut: CLIENTE, folio: "152", saldo: "1" })), false, cta.otraPuente), /misma cuenta puente/);
      await assert.rejects(cargar("porCobrar", filas(fila({ rut: CLIENTE, folio: "152", saldo: "1" })), false), /ya está definida/);
      await m.guardarReglaDeterminacion(empresa, { contexto: "general", rol: "apertura", cuentaId: cta.puente });
    });
  });

  test("anular reversa el asiento y libera el folio; la nota de crédito no se copia", async () => {
    await m.conFirma(firma, async () => {
      const datos = filas(fila({ rut: CLIENTE, folio: "300", saldo: "700" }));
      const antes = await saldo(cta.puente);
      await cargar("porCobrar", datos);
      const cliente = await socio(CLIENTE);
      const [doc] = await m.listarDocumentosAbiertos(empresa, "Recibido", cliente);
      await assert.rejects(m.crearNotaCreditoDesdeFactura(empresa, doc!.id, doc!.id, 100, ctx as never), /no tiene líneas/);
      await m.db.insert(m.siiDtesPendientes).values({ empresaId: empresa, origen: "venta", tipoDte: 33, folio: "300", rutContraparte: CLIENTE, fechaEmision: "2025-11-15", estado: "cargado", documentoId: doc!.id, datos: {} } as never);
      await m.anularDocumentoVenta(doc!.id, empresa, "monto mal", "2026-01-01", ctx as never);
      const [dte] = await m.db.select().from(m.siiDtesPendientes).where(eq(m.siiDtesPendientes.empresaId, empresa));
      assert.deepEqual([dte!.estado, dte!.documentoId], ["descartado", null]);
      assert.equal(await saldo(cta.puente), antes);
      assert.equal((await cargar("porCobrar", datos)).grabado, true);
      assert.equal((await m.listarDocumentosAbiertos(empresa, "Recibido", cliente)).length, 1);
    });
  });

  test("una nota de crédito escrita a mano rebaja el saldo inicial", async () => {
    await m.conFirma(firma, async () => {
      const tipos = await m.db.select().from(m.tiposDocumento);
      const tipo = (codigo: string) => tipos.find((t) => t.codigoSii === codigo)!.id;
      const [clp] = await m.db.select().from(m.monedas).where(and(eq(m.monedas.empresaId, empresa), eq(m.monedas.codigo, "CLP")));
      const resultado = (await m.db.select().from(m.planCuentas).where(and(eq(m.planCuentas.empresaId, empresa), eq(m.planCuentas.codigoCuenta, "P.6"))))[0]!.id;
      const cabecera = { modalidad: "Servicio" as const, monedaId: clp!.id, tipoCambio: 1, fechaEmision: "2026-02-15", fechaVencimiento: "2026-02-15", fechaContabilizacion: "2026-02-15" };

      await cargar("porCobrar", filas(fila({ rut: CLIENTE, folio: "400", saldo: "900" })));
      const cliente = await socio(CLIENTE);
      const factura = (await m.listarDocumentosAbiertos(empresa, "Recibido", cliente)).find((d) => d.folio === "400")!;
      const nc = await m.crearDocumentoVenta(empresa, { clase: "Nota de Crédito", terceroId: cliente, tipoDocumentoId: tipo("61") }, ctx as never);
      await m.guardarDocumentoVentaYFinalizar(nc.id, empresa, guardarDocumentoVentaSchema.parse({
        ...cabecera, terceroId: cliente, tipoDocumentoId: tipo("61"), folio: "7", documentoReferenciaId: factura.id,
        lineas: [{ glosa: "Rebaja", cuentaIngresoId: resultado, cantidad: 1, precioUnitario: 400, esExento: true }],
      }), ctx as never, true);
      assert.equal((await m.listarDocumentosAbiertos(empresa, "Recibido", cliente)).find((d) => d.folio === "400")!.saldo, 500);

      await cargar("porPagar", filas(fila({ rut: PROVEEDOR, folio: "401", saldo: "900" })));
      const proveedor = await socio(PROVEEDOR);
      const compra = (await m.listarDocumentosAbiertos(empresa, "Efectuado", proveedor)).find((d) => d.folio === "401")!;
      const ncc = await m.crearDocumentoCompra(empresa, { docTipo: "nota_credito", terceroId: proveedor, tipoDocumentoId: tipo("61") } as never, ctx as never);
      await m.guardarDocumentoCompraYFinalizar(ncc.id, empresa, guardarDocumentoCompraSchema.parse({
        ...cabecera, docTipo: "nota_credito", terceroId: proveedor, tipoDocumentoId: tipo("61"), folio: "8", documentoBaseId: compra.id,
        lineas: [{ glosa: "Rebaja", cuentaImputacionId: resultado, cantidad: 1, precioUnitario: 400, esExento: true }],
      }), ctx as never, true);
      assert.equal((await m.listarDocumentosAbiertos(empresa, "Efectuado", proveedor)).find((d) => d.folio === "401")!.saldo, 500);
      // Con una nota vigente, la factura inicial no se anula: la nota quedaría suelta.
      await assert.rejects(m.anularDocumentoVenta(factura.id, empresa, "x", "2026-02-20", ctx as never), /sigue activo/);
      await assert.rejects(m.anularDocumentoCompra(compra.id, empresa, "x", "2026-02-20", ctx as never), /sigue activo/);
    });
  });

  /** El documento abierto del cliente con ese folio. */
  async function abierto(cliente: string, folio: string) {
    return (await m.listarDocumentosAbiertos(empresa, "Recibido", cliente)).find((d) => d.folio === folio);
  }
  const enCuenta = async (cuentaId: string) => (await m.db.select().from(m.asientosLineas).where(eq(m.asientosLineas.cuentaId, cuentaId))).map((l) => Number(l.montoDebeFuncional) + Number(l.montoHaberFuncional));

  test("decimales: la UF se cobra con los cuatro suyos y un peso no admite ninguno", async () => {
    await m.conFirma(firma, async () => {
      const cliente = await socio(CLIENTE);
      const antes = await saldo(cta.clientes);
      assert.equal((await cargar("porCobrar", filas(fila({ rut: CLIENTE, folio: "500", saldo: "1.2345", moneda: "UF", tipoCambio: "40000" })))).grabado, true);
      const uf = (await abierto(cliente, "500"))!;
      assert.deepEqual([uf.saldo, uf.decimales], [1.2345, 4]);
      await pagar("Recibido", cliente, uf.id, 1.0001, 40100);
      assert.equal((await abierto(cliente, "500"))!.saldo, 0.2344);
      await pagar("Recibido", cliente, uf.id, 0.2344, 40200);
      assert.equal(await abierto(cliente, "500"), undefined);
      assert.equal(await saldo(cta.clientes), antes);

      await cargar("porCobrar", filas(fila({ rut: CLIENTE, folio: "501", saldo: "100" })));
      const clp = (await abierto(cliente, "501"))!;
      await assert.rejects(pagar("Recibido", cliente, clp.id, 10.5), /admite 0 decimales/);
      await pagar("Recibido", cliente, clp.id, 100);
    });
  });

  test("decimales: en dólares los libros van en pesos enteros y una fracción antigua igual se cierra", async () => {
    await m.conFirma(firma, async () => {
      const cliente = await socio(CLIENTE);
      const antes = await saldo(cta.clientes);
      await cargar("porCobrar", filas(fila({ rut: CLIENTE, folio: "600", saldo: "100.33", moneda: "USD", tipoCambio: "900.55" })));
      assert.equal((await saldo(cta.clientes)) - antes, 90352);
      const usd = (await abierto(cliente, "600"))!;
      await pagar("Recibido", cliente, usd.id, 33.33, 950.77);
      assert.ok((await enCuenta(cta.clientes)).every(Number.isInteger));
      // Como quedaban antes: el asiento del documento con cuatro decimales en pesos.
      const [doc] = await m.db.select().from(m.documentosVenta).where(eq(m.documentosVenta.id, usd.id));
      const lineas = await m.db.select().from(m.asientosLineas).where(eq(m.asientosLineas.asientoId, doc!.asientoId!));
      for (const l of lineas) {
        const debe = Number(l.montoDebeFuncional) ? "90352.1815" : "0";
        const haber = Number(l.montoHaberFuncional) ? "90352.1815" : "0";
        await m.db.update(m.asientosLineas).set({ montoDebeFuncional: debe, montoHaberFuncional: haber }).where(eq(m.asientosLineas.id, l.id));
      }
      await pagar("Recibido", cliente, usd.id, 67, 950.77);
      assert.equal(await abierto(cliente, "600"), undefined);
      assert.equal(Math.round(((await saldo(cta.clientes)) - antes) * 1e4) / 1e4, 0);
    });
  });

  test("decimales: una venta en dólares se contabiliza en pesos enteros y sigue cuadrada", async () => {
    await m.conFirma(firma, async () => {
      const cliente = await socio(CLIENTE);
      const tipo = (await m.db.select().from(m.tiposDocumento)).find((t) => t.codigoSii === "34")!.id;
      const [usd] = await m.db.select().from(m.monedas).where(and(eq(m.monedas.empresaId, empresa), eq(m.monedas.codigo, "USD")));
      const venta = await m.crearDocumentoVenta(empresa, { clase: "Factura", terceroId: cliente, tipoDocumentoId: tipo }, ctx as never);
      await m.guardarDocumentoVentaYFinalizar(venta.id, empresa, guardarDocumentoVentaSchema.parse({
        modalidad: "Servicio", monedaId: usd!.id, tipoCambio: 901, fechaEmision: "2026-02-15", fechaVencimiento: "2026-02-15", fechaContabilizacion: "2026-02-15",
        terceroId: cliente, tipoDocumentoId: tipo, folio: "700",
        // Cada mitad son 450,5 pesos: redondeadas por separado sobraría uno.
        lineas: [
          { glosa: "A", cuentaIngresoId: cta.ingreso, cantidad: 1, precioUnitario: 0.5, esExento: true },
          { glosa: "B", cuentaIngresoId: cta.cambio, cantidad: 1, precioUnitario: 0.5, esExento: true },
        ],
      }), ctx as never, true);
      const [doc] = await m.db.select().from(m.documentosVenta).where(eq(m.documentosVenta.id, venta.id));
      const lineas = await m.db.select().from(m.asientosLineas).where(eq(m.asientosLineas.asientoId, doc!.asientoId!));
      const montos = lineas.map((l) => Number(l.montoDebeFuncional) - Number(l.montoHaberFuncional));
      assert.ok(montos.every(Number.isInteger));
      assert.equal(montos.reduce((a, x) => a + x, 0), 0);
      assert.equal(montos.find((x) => x > 0), 901);
    });
  });

  test("dólares: anular un pago y volver a cerrar con notas de crédito no deja pesos sueltos", async () => {
    await m.conFirma(firma, async () => {
      const tipos = await m.db.select().from(m.tiposDocumento);
      const nota = tipos.find((t) => t.codigoSii === "61")!.id;
      const [usd] = await m.db.select().from(m.monedas).where(and(eq(m.monedas.empresaId, empresa), eq(m.monedas.codigo, "USD")));
      const cabecera = { modalidad: "Servicio" as const, monedaId: usd!.id, tipoCambio: 950, fechaEmision: "2026-02-15", fechaVencimiento: "2026-02-15", fechaContabilizacion: "2026-02-15" };
      const cliente = await socio(CLIENTE);
      const proveedor = await socio(PROVEEDOR);
      const porPagar = async (folio: string) => (await m.listarDocumentosAbiertos(empresa, "Efectuado", proveedor)).find((d) => d.folio === folio);
      let n = 800;
      const ncVenta = async (documentoReferenciaId: string, monto: number) => {
        const nc = await m.crearDocumentoVenta(empresa, { clase: "Nota de Crédito", terceroId: cliente, tipoDocumentoId: nota }, ctx as never);
        await m.guardarDocumentoVentaYFinalizar(nc.id, empresa, guardarDocumentoVentaSchema.parse({
          ...cabecera, terceroId: cliente, tipoDocumentoId: nota, folio: String(++n), documentoReferenciaId,
          lineas: [{ glosa: "Rebaja", cuentaIngresoId: cta.ingreso, cantidad: 1, precioUnitario: monto, esExento: true }],
        }), ctx as never, true);
      };
      const ncCompra = async (documentoBaseId: string, monto: number) => {
        const nc = await m.crearDocumentoCompra(empresa, { docTipo: "nota_credito", terceroId: proveedor, tipoDocumentoId: nota } as never, ctx as never);
        await m.guardarDocumentoCompraYFinalizar(nc.id, empresa, guardarDocumentoCompraSchema.parse({
          ...cabecera, docTipo: "nota_credito", terceroId: proveedor, tipoDocumentoId: nota, folio: String(++n), documentoBaseId,
          lineas: [{ glosa: "Rebaja", cuentaImputacionId: cta.cambio, cantidad: 1, precioUnitario: monto, esExento: true }],
        }), ctx as never, true);
      };

      const antesClientes = await saldo(cta.clientes);
      await cargar("porCobrar", filas(fila({ rut: CLIENTE, folio: "810", saldo: "0.04", moneda: "USD", tipoCambio: "950" })));
      const venta = (await abierto(cliente, "810"))!;
      const { pago: cobro } = await pagar("Recibido", cliente, venta.id, 0.01, 950);
      await ncVenta(venta.id, 0.03);
      await m.anularPago(cobro.id, empresa, "x", ctx as never);
      await ncVenta(venta.id, 0.01);
      assert.equal(await abierto(cliente, "810"), undefined);
      assert.equal(Math.round(((await saldo(cta.clientes)) - antesClientes) * 1e4), 0);

      const antesProveedores = await saldo(cta.proveedores);
      await cargar("porPagar", filas(fila({ rut: PROVEEDOR, folio: "811", saldo: "0.04", moneda: "USD", tipoCambio: "950" })));
      const compra = (await porPagar("811"))!;
      const { pago } = await pagar("Efectuado", proveedor, compra.id, 0.01, 950);
      await ncCompra(compra.id, 0.03);
      await m.anularPago(pago.id, empresa, "x", ctx as never);
      await ncCompra(compra.id, 0.01);
      assert.equal(await porPagar("811"), undefined);
      assert.equal(Math.round(((await saldo(cta.proveedores)) - antesProveedores) * 1e4), 0);
    });
  });

  test("dólares: una nota de crédito parcial a la misma tasa no genera diferencia de cambio", async () => {
    await m.conFirma(firma, async () => {
      const nota = (await m.db.select().from(m.tiposDocumento)).find((t) => t.codigoSii === "61")!.id;
      const [usd] = await m.db.select().from(m.monedas).where(and(eq(m.monedas.empresaId, empresa), eq(m.monedas.codigo, "USD")));
      const cliente = await socio(CLIENTE);
      let n = 850;
      const nc = async (documentoReferenciaId: string, monto: number) => {
        const { id } = await m.crearDocumentoVenta(empresa, { clase: "Nota de Crédito", terceroId: cliente, tipoDocumentoId: nota }, ctx as never);
        await m.guardarDocumentoVentaYFinalizar(id, empresa, guardarDocumentoVentaSchema.parse({
          modalidad: "Servicio", monedaId: usd!.id, tipoCambio: 950, fechaEmision: "2026-02-15", fechaVencimiento: "2026-02-15", fechaContabilizacion: "2026-02-15",
          terceroId: cliente, tipoDocumentoId: nota, folio: String(++n), documentoReferenciaId,
          lineas: [{ glosa: "Rebaja", cuentaIngresoId: cta.ingreso, cantidad: 1, precioUnitario: monto, esExento: true }],
        }), ctx as never, true);
      };
      const libros = async (antes: number) => Math.round(((await saldo(cta.clientes)) - antes) * 1e4) / 1e4;

      let antes = await saldo(cta.clientes);
      await cargar("porCobrar", filas(fila({ rut: CLIENTE, folio: "860", saldo: "1000.02", moneda: "USD", tipoCambio: "950" })));
      let cambios = (await enCuenta(cta.cambio)).length;
      await nc((await abierto(cliente, "860"))!.id, 0.01);
      assert.equal(await libros(antes), 950010);
      assert.equal((await enCuenta(cta.cambio)).length, cambios);

      // Si al anular pagos los libros quedan más de un peso aparte, la diferencia sí va a cambio.
      antes = await saldo(cta.clientes);
      await cargar("porCobrar", filas(fila({ rut: CLIENTE, folio: "861", saldo: "0.12", moneda: "USD", tipoCambio: "950" })));
      const factura = (await abierto(cliente, "861"))!;
      const cobros = [];
      for (let i = 0; i < 11; i++) cobros.push((await pagar("Recibido", cliente, factura.id, 0.01, 950)).pago.id);
      for (const id of cobros.filter((_, i) => i % 2 === 0)) await m.anularPago(id, empresa, "x", ctx as never);
      assert.equal(await libros(antes), 64);
      cambios = (await enCuenta(cta.cambio)).length;
      await nc(factura.id, 0.07);
      assert.equal(await libros(antes), 0);
      assert.equal((await enCuenta(cta.cambio)).length, cambios + 1);
    });
  });

  test("dólares: veintiún abonos parciales a un proveedor no dejan los libros en negativo", async () => {
    await m.conFirma(firma, async () => {
      const proveedor = await socio(PROVEEDOR);
      const antes = await saldo(cta.proveedores);
      await cargar("porPagar", filas(fila({ rut: PROVEEDOR, folio: "870", saldo: "0.22", moneda: "USD", tipoCambio: "950" })));
      const id = (await m.listarDocumentosAbiertos(empresa, "Efectuado", proveedor)).find((d) => d.folio === "870")!.id;
      for (let i = 0; i < 22; i++) await pagar("Efectuado", proveedor, id, 0.01, 950);
      assert.equal(Math.round(((await saldo(cta.proveedores)) - antes) * 1e4), 0);
    });
  });

  test("dólares: una fracción antigua en libros se cierra también con una nota de crédito de compra", async () => {
    await m.conFirma(firma, async () => {
      const nota = (await m.db.select().from(m.tiposDocumento)).find((t) => t.codigoSii === "61")!.id;
      const [usd] = await m.db.select().from(m.monedas).where(and(eq(m.monedas.empresaId, empresa), eq(m.monedas.codigo, "USD")));
      const proveedor = await socio(PROVEEDOR);
      const antes = await saldo(cta.proveedores);
      await cargar("porPagar", filas(fila({ rut: PROVEEDOR, folio: "880", saldo: "100", moneda: "USD", tipoCambio: "950" })));
      const id = (await m.listarDocumentosAbiertos(empresa, "Efectuado", proveedor)).find((d) => d.folio === "880")!.id;
      const [doc] = await m.db.select().from(m.documentosCompra).where(eq(m.documentosCompra.id, id));
      for (const l of await m.db.select().from(m.asientosLineas).where(eq(m.asientosLineas.asientoId, doc!.asientoId!))) {
        await m.db.update(m.asientosLineas).set({
          montoDebeFuncional: Number(l.montoDebeFuncional) ? "95000.25" : "0",
          montoHaberFuncional: Number(l.montoHaberFuncional) ? "95000.25" : "0",
        }).where(eq(m.asientosLineas.id, l.id));
      }
      const { id: ncId } = await m.crearDocumentoCompra(empresa, { docTipo: "nota_credito", terceroId: proveedor, tipoDocumentoId: nota } as never, ctx as never);
      await m.guardarDocumentoCompraYFinalizar(ncId, empresa, guardarDocumentoCompraSchema.parse({
        modalidad: "Servicio", monedaId: usd!.id, tipoCambio: 950, fechaEmision: "2026-02-15", fechaVencimiento: "2026-02-15", fechaContabilizacion: "2026-02-15",
        docTipo: "nota_credito", terceroId: proveedor, tipoDocumentoId: nota, folio: "881", documentoBaseId: id,
        lineas: [{ glosa: "Rebaja", cuentaImputacionId: cta.cambio, cantidad: 1, precioUnitario: 100, esExento: true }],
      }), ctx as never, true);
      assert.equal(Math.round(((await saldo(cta.proveedores)) - antes) * 1e4), 0);
    });
  });

  test("dólares: el peso de redondeo de una venta no toca el IVA", async () => {
    await m.conFirma(firma, async () => {
      const cliente = await socio(CLIENTE);
      const tipo = (await m.db.select().from(m.tiposDocumento)).find((t) => t.codigoSii === "33")!.id;
      const [usd] = await m.db.select().from(m.monedas).where(and(eq(m.monedas.empresaId, empresa), eq(m.monedas.codigo, "USD")));
      const [iva] = await m.db.select().from(m.impuestos).where(and(eq(m.impuestos.empresaId, empresa), eq(m.impuestos.tipo, "IVA Débito")));
      await m.db.update(m.impuestos).set({ cuentaContableId: cta.proveedores }).where(eq(m.impuestos.id, iva!.id));
      const venta = await m.crearDocumentoVenta(empresa, { clase: "Factura", terceroId: cliente, tipoDocumentoId: tipo }, ctx as never);
      await m.guardarDocumentoVentaYFinalizar(venta.id, empresa, guardarDocumentoVentaSchema.parse({
        modalidad: "Servicio", monedaId: usd!.id, tipoCambio: 950, fechaEmision: "2026-02-15", fechaVencimiento: "2026-02-15", fechaContabilizacion: "2026-02-15",
        terceroId: cliente, tipoDocumentoId: tipo, folio: "890",
        lineas: [
          { glosa: "A", cuentaIngresoId: cta.ingreso, cantidad: 1, precioUnitario: 0.03, impuestoId: iva!.id },
          { glosa: "B", cuentaIngresoId: cta.cambio, cantidad: 1, precioUnitario: 0.03, impuestoId: iva!.id },
        ],
      }), ctx as never, true);
      const [doc] = await m.db.select().from(m.documentosVenta).where(eq(m.documentosVenta.id, venta.id));
      const lineas = await m.db.select().from(m.asientosLineas).where(eq(m.asientosLineas.asientoId, doc!.asientoId!));
      const haber = lineas.map((l) => Number(l.montoHaberFuncional)).filter(Boolean).sort((a, b) => a - b);
      assert.deepEqual(haber, [19, 28, 29]);
      assert.equal(lineas.reduce((a, l) => a + Number(l.montoDebeFuncional) - Number(l.montoHaberFuncional), 0), 0);
    });
  });

  test("dólares: la resta de saldos no pierde un peso, y no se aplica ni un diezmilésimo de más", async () => {
    await m.conFirma(firma, async () => {
      const cliente = await socio(CLIENTE);
      const antes = await saldo(cta.clientes);
      await cargar("porCobrar", filas(fila({ rut: CLIENTE, folio: "900", saldo: "100.33", moneda: "USD", tipoCambio: "950" })));
      const usd = (await abierto(cliente, "900"))!;
      const cambios = (await enCuenta(cta.cambio)).length;
      await pagar("Recibido", cliente, usd.id, 100, 950);
      // 0,33 × 950 = 313,5 → quedan 314 en libros y a la misma tasa no hay diferencia de cambio.
      assert.equal(Math.round(((await saldo(cta.clientes)) - antes) * 1e4) / 1e4, 314);
      assert.equal((await enCuenta(cta.cambio)).length, cambios);
      await pagar("Recibido", cliente, usd.id, 0.33, 950);

      await cargar("porCobrar", filas(fila({ rut: CLIENTE, folio: "901", saldo: "100" })));
      const clp = (await abierto(cliente, "901"))!;
      await assert.rejects(pagar("Recibido", cliente, clp.id, 100.004), /supera su saldo/);
      await pagar("Recibido", cliente, clp.id, 100);
    });
  });
});
