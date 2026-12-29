// H1.5.9.3 · Existencias y necesidades por ciudad. Agrupar por isla al final.
// Todas las cantidades de carga son enteras. Los minutos se cuentan desde el corte.
import {resources} from './catalog.mjs';
import {key} from './observations.mjs';

export const TRADE_MODEL='trade.balance.v2';
export const check=(ok,msg)=>{if(!ok)throw new RangeError(msg);};
export function units(n) {
  check(Number.isSafeInteger(n)&&n>=0,'Cantidad entera inválida');
  return n;
}
export const add=(a,b)=>units(a+b);
export const byId=(a,b)=>a<b?-1:a>b?1:0;
const luxury=r=>r!=='wood'&&resources.includes(r);
const military=r=>r==='wine'||r==='sulfur';
const empty=()=>Object.fromEntries(resources.map(r=>[r,0]));
const qty=(rate,minutes,up=false)=>{
  check(Number.isFinite(rate)&&rate>=0&&Number.isSafeInteger(Math.round(rate*1e6))&&
    Math.round(rate*1e6)/1e6===rate,'Tasa inválida');
  const ticks=BigInt(Math.round(rate*1e6))*BigInt(units(minutes));
  return units(Number((ticks+(up?59999999n:0n))/60000000n));
};
const rate=n=>{qty(n,60);return n;};
const diff=(a,b)=>Math.max(0,(Math.round(a*1e6)-Math.round(b*1e6))/1e6);
export const series=(cityId,resource)=>JSON.stringify([cityId,resource]);
const defaults={tavern:90,construction:60,military:40};
export function score(kind,basePriority=defaults[kind],mode='peace') {
  check(Object.hasOwn(defaults,kind)&&['peace','war'].includes(mode),'Modo o motivo desconocido');
  check(Number.isInteger(basePriority)&&basePriority>=1&&basePriority<=100,'Prioridad entera de 1 a 100');
  const priority=mode==='peace'?basePriority:kind==='military'?100:Math.min(99,basePriority);
  return {basePriority,priority};
}
export const comparePriority=(a,b)=>b.priority-a.priority||b.basePriority-a.basePriority;
export const compareNeeds=(a,b)=>comparePriority(a,b)||
  a.dueMinutes-b.dueMinutes||byId(a.cityId,b.cityId)||byId(a.id,b.id)||byId(a.resource,b.resource);

function prepareCities(cities) {
  check(Array.isArray(cities)&&cities.length,'Faltan ciudades');
  const map=new Map(),islands=new Map();
  for(const city of cities) {
    const {cityId,islandId,specialty}=city;
    check(!map.has(key(cityId))&&luxury(specialty),'Ciudad repetida o especialidad inválida');
    const island=islands.get(key(islandId))??{islandId,specialty,cityIds:[],
      exports:empty(),imports:empty(),dailyWine:0,review:[]};
    check(island.specialty===specialty,'Especialidades incompatibles en la misma isla');
    check(Object.keys(city.inventory).every(k=>resources.includes(k)),'Recurso desconocido');
    island.cityIds.push(cityId);
    islands.set(islandId,island);
    map.set(cityId,city);
  }
  return {map,islands};
}

function projects(jobs,map,horizon,mode) {
  const identities=new Set(),bySeries=new Map();
  for(const job of jobs) {
    const {cityId,id,kind,costs,dueMinutes}=job;
    const c=map.get(key(cityId));
    check(c&&!identities.has(key(id))&&!id.startsWith('tavern/'),'Pedido repetido o ciudad ajena');
    identities.add(id);
    check(units(dueMinutes)<=horizon,'Plazo fuera del horizonte');
    check(kind==='construction'||(kind==='military'&&military(c.specialty)),
      'Motivo inválido o ciudad no militarizada');
    check(costs&&Object.getPrototypeOf(costs)===Object.prototype&&Object.keys(costs).length,'Faltan costes');
    const rank=score(kind,job.priority,mode);
    const overrides=job.resourcePriorities===undefined?{}:job.resourcePriorities;
    check(overrides&&Object.getPrototypeOf(overrides)===Object.prototype&&
      Object.keys(overrides).every(k=>Object.hasOwn(costs,k)),'Prioridad sin coste asociado');
    for(const [resource,n] of Object.entries(costs)) {
      check(resources.includes(resource)&&units(n)>0,'Coste desconocido o vacío');
      check(kind!=='military'||['wood','sulfur'].includes(resource),'Material militar no permitido');
      const k=series(cityId,resource),list=bySeries.get(k)??[];
      const priority=Object.hasOwn(overrides,resource)?score(kind,overrides[resource],mode):rank;
      list.push({id,cityId,kind,resource,dueMinutes,gross:n,...priority});
      bySeries.set(k,list);
    }
  }
  for(const list of bySeries.values())list.sort((a,b)=>a.dueMinutes-b.dueMinutes||compareNeeds(a,b));
  return bySeries;
}

// La reserva se decide por prioridad. Los pagos siguen ocurriendo por fecha.
// Para pagar antes hay que dejar el mínimo que las entradas futuras no
// podrían reponer a tiempo para los compromisos de mayor prioridad.
function allocateLocal(requests,initial,room,gainAt) {
  let previous=0;
  const events=requests.map((request,index)=>{
    const gain=gainAt(request.dueMinutes),increment=room==null?0:gain-previous;
    previous=gain;
    return {...request,index,gain,increment,local:0};
  });
  for(const event of [...events].sort(compareNeeds)) {
    let available=initial;
    for(let i=0;i<=event.index;i++) {
      const e=events[i];
      available=Math.min(initial+(room??0),available+e.increment)-e.local;
    }
    let keep=0;
    for(let i=events.length-1;i>event.index;i--) {
      const e=events[i];
      keep=Math.max(0,add(keep,e.local)-e.increment);
    }
    event.local=Math.min(event.gross,Math.max(0,available-keep));
  }
  return events.map(({local,gain},i)=>({request:requests[i],local,gain}));
}

function service(c,producer,stock,horizon,minutes) {
  const t=c.tavern;
  if(t?.actual==null)return {reason:'missing_consumption'};
  const actual=rate(t.actual),selected=t.selected==null?null:rate(t.selected);
  const desired=t.desired==null?null:rate(t.desired);
  if(!actual&&desired==null&&selected==null)return {reason:'unknown_service'};
  const demand=Math.max(actual,desired??0,selected??0);
  const review=!actual&&demand?'service_interrupted':
    (selected!=null&&actual!==selected||desired!=null&&desired!==actual)?'check_service':null;
  const buffer=qty(demand,minutes,true);
  const daily=qty(demand,1440,true);
  // Solo las ciudades sin producción propia tienen reposición automática.
  return {actual,demand,buffer,daily,review,producer,stock,
    gross:qty(demand,horizon,true),dailyImport:producer?0:daily};
}

// Un proyecto gasta en su plazo. Se aparta primero todo el servicio del
// horizonte. El crecimiento local solo se acredita hasta su límite comprobado.
// No se cuentan compras futuras, viajes previstos ni importaciones simuladas.
export function tradeBalance({cities,jobs=[],horizonMinutes=1440,bufferMinutes=60,mode='peace'}) {
  check(['peace','war'].includes(mode),'Modo desconocido');
  check(units(horizonMinutes)>0&&horizonMinutes<=1440&&units(bufferMinutes)<=1440,'Horizonte inválido');
  const {map,islands}=prepareCities(cities);
  const demands=projects(jobs,map,horizonMinutes,mode);
  const exports=[],imports=[],coverage=[],allocations=[],reviews=[],balances=[];
  let dailySupply=0,dailyDemand=0;
  for(const cityId of [...map.keys()].sort(byId)) {
    const c=map.get(cityId),island=islands.get(c.islandId);
    const tavernRank=score('tavern',c.tavern?.priority,mode);
    for(const resource of resources) {
      const row=c.inventory[resource];
      const producer=resource==='wood'||resource===c.specialty;
      const base={cityId,islandId:c.islandId,resource};
      const requests=demands.get(series(cityId,resource))??[];
      const alert=reason=>{
        if(!reviews.some(r=>r.cityId===cityId&&r.resource===resource&&r.reason===reason))
          reviews.push({...base,reason,jobs:requests.map(j=>j.id)});
        if(!island.review.includes(resource))island.review.push(resource);
      };
      if(!row||row.blocked){alert(row?.blocked??'missing_reading');continue;}
      const stock=units(row.stock),upper=units(row.upper??stock);
      const capacity=row.capacity==null?null:units(row.capacity);
      check(stock<=upper&&(capacity==null||upper<=capacity),'Intervalo de depósito inválido');
      if(producer&&row.perHour==null){alert('missing_rate');continue;}
      const production=rate(row.perHour??0);
      check(producer||production===0,'Producción ajena a la isla');
      const valid=units(row.validMinutes??horizonMinutes);
      const held=units(row.held??0),floor=units(row.floor??0),scheduled=units(row.scheduled??0);
      const tavern=resource==='wine'?service(c,producer,stock,horizonMinutes,bufferMinutes):null;
      if(tavern?.reason){alert(tavern.reason);continue;}
      if(tavern?.review)alert(tavern.review);
      const consumption=tavern?.demand??0;
      const reserve=add(floor,tavern?.buffer??0);
      const free=stock-add(held,reserve);
      // Se ignora la producción posterior al vencimiento, pero se sigue
      // protegiendo la demanda de servicio hasta el final del escenario.
      const duration=Math.min(horizonMinutes,valid);
      const consumed=tavern?.gross??0;
      const growth=qty(production,duration);
      const loss=Math.max(0,consumed-growth);
      const initial=free-loss;
      let exportLimit=Math.max(0,initial);
      if(held>stock)alert('overcommitted');
      if(producer&&valid<horizonMinutes)alert('renew_rate');
      if(tavern) {
        const requested=!producer&&consumption>0?Math.max(0,-initial):0;
        const serviceMinutes=consumption?Math.floor(Math.max(0,free)*60/consumption):null;
        const dueMinutes=serviceMinutes==null?null:Math.min(serviceMinutes,horizonMinutes);
        const dailyOutput=qty(diff(production,consumption),1440);
        const ownRisk=producer?Math.max(0,-initial):0;
        if(ownRisk)alert('producer_reserve');
        coverage.push({...base,...tavern,...tavernRank,requested,dueMinutes,serviceMinutes,ownRisk,dailyOutput});
        island.dailyWine=add(island.dailyWine,tavern.dailyImport);
        dailySupply=add(dailySupply,dailyOutput);
        dailyDemand=add(dailyDemand,tavern.dailyImport);
        if(requested)imports.push({...base,...tavernRank,id:'tavern/'+cityId,kind:'tavern',dueMinutes,
          requested,requiresReview:!!tavern.review});
      }
      // Presupuesto acumulado. Cada unidad local se asigna a un único fin.
      let paid=0;
      const gainAt=t=>Math.min(qty(diff(production,consumption),Math.min(t,duration)),Math.max(0,growth-consumed));
      // La salida pendiente ya compromete recursos, pero todavía no libera hueco.
      const usable=initial-scheduled;
      const events=allocateLocal(requests,usable,capacity==null?null:capacity-stock,gainAt);
      for(const {request,gain,local} of events) {
        const {gross}=request;
        if(gain>0&&capacity==null)alert('production_space_unknown');
        const impossible=capacity!=null&&gross>capacity;
        if(impossible)alert('project_exceeds_capacity');
        const fromStock=Math.min(local,Math.max(0,usable-paid));
        paid=add(paid,local);
        const requested=gross-local;
        // Despachar ahora libera espacio desde el corte. Si todo se cubre
        // localmente, el límite de salida es el mínimo de los saldos antes
        // de truncar los excedentes por capacidad, en todos los plazos.
        const margin=initial+(capacity==null?0:gain)-paid;
        exportLimit=requested?0:Math.min(exportLimit,Math.max(0,margin));
        // Primer minuto de producción suficiente para la parte local si
        // no hay otros pagos. El cálculo usa el mismo redondeo que gainAt.
        let localReady=0;
        if(local>fromStock&&events.length===1) {
          let last=request.dueMinutes;
          while(localReady<last) {
            const mid=Math.floor((last+localReady)/2);
            if(usable+gainAt(mid)>=local)last=mid;
            else localReady=mid+1;
          }
        }
        allocations.push({...request,islandId:c.islandId,local,fromStock,fromProduction:local-fromStock,
          localReadyMinutes:events.length===1?localReady:null,requested});
        if(requested)imports.push({...request,islandId:c.islandId,requested,
          requiresReview:!!tavern?.review||impossible});
      }
      const eligible=producer&&production>0&&!tavern?.review;
      const unassigned=eligible?Math.max(0,exportLimit-scheduled):0;
      if(producer) {
        const supply={...base,stock,production,reserve,held,scheduled,
          available:unassigned,beforeSchedule:eligible?exportLimit:0};
        exports.push(supply);
        island.exports[resource]=add(island.exports[resource],unassigned);
      }
      balances.push({...base,producer,observedAt:row.observedAt??null,stock,upper,capacity,production,validMinutes:valid,
        localJobs:paid,held,reserve,scheduled,available:unassigned,usableNow:Math.max(0,usable)});
    }
  }
  imports.sort(compareNeeds);
  allocations.sort(compareNeeds);
  for(const r of imports) {
    const island=islands.get(r.islandId);
    island.imports[r.resource]=add(island.imports[r.resource],r.requested);
  }
  const groups=[...islands.values()].sort((a,b)=>byId(a.islandId,b.islandId));
  for(const group of groups)group.cityIds.sort(byId);
  return {model:TRADE_MODEL,mode,horizonMinutes,bufferMinutes,islands:groups,balances,exports,imports,
    coverage,allocations,reviews,dailyWine:{supply:dailySupply,demand:dailyDemand,
      net:dailySupply-dailyDemand,complete:coverage.length===map.size}};
}
