# H1.5.5.1 · ¿Cuánto imperio cabe en una consulta?

Estudio de acceso y demostración reproducible · 28 de diciembre de 2026

**Decisión.** Conservar el informe nativo de materiales como primera opción de lectura masiva mientras esté disponible. Consultar primero el registro local y abrir únicamente las vistas que cambien una decisión o hagan falta para completar la revisión. IkaEasy aporta una idea útil para coordinar lecturas. El código de recursos examinado actualiza ciudad por ciudad.

**Qué queda abierto.** No se ha verificado una respuesta HTTP de Ikariam que contenga todos los saldos por ciudad. El navegador en la nube mostró los datos de las tablas. La interfaz de control de esta sesión no ofreció acceso al cuerpo de las respuestas. El servidor podría enviar más de lo que se dibuja.

## 1. Qué se está contando

| Unidad | Qué garantiza | Qué queda por medir |
|---|---|---|
| Una pregunta a Ikanager | Un resultado para el usuario | Trabajo interno del programa |
| Una consulta SQLite | Una ejecución sobre lo ya registrado | Antigüedad y cobertura de cada campo |
| Una visita o sesión | Se puede compartir la navegación | Número de páginas, filtros y peticiones |
| Una vista | Una tabla o conjunto de celdas que se ve a la vez | Si combina varias respuestas y datos anteriores |
| Una respuesta HTTP | Un cuerpo recibido en una petición concreta | Si basta por sí solo, de cuándo son los valores y si proceden de caché |

Una conexión de red puede transportar muchas peticiones. Un informe puede cargar varias respuestas y una respuesta incluir datos de varias vistas. Ni el número de clics ni el de filas permiten calcular el tráfico. Para decidir sobre una entrega importa, además, el instante al que corresponde cada cantidad.

Hay tres alcances distintos. Con N ciudades, el inventario mínimo de existencias tiene **5 × N** celdas. El perfil económico de este ejemplo tiene **8 × N** al añadir dos tasas de producción y un consumo de vino por ciudad. Los [180 tipos del catálogo](variables.md) también abarcan movimientos, flota, edificios, investigación y otros dominios. Varias magnitudes son cálculos propios del gestor. El perfil económico no acredita el resto del imperio.

## 2. Qué hace IkaEasy

La [ficha de IkaEasy V4 de RandGor](https://chromewebstore.google.com/detail/ikaeasy-v4-by-randgor/dkngcffbmbolplchpfbgjieihfdinnaf) presenta resúmenes para varias ciudades. Es una continuación independiente. La [ficha de V3](https://chromewebstore.google.com/detail/ikaeasy-v3/ajadldpgpliefphimkcmoggeidkilpod) corresponde a otro producto. Este análisis cubre la ruta de recursos del [código público de V4, versión 4.0.0.8](https://github.com/RandGor/IkaEasy/tree/d619286d8108d1ead83d1e003def573df600e544). No se instaló la extensión ni se cotejó el paquete distribuido con el código.

1. El [gestor](https://github.com/RandGor/IkaEasy/blob/d619286d8108d1ead83d1e003def573df600e544/js/data/Manager.js#L39-L91) recupera los datos guardados y reconstruye su colección de ciudades. Esto permite mostrar datos antes de terminar una actualización.
2. El [panel de recursos](https://github.com/RandGor/IkaEasy/blob/d619286d8108d1ead83d1e003def573df600e544/js/page/modules/empire/resources.js#L8-L107) consulta la última sincronización. En el caso inicial previsto usa un umbral de un minuto y en el ordinario, diez. Hay una actualización forzada y protección frente a trabajos solapados. Son criterios para decidir al ejecutar esa función, sin garantía de una visita periódica.
3. En una actualización completa, el [bucle de ciudades](https://github.com/RandGor/IkaEasy/blob/d619286d8108d1ead83d1e003def573df600e544/js/data/Manager.js#L256-L273) espera a que termine cada consulta antes de iniciar la siguiente. La [operación individual](https://github.com/RandGor/IkaEasy/blob/d619286d8108d1ead83d1e003def573df600e544/js/data/city.js#L52-L65) solicita la vista de la Intendencia de esa ciudad mediante el [cliente HTTP](https://github.com/RandGor/IkaEasy/blob/d619286d8108d1ead83d1e003def573df600e544/js/helper/httpClient.js#L21-L35).
4. Al terminar el bucle puede añadirse el Palacio si se conoce el edificio de la capital. El panel vuelve a dibujarse tras una sincronización completada.

**Cuenta teórica de esa ruta.** Si se reutiliza el estado guardado, el proceso de actualización puede omitirse. Si se completa el recorrido, hay N solicitudes de ciudad y cero o una de Palacio. Con nueve ciudades, nueve o diez llamadas del código. Quedan fuera otros módulos, errores, redirecciones y la política de caché del navegador. Se trata de una deducción del código fuente, sin medición de red en la cuenta.

[IkaKit](https://github.com/nhuduy/IkaKit/blob/main/docs/design/game-data-design.md) combina datos locales con lecturas posteriores. Su [ciclo de actualización](https://github.com/nhuduy/IkaKit/blob/755d4ee0503809102e0e884241a5d0f5cc9b21a4/src/content/helpers/gameDataBridge.js#L1449-L1486) recorre las ciudades que necesitan revisión. [IkaTools](https://github.com/Mahrkeenerh/IkaTools) advierte de que su recopilación completa realiza numerosas peticiones. Ninguna de estas tres rutas demuestra que exista un único cuerpo con todos los saldos.

**Qué aprovechar.** Compartir el resultado entre módulos, deduplicar una lectura pendiente y controlar la edad de cada dato. Dos tareas que necesitan vino pueden usar la misma observación si ambas aceptan su hora y procedencia. Una tabla recién dibujada puede mezclar lecturas de horas distintas.

## 3. Alternativas de acceso

| Vía | Alcance útil | Estado en la prueba |
|---|---|---|
| Tabla visible del informe por material | Una columna de saldos para todas las ciudades. Puede incluir producción y, para vino, consumo. | Comprobada. Requiere disponer de esa vista. |
| Todas las materias primas | Agregado por ciudad. Distintos repartos de materiales producen el mismo total. | Insuficiente para desglosar los cinco saldos. |
| Cabecera y ayudas | Fila de cinco saldos de una ciudad, con algunas tasas y capacidades. | Útil si ya está abierta o falta una ciudad. |
| Palacio | Gobierno, ciudades, niveles, islas y recurso de lujo. | Comprobado en pantalla. El coste de la siguiente ampliación no representa existencias. Corroborar la identidad antes de unir filas. |
| [Network de Chrome](https://developer.chrome.com/docs/devtools/network/reference#response) | Leer el cuerpo original y contrastarlo con la tabla. | El control de nube disponible no expuso este panel ni un registro de respuestas. |
| [Extensión con DevTools](https://developer.chrome.com/docs/extensions/reference/api/devtools/network) | Leer el contenido de respuestas observadas mediante `getContent` en [un contexto de DevTools](https://developer.chrome.com/docs/extensions/how-to/devtools/extend-devtools). | Requiere un navegador que permita instalarla y abrir ese contexto. No disponible en esta sesión. |
| [Playwright completo](https://playwright.dev/docs/network) | Identificar una respuesta ordinaria y examinar su [contenido](https://playwright.dev/docs/api/class-response). | El controlador ofrecía un subconjunto de operaciones. No expuso esa función ni un canal de depuración de red. |
| [Resource Timing](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceResourceTiming) y consola | Tiempos, tamaños o mensajes que la página decida registrar. | No equivalen a los cuerpos de respuesta. La consulta de mensajes no aportó el inventario. |
| [WebMCP](https://developer.chrome.com/docs/modern-web-guidance/guides/webmcp/webmcp) | Herramientas que publica el propio sitio. | Ninguna anunciada en las páginas examinadas del informe y del Palacio. |
| Exportación o interfaz documentada por Gameforge | Podría ofrecer inventario desglosado y hora de corte. | No se localizó un contrato público con ese alcance ni un control de exportación en las vistas examinadas. |
| [Consulta local](../src/empire.mjs) | Último valor conocido de cada campo, con fechas y huecos. | Verificada en SQLite. Cero lecturas del juego al ejecutar esta consulta. |

Las limitaciones pertenecen a los controles de la sesión examinada. [El navegador de nube se ejecuta en otro equipo](https://help.openai.com/en/articles/20001280-using-cloud-browser-in-chatgpt). Instalar una extensión en otro perfil de Chrome no crea aquí su almacenamiento local. Tampoco una versión completa de Playwright en otro equipo tendría acceso automático a la sesión.

## 4. Estrategia reproducible sin servidor adicional

Pensemos en una matriz de ciudades y materiales. La cabecera cubre una fila y el informe de un material cubre una columna. Elegir la dirección según los huecos puede ahorrar más trabajo que volver a recorrer todas las ciudades.

| Necesidad, con nueve ciudades ficticias | Elección lógica | Aperturas si empezamos sin vista |
|---|---|---:|
| El registro ya cubre la antigüedad exigida | Leer en local | 0 |
| Falta el vino en todas las ciudades | Filtro de vino | 1 |
| Faltan los cinco saldos de una ciudad | Cabecera de esa ciudad | 1 |
| Solo el vino es suficientemente reciente | Cuatro filtros restantes | 4 |
| Faltan los 45 saldos y hay informe por material | Cinco filtros | 5 |
| Faltan los 45 saldos y no hay informe por material | Una cabecera por ciudad | 9 |

Son aperturas en el modelo, sujetas a disponibilidad y validación. Un cambio de filtro puede dejar las filas antiguas durante un instante. Una tabla que ya estaba abierta puede seguir desactualizada aunque avance el reloj. El [lector](../src/visible-material.mjs) requiere que el operador confirme la renovación. Comprueba el filtro, identificadores, cifras y suma de las filas más los transportes frente al total exacto. Los guiones quedan sin valor. No se asigna a un destino una carga en tránsito ni se crea un segundo envío por una variación compatible.

El nuevo método `ledger.empire.read` usa el ámbito de mundo y cuenta, ciudades esperadas, campos exigidos, fecha de corte de conocimiento (`knownAt`) y fecha mínima de observación (`validFrom`). Una sola sentencia SQL parametrizada reúne el histórico de vino con el resto de campos y realiza búsquedas internas por clave. Conserva todas las evidencias del último instante conocido para detectar desacuerdos. Una lectura registrada mañana no modifica una reconstrucción hecha con el conocimiento de hoy.

- `observed` señala una cifra dentro de la ventana elegida. El cero es válido. La hora observada puede proceder de una inspección de pantalla.
- `stale`, `missing` y `conflict` devuelven un valor nulo. Se distingue lo antiguo de lo desconocido y lo contradictorio.
- `complete` solo se refiere al perfil solicitado. Las tasas de producción esperadas se definen por ciudad. Las capacidades pueden pedirse aparte.
- `planGaps` propone las vistas que faltan con el [planificador de H1.5.5](sincronizacion.md). No abre páginas. Una decisión económica todavía requiere el [control de incertidumbre](incertidumbre.md), las reservas y la conciliación de movimientos.

### Ejemplo verificable

Desde la raíz del repositorio con Node.js 24 se pueden ejecutar el [ejemplo](../examples/empire.mjs) y las [pruebas](../tests/empire.test.mjs).

```sh
node ikanager/examples/empire.mjs
node --test ikanager/tests/*.test.mjs
```

El ejemplo importa datos ficticios de cinco filtros de 10:00 a 10:04 UTC y vuelve a incorporar vino a las 10:25. A las 10:30 una ventana que empieza a las 10:00 contiene los 72 campos. Si empieza a las 10:25 solo admite 20, correspondientes a nueve saldos, nueve consumos y dos producciones. La misma base permite responder ambas preguntas. En cada caso se ejecuta una consulta. La ficha breve comunica recuentos, fechas y siguientes vistas. El detalle se conserva para el cálculo local.

## 5. Qué evidencia cerraría la pregunta de red

1. Acordar con Gameforge una respuesta de ejemplo o disponer de observación autorizada de red en el navegador. Priorizar el informe general, el de un material y la carga inicial de una ciudad. Comprobar si cada uno incluye más campos de los que representa.
2. Separar carga inicial, reapertura con datos anteriores y cambio de material. Distinguir las peticiones de datos de los recursos estáticos y las respuestas servidas desde caché.
3. Evaluar cada cuerpo de forma aislada y con el registro del lector vacío. Exigir las ciudades correctas sin repetición, cinco saldos exactos por ciudad y evidencia del ámbito y del momento de los datos. Mantener aparte carga y totales. Si se prometen tasas, movimientos o edificios, verificarlos por separado.
4. Contrastar las cifras con las tablas visibles y sus totales a horas próximas. Repetir después de un cambio natural de saldo. Si hacen falta otros cuerpos para completar las celdas, documentar la cobertura real de cada uno.
5. Conservar únicamente un esquema de campos y un ejemplo ficticio. Evitar compartir respuestas completas, datos de sesión o archivos de tráfico. La [exportación HAR depurada](https://developer.chrome.com/docs/devtools/network/reference#export-as-har) elimina determinadas cabeceras, pero no garantiza la eliminación de todos los datos del juego.
6. Registrar por separado visitas, aperturas, peticiones, bytes, latencia, campos útiles, edad, discrepancias y tokens enviados al modelo. H1.5.6 podrá comparar el coste por decisión correcta sin convertir aperturas en peticiones ni bytes en tokens.

**Criterio de aceptación.** Una respuesta contiene el inventario cuando el lector puede reconstruir el perfil acordado usando únicamente ese cuerpo y la identidad esperada. Para decir que toda la operación requiere una sola petición de datos se debe comprobar además el resto del tráfico de la operación. La consulta local ya satisface el objetivo de lectura conjunta. La hipótesis de red sigue pendiente de evidencia.
