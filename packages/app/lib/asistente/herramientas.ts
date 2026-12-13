import {
  listarDtesBandeja,
  listarPeriodos,
  listarPlanCuentasDeEmpresa,
  listarReglasDeterminacion,
} from "@erp/db";
import type { Permiso } from "@erp/shared";
import { FILAS_DETERMINACION } from "@/lib/determinacion-filas";
import { limpiarError, sinCifras } from "@/lib/asistente/contexto";
import { GUIAS, textoDeGuia } from "@/lib/guias/texto";

export type Herramienta = { nombre: string; descripcion: string; consultar: (empresaId: string) => Promise<string> };

async function reglas(empresaId: string) {
  const [definidas, cuentas] = await Promise.all([
    listarReglasDeterminacion(empresaId),
    listarPlanCuentasDeEmpresa(empresaId),
  ]);
  const cuenta = new Map(cuentas.map((c) => [c.id, `${c.codigoCuenta} ${c.nombreCuenta}`]));
  const actual = new Map(definidas.map((r) => [`${r.contexto}/${r.rol}`, r.cuentaId]));
  return FILAS_DETERMINACION.map(
    (f) => `${f.label}: ${cuenta.get(actual.get(`${f.contexto}/${f.rol}`) ?? "") ?? "sin definir"}`,
  ).join("\n");
}

async function periodos(empresaId: string) {
  const filas = await listarPeriodos(empresaId);
  if (filas.length === 0) return "No hay períodos: falta generar el ejercicio.";
  return filas
    .slice()
    .sort((a, b) => b.anio - a.anio || b.mes - a.mes)
    .slice(0, 24)
    .map((p) => `${p.anio}-${String(p.mes).padStart(2, "0")}: ${p.estado}`)
    .join("\n");
}

/** Solo motivos de error y cuántos documentos tiene cada uno: sin proveedores, folios ni montos. */
function erroresBandeja(origen: "compra" | "venta") {
  return async (empresaId: string) => {
    const filas = await listarDtesBandeja(empresaId, origen);
    const cuenta = new Map<string, number>();
    for (const f of filas) {
      if (!f.error) continue;
      const error = sinCifras(limpiarError(f.error));
      cuenta.set(error, (cuenta.get(error) ?? 0) + 1);
    }
    const errores = [...cuenta].map(([error, n]) => `${n} documento(s): ${error}`);
    return [`Pendientes por validar: ${filas.length}.`, ...errores].join("\n");
  };
}

/** Cada consulta exige el mismo permiso que la pantalla donde se ve ese dato. */
const TODAS: (Herramienta & { permiso: Permiso })[] = [
  {
    nombre: "ver_reglas_de_imputacion",
    descripcion: "Cuentas por defecto de la empresa (Reglas de imputación): cuál está definida y cuál falta. Úsala ante errores de cuentas.",
    permiso: "contabilidad.determinacion.ver",
    consultar: reglas,
  },
  {
    nombre: "ver_periodos_contables",
    descripcion: "Períodos contables recientes y su estado. Úsala ante errores de período o de fecha.",
    permiso: "contabilidad.periodos.ver",
    consultar: periodos,
  },
  {
    nombre: "ver_errores_bandeja_compras",
    descripcion: "Motivos de error de los documentos de compra que no se pudieron cargar desde la Bandeja SII.",
    permiso: "integraciones.sii-bandeja.ver",
    consultar: erroresBandeja("compra"),
  },
  {
    nombre: "ver_errores_bandeja_ventas",
    descripcion: "Motivos de error de los documentos de venta que no se pudieron cargar desde la Bandeja SII.",
    permiso: "integraciones.sii-bandeja.ver",
    consultar: erroresBandeja("venta"),
  },
];

/** Las guías de Capacitación son para cualquiera: no traen datos de la empresa. */
const DE_GUIAS: Herramienta[] = GUIAS.map((g) => ({
  nombre: `ver_guia_${g.id}`,
  descripcion: `Guía oficial de uso de Tesela ERP sobre ${g.titulo}. Úsala antes de explicar cómo se hace algo de ese tema en el sistema.`,
  consultar: async () => textoDeGuia(g.contenido),
}));

export const herramientasPara = (permisos: ReadonlySet<string>): Herramienta[] => [
  ...TODAS.filter((h) => permisos.has(h.permiso)),
  ...DE_GUIAS,
];
