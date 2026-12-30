import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,readdirSync,rmSync,renameSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {createOffline,openOffline,restoreForReview} from '../src/offline-session.mjs';
import {operationReader,createDirectory,setReaders} from '../src/operation-reader.mjs';
import {demoSession,directory,prepareDemo,provisionExample,reopen,wineExample} from '../examples/operation-query.mjs';
import {sampleEvidence} from '../examples/offline-evidence.mjs';

const denied={status:'unavailable',canWrite:false,message:'Operación no disponible'};
const snapshot=dir=>readdirSync(dir).sort().map(f=>[f,readFileSync(join(dir,f))]);
const value=s=>[s.state,s.retained.wine??0,s.ships,s.deliveries,s.space.wine??0];
const tmp=t=>{
  const dir=mkdtempSync(join(tmpdir(),'lookup-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:3}));
  return dir;
};
async function setup(t,stage='unknown') {
  const dir=tmp(t),file=directory(dir);
  createDirectory(file);
  const x=await provisionExample(dir,'viaje',stage);
  const open=copy=>{
    const s=openOffline(x.ref,x.scope,copy);
    t.after(()=>s.close());
    return s;
  };
  const query={reference:x.reference};
  function reader(seconds=90,options={}) {
    return operationReader({directory:file,authenticate:()=>demoSession,clock:()=>x.at(seconds),...options});
  }
  return {...x,dir,file,query,open,reader};
}

test('P01 · Dos procesos nuevos recuperan el mismo corte y dejan todos los archivos idénticos',async t=>{
  const {dir,ref,reference,scope,cut}=await setup(t);
  const before=snapshot(dir);
  const a=reopen(dir,reference),b=reopen(dir,reference);
  assert.deepEqual(a,b);
  assert.deepEqual(snapshot(dir),before);
  assert.equal(readFileSync(join(dir,'simulation.log'),'utf8'),'viaje\n');
  const s=openOffline(ref,scope);
  try {
    assert.deepEqual(s.exportCut(),cut);
    assert.equal(JSON.parse(cut.copy).entries.filter(e=>e.type==='attempt').length,1);
  } finally {s.close();}
  assert.deepEqual(value(a.summary),['unknown',240,1,0,240]);
  assert.equal(a.summary.cut.id,a.detail.cutId);
  assert.equal(a.summary.cut.sequence,4);
  assert.equal(a.summary.cut.version,3);
  assert.equal(a.summary.next,'identify_movement');
  assert.equal(a.summary.blockDuplicate,true);
  assert.equal(a.canWrite,false);
  assert.equal(a.summary.attempted,true);
  assert.deepEqual(a.detail.history.map(e=>e.kind),['propose','reserved','attempt']);
  assert.doesNotMatch(JSON.stringify(a),/journalId|checksum|\.sqlite|attemptId|demo-reader|recordedBy|proposalId|fileId/);
});

test('P01 · El mismo diario contiene otra operación, sin exponerla ni sumar sus efectos',async t=>{
  const {reader,query,open,at,plan}=await setup(t);
  const s=open();
  const intent=structuredClone(plan.intent);
  intent.lines[0].needId='private-line';
  s.propose({...plan,eventId:'private-id',operationId:'private-op',proposalId:'private-plan',
    intent,recordedAt:at(4),stateVersion:'3'});
  const answer=reader()(query);
  assert.deepEqual(value(answer.summary),['unknown',240,1,0,240]);
  assert.doesNotMatch(JSON.stringify(answer),/private-/);
  assert.equal(answer.detail.history.length,3);
  assert.deepEqual(reader()({alias:'private-op'}),denied);
});

test('P02 · Desambiguar después de autorizar, incluso si una opción ya no está en línea',async t=>{
  const dir=tmp(t),{live,other}=await prepareDemo(dir);
  const file=directory(dir),clock=()=>live.at(90);
  let subject='demo-reader';
  const ask=operationReader({directory:file,authenticate:()=>({...demoSession,subject}),clock});
  const alias='V-001';
  const choices=ask({alias});
  assert.equal(choices.status,'ambiguous');
  assert.deepEqual(choices.options,[{scenario:'alternativa',reference:other.reference},
    {scenario:'viaje',reference:live.reference}]);
  assert.ok(!choices.summary&&!choices.detail);
  assert.equal(ask({alias,scenario:'viaje'}).summary.state,'unknown');
  assert.equal(ask({alias,scenario:'alternativa'}).summary.state,'proposed');
  assert.notEqual(live.reference,other.reference);
  assert.match(live.reference,/^op_[a-f0-9-]{36}$/);
  renameSync(other.ref.file,other.ref.file+'.off');
  assert.deepEqual(ask({alias}),choices);
  subject='single-reader';
  assert.equal(ask({alias}).summary.reference,live.reference);
  assert.deepEqual(ask({reference:other.reference}),denied);
  assert.deepEqual(ask({alias,scenario:'alternativa'}),denied);
  assert.deepEqual(ask({alias,scenario:'no-existe'}),denied);
});

test('P02 · Una referencia ajena, desconocida o sin sesión da la misma respuesta',async t=>{
  const {query,reader}=await setup(t);
  const missing=reader()({reference:'op_00000000-0000-4000-8000-000000000000'});
  assert.deepEqual(missing,denied);
  for(const user of [null,{},'demo-reader',...['subject','worldId','accountId'].map(k=>({...demoSession,[k]:'other'}))]) {
    const ask=reader(90,{authenticate:()=>user});
    assert.deepEqual(ask(query),missing);
    assert.deepEqual(ask({alias:'V-001'}),missing);
  }
  const ask=reader();
  for(const input of [null,{},'V-001',{alias:''},...['alias','scenario','file','accountId','subject',
    'journalId','cursor','at','archive','__proto__','worldId'].map(k=>({...query,[k]:'bad'}))])
    assert.deepEqual(ask(input),missing);
});

test('P02 · El permiso se comprueba de nuevo al abrir el detalle y tras una revocación',async t=>{
  const {file,reader,reference,ref,query}=await setup(t);
  const ask=reader(),cut=ask(query).summary.cut.id;
  assert.equal(setReaders(file,ref,'V-001',[]),reference);
  assert.deepEqual(ask({...query,cut}),denied);
  assert.deepEqual(ask({alias:'V-001'}),denied);
  assert.equal(setReaders(file,ref,'V-001',[demoSession.subject]),reference);
  assert.equal(ask({...query,cut}).summary.cut.changed,false);
  assert.throws(()=>setReaders(file,ref,'V-002',[demoSession.subject]));
});

test('P03 · A los 59 s retiene carga, barco y espacio. A los 60 s los libera sin escritura',async t=>{
  const {reader,query,dir,open,cut}=await setup(t,'reserved');
  const files=snapshot(dir);
  const a=reader(59)(query),b=reader(60)({...query,cut:a.summary.cut.id});
  assert.deepEqual(value(a.summary),['reserved',240,1,0,240]);
  assert.deepEqual(value(b.summary),['expired',0,0,0,0]);
  for(const s of [a.summary,b.summary])assert.deepEqual([s.cut.sequence,s.cut.version],[3,2]);
  assert.notEqual(a.detail.cutId,b.detail.cutId);
  assert.equal(b.summary.cut.changed,true);
  assert.deepEqual(snapshot(dir),files);
  assert.deepEqual(open().exportCut(),cut);
});

test('P03 · El intento sigue protegido al vencer el plan y al caducar los campos',async t=>{
  const {reader,query,dir}=await setup(t);
  const before=snapshot(dir);
  for(const time of [59,60,1799,1800,7200]) {
    const {summary:s,detail:d}=reader(time)(query);
    assert.deepEqual(value(s),['unknown',240,1,0,240]);
    assert.ok(s.blockDuplicate&&s.attempted);
    assert.equal(s.fresh,time<1800);
    assert.ok(d.fields.every(f=>f.fresh===s.freshness[f.name]&&f.fresh===s.fresh));
    assert.equal(s.next,'identify_movement');
  }
  assert.deepEqual(snapshot(dir),before);
});

test('P03 · Capacidad antigua de B frente a saldos y flota aún vigentes',async t=>{
  const dir=tmp(t),file=directory(dir);
  createDirectory(file);
  const {page,plan,at,scope,rules}=wineExample();
  page.cities[1].field_times['capacity.wine']=at(-90);
  const ref=createOffline(join(dir,'capacity.sqlite'),scope,rules),s=openOffline(ref,scope);
  try {s.capture(page);s.propose(plan);}finally{s.close();}
  const reference=setReaders(file,ref,'V-001',[demoSession.subject]);
  const ask=operationReader({directory:file,authenticate:()=>demoSession,clock:()=>at(1710)});
  const a=ask({reference});
  assert.deepEqual(a.summary.freshness,{'wine.origin':true,'wine.destination':true,'wine.capacity':false,fleet:true});
  assert.equal(a.summary.fresh,false);
  assert.equal(a.detail.fields.find(f=>f.name==='wine.capacity').expiresAt,at(1710));
});

test('P04 · Copia aislada sin referencia externa y restauración contrastada a la hora original',async t=>{
  const {reader,query,dir,scope,cut,at}=await setup(t);
  const {copy,anchor}=cut;
  const archive={copy,at:at(90)};
  const original=reader()(query);
  const plain=reader(3600,{archive})(query);
  assert.equal(plain.status,'historical');
  assert.equal(plain.canWrite,false);
  assert.deepEqual(plain.retained,{wine:240});
  assert.equal(plain.ships,1);
  assert.ok(!plain.summary&&!plain.detail&&!plain.origin&&!plain.balances&&!plain.next);
  const file=join(dir,'review.sqlite');
  const restored=restoreForReview(file,scope,copy,at(90),anchor);
  assert.equal(restored.canWrite,false);
  assert.equal(restored.view.knownAt,at(90));
  const checked=reader(3600,{archive:{...archive,anchor}})(query);
  assert.deepEqual(reader(3600,{archive:{file,anchor,at:at(90)}})(query),checked);
  assert.deepEqual(reader(3600,{archive:{file,at:at(90)}})(query),plain);
  assert.deepEqual(reader(3600,{archive:{file,...archive,anchor}})(query),denied);
  assert.equal(checked.status,'verified_archive');
  assert.equal(checked.canWrite,false);
  assert.equal(checked.summary.cut.at,restored.view.knownAt);
  assert.deepEqual(checked.detail.history,original.detail.history);
  assert.deepEqual(value(checked.summary),value(original.summary));
  assert.equal(checked.summary.next,'open_current');
  assert.notEqual(checked.detail.cutId,original.detail.cutId);
  assert.deepEqual(reader(3600,{archive:{...archive,anchor:{...anchor,hash:'invalid'}}})(query),denied);
  assert.deepEqual(reader(3600,{archive:{...archive,copy:copy.slice(0,-1)}})(query),denied);
});

test('P04 · Un prefijo antiguo exige sincronizarse, sin devolver saldos ni aceptar cambios',async t=>{
  const {reader,query,cut,before,at,open,reservation,dir}=await setup(t);
  const files=snapshot(dir);
  const session={...demoSession,cursor:before.anchor};
  const ask=reader(90,{authenticate:()=>session});
  assert.deepEqual(ask(query),{status:'stale',canWrite:false,next:'synchronize',
    message:'Sesión desfasada. Sincroniza antes de continuar.'});
  const old=open(before.copy);
  assert.equal(old.review(at(90)).status,'stale');
  assert.throws(()=>old.reserve(reservation),{code:'stale_session'});
  assert.deepEqual(ask(query).status,'stale');
  old.synchronize(at(90));
  session.cursor=old.position();
  assert.equal(ask(query).summary.state,'unknown');
  assert.deepEqual(old.exportCut(),cut);
  assert.deepEqual(snapshot(dir),files);
});

test('P04 · Un cursor divergente, adelantado o de otro diario queda aislado',async t=>{
  const {reader,query,cut}=await setup(t);
  for(const override of [{journalId:'other'},{hash:'invalid'},{seq:5},{seq:undefined,hash:undefined}]) {
    const authenticate=()=>({...demoSession,cursor:{...cut.anchor,...override}});
    assert.deepEqual(reader(90,{authenticate})(query),denied);
  }
});

test('P04 · Ni la copia de otro diario con el mismo alias ni el control sustituido sirven',async t=>{
  const {reader,query,dir,ref,at}=await setup(t);
  const second=await provisionExample(dir,'otro','reserved');
  assert.deepEqual(reader(90,{archive:{...second.cut,at:at(90)}})(query),denied);
  const path=ref.file+'.head.sqlite';
  const db=new DatabaseSync(path);
  try {db.exec('UPDATE head SET seq=seq-1');}finally{db.close();}
  assert.deepEqual(reader()(query),denied);
  renameSync(path,path+'.old');
  assert.deepEqual(reader()(query),denied);
  assert.throws(()=>readFileSync(path),{code:'ENOENT'});
  writeFileSync(path,readFileSync(path+'.old'));
  assert.deepEqual(reader()(query),denied);
});

test('El historial incluye solo las pruebas vinculadas y distingue salida de recepción',async t=>{
  const {at,open,reader,query}=await setup(t);
  const s=open(),{link,departure,receipt}=sampleEvidence(s.review(at(90)).operations[0],at);
  const initial=reader()(query);
  s.recordEvidence(link);
  const linked=reader(100)(query).summary;
  assert.equal(linked.next,'verify_departure');
  assert.equal(linked.departure,false);
  assert.deepEqual(value(linked),['unknown',240,1,0,240]);
  for(const fact of [departure,departure])s.recordEvidence(fact);
  const sent=reader(110)({...query,cut:initial.detail.cutId});
  assert.equal(sent.summary.state,'sent');
  assert.equal(sent.summary.next,'verify_receipt');
  assert.equal(sent.summary.departure,true);
  assert.equal(sent.summary.deliveries,0);
  assert.equal(sent.summary.cut.changed,true);
  assert.equal(sent.summary.cut.id,sent.detail.cutId);
  s.recordEvidence(receipt);s.recordEvidence(receipt);
  const delivered=reader(1800)({...query,cut:sent.detail.cutId});
  assert.deepEqual(value(delivered.summary),['delivered',0,0,1,0]);
  assert.deepEqual(delivered.detail.accounting,{received:{wine:240},debited:{wine:240}});
  assert.equal(delivered.summary.next,'refresh_fields');
  assert.deepEqual(delivered.detail.history.slice(3).map(e=>e.kind),['link','departure','receipt']);
});

test('Un mercante libre no demuestra que se haya entregado la carga',async t=>{
  const {reader,query,open,at}=await setup(t);
  const s=open(),{free}=sampleEvidence(s.review(at(90)).operations[0],at);
  s.recordEvidence(free);
  const answer=reader(160)(query);
  assert.deepEqual(value(answer.summary),['unknown',240,0,0,240]);
  assert.equal(answer.detail.shipsFreeObserved,true);
});

test('Una nueva lectura parcial no oculta ni libera un intento incierto',async t=>{
  const {reader,query,page,open,at}=await setup(t);
  const updated=structuredClone(page);
  updated.captureId='without-B';
  updated.recordedAt=updated.fleet.observedAt=at(10);
  updated.cities[1].id='C';
  for(const c of updated.cities)for(const k in c.field_times)c.field_times[k]=at(10);
  const s=open();
  s.capture(updated);
  const answer=reader(20)(query);
  assert.deepEqual(value(answer.summary),['unknown',240,1,0,240]);
  assert.equal(answer.summary.fresh,false);
  assert.deepEqual(answer.detail.unknownFields,['wine.destination','wine.capacity']);
  assert.doesNotMatch(JSON.stringify(answer),/"C"/);
});

test('El corte cambia con una evidencia nueva aunque el reloj no avance',async t=>{
  const {reader,query,open,at}=await setup(t);
  const ask=reader(160),before=ask(query),s=open();
  const {free}=sampleEvidence(s.review(at(90)).operations[0],at);
  s.recordEvidence(free);
  const after=ask({...query,cut:before.detail.cutId});
  assert.equal(after.summary.cut.changed,true);
  assert.notEqual(before.detail.cutId,after.detail.cutId);
  assert.equal(before.summary.cut.at,after.summary.cut.at);
  assert.equal(before.summary.ships,1);
  assert.equal(after.summary.ships,0);
  assert.equal(after.detail.history.at(-1).kind,'ships_free');
});

test('P04 · Una copia válida del mismo escenario con otro diario queda fuera',async t=>{
  const {reader,query,at}=await setup(t);
  const other=await setup(t);
  const archive={copy:other.cut.copy,at:at(90)};
  assert.deepEqual(reader(90,{archive})(query),denied);
  assert.deepEqual(reader(90,{archive:{...archive,anchor:other.cut.anchor}})(query),denied);
});

test('El origen histórico se selecciona después de comprobar el permiso',async t=>{
  const {reader,query,cut,at}=await setup(t);
  const archive={...cut,at:at(90)};
  const authenticate=()=>({...demoSession,subject:'another-reader'});
  assert.deepEqual(reader(90,{archive,authenticate})(query),denied);
  assert.deepEqual(reader(90,{archive:{copy:archive.copy,at:archive.at},authenticate})(query),denied);
});
