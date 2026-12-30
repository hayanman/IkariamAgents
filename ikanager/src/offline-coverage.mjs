// H3.3 · Una decisión de cobertura sobre un único corte, sin escribir en el diario.
import {isDeepStrictEqual as same} from 'node:util';
import {fields} from './operation-intent.mjs';
import {key} from './observations.mjs';
import {check,units,add} from './trade-balance.mjs';
import {constantBalance} from './temporal.mjs';
import {atSecond} from './multi-trip.mjs';
import {utc} from './wine.mjs';
import {seriesRow as city} from './offline-inventory.mjs';

const age=(at,row)=>(Date.parse(at)-Date.parse(row.observedAt))/1000;
function cut(state,knownAt) {
  check(state.book&&utc(knownAt)>=state.entries.at(-1).recordedAt,'Falta un corte válido');
  return state.book.review(knownAt);
}

// Una previsión opcional se muestra con su procedencia y su propio reloj.
// Nunca pasa a la captura, las reservas ni al cálculo de la vigencia.
export function stockOutlook(state,input) {
  fields(input,['knownAt','cityId','forecast']);
  const {knownAt,cityId,forecast}=input;
  const view=cut(state,knownAt);
  const observed=city(state,key(cityId))?.stock;
  const fresh=view.balances.find(b=>b.cityId===cityId&&b.resource==='wine')?.fresh??false;
  if(forecast!==undefined) {
    fields(forecast,['worldId','accountId','scenarioId','cityId','resource','computedAt','at','units']);
    const {resource,computedAt,at,units:value,...identity}=forecast;
    check(same(identity,{...state.scope,cityId})&&resource==='wine','Previsión de otra serie');
    check(utc(computedAt)<=knownAt&&utc(at)===knownAt,'Previsión de otro instante');
    check(Number.isFinite(value)&&value>=0,'Saldo estimado inválido');
  }
  return {...state.scope,knownAt,cityId,observed:observed??null,forecast:forecast??null,
    fresh,refreshRequired:!fresh,version:view.version,rulesVersion:view.rulesVersion};
}

function balance(row,knownAt) {
  return constantBalance({units:row.stock.units,ageSeconds:age(knownAt,row.stock),
    capacity:row.capacity.units,productionPerHour:row.production.units,
    consumptionPerHour:row.consumption.units});
}

export function coverage(state,input) {
  fields(input,['kind','originId','destinationId','knownAt','travelSeconds','horizonSeconds','reference']);
  const {originId,destinationId,knownAt,travelSeconds,horizonSeconds,reference}=input;
  check(input.kind==='coverage'&&key(originId)!==key(destinationId),'Trayecto incorrecto');
  check(units(travelSeconds)>0&&units(horizonSeconds)>0&&['now','arrival'].includes(reference),
    'Se requiere un plazo con referencia explícita y un viaje positivo');
  const view=cut(state,knownAt);
  const duration=reference==='now'?horizonSeconds:add(horizonSeconds,travelSeconds);
  const base={...state.scope,...input,version:view.version,rulesVersion:view.rulesVersion,
    sequence:state.seq,arriveAt:utc(atSecond(knownAt,travelSeconds)),until:utc(atSecond(knownAt,duration))};
  const blocked=(reason,details={})=>({...base,...details,status:'blocked',reason,recommendedUnits:null});
  const from=city(state,originId),to=city(state,destinationId);
  if(!from||!to)return blocked('missing_city');
  // Este cálculo de un viaje no supone que una carga pendiente vaya a llegar.
  if(view.attempts||view.commitments.length)return blocked('check_existing_transfers');
  const stale=[],expires=[];
  for(const row of [from,to])for(const field of ['stock','capacity','production','consumption']) {
    const data=row[field];
    const expiry=atSecond(data.observedAt,state.rules.maxAgeSeconds);
    expires.push(expiry);
    if(knownAt>=expiry)stale.push({cityId:row.cityId,field,observedAt:data.observedAt});
  }
  if(stale.length)return blocked('refresh_fields',{stale});
  if(!view.fleet.fresh)return blocked('refresh_fleet');
  expires.push(atSecond(view.fleet.observedAt,state.rules.maxAgeSeconds));
  if(view.fleet.bonusUntil)expires.push(view.fleet.bonusUntil);
  if(view.fleet.refreshBy)expires.push(view.fleet.refreshBy);

  const source=view.balances.find(b=>b.cityId===originId&&b.resource==='wine');
  const target=view.balances.find(b=>b.cityId===destinationId&&b.resource==='wine');
  const origin=balance(from,knownAt),destination=balance(to,knownAt);
  const floor=source.floor??0;
  // No comprometer producción futura ni hueco todavía sin observar. Para
  // conservar el mínimo de origen se comprueban ambos extremos del tramo.
  const available=Math.max(0,Math.min(source.available,
    origin.wholeAfter(0)-floor,origin.wholeAfter(duration)-floor));
  const room=Math.min(target.space,destination.roomAfter(travelSeconds));
  const capacity=view.fleet.capacity;
  const maxUnits=Math.min(available,room,capacity);
  const {minimumUnits,unassistedSeconds,gapSeconds,estimatedNow,beforeArrival,afterArrival,coverageSeconds}
    =destination.coverage(travelSeconds,duration);
  const summary={observed:to.stock,estimatedNow,unassistedSeconds,beforeArrival,minimumUnits,gapSeconds,
    maxUnits,limits:{floor,available,room,capacity},firstExpiry:expires.sort()[0]};
  if(minimumUnits===null)return blocked('late_arrival',{...summary,continuous:false});
  if(minimumUnits>maxUnits) {
    const reason=minimumUnits>available?'stock_short':minimumUnits>room?'space_short':'fleet_short';
    return blocked(reason,{...summary,continuous:false,shortBy:minimumUnits-maxUnits});
  }
  return {...base,...summary,status:minimumUnits?'advisory':'covered',continuous:true,
    recommendedUnits:minimumUnits,ships:Math.ceil(minimumUnits/view.fleet.perShip),
    afterArrival,coverageSeconds};
}
