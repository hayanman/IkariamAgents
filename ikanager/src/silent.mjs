// H1.5.7. Comparación de evidencias. El actor nunca se deduce del navegador.
import {isDeepStrictEqual as same} from 'node:util';
import {createHash} from 'node:crypto';
import {utc} from './wine.mjs';
import {resources} from './catalog.mjs';
import {labels,amount} from './readings.mjs';
import {clockUTC} from './visible-material.mjs';
import {inspectFleet,arrivalRow,cargoOf} from './fleet.mjs';
import {observations,project,score} from './evaluation.mjs';

const check=(condition,why)=>{if(!condition)throw Error(why);};
const id=(city,r)=>JSON.stringify([city,r]);
const material=name=>resources.find(r=>labels[r]===name);
const clean=s=>String(s).replace(/[\u200e\u200f\u2066-\u2069]/g,'').trim().replace(/\s+/g,' ');
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const fields=['wood','luxury','scientists','priests'];
function city(profile,name) {
  const keys=profile.cityIds.filter(i=>typeof profile.cityNames?.[i]==='string' &&
    clean(profile.cityNames[i])===clean(name));
  check(keys.length===1,'Ciudad ausente o ambigua');
  return keys[0];
}
function fraction(text) {
  const m=/^(\d+)\s*\/\s*(\d+)$/.exec(clean(text));
  check(m && m.slice(1).every(n=>Number.isSafeInteger(+n)),'Asignación inválida');
  // La ocupación puede superar el denominador con trabajadores adicionales.
  return [+m[1],+m[2]];
}
function uniqueRows(profile,rows) {
  const found=new Set();
  const result=rows.map(([name,...rest])=>{
    const cityId=city(profile,name);
    check(!found.has(cityId),'Ciudad repetida');
    found.add(cityId);
    return [cityId,rest];
  });
  check(found.size===profile.cityIds.length,'Faltan ciudades');
  return result;
}

export function staffing(profile,rows) {
  return uniqueRows(profile,rows).flatMap(([cityId,values])=>{
    check(values.length===9,'Censo incompleto');
    return fields.map((role,i)=>{
      const [assigned,capacity]=fraction(values[5+i]);
      return {cityId,role,assigned,capacity};
    });
  });
}

export function structures(profile,groups) {
  const seen=new Set(),cells=[];
  check(groups.length>0,'Falta la tabla de edificios');
  for(const {heads,cities} of groups) {
    check(heads.length>0 && heads.length<=64,'Cabecera de edificio inválida');
    for(const name of heads) {
      check(typeof name==='string' && /^[\p{L}\p{M} .'-]{1,80}$/u.test(name) &&
        !seen.has(name),'Edificio inválido o repetido');
      seen.add(name);
    }
    for(const [cityId,row] of uniqueRows(profile,cities)) {
      check(row.length===heads.length,'Fila de edificios parcial');
      row.forEach(([text,active,quantity],i)=>{
        const m=/^(-|\d+)(?: \(([\d Dhms]+)\))?$/.exec(clean(text));
        check(m && typeof active==='boolean' && active===!!m[2] &&
          !(active && m[1]==='-'),'Nivel o temporizador ambiguo');
        const count=quantity==null?1:Number(/^Cantidad: (\d+)$/.exec(quantity)?.[1]);
        check(Number.isSafeInteger(count)&&count>0,'Número de parcelas inválido');
        cells.push({cityId,building:heads[i],level:m[1]==='-'?null:amount(m[1]),active,count});
      });
    }
  }
  return cells;
}

// El reloj procede de cada vista. La primera referencia no produce cambios.
function compareReference(now,prior) {
  const changes=[];
  for(const v of now.census?.rows??[]) {
    const old=prior.census?.rows.find(x=>x.cityId===v.cityId && x.role===v.role);
    if(old && old.assigned!==v.assigned)
      changes.push({kind:'assignment_changed',cityId:v.cityId,role:v.role,
        before:old.assigned,after:v.assigned,from:prior.census.at,to:now.census.at});
  }
  for(const v of now.buildings?.rows??[]) {
    const old=prior.buildings?.rows.find(x=>x.cityId===v.cityId && x.building===v.building);
    if(!old) continue;
    const event=kind=>changes.push({kind,cityId:v.cityId,building:v.building,
      from:prior.buildings.at,to:now.buildings.at,before:old.level,after:v.level});
    if(v.count!==old.count || v.level!==old.level) event('building_changed');
    if(v.active && (!old.active||old.level!==v.level)) event('work_visible_since');
    if(old.active&&!v.active&&old.level===v.level) event('timer_disappeared');
  }
  return changes;
}

function economics(profile,base,samples) {
  const current=observations(profile,samples);
  check(current.length>0,'Falta la nueva lectura');
  const times=Object.fromEntries(resources.map(r=>[r,base.knownAt]));
  const observed=new Set(), rates=new Map(), transit={};
  for(const {report} of samples) {
    const r=material(report.label);
    observed.add(r);
    times[r]=clockUTC(report.clock);
    transit[r]=amount(report.transit);
    for(const [cityId,,p,c] of report.rows) {
      const producing=profile.productionByCity[cityId].includes(r);
      const n=amount(p,true), used=r==='wine'?amount(c,true):0;
      check((producing?n!==null:n===null||n===0) && used!==null,'Tasa ausente o inesperada');
      rates.set(id(cityId,r),{production:n??0,consumption:used});
    }
  }
  const projections=project(profile,base,times).filter(x=>observed.has(x.resource));
  const {all,rows}=score(projections,current);
  const changes=[];
  const series=rows.map(row=>{
    const {cityId,resource,at,actual}=row;
    const prev=base.openings.find(o=>o.cityId===cityId&&o.resource===resource);
    const rate=rates.get(id(cityId,resource));
    const elapsed=(Date.parse(at)-Date.parse(prev.at))/1000;
    check(elapsed>0 && elapsed<=profile.ageLimitSeconds,'Intervalo sin base vigente');
    let changed=false;
    for(const k of ['production','consumption']) if(rate[k]!==prev[k]) {
      changed=true;
      changes.push({kind:k+'_changed',cityId,resource,before:prev[k],after:rate[k],from:prev.at,to:at});
    }
    const margin=Math.max(row.band.upper-row.units,row.units-row.band.lower);
    const tolerance=margin+(prev.production+prev.consumption)/60+1;
    const delta=actual-row.units;
    return {cityId,resource,from:prev.at,at,elapsed,opening:prev.units,actual,
      predicted:row.units,delta,margin,tolerance,outside:!row.inside,changed,...rate};
  });
  // Hipótesis diagnóstica, independiente de la banda de evaluación. Comprobar
  // si el stock parece reflejar producción y todavía no el consumo proporcional.
  const wine=series.filter(s=>s.resource==='wine' && !s.changed && s.consumption>0 &&
    s.opening>0 && s.elapsed>=180 && s.elapsed<3600 && s.predicted>0);
  const flat=wine.filter(s=>!s.production && s.actual===s.opening);
  const common=flat.length>=3 && flat.length>=0.75*wine.filter(s=>!s.production).length;
  for(const s of series) {
    const timing=common && wine.includes(s) &&
      Math.abs(s.actual-s.opening-s.production*s.elapsed/3600)<=1+s.production/60;
    s.signal=s.changed?'rate_change':timing?'wine_timing':!s.outside?'within':
      Math.abs(s.delta)<=s.tolerance?'timing_sensitive':'unexplained';
  }
  return {all,series,changes,transit,flatWine:flat.length,common};
}

const visibleTrips=fleet=>fleet?[...fleet.movements,...(fleet.loading??[])]:[];
const routeMatch=(a,b)=>a.originId===b.originId&&a.destinationId===b.destinationId&&same(a.cargo,b.cargo);
function classifyTrips(fleet,eco,ledger,prior,issues) {
  if(!fleet) return [];
  if(fleet.unclassified||fleet.otherPhases) issues.add('unclassified_ships');
  if(fleet.loading?.length)issues.add('loading_in_progress');
  for(const [r,n] of Object.entries(eco.transit))
    if(n!==(fleet.totals[r]??0)+(fleet.loadingTotals?.[r]??0))issues.add('transit_mismatch');
  const sums=new Map(),previous=visibleTrips(prior.fleet);
  for(const m of fleet.movements) for(const [r,n] of Object.entries(m.cargo)) {
    const k=id(m.originId,r);
    sums.set(k,(sums.get(k)??0)+n);
  }
  return fleet.movements.map(m=>{
    const old=ledger.movements.find(v=>v.movementId===m.movementId);
    const last=previous.find(v=>v.movementId===m.movementId);
    const linked=ledger.cases.some(c=>c.kind==='attempt' && c.routes.some(r=>routeMatch(r,m))
      && (c.status!=='linked'||c.movementId===m.movementId));
    const covered=Object.keys(m.cargo).map(r=>{
      const s=eco.series.find(v=>v.cityId===m.originId && v.resource===r);
      const expected=sums.get(id(m.originId,r));
      const compatible=s && !s.changed && s.from<fleet.at && s.at>=fleet.at &&
        s.delta < -s.tolerance && Math.abs(s.delta+expected)<=s.tolerance &&
        eco.transit[r]===fleet.totals[r];
      return {resource:r,compatible:!!compatible,residual:s?s.delta+expected:null};
    });
    let status;
    if((old && (old.conflicts.length || old.receipt || !old.routes.some(r=>routeMatch(r,m)))) ||
       (last && !routeMatch(last,m))) status='conflict';
    else if(!old && last?.loadingUntil) status='seen_loading';
    else if(old||last) status='known';
    else if(linked) status='possible_attempt';
    else if(ledger.movements.some(v=>!v.receipt && v.routes.some(r=>routeMatch(r,m))) ||
      previous.some(v=>routeMatch(v,m))) status='ambiguous';
    else if(covered.every(c=>c.compatible) && !issues.size) status='outside_likely';
    else status='unattributed';
    return {...m,status,covered};
  });
}

// Si un viaje entero cabe entre dos visitas, su destino puede estar en el
// historial aunque la flota esté vacía. Exigir los dos extremos y no usar un
// mismo cambio de saldo para justificar dos llegadas.
function completedBetween(events,eco,ledger,prior,issues) {
  const arrivals=events.filter(e=>e.kind==='arrival');
  const endpoints=arrivals.flatMap(a=>Object.keys(a.cargo)
    .flatMap(r=>[id(a.originId,r),id(a.destinationId,r)]));
  for(const a of arrivals) {
    const known=a.candidates.length || ledger.cases.some(c=>c.routes.some(r=>routeMatch(r,a))) ||
      visibleTrips(prior.fleet).some(m=>routeMatch(m,a));
    if(known || issues.size)continue;
    const fit=(cityId,r,n)=>{
      const s=eco.series.find(v=>v.cityId===cityId && v.resource===r);
      return endpoints.filter(k=>k===id(cityId,r)).length===1 && s && !s.changed &&
        s.from<a.minute && Date.parse(a.minute)+60000<=Date.parse(s.at) &&
        Math.abs(s.delta)>s.tolerance && Math.abs(s.delta-n)<=s.tolerance;
    };
    if(Object.entries(a.cargo).every(([r,n])=>fit(a.originId,r,-n)&&fit(a.destinationId,r,n)))
      a.status='outside_likely';
  }
}

// Un aviso narra una llegada o una finalización. No fecha la orden original.
function advisorView(profile,frame,reference,ledger,issues) {
  const at=clockUTC(frame.clock),zone=frame.clock.split(' ').at(-1);
  const events=[],ids=new Set();
  let older=0;
  check(Array.isArray(frame.rows),'Faltan avisos');
  for(const line of frame.rows) {
    // La misma fila puede aparecer con «0:07» o «00:07». Unificar su huella.
    const value=clean(line).replace(/(\d\d\.\d\d\.\d{4} )(\d):/,(_,day,hour)=>day+'0'+hour+':');
    const stamp=/(\d\d\.\d\d\.\d{4} \d\d:\d\d) /.exec(value);
    if(!stamp){issues.add('unknown_advisor_row');continue;}
    const minute=clockUTC(stamp[1]+':00 '+zone);
    check(minute<=at,'Aviso futuro');
    if(Date.parse(minute)+60000<=Date.parse(reference)){older++;continue;}
    const fingerprint=digest(value);
    if(ids.has(fingerprint)){issues.add('duplicate_advisor_row');continue;}
    ids.add(fingerprint);
    if(minute<=reference) {issues.add('minute_overlap');continue;}
    if(value.includes('Tu flota mercante de ')) {
      const a=arrivalRow(fingerprint,value,zone);
      const route={originId:city(profile,a.origin),destinationId:city(profile,a.destination),cargo:cargoOf(a.labels)};
      const due=ledger.movements.filter(m=>!m.receipt && !m.conflicts.length && m.routes.some(r=>routeMatch(r,route)));
      events.push({kind:'arrival',minute,...route,candidates:due.map(v=>v.movementId)});
    } else if(value.includes('ha sido ampliado al nivel')) {
      const m=/^Producción (.+?) \d\d\.\d\d\.\d{4} \d\d:\d\d ¡Tu edificio (.+?) ha sido ampliado al nivel (\d+)!$/.exec(value);
      if(!m){issues.add('unknown_advisor_row');continue;}
      events.push({kind:'completed',minute,cityId:city(profile,m[1]),building:m[2],level:amount(m[3])});
    } else if(/^Mercancías .+? \d\d\.\d\d\.\d{4} \d\d:\d\d (?:Tu tesorero recibe de buena gana la bonificación diaria de oro|Tu ciudad ha recibido [\d. ]+ por la bonificación diar[ií]a del nivel \d+\.)/.test(value)) {
      // El icono del material puede faltar en el texto. No inferir el recurso.
      events.push({kind:'daily_bonus',minute});
    } else if(/ha atacado y saqueado/.test(value)) events.push({kind:'raid',minute});
    else issues.add('unknown_advisor_row');
  }
  return {at,older,events};
}

// Los paneles auxiliares son opcionales. Su ausencia se conserva en el resultado.
export function detect(profile,base,input,recordedAt) {
  const {ledger,prior={}}=base;
  const {observed,fleet,advisor,buildings,census}=input;
  check(same(profile.account,base.account) && same(profile.binding,base.binding) &&
    ledger.worldId===profile.account.worldId && ledger.accountId===profile.account.accountId &&
    ledger.knownAt===utc(base.knownAt) && utc(recordedAt)>base.knownAt,'Corte ajeno o inválido');
  for(const reference of Object.values(prior))
    check(utc(reference.at)<=base.knownAt,'Referencia de otra fecha');
  check(observed?.v===1 && Array.isArray(observed.samples),'Falta entrega económica');
  const times=[];
  for(const frame of [observed,fleet,advisor,buildings,census].filter(Boolean)) {
    check(same(frame.scope,profile.binding),'Cuenta incorrecta');
    const clocks=frame===observed?frame.samples.map(s=>s.report.clock):[frame.report?.clock??frame.clock];
    for(const clock of clocks) {
      const t=clockUTC(clock);
      check(t>base.knownAt&&t<=recordedAt,'Lectura anterior o futura');
      times.push(t);
    }
  }
  const eco=economics(profile,base,observed.samples),issues=new Set();
  if(ledger.pendingSessions.length) issues.add('declared_session');
  if(ledger.cases.some(c=>c.status!=='linked')) issues.add('open_case');
  if(ledger.movements.some(m=>m.conflicts.length)||ledger.orphanRefs?.length) issues.add('known_conflict');
  // El saldo proyectado omite efectos sin hora de aplicación fiable. No usar
  // la diferencia como evidencia de otra orden si ya hay efectos sin cubrir.
  for(const e of ledger.effects??[]) {
    const opening=base.openings.find(o=>o.cityId===e.cityId&&o.resource===e.resource);
    if(!opening||(e.at??e.by)>opening.at) issues.add('uncovered_effect');
  }
  const refs={};
  if(census) refs.census={at:clockUTC(census.clock),rows:staffing(profile,census.rows)};
  if(buildings) refs.buildings={at:clockUTC(buildings.clock),rows:structures(profile,buildings.buildings)};
  if(fleet) refs.fleet=inspectFleet(profile,fleet);
  const previous=prior.advisor?.at??base.advisorSince??base.openings.map(o=>o.at).sort().at(-1);
  check(utc(previous)<=base.knownAt,'Referencia de avisos futura');
  if(advisor) refs.advisor=advisorView(profile,advisor,previous,ledger,issues);
  const events=refs.advisor?.events??[];
  const changes=[...eco.changes,...compareReference(refs,prior)];
  if(events.some(e=>e.kind==='arrival'&&visibleTrips(refs.fleet).some(m=>routeMatch(e,m))))
    issues.add('overlapping_trip');
  const trips=classifyTrips(refs.fleet,eco,ledger,prior,issues);
  completedBetween(events,eco,ledger,prior,issues);
  const missing=['fleet','advisor','buildings','census'].filter(k=>!refs[k]);
  if(eco.series.length<base.openings.length) missing.push('materials');
  const claimed=new Set(trips.flatMap(m=>m.covered.filter(c=>c.compatible).map(c=>id(m.originId,c.resource))));
  for(const a of events.filter(v=>v.status==='outside_likely'))
    for(const r of Object.keys(a.cargo))for(const k of [a.originId,a.destinationId])claimed.add(id(k,r));
  const unexplained=eco.series.filter(s=>s.signal==='unexplained'&&!claimed.has(id(s.cityId,s.resource)));
  // El saldo puede haberse recuperado por producción mientras el servicio
  // sigue a cero. La tasa por sí sola no dice por qué dejó de servirse vino.
  const stopped=eco.changes.filter(c=>c.kind==='consumption_changed' && c.before>0 && c.after===0);
  const next=new Set();
  if(!fleet && (unexplained.length || Object.values(eco.transit).some(n=>n>0))) next.add('merchant');
  if(!advisor && (unexplained.length || trips.length)) next.add('cities');
  if(!census && (stopped.length || eco.changes.some(v=>v.kind==='production_changed'))) next.add('citizens');
  if(!buildings && unexplained.some(s=>s.delta<0)) next.add('buildings');
  if(eco.common || eco.changes.some(v=>v.kind==='consumption_changed')) next.add('material:wine');
  for(const m of trips) for(const c of m.covered) if(!c.compatible)next.add('material:'+c.resource);
  const reviewTrips=next.has('merchant') || trips.some(t=>t.status!=='known') || events.some(e=>e.kind==='arrival') ||
    issues.has('loading_in_progress') || issues.has('transit_mismatch') || issues.has('unclassified_ships') || issues.has('open_case') ||
    issues.has('known_conflict') || issues.has('uncovered_effect') || issues.has('declared_session');
  if(reviewTrips)next.add('cities');
  const likely=[...trips,...events].filter(t=>t.status==='outside_likely');
  const verdict=likely.length?'outside_likely':issues.size||trips.some(t=>t.status!=='known')||
    unexplained.length||changes.length||events.length?'review':missing.length?'partial':'no_positive_evidence';
  const brief={estado:verdict,autor:null,saldos:eco.series.length,
    fueraDeMargen:eco.all.count-eco.all.inside,pendientes:unexplained.length,
    transportesNuevos:likely.length,cambios:changes.length,avisosNuevos:events.length,
    revisarEnvios:reviewTrips,siguiente:[...next]};
  // Vista descriptiva. Un mismo transporte puede aparecer en dos paneles.
  if(refs.fleet) {
    brief.enMarcha=trips.length;
    brief.enCarga=refs.fleet.loading?.length??0;
  }
  if(advisor)brief.llegadas=events.filter(e=>e.kind==='arrival').length;
  if(stopped.length)brief.tabernasEnCero=stopped.length;
  if(refs.buildings && prior.buildings)brief.obrasRecienVisibles=changes.filter(c=>c.kind==='work_visible_since').length;
  if(eco.common)brief.vinoSinVariacion=eco.flatWine;
  if(missing.length)brief.sinVer=missing;
  return {version:1,knownAt:base.knownAt,at:times.sort().at(-1),brief,issues:[...issues],
    refs,changes,trips,eco};
}
