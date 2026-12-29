# H1.5.9.1 · Cómo afecta el santuario a una previsión

Una ciudad que suministra vino puede seguir produciendo tras el fin de una bendición. Lo que cambia en ese instante es la confianza en la tasa anterior. Ikanager deja de proyectar esa cifra cuando alcanza el primer vencimiento posible. La ruta, los barcos y el servicio de la taberna permanecen intactos.

## Captura y consulta

1. Abrir la sesión privada con el [procedimiento de persistencia](persistencia.md). Comprobar el mundo, el jugador y la ciudad activa. Leer el panel recién abierto. Los cinco recursos deben estar presentes.
2. Enviar por la entrada estándar de `bin/shrine.mjs` una captura normalizada según el [ejemplo ficticio](../examples/shrine.json). Reservar `settled` para un panel actualizado. El campo `text` abarca desde el saldo de favor hasta la última barra. El reloj del juego debe incluir CET o CEST. Omitir `donations` si la visita solo constata valores.
3. Renovar mediante el [recolector](recoleccion.md) los filtros indicados por `renovarProduccion`. La fecha del nuevo informe tiene que cubrir el cambio. Cada cálculo conserva la hora de su propia fuente.
4. Consultar las [incidencias](incidencias.md) con una fecha UTC posterior al registro y cerrar la copia por el procedimiento habitual. Los comandos trabajan en local. Ninguno pulsa el botón de donación.

```sh
node ikanager/bin/shrine.mjs sesion < panel-privado.json
node ikanager/bin/incidents.mjs sesion 2026-03-30T06:00:00Z opciones.json
node --test ikanager/tests/shrine.test.mjs
```

Para ensayar una fecha posterior se puede añadir a las opciones el campo `"shrineAt": "2026-04-02T07:00:00Z"`. Las claves `shrine` y `scenario` separan el estado al corte del escenario futuro. Ambas consultas se limitan a datos ya registrados en ese corte. La previsión económica se refiere a la próxima salida real del horario.

## Qué se conserva

| Dato | Ámbito y efecto |
|---|---|
| Favor disponible | Saldo común. La diferencia entre dos visitas no identifica por sí sola el destinatario de un gasto. |
| Nivel del edificio | Ciudad observada. Se mantiene separado de la barra y del porcentaje local. |
| Adoración y benevolencia | Barra de 0 a 1.000 y contador por dios. Pan corresponde a madera, Dioniso a vino, Tique a mármol, Tea a cristal y Hefesto a azufre. Pluto queda fuera de estos recursos. |
| Donación comunicada | Intervalo UTC entre `from` y `through` por deidad. Si se conoce el instante exacto, ambos extremos coinciden. El caso habitual presupone una donación ordinaria sin otra ampliación. |
| Producción | Tasa bruta observada por ciudad y recurso. Una ayuda emergente puede aportar solo una parte del desglose. La falta de un dato no equivale a cero. |

La [guía de la comunidad](https://forum.ikariam.gameforge.com/forum/thread/110466-gu%C3%ADa-de-edificaci%C3%B3n-imperial-v5-versi%C3%B3n-de-ikariam-14-0-1/?postID=1311565) describe tres días de gracia y un descenso escalonado. El modelo usa 72 horas transcurridas desde una donación ordinaria. Un cambio de horario local no acorta ese plazo. A un contador abreviado se le concede una unidad de su última cifra en ambos sentidos por prudencia. Si también existe un intervalo de donación, se toma la intersección. Dos fuentes incompatibles requieren revisar la captura.

Al llegar al primer límite, se solicita otra observación. Para estudiar una posible pérdida de 100 puntos cada 24 horas, `worshipAt` muestra dos intervalos. Uno sitúa el primer salto al terminar la gracia y el otro lo retrasa un día. Ambos se detienen en cero. Son hipótesis hasta observar el cambio de barra y el siguiente escalón sin otra intervención. La consulta conserva el valor leído y nunca convierte estos escenarios en tasas de extracción.

## Efectos en el resto del sistema

- `ledger.shrine.capture` añade el panel a una tabla opcional. Se conserva el primer registro de una captura repetida. Una colisión revierte el lote. `ledger.shrine.outlook` recupera únicamente los paneles conocidos a la fecha solicitada, incluso tras volver a abrir la sesión.
- La última variación de adoración o una donación comunicada pide renovar las tasas de ese recurso. Las visitas posteriores con la misma barra no desplazan esa transición. La preparación de una comparación integral requiere haber renovado los filtros afectados.
- Las rutas y tabernas usan la primera fecha entre los límites del escenario, la caducidad de los efectos y la gracia de la deidad pertinente. Una ciudad que solo consume vino conserva su propio cálculo. El módulo de incertidumbre también acota las curvas de producción.
- `contrastProduction(antes, después, supuestos)` congela los demás factores y compara la producción resultante con una lectura posterior de la misma serie. Los supuestos quedan explícitos. Una coincidencia de las cifras redondeadas no demuestra una fórmula universal.
- Las copias anteriores siguen siendo legibles. El arranque muestra `revisarSantuario` y, si procede, `renovarProduccion`. Son indicadores para la siguiente consulta. No programan una visita ni ejecutan acciones en el juego.
