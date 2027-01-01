// Cada ejemplo es una captura completa e independiente del diario histórico de H4.3.
export function supplyCases(){
  const initial={captura:'inicial',origen:'A',parcela:'P1',vinoOrigen:1000,minimoOrigen:600,
    vinoB:240,depositoB:640,consumoB:60,produccionB:0,mercantes:1,extra:0,porBarco:500,pendientes:false};
  const {consumoB,...missing}=initial;
  return [initial,
    {...missing,captura:'sin-consumo'},
    {...initial,captura:'cero',consumoB:0},
    {...initial,captura:'caducada',edadMin:{vinoB:31},previsionB:209},
    {...initial,captura:'otro-origen',origen:'C'},
    {...initial,captura:'deposito',depositoB:540},
    {...initial,captura:'bono',mercantes:0,extra:1,venceExtraMin:10},
    {...initial,captura:'pendiente',pendientes:true},
    {...initial,captura:'renovada',vinoB:239,edadMin:{consumoB:2},previsionB:238}
  ];
}
