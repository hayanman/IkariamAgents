import { test } from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import { openLedger } from '../src/store.mjs';
import { bounds, calibrate, errorOf, horizon, reviewBy } from '../src/uncertainty.mjs';

const account = {worldId:'w', accountId:'a'};
const A = {...account, cityId:'A', name:'Ciudad A', resource:'wine'};
const B = {...A, cityId:'B', name:'Ciudad B'};
const t0 = Date.parse('2026-01-01T10:00:00Z');
const at = seconds => new Date(t0 + 1000 * seconds).toISOString().replace('.000Z','Z');
const h = n => at(n * 3600);
const policy = {lastFullAt:h(0)};
const rates = {productionPerHour:100, consumptionPerHour:60, capacity:10000};
const idle = {productionPerHour:0, consumptionPerHour:0, capacity:10000};
const ctx = (now, target = now, config = rates) => ({...config, knownAt:h(now), targetAt:h(target)});
function observe(db, hour, amount, obj = A, options = {}) {
  return db.record(obj,{source:'test',eventId:'e'+hour, observedAt:h(hour), recordedAt:h(hour),
    units:amount,...options});
}
function fixture(t, amount = 2000) {
  const db = openLedger(':memory:');
  t.after(() => db.close());
  for (const city of [A,B]) db.saveCity(city);
  if (amount != null) observe(db,0,amount);
  return {db, risk: db.uncertainty, extra: db.observations};
}
const page = (id, when, facts) => ({...account, source:'transport',captureId:id,recordedAt:h(when),
  cities: [{id:'A',...facts}]});
const form = {stocks:{wine:2000,wood:4000},production_per_hour:{wine:100},capacity:{wine:10000},
  wine_consumption_per_hour:60,field_times:{'stocks.wine':h(0),'stocks.wood':h(-1),
    'production_per_hour.wine':h(0),'wine_consumption_per_hour':h(0),capacity:h(0)}};
const tag = (when, classification='clean') => ({observedAt:h(when),recordedAt:h(when),classification,
  basis:'Control independiente de la prueba'});

test('la banda inicial crece del 0 al 5 % en un día', t => {
  const {risk} = fixture(t);
  for (const [hour, expected, radius] of [[0,2000,0],[1,2040,4.25],[6,2240,28],[12,2480,62],[24,2960,148]]) {
    const {band,review,controls} = risk.assess(A,ctx(0,hour),policy);
    assert.deepEqual([band.estimate,band.lower,band.upper],[expected,expected-radius,expected+radius]);
    assert.equal(controls,0);
    assert.deepEqual(review,{at:h(24),reason:'daily',status:'wait',waitSeconds:86400});
  }
  assert.equal(risk.assess(A,ctx(0,25),policy).reason,'outside_horizon');
  assert.equal(risk.assess(A,ctx(24),policy).reason,'expired');
});

test('una tasa decreciente no estrecha la banda por acercarse a cero', () => {
  assert.equal(bounds(0,2000,4000,43200).upper,50);
  assert.equal(bounds(0,0,100,60).upper,1);
  assert.equal(bounds(0,0,100,60).lower,0);
  assert.equal(bounds(100,50,100,3600).upper,100);
  assert.equal(bounds(3,3,100,0).lower,3);
  assert.throws(() => bounds(101,0,100,3600));
  assert.equal(horizon(h(0),h(.5)),30);
  assert.equal(horizon(h(0),at(1801)),90);
  assert.equal(horizon(h(0),at(86401)),null);
});

test('el signo de cada fallo protege una decisión diferente', () => {
  const b = bounds(2000,2000,3000,86400);
  assert.equal(errorOf(b,1870).over,0.065);
  assert.equal(errorOf(b,2450).under,0.225);
  assert.equal(errorOf(b,1900).below,false);
  assert.equal(errorOf(b,2100).above,false);
});

test('el plazo descuenta acceso, carga, viaje y seguridad de la reserva', t => {
  const {risk} = fixture(t,240);
  const review = risk.assess(A,ctx(0,0,{...rates,productionPerHour:0}),
    {...policy,reserve:60,leadMinutes:120}).review;
  assert.equal(review.reason,'reserve');
  assert.equal(review.at,at(3511));
  assert.equal(review.riskAt,at(10711));
  assert.equal(review.deadline,review.at);
  const late = risk.assess(A,ctx(1,1,{...rates,productionPerHour:0}),
    {...policy,reserve:60,leadMinutes:120}).review;
  assert.equal(late.status,'check_now');
  assert.equal(late.at,h(1));
  assert.equal(late.deadline,at(3511));
});

test('la capacidad y el espacio necesario pueden adelantar una visita', t => {
  const {risk} = fixture(t);
  const r = risk.assess(A,ctx(0,0,{...rates,capacity:3000}),{...policy,freeSpace:200,leadMinutes:60});
  assert.equal(r.review.reason,'capacity');
  assert.ok(r.review.waitSeconds > 0 && r.review.waitSeconds < 19*3600);
  const first = r.review.waitSeconds + 3600;
  const upper = s => (2000+40*s/3600)*(1+0.05*s/86400);
  assert.ok(upper(first-1)<2800 && upper(first)>=2800);
});

test('una necesidad dentro del intervalo pide contraste y los compromisos cuentan una vez', t => {
  const {risk} = fixture(t);
  const withCost = cost => risk.assess(A,ctx(0,6),{...policy,cost,reserve:100,committed:200});
  assert.equal(withCost(1912).decision,'sufficient');
  assert.equal(withCost(1950).decision,'uncertain');
  assert.equal(withCost(1950).review.reason,'decision_uncertain');
  assert.equal(withCost(1970).decision,'insufficient');
  assert.equal(risk.assess(A,ctx(0),{...policy,critical:true}).review.reason,'critical');
});

test('revisión integral, caducidad de entrada y ausencia del último parte', t => {
  const {risk} = fixture(t);
  assert.equal(risk.assess(A,ctx(2)).review.reason,'no_full_review');
  assert.equal(risk.assess(A,ctx(2),{lastFullAt:h(-22)}).review.status,'check_now');
  assert.equal(risk.assess(A,ctx(2),{...policy,validUntil:h(3)}).review.at,h(3));
  assert.equal(risk.assess(A,{...ctx(0),maxAgeMinutes:45},policy).review.at,h(.75));
  assert.equal(risk.assess(A,ctx(2),{...policy,validUntil:h(1)}).reason,'expired');
  assert.throws(() => risk.assess(A,ctx(0),{lastFullAt:h(1)}));
  assert.throws(() => risk.assess(A,ctx(0),{...policy,leadMinutes:-1}));
  assert.throws(() => risk.assess(A,ctx(0),{...policy,cost:-1}));
  assert.throws(() => risk.assess(A,ctx(2,1),policy));
});

test('una sola respuesta actualiza varios campos, respeta sus horas y no guarda datos ajenos', t => {
  const {db,risk,extra} = fixture(t,null);
  const p = page('P',.25,{...form,extras:{unrelated:'ignored'}});
  assert.deepEqual(extra.capture(account,p),{inserted:5,duplicates:0,skipped:0});
  assert.deepEqual(extra.capture(account,{...p,recordedAt:h(1)}),{inserted:0,duplicates:5,skipped:0});
  assert.equal(db.latest(A,h(1)).reading.recorded_at,h(.25));
  assert.equal(extra.latest(A,'stocks.wood',h(1)).observedAt,h(-1));
  assert.equal(extra.latest(A,'stocks.wine',h(0)).status,'no_reading');
  assert.equal(risk.assess(A,ctx(1,6,{}),policy).band.estimate,2240);
  assert.equal(risk.assess({...A,resource:'wood'},ctx(1,2,idle),policy).band.estimate,4000);
  assert.throws(()=>extra.latest(A,'extras',h(1)));
  assert.equal(extra.latest(B,'stocks.wine',h(1)).status,'no_reading');
});

test('los campos ausentes, sin hora o futuros no sustituyen al último valor conocido', t => {
  const {extra} = fixture(t);
  const part = page('P',2,{stocks:{wine:null,marble:20,wood:15,sulfur:0,crystal:25},
    field_times:{'stocks.wine':h(1),'stocks.wood':h(3),'stocks.sulfur':h(1),'stocks.crystal':'bad'}});
  assert.deepEqual(extra.capture(account,part),{inserted:1,duplicates:0,skipped:4});
  assert.equal(extra.latest(A,'stocks.sulfur',h(2)).units,0);
  assert.equal(extra.latest(A,'stocks.wine',h(2)).units,2000);
});

test('las versiones antiguas o cacheadas no rejuvenecen el dato, conflictos y lotes son seguros', t => {
  const {extra,risk} = fixture(t);
  extra.capture(account,page('old',2,{stocks:{wine:1600},field_times:{'stocks.wine':h(-2)}}));
  assert.equal(extra.latest(A,'stocks.wine',h(2)).observedAt,h(0));
  assert.throws(()=>extra.capture(account,page('old',2,{stocks:{wood:10,wine:1900},
    field_times:{'stocks.wine':h(-2),'stocks.wood':h(0)}})));
  assert.equal(extra.latest(A,'stocks.wood',h(2)).status,'no_reading');
  extra.capture(account,page('different',2,{stocks:{wine:2100},field_times:{'stocks.wine':h(0)}}));
  assert.equal(risk.assess(A,ctx(2),policy).reason,'conflict');
  assert.throws(()=>extra.capture(account,{...page('X',1,form),worldId:'another'}));
  assert.throws(()=>extra.capture(account,{...page('X',1,form),accountId:'another'}));
});

test('una tasa nueva nunca se aplica retrospectivamente a un saldo viejo', t => {
  const {risk,extra} = fixture(t,null);
  extra.capture(account,page('A',0,form));
  extra.capture(account,page('B',1,{wine_consumption_per_hour:90,field_times:{wine_consumption_per_hour:h(1)}}));
  assert.equal(risk.assess(A,ctx(1,1,{}),policy).reason,'changed_input');
  extra.capture(account,page('C',2,{stocks:{wine:2020},field_times:{'stocks.wine':h(2)}}));
  assert.equal(risk.assess(A,ctx(2,3,{}),policy).band.estimate,2030);
  assert.equal(risk.assess(A,ctx(2,3,{}),policy).review.at,h(24));
});

test('la captura oportunista contrasta una curva anterior y renueva solo el dato visto', t => {
  const {risk,extra} = fixture(t,null);
  extra.capture(account,page('A',0,form));
  assert.equal(risk.watch(A,ctx(0,0,{}),policy).inserted,true);
  const next=page('new',6,{stocks:{wine:2235},field_times:{'stocks.wine':h(6)}});
  extra.capture(account,next);
  extra.capture(account,next);
  const [check] = risk.audit(A,h(6));
  assert.deepEqual([check.band.estimate,check.actual,check.error],[2240,2235,5]);
  assert.equal(check.classification,'unexplained');
  const r = risk.assess(A,ctx(6,12,{}),policy);
  assert.equal(r.band.estimate,2475);
  assert.equal(r.observedAt,h(6));
  assert.equal(r.review.waitSeconds,18*3600);
  assert.equal(extra.latest(A,'stocks.wood',h(6)).observedAt,h(-1));
  assert.equal(risk.audit(A,h(6)).length,1);
});

test('una previsión se congela una sola vez, los cálculos exploratorios no enseñan', t => {
  const {db,risk} = fixture(t);
  risk.assess(A,ctx(0,6),policy);
  observe(db,2,2080);
  assert.equal(risk.audit(A,h(2)).length,0);
  assert.equal(risk.watch(A,ctx(2,6),policy).inserted,true);
  assert.equal(risk.watch(A,ctx(2,6),policy).inserted,false);
  assert.throws(()=>risk.watch(A,ctx(2,2,idle),policy),/congelado/);
  observe(db,3,2160);
  assert.equal(risk.audit(A,h(3))[0].band.estimate,2120);
});

test('el retraso del parte y el dictamen posterior respetan el corte de conocimiento', t => {
  const {db,risk} = fixture(t);
  risk.watch(A,ctx(0),policy);
  observe(db,1,1700,A,{recordedAt:h(2)});
  assert.equal(risk.audit(A,h(1)).length,0);
  assert.equal(risk.assess(A,ctx(2),policy).review.reason,'unexplained_miss');
  const label={...tag(1,'manual'),recordedAt:h(3)};
  assert.equal(risk.classify(A,label).inserted,true);
  assert.equal(risk.classify(A,label).inserted,false);
  assert.throws(()=>risk.classify(A,{...label,classification:'clean'}));
  assert.equal(risk.audit(A,h(2.5))[0].classification,'unexplained');
  assert.equal(risk.audit(A,h(3))[0].classification,'manual');
  const r=risk.assess(A,ctx(3,3.1),policy);
  assert.equal(r.review.status,'wait');
  assert.equal(r.operational.n,0);
  const matching=risk.assess(A,ctx(1.5,2),policy);
  assert.equal(matching.operational.n,0);
  assert.equal(risk.audit(A,h(3))[0].below,true);
});

test('la última curva previa cuenta una vez y una lectura simultánea queda fuera', t => {
  const {db,risk} = fixture(t);
  risk.watch(A,ctx(0),policy);
  risk.watch(A,ctx(1),policy);
  observe(db,2,2080);
  risk.watch(A,ctx(2),policy);
  observe(db,2,2080,A,{source:'other'});
  const audit = risk.audit(A,h(2));
  assert.equal(audit.length,1);
  assert.equal(audit[0].knownAt,h(1));
  assert.equal(audit[0].error,0);
});

test('una lectura en conflicto y una previsión fuera del plazo no generan controles', t => {
  const {db,risk} = fixture(t);
  risk.watch(A,{...ctx(0),maxAgeMinutes:120},policy);
  observe(db,1,2050); observe(db,1,2010,A,{source:'other'});
  observe(db,3,2100);
  assert.equal(risk.audit(A,h(4)).length,0);
  assert.throws(()=>risk.classify(A,tag(1)));
  assert.throws(()=>risk.classify(A,{...tag(3),basis:''}));
});

test('una transferencia manual cuenta en el error operativo y no estrecha la banda', t => {
  const {db,risk} = fixture(t);
  risk.watch(A,ctx(0),policy);
  observe(db,1,1740);
  risk.classify(A,tag(1,'manual'));
  const r = risk.assess(A,ctx(1,2),policy);
  assert.equal(r.controls,0);
  assert.equal(r.operational.n,1);
  assert.equal(r.operational.below,1);
  assert.equal(r.operational.mae,300);
  assert.equal(r.operational.coverage,0);
});

test('los controles limpios se separan por ciudad, recurso, tasas y horizonte', t => {
  const {db,risk} = fixture(t);
  risk.watch(A,ctx(0),policy);
  observe(db,1,1840);
  risk.classify(A,tag(1));
  observe(db,1,1840,B);
  const forecast = risk.assess(A,ctx(1,2),policy);
  assert.equal(forecast.controls,1);
  assert.equal(forecast.band.down,200/2040);
  assert.ok(forecast.band.up<.01);
  assert.equal(risk.assess(B,ctx(1,2),policy).controls,0);
  assert.equal(risk.assess(A,ctx(1,2,idle),policy).controls,0);
  assert.equal(risk.assess(A,ctx(1,1.25),policy).controls,0);
  assert.equal(risk.assess(A,ctx(1,5),policy).band.down,200/2040);
  assert.equal(risk.audit({...A,resource:'wood'},h(2)).length,0);
});

test('el aviso manual de H1.5.3 bloquea la apertura y excluye una etiqueta limpia incorrecta', t => {
  const {db,risk} = fixture(t);
  risk.watch(A,ctx(0),policy);
  db.shipments.ingest(account,[{kind:'session',source:'player',evidenceId:'s',
    observedAt:h(.5),recordedAt:h(.5)}]);
  assert.equal(risk.assess(A,ctx(.5),policy).reason,'unresolved');
  observe(db,1,1800);
  risk.classify(A,tag(1));
  assert.equal(risk.audit(A,h(1))[0].classification,'intervened');
  assert.equal(risk.assess(A,ctx(1,2),policy).controls,0);
});

test('un descuento conocido pasa una vez por el motor y una prueba tardía corrige la clasificación', t => {
  const {db,risk} = fixture(t);
  risk.watch(A,ctx(0),policy);
  observe(db,1,1740);
  risk.classify(A,tag(1));
  const evidence={kind:'debit',source:'port',evidenceId:'p1',movementId:'m1',originId:'A',
    destinationId:'B',cargo:{wine:300},at:h(.5),observedAt:h(.5),recordedAt:h(1.5)};
  db.shipments.ingest(account,[evidence,evidence]);
  assert.equal(risk.audit(A,h(1))[0].classification,'clean');
  assert.equal(risk.audit(A,h(2))[0].classification,'intervened');
  assert.equal(risk.assess(A,ctx(2),policy).band.estimate,1780);
  assert.equal(risk.assess(A,ctx(2,2.25),policy).controls,0);
});

test('un cambio anunciado acorta la vigilancia y no acredita la tasa futura', t => {
  const {risk} = fixture(t);
  const c={...A,kind:'conditions',state:'planned',id:'change',at:h(3),recordedAt:h(0),...idle};
  const r=risk.assess(A,{...ctx(0),changes:[c]},{...policy,leadMinutes:30});
  assert.equal(r.review.at,h(2.5));
  assert.equal(r.review.reason,'change_pending');
  assert.equal(risk.assess(A,{...ctx(0,3),changes:[c]},policy).reason,'outside_horizon');
  assert.equal(risk.assess(A,{...ctx(3),changes:[c]},policy).reason,'unresolved');
  assert.throws(()=>risk.assess(A,{...ctx(0),changes:[{...c,kind:'import'}]},policy));
});

test('el cálculo conserva los estados de bloqueo sin emitir una cifra', t => {
  const {risk,db} = fixture(t,null);
  assert.equal(risk.assess(A,ctx(0),policy).reason,'no_reading');
  observe(db,0,2000);
  const r=risk.assess(A,ctx(0,0,{}),policy);
  assert.equal(r.reason,'missing_rate');
  assert.equal(r.band,undefined);
  assert.equal(r.review.status,'check_now');
  assert.equal(risk.assess(A,ctx(0,0,{...rates,capacity:null}),policy).reason,'missing_capacity');
  assert.equal(risk.assess(A,ctx(0,0,{...rates,capacity:1000}),policy).reason,'inconsistent_capacity');
});

test('se conservan el pronóstico, la observación y el dictamen al reabrir SQLite', () => {
  const dir=mkdtempSync(join(tmpdir(),'ikanager-uncertainty-'));
  const path=join(dir,'ledger.sqlite');
  let db;
  try {
    db=openLedger(path); db.saveCity(A);
    observe(db,0,2000); db.uncertainty.watch(A,ctx(0),policy); db.close(); db=null;
    db=openLedger(path);
    observe(db,1,2040); db.uncertainty.classify(A,tag(1)); db.close(); db=null;
    db=openLedger(path);
    const r=db.uncertainty.assess(A,ctx(1,2),policy);
    assert.equal(r.controls,1);
    assert.equal(r.operational.coverage,1);
  } finally { db?.close(); rmSync(dir,{recursive:true,force:true}); }
});

function controls(n, spacing = 6) {
  return Array.from({length:n}, (_,i) => ({
    observedAt:h(i*spacing), targetAt:h(i*spacing + .5), classification:'clean',
    horizon:30, over:0, under:0, absolute:0, below:false, above:false
  }));
}

test('la tasa baja por etapas con suficientes controles separados y días diferentes', () => {
  const daily = samples => calibrate(samples).tiers[0].daily;
  assert.equal(daily(controls(19)),.05);
  assert.equal(daily(controls(20,.5)),.05);
  assert.equal(daily(controls(20)),.03);
  assert.equal(daily(controls(39)),.03);
  assert.equal(daily(controls(40)),.01);
  assert.equal(calibrate(controls(50)).tiers[0].controls,40);
  assert.equal(calibrate(controls(50)).tiers[1].daily,.05);
});

test('la reducción se reproduce con datos guardados y no se traslada a otras ciudades', t => {
  const {db,risk}=fixture(t,6000);
  for (let i=0;i<40;i++) {
    const start=i*6;
    if (i) observe(db,start,6000);
    risk.watch(A,ctx(start,start,idle),{lastFullAt:h(start)});
    observe(db,start+.5,6000);
    risk.classify(A,tag(start+.5));
    const r=risk.assess(A,ctx(start+.5,start+1,idle),{lastFullAt:h(start)});
    assert.equal(r.controls,i+1);
    assert.equal(r.band.daily,i<19?.05:i<39?.03:.01);
  }
  observe(db,235,6000,B);
  assert.equal(risk.assess(B,ctx(235,235.5,idle),{lastFullAt:h(235)}).band.daily,.05);
});

test('varios objetivos con la misma apertura no multiplican controles', () => {
  const data = controls(20).map((r,i) => ({...r,observedAt:h(0),targetAt:at(60*i+1)}));
  data[0].over=.2;
  const [tier]=calibrate(data).tiers;
  assert.equal(tier.controls,1);
  assert.equal(tier.minDown,.2);
  assert.equal(tier.operational.n,20);
});

test('el peor fallo ensancha el lado correspondiente y sale tras 40 controles completos', () => {
  const data = controls(41);
  data[0].under=.3;
  const q = calibrate(data.slice(0,40)).tiers;
  assert.ok(q.every(t => t.minUp >= .3));
  assert.equal(q[0].minDown,0);
  assert.equal(calibrate(data).tiers[0].minUp,0);
});

test('un fallo sin explicación exige revisión, su causa manual no entrena la tasa', () => {
  const rows=controls(40).map(r=>({...r,classification:'manual'}));
  rows[0]={...rows[0],below:true,classification:'unexplained',over:.5};
  const p=calibrate(rows);
  assert.equal(p.reviewRequired,true);
  assert.equal(p.tiers[0].controls,0);
  assert.equal(p.tiers[0].minDown,0);
  assert.equal(p.tiers[0].operational.coverage,39/40);
  rows.at(-1).classification='clean';
  assert.equal(calibrate(rows).reviewRequired,false);
});

test('el cambio de franja puede hacer urgente un saldo con tasa neta cero', () => {
  const profile=calibrate([{...controls(1)[0],horizon:90,targetAt:h(1),over:.25}]);
  const r=reviewBy({knownAt:h(0),observedAt:h(0),opening:1000,current:1000,net:0,
    capacity:5000,maxAgeMinutes:1440},profile,{...policy,reserve:800});
  assert.equal(r.at,at(1801));
  assert.equal(r.reason,'reserve');
});

test('una revisión mañana no protege un envío que habría que iniciar hoy', () => {
  const r=reviewBy({knownAt:h(0),observedAt:h(0),opening:2680,current:2680,net:-100,
    capacity:5000,maxAgeMinutes:1440},calibrate([]),{...policy,reserve:60,leadMinutes:180});
  assert.equal(r.reason,'reserve');
  assert.ok(r.riskAt>h(24));
  assert.ok(r.at<h(24));
});

test('el primer riesgo coincide con una búsqueda independiente segundo a segundo', () => {
  let total=0;
  // La referencia enumera instantes enteros e incorpora dos saltos de protección.
  for (const net of [-530,-55,-.25,0,.1,95,510]) for (const start of [0,1300,5200,12500])
    for (const leadMinutes of [0,10,75]) for (const opening of [1000,1700]) {
      const current=1000, capacity=1800, reserve=850, freeSpace=550;
      const data=[{...controls(1)[0],horizon:90,targetAt:h(1),over:.12},
        {...controls(1)[0],horizon:240,targetAt:h(2),under:.28}];
      const result=reviewBy({knownAt:at(start),observedAt:h(0),opening,current,net,
        capacity,maxAgeMinutes:1440},calibrate(data),
        {...policy,leadMinutes,reserve,freeSpace,validUntil:at(start+8000)});
      let expected=8000;
      for(let d=0;d<=8000+leadMinutes*60;d++) {
        const age=start+d;
        const x=Math.max(0,Math.min(capacity,current+net*d/3600));
        const scale=Math.max(opening,x), baseline=age*.05/86400;
        const down=age?Math.max(1,scale*Math.max(baseline,age>1800?.12:0)):0;
        const up=age?Math.max(1,scale*Math.max(baseline,age>5400?.28:0)):0;
        if(x-down<=reserve || x+up>=capacity-freeSpace) {
          expected=Math.max(0,d-leadMinutes*60);
          break;
        }
      }
      assert.equal(result.waitSeconds,expected,JSON.stringify({net,start,leadMinutes,opening}));
      total++;
    }
  assert.equal(total,168);
});

test('la primera fecha de revisión selecciona solo las series urgentes', t => {
  const {db,risk}=fixture(t);
  observe(db,0,240,B);
  const items = [{series:A,scenario:rates},
    {series:B,scenario:{...rates,productionPerHour:0},options:{reserve:60,leadMinutes:120}}];
  const r=risk.nextReview(account,h(0),h(0),items);
  assert.equal(r.scope,'targeted');
  assert.equal(r.at,at(3511));
  assert.deepEqual(r.items,[{cityId:'B',resource:'wine',reason:'reserve'}]);
  assert.equal(risk.nextReview(account,h(0),h(0),items.slice(0,1)).scope,'full');
  assert.equal(risk.nextReview(account,h(24),h(0),items).reason,'daily');
  assert.equal(risk.nextReview(account,h(0),null,items).status,'check_now');
  assert.throws(()=>risk.nextReview(account,h(0),h(0),[]));
  assert.throws(()=>risk.nextReview(account,h(0),h(0),[{series:{...A,accountId:'other'}}]));
});

test('la visita parcial conserva el vencimiento común aunque solo falte una hora', t => {
  const {db,risk}=fixture(t);
  observe(db,23,2999);
  const r=risk.nextReview(account,h(23),h(0),[{series:A,scenario:rates}]);
  assert.equal(r.scope,'full');
  assert.equal(r.at,h(24));
  assert.equal(r.waitSeconds,3600);
});

test('la evidencia reciente de un cargo mantiene el reloj de la observación original', t => {
  const {db,risk}=fixture(t);
  db.shipments.ingest(account,[{kind:'debit',source:'port',evidenceId:'m',movementId:'m1',
    originId:'A',destinationId:'B',cargo:{wine:300},at:h(2),observedAt:h(2),recordedAt:h(2)}]);
  const r=risk.assess(A,ctx(3,6),policy);
  assert.equal(r.observedAt,h(0));
  assert.equal(r.band.estimate,1940);
  assert.equal(r.band.lower,1915);
});

test('un cambio efectivo usa el tramo vigente de H1.5.2 al anticipar el riesgo', t => {
  const {risk}=fixture(t);
  const changed={...A,kind:'conditions',state:'confirmed',id:'change',at:h(1),recordedAt:h(1),
    ...rates,productionPerHour:0,consumptionPerHour:200};
  const r=risk.assess(A,{...ctx(2,4),changes:[changed]},policy);
  assert.equal(r.band.estimate,1440);
  assert.equal(r.review.reason,'reserve');
  assert.ok(r.review.at<h(12));
});
