"use client";

import { MontoInput } from "@/components/panel/monto-input";
import { SelectorBuscable, type OpcionBuscable } from "@/components/panel/selector-buscable";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export type CuentaPagoOpcion = OpcionBuscable & { requiereCentroCosto: boolean; requiereTercero: boolean };

export type LineaCuentaForm = {
  clave: number;
  cuentaId: string;
  monto: string;
  centroCostoId: string;
  terceroId: string;
  glosa: string;
};

export const nuevaLineaCuenta = (clave: number): LineaCuentaForm => ({
  clave,
  cuentaId: "",
  monto: "",
  centroCostoId: "",
  terceroId: "",
  glosa: "",
});

/** Cuentas contables contra las que va un cobro o pago directo. */
export function PagoCuentasEditor({
  lineas,
  onChange,
  cuentas,
  centrosCosto,
  socios,
  decimales,
}: {
  decimales: number;
  lineas: LineaCuentaForm[];
  onChange: (lineas: LineaCuentaForm[]) => void;
  cuentas: CuentaPagoOpcion[];
  centrosCosto: OpcionBuscable[];
  socios: OpcionBuscable[];
}) {
  const cuentaPorId = new Map(cuentas.map((c) => [c.id, c]));
  const cambiar = (clave: number, cambio: Partial<LineaCuentaForm>) =>
    onChange(lineas.map((l) => (l.clave === clave ? { ...l, ...cambio } : l)));
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Cuentas contables</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {lineas.map((l, i) => {
          const cuenta = cuentaPorId.get(l.cuentaId);
          return (
            <div key={l.clave} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-2 sm:col-span-2">
                <Label>Cuenta</Label>
                <SelectorBuscable
                  opciones={cuentas}
                  valor={l.cuentaId}
                  onCambio={(id) => cambiar(l.clave, { cuentaId: id ?? "" })}
                  placeholder="Buscar por código o nombre…"
                  ariaLabel={`Cuenta de la línea ${i + 1}`}
                />
              </div>
              <div className="space-y-2">
                <Label>Monto</Label>
                <MontoInput decimales={decimales} valor={Number(l.monto) || 0} onValorChange={(v) => cambiar(l.clave, { monto: String(v) })} />
              </div>
              <div className="space-y-2">
                <Label htmlFor={`glosa-${l.clave}`}>Detalle (opcional)</Label>
                <Input id={`glosa-${l.clave}`} value={l.glosa} onChange={(e) => cambiar(l.clave, { glosa: e.target.value })} />
              </div>
              {(centrosCosto.length > 0 || cuenta?.requiereCentroCosto) && (
                <div className="space-y-2 sm:col-span-2">
                  <Label>Centro de costo{cuenta?.requiereCentroCosto ? "" : " (opcional)"}</Label>
                  <SelectorBuscable
                    opciones={centrosCosto}
                    valor={l.centroCostoId}
                    onCambio={(id) => cambiar(l.clave, { centroCostoId: id ?? "" })}
                    ariaLabel={`Centro de costo de la línea ${i + 1}`}
                  />
                </div>
              )}
              {cuenta?.requiereTercero && (
                <div className="space-y-2 sm:col-span-2">
                  <Label>Socio de negocio</Label>
                  <SelectorBuscable
                    opciones={socios}
                    valor={l.terceroId}
                    onCambio={(id) => cambiar(l.clave, { terceroId: id ?? "" })}
                    ariaLabel={`Socio de la línea ${i + 1}`}
                  />
                </div>
              )}
              {lineas.length > 1 && (
                <div className="flex items-end sm:col-span-2 lg:col-span-4">
                  <Button type="button" variant="ghost" size="sm" onClick={() => onChange(lineas.filter((x) => x.clave !== l.clave))}>
                    Quitar cuenta
                  </Button>
                </div>
              )}
            </div>
          );
        })}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onChange([...lineas, nuevaLineaCuenta(Math.max(...lineas.map((x) => x.clave)) + 1)])}
        >
          + Agregar otra cuenta
        </Button>
        <p className="text-sm text-muted-foreground">
          No calcula IVA. Si el cobro del banco viene con factura, regístrala como compra y págala al proveedor.
        </p>
      </CardContent>
    </Card>
  );
}
