// Funciones de lectura para el puerto y la taberna en español. Se suministra
// el panel ya abierto y el identificador de ciudad acreditado por el controlador.
import {amount,labels} from './readings.mjs';
import {clockUTC} from './visible-material.mjs';
import {isDeepStrictEqual} from 'node:util';
import {key} from './observations.mjs';
import {utc} from './wine.mjs';

const check=(ok,message)=>{if(!ok)throw new TypeError(message);};
const clean=s=>String(s).replace(/[\u2066-\u2069]/g,'').trim().replace(/\s+/g,' ');

export function readVisibleRoutes(root=document) {
  const starts=[...root.querySelectorAll('select[id^="tradeRouteStart"]')];
  const clock=root.querySelector('.serverTime a');
  if(!clock?.getClientRects().length||!starts.length)throw Error('Falta confirmar el panel de rutas');
  const rows=starts.map(start=>{
    const i=start.id.slice('tradeRouteStart'.length);
    if(!/^\d+$/.test(i))throw Error('Fila de ruta desconocida');
    const end=root.querySelector('#tradeRouteEnd'+i),good=root.querySelector('#tradegood'+i);
    const time=root.querySelector('#time'+i);
    // Las listas nativas se representan con selectores gráficos. La cantidad
    // se toma de la misma fila, nunca de la posición en una lista de inputs.
    let row=start.parentElement;
    while(row&&(!row.contains(end)||!row.contains(good)||!row.contains(time)||
        !row.querySelector('input[name="number"]')))row=row.parentElement;
    const amounts=row?.querySelectorAll('input[name="number"]');
    if(!end||!time||!good||!row||amounts.length!==1||!amounts[0].getClientRects().length||
        row.querySelectorAll('select[id^="tradeRouteStart"]').length!==1)
      throw Error('Cantidad sin fila inequívoca');
    const duration=row.innerText.match(/A[uú]n\s+((?:\d+D\s*)?(?:\d+h\s*)?\d+m)/)?.[1];
    return {slot:i,originId:start.value,destinationId:end.value,
      material:good.selectedOptions[0].textContent,hour:time.selectedOptions[0].textContent,
      quantity:amounts[0].value,remaining:duration??null};
  });
  return {clock:clock.innerText.trim(),rows};
}

export function readVisibleTavern(root=document) {
  const menu=root.querySelector('#wineAmount');
  const clock=root.querySelector('.serverTime a');
  if(!clock?.getClientRects().length||!menu?.selectedOptions?.length||
    !menu.getClientRects().length)throw Error('No hay taberna visible');
  return {clock:clock.innerText.trim(),level:menu.value,serving:menu.selectedOptions[0].textContent};
}

function verified(profile,frame) {
  check(isDeepStrictEqual(frame.scope,profile.binding)&&frame.settled===true,'Vista sin verificar');
  return clockUTC(frame.report.clock);
}

export function parseRoutes(profile,frame) {
  const observedAt=verified(profile,frame);
  const seen=new Set();
  const routes=frame.report.rows.map(r=>{
    const slot=key(r.slot);
    check(/^\d+$/.test(slot)&&!seen.has(slot),'Ranura repetida o inválida');
    seen.add(slot);
    const {originId,destinationId}=r;
    check(originId!==destinationId&&[originId,destinationId].every(i=>profile.cityIds.includes(i)),
      'Trayecto incompatible');
    const resource=Object.keys(labels).find(k=>labels[k]===clean(r.material));
    const time=/^(\d{1,2}):00 h$/.exec(clean(r.hour));
    const units=amount(r.quantity);
    check(resource&&time&&+time[1]<24&&units>0,'Recurso, hora o carga sin confirmar');
    // La duración comercial ofertada no prueba la vigencia restante.
    let validThrough=null;
    if(r.remaining!=null) {
      const m=/^(?:(\d+)D )?(?:(\d+)h )?(\d+)m$/.exec(clean(r.remaining));
      check(m&&+m[3]<60&&+(m[2]??0)<24,'Duración no reconocida');
      const minutes=Number(m[1]??0)*1440+Number(m[2]??0)*60+Number(m[3]);
      // Un minuto de cautela por la precisión del contador.
      validThrough=utc(new Date(Date.parse(observedAt)+Math.max(0,minutes-1)*60000)
        .toISOString().replace('.000Z','Z'));
    }
    return {slot,originId,destinationId,resource,units,hour:+time[1],validThrough};
  });
  return {observedAt,routes};
}

export function parseTavern(profile,frame) {
  const observedAt=verified(profile,frame);
  const {cityId,activeCityId,report}=frame;
  check(cityId===activeCityId&&profile.cityIds.includes(cityId),'Taberna de otra ciudad');
  const level=amount(report.level);
  const str=clean(report.serving);
  const m=/^([\d. ]+) Vino por hora$/i.exec(str);
  const selectedPerHour=str==='No hay vino'?0:m?amount(m[1]):null;
  check(level!=null&&selectedPerHour!=null&&(level===0)===(selectedPerHour===0),'Servicio incoherente');
  return {observedAt,cityId,level,selectedPerHour};
}
