// H1.5.5.1 · Una lectura local de los campos, con la edad de cada uno.
// Una consulta SQL no acredita cuántas respuestas de red originaron los datos.
import {resources} from './catalog.mjs';
import {inventory} from './sync.mjs';
import {key} from './observations.mjs';
import {utc} from './wine.mjs';
import {chooseViews} from './views.mjs';

const prefix = {'resource.stock':'stocks.', 'resource.production':'production_per_hour.',
  'resource.capacity':'capacity.'};
function path({field,resource}) {
  if (field === 'wine.consumption') return 'wine_consumption_per_hour';
  return prefix[field]+resource;
}

// Cada rama busca el último instante conocido mediante los índices de H1 y H1.5.4.
// Conserva todos los testimonios de ese instante para detectar contradicciones.
// El registro histórico del vino está separado del resto de recursos.
function branch(wine) {
  const table = wine ? 'wine_readings' : 'resource_fields';
  const scope = alias => [alias+'.world_id=$world',alias+'.account_id=$account',
    alias+'.city_id=w.cityId',alias+'.recorded_at<=$cut',...(wine ? [] : [alias+'.path=w.path'])].join(' AND ');
  return `SELECT w.idx, x.observed_at, x.recorded_at, x.${wine?'units':'value'} AS amount
    FROM wanted w JOIN ${table} x ON ${scope('x')}
    WHERE w.path ${wine?'=':'<>'} 'stocks.wine'
      AND x.observed_at=(SELECT y.observed_at FROM ${table} y WHERE ${scope('y')}
        ORDER BY y.observed_at DESC LIMIT 1)`;
}

export function empireReader(db) {
  const statement = db.prepare(`WITH wanted AS (
    SELECT key AS idx, json_extract(value,'$[0]') AS cityId, json_extract(value,'$[1]') AS path
    FROM json_each($targets)
  ), samples AS (${branch(true)} UNION ALL ${branch(false)})
  SELECT idx, observed_at AS observedAt, MIN(recorded_at) AS firstRecordedAt,
    (SELECT MAX(json_extract(payload,'$.observedAt')) FROM shipment_evidence
      WHERE world_id=$world AND account_id=$account AND recorded_at<=$cut
      AND source='player' AND json_extract(payload,'$.kind')='session') AS manualAt,
    MIN(amount) AS low, MAX(amount) AS high
  FROM samples GROUP BY idx, observed_at ORDER BY idx`);

  function read({account,cityIds,knownAt,validFrom,productionByCity={},includeCapacity=false}) {
    if (utc(validFrom) > utc(knownAt)) throw new RangeError('Umbral futuro');
    if (!Array.isArray(cityIds) || !cityIds.length || new Set(cityIds.map(key)).size !== cityIds.length ||
        typeof includeCapacity !== 'boolean') throw new TypeError('Perfil de inventario inválido');
    const goals = inventory(cityIds,productionByCity);
    if (includeCapacity) for (const cityId of cityIds) for (const resource of resources)
      goals.push({cityId,resource,field:'resource.capacity'});
    const args = {$targets:JSON.stringify(goals.map(g => [g.cityId,path(g)])),
      $world:key(account.worldId),$account:key(account.accountId),$cut:knownAt};
    const latest = new Map(statement.all(args).map(row => [row.idx,row]));
    const counts = {observed:0,stale:0,missing:0,conflict:0};
    const fields = goals.map((g,i) => {
      const row = latest.get(i);
      const needsCheck = g.field==='resource.stock' && row?.manualAt && row.observedAt<=row.manualAt;
      const status = !row ? 'missing' : row.low !== row.high ? 'conflict' :
        row.observedAt < validFrom ? 'stale' : needsCheck ? 'review' : 'observed';
      counts[status]=(counts[status]??0)+1;
      // Los valores antiguos o ambiguos nunca computan como saldo utilizable.
      return {...g,status,observedAt:row?.observedAt ?? null,firstRecordedAt:row?.firstRecordedAt ?? null,
        value:status === 'observed' ? row.low : null};
    });
    const dates = fields.filter(f => f.status === 'observed').map(f => f.observedAt).sort();
    return {worldId:args.$world,accountId:args.$account,cityIds:[...cityIds],knownAt,validFrom,
      counts,complete:counts.observed === goals.length,oldest:dates[0] ?? null,newest:dates.at(-1) ?? null,fields};
  }
  return {read};
}

// Los huecos se someten al mismo planificador que las revisiones habituales.
// Se devuelven sugerencias, sin iniciar ninguna visita.
export function planGaps(snapshot,{open=null,premium=false,budget=Infinity,attempted=[]}={}) {
  const goals = snapshot.fields.filter(f => f.status !== 'observed')
    .map(({field,cityId,resource,status}) => ({field,cityId,resource,reason:status,urgent:status === 'conflict'}));
  return chooseViews({cityIds:snapshot.cityIds,goals,open,premium,budget,attempted});
}
