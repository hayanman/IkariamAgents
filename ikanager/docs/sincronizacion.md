# H1.5.5 · Qué mirar, cuándo y por qué

Una tarea necesita vino en dos ciudades. Otra quiere comprobar los barcos libres. Si la primera puede esperar hasta las 11:00 y la segunda admite una lectura desde las 10:45, podemos usar una sola sesión. Todavía queda decidir qué vistas abrir y cómo comprobar que realmente trajeron los datos.

Este módulo calcula la agenda, procesa proyecciones de la interfaz y vuelve a planificar sobre el registro local. El [catálogo](fuentes.md) recoge superficies comprobadas en una visita de lectura. El navegador lo manejó el operador durante el ensayo. El código publicado se ejecuta en local, sin conectarse al juego, comprar acceso, programar rutinas o emitir órdenes. Los ejemplos son ficticios.

## 1. Partir de una decisión

Cada petición nombra el campo, su ámbito y una ventana en UTC. `from` es el primer instante en que serviría una lectura. `by` es el último momento útil para iniciar la revisión. Quien fija el plazo descuenta el tiempo de acceso, lectura y actuación. Si una llegada todavía no podía producirse, mirar antes no resuelve la duda.

La [agenda](../src/sync.mjs) combina los siguientes motivos.

- El inventario vence 24 horas después del último control acreditado. Si falta el control inicial, se pide ahora. El perfil básico exige cinco saldos y consumo de vino por ciudad. Con `inventory(cityIds, productionByCity)` se añaden las tasas de producción de cada ciudad conocidas de antemano. Se pueden exigir capacidades mediante objetivos adicionales. Solo se cierra el perfil solicitado, con la hora más antigua entre las últimas lecturas válidas de sus campos. Un dato aislado no renueva el día entero.
- [H1.5.4](incertidumbre.md) calcula revisiones anticipadas sobre las series indicadas. Influyen el límite inferior de la reserva, el superior del espacio utilizado, el margen de transporte, las tasas desconocidas y las discrepancias. El 5 % inicial a las 24 horas es una hipótesis de trabajo.
- Las ventanas explícitas sirven para controles, tareas simultáneas y acontecimientos externos. Un movimiento incierto puede exigir mirar la flota y volver a conciliarlo con [H1.5.3](envios.md). El saldo por sí solo no prueba la recepción.

## 2. Agrupar por plazo

| Necesidad | Desde | Hasta | En la primera visita |
|---|---|---|---|
| Vino de dos ciudades | 10:30 | 11:00 | Sí |
| Flota | 10:45 | 11:15 | Sí |
| Comprobar un cambio posterior | 11:05 | 11:40 | Todavía no |

Sin sesión abierta esperamos al primer plazo, las 11:00. Si ya hay sesión a las 10:50, ambas lecturas son útiles. A las 10:35 solo lo es la primera. Si los datos ya llegaron con otra acción, desaparece la necesidad. Se indica cuántas ventanas han vencido. El plan presupone que los plazos incluyen un margen suficiente para la visita. No estima latencia de red.

## 3. Elegir las vistas

En el [planificador](../src/views.mjs), un objetivo de inventario representa un campo concreto de una ciudad. Una vista es una oportunidad de lectura. Abrir la misma pantalla con un filtro distinto cuenta como otra vista lógica. Una vista ya abierta cuesta cero aperturas. Hay ayudas que requieren pasar el cursor, y ese trabajo también se indica.

| Caso ficticio | Elección | Aperturas estimadas |
|---|---|---:|
| Saldo y capacidad del vino con el puerto de esa ciudad abierto | Cabecera y ayuda de vino | 0 |
| Cinco saldos de una ciudad | Ciudad | 1 |
| Vino de varias ciudades con el informe disponible | Filtro de vino | 1 |
| Cinco materiales y consumos de ocho ciudades con el informe | Un filtro por material | 5 |
| Mismo inventario sin acceso al informe | Ciudad y ayuda del vino en cada una | 8 |

El planificador parte de las vistas permitidas y elimina las que no aportan ningún objetivo o están dominadas por otra más económica. Para cubrir todos los objetivos posibles examina primero los campos con menos alternativas. Minimiza aperturas y desempata por número de vistas y una estimación del trabajo de lectura en filas y ayudas. Una página que ya está delante se aprovecha primero. El resultado depende del catálogo, el acceso y el estado de la sesión.

El método `exact` indica que se terminó la búsqueda de cobertura de los objetivos alcanzables. Si se agotan 20.000 nodos de búsqueda o el presupuesto de aperturas no basta, `greedy` prioriza datos urgentes y después cobertura sin repetir campos. `deferred` conserva lo aplazado por presupuesto. `unsupported` incluye campos sin una vía disponible o con las alternativas agotadas. La selección de una página expresa una expectativa.

## 4. Extraer los campos y comprobar la página

1. Confirmar mundo, cuenta y ciudad activa con el selector y el identificador de su enlace. El título puede describir otra ciudad con una cuenta atrás. Los cargos, los avisos y el contenido de mensajes quedan fuera de la lectura.
2. En la tabla del imperio, comprobar el filtro y el cuerpo ya renovado. Se observó que la etiqueta podía cambiar antes que las filas. El lector debe verificar la carga antes de indicar `settled`. Si cambia el filtro, `materialPage` también exige las filas anteriores y rechaza una firma idéntica, incluso con otro orden o distintos temporizadores. Un cambio de números aislado no acredita el filtro.
3. [`empireRows`](../src/readings.mjs) recibe los encabezados y las celdas visibles con el identificador de cada ciudad. Aísla las filas Total y Transportes de bienes. Cuando las cantidades lo permiten, se exige que saldos más transporte cuadren con el total. La vista «Todas las materias primas» suma materiales. Un plazo hasta el llenado es una duración.
4. [`cityPage`](../src/readings.mjs) recibe la cabecera de la ciudad y, si están disponibles, las ayudas. Contrasta cada etiqueta y trata `glass` como cristal. Un guion conserva la ausencia de dato. Un cero explícito sí es una medida. Una cantidad abreviada en millones no se guarda como exacta.
5. Conservar hora de lectura, hora de registro y procedencia. En una tabla se pueden indicar `stockAt`, `productionAt` y `consumptionAt` por fila. Si una celda se arrastra, se mantiene su hora anterior. Un valor temporal explícito `null` excluye el campo. Una consulta del DOM no demuestra a qué segundo se actualizó el servidor. No convertir una repetición de pantalla en una muestra independiente para calibrar errores.

### Lectura directa de los campos visibles

El [lector del informe](../src/visible-material.mjs) permite obtener en bloque las filas de las ciudades sin abrir cada una. Se probó sobre los cinco filtros de la interfaz española. La inspección del DOM es equivalente a leer los elementos representados en la página. El ensayo no tuvo acceso al tráfico del panel Network. Se desconoce si una respuesta de red contiene más información.

1. Abrir el informe con acceso ya disponible. Seleccionar un material y comprobar la renovación de las filas. El rótulo puede adelantarse a los datos. Comparar por identificador de ciudad, sin depender de la posición en la tabla. Si dos filtros muestran los mismos saldos y no se puede acreditar el cambio, se descarta la muestra.
2. Evaluar la función autónoma `readVisibleMaterial` sobre el documento visible. El lector devuelve la hora mostrada, el material, las filas compactas, el transporte y el total. La hora del juego acredita el momento de la inspección. Una vista que lleva tiempo abierta puede conservar la tabla anterior aunque el reloj siga avanzando.
3. Si el total está abreviado en millones, pasar el cursor sobre él y volver a leer. Se observó que la ayuda de un material podía persistir al cambiar el filtro. Una celda exacta tiene prioridad. Ante una abreviatura, la ayuda debe concordar con la escala indicada y con la suma exacta de las ciudades más el transporte.
4. En local, `visibleMaterialPage(report, context)` valida ciudades, tiempos y controles, y prepara una captura para `ledger.observations.capture`. El contexto indica mundo y cuenta ya verificados, lista de identificadores esperados, material solicitado, identidad y horas de captura. También exige confirmación de carga y, si hubo un cambio de material, el informe anterior. Las tasas ausentes se mantienen desconocidas.

Ejemplo para un informe recién cargado cuya procedencia ya se verificó. El navegador devuelve `report`. El adaptador local recibe el contexto por separado. Una repetición de la misma captura debe conservar el código y el instante originales.

```js
import {visibleMaterialPage} from '../src/visible-material.mjs';

const page = visibleMaterialPage(report, {
  ...account, cityIds, captureId, observedAt, recordedAt, requested: 'wine',
  settled: loadConfirmed, switched: true, previous
});
const counts = ledger.observations.capture(account, page);
```

El lector no cambia de filtro, no inicia una sesión y no realiza peticiones propias. El juego puede hacer peticiones al cambiar la vista. Las [pruebas](../tests/visible-material.test.mjs) incluyen una ayuda antigua, un total redondeado, una tabla incompleta, un cambio de filtro sin renovar y una captura repetida.

## 5. Registrar solo lo observado

El adaptador admite existencias, producción, capacidad y consumo de vino. Los demás tipos del catálogo tienen distinto grado de verificación y todavía no cuentan con persistencia automática en este módulo. Por ejemplo, se puede confirmar que se leyó la columna de fases de la flota. La identidad y el efecto de cada envío exigen sus pruebas propias.

El [registro](../src/observations.mjs) agrupa las escrituras de una captura bajo una transacción. Una repetición con el mismo identificador conserva la primera recepción. Una sola consulta SQL por comprobación de cobertura recupera la última hora y los conflictos de los campos del periodo. Si dos valores simultáneos se contradicen, el campo sigue pendiente.

El siguiente fragmento muestra el contrato. El lector entrega una proyección ya delimitada de los elementos visibles. No se conserva el HTML.

```js
const round = syncRound(ledger, {account,cityIds,knownAt,lastFullAt,requests,
  windows,premium:true,budget:5});
const plan = round.plan({now:knownAt});
const next = plan.views[0];
// Ejemplo de una lectura imperial cuando el siguiente paso es un material.
if (next?.source === 'material') {
  const values = empireRows(visibleTable,next.resource);
  const page = materialPage({...capture, ...values, requested:next.resource});
  ledger.observations.capture(account,page);
  round.attempted(next.id);
  console.log(brief(round.plan({now:page.recordedAt,inSession:true})));
}
```

`capture` incluye mundo, cuenta, código de captura, horas UTC, etiqueta seleccionada, comprobación de carga y si se cambió de filtro. Las ciudades se registran antes de escribir. Tras un fallo también se comunica `attempted`, sin insertar observaciones. Una respuesta parcial obliga a recalcular las alternativas. Si falta acceso al informe, iniciar una ronda con `premium:false`. El valor por defecto es falso. Ninguna vista exige adquirir una mejora.

## 6. Detenerse, contrastar y medir

- `read` propone el siguiente paso. Solo el primer paso se usa antes de volver a planificar. Si hay una necesidad externa nueva, se recalcula la ronda con las peticiones vigentes.
- `wait` deja una fecha calculada. No crea una tarea programada.
- `blocked` conserva objetivos pendientes sin reintentar indefinidamente una vista.
- `review` devuelve el control al simulador. Conviene reevaluar con la nueva información antes de otra visita. Si los datos son recientes y la reserva sigue en riesgo, el problema puede requerir una decisión logística. Ningún estado autoriza una acción.

La agenda de una visita vive en memoria. Al cerrarla se conserva de forma externa el corte acreditado del perfil diario. Al reanudar se recalculan los plazos. El perfil y la lista de ciudades deben corresponder al mismo ámbito. Tras una fundación o un cambio de perfil, se inicia otro control. Un inventario completado no garantiza que todas las proyecciones dispongan ya de tasas, capacidades y eventos suficientes.

`brief` genera una ficha con la próxima vista, las ayudas y los recuentos de trabajo pendiente. La lógica local evita pasar cada tabla al modelo. El número de aperturas, las sesiones, las peticiones HTTP, los bytes y los tokens son medidas distintas. H1.5.6 deberá contrastar decisiones y costes sobre las mismas oportunidades, ocultando las observaciones que cada política habría omitido.

## Comprobación reproducible

Desde la raíz del repositorio con Node.js 24 se pueden ejecutar el ejemplo, la generación del catálogo y las pruebas. Se contrastan las 512 combinaciones de saldos de tres ciudades por tres materiales con una búsqueda independiente por enumeración de todas las selecciones de filas y columnas.

```sh
node ikanager/examples/sync.mjs
node ikanager/examples/sync.mjs --markdown > ikanager/docs/fuentes.md
node --test ikanager/tests/sync.test.mjs
node --test ikanager/tests/*.test.mjs
```
