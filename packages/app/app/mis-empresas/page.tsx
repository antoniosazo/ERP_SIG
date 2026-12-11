import Image from "next/image";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { BuildingIcon, ChevronRightIcon } from "lucide-react";
import { formatearRut } from "@erp/shared";
import { obtenerSesion } from "@/lib/auth-helpers";
import { COOKIE_ULTIMA_EMPRESA } from "@/lib/firma-activa-cookie";
import { rutaInicial } from "@/lib/inicio";
import { LogoutButton } from "@/components/logout-button";

export const dynamic = "force-dynamic";

/**
 * Inicio de quien solo trabaja en empresas asignadas: todas sus empresas, de todas sus firmas, sin
 * pasar por la firma. Al llegar desde el inicio lo lleva a la última empresa en que trabajó;
 * `?elegir` muestra siempre la lista (es lo que abre "Ver todas mis empresas").
 */
export default async function MisEmpresasPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await obtenerSesion();
  if (!session?.user) redirect("/login");
  if (!session.user.soloEmpresas) redirect(rutaInicial(session.user));

  const empresas = session.user.misEmpresas;
  const { elegir } = await searchParams;
  if (elegir === undefined) {
    const ultima = (await cookies()).get(COOKIE_ULTIMA_EMPRESA)?.value;
    if (ultima && empresas.some((e) => e.empresaId === ultima)) redirect(`/entrar/${ultima}`);
  }

  // Con empresas en varias firmas se agrupan por firma; con una sola, la firma ni se menciona.
  const grupos = new Map<string, typeof empresas>();
  for (const e of empresas) grupos.set(e.firmaNombre, [...(grupos.get(e.firmaNombre) ?? []), e]);
  const mostrarFirma = grupos.size > 1;

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-12">
      <div className="w-full max-w-lg space-y-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <Image src="/login.png" alt="Tessora ERP" width={64} height={64} priority />
          <div>
            <h1 className="text-xl font-semibold">¿En qué empresa vas a trabajar?</h1>
            <p className="mt-1 text-sm text-muted-foreground">Puedes cambiar de empresa cuando quieras desde el selector de arriba.</p>
          </div>
        </div>
        {empresas.length === 0 ? (
          <p className="rounded-md border p-4 text-center text-sm text-muted-foreground">
            Todavía no tienes empresas asignadas. Pide a tu administrador que te dé acceso.
          </p>
        ) : (
          <div className="space-y-5">
            {[...grupos].map(([firma, lista]) => (
              <section key={firma} className="space-y-2">
                {mostrarFirma && <h2 className="px-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">{firma}</h2>}
                <ul className="space-y-2">
                  {lista.map((e) => (
                    <li key={e.empresaId}>
                      {/* Enlace común (no <Link>): /entrar es un Route Handler que fija la firma y redirige. */}
                      <a
                        href={`/entrar/${e.empresaId}`}
                        className="group flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3 transition-colors hover:border-primary hover:bg-accent"
                      >
                        <span className="flex min-w-0 items-center gap-3">
                          <BuildingIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                          <span className="min-w-0">
                            <span className="block truncate font-medium">{e.razonSocial}</span>
                            {e.rut && <span className="block text-xs text-muted-foreground tabular-nums">{formatearRut(e.rut)}</span>}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                          {e.rol}
                          <ChevronRightIcon className="size-4 transition-colors group-hover:text-primary" aria-hidden />
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
        <div className="flex justify-center">
          <LogoutButton />
        </div>
      </div>
    </div>
  );
}
