// Texto de la guía: lo muestran la pantalla de Capacitación y el asistente.

export const pasos = [
  {
    titulo: "Prepara la clase",
    resumen: "Agrupa los bienes y revisa sus cuentas contables.",
    instrucciones: [
      "Comprueba que estás en la empresa correcta y reúne los datos del bien: descripción, fecha de adquisición, costo y ubicación.",
      "En Clases de activo, busca la clase que corresponde, por ejemplo Equipos o Vehículos. Si falta, pide al responsable contable que la configure con sus cuentas por libro.",
      "Acuerda el libro, la vida útil, el valor residual y la fecha de inicio de depreciación con el responsable contable antes de crear el activo.",
    ],
    consejo: "La clase agrupa activos similares. La ficha identifica un bien concreto, como un computador con su propio número de serie.",
    enlace: "/activos-fijos/clases",
    accion: "Ver clases de activo",
  },
  {
    titulo: "Crea o completa la ficha",
    resumen: "Registra el bien y cómo se calculará su depreciación.",
    instrucciones: [
      "En Activos, pulsa Nuevo activo. Completa descripción, clase, centro de costo y los datos que permitan identificar el bien.",
      "En Valoración y depreciación, revisa el libro, la vida útil en meses, el valor residual y la fecha y regla de inicio. Guarda la ficha.",
      "Si el activo se creó desde una factura de compra, abre su ficha y usa Completar datos para asignar clase y valoración antes de capitalizar. Revisa primero si ya existe para evitar crear otra ficha del mismo bien.",
    ],
    consejo: "Guardar la ficha deja el activo en estado Nuevo. La capitalización es una acción posterior.",
    enlace: "/activos-fijos/activos",
    accion: "Abrir listado de activos",
  },
  {
    titulo: "Capitaliza el activo",
    resumen: "Registra el costo del bien en el módulo.",
    instrucciones: [
      "Abre la ficha y comprueba que tenga clase y valoración. En un activo Nuevo con estos datos completos aparece Capitalizar.",
      "Pulsa Capitalizar y revisa la fecha y el importe de cada libro. Puedes agregar una glosa para identificar la operación.",
      "Confirma cuando los datos estén revisados. La capitalización genera el documento y el asiento correspondiente; consulta el resultado en la ficha.",
    ],
    consejo: "Para un bien que todavía está En curso, revisa la ayuda de obras en curso en Otras operaciones antes de iniciar su depreciación.",
    enlace: "/activos-fijos/activos",
    accion: "Buscar la ficha del activo",
  },
  {
    titulo: "Deprecia cada mes",
    resumen: "Simula, revisa las cuotas y luego contabiliza.",
    instrucciones: [
      "En Ejecutar depreciación, selecciona el libro que corresponde a la valoración y el período que vas a procesar.",
      "Pulsa Simular. Revisa el costo depreciable, la depreciación acumulada, la cuota de cada activo y el total del período.",
      "Si todo está correcto, pulsa Confirmar y contabilizar. Procesa los meses en orden; si cambias el libro o el período, vuelve a simular antes de confirmar.",
    ],
    consejo: "Simular permite revisar los importes. Confirmar y contabilizar registra la depreciación real. Si no hay cuotas, consulta las posibles causas en Resolver dudas.",
    enlace: "/activos-fijos/depreciacion",
    accion: "Ir a depreciación",
  },
  {
    titulo: "Revisa los informes",
    resumen: "Comprueba cómo cambió el valor de los bienes.",
    instrucciones: [
      "Abre el informe de activos fijos y selecciona el año y libro que quieres revisar.",
      "Consulta el cuadro de evolución: costo inicial, altas, bajas, costo final, depreciación acumulada y valor libro.",
      "Si la empresa mantiene libros separados, consulta la conciliación Tributario/IFRS. Para estimar cuotas futuras de un bien, abre su ficha y selecciona Más acciones → Pronóstico.",
    ],
    consejo: "El valor libro es el costo vigente menos la depreciación acumulada. El pronóstico es una estimación; no contabiliza cuotas futuras.",
    enlace: "/informes/activos-fijos",
    accion: "Ver informe de activos fijos",
  },
  {
    titulo: "Prepara el cierre anual",
    resumen: "Completa los movimientos antes de cerrar el ejercicio.",
    instrucciones: [
      "Revisa los movimientos del año, la depreciación hasta diciembre y la corrección monetaria cuando corresponda. Completa estas tareas antes de bloquear los períodos.",
      "Coordina con el responsable contable el bloqueo de los doce meses. En Cierre de ejercicio, selecciona el año y libro y revisa los requisitos pendientes, incluido el cierre anterior si corresponde.",
      "Cuando se cumplan los requisitos, revisa y confirma Cerrar ejercicio. El cierre conserva el costo y la depreciación acumulada de cada activo al terminar el año.",
    ],
    consejo: "Este es el cierre del módulo de activo fijo por libro. No reemplaza el cierre contable general de la empresa ni genera un asiento propio.",
    enlace: "/activos-fijos/cierre",
    accion: "Ver cierre de activo fijo",
  },
] as const;

export const preparacion = [
  "Identifiqué el bien y reuní sus datos de adquisición.",
  "Revisé la clase y las cuentas con el responsable contable.",
  "Confirmé el libro, la vida útil, el residual y la fecha de inicio.",
];

export const operaciones = [
  {
    titulo: "Registrar una mejora",
    cuando: "Se incorpora un costo adicional a un activo Activo o En curso.",
    pasos: "Abre la ficha → Más acciones → Registrar mejora. Completa fecha, glosa e importe por libro y confirma después de revisarlos. La mejora aumenta el costo; las cuotas posteriores se calculan con los valores vigentes.",
    detalle: "El responsable contable debe determinar si el desembolso corresponde a una mejora del activo.",
    enlace: "/activos-fijos/activos",
  },
  {
    titulo: "Activar una obra en curso",
    cuando: "El bien figura En curso y ya está listo para comenzar su depreciación.",
    pasos: "En la ficha, pulsa Activar obra en curso. Revisa el libro, la regla y fecha de inicio, la vida útil y el valor residual. Confirma la activación una vez revisados los datos.",
    detalle: "Un activo En curso puede acumular costos mediante mejoras. La activación utiliza el costo ya registrado y no genera un asiento propio.",
    enlace: "/activos-fijos/activos",
  },
  {
    titulo: "Cambiar centro de costo o clase",
    cuando: "El activo pasa a otra área o necesita una clasificación diferente.",
    pasos: "En Más acciones, selecciona Transferir centro de costo o Transferir clase. Indica la fecha, el destino y una glosa que explique el cambio.",
    detalle: "Cambiar la clase puede generar una reclasificación contable si cambia la cuenta del activo. Revisa la clase de destino antes de confirmar.",
    enlace: "/activos-fijos/activos",
  },
  {
    titulo: "Dar de baja por venta o castigo",
    cuando: "El bien sale del registro, en su totalidad o parcialmente.",
    pasos: "En Más acciones → Dar de baja, elige el tipo y la fecha. Indica el porcentaje: 100% para todo el activo o el porcentaje que corresponda. En una venta, completa el valor de venta y la cuenta de contrapartida.",
    detalle: "El sistema retira la proporción de costo y depreciación acumulada y calcula el resultado. Una baja parcial conserva el resto del activo. La baja desde una factura de venta no es automática.",
    enlace: "/activos-fijos/activos",
  },
  {
    titulo: "Registrar depreciación manual",
    cuando: "El responsable contable necesita un ajuste puntual de depreciación.",
    pasos: "En la ficha → Más acciones → Depreciación manual, selecciona libro y período. Ingresa el monto y una glosa que permita entender el ajuste antes de confirmar.",
    detalle: "Revisa las cuotas ya registradas para no duplicar la depreciación. Esta operación registra un movimiento real sobre el activo.",
    enlace: "/activos-fijos/activos",
  },
  {
    titulo: "Aplicar corrección monetaria",
    cuando: "Preparas los ajustes anuales del libro Tributario.",
    pasos: "En Corrección monetaria, revisa los factores del año con el responsable contable. Selecciona el año, pulsa Simular y revisa los ajustes de costo y depreciación acumulada antes de confirmar.",
    detalle: "La aplicación se realiza por año sobre el libro Tributario. Si cambias los factores o el año, vuelve a simular para revisar el nuevo resultado.",
    enlace: "/activos-fijos/correccion-monetaria",
  },
  {
    titulo: "Consultar DDAN y comparar libros",
    cuando: "Quieres revisar las diferencias entre valoraciones del activo.",
    pasos: "En un activo con valoración acelerada, abre Más acciones → Registro DDAN y selecciona el año. Para comparar valores Tributario e IFRS, abre el informe de conciliación de activos fijos.",
    detalle: "DDAN muestra la diferencia entre la depreciación acelerada y la normal calculada para ese activo. Esta consulta no crea asientos ni sustituye los registros generales de la empresa.",
    enlace: "/informes/activos-fijos-conciliacion",
  },
] as const;

export const preguntas = [
  ["¿Qué significan clase, valoración, vida útil y residual?", "La clase agrupa bienes similares y define sus cuentas. La valoración reúne los datos de depreciación por libro. La vida útil se ingresa en meses; el residual es el valor que se espera conservar al final y que no se deprecia."],
  ["¿Qué libro selecciono: Tributario, IFRS o Ambos?", "Usa el libro definido en la valoración del activo y acordado con el responsable contable. Tributario e IFRS pueden tener parámetros distintos. Ambos identifica una valoración común; no lo uses como sustituto de ejecutar cada libro cuando hay valoraciones separadas."],
  ["¿Cómo elijo el régimen de depreciación?", "El formulario del libro Tributario permite configurar Normal, Acelerada o Instantánea. Usa la opción y la vida útil indicadas por el responsable contable. El sistema no determina automáticamente qué régimen corresponde a la empresa."],
  ["El activo viene de una compra. ¿Ya está capitalizado?", "No. Cuando una línea de la factura usa una cuenta de tipo Activo Fijo, se crea una ficha Nueva vinculada a la compra. Usa Completar datos para revisar clase y valoración; después realiza la capitalización desde la ficha."],
  ["No aparece Capitalizar. ¿Qué falta?", "Comprueba que el activo esté Nuevo, tenga clase y al menos una valoración. Si nació de una compra, completa primero esos datos. Si ya está Activo, revisa si corresponde Registrar mejora para el costo adicional."],
  ["La simulación muestra «Sin cuotas para este período».", "Revisa el libro elegido, el estado del activo, su fecha y regla de inicio, la vida útil y el valor residual. Un activo Nuevo o En curso no se deprecia. También puede no haber cuota porque ya se registró la depreciación o porque se agotó el importe depreciable."],
  ["¿Cuándo empieza a depreciarse?", "Con Desde el mes de la fecha de inicio, el mes indicado puede tener cuota. Con Mes siguiente a la fecha de inicio, la primera cuota corresponde al mes posterior. Por ejemplo, para una fecha de marzo, esta última regla comienza en abril."],
  ["El sistema pide ejecutar un mes anterior.", "Las depreciaciones se procesan en orden. Revisa el libro y completa el mes pendiente antes de avanzar. No cambies la fecha de inicio solo para evitar el mensaje."],
  ["Me equivoqué en un documento. ¿Cómo lo corrijo?", "Revisa el documento en la ficha y utiliza Anular con un motivo cuando corresponda. La anulación revierte la operación y conserva su historial. Si hay movimientos posteriores, puede ser necesario anularlos primero; en depreciación se comienza por el período más reciente. Coordina la corrección con el responsable contable."],
  ["El período está bloqueado o el ejercicio está cerrado.", "Revisa la fecha y el libro de la operación. Si necesitas corregir datos de un período cerrado, pide al responsable contable que revise la reapertura y su motivo. Los cierres se reabren desde el año más reciente; no cambies la fecha de la operación para evitar el bloqueo."],
  ["¿Qué reviso si no puedo cerrar el año?", "Lee los requisitos pendientes de la pantalla de cierre: deben existir los doce períodos y estar bloqueados, estar resuelta la depreciación de diciembre cuando el sistema la solicite y estar cerrado el año anterior si corresponde. Completa los movimientos antes del bloqueo de los meses."],
] as const;
