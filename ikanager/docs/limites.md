# H2.6 · Qué ocurre cuando coinciden cuatro fallos

Una obra pide 1.080 de madera en dos tramos de 900 y 180. Cada mercante admite 540. Hay dos barcos comprados y uno bonificado. Las dos reservas comprometen los tres. El ejercicio combina una copia antigua, el vencimiento del bonus, sesiones concurrentes y una recepción tardía. Todas las ciudades, cifras y pruebas son ficticias.

**Resultado del ensayo.** Un segundo antes de vencer el bonus se registra un único intento. Desde el segundo de vencimiento, los dos barcos restantes no cubren las dos reservas vigentes y se impide el inicio. La llegada del primer tramo solo resuelve sus 900 unidades. Las otras 180 continúan reservadas.

## Reproducir con Node 24

Ejecutar desde la raíz. Los procesos trabajan en un directorio temporal con el [diario de H2.5](recuperacion.md) y un simulador que registra cada llamada. Las comprobaciones interrumpen la ejecución si alguna decisión difiere de lo esperado.

```sh
node --test ikanager/tests/limits.test.mjs
node ikanager/examples/limits.mjs --stress
node ikanager/examples/limit-matrix.mjs
node ikanager/examples/history-load.mjs
```

[Escenarios](../examples/limits.mjs) · [Proceso competidor](../examples/limit-worker.mjs) · [Combinaciones](../examples/limit-matrix.mjs) · [Medición](../examples/history-load.mjs) · [Pruebas](../tests/limits.test.mjs)

## Cómo se fuerza la concurrencia

1. Se guarda la primera reserva y se exporta una copia. Se registra la segunda reserva. Cada proceso arranca con la copia anterior. Incluso con el número de versión de saldos correcto, su primer intento queda bloqueado por desfase.
2. Los procesos se sincronizan y esperan hasta que todos han leído la misma secuencia. Se les da paso juntos. Todos intentan iniciar el mismo tramo en el mismo segundo simulado. Solo se llama al simulador después de confirmar el intento.
3. En el caso que tuvo una salida del simulador, se registra una búsqueda sin resultado y se vuelve a importar una cabecera anterior al vencimiento. Se comprueba que falta un barco para mantener las dos reservas y que el segundo tramo sigue bloqueado.
4. La recepción, observada 20 segundos después del vencimiento, se incorpora al diario a los 150 segundos. El primer plan vencía a los 90. Como ya consta el intento, el paso del tiempo conserva la incertidumbre hasta que llega la prueba vinculada. Otra tanda de procesos presenta repetidamente la misma recepción.
5. Se añade una confirmación desde otro origen de datos, se renuevan los saldos y se registra una noticia tardía del débito. Al reabrir la copia antigua se exige sincronizar. El justificante original y los compromisos de la segunda reserva se mantienen.

## Resultado con ocho procesos

Cada tanda reúne ocho procesos y 125 peticiones por proceso. Son **3.000 solicitudes de inicio en tres escenarios independientes** y **1.000 presentaciones de la recepción** en el único escenario que había registrado un intento. Se cuentan aparte las comprobaciones iniciales con copias antiguas y los controles posteriores.

| Instante del intento | Inicio confirmado | Justificante recuperado | Sesión desfasada | Falta de barcos | Entregas al final |
|---|---:|---:|---:|---:|---:|
| Un segundo antes | 1 | 992 | 7 | 0 | 1 |
| Al vencer | 0 | 0 | 0 | 1.000 | 0 |
| Un segundo después | 0 | 0 | 0 | 1.000 | 0 |

En la tanda de recepciones se insertó una prueba, siete sesiones se quedaron atrás y 992 repeticiones se reconocieron como duplicadas. La confirmación adicional de otra fuente mantuvo una única entrega. La diferencia entre los dos barcos de la cuenta y el barco reservado para el segundo tramo dejó **un mercante disponible**. El simulador registró una sola llamada en toda la prueba.

Estos resultados miden el comportamiento de una operación bajo contención. Las horas de decisión son fijas y se suministran al simulador. El ejercicio no mide el máximo de usuarios, la latencia de red ni la precisión del reloj del servidor.

## Dos errores encontrados y corregidos

### Una lectura repetida devolvía un barco caducado

Un informe de dos barcos incluía uno comprado y uno temporal. Después del vencimiento quedaba uno. Al importar de nuevo el total anterior sin los detalles, el sistema volvía a calcular dos. La corrección conserva el vencimiento al reconocer una lectura compatible. Si la cifra cambia sin desglose, se exige actualizar la flota al llegar al límite conocido. Una renovación explícita posterior puede cambiar el vencimiento. El [historial](../src/reservations.mjs) conserva el informe recibido sin modificarlo.

### Una confirmación tardía volvía a descontar la misma carga

En otro caso se transportaron 320 de madera. Tras la recepción, el saldo actualizado ya reflejaba las 680 unidades restantes. Una confirmación posterior del débito reducía el disponible a 360. La [proyección](../src/reservation-balance.mjs) toma la primera de las dos cotas compatibles que acreditan la salida del inventario. La disponibilidad sigue en 680 y cada observación mantiene su fecha. Una lectura simultánea conserva la protección hasta disponer de una posterior.

## Pruebas de límites y coste

| Ensayo | Cobertura y resultado |
|---|---|
| 4.374 combinaciones de flota | Capacidades de 500, 640 y 660. Se varían compras, bonus, ocupaciones, tamaño de carga, tipo de actualización y segundo de decisión. Hubo 1.350 reservas rechazadas, 900 intentos bloqueados tras reservar y 2.124 inicios válidos. |
| 720 órdenes de registro | Permutaciones de vínculo, salida, recepción por dos fuentes, débito y lectura de saldos. Se repiten los eventos de evidencia y se reconstruye cada historial. Todas las variantes dieron una entrega y 680 disponibles. |
| Crecimiento del historial | Se mide la mediana de cinco consultas después de reabrir un intento con 0, 100, 1.000 y 5.000 actualizaciones de lectura previas. En todos los tamaños se exige un justificante sin otra llamada. El tiempo es informativo y depende de la máquina. |

El cálculo de referencia en memoria usa la capacidad esperada, el número de barcos y el instante de vencimiento para comprobar el resultado del motor. El coste de reproducir el historial completo en cada consulta crece con su tamaño. Conviene medir en H3 si una recuperación incremental conserva los mismos resultados.

## Alcance del cierre

H2 queda verificada para los contratos locales de transporte interno probados. El banco integrado de aceptación, el rendimiento del prototipo y su restauración desde una copia completa corresponden a H3. La recepción de este ejercicio se genera en el simulador. Ningún ejemplo abre el juego ni modifica el estado de una cuenta.
