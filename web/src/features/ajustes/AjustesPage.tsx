import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, BellOff, CalendarClock, MapPin, Camera, Download, History, LogOut, Pencil, Scissors, Send, ShieldCheck, Trash2, Upload, Users } from 'lucide-react';
import type { AppData, Barbero, Servicio } from '@/domain/model';
import * as L from '@/domain/logic';
import * as A from '@/domain/ajustes';
import { fetchAll, rpc, sb } from '@/lib/supabase';
import { guardarArchivo } from '@/lib/files';
import { quitarFoto, subirFoto } from '@/lib/fotos';
import { Avatar } from '@/components/ui/Avatar';
import { Plegable } from '@/components/ui/simple';
import { activarAvisos, desactivarAvisos, estadoAvisos, probarAvisos, type EstadoAvisos } from '@/lib/push';
import { useAccion, useFeedback } from '@/state/feedback';
import { tableKey } from '@/state/data';
import { PageHeader } from '@/components/PageHeader';
import { Button, Card, Empty, Row } from '@/components/ui';
import { Field, Input, Select, Sheet } from '@/components/ui/form';
import type { CostosDueno, Negocio, TableName } from '@/lib/database.types';

const fmt = L.formatoPesos;
const instalada = () => (navigator as Navigator & { standalone?: boolean }).standalone || matchMedia?.('(display-mode: standalone)').matches;

/** Ajustes (V.aj): cuenta, copias, disponibilidad, barberos/comisiones y servicios. */
export function AjustesPage({ d, email, owner, me = null, onSignOut }: { d: AppData; email: string; owner: boolean; me?: string | null; onSignOut(): void }) {
  const yo = me ? d.barberosTodos.find((b) => b.id == me) : undefined;
  const [aud, setAud] = useState(false);
  const { toast, confirmar } = useFeedback();
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [restaurando, setRestaurando] = useState(false);
  // Restaurar = recuperar lo que falta: primero se simula, se muestra qué se agregaría y recién ahí se aplica.
  const restaurar = async (file: File) => {
    setRestaurando(true);
    try {
      const l = A.leerRespaldo(await file.text());
      if ('error' in l) return toast(l.error);
      const f = A.faltantes(await A.restaurarRespaldo(sb, l.respaldo, false));
      if (!f.total) return toast('No falta nada: todo lo de la copia ya está');
      const ok = await confirmar({ titulo: '¿Recuperar lo que falta?', texto: `Se van a agregar: ${f.texto}. No se modifica ni se borra nada de lo que ya existe.`, accion: 'Recuperar' });
      if (!ok) return;
      const r = A.faltantes(await A.restaurarRespaldo(sb, l.respaldo, true));
      toast(`Copia restaurada: ${r.total} registros recuperados`);
      qc.invalidateQueries({ queryKey: ['tabla'] });
      A.TABLAS_RESPALDO.forEach((t) => qc.invalidateQueries({ queryKey: tableKey(t) }));
    } catch (e) {
      const m = (e as { code?: string; message?: string }) ?? {};
      toast(m.code == 'P0001' ? String(m.message) : m.code == '23503' ? 'La copia depende de datos que no están: no se restauró nada' : 'No se pudo restaurar: no se cambió nada');
    } finally { setRestaurando(false); if (fileRef.current) fileRef.current.value = ''; }
  };
  const backup = async () => {
    try { const r = await A.generarRespaldo((t, o) => fetchAll(t as TableName, o), await rpc<CostosDueno>('costos_dueno')); await guardarArchivo(r.nombre, 'application/json', r.texto, false); toast('Copia lista'); }
    catch { toast('No se pudo generar la copia'); }
  };
  return (
    <div className="space-y-4 lg:space-y-6">
      <PageHeader title="Ajustes" />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:gap-6">
        <Card title="Cuenta">
          <div className="mb-3 flex items-center gap-3">
            {yo && <Avatar nombre={yo.nombre} foto={yo.foto} size={48} />}
            <div className="min-w-0">
              {yo && <p className="truncate text-sm font-medium">{yo.nombre}</p>}
              <p className="truncate text-sm">{email}</p><p className="text-xs text-muted">{owner ? 'Dueño' : 'Barbero'}</p>
            </div>
          </div>
          {!instalada() && <p className="mb-3 text-xs text-subtle">Para instalarla: Compartir → Agregar a pantalla de inicio.</p>}
          <Button variant="outline" onClick={onSignOut}><LogOut size={16} /> Cerrar sesión</Button>
        </Card>
        {owner && (
          <Plegable title="Copias y control" resumen="Copia de seguridad, restaurar e historial de cambios" icono={<ShieldCheck size={18} />}>
            <div className="grid gap-2">
              <Button variant="outline" onClick={backup}><Download size={16} /> Descargar copia de seguridad</Button>
              <input ref={fileRef} type="file" accept=".json,application/json" className="sr-only" aria-label="Archivo de copia de seguridad" tabIndex={-1} onChange={(e) => { const f = e.target.files?.[0]; if (f) restaurar(f); }} />
              <Button variant="outline" disabled={restaurando} onClick={() => fileRef.current?.click()}><Upload size={16} /> Restaurar copia de seguridad</Button>
              <Button variant="outline" onClick={() => setAud(true)}><History size={16} /> Historial de cambios</Button>
            </div>
            <p className="mt-3 text-xs text-subtle">La copia incluye todos los datos en un archivo. Guardala en un lugar seguro. Al restaurar, solo se recupera lo que falta: no se pisa ni se borra nada de lo que ya existe.</p>
          </Plegable>
        )}
      </div>
      {(owner || me) && <Avisos barbero={!owner} />}
      {owner && (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          <Plegable title="Ubicación y reseñas" resumen="Dirección, Google Maps y link para reseñar" icono={<MapPin size={18} />}><NegocioForm /></Plegable>
          <Plegable title="Disponibilidad" resumen="Días y horarios de atención" icono={<CalendarClock size={18} />}><Disponibilidad d={d} /></Plegable>
          <Plegable title="Barberos y comisión" resumen={`${d.barberos.length} ${d.barberos.length == 1 ? 'barbero' : 'barberos'} · fotos y comisiones`} icono={<Users size={18} />}><Barberos d={d} /></Plegable>
          <Plegable title="Servicios y comisión" resumen={`${d.servicios.length} ${d.servicios.length == 1 ? 'servicio' : 'servicios'} con precio y comisión`} icono={<Scissors size={18} />}><Servicios d={d} /></Plegable>
        </div>
      )}
      {aud && <Auditoria d={d} onClose={() => setAud(false)} />}
    </div>
  );
}

/**
 * Dirección y links que se muestran en la página de reservas ("Dónde estamos" y "Dejanos tu reseña").
 * Se leen y guardan aparte del resto de los datos: si la base todavía no tiene la tabla (etapa 16), solo avisa acá.
 */
function NegocioForm() {
  const q = useQuery({
    queryKey: ['negocio'],
    queryFn: async () => { const r = await sb.from('negocio').select('direccion,maps_url,resena_url').eq('id', 1).maybeSingle(); if (r.error) throw r.error; return (r.data ?? { direccion: null, maps_url: null, resena_url: null }) as Negocio; },
    retry: false,
  });
  if (q.error) return <p className="text-sm text-warn">Esta función todavía no está activada en la base. Falta ejecutar <b>supabase/etapa16-negocio.sql</b> en Supabase.</p>;
  if (!q.data) return <p className="text-sm text-muted">Cargando…</p>;
  return <NegocioCampos inicial={q.data} />;
}
function NegocioCampos({ inicial }: { inicial: Negocio }) {
  const [x, setX] = useState<A.FormNegocio>({ direccion: inicial.direccion ?? '', maps: inicial.maps_url ?? '', resena: inicial.resena_url ?? '' });
  const { run, ocupado } = useAccion(), { toast } = useFeedback();
  const qc = useQueryClient();
  const guardar = () => { const e = A.validarNegocio(x); if (e) return toast(e); run(async () => { await A.guardarNegocio(sb, x); qc.invalidateQueries({ queryKey: ['negocio'] }); return 'Datos guardados'; }, []); };
  const abrir = (u: string) => /^https:\/\/\S+$/i.test(u.trim()) && <a href={u.trim()} target="_blank" rel="noopener noreferrer" className="text-xs text-accent underline-offset-2 hover:underline">Probar el link</a>;
  return (
    <div>
      <p className="mb-3 text-xs text-muted">Se muestran en la página de reservas. Lo que dejes vacío no aparece.</p>
      <Field label="Dirección (como la quieras mostrar)">{(id) => <Input id={id} placeholder="Ej. Av. Belgrano 123, Salta" value={x.direccion} onChange={(e) => setX({ ...x, direccion: e.target.value })} />}</Field>
      <Field label="Link de Google Maps" hint={<>En Google Maps buscá tu barbería → Compartir → Copiar link. {abrir(x.maps)}</>}>
        {(id) => <Input id={id} type="url" inputMode="url" placeholder="https://maps.app.goo.gl/…" value={x.maps} onChange={(e) => setX({ ...x, maps: e.target.value })} />}
      </Field>
      <Field label="Link para dejar reseñas" hint={<>En tu perfil de Google Business → "Pedir reseñas" → copiar el link. {abrir(x.resena)}</>}>
        {(id) => <Input id={id} type="url" inputMode="url" placeholder="https://g.page/r/…/review" value={x.resena} onChange={(e) => setX({ ...x, resena: e.target.value })} />}
      </Field>
      <Button className="w-full" disabled={ocupado} onClick={guardar}>Guardar</Button>
    </div>
  );
}

/** Avisos push en este dispositivo cuando un cliente reserva desde el link (etapa 12). */
function Avisos({ barbero = false }: { barbero?: boolean }) {
  const [e, setE] = useState<EstadoAvisos | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const { toast } = useFeedback();
  const leer = () => estadoAvisos().then(setE).catch(() => setE({ tipo: 'no-disponible', motivo: 'No se pudo revisar el estado de los avisos.' }));
  useEffect(() => { leer(); }, []);
  const hacer = async (fn: () => Promise<string>) => {
    setOcupado(true);
    try { toast(await fn()); } catch (x) { toast((x as Error).message || 'No se pudo completar'); } finally { setOcupado(false); leer(); }
  };
  return (
    <Card title="Avisos de reservas">
      <p className="mb-3 text-xs text-muted">{barbero
        ? 'Te avisa en este teléfono, aunque la app esté cerrada, cuando un cliente pide un turno con vos desde el link de reserva.'
        : 'Te avisa en este dispositivo, aunque la app esté cerrada, cuando un cliente pide un turno desde el link de reserva. Activalo en cada teléfono o computadora donde quieras recibirlos.'}</p>
      {!e ? <p className="text-sm text-muted">Revisando…</p>
        : e.tipo == 'no-disponible' ? <p className="text-sm text-warn">{e.motivo}</p>
        : e.tipo == 'bloqueado' ? <p className="text-sm text-warn">Los avisos están bloqueados para esta app. Habilitalos en los ajustes del teléfono (Notificaciones → Barber Hood) o del navegador, y volvé a entrar.</p>
        : e.tipo == 'apagado' ? <Button className="w-full" disabled={ocupado} onClick={() => hacer(async () => { await activarAvisos(); return 'Avisos activados en este dispositivo'; })}><Bell size={16} /> Activar avisos en este dispositivo</Button>
        : (
          <div className="grid gap-2">
            <p className="flex items-center gap-2 text-sm text-ok"><Bell size={16} /> Activos en este dispositivo</p>
            <Button variant="outline" disabled={ocupado} onClick={() => hacer(async () => { const n = await probarAvisos(); return n ? 'Aviso de prueba enviado' : 'No se encontró este dispositivo: desactivá y activá de nuevo'; })}><Send size={16} /> Enviar aviso de prueba</Button>
            <Button variant="outline" disabled={ocupado} onClick={() => hacer(async () => { await desactivarAvisos(); return 'Avisos desactivados en este dispositivo'; })}><BellOff size={16} /> Desactivar</Button>
          </div>
        )}
    </Card>
  );
}

function Disponibilidad({ d }: { d: AppData }) {
  const [f, setF] = useState(() => A.formHorario(d.horario));
  const { run, ocupado } = useAccion(), { toast } = useFeedback();
  const guardar = () => { const r = A.filasHorario(f); if ('error' in r) return toast(r.error); run(async () => { await A.guardarHorarios(sb, r.filas); return 'Horarios guardados'; }, ['horarios']); };
  return (
    <div>
      <p className="mb-3 text-xs text-muted">Podés poner varios tramos por día separados por coma (ej. 10:00-13:00, 15:00-20:00). Los minutos de cada turno se definen por barbero, abajo.</p>
      {A.ORDEN_DIAS.map((x) => (
        <div key={x} className="flex items-center gap-3 border-t border-line py-2 first:border-t-0">
          <label className="flex w-20 shrink-0 items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5 accent-[var(--color-accent)]" checked={f[x].abierto} onChange={(e) => setF({ ...f, [x]: { ...f[x], abierto: e.target.checked } })} /> {A.DIAS[x]}</label>
          <Input aria-label={`Horario del ${A.DIAS[x]}`} placeholder="10:00-13:00, 15:00-20:00" className="h-10" value={f[x].tramos} onChange={(e) => setF({ ...f, [x]: { ...f[x], tramos: e.target.value } })} />
        </div>
      ))}
      <Button className="mt-3 w-full" disabled={ocupado} onClick={guardar}>Guardar horarios</Button>
    </div>
  );
}

function Barberos({ d }: { d: AppData }) {
  const [n, setN] = useState(''), [m, setM] = useState(''), [e, setE] = useState('');
  const { run, ocupado } = useAccion();
  const agregar = () => { if (!n.trim()) return; run(async () => { await A.agregarBarbero(sb, n, m, e); setN(''); setM(''); setE(''); return 'Barbero agregado'; }, ['barberos']); };
  return (
    <div>
      <p className="mb-3 text-xs text-muted">Prioridad: excepción del barbero &gt; % general del barbero &gt; % del servicio o producto.</p>
      {d.barberos.map((b) => <FichaBarbero key={b.id} d={d} b={b} />)}
      <div className="mt-4 grid gap-x-3 sm:grid-cols-3">
        <Field label="Nombre del barbero">{(id) => <Input id={id} value={n} onChange={(x) => setN(x.target.value)} />}</Field>
        <Field label="Minutos por turno">{(id) => <Input id={id} type="number" placeholder="30" value={m} onChange={(x) => setM(x.target.value)} />}</Field>
        <Field label="Email de su usuario (opcional)">{(id) => <Input id={id} type="email" value={e} onChange={(x) => setE(x.target.value)} />}</Field>
      </div>
      <Button className="w-full" disabled={ocupado} onClick={agregar}>Agregar barbero</Button>
    </div>
  );
}

function FichaBarbero({ d, b }: { d: AppData; b: Barbero }) {
  const [pct, setPct] = useState(b.comisionPct == null ? '' : String(b.comisionPct));
  const [item, setItem] = useState(d.servicios[0] ? 's:' + d.servicios[0].id : d.productos[0] ? 'p:' + d.productos[0].id : ''), [xp, setXp] = useState('');
  const { run, ocupado } = useAccion(), { toast, confirmar } = useFeedback();
  const qc = useQueryClient();
  const fotoRef = useRef<HTMLInputElement>(null);
  const [subiendo, setSubiendo] = useState(false);
  const foto = async (fn: () => Promise<void>, ok: string) => {
    setSubiendo(true);
    try { await fn(); toast(ok); qc.invalidateQueries({ queryKey: tableKey('barberos') }); }
    catch (e) { toast((e as Error).message || 'No se pudo cambiar la foto'); }
    finally { setSubiendo(false); if (fotoRef.current) fotoRef.current.value = ''; }
  };
  return (
    <div className="border-t border-line py-4 first:border-t-0">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button type="button" aria-label={`Cambiar foto de ${b.nombre}`} disabled={subiendo} onClick={() => fotoRef.current?.click()} className="relative shrink-0 rounded-full disabled:opacity-60">
            <Avatar nombre={b.nombre} foto={b.foto} size={52} />
            <span className="absolute -bottom-0.5 -right-0.5 rounded-full border-2 border-surface bg-accent p-1 text-white"><Camera size={11} /></span>
          </button>
          <input ref={fotoRef} type="file" accept="image/*" className="sr-only" tabIndex={-1} aria-label={`Archivo de foto de ${b.nombre}`}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) foto(() => subirFoto(b.id, f, b.foto), 'Foto actualizada'); }} />
          <div>
            <p className="text-sm font-medium">{b.nombre}</p>
            <p className="text-xs text-muted">{b.slotMin || 30} min · {b.userId ? 'usuario vinculado' : 'sin usuario'}</p>
            {b.foto && <button type="button" disabled={subiendo} className="text-xs text-subtle underline-offset-2 hover:text-ko hover:underline" onClick={() => foto(() => quitarFoto(b.id, b.foto!), 'Foto quitada')}>Quitar foto</button>}
          </div>
        </div>
        <button aria-label={`Quitar a ${b.nombre}`} className="rounded-lg p-2 text-subtle hover:text-ko" onClick={async () => {
          if (await confirmar({ titulo: `¿Quitar a ${b.nombre}?`, texto: 'Deja de aparecer en turnos y ranking. Su historial se conserva.', accion: 'Quitar', peligro: true })) run(async () => { await A.quitarBarbero(sb, b.id); }, ['barberos']);
        }}><Trash2 size={16} /></button>
      </div>
      <DatosBarbero b={b} />
      <HorarioPropio d={d} b={b} />
      <div className="flex gap-2">
        <Input aria-label={`% general de ${b.nombre}`} type="number" placeholder="% general (vacío = el del servicio)" className="h-10" value={pct} onChange={(e) => setPct(e.target.value)} />
        <Button variant="outline" className="min-h-10 shrink-0" disabled={ocupado} onClick={() => run(async () => { await A.guardarPctGeneral(sb, b.id, pct); return 'Comisión general guardada'; }, ['barberos'])}>Guardar %</Button>
      </div>
      {d.comisionesBarbero.filter((x) => x.barberoId == b.id).map((x) => (
        <Row key={x.id} left={<span className="text-xs">{A.nombreItem(d, x)}: {x.pct}%</span>} right={<button aria-label="Quitar excepción" className="p-1 text-subtle hover:text-ko" onClick={() => run(async () => { await A.quitarExcepcion(sb, x.id); }, ['comisiones_barbero'])}><Trash2 size={14} /></button>} />
      ))}
      <div className="mt-2 grid grid-cols-[1fr_5rem_auto] gap-2">
        <Select aria-label={`Excepción de ${b.nombre}`} className="h-10" value={item} onChange={(e) => setItem(e.target.value)}>
          <optgroup label="Servicios">{d.servicios.map((s) => <option key={s.id} value={'s:' + s.id}>{s.nombre}</option>)}</optgroup>
          <optgroup label="Productos">{d.productos.map((p) => <option key={p.id} value={'p:' + p.id}>{p.nombre}</option>)}</optgroup>
        </Select>
        <Input aria-label="% de la excepción" type="number" placeholder="%" className="h-10" value={xp} onChange={(e) => setXp(e.target.value)} />
        <Button variant="outline" className="min-h-10" disabled={ocupado} onClick={() => { const er = A.validarExcepcion(xp); if (er) return toast(er); run(async () => { await A.agregarExcepcion(sb, b.id, item, xp); setXp(''); return 'Excepción agregada'; }, ['comisiones_barbero']); }}>+ Excepción</Button>
      </div>
    </div>
  );
}

/**
 * Horario y días de trabajo de UN barbero. Apagado: atiende en el horario general. Encendido: solo en los días y tramos
 * que se carguen acá (un día sin tramos = ese día no trabaja). La reserva y la agenda lo respetan.
 */
function HorarioPropio({ d, b }: { d: AppData; b: Barbero }) {
  const propio = !!d.horariosBarbero[b.id];
  const [on, setOn] = useState(propio);
  const [f, setF] = useState(() => (propio ? A.formHorario(d.horariosBarbero[b.id], true) : A.formHorario(d.horario)));
  const { run, ocupado } = useAccion(), { toast } = useFeedback();
  const guardar = () => {
    const r = A.filasHorario(f); if ('error' in r) return toast(r.error);
    run(async () => { await A.guardarHorariosBarbero(sb, b.id, on, r.filas); return on ? 'Horario de ' + b.nombre + ' guardado' : b.nombre + ' vuelve al horario general'; }, ['horarios_barbero', 'barberos']);
  };
  return (
    <div className="mb-3 rounded-xl border border-line bg-bg/40 p-3">
      <label className="flex items-center justify-between gap-3 text-sm font-medium">
        <span>Horario propio<span className="block text-xs font-normal text-muted">{propio ? A.resumenDias(d.horariosBarbero[b.id]) : 'Usa el horario general de la barbería'}</span></span>
        <input type="checkbox" role="switch" aria-label={`Horario propio de ${b.nombre}`} className="h-6 w-6 accent-[var(--color-accent)]" checked={on} onChange={(e) => setOn(e.target.checked)} />
      </label>
      {on && (
        <div className="mt-3">
          <p className="mb-2 text-xs text-muted">Marcá los días que trabaja y escribí sus horarios (ej. 10:00-13:00, 15:00-20:00). Los días sin marcar no atiende.</p>
          {A.ORDEN_DIAS.map((x) => (
            <div key={x} className="flex items-center gap-3 border-t border-line py-2 first:border-t-0">
              <label className="flex w-20 shrink-0 items-center gap-2 text-sm"><input type="checkbox" aria-label={`${b.nombre} trabaja el ${A.DIAS[x]}`} className="h-5 w-5 accent-[var(--color-accent)]" checked={f[x].abierto} onChange={(e) => setF({ ...f, [x]: { ...f[x], abierto: e.target.checked } })} /> {A.DIAS[x]}</label>
              <Input aria-label={`Horario de ${b.nombre} el ${A.DIAS[x]}`} placeholder="10:00-13:00, 15:00-20:00" className="h-10" value={f[x].tramos} onChange={(e) => setF({ ...f, [x]: { ...f[x], tramos: e.target.value } })} />
            </div>
          ))}
        </div>
      )}
      <Button variant="outline" className="mt-3 min-h-10 w-full" disabled={ocupado} onClick={guardar}>{on ? 'Guardar horario de ' + b.nombre : 'Usar el horario general'}</Button>
    </div>
  );
}

/** Editar nombre, minutos por turno y usuario vinculado de un barbero. */
function DatosBarbero({ b }: { b: Barbero }) {
  const [n, setN] = useState(b.nombre), [m, setM] = useState(String(b.slotMin || 30)), [e, setE] = useState('');
  const { run, ocupado } = useAccion(), { toast } = useFeedback();
  const cambio = n.trim() != b.nombre || +m != (b.slotMin || 30);
  const guardar = () => { const er = A.validarBarbero(n, m); if (er) return toast(er); run(async () => { await A.editarBarbero(sb, b.id, n, m); return 'Datos guardados'; }, ['barberos']); };
  const vincular = () => { if (!/^\S+@\S+\.\S+$/.test(e.trim())) return toast('Poné un email válido'); run(async () => { await A.vincularUsuario(sb, b.id, e); setE(''); return 'Usuario vinculado'; }, ['barberos']); };
  return (
    <div className="mb-3 rounded-xl border border-line bg-bg/40 p-3">
      <div className="grid grid-cols-[1fr_7rem] gap-x-2">
        <Field label="Nombre">{(id) => <Input id={id} aria-label={`Nombre de ${b.nombre}`} className="h-10" value={n} onChange={(x) => setN(x.target.value)} />}</Field>
        <Field label="Min. por turno">{(id) => <Input id={id} aria-label={`Minutos por turno de ${b.nombre}`} className="h-10" type="number" inputMode="numeric" value={m} onChange={(x) => setM(x.target.value)} />}</Field>
      </div>
      <Button variant="outline" className="min-h-10 w-full" disabled={ocupado || !cambio} onClick={guardar}>Guardar datos</Button>
      {!b.userId && (
        <div className="mt-3 flex gap-2">
          <Input aria-label={`Email del usuario de ${b.nombre}`} placeholder="Email de su usuario para vincularlo" type="email" className="h-10" value={e} onChange={(x) => setE(x.target.value)} />
          <Button variant="outline" className="min-h-10 shrink-0" disabled={ocupado} onClick={vincular}>Vincular</Button>
        </div>
      )}
    </div>
  );
}

/** Fila de servicio con edición en el lugar (nombre, precio, comisión y duración). */
function FilaServicio({ s }: { s: Servicio }) {
  const [ed, setEd] = useState(false);
  const [x, setX] = useState({ n: s.nombre, p: String(s.precio), c: String(s.comisionPct), du: s.duracionMin ? String(s.duracionMin) : '' });
  const { run, ocupado } = useAccion(), { toast, confirmar } = useFeedback();
  const guardar = async () => {
    const er = A.validarServicio(x.n, x.p, x.c, x.du); if (er) return toast(er);
    if (await run(async () => { await A.editarServicio(sb, s.id, x.n, x.p, x.c, x.du); return 'Servicio guardado'; }, ['servicios'])) setEd(false);
  };
  if (!ed) return (
    <Row left={s.nombre} sub={`${fmt(s.precio)} · comisión ${s.comisionPct}% · ${s.duracionMin ? s.duracionMin + ' min' : 'duración según barbero'}`} right={
      <span className="flex items-center">
        <button aria-label={`Editar ${s.nombre}`} className="p-2 text-subtle hover:text-accent" onClick={() => setEd(true)}><Pencil size={16} /></button>
        <button aria-label={`Quitar ${s.nombre}`} className="p-2 text-subtle hover:text-ko" onClick={async () => { if (await confirmar({ titulo: `¿Quitar el servicio ${s.nombre}?`, accion: 'Quitar', peligro: true })) run(async () => { await A.quitarServicio(sb, s.id); }, ['servicios']); }}><Trash2 size={16} /></button>
      </span>
    } />
  );
  return (
    <div className="border-t border-line py-3 first:border-t-0">
      <div className="grid grid-cols-2 gap-x-3">
        <Field label="Nombre">{(id) => <Input id={id} aria-label="Nombre del servicio" value={x.n} onChange={(e) => setX({ ...x, n: e.target.value })} />}</Field>
        <Field label="Precio">{(id) => <Input id={id} aria-label="Precio del servicio" type="number" inputMode="decimal" value={x.p} onChange={(e) => setX({ ...x, p: e.target.value })} />}</Field>
        <Field label="% comisión">{(id) => <Input id={id} aria-label="Comisión del servicio" type="number" value={x.c} onChange={(e) => setX({ ...x, c: e.target.value })} />}</Field>
        <Field label="Duración (min)">{(id) => <Input id={id} aria-label="Duración del servicio" type="number" placeholder="según barbero" value={x.du} onChange={(e) => setX({ ...x, du: e.target.value })} />}</Field>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" onClick={() => setEd(false)}>Cancelar</Button>
        <Button disabled={ocupado} onClick={guardar}>Guardar</Button>
      </div>
    </div>
  );
}

function Servicios({ d }: { d: AppData }) {
  const [x, setX] = useState({ n: '', p: '', c: '', du: '' });
  const { run, ocupado } = useAccion();
  const agregar = () => { if (!x.n.trim()) return; run(async () => { await A.agregarServicio(sb, x.n, x.p, x.c, x.du); setX({ n: '', p: '', c: '', du: '' }); return 'Servicio agregado'; }, ['servicios']); };
  return (
    <div>
      {d.servicios.map((s) => <FilaServicio key={s.id} s={s} />)}
      <div className="mt-4 grid grid-cols-2 gap-x-3 sm:grid-cols-4">
        <Field label="Servicio">{(id) => <Input id={id} placeholder="Ej. Corte" value={x.n} onChange={(e) => setX({ ...x, n: e.target.value })} />}</Field>
        <Field label="Precio">{(id) => <Input id={id} type="number" value={x.p} onChange={(e) => setX({ ...x, p: e.target.value })} />}</Field>
        <Field label="% comisión">{(id) => <Input id={id} type="number" value={x.c} onChange={(e) => setX({ ...x, c: e.target.value })} />}</Field>
        <Field label="Duración (min, opcional)">{(id) => <Input id={id} type="number" value={x.du} onChange={(e) => setX({ ...x, du: e.target.value })} />}</Field>
      </div>
      <Button className="w-full" disabled={ocupado} onClick={agregar}>Agregar servicio</Button>
    </div>
  );
}

function Auditoria({ d, onClose }: { d: AppData; onClose(): void }) {
  const [filas, setFilas] = useState<A.FilaAuditoria[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => { sb.from('audit_logs').select('*').order('fecha', { ascending: false }).limit(60).then(({ data, error: e }) => (e ? setError(true) : setFilas((data ?? []) as A.FilaAuditoria[]))); }, []);
  return (
    <Sheet title="Historial de cambios" onClose={onClose}>
      {error ? <Empty>No se pudo cargar el historial.</Empty> : !filas ? <Empty>Cargando…</Empty> : filas.length ? filas.map((x, i) => { const c = A.describirCambio(d, x); return <Row key={i} left={c.titulo} sub={c.detalle} />; }) : <Empty>Sin cambios registrados.</Empty>}
    </Sheet>
  );
}
