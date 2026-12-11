import { redirect } from "next/navigation";
import { listarPerfiles } from "@erp/db";
import { obtenerSesionDeFirma } from "@/lib/auth-helpers";
import { PerfilesAdmin } from "@/components/perfiles-admin";
import { TypographyHeading } from "@/components/ui/typography";

export const dynamic = "force-dynamic";

/** Perfiles de permisos de la firma: los usa Usuarios para dar acceso por empresa. Solo Administrador de firma. */
export default async function PerfilesPage() {
  const session = await obtenerSesionDeFirma();
  if (!session.user.esAdminFirma) redirect("/admin/empresas");

  const perfiles = await listarPerfiles();
  return (
    <>
      <TypographyHeading
        title="Perfiles de permisos"
        description="Un perfil define qué puede ver y hacer una persona dentro de una empresa. Se asigna por empresa en Usuarios; los Administradores de la firma tienen siempre acceso completo."
      />
      <PerfilesAdmin perfiles={perfiles} />
    </>
  );
}
