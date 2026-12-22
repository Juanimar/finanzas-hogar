import { describe, it, expect } from 'vitest';
import { parseEstadoBanco, conciliarBanco } from '../src/core/estadoBanco.js';

// Mismo formato que el .xls de Itaú (datos inventados).
const filas = [
  [], [], [],
  ['', 'Nombre', '', '', 'Tipo de cuenta', 'Moneda', 'Nro de cuenta', '', ''],
  ['', 'PEREZ JUAN', '', '', 'Caja de Ahorro', 'Pesos', '1234567', '', ''],
  [],
  ['', 'Fecha', 'Concepto', '', 'Débito', 'Crédito', 'Saldo', 'Referencia', 'Destino'],
  ['', '01/11/2026', 'SALDO ANTERIOR', '', '', '', 50000, '', ''],
  ['', '02/11/2026', 'TRASPASO A  0001111ILINK', '', 1500, '', 48500, 'ALQUILER COCHERA', 'Otro'],
  ['', '03/11/2026', 'COMPRA EXTERIOR', '', '99,50', '', 48400.5, '', ''],
  ['', '05/11/2026', 'TRANSF RECIBIDA SUELDO', '', '', 80000, 128400.5, 'EMPRESA SA', ''],
  ['', '06/11/2026', 'TRASPASO A  0002222ILINK', '', 700, '', 127700.5, '', ''],
  ['', '', 'SALDO FINAL', '', '', '', 127700.5, '', ''],
];

describe('parseEstadoBanco', () => {
  it('lee cuenta, moneda y líneas (sin saldos), con montos en número o texto', () => {
    const e = parseEstadoBanco(filas);
    expect(e.cuenta).toBe('1234567');
    expect(e.moneda).toBe('UYU');
    expect(e.desde).toBe('2026-11-02');
    expect(e.hasta).toBe('2026-11-06');
    expect(e.lineas).toEqual([
      { fecha: '2026-11-02', concepto: 'TRASPASO A 0001111ILINK', referencia: 'ALQUILER COCHERA', monto: 1500, credito: false, cuentaDestino: '0001111' },
      { fecha: '2026-11-03', concepto: 'COMPRA EXTERIOR', referencia: '', monto: 99.5, credito: false, cuentaDestino: '' },
      { fecha: '2026-11-05', concepto: 'TRANSF RECIBIDA SUELDO', referencia: 'EMPRESA SA', monto: 80000, credito: true, cuentaDestino: '' },
      { fecha: '2026-11-06', concepto: 'TRASPASO A 0002222ILINK', referencia: '', monto: 700, credito: false, cuentaDestino: '0002222' },
    ]);
  });
  it('rechaza archivos que no son un estado de cuenta', () => {
    expect(() => parseEstadoBanco([['hola']])).toThrow(/estado de cuenta/);
  });
});

describe('conciliarBanco', () => {
  const e = parseEstadoBanco(filas);
  const ex = (fecha, monto, extra = {}) => ({ id: `x-${fecha}-${monto}`, fecha, monto_orig: monto, moneda: 'UYU', tipo: 'transferencia', medio: 'Cuenta 4567', categoria: 'Otros', ...extra });

  it('saltea lo que ya llegó por mail (misma plata, ±3 días, aunque el texto sea otro) y arma lo que falta', () => {
    const movs = [
      ex('2026-11-03', 1500),                                                     // el traspaso del 2/11, un día después
      ex('2026-11-03', 99.5, { tipo: 'consumo_credito', medio: 'Visa 1025' }),    // crédito: no sale de la cuenta, no cuenta
      ex('2026-11-06', 700, { medio: 'Cuenta 9089' }),                            // otra cuenta: no cuenta
    ];
    const r = conciliarBanco(e, movs, { hoy: '2026-12-01' });
    expect(r.yaEstaban).toBe(1);
    expect(r.recientes).toBe(0);
    expect(r.nuevos.map(m => [m.fecha, m.monto_orig, m.tipo, m.cuenta_destino, m.medio, m.origen])).toEqual([
      ['2026-11-03', 99.5, 'debito_banco', '', 'Cuenta 4567', 'estado_banco'],
      ['2026-11-05', 80000, 'ingreso', '', 'Cuenta 4567', 'estado_banco'],
      ['2026-11-06', 700, 'transferencia', '0002222', 'Cuenta 4567', 'estado_banco'],
    ]);
    const sueldo = r.nuevos[1];
    expect(sueldo.categoria).toBe('Otros ingresos');       // un crédito nunca suma como gasto
    expect(sueldo.descripcion).toBe('EMPRESA SA');
    expect(sueldo.id).toBe('banco-1234567-2026-11-05-80000-0');
  });

  it('un crédito solo se empareja con ingresos y un débito nunca con ingresos', () => {
    const movs = [ex('2026-11-05', 80000, { tipo: 'manual', medio: 'Efectivo', categoria: 'Sueldo' })];
    const r = conciliarBanco(e, movs, { hoy: '2026-12-01' });
    expect(r.yaEstaban).toBe(1);
    expect(r.nuevos.some(m => m.monto_orig === 80000)).toBe(false);
  });

  it('volver a subir el mismo archivo no duplica', () => {
    const primera = conciliarBanco(e, [], { hoy: '2026-12-01' }).nuevos;
    expect(conciliarBanco(e, primera, { hoy: '2026-12-01' }).nuevos).toEqual([]);
  });

  it('deja para la próxima lo de los últimos 2 días (el mail puede estar en camino)', () => {
    const r = conciliarBanco(e, [], { hoy: '2026-11-07' });
    expect(r.recientes).toBe(1);
    expect(r.nuevos.map(m => m.fecha)).not.toContain('2026-11-06');
  });
});

describe('clasificación de líneas del banco', () => {
  const filas2 = [
    ['', 'Nombre', '', '', 'Tipo de cuenta', 'Moneda', 'Nro de cuenta'],
    ['', 'PEREZ JUAN', '', '', 'Caja de Ahorro', 'Pesos', '1234567'],
    ['', 'Fecha', 'Concepto', '', 'Débito', 'Crédito', 'Saldo', 'Referencia', 'Destino'],
    ['', '02/11/2026', 'DEB. CAMBIOSST....111111', '', 140000, '', 0, '', ''],
    ['', '03/11/2026', 'DEB. VARIOS VISA-ILINK', '', 43000, '', 0, '', ''],
    ['', '04/11/2026', 'TRASPASO DE 5550001ILINK', '', '', 500, 0, 'asado', 'Otro'],
    ['', '05/11/2026', 'TRASPASO DE 9990001MTPAY', '', '', 25000, 0, 'VIATICOS NOV', ''],
    ['', '06/11/2026', 'TRASPASO DE 9990001MTPAY', '', '', 9000, 0, 'REINTEGRO GASTOS', ''],
    ['', '07/11/2026', 'REDIVA 19210FROG', '', '', 20, 0, '', ''],
    ['', '28/11/2026', 'CRE. CAMBIOSOP....222222', '', '', 170000, 0, '', ''],
    ['', '29/11/2026', 'CRE. CAMBIOSOP....333333', '', '', 16000, 0, '', ''],
    ['', '29/11/2026', 'COMPRA SUCIVE LINK', '', 22000, '', 0, '', ''],
    ['', '10/11/2026', 'CRE. CAMBIOSTOLC29303928', '', '', 840, 0, '', ''],
    ['', '11/11/2026', 'DEB. CAMBIOSCOM.35705173', '', 45, '', 0, '', ''],
  ];
  const cuentas = [{ numero: '9990001', tipo: 'tercero', nombre: 'Club', categoria: 'Otros ingresos', quien: 'Juani' }];
  const r = conciliarBanco(parseEstadoBanco(filas2), [], { hoy: '2026-12-15', cuentas });
  const por = Object.fromEntries(r.nuevos.map(m => [`${m.fecha} ${m.monto_orig}`, [m.categoria, m.revisado, m.tipo]]));
  it('compra de dólares y pago de tarjeta: movimiento interno', () => {
    expect(por['2026-11-02 140000']).toEqual(['Movimiento interno', true, 'debito_banco']);
    expect(por['2026-11-03 43000']).toEqual(['Movimiento interno', true, 'pago_tarjeta']);
  });
  it('orden de pago grande = sueldo; chica = otros ingresos a revisar', () => {
    expect(por['2026-11-28 170000']).toEqual(['Sueldo', true, 'ingreso']);
    expect(por['2026-11-29 16000']).toEqual(['Otros ingresos', false, 'ingreso']);
  });
  it('traspasos recibidos: reintegro, salvo cuenta conocida de ingresos; "REINTEGRO" manda', () => {
    expect(por['2026-11-04 500']).toEqual(['Reintegro', true, 'ingreso']);
    expect(por['2026-11-05 25000']).toEqual(['Otros ingresos', true, 'ingreso']);
    expect(por['2026-11-06 9000']).toEqual(['Reintegro', true, 'ingreso']);
    expect(por['2026-11-07 20']).toEqual(['Reintegro', true, 'ingreso']);
    expect(por['2026-11-10 840']).toEqual(['Reintegro', true, 'ingreso']);
    expect(por['2026-11-11 45']).toEqual(['Bancos/Comisiones', true, 'debito_banco']);
  });
  it('los ingresos de una cuenta propia son de su titular (Cuentas); sin la cuenta, Compartido', () => {
    const conPropia = [...cuentas, { numero: '1234567', tipo: 'propia_interna', nombre: 'Caja de ahorro', titular: 'Juani' }];
    const q = conciliarBanco(parseEstadoBanco(filas2), [], { hoy: '2026-12-15', cuentas: conPropia }).nuevos;
    const quien = monto => q.find(m => m.monto_orig === monto).quien;
    expect(quien(170000)).toBe('Juani');                     // sueldo
    expect(quien(16000)).toBe('Juani');                      // otros ingresos a revisar
    expect(quien(500)).toBe('Compartido');                   // reintegro: sigue compartido
    expect(r.nuevos.find(m => m.monto_orig === 170000).quien).toBe('Compartido');
  });
  it('el resto queda pendiente para la clasificación normal', () => {
    expect(por['2026-11-29 22000']).toEqual(['Otros', false, 'debito_banco']);
    expect(r.nuevos.find(m => m.monto_orig === 500).cuenta_destino).toBe('5550001');
  });
});
