import { PagoDetallePage } from "@/components/panel/pagos-pages";
import { exigirVerRuta } from "@/lib/auth-helpers";

export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ empresaId: string; pagoId: string }> }) {
  const { empresaId, pagoId } = await params;
  await exigirVerRuta(empresaId, "/tesoreria/pagos-efectuados/[pagoId]");
  return <PagoDetallePage empresaId={empresaId} tipo="Efectuado" pagoId={pagoId} />;
}
