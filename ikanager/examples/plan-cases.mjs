// Casos ficticios independientes. El identificador de propuesta se toma del comparador H4.4.
export const planCases=proposal=>{
  const reserve={nombre:'reservar_propuesta',argumentos:{clave:'r1',version:0,captura:'inicial',propuesta:proposal}};
  const declaration=(operacion,version=1)=>({nombre:'declarar_envio',
    argumentos:{clave:'aviso'+version,version,segundo:version*5,...(operacion?{operacion}:{})}});
  const proof=(pruebas,version,segundo)=>({nombre:'registrar_evidencia',argumentos:{
    clave:'p'+version,version,segundo,pruebas}});
  const v='Vino-1',aviso=declaration(v);
  const link={id:'vinculo1',tipo:'vinculo',fuente:'cotejo',observada:12,operacion:v,movimiento:'M-24'};
  const free={id:'flota1',tipo:'barco_libre',fuente:'flota',observada:14,operacion:v};
  const travel={movimiento:'M-24',origen:'A',destino:'B',material:'vino',cantidad:240};
  const dep={...travel,id:'sal1',tipo:'salida',fuente:'movimientos',observada:10,ocurrida:6};
  const rec={...travel,id:'rec1',tipo:'recepcion',fuente:'ciudades',observada:7210,ocurrida:7206};
  const sent=proof([link,dep,dep,{...dep,id:'sal2',fuente:'puerto'}],2,15);
  const done=proof([rec,rec,{...rec,id:'rec2',fuente:'puerto'}],3,7220);
  const round=(solicitudes,modo='paz',captura='inicial')=>({nombre:'reservar_propuesta',
    argumentos:{clave:'ronda',version:0,solicitudes,modo,captura}});
  const a={operacion:'Taberna',cantidad:300,motivo:'taberna',prioridad:90};
  const b={operacion:'Ejercito',cantidad:250,motivo:'militar',prioridad:40};
  const back={nombre:'reservar_propuesta',argumentos:{version:1,clave:'ronda2',revalidar:'Ejercito',segundo:60}};
  const east={operacion:'Este',cantidad:320,motivo:'obra',prioridad:80,material:'marmol'};
  const west={operacion:'Oeste',cantidad:820,motivo:'militar',prioridad:60,material:'azufre'};
  const paired=round([east,west],'paz','materiales');
  const test={
    reserva:[reserve],
    paz:[round([a,b])],
    inverso:[round([b,a])],
    prioridades:[round([{...a,prioridad:40},{...b,prioridad:90}])],
    guerra:[round([a,b],'guerra')],
    'guerra-inversa':[round([b,a],'guerra')],
    revalidada:[round([a,b]),back],
    aviso:[reserve,aviso],
    duda:[reserve,declaration(null)],
    barco:[reserve,aviso,proof([free],2,70)],
    recibido:[reserve,aviso,sent,done],
    conflicto:[reserve,aviso,sent,proof([{...rec,cantidad:239}],3,7220)],
    viajes:[paired,declaration('Este'),declaration('Oeste',2),
      proof([{...link,operacion:'Este'},{...dep,material:'marmol',cantidad:320},
        {...rec,material:'marmol',cantidad:320}],3,7220)]
  };
  return Object.fromEntries(Object.entries(test).map(([id,items])=>[id,
    items.map(({nombre,argumentos})=>({nombre,argumentos:{...structuredClone(argumentos),plan:'demo-'+id}}))]));
};
