import * as activoFijo from "./activo-fijo";
import * as asientos from "./asientos";
import * as bancos from "./bancos";
import * as sii from "./sii";

export const GUIAS = [
  { id: "asientos", titulo: "asientos contables manuales y libro diario", contenido: asientos },
  { id: "activo_fijo", titulo: "activo fijo: alta, depreciación, movimientos y cierre", contenido: activoFijo },
  { id: "bancos", titulo: "bancos: cartolas y sus errores", contenido: bancos },
  { id: "conexion_sii", titulo: "conexión con el SII: clave o certificado", contenido: sii },
] as const;

const SECCIONES: Record<string, string> = { pasos: "Pasos", preparacion: "Antes de empezar", operaciones: "Operaciones", preguntas: "Preguntas frecuentes" };

/** Aplana el texto de una guía. Los enlaces son rutas internas: se omiten. */
function lineas(valor: unknown): string[] {
  if (typeof valor === "string") return [valor];
  if (Array.isArray(valor)) {
    // Una pregunta frecuente es el par [pregunta, respuesta].
    if (valor.length === 2 && valor.every((v) => typeof v === "string")) return [`${valor[0]} ${valor[1]}`];
    return valor.flatMap(lineas);
  }
  if (valor && typeof valor === "object") {
    return Object.entries(valor).flatMap(([clave, v]) => (clave === "enlace" || clave === "href" ? [] : lineas(v)));
  }
  return [];
}

export const textoDeGuia = (contenido: object) =>
  Object.entries(contenido)
    .map(([seccion, valor]) => `## ${SECCIONES[seccion] ?? seccion}\n${lineas(valor).join("\n")}`)
    .join("\n\n");
