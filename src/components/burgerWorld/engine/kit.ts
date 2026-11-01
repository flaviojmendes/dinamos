import type { L, Look, Prop, Vec } from './types';
import { P } from './types';
import { Actor, go, run, World } from './world';

export const COLORS = {
  red: '#d6453d',
  ketchup: '#c0392b',
  mustard: '#e8b931',
  lettuce: '#5fae57',
  mint: '#6ee7c8',
  blue: '#3f7cc4',
  navy: '#2a3f66',
  purple: '#8e5cc4',
  orange: '#e8833a',
  pink: '#f23d7f',
  teal: '#2fa59a',
  brown: '#8a5a33',
  wood: '#b57b48',
  steel: '#c9d1da',
  white: '#f4f1ea',
  black: '#2b2b30',
  gray: '#8d939c',
} as const;

/** Group colours used for shirts, wristbands and table tickets. */
export const GROUP = [COLORS.blue, COLORS.lettuce, COLORS.orange, COLORS.purple, COLORS.teal, COLORS.pink];

const SKINS = ['#f3cfb3', '#e5b48f', '#c98d66', '#9b6644', '#6b4229', '#f7dcc6'];
const HAIR = ['#2b1d14', '#5a3a22', '#8a5a2b', '#d9b26f', '#1b1b1b', '#a0522d', '#c9c9c9'];
const SHIRTS = ['#3f7cc4', '#5fae57', '#e8833a', '#8e5cc4', '#2fa59a', '#e05d8a', '#e8b931', '#6d7a8c', '#a9573a', '#40a3d8'];
const PANTS = ['#2f3a4f', '#3b3b44', '#5b4632', '#27486b', '#4a4a52'];

export type StaffRole =
  | 'ze'
  | 'chef'
  | 'cook'
  | 'fryer'
  | 'cashier'
  | 'host'
  | 'manager'
  | 'runner'
  | 'moto'
  | 'barman'
  | 'baker'
  | 'stock'
  | 'advisor'
  | 'guard'
  | 'waiter';

export function staffLook(role: StaffRole, w: World): Look {
  const skin = w.pick(SKINS);
  const hair = w.pick(HAIR);
  switch (role) {
    case 'ze':
      return { skin, hair: '#4a4a4a', shirt: '#d6453d', pants: '#2f3a4f', apron: '#f4f1ea', hat: 'cap', hatColor: '#d6453d' };
    case 'chef':
      return { skin, hair, shirt: '#f4f1ea', pants: '#2b2b30', apron: '#f4f1ea', hat: 'chef', hatColor: '#ffffff' };
    case 'cook':
      return { skin, hair, shirt: '#f4f1ea', pants: '#3b3b44', apron: '#e9e4d8', hat: 'cap', hatColor: '#d6453d' };
    case 'fryer':
      return { skin, hair, shirt: '#f4f1ea', pants: '#3b3b44', apron: '#e8b931', hat: 'bandana', hatColor: '#e8b931' };
    case 'cashier':
      return { skin, hair, shirt: '#d6453d', pants: '#2f3a4f', hat: 'visor', hatColor: '#e8b931' };
    case 'host':
      return { skin, hair, shirt: '#2b2b30', pants: '#2b2b30', apron: undefined, hat: 'none' };
    case 'manager':
      return { skin, hair, shirt: '#3f7cc4', pants: '#2b2b30', hat: 'none' };
    case 'runner':
      return { skin, hair, shirt: '#e8b931', pants: '#3b3b44', hat: 'cap', hatColor: '#2b2b30' };
    case 'moto':
      return { skin, hair, shirt: '#2fa59a', pants: '#2b2b30', hat: 'helmet', hatColor: '#e05d8a' };
    case 'barman':
      return { skin, hair, shirt: '#8e5cc4', pants: '#2b2b30', apron: '#2b2b30', hat: 'none' };
    case 'baker':
      return { skin, hair, shirt: '#f4f1ea', pants: '#8a5a33', apron: '#c98d66', hat: 'beanie', hatColor: '#f4f1ea' };
    case 'stock':
      return { skin, hair, shirt: '#5b6b3a', pants: '#3b3b44', apron: '#8a5a33', hat: 'cap', hatColor: '#5b6b3a' };
    case 'advisor':
      return { skin, hair, shirt: '#2a3f66', pants: '#3b3b44', apron: '#e8b931', hat: 'none' };
    case 'guard':
      return { skin, hair, shirt: '#2b2b30', pants: '#2b2b30', hat: 'cap', hatColor: '#2b2b30' };
    case 'waiter':
      return { skin, hair, shirt: '#f4f1ea', pants: '#2b2b30', apron: '#2b2b30', hat: 'none' };
  }
}

export function customerLook(w: World, shirt?: string, kid = false): Look {
  return {
    skin: w.pick(SKINS),
    hair: w.pick(HAIR),
    shirt: shirt ?? w.pick(SHIRTS),
    pants: w.pick(PANTS),
    hat: w.chance(0.15) ? 'beanie' : 'none',
    hatColor: w.pick(SHIRTS),
    size: kid ? 0.72 : 0.94 + w.random() * 0.1,
  };
}

export function staff(w: World, role: StaffRole, at: Vec, speed = 2.6): Actor {
  return w.spawn(role, staffLook(role, w), at, speed);
}

export interface ShopOptions {
  room?: { x: number; y: number; w: number; d: number };
  doorX?: number;
  sign?: L;
  floor?: 'checker' | 'tile' | 'wood' | 'kitchen';
  wall?: string;
  /** Windows on the back (north) wall, as x offsets. */
  windows?: number[];
  street?: boolean;
}

export interface Shop {
  room: { x: number; y: number; w: number; d: number };
  roomProp: Prop;
  door: Vec;
  inside: Vec;
  walk: number;
  left: Vec;
  right: Vec;
  /** Spawn a customer on the sidewalk, already heading to the door. */
  customer(opts?: { shirt?: string; kid?: boolean; side?: 'l' | 'r' }): Actor;
  /** Send a customer back out to the street and remove them. */
  out(a: Actor, via?: Vec[]): void;
}

export function shop(w: World, opts: ShopOptions = {}): Shop {
  const room = opts.room ?? { x: 1, y: 1, w: 14, d: 8 };
  const front = room.y + room.d;
  const doorX = opts.doorX ?? room.x + room.w / 2;
  const walkY = front + 0.8;
  const { w: W, h: H } = w.size;
  w.add({ kind: 'ground', x: 0, y: front, w: W, d: 1.6, style: 'sidewalk' });
  if (opts.street !== false && H - front - 1.6 > 0.2) {
    w.add({ kind: 'ground', x: 0, y: front + 1.6, w: W, d: H - front - 1.6, style: 'street' });
  }
  const roomProp = w.add({
    kind: 'room',
    ...room,
    floor: opts.floor ?? 'checker',
    wall: opts.wall ?? '#e9dcc3',
    sign: opts.sign,
    windows: opts.windows ?? [],
    door: doorX,
    lights: true,
  });
  w.add({ kind: 'floorMark', x: doorX - 0.5, y: front - 0.6, w: 1, d: 0.6, style: 'mat' });
  const door = P(doorX, walkY);
  const inside = P(doorX, front - 0.4);
  const left = P(-0.6, walkY);
  const right = P(W + 0.6, walkY);
  return {
    room,
    roomProp,
    door,
    inside,
    walk: walkY,
    left,
    right,
    customer(o = {}) {
      const side = o.side ?? (w.chance(0.5) ? 'l' : 'r');
      const from = side === 'l' ? left : right;
      const a = w.spawn('customer', customerLook(w, o.shirt, o.kid), P(from.x, from.y + (w.random() - 0.5) * 0.4), 1.9 + w.random() * 0.5);
      return a;
    },
    out(a, via = []) {
      const side = a.x < doorX ? left : right;
      a.now(go(...via, inside, door, side), run(() => (a.gone = true)));
    },
  };
}

/** Make a customer show impatience after `limit` seconds of waiting. */
export function patience(w: World, a: Actor, limit: number, dt: number): boolean {
  a.data.waited = (a.data.waited ?? 0) + dt;
  if (a.data.waited > limit && a.mood !== 'angry') {
    a.mood = 'angry';
    a.think(w.pick(['😤', '😠', '⌛']), 2.5);
  }
  return a.data.waited > limit;
}

/** Salon tables where served customers sit down and eat before leaving. */
export class Seating {
  private taken = new Set<number>();
  readonly seats: Vec[] = [];

  constructor(private w: World, tables: Vec[], color = COLORS.red) {
    for (const t of tables) {
      w.add({ kind: 'table', x: t.x, y: t.y, color });
      w.add({ kind: 'chair', x: t.x - 0.75, y: t.y, color });
      w.add({ kind: 'chair', x: t.x + 0.75, y: t.y, color });
      this.seats.push(P(t.x - 0.35, t.y + 0.5), P(t.x + 1.35, t.y + 0.5));
    }
  }

  /** Walk to a free seat, eat for a while, then go back out through the shop door. Returns false when full. */
  dine(a: Actor, shopRef: Shop, secs = 6): boolean {
    const i = this.seats.findIndex((_, k) => !this.taken.has(k));
    if (i < 0) return false;
    this.taken.add(i);
    const seat = this.seats[i];
    a.now(
      go(P(seat.x, seat.y + 0.6), seat),
      run(() => {
        a.drop();
        a.mood = 'happy';
      }),
      { k: 'wait', t: secs * (0.7 + this.w.random() * 0.6), anim: 'eat' },
      run(() => {
        this.taken.delete(i);
        shopRef.out(a, [P(seat.x, seat.y + 0.7)]);
      }),
    );
    return true;
  }
}

export function counterRow(w: World, x: number, y: number, len: number, along: 'x' | 'y' = 'x', color = 'steel', h = 0.9): Prop {
  return w.add({ kind: 'counter', x, y, w: along === 'x' ? len : 1, d: along === 'y' ? len : 1, h, color });
}
