// H1.5.5.3 · Adaptador del controlador. Solo proyecciones de la interfaz.
// El operador conserva el control de abrir una vista o cambiar de filtro.
import {clockUTC,readVisibleMaterial,visibleMaterialPage} from './visible-material.mjs';
import {labels} from './readings.mjs';
import {publishOnce} from './exchange.mjs';

export function materialSession({binding,account,cityIds}) {
  const {host,player}=binding;
  const samples=[];

  async function check(tab) {
    if (!(await tab.url())?.startsWith('https://'+host+'/') ||
        !await tab.playwright.getByRole('link',{name:player,exact:true}).isVisible())
      throw new Error('Sesión sin verificar');
  }

  // Invocar tras confirmar una apertura, una transición o una vista retenida.
  // Si el selector va por delante de las filas, no se añade ninguna lectura.
  async function observe(tab,resource,proof) {
    if (!Object.hasOwn(labels,resource) || !['opened','filter','retained'].includes(proof))
      throw new Error('Recurso o evidencia desconocidos');
    await check(tab);
    const page=tab.playwright;
    let report=await page.evaluate(readVisibleMaterial);
    if (report.label!==labels[resource]) throw new Error('Filtro sin confirmar');
    if (proof!=='retained' && report.total?.endsWith('M') && !report.exact) {
      const point=await page.locator('#js_total_storage').evaluate(cell=>{
        const r=cell.getBoundingClientRect();
        return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)];
      });
      await tab.move(point);
      await tab.getAXState({emit:false});
      const next=await page.evaluate(readVisibleMaterial);
      if (next.label!==report.label || next.total!==report.total || next.transit!==report.transit ||
          JSON.stringify(next.rows)!==JSON.stringify(report.rows)) throw new Error('Tabla en transición');
      report=next;
    }
    await check(tab);
    if (proof!=='retained') {
      const at=clockUTC(report.clock);
      visibleMaterialPage(report,{...account,cityIds,captureId:'control',requested:resource,
        recordedAt:at,observedAt:at,settled:true,switched:proof==='filter',previous:samples.at(-1)?.report});
    }
    samples.push({proof,report});
    return {resource,proof,rows:report.rows.length};
  }

  async function deliver(directory) {
    if (!samples.some(s=>s.proof!=='retained')) throw new Error('Sin lecturas nuevas');
    await publishOnce(directory,{host,player},samples);
    return 'Lote cerrado';
  }
  return {observe,deliver};
}
