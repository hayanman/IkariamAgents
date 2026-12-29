// Una ola hipotética. Los barcos no vuelven a estar libres en este cálculo.
import {TRADE_MODEL,add,byId,check,compareNeeds,comparePriority,series,units} from './trade-balance.mjs';
import {key} from './observations.mjs';
import {fleetTimeline} from './merchant-fleet.mjs';

const route=(a,b)=>JSON.stringify([a,b]);
const sum=items=>items.reduce((s,n)=>add(s,n),0);
const required=(n,size)=>Math.ceil(n/size);

export function matchTrade(balance,{lanes=[],fleet,knownAt,pendingDestinations=new Set(),blocked=false}={}) {
  check(balance.model===TRADE_MODEL,'Versión de balance incompatible');
  const cities=new Set(balance.islands.flatMap(i=>i.cityIds));
  const stocks=new Map(balance.balances.map(b=>[series(b.cityId,b.resource),b]));
  const left=new Map(balance.exports.map(x=>[series(x.cityId,x.resource),x.available]));
  const pairs=new Map(),claimed=new Map(),pending=[];
  const timeline=fleet?fleetTimeline(fleet,knownAt):null;
  const size=timeline?.current.perShip;
  let free=timeline?.current.availableShips??null;
  for(const l of lanes) {
    const {from,to,minutes}=l,k=route(from,to);
    check(cities.has(key(from))&&cities.has(key(to))&&from!==to&&!pairs.has(k),'Trayecto inválido o repetido');
    check(units(minutes)>0&&typeof l.open==='boolean','Falta duración o acceso al puerto');
    pairs.set(k,{from,to,minutes,open:l.open,limit:l.limit==null?Number.MAX_SAFE_INTEGER:units(l.limit),
      units:0,ships:0,cargo:{},lines:[]});
  }
  const sailing=[...pairs.values()].sort((a,b)=>a.minutes-b.minutes||byId(a.from,b.from)||byId(a.to,b.to));
  for(const request of [...balance.imports].sort(compareNeeds)) {
    const {id,cityId,kind,resource,dueMinutes,requested,priority,basePriority}=request;
    const destKey=series(cityId,resource),dest=stocks.get(destKey);
    let remaining=requested;
    const reasons=new Set();
    if(blocked)reasons.add('review_schedule_or_shipments');
    if(pendingDestinations.has(destKey))reasons.add('existing_route');
    if(request.requiresReview)reasons.add('request_review');
    if(!fleet)reasons.add('fleet_unknown');
    if(dest.capacity==null)reasons.add('space_unknown');
    const choices=sailing.filter(l=>l.to===cityId);
    if(!choices.length)reasons.add('no_lane');
    if(!reasons.size)for(const l of choices) {
      if(!remaining)break;
      const origin=series(l.from,resource),available=left.get(origin)??0;
      if(!available){reasons.add('no_surplus');continue;}
      if(!l.open){reasons.add('port_closed');continue;}
      if(l.minutes>dueMinutes){reasons.add('too_late');continue;}
      if(l.minutes>dest.validMinutes){reasons.add('refresh_before_arrival');continue;}
      // Límite conservador. Ni un gasto posterior ni una salida pendiente
      // se usan como hueco libre. Las otras propuestas ya ocupan su plaza.
      const inbound=claimed.get(destKey)??{units:0,minutes:0};
      const minutes=Math.max(l.minutes,inbound.minutes);
      const unoccupied=dest.capacity-dest.upper-Math.ceil(dest.production*minutes/60)-inbound.units;
      if(unoccupied<=0){reasons.add('no_space');continue;}
      const shipRoom=units((free+l.ships)*size)-l.units;
      if(!shipRoom){reasons.add('fleet_exhausted');continue;}
      const laneRoom=l.limit-l.units;
      if(!laneRoom){reasons.add('lane_limit');continue;}
      const n=Math.min(remaining,available,unoccupied,shipRoom,laneRoom);
      const ships=required(add(l.units,n),size);
      free-=ships-l.ships;
      l.ships=ships;
      l.units+=n;
      l.cargo[resource]=add(l.cargo[resource]??0,n);
      l.lines.push({id,kind,resource,units:n,dueMinutes,priority,basePriority});
      left.set(origin,available-n);
      claimed.set(destKey,{units:add(inbound.units,n),minutes});
      remaining-=n;
      if(remaining) {
        if(n===available)reasons.add('no_surplus');
        if(n===unoccupied)reasons.add('no_space');
        if(n===laneRoom)reasons.add('lane_limit');
        if(n===shipRoom)reasons.add('fleet_exhausted');
      }
    }
    pending.push({id,kind,cityId,resource,priority,basePriority,dueMinutes,requested,proposed:requested-remaining,remaining,
      reasons:remaining?[...reasons]:[]});
  }
  const voyages=sailing.filter(l=>l.units).sort((a,b)=>comparePriority(a.lines[0],b.lines[0]))
    .map(({from,to,minutes,cargo,ships,lines})=>
    ({from,to,minutes,cargo,ships,lines}));
  const ids=new Set([...balance.allocations.map(r=>r.id),...balance.reviews.flatMap(r=>r.jobs)]);
  const projects=[...ids].sort(byId).map(id=>{
    const needed=pending.filter(r=>r.id===id);
    const review=balance.reviews.some(r=>r.jobs.includes(id));
    const status=review?'review':needed.some(r=>r.remaining)?'partial':needed.length?'proposed':'local';
    return {id,status};
  });
  return {status:'advisory',mode:balance.mode,voyages,ships:sum(voyages.map(v=>v.ships)),freeShips:free,
    ...(timeline?.dynamic?{fleet:{observedAt:fleet.observedAt,current:timeline.current,steps:[]}}:{}),
    requests:pending,projects,remaining:sum(pending.map(r=>r.remaining))};
}

// Escenario económico independiente: rediseño completo de la reposición de
// vino. No suma las rutas vigentes. No crea una segunda flota ni un pedido.
export function dailyWinePlan(balance) {
  const producers=balance.coverage.filter(c=>c.producer&&!c.review)
    .map(c=>({cityId:c.cityId,remaining:c.dailyOutput}));
  const clients=balance.coverage.filter(c=>c.dailyImport>0)
    .sort((a,b)=>comparePriority(a,b)||a.serviceMinutes-b.serviceMinutes||byId(a.cityId,b.cityId));
  const lines=clients.map(c=>{
    let remaining=c.dailyImport;
    const sources=[];
    // A igual prioridad, menor autonomía. Consumir una sola vez el flujo
    // de cada productor, dando preferencia al mayor excedente restante.
    for(const donor of producers.sort((a,b)=>b.remaining-a.remaining||byId(a.cityId,b.cityId))) {
      if(!remaining||!donor.remaining||c.review)break;
      const amount=Math.min(remaining,donor.remaining);
      sources.push({cityId:donor.cityId,units:amount});
      donor.remaining-=amount;
      remaining-=amount;
    }
    return {cityId:c.cityId,islandId:c.islandId,priority:c.priority,basePriority:c.basePriority,
      requestedNow:c.requested,perDay:c.dailyImport,
      sources,remaining};
  });
  return {basis:'constant_rates_replacing_schedule',lines,uncovered:sum(lines.map(l=>l.remaining)),
    surplus:sum(producers.map(p=>p.remaining)),review:!balance.dailyWine.complete||
      balance.coverage.some(c=>c.review||c.ownRisk>0)};
}

// Tres preguntas distintas: necesidad del horizonte, ritmo de mantenimiento
// y viabilidad de la salida configurada. La última procede de H1.5.9.
export function routeScenarios(balance,routes,forecasts,active=routes.map(r=>r.slot)) {
  const suppliers=new Map(balance.exports.map(s=>[series(s.cityId,s.resource),s]));
  return routes.map(r=>{
    const {originId,destinationId,resource,slot}=r;
    const destination=balance.balances.find(b=>b.cityId===destinationId&&b.resource===resource);
    const requests=balance.imports.filter(b=>b.cityId===destinationId&&b.resource===resource);
    const demand=destination?sum(requests.map(x=>x.requested)):null;
    const source=suppliers.get(series(originId,resource));
    const outlook=forecasts.find(f=>f.slot===slot);
    const buyer=balance.coverage.find(c=>c.cityId===destinationId);
    const seller=balance.coverage.find(c=>c.cityId===originId);
    const daily=resource==='wine'&&buyer&&seller&&source?
      {demand:buyer.dailyImport,originNet:seller.dailyOutput,
        sustainablePair:Math.min(buyer.dailyImport,seller.dailyOutput)}:null;
    const status=!active.includes(slot)||!destination||!source||requests.some(q=>q.requiresReview)?'review':
      !demand?'no_request':!source.beforeSchedule?'no_surplus':'evaluate_transport';
    return {slot,originId,destinationId,resource,configured:r.units,status,
      requested:demand,daily,departure:outlook?.at??null,
      routeStatus:outlook?.status??'review',shortBy:outlook?.shortBy==null?null:Math.ceil(outlook.shortBy),
      maxNowIfReplaced:source&&active.includes(slot)?
        Math.max(0,source.beforeSchedule-Math.max(0,source.scheduled-r.units)):null};
  });
}
