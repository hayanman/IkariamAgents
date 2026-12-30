# H3.4 · Reservas por prioridad

Dos procesos piden 420 y 350 unidades del mismo saldo de 600. El primero tiene prioridad 50 y el segundo 90. Los dos leen la misma versión. ¿Qué ocurre si el más rápido pide las 420?

| Solicitud | Prioridad | Unidades | Resultado al cerrar | Mercantes reservados |
|---|---:|---:|---|---:|
| A | 50 | 420 | Aplazada íntegra | 0 |
| B | 90 | 350 | Reservada | 1 |

Quedan **250 unidades libres**. A conserva su identificador, la necesidad original y la carga. Si se invierten las prioridades, A reserva 420 y quedan 180. Una repetición con la misma clave devuelve el resultado registrado sin consumir saldo.

## Reproducción sin conexión

Los dos ejemplos y las pruebas se ejecutan desde la raíz del repositorio con Node 24.

```sh
node ikanager/examples/offline-priority.mjs
node ikanager/examples/offline-cargo.mjs
node --test ikanager/tests/offline-priority.test.mjs ikanager/tests/offline-cargo.test.mjs
```

El primer ejemplo abre la misma versión en dos procesos distintos, espera a que ambos estén listos y los deja competir. Las pruebas fuerzan además los dos órdenes de llegada. El segundo ejemplo separa las pruebas de recepción de dos viajes ficticios del mismo turno. Los ejemplos usan bases temporales y un simulador local.

## Cómo agrupar solicitudes

El coordinador conoce las propuestas que compiten antes de conceder la primera reserva. Esta decisión evita tanto depender de milisegundos de espera como tener que retirar una reserva ya firme. La prioridad rige dentro de una ronda. Una propuesta posterior no desplaza concesiones de rondas anteriores.

1. Registrar las propuestas con `propose`. Cada línea indica su motivo y su prioridad base. Abrir la ronda con `beginRound({roundId, operationIds, expectedVersion, recordedAt})`. Usar la versión económica de `review`, común a todas las propuestas nuevas.
2. En cada proceso, llamar a `reserve` con la solicitud original y el mismo `roundId`. Una sesión desactualizada debe sincronizarse y volver a presentar la misma clave. El escritor rechaza cambios de ruta, propuesta o contenido. Mientras falte alguien, `queued` indica espera sin compromiso.
3. La última solicitud cierra la ronda en una transacción. El escritor vuelve a comprobar la versión, la vigencia y los recursos. Ordena por prioridad efectiva descendente, prioridad base descendente, caducidad más próxima e identificador estable. Conserva la política de H2.2, incluido el 100 militar en guerra y la prioridad de la línea menos prioritaria en las cargas mixtas.
4. Cada reserva válida se descuenta del saldo utilizable, el espacio y la flota antes de estudiar la siguiente. Si caben las dos, se aceptan ambas. Si una es inviable, no retiene recursos. Los resultados del grupo quedan juntos en el diario. El cierre y los compromisos se confirman o revierten juntos.
5. Tras sincronizar, consultar `reservationStatus(reservationId)` para el justificante y `review(at)` para el estado actual. La reserva puede caducar. Únicamente `tryOnce` sobre una reserva vigente y revalidada puede iniciar el simulador.

| Estado de la solicitud | Significado | Próximo paso |
|---|---|---|
| `queued` | Falta una petición de la ronda. | Esperar, recuperar la sesión o retirar la ronda. |
| `reserved` | Se concedió la carga íntegra. | Comprobar la vigencia antes del intento. |
| `deferred` | Sin concesión, con motivo y carga pendiente en la operación. | Revalidar en una ronda posterior. |

Si falta un participante se puede reabrir el diario o llamar a `withdrawRound({roundId, recordedAt})`. La retirada aplaza las solicitudes recibidas y deja sin presentar las demás. No hay un plazo de espera inventado por el motor. La vigencia de cada propuesta sigue corriendo.

Para reconsiderar una operación aplazada aún vigente, abrir una ronda con la versión actual y su mismo `operationId`. Usar claves nuevas de ronda, evento y reserva. El justificante anterior permanece intacto. Si cambió la versión durante la espera, se vuelven a evaluar los participantes sobre un corte común en otra ronda. La ruta individual de H2 conserva su control de versión y no permite saltarse una ronda abierta ni un aplazamiento en la sesión.

## Dos viajes del mismo turno

El turno agrupa viajes. Cada operación conserva su intento, su carga, el espacio de destino y los mercantes comprometidos. Las lecturas de saldo y las menciones de movimientos por sí solas no prueban una entrega. El ensayo de evidencia usa una copia separada y coteja destino, material, cantidad e identidad del movimiento. El justificante de un viaje no libera el del otro.

El formato `offline.cargo.v1` se selecciona al indicar `rules.resources`. Registra existencias, capacidad, producción, mínimos y horas de lectura por ciudad y material. El consumo de vino se exige cuando ese recurso está presente. Sin la lista de materiales se conserva `offline.wine.v1`. Las consultas de cobertura de H3.3 siguen limitadas al vino.

El prototipo comprueba coordinación local sobre un mismo diario SQLite. No incorpora un programador de reintentos, arbitraje entre bases distintas ni ejecución en una cuenta.
