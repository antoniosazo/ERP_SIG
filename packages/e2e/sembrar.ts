/**
 * Siembra la base LOCAL para las pruebas de pantalla: una firma, tres usuarios (administrador,
 * contador y asistente) y una empresa con su ejercicio. Solo corre contra el Postgres local:
 * se niega a seguir si las URLs no apuntan a localhost.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { and, eq, isNull } from "drizzle-orm";
import { ENTORNO_LOCAL } from "./entorno";

for (const [k, v] of Object.entries(ENTORNO_LOCAL)) process.env[k] = v;
for (const k of ["PLATAFORMA_DATABASE_URL", "FIRMAS_DATABASE_URL"]) {
  if (!/@(localhost|127\.0\.0\.1)[:/]/.test(process.env[k] ?? "")) throw new Error(`${k} no apunta a localhost: no se siembra`);
}

const m = await import("@erp/db");
const sufijo = Date.now().toString().slice(-7);
const PASSWORD = "Prueba-e2e-2026";
const correo = (n: string) => `${n}.${sufijo}@e2e.local`;

await m.migrarPlataforma();
const firma = await m.crearFirmaContable({ rut: `9${sufijo}-1`, razonSocial: "Firma E2E", planContratado: "Profesional", estado: "Activa" });

const empresa = await m.conFirma(firma.id, async () => {
  const [clp] = await m.db.select().from(m.monedas).where(and(isNull(m.monedas.empresaId), eq(m.monedas.codigo, "CLP")));
  const [plantilla] = await m.db.select().from(m.planCuentasPlantillas).limit(1);
  const e = await m.crearEmpresaConInicializacion({
    rut: "76000000-0", razonSocial: "Empresa E2E", giro: "Pruebas", regimenTributario: "General",
    monedaFuncionalId: clp!.id, permiteMultimoneda: true, aplicaIfrs: true,
    planCuentasPlantillaId: plantilla!.id, fechaPrimerPeriodoContable: "2025-01-01", estado: "Activa",
  } as never);
  await m.generarEjercicio(e.id, 2025);
  await m.generarEjercicio(e.id, 2026);
  await m.generarEjercicio(e.id, 2027);
  await m.db.update(m.periodosContables).set({ estado: "Desbloqueado" }).where(eq(m.periodosContables.empresaId, e.id));
  return e;
});

const admin = await m.crearUsuarioActivoConPassword({ firmaContableId: firma.id, nombre: "Admin E2E", email: correo("admin"), password: PASSWORD, esAdminFirma: true, empresas: [] });
const contador = await m.crearUsuarioActivoConPassword({ firmaContableId: firma.id, nombre: "Contador E2E", email: correo("contador"), password: PASSWORD, empresas: [{ empresaId: empresa.id, rol: "Contador" }] });
const asistente = await m.crearUsuarioActivoConPassword({ firmaContableId: firma.id, nombre: "Asistente E2E", email: correo("asistente"), password: PASSWORD, empresas: [{ empresaId: empresa.id, rol: "Asistente" }] });

writeFileSync(
  path.resolve(import.meta.dirname, ".semilla.json"),
  JSON.stringify({ password: PASSWORD, empresaId: empresa.id, admin: correo("admin"), contador: correo("contador"), asistente: correo("asistente"), ids: [admin.usuarioId, contador.usuarioId, asistente.usuarioId] }, null, 2),
);
console.log(`Semilla lista: empresa ${empresa.id}`);
await m.cerrarConexiones();
process.exit(0);
