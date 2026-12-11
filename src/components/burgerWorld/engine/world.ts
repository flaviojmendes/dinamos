import type { Anim, Beat, Bubble, Carry, CarryKind, L, Look, Particle, Prop, Stat, Tone, Vec } from './types';

export type Step =
  | { k: 'go'; to: Vec[] }
  | { k: 'wait'; t: number; anim?: Anim }
  | { k: 'until'; f: (dt: number) => boolean; anim?: Anim }
  | { k: 'do'; f: () => void };

export const go = (...to: Vec[]): Step => ({ k: 'go', to });
export const wait = (t: number, anim?: Anim): Step => ({ k: 'wait', t, anim });
export const until = (f: (dt: number) => boolean, anim?: Anim): Step => ({ k: 'until', f, anim });
export const run = (f: () => void): Step => ({ k: 'do', f });

const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);

export class Actor {
  x: number;
  y: number;
  speed = 2.4;
  path: Vec[] = [];
  script: Step[] = [];
  anim: Anim = 'idle';
  /** Animation forced by the scenario regardless of the script (e.g. sleeping). */
  pose?: Anim;
  carry?: Carry;
  bubble?: Bubble;
  flip = false;
  /** Small coloured token on the shirt: table ticket, wristband, shirt colour group… */
  badge?: string;
  mood: 'ok' | 'happy' | 'angry' | 'sad' = 'ok';
  data: Record<string, any> = {};
  gone = false;
  fade = 1;
  phase = Math.random() * 6;
  private stepTime = 0;
  private world: World;

  constructor(world: World, public id: number, public role: string, public look: Look, at: Vec) {
    this.world = world;
    this.x = at.x;
    this.y = at.y;
  }

  get busy(): boolean {
    return this.path.length > 0 || this.script.length > 0;
  }

  get pos(): Vec {
    return { x: this.x, y: this.y };
  }

  near(p: Vec, tol = 0.15): boolean {
    return dist(this, p) <= tol && this.path.length === 0;
  }

  /** Append steps to the actor's routine. */
  then(...steps: Step[]): this {
    this.script.push(...steps);
    return this;
  }

  /** Drop the current routine and start a new one. */
  now(...steps: Step[]): this {
    this.path = [];
    this.script = [...steps];
    this.stepTime = 0;
    return this;
  }

  walkTo(...pts: Vec[]): this {
    this.path = pts.map((p) => ({ ...p }));
    return this;
  }

  say(text: L | null, secs = 2.4, emoji?: string): this {
    this.bubble = { text: text ?? undefined, emoji, until: this.world.t + secs };
    return this;
  }

  think(emoji: string, secs = 2): this {
    this.bubble = { emoji, until: this.world.t + secs };
    return this;
  }

  hold(kind: CarryKind, color?: string, label?: string): this {
    this.carry = { kind, color, label };
    return this;
  }

  drop(): this {
    this.carry = undefined;
    return this;
  }

  face(p: Vec): this {
    this.flip = p.x - this.x - (p.y - this.y) < 0;
    return this;
  }

  /** Walk away and disappear. */
  leave(...pts: Vec[]): this {
    return this.now(go(...pts), run(() => (this.gone = true)));
  }

  update(dt: number) {
    let guard = 0;
    let moving = false;
    let budget = this.speed * dt;
    while (guard++ < 12) {
      if (this.path.length) {
        const target = this.path[0];
        const dx = target.x - this.x;
        const dy = target.y - this.y;
        const d = Math.hypot(dx, dy);
        if (d > 0.0001) this.flip = dx - dy < 0;
        if (d <= budget) {
          this.x = target.x;
          this.y = target.y;
          budget -= d;
          this.path.shift();
          moving = true;
          if (budget <= 0.0001) break;
          continue;
        }
        this.x += (dx / d) * budget;
        this.y += (dy / d) * budget;
        moving = true;
        break;
      }
      const step = this.script[0];
      if (!step) {
        this.anim = 'idle';
        break;
      }
      if (step.k === 'go') {
        this.path = step.to.map((p) => ({ ...p }));
        this.script.shift();
        continue;
      }
      if (step.k === 'do') {
        this.script.shift();
        step.f();
        continue;
      }
      if (step.k === 'wait') {
        this.anim = step.anim ?? 'idle';
        this.stepTime += dt;
        if (this.stepTime >= step.t) {
          this.stepTime = 0;
          this.script.shift();
          continue;
        }
        break;
      }
      // until
      this.anim = step.anim ?? 'idle';
      if (step.f(dt)) {
        this.script.shift();
        continue;
      }
      break;
    }
    if (moving) {
      this.anim = 'walk';
      this.phase += dt * this.speed * 5;
    } else {
      this.phase += dt * 4;
    }
    if (this.bubble && this.bubble.until < this.world.t) this.bubble = undefined;
  }
}

/** Points along a polyline, spaced `gap` tiles apart: a physical queue on the floor. */
export class Line {
  members: Actor[] = [];

  constructor(public route: Vec[], public gap = 0.72) {}

  spot(i: number): Vec {
    let remaining = i * this.gap;
    for (let s = 0; s < this.route.length - 1; s++) {
      const a = this.route[s];
      const b = this.route[s + 1];
      const len = dist(a, b);
      if (remaining <= len || s === this.route.length - 2) {
        const f = len ? Math.min(remaining / len, 1.6) : 0;
        return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
      }
      remaining -= len;
    }
    return { ...this.route[0] };
  }

  get length() {
    return this.members.length;
  }

  get front(): Actor | undefined {
    return this.members[0];
  }

  /** True when the first person is standing at the head of the line. */
  frontReady(): Actor | undefined {
    const a = this.members[0];
    return a && a.near(this.spot(0), 0.2) ? a : undefined;
  }

  join(a: Actor) {
    if (!this.members.includes(a)) this.members.push(a);
    this.layout();
  }

  leave(a: Actor) {
    const i = this.members.indexOf(a);
    if (i >= 0) this.members.splice(i, 1);
    this.layout();
  }

  has(a: Actor) {
    return this.members.includes(a);
  }

  layout() {
    this.members.forEach((m, i) => {
      const s = this.spot(i);
      if (dist(m, s) > 0.05) m.walkTo(s);
    });
  }
}

export interface WorldOptions {
  seed?: number;
  rush?: number;
}

/** Headless restaurant simulation. Rendering reads it; tests drive it directly. */
export class World {
  t = 0;
  actors: Actor[] = [];
  props: Prop[] = [];
  fx: Particle[] = [];
  log: Beat[] = [];
  stats = new Map<string, Stat>();
  /** 0 calm sidewalk, 1 lunch rush, 2 excursion bus. */
  rush = 1;
  size = { w: 16, h: 12 };
  /** Disable decorative particles (reduced motion). */
  calm = false;
  private seed: number;
  private ids = 0;
  private beats = 0;
  private timers = new Map<string, number>();
  private lastSaid = new Map<string, number>();
  private arrivalAcc = 0;
  private nextBus = 6;

  constructor(opts: WorldOptions = {}) {
    this.seed = (opts.seed ?? 1337) >>> 0;
    this.rush = opts.rush ?? 1;
  }

  random(): number {
    this.seed = (this.seed + 0x6d2b79f5) >>> 0;
    let r = this.seed;
    r = Math.imul(r ^ (r >>> 15), r | 1);
    r ^= r + Math.imul(r ^ (r >>> 7), r | 61);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  }

  chance(p: number): boolean {
    return this.random() < p;
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.random() * items.length)];
  }

  between(a: number, b: number): number {
    return a + (b - a) * this.random();
  }

  add<T extends Prop>(prop: T): T {
    this.props.push(prop);
    return prop;
  }

  remove(prop: Prop) {
    const i = this.props.indexOf(prop);
    if (i >= 0) this.props.splice(i, 1);
  }

  spawn(role: string, look: Look, at: Vec, speed?: number): Actor {
    const a = new Actor(this, ++this.ids, role, look, at);
    if (speed) a.speed = speed;
    this.actors.push(a);
    return a;
  }

  count(role: string): number {
    let n = 0;
    for (const a of this.actors) if (a.role === role && !a.gone) n++;
    return n;
  }

  /** Run `fn` every `period` seconds (first call after one period). */
  every(key: string, period: number, fn: () => void) {
    const next = this.timers.get(key);
    if (next === undefined) {
      this.timers.set(key, this.t + period);
      return;
    }
    if (this.t >= next) {
      this.timers.set(key, this.t + period);
      fn();
    }
  }

  /** Customers stepping off the sidewalk this tick, driven by the rush slider. */
  arrivals(dt: number, scale = 1): number {
    const rates = [0.16, 0.42, 0.7];
    this.arrivalAcc += rates[this.rush] * scale * dt * (0.6 + this.random() * 0.8);
    let n = 0;
    while (this.arrivalAcc >= 1) {
      this.arrivalAcc -= 1;
      n++;
    }
    if (this.rush === 2) {
      this.nextBus -= dt;
      if (this.nextBus <= 0) {
        this.nextBus = 16 + this.random() * 6;
        n += Math.round(6 * scale) + 2;
      }
    }
    return n;
  }

  narrate(key: string, kitchen: L, system: L, tone: Tone = 'info', cooldown = 8) {
    const last = this.lastSaid.get(key);
    if (last !== undefined && this.t - last < cooldown) return;
    this.lastSaid.set(key, this.t);
    this.log.push({ id: ++this.beats, key, t: this.t, tone, kitchen, system });
    if (this.log.length > 40) this.log.splice(0, this.log.length - 40);
  }

  stat(key: string, label: L, value: number | string | L, tone?: Tone) {
    this.stats.set(key, { label, value, tone });
  }

  inc(key: string, label: L, by = 1, tone?: Tone): number {
    const prev = this.stats.get(key);
    const value = (typeof prev?.value === 'number' ? prev.value : 0) + by;
    this.stats.set(key, { label, value, tone: tone ?? prev?.tone });
    return value;
  }

  puff(kind: Particle['kind'], at: Vec, z = 1, n = 1, spread = 0.25) {
    if (this.calm && kind !== 'zap') return;
    for (let i = 0; i < n; i++) {
      const rise = kind === 'drop' || kind === 'coin' ? 0.6 : 0.5 + this.random() * 0.5;
      this.fx.push({
        kind,
        x: at.x + (this.random() - 0.5) * spread,
        y: at.y + (this.random() - 0.5) * spread,
        z,
        vx: (this.random() - 0.5) * 0.2,
        vy: (this.random() - 0.5) * 0.2,
        vz: rise,
        life: 0,
        max: kind === 'smoke' ? 2.4 : kind === 'steam' ? 1.4 : 1.1,
        size: kind === 'smoke' ? 0.22 + this.random() * 0.12 : 0.12,
      });
    }
    if (this.fx.length > 260) this.fx.splice(0, this.fx.length - 260);
  }

  update(dt: number, tick?: (dt: number) => void) {
    this.t += dt;
    tick?.(dt);
    for (const a of this.actors) a.update(dt);
    if (this.actors.some((a) => a.gone)) this.actors = this.actors.filter((a) => !a.gone);
    for (const p of this.fx) {
      p.life += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.kind === 'drop' || p.kind === 'coin') p.vz -= 2.2 * dt;
    }
    if (this.fx.length) this.fx = this.fx.filter((p) => p.life < p.max && p.z > -0.2);
  }
}
