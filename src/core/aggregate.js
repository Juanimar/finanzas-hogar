import { efectivo as amount } from './money.js';
const r2 = n => Math.round(n * 100) / 100;
const inMonth = (m, yyyymm) => String(m.fecha).startsWith(yyyymm);

export function catIndex(categorias) {
  return new Map(categorias.map(c => [c.nombre, c]));
}

const grupoOf = (m, ix) => ix.get(m.categoria)?.grupo || 'Variables';

const INGRESOS = new Set(['Sueldo', 'Otros ingresos']);
const isIngreso = (m, ix) => grupoOf(m, ix) === 'Ingresos' || INGRESOS.has(m.categoria);

export function isGasto(mov, ix) {
  return mov.tipo !== 'pago_tarjeta' && grupoOf(mov, ix) !== 'No es gasto' && !isIngreso(mov, ix);
}

/**
 * El ahorro es lo que se manda a la cuenta de inversión; debería coincidir con lo que sobró (ingresos − gastos)
 * del mes ANTERIOR, porque lo de un mes se gira al siguiente. `control` = ingresos − gastos; `diferencia` =
 * ahorro − control; `cierra` si la diferencia es ≤ 10% de los ingresos. Sin ingresos no hay control (null).
 */
export function controlAhorro(ingresos, gastos, ahorro) {
  if (!ingresos) return { control: null, diferencia: null, cierra: null };
  const control = r2(ingresos - gastos);
  const diferencia = r2(ahorro - control);
  return { control, diferencia, cierra: Math.abs(diferencia) <= ingresos * 0.1 };
}

const shift = (ym, d) => { const [y, mm] = ym.split('-').map(Number); return new Date(Date.UTC(y, mm - 1 + d, 1)).toISOString().slice(0, 7); };

// Ingresos, gastos y ahorro de los meses [desde, hasta] (AAAA-MM, ambos incluidos).
function totales(movs, ix, desde, hasta, currency) {
  const t = { ingresos: 0, gastos: 0, ahorro: 0 };
  for (const m of movs) {
    const mes = String(m.fecha).slice(0, 7);
    if (mes < desde || mes > hasta) continue;
    if (m.categoria === 'Ahorro/Inversión') t.ahorro += amount(m, currency);
    else if (isIngreso(m, ix)) t.ingresos += amount(m, currency);
    else if (isGasto(m, ix)) t.gastos += amount(m, currency);
  }
  return { ingresos: r2(t.ingresos), gastos: r2(t.gastos), ahorro: r2(t.ahorro) };
}

// Ahorro de [desde, hasta] contra ingresos − gastos del mismo tramo corrido un mes para atrás.
function controlCorrido(movs, ix, desde, hasta, currency) {
  const { ahorro } = totales(movs, ix, desde, hasta, currency);
  const prev = totales(movs, ix, shift(desde, -1), shift(hasta, -1), currency);
  return { ahorro, ...controlAhorro(prev.ingresos, prev.gastos, ahorro) };
}

export function monthSummary(movs, categorias, yyyymm, currency) {
  const ix = catIndex(categorias);
  const month = movs.filter(m => inMonth(m, yyyymm));
  const gastos = month.filter(m => isGasto(m, ix));
  const porGrupo = { Fijos: 0, Variables: 0 };
  const porCat = new Map();
  for (const m of gastos) {
    const a = amount(m, currency);
    const g = grupoOf(m, ix);
    porGrupo[g] = r2((porGrupo[g] || 0) + a);
    porCat.set(m.categoria, r2((porCat.get(m.categoria) || 0) + a));
  }
  const porCategoria = [...porCat].map(([categoria, total]) => ({ categoria, grupo: grupoOf({ categoria }, ix), total }))
    .sort((a, b) => b.total - a.total);
  const ahorro = r2(month.filter(m => m.categoria === 'Ahorro/Inversión').reduce((s, m) => s + amount(m, currency), 0));
  const ingresos = r2(month.filter(m => isIngreso(m, ix)).reduce((s, m) => s + amount(m, currency), 0));
  const tasaAhorro = ingresos ? Math.round((ahorro / ingresos) * 100) : null;
  const total = r2(gastos.reduce((s, m) => s + amount(m, currency), 0));

  const counted = month.filter(m => m.tipo !== 'pago_tarjeta');
  const n = counted.length;
  const manual = counted.filter(m => m.clasificado_por === 'manual').length;
  const pend = counted.filter(m => m.clasificado_por === 'pendiente').length;
  const pct = x => (n ? Math.round((x / n) * 100) : 0);
  const metric = n ? { manual: pct(manual), pendiente: pct(pend) } : { manual: 0, pendiente: 0 };
  metric.reglas = n ? 100 - metric.manual - metric.pendiente : 0;

  return {
    total,
    porGrupo, porCategoria, ahorro, ingresos, tasaAhorro,
    controlDe: shift(yyyymm, -1), ...controlMes(movs, ix, yyyymm, currency),
    acumulado: controlCorrido(movs, ix, `${yyyymm.slice(0, 4)}-01`, yyyymm, currency),
    pendientes: movs.filter(m => m.revisado === false).length,
    metric,
  };
}

export function cumulativeByDay(movs, categorias, yyyymm, currency) {
  const ix = catIndex(categorias);
  const [y, mo] = yyyymm.split('-').map(Number);
  const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const daily = new Array(days).fill(0);
  for (const m of movs) {
    if (!inMonth(m, yyyymm) || !isGasto(m, ix)) continue;
    daily[Number(String(m.fecha).slice(8, 10)) - 1] += amount(m, currency);
  }
  let acc = 0;
  return daily.map(d => (acc = r2(acc + d)));
}

export function merchantTotals(movs, categorias, categoria, yyyymm, currency) {
  const ix = catIndex(categorias);
  const year = yyyymm.slice(0, 4);
  const map = new Map();
  for (const m of movs) {
    if (m.categoria !== categoria || !isGasto(m, ix) || !String(m.fecha).startsWith(year)) continue;
    const k = m.descripcion || m.comercio || '(sin nombre)';
    const e = map.get(k) || { comercio: k, mes: 0, anio: 0 };
    const a = amount(m, currency);
    e.anio = r2(e.anio + a);
    if (inMonth(m, yyyymm)) e.mes = r2(e.mes + a);
    map.set(k, e);
  }
  return [...map.values()].sort((a, b) => b.mes - a.mes || b.anio - a.anio);
}

/** Distinct mails the script could not read in the 7 days up to `today` (YYYY-MM-DD). */
export function unreadMailCount(logs, today) {
  const since = new Date(Date.parse(today) - 7 * 86400000).toISOString().slice(0, 10);
  return new Set(logs.filter(l => l.evento === 'mail_no_leido' && String(l.fecha_hora).slice(0, 10) >= since).map(l => l.ref)).size;
}

/** One entry per month of `year`, plus total and average over months that have spending. */
export function yearSummary(movs, categorias, year, currency) {
  const meses = Array.from({ length: 12 }, (_, i) => {
    const mes = `${year}-${String(i + 1).padStart(2, '0')}`;
    const s = monthSummary(movs, categorias, mes, currency);
    return { mes, fijos: s.porGrupo.Fijos || 0, variables: s.porGrupo.Variables || 0, total: s.total, ahorro: s.ahorro, ingresos: s.ingresos, porCategoria: s.porCategoria };
  });
  const conGasto = meses.filter(m => m.total > 0);
  const total = r2(meses.reduce((a, m) => a + m.total, 0));
  const sum = k => r2(meses.reduce((a, m) => a + m[k], 0));
  const cats = new Map();
  for (const m of meses) for (const c of m.porCategoria) {
    const prev = cats.get(c.categoria) || { ...c, total: 0 };
    cats.set(c.categoria, { ...prev, total: r2(prev.total + c.total) });
  }
  const ahorro = sum('ahorro'), ingresos = sum('ingresos');
  return {
    meses, total, promedio: conGasto.length ? r2(total / conGasto.length) : 0,
    porGrupo: { Fijos: sum('fijos'), Variables: sum('variables') },
    porCategoria: [...cats.values()].sort((a, b) => b.total - a.total),
    ahorro, ingresos, tasaAhorro: ingresos ? Math.round((ahorro / ingresos) * 100) : null,
    ...controlMes(movs, catIndex(categorias), `${year}-01`, currency, `${year}-12`),
  };
}

function controlMes(movs, ix, desde, currency, hasta = desde) {
  const { ahorro, ...c } = controlCorrido(movs, ix, desde, hasta, currency);
  return c;
}

const enPeriodo = (m, periodo) => String(m.fecha).startsWith(periodo);

/** Ingresos de un período (AAAA-MM o AAAA) agrupados por persona y categoría, de mayor a menor. */
export function detalleIngresos(movs, categorias, periodo, currency) {
  const ix = catIndex(categorias);
  const grupos = new Map();
  for (const m of movs) {
    if (!enPeriodo(m, periodo) || !isIngreso(m, ix)) continue;
    const quien = m.quien || 'Compartido';
    const k = `${quien}|${m.categoria}`;
    const g = grupos.get(k) || { quien, categoria: m.categoria, total: 0, movs: [] };
    g.total = r2(g.total + amount(m, currency));
    g.movs.push(m);
    grupos.set(k, g);
  }
  const lista = [...grupos.values()].sort((a, b) => b.total - a.total);
  for (const g of lista) g.movs.sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
  return { total: r2(lista.reduce((s, g) => s + g.total, 0)), grupos: lista };
}

/** Giros a la cuenta de inversión (Ahorro/Inversión) de un período, por fecha. */
export function detalleAhorro(movs, periodo, currency) {
  const lista = movs.filter(m => enPeriodo(m, periodo) && m.categoria === 'Ahorro/Inversión')
    .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
  return { total: r2(lista.reduce((s, m) => s + amount(m, currency), 0)), movs: lista };
}
