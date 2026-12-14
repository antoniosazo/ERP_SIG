import { z } from "zod";
import { PAGO_TIPO } from "../enums";
import { fechaISO, uuid } from "./primitives";

const medioPagoSchema = z.object({
  metodoPagoId: uuid,
  monto: z.number().positive("El monto de cada medio de pago debe ser mayor a 0"),
  /** N° de transferencia / comprobante. */
  referencia: z.string().trim().max(80).nullish(),
  chequeNumero: z.string().trim().max(30).nullish(),
  chequeBancoId: uuid.nullish(),
  fechaCobro: fechaISO.nullish(),
});
export type MedioPagoInput = z.infer<typeof medioPagoSchema>;

const aplicacionSchema = z.object({
  documentoId: uuid,
  monto: z.number().positive("El monto aplicado a cada documento debe ser mayor a 0"),
});
export type AplicacionPagoInput = z.infer<typeof aplicacionSchema>;

const cuentaPagoSchema = z.object({
  cuentaId: uuid,
  monto: z.number().positive("El monto de cada cuenta debe ser mayor a 0"),
  centroCostoId: uuid.nullish(),
  terceroId: uuid.nullish(),
  glosa: z.string().trim().max(500).nullish(),
});
export type CuentaPagoInput = z.infer<typeof cuentaPagoSchema>;

/**
 * Registro de un pago recibido (cobro a cliente) o efectuado (pago a proveedor). Se
 * contabiliza al guardarse. Tiene dos formas, que no se mezclan:
 * - Con un tercero: salda documentos (`Recibido`, facturas de venta; `Efectuado`, de compra) y lo
 *   que exceda queda como anticipo (pago a cuenta) del tercero.
 * - Directo a cuentas contables (`cuentas`): sin tercero ni documentos, en moneda funcional.
 */
export const registrarPagoSchema = z
  .object({
    tipo: z.enum(PAGO_TIPO),
    terceroId: uuid.nullish(),
    cuentas: z.array(cuentaPagoSchema).max(100).optional(),
    /** Movimiento de cartola que este pago registra: quedan conciliados en la misma operación. */
    movimientoCartolaId: uuid.nullish(),
    /** Solo para pagar documentos en moneda extranjera: tasa del día del pago. */
    tipoCambio: z.number().positive("El tipo de cambio debe ser mayor a 0").nullish(),
    fechaPago: fechaISO,
    fechaContabilizacion: fechaISO,
    glosa: z.string().trim().max(500).nullish(),
    referencia: z.string().trim().max(80).nullish(),
    medios: z.array(medioPagoSchema).min(1, "Agrega al menos un medio de pago").max(20),
    aplicaciones: z.array(aplicacionSchema).max(200).default([]),
  })
  .superRefine((v, ctx) => {
    const totalMedios = v.medios.reduce((a, m) => a + m.monto, 0);
    const totalAplicado = v.aplicaciones.reduce((a, m) => a + m.monto, 0);
    if (v.cuentas?.length) {
      if (v.terceroId || v.aplicaciones.length) {
        ctx.addIssue({ code: "custom", path: ["cuentas"], message: "Un pago directo a cuentas no lleva cliente, proveedor ni documentos" });
      }
      if (v.tipoCambio) {
        ctx.addIssue({ code: "custom", path: ["tipoCambio"], message: "Los pagos directos a cuentas van en moneda funcional" });
      }
      if (Math.abs(v.cuentas.reduce((a, c) => a + c.monto, 0) - totalMedios) > 0.00001) {
        ctx.addIssue({ code: "custom", path: ["cuentas"], message: "La suma de las cuentas debe ser igual a la de los medios" });
      }
    } else if (!v.terceroId) {
      ctx.addIssue({ code: "custom", path: ["terceroId"], message: "Indica el cliente o proveedor, o las cuentas del pago" });
    }
    if (totalAplicado > totalMedios + 0.00001) {
      ctx.addIssue({
        code: "custom",
        path: ["aplicaciones"],
        message: "Lo aplicado a documentos supera el monto de los medios de pago",
      });
    }
    const ids = v.aplicaciones.map((a) => a.documentoId);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: "custom", path: ["aplicaciones"], message: "Un documento no puede repetirse en el pago" });
    }
  });
export type RegistrarPagoInput = z.infer<typeof registrarPagoSchema>;

/** Aplicar después a documentos lo que un cobro o pago dejó a cuenta. */
export const aplicarSaldoSchema = z
  .array(aplicacionSchema)
  .min(1, "Indica cuánto aplicar")
  .max(200)
  .refine((a) => new Set(a.map((x) => x.documentoId)).size === a.length, "Un documento no puede repetirse");

export const anularPagoSchema = z.object({
  motivo: z.string().trim().min(1, "Indica el motivo").max(500),
});
export type AnularPagoInput = z.infer<typeof anularPagoSchema>;
