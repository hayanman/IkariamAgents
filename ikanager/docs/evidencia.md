# H2.4 · Qué demuestra cada prueba de transporte

Se intenta transportar **320 de madera** entre dos ciudades propias. Se corta la conexión. La lista de movimientos está vacía. ¿Se puede encargar el mismo envío?

**Hay que esperar.** La lista solo dice qué se vio al consultarla. El barco podría estar cargando o el movimiento podría haber dejado de aparecer. Ikanager conserva la carga, el espacio de destino y el mercante hasta que una prueba permita cambiar cada compromiso.

## Tres desenlaces del ejemplo

Desde la raíz, con Node 24, ejecutar `node ikanager/examples/evidence.mjs`. Cada fila parte de la misma reserva y del mismo intento. La última añade una salida acreditada que contradice la negativa.

| Prueba conocida | Estado | Madera protegida | Espacio protegido | Barcos protegidos | Siguiente decisión |
|---|---|---:|---:|---:|---|
| Búsqueda sin coincidencia | `unknown` | 320 | 320 | 1 | Identificar el movimiento |
| Rechazo explícito sin efectos | `rejected` | 0 | 0 | 0 | Consultar saldos y flota antes de hacer otra propuesta |
| Rechazo y salida vinculada | `review` | 320 | 320 | 1 | Resolver la contradicción y detener la sustitución |

Son pruebas locales. La respuesta de rechazo es inventada para verificar el contrato. Todavía hace falta comprobar qué respuestas ofrece el juego y cómo identificarlas con seguridad.

## Cómo se evalúa cada efecto

[H2.1](operaciones.md) identifica la operación y el tramo de la necesidad. [H2.2](reservas.md) calcula lo que queda utilizable. [H2.3](intentos.md) conserva el intento aunque la llamada se interrumpa. [H2.4](../src/transport-evidence.mjs) evalúa todo lo conocido al consultar la operación.

| Hecho | Qué se admite | Qué cambia |
|---|---|---|
| Débito · `debit` | Puerto o movimientos, con movimiento vinculado | La reserva en origen pasa a débito pendiente de reflejar en una lectura posterior. La salida aún necesita prueba. |
| Salida · `departure` | Puerto, flota o movimientos, con movimiento vinculado | El transporte figura en camino. Se busca la recepción. La salida por sí sola no acredita el débito. |
| Recepción · `receipt` | Ciudades, puerto o movimientos, con movimiento vinculado | Se cuenta una entrega. En rutas propias se termina la retención de barcos. El modelo mantiene la protección contable de ambos saldos anteriores hasta renovarlos. |
| Barcos disponibles · `ships_free` | Lectura de flota atribuida al intento o a un movimiento ya vinculado | Solo deja de retener los barcos identificados. El mero aumento del contador de barcos libres carece de atribución. |
| Rechazo sin efectos · `rejection` | Respuesta explícita de la orden con identidad y manifiesto completos | Libera las tres reservas internas y permite estudiar otra propuesta. No genera movimientos de existencias. |

La recepción entre ciudades propias puede ser la primera prueba disponible. Terminar la retención por la regla de la ruta es distinto de observar la flota directamente. Por eso es posible ver una entrega y, a la vez, carecer de confirmación directa de débito, salida o barcos libres.

### Atribución y tiempos

- Una referencia de movimiento, una coincidencia de carga y ruta o una búsqueda infructuosa sirven para orientar la revisión. Para atribuir un efecto físico se necesita un vínculo revisado (`link` con `basis`), movimiento identificable, manifiesto exacto y cronología compatible. Dos intentos que reclaman el mismo movimiento requieren revisión.
- El adaptador de origen debe verificar la procedencia y el ámbito de cada hecho. Para los hechos históricos de H1.5.3 la cuenta viene dada por el diario. Las dos entradas nuevas también llevan mundo y cuenta explícitos.
- `observedAt` indica cuándo se conoció una observación en la fuente. `recordedAt` indica cuándo entró en el diario. Una cota temporal `by` permite contrastar una lectura posterior sin inventar el segundo exacto de un efecto.
- La identidad de la prueba es el par `[source,evidenceId]`. Una repetición conserva la fecha de primer registro. El mismo evento con contenido distinto produce un error. Distintas fuentes que observan la misma entrega cuentan una sola vez.

## Entradas del diario

Se reciben mediante `record({kind:'evidence',eventId,recordedAt,fact})`. El diario conserva los hechos, incluidos los que después se contradicen. El [ejemplo ejecutable](../examples/evidence.mjs) construye las dos variantes nuevas.

| Campo de `fact` | Búsqueda sin resultado | Rechazo sin efectos |
|---|---|---|
| `kind` | `search` | `rejection` |
| `source` | `movements`, `port`, `fleet` o `cities` | `order_response` |
| Identidad común | `worldId`, `accountId`, `caseId`, `evidenceId` | Los mismos cuatro campos |
| `observedAt` | Desde el intento hasta el registro | El mismo intervalo |
| Resultado | `result: 'not_found'` | `effects: 'none'` y motivo explícito en `reason` |
| Vínculo exacto | `caseId` identifica el intento | Además, `operationId`, `attemptEventId`, `originId`, `destinationId`, `cargo` y `ships` |

La respuesta normalizada exige constancia explícita de que la orden se rechazó sin efectos. Un error de red, una llamada que vuelve, un saldo estable y una lista vacía nunca deben convertirse en esa respuesta. El contrato comprueba la estructura y la correspondencia de los datos. No autentica el origen de un objeto escrito por el llamante.

## Cómo leer el resultado

`review(at).operations[i].assessment` está vacío hasta el intento. Después contiene el motivo de la decisión en `finding`, las búsquedas, los movimientos candidatos, los identificadores vinculados y las referencias de cada prueba. Para cada uno de los cinco efectos, `effects` separa la confirmación directa (`confirmed`), la falta de prueba (`unproven`), lo descartado por una negativa válida (`ruled_out`) y la revisión por conflicto (`disputed`). En revisión se suspenden las conclusiones de la operación hasta aclarar la atribución.

### Cuándo se permite una sustitución

1. Una negativa válida sin conflicto deja el intento original en el diario. Su clave recupera el justificante. Otra clave sobre esa misma operación se bloquea.
2. Si persiste la necesidad, se conservan su identificador, total y destino. Se prepara otra operación con claves nuevas y la versión vigente. Un solapamiento parcial también queda vinculado al intento anterior.
3. Para reservar se exigen lecturas de flota, origen y destino estrictamente posteriores al registro del rechazo (`replanAfter`). Se vuelven a comprobar la capacidad de carga, los recursos, el espacio y los demás requisitos de H2.2.
4. Si aparece una prueba vinculada incompatible, se restauran las protecciones del primer intento. `blockedBy` identifica los intentos previos en disputa. Una sustitución pendiente queda bloqueada incluso con reserva y versión actualizadas. Las reservas existentes siguen visibles hasta que se cancelen o expiren. Una orden ya iniciada conserva su propio historial.

## Comprobación y límites

Ejecutar `node --test ikanager/tests/transport-evidence.test.mjs`. Las pruebas cubren datos incompletos, claves reutilizadas, reinicios, lecturas antiguas, rutas repetidas y los 120 órdenes de registro de cinco pruebas incompatibles. Cambiar el orden de registro conserva el resultado final cuando se dispone de los mismos hechos y las mismas horas de observación.

El cálculo vuelve a recorrer el historial y agrupa las pruebas por intento y movimiento. Los envíos idénticos pueden producir muchos candidatos. La validación íntegra del diario en cada acceso tiene un coste que se debe medir antes de integrarla en la operación continua. [H2.5](recuperacion.md) permite distinguir una copia anterior de otra incompatible con el diario.
