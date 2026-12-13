ALTER TABLE "empresas" ADD COLUMN "copia_de_empresa_id" uuid;--> statement-breakpoint
ALTER TABLE "empresas" ADD CONSTRAINT "empresas_copia_de_empresa_id_empresas_id_fk" FOREIGN KEY ("copia_de_empresa_id") REFERENCES "public"."empresas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "empresas" ADD CONSTRAINT "empresas_copia_de_unique" UNIQUE("copia_de_empresa_id");--> statement-breakpoint
-- Escrito a mano (drizzle no los conoce): sin índice en la columna que apunta, borrar una copia de
-- prueba recorre la tabla entera por cada fila borrada. Lo exige copia-empresa.test.ts.
CREATE INDEX "activos_fijos_documentos_asiento_id_idx" ON "activos_fijos_documentos" USING btree ("asiento_id") WHERE "asiento_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "activos_fijos_documentos_asiento_reversa_id_idx" ON "activos_fijos_documentos" USING btree ("asiento_reversa_id") WHERE "asiento_reversa_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "cartolas_movimientos_cartola_id_idx" ON "cartolas_movimientos" USING btree ("cartola_id");--> statement-breakpoint
CREATE INDEX "cheques_asiento_protesto_id_idx" ON "cheques" USING btree ("asiento_protesto_id") WHERE "asiento_protesto_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "cheques_pago_id_idx" ON "cheques" USING btree ("pago_id");--> statement-breakpoint
CREATE INDEX "cheques_tercero_id_idx" ON "cheques" USING btree ("tercero_id");--> statement-breakpoint
CREATE INDEX "cierres_ejercicio_asiento_id_idx" ON "cierres_ejercicio" USING btree ("asiento_id") WHERE "asiento_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "cierres_ejercicio_asiento_reversa_id_idx" ON "cierres_ejercicio" USING btree ("asiento_reversa_id") WHERE "asiento_reversa_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "compra_anticipos_aplicaciones_anticipo_id_idx" ON "compra_anticipos_aplicaciones" USING btree ("anticipo_id");--> statement-breakpoint
CREATE INDEX "compra_anticipos_aplicaciones_factura_id_idx" ON "compra_anticipos_aplicaciones" USING btree ("factura_id");--> statement-breakpoint
CREATE INDEX "depositos_asiento_id_idx" ON "depositos" USING btree ("asiento_id") WHERE "asiento_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "depositos_asiento_reversa_id_idx" ON "depositos" USING btree ("asiento_reversa_id") WHERE "asiento_reversa_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "depositos_cheques_cheque_id_idx" ON "depositos_cheques" USING btree ("cheque_id");--> statement-breakpoint
CREATE INDEX "documentos_compra_asiento_id_idx" ON "documentos_compra" USING btree ("asiento_id") WHERE "asiento_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "documentos_compra_asiento_reversa_id_idx" ON "documentos_compra" USING btree ("asiento_reversa_id") WHERE "asiento_reversa_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "documentos_compra_documento_base_id_idx" ON "documentos_compra" USING btree ("documento_base_id") WHERE "documento_base_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "documentos_compra_pedido_anticipo_id_idx" ON "documentos_compra" USING btree ("pedido_anticipo_id") WHERE "pedido_anticipo_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "documentos_compra_tercero_id_idx" ON "documentos_compra" USING btree ("tercero_id");--> statement-breakpoint
CREATE INDEX "documentos_compra_lineas_producto_id_idx" ON "documentos_compra_lineas" USING btree ("producto_id") WHERE "producto_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "documentos_venta_asiento_id_idx" ON "documentos_venta" USING btree ("asiento_id") WHERE "asiento_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "documentos_venta_asiento_reversa_id_idx" ON "documentos_venta" USING btree ("asiento_reversa_id") WHERE "asiento_reversa_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "documentos_venta_contacto_id_idx" ON "documentos_venta" USING btree ("contacto_id") WHERE "contacto_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "documentos_venta_documento_referencia_id_idx" ON "documentos_venta" USING btree ("documento_referencia_id") WHERE "documento_referencia_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "documentos_venta_tercero_id_idx" ON "documentos_venta" USING btree ("tercero_id");--> statement-breakpoint
CREATE INDEX "documentos_venta_lineas_producto_id_idx" ON "documentos_venta_lineas" USING btree ("producto_id") WHERE "producto_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "pagos_asiento_id_idx" ON "pagos" USING btree ("asiento_id") WHERE "asiento_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "pagos_asiento_reversa_id_idx" ON "pagos" USING btree ("asiento_reversa_id") WHERE "asiento_reversa_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "pagos_tercero_id_idx" ON "pagos" USING btree ("tercero_id") WHERE "tercero_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "pagos_cuentas_pago_id_idx" ON "pagos_cuentas" USING btree ("pago_id");--> statement-breakpoint
CREATE INDEX "pagos_cuentas_tercero_id_idx" ON "pagos_cuentas" USING btree ("tercero_id") WHERE "tercero_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "pagos_documentos_cheque_id_idx" ON "pagos_documentos" USING btree ("cheque_id") WHERE "cheque_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "pagos_medios_pago_id_idx" ON "pagos_medios" USING btree ("pago_id");--> statement-breakpoint
CREATE INDEX "precios_entrega_asiento_id_idx" ON "precios_entrega" USING btree ("asiento_id") WHERE "asiento_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "precios_entrega_asiento_reversa_id_idx" ON "precios_entrega" USING btree ("asiento_reversa_id") WHERE "asiento_reversa_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "precios_entrega_lineas_producto_id_idx" ON "precios_entrega_lineas" USING btree ("producto_id");--> statement-breakpoint
CREATE INDEX "producto_stock_producto_id_idx" ON "producto_stock" USING btree ("producto_id");--> statement-breakpoint
CREATE INDEX "stock_movimientos_asiento_id_idx" ON "stock_movimientos" USING btree ("asiento_id") WHERE "asiento_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "stock_movimientos_producto_id_idx" ON "stock_movimientos" USING btree ("producto_id");--> statement-breakpoint
CREATE INDEX "terceros_contactos_tercero_id_idx" ON "terceros_contactos" USING btree ("tercero_id");--> statement-breakpoint
CREATE INDEX "terceros_cuentas_bancarias_tercero_id_idx" ON "terceros_cuentas_bancarias" USING btree ("tercero_id");--> statement-breakpoint
CREATE INDEX "terceros_direcciones_tercero_id_idx" ON "terceros_direcciones" USING btree ("tercero_id");--> statement-breakpoint
CREATE INDEX "traslados_stock_lineas_producto_id_idx" ON "traslados_stock_lineas" USING btree ("producto_id");--> statement-breakpoint
CREATE INDEX "conciliaciones_cartola_conciliacion_id_idx" ON "conciliaciones_cartola" USING btree ("conciliacion_id");--> statement-breakpoint
CREATE INDEX "conciliaciones_contables_conciliacion_id_idx" ON "conciliaciones_contables" USING btree ("conciliacion_id");
