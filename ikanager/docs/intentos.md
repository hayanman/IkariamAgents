# H2.3 · Registrar el intento antes de actuar

Una operación interna dispone de una sola oportunidad de pasar al simulador. Primero se confirma la escritura de su intento y se libera la transacción. Si el proceso se interrumpe a partir de ese momento, la siguiente sesión consulta la operación y busca pruebas. Reproducir el diario nunca ejecuta el simulador.

[Lección de H2](aprender-h2.md) · [Decisión](../src/attempts.mjs) · [Diario SQLite](../src/attempt-journal.mjs) · [Ejemplo](../examples/attempts.mjs) · [Pruebas](../tests/attempts.test.mjs)

## Ejecutar el ensayo

Desde la raíz, con Node 24, sin credenciales. Los archivos son temporales y están separados del estado operativo.

```sh
node ikanager/examples/attempts.mjs
node --test ikanager/tests/attempts.test.mjs
```

El ejemplo empieza con una reserva de 320 de madera. Tras el corte se abre otra conexión al mismo archivo. La misma solicitud recupera el justificante. La salida y la recepción del final son pruebas ficticias introducidas de manera independiente.

| Hora UTC | Estado | Intentos guardados | Llamadas al simulador | Entregas acreditadas |
|---|---|---:|---:|---:|
| 08:01 | Reservada | 0 | 0 | 0 |
| 08:10 | Resultado desconocido tras el corte y la repetición | 1 | 1 | 0 |
| 08:12 | Salida vinculada | 1 | 1 | 0 |
| 08:13 | Recepción vinculada | 1 | 1 | 1 |

## Qué queda guardado

`createAttemptJournal(path, account, snapshot)` crea un archivo nuevo de forma exclusiva con la copia completa de [H2.2](reservas.md). La cuenta identifica el mundo y el jugador. El diario conserva la lectura inicial, las propuestas, las reservas y los cambios posteriores. Un intento heredado de H2.2 ya impide una segunda orden aunque carezca del justificante nuevo.

`openAttemptJournal(path, account)` exige un archivo existente, compatible y de la misma cuenta. Bajo cada transacción, el lector valida la secuencia, su suma de comprobación y los justificantes recalculados. Un hueco, un contenido ilegible o una decisión imposible detienen la operación. Los métodos `record`, `reserveBatch` y `refresh` incorporan cambios de H2.2. `record` solo admite propuestas, cancelaciones y evidencias. No hay una vía de escritura directa de intentos.

`review(at)` devuelve el estado consultado, el número de entradas posteriores a la copia inicial y, por operación, el siguiente paso y el justificante de H2.3 si existe. `first_attempt` es una indicación de lectura que puede caducar antes de actuar. `close()` cierra la conexión.

### Petición de primer intento

`await journal.tryOnce(request, at, simulate)` recibe la petición estable, la hora UTC actual del ensayo y una función que representa un único paso del simulador. La hora se pasa aparte para consultar la misma petición en otro momento.

| Campo | Qué vincula |
|---|---|
| `worldId`, `accountId` | Cuenta esperada |
| `operationId`, `proposalId`, `reservationId` | La operación y su reserva exacta |
| `eventId`, `attemptId`, `turnId` | La escritura, el intento y el turno que lo inicia |
| `expectedVersion`, `rulesVersion` | Última versión entera del estado consultado y reglas aplicadas |
| `intent`, `slot` opcional | Origen, destino, barcos, líneas con los tramos exactos y parcela cuando corresponda |

La operación obtiene el bloqueo de escritura con `BEGIN IMMEDIATE`, reconstruye la última versión confirmada y comprueba la petición y la reserva. Se revalidan caducidad, flota, modo, capacidad, saldos y espacio. El justificante añade la hora inicial, carga agrupada, capacidad individual, hora de la lectura de flota, versión de reserva, prioridad, modo y vencimiento. La nueva entrada y la actualización de la secuencia comparten transacción. Cada operación y cada intento tienen una restricción de unicidad para las entradas de intento. La conexión configura `synchronous=FULL`.

| Resultado | Significado | Llamadas nuevas |
|---|---|---:|
| `started` | La escritura quedó confirmada y se llamó al simulador. El resultado físico sigue pendiente. | 1 |
| `replay` | La misma clave y el mismo contenido recuperan el justificante inicial y el estado actual. | 0 |
| `blocked` | Existe otro intento o falla una condición. Se indican razón y siguiente comprobación. | 0 |

Una petición inválida, una clave con contenido diferente o un fallo de almacenamiento producen un error. Si el simulador lanza una excepción, se propaga y se mantiene el intento. Ante un error de confirmación incierta se vuelve a abrir el diario vigente antes de decidir. La respuesta del simulador carece de valor probatorio. Solo cuentan las evidencias del [registro de operaciones](operaciones.md).

## Ventanas de interrupción

Las pruebas terminan un proceso de ensayo en tres puntos y abren dos veces su archivo desde otra conexión. En los dos últimos casos el lector recupera el mismo estado.

| Interrupción | Intentos al reiniciar | Llamadas previas reales en la prueba | Decisión |
|---|---:|---:|---|
| Antes de confirmar la transacción | 0 | 0 | Comprobar la reserva y permitir el primer intento válido |
| Tras confirmar, antes de llamar | 1 | 0 | Conservar la incertidumbre y buscar pruebas |
| Dentro del simulador, tras anotar la llamada | 1 | 1 | Conservar la incertidumbre y buscar pruebas |

También se abren dos procesos sobre el mismo archivo antes de que ambos soliciten la misma operación. Uno inicia la simulación y el otro recupera el justificante. La prueba de fallo de escritura comprueba que la entrada y el avance de secuencia se deshacen juntos.

## Límites deliberados

- La garantía es de **como máximo una llamada por operación en el mismo diario vigente**. Si el corte llega entre la confirmación y la llamada pueden producirse cero. No hay una transacción común entre SQLite y un sistema externo.
- Una copia anterior completa puede ser coherente y estar desactualizada. Los archivos de ensayo son independientes. Este mecanismo no establece cuál es la última copia de una cuenta entre dispositivos. No se debe reanudar una ejecución desde un respaldo sin reconciliarlo.
- El contrato presupone identificadores estables, hora de consulta fiable y orden temporal de escrituras. La suma de comprobación detecta daños accidentales. Reproducir todo el historial añade trabajo al crecer el diario.
- Se han probado procesos locales y cierres abruptos. Quedan fuera el envío al juego, fallos físicos del almacenamiento y la integración del diario con la copia privada. [H2.4](evidencia.md) detalla las pruebas de cada efecto y las condiciones para replantear un envío tras un rechazo explícito. [H2.5](recuperacion.md) añade un diario compartido y el control de vigencia. H3 abordará la integración transaccional del prototipo.
