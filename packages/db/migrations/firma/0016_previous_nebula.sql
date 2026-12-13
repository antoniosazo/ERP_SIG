CREATE INDEX "pagos_documentos_pago_idx" ON "pagos_documentos" USING btree ("pago_id");--> statement-breakpoint
CREATE INDEX "pagos_documentos_venta_idx" ON "pagos_documentos" USING btree ("documento_venta_id");--> statement-breakpoint
CREATE INDEX "pagos_documentos_compra_idx" ON "pagos_documentos" USING btree ("documento_compra_id");--> statement-breakpoint
CREATE INDEX "asientos_contables_empresa_fecha_idx" ON "asientos_contables" USING btree ("empresa_id","fecha");--> statement-breakpoint
CREATE INDEX "asientos_lineas_asiento_idx" ON "asientos_lineas" USING btree ("asiento_id");--> statement-breakpoint
CREATE INDEX "asientos_lineas_cuenta_idx" ON "asientos_lineas" USING btree ("cuenta_id");--> statement-breakpoint
CREATE INDEX "asientos_lineas_tercero_idx" ON "asientos_lineas" USING btree ("tercero_id");--> statement-breakpoint
CREATE INDEX "documentos_venta_lineas_documento_idx" ON "documentos_venta_lineas" USING btree ("documento_venta_id","numero_linea");--> statement-breakpoint
CREATE INDEX "documentos_compra_lineas_base_idx" ON "documentos_compra_lineas" USING btree ("documento_base_linea_id");