/** Cierre de ejercicio y estados de período con una base real (necesita el Postgres local); sin él se omite. */
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import type { CambiarEstadoPeriodoInput } from "@erp/shared";
import { config } from "dotenv";
import { and, eq, isNull, sql } from "drizzle-orm";
import pg from "pg";

config({ path: path.resolve(import.meta.dirname, "../../../../.env"), quiet: true });
process.env.FIRMAS_PROVEEDOR = "servidor";
const disponible = !!process.env.PLATAFORMA_DATABASE_URL && !!process.env.FIRMAS_DATABASE_URL;

describe("cierre de ejercicio y períodos", { skip: !disponible && "sin Postgres local configurado" }, () => {
  const sufijo = Date.now().toString().slice(-7);
  const ctx = { usuarioId: "00000000-0000-4000-8000-000000000006", usuarioNombre: "Prueba" } as never;
  /** Un ejercicio solo se cierra cuando terminó: las pruebas cierran años por venir. */
  const HOY = "2099-01-01";
  let m: typeof import("../index");
  let firma: string;
  let empresa: string;
  let resultado: string;

  before(async () => {
    m = await import("../index");
    await m.migrarPlataforma();
    firma = (await m.crearFirmaContable({ rut: `2${sufijo}-1`, razonSocial: "Cierres", planContratado: "Basico", estado: "Activa" })).id;
    await m.conFirma(firma, async () => {
      const [clp] = await m.db.select().from(m.monedas).where(and(isNull(m.monedas.empresaId), eq(m.monedas.codigo, "CLP")));
      await m.db.insert(m.usuarios).values({ id: (ctx as { usuarioId: string }).usuarioId, nombre: "Prueba", email: "cierres@example.com" });
      const [plantilla] = await m.db.select().from(m.planCuentasPlantillas).limit(1);
      empresa = (await m.crearEmpresaConInicializacion({ rut: "76000000-0", razonSocial: "Cerrada", giro: "x", regimenTributario: "General", monedaFuncionalId: clp!.id, permiteMultimoneda: false, aplicaIfrs: false, planCuentasPlantillaId: plantilla!.id, fechaPrimerPeriodoContable: "2026-01-01", estado: "Activa" } as never, ctx)).id;
      await m.generarEjercicio(empresa, 2026);
      await m.generarEjercicio(empresa, 2027);

      // Un gasto de 2026, para que haya algo que cerrar.
      const plan = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresa));
      const imputable = (clase: string) => plan.find((c) => c.clase === clase && c.nivelImputable && c.activa)!.id;
      resultado = imputable("Patrimonio");
      const [asiento] = await m.db.insert(m.asientosContables)
        .values({ empresaId: empresa, usuarioId: (ctx as { usuarioId: string }).usuarioId, correlativo: 1, fecha: "2026-06-15", glosa: "Gasto", tipo: "manual", origen: "manual", estado: "contabilizado" } as never)
        .returning();
      const linea = (cuentaId: string, debe: string, haber: string) => ({ asientoId: asiento!.id, cuentaId, glosa: "Gasto", montoDebeOrigen: debe, montoHaberOrigen: haber, monedaOrigenId: clp!.id, tipoCambioAplicado: "1", montoDebeFuncional: debe, montoHaberFuncional: haber });
      await m.db.insert(m.asientosLineas).values([linea(imputable("Costos y Gastos"), "100", "0"), linea(imputable("Activo"), "0", "100")]);
      await m.db.insert(m.factoresCorreccionMonetaria).values({ anio: 2026, mes: 12, factorPorcentaje: "3" } as never).onConflictDoNothing();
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

  const periodo = async (anio: number, mes: number) =>
    (await m.db.select().from(m.periodosContables).where(and(eq(m.periodosContables.empresaId, empresa), eq(m.periodosContables.anio, anio), eq(m.periodosContables.mes, mes))))[0]!;
  const poner = async (anio: number, mes: number, estado: CambiarEstadoPeriodoInput["estado"]) =>
    m.cambiarEstadoPeriodo((await periodo(anio, mes)).id, empresa, { estado, motivo: "Prueba" });
  const cerrar = () => m.cerrarEjercicio(empresa, { anio: 2026, cuentaResultadoId: resultado }, ctx, { hoy: HOY });
  const reabrir = () => m.reabrirEjercicio(empresa, 2026, "Corregir", ctx);
  const ABIERTOS = ["Desbloqueado", "Bloqueado excepto ventas", "Período de cierre"] as const;

  test("con el ejercicio cerrado sus meses solo pueden estar bloqueados", async () => {
    await m.conFirma(firma, async () => {
      assert.equal((await cerrar()).resultado, -100);
      for (const mes of [3, 12]) {
        for (const estado of ABIERTOS) await assert.rejects(poner(2026, mes, estado), /ejercicio 2026 está cerrado/);
        assert.equal((await periodo(2026, mes)).estado, "Bloqueado");
      }
      // Otro año no se ve afectado.
      assert.equal((await poner(2027, 1, "Desbloqueado")).estado, "Desbloqueado");
      await poner(2027, 1, "Bloqueado");
    });
  });

  test("en un ejercicio cerrado tampoco escriben la transferencia de clase ni la corrección monetaria", async () => {
    await m.conFirma(firma, async () => {
      const inexistente = "00000000-0000-4000-8000-0000000000ff";
      await assert.rejects(m.transferirClase(inexistente, empresa, { claseId: inexistente, fecha: "2026-06-30" } as never, ctx), /está bloqueado/);
      await assert.rejects(m.aplicarCorreccionMonetaria(empresa, { anio: 2026, modo: "real" } as never, ctx), /está bloqueado/);
      assert.equal((await m.db.select().from(m.activosFijosDocumentos).where(eq(m.activosFijosDocumentos.empresaId, empresa))).length, 0);
    });
  });

  test("al reabrir el ejercicio los meses se pueden abrir de nuevo", async () => {
    await m.conFirma(firma, async () => {
      await reabrir();
      for (const estado of ABIERTOS) assert.equal((await poner(2026, 12, estado)).estado, estado);
      await assert.rejects(cerrar(), /sin bloquear/);
      await poner(2026, 12, "Bloqueado");
    });
  });

  test("tras cerrar, reabrir y volver a cerrar, los informes siguen mostrando el resultado del año", async () => {
    await m.conFirma(firma, async () => {
      const revisar = async (cerrado: boolean) => {
        const er = await m.estadoResultados(empresa, "2026-01-01", "2026-12-31");
        assert.equal(er.resultado, -100);
        assert.ok(er.gastos.filas.length > 0);
        // Un rango de dos años tampoco pierde el año cerrado.
        assert.equal((await m.estadoResultados(empresa, "2026-01-01", "2027-12-31")).resultado, -100);
        // La pantalla del cierre muestra lo mismo, cerrado o no.
        const pantalla = await m.estadoCierreEjercicio(empresa, 2026, undefined, HOY);
        assert.equal(pantalla.resultado, -100);
        assert.equal(pantalla.totalGastos, 100);
        assert.equal(pantalla.lineas.length, 1);

        const alCierre = await m.balanceOchoColumnas(empresa, "2026-12-31");
        assert.equal(alCierre.resultadoEjercicio, -100);
        assert.deepEqual(Object.values(alCierre.cuadra), [true, true, true, true]);
        // La cuenta de resultado acumulado recién aparece movida al año siguiente.
        const de = (b: typeof alCierre) => b.filas.find((f) => f.cuentaId === resultado);
        assert.equal(de(alCierre), undefined);
        const anioSiguiente = await m.balanceOchoColumnas(empresa, "2027-01-01");
        const despues = de(anioSiguiente);
        assert.equal(despues ? despues.deudor - despues.acreedor : 0, cerrado ? 100 : 0);
        // Sin cerrar 2026, su pérdida aparece en una línea propia y el balance igual cuadra.
        assert.deepEqual(Object.values(anioSiguiente.cuadra), [true, true, true, true]);
        assert.equal(anioSiguiente.resultadoEjercicio, 0);
        const anteriores = anioSiguiente.filas.find((f) => f.cuentaId === null);
        assert.deepEqual(anteriores && [anteriores.deudor, anteriores.activo, anteriores.perdida], cerrado ? undefined : [100, 100, 0]);
        assert.ok(alCierre.filas.every((f) => f.cuentaId !== null));
      };

      await cerrar();
      await revisar(true);
      await reabrir();
      await revisar(false);
      await cerrar();
      await revisar(true);
      await reabrir();

      // Dos años después la pérdida de 2026 sigue ahí; y un gasto del 1 de enero es del año nuevo.
      const anteriores = async (hasta: string) => {
        const b = await m.balanceOchoColumnas(empresa, hasta);
        assert.deepEqual(Object.values(b.cuadra), [true, true, true, true]);
        return { arrastre: b.filas.find((f) => f.cuentaId === null)?.deudor, delAnio: b.resultadoEjercicio };
      };
      assert.deepEqual(await anteriores("2028-06-30"), { arrastre: 100, delAnio: 0 });
      const [gasto] = await m.db.select().from(m.asientosContables).where(and(eq(m.asientosContables.empresaId, empresa), eq(m.asientosContables.glosa, "Gasto")));
      const lineas = await m.db.select().from(m.asientosLineas).where(eq(m.asientosLineas.asientoId, gasto!.id));
      const nuevo = await asentar("2027-01-01");
      await m.db.insert(m.asientosLineas).values(lineas.map(({ id: _i, ...l }) => ({ ...l, asientoId: nuevo.id })));
      assert.deepEqual(await anteriores("2027-01-01"), { arrastre: 100, delAnio: -100 });
      assert.deepEqual(await anteriores("2028-06-30"), { arrastre: 200, delAnio: 0 });
      await m.db.delete(m.asientosLineas).where(eq(m.asientosLineas.asientoId, nuevo.id));
      await m.db.delete(m.asientosContables).where(eq(m.asientosContables.id, nuevo.id));
    });
  });

  /** Hasta que otra conexión esté detenida esperando un bloqueo de aviso. */
  const hastaQueEspere = async () => {
    for (let i = 0; i < 200; i++) {
      const [{ n }] = (await m.db.execute(sql`select count(*)::int n from pg_locks l join pg_database d on d.oid = l.database where d.datname = current_database() and l.locktype = 'advisory' and not l.granted`)).rows as [{ n: number }];
      if (n > 0) return;
      await new Promise((listo) => setTimeout(listo, 25));
    }
    throw new Error("Nadie quedó esperando el bloqueo.");
  };

  let numero = 100;
  /** Un asiento sin líneas: basta para probar la regla de la base. */
  const asentar = (fecha: string, estado: "contabilizado" | "borrador" = "contabilizado") =>
    m.db.transaction(async (tx) => (await tx.insert(m.asientosContables)
      .values({ empresaId: empresa, usuarioId: (ctx as { usuarioId: string }).usuarioId, correlativo: estado === "borrador" ? null : ++numero, fecha, glosa: "Directo", tipo: "manual", origen: "manual", estado } as never)
      .returning())[0]!);

  // Necesitan dos conexiones: una tiene tomado el bloqueo mientras la otra espera.
  const mientras = async (cambio: (tx: Parameters<Parameters<typeof m.db.transaction>[0]>[0]) => Promise<unknown>, operacion: () => Promise<unknown>, error: RegExp) => {
    let intento!: Promise<unknown>;
    await m.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`operaciones:${empresa}`}, 0))`);
      intento = assert.rejects(operacion(), error);
      await hastaQueEspere();
      await cambio(tx);
    });
    await intento;
  };

  test("el cierre espera a quien está abriendo un mes", { skip: process.env.FIRMAS_DB_POOL_MAX === "1" }, async () => {
    await m.conFirma(firma, async () => {
      const diciembre = await periodo(2026, 12);
      await mientras((tx) => tx.update(m.periodosContables).set({ estado: "Desbloqueado" }).where(eq(m.periodosContables.id, diciembre.id)), cerrar, /sin bloquear/);
      await m.db.update(m.periodosContables).set({ estado: "Bloqueado" }).where(eq(m.periodosContables.id, diciembre.id));
    });
  });

  test("abrir un mes espera a quien está cerrando el año", { skip: process.env.FIRMAS_DB_POOL_MAX === "1" }, async () => {
    await m.conFirma(firma, async () => {
      // La fila del cierre reabierto vuelve a quedar vigente, como al terminar un cierre.
      await mientras((tx) => tx.update(m.cierresEjercicio).set({ estado: "contabilizado" }).where(eq(m.cierresEjercicio.empresaId, empresa)), () => poner(2026, 12, "Desbloqueado"), /está cerrado/);
    });
  });

  test("la base no admite asientos en un ejercicio cerrado, los escriba quien los escriba", async () => {
    await m.conFirma(firma, async () => {
      // El cierre quedó vigente en la prueba anterior o se vuelve a hacer aquí.
      const [cierre] = await m.db.select().from(m.cierresEjercicio).where(eq(m.cierresEjercicio.empresaId, empresa));
      if (cierre!.estado !== "contabilizado") await cerrar();
      await assert.rejects(asentar("2026-06-30"), (e: Error) => e.message.startsWith("El ejercicio 2026 está cerrado"));
      const borrador = await asentar("2026-06-30", "borrador");
      await assert.rejects(m.db.transaction((tx) => tx.update(m.asientosContables).set({ estado: "contabilizado", correlativo: 99 }).where(eq(m.asientosContables.id, borrador.id))), /está cerrado/);
      // Ni moviendo hacia adentro o hacia afuera uno de otro año.
      const otro = await asentar("2027-03-01");
      const mover = (id: string, fecha: string) => m.db.transaction((tx) => tx.update(m.asientosContables).set({ fecha }).where(eq(m.asientosContables.id, id)));
      await assert.rejects(mover(otro.id, "2026-12-31"), /está cerrado/);
      const [viejo] = await m.db.select().from(m.asientosContables).where(and(eq(m.asientosContables.empresaId, empresa), eq(m.asientosContables.glosa, "Gasto")));
      await assert.rejects(mover(viejo!.id, "2027-03-01"), /está cerrado/);
      // Reabierto, vuelve a admitir; y se puede cerrar otra vez.
      await reabrir();
      await asentar("2026-06-30", "borrador");
      await cerrar();
    });
  });

  test("un año posterior cerrado impide reabrir, aunque falte uno entre medio", async () => {
    await m.conFirma(firma, async () => {
      const [cierre] = await m.db.select().from(m.cierresEjercicio).where(eq(m.cierresEjercicio.empresaId, empresa));
      await m.db.insert(m.cierresEjercicio).values({ empresaId: empresa, anio: 2028, cuentaResultadoId: cierre!.cuentaResultadoId, montoResultado: "0", estado: "contabilizado" } as never);
      await assert.rejects(reabrir(), /Reabre primero el ejercicio 2028/);
      await m.db.delete(m.cierresEjercicio).where(and(eq(m.cierresEjercicio.empresaId, empresa), eq(m.cierresEjercicio.anio, 2028)));
    });
  });

  test("un asiento espera a quien está cerrando su año", { skip: process.env.FIRMAS_DB_POOL_MAX === "1" }, async () => {
    await m.conFirma(firma, async () => {
      await reabrir();
      let intento!: Promise<unknown>;
      await m.db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(bloqueo_cierre(${empresa}::uuid, 2026))`);
        intento = assert.rejects(asentar("2026-06-30"), /está cerrado/);
        await hastaQueEspere();
        await tx.update(m.cierresEjercicio).set({ estado: "contabilizado" }).where(eq(m.cierresEjercicio.empresaId, empresa));
      });
      await intento;
    });
  });

  test("el cierre espera a los asientos del año que se están registrando", { skip: process.env.FIRMAS_DB_POOL_MAX === "1" }, async () => {
    await m.conFirma(firma, async () => {
      await reabrir();
      const antes = (await m.estadoCierreEjercicio(empresa, 2026, undefined, HOY)).resultado;
      let cierre!: ReturnType<typeof cerrar>;
      await m.db.transaction(async (tx) => {
        const [gasto] = await tx.select().from(m.asientosContables).where(and(eq(m.asientosContables.empresaId, empresa), eq(m.asientosContables.glosa, "Gasto")));
        const lineas = await tx.select().from(m.asientosLineas).where(eq(m.asientosLineas.asientoId, gasto!.id));
        // Otro gasto igual, que todavía no confirma cuando parte el cierre.
        const [nuevo] = await tx.insert(m.asientosContables)
          .values({ empresaId: empresa, usuarioId: (ctx as { usuarioId: string }).usuarioId, correlativo: 500, fecha: "2026-07-01", glosa: "Gasto tardío", tipo: "manual", origen: "manual", estado: "contabilizado" } as never)
          .returning();
        await tx.insert(m.asientosLineas).values(lineas.map(({ id: _i, ...l }) => ({ ...l, asientoId: nuevo!.id })));
        cierre = cerrar();
        await hastaQueEspere();
      });
      assert.equal((await cierre).resultado, antes - 100);
    });
  });

  // Con una sola conexión en el pool, leer con `db` dentro de la transacción la dejaría colgada.
  test("la transferencia de clase y la baja de un activo con dos libros leen con su misma transacción", async () => {
    await m.conFirma(firma, async () => {
      await m.db.update(m.empresas).set({ aplicaIfrs: true }).where(eq(m.empresas.id, empresa));
      await poner(2027, 3, "Desbloqueado");
      const plan = (await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresa))).filter((c) => c.nivelImputable && c.activa);
      const [a, b, c] = plan.filter((x) => x.clase === "Activo");
      const clase = async (codigo: string, ctaActivo: string) => {
        const creada = await m.crearClaseActivoFijo(empresa, { codigo, nombre: codigo, tipoActivo: "Tangible", activa: true });
        for (const libro of ["Tributario", "IFRS"] as const) {
          await m.guardarCuentasClase(creada.id, empresa, { libro, ctaActivo, ctaDepAcumulada: b!.id, ctaCompensacionCapitalizacion: c!.id, ctaValorLibroBaja: c!.id, ctaUtilidadBaja: c!.id, ctaPerdidaBaja: c!.id });
        }
        return creada.id;
      };
      const origen = await clase("MAQ", a!.id);
      const destino = await clase("VEH", c!.id);
      const valoracion = (libro: "Tributario" | "IFRS") => ({ libro, metodoDep: "Lineal" as const, reglaInicio: "Mes siguiente" as const, reglaBaja: "Hasta mes anterior" as const, fechaInicioDep: "2027-03-01", vidaUtilMeses: 36, valorResidual: 0, regimenDepreciacion: "Normal" as const });
      const activo = await m.crearActivoFijo(empresa, { descripcion: "Torno", claseId: origen, valoraciones: [valoracion("Tributario"), valoracion("IFRS")] }, ctx);
      await m.capitalizarActivo(activo.id, empresa, { fecha: "2027-03-05", lineas: [{ libro: "Tributario", importe: 900 }, { libro: "IFRS", importe: 900 }] }, ctx);
      await m.transferirClase(activo.id, empresa, { fecha: "2027-03-10", claseId: destino }, ctx);
      await m.bajaActivo(activo.id, empresa, { fecha: "2027-03-20", tipo: "Castigo", porcentaje: 100 }, ctx);
      const [fin] = await m.db.select().from(m.activosFijos).where(eq(m.activosFijos.id, activo.id));
      assert.equal(fin!.estado, "Dado de baja");
    });
  });

  test("el cierre deja las cuentas en cero, con fracciones antiguas, y queda en moneda funcional", async () => {
    await m.conFirma(firma, async () => {
      if ((await m.estadoCierreEjercicio(empresa, 2026, undefined, HOY)).cierre?.estado !== "contabilizado") await cerrar();
      const [empresaFila] = await m.db.select().from(m.empresas).where(eq(m.empresas.id, empresa));
      const [usd] = await m.db.select().from(m.monedas).where(and(isNull(m.monedas.empresaId), eq(m.monedas.codigo, "USD")));
      const plan = await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresa));
      const imputable = (clase: string) => plan.find((c) => c.clase === clase && c.nivelImputable && c.activa)!.id;
      const [asiento] = await m.db.insert(m.asientosContables)
        .values({ empresaId: empresa, usuarioId: (ctx as { usuarioId: string }).usuarioId, correlativo: 900, fecha: "2027-03-02", glosa: "Venta en dólares", tipo: "manual", origen: "manual", estado: "contabilizado" } as never)
        .returning();
      const linea = (cuentaId: string, debe: string, haber: string) => ({ asientoId: asiento!.id, cuentaId, glosa: "Venta", montoDebeOrigen: debe === "0" ? "0" : "100.33", montoHaberOrigen: haber === "0" ? "0" : "100.33", monedaOrigenId: usd!.id, tipoCambioAplicado: "900.55", montoDebeFuncional: debe, montoHaberFuncional: haber });
      // Y un ingreso con saldo al revés (devoluciones), que se cierra sin montos negativos.
      const ingresos = plan.filter((c) => c.clase === "Ingresos" && c.nivelImputable && c.activa);
      await m.db.insert(m.asientosLineas).values([
        linea(imputable("Activo"), "90352.1815", "0"), linea(imputable("Ingresos"), "0", "90352.1815"),
        linea(ingresos[1]!.id, "500", "0"), linea(imputable("Activo"), "0", "500"),
      ]);
      await m.db.update(m.periodosContables).set({ estado: "Bloqueado" }).where(and(eq(m.periodosContables.empresaId, empresa), eq(m.periodosContables.anio, 2027)));
      const cierre = await m.cerrarEjercicio(empresa, { anio: 2027, cuentaResultadoId: resultado }, ctx, { hoy: HOY });
      const [fila] = await m.db.select().from(m.cierresEjercicio).where(eq(m.cierresEjercicio.id, cierre.cierre.id));
      const lineas = await m.db.select().from(m.asientosLineas).where(eq(m.asientosLineas.asientoId, fila!.asientoId!));
      assert.ok(lineas.every((l) => l.monedaOrigenId === empresaFila!.monedaFuncionalId));
      assert.ok(lineas.every((l) => Number(l.montoDebeFuncional) >= 0 && Number(l.montoHaberFuncional) >= 0));
      assert.equal(Number(lineas.find((l) => l.cuentaId === ingresos[1]!.id)!.montoHaberFuncional), 500);
      const saldoIngresos = await m.db.execute(sql`select coalesce(sum(l.monto_haber_funcional - l.monto_debe_funcional), 0) as total
        from asientos_lineas l join asientos_contables a on a.id = l.asiento_id
        where a.empresa_id = ${empresa} and l.cuenta_id = ${imputable("Ingresos")} and a.fecha between '2027-01-01' and '2027-12-31'`);
      assert.equal(Number(saldoIngresos.rows[0]!.total), 0);
    });
  });

  test("un año sin movimientos de resultado se cierra sin asiento y no frena a los siguientes", async () => {
    await m.conFirma(firma, async () => {
      // Las pruebas anteriores los dejan cerrados; corriendo esta sola, se cierran aquí.
      for (const anio of [2026, 2027]) {
        if ((await m.estadoCierreEjercicio(empresa, anio, undefined, HOY)).cierre?.estado === "contabilizado") continue;
        await m.db.update(m.periodosContables).set({ estado: "Bloqueado" }).where(and(eq(m.periodosContables.empresaId, empresa), eq(m.periodosContables.anio, anio)));
        await m.cerrarEjercicio(empresa, { anio, cuentaResultadoId: resultado }, ctx, { hoy: HOY });
      }
      await m.generarEjercicio(empresa, 2028);
      await m.generarEjercicio(empresa, 2029);
      await m.db.update(m.periodosContables).set({ estado: "Bloqueado" }).where(and(eq(m.periodosContables.empresaId, empresa), eq(m.periodosContables.anio, 2028)));
      const bloqueosDe2029 = async () => (await m.estadoCierreEjercicio(empresa, 2029, undefined, HOY)).bloqueos.filter((b) => b.includes("2028"));
      assert.equal((await bloqueosDe2029()).length, 1);

      const asientosDe2028 = async () => (await m.db.select().from(m.asientosContables).where(and(eq(m.asientosContables.empresaId, empresa), eq(m.asientosContables.anio, 2028)))).length;
      const cerrar2028 = () => m.cerrarEjercicio(empresa, { anio: 2028, cuentaResultadoId: resultado }, ctx, { hoy: HOY });
      const cierre = await cerrar2028();
      assert.equal(cierre.resultado, 0);
      assert.equal(cierre.correlativoAsiento, null);
      assert.equal(cierre.cierre.asientoId, null);
      assert.equal(await asientosDe2028(), 0);
      assert.deepEqual(await bloqueosDe2029(), []);
      await assert.rejects(asentar("2028-06-30"), /está cerrado/);
      await assert.rejects(cerrar2028(), /ya está cerrado/);

      const reabierto = await m.reabrirEjercicio(empresa, 2028, "Corregir", ctx);
      assert.equal(reabierto.estado, "anulado");
      assert.equal(reabierto.asientoReversaId, null);
      assert.equal(await asientosDe2028(), 0);
      await assert.rejects(m.reabrirEjercicio(empresa, 2028, "Corregir", ctx), /no está cerrado/);

      // Reabierto admite un gasto; entonces el cierre sí lleva asiento, y la reapertura reversa.
      const [gasto] = await m.db.select().from(m.asientosContables).where(and(eq(m.asientosContables.empresaId, empresa), eq(m.asientosContables.glosa, "Gasto")));
      const lineas = await m.db.select().from(m.asientosLineas).where(eq(m.asientosLineas.asientoId, gasto!.id));
      const tardio = await asentar("2028-06-30");
      await m.db.insert(m.asientosLineas).values(lineas.map(({ id: _i, ...l }) => ({ ...l, asientoId: tardio.id })));
      const conAsiento = await cerrar2028();
      assert.equal(conAsiento.resultado, -100);
      assert.ok(conAsiento.cierre.asientoId);
      assert.ok((await m.reabrirEjercicio(empresa, 2028, "Corregir", ctx)).asientoReversaId);
      assert.equal(await asientosDe2028(), 3);
      await cerrar2028();

      await m.db.update(m.periodosContables).set({ estado: "Bloqueado" }).where(and(eq(m.periodosContables.empresaId, empresa), eq(m.periodosContables.anio, 2029)));
      await m.cerrarEjercicio(empresa, { anio: 2029, cuentaResultadoId: resultado }, ctx, { hoy: HOY });
    });
  });

  test("con IFRS, cada informe muestra un solo libro más lo que vale para ambos", async () => {
    await m.conFirma(firma, async () => {
      await m.db.update(m.empresas).set({ aplicaIfrs: true }).where(eq(m.empresas.id, empresa));
      const plan = (await m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresa))).filter((c) => c.nivelImputable && c.activa);
      const cuenta = (clase: string) => plan.find((c) => c.clase === clase)!.id;
      const [activo, gasto, ingreso] = [cuenta("Activo"), cuenta("Costos y Gastos"), cuenta("Ingresos")];
      const [fila] = await m.db.select().from(m.empresas).where(eq(m.empresas.id, empresa));
      const asentarEnLibro = async (libro: string, alDebe: string, alHaber: string, monto: number) => {
        const [a] = await m.db.insert(m.asientosContables)
          .values({ empresaId: empresa, usuarioId: (ctx as { usuarioId: string }).usuarioId, correlativo: ++numero, fecha: "2030-03-01", glosa: libro, tipo: "manual", origen: "manual", estado: "contabilizado", libro } as never)
          .returning();
        const linea = (cuentaId: string, debe: number, haber: number) => ({ asientoId: a!.id, cuentaId, montoDebeOrigen: String(debe), montoHaberOrigen: String(haber), monedaOrigenId: fila!.monedaFuncionalId!, tipoCambioAplicado: "1", montoDebeFuncional: String(debe), montoHaberFuncional: String(haber) });
        await m.db.insert(m.asientosLineas).values([linea(alDebe, monto, 0), linea(alHaber, 0, monto)]);
      };
      const arrastre = async (libro: "Tributario" | "IFRS") => {
        const b = await m.balanceOchoColumnas(empresa, "2031-01-01", libro);
        assert.deepEqual(Object.values(b.cuadra), [true, true, true, true]);
        const linea = b.filas.find((x) => x.cuentaId === null);
        // El plan de cuentas cuadra igual, e informa el mismo monto que el balance pone aparte.
        const plan = await m.saldosDelPlan(empresa, "2031-01-01", libro);
        assert.equal(plan.descuadre, 0);
        return { linea: linea ? linea.deudor - linea.acreedor : 0, plan: plan.sinCerrar };
      };
      const ambos = async () => [await arrastre("Tributario"), await arrastre("IFRS")] as const;
      const [baseTrib, baseIfrs] = await ambos();
      // La misma depreciación, distinta en cada libro, y una venta que vale para los dos.
      await asentarEnLibro("Tributario", gasto, activo, 100);
      await asentarEnLibro("IFRS", gasto, activo, 80);
      await asentarEnLibro("Ambos", activo, ingreso, 50);

      for (const [libro, costo, otro] of [["Tributario", 100, "IFRS"], ["IFRS", 80, "Tributario"]] as const) {
        const er = await m.estadoResultados(empresa, "2030-01-01", "2030-12-31", libro);
        assert.deepEqual([er.gastos.total, er.ingresos.total], [costo, 50]);

        const b = await m.balanceOchoColumnas(empresa, "2030-12-31", libro);
        assert.equal(b.resultadoEjercicio, 50 - costo);
        assert.deepEqual(Object.values(b.cuadra), [true, true, true, true]);

        const { saldos } = await m.saldosDelPlan(empresa, "2030-12-31", libro);
        assert.equal(saldos[gasto], costo);

        const mayor = (await m.movimientosCuenta(empresa, gasto, "2030-01-01", "2030-12-31", libro))!;
        assert.deepEqual(mayor.movimientos.map((x) => x.glosaAsiento).filter((g) => g === otro), []);
        assert.equal(mayor.saldoFinal, costo);
        // El saldo inicial del activo arrastra solo lo de su libro.
        const inicial = async (desde: string) => (await m.movimientosCuenta(empresa, activo, desde, "2030-12-31", libro))!.saldoInicial;
        assert.equal((await inicial("2030-04-01")) - (await inicial("2030-01-01")), 50 - costo);
      }
      // Sin indicar libro se muestra el tributario.
      assert.equal((await m.estadoResultados(empresa, "2030-01-01", "2030-12-31")).gastos.total, 100);

      // Sin cerrar, a cada libro se le suma su propia pérdida del año.
      const sinCerrar = [{ linea: baseTrib.linea + 50, plan: baseTrib.plan + 50 }, { linea: baseIfrs.linea + 30, plan: baseIfrs.plan + 30 }];
      const cerrado = [baseTrib, baseIfrs];
      assert.deepEqual(await ambos(), sinCerrar);

      await m.generarEjercicio(empresa, 2030);
      await m.db.update(m.periodosContables).set({ estado: "Bloqueado" }).where(and(eq(m.periodosContables.empresaId, empresa), eq(m.periodosContables.anio, 2030)));
      const cerrar2030 = () => m.cerrarEjercicio(empresa, { anio: 2030, cuentaResultadoId: resultado }, ctx, { hoy: HOY });
      const cierre = await cerrar2030();
      assert.equal(cierre.resultado, -50);
      const deCierre = async (origen: string) => (await m.db.select().from(m.asientosContables)
        .where(and(eq(m.asientosContables.empresaId, empresa), eq(m.asientosContables.anio, 2030), eq(m.asientosContables.origen, origen)))
        .orderBy(m.asientosContables.correlativo)).map((a) => a.libro);
      assert.deepEqual(await deCierre("cierre de ejercicio"), ["Ambos", "Tributario", "IFRS"]);
      assert.deepEqual(await ambos(), cerrado);
      // Un cierre antiguo (un solo asiento, sin enlazar) de un año con libros distintos se avisa.
      assert.ok(!(await m.ejerciciosSinSepararPorLibro(empresa)).includes(2030));
      const principal = (await m.obtenerCierreConAsiento(empresa, 2030)).asientos[0]!.asientoId;
      const enlace = async (documentoOrigenId: string | null) => m.db.update(m.asientosContables).set({ documentoOrigenId }).where(eq(m.asientosContables.id, principal));
      await enlace(null);
      assert.ok((await m.ejerciciosSinSepararPorLibro(empresa)).includes(2030));
      await enlace(cierre.cierre.id);
      // El mapa de relaciones llega a los tres asientos del cierre.
      const mapa = (await m.obtenerMapaRelaciones(empresa, "cierres_ejercicio", cierre.cierre.id))!;
      assert.equal(mapa.nodos.filter((n) => n.tabla === "asientos_contables").length, 3);
      const pantalla = await m.obtenerCierreConAsiento(empresa, 2030);
      assert.deepEqual([pantalla.resultado, pantalla.resultadoIfrs, pantalla.asientos.length, pantalla.reversas.length], [-50, -30, 3, 0]);

      await m.reabrirEjercicio(empresa, 2030, "Corregir", ctx);
      assert.deepEqual(await deCierre("reapertura de ejercicio"), ["Ambos", "Tributario", "IFRS"]);
      assert.deepEqual(await ambos(), sinCerrar);
      assert.equal((await m.obtenerCierreConAsiento(empresa, 2030)).reversas.length, 3);

      // Al volver a cerrar, los asientos del intento anterior no se cuentan como del cierre vigente.
      await cerrar2030();
      assert.deepEqual(await ambos(), cerrado);
      assert.equal((await m.obtenerCierreConAsiento(empresa, 2030)).asientos.length, 3);
      await m.reabrirEjercicio(empresa, 2030, "Corregir", ctx);
      assert.equal((await deCierre("reapertura de ejercicio")).length, 6);
      assert.deepEqual(await ambos(), sinCerrar);
    });
  });

  test("un cierre hecho con un solo asiento, sin enlazarlo, se reabre igual", async () => {
    await m.conFirma(firma, async () => {
      await m.db.update(m.empresas).set({ aplicaIfrs: false }).where(eq(m.empresas.id, empresa));
      await m.generarEjercicio(empresa, 2032);
      const gasto = async () => (await m.saldosDelPlan(empresa, "2032-12-31")).saldos;
      const [viejo] = await m.db.select().from(m.asientosContables).where(and(eq(m.asientosContables.empresaId, empresa), eq(m.asientosContables.glosa, "Gasto")));
      const lineas = await m.db.select().from(m.asientosLineas).where(eq(m.asientosLineas.asientoId, viejo!.id));
      const nuevo = await asentar("2032-06-30");
      await m.db.insert(m.asientosLineas).values(lineas.map(({ id: _i, ...l }) => ({ ...l, asientoId: nuevo.id })));
      const cerrarAnio = async (anio: number) => {
        await m.db.update(m.periodosContables).set({ estado: "Bloqueado" }).where(and(eq(m.periodosContables.empresaId, empresa), eq(m.periodosContables.anio, anio)));
        await m.cerrarEjercicio(empresa, { anio, cuentaResultadoId: resultado }, ctx, { hoy: HOY });
      };
      // Los años intermedios, para poder cerrar 2032.
      await cerrarAnio(2030);
      await m.generarEjercicio(empresa, 2031);
      await cerrarAnio(2031);
      const antes = await gasto();
      await cerrarAnio(2032);
      assert.notDeepEqual(await gasto(), antes);
      const { asientos } = await m.obtenerCierreConAsiento(empresa, 2032);
      assert.equal(asientos.length, 1);
      await m.db.update(m.asientosContables).set({ documentoOrigenId: null }).where(eq(m.asientosContables.id, asientos[0]!.asientoId));
      await m.reabrirEjercicio(empresa, 2032, "Corregir", ctx);
      assert.deepEqual(await gasto(), antes);
    });
  });

  test("el mayor de una cuenta de resultado parte de cero cada año dentro del rango", async () => {
    await m.conFirma(firma, async () => {
      const [viejo] = await m.db.select().from(m.asientosContables).where(and(eq(m.asientosContables.empresaId, empresa), eq(m.asientosContables.glosa, "Gasto")));
      const lineas = await m.db.select().from(m.asientosLineas).where(eq(m.asientosLineas.asientoId, viejo!.id));
      const gasto = lineas.find((l) => Number(l.montoDebeFuncional) > 0)!.cuentaId;
      for (const anio of [2040, 2041]) {
        const a = await asentar(`${anio}-03-01`);
        await m.db.insert(m.asientosLineas).values(lineas.map(({ id: _i, ...l }) => ({ ...l, asientoId: a.id })));
      }
      const mayor = (await m.movimientosCuenta(empresa, gasto, "2040-01-01", "2041-12-31"))!;
      assert.deepEqual(mayor.movimientos.map((x) => x.acumulado), [100, 100]);
      assert.deepEqual([mayor.totalDebe, mayor.saldoFinal], [200, 100]);
      // Sin movimientos en el año de término, el saldo es cero, como en el plan de cuentas.
      assert.equal((await m.movimientosCuenta(empresa, gasto, "2040-01-01", "2042-06-30"))!.saldoFinal, 0);
      // Una cuenta de balance sigue acumulando.
      const activo = lineas.find((l) => Number(l.montoHaberFuncional) > 0)!.cuentaId;
      const deBalance = (await m.movimientosCuenta(empresa, activo, "2040-01-01", "2041-12-31"))!;
      assert.equal(deBalance.movimientos[1]!.acumulado, deBalance.movimientos[0]!.acumulado - 100);
    });
  });

  test("un ejercicio no se cierra antes de que termine", async () => {
    await m.conFirma(firma, async () => {
      const aviso = (hoy: string) => m.estadoCierreEjercicio(empresa, 2040, undefined, hoy).then((e) => e.bloqueos.filter((b) => b.includes("aún no termina")));
      assert.equal((await aviso("2040-01-01")).length, 1);
      assert.match((await aviso("2040-12-31"))[0]!, /desde el 1 de enero de 2041/);
      assert.equal((await aviso("2041-01-01")).length, 0);
      const deActivos = (hoy: string) => m.estadoCierreActivoFijo(empresa, "Tributario", 2040, hoy).then((e) => e.bloqueos.filter((b) => b.includes("aún no termina")).length);
      assert.deepEqual([await deActivos("2040-12-31"), await deActivos("2041-01-01")], [1, 0]);
    });
  });
});
