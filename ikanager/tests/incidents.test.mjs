import test from 'node:test';
import assert from 'node:assert/strict';
import {openLedger} from '../src/store.mjs';
import {assessRoute,nextDeparture,tavernState,watchTavern} from '../src/incidents.mjs';
import {parseRoutes,parseTavern,readVisibleRoutes,readVisibleTavern} from '../src/route-readings.mjs';
import {parseProductionTip,productionAt,productionBreakdown} from '../src/production.mjs';

const account={worldId:'test',accountId:'user'};
const scope={host:'test.example',player:'Ejemplo'};
const profile={account,binding:scope,cityIds:['1','2'],ageLimitSeconds:86400,
  productionByCity:{1:['wine'],2:['marble']}};
const start='2026-01-03T08:00:00Z',target='2026-01-03T10:00:00Z',later='2026-01-03T10:05:00Z';
const tomorrow='2026-01-04T08:00:00Z';
const reading={...account,cityId:'1',resource:'wine',units:300,
  observedAt:start,recordedAt:start,readingId:'r'};
const route={originId:'1',destinationId:'2',slot:'0',units:120,
  hour:11,resource:'wine',validThrough:tomorrow};
const conditions={portsClear:true,availableShips:2,perShip:100,destinationSpace:120};
const base={reading,route,knownAt:start,productionPerHour:10,consumptionPerHour:30,
  selectedPerHour:30,capacity:1000,conditions};
const run=extra=>assessRoute({...base,...extra});
const frame={scope,settled:true,report:{clock:'03.01.2026 9:00:00 CET',rows:[
  {slot:'0',originId:'1',destinationId:'2',material:'Vino',quantity:'120',hour:'11:00 h',remaining:'1D 0h 1m'}]}};
const tavern={scope,settled:true,cityId:'1',activeCityId:'1',
  report:{clock:frame.report.clock,level:'8',serving:'30 Vino por hora '}};
const parts={workers:100,helpers:10,technocracy:20,world:50,reward:20,
  theater:0,helios:0,building:40,deity:15,corruption:0};
const breakdown={resource:'wine',observedAt:start,productionPerHour:294,parts};

test('una salida con holgura no aplica su propia carga y protege el servicio posterior',()=>{
  const before=structuredClone(base);
  const a=run({leadMinutes:15});
  assert.equal(a.status,'covered');
  assert.equal(a.stock.estimate,260);
  assert.equal(a.reserve,50);
  assert.equal(a.ships,2);
  assert.equal(a.checkBy,'2026-01-03T09:45:00Z');
  assert.deepEqual(run({leadMinutes:15}),a);
  assert.deepEqual(base,before);
});

test('la banda diferencia déficit, incertidumbre y reserva de la taberna',()=>{
  const ask=units=>run({route:{...route,units}});
  assert.equal(ask(330).status,'shortfall');
  assert.equal(ask(330).shortBy,70);
  assert.equal(ask(330).evenAtUpper,69);
  assert.ok(ask(260).reasons.includes('stock_uncertain'));
  assert.ok(ask(240).reasons.includes('protected_reserve'));
  assert.ok(run({minimum:140,committed:1}).reasons.includes('protected_reserve'));
  assert.equal(run({protectHours:8}).status,'review');
});

test('ni un límite superior saturado ni la producción bruta son saldo libre',()=>{
  const r=run({productionPerHour:300,capacity:400,route:{...route,units:420}});
  assert.equal(r.status,'shortfall');
  assert.equal(r.stock.upper,400);
  assert.ok(r.firstFullAt);
  assert.equal(r.dailyNet,6480);
  assert.equal(r.dailyGap,0);
});

test('un saldo de apertura amplio puede esconder un déficit estructural',()=>{
  const r=run({productionPerHour:32});
  assert.equal(r.status,'covered');
  assert.equal(r.dailyGap,72);
});

test('cada condición logística es independiente y lo desconocido no da vía libre',()=>{
  assert.deepEqual(run({conditions:{}}).reasons,['fleet_unknown','ports_unknown','space_unknown']);
  const c={...conditions,availableShips:1,portsClear:false,destinationSpace:119};
  assert.deepEqual(run({conditions:c}).reasons,['fleet_short','port_blocked','space_short']);
  assert.throws(()=>run({conditions:{perShip:0}}));
  assert.throws(()=>run({conditions:{free:9}}));
});

test('cambio de hora, minuto de salida, medianoche y verano',()=>{
  assert.equal(nextDeparture(0,'2026-05-01T21:59:59Z').at,'2026-05-01T22:00:00Z');
  assert.equal(nextDeparture(2,'2026-03-28T22:00:00Z').reason,'clock_change');
  assert.equal(nextDeparture(2,'2026-10-24T22:00:00Z').reason,'clock_change');
  assert.equal(nextDeparture(4,'2026-03-28T22:00:00Z').at,'2026-03-29T02:00:00Z');
  assert.equal(nextDeparture(11,target).reason,'departure_due');
  assert.equal(nextDeparture(11,later).at,'2026-01-04T10:00:00Z');
  assert.throws(()=>nextDeparture(24,target));
});

test('contrato caducado o sin vigencia, reloj de saldo y bonus que vence',()=>{
  for(const validThrough of [start,null])
    assert.equal(run({route:{...route,validThrough}}).reason,'check_schedule');
  assert.equal(run({rateUntil:target}).reason,'rate_expires');
  assert.ok(run({rateUntil:later}).reasons.includes('rate_expires_during_cover'));
  assert.equal(run({maxAgeMinutes:119}).reason,'refresh_before_departure');
  assert.equal(run({reading:null}).reason,'no_reading');
  assert.equal(run({capacity:null}).reason,'missing_capacity');
  assert.equal(run({consumptionPerHour:null}).reason,'missing_rate');
  assert.throws(()=>run({reading:{...reading,cityId:'2'}}));
});

test('una taberna detenida no se reactiva al producir o recibir vino',()=>{
  const r=run({consumptionPerHour:0,selectedPerHour:0,desiredPerHour:30});
  assert.equal(r.tavern.state,'interrupted');
  assert.equal(r.stock.estimate,320);
  assert.equal(r.tavern.hoursToEmpty,null);
  assert.equal(r.status,'review');
  assert.equal(run({consumptionPerHour:0,selectedPerHour:null}).tavern.state,'unknown');
  assert.equal(run({consumptionPerHour:0,selectedPerHour:0}).tavern.state,'off');
  assert.equal(run({selectedPerHour:50}).tavern.state,'check_setting');
  assert.equal(run({desiredPerHour:60}).tavern.state,'check_target');
});

test('un saldo positivo inferior a una hora dispara precaución y preserva el servicio leído',()=>{
  const r=run({reading:{...reading,units:25},productionPerHour:100});
  assert.equal(r.tavern.state,'low');
  assert.equal(r.tavern.actual,30);
  assert.equal(r.status,'review');
  assert.equal(tavernState({...base,units:30}).state,'serving');
  assert.equal(tavernState({...base,units:0}).state,'empty');
  assert.equal(tavernState({units:40}).state,'unknown');
});

test('corte y entrada posterior requieren revisar el servicio incluso con saldo suficiente',()=>{
  const at='2026-01-03T09:00:00Z';
  const event={...reading,at,recordedAt:at,id:'arrival',kind:'import',state:'confirmed',units:300};
  const r=run({reading:{...reading,units:10},knownAt:at,changes:[event,event]});
  assert.equal(r.firstEmptyAt,'2026-01-03T08:30:00Z');
  assert.equal(r.stock.estimate,280);
  assert.ok(r.reasons.includes('service_may_stop'));
  assert.equal(r.status,'review');
  assert.equal(run({knownAt:at,changes:[{...event,state:'uncertain'}]}).reason,'unresolved');
});

test('madera no hereda la reserva de la taberna',()=>{
  const r=run({reading:{...reading,resource:'wood'},route:{...route,resource:'wood'},consumptionPerHour:0});
  assert.equal(r.tavern,null);assert.equal(r.reserve,0);
});

test('corte, margen de una hora y plazo de actuación de una ciudad importadora',()=>{
  const setup={...base,units:90,observedAt:start,productionPerHour:0,leadMinutes:15};
  const r=watchTavern(setup);
  assert.equal(r.status,'risk');
  assert.equal(r.bufferAt,target);
  assert.equal(r.checkBy,'2026-01-03T09:45:00Z');
  assert.equal(r.emptyAt,'2026-01-03T11:00:00Z');
  assert.equal(watchTavern({...setup,knownAt:later}).checkNow,true);
  assert.equal(watchTavern({...setup,knownAt:tomorrow}).reason,'expired');
  assert.equal(watchTavern({...setup,consumptionPerHour:0}).reason,'interrupted');
});

test('un compromiso interno no se interpreta como falta física de mercancías',()=>{
  const r=run({committed:170});
  assert.equal(r.status,'review');
  assert.ok(r.reasons.includes('already_committed'));
  assert.equal(r.shortBy,0);
});

test('lectura del puerto, duración, selección y hora local',()=>{
  assert.deepEqual(parseRoutes(profile,frame),{observedAt:start,routes:[{...route,validThrough:tomorrow}]});
  const altered={...frame.report.rows[0],hour:'25:00 h'};
  for(const change of [altered,{quantity:'4,3k'},{destinationId:'1'},{originId:'3'},{material:'Otro'}])
    assert.throws(()=>parseRoutes(profile,{...frame,report:{...frame.report,rows:[{...frame.report.rows[0],...change}]}}));
  assert.throws(()=>parseRoutes(profile,{...frame,settled:false}));
  assert.throws(()=>parseRoutes(profile,{...frame,scope:{...scope,player:'otro'}}));
  assert.throws(()=>parseRoutes(profile,{...frame,report:{...frame.report,rows:[...frame.report.rows,...frame.report.rows]}}));
});

test('lector del panel de rutas asocia cantidad y selectores y rechaza filas ambiguas',()=>{
  const visible={getClientRects:()=>[{}]};
  const input={...visible,value:'120'};
  const row={innerText:'Aun 1D 0h 1m',contains:n=>!!n,querySelector:()=>input,querySelectorAll:()=>[input]};
  const start={id:'tradeRouteStart0',value:'1',parentElement:row};
  const nodes={'#tradeRouteEnd0':{value:'2'},'#tradegood0':{selectedOptions:[{textContent:'Vino'}]},
    '#time0':{selectedOptions:[{textContent:'11:00 h'}]},'.serverTime a':{...visible,innerText:frame.report.clock},
    '#wineAmount':{...visible,value:'8',selectedOptions:[{textContent:tavern.report.serving}]}};
  const root={querySelector:s=>nodes[s],querySelectorAll:()=>[start]};
  assert.deepEqual(readVisibleRoutes(root),frame.report);
  assert.deepEqual(readVisibleTavern(root),tavern.report);
  row.querySelectorAll=()=>[input,input];
  assert.throws(()=>readVisibleRoutes(root));
});

test('la taberna guarda el servicio ya reducido y su nivel en campos distintos',()=>{
  assert.equal(parseTavern(profile,tavern).selectedPerHour,30);
  assert.equal(parseTavern(profile,{...tavern,report:{...tavern.report,level:'0',serving:'No hay vino'}}).selectedPerHour,0);
  assert.throws(()=>parseTavern(profile,{...tavern,activeCityId:'2'}));
  assert.throws(()=>parseTavern(profile,{...tavern,report:{...tavern.report,serving:'-'}}));
});

test('la tasa observada prevalece y el mundo multiplica la base, Tecnocracia solo los ayudantes',()=>{
  const r=productionAt(breakdown,start);
  assert.equal(r.current.base,112);
  assert.equal(r.current.rawPerHour,294);
  assert.equal(r.productionPerHour,294);
  const a=productionAt({...breakdown,productionPerHour:295},target,{theater:10});
  assert.equal(a.status,'scenario');
  assert.equal(a.delta,-1);
  assert.equal(a.alternative.estimatedPerHour,311);
  assert.equal(parts.theater,0);
});

test('un modificador ausente, caducado o con corrupción no se inventa',()=>{
  const partial={...breakdown,parts:{...parts,world:null}};
  assert.deepEqual(productionAt(partial,start).current.missing,['world']);
  assert.equal(productionAt(partial,start).productionPerHour,294);
  assert.equal(productionAt(partial,start,{world:0}).alternative.estimatedPerHour,196);
  const exp={...breakdown,expires:{reward:target}};
  assert.equal(productionAt(exp,target).status,'refresh');
  assert.equal(productionAt(exp,target,{reward:0}).alternative.estimatedPerHour,260);
  assert.equal(productionBreakdown({...parts,corruption:5}).status,'unsupported');
  assert.throws(()=>productionAt(breakdown,target,{packages:3}));
  assert.throws(()=>productionBreakdown({...parts,reward:-20}));
});

test('la ayuda española conserva el porcentaje vacío, las décimas y las dos cifras del panel',()=>{
  const help='Trabajador producción:\t1 000,00\nAyudante:\t15,25\n• Tecnocracia:\t+ 20%\nMundo:\t\nBono recompensa:\t+ 20%\nTeatro de Proyección:\t+ 0%\nTorre de Helios:\t+ 0%\nCantero:\t+ 36%\nDioses (Tique):\t+ 34,50%\nCorrupción:\t- 0%\nTotal:\t1940';
  const val=parseProductionTip(help);
  assert.equal(val.parts.world,null);
  assert.equal(val.parts.deity,34.5);
  assert.equal(val.parts.workers,1000);
  assert.equal(val.tooltipTotal,1940);
  assert.throws(()=>parseProductionTip(help+'\nMundo: + 1%'));
  assert.throws(()=>parseProductionTip(help.replace('Total:','Otro:')));
});

const entries=[{kind:'routes',item:parseRoutes(profile,frame)},
  {kind:'tavern',item:parseTavern(profile,tavern)}];
function setup(t) {
  const ledger=openLedger(':memory:');
  t.after(()=>ledger.close());
  for(const cityId of profile.cityIds)ledger.saveCity({...account,cityId,name:'Ciudad '+cityId});
  ledger.observations.capture(account,{...account,source:'test',captureId:'first',recordedAt:start,
    cities:[{id:'1',stocks:{wine:300},production_per_hour:{wine:10},wine_consumption_per_hour:30,
      capacity:{wine:1000},field_times:{'stocks.wine':start,'production_per_hour.wine':start,
        'capacity.wine':start,wine_consumption_per_hour:start}}]});
  return ledger;
}

test('repetir el lote no añade filas y una colisión revierte el lote',t=>{
  const l=setup(t).incidents;
  assert.equal(l.capture(profile,scope,entries,start).inserted,2);
  assert.equal(l.capture(profile,scope,entries,target).duplicates,2);
  const prod={kind:'production',item:{...breakdown,cityId:'1'}};
  assert.throws(()=>l.capture(profile,scope,[prod,{kind:'tavern',item:{...entries[1].item,level:7}}],start));
  assert.equal(l.latest(account,'production','["1","wine"]',start),null);
  assert.throws(()=>l.capture(profile,{...scope,player:'otro'},entries,target));
});

test('el corte de conocimiento excluye vistas futuras y separa simulación y saldo',t=>{
  const l=setup(t);
  const after='2026-01-03T08:05:00Z';
  l.incidents.capture(profile,scope,entries,after);
  assert.equal(l.incidents.forecast(profile,start).reason,'no_schedule');
  const result=l.incidents.forecast(profile,after,{0:{conditions}}).routes[0];
  assert.equal(result.status,'covered');
  l.incidents.capture(profile,scope,[{kind:'prediction',item:{observedAt:after,result}}],after);
  assert.equal(l.latest(reading,after).reading.units,300);
  assert.equal(l.shipments.review(account,after).evidenceCount,0);
  assert.equal(l.incidents.latest({...account,accountId:'unknown'},'routes','all',after),null);
});

test('un aviso manual posterior exige revisar la ruta sin atribuir envíos',t=>{
  const l=setup(t);
  l.incidents.capture(profile,scope,entries,start);
  const at='2026-01-03T08:30:00Z';
  l.shipments.ingest(account,[{kind:'session',source:'player',evidenceId:'m',observedAt:at,recordedAt:at}]);
  assert.equal(l.incidents.forecast(profile,at).routes[0].reason,'refresh_schedule');
});

test('dos salidas de la misma cuenta no reutilizan la flota del supuesto',t=>{
  const l=setup(t);
  const routes={kind:'routes',item:{observedAt:start,routes:[route,{...route,slot:'1'}]}};
  l.incidents.capture(profile,scope,[routes,entries[1]],start);
  const x=l.incidents.forecast(profile,start,{0:{conditions},1:{conditions}});
  assert.ok(x.routes.every(r=>r.status==='review'&&r.reasons.includes('shared_fleet')));
});

test('el agregado del contraste no modifica la calibración ni añade lecturas',t=>{
  const l=setup(t);
  const item={observedAt:start,runId:'demo',count:2,inside:2,actual:610,absolute:14,expected:620};
  l.incidents.capture(profile,scope,[{kind:'benchmark',item}],start);
  assert.deepEqual(l.incidents.latest(account,'benchmark','demo',target),item);
  assert.equal(l.summary(reading).readings,1);
  assert.throws(()=>l.incidents.capture(profile,scope,[{kind:'benchmark',item:{...item,actual:100}}],target));
});

test('se revisan también tabernas sin rutas, con corte de vigencia por salida y por datos ausentes',t=>{
  const l=setup(t);
  const before=l.incidents.taverns(profile,start);
  assert.equal(before[0].status,'risk');
  assert.equal(before[1].reason,'refresh_wine');
  l.incidents.capture(profile,scope,entries,start);
  const [a]=l.incidents.taverns(profile,start);
  assert.equal(a.status,'monitor');
  assert.equal(a.validUntil,target);
  assert.equal(l.incidents.taverns(profile,later)[0].reason,'check_route');
});
