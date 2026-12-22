import { detalleIngresos, detalleAhorro, monthSummary, yearSummary } from '../../../src/core/aggregate.js';
import { MovList } from './Movements.jsx';
import { fmt, monthLabel, shiftMonth, cap } from './format.js';

const corto = ym => cap(new Date(`${ym}-15T12:00:00`).toLocaleDateString('es-UY', { month: 'short', year: '2-digit' })).replace('.', '');

// De dónde salen los ingresos del período: por persona y categoría, con cada movimiento editable.
export function DetalleIngresos({ state, month, currency, params, onOpen, go }) {
  const periodo = params.anual ? month.slice(0, 4) : month;
  const d = detalleIngresos(state.movs, state.categorias, periodo, currency);
  return (
    <div class="screen">
      <button class="ghost back" onClick={() => go('resumen')}>‹ Resumen</button>
      <section class="card hero">
        <div class="muted">Ingresos de {params.anual ? periodo : monthLabel(periodo)}</div>
        <div class="big">{fmt(d.total, currency)}</div>
        {!d.total && <div class="small muted">Sin ingresos cargados. El sueldo de Juani entra con el estado de cuenta del banco; el de Mili, con la pestaña Balance.</div>}
      </section>
      {d.grupos.map(g => (
        <section key={`${g.quien}-${g.categoria}`}>
          <div class="refrow strong group-h"><span>{g.categoria} · {g.quien}</span><span>{fmt(g.total, currency)}</span></div>
          <MovList movs={g.movs} currency={currency} onOpen={onOpen} />
        </section>
      ))}
    </div>
  );
}

// Lo que se giró a la cuenta de inversión y si cierra con lo que sobró el mes anterior.
export function DetalleAhorro({ state, month, currency, params, onOpen, go }) {
  const year = month.slice(0, 4);
  const periodo = params.anual ? year : month;
  const d = detalleAhorro(state.movs, periodo, currency);
  const s = params.anual ? yearSummary(state.movs, state.categorias, year, currency) : monthSummary(state.movs, state.categorias, month, currency);
  const hasta = params.anual ? `${year}-12` : month;
  const meses = [];
  for (let m = `${year}-01`; m <= hasta; m = shiftMonth(m, 1)) meses.push(m);
  const filas = meses.map(m => {
    const x = monthSummary(state.movs, state.categorias, m, currency);
    const ant = monthSummary(state.movs, state.categorias, shiftMonth(m, -1), currency);
    return { mes: m, ahorro: x.ahorro, sobro: x.control, ingresos: ant.ingresos, gastos: ant.total, diferencia: x.diferencia, cierra: x.cierra };
  });
  return (
    <div class="screen">
      <button class="ghost back" onClick={() => go('resumen')}>‹ Resumen</button>
      <section class="card hero">
        <div class="muted">Ahorro de {params.anual ? periodo : monthLabel(periodo)}</div>
        <div class="big">{fmt(d.total, currency)}</div>
        <div class="small muted">Giros a la cuenta de inversión</div>
      </section>
      <MovList movs={d.movs} currency={currency} onOpen={onOpen} />
      <ControlAhorro s={s} currency={currency} anual={params.anual} month={month} />
      <section class="card small">
        <div class="muted small">Mes a mes: lo ahorrado contra lo que sobró el mes anterior</div>
        <div class="refrow muted"><span>Mes</span><span>Ahorro · sobró</span></div>
        {filas.map(f => (
          <div key={f.mes} class={`refrow ${f.cierra === false ? 'warn-text' : ''}`}>
            <span>{corto(f.mes)}</span>
            <span>{fmt(f.ahorro, currency)} · {f.sobro === null ? 'sin ingresos' : fmt(f.sobro, currency)}{f.cierra ? ' ✓' : ''}</span>
          </div>
        ))}
      </section>
    </div>
  );
}

// El ahorro de un mes sale de lo que sobró el mes anterior; el acumulado del año es el que tiene que cerrar.
export function ControlAhorro({ s, currency, anual, month }) {
  const ref = anual ? `dic. ${Number(month.slice(0, 4)) - 1} a nov. ${month.slice(0, 4)}` : monthLabel(s.controlDe);
  return (
    <>
      <Control c={s} ahorro={s.ahorro} titulo={`Ingresos − gastos de ${ref}`} currency={currency} />
      {!anual && s.acumulado && month.slice(5) !== '01' && (
        <Control c={s.acumulado} ahorro={s.acumulado.ahorro} titulo={`Acumulado del año (ahorro de ene. a ${monthLabel(month).split(' ')[0]})`} currency={currency} />
      )}
    </>
  );
}

function Control({ c, ahorro, titulo, currency }) {
  if (c.control === null) return <section class="card small muted">{titulo}: faltan los ingresos de ese período para controlar el ahorro.</section>;
  return (
    <section class={`card small ${c.cierra ? '' : 'warn'}`}>
      <div class="refrow"><span>{titulo}</span><span>{fmt(c.control, currency)}</span></div>
      <div class="refrow"><span>Ahorro (a inversión)</span><span>{fmt(ahorro, currency)}</span></div>
      <div class="refrow strong">
        {c.cierra ? <span>✓ Cierra</span>
          : <span>{c.diferencia > 0 ? 'Se ahorró más de lo que sobró: faltan ingresos por cargar' : 'Sobró más de lo que se ahorró: quedó plata en las cuentas o faltan gastos'}</span>}
        {!c.cierra && <span>{fmt(Math.abs(c.diferencia), currency)}</span>}
      </div>
    </section>
  );
}
