// H4.2 · El motor local de H3.5 sigue siendo la referencia económica.
// Genera lotes sintéticos para probar el almacenamiento sin aceptar decisiones del navegador.
import {DatabaseSync} from 'node:sqlite';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {transaction} from '../src/observations.mjs';
import {start,change,review} from '../src/offline-model.mjs';
import {initialize,append,pack,recover} from '../src/offline-store.mjs';
import {projection} from '../src/offline-inventory.mjs';
import {wineExample} from './operation-query.mjs';

export function trace({race=false,second=false,accountId='demo',variant=false}={}) {
  const x=wineExample(race?'competencia':'recuperacion');
  const {scope,rules,page,at,plan,reservation,request}=x;
  scope.accountId=page.accountId=request.accountId=accountId;
  page.cities[0].field_times['stocks.wine']=at(-7);
  const seed={model:'offline.wine.v1',journalId:race?'journal-race':'journal-test',scope,rules};
  const db=new DatabaseSync(':memory:');
  try {
    return transaction(db,()=>{
      const state=start(seed,scope);
      initialize(db,state,'live');
      const tables=projection(db),frames=[];
      function add(type,data,t=data.recordedAt) {
        const previous={seq:state.seq,version:state.entries.at(-1)?.version??0,hash:state.hash};
        const {entry}=change(state,tables,type,data,t);
        append(db,state,entry);
        const holds=review(state,t).commitments;
        frames.push({previous,entry,checksum:state.hash,holds});
      }
      add('capture',page);
      add('propose',plan);
      if(race) {
        const alternate=structuredClone(plan);
        const ids={operationId:'V-002',proposalId:'plan-2'};
        Object.assign(alternate,ids,{eventId:'p2'});
        Object.assign(alternate.intent.lines[0],{needId:'need-2',units:300,total:300});
        add('propose',alternate);
        add('reserve',second?{...reservation,...ids,eventId:'r2',reservationId:'hold-2'}:reservation);
      } else {
        add('reserve',reservation);
        add('attempt',variant?{...request,attemptId:'try-alternative'}:request,at(3));
      }
      const checked=recover(db,scope,'live');
      const knownAt=at(race?5:90);
      return {seed,frames,knownAt,copy:pack(checked),view:review(checked,knownAt)};
    },true);
  } finally {db.close();}
}

export function fixtures() {
  const {seed,frames,knownAt}=trace();
  const race=trace({race:true}),other=trace({race:true,second:true});
  return {seed,frames,knownAt,race:{seed:race.seed,frames:race.frames,second:other.frames.at(-1)},
    divergent:trace({variant:true}).copy,foreign:trace({accountId:'neighbor'}).copy};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))
  console.log(JSON.stringify(fixtures()));
