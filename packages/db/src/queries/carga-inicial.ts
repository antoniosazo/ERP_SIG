/**
 * Carga inicial de maestros desde un archivo: cuentas, socios de negocio y productos. Solo agrega;
 * lo que ya existe se omite, así que subir dos veces el mismo archivo no duplica. Con cualquier
 * fila con error no se graba nada.
 */
import { randomUUID } from "node:crypto";
import {
  CLASIFICACION_CORRIENTE,
  COLUMNAS_CARGA,
  NATURALEZA_CUENTA,
  PRODUCTO_TIPO,
  RUT_GENERICO_EXTRANJERO,
  TIPO_CUENTA,
  TIPO_TERCERO,
  crearCuentaSchema,
  crearProductoSchema,
  editarTerceroSchema,
  filasCargaSchema,
  formatearRut,
  normalizarRut,
  textoLlano as llano,
  type CrearCuentaInput,
  type CrearProductoInput,
  type EditarTerceroInput,
  type FilaCarga,
  type MaestroCarga,
} from "@erp/shared";
import { eq, sql } from "drizzle-orm";
import { db, type Tx } from "../client";
import { planCuentas, productos, productosGrupos, terceros, tercerosGrupos } from "../schema";
import { registrarAuditoriaEnLote, type AuditoriaCtx } from "./auditoria";
import { cargarPlanParaEdicion } from "./plan-cuentas";
import { planificarCuenta } from "./plan-cuentas-reglas";
import { valoresDeProducto } from "./productos";
import { reservarCodigos, sembrarSeriesProducto, sembrarSeriesTercero } from "./series";
import { valoresEditables } from "./terceros";

export type AvisoCarga = { fila: number; mensaje: string };
export type ResultadoCarga = {
  total: number;
  nuevas: number;
  omitidas: AvisoCarga[];
  errores: AvisoCarga[];
  grabado: boolean;
};

type Preparado = {
  nuevas: number;
  omitidas: AvisoCarga[];
  errores: AvisoCarga[];
  grabar: (ctx: AuditoriaCtx) => Promise<void>;
};

export function elegir<T extends string>(lista: readonly T[], valor: string, titulo: string): T | undefined {
  if (!valor) return undefined;
  const hallado = lista.find((o) => llano(o) === llano(valor));
  if (!hallado) throw new Error(`${titulo}: «${valor}» no es válido (usa ${lista.join(", ")})`);
  return hallado;
}

export const siNo = (v: string, porDefecto: boolean) => (v ? v === "si" : porDefecto);

export function validar<T>(maestro: MaestroCarga, resultado: { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } }, nombres: Record<string, string> = {}): T {
  if (resultado.success) return resultado.data;
  const issue = resultado.error.issues[0]!;
  const campo = String(issue.path[0] ?? "");
  const titulo = COLUMNAS_CARGA[maestro].find((c) => c.clave === (nombres[campo] ?? campo))?.titulo;
  throw new Error(titulo ? `${titulo}: ${issue.message}` : issue.message);
}

/** Recorre las filas juntando el error de cada una. `preparar` devuelve el motivo si la fila se omite. */
export function revisar(filas: FilaCarga[], preparar: (f: FilaCarga, v: (clave: string) => string) => string | void) {
  const omitidas: AvisoCarga[] = [];
  const errores: AvisoCarga[] = [];
  for (const f of filas) {
    try {
      const omitida = preparar(f, (clave) => (f.valores[clave] ?? "").trim());
      if (omitida) omitidas.push({ fila: f.fila, mensaje: omitida });
    } catch (error) {
      errores.push({ fila: f.fila, mensaje: error instanceof Error ? error.message : "Fila inválida" });
    }
  }
  const porFila = (a: AvisoCarga, b: AvisoCarga) => a.fila - b.fila;
  return { omitidas: omitidas.sort(porFila), errores: errores.sort(porFila) };
}

/** Marca la llave como usada y rechaza que el archivo la repita. */
export function unaVez(vistas: Map<string, number>, llave: string, fila: number, que: string) {
  const antes = vistas.get(llave);
  if (antes !== undefined) throw new Error(`${que} está repetido en el archivo (fila ${antes})`);
  vistas.set(llave, fila);
}

export async function enTandas<T>(filas: T[], insertar: (tanda: T[]) => Promise<unknown>) {
  for (let i = 0; i < filas.length; i += 500) await insertar(filas.slice(i, i + 500));
}

async function prepararCuentas(tx: Tx, empresaId: string, filas: FilaCarga[]): Promise<Preparado> {
  const plan = await cargarPlanParaEdicion(tx, empresaId);
  type Nodo = Parameters<typeof planificarCuenta>[0][number] & { naturaleza: (typeof NATURALEZA_CUENTA)[number]; clasificacionCorriente: (typeof CLASIFICACION_CORRIENTE)[number] };
  const arbol: Nodo[] = [...plan];
  const porCodigo = new Map(arbol.map((c) => [c.codigoCuenta, c]));
  const vistas = new Map<string, number>();
  const nuevas: (typeof planCuentas.$inferInsert)[] = [];
  // Las cuentas padre van antes que sus hijas, vengan en el orden que vengan.
  const ordenadas = [...filas].sort((a, b) => (a.valores.codigo ?? "").split(".").length - (b.valores.codigo ?? "").split(".").length);
  const revision = revisar(ordenadas, ({ fila }, v) => {
    const codigo = v("codigo");
    if (!codigo) throw new Error("Falta el código");
    unaVez(vistas, codigo, fila, `El código ${codigo}`);
    if (porCodigo.has(codigo)) return `La cuenta ${codigo} ya existe`;
    const corte = codigo.lastIndexOf(".");
    if (corte < 0) throw new Error("No se cargan cuentas principales: el código debe colgar de una cuenta existente");
    // La pantalla de cuentas numera las hijas: solo cifras, y pocas, para que pueda seguir la cuenta.
    if (!/^\d{1,6}$/.test(codigo.slice(corte + 1))) throw new Error("Código: después del último punto va un número de hasta 6 cifras");
    const padre = porCodigo.get(codigo.slice(0, corte));
    if (!padre) throw new Error(`No existe la cuenta padre ${codigo.slice(0, corte)}, ni en el plan ni en el archivo`);
    const input: CrearCuentaInput = validar("cuentas", crearCuentaSchema.safeParse({
      cuentaPadreId: padre.id,
      codigoCuenta: codigo,
      nombreCuenta: v("nombre"),
      clase: padre.clase,
      naturaleza: elegir(NATURALEZA_CUENTA, v("naturaleza"), "Naturaleza") ?? padre.naturaleza,
      tipoCuenta: elegir(TIPO_CUENTA, v("tipoCuenta"), "Tipo de cuenta") ?? "Otra",
      clasificacionCorriente: elegir(CLASIFICACION_CORRIENTE, v("clasificacion"), "Clasificación") ?? padre.clasificacionCorriente,
      nivelImputable: siNo(v("imputable"), true),
      requiereCentroCosto: siNo(v("centroCosto"), false),
      requiereAnalisisTerceros: siNo(v("analisisTerceros"), false),
    }), { codigoCuenta: "codigo", nombreCuenta: "nombre" });
    const { clase } = planificarCuenta(arbol, input);
    const id = randomUUID();
    const nodo: Nodo = { id, cuentaPadreId: padre.id, codigoCuenta: codigo, nombreCuenta: input.nombreCuenta, clase, naturaleza: input.naturaleza, clasificacionCorriente: input.clasificacionCorriente, modoMoneda: input.modoMoneda, monedaFijaId: null, requiereAnalisisTerceros: input.requiereAnalisisTerceros };
    arbol.push(nodo);
    porCodigo.set(codigo, nodo);
    nuevas.push({ ...input, id, empresaId, plantillaId: null, cuentaPadreId: padre.id, clase, monedaFijaId: null });
  });
  return {
    ...revision,
    nuevas: nuevas.length,
    grabar: async (ctx) => {
      await enTandas(nuevas, (t) => tx.insert(planCuentas).values(t));
      await registrarAuditoriaEnLote(tx, nuevas.map((c) => ({ empresaId, ctx, tabla: "plan_cuentas", registroId: c.id!, etiqueta: `${c.codigoCuenta} ${c.nombreCuenta}`, accion: "crear" as const, despues: c })));
    },
  };
}

/** La cuenta propia de un cliente o proveedor tiene que ser la de control que le corresponde. */
const CUENTA_DE_SOCIO: Partial<Record<(typeof TIPO_TERCERO)[number], { clase: string; tipoCuenta: string }>> = {
  Cliente: { clase: "Activo", tipoCuenta: "Cliente" },
  Proveedor: { clase: "Pasivo", tipoCuenta: "Proveedor" },
};

/** «01234567-4» y «1234567-4» son la misma persona. */
export const sinCeros = (rut: string) => rut.replace(/^0+(?=\d)/, "");

async function prepararTerceros(tx: Tx, empresaId: string, filas: FilaCarga[]): Promise<Preparado> {
  const actuales = await tx.select().from(terceros).where(eq(terceros.empresaId, empresaId));
  const ruts = new Set(actuales.map((t) => sinCeros(t.rut)));
  // Los extranjeros comparten RUT: se reconocen por su identificación y, si falta en alguno de los
  // dos lados, por el nombre.
  const extranjeros = actuales.filter((t) => t.rut === RUT_GENERICO_EXTRANJERO);
  const identificaciones = new Set(extranjeros.flatMap((t) => (t.identificacionExtranjera ? [llano(t.identificacionExtranjera)] : [])));
  const nombres = new Set(extranjeros.map((t) => llano(t.razonSocial)));
  const sinIdentificacion = new Set(extranjeros.filter((t) => !t.identificacionExtranjera).map((t) => llano(t.razonSocial)));
  const yaExiste = (rut: string, id: string, razonSocial: string) => {
    if (rut !== RUT_GENERICO_EXTRANJERO) return ruts.has(rut);
    if (!id) return nombres.has(llano(razonSocial));
    return identificaciones.has(llano(id)) || sinIdentificacion.has(llano(razonSocial));
  };
  const grupos = await tx.select().from(tercerosGrupos).where(eq(tercerosGrupos.empresaId, empresaId));
  const plan = await tx.select().from(planCuentas).where(eq(planCuentas.empresaId, empresaId));
  const vistas = new Map<string, number>();
  const nuevas: EditarTerceroInput[] = [];
  const revision = revisar(filas, ({ fila }, v) => {
    const rut = sinCeros(normalizarRut(v("rut")));
    const llave = rut === RUT_GENERICO_EXTRANJERO ? `ext:${llano(v("idExtranjero") || v("razonSocial"))}` : rut;
    if (llave) unaVez(vistas, llave, fila, rut === RUT_GENERICO_EXTRANJERO ? "El socio extranjero" : `El RUT ${v("rut")}`);
    if (yaExiste(rut, v("idExtranjero"), v("razonSocial"))) return rut === RUT_GENERICO_EXTRANJERO ? `${v("razonSocial")} ya existe` : `Ya existe un socio con el RUT ${formatearRut(rut)}`;
    const tipoTercero = elegir(TIPO_TERCERO, v("tipo"), "Tipo");
    if (!tipoTercero) throw new Error("Falta el tipo");
    let grupoId: string | null = null;
    if (v("grupo")) {
      const hallados = grupos.filter((g) => llano(g.codigo) === llano(v("grupo")) || llano(g.nombre) === llano(v("grupo")));
      if (hallados.length !== 1) throw new Error(hallados.length ? `Grupo: hay más de un grupo «${v("grupo")}», usa su código` : `Grupo: no existe «${v("grupo")}»`);
      grupoId = hallados[0]!.id;
    }
    let cuentaContableAsociadaId: string | null = null;
    if (v("cuentaContable")) {
      const cuenta = plan.find((c) => c.codigoCuenta === v("cuentaContable"));
      if (!cuenta) throw new Error(`Cuenta contable: no existe la cuenta ${v("cuentaContable")}`);
      if (!cuenta.nivelImputable || !cuenta.activa) throw new Error(`Cuenta contable: ${cuenta.codigoCuenta} no recibe asientos`);
      const esperada = CUENTA_DE_SOCIO[tipoTercero];
      if (esperada && (cuenta.clase !== esperada.clase || cuenta.tipoCuenta !== esperada.tipoCuenta)) {
        throw new Error(`Cuenta contable: un ${tipoTercero.toLowerCase()} usa una cuenta de ${esperada.clase} de tipo ${esperada.tipoCuenta}`);
      }
      cuentaContableAsociadaId = cuenta.id;
    }
    nuevas.push(validar("terceros", editarTerceroSchema.safeParse({
      rut,
      razonSocial: v("razonSocial"),
      tipoTercero,
      nombreFantasia: v("nombreFantasia"),
      giro: v("giro"),
      email: v("email"),
      telefono: v("telefono"),
      direccion: v("direccion"),
      grupoId,
      cuentaContableAsociadaId,
      condicionPagoDias: Number(v("condicionPagoDias") || 0),
      limiteCredito: Number(v("limiteCredito") || 0),
      esExtranjero: rut === RUT_GENERICO_EXTRANJERO,
      identificacionExtranjera: v("idExtranjero"),
    }), { tipoTercero: "tipo", identificacionExtranjera: "idExtranjero" }));
  });
  return {
    ...revision,
    nuevas: nuevas.length,
    grabar: async (ctx) => {
      await sembrarSeriesTercero(tx, empresaId);
      const codigos = new Map<string, string[]>();
      const tomados = new Set(actuales.map((t) => t.codigo ?? ""));
      for (const tipo of TIPO_TERCERO) {
        const cuantos = nuevas.filter((n) => n.tipoTercero === tipo).length;
        codigos.set(tipo, await reservarCodigos(tx, empresaId, "tercero", tipo, cuantos, tomados));
      }
      const registros = nuevas.map((n) => ({ ...valoresEditables(n), id: randomUUID(), empresaId, codigo: codigos.get(n.tipoTercero)!.shift()! }));
      await enTandas(registros, (t) => tx.insert(terceros).values(t));
      await registrarAuditoriaEnLote(tx, registros.map((r) => ({ empresaId, ctx, tabla: "terceros", registroId: r.id, etiqueta: `${formatearRut(r.rut)} ${r.razonSocial}`, accion: "crear" as const, despues: r })));
    },
  };
}

async function prepararProductos(tx: Tx, empresaId: string, filas: FilaCarga[]): Promise<Preparado> {
  const actuales = await tx.select({ codigo: productos.codigo, nombre: productos.nombre }).from(productos).where(eq(productos.empresaId, empresaId));
  const codigos = new Set(actuales.map((p) => p.codigo));
  const nombres = new Set(actuales.map((p) => llano(p.nombre)));
  const grupos = await tx.select().from(productosGrupos).where(eq(productosGrupos.empresaId, empresaId));
  const vistas = new Map<string, number>();
  // Nombres del archivo: una fila sin código no puede repetir el de otra, con o sin código.
  const enArchivo = new Map<string, number>();
  const sinCodigo = new Map<string, number>();
  const nuevas: { codigo: string; input: CrearProductoInput }[] = [];
  const revision = revisar(filas, ({ fila }, v) => {
    const codigo = v("codigo");
    const nombre = v("nombre");
    // Sin código propio, el nombre es lo único que permite reconocer un producto ya cargado.
    const repetida = nombre ? (codigo ? sinCodigo : enArchivo).get(llano(nombre)) : undefined;
    if (repetida !== undefined) throw new Error(`El producto «${nombre}» está repetido en el archivo (fila ${repetida})`);
    if (codigo) {
      unaVez(vistas, codigo, fila, `El código ${codigo}`);
      if (codigos.has(codigo)) return `Ya existe un producto con el código ${codigo}`;
    } else if (nombre) {
      sinCodigo.set(llano(nombre), fila);
      if (nombres.has(llano(nombre))) return `Ya existe un producto llamado «${nombre}»`;
    }
    if (nombre) enArchivo.set(llano(nombre), fila);
    const tipo = elegir(PRODUCTO_TIPO, v("tipo"), "Tipo") ?? "Producto";
    if (!v("grupo")) throw new Error("Falta el grupo");
    const hallados = grupos.filter((g) => llano(g.nombre) === llano(v("grupo")));
    if (hallados.length !== 1) throw new Error(hallados.length ? `Grupo: hay más de un grupo «${v("grupo")}»` : `Grupo: no existe «${v("grupo")}»; créalo antes en Grupos de productos`);
    if (tipo === "Producto" && !v("inventariable")) throw new Error("Inventariable: indica Sí o No");
    const inventariable = tipo === "Producto" && v("inventariable") === "si";
    const input = validar("productos", crearProductoSchema.safeParse({
      codigo: codigo || undefined,
      nombre,
      tipo,
      grupoId: hallados[0]!.id,
      unidadMedida: v("unidadMedida"),
      precioUnitario: Number(v("precio") || 0),
      codigoBarras: v("codigoBarras"),
      esVenta: siNo(v("seVende"), true),
      esCompra: siNo(v("seCompra"), inventariable),
      esInventario: inventariable,
    }), { precioUnitario: "precio", grupoId: "grupo", esInventario: "inventariable" });
    nuevas.push({ codigo, input });
  });
  return {
    ...revision,
    nuevas: nuevas.length,
    grabar: async (ctx) => {
      await sembrarSeriesProducto(tx, empresaId);
      const tomados = new Set([...codigos, ...nuevas.map((n) => n.codigo)]);
      const libres = await reservarCodigos(tx, empresaId, "producto", "codigo", nuevas.filter((n) => !n.codigo).length, tomados);
      const registros = nuevas.map((n) => ({ ...valoresDeProducto(n.input), id: randomUUID(), empresaId, codigo: n.codigo || libres.shift()! }));
      await enTandas(registros, (t) => tx.insert(productos).values(t));
      await registrarAuditoriaEnLote(tx, registros.map((r) => ({ empresaId, ctx, tabla: "productos", registroId: r.id, etiqueta: `${r.codigo} ${r.nombre}`, accion: "crear" as const, despues: r })));
    },
  };
}

const PREPARAR: Record<MaestroCarga, (tx: Tx, empresaId: string, filas: FilaCarga[]) => Promise<Preparado>> = {
  cuentas: prepararCuentas,
  terceros: prepararTerceros,
  productos: prepararProductos,
};

/** Revisa las filas y, con `confirmar` y sin errores, las graba todas juntas. */
export async function cargarMaestro(
  empresaId: string,
  maestro: MaestroCarga,
  filas: FilaCarga[],
  confirmar: boolean,
  ctx: AuditoriaCtx,
): Promise<ResultadoCarga> {
  const datos = filasCargaSchema.parse(filas);
  return db.transaction(async (tx) => {
    // Dos cargas a la vez de la misma empresa duplicarían lo que no tiene llave única.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`carga:${empresaId.toLowerCase()}`}, 0))`);
    const { grabar, ...revision } = await PREPARAR[maestro](tx, empresaId, datos);
    const grabado = confirmar && revision.errores.length === 0 && revision.nuevas > 0;
    if (grabado) await grabar(ctx);
    return { total: datos.length, ...revision, grabado };
  });
}
