"use client";

import { ArrowLeftIcon, LogOutIcon, ShieldCheckIcon } from "lucide-react";
import { usePathname } from "next/navigation";
import { salirFirmaAction } from "@/lib/actions/acceso-firmas";
import { olvidarAvisoFirma } from "@/lib/aviso-firma";
import { Button } from "@/components/ui/button";

/** Recordatorio persistente del contexto; en el panel lo dibuja solo la ventana principal, no cada pestaña. */
export function ContextoFirmaBanner({ nombre }: { nombre: string }) {
  // En Firmas ya se está en la lista: lo que queda por hacer es salir de la firma.
  const enFirmas = usePathname() === "/superadmin/firmas";
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-primary/20 bg-accent dark:bg-primary/5 px-4 py-2 text-sm">
      <div className="flex min-w-0 items-center gap-2">
        <ShieldCheckIcon className="size-4 shrink-0 text-accent-foreground dark:text-primary" aria-hidden="true" />
        <p className="min-w-0 text-foreground">
          <span className="font-semibold">Acceso de superadmin:</span> {nombre}
          <span className="ml-2 text-muted-foreground">Las acciones se registran con tu usuario.</span>
        </p>
      </div>
      <form action={salirFirmaAction} onSubmit={olvidarAvisoFirma}>
        <Button type="submit" size="xs" variant="outline">
          {enFirmas ? (
            <>
              <LogOutIcon className="size-3" aria-hidden="true" /> Salir de la firma
            </>
          ) : (
            <>
              <ArrowLeftIcon className="size-3" aria-hidden="true" /> Volver a firmas
            </>
          )}
        </Button>
      </form>
    </div>
  );
}
