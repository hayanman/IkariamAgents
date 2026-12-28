// Reconstrucción de solo lectura. No crea una base vacía ni ejecuta DDL.
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {empireReader} from '../src/empire.mjs';
import {shipmentLog} from '../src/shipment-log.mjs';
import {createCollector} from '../src/collector.mjs';
import {utc} from '../src/wine.mjs';
import {watchHistory} from '../src/watch-log.mjs';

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
  process.stdout.write(JSON.stringify(brief)+'\n');
} finally { db.close(); }
