// Uso: node ikanager/bin/incidents.mjs <sesión> <corte UTC> [opciones.json]
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {observations} from '../src/observations.mjs';
import {shipmentLog} from '../src/shipment-log.mjs';
import {incidentJournal} from '../src/incident-log.mjs';

const [work,when,file]=process.argv.slice(2);
const read=f=>JSON.parse(readFileSync(f,'utf8'));
const db=new DatabaseSync(join(work,'estado.sqlite'),{readOnly:true});
try {
  const profile=read(join(work,'perfil.json'));
  const journal=incidentJournal(db,observations(db),shipmentLog(db));
  const options=file?read(file):{};
  console.log(JSON.stringify({...journal.forecast(profile,when,options.routes),
    taverns:journal.taverns(profile,when,options.taverns)}));
} finally {db.close();}
