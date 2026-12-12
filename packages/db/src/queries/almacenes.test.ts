/** Maestro de almacenes con una base real (necesita el Postgres local); sin él se omite. */
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { crearAlmacenSchema } from "@erp/shared";
import { config } from "dotenv";
import { and, eq, isNull } from "drizzle-orm";
import pg from "pg";

config({ path: path.resolve(import.meta.dirname, "../../../../.env"), quiet: true });
process.env.FIRMAS_PROVEEDOR = "servidor";
const disponible = !!process.env.PLATAFORMA_DATABASE_URL && !!process.env.FIRMAS_DATABASE_URL;

describe("maestro de almacenes", { skip: !disponible && "sin Postgres local configurado" }, () => {
  const sufijo = Date.now().toString().slice(-7);
  const ctx = { usuarioId: "00000000-0000-4000-8000-000000000002", usuarioNombre: "Prueba" } as never;
  let m: typeof import("../index");
  let firma: string;
  const empresas: string[] = [];

  before(async () => {
    m = await import("../index");
    await m.migrarPlataforma();
    firma = (await m.crearFirmaContable({ rut: `6${sufijo}-1`, razonSocial: "Almacenes", planContratado: "Basico", estado: "Activa" })).id;
    await m.conFirma(firma, async () => {
      const [clp] = await m.db.select().from(m.monedas).where(and(isNull(m.monedas.empresaId), eq(m.monedas.codigo, "CLP")));
      await m.db.insert(m.usuarios).values({ id: (ctx as { usuarioId: string }).usuarioId, nombre: "Prueba", email: "almacenes@example.com" });
      const [plantilla] = await m.db.select().from(m.planCuentasPlantillas).limit(1);
      for (const rut of ["76000000-0", "77111111-6"]) {
        empresas.push((await m.crearEmpresaConInicializacion({ rut, razonSocial: `Empresa ${rut}`, giro: "x", regimenTributario: "General", monedaFuncionalId: clp!.id, permiteMultimoneda: false, aplicaIfrs: false, planCuentasPlantillaId: plantilla!.id, fechaPrimerPeriodoContable: "2026-01-01", estado: "Activa" } as never)).id);
      }
    });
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

  test("nace con el principal, mantiene uno solo y no deja editar el de otra empresa", async () => {
    await m.conFirma(firma, async () => {
      const [empresa, otra] = empresas as [string, string];
      const datos = (x: Record<string, unknown>) => crearAlmacenSchema.parse(x);
      const principales = async () => (await m.listarAlmacenes(empresa)).filter((a) => a.esPrincipal).map((a) => a.codigo);

      assert.deepEqual(await principales(), ["PRINCIPAL"]);
      const sucursal = await m.crearAlmacen(empresa, datos({ codigo: "SUC", nombre: "Sucursal", comuna: "" }), ctx);
      assert.equal(sucursal.comuna, null);
      await assert.rejects(
        m.crearAlmacen(empresa, datos({ codigo: "SUC", nombre: "Repetido" }), ctx),
        (e: Error) => `${e.message} ${(e.cause as Error | undefined)?.message}`.includes("almacenes_empresa_codigo_unique"),
      );
      await assert.rejects(m.crearAlmacen(empresa, datos({ codigo: "X", nombre: "X", esPrincipal: true, estado: "Inactivo" }), ctx), /debe estar activo/);

      await m.actualizarAlmacen(sucursal.id, empresa, datos({ codigo: "SUC", nombre: "Sucursal", esPrincipal: true }), ctx);
      assert.deepEqual(await principales(), ["SUC"]);
      await assert.rejects(m.actualizarAlmacen(sucursal.id, empresa, datos({ codigo: "SUC", nombre: "Sucursal" }), ctx), /marca otro como principal/);
      await assert.rejects(m.actualizarAlmacen(sucursal.id, empresa, datos({ codigo: "SUC", nombre: "Sucursal", esPrincipal: true, estado: "Inactivo" }), ctx), /debe estar activo/);
      await assert.rejects(m.actualizarAlmacen(sucursal.id, otra, datos({ codigo: "SUC", nombre: "Ajeno" }), ctx), /no existe en esta empresa/);
    });
  });
});
