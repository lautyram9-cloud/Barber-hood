import { describe, expect, it } from 'vitest';
import { cobrarTurno, validarPropina } from '@/domain/turnos';

describe('propina', () => {
  it.each([['', 0], ['  ', 0], ['500', 500], ['1500,5', 1500.5], ['10.256', 10.26], ['0', 0]])('"%s" → %s', (t, m) => expect(validarPropina(t)).toEqual({ monto: m }));
  it.each([['-1'], ['abc'], ['1e99'], ['20000000']])('"%s" no vale', (t) => expect(validarPropina(t)).toHaveProperty('error'));
});

describe('cobrarTurno', () => {
  const llamar = (resp: { error?: unknown } = {}) => {
    const l: unknown[] = [];
    return { l, db: { rpc: async (fn: string, a: unknown) => { l.push([fn, a]); return { data: 1, ...resp }; } } as never };
  };
  it('sin extras manda lo de siempre', async () => {
    const { l, db } = llamar(); await cobrarTurno(db, 't1', '');
    expect(l).toEqual([['cobrar_turno', { p_turno: 't1', p_medio: 'efectivo' }]]);
  });
  it('con extras los suma', async () => {
    const { l, db } = llamar(); await cobrarTurno(db, 't1', 'tarjeta', { servicios: ['a', 'b'], propina: 300 });
    expect(l).toEqual([['cobrar_turno', { p_turno: 't1', p_medio: 'tarjeta', p_servicios: ['a', 'b'], p_propina: 300 }]]);
  });
  it('base sin etapa 18: avisa qué falta, solo si se usaron extras', async () => {
    const falta = { error: { code: 'PGRST202', message: 'Could not find the function public.cobrar_turno(p_medio, p_propina, p_turno)' } };
    await expect(cobrarTurno(llamar(falta).db, 't1', 'efectivo', { propina: 100 })).rejects.toThrow('falta ejecutar la etapa 18');
    await expect(cobrarTurno(llamar(falta).db, 't1', 'efectivo')).rejects.toMatchObject({ code: 'PGRST202' });
  });
});
