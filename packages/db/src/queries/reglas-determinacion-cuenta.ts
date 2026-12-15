import type { GuardarReglaDeterminacionInput } from "@erp/shared";
import { and, eq } from "drizzle-orm";
import { db } from "../client";
import type { Tx } from "../client";
import { planCuentas, reglasDeterminacionCuenta } from "../schema";
import { registrarAuditoria, type AuditoriaCtx } from "./auditoria";
import { CLASE_DE_ORDEN } from "./asientos-manuales-reglas";

/** Reglas GENERAL de determinación de cuenta de una empresa. */
export async function listarReglasDeterminacion(empresaId: string) {
  return db
    .select()
    .from(reglasDeterminacionCuenta)
    .where(eq(reglasDeterminacionCuenta.empresaId, empresaId))
    .orderBy(reglasDeterminacionCuenta.contexto, reglasDeterminacionCuenta.rol);
}

/**
 * Fija (o borra, si `cuentaId` es null) la regla GENERAL para un `(contexto, rol)`.
 * RN-07: la cuenta debe ser imputable, activa y de la empresa.
 */
export const REQUISITOS_PUENTE =
  "debe ser de Activo, Pasivo o Patrimonio, imputable, activa, sin ser de banco, caja, clientes o proveedores, y sin exigir socio o centro de costo";

/** La cuenta puente: de balance y simple, para que no toque el resultado y el saldo se pueda seguir. */
export function cuentaSirveDePuente(c: {
  clase: string;
  nivelImputable: boolean;
  activa: boolean;
  tipoCuenta: string;
  requiereAnalisisTerceros: boolean;
  requiereCentroCosto: boolean;
  modoMoneda: string;
}) {
  return (
    ["Activo", "Pasivo", "Patrimonio"].includes(c.clase) &&
    c.nivelImputable &&
    c.activa &&
    !["Banco", "Caja", "Cliente", "Proveedor"].includes(c.tipoCuenta) &&
    !c.requiereAnalisisTerceros &&
    !c.requiereCentroCosto &&
    c.modoMoneda !== "Extranjera fija"
  );
}

export async function guardarReglaDeterminacion(
  empresaId: string,
  input: GuardarReglaDeterminacionInput,
  ctx?: AuditoriaCtx,
) {
  return db.transaction(async (tx) => {
    const [antes] = await tx
      .select()
      .from(reglasDeterminacionCuenta)
      .where(
        and(
          eq(reglasDeterminacionCuenta.empresaId, empresaId),
          eq(reglasDeterminacionCuenta.contexto, input.contexto),
          eq(reglasDeterminacionCuenta.rol, input.rol),
        ),
      );
    const etiqueta = `${input.contexto} / ${input.rol}`;

    if (!input.cuentaId) {
      if (antes) {
        await tx
          .delete(reglasDeterminacionCuenta)
          .where(eq(reglasDeterminacionCuenta.id, antes.id));
        if (ctx) {
          await registrarAuditoria(tx, {
            empresaId,
            ctx,
            tabla: "reglas_determinacion_cuenta",
            registroId: antes.id,
            etiqueta,
            accion: "eliminar",
            antes,
          });
        }
      }
      return null;
    }

    const [cuenta] = await tx
      .select()
      .from(planCuentas)
      .where(and(eq(planCuentas.id, input.cuentaId), eq(planCuentas.empresaId, empresaId)));
    if (!cuenta) throw new Error("La cuenta no existe en esta empresa");
    if (!cuenta.activa) throw new Error("La cuenta está inactiva");
    if (!cuenta.nivelImputable) {
      throw new Error("La regla debe apuntar a una cuenta imputable (que reciba movimientos)");
    }
    if (cuenta.clase === CLASE_DE_ORDEN) throw new Error(`La cuenta ${cuenta.codigoCuenta} es de orden: las contabilizaciones automáticas no la pueden usar.`);
    if (input.rol === "apertura" && !cuentaSirveDePuente(cuenta)) throw new Error(`La cuenta ${cuenta.codigoCuenta} no sirve de puente de apertura: ${REQUISITOS_PUENTE}`);

    const [regla] = await tx
      .insert(reglasDeterminacionCuenta)
      .values({ empresaId, contexto: input.contexto, rol: input.rol, cuentaId: input.cuentaId })
      .onConflictDoUpdate({
        target: [
          reglasDeterminacionCuenta.empresaId,
          reglasDeterminacionCuenta.contexto,
          reglasDeterminacionCuenta.rol,
        ],
        set: { cuentaId: input.cuentaId, updatedAt: new Date() },
      })
      .returning();
    if (!regla) throw new Error("No se pudo guardar la regla");

    if (ctx) {
      await registrarAuditoria(tx, {
        empresaId,
        ctx,
        tabla: "reglas_determinacion_cuenta",
        registroId: regla.id,
        etiqueta,
        accion: antes ? "editar" : "crear",
        antes: antes ?? undefined,
        despues: regla,
      });
    }
    return regla;
  });
}

/** Cuenta de la regla GENERAL para `(contexto, rol)`, o `null` si no está definida. */
export async function resolverCuentaGeneral(
  exec: Pick<typeof db, "select"> | Tx,
  empresaId: string,
  contexto: GuardarReglaDeterminacionInput["contexto"],
  rol: GuardarReglaDeterminacionInput["rol"],
): Promise<string | null> {
  const [row] = await exec
    .select({ cuentaId: reglasDeterminacionCuenta.cuentaId })
    .from(reglasDeterminacionCuenta)
    .where(
      and(
        eq(reglasDeterminacionCuenta.empresaId, empresaId),
        eq(reglasDeterminacionCuenta.contexto, contexto),
        eq(reglasDeterminacionCuenta.rol, rol),
      ),
    );
  return row?.cuentaId ?? null;
}

/**
 * Reglas que se pueden proponer a partir de la plantilla de plan de cuentas (código y tipo de
 * cuenta). Gasto, existencias y GR-IR no tienen una cuenta evidente en la plantilla: los define
 * quien lleva la contabilidad.
 */
const REGLAS_SUGERIDAS = [
  { contexto: "venta", rol: "cuenta_por_cobrar", codigo: "1.1.2", tipoCuenta: "Cliente" },
  { contexto: "venta", rol: "ingreso", codigo: "4.1.1", tipoCuenta: "Ingreso" },
  { contexto: "venta", rol: "costo_venta", codigo: "5.1", tipoCuenta: "Costo" },
  { contexto: "compra", rol: "cuenta_por_pagar", codigo: "2.1.1", tipoCuenta: "Proveedor" },
  { contexto: "impuesto", rol: "iva_credito", codigo: "1.1.3", tipoCuenta: "Impuesto" },
  { contexto: "impuesto", rol: "iva_debito", codigo: "2.1.2", tipoCuenta: "Impuesto" },
  { contexto: "general", rol: "resultado_ejercicio", codigo: "3.3", tipoCuenta: "Patrimonio" },
  { contexto: "general", rol: "activo_fijo", codigo: "1.2.1", tipoCuenta: "ActivoFijo" },
  { contexto: "general", rol: "depreciacion_acumulada", codigo: "1.2.2", tipoCuenta: "ActivoFijo" },
] as const;

/** Completa las reglas vacías con las cuentas de la plantilla; nunca cambia una ya definida. */
export async function completarReglasSugeridas(tx: Tx, empresaId: string, ctx?: AuditoriaCtx) {
  const cuentas = await tx
    .select({
      id: planCuentas.id,
      codigo: planCuentas.codigoCuenta,
      tipoCuenta: planCuentas.tipoCuenta,
      activa: planCuentas.activa,
      nivelImputable: planCuentas.nivelImputable,
    })
    .from(planCuentas)
    .where(eq(planCuentas.empresaId, empresaId));

  let creadas = 0;
  for (const s of REGLAS_SUGERIDAS) {
    const cuenta = cuentas.find(
      (c) => c.codigo === s.codigo && c.tipoCuenta === s.tipoCuenta && c.activa && c.nivelImputable,
    );
    if (!cuenta) continue;
    const [regla] = await tx
      .insert(reglasDeterminacionCuenta)
      .values({ empresaId, contexto: s.contexto, rol: s.rol, cuentaId: cuenta.id })
      .onConflictDoNothing()
      .returning();
    if (!regla) continue;
    creadas++;
    if (ctx) {
      await registrarAuditoria(tx, {
        empresaId,
        ctx,
        tabla: "reglas_determinacion_cuenta",
        registroId: regla.id,
        etiqueta: `${s.contexto} / ${s.rol}`,
        accion: "crear",
        despues: regla,
      });
    }
  }
  return creadas;
}

export async function completarReglasSugeridasDeEmpresa(empresaId: string, ctx?: AuditoriaCtx) {
  return db.transaction((tx) => completarReglasSugeridas(tx, empresaId, ctx));
}
