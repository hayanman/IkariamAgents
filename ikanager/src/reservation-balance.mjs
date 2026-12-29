// H2.2 · Proyección del registro de operaciones sobre lecturas de la cuenta.
import {isDeepStrictEqual as same} from 'node:util';
import {resources} from './catalog.mjs';
import {key} from './observations.mjs';
import {scopeOf} from './shipment-events.mjs';
import {fields} from './operation-intent.mjs';
import {add,check,series,units} from './trade-balance.mjs';
import {fleetTimeline} from './merchant-fleet.mjs';
import {utc} from './wine.mjs';

export function validateReading(scope,s,operations) {
  fields(s,['worldId','accountId','version','rulesVersion','mode','recordedAt','maxAgeSeconds',
    'fleet','busyOperations','balances']);
  check(same(scopeOf(s),scope)&&['peace','war'].includes(s.mode),'Cuenta o modo incorrecto');
  key(s.rulesVersion);
  units(s.version);
  check(units(s.maxAgeSeconds)>0&&Array.isArray(s.balances),'Faltan lecturas o vigencia');
  const at=utc(s.recordedAt);
  check(s.fleet?.observedAt&&!Object.hasOwn(s.fleet,'changes'),'Se requiere una lectura de flota sin previsiones');
  const {current}=fleetTimeline(s.fleet,at);
  const seen=new Set();
  for(const b of s.balances) {
    fields(b,['cityId','resource','observedAt','stock','capacity','floor','held','incoming']);
    const k=series(key(b.cityId),b.resource);
    check(!seen.has(k)&&resources.includes(b.resource)&&utc(b.observedAt)<=at,
      'Saldo duplicado, futuro o inválido');
    units(b.stock);
    if(b.capacity!=null)check(b.stock<=units(b.capacity),'El saldo excede la capacidad');
    for(const n of [b.floor,b.held,b.incoming])if(n!==undefined)units(n);
    seen.add(k);
  }
  // Solo se atribuyen barcos ocupados con identificación expresa y salida
  // acreditada. La variación de la cabecera por sí sola no identifica un viaje.
  const ids=s.busyOperations===undefined?[]:s.busyOperations;
  check(Array.isArray(ids)&&new Set(ids).size===ids.length,'Ocupaciones repetidas');
  let busy=0;
  for(const id of ids) {
    const op=operations.find(o=>o.operationId===id);
    check(op?.protectShips&&op.departureBy&&op.departureBy<=s.fleet.observedAt,
      'Ocupación sin salida vinculada');
    busy=add(busy,op.intent.ships);
  }
  check(busy<=current.busyShips,'La lectura no refleja los mercantes indicados');
}

export function project(s,operations,at) {
  const valid=t=>(Date.parse(at)-Date.parse(t))/1000<s.maxAgeSeconds;
  const fleet=fleetTimeline(s.fleet,at).current;
  const rows=s.balances.map(b=>({...b,fresh:valid(b.observedAt),reserved:0,debited:0,inbound:0}));
  const index=new Map(rows.map(b=>[series(b.cityId,b.resource),b]));
  let reservedShips=0;
  const commitments=[];
  for(const op of operations) {
    if(op.status==='rejected'||(!op.attemptId&&op.status!=='reserved'))continue;
    const {operationId,intent}=op;
    const reflected=op.departureConfirmed&&s.busyOperations?.includes(operationId);
    const ships=op.protectShips&&!reflected?intent.ships:0;
    reservedShips=add(reservedShips,ships);
    const cargo={},space={};
    // Tanto el débito como la recepción vinculada prueban que la carga
    // ya salió del inventario. Una prueba posterior no puede atrasar esa
    // cota y volver a descontar la misma carga de una lectura intermedia.
    const spentBy=[op.debitBy,op.receiptBy].filter(Boolean).sort()[0];
    for(const [resource,n] of Object.entries(op.cargo)) {
      const source=index.get(series(intent.originId,resource));
      const target=index.get(series(intent.destinationId,resource));
      // El débito puede estar demostrado pero faltar en el saldo anterior.
      // Solo un corte posterior a la prueba permite dejar de contabilizarlo.
      if(!spentBy||!source||source.observedAt<=spentBy) {
        cargo[resource]=n;
        if(source) {
          const field=spentBy?'debited':'reserved';
          source[field]=add(source[field],n);
        }
      }
      if(!op.receiptBy||!target||target.observedAt<=op.receiptBy) {
        space[resource]=n;
        if(target)target.inbound=add(target.inbound,n);
      }
    }
    if(ships||Object.keys(cargo).length||Object.keys(space).length)
      commitments.push({operationId,ships,cargo,space});
  }
  for(const row of rows) {
    const {stock,capacity,floor=0,held=0,incoming=0,reserved,debited,inbound}=row;
    const free=stock-add(add(floor,held),add(reserved,debited));
    const room=capacity==null?null:capacity-stock-add(incoming,inbound);
    Object.assign(row,{available:Math.max(0,free),space:room==null?null:Math.max(0,room),
      stockDeficit:Math.max(0,-free),spaceDeficit:room==null?null:Math.max(0,-room)});
  }
  const availableShips=Math.max(0,fleet.availableShips-reservedShips);
  const fresh=valid(s.fleet.observedAt)&&(!s.refreshBy||at<s.refreshBy);
  return {balances:rows,commitments,fleet:{...fleet,observedAt:s.fleet.observedAt,fresh,
    ...(s.refreshBy?{refreshBy:s.refreshBy}:{}),
    free:fleet.availableShips,reservedShips,availableShips,capacity:units(availableShips*fleet.perShip),
    deficit:Math.max(0,reservedShips-fleet.availableShips)}};
}

// Revalidar una reserva ya descontada exige mirar el déficit, no volver
// a restar su propia carga ni sus barcos.
export function impediment(view,op,existing=false) {
  const {fleet,balances}=view;
  if(op.blockedBy.length)return 'prior_attempt_disputed';
  if(op.rulesVersion!==view.rulesVersion)return 'rules_changed';
  const renewed=t=>!op.replanAfter||t>op.replanAfter;
  if(!fleet.fresh||!renewed(fleet.observedAt))return 'refresh_fleet';
  const load=Object.values(op.cargo).reduce(add,0);
  if(op.intent.ships!==Math.ceil(load/fleet.perShip))return 'replan_load';
  if(existing?fleet.deficit:op.intent.ships>fleet.availableShips)return 'fleet_short';
  for(const [resource,n] of Object.entries(op.cargo)) {
    const get=city=>balances.find(b=>b.cityId===city&&b.resource===resource);
    const source=get(op.intent.originId),target=get(op.intent.destinationId);
    if(!source?.fresh||!renewed(source.observedAt))return 'refresh_stock';
    if(!target?.fresh||target.space==null||!renewed(target.observedAt))return 'refresh_space';
    if(existing?source.stockDeficit:n>source.available)return 'stock_short';
    if(existing?target.spaceDeficit:n>target.space)return 'space_short';
  }
  return null;
}
