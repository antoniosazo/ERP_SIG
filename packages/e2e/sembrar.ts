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

const ctxAuditoria = { usuarioId: "", usuarioNombre: "Siembra" };

/** Crea una empresa con ejercicios 2025–2027 desbloqueados. */
async function crearEmpresa(razonSocial: string, rut: string, aplicaIfrs: boolean) {
  const [clp] = await m.db.select().from(m.monedas).where(and(isNull(m.monedas.empresaId), eq(m.monedas.codigo, "CLP")));
  const [plantilla] = await m.db.select().from(m.planCuentasPlantillas).limit(1);
  const e = await m.crearEmpresaConInicializacion({
    rut, razonSocial, giro: "Pruebas", regimenTributario: "General",
    monedaFuncionalId: clp!.id, permiteMultimoneda: true, aplicaIfrs,
    planCuentasPlantillaId: plantilla!.id, fechaPrimerPeriodoContable: "2025-01-01", estado: "Activa",
  } as never);
  for (const anio of [2025, 2026, 2027]) await m.generarEjercicio(e.id, anio);
  await m.db.update(m.periodosContables).set({ estado: "Desbloqueado" }).where(eq(m.periodosContables.empresaId, e.id));
  return e;
}

/** Un ingreso de 1.000.000 y un gasto de 400.000 en 2025: el resultado del año es 600.000. */
async function sembrarMovimientos2025(empresaId: string, usuarioId: string) {
  const plan = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresaId));
  const id = (codigo: string) => plan.find((c) => c.codigoCuenta === codigo)!.id;
  const ctx = { ...ctxAuditoria, usuarioId };
  const asiento = (glosa: string, debe: string, haber: string, monto: number) =>
    m.guardarAsientoManual(empresaId, { fecha: "2025-06-15", glosa, tipo: "traspaso", libro: "Ambos", contabilizar: true, lineas: [{ cuentaId: id(debe), debe: monto, haber: 0 }, { cuentaId: id(haber), debe: 0, haber: monto }] } as never, null, ctx);
  await asiento("Venta 2025", "1.1.1", "4.1.1", 1_000_000);
  await asiento("Arriendo 2025", "5.2.2", "1.1.1", 400_000);
}

const bloquearAnio = (empresaId: string, anio: number) =>
  m.db.update(m.periodosContables).set({ estado: "Bloqueado" }).where(and(eq(m.periodosContables.empresaId, empresaId), eq(m.periodosContables.anio, anio)));

const { empresa, cierre } = await m.conFirma(firma.id, async () => {
  const principal = await crearEmpresa("Empresa E2E", "76000000-0", true);
  // Marzo de 2025 bloqueado: sirve para probar que no se contabiliza en un período bloqueado.
  await m.db.update(m.periodosContables).set({ estado: "Bloqueado" }).where(and(eq(m.periodosContables.empresaId, principal.id), eq(m.periodosContables.anio, 2025), eq(m.periodosContables.mes, 3)));
  // Segunda empresa, con 2025 completo y bloqueado: lista para cerrar el ejercicio.
  const segunda = await crearEmpresa("Empresa Cierre E2E", "76111111-6", false);
  return { empresa: principal, cierre: segunda, segunda };
});

const admin = await m.crearUsuarioActivoConPassword({ firmaContableId: firma.id, nombre: "Admin E2E", email: correo("admin"), password: PASSWORD, esAdminFirma: true, empresas: [] });
await m.conFirma(firma.id, async () => {
  await sembrarMovimientos2025(cierre.id, admin.usuarioId);
  await bloquearAnio(cierre.id, 2025);
});
const contador = await m.crearUsuarioActivoConPassword({ firmaContableId: firma.id, nombre: "Contador E2E", email: correo("contador"), password: PASSWORD, empresas: [{ empresaId: empresa.id, rol: "Contador" }, { empresaId: cierre.id, rol: "Contador" }] });
const asistente = await m.crearUsuarioActivoConPassword({ firmaContableId: firma.id, nombre: "Asistente E2E", email: correo("asistente"), password: PASSWORD, empresas: [{ empresaId: empresa.id, rol: "Asistente" }] });

writeFileSync(
  path.resolve(import.meta.dirname, ".semilla.json"),
  JSON.stringify({ password: PASSWORD, empresaId: empresa.id, cierreId: cierre.id, admin: correo("admin"), contador: correo("contador"), asistente: correo("asistente"), ids: [admin.usuarioId, contador.usuarioId, asistente.usuarioId] }, null, 2),
);
console.log(`Semilla lista: empresa ${empresa.id}`);
await m.cerrarConexiones();
process.exit(0);
