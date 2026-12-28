// Controlador del proceso anfitrión. Las operaciones de acceso al almacenamiento
// son inyectadas por el entorno, nunca por la página ni por el archivo recibido.
export function sessionHost(slot,{catalog,run,upload,pause=ms=>new Promise(r=>setTimeout(r,ms))}) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}$/.test(slot)) throw Error('Nombre inválido');
  const index=slot+'-Inicio.json';

  function lookup(list,name) {
    if (list.next_cursor || list.warnings?.length) throw Error('Catálogo incompleto');
    const hits=list.items.filter(f=>f.path==='/Ikanager/'+name);
    if (!hits.length) return null;
    const f=hits[0];
    if (hits.length!==1 || f.kind!=='file' || !f.library_file_id || f.version_id==null)
      throw Error('Referencia ambigua');
    return {id:f.library_file_id,version:String(f.version_id)};
  }
  function same(a,b) {
    return a===b || (a!=null && b!=null && a.id===b.id && a.version===b.version);
  }

  // El recibo puede llegar antes de que el catálogo incluya la nueva versión.
  // Solo se reintenta la lectura. Nunca se repite una subida por este motivo.
  async function visible(name,receipt,previous=null) {
    if (!receipt?.id || receipt.version==null) throw Error('Sin recibo del almacenamiento');
    for (const delay of [0,500,1500,3000,5000]) {
      if (delay) await pause(delay);
      const list=await catalog();
      const ref=lookup(list,name);
      if (same(ref,receipt)) return list;
      if (ref && !same(ref,previous)) throw Error('Versión inesperada en destino');
    }
    throw Error('Pendiente de confirmación. Conservar el recibo y no repetir la escritura');
  }

  async function start(work) {
    const list=await catalog();
    const before=lookup(list,index);
    if (!before) throw Error('Falta el índice de inicio');
    const brief=await run(['start',slot,work],list);
    if (!same(before,lookup(await catalog(),index)))
      throw Error('Cambió la versión durante el arranque. Descartar la sesión y repetir en otra carpeta');
    return brief;
  }

  // El proveedor tiene que exigir la versión indicada al sustituir el índice.
  // El alta inicial se hace una sola vez, con un único escritor.
  async function save(work,archiveReceipt=null) {
    const draft=await run(['prepare',work]);
    if (draft.estado==='sin_cambios') return draft;
    const name=draft.archivo;
    if (!name?.startsWith(slot+'-g') || !/^[A-Za-z0-9_.-]+\.zip$/.test(name))
      throw Error('Candidato inválido');
    if (!archiveReceipt && lookup(await catalog(),name))
      throw Error('Candidato existente. Verificar el guardado previo');
    const archived=archiveReceipt ?? await upload(work,name,{create:true});
    const list=await visible(name,archived);
    const proposal=await run(['propose',work,'--uploaded',archived.id],list);
    const base=lookup(list,index);
    if (proposal.archivo!==index || !same(base,proposal.base) ||
        !same(base,lookup(await catalog(),index))) throw Error('Conflicto de versión');
    const pointer=await upload(work,index,base?{replace:base}:{create:true});
    if (!pointer?.id || (base && (pointer.id!==base.id || pointer.version===base.version)))
      throw Error('Índice sin confirmar');
    await visible(index,pointer,base);
    return {estado:'guardado'};
  }

  return {start,save};
}
