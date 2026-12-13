/** Carga inicial de maestros con una base real (necesita el Postgres local); sin él se omite. */
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { calcularDigitoVerificador, formatearRut, type FilaCarga, type MaestroCarga } from "@erp/shared";
import { config } from "dotenv";
import { and, eq, isNull } from "drizzle-orm";
import pg from "pg";

config({ path: path.resolve(import.meta.dirname, "../../../../.env"), quiet: true });
process.env.FIRMAS_PROVEEDOR = "servidor";
const disponible = !!process.env.PLATAFORMA_DATABASE_URL && !!process.env.FIRMAS_DATABASE_URL;

const rut = (cuerpo: number) => `${cuerpo}-${calcularDigitoVerificador(String(cuerpo))}`;

describe("carga inicial de maestros", { skip: !disponible && "sin Postgres local configurado" }, () => {
  const sufijo = Date.now().toString().slice(-7);
  const ctx = { usuarioId: "00000000-0000-4000-8000-000000000007", usuarioNombre: "Prueba" };
  let m: typeof import("../index");
  let firma: string;
  let empresa: string;

  before(async () => {
    m = await import("../index");
    await m.migrarPlataforma();
    firma = (await m.crearFirmaContable({ rut: `3${sufijo}-1`, razonSocial: "Cargas", planContratado: "Basico", estado: "Activa" })).id;
    await m.conFirma(firma, async () => {
      const [clp] = await m.db.select().from(m.monedas).where(and(isNull(m.monedas.empresaId), eq(m.monedas.codigo, "CLP")));
      await m.db.insert(m.usuarios).values({ id: ctx.usuarioId, nombre: "Prueba", email: "cargas@example.com" });
      const [plantilla] = await m.db.select().from(m.planCuentasPlantillas).limit(1);
      empresa = (await m.crearEmpresaConInicializacion({ rut: "76000000-0", razonSocial: "Nueva", giro: "x", regimenTributario: "General", monedaFuncionalId: clp!.id, permiteMultimoneda: false, aplicaIfrs: false, planCuentasPlantillaId: plantilla!.id, fechaPrimerPeriodoContable: "2026-01-01", estado: "Activa" } as never, ctx as never)).id;
      await m.crearProductoGrupo(empresa, { nombre: "Mercadería" });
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

  /** Filas numeradas como en Excel: la primera con datos es la 2. */
  const filas = (...valores: Record<string, string>[]): FilaCarga[] => valores.map((v, i) => ({ fila: i + 2, valores: v }));
  const cargar = (maestro: MaestroCarga, datos: FilaCarga[], confirmar = true) => m.cargarMaestro(empresa, maestro, datos, confirmar, ctx as never);
  const cuentas = () => m.db.select().from(m.planCuentas).where(eq(m.planCuentas.empresaId, empresa));
  const socios = () => m.db.select().from(m.terceros).where(eq(m.terceros.empresaId, empresa));
  const articulos = () => m.db.select().from(m.productos).where(eq(m.productos.empresaId, empresa));

  test("las cuentas cuelgan de su código padre aunque el archivo venga desordenado", async () => {
    await m.conFirma(firma, async () => {
      const plan = await cuentas();
      // Una cuenta de nivel 2: admite dos niveles más.
      const base = plan.find((c) => c.clase === "Activo" && c.codigoCuenta.split(".").length === 2)!;
      const codigo = `${base.codigoCuenta}.90`;
      const datos = filas({ codigo: `${codigo}.1`, nombre: "Hija" }, { codigo, nombre: "Grupo nuevo", imputable: "no" });

      const revision = await cargar("cuentas", datos, false);
      assert.deepEqual([revision.nuevas, revision.errores, revision.grabado], [2, [], false]);
      assert.equal((await cuentas()).length, plan.length);

      assert.equal((await cargar("cuentas", datos)).grabado, true);
      const despues = await cuentas();
      const padre = despues.find((c) => c.codigoCuenta === codigo)!;
      const hija = despues.find((c) => c.codigoCuenta === `${codigo}.1`)!;
      assert.deepEqual([padre.cuentaPadreId, padre.nivelImputable, padre.clase], [base.id, false, "Activo"]);
      assert.deepEqual([hija.cuentaPadreId, hija.nivelImputable, hija.naturaleza], [padre.id, true, base.naturaleza]);

      const otra = await cargar("cuentas", datos);
      assert.deepEqual([otra.nuevas, otra.omitidas.length, otra.grabado], [0, 2, false]);
    });
  });

  test("una fila mala deja la carga entera sin grabar", async () => {
    await m.conFirma(firma, async () => {
      const antes = (await cuentas()).length;
      const base = (await cuentas()).find((c) => c.clase === "Activo" && c.codigoCuenta.split(".").length === 2)!;
      const r = await cargar("cuentas", filas(
        { codigo: `${base.codigoCuenta}.91`, nombre: "Buena" },
        { codigo: "9", nombre: "Otra raíz" },
        { codigo: "8.8.8", nombre: "Huérfana" },
        { codigo: `${base.codigoCuenta}.92`, nombre: "Mal tipo", tipoCuenta: "Bancaria" },
      ));
      assert.deepEqual([r.grabado, r.errores.map((e) => e.fila)], [false, [3, 4, 5]]);
      assert.match(r.errores[2]!.mensaje, /Tipo de cuenta: «Bancaria» no es válido/);
      assert.equal((await cuentas()).length, antes);
    });
  });

  test("socios: códigos de la serie, extranjeros con el RUT genérico y sin duplicar al repetir", async () => {
    await m.conFirma(firma, async () => {
      const cliente = (await cuentas()).find((c) => c.tipoCuenta === "Cliente" && c.nivelImputable)!;
      const datos = filas(
        { rut: "76.111.111-6", razonSocial: "Cliente Uno", tipo: "cliente", cuentaContable: cliente.codigoCuenta, condicionPagoDias: "30", limiteCredito: "1500000" },
        { rut: "55555555-5", razonSocial: "Acme Inc", tipo: "Proveedor", idExtranjero: "US-1" },
        { rut: "55555555-5", razonSocial: "Zeta Ltd", tipo: "Proveedor", idExtranjero: "US-2" },
      );
      const r = await cargar("terceros", datos);
      assert.deepEqual([r.errores, r.nuevas, r.grabado], [[], 3, true]);
      const todos = await socios();
      const uno = todos.find((t) => t.razonSocial === "Cliente Uno")!;
      assert.deepEqual([uno.rut, uno.codigo, uno.condicionPagoDias, Number(uno.limiteCredito), uno.cuentaContableAsociadaId], ["76111111-6", "CL-00001", 30, 1500000, cliente.id]);
      assert.deepEqual(todos.filter((t) => t.esExtranjero).map((t) => t.codigo).sort(), ["PR-00001", "PR-00002"]);

      const otra = await cargar("terceros", datos);
      assert.deepEqual([otra.nuevas, otra.omitidas.length], [0, 3]);
      // La serie sigue donde quedó para las altas a mano.
      assert.equal((await m.crearTercero(empresa, { rut: "76222222-1", razonSocial: "A mano", tipoTercero: "Cliente" })).codigo, "CL-00002");
    });
  });

  test("socios: errores por fila", async () => {
    await m.conFirma(firma, async () => {
      const cliente = (await cuentas()).find((c) => c.tipoCuenta === "Cliente" && c.nivelImputable)!;
      const r = await cargar("terceros", filas(
        { rut: "76111112-6", razonSocial: "Mal DV", tipo: "Cliente" },
        { rut: rut(77000000), razonSocial: "", tipo: "Cliente" },
        { rut: "76444444-0", razonSocial: "Cuenta ajena", tipo: "Proveedor", cuentaContable: cliente.codigoCuenta },
        { rut: rut(76555555), razonSocial: "Repetido", tipo: "Cliente" },
        { rut: formatearRut(rut(76555555)), razonSocial: "Repetido otra vez", tipo: "Cliente" },
        { rut: rut(76666666), razonSocial: "Sin grupo", tipo: "Cliente", grupo: "No existe" },
      ));
      assert.equal(r.grabado, false);
      assert.deepEqual(r.errores.map((e) => e.fila), [2, 3, 4, 6, 7]);
    });
  });

  test("productos: conserva los códigos propios y la serie salta los que ya están tomados", async () => {
    await m.conFirma(firma, async () => {
      const datos = filas(
        { codigo: "ART-00001", nombre: "Heredado", grupo: "mercaderia", precio: "1990.5", inventariable: "si" },
        { nombre: "Sin código", grupo: "Mercadería", inventariable: "no" },
        { nombre: "Asesoría", grupo: "Mercadería", tipo: "servicio", inventariable: "si" },
      );
      const r = await cargar("productos", datos);
      assert.deepEqual([r.errores, r.nuevas, r.grabado], [[], 3, true]);
      const todos = await articulos();
      const por = (nombre: string) => todos.find((p) => p.nombre === nombre)!;
      assert.deepEqual([por("Heredado").codigo, por("Sin código").codigo, por("Asesoría").codigo], ["ART-00001", "ART-00002", "ART-00003"]);
      assert.deepEqual([Number(por("Heredado").precioUnitario), por("Heredado").esInventario, por("Asesoría").esInventario], [1990.5, true, false]);

      const otra = await cargar("productos", datos);
      assert.deepEqual([otra.nuevas, otra.omitidas.length], [0, 3]);
      // Un código propio con la forma de la serie no estorba las altas a mano.
      await cargar("productos", filas({ codigo: "ART-00004", nombre: "Otro heredado", grupo: "Mercadería", inventariable: "no" }));
      const grupo = (await m.db.select().from(m.productosGrupos).where(eq(m.productosGrupos.empresaId, empresa)))[0]!;
      const nuevo = await m.crearProducto(empresa, { nombre: "A mano", tipo: "Producto", estado: "Activo", grupoId: grupo.id, precioUnitario: 0, esVenta: true, esCompra: false, esInventario: false, metodoValoracion: "Promedio", costoEstandar: 0 });
      assert.equal(nuevo.codigo, "ART-00005");
    });
  });

  test("productos y socios: no deja pasar repetidos ni asume el inventario", async () => {
    await m.conFirma(firma, async () => {
      const producto = (extra: Record<string, string>) => ({ grupo: "Mercadería", inventariable: "si", ...extra });
      const r = await cargar("productos", filas(
        producto({ codigo: "P-1", nombre: "Doble" }),
        producto({ nombre: "doble" }),
        producto({ nombre: "Triple" }),
        producto({ codigo: "P-2", nombre: "Triple" }),
        producto({ nombre: "Sin decidir", inventariable: "" }),
      ));
      assert.deepEqual([r.grabado, r.errores.map((e) => e.fila)], [false, [3, 5, 6]]);

      await m.crearTercero(empresa, { rut: "55555555-5", razonSocial: "Manual Inc", tipoTercero: "Proveedor" });
      const socios = await cargar("terceros", filas(
        { rut: "55555555-5", razonSocial: "Manual Inc", tipo: "Proveedor", idExtranjero: "US-9" },
        { rut: `0${rut(1234567)}`, razonSocial: "Con cero", tipo: "Cliente" },
        { rut: rut(1234567), razonSocial: "Sin cero", tipo: "Cliente" },
      ));
      assert.deepEqual([socios.omitidas.map((o) => o.fila), socios.errores.map((e) => e.fila)], [[2], [4]]);
      const codigos = await cargar("cuentas", filas({ codigo: "1.9007199254740992", nombre: "Número enorme" }, { codigo: "1.A", nombre: "Letra" }));
      assert.deepEqual(codigos.errores.map((e) => e.fila), [2, 3]);
    });
  });

  test("un archivo grande se carga en una sola transacción y deja su rastro", async () => {
    await m.conFirma(firma, async () => {
      const datos = filas(...Array.from({ length: 2000 }, (_, i) => ({ nombre: `Artículo ${i}`, grupo: "Mercadería", inventariable: "si" })));
      const antes = (await articulos()).length;
      const inicio = Date.now();
      const r = await cargar("productos", datos);
      console.log(`2000 productos en ${Date.now() - inicio} ms`);
      assert.equal(r.grabado, true);
      assert.equal((await articulos()).length, antes + 2000);
      const rastro = await m.db.select().from(m.bitacoraAuditoria).where(and(eq(m.bitacoraAuditoria.empresaId, empresa), eq(m.bitacoraAuditoria.tablaAfectada, "productos")));
      // 2.000 de esta carga y los cuatro cargados antes (el creado a mano va sin auditoría).
      assert.equal(rastro.length, 2004);
    });
  });
});
