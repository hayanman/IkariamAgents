// Node 24. Solo el recibo sale por stdout. Los datos se leen del archivo local.
import {readFileSync,existsSync} from 'node:fs';
import {openLedger} from '../src/store.mjs';
import {importDeliveries,waitOnce} from '../src/exchange.mjs';

async function main([configPath,dbPath,...args]) {
  process.umask(0o077);
  if (!configPath || !dbPath || !args.length || (args[0]==='--once' && args.length!==2))
    throw new Error('Uso: receive.mjs perfil.json datos.sqlite lote.json | --once directorio');
  const profile=JSON.parse(readFileSync(configPath,'utf8'));
  const {account,cityIds,cityNames,ageLimitSeconds,premium=false}=profile;
  if (!Number.isSafeInteger(ageLimitSeconds) || ageLimitSeconds<0 ||
      !Array.isArray(cityIds) || !cityIds.length || new Set(cityIds).size!==cityIds.length ||
      cityIds.some(id=>typeof id!=='string' || !/^\d+$/.test(id)))
    throw new Error('Perfil inválido');
  const files=args[0]==='--once' ? [await waitOnce(args[1])] : args;
  const isNew=!existsSync(dbPath);
  const ledger=openLedger(dbPath);
  try {
    if (isNew) for (const cityId of cityIds)
      ledger.saveCity({...account,cityId,name:cityNames?.[cityId] ?? cityId});
    const validFrom=new Date(Date.now()-ageLimitSeconds*1000).toISOString().replace(/\.\d{3}Z$/,'Z');
    const receipt=await importDeliveries(ledger,profile,files,{validFrom,premium});
    process.stdout.write(JSON.stringify(receipt)+'\n');
  } finally {ledger.close();}
}
main(process.argv.slice(2)).catch(e=>{
  // No reproducir valores inválidos, rutas privadas ni el cuerpo recibido.
  const reason=e.code==='ENOENT'?'archivo ausente':e.code==='EEXIST'?'buzón ya existente':
    e.message==='Plazo de recepción agotado'?'plazo agotado':
    e.message==='Cuenta o mundo inesperado'?'ámbito incorrecto':'revisar perfil, lote y base';
  process.stderr.write('Recepción no confirmada. '+reason+'\n');
  process.exitCode=1;
});
