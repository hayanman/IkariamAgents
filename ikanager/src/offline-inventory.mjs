// Inventario por ciudad y material para un escenario aislado de transporte.
// La aplicación proporciona una sola conexión y controla la transacción.
import {readFileSync} from 'node:fs';
import {isDeepStrictEqual as same} from 'node:util';
import {inventoryTables} from './store.mjs';
import {observations,key} from './observations.mjs';
import {shipmentLog} from './shipment-log.mjs';
import {scopeOf} from './shipment-events.mjs';
import {fields,cargoOf} from './operation-intent.mjs';
import {check,units} from './trade-balance.mjs';
import {simulateStock} from './temporal.mjs';
import {utc} from './wine.mjs';

export const inventorySchema=readFileSync(new URL('./schema.sql',import.meta.url),'utf8')+
  'CREATE TABLE offline_commitments(operation_id TEXT PRIMARY KEY, payload TEXT NOT NULL) STRICT;';
function pathsFor(resource) {
  const paths=['stocks.'+resource,'capacity.'+resource,'production_per_hour.'+resource];
  if(resource==='wine')paths.push('wine_consumption_per_hour');
  return paths;
}

export function seriesRow(state,id,resource='wine') {
  return state.rows.find(c=>c.cityId===id&&(c.resource??'wine')===resource);
}

export function projection(db) {
  function within(fn) {
    check(db.isTransaction,'Falta la transacción de aplicación');
    return fn();
  }
  const store=inventoryTables(db);
  const readings=observations(db,store.record,within);
  const shipments=shipmentLog(db,store.latest,within);

  function capture(scope,page,materials) {
    const names=materials??['wine'],paths=names.flatMap(pathsFor);
    fields(page,['worldId','accountId','scenarioId','source','captureId','recordedAt','fleet','cities']);
    check(same(scopeOf(scope),scopeOf(page))&&scope.scenarioId===page.scenarioId,'Otra cuenta o escenario');
    const {cities,recordedAt}=page;
    check(Array.isArray(cities)&&cities.length>=2,'Faltan ciudades');
    const ids=new Set();
    for(const c of cities) {
      fields(c,['id','stocks','capacity','production_per_hour','field_times',
        ...(names.includes('wine')?['wine_consumption_per_hour']:[])]);
      for(const row of [c.stocks,c.capacity,c.production_per_hour])fields(row,names);
      fields(c.field_times,paths);
      check(!ids.has(key(c.id)),'Ciudad duplicada');
      ids.add(c.id);
      for(const name of paths)check(utc(c.field_times[name])<=utc(recordedAt),'Hora de campo futura');
      store.saveCity({...scope,cityId:c.id,name:c.id});
    }
    const result=readings.capture(scope,page,{});
    check(result.inserted===paths.length*cities.length,'Captura de inventario incompleta');
    return cities.flatMap(c=>names.map(resource=>{
      const city={...scope,cityId:c.id};
      const data=pathsFor(resource).map(path=>{
        const row=readings.latest(city,path,recordedAt);
        check(row.status==='observed'&&row.observedAt===c.field_times[path],
          'Lectura contradictoria o anterior al último valor');
        return row;
      });
      const [stock,capacity,production,consumption]=data;
      return {cityId:c.id,...(materials?{resource}:{}),stock,capacity,production,
        ...(consumption?{consumption}:{})};
    }));
  }

  function evidence(scope,fact) {
    shipments.ingest(scope,[fact]);
  }

  // Esta tabla representa el último cambio. Los vencimientos se recalculan
  // al consultar a cada instante, sin mutar el estado durante la consulta.
  function commitments(rows) {
    db.exec('DELETE FROM offline_commitments');
    const put=db.prepare('INSERT INTO offline_commitments VALUES(?,?)');
    for(const item of rows)put.run(item.operationId,JSON.stringify(item));
  }
  return {capture,evidence,commitments};
}

const tables=['cities','wine_readings','resource_fields','collection_receipts',
  'shipment_evidence','offline_commitments'];
export function compareProjections(live,rebuilt) {
  for(const name of tables) {
    const order=name==='offline_commitments'?'1':name==='cities'?'1,2,3':
      ['collection_receipts','shipment_evidence'].includes(name)?'1,2,3,4':'1';
    const read=db=>db.prepare('SELECT * FROM '+name+' ORDER BY '+order).all();
    check(same(read(live),read(rebuilt)),'Proyección incoherente en '+name);
  }
}

export function asReading(state,page,rows) {
  const {scope,rules,book}=state;
  const {recordedAt,fleet}=page;
  const balances=rows.map(({cityId,stock,capacity,resource='wine'})=>{
    const floor=rules.floors?.find(x=>x.cityId===cityId&&(x.resource??'wine')===resource)?.units;
    return {cityId,resource,stock:stock.units,capacity:capacity.units,
      observedAt:stock.observedAt,...(floor===undefined?{}:{floor})};
  });
  return {...scopeOf(scope),mode:rules.mode,rulesVersion:rules.version,recordedAt,
    version:book?book.review(recordedAt).version+1:1,maxAgeSeconds:rules.maxAgeSeconds,fleet,balances};
}

export function dependency(state,intent,at) {
  const fresh=row=>row&&(Date.parse(at)-Date.parse(row.observedAt))/1000<state.rules.maxAgeSeconds;
  for(const {resource} of intent.lines) {
    const from=seriesRow(state,intent.originId,resource),to=seriesRow(state,intent.destinationId,resource);
    if(!fresh(from?.stock))return 'refresh_stock';
    if(!fresh(to?.stock)||!fresh(to?.capacity))return 'refresh_space';
  }
  return null;
}

export function wineAmount(intent) {
  const cargo=cargoOf(intent);
  check(Object.keys(cargo).length===1&&cargo.wine>0,'Este escenario solo admite vino');
  return units(cargo.wine);
}

// Proyección exploratoria de un único viaje, sin tocar las observaciones.
export function simulate(state,input) {
  fields(input,['intent','knownAt','departAt','arriveAt']);
  const {intent,knownAt,departAt,arriveAt}=input;
  check(state.book&&knownAt>=state.entries.at(-1).recordedAt,'Falta una apertura válida para la simulación');
  check(utc(knownAt)<utc(departAt)&&departAt<utc(arriveAt),'Orden de viaje incorrecto');
  const amount=wineAmount(intent);
  const view=state.book.review(knownAt);
  const reason=dependency(state,intent,knownAt);
  if(reason)return {status:'blocked',reason};
  if(view.commitments.length||view.attempts)return {status:'blocked',reason:'check_existing_transfers'};
  const origin=view.balances.find(b=>b.cityId===intent.originId&&b.resource==='wine');
  if(origin.floor&&amount>origin.available)return {status:'blocked',reason:'stock_short'};
  if(!view.fleet.fresh||intent.ships>view.fleet.availableShips||
    intent.ships!==Math.ceil(amount/view.fleet.perShip))return {status:'blocked',reason:'check_fleet'};
  function project(cityId,kind,at) {
    const {stock,capacity,production,consumption}=seriesRow(state,cityId);
    if([capacity,production,consumption].some(r=>Date.parse(knownAt)-Date.parse(r.observedAt)>=
      state.rules.maxAgeSeconds*1000))return {status:'refresh_fields'};
    const series={...scopeOf(state.scope),cityId,resource:'wine'};
    return simulateStock({reading:{...series,...stock},knownAt,targetAt:arriveAt,
      maxAgeMinutes:Math.ceil(state.rules.maxAgeSeconds/60),capacity:capacity.units,
      productionPerHour:production.units,consumptionPerHour:consumption.units,
      includePlanned:true,changes:[{...series,kind,id:'hypothesis',state:'planned',
        units:amount,at,recordedAt:knownAt}]});
  }
  const a=project(intent.originId,'export',departAt),b=project(intent.destinationId,'import',arriveAt);
  for(const x of [a,b])if(x.status!=='scenario')return {status:'blocked',reason:x.status};
  return {status:'scenario',originUnits:a.estimatedUnits,destinationUnits:b.estimatedUnits,
    version:view.version,rulesVersion:view.rulesVersion,knownAt,departAt,arriveAt};
}
