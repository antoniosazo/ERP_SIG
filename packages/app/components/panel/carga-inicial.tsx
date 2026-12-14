"use client";

import { Fragment, useState, useTransition } from "react";
import { toast } from "sonner";
import { MAX_BYTES_CARGA, type AperturaCarga, type TipoCarga } from "@erp/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SelectorBuscable, type OpcionBuscable } from "@/components/panel/selector-buscable";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  cargaCuentasAction,
  cargaInventarioAction,
  cargaPorCobrarAction,
  cargaPorPagarAction,
  cargaProductosAction,
  cargaTercerosAction,
  type RespuestaCarga,
} from "@/lib/actions/carga-inicial";

const MAESTROS = {
  cuentas: { titulo: "Plan de cuentas", detalle: "Agrega cuentas debajo de las que ya tiene la empresa.", accion: cargaCuentasAction },
  terceros: { titulo: "Clientes y proveedores", detalle: "Los grupos tienen que existir antes.", accion: cargaTercerosAction },
  productos: { titulo: "Productos y servicios", detalle: "Los grupos de productos tienen que existir antes.", accion: cargaProductosAction },
  porCobrar: { titulo: "Facturas por cobrar", detalle: "Una fila por documento pendiente, con lo que falta por cobrar. Los clientes tienen que estar cargados.", accion: cargaPorCobrarAction },
  porPagar: { titulo: "Facturas por pagar", detalle: "Una fila por documento pendiente, con lo que falta por pagar. Los proveedores tienen que estar cargados.", accion: cargaPorPagarAction },
  inventario: { titulo: "Inventario inicial", detalle: "Una fila por producto y almacén, con la cantidad y el costo. Los productos tienen que estar cargados.", accion: cargaInventarioAction },
} as const;

const usaApertura = (t: TipoCarga) => t === "porCobrar" || t === "porPagar" || t === "inventario";

type Resultado = Extract<RespuestaCarga, { resultado: unknown }>["resultado"];

async function archivoABase64(archivo: File): Promise<string> {
  const bytes = new Uint8Array(await archivo.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin);
}

function descargar(base64: string, nombre: string) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const enlace = document.createElement("a");
  enlace.href = url;
  enlace.download = nombre;
  enlace.click();
  URL.revokeObjectURL(url);
}

function Avisos({ titulo, avisos, className }: { titulo: string; avisos: Resultado["errores"]; className?: string }) {
  if (!avisos.length) return null;
  return (
    <div className="space-y-1">
      <p className={`text-sm font-medium ${className ?? ""}`}>{titulo}</p>
      <div className="max-h-64 overflow-auto rounded-xl ring-1 ring-foreground/10">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-20">Fila</TableHead>
              <TableHead>Detalle</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {avisos.map((a) => (
              <TableRow key={a.fila}>
                <TableCell className="tabular-nums">{a.fila}</TableCell>
                <TableCell className="whitespace-normal">{a.mensaje}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

function Maestro({ empresaId, maestro, paso, apertura }: { empresaId: string; maestro: TipoCarga; paso: number; apertura?: AperturaCarga }) {
  const { titulo, detalle, accion } = MAESTROS[maestro];
  const [pendiente, iniciar] = useTransition();
  const [archivo, setArchivo] = useState<File | null>(null);
  // El resultado vale para la apertura con que se revisó: al cambiarla hay que revisar de nuevo.
  const llave = apertura ? `${apertura.fechaApertura}|${apertura.cuentaAperturaId}` : "";
  const [revisado, setRevisado] = useState<{ llave: string; datos: Resultado } | null>(null);
  const resultado = revisado?.llave === llave ? revisado.datos : null;
  const setResultado = (datos: Resultado | null) => setRevisado(datos ? { llave, datos } : null);

  function plantilla() {
    iniciar(async () => {
      const r = await accion(empresaId, { accion: "plantilla" });
      if (!r.ok) toast.error(r.error);
      else if ("plantillaBase64" in r) descargar(r.plantillaBase64, `plantilla-${maestro}.xlsx`);
    });
  }

  function enviar(tipo: "revisar" | "grabar") {
    if (!archivo) return;
    if (apertura && (!apertura.fechaApertura || !apertura.cuentaAperturaId)) {
      toast.error("Indica la fecha y la cuenta puente de apertura.");
      return;
    }
    if (archivo.size > MAX_BYTES_CARGA) {
      toast.error("El archivo es demasiado grande: divídelo en varios.");
      return;
    }
    iniciar(async () => {
      try {
        const r = await accion(empresaId, { accion: tipo, archivoBase64: await archivoABase64(archivo), apertura });
        if (!r.ok) {
          toast.error(r.error);
          setResultado(null);
          return;
        }
        if (!("resultado" in r)) return;
        setResultado(r.resultado);
        if (r.resultado.grabado) toast.success(`Carga lista: ${r.resultado.nuevas} registro(s) nuevo(s).`);
        else if (tipo === "grabar") toast.warning("No se grabó nada: revisa los errores.");
      } catch {
        toast.error("No se pudo leer o enviar el archivo. Vuelve a elegirlo.");
      }
    });
  }

  return (
    <section className="space-y-3 rounded-xl border p-4">
      <div>
        <h2 className="font-medium">
          {paso}. {titulo}
        </h2>
        <p className="text-sm text-muted-foreground">{detalle}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" onClick={plantilla} disabled={pendiente}>
          Descargar plantilla
        </Button>
        <Input
          type="file"
          accept=".xlsx,.xls"
          aria-label={`Archivo de ${titulo}`}
          className="w-auto max-w-full"
          // Cambiarlo mientras se revisa grabaría un archivo distinto del que se revisó.
          disabled={pendiente}
          onChange={(e) => {
            setArchivo(e.target.files?.[0] ?? null);
            setResultado(null);
          }}
        />
        <Button onClick={() => enviar("revisar")} disabled={!archivo || pendiente}>
          {pendiente ? "Procesando..." : "Revisar"}
        </Button>
      </div>

      {resultado && (
        <div className="space-y-3">
          <p className="text-sm">
            {resultado.total} fila(s): <strong>{resultado.nuevas}</strong> {resultado.grabado ? "cargadas" : "nuevas"}, {resultado.omitidas.length} ya
            existen y <span className={resultado.errores.length ? "font-medium text-destructive" : ""}>{resultado.errores.length} con error</span>.
          </p>
          {!!resultado.totales?.length && (
            <p className="text-sm">
              {resultado.grabado ? "Total cargado" : "Total a cargar"}:{" "}
              <strong className="tabular-nums">{resultado.totales.map((t) => `${t.moneda} ${t.monto.toLocaleString("es-CL", { maximumFractionDigits: 4 })}`).join(" · ")}</strong>. Compáralo con el
              sistema anterior.
            </p>
          )}
          {resultado.ignoradas.length > 0 && <p className="text-sm text-amber-600">Columnas que no se usan: {resultado.ignoradas.join(", ")}.</p>}
          <Avisos titulo="Corrige estas filas y vuelve a subir el archivo" avisos={resultado.errores} className="text-destructive" />
          <Avisos titulo="Se omiten" avisos={resultado.omitidas} className="text-muted-foreground" />
          {!resultado.grabado && resultado.errores.length === 0 && resultado.nuevas > 0 && (
            <Button onClick={() => enviar("grabar")} disabled={pendiente}>
              Cargar {resultado.nuevas} registro(s)
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

export function CargaInicial({
  empresaId,
  maestros,
  cuentasApertura,
  cuentaApertura,
  fechaApertura,
}: {
  empresaId: string;
  maestros: readonly TipoCarga[];
  cuentasApertura: OpcionBuscable[];
  cuentaApertura: string;
  fechaApertura: string;
}) {
  const [fecha, setFecha] = useState(fechaApertura);
  const [cuentaId, setCuentaId] = useState(cuentaApertura);
  if (!maestros.length) return <p className="text-sm text-muted-foreground">No tienes permiso para cargar datos en esta empresa.</p>;
  const primerSaldo = maestros.findIndex(usaApertura);
  return (
    <div className="space-y-4">
      {maestros.map((m, i) => (
        <Fragment key={m}>
          {i === primerSaldo && (
            <section className="space-y-3 rounded-xl border p-4">
              <div>
                <h2 className="font-medium">Apertura</h2>
                <p className="text-sm text-muted-foreground">
                  Los saldos y el inventario se contabilizan en esta fecha contra una cuenta puente, que al terminar la apertura debe quedar en cero.
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="fecha-apertura">Fecha de apertura</Label>
                  <Input id="fecha-apertura" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label>Cuenta puente</Label>
                  <SelectorBuscable
                    ariaLabel="Cuenta puente de apertura"
                    opciones={cuentasApertura}
                    value={cuentaId || null}
                    onValueChange={(v) => setCuentaId(v ?? "")}
                    placeholder="Elige la cuenta…"
                  />
                </div>
              </div>
            </section>
          )}
          <Maestro empresaId={empresaId} maestro={m} paso={i + 1} apertura={usaApertura(m) ? { fechaApertura: fecha, cuentaAperturaId: cuentaId } : undefined} />
        </Fragment>
      ))}
    </div>
  );
}
