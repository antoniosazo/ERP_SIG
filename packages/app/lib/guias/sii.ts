// Texto de la guía: lo muestran la pantalla de Capacitación y el asistente.

export const pasos = [
  {
    titulo: "Reúne los datos",
    resumen: "Ten a mano la información de la empresa y de quien entra al SII.",
    instrucciones: [
      "Verifica que estás trabajando en la empresa correcta. Solo los roles Administrador y Contador pueden ver y cambiar esta configuración.",
      "Anota el RUT de la empresa (el contribuyente) y averigua con qué emite y recibe sus documentos: el sistema gratuito del SII o un facturador comercial como Nubox, Bsale o Defontana.",
      "Consigue la Clave Tributaria o el certificado digital (.pfx o .p12) con su contraseña. Averigua también si pertenecen a la empresa o a una persona que la representa, por ejemplo el contador.",
    ],
    consejo: "Si la clave o el certificado son de una persona y no de la empresa, anota también el RUT de esa persona: lo necesitarás en el paso 3.",
  },
  {
    titulo: "Identifica la empresa",
    resumen: "Indica a qué contribuyente corresponde la conexión.",
    instrucciones: [
      "Abre Configuración → Conexión SII.",
      "En Tipo de facturación, elige cómo emite sus documentos la empresa. Si es un facturador comercial, escribe su nombre.",
      "En RUT del contribuyente, escribe el RUT de la empresa con guion y dígito verificador, por ejemplo 76192083-9.",
    ],
    consejo: "El tipo de facturación determina qué opciones de importación verás después. Por ejemplo, la descarga de XML solo está disponible para el sistema gratuito del SII.",
  },
  {
    titulo: "Elige cómo conectarte",
    resumen: "Define qué credencial usará el sistema para entrar al SII.",
    instrucciones: [
      "En Conectar con, elige Clave Tributaria o Certificado digital.",
      "Deja vacío RUT del titular / mandatario si la clave o el certificado son de la propia empresa.",
      "Si son de una persona que representa a la empresa, escribe el RUT de esa persona. El sistema entrará al SII con ese RUT y consultará los datos de la empresa.",
    ],
    consejo: "Puedes guardar la clave y el certificado. Después podrás cambiar de método sin volver a ingresar la otra credencial.",
  },
  {
    titulo: "Ingresa la credencial",
    resumen: "Escribe la clave o sube el certificado con su contraseña.",
    instrucciones: [
      "Con Clave Tributaria, escríbela en el campo correspondiente. Si indicaste un titular o mandatario, usa la clave de esa persona.",
      "Con Certificado digital, sube el archivo .pfx o .p12 y escribe su contraseña.",
      "En Ambiente, deja Producción (palena) para trabajar con datos reales. Certificación (maullín) solo sirve para hacer pruebas.",
    ],
    consejo: "Si ya hay una credencial guardada, deja el campo vacío para mantenerla. Si subes un certificado nuevo, escribe otra vez su contraseña; el sistema no reutiliza la anterior.",
  },
  {
    titulo: "Guarda y prueba",
    resumen: "Comprueba que el SII acepta los datos.",
    instrucciones: [
      "Pulsa Guardar. Las credenciales se guardan cifradas y nunca se vuelven a mostrar.",
      "Pulsa Probar conexión y lee el mensaje. Si falla, revisa la clave o la contraseña del certificado y el RUT del titular.",
      "Revisa el recuadro Estado: muestra qué credenciales están configuradas y, si usas certificado, su fecha de vencimiento.",
    ],
    consejo: "No pruebes la conexión muchas veces seguidas. El SII limita las sesiones abiertas y, si se supera el límite, bloquea el ingreso por varias horas.",
  },
] as const;

export const preparacion = [
  "Tengo el RUT de la empresa y sé con qué emite sus documentos.",
  "Tengo la Clave Tributaria, o el certificado digital y su contraseña.",
  "Sé si la credencial es de la empresa o de una persona que la representa.",
];

export const preguntas = [
  ["«Probar conexión» está deshabilitado.", "El botón se activa cuando ya hay guardada una credencial del método elegido. Si elegiste Certificado digital, sube el certificado y pulsa Guardar antes de probar."],
  ["La prueba dice que revise la contraseña.", "La contraseña no corresponde al certificado guardado. Vuelve a subir el archivo junto con su contraseña y pulsa Guardar. Si subiste un certificado nuevo, recuerda que la contraseña anterior no se reutiliza."],
  ["Aparece «superado el máximo de sesiones autenticadas».", "El SII limita las sesiones abiertas al mismo tiempo, y las sesiones pueden tardar horas en liberarse. Espera antes de volver a probar y evita pulsar Probar conexión varias veces seguidas."],
  ["¿Qué pongo si el contador usa su propia clave?", "En RUT del contribuyente, escribe el RUT de la empresa. En RUT del titular / mandatario, escribe el RUT del contador. En Clave Tributaria, escribe la clave del contador. Lo mismo aplica si usa su certificado digital."],
  ["¿Es seguro guardar la clave aquí?", "Las credenciales y el certificado se guardan cifrados (AES-256-GCM). Solo se descifran en el servidor cuando el sistema se conecta con el SII y nunca se muestran en pantalla."],
  ["¿Qué ambiente elijo?", "Producción (palena) para trabajar con los datos reales de la empresa. Certificación (maullín) es un ambiente de pruebas del SII y no tiene los documentos reales."],
  ["¿Para qué sirven «Probar XML compras» y «Probar XML ventas»?", "Solo aparecen si el tipo de facturación es «SII Gratuito». Descargan los documentos de los últimos días del sistema de facturación gratuita para confirmar que el acceso funciona. No crean ni cambian nada en el sistema."],
  ["Mi certificado va a vencer. ¿Qué hago?", "El recuadro Estado muestra la fecha de vencimiento. Antes de esa fecha, sube el certificado renovado con su contraseña, pulsa Guardar y después Probar conexión."],
] as const;
