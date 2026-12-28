// Una entrega privada por sesión de lectura. Solo la biblioteca del anfitrión
// decide si se publica la nueva generación, mediante el cierre habitual.
import {constants,openSync,fstatSync,readFileSync,closeSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {openLedger} from '../src/store.mjs';
function read(path) {
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try {
    const stat=fstatSync(fd);
    if(!stat.isFile()||!stat.size||stat.size>256*1024)throw Error('Entrada inválida');
    return JSON.parse(readFileSync(fd,'utf8'));
  } finally { closeSync(fd); }
}
function main([work,inbox,...extra]) {
  const ticket=read(join(work,'sesion.json'));
  const config=read(join(work,'perfil.json'));
  const path=join(work,'estado.sqlite');
  if(extra.length||ticket.mode!=='current'||!existsSync(path)||existsSync(join(work,'candidato.json')))
    throw Error('Sesión no actual o cerrada');
  const input={observed:read(join(inbox,'observed.json'))};
  for(const name of ['fleet','advisor','buildings','census']) {
    const file=join(inbox,name+'.json');
    if(existsSync(file))input[name]=read(file);
  }
  const store=openLedger(path);
  try {
    const received=new Date().toISOString().replace(/\.\d+Z$/,'Z');
    const {result,batch,inserted}=store.watch.record(config,ticket.when,input,received);
    return {...result.brief,nueva:!!inserted,guardados:batch.inserted,repetidos:batch.duplicates};
  } finally {store.close();}
}
try {console.log(JSON.stringify(main(process.argv.slice(2))));}
catch {console.error(JSON.stringify({estado:'bloqueado',causa:'revisar_sesion_y_lecturas'}));process.exitCode=1;}
