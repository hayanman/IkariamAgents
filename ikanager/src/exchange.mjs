// H1.5.5.3 · Contrato entre una lectura visible y el proceso de datos.
// Solo se reciben filas numéricas, controles y el ámbito comprobado.
import {constants} from 'node:fs';
import {lstat,mkdir,open,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {isDeepStrictEqual} from 'node:util';
import {createCollector} from './collector.mjs';
import {key} from './observations.mjs';
import {labels,amount} from './readings.mjs';
import {inventory} from './sync.mjs';
import {clockUTC} from './visible-material.mjs';
import {utc} from './wine.mjs';

const materials = new Map(Object.entries(labels).map(([id,name])=>[name,id]));
const maxBytes = 256*1024, maxFrames = 64;
function fields(obj,names) {
  if (!obj || typeof obj!=='object' || Array.isArray(obj) ||
      Object.keys(obj).length!==names.length || !names.every(n=>Object.hasOwn(obj,n)))
    throw new Error('Estructura de entrega inválida');
}
function validateEnvelope(data) {
  fields(data,['v','scope','samples']);
  fields(data.scope,['host','player']);
  key(data.scope.host);
  key(data.scope.player);
  if (data.v!==1 || !Array.isArray(data.samples) || !data.samples.length || data.samples.length>maxFrames)
    throw new Error('Versión o cantidad de lecturas inválida');
  for(const sample of data.samples) {
    fields(sample,['proof','report']);
    const {report:r,proof}=sample;
    fields(r,['label','clock','rows','transit','total','exact']);
    if (!['opened','filter','retained'].includes(proof) || !materials.has(r.label) ||
        typeof r.clock!=='string' || (typeof r.total!=='string' && typeof r.total!=='number') ||
        !Array.isArray(r.rows) || !r.rows.length) throw new Error('Informe desconocido');
    clockUTC(r.clock);
    const ids=new Set();
    for(const row of r.rows) {
      if (!Array.isArray(row) || row.length!==(r.label==='Vino'?4:3) ||
          typeof row[0]!=='string'|| !/^\d+$/.test(row[0]) || ids.has(row[0]) ||
          amount(row[1])===null) throw new Error('Fila inválida');
      ids.add(row[0]);
      for(const field of row.slice(2)) amount(field,true);
    }
    if (amount(r.transit)===null) throw new Error('Tránsito desconocido');
    if (!/^\d+,\d{1,2}M$/.test(r.total) && amount(r.total)===null) throw new Error('Total desconocido');
    if (r.exact!==null) amount(r.exact);
  }
  return data;
}

// El productor publica la ruta solo después de resolver la escritura.
// Una ruta nueva por lote. No se sobrescribe una entrega anterior.
export async function publishDelivery(path,scope,samples) {
  const json=JSON.stringify(validateEnvelope({v:1,scope,samples}));
  if (Buffer.byteLength(json)>maxBytes) throw new Error('Entrega demasiado grande');
  await writeFile(path,json,{flag:'wx',mode:0o600});
  return path;
}

// Un buzón privado por ejecución. El consumidor espera al marcador final,
// incluso si el archivo JSON ya es visible durante una escritura parcial.
export async function publishOnce(directory,scope,samples) {
  await publishDelivery(join(directory,'data.json'),scope,samples);
  await writeFile(join(directory,'ready'),'',{flag:'wx',mode:0o600});
}

export async function waitOnce(directory,timeoutMs=120000) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs<1 || timeoutMs>300000)
    throw new Error('Plazo de espera inválido');
  await mkdir(directory,{mode:0o700});
  const until=performance.now()+timeoutMs;
  for (;;) {
    try {
      const marker=await lstat(join(directory,'ready'));
      if (!marker.isFile() || marker.size!==0) throw new Error('Confirmación inválida');
      return join(directory,'data.json');
    } catch (e) {
      if (e.code!=='ENOENT') throw e;
    }
    const remaining=until-performance.now();
    if (remaining<=0) throw new Error('Plazo de recepción agotado');
    await pause(Math.min(remaining,150));
  }
}

async function readDelivery(path) {
  const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try {
    const stat=await file.stat();
    if (!stat.isFile() || !stat.size || stat.size>maxBytes) throw new Error('Tamaño o archivo inválido');
    const buf=Buffer.alloc(stat.size+1);
    let read=0;
    while(read<buf.length) {
      const n=(await file.read(buf,read,buf.length-read,null)).bytesRead;
      if (!n) break;
      read+=n;
    }
    if (read!==stat.size) throw new Error('Escritura en curso');
    let parsed;
    try {parsed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buf.subarray(0,read)));}
    catch {throw new Error('Entrega ilegible o truncada');}
    return validateEnvelope(parsed);
  } finally {await file.close();}
}

function append(sequence,next) {
  // Un tramo que empieza con un cambio de filtro necesita el último informe
  // anterior. El productor lo repite como referencia exacta en ambos tramos.
  let overlap=Math.min(sequence.length,next.length);
  while (overlap && !isDeepStrictEqual(sequence.slice(-overlap),next.slice(0,overlap))) overlap--;
  if (next[0].proof==='filter' && !overlap) throw new Error('Falta el enlace entre tramos');
  sequence.push(...next.slice(overlap));
  if (sequence.length>maxFrames) throw new Error('Demasiadas lecturas');
}

// El perfil (cuenta, host, jugador, ciudades y producciones) viene de una
// fuente privada previa. Nunca se amplía con identidades del propio archivo.
export async function importDeliveries(ledger,profile,files,options) {
  const {binding,account,cityIds,productionByCity}=profile;
  const {validFrom,premium=false,budget=Infinity}=options;
  utc(validFrom);
  if (!Array.isArray(files)||!files.length||files.length>maxFrames || typeof premium!=='boolean' ||
      (budget!==Infinity && (!Number.isSafeInteger(budget)||budget<0)) ||
      (profile.includeCapacity!==undefined && typeof profile.includeCapacity!=='boolean'))
    throw new Error('Parámetros de importación inválidos');
  const collector=createCollector(ledger,profile);
  inventory(cityIds,productionByCity);
  const sequence=[];
  for(const file of files) {
    const delivery=await readDelivery(file);
    if (!isDeepStrictEqual(binding,delivery.scope)) throw new Error('Cuenta o mundo inesperado');
    append(sequence,delivery.samples);
  }
  const recordedAt=utc(options.recordedAt ?? new Date().toISOString().replace(/\.\d{3}Z$/,'Z'));
  if (validFrom>recordedAt) throw new Error('Ventana futura');
  let previous, last;
  const frames=sequence.map(({proof,report})=>{
    const observedAt=clockUTC(report.clock);
    if (observedAt>recordedAt || (last && observedAt<last)) throw new Error('Reloj incompatible');
    if (report.rows.length!==cityIds.length || report.rows.some(([id])=>!cityIds.includes(id)))
      throw new Error('Lista de ciudades incompatible');
    last=observedAt;
    const frame={...account,proof,report,previous,observedAt,recordedAt,settled:true,
      view:'material:'+materials.get(report.label),revision:'delivery.v1:'+observedAt};
    previous=report;
    return frame;
  });
  const result=collector.captureBatch(frames);
  const coverage=collector.brief({knownAt:recordedAt,validFrom,premium,budget});
  return {...coverage,insertados:result.inserted,repetidos:result.duplicates,retenidas:result.retained};
}
