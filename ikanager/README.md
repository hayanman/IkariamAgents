# Ikanager · Modelo de datos del imperio

**H4.6 · Recuperación y coste de consulta** · [Guía](docs/recuperacion-y-coste.md) · [Control de escritura](src/closure-gate.mjs) · [Mediciones](src/closure-bench.mjs) · [Pruebas](tests/closure.test.mjs)

¿Puede cerrarse una sesión con un viaje incierto y volver a abrirla sin perder los compromisos? Ejecutar `node --test ikanager/tests/closure.test.mjs` desde la raíz con Node 24 para ensayar la pausa, la copia de lectura y la reanudación verificada.

**H4.5 · Reservar y conciliar** · [Guía](docs/reservar-y-conciliar.md) · [Servicio](src/plan-store.mjs) · [Ejemplo](examples/plan-demo.mjs) · [Pruebas](tests/plan.test.mjs)

¿Cuándo se puede volver a usar la carga o el barco? Ejecutar `node ikanager/examples/plan-demo.mjs` desde la raíz con Node 24 para comparar 13 casos. Las reservas, los avisos manuales y las pruebas de salida y recepción quedan en versiones independientes de un mismo plan ficticio.

**H4.4 · Registrar lecturas y comparar envíos** · [Guía](docs/registro-y-cobertura.md) · [Servicio](src/supply-service.mjs) · [Ejemplo](examples/supply-demo.mjs) · [Pruebas](tests/supply.test.mjs)

¿Hasta cuándo tiene vino B y qué ocurre si la salida se retrasa tres horas? Ejecutar `node ikanager/examples/supply-demo.mjs` desde la raíz con Node 24. El ejemplo distingue las ocho horas desde ahora de las ocho horas desde la llegada y avisa cuando hay que renovar una lectura. Las cantidades quedan sin reservar.

**H4.3 · Consultar un envío desde el chat y el móvil** · [Guía](docs/consulta-privada.md) · [Consulta](src/private-query.mjs) · [Ejemplo](examples/private-consult.mjs) · [Pruebas](tests/private-query.test.mjs)

¿Por qué sigue pendiente V-001? El resumen y el detalle conservan la misma hora, el mismo motivo y los mismos compromisos. Ejecutar `node ikanager/examples/private-consult.mjs` desde la raíz con Node 24. Las continuaciones de ensayo permiten comparar la salida y la recepción sin cambiar el diario inicial.

**H4.2 · Persistencia privada en D1** · [Guía](docs/persistencia-d1.md) · [Adaptador](src/managed-journal.mjs) · [Verificador](examples/managed-check.mjs) · [Pruebas](tests/managed-journal.test.mjs)

Si la respuesta se pierde después de guardar una reserva, el mismo identificador permite recuperar el recibo sin descontar otra vez la carga. El ensayo conserva el diario y lo contrasta con H3.5. Ejecutar `node --test ikanager/tests/managed-journal.test.mjs` desde la raíz con Node 24 para reproducir los casos en local.

**H4.1 · Recuperar una operación** · [Guía](docs/consulta.md) · [Lector](src/operation-reader.mjs) · [Ejemplo](examples/operation-query.mjs) · [Pruebas](tests/operation-query.test.mjs)

¿Qué sigue comprometido después de interrumpir un envío? Ejecutar `node ikanager/examples/operation-query.mjs` desde la raíz con Node 24. Un segundo proceso recupera una sola operación autorizada y muestra la ficha, los datos que la respaldan y la prueba pendiente. El ensayo utiliza dos escenarios ficticios con el mismo alias.

**H3.5 · Cierre de H3** · [Resultados y límites](docs/cierre-h3.md) · [Mediciones](examples/offline-history.mjs) · [Pruebas](tests/offline-history.test.mjs)

El prototipo sin conexión superó los 14 casos y los 65 campos del banco en la misma revisión. Un reinicio y dos restauraciones independientes conservaron la operación pendiente sin repetir el intento. Ejecutar `node ikanager/examples/offline-history.mjs` desde la raíz con Node 24 para medir apertura, consulta y restauración con hasta 5.000 actualizaciones.

**H3.4 · Reservas por prioridad** · [Guía](docs/prioridad.md) · [Rondas](src/offline-round.mjs) · [Competencia](examples/offline-priority.mjs) · [Viajes independientes](examples/offline-cargo.mjs)

Dos solicitudes compiten por un saldo insuficiente. La de mayor prioridad viable obtiene los recursos y la otra queda aplazada sin retener carga, barcos ni espacio. Ejecutar `node ikanager/examples/offline-priority.mjs` desde la raíz con Node 24. Las [pruebas de prioridad](tests/offline-priority.test.mjs) invierten el orden de llegada y las [de carga](tests/offline-cargo.test.mjs) comprueban que cada viaje conserva su propia evidencia.

**H3.3 · Decidir la carga mínima** · [Guía](docs/cobertura.md) · [Cálculo](src/offline-coverage.mjs) · [Ejemplo](examples/offline-coverage.mjs) · [Pruebas](tests/offline-coverage.test.mjs)

¿Cuánto vino hay que enviar para mantener el suministro hasta una hora determinada? Ejecutar `node ikanager/examples/offline-coverage.mjs` desde la raíz con Node 24 para comparar dos referencias de tiempo y un viaje que llegaría tarde. El cálculo deja intactas las existencias y las reservas.

**H3.2 · Evidencia tras el reinicio** · [Guía](docs/evidencia-tardia.md) · [Interfaz](src/offline-evidence.mjs) · [Ejemplo](examples/offline-evidence.mjs) · [Pruebas](tests/offline-evidence.test.mjs)

¿Basta con ver el barco libre para dar por entregado el vino? Ejecutar `node ikanager/examples/offline-evidence.mjs` desde la raíz con Node 24. El ejemplo compara una recepción acreditada dos veces con una prueba independiente sobre la flota. Ambas parten de la misma copia de consulta.

**H3.1 · Prototipo sin conexión** · [Arquitectura y resultados](docs/prototipo.md) · [Interfaz](src/offline-session.mjs) · [Ejemplo](examples/offline.mjs) · [Pruebas](tests/offline.test.mjs)

El inventario, las reservas y el intento se recuperan juntos. Ejecutar `node ikanager/examples/offline.mjs` desde la raíz con Node 24 para interrumpir un traslado ficticio, reabrirlo en otro proceso y contrastar dos restauraciones de solo lectura.

**H2.6 · Cierre de H2** · [Prueba de estrés y resultados](docs/limites.md) · [Aula](docs/aprender-h2.md) · [Ensayo](examples/limits.mjs) · [Pruebas](tests/limits.test.mjs)

Con ocho procesos, una copia anterior al intento, un bonus que vence y una recepción tardía, se registró un solo inicio y una sola entrega. Para repetir el ensayo de 3.000 solicitudes de inicio y 1.000 presentaciones de la recepción, ejecutar `node ikanager/examples/limits.mjs --stress`. El alcance es el transporte interno simulado.

**H2.5** · [Recuperación entre sesiones](docs/recuperacion.md) · [Diario](src/attempt-journal.mjs) · [Control de vigencia](src/session-head.mjs) · [Copias](src/session-recovery.mjs) · [Ejemplo](examples/recovery.mjs) · [Pruebas](tests/session-recovery.test.mjs)

Una copia anterior al intento puede mostrar una reserva que ya se ha utilizado. La nueva sesión recupera el justificante del diario compartido y bloquea la repetición. En otra conversación se puede consultar el último corte publicado sin permiso de escritura. Ejecutar `node ikanager/examples/recovery.mjs` desde la raíz con Node 24.

**H2.4** · [Qué acredita cada prueba](docs/evidencia.md) · [Evaluación](src/transport-evidence.mjs) · [Ejemplo](examples/evidence.mjs) · [Pruebas](tests/transport-evidence.test.mjs)

Una búsqueda sin resultados mantiene la reserva. Un rechazo explícito sin efectos permite estudiar otro envío tras renovar las lecturas. Una salida que contradice ese rechazo obliga a revisar el caso. Ejecutar `node ikanager/examples/evidence.mjs` para comparar los tres desenlaces.

**H2.3** · [Aula de H2](docs/aprender-h2.md) · [Contrato de intentos](docs/intentos.md) · [Decisión](src/attempts.mjs) · [Diario de ensayo](src/attempt-journal.mjs) · [Ejemplo](examples/attempts.mjs) · [Pruebas](tests/attempts.test.mjs)

Antes de pasar un transporte al simulador se registra su intento en un diario SQLite independiente. Tras un corte, la misma petición recupera el justificante guardado. Para practicar con una reserva, un reinicio y dos pruebas tardías, ejecutar `node ikanager/examples/attempts.mjs` desde la raíz con Node 24.

**H2.2** · [Flota y reservas](docs/reservas.md) · [Mercantes](src/merchant-fleet.mjs) · [Reservas](src/reservations.mjs) · [Saldos](src/reservation-balance.mjs) · [Ejemplo](examples/reservations.mjs) · [Pruebas](tests/reservations.test.mjs)

El calendario ajusta la flota por compras, bonificaciones de conexión y mejoras de carga. Una reserva interna protege existencias, espacio de destino y mercantes. Ejecutar `node ikanager/examples/reservations.mjs` para comprobar cómo cambia la decisión entre paz y guerra y qué ocurre al caducar un bonus.

**H2.1** · [Identidad y ciclo de vida de una operación](docs/operaciones.md) · [Contrato](src/operations.mjs) · [Reparto por viaje](src/operation-intent.mjs) · [Ejemplo](examples/operations.mjs) · [Pruebas](tests/operations.test.mjs)

Si se interrumpe un envío después del intento, su resultado queda pendiente de prueba. El registro distingue los viajes de un turno y detecta si otra propuesta vuelve a pedir las mismas unidades. Ejecutar `node ikanager/examples/operations.mjs` para reproducir una interrupción sin conexión al juego.

**Cierre de H1.5.** La simulación contempla la carga en origen y la entrega al llegar, sin tiempo de descarga. La calibración del favor divino y el cálculo de puntos de acción quedan pendientes.

**H1.5.9.4** · [Planificador multiviaje](docs/multiviaje.md) · [Simulación](src/multi-trip.mjs) · [Flota y muelles](src/voyage-calendar.mjs) · [Producción y depósitos](src/voyage-supply.mjs) · [Ejemplo](examples/multi-trip.mjs) · [Pruebas](tests/multi-trip.test.mjs)

Entre ciudades propias los mercantes quedan libres al entregar los recursos. Para transportes con otros jugadores se suma el tiempo de regreso. El calendario calcula la primera hora de acopio del plan y reordena las solicitudes pendientes al cambiar la prioridad militar. Para comparar la misma residencia en paz y con un cambio a guerra, ejecutar `node ikanager/examples/multi-trip.mjs`.

**H1.5.9.3** · [Ampliaciones y prioridades](docs/construccion.md) · [Generador](src/construction.mjs) · [Paz y guerra](examples/residence.mjs) · [Pruebas de obra](tests/construction.test.mjs) · [Pruebas de prioridad](tests/trade-priority.test.mjs)

Al seleccionar una ampliación, Ikanager calcula qué puede aportar la ciudad y genera una petición por cada material que falte. La simulación reparte los barcos por prioridad de 100 a 1. Para ver quién recibe la única carga disponible al cambiar de paz a guerra, ejecutar `node ikanager/examples/residence.mjs`.

**H1.5.9.2** · [Exportación e importación](docs/comercio.md) · [Balances](src/trade-balance.mjs) · [Reparto](src/trade-plan.mjs) · [Consulta local](bin/trade.mjs) · [Ejemplo](examples/trade.mjs) · [Pruebas](tests/trade.test.mjs)

Cada ciudad protege su consumo y sus proyectos. La isla reúne las ofertas de sus productores y las peticiones pendientes de cada destino. El simulador distingue una carga necesaria hoy del ritmo diario de mantenimiento. Se puede probar sin conexión con `node ikanager/examples/trade.mjs`.

**H1.5.9.1** · [Santuario y producción](docs/santuario.md) · [Contadores](src/shrine.mjs) · [Historial](src/shrine-log.mjs) · [Importar un panel](bin/shrine.mjs) · [Pruebas](tests/shrine.test.mjs)

Las lecturas del santuario acotan la vigencia de la producción por recurso. Una recarga pide comprobar las tasas afectadas. Cada ruta y cada taberna conserva el límite de tiempo aplicable a su ciudad.

**H1.5.9** · [Rutas y tabernas](docs/incidencias.md) · [Pronóstico](src/incidents.mjs) · [Bonificaciones](src/production.mjs) · [Consulta local](bin/incidents.mjs) · [Ejemplo](examples/incidents.mjs) · [Pruebas](tests/incidents.test.mjs)

La primera versión contrasta la próxima salida diaria con el vino disponible y el servicio de la taberna. Las alertas son de solo lectura. El desglose de producción permite ensayar cambios sin duplicar bonificaciones.

**H1.5.8** · [Prueba ciega y convención tm](docs/prueba-ciega.md) · [Avisos manuales](bin/manual.mjs) · [Fases de la flota](src/fleet.mjs)

`tm` significa turno manual. En una prueba ciega, guardar el diagnóstico antes de registrar el aviso. La marca por sí sola no acredita un envío ni una obra.

**H1.5.7** · [Detectar intervenciones sin aviso](docs/deteccion.md) · [Detector](src/silent.mjs) · [Persistencia de revisiones](src/watch-log.mjs) · [Analizar una captura](bin/watch.mjs) · [Pruebas](tests/silent.test.mjs)

En cada sesión de lectura, comparar los informes renovados con la copia anterior antes de efectuar el cierre. La ausencia de aviso no confirma que la cuenta haya permanecido inactiva.

**H1.5.6** · [Comparar tres estrategias en un turno manual](docs/evaluacion.md) · [Flota y llegadas](src/fleet.mjs) · [Evaluación](src/evaluation.mjs) · [Casos reproducibles](tests/evaluation.test.mjs)

**H1.5.5.4** · [Persistencia y recuperación entre sesiones](docs/persistencia.md) · [Inicio y cierre](bin/session.py) · [Controlador del almacenamiento](src/session-host.mjs) · [Aviso de envíos manuales](bin/manual.mjs) · [Pruebas](tests/session.test.mjs)

Al comenzar una sesión con datos del imperio, recuperar primero la última copia confirmada y comprobar el recibo de inicio. Si hay envíos manuales pendientes, revisar la flota antes de calcular transportes. El arranque por sí solo no abre el juego. Al cerrar, guardar los cambios y confirmar la versión publicada.

**H1.5.5.3** · [Del navegador a SQLite](docs/integracion.md) · [Controlador](src/producer.mjs) · [Intercambio](src/exchange.mjs) · [Receptor](bin/receive.mjs) · [Ejemplo](examples/exchange.mjs) · [Pruebas](tests/exchange.test.mjs)

**H1.5.5.2** · [Recolección con un presupuesto de tokens](docs/recoleccion.md) · [Recolector](src/collector.mjs) · [Intercambio compacto](src/material-batch.mjs) · [Ejemplo medible](examples/collector.mjs) · [Pruebas](tests/collector.test.mjs)

**H1.5.5.1** · [Qué puede obtenerse en una consulta e investigación de IkaEasy](docs/acceso.md) · [Inventario local](src/empire.mjs) · [Ejemplo](examples/empire.mjs) · [Pruebas](tests/empire.test.mjs)

**H1.5.5** · [Sincronización inteligente](docs/sincronizacion.md) · [Catálogo de fuentes](docs/fuentes.md) · [Agenda](src/sync.mjs) · [Planificador](src/views.mjs) · [Lecturas](src/readings.mjs) · [Ejemplo](examples/sync.mjs) · [Pruebas](tests/sync.test.mjs)

**H1.5.4** · [Margen diario y lecturas oportunistas](docs/incertidumbre.md) · [Cálculo](src/uncertainty.mjs) · [Registro](src/uncertainty-log.mjs) · [Ejemplo](examples/uncertainty.mjs) · [Pruebas](tests/uncertainty.test.mjs)

**H1.5.3** · [Cómo reconocer un envío manual sin contarlo dos veces](docs/envios.md) · [Eventos](src/shipment-events.mjs) · [Registro SQLite](src/shipment-log.mjs) · [Ejemplo](examples/shipments.mjs) · [Pruebas](tests/shipments.test.mjs)

**H1.5.2** · [Motor temporal explicado paso a paso](docs/tiempo.md) · [Código](src/temporal.mjs) · [Ejemplo](examples/temporal.mjs) · [Contraste independiente](tests/temporal-reference.test.mjs)

**H1.5.1** · [Guía de clasificación](#h151) · [Diccionario completo](docs/variables.md) · [Ejemplo ejecutable](examples/catalog.mjs) · [Pruebas](tests/catalog.test.mjs)

El proyecto parte de una lectura de vino en H1. H1.5.1 clasifica cómo cambia cada dato. H1.5.2 calcula la evolución del saldo de un material en una ciudad. H1.5.3 identifica los efectos de cada envío y los integra en ese cálculo. H1.5.4 estima la incertidumbre y determina cuándo volver a observar el saldo. H1.5.5 agrupa los plazos, elige vistas y comprueba qué falta tras cada captura. H1.5.5.1 reúne las últimas observaciones económicas en una consulta local. H1.5.5.2 comparte las lecturas y entrega solo el detalle solicitado. H1.5.5.3 conecta el navegador y SQLite mediante una entrega privada y confirma el resultado con un recibo breve. Los ejemplos y pruebas de esta carpeta se ejecutan sin conexión con el juego.

## H1 · Cómo representar una ciudad sin perder su historia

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

H1.5 representa la evolución y la incertidumbre del imperio. H2.1 toma sus propuestas como punto de partida.

<a id="h151"></a>

## H1.5.1 · Qué cambia y qué evidencia necesitamos

**Pregunta de diseño.** A las 10:00 hay 240 de vino. El consumo es de 60 por hora. La interfaz anuncia una llegada a las 11:00. ¿Qué podremos afirmar a las 11:05 sin volver a mirar?

| Dato | Qué sabemos | Qué puede hacer el sistema con él |
|---|---|---|
| `resource.stock` | Se vieron 240 a las 10:00. | Mantener la lectura y proyectar un escenario. |
| `wine.consumption` | Se consumían 60 por hora. | Aplicar la tasa durante el tramo en que siga siendo válida. |
| `movement.eta` | Había una llegada prevista a las 11:00. | Proponer una revisión si cambia el plan. |
| `movement.receipt` | Falta evidencia de recepción. | Mantener la entrega pendiente de comprobar. |
| `wine.coverage` | Depende de saldo, tasa, carga y compromisos. | Indicar qué supuestos cambian la respuesta. |

Con producción nula acreditada, consumo constante y sin otras salidas, el escenario sin entrega da 175 unidades a las 11:05. El escenario con entrega requiere conocer la carga, el momento y el espacio disponible. El hecho de que sean las 11:05 solo acredita que pasó el plazo.

### Qué aporta cada definición

El [diccionario](docs/variables.md) se genera desde una [fuente única](src/catalog.mjs). Las primeras trece áreas representan el juego y la última describe información interna para planificar y explicar cambios. Cada tipo especifica una clave, un significado, una unidad, una fuente prevista, un comportamiento y motivos de revisión. Los tipos derivados enumeran sus entradas. El inventario es ampliable. No se ha certificado la cobertura de todas las versiones, mundos o interfaces.

- **Identidad.** Mundo y cuenta delimitan la información. Los saldos llevan ciudad y material. El tipo de barco distingue mercantes y cargueros. Dos puertos se distinguen por parcela. El nivel acabado, el activo, el encolado y el ofrecido son campos distintos.
- **Tiempo.** Conservar en cada lectura fuente, evento, hora observada y hora de registro de H1. Una previsión se guarda por separado con su modelo y supuestos. El reloj por sí mismo nunca acredita el final de una obra, una entrega o la devolución de barcos.
- **Ausencia.** Distinguir cero observado, campo ausente, dato que no aplica, conflicto y caducidad. La ausencia de una tasa de producción requiere evidencia adicional antes de asumir producción nula. Una colección vacía solo acredita ausencia cuando se conoce el alcance de la lectura.
- **Vigencia.** La clase describe cómo cambia el dato. La decisión determina qué fiabilidad exige. Por ejemplo, se puede comparar dos rutas con una estimación pero se necesita comprobar los barcos antes de asignarlos. Los plazos concretos de revisión se calibrarán después.
- **Coste.** Un campo nuevo se registra como pendiente de clasificación. Se conserva la observación original en privado. Una aplicación podrá consultar una sola ficha o un subconjunto. No es necesario enviar el catálogo completo al modelo en cada turno.

Las claves públicas de recursos son `wood`, `wine`, `marble`, `crystal` y `sulfur`. El clasificador de nombres de partes urbanos reconoce saldos y producción por material, además de campos sencillos y colecciones. El alias de otro esquema, por ejemplo `glass`, requiere un adaptador explícito de esa fuente. El clasificador no interpreta valores ni supone que un bloque de edificios represente una sola parcela.

### Cuando alguien juega entre lecturas

Una observación válida actualiza el conocimiento del saldo. La causa es otra pregunta. [La clasificación de discrepancias](src/classification.mjs) conserva esa distinción. Un aviso como «he jugado» orienta la revisión de las decisiones que dependan del estado anterior. Si el ámbito es desconocido, se revisan primero los datos imprescindibles para la próxima decisión. Si se conocen origen, destino y material, se acota la revisión a los saldos, movimientos, barcos y compromisos afectados.

| Señales ya vinculadas al caso | Clasificación | Lectura correcta |
|---|---|---|
| Solo una diferencia entre previsión y lectura | `unexplained` | Se desconoce la causa. |
| Aviso del jugador | `manual_reported` | Existe una declaración de intervención. |
| Registro de intervención relacionado | `manual_supported` | Hay respaldo para la hipótesis manual. Puede haber otros cambios. |
| Intento pendiente de aclarar | `attempt_unresolved` | La diferencia no acredita el resultado de la orden. |
| Indicios contradictorios o causas en competencia | `ambiguous` | Mantener las alternativas y buscar evidencia. |

La relación con el caso exige revisar tiempo, material, ciudad e identificador cuando esté disponible. La función recibe señales previamente vinculadas. No decide esa relación por coincidencia de cantidades. Toda discrepancia aún sin conciliar se conserva al evaluar el error operativo y se excluye del ajuste de tasas. Un aviso tardío no cambia lo que se sabía antes. Si una nueva lectura ya incluye el gasto, descontarlo otra vez duplicaría la salida.

### Comprobación reproducible

Con Node.js 24 desde la raíz del repositorio se puede consultar una ficha, exportar el catálogo y ejecutar las comprobaciones.

```sh
node ikanager/examples/catalog.mjs movement.eta
node ikanager/examples/catalog.mjs resource.stock
node ikanager/examples/catalog.mjs --json
node --test ikanager/tests/*.test.mjs
```

Para regenerar el diccionario tras modificar las definiciones se ejecuta `node ikanager/examples/catalog.mjs --markdown > ikanager/docs/variables.md`. Las pruebas detectan divergencias, duplicados, referencias ausentes y ciclos. El grafo devuelve **tipos** potencialmente afectados por otro tipo. El motor temporal recibe una ciudad y un material concretos y rechaza los movimientos de otra serie.

Registrar un dato sobre ambrosía, compras o mensajes carece de efectos sobre el juego.

## H1.5.2 · Motor temporal

El [ejemplo del vino](docs/tiempo.md) parte de 2.000 unidades, una producción de 100 por hora y un consumo de 60. Seis horas después hay 2.240 previstas. Con una entrada de 500 y una salida de 300 el saldo ascendería a 2.440 si hay espacio. Con capacidad de 2.600 la misma secuencia deja 2.380 por saturación antes de la salida.

El [motor](src/temporal.mjs) compara escenarios sin escribir previsiones exploratorias. Puede devolver el primer instante de llenado o agotamiento y el detalle de cada tramo. Los cambios se aportan ya identificados. La vinculación de las distintas evidencias de un movimiento corresponde a H1.5.3.

Desde la raíz, con Node.js 24, se pueden ejecutar el ejemplo y la suite de Ikanager.

```sh
node ikanager/examples/temporal.mjs
node --test ikanager/tests/*.test.mjs
```

## H1.5.3 · Eventos de transporte

Si el jugador avisa de un envío y dos pantallas confirman la recepción, ¿cuántas veces sumamos la carga? [La guía](docs/envios.md) muestra cómo guardar cada prueba, reconocer un solo viaje y tener en cuenta que el saldo de destino puede incluir ya la recepción.

El [registro](src/shipment-log.mjs) distingue el descuento en origen, la salida de los barcos, la recepción y la disponibilidad posterior de la flota. Una declaración sin identificador queda pendiente de contraste. Un movimiento con evidencia suficiente puede incorporarse aunque nadie haya avisado del envío. Las lecturas y los casos ficticios permiten probar estas reglas en SQLite. El módulo recibe datos normalizados y carece de conexión con el juego.

Para proyectar con los eventos registrados se utiliza `ledger.shipments.projectWine`, `projectStock` o `projectMany`. Los ejemplos previos permanecen disponibles para estudiar los cálculos por separado.

```sh
node ikanager/examples/shipments.mjs
node --test ikanager/tests/shipments.test.mjs
node --test ikanager/tests/*.test.mjs
```

## H1.5.4 · Margen de error y lecturas oportunistas

Se ensaya un margen inicial del **5 % acumulado en 24 horas**. En seis horas equivale a un 1,25 %. Se ajusta por separado el riesgo de gastar más de lo disponible y el de recibir una carga demasiado grande. La [guía](docs/incertidumbre.md) explica por qué una revisión integral diaria puede convivir con una comprobación puntual mucho antes.

El [adaptador de lecturas](src/observations.mjs) reutiliza campos ya presentes en una respuesta interpretada. Cada dato conserva su propia hora. El pronóstico se puede guardar antes de conocer cuándo llegará la próxima lectura. La comparación posterior conserva los fallos operativos y acota qué resultados pueden estrechar el margen.

```sh
node ikanager/examples/uncertainty.mjs
node --test ikanager/tests/uncertainty.test.mjs
node --test ikanager/tests/*.test.mjs
```

La política es experimental. Estas funciones calculan plazos en local. El lector de la página real, la programación de visitas y la ejecución de acciones quedan fuera de esta prueba.

## H1.5.5 · Elegir las páginas de una visita

Si falta vino en varias ciudades, un filtro global puede bastar. Si en una ciudad faltan cinco saldos y ya estamos en su puerto, podemos leerlos en la cabecera. La [guía](docs/sincronizacion.md) explica el seguimiento de plazos y cómo comprobar el resultado sin dar por buena una página incompleta. El [catálogo](docs/fuentes.md) separa campos visibles, indicios y fuentes pendientes.

El [lector del informe imperial](src/visible-material.mjs) extrae las filas visibles de todas las ciudades para el material seleccionado. La [prueba de integración](tests/visible-material.test.mjs) comprueba los totales y el registro en SQLite.

```sh
node ikanager/examples/sync.mjs
node ikanager/examples/sync.mjs --json
node --test ikanager/tests/sync.test.mjs
node --test ikanager/tests/*.test.mjs
```

### Referencias técnicas

- [SQLite · Claves externas](https://www.sqlite.org/foreignkeys.html) y [restricciones de las tablas](https://www.sqlite.org/lang_createtable.html).
- [SQLite · Tratamiento de conflictos en inserciones](https://www.sqlite.org/lang_upsert.html).
- [Node.js 24 · Módulo SQLite](https://nodejs.org/download/release/latest-krypton/docs/api/sqlite.html).
