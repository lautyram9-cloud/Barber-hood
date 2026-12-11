import { describe, expect, it } from 'vitest';
import { datosNegocio, enlaceSeguro } from '@/domain/reserva';
import { validarNegocio } from '@/domain/ajustes';

describe('datos del negocio en la reserva', () => {
  it('solo links https', () => {
    expect(enlaceSeguro('https://maps.app.goo.gl/abc')).toBe('https://maps.app.goo.gl/abc');
    expect(enlaceSeguro('  https://g.page/r/xyz/review  ')).toBe('https://g.page/r/xyz/review');
    for (const mal of ['http://maps.google.com', 'javascript:alert(1)', 'data:text/html,hola', '//evil.com', 'maps.google.com', '', null, undefined, 'https://a b', 'https://' + 'x'.repeat(500)]) expect(enlaceSeguro(mal as string)).toBeNull();
  });
  it('muestra solo lo cargado y válido; sin nada, nada', () => {
    expect(datosNegocio(null)).toBeNull();
    expect(datosNegocio({ direccion: '  ', maps_url: null, resena_url: 'http://no' })).toBeNull();
    expect(datosNegocio({ direccion: 'Belgrano 123', maps_url: 'javascript:x', resena_url: 'https://g.page/r/a/review' })).toEqual({ direccion: 'Belgrano 123', maps: null, resena: 'https://g.page/r/a/review' });
  });
  it.each([
    ['todo vacío (se puede)', { direccion: '', maps: '', resena: '' }, null],
    ['links válidos', { direccion: 'Belgrano 123', maps: 'https://maps.app.goo.gl/a', resena: 'https://g.page/r/a/review' }, null],
    ['maps sin https', { direccion: '', maps: 'maps.google.com/abc', resena: '' }, 'El link de Google Maps tiene que empezar con https:// (copialo desde Google y pegalo completo)'],
    ['reseña http', { direccion: '', maps: '', resena: 'http://g.page/x' }, 'El link de reseñas tiene que empezar con https:// (copialo desde Google y pegalo completo)'],
    ['dirección larga', { direccion: 'x'.repeat(201), maps: '', resena: '' }, 'La dirección es muy larga (máximo 200 letras)'],
  ])('validación: %s', (_n, x, e) => expect(validarNegocio(x)).toBe(e));
});
