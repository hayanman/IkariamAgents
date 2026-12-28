// H1.5.5.2 · Intercambio opcional entre dos procesos. Nunca enviar HTML.
// El orden de una tabla puede cambiar con el filtro. Alinear siempre por ID.
import {key} from './observations.mjs';
import {labels,amount} from './readings.mjs';
import {clockUTC} from './visible-material.mjs';

function scope({worldId,accountId}) {
  return [key(worldId),key(accountId)];
}
function checkIds(ids) {
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length ||
      ids.some(id => typeof id !== 'string' || !/^\d+$/.test(id))) throw new Error('Ciudades inválidas');
}
function columns(report,ids) {
  const {label,clock,rows,transit,total,exact}=report;
  clockUTC(clock);
  if (!Object.values(labels).includes(label) || rows.length!==ids.length) throw new Error('Tabla incompleta');
  const wine=label==='Vino';
  const byId=new Map(rows.map(row=>[row[0],row]));
  const col=i=>ids.map(id=>{
    const row=byId.get(id);
    if (!Array.isArray(row) || row.length!==(wine?4:3)) throw new Error('Ciudad o columnas incorrectas');
    return amount(row[i],i>1);
  });
  const stocks=col(1), cargo=amount(transit);
  const short=typeof total==='string' && /^\d+,\d{1,2}M$/.test(total);
  const sum=amount(short?exact:total);
  if (cargo===null || sum===null || stocks.includes(null) ||
      stocks.reduce((a,b)=>a+b,cargo)!==sum) throw new Error('Suma incorrecta');
  // Conservar la abreviatura para que el adaptador valide también la ayuda.
  return [label,clock,cargo,short?[total,sum]:sum,stocks,col(2),...(wine?[col(3)]:[])];
}

// Solo comprime datos de pantalla. No declara una tabla renovada, ni inventa
// marcas de tiempo de servidor. Esas pruebas se comprueban al registrar.
export function packMaterials(account,reports) {
  if (!Array.isArray(reports) || !reports.length) throw new Error('Lote vacío');
  const ids=reports[0].rows.map(row=>row[0]);
  checkIds(ids);
  return {v:1,scope:scope(account),ids,frames:reports.map(r=>columns(r,ids))};
}

export function unpackMaterials(account,packet) {
  const {v,scope:origin,ids,frames}=packet;
  if (v!==1 || JSON.stringify(scope(account))!==JSON.stringify(origin) ||
      !Array.isArray(frames) || !frames.length) throw new Error('Lote o ámbito incorrecto');
  checkIds(ids);
  return frames.map(frame=>{
    const [label,clock,transit,sum,...cols]=frame;
    if (cols.length!==(label==='Vino'?3:2) ||
        cols.some(c=>!Array.isArray(c)||c.length!==ids.length)) throw new Error('Columna incompleta');
    const [total,exact]=Array.isArray(sum)?sum:[sum,null];
    const report={label,clock,transit,total,exact,rows:ids.map((id,i)=>[id,...cols.map(c=>c[i])])};
    if (JSON.stringify(columns(report,ids))!==JSON.stringify(frame)) throw new Error('Formato de lote inválido');
    return report;
  });
}
