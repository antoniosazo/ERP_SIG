import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { esPermiso } from "@erp/shared";
import { permisoDeRuta, RUTAS_LIBRES } from "./permisos-rutas";

const DIR_PANEL = path.join(import.meta.dirname, "..", "app", "panel", "[empresaId]");

/** Rutas (relativas a /panel/[empresaId]) de todas las páginas del panel. */
function paginas(dir = DIR_PANEL, ruta = ""): string[] {
  const res: string[] = [];
  for (const nombre of readdirSync(dir)) {
    const completo = path.join(dir, nombre);
    if (statSync(completo).isDirectory()) res.push(...paginas(completo, `${ruta}/${nombre}`));
    else if (nombre === "page.tsx") res.push(ruta);
  }
  return res;
}

const libre = (ruta: string) => RUTAS_LIBRES.some((l) => (l === "" ? ruta === "" : ruta === l || ruta.startsWith(`${l}/`)));

test("toda página del panel exige el permiso de su ruta, salvo las libres", () => {
  const todas = paginas();
  assert.ok(todas.length > 50, "no se encontraron las páginas del panel");
  for (const ruta of todas) {
    if (libre(ruta)) continue;
    assert.ok(permisoDeRuta(ruta), `${ruta}: sin permiso en permisos-rutas.ts`);
    const codigo = readFileSync(path.join(DIR_PANEL, ruta, "page.tsx"), "utf8");
    assert.ok(codigo.includes(`exigirVerRuta(empresaId, "${ruta}")`), `${ruta}: la página no llama a exigirVerRuta con su ruta`);
  }
});

test("las rutas usan permisos del catálogo y gana el prefijo más largo", () => {
  for (const ruta of paginas()) {
    const p = permisoDeRuta(ruta);
    if (p) assert.ok(esPermiso(p), `${ruta}: ${p}`);
  }
  assert.equal(permisoDeRuta("/ventas/bandeja-sii"), "integraciones.sii-bandeja.ver");
  assert.equal(permisoDeRuta("/ventas/facturas"), "ventas.documentos.ver");
  assert.equal(permisoDeRuta("/contabilidad/asientos/nuevo"), "contabilidad.asientos.crear");
  assert.equal(permisoDeRuta("/contabilidad/asientos/123"), "contabilidad.asientos.ver");
  assert.equal(permisoDeRuta("/ventasx"), null);
  assert.equal(permisoDeRuta(""), null);
});
