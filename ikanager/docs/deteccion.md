# H1.5.7 · Detectar actividad entre dos visitas

El detector compara observaciones tomadas en momentos distintos. El usuario puede jugar sin comunicarlo. Una conexión en la que solo leyó mensajes puede dejar todos los datos observados exactamente iguales. La salida del sistema indica qué hechos están respaldados, qué falta revisar y qué vista puede resolver la duda. La identidad del jugador se mantiene sin atribuir.

## Cómo usarlo

1. Recuperar una sesión actual con el [procedimiento de persistencia](persistencia.md). La hora del arranque marca el corte. Guardar la captura nueva en un directorio privado diferente de la base.
2. Aprovechar una lectura renovada que ya vaya a efectuarse. Guardar al menos un informe por material en `observed.json` con el formato de [entrega privada](integracion.md). Para analizar actividad sin aviso basta una primera lectura parcial. Añadir los paneles que se hayan podido verificar. Un panel omitido queda sin evaluar.
3. Ejecutar el análisis antes de cerrar la sesión. La entrada es una entrega por sesión. La hora de observación de cada panel debe ser posterior al arranque y anterior o igual a la hora real de registro. Para una segunda entrega iniciar una nueva sesión desde la copia confirmada.
4. Si hay una discrepancia o una propuesta de transporte pendiente, comprobar los hechos originales y utilizar el [registro de envíos](envios.md) para las pruebas de salida y llegada. Cerrar la revisión con una justificación solo después del contraste. Guardar la nueva generación y comprobar el arranque.

Desde la raíz del proyecto con Node.js 24 y Python 3.11 o posterior se utiliza este comando. Las rutas son de ejemplo.

```sh
node ikanager/bin/watch.mjs privado/sesion privado/lectura
```

El comando trabaja con datos de la carpeta de la sesión. No inicia sesión en el juego, no ejecuta órdenes y no programa visitas. La elección de abrir la próxima vista sigue correspondiendo al controlador. Para evaluar, la base económica debe estar completa y dentro de su vigencia. Se rechazan aperturas con avisos que invaliden sus saldos. En ese caso se usa la sincronización de H1.5.5 antes de volver a simular.

### Datos de entrada

Todos los archivos contienen el mismo `scope` verificado del perfil. Las horas visibles deben incluir fecha, segundos y zona CET o CEST. Conservar únicamente las filas públicas para el titular de la cuenta que sean necesarias para el análisis. No guardar documentos HTML, enlaces de navegación, cookies o identificadores de sesión.

| Archivo | Qué representa | Comprobación |
|---|---|---|
| `observed.json` | `v: 1` y `samples` de los informes económicos | El primero se abrió y los siguientes cambiaron de filtro. Se comprueban todas las ciudades, hora, tasas y suma con el tránsito. |
| `fleet.json` | `report` con cabecera, hora y filas del [lector de flota](../src/fleet.mjs) | Si no hay filas se exige `empty` con el texto «Sin transportes» y todos los barcos libres. Una fase sin interpretar genera revisión. |
| `advisor.json` | `clock` y `rows` con el texto de los eventos visibles del Intendente | El anfitrión debe verificar la ventana y la zona de los avisos. Ampliar la consulta si hay páginas intermedias. Separar las lecturas si cambia el huso. |
| `buildings.json` | `clock` y `buildings` con grupos de `heads` y `cities` | Cada fila incluye nombre de ciudad y celdas [nivel visible, indicador de ampliación, cantidad de parcelas o null]. |
| `census.json` | `clock` y `rows` con las diez columnas visibles del censo español | Separar número asignado de capacidad. Los cuatro últimos campos representan leñadores, trabajadores del recurso local, investigadores y sacerdotes. |

Los [casos de prueba](../tests/silent.test.mjs) incluyen una entrega ficticia completa. Las vistas auxiliares son opcionales pero deben proceder de la cuenta indicada. Un nombre de ciudad ambiguo impide el cruce.

## Cómo se toma una decisión

**Primera señal.** Para cada saldo se proyecta la lectura anterior con su tasa neta hasta el reloj de su propio filtro. El residuo es la cantidad observada menos la prevista. El error original siempre se conserva. La banda de H1.5.4 crece con un margen inicial del 5 % por día. Como contraste de sensibilidad se añade un minuto de producción y consumo brutos más una unidad de redondeo. Esta ampliación sirve para filtrar indicios débiles y no mejora artificialmente la precisión publicada.

**Relojes.** Si al menos tres ciudades y el 75 % de las comparables que consumen vino sin producirlo conservan el mismo saldo durante un intervalo de tres a menos de sesenta minutos, se comprueba qué filas se ajustan a la producción sin el consumo proporcional. Solo esas filas se agrupan como posible desfase. Se solicita una futura lectura de vino. El detector conserva las diferencias de las demás filas y no modifica las tasas ni presume una cadencia concreta del servidor. Es una heurística experimental.

**Qué demuestra cada fuente.**

| Observación | Interpretación y límite |
|---|---|
| Hay una caída importante de un saldo | Pedir flota e Intendente. El saldo aislado no distingue un transporte de un gasto. |
| La flota muestra una salida propia | Revisar las órdenes del libro y los movimientos ya vistos. Exigir que toda la carga cuadre con los descensos del origen y con los totales en tránsito. Una salida nueva y corroborada puede ser externa a Ikanager. |
| La flota está vacía y hay una nueva llegada | Si también coinciden el descenso de origen y el aumento de destino se propone el viaje entre visitas. La misma diferencia no justifica dos viajes. |
| Hay un intento registrado, un identificador en conflicto o un cruce ambiguo | Mantener la revisión. Los avisos ya anteriores al último corte no se vuelven a imputar. Se respeta la incertidumbre del minuto mostrado. |
| Cambian los trabajadores, una tasa o el consumo | Registrar la diferencia y acotar el intervalo. Un cambio de productividad puede proceder de bonos. Un cambio de capacidad con idéntica ocupación no demuestra traslado de trabajadores. |
| Aparece una obra o cambia un nivel | Separar la primera referencia, una ampliación visible, el cambio de nivel y la desaparición de un contador. El paso de tiempo de una obra conocida no crea una orden. El Intendente acredita la finalización, sin fechar su pago. |

**Ejemplo.** Un almacén tenía 1.000 unidades de madera, sin producción. Al volver se ven 600, una carga de 400 hacia otra ciudad y 400 en tránsito. Si ya hay un intento propio compatible, queda vinculado a la revisión de ese intento. En ausencia de un antecedente y con las cantidades corroboradas, el viaje es compatible con una orden externa. El almacén conserva las 600 unidades observadas. Si se restasen otras 400 por detectar el transporte se perderían recursos ficticiamente.

### Resultado y continuidad

- `outside_likely` indica transportes compatibles con una orden ajena al registro. `review` exige aclarar cambios o conflictos. `partial` señala cobertura insuficiente. `no_positive_evidence` significa que las vistas comparadas no acreditan una nueva intervención. El campo `autor` permanece en `null`.
- El recibo breve indica la cobertura, las diferencias y las próximas vistas. La propiedad `pendientes` cuenta residuos económicos importantes sin explicación tras el contraste. Las alertas de reloj y las revisiones de envíos se exponen aparte. Los detalles permanecen en la copia privada.
- La escritura de observaciones y del diagnóstico se realiza en una sola transacción. Una segunda entrega idéntica se reconoce por cuenta y corte observado. Una segunda versión incompatible revierte el lote. El diagnóstico no emite avisos en nombre del usuario ni genera apuntes contables.
- El arranque conserva el último censo, la última vista de edificios, los avisos y la flota por separado, incluso cuando una lectura posterior solo cubre un material. Las revisiones pendientes reaparecen hasta que se documenta su resolución. En la API local se consultan con `ledger.watch.history(account, knownAt)` y se cierran con `ledger.watch.review(account, at, recordedAt, basis)`. El cierre se refiere al diagnóstico y no acredita una entrega.
- Las copias anteriores siguen siendo legibles. La extensión [watch.sql](../src/watch.sql) se crea al confirmar el primer diagnóstico. Para abrir las nuevas generaciones hay que utilizar el lector actualizado. La comprobación de integridad acepta exactamente el esquema previo o el ampliado y conserva las filas de la generación anterior.

La prueba de un turno pasado sin aviso es una reproducción retrospectiva. La prueba prospectiva requiere datos nuevos. Se deben contar por separado órdenes detectadas, costes de lectura y errores de atribución. No se puede calcular sensibilidad general a partir de una sola sesión ni detectar acciones sin rastro en las vistas observadas.

```sh
node --test ikanager/tests/silent.test.mjs
node --test ikanager/tests/*.test.mjs
```
