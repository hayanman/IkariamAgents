// H1.5.6. Dos observaciones distintas, salida visible y llegada notificada.
// La pertenencia de un transporte a la cuenta no identifica a su autor.
import {isDeepStrictEqual} from 'node:util';
import {labels} from './readings.mjs';
import {clockUTC} from './visible-material.mjs';
import {utc} from './wine.mjs';

const materials = new Map(Object.entries(labels).map(([k,v])=>[v,k]));
const clean = x=>String(x).replace(/[\u200e\u200f\u2066-\u2069]/g,'').trim().replace(/\s+/g,' ');
function check(ok,msg) {
  if (!ok) throw new Error(msg);
}
function natural(value) {
  check(/^\d+$/.test(String(value)) && Number.isSafeInteger(+value),'Número inválido');
  return +value;
}

// Proyección autónoma de la tabla española. No seguir enlaces de acción.
// El controlador debe comprobar que se abrió la flota correcta y leer el
// indicador libre/total de la cabecera en la misma visita.
export function readVisibleFleet() {
  const clean=e=>e.innerText.replace(/[\u200e\u200f\u2066-\u2069]/g,'').trim();
  const shown=e=>e && e.getBoundingClientRect().width>0 && e.getBoundingClientRect().height>0;
  const rows=[...document.querySelectorAll('tr.eventRow')].filter(shown);
  const clock=[...document.querySelectorAll('.serverTime a')].find(shown);
  if (!clock || !rows.length) throw new Error('Flota sin filas acreditadas');
  return {clock:clean(clock),rows:rows.map(r=>{
    const cargo=r.nextElementSibling;
    if (!shown(cargo)) throw new Error('Falta detalle de carga');
    const icons=[...cargo.querySelectorAll('img')].filter(i=>shown(i)&&/^\d+ /.test(i.title));
    return {ships:clean(r.cells[0]),mission:r.querySelector('.mission_icon').title,
      origin:clean(r.querySelector('td.source')),target:clean(r.querySelector('td.target')),
      eta:clean(r.querySelector('td.eta')),rowKey:r.querySelector('td.eta span')?.id,
      labels:[...new Set(icons.map(i=>i.title))],icons:icons.length,
      capacity:clean(cargo).split(':').pop().replace(/\s/g,'')};
  })};
}

// Los iconos de una misma fila repiten el total de ese recurso.
export function cargoOf(raw) {
  check(Array.isArray(raw)&&raw.length>0,'Falta carga');
  const cargo={};
  for (const label of raw) {
    const m=/^([\d. ]+) (Madera|Vino|Mármol|Cristal|Azufre)$/.exec(clean(label));
    check(m && /^(?:\d+|\d{1,3}(?:[. ]\d{3})+)$/.test(m[1]),'Etiqueta de carga inválida');
    const key=materials.get(m[2]), n=natural(m[1].replace(/[. ]/g,''));
    check(n>0 && (cargo[key]===undefined || cargo[key]===n),'Carga ambigua');
    cargo[key]=n;
  }
  return cargo;
}
function city(profile,name) {
  const matches=profile.cityIds.filter(id=>typeof profile.cityNames?.[id]==='string' &&
    clean(profile.cityNames[id])===clean(name));
  check(matches.length===1,'Ciudad ausente o ambigua');
  return matches[0];
}
function route(profile,origin,destination,labels) {
  const originId=city(profile,origin),destinationId=city(profile,destination);
  check(originId!==destinationId,'Origen y destino iguales');
  return {originId,destinationId,cargo:cargoOf(labels)};
}
function etaAt(clock,eta) {
  const m=/^(?:(\d+)h )?(?:(\d+)m )?(\d+)s$/.exec(clean(eta));
  check(m && +m[3]<60 && +(m[2]??0)<60,'Duración no admitida');
  const seconds=Number(m[1]??0)*3600+Number(m[2]??0)*60+Number(m[3]);
  return new Date(Date.parse(clock)+seconds*1000).toISOString().replace('.000Z','Z');
}

// La lectura destinada al libro de salidas sigue exigiendo que todas las
// misiones estén navegando. La inspección admite otras fases por separado.
export function parseFleet(profile,frame) {
  return readMissions(profile,frame,false);
}

export function inspectFleet(profile,frame) {
  return readMissions(profile,frame,true);
}

function readMissions(profile,{scope,report},inspection) {
  check(isDeepStrictEqual(scope,profile.binding),'Cuenta incorrecta');
  const at=clockUTC(report.clock), seen=new Set(), totals={}, loadingTotals={};
  const vessels=/^(\d+) \((\d+)\)$/.exec(clean(report.ships));
  check(vessels && Array.isArray(report.rows),'Flota no comprobada');
  const free=natural(vessels[1]),total=natural(vessels[2]);
  if(!report.rows.length)check(inspection && report.empty==='Sin transportes' && free===total,
    'Flota vacía sin acreditar');
  const movements=[],loading=[];
  let assigned=0,loadingShips=0,otherPhases=0;
  for(const r of report.rows) {
    const mission=clean(r.mission);
    const inPort=inspection && mission==='Transporte (En proceso de carga)';
    if(mission!=='Transporte (en marcha)' && !inPort) {
      check(inspection,'Fase ajena al lector de salidas');
      otherPhases++;
      continue;
    }
    check(typeof r.rowKey==='string' && /^eta\d+$/.test(r.rowKey) && !seen.has(r.rowKey),
      'Fila de transporte ausente o repetida');
    seen.add(r.rowKey);
    const suffix=' ('+scope.player+' )';
    const target=clean(r.target);
    check(target.endsWith(suffix),'Destino ajeno o sin confirmar');
    const path=route(profile,r.origin,target.slice(0,-suffix.length),r.labels);
    const cap=/^(\d+)\/(\d+)$/.exec(r.capacity), ships=natural(r.ships);
    const units=Object.values(path.cargo).reduce((a,b)=>a+b,0);
    check(ships>0 && cap && units===natural(cap[1]) && units<=natural(cap[2]),'Capacidad incoherente');
    const sums=inPort?loadingTotals:totals;
    for(const [k,v] of Object.entries(path.cargo)) sums[k]=natural((sums[k]??0)+v);
    const entry={...path,movementId:'merchant:'+r.rowKey,ships,units};
    if(inPort) {
      // La cuenta atrás del muelle termina al zarpar. No da una hora de llegada.
      const duration=/^(.+) \(En proceso de carga\)$/.exec(clean(r.eta));
      check(duration,'Plazo de carga sin confirmar');
      loading.push({...entry,loadingUntil:etaAt(at,duration[1])});
      loadingShips+=ships;
    } else {
      movements.push({...entry,due:etaAt(at,r.eta)});
      assigned+=ships;
    }
  }
  check(free+assigned+loadingShips<=total,'Hay más mercantes asignados que disponibles');
  const result={at,free,total,assigned,unclassified:total-free-assigned-loadingShips,totals,movements};
  if(otherPhases)result.otherPhases=otherPhases;
  if(loading.length)Object.assign(result,{loading,loadingShips,loadingTotals});
  return result;
}

export function departureEvidence(fleet,recordedAt) {
  check(utc(recordedAt)>=fleet.at,'Reloj incompatible');
  return fleet.movements.map(({originId,destinationId,cargo,movementId})=>({
    originId,destinationId,cargo,movementId,kind:'departure',source:'fleet',
    evidenceId:movementId+'@'+fleet.at,observedAt:fleet.at,recordedAt
  }));
}

// Una sola fila visible del Intendente en español. El llamante aporta la
// referencia documental y la zona que corresponde a la fecha del aviso.
export function arrivalRow(key,text,zone) {
  const m=/(\d\d\.\d\d\.\d{4} \d{1,2}:\d\d) Tu flota mercante de (.+?) ha llegado a (.+?) y ha traído los siguientes bienes: (.+)$/.exec(clean(text));
  check(m && (zone==='CET'||zone==='CEST'),'Aviso de llegada sin reconocer');
  const labels=m[4].split(/(?<=Madera|Vino|Mármol|Cristal|Azufre) +/);
  cargoOf(labels);
  return {key,origin:m[2],destination:m[3],labels,minuteUTC:clockUTC(m[1]+':00 '+zone)};
}

// Cada aviso de llegada ya se ha reducido a origen, destino, líneas de carga
// y fecha mostrada (precisión de un minuto). Exigir coincidencia en ambos
// sentidos. Si hay dos viajes compatibles no adivinar por el orden de filas.
export function matchArrivals(profile,fleet,{scope,clock,arrivals},recordedAt,{slackSeconds=120}={}) {
  check(isDeepStrictEqual(scope,profile.binding),'Cuenta incorrecta');
  const observedAt=clockUTC(clock);
  check(utc(recordedAt)>=observedAt && observedAt>=fleet.at,'Reloj incompatible');
  check(Number.isSafeInteger(slackSeconds)&&slackSeconds>=0 && Array.isArray(arrivals),'Control inválido');
  const docs=new Set();
  const hits=arrivals.map(a=>{
    check(typeof a.key==='string' && a.key.trim() && !docs.has(a.key),'Aviso duplicado o ausente');
    docs.add(a.key);
    const path=route(profile,a.origin,a.destination,a.labels);
    const minute=Date.parse(utc(a.minuteUTC));
    check(minute%60000===0 && minute<=Date.parse(observedAt),'Fecha de llegada incompatible');
    return fleet.movements.filter(m=>{
      const due=Date.parse(m.due), slack=slackSeconds*1000;
      return path.originId===m.originId && path.destinationId===m.destinationId &&
        isDeepStrictEqual(path.cargo,m.cargo) && minute+60000>Date.parse(fleet.at) &&
        minute<=due+slack && minute+60000>due-slack;
    });
  });
  const evidence=[];
  hits.forEach((matches,i)=>{
    if (matches.length!==1 || hits.filter(list=>list.includes(matches[0])).length!==1) return;
    const {originId,destinationId,cargo,movementId}=matches[0];
    evidence.push({originId,destinationId,cargo,movementId,kind:'receipt',source:'cities',
      evidenceId:'delivery:'+arrivals[i].key,observedAt,recordedAt});
  });
  return {evidence,unmatched:fleet.movements.length-evidence.length,
    unused:arrivals.length-evidence.length};
}
