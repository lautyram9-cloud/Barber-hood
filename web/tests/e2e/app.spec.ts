import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { buildAppData } from '@/domain/build';
import * as L from '@/domain/logic';
import { fixtures, soloBarbero } from '../fixtures';
import { mockSupabase, type MockUser } from './mock-supabase';
import { abrir } from './ui';

const NOW_ISO = '2026-11-12T15:37:00-03:00', NOW = Date.parse(NOW_ISO), HOY = '2026-11-12';
const DATA = fixtures(42, NOW_ISO);
const OWNER: MockUser = { id: 'usr-owner', email: 'duenio@prueba.test', rol: 'owner' };
const BARBER: MockUser = { id: 'usr-barber', email: 'barbero@prueba.test', rol: 'barber', barberoId: DATA.barberos![0].id };
const OWNER_ONLY = ['gastos', 'mov_stock', 'dueno_mov', 'cajas', 'caja_mov', 'proveedores'];

async function login(page: Page, user: MockUser, tables = DATA) {
  await page.clock.setFixedTime(NOW);
  const log = await mockSupabase(page, tables, user, NOW);
  await page.goto('');
  await page.getByLabel('Email').fill(user.email);
  await page.getByLabel('Clave').fill('clave-de-prueba');
  await page.getByRole('button', { name: 'Ingresar' }).click();
  return log;
}
const isDesktop = (page: Page) => (page.viewportSize()?.width ?? 0) >= 1024;

test('login: rechaza credenciales incorrectas', async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  await mockSupabase(page, DATA, OWNER, NOW);
  await page.goto('');
  await expect(page.getByRole('heading', { name: 'Barber Hood Manager' })).toBeVisible();
  await page.getByLabel('Email').fill(OWNER.email);
  await page.getByLabel('Clave').fill('incorrecta');
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page.getByRole('alert')).toHaveText('Email o clave incorrectos');
});

test('dueño: Inicio muestra los mismos números que calcula la lógica validada', async ({ page }) => {
  const log = await login(page, OWNER);
  await expect(page.getByRole('heading', { name: 'Inicio', level: 1 })).toBeVisible();
  const d = buildAppData(DATA), r = L.resultado(d, HOY, HOY), fmt = L.formatoPesos;
  const kpi = (label: string, en = page.locator('main')) => en.locator('div', { has: page.getByText(label, { exact: true }) }).last();
  // Lo importante a la vista: facturación (destacada), ganancia y caja.
  await expect(kpi('Facturación hoy')).toContainText(fmt(r.ingresos));
  await expect(kpi('Ganancia estimada')).toContainText(fmt(r.neto));
  await expect(kpi('En caja')).toContainText(d.cajaAbierta ? '$34.567' : 'Cerrada');
  const hoy = d.turnos.filter((t) => t.fecha == HOY);
  const turnos = page.locator('main section', { has: page.getByRole('heading', { name: 'Turnos de hoy' }) });
  await expect(turnos.getByRole('heading')).toHaveText('Turnos de hoy');
  if (hoy.length) await expect(turnos).toContainText(String(hoy.length));
  await expect(turnos.locator('button').filter({ hasNotText: 'Ver todos' })).toHaveCount(Math.min(hoy.length, 4));
  if (hoy.length > 4) {
    await turnos.getByRole('button', { name: /Ver todos/ }).click();
    const ultimo = [...hoy].sort((x, y) => x.hora.localeCompare(y.hora)).at(-1)!;
    await expect(page.getByRole('dialog', { name: 'Turnos de hoy' }).getByText(ultimo.cliente).last(), 'la lista completa incluye el último turno').toBeVisible();
    await page.keyboard.press('Escape');
  }
  // El resto, al tocar "Más números de hoy": todos los indicadores, con los mismos valores.
  const mas = await abrir(page, 'Más números de hoy');
  await expect(kpi('Cobrado hoy', mas)).toContainText(fmt(L.cobradoEnFecha(d, HOY)));
  await expect(kpi('Gastos hoy', mas)).toContainText(fmt(r.gastosFijos + r.gastosVariables));
  await expect(kpi('Comisiones pendientes', mas)).toContainText(fmt(L.comisionPendiente(d)));
  await expect(kpi('Facturación hoy', mas)).toContainText(fmt(r.ingresos));
  await page.keyboard.press('Escape');

  // Mismas secciones que la versión estable para el dueño, con Barberos + Comisiones unidas en Sueldos (10).
  if (isDesktop(page)) {
    await expect(page.locator('aside nav button')).toHaveCount(10);
  } else {
    const bar = page.locator('nav[aria-label="Secciones"]').last();
    await expect(bar.getByRole('button')).toHaveCount(5); // 4 + "Más"
    await bar.getByRole('button', { name: 'Más' }).click();
    await expect(page.getByRole('dialog', { name: 'Más secciones' }).locator('.grid button')).toHaveCount(6);
    await page.keyboard.press('Escape');
  }
  // La sesión se conserva al recargar (misma clave de sesión que la versión estable).
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Inicio', level: 1 })).toBeVisible();

  expect(log.tables).toEqual(expect.arrayContaining(OWNER_ONLY));
  expect(log.writes, 'la app no debe escribir nada al solo mirar').toEqual([]);
  expect(log.external, 'no debe haber pedidos a otros servidores').toEqual([]);
});

test('dueño: siempre tiene a mano la versión estable', async ({ page }) => {
  await login(page, OWNER);
  await page.locator('main h1').first().waitFor();
  if (isDesktop(page)) await expect(page.locator('aside').getByRole('link', { name: 'Abrir versión estable' })).toHaveAttribute('href', './legacy/');
  else { await page.locator('nav[aria-label="Secciones"]').last().getByRole('button', { name: 'Más' }).click(); await expect(page.getByRole('dialog').getByRole('link', { name: 'Abrir versión estable' })).toHaveAttribute('href', './legacy/'); }
});

test('barbero: ve solo sus secciones y NUNCA pide tablas del dueño', async ({ page }) => {
  const log = await login(page, BARBER, soloBarbero(DATA));
  await expect(page.getByRole('heading', { name: 'Turnos', level: 1 })).toBeVisible(); // primera sección del barbero
  await expect(page).toHaveURL(/#\/tur$/);
  const labels = isDesktop(page)
    ? await page.locator('aside nav button').allInnerTexts()
    : await page.locator('nav[aria-label="Secciones"]').last().getByRole('button').allInnerTexts();
  expect(labels.map((l) => l.replace(/\s*estable$/, '').trim())).toEqual(['Turnos', 'Clientes', 'Mi perfil', 'Ajustes']);
  const yo = DATA.barberos!.find((b) => b.id == BARBER.barberoId)!;
  await expect(page.getByText(`¡Bienvenido, ${yo.nombre}!`), 'saludo al entrar').toBeVisible();
  // Ajustes del barbero: solo su cuenta y sus avisos (nada del negocio)
  await page.goto('#/aj');
  await expect(page.getByRole('heading', { name: 'Ajustes', level: 1 })).toBeVisible();
  const main = page.locator('main');
  await expect(main.locator('section', { hasText: 'Cuenta' })).toContainText(yo.nombre);
  await expect(main.getByRole('button', { name: 'Cerrar sesión' })).toBeVisible();
  await expect(main.locator('section', { hasText: 'Avisos de reservas' })).toContainText('turno con vos');
  for (const t of ['Copias y control', 'Disponibilidad', 'Barberos y comisión', 'Servicios y comisión']) await expect(main.getByText(t, { exact: true }), `el barbero no ve ${t}`).toHaveCount(0);
  // Intentar entrar a una sección del dueño por URL no la muestra.
  await page.goto('#/due');
  await expect(page).toHaveURL(/#\/tur$/);
  await page.waitForTimeout(500);
  for (const t of OWNER_ONLY) expect(log.tables, `el barbero pidió ${t}`).not.toContain(t);
  expect(log.rpcs).not.toContain('caja_resumen');
  expect(log.writes).toEqual([]);
});

test('usuario sin barbero vinculado no entra', async ({ page }) => {
  await login(page, { id: 'usr-x', email: 'nuevo@prueba.test', rol: null, barberoId: null });
  await expect(page.getByRole('heading', { name: 'Usuario sin barbero' })).toBeVisible();
});

test('#reservar: el cliente reserva sin login (solo funciones públicas)', async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  const info = {
    barberos: DATA.barberos!.filter((b) => b.activo).map((b) => ({ id: b.id, nombre: b.nombre, slot_min: b.slot_min })),
    servicios: DATA.servicios!.filter((s) => s.activo).map((s) => ({ id: s.id, nombre: s.nombre, precio: s.precio, dur: s.duracion_min })),
    horarios: DATA.horarios!.map((h) => ({ dia: h.dia, desde: h.desde, hasta: h.hasta })), ocupados: [],
  };
  const log = await mockSupabase(page, DATA, OWNER, NOW, { 'rpc public_info': info, 'rpc reservar_publico': 'tur-nuevo' });
  await page.goto('#reservar');
  await expect(page.getByRole('heading', { name: 'Reservá tu turno' })).toBeVisible();
  await page.getByRole('button', { name: 'Solicitar turno' }).click();
  await expect(page.getByRole('alert')).toHaveText('Completá nombre, teléfono y horario');
  await page.getByLabel('Tu nombre').fill('Ana');
  await page.getByLabel('Tu teléfono').fill('3874123456');
  await page.getByRole('button', { name: new RegExp('^' + info.servicios[0].nombre + ' ·') }).click();
  await page.getByRole('button', { name: 'Solicitar turno' }).click();
  await expect(page.getByRole('alert'), 'sin elegir horario no se envía').toHaveText('Completá nombre, teléfono y horario');
  const primero = page.getByRole('group', { name: 'Horarios' }).getByRole('button').first();
  const hora = (await primero.textContent())!.trim();
  await primero.click();
  await expect(primero).toHaveAttribute('aria-pressed', 'true');
  const dia = await page.getByLabel('Elegir otra fecha').inputValue();
  await page.getByRole('button', { name: 'Solicitar turno' }).click();
  await expect(page.getByRole('heading', { name: '¡Solicitud enviada!' })).toBeVisible();
  expect(log.rpcs.filter((r) => r != 'public_info')).toEqual(['reservar_publico']);
  expect(log.bodies.at(-1)!.body).toMatchObject({ p_nombre: 'Ana', p_tel: '3874123456', p_inicio: `${dia}T${hora}:00`, p_servicios: [info.servicios[0].id], p_notas: null });
  expect(log.tables, 'la reserva pública no lee tablas').toEqual([]);
});

test('#reservar: cada barbero se ve con su foto (o sus iniciales) y se puede elegir', async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  const activos = DATA.barberos!.filter((b) => b.activo);
  const info = {
    barberos: activos.map((b, i) => ({ id: b.id, nombre: b.nombre, slot_min: b.slot_min, foto: i == 0 ? `${b.id}/123.jpg` : i == 1 ? `${b.id}/rota.jpg` : null })),
    servicios: DATA.servicios!.filter((s) => s.activo).map((s) => ({ id: s.id, nombre: s.nombre, precio: s.precio, dur: s.duracion_min })),
    horarios: DATA.horarios!.map((h) => ({ dia: h.dia, desde: h.desde, hasta: h.hasta })), ocupados: [],
  };
  const log = await mockSupabase(page, DATA, OWNER, NOW, { 'rpc public_info': info, 'rpc reservar_publico': 'tur-nuevo' });
  // La foto del primero existe (imagen real de 1x1); la del segundo no (404) → iniciales.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  await page.route(`**/storage/v1/object/public/barberos/${activos[0].id}/123.jpg`, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: png }));
  await page.goto('#reservar');
  const paso = page.getByRole('region', { name: 'Barbero' });
  const foto = paso.getByRole('img', { name: activos[0].nombre });
  await expect(foto).toHaveAttribute('src', new RegExp(`/storage/v1/object/public/barberos/${activos[0].id}/123\\.jpg$`));
  await expect.poll(() => foto.evaluate((i) => (i as HTMLImageElement).naturalWidth), 'la foto cargó').toBeGreaterThan(0);
  if (activos[1]) await expect(paso.getByRole('img', { name: activos[1].nombre }), 'foto rota: iniciales').toHaveText(/^[A-Z?]+$/);
  await expect(paso.getByRole('button', { name: 'Cualquiera' })).toHaveAttribute('aria-pressed', 'true');
  await paso.getByRole('button', { name: activos[0].nombre }).click();
  await expect(paso.getByRole('button', { name: activos[0].nombre })).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('Tu nombre').fill('Ana');
  await page.getByLabel('Tu teléfono').fill('3874123456');
  await page.getByRole('button', { name: new RegExp('^' + info.servicios[0].nombre + ' ·') }).click();
  await page.getByRole('group', { name: 'Horarios' }).getByRole('button').first().click();
  await page.getByRole('button', { name: 'Solicitar turno' }).click();
  await expect(page.getByRole('heading', { name: '¡Solicitud enviada!' })).toBeVisible();
  expect(log.bodies.at(-1)!.body).toMatchObject({ p_barbero: activos[0].id });
  // la confirmación muestra al barbero con su foto
  await expect(page.getByRole('img', { name: activos[0].nombre })).toBeVisible();
  expect(log.external, 'nada sale a otros servidores').toEqual([]);
});

test('la versión estable sigue publicada intacta en /legacy/', async ({ request }) => {
  const res = await request.get('legacy/');
  expect(res.status()).toBe(200);
  expect(await res.text()).toBe(readFileSync(new URL('../../../index.html', import.meta.url), 'utf8'));
});

test('ninguna sección se desborda hacia los costados', async ({ page }) => {
  await login(page, OWNER);
  await expect(page.getByRole('heading', { name: 'Inicio', level: 1 })).toBeVisible();
  for (const r of ['ini', 'tur', 'cli', 'cj', 'caja', 'stk', 'est', 'sue', 'due', 'aj']) {
    await page.goto('#/' + r);
    await page.locator('main h1').first().waitFor();
    const [sw, w] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    expect(sw, `la sección ${r} es más ancha que la pantalla`).toBeLessThanOrEqual(w);
  }
});

test.describe('PWA (service worker)', () => {
  test.use({ serviceWorkers: 'allow' });
  test('registra el worker nuevo (bhm-v2), no guarda datos de Supabase y la estable sigue en /legacy/', async ({ page, context }) => {
    await login(page, OWNER);
    await page.locator('main h1').first().waitFor();
    await page.evaluate(() => navigator.serviceWorker.ready);
    const info = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      const names = await caches.keys();
      const urls: string[] = [];
      for (const n of names) for (const r of await (await caches.open(n)).keys()) urls.push(r.url);
      return { scope: reg?.scope, script: reg?.active?.scriptURL, names, urls };
    });
    expect(info.scope).toBe(new URL('./', page.url()).href.split('#')[0]);
    expect(info.script).toMatch(/\/Barber-hood\/sw\.js$/);
    expect(info.names).toContain('bhm-v2');
    expect(info.urls.filter((u) => u.includes('supabase.co')), 'los datos nunca se cachean').toEqual([]);
    expect(await (await context.request.get('manifest.json')).json()).toMatchObject({ start_url: './', scope: './', display: 'standalone' });
  });

  test('con el worker activo, Ajustes ofrece activar los avisos de reservas', async ({ page }, info) => {
    test.skip(info.project.name !== 'escritorio', 'en iPhone/iPad emulado la app no figura instalada');
    await login(page, OWNER);
    await page.locator('main h1').first().waitFor();
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.goto('#/aj');
    const card = page.locator('main section', { hasText: 'Avisos de reservas' });
    await expect(card.getByRole('button', { name: 'Activar avisos en este dispositivo' })).toBeVisible();
  });
});

test.describe('costos solo para el dueño (etapa 11)', () => {
  test('el dueño no pide las columnas de costo a las tablas; las recibe por costos_dueno', async ({ page }) => {
    const log = await login(page, OWNER);
    await page.locator('main h1').first().waitFor();
    expect(log.selects.productos).not.toMatch(/(^|,)(\*|costo)(,|$)/);
    expect(log.selects.ingresos).not.toMatch(/(^|,)(\*|costo_unit)(,|$)/);
    expect(log.rpcs).toContain('costos_dueno');
  });

  test('la copia de seguridad del dueño conserva los costos', async ({ page }, info) => {
    test.skip(info.project.name !== 'escritorio', 'descarga en escritorio');
    await login(page, OWNER);
    await page.locator('main h1').first().waitFor();
    await page.goto('#/aj');
    await page.locator('main h1').first().waitFor();
    await abrir(page, 'Copias y control');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Descargar copia de seguridad' }).click()]);
    const j = JSON.parse(await (await import('node:fs/promises')).readFile(await dl.path(), 'utf8'));
    const real = DATA.productos!.find((p) => p.id == j.productos[0].id)!;
    expect(+j.productos[0].costo, 'la copia conserva el costo del producto').toBe(+(real.costo as number));
    const conCosto = DATA.ingresos!.find((i) => +(i.costo_unit as number) > 0)!;
    expect(+j.ingresos.find((i: { id: string }) => i.id == conCosto.id).costo_unit, 'y el costo de lo vendido').toBe(+(conCosto.costo_unit as number));
  });

  test('un barbero nunca pide ni recibe costos', async ({ page }) => {
    const log = await login(page, BARBER);
    await page.locator('main h1').first().waitFor();
    expect(log.rpcs).not.toContain('costos_dueno');
    expect(log.selects.productos).not.toMatch(/(^|,)(\*|costo)(,|$)/);
    expect(log.selects.ingresos).not.toMatch(/(^|,)(\*|costo_unit)(,|$)/);
  });
});

test('#reservar: la dirección limpia /reservar/ lleva a la reserva, y la vieja #reservar sigue andando', async ({ page, request }) => {
  await page.clock.setFixedTime(NOW);
  const info = {
    barberos: DATA.barberos!.filter((b) => b.activo).map((b) => ({ id: b.id, nombre: b.nombre, slot_min: b.slot_min })),
    servicios: DATA.servicios!.filter((s) => s.activo).map((s) => ({ id: s.id, nombre: s.nombre, precio: s.precio, dur: s.duracion_min })),
    horarios: DATA.horarios!.map((h) => ({ dia: h.dia, desde: h.desde, hasta: h.hasta })), ocupados: [],
  };
  await mockSupabase(page, DATA, OWNER, NOW, { 'rpc public_info': info });
  await page.goto('reservar/');
  await expect(page.getByRole('heading', { name: 'Reservá tu turno' })).toBeVisible();
  await expect(page).toHaveURL(/\/Barber-hood\/#reservar$/);
  // La vista previa al compartir sale de las etiquetas de la página corta (el programa de WhatsApp no ejecuta JavaScript).
  const html = await (await request.get('reservar/')).text();
  expect(html).toContain('property="og:title" content="Reservá tu turno · Barber Hood"');
  expect(html).toMatch(/property="og:image" content="https:\/\/[^"]+\/icon-512\.png"/);
  await page.goto('#reservar'); // la dirección vieja
  await expect(page.getByRole('heading', { name: 'Reservá tu turno' })).toBeVisible();
});

test.describe('#reservar: pantalla final y datos del negocio', () => {
  const infoBase = () => ({
    barberos: DATA.barberos!.filter((b) => b.activo).map((b) => ({ id: b.id, nombre: b.nombre, slot_min: b.slot_min })),
    servicios: DATA.servicios!.filter((s) => s.activo).map((s) => ({ id: s.id, nombre: s.nombre, precio: s.precio, dur: s.duracion_min })),
    horarios: DATA.horarios!.map((h) => ({ dia: h.dia, desde: h.desde, hasta: h.hasta })), ocupados: [] as unknown[],
  });
  async function reservar(page: Page, info: object) {
    await page.clock.setFixedTime(NOW);
    await mockSupabase(page, DATA, OWNER, NOW, { 'rpc public_info': info, 'rpc reservar_publico': 'tur-nuevo' });
    await page.goto('#reservar');
    await page.getByLabel('Tu nombre').fill('Ana');
    await page.getByLabel('Tu teléfono').fill('3874123456');
    await page.getByRole('button', { name: new RegExp('^' + DATA.servicios!.filter((s) => s.activo)[0].nombre + ' ·') }).click();
    await page.getByRole('group', { name: 'Horarios' }).getByRole('button').first().click();
    await page.getByRole('button', { name: 'Solicitar turno' }).click();
    await expect(page.getByRole('heading', { name: '¡Solicitud enviada!' })).toBeVisible();
  }

  test('al terminar avisa que se puede pedir turno para otra persona y deja empezar de cero', async ({ page }) => {
    await reservar(page, infoBase());
    await expect(page.getByText('¿Querés un turno para otra persona?')).toBeVisible();
    await page.getByRole('button', { name: 'Pedir un turno para otra persona' }).click();
    await expect(page.getByRole('heading', { name: 'Reservá tu turno' })).toBeVisible();
    await expect(page.getByLabel('Tu nombre'), 'el formulario arranca limpio').toHaveValue('');
    await expect(page.getByLabel('Tu teléfono')).toHaveValue('');
    await expect(page.getByText('¿Es para otra persona? Poné su nombre y su teléfono.')).toBeVisible();
  });

  test('ubicación y reseñas: solo lo cargado, con links https que abren en otra pestaña', async ({ page }) => {
    await reservar(page, { ...infoBase(), negocio: { direccion: 'Av. Belgrano 123, Salta', maps_url: 'https://maps.app.goo.gl/abc', resena_url: 'javascript:alert(1)' } });
    const bloque = page.getByRole('region', { name: 'Ubicación y reseñas' });
    await expect(bloque).toContainText('Av. Belgrano 123, Salta');
    const mapa = bloque.getByRole('link', { name: 'Cómo llegar' });
    await expect(mapa).toHaveAttribute('href', 'https://maps.app.goo.gl/abc');
    await expect(mapa).toHaveAttribute('target', '_blank');
    await expect(mapa).toHaveAttribute('rel', /noopener/);
    await expect(bloque.getByRole('link', { name: 'Dejanos tu reseña' }), 'un link que no es https no se muestra').toHaveCount(0);
  });

  test('sin datos del negocio no aparece el bloque (ni en el formulario ni al terminar)', async ({ page }) => {
    await reservar(page, infoBase());
    await expect(page.getByRole('region', { name: 'Ubicación y reseñas' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Pedir un turno para otra persona' }).click();
    await expect(page.getByRole('heading', { name: 'Reservá tu turno' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Ubicación y reseñas' })).toHaveCount(0);
  });

  test('con solo la reseña cargada aparece únicamente ese botón', async ({ page }) => {
    await reservar(page, { ...infoBase(), negocio: { direccion: null, maps_url: null, resena_url: 'https://g.page/r/abc/review' } });
    await expect(page.getByRole('region', { name: 'Ubicación y reseñas' }).getByRole('link', { name: 'Dejanos tu reseña' })).toHaveAttribute('href', 'https://g.page/r/abc/review');
    await expect(page.getByRole('link', { name: 'Cómo llegar' })).toHaveCount(0);
  });
});

test('#reservar: con horario propio, el cliente ve solo los horarios del barbero elegido', async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  const activos = DATA.barberos!.filter((b) => b.activo);
  const ana = activos[0];
  const info = {
    barberos: activos.map((b) => ({ id: b.id, nombre: b.nombre, slot_min: 60, propio: b.id == ana.id })),
    servicios: DATA.servicios!.filter((s) => s.activo).map((s) => ({ id: s.id, nombre: s.nombre, precio: s.precio, dur: 60 })),
    horarios: [1, 2, 3, 4, 5, 6, 0].map((dia) => ({ dia, desde: '10:00', hasta: '12:00' })),
    horarios_barbero: [1, 2, 3, 4, 5, 6, 0].map((dia) => ({ b: ana.id, dia, desde: '18:00', hasta: '20:00' })), ocupados: [],
  };
  await mockSupabase(page, DATA, OWNER, NOW, { 'rpc public_info': info });
  await page.goto('#reservar');
  await page.getByRole('button', { name: new RegExp('^' + info.servicios[0].nombre + ' ·') }).click();
  await page.locator('button[aria-pressed]', { hasText: ana.nombre }).click();
  await page.getByLabel('Elegir otra fecha').fill('2026-11-16');
  const horas = page.getByRole('group', { name: 'Horarios' }).getByRole('button');
  await expect(horas.first()).toBeVisible();
  const propias = (await horas.allTextContents()).map((t) => t.trim());
  expect(propias.every((h) => h >= '18:00' && h < '20:00'), propias.join()).toBe(true);
  await page.locator('button[aria-pressed]', { hasText: activos[1].nombre }).click();
  await expect(horas.first()).toHaveText(/^\s*10:00/);
  const generales = (await horas.allTextContents()).map((t) => t.trim());
  expect(generales.length).toBeGreaterThan(0);
  expect(generales.every((h) => h >= '10:00' && h < '12:00'), generales.join()).toBe(true);
});
