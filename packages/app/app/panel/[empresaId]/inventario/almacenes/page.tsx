import { listarAlmacenes } from "@erp/db";
import { AlmacenesManager } from "@/components/panel/almacenes-manager";
import { TypographyHeading } from "@/components/ui/typography";
import { exigirVerRuta } from "@/lib/auth-helpers";

export const dynamic = "force-dynamic";

export default async function AlmacenesPage({ params }: { params: Promise<{ empresaId: string }> }) {
  const { empresaId } = await params;
  await exigirVerRuta(empresaId, "/inventario/almacenes");
  const almacenes = await listarAlmacenes(empresaId);

  return (
    <>
      <TypographyHeading
        title="Almacenes"
        description="Lugares donde guardas la mercadería. Las existencias todavía no se separan por almacén."
      />
      <AlmacenesManager
        empresaId={empresaId}
        almacenes={almacenes.map((a) => ({
          id: a.id,
          codigo: a.codigo,
          nombre: a.nombre,
          direccion: a.direccion,
          comuna: a.comuna,
          encargado: a.encargado,
          esPrincipal: a.esPrincipal,
          estado: a.estado,
        }))}
      />
    </>
  );
}
