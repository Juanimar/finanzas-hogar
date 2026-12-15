import { learnFromEdit } from '../../src/core/learn.js';
import { applyToSimilar, classify } from '../../src/core/classify.js';
import { normalizeComercio } from '../../src/core/normalize.js';
import { pickRate, computeAmounts } from '../../src/core/money.js';
import { nowMontevideoIso } from '../../src/core/dates.js';
import { balanceParaActualizar } from '../../src/core/inversiones.js';

export function createStore(client) {
  let state = { loading: true, error: null, movs: [], reglas: [], cuentas: [], categorias: [], cotizaciones: [], logs: [], posiciones: [], inversiones: [] };
  const subs = new Set();
  const set = patch => { state = { ...state, ...patch }; subs.forEach(f => f(state)); };

  async function upsert(key, list, obj, match) {
    const i = list.findIndex(match);
    if (i >= 0 && list[i]._row) {
      const merged = { ...list[i], ...obj, _row: list[i]._row };
      await client.updateRows(key, [merged]);
      return list.map((x, j) => (j === i ? merged : x));
    }
    const [added] = await client.appendRows(key, [obj]);
    return [...list, added];
  }

  // Writes run one at a time so each sees the rules/accounts the previous one created.
  let queue = Promise.resolve();
  function guard(fn) {
    const run = queue.then(fn).catch(e => { set({ error: e.message }); });
    queue = run;
    return run;
  }

  return {
    get: () => state,
    subscribe(f) { subs.add(f); return () => subs.delete(f); },
    clearError: () => set({ error: null }),

    async load() {
      set({ loading: true, error: null });
      try {
        const opcional = new Set(['log', 'posiciones']);
        const [[movs, reglas, cuentas, categorias, cotizaciones, logs, posiciones], inversiones] = await Promise.all([
          Promise.all(['movimientos', 'reglas', 'cuentas', 'categorias', 'cotizaciones', 'log', 'posiciones']
            .map(k => client.readTab(k).catch(e => (opcional.has(k) ? [] : Promise.reject(e))))),
          (client.readRange ? client.readRange("'Inversiones'!A1:L300") : Promise.resolve([])).catch(() => []),
        ]);
        set({
          loading: false, movs, reglas, cuentas, cotizaciones, logs, posiciones, inversiones,
          categorias: categorias.filter(c => c.activa !== false).sort((a, b) => a.orden - b.orden),
        });
      } catch (e) { set({ loading: false, error: e.message }); if (e.code === 401 || e.code === 403) throw e; }
    },

    /** Guarda la foto de la cartera (reporte Maiorano). Una por fecha: si ya hay una ese día, la reemplaza. */
    guardarPosicion(p) {
      return guard(async () => {
        const fila = {
          fecha: p.fecha, total_usd: p.total, efectivo_usd: p.efectivo,
          detalle: JSON.stringify({ composicion: p.composicion, tenencias: p.tenencias, cupones: p.cupones, tipoCambio: p.tipoCambio }),
          origen: 'reporte_maiorano', creado: nowMontevideoIso(),
        };
        const posiciones = await upsert('posiciones', state.posiciones, fila, x => String(x.fecha) === p.fecha);
        set({ posiciones });
        // La fila de balance de la pestaña Inversiones pasa a ser este reporte, así la MWRR de la planilla y la de la app coinciden.
        const b = client.writeCells && balanceParaActualizar(state.inversiones || [], p);
        if (b) {
          await client.writeCells([[`'Inversiones'!C${b.fila}`, b.fecha], [`'Inversiones'!F${b.fila}`, b.total]]);
          set({ inversiones: await client.readRange("'Inversiones'!A1:L300") });
        }
      });
    },

    /** Confirm or correct a movement; learns a rule/account and resolves similar pending ones. */
    review(movIn, edit) {
      return guard(async () => {
        const mov = state.movs.find(m => m.id === movIn.id) || movIn;
        const now = nowMontevideoIso();
        const { reglaUpsert, cuentaUpsert } = learnFromEdit(mov, edit, state, now);
        let { reglas, cuentas } = state;
        // Optimistic: apply the learned rule locally first so the UI resolves siblings immediately.
        const local = (list, obj, match) => (obj ? (list.some(match) ? list.map(x => (match(x) ? { ...x, ...obj } : x)) : [...list, obj]) : list);
        const mRegla = r => r.tipo === 'exacta' && reglaUpsert && r.patron === reglaUpsert.patron;
        const mCuenta = c => cuentaUpsert && String(c.numero) === cuentaUpsert.numero;
        set({ reglas: local(reglas, reglaUpsert, mRegla), cuentas: local(cuentas, cuentaUpsert, mCuenta) });
        if (reglaUpsert) reglas = await upsert('reglas', reglas, reglaUpsert, mRegla);
        if (cuentaUpsert) cuentas = await upsert('cuentas', cuentas, cuentaUpsert, mCuenta);

        const changedSomething = ['categoria', 'quien', 'descripcion'].some(k => edit[k] !== undefined && edit[k] !== mov[k]);
        const updated = {
          ...mov,
          categoria: edit.categoria ?? mov.categoria,
          quien: edit.quien ?? mov.quien,
          descripcion: edit.descripcion || edit.nombreCuenta || mov.descripcion,
          nota: edit.nota ?? mov.nota,
          parte: edit.parte !== undefined ? edit.parte : mov.parte,
          clasificado_por: changedSomething || mov.clasificado_por === 'pendiente' ? 'manual' : mov.clasificado_por,
          revisado: true,
          bloqueado: mov.bloqueado || changedSomething,
          modificado: now,
        };
        const others = state.movs.filter(m => m.id !== mov.id);
        const similar = applyToSimilar(others, reglas, cuentas).map(m => ({ ...m, modificado: now }));
        const byId = new Map([updated, ...similar].map(m => [m.id, m]));
        set({ reglas, cuentas, movs: state.movs.map(m => byId.get(m.id) || m) });
        await client.updateRows('movimientos', [...byId.values()]);
      });
    },

    suggest(descripcion) {
      const c = classify({ tipo: 'manual', descripcion, medio: 'Efectivo' }, state);
      return c.clasificado_por === 'pendiente' ? null : c;
    },

    /** Movimientos que faltaban según el estado de cuenta del banco: se clasifican como cualquier otro y se agregan. */
    importarEstadoBanco(nuevos) {
      return guard(async () => {
        // Un crédito puede quedar como ingreso o como "No es gasto" (Reintegro, Movimiento interno), nunca como gasto.
        const ingresos = new Set(state.categorias.filter(c => c.grupo === 'Ingresos' || c.grupo === 'No es gasto').map(c => c.nombre));
        const movs = nuevos.map(m => {
          const rate = pickRate(state.cotizaciones, m.fecha)?.usd_uyu || '';
          // Lo que las reglas del banco ya resolvieron (sueldo, cambios, reintegros) no se toca.
          const c = m.clasificado_por === 'pendiente' ? classify(m, state) : m;
          // Un crédito nunca puede terminar como gasto: si la regla no dice un ingreso, queda "Otros ingresos" a revisar.
          const cls = m.tipo === 'ingreso' && !ingresos.has(c.categoria) ? { categoria: m.categoria, clasificado_por: 'pendiente', revisado: false } : c;
          // Sin regla, la referencia del banco ("ALQUILER COCHERA") dice más que "Transferencia a 0001111".
          const descripcion = cls.clasificado_por === 'pendiente' && m.descripcion ? m.descripcion : cls.descripcion || m.descripcion;
          return { ...m, ...cls, descripcion, cotizacion: rate, ...computeAmounts(Number(m.monto_orig), m.moneda, rate) };
        });
        const added = await client.appendRows('movimientos', movs);
        set({ movs: [...state.movs, ...added] });
      });
    },

    addManual({ fecha, monto, moneda, descripcion, categoria, quien }) {
      return guard(async () => {
        const now = nowMontevideoIso();
        const rate = pickRate(state.cotizaciones, fecha)?.usd_uyu || '';
        const mov = {
          id: `man-${Date.now().toString(36)}`, fecha, tipo: 'manual', medio: 'Efectivo', comercio_raw: descripcion,
          comercio: normalizeComercio(descripcion), cuenta_destino: '', banco_destino: '', descripcion,
          monto_orig: Number(monto), moneda, cotizacion: rate, ...computeAmounts(Number(monto), moneda, rate),
          categoria, quien, clasificado_por: 'manual', revisado: true, bloqueado: true, origen: 'manual',
          nota: '', creado: now, modificado: now,
        };
        const [added] = await client.appendRows('movimientos', [mov]);
        const { reglaUpsert } = learnFromEdit({ ...mov, categoria: undefined }, { categoria, descripcion }, state, now);
        let { reglas } = state;
        if (reglaUpsert) reglas = await upsert('reglas', reglas, reglaUpsert, r => r.tipo === 'exacta' && r.patron === reglaUpsert.patron);
        set({ reglas, movs: [...state.movs, added] });
      });
    },
  };
}
