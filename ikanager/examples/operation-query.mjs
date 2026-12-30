// H4.1 · Dos diarios de ensayo. El lector local nunca recibe un simulador.
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolve,join} from 'node:path';
import {mkdirSync,mkdtempSync,rmSync,appendFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {scenario} from './offline-case.mjs';
import {createOffline,openOffline} from '../src/offline-session.mjs';
import {createDirectory,setReaders,operationReader} from '../src/operation-reader.mjs';
import {localTime} from '../src/operation-card.mjs';

export const demoSession={subject:'demo-reader',worldId:'sandbox',accountId:'demo'};
export const directory=dir=>join(dir,'directory.sqlite');
const script=fileURLToPath(import.meta.url);
export function wineExample(scenarioId='viaje') {
  const x=scenario({stock:1000,initial:240,capacity:1000,units:240,ships:1,
    turnId:'demo-1',scenarioId});
  for(const p of [x.plan,x.reservation,x.request])p.operationId='V-001';
  x.rules.floors=[{cityId:'A',units:600}];
  x.page.cities[1].capacity.wine=640;
  x.page.cities[1].wine_consumption_per_hour=60;
  return x;
}

export async function provisionExample(dir,scenarioId,stage,subjects=['demo-reader']) {
  const x=wineExample(scenarioId);
  const {scope,rules,page,at,plan,reservation,request}=x;
  if(stage==='proposed')plan.expiresAt=at(600);
  const ref=createOffline(join(dir,scenarioId+'.sqlite'),scope,rules);
  const s=openOffline(ref,scope);
  try {
    s.capture(page);
    s.propose(plan);
    if(stage!=='proposed'&&!s.reserve(reservation).accepted)throw Error('Reserva rechazada');
    const before=s.exportCut();
    if(stage==='unknown')await s.tryOnce(request,at(3),()=>{
      appendFileSync(join(dir,'simulation.log'),scenarioId+'\n',{mode:0o600});
    });
    const cut=s.exportCut();
    const reference=setReaders(directory(dir),ref,plan.operationId,subjects);
    return {...x,ref,reference,before,cut};
  } finally {s.close();}
}

export async function prepareDemo(dir) {
  createDirectory(directory(dir));
  const live=await provisionExample(dir,'viaje','unknown',['demo-reader','single-reader']);
  const other=await provisionExample(dir,'alternativa','proposed');
  return {live,other};
}

const words={propose:'Propuesta',reserved:'Reserva aceptada',attempt:'Intento registrado',
  link:'Movimiento vinculado',departure:'Salida acreditada',receipt:'Recepción acreditada',
  ships_free:'Liberación de mercantes',queued:'Solicitud en espera',deferred:'Solicitud aplazada',
  denied:'Reserva denegada'};
const resources={wine:'vino',wood:'madera',marble:'mármol',crystal:'cristal',sulfur:'azufre'};
const names={'wine.origin':'Vino observado en origen','wine.destination':'Vino observado en destino',
  'wine.capacity':'Capacidad del destino',fleet:'Mercantes libres según la lectura'};
const amounts=items=>Object.entries(items).map(([k,v])=>v+' de '+resources[k]).join(', ')||'0';
export function describe(answer) {
  if(!answer.summary)return [answer.message,...(answer.options??[]).map(o=>o.scenario+' · '+o.reference)].join('\n');
  const {summary:s,detail:d}=answer;
  const lines=['Ikanager · '+(answer.status==='current'?'Consulta local':'Histórico contrastado')+' · Solo lectura',
    s.alias+' · '+s.scenario+' · '+s.origin+' → '+s.destination+' · '+amounts(s.cargo),
    s.cut.madrid+' (Madrid) · Secuencia '+s.cut.sequence+' · Versión '+s.cut.version,
    s.label+' · Entregas acreditadas '+s.deliveries,
    'Carga protegida '+amounts(s.retained)+' · Mercantes retenidos '+s.ships,
    s.instruction,'','Detalle · '+s.reference,
    'Plan hasta '+localTime(d.planExpiresAt)+' · Datos '+(s.fresh?'vigentes':'caducados'),
    'Capacidad prevista · '+d.plannedShips+' × '+d.perShip+' = '+(d.plannedShips*d.perShip)+' unidades',
    'Mínimo en origen · '+amounts(d.minimum)+' · Espacio comprometido · '+amounts(s.space)];
  for(const e of d.history)lines.push(localTime(e.recordedAt)+' · '+(words[e.kind]??e.kind)+' · '+e.source);
  for(const f of d.fields) {
    const name=names[f.name]??f.name;
    lines.push(!f.observedAt?name+' · Falta la lectura':name+' · '+f.units+' · '+
      (f.source==='fixture'?'ensayo':f.source)+' · Observado '+localTime(f.observedAt)+
      ' · Caduca '+localTime(f.expiresAt));
  }
  return lines.join('\n');
}

export function reopen(dir,reference) {
  return JSON.parse(execFileSync(process.execPath,[script,'--read',dir,reference,'--json'],{encoding:'utf8'}));
}

async function main(args) {
  const json=args.at(-1)==='--json';
  if(json)args.pop();
  let result;
  if(!args.length) {
    const dir=mkdtempSync(join(tmpdir(),'operation-demo-'));
    try {
      const {live}=await prepareDemo(dir);
      result=reopen(dir,live.reference);
    } finally {rmSync(dir,{recursive:true,force:true,maxRetries:3});}
  } else if(args[0]==='--prepare'&&args.length===2) {
    mkdirSync(args[1],{mode:0o700});
    const {live,other}=await prepareDemo(args[1]);
    return console.log(JSON.stringify({viaje:live.reference,alternativa:other.reference},null,2));
  } else if(args[0]==='--read'&&(args.length===3||args.length===4)) {
    const [,dir,value,scenario]=args;
    const ask=operationReader({directory:directory(dir),authenticate:()=>demoSession,
      clock:()=>wineExample().at(90)});
    result=ask(value.startsWith('op_')?{reference:value}:scenario?{alias:value,scenario}:{alias:value});
  } else throw Error('Usa --prepare CARPETA_NUEVA o --read CARPETA REFERENCIA|ALIAS [ESCENARIO] [--json]');
  console.log(json?JSON.stringify(result):describe(result));
  if(result.status==='unavailable')process.exitCode=1;
}
if(process.argv[1]&&resolve(process.argv[1])===script)await main(process.argv.slice(2));
