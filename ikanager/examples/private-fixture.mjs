// H4.3 · Cortes de ensayo derivados del mismo diario que se conservó en D1.
// Se calculan con H3.5 y la ficha de H4.1. Nunca se reescribe el original.
import {DatabaseSync} from 'node:sqlite';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {transaction} from '../src/observations.mjs';
import {append,rebuild} from '../src/offline-store.mjs';
import {projection} from '../src/offline-inventory.mjs';
import {change,review} from '../src/offline-model.mjs';
import {operationCard} from '../src/operation-card.mjs';
import {sampleEvidence} from './offline-evidence.mjs';
import {trace} from './managed-fixture.mjs';

// Una referencia identifica la operación de ensayo. No otorga acceso.
const operation={reference:'op_29f0c709f1084fc682249200267d7788',alias:'V-001',scenario:'recuperacion'};
export function queryFixture() {
  const {copy,seed,knownAt}=trace();
  const db=new DatabaseSync(':memory:');
  try {
    return transaction(db,()=>{
      const state=rebuild(db,seed.scope,copy);
      const tables=projection(db);
      const stamp=seconds=>new Date(Date.parse(knownAt)+(seconds-90)*1000).toISOString().replace('.000Z','Z');
      const cards=[];
      function take(phase,at) {
        const view=review(state,at);
        const {summary,detail}=operationCard(view,state.entries,operation,undefined,'current');
        cards.push({phase,summary,detail});
        return view;
      }
      function record(e) {
        const {entry}=change(state,tables,e.kind,e,e.recordedAt);
        append(db,state,entry);
      }
      const initial=take('pendiente',knownAt);
      const {link,departure,receipt}=sampleEvidence(initial.operations[0],stamp);
      record(link);
      record(departure);
      take('transito',stamp(110));
      record(receipt);
      take('entrega',stamp(1800));
      return {base:{checksum:copy.checksum,sequence:copy.sequence,version:initial.version,
        holds:initial.commitments},cards};
    },true);
  } finally {db.close();}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))
  console.log(JSON.stringify(queryFixture()));
