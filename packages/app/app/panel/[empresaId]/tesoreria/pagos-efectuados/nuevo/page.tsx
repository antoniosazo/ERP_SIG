import { PagoNuevoPage } from "@/components/panel/pagos-pages";
import { exigirVerRuta } from "@/lib/auth-helpers";

export const dynamic = "force-dynamic";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ empresaId: string }>;
  searchParams: Promise<{ terceroId?: string; documentoId?: string; movimiento?: string }>;
}) {
  const [{ empresaId }, filtros] = await Promise.all([params, searchParams]);
  await exigirVerRuta(empresaId, "/tesoreria/pagos-efectuados/nuevo");
  return (
    <PagoNuevoPage
      empresaId={empresaId}
      tipo="Efectuado"
      terceroInicialId={filtros.terceroId}
      documentoInicialId={filtros.documentoId}
      movimientoId={filtros.movimiento}
    />
  );
}
