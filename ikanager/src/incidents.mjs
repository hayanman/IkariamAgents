// H1.5.9. Escenarios de solo lectura. Una ruta diaria no es una salida acreditada.
import {resources} from './catalog.mjs';
import {simulateStock} from './temporal.mjs';
import {bounds} from './uncertainty.mjs';
import {utc} from './wine.mjs';
import {key} from './observations.mjs';

export const INCIDENT_MODEL='route.tavern.v1';
const stamp=ms=>new Date(ms).toISOString().replace('.000Z','Z');
const ms=t=>Date.parse(utc(t));
const HOUR=3600000;
const clock=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Madrid',hourCycle:'h23',
  year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
const check=(ok,message)=>{if(!ok)throw new RangeError(message);};
function natural(n) {
  check(Number.isSafeInteger(n)&&n>=0,'Cantidad inválida');
  return n;
}
function rate(n) {
  check(Number.isFinite(n)&&n>=0&&n<=Number.MAX_SAFE_INTEGER,'Tasa inválida');
  return n;
}
export function validateRoute(r) {
  check(key(r.originId)!==key(r.destinationId)&&resources.includes(r.resource)&&natural(r.units)>0&&
    natural(r.hour)<24&&/^\d+$/.test(key(r.slot)),'Ruta inválida');
  if(r.validThrough!=null)utc(r.validThrough);
  return r;
}

// Hora civil del servidor. Si una hora se repite o desaparece, no decidir por el juego.
export function nextDeparture(hour,knownAt) {
  check(natural(hour)<24,'Hora inválida');
  const now=ms(knownAt),local=clock.format(now),date=local.slice(0,10);
  for(const d of [0,1]) {
    const wall=Date.parse(date+'T00:00:00Z')+(24*d+hour)*HOUR;
    const label=stamp(wall).slice(0,16).replace('T',' ');
    if(label<local)continue;
    const times=[wall-2*HOUR,wall-HOUR].filter(t=>clock.format(t)===label);
    if(times.length!==1)return {status:'review',reason:'clock_change'};
    if(times[0]<=now)return {status:'review',reason:'departure_due'};
    return {status:'scheduled',at:stamp(times[0])};
  }
  throw Error('Horario no representable');
}

// La reserva de una hora es una protección configurable, no una regla probada
// del juego. En caso de corte, ni el saldo positivo ni una entrada reabren el grifo.
export function tavernState({units,productionPerHour,consumptionPerHour,selectedPerHour,
    desiredPerHour,protectHours=1,bufferHours=1}) {
  rate(units); rate(protectHours); rate(bufferHours);
  if(consumptionPerHour==null||productionPerHour==null)return {state:'unknown',reason:'missing_rate'};
  const actual=rate(consumptionPerHour),production=rate(productionPerHour);
  const selected=selectedPerHour==null?null:rate(selectedPerHour);
  const desired=desiredPerHour==null?selected:rate(desiredPerHour);
  const demand=Math.max(actual,desired??0,selected??0);
  const netPerHour=production-actual;
  const buffer=Math.ceil(demand*bufferHours);
  const protectedUnits=Math.ceil(buffer+Math.max(0,demand-production)*protectHours);
  let state='serving';
  if(!actual)state=demand?'interrupted':desired===0?'off':'unknown';
  else if(units===0)state='empty';
  else if(selected!=null&&actual!==selected)state='check_setting';
  else if(desired!=null&&actual!==desired)state='check_target';
  else if(units<buffer)state='low';
  return {state,actual,selected,desired,netPerHour,buffer,protectedUnits,
    hoursToEmpty:netPerHour<0?units/-netPerHour:null,
    hoursToBuffer:units<=buffer?0:netPerHour<0?(units-buffer)/-netPerHour:null};
}

// Vigila también las ciudades que no exportan. Un corte pone fin a la
// trayectoria de servicio continuo. Nunca se presupone que vuelva a servirse.
export function watchTavern({observedAt,knownAt,units,productionPerHour,consumptionPerHour,
    selectedPerHour,desiredPerHour,bufferHours=1,leadMinutes=0,rateUntil,maxAgeMinutes=1440}) {
  const start=ms(observedAt),now=ms(knownAt);
  check(now>=start,'Lectura posterior al corte');
  const lead=natural(leadMinutes)*60000;
  const until=Math.min(start+natural(maxAgeMinutes)*60000,start+24*HOUR,
    rateUntil==null?Infinity:ms(rateUntil));
  if(until<=now)return {status:'review',reason:'expired',checkBy:knownAt};
  const tavern=tavernState({units,productionPerHour,consumptionPerHour,
    selectedPerHour,desiredPerHour,bufferHours});
  const review=reason=>({status:'review',reason,tavern,checkBy:knownAt});
  if(!['serving','off'].includes(tavern.state))return review(tavern.state);
  // Modelo continuo hasta la primera señal. El consumo puede actualizarse
  // en saltos. El instante real de interrupción requiere otra lectura.
  const crossing=hours=>hours==null?null:start+Math.ceil(hours*3600)*1000;
  const bufferAt=tavern.state==='off'?null:crossing(tavern.hoursToBuffer);
  const emptyAt=crossing(tavern.hoursToEmpty);
  const risk=bufferAt!=null&&bufferAt<=until;
  const deadline=risk?bufferAt-lead:until;
  return {status:risk?'risk':'monitor',tavern,validUntil:stamp(until),
    bufferAt:risk?stamp(bufferAt):null,emptyAt:emptyAt!=null&&emptyAt<=until?stamp(emptyAt):null,
    checkBy:stamp(Math.max(now,deadline)),checkNow:deadline<=now};
}

// Un único intento virtual. La previsión usa producción bruta ya observada.
// Nunca acredita tránsitos, compromete barcos ni rebaja el saldo guardado.
export function assessRoute({route,knownAt,reading,productionPerHour,consumptionPerHour,
    capacity,maxAgeMinutes=1440,selectedPerHour,desiredPerHour,protectHours=1,bufferHours=1,
    minimum=0,committed=0,leadMinutes=0,rateUntil,conditions={},changes=[],policy={}}) {
  validateRoute(route);
  const scheduled=nextDeparture(route.hour,knownAt);
  const base={model:INCIDENT_MODEL,slot:route.slot,knownAt,units:route.units,
    originId:route.originId,destinationId:route.destinationId,resource:route.resource};
  const review=reason=>({...base,status:'review',reason});
  if(scheduled.status!=='scheduled')return review(scheduled.reason);
  const at=scheduled.at;
  base.at=at;
  base.checkBy=knownAt;
  const deadline=stamp(Math.max(ms(knownAt),ms(at)-natural(leadMinutes)*60000));
  if(!route.validThrough||route.validThrough<at)return review('check_schedule');
  if(!reading)return review('no_reading');
  check(reading.cityId===route.originId&&reading.resource===route.resource,'Serie de otro origen');
  if(rateUntil!=null&&utc(rateUntil)<=at)return review('rate_expires');
  if(ms(at)-ms(reading.observedAt)>Math.min(1440,natural(maxAgeMinutes))*60000)
    return review('refresh_before_departure');
  if(changes.some(e=>e.kind==='conditions'))return review('rate_change');
  const simulation=simulateStock({reading,knownAt,targetAt:at,maxAgeMinutes,productionPerHour,
    consumptionPerHour,capacity,changes});
  if(simulation.status!=='estimated')return review(simulation.status);
  const wine=route.resource==='wine';
  const band=bounds(simulation.estimatedUnits,reading.units,capacity,
    (ms(at)-ms(reading.observedAt))/1000,policy);
  const tavern=wine?tavernState({units:reading.units,productionPerHour,consumptionPerHour,
    selectedPerHour,desiredPerHour,protectHours,bufferHours}):null;
  const held=natural(committed),reserve=Math.max(natural(minimum),tavern?.protectedUnits??0);
  const conservative=Math.max(0,Math.floor(band.lower)-held-reserve);
  const reasons=[];
  const flags=Object.entries(conditions);
  for(const [k,v] of flags)check(['portsClear','availableShips','perShip','destinationSpace'].includes(k)
    &&(k==='portsClear'?typeof v==='boolean':Number.isSafeInteger(v)&&v>=0),'Condición logística inválida');
  if(wine) {
    if(!['serving','off'].includes(tavern.state))reasons.push('tavern_'+tavern.state);
    if(tavern.selected==null)reasons.push('setting_unknown');
    if(consumptionPerHour>0&&simulation.firstEmptyAt)reasons.push('service_may_stop');
    if(consumptionPerHour>0&&band.lower<tavern.buffer)reasons.push('service_at_risk');
    if(rateUntil&&ms(rateUntil)<=ms(at)+protectHours*HOUR)reasons.push('rate_expires_during_cover');
  }
  // El juego puede gastar saldo comprometido por un plan propio. La falta
  // física de material y la falta de saldo libre son diagnósticos distintos.
  const shortBy=Math.max(0,route.units-simulation.estimatedUnits);
  const evenAtUpper=Math.max(0,route.units-Math.floor(band.upper));
  if(evenAtUpper>0)reasons.push('not_enough_stock');
  else if(band.lower<route.units)reasons.push('stock_uncertain');
  else if(band.lower<route.units+held)reasons.push('already_committed');
  else if(conservative<route.units)reasons.push('protected_reserve');
  const {perShip,availableShips,portsClear,destinationSpace}=conditions;
  if(perShip!=null)check(perShip>0,'Capacidad de barco inválida');
  const ships=perShip==null?null:Math.ceil(route.units/perShip);
  if(ships==null||availableShips==null)reasons.push('fleet_unknown');
  else if(ships>availableShips)reasons.push('fleet_short');
  if(portsClear!==true)reasons.push(portsClear===false?'port_blocked':'ports_unknown');
  if(destinationSpace==null)reasons.push('space_unknown');
  else if(destinationSpace<route.units)reasons.push('space_short');
  const net=productionPerHour-consumptionPerHour;
  const uncertainService=wine&&(tavern.state==='interrupted'||(consumptionPerHour>0&&
    (simulation.firstEmptyAt||tavern.state==='low'||band.lower<tavern.buffer)));
  // Una interrupción podría cambiar el flujo. No tratar su déficit continuo como certeza.
  const status=evenAtUpper>0&&!uncertainService?'shortfall':reasons.length?'review':'covered';
  return {...base,status,reasons,checkBy:status==='covered'?deadline:knownAt,
    stock:{estimate:band.estimate,lower:band.lower,upper:band.upper},
    reserve,held,conservative,shortBy,evenAtUpper,ships,tavern,
    firstEmptyAt:simulation.firstEmptyAt,firstFullAt:simulation.firstFullAt,
    dailyNet:net*24,dailyGap:Math.max(0,route.units-net*24)};
}
