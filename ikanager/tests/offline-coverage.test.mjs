import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createOffline,openOffline,restoreForReview} from '../src/offline-session.mjs';
import {scenario} from '../examples/offline-case.mjs';
import {constantBalance,simulateStock} from '../src/temporal.mjs';

const hour=3600;
function fixture(t,modify=()=>{}) {
  const x=scenario({units:120});
  x.page.cities[1].wine_consumption_per_hour=40;
  modify(x);
  const dir=mkdtempSync(join(tmpdir(),'supply-'));
  const sessions=[];
  t.after(()=>{
    for(const session of sessions)session.close();
    rmSync(dir,{recursive:true,force:true,maxRetries:3});
  });
  const ref=createOffline(join(dir,'live.sqlite'),x.scope,x.rules);
  function open(){
    const s=openOffline(ref,x.scope);
    sessions.push(s);
    return s;
  }
  const session=open();
  session.capture(x.page);
  const input={kind:'coverage',originId:'A',destinationId:'B',knownAt:x.at(0),
    travelSeconds:5400,horizonSeconds:7*hour,reference:'now'};
  const ask=options=>session.simulate({...input,...options});
  return {...x,dir,session,open,ask,input};
}

test('el horizonte desde la llegada cuenta también el viaje y simular nunca escribe',t=>{
  const {session:s,ask,at,open,input}=fixture(t);
  const before=s.exportCut();
  const now=ask(),later=ask({reference:'arrival'});
  assert.equal(now.status,'advisory');
  assert.equal(now.unassistedSeconds,4*hour);
  assert.deepEqual([now.minimumUnits,now.beforeArrival,now.afterArrival,now.coverageSeconds],
    [120,100,220,7*hour]);
  assert.deepEqual([later.minimumUnits,later.beforeArrival,later.afterArrival,later.coverageSeconds],
    [180,100,280,8.5*hour]);
  assert.equal(now.until,at(7*hour));
  assert.equal(later.until,at(8.5*hour));
  assert.deepEqual(ask(),now);
  assert.deepEqual(open().simulate(input),now);
  assert.deepEqual(s.exportCut(),before);
  assert.deepEqual(s.review(at(0)).commitments,[]);
});

test('la hora de agotamiento distingue llegar justo a tiempo de hacerlo un segundo tarde',t=>{
  const {ask}=fixture(t);
  const exact=ask({travelSeconds:4*hour}),late=ask({travelSeconds:4*hour+1});
  assert.deepEqual([exact.minimumUnits,exact.beforeArrival,exact.continuous],[120,0,true]);
  assert.deepEqual([late.reason,late.gapSeconds,late.minimumUnits,late.continuous],
    ['late_arrival',1,null,false]);
  assert.equal(late.unassistedSeconds,4*hour);
  assert.equal(late.recommendedUnits,null);
});

test('la reserva respeta el mínimo de origen aunque quepa el viaje en la flota',t=>{
  const {session:s,ask,plan,reservation}=fixture(t,x=>x.rules.floors=[{cityId:'A',units:800}]);
  const x=ask();
  assert.deepEqual([x.status,x.minimumUnits,x.maxUnits,x.reason],['blocked',120,100,'stock_short']);
  s.propose(plan);
  assert.equal(s.reserve(reservation).reason,'stock_short');
  assert.deepEqual(s.review(reservation.recordedAt).commitments,[]);
});

test('un depósito disminuido bloquea el viaje aunque el consumo vaya a crear hueco',t=>{
  const {ask}=fixture(t,x=>x.page.cities[1].capacity.wine=260);
  const a=ask();
  assert.deepEqual([a.reason,a.minimumUnits,a.maxUnits,a.shortBy],['space_short',120,100,20]);
  assert.equal(a.recommendedUnits,null);
});

test('la producción futura no financia el envío y el consumo de origen respeta el mínimo',t=>{
  const setup=x=>x.rules.floors=[{cityId:'A',units:700}];
  const {ask}=fixture(t,x=>{setup(x);x.page.cities[0].wine_consumption_per_hour=12;});
  assert.equal(ask().maxUnits,116);
  assert.equal(ask().reason,'stock_short');
  const growth=fixture(t,x=>{setup(x);x.page.cities[0].production_per_hour.wine=75;});
  assert.equal(growth.ask().maxUnits,200);
});

test('el mínimo de origen y el recibo de una reserva válida sobreviven a la restauración',t=>{
  const {session:s,scope,dir,ask,plan,reservation,simulation}=fixture(t,x=>
    x.rules.floors=[{cityId:'A',units:780}]);
  assert.equal(ask().maxUnits,120);
  const tooMuch=structuredClone(simulation);
  const line=tooMuch.intent.lines[0];
  line.total=line.units=121;
  assert.equal(s.simulate(tooMuch).reason,'stock_short');
  s.propose(plan);
  assert.ok(s.reserve(reservation).accepted);
  const view=s.review(reservation.recordedAt);
  assert.equal(view.balances[0].available,0);
  assert.equal(ask({knownAt:reservation.recordedAt}).reason,'check_existing_transfers');
  const {copy,anchor}=s.exportCut();
  assert.deepEqual(restoreForReview(join(dir,'history.sqlite'),scope,copy,reservation.recordedAt,anchor).view,view);
});

test('una ciudad distinta con la misma parcela impide reservar y el rechazo es reproducible',t=>{
  const {session:s,plan,reservation,open}=fixture(t);
  s.propose({...plan,slot:'dock'});
  const request={...reservation,slot:'dock',originId:'C'};
  const result=s.reserve(request);
  assert.deepEqual([result.accepted,result.reason],[false,'origin_changed']);
  const before=s.exportCut();
  assert.deepEqual(open().reserve(request),result);
  assert.deepEqual(s.exportCut(),before);
  const v=s.review(reservation.recordedAt);
  assert.equal(v.version,1);
  assert.deepEqual(v.commitments,[]);
});

test('la previsión externa de ahora no renueva el saldo observado ni autoriza su uso',t=>{
  const {session:s,scope,at,plan,reservation}=fixture(t,x=>
    x.page.cities[0].field_times['stocks.wine']=x.at(-5400));
  const forecast={...scope,cityId:'A',resource:'wine',computedAt:at(0),at:at(0),units:810};
  const query={cityId:'A',knownAt:at(0),forecast};
  const before=s.exportCut(),v=s.stockOutlook(query);
  assert.deepEqual([v.observed.units,v.forecast.units,v.fresh,v.refreshRequired],[900,810,false,true]);
  assert.equal(s.stockOutlook({knownAt:at(0),cityId:'B'}).forecast,null);
  assert.deepEqual(s.exportCut(),before);
  s.propose(plan);
  assert.equal(s.reserve(reservation).reason,'refresh_stock');
  assert.deepEqual(s.review(at(2)).commitments,[]);
  assert.equal(s.stockOutlook({cityId:'A',knownAt:at(2)}).forecast,null);
});

test('la previsión debe corresponder al mismo ámbito, ciudad, material e instante',t=>{
  const {session:s,scope,at}=fixture(t);
  const forecast={...scope,cityId:'A',resource:'wine',computedAt:at(0),at:at(0),units:810};
  for(const patch of [{cityId:'B'},{scenarioId:'other'},{worldId:'elsewhere'},{accountId:'other'},
    {resource:'wood'},{computedAt:at(1)},{at:at(1)},{units:-1},{observedAt:at(0)}])
    assert.throws(()=>s.stockOutlook({knownAt:at(0),cityId:'A',forecast:{...forecast,...patch}}));
  const unknown=s.stockOutlook({knownAt:at(0),cityId:'C'});
  assert.equal(unknown.observed,null);
  assert.equal(unknown.refreshRequired,true);
});

test('la edad se evalúa para cada campo en el segundo exacto de vencimiento',t=>{
  const {ask,at}=fixture(t,x=>x.page.cities[1].field_times['production_per_hour.wine']=x.at(-1798));
  assert.equal(ask({knownAt:at(1)}).firstExpiry,at(2));
  for(const t of [2,3]){
    const v=ask({knownAt:at(t)});
    assert.equal(v.reason,'refresh_fields');
    assert.deepEqual(v.stale,[{cityId:'B',field:'production',observedAt:at(-1798)}]);
    assert.equal(v.recommendedUnits,null);
  }
});

test('la lectura previa al corte se proyecta una sola vez y conserva su valor original',t=>{
  const {ask,session:s,at}=fixture(t,x=>x.page.cities[1].field_times['stocks.wine']=x.at(-900));
  const a=ask();
  assert.deepEqual([a.observed.units,a.estimatedNow,a.beforeArrival,a.minimumUnits],[160,150,90,130]);
  assert.equal(s.review(at(0)).balances[1].stock,160);
});

test('una fracción de segundo de corte se detecta incluso si los relojes redondeados coinciden',t=>{
  const {ask}=fixture(t,x=>{
    x.page.cities[1].stocks.wine=1;
    x.page.cities[1].wine_consumption_per_hour=3600.01;
  });
  const result=ask({travelSeconds:1,horizonSeconds:2});
  assert.equal(result.reason,'late_arrival');
  assert.ok(result.gapSeconds>0&&result.gapSeconds<1);
});

test('redondeo hacia arriba de una fracción mínima y sin margen artificial al llegar',t=>{
  const {ask}=fixture(t,x=>x.page.cities[1].wine_consumption_per_hour=40.000001);
  assert.equal(ask().minimumUnits,121);
  assert.ok(ask().coverageSeconds>7*hour);
  assert.equal(ask({travelSeconds:4*hour}).reason,'late_arrival');
});

test('el saldo ya cubre el plazo o la producción compensa el consumo',t=>{
  const {ask}=fixture(t);
  const x=ask({travelSeconds:6*hour,horizonSeconds:4*hour});
  assert.deepEqual([x.status,x.minimumUnits,x.ships,x.continuous],['covered',0,0,true]);
  const growth=fixture(t,x=>x.page.cities[1].production_per_hour.wine=40);
  const y=growth.ask();
  assert.deepEqual([y.minimumUnits,y.unassistedSeconds,y.coverageSeconds,y.ships],[0,null,null,0]);
});

test('flota caducada y pérdida del bonus producen motivos distintos',t=>{
  const {ask,at}=fixture(t,x=>Object.assign(x.page.fleet,{purchasedShips:0,bonusShips:1,bonusUntil:x.at(2)}));
  assert.equal(ask().firstExpiry,at(2));
  assert.equal(ask({knownAt:at(1)}).ships,1);
  assert.equal(ask({knownAt:at(2)}).reason,'fleet_short');
  const old=fixture(t,x=>x.page.fleet.observedAt=x.at(-1800));
  assert.equal(old.ask().reason,'refresh_fleet');
});

test('una segunda sesión desfasada debe sincronizarse antes de simular o consultar',t=>{
  const {session:s,input,open,at,plan}=fixture(t);
  const other=open();
  s.propose(plan);
  const query={...input,knownAt:at(1)};
  assert.throws(()=>other.simulate(query),{code:'stale_session'});
  assert.throws(()=>other.stockOutlook({cityId:'A',knownAt:at(1)}),{code:'stale_session'});
  other.synchronize(at(1));
  assert.deepEqual(other.simulate(query),s.simulate(query));
});

test('reloj, ruta, objetivo y mínimos inválidos se rechazan sin alterar el corte',t=>{
  const {ask,session:s,at}=fixture(t);
  const before=s.exportCut();
  for(const bad of [{reference:'unknown'},{horizonSeconds:0},{travelSeconds:0},{travelSeconds:0.1},
    {originId:'B'},{knownAt:at(-1)},{at:at(1)},{forecast:100}])assert.throws(()=>ask(bad));
  assert.equal(ask({originId:'C'}).reason,'missing_city');
  assert.deepEqual(s.exportCut(),before);
  for(const floors of [null,[{cityId:'A',units:-1}],[{cityId:'A',units:1},{cityId:'A',units:2}]])
    assert.throws(()=>fixture(t,x=>x.rules.floors=floors));
});


function renew(page,at,t) {
  const x=structuredClone(page);
  x.recordedAt=x.fleet.observedAt=at(t);
  x.captureId='renew-'+t;
  for(const c of x.cities)for(const path of Object.keys(c.field_times))c.field_times[path]=at(t);
  return x;
}

test('reducir la capacidad después de proponer exige recalcular antes de reservar',t=>{
  const {session:s,ask,page,at,plan,reservation}=fixture(t);
  assert.equal(ask().recommendedUnits,120);
  s.propose(plan);
  const updated=renew(page,at,2);
  updated.cities[1].capacity.wine=200;
  s.capture(updated);
  assert.equal(s.reserve(reservation).reason,'version_conflict');
  const current=ask({knownAt:at(2)});
  assert.equal(current.reason,'space_short');
  assert.equal(current.maxUnits,40);
  assert.deepEqual(s.review(at(2)).commitments,[]);
});

test('un saldo simultáneo al débito conserva la protección hasta una lectura posterior',async t=>{
  const {session:s,at,page,plan,request,reservation}=fixture(t);
  s.propose(plan);
  s.reserve(reservation);
  await s.tryOnce(request,at(3),()=>{});
  const evidence=(kind,source,details,time)=>s.recordEvidence({kind:'evidence',eventId:'ev-'+kind,
    recordedAt:at(time),fact:{kind,source,evidenceId:'source-'+kind,movementId:'trip',
      observedAt:at(4),...details}});
  const refresh=t=>{
    const updated=renew(page,at,t);
    updated.cities[0].stocks.wine=780;
    s.capture(updated);
    return s.review(at(t)).balances[0];
  };
  refresh(4);
  evidence('link','review',{caseId:request.attemptId,basis:'Cotejo sintético'},5);
  evidence('debit','port',{originId:'A',destinationId:'B',cargo:{wine:120},at:at(4)},6);
  const first=s.review(at(6)).balances[0];
  assert.deepEqual([first.stock,first.debited,first.available],[780,120,660]);
  const next=refresh(7);
  assert.deepEqual([next.stock,next.debited,next.available],[780,0,780]);
});


test('un total parcial de flota no prolonga la vigencia de un bonus anterior',t=>{
  const {session:s,page,ask,at}=fixture(t,x=>Object.assign(x.page.fleet,{bonusShips:1,bonusUntil:x.at(10)}));
  const next=renew(page,at,1);
  next.fleet={observedAt:at(1),total:3,free:3,upgradeLevel:0};
  s.capture(next);
  const a=ask({knownAt:at(1)});
  assert.equal(ask({knownAt:at(10)}).reason,'refresh_fleet');
  assert.equal(a.firstExpiry,at(10));
});

test('el mínimo de 144 escenarios concuerda con el simulador temporal de eventos',()=>{
  const {at}=scenario();
  const series={worldId:'test',accountId:'practice',cityId:'B',resource:'wine'};
  for(const units of [1,3,7,9])for(const consumptionPerHour of [1.25,2.4,6.1])
    for(const travel of [1,1800,3600,7200])for(const end of [3600,7200,18000]) {
      const rates={capacity:500,productionPerHour:0.25,consumptionPerHour};
      const {minimumUnits}=constantBalance({...rates,units,ageSeconds:0}).coverage(travel,end);
      function covers(n) {
        const changes=n?[{...series,at:at(travel),id:'voyage',kind:'import',state:'planned',
          units:n,recordedAt:at(0)}]:[];
        const v=simulateStock({...rates,knownAt:at(0),targetAt:at(end),maxAgeMinutes:1,
          reading:{...series,units,observedAt:at(0),recordedAt:at(0),readingId:'start'},
          changes,includePlanned:true});
        assert.ok(['estimated','scenario'].includes(v.status));
        return v.unmet===0;
      }
      if(minimumUnits===null)assert.equal(covers(100),false);
      else {
        assert.ok(covers(minimumUnits));
        if(minimumUnits)assert.equal(covers(minimumUnits-1),false);
      }
    }
});
