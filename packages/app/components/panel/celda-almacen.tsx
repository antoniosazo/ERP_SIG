"use client";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export type AlmacenOpcion = { id: string; label: string; principal: boolean; activo: boolean };

/** Almacén de una línea de inventario. Sin elegir, se muestra (y se usa) el principal. */
export function CeldaAlmacen({
  almacenes,
  value,
  onValueChange,
  disabled,
  vacio,
}: {
  almacenes: AlmacenOpcion[];
  value: string | null | undefined;
  onValueChange: (id: string) => void;
  disabled?: boolean;
  /** Qué mostrar sin nada elegido, cuando lo que se usará no es el almacén principal. */
  vacio?: string;
}) {
  return (
    <Select value={value ?? (vacio ? "" : (almacenes.find((a) => a.principal)?.id ?? ""))} onValueChange={onValueChange} disabled={disabled}>
      <SelectTrigger className="w-full min-w-40" aria-label="Almacén">
        <SelectValue placeholder={vacio ?? "—"} />
      </SelectTrigger>
      <SelectContent>
        {almacenes
          .filter((a) => a.activo || a.id === value)
          .map((a) => (
            <SelectItem key={a.id} value={a.id}>
              {a.label}
            </SelectItem>
          ))}
      </SelectContent>
    </Select>
  );
}
