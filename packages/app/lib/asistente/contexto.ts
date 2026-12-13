import { permisoDeRuta } from "@/lib/permisos-rutas";

export type Mensaje = { rol: "usuario" | "asistente"; texto: string };

export const MAX_PREGUNTA = 2000;
const MAX_MENSAJES = 12;

/** Historial que manda el navegador: se valida y se recorta. El último mensaje es la pregunta. */
export function leerMensajes(valor: unknown): Mensaje[] | null {
  if (!Array.isArray(valor) || valor.length === 0) return null;
  const mensajes: Mensaje[] = [];
  for (const m of valor.slice(-MAX_MENSAJES) as Partial<Mensaje>[]) {
    if ((m?.rol !== "usuario" && m?.rol !== "asistente") || typeof m.texto !== "string" || !m.texto.trim()) return null;
    mensajes.push({ rol: m.rol, texto: m.texto.slice(0, m.rol === "usuario" ? MAX_PREGUNTA : 8000) });
  }
  while (mensajes[0]?.rol === "asistente") mensajes.shift();
  return mensajes.at(-1)?.rol === "usuario" ? mensajes : null;
}

type Menu = readonly {
  label: string;
  items?: readonly { href: string; label: string }[];
  subgrupos?: readonly { label: string; items: readonly { href: string; label: string }[] }[];
}[];

/** Pantallas que la persona puede abrir, como "Compras › Facturas" con su ruta. */
export function pantallasVisibles(menu: Menu, permisos: ReadonlySet<string>): { href: string; nombre: string }[] {
  return menu.flatMap((g) => {
    const items = [
      ...(g.items ?? []).map((i) => ({ ...i, prefijo: g.label })),
      ...(g.subgrupos ?? []).flatMap((s) => s.items.map((i) => ({ ...i, prefijo: `${g.label} › ${s.label}` }))),
    ];
    return items
      .filter((i) => {
        const permiso = permisoDeRuta(i.href);
        return !permiso || permisos.has(permiso);
      })
      .map((i) => ({ href: i.href, nombre: `${i.prefijo} › ${i.label}` }));
  });
}

/** Nombre de la pantalla abierta. Solo salen nombres del menú: la URL (con sus ids) no se envía. */
export function nombreDePantalla(
  ruta: unknown,
  empresaId: string,
  pantallas: { href: string; nombre: string }[],
): string {
  const base = `/panel/${empresaId}`;
  if (typeof ruta !== "string" || !ruta.startsWith(base)) return "desconocida";
  const relativa = ruta.slice(base.length);
  if (relativa === "" || relativa === "/") return "Resumen";
  const hallada = pantallas
    .filter((p) => relativa === p.href || relativa.startsWith(`${p.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0];
  if (hallada) return hallada.nombre;
  if (relativa.startsWith("/compras/documentos")) return "Compras › un documento";
  if (relativa.startsWith("/ventas/documentos")) return "Ventas › un documento";
  return "desconocida";
}

/** Un error de base de datos trae la consulta y sus valores: eso no sale del sistema. */
/** Quita montos y folios de un mensaje de error; las fechas y los periodos se conservan. */
export function sinCifras(mensaje: string): string {
  return mensaje.replace(/\b20\d{2}-\d{2}(?:-\d{2})?\b|\$?\d(?:[\d.,]*\d)?/g, (m) => (/^20\d{2}-/.test(m) ? m : "…"));
}

export function limpiarError(mensaje: string): string {
  return /failed query|params:/i.test(mensaje) ? "Error técnico al procesar el documento." : mensaje.slice(0, 300);
}
