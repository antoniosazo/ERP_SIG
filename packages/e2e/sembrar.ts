/**
 * Siembra la base LOCAL para las pruebas de pantalla: una firma, tres usuarios (administrador,
 * contador y asistente) y una empresa con su ejercicio. Solo corre contra el Postgres local:
 * se niega a seguir si las URLs no apuntan a localhost.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { calcularDigitoVerificador } from "@erp/shared";
import { ENTORNO_LOCAL } from "./entorno";

for (const [k, v] of Object.entries(ENTORNO_LOCAL)) process.env[k] = v;
for (const k of ["PLATAFORMA_DATABASE_URL", "FIRMAS_DATABASE_URL"]) {
  if (!/@(localhost|127\.0\.0\.1)[:/]/.test(process.env[k] ?? "")) throw new Error(`${k} no apunta a localhost: no se siembra`);
}

const m = await import("@erp/db");
const sufijo = Date.now().toString().slice(-7);
const PASSWORD = "Prueba-e2e-2026";
const correo = (n: string) => `${n}.${sufijo}@e2e.local`;

await m.migrarPlataforma();
const firma = await m.crearFirmaContable({ rut: `9${sufijo}-1`, razonSocial: "Firma E2E", planContratado: "Profesional", estado: "Activa" });

const rutDe = (cuerpo: number) => `${cuerpo}-${calcularDigitoVerificador(String(cuerpo))}`;

const ctxAuditoria = { usuarioId: "", usuarioNombre: "Siembra" };

/** Crea una empresa con ejercicios 2025–2027 desbloqueados. */
async function crearEmpresa(razonSocial: string, rut: string, aplicaIfrs: boolean) {
  const [clp] = await m.db.select().from(m.monedas).where(and(isNull(m.monedas.empresaId), eq(m.monedas.codigo, "CLP")));
  const [plantilla] = await m.db.select().from(m.planCuentasPlantillas).limit(1);
  const e = await m.crearEmpresaConInicializacion({
    rut, razonSocial, giro: "Pruebas", regimenTributario: "General",
    monedaFuncionalId: clp!.id, permiteMultimoneda: true, aplicaIfrs,
    planCuentasPlantillaId: plantilla!.id, fechaPrimerPeriodoContable: "2025-01-01", estado: "Activa",
  } as never);
  for (const anio of [2025, 2026, 2027]) await m.generarEjercicio(e.id, anio);
  await m.db.update(m.periodosContables).set({ estado: "Desbloqueado" }).where(eq(m.periodosContables.empresaId, e.id));
  return e;
}

/** Un ingreso de 1.000.000 y un gasto de 400.000 en 2025: el resultado del año es 600.000. */
async function sembrarMovimientos2025(empresaId: string, usuarioId: string) {
  const plan = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresaId));
  const id = (codigo: string) => plan.find((c) => c.codigoCuenta === codigo)!.id;
  const ctx = { ...ctxAuditoria, usuarioId };
  const asiento = (glosa: string, debe: string, haber: string, monto: number) =>
    m.guardarAsientoManual(empresaId, { fecha: "2025-06-15", glosa, tipo: "traspaso", libro: "Ambos", contabilizar: true, lineas: [{ cuentaId: id(debe), debe: monto, haber: 0 }, { cuentaId: id(haber), debe: 0, haber: monto }] } as never, null, ctx);
  await asiento("Venta 2025", "1.1.1", "4.1.1", 1_000_000);
  await asiento("Arriendo 2025", "5.2.2", "1.1.1", 400_000);
}

/**
 * Documentos del SII ya bajados a la bandeja (la descarga real no se prueba: necesita las claves de una empresa).
 * Con reglas, hay cuenta de gasto e ingreso generales; sin ellas, cargar una compra debe fallar con su motivo.
 */
async function sembrarSii(empresaId: string, conReglas: boolean) {
  const [empresa] = await m.db.select().from(m.empresas).where(eq(m.empresas.id, empresaId));
  const plan = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresaId));
  const id = (codigo: string) => plan.find((c) => c.codigoCuenta === codigo)!.id;
  if (conReglas) {
    await m.guardarReglaDeterminacion(empresaId, { contexto: "compra", rol: "gasto", cuentaId: id("5.2.2") });
    await m.guardarReglaDeterminacion(empresaId, { contexto: "venta", rol: "ingreso", cuentaId: id("4.1.2") });
  }
  const proveedor = { rut: "76444444-9", razon: "Proveedor SII SA" };
  const cliente = { rut: "76222222-7", razon: "Cliente SII SA" };
  const dte = (tipoDte: number, folio: string, neto: number, iva: number, linea: string, extra: Record<string, unknown> = {}) => ({
    tipoDte, folio, fechaEmision: "2026-12-10", rutEmisor: proveedor.rut, razonSocialEmisor: proveedor.razon, rutReceptor: empresa!.rut, razonSocialReceptor: empresa!.razonSocial,
    montoNeto: iva ? neto : 0, montoExento: iva ? 0 : neto, montoIva: iva, montoTotal: neto + iva,
    lineas: [{ nroLinea: 1, nombre: linea, cantidad: 1, precioUnitario: neto, montoItem: neto, exento: !iva }], referencias: [], ...extra,
  });
  if (conReglas) {
    await m.guardarDtesEnBandeja(empresaId, "compra", [
      dte(33, "5001", 100_000, 19_000, "Asesoría tributaria"),
      dte(34, "5002", 50_000, 0, "Arriendo de bodega"),
      dte(33, "5003", 30_000, 5_700, "Útiles de oficina"),
      dte(61, "5004", 10_000, 1_900, "Rebaja de precio", { referencias: [{ tipoDocRef: "33", folioRef: "9999", razonRef: "Corrige monto" }] }),
    ]);
    await m.guardarDtesEnBandeja(empresaId, "venta", [
      dte(33, "7001", 200_000, 38_000, "Servicio de contabilidad", { rutEmisor: empresa!.rut, razonSocialEmisor: empresa!.razonSocial, rutReceptor: cliente.rut, razonSocialReceptor: cliente.razon }),
    ]);
  } else {
    await m.guardarDtesEnBandeja(empresaId, "compra", [dte(33, "6001", 80_000, 15_200, "Servicio de aseo")]);
  }
}

/**
 * Empresa para cobros y cheques: un cliente, una cuenta bancaria, los métodos de pago y cinco
 * facturas exentas (en pesos) pendientes de cobro.
 */
async function sembrarCobros(empresaId: string, usuarioId: string) {
  const ctx = { ...ctxAuditoria, usuarioId };
  const [tipo] = await m.db.select().from(m.tiposDocumento).where(eq(m.tiposDocumento.codigoSii, "34"));
  const monedas = await m.db.select().from(m.monedas).where(eq(m.monedas.empresaId, empresaId));
  const clp = monedas.find((x) => x.codigo === "CLP")!;
  const plan = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresaId));
  const id = (codigo: string) => plan.find((c) => c.codigoCuenta === codigo)!.id;
  const cliente = (await m.crearTercero(empresaId, { rut: "76222222-7", razonSocial: "Cliente Prueba SA", tipoTercero: "Cliente" })).id;
  await m.db.update(m.terceros).set({ cuentaContableAsociadaId: id("1.1.2") }).where(eq(m.terceros.id, cliente));
  const proveedor = (await m.crearTercero(empresaId, { rut: "76444444-9", razonSocial: "Proveedor Prueba SA", tipoTercero: "Proveedor" })).id;
  await m.db.update(m.terceros).set({ cuentaContableAsociadaId: id("2.1.1") }).where(eq(m.terceros.id, proveedor));
  const [banco] = await m.db.select().from(m.bancos).limit(1);
  const [cuentaBancaria] = await m.db.insert(m.cuentasBancarias).values({ empresaId, bancoId: banco!.id, numeroCuenta: "123456", monedaId: clp.id, cuentaContableId: id("1.1.1") }).returning();
  // Cuenta transitoria donde quedan los cheques recibidos hasta depositarlos.
  const { id: _id, createdAt: _c, updatedAt: _u, ...base } = plan.find((c) => c.codigoCuenta === "1.1.3")!;
  const [cartera] = await m.db.insert(m.planCuentas).values({ ...base, clase: "Activo", tipoCuenta: "Otra", codigoCuenta: "1.1.9", nombreCuenta: "Cheques en cartera" } as never).returning();
  await m.db.insert(m.metodosPago).values([
    { empresaId, sentido: "Ambos", nombre: "Transferencia", tipo: "Transferencia", cuentaBancariaId: cuentaBancaria!.id },
    { empresaId, sentido: "Ambos", nombre: "Cheque", tipo: "Cheque", cuentaContableId: cartera!.id },
  ] as never);
  const { guardarDocumentoVentaSchema } = await import("@erp/shared");
  let folio = 100;
  for (const monto of [100_000, 100_000, 50_000, 70_000, 80_000]) {
    await m.crearYGuardarDocumentoVenta(empresaId, "Factura", guardarDocumentoVentaSchema.parse({
      terceroId: cliente, tipoDocumentoId: tipo!.id, folio: String(++folio), fechaEmision: "2026-12-10", fechaVencimiento: "2026-12-10", fechaContabilizacion: "2026-12-10",
      monedaId: clp.id, tipoCambio: 1, lineas: [{ glosa: "Servicio", cuentaIngresoId: id("4.1.2"), cantidad: 1, precioUnitario: monto, esExento: true }],
    }), ctx, true);
  }
}

/**
 * Empresa para bancos: una cuenta en pesos y otra en dólares del mismo banco, una plantilla de
 * cartola CSV (fecha;descripción;documento;monto con signo) y tres asientos en la cuenta de banco
 * para calzar con la cartola. Una cuenta de gasto y otra de ingreso para registrar desde la cartola.
 */
async function sembrarBancos(empresaId: string, usuarioId: string) {
  const ctx = { ...ctxAuditoria, usuarioId };
  const monedas = await m.db.select().from(m.monedas).where(eq(m.monedas.empresaId, empresaId));
  const clp = monedas.find((x) => x.codigo === "CLP")!;
  const usd = monedas.find((x) => x.codigo === "USD")!;
  const plan = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresaId));
  const id = (codigo: string) => plan.find((c) => c.codigoCuenta === codigo)!.id;
  const [banco] = await m.db.select().from(m.bancos).limit(1);
  const { id: _id, createdAt: _c, updatedAt: _u, ...base } = plan.find((c) => c.codigoCuenta === "1.1.3")!;
  const [cuentaUsd] = await m.db.insert(m.planCuentas).values({ ...base, clase: "Activo", tipoCuenta: "Otra", codigoCuenta: "1.1.8", nombreCuenta: "Banco en dólares" } as never).returning();
  const [cuentaClp] = await m.db.insert(m.cuentasBancarias).values({ empresaId, bancoId: banco!.id, numeroCuenta: "111111", monedaId: clp.id, cuentaContableId: id("1.1.1") }).returning();
  await m.db.insert(m.metodosPago).values({ empresaId, sentido: "Ambos", nombre: "Transferencia", tipo: "Transferencia", cuentaBancariaId: cuentaClp!.id } as never);
  await m.db.insert(m.cuentasBancarias).values({ empresaId, bancoId: banco!.id, numeroCuenta: "222222", alias: "USD", monedaId: usd.id, cuentaContableId: cuentaUsd!.id });
  const [formato] = await m.db.insert(m.cartolasFormatos).values({
    bancoId: banco!.id, empresaId, nombre: "CSV de prueba", tipoArchivo: "CsvTxtDelimitado", codificacion: "UTF-8", separador: ";",
    filasOmitirInicio: 1, filasOmitirFin: 0, formatoFecha: "dd/mm/aaaa", formatoNumero: "SinMilesDecimalPunto", reglaSigno: "ColumnaConSigno",
  }).returning();
  await m.db.insert(m.cartolasFormatoCampos).values([
    { formatoId: formato!.id, campoDestino: "Fecha", columnaIndice: 0 },
    { formatoId: formato!.id, campoDestino: "Descripcion", columnaIndice: 1 },
    { formatoId: formato!.id, campoDestino: "NroDocumento", columnaIndice: 2 },
    { formatoId: formato!.id, campoDestino: "MontoConSigno", columnaIndice: 3 },
  ]);
  // Lo que ya está en los libros: un depósito, un pago y un depósito sin cartola que lo respalde todavía.
  const asiento = (fecha: string, glosa: string, debe: string, haber: string, monto: number) =>
    m.guardarAsientoManual(empresaId, { fecha, glosa, tipo: "traspaso", libro: "Ambos", contabilizar: true, lineas: [{ cuentaId: id(debe), debe: monto, haber: 0 }, { cuentaId: id(haber), debe: 0, haber: monto }] } as never, null, ctx);
  await asiento("2026-12-05", "Depósito de cliente", "1.1.1", "4.1.2", 100_000);
  await asiento("2026-12-06", "Pago de arriendo", "5.2.2", "1.1.1", 30_000);
  await asiento("2026-12-02", "Depósito en garantía", "1.1.1", "4.1.2", 77_000);
}

/**
 * Empresa para socios de negocio, con IFRS: un cliente con cinco facturas (100.000, 100.000,
 * 50.000, 70.000 y 80.000), un cobro de 30.000 y un asiento que afecta al cliente solo en el libro IFRS.
 */
async function sembrarSocios(empresaId: string, usuarioId: string) {
  const ctx = { ...ctxAuditoria, usuarioId };
  await sembrarCobros(empresaId, usuarioId);
  const terceros = await m.db.select().from(m.terceros).where(eq(m.terceros.empresaId, empresaId));
  const cliente = terceros.find((t) => t.tipoTercero === "Cliente")!;
  const [factura] = await m.db.select().from(m.documentosVenta).where(and(eq(m.documentosVenta.empresaId, empresaId), eq(m.documentosVenta.folio, "101")));
  const [metodo] = await m.db.select().from(m.metodosPago).where(and(eq(m.metodosPago.empresaId, empresaId), eq(m.metodosPago.nombre, "Transferencia")));
  await m.registrarPago(empresaId, {
    tipo: "Recibido", terceroId: cliente.id, fechaPago: "2026-12-12", fechaContabilizacion: "2026-12-12",
    medios: [{ metodoPagoId: metodo!.id, monto: 30_000 }], aplicaciones: [{ documentoId: factura!.id, monto: 30_000 }],
  } as never, ctx);
  const plan = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresaId));
  const id = (codigo: string) => plan.find((c) => c.codigoCuenta === codigo)!.id;
  await m.guardarAsientoManual(empresaId, {
    fecha: "2026-12-13", glosa: "Ajuste IFRS del cliente", tipo: "traspaso", libro: "IFRS", contabilizar: true,
    lineas: [{ cuentaId: id("1.1.2"), terceroId: cliente.id, debe: 25_000, haber: 0 }, { cuentaId: id("4.1.2"), debe: 0, haber: 25_000 }],
  } as never, null, ctx);
}

/**
 * Empresa para inventario: dos productos con su cuenta de existencias, una segunda bodega y los
 * conceptos de ajuste con su contrapartida (inventario inicial contra Capital, merma contra gasto).
 */
async function sembrarInventario(empresaId: string) {
  const ctx = { ...ctxAuditoria, usuarioId: null } as never;
  const { crearProductoGrupoSchema, crearProductoSchema, crearAlmacenSchema } = await import("@erp/shared");
  const plan = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresaId));
  const id = (codigo: string) => plan.find((c) => c.codigoCuenta === codigo)!.id;
  const { id: _id, createdAt: _c, updatedAt: _u, ...base } = plan.find((c) => c.codigoCuenta === "1.1.3")!;
  const [existencias] = await m.db.insert(m.planCuentas).values({ ...base, clase: "Activo", tipoCuenta: "Otra", codigoCuenta: "1.1.5", nombreCuenta: "Existencias" } as never).returning();
  const grupo = await m.crearProductoGrupo(empresaId, crearProductoGrupoSchema.parse({ codigo: "G", nombre: "Grupo", cuentaInventarioDefaultId: existencias!.id, cuentaAumentoLibroMayorDefaultId: id("4.2.1"), cuentaReduccionLibroMayorDefaultId: id("5.2.4") }));
  const bomba = await m.crearProducto(empresaId, crearProductoSchema.parse({ nombre: "Bomba", grupoId: grupo.id, esCompra: true, esVenta: true, esInventario: true }));
  const valvula = await m.crearProducto(empresaId, crearProductoSchema.parse({ nombre: "Válvula", grupoId: grupo.id, esCompra: true, esVenta: true, esInventario: true }));
  await m.crearAlmacen(empresaId, crearAlmacenSchema.parse({ codigo: "B2", nombre: "Bodega 2" }), ctx);
  const conceptos = await m.listarConceptosAjuste(empresaId);
  const concepto = (clase: string, nombre: string) => conceptos.find((c) => c.clase === clase && c.nombre === nombre)!;
  await m.editarConceptoAjuste(empresaId, concepto("entrada", "Inventario inicial").id, { nombre: "Inventario inicial", cuentaId: id("3.1"), activo: true }, ctx);
  await m.editarConceptoAjuste(empresaId, concepto("salida", "Merma").id, { nombre: "Merma", cuentaId: id("5.2.4"), activo: true }, ctx);
  return { bomba: bomba.id, valvula: valvula.id };
}

/**
 * Empresa para los maestros de inventario: lo de inventario, más 10 Bombas a 1.000 que entran a la Bodega 2
 * (el almacén principal queda sin stock y la Bodega 2 con él).
 */
async function sembrarMaestrosInv(empresaId: string, usuarioId: string) {
  const { bomba } = await sembrarInventario(empresaId);
  const ctx = { ...ctxAuditoria, usuarioId };
  const plan = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresaId));
  const capital = plan.find((c) => c.codigoCuenta === "3.1")!.id;
  const almacenes = await m.listarAlmacenes(empresaId);
  const conceptos = await m.listarConceptosAjuste(empresaId);
  const existencias = plan.find((c) => c.codigoCuenta === "1.1.5")!.id;
  await m.crearAjusteStock(empresaId, {
    clase: "entrada", fecha: "2026-12-01", conceptoId: conceptos.find((c) => c.clase === "entrada" && c.nombre === "Inventario inicial")!.id,
    lineas: [{ productoId: bomba, almacenId: almacenes.find((a) => a.codigo === "B2")!.id, cantidad: 10, costoUnitario: 1000, cuentaId: capital }],
  } as never, ctx);
  void existencias;
}

/**
 * Empresa para vender con inventario: 10 Bombas a 1.000 en el almacén principal, un cliente, y las cuentas
 * de ingreso y de costo de venta en el grupo del producto.
 */
async function sembrarVentasInv(empresaId: string, usuarioId: string) {
  const { bomba } = await sembrarInventario(empresaId);
  const ctx = { ...ctxAuditoria, usuarioId };
  const plan = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresaId));
  const id = (codigo: string) => plan.find((c) => c.codigoCuenta === codigo)!.id;
  await m.db.update(m.productosGrupos).set({ cuentaIngresoDefaultId: id("4.1.1"), cuentaCostoVentaDefaultId: id("5.1") }).where(eq(m.productosGrupos.empresaId, empresaId));
  const cliente = (await m.crearTercero(empresaId, { rut: "76222222-7", razonSocial: "Cliente Prueba SA", tipoTercero: "Cliente" })).id;
  await m.db.update(m.terceros).set({ cuentaContableAsociadaId: id("1.1.2") }).where(eq(m.terceros.id, cliente));
  const conceptos = await m.listarConceptosAjuste(empresaId);
  await m.crearAjusteStock(empresaId, {
    clase: "entrada", fecha: "2026-12-01", conceptoId: conceptos.find((c) => c.clase === "entrada" && c.nombre === "Inventario inicial")!.id,
    lineas: [{ productoId: bomba, cantidad: 5, costoUnitario: 800, cuentaId: id("3.1") }],
  } as never, ctx);
  // Una segunda entrada a otro precio: el costo promedio queda en 1.000 y no en el último costo (1.200).
  await m.crearAjusteStock(empresaId, {
    clase: "entrada", fecha: "2026-12-02", conceptoId: conceptos.find((c) => c.clase === "entrada" && c.nombre === "Inventario inicial")!.id,
    lineas: [{ productoId: bomba, cantidad: 5, costoUnitario: 1200, cuentaId: id("3.1") }],
  } as never, ctx);
}

/**
 * Empresa para anticipos a proveedores: un proveedor, la cuenta de «Anticipos a proveedores» y una orden de
 * compra abierta de 100.000 (un servicio exento).
 */
async function sembrarAnticipos(empresaId: string, usuarioId: string) {
  const ctx = { ...ctxAuditoria, usuarioId };
  const { guardarDocumentoCompraSchema } = await import("@erp/shared");
  const plan = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresaId));
  const id = (codigo: string) => plan.find((c) => c.codigoCuenta === codigo)!.id;
  const { id: _id, createdAt: _c, updatedAt: _u, ...base1 } = plan.find((c) => c.codigoCuenta === "1.1.3")!;
  const [anticipos] = await m.db.insert(m.planCuentas).values({ ...base1, clase: "Activo", tipoCuenta: "Otra", codigoCuenta: "1.1.7", nombreCuenta: "Anticipos a proveedores" } as never).returning();
  await m.guardarReglaDeterminacion(empresaId, { contexto: "compra", rol: "anticipo_proveedor", cuentaId: anticipos!.id });
  const proveedor = (await m.crearTercero(empresaId, { rut: "76444444-9", razonSocial: "Proveedor Prueba SA", tipoTercero: "Proveedor" })).id;
  await m.db.update(m.terceros).set({ cuentaContableAsociadaId: id("2.1.1") }).where(eq(m.terceros.id, proveedor));
  const clp = (await m.db.select().from(m.monedas).where(eq(m.monedas.empresaId, empresaId))).find((x) => x.codigo === "CLP")!.id;
  const orden = await m.crearDocumentoCompra(empresaId, { docTipo: "pedido", terceroId: proveedor } as never, ctx);
  const linea = { modalidad: "Servicio", glosa: "Servicio importado", cuentaImputacionId: id("5.2.2"), cantidad: 1, precioUnitario: 100_000, esExento: true };
  await m.guardarDocumentoCompraYFinalizar(orden.id, empresaId, guardarDocumentoCompraSchema.parse({
    docTipo: "pedido", tipoDocumentoId: null, modalidad: "Servicio", terceroId: proveedor, fechaEmision: "2026-12-02", fechaVencimiento: "2026-12-02", fechaContabilizacion: "2026-12-02", monedaId: clp, tipoCambio: 1, lineas: [linea],
  }), ctx, true);
}

/**
 * Empresa para activos fijos: un proveedor, una cuenta donde se imputan las compras de activos
 * (1.2.3, tipo «Activo fijo») y una clase «Equipos» con todas sus cuentas en el libro Tributario.
 */
async function sembrarActivos(empresaId: string) {
  const { crearClaseActivoFijoSchema } = await import("@erp/shared");
  const plan = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresaId));
  const id = (codigo: string) => plan.find((c) => c.codigoCuenta === codigo)!.id;
  const proveedor = (await m.crearTercero(empresaId, { rut: "76444444-9", razonSocial: "Proveedor Prueba SA", tipoTercero: "Proveedor" })).id;
  await m.db.update(m.terceros).set({ cuentaContableAsociadaId: id("2.1.1") }).where(eq(m.terceros.id, proveedor));
  const nueva = async (codigoCuenta: string, nombreCuenta: string, base: string, cambios: Record<string, unknown> = {}) => {
    const { id: _id, createdAt: _c, updatedAt: _u, ...resto } = plan.find((c) => c.codigoCuenta === base)!;
    return (await m.db.insert(m.planCuentas).values({ ...resto, codigoCuenta, nombreCuenta, ...cambios } as never).returning())[0]!.id;
  };
  const porCapitalizar = await nueva("1.2.3", "Activos por capitalizar", "1.2.1", { tipoCuenta: "ActivoFijo" });
  const valorLibroBaja = await nueva("1.2.8", "Valor libro de bajas", "1.1.3", { clase: "Activo", tipoCuenta: "Otra" });
  const gastoDep = await nueva("5.4.1", "Gasto por depreciación", "5.2.4");
  const clase = await m.crearClaseActivoFijo(empresaId, crearClaseActivoFijoSchema.parse({ codigo: "EQ", nombre: "Equipos", tipoActivo: "Tangible" }));
  await m.guardarCuentasClase(clase.id, empresaId, {
    libro: "Tributario", ctaActivo: id("1.2.1"), ctaDepAcumulada: id("1.2.2"), ctaGastoDep: gastoDep, ctaCompensacionCapitalizacion: porCapitalizar,
    ctaUtilidadBaja: id("4.2.1"), ctaPerdidaBaja: id("5.3"), ctaValorLibroBaja: valorLibroBaja,
  });
}

/**
 * Empresa para el cierre de activos fijos: un equipo de 1.200.000 con vida de 12 meses, capitalizado en
 * enero de 2025 y depreciado de enero a noviembre (100.000 al mes). Falta la depreciación de diciembre,
 * y de 2025 solo están bloqueados enero a noviembre.
 */
async function sembrarCierreActivos(empresaId: string, usuarioId: string) {
  await sembrarActivos(empresaId);
  const ctx = { ...ctxAuditoria, usuarioId };
  const [clase] = await m.db.select().from(m.activosFijosClases).where(eq(m.activosFijosClases.empresaId, empresaId));
  const activo = await m.crearActivoFijo(empresaId, {
    descripcion: "Equipo de cierre", claseId: clase!.id,
    valoraciones: [{ libro: "Tributario", metodoDep: "Lineal", reglaInicio: "Inicio de mes", reglaBaja: "Hasta mes anterior", fechaInicioDep: "2025-01-01", vidaUtilMeses: 12, valorResidual: 0, regimenDepreciacion: "Normal" }],
  } as never, ctx);
  await m.capitalizarActivo(activo.id, empresaId, { fecha: "2025-01-02", lineas: [{ libro: "Tributario", importe: 1_200_000 }] }, ctx);
  const periodos = (await m.db.select().from(m.periodosContables).where(and(eq(m.periodosContables.empresaId, empresaId), eq(m.periodosContables.anio, 2025)))).sort((a, b) => a.mes - b.mes);
  for (const periodo of periodos.filter((x) => x.mes <= 11)) await m.ejecutarDepreciacion(empresaId, { libro: "Tributario", periodoId: periodo.id, modo: "real" }, ctx);
  await m.db.update(m.periodosContables).set({ estado: "Bloqueado" }).where(inArray(m.periodosContables.id, periodos.filter((x) => x.mes <= 11).map((x) => x.id)));
}

/**
 * Empresa para moneda extranjera: un cliente, cuentas que admiten cualquier moneda (clientes, ingresos
 * y un banco en dólares) y la cuenta donde va la diferencia de cambio.
 */
async function sembrarMoneda(empresaId: string) {
  const plan = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresaId));
  const id = (codigo: string) => plan.find((c) => c.codigoCuenta === codigo)!.id;
  await m.db.update(m.planCuentas).set({ modoMoneda: "Cualquiera" }).where(inArray(m.planCuentas.id, [id("1.1.2"), id("4.1.2")]));
  const nueva = async (codigoCuenta: string, nombreCuenta: string, base: string, cambios: Record<string, unknown> = {}) => {
    const { id: _id, createdAt: _c, updatedAt: _u, ...resto } = plan.find((c) => c.codigoCuenta === base)!;
    return (await m.db.insert(m.planCuentas).values({ ...resto, codigoCuenta, nombreCuenta, ...cambios } as never).returning())[0]!.id;
  };
  const bancoUsd = await nueva("1.1.8", "Banco en dólares", "1.1.3", { clase: "Activo", tipoCuenta: "Otra", modoMoneda: "Cualquiera" });
  const cambio = await nueva("5.2.5", "Diferencia de cambio", "5.2.4");
  const cliente = (await m.crearTercero(empresaId, { rut: "76222222-7", razonSocial: "Cliente Prueba SA", tipoTercero: "Cliente" })).id;
  await m.db.update(m.terceros).set({ cuentaContableAsociadaId: id("1.1.2") }).where(eq(m.terceros.id, cliente));
  await m.db.insert(m.metodosPago).values({ empresaId, sentido: "Ambos", nombre: "Transferencia USD", tipo: "Transferencia", cuentaContableId: bancoUsd } as never);
  await m.guardarReglaDeterminacion(empresaId, { contexto: "compra", rol: "diferencia_cambio", cuentaId: cambio });
}

/**
 * Empresa para comprar en dólares: lo de moneda extranjera más un proveedor extranjero cuya cuenta por pagar
 * admite cualquier moneda.
 */
async function sembrarComprasUsd(empresaId: string) {
  await sembrarMoneda(empresaId);
  const plan = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresaId));
  const id = (codigo: string) => plan.find((c) => c.codigoCuenta === codigo)!.id;
  await m.db.update(m.planCuentas).set({ modoMoneda: "Cualquiera" }).where(eq(m.planCuentas.id, id("2.1.1")));
  const proveedor = (await m.crearTercero(empresaId, { rut: "55555555-5", razonSocial: "Acme Inc", tipoTercero: "Proveedor", esExtranjero: true })).id;
  const usd = (await m.db.select().from(m.monedas).where(eq(m.monedas.empresaId, empresaId))).find((x) => x.codigo === "USD")!.id;
  await m.db.update(m.terceros).set({ cuentaContableAsociadaId: id("2.1.1"), monedaId: usd }).where(eq(m.terceros.id, proveedor));
}

/**
 * Empresa para importaciones: dos productos recibidos en una carpeta de importación (10 de Bomba a 100
 * y 15 de Válvula a 200), un agente de aduana para la DIN y la regla de la cuenta de costos por distribuir.
 */
async function sembrarImportaciones(empresaId: string, usuarioId: string) {
  const ctx = { ...ctxAuditoria, usuarioId };
  const { bomba, valvula } = await sembrarInventario(empresaId);
  const { guardarDocumentoCompraSchema } = await import("@erp/shared");
  const plan = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresaId));
  const id = (codigo: string) => plan.find((c) => c.codigoCuenta === codigo)!.id;
  const monedas = await m.db.select().from(m.monedas).where(eq(m.monedas.empresaId, empresaId));
  const clp = monedas.find((x) => x.codigo === "CLP")!.id;
  const [ext] = await m.db.select().from(m.tiposDocumento).where(eq(m.tiposDocumento.codigoSii, "EXT"));
  const { id: _id, createdAt: _c, updatedAt: _u, ...base1 } = plan.find((c) => c.codigoCuenta === "1.1.3")!;
  const [costos] = await m.db.insert(m.planCuentas).values({ ...base1, clase: "Activo", tipoCuenta: "Otra", codigoCuenta: "1.1.6", nombreCuenta: "Costos de importación por distribuir" } as never).returning();
  await m.guardarReglaDeterminacion(empresaId, { contexto: "compra", rol: "costos_importacion", cuentaId: costos!.id });
  const { id: _i2, createdAt: _c2, updatedAt: _u2, ...base2 } = plan.find((c) => c.codigoCuenta === "2.1.1")!;
  const [grir] = await m.db.insert(m.planCuentas).values({ ...base2, tipoCuenta: "Otra", codigoCuenta: "2.1.9", nombreCuenta: "Mercadería recibida no facturada" } as never).returning();
  await m.guardarReglaDeterminacion(empresaId, { contexto: "compra", rol: "gr_ir", cuentaId: grir!.id });
  const proveedor = (await m.crearTercero(empresaId, { rut: "76444444-9", razonSocial: "Proveedor Prueba SA", tipoTercero: "Proveedor" })).id;
  await m.db.update(m.terceros).set({ cuentaContableAsociadaId: id("2.1.1") }).where(eq(m.terceros.id, proveedor));
  const agente = (await m.crearTercero(empresaId, { rut: "77111111-6", razonSocial: "Agente de Aduana", tipoTercero: "Proveedor" })).id;
  await m.db.update(m.terceros).set({ cuentaContableAsociadaId: id("2.1.1") }).where(eq(m.terceros.id, agente));
  const carpeta = await m.crearCarpetaImportacion(empresaId, { descripcion: "Embarque E2E", fechaApertura: "2026-12-01" }, ctx);
  const lineasDe = (docId: string) => m.db.select().from(m.documentosCompraLineas).where(eq(m.documentosCompraLineas.documentoCompraId, docId));
  const recibir = async (productoId: string, cantidad: number, precio: number) => {
    const orden = await m.crearDocumentoCompra(empresaId, { docTipo: "pedido", terceroId: proveedor } as never, ctx);
    const linea = { glosa: "Pieza", productoId, cuentaImputacionId: id("1.1.5"), cantidad, precioUnitario: precio, esExento: true };
    const base = { modalidad: "Artículo", terceroId: proveedor, fechaEmision: "2026-12-02", fechaVencimiento: "2026-12-02", fechaContabilizacion: "2026-12-02", monedaId: clp, tipoCambio: 1, lineas: [linea] };
    await m.guardarDocumentoCompraYFinalizar(orden.id, empresaId, guardarDocumentoCompraSchema.parse({ ...base, docTipo: "pedido", tipoDocumentoId: null }), ctx, true);
    await m.asignarCarpetaDocumento(empresaId, orden.id, carpeta.id, ctx);
    const entrada = await m.traerDesdeDocumento(empresaId, { documentoBaseId: orden.id, docTipoDestino: "entrada_mercaderia", lineas: [{ lineaBaseId: (await lineasDe(orden.id))[0]!.id, cantidad }] }, ctx);
    await m.guardarDocumentoCompraYFinalizar(entrada.id, empresaId, guardarDocumentoCompraSchema.parse({ ...base, docTipo: "entrada_mercaderia", tipoDocumentoId: ext!.id }), ctx, true);
  };
  await recibir(bomba, 10, 100);
  await recibir(valvula, 15, 200);
}

/**
 * Empresa para notas de crédito de compra y anulación de entradas: una compra de 10 Bombas a 1.000 ya
 * recibida (entrada de mercadería) y facturada, y dos entradas de inventario de Válvulas a distinto costo.
 */
async function sembrarDevoluciones(empresaId: string, usuarioId: string) {
  const ctx = { ...ctxAuditoria, usuarioId };
  const { bomba, valvula } = await sembrarInventario(empresaId);
  const { guardarDocumentoCompraSchema } = await import("@erp/shared");
  const plan = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresaId));
  const id = (codigo: string) => plan.find((c) => c.codigoCuenta === codigo)!.id;
  const clp = (await m.db.select().from(m.monedas).where(eq(m.monedas.empresaId, empresaId))).find((x) => x.codigo === "CLP")!.id;
  const tipos = await m.db.select().from(m.tiposDocumento);
  const tipo = (codigoSii: string) => tipos.find((t) => t.codigoSii === codigoSii)!.id;
  const { id: _id, createdAt: _c, updatedAt: _u, ...base2 } = plan.find((c) => c.codigoCuenta === "2.1.1")!;
  const [grir] = await m.db.insert(m.planCuentas).values({ ...base2, tipoCuenta: "Otra", codigoCuenta: "2.1.9", nombreCuenta: "Mercadería recibida no facturada" } as never).returning();
  await m.guardarReglaDeterminacion(empresaId, { contexto: "compra", rol: "gr_ir", cuentaId: grir!.id });
  const proveedor = (await m.crearTercero(empresaId, { rut: "76444444-9", razonSocial: "Proveedor Prueba SA", tipoTercero: "Proveedor" })).id;
  await m.db.update(m.terceros).set({ cuentaContableAsociadaId: id("2.1.1") }).where(eq(m.terceros.id, proveedor));

  const lineasDe = (docId: string) => m.db.select().from(m.documentosCompraLineas).where(eq(m.documentosCompraLineas.documentoCompraId, docId));
  const linea = { glosa: "Bomba", productoId: bomba, cuentaImputacionId: id("1.1.5"), cantidad: 10, precioUnitario: 1000, esExento: true };
  const cabecera = { modalidad: "Artículo", terceroId: proveedor, fechaEmision: "2026-12-02", fechaVencimiento: "2026-12-02", fechaContabilizacion: "2026-12-02", monedaId: clp, tipoCambio: 1, lineas: [linea] };
  const orden = await m.crearDocumentoCompra(empresaId, { docTipo: "pedido", terceroId: proveedor } as never, ctx);
  await m.guardarDocumentoCompraYFinalizar(orden.id, empresaId, guardarDocumentoCompraSchema.parse({ ...cabecera, docTipo: "pedido", tipoDocumentoId: null }), ctx, true);
  const entrada = await m.traerDesdeDocumento(empresaId, { documentoBaseId: orden.id, docTipoDestino: "entrada_mercaderia", lineas: [{ lineaBaseId: (await lineasDe(orden.id))[0]!.id, cantidad: 10 }] }, ctx);
  await m.guardarDocumentoCompraYFinalizar(entrada.id, empresaId, guardarDocumentoCompraSchema.parse({ ...cabecera, docTipo: "entrada_mercaderia", tipoDocumentoId: tipo("EXT") }), ctx, true);
  const factura = await m.traerDesdeDocumento(empresaId, { documentoBaseId: entrada.id, docTipoDestino: "factura", tipoDocumentoId: tipo("34"), lineas: [{ lineaBaseId: (await lineasDe(entrada.id))[0]!.id, cantidad: 10 }] } as never, ctx);
  await m.guardarDocumentoCompraYFinalizar(factura.id, empresaId, guardarDocumentoCompraSchema.parse({ ...cabecera, docTipo: "factura", tipoDocumentoId: tipo("34"), folio: "100" }), ctx, true);

  const conceptos = await m.listarConceptosAjuste(empresaId);
  const inicial = conceptos.find((c) => c.clase === "entrada" && c.nombre === "Inventario inicial")!.id;
  for (const [fecha, costoUnitario] of [["2026-12-01", 800], ["2026-12-02", 1200]] as const) {
    await m.crearAjusteStock(empresaId, { clase: "entrada", fecha, conceptoId: inicial, lineas: [{ productoId: valvula, cantidad: 5, costoUnitario, cuentaId: id("3.1") }] } as never, ctx);
  }
}

const bloquearAnio = (empresaId: string, anio: number) =>
  m.db.update(m.periodosContables).set({ estado: "Bloqueado" }).where(and(eq(m.periodosContables.empresaId, empresaId), eq(m.periodosContables.anio, anio)));

const { empresa, cierre, cobros, bancos, socios, ifrs, inventario, activos, moneda, carga, saldos, importaciones, cierreAf, maestrosInv, ventasInv, comex, anticipos, comprasUsd, devoluciones, retorno, sii, siiSin, copia, cargaM } = await m.conFirma(firma.id, async () => {
  const principal = await crearEmpresa("Empresa E2E", "76000000-0", true);
  // Marzo de 2025 bloqueado: sirve para probar que no se contabiliza en un período bloqueado.
  await m.db.update(m.periodosContables).set({ estado: "Bloqueado" }).where(and(eq(m.periodosContables.empresaId, principal.id), eq(m.periodosContables.anio, 2025), eq(m.periodosContables.mes, 3)));
  // Segunda empresa, con 2025 completo y bloqueado: lista para cerrar el ejercicio.
  const segunda = await crearEmpresa("Empresa Cierre E2E", "76111111-6", false);
  const terceraEmpresa = await crearEmpresa("Empresa Cobros E2E", "76333333-8", false);
  const cuarta = await crearEmpresa("Empresa Bancos E2E", "76555555-8", false);
  const quinta = await crearEmpresa("Empresa Socios E2E", "76666666-3", true);
  const sexta = await crearEmpresa("Empresa IFRS E2E", "76777777-9", true);
  const septima = await crearEmpresa("Empresa Inventario E2E", "76888888-7", false);
  const octava = await crearEmpresa("Empresa Activos E2E", "76999999-K", false);
  const novena = await crearEmpresa("Empresa USD E2E", "76101010-7", false);
  return { empresa: principal, cierre: segunda, cobros: terceraEmpresa, bancos: cuarta, socios: quinta, ifrs: sexta, inventario: septima, activos: octava, moneda: novena, carga: await crearEmpresa("Empresa Carga E2E", "76202020-3", false), saldos: await crearEmpresa("Empresa Saldos E2E", "76303030-K", false), importaciones: await crearEmpresa("Empresa Importaciones E2E", "76404040-6", false), cierreAf: await crearEmpresa("Empresa Cierre Activos E2E", "76505050-2", false), maestrosInv: await crearEmpresa("Empresa Maestros Inv E2E", "76515151-1", false), ventasInv: await crearEmpresa("Empresa Ventas Inv E2E", "76525252-0", false), comex: await crearEmpresa("Empresa Comex E2E", "76535353-K", false), anticipos: await crearEmpresa("Empresa Anticipos E2E", "76545454-2", false), comprasUsd: await crearEmpresa("Empresa Compras USD E2E", "76565656-7", false), devoluciones: await crearEmpresa("Empresa Devoluciones E2E", "76575757-6", false), retorno: await crearEmpresa("Empresa Retorno E2E", "76585858-5", false), sii: await crearEmpresa("Empresa SII E2E", rutDe(7606060), false), siiSin: await crearEmpresa("Empresa SII Sin Reglas E2E", rutDe(7616161), false), copia: await crearEmpresa("Empresa Copia E2E", rutDe(7626262), false), cargaM: await crearEmpresa("Empresa Carga Maestros E2E", rutDe(7636363), false) };
});

const admin = await m.crearUsuarioActivoConPassword({ firmaContableId: firma.id, nombre: "Admin E2E", email: correo("admin"), password: PASSWORD, esAdminFirma: true, empresas: [] });
await m.conFirma(firma.id, async () => {
  await sembrarMovimientos2025(cierre.id, admin.usuarioId);
  await bloquearAnio(cierre.id, 2025);
  await sembrarCobros(cobros.id, admin.usuarioId);
  await sembrarBancos(bancos.id, admin.usuarioId);
  await sembrarSocios(socios.id, admin.usuarioId);
  // Con IFRS: 2025 con 1.000.000 de ingresos y 400.000 de gastos en ambos libros, más 100.000 de gasto solo IFRS.
  await sembrarMovimientos2025(ifrs.id, admin.usuarioId);
  const planIfrs = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, ifrs.id));
  const cta = (codigo: string) => planIfrs.find((c) => c.codigoCuenta === codigo)!.id;
  await m.guardarAsientoManual(ifrs.id, { fecha: "2025-07-15", glosa: "Gasto solo IFRS", tipo: "traspaso", libro: "IFRS", contabilizar: true, lineas: [{ cuentaId: cta("5.2.4"), debe: 100_000, haber: 0 }, { cuentaId: cta("1.1.1"), debe: 0, haber: 100_000 }] } as never, null, { ...ctxAuditoria, usuarioId: admin.usuarioId });
  await bloquearAnio(ifrs.id, 2025);
  await bloquearAnio(socios.id, 2025);
  await sembrarInventario(inventario.id);
  await sembrarActivos(activos.id);
  await sembrarCierreActivos(cierreAf.id, admin.usuarioId);
  await sembrarMaestrosInv(maestrosInv.id, admin.usuarioId);
  await sembrarVentasInv(ventasInv.id, admin.usuarioId);
  await sembrarImportaciones(comex.id, admin.usuarioId);
  await sembrarAnticipos(anticipos.id, admin.usuarioId);
  await sembrarComprasUsd(comprasUsd.id);
  await sembrarDevoluciones(devoluciones.id, admin.usuarioId);
  // Para devolver mercadería: lo mismo, con la cuenta de diferencia de precio en el grupo.
  await sembrarDevoluciones(retorno.id, admin.usuarioId);
  const [difPrecio] = await m.db.select().from(m.planCuentas).where(and(eq(m.planCuentas.empresaId, retorno.id), eq(m.planCuentas.codigoCuenta, "5.2.2")));
  await m.db.update(m.productosGrupos).set({ cuentaDiferenciaPrecioDefaultId: difPrecio!.id }).where(eq(m.productosGrupos.empresaId, retorno.id));
  await sembrarSii(sii.id, true);
  await sembrarSii(siiSin.id, false);
  await sembrarCobros(copia.id, admin.usuarioId);
  await sembrarInventario(cargaM.id);
  await sembrarMoneda(moneda.id);
  await sembrarImportaciones(importaciones.id, admin.usuarioId);
  // Saldos iniciales: un cliente y dos productos ya creados, listos para cargar facturas pendientes e inventario.
  await sembrarInventario(saldos.id);
  const planSaldos = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, saldos.id));
  const clienteSaldos = (await m.crearTercero(saldos.id, { rut: "76222222-7", razonSocial: "Cliente Prueba SA", tipoTercero: "Cliente" })).id;
  await m.db.update(m.terceros).set({ cuentaContableAsociadaId: planSaldos.find((c) => c.codigoCuenta === "1.1.2")!.id }).where(eq(m.terceros.id, clienteSaldos));
});
const contador = await m.crearUsuarioActivoConPassword({ firmaContableId: firma.id, nombre: "Contador E2E", email: correo("contador"), password: PASSWORD, empresas: [{ empresaId: empresa.id, rol: "Contador" }, { empresaId: cierre.id, rol: "Contador" }, { empresaId: cobros.id, rol: "Contador" }, { empresaId: bancos.id, rol: "Contador" }, { empresaId: socios.id, rol: "Contador" }, { empresaId: ifrs.id, rol: "Contador" }, { empresaId: inventario.id, rol: "Contador" }, { empresaId: activos.id, rol: "Contador" }, { empresaId: moneda.id, rol: "Contador" }, { empresaId: carga.id, rol: "Contador" }, { empresaId: saldos.id, rol: "Contador" }, { empresaId: importaciones.id, rol: "Contador" }, { empresaId: cierreAf.id, rol: "Contador" }, { empresaId: maestrosInv.id, rol: "Contador" }, { empresaId: ventasInv.id, rol: "Contador" }, { empresaId: comex.id, rol: "Contador" }, { empresaId: anticipos.id, rol: "Contador" }, { empresaId: comprasUsd.id, rol: "Contador" }, { empresaId: devoluciones.id, rol: "Contador" }, { empresaId: retorno.id, rol: "Contador" }, { empresaId: sii.id, rol: "Contador" }, { empresaId: siiSin.id, rol: "Contador" }, { empresaId: copia.id, rol: "Contador" }, { empresaId: cargaM.id, rol: "Contador" }] });
const asistente = await m.crearUsuarioActivoConPassword({ firmaContableId: firma.id, nombre: "Asistente E2E", email: correo("asistente"), password: PASSWORD, empresas: [{ empresaId: empresa.id, rol: "Asistente" }] });

// Permisos y multi-firma: una segunda firma con su empresa y su administrador, un superadmin, una persona
// en las dos firmas y, en la firma principal, dos usuarios con perfil propio (uno solo lee asientos y otro
// además administra a los usuarios de la empresa).
const firmaB = await m.crearFirmaContable({ rut: `8${sufijo}-1`, razonSocial: "Firma B E2E", planContratado: "Profesional", estado: "Activa" });
const empresaB = await m.conFirma(firmaB.id, () => crearEmpresa("Empresa Firma B E2E", "76707070-4", false));
const adminB = await m.crearUsuarioActivoConPassword({ firmaContableId: firmaB.id, nombre: "Admin B E2E", email: correo("adminb"), password: PASSWORD, esAdminFirma: true, empresas: [] });
const superadmin = await m.crearUsuarioActivoConPassword({ firmaContableId: firma.id, nombre: "Superadmin E2E", email: correo("superadmin"), password: PASSWORD, esAdminFirma: true, esSuperAdmin: true, empresas: [] });
const perfiles = await m.conFirma(firma.id, async () => {
  const ctx = { ...ctxAuditoria, usuarioId: admin.usuarioId };
  return {
    lector: await m.crearPerfil({ nombre: "Lector de asientos E2E", descripcion: "Solo mira asientos e informes", permisos: ["contabilidad.asientos.ver", "contabilidad.informes.ver"] } as never, ctx),
    gestor: await m.crearPerfil({ nombre: "Gestor de usuarios E2E", descripcion: "Mira y crea asientos y administra a los usuarios de la empresa", permisos: ["contabilidad.asientos.ver", "contabilidad.asientos.crear", "contabilidad.informes.ver", "config.usuarios.gestionar"] } as never, ctx),
  };
});
const lector = await m.crearUsuarioActivoConPassword({ firmaContableId: firma.id, nombre: "Lector E2E", email: correo("lector"), password: PASSWORD, empresas: [{ empresaId: empresa.id, perfilId: perfiles.lector }] });
const gestor = await m.crearUsuarioActivoConPassword({ firmaContableId: firma.id, nombre: "Gestor E2E", email: correo("gestor"), password: PASSWORD, empresas: [{ empresaId: empresa.id, perfilId: perfiles.gestor }] });
const multi = await m.crearUsuarioActivoConPassword({ firmaContableId: firma.id, nombre: "Multi E2E", email: correo("multi"), password: PASSWORD, empresas: [{ empresaId: empresa.id, rol: "Contador" }] });
await m.crearUsuarioInvitado(firmaB.id, { nombre: "Multi E2E", email: correo("multi"), esAdminFirma: false, empresas: [{ empresaId: empresaB.id, rol: "Contador" }] } as never);

// Plan Básico (10 empresas): una firma llena, con un administrador y sus consultas a Teo del mes agotadas.
const firmaBasica = await m.crearFirmaContable({ rut: `7${sufijo}-1`, razonSocial: "Firma Básica E2E", planContratado: "Basico", estado: "Activa" });
const adminBasica = await m.crearUsuarioActivoConPassword({ firmaContableId: firmaBasica.id, nombre: "Admin Básica E2E", email: correo("adminbasica"), password: PASSWORD, esAdminFirma: true, empresas: [] });
const basicaEmpresas = await m.conFirma(firmaBasica.id, async () => {
  const [clp] = await m.db.select().from(m.monedas).where(and(isNull(m.monedas.empresaId), eq(m.monedas.codigo, "CLP")));
  const [plantilla] = await m.db.select().from(m.planCuentasPlantillas).limit(1);
  const ids: string[] = [];
  for (let i = 0; i < 10; i++) {
    ids.push((await m.crearEmpresaConInicializacion({ rut: rutDe(7700000 + i), razonSocial: `Empresa Básica ${i + 1} E2E`, giro: "Pruebas", regimenTributario: "General", monedaFuncionalId: clp!.id, permiteMultimoneda: false, aplicaIfrs: false, planCuentasPlantillaId: plantilla!.id, fechaPrimerPeriodoContable: "2026-01-01", estado: "Activa" } as never)).id);
  }
  return ids;
});
await m.dbPlataforma.insert(m.plataforma.consultasAsistente).values(Array.from({ length: 200 }, () => ({ usuarioId: adminBasica.usuarioId, firmaContableId: firmaBasica.id })));

writeFileSync(
  path.resolve(import.meta.dirname, ".semilla.json"),
  JSON.stringify({ password: PASSWORD, empresaId: empresa.id, cierreId: cierre.id, cobrosId: cobros.id, bancosId: bancos.id, sociosId: socios.id, ifrsId: ifrs.id, inventarioId: inventario.id, activosId: activos.id, monedaId: moneda.id, cargaId: carga.id, saldosId: saldos.id, importacionesId: importaciones.id, cierreAfId: cierreAf.id, maestrosInvId: maestrosInv.id, ventasInvId: ventasInv.id, comexId: comex.id, anticiposId: anticipos.id, comprasUsdId: comprasUsd.id, devolucionesId: devoluciones.id, retornoId: retorno.id, siiId: sii.id, siiSinId: siiSin.id, copiaId: copia.id, cargaMId: cargaM.id, adminbasica: correo("adminbasica"), firmaRut: firma.rut, firmaBasicaRut: firmaBasica.rut, empresaBasicaId: basicaEmpresas[0]!, empresaBId: empresaB.id, adminb: correo("adminb"), superadmin: correo("superadmin"), lector: correo("lector"), gestor: correo("gestor"), multi: correo("multi"), admin: correo("admin"), contador: correo("contador"), asistente: correo("asistente"), ids: [admin.usuarioId, contador.usuarioId, asistente.usuarioId] }, null, 2),
);
console.log(`Semilla lista: empresa ${empresa.id}`);
await m.cerrarConexiones();
process.exit(0);
