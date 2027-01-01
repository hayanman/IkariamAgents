// Plan privado de ensayo. Los argumentos no incluyen cuentas, saldos ni mandatos de juego.
import {score,comparePriority,byId} from './trade-balance.mjs';
import {normalize,reconcile} from './shipment-events.mjs';
import {shape,supplyCheck,supplyClock,supplyNum,supplyKey} from './supply-store.mjs';
import {madridStamp} from './private-query.mjs';

export const planId=x=>{
  supplyCheck(typeof x==='string'&&supplyKey.test(x));
  return x;
};
export const planJson=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?
  Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const eq=(a,b)=>planJson(a)===planJson(b);
const fromClock=x=>(Date.parse(x)-Date.parse(supplyClock(0)))/1000;
const motives={taberna:'tavern',militar:'military',obra:'construction'};
const materials={vino:'wine',marmol:'marble',azufre:'sulfur'};
const sources={cotejo:'review',flota:'fleet',puerto:'port',movimientos:'movements',ciudades:'cities'};
const kinds={vinculo:'link',barco_libre:'ships_free',salida:'departure',debito:'debit',recepcion:'receipt'};
function select(map,k) {
  supplyCheck(typeof k==='string'&&Object.hasOwn(map,k));
  return map[k];
}
const sum=(list,f)=>list.reduce((v,o)=>v+f(o),0);
const route=(b,material)=>b.rutas.find(x=>x.material===material);
const opOf=(s,id)=>s.viajes.find(v=>v.operacion===id);
const declared=(s,id)=>s.avisos.some(a=>a.operacion===id);
const stable=(a,b)=>comparePriority(a,b)||byId(a.operacion,b.operacion);

export function planOpening(receipt,mode) {
  supplyCheck(['paz','guerra'].includes(mode));
  if(receipt==='materiales')return {captura:'materiales',referencia:'materiales-v1',modo:mode,
    vigencia:1800,barcos:3,capacidad:500,rutas:[
      {origen:'A',destino:'B',material:'marmol',observado:5000,minimo:0,huecos:5000},
      {origen:'C',destino:'D',material:'azufre',observado:5000,minimo:0,huecos:5000}]};
  const r=receipt,f=r.campos;
  supplyCheck(!r.pendientes&&Object.values(f).every(Boolean),'lectura_incompleta');
  return {captura:r.captura,referencia:r.recibo,modo:mode,parcela:r.parcela,
    vigencia:Math.min(...Object.values(f).map(v=>fromClock(v.vence))),
    barcos:f.mercantes.valor+f.extra.valor,capacidad:f.porBarco.valor,
    rutas:[{origen:r.origen,destino:r.destino,material:'vino',observado:f.vinoOrigen.valor,
      minimo:f.minimoOrigen.valor,huecos:f.depositoB.valor-f.vinoB.valor}]};
}

export function startPlan(base) {
  return {base,viajes:[],avisos:[],pruebas:[],rondas:[]};
}

function candidate(base,p) {
  shape(p,['operacion','material','cantidad','motivo','prioridad']);
  planId(p.operacion);
  const material=p.material??'vino';
  const lane=route(base,material);
  supplyCheck(lane&&p.material!==null);
  const rank=score(select(motives,p.motivo),supplyNum(p.prioridad,1,100),base.modo==='paz'?'peace':'war');
  const cantidad=supplyNum(p.cantidad,1,10000000);
  return {...p,material,origen:lane.origen,destino:lane.destino,barcos:Math.ceil(cantidad/base.capacidad),...rank};
}

// Todos los participantes de la ronda se evalúan en una sola versión. Los compromisos
// anteriores y cada concesión reducen los tres presupuestos antes del siguiente viaje.
export function allocatePlan(s,orders,t,retry=false) {
  const b=s.base;
  supplyCheck(t<b.vigencia,'lectura_caducada');
  supplyCheck(!s.avisos.length&&!s.pruebas.length,'revisar_traslados');
  supplyCheck(Array.isArray(orders)&&orders.length>=1&&orders.length<=8);
  const sorted=orders.map(o=>candidate(b,o)).sort(stable);
  supplyCheck(new Set(sorted.map(p=>p.operacion)).size===orders.length,'operacion_repetida');
  const decisions=[];
  for(const p of sorted) {
    const old=opOf(s,p.operacion);
    supplyCheck(retry?old?.estado==='aplazada':!old,'operacion_repetida');
    const active=s.viajes.filter(v=>v.estado==='reservada'&&v.vence>t);
    const used=sum(active.filter(v=>v.material===p.material),v=>v.cantidad);
    const r=route(b,p.material);
    const free={carga:Math.max(0,r.observado-r.minimo-used),huecos:r.huecos-used,
      mercantes:b.barcos-sum(active,v=>v.barcos)};
    const limits=[];
    if(p.cantidad>free.carga)limits.push('origen');
    if(p.cantidad>free.huecos)limits.push('depósito');
    if(p.barcos>free.mercantes)limits.push('mercantes');
    const ok=!limits.length;
    const decision={...p,estado:ok?'reservada':'aplazada',limites:limits,
      inicio:t,vence:ok?Math.min(t+60,b.vigencia):null};
    if(old)Object.assign(old,decision);
    else s.viajes.push(decision);
    decisions.push({operacion:p.operacion,prioridad:p.priority,antes:free,
      decision:decision.estado,limites:limits,carga:ok?p.cantidad:0,mercantes:ok?p.barcos:0});
  }
  s.rondas.push(decisions);
  return decisions;
}

export function revalidatePlan(s,id,t) {
  const v=opOf(s,planId(id));
  supplyCheck(v?.estado==='aplazada','no_aplazada');
  const {operacion,cantidad,material,motivo,prioridad}=v;
  return allocatePlan(s,[{operacion,cantidad,material,motivo,prioridad}],t,true);
}

export function noticePlan(s,args,t,actor) {
  const {operacion,aviso,clave}=args;
  const op=operacion===undefined?null:opOf(s,planId(operacion));
  if(operacion!==undefined){
    supplyCheck(op?.estado==='reservada'&&!declared(s,operacion),'aviso_incompatible');
  }
  if(aviso!==undefined){
    const a=s.avisos.find(x=>x.clave===planId(aviso));
    supplyCheck(a&&!a.operacion&&op,'aviso_incompatible');
    a.operacion=operacion;
    a.vinculadaEn=supplyClock(t);
    a.fueraDePlazo=fromClock(a.registrada)>=op.vence;
    return;
  }
  s.avisos.push({clave,fuente:'declaracion_manual',autor:actor,registrada:supplyClock(t),
    operacion:operacion??null,fueraDePlazo:op?t>=op.vence:null});
}

const manifest=v=>({originId:v.origen,destinationId:v.destino,cargo:{[materials[v.material]]:v.cantidad}});
function normalProof(s,p,t) {
  const kind=select(kinds,p?.tipo),source=select(sources,p.fuente);
  const basic=['id','tipo','fuente','observada'];
  const common={kind,source,evidenceId:planId(p.id),observedAt:supplyClock(supplyNum(p.observada,0,t)),
    recordedAt:supplyClock(t)};
  let details;
  if(kind==='link'||kind==='ships_free'){
    shape(p,[...basic,'operacion',...(kind==='link'?['movimiento']:[])]);
    const caseId=planId(p.operacion);
    supplyCheck(declared(s,caseId),'falta_aviso');
    details=kind==='link'?{caseId,movementId:planId(p.movimiento),basis:'Cotejo explícito de ensayo'}:{caseId};
  }else{
    shape(p,[...basic,'movimiento','origen','destino','material','cantidad','ocurrida']);
    supplyCheck(['A','C'].includes(p.origen)&&['B','D'].includes(p.destino));
    const at=p.ocurrida===undefined?null:supplyClock(supplyNum(p.ocurrida,0,p.observada));
    details={movementId:planId(p.movimiento),originId:p.origen,destinationId:p.destino,
      cargo:{[select(materials,p.material)]:supplyNum(p.cantidad,1,10000000)},at};
  }
  try{return {...normalize({...common,...details}),recordedAt:common.recordedAt};}
  catch{throw Error('prueba_incompatible');}
}

export function addProofs(s,raw,t) {
  supplyCheck(Array.isArray(raw)&&raw.length>0&&raw.length<=10);
  supplyCheck(s.avisos.length>0,'falta_aviso');
  let inserted=0;
  for(const p of raw) {
    const fact=normalProof(s,p,t);
    const prior=s.pruebas.find(e=>e.fact.source===fact.source&&e.fact.evidenceId===fact.evidenceId);
    if(prior)supplyCheck(eq(p,prior.original),'prueba_reutilizada');
    else {s.pruebas.push({original:p,fact});inserted++;}
  }
  return {nuevas:inserted,repetidas:raw.length-inserted};
}

// La llamada a reconcile reutiliza el contrato de transporte. Un aviso nunca es
// un intento ni un movimiento. Solo un vínculo explícito permite atribuir efectos.
export function planView(s,t) {
  const b=s.base,clock=supplyClock(t);
  const facts=s.avisos.filter(a=>a.operacion).map(a=>({...normalize({kind:'notice',source:'player',
    caseId:a.operacion,evidenceId:a.clave,observedAt:a.registrada,recordedAt:a.registrada,
    ...manifest(opOf(s,a.operacion))}),recordedAt:a.registrada}));
  facts.push(...s.pruebas.map(p=>p.fact));
  const report=reconcile({worldId:'sandbox',accountId:'demo'},facts,clock);
  const pending=s.avisos.some(a=>!a.operacion);
  const trips=s.viajes.map(v=>{
    const a=s.avisos.find(a=>a.operacion===v.operacion);
    const c=report.cases.find(x=>x.caseId===v.operacion);
    const ids=[...new Set(facts.filter(f=>f.caseId===v.operacion&&f.kind==='link').map(f=>f.movementId))];
    const shared=ids.some(id=>facts.some(f=>f.kind==='link'&&f.movementId===id&&f.caseId!==v.operacion));
    // Una prueba de otro viaje anterior a la reserva no puede liquidarla.
    const early=facts.some(f=>(f.caseId===v.operacion&&f.kind==='ships_free'||
      f.movementId&&ids.includes(f.movementId)&&f.kind!=='link')&&fromClock(f.at??f.observedAt)<v.inicio);
    const doubtful=shared||early||c?.status==='conflict'||c?.status==='ambiguous';
    const movement=doubtful?null:report.movements.find(m=>m.movementId===c?.movementId);
    const receipt=!!movement?.receipt,debit=!!movement?.debit||receipt,sent=!!movement?.departure;
    const free=!doubtful&&!!c?.shipsFree;
    const expired=v.estado==='reservada'&&!a&&t>=v.vence;
    const state=doubtful?'en_revision':receipt?'recibida':sent?'en_transito':a?'declarada':expired?'vencida':v.estado;
    const hold=v.estado==='reservada'&&(!expired||pending);
    const next=doubtful?'Resolver las pruebas incompatibles antes de reasignar.':
      receipt?'Actualizar saldos y comprobar la flota antes de volver a asignar.':
      sent?'Comprobar la recepción del mismo movimiento.':
      a?(ids.length?'Aportar prueba independiente del movimiento.':'Identificar el movimiento. No repetir el envío.'):
      expired?'Recalcular con datos vigentes.':v.estado==='aplazada'?'Revalidar la misma solicitud en otra ronda.':
      'Comprobar la vigencia antes de declarar un envío.';
    return {operacion:v.operacion,origen:v.origen,destino:v.destino,material:v.material,cantidad:v.cantidad,
      motivo:v.motivo,prioridadBase:v.prioridad,prioridadEfectiva:v.priority,estado:state,limites:v.limites,
      vence:v.vence===null?null:supplyClock(v.vence),aviso:a?.clave??null,fueraDePlazo:a?.fueraDePlazo??false,
      movimiento:movement?.movementId??null,vinculos:ids,salidaAcreditada:sent,recepcionAcreditada:receipt,
      libreAcreditado:free,protegido:{carga:hold&&!debit?v.cantidad:0,huecos:hold&&!receipt?v.cantidad:0,
        mercantes:hold&&!free&&!receipt?v.barcos:0},
      debito:debit?v.cantidad:0,ingreso:receipt?v.cantidad:0,
      mercantesPorConfirmar:receipt&&!free?v.barcos:0,siguiente:next};
  });
  const blocked=pending||t>=b.vigencia;
  const balances=b.rutas.map(r=>{
    const own=trips.filter(x=>x.material===r.material);
    const comprometido=sum(own,v=>v.protegido.carga),debitado=sum(own,v=>v.debito);
    const reservado=sum(own,v=>v.protegido.huecos),recibido=sum(own,v=>v.ingreso);
    // Las observaciones iniciales se conservan. Se descuenta la carga una sola vez,
    // primero como compromiso y después como efecto sobre el saldo anterior.
    return {...r,comprometido,debitado,reservado,recibido,
      asignable:blocked?0:Math.max(0,r.observado-r.minimo-comprometido-debitado),
      espacioLibre:blocked?0:Math.max(0,r.huecos-reservado-recibido)};
  });
  const retained=sum(trips,v=>v.protegido.mercantes),unconfirmed=sum(trips,v=>v.mercantesPorConfirmar);
  const problems=[];
  if(pending)problems.push('Identificar el viaje del aviso sin vincular. Se bloquean nuevas asignaciones.');
  if(trips.some(v=>v.estado==='en_revision'))problems.push('Hay evidencia contradictoria. Se conserva la carga discutida.');
  if(trips.some(v=>v.fueraDePlazo))problems.push('Aviso fuera de plazo. Revisar la vigencia y los movimientos.');
  if(t>=b.vigencia)problems.push('Lecturas caducadas. Renovar antes de asignar.');
  if(report.movements.some(m=>!m.linkedCases.length))problems.push('Hay movimientos sin atribuir de forma inequívoca.');
  return {captura:b.captura,referencia:b.referencia,modo:b.modo,evaluada:clock,madrid:madridStamp(clock),
    vigencia:supplyClock(b.vigencia),viajes:trips,saldos:balances,
    flota:{totalObservado:b.barcos,retenidos:retained,porConfirmar:unconfirmed,
      libresAsignables:blocked?0:Math.max(0,b.barcos-retained-unconfirmed)},
    salidas:trips.filter(x=>x.salidaAcreditada).length,entregas:trips.filter(x=>x.recepcionAcreditada).length,
    avisos:s.avisos,pruebas:s.pruebas.map(p=>({...p.original,registrada:p.fact.recordedAt})),alertas:problems};
}
