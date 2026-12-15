import { SPREADSHEET_ID } from './config.js';
import { TABS, rowToObj, objToRow } from '../../src/core/schema.js';
import { resolveRows } from './rows.js';

const ID_FIELD = { movimientos: 'id', reglas: 'id', cuentas: 'numero', posiciones: 'fecha' };

const BASE = `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}`;
const colLetter = n => { let s = ''; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
const range = (tab, from, to) => encodeURIComponent(`'${tab.name}'!A${from}:${colLetter(tab.columns.length)}${to ?? ''}`);

export function sheetsClient(getToken) {
  async function call(path, opts = {}) {
    const r = await fetch(`${BASE}${path}`, { ...opts, headers: { Authorization: `Bearer ${getToken()}`, 'Content-Type': 'application/json' } });
    if (r.status === 401) throw Object.assign(new Error('Sesión vencida'), { code: 401 });
    if (r.status === 403) {
      const body = await r.text();
      if (/insufficient|SCOPE/i.test(body)) throw Object.assign(new Error('Falta el permiso para la planilla'), { code: 403 });
      throw new Error(`Sin permiso para la planilla (403). ¿Entraste con la cuenta correcta? ${body.slice(0, 120)}`);
    }
    if (!r.ok) throw new Error(`Sheets ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return r.json();
  }
  return {
    async readTab(key) {
      const tab = TABS[key];
      const d = await call(`/values/${range(tab, 2)}?valueRenderOption=UNFORMATTED_VALUE`);
      return (d.values || []).map((row, i) => ({ ...rowToObj(tab.columns, row), _row: i + 2 }));
    },
    /** Lectura cruda de una pestaña del usuario (como se ve en la planilla). */
    async readRange(a1) {
      const d = await call(`/values/${encodeURIComponent(a1)}?valueRenderOption=FORMATTED_VALUE`);
      return d.values || [];
    },
    /** Escribe celdas sueltas interpretándolas como si las tipeara alguien (fechas d/m/aaaa → fecha). */
    async writeCells(cells) {
      await call('/values:batchUpdate', {
        method: 'POST',
        body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data: cells.map(([range, value]) => ({ range, values: [[value]] })) }),
      });
    },
    async updateRows(key, objs) {
      if (!objs.length) return;
      const tab = TABS[key];
      const idField = ID_FIELD[key];
      if (idField) {
        // Re-read the id column and write each object where its id actually is now.
        const col = colLetter(tab.columns.indexOf(idField) + 1);
        const d = await call(`/values/${encodeURIComponent(`'${tab.name}'!${col}2:${col}`)}?valueRenderOption=UNFORMATTED_VALUE`);
        const fresh = (d.values || []).map(r => r[0]);
        const idsByRow = Object.fromEntries(fresh.map((v, i) => [i + 2, v]));
        const { ok, stale } = resolveRows(objs, idsByRow, idField, fresh);
        if (stale.length) throw new Error(`${stale.length} fila(s) ya no están en la planilla; recargá la app`);
        objs = ok;
      }
      await call('/values:batchUpdate', {
        method: 'POST',
        body: JSON.stringify({ valueInputOption: 'RAW', data: objs.map(o => ({ range: decodeURIComponent(range(tab, o._row, o._row)), values: [objToRow(tab.columns, o)] })) }),
      });
    },
    async appendRows(key, objs) {
      if (!objs.length) return [];
      const tab = TABS[key];
      const d = await call(`/values/${range(tab, 1)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
        method: 'POST', body: JSON.stringify({ values: objs.map(o => objToRow(tab.columns, o)) }),
      });
      const first = Number((d.updates?.updatedRange || '').match(/!A(\d+)/)?.[1]);
      return objs.map((o, i) => ({ ...o, _row: first ? first + i : undefined }));
    },
  };
}
