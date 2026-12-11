"use client";

import Link from "next/link";
import { ChevronDownIcon } from "lucide-react";
import { cambiarDeFirmaAction } from "@/lib/actions/acceso-firmas";
import { formatearRut } from "@erp/shared";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/** `firmaNombre` solo cuando la lista mezcla empresas de varias firmas. */
export type EmpresaOpcion = { id: string; razonSocial: string; rut: string; firmaNombre?: string };

/** Selector de empresa en el header del panel — cambia de empresa o vuelve a la cartera. */
export function EmpresaSwitcher({
  empresas,
  actual,
  puedeVerFirma = false,
  puedeCambiarFirma = false,
  soloEmpresas = false,
}: {
  empresas: EmpresaOpcion[];
  actual: EmpresaOpcion;
  /** Admin de firma o superadmin dentro de una firma: ofrece volver a la página de la firma. */
  puedeVerFirma?: boolean;
  /** Pertenece a varias firmas: ofrece volver a elegir con cuál trabajar. */
  puedeCambiarFirma?: boolean;
  /** Trabaja solo en empresas asignadas: la lista trae las de todas sus firmas y cambiar de empresa puede cambiar de firma. */
  soloEmpresas?: boolean;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1 outline-none hover:bg-muted">
        <div className="min-w-0 text-left leading-tight">
          <p className="max-w-48 truncate text-sm font-medium">{actual.razonSocial}</p>
          <p className="truncate text-xs text-muted-foreground tabular-nums">
            {formatearRut(actual.rut)}
          </p>
        </div>
        <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        {empresas.map((e) => (
          <DropdownMenuItem key={e.id} asChild>
            {soloEmpresas ? (
              // `/entrar` es un Route Handler: fija la firma de la empresa y recuerda la última usada.
              <a href={`/entrar/${e.id}`} className="flex flex-col items-start gap-0">
                <OpcionTexto empresa={e} />
              </a>
            ) : (
              <Link href={`/panel/${e.id}`} className="flex flex-col items-start gap-0">
                <OpcionTexto empresa={e} />
              </Link>
            )}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          {soloEmpresas ? (
            <Link href="/mis-empresas?elegir">Ver todas mis empresas</Link>
          ) : (
            <Link href="/admin/empresas">Ver todas las empresas</Link>
          )}
        </DropdownMenuItem>
        {puedeVerFirma && (
          <DropdownMenuItem asChild>
            <Link href="/admin/firmas">Ir a la firma</Link>
          </DropdownMenuItem>
        )}
        {puedeCambiarFirma && !soloEmpresas && (
          <DropdownMenuItem asChild>
            <form action={cambiarDeFirmaAction}>
              <button type="submit" className="w-full text-left">Cambiar de firma</button>
            </form>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function OpcionTexto({ empresa }: { empresa: EmpresaOpcion }) {
  return (
    <>
      <span className="truncate text-sm">{empresa.razonSocial}</span>
      <span className="truncate text-xs text-muted-foreground tabular-nums">
        {formatearRut(empresa.rut)}
        {empresa.firmaNombre && ` · ${empresa.firmaNombre}`}
      </span>
    </>
  );
}
