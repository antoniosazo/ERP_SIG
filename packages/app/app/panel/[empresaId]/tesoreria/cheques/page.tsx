import { ChequesPage } from "@/components/panel/cheques-pages";
import { exigirVerRuta } from "@/lib/auth-helpers";

export const dynamic = "force-dynamic";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ empresaId: string }>;
  searchParams: Promise<{ estado?: string }>;
}) {
  const { empresaId } = await params;
  await exigirVerRuta(empresaId, "/tesoreria/cheques");
  const { estado } = await searchParams;
  return <ChequesPage empresaId={empresaId} estado={estado} />;
}
