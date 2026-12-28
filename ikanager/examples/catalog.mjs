import { catalog, regimes } from '../src/catalog.mjs';
import { affectedTypes, describe } from '../src/classification.mjs';

function render() {
  const domains = [...new Set(catalog.map(row => row.domain))];
  const lines = [
    '# H1.5.1 · Diccionario de variables',
    '',
    'Generado desde [el catálogo](../src/catalog.mjs) con [este programa](../examples/catalog.mjs). ' +
      'La [guía del subhito](../README.md#h151) explica cómo leerlo y probarlo.',
    '',
    'Hay **' + catalog.length + ' definiciones en ' + domains.length + ' áreas**. ' +
      'Cada fila describe un tipo. El saldo de cinco materiales en dos ciudades ocupa diez valores de un solo tipo.',
    '',
    'Todas las claves incluyen mundo y cuenta. Se indican solo las dimensiones adicionales. ' +
      'Las fuentes y los motivos de revisión son propuestas para validar. ' +
      'Una definición tampoco garantiza que exista una lectura para la versión o el mundo actuales.',
    '',
    '## Cómo cambia cada dato', '',
    '| Clase | Tipos | Tratamiento previsto |', '|---|---:|---|'
  ];
  for (const [regime, treatment] of Object.entries(regimes)) {
    const n = catalog.filter(x => x.regime === regime).length;
    lines.push('| `' + regime + '` | ' + n + ' | ' + treatment + ' |');
  }
  lines.push('', '## Áreas','');
  for (const [i, domain] of domains.entries()) {
    lines.push('- [' + domain + '](#area-' + (i + 1) + ') · ' + catalog.filter(x => x.domain === domain).length);
  }
  for (const [i, domain] of domains.entries()) {
    lines.push('', '<a id="area-' + (i + 1) + '"></a>', '', '## ' + domain, '',
      '| Variable y unidad | Clase | Clave adicional | Fuente prevista | Cuándo revisar |',
      '|---|---|---|---|---|');
    for (const row of catalog.filter(x => x.domain === domain)) {
      const field = '**' + row.label + '** · `' + row.id + '` · ' + row.unit;
      lines.push('| ' + [field, row.regime, row.keys.slice(2).join(', ') || '—', row.source, row.review].join(' | ') + ' |');
    }
  }
  lines.push('', '## Dependencias de cálculo', '',
    'Las referencias señalan tipos que pueden influir. Para cada caso hay que seleccionar sus instancias ' +
    'por mundo, cuenta, recurso, ciudad, ruta y tiempo. Una entrada desconocida conserva su incertidumbre.',
    '', '| Resultado | Entradas que revisar |', '|---|---|');
  for (const row of catalog.filter(x => x.inputs.length)) {
    lines.push('| `' + row.id + '` | ' + row.inputs.map(id => '`' + id + '`').join(', ') + ' |');
  }
  return lines.join('\n');
}

const arg = process.argv[2];
if (arg === '--markdown') console.log(render());
else if (arg === '--json') console.log(JSON.stringify({version: 1, regimes, catalog}));
else {
  const item = describe(arg ?? 'resource.stock');
  if (item) console.log(JSON.stringify({ ...item, treatment: regimes[item.regime], affects: affectedTypes(item.id) }, null, 2));
  else {
    console.error('Variable sin clasificar');
    process.exitCode = 1;
  }
}
