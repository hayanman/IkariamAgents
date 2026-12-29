// H3.3 · Ejemplo sin conexión. Todas las ciudades, cifras y lecturas son ficticias.
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {createOffline,openOffline} from '../src/offline-session.mjs';
import {scenario} from './offline-case.mjs';

export function demo() {
  const {scope,rules,page,at}=scenario();
  rules.floors=[{cityId:'A',units:650}];
  page.cities[1].wine_consumption_per_hour=40;
  const dir=mkdtempSync(join(tmpdir(),'coverage-'));
  let s;
  try {
    s=openOffline(createOffline(join(dir,'local.sqlite'),scope,rules),scope);
    s.capture(page);
    const original=s.exportCut();
    const input={kind:'coverage',originId:'A',destinationId:'B',knownAt:at(0),
      travelSeconds:5400,horizonSeconds:7*3600,reference:'now'};
    const now=s.simulate(input);
    const later=s.simulate({...input,reference:'arrival'});
    const late=s.simulate({...input,travelSeconds:5*3600});
    assert.deepEqual([now.minimumUnits,later.minimumUnits,late.reason],[120,180,'late_arrival']);
    assert.deepEqual(s.simulate(input),now);
    assert.deepEqual(s.exportCut(),original);
    assert.deepEqual(s.review(at(0)).commitments,[]);
    return [now,later,late].map(x=>({
      desde:x.reference==='now'?'ahora':'llegada',viaje_h:x.travelSeconds/3600,
      al_llegar:x.beforeArrival,carga:x.recommendedUnits,tras_entrega:x.afterArrival??null,
      cobertura_h:(x.coverageSeconds??x.unassistedSeconds)/3600,corte_h:x.gapSeconds/3600
    }));
  } finally {s?.close();rmSync(dir,{recursive:true,force:true});}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))console.table(demo());
