/** Plantilla y lectura del archivo Excel de la carga inicial. La validación de fondo está en la base. */
import * as XLSX from "xlsx";
import { COLUMNAS_CARGA, MAX_FILAS_CARGA, textoLlano, type ColumnaCarga, type FilaCarga, type TipoCarga } from "@erp/shared";

export type ListaAyuda = { titulo: string; valores: string[] };

/** Más allá de esta fila no se lee el libro: acota el trabajo y deja margen sobre la plantilla. */
const FILAS_LEIDAS = 5000;
const SI = ["si", "s", "x", "1", "verdadero", "true"];
const NO = ["no", "n", "0", "falso", "false"];
/** Columnas donde Excel no puede haber convertido el texto en número: «1.10» quedaría como 1.1. */
const CODIGOS = ["codigo", "cuentaContable", "grupo", "folio", "tipoDocumento", "almacen", "centroCosto"];
/** Columnas cuyo exceso de decimales debe rechazar la base, en vez de redondearse al leer. */
const EXACTAS = ["tipoCambio", "saldo", "cantidad", "costoUnitario", "saldoDeudor", "saldoAcreedor", "saldoMoneda"];

/** Todas las filas admitidas llevan formato Texto: así Excel no come los ceros de un código. */
export function plantillaCarga(maestro: TipoCarga, listas: ListaAyuda[] = []): Uint8Array {
  const columnas = COLUMNAS_CARGA[maestro];
  const hoja = XLSX.utils.aoa_to_sheet([columnas.map((c) => (c.obligatoria ? `${c.titulo} *` : c.titulo))]);
  columnas.forEach((c, i) => {
    if (c.tipo !== "texto") return;
    for (let f = 1; f <= MAX_FILAS_CARGA; f++) hoja[XLSX.utils.encode_cell({ r: f, c: i })] = { t: "s", v: "", z: "@" };
  });
  hoja["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: MAX_FILAS_CARGA, c: columnas.length - 1 } });
  hoja["!cols"] = columnas.map((c) => ({ wch: Math.max(14, c.titulo.length + 4) }));

  const ayuda = XLSX.utils.aoa_to_sheet([["Columna", "Obligatoria", "Qué poner"], ...columnas.map((c) => [c.titulo, c.obligatoria ? "Sí" : "No", c.ayuda])]);
  ayuda["!cols"] = [{ wch: 26 }, { wch: 12 }, { wch: 100 }];

  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, hoja, "Carga");
  XLSX.utils.book_append_sheet(libro, ayuda, "Instrucciones");
  if (listas.length) {
    const largo = Math.max(...listas.map((l) => l.valores.length));
    const filas = Array.from({ length: largo }, (_, f) => listas.map((l) => l.valores[f] ?? ""));
    const valores = XLSX.utils.aoa_to_sheet([listas.map((l) => l.titulo), ...filas]);
    valores["!cols"] = listas.map(() => ({ wch: 45 }));
    XLSX.utils.book_append_sheet(libro, valores, "Valores existentes");
  }
  return new Uint8Array(XLSX.write(libro, { type: "array", bookType: "xlsx", compression: true }) as ArrayBuffer);
}

function numero(texto: string): string {
  const limpio = texto.replace(/[$\s]/g, "");
  // Formato chileno: punto de miles y coma decimal. «1234.5», sin miles, también se entiende.
  // Un grupo de miles no empieza en cero: «0.004» es cuatro milésimas, no 4.
  if (/^-?[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(limpio) || /^-?\d+(,\d+)?$/.test(limpio)) return limpio.replace(/\./g, "").replace(",", ".");
  if (/^-?\d+\.\d+$/.test(limpio)) return limpio;
  throw new Error(`«${texto}» no es un número`);
}

/** Los montos se guardan con 4 decimales y hasta 14 cifras enteras; las tasas, con 6. */
function monto(valor: number, clave: string): string {
  if (!Number.isFinite(valor) || Math.abs(valor) >= 1e14) throw new Error("el número es demasiado grande");
  // Las exactas conservan 8, para que se vea lo que sobra y se rechace.
  const factor = EXACTAS.includes(clave) ? 1e8 : 1e4;
  return String(Math.round(valor * factor) / factor);
}

/** Fecha de una celda de Excel o escrita a mano (dd-mm-aaaa, dd/mm/aaaa o aaaa-mm-dd), en ISO. */
function fecha(celda: XLSX.CellObject): string {
  let partes: [number, number, number] | null = null;
  if (celda.t === "n") {
    // Sin convertir a `Date`: la zona horaria del servidor podría correr un día.
    const f = celda.z && XLSX.SSF.is_date(String(celda.z)) ? XLSX.SSF.parse_date_code(celda.v as number) : null;
    if (f) partes = [f.y, f.m, f.d];
  } else {
    const texto = String(celda.v).trim();
    if (!texto) return "";
    const chilena = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(texto);
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto);
    if (chilena) partes = [Number(chilena[3]), Number(chilena[2]), Number(chilena[1])];
    else if (iso) partes = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  }
  if (partes) {
    const [a, m, d] = partes;
    const real = new Date(Date.UTC(a, m - 1, d));
    if (a >= 1900 && real.getUTCMonth() === m - 1 && real.getUTCDate() === d) return `${a}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  throw new Error("no es una fecha (escríbela como dd-mm-aaaa)");
}

function valorDeCelda(columna: ColumnaCarga, celda: XLSX.CellObject | undefined): string {
  if (!celda) return "";
  if (celda.f && celda.v === undefined) throw new Error("la fórmula no tiene un resultado guardado; pega el valor");
  if (celda.v === undefined || celda.v === null) return "";
  if (celda.t === "e") throw new Error("la celda tiene un error de Excel");
  if (columna.tipo === "fecha") return fecha(celda);
  if (celda.t === "n" && celda.z && XLSX.SSF.is_date(String(celda.z))) throw new Error("la celda es una fecha");
  if (columna.tipo === "si-no") {
    if (celda.t === "b") return celda.v ? "si" : "no";
    const texto = textoLlano(String(celda.v));
    if (!texto) return "";
    if (SI.includes(texto)) return "si";
    if (NO.includes(texto)) return "no";
    throw new Error("escribe Sí o No");
  }
  if (columna.tipo === "numero") {
    if (celda.t === "n") return monto(celda.v as number, columna.clave);
    const texto = String(celda.v).trim();
    return texto ? monto(Number(numero(texto)), columna.clave) : "";
  }
  if (celda.t === "n" && !Number.isInteger(celda.v) && CODIGOS.includes(columna.clave)) {
    throw new Error("Excel lo guardó como número; escríbelo en una celda con formato Texto");
  }
  if (celda.t === "n") {
    // Un formato como «00000» muestra ceros que el número no tiene: vale lo que se ve.
    const visto = String(celda.w ?? "").trim();
    if (Number.isInteger(celda.v)) return /^\d+$/.test(visto) && Number(visto) === celda.v ? visto : String(celda.v);
    return visto || String(celda.v);
  }
  return String(celda.v).trim();
}

export type ArchivoCarga = { filas: FilaCarga[]; errores: { fila: number; mensaje: string }[]; ignoradas: string[] };

export function leerArchivoCarga(maestro: TipoCarga, bytes: Uint8Array): ArchivoCarga {
  let libro: XLSX.WorkBook;
  try {
    libro = XLSX.read(bytes, { type: "array", cellNF: true, sheetRows: FILAS_LEIDAS });
  } catch {
    throw new Error("No se pudo leer el archivo. Sube el Excel de la plantilla.");
  }
  const hoja = libro.Sheets["Carga"] ?? libro.Sheets[libro.SheetNames[0]!];
  if (!hoja?.["!ref"]) throw new Error("El archivo no tiene datos");
  const completo = hoja["!fullref"] as string | undefined;
  if (completo && XLSX.utils.decode_range(completo).e.r >= FILAS_LEIDAS) {
    throw new Error(`La hoja llega más allá de la fila ${FILAS_LEIDAS}: borra las filas sobrantes`);
  }
  // Con el calendario de 1904 (libros antiguos de Mac) las fechas saldrían corridas cuatro años.
  if (libro.Workbook?.WBProps?.date1904 && COLUMNAS_CARGA[maestro].some((c) => c.tipo === "fecha")) {
    throw new Error("El libro usa el calendario de 1904: copia los datos a la plantilla");
  }
  const rango = XLSX.utils.decode_range(hoja["!ref"]);
  const celda = (r: number, c: number) => hoja[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined;

  const columnas = COLUMNAS_CARGA[maestro];
  const posiciones = new Map<string, number>();
  const ignoradas: string[] = [];
  for (let c = rango.s.c; c <= rango.e.c; c++) {
    const titulo = String(celda(rango.s.r, c)?.v ?? "").replace(/\*/g, "").trim();
    if (!titulo) continue;
    const columna = columnas.find((x) => textoLlano(x.titulo) === textoLlano(titulo));
    if (!columna) ignoradas.push(titulo);
    else if (posiciones.has(columna.clave)) throw new Error(`La columna «${columna.titulo}» está dos veces`);
    else posiciones.set(columna.clave, c);
  }
  const faltan = columnas.filter((c) => c.obligatoria && !posiciones.has(c.clave));
  if (faltan.length) throw new Error(`Faltan columnas: ${faltan.map((c) => c.titulo).join(", ")}. Usa la plantilla.`);

  // En una celda combinada solo la primera fila tiene el valor: las demás quedarían vacías.
  const combinada = hoja["!merges"]?.find((m) => m.e.r > rango.s.r && [...posiciones.values()].some((c) => c >= m.s.c && c <= m.e.c));
  if (combinada) throw new Error(`Hay celdas combinadas (fila ${combinada.s.r + 1}): sepáralas y repite el valor en cada fila`);

  const filas: FilaCarga[] = [];
  const errores: ArchivoCarga["errores"] = [];
  let conDatos = 0;
  for (let r = rango.s.r + 1; r <= rango.e.r; r++) {
    if (![...posiciones.values()].some((c) => String(celda(r, c)?.v ?? "").trim() !== "")) continue;
    if (++conDatos > MAX_FILAS_CARGA) throw new Error(`Se pueden cargar hasta ${MAX_FILAS_CARGA} filas por archivo`);
    const fila = r + 1;
    const valores: Record<string, string> = {};
    const malas: string[] = [];
    for (const columna of columnas) {
      const c = posiciones.get(columna.clave);
      if (c === undefined) continue;
      try {
        valores[columna.clave] = valorDeCelda(columna, celda(r, c));
      } catch (error) {
        malas.push(`${columna.titulo}: ${(error as Error).message}`);
      }
    }
    if (malas.length) errores.push({ fila, mensaje: malas.join(". ") });
    else filas.push({ fila, valores });
  }
  if (!conDatos) throw new Error("El archivo no tiene filas con datos");
  return { filas, errores, ignoradas };
}
