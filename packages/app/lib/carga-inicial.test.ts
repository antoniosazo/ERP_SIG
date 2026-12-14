import assert from "node:assert/strict";
import { test } from "node:test";
import * as XLSX from "xlsx";
import { MAESTROS_CARGA, SALDOS_CARGA, type TipoCarga } from "@erp/shared";
import { leerArchivoCarga, plantillaCarga } from "./carga-inicial";

/** La plantilla descargada, con las filas que escribiría la persona. */
function llenar(maestro: TipoCarga, celdas: Record<string, XLSX.CellObject>): Uint8Array {
  const libro = XLSX.read(plantillaCarga(maestro, [{ titulo: "Lista", valores: ["a", "b"] }]), { type: "array", cellNF: true });
  Object.assign(libro.Sheets.Carga!, celdas);
  return new Uint8Array(XLSX.write(libro, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
}
const texto = (v: string): XLSX.CellObject => ({ t: "s", v });
const numero = (v: number): XLSX.CellObject => ({ t: "n", v });

test("la plantilla sin llenar avisa que no hay filas", () => {
  for (const maestro of MAESTROS_CARGA) assert.throws(() => leerArchivoCarga(maestro, plantillaCarga(maestro)), /no tiene filas/);
});

test("lee textos, números chilenos y sí/no", () => {
  const r = leerArchivoCarga("productos", llenar("productos", {
    B2: texto("  Tornillo "), D2: texto("Ferretería"), F2: texto("$ 1.234,5"), G2: numero(7801234567890), H2: texto("SÍ"), I2: texto("no"),
    B4: texto("Tuerca"), D4: texto("Ferretería"), F4: numero(1500),
  }));
  assert.deepEqual(r.errores, []);
  assert.deepEqual(r.filas.map((f) => f.fila), [2, 4]);
  const [uno, dos] = r.filas;
  assert.deepEqual([uno!.valores.nombre, uno!.valores.precio, uno!.valores.codigoBarras, uno!.valores.seVende, uno!.valores.seCompra], ["Tornillo", "1234.5", "7801234567890", "si", "no"]);
  assert.equal(dos!.valores.precio, "1500");
});

test("un código que Excel convirtió en número con decimales se rechaza", () => {
  const r = leerArchivoCarga("cuentas", llenar("cuentas", { A2: numero(1.1), B2: texto("Caja"), A3: texto("1.10"), B3: texto("Banco"), F3: texto("quizás") }));
  assert.equal(r.filas.length, 0);
  assert.match(r.errores[0]!.mensaje, /Código: Excel lo guardó como número/);
  assert.match(r.errores[1]!.mensaje, /Imputable: escribe Sí o No/);
});

test("exige las columnas obligatorias y avisa las que no usa", () => {
  const hoja = (filas: string[][]) => {
    const libro = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(libro, XLSX.utils.aoa_to_sheet(filas), "Hoja1");
    return new Uint8Array(XLSX.write(libro, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
  };
  assert.throws(() => leerArchivoCarga("terceros", hoja([["RUT", "Nombre"], ["1-9", "x"]])), /Faltan columnas: Razón social, Tipo/);
  const r = leerArchivoCarga("terceros", hoja([["tipo", "razon social", "rut", "Comuna"], ["Cliente", "Uno", "76111111-6", "Ñuñoa"]]));
  assert.deepEqual(r.ignoradas, ["Comuna"]);
  assert.equal(r.filas[0]!.valores.rut, "76111111-6");
  assert.throws(() => leerArchivoCarga("terceros", new TextEncoder().encode("hola")), /Faltan columnas|No se pudo leer/);
});

test("no cambia en silencio lo que se ve en Excel", () => {
  const base = { B2: texto("Uno"), D2: texto("G") };
  const leer = (celdas: Record<string, XLSX.CellObject>) => leerArchivoCarga("productos", llenar("productos", { ...base, ...celdas }));
  assert.equal(leer({ A2: { t: "n", v: 123, z: "00000" } }).filas[0]!.valores.codigo, "00123");
  assert.match(leer({ F2: { t: "n", v: 46093, z: "dd/mm/yyyy" } }).errores[0]!.mensaje, /es una fecha/);
  assert.match(leer({ F2: { t: "n", f: "1+1" } as XLSX.CellObject }).errores[0]!.mensaje, /fórmula/);
  assert.equal(leer({ F2: numero(1000 / 3) }).filas[0]!.valores.precio, "333.3333");
  assert.match(leer({ F2: numero(1e14) }).errores[0]!.mensaje, /demasiado grande/);
  const libro = XLSX.read(llenar("productos", base), { type: "array", cellNF: true });
  libro.Sheets.Carga!["!merges"] = [{ s: { r: 1, c: 3 }, e: { r: 2, c: 3 } }];
  const combinado = new Uint8Array(XLSX.write(libro, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
  assert.throws(() => leerArchivoCarga("productos", combinado), /celdas combinadas \(fila 2\)/);
  assert.throws(() => leer({ A6000: texto("lejos"), "!ref": "A1:J6000" as never }), /más allá de la fila 5000/);
});

test("lee las fechas de Excel o escritas a mano, sin correrlas de día", () => {
  for (const saldo of SALDOS_CARGA) assert.throws(() => leerArchivoCarga(saldo, plantillaCarga(saldo)), /no tiene filas/);
  const leer = (celda: XLSX.CellObject) => leerArchivoCarga("porCobrar", llenar("porCobrar", { A2: texto("76111111-6"), C2: texto("33"), D2: texto("0012"), E2: celda, G2: numero(100) }));
  const emision = (celda: XLSX.CellObject) => leer(celda).filas[0]?.valores.fechaEmision;
  // 46.023 es el 01-01-2026 en el calendario de Excel.
  assert.equal(emision({ t: "n", v: 46023, z: "dd/mm/yyyy" }), "2026-01-01");
  assert.equal(emision(texto("5-3-2026")), "2026-03-05");
  assert.equal(emision(texto("05/03/2026")), "2026-03-05");
  assert.equal(emision(texto("2026-03-05")), "2026-03-05");
  assert.equal(leer(texto("5-3-2026")).filas[0]!.valores.folio, "0012");
  for (const mala of [texto("31-02-2026"), texto("03-2026"), numero(46023)]) assert.match(leer(mala).errores[0]!.mensaje, /no es una fecha/);
});

test("no inventa miles ni redondea la tasa", () => {
  const leer = (saldo: XLSX.CellObject, tasa: XLSX.CellObject) =>
    leerArchivoCarga("porPagar", llenar("porPagar", { A2: texto("76111111-6"), C2: texto("33"), D2: texto("1"), E2: texto("1-1-2026"), G2: saldo, I2: tasa })).filas[0]!.valores;
  const uno = leer(texto("0.004"), numero(900.123456));
  assert.deepEqual([uno.saldo, uno.tipoCambio], ["0.004", "900.123456"]);
  assert.equal(leer(numero(10.00001), numero(1)).saldo, "10.00001");
  assert.equal(leer(texto("12.345"), numero(1)).saldo, "12345");
});

test("el inventario conserva el código como texto y no redondea lo que sobra", () => {
  assert.throws(() => leerArchivoCarga("inventario", plantillaCarga("inventario")), /no tiene filas/);
  const r = leerArchivoCarga("inventario", llenar("inventario", { A2: texto("00012"), C2: texto("01"), D2: numero(1.0000001), E2: texto("1.234,56789") }));
  assert.deepEqual(r.filas[0]!.valores, { codigo: "00012", nombre: "", almacen: "01", cantidad: "1.0000001", costoUnitario: "1234.56789" });
});

test("el balance lee los dos saldos, el código con puntos y la moneda", () => {
  const r = leerArchivoCarga("balance", llenar("balance", {
    A2: texto("1.01.01.001"), C2: texto("1.234.567"), E2: texto("76.000.000-0"), F2: texto("01"), G2: texto("1.000,50"),
    A3: texto("2.01.01.001"), D3: numero(1234567),
  }));
  assert.deepEqual(r.filas[0]!.valores, { codigo: "1.01.01.001", nombre: "", saldoDeudor: "1234567", saldoAcreedor: "", rut: "76.000.000-0", centroCosto: "01", saldoMoneda: "1000.5" });
  assert.equal(r.filas[1]!.valores.saldoAcreedor, "1234567");
});
