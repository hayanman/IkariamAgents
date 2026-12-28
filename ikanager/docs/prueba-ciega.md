# H1.5.8 · Turnos manuales y prueba ciega

## Qué significa `tm`

El jugador puede escribir `tm` o `TM` para comunicar que ha jugado. El controlador reconoce la marca independiente al inicio del mensaje. Si hay detalles, los trata por separado. Una mención en una explicación o en texto citado no abre otro turno. El aviso por sí solo no identifica ninguna acción ni autoriza a ejecutarla.

Para registrar el aviso, el controlador proporciona una referencia estable, la hora UTC de recepción y la marca aislada. El ejemplo utiliza datos ficticios.

```sh
node ikanager/bin/manual.mjs sesion aviso-17 2025-01-03T22:59:00Z tm
```

El registro conserva la primera recepción, sin guardar el texto libre. Repetir la referencia con el mismo instante y la misma marca es inocuo. Una discrepancia en la hora o el tipo de aviso bloquea la escritura. La variante histórica de tres argumentos se reserva para una declaración explícita de envíos.

Un aviso recibido antes de una nueva lectura deja los saldos anteriores pendientes de revisión. Si se va a realizar una prueba ciega, se mantiene el aviso fuera del cálculo hasta guardar el diagnóstico. Si la comparación se interrumpe, se registra el aviso para evitar decidir con los saldos antiguos. Para reanudar la prueba se utiliza la copia inicial aislada.

## Cómo contrastar un turno

1. Recuperar la copia privada anterior. Fijar la versión del código, la hora de corte, las observaciones, las órdenes conocidas y los paneles que se consultarán. Conservar la lista real de acciones aparte.
2. Recoger únicamente los informes previstos. Registrar su reloj individual. Una carga y una llegada pueden cambiar de fase mientras se examinan las ciudades.
3. Ejecutar `bin/watch.mjs` en la sesión de lectura. Conservar el primer resultado, incluidos los errores de lectura. Separar cualquier adaptación de formato, comprobación adicional o reproducción con código posterior.
4. Registrar `tm` con la hora original del aviso. Solicitar después al jugador la lista real. Cerrar la revisión solo al conciliar las discrepancias.
5. Evaluar por separado la detección de actividad y la identificación de acciones. Para cada envío exigir origen, destino y cantidades por material. Para una obra, ciudad, edificio y nivel objetivo. Emparejar una sola vez cada acción y mantener separadas las coincidencias parciales. Calcular precisión sobre las acciones propuestas y sensibilidad sobre las reales. Si falta la referencia o un denominador es cero, dejar la métrica sin calcular.

## Cómo interpretar las cifras

| Dato | Qué acredita |
|---|---|
| `enCarga` | Filas en puerto con mercancía y barcos. El contador indica fin previsto de la carga. |
| `enMarcha` | Viajes en navegación con destino propio comprobado. |
| `llegadas` | Avisos de recepción posteriores al corte. Pueden corresponder a viajes ya observados. |
| `obrasRecienVisibles` | Obras activas que no aparecían así en la referencia anterior. La orden pudo estar en cola. |
| `tabernasEnCero` | Ciudades cuyo consumo ha pasado de positivo a cero. Hay que comprobar el servicio aunque el almacén vuelva a tener vino. |
| `transportesNuevos` | Viajes que además pasan las comprobaciones conservadoras de actividad externa probable. |

Estas columnas no se suman automáticamente. Si la misma fila pasa de carga a navegación, el lector conserva el antecedente. Una coincidencia de ruta con distinta identidad queda en revisión. Las bonificaciones diarias y el final de una obra ya activa se registran aparte. Un cambio de tasa, de población o de trabajadores requiere investigar la causa.

El lector interpreta horas de una o dos cifras y conserva la fecha y la zona de cada informe. Ante datos incompatibles, una fase desconocida o mercancías que no cuadran, se mantiene la revisión. El diagnóstico no descuenta bienes, no concede recepciones y no crea órdenes en el juego.

## Comprobación reproducible

[scoreTurn](../src/blind.mjs) compara dos listas ya conciliadas, la propuesta guardada antes de recibir las respuestas y la referencia del jugador. Admite envíos (`kind: 'shipment'`, `originId`, `destinationId`, `cargo`) y mejoras (`kind: 'upgrade'`, `cityId`, `building`, `target`). Solo se incluyen datos completos. El resto de acciones se documenta fuera de estas dos categorías.

Por defecto, las propuestas sin confirmar quedan pendientes. Cuando la referencia cubre todas las acciones del ámbito evaluado, `{complete: true}` permite contar falsos positivos y calcular ambas métricas. Si se comparan dos versiones, se puntúa cada una por separado frente a la misma referencia. Las [pruebas](../tests/blind.test.mjs) incluyen envíos idénticos, diferencias de una unidad y turnos vacíos.
