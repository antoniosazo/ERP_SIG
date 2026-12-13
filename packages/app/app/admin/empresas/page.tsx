import { redirect } from "next/navigation";
import { limitesDeFirma, listarEmpresas } from "@erp/db";
import { obtenerSesionDeFirma } from "@/lib/auth-helpers";
import { EmpresasGrid } from "@/components/empresas-grid";

export const dynamic = "force-dynamic";

export default async function EmpresasPage() {
  const session = await obtenerSesionDeFirma();
  if (!session?.user) redirect("/login");

  const todasLasEmpresas = await listarEmpresas();

  // Administrador de la firma ve toda la cartera; el resto solo las empresas que tiene asignadas.
  const empresas = session.user.esAdminFirma
    ? todasLasEmpresas
    : todasLasEmpresas.filter((e) =>
        session.user.empresas.some((asignacion) => asignacion.empresaId === e.id),
      );

  const limites = session.user.esAdminFirma ? await limitesDeFirma(session.user.firmaContableId) : null;

  // Sin dato real de "último acceso" todavía (no hay tracking en la base) — null lo oculta en la tarjeta.
  const conCopia = new Set(todasLasEmpresas.map((e) => e.copiaDeEmpresaId));
  const filas = empresas.map((e) => ({ ...e, ultimoAcceso: null, esPrueba: !!e.copiaDeEmpresaId, tieneCopia: conCopia.has(e.id) }));

  return (
    <>
      <EmpresasGrid
        empresas={filas}
        puedeCrear={!!limites && todasLasEmpresas.length < limites.empresas}
        puedeCopiar={session.user.esSuperAdmin}
      />
      {limites && (
        <p className="mt-4 text-sm text-muted-foreground">
          {todasLasEmpresas.length} de {limites.empresas} empresas de tu plan.
          {todasLasEmpresas.length >= limites.empresas && " Para crear otra hay que cambiar de plan."}
        </p>
      )}
    </>
  );
}
