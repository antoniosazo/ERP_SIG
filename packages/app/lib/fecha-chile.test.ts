import assert from "node:assert/strict";
import { test } from "node:test";
import { hoyEnChile } from "@erp/shared";

test("de noche en Chile «hoy» sigue siendo hoy, aunque en UTC ya sea mañana", () => {
  // Verano (UTC−3): 22:30 del 13 de diciembre.
  assert.equal(hoyEnChile(new Date("2026-12-14T01:30:00Z")), "2026-12-13");
  // Invierno (UTC−4): 23:30 del 30 de junio.
  assert.equal(hoyEnChile(new Date("2026-07-01T03:30:00Z")), "2026-06-30");
  // Víspera de año nuevo.
  assert.equal(hoyEnChile(new Date("2027-01-01T02:00:00Z")), "2026-12-31");
  // Y pasada la medianoche local ya es el día siguiente.
  assert.equal(hoyEnChile(new Date("2026-12-14T03:30:00Z")), "2026-12-14");
});
