export type Lang = 'pt' | 'en';

export interface L {
  pt: string;
  en: string;
}

export const L = (pt: string, en: string): L => ({ pt, en });

export const tr = (text: L | string, lang: Lang): string =>
  typeof text === 'string' ? text : text[lang];

export interface Vec {
  x: number;
  y: number;
}

export const P = (x: number, y: number): Vec => ({ x, y });

export type Hat = 'none' | 'cap' | 'chef' | 'tall' | 'bandana' | 'helmet' | 'beanie' | 'visor';

export interface Look {
  skin: string;
  hair: string;
  shirt: string;
  pants: string;
  apron?: string;
  hat?: Hat;
  hatColor?: string;
  /** 1 = adult; children are ~0.75. */
  size?: number;
}

export type Anim = 'idle' | 'walk' | 'work' | 'point' | 'hand' | 'sleep' | 'panic' | 'eat' | 'talk' | 'count';

export type CarryKind =
  | 'ticket'
  | 'tray'
  | 'bag'
  | 'basket'
  | 'burger'
  | 'fries'
  | 'shake'
  | 'dessert'
  | 'box'
  | 'book'
  | 'chalk'
  | 'coins'
  | 'key'
  | 'plate'
  | 'card'
  | 'envelope'
  | 'cup'
  | 'cloth'
  | 'clipboard'
  | 'bread'
  | 'meat'
  | 'phone';

export interface Carry {
  kind: CarryKind;
  color?: string;
  /** Short diegetic label (e.g. ticket number). */
  label?: string;
}

export interface Bubble {
  /** Diegetic speech, localized. */
  text?: L;
  /** Emoji shown in a thought bubble. */
  emoji?: string;
  until: number;
}

export type Tone = 'info' | 'good' | 'warn' | 'bad';

export interface Beat {
  id: number;
  key: string;
  t: number;
  tone: Tone;
  kitchen: L;
  system: L;
}

export interface Stat {
  label: L;
  value: number | string | L;
  tone?: Tone;
}

export interface Particle {
  kind: 'smoke' | 'steam' | 'spark' | 'heart' | 'coin' | 'drop' | 'chalk' | 'zap' | 'note';
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  max: number;
  size: number;
}

export type PropKind =
  | 'room'
  | 'ground'
  | 'floorMark'
  | 'counter'
  | 'register'
  | 'griddle'
  | 'fryer'
  | 'board'
  | 'estufa'
  | 'rail'
  | 'baskets'
  | 'chalk'
  | 'sign'
  | 'bell'
  | 'phone'
  | 'wire'
  | 'fridge'
  | 'truck'
  | 'shake'
  | 'nail'
  | 'table'
  | 'chair'
  | 'plant'
  | 'crate'
  | 'shelf'
  | 'book'
  | 'panel'
  | 'basket'
  | 'chute'
  | 'cone'
  | 'pegboard'
  | 'cards'
  | 'hourglass'
  | 'stamp'
  | 'spike'
  | 'roll'
  | 'roundTable'
  | 'hook'
  | 'cardMachine'
  | 'walkin'
  | 'door'
  | 'pass'
  | 'lamp'
  | 'press'
  | 'speaker'
  | 'sundae'
  | 'oven'
  | 'tray'
  | 'drawer'
  | 'ring'
  | 'moto'
  | 'tree'
  | 'bench'
  | 'safe'
  | 'emoji'
  | 'rope'
  | 'arrow'
  | 'bar';

/**
 * A physical object in the restaurant. Scenarios mutate the extra fields
 * (slots, tickets, state…) and the renderer reads them every frame.
 */
export interface Prop {
  kind: PropKind;
  x: number;
  y: number;
  w?: number;
  d?: number;
  /** Height above the floor where the object rests (e.g. 0.9 on a counter). */
  z?: number;
  hidden?: boolean;
  // Scenario-owned state; the renderer documents which fields each kind reads.
  [field: string]: any;
}

export interface Ticket {
  n?: number;
  color?: string;
  stained?: boolean;
  tries?: number;
  done?: boolean;
}

export interface ModeDef {
  id: string;
  label: L;
  /** What the floor plan shows in this mode, in restaurant words. */
  kitchen: L;
  /** The distributed-systems reading of the same floor plan. */
  system: L;
}

export interface ActionDef {
  id: string;
  label: L;
  icon?: string;
  /** Limit the button to some modes. */
  modes?: string[];
}

export type GroupId = 'escala' | 'porta' | 'cozinha' | 'estufa' | 'pedidos' | 'equipe' | 'estoque' | 'gerencia';

export interface Runtime {
  tick(dt: number): void;
  act?(id: string): void;
}

export interface ScenarioDef {
  id: string;
  group: GroupId;
  icon: string;
  title: L;
  /** Keys from `simulatorRegistry` (plus route-only simulators) demonstrated here. */
  simulators: string[];
  /** Technical terms this floor plan teaches, shown only in the side panel. */
  concepts: string[];
  size: { w: number; h: number };
  modes: ModeDef[];
  actions?: ActionDef[];
  build(world: import('./world').World, mode: string): Runtime;
}

/** "1 order" / "3 orders": a count with the right singular or plural noun. */
export const qty = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
