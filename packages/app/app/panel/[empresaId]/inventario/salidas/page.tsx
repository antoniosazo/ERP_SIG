import { AjustesStockPagina } from "@/components/panel/ajustes-stock-pagina";
import { exigirVerRuta } from "@/lib/auth-helpers";

export const dynamic = "force-dynamic";

export default async function SalidasMercanciasPage({ params }: { params: Promise<{ empresaId: string }> }) {
  const { empresaId } = await params;
  await exigirVerRuta(empresaId, "/inventario/salidas");
  return <AjustesStockPagina empresaId={empresaId} clase="salida" />;
}
