"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { DeterminacionContexto, DeterminacionRol } from "@erp/shared";
import {
  completarReglasSugeridasAction,
  guardarReglaDeterminacionAction,
} from "@/lib/actions/determinacion-cuentas";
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

const FILAS: { contexto: DeterminacionContexto; rol: DeterminacionRol; label: string; ayuda: string }[] = [
  { contexto: "venta", rol: "cuenta_por_cobrar", label: "Cuenta por cobrar (general)", ayuda: "Fallback cuando el cliente no tiene cuenta puente." },
  { contexto: "venta", rol: "ingreso", label: "Ingreso por ventas (general)", ayuda: "Cuenta de ingreso por defecto." },
  { contexto: "venta", rol: "ingreso_exento", label: "Ingreso exento (general)", ayuda: "Ingreso para líneas exentas." },
  { contexto: "venta", rol: "descuento_venta", label: "Descuentos sobre ventas", ayuda: "Contrapartida de descuentos comerciales." },
  { contexto: "venta", rol: "costo_venta", label: "Costo de venta (general)", ayuda: "Cuenta de resultado del asiento de costo al vender inventario." },
  { contexto: "compra", rol: "cuenta_por_pagar", label: "Cuenta por pagar (general)", ayuda: "Fallback cuando el proveedor no tiene cuenta puente." },
  { contexto: "compra", rol: "gasto", label: "Gasto de compra por defecto", ayuda: "Cuenta de imputación por defecto para líneas de compra." },
  { contexto: "compra", rol: "inventario", label: "Existencias (general)", ayuda: "Cuenta de existencias: cargo en la Entrada de Mercadería y haber del costo de venta." },
  { contexto: "compra", rol: "gr_ir", label: "Cuenta puente GR-IR", ayuda: "Transitorio de pasivo entre la recepción y la factura de compra." },
  { contexto: "impuesto", rol: "iva_debito", label: "IVA débito fiscal", ayuda: "Fallback cuando el impuesto de venta no tiene cuenta asignada." },
  { contexto: "impuesto", rol: "iva_credito", label: "IVA crédito fiscal", ayuda: "Fallback cuando el impuesto de compra no tiene cuenta asignada." },
  { contexto: "general", rol: "resultado_ejercicio", label: "Resultado del ejercicio", ayuda: "Cuenta de Patrimonio donde el cierre de ejercicio traspasa la utilidad o pérdida del año." },
  { contexto: "general", rol: "activo_fijo", label: "Activo fijo (general)", ayuda: "Fallback cuando la clase del activo no tiene su propia cuenta configurada." },
  { contexto: "general", rol: "depreciacion_acumulada", label: "Depreciación acumulada (general)", ayuda: "Fallback cuando la clase del activo no tiene su propia cuenta configurada." },
  { contexto: "general", rol: "gasto_depreciacion", label: "Gasto por depreciación (general)", ayuda: "Fallback cuando la clase del activo no tiene su propia cuenta configurada." },
  { contexto: "general", rol: "cuenta_compensacion_capitalizacion", label: "Compensación de capitalización", ayuda: "Contrapartida de una capitalización manual (sin factura de compra)." },
];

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
