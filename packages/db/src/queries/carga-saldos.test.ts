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
  const cta = {} as Record<"banco" | "clientes" | "proveedores" | "puente" | "otraPuente" | "cambio", string>;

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
      const uf = await cargar("porCobrar", filas(fila({ rut: CLIENTE, folio: "150", saldo: "1.2345", moneda: "UF", tipoCambio: "40000" })), false);
      assert.match(uf.errores[0]!.mensaje, /admite 2 decimales/);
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
});
