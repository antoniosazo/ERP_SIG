"use client";

import { createContext, useContext, useMemo } from "react";
import type { Permiso } from "@erp/shared";
import { permisoDeRuta } from "@/lib/permisos-rutas";

const PermisosContext = createContext<ReadonlySet<string> | null>(null);

/**
 * Permisos de la persona en la empresa abierta, para que el menú y el buscador muestren solo lo
 * que puede abrir. Es solo comodidad: cada página y cada acción vuelve a controlar en el servidor.
 */
export function PermisosProvider({ permisos, children }: { permisos: readonly Permiso[]; children: React.ReactNode }) {
  const conjunto = useMemo(() => new Set<string>(permisos), [permisos]);
  return <PermisosContext.Provider value={conjunto}>{children}</PermisosContext.Provider>;
}

/** ¿Puede abrir esta ruta del panel (relativa a `/panel/[empresaId]`)? Sin proveedor, todo se muestra. */
export function usePuedeVerRuta(): (ruta: string) => boolean {
  const permisos = useContext(PermisosContext);
  return (ruta) => {
    if (!permisos) return true;
    const permiso = permisoDeRuta(ruta);
    return !permiso || permisos.has(permiso);
  };
}

/** ¿Tiene este permiso en la empresa abierta? Sin proveedor, todo se muestra. */
export function usePuede(): (permiso: Permiso) => boolean {
  const permisos = useContext(PermisosContext);
  return (permiso) => !permisos || permisos.has(permiso);
}
