# H1.5.4 · ¿Cuánto podemos esperar antes de volver a consultar?

[Ejemplo](../examples/uncertainty.mjs) · [Cálculo](../src/uncertainty.mjs) · [Registro y contraste](../src/uncertainty-log.mjs) · [Captura de campos](../src/observations.mjs) · [Pruebas](../tests/uncertainty.test.mjs)

A las 10:00 la ciudad A tiene 2.000 de vino. Produce 100 y consume 60 por hora. Está prevista una revisión integral al día siguiente a las 10:00. A las 16:00 entramos en el puerto para hacer un transporte y la respuesta incluye el saldo de vino. Podemos comprobar la previsión y tomar esa lectura como nueva referencia sin solicitar otra página.

Hay tres relojes distintos.

- **Edad del dato.** Cada saldo, tasa y capacidad conserva su propia hora de observación.
- **Plazo de la decisión.** Una ciudad puede necesitar un suministro antes de la revisión general. Hay que adelantar el control lo suficiente para que dé tiempo a actuar.
- **Revisión integral.** Se propone cada 24 horas desde la última revisión completa acreditada. Una visita parcial deja intacta esa fecha.

## 1. Calcular el saldo probable y sugerir una banda

El [motor temporal](tiempo.md) calcula el saldo a partir de una observación, las tasas vigentes, la capacidad y los [movimientos acreditados](envios.md). La política inicial reparte **un 5 % en 24 horas** de forma lineal. Para seis horas el cálculo es 5 % × 6 / 24 = 1,25 %.

En una ciudad con capacidad de 10.000 y sin envíos, el ejemplo da estos resultados.

| Tiempo desde la lectura | Saldo estimado | Margen inicial | Intervalo de planificación |
|---|---:|---:|---:|
| 0 h | 2.000 | 0 | 2.000 |
| 1 h | 2.040 | 4,25 | 2.035,75 a 2.044,25 |
| 6 h | 2.240 | 28 | 2.212 a 2.268 |
| 12 h | 2.480 | 62 | 2.418 a 2.542 |
| 24 h | 2.960 | 148 | 2.812 a 3.108 |

Un 5 % describe el **tamaño del margen**. La **cobertura observada** es la proporción de las mediciones posteriores que cayeron dentro de la banda que se había calculado. Solo el contraste con datos nuevos permite medirla. No se asigna una probabilidad de acierto a una estimación individual.

### Por qué mantenemos una referencia al disminuir el saldo

Si esperamos que queden cero unidades, calcular un porcentaje de cero daría una falsa certeza. Para cada curva tomamos como escala el mayor de cuatro valores, el saldo de apertura, el estimado al hacer el cálculo, el previsto para el objetivo y 20 unidades. Un 5 % de 20 equivale a una unidad. Desde el primer segundo hay un margen mínimo de una unidad por lado. En el instante de la lectura se usa el valor observado.

Para calcular el extremo inferior se resta a la previsión el mayor de una unidad, la deriva acumulada y la protección empírica frente a sobreestimaciones. Para el superior se suma el mayor de los importes correspondientes a la dirección contraria. La banda se recorta entre cero y la capacidad del almacén. Una capacidad o tasa desconocida impide emitir una cifra.

## 2. Guardar la previsión antes de saber cuándo llegará la lectura

Se guarda una curva con el saldo actual calculado, el instante de apertura, las condiciones, la vigencia, la versión del modelo y las protecciones aprendidas en ese momento. Permite preguntar «¿qué habíamos previsto para las 16:00?» aunque la visita de las 16:00 fuese inesperada.

1. Al aparecer la lectura de las 16:00, se selecciona la última curva guardada **antes** de esa hora y dentro de su vigencia. Se compara con la hora observada, incluso si el parte se recibió más tarde.
2. La previsión era de 2.240. Observamos 2.235. El error firmado es +5, calculado como previsto menos observado. Aquí sobraban cinco unidades en la previsión. El error absoluto es 5 y la medición entra en la banda.
3. Si el mismo parte aparece dos veces, solo aporta un contraste. Una discrepancia entre fuentes para el mismo instante invalida ese objetivo como control.
4. Se empieza a proyectar desde 2.235. Seis horas después esperamos 2.475, con una banda inicial aproximada de 2.444,06 a 2.505,94. Quedan 18 horas para la revisión integral en el momento de la visita al puerto.

Un resultado de simulación exploratorio no crea controles. Se necesita haber guardado la previsión. El almacén conserva las revisiones fechadas para reproducir qué podía saber el sistema en cada corte.

## 3. Aprender por recurso, horizonte y sentido del error

Una previsión por exceso puede llevar a gastar recursos inexistentes. Una previsión por defecto puede llevar a sobrecargar un almacén. Por eso se mantienen dos protecciones. Las comparaciones se separan por mundo, cuenta, ciudad, material, versión del modelo, producción, consumo y capacidad. Las franjas tienen límites superiores de 30, 90, 240, 480, 720 y 1.440 minutos desde la lectura física. El extremo superior pertenece a la franja.

- **Evaluación operativa.** Para cada grupo se informa del número de contrastes, fallos por debajo y por encima, error absoluto medio y cobertura. Los intervalos con intervención manual siguen contando aquí.
- **Controles comparables.** De entrada la causa se considera sin explicar. Solo un dictamen explícito con justificación permite tratar un tramo como limpio. La presencia de una sesión manual o un ajuste de transporte posterior al corte que afecte al tramo impide contar ese control como limpio. La falta de un aviso de juego manual por sí sola no certifica el tramo.
- **Protección contra el exceso de confianza.** Para el recuento se eligen hasta 40 controles limpios sin solapamiento, desde el más reciente. Las observaciones repetidas de una misma trayectoria no generan confianza ilimitada. Un fallo observado en un tramo solapado sí puede ensanchar el margen.

Estas son reglas de ensayo modificables una vez evaluadas en días posteriores.

| Controles limpios sin solapamiento en esa franja | Días UTC distintos requeridos | Tasa diaria candidata |
|---|---:|---:|
| Inicio o evidencia insuficiente | Sin mínimo | 5 % |
| Desde 20 | 3 | 3 % |
| 40 | 7 | 1 % |

La tasa diaria candidata se multiplica por la fracción del día transcurrida. Además, en cada dirección se conserva el peor error relativo limpio de la ventana, dividiendo el exceso o defecto por la escala guardada. Si el error relativo por exceso fue de un 8 %, el lado inferior queda protegido al menos por ese 8 % en esa franja. El lado superior se calcula por separado. El peor error sale de la ventana al quedar detrás de 40 controles completos. La protección alcanzada al final de una franja se conserva como mínimo en las siguientes. Así se evita estrechar el margen al pasar de 30 a 31 minutos.

Si una lectura sale fuera de la banda sin explicación, se solicita revisión inmediata del ámbito correspondiente hasta aclarar el episodio o recibir un control limpio posterior. Si sabemos que hubo intervención manual se puede registrar como tal, sin deducir una nueva tasa a partir de la diferencia.

## 4. Reciclar los datos de una operación

El adaptador recibe los campos que un lector ya haya podido interpretar en la respuesta. Acepta los cinco saldos, producción por material, capacidad por material y consumo de vino. Guarda procedencia, identidad de captura, mundo, cuenta, ciudad y fecha por campo. Estas son las reglas que evitan errores al aprovechar una página.

| Situación | Tratamiento |
|---|---|
| La pantalla de A aporta su saldo de vino pero solo muestra el nombre de B. | Se actualiza el vino de A. El saldo de B conserva su hora anterior. |
| La página muestra la cantidad a transportar, el espacio libre o una previsión. | Esos datos no son saldos físicos. El lector debe mantener las categorías separadas. |
| Vemos un cero válido. | Se guarda el cero. Un campo ausente queda sin actualizar. |
| El dato viene de caché y tiene una hora antigua. | Permanece en el historial con su hora real. La antigüedad del saldo sigue contando desde esa hora. |
| Cambia el consumo después de la lectura del saldo. | Si no se conoce el instante efectivo del cambio se pide otra lectura compatible. |
| Un descuento ya aparece en el saldo observado. | El registro de eventos conserva la prueba y el motor evita descontarlo otra vez. |

Ejemplo abreviado de entrada normalizada, con fechas en UTC y dos relojes distintos.

```js
const account = { worldId: 'demo', accountId: 'prueba' };
ledger.observations.capture(account, {
  ...account, source: 'transport', captureId: 'visita-1',
  recordedAt: '2026-12-28T15:00:02Z',
  cities: [{
    id: 'A', stocks: { wine: 2235, wood: 4050 },
    field_times: {
      'stocks.wine': '2026-12-28T15:00:00Z',
      'stocks.wood': '2026-12-28T14:30:00Z'
    }
  }]
});
```

La ciudad debe estar registrada. Se procesan importes con hora conocida y compatible con la recepción. Los campos ausentes, sin fecha válida o con valor inválido se omiten. Una colisión de identidad con contenido diferente revierte el lote. El vino reutiliza las lecturas de H1. El código guarda los valores admitidos y descarta el resto del contenido de la página.

Aprovechar una respuesta ya descargada supone cero solicitudes adicionales al juego cuando los campos necesarios ya están presentes. Sí tiene coste local de interpretación y almacenamiento. No se precisa enviar el documento entero al modelo. El adaptador solo recibe datos normalizados. La extracción de una página real y la medición del ahorro de conexiones quedan pendientes.

## 5. Calcular la siguiente consulta

El punto de partida es el control general a las 24 horas. Puede adelantarse por vencimiento de datos esenciales, una intervención pendiente, una decisión crítica, un coste que atraviesa la banda, un cambio anunciado, riesgo de alcanzar la reserva o falta de espacio.

**Ejemplo de abastecimiento.** A las 10:00 quedan 240 de vino, se consumen 60 por hora, la producción es cero y queremos conservar 60. El plazo completo hasta recibir el envío es de dos horas, incluida la seguridad logística. Sin incertidumbre se alcanzaría la reserva a las 13:00, con inicio máximo a las 11:00. La banda inferior parte de la escala de 240 y pierde 0,5 unidades adicionales por hora cuando la deriva supera el mínimo de una unidad. El límite inferior toca o cruza la reserva por primera vez a las 12:58:31. La revisión debe comenzar **hacia las 10:58**, como máximo a las 10:58:31 según el modelo.

Se comprueban los límites de cada franja, el salto inicial de redondeo y el primer cruce mediante búsqueda binaria al segundo. Si el plazo logístico rebasa el límite del día, se explora el tiempo adicional solo para anticipar la salida, manteniendo al menos la tasa inicial fuera de las 24 horas. No se emiten previsiones de saldo posteriores al día.

Para una compra, la necesidad total es el coste más la reserva y los compromisos que aún no estén en el saldo. Si cabe en el extremo inferior, es viable para planificar. Si supera el superior se aplaza. Si queda entre ambos extremos se pide una lectura dirigida. El parámetro de decisión crítica fuerza el contraste inmediato. Ningún resultado autoriza una acción.

## 6. Probarlo sin conexión

Con Node.js 24 desde la raíz del repositorio se ejecutan estos comandos.

```sh
node ikanager/examples/uncertainty.mjs
node --test ikanager/tests/uncertainty.test.mjs
node --test ikanager/tests/*.test.mjs
```

| Función de `openLedger(path)` | Propósito |
|---|---|
| `observations.capture(account, page)` | Aprovechar una captura, en una transacción. |
| `observations.latest(city, path, knownAt)` | Recuperar el último campo conocido o indicar ausencia o conflicto. |
| `uncertainty.assess(series, scenario, options)` | Calcular la banda y el plazo sin guardar la curva. |
| `uncertainty.watch(series, scenario, options)` | Guardar la curva para contrastarla después. No inicia ninguna tarea en segundo plano. |
| `uncertainty.audit(series, knownAt)` | Comparar las lecturas con sus curvas congeladas. |
| `uncertainty.classify(series, review)` | Añadir un dictamen fechado y justificado para una lectura real. |
| `uncertainty.nextReview(account, knownAt, lastFullAt, requests)` | Compartir la lectura de movimientos y devolver el plazo más temprano de las series solicitadas. |

La serie lleva `worldId`, `accountId`, `cityId` y `resource`. El escenario incluye `knownAt` y, opcionalmente, `targetAt`, `maxAgeMinutes`, `changes` y las condiciones explícitas válidas desde la apertura. Si faltan condiciones se buscan los campos compatibles. En materiales distintos del vino el consumo se declara de forma explícita. Los transportes entran por el registro de H1.5.3.

En `options` se indican `lastFullAt`, `reserve`, `committed`, `freeSpace`, `leadMinutes`, `cost`, `validUntil` y `critical` cuando correspondan. Una revisión usa `observedAt`, `recordedAt`, `classification` y `basis`. Las entradas de la consulta conjunta contienen `series`, `scenario` y `options`. El llamante aporta la fecha de la última revisión completa y el conjunto a vigilar. Sin esa fecha se solicita una comprobación general. Las lecturas oportunistas nunca acreditan por sí solas la revisión integral.

**Límites de H1.5.4.** La política se ha ensayado en local. Las tasas, los recuentos de aprendizaje y la cadencia diaria son hipótesis. No se ha certificado una cobertura futura, conectado un lector al juego ni programado una rutina. La selección de visitas, la comparación con datos omitidos y la medición del ahorro total son tareas posteriores.
