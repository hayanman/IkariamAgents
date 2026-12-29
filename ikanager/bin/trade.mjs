// node ikanager/bin/trade.mjs <sesión privada> <corte UTC> <escenario.json>
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {planSession} from '../src/trade-session.mjs';

function run([work,at,file,...extra]) {
  const read=p=>JSON.parse(readFileSync(p,'utf8'));
  if(extra.length||read(join(work,'sesion.json')).mode!=='current')throw Error('Sesión de respaldo');
  const db=new DatabaseSync(join(work,'estado.sqlite'),{readOnly:true});
  try {
    return planSession(db,read(join(work,'perfil.json')),at,read(file));
  } finally {db.close();}
}
try {console.log(JSON.stringify(run(process.argv.slice(2))));}
catch(error) {
  console.error(JSON.stringify({status:'review',reason:error instanceof RangeError?
    error.message:'Revisar el escenario, la sesión y la fecha UTC'}));
  process.exitCode=1;
}
