/** Límites de cada plan con una base real (necesita el Postgres local); sin él se omite. */
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { config } from "dotenv";
import { and, eq, isNull } from "drizzle-orm";
import pg from "pg";

config({ path: path.resolve(import.meta.dirname, "../../../../.env"), quiet: true });
process.env.FIRMAS_PROVEEDOR = "servidor";
const disponible = !!process.env.PLATAFORMA_DATABASE_URL && !!process.env.FIRMAS_DATABASE_URL;

describe("límites del plan", { skip: !disponible && "sin Postgres local configurado" }, () => {
  const sufijo = Date.now().toString().slice(-7);
  let m: typeof import("../index");
  let firma: string;
  let plantillaPlan: string;
  let clp: string;
  const usuarios: string[] = [];

  before(async () => {
    m = await import("../index");
    await m.migrarPlataforma();
    firma = (await m.crearFirmaContable({ rut: `8${sufijo}-1`, razonSocial: "Cupos", planContratado: "Basico", estado: "Activa" })).id;
    await m.conFirma(firma, async () => {
      const [moneda] = await m.db.select().from(m.monedas).where(and(isNull(m.monedas.empresaId), eq(m.monedas.codigo, "CLP")));
      clp = moneda!.id;
      const [plantilla] = await m.db.select().from(m.planCuentasPlantillas).limit(1);
      plantillaPlan = plantilla!.id;
    });
    const { usuarios: tabla } = m.plataforma;
    for (let i = 0; i < 11; i++) {
      const [u] = await m.dbPlataforma.insert(tabla).values({ nombre: "Cupo", email: `cupo-${sufijo}-${i}@example.com` }).returning();
      usuarios.push(u!.id);
    }
  });

  after(async () => {
    if (!m) return;
    const { firmasContables, usuarios: tabla } = m.plataforma;
    for (const id of usuarios) await m.dbPlataforma.delete(tabla).where(eq(tabla.id, id));
    const [fila] = await m.dbPlataforma.select().from(firmasContables).where(eq(firmasContables.id, firma));
    await m.dbPlataforma.delete(firmasContables).where(eq(firmasContables.id, firma));
    await m.cerrarConexiones();
    const base = (fila as { baseDatos?: string } | undefined)?.baseDatos;
    if (!base) return;
    const servidor = new pg.Client({ connectionString: process.env.FIRMAS_DATABASE_URL });
    await servidor.connect();
    await servidor.query(`drop database if exists "${base}" with (force)`);
    await servidor.end();
  });

  const crear = (n: number) =>
    m.crearEmpresaConInicializacion({
      rut: `76${String(n).padStart(6, "0")}-0`, razonSocial: `Empresa ${n}`, giro: "x", regimenTributario: "General", monedaFuncionalId: clp,
      permiteMultimoneda: false, aplicaIfrs: false, planCuentasPlantillaId: plantillaPlan, fechaPrimerPeriodoContable: "2026-01-01", estado: "Activa",
    } as never);
  const plan = (planContratado: "Basico" | "Profesional") =>
    m.dbPlataforma.update(m.plataforma.firmasContables).set({ planContratado }).where(eq(m.plataforma.firmasContables.id, firma));

  test("el plan Básico permite 10 empresas, también con dos altas a la vez", async () => {
    await m.conFirma(firma, async () => {
      for (let i = 1; i <= 9; i++) await crear(i);
      const dos = await Promise.allSettled([crear(10), crear(11)]);
      assert.deepEqual(dos.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
      assert.equal(await m.contarEmpresas(m.db), 10);
      await assert.rejects(crear(12), /permite hasta 10 empresas/);

      await plan("Profesional");
      await crear(12);
      assert.equal(await m.contarEmpresas(m.db), 11);
      // Bajar de plan no toca lo que hay: solo impide crear más.
      await plan("Basico");
      await assert.rejects(crear(13), /permite hasta 10 empresas/);
      assert.equal(await m.contarEmpresas(m.db), 11);
    });
  });

  test("Teo: 200 consultas al mes por firma en el plan Básico, y se renueva con el mes de Chile", async () => {
    // Fechas futuras: la limpieza de 90 días, que otra suite corre a la vez sobre la misma base,
    // borraría las pasadas.
    const junio = new Date("2031-06-15T15:00:00Z");
    // Diez cuentas con su tope diario de 20 llenan las 200 de la firma; la última entra a la vez que otra.
    for (const id of usuarios.slice(0, 9)) {
      for (let i = 0; i < 20; i++) assert.ok((await m.reservarConsultaAsistente(id, firma, junio)).ok);
    }
    for (let i = 0; i < 19; i++) assert.ok((await m.reservarConsultaAsistente(usuarios[9]!, firma, junio)).ok);
    const juntas = await Promise.all([usuarios[9]!, usuarios[10]!].map((id) => m.reservarConsultaAsistente(id, firma, junio)));
    assert.equal(juntas.filter((r) => r.ok).length, 1);
    assert.deepEqual(juntas.find((r) => !r.ok), { ok: false, limite: "mes", maximo: 200 });
    assert.equal(await m.consultasDelMes(firma, junio), 200);

    // 30 de junio a las 23:30 en Chile todavía es junio; 00:30 del 1 de julio ya no.
    const antes = await m.reservarConsultaAsistente(usuarios[10]!, firma, new Date("2031-07-01T03:30:00Z"));
    assert.equal(antes.ok || antes.limite, "mes");
    assert.ok((await m.reservarConsultaAsistente(usuarios[10]!, firma, new Date("2031-07-01T04:30:00Z"))).ok);

    // La consulta de julio no cuenta en junio.
    assert.equal(await m.consultasDelMes(firma, junio), 200);

    await plan("Profesional");
    assert.ok((await m.reservarConsultaAsistente(usuarios[10]!, firma, junio)).ok);
    await plan("Basico");
  });
});
