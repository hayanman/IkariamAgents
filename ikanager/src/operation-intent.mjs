// H2.1 · Una necesidad puede repartirse entre varios viajes. Cada viaje
// puede reunir partes de varias necesidades con el mismo destino.
import {resources} from './catalog.mjs';
import {key} from './observations.mjs';
import {add,check,series,units} from './trade-balance.mjs';
import {MULTI_TRIP} from './multi-trip.mjs';
import {isDeepStrictEqual as same} from 'node:util';

export function fields(obj,names) {
  check(obj&&Object.getPrototypeOf(obj)===Object.prototype&&
    Object.keys(obj).every(k=>names.includes(k)),'Campos de operación incorrectos');
}

export function cargoOf(intent) {
  fields(intent,['originId','destinationId','ships','lines']);
  const {originId,destinationId,ships,lines}=intent;
  check(key(originId)!==key(destinationId)&&units(ships)>0,'Transporte inválido');
  check(Array.isArray(lines)&&lines.length,'Faltan líneas de necesidad');
  const seen=new Set(),cargo={};
  for(const line of lines) {
    fields(line,['needId','resource','offset','units','total']);
    const {needId,resource,offset,total}=line;
    const k=series(key(needId),resource);
    check(resources.includes(resource)&&!seen.has(k),'Material inválido o petición repetida');
    seen.add(k);
    check(units(line.units)>0&&add(units(offset),line.units)<=units(total),'Tramo de necesidad inválido');
    cargo[resource]=add(cargo[resource]??0,line.units);
  }
  return cargo;
}

// Solo para una primera distribución sobre necesidades completas. Al
// replanificar se conservan las claves y los tramos asignados originalmente.
export function shipmentIntents(plan) {
  check(plan.model===MULTI_TRIP&&plan.status==='advisory','Se requiere un plan multiviaje');
  const needs=new Map();
  for(const r of plan.requests) {
    const k=series(key(r.id),r.resource);
    check(!needs.has(k),'Petición repetida');
    needs.set(k,{request:r,offset:0});
  }
  const intents=plan.voyages.map(v=>{
    check(v.ownership==='own','Solo se admiten transportes internos en este contrato');
    const lines=v.lines.map(({id,resource,units})=>{
      const entry=needs.get(series(id,resource));
      check(entry&&entry.request.cityId===v.to,'Destino ajeno a la necesidad');
      const {request,offset}=entry;
      entry.offset=add(offset,units);
      return {needId:id,resource,offset,units,total:request.requested};
    });
    const intent={originId:v.from,destinationId:v.to,ships:v.ships,lines};
    const cargo=cargoOf(intent);
    check(same(cargo,v.cargo)&&Object.values(cargo).reduce(add,0)===v.load,'La carga no coincide con el plan');
    return intent;
  });
  for(const {request,offset} of needs.values())check(offset===request.proposed,'Reparto incompleto');
  return intents;
}
