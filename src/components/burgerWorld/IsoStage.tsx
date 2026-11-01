import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { Beat, Lang, Runtime, ScenarioDef, Stat } from './engine/types';
import { tr } from './engine/types';
import { World } from './engine/world';
import { fitCamera, render, sceneBounds, unproject, type Bounds, type Camera } from './engine/render';
import { roleLabel } from './roles';

export interface StageSnapshot {
  beats: Beat[];
  stats: [string, Stat][];
  t: number;
}

export interface IsoStageHandle {
  act(id: string): void;
}

interface Props {
  scenario: ScenarioDef;
  mode: string;
  rush: number;
  paused: boolean;
  speed: number;
  lang: Lang;
  restartKey: number;
  calm: boolean;
  onSnapshot(s: StageSnapshot): void;
}

const MAX_STEP = 1 / 30;
const MAX_ZOOM = 3.5;

const zoomCopy = {
  pt: { in: 'Aproximar', out: 'Afastar', reset: 'Ver a loja inteira' },
  en: { in: 'Zoom in', out: 'Zoom out', reset: 'Show the whole shop' },
} as const;

export const IsoStage = forwardRef<IsoStageHandle, Props>(function IsoStage(
  { scenario, mode, rush, paused, speed, lang, restartKey, calm, onSnapshot },
  ref,
) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const worldRef = useRef<World | null>(null);
  const frameRef = useRef<Bounds | undefined>(undefined);
  const runtimeRef = useRef<Runtime | null>(null);
  const live = useRef({ paused, speed, lang, rush, onSnapshot });
  live.current = { paused, speed, lang, rush, onSnapshot };
  const camRef = useRef<Camera>({ scale: 1, ox: 0, oy: 0 });
  const viewRef = useRef({ z: 1, px: 0, py: 0 });
  const sizeRef = useRef({ cw: 0, ch: 0 });
  const dragRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [hover, setHover] = useState<{ x: number; y: number; label: string } | null>(null);

  useImperativeHandle(ref, () => ({
    act(id: string) {
      runtimeRef.current?.act?.(id);
    },
  }));

  useEffect(() => {
    const world = new World({ seed: 7 + restartKey * 31, rush: live.current.rush });
    world.size = { ...scenario.size };
    world.calm = calm;
    worldRef.current = world;
    runtimeRef.current = scenario.build(world, mode);
    frameRef.current = sceneBounds(world);
    live.current.onSnapshot({ beats: [], stats: [], t: 0 });
  }, [scenario, mode, restartKey, calm]);

  useEffect(() => {
    viewRef.current = { z: 1, px: 0, py: 0 };
    setZoom(1);
  }, [scenario]);

  useEffect(() => {
    if (worldRef.current) worldRef.current.rush = rush;
  }, [rush]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    let last = performance.now();
    let lastSnap = 0;
    let cw = 0;
    let ch = 0;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const resize = () => {
      const rect = wrap.getBoundingClientRect();
      cw = rect.width;
      ch = rect.height;
      canvas.width = Math.round(cw * dpr);
      canvas.height = Math.round(ch * dpr);
      canvas.style.width = `${cw}px`;
      canvas.style.height = `${ch}px`;
      sizeRef.current = { cw, ch };
      clampPan();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - rect.left, e.clientY - rect.top);
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    const frame = (now: number) => {
      const world = worldRef.current;
      const runtime = runtimeRef.current;
      const real = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (world && runtime) {
        if (!live.current.paused) {
          let dt = real * live.current.speed;
          while (dt > 0.0001) {
            const step = Math.min(dt, MAX_STEP);
            world.update(step, runtime.tick);
            dt -= step;
          }
        }
        const fit = fitCamera(world.size, cw, ch, frameRef.current);
        const v = viewRef.current;
        camRef.current = {
          scale: fit.scale * v.z,
          ox: cw / 2 + (fit.ox - cw / 2) * v.z + v.px,
          oy: ch / 2 + (fit.oy - ch / 2) * v.z + v.py,
        };
        render(ctx, world, camRef.current, live.current.lang, dpr, cw, ch);
        if (now - lastSnap > 250) {
          lastSnap = now;
          live.current.onSnapshot({ beats: world.log.slice(-8), stats: [...world.stats.entries()], t: world.t });
        }
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener('wheel', onWheel);
    };
  }, []);

  function clampPan() {
    const v = viewRef.current;
    const { cw, ch } = sizeRef.current;
    const mx = ((v.z - 1) * cw) / 2;
    const my = ((v.z - 1) * ch) / 2;
    v.px = Math.max(-mx, Math.min(mx, v.px));
    v.py = Math.max(-my, Math.min(my, v.py));
  }

  function zoomAt(factor: number, cx: number, cy: number) {
    const v = viewRef.current;
    const { cw, ch } = sizeRef.current;
    const z = Math.max(1, Math.min(MAX_ZOOM, v.z * factor));
    const f = z / v.z;
    v.px = cx - cw / 2 - (cx - cw / 2 - v.px) * f;
    v.py = cy - ch / 2 - (cy - ch / 2 - v.py) * f;
    v.z = z;
    clampPan();
    setZoom(z);
  }

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (viewRef.current.z <= 1) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { x: e.clientX, y: e.clientY, px: viewRef.current.px, py: viewRef.current.py };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (drag) {
      viewRef.current.px = drag.px + e.clientX - drag.x;
      viewRef.current.py = drag.py + e.clientY - drag.y;
      clampPan();
      setHover(null);
      return;
    }
    onMove(e);
  };

  const onDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (viewRef.current.z >= MAX_ZOOM - 0.01) zoomAt(0, 0, 0);
    else zoomAt(1.6, e.clientX - rect.left, e.clientY - rect.top);
  };

  const zc = zoomCopy[lang];
  const zoomBtn =
    'grid h-8 w-8 place-items-center rounded-md bg-slate-950/70 text-base font-bold text-white shadow backdrop-blur hover:bg-slate-950/90 disabled:opacity-40';

  function onMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const world = worldRef.current;
    if (!world) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    // people are drawn ~1.2 tiles tall; test a point a bit below the cursor
    const p = unproject(camRef.current, px, py + 22 * camRef.current.scale);
    let best: { d: number; label: string } | null = null;
    for (const a of world.actors) {
      const d = Math.hypot(a.x - p.x, a.y - p.y);
      if (d < 0.55 && (!best || d < best.d)) best = { d, label: tr(a.data.name ?? roleLabel(a.role), live.current.lang) };
    }
    setHover(best ? { x: px, y: py, label: best.label } : null);
  }

  return (
    <div ref={wrapRef} className="relative h-full w-full">
      <canvas
        ref={canvasRef}
        className="block h-full w-full"
        role="img"
        aria-label={tr(scenario.title, lang)}
        style={{ cursor: zoom > 1 ? 'grab' : 'default', touchAction: zoom > 1 ? 'none' : 'auto' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => (dragRef.current = null)}
        onPointerCancel={() => (dragRef.current = null)}
        onDoubleClick={onDoubleClick}
        onMouseLeave={() => setHover(null)}
      />
      <div className="absolute bottom-2 right-2 z-10 flex gap-1">
        <button type="button" className={zoomBtn} aria-label={zc.out} title={zc.out} disabled={zoom <= 1} onClick={() => zoomAt(1 / 1.4, sizeRef.current.cw / 2, sizeRef.current.ch / 2)}>
          −
        </button>
        <button type="button" className={zoomBtn} aria-label={zc.in} title={zc.in} disabled={zoom >= MAX_ZOOM} onClick={() => zoomAt(1.4, sizeRef.current.cw / 2, sizeRef.current.ch / 2)}>
          +
        </button>
        {zoom > 1 && (
          <button type="button" className={`${zoomBtn} w-auto px-2 text-xs`} title={zc.reset} onClick={() => zoomAt(0, 0, 0)}>
            {zc.reset}
          </button>
        )}
      </div>
      {hover && (
        <div
          className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-md bg-slate-950/85 px-2 py-1 text-xs font-semibold text-white shadow"
          style={{ left: hover.x, top: hover.y - 8 }}
        >
          {hover.label}
        </div>
      )}
    </div>
  );
});
