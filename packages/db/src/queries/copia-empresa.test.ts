/** Copia de prueba de una empresa con una base real (necesita el Postgres local); sin él se omite. */
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { crearProductoGrupoSchema, crearProductoSchema, esRutValido } from "@erp/shared";
import { config } from "dotenv";
import { and, eq, isNull, sql } from "drizzle-orm";
import pg from "pg";

config({ path: path.resolve(import.meta.dirname, "../../../../.env"), quiet: true });
process.env.FIRMAS_PROVEEDOR = "servidor";
const disponible = !!process.env.PLATAFORMA_DATABASE_URL && !!process.env.FIRMAS_DATABASE_URL;

/**
 * Tablas que no son de ninguna empresa. Una tabla nueva tiene que ser de una empresa (con
 * `empresa_id` o una clave foránea hacia algo suyo, y entonces la copia la toma sola) o anotarse aquí.
 */
const GLOBALES = [
  "bancos", "factores_correccion_monetaria", "perfiles", "plan_cuentas_plantillas",
  "preferencias_formulario", "tipos_documento", "usuarios",
];
const FILA = { fecha: "2026-01-15", monto: 1500, descripcion: "Depósito" };
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

describe("copia de prueba de una empresa", { skip: !disponible && "sin Postgres local configurado" }, () => {
  const sufijo = Date.now().toString().slice(-7);
  const ctx = { usuarioId: "00000000-0000-4000-8000-000000000001", usuarioNombre: "Prueba" } as never;
  let m: typeof import("../index");
  let firma: string;
  let clp: string;
  let plantilla: string;
  let banco: string;
  let empresa: string;

  const crear = async (n: number) =>
    (await m.crearEmpresaConInicializacion({
      rut: `76${String(n).padStart(6, "0")}-0`, razonSocial: `Empresa ${n}`, giro: "x", regimenTributario: "General", monedaFuncionalId: clp,
      permiteMultimoneda: true, aplicaIfrs: false, planCuentasPlantillaId: plantilla, fechaPrimerPeriodoContable: "2026-01-01", estado: "Activa",
    } as never, ctx)).id;

  /** Todas las filas de la base, por tabla. */
  const foto = async () => {
    const tablas = (await m.db.execute(sql`select tablename t from pg_tables where schemaname = 'public' order by 1`)).rows.map((f) => f.t as string);
    const r = new Map<string, string[]>();
    for (const t of tablas) r.set(t, (await m.db.execute(sql.raw(`select to_jsonb(s)::text j from "${t}" s order by 1`))).rows.map((f) => f.j as string));
    return r;
  };
  const nuevas = (antes: Map<string, string[]>, despues: Map<string, string[]>, tabla: string) => {
    const previas = new Set(antes.get(tabla));
    return despues.get(tabla)!.filter((f) => !previas.has(f));
  };

  /** Datos en las tablas hijas y en las que ninguna otra prueba llena. */
  async function sembrar(id: string) {
    const d = m.db;
    const usd = (await d.select().from(m.monedas).where(eq(m.monedas.empresaId, id))).find((x) => x.codigo === "USD")!.id;
    await d.insert(m.tiposCambio).values({ fecha: "2026-03-02", monedaId: usd, valorEnClp: "950" } as never);
    const tercero = (await m.crearTercero(id, { rut: "76222222-K", razonSocial: "Socio SA", tipoTercero: "Proveedor" })).id;
    await d.insert(m.tercerosContactos).values({ terceroId: tercero, nombre: "Contacto" } as never);
    await d.insert(m.tercerosDirecciones).values({ terceroId: tercero, tipo: "Facturación", direccion: "Calle 1" } as never);
    await d.insert(m.tercerosCuentasBancarias).values({ terceroId: tercero, bancoId: banco, tipoCuenta: "Corriente", numeroCuenta: "9" } as never);

    const [clase] = await d.insert(m.activosFijosClases).values({ empresaId: id, codigo: "EQ", nombre: "Equipos" } as never).returning();
    await d.insert(m.activosFijosClasesCuentas).values({ claseId: clase!.id, libro: "Tributario" } as never);
    const [activo] = await d.insert(m.activosFijos).values({ empresaId: id, codigo: "AF1", descripcion: "Equipo", claseId: clase!.id } as never).returning();
    const [periodo] = await d.select().from(m.periodosContables).where(eq(m.periodosContables.empresaId, id)).limit(1);
    await d.insert(m.activosFijosValoraciones).values({ activoId: activo!.id, libro: "Tributario", vidaUtilMeses: 36 } as never);
    await d.insert(m.activosFijosValoresPeriodo).values({ activoId: activo!.id, libro: "Tributario", periodoId: periodo!.id } as never);
    await d.insert(m.activosFijosSaldos).values({ activoId: activo!.id, libro: "Tributario", anio: 2026 } as never);
    const [cuentaContable] = await d.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, id)).limit(1);
    const [cuenta] = await d.insert(m.cuentasBancarias).values({ empresaId: id, bancoId: banco, numeroCuenta: "1", monedaId: usd, cuentaContableId: cuentaContable!.id } as never).returning();
    const [cartola] = await d.insert(m.cartolas).values({ empresaId: id, cuentaBancariaId: cuenta!.id, fechaDesde: "2026-01-01", fechaHasta: "2026-01-31", saldoInicial: "0", saldoFinal: "1500", origen: "Manual" } as never).returning();
    await d.insert(m.cartolasMovimientos).values({ cartolaId: cartola!.id, cuentaBancariaId: cuenta!.id, ...FILA, monto: String(FILA.monto), huella: m.calcularHuella(cuenta!.id, FILA) } as never);
    await d.insert(m.siiCredenciales).values({ empresaId: id, rut: "76000001-0" } as never);

    // Un ajuste de inventario contabilizado, con su movimiento de stock.
    await d.update(m.periodosContables).set({ estado: "Desbloqueado" }).where(eq(m.periodosContables.empresaId, id));
    const imputables = (await d.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, id)))
      .filter((c) => c.activa && c.nivelImputable && !c.requiereAnalisisTerceros && !c.requiereCentroCosto && c.modoMoneda !== "Extranjera fija");
    const grupo = await m.crearProductoGrupo(id, crearProductoGrupoSchema.parse({ codigo: "AJ", nombre: "Ajustes", cuentaInventarioDefaultId: imputables[0]!.id }));
    const articulo = await m.crearProducto(id, crearProductoSchema.parse({ nombre: "Pieza", grupoId: grupo.id, esCompra: true, esVenta: true, esInventario: true }));
    const concepto = (await m.listarConceptosAjuste(id, "entrada"))[0]!.id;
    await m.crearAjusteStock(id, { clase: "entrada", fecha: "2026-01-10", conceptoId: concepto, lineas: [{ productoId: articulo.id, cantidad: 2, costoUnitario: 100, cuentaId: imputables[1]!.id }] }, ctx);
    // Y una revalorización de ese stock.
    await d.update(m.productosGrupos).set({ cuentaAumentoLibroMayorDefaultId: imputables[1]!.id }).where(eq(m.productosGrupos.id, grupo.id));
    await m.crearRevalorizacion(id, { fecha: "2026-01-11", lineas: [{ productoId: articulo.id, costoNuevo: 120 }] }, ctx);
    // Y ese año cerrado: copiar y borrar deben seguir funcionando.
    await d.insert(m.cierresEjercicio).values({ empresaId: id, anio: 2026, cuentaResultadoId: imputables[1]!.id, montoResultado: "0", estado: "contabilizado" } as never);
  }

  before(async () => {
    m = await import("../index");
    await m.migrarPlataforma();
    firma = (await m.crearFirmaContable({ rut: `7${sufijo}-1`, razonSocial: "Copias", planContratado: "Basico", estado: "Activa" })).id;
    await m.conFirma(firma, async () => {
      clp = (await m.db.select().from(m.monedas).where(and(isNull(m.monedas.empresaId), eq(m.monedas.codigo, "CLP"))))[0]!.id;
      plantilla = (await m.db.select().from(m.planCuentasPlantillas).limit(1))[0]!.id;
      banco = (await m.db.select().from(m.bancos).limit(1))[0]!.id;
      await m.db.insert(m.usuarios).values({ id: (ctx as { usuarioId: string }).usuarioId, nombre: "Prueba", email: "prueba@example.com" });
      empresa = await crear(1);
      await sembrar(empresa);
    });
  });

  after(async () => {
    if (!m) return;
    const { firmasContables } = m.plataforma;
    const [fila] = await m.dbPlataforma.select().from(firmasContables).where(eq(firmasContables.id, firma));
    await m.dbPlataforma.delete(firmasContables).where(eq(firmasContables.id, firma));
    await m.cerrarConexiones();
    const base = (fila as { baseDatos?: string } | undefined)?.baseDatos;
    if (!base) return;
    const servidor = new pg.Client({ connectionString: process.env.FIRMAS_DATABASE_URL });
    await servidor.connect();
    await servidor.query(`drop database if exists "${base}" with (force)`);
    await servidor.end();
  });

  test("toda tabla es de una empresa o está anotada como global", async () => {
    await m.conFirma(firma, async () => {
      const propias = await m.db.transaction(async (tx) => [...(await m.tablasDeEmpresa(tx)).keys()]);
      const todas = (await m.db.execute(sql`select tablename t from pg_tables where schemaname = 'public'`)).rows.map((f) => f.t as string);
      assert.deepEqual(todas.filter((t) => !propias.includes(t)).sort(), [...GLOBALES].sort());
    });
  });

  // Sin índice, borrar una copia con muchos datos tarda minutos: cada fila borrada recorre la tabla que la apunta.
  test("lo que apunta a una tabla con muchas filas tiene índice", async () => {
    await m.conFirma(firma, async () => {
      const sinIndice = (await m.db.execute(sql`
        select h.relname || '.' || a.attname c from pg_constraint k
        join pg_class h on h.oid = k.conrelid join pg_class p on p.oid = k.confrelid
        join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
        where k.contype = 'f' and k.connamespace = 'public'::regnamespace
          and p.relname in ('conciliaciones', 'asientos_contables', 'asientos_lineas', 'documentos_venta', 'documentos_compra', 'documentos_compra_lineas',
                            'pagos', 'terceros', 'terceros_contactos', 'cartolas', 'cartolas_movimientos', 'cheques', 'productos')
          and not exists (select 1 from pg_index i where i.indrelid = k.conrelid and i.indkey[0] = k.conkey[1])
        order by 1`)).rows.map((f) => f.c);
      assert.deepEqual(sinIndice, []);
    });
  });

  test("copia todo sin las claves del SII, no enlaza con la original y al borrarla nada cambia", async () => {
    await m.conFirma(firma, async () => {
      const antes = await foto();
      const copia = await m.copiarEmpresaDePrueba(empresa, ctx);
      const despues = await foto();
      assert.equal(copia.razonSocial, "Empresa 1 (PRUEBA)");

      // Los ids de todo lo que había: la copia no puede repetir ninguno que sea de la original.
      const deLaOriginal = new Set<string>();
      for (const [tabla, filas] of antes) {
        for (const f of filas) {
          const fila = JSON.parse(f) as { id?: string; empresa_id?: string | null };
          // También las filas hijas (sin `empresa_id`); lo global lo tiene en null o es de una tabla global.
          if (fila.id && fila.empresa_id !== null && !GLOBALES.includes(tabla)) deLaOriginal.add(fila.id);
        }
      }
      deLaOriginal.add(empresa);
      for (const [tabla, filas] of antes) {
        const copiadas = nuevas(antes, despues, tabla);
        if (GLOBALES.includes(tabla) || tabla === "sii_credenciales" || tabla === "sii_importaciones") {
          assert.equal(copiadas.length, 0, tabla);
        } else if (tabla === "bitacora_auditoria") {
          assert.equal(copiadas.length, 1, "solo el registro de la copia");
        } else {
          // La base tiene una sola empresa: se copia cada fila que no sea global.
          const propias = filas.filter((f) => (JSON.parse(f) as { empresa_id?: string | null }).empresa_id !== null);
          const esperadas = tabla === "tipos_cambio" ? 1 : propias.length;
          assert.equal(copiadas.length, esperadas, tabla);
          if (tabla !== "empresas") {
            assert.ok(!copiadas.some((f) => (f.match(UUID) ?? []).some((u) => deLaOriginal.has(u))), `${tabla} apunta a la original`);
          }
        }
      }
      for (const tabla of ["terceros_contactos", "activos_fijos_saldos", "activos_fijos_valores_periodo", "tipos_cambio"]) {
        assert.ok(nuevas(antes, despues, tabla).length > 0, tabla);
      }
      const [fila] = await m.db.select().from(m.empresas).where(eq(m.empresas.id, copia.id));
      assert.ok(esRutValido(fila!.rut));
      assert.equal(fila!.copiaDeEmpresaId, empresa);
      const [moneda] = await m.db.select().from(m.monedas).where(eq(m.monedas.id, fila!.monedaFuncionalId));
      assert.equal(moneda!.empresaId, copia.id);

      await assert.rejects(m.copiarEmpresaDePrueba(empresa, ctx), /ya tiene una copia/);
      await assert.rejects(m.copiarEmpresaDePrueba(copia.id, ctx), /ya es una copia/);
      await assert.rejects(m.eliminarEmpresaDePrueba(empresa, ctx), /Solo se puede borrar una copia/);
      await assert.rejects(m.guardarCredencialesSii(copia.id, { rut: "76000001-0", tipoFacturador: "SII Gratuito", metodoAuth: "clave", ambiente: "certificacion" } as never), /no se puede conectar al SII/);

      // La huella de la copia es la de su propia cuenta: reimportar el mismo movimiento no lo duplica.
      const [movimiento] = (await m.db.execute(sql`select m.cuenta_bancaria_id cuenta, m.huella from cartolas_movimientos m join cartolas c on c.id = m.cartola_id where c.empresa_id = ${copia.id}`)).rows as { cuenta: string; huella: string }[];
      assert.equal(movimiento!.huella, m.calcularHuella(movimiento!.cuenta, FILA));

      // La copia se usa antes de borrarla.
      const usado = (await m.crearTercero(copia.id, { rut: "77000000-7", razonSocial: "Cliente de prueba", tipoTercero: "Cliente" })).id;
      await m.db.insert(m.tercerosContactos).values({ terceroId: usado, nombre: "Nuevo" } as never);

      // Algo real que use un dato de la copia impide borrarla, y no se toca.
      const [grupo] = await m.db.insert(m.tercerosGrupos).values({ empresaId: copia.id, codigo: "G", nombre: "De la copia", aplicaA: "Cliente" } as never).returning();
      const [real] = await m.db.select().from(m.terceros).where(eq(m.terceros.empresaId, empresa)).limit(1);
      // SQL directo, para no cambiar `updated_at` de la fila real.
      await m.db.execute(sql`update terceros set grupo_id = ${grupo!.id} where id = ${real!.id}`);
      await assert.rejects(m.eliminarEmpresaDePrueba(copia.id, ctx), /otra empresa/);
      assert.equal((await m.db.select().from(m.terceros).where(eq(m.terceros.id, real!.id)))[0]!.grupoId, grupo!.id);
      await m.db.execute(sql`update terceros set grupo_id = null where id = ${real!.id}`);

      await m.eliminarEmpresaDePrueba(copia.id, ctx);
      const final = await foto();
      // Solo quedan de más los dos registros en la bitácora de la original: crear y borrar.
      const rastro = nuevas(antes, final, "bitacora_auditoria").map((f) => JSON.parse(f) as { empresa_id: string; accion: string });
      assert.deepEqual(rastro.map((r) => [r.empresa_id, r.accion]).sort(), [[empresa, "crear"], [empresa, "eliminar"]]);
      for (const [tabla, filas] of antes) {
        if (tabla !== "bitacora_auditoria") assert.deepEqual(final.get(tabla), filas, tabla);
      }
    });
  });

  test("no copia si algo apunta a otra empresa", async () => {
    await m.conFirma(firma, async () => {
      const otra = await crear(2);
      const centro = async (empresaId: string, codigo: string, centroPadreId?: string) =>
        (await m.db.insert(m.centrosCosto).values({ empresaId, codigo, nombre: codigo, centroPadreId }).returning())[0]!.id;
      const cruzado = await centro(empresa, "X", await centro(otra, "Y"));
      await assert.rejects(m.copiarEmpresaDePrueba(empresa, ctx), /apuntan a otra empresa/);
      await m.db.delete(m.centrosCosto).where(eq(m.centrosCosto.id, cruzado));
    });
  });

  test("la copia ocupa un cupo del plan, también con un alta a la vez", async () => {
    await m.conFirma(firma, async () => {
      for (let i = 3; i <= 9; i++) await crear(i);
      assert.equal(await m.contarEmpresas(m.db), 9);
      const dos = await Promise.allSettled([m.copiarEmpresaDePrueba(empresa, ctx), crear(10)]);
      assert.deepEqual(dos.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
      assert.match(String((dos.find((r) => r.status === "rejected") as PromiseRejectedResult).reason), /permite hasta 10 empresas/);
      assert.equal(await m.contarEmpresas(m.db), 10);
    });
  });
});
