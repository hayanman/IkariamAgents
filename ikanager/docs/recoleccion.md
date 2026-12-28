# H1.5.5.2 · Recolectar una vez y responder con los datos necesarios

Investigación y prototipo económico · 28 de diciembre de 2026

**Decisión de diseño.** Compartir un recolector por pestaña, mundo y cuenta. El programa comprueba la vigencia, registra observaciones y elige qué datos presentar. El modelo puede recibir una respuesta breve, un solo recurso o cambios concretos. Los saldos completos permanecen disponibles para el simulador.

Un ejemplo ayuda a entender el ahorro. Para averiguar si procede revisar el vino, basta conocer la cobertura y las incidencias. Para decidir cuánto transportar, el programa necesita cifras, consumos, capacidad, reservas y movimientos. Para explicarle al jugador qué cambió en su ciudad, suele bastar una pequeña parte del resultado.

## 1. Qué enseñan las herramientas existentes

Se revisaron las siguientes fuentes. Las tres primeras permiten comprobar las decisiones en el código público. Las tres últimas se valoran según las funciones que describen sus autores. No se instalaron extensiones ni se ejecutó código ajeno en una cuenta.

| Proyecto | Evidencia | Aplicación en Ikanager |
|---|---|---|
| [IkaKit](https://github.com/nhuduy/IkaKit/blob/755d4ee0503809102e0e884241a5d0f5cc9b21a4/docs/design/game-data-design.md) | [Combina información nueva con la guardada por ID](https://github.com/nhuduy/IkaKit/blob/755d4ee0503809102e0e884241a5d0f5cc9b21a4/src/content/helpers/gameData.js#L77-L174). Agrupa escrituras y avisa a los componentes suscritos. | Un registro común para todos los consumidores. Mantener el instante de cada campo, incluso cuando haya nueva información sobre la misma ciudad. |
| [IkaTools](https://github.com/Mahrkeenerh/IkaTools/tree/e07b6f239ed8bab1138ff9ceabfbaba54e16eeb7) | Separa [informes básicos y ampliados](https://github.com/Mahrkeenerh/IkaTools/blob/e07b6f239ed8bab1138ff9ceabfbaba54e16eeb7/content/advisor.js#L1194-L1300). Al examinar las tablas comerciales [filtra cambios y agrupa avisos](https://github.com/Mahrkeenerh/IkaTools/blob/e07b6f239ed8bab1138ff9ceabfbaba54e16eeb7/content/tradedetect.js#L661-L706). | Pedir solo el dominio necesario. Varias solicitudes simultáneas de la misma lectura comparten el resultado. |
| [IkaEasy V4](https://github.com/RandGor/IkaEasy/blob/d619286d8108d1ead83d1e003def573df600e544/js/helper/syncLock.js#L18-L99) | Coordina operaciones pendientes y bloquea sincronizaciones solapadas. La [actualización completa](https://github.com/RandGor/IkaEasy/blob/d619286d8108d1ead83d1e003def573df600e544/js/data/Manager.js#L256-L273) recorre las ciudades. | Una sola lectura en curso por instancia, incluso si la necesitan varios módulos. Evitar el recorrido completo cuando basta un filtro. |
| [Ika-Manager](https://gist.github.com/Leprechaun777/b2319a593d396abe26b75d5669b2dcf3) | Declara aprovechar información de la página y almacenamiento local, con consultas adicionales para ciudades sin visitar. | Separar las observaciones incidentales de las visitas deliberadas. Presupuestar estas últimas. |
| [New Empire Board](https://greasyfork.org/en/scripts/605661-new-empire-board) | Su descripción distingue lo ya visitado, lo desconocido y la inicialización de campos pendientes. | Un dato desconocido debe seguir siendo desconocido. Una cantidad de cero sí es una observación. |
| [IkaExport](https://addons.mozilla.org/es-ES/firefox/addon/ikaexport/) | Ofrece una hoja de cálculo del imperio con recursos y producciones. | Reservar la exportación completa para auditorías. La exportación en un clic no establece el número de peticiones. |

### Dos detalles importantes del código

- **IkaKit.** El [lector](https://github.com/nhuduy/IkaKit/blob/755d4ee0503809102e0e884241a5d0f5cc9b21a4/src/content/helpers/gameDataBridge.js#L1-L5) distingue cinco minutos para la caché de ciudades y 24 horas para investigación. En el [recorrido de ciudades](https://github.com/nhuduy/IkaKit/blob/755d4ee0503809102e0e884241a5d0f5cc9b21a4/src/content/helpers/gameDataBridge.js#L1449-L1490) puede omitir las recientes. Para cada ciudad pendiente intenta sucesivamente la vista general y la militar. Para nueve ciudades pendientes serían 18 llamadas de esas dos clases en una pasada exitosa. Consultar el vino no requiere ambas. La política de Ikanager mantiene la [revisión basada en incertidumbre](incertidumbre.md).
- **IkaTools.** Su modo básico [solicita vistas por ciudad](https://github.com/Mahrkeenerh/IkaTools/blob/e07b6f239ed8bab1138ff9ceabfbaba54e16eeb7/content/advisor.js#L1231-L1260) y los modos ampliados [pueden requerir edificios adicionales](https://github.com/Mahrkeenerh/IkaTools/blob/e07b6f239ed8bab1138ff9ceabfbaba54e16eeb7/content/advisor.js#L1355-L1383). Para el comercio filtra la presencia de tablas y agrupa avisos durante 400 ms. También [prefiere la identidad del evento al reconocer filas](https://github.com/Mahrkeenerh/IkaTools/blob/e07b6f239ed8bab1138ff9ceabfbaba54e16eeb7/content/tradedetect.js#L442-L485). En Ikanager la revisión de la pantalla y la identidad de un envío son independientes. Dos capturas pueden describir el mismo transporte.

## 2. Funcionamiento paso a paso

1. **Definir la pregunta.** Fijar mundo, cuenta, ciudades esperadas, campos de producción, fecha de corte y antigüedad admisible. El perfil del ejemplo exige cinco existencias, un consumo y dos producciones por ciudad.
2. **Consultar SQLite.** La [consulta conjunta](acceso.md) separa datos vigentes, antiguos, ausentes y contradictorios. Si están cubiertos los requisitos de lectura, el lector de la página no se invoca. La política de riesgo puede pedir un contraste adicional.
3. **Aprovechar una vista abierta.** Para el coste de lectura importa la forma del hueco. Una ciudad con cinco recursos se cubre en la cabecera. Nueve ciudades con un único recurso se cubren con su filtro, si está disponible. [El planificador](sincronizacion.md) respeta los intentos previos y el presupuesto de nuevas aperturas.
4. **Leer solo celdas conocidas.** El adaptador de la interfaz debe identificar la cuenta, confirmar la carga y aportar el ID estable de esa revisión. El [lector de materiales](../src/visible-material.mjs) reduce la vista a etiqueta, reloj, filas numéricas, carga y total. Una cabecera de ciudad o puerto puede aportar cantidades y ayudas con su propia fecha.
5. **Validar antes de escribir.** Verificar identificadores, recurso, suma de ciudades más tránsito y total preciso. Ante un cambio de filtro se exige la tabla anterior como contraste. Una tabla retenida no renueva fechas. Una observación acreditada, aunque conserve la misma cifra, puede renovar la fecha.
6. **Compartir y guardar.** Dos tareas que pidan la misma vista y revisión reciben una misma promesa. Otra vista debe esperar a que se libere la pestaña. SQLite registra un comprobante y los campos en la misma transacción. Repetir el envío al registro conserva la primera recepción. Una contradicción en esa revisión, incluso si solo cambia el tránsito, revierte la escritura.
7. **Resumir.** Entregar la cobertura, un saldo o los cambios elegidos. El detalle se queda en el proceso. Si el perfil está incompleto o cambia el riesgo, la propuesta de la siguiente visita se revisa tras cada captura.

### Contrato del adaptador

El [recolector](../src/collector.mjs) recibe una función de lectura. El navegador y el programa que guarda SQLite pueden estar en entornos separados. El adaptador es responsable de demostrar que la revisión procede de la vista esperada. La hora del reloj por sí sola no acredita una renovación.

| Operación | Uso |
|---|---|
| `brief(query)` | Devuelve cobertura, edad máxima de los datos vigentes, incidencias y, cuando procede, siguiente vista. |
| `collectVisible(query, revision, read)` | Invoca el lector una vez si la vista abierta resulta necesaria. Recalcula después de escribir y descarta el intento al proponer la siguiente vista. |
| `capture({view,revision}, read)` | Permite aprovechar una cabecera o un informe que se abrió por otro motivo. |
| `inspect(query, previous)` | Devuelve el detalle interno para cálculo y auditoría. Con un corte anterior compatible compara estado y valor por clave de campo. |
| `stockBrief(snapshot, resource, options)` | Entrega saldos con identificadores y hora común o por ciudad. Acepta una ciudad o una comparación con un corte anterior. |
| `packMaterials` y `unpackMaterials` | [Lote opcional](../src/material-batch.mjs) para transferir cantidades entre procesos. Las ciudades se alinean por ID y se guardan una vez. |

En una captura el adaptador entrega mundo, cuenta, vista, revisión, tipo de evidencia, confirmación de carga, horas, proyección y, si ha cambiado el filtro, la tabla anterior. Los tipos son `opened` para apertura confirmada, `filter` para cambio de material y `retained` para contenido retenido. El código de la revisión debe mantenerse en reintentos. El lote compacto preserva las cifras y los controles necesarios. Se descartan espacios, unidades repetidas y ayudas de otra tabla. Los metadatos de verificación de una visita viajan aparte.

Si una pantalla cambia de estructura, hay que rechazar la captura y conservar el último dato válido con su edad. Para diagnosticar el fallo conviene aislar la tabla o el encabezado afectado antes de pedir una imagen. No se guarda HTML, mensajes personales, enlaces de sesión ni capturas completas.

## 3. Medición reproducible

El [ejemplo](../examples/collector.mjs) simula nueve ciudades ficticias y dos productoras de vino. Alterna el orden de las filas, reconstruye los cinco filtros e incorpora una segunda observación de vino. El registro completo satisface el perfil de 72 valores. Si se exige el instante de la última observación de vino, quedan 20 admisibles y se proponen cuatro filtros.

| Salida del ejemplo ficticio | Bytes UTF-8 | Tokens de referencia |
|---|---:|---:|
| Cinco tablas proyectadas en un array JSON | 1.701 | 662 |
| Lote compacto, mismas cifras y controles | 889 | 400 |
| Consulta SQLite con metadatos por campo, de uso interno | 12.842 | 4.550 |
| Cobertura de los 72 campos | 66 | 22 |
| Cobertura con recuento de cambios | 79 | 29 |
| Cobertura con caducidades y propuesta | 120 | 42 |
| Nueve saldos de vino con ciudad y hora | 195 | 82 |
| Tres cambios de saldo con valor anterior y posterior | 159 | 72 |

**Comparación equivalente.** El lote reduce los tokens de las tablas de 662 a 400, un 39,6 %. Las fichas de 22 a 82 tokens responden preguntas más estrechas. La cifra de 22 no permite reconstruir el inventario. La validación compara los valores y fechas reconstruidos y conserva la diferencia entre cero y ausencia.

Se mide el JSON compacto, sin el coste de instrucciones, herramientas, razonamiento, navegación ni respuesta al usuario. Se usa el vocabulario de referencia [o200k_base](https://developers.openai.com/cookbook/examples/how_to_count_tokens_with_tiktoken/). Como referencia visual, [las reglas de la API](https://developers.openai.com/api/docs/guides/images-vision/) asignan a GPT-4o una base de 85 tokens y 170 por recuadro de detalle alto. Una imagen cuadrada de 1024 píxeles de lado requiere 85 en detalle bajo o 765 en alto. La legibilidad y el área útil varían. Este ejemplo de cálculo no mide el consumo del navegador de ChatGPT.

Con Node.js 24 se pueden ejecutar las pruebas y el ejemplo sin conexión.

```sh
node --test ikanager/tests/*.test.mjs
node ikanager/examples/collector.mjs
```

Para repetir el recuento de texto opcional se necesita Python con tiktoken y el vocabulario correspondiente disponible. El programa diario de recolección no necesita ese paquete.

```sh
node ikanager/examples/collector.mjs --muestras | python3 -c '
import sys, tiktoken
enc = tiktoken.get_encoding("o200k_base")
for line in sys.stdin:
    name, payload = line.rstrip("\n").split("\t", 1)
    print(name, len(payload.encode("utf-8")), len(enc.encode_ordinary(payload)))
'
```

## 4. Alcance y siguiente verificación

- Las [pruebas](../tests/collector.test.mjs) cubren escrituras atómicas, repetición después de reiniciar, lecturas simultáneas, relojes retenidos, presupuestos y cien lotes con las filas permutadas.
- La coordinación en memoria comparte una instancia. La protección persistente de SQLite evita duplicar registros. No impide por sí sola que dos navegadores distintos abran la misma página.
- El prototipo cubre informes de materiales y cabeceras normalizadas. La captura de flotas, obras, investigación y consejeros requiere lectores propios. El tránsito de una tabla es un control agregado. Los hechos económicos siguen el [registro de eventos](envios.md).
- El ahorro total depende de ejecutar el filtrado antes de que los datos lleguen al modelo. Si el navegador no comparte un canal con el proceso que guarda SQLite, hay que contabilizar también la transferencia, la verificación y los mensajes intermedios. El código no instala una extensión ni crea tareas periódicas.
- H1.5.6 debe comparar decisiones equivalentes, ocultar al simulador los controles omitidos y medir también errores, aperturas, intentos fallidos y tiempo de ejecución. La fase de recolección jamás emite una orden de juego.
