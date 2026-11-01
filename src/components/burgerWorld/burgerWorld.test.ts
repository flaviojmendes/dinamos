import { describe, expect, it } from 'vitest';
import { SCENARIOS } from './scenarios';
import { World } from './engine/world';
import { fitCamera, render } from './engine/render';
import type { L, Prop } from './engine/types';
import { SIMULATORS } from '../../config/simulatorRegistry';
import { LESSON_SCENES, ROUTE_ONLY_SIMULATORS, SIMULATOR_ROUTES } from './coverage';
import { restaurantConcepts } from '../restaurant/learningModel';

/** A 2D context that accepts every call, so the renderer runs headless. */
function fakeContext(): CanvasRenderingContext2D {
  const gradient = { addColorStop() {} };
  const state: Record<string | symbol, unknown> = {};
  return new Proxy(state, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => gradient;
      if (prop === 'measureText') return (s: string) => ({ width: s.length * 4 });
      return () => undefined;
    },
    set(target, prop, value) {
      target[prop] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

// In-world text (speech, signs, chalkboards, the kitchen column) must read like a real burger joint.
const JARGON =
  /\b(cache|api|gateway|kafka|partition|partiç\w*|servidor\w*|server\w*|request\w*|requisiç\w*|token\w*|hash\w*|shard\w*|cluster|database|banco de dados|load balancer|balanceador|mutex|sem[aá]foro|semaphore|ttl|lru|cdn|dlq|offset|consumer|producer|broker|endpoint|http|timeout|retry|retries|circuit|backoff|payload|lat[eê]ncia|latency|throughput|websocket|webhook|polling|grpc|graphql|bloom|lsm|b-tree|sstable|memtable|leader|follower|qu[oó]rum|raft|paxos|commit|rollback|saga|idempot\w*|deploy\w*|canary|kubernetes|replica\w*|r[eé]plica\w*|sharding|eventual consistency|consist[eê]ncia eventual|stampede|outbox|cqrs|crdt|gossip|lamport|fencing|lease|rate limit\w*|bucket|429|500)\b/i;

function textsOf(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (typeof value === 'string') return [value];
  if (typeof value === 'number') return [];
  if (Array.isArray(value)) return value.flatMap(textsOf);
  if (typeof value === 'object') {
    const v = value as Partial<L> & { t?: unknown };
    if (typeof v.pt === 'string' && typeof v.en === 'string') return [v.pt, v.en];
    if ('t' in v) return textsOf(v.t);
  }
  return [];
}

function propTexts(p: Prop): string[] {
  return ['text', 'label', 'title', 'lines', 'name', 'sign'].flatMap((k) => textsOf(p[k]));
}

const SIM_SECONDS = 70;
const DT = 1 / 30;

describe('burger world scenarios', () => {
  it('have unique ids and at least one mode', () => {
    const ids = SCENARIOS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of SCENARIOS) expect(s.modes.length).toBeGreaterThan(0);
  });

  for (const scenario of SCENARIOS) {
    describe(scenario.id, () => {
      for (const mode of scenario.modes) {
        it(`runs, renders and stays diegetic in mode "${mode.id}"`, () => {
          const world = new World({ seed: 11, rush: 1 });
          world.size = { ...scenario.size };
          const runtime = scenario.build(world, mode.id);
          const ctx = fakeContext();
          const cam = fitCamera(world.size, 900, 560);
          const actions = (scenario.actions ?? []).filter((a) => !a.modes || a.modes.includes(mode.id));
          const spoken = new Set<string>();
          let maxActors = 0;
          let elapsed = 0;
          let nextRender = 0;
          let nextAction = 8;
          let actionIdx = 0;
          while (elapsed < SIM_SECONDS) {
            world.update(DT, runtime.tick);
            elapsed += DT;
            if (elapsed > 30) world.rush = 2;
            if (elapsed > 55) world.rush = 0;
            if (actions.length && elapsed >= nextAction) {
              runtime.act?.(actions[actionIdx % actions.length].id);
              actionIdx++;
              nextAction += 9;
            }
            if (elapsed >= nextRender) {
              nextRender += 0.5;
              render(ctx, world, cam, 'pt', 1, 900, 560);
              render(ctx, world, cam, 'en', 1, 900, 560);
              for (const a of world.actors) if (a.bubble?.text) textsOf(a.bubble.text).forEach((s) => spoken.add(s));
            }
            maxActors = Math.max(maxActors, world.actors.length);
          }

          for (const a of world.actors) {
            expect(Number.isFinite(a.x) && Number.isFinite(a.y), `${a.role} position`).toBe(true);
          }
          expect(maxActors, 'crowd stays bounded').toBeLessThan(170);
          expect(world.log.length, 'live narration').toBeGreaterThanOrEqual(2);
          expect(world.stats.size, 'scene stats').toBeGreaterThan(0);

          const inWorld = [
            ...textsOf(mode.kitchen),
            ...textsOf(scenario.title),
            ...world.log.flatMap((b) => textsOf(b.kitchen)),
            ...world.props.flatMap(propTexts),
            ...spoken,
          ];
          const leaks = inWorld.filter((s) => JARGON.test(s));
          expect(leaks, 'technical jargon inside the restaurant').toEqual([]);
        });
      }
    });
  }
});

describe('burger world coverage', () => {
  it('stages every simulator of the repository', () => {
    const keys = [...SIMULATORS.map((s) => s.key), ...ROUTE_ONLY_SIMULATORS];
    const staged = new Set(SCENARIOS.flatMap((s) => s.simulators));
    expect(keys.filter((k) => !staged.has(k))).toEqual([]);
  });

  it('only references known simulators', () => {
    const known = new Set([...SIMULATORS.map((s) => s.key), ...ROUTE_ONLY_SIMULATORS]);
    for (const s of SCENARIOS) for (const k of s.simulators) expect(known.has(k), `${s.id} → ${k}`).toBe(true);
    for (const k of Object.keys(SIMULATOR_ROUTES)) expect(known.has(k), k).toBe(true);
  });

  it('stages every lesson of the course in an existing floor plan', () => {
    const ids = new Set(SCENARIOS.map((s) => s.id));
    const lessons = Object.values(restaurantConcepts).map((c) => c.path);
    expect(lessons.filter((p) => !LESSON_SCENES[p]?.length)).toEqual([]);
    for (const [path, scenes] of Object.entries(LESSON_SCENES)) {
      expect(lessons, path).toContain(path);
      for (const id of scenes) expect(ids.has(id), `${path} → ${id}`).toBe(true);
    }
  });

  it('gives every floor plan at least one lesson', () => {
    const linked = new Set(Object.values(LESSON_SCENES).flat());
    expect(SCENARIOS.map((s) => s.id).filter((id) => !linked.has(id))).toEqual([]);
  });
});
