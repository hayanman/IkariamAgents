// Almacén de cargas sintéticas preaprobadas. El cliente ejecuta el cálculo económico.
// La referencia de cada paquete reside en el anfitrión, fuera de las copias y de D1.
import {seal46} from './closure-gate.mjs';
function benchCheck(ok){if(!ok)throw Error('paquete_no_verificado');}
export async function exchange46(db,pins,{action,name,body,replica=0}){
  benchCheck(Object.hasOwn(pins,name)&&['put','open','review','restore','quick'].includes(action));
  const pin=pins[name];
  benchCheck(Number.isInteger(replica)&&replica>=0&&replica<=5);
  benchCheck(action==='restore'?replica>0:replica===0);
  benchCheck(action==='put'||(action==='quick')===name.startsWith('vista'));
  const check=async s=>benchCheck(typeof s==='string'&&s.length===pin.size&&await seal46(s)===pin.digest);
  const jobs=[];
  if(action==='put'||action==='restore'){
    jobs.push(db.prepare(`INSERT INTO h46_guard(ok) SELECT 0 WHERE NOT EXISTS
      (SELECT 1 FROM h46_log WHERE seq=(SELECT max(seq) FROM h46_log) AND mode='active' AND cycle=0)`));
    if(action==='put'){
      await check(body);
      jobs.push(db.prepare(`INSERT INTO h46_benchmark(name,replica,digest,body)
        VALUES(?,0,?,?) ON CONFLICT(name,replica) DO NOTHING`).bind(name,pin.digest,body));
    }else{
      // Cada réplica parte de un destino nuevo. La misma solicitud abre el resultado anterior.
      jobs.push(db.prepare(`INSERT INTO h46_benchmark(name,replica,digest,body)
        SELECT name,?,digest,body FROM h46_benchmark WHERE name=? AND replica=0 AND digest=?
        ON CONFLICT(name,replica) DO NOTHING`).bind(replica,name,pin.digest));
    }
  }
  jobs.push(db.prepare('SELECT digest,body FROM h46_benchmark WHERE name=? AND replica=?').bind(name,replica));
  const start=Date.now(),records=await db.batch(jobs),end=Date.now();
  const row=records.at(-1).results[0];
  benchCheck(row?.digest===pin.digest);await check(row.body);
  const sum=key=>records.every(r=>Number.isFinite(r.meta?.[key]))?
    records.reduce((n,r)=>n+r.meta[key],0):null;
  return {name,action,replica,digest:pin.digest,size:pin.size,statements:jobs.length,
    storageMs:sum('duration'),batchMs:end-start,rowsRead:sum('rows_read'),rowsWritten:sum('rows_written'),
    inserted:records.length>1?records[1].meta?.changes??null:null,
    ...(action==='put'?{}:{body:row.body})};
}
