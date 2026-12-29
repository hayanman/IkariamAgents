// Apéndice privado del historial. Una previsión y un fallo nunca son movimientos.
import {readFileSync} from 'node:fs';
import {isDeepStrictEqual as same} from 'node:util';
import {key,transaction} from './observations.mjs';
import {adjustments} from './shipment-events.mjs';
import {watchHistory} from './watch-log.mjs';
import {assessRoute,validateRoute,nextDeparture,watchTavern,INCIDENT_MODEL} from './incidents.mjs';
import {empireReader} from './empire.mjs';
import {productionAt} from './production.mjs';
import {shrineJournal,shrineLimit} from './shrine-log.mjs';
import {utc} from './wine.mjs';

const schema=readFileSync(new URL('./incidents.sql',import.meta.url),'utf8');
const enabled=db=>!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='incident_frames'").get();
const who=account=>[key(account.worldId),key(account.accountId)];
const assert=(ok,why)=>{if(!ok)throw Error(why);};
const natural=n=>Number.isSafeInteger(n)&&n>=0;

function subjectOf(profile,kind,item) {
  const {observedAt}=item;
  utc(observedAt);
  const city=id=>assert(profile.cityIds.includes(key(id)),'Ciudad ajena');
  if(kind==='routes') {
    const slots=new Set();
    for(const r of item.routes) {
      validateRoute(r);city(r.originId);city(r.destinationId);
      assert(!slots.has(r.slot),'Ranura repetida');
      slots.add(r.slot);
    }
    return 'all';
  }
  if(kind==='benchmark') {
    assert(natural(item.count)&&item.count>0&&natural(item.inside)&&item.inside<=item.count&&
      natural(item.actual)&&Number.isFinite(item.absolute)&&item.absolute>=0&&
      Number.isFinite(item.expected)&&Math.abs(item.expected-item.actual)<=item.absolute+0.01,
      'Control agregado incoherente');
    return key(item.runId);
  }
  if(kind==='failure') {
    city(item.originId);
    assert(utc(item.minuteUTC)<=observedAt,'Aviso futuro');
    return key(item.evidenceId);
  }
  if(kind==='prediction') {
    assert(item.result.model===INCIDENT_MODEL&&item.result.knownAt===observedAt,'Predicción sin corte');
    city(item.result.originId);city(item.result.destinationId);
    return key(item.result.slot);
  }
  city(item.cityId);
  if(kind==='production') {
    productionAt(item,observedAt);
    return JSON.stringify([item.cityId,item.resource]);
  }
  assert(kind==='tavern'&&natural(item.level)&&natural(item.selectedPerHour)&&
    (item.level===0)===(item.selectedPerHour===0),'Servicio incoherente');
  return item.cityId;
}

export function incidentJournal(db,readings,shipments) {
  function capture(profile,scope,frames,recordedAt) {
    assert(profile.binding&&same(profile.binding,scope),'Cuenta incorrecta');
    assert(Array.isArray(frames)&&frames.length,'Lote vacío');
    return transaction(db,()=>{
      db.exec(schema);
      const put=db.prepare('INSERT INTO incident_frames VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING');
      const get=db.prepare('SELECT payload FROM incident_frames WHERE world_id=? AND account_id=? AND kind=? AND subject=? AND observed_at=?');
      let inserted=0;
      for(const {kind,item} of frames) {
        const subject=subjectOf(profile,kind,item);
        assert(utc(recordedAt)>=item.observedAt,'Registro prematuro');
        const id=[...who(profile.account),kind,subject,item.observedAt];
        const raw=JSON.stringify(item);
        assert(same(JSON.parse(raw),item),'Datos no serializables');
        if(put.run(...id,recordedAt,raw).changes)inserted++;
        else assert(same(JSON.parse(get.get(...id).payload),item),'Colisión de evidencia');
      }
      return {inserted,duplicates:frames.length-inserted};
    },true);
  }
  function latest(account,kind,subject,knownAt) {
    if(!enabled(db))return null;
    const row=db.prepare('SELECT payload FROM incident_frames WHERE world_id=? AND account_id=? AND kind=? AND subject=? AND recorded_at<=? ORDER BY observed_at DESC LIMIT 1')
      .get(...who(account),key(kind),key(subject),utc(knownAt));
    return row?JSON.parse(row.payload):null;
  }
  function forecast(profile,knownAt,options={},timeline) {
    utc(knownAt);
    return transaction(db,()=>{
      const {account,ageLimitSeconds}=profile;
      const config=latest(account,'routes','all',knownAt);
      const review=reason=>({status:'review',reason});
      if(!config)return review('no_schedule');
      const shrine=shrineJournal(db).outlook(account,knownAt);
      const report=shipments.review(account,knownAt);
      const pending=watchHistory(db,account,knownAt).pending.some(p=>p.shipments);
      const recent=(at,until)=>Date.parse(until)-Date.parse(at)<=ageLimitSeconds*1000;
      const routes=config.routes.map(r=>{
        const {originId:cityId,resource,slot}=r;
        const blocked=reason=>({slot,...review(reason)});
        const next=nextDeparture(r.hour,knownAt);
        if(!next.at)return blocked(next.reason);
        if(!recent(config.observedAt,knownAt)||report.sessions.some(t=>t>=config.observedAt))
          return blocked('refresh_schedule');
        const city={...account,cityId};
        const read=path=>readings.latest(city,path,knownAt);
        const stock=read('stocks.'+resource);
        if(stock.status!=='observed')return blocked(stock.status);
        const reading={...city,resource,...stock};
        const ledger=adjustments(report,reading);
        if(pending||ledger.issues.length)return blocked('check_shipments');
        const producers=profile.productionByCity?.[cityId];
        if(!Array.isArray(producers))return blocked('production_unknown');
        const flow=path=>{
          const field=read(path);
          return field.status==='observed'&&field.observedAt===stock.observedAt?field.units:null;
        };
        const productionPerHour=producers.includes(resource)?flow('production_per_hour.'+resource):0;
        const blessing=producers.includes(resource)?shrineLimit(shrine,resource,stock.observedAt):{};
        if(blessing.reason)return blocked(blessing.reason);
        const consumptionPerHour=resource==='wine'?flow('wine_consumption_per_hour'):0;
        const limit=read('capacity.'+resource);
        const capacity=limit.status==='observed'&&recent(limit.observedAt,next.at)?limit.units:null;
        const tavern=resource==='wine'?latest(account,'tavern',cityId,knownAt):null;
        const selectedPerHour=tavern&&recent(tavern.observedAt,next.at)?tavern.selectedPerHour:null;
        const breakdown=latest(account,'production',JSON.stringify([cityId,resource]),knownAt);
        const terms=options[slot]??{};
        const conditions={...terms.conditions};
        if(timeline) {
          const {availableShips,perShip}=timeline.at((Date.parse(next.at)-Date.parse(knownAt))/1000);
          Object.assign(conditions,{availableShips,perShip});
        }
        const expiry=[...Object.values(breakdown?.expires??{}),terms.rateUntil,blessing.until]
          .filter(t=>t!=null).map(utc).sort()[0];
        if(breakdown&&breakdown.observedAt>=stock.observedAt&&breakdown.productionPerHour!==productionPerHour)
          return blocked('production_changed');
        const result=assessRoute({route:r,knownAt,reading,productionPerHour,consumptionPerHour,
          capacity,selectedPerHour,changes:ledger.changes,maxAgeMinutes:Math.floor(ageLimitSeconds/60),
          rateUntil:expiry,desiredPerHour:terms.desiredPerHour,protectHours:terms.protectHours,
          bufferHours:terms.bufferHours,leadMinutes:terms.leadMinutes,minimum:terms.minimum,
          committed:terms.committed,conditions,policy:terms.policy});
        // Un mismo saldo o una misma flota no se ofrecen a dos salidas.
        if(config.routes.length>1&&result.status==='covered') {
          result.status='review';result.checkBy=knownAt;result.reasons.push('shared_fleet');
        }
        return {...result,readingAt:stock.observedAt,configAt:config.observedAt};
      });
      return {status:'advisory',knownAt,routes};
    });
  }
  function taverns(profile,knownAt,options={}) {
    utc(knownAt);
    return transaction(db,()=>{
      const {account,cityIds,productionByCity,ageLimitSeconds}=profile;
      const validFrom=new Date(Date.parse(knownAt)-ageLimitSeconds*1000)
        .toISOString().replace('.000Z','Z');
      const snapshot=empireReader(db).read({account,cityIds,productionByCity,knownAt,validFrom});
      const book=shipments.review(account,knownAt);
      const unresolved=watchHistory(db,account,knownAt).pending.some(p=>p.shipments);
      const schedule=latest(account,'routes','all',knownAt);
      const shrine=shrineJournal(db).outlook(account,knownAt);
      return cityIds.map(cityId=>{
        const blocked=reason=>({cityId,status:'review',reason,checkBy:knownAt});
        const producers=productionByCity[cityId];
        if(!Array.isArray(producers))return blocked('production_unknown');
        const pick=field=>snapshot.fields.find(f=>f.cityId===cityId&&f.field===field&&
          (field==='wine.consumption'||f.resource==='wine'));
        const stock=pick('resource.stock'),consumption=pick('wine.consumption');
        const production=producers.includes('wine')?pick('resource.production'):null;
        if(producers.includes('wine')&&!production)return blocked('missing_rate');
        if([stock,consumption,...(production?[production]:[])].some(f=>f?.status!=='observed'||
            f.observedAt!==stock.observedAt))return blocked('refresh_wine');
        const observedAt=stock.observedAt;
        const blessing=production?shrineLimit(shrine,'wine',observedAt):{};
        if(blessing.reason)return blocked(blessing.reason);
        const events=adjustments(book,{cityId,resource:'wine',observedAt});
        if(unresolved||events.issues.length||events.changes.length)return blocked('check_shipments');
        const setting=latest(account,'tavern',cityId,knownAt);
        const selectedPerHour=setting&&setting.observedAt>=validFrom?setting.selectedPerHour:null;
        const breakdown=latest(account,'production',JSON.stringify([cityId,'wine']),knownAt);
        if(breakdown&&breakdown.observedAt>=observedAt&&breakdown.productionPerHour!==production?.value)
          return blocked('production_changed');
        const terms=options[cityId]??{};
        const stops=[...Object.values(breakdown?.expires??{}),terms.rateUntil,blessing.until].filter(x=>x!=null);
        // Una salida configurada acota el tramo pasivo aunque termine fallando.
        // No se suma una llegada futura en el destino.
        for(const r of schedule?.routes??[]) {
          if(r.resource!=='wine'||r.originId!==cityId)continue;
          const next=nextDeparture(r.hour,observedAt);
          if(!next.at||next.at<=knownAt)return blocked('check_route');
          stops.push(next.at);
        }
        return {cityId,observedAt,...watchTavern({knownAt,observedAt,units:stock.value,
          productionPerHour:production?.value??0,consumptionPerHour:consumption.value,selectedPerHour,
          desiredPerHour:terms.desiredPerHour,bufferHours:terms.bufferHours,leadMinutes:terms.leadMinutes,
          maxAgeMinutes:Math.floor(ageLimitSeconds/60),rateUntil:stops.map(utc).sort()[0]})};
      });
    });
  }
  return {capture,latest,forecast,taverns};
}
