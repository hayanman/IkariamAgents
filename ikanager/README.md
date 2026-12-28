# Ikanager · H1. Cómo representar una ciudad sin perder su historia

**Estudio de arquitectura de datos y ejemplo ejecutable** · 28 de diciembre de 2026

A las 10:00 se ven **240 unidades de vino**. El sistema recibe esa lectura a las 10:02 y calcula que a las 12:00 quedarán **120**. A las 10:10 aparece otra lectura con **300 unidades**. ¿Debe Ikanager cambiar su plan?

Falta saber **cuándo se observaron las 300**. Si fue a las 09:00, la lectura de las 10:00 sigue siendo la más reciente. Si fue a las 10:01, puede cambiar la previsión. Si fue a las 10:00, hay dos testimonios incompatibles. Este caso permite decidir qué datos guardar antes de diseñar el resto del plugin.

El objetivo de Ikanager es la gestión autónoma progresiva. Este primer módulo permite estudiar cómo fundamentar una decisión en información verificable. Solo usa datos ficticios. Se ejecuta sin navegador, red, credenciales ni llamadas a modelos. No envía órdenes al juego.

## 1. Entidades y atributos

Una **entidad** es algo de lo que necesitamos distinguir varias instancias y conservar su identidad o su historia. Un **atributo** es una propiedad de una de esas instancias. La primera decisión de diseño consiste en precisar qué significa una fila.

| Entidad | Una fila representa | Atributos del ejemplo |
|---|---|---|
| Ciudad, `cities` | Una ciudad dentro de una cuenta y un mundo de prueba. | Identificadores y nombre visible «Puerto Azul». |
| Lectura, `wine_readings` | El saldo visto por una fuente en un instante. | 240 unidades, fuente, evento, hora observada y hora de registro. |
| Previsión, `wine_forecasts` | Un resultado para una lectura y unos supuestos concretos. | 120 unidades, tasa, hora objetivo, corte de información, vigencia y versión del modelo. |

**Por qué guardar la lectura como entidad.** Un campo llamado «vino actual» en la ciudad permitiría ver el último número escrito. Al sustituir 240 por 120 se perdería el dato original y sería difícil saber si el vino se consumió o si simplemente lo previmos. Con lecturas independientes podemos calcular muchas alternativas y volver a la evidencia inicial.

**Decisión de alcance.** En H1 el recurso está determinado por la tabla de vino. Cuando incorporemos un segundo recurso podremos generalizar el saldo e incluir el tipo de recurso en la identificación de cada lectura. Si en el futuro el consumo procede de otra pantalla u hora, tendrá su propia observación. En este ejercicio es un supuesto del escenario.

## 2. Identificadores y relaciones

Un **identificador** responde a «¿cuál exactamente?». La **clave primaria** hace única una fila. Una **clave externa** exige que exista la fila a la que se hace referencia. En el [esquema SQL](src/schema.sql) hay dos relaciones de uno a muchos.

| Relación | Cómo se conserva | Qué error evita |
|---|---|---|
| Una ciudad tiene muchas lecturas. | La clave compuesta de ciudad es `world_id + account_id + city_id`. La lectura referencia esa combinación. | Mezclar dos cuentas con el mismo código local de ciudad o crear una lectura sin ciudad. |
| Una lectura admite muchas previsiones. | Cada previsión apunta a un `reading_id`. El escenario incluye modelo, tasa, vigencia, hora de decisión y objetivo. | Perder el origen de una cifra o confundir dos escenarios. |

La clave de ciudad es una convención de aislamiento del prototipo. No presupone que los identificadores del juego sean globalmente únicos. El nombre es una etiqueta editable. Renombrar «Puerto Azul» como «Puerto Norte» mantiene las lecturas. El historial de nombres y los cambios de titularidad quedan fuera de H1.

### La identidad de la ciudad y la del evento resuelven problemas diferentes

La fuente asigna un identificador estable a cada evento, por ejemplo `L1`. Ikanager exige que la combinación de ciudad, fuente y evento sea única. El identificador interno de la lectura permite a otras tablas referenciarla.

- Si se importa dos veces `L1` con las mismas unidades y hora observada, se recupera la fila inicial con su primera hora de recepción. Esta propiedad se llama **idempotencia**.
- Si se reutiliza `L1` cambiando el saldo o la hora observada, se rechaza la colisión y se conserva la fila anterior.
- Si llega `L2` con la misma cantidad una hora después, se guarda. Dos observaciones distintas pueden tener igual valor.

La deduplicación exige que el origen conserve la clave del evento al reintentar. Generar un identificador nuevo por cada intento rompería esa garantía. El acceso a los datos se concentra en [store.mjs](src/store.mjs).

## 3. Datos estáticos y dinámicos

Conviene clasificar cada dato por su ritmo de cambio y por las consecuencias de usarlo tarde. Son dos dimensiones diferentes. Un nombre puede cambiar poco y tolerar retraso. El saldo disponible para una decisión puede quedar anticuado en segundos.

| Tipo | Ejemplo | Cómo lo trata Ikanager |
|---|---|---|
| Estable por diseño | La identidad de la ciudad dentro del mundo y la cuenta de prueba. | Se reutiliza mientras siga representando la misma entidad. |
| Configurable o de cambio lento | Nombre visible, reglas del escenario y versión del modelo. | Se cambia la etiqueta actual. Se conservan las reglas utilizadas por cada previsión. |
| Dinámico | Saldo de vino. | Cada lectura tiene fuente, fecha y unidad. Para usarla se evalúa su antigüedad. |
| Histórico | Lo que indicó una lectura concreta a las 10:00. | Se conserva al llegar lecturas posteriores. El saldo actual puede variar aunque ese hecho histórico se mantenga. |

En el ejemplo, **30 minutos** es un límite de antigüedad elegido para la prueba. A las 10:02 la lectura tiene dos minutos y permite proyectar a las 12:00. A las 10:30:01 la misma lectura supera el límite y la función devuelve `stale`. Una previsión creada hace un segundo puede estar basada en una observación caducada. La regla de vigencia se aplica al decidir sobre la lectura.

## 4. Datos observados, calculados y estimados

| Categoría | Pregunta que responde | Ejemplo |
|---|---|---|
| Observado | ¿Qué mostró la fuente? | 240 unidades a las 10:00. |
| Calculado | ¿Qué se deduce exactamente de los datos y la regla declarada? | De 10:00 a 12:00 transcurren 2 horas. A las 10:02 la lectura tenía 2 minutos. |
| Estimado | ¿Qué valor esperamos si se mantienen ciertos supuestos? | 120 unidades a las 12:00, suponiendo consumo neto constante de 60 por hora, sin entregas ni otras salidas. |

El cálculo de [wine.mjs](src/wine.mjs) utiliza el tiempo transcurrido desde la **observación**. El resultado se limita a cero.

```text
saldo estimado = máximo(0, saldo observado − consumo neto por hora × horas transcurridas)
               = máximo(0, 240 − 60 × 2)
               = 120 unidades
```

Usar las 10:02 como inicio del consumo daría 122 unidades. Ese error de dos unidades procedería de confundir la recepción con la observación. Si una nueva lectura a las 12:00 mostrara 135, conservaríamos la previsión y mediríamos un error de 15. Harían falta más datos para saber si hubo una entrega o cambió el consumo.

| Entrada o estado | Respuesta del ejemplo |
|---|---|
| Falta el consumo o viene como `null`. | `missing_rate`. No se guarda una cifra inventada. |
| El consumo es cero. | Con las hipótesis del ejercicio se mantienen 240 unidades. |
| Falta una lectura para la hora consultada. | `no_reading`. Se puede pedir un dato más reciente. |
| La lectura está caducada. | `stale`. Se conserva la observación y se interrumpe la previsión. |
| Las fuentes más recientes discrepan en el mismo instante. | `conflict`. Se conservan los identificadores y se evita elegir el saldo más conveniente. |
| Hay lectura vigente y tasa válida. | `estimated`. La previsión apunta a su observación de origen. |

En H1 el consumo admite decimales no negativos. El crecimiento neto, la capacidad del almacén, las operaciones en tránsito y los cambios de tasa requieren modelos adicionales. El valor cero de una proyección no informa por sí solo de cuánto tiempo lleva agotado el recurso.

## 5. Persistencia y actualización

**Persistir** es conservar la información necesaria para recuperar el trabajo después de cerrar el proceso. El prototipo usa un archivo SQLite para la prueba de reinicio. El archivo temporal se elimina al terminar la demostración. Cada registro explica un instante diferente.

| Campo | Qué representa | Ejemplo en Madrid |
|---|---|---|
| `observed_at` | Momento en que la fuente vio el saldo. | 10:00 |
| `recorded_at` | Momento en que Ikanager recibió el dato por primera vez. | 10:02 |
| `known_at` | Hasta qué momento se admiten datos para reconstruir una decisión. | 10:02 |
| `target_at` | Instante cuyo saldo queremos estimar. | 12:00 |

El ejemplo usa el 28 de diciembre de 2026. Se guardan instantes UTC en formato `AAAA-MM-DDThh:mm:ssZ`. Las 10:00 de Madrid corresponden a las 09:00 UTC ese día. El ensayo recibe horas explícitas para poder repetirse. En un servicio en producción el servidor controlaría la hora de registro.

### Regla de actualización

1. Validar la ciudad, la fuente, el evento, las unidades y los instantes. Resolver las repeticiones por clave.
2. Para reconstruir una decisión, seleccionar las lecturas que ya se habían recibido hasta la hora de corte, inclusive.
3. Entre ellas buscar la hora **observada** más reciente. Si en ese instante hay saldos distintos, indicar conflicto. Si coinciden, se toma la primera recepción y se conservan las demás fuentes.
4. Comprobar la vigencia y los supuestos. Solo entonces guardar la previsión por separado con su versión de cálculo.

El índice por ciudad y hora permite consultar el historial pertinente. Se puede recalcular con código y enviar al modelo únicamente un resumen de la respuesta y las referencias necesarias. El volumen de texto enviado a la IA no tiene por qué crecer con cada lectura.

## Demostración repetible

Desde la raíz del repositorio, con Node.js 24 y sin dependencias externas para H1, se pueden ejecutar la [demostración](examples/demo.mjs) y las [pruebas](tests/h1.test.mjs).

```sh
node ikanager/examples/demo.mjs
node --test ikanager/tests/h1.test.mjs
```

La demostración usa la [ciudad ficticia](examples/city.mjs), guarda la lectura y la previsión, cierra la conexión, vuelve a abrirla, cambia el nombre y repite la importación. Tras ese paso debe haber una lectura de 240 y una previsión de 120. Después incorpora una observación más antigua de 300. El saldo observado más reciente sigue siendo 240. La prueba de persistencia abre la misma base desde otro proceso de Node.

### Ejercicio de comprobación

Una fuente ve 230 unidades a las 10:01, pero el dato se registra a las 10:10. Antes ya se habían visto 240 a las 10:00 y registrado a las 10:02. ¿Qué lectura debería utilizarse al reconstruir la decisión de las 10:02? ¿Y al decidir a las 10:10?

<details>
<summary>Ver respuesta y motivo</summary>

A las 10:02 solo se conocía la lectura de 240. A las 10:10 ya se dispone de ambas. La de 230 corresponde al instante observado más reciente. Aplicar retrospectivamente las 230 a la decisión de las 10:02 atribuiría al sistema un conocimiento que entonces no tenía.

</details>

## Alcance del hito

La verificación local cubre identidad, integridad de las relaciones, reimportación, cambio de nombre, recepción tardía, conflicto de fuentes, vigencia, cálculos, errores de entrada y recuperación desde otro proceso. El adaptador SQLite es una referencia de diseño. Se mantienen pendientes la persistencia gestionada en la nube, la concurrencia entre escritores, la recuperación de copias de seguridad y el ciclo de ejecución de acciones.

La siguiente cuestión para H2 es cómo representar una intención, su reserva, el intento y la prueba del resultado. Una reserva puede reducir el saldo disponible para planificar sin cambiar el saldo observado. La misma distinción entre hechos y previsiones se aplicará a las acciones.

### Referencias técnicas

- [SQLite · Claves externas](https://www.sqlite.org/foreignkeys.html) y [restricciones de las tablas](https://www.sqlite.org/lang_createtable.html).
- [SQLite · Tratamiento de conflictos en inserciones](https://www.sqlite.org/lang_upsert.html).
- [Node.js 24 · Módulo SQLite](https://nodejs.org/download/release/latest-krypton/docs/api/sqlite.html).
