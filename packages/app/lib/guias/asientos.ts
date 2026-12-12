// Texto de la guía: lo muestran la pantalla de Capacitación y el asistente.

export const pasos = [
  {
    titulo: "Consulta el libro diario",
    resumen: "Busca asientos manuales y automáticos desde un mismo lugar.",
    instrucciones: [
      "Abre Finanzas → Asientos y confirma que estás trabajando en la empresa correcta.",
      "Usa las fechas, el origen, el estado o la búsqueda para encontrar un asiento. Puedes buscar por número, glosa o referencia.",
      "Abre el número del asiento para revisar su cabecera y sus líneas. Desde el detalle puedes ir a la cuenta, socio, centro de costo o documento relacionado.",
    ],
    consejo: "Si llegaste al detalle desde un listado filtrado, Volver al listado conserva esos filtros.",
    enlace: "/contabilidad/asientos",
    accion: "Abrir libro diario",
  },
  {
    titulo: "Prepara la cabecera",
    resumen: "Define cuándo y por qué se registrará el movimiento.",
    instrucciones: [
      "Pulsa Nuevo asiento y selecciona la fecha de contabilización. Esa fecha determina el período contable.",
      "Elige el tipo de asiento y completa una glosa clara. La referencia es opcional y sirve para identificar un respaldo o número interno.",
      "Si la empresa utiliza más de un libro, selecciona Tributario, IFRS o Ambos según la instrucción del responsable contable.",
    ],
    consejo: "No cambies la fecha para evitar un período bloqueado. Pide al responsable contable que revise el período.",
    enlace: "/contabilidad/asientos/nuevo",
    accion: "Crear un asiento",
  },
  {
    titulo: "Completa las líneas",
    resumen: "Registra las cuentas y montos que forman la partida doble.",
    instrucciones: [
      "Agrega una línea por cada cuenta afectada. En cada línea escribe un monto en Debe o en Haber, nunca en ambos.",
      "Selecciona un socio cuando la cuenta controla clientes o proveedores. Si eliges solo el socio, el sistema utiliza su cuenta asociada.",
      "Completa centro de costo o análisis por tercero cuando la cuenta lo solicite. El sistema propone en la nueva línea el monto que falta para cuadrar.",
    ],
    consejo: "Antes de contabilizar, confirma que el total Debe sea igual al total Haber y que cada glosa permita entender el movimiento.",
    enlace: "/contabilidad/asientos/nuevo",
    accion: "Practicar en un asiento nuevo",
  },
  {
    titulo: "Guarda o contabiliza",
    resumen: "Decide si el asiento está listo para afectar la contabilidad.",
    instrucciones: [
      "Usa Guardar borrador si todavía falta revisar información. El borrador no afecta saldos ni utiliza un número definitivo.",
      "Abre nuevamente el borrador para editar sus datos o eliminarlo. Puede quedar temporalmente descuadrado.",
      "Usa Contabilizar solo después de revisar fecha, cuentas, socios, centros de costo, glosas y cuadratura. El sistema asigna el número definitivo.",
    ],
    consejo: "Un asiento contabilizado ya no se edita ni se elimina; las correcciones se hacen mediante una reversa.",
    enlace: "/contabilidad/asientos",
    accion: "Revisar borradores",
  },
  {
    titulo: "Corrige sin perder el historial",
    resumen: "Revierte el efecto del asiento y conserva la trazabilidad.",
    instrucciones: [
      "Abre el asiento contabilizado y pulsa Anular. Indica la fecha y explica el motivo de la corrección.",
      "El sistema crea una reversa con Debe y Haber invertidos. El asiento original y la reversa quedan vinculados y se neutralizan en los saldos.",
      "Si necesitas volver a registrar la operación, usa Duplicar, corrige el nuevo asiento y revísalo antes de contabilizar.",
    ],
    consejo: "Los asientos automáticos se corrigen desde la factura, pago, cheque, activo fijo u otro documento que los originó.",
    enlace: "/contabilidad/asientos",
    accion: "Consultar asientos",
  },
  {
    titulo: "Programa y revisa reversiones",
    resumen: "Útil para provisiones que deben neutralizarse en una fecha posterior.",
    instrucciones: [
      "Al crear el asiento, activa Programar reversión e indica una fecha posterior a la fecha de contabilización.",
      "Cuando llegue esa fecha, el libro diario mostrará las reversiones pendientes. Revisa la lista antes de ejecutarlas.",
      "Pulsa Ejecutar reversiones. Si un período está bloqueado, esa reversa se informa y permanece pendiente hasta resolverlo.",
    ],
    consejo: "La ejecución conserva quién realizó la operación, el asiento original y la reversa creada.",
    enlace: "/contabilidad/asientos",
    accion: "Revisar reversiones",
  },
] as const;

export const preparacion = [
  "Confirmé la empresa y la fecha de contabilización.",
  "Tengo el respaldo y una glosa que explica el movimiento.",
  "Conozco las cuentas, socios y centros de costo que debo utilizar.",
];

export const preguntas = [
  ["¿Cuándo debo usar un asiento manual?", "Úsalo para ajustes, provisiones, reclasificaciones u operaciones indicadas por el responsable contable que no provengan de otro módulo. Si una factura, pago, cheque o activo fijo ya genera su asiento, registra o corrige la operación desde ese documento para no duplicarla."],
  ["¿Por qué no puedo contabilizar?", "Comprueba que Debe y Haber sean iguales, que todas las líneas tengan cuenta o socio válido y que los campos exigidos estén completos. Revisa también que el período exista y permita contabilizar."],
  ["¿Por qué no aparece una cuenta?", "La selección muestra cuentas activas e imputables. Una cuenta de título, inactiva o configurada en una moneda no admitida para asientos manuales no estará disponible."],
  ["El sistema me pide un socio. ¿Qué significa?", "La cuenta controla saldos de clientes o proveedores. Selecciona el socio correspondiente para que su cuenta corriente cuadre con el mayor contable."],
  ["¿Cuándo debo indicar un centro de costo?", "Cuando la cuenta lo exige o cuando la política de la empresa necesita distribuir el movimiento por área, proyecto o unidad. Si el campo es obligatorio, el sistema no permitirá contabilizar sin completarlo."],
  ["¿Un borrador cambia los saldos o informes?", "No. El borrador permite preparar y revisar el asiento, pero no afecta saldos, mayores ni informes y todavía no tiene número definitivo."],
  ["¿Puedo editar un asiento contabilizado?", "No. Para conservar el historial, debes anularlo y crear una reversa. Después puedes duplicar el original, corregir el nuevo asiento y contabilizarlo."],
  ["¿Qué hago con un asiento automático incorrecto?", "Abre el documento origen desde el detalle del asiento y realiza allí la corrección o anulación. El asiento automático es de solo lectura."],
  ["¿Dónde veo quién creó o revirtió un asiento?", "Abre el detalle y consulta Historial. La auditoría registra el usuario, la fecha, el origen, el documento asociado, la cantidad de líneas y los totales del asiento."],
] as const;
