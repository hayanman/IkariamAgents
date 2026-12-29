// H1.5.9.4 · Una sola flota para todo el horizonte. No ejecuta transportes.
import {TRADE_MODEL,add,byId,check,compareNeeds,comparePriority,score,series,units} from './trade-balance.mjs';
import {sailingCalendar,only,positive,sum,duration} from './voyage-calendar.mjs';
import {voyageSupply} from './voyage-supply.mjs';
import {utc} from './wine.mjs';

export const MULTI_TRIP='trade.voyages.v1';
export const atSecond=(knownAt,seconds)=>new Date(Date.parse(utc(knownAt))+seconds*1000)
  .toISOString().replace('.000Z','Z');

function changes(events,horizon) {
  check(Array.isArray(events),'Faltan los cambios de prioridad');
  const times=new Set();
  for(const event of events) {
    only(event,['atSeconds','mode']);
    check(positive(event.atSeconds)<horizon&&!times.has(event.atSeconds)&&
      ['peace','war'].includes(event.mode),'Cambio de modo inválido');
    times.add(event.atSeconds);
  }
  return [...events].sort((a,b)=>a.atSeconds-b.atSeconds);
}

// Al crecer una carga aumentan el tiempo, los barcos necesarios y la
// ocupación del depósito. Encontrar la mayor cantidad entera que cabe.
function fit(maximum,attempt) {
  let lo=0,hi=maximum,reason;
  while(lo<hi) {
    const n=lo+Math.ceil((hi-lo)/2);
    const failure=attempt(n);
    if(failure){reason=failure;hi=n-1;}
    else lo=n;
  }
  return {amount:lo,reason};
}

// Si el almacén se está reponiendo, despertar al reunir otro mercante,
// completar el pedido o reunir la mayor fracción que llegue a tiempo.
function batchAt(lane,request,source,size,supply) {
  const limit=Math.min(size,request.remaining,lane.limit);
  const validUntil=request.dueMinutes*60;
  const {amount}=fit(limit,n=>{
    const when=supply.readyFor(source,n);
    return when+duration(n,lane.origin.loadPerMinute)+lane.outboundSeconds>validUntil;
  });
  return amount?supply.readyFor(source,amount):Infinity;
}

function candidate(lane,queue,now,free,calendar,supply) {
  const first=queue[0],{from,to}=lane;
  const fail=reason=>{first.issues.add(reason);return null;};
  if(!lane.open)return fail('port_closed');
  const cargo={},items=[];
  const max=Math.min(units(free*calendar.size),lane.limit);
  if(!max)return fail('lane_limit');
  let load=0,time;
  for(const r of queue) {
    if(load===max)break;
    // Solo se agrupan peticiones con la misma preferencia y vencimiento.
    if(r.cityId!==to||comparePriority(first,r)||r.dueMinutes!==first.dueMinutes)continue;
    const {source,available,reason}=supply.offer(from,r.resource,now);
    const used=cargo[r.resource]??0;
    const limit=Math.min(r.remaining,max-load,(available??0)-used);
    if(!load&&source?.rate&&available<Math.min(calendar.batch,r.remaining,lane.limit)) {
      const next=batchAt(lane,r,source,calendar.batch,supply);
      if(next>now&&next<Infinity) {
        r.wake=Math.min(r.wake,next);
        if(source.shipped||!source.opening||!available)return fail('awaiting_batch');
      }
    }
    if(limit<=0) {
      if(r===first)return fail(reason??'no_surplus');
      continue;
    }
    const result=fit(limit,n=>{
      const t=calendar.time(lane,now,load+n);
      if(t.reason)return t.reason;
      if(t.delivered>first.dueMinutes*60)return 'too_late';
      for(const [resource,amount] of Object.entries({...cargo,[r.resource]:used+n})) {
        const refused=supply.accepts(to,resource,amount,t.delivered);
        if(refused)return refused;
      }
    });
    if(!result.amount) {
      if(r===first)return fail(result.reason);
      continue;
    }
    const n=result.amount;
    load+=n;
    cargo[r.resource]=used+n;
    items.push({request:r,units:n});
    time=calendar.time(lane,now,load);
  }
  return {lane,time,cargo,items,load};
}

function choose(queue,now,free,calendar,supply) {
  for(let i=0;i<queue.length;i++) {
    const r=queue[i];
    const lanes=calendar.routes.filter(l=>l.to===r.cityId);
    if(!lanes.length)r.issues.add('no_lane');
    const choices=lanes.map(l=>candidate(l,queue.slice(i),now,free,calendar,supply)).filter(Boolean);
    // Mismo pedido. Favorecer el mayor avance y, en empate, la entrega antes.
    choices.sort((a,b)=>b.items[0].units-a.items[0].units||a.time.delivered-b.time.delivered||
      b.load-a.load||byId(a.lane.from,b.lane.from));
    if(choices.length)return choices[0];
  }
}

function summaries(balance,requests) {
  const ids=new Set([...balance.allocations.map(r=>r.id),...balance.reviews.flatMap(r=>r.jobs)]);
  return [...ids].sort(byId).map(id=>{
    const needs=requests.filter(r=>r.id===id);
    const review=balance.reviews.some(r=>r.jobs.includes(id));
    const status=review?'review':needs.some(r=>r.remaining)?'partial':needs.length?'proposed':'local';
    return {id,status};
  });
}

export function multiTripPlan(balance,{knownAt,fleet,lanes=[],ports={},modeChanges=[],holds=[],
    batchShips=1,productionStepSeconds=1800,pendingDestinations=new Set(),blocked=false}={}) {
  check(balance.model===TRADE_MODEL,'Versión de balance incompatible');
  utc(knownAt);
  const horizon=positive(balance.horizonMinutes)*60;
  check(positive(productionStepSeconds)<=86400,'Intervalo de producción inválido');
  const switches=changes(modeChanges,horizon);
  const cities=new Set(balance.islands.flatMap(i=>i.cityIds));
  const calendar=sailingCalendar({cities,fleet,knownAt,lanes,ports,holds,horizon});
  const {timeline}=calendar;
  positive(batchShips);
  const supply=voyageSupply(balance);
  const needs=balance.imports.map(r=>{
    const issues=new Set();
    if(blocked)issues.add('review_schedule_or_shipments');
    if(pendingDestinations.has(series(r.cityId,r.resource)))issues.add('existing_route');
    if(r.requiresReview)issues.add('request_review');
    if(!r.dueMinutes)issues.add('too_late');
    return {...r,issues,blocked:!!issues.size,remaining:r.requested,lastDelivery:null,initialPriority:r.priority,
      minimumGap:supply.minimumGap(r,calendar.routes)};
  });
  const voyages=[];
  let now=0,index=0,mode=balance.mode,peakShips=0;
  while(now<horizon) {
    calendar.advance(now);
    const {availableShips,perShip}=timeline.at(now);
    calendar.size=perShip;
    calendar.batch=units(Math.min(batchShips,availableShips)*perShip);
    while(index<switches.length&&switches[index].atSeconds<=now) {
      mode=switches[index++].mode;
      for(const r of needs)if(r.remaining)Object.assign(r,score(r.kind,r.basePriority,mode));
    }
    const queue=needs.filter(r=>!r.blocked&&r.remaining&&r.dueMinutes*60>now).sort(compareNeeds);
    if(!queue.length)break;
    for(const r of queue)r.wake=horizon;
    const free=calendar.freeNow(now);
    if(!free)for(const r of queue)r.issues.add('fleet_busy');
    const chosen=free&&choose(queue,now,free,calendar,supply);
    if(!chosen) {
      // Fin de carga, liberación de barcos, cambio de política o revisión
      // periódica de producción. Todos los tiempos avanzan estrictamente.
      now=Math.min(calendar.next(now),switches[index]?.atSeconds??horizon,
        queue.reduce((t,r)=>Math.min(t,r.wake),horizon),
        (Math.floor(now/productionStepSeconds)+1)*productionStepSeconds);
      continue;
    }
    const {lane,time,cargo,items,load}=chosen;
    const {from,to}=lane;
    calendar.book(lane,time);
    for(const [resource,n] of Object.entries(cargo))supply.take(from,to,resource,n,now,time.delivered);
    const lines=items.map(({request:r,units:n})=>{
      r.remaining-=n;
      r.lastDelivery=Math.max(r.lastDelivery??0,time.delivered);
      const {id,kind,resource,priority,basePriority,dueMinutes}=r;
      return {id,kind,resource,priority,basePriority,dueMinutes,units:n};
    });
    const {ships,start,depart,arrive,dock,delivered,released}=time;
    const timestamps=Object.fromEntries(Object.entries({start,depart,arrive,dock,delivered,released})
      .map(([k,t])=>[k,atSecond(knownAt,t)]));
    voyages.push({number:voyages.length+1,mode,from,to,ownership:lane.ownership,ships,load,cargo,lines,
      ...(timeline.dynamic?{perShip,availableAtStart:free}:{}),
      minutes:Math.ceil(delivered/60),seconds:{start,depart,arrive,dock,delivered,released},timestamps});
    peakShips=Math.max(peakShips,calendar.busy(now));
  }
  const requests=needs.sort(compareNeeds).map(r=>{
    const {id,cityId,kind,resource,dueMinutes,priority,basePriority,initialPriority,requested,remaining}=r;
    return {id,cityId,kind,resource,dueMinutes,priority,basePriority,initialPriority,requested,
      proposed:requested-remaining,remaining,minimumGap:r.minimumGap,
      deliveredAt:r.lastDelivery==null?null:atSecond(knownAt,r.lastDelivery),
      reasons:remaining?(r.issues.size?[...r.issues]:['deadline']):[]};
  });
  const remaining=sum(requests.map(r=>r.remaining)),shipLoads=sum(voyages.map(v=>v.ships));
  return {model:MULTI_TRIP,status:'advisory',knownAt,horizonAt:atSecond(knownAt,horizon),
    ...(timeline.dynamic?{fleet:{observedAt:fleet.observedAt,current:timeline.current,
      steps:timeline.steps.filter(s=>s.atSeconds<=horizon),conflicts:calendar.conflicts}}:{}),
    mode:balance.mode,modeChanges:switches,holds,batchShips,productionStepSeconds,voyages,requests,
    projects:summaries(balance,requests),remaining,minimumGap:sum(requests.map(r=>r.minimumGap)),
    proposed:sum(requests.map(r=>r.proposed)),
    sources:supply.audit(),shipLoads,peakShips,freeShips:calendar.freeNow(horizon)};
}
