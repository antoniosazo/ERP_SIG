"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export type Asignacion = { empresaId: string; perfilId: string };
export type PerfilOpcion = { id: string; nombre: string; descripcion: string | null; base: string | null };
type Opcion = { id: string; label: string };

/** Perfil que se propone al agregar una empresa: el Contador base, o el primero que haya. */
export const perfilPorDefecto = (perfiles: PerfilOpcion[]) => (perfiles.find((p) => p.base === "Contador") ?? perfiles[0])?.id ?? "";

/** Empresas asignadas a un usuario y su perfil en cada una; lo comparten la invitación y la edición. */
export function AsignacionesEmpresas({
  empresas,
  perfiles,
  value,
  onChange,
  esAdminFirma,
  error,
}: {
  empresas: Opcion[];
  perfiles: PerfilOpcion[];
  value: Asignacion[];
  onChange: (v: Asignacion[]) => void;
  esAdminFirma: boolean;
  error?: string;
}) {
  const libres = empresas.filter((e) => !value.some((a) => a.empresaId === e.id));
  const cambiar = (i: number, parcial: Partial<Asignacion>) => onChange(value.map((a, j) => (j === i ? { ...a, ...parcial } : a)));
  const usados = perfiles.filter((p) => value.some((a) => a.perfilId === p.id));

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <Label>Empresas asignadas y perfil en cada una</Label>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onChange([...value, { empresaId: libres[0]!.id, perfilId: perfilPorDefecto(perfiles) }])}
          disabled={libres.length === 0}
        >
          Agregar empresa
        </Button>
      </div>

      {value.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {esAdminFirma
            ? "Sin empresas asignadas (opcional para un Administrador de firma, que ve todas)."
            : empresas.length === 0
              ? "Esta firma todavía no tiene empresas: crea una antes de invitar a un contador."
              : "Agrega al menos una empresa."}
        </p>
      )}

      {value.map((a, i) => (
        <div key={a.empresaId} className="flex items-end gap-2">
          <div className="flex-1 space-y-1">
            <Label className="text-xs text-muted-foreground">Empresa</Label>
            <Select value={a.empresaId} onValueChange={(v) => cambiar(i, { empresaId: v })}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {empresas
                  .filter((e) => e.id === a.empresaId || !value.some((x) => x.empresaId === e.id))
                  .map((e) => (
                    <SelectItem key={e.id} value={e.id}>
                      {e.label}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>
          <div className="w-44 space-y-1">
            <Label className="text-xs text-muted-foreground">Perfil</Label>
            <Select value={a.perfilId} onValueChange={(v) => cambiar(i, { perfilId: v })}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Elige un perfil" />
              </SelectTrigger>
              <SelectContent>
                {perfiles.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.nombre}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange(value.filter((_, j) => j !== i))}>
            Quitar
          </Button>
        </div>
      ))}

      {usados.length > 0 && (
        <ul className="space-y-0.5 text-xs text-muted-foreground">
          {usados.map((p) => (
            <li key={p.id}>
              <span className="font-medium text-foreground">{p.nombre}:</span> {p.descripcion || "perfil propio de la firma"}.
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">
        Qué incluye cada perfil, y cómo crear uno a medida, en{" "}
        <Link href="/admin/perfiles" className="underline underline-offset-2">
          Perfiles
        </Link>
        .
      </p>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
