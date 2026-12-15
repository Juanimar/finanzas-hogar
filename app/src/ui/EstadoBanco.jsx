import { useState } from 'preact/hooks';
import { parseEstadoBanco, conciliarBanco } from '../../../src/core/estadoBanco.js';
import { fmt, dayLabel } from './format.js';

// Botón "Subir estado de cuenta del banco": lee el .xls de Itaú Link en el navegador, lo cruza con lo que ya
// hay y ofrece agregar solo lo que falta (débitos y transferencias sin aviso, créditos como ingresos).
export function SubirEstadoBanco({ state, store }) {
  const [st, setSt] = useState(null); // { estado: 'leyendo'|'listo'|'error'|'guardado', ... }

  async function leer(e) {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!file) return;
    setSt({ estado: 'leyendo' });
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: 'array' });
      const filas = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' });
      const estado = parseEstadoBanco(filas);
      const hoy = new Date().toISOString().slice(0, 10);
      const ingresos = new Set(state.categorias.filter(c => c.grupo === 'Ingresos').map(c => c.nombre));
      setSt({ estado: 'listo', info: estado, ...conciliarBanco(estado, state.movs, { hoy, cuentas: state.cuentas, ingresos }) });
    } catch (err) {
      setSt({ estado: 'error', error: err.message || 'No pude leer el archivo' });
    }
  }

  async function guardar() {
    const n = st.nuevos.length;
    await store.importarEstadoBanco(st.nuevos);
    setSt({ estado: 'guardado', n });
  }

  return (
    <div class="estado-banco">
      {!st || st.estado === 'guardado' || st.estado === 'error' ? (
        <label class="ghost upload small">
          Subir estado de cuenta del banco (.xls)
          <input type="file" accept=".xls,.xlsx,application/vnd.ms-excel" onChange={leer} hidden />
        </label>
      ) : null}
      {st?.estado === 'leyendo' && <div class="card small muted">Leyendo el estado de cuenta…</div>}
      {st?.estado === 'error' && <div class="card warn small">{st.error}. Bajalo desde Itaú Link (Excel) y probá de nuevo.</div>}
      {st?.estado === 'guardado' && <div class="card small">Listo: {st.n === 1 ? 'se agregó 1 movimiento' : `se agregaron ${st.n} movimientos`}. Quedaron en Revisar.</div>}
      {st?.estado === 'listo' && (
        <div class="card">
          <div class="muted small">Cuenta {st.info.cuenta} ({st.info.moneda === 'USD' ? 'dólares' : 'pesos'}) · {dayLabel(st.info.desde)} al {dayLabel(st.info.hasta)}</div>
          <div class="small">
            {st.info.lineas.length} movimientos en el banco · {st.yaEstaban} ya estaban
            {st.recientes ? ` · ${st.recientes} de los últimos 2 días quedan para la próxima` : ''}
          </div>
          {st.nuevos.length === 0 ? (
            <p class="small"><b>No falta nada.</b> Todo lo del banco ya estaba en la app.</p>
          ) : (
            <>
              <p class="small"><b>Faltaban {st.nuevos.length}:</b></p>
              {st.nuevos.map(m => (
                <div key={m.id} class="refrow small">
                  <span class="tn">{dayLabel(m.fecha)} · {m.descripcion} <span class="muted">· {m.categoria}{m.revisado ? '' : ' (a revisar)'}</span></span>
                  <span class={m.tipo === 'ingreso' ? 'pos' : ''}>{m.tipo === 'ingreso' ? '+' : ''}{fmt(m.monto_orig, m.moneda)}</span>
                </div>
              ))}
            </>
          )}
          <div class="row-btns">
            <button class="ghost" onClick={() => setSt(null)}>{st.nuevos.length ? 'Cancelar' : 'Cerrar'}</button>
            {st.nuevos.length > 0 && <button class="primary" onClick={guardar}>Agregar {st.nuevos.length}</button>}
          </div>
        </div>
      )}
    </div>
  );
}
