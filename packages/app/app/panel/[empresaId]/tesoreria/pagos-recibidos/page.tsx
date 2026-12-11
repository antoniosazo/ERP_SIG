import { PagosListaPage } from "@/components/panel/pagos-pages";
import { exigirVerRuta } from "@/lib/auth-helpers";

export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ empresaId: string }> }) {
  const { empresaId } = await params;
  await exigirVerRuta(empresaId, "/tesoreria/pagos-recibidos");
  return <PagosListaPage empresaId={empresaId} tipo="Recibido" />;
}
