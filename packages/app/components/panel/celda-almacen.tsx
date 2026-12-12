"use client";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export type AlmacenOpcion = { id: string; label: string; principal: boolean; activo: boolean };

/** Almacén de una línea de inventario. Sin elegir, se muestra (y se usa) el principal. */
export function CeldaAlmacen({
  almacenes,
  value,
  onValueChange,
  disabled,
}: {
  almacenes: AlmacenOpcion[];
  value: string | null | undefined;
  onValueChange: (id: string) => void;
  disabled?: boolean;
}) {
  return (
    <Select value={value ?? almacenes.find((a) => a.principal)?.id ?? ""} onValueChange={onValueChange} disabled={disabled}>
      <SelectTrigger className="w-full min-w-40" aria-label="Almacén">
        <SelectValue placeholder="—" />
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
