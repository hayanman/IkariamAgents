// Banco cerrado de H4.2. Los clientes solo eligen un paso de la prueba.
// Todos los lotes y las copias de control proceden del motor local de ensayo.
import {managedJournal} from '../src/managed-journal.mjs';

export function laboratory(db,fixtures) {
  const store=managedJournal(db);
  const {seed,frames,race}=fixtures;
  const read=(name='live')=>store.read(name,name==='race'?race.seed:seed);
  const write=(index,fault)=>store.append('live',seed,frames[index],fault);
  const raceWrite=(second,fault)=>store.append('race',race.seed,second?race.second:race.frames[3],fault);

  async function reject(fn,wanted) {
    try {await fn();}catch(e){if(e.message===wanted)return wanted;throw e;}
    throw new Error('test_failed');
  }
  async function setupRace() {
    for(const frame of race.frames.slice(0,3))await store.append('race',race.seed,frame);
    return read('race');
  }
  async function restoreTwice() {
    const source=await read();
    const backup={copy:source.copy,holds:source.holds};
    const altered=structuredClone(backup);
    altered.copy.entries[0].request.cities[0].stocks.wine++;
    const badHolds={...backup,holds:[]};
    const tests=[
      [altered,'invalid_checksum'],[{...backup,copy:fixtures.divergent},'diverged'],
      [{...backup,copy:fixtures.foreign},'foreign_scope'],[badHolds,'holds_mismatch']
    ];
    const rejected=[];
    for(const [item,why] of tests)
      rejected.push(await reject(()=>store.restore('live','invalid',seed,item),why));
    if(await read('invalid'))throw Error('unexpected_archive');
    for(const dest of ['copy-a','copy-b']) {
      const existing=await read(dest);
      if(!existing)await store.restore('live',dest,seed,backup);
      const restored=await read(dest);
      if(!restored.readOnly||!restored.archive||JSON.stringify(restored.copy)!==JSON.stringify(source.copy))
        throw Error('different_archive');
    }
    rejected.push(await reject(()=>store.restore('live','copy-a',seed,backup),'occupied'));
    if(JSON.stringify(source)!==JSON.stringify(await read()))throw Error('original_changed');
    return {rejected,invalidEmpty:true,originalUnchanged:true};
  }
  async function run(step) {
    switch(step) {
      case 'start': {
        if(!await read())await store.initialize([['live',seed],['race',race.seed]]);
        return write(0);
      }
      case 'plan':return write(1);
      case 'before':return write(2,'before');
      case 'lost':return write(2,'after');
      case 'retry':return write(2);
      case 'collision': {
        const changed=structuredClone(frames[2]);
        changed.entry.request.operationId='V-002';
        return store.append('live',seed,changed);
      }
      case 'attempt':return write(3);
      case 'prepare-race':return setupRace();
      case 'mid':return raceWrite(false,'mid');
      case 'a':return raceWrite(false);
      case 'b':return raceWrite(true);
      case 'restore':return restoreTwice();
      case 'seal': {
        const states=await Promise.all(['live','race','copy-a','copy-b'].map(read));
        if(!states.every(s=>s?.copy.sequence===4))throw Error('incomplete');
        await store.seal();
        return {sealed:true};
      }
      default:throw Error('unavailable');
    }
  }

  // Dos clientes sintéticos autorizados y una identidad de otra cuenta.
  // El servidor decide el ámbito. No hay un parámetro de identidad en la orden.
  async function reading(client) {
    if(!['station-a','station-b'].includes(client))return {status:'unavailable'};
    const state=await read();
    if(!state?.copy.entries.length)return {status:'unavailable'};
    const e=state.copy.entries[0],p=e.request,c=p.cities.find(x=>x.id==='A');
    return {scope:seed.scope,journalId:seed.journalId,capture:p.captureId,source:p.source,
      city:c.id,field:'stocks.wine',unit:'wine',value:c.stocks.wine,
      observedAt:c.field_times['stocks.wine'],recordedAt:e.recordedAt,version:e.version};
  }
  return {run,reading,read};
}
