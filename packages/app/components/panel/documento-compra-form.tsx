"use client";

import { AplicarAnticipos } from "@/components/panel/aplicar-anticipos";
import { AyudaError } from "@/components/panel/ayuda-error";
import { useMemo, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import { useFieldArray, useForm } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";
import {
  IVA_RECUPERABLE,
  guardarDocumentoCompraSchema,
  type ConfigFormularioDoc,
  type DocumentoCompraTipo,
} from "@erp/shared";
import {
  anularDocumentoCompraAction,
  crearYGuardarDocumentoCompraAction,
  descartarDocumentoCompraPendienteAction,
  actualizarFechasDocumentoCompraAction,
  guardarDocumentoCompraAction,
} from "@/lib/actions/compras";
import { etiquetaEstado, pasoSiguienteCompra, resumenErrores } from "@/lib/documentos-ux";
import { useCambiosSinGuardar } from "@/components/panel/cambios-sin-guardar";
import { aplicarConfig, CAMPOS_CABECERA, CAMPOS_LINEA } from "@/lib/documento-compra-campos";
import { CeldaAlmacen, type AlmacenOpcion } from "@/components/panel/celda-almacen";
import { COMPRA_TIPO_META } from "@/lib/compras";
import { Badge } from "@/components/ui/badge";
import { FlechaDetalle } from "@/components/panel/flecha-detalle";
import { MontoInput } from "@/components/panel/monto-input";
import { SelectorBuscable } from "@/components/panel/selector-buscable";
import { VolverBoton } from "@/components/panel/volver-boton";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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

export type Opcion = { id: string; label: string };
export type DocReferenciaOpcion = Opcion & { terceroId: string; monedaId: string };
export type ProveedorOpcion = Opcion & {
  condicionPagoDias?: number;
  monedaId?: string | null;
  esExtranjero?: boolean;
};

/** Tipo de documento de un proveedor extranjero (no emite DTE). */
const CODIGO_EXTRANJERO: Partial<Record<DocumentoCompraTipo, string>> = {
  factura: "EXT",
  entrada_mercaderia: "EXT",
  nota_credito: "EXT-NC",
  nota_debito: "EXT-ND",
};
export type ProductoCompraOpcion = Opcion & {
  esInventario: boolean;
  cuentaImputacionId: string | null;
  impuestoId: string | null;
  centroCostoId: string | null;
  categoriaContableId: string | null;
  precioUnitario: number;
  glosaSugerida: string | null;
};
export type CategoriaOpcion = Opcion & { ivaRecuperableDefault: string | null };

type FormValues = z.input<typeof guardarDocumentoCompraSchema>;
const NINGUNA = "__none__";
const ES_TRIBUTARIO = new Set<DocumentoCompraTipo>(["factura", "nota_credito", "nota_debito"]);
/** Campos de cabecera que casi nunca se tocan: van plegados bajo "Más opciones". */
const CAMPOS_SECUNDARIOS = new Set(["monedaId", "tipoCambio", "descuentoGlobalPct", "condicionPagoDias", "numAtCard", "glosa"]);

const fmt = (n: number) => n.toLocaleString("es-CL", { maximumFractionDigits: 4 });

function sumarDiasISO(iso: string, dias: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

export function DocumentoCompraForm({
  empresaId,
  docId,
  docTipo,
  estado,
  numeroInterno,
  asientoCorrelativo,
  puedeEditar,
  puedeAnular,
  hoy,
  config,
  valoresIniciales,
  proveedores,
  tiposDocumento,
  cuentas,
  categorias,
  centrosCosto,
  impuestos,
  monedas,
  productos,
  almacenes,
  docsReferencia,
  lineasPendientes,
  lineasFijas,
  monedaFuncionalId,
}: {
  empresaId: string;
  /** null = documento nuevo: se crea recién al guardar. */
  docId: string | null;
  docTipo: DocumentoCompraTipo;
  estado: string;
  numeroInterno: string | null;
  asientoCorrelativo: number | null;
  puedeEditar: boolean;
  puedeAnular: boolean;
  hoy: string;
  config: ConfigFormularioDoc;
  valoresIniciales: FormValues;
  proveedores: ProveedorOpcion[];
  tiposDocumento: Opcion[];
  cuentas: Opcion[];
  categorias: CategoriaOpcion[];
  centrosCosto: Opcion[];
  impuestos: (Opcion & { tasa: number })[];
  monedas: Opcion[];
  almacenes: AlmacenOpcion[];
  productos: ProductoCompraOpcion[];
  docsReferencia: DocReferenciaOpcion[];
  /** Saldo pendiente por línea (cuando este documento viene de un pedido). */
  lineasPendientes?: Record<number, number>;
  lineasFijas?: boolean;
  monedaFuncionalId: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [anulacionAbierta, setAnulacionAbierta] = useState(false);
  const [motivoAnulacion, setMotivoAnulacion] = useState("");
  const [fechaReversa, setFechaReversa] = useState(hoy);
  const [errorServidor, setErrorServidor] = useState<string | null>(null);
  const esNuevo = docId === null;
  const readOnly = estado !== "borrador" || !puedeEditar;
  const cabeceraOrigenFija = readOnly || !!lineasFijas;
  const lineaReadOnly = readOnly || !!lineasFijas;
  // Las facturas no pasan por borrador: se contabilizan al guardarse, y ya contabilizadas solo
  // se editan el vencimiento y la fecha de contabilización.
  const esFactura = docTipo === "factura";
  const fechasEditables = puedeEditar && esFactura && estado === "contabilizado";
  const esPedido = docTipo === "pedido";

  const tasaImpuesto = useMemo(() => new Map(impuestos.map((i) => [i.id, i.tasa])), [impuestos]);
  const cuentaLabel = useMemo(() => new Map(cuentas.map((c) => [c.id, c.label])), [cuentas]);
  const productoPorId = useMemo(() => new Map(productos.map((p) => [p.id, p])), [productos]);
  const categoriaPorId = useMemo(() => new Map(categorias.map((c) => [c.id, c])), [categorias]);

  const camposCabecera = useMemo(
    () => aplicarConfig(CAMPOS_CABECERA, config.cabecera).filter((c) => c.visible),
    [config],
  );
  const colsLinea = useMemo(
    () => aplicarConfig(CAMPOS_LINEA, config.linea).filter((c) => c.visible),
    [config],
  );

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    control,
    getValues,
    reset,
    formState: { errors, isDirty },
  } = useForm({
    resolver: zodResolver(guardarDocumentoCompraSchema),
    defaultValues: valoresIniciales,
  });
  useCambiosSinGuardar(isDirty);
  const { fields, append, remove } = useFieldArray({ control, name: "lineas" });
  const lineas = watch("lineas");
  const esServicio = (watch("modalidad") ?? "Artículo") === "Servicio";
  // Como un documento de tipo Servicio de SAP B1: sin artículo del maestro; la descripción
  // va primero y es obligatoria, junto a la cuenta, el impuesto y el importe.
  const conAlmacen = (docTipo === "pedido" || docTipo === "entrada_mercaderia" || docTipo === "nota_credito") && almacenes.length > 1;
  const columnasLinea = useMemo(() => {
    // La columna Almacén solo aporta donde se mueve stock y la empresa tiene más de uno.
    if (!esServicio) return conAlmacen ? colsLinea : colsLinea.filter((c) => c.id !== "almacenId");
    const glosa = colsLinea.find((c) => c.id === "glosa") ?? {
      id: "glosa",
      label: "Glosa",
      visible: true,
      estructural: false,
    };
    return [
      { ...glosa, label: "Descripción" },
      ...colsLinea.filter((c) => c.id !== "productoId" && c.id !== "almacenId" && c.id !== "glosa"),
    ];
  }, [colsLinea, esServicio, conAlmacen]);
  const descGlobal = watch("descuentoGlobalPct");
  const terceroActual = watch("terceroId");
  const monedaActual = watch("monedaId");
  function cambiarMoneda(monedaId: string) {
    if (monedaId !== getValues("monedaId") && getValues("anticipos")?.length) setValue("anticipos", []);
    // La tasa es de la moneda anterior: con 1, al guardar se toma la registrada para la fecha.
    if (monedaId !== getValues("monedaId")) setValue("tipoCambio", 1);
    setValue("monedaId", monedaId);
  }
  const facturasQueSePuedenCorregir = useMemo(
    () => docsReferencia.filter((f) => f.terceroId === terceroActual && f.monedaId === monedaActual),
    [docsReferencia, terceroActual, monedaActual],
  );

  const gFactor = 1 - (Number(descGlobal) || 0) / 100;
  const netoDe = (l: FormValues["lineas"][number] | undefined) =>
    (Number(l?.cantidad) || 0) *
    (Number(l?.precioUnitario) || 0) *
    (1 - (Number(l?.descuentoLineaPct) || 0) / 100) *
    gFactor;
  const ivaDe = (l: FormValues["lineas"][number] | undefined) => {
    if (!l || l.esExento || !l.impuestoId) return 0;
    if (l.ivaRecuperable === "No Recuperable") return 0;
    return (netoDe(l) * (tasaImpuesto.get(l.impuestoId) ?? 0)) / 100;
  };

  // Sin useMemo: watch("lineas") entrega el mismo arreglo al editar una línea y los totales quedaban fijos.
  const totales = (() => {
    let neto = 0;
    let exento = 0;
    let iva = 0;
    for (const l of lineas ?? []) {
      let n = netoDe(l);
      if (l.impuestoId && !l.esExento && l.ivaRecuperable === "No Recuperable") {
        n += (n * (tasaImpuesto.get(l.impuestoId) ?? 0)) / 100;
      }
      if (l.esExento) exento += n;
      else {
        neto += n;
        iva += ivaDe(l);
      }
    }
    const R = Math.round;
    return { neto, exento, iva: R(iva), total: R(neto) + R(exento) + R(iva) };
  })();

  function recomputarVencimiento(dias?: number) {
    if (readOnly) return;
    const f = watch("fechaEmision");
    if (!f) return;
    const d = dias ?? (Number(watch("condicionPagoDias")) || 0);
    setValue("fechaVencimiento", sumarDiasISO(f, d), { shouldValidate: true });
  }

  const enviar = (finalizar: boolean) =>
    handleSubmit(
      (data) => {
        setErrorServidor(null);
        startTransition(async () => {
          const payload = { ...data, docTipo };
          const r = docId
            ? await guardarDocumentoCompraAction(empresaId, docId, payload, { finalizar })
            : await crearYGuardarDocumentoCompraAction(empresaId, payload, { finalizar });
          if (r.ok) {
            toast.success(
              r.contabilizado
                ? esFactura ? "Factura guardada y contabilizada" : "Documento contabilizado"
                : r.abierto ? "Orden de compra abierta" : "Borrador guardado",
            );
            reset(getValues()); // lo guardado pasa a ser la base: ya no hay cambios pendientes
            if (docId) router.refresh();
            else router.replace(`/panel/${empresaId}/compras/documentos/${r.docId}`);
          } else {
            setErrorServidor(r.error);
            toast.error(r.error);
          }
        });
      },
      () => setErrorServidor(null),
    );

  function guardarFechas() {
    if (!docId) return;
    startTransition(async () => {
      const r = await actualizarFechasDocumentoCompraAction(empresaId, docId, {
        fechaVencimiento: watch("fechaVencimiento") as string,
        fechaContabilizacion: watch("fechaContabilizacion") as string,
      });
      if (r.ok) {
        toast.success("Fechas actualizadas");
        router.refresh();
      } else toast.error(r.error);
    });
  }

  function anular() {
    if (!docId) return;
    if (!motivoAnulacion.trim()) return toast.error("Indica el motivo de la anulación.");
    startTransition(async () => {
      const r = await anularDocumentoCompraAction(empresaId, docId, {
        motivo: motivoAnulacion,
        fechaReversa,
      });
      if (r.ok) {
        toast.success("Documento anulado y reversado");
        setAnulacionAbierta(false);
        router.refresh();
      } else toast.error(r.error);
    });
  }

  function descartar() {
    if (!docId) return;
    startTransition(async () => {
      const r = await descartarDocumentoCompraPendienteAction(empresaId, docId);
      if (r.ok) {
        toast.success("Borrador descartado");
        router.refresh();
      } else toast.error(r.error);
    });
  }

  const selOpt = (name: keyof FormValues, opciones: Opcion[], placeholder: string) => (
    <SelectorBuscable
      value={(watch(name) as string | undefined) ?? undefined}
      onValueChange={(v) => setValue(name, v as never, { shouldValidate: true })}
      opciones={opciones}
      placeholder={placeholder}
      disabled={readOnly}
    />
  );

  const campo = (label: string, field: ReactNode, extra?: string, error?: string) => (
    <div className={`space-y-2 ${extra ?? ""}`}>
      <Label>{label}</Label>
      {field}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );

  function renderCabecera(id: string): ReactNode {
    switch (id) {
      case "terceroId":
        return campo(
          "Proveedor",
          <div className="flex items-center gap-2">
            {watch("terceroId") && (
              <FlechaDetalle
                href={`/panel/${empresaId}/maestros/terceros/${watch("terceroId") as string}`}
                title="Ver ficha y cuenta corriente"
              />
            )}
            <div className="min-w-0 flex-1">
          <SelectorBuscable
            value={(watch("terceroId") as string | undefined) ?? undefined}
            onValueChange={(pid) => {
              setValue("terceroId", pid as never, { shouldValidate: true });
              const prov = proveedores.find((p) => p.id === pid);
              setValue("condicionPagoDias", prov?.condicionPagoDias ?? 0);
              recomputarVencimiento(prov?.condicionPagoDias ?? 0);
              cambiarMoneda(prov?.monedaId ?? monedaFuncionalId);
              if (getValues("anticipos")?.length) setValue("anticipos", []);
              const extranjero = prov?.esExtranjero
                ? tiposDocumento.find((t) => (t as { codigoSii?: string }).codigoSii === CODIGO_EXTRANJERO[docTipo])
                : undefined;
              if (extranjero) setValue("tipoDocumentoId", extranjero.id as never);
            }}
            opciones={proveedores}
            placeholder="Selecciona un proveedor"
            disabled={cabeceraOrigenFija}
            invalido={!!errors.terceroId}
          />
            </div>
          </div>,
        );
      case "modalidad":
        return campo(
          "Tipo (Artículo / Servicio)",
          <Select
            value={(watch("modalidad") as string | undefined) ?? "Artículo"}
            onValueChange={(v) => {
              setValue("modalidad", v as "Artículo" | "Servicio");
              if (v === "Servicio") {
                (watch("lineas") ?? []).forEach((_, i) => setValue(`lineas.${i}.productoId`, undefined));
              }
            }}
            disabled={cabeceraOrigenFija || docTipo === "entrada_mercaderia"}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="Artículo">Artículo</SelectItem>
              <SelectItem value="Servicio">Servicio</SelectItem>
            </SelectContent>
          </Select>,
        );
      case "tipoDocumentoId":
        if (esPedido) return null;
        return campo("Tipo de documento", selOpt("tipoDocumentoId", tiposDocumento, "Selecciona el tipo"));
      case "fechaEmision":
        return campo(
          esPedido ? "Fecha de la orden" : "Fecha del documento",
          <Input
            type="date"
            {...register("fechaEmision", { onChange: () => recomputarVencimiento() })}
            disabled={readOnly}
          />,
          undefined,
          errors.fechaEmision?.message,
        );
      case "fechaVencimiento":
        return campo(
          esPedido ? "Entrega esperada" : "Fecha de vencimiento",
          <Input type="date" {...register("fechaVencimiento")} disabled={readOnly && !fechasEditables} />,
          undefined,
          errors.fechaVencimiento?.message,
        );
      case "fechaContabilizacion":
        if (esPedido) return null;
        return campo(
          "Fecha de contabilización",
          <Input type="date" {...register("fechaContabilizacion")} disabled={readOnly && !fechasEditables} />,
          undefined,
          errors.fechaContabilizacion?.message,
        );
      case "monedaId":
        return campo(
          "Moneda",
          <Select
            value={watch("monedaId")}
            onValueChange={cambiarMoneda}
            disabled={cabeceraOrigenFija}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {monedas.map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  {m.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>,
        );
      case "folio":
        if (esPedido) return null;
        return campo(ES_TRIBUTARIO.has(docTipo) ? "Folio SII *" : "Folio", <Input {...register("folio")} disabled={readOnly} aria-invalid={!!errors.folio} />, undefined, errors.folio?.message);
      case "documentoBaseId":
        if (docTipo !== "nota_credito" && docTipo !== "nota_debito") return null;
        return campo(
          "Factura que corrige *",
          selOpt("documentoBaseId", facturasQueSePuedenCorregir, "Selecciona la factura"),
          undefined,
          errors.documentoBaseId?.message,
        );
      case "numAtCard":
        return campo(
          esPedido ? "Referencia del proveedor (cotización)" : "N° del documento del proveedor",
          <Input {...register("numAtCard")} disabled={readOnly} />,
        );
      case "tipoCambio":
        return campo(
          monedaActual === monedaFuncionalId ? "Tipo de cambio" : "Tipo de cambio a la fecha contable (pesos por 1 unidad)",
          <Input
            type="number"
            step="0.000001"
            {...register("tipoCambio", { valueAsNumber: true })}
            disabled={readOnly}
            aria-invalid={!!errors.tipoCambio}
          />,
          undefined,
          errors.tipoCambio?.message,
        );
      case "descuentoGlobalPct":
        return campo(
          "Descuento global %",
          <Input
            type="number"
            step="0.01"
            {...register("descuentoGlobalPct", {
              setValueAs: (v) => (v === "" || v == null ? 0 : Number(v)),
            })}
            disabled={readOnly}
          />,
        );
      case "condicionPagoDias":
        return campo(
          "Condición de pago (días)",
          <Input
            type="number"
            step="1"
            {...register("condicionPagoDias", {
              setValueAs: (v) => (v === "" || v == null ? null : Number(v)),
              onChange: () => recomputarVencimiento(),
            })}
            disabled={readOnly}
          />,
        );
      case "glosa":
        return campo("Glosa", <Input {...register("glosa")} disabled={readOnly} />, "@xl:col-span-3");
      default:
        return null;
    }
  }

  function elegirProducto(i: number, productoId: string | undefined) {
    setValue(`lineas.${i}.productoId`, productoId);
    const p = productoId ? productoPorId.get(productoId) : undefined;
    if (!p) return;
    if (p.cuentaImputacionId) setValue(`lineas.${i}.cuentaImputacionId`, p.cuentaImputacionId);
    setValue(`lineas.${i}.impuestoId`, p.impuestoId ?? undefined);
    if (p.centroCostoId) setValue(`lineas.${i}.centroCostoId`, p.centroCostoId);
    if (p.categoriaContableId) {
      setValue(`lineas.${i}.categoriaContableId`, p.categoriaContableId);
      const cat = categoriaPorId.get(p.categoriaContableId);
      if (cat?.ivaRecuperableDefault) {
        setValue(`lineas.${i}.ivaRecuperable`, cat.ivaRecuperableDefault as never);
      }
    }
    setValue(`lineas.${i}.precioUnitario`, p.precioUnitario);
    if (!watch(`lineas.${i}.glosa`) && p.glosaSugerida) {
      setValue(`lineas.${i}.glosa`, p.glosaSugerida);
    }
  }

  function renderCeldaLinea(id: string, i: number): ReactNode {
    switch (id) {
      case "almacenId":
        if (!productoPorId.get(watch(`lineas.${i}.productoId`) ?? "")?.esInventario) {
          return <span className="text-muted-foreground">—</span>;
        }
        return (
          <CeldaAlmacen
            almacenes={almacenes}
            value={watch(`lineas.${i}.almacenId`)}
            onValueChange={(v) => setValue(`lineas.${i}.almacenId`, v, { shouldDirty: true })}
            disabled={readOnly}
            // Sin elegir, la devolución sale del almacén al que entró con la factura.
            vacio={docTipo === "nota_credito" ? "El de la factura" : undefined}
          />
        );
      case "productoId":
        return (
          <SelectorBuscable
            value={watch(`lineas.${i}.productoId`) ?? undefined}
            onValueChange={(v) => elegirProducto(i, v)}
            opciones={productos}
            placeholder="Selecciona un producto"
            disabled={lineaReadOnly}
            className="min-w-44"
          />
        );
      case "cuentaImputacionId":
        return (
          <SelectorBuscable
            value={watch(`lineas.${i}.cuentaImputacionId`)}
            onValueChange={(v) => setValue(`lineas.${i}.cuentaImputacionId`, v ?? "", { shouldValidate: true })}
            opciones={cuentas}
            placeholder="Selecciona una cuenta"
            disabled={lineaReadOnly}
            className="min-w-48"
          />
        );
      case "cantidad":
        return (
          <Input
            type="number"
            step="0.000001"
            className="w-24 text-right"
            {...register(`lineas.${i}.cantidad`, { valueAsNumber: true })}
            disabled={lineaReadOnly}
          />
        );
      case "precioUnitario":
        return (
          <MontoInput
            className="w-32"
            valor={watch(`lineas.${i}.precioUnitario`) || 0}
            onValorChange={(v) => setValue(`lineas.${i}.precioUnitario`, v)}
            disabled={readOnly}
          />
        );
      case "descuentoLineaPct":
        return (
          <Input
            type="number"
            step="0.01"
            className="w-20 text-right"
            {...register(`lineas.${i}.descuentoLineaPct`, {
              setValueAs: (v) => (v === "" || v == null ? 0 : Number(v)),
            })}
            disabled={readOnly}
          />
        );
      case "impuestoId":
        return (
          <Select
            value={watch(`lineas.${i}.impuestoId`) ?? NINGUNA}
            onValueChange={(v) => setValue(`lineas.${i}.impuestoId`, v === NINGUNA ? undefined : v)}
            disabled={readOnly || watch(`lineas.${i}.esExento`)}
          >
            <SelectTrigger className="w-full min-w-36">
              <SelectValue placeholder="—" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NINGUNA}>—</SelectItem>
              {impuestos.map((im) => (
                <SelectItem key={im.id} value={im.id}>
                  {im.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        );
      case "esExento":
        return (
          <input
            type="checkbox"
            className="size-4"
            {...register(`lineas.${i}.esExento`)}
            disabled={readOnly}
          />
        );
      case "ivaRecuperable":
        return (
          <Select
            value={watch(`lineas.${i}.ivaRecuperable`) ?? NINGUNA}
            onValueChange={(v) =>
              setValue(`lineas.${i}.ivaRecuperable`, (v === NINGUNA ? undefined : v) as never)
            }
            disabled={readOnly}
          >
            <SelectTrigger className="w-full min-w-36">
              <SelectValue placeholder="Total" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NINGUNA}>Total</SelectItem>
              {IVA_RECUPERABLE.map((r) => (
                <SelectItem key={r} value={r}>
                  {r}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        );
      case "glosa":
        return <Input {...register(`lineas.${i}.glosa`)} disabled={readOnly} />;
      case "categoriaContableId":
        return (
          <Select
            value={watch(`lineas.${i}.categoriaContableId`) ?? NINGUNA}
            onValueChange={(v) =>
              setValue(`lineas.${i}.categoriaContableId`, v === NINGUNA ? undefined : v)
            }
            disabled={lineaReadOnly}
          >
            <SelectTrigger className="w-full min-w-40">
              <SelectValue placeholder="—" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NINGUNA}>—</SelectItem>
              {categorias.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        );
      case "centroCostoId":
        return (
          <Select
            value={watch(`lineas.${i}.centroCostoId`) ?? NINGUNA}
            onValueChange={(v) =>
              setValue(`lineas.${i}.centroCostoId`, v === NINGUNA ? undefined : v)
            }
            disabled={lineaReadOnly}
          >
            <SelectTrigger className="w-full min-w-40">
              <SelectValue placeholder="—" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NINGUNA}>—</SelectItem>
              {centrosCosto.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        );
      case "cantidadPendiente":
        return (
          <span className="text-xs tabular-nums text-muted-foreground">
            {lineasPendientes?.[i] != null ? fmt(lineasPendientes[i]!) : "—"}
          </span>
        );
      case "nombreCuenta":
        return (
          <span className="text-xs text-muted-foreground">
            {cuentaLabel.get(watch(`lineas.${i}.cuentaImputacionId`)) ?? "—"}
          </span>
        );
      case "totalConIva": {
        const l = lineas?.[i];
        return <span className="tabular-nums">{fmt(netoDe(l) + ivaDe(l))}</span>;
      }
      default:
        return null;
    }
  }

  const resumen = resumenErrores(errors, CAMPOS_CABECERA, CAMPOS_LINEA);
  const principales = camposCabecera.filter((c) => !CAMPOS_SECUNDARIOS.has(c.id));
  const secundarios = camposCabecera.filter((c) => CAMPOS_SECUNDARIOS.has(c.id));
  const masAbierto =
    readOnly ||
    !!(valoresIniciales.glosa || valoresIniciales.numAtCard || Number(valoresIniciales.descuentoGlobalPct) > 0 || Number(valoresIniciales.tipoCambio) !== 1) ||
    monedaActual !== monedaFuncionalId ||
    secundarios.some((c) => (errors as Record<string, unknown>)[c.id]);
  const paso = pasoSiguienteCompra(docTipo, estado, esNuevo);
  const permiteBorrador = !esFactura;

  return (
    <>
    <form
      onSubmit={enviar(true)}
      onKeyDown={(e) => {
        // Enter dentro de un campo no debe contabilizar el documento por accidente.
        if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") e.preventDefault();
      }}
      className="space-y-4"
    >
      {(resumen.length > 0 || errorServidor) && (
        <div role="alert" className="space-y-1 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          {errorServidor && <p className="font-medium">No se pudo guardar: {errorServidor}</p>}
          {resumen.length > 0 && (
            <>
              <p className="font-medium">Revisa estos datos antes de guardar:</p>
              <ul className="list-disc space-y-0.5 pl-5">
                {resumen.map((r) => <li key={r}>{r}</li>)}
              </ul>
            </>
          )}
          <AyudaError empresaId={empresaId} mensajes={[errorServidor]} />
        </div>
      )}
      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle>
            {numeroInterno ?? "Nuevo"} · {COMPRA_TIPO_META[docTipo].singular}
          </CardTitle>
          <Badge
            variant={
              estado === "contabilizado" || estado === "cerrado"
                ? "secondary"
                : estado === "anulado"
                  ? "destructive"
                  : "default"
            }
          >
            {esNuevo ? "Nuevo" : etiquetaEstado(estado)}
          </Badge>
        </CardHeader>
        {paso && <p className="px-6 text-sm text-muted-foreground">{paso}</p>}
        <CardContent className="doc-hdr grid gap-4 @xl:grid-cols-3">
          {principales.map((c) => {
            const node = renderCabecera(c.id);
            return node == null ? null : (
              <div key={c.id} className="contents">
                {node}
              </div>
            );
          })}
          {secundarios.length > 0 && (
            <details className="col-span-full" open={masAbierto}>
              <summary className="cursor-pointer text-sm text-muted-foreground hover:text-foreground">
                Más opciones (moneda, descuento, condición de pago, glosa)
              </summary>
              <div className="doc-hdr mt-3 grid gap-4 @xl:grid-cols-3">
                {secundarios.map((c) => {
                  const node = renderCabecera(c.id);
                  return node == null ? null : (
                    <div key={c.id} className="contents">
                      {node}
                    </div>
                  );
                })}
              </div>
            </details>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <div className="space-y-1">
            <CardTitle>Líneas</CardTitle>
            {docTipo === "nota_credito" && !esServicio && !readOnly && (
              <p className="text-sm text-muted-foreground">
                Una línea con un producto de inventario devuelve la mercadería: sale del stock al contabilizar. Para una
                rebaja de precio usa el tipo Servicio, con una cuenta que no sea de Existencias.
              </p>
            )}
          </div>
          {!readOnly && !lineasFijas && (
            <Button
              type="button"
              size="sm"
              onClick={() =>
                append({
                  glosa: "",
                  productoId: undefined,
                  cuentaImputacionId: cuentas[0]?.id ?? "",
                  categoriaContableId: undefined,
                  centroCostoId: undefined,
                  impuestoId: impuestos[0]?.id ?? undefined,
                  cantidad: 1,
                  precioUnitario: 0,
                  descuentoLineaPct: 0,
                  esExento: false,
                  ivaRecuperable: undefined,
                })
              }
            >
              Agregar línea
            </Button>
          )}
        </CardHeader>
        <div className="erp-grid overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                {columnasLinea.map((c) => (
                  <TableHead key={c.id}>{c.label}</TableHead>
                ))}
                <TableHead className="text-right">Neto</TableHead>
                {!readOnly && !lineasFijas && <TableHead />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {fields.map((f, i) => (
                <TableRow key={f.id}>
                  {columnasLinea.map((c) => (
                    <TableCell key={c.id}>{renderCeldaLinea(c.id, i)}</TableCell>
                  ))}
                  <TableCell className="text-right tabular-nums">
                    {fmt(netoDe(lineas?.[i]))}
                  </TableCell>
                  {!readOnly && !lineasFijas && (
                    <TableCell>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-destructive"
                        onClick={() => remove(i)}
                      >
                        Quitar
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        {errors.lineas && (
          <p className="px-6 pb-2 text-sm text-destructive">
            {errors.lineas.message ?? "Revisa las líneas"}
          </p>
        )}
        <CardContent className="ml-auto grid w-full max-w-xs gap-1 rounded-md border p-3 text-sm">
          <div className="flex justify-between">
            <span className="text-muted-foreground">Neto</span>
            <span className="tabular-nums">{fmt(totales.neto)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Exento</span>
            <span className="tabular-nums">{fmt(totales.exento)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">IVA</span>
            <span className="tabular-nums">{fmt(totales.iva)}</span>
          </div>
          <div className="flex justify-between border-t pt-1 font-medium">
            <span>Total</span>
            <span className="tabular-nums">{fmt(totales.total)}</span>
          </div>
        </CardContent>
      </Card>

      {esFactura && !readOnly && (
        <AplicarAnticipos
          empresaId={empresaId}
          terceroId={(terceroActual as string | undefined) ?? ""}
          monedaId={monedaActual ?? ""}
          docId={docId}
          total={totales.total}
          valor={watch("anticipos") ?? []}
          onChange={(v) => setValue("anticipos", v, { shouldDirty: true })}
        />
      )}

      <div className="flex flex-wrap items-center gap-2">
        {!readOnly && (
          <>
            <Button type="submit" disabled={isPending}>
              {isPending
                ? "Guardando..."
                : esPedido ? "Guardar y abrir" : "Guardar y contabilizar"}
            </Button>
            {permiteBorrador && (
              <Button type="button" variant="secondary" disabled={isPending} onClick={enviar(false)}>
                Guardar borrador
              </Button>
            )}
          </>
        )}
        {fechasEditables && (
          <Button type="button" disabled={isPending} onClick={guardarFechas}>
            {isPending ? "Guardando..." : "Guardar fechas"}
          </Button>
        )}
        {!esNuevo && estado === "borrador" && puedeEditar && (
          <Button type="button" variant="outline" disabled={isPending} onClick={descartar}>Descartar borrador</Button>
        )}
        {!esNuevo && estado !== "borrador" && estado !== "anulado" && puedeAnular && (
          <Button type="button" variant="destructive" disabled={isPending} onClick={() => setAnulacionAbierta(true)}>Anular</Button>
        )}
        {estado === "contabilizado" && asientoCorrelativo != null && (
          <span className="text-sm text-muted-foreground">
            Asiento generado: <span className="font-mono">N° {asientoCorrelativo}</span>
          </span>
        )}
        <VolverBoton
          className="ml-auto"
          fallbackHref={`/panel/${empresaId}/compras/${COMPRA_TIPO_META[docTipo].slug}`}
        />
      </div>
    </form>
    <Dialog open={anulacionAbierta} onOpenChange={setAnulacionAbierta}>
      <DialogContent>
        <DialogHeader><DialogTitle>Anular y reversar documento</DialogTitle><DialogDescription>Se creará un asiento de reversa y, si corresponde, movimientos de stock en la misma fecha. La acción queda registrada en auditoría.</DialogDescription></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2"><Label htmlFor="compra-fecha-reversa">Fecha de reversa</Label><Input id="compra-fecha-reversa" type="date" min={valoresIniciales.fechaContabilizacion ?? undefined} value={fechaReversa} onChange={(e) => setFechaReversa(e.target.value)} /></div>
          <div className="space-y-2"><Label htmlFor="compra-motivo-anulacion">Motivo</Label><Textarea id="compra-motivo-anulacion" value={motivoAnulacion} onChange={(e) => setMotivoAnulacion(e.target.value)} placeholder="Explica por qué se anula el documento" /></div>
        </div>
        <DialogFooter><Button type="button" variant="outline" onClick={() => setAnulacionAbierta(false)}>Cancelar</Button><Button type="button" variant="destructive" disabled={isPending || !motivoAnulacion.trim() || !fechaReversa} onClick={anular}>{isPending ? "Anulando…" : "Anular y reversar"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
    </>
  );
}
