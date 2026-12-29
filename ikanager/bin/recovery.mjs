// Reconstrucción de solo lectura. No crea una base vacía ni ejecuta DDL.
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {empireReader} from '../src/empire.mjs';
import {shipmentLog} from '../src/shipment-log.mjs';
import {createCollector} from '../src/collector.mjs';
import {utc} from '../src/wine.mjs';
import {watchHistory} from '../src/watch-log.mjs';
import {incidentJournal} from '../src/incident-log.mjs';
import {observations} from '../src/observations.mjs';
import {shrineJournal,pendingResources} from '../src/shrine-log.mjs';

const [path,config,when]=process.argv.slice(2);
const db=new DatabaseSync(path,{readOnly:true});
try {
  const profile=JSON.parse(readFileSync(config,'utf8'));
  const knownAt=utc(when);
  const validFrom=new Date(Date.parse(when)-profile.ageLimitSeconds*1000)
    .toISOString().replace('.000Z','Z');
  const collector=createCollector({empire:empireReader(db)},profile);
  const {brief}=collector.inspect({knownAt,validFrom,premium:profile.premium??false});
  const report=shipmentLog(db).review(profile.account,knownAt);
  const pending=report.cases.filter(c=>c.status!=='linked').length;
  const conflicts=report.movements.filter(m=>m.conflicts.length).length;
  if (pending) brief.casosPendientes=pending;
  if (conflicts) brief.movimientosEnConflicto=conflicts;
  const watch=watchHistory(db,profile.account,knownAt);
  if(watch.latest) {
    brief.ultimaDeteccion=watch.latest.brief.estado;
    if(watch.latest.eco.common)brief.contrastarVino=true;
    if(watch.pending.length) {
      brief.revisionesPendientes=watch.pending.length;
      if(brief.estado==='completo')brief.estado='revisar';
    }
  }
  if (report.pendingSessions.length || watch.pending.some(item=>item.shipments)) {
    brief.revisarEnvios=true;
    brief.siguiente='merchant';
    // Las aperturas anteriores eran solo de materiales. Recalcular tras verificar la flota.
    delete brief.aperturas;
  }
  if (brief.estado==='completo' && (pending || conflicts || brief.revisarEnvios)) brief.estado='revisar';
  const incidents=incidentJournal(db,observations(db),shipmentLog(db));
  const shrine=shrineJournal(db).outlook(profile.account,knownAt);
  if(shrine) {
    if(shrine.checkBy)brief.revisarSantuario=shrine.checkBy;
    const pendingRates=pendingResources(profile,observations(db),shrine,knownAt);
    if(pendingRates.length)brief.renovarProduccion=pendingRates;
    if((pendingRates.length||shrine.checkBy&&shrine.checkBy<=knownAt)&&brief.estado==='completo')
      brief.estado='revisar';
  }
  const outlook=incidents.forecast(profile,knownAt);
  if(outlook.routes?.length) {
    brief.rutas=outlook.routes.map(r=>[r.slot,r.status,r.at??r.reason]);
    if(outlook.routes.some(r=>r.status!=='covered')&&brief.estado==='completo')brief.estado='revisar';
  }
  if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='incident_frames'").get()) {
    const alerts=incidents.taverns(profile,knownAt).filter(r=>r.status!=='monitor');
    if(alerts.length) {
      brief.tabernasPorRevisar=alerts.length;
      if(brief.estado==='completo')brief.estado='revisar';
    }
  }
  process.stdout.write(JSON.stringify(brief)+'\n');
} finally { db.close(); }
