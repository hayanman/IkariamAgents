# H4.6 · Recuperación y coste de consulta

El ensayo conserva los compromisos de cada viaje al detener escrituras y reconstruir la información en otro destino. Los datos de prueba no tienen conexión con el juego. El banco privado de aceptación y los resultados de la instalación permanecen fuera del repositorio.

## Qué se puede comprobar en local

Desde la raíz del proyecto con Node 24, sin instalar dependencias, ejecutar los controles de recuperación y, por separado, las mediciones de referencia. El segundo comando reconstruye historiales de hasta 5.000 actualizaciones y puede tardar varios minutos.

```sh
node --test ikanager/tests/closure.test.mjs
node ikanager/examples/offline-history.mjs
```

El [esquema de ensayo](../src/closure.sql) añade cuatro tablas. El registro de control conserva las transiciones y la revisión exigida. Otra tabla impide que una escritura que se preparó antes de la pausa llegue a confirmarse. Las otras dos guardan las copias de recuperación y las muestras de rendimiento, cada una por separado.

## Recuperar sin repetir un envío

El [control de escritura](../src/closure-gate.mjs) se coloca delante de los adaptadores de planes y capturas. Cada solicitud recibe el ámbito que corresponde a su identidad. Las operaciones administrativas pertenecen al anfitrión privado y no se ofrecen como acciones de chat. El código de la inspección solo identifica una comprobación de lectura y carece de valor como credencial.

| Estado | Qué permite | Condición para avanzar |
|---|---|---|
| Activo | Consultar y guardar datos de ensayo. El diario de intentos anterior mantiene su propio bloqueo. | Una pausa condicionada a la secuencia actual. |
| Pausado | Leer y exportar el conjunto. Una petición antigua falla al intentar confirmar. | Contrastar la versión y la huella externa y crear la copia en un destino vacío. |
| Restaurado | Inspeccionar la copia. Cada tabla procede del mismo corte. | Reconstruir y comparar el original y la copia con los mismos lectores. |
| Verificado | Consultar sin reactivar las escrituras. | Inspección en otro chat, referencia correcta y nuevo cotejo de la versión, el original, la copia y el resultado. |
| Activo de nuevo | Aceptar cambios únicamente en el original contrastado. | Repetir un cambio ficticio con la misma clave y comprobar que existe una sola versión nueva. |

La copia de ensayo ocupa un espacio independiente del original en la misma base gestionada. El simulacro cubre una parada controlada, con el original disponible para comparar. Recuperarse tras perder la base completa exigiría también recuperar el registro de control y verificar externamente el último estado. La prueba de ensayo no habilita esa operación.

Si falta un hecho posterior, hay una discrepancia o se pierde la referencia, se conserva la protección y se mantiene la suspensión. Reabrir un chat, consultar el estado o repetir una orden anterior no sustituye al cotejo. El [conjunto de pruebas](../tests/closure.test.mjs) incluye competencia entre restauraciones, interrupción a mitad de lote, cambios tardíos, datos alterados, tiempo de vencimiento e identidades distintas.

## Cómo comparar tiempos

1. Crear la primera lectura, añadir 0, 100, 1.000 o 5.000 actualizaciones y completar una propuesta, una reserva y un intento ficticio. Se obtiene una historia de 4, 104, 1.004 o 5.004 entradas.
2. Obtener cinco muestras por operación. La referencia local abre la sesión, consulta el estado y restaura cada vez en una base vacía. Se conservan las muestras y se informa de la mediana.
3. En el ensayo gestionado, guardar [copias comprimidas](../examples/closure-data.mjs) con referencia independiente. El [adaptador de medición](../src/closure-bench.mjs) acepta solo paquetes predefinidos y cinco destinos de restauración por historial. Contrastar la huella de cada lectura y de cada réplica. El motor local reconstruye los datos y comprueba las decisiones.
4. Informar por separado del tiempo del cliente, del lote de almacenamiento y del cálculo local. El tiempo del cliente ya incluye el viaje de ida y vuelta al almacenamiento. Sumar medianas independientes no da la mediana del recorrido.
5. Contrastar también una ficha breve y su detalle, una consulta repetida y otra justo al vencer una reserva. Los bytes se miden sobre JSON compacto en UTF-8. Solo se informa de tokens o coste si existen mediciones directas.

## Un atajo que merece una prueba

Con un historial largo, una consulta breve puede requerir reconstruir miles de entradas. Una vista previamente verificada sirve si siguen coincidiendo el ámbito, la revisión, el instante y la referencia. Aunque el recibo sea idéntico, el estado de una reserva sin aviso puede cambiar entre los segundos 59 y 60.

El [experimento de lectura incremental](../examples/closure-tail.mjs) conserva un punto de control interno y aplica los hechos posteriores hasta alcanzar la referencia de destino. Valida la identidad y la continuidad de cada paso y vuelve a evaluar el reloj. Las pruebas comparan cada campo con la reproducción completa en escenarios de prioridad, aviso, prueba tardía, contradicción y vencimiento. Esta variante es experimental. La consulta habitual sigue usando el lector completo.
