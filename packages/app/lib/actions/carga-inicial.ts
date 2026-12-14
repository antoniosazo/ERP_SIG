"use server";

import {
  cargarBalance,
  cargarInventario,
  cargarMaestro,
  cargarSaldos,
  listarAlmacenes,
  listarProductosParaAjuste,
  listarCentrosCosto,
  listarGruposTercero,
  listarMonedasDeEmpresa,
  listarTerceros,
  listarPlanCuentasDeEmpresa,
  listarProductosGrupos,
  type ResultadoBalance,
  type ResultadoCarga,
} from "@erp/db";
import { MAX_BYTES_CARGA, aperturaSchema, type AperturaCarga, type SaldoCarga, type TipoCarga } from "@erp/shared";
import { revalidatePath } from "next/cache";
import type { Session } from "next-auth";
import { auditCtx, requirePermiso } from "@/lib/auth-helpers";
import { leerArchivoCarga, plantillaCarga, type ListaAyuda } from "@/lib/carga-inicial";

export type PeticionCarga = { accion: "plantilla" } | { accion: "revisar" | "grabar"; archivoBase64: string; apertura?: AperturaCarga };
export type ResultadoDeCarga = ResultadoCarga & { ignoradas: string[] } & Partial<Pick<ResultadoBalance, "totales" | "cuadre" | "puente" | "avisos">>;
export type RespuestaCarga =
  | { ok: true; plantillaBase64: string }
  | { ok: true; resultado: ResultadoDeCarga }
  | { ok: false; error: string };

const esSaldo = (tipo: TipoCarga): tipo is SaldoCarga => tipo === "porCobrar" || tipo === "porPagar";
const usaApertura = (tipo: TipoCarga): tipo is SaldoCarga | "inventario" | "balance" => esSaldo(tipo) || tipo === "inventario" || tipo === "balance";

/** Lo que ya existe, en columnas separadas para poder copiar cada valor tal cual. */
async function listas(empresaId: string, maestro: TipoCarga): Promise<ListaAyuda[]> {
  if (esSaldo(maestro)) {
    const socios = await listarTerceros(empresaId);
    return [
      { titulo: "RUT", valores: socios.map((t) => t.rut) },
      { titulo: "Socio", valores: socios.map((t) => t.razonSocial) },
      { titulo: "Monedas", valores: (await listarMonedasDeEmpresa(empresaId)).map((m) => m.codigo) },
    ];
  }
  if (maestro === "inventario") {
    const articulos = await listarProductosParaAjuste(empresaId);
    const bodegas = await listarAlmacenes(empresaId);
    return [
      { titulo: "Código del producto", valores: articulos.map((p) => p.codigo) },
      { titulo: "Nombre", valores: articulos.map((p) => p.nombre) },
      { titulo: "Almacén", valores: bodegas.map((a) => a.codigo) },
      { titulo: "Nombre del almacén", valores: bodegas.map((a) => a.nombre) },
    ];
  }
  if (maestro === "balance") {
    const cuentas = (await listarPlanCuentasDeEmpresa(empresaId)).filter((c) => c.activa && c.nivelImputable);
    const centros = await listarCentrosCosto(empresaId);
    return [
      { titulo: "Código de cuenta", valores: cuentas.map((c) => c.codigoCuenta) },
      { titulo: "Nombre", valores: cuentas.map((c) => c.nombreCuenta) },
      { titulo: "Centro de costo", valores: centros.map((c) => c.codigo) },
    ];
  }
  if (maestro === "productos") return [{ titulo: "Grupos de productos", valores: (await listarProductosGrupos(empresaId)).map((g) => g.nombre) }];
  const plan = await listarPlanCuentasDeEmpresa(empresaId);
  if (maestro === "cuentas") {
    return [
      { titulo: "Código de cuenta", valores: plan.map((c) => c.codigoCuenta) },
      { titulo: "Nombre", valores: plan.map((c) => c.nombreCuenta) },
    ];
  }
  const grupos = await listarGruposTercero(empresaId);
  // Las mismas que ofrece la ficha de un cliente o proveedor.
  const deSocios = plan.filter(
    (c) => c.activa && c.nivelImputable && ((c.clase === "Activo" && c.tipoCuenta === "Cliente") || (c.clase === "Pasivo" && c.tipoCuenta === "Proveedor")),
  );
  return [
    { titulo: "Código de grupo", valores: grupos.map((g) => g.codigo) },
    { titulo: "Grupo", valores: grupos.map((g) => g.nombre) },
    { titulo: "Cuenta contable", valores: deSocios.map((c) => c.codigoCuenta) },
    { titulo: "Nombre de la cuenta", valores: deSocios.map((c) => c.nombreCuenta) },
  ];
}

function mensajeError(error: unknown): string {
  if (!(error instanceof Error)) return "Error desconocido";
  if ((error.cause as { code?: string } | undefined)?.code === "23505") {
    return "Alguien creó un registro igual mientras cargabas. Vuelve a revisar el archivo.";
  }
  return error.message.startsWith("Failed query") ? "No se pudo completar la carga. No se grabó nada." : error.message;
}

async function atender(maestro: TipoCarga, empresaId: string, peticion: PeticionCarga, session: Session): Promise<RespuestaCarga> {
  try {
    if (peticion.accion === "plantilla") {
      return { ok: true, plantillaBase64: Buffer.from(plantillaCarga(maestro, await listas(empresaId, maestro))).toString("base64") };
    }
    const bytes = new Uint8Array(Buffer.from(peticion.archivoBase64, "base64"));
    if (bytes.length > MAX_BYTES_CARGA) return { ok: false, error: "El archivo es demasiado grande: divídelo en varios." };
    const archivo = leerArchivoCarga(maestro, bytes);
    // Con una sola celda ilegible no se graba nada, igual que con cualquier otro error.
    const grabar = peticion.accion === "grabar" && archivo.errores.length === 0;
    let r: Omit<ResultadoDeCarga, "ignoradas"> = { total: 0, nuevas: 0, omitidas: [], errores: [], grabado: false };
    if (archivo.filas.length && usaApertura(maestro)) {
      const apertura = aperturaSchema.safeParse(peticion.apertura);
      if (!apertura.success) return { ok: false, error: apertura.error.issues[0]?.message ?? "Datos de apertura inválidos" };
      const puedeCambiarPuente = await requirePermiso(empresaId, "contabilidad.determinacion.editar").then(() => true, () => false);
      const ctx = auditCtx(session);
      r =
        maestro === "balance"
          ? await cargarBalance(empresaId, archivo.filas, apertura.data, grabar, ctx, puedeCambiarPuente)
          : maestro === "inventario"
          ? await cargarInventario(empresaId, archivo.filas, apertura.data, grabar, ctx, puedeCambiarPuente)
          : await cargarSaldos(empresaId, maestro, archivo.filas, apertura.data, grabar, ctx, puedeCambiarPuente);
    } else if (archivo.filas.length && !usaApertura(maestro)) {
      r = await cargarMaestro(empresaId, maestro, archivo.filas, grabar, auditCtx(session));
    }
    if (r.grabado) revalidatePath(`/panel/${empresaId}`, "layout");
    const errores = [...archivo.errores, ...r.errores].sort((a, b) => a.fila - b.fila);
    return { ok: true, resultado: { ...r, total: r.total + archivo.errores.length, errores, ignoradas: archivo.ignoradas } };
  } catch (error) {
    return { ok: false, error: mensajeError(error) };
  }
}

export async function cargaCuentasAction(empresaId: string, peticion: PeticionCarga): Promise<RespuestaCarga> {
  const session = await requirePermiso(empresaId, "contabilidad.plan-cuentas.editar");
  return atender("cuentas", empresaId, peticion, session);
}

export async function cargaTercerosAction(empresaId: string, peticion: PeticionCarga): Promise<RespuestaCarga> {
  const session = await requirePermiso(empresaId, "socios.terceros.editar");
  return atender("terceros", empresaId, peticion, session);
}

export async function cargaProductosAction(empresaId: string, peticion: PeticionCarga): Promise<RespuestaCarga> {
  const session = await requirePermiso(empresaId, "inventario.productos.editar");
  return atender("productos", empresaId, peticion, session);
}

export async function cargaPorCobrarAction(empresaId: string, peticion: PeticionCarga): Promise<RespuestaCarga> {
  const session = await requirePermiso(empresaId, "ventas.documentos.crear");
  return atender("porCobrar", empresaId, peticion, session);
}

export async function cargaPorPagarAction(empresaId: string, peticion: PeticionCarga): Promise<RespuestaCarga> {
  const session = await requirePermiso(empresaId, "compras.documentos.crear");
  return atender("porPagar", empresaId, peticion, session);
}

export async function cargaInventarioAction(empresaId: string, peticion: PeticionCarga): Promise<RespuestaCarga> {
  const session = await requirePermiso(empresaId, "inventario.entradas.crear");
  return atender("inventario", empresaId, peticion, session);
}

export async function cargaBalanceAction(empresaId: string, peticion: PeticionCarga): Promise<RespuestaCarga> {
  const session = await requirePermiso(empresaId, "contabilidad.asientos.crear");
  return atender("balance", empresaId, peticion, session);
}
