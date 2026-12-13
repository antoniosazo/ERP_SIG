import { CargaInicial } from "@/components/panel/carga-inicial";
import { TypographyHeading } from "@/components/ui/typography";
import { exigirVerRuta } from "@/lib/auth-helpers";

export const dynamic = "force-dynamic";
// Grabar un archivo grande puede tardar más que el límite normal de una acción.
export const maxDuration = 300;

export default async function CargaInicialPage({ params }: { params: Promise<{ empresaId: string }> }) {
  const { empresaId } = await params;
  const acceso = await exigirVerRuta(empresaId, "/configuracion/carga-inicial");

  return (
    <>
      <TypographyHeading
        title="Carga inicial"
        description="Sube los maestros de la empresa desde Excel. Solo agrega: lo que ya existe no se toca."
      />
      <CargaInicial
        empresaId={empresaId}
        maestros={[
          ...(acceso.permisos.has("contabilidad.plan-cuentas.editar") ? (["cuentas"] as const) : []),
          ...(acceso.permisos.has("socios.terceros.editar") ? (["terceros"] as const) : []),
          ...(acceso.permisos.has("inventario.productos.editar") ? (["productos"] as const) : []),
        ]}
      />
    </>
  );
}
