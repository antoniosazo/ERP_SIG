/** Reglas sugeridas con una base real (necesita el Postgres local); sin él se omite. */
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { config } from "dotenv";
import { eq, isNull } from "drizzle-orm";
import pg from "pg";

config({ path: path.resolve(import.meta.dirname, "../../../../.env"), quiet: true });
process.env.FIRMAS_PROVEEDOR = "servidor";
const disponible = !!process.env.PLATAFORMA_DATABASE_URL && !!process.env.FIRMAS_DATABASE_URL;

describe("reglas sugeridas", { skip: !disponible && "sin Postgres local configurado" }, () => {
  const sufijo = Date.now().toString().slice(-7);
  let m: typeof import("../index");
  let firma: string;

  before(async () => {
    m = await import("../index");
    await m.migrarPlataforma();
    firma = (await m.crearFirmaContable({ rut: `6${sufijo}-3`, razonSocial: "Reglas", planContratado: "Basico", estado: "Activa" })).id;
  });

  after(async () => {
    if (!m) return;
    const { firmasContables } = m.plataforma;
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

  test("la empresa nueva nace con reglas, sin gasto, y completar no pisa lo definido", async () => {
    await m.conFirma(firma, async () => {
      const [moneda] = await m.db.select().from(m.monedas).where(isNull(m.monedas.empresaId)).limit(1);
      const [plantilla] = await m.db.select().from(m.planCuentasPlantillas).limit(1);
      const empresa = await m.crearEmpresaConInicializacion({ rut: "76000000-0", razonSocial: "E", giro: "x", regimenTributario: "General", monedaFuncionalId: moneda!.id, permiteMultimoneda: false, aplicaIfrs: false, planCuentasPlantillaId: plantilla!.id, fechaPrimerPeriodoContable: "2026-01-01", estado: "Activa" } as never);
      const reglas = () => m.listarReglasDeterminacion(empresa.id);
      const claves = async () => (await reglas()).map((r) => `${r.contexto}/${r.rol}`).sort();

      const iniciales = await claves();
      assert.equal(iniciales.length, 9);
      assert.ok(!iniciales.includes("compra/gasto"));
      assert.equal(await m.completarReglasSugeridasDeEmpresa(empresa.id), 0);

      const caja = (await m.listarPlanCuentasDeEmpresa(empresa.id)).find((c) => c.codigoCuenta === "1.1.1")!;
      await m.guardarReglaDeterminacion(empresa.id, { contexto: "compra", rol: "cuenta_por_pagar", cuentaId: caja.id });
      await m.guardarReglaDeterminacion(empresa.id, { contexto: "venta", rol: "ingreso", cuentaId: null });
      assert.equal(await m.completarReglasSugeridasDeEmpresa(empresa.id), 1);
      assert.equal((await reglas()).find((r) => r.rol === "cuenta_por_pagar")!.cuentaId, caja.id);
    });
  });
});
