import assert from "node:assert/strict";
import { test } from "node:test";
import { extraerFrases, limpiarParaVoz } from "@/lib/asistente/voz";

test("limpia lo que no se lee: enlaces, marcas y flechas del menú", () => {
  assert.equal(limpiarParaVoz("Ve a **Compras › Facturas** y mira https://x.cl/a"), "Ve a Compras, Facturas y mira");
  assert.equal(limpiarParaVoz("1. Abre la pantalla\n2. Pulsa Guardar"), "1. Abre la pantalla. 2. Pulsa Guardar");
});

test("corta en frases completas y espera a que cierren", () => {
  const a = extraerFrases("Hola, soy Teo. Te ayudo con el IVA. Para eso", 0);
  assert.deepEqual(a.frases, ["Hola, soy Teo.", "Te ayudo con el IVA."]);
  // Lo que falta se retoma desde donde quedó.
  const b = extraerFrases("Hola, soy Teo. Te ayudo con el IVA. Para eso necesito el período.", a.hasta, true);
  assert.deepEqual(b.frases, ["Para eso necesito el período."]);
  assert.equal(b.hasta, "Hola, soy Teo. Te ayudo con el IVA. Para eso necesito el período.".length);
});

test("no corta números ni siglas con punto", () => {
  const r = extraerFrases("El total es 1.200.000 pesos de Acme S.A. en el mes. Listo", 0);
  assert.deepEqual(r.frases, ["El total es 1.200.000 pesos de Acme S.A. en el mes."]);
});

test("un punto al final del texto parcial no cierra la frase hasta que termine la respuesta", () => {
  assert.deepEqual(extraerFrases("Son 1.", 0).frases, []);
  assert.deepEqual(extraerFrases("Son 1.", 0, true).frases, ["Son 1."]);
});

test("los saltos de línea separan los pasos y se ignora lo que no tiene letras", () => {
  const r = extraerFrases("Pasos:\n1. Abre Ventas\n2. Guarda\n...\n", 0, true);
  assert.deepEqual(r.frases, ["Pasos:", "1. Abre Ventas.", "2. Guarda."]);
});
