// Calendarios de la flota común y de los muelles. Intervalos [inicio, fin).
import {add,byId,check,units} from './trade-balance.mjs';
import {key} from './observations.mjs';
import {fleetTimeline} from './merchant-fleet.mjs';

export const only=(o,keys)=>check(o&&Object.getPrototypeOf(o)===Object.prototype&&
  Object.keys(o).every(k=>keys.includes(k)),'Campo desconocido en el calendario');
export const positive=n=>{check(units(n)>0,'Se requiere una duración o cantidad positiva');return n;};
export const sum=values=>values.reduce(add,0);
export const duration=(n,rate)=>units(Number((BigInt(n)*60n+BigInt(rate)-1n)/BigInt(rate)));
const overlap=(a,b)=>a.start<b.end&&b.start<a.end;

// Por defecto se planifica entre ciudades de la cuenta. Las simulaciones
// con otro jugador deben identificarlo y acreditar el trayecto de vuelta.
function returnTime({ownership='own',returnSeconds}) {
  if(ownership==='external')return positive(returnSeconds);
  check(ownership==='own'&&(returnSeconds===undefined||returnSeconds===0),
    'Entre ciudades propias no hay viaje de vuelta');
  return 0;
}

export function sailingCalendar({cities,fleet,knownAt,lanes,ports,holds=[],horizon}) {
  const timeline=fleetTimeline(fleet,knownAt);
  only(ports,[...cities]);
  const berths=new Map(),bookings=[],pairs=new Set();
  for(const [id,p] of Object.entries(ports)) {
    only(p,['loadPerMinute','unloadPerMinute','busyUntilSeconds']);
    if(p.loadPerMinute!==undefined)positive(p.loadPerMinute);
    // Los escenarios de H1.5.9.4 podían especificar una tasa de descarga.
    // Se valida el campo antiguo pero nunca se añade tiempo al llegar.
    if(p.unloadPerMinute!==undefined)units(p.unloadPerMinute);
    const busy=p.busyUntilSeconds===undefined?0:units(p.busyUntilSeconds);
    berths.set(id,{...p,calendar:busy?[{start:0,end:busy}]:[]});
  }
  check(Array.isArray(lanes)&&Array.isArray(holds),'Lista de viajes o reservas incorrecta');
  const routes=lanes.map(l=>{
    only(l,['from','to','open','outboundSeconds','ownership','returnSeconds','limit']);
    const {from,to,open,outboundSeconds,ownership='own'}=l;
    const pair=JSON.stringify([key(from),key(to)]);
    check(from!==to&&cities.has(from)&&cities.has(to)&&!pairs.has(pair),'Trayecto inválido o repetido');
    pairs.add(pair);
    check(typeof open==='boolean','Estado de puerto desconocido');
    const origin=berths.get(from);
    check(origin?.loadPerMinute,'Falta velocidad de carga del puerto de origen');
    positive(outboundSeconds);
    return {from,to,open,outboundSeconds,ownership,returnSeconds:returnTime(l),origin,
      limit:l.limit===undefined?Number.MAX_SAFE_INTEGER:units(l.limit)};
  }).sort((a,b)=>byId(a.from,b.from)||byId(a.to,b.to));

  // Otros servicios se descuentan incluso si empiezan después de zarpar.
  for(const h of holds) {
    only(h,['start','end','ships','from','to','slot','loadEnd']);
    check(units(h.start)<units(h.end)&&h.start<=horizon,'Reserva fuera del calendario');
    bookings.push({start:h.start,end:h.end,ships:positive(h.ships)});
    for(const id of [h.from,h.to])if(id!==undefined)check(cities.has(id),'Reserva de puerto ajeno');
    const end=h.loadEnd===undefined?h.end:units(h.loadEnd);
    check(h.start<end&&end<=h.end,'Fin de carga fuera de la reserva');
    berths.get(h.from)?.calendar.push({start:h.start,end});
  }
  const insert=(p,slot)=>{
    if(slot.end===slot.start)return;
    const i=p.calendar.findIndex(s=>s.start>slot.start);
    p.calendar.splice(i<0?p.calendar.length:i,0,slot);
  };
  for(const p of berths.values())p.calendar.sort((a,b)=>a.start-b.start);
  function advance(t) {
    for(let i=bookings.length-1;i>=0;i--)if(bookings[i].end<=t)bookings.splice(i,1);
    for(const p of berths.values())while(p.calendar[0]?.end<=t)p.calendar.shift();
  }
  const busy=t=>sum(bookings.filter(b=>b.start<=t&&t<b.end).map(b=>b.ships));
  // Solo el comienzo de otra reserva o un cambio en el contingente
  // pueden reducir el margen. La liberación en el extremo final ya cuenta.
  const margin=t=>timeline.at(t).availableShips-busy(t);
  // Las rutas preexistentes mantienen su demanda aunque el contingente ya
  // no alcance. Exponer el déficit, sin conceder una salida parcial ficticia.
  const conflicts=[];
  if(timeline.dynamic) {
    const starts=new Set([...holds.map(h=>h.start),...timeline.steps.map(s=>s.atSeconds)]);
    for(const t of [...starts].sort((a,b)=>a-b))if(t<=horizon&&margin(t)<0)
      conflicts.push({atSeconds:t,missingShips:-margin(t)});
  }
  function free(start,end) {
    let spare=margin(start);
    for(const h of holds)if(start<h.start&&h.start<end)spare=Math.min(spare,margin(h.start));
    for(const {atSeconds:t} of timeline.steps)if(start<t&&t<end)spare=Math.min(spare,margin(t));
    return Math.max(0,spare);
  }
  function time(l,start,amount) {
    const depart=add(start,duration(amount,l.origin.loadPerMinute));
    if(l.origin.calendar.some(s=>overlap(s,{start,end:depart})))return {reason:'origin_busy'};
    const arrive=add(depart,l.outboundSeconds);
    const released=add(arrive,l.returnSeconds);
    const ships=Math.ceil(amount/timeline.at(start).perShip);
    if(ships>free(start,released))return {reason:'fleet_reserved'};
    return {start,depart,arrive,dock:arrive,delivered:arrive,released,ships};
  }
  function book(l,t) {
    insert(l.origin,{start:t.start,end:t.depart});
    bookings.push({start:t.start,end:t.released,ships:t.ships});
  }
  function next(now) {
    let next=horizon;
    for(const s of timeline.steps)if(s.atSeconds>now){next=Math.min(next,s.atSeconds);break;}
    for(const b of bookings)if(b.end>now)next=Math.min(next,b.end);
    for(const p of berths.values())for(const s of p.calendar)
      if(s.end>now){next=Math.min(next,s.end);break;}
    return next;
  }
  return {routes,time,book,next,advance,timeline,conflicts,busy,freeNow:t=>free(t,t+1)};
}
