import { notFound } from "next/navigation";
import { listarAccesosDeEmpresa, listarPerfiles } from "@erp/db";
import { UsuariosEmpresa } from "@/components/panel/usuarios-empresa";
import { obtenerAccesoEmpresa, exigirVerRuta } from "@/lib/auth-helpers";
import { TypographyHeading } from "@/components/ui/typography";

export const dynamic = "force-dynamic";

export default async function UsuariosEmpresaPage({ params }: { params: Promise<{ empresaId: string }> }) {
  const { empresaId } = await params;
  await exigirVerRuta(empresaId, "/configuracion/usuarios");
  const acceso = await obtenerAccesoEmpresa(empresaId);
  if (!acceso) notFound();

  const [personas, perfiles] = await Promise.all([listarAccesosDeEmpresa(acceso.session.user.firmaContableId, empresaId), listarPerfiles()]);
  const todo = acceso.session.user.esAdminFirma;

  return (
    <>
      <TypographyHeading
        title="Usuarios"
        description="Quién entra a esta empresa y qué puede hacer. Puedes dar un perfil y ajustar permisos sueltos, pero nunca más de lo que tú tienes."
      />
      <UsuariosEmpresa
        empresaId={empresaId}
        yo={acceso.session.user.id}
        limite={todo ? null : [...acceso.permisos]}
        personas={personas}
        perfiles={perfiles.map((p) => ({ id: p.id, nombre: p.nombre, permisos: p.permisos }))}
      />
    </>
  );
}
