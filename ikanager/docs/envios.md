# H1.5.3 · ¿Cómo reconoce Ikanager un envío manual?

[Ejemplo ejecutable](../examples/shipments.mjs) · [Reglas de conciliación](../src/shipment-events.mjs) · [Registro SQLite](../src/shipment-log.mjs) · [Pruebas](../tests/shipments.test.mjs) · [Motor temporal](tiempo.md)

> Mandas 300 de vino. El puerto registra el descuento. El consejero informa de la llegada. Después me cuentas que lo hiciste tú. ¿Cuánto vino ha cambiado de ciudad?

**300 unidades.** Hay varias noticias de un solo viaje. El objetivo del registro es averiguar qué demuestra cada noticia, a qué viaje corresponde y si el saldo que usamos ya refleja el cambio. Este proceso se llama **conciliación**.

La versión local trabaja con envíos internos entre dos ciudades de una misma cuenta y con datos ya interpretados. Los nombres de las fuentes describen el origen que esperamos de cada prueba. Falta comprobar en la interfaz real qué identificadores, horas y cantidades se pueden recuperar con fiabilidad.

## 1. Separar lo que se intentó de lo que ocurrió

| Lo que llega a Ikanager | Qué conserva | Qué puede cambiar en el simulador |
|---|---|---|
| Ikanager intentó enviar la carga | Un intento pendiente, incluso tras reiniciar | Evita dar por resuelto el caso. Marca que hay que evitar repetirlo. |
| «He enviado 300 de A a B» | Un aviso manual con ruta y carga | Solicita contrastar el viaje. Por sí solo genera cero ajustes. |
| «He jugado un turno» | Un aviso general de intervención | Suspende las proyecciones basadas en lecturas anteriores al aviso hasta disponer de una lectura nueva para cada serie consultada. |
| Baja el saldo o aparece una referencia aislada | Una pista o una referencia | Permite investigar. La diferencia podría deberse a un gasto, producción intermedia u otro movimiento. |
| Aparece un envío identificable en tránsito | Una prueba de salida | Acredita que salió. Se comprueba aparte cuándo se descontó la carga. |
| Hay evidencia de que se descontó la carga | Un descuento en origen | Permite restarla una vez en la ciudad de origen. |
| Se acredita la recepción de la carga | Una recepción en destino | Permite sumarla una vez en destino. |
| Se acredita la disponibilidad de los barcos | Un dato de flota | Aclara la disponibilidad observada. Por sí solo deja abierto el destino de la carga. |

Estos hechos pueden conocerse en otro orden. Por ejemplo, si la primera información disponible es la entrega, podemos reconocer la recepción aunque se desconozca el instante de salida. Superar la hora prevista de llegada tampoco prueba una entrega.

## 2. Reconocer el viaje

Cada identificador responde a una pregunta distinta. El mundo y la cuenta delimitan todas las claves.

| Pregunta | Clave del ejemplo | Utilidad |
|---|---|---|
| ¿Qué aviso o intento local investigamos? | Caso `C1` | Mantiene abierta la investigación después de una interrupción. |
| ¿Ya guardé este informe? | Fuente `cities` y evidencia `R1` | Reimportar la misma evidencia conserva su primera fecha de registro. |
| ¿Qué transporte físico describe? | Movimiento `M42` | Une las observaciones compatibles de distintas fuentes. |
| ¿Qué cambio corresponde a cada saldo? | `M42`, fase y material | Permite un descuento de vino en A y una recepción de vino en B. La madera de la misma carga tendría sus propios ajustes. |

Para confirmar una fase, la fuente debe proporcionar una identidad estable del viaje y el detalle completo de origen, destino y carga. Los números de aviso de dos pantallas pueden ser diferentes. El adaptador de entrada deberá demostrar que sus referencias corresponden al mismo movimiento antes de asignarles la misma clave. Si la identidad es dudosa, la entrada se mantiene como pista.

**Dos viajes idénticos son posibles.** Si vemos `M42` y `M43` con 300 de vino cada uno, se conservan ambos. Una declaración sin clave produce una lista de candidatos. Aun si solo aparece un candidato se espera un identificador corroborado o un enlace revisado con su justificación. La coincidencia de ruta, cantidad y hora podría ocultar un segundo viaje.

## 3. Admitir intervenciones del jugador

1. **Si avisas primero**, el aviso queda pendiente. Si después aportas el identificador, se añade otra evidencia al mismo caso. Ikanager lo coteja con el movimiento observado y comprueba la ruta y la carga. Una revisión justificada también puede aportar el enlace.
2. **Si juegas sin avisar**, el registro puede reconocer un viaje al recibir pruebas de la próxima lectura. Se conserva sin atribuirlo a nadie. Si después lo identificas, la declaración se une al movimiento existente. La autoría no forma parte de la clave contable.
3. **Si consta un intento de Ikanager y también una declaración manual** sobre el mismo movimiento, queda abierta la autoría. El viaje físico conserva sus efectos una sola vez. Si dos intentos reclaman una misma prueba, ninguno se da por resuelto individualmente.
4. **Si el transporte ya no aparece y solo queda un saldo distinto**, conservamos el nuevo saldo observado. La causa sigue sin conocerse. Sin datos del juego ni aviso del jugador, el módulo carece de información para detectar un turno manual invisible.

Un caso pendiente o ambiguo impide ofrecer una proyección fiable para las ciudades y materiales implicados. Una pista de vino de A a B no paraliza el cálculo de mármol en C. Un aviso general sin detalle tiene un alcance mayor.

## 4. Seguir las 300 unidades de vino

El [ejemplo](../examples/shipments.mjs) usa dos ciudades ficticias y las horas de Madrid del 28 de diciembre de 2026. A parte de 2.000 unidades, produce 100 y consume 60 por hora. B parte de 1.000 y tiene flujo neto cero. El límite es 3.000 en ambas. Los tiempos de cada fase se han elegido para el ejercicio.

| Hora | Qué ocurre | Consecuencia |
|---|---|---|
| 10:00 | Se observan los saldos iniciales. | A tiene 2.000 y B tiene 1.000. |
| 12:00 | Se acredita el descuento en A. | 2.000 + 2 × 40 − 300 = **1.780**. |
| 12:01 | El jugador declara el envío sin identificador. | Se abre el caso C1. El aviso deja pendiente la relación con el descuento. |
| 12:05 | La flota acredita la salida M42. | El barco salió. Este hecho aporta cero descuentos adicionales. |
| 12:07 | Se verifica la referencia de C1 y se vincula a M42. | El motor puede proyectar A. En B falta acreditar la recepción. |
| 13:00 | Dos fuentes confirman la misma entrega, y una de ellas repite el aviso. | B alcanza **1.300**. La proyección de A llega a **1.820**. |
| 13:00 | Se vuelven a observar A y B con esos saldos. | Ambas lecturas incluyen los cambios correspondientes. |
| 14:00 | Se observa la disponibilidad de los mercantes. | Se estiman **1.860 en A** y **1.300 en B**. La flota no cambia los saldos. |

La tabla reconstruye los hechos en orden temporal. La demostración recibe primero el aviso manual y después las pruebas del puerto. Cada fila de su salida responde a la misma pregunta, cuánto se podría estimar **para las 14:00** con el lote incorporado hasta ese paso. Al final se imprime la ficha del caso C1 con horas en UTC.

Hay dos maneras de comprobar el resultado del origen. Desde las 10:00 sale 2.000 + 4 × 40 − 300 = 1.860. Desde las 13:00 sale 1.820 + 40 = 1.860. Restar el envío una vez más daría 1.560 y revelaría un doble descuento.

## 5. Evitar duplicados incluso después de reiniciar

- **Al guardar.** La [tabla de evidencias](../src/schema.sql) impone una clave única por mundo, cuenta, fuente e identificador de evidencia. Un reintento conserva el contenido y la hora observada originales. Si alguien reutiliza la clave con contenido distinto, se revierte el lote. Para registrar una declaración contradictoria se necesita otra clave.
- **Al conciliar.** Se agrupan las pruebas por movimiento. Cada fase aporta como máximo un ajuste por material. Un informe del puerto y otro de ciudades pueden quedar documentados sin sumar dos veces. Si hay cantidades, rutas u horas efectivas incompatibles, el movimiento se marca en conflicto y se retiran sus ajustes de la proyección.
- **Al estimar.** Se parte de una lectura física. Por la convención de H1.5.2, los efectos anteriores o simultáneos a esa lectura ya están incluidos. Solo se aplican los posteriores. Se compara la hora del efecto con la hora de la lectura aunque el informe llegue tarde. Esta convención exige una lectura posterior al cambio si ambos comparten segundo.

Esta propiedad de repetir la misma entrada sin multiplicar sus efectos se llama **idempotencia**. Evita la doble contabilización local. Evitar que se pulse dos veces el botón de envío requiere además las reglas de ejecución de H2.

### Las cuatro horas que conviene conservar

| Dato | Qué significa |
|---|---|
| `at` | Instante efectivo, si se conoce con precisión de segundo. |
| `observedAt` | Momento en que se observó la evidencia. La primera observación de una fase fija una cota superior, `by`. |
| `recordedAt` | Instante de incorporación por primera vez al registro. |
| `knownAt` | Corte de conocimiento. Solo se usan pruebas registradas hasta ese momento, inclusive. |

Un informe puede demostrar que una entrega ya se había producido a las 13:04 sin indicar el segundo exacto. Se guarda la recepción con `at: null` y la cota `by`. Para proyectar desde un saldo anterior puede ser decisivo si el almacén estaba lleno. Se espera un dato más preciso o una lectura que ya incluya la entrega. Si dos cambios diferentes ocurrieron en el mismo segundo, el motor temporal exige un orden explícito.

## 6. Repetir y auditar la prueba

Desde la raíz del repositorio con Node.js 24 se ejecutan estos comandos. El ejemplo usa SQLite en memoria. La prueba de reinicio utiliza un archivo temporal y otro proceso de Node.

```sh
node ikanager/examples/shipments.mjs
node --test ikanager/tests/shipments.test.mjs
node --test ikanager/tests/*.test.mjs
```

El punto de entrada es `openLedger(path).shipments` en [store.mjs](../src/store.mjs). El ejemplo completo abre y cierra la conexión.

| Función | Qué devuelve |
|---|---|
| `ingest(account, rows)` | Número de evidencias nuevas y repetidas en una única transacción. |
| `inspect(account, knownAt, {caseId})` o `{movementId}` | Ficha breve de una operación para el chat. La ausencia de prueba se expresa como desconocida. |
| `review(account, knownAt)` | Reconstrucción del conjunto de casos, movimientos, referencias, intervenciones y efectos hasta el corte. |
| `evidence(account, source, evidenceId)` | Evidencia individual para auditoría, con su primera hora de registro. |
| `projectWine(city, scenario)` | Última lectura de vino de H1 y eventos de la misma instantánea SQLite. |
| `projectStock(scenario)` | Proyección de un material con lectura inicial explícita y los eventos conocidos. |
| `projectMany(account, knownAt, scenarios)` | Varias proyecciones reutilizando una sola lectura del registro de eventos de la cuenta. |

Los escenarios siguen el [contrato temporal](tiempo.md). En estas tres funciones los transportes entran exclusivamente por el registro. En `changes` solo se admiten cambios de condiciones. Un resultado `unresolved` da los motivos y omite el saldo estimado. Los registros de hechos permanecen disponibles para auditoría.

### Contrato de entrada

Cada hecho lleva `kind`, `source`, `evidenceId`, `observedAt` y `recordedAt`. El ámbito se indica aparte con `worldId` y `accountId`. Las fechas se guardan en UTC con formato `AAAA-MM-DDThh:mm:ssZ`. La ruta completa incluye `originId`, `destinationId` y `cargo`, un mapa de materiales del [catálogo](variables.md) a cantidades enteras positivas.

| Clase | Fuentes admitidas | Datos adicionales |
|---|---|---|
| `attempt`, `notice` | `ikanager`, `player`, respectivamente | `caseId`, ruta completa e identificador de movimiento si se conoce. Cada intento usa un caso distinto. |
| `session` | `player` | Aviso general sin ruta. |
| `hint` | `balance`, `port`, `fleet`, `cities`, `movements` | `caseId`, ruta y carga indicativas, movimiento opcional. |
| `reference` | `cities`, `fleet`, `movements` | Solo `movementId`. Una mención aislada queda para auditoría. |
| `link` | `review` | `caseId`, `movementId` y justificación `basis`. El enlace requiere además una prueba física compatible. |
| `departure` | `fleet`, `movements`, `port` | Ruta, carga y movimiento. |
| `debit` | `port`, `movements` | Ruta, carga y movimiento. |
| `receipt` | `cities`, `port`, `movements` | Ruta, carga y movimiento. |
| `ships_free` | `fleet` | Ruta, carga y movimiento, o solo `caseId` si la prueba identifica únicamente la disponibilidad del barco de ese caso. |

Las cuatro fases con movimiento admiten `at` y, si hay hora precisa, `order`. Un transporte mixto se aporta con su carga completa en todas las pruebas físicas. Las entregas parciales, devoluciones y cancelaciones necesitan contratos adicionales. Se deberán conservar como indicios si no se puede acreditar una fase completa.

### Límite del subhito

El código valida los campos y su compatibilidad. Quien importe los datos sigue siendo responsable de acreditar la fuente, la identidad y el significado de cada fase. No hay observación automática, escritura en el juego, reserva efectiva de barcos ni reintentos de órdenes. La señal `blockRepeat` indica al futuro ejecutor que evite repetir ese caso. La ficha breve ahorra texto de salida, aunque la reconstrucción local aún lee el historial de la cuenta hasta el corte.
