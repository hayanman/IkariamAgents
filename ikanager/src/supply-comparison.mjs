// H4.4 · Proyección del simulador de ensayo. No recibe ningún adaptador de escritura.
import {constantBalance} from './temporal.mjs';
import {shape,supplyCheck,supplyClock,supplyHash,supplyNum} from './supply-store.mjs';

const second=iso=>(Date.parse(iso)-Date.parse(supplyClock(0)))/1000;
const clockDelta=age=>supplyClock(Math.ceil(age));
const targetKeys=['vinoB','consumoB','produccionB','depositoB'];
function facts(r,t) {
  const evaluation=supplyClock(t),fields=r.campos;
  const validity=Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,
    !v?'ausente':v.vence<=evaluation?'caducado':'vigente']));
  // Un bonus vencido aporta cero barcos. Si solo caducó su lectura hay que renovarla.
  const lost=r.venceExtra!==null&&evaluation>=r.venceExtra;
  if(lost)validity.extra='bonificacion_finalizada';
  const base={captura:r.captura,recibo:r.recibo,version:r.version,evaluada:evaluation,
    ciudad:'B',vigencia:validity,observacion:fields.vinoB,prevision:r.previsionB,
    consumo:fields.consumoB?.valor??null,produccion:fields.produccionB.valor};
  const problems=keys=>keys.filter(k=>['ausente','caducado'].includes(validity[k]));
  const expiry=keys=>keys.filter(k=>fields[k]&&validity[k]==='vigente')
    .map(k=>fields[k].vence).sort()[0]??null;
  return {base,lost,problems,expiry};
}
const explanation=({vigencia},keys)=>keys.map(k=>vigencia[k]==='ausente'?
  (k==='consumoB'?'Falta observar el consumo de B.':'Falta observar '+k+'.'):
  'Renueva la lectura caducada de '+k+'.').join(' ');

export function wineOutlook(receipt,minutes=0) {
  const t=supplyNum(minutes,0,1440)*60;
  const {base,problems,expiry}=facts(receipt,t);
  const missing=problems(targetKeys);
  const needed=missing.slice();
  if(receipt.pendientes)needed.push('traslados');
  const response={...base,revisarAntesDe:expiry(targetKeys),revisar:needed};
  if(needed.length)return {...response,estado:'revisar',agotamiento:null,segundos:null,
    motivo:[explanation(base,missing),receipt.pendientes?'Comprueba los traslados pendientes.':''].filter(Boolean).join(' ')};
  const {vinoB,depositoB,consumoB,produccionB}=receipt.campos;
  const dest=constantBalance({units:vinoB.valor,capacity:depositoB.valor,
    ageSeconds:t-second(vinoB.observado),productionPerHour:produccionB.valor,consumptionPerHour:consumoB.valor});
  const {estimatedNow,unassistedSeconds}=dest.coverage(0,0);
  const finite=unassistedSeconds!==null;
  const duration=finite&&unassistedSeconds<8e12?clockDelta(t+unassistedSeconds):null;
  return {...response,estimado:estimatedNow,estado:finite?'agotamiento':'sin_descenso',
    segundos:unassistedSeconds,agotamiento:duration,
    motivo:finite?(duration?'Con producción y consumo constantes, sin otras entradas.':'Plazo fuera del calendario admitido.'):
      base.consumo===0?'Consumo observado de cero. No se prevé agotamiento.':
      'La producción iguala o supera el consumo. No se prevé agotamiento.'};
}

const changeNames={origen:'Ciudad de origen',parcela:'Parcela de origen',vinoB:'Saldo de B',
  consumoB:'Consumo de B',produccionB:'Producción de B',depositoB:'Capacidad del depósito de B',
  vinoOrigen:'Vino en origen',minimoOrigen:'Mínimo de origen',mercantes:'Mercantes base',extra:'Bonificación de flota',
  porBarco:'Capacidad por mercante',pendientes:'Traslados pendientes',venceExtra:'Fin de la bonificación'};
function differences(old,r,t) {
  const changes=[];
  for(const [key,name] of Object.entries(changeNames)){
    const value=x=>Object.hasOwn(x.campos,key)?x.campos[key]?.valor??null:x[key];
    const a=value(old),b=value(r);
    if(a!==b)changes.push({dato:name,antes:a,ahora:b});
    else if(r.campos[key]&&old.campos[key].observado!==r.campos[key].observado)
      changes.push({dato:'Hora de '+name,antes:old.campos[key].observado,ahora:r.campos[key].observado});
  }
  if(old.venceExtra&&old.venceExtra===r.venceExtra&&old.venceExtra<=supplyClock(t))
    changes.push({dato:'Bonificación de flota caducada',antes:old.campos.extra.valor,ahora:0});
  return changes;
}
export async function compareSupply(receipt,options={},previous=null) {
  shape(options,['esperaMin','viajeMin','horas','avanceMin']);
  const number=(key,defaultValue,min,max)=>supplyNum(Object.hasOwn(options,key)?options[key]:defaultValue,min,max);
  const wait=number('esperaMin',180,0,1440)*60,travel=number('viajeMin',120,1,1440)*60,
    horizon=number('horas',8,1,168)*3600,t=number('avanceMin',0,0,1440)*60;
  const r=receipt,f=r.campos;
  const {base,problems,lost,expiry}=facts(r,t);
  const fields=Object.keys(f);
  const missing=problems(fields);
  const outlook=wineOutlook(r,t/60);
  const stamp=async(item,sec)=>'CV-'+(await supplyHash(['supply.compare.v1',item.recibo,sec,wait,travel,horizon])).slice(0,20);
  const id=await stamp(r,t);
  const result={corte:id,captura:r.captura,version:r.version,evaluada:base.evaluada,
    origen:r.origen,parcela:r.parcela,destino:r.destino,cobertura:outlook,
    horizonteHoras:horizon/3600,viajeMin:travel/60,esperaMin:wait/60,
    primeraCaducidad:expiry(fields),alternativas:[],soloSimulacion:true};
  if(previous){
    const oldId=await stamp(previous,0);
    const changes=differences(previous,r,t);
    if(t)changes.push({dato:'Instante de evaluación',antes:supplyClock(0),ahora:supplyClock(t)});
    result.revision={anterior:oldId,cambios:changes,invalidada:id!==oldId,
      motivo:id===oldId?'Mismo corte.':changes.length?'Se recalculan las alternativas con los datos del nuevo corte.':
        'Cambió la referencia de la captura. Revalidar antes de usar la alternativa.'};
  }
  if(missing.length||r.pendientes)return {...result,estado:'revisar',revisar:[...missing,...(r.pendientes?['traslados']:[])],
    motivo:[explanation(base,missing),r.pendientes?'Comprueba los traslados pendientes.':''].filter(Boolean).join(' ')};
  const dest=constantBalance({units:f.vinoB.valor,capacity:f.depositoB.valor,
    ageSeconds:t-second(f.vinoB.observado),productionPerHour:f.produccionB.valor,consumptionPerHour:f.consumoB.valor});
  const free=Math.max(0,f.vinoOrigen.valor-f.minimoOrigen.valor);
  const shipSize=f.porBarco.valor;
  function option(label,delay,anchor) {
    const depart=t+delay,arrival=depart+travel;
    const duration=horizon+(anchor==='llegada'?delay+travel:0);
    const arrivalSecs=delay+travel;
    const projected=dest.coverage(arrivalSecs,duration);
    const {minimumUnits:load,beforeArrival,afterArrival}=projected;
    const ships=f.mercantes.valor+(lost||(r.venceExtra&&supplyClock(depart)>=r.venceExtra)?0:f.extra.valor);
    const room=Math.min(f.depositoB.valor-f.vinoB.valor,dest.roomAfter(arrivalSecs));
    const limit={origen:free,deposito:room,flota:ships*shipSize};
    const renew=supplyClock(depart)>=result.primeraCaducidad;
    const baseRow={id:id+'-'+label,opcion:label,referencia:anchor,esperaMin:delay/60,viajeMin:travel/60,
      salida:supplyClock(depart),llegada:supplyClock(arrival),hasta:supplyClock(t+duration),
      antes:beforeArrival,limites:limit,hipotesis:delay>0,renovarAntesDeSalir:renew,
      carga:null,interrupcionSegundos:0};
    if(load===null){
      const seconds=Math.min(arrivalSecs,duration)-projected.unassistedSeconds;
      return {...baseRow,estado:'interrupcion',interrupcionSegundos:seconds,
        interrupcionDesde:outlook.agotamiento,interrupcionHasta:supplyClock(t+Math.min(arrivalSecs,duration)),
        motivo:'El vino se agota antes de la llegada. Aumentar la carga no evita el corte.'};
    }
    const causes=Object.keys(limit).filter(key=>limit[key]<load);
    if(causes.length)return {...baseRow,estado:'insuficiente',necesaria:load,faltaPor:causes,
      motivo:'La carga mínima supera el límite de '+causes.join(' y ')+'.'};
    return {...baseRow,estado:load?'viable':'cubierto',carga:load,despues:afterArrival,
      restoOrigen:f.vinoOrigen.valor-load,mercantes:Math.ceil(load/shipSize)};
  }
  result.estado='calculada';
  result.alternativas=[option('ahora',0,'ahora'),option('llegada',0,'llegada'),option('espera',wait,'ahora')];
  return result;
}
