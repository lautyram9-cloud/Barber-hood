import { describe, expect, it } from 'vitest';
import { elegirBarbero, horariosBarbero, horariosLibres, type AgendaCtx } from '@/domain/logic';
import { desdeInfoPublica } from '@/domain/reserva';
import { guardarHorariosBarbero, resumenDias, formHorario } from '@/domain/ajustes';
import type { PublicInfo } from '@/lib/database.types';

/** Próxima fecha (a más de una semana) que cae en el día pedido (0=dom … 6=sáb). */
function proximo(dia: number) {
  const d = new Date(); d.setDate(d.getDate() + 8);
  while (d.getDay() != dia) d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const lunes = proximo(1), martes = proximo(2);
const base: AgendaCtx = {
  barberos: [{ id: 'beto', slotMin: 60 }, { id: 'ana', slotMin: 60 }],
  horario: { 1: [['10:00', '12:00']], 2: [['10:00', '12:00']] },
  turnos: [],
};
const conAna: AgendaCtx = { ...base, horarioBarbero: { ana: { 1: [['16:00', '18:00']] } } };

describe('horario propio por barbero', () => {
  it('sin horario propio, todos usan el general', () => {
    expect(horariosBarbero(base, lunes, 'ana')).toEqual(['10:00', '11:00']);
  });
  it('con horario propio, solo atiende en el suyo y el resto sigue igual', () => {
    expect(horariosBarbero(conAna, lunes, 'ana')).toEqual(['16:00', '17:00']);
    expect(horariosBarbero(conAna, lunes, 'beto')).toEqual(['10:00', '11:00']);
  });
  it('un día que no carga es un día que no trabaja (aunque el general abra)', () => {
    expect(horariosBarbero(conAna, martes, 'ana')).toEqual([]);
    expect(horariosBarbero(conAna, martes, 'beto')).toEqual(['10:00', '11:00']);
  });
  it('sin días cargados no atiende nunca', () => {
    const c: AgendaCtx = { ...base, horarioBarbero: { ana: {} } };
    expect(horariosBarbero(c, lunes, 'ana')).toEqual([]);
    expect(horariosBarbero(c, martes, 'ana')).toEqual([]);
  });
  it('"cualquiera" junta los horarios de todos y asigna al barbero que sí atiende', () => {
    expect(horariosLibres(conAna, lunes, '')).toEqual(['10:00', '11:00', '16:00', '17:00']);
    expect(elegirBarbero(conAna, lunes, '16:00', '')).toBe('ana');
    expect(elegirBarbero(conAna, lunes, '10:00', '')).toBe('beto');
    expect(elegirBarbero(conAna, martes, '16:00', '')).toBe('');
  });
  it('un turno ocupa solo el horario de su barbero', () => {
    const c: AgendaCtx = { ...conAna, turnos: [{ fecha: lunes, hora: '16:00', barberoId: 'ana', duracionMin: 60 }] };
    expect(horariosBarbero(c, lunes, 'ana')).toEqual(['17:00']);
  });
});

describe('reserva pública con horarios por barbero', () => {
  const info = (extra: Partial<PublicInfo>): PublicInfo => ({
    barberos: [{ id: 'beto', nombre: 'Beto', slot_min: 60 }, { id: 'ana', nombre: 'Ana', slot_min: 60, propio: true }],
    servicios: [], horarios: [{ dia: 1, desde: '10:00:00', hasta: '12:00:00' }], ocupados: [], ...extra,
  } as PublicInfo);
  it('arma el horario de cada barbero con propio', () => {
    const { ctx } = desdeInfoPublica(info({ horarios_barbero: [{ b: 'ana', dia: 1, desde: '16:00:00', hasta: '18:00:00' }] }));
    expect(ctx.horarioBarbero).toEqual({ ana: { 1: [['16:00', '18:00']] } });
    expect(horariosBarbero(ctx, lunes, 'ana')).toEqual(['16:00', '17:00']);
  });
  it('propio sin filas = no trabaja; sin la clave nueva (base vieja) todo igual que antes', () => {
    const { ctx } = desdeInfoPublica(info({}));
    expect(horariosBarbero(ctx, lunes, 'ana')).toEqual([]);
    const viejo = desdeInfoPublica({ barberos: [{ id: 'beto', nombre: 'Beto', slot_min: 60 }], servicios: [], horarios: [{ dia: 1, desde: '10:00', hasta: '12:00' }], ocupados: [] } as PublicInfo);
    expect(horariosBarbero(viejo.ctx, lunes, 'beto')).toEqual(['10:00', '11:00']);
  });
});

describe('Ajustes: guardar horario de un barbero', () => {
  const llamadas: { fn: string; args: unknown }[] = [];
  const db = { rpc: async (fn: string, args: unknown) => { llamadas.push({ fn, args }); return { data: null, error: null }; } };
  it('manda las filas si es propio y vacío si vuelve al general', async () => {
    llamadas.length = 0;
    const filas = [{ dia: 1, desde: '10:00', hasta: '12:00' }];
    await guardarHorariosBarbero(db as never, 'ana', true, filas);
    await guardarHorariosBarbero(db as never, 'ana', false, filas);
    expect(llamadas).toEqual([
      { fn: 'guardar_horarios_barbero', args: { p_barbero: 'ana', p_propio: true, p: filas } },
      { fn: 'guardar_horarios_barbero', args: { p_barbero: 'ana', p_propio: false, p: [] } },
    ]);
  });
  it('resumen y formulario', () => {
    expect(resumenDias({ 1: [['10:00', '12:00']], 6: [['10:00', '12:00']] })).toBe('Lun · Sáb');
    expect(resumenDias({})).toBe('No trabaja ningún día');
    expect(formHorario({ 1: [['10:00', '12:00']] }, true)[1]).toEqual({ abierto: true, tramos: '10:00-12:00' });
    expect(formHorario({ 1: [['10:00', '12:00']] }, true)[2].abierto).toBe(false);
  });
});
