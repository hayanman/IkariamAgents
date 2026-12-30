# H3.5 · Cierre del prototipo sin conexión

**Los 14 casos del banco y sus 65 campos se comprobaron juntos.** Se contrastó cada salida con su especificación y se verificó que el comprobador detectaba la omisión y la alteración de cada campo. El banco, las entradas históricas y las reproducciones con datos de cuenta se conservan en privado. Los ejemplos de este repositorio son ficticios.

## Qué se recupera

El transporte de prueba conserva sus identificadores, las lecturas con sus fuentes y horas, el justificante, los compromisos de origen, destino y flota y la decisión sobre duplicados. Un reinicio y dos restauraciones en procesos y carpetas independientes reprodujeron la vista completa a igual instante. Las restauraciones solo permiten consultar.

| Interrupción del proceso | Intentos duraderos | Llamadas al simulador | Al reabrir |
|---|---:|---:|---|
| Antes de confirmar el intento | 0 | 0 | La reserva se revalida o caduca. |
| Después de confirmar y antes de llamar | 1 | 0 | El intento sigue pendiente de prueba. |
| Después de llamar | 1 | 1 | Se recupera el justificante original. |

La recuperación nunca repite la llamada. En dos continuaciones independientes se probó que una recepción repetida se contabiliza una sola vez y que liberar un barco por separado conserva la protección de la carga. En el caso de dos viajes del mismo turno, la recepción de uno dejó intacto el otro.

El prototipo comprueba una copia mediante una referencia independiente. Una sesión atrasada debe sincronizarse con el diario vigente. Una copia íntegra sin referencia ofrece un resumen histórico. Si se perdieran simultáneamente el diario, el control y todas las referencias posteriores, faltaría información para detectar un retroceso conjunto.

## Prioridad y decisión

En doce competiciones entre dos procesos siempre ganó la solicitud viable con mayor prioridad efectiva. La otra conservó su identidad y quedó aplazada sin inmovilizar recursos. Se probaron los dos órdenes de llegada, la presentación simultánea, el intercambio de prioridades y el cambio entre paz y guerra. La [regla de adjudicación](prioridad.md) actúa sobre participantes que el coordinador reúne antes de conceder la primera reserva.

Una enumeración independiente de 1.203 cargas contrastó los dos horizontes de consumo y la llegada tardía. El cálculo de cobertura se mantuvo separado de la reserva. Se comprobaron también el cambio de origen con la misma parcela y la caducidad de la lectura a pesar de disponer de una previsión reciente.

## Medición reproducible

Se usaron Node 24.22.3 y SQLite en Windows, dos ciudades ficticias, un recurso y un intento pendiente. Cada fila contiene la mediana de cinco ejecuciones por operación. La columna de actualizaciones excluye la primera captura. La copia contiene además la propuesta, la reserva y el intento.

| Actualizaciones | Apertura, ms | Consulta, ms | Restauración, ms | Copia, bytes | Resumen, bytes |
|---:|---:|---:|---:|---:|---:|
| 0 | 3,796 | 2,758 | 9,426 | 3.813 | 363 |
| 100 | 45,283 | 43,293 | 130,757 | 120.195 | 365 |
| 1.000 | 401,532 | 390,938 | 1.140,245 | 1.173.216 | 366 |
| 5.000 | 1.979,372 | 1.982,934 | 5.800,047 | 5.877.216 | 366 |

- **Apertura.** Conectar el diario y el control local, reconstruir y cotejar la posición confirmada.
- **Consulta.** Recuperar y contrastar el estado completo en una sesión ya abierta. El tamaño del resumen se mide por separado en UTF-8.
- **Restauración.** Comprobar la copia contra su referencia, reconstruir un archivo nuevo y volver a abrirlo en modo de lectura. Se cotejaron las 20 vistas con la original fuera del intervalo medido.

Los tiempos excluyen la preparación y el arranque de Node. Se midió también la consulta de referencia de H2.6 en el mismo equipo. Sus medianas fueron 1,35, 4,04, 28,89 y 131,20 ms respectivamente. H3 reproduce además el inventario, las horas de cada campo y la coherencia de las tablas de consulta. La diferencia de alcance impide atribuir todo el tiempo adicional a una única causa.

**Límite práctico.** Con 5.000 actualizaciones, incluso para obtener un resumen pequeño se reconstruye el historial completo. Para reducir la espera en consultas frecuentes conviene ensayar puntos de control verificados. El criterio para aceptar esa mejora es reproducir exactamente las mismas vistas, incluso con evidencia tardía. La reproducción completa sigue siendo la referencia.

### Qué cambió en esta versión

- `captureBatch(pages)` recibe un lote ordenado de lecturas. Cada captura conserva su clave, su hora y su entrada de diario. La confirmación es conjunta. Si falla la última página, se revierten también las anteriores. Un lote repetido conserva sus recibos.
- `latest` consulta el índice por hora de observación y recorre todas las fuentes del instante más reciente visible. Así detecta conflictos sin construir la historia completa de cada campo cada vez que se reproduce una captura.
- Las pruebas comparan la carga individual y agrupada a varios cortes, incluida una recepción tardía repetida. Verifican las sesiones desfasadas, las colisiones y la equivalencia entre última lectura e historial.

## Comprobaciones públicas

Ejecutar desde la raíz con Node 24. La batería completa necesita además Python 3.11 o posterior accesible como `python3`.

```sh
node ikanager/examples/offline.mjs
node ikanager/examples/offline-history.mjs
node ikanager/examples/history-load.mjs
node ikanager/examples/limits.mjs --stress
node --test ikanager/tests/offline-history.test.mjs
node --test ikanager/tests/*.test.mjs
node --test tests/*.test.mjs
```

Pasaron las diez pruebas nuevas. En la batería de Ikanager pasaron 563 pruebas, con cero fallos. Windows impidió crear el enlace simbólico de una prueba que quedó omitida. Pasaron las otras 16 pruebas del repositorio. La referencia de estrés de H2.6 volvió a producir un solo inicio y una sola entrega ante 3.000 solicitudes y 1.000 presentaciones del recibo con ocho procesos.

El cierre se limita al prototipo y a la recuperación local. El ensayo se ejecuta sin conectar al juego ni activar rutinas. La coordinación entre equipos distintos queda fuera de esta prueba.
