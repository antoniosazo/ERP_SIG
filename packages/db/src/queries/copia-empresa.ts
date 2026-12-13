/**
 * Copia de prueba de una empresa, dentro de la misma base de la firma.
 *
 * No hay una lista de tablas escrita a mano: se lee de la base qué tablas son de una empresa
 * (las que tienen `empresa_id` y las que cuelgan de ellas por una clave foránea) y en cada fila
 * copiada se cambian todos los uuid que apunten a algo de la original. Toda la copia es una sola
 * sentencia, así las claves foráneas se revisan al final y no importa el orden entre tablas.
 */
import { calcularDigitoVerificador } from "@erp/shared";
import { eq, sql, type SQL } from "drizzle-orm";
import { db } from "../client";
import type { Tx } from "../client";
import { cartolasMovimientos, empresas } from "../schema";
import { bloquearOperaciones } from "./bloqueos";
import { calcularHuella } from "./cartolas";
import { registrarAuditoria, type AuditoriaCtx } from "./auditoria";
import { exigirCupoDeEmpresas, limitesDeFirmaActual } from "./limites-plan";

/** Son de la empresa, pero no pasan a la copia: las claves del SII y los registros de lo hecho en la original. */
export const TABLAS_QUE_NO_SE_COPIAN = ["sii_credenciales", "sii_importaciones", "bitacora_auditoria"];

const MAPA = sql.raw("mapa_copia");
const nombre = (n: string) => sql.raw(`"${n.replaceAll('"', '""')}"`);

type Tabla = {
  columnas: { nombre: string; esUuid: boolean }[];
  /** Claves foráneas de una sola columna. */
  padres: { columna: string; tabla: string }[];
};

async function filas<T>(tx: Tx, consulta: SQL): Promise<T[]> {
  return (await tx.execute(consulta)).rows as T[];
}

/** Las tablas cuyas filas pertenecen a una empresa, con sus columnas y sus padres. */
export async function tablasDeEmpresa(tx: Tx): Promise<Map<string, Tabla>> {
  const columnas = await filas<{ tabla: string; columna: string; tipo: string }>(
    tx,
    sql`select table_name as tabla, column_name as columna, data_type as tipo from information_schema.columns
        where table_schema = 'public' and is_generated = 'NEVER' order by table_name, ordinal_position`,
  );
  const claves = await filas<{ tabla: string; columna: string; padre: string }>(
    tx,
    sql`select h.relname as tabla, a.attname as columna, p.relname as padre
        from pg_constraint c
        join pg_class h on h.oid = c.conrelid
        join pg_class p on p.oid = c.confrelid
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
        where c.contype = 'f' and c.connamespace = 'public'::regnamespace and cardinality(c.conkey) = 1`,
  );
  const todas = new Map<string, Tabla>();
  for (const c of columnas) {
    const t = todas.get(c.tabla) ?? { columnas: [], padres: [] };
    t.columnas.push({ nombre: c.columna, esUuid: c.tipo === "uuid" });
    todas.set(c.tabla, t);
  }
  for (const f of claves) todas.get(f.tabla)?.padres.push({ columna: f.columna, tabla: f.padre });

  const propias = new Set(["empresas"]);
  for (const [n, t] of todas) if (t.columnas.some((c) => c.nombre === "empresa_id")) propias.add(n);
  for (let creció = true; creció; ) {
    creció = false;
    for (const [n, t] of todas) {
      if (!propias.has(n) && t.padres.some((p) => propias.has(p.tabla))) {
        propias.add(n);
        creció = true;
      }
    }
  }
  return new Map([...todas].filter(([n]) => propias.has(n)));
}

/** Condición que deja las filas de la empresa en la tabla (con el alias `s`). */
function deLaEmpresa(tabla: string, t: Tabla, tablas: Map<string, Tabla>, empresaId: string): SQL {
  if (tabla === "empresas") return sql`s.id = ${empresaId}`;
  if (t.columnas.some((c) => c.nombre === "empresa_id")) return sql`s.empresa_id = ${empresaId}`;
  const porPadre = t.padres.filter((p) => tablas.has(p.tabla)).map((p) => sql`s.${nombre(p.columna)} in (select viejo from ${MAPA})`);
  return sql`(${sql.join(porPadre, sql` or `)})`;
}

/** Anota el id de cada fila de la empresa y el que tendrá su copia. */
async function armarMapa(tx: Tx, tablas: Map<string, Tabla>, empresaId: string) {
  await tx.execute(sql`create temp table ${MAPA} (viejo uuid primary key, nuevo uuid not null default gen_random_uuid()) on commit drop`);
  // Las tablas hijas dependen de lo que ya esté anotado: se repite hasta que no entre nada más.
  for (let nuevas = 1; nuevas > 0; ) {
    nuevas = 0;
    for (const [n, t] of tablas) {
      if (!t.columnas.some((c) => c.nombre === "id" && c.esUuid)) continue;
      const r = await tx.execute(
        sql`insert into ${MAPA} (viejo) select s.id from ${nombre(n)} s where ${deLaEmpresa(n, t, tablas, empresaId)} on conflict do nothing`,
      );
      nuevas += r.rowCount ?? 0;
    }
  }
  await tx.execute(sql`analyze ${MAPA}`);
}

/**
 * Corta si una fila de la empresa apunta a algo de una empresa que no es ella: copiarla dejaría a
 * la prueba enlazada con datos reales, y borrarla podría llevarse datos de otra. Lo global (filas
 * sin `empresa_id`) sí se puede compartir.
 */
async function exigirReferenciasPropias(tx: Tx, tablas: Map<string, Tabla>, empresaId: string, accion: "copiar" | "borrar") {
  for (const [n, t] of tablas) {
    for (const p of t.padres) {
      // El vínculo de la copia con su original es a propósito.
      if (p.columna === "copia_de_empresa_id") continue;
      const padre = tablas.get(p.tabla);
      if (!padre || !padre.columnas.some((c) => c.nombre === "id" && c.esUuid)) continue;
      const global = padre.columnas.some((c) => c.nombre === "empresa_id")
        ? sql` and not exists (select 1 from ${nombre(p.tabla)} g where g.id = s.${nombre(p.columna)} and g.empresa_id is null)`
        : sql``;
      const ajenas = await filas(
        tx,
        sql`select 1 from ${nombre(n)} s where ${deLaEmpresa(n, t, tablas, empresaId)}
            and s.${nombre(p.columna)} is not null and s.${nombre(p.columna)} not in (select viejo from ${MAPA})${global} limit 1`,
      );
      if (ajenas.length) throw new Error(`No se puede ${accion}: hay datos en ${n} (${p.columna}) que apuntan a otra empresa.`);
    }
  }
}

/**
 * El caso contrario: algo de otra empresa que apunta a la que se va a borrar. Sin este control, las
 * claves con `set null` lo modificarían en silencio.
 */
async function exigirNadieDeFuera(tx: Tx, tablas: Map<string, Tabla>, empresaId: string) {
  for (const [n, t] of tablas) {
    // En las tablas hijas, lo que apunta a la empresa ya se cuenta como suyo y lo revisa el otro control.
    const dueño = n === "empresas" ? "id" : t.columnas.some((c) => c.nombre === "empresa_id") ? "empresa_id" : null;
    if (!dueño) continue;
    for (const p of t.padres) {
      if (!tablas.has(p.tabla)) continue;
      const deFuera = await filas(
        tx,
        sql`select 1 from ${nombre(n)} s where s.${nombre(dueño)} is distinct from ${empresaId}::uuid
            and s.${nombre(p.columna)} in (select viejo from ${MAPA}) limit 1`,
      );
      if (deFuera.length) throw new Error(`No se puede borrar: hay datos de otra empresa en ${n} (${p.columna}) que usan algo de esta copia.`);
    }
  }
}

/** La huella de un movimiento de cartola incluye el id de su cuenta: en la copia hay que rehacerla. */
async function rehacerHuellas(tx: Tx, empresaId: string) {
  const movimientos = await filas<{ id: string; cuenta: string; fecha: string; monto: string; numero: string | null; descripcion: string }>(
    tx,
    sql`select m.id, m.cuenta_bancaria_id as cuenta, m.fecha::text as fecha, m.monto::text as monto, m.nro_documento as numero, m.descripcion
        from cartolas_movimientos m join cartolas c on c.id = m.cartola_id where c.empresa_id = ${empresaId}`,
  );
  // Por lotes: una cartola grande son miles de movimientos.
  for (let i = 0; i < movimientos.length; i += 1000) {
    const valores = movimientos.slice(i, i + 1000).map((m) => {
      const huella = calcularHuella(m.cuenta, { fecha: m.fecha, monto: Number(m.monto), nroDocumento: m.numero ?? undefined, descripcion: m.descripcion });
      return sql`(${m.id}::uuid, ${huella})`;
    });
    await tx.execute(sql`update ${cartolasMovimientos} set huella = v.huella from (values ${sql.join(valores, sql`, `)}) as v(id, huella)
      where ${cartolasMovimientos.id} = v.id`);
  }
}

/** RUT con dígito verificador válido que ninguna empresa de la firma usa. */
async function rutDePrueba(tx: Tx): Promise<string> {
  for (;;) {
    const cuerpo = String(99_900_000 + Math.floor(Math.random() * 100_000));
    const rut = `${cuerpo}-${calcularDigitoVerificador(cuerpo)}`;
    const [usada] = await tx.select({ id: empresas.id }).from(empresas).where(eq(empresas.rut, rut));
    if (!usada) return rut;
  }
}

/** Copia las filas de la empresa. La transacción tiene que ser `repeatable read`. */
export async function copiarDatosDeEmpresa(tx: Tx, empresaId: string): Promise<{ id: string; razonSocial: string }> {
  const [origen] = await tx.select().from(empresas).where(eq(empresas.id, empresaId));
  if (!origen) throw new Error("La empresa no existe.");
  if (origen.copiaDeEmpresaId) throw new Error("Esta empresa ya es una copia de prueba.");
  const [hay] = await tx.select({ id: empresas.id }).from(empresas).where(eq(empresas.copiaDeEmpresaId, empresaId));
  if (hay) throw new Error("Esta empresa ya tiene una copia de prueba. Bórrala para crear otra.");

  const tablas = await tablasDeEmpresa(tx);
  await armarMapa(tx, tablas, empresaId);
  await exigirReferenciasPropias(tx, tablas, empresaId, "copiar");

  const razonSocial = `${origen.razonSocial} (PRUEBA)`;
  const cambios: Record<string, SQL> = {
    razon_social: sql`${razonSocial}`,
    rut: sql`${await rutDePrueba(tx)}`,
    copia_de_empresa_id: sql`${empresaId}::uuid`,
  };
  const inserciones = [...tablas]
    .filter(([n]) => !TABLAS_QUE_NO_SE_COPIAN.includes(n))
    .map(([n, t], i) => {
      const valores = t.columnas.map((c) => {
        if (n === "empresas" && cambios[c.nombre]) return cambios[c.nombre]!;
        const valor = sql`s.${nombre(c.nombre)}`;
        return c.esUuid ? sql`coalesce((select m.nuevo from ${MAPA} m where m.viejo = ${valor}), ${valor})` : valor;
      });
      return sql`${nombre(`c${i}`)} as (insert into ${nombre(n)} (${sql.join(t.columnas.map((c) => nombre(c.nombre)), sql`, `)})
        select ${sql.join(valores, sql`, `)} from ${nombre(n)} s where ${deLaEmpresa(n, t, tablas, empresaId)} returning 1)`;
    });
  // La copia repite asientos de años ya cerrados, que la base rechaza fuera de aquí (migración 0020).
  await tx.execute(sql`select set_config('erp.copiando_empresa', 'si', true)`);
  await tx.execute(sql`with ${sql.join(inserciones, sql`, `)} select 1`);
  await tx.execute(sql`select set_config('erp.copiando_empresa', '', true)`);

  const [copia] = await tx.select({ id: empresas.id }).from(empresas).where(eq(empresas.copiaDeEmpresaId, empresaId));
  await rehacerHuellas(tx, copia!.id);
  return { id: copia!.id, razonSocial };
}

/** Crea la copia de prueba. Ocupa un cupo del plan. Solo la puede pedir el superadmin. */
export async function copiarEmpresaDePrueba(empresaId: string, ctx: AuditoriaCtx): Promise<{ id: string; razonSocial: string }> {
  const limites = await limitesDeFirmaActual();
  // `repeatable read`: toda la copia ve los datos de un mismo instante aunque se siga trabajando.
  return db.transaction(
    async (tx) => {
      await exigirCupoDeEmpresas(tx, limites);
      const copia = await copiarDatosDeEmpresa(tx, empresaId);
      // En la bitácora de la original: la de la copia se borra junto con ella.
      await registrarAuditoria(tx, {
        empresaId,
        ctx,
        tabla: "empresas",
        registroId: copia.id,
        etiqueta: copia.razonSocial,
        accion: "crear",
        despues: { copiaDeEmpresaId: empresaId },
      });
      return copia;
    },
    { isolationLevel: "repeatable read" },
  );
}

/** Borra todas las filas de una copia de prueba. */
export async function borrarDatosDeCopia(tx: Tx, empresaId: string): Promise<void> {
  const [empresa] = await tx.select().from(empresas).where(eq(empresas.id, empresaId)).for("update");
  if (!empresa) throw new Error("La empresa no existe.");
  if (!empresa.copiaDeEmpresaId) throw new Error("Solo se puede borrar una copia de prueba.");

  const tablas = await tablasDeEmpresa(tx);
  await armarMapa(tx, tablas, empresaId);
  await exigirReferenciasPropias(tx, tablas, empresaId, "borrar");
  await exigirNadieDeFuera(tx, tablas, empresaId);
  const borrados = [...tablas].map(
    ([n, t], i) => sql`${nombre(`d${i}`)} as (delete from ${nombre(n)} s where ${deLaEmpresa(n, t, tablas, empresaId)} returning 1)`,
  );
  await tx.execute(sql`with ${sql.join(borrados, sql`, `)} select 1`);
}

/** Borra una copia de prueba con todo lo suyo y libera el cupo. Una empresa real no se puede borrar. */
export async function eliminarEmpresaDePrueba(empresaId: string, ctx: AuditoriaCtx): Promise<void> {
  await db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    const [copia] = await tx.select().from(empresas).where(eq(empresas.id, empresaId));
    await borrarDatosDeCopia(tx, empresaId);
    await registrarAuditoria(tx, {
      empresaId: copia!.copiaDeEmpresaId,
      ctx,
      tabla: "empresas",
      registroId: empresaId,
      etiqueta: copia!.razonSocial,
      accion: "eliminar",
      antes: { copiaDeEmpresaId: copia!.copiaDeEmpresaId },
    });
  });
}
