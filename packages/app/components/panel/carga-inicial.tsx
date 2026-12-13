"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { MAX_BYTES_CARGA, type MaestroCarga } from "@erp/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cargaCuentasAction, cargaProductosAction, cargaTercerosAction, type RespuestaCarga } from "@/lib/actions/carga-inicial";

const MAESTROS = {
  cuentas: { titulo: "Plan de cuentas", detalle: "Agrega cuentas debajo de las que ya tiene la empresa.", accion: cargaCuentasAction },
  terceros: { titulo: "Clientes y proveedores", detalle: "Los grupos tienen que existir antes.", accion: cargaTercerosAction },
  productos: { titulo: "Productos y servicios", detalle: "Los grupos de productos tienen que existir antes.", accion: cargaProductosAction },
} as const;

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

function Maestro({ empresaId, maestro, paso }: { empresaId: string; maestro: MaestroCarga; paso: number }) {
  const { titulo, detalle, accion } = MAESTROS[maestro];
  const [pendiente, iniciar] = useTransition();
  const [archivo, setArchivo] = useState<File | null>(null);
  const [resultado, setResultado] = useState<Resultado | null>(null);

  function plantilla() {
    iniciar(async () => {
      const r = await accion(empresaId, { accion: "plantilla" });
      if (!r.ok) toast.error(r.error);
      else if ("plantillaBase64" in r) descargar(r.plantillaBase64, `plantilla-${maestro}.xlsx`);
    });
  }

  function enviar(tipo: "revisar" | "grabar") {
    if (!archivo) return;
    if (archivo.size > MAX_BYTES_CARGA) {
      toast.error("El archivo es demasiado grande: divídelo en varios.");
      return;
    }
    iniciar(async () => {
      try {
        const r = await accion(empresaId, { accion: tipo, archivoBase64: await archivoABase64(archivo) });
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

export function CargaInicial({ empresaId, maestros }: { empresaId: string; maestros: readonly MaestroCarga[] }) {
  if (!maestros.length) return <p className="text-sm text-muted-foreground">No tienes permiso para cargar maestros en esta empresa.</p>;
  return (
    <div className="space-y-4">
      {maestros.map((m, i) => (
        <Maestro key={m} empresaId={empresaId} maestro={m} paso={i + 1} />
      ))}
    </div>
  );
}
