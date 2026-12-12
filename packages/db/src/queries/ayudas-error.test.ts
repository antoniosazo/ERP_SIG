import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { AYUDAS_ERROR, ayudasDeError } from "@erp/shared";

/** Las ayudas reconocen los errores por texto: esto avisa si un mensaje cambió. */
describe("ayudas de error", () => {
  const fuente = ["sii.ts", "documentos-compra.ts", "documentos-venta.ts", "moneda-extranjera.ts"]
    .map((f) => readFileSync(path.join(import.meta.dirname, f), "utf8"))
    .join("\n")
    // Los períodos se arman con plantilla: se sustituye por un valor de ejemplo.
    .replace(/\$\{periodo\.anio\}-\$\{[^}]*\}/g, "2026-01");

  test("cada ayuda corresponde a un mensaje que existe", () => {
    for (const a of AYUDAS_ERROR) assert.match(fuente, a.patron, a.id);
  });

  test("reconoce el período bloqueado con año y mes", () => {
    assert.match(fuente, /El periodo 2026-01 está bloqueado para compras/);
  });

  test("une varias ayudas sin repetir e ignora otros errores", () => {
    const gasto = "Sin cuenta de gasto: define la regla GENERAL compra/gasto.";
    assert.deepEqual(ayudasDeError(gasto, gasto, null).map((a) => a.id), ["cuenta-gasto"]);
    assert.deepEqual(ayudasDeError("Indica el folio SII."), []);
  });
});
