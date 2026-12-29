// H1.5.9.3 · Proyectar exclusivamente el presupuesto visible de la próxima mejora.
import {isDeepStrictEqual as same} from 'node:util';
import {resources} from './catalog.mjs';
import {amount,labels} from './readings.mjs';
import {clockUTC} from './visible-material.mjs';
import {utc} from './wine.mjs';
import {key} from './observations.mjs';
import {add,byId,check,score,units} from './trade-balance.mjs';
import {MULTI_TRIP,atSecond} from './multi-trip.mjs';

// Autónoma para evaluar en la vista abierta. La capa de captura acredita
// la cuenta, el enlace de ciudad, la renovación y el estado de la cola.
export function readVisibleUpgrade(root=document) {
  function one(selector) {
    const visible=[...root.querySelectorAll(selector)].filter(e=>{
      const r=e.getBoundingClientRect();
      return r.width>0&&r.height>0;
    });
    if(visible.length!==1)throw new Error('Panel ausente o ambiguo');
    return visible[0].innerText.replace(/[\u200e\u200f\u2066-\u2069]/g,'').trim();
  }
  return {clock:one('.serverTime a'),city:one('#changeCityForm a:not(.smallFont)'),
    building:one('#js_mainBoxHeaderTitle'),text:one('#buildingUpgrade')};
}

const only=(o,keys)=>check(o&&Object.getPrototypeOf(o)===Object.prototype&&
  Object.keys(o).every(k=>keys.includes(k)),'Campo inesperado en la ampliación');
const governor='Residencia del Gobernador';

// El panel ya contiene los descuentos. Se conserva el rótulo de duración
// tal como aparece en pantalla, sin inventar minutos ni usarlo como plazo.
export function upgradeCosts(text,zeroCost=[]) {
  check(typeof text==='string'&&Array.isArray(zeroCost),'Presupuesto ausente');
  const clean=text.replace(/[\u200e\u200f\u2066-\u2069]/g,'').replace(/\s+/g,' ').trim();
  const match=/^Ampliar Nivel (\d+) (?:Demoler )?Necesario para el nivel (\d+): (.+) Tiempo de construcción: (.+)$/u.exec(clean);
  check(match,'No se reconoce la oferta de ampliación');
  const level=units(Number(match[1])),target=units(Number(match[2])),duration=match[4];
  check(level>0&&target===level+1&&/^\d+[MDhms](?: \d+[MDhms])*$/.test(duration),
    'Nivel o duración inválidos');
  const costs={},seen=new Set();
  for(const name of zeroCost) {
    check(resources.includes(name)&&!seen.has(name),'Material de coste cero inválido');
    seen.add(name);
  }
  let rest=match[3];
  while(rest) {
    const row=/^(\p{L}+): ([\d. ]+)(?=\p{L}+:|$)/u.exec(rest);
    const resource=row&&resources.find(k=>labels[k]===row[1]);
    check(resource&&!seen.has(resource),'Material desconocido o repetido');
    const value=amount(row[2].trim());
    check(value!==null,'Coste ausente');
    if(value)costs[resource]=value;
    seen.add(resource);
    rest=rest.slice(row[0].length);
  }
  check(seen.size===resources.length&&Object.keys(costs).length,'Presupuesto incompleto');
  return {level,target,duration,costs};
}

// Solo una intención por ciudad y edificio en esta fase. Para varias
// parcelas del mismo tipo hará falta identificar la parcela individual.
export function constructionJobs(profile,knownAt,upgrades=[],buildings) {
  check(Array.isArray(upgrades),'Lista de ampliaciones inválida');
  const seen=new Set(),ids=new Set(),now=Date.parse(utc(knownAt));
  const maxAge=Math.min(86400,units(profile.ageLimitSeconds))*1000;
  return upgrades.map(goal=>{
    only(goal,['id','cityId','building','target','dueMinutes','priority','resourcePriorities','quote']);
    const {id,cityId,building,target,dueMinutes,priority,resourcePriorities,quote:q}=goal;
    only(q,['account','cityId','observedAt','settled','status','clock','city','building','text','zeroCost']);
    const identity=JSON.stringify([key(cityId),key(building)]);
    check(!seen.has(identity)&&!ids.has(key(id))&&!id.startsWith('tavern/'),'Ampliación repetida');
    seen.add(identity);
    ids.add(id);
    check(same(profile.account,q.account)&&profile.cityIds.includes(cityId)&&cityId===q.cityId&&
      typeof q.city==='string'&&q.city.replace(/^\[\d+:\d+\]\s*/,'')===profile.cityNames?.[cityId]&&
      building===q.building,'Cuenta, ciudad o edificio incorrectos');
    const observed=Date.parse(utc(q.observedAt)),inspected=Date.parse(clockUTC(q.clock));
    check(observed<=inspected&&inspected<=now&&now-observed<maxAge,'Presupuesto futuro o caducado');
    check(q.settled===true&&q.status==='offered','Comprobar vista, obra, pago y cola');
    const {level,target:offered,costs,duration}=upgradeCosts(q.text,q.zeroCost);
    check(target===offered,'El objetivo no es el nivel ofrecido');
    if(building===governor&&level===8)check(resources.every(k=>costs[k]>0),'Falta un coste de la residencia');
    const city=buildings?.rows.filter(v=>v.cityId===cityId)??[];
    const cells=city.filter(v=>v.building===building);
    check(cells.length<=1&&cells.every(v=>v.count===1&&!v.active&&v.level===level),
      'Conciliar el censo de edificios antes de planificar');
    check(building!==governor||(!city.some(v=>v.building==='Palacio'&&v.level!=null)&&
      cityId!==profile.capitalId),'La capital tiene palacio');
    units(dueMinutes);
    score('construction',priority);
    return {id,cityId,kind:'construction',dueMinutes,priority,resourcePriorities,costs,
      upgrade:{building,level,target,duration,observedAt:q.observedAt}};
  }).sort((a,b)=>byId(a.id,b.id));
}

// Mínimo para esta asignación concreta, desde el corte. Si hay otras
// liquidaciones de la misma serie no se adelanta una fecha sin resimularlas.
function readyAt(row,line,arrivals,plan) {
  if(row.capacity==null||line.localReadyMinutes==null||
    line.requested>arrivals.reduce((s,v)=>add(s,v.units),0)||
    plan.requests.some(v=>v.cityId===line.cityId&&v.resource===line.resource&&v.id!==line.id)||
    plan.voyages.some(v=>v.from===line.cityId&&v.cargo[line.resource]))return null;
  return Math.max(line.localReadyMinutes,...arrivals.map(v=>v.minutes));
}

export function constructionReport(jobs,balance,plan,fleet) {
  const multi=plan.model===MULTI_TRIP;
  return jobs.map(({id,cityId,dueMinutes,costs,upgrade,priority,resourcePriorities})=>{
    const {status}=plan.projects.find(p=>p.id===id);
    const materials=resources.filter(r=>costs[r]).map(resource=>{
      const line=balance.allocations.find(v=>v.id===id&&v.resource===resource);
      const issues=balance.reviews.filter(r=>r.jobs.includes(id)&&r.resource===resource).map(r=>r.reason);
      const rank=score('construction',resourcePriorities?.[resource]??priority,balance.mode);
      const common={resource,...rank,cost:costs[resource],issues};
      if(!line)return {...common,requested:null,readyInMinutes:null};
      const row=balance.balances.find(v=>v.cityId===cityId&&v.resource===resource);
      const offers=line.requested?balance.exports.filter(e=>e.resource===resource&&e.cityId!==cityId&&e.available)
        .map(e=>({cityId:e.cityId,available:e.available})).sort((a,b)=>b.available-a.available||byId(a.cityId,b.cityId)):[];
      const arrivals=plan.voyages.flatMap(v=>v.lines.filter(l=>l.id===id&&l.resource===resource)
        .map(l=>({from:v.from,units:l.units,minutes:v.minutes,...(multi?{voyage:v.number,
          seconds:v.seconds.delivered,deliveredAt:v.timestamps.delivered,priority:l.priority}:{})})));
      const request=plan.requests.find(v=>v.id===id&&v.resource===resource);
      // Cota optimista por material, antes de competir con otros destinos.
      const supplyGapNow=offers.reduce((n,e)=>Math.max(0,n-e.available),line.requested);
      const readyInMinutes=issues.length?null:readyAt(row,line,arrivals,plan);
      return {...common,stock:row.stock,capacity:row.capacity,usableNow:row.usableNow,
        fromStock:line.fromStock,fromProduction:line.fromProduction,requested:line.requested,
        offers,supplyGapNow,arrivals,remaining:request?.remaining??0,reasons:request?.reasons??[],
        readyInMinutes,...(multi?{readyInSeconds:readyInMinutes==null?null:
          arrivals.reduce((t,v)=>Math.max(t,v.seconds),line.localReadyMinutes*60)}:{})};
    });
    const importUnits=materials.every(m=>m.requested!=null)?materials.reduce((s,m)=>add(s,m.requested),0):null;
    // Cota optimista por barco hasta el vencimiento, incluso si hay mejoras.
    const size=plan.fleet?plan.fleet.steps.reduce((best,s)=>s.atSeconds<dueMinutes*60?
      Math.max(best,s.perShip):best,plan.fleet.current.perShip):fleet?.perShip;
    const minimumShipLoads=size&&importUnits!=null?Math.ceil(importUnits/size):null;
    const readyInMinutes=materials.every(m=>m.readyInMinutes!=null)?
      Math.max(...materials.map(m=>m.readyInMinutes)):null;
    const timing=multi?{readyAt:readyInMinutes==null?null:
      atSecond(plan.knownAt,Math.max(...materials.map(m=>m.readyInSeconds)))}:{};
    return {id,cityId,...upgrade,dueMinutes,status,materials,importUnits,minimumShipLoads,readyInMinutes,...timing};
  });
}
