# H2.1 · Identidad y ciclo de vida de una operación

**Tras un corte de conexión, ¿se puede volver a proponer la misma carga?** Si el historial contiene un intento, el sistema conserva su identidad, bloquea otra propuesta para las mismas unidades y pide una comprobación. La hora prevista de llegada puede haber pasado. Solo una prueba vinculada permite acreditar el resultado.

[Contrato ejecutable](../src/operations.mjs) · [Conversión desde el planificador](../src/operation-intent.mjs) · [Ejemplo ficticio](../examples/operations.mjs) · [Pruebas](../tests/operations.test.mjs)

## Reproducir la interrupción

Desde la raíz del repositorio con Node 24, sin conexión ni credenciales.

```sh
node ikanager/examples/operations.mjs
node --test ikanager/tests/operations.test.mjs
```

Una obra en B necesita 320 de madera de A. La propuesta se registra a las 08:00 UTC, la reserva de prueba a las 08:01 y el intento a las 08:02. Se corta la conexión. El ejemplo conserva únicamente esos tres eventos. La propuesta vencía a las 08:05.

| Instante de la consulta | Qué sabe el sistema | Intentos | Entregas |
|---|---|---:|---:|
| 08:10 | Recupera el intento y solicita identificar el movimiento. | 1 | 0 |
| 08:12 | Un enlace revisado y una prueba de salida acreditan el tránsito. | 1 | 0 |
| 08:18 | Un informe vinculado al mismo movimiento acredita la entrega. | 1 | 1 |

La primera consulta se puede repetir sin aportar las pruebas ficticias de las dos últimas filas. El resultado seguirá siendo desconocido. Una lectura de flota que confirme la disponibilidad del barco solo resuelve esa parte.

## Qué identifica cada clave

Las claves pertenecen al mundo y la cuenta indicados al abrir el registro. Son textos estables. El historial usa `operations.transport.v1` y fechas UTC con precisión de un segundo. Una ciudad se identifica por su clave estable, aunque cambie de nombre.

| Clave | Qué identifica | Regla |
|---|---|---|
| `needId`, `resource` | La necesidad de un material para un objetivo concreto | Permanecen estables al recalcular ese objetivo. Una nueva ronda de suministro debe distinguirse de la anterior. |
| `offset`, `units`, `total` | La parte de la necesidad cubierta por un viaje | Dentro de una petición se rechazan los solapamientos, los cambios de total y los de destino. |
| `proposalId` | Una propuesta concreta de transporte | Conserva las versiones del estado y de las reglas, el vencimiento y el contenido. |
| `operationId` | Un transporte con su propio historial | Se asigna al registrar la propuesta. Un reinicio o un cambio de turno conserva la misma clave. |
| `turnId` | Agrupación opcional | Dos operaciones de un turno tienen resultados independientes. Si el intento se produce en otro turno, se conserva también la agrupación original en el evento de propuesta. |
| `reservationId` | La reserva lógica de la propuesta | No se puede transferir a otra operación. |
| `attemptId` | Un intento que puede haber producido efectos | Se usa como `caseId` de la conciliación. En H2.1 se admite un intento por operación. |
| `movementId` | Un movimiento físico identificado | Lo aporta la evidencia. La coincidencia de ruta y cantidad es insuficiente. |
| `eventId` | Una entrada del historial | Repetirla devuelve `inserted: false`. Si cambia el contenido, se rechaza la colisión. |
| `source`, `evidenceId` | Una prueba de una fuente | Se conserva su primera recepción. Una segunda fuente puede acreditar el mismo hecho sin sumar otra entrega. |

**Por qué identificar las unidades.** Una obra pide 250 de madera. Dos mercantes llevan 100 cada uno en viajes sucesivos y otro lleva 50. Los tramos son [0, 100), [100, 200) y [200, 250). Los dos primeros viajes tienen la misma ruta y cantidad, pero cubren partes distintas. Si queda en duda el primero, una propuesta nueva para [80, 120) se rechaza aunque cambie el origen. En una carga mixta basta que una línea se solape para rechazar la propuesta completa.

El [adaptador](../src/operation-intent.mjs) convierte cada viaje de una primera distribución interna en una intención. Comprueba los importes por material, el destino y el total propuesto por petición. Los identificadores de trabajo del plan deben corresponder a objetivos estables. El número de viaje es solo su posición en ese calendario. Para revisar una distribución a mitad de camino se deben mantener los tramos ya asignados y el identificador de la necesidad. Generar identificadores de necesidad nuevos en cada consulta impediría detectar duplicados.

## Transiciones y garantías

| Estado calculado | Cómo se alcanza | Acción siguiente |
|---|---|---|
| `proposed` | Se registra la propuesta vigente. | Comprobar disponibilidad. |
| `reserved` | Se vincula la reserva lógica a la propuesta exacta. | Revalidar antes de cualquier intento. |
| `cancelled` | Cancelación motivada anterior al intento. | Se puede presentar otra propuesta con nuevas claves. |
| `expired` | Se alcanza el vencimiento sin registrar un intento. | Actualizar las lecturas y replantear. |
| `unknown` | Se ha registrado el intento y falta prueba de salida o entrega. | Identificar el movimiento. Si solo se acredita el débito, comprobar la salida. |
| `sent` | Una prueba vinculada acredita la salida. | Comprobar la recepción. |
| `delivered` | Hay una recepción atribuible a ese intento. | Mantener cubierto el tramo y evitar otro abono. |
| `rejected` | Se acredita un rechazo sin efectos vinculado al intento. | Renovar las lecturas para una posible operación distinta. |
| `review` | Las pruebas son incompatibles o la atribución es ambigua. | Conservar el historial y contrastar las pruebas. |

La protección comienza con el registro del intento, incluso si la aplicación se cierra sin poder anotar la desconexión. A partir de ahí el vencimiento y la cancelación dejan de ser vías para liberar las unidades. Una recepción puede ser el primer hecho observado. Una contradicción posterior obliga a revisar la atribución. Las consultas sobre un instante anterior siguen mostrando lo que se conocía entonces.

La [conciliación de envíos](envios.md) interpreta las pruebas normalizadas. Una referencia aislada carece de manifiesto. El enlace revisado relaciona el intento y el movimiento mediante una justificación. Se contrastan las ciudades, la carga y la cronología. Si dos intentos reclaman un mismo movimiento se revisan ambos. Para acreditar el rechazo sin efectos se exige una [respuesta explícita vinculada al intento](evidencia.md). La ausencia de movimiento conserva la duda.

## Interfaz local

- `shipmentIntents(plan)` recibe un [plan multiviaje](multiviaje.md) interno y devuelve intenciones. La simulación por sí sola no registra operaciones.
- `operationBook(account, saved?)` abre un registro vacío o valida una copia contra la cuenta esperada y reconstruye su historial en orden.
- `record(event)` acepta `propose`, `reserve`, `cancel`, `attempt` y `evidence`. Cada evento tiene `eventId` y `recordedAt`. La prueba lleva su propio `observedAt`. Se acepta una observación tardía respetando cuándo se incorporó.
- `snapshot()` entrega una copia JSON de las entradas. `review(knownAt)` devuelve las operaciones conocidas a ese corte, las referencias a sus pruebas y los contadores de intentos y entregas. Un estado suministrado desde fuera no sustituye al cálculo.
- `nextCheck` indica la comprobación que falta. `blockDuplicate` protege las unidades solicitadas incluso tras una entrega. `protectCargo` y `protectShips` expresan qué sigue comprometido a efectos de diseño. Un débito confirmado ya tiene su propio tratamiento contable. Los mercantes de una entrega interna quedan liberados al llegar, aunque su disponibilidad actual para otra tarea requiere comprobar la flota.

### Alcance del hito

Esta especificación ejecutable permite ensayar datos y fallos en memoria. Cada ejemplo se ejecuta en un entorno aislado. No se conectan órdenes al juego ni se escriben saldos o reservas en la cuenta. La comprobación presupone un historial completo, una fuente fiable de identidades y un único escritor.

[H2.2](reservas.md) comprueba saldos y capacidades entre necesidades distintas. [H2.3](intentos.md) guarda el intento en un diario de ensayo y previene llamadas repetidas. [H2.4](evidencia.md) distingue qué acredita cada prueba. [H2.5](recuperacion.md) recupera los intentos entre sesiones y [H2.6](limites.md) verifica los fallos combinados. La persistencia transaccional del prototipo y el banco de aceptación completo corresponden a H3.
