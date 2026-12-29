# H1.5.9 · Rutas comerciales, tabernas y producción

Esta primera versión calcula la próxima salida diaria por ruta y revisa las tabernas de la cuenta. Trabaja sobre la copia local. Tan solo genera diagnósticos. La previsión nunca descuenta mercancía, reserva mercantes ni acredita una entrega.

Para comparar la carga configurada con la demanda del destino, consultar [Exportación e importación](comercio.md). La comparación reutiliza el diagnóstico de la próxima salida.

## Prueba sin conexión

Desde la raíz, con Node 24, se puede ejecutar el ejemplo con datos ficticios.

```sh
node ikanager/examples/incidents.mjs
node --test ikanager/tests/incidents.test.mjs
node --test ikanager/tests/*.test.mjs
```

A las 07:10 de invierno hay 1.200 de vino. Se producen 294/h y se sirven 60/h. En los 110 minutos hasta las 09:00 se añaden 429 unidades. La ruta pide 1.700. El centro de la previsión queda en 1.629 y faltan 71 unidades incluso antes de proteger el servicio. El ejemplo también simula una taberna con saldo y consumo interrumpido.

## Contrato de lectura

1. Recuperar la [sesión privada](persistencia.md). Verificar mundo, jugador, ciudad e identidad del informe visible. Mantener las horas de observación y registro separadas. Un panel retenido se descarta.
2. En la pestaña de rutas del puerto, `readVisibleRoutes` lee los selectores y la cantidad de cada fila. `parseRoutes` recibe un objeto con `scope`, `settled` y `report`. El controlador solo marca el panel como listo si es una apertura nueva sin ediciones y todas las filas están disponibles. El número de ranura identifica una fila dentro de esa captura. Un precio, la duración ofertada o la preferencia de renovación no prueban una vigencia. El contador visible conserva un minuto de margen. Si falta, revisar.
3. En cada taberna, `readVisibleTavern` obtiene nivel de servicio y cantidad seleccionada por hora. `parseTavern` exige también `cityId` y `activeCityId`. El nivel del edificio es otro campo. El gasto efectivo procede del filtro de vino. No descontar de nuevo el ahorro de la prensa. La cantidad deseada por el jugador puede indicarse aparte.
4. En una explotación, `parseProductionTip` analiza las líneas de la ayuda de producción, desde el aporte de trabajadores hasta el total. La tasa principal del panel se conserva aparte del total de la ayuda. Las dos cifras pueden diferir por redondeo. La unidad de todos los porcentajes son puntos porcentuales.
5. Conservar las capturas mediante `ledger.incidents.capture(profile,scope,frames,recordedAt)`. Cada fila del lote lleva `kind` e `item`. Los tipos admitidos son `routes`, `tavern`, `production`, `failure`, `benchmark` y `prediction`. Una captura repetida añade cero filas. Si su contenido cambia bajo la misma clave se revierte el lote. Una lectura de inventario se incorpora por el recolector habitual. Los justificantes de entrega siguen pasando por el registro de transportes.

Los lectores del DOM son adaptadores para el informe en español. Las pruebas locales usan una representación sintética. Validar la integración en el navegador cuando cambie la estructura o el idioma. La hora de inspección no garantiza por sí sola la renovación de un panel.

## Diagnóstico desde una sesión restaurada

```sh
node ikanager/bin/incidents.mjs sesion 2026-03-07T06:15:00Z
node ikanager/bin/incidents.mjs sesion 2026-03-07T06:15:00Z opciones.json
```

Las opciones son supuestos de un escenario. Cada entrada de rutas se identifica por ranura y cada taberna por ciudad. La disponibilidad de barcos y puertos debe corresponder al instante de salida. El espacio en destino debe referirse a la recepción prevista.

```json
{
  "routes": {
    "0": {
      "leadMinutes": 20,
      "protectHours": 4,
      "bufferHours": 1,
      "minimum": 80,
      "committed": 0,
      "conditions": {"perShip": 500, "availableShips": 4, "portsClear": true, "destinationSpace": 2000}
    }
  },
  "taverns": {"2": {"desiredPerHour": 60, "leadMinutes": 90}}
}
```

- **Reloj.** La hora diaria se interpreta en Europe/Madrid y se guarda en UTC. Ante una hora repetida o inexistente se pide verificación. Solo se estudia la próxima salida con datos de hasta 24 horas. Un aviso manual posterior al horario obliga a refrescarlo.
- **Existencias.** Se usa el motor temporal con su capacidad y los movimientos demostrados. Se aplican las bandas de incertidumbre de H1.5.4. Un movimiento incierto bloquea el cálculo afectado. Un saldo de apertura posterior a una entrega ya incluye esa entrada.
- **Servicio.** Se protege por defecto una hora del mayor servicio entre efectivo, seleccionado y deseado, más la pérdida neta hasta el horizonte de cobertura. Es una cautela configurable. El consumo continuo aproxima los plazos. Una posible interrupción pide revisión, incluso si después llega vino. Hace falta evidencia para acreditar un reinicio.
- **Sostenibilidad.** `dailyNet` emplea 24 horas de tasas constantes. `dailyGap` mide cuánto falta cada día para repetir esa salida sin aportes externos. El cálculo no extrapola el comportamiento durante un cambio de hora ni incluye consumos de otros planes.
- **Estados.** `shortfall` indica que la carga excede incluso el extremo alto de la banda con el flujo supuesto. `review` exige verificar algún dato. `covered` indica cobertura bajo los supuestos aportados. Varias rutas que puedan competir por mercantes requieren revisión conjunta. El estado de la ruta carece de autoridad para ejecutar.
- **Seguimiento.** `ledger.incidents.taverns` revisa todas las ciudades aunque no sean exportadoras. Acota cada trayectoria al primer vencimiento conocido o próxima salida. `bufferAt` y `emptyAt` son estimaciones continuas. `checkBy` adelanta la revisión según el plazo aportado. Al reabrir una sesión, el resumen muestra excepciones sin cargar el historial completo.

## Cómo tratar las bonificaciones

Desde H1.5.9.1 el [historial del santuario](santuario.md) acota automáticamente la vigencia de cada tasa afectada. La consulta admite un objetivo opcional `shrineAt` para comparar dos hipótesis de pérdida de adoración.

La tasa observada manda. Una segunda vía intenta explicarla. La hipótesis para los casos sin corrupción es la siguiente.

```text
base = trabajadores + aporte de ayudantes × (1 + tecnocracia / 100)
local = bono de recompensa + teatro + Helios + edificio + dios
producción = base × (1 + mundo / 100) × (1 + local / 100)
```

El mundo se registra por recurso. Los paquetes disponibles en el inventario no demuestran efectos activos ni acumulables. Para la deidad se registra su porcentaje vigente por recurso y ciudad. El nivel, el favor disponible y la barra de culto son observaciones independientes. No se infiere su relación exacta a partir de una sola lectura. El teatro se registra solo si está activo, con su vencimiento cuando se conozca.

`productionAt` devuelve la tasa observada o una extrapolación constante. Un cambio explícito de factores produce un escenario separado. Un vencimiento conocido sin sustituto pide revisar la fuente. La fórmula requiere datos completos y deja pendiente la corrupción positiva. Si una celda está vacía, ensayar cero exige indicarlo de forma explícita.

La tabla adicional se crea con la primera escritura. El verificador de sesiones admite tanto la estructura antigua como su ampliación exacta. Para reabrir copias con esta tabla hay que usar la rama actualizada. Los resultados agregados no alimentan la calibración por ciudad. Las alertas se calculan al consultar la copia y el módulo no programa rutinas.
