"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { DeterminacionContexto, DeterminacionRol } from "@erp/shared";
import {
  completarReglasSugeridasAction,
  guardarReglaDeterminacionAction,
} from "@/lib/actions/determinacion-cuentas";
import { FILAS_DETERMINACION as FILAS } from "@/lib/determinacion-filas";
import { usePuede } from "@/components/panel/permisos-context";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

type Opcion = { id: string; label: string };
type Regla = { contexto: string; rol: string; cuentaId: string };

const SIN_CUENTA = "__none__";

export function DeterminacionCuentasManager({
  empresaId,
  reglas,
  cuentas,
}: {
  empresaId: string;
  reglas: Regla[];
  cuentas: Opcion[];
}) {
  const router = useRouter();
  const puede = usePuede();
  const [isPending, startTransition] = useTransition();
  const [guardando, setGuardando] = useState<string | null>(null);

  const actual = new Map(reglas.map((r) => [`${r.contexto}/${r.rol}`, r.cuentaId]));

  function cambiar(contexto: DeterminacionContexto, rol: DeterminacionRol, valor: string) {
    const cuentaId = valor === SIN_CUENTA ? null : valor;
    setGuardando(`${contexto}/${rol}`);
    startTransition(async () => {
      const r = await guardarReglaDeterminacionAction(empresaId, { contexto, rol, cuentaId });
      setGuardando(null);
      if (r.ok) {
        toast.success(cuentaId ? "Regla guardada" : "Regla eliminada");
        router.refresh();
      } else {
        toast.error(r.error);
      }
    });
  }

  function completar() {
    startTransition(async () => {
      const r = await completarReglasSugeridasAction(empresaId);
      if (!r.ok) toast.error(r.error);
      else if (r.creadas === 0) toast.info("No había reglas vacías con una cuenta sugerida en el plan.");
      else {
        toast.success(`${r.creadas} regla(s) completada(s). Revísalas.`);
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-3">
    {puede("contabilidad.determinacion.editar") && (
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" onClick={completar} disabled={isPending}>
          Completar con valores sugeridos
        </Button>
        <p className="text-sm text-muted-foreground">
          Llena solo las reglas vacías. Gasto de compra, existencias y GR-IR los eliges tú.
        </p>
      </div>
    )}
    <div className="rounded-xl ring-1 ring-foreground/10">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-72">Rol contable</TableHead>
            <TableHead>Cuenta</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {FILAS.map((f) => {
            const clave = `${f.contexto}/${f.rol}`;
            return (
              <TableRow key={clave}>
                <TableCell>
                  <div className="font-medium">{f.label}</div>
                  <div className="text-xs text-muted-foreground">{f.ayuda}</div>
                </TableCell>
                <TableCell>
                  <Select
                    value={actual.get(clave) ?? SIN_CUENTA}
                    onValueChange={(v) => cambiar(f.contexto, f.rol, v)}
                    disabled={isPending && guardando === clave}
                  >
                    <SelectTrigger className="w-full max-w-md">
                      <SelectValue placeholder="Sin regla" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={SIN_CUENTA}>Sin regla</SelectItem>
                      {cuentas.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
    </div>
  );
}
