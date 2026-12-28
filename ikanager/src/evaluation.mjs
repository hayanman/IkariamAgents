// H1.5.6. Ensayo de lectura. Solo el evaluador recibe el conjunto de control.
import {resources} from './catalog.mjs';
import {labels,amount} from './readings.mjs';
import {simulateStock} from './temporal.mjs';
import {bounds,errorOf} from './uncertainty.mjs';
import {utc} from './wine.mjs';
import {clockUTC,visibleMaterialPage} from './visible-material.mjs';

const order=['wine','wood','marble','crystal','sulfur'];
const key=({cityId,resource})=>JSON.stringify([cityId,resource]);
const valid=(ok,msg)=>{if(!ok)throw new Error(msg);};
const sum=items=>items.reduce((a,b)=>a+b,0);
const quantity=x=>Number.isSafeInteger(x)&&x>=0;
const material=label=>resources.find(r=>labels[r]===label);

// Congelar la base antes de conocer las observaciones que se usarán como patrón.
export function freezeEconomy(profile,snapshot) {
  valid(snapshot.complete && snapshot.worldId===profile.account.worldId &&
    snapshot.accountId===profile.account.accountId,'Falta una base comparable');
  const pick=(cityId,field,resource)=>snapshot.fields.find(f=>f.cityId===cityId &&
    f.field===field && (resource===undefined||f.resource===resource));
  return snapshot.fields.filter(f=>f.field==='resource.stock').map(f=>{
    const {cityId,resource}=f;
    const producers=profile.productionByCity[cityId];
    valid(Array.isArray(producers),'Producción sin clasificar');
    const rate=field=>{
      valid(field?.status==='observed' && field.observedAt<=f.observedAt,'Tasa ausente o posterior');
      return field.value;
    };
    return {cityId,resource,units:f.value,at:f.observedAt,recordedAt:f.firstRecordedAt,
      production:producers.includes(resource)?rate(pick(cityId,'resource.production',resource)):0,
      consumption:resource==='wine'?rate(pick(cityId,'wine.consumption')):0};
  });
}

// El orden se calcula sin saldos posteriores. El exceso es una prioridad de
// consulta, no una prueba de que una partida previa sea el mismo viaje.
export function selectMaterials(priorTransit,visibleCargo,budget=2) {
  valid(Number.isInteger(budget)&&budget>=0&&budget<=order.length,'Presupuesto inválido');
  const current=r=>visibleCargo?.[r]??0;
  valid(order.every(r=>quantity(priorTransit[r])&&quantity(current(r))),'Tránsito inválido');
  const excess=r=>Math.max(0,current(r)-priorTransit[r]);
  return order.slice().sort((a,b)=>excess(b)-excess(a)||current(b)-current(a)).slice(0,budget);
}

// Entrada ya acreditada por el recolector. Comprobar de nuevo la tabla y los
// controles. Cada lectura conserva el instante de su filtro.
export function observations(profile,samples) {
  const values=[],seen=new Set();
  let previous, last;
  for (const {proof,report} of samples) {
    const resource=material(report.label),at=clockUTC(report.clock);
    valid(resource && !seen.has(resource) && (!last||at>=last) &&
      proof===(previous?'filter':'opened'),'Vista repetida, retenida o fuera de orden');
    visibleMaterialPage(report,{...profile.account,cityIds:profile.cityIds,captureId:'evaluation',
      requested:resource,previous,switched:proof==='filter',settled:true,recordedAt:at,observedAt:at});
    for (const [cityId,stock] of report.rows) values.push({cityId,resource,at,units:amount(stock)});
    previous=report;
    last=at;
    seen.add(resource);
  }
  return values;
}

// Proyección experimental. La capacidad no observada se deja sin límite
// efectivo. No utilizar esta convención para autorizar gastos o transportes.
export function project(profile,{knownAt,openings},clocks) {
  const seen=new Set();
  valid(openings.length===profile.cityIds.length*resources.length,'Cobertura inicial incompleta');
  return openings.map(o=>{
    const {resource,cityId,units,at,recordedAt,production,consumption}=o;
    valid(profile.cityIds.includes(cityId)&&resources.includes(resource)&&!seen.has(key(o)),
      'Serie inicial inválida');
    seen.add(key(o));
    const targetAt=utc(clocks[resource]);
    const reading={...profile.account,resource,cityId,readingId:'benchmark',units,observedAt:at,recordedAt};
    const capacity=Number.MAX_SAFE_INTEGER;
    const r=simulateStock({reading,knownAt,targetAt,productionPerHour:production,
      consumptionPerHour:consumption,maxAgeMinutes:1440,capacity});
    valid(r.status==='estimated','No hay proyección para el corte');
    const band=bounds(r.estimatedUnits,units,capacity,(Date.parse(targetAt)-Date.parse(at))/1000);
    return {cityId,resource,at:targetAt,units:r.estimatedUnits,method:'projection',band};
  });
}

// Sobrescribir únicamente con observaciones cuyo acceso se autorizó antes
// de abrir los filtros. Los demás valores son hipótesis, nunca saldo utilizable.
export function withReads(predictions,observed,selected) {
  const consume=new Map();
  valid(new Set(selected).size===selected.length && selected.every(r=>resources.includes(r)),
    'Selección inválida');
  for(const obs of observed) {
    valid(selected.includes(obs.resource)&&quantity(obs.units)&&!consume.has(key(obs)),
      'Fuga de datos, duplicado o lectura inválida');
    consume.set(key(obs),obs);
  }
  const combined=predictions.map(p=>{
    if(!selected.includes(p.resource)) return p;
    const o=consume.get(key(p));
    valid(o?.at===p.at,'Falta la lectura del mismo instante');
    consume.delete(key(p));
    return {...p,method:'observation',units:o.units,band:{...p.band,estimate:o.units,lower:o.units,upper:o.units}};
  });
  valid(!consume.size,'Observación ajena');
  return combined;
}

export function score(predictions,truth) {
  const refs=new Map(truth.map(f=>[key(f),f]));
  valid(refs.size===truth.length && predictions.length>0 && predictions.length===refs.size,
    'No hay pares comparables');
  const rows=predictions.map(p=>{
    const ref=refs.get(key(p));
    valid(ref?.at===p.at && quantity(ref.units) && p.band.estimate===p.units,
      'Identidad o tiempo no comparable');
    refs.delete(key(p));
    const {error,absolute,below,above}=errorOf(p.band,ref.units);
    return {...p,actual:ref.units,error,absolute,inside:!below&&!above,over:below};
  });
  const metric=set=>{
    if(!set.length) return null;
    const truthTotal=sum(set.map(x=>x.actual)), absolute=sum(set.map(x=>x.absolute));
    return {count:set.length,absolute,mae:absolute/set.length,wape:truthTotal?absolute/truthTotal:null,
      inside:set.filter(x=>x.inside).length,over:set.filter(x=>x.over).length,
      maximum:Math.max(...set.map(x=>x.absolute))};
  };
  return {all:metric(rows),unread:metric(rows.filter(x=>x.method==='projection')),rows};
}

// El conjunto de comparación se introduce al final. No se toca el registro
// de producción ni se aprende de esta intervención como si fuera ruido normal.
export function evaluate(profile,base,fleet,limited,reference) {
  const selected=selectMaterials(base.transit,fleet.totals);
  const partial=observations(profile,limited);
  const truth=observations(profile,reference);
  const clocks=Object.fromEntries(truth.map(o=>[o.resource,o.at]));
  valid(utc(base.knownAt)<fleet.at && Object.values(clocks).every(t=>t>=fleet.at),
    'Datos fuera del orden de la prueba');
  const b=project(profile,base,clocks);
  const c=withReads(b,partial,selected);
  const a=withReads(b,truth,resources);
  valid(selected.every(r=>partial.filter(x=>x.resource===r).every(x=>truth.some(t=>
    key(t)===key(x) && t.at===x.at && t.units===x.units))),'Los filtros compartidos no coinciden');
  const make=(values,views,visible)=>({
    views,measured:values.filter(p=>p.method==='observation').length,
    visibleTrips:visible?fleet.movements.length:0,...score(values,truth)
  });
  return {selected,A:make(a,1+resources.length,true),B:make(b,0,false),C:make(c,1+selected.length,true)};
}

// Recibo comparable por estrategia. Las métricas se calculan aparte, después
// de revelar los controles. Cero transportes detectados no prueba flota vacía.
export function evaluationReceipt(measured,objective,fleet=null) {
  valid(quantity(measured)&&quantity(objective)&&measured<=objective,'Cobertura inválida');
  const count=fleet?.movements.length??0;
  return {leidos:measured,estimados:objective-measured,detectados:count,
    cargaVisible:fleet?sum(Object.values(fleet.totals)):null,revisarEnvios:true};
}

// Residuos por línea de carga. El ajuste sirve para contrastar la hipótesis
// de una salida posterior a la base, sin registrar débitos ni identificar al autor.
export function contrastOrigins(pureRows,fleet) {
  const lines=new Map();
  for (const m of fleet.movements) for (const [resource,units] of Object.entries(m.cargo)) {
    const id=key({cityId:m.originId,resource});
    lines.set(id,(lines.get(id)??0)+units);
  }
  const matching=[];
  for (const row of pureRows) {
    valid(row.method==='projection','Se requiere la proyección previa');
    const id=key(row);
    if(!lines.has(id)) continue;
    const cargo=lines.get(id);
    matching.push({cityId:row.cityId,resource:row.resource,cargo,
      residual:row.error-cargo,inside:row.actual+cargo>=row.band.lower && row.actual+cargo<=row.band.upper});
    lines.delete(id);
  }
  valid(!lines.size,'Falta contraste del origen');
  return matching;
}

// Segunda prueba con lecturas posteriores e independientes en una ciudad.
// Los parámetros se fijan antes de las llegadas. La hipótesis es que todas
// las cargas previstas llegan y caben, con tasas constantes y sin más cambios.
// El importe previsto nunca crea una recepción en el registro de envíos.
export function scoreDestination(cityId,forecast,controls) {
  const rows=[];
  const seen=new Set();
  for(const row of controls.filter(o=>o.cityId===cityId)) {
    const r=row.resource, f=forecast[r];
    valid(resources.includes(r) && !seen.has(r) && f && quantity(row.units) &&
      quantity(f.start) && quantity(f.incoming) && Number.isFinite(f.flow),'Control de llegada inválido');
    const elapsed=Date.parse(utc(row.at))-Date.parse(utc(f.from));
    valid(elapsed>0,'El control debe ser posterior');
    const balance=f.start+f.flow*elapsed/3600000;
    valid(Number.isFinite(balance) && balance>=0 && balance+f.incoming<=Number.MAX_SAFE_INTEGER,
      'El saldo requiere simular los tramos');
    const predicted=balance+f.incoming;
    rows.push({resource:r,at:row.at,predicted,actual:row.units,error:predicted-row.units});
    seen.add(r);
  }
  valid(rows.length>0 && rows.length===Object.keys(forecast).length,'Faltan controles de llegada');
  const absolute=sum(rows.map(r=>Math.abs(r.error))),total=sum(rows.map(r=>r.actual));
  return {rows,absolute,mae:absolute/rows.length,wape:total?absolute/total:null};
}
