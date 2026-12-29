// Calendarios de la flota común y de los muelles. Intervalos [inicio, fin).
import {add,byId,check,units} from './trade-balance.mjs';
import {key} from './observations.mjs';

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

export function sailingCalendar({cities,fleet,lanes,ports,holds=[],horizon}) {
  only(fleet,['availableShips','perShip']);
  const size=positive(fleet.perShip),total=units(fleet.availableShips);
  units(total*size);
  only(ports,[...cities]);
  const berths=new Map(),bookings=[],pairs=new Set();
  for(const [id,p] of Object.entries(ports)) {
    only(p,['loadPerMinute','unloadPerMinute','busyUntilSeconds']);
    if(p.loadPerMinute!==undefined)positive(p.loadPerMinute);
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
    const origin=berths.get(from),destination=berths.get(to);
    check(origin?.loadPerMinute&&destination?.unloadPerMinute!==undefined,'Faltan datos del puerto');
    positive(outboundSeconds);
    return {from,to,open,outboundSeconds,ownership,returnSeconds:returnTime(l),origin,destination,
      limit:l.limit===undefined?Number.MAX_SAFE_INTEGER:units(l.limit)};
  }).sort((a,b)=>byId(a.from,b.from)||byId(a.to,b.to));

  // Otros servicios se descuentan incluso si empiezan después de zarpar.
  for(const h of holds) {
    only(h,['start','end','ships','from','to','slot']);
    check(units(h.start)<units(h.end)&&h.start<=horizon,'Reserva fuera del calendario');
    bookings.push({start:h.start,end:h.end,ships:positive(h.ships)});
    for(const id of [h.from,h.to])if(id!==undefined) {
      check(cities.has(id),'Reserva de puerto ajeno');
      berths.get(id)?.calendar.push({start:h.start,end:h.end});
    }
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
  // Hasta la liberación puede disminuir la disponibilidad cuando empieza
  // una reserva. Los demás viajes ya comprometidos solo pueden terminar.
  function free(start,end) {
    let peak=busy(start);
    for(const h of holds)if(start<h.start&&h.start<end)peak=Math.max(peak,busy(h.start));
    return Math.max(0,total-peak);
  }
  function time(l,start,amount) {
    const depart=add(start,duration(amount,l.origin.loadPerMinute));
    if(l.origin.calendar.some(s=>overlap(s,{start,end:depart})))return {reason:'origin_busy'};
    const arrive=add(depart,l.outboundSeconds);
    const unload=l.destination.unloadPerMinute?duration(amount,l.destination.unloadPerMinute):0;
    let dock=arrive;
    for(const s of l.destination.calendar) {
      if(s.end<=dock)continue;
      if(s.start>=add(dock,unload)&&s.start>dock)break;
      dock=s.end;
    }
    const delivered=add(dock,unload);
    const released=add(delivered,l.returnSeconds);
    const ships=Math.ceil(amount/size);
    if(ships>free(start,released))return {reason:'fleet_reserved'};
    return {start,depart,arrive,dock,delivered,released,ships};
  }
  function book(l,t) {
    insert(l.origin,{start:t.start,end:t.depart});
    insert(l.destination,{start:t.dock,end:t.delivered});
    bookings.push({start:t.start,end:t.released,ships:t.ships});
  }
  function next(now) {
    let next=horizon;
    for(const b of bookings)if(b.end>now)next=Math.min(next,b.end);
    for(const p of berths.values())for(const s of p.calendar)
      if(s.end>now){next=Math.min(next,s.end);break;}
    return next;
  }
  return {routes,time,book,next,advance,size,total,freeNow:t=>free(t,t+1)};
}
