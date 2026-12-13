"use client";

import { AyudaError } from "@/components/panel/ayuda-error";
import { useMemo, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import { useFieldArray, useForm } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";
import {
  guardarDocumentoVentaSchema,
  type ConfigFormularioDoc,
  type DocumentoVentaClase,
} from "@erp/shared";
import {
  anularDocumentoVentaAction,
  crearYGuardarDocumentoVentaAction,
  descartarFacturaPendienteAction,
  actualizarFechasDocumentoVentaAction,
  guardarDocumentoVentaAction,
} from "@/lib/actions/ventas";
import { etiquetaEstado, pasoSiguienteVenta, resumenErrores } from "@/lib/documentos-ux";
import { useCambiosSinGuardar } from "@/components/panel/cambios-sin-guardar";
import { aplicarConfig, CAMPOS_CABECERA, CAMPOS_LINEA } from "@/lib/documento-venta-campos";
import { CeldaAlmacen, type AlmacenOpcion } from "@/components/panel/celda-almacen";
import { VENTA_CLASE_META } from "@/lib/ventas";
import { FlechaDetalle } from "@/components/panel/flecha-detalle";
import { MontoInput } from "@/components/panel/monto-input";
import { SelectorBuscable } from "@/components/panel/selector-buscable";
import { VolverBoton } from "@/components/panel/volver-boton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
export type ClienteOpcion = Opcion & { condicionPagoDias?: number };
export type ProductoOpcion = Opcion & {
  esInventario: boolean;
  cuentaIngresoId: string | null;
  impuestoId: string | null;
  centroCostoId: string | null;
  categoriaContableId: string | null;
  precioUnitario: number;
  glosaSugerida: string | null;
};
type FormValues = z.input<typeof guardarDocumentoVentaSchema>;
/** Campos de cabecera que casi nunca se tocan: van plegados bajo "Más opciones". */
const CAMPOS_SECUNDARIOS = new Set([
  "monedaId", "tipoCambio", "descuentoGlobalPct", "condicionPagoDias", "numAtCard", "nombreCliente",
  "vendedorId", "contactoId", "direccionFacturacion", "direccionDespacho", "glosa",
]);
const NINGUNA = "__none__";

const fmt = (n: number) => n.toLocaleString("es-CL", { maximumFractionDigits: 4 });

/** Suma `dias` a una fecha `YYYY-MM-DD` en UTC y devuelve el mismo formato. */
function sumarDiasISO(iso: string, dias: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

export function DocumentoVentaForm({
  empresaId,
  docId,
  estado,
  numeroInterno,
  clase,
  asientoCorrelativo,
  puedeEditar,
  puedeAnular,
  hoy,
  config,
  valoresIniciales,
  clientes,
  tiposDocumento,
  cuentas,
  categorias,
  centrosCosto,
  impuestos,
  monedas,
  docsReferencia,
  contactos,
  vendedores,
  productos,
  almacenes,
  saldosReferencia,
}: {
  empresaId: string;
  /** null = documento nuevo: se crea recién al guardar. */
  docId: string | null;
  estado: string;
  numeroInterno: string | null;
  clase: DocumentoVentaClase;
  asientoCorrelativo: number | null;
  puedeEditar: boolean;
  puedeAnular: boolean;
  hoy: string;
  config: ConfigFormularioDoc;
  valoresIniciales: FormValues;
  clientes: ClienteOpcion[];
  tiposDocumento: Opcion[];
  cuentas: Opcion[];
  categorias: Opcion[];
  centrosCosto: Opcion[];
  impuestos: (Opcion & { tasa: number })[];
  monedas: Opcion[];
  docsReferencia: Opcion[];
  contactos: Opcion[];
  vendedores: Opcion[];
  almacenes: AlmacenOpcion[];
  productos: ProductoOpcion[];
  saldosReferencia?: Record<string, number>;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [anulacionAbierta, setAnulacionAbierta] = useState(false);
  const [motivoAnulacion, setMotivoAnulacion] = useState("");
  const [fechaReversa, setFechaReversa] = useState(hoy);
  const [errorServidor, setErrorServidor] = useState<string | null>(null);
  const esNuevo = docId === null;
  const readOnly = estado !== "borrador" || !puedeEditar;
  // Las facturas no pasan por borrador: se contabilizan al guardarse, y ya contabilizadas solo
  // se editan el vencimiento y la fecha de contabilización.
  const esFactura = clase === "Factura";
  const fechasEditables = puedeEditar && esFactura && estado === "contabilizado";
  const tasaImpuesto = useMemo(() => new Map(impuestos.map((i) => [i.id, i.tasa])), [impuestos]);
  const cuentaLabel = useMemo(() => new Map(cuentas.map((c) => [c.id, c.label])), [cuentas]);
  const productoPorId = useMemo(() => new Map(productos.map((p) => [p.id, p])), [productos]);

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
    resolver: zodResolver(guardarDocumentoVentaSchema),
    defaultValues: valoresIniciales,
  });
  useCambiosSinGuardar(isDirty);
  const { fields, append, remove } = useFieldArray({ control, name: "lineas" });
  const lineas = watch("lineas");
  const esServicio = (watch("modalidad") ?? "Artículo") === "Servicio";
  // Como un documento de tipo Servicio de SAP B1: sin artículo del maestro; la descripción
  // va primero y es obligatoria, junto a la cuenta, el impuesto y el importe.
  const conAlmacen = clase !== "Nota de Débito" && almacenes.length > 1;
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

  const gFactor = 1 - (Number(descGlobal) || 0) / 100;
  const netoDe = (l: FormValues["lineas"][number] | undefined) =>
    (Number(l?.cantidad) || 0) *
    (Number(l?.precioUnitario) || 0) *
    (1 - (Number(l?.descuentoLineaPct) || 0) / 100) *
    gFactor;
  const ivaDe = (l: FormValues["lineas"][number] | undefined) =>
    l && !l.esExento && l.impuestoId ? (netoDe(l) * (tasaImpuesto.get(l.impuestoId) ?? 0)) / 100 : 0;

  // Sin useMemo: watch("lineas") entrega el mismo arreglo al editar una línea y los totales quedaban fijos.
  const totales = (() => {
    let neto = 0;
    let exento = 0;
    let iva = 0;
    for (const l of lineas ?? []) {
      const n = netoDe(l);
      if (l.esExento) exento += n;
      else {
        neto += n;
        iva += ivaDe(l);
      }
    }
    const R = Math.round;
    return { neto, exento, iva: R(iva), total: R(neto) + R(exento) + R(iva) };
  })();

  const refId = watch("documentoReferenciaId") as string | undefined;
  const saldoRef =
    clase === "Nota de Crédito" && refId ? (saldosReferencia?.[refId] ?? null) : null;
  const excedeSaldo = saldoRef != null && totales.total > saldoRef + 0.00005;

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
          const r = docId
            ? await guardarDocumentoVentaAction(empresaId, docId, data, { finalizar })
            : await crearYGuardarDocumentoVentaAction(empresaId, clase, data, { finalizar });
          if (r.ok) {
            toast.success(
              r.contabilizado
                ? esFactura ? "Factura guardada y contabilizada" : "Documento contabilizado"
                : "Borrador guardado",
            );
            reset(getValues()); // lo guardado pasa a ser la base: ya no hay cambios pendientes
            if (docId) router.refresh();
            else router.replace(`/panel/${empresaId}/ventas/documentos/${r.docId}`);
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
      const r = await actualizarFechasDocumentoVentaAction(empresaId, docId, {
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
    if (!motivoAnulacion.trim()) {
      toast.error("Indica el motivo de la anulación.");
      return;
    }
    startTransition(async () => {
      const r = await anularDocumentoVentaAction(empresaId, docId, {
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
      const r = await descartarFacturaPendienteAction(empresaId, docId);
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
      permitirVacio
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
          "Cliente",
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
            onValueChange={(cid) => {
              setValue("terceroId", cid as never, { shouldValidate: true });
              const cli = clientes.find((c) => c.id === cid);
              setValue("nombreCliente", cli?.label ?? "");
              setValue("condicionPagoDias", cli?.condicionPagoDias ?? 0);
              recomputarVencimiento(cli?.condicionPagoDias ?? 0);
            }}
            opciones={clientes}
            placeholder="Selecciona un cliente"
            disabled={readOnly}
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
            disabled={readOnly}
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
        return campo("Tipo de documento", selOpt("tipoDocumentoId", tiposDocumento, "Tipo"));
      case "fechaEmision":
        return campo(
          "Fecha del documento",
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
          "Fecha de vencimiento",
          <Input type="date" {...register("fechaVencimiento")} disabled={readOnly && !fechasEditables} />,
          undefined,
          errors.fechaVencimiento?.message,
        );
      case "fechaContabilizacion":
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
            onValueChange={(v) => setValue("monedaId", v)}
            disabled={readOnly}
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
        return campo("Folio SII *", <Input {...register("folio")} disabled={readOnly} aria-invalid={!!errors.folio} />, undefined, errors.folio?.message);
      case "numAtCard":
        return campo("N° ref. del cliente", <Input {...register("numAtCard")} disabled={readOnly} />);
      case "tipoCambio":
        return campo(
          "Tipo de cambio",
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
      case "documentoReferenciaId":
        if (clase === "Factura") return null;
        return (
          <div className="space-y-2" key="documentoReferenciaId">
            <Label>Documento que corrige</Label>
            {selOpt("documentoReferenciaId", docsReferencia, "Sin referencia")}
            {saldoRef != null && (
              <p
                className={
                  excedeSaldo ? "text-sm text-destructive" : "text-sm text-muted-foreground"
                }
              >
                Saldo disponible de la factura: {fmt(saldoRef)}
                {excedeSaldo && " — el total la excede"}
              </p>
            )}
          </div>
        );
      case "nombreCliente":
        return campo(
          "Nombre del cliente",
          <Input {...register("nombreCliente")} disabled={readOnly} />,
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
      case "vendedorId":
        return campo("Vendedor", selOpt("vendedorId", vendedores, "Sin vendedor"));
      case "contactoId":
        if (esNuevo) return null;
        return campo("Persona de contacto", selOpt("contactoId", contactos, "Sin contacto"));
      case "direccionFacturacion":
        return campo(
          "Dirección de facturación",
          <Input {...register("direccionFacturacion")} disabled={readOnly} />,
        );
      case "direccionDespacho":
        return campo(
          "Dirección de despacho",
          <Input {...register("direccionDespacho")} disabled={readOnly} />,
        );
      case "glosa":
        return campo(
          "Glosa",
          <Input {...register("glosa")} disabled={readOnly} />,
          "@xl:col-span-3",
        );
      default:
        return null;
    }
  }

  function elegirProducto(i: number, productoId: string | undefined) {
    setValue(`lineas.${i}.productoId`, productoId);
    const p = productoId ? productoPorId.get(productoId) : undefined;
    if (!p) return;
    if (p.cuentaIngresoId) setValue(`lineas.${i}.cuentaIngresoId`, p.cuentaIngresoId);
    setValue(`lineas.${i}.impuestoId`, p.impuestoId ?? undefined);
    if (p.centroCostoId) setValue(`lineas.${i}.centroCostoId`, p.centroCostoId);
    if (p.categoriaContableId) setValue(`lineas.${i}.categoriaContableId`, p.categoriaContableId);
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
          />
        );
      case "productoId":
        return (
          <SelectorBuscable
            value={watch(`lineas.${i}.productoId`) ?? undefined}
            onValueChange={(v) => elegirProducto(i, v)}
            opciones={productos}
            placeholder="Selecciona un producto"
            permitirVacio
            disabled={readOnly}
            className="min-w-44"
          />
        );
      case "cuentaIngresoId":
        return (
          <SelectorBuscable
            value={watch(`lineas.${i}.cuentaIngresoId`)}
            onValueChange={(v) => setValue(`lineas.${i}.cuentaIngresoId`, v ?? "", { shouldValidate: true })}
            opciones={cuentas}
            placeholder="Selecciona una cuenta"
            disabled={readOnly}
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
            disabled={readOnly}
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
            onValueChange={(v) =>
              setValue(`lineas.${i}.impuestoId`, v === NINGUNA ? undefined : v)
            }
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
      case "glosa":
        return <Input {...register(`lineas.${i}.glosa`)} disabled={readOnly} />;
      case "categoriaContableId":
        return (
          <Select
            value={watch(`lineas.${i}.categoriaContableId`) ?? NINGUNA}
            onValueChange={(v) =>
              setValue(`lineas.${i}.categoriaContableId`, v === NINGUNA ? undefined : v)
            }
            disabled={readOnly}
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
            disabled={readOnly}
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
      case "fechaDiferimiento":
        return (
          <Input
            type="date"
            className="w-40"
            {...register(`lineas.${i}.fechaDiferimiento`)}
            disabled={readOnly}
          />
        );
      case "nombreCuenta":
        return (
          <span className="text-xs text-muted-foreground">
            {cuentaLabel.get(watch(`lineas.${i}.cuentaIngresoId`)) ?? "—"}
          </span>
        );
      case "totalConIva": {
        const l = lineas?.[i];
        return (
          <span className="tabular-nums">{fmt(netoDe(l) + ivaDe(l))}</span>
        );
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
    !!(valoresIniciales.glosa || valoresIniciales.numAtCard || valoresIniciales.direccionFacturacion || valoresIniciales.direccionDespacho || valoresIniciales.vendedorId || Number(valoresIniciales.descuentoGlobalPct) > 0 || Number(valoresIniciales.tipoCambio) !== 1) ||
    secundarios.some((c) => (errors as Record<string, unknown>)[c.id]);
  const paso = pasoSiguienteVenta(estado, esNuevo);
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
            {numeroInterno ?? "Nuevo"} · {clase}
          </CardTitle>
          <Badge
            variant={
              estado === "contabilizado"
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
                Más opciones (moneda, descuento, vendedor, direcciones, glosa)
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
          <CardTitle>Líneas</CardTitle>
          {!readOnly && (
            <Button
              type="button"
              size="sm"
              onClick={() =>
                append({
                  glosa: "",
                  productoId: undefined,
                  cuentaIngresoId: cuentas[0]?.id ?? "",
                  categoriaContableId: undefined,
                  centroCostoId: undefined,
                  impuestoId: impuestos[0]?.id ?? undefined,
                  cantidad: 1,
                  precioUnitario: 0,
                  descuentoLineaPct: 0,
                  esExento: false,
                  fechaDiferimiento: undefined,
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
                {!readOnly && <TableHead />}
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
                  {!readOnly && (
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

      <div className="flex flex-wrap items-center gap-2">
        {!readOnly && (
          <>
            <Button type="submit" disabled={isPending}>
              {isPending ? "Guardando..." : "Guardar y contabilizar"}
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
          <Button type="button" variant="outline" disabled={isPending} onClick={descartar}>
            Descartar borrador
          </Button>
        )}
        {!esNuevo && estado === "contabilizado" && puedeAnular && (
          <Button type="button" variant="destructive" disabled={isPending} onClick={() => setAnulacionAbierta(true)}>
            Anular
          </Button>
        )}
        {estado === "contabilizado" && asientoCorrelativo != null && (
          <span className="text-sm text-muted-foreground">
            Asiento generado: <span className="font-mono">N° {asientoCorrelativo}</span>
          </span>
        )}
        <VolverBoton
          className="ml-auto"
          fallbackHref={`/panel/${empresaId}/ventas/${VENTA_CLASE_META[clase].slug}`}
        />
      </div>
    </form>
    <Dialog open={anulacionAbierta} onOpenChange={setAnulacionAbierta}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Anular y reversar documento</DialogTitle>
          <DialogDescription>
            Se creará un asiento de reversa y, si corresponde, movimientos de stock en la misma fecha. Esta acción queda registrada en auditoría.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="fecha-reversa">Fecha de reversa</Label>
            <Input id="fecha-reversa" type="date" min={valoresIniciales.fechaContabilizacion ?? undefined} value={fechaReversa} onChange={(e) => setFechaReversa(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="motivo-anulacion">Motivo</Label>
            <Textarea id="motivo-anulacion" value={motivoAnulacion} onChange={(e) => setMotivoAnulacion(e.target.value)} placeholder="Explica por qué se anula el documento" />
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setAnulacionAbierta(false)}>Cancelar</Button>
          <Button type="button" variant="destructive" disabled={isPending || !motivoAnulacion.trim() || !fechaReversa} onClick={anular}>
            {isPending ? "Anulando…" : "Anular y reversar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    </>
  );
}
