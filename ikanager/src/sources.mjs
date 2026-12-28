// H1.5.5 · Superficies visibles de la interfaz española. Una posibilidad de
// lectura nunca constituye evidencia de un valor, un movimiento o su autor.
import { catalog } from './catalog.mjs';

const types = new Set(catalog.map(x => x.id));
const words = s => Object.freeze(s ? s.split(' ') : []);
function view(id, label, scope, fields, notes, {partial = '', premium = false} = {}) {
  const offers = words(fields), hints = words(partial);
  for (const f of [...offers, ...hints]) if (!types.has(f)) throw new Error('Campo sin definir ' + f);
  return Object.freeze({id, label, scope, premium, offers, hints, notes});
}

export const sources = Object.freeze([
  view('city', 'Ciudad y cabecera', 'city',
    'city.id city.name city.plots city.actions building.type building.level resource.stock ' +
    'population.total population.free fleet.free fleet.total world.clock world.zone world.version',
    'Identificar la ciudad por el selector y su enlace. El título puede seguir un contador de otra ciudad. Oro abreviado.',
    {partial: 'gold.balance'}),
  view('tooltip', 'Ayuda del recurso en la cabecera', 'inline',
    'resource.stock resource.capacity resource.production wine.consumption',
    'Pasar el cursor. Verificar el material del recuadro. La tasa puede faltar. La capacidad se muestra en unidades.'),
  view('material', 'Informe del imperio · un material', 'resource',
    'account.cities city.id city.name resource.stock resource.production resource.workers resource.workerLimit ' +
    'wine.consumption wine.displayedTime',
    'Cubre las ciudades con fila. Solo vino muestra consumo. El tiempo hasta el límite no es capacidad. Separar carga y total. Una tasa puede faltar.',
    {premium: true, partial: 'site.level movement.cargo'}),
  view('aggregate', 'Informe · Todas las materias primas', 'empire', '',
    'Agrega materiales por ciudad. No permite desglosar saldos ni demostrar llegadas.', {premium: true, partial: 'resource.stock'}),
  view('palace', 'Palacio de la capital · Ciudades del imperio', 'empire',
    'account.government island.name island.location island.luxury',
    'Una fila por ciudad propia. El icono indica el recurso de la isla. Validar las identidades antes de asociar niveles. Los costes de ampliación no son existencias.',
    {partial:'city.name city.island building.level account.cities'}),
  view('citizens', 'Informe · Ciudadanos', 'empire',
    'population.total population.limit population.growth population.satisfaction population.free population.priests ' +
    'research.scientists research.capacity',
    'Separar los ciudadanos libres del espacio disponible y los trabajadores de su límite.', {premium: true, partial: 'resource.workers'}),
  view('buildings', 'Informe · Edificio', 'empire', '',
    'Los niveles pueden estar sumados. Un contador no distingue obra activa y cola. Contrastar la parcela en la ciudad.',
    {premium: true, partial: 'building.type building.level building.finish'}),
  view('merchant', 'Flota mercante', 'empire',
    'fleet.free fleet.total movement.phase movement.ships movement.cargo',
    'Una carga por fila y recurso, aunque se repita la etiqueta. No se verificó un identificador estable entre pantallas.',
    {partial: 'movement.origin movement.destination movement.loadingDue movement.eta'}),
  view('port', 'Puerto comercial', 'city', 'port.rate port.queue building.cost building.duration',
    'Distinguir velocidad individual y total. La oferta de mejora no indica una obra en marcha.'),
  view('warehouse', 'Depósito', 'city', 'resource.protected resource.stock',
    'Separar total, protegido y expuesto. Si la capacidad está abreviada, comprobar la ayuda del recurso.', {partial:'resource.capacity'}),
  view('tavern', 'Taberna', 'city', 'wine.consumption wine.saved population.growth',
    'Comprobar el gasto visible sin modificar el servicio.', {partial: 'wine.serving'}),
  view('town', 'Intendencia', 'city',
    'population.total population.limit population.free population.satisfaction population.corruption city.actions city.actionLimit ' +
    'force.landLimit force.seaLimit gold.local resource.production',
    'Solo tasas mostradas. Puede haber diferencias de redondeo entre vistas.'),
  view('balance', 'Balances', 'empire', 'gold.income gold.maintenance gold.net gold.local',
    'Distinguir los importes por ciudad del balance global. Conservar el neto mostrado.'),
  view('land', 'Informe militar · Unidades', 'empire', 'force.present',
    'Unidades por ciudad y tipo. En marcha y costes tienen filas propias.', {premium:true}),
  view('navy', 'Informe militar · Barcos', 'empire', 'force.present',
    'Barcos de guerra por ciudad y tipo. No acreditan la disponibilidad de mercantes.', {premium:true})
]);

// Devuelve también entradas sin fuente comprobada. El catálogo de H1.5.1
// incluye reglas propias y magnitudes calculadas que no se leen en pantalla.
export function coverage() {
  return catalog.map(({id, regime}) => {
    const direct = sources.filter(s => s.offers.includes(id)).map(s => s.id);
    const partial = sources.filter(s => s.hints.includes(id)).map(s => s.id);
    const state = direct.length ? 'visible' : partial.length ? 'partial' :
      regime === 'derived' || /^(policy|plan|change)\./.test(id) ? 'local' : 'unverified';
    return {id, state, direct, partial};
  });
}
