import {readFileSync} from 'node:fs';
import {isDeepStrictEqual as same} from 'node:util';
import {key,transaction} from './observations.mjs';
import {gods,validateShrine,worshipAt} from './shrine.mjs';
import {utc} from './wine.mjs';

const schema=readFileSync(new URL('./shrine.sql',import.meta.url),'utf8');
const who=account=>[key(account.worldId),key(account.accountId)];
const assert=(ok,why)=>{if(!ok)throw Error(why);};

export function shrineJournal(db) {
  function capture(profile,scope,rows,recordedAt) {
    assert(profile.binding&&same(profile.binding,scope),'Cuenta incorrecta');
    assert(Array.isArray(rows)&&rows.length,'Lote vacío');
    return transaction(db,()=>{
      db.exec(schema);
      const put=db.prepare('INSERT INTO shrine_readings VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING');
      const get=db.prepare('SELECT payload FROM shrine_readings WHERE world_id=? AND account_id=? AND observed_at=?');
      let inserted=0;
      for(const row of rows) {
        validateShrine(row);
        assert(profile.cityIds.includes(key(row.cityId)),'Ciudad ajena');
        assert(utc(recordedAt)>=row.observedAt,'Registro prematuro');
        const id=[...who(profile.account),row.observedAt];
        const raw=JSON.stringify(row);
        assert(same(JSON.parse(raw),row),'Datos no serializables');
        if(put.run(...id,recordedAt,raw).changes)inserted++;
        else assert(same(JSON.parse(get.get(...id).payload),row),'Colisión de evidencia');
      }
      return {inserted,duplicates:rows.length-inserted};
    },true);
  }

  function outlook(account,knownAt,targetAt=knownAt) {
    assert(utc(targetAt)>=utc(knownAt),'Corte posterior al objetivo');
    if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='shrine_readings'").get())return null;
    const history=db.prepare('SELECT payload FROM shrine_readings WHERE world_id=? AND account_id=? AND recorded_at<=? ORDER BY observed_at DESC')
      .iterate(...who(account),knownAt);
    let last,prior;
    const changes={};
    for(const entry of history) {
      const row=JSON.parse(entry.payload);
      validateShrine(row);
      last??=row;
      // Una captura posterior con los mismos valores conserva la fecha de
      // la última transición. No inventa una nueva donación en cada lectura.
      for(const k of Object.keys(gods)) {
        const newer=prior?.readings[k];
        if(newer&&newer.worship!==row.readings[k].worship)changes[k]??=prior.observedAt;
        if(row.readings[k].donation)changes[k]??=row.readings[k].donation.through;
      }
      prior=row;
      if(Object.keys(changes).length===Object.keys(gods).length)break;
    }
    if(!last)return null;
    const {observedAt,level,cityId,favor}=last;
    const resources={};
    for(const [k,god] of Object.entries(gods)) {
      resources[k]={god,changedBy:changes[k]??null,...worshipAt({...last.readings[k],observedAt},targetAt)};
    }
    const checkBy=Object.values(resources).filter(r=>r.worship>0)
      .map(r=>r.grace?.earliest??knownAt).sort()[0]??null;
    return {observedAt,level,cityId,favor,targetAt,resources,checkBy};
  }
  return {capture,outlook};
}

// Solo se aplica a una explotación que produzca el recurso en cuestión.
// Tras un cambio, el nuevo saldo y la tasa deben provenir del mismo corte.
export function shrineLimit(shrine,resource,readingAt) {
  const state=shrine?.resources[resource];
  if(!state)return {};
  if(state.changedBy&&readingAt<state.changedBy)return {reason:'refresh_after_donation'};
  if(!state.worship)return {};
  if(!state.grace)return {reason:'unknown_shrine_timer'};
  return {until:state.grace.earliest};
}

export function pendingResources(profile,readings,shrine,knownAt) {
  if(!shrine)return [];
  return Object.keys(gods).filter(resource=>profile.cityIds.some(cityId=>{
    if(!profile.productionByCity?.[cityId]?.includes(resource))return false;
    const state=shrine.resources[resource];
    if(!state.changedBy&&!state.worship)return false;
    const rate=state.changedBy?readings.latest({...profile.account,cityId},'production_per_hour.'+resource,knownAt):null;
    const limit=shrineLimit(shrine,resource,rate?.status==='observed'?rate.observedAt:'');
    return !!limit.reason||(limit.until!=null&&limit.until<=knownAt);
  }));
}
