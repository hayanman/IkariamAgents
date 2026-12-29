// H1.5.7. Escritura conjunta de la observación económica y la revisión.
// La tabla de evidencias de transportes sigue siendo independiente.
import {readFileSync} from 'node:fs';
import {isDeepStrictEqual as same} from 'node:util';
import {utc} from './wine.mjs';
import {key,transaction} from './observations.mjs';
import {labels} from './readings.mjs';
import {clockUTC} from './visible-material.mjs';
import {createCollector} from './collector.mjs';
import {freezeEconomy} from './evaluation.mjs';
import {detect} from './silent.mjs';
import {shrineJournal,pendingResources} from './shrine-log.mjs';

const schema=readFileSync(new URL('./watch.sql',import.meta.url),'utf8');
const enabled=db=>!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='silent_scans'").get();
const who=account=>[key(account.worldId),key(account.accountId)];
const assert=(ok,why)=>{if(!ok) throw Error(why);};

// Se conserva el último censo y la última flota aunque una entrega posterior
// solo incluya un filtro. Un dictamen posterior nunca borra una duda previa.
export function watchHistory(db,account,knownAt) {
  const prior={},pending=[];
  utc(knownAt);
  if(!enabled(db))return {prior,pending};
  const rows=db.prepare(`SELECT s.observed_at, s.payload, r.recorded_at AS reviewed
    FROM silent_scans s LEFT JOIN silent_reviews r USING(world_id,account_id,observed_at)
    WHERE s.world_id=? AND s.account_id=? AND s.recorded_at<=?
    ORDER BY s.observed_at DESC`).iterate(...who(account),knownAt);
  let latest;
  for(const row of rows) {
    const s=JSON.parse(row.payload);
    assert(s.version===1 && s.at===row.observed_at,'Versión de detección desconocida');
    latest??=s;
    for(const k of ['census','buildings','fleet','advisor'])
      if(s.refs[k] && (!prior[k] || prior[k].at<s.refs[k].at))prior[k]=s.refs[k];
    if((!row.reviewed||row.reviewed>knownAt) && (s.brief.revisarEnvios ||
       ['review','outside_likely'].includes(s.brief.estado)))
      pending.push({at:s.at,shipments:s.brief.revisarEnvios});
  }
  return {prior,pending,latest};
}

export function watchJournal(db,readings,shipments,empire) {
  function prepare(profile,knownAt) {
    const {account,cityIds,productionByCity,ageLimitSeconds,binding}=profile;
    const shrine=shrineJournal(db).outlook(account,knownAt);
    const affected=pendingResources(profile,readings,shrine,knownAt);
    assert(!affected.length,'Renovar santuario y producción de '+affected.join(', '));
    const validFrom=new Date(Date.parse(utc(knownAt))-ageLimitSeconds*1000)
      .toISOString().replace('.000Z','Z');
    const snapshot=empire.read({account,cityIds,productionByCity,knownAt,validFrom});
    return {account,binding,knownAt,openings:freezeEconomy(profile,snapshot),
      ledger:shipments.review(account,knownAt),prior:watchHistory(db,account,knownAt).prior};
  }

  function record(profile,knownAt,input,recordedAt) {
    const base=prepare(profile,knownAt);
    const result=detect(profile,base,input,recordedAt);
    let inserted=0;
    const finish=()=>{
      // Si una orden o un aviso ha entrado al libro durante la inspección,
      // hay que reconstruir la comparación antes de atribuir el cambio.
      assert(shipments.review(profile.account,recordedAt).evidenceCount===base.ledger.evidenceCount,
        'Cambió el registro de envíos durante la lectura');
      db.exec(schema);
      const identity=[...who(profile.account),result.at];
      const prior=db.prepare('SELECT payload FROM silent_scans WHERE world_id=? AND account_id=? AND observed_at=?')
        .get(...identity);
      if(prior) {
        assert(same(JSON.parse(prior.payload),result),'Colisión de revisión');
        return;
      }
      const last=db.prepare('SELECT max(recorded_at) AS t FROM silent_scans WHERE world_id=? AND account_id=?')
        .get(...who(profile.account));
      assert(!last.t||last.t<=knownAt,'Otra lectura avanzó la base');
      inserted=db.prepare('INSERT INTO silent_scans VALUES(?,?,?,?,?,?)')
        .run(...identity,knownAt,recordedAt,JSON.stringify(result)).changes;
    };
    const writer={observations:{captureBatch:(a,entries)=>readings.captureBatch(a,entries,finish)}};
    let previous;
    const frames=input.observed.samples.map(({proof,report})=>{
      const observedAt=clockUTC(report.clock);
      const resource=Object.keys(labels).find(k=>labels[k]===report.label);
      const f={...profile.account,proof,report,previous,observedAt,recordedAt,settled:true,
        view:'material:'+resource,revision:'delivery.v1:'+observedAt};
      previous=report;
      return f;
    });
    const batch=createCollector(writer,profile).captureBatch(frames);
    return {result,inserted,batch};
  }

  // Cierre explícito tras revisar la causa. No imputa saldos ni crea órdenes.
  function review(account,at,recordedAt,basis) {
    const values=[...who(account),utc(at)];
    key(basis);
    assert(basis.length<=500,'Justificación demasiado larga');
    return transaction(db,()=>{
      const scan=db.prepare('SELECT recorded_at FROM silent_scans WHERE world_id=? AND account_id=? AND observed_at=?')
        .get(...values);
      assert(scan && scan.recorded_at<=utc(recordedAt),'Revisión sin diagnóstico anterior');
      const n=db.prepare('INSERT INTO silent_reviews VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING')
        .run(...values,recordedAt,basis).changes;
      if(!n)assert(db.prepare('SELECT basis FROM silent_reviews WHERE world_id=? AND account_id=? AND observed_at=?')
        .get(...values).basis===basis,'Colisión de dictamen');
      return n;
    },true);
  }
  return {prepare,record,review,history:(account,when)=>watchHistory(db,account,when)};
}
