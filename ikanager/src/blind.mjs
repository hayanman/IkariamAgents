// Cada lista contiene acciones independientes ya conciliadas entre pantallas.
// La presencia de una orden y su autor son preguntas distintas.
import {resources} from './catalog.mjs';

function requireValue(condition) {
  if(!condition)throw new TypeError('Acción incompleta o incompatible');
}

function actionKey(item) {
  const valid=s=>typeof s==='string' && s.length>0 && s.trim()===s;
  const amount=n=>Number.isSafeInteger(n) && n>0;
  if(item?.kind==='shipment') {
    const {originId,destinationId,cargo}=item;
    requireValue(valid(originId) && valid(destinationId) && originId!==destinationId &&
      cargo && typeof cargo==='object' && !Array.isArray(cargo));
    const keys=Object.keys(cargo).sort();
    requireValue(keys.length && keys.every(k=>resources.includes(k) && amount(cargo[k])));
    return JSON.stringify([item.kind,originId,destinationId,keys.map(k=>[k,cargo[k]])]);
  }
  requireValue(item?.kind==='upgrade' && valid(item.cityId) && valid(item.building) && amount(item.target));
  return JSON.stringify([item.kind,item.cityId,item.building,item.target]);
}

// La referencia solo se declara completa cuando el jugador confirma el alcance.
// Se conservan índices para explicar cada acierto y cada diferencia sin copiar
// los datos privados. Dos envíos idénticos y distintos requieren dos pruebas.
export function scoreTurn(proposed,confirmed,{complete=false}={}) {
  requireValue(Array.isArray(proposed) && Array.isArray(confirmed) && typeof complete==='boolean');
  const available=new Map();
  for(const [index,item] of proposed.entries()) {
    const key=actionKey(item);
    if(!available.has(key))available.set(key,[]);
    available.get(key).push(index);
  }
  const matches=[],missed=[];
  for(const [actual,item] of confirmed.entries()) {
    const key=actionKey(item);
    const predicted=available.get(key)?.pop();
    if(predicted===undefined)missed.push(actual);
    else matches.push({predicted,actual});
  }
  const rest=[...available.values()].flat().sort((a,b)=>a-b);
  return {complete,matches,missed,unverified:complete?[]:rest,falsePositives:complete?rest:null,
    precision:complete && proposed.length?matches.length/proposed.length:null,
    recall:complete && confirmed.length?matches.length/confirmed.length:null};
}
