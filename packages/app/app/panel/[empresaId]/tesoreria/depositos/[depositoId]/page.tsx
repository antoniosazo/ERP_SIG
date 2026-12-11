import { DepositoDetallePage } from "@/components/panel/cheques-pages";
import { exigirVerRuta } from "@/lib/auth-helpers";

export const dynamic = "force-dynamic";

export default async function Page({
  params,
}: {
  params: Promise<{ empresaId: string; depositoId: string }>;
}) {
  const { empresaId, depositoId } = await params;
  await exigirVerRuta(empresaId, "/tesoreria/depositos/[depositoId]");
  return <DepositoDetallePage empresaId={empresaId} depositoId={depositoId} />;
}
