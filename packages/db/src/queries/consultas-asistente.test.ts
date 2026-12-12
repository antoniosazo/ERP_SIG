/** Límites de consultas del asistente con una base real (necesita el Postgres local); sin él se omite. */
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { config } from "dotenv";
import { eq } from "drizzle-orm";

config({ path: path.resolve(import.meta.dirname, "../../../../.env"), quiet: true });
const disponible = !!process.env.PLATAFORMA_DATABASE_URL;

describe("límites del asistente", { skip: !disponible && "sin Postgres local configurado" }, () => {
  let m: typeof import("../index");
  const cuentas: string[] = [];
  const nuevaCuenta = async () => {
    const [u] = await m.dbPlataforma
      .insert(m.plataforma.usuarios)
      .values({ nombre: "Límites", email: `limites-${Date.now()}-${cuentas.length}@test.local` })
      .returning({ id: m.plataforma.usuarios.id });
    cuentas.push(u!.id);
    return u!.id;
  };
  const usar = async (usuarioId: string, veces: number, cuando: string) => {
    for (let i = 0; i < veces; i++) assert.ok((await m.reservarConsultaAsistente(usuarioId, new Date(cuando))).ok);
  };
  const probar = async (usuarioId: string, cuando: string) => {
    const r = await m.reservarConsultaAsistente(usuarioId, new Date(cuando));
    return r.ok ? "ok" : r.limite;
  };

  before(async () => {
    m = await import("../index");
    await m.migrarPlataforma();
  });

  after(async () => {
    if (!m) return;
    for (const id of cuentas) await m.dbPlataforma.delete(m.plataforma.usuarios).where(eq(m.plataforma.usuarios.id, id));
    await m.cerrarConexiones();
  });

  test("20 al día, contadas por el día de Chile y no por el de UTC", async () => {
    const id = await nuevaCuenta();
    await usar(id, 20, "2026-06-09T15:00:00Z");
    // 03:00 UTC del miércoles todavía es martes en Chile (UTC-4).
    assert.equal(await probar(id, "2026-06-10T03:00:00Z"), "dia");
    assert.equal(await probar(id, "2026-06-10T12:00:00Z"), "ok");
  });

  test("100 a la semana, y el lunes se renueva", async () => {
    const id = await nuevaCuenta();
    for (const dia of ["08", "09", "10", "11", "12"]) await usar(id, 20, `2026-06-${dia}T15:00:00Z`);
    assert.equal(await probar(id, "2026-06-13T15:00:00Z"), "semana");
    assert.equal(await probar(id, "2026-06-15T15:00:00Z"), "ok");
  });

  test("guarda la pregunta, deja votar solo a quien la hizo y la borra a los 90 días", async () => {
    const [id, otra] = [await nuevaCuenta(), await nuevaCuenta()];
    const r = await m.reservarConsultaAsistente(id);
    assert.ok(r.ok);
    const [firma] = await m.dbPlataforma.select({ id: m.plataforma.firmasContables.id }).from(m.plataforma.firmasContables).limit(1);
    const datos = { firmaContableId: firma!.id, empresa: "E", pantalla: "Resumen", pregunta: "¿Hay conciliación?", respuesta: "Hoy no está disponible." };
    await m.guardarRespuestaAsistente(r.id, datos);
    assert.equal(await m.votarConsultaAsistente(r.id, otra, -1), false);
    assert.equal(await m.votarConsultaAsistente(r.id, id, -1), true);
    for (const filtro of ["todas", "no-sirvieron", "posible-falta"] as const) {
      assert.ok((await m.listarConsultasAsistente(filtro)).some((c) => c.id === r.id && c.voto === -1), filtro);
    }
    await m.guardarRespuestaAsistente(r.id, datos, new Date(Date.now() + 91 * 86_400_000));
    assert.ok(!(await m.listarConsultasAsistente()).some((c) => c.id === r.id));
  });

  test("las preguntas simultáneas no pasan del límite, y una devuelta libera el cupo", async () => {
    const id = await nuevaCuenta();
    const ahora = new Date("2026-06-09T15:00:00Z");
    const todas = await Promise.all(Array.from({ length: 30 }, () => m.reservarConsultaAsistente(id, ahora)));
    const aceptadas = todas.flatMap((r) => (r.ok ? [r.id] : []));
    assert.equal(aceptadas.length, 20);
    await m.devolverConsultaAsistente(aceptadas[0]!);
    assert.equal(await probar(id, "2026-06-09T16:00:00Z"), "ok");
  });
});
