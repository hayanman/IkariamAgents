import test from 'node:test';
import assert from 'node:assert/strict';
import {resources} from '../src/catalog.mjs';
import {tradeBalance} from '../src/trade-balance.mjs';
import {dailyWinePlan,matchTrade,routeScenarios} from '../src/trade-plan.mjs';

function city(cityId,specialty,wine=2000,actual=10,islandId=cityId) {
  const inventory=Object.fromEntries(resources.map(r=>[r,{stock:r==='wine'?wine:0,
    perHour:r===specialty?100:r==='wood'?5:0,capacity:5000}]));
  return {cityId,specialty,islandId,inventory,tavern:{actual}};
}
const project=(cityId,costs,dueMinutes=120,kind='construction',id='job')=>
  ({cityId,costs,dueMinutes,kind,id});
function sample() {
  const a=city('A','wine',1000,20),b=city('B','marble',240,60);
  a.inventory.wine.floor=600;
  return {cities:[a,b],horizonMinutes:480,bufferMinutes:0};
}
const lane=(from,to,minutes=120,limit)=>({from,to,minutes,open:true,limit});
const fleet={availableShips:2,perShip:200};
const pair=(n=120)=>({lanes:[lane('A','B',n)],fleet});
const offer=(b,cityId,r)=>b.exports.find(x=>x.cityId===cityId&&x.resource===r)?.available;
const shipments=(balance,options=pair())=>matchTrade(balance,options);

test('H0 recupera la carga mínima de 8 horas y distingue la cobertura desde la llegada',()=>{
  const input=sample();
  const b=tradeBalance(input);
  assert.equal(offer(b,'A','wine'),400);
  assert.equal(b.imports[0].requested,240);
  assert.equal(shipments(b).voyages[0].cargo.wine,240);
  assert.equal(shipments(tradeBalance({...input,horizonMinutes:600})).voyages[0].cargo.wine,360);
  assert.deepEqual(shipments(b,pair(300)).requests[0].reasons,['too_late']);
  assert.equal(shipments(b,pair(240)).remaining,0);
});
test('dos ciudades de la misma isla no comparten físicamente sus existencias',()=>{
  const input=sample(),c=city('C','marble',900,10,'B');
  c.inventory.marble.stock=800;
  input.cities.push(c);
  input.jobs=[project('B',{marble:210})];
  const b=tradeBalance(input),group=b.islands.find(x=>x.islandId==='B');
  assert.deepEqual(group.cityIds,['B','C']);
  assert.equal(group.imports.wine,240);
  assert.equal(group.imports.marble,10);
  assert.equal(group.exports.marble,800);
  assert.equal(shipments(b).remaining,10);
  assert.equal(matchTrade(b,{lanes:[lane('C','B',15)],fleet}).voyages[0].cargo.marble,10);
});
test('solo son exportables la madera y la especialidad de una ciudad que produce',()=>{
  const input=sample(),c=input.cities[0];
  Object.assign(c.inventory.crystal,{stock:1000});
  c.inventory.wood.stock=111;
  let b=tradeBalance(input);
  assert.equal(offer(b,'A','wood'),111);
  assert.equal(offer(b,'A','crystal'),undefined);
  assert.equal(offer(b,'A','sulfur'),undefined);
  c.inventory.wood.perHour=0;
  assert.equal(offer(tradeBalance(input),'A','wood'),0);
  c.inventory.crystal.perHour=1;
  assert.throws(()=>tradeBalance(input));
});
test('las tabernas cubiertas conservan el consumo diario sin pedir otra carga',()=>{
  const input=sample();input.cities[1].inventory.wine.stock=1000;
  const b=tradeBalance(input);
  assert.equal(b.imports.length,0);
  assert.deepEqual(b.dailyWine,{supply:1920,demand:1440,net:480,complete:true});
  assert.equal(dailyWinePlan(b).lines[0].requestedNow,0);
  assert.equal(dailyWinePlan(b).lines[0].perDay,1440);
});
test('la taberna productora avisa si pierde vino, pero puede pedir vino para una obra',()=>{
  const c=city('A','wine',2,100);
  c.inventory.wine.perHour=10;
  const b=tradeBalance({cities:[c],jobs:[project('A',{wine:300})]});
  assert.equal(b.coverage[0].ownRisk,2258);
  assert.deepEqual(b.imports.map(x=>[x.kind,x.requested]),[['construction',300]]);
  assert.equal(offer(b,'A','wine'),0);
  assert.equal(b.dailyWine.demand,0);
});
test('un servicio interrumpido necesita revisión, un cero confirmado no genera consumo',()=>{
  const input=sample(),c=input.cities[1];
  c.tavern={actual:0,desired:70};
  const b=tradeBalance(input);
  assert.equal(b.imports[0].requested,320);
  assert.deepEqual(shipments(b).requests[0].reasons,['request_review']);
  c.tavern={actual:0,selected:0};
  assert.equal(tradeBalance(input).imports.length,0);
  c.tavern={actual:0};
  assert.equal(tradeBalance(input).reviews[0].reason,'unknown_service');
});
test('la reserva de vino y el dinero local de una obra no se asignan dos veces',()=>{
  const c=city('A','marble',210,10);
  const input={cities:[c],horizonMinutes:600,bufferMinutes:60,
    jobs:[project('A',{wine:70},120,'construction','dos'),project('A',{wine:70},60,'construction','uno')]};
  const b=tradeBalance(input);
  assert.deepEqual(b.allocations.map(r=>[r.id,r.local,r.requested]),[['uno',70,0],['dos',30,40]]);
  assert.equal(b.imports[0].requested,40);
  assert.deepEqual(tradeBalance({...input,jobs:input.jobs.reverse()}),b);
});
test('una obra acepta los cinco recursos, con descuentos por saldo y producción antes del plazo',()=>{
  const a=city('A','marble');
  const costs={wood:20,marble:300,sulfur:80,crystal:130,wine:30};
  const b=tradeBalance({cities:[a],jobs:[project('A',costs)]});
  assert.deepEqual(b.islands[0].imports,{wood:10,wine:0,marble:100,crystal:130,sulfur:80});
  assert.equal(b.allocations.length,5);
});
test('solo vino y azufre admiten producción militar y solo con madera o azufre',()=>{
  for(const specialty of resources.slice(1)) {
    const run=costs=>tradeBalance({cities:[city('A',specialty)],jobs:[project('A',costs,60,'military')]});
    if(['wine','sulfur'].includes(specialty)) {
      assert.equal(run({wood:40,sulfur:120}).allocations.length,2);
      for(const r of ['marble','crystal','wine'])assert.throws(()=>run({[r]:10}));
    } else assert.throws(()=>run({wood:40,sulfur:120}));
  }
});
test('el mínimo de saldo en un plazo temprano limita lo que se puede cargar ahora',()=>{
  const a=city('A','marble');
  Object.assign(a.inventory.wood,{stock:100,perHour:25,held:10,floor:20,scheduled:5});
  const b=tradeBalance({cities:[a],jobs:[project('A',{wood:60},60)]});
  assert.equal(offer(b,'A','wood'),30);
  assert.equal(b.imports.length,0);
});
test('la producción futura no entra en una oferta actual ni se extrapola tras un vencimiento',()=>{
  const a=city('A','marble');
  Object.assign(a.inventory.wood,{stock:5,perHour:120,validMinutes:10});
  const b=tradeBalance({cities:[a],jobs:[project('A',{wood:100},120)]});
  assert.equal(b.imports[0].requested,75);
  assert.equal(offer(b,'A','wood'),0);
  assert.equal(b.reviews[0].reason,'renew_rate');
});
test('la competencia por vino, madera y barcos respeta la prioridad del suministro',()=>{
  const input=sample();input.cities[0].inventory.wood.stock=500;
  input.jobs=[project('B',{wood:150},120)];
  const b=tradeBalance(input),opt=pair();
  opt.fleet={availableShips:1,perShip:300};
  const result=shipments(b,opt);
  assert.deepEqual(result.voyages[0].cargo,{wine:240,wood:60});
  assert.equal(result.ships,1);
  assert.equal(result.remaining,80);
  assert.equal(result.projects[0].status,'partial');
});
test('dos productores completan una demanda sin superar el espacio común de llegada',()=>{
  const input=sample();input.cities[0].inventory.wine.floor=900;
  input.cities.push(city('C','wine'));
  input.cities[1].inventory.wine.capacity=450;
  const result=shipments(tradeBalance(input),{fleet,lanes:[lane('C','B'),lane('A','B',60)]});
  assert.deepEqual(result.voyages.map(v=>v.cargo.wine),[100,110]);
  assert.equal(result.remaining,30);
  assert.ok(result.requests[0].reasons.includes('no_space'));
});
test('una misma oferta no se promete a varios destinatarios',()=>{
  const input=sample();input.cities.push(city('C','sulfur',180,60));
  const result=shipments(tradeBalance(input),{fleet:{availableShips:8,perShip:200},
    lanes:[lane('A','B'),lane('A','C')]});
  assert.equal(result.requests[0].cityId,'C');
  assert.deepEqual(result.requests.map(r=>r.proposed),[300,100]);
  assert.equal(result.remaining,140);
});
test('una entrada en trámite, un puerto cerrado o una capacidad ausente frenan la propuesta',()=>{
  const input=sample(),b=tradeBalance(input);
  assert.deepEqual(shipments(b,{...pair(),pendingDestinations:new Set(['["B","wine"]'])}).requests[0].reasons,
    ['existing_route']);
  assert.equal(shipments(b,{...pair(),lanes:[{...lane('A','B'),open:false}]}).remaining,240);
  assert.equal(shipments(b,{...pair(),fleet:null}).remaining,240);
  delete input.cities[1].inventory.wine.capacity;
  assert.deepEqual(shipments(tradeBalance(input)).requests[0].reasons,['space_unknown']);
});
test('una ranura se analiza como alternativa y nunca como ingreso ejecutado',()=>{
  const input=sample();
  input.cities[0].inventory.wine.scheduled=900;
  const b=tradeBalance(input);
  const [r]=routeScenarios(b,[{originId:'A',destinationId:'B',resource:'wine',slot:'0',units:900}],
    [{slot:'0',status:'shortfall',shortBy:203.5}]);
  assert.equal(r.shortBy,204);
  assert.equal(r.requested,240);
  assert.equal(r.daily.sustainablePair,1440);
  assert.equal(r.maxNowIfReplaced,400);
  assert.equal(offer(b,'A','wine'),0);
});
test('el ritmo diario no distribuye dos veces el mismo excedente y revela faltantes',()=>{
  const input=sample();input.cities.push(city('C','sulfur',90,60));
  const d=dailyWinePlan(tradeBalance(input));
  assert.equal(d.lines[0].cityId,'C');
  assert.equal(d.surplus,0);
  assert.equal(d.uncovered,960);
  assert.equal(d.lines.flatMap(x=>x.sources).reduce((n,s)=>n+s.units,0),1920);
});
test('las hipótesis no alteran las ciudades, la flota ni la oferta original',()=>{
  const data=sample(),o=pair(),copy=structuredClone([data,o]),b=tradeBalance(data);
  const before=structuredClone(b),r=shipments(b,o);
  assert.deepEqual(shipments(b,o),r);
  assert.deepEqual([data,o,b],[...copy,before]);
});
test('valores negativos, ciudades ajenas, islas incoherentes y pedidos duplicados se rechazan',()=>{
  const data=sample(),one=project('B',{wood:5});
  for(const jobs of [[one,one],[{...one,cityId:'X'}],[{...one,dueMinutes:650}],
    [project('B',{wood:0})],[project('B',{tin:10})],[project('B',{crystal:-3})],
    [project('B',{wood:1.5})],[project('B',{})],[project('B',{wood:10},5,'trade')]])
    assert.throws(()=>tradeBalance({...data,jobs}));
  assert.throws(()=>tradeBalance({...data,cities:[...data.cities,city('Z','marble',0,1,'A')]}));
  assert.throws(()=>tradeBalance({...data,horizonMinutes:1441}));
  assert.throws(()=>shipments(tradeBalance(data),{fleet,lanes:[lane('A','B'),lane('A','B')]}));
  assert.throws(()=>shipments(tradeBalance(data),{fleet,lanes:[lane('A','A')]}));
});

test('el gasto libera espacio solo desde su plazo, no recupera lo perdido antes',()=>{
  const a=city('A','sulfur');
  Object.assign(a.inventory.wood,{stock:100,capacity:100,perHour:100});
  const run=due=>tradeBalance({cities:[a],jobs:[
    project('A',{wood:100},60,'construction','a'),project('A',{wood:100},due,'military','b')]});
  assert.equal(run(60).imports[0].requested,100);
  assert.equal(run(120).imports.length,0);
  assert.equal(offer(run(120),'A','wood'),100);
});
test('el balance coincide con un simulador independiente de dos plazos y todas las cargas enteras',()=>{
  let checked=0;
  for(const stock of [0,2,5,8])for(const rate of [1,3,7])for(const first of [1,3,6,8])
    for(const second of [1,3,6,8])for(const floor of [0,1]) {
      const a=city('A','sulfur');
      Object.assign(a.inventory.wood,{stock,capacity:8,perHour:rate,floor});
      const b=tradeBalance({cities:[a],horizonMinutes:120,jobs:[
        project('A',{wood:first},60,'construction','a'),project('A',{wood:second},120,'military','b')]});
      const run=sent=>{
        let left=stock-sent,deficit=0;
        for(const amount of [first,second]) {
          left=Math.min(8,left+rate);
          const pay=Math.min(amount,Math.max(0,left-floor));
          deficit+=amount-pay;
          left-=pay;
        }
        return deficit;
      };
      assert.equal(b.islands[0].imports.wood,run(0));
      let best=0;
      for(let sent=1;sent<=stock-floor;sent++)if(run(sent)===0)best=sent;
      assert.equal(offer(b,'A','wood'),best);
      checked++;
    }
  assert.equal(checked,384);
});
test('un proyecto que excede el depósito queda identificado para revisión',()=>{
  const input=sample();
  input.jobs=[project('B',{wood:5001})];
  const b=tradeBalance(input);
  assert.ok(b.reviews.some(x=>x.reason==='project_exceeds_capacity'));
  assert.equal(shipments(b).projects[0].status,'review');
});
test('el coste de una unidad fraccionaria de consumo se redondea una vez hacia arriba',()=>{
  const a=city('A','sulfur',0,0.25);
  const b=tradeBalance({cities:[a],horizonMinutes:5,bufferMinutes:0});
  assert.equal(b.imports[0].requested,1);
  assert.equal(b.dailyWine.demand,6);
});
