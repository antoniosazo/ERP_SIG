import assert from "node:assert/strict";
import { test } from "node:test";
import { formatearMonto } from "./formato";

test("un monto muestra los decimales de su moneda sin esconder fracciones guardadas", () => {
  assert.equal(formatearMonto(1500), "1.500");
  assert.equal(formatearMonto("1500.0000"), "1.500");
  assert.equal(formatearMonto(0.25), "0,25");
  assert.equal(formatearMonto(10.5, 2), "10,50");
  assert.equal(formatearMonto(1.2345, 2), "1,2345");
  assert.equal(formatearMonto(-3, 8), "-3,0000");
});
