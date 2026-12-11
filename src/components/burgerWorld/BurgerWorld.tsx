import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Pause, Play, RotateCcw, ExternalLink } from 'lucide-react';
import type { Beat, Lang, Tone } from './engine/types';
import { tr } from './engine/types';
import { GROUPS, SCENARIOS, getScenario } from './scenarios';
import { IsoStage, type IsoStageHandle, type StageSnapshot } from './IsoStage';
import { LESSON_SCENES, SIMULATOR_ROUTES } from './coverage';
import { conceptLabel } from './engine/glossary';
import { restaurantConcepts } from '../restaurant/learningModel';

const copy = {
  pt: {
    title: 'Hamburgueria Dinamos',
    subtitle: 'Um mini-mundo isométrico onde cada conceito de sistemas distribuídos é uma rotina real de restaurante.',
    scenes: 'Plantas da hamburgueria',
    sidewalk: 'Movimento da calçada',
    rush: ['Calmo', 'Horário de almoço', 'Ônibus de excursão'],
    play: 'Continuar',
    pause: 'Pausar',
    restart: 'Reabrir a loja',
    speed: 'Velocidade',
    actions: 'Provoque',
    kitchen: '🍔 Na Hamburgueria',
    system: '⚙️ No Sistema Distribuído',
    floorPlan: 'Esta planta',
    live: 'Acontecendo agora',
    waiting: 'Observe a cena: os acontecimentos aparecem aqui assim que ocorrem.',
    simulators: 'Simulador técnico',
    lessons: 'Aulas encenadas aqui',
    lessonOnly: 'esta planta encena conceitos que só têm aula (sem simulador numérico)',
    concepts: 'Conceitos',
    reduced: 'Movimento reduzido ativo: a cena começa pausada.',
    hint: 'Passe o mouse sobre uma pessoa para ver quem ela é.',
    caption: 'Última cena',
    start: 'Dê play e observe: a narração aparece aqui.',
    pick: 'Escolha a planta',
  },
  en: {
    title: 'Dinamos Burger Joint',
    subtitle: 'An isometric mini-world where every distributed-systems concept is a real restaurant routine.',
    scenes: 'Restaurant floor plans',
    sidewalk: 'Sidewalk traffic',
    rush: ['Quiet', 'Lunch rush', 'Excursion bus'],
    play: 'Resume',
    pause: 'Pause',
    restart: 'Reopen the shop',
    speed: 'Speed',
    actions: 'Make it happen',
    kitchen: '🍔 In the Burger Joint',
    system: '⚙️ In the Distributed System',
    floorPlan: 'This floor plan',
    live: 'Happening now',
    waiting: 'Watch the scene: events show up here as soon as they happen.',
    simulators: 'Technical simulator',
    lessons: 'Lessons staged here',
    lessonOnly: 'this floor plan stages lesson-only concepts (no numeric simulator)',
    concepts: 'Concepts',
    reduced: 'Reduced motion is on: the scene starts paused.',
    hint: 'Hover over a person to see who they are.',
    caption: 'Latest event',
    start: 'Press play and watch: the narration shows up here.',
    pick: 'Choose a floor plan',
  },
} as const;

const toneBorder: Record<Tone, string> = {
  info: 'border-l-slate-300 dark:border-l-slate-600',
  good: 'border-l-signal-green',
  warn: 'border-l-signal-amber',
  bad: 'border-l-signal-red',
};
const toneText: Record<Tone, string> = {
  info: 'text-slate-700 dark:text-slate-200',
  good: 'text-emerald-700 dark:text-signal-green',
  warn: 'text-amber-700 dark:text-signal-amber',
  bad: 'text-red-700 dark:text-signal-red',
};

function fmtTime(t: number) {
  const s = Math.floor(t);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export default function BurgerWorld() {
  const { i18n } = useTranslation();
  const lang: Lang = (i18n.resolvedLanguage || i18n.language || 'pt').startsWith('pt') ? 'pt' : 'en';
  const c = copy[lang];
  const [params, setParams] = useSearchParams();
  const scenario = getScenario(params.get('cena')) ?? SCENARIOS[0];
  const modeParam = params.get('modo');
  const mode = scenario.modes.find((m) => m.id === modeParam) ?? scenario.modes[0];
  const reduced = useMemo(() => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches, []);
  const [rush, setRush] = useState(1);
  const [paused, setPaused] = useState(reduced);
  const [speed, setSpeed] = useState(1);
  const [restartKey, setRestartKey] = useState(0);
  const [snap, setSnap] = useState<StageSnapshot>({ beats: [], stats: [], t: 0 });
  const stage = useRef<IsoStageHandle>(null);

  const select = useCallback(
    (id: string, modeId?: string) => {
      const next = new URLSearchParams(params);
      next.set('cena', id);
      if (modeId) next.set('modo', modeId);
      else next.delete('modo');
      setParams(next, { replace: true });
    },
    [params, setParams],
  );

  useEffect(() => {
    document.title = `${c.title} · Dinamos`;
  }, [c.title]);

  const actions = (scenario.actions ?? []).filter((a) => !a.modes || a.modes.includes(mode.id));
  const beats: Beat[] = [...snap.beats].reverse();
  const [latest, ...older] = beats;
  const lessons = useMemo(
    () =>
      Object.values(restaurantConcepts)
        .filter((l) => LESSON_SCENES[l.path]?.includes(scenario.id))
        .map((l) => ({ path: l.path, title: l.title, main: LESSON_SCENES[l.path][0] === scenario.id }))
        .sort((a, b) => Number(b.main) - Number(a.main)),
    [scenario.id],
  );

  return (
    <div className="mx-auto flex max-w-[1640px] flex-col gap-4 px-3 py-4 sm:px-5 lg:py-6">
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-tactical-text sm:text-3xl">🍔 {c.title}</h1>
        <p className="max-w-3xl text-sm text-slate-600 dark:text-tactical-label">{c.subtitle}</p>
      </header>

      <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
        {/* Catalog */}
        <nav aria-label={c.scenes} className="lg:max-h-[calc(100vh-150px)] lg:overflow-y-auto lg:pr-1 scrollbar-thin">
          <label className="mb-2 block lg:hidden">
            <span className="sr-only">{c.pick}</span>
            <select
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-tactical-border dark:bg-tactical-surface dark:text-tactical-text"
              value={scenario.id}
              onChange={(e) => select(e.target.value)}
            >
              {GROUPS.map((g) => (
                <optgroup key={g.id} label={`${g.icon} ${tr(g.title, lang)}`}>
                  {SCENARIOS.filter((s) => s.group === g.id).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.icon} {tr(s.title, lang)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <div className="hidden flex-col gap-3 lg:flex">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-tactical-label">{c.scenes}</h2>
            {GROUPS.map((g) => {
              const items = SCENARIOS.filter((s) => s.group === g.id);
              if (!items.length) return null;
              return (
                <section key={g.id}>
                  <h3 className="mb-1 text-[11px] font-semibold text-slate-500 dark:text-tactical-label">
                    {g.icon} {tr(g.title, lang)}
                  </h3>
                  <ul className="flex flex-col gap-0.5">
                    {items.map((s) => {
                      const active = s.id === scenario.id;
                      return (
                        <li key={s.id}>
                          <button
                            type="button"
                            onClick={() => select(s.id)}
                            aria-current={active ? 'page' : undefined}
                            className={`flex min-h-[36px] w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] transition-colors ${
                              active
                                ? 'bg-brand-500/15 font-semibold text-brand-700 dark:text-brand-300'
                                : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-tactical-raised'
                            }`}
                          >
                            <span aria-hidden>{s.icon}</span>
                            <span className="leading-tight">{tr(s.title, lang)}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
        </nav>

        {/* Stage + panel */}
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-tactical-text">
              {scenario.icon} {tr(scenario.title, lang)}
            </h2>
            {scenario.modes.length > 1 && (
              <div role="tablist" className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1 dark:bg-tactical-raised">
                {scenario.modes.map((m) => (
                  <button
                    key={m.id}
                    role="tab"
                    type="button"
                    aria-selected={m.id === mode.id}
                    onClick={() => select(scenario.id, m.id)}
                    className={`min-h-[34px] rounded-md px-3 text-[13px] font-semibold transition-colors ${
                      m.id === mode.id
                        ? 'bg-white text-slate-900 shadow-sm dark:bg-tactical-surface dark:text-tactical-text'
                        : 'text-slate-600 hover:text-slate-900 dark:text-tactical-label dark:hover:text-tactical-text'
                    }`}
                  >
                    {tr(m.label, lang)}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="relative overflow-hidden rounded-xl border border-slate-200 bg-slate-900 dark:border-tactical-border">
            <div className="aspect-[4/3] max-h-[680px] w-full sm:aspect-[16/10]">
              <IsoStage
                ref={stage}
                scenario={scenario}
                mode={mode.id}
                rush={rush}
                paused={paused}
                speed={speed}
                lang={lang}
                restartKey={restartKey}
                calm={reduced}
                onSnapshot={setSnap}
              />
            </div>
            {snap.stats.length > 0 && (
              <ul className="pointer-events-none flex flex-wrap gap-1.5 px-2 pt-2 sm:absolute sm:left-2 sm:top-2 sm:max-w-[70%] sm:p-0">
                {snap.stats.map(([k, s]) => (
                  <li
                    key={k}
                    className={`rounded-md bg-slate-950/75 px-2 py-1 text-[11px] font-semibold backdrop-blur ${
                      s.tone === 'bad' ? 'text-signal-red' : s.tone === 'warn' ? 'text-signal-amber' : s.tone === 'good' ? 'text-signal-green' : 'text-slate-100'
                    }`}
                  >
                    <span className="text-slate-300">{tr(s.label, lang)}: </span>
                    {typeof s.value === 'object' ? tr(s.value, lang) : s.value}
                  </li>
                ))}
              </ul>
            )}
            <div className="absolute right-2 top-2 rounded-md bg-slate-950/75 px-2 py-1 font-mono text-[11px] text-slate-200">{fmtTime(snap.t)}</div>
            {/* Latest event as a caption on the scene, so the story stays next to the action. */}
            <div aria-hidden className="pointer-events-none flex justify-center p-2 sm:absolute sm:inset-x-14 sm:bottom-2 sm:p-0">
              <div
                key={latest?.id ?? 'start'}
                className={`max-w-3xl rounded-lg border-l-4 bg-slate-950/85 px-3 py-2 shadow-lg backdrop-blur motion-safe:animate-caption-in ${
                  latest ? toneBorder[latest.tone] : 'border-l-slate-500'
                }`}
              >
                <p className="text-[13px] font-semibold leading-snug text-slate-50 sm:text-sm">
                  {latest ? tr(latest.kitchen, lang) : paused ? c.start : c.waiting}
                </p>
                {latest && <p className="mt-0.5 hidden text-xs leading-snug text-slate-300 md:block">⚙️ {tr(latest.system, lang)}</p>}
              </div>
            </div>
          </div>

          {/* Controls */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5 dark:border-tactical-border dark:bg-tactical-surface">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPaused((p) => !p)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-brand-500 text-slate-950 hover:bg-brand-400"
                aria-label={paused ? c.play : c.pause}
                title={paused ? c.play : c.pause}
              >
                {paused ? <Play size={18} /> : <Pause size={18} />}
              </button>
              <button
                type="button"
                onClick={() => setRestartKey((k) => k + 1)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-tactical-border dark:text-tactical-text dark:hover:bg-tactical-raised"
                aria-label={c.restart}
                title={c.restart}
              >
                <RotateCcw size={17} />
              </button>
              <div className="ml-1 flex rounded-lg border border-slate-300 p-0.5 dark:border-tactical-border" role="group" aria-label={c.speed}>
                {[1, 2, 4].map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setSpeed(v)}
                    aria-pressed={speed === v}
                    className={`h-8 min-w-[36px] rounded-md px-1.5 text-xs font-bold ${speed === v ? 'bg-slate-900 text-white dark:bg-tactical-raised' : 'text-slate-600 dark:text-tactical-label'}`}
                  >
                    {v}×
                  </button>
                ))}
              </div>
            </div>

            <label className="flex min-w-[240px] flex-1 flex-col gap-1">
              <span className="flex justify-between text-xs font-semibold text-slate-600 dark:text-tactical-label">
                <span>🚶 {c.sidewalk}</span>
                <span className="text-slate-900 dark:text-tactical-text">{c.rush[rush]}</span>
              </span>
              <input
                type="range"
                min={0}
                max={2}
                step={1}
                value={rush}
                onChange={(e) => setRush(Number(e.target.value))}
                aria-valuetext={c.rush[rush]}
                className="accent-brand-500"
              />
            </label>

            {actions.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold text-slate-500 dark:text-tactical-label">{c.actions}:</span>
                {actions.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => stage.current?.act(a.id)}
                    className="min-h-[38px] rounded-lg border border-amber-300 bg-amber-50 px-3 text-[13px] font-semibold text-amber-900 hover:bg-amber-100 dark:border-signal-amber/50 dark:bg-signal-amber/10 dark:text-amber-200 dark:hover:bg-signal-amber/20"
                  >
                    {a.icon && <span aria-hidden className="mr-1">{a.icon}</span>}
                    {tr(a.label, lang)}
                  </button>
                ))}
              </div>
            )}
          </div>
          {reduced && <p className="text-xs text-slate-500 dark:text-tactical-label">{c.reduced}</p>}

          {/* Dual translation panel */}
          <section aria-live="polite" className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-tactical-border dark:bg-tactical-surface">
            <div className="hidden grid-cols-2 border-b border-slate-200 bg-slate-50 text-sm font-bold text-slate-900 dark:border-tactical-border dark:bg-tactical-raised dark:text-tactical-text sm:grid">
              <div className="px-4 py-2.5">{c.kitchen}</div>
              <div className="border-l border-slate-200 px-4 py-2.5 dark:border-tactical-border">{c.system}</div>
            </div>
            <div className="grid border-b border-slate-200 text-[13px] dark:border-tactical-border sm:grid-cols-2">
              <div className="px-4 py-3">
                <div className="mb-1 text-sm font-bold text-slate-900 dark:text-tactical-text sm:hidden">{c.kitchen}</div>
                <div className="mb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-tactical-label">
                  {c.floorPlan} · {tr(mode.label, lang)}
                </div>
                <p className="text-slate-700 dark:text-slate-200">{tr(mode.kitchen, lang)}</p>
              </div>
              <div className="border-t border-slate-200 px-4 py-3 dark:border-tactical-border sm:border-l sm:border-t-0">
                <div className="mb-1 text-sm font-bold text-slate-900 dark:text-tactical-text sm:hidden">{c.system}</div>
                <div className="mb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-tactical-label">
                  {c.concepts} · {scenario.concepts.map((term) => conceptLabel(term, lang)).join(' · ')}
                </div>
                <p className="text-slate-700 dark:text-slate-200">{tr(mode.system, lang)}</p>
              </div>
            </div>
            <div className="px-4 pt-3 text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-tactical-label">{c.live}</div>
            {!latest ? (
              <p className="px-4 pb-4 pt-1 text-sm text-slate-500 dark:text-tactical-label">{c.waiting}</p>
            ) : (
              <ol className="flex flex-col gap-1.5 px-3 pb-3 pt-1.5">
                {[latest, ...older.slice(0, 4)].map((b, i) => (
                  <li
                    key={b.id}
                    className={`grid rounded-md border-l-4 sm:grid-cols-2 ${toneBorder[b.tone]} ${i === 0 ? 'bg-slate-50 dark:bg-tactical-raised' : 'opacity-70'}`}
                  >
                    <p className={`px-3 py-2 text-[13px] leading-snug ${i === 0 ? 'font-semibold ' + toneText[b.tone] : 'text-slate-600 dark:text-slate-300'}`}>
                      <span className="mr-1.5 font-mono text-[10px] text-slate-400">{fmtTime(b.t)}</span>
                      {tr(b.kitchen, lang)}
                    </p>
                    <p className={`px-3 pb-2 text-[13px] leading-snug dark:border-tactical-border sm:border-l sm:border-slate-200 sm:py-2 ${i === 0 ? 'text-slate-800 dark:text-slate-100' : 'text-slate-600 dark:text-slate-300'}`}>
                      {tr(b.system, lang)}
                    </p>
                  </li>
                ))}
              </ol>
            )}
            <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 px-4 py-2.5 text-xs dark:border-tactical-border">
              <span className="font-semibold text-slate-500 dark:text-tactical-label">{c.lessons}:</span>
              {lessons.map((l) => (
                <Link
                  key={l.path}
                  to={l.path}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] hover:border-brand-400 hover:text-brand-600 dark:hover:text-brand-300 ${
                    l.main
                      ? 'border-slate-300 font-semibold text-slate-800 dark:border-tactical-border dark:text-slate-100'
                      : 'border-slate-200 text-slate-600 dark:border-tactical-border dark:text-slate-400'
                  }`}
                >
                  {tr(l.title, lang)}
                  <ExternalLink size={11} />
                </Link>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 px-4 py-2.5 text-xs dark:border-tactical-border">
              <span className="font-semibold text-slate-500 dark:text-tactical-label">{c.simulators}:</span>
              {scenario.simulators.length === 0 && <span className="text-slate-500 dark:text-tactical-label">{c.lessonOnly}</span>}
              {scenario.simulators.map((key) =>
                SIMULATOR_ROUTES[key] ? (
                  <Link
                    key={key}
                    to={SIMULATOR_ROUTES[key]}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2 py-1 font-mono text-[11px] text-slate-700 hover:border-brand-400 hover:text-brand-600 dark:border-tactical-border dark:text-slate-300 dark:hover:text-brand-300"
                  >
                    {key}
                    <ExternalLink size={11} />
                  </Link>
                ) : (
                  <span key={key} className="rounded-md border border-slate-200 px-2 py-1 font-mono text-[11px] text-slate-500 dark:border-tactical-border">
                    {key}
                  </span>
                ),
              )}
              <span className="ml-auto hidden text-slate-400 sm:inline">{c.hint}</span>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
