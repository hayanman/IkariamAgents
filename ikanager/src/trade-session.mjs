// Adaptador de solo lectura para la copia privada de H1.5.9.1.
import {isDeepStrictEqual as same} from 'node:util';
import {resources} from './catalog.mjs';
import {observations,transaction} from './observations.mjs';
import {shipmentLog} from './shipment-log.mjs';
import {adjustments} from './shipment-events.mjs';
import {watchHistory} from './watch-log.mjs';
import {incidentJournal} from './incident-log.mjs';
import {nextDeparture} from './incidents.mjs';
import {shrineJournal,shrineLimit} from './shrine-log.mjs';
import {simulateStock} from './temporal.mjs';
import {bounds} from './uncertainty.mjs';
import {utc} from './wine.mjs';
import {add,check,series,tradeBalance,units} from './trade-balance.mjs';
import {dailyWinePlan,matchTrade,routeScenarios} from './trade-plan.mjs';
import {constructionJobs,constructionReport} from './construction.mjs';
import {multiTripPlan} from './multi-trip.mjs';
import {duration,positive} from './voyage-calendar.mjs';
import {fleetTimeline} from './merchant-fleet.mjs';

const ms=t=>Date.parse(utc(t));
const blocked=reason=>({blocked:reason});
const only=(o,keys)=>check(o&&Object.getPrototypeOf(o)===Object.prototype&&
  Object.keys(o).every(k=>keys.includes(k)),'Opción desconocida');

function settings(profile,options) {
  only(options,['account','islandByCity','horizonMinutes','bufferMinutes','policies','jobs','fleet','lanes',
    'mode','upgrades','multiTrip']);
  check(same(profile.account,options.account),'Cuenta ajena al escenario');
  only(options.islandByCity,profile.cityIds);
  check(profile.cityIds.every(id=>Object.hasOwn(options.islandByCity,id)),'Faltan islas');
  only(options.policies??{},profile.cityIds);
  for(const p of Object.values(options.policies??{})) {
    only(p,['floor','held','desiredWinePerHour','tavernPriority']);
    for(const table of [p.floor,p.held])if(table!==undefined) {
      only(table,resources);
      for(const value of Object.values(table))units(value);
    }
  }
  for(const job of options.jobs??[])only(job,['cityId','id','kind','costs','dueMinutes','priority','resourcePriorities']);
  if(options.multiTrip!==undefined) {
    only(options.multiTrip,['ports','modeChanges','productionStepSeconds','routeBusySeconds','batchShips']);
    for(const lane of options.lanes??[])check(lane.ownership===undefined||lane.ownership==='own',
      'La sesión solo admite trayectos entre ciudades del perfil');
    if(options.multiTrip.routeBusySeconds!==undefined)
      for(const value of Object.values(options.multiTrip.routeBusySeconds))check(units(value)>0,'Reserva inválida');
  } else for(const lane of options.lanes??[])only(lane,['from','to','minutes','open','limit']);
}

// Si la ruta comercial coincide con un trayecto medido entre ciudades
// propias, su reserva termina al entregar. Sin datos se protege el horizonte.
function routeHold(options,route,start,horizon,timeline) {
  const {multiTrip,lanes=[]}=options;
  const {slot,originId,destinationId}=route;
  const observed=multiTrip.routeBusySeconds?.[slot];
  const l=lanes.find(l=>l.open&&l.from===originId&&l.to===destinationId);
  const rate=multiTrip.ports?.[originId]?.loadPerMinute;
  const loaded=rate===undefined?null:add(start,duration(route.units,positive(rate)));
  const end=observed?add(start,observed):l&&loaded!==null?
    add(loaded,positive(l.outboundSeconds)):horizon*60+1;
  return {slot,from:originId,to:destinationId,start,end,loadEnd:Math.min(loaded??end,end),
    ships:Math.ceil(route.units/timeline.at(start).perShip)};
}

// La consulta de incidencias usa su propia transacción. Al abrir el archivo
// en modo de solo lectura, se verifica que no haya cambiado entre consultas.
export function planSession(db,profile,knownAt,options) {
  settings(profile,options);
  const now=ms(knownAt),horizon=options.horizonMinutes??1440;
  const maxAge=Math.min(86400,units(profile.ageLimitSeconds))*1000;
  const fresh=t=>ms(t)<=now&&now-ms(t)<maxAge;
  const timeline=options.fleet?fleetTimeline(options.fleet,knownAt):null;
  if(timeline?.dynamic)check(fresh(options.fleet.observedAt),'Actualizar la lectura de mercantes');
  check(!options.multiTrip||timeline,'Falta flota para el calendario');
  const {account,cityIds}=profile;
  const readings=observations(db),shipments=shipmentLog(db);
  const journal=incidentJournal(db,readings,shipments);
  const version=()=>db.prepare('PRAGMA data_version').get().data_version;
  const first=version(),outlook=journal.forecast(profile,knownAt,{},timeline);
  return transaction(db,()=>{
    const schedule=journal.latest(account,'routes','all',knownAt);
    const book=shipments.review(account,knownAt);
    const history=watchHistory(db,account,knownAt);
    const pending=history.pending.some(p=>p.shipments);
    const upgrades=constructionJobs(profile,knownAt,options.upgrades,history.prior.buildings);
    const shrine=shrineJournal(db).outlook(account,knownAt);
    const warnings=[],outgoing=new Map(),incoming=new Set();
    if(!schedule||!fresh(schedule.observedAt)||book.sessions.some(t=>t>=schedule.observedAt))
      warnings.push('refresh_schedule');
    if(pending||book.pendingSessions?.length)warnings.push('check_shipments');
    const active=[],holds=[];
    const multi=options.multiTrip;
    if(multi?.routeBusySeconds)only(multi.routeBusySeconds,(schedule?.routes??[]).map(r=>r.slot));
    for(const r of schedule?.routes??[]) {
      const next=nextDeparture(r.hour,knownAt);
      if(!next.at||!r.validThrough||next.at>r.validThrough||next.at<=schedule.observedAt||
          nextDeparture(r.hour,schedule.observedAt).at!==next.at) {
        warnings.push('check_route_'+r.slot);
        continue;
      }
      if(ms(next.at)>now+horizon*60000)continue;
      active.push(r.slot);
      const k=series(r.originId,r.resource);
      outgoing.set(k,add(outgoing.get(k)??0,r.units));
      incoming.add(series(r.destinationId,r.resource));
      if(multi) {
        const start=(ms(next.at)-now)/1000;
        // Incluso si se pronostica un fallo de stock, se protege la ruta.
        holds.push(routeHold(options,r,start,horizon,timeline));
      }
    }
    const cities=cityIds.map(cityId=>{
      const profileResources=profile.productionByCity[cityId];
      check(Array.isArray(profileResources)&&profileResources.length===2&&profileResources.includes('wood'),
        'Falta clasificar la producción');
      const specialty=profileResources.find(k=>k!=='wood');
      const policy=options.policies?.[cityId]??{};
      const city={...account,cityId},inventory={};
      const read=path=>readings.latest(city,path,knownAt);
      const service=journal.latest(account,'tavern',cityId,knownAt);
      const consumption=read('wine_consumption_per_hour');
      const tavern={actual:consumption.units,desired:policy.desiredWinePerHour,priority:policy.tavernPriority,
        selected:service&&fresh(service.observedAt)?service.selectedPerHour:null};

      function material(resource) {
        const stock=read('stocks.'+resource);
        if(stock.status!=='observed'||!fresh(stock.observedAt))return blocked('refresh_stock');
        const {observedAt}=stock;
        const producer=profileResources.includes(resource);
        const rate=producer?read('production_per_hour.'+resource):null;
        const isWine=resource==='wine';
        if([...(producer?[rate]:[]),...(isWine?[consumption]:[])]
          .some(x=>x.status!=='observed'||x.observedAt!==observedAt))return blocked('refresh_rate');
        const perHour=rate?.units??0,usage=isWine?consumption.units:0;
        const movements=adjustments(book,{cityId,resource,observedAt});
        if(pending||movements.issues.length)return blocked('check_shipments');
        const limit=producer?shrineLimit(shrine,resource,observedAt):{};
        if(limit.reason)return blocked(limit.reason);
        const item=producer?journal.latest(account,'production',series(cityId,resource),knownAt):null;
        if(item&&item.observedAt>=observedAt&&item.productionPerHour!==perHour)
          return blocked('production_changed');
        const ends=[limit.until,...Object.values(item?.expires??{})].filter(Boolean).map(ms);
        const until=Math.min(ms(observedAt)+maxAge,...ends);
        if(until<=now)return blocked('expired_rate');
        const cap=read('capacity.'+resource);
        const capacity=cap.status==='observed'&&fresh(cap.observedAt)?cap.units:null;
        if(capacity==null&&movements.changes.length)return blocked('refresh_after_movement');
        if(capacity!=null&&stock.units>capacity)return blocked('inconsistent_capacity');
        // Sin límite físico solo se descuenta el consumo neto. No se ofrece
        // producción acumulada desde la observación ni se garantiza espacio.
        const age=(now-ms(observedAt))/1000;
        let estimate=Math.max(0,stock.units-Math.max(0,usage-perHour)*age/3600);
        if(capacity!=null) {
          const result=simulateStock({reading:{...city,resource,...stock},knownAt,targetAt:knownAt,
            productionPerHour:perHour,consumptionPerHour:usage,capacity,
            changes:movements.changes,maxAgeMinutes:Math.floor(maxAge/60000)});
          if(result.status!=='estimated')return blocked(result.status);
          estimate=result.estimatedUnits;
        }
        const band=bounds(estimate,stock.units,capacity??stock.units,age);
        const k=series(cityId,resource);
        return {observedAt,stock:Math.floor(band.lower),upper:Math.ceil(band.upper),capacity,perHour,
          validMinutes:Math.floor((until-now)/60000),floor:policy.floor?.[resource],
          held:policy.held?.[resource],scheduled:outgoing.get(k)??0};
      }
      for(const resource of resources)inventory[resource]=material(resource);
      return {cityId,islandId:options.islandByCity[cityId],specialty,tavern,inventory};
    });
    const balance=tradeBalance({cities,horizonMinutes:horizon,bufferMinutes:options.bufferMinutes,
      mode:options.mode,jobs:[...(options.jobs??[]),...upgrades]});
    const routes=routeScenarios(balance,schedule?.routes??[],outlook.routes??[],active);
    // Una entrada programada no cubre la petición. Evitar enviar una segunda
    // carga por error mientras se decide si se mantiene la primera.
    const shared={knownAt,lanes:options.lanes,fleet:options.fleet,pendingDestinations:incoming,blocked:warnings.length>0};
    const plan=multi?multiTripPlan(balance,{...shared,holds,ports:multi.ports,
      modeChanges:multi.modeChanges,batchShips:multi.batchShips,
      productionStepSeconds:multi.productionStepSeconds}):matchTrade(balance,shared);
    check(first===version(),'La base cambió durante la consulta');
    return {knownAt,warnings,balance,routes,plan,maintenance:dailyWinePlan(balance),
      construction:constructionReport(upgrades,balance,plan,options.fleet)};
  });
}
