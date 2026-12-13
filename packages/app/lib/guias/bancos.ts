// Texto de la guía: lo muestran la pantalla de Capacitación y el asistente.

export const pasos = [
  {
    titulo: "Prepara tu cuenta",
    resumen: "Comprueba dónde vas a cargar los movimientos.",
    instrucciones: [
      "Verifica que estás trabajando en la empresa correcta.",
      "En Cuentas bancarias, revisa el banco, el número de cuenta y que la cuenta esté activa y vinculada a su cuenta contable.",
      "Revisa el saldo inicial conciliado y su fecha con la persona responsable de contabilidad. Es el punto de partida de la cuenta; los saldos de cada cartola se ingresan al importar.",
    ],
    consejo: "Si tu cuenta no aparece al importar, revisa primero que esté activa.",
    enlace: "/configuracion/cuentas-bancarias",
    accion: "Ver cuentas bancarias",
  },
  {
    titulo: "Revisa la plantilla",
    resumen: "La plantilla indica cómo leer el archivo de tu banco.",
    instrucciones: [
      "Busca una plantilla para el banco y el formato de archivo que descargaste. Puedes usar Excel (.xlsx o .xls), CSV o TXT.",
      "Si hay que crear una, identifica las columnas de fecha, descripción, cargos y abonos. Revisa también los formatos de fecha y de número y las filas de encabezado o totales que se deben omitir.",
      "Si el archivo trae un único monto con signo, la plantilla debe usar esa opción: positivo para abonos y negativo para cargos.",
    ],
    consejo: "La plantilla se puede reutilizar mientras el banco mantenga el mismo formato. Si tienes dudas al configurarla, pide ayuda al responsable de tu empresa.",
    enlace: "/configuracion/cartolas-formatos",
    accion: "Ver formatos de cartola",
  },
  {
    titulo: "Carga el archivo",
    resumen: "Ten a mano los saldos que aparecen en la cartola del banco.",
    instrucciones: [
      "Abre Importar cartola y selecciona la cuenta bancaria. Verás las plantillas del banco de esa cuenta.",
      "Selecciona la plantilla y el archivo descargado del banco.",
      "Ingresa el saldo inicial declarado y el saldo final declarado de esa cartola. Luego pulsa Previsualizar.",
    ],
    consejo: "En la vista previa aún no has guardado los movimientos. Puedes revisar el resultado antes de confirmar.",
    enlace: "/tesoreria/cartolas/importar",
    accion: "Ir a importar cartola",
  },
  {
    titulo: "Revisa el resultado",
    resumen: "Comprueba los montos y el estado de cada movimiento.",
    instrucciones: [
      "Revisa que las fechas, descripciones y montos coincidan con el archivo del banco.",
      "Nuevo significa que el movimiento se agregará. Ya importado significa que el sistema lo reconoce y lo omitirá.",
      "Comprueba la cuadratura: saldo inicial + abonos − cargos = saldo final. Si hay errores, corrige su causa y vuelve a previsualizar.",
    ],
    consejo: "Un aviso de saldo distinto al de la cartola anterior puede indicar que falta un período. Revísalo, aunque el aviso permita continuar.",
    enlace: "/tesoreria/cartolas/importar",
    accion: "Abrir importación",
  },
  {
    titulo: "Confirma y consulta",
    resumen: "Guarda los movimientos nuevos cuando hayas terminado la revisión.",
    instrucciones: [
      "Cuando el estado sea Lista para confirmar, pulsa Confirmar importación.",
      "El sistema informa cuántos movimientos nuevos guardó y abre el detalle de la cartola.",
      "Puedes volver a Tesorería → Cartolas para consultar las cartolas cargadas. Si todos los movimientos ya estaban importados, no se crea una nueva importación.",
    ],
    consejo: "Importar una cartola registra lo que informa el banco. No genera asientos ni marca facturas como pagadas; los pagos se registran en Tesorería.",
    enlace: "/tesoreria/cartolas",
    accion: "Consultar cartolas",
  },
] as const;

export const preparacion = [
  "Estoy en la empresa y cuenta bancaria correctas.",
  "Tengo el archivo del banco y una plantilla para leerlo.",
  "Tengo los saldos inicial y final de la cartola.",
];

export const preguntas = [
  ["La cartola no cuadra. ¿Qué reviso?", "Compara los saldos ingresados con los del banco. Después revisa que la plantilla lea todos los movimientos, omita las filas de totales e interprete bien los cargos y abonos. No cambies un saldo solo para hacer coincidir el resultado; corrige el dato o la plantilla y vuelve a previsualizar."],
  ["Aparece «Ya importado». ¿Tengo que borrar esa fila?", "No hace falta. El sistema omite los movimientos que reconoce como repetidos y guarda los nuevos. Compara cuenta, fecha, monto, número de documento y descripción; si cambias esos datos, podría dejar de reconocer un movimiento repetido. Si todos están repetidos, la importación se rechaza."],
  ["El período está bloqueado o no existe. ¿Cómo sigo?", "Verifica primero la fecha del movimiento. Si es correcta, pide al responsable contable que revise el ejercicio y el estado del período. Una fecha sin período generado o con el período totalmente bloqueado impide importar. No cambies la fecha del banco para sortear el mensaje."],
  ["El saldo inicial no coincide con la cartola anterior.", "Revisa si falta una cartola intermedia o si seleccionaste otra cuenta. Este aviso permite continuar, pero conviene aclarar la diferencia con el responsable antes de confirmar."],
  ["No encuentro una plantilla para mi banco.", "Abre Formatos de cartola y configura una para el archivo que descargaste, o pide ayuda al responsable. En archivos por columnas, la primera columna se indica con 0, la segunda con 1, y así sucesivamente. En TXT de ancho fijo se indica la posición y el largo de cada campo."],
  ["¿Cómo agrego un movimiento sin archivo?", "En Tesorería → Cartolas, pulsa Movimiento manual. Selecciona la cuenta, completa fecha, descripción y monto; el número de documento es opcional. Usa un monto negativo para un cargo (por ejemplo, −5.000 por una comisión) y positivo para un abono. Pulsa Agregar. Esto registra el movimiento bancario, sin generar un asiento."],
  ["¿Importar una cartola paga mis facturas o concilia el banco?", "No. La cartola guarda los movimientos informados por el banco. Los pagos recibidos y efectuados se registran por separado en Tesorería. Para cruzar la cartola con la contabilidad usa Tesorería → Conciliación bancaria (cuentas en la moneda funcional): confirma las sugerencias, marca partidas que sumen lo mismo o usa «Registrar» para crear el pago o cobro que falta."],
  ["¿Qué significan cargo, abono y cuadratura?", "Un cargo es dinero que sale de la cuenta; un abono es dinero que entra. La cuadratura comprueba que el saldo inicial, más lo que entró y menos lo que salió, coincide con el saldo final del banco."],
] as const;
