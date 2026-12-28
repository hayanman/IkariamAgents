// Funciones puras. El instante de consulta se recibe como dato para repetir el cálculo.
export const MODEL = 'wine.linear.v1';

export function utc(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value) ||
      !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString() !== value.replace('Z', '.000Z')) {
    throw new TypeError('Se requiere una fecha UTC válida con formato AAAA-MM-DDThh:mm:ssZ');
  }
  return value;
}

export function estimateWine(reading, { knownAt, targetAt, netUsePerHour, maxAgeMinutes }) {
  const start = utc(reading.observed_at);
  const known = utc(knownAt);
  const target = utc(targetAt);
  if (known < start || target < known) throw new RangeError('Instantes fuera de orden');
  if (!Number.isSafeInteger(reading.units) || reading.units < 0 ||
      !Number.isSafeInteger(maxAgeMinutes) || maxAgeMinutes < 0) {
    throw new RangeError('Saldo o vigencia inválidos');
  }
  const ageMinutes = (Date.parse(known) - Date.parse(start)) / 60000;
  if (ageMinutes > maxAgeMinutes) return { status: 'stale', ageMinutes };
  if (netUsePerHour == null) return { status: 'missing_rate', ageMinutes };
  if (!Number.isFinite(netUsePerHour) || netUsePerHour < 0) {
    throw new RangeError('El consumo neto debe ser finito y no negativo en H1');
  }
  const hours = (Date.parse(target) - Date.parse(start)) / 3600000;
  const estimatedUnits = Math.max(0, reading.units - netUsePerHour * hours);
  return { status: 'estimated', ageMinutes, estimatedUnits };
}
