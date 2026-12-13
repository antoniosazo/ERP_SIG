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
  // Firma propia: el cupo mensual cuenta todo lo de la firma.
  let firmaId: string;
  const nuevaCuenta = async () => {
    const [u] = await m.dbPlataforma
      .insert(m.plataforma.usuarios)
      .values({ nombre: "Límites", email: `limites-${Date.now()}-${cuentas.length}@test.local` })
      .returning({ id: m.plataforma.usuarios.id });
    cuentas.push(u!.id);
    return u!.id;
  };
  const usar = async (usuarioId: string, veces: number, cuando: string) => {
    for (let i = 0; i < veces; i++) assert.ok((await m.reservarConsultaAsistente(usuarioId, firmaId, new Date(cuando))).ok);
  };
  const probar = async (usuarioId: string, cuando: string) => {
    const r = await m.reservarConsultaAsistente(usuarioId, firmaId, new Date(cuando));
    return r.ok ? "ok" : r.limite;
  };

  before(async () => {
    m = await import("../index");
    await m.migrarPlataforma();
    const [f] = await m.dbPlataforma
      .insert(m.plataforma.firmasContables)
      .values({ rut: `teo-${Date.now()}`, razonSocial: "Cupo Teo", proveedor: "servidor" })
      .returning({ id: m.plataforma.firmasContables.id });
    firmaId = f!.id;
  });

  after(async () => {
    if (!m) return;
    for (const id of cuentas) await m.dbPlataforma.delete(m.plataforma.usuarios).where(eq(m.plataforma.usuarios.id, id));
    if (firmaId) await m.dbPlataforma.delete(m.plataforma.firmasContables).where(eq(m.plataforma.firmasContables.id, firmaId));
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
    const r = await m.reservarConsultaAsistente(id, firmaId);
    assert.ok(r.ok);
    const datos = { firmaContableId: firmaId, empresa: "E", pantalla: "Resumen", pregunta: "¿Hay conciliación?", respuesta: "Hoy no está disponible." };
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
    const todas = await Promise.all(Array.from({ length: 30 }, () => m.reservarConsultaAsistente(id, firmaId, ahora)));
    const aceptadas = todas.flatMap((r) => (r.ok ? [r.id] : []));
    assert.equal(aceptadas.length, 20);
    await m.devolverConsultaAsistente(aceptadas[0]!);
    assert.equal(await probar(id, "2026-06-09T16:00:00Z"), "ok");
  });

  test("la misma cuenta preguntando a la vez en dos firmas no pasa del tope diario", async () => {
    const [otra] = await m.dbPlataforma
      .insert(m.plataforma.firmasContables)
      .values({ rut: `teo2-${Date.now()}`, razonSocial: "Cupo Teo 2", proveedor: "servidor" })
      .returning({ id: m.plataforma.firmasContables.id });
    try {
      const ahora = new Date("2026-06-09T15:00:00Z");
      for (let vez = 0; vez < 5; vez++) {
        const id = await nuevaCuenta();
        await usar(id, 19, ahora.toISOString());
        const dos = await Promise.all([firmaId, otra!.id].map((f) => m.reservarConsultaAsistente(id, f, ahora)));
        assert.equal(dos.filter((r) => r.ok).length, 1);
      }
    } finally {
      await m.dbPlataforma.delete(m.plataforma.firmasContables).where(eq(m.plataforma.firmasContables.id, otra!.id));
    }
  });
});
