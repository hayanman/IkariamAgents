// Doble local de la interfaz mínima de D1. La ejecución gestionada se verifica aparte.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';

export function sqliteAdapter(path=':memory:',create=true) {
  const db=new DatabaseSync(path,{timeout:5000});
  db.exec('PRAGMA foreign_keys=ON');
  if(create)db.exec(readFileSync(new URL('../src/managed.sql',import.meta.url),'utf8'));
  return {
    prepare(text){
      const stmt=db.prepare(text);
      const command=args=>({bind:(...v)=>command(v),execute:()=>({results:stmt.all(...args),success:true})});
      return command([]);
    },
    async batch(statements){
      db.exec('BEGIN IMMEDIATE');
      try {
        const result=statements.map(s=>s.execute());
        db.exec('COMMIT');
        return result;
      } catch(e) {if(db.isTransaction)db.exec('ROLLBACK');throw e;}
    },
    raw:db,close:()=>db.close()
  };
}
