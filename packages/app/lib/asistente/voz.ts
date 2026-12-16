/**
 * Apoyo para la voz de Teo: prepara el texto de sus respuestas para leerlo en voz alta y lo corta en
 * frases para empezar a hablar mientras la respuesta todavía llega. Sin dependencias del navegador.
 */

/** Lo que no se debe leer tal cual: enlaces, marcas de formato y las flechas del menú. */
export function limpiarParaVoz(texto: string): string {
  return texto
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[*#`_~]+/g, "")
    .replace(/\s*›\s*/g, ", ")
    .replace(/([^.!?:;,\s])[ \t]*\n+\s*/g, "$1. ")
    .replace(/\s*\n+\s*/g, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/\.(\s*\.)+/g, ".")
    .replace(/([.!?:;])\s*,/g, "$1")
    .trim();
}

/**
 * Frases completas del texto que llega, desde la posición `hablado`. Un punto solo cierra una frase si
 * lo sigue un espacio o un salto: así «1.200.000» y «S.A.» no se cortan. Con `final` se entrega también
 * lo que queda. `hasta` es hasta dónde se consumió.
 */
export function extraerFrases(acumulado: string, hablado: number, final = false): { frases: string[]; hasta: number } {
  const frases: string[] = [];
  let inicio = hablado;
  // El «1.» de una lista y el punto de una sigla («S.A.») no cierran frase.
  const fin = /(?<!(?:^|\s)\d{1,2})(?<![A-ZÁÉÍÓÚÑ]\.[A-ZÁÉÍÓÚÑ])[.!?…]+(?=\s)|\n+/g;
  fin.lastIndex = hablado;
  for (let m = fin.exec(acumulado); m; m = fin.exec(acumulado)) {
    const hasta = m.index + m[0].length;
    const frase = limpiarParaVoz(acumulado.slice(inicio, hasta));
    if (/[\p{L}\p{N}]/u.test(frase)) frases.push(frase);
    inicio = hasta;
  }
  if (final) {
    const resto = limpiarParaVoz(acumulado.slice(inicio));
    if (/[\p{L}\p{N}]/u.test(resto)) frases.push(resto);
    inicio = acumulado.length;
  }
  return { frases, hasta: inicio };
}
