import { describe, it, expect } from 'vitest';
import { ingresosBalance } from '../src/core/balance.js';

// Pestaña "Balance" (valores como se ven en la planilla).
const rows = [
  ['Año', 'Mes', 'Monto', 'Persona', '', '', '', 'Ingresos'],
  ['2025', '12', '373032', 'Juani'],
  ['2025', '12', '153255', 'Mili'],
  ['2026', '1', '222541', 'Juani'],
  ['2026', '1', '75312', 'Mili'],
  ['2026', '2', '$362.910', 'Mili'],
  ['2026', '10', '', 'Mili'],          // mes sin anotar: no entra
];

describe('ingresosBalance', () => {
  it('Mili siempre; Juani solo antes de que su sueldo entre por el banco; id por persona y mes', () => {
    const r = ingresosBalance(rows, [], { juaniDesdeBanco: '2026-01' });
    expect(r.nuevos.map(m => [m.id, m.fecha, m.monto_orig, m.quien, m.categoria, m.tipo])).toEqual([
      ['balance-juani-2025-12', '2025-12-31', 373032, 'Juani', 'Sueldo', 'ingreso'],
      ['balance-mili-2025-12', '2025-12-31', 153255, 'Mili', 'Sueldo', 'ingreso'],
      ['balance-mili-2026-01', '2026-01-31', 75312, 'Mili', 'Sueldo', 'ingreso'],
      ['balance-mili-2026-02', '2026-02-28', 362910, 'Mili', 'Sueldo', 'ingreso'],
    ]);
    expect(r.nuevos[0]).toMatchObject({ moneda: 'UYU', origen: 'balance', revisado: true, clasificado_por: 'manual' });
  });
  it('no duplica lo que ya está y avisa si cambió el monto en la planilla', () => {
    const ya = [{ id: 'balance-mili-2026-01', monto_orig: 75312 }, { id: 'balance-mili-2026-02', monto_orig: 300000 }];
    const r = ingresosBalance(rows, ya, { juaniDesdeBanco: '2025-01' });
    expect(r.nuevos.map(m => m.id)).toEqual(['balance-mili-2025-12']);
    expect(r.cambios).toEqual([{ id: 'balance-mili-2026-02', monto_orig: 362910 }]);
  });
  it('sin la tabla, nada', () => {
    expect(ingresosBalance([['x']], [], {})).toEqual({ nuevos: [], cambios: [] });
  });
});
