import { z } from "zod";
import type { Rol } from "./enums";

/**
 * Catálogo de permisos por función dentro de una empresa. Cada permiso es `módulo.función.acción`
 * (p. ej. `ventas.documentos.anular`). Vive en el código porque cada permiso corresponde a un
 * control en el servidor: la base solo guarda qué permisos tiene cada perfil.
 *
 * Acciones:
 * - `ver`: entrar a las pantallas de la función (listas y fichas).
 * - `consultar`: historial, asiento generado y otros detalles que hoy solo ven Administrador y Contador.
 * - el resto son escrituras; las de más riesgo (anular, reabrir, ejecutar cierres) van separadas.
 */

export const ACCIONES_PERMISO = {
  ver: "Ver",
  consultar: "Consultar historial y detalle",
  crear: "Crear",
  editar: "Editar",
  anular: "Anular",
  gestionar: "Gestionar",
  importar: "Importar",
  configurar: "Configurar",
  procesar: "Procesar",
  ejecutar: "Ejecutar",
  reabrir: "Reabrir",
  conciliar: "Conciliar y deshacer",
} as const;
export type AccionPermiso = keyof typeof ACCIONES_PERMISO;

type FuncionCatalogo = { clave: string; nombre: string; acciones: readonly AccionPermiso[] };
type ModuloCatalogo = { clave: string; nombre: string; funciones: readonly FuncionCatalogo[] };

export const CATALOGO_PERMISOS = [
  {
    clave: "ventas",
    nombre: "Ventas",
    funciones: [{ clave: "documentos", nombre: "Documentos de venta", acciones: ["ver", "consultar", "crear", "editar", "anular"] }],
  },
  {
    clave: "compras",
    nombre: "Compras",
    funciones: [{ clave: "documentos", nombre: "Documentos de compra", acciones: ["ver", "consultar", "crear", "editar", "anular"] }],
  },
  {
    clave: "contabilidad",
    nombre: "Contabilidad",
    funciones: [
      { clave: "asientos", nombre: "Asientos", acciones: ["ver", "crear", "editar", "anular"] },
      { clave: "plan-cuentas", nombre: "Plan de cuentas", acciones: ["ver", "editar"] },
      { clave: "centros-costo", nombre: "Centros de costo", acciones: ["ver", "editar"] },
      { clave: "categorias", nombre: "Categorías contables", acciones: ["ver", "editar"] },
      { clave: "determinacion", nombre: "Determinación de cuentas", acciones: ["ver", "editar"] },
      { clave: "periodos", nombre: "Períodos contables", acciones: ["ver", "gestionar", "reabrir"] },
      { clave: "cierre", nombre: "Cierre de ejercicio", acciones: ["ver", "ejecutar"] },
      { clave: "relaciones", nombre: "Mapa de relaciones", acciones: ["consultar"] },
      { clave: "informes", nombre: "Balance y estado de resultados", acciones: ["ver"] },
    ],
  },
  {
    clave: "tesoreria",
    nombre: "Tesorería",
    funciones: [
      { clave: "pagos", nombre: "Pagos y cobros", acciones: ["ver", "consultar", "crear", "anular"] },
      { clave: "cheques", nombre: "Cheques", acciones: ["ver", "consultar", "gestionar"] },
      { clave: "configuracion", nombre: "Cuentas bancarias y medios de pago", acciones: ["ver", "editar"] },
    ],
  },
  {
    clave: "bancos",
    nombre: "Bancos",
    funciones: [
      { clave: "cartolas", nombre: "Cartolas", acciones: ["ver", "consultar", "importar"] },
      { clave: "conciliacion", nombre: "Conciliación bancaria", acciones: ["ver", "conciliar"] },
      { clave: "formatos", nombre: "Formatos de cartola", acciones: ["ver", "consultar", "editar"] },
    ],
  },
  {
    clave: "socios",
    nombre: "Socios de negocio",
    funciones: [
      { clave: "terceros", nombre: "Socios de negocio", acciones: ["ver", "editar"] },
      { clave: "grupos", nombre: "Grupos de socios", acciones: ["ver", "editar"] },
    ],
  },
  {
    clave: "inventario",
    nombre: "Inventario",
    funciones: [
      { clave: "productos", nombre: "Productos", acciones: ["ver", "editar"] },
      { clave: "grupos", nombre: "Grupos de productos", acciones: ["ver", "editar"] },
      { clave: "stock", nombre: "Existencias", acciones: ["ver"] },
      { clave: "almacenes", nombre: "Almacenes", acciones: ["ver", "editar"] },
      { clave: "traslados", nombre: "Traslados entre almacenes", acciones: ["ver", "crear", "anular"] },
      { clave: "entradas", nombre: "Entrada de mercancías (ajustes)", acciones: ["ver", "crear", "anular"] },
      { clave: "salidas", nombre: "Salida de mercancías (ajustes)", acciones: ["ver", "crear", "anular"] },
      { clave: "conceptos", nombre: "Conceptos de ajuste de inventario", acciones: ["ver", "editar"] },
      { clave: "revalorizaciones", nombre: "Revalorización de inventario", acciones: ["ver", "crear", "anular"] },
    ],
  },
  {
    clave: "activos-fijos",
    nombre: "Activo fijo",
    funciones: [
      { clave: "activos", nombre: "Activos fijos", acciones: ["ver", "consultar", "editar", "procesar", "anular"] },
      { clave: "configuracion", nombre: "Clases y parámetros", acciones: ["ver", "editar"] },
      { clave: "tributario", nombre: "Corrección monetaria y tributario", acciones: ["ver", "procesar"] },
      { clave: "cierre", nombre: "Cierre de activo fijo", acciones: ["ver", "ejecutar"] },
    ],
  },
  {
    clave: "integraciones",
    nombre: "Integraciones",
    funciones: [
      { clave: "sii", nombre: "Conexión SII", acciones: ["ver", "consultar", "configurar"] },
      { clave: "sii-bandeja", nombre: "Bandeja SII (XML)", acciones: ["ver", "consultar", "gestionar"] },
    ],
  },
  {
    clave: "config",
    nombre: "Administración de la empresa",
    funciones: [
      { clave: "empresa", nombre: "Datos y visualización de la empresa", acciones: ["ver", "editar"] },
      { clave: "monedas", nombre: "Monedas y tipos de cambio", acciones: ["ver", "editar"] },
      { clave: "impuestos", nombre: "Impuestos", acciones: ["ver", "editar"] },
      { clave: "auditoria", nombre: "Auditoría", acciones: ["ver"] },
      { clave: "usuarios", nombre: "Usuarios de la empresa (invitar y dar acceso)", acciones: ["gestionar"] },
    ],
  },
] as const satisfies readonly ModuloCatalogo[];

type Catalogo = typeof CATALOGO_PERMISOS;
type PermisosDe<M extends Catalogo[number]> = M extends { clave: infer C extends string; funciones: readonly (infer F)[] }
  ? F extends { clave: infer FC extends string; acciones: readonly (infer A extends string)[] }
    ? `${C}.${FC}.${A}`
    : never
  : never;

/** Un permiso válido del catálogo, con autocompletado. */
export type Permiso = PermisosDe<Catalogo[number]>;

export const PERMISOS: readonly Permiso[] = CATALOGO_PERMISOS.flatMap((m) =>
  m.funciones.flatMap((f) => f.acciones.map((a) => `${m.clave}.${f.clave}.${a}` as Permiso)),
);

const CONJUNTO_PERMISOS: ReadonlySet<string> = new Set(PERMISOS);
export const esPermiso = (valor: string): valor is Permiso => CONJUNTO_PERMISOS.has(valor);

/** Lo que hoy solo puede hacer el Administrador de la empresa (antes `requireRolEnEmpresa(…, ["Administrador"])`). */
export const PERMISOS_SOLO_ADMINISTRADOR: readonly Permiso[] = [
  "ventas.documentos.anular",
  "compras.documentos.anular",
  "inventario.traslados.anular",
  "inventario.entradas.anular",
  "inventario.salidas.anular",
  "inventario.revalorizaciones.anular",
  "config.empresa.editar",
  "contabilidad.cierre.ejecutar",
  "contabilidad.periodos.reabrir",
];

/**
 * Permisos que ningún perfil base trae: no existían como roles, así que darlos es una decisión
 * explícita (se marcan en un perfil propio). El Administrador de la firma igual los tiene.
 */
export const PERMISOS_SOLO_PERFIL_PROPIO: readonly Permiso[] = ["config.usuarios.gestionar"];

/**
 * Perfiles base: los tres roles de siempre convertidos en perfiles, con exactamente el acceso que
 * daban. Sus permisos salen de aquí (no de la base), así cada permiso nuevo del catálogo les llega
 * solo; para ajustarlos se copia el perfil base y se edita la copia.
 * - Administrador: todo.
 * - Contador: todo salvo lo reservado al Administrador.
 * - Asistente: solo mirar las pantallas; la auditoría tampoco la veía.
 */
const PERMISOS_DE_ROLES = PERMISOS.filter((p) => !PERMISOS_SOLO_PERFIL_PROPIO.includes(p));
export const PERMISOS_PERFIL_BASE: Record<Rol, readonly Permiso[]> = {
  Administrador: PERMISOS_DE_ROLES,
  Contador: PERMISOS_DE_ROLES.filter((p) => !PERMISOS_SOLO_ADMINISTRADOR.includes(p)),
  Asistente: PERMISOS_DE_ROLES.filter((p) => p.endsWith(".ver") && p !== "config.auditoria.ver"),
};

export const DESCRIPCION_PERFIL_BASE: Record<Rol, string> = {
  Administrador: "Acceso completo a la empresa.",
  Contador: "Todo, salvo anular documentos, traslados y ajustes de inventario, editar la empresa, cerrar el ejercicio y reabrir períodos.",
  Asistente: "Solo consulta las pantallas, sin modificar datos.",
};

/**
 * Pantallas que se abren con `ver` pero cargan sus datos con acciones `consultar`: con `ver` solo,
 * la pantalla quedaría rota, así que van juntos.
 */
const VER_CARGA_CON_CONSULTAR: readonly Permiso[] = [
  "bancos.cartolas.ver",
  "bancos.formatos.ver",
  "integraciones.sii.ver",
  "integraciones.sii-bandeja.ver",
];

/**
 * Agrega a un conjunto de permisos los que necesita para funcionar, y descarta lo que no es del
 * catálogo. Reglas:
 * - cualquier acción de una función necesita poder verla (`ver`, si la función lo tiene);
 * - `editar` necesita `crear` donde existen ambos (los formularios de documentos y asientos se
 *   abren con `crear` y desde ahí se edita);
 * - las pantallas de `VER_CARGA_CON_CONSULTAR` necesitan `consultar`.
 * La usan la matriz de perfiles (al marcar) y el servidor (al guardar), así un perfil guardado
 * siempre es coherente.
 */
export function completarPermisos(permisos: readonly string[]): Permiso[] {
  const resultado = new Set<Permiso>(permisos.filter(esPermiso));
  let cambio = true;
  while (cambio) {
    cambio = false;
    for (const p of [...resultado]) {
      const [modulo, funcion, accion] = p.split(".");
      const base = `${modulo}.${funcion}`;
      const requeridos: string[] = [];
      if (accion !== "ver") requeridos.push(`${base}.ver`);
      if (accion === "editar") requeridos.push(`${base}.crear`);
      if (VER_CARGA_CON_CONSULTAR.includes(p)) requeridos.push(`${base}.consultar`);
      for (const r of requeridos) {
        if (esPermiso(r) && !resultado.has(r)) {
          resultado.add(r);
          cambio = true;
        }
      }
    }
  }
  return PERMISOS.filter((p) => resultado.has(p));
}

/**
 * Quita permisos junto con lo que depende de ellos (quitar `ver` quita las demás acciones de esa
 * función, porque sin ver no se usan).
 */
export function quitarConDependientes(permisos: readonly Permiso[], quitar: readonly string[]): Permiso[] {
  const fuera = new Set(quitar);
  return permisos.filter((p) => !fuera.has(p) && !completarPermisos([p]).some((r) => fuera.has(r)));
}

/**
 * Permisos efectivos de una persona en una empresa: los de su perfil, más los que se le dieron
 * aparte (con lo que necesitan), menos los que se le quitaron (con lo que depende de ellos).
 * Es la única regla: la usan los controles del servidor, el menú y las pantallas de usuarios.
 */
export function permisosEfectivos(delPerfil: readonly Permiso[], extra: readonly string[], quitados: readonly string[]): Permiso[] {
  return quitarConDependientes(completarPermisos([...delPerfil, ...extra]), quitados);
}

/**
 * Excepciones que hay que guardar para que una persona quede con `deseados` sobre su perfil: lo que
 * agrega y lo que quita respecto de él. Así se guardan solo las diferencias.
 */
export function excepcionesPara(delPerfil: readonly Permiso[], deseados: readonly string[]): { extra: Permiso[]; quitados: Permiso[] } {
  const objetivo = completarPermisos(deseados);
  const enObjetivo = new Set(objetivo);
  const enPerfil = new Set(delPerfil);
  return { extra: objetivo.filter((p) => !enPerfil.has(p)), quitados: delPerfil.filter((p) => !enObjetivo.has(p)) };
}

/** Lo de `a` que no está en `b` (vacío si `a` está contenido en `b`). */
export const permisosFaltantes = (a: Iterable<string>, b: ReadonlySet<string>) => [...a].filter((p) => !b.has(p));

/** Para guardar un perfil propio. */
export const perfilSchema = z.object({
  nombre: z.string().trim().min(1, "Ponle un nombre al perfil").max(60, "Máximo 60 caracteres"),
  descripcion: z.string().trim().max(200, "Máximo 200 caracteres").optional(),
  permisos: z.array(z.string()).max(500),
});
export type PerfilInput = z.infer<typeof perfilSchema>;

/**
 * Acceso de una persona en una empresa, desde la pantalla de usuarios de la empresa: su perfil y,
 * si se ajustó, los permisos que debe terminar teniendo (el servidor calcula las excepciones).
 */
export const accesoEmpresaSchema = z.object({
  perfilId: z.uuid("Elige un perfil"),
  permisos: z.array(z.string()).max(500).optional(),
});
export type AccesoEmpresaInput = z.infer<typeof accesoEmpresaSchema>;

/** Invitar o sumar a una persona a una empresa desde la propia empresa (nunca como admin de firma). */
export const invitarEnEmpresaSchema = accesoEmpresaSchema.extend({
  nombre: z.string().trim().min(1, "Nombre requerido").max(200),
  email: z.string().trim().toLowerCase().min(1, "Ingresa el email").pipe(z.email("Email inválido")),
});
export type InvitarEnEmpresaInput = z.infer<typeof invitarEnEmpresaSchema>;
