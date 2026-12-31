// H4.2 · Adaptador de almacenamiento D1 para decisiones ya calculadas por H3.
// El anfitrión elige el ámbito y el destino. Ningún cliente aporta SQL ni permisos.
const encode=JSON.stringify;
const same=(a,b)=>encode(a)===encode(b);
const requireThat=(ok,code)=>{if(!ok)throw new Error(code);};
const digest=async text=>{
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
};
const projectionId=(slot,seq,hash,holds)=>digest(encode([slot,seq,hash,holds]));
const startHash=seed=>digest(seed.model+encode(seed));

async function verifyCopy(seed,copy) {
  requireThat(copy?.model==='copy.offline.wine.v1'&&Array.isArray(copy.entries)&&
    copy.sequence===copy.entries.length,'invalid_copy');
  requireThat(same(copy.seed?.scope,seed.scope),'foreign_scope');
  requireThat(same(copy.seed,seed),'foreign_journal');
  let hash=await startHash(seed);
  for(const [i,entry] of copy.entries.entries()) {
    requireThat(entry.seq===i+1,'invalid_sequence');
    hash=await digest(hash+encode(entry));
  }
  requireThat(copy.checksum===hash,'invalid_checksum');
}

export function managedJournal(db) {
  const sql=(text,...args)=>args.length?db.prepare(text).bind(...args):db.prepare(text);
  // Un predicado falso debe abortar el lote completo. Un UPDATE que afecta
  // a cero filas no provoca por sí mismo la reversión de los demás cambios.
  const guard=(select,...args)=>sql('INSERT INTO ik_guard(ok) SELECT 0 WHERE NOT EXISTS ('+select+')',...args);
  const writable=()=>guard('SELECT 1 FROM ik_gate WHERE id=1 AND sealed=0');
  const current=(slot,seq,version,hash)=>guard(`SELECT 1 FROM ik_heads h JOIN ik_controls c ON c.slot=h.slot
    WHERE h.slot=? AND h.seq=? AND h.version=? AND h.checksum=? AND h.archive=0
    AND c.seq=h.seq AND c.version=h.version AND c.checksum=h.checksum`,slot,seq,version,hash);
  const event=(slot,e)=>sql('INSERT INTO ik_events VALUES(?,?,?,?)',slot,e.seq,e.requestId,encode(e));
  const receipt=(slot,e)=>sql('INSERT INTO ik_receipts VALUES(?,?,?,?)',slot,e.requestId,e.seq,encode(e.result));
  const abort=()=>sql('INSERT INTO ik_guard(ok) VALUES(0)');

  async function read(slot,seed) {
    // Mismo corte para datos, control, reservas y recibos, incluso con otros escritores.
    const [heads,events,receipts,gates]=(await db.batch([
      sql(`SELECT h.*, c.journal,c.seq AS verified_seq,c.version AS verified_version,
        c.checksum AS verified_hash,c.projection,k.seq AS holds_seq,k.payload
        FROM ik_heads h LEFT JOIN ik_controls c ON h.slot=c.slot
        LEFT JOIN ik_holds k ON h.slot=k.slot WHERE h.slot=?`,slot),
      sql('SELECT * FROM ik_events WHERE slot=? ORDER BY seq',slot),
      sql('SELECT * FROM ik_receipts WHERE slot=? ORDER BY seq',slot),
      sql('SELECT sealed FROM ik_gate WHERE id=1')
    ])).map(r=>r.results);
    const h=heads[0];
    if(!h)return null;
    requireThat(same(JSON.parse(h.seed),seed),'foreign_journal');
    requireThat(h.journal===seed.journalId&&h.seq===h.verified_seq&&h.version===h.verified_version&&
      h.checksum===h.verified_hash&&h.seq===h.holds_seq,'control_mismatch');
    const holds=JSON.parse(h.payload);
    requireThat(await projectionId(slot,h.seq,h.checksum,holds)===h.projection,'holds_mismatch');
    requireThat(receipts.length===h.seq&&events.length===h.seq,'incomplete');
    const entries=events.map((item,i)=>{
      const e=JSON.parse(item.payload),r=receipts[i];
      requireThat(item.seq===e.seq&&r.seq===e.seq&&item.request_id===e.requestId&&
        r.request_id===e.requestId&&same(JSON.parse(r.receipt),e.result),'receipt_mismatch');
      return e;
    });
    requireThat((entries.at(-1)?.version??0)===h.version,'version_mismatch');
    const copy={model:'copy.offline.wine.v1',seed,entries,sequence:h.seq,checksum:h.checksum};
    await verifyCopy(seed,copy);
    return {copy,holds,version:h.version,archive:!!h.archive,readOnly:!!h.archive||gates[0]?.sealed!==0};
  }

  async function rows(slot,seed,seq,version,hash,holds,archive) {
    const projection=await projectionId(slot,seq,hash,holds);
    return [
      sql('INSERT INTO ik_heads VALUES(?,?,?,?,?,?)',slot,encode(seed),seq,version,hash,Number(archive)),
      sql('INSERT INTO ik_controls VALUES(?,?,?,?,?,?)',slot,seed.journalId,seq,version,hash,projection),
      sql('INSERT INTO ik_holds VALUES(?,?,?)',slot,seq,encode(holds))
    ];
  }

  // Inicialización única del banco. Volver a abrirlo no levanta el bloqueo.
  async function initialize(bindings) {
    const jobs=[sql('INSERT INTO ik_gate VALUES(1,0)')];
    for(const [slot,seed] of bindings)
      jobs.push(...await rows(slot,seed,0,0,await startHash(seed),[],false));
    await db.batch(jobs);
  }

  function prior(state,frame) {
    const {entry,previous}=frame;
    const saved=state.copy.entries.find(e=>e.requestId===entry.requestId);
    if(saved) {
      requireThat(same(saved,entry),'key_reused');
      return {outcome:'replay',receipt:saved.result};
    }
    const {sequence,checksum}=state.copy;
    requireThat(previous.seq===sequence&&previous.version===state.version&&
      previous.hash===checksum,'version_conflict');
    return null;
  }

  // Solo el motor de confianza aporta el cambio. Las averías son inyecciones
  // del banco, ajenas a las peticiones del lector.
  async function append(slot,seed,frame,fault) {
    const state=await read(slot,seed);
    requireThat(state&&!state.readOnly,'read_only');
    const repeat=prior(state,frame);
    if(repeat)return repeat;
    const {previous,entry,checksum,holds}=frame;
    requireThat(entry.seq===previous.seq+1&&await digest(previous.hash+encode(entry))===checksum,'invalid_frame');
    const projection=await projectionId(slot,entry.seq,checksum,holds);
    const jobs=[writable(),current(slot,previous.seq,previous.version,previous.hash),
      event(slot,entry),receipt(slot,entry),
      sql('UPDATE ik_heads SET seq=?,version=?,checksum=? WHERE slot=?',entry.seq,entry.version,checksum,slot),
      sql('UPDATE ik_holds SET seq=?,payload=? WHERE slot=?',entry.seq,encode(holds),slot),
      sql('UPDATE ik_controls SET seq=?,version=?,checksum=?,projection=? WHERE slot=?',
        entry.seq,entry.version,checksum,projection,slot)];
    if(fault==='mid')jobs.splice(5,0,abort());
    if(fault==='before')jobs.push(abort());
    try {
      await db.batch(jobs);
    } catch(error) {
      const after=await read(slot,seed);
      requireThat(after&&!after.readOnly,'read_only');
      const raced=prior(after,frame);
      if(raced)return raced;
      if(['mid','before'].includes(fault)&&/CHECK constraint failed/i.test(error.message))
        throw new Error('rollback_'+fault);
      throw error;
    }
    if(fault==='after')throw new Error('response_lost');
    return {outcome:'committed',receipt:entry.result};
  }

  async function restore(source,target,seed,backup) {
    const {copy,holds}=backup;
    await verifyCopy(seed,copy);
    // El control procede del original contrastado. No se toma de la copia.
    const original=await read(source,seed);
    requireThat(original&&!original.readOnly,'read_only');
    requireThat(original.copy.sequence===copy.sequence&&original.copy.checksum===copy.checksum,'diverged');
    requireThat(same(original.holds,holds),'holds_mismatch');
    requireThat(!await read(target,seed),'occupied');
    const {sequence,checksum}=copy;
    const jobs=[writable(),current(source,sequence,original.version,checksum),
      ...await rows(target,seed,sequence,original.version,checksum,holds,true)];
    for(const e of copy.entries)jobs.push(event(target,e),receipt(target,e));
    await db.batch(jobs);
    return read(target,seed);
  }
  async function seal() {
    await db.batch([writable(),sql('UPDATE ik_gate SET sealed=1 WHERE id=1')]);
  }
  return {initialize,read,append,restore,seal};
}
