# Módulo de Comercio Exterior (importaciones) — Análisis

**Estado:** etapas 1, 2 y 3 publicadas; etapa 4 construida en local, sin publicar. Las secciones 1 a 5 son el análisis original.
**Fecha de la revisión:** 12 de diciembre de 2026.
**Referencia:** SAP Business One (factura de anticipo de acreedores y «precios de entrega»).
**Alcance:** importaciones, dentro del módulo de Compras. No incluye exportaciones.

Las reglas tributarias y contables de este documento deben confirmarlas un contador antes de programar.

---

## 1. Qué hay hoy y qué falta

| Necesidad | Hoy | Falta |
| --- | --- | --- |
| Orden de compra en USD | Las órdenes y facturas tienen moneda y tipo de cambio | — |
| Proveedor extranjero | El RUT es obligatorio y único por empresa; la dirección tiene país | Marcar al proveedor como extranjero y darle un identificador propio. Hoy no pueden existir varios con el RUT genérico 55.555.555-5 |
| Recepción de mercadería en USD | **Bloqueada**: solo en pesos | Recibir en moneda extranjera y valorar el inventario en pesos |
| Pagar en USD | **Bloqueado**: los pagos son solo en pesos | Pagos en moneda extranjera |
| Diferencia de cambio | Existe el rol en Reglas de imputación, pero ningún proceso la contabiliza | Calcularla al pagar y, al cierre, ajustar saldos |
| Factura de anticipo | Solo el anticipo que sobra en un pago, sin documento; no se puede aplicar después | Documento de anticipo, su pago y su aplicación en la factura final |
| Declaración de ingreso (DIN) | No existe el tipo de documento | Tipo 914, con derechos e IVA de importación |
| Precios de entrega (costo puesto en bodega) | No existe; el inventario usa costo promedio y ya admite movimientos de ajuste | Repartir flete, seguro, derechos y gastos entre los artículos |
| Carpeta de importación | No existe | Agrupar todos los documentos y costos de un embarque |

---

## 2. Flujo propuesto

```
Orden de compra (USD)
      │
      ├──► Factura de anticipo ──► Pago del anticipo (USD)
      │
      ▼
Recepción de mercadería (USD, valorada en pesos)
      │
      ▼
Factura del proveedor extranjero (exenta) ──► descuenta el anticipo ──► Pago del saldo
      │
      ├── DIN: derechos + IVA de importación
      ├── Flete y seguro internacional
      └── Agente de aduana, almacenaje y transporte local
      │
      ▼
Precios de entrega: reparte esos costos en el inventario
```

Todo queda asociado a una **carpeta de importación**, por ejemplo `IMP-2026-001`.

---

## 3. Documentos

### 3.1 Factura de anticipo de acreedores

- Nace desde la orden de compra, por un porcentaje o un monto.
- No mueve inventario ni genera gasto. Deja un activo «Anticipo a proveedores» contra la cuenta por pagar.
- Se paga como cualquier factura.
- En la factura final se elige el anticipo y se descuenta. Debe controlarse el saldo sin aplicar.
- Con proveedor extranjero suele respaldarse con una factura proforma, sin documento del SII.

| Momento | Debe | Haber |
| --- | --- | --- |
| Registrar el anticipo | Anticipo a proveedores | Proveedores extranjeros |
| Pagarlo | Proveedores extranjeros | Banco |
| Aplicarlo en la factura | Proveedores extranjeros | Anticipo a proveedores |

### 3.2 DIN (declaración de ingreso, tipo 914)

- Valor CIF = mercadería + flete + seguro.
- Derecho ad valorem sobre el CIF (general 6 %; puede ser 0 % por tratado de libre comercio).
- IVA 19 % sobre CIF + derecho. **Es crédito fiscal, no costo**, y debe figurar en la información de compras del SII.
- El derecho ad valorem **sí es costo** de la mercadería.

### 3.3 Precios de entrega

- Se elige una o varias recepciones y los costos a repartir.
- Criterio de reparto por costo: valor, cantidad, peso o volumen.
- Aumenta el costo del inventario sin cambiar cantidades.
- Si parte de la mercadería ya se vendió, esa proporción va a costo de venta.

Ejemplo, en pesos:

| Concepto | Monto | ¿Es costo? |
| --- | ---: | --- |
| Mercadería | 9.200.000 | Sí |
| Flete y seguro internacional | 800.000 | Sí |
| Derecho ad valorem (6 % de 10.000.000) | 600.000 | Sí |
| Agente de aduana y transporte local (neto) | 300.000 | Sí |
| **Costo puesto en bodega** | **10.900.000** | |
| IVA de importación (19 % de 10.600.000) | 2.014.000 | No: crédito fiscal |

Como el peso y el volumen no están en la ficha del producto, para repartir por esos criterios hay que agregarlos.

---

## 4. Etapas

| Etapa | Contenido | Por qué en este orden |
| --- | --- | --- |
| 1. Moneda extranjera | Proveedor extranjero, recepción y pagos en USD, diferencia de cambio | Sin esto no se puede registrar ninguna importación con inventario |
| 2. Anticipos | Factura de anticipo, pago y aplicación | Sirve también para compras nacionales |
| 3. Carpeta y DIN | Carpeta de importación, documento 914, IVA y derechos | Deja el IVA bien declarado |
| 4. Precios de entrega | Reparto de costos e informe de costo por carpeta | Necesita todo lo anterior |

Cada etapa agrega columnas o tablas a la base de cada firma, así que requiere una migración en producción.

---

## 5. Decisiones pendientes para el contador

1. **Tipo de cambio de la recepción:** ¿dólar observado de la fecha de recepción, del conocimiento de embarque u otro?
2. **Anticipos en moneda extranjera:** ¿la parte anticipada de la mercadería queda al tipo de cambio del anticipo (criterio de NIC 21 / CINIIF 22) o al de la recepción, con diferencia de cambio (como lo hace SAP)?
3. **Mercadería en tránsito:** cuando la propiedad pasa antes de que llegue (por ejemplo, FOB), ¿se registra una cuenta «Existencias en tránsito»?
4. **Ajuste de saldos en USD al cierre:** ¿mensual o anual?
5. **Criterio de reparto habitual:** ¿valor, cantidad, peso o volumen?
6. **¿Hay empresas que importen activos fijos?** El costo de internación debería ir al activo y no al inventario.

## Estado de la etapa 1 (moneda extranjera)

Publicada en producción (commit `1bde9b0`, migración `0005_salty_rage`).

**Criterios usados (por confirmar con el contador):**

- Las existencias se valorizan al tipo de cambio de la recepción y no se revalorizan.
- GR-IR se descarga por el valor en pesos recibido.
- La nota de crédito usa el tipo de cambio de su factura.
- El pago descarga al proveedor por su valor en libros; la diferencia va a «Diferencia de cambio».

**Configuración por empresa:**

1. Cuenta por pagar de proveedores extranjeros con modo de moneda «Cualquiera», asignada al proveedor.
2. Regla «Diferencia de cambio» en Determinación de cuentas.
3. Tipos de cambio cargados por fecha.

**No incluye:** anticipos, cheques ni cobros en moneda extranjera; revalorización de saldos al cierre; la cuenta de diferencia de cambio por grupo de productos (sigue sin usarse). Al cambiar la fecha contable de un documento, el tipo de cambio no se actualiza solo.

## Estado de la etapa 2 (anticipos)

Publicada en producción (migración `0006_short_meteorite`).

**Cómo funciona:** orden de compra abierta → «Pedir anticipo» → se paga como una factura → en la factura final se descuenta lo pagado.

**Criterios usados (por confirmar con el contador):**

- El anticipo no lleva IVA. Falta definir el caso nacional con factura afecta.
- Al descontarlo, la mercadería queda al tipo de cambio de la recepción y la diferencia con el del anticipo va a «Diferencia de cambio» (criterio SAP; ver decisión 2).
- Solo se puede descontar lo pagado, y los anticipos de una orden no pueden superar su total.

**Configuración por empresa:** regla «Anticipos a proveedores» en Determinación de cuentas (cuenta de activo).

**No incluye:** anticipos de clientes; anticipos sin orden de compra.

## Estado de la etapa 3 (carpeta y DIN)

Publicada en producción (migración `0007_huge_nextwave`).

**Cómo funciona:** Compras → Importaciones → «Nueva carpeta» → se agregan la orden y los demás documentos (los enlazados entran solos) → «Registrar DIN» → la carpeta muestra mercadería, costos por distribuir, costo puesto en bodega e IVA de importación.

| Registro de la DIN | Debe | Haber |
| --- | --- | --- |
| Derecho y otros cargos | Costos de importación por distribuir | |
| IVA de importación | IVA crédito fiscal | |
| Total | | Cuenta por pagar de quien se le paga |

**Criterios usados (por confirmar con el contador):**

- La DIN se registra en pesos, con los montos de la declaración. El CIF es informativo.
- Se paga al proveedor que se elija (agente de aduana o Tesorería).
- El IVA de importación se toma como crédito recuperable completo y a la fecha de la declaración.
- El costo puesto en bodega de la carpeta suma las entradas de mercadería y lo cargado a la cuenta de costos.

**Configuración por empresa:** regla «Costos de importación por distribuir» en Determinación de cuentas (cuenta de activo).

**No incluye:** el reparto de los costos en el inventario (ver etapa 4). Tampoco hay libro de compras ni F29 en el sistema, así que la DIN no aparece en ningún informe de IVA. Las notas de crédito y débito creadas a mano no heredan la carpeta de su factura: se agregan desde la carpeta.

## Estado de la etapa 4 (precios de entrega)

Construida en local; falta publicar (migración `0008_quick_franklin_storm`).

**Cómo funciona:** en la carpeta → «Repartir costos» → se marcan las facturas y la DIN, se elige el criterio y la fecha → «Calcular» muestra el reparto por producto → «Contabilizar reparto».

| Asiento del reparto | Debe | Haber |
| --- | --- | --- |
| Parte que sigue en stock | Existencias | |
| Parte ya vendida o rebajada | Costo de venta | |
| Total | | Costos de importación por distribuir |

El stock no cambia de cantidad: sube su valor y se recalcula el costo promedio. El kardex lo muestra como un movimiento de ajuste.

**Criterios usados (por confirmar con el contador):**

- El criterio por defecto es el valor de la mercadería. Cantidad, peso y volumen son alternativas; peso y volumen se escriben en la ficha del producto.
- Con costo promedio no hay lotes: se toma como «todavía en stock» el menor entre lo recibido y el saldo actual del producto.
- Solo se reparte sobre mercadería ya recibida con entrada de mercadería.

**Anular:** se puede mientras el producto no tenga movimientos posteriores. Para quitar de la carpeta o anular un documento repartido, primero se anula el reparto.

**No incluye:** informe imprimible del costo por carpeta (se ve en pantalla) ni mercadería en tránsito.

