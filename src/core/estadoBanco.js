// Estado de cuenta de la caja de ahorro de Itaú (.xls que se baja de Itaú Link) → movimientos que faltan.
// El banco no manda este estado por mail: lo sube alguien desde la app. Sirve para encontrar débitos y
// transferencias de los que Itaú no avisó, y para traer los créditos (sueldos, transferencias recibidas).
import { normalizeComercio } from './normalize.js';

const DIA = 86400000;
const INGRESOS = new Set(['Sueldo', 'Otros ingresos']);
const limpio = s => String(s ?? '').replace(/\s+/g, ' ').trim();

function fecha(s) {
  const m = limpio(s).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}

function monto(v) {
  if (typeof v === 'number') return v;
  let s = limpio(v).replace(/[$\s]/g, '');
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

/** Filas de la hoja (arrays de celdas) → { cuenta, moneda, titular, desde, hasta, lineas }. */
export function parseEstadoBanco(filas) {
  const rows = filas.map(r => (r || []).map(c => (typeof c === 'number' ? c : limpio(c))));
  const iMeta = rows.findIndex(r => r.includes('Nro de cuenta'));
  const iHead = rows.findIndex(r => r.includes('Fecha') && r.includes('Concepto') && r.includes('Débito'));
  if (iMeta < 0 || iHead < 0) throw new Error('El archivo no parece un estado de cuenta de Itaú');
  const meta = rows[iMeta], datos = rows[iMeta + 1] || [];
  const at = (r, nombre) => r[rows[iHead].indexOf(nombre)];
  const monedaTxt = String(datos[meta.indexOf('Moneda')] || '');
  const out = {
    cuenta: String(datos[meta.indexOf('Nro de cuenta')] || '').replace(/\D/g, ''),
    moneda: /d[oó]lar/i.test(monedaTxt) ? 'USD' : 'UYU',
    titular: String(datos[meta.indexOf('Nombre')] || ''),
    lineas: [],
  };
  for (const r of rows.slice(iHead + 1)) {
    const f = fecha(at(r, 'Fecha'));
    const concepto = limpio(at(r, 'Concepto'));
    if (!f || /^SALDO (ANTERIOR|FINAL)/i.test(concepto)) continue;
    const debito = monto(at(r, 'Débito')), credito = monto(at(r, 'Crédito'));
    if (!debito && !credito) continue;
    out.lineas.push({
      fecha: f, concepto, referencia: limpio(at(r, 'Referencia')),
      monto: credito || debito, credito: Boolean(credito),
      // Cuenta de la otra punta: destino si sale ("TRASPASO A"), origen si entra ("TRASPASO DE").
      cuentaDestino: (concepto.match(/TRASPASO (?:A|DE)\s*(\d+)/i) || [])[1] || '',
    });
  }
  out.desde = out.lineas[0]?.fecha || null;
  out.hasta = out.lineas.at(-1)?.fecha || null;
  return out;
}

/**
 * Reglas propias del estado de cuenta (lo que el texto del banco deja claro). Devuelve
 * { categoria, revisado, tipo? } o null si la línea va a la clasificación normal (reglas y cuentas).
 * - Compra de dólares (DEB. CAMBIOSST) y pago de tarjeta (DEB. VARIOS …VISA): movimiento interno.
 * - Órdenes de pago recibidas (CRE. CAMBIOSOP): sueldo si es ≥ la mitad de la mayor del período; si no, a revisar.
 * - Créditos con "REINTEGRO" en la referencia, devolución de IVA (REDIVA) y traspasos de terceros: reintegro
 *   (no es ingreso: el gasto ya se cargó dividido). Una cuenta de origen conocida con categoría de ingreso manda.
 */
function reglaBanco(l, { maxOP, cuentas, ingresos }) {
  const c = l.concepto.toUpperCase();
  if (!l.credito) {
    if (/^DEB\. CAMBIOSST/.test(c)) return { categoria: 'Movimiento interno', revisado: true };
    if (/^DEB\. VARIOS .*VISA/.test(c)) return { categoria: 'Movimiento interno', revisado: true, tipo: 'pago_tarjeta' };
    if (/^DEB\. CAMBIOSCOM/.test(c)) return { categoria: 'Bancos/Comisiones', revisado: true };
    return null;
  }
  if (/REINTEGRO/i.test(l.referencia)) return { categoria: 'Reintegro', revisado: true };
  if (/^CRE\. CAMBIOSOP/.test(c)) return l.monto >= maxOP / 2 ? { categoria: 'Sueldo', revisado: true } : { categoria: 'Otros ingresos', revisado: false };
  const cuenta = l.cuentaDestino && cuentas.find(x => String(x.numero) === l.cuentaDestino);
  if (cuenta && ingresos.has(cuenta.categoria)) return { categoria: cuenta.categoria, revisado: true, quien: cuenta.quien };
  // Traspasos de terceros (Itaú o, vía cambios TOLC/TOKE/RECH, de otros bancos) y devolución de IVA.
  if (/^REDIVA/.test(c) || /^TRASPASO DE/.test(c) || /^CRE\. CAMBIOS(TOLC|TOKE|RECH)/.test(c)) return { categoria: 'Reintegro', revisado: true };
  return null;
}

const esIngreso = m => m.tipo === 'ingreso' || INGRESOS.has(m.categoria);

/**
 * Cruza el estado de cuenta con los movimientos que ya hay. Una línea "ya estaba" si hay un movimiento de la
 * misma moneda y monto, ±3 días, del mismo sentido (crédito ↔ ingreso), que no sea de tarjeta de crédito ni de
 * otra cuenta. El texto no se compara: el banco y el mail nombran distinto lo mismo. Cada movimiento se usa una vez.
 * Lo de los últimos 2 días se deja para la próxima (el mail puede no haberse procesado todavía).
 */
export function conciliarBanco(estado, movs, { hoy, now = '', cuentas = [], ingresos = INGRESOS } = {}) {
  const maxOP = Math.max(0, ...estado.lineas.filter(l => l.credito && /^CRE\. CAMBIOSOP/i.test(l.concepto)).map(l => l.monto));
  const ult4 = estado.cuenta.slice(-4);
  const medio = `Cuenta ${ult4}`;
  const titular = cuentas.find(c => String(c.numero) === String(estado.cuenta) && String(c.tipo).startsWith('propia'))?.titular || '';
  const usados = new Set();
  const ids = new Set(movs.map(m => String(m.id)));
  const corte = Date.parse(hoy) - 2 * DIA;
  const candidatos = movs.filter(m => m.moneda === estado.moneda && m.tipo !== 'consumo_credito'
    && !(/^Cuenta \d{4}$/.test(m.medio || '') && m.medio !== medio));
  const vistos = {};
  let yaEstaban = 0, recientes = 0;
  const nuevos = [];
  for (const l of estado.lineas) {
    const clave = `${l.fecha}-${l.monto}`;
    const k = vistos[clave] = (vistos[clave] ?? -1) + 1;
    const id = `banco-${estado.cuenta}-${l.fecha}-${l.monto}-${k}`;
    const t = Date.parse(l.fecha);
    const par = candidatos.find(m => !usados.has(m.id) && Math.abs(Number(m.monto_orig) - l.monto) < 0.005
      && Math.abs(Date.parse(m.fecha) - t) <= 3 * DIA && esIngreso(m) === l.credito);
    if (par || ids.has(id)) { if (par) usados.add(par.id); yaEstaban++; continue; }
    if (t > corte) { recientes++; continue; }
    const traspaso = Boolean(l.cuentaDestino) && !l.credito;
    const regla = reglaBanco(l, { maxOP, cuentas, ingresos });
    nuevos.push({
      id, fecha: l.fecha,
      tipo: regla?.tipo || (l.credito ? 'ingreso' : traspaso ? 'transferencia' : 'debito_banco'),
      medio, comercio_raw: l.concepto, comercio: traspaso ? '' : normalizeComercio(l.concepto),
      cuenta_destino: l.cuentaDestino, banco_destino: '',
      descripcion: l.referencia || (traspaso ? `Transferencia a ${l.cuentaDestino}` : l.concepto),
      monto_orig: l.monto, moneda: estado.moneda,
      categoria: regla?.categoria || (l.credito ? 'Otros ingresos' : 'Otros'),
      quien: regla?.quien || (titular && ingresos.has(regla?.categoria || (l.credito ? 'Otros ingresos' : 'Otros')) ? titular : 'Compartido'),
      clasificado_por: regla?.revisado ? 'regla_contiene' : 'pendiente', revisado: Boolean(regla?.revisado), bloqueado: false, origen: 'estado_banco',
      nota: `Estado de cuenta ${estado.cuenta}`, creado: now, modificado: now,
    });
  }
  return { yaEstaban, recientes, nuevos };
}
