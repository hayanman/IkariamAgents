// Uso: node ikanager/bin/incidents.mjs <sesión> <corte UTC> [opciones.json]
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {observations} from '../src/observations.mjs';
import {shipmentLog} from '../src/shipment-log.mjs';
import {incidentJournal} from '../src/incident-log.mjs';
import {shrineJournal,pendingResources} from '../src/shrine-log.mjs';

const [work,when,file]=process.argv.slice(2);
const read=f=>JSON.parse(readFileSync(f,'utf8'));
const db=new DatabaseSync(join(work,'estado.sqlite'),{readOnly:true});
try {
  const profile=read(join(work,'perfil.json'));
  const readings=observations(db);
  const journal=incidentJournal(db,readings,shipmentLog(db));
  const options=file?read(file):{};
  const shrineLog=shrineJournal(db);
  const shrine=shrineLog.outlook(profile.account,when);
  const scenario=options.shrineAt?shrineLog.outlook(profile.account,when,options.shrineAt):null;
  console.log(JSON.stringify({...journal.forecast(profile,when,options.routes),
    ...(shrine?{shrine,refresh:pendingResources(profile,readings,shrine,when)}:{}),
    ...(scenario?{scenario}:{}),
    taverns:journal.taverns(profile,when,options.taverns)}));
} finally {db.close();}
