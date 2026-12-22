// Pestaña "Balance" de la planilla: los ingresos que Juani y Mili anotan a mano, uno por persona y mes
// (columnas Año · Mes · Monto · Persona). Es la única fuente del sueldo de Mili: Itaú no avisa los créditos
// y su estado de cuenta no se carga. El de Juani entra por el estado de cuenta del banco desde 2026, así que
// de Juani solo se toman los meses anteriores (`juaniDesdeBanco`, AAAA-MM) para no duplicar.

const monto = v => {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').replace(/[$\s]/g, '');
  if (!s) return 0;
  const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/\.(?=\d{3}(\D|$))/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const ultimoDia = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** → { nuevos: movimientos a agregar, cambios: [{id, monto_orig}] si alguien corrigió un monto en la planilla } */
export function ingresosBalance(rows, existentes, { juaniDesdeBanco = '2026-01', now = '' } = {}) {
  const head = rows.findIndex(r => String(r[0]).trim() === 'Año' && String(r[1]).trim() === 'Mes' && String(r[3]).trim() === 'Persona');
  if (head < 0) return { nuevos: [], cambios: [] };
  const ya = new Map(existentes.map(m => [String(m.id), m]));
  const nuevos = [], cambios = [];
  for (const r of rows.slice(head + 1)) {
    const y = Number(r[0]), m = Number(r[1]), persona = String(r[3] ?? '').trim();
    const v = monto(r[2]);
    if (!(y > 2000) || !(m >= 1 && m <= 12) || !(v > 0) || !/^(Juani|Mili)$/.test(persona)) continue;
    const mes = `${y}-${String(m).padStart(2, '0')}`;
    if (persona === 'Juani' && mes >= juaniDesdeBanco) continue;
    const id = `balance-${persona.toLowerCase()}-${mes}`;
    const prev = ya.get(id);
    if (prev) { if (Number(prev.monto_orig) !== v) cambios.push({ id, monto_orig: v }); continue; }
    nuevos.push({
      id, fecha: `${mes}-${String(ultimoDia(y, m)).padStart(2, '0')}`, tipo: 'ingreso', medio: 'Planilla Balance',
      comercio_raw: '', comercio: '', cuenta_destino: '', banco_destino: '',
      descripcion: `Sueldo ${persona}`, monto_orig: v, moneda: 'UYU',
      categoria: 'Sueldo', quien: persona, clasificado_por: 'manual', revisado: true, bloqueado: false,
      origen: 'balance', nota: 'Pestaña Balance', creado: now, modificado: now,
    });
  }
  return { nuevos, cambios };
}
