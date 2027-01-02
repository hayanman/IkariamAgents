// H4.6. El anfitrión mantiene el control fuera de los diarios restaurables.
// Los únicos nombres SQL proceden de esta lista, nunca de una petición.
const catalog46={
  ik_gate:'id sealed',ik_heads:'slot seed seq version checksum archive',
  ik_controls:'slot journal seq version checksum projection',
  ik_events:'slot seq request_id payload',ik_receipts:'slot request_id seq receipt',
  ik_holds:'slot seq payload',h44_captures:'position capture payload digest stored_at',
  h45_heads:'owner plan seq digest',h45_steps:'owner plan seq request_id body previous digest verified saved_at'
};
const names46=Object.keys(catalog46);
const check46=(ok,code='control_invalido')=>{if(!ok)throw Error(code);};
const json46=JSON.stringify;
export async function seal46(text){
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
}
const log46='SELECT * FROM h46_log ORDER BY seq DESC LIMIT 1';
const active46=(db,seq)=>db.prepare(`INSERT INTO h46_guard(ok)
  SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM h46_log WHERE seq=? AND mode='active'
  AND seq=(SELECT max(seq) FROM h46_log))`).bind(seq);
const record46=(db,r)=>db.prepare(`INSERT INTO h46_log
  (seq,mode,cycle,release,fingerprint,check_code,assessment) VALUES(?,?,?,?,?,?,?)`)
  .bind(r.seq,r.mode,r.cycle,r.release,r.fingerprint,r.check_code,r.assessment);
const valid46=(r,release)=>{
  check46(r&&r.release===release&&Number.isSafeInteger(r.seq)&&r.seq>0&&
    Number.isSafeInteger(r.cycle)&&r.cycle>=0,'version_no_verificada');
  return r;
};
const synopsis46=r=>({seq:r.seq,mode:r.mode,cycle:r.cycle,release:r.release,
  fingerprint:r.fingerprint,assessment:r.assessment,at:r.saved_at});
function recovered46(table,cycle){
  check46(Number.isSafeInteger(cycle)&&cycle>0&&Object.hasOwn(catalog46,table));
  const cols=catalog46[table].split(' ').map(c=>"json_extract(j.value,'$."+c+"') AS "+c).join(',');
  return '(SELECT '+cols+' FROM h46_recovery AS r,json_each(r.data) AS j WHERE r.cycle='+
    cycle+" AND r.bucket='"+table+"')";
}
function lens46(db,tip,recovered){
  // Los adaptadores usan prepare, bind y batch exclusivamente. Una pausa
  // concurrente invalida el lote aunque ya estuviera en curso su cálculo.
  return {
    prepare(text){
      const read=/^\s*SELECT\b/i.test(text);
      check46(read||/^\s*INSERT\s+INTO\s+(?:h44_captures|h44_checks|h45_heads|h45_steps)\b/i.test(text),'orden_ajena');
      if(!read)check46(!recovered&&tip.mode==='active','solo_lectura');
      const sql=recovered?text.replace(/\b(?:ik_\w+|h4[45]_\w+)\b/g,k=>recovered46(k,tip.cycle)):text;
      const bind=(...args)=>({stmt:args.length?db.prepare(sql).bind(...args):db.prepare(sql),read,bind});
      return bind();
    },
    async batch(parts){
      const writes=parts.some(x=>!x.read),jobs=parts.map(x=>x.stmt);
      if(!writes)return db.batch(jobs);
      check46(!recovered&&tip.mode==='active','solo_lectura');
      return (await db.batch([active46(db,tip.seq),...jobs])).slice(1);
    }
  };
}
async function live46(db,release){
  const [log,...sets]=await db.batch([db.prepare(log46),...names46.map(k=>
    db.prepare('SELECT '+catalog46[k].split(' ').join(',')+' FROM '+k+' ORDER BY 1,2'+
      (k==='h45_steps'?',3':'')))]);
  const tip=valid46(log.results[0],release);
  const tables=Object.fromEntries(names46.map((k,i)=>[k,sets[i].results.map(row=>
    Object.fromEntries(catalog46[k].split(' ').map(c=>[c,row[c]])))]));
  const backup={format:'h46.1',release,tables};
  return {tip,backup,hash:await seal46(json46(backup))};
}
async function verify46(db,tip,expected){
  const [rows]=await db.batch([db.prepare('SELECT bucket,data FROM h46_recovery WHERE cycle=?').bind(tip.cycle)]);
  check46(rows.results.length===names46.length,'copia_incompleta');
  const data=new Map(rows.results.map(x=>[x.bucket,x.data]));
  for(const name of names46)check46(data.get(name)===json46(expected.tables[name]),'copia_divergente');
}
export function closureGate(db,release){
  const current=async()=>valid46((await db.batch([db.prepare(log46)]))[0].results[0],release);
  const next=async(tip,fields,extra=[])=>{
    const row={...tip,...fields,seq:tip.seq+1};
    // La PK de secuencia arbitra dos cambios del mismo estado, incluso al restaurar.
    const res=await db.batch([...extra,record46(db,row),db.prepare(log46)]);
    return synopsis46(res.at(-1).results[0]);
  };
  return {
    async start(){
      check46(!(await db.batch([db.prepare(log46)]))[0].results.length,'ya_iniciado');
      return next({seq:0},{mode:'active',cycle:0,release,fingerprint:'-',check_code:'-',assessment:'-'});
    },
    async status(){return synopsis46(await current());},
    async route(){
      const tip=await current(),restored=['restored','verified'].includes(tip.mode);
      if(restored){
        const {hash,backup}=await live46(db,release);
        check46(hash===tip.fingerprint,'corte_divergente');
        await verify46(db,tip,backup);
      }
      return {db:lens46(db,tip,restored),state:synopsis46(tip),
        inspection:restored?{modo:'solo lectura',copia:tip.cycle,codigo:tip.check_code}:null};
    },
    async pause(seq){
      const tip=await current();
      check46(tip.mode==='active'&&seq===tip.seq,'transicion_invalida');
      return next(tip,{mode:'paused',cycle:tip.cycle+1,fingerprint:'-',check_code:'-',assessment:'-'});
    },
    async export(){
      const {tip,backup,hash}=await live46(db,release);
      return {state:synopsis46(tip),backup,hash};
    },
    async restore(seq,hash,backup){
      const live=await live46(db,release),tip=live.tip;
      check46(tip.seq===seq&&tip.mode==='paused','transicion_invalida');
      check46(live.hash===hash&&await seal46(json46(backup))===hash,'corte_divergente');
      const writes=names46.map(name=>db.prepare('INSERT INTO h46_recovery(cycle,bucket,data) VALUES(?,?,?)')
        .bind(tip.cycle,name,json46(backup.tables[name])));
      const check_code='R-'+crypto.randomUUID().slice(0,8).toUpperCase();
      return next(tip,{mode:'restored',fingerprint:hash,check_code},writes);
    },
    async verify(seq,hash,assess){
      const {tip,backup,hash:now}=await live46(db,release);
      check46(tip.mode==='restored'&&tip.seq===seq,'transicion_invalida');
      check46(now===hash&&hash===tip.fingerprint,'corte_divergente');
      await verify46(db,tip,backup);
      const a=await assess(lens46(db,tip,false)),b=await assess(lens46(db,tip,true));
      check46(a&&json46(a)===json46(b),'resultado_divergente');
      const assessment=await seal46(json46(a));
      return {state:await next(tip,{mode:'verified',assessment}),report:a};
    },
    async resume(seq,hash,assessment,code,assess){
      const {tip,backup,hash:now}=await live46(db,release);
      check46(tip.mode==='verified'&&tip.seq===seq,'transicion_invalida');
      check46(now===hash&&hash===tip.fingerprint&&assessment===tip.assessment,'corte_divergente');
      check46(tip.check_code===code,'falta_comprobacion');
      await verify46(db,tip,backup);
      for(const replica of [false,true]){
        const report=await assess(lens46(db,tip,replica));
        check46(await seal46(json46(report))===assessment,'resultado_divergente');
      }
      return next(tip,{mode:'active',check_code:'-'});
    }
  };
}
