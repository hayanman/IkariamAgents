# H3.1 · Recuperar un transporte interrumpido

**Pregunta.** Se cerró el proceso justo después de intentar un traslado. ¿Queda vino disponible para otro pedido? ¿Es seguro repetir el anterior?

## Ensayo reproducible

Desde la raíz del repositorio con Node 24, usando solo las bibliotecas incluidas en Node.

```sh
node ikanager/examples/offline.mjs
node --test ikanager/tests/offline.test.mjs
node --test ikanager/tests/*.test.mjs
npm test
```

El último comando también ejecuta las validaciones del repositorio con Python. El [ejemplo](../examples/offline.mjs) crea un directorio temporal, corta un proceso hijo, abre el diario en un segundo proceso y reconstruye dos archivos de consulta en otros dos procesos. Los [datos](../examples/offline-case.mjs) son ficticios.

La ciudad A tiene 900 de vino. B tiene 160 y capacidad para 1.100. Hay un barco de 500 y las tasas se fijan en cero. Se proponen 330 unidades. El plan vence en 60 segundos y la consulta tiene lugar a los 90.

| Punto | Disponible en A | Hueco libre en B | Barcos disponibles |
|---|---:|---:|---:|
| Lectura original | 900 | 940 | 1 |
| Dos simulaciones | 900 | 940 | 1 |
| Reserva | 570 | 610 | 0 |
| Intento interrumpido | 570 | 610 | 0 |
| Reinicio y dos restauraciones | 570 | 610 | 0 |

La simulación prevé 490 en B si llega la carga. El último saldo observado en B sigue siendo 160. El resultado de la operación es `unknown`. El recibo recuperado, la protección de los recursos y el bloqueo de la misma necesidad sobreviven al vencimiento del plan. El siguiente paso es identificar el movimiento. La traza externa cuenta una llamada original y cero repeticiones.

## Cómo se integra el inventario

La [interfaz de aplicación](../src/offline-session.mjs) abre una base local por mundo, cuenta y escenario. `createOffline` da de alta un par nuevo de archivos de forma exclusiva y devuelve una referencia que conserva el anfitrión. `openOffline` exige esa referencia y el ámbito. La copia portátil carece de permisos de escritura.

| Función | Comportamiento |
|---|---|
| `capture` | Registra un lote completo de vino por ciudad con tiempos independientes, su fuente y la flota del ensayo. El primer lote establece la versión económica 1. |
| `simulate` | Usa el motor temporal sobre las lecturas originales y devuelve el resultado hipotético de un viaje. No modifica la base. |
| `propose` y `reserve` | Guardan por separado la intención y la decisión de reserva. La secuencia incluye ambas. La versión económica aumenta al aceptar. |
| `tryOnce` | Persiste el intento y su justificante antes de ceder el control al simulador. La misma petición devuelve `replay`. Otra clave para la misma operación queda bloqueada. |
| `recordEvidence` | Delega la interpretación en H2. Se comprueba que una búsqueda sin coincidencias conserve la duda. Falta validar en el conjunto los desenlaces de entrega y de liberación de flota. |
| `review` y `synchronize` | Consultan al instante indicado y distinguen la sesión vigente de un prefijo antiguo. Sincronizar exige disponer del diario activo. |
| `exportCut` | Devuelve la copia y el punto confirmado bajo el mismo bloqueo de lectura. El anfitrión guarda el punto confirmado por separado. |

La capa de [inventario](../src/offline-inventory.mjs) comparte las escrituras de H1 y el registro de evidencias con el [modelo](../src/offline-model.mjs) de transporte. La captura original conserva la hora de cada dato. El adaptador comprueba que el depósito de destino siga vigente al reservar y justo antes de iniciar. Al segundo exacto de vencimiento se exige una nueva lectura. Se mantienen los puntos de entrada anteriores de H1 y H2.

El [almacén](../src/offline-store.mjs) guarda la secuencia, la petición, las versiones y el resultado. SQLite exige unicidad de la operación y la clave del intento en las filas de inicio. El control de vigencia de H2.5 está adjunto a la misma conexión. Ambas bases usan `DELETE` y `FULL`. La aplicación inicia `BEGIN IMMEDIATE`, comprueba el historial, aplica el cambio, avanza el control y compara el estado guardado con una reconstrucción independiente en memoria antes de confirmar. Si falla, revierte todo. Los compromisos almacenados corresponden al último cambio. La consulta recalcula los vencimientos para la hora solicitada.

## Qué demostraron los cortes

| Punto del cierre forzado | Intentos guardados | Llamadas originales | Al reabrir |
|---|---:|---:|---|
| Antes de confirmar | 0 | 0 | Reserva que exige revalidación y puede expirar |
| Tras confirmar y antes de llamar | 1 | 0 | Resultado desconocido, sin repetir |
| Tras llamar | 1 | 1 | Resultado desconocido, sin repetir |

Por diseño una operación puede quedar pendiente incluso si nunca se llamó al simulador. Si la interrupción ocurre después de confirmar, otra sesión carece de pruebas para distinguir los dos últimos casos. El recibo demuestra que el intento se registró. Para acreditar la entrega hace falta otra evidencia.

Las [pruebas](../tests/offline.test.mjs) también fuerzan la pérdida de una reserva, un error del control y la desaparición silenciosa de la evidencia durante la escritura. Este último caso reveló que comparar solo en la siguiente apertura era demasiado tarde. La verificación previa a la confirmación permite revertir el intento sin llamar al simulador.

## Restauración y límites

- `inspectCopy` permite examinar antecedentes y compromisos. `restoreForReview` exige un destino nuevo, vuelve a aplicar las entradas y abre el resultado en modo de lectura. `readArchive` permite repetir esa consulta. Con el punto externo correcto se puede cotejar la vista histórica completa. Sin él se omiten los saldos utilizables. En ambos casos `canWrite` es falso.
- Los archivos históricos carecen de control activo. Se rechazan cortes truncados, manipulados, de otra cuenta o incompatibles. Una huella correcta acredita coincidencia con la referencia que se aporta. La confianza en la procedencia de esa referencia depende del anfitrión.
- La primera simulación cubre un viaje de vino en un escenario aislado, sin operaciones previas pendientes. Se ensayan escrituras sobre un mismo par local de archivos. Quedan fuera el juego, la restauración de la cuenta real, la coordinación distribuida y el fallo físico del disco.
- Se reconstruye el historial completo en cada lectura y también antes de confirmar una escritura. Es la referencia de corrección para medir una futura optimización. Las cifras del ensayo no permiten dimensionar un servicio persistente.
