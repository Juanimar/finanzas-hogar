// "Inversiones" tab (USD deposits with date) → Ahorro/Inversión movements, skipping ones already present.
const DAY = 86400000;
const usd = s => Number(String(s ?? '').replace(/[$\s]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));

function parseDate(s) {
  const m = String(s || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}

export function inversionesToMovs(rows, existentes, now) {
  const start = rows.findIndex(r => String(r[2]).trim() === 'Depósitos' && String(r[3]).trim() === 'USD');
  if (start < 0) return [];
  const ids = new Set(existentes.map(m => String(m.id)));
  const ahorros = existentes.filter(m => m.categoria === 'Ahorro/Inversión' && m.moneda === 'USD');
  const out = [];
  for (const r of rows.slice(start + 1)) {
    const fecha = parseDate(r[2]);
    const monto = usd(r[3]);
    if (!fecha || !(monto > 0)) continue;
    const id = `inv-${fecha}-${monto}`;
    if (ids.has(id)) continue;
    const t = Date.parse(fecha);
    if (ahorros.some(m => Number(m.monto_orig) === monto && Math.abs(Date.parse(m.fecha) - t) <= 3 * DAY)) continue;
    ids.add(id);
    out.push({
      id, fecha, tipo: 'manual', medio: 'Planilla Inversiones', comercio_raw: 'Depósito inversión', comercio: 'DEPOSITO INVERSION',
      cuenta_destino: '', banco_destino: '', descripcion: 'Depósito inversión (BROU)', monto_orig: monto, moneda: 'USD',
      cotizacion: '', monto_uyu: '', monto_usd: monto, categoria: 'Ahorro/Inversión', quien: 'Compartido',
      clasificado_por: 'manual', revisado: true, bloqueado: true, origen: 'historico', nota: 'Importado de Inversiones',
      creado: now, modificado: now,
    });
  }
  return out;
}

/** Depósitos de la pestaña Inversiones: [{fecha, usd}]. */
export function depositosInversiones(rows) {
  const start = rows.findIndex(r => String(r[2]).trim() === 'Depósitos' && String(r[3]).trim() === 'USD');
  if (start < 0) return [];
  return rows.slice(start + 1).map(r => ({ fecha: parseDate(r[2]), usd: usd(r[3]) })).filter(d => d.fecha && d.usd > 0);
}

/** Balances anotados a mano en la columna "Balance Maiorano": [{fecha, total}]. */
export function balancesInversiones(rows) {
  let col = -1;
  const out = [];
  for (const r of rows) {
    if (col < 0) { col = r.findIndex(c => String(c).trim() === 'Balance Maiorano'); continue; }
    const fecha = parseDate(r[col - 1]);
    const total = usd(r[col]);
    if (fecha && total > 0) out.push({ fecha, total });
  }
  return out;
}

/**
 * Transferencias USD Ahorro/Inversión de Movimientos que todavía no están en la tabla de depósitos de la
 * pestaña Inversiones (mismo monto, ±3 días = el mismo depósito). `fila` (1-based) es donde insertarlas:
 * justo después del último depósito, antes de la fila de balance; `plantilla` es la fila de la que copiar
 * fórmulas y formato.
 */
export function depositosParaPlanilla(rows, movs) {
  const start = rows.findIndex(r => String(r[2]).trim() === 'Depósitos' && String(r[3]).trim() === 'USD');
  if (start < 0) return { fila: null, plantilla: null, faltantes: [] };
  let ultimo = -1;
  const planilla = [];
  rows.forEach((r, i) => {
    if (i <= start) return;
    const fecha = parseDate(r[2]);
    const monto = usd(r[3]);
    if (fecha && monto > 0) { planilla.push({ fecha, usd: monto }); ultimo = i; }
  });
  if (ultimo < 0) return { fila: null, plantilla: null, faltantes: [] };
  const faltantes = [];
  for (const m of movs) {
    const monto = Number(m.monto_orig);
    if (m.categoria !== 'Ahorro/Inversión' || m.moneda !== 'USD' || m.monto_orig === '' || !(monto > 0)) continue;
    if (String(m.id).startsWith('inv-')) continue;
    const t = Date.parse(m.fecha);
    const ya = [...planilla, ...faltantes].some(d => d.usd === monto && Math.abs(Date.parse(d.fecha) - t) <= 3 * DAY);
    if (!ya) faltantes.push({ fecha: String(m.fecha), usd: monto });
  }
  faltantes.sort((a, b) => a.fecha.localeCompare(b.fecha));
  return { fila: ultimo + 2, plantilla: ultimo + 1, faltantes };
}

/**
 * Fila de balance de la tabla de depósitos (fecha en "Depósitos", USD vacío, valor en la columna F): es el
 * valor final que usa la TIR (MWRR) de la planilla. Si el reporte de Maiorano es más nuevo, devuelve qué
 * escribir ({fila 1-based, fecha d/m/aaaa, total}) para que la planilla y la app midan lo mismo; si no, null.
 */
export function balanceParaActualizar(rows, reporte) {
  const start = rows.findIndex(r => String(r[2]).trim() === 'Depósitos' && String(r[3]).trim() === 'USD');
  if (start < 0) return null;
  for (let i = start + 1; i < rows.length; i++) {
    const r = rows[i];
    const fecha = parseDate(r[2]);
    if (!fecha || String(r[3] ?? '').trim() !== '' || !(usd(r[5]) > 0)) continue;
    if (reporte.fecha <= fecha) return null;
    const [y, m, d] = reporte.fecha.split('-');
    return { fila: i + 1, fecha: `${Number(d)}/${Number(m)}/${y}`, total: reporte.total };
  }
  return null;
}
