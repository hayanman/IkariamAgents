import test from 'node:test';
import assert from 'node:assert/strict';
import {resources} from '../src/catalog.mjs';
import {tradeBalance} from '../src/trade-balance.mjs';
import {multiTripPlan} from '../src/multi-trip.mjs';
import {constructionReport} from '../src/construction.mjs';

const knownAt='2026-02-02T23:59:00Z';
function city(cityId,specialty='marble',wood=0,production=0) {
  const inventory=Object.fromEntries(resources.map(k=>[k,{stock:k==='wood'?wood:k==='wine'?200:0,
    capacity:5000,perHour:k==='wood'?production:0}]));
  return {cityId,islandId:cityId,specialty,inventory,tavern:{actual:10}};
}
const job=(id,cityId,wood,kind='construction',priority,dueMinutes=30)=>
  ({id,kind,cityId,costs:{wood},priority,dueMinutes});
const lane=(from='A',to='B',outboundSeconds=120,returnSeconds=180)=>
  ({from,to,outboundSeconds,ownership:returnSeconds?'external':'own',returnSeconds,open:true});
function fixture() {
  const cities=[city('A','wine',1000,1),city('B'),city('C','sulfur')];
  const jobs=[job('obra','B',250)];
  const data={cities,jobs,horizonMinutes:30,bufferMinutes:0};
  const options={knownAt,lanes:[lane()],fleet:{availableShips:1,perShip:100},
    ports:{A:{loadPerMinute:100},B:{unloadPerMinute:0},C:{unloadPerMinute:0}}};
  return {data,options};
}
const run=({data,options})=>multiTripPlan(tradeBalance(data),options);
const schedule=result=>result.voyages.map(v=>[v.seconds.start,v.seconds.depart,v.seconds.arrive,
  v.seconds.delivered,v.seconds.released,v.load]);

test('entre ciudades propias el mercante se reutiliza al entregar, sin especificar vuelta',()=>{
  const x=fixture();
  x.options.lanes=[{from:'A',to:'B',outboundSeconds:120,open:true}];
  const r=run(x);
  assert.deepEqual(schedule(r),[[0,60,180,180,180,100],[180,240,360,360,360,100],[360,390,510,510,510,50]]);
  assert.ok(r.voyages.every(v=>v.ownership==='own'&&v.timestamps.released===v.timestamps.delivered));
  assert.equal(r.remaining,0);
});
test('una flota compartida respeta la vuelta solo al transportar con otro jugador',()=>{
  const x=fixture();
  x.data.jobs=[job('obra','B',200),job('mil','C',100,'military')];
  x.options.lanes=[lane('A','B',120,0),lane('A','C',120,90)];
  x.options.modeChanges=[{atSeconds:180,mode:'war'}];
  const r=run(x);
  assert.deepEqual(r.voyages.map(v=>[v.ownership,v.seconds.start,v.seconds.delivered,v.seconds.released]),
    [['own',0,180,180],['external',180,360,450],['own',450,630,630]]);
});
test('se rechazan una vuelta ficticia entre ciudades propias y la liberación instantánea con terceros',()=>{
  for(const entry of [{ownership:'own',returnSeconds:60},{returnSeconds:60},{ownership:null},
    {ownership:'other'},{ownership:'external'},{ownership:'external',returnSeconds:0}]) {
    const x=fixture();
    x.options.lanes=[{from:'A',to:'B',outboundSeconds:120,open:true,...entry}];
    assert.throws(()=>run(x));
  }
});
test('con otro jugador un barco completa tres viajes, la última entrega permite la obra antes del regreso',()=>{
  const input=fixture(),balance=tradeBalance(input.data),r=multiTripPlan(balance,input.options);
  assert.deepEqual(schedule(r),[[0,60,180,180,360,100],[360,420,540,540,720,100],[720,750,870,870,1050,50]]);
  assert.equal(r.voyages[0].timestamps.depart,'2026-02-03T00:00:00Z');
  assert.equal(r.shipLoads,3);
  assert.equal(r.peakShips,1);
  assert.equal(r.freeShips,1);
  assert.equal(r.remaining,0);
  const [project]=constructionReport(input.data.jobs,balance,r,input.options.fleet);
  assert.equal(project.readyAt,'2026-02-03T00:13:30Z');
  assert.equal(project.readyInMinutes,15);
  assert.equal(project.materials[0].arrivals[2].seconds,870);
});
test('un muelle ocupado en destino y las antiguas tasas de descarga no demoran la entrega',()=>{
  const x=fixture();
  const expected=run(x);
  x.options.ports.B={unloadPerMinute:1,busyUntilSeconds:1800};
  assert.deepEqual(run(x),expected);
  delete x.options.ports.B;
  assert.deepEqual(run(x),expected);
});
test('solo la carga se redondea hacia arriba y el plazo se aplica a la llegada',()=>{
  const x=fixture();
  x.options.ports.A.loadPerMinute=101;
  x.options.lanes[0].outboundSeconds=57;
  x.data.jobs=[job('c','B',10,'construction',80,1)];
  assert.deepEqual(schedule(run(x)),[[0,3,60,60,240,5]]);
  assert.equal(run(x).remaining,5);
});
test('una ruta reserva el muelle de origen solo durante la carga y nunca el de destino',()=>{
  const x=fixture();
  x.options.fleet.availableShips=2;
  x.options.holds=[{from:'A',to:'B',start:0,loadEnd:60,end:500,ships:1}];
  const r=run(x);
  assert.deepEqual(schedule(r)[0],[60,120,240,240,420,100]);
  assert.equal(r.voyages[1].seconds.start,420);
  x.options.holds[0].loadEnd=501;
  assert.throws(()=>run(x));
});
test('un último barco puede seguir regresando al final, sin volver a aparecer disponible',()=>{
  const x=fixture();
  x.data.horizonMinutes=x.data.jobs[0].dueMinutes=3;
  const r=run(x);
  assert.equal(r.freeShips,0);
  assert.equal(r.remaining,150);
  assert.equal(r.voyages[0].seconds.delivered,180);
});
test('protege los barcos de una ruta futura incluso antes del inicio de la reserva',()=>{
  const x=fixture();
  x.options.holds=[{start:330,end:600,ships:1}];
  const r=run(x);
  assert.deepEqual(schedule(r).slice(0,2),[[0,30,150,150,330,50],[600,660,780,780,960,100]]);
  assert.equal(r.remaining,0);
});
test('dos orígenes distintos pueden entregar simultáneamente al mismo destino',()=>{
  const x=fixture();
  x.data.cities[2].inventory.wood={stock:100,capacity:500,perHour:1};
  x.data.cities[0].inventory.wood.stock=100;
  x.options.fleet.availableShips=2;
  x.options.ports.C.loadPerMinute=100;
  x.options.ports.B.unloadPerMinute=50;
  x.options.lanes.push(lane('C','B'));
  const r=run(x);
  assert.deepEqual(r.voyages.map(v=>[v.from,v.seconds.start,v.seconds.dock,v.seconds.delivered]),
    [['A',0,180,180],['C',0,180,180]]);
  assert.equal(r.remaining,50);
  assert.equal(r.minimumGap,50);
  x.options.lanes.reverse();
  assert.deepEqual(run(x),r);
});
test('dos destinos comparten el muelle de carga y nunca reservan los mismos bienes',()=>{
  const x=fixture();
  x.data.cities[0].inventory.wood.stock=140;
  x.data.jobs=[job('uno','B',90),job('dos','C',100,'military',70)];
  x.options.ports.A.busyUntilSeconds=15;
  x.options.fleet.availableShips=2;
  x.options.lanes.push(lane('A','C'));
  const r=run(x);
  assert.deepEqual(r.voyages.map(v=>[v.to,v.seconds.start,v.load]),[['C',15,100],['B',75,40]]);
  assert.equal(r.remaining,50);
});
test('la guerra reordena solo las cargas pendientes y la paz recupera las prioridades originales',()=>{
  const x=fixture();
  x.data.jobs=[job('civil','B',200,'construction',100),job('mil','C',200,'military',1)];
  x.options.lanes.push(lane('A','C'));
  x.options.modeChanges=[{atSeconds:700,mode:'peace'},{atSeconds:50,mode:'war'}];
  const r=run(x);
  assert.deepEqual(r.voyages.map(v=>[v.to,v.mode,v.lines[0].priority]),
    [['B','peace',100],['C','war',100],['B','peace',100],['C','peace',1]]);
  assert.deepEqual(r.voyages.map(v=>v.seconds.start),[0,360,720,1080]);
  assert.equal(r.requests.find(q=>q.id==='mil').basePriority,1);
});
test('el modo se aplica justo al volver el barco y las peticiones sin puerto siguen pendientes',()=>{
  const x=fixture();
  x.data.jobs=[job('civil','B',200),job('mil','C',100,'military')];
  x.options.lanes.push(lane('A','C'));
  x.options.modeChanges=[{atSeconds:360,mode:'war'}];
  assert.deepEqual(run(x).voyages.map(v=>v.to),['B','C','B']);
  x.options.lanes[1].open=false;
  const r=run(x);
  assert.equal(r.remaining,100);
  assert.ok(r.requests.find(q=>q.id==='mil').reasons.includes('port_closed'));
  assert.equal(r.voyages[1].lines[0].priority,60);
});
test('el cálculo aplica la producción durante el viaje y solo repone el hueco acreditado',()=>{
  const x=fixture();
  x.data.cities[0].inventory.wood={stock:100,perHour:1000};
  x.data.jobs[0].costs.wood=300;
  const r=run(x);
  assert.deepEqual(r.voyages.map(v=>v.seconds.start),[0,360,720]);
  assert.equal(r.sources[0].replenished,200);
  assert.equal(r.sources[0].refillOnly,true);
  x.data.cities[0].inventory.wood.validMinutes=6;
  assert.equal(run(x).proposed,200);
  x.data.cities[0].inventory.wood.stock=0;
  assert.equal(run(x).proposed,0);
});
test('un productor inicialmente vacío puede cubrir un pedido entre dos revisiones de producción',()=>{
  const x=fixture();
  x.data.cities[0].inventory.wood={stock:0,perHour:60,capacity:500};
  x.data.jobs=[job('obra','B',2,'construction',60,5)];
  const r=run(x);
  assert.deepEqual(schedule(r),[[120,122,242,242,422,2]]);
  assert.equal(r.minimumGap,0);
});
test('un lote pequeño al final del plazo aprovecha la última producción utilizable',()=>{
  const x=fixture();
  x.data.cities[0].inventory.wood={stock:0,perHour:60,capacity:500};
  x.data.jobs=[job('obra','B',100,'construction',60,5)];
  const r=run(x);
  assert.deepEqual(schedule(r),[[120,122,242,242,422,2]]);
  assert.equal(r.minimumGap,98);
});

test('un viaje mixto ajusta el tiempo al total y conserva la prioridad de cada material',()=>{
  const x=fixture();
  const a=x.data.cities[0],b=x.data.cities[1];
  a.inventory.wine.perHour=10;
  b.inventory.wine.stock=5;
  x.data.jobs[0].costs={wine:30,wood:50};
  const r=run(x);
  assert.deepEqual(r.voyages[0].cargo,{wine:30,wood:50});
  assert.equal(r.voyages[0].seconds.depart,48);
  assert.deepEqual(r.voyages[0].lines.map(l=>l.priority),[60,60]);
  assert.equal(r.shipLoads,1);
});
test('la cota alta del depósito, la producción y el tránsito ya asignado limitan la recepción',()=>{
  const x=fixture();
  x.data.cities[1].inventory.wood={stock:100,upper:110,capacity:310,perHour:100};
  x.data.jobs[0].costs.wood=300;
  x.options.lanes[0]={...lane('A','B',120,0),limit:50};
  x.options.fleet.availableShips=4;
  const r=run(x);
  assert.equal(r.proposed,150);
  assert.equal(r.voyages.length,3);
  assert.ok(r.voyages.every(v=>v.load<=50));
  x.data.cities[1].inventory.wood.capacity=250;
  x.data.jobs[0].costs.wood=250;
  x.data.cities[1].inventory.wood.upper=246;
  const s=run(x);
  assert.equal(s.remaining,100);
  assert.ok(s.requests[0].reasons.includes('no_space'));
});
test('sin capacidad, con un envío pendiente o una revisión global no se programa una carga',()=>{
  const x=fixture();
  delete x.data.cities[1].inventory.wood.capacity;
  assert.ok(run(x).requests[0].reasons.includes('space_unknown'));
  x.options.pendingDestinations=new Set(['["B","wood"]']);
  assert.deepEqual(run(x).requests[0].reasons,['existing_route']);
  x.options.blocked=true;
  assert.equal(run(x).proposed,0);
  assert.ok(run(x).requests[0].reasons.includes('review_schedule_or_shipments'));
});
test('la caducidad de la lectura del receptor se aplica al llegar',()=>{
  const x=fixture();
  x.data.cities[1].inventory.wood.validMinutes=3;
  const r=run(x);
  assert.equal(r.proposed,100);
  assert.equal(r.voyages[0].seconds.delivered,180);
});
test('las fracciones de producción se conservan y no financian dos veces un proyecto local',()=>{
  const x=fixture();
  x.data.cities[0].inventory.wood={stock:0,perHour:4.5,capacity:50};
  x.options.productionStepSeconds=37;
  const r=run(x);
  assert.equal(r.proposed,2);
  assert.equal(r.voyages[0].seconds.start,1600);
  x.data.jobs.push(job('local','A',2));
  assert.equal(run(x).proposed,0);
});
test('el vino que se repone para exportar descuenta el consumo del origen y la reserva',()=>{
  const x=fixture();
  x.data.jobs=[];
  const [a,b]=x.data.cities;
  a.inventory.wine={stock:10,capacity:500,perHour:130,held:10};
  b.inventory.wine.stock=20;
  b.tavern.actual=120;
  const r=run(x);
  assert.equal(r.requests[0].kind,'tavern');
  assert.equal(r.proposed,15);
  assert.equal(r.sources[0].replenished,15);
  assert.equal(r.requests[0].priority,90);
});
test('se conservan el escenario, los saldos y el orden de desempate al repetir la consulta',()=>{
  const x=fixture(),before=structuredClone(x);
  const a=run(x);
  assert.deepEqual(run(x),a);
  assert.deepEqual(x,before);
  x.options.fleet.availableShips=0;
  assert.equal(run(x).remaining,250);
  assert.equal(run(x).voyages.length,0);
});
test('fallan temprano las rutas, duraciones, reservas y cambios de prioridad ambiguos',()=>{
  for(const patch of [{lanes:[lane(),lane()]},{lanes:[lane('A','A')]},{lanes:[lane('A','X')]},
    {lanes:[lane('A','B',0)]},{lanes:[lane('A','B',60,-1)]},{lanes:[{...lane(),returnSeconds:undefined}]},
    {ports:{A:{loadPerMinute:100},B:{unloadPerMinute:-1}}},{ports:{A:{loadPerMinute:0},B:{unloadPerMinute:0}}},
    {modeChanges:[{atSeconds:2,mode:'war'},{atSeconds:2,mode:'peace'}]},{modeChanges:[{atSeconds:4,mode:'other'}]},
    {holds:[{ships:1,start:40,end:39}]},{batchShips:0},{productionStepSeconds:0},
    {fleet:{availableShips:2,perShip:0}},{knownAt:'ayer'}]) {
    const x=fixture();
    Object.assign(x.options,patch);
    assert.throws(()=>run(x));
  }
});
test('barrido independiente de calendarios con dos orígenes, dos destinos, reserva y cambios de prioridad',()=>{
  let checked=0;
  for(const count of [1,2,4,7])for(const rate of [40,110])for(const busy of [0,80,150])
    for(const back of [0,45,165])for(const batchShips of [1,3]) {
      const x=fixture();
      x.data.cities.push(city('D','wine',256,rate));
      x.data.jobs=[job('obra','B',521),job('mil','C',144,'military')];
      const {options}=x;
      options.fleet.availableShips=count;
      options.ports={A:{loadPerMinute:rate},D:{loadPerMinute:rate*2},
        B:{busyUntilSeconds:busy},C:{busyUntilSeconds:busy}};
      options.lanes=['A','D'].flatMap(a=>['B','C'].map(b=>lane(a,b,b==='C'?52:76,back)));
      options.holds=[{start:710,end:920,ships:1}];
      options.batchShips=batchShips;
      options.modeChanges=[{atSeconds:555,mode:'war'}];
      const r=run(x);
      const ships=new Array(1801).fill(0);
      for(let t=710;t<920;t++)ships[t]=1;
      const ports=new Map(Object.keys(options.ports).map(id=>[id,new Uint8Array(1801)]));
      let total=0;
      for(const v of r.voyages) {
        const {start,depart,arrive,dock,delivered,released}=v.seconds;
        assert.equal(v.load,Object.values(v.cargo).reduce((s,n)=>s+n,0));
        assert.equal(v.ships,Math.ceil(v.load/100));
        assert.equal(depart-start,Math.ceil(v.load*60/options.ports[v.from].loadPerMinute));
        assert.equal(arrive-depart,v.to==='C'?52:76);
        assert.equal(arrive,delivered);
        assert.equal(dock,arrive);
        assert.equal(released-delivered,back);
        assert.ok(delivered<=1800);
        for(let t=start;t<Math.min(1801,released);t++)assert.ok((ships[t]+=v.ships)<=count);
        for(let t=start;t<depart;t++)assert.equal(ports.get(v.from)[t]++,0);
        total+=v.load;
      }
      assert.equal(r.proposed,total);
      assert.equal(r.remaining+total,665);
      assert.ok(r.minimumGap<=r.remaining);
      checked++;
    }
  assert.equal(checked,144);
});

function variableFleet() {
  const x=fixture();
  x.options.lanes=[lane('A','B',120,0)];
  x.options.ports.A.loadPerMinute=600;
  x.data.cities[0]=city('A','wine',4000,1);
  x.data.jobs=[job('obra','B',1800)];
  x.options.fleet={observedAt:knownAt,purchasedShips:1,bonusShips:1,busyShips:0,upgradeLevel:0};
  return x;
}
test('el calendario conserva lo cargado y aplica el cambio de capacidad al siguiente viaje',()=>{
  const x=variableFleet();
  x.options.fleet.bonusUntil='2026-02-03T00:00:00Z';
  x.options.fleet.changes=[{at:'2026-02-03T00:00:05Z',upgradeLevel:5}];
  const r=run(x);
  assert.deepEqual(r.voyages.map(v=>[v.seconds.start,v.load,v.perShip,v.ships]),
    [[0,500,500,1],[170,600,600,1],[350,600,600,1],[530,100,600,1]]);
  assert.equal(r.proposed,1800);
  assert.equal(r.peakShips,1);
  assert.equal(r.freeShips,1);
  assert.equal(constructionReport(x.data.jobs,tradeBalance(x.data),r,x.options.fleet)[0].minimumShipLoads,3);
});
test('una compra despierta el plan sin esperar al próximo muestreo de producción',()=>{
  const x=variableFleet();
  Object.assign(x.options.fleet,{purchasedShips:0,bonusShips:0,changes:[
    {at:'2026-02-03T00:00:07Z',purchasedShips:2,upgradeLevel:1}]});
  const r=run(x);
  assert.deepEqual([r.voyages[0].seconds.start,r.voyages[0].load,r.voyages[0].ships],[67,1040,2]);
});
test('un vencimiento justo al entregar es compatible, con vuelta debe cubrir también el regreso',()=>{
  const x=variableFleet();
  x.options.fleet.bonusUntil='2026-02-03T00:02:40Z';
  assert.equal(run(x).voyages[0].load,1000);
  x.options.lanes=[lane('A','B',120,1)];
  assert.equal(run(x).voyages[0].load,990);
});

test('comprobación por segundo de vencimientos, mejoras, compras, reservas y vuelta',()=>{
  const instant=s=>new Date(Date.parse(knownAt)+1000*s).toISOString().replace('.000Z','Z');
  for(const end of [40,110,220,650])for(const upgrade of [30,110,200])for(const back of [0,90]) {
    const x=variableFleet();
    x.options.lanes=[lane('A','B',120,back)];
    x.options.holds=[{start:260,end:445,ships:1}];
    x.options.fleet.bonusUntil=instant(end);
    x.options.fleet.changes=[{at:instant(upgrade),upgradeLevel:3},{at:instant(300),purchasedShips:2}];
    const plan=run(x);
    for(const v of plan.voyages) {
      const expected=v.seconds.start<upgrade?500:560;
      assert.equal(v.perShip,expected);
      assert.equal(v.ships,Math.ceil(v.load/expected));
      assert.equal(v.seconds.released,v.seconds.delivered+back);
    }
    for(let second=0;second<1800;second++) {
      const total=1+Number(second<end)+Number(second>=300);
      const used=plan.voyages.reduce((n,v)=>n+
        (v.seconds.start<=second&&second<v.seconds.released?v.ships:0),Number(second>=260&&second<445));
      assert.ok(used<=total);
    }
    assert.equal(plan.proposed+plan.remaining,1800);
  }
});
