import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {trace,fixtures} from '../examples/managed-fixture.mjs';
import {verifyExport} from '../examples/managed-check.mjs';
import {laboratory} from '../examples/managed-lab.mjs';
import {managedJournal} from '../src/managed-journal.mjs';
import {restoreForReview} from '../src/offline-session.mjs';
import {sqliteAdapter} from './managed-db.mjs';

const data=fixtures();
const tmp=t=>{
  const dir=mkdtempSync(join(tmpdir(),'managed-test-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:3}));
  return dir;
};
async function setup(t,...steps) {
  const db=sqliteAdapter();
  t.after(()=>db.close());
  const lab=laboratory(db,data);
  for(const step of ['start',...steps])await lab.run(step);
  return {...lab,db};
}
const complete=['plan','retry','attempt'];

test('P05 · Otra conexión recupera los campos de la lectura original',async t=>{
  const file=join(tmp(t),'test.sqlite');
  const first=sqliteAdapter(file),a=laboratory(first,data);
  await a.run('start');
  const expected=await a.reading('station-a');
  first.close();
  const second=sqliteAdapter(file,false);
  t.after(()=>second.close());
  const b=laboratory(second,data);
  assert.deepEqual(await b.reading('station-b'),expected);
  assert.deepEqual(expected,{scope:data.seed.scope,journalId:'journal-test',capture:'first',source:'fixture',
    city:'A',field:'stocks.wine',unit:'wine',value:1000,observedAt:'2026-03-01T07:59:53Z',
    recordedAt:'2026-03-01T08:00:00Z',version:1});
  assert.deepEqual(await b.reading('other'),{status:'unavailable'});
  await assert.rejects(managedJournal(second).read('live',data.foreign.seed),/foreign_journal/);
});

test('P06 · Un fallo justo antes de confirmar revierte los cinco registros',async t=>{
  const {read,run}=await setup(t,'plan');
  const before=await read();
  await assert.rejects(run('before'),/rollback_before/);
  assert.deepEqual(await read(),before);
  assert.deepEqual(before.holds,[]);
});

test('P06 · Respuesta perdida, repetición y colisión de contenido',async t=>{
  const {read,run}=await setup(t,'plan');
  await assert.rejects(run('lost'),/response_lost/);
  const before=await read();
  assert.equal(before.copy.sequence,3);
  assert.deepEqual(await run('retry'),{outcome:'replay',receipt:data.frames[2].entry.result});
  await assert.rejects(run('collision'),/key_reused/);
  assert.deepEqual(await read(),before);
  assert.equal(before.holds[0].cargo.wine,240);
});

test('P07 · Una interrupción entre cabecera y compromisos revierte también el recibo',async t=>{
  const {read,run}=await setup(t,'prepare-race');
  const before=await read('race');
  await assert.rejects(run('mid'),/rollback_mid/);
  assert.deepEqual(await read('race'),before);
});

for(const order of [['a','b'],['b','a']])test('P07 · Dos escrituras sobre la misma versión · '+order,async t=>{
  const {read,run}=await setup(t,'prepare-race');
  const results=await Promise.allSettled(order.map(run));
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(results.find(x=>x.status==='rejected').reason.message,'version_conflict');
  const winner=order[results.findIndex(x=>x.status==='fulfilled')];
  const saved=await read('race'),ref=trace({race:true,second:winner==='b'});
  assert.deepEqual(saved.copy,ref.copy);
  assert.deepEqual(saved.holds,ref.view.commitments);
  assert.equal(saved.version,2);
  assert.equal(saved.holds.length,1);
  assert.equal((await run(winner)).outcome,'replay');
});

test('P07 · Dos peticiones idénticas simultáneas solo producen un efecto',async t=>{
  const {read,run}=await setup(t,'prepare-race');
  const answers=await Promise.all([run('a'),run('a')]);
  assert.deepEqual(answers.map(x=>x.outcome).sort(),['committed','replay']);
  assert.deepEqual(answers[0].receipt,answers[1].receipt);
  assert.equal((await read('race')).copy.sequence,4);
});

test('P08 · Archivos en dos destinos vacíos y restauración independiente con H3.5',async t=>{
  const {read,run,db}=await setup(t,...complete);
  const dir=tmp(t),original=await read(),ref=trace();
  for(const name of ['copy-a','copy-b'])assert.equal(await read(name),null);
  const check=await run('restore');
  assert.deepEqual(check.rejected,['invalid_checksum','diverged','foreign_scope','holds_mismatch','occupied']);
  assert.equal(await read('invalid'),null);
  for(const name of ['copy-a','copy-b']) {
    const s=await read(name);
    assert.deepEqual(s.copy,ref.copy);
    assert.ok(s.readOnly&&s.archive);
    const anchor={journalId:ref.seed.journalId,seq:4,hash:ref.copy.checksum};
    const archive=restoreForReview(join(dir,name+'.sqlite'),ref.seed.scope,JSON.stringify(s.copy),ref.knownAt,anchor);
    assert.deepEqual(archive.view,ref.view);
    assert.deepEqual(s.holds,ref.view.commitments);
    await assert.rejects(managedJournal(db).append(name,ref.seed,ref.frames[0]),/read_only/);
  }
  assert.deepEqual(await read(),original);
});

test('P08 · Una copia coherente pero más antigua no sustituye al último estado',async t=>{
  const {read,run,db}=await setup(t,'plan');
  const old=await read();
  await run('retry');
  await assert.rejects(managedJournal(db).restore('live','old',data.seed,old),/diverged/);
  assert.equal(await read('old'),null);
});

test('El cierre impide tanto otra reserva como una nueva inicialización',async t=>{
  const {read,run,db}=await setup(t,...complete,'prepare-race','a','restore','seal');
  const s=await read();
  assert.ok(s.readOnly);
  await assert.rejects(run('start'),/read_only/);
  await assert.rejects(run('retry'),/read_only/);
  await assert.rejects(managedJournal(db).initialize([['new',data.seed]]));
  assert.deepEqual(await read(),s);
});

for(const [table,change,reason] of [
  ['ik_controls','seq=seq-1','control_mismatch'],
  ['ik_receipts',"receipt='{}'",'receipt_mismatch'],
  ['ik_holds',"payload='[]'",'holds_mismatch'],
  ['ik_events',"payload=json_set(payload,'$.version',9)",'version_mismatch']
])test('Rechazar divergencia en '+table,async t=>{
  const {db,read}=await setup(t,...complete);
  db.raw.exec("UPDATE "+table+" SET "+change+" WHERE slot='live'");
  await assert.rejects(read(),new RegExp(reason));
});

for(const winner of ['a','b'])test('La exportación cerrada coincide con H3.5 · ganador '+winner,async t=>{
  const {read}=await setup(t,...complete,'prepare-race',winner,'restore','seal');
  const records={};
  for(const name of ['live','race','copy-a','copy-b'])records[name]=await read(name);
  const summary=verifyExport(records);
  assert.equal(summary.length,4);
  assert.equal(summary.find(row=>row.slot==='race').wine,winner==='a'?240:300);
  for(const row of summary.filter(row=>row.slot!=='race')) {
    assert.equal(row.deliveries,0);
    assert.equal(row.attempts,1);
    assert.equal(row.wine,240);
    assert.equal(row.available,160);
    assert.equal(row.space,160);
  }
  assert.throws(()=>verifyExport({...records,live:{...records.live,readOnly:false}}),assert.AssertionError);
  const changed=structuredClone(records);
  changed['copy-b'].holds[0].cargo.wine++;
  assert.throws(()=>verifyExport(changed),assert.AssertionError);
});
