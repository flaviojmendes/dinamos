import type { CarryKind, L, Lang, Particle, Prop, Ticket } from './types';
import { tr } from './types';
import type { Actor, World } from './world';

/** Half tile width / height and pixels per unit of height, in base (unscaled) pixels. */
export const HW = 32;
export const HH = 16;
export const ZS = 34;
const WALL_H = 2.4;

type Ctx = CanvasRenderingContext2D;
type Pt = [number, number];

export const iso = (x: number, y: number, z = 0): Pt => [(x - y) * HW, (x + y) * HH - z * ZS];

export interface Camera {
  scale: number;
  ox: number;
  oy: number;
}

export interface Bounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/**
 * Screen-space extent of what is worth framing: buildings, sidewalks and furniture.
 * Streets and lawns at the edge of the grid may be cropped so people read larger.
 */
export function sceneBounds(world: World): Bounds {
  const grid: Bounds = {
    minX: -world.size.h * HW,
    maxX: world.size.w * HW,
    minY: 0,
    maxY: (world.size.w + world.size.h) * HH,
  };
  const b: Bounds = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
  const add = (x: number, y: number) => {
    const X = (x - y) * HW;
    const Y = (x + y) * HH;
    b.minX = Math.min(b.minX, X);
    b.maxX = Math.max(b.maxX, X);
    b.minY = Math.min(b.minY, Y);
    b.maxY = Math.max(b.maxY, Y);
  };
  for (const p of world.props) {
    if (p.kind === 'ground' && (p.style === 'street' || p.style === 'grass')) continue;
    if (p.kind === 'ring') {
      add(p.cx - p.r, p.cy - p.r);
      add(p.cx + p.r, p.cy + p.r);
      add(p.cx + p.r, p.cy - p.r);
      add(p.cx - p.r, p.cy + p.r);
      continue;
    }
    const w = p.w ?? 1;
    const d = p.d ?? 1;
    add(p.x, p.y);
    add(p.x + w, p.y);
    add(p.x, p.y + d);
    add(p.x + w, p.y + d);
    if (typeof p.x2 === 'number' && typeof p.y2 === 'number') add(p.x2, p.y2);
  }
  if (!Number.isFinite(b.minX)) return grid;
  const pad = HW * 0.9;
  return {
    minX: Math.max(grid.minX, b.minX - pad),
    maxX: Math.min(grid.maxX, b.maxX + pad),
    minY: Math.max(grid.minY, b.minY),
    maxY: Math.min(grid.maxY, b.maxY + HH * 1.5),
  };
}

export function fitCamera(size: { w: number; h: number }, cw: number, ch: number, frame?: Bounds): Camera {
  const minX = (frame ? frame.minX : -size.h * HW) - 8;
  const maxX = (frame ? frame.maxX : size.w * HW) + 8;
  const minY = (frame ? frame.minY : 0) - WALL_H * ZS - 22;
  const maxY = (frame ? frame.maxY : (size.w + size.h) * HH) + 6;
  const scale = Math.min(cw / (maxX - minX), ch / (maxY - minY));
  return {
    scale,
    ox: (cw - (maxX - minX) * scale) / 2 - minX * scale,
    oy: (ch - (maxY - minY) * scale) / 2 - minY * scale,
  };
}

/** Convert a canvas pixel back to floor tile coordinates. */
export function unproject(cam: Camera, px: number, py: number): { x: number; y: number } {
  const X = (px - cam.ox) / cam.scale;
  const Y = (py - cam.oy) / cam.scale;
  return { x: (X / HW + Y / HH) / 2, y: (Y / HH - X / HW) / 2 };
}

// ---------------------------------------------------------------- colour utils
const hexCache = new Map<string, [number, number, number]>();
function rgb(hex: string): [number, number, number] {
  let c = hexCache.get(hex);
  if (!c) {
    const h = hex.replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map((s) => s + s).join('') : h, 16);
    c = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    hexCache.set(hex, c);
  }
  return c;
}
export function shade(hex: string, amt: number): string {
  if (!hex.startsWith('#')) return hex;
  const [r, g, b] = rgb(hex);
  const t = amt < 0 ? 0 : 255;
  const p = Math.abs(amt);
  return `rgb(${Math.round(r + (t - r) * p)},${Math.round(g + (t - g) * p)},${Math.round(b + (t - b) * p)})`;
}
const alpha = (hex: string, a: number) => {
  const [r, g, b] = rgb(hex);
  return `rgba(${r},${g},${b},${a})`;
};

const MATERIAL: Record<string, string> = {
  steel: '#c3ccd6',
  wood: '#b57b48',
  red: '#c8433b',
  white: '#ece8df',
  dark: '#4a4d57',
  brick: '#a6543c',
  green: '#4f8a5b',
  blue: '#3f6fb0',
};
const mat = (c?: string) => (c && MATERIAL[c]) || c || MATERIAL.steel;

// ---------------------------------------------------------------- primitives
function poly(ctx: Ctx, pts: Pt[], fill?: string, stroke?: string, lw = 0.7) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
}

function box(ctx: Ctx, x: number, y: number, z: number, w: number, d: number, h: number, color: string, opts: { top?: string; edge?: string; alpha?: number } = {}) {
  const e = opts.edge ?? 'rgba(20,16,12,0.28)';
  if (opts.alpha !== undefined) ctx.globalAlpha = opts.alpha;
  poly(ctx, [iso(x, y + d, z), iso(x + w, y + d, z), iso(x + w, y + d, z + h), iso(x, y + d, z + h)], shade(color, -0.1), e);
  poly(ctx, [iso(x + w, y, z), iso(x + w, y + d, z), iso(x + w, y + d, z + h), iso(x + w, y, z + h)], shade(color, -0.26), e);
  poly(ctx, [iso(x, y, z + h), iso(x + w, y, z + h), iso(x + w, y + d, z + h), iso(x, y + d, z + h)], opts.top ?? shade(color, 0.1), e);
  if (opts.alpha !== undefined) ctx.globalAlpha = 1;
}

function topQuad(x: number, y: number, z: number, w: number, d: number): Pt[] {
  return [iso(x, y, z), iso(x + w, y, z), iso(x + w, y + d, z), iso(x, y + d, z)];
}

function ellipse(ctx: Ctx, x: number, y: number, z: number, rx: number, fill: string, stroke?: string) {
  const [X, Y] = iso(x, y, z);
  ctx.beginPath();
  ctx.ellipse(X, Y, rx * HW, rx * HH, 0, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 0.7;
    ctx.stroke();
  }
}

function cylinder(ctx: Ctx, x: number, y: number, z: number, r: number, h: number, color: string, top?: string) {
  const [X, Y0] = iso(x, y, z);
  const Y1 = Y0 - h * ZS;
  const rx = r * HW;
  const ry = r * HH;
  ctx.fillStyle = shade(color, -0.18);
  ctx.beginPath();
  ctx.ellipse(X, Y0, rx, ry, 0, 0, Math.PI);
  ctx.lineTo(X - rx, Y1);
  ctx.ellipse(X, Y1, rx, ry, 0, Math.PI, 0, true);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(20,16,12,0.25)';
  ctx.lineWidth = 0.6;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(X, Y1, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = top ?? shade(color, 0.12);
  ctx.fill();
  ctx.stroke();
}

/** Rectangle standing on a vertical plane: face 'x' runs along the x axis (north wall), 'y' along y (west wall). */
function plane(x: number, y: number, z: number, len: number, h: number, face: 'x' | 'y'): Pt[] {
  return face === 'x'
    ? [iso(x, y, z), iso(x + len, y, z), iso(x + len, y, z + h), iso(x, y, z + h)]
    : [iso(x, y, z), iso(x, y + len, z), iso(x, y + len, z + h), iso(x, y, z + h)];
}

/** Draw on a vertical plane with local coords: u along the face (px), v downward (px), origin at the top-left. */
function onPlane(ctx: Ctx, x: number, y: number, zTop: number, face: 'x' | 'y', draw: () => void) {
  const [X, Y] = iso(x, y, zTop);
  ctx.save();
  ctx.translate(X, Y);
  ctx.transform(1, face === 'x' ? 0.5 : -0.5, 0, 1, 0, 0);
  draw();
  ctx.restore();
}

const FONT = '"Hanken Grotesk", system-ui, sans-serif';
const HAND = 'Kalam, "Comic Sans MS", "Bradley Hand", cursive';

function text(ctx: Ctx, s: string, X: number, Y: number, size: number, color: string, opts: { align?: CanvasTextAlign; weight?: number; font?: string; max?: number } = {}) {
  ctx.font = `${opts.weight ?? 600} ${size}px ${opts.font ?? FONT}`;
  ctx.textAlign = opts.align ?? 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  if (opts.max) ctx.fillText(s, X, Y, opts.max);
  else ctx.fillText(s, X, Y);
}

function rrect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number, fill?: string, stroke?: string, lw = 0.8) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
}

// ---------------------------------------------------------------- small items
const DONENESS = ['#d77a6c', '#b4644a', '#7c4a2c', '#4a2c1a', '#1c1310'];
export function pattyColor(c: number): string {
  const i = Math.max(0, Math.min(DONENESS.length - 1, Math.floor(c * 2.6)));
  return DONENESS[i];
}

export function drawItem(ctx: Ctx, kind: CarryKind | string, X: number, Y: number, color?: string, label?: string) {
  switch (kind) {
    case 'ticket':
    case 'card':
      rrect(ctx, X - 4, Y - 6, 8, 10, 1, '#fbfaf5', 'rgba(0,0,0,0.35)');
      ctx.fillStyle = color ?? '#d6453d';
      ctx.fillRect(X - 4, Y - 6, 8, 2.4);
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(X - 2.6, Y - 1.6, 5.2, 0.8);
      ctx.fillRect(X - 2.6, Y + 0.6, 4, 0.8);
      if (label) text(ctx, label, X, Y + 9, 6, '#fff', { weight: 800 });
      break;
    case 'envelope':
      rrect(ctx, X - 6, Y - 4, 12, 8, 1, '#f3ead2', 'rgba(0,0,0,0.35)');
      ctx.beginPath();
      ctx.moveTo(X - 6, Y - 4);
      ctx.lineTo(X, Y + 0.5);
      ctx.lineTo(X + 6, Y - 4);
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(X, Y + 0.8, 2, 0, Math.PI * 2);
      ctx.fillStyle = color ?? '#b5302a';
      ctx.fill();
      break;
    case 'tray':
      rrect(ctx, X - 8, Y - 2, 16, 4, 1.5, color ?? '#c8433b', 'rgba(0,0,0,0.3)');
      drawItem(ctx, 'burger', X - 3, Y - 5);
      drawItem(ctx, 'fries', X + 4, Y - 5);
      break;
    case 'bag':
      rrect(ctx, X - 5, Y - 7, 10, 11, 1, color ?? '#b98a55', 'rgba(0,0,0,0.3)');
      ctx.fillStyle = '#d6453d';
      ctx.fillRect(X - 5, Y - 3, 10, 2);
      break;
    case 'basket':
      ctx.fillStyle = color ?? '#d6453d';
      ctx.beginPath();
      ctx.moveTo(X - 7, Y - 3);
      ctx.lineTo(X + 7, Y - 3);
      ctx.lineTo(X + 5, Y + 3);
      ctx.lineTo(X - 5, Y + 3);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.3)';
      ctx.stroke();
      if (label) drawItem(ctx, 'ticket', X, Y - 6, undefined);
      break;
    case 'burger':
      ctx.fillStyle = '#d99a4a';
      ctx.beginPath();
      ctx.ellipse(X, Y - 2, 5, 3, 0, Math.PI, 0);
      ctx.fill();
      ctx.fillStyle = '#6fbf5a';
      ctx.fillRect(X - 5, Y - 2, 10, 1.2);
      ctx.fillStyle = color ?? '#6b3d22';
      ctx.fillRect(X - 5, Y - 0.8, 10, 1.8);
      ctx.fillStyle = '#d99a4a';
      ctx.fillRect(X - 5, Y + 1, 10, 1.6);
      break;
    case 'meat':
      ctx.beginPath();
      ctx.ellipse(X, Y, 5, 2.6, 0, 0, Math.PI * 2);
      ctx.fillStyle = color ?? '#c96b5b';
      ctx.fill();
      break;
    case 'bread':
      ctx.beginPath();
      ctx.ellipse(X, Y, 6, 3.4, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#d6a05a';
      ctx.fill();
      ctx.strokeStyle = 'rgba(80,40,10,0.4)';
      ctx.stroke();
      break;
    case 'fries':
      ctx.fillStyle = '#f1c24b';
      for (let i = -2; i <= 2; i++) ctx.fillRect(X + i * 1.6 - 0.6, Y - 6 + Math.abs(i), 1.2, 4);
      ctx.fillStyle = color ?? '#d6453d';
      ctx.fillRect(X - 4, Y - 2, 8, 5);
      break;
    case 'shake':
    case 'cup':
      ctx.fillStyle = color ?? (kind === 'shake' ? '#f5b8c9' : '#f4f1ea');
      ctx.beginPath();
      ctx.moveTo(X - 3.6, Y - 6);
      ctx.lineTo(X + 3.6, Y - 6);
      ctx.lineTo(X + 2.6, Y + 4);
      ctx.lineTo(X - 2.6, Y + 4);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.3)';
      ctx.stroke();
      if (kind === 'shake') {
        ctx.fillStyle = '#d6453d';
        ctx.fillRect(X + 0.5, Y - 10, 1, 5);
      }
      break;
    case 'dessert':
      ctx.fillStyle = '#e8c27a';
      ctx.beginPath();
      ctx.ellipse(X, Y + 1, 5, 2.4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = color ?? '#6b3d22';
      ctx.fillRect(X - 4, Y - 3, 8, 4);
      break;
    case 'box':
      rrect(ctx, X - 6, Y - 5, 12, 9, 1, color ?? '#c9a36a', 'rgba(0,0,0,0.35)');
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.fillRect(X - 6, Y - 2, 12, 1.2);
      if (label) text(ctx, label, X, Y + 0.5, 6, '#3a2a18', { weight: 800 });
      break;
    case 'book':
    case 'clipboard':
      rrect(ctx, X - 5, Y - 6, 10, 12, 1, color ?? (kind === 'book' ? '#7a3b2e' : '#b57b48'), 'rgba(0,0,0,0.35)');
      ctx.fillStyle = '#f4efe2';
      ctx.fillRect(X - 3.5, Y - 4, 7, kind === 'book' ? 1.4 : 8);
      if (label) text(ctx, label, X, Y + 2, 6, kind === 'book' ? '#f4efe2' : '#3a2a18', { weight: 800 });
      break;
    case 'chalk':
      ctx.fillStyle = '#f4f4f0';
      ctx.fillRect(X - 1, Y - 4, 2, 6);
      break;
    case 'coins':
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.ellipse(X - 2 + i * 2, Y - i, 2.4, 1.2, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#e8c04a';
        ctx.fill();
        ctx.strokeStyle = '#9a7a20';
        ctx.stroke();
      }
      break;
    case 'key':
      ctx.strokeStyle = color ?? '#d9b44a';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(X - 3, Y, 2.2, 0, Math.PI * 2);
      ctx.moveTo(X - 0.8, Y);
      ctx.lineTo(X + 5, Y);
      ctx.moveTo(X + 3, Y);
      ctx.lineTo(X + 3, Y + 2);
      ctx.stroke();
      if (label) text(ctx, label, X + 1, Y - 5, 6, '#fff', { weight: 800 });
      break;
    case 'plate':
      ctx.beginPath();
      ctx.ellipse(X, Y, 6, 3, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#f7f5f0';
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.3)';
      ctx.stroke();
      if (color) drawItem(ctx, 'burger', X, Y - 2, color);
      break;
    case 'cloth':
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(X - 6, Y - 3);
      ctx.quadraticCurveTo(X, Y - 6, X + 6, Y - 3);
      ctx.lineTo(X + 5, Y + 4);
      ctx.lineTo(X - 5, Y + 4);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.25)';
      ctx.stroke();
      break;
    case 'phone':
      rrect(ctx, X - 2, Y - 6, 4, 12, 2, color ?? '#2b2b30');
      break;
  }
}

function ticketOn(ctx: Ctx, X: number, Y: number, t: Ticket, s = 1) {
  ctx.save();
  ctx.translate(X, Y);
  ctx.scale(s, s);
  rrect(ctx, -3.4, 0, 6.8, 9, 0.8, t.done ? '#e2f2df' : '#fbfaf5', 'rgba(0,0,0,0.35)', 0.5);
  ctx.fillStyle = t.color ?? '#d6453d';
  ctx.fillRect(-3.4, 0, 6.8, 2);
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.fillRect(-2.2, 3.6, 4.4, 0.7);
  ctx.fillRect(-2.2, 5.2, 3.2, 0.7);
  if (t.stained) {
    ctx.fillStyle = 'rgba(140,90,30,0.55)';
    ctx.beginPath();
    ctx.ellipse(0.6, 5.6, 2.8, 2.2, 0.4, 0, Math.PI * 2);
    ctx.fill();
  }
  if (t.n !== undefined) text(ctx, String(t.n), 0, 7.3, 3.6, '#222', { weight: 800 });
  ctx.restore();
}

// ---------------------------------------------------------------- room & ground
function drawRoom(ctx: Ctx, p: Prop, lang: Lang) {
  const { x, y } = p;
  const w = p.w ?? 1;
  const d = p.d ?? 1;
  const floor: string = p.floor ?? 'checker';
  const palettes: Record<string, [string, string]> = {
    checker: ['#efe8da', '#3b3e48'],
    kitchen: ['#d3c3ad', '#c4b298'],
    tile: ['#dfe3e6', '#d2d7db'],
    wood: ['#b98656', '#ad7b4c'],
    stone: ['#c9c4bb', '#bdb7ad'],
  };
  const [c1, c2] = palettes[floor] ?? palettes.checker;
  for (let i = 0; i < w; i++) {
    for (let j = 0; j < d; j++) {
      const odd = (Math.floor(x + i) + Math.floor(y + j)) % 2 === 0;
      poly(ctx, topQuad(x + i, y + j, 0, 1, 1), odd ? c1 : c2, floor === 'checker' ? undefined : 'rgba(0,0,0,0.06)');
    }
  }
  // kitchen zones painted on the floor (e.g. tile behind counters)
  if (p.zones) {
    for (const z of p.zones as { x: number; y: number; w: number; d: number; floor: string }[]) {
      const [a, b] = palettes[z.floor] ?? palettes.kitchen;
      for (let i = 0; i < z.w; i++) for (let j = 0; j < z.d; j++) poly(ctx, topQuad(z.x + i, z.y + j, 0.001, 1, 1), (i + j) % 2 ? a : b, 'rgba(0,0,0,0.05)');
    }
  }
  const wallC: string = p.wall ?? '#e9dcc3';
  const walls: string = p.walls ?? 'nw';
  const H = p.wallH ?? WALL_H;
  if (walls.includes('w')) {
    poly(ctx, plane(x, y, 0, d, H, 'y'), shade(wallC, -0.08), 'rgba(0,0,0,0.2)');
    poly(ctx, plane(x, y, 0, d, 0.75, 'y'), '#b9473e');
    for (let j = 0; j < d * 3; j++) {
      const cell = plane(x, y + j / 3, 0.75 - 0.12, 1 / 3, 0.12, 'y');
      poly(ctx, cell, j % 2 ? '#f2ede4' : '#2f3036');
    }
    poly(ctx, [iso(x, y, H), iso(x, y + d, H), iso(x - 0.12, y + d, H), iso(x - 0.12, y, H)], shade(wallC, -0.4));
  }
  if (walls.includes('n')) {
    poly(ctx, plane(x, y, 0, w, H, 'x'), wallC, 'rgba(0,0,0,0.2)');
    poly(ctx, plane(x, y, 0, w, 0.75, 'x'), '#c8574d');
    for (let i = 0; i < w * 3; i++) {
      poly(ctx, plane(x + i / 3, y, 0.75 - 0.12, 1 / 3, 0.12, 'x'), i % 2 ? '#f2ede4' : '#2f3036');
    }
    poly(ctx, [iso(x, y, H), iso(x + w, y, H), iso(x + w, y - 0.12, H), iso(x, y - 0.12, H)], shade(wallC, -0.4));
    for (const off of (p.windows ?? []) as number[]) {
      const pts = plane(x + off, y, 1.05, 1.3, 0.9, 'x');
      poly(ctx, pts, '#9fc7de', '#6b4b2e', 2);
      const mid = plane(x + off + 0.65, y, 1.05, 0.02, 0.9, 'x');
      poly(ctx, mid, '#6b4b2e');
      poly(ctx, plane(x + off - 0.05, y, 0.98, 1.4, 0.08, 'x'), '#6b4b2e');
    }
    if (p.sign) {
      const len = Math.min(5, w - 1);
      const sx = x + (p.signX ?? w / 2 - len / 2);
      poly(ctx, plane(sx, y, 1.95, len, 0.38, 'x'), '#c8433b', '#7a2520', 1.2);
      onPlane(ctx, sx, y, 2.33, 'x', () => {
        text(ctx, tr(p.sign, lang), (len * HW * 2) / 2 / 1, 0.19 * ZS, 10, '#fff4dc', { weight: 800, font: '"Bricolage Grotesque", ' + FONT, max: len * HW * 1.7 });
      });
    }
  }
  if (p.lights === false) {
    poly(ctx, topQuad(x, y, 0.002, w, d), 'rgba(12,14,24,0.55)');
    if (walls.includes('n')) poly(ctx, plane(x, y, 0, w, H, 'x'), 'rgba(12,14,24,0.55)');
    if (walls.includes('w')) poly(ctx, plane(x, y, 0, d, H, 'y'), 'rgba(12,14,24,0.6)');
  }
}

function drawGround(ctx: Ctx, p: Prop) {
  const { x, y } = p;
  const w = p.w ?? 1;
  const d = p.d ?? 1;
  switch (p.style) {
    case 'street': {
      poly(ctx, topQuad(x, y, 0, w, d), '#4b4f58');
      for (let i = 0; i < w; i += 1.4) poly(ctx, topQuad(x + i, y + d / 2 - 0.04, 0.001, 0.7, 0.08), '#e8c24a');
      break;
    }
    case 'grass':
      poly(ctx, topQuad(x, y, 0, w, d), '#7fb069');
      break;
    case 'plaza':
      for (let i = 0; i < w; i++) for (let j = 0; j < d; j++) poly(ctx, topQuad(x + i, y + j, 0, 1, 1), (i + j) % 2 ? '#d9d2c3' : '#cfc7b6', 'rgba(0,0,0,0.05)');
      break;
    default: {
      poly(ctx, topQuad(x, y, 0, w, d), '#c9c6bf');
      for (let i = 0; i < w; i++) poly(ctx, topQuad(x + i, y, 0.001, 1, d), undefined, 'rgba(0,0,0,0.12)');
      poly(ctx, [iso(x, y + d, 0), iso(x + w, y + d, 0), iso(x + w, y + d, 0.08), iso(x, y + d, 0.08)], '#9f9b93');
    }
  }
}

function drawFloorMark(ctx: Ctx, p: Prop, lang: Lang) {
  const w = p.w ?? 1;
  const d = p.d ?? 1;
  if (p.style === 'mat') {
    poly(ctx, topQuad(p.x, p.y, 0.003, w, d), '#6b4b2e', 'rgba(0,0,0,0.3)');
    return;
  }
  if (p.style === 'tape') {
    poly(ctx, topQuad(p.x, p.y, 0.003, w, d), alpha(p.color ?? '#e8b931', 0.85));
    return;
  }
  poly(ctx, topQuad(p.x, p.y, 0.003, w, d), alpha(p.color ?? '#e8b931', 0.25), alpha(p.color ?? '#e8b931', 0.9), 1.2);
  if (p.label) {
    const [X, Y] = iso(p.x + w / 2, p.y + d / 2, 0);
    text(ctx, tr(p.label, lang), X, Y, 7, shade(p.color ?? '#e8b931', -0.45), { weight: 800 });
  }
}

function drawRing(ctx: Ctx, p: Prop) {
  const [X, Y] = iso(p.cx, p.cy, 0.004);
  ctx.beginPath();
  ctx.ellipse(X, Y, p.r * HW * 1.414, p.r * HH * 1.414, 0, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(232,185,49,0.85)';
  ctx.lineWidth = 3;
  ctx.setLineDash([6, 5]);
  ctx.stroke();
  ctx.setLineDash([]);
  for (const m of (p.marks ?? []) as { a: number; color: string; big?: boolean }[]) {
    const mx = X + Math.cos(m.a) * p.r * HW * 1.414;
    const my = Y + Math.sin(m.a) * p.r * HH * 1.414;
    ctx.beginPath();
    ctx.arc(mx, my, m.big ? 4.5 : 3, 0, Math.PI * 2);
    ctx.fillStyle = m.color;
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.4)';
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }
}

// ---------------------------------------------------------------- props
function drawProp(ctx: Ctx, p: Prop, lang: Lang, t: number, cell?: [number, number]) {
  const w = p.w ?? 1;
  const d = p.d ?? 1;
  const z = p.z ?? 0;
  const cx = p.x + w / 2;
  const cy = p.y + d / 2;
  switch (p.kind) {
    case 'counter':
    case 'bar': {
      const [i, j] = cell ?? [0, 0];
      const h = p.h ?? 0.9;
      const c = mat(p.color);
      box(ctx, p.x + i, p.y + j, 0, 1, 1, h, c, { top: p.color === 'wood' ? '#c99464' : p.color === 'red' ? '#ece8df' : '#e2e7ec' });
      if (p.color === 'red') {
        poly(ctx, [iso(p.x + i, p.y + j + 1, 0.55), iso(p.x + i + 1, p.y + j + 1, 0.55), iso(p.x + i + 1, p.y + j + 1, 0.62), iso(p.x + i, p.y + j + 1, 0.62)], '#e9e2d0');
      }
      if (p.kind === 'bar') {
        for (let k = 0; k < 3; k++) {
          const [X, Y] = iso(p.x + i + 0.25 + k * 0.25, p.y + j + 0.3, h);
          ctx.fillStyle = ['#3f7a4a', '#8a3b2e', '#c9a14a'][k];
          ctx.fillRect(X - 1.5, Y - 12, 3, 12);
          ctx.fillRect(X - 0.8, Y - 15, 1.6, 4);
        }
      }
      break;
    }
    case 'register': {
      const busy = p.busy;
      box(ctx, cx - 0.25, cy - 0.2, z, 0.5, 0.4, 0.22, '#3d4048');
      box(ctx, cx - 0.2, cy - 0.15, z + 0.22, 0.3, 0.25, 0.12, '#2a2c32', { top: busy ? '#6ee7c8' : '#7a8790' });
      if (p.open) box(ctx, cx - 0.22, cy + 0.2, z + 0.02, 0.44, 0.18, 0.06, '#c9b27a');
      if (p.label) {
        const [X, Y] = iso(cx, cy, z + 0.55);
        rrect(ctx, X - 10, Y - 5, 20, 10, 2, '#fff4dc', '#6b4b2e');
        text(ctx, String(p.label), X, Y, 7, '#6b2b20', { weight: 800 });
      }
      break;
    }
    case 'griddle': {
      const h = 0.9;
      box(ctx, p.x, p.y, 0, w, d, h, '#9aa4ae', { top: '#2b2b2f' });
      if (p.hot !== false) poly(ctx, topQuad(p.x + 0.06, p.y + 0.06, h + 0.001, w - 0.12, d - 0.12), undefined, 'rgba(255,120,40,0.65)', 1.4);
      const slots: { c: number }[] = p.patties ?? [];
      const n = Math.max(p.slots ?? slots.length, 1);
      const cols = Math.ceil(Math.sqrt(n * (w / d)));
      const rows = Math.ceil(n / cols);
      slots.forEach((pt, k) => {
        if (!pt) return;
        const px = p.x + ((k % cols) + 0.5) * (w / cols);
        const py = p.y + (Math.floor(k / cols) + 0.5) * (d / rows);
        ellipse(ctx, px, py, h + 0.03, 0.16, pattyColor(pt.c), 'rgba(0,0,0,0.35)');
        if (pt.c > 1.2) ellipse(ctx, px, py, h + 0.035, 0.1, 'rgba(0,0,0,0.6)');
      });
      break;
    }
    case 'press': {
      box(ctx, p.x, p.y, 0, w, d, 0.9, '#8f99a3', { top: '#2b2b2f' });
      const slots: (number | null)[] = p.slots ?? [];
      const n = slots.length || 1;
      slots.forEach((c, k) => {
        const px = p.x + ((k % (n / 2 || 1)) + 0.5) * (w / Math.max(1, n / 2));
        const py = p.y + (k < n / 2 ? 0.27 : 0.72) * d;
        poly(ctx, topQuad(px - 0.17, py - 0.17, 0.902, 0.34, 0.34), undefined, 'rgba(255,255,255,0.12)');
        if (c !== null && c !== undefined) ellipse(ctx, px, py, 0.93, 0.13, pattyColor(c), 'rgba(0,0,0,0.35)');
      });
      if (p.lid) box(ctx, p.x + 0.04, p.y + 0.04, 0.95, w - 0.08, d - 0.08, 0.14, '#b7c0ca');
      break;
    }
    case 'fryer': {
      box(ctx, p.x + 0.05, p.y + 0.05, 0, 0.9, 0.9, 0.9, '#a7b0ba', { top: '#5a5e66' });
      poly(ctx, topQuad(p.x + 0.15, p.y + 0.15, 0.905, 0.7, 0.7), p.cold ? '#8a7a4a' : '#d6a332');
      if (p.busy) {
        for (let k = 0; k < 4; k++) {
          const a = t * 5 + k * 1.7;
          const [X, Y] = iso(p.x + 0.3 + (k % 2) * 0.4, p.y + 0.3 + Math.floor(k / 2) * 0.4, 0.92);
          ctx.beginPath();
          ctx.arc(X + Math.sin(a) * 1.5, Y, 1.2 + (Math.sin(a * 2) + 1) * 0.6, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(255,240,190,0.8)';
          ctx.fill();
        }
        box(ctx, p.x + 0.3, p.y + 0.3, 0.86, 0.4, 0.4, 0.08, '#7f868f', { alpha: 0.9 });
      } else {
        box(ctx, p.x + 0.3, p.y + 0.3, 1.05, 0.4, 0.4, 0.1, '#8b939c');
      }
      break;
    }
    case 'board': {
      box(ctx, cx - 0.3, cy - 0.22, z, 0.6, 0.44, 0.05, '#c9935b');
      const [X, Y] = iso(cx, cy, z + 0.06);
      ctx.fillStyle = '#d64a3a';
      for (let k = 0; k < 3; k++) {
        ctx.beginPath();
        ctx.ellipse(X - 5 + k * 4, Y, 2.2, 1.2, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      if (p.busy) {
        ctx.fillStyle = '#d7dde3';
        ctx.fillRect(X + 4, Y - 6 - Math.abs(Math.sin(t * 12)) * 3, 1.2, 7);
      }
      break;
    }
    case 'estufa': {
      const h = 0.62;
      box(ctx, p.x + 0.05, p.y + 0.1, z, w - 0.1, d - 0.2, 0.1, '#7c848e');
      const slots: ({ fresh: number; color?: string } | null)[] = p.slots ?? [];
      const cols = p.cols ?? Math.ceil(slots.length / 2);
      const rows = Math.ceil(slots.length / cols);
      const inner = () => {
        slots.forEach((s, k) => {
          const col = k % cols;
          const row = Math.floor(k / cols);
          const sx = p.x + 0.15 + ((col + 0.5) * (w - 0.3)) / cols;
          const sy = p.y + 0.2 + ((row + 0.5) * (d - 0.4)) / rows;
          const sz = z + 0.12 + (rows - 1 - row) * 0.22;
          const [X, Y] = iso(sx, sy, sz);
          if (p.flash === k && Math.sin(t * 10) > 0) {
            ctx.fillStyle = 'rgba(255,255,255,0.5)';
            ctx.fillRect(X - 7, Y - 8, 14, 10);
          }
          if (!s) {
            ctx.strokeStyle = 'rgba(255,255,255,0.3)';
            ctx.strokeRect(X - 5, Y - 5, 10, 6);
            return;
          }
          const wilt = s.fresh < 0.25;
          rrect(ctx, X - 6, Y - 6 + (wilt ? 1.5 : 0), 12, wilt ? 5 : 7, 2, s.color ?? '#f0c75a', 'rgba(0,0,0,0.3)');
          ctx.fillStyle = 'rgba(0,0,0,0.2)';
          ctx.fillRect(X - 6, Y - 3, 12, 1);
          // freshness clock
          ctx.beginPath();
          ctx.moveTo(X + 7, Y - 7);
          ctx.arc(X + 7, Y - 7, 2.6, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0, s.fresh));
          ctx.closePath();
          ctx.fillStyle = s.fresh > 0.5 ? '#5fae57' : s.fresh > 0.25 ? '#e8b931' : '#d6453d';
          ctx.fill();
        });
      };
      // back glass
      poly(ctx, plane(p.x + 0.05, p.y + 0.1, z + 0.1, w - 0.1, h, 'x'), 'rgba(255,214,120,0.35)');
      inner();
      // glow + front glass
      poly(ctx, [iso(p.x + 0.05, p.y + d - 0.1, z + 0.1), iso(p.x + w - 0.05, p.y + d - 0.1, z + 0.1), iso(p.x + w - 0.05, p.y + d - 0.1, z + 0.1 + h), iso(p.x + 0.05, p.y + d - 0.1, z + 0.1 + h)], 'rgba(255,226,150,0.18)', 'rgba(120,90,40,0.6)');
      poly(ctx, [iso(p.x + w - 0.05, p.y + 0.1, z + 0.1), iso(p.x + w - 0.05, p.y + d - 0.1, z + 0.1), iso(p.x + w - 0.05, p.y + d - 0.1, z + 0.1 + h), iso(p.x + w - 0.05, p.y + 0.1, z + 0.1 + h)], 'rgba(255,226,150,0.12)', 'rgba(120,90,40,0.6)');
      poly(ctx, topQuad(p.x + 0.05, p.y + 0.1, z + 0.1 + h, w - 0.1, d - 0.2), '#d06a3d', 'rgba(0,0,0,0.3)');
      break;
    }
    case 'rail': {
      const face: 'x' | 'y' = p.face ?? 'x';
      const len = face === 'x' ? w : d;
      const zz = p.z ?? 1.55;
      const a = iso(p.x, p.y, zz);
      const b = face === 'x' ? iso(p.x + len, p.y, zz) : iso(p.x, p.y + len, zz);
      ctx.strokeStyle = '#aeb7c0';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
      ctx.strokeStyle = '#6f7983';
      ctx.lineWidth = 0.8;
      ctx.stroke();
      const tickets: Ticket[] = p.tickets ?? [];
      const max = p.max ?? Math.max(6, tickets.length);
      tickets.forEach((tk, k) => {
        const f = (k + 0.5) / max;
        ticketOn(ctx, a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f + 1, tk);
      });
      break;
    }
    case 'baskets': {
      const n: number = p.n ?? 0;
      const max: number = p.max ?? 10;
      const color = p.color ?? '#d6453d';
      for (let k = 0; k < max; k++) {
        const zz = z + k * 0.075;
        if (k < n) box(ctx, cx - 0.28, cy - 0.2, zz, 0.56, 0.4, 0.07, color, { top: shade(color, 0.15) });
        else if (k === max - 1) poly(ctx, topQuad(cx - 0.28, cy - 0.2, zz + 0.07, 0.56, 0.4), undefined, 'rgba(214,69,61,0.35)', 0.8);
      }
      break;
    }
    case 'chalk':
    case 'panel':
    case 'pegboard':
    case 'roll':
      drawBoard(ctx, p, lang, t);
      break;
    case 'sign': {
      if (p.up === false) break;
      const face: 'x' | 'y' = p.face ?? 'x';
      const len = p.len ?? 1.4;
      const zz = p.z ?? 1.5;
      const hh = p.h ?? 0.34;
      const col = p.color ?? '#b57b48';
      const [A] = [iso(p.x + (face === 'x' ? len * 0.15 : 0), p.y + (face === 'y' ? len * 0.15 : 0), zz + hh)];
      const [B] = [iso(p.x + (face === 'x' ? len * 0.85 : 0), p.y + (face === 'y' ? len * 0.85 : 0), zz + hh)];
      if (p.hang !== false) {
        ctx.strokeStyle = '#6b6b6b';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(A[0], A[1]);
        ctx.lineTo(A[0], A[1] - 10);
        ctx.moveTo(B[0], B[1]);
        ctx.lineTo(B[0], B[1] - 10);
        ctx.stroke();
      }
      poly(ctx, plane(p.x, p.y, zz, len, hh, face), col, shade(col, -0.45), 1.2);
      if (col === '#b57b48') {
        for (let k = 1; k < 3; k++) poly(ctx, plane(p.x, p.y, zz + (hh * k) / 3, len, 0.006, face), shade(col, -0.2));
      }
      onPlane(ctx, p.x, p.y, zz + hh, face, () => {
        text(ctx, tr(p.text, lang), len * HW, (hh * ZS) / 2 + (face === 'x' ? 0 : 0), p.size ?? 8, p.ink ?? '#fff6e0', { weight: 800, max: len * HW * 1.9 });
      });
      break;
    }
    case 'bell': {
      const [X, Y] = iso(cx, cy, z);
      ctx.fillStyle = '#5b5f68';
      ctx.fillRect(X - 5, Y - 1, 10, 2);
      ctx.beginPath();
      ctx.arc(X, Y - 1, 4.5, Math.PI, 0);
      ctx.fillStyle = '#e2c04f';
      ctx.fill();
      ctx.strokeStyle = '#8f7520';
      ctx.stroke();
      if (t - (p.ring ?? -9) < 0.5) {
        ctx.strokeStyle = 'rgba(232,193,74,0.9)';
        ctx.lineWidth = 1.2;
        for (let k = 1; k <= 2; k++) {
          ctx.beginPath();
          ctx.arc(X, Y - 4, 5 + k * 3.5, Math.PI * 1.15, Math.PI * 1.85);
          ctx.stroke();
        }
      }
      break;
    }
    case 'phone': {
      const face: 'x' | 'y' = p.face ?? 'x';
      const zz = p.z ?? 1.3;
      const shake = p.ring ? Math.sin(t * 40) * 1 : 0;
      const pts = plane(p.x, p.y, zz, 0.32, 0.42, face);
      ctx.save();
      ctx.translate(shake, 0);
      poly(ctx, pts, p.color ?? '#c8433b', '#5a1d18');
      const [X, Y] = iso(p.x + (face === 'x' ? 0.16 : 0), p.y + (face === 'y' ? 0.16 : 0), zz + 0.28);
      if (!p.offHook) rrect(ctx, X - 2.5, Y - 7, 5, 13, 2, '#2b2b30');
      ctx.restore();
      if (p.ring) {
        text(ctx, '♪', X + 9, Y - 10 - Math.abs(Math.sin(t * 6)) * 3, 9, '#c8433b', { weight: 800 });
      }
      break;
    }
    case 'wire': {
      const a = iso(p.x, p.y, p.z ?? 1.4);
      const b = iso(p.x2, p.y2, p.z2 ?? 1.4);
      ctx.strokeStyle = '#2b2b30';
      ctx.lineWidth = 1.4;
      if (!p.cut) {
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.quadraticCurveTo((a[0] + b[0]) / 2, Math.max(a[1], b[1]) + 30, b[0], b[1]);
        ctx.stroke();
      } else {
        const m: Pt = [(a[0] + b[0]) / 2, Math.max(a[1], b[1]) + 30];
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.quadraticCurveTo(a[0] + (m[0] - a[0]) * 0.3, m[1] + 14, m[0] - 10, m[1] + 22);
        ctx.moveTo(b[0], b[1]);
        ctx.quadraticCurveTo(b[0] + (m[0] - b[0]) * 0.3, m[1] + 14, m[0] + 10, m[1] + 26);
        ctx.stroke();
        if (Math.sin(t * 9) > 0.3) {
          ctx.fillStyle = '#ffd34a';
          ctx.beginPath();
          ctx.arc(m[0] - 10, m[1] + 22, 2, 0, Math.PI * 2);
          ctx.arc(m[0] + 10, m[1] + 26, 1.6, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      break;
    }
    case 'fridge':
    case 'walkin': {
      const big = p.kind === 'walkin';
      const h = p.h ?? (big ? 2.1 : 1.8);
      const col = p.color ?? (big ? '#c3ccd6' : '#e8ecef');
      box(ctx, p.x + 0.05, p.y + 0.05, 0, w - 0.1, d - 0.1, h, col, { top: '#f5f7f8' });
      if (p.hi) poly(ctx, topQuad(p.x, p.y, 0.005, w, d), undefined, 'rgba(110,231,200,0.95)', 2.4);
      const fx = p.x + w - 0.05;
      if (!p.open) {
        poly(ctx, [iso(p.x + 0.12, p.y + d - 0.05, 0.1), iso(p.x + w - 0.12, p.y + d - 0.05, 0.1), iso(p.x + w - 0.12, p.y + d - 0.05, h - 0.1), iso(p.x + 0.12, p.y + d - 0.05, h - 0.1)], undefined, 'rgba(0,0,0,0.25)');
        const [hx, hy] = iso(p.x + w - 0.25, p.y + d - 0.05, h * 0.55);
        ctx.fillStyle = '#7a838c';
        ctx.fillRect(hx - 1, hy - 8, 2, 16);
      } else {
        poly(ctx, [iso(p.x + 0.1, p.y + d - 0.05, 0.1), iso(p.x + w - 0.1, p.y + d - 0.05, 0.1), iso(p.x + w - 0.1, p.y + d - 0.05, h - 0.1), iso(p.x + 0.1, p.y + d - 0.05, h - 0.1)], '#6c7f8c');
        const boxes: string[] = p.boxes ?? [];
        boxes.forEach((c, k) => {
          const row = Math.floor(k / 2);
          const col2 = k % 2;
          box(ctx, p.x + 0.18 + col2 * 0.36 * (w - 0.2), p.y + d - 0.4, 0.15 + row * 0.42, 0.3, 0.3, 0.3, c);
        });
        poly(ctx, [iso(fx, p.y + d - 0.05, 0.1), iso(fx + 0.6, p.y + d + 0.35, 0.1), iso(fx + 0.6, p.y + d + 0.35, h - 0.1), iso(fx, p.y + d - 0.05, h - 0.1)], shade(col, -0.1), 'rgba(0,0,0,0.3)');
      }
      if (p.label !== undefined) {
        const [X, Y] = iso(p.x + w / 2, p.y + d - 0.04, h - 0.3);
        ctx.beginPath();
        ctx.arc(X, Y, 7, 0, Math.PI * 2);
        ctx.fillStyle = p.accent ?? '#c8433b';
        ctx.fill();
        text(ctx, tr(p.label, lang), X, Y + 0.5, 8, '#fff', { weight: 800 });
      }
      if (!p.open && p.boxes?.length) {
        const [X, Y] = iso(p.x + w / 2, p.y + d - 0.04, 0.5);
        (p.boxes as string[]).slice(0, 6).forEach((c, k) => {
          ctx.fillStyle = c;
          ctx.fillRect(X - 9 + k * 3.2, Y - 2, 2.6, 4);
        });
      }
      if (big) {
        ctx.globalAlpha = 0.35 + Math.sin(t * 2) * 0.1;
        text(ctx, '❄', ...iso(p.x + w / 2, p.y + d, h - 0.25), 9, '#e8f6ff');
        ctx.globalAlpha = 1;
      }
      break;
    }
    case 'truck': {
      const col = p.color ?? '#d6453d';
      box(ctx, p.x, p.y, 0.25, w, d, 1.5, col, { top: '#f4f1ea' });
      // wheels
      for (const [wx, wy] of [
        [p.x + 0.4, p.y + d],
        [p.x + w - 0.4, p.y + d],
      ]) {
        const [X, Y] = iso(wx, wy, 0.22);
        ctx.beginPath();
        ctx.ellipse(X, Y, 6, 6, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#222';
        ctx.fill();
      }
      // serving hatch on the right face (x + w)
      const hy0 = p.y + 0.4;
      const hy1 = p.y + d - 0.4;
      poly(ctx, [iso(p.x + w, hy0, 0.95), iso(p.x + w, hy1, 0.95), iso(p.x + w, hy1, 1.5), iso(p.x + w, hy0, 1.5)], p.open === false ? shade(col, -0.35) : '#3a3026');
      if (p.open !== false) {
        for (let k = 0; k < 4; k++) {
          const a0 = hy0 + ((hy1 - hy0) * k) / 4;
          poly(ctx, [iso(p.x + w, a0, 1.62), iso(p.x + w, a0 + (hy1 - hy0) / 4, 1.62), iso(p.x + w + 0.35, a0 + (hy1 - hy0) / 4, 1.5), iso(p.x + w + 0.35, a0, 1.5)], k % 2 ? '#f4f1ea' : col);
        }
        const stock: number = p.stock ?? 0;
        for (let k = 0; k < Math.min(stock, 6); k++) {
          const [X, Y] = iso(p.x + w, hy0 + 0.2 + k * ((hy1 - hy0 - 0.3) / 6), 1.0);
          drawItem(ctx, 'bag', X, Y);
        }
      }
      if (p.name) {
        const [X, Y] = iso(p.x + w / 2, p.y + d / 2, 2.05);
        rrect(ctx, X - 24, Y - 6, 48, 12, 3, '#fff4dc', shade(col, -0.3));
        text(ctx, tr(p.name, lang), X, Y, 7, shade(col, -0.4), { weight: 800, max: 46 });
      }
      break;
    }
    case 'shake': {
      const state = p.state ?? 'ok';
      const body = state === 'broken' ? '#6a6d73' : state === 'cooling' ? '#a9c7dc' : '#d8dee4';
      box(ctx, p.x + 0.15, p.y + 0.2, z, 0.7, 0.55, 0.85, body);
      for (let k = 0; k < 3; k++) {
        const [X, Y] = iso(p.x + 0.3 + k * 0.2, p.y + 0.75, z + 0.4);
        ctx.fillStyle = '#9aa4ae';
        ctx.fillRect(X - 0.8, Y - 6, 1.6, 6);
        drawItem(ctx, 'cup', X, Y + 4, state === 'broken' ? '#e8d3c0' : '#f5b8c9');
      }
      const [LX, LY] = iso(p.x + 0.8, p.y + 0.75, z + 0.75);
      ctx.beginPath();
      ctx.arc(LX, LY, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = state === 'ok' ? '#5fae57' : state === 'hot' ? (Math.sin(t * 10) > 0 ? '#ff5a3a' : '#7a2a20') : state === 'test' ? '#e8b931' : state === 'cooling' ? '#56b6c8' : '#2a2a2a';
      ctx.fill();
      break;
    }
    case 'nail': {
      const zz = p.z ?? 1.1;
      const [X, Y] = iso(cx, cy, zz);
      ctx.fillStyle = '#7a5a3a';
      ctx.fillRect(X - 4, Y, 8, zz * ZS);
      ctx.fillStyle = '#c8302a';
      ctx.fillRect(X - 1.2, Y - 18, 2.4, 18);
      ctx.beginPath();
      ctx.arc(X, Y - 18, 3, 0, Math.PI * 2);
      ctx.fill();
      ((p.tickets ?? []) as Ticket[]).forEach((tk, k) => ticketOn(ctx, X + (k % 2 ? 1 : -1), Y - 14 + k * 2.4, tk, 0.95));
      break;
    }
    case 'table': {
      cylinder(ctx, cx, cy, 0, 0.06, 0.72, '#4a4d57');
      cylinder(ctx, cx, cy, 0.72, 0.42, 0.05, p.cloth ? '#f6f3ec' : p.color ?? '#c8433b', p.cloth ? '#ffffff' : undefined);
      if (p.items) {
        (p.items as string[]).forEach((it, k) => {
          const [X, Y] = iso(cx - 0.12 + k * 0.18, cy, 0.78);
          drawItem(ctx, it, X, Y);
        });
      }
      if (p.number !== undefined) {
        const [X, Y] = iso(cx, cy, 0.95);
        rrect(ctx, X - 5, Y - 5, 10, 8, 1, '#fff4dc', '#6b4b2e', 0.6);
        text(ctx, String(p.number), X, Y - 1, 6, '#6b2b20', { weight: 800 });
      }
      break;
    }
    case 'chair':
      cylinder(ctx, cx, cy, 0, 0.04, 0.45, '#4a4d57');
      cylinder(ctx, cx, cy, 0.45, 0.17, 0.06, p.color ?? '#c8433b');
      break;
    case 'plant':
      cylinder(ctx, cx, cy, 0, 0.18, 0.35, '#a0583a');
      for (let k = 0; k < 6; k++) {
        const [X, Y] = iso(cx, cy, 0.45);
        ctx.beginPath();
        ctx.ellipse(X + Math.cos(k) * 6, Y - 6 - (k % 3) * 4, 5, 8, Math.cos(k) * 0.6, 0, Math.PI * 2);
        ctx.fillStyle = k % 2 ? '#4f8a4a' : '#62a55a';
        ctx.fill();
      }
      break;
    case 'tree':
      cylinder(ctx, cx, cy, 0, 0.08, 0.9, '#6b4b2e');
      for (let k = 0; k < 5; k++) {
        const [X, Y] = iso(cx, cy, 1.4);
        ctx.beginPath();
        ctx.arc(X + Math.cos(k * 1.3) * 9, Y - Math.sin(k * 1.3) * 7, 11, 0, Math.PI * 2);
        ctx.fillStyle = k % 2 ? '#4f8a4a' : '#5f9e55';
        ctx.fill();
      }
      break;
    case 'bench':
      box(ctx, p.x + 0.1, p.y + 0.3, 0.35, w - 0.2, 0.4, 0.08, '#8a5a33');
      box(ctx, p.x + 0.15, p.y + 0.35, 0, 0.1, 0.3, 0.35, '#3b3b44');
      box(ctx, p.x + w - 0.25, p.y + 0.35, 0, 0.1, 0.3, 0.35, '#3b3b44');
      break;
    case 'crate': {
      const col = p.color ?? '#b98a55';
      const s = p.s ?? 0.6;
      box(ctx, cx - s / 2, cy - s / 2, z, s, s, s * 0.8, col);
      if (p.label !== undefined) {
        const [X, Y] = iso(cx, cy + s / 2, z + s * 0.4);
        text(ctx, tr(p.label, lang), X - 4, Y, 7, '#2b1d10', { weight: 800 });
      }
      if (p.hi) poly(ctx, topQuad(cx - s / 2, cy - s / 2, z + s * 0.8 + 0.01, s, s), undefined, '#6ee7c8', 2);
      break;
    }
    case 'shelf': {
      const items: { color: string; covered?: boolean; gone?: boolean }[] = p.items ?? [];
      const levels = p.levels ?? 2;
      for (let lv = 0; lv <= levels; lv++) box(ctx, p.x + 0.05, p.y + 0.1, lv * 0.55, w - 0.1, d - 0.2, 0.05, '#9aa4ae');
      for (const [px, py] of [
        [p.x + 0.05, p.y + d - 0.12],
        [p.x + w - 0.1, p.y + d - 0.12],
      ]) box(ctx, px, py, 0, 0.05, 0.03, levels * 0.55 + 0.05, '#7f8a95');
      const per = Math.ceil(items.length / levels);
      items.forEach((it, k) => {
        if (it.gone) return;
        const lv = Math.floor(k / per);
        const i = k % per;
        const ix = p.x + 0.15 + ((i + 0.5) * (w - 0.3)) / per - 0.12;
        box(ctx, ix, p.y + 0.3, lv * 0.55 + 0.05, 0.24, 0.3, 0.26, it.color);
        if (it.covered) {
          poly(ctx, [iso(ix - 0.05, p.y + 0.62, lv * 0.55 + 0.05), iso(ix + 0.29, p.y + 0.62, lv * 0.55 + 0.05), iso(ix + 0.29, p.y + 0.62, lv * 0.55 + 0.36), iso(ix - 0.05, p.y + 0.62, lv * 0.55 + 0.36)], '#ffffff', 'rgba(0,0,0,0.2)');
          poly(ctx, topQuad(ix - 0.05, p.y + 0.25, lv * 0.55 + 0.36, 0.34, 0.37), '#f6f6f6', 'rgba(0,0,0,0.2)');
        }
      });
      break;
    }
    case 'book': {
      const [X, Y] = iso(cx, cy, z);
      ctx.save();
      ctx.translate(X, Y);
      ctx.transform(1, 0.5, -1, 0.5, 0, 0);
      rrect(ctx, -9, -6, 18, 12, 1, p.color ?? '#7a3b2e', 'rgba(0,0,0,0.4)');
      if (p.open !== false) {
        rrect(ctx, -8, -5, 7.6, 10, 0.5, '#f8f3e6');
        rrect(ctx, 0.4, -5, 7.6, 10, 0.5, '#f8f3e6');
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        const lines = Math.min(p.lines ?? 4, 12);
        for (let k = 0; k < lines; k++) ctx.fillRect(k < 6 ? -7 : 1.4, -4 + (k % 6) * 1.5, 5.4, 0.5);
      }
      ctx.restore();
      if (p.label !== undefined) {
        rrect(ctx, X - 9, Y - 17, 18, 9, 2, '#fff4dc', '#6b4b2e', 0.6);
        text(ctx, tr(p.label, lang), X, Y - 12.5, 6, '#6b2b20', { weight: 800 });
      }
      break;
    }
    case 'basket':
    case 'tray': {
      const [X, Y] = iso(cx, cy, z);
      if (p.kind === 'basket') {
        ctx.fillStyle = p.color ?? '#b98a55';
        ctx.beginPath();
        ctx.ellipse(X, Y, 10, 5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(X - 10, Y - 6, 20, 6);
        ctx.beginPath();
        ctx.ellipse(X, Y - 6, 10, 5, 0, 0, Math.PI * 2);
        ctx.fillStyle = shade(p.color ?? '#b98a55', 0.2);
        ctx.fill();
        const n = p.items ?? 0;
        for (let k = 0; k < Math.min(n, 6); k++) drawItem(ctx, p.item ?? 'ticket', X - 6 + (k % 3) * 6, Y - 9 - Math.floor(k / 3) * 3, p.itemColor ?? '#e8b931');
        if (n > 6) text(ctx, `+${n - 6}`, X + 12, Y - 10, 7, '#3a2a18', { weight: 800 });
      } else {
        ctx.save();
        ctx.translate(X, Y);
        ctx.transform(1, 0.5, -1, 0.5, 0, 0);
        rrect(ctx, -9, -6, 18, 12, 2, p.color ?? '#c8433b', 'rgba(0,0,0,0.35)');
        ctx.restore();
        ((p.items ?? []) as string[]).forEach((it, k) => drawItem(ctx, it, X - 6 + k * 6, Y - 3 - (k % 2) * 2, it === 'burger' ? p.meat : undefined));
      }
      break;
    }
    case 'chute': {
      const len = w;
      const z0 = 1.0;
      const z1 = 0.8;
      poly(ctx, [iso(p.x, p.y + 0.2, z0), iso(p.x + len, p.y + 0.2, z1), iso(p.x + len, p.y + 0.8, z1), iso(p.x, p.y + 0.8, z0)], '#d7dde3', '#7f8a95', 1);
      poly(ctx, [iso(p.x, p.y + 0.8, z0), iso(p.x + len, p.y + 0.8, z1), iso(p.x + len, p.y + 0.8, z1 - 0.12), iso(p.x, p.y + 0.8, z0 - 0.12)], '#aeb7c0');
      const max = p.max ?? 4;
      for (let k = 0; k < max; k++) {
        const f = (k + 0.5) / max;
        const [X, Y] = iso(p.x + len * (1 - f), p.y + 0.5, z1 + (z0 - z1) * (1 - f) + 0.02);
        if (k < (p.plates ?? 0)) drawItem(ctx, 'plate', X, Y, '#6b3d22');
        else {
          ctx.strokeStyle = 'rgba(0,0,0,0.15)';
          ctx.beginPath();
          ctx.ellipse(X, Y, 5, 2.5, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      const full = (p.plates ?? 0) >= max;
      const [LX, LY] = iso(p.x, p.y + 0.2, z0 + 0.35);
      ctx.fillStyle = '#7f8a95';
      ctx.fillRect(LX - 0.6, LY, 1.2, 10);
      ctx.beginPath();
      ctx.arc(LX, LY, 3, 0, Math.PI * 2);
      ctx.fillStyle = full ? (Math.sin(t * 8) > 0 ? '#ff5a3a' : '#7a2a20') : '#5fae57';
      ctx.fill();
      break;
    }
    case 'cone': {
      const [X, Y] = iso(cx, cy, 0);
      ctx.fillStyle = '#e8833a';
      ctx.beginPath();
      ctx.moveTo(X - 6, Y);
      ctx.lineTo(X + 6, Y);
      ctx.lineTo(X + 1.5, Y - 20);
      ctx.lineTo(X - 1.5, Y - 20);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.fillRect(X - 3.6, Y - 11, 7.2, 3);
      break;
    }
    case 'cards': {
      box(ctx, cx - 0.3, cy - 0.2, z, 0.6, 0.4, 0.22, p.color ?? '#8a5a33');
      const n = p.n ?? 8;
      const hi: number[] = p.hi ?? [];
      for (let k = 0; k < Math.min(n, 10); k++) {
        const [X, Y] = iso(cx - 0.25 + (k * 0.5) / 10, cy, z + 0.22);
        const up = hi.includes(k) ? 6 : 0;
        ctx.fillStyle = hi.includes(k) ? '#fff4b8' : '#f7f2e6';
        ctx.fillRect(X - 3, Y - 7 - up, 6, 8);
        ctx.strokeStyle = 'rgba(0,0,0,0.25)';
        ctx.strokeRect(X - 3, Y - 7 - up, 6, 8);
        if (p.colors?.[k]) {
          ctx.fillStyle = p.colors[k];
          ctx.fillRect(X - 3, Y - 7 - up, 6, 2);
        }
      }
      break;
    }
    case 'hourglass': {
      const [X, Y] = iso(cx, cy, z);
      const pr = Math.max(0, Math.min(1, p.p ?? 0));
      ctx.fillStyle = '#8a5a33';
      ctx.fillRect(X - 6, Y - 1, 12, 2);
      ctx.fillRect(X - 6, Y - 23, 12, 2);
      ctx.strokeStyle = 'rgba(80,120,140,0.8)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(X - 5, Y - 21);
      ctx.lineTo(X + 5, Y - 21);
      ctx.lineTo(X + 0.8, Y - 11);
      ctx.lineTo(X + 5, Y - 1);
      ctx.lineTo(X - 5, Y - 1);
      ctx.lineTo(X - 0.8, Y - 11);
      ctx.closePath();
      ctx.fillStyle = 'rgba(200,230,240,0.35)';
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#e1b85a';
      const top = (1 - pr) * 8;
      if (top > 0.3) {
        ctx.beginPath();
        ctx.moveTo(X - top * 0.5, Y - 11 - top);
        ctx.lineTo(X + top * 0.5, Y - 11 - top);
        ctx.lineTo(X, Y - 11);
        ctx.fill();
      }
      const bot = pr * 8;
      ctx.beginPath();
      ctx.moveTo(X - 5, Y - 1);
      ctx.lineTo(X + 5, Y - 1);
      ctx.lineTo(X + 5 - bot * 0.5, Y - 1 - bot);
      ctx.lineTo(X - 5 + bot * 0.5, Y - 1 - bot);
      ctx.fill();
      if (pr < 1 && pr > 0) ctx.fillRect(X - 0.4, Y - 11, 0.8, 10 - bot);
      break;
    }
    case 'stamp': {
      box(ctx, cx - 0.2, cy - 0.15, z, 0.4, 0.3, 0.2, p.color ?? '#3d4048');
      const [X, Y] = iso(cx, cy, z + 0.42);
      const flash = t - (p.flash ?? -9) < 0.5;
      rrect(ctx, X - 10, Y - 7, 20, 12, 2, flash ? '#fff4b8' : '#fffaf0', '#3d4048');
      text(ctx, String(p.n ?? 0), X, Y - 1, 9, '#2b2b30', { weight: 800, font: 'ui-monospace, Menlo, monospace' });
      break;
    }
    case 'spike': {
      const [X, Y] = iso(cx, cy, z);
      ctx.fillStyle = '#4a4d57';
      ctx.beginPath();
      ctx.ellipse(X, Y, 5, 2.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#aeb7c0';
      ctx.fillRect(X - 0.6, Y - 20, 1.2, 20);
      const n = Math.min(p.n ?? 0, 10);
      for (let k = 0; k < n; k++) ticketOn(ctx, X, Y - 4 - k * 1.6, { color: p.colors?.[k] ?? '#e8b931' }, 0.8);
      break;
    }
    case 'roundTable': {
      cylinder(ctx, cx, cy, 0, 0.18, 0.78, '#6b6f78');
      cylinder(ctx, cx, cy, 0.78, p.r ?? 1.1, 0.07, '#c99464');
      const n = p.n ?? 5;
      const r = (p.r ?? 1.1) * 0.72;
      for (let k = 0; k < n; k++) {
        const plateA = (k / n) * Math.PI * 2 - Math.PI / 2;
        ellipse(ctx, cx + Math.cos(plateA) * r, cy + Math.sin(plateA) * r, 0.86, 0.17, '#f7f5f0', 'rgba(0,0,0,0.3)');
        const pt = p.patties?.[k];
        if (pt !== undefined && pt !== null) ellipse(ctx, cx + Math.cos(plateA) * r, cy + Math.sin(plateA) * r, 0.87, 0.1, pattyColor(pt), 'rgba(0,0,0,0.3)');
        if (p.tongs?.[k] === null || p.tongs?.[k] === undefined) {
          const ta = ((k + 0.5) / n) * Math.PI * 2 - Math.PI / 2;
          const a = iso(cx + Math.cos(ta) * r * 0.75, cy + Math.sin(ta) * r * 0.75, 0.87);
          const b = iso(cx + Math.cos(ta) * r * 1.2, cy + Math.sin(ta) * r * 1.2, 0.87);
          ctx.strokeStyle = '#8f99a3';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(a[0], a[1]);
          ctx.lineTo(b[0], b[1]);
          ctx.stroke();
          if (p.numbers) text(ctx, String(k + 1), (a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 5, 6, '#3a2a18', { weight: 800 });
        }
      }
      break;
    }
    case 'hook': {
      const face: 'x' | 'y' = p.face ?? 'x';
      const zz = p.z ?? 1.35;
      poly(ctx, plane(p.x, p.y, zz, 0.5, 0.35, face), '#8a5a33', '#4a2f18');
      const [X, Y] = iso(p.x + (face === 'x' ? 0.25 : 0), p.y + (face === 'y' ? 0.25 : 0), zz + 0.2);
      ctx.fillStyle = '#aeb7c0';
      ctx.fillRect(X - 0.8, Y - 2, 1.6, 4);
      if (p.key !== null && p.key !== undefined) {
        ctx.save();
        ctx.translate(X, Y + 6);
        ctx.rotate(Math.PI / 2);
        drawItem(ctx, 'key', 0, 0, '#d9b44a');
        ctx.restore();
        text(ctx, `#${p.key}`, X + 10, Y + 6, 6, '#fff', { weight: 800 });
      }
      break;
    }
    case 'cardMachine': {
      const [X, Y] = iso(cx, cy, z);
      rrect(ctx, X - 5, Y - 14, 10, 15, 2, '#2b2b30');
      const st = p.state ?? 'idle';
      const scr = st === 'ok' ? '#5fae57' : st === 'fail' ? '#d6453d' : st === 'wait' ? '#e8b931' : '#7a8790';
      ctx.fillStyle = scr;
      ctx.fillRect(X - 3.5, Y - 12, 7, 5);
      if (st === 'wait') {
        const k = Math.floor(t * 3) % 4;
        for (let i = 0; i < k; i++) ctx.fillRect(X - 3 + i * 2.2, Y - 5, 1.2, 1.2);
      }
      break;
    }
    case 'door': {
      const face: 'x' | 'y' = p.face ?? 'x';
      const len = p.len ?? 1;
      poly(ctx, plane(p.x, p.y, 0, len, 1.9, face), p.open ? '#2b2620' : p.color ?? '#8a5a33', '#3a2414', 1.2);
      if (!p.open) {
        const [X, Y] = iso(p.x + (face === 'x' ? len * 0.8 : 0), p.y + (face === 'y' ? len * 0.8 : 0), 0.95);
        ctx.beginPath();
        ctx.arc(X, Y, 1.6, 0, Math.PI * 2);
        ctx.fillStyle = '#d9b44a';
        ctx.fill();
      }
      if (p.label) {
        onPlane(ctx, p.x, p.y, 2.15, face, () => {
          rrect(ctx, 4, 0, len * HW * 2 - 8, 8, 1.5, '#fff4dc', '#6b4b2e', 0.6);
          text(ctx, tr(p.label, lang), len * HW, 4, 6, '#6b2b20', { weight: 800, max: len * HW * 2 - 10 });
        });
      }
      break;
    }
    case 'pass': {
      const face: 'x' | 'y' = p.face ?? 'x';
      const len = p.len ?? 1.2;
      poly(ctx, plane(p.x, p.y, 0.9, len, 0.75, face), '#3a3026', '#9aa4ae', 2);
      const [X, Y] = iso(p.x + (face === 'x' ? len + 0.12 : 0), p.y + (face === 'y' ? len + 0.12 : 0), 1.3);
      const a = p.turn ?? 0;
      ctx.strokeStyle = '#6f7983';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(X, Y, 6, 0, Math.PI * 2);
      ctx.moveTo(X, Y);
      ctx.lineTo(X + Math.cos(a) * 6, Y + Math.sin(a) * 6);
      ctx.stroke();
      ctx.fillStyle = '#c8433b';
      ctx.beginPath();
      ctx.arc(X + Math.cos(a) * 6, Y + Math.sin(a) * 6, 2, 0, Math.PI * 2);
      ctx.fill();
      ((p.tickets ?? []) as Ticket[]).forEach((tk, k) => {
        const [TX, TY] = iso(p.x + (face === 'x' ? 0.2 + k * 0.22 : 0), p.y + (face === 'y' ? 0.2 + k * 0.22 : 0), 1.2);
        ticketOn(ctx, TX, TY, tk, 0.9);
      });
      break;
    }
    case 'lamp': {
      const [X, Y] = iso(cx, cy, 2.35);
      const [X0, Y0] = iso(cx, cy, 3.2);
      ctx.strokeStyle = '#3b3b44';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(X0, Y0);
      ctx.lineTo(X, Y);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(X - 7, Y + 6);
      ctx.lineTo(X + 7, Y + 6);
      ctx.lineTo(X + 3, Y);
      ctx.lineTo(X - 3, Y);
      ctx.closePath();
      ctx.fillStyle = p.color ?? '#c8433b';
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(X, Y + 6, 3, 1.4, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#fff3c4';
      ctx.fill();
      break;
    }
    case 'speaker': {
      const [X, Y] = iso(cx, cy, p.z ?? 1.9);
      ctx.fillStyle = '#4a4d57';
      ctx.beginPath();
      ctx.moveTo(X - 2, Y - 3);
      ctx.lineTo(X + 6, Y - 7);
      ctx.lineTo(X + 6, Y + 7);
      ctx.lineTo(X - 2, Y + 3);
      ctx.closePath();
      ctx.fill();
      if (p.on) {
        ctx.strokeStyle = 'rgba(232,193,74,0.9)';
        for (let k = 1; k <= 3; k++) {
          ctx.beginPath();
          ctx.arc(X + 6, Y, 3 + k * 3 + ((t * 8) % 3), -0.7, 0.7);
          ctx.stroke();
        }
      }
      break;
    }
    case 'sundae': {
      box(ctx, p.x + 0.1, p.y + 0.15, z, 0.8, 0.7, 0.8, '#e9edf0');
      const lvl = Math.max(0, Math.min(1, p.level ?? 1));
      const pts = plane(p.x + 0.25, p.y + 0.85, z + 0.15, 0.5, 0.5, 'x');
      poly(ctx, pts, '#d9e3ea', '#7f8a95');
      poly(ctx, plane(p.x + 0.25, p.y + 0.85, z + 0.15, 0.5, 0.5 * lvl, 'x'), lvl < 0.15 ? '#d6453d' : '#f6e7c8');
      break;
    }
    case 'oven': {
      box(ctx, p.x + 0.05, p.y + 0.05, 0, w - 0.1, d - 0.1, 1.2, '#a6543c', { top: '#8f4733' });
      const [X, Y] = iso(p.x + w / 2, p.y + d - 0.05, 0.6);
      ctx.beginPath();
      ctx.arc(X, Y, 8, Math.PI, 0);
      ctx.lineTo(X + 8, Y + 5);
      ctx.lineTo(X - 8, Y + 5);
      ctx.closePath();
      ctx.fillStyle = '#2a140c';
      ctx.fill();
      ctx.fillStyle = `rgba(255,${130 + Math.sin(t * 6) * 30},40,0.7)`;
      ctx.fillRect(X - 6, Y + 1, 12, 3);
      for (let k = 0; k < Math.min(p.loaves ?? 0, 6); k++) drawItem(ctx, 'bread', ...iso(p.x + 0.25 + (k % 3) * 0.25, p.y + 0.3 + Math.floor(k / 3) * 0.3, 1.25));
      break;
    }
    case 'drawer': {
      box(ctx, cx - 0.3, cy - 0.25, z, 0.6, 0.5, 0.18, '#4a4d57');
      if (p.open) box(ctx, cx - 0.26, cy + 0.2, z + 0.02, 0.52, 0.3, 0.12, '#c9b27a');
      const slips = Math.min(p.slips ?? 0, 5);
      for (let k = 0; k < slips; k++) {
        const [X, Y] = iso(cx - 0.15 + k * 0.08, cy + 0.3, z + 0.15);
        ctx.fillStyle = '#f6d94a';
        ctx.fillRect(X - 3, Y - 5, 6, 6);
        ctx.strokeStyle = 'rgba(0,0,0,0.3)';
        ctx.strokeRect(X - 3, Y - 5, 6, 6);
      }
      break;
    }
    case 'moto': {
      const col = p.color ?? '#d6453d';
      const [X, Y] = iso(cx, cy, 0);
      ctx.fillStyle = '#222';
      ctx.beginPath();
      ctx.arc(X - 9, Y - 4, 4.5, 0, Math.PI * 2);
      ctx.arc(X + 9, Y - 4, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = col;
      rrect(ctx, X - 8, Y - 13, 16, 6, 3, col);
      ctx.fillRect(X + 6, Y - 18, 2, 7);
      if (p.box !== false) {
        rrect(ctx, X - 11, Y - 22, 9, 9, 1, '#d6453d', 'rgba(0,0,0,0.3)');
        text(ctx, '🍔', X - 6.5, Y - 17.5, 5, '#fff');
      }
      break;
    }
    case 'safe': {
      box(ctx, p.x + 0.15, p.y + 0.15, 0, 0.7, 0.7, 0.8, '#5a5e66');
      const [X, Y] = iso(p.x + 0.5, p.y + 0.85, 0.4);
      ctx.beginPath();
      ctx.arc(X, Y, 5, 0, Math.PI * 2);
      ctx.fillStyle = '#c9b27a';
      ctx.fill();
      ctx.strokeStyle = '#3a3026';
      ctx.stroke();
      if (p.open) poly(ctx, [iso(p.x + 0.85, p.y + 0.85, 0.05), iso(p.x + 1.3, p.y + 1.2, 0.05), iso(p.x + 1.3, p.y + 1.2, 0.75), iso(p.x + 0.85, p.y + 0.85, 0.75)], '#6a6e76');
      for (let k = 0; k < (p.locks ?? 0); k++) {
        const [LX, LY] = iso(p.x + 0.3 + k * 0.2, p.y + 0.85, 0.7);
        ctx.fillStyle = p.lockColors?.[k] ?? '#d9b44a';
        ctx.fillRect(LX - 2.5, LY - 2, 5, 4);
        ctx.strokeStyle = '#3a3026';
        ctx.beginPath();
        ctx.arc(LX, LY - 2, 1.8, Math.PI, 0);
        ctx.stroke();
      }
      break;
    }
    case 'rope': {
      const a = iso(p.x, p.y, 0);
      const b = iso(p.x2, p.y2, 0);
      for (const [X, Y] of [a, b]) {
        ctx.fillStyle = '#c9a14a';
        ctx.fillRect(X - 1.2, Y - 22, 2.4, 22);
        ctx.beginPath();
        ctx.ellipse(X, Y, 4, 2, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = p.color ?? '#a3262a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(a[0], a[1] - 18);
      ctx.quadraticCurveTo((a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 10, b[0], b[1] - 18);
      ctx.stroke();
      break;
    }
    case 'arrow': {
      const [X, Y] = iso(cx, cy, p.z ?? 1.6);
      ctx.save();
      ctx.translate(X, Y);
      const ang = Math.atan2((p.dy ?? 0) * HH + (p.dx ?? 1) * HH, (p.dx ?? 1) * HW - (p.dy ?? 0) * HW);
      ctx.rotate(ang);
      rrect(ctx, -12, -5, 22, 10, 2, p.color ?? '#b57b48', '#5a3a1e');
      ctx.fillStyle = '#fff6e0';
      ctx.beginPath();
      ctx.moveTo(10, 0);
      ctx.lineTo(3, -4);
      ctx.lineTo(3, 4);
      ctx.fill();
      ctx.restore();
      if (p.label) text(ctx, tr(p.label, lang), X, Y - 11, 7, '#3a2a18', { weight: 800 });
      break;
    }
    case 'emoji': {
      const [X, Y] = iso(cx, cy, z);
      ctx.globalAlpha = p.alpha ?? 1;
      text(ctx, p.e, X, Y - (p.size ?? 14) / 2, p.size ?? 14, '#000');
      ctx.globalAlpha = 1;
      break;
    }
  }
}

function drawBoard(ctx: Ctx, p: Prop, lang: Lang, t: number) {
  const face: 'x' | 'y' = p.face ?? 'x';
  const len: number = p.len ?? p.w ?? 1.6;
  const h: number = p.h ?? 0.9;
  const zz: number = p.z ?? 1.1;
  const u = len * HW * 2;
  const vpx = h * ZS;
  if (p.kind === 'panel') {
    poly(ctx, plane(p.x, p.y, zz, len, h, face), '#18181c', '#4a4d57', 2);
    onPlane(ctx, p.x, p.y, zz + h, face, () => {
      if (p.title) text(ctx, tr(p.title, lang), u / 2, 5, 6, '#f2c94c', { weight: 700 });
      const nums: (number | string)[] = p.numbers ?? [];
      nums.slice(0, p.max ?? 4).forEach((n, k, arr) => {
        text(ctx, String(n), ((k + 0.5) * u) / arr.length, vpx / 2 + 4, 12, k === 0 && t - (p.flash ?? -9) < 1 ? '#ffffff' : '#ff6a4a', { weight: 800, font: 'ui-monospace, Menlo, monospace' });
      });
    });
    return;
  }
  if (p.kind === 'pegboard') {
    poly(ctx, plane(p.x, p.y, zz, len, h, face), '#c99464', '#6b4b2e', 1.5);
    const pins: boolean[] = p.pins ?? [];
    const hi: number[] = p.hi ?? [];
    const cols = p.cols ?? Math.ceil(pins.length / 2);
    const rows = Math.ceil(pins.length / cols);
    onPlane(ctx, p.x, p.y, zz + h, face, () => {
      pins.forEach((on, k) => {
        const X = ((k % cols) + 0.5) * (u / cols);
        const Y = (Math.floor(k / cols) + 0.5) * (vpx / rows);
        ctx.beginPath();
        ctx.arc(X, Y, 2.6, 0, Math.PI * 2);
        ctx.fillStyle = on ? (p.pinColor ?? '#c8433b') : 'rgba(60,35,15,0.55)';
        ctx.fill();
        if (hi.includes(k)) {
          ctx.strokeStyle = on ? '#2a7a3a' : '#ffffff';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(X, Y, 4.4, 0, Math.PI * 2);
          ctx.stroke();
        }
      });
    });
    return;
  }
  if (p.kind === 'roll') {
    const lines: (L | string)[] = p.lines ?? [];
    const shown = lines.slice(-(p.max ?? 8));
    const rollH = Math.min(h, 0.18 + shown.length * 0.11);
    const [X0, Y0] = iso(p.x, p.y, zz);
    poly(ctx, plane(p.x, p.y, zz - rollH, len, rollH, face), '#fbf9f1', 'rgba(0,0,0,0.25)');
    ctx.fillStyle = '#d7d2c4';
    ctx.beginPath();
    ctx.ellipse(X0 + (face === 'x' ? len * HW : -len * HW), Y0 + len * HH - 1, len * HW + 2, 3, face === 'x' ? 0.46 : -0.46, 0, Math.PI * 2);
    ctx.fill();
    onPlane(ctx, p.x, p.y, zz, face, () => {
      shown.forEach((ln, k) => {
        text(ctx, tr(ln as L, lang), 4, 7 + k * 0.11 * ZS, 5.6, '#333', { align: 'left', weight: 600, font: 'ui-monospace, Menlo, monospace', max: u - 8 });
      });
    });
    return;
  }
  // chalkboard
  const standing = p.standing;
  if (standing) {
    const [A] = [iso(p.x + (face === 'x' ? len / 2 : 0), p.y + (face === 'y' ? len / 2 : 0), 0)];
    ctx.strokeStyle = '#6b4b2e';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(A[0] - 10, A[1]);
    ctx.lineTo(A[0] - 6, A[1] - zz * ZS);
    ctx.moveTo(A[0] + 10, A[1]);
    ctx.lineTo(A[0] + 6, A[1] - zz * ZS);
    ctx.stroke();
  }
  poly(ctx, plane(p.x, p.y, zz, len, h, face), p.stale ? '#3a3a2c' : '#2f3b33', '#8a5a33', 2.2);
  onPlane(ctx, p.x, p.y, zz + h, face, () => {
    let y = 7;
    if (p.title) {
      text(ctx, tr(p.title, lang), u / 2, y, 7, '#f6e7a8', { weight: 700, font: HAND, max: u - 6 });
      y += 9;
    }
    const lines: (L | string | { t: L | string; c?: string })[] = p.lines ?? [];
    for (const ln of lines) {
      const obj = typeof ln === 'object' && 't' in ln ? ln : { t: ln as L | string, c: undefined };
      text(ctx, tr(obj.t, lang), u / 2, y, 6.4, obj.c ?? '#f4f4ee', { weight: 600, font: HAND, max: u - 6 });
      y += 8;
      if (y > vpx) break;
    }
  });
}

// ---------------------------------------------------------------- people
const GROUND_KINDS = new Set(['room', 'ground', 'floorMark', 'ring']);

function drawActor(ctx: Ctx, a: Actor, t: number) {
  const lk = a.look;
  const s = lk.size ?? 1;
  const [X, Y] = iso(a.x, a.y, 0);
  const dir = a.flip ? -1 : 1;
  const anim = a.pose ?? a.anim;
  const walking = anim === 'walk';
  const ph = a.phase;
  const bob = walking ? Math.abs(Math.sin(ph)) * 1.6 : anim === 'panic' ? Math.abs(Math.sin(t * 14)) * 2 : 0;
  ctx.globalAlpha = a.fade;
  // shadow
  ctx.beginPath();
  ctx.ellipse(X, Y, 8 * s, 4 * s, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.fill();
  const hip = Y - 13 * s - bob;
  const stride = walking ? Math.sin(ph) * 3.2 * s : 0;
  // legs
  ctx.strokeStyle = lk.pants;
  ctx.lineWidth = 3.4 * s;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(X - 2.4 * s, hip);
  ctx.lineTo(X - 2.4 * s + stride, Y - 1.5);
  ctx.moveTo(X + 2.4 * s, hip);
  ctx.lineTo(X + 2.4 * s - stride, Y - 1.5);
  ctx.stroke();
  // body
  const top = hip - 15 * s;
  const sleeping = anim === 'sleep';
  rrect(ctx, X - 6.5 * s, top, 13 * s, 16 * s, 4 * s, lk.shirt, 'rgba(0,0,0,0.3)', 0.6);
  if (lk.apron) {
    rrect(ctx, X - 5 * s, top + 6 * s, 10 * s, 11 * s, 2 * s, lk.apron, 'rgba(0,0,0,0.18)', 0.5);
  }
  if (a.badge) {
    ctx.fillStyle = a.badge;
    ctx.fillRect(X + dir * 1.5 * s - 2 * s, top + 3 * s, 4 * s, 4 * s);
    ctx.strokeStyle = 'rgba(0,0,0,0.4)';
    ctx.lineWidth = 0.5;
    ctx.strokeRect(X + dir * 1.5 * s - 2 * s, top + 3 * s, 4 * s, 4 * s);
  }
  // arms
  const sh = top + 3.5 * s;
  ctx.strokeStyle = lk.shirt;
  ctx.lineWidth = 3 * s;
  const swing = walking ? Math.sin(ph) * 3 : 0;
  const workA = Math.sin(t * 11 + a.id) * 3;
  const hands: Pt[] = [];
  const arm = (side: number, hx: number, hy: number) => {
    ctx.beginPath();
    ctx.moveTo(X + side * 6 * s, sh);
    ctx.lineTo(hx, hy);
    ctx.stroke();
    hands.push([hx, hy]);
  };
  if (a.carry) {
    arm(-1, X + dir * 3 * s - 3 * s, sh + 8 * s);
    arm(1, X + dir * 3 * s + 3 * s, sh + 8 * s);
  } else if (anim === 'work' || anim === 'count') {
    arm(-1, X - 4 * s + dir * 4, sh + 8 * s + workA * (anim === 'count' ? 0.3 : 1));
    arm(1, X + 4 * s + dir * 4, sh + 8 * s - workA * (anim === 'count' ? 0.3 : 1));
  } else if (anim === 'point') {
    arm(-dir, X - dir * 7 * s, sh + 11 * s);
    arm(dir, X + dir * 15 * s, sh - 3 * s);
  } else if (anim === 'hand') {
    arm(-dir, X - dir * 7 * s, sh + 11 * s);
    arm(dir, X + dir * 7 * s, sh - 14 * s);
  } else if (anim === 'panic') {
    arm(-1, X - 10 * s, sh - 10 * s + workA);
    arm(1, X + 10 * s, sh - 10 * s - workA);
  } else if (anim === 'talk') {
    arm(-dir, X - dir * 7 * s, sh + 11 * s);
    arm(dir, X + dir * 9 * s, sh + 3 * s + workA * 0.6);
  } else if (anim === 'eat') {
    arm(-1, X - 7 * s, sh + 11 * s);
    arm(1, X + 2 * s, sh - 2 * s + Math.abs(workA));
  } else {
    arm(-1, X - 7.5 * s - swing * 0.3, sh + 11 * s + swing);
    arm(1, X + 7.5 * s + swing * 0.3, sh + 11 * s - swing);
  }
  ctx.fillStyle = lk.skin;
  for (const [hx, hy] of hands) {
    ctx.beginPath();
    ctx.arc(hx, hy, 1.8 * s, 0, Math.PI * 2);
    ctx.fill();
  }
  // head
  const hy = top - 7 * s + (sleeping ? 2 : 0);
  const hx = X + (sleeping ? dir * 2 : 0);
  ctx.beginPath();
  ctx.arc(hx, hy, 6.6 * s, 0, Math.PI * 2);
  ctx.fillStyle = lk.skin;
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.25)';
  ctx.lineWidth = 0.6;
  ctx.stroke();
  // hair
  ctx.beginPath();
  ctx.arc(hx, hy - 1 * s, 6.7 * s, Math.PI * 1.05, Math.PI * 1.95);
  ctx.lineTo(hx + 6 * s, hy - 1 * s);
  ctx.fillStyle = lk.hair;
  ctx.fill();
  // eyes
  ctx.fillStyle = '#2a1d16';
  if (sleeping) {
    ctx.fillRect(hx + dir * 1.5 * s - 1.5, hy + 1, 3, 0.8);
  } else {
    ctx.beginPath();
    ctx.arc(hx + dir * 1.2 * s + 1.6 * s, hy + 0.8 * s, 0.9 * s, 0, Math.PI * 2);
    ctx.arc(hx + dir * 1.2 * s - 1.6 * s, hy + 0.8 * s, 0.9 * s, 0, Math.PI * 2);
    ctx.fill();
  }
  if (a.mood === 'angry') {
    ctx.strokeStyle = '#2a1d16';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(hx - 3.2 * s, hy - 2 * s);
    ctx.lineTo(hx - 0.6 * s, hy - 1 * s);
    ctx.moveTo(hx + 3.2 * s, hy - 2 * s);
    ctx.lineTo(hx + 0.6 * s, hy - 1 * s);
    ctx.stroke();
  } else if (a.mood === 'happy') {
    ctx.strokeStyle = '#2a1d16';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.arc(hx + dir * 1.2 * s, hy + 2.6 * s, 1.6 * s, 0.2, Math.PI - 0.2);
    ctx.stroke();
  }
  // hats
  const hc = lk.hatColor ?? '#d6453d';
  switch (lk.hat) {
    case 'cap':
      ctx.beginPath();
      ctx.arc(hx, hy - 2 * s, 6.8 * s, Math.PI, 0);
      ctx.fillStyle = hc;
      ctx.fill();
      ctx.fillRect(hx + (dir > 0 ? 2 : -9) * s, hy - 2.6 * s, 7 * s, 1.8 * s);
      break;
    case 'visor':
      ctx.fillStyle = hc;
      ctx.fillRect(hx - 6.6 * s, hy - 4.5 * s, 13.2 * s, 2.2 * s);
      ctx.fillRect(hx + (dir > 0 ? 3 : -10) * s, hy - 3.2 * s, 7 * s, 1.6 * s);
      break;
    case 'chef':
    case 'tall': {
      const tall = lk.hat === 'tall' ? 15 : 7;
      ctx.fillStyle = hc;
      ctx.fillRect(hx - 5.6 * s, hy - (5 + tall) * s, 11.2 * s, (tall + 1) * s);
      ctx.beginPath();
      ctx.arc(hx - 3 * s, hy - (5 + tall) * s, 4 * s, 0, Math.PI * 2);
      ctx.arc(hx + 3 * s, hy - (5 + tall) * s, 4 * s, 0, Math.PI * 2);
      ctx.arc(hx, hy - (7 + tall) * s, 4.4 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.2)';
      ctx.strokeRect(hx - 5.6 * s, hy - 5 * s, 11.2 * s, 1.8 * s);
      break;
    }
    case 'bandana':
      ctx.beginPath();
      ctx.arc(hx, hy - 1.5 * s, 6.9 * s, Math.PI * 1.05, Math.PI * 1.95);
      ctx.closePath();
      ctx.fillStyle = hc;
      ctx.fill();
      break;
    case 'helmet':
      ctx.beginPath();
      ctx.arc(hx, hy - 0.5 * s, 7.8 * s, Math.PI * 0.9, Math.PI * 2.1);
      ctx.fillStyle = hc;
      ctx.fill();
      ctx.fillStyle = 'rgba(40,50,70,0.75)';
      ctx.fillRect(hx + (dir > 0 ? -1 : -6) * s, hy - 1.6 * s, 7 * s, 3 * s);
      break;
    case 'beanie':
      ctx.beginPath();
      ctx.arc(hx, hy - 2 * s, 6.8 * s, Math.PI, 0);
      ctx.fillStyle = hc;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(hx, hy - 9.2 * s, 1.8 * s, 0, Math.PI * 2);
      ctx.fill();
      break;
  }
  // carried object in front of the body
  if (a.carry) {
    const [cx, cy] = [X + dir * 3 * s, sh + 6 * s];
    drawItem(ctx, a.carry.kind, cx, cy, a.carry.color, a.carry.label);
  }
  if (sleeping) {
    const k = (t * 0.8) % 1;
    ctx.globalAlpha = (1 - k) * a.fade;
    text(ctx, 'z', hx + 8 + k * 6, hy - 8 - k * 10, 8 + k * 4, '#5b6fa8', { weight: 800 });
  }
  ctx.globalAlpha = 1;
}

function drawBubble(ctx: Ctx, a: Actor, lang: Lang) {
  const b = a.bubble;
  if (!b) return;
  const s = a.look.size ?? 1;
  const [X, Y0] = iso(a.x, a.y, 0);
  const hatH = a.look.hat === 'tall' ? 18 : a.look.hat === 'chef' ? 10 : 0;
  const Y = Y0 - 50 * s - hatH;
  if (b.text) {
    const label = (b.emoji ? b.emoji + ' ' : '') + tr(b.text, lang);
    ctx.font = `700 7.5px ${FONT}`;
    const words = label.split(' ');
    const lines: string[] = [];
    let cur = '';
    for (const w of words) {
      const next = cur ? cur + ' ' + w : w;
      if (ctx.measureText(next).width > 88 && cur) {
        lines.push(cur);
        cur = w;
      } else cur = next;
    }
    if (cur) lines.push(cur);
    const width = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 10;
    const height = lines.length * 9 + 6;
    rrect(ctx, X - width / 2, Y - height, width, height, 4, '#fffdf7', 'rgba(40,30,20,0.55)', 0.8);
    ctx.beginPath();
    ctx.moveTo(X - 3, Y - 0.5);
    ctx.lineTo(X + 3, Y - 0.5);
    ctx.lineTo(X, Y + 4);
    ctx.closePath();
    ctx.fillStyle = '#fffdf7';
    ctx.fill();
    lines.forEach((l, i) => text(ctx, l, X, Y - height + 7.5 + i * 9, 7.5, '#2b2118', { weight: 700 }));
  } else if (b.emoji) {
    ctx.beginPath();
    ctx.arc(X + 6, Y - 7, 8.5, 0, Math.PI * 2);
    ctx.fillStyle = '#fffdf7';
    ctx.fill();
    ctx.strokeStyle = 'rgba(40,30,20,0.45)';
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(X + 1, Y + 2, 1.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    text(ctx, b.emoji, X + 6, Y - 6.5, 10, '#000');
  }
}

function drawParticle(ctx: Ctx, p: Particle) {
  const [X, Y] = iso(p.x, p.y, p.z);
  const k = p.life / p.max;
  switch (p.kind) {
    case 'smoke':
      ctx.fillStyle = `rgba(40,38,40,${0.45 * (1 - k)})`;
      ctx.beginPath();
      ctx.arc(X, Y, (p.size + k * 0.35) * HW * 0.5, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'steam':
      ctx.fillStyle = `rgba(255,255,255,${0.55 * (1 - k)})`;
      ctx.beginPath();
      ctx.arc(X, Y, (0.08 + k * 0.18) * HW * 0.5, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'spark':
    case 'zap':
      ctx.fillStyle = `rgba(255,${180 - k * 120},60,${1 - k})`;
      ctx.fillRect(X - 1, Y - 1, 2, 2);
      break;
    case 'heart':
      ctx.globalAlpha = 1 - k;
      text(ctx, '♥', X, Y, 8, '#e05d8a', { weight: 800 });
      ctx.globalAlpha = 1;
      break;
    case 'note':
      ctx.globalAlpha = 1 - k;
      text(ctx, '♪', X, Y, 8, '#8a5a33', { weight: 800 });
      ctx.globalAlpha = 1;
      break;
    case 'coin':
      ctx.fillStyle = `rgba(232,192,74,${1 - k})`;
      ctx.beginPath();
      ctx.ellipse(X, Y, 2.2, 1.4, 0, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'drop':
      ctx.fillStyle = `rgba(214,163,50,${1 - k})`;
      ctx.beginPath();
      ctx.arc(X, Y, 1.4, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'chalk':
      ctx.fillStyle = `rgba(250,250,240,${1 - k})`;
      ctx.fillRect(X - 0.8, Y - 0.8, 1.6, 1.6);
      break;
  }
}

interface Drawable {
  depth: number;
  draw: () => void;
}

export function render(ctx: Ctx, world: World, cam: Camera, lang: Lang, dpr: number, cw: number, ch: number) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const g = ctx.createLinearGradient(0, 0, 0, ch);
  g.addColorStop(0, '#1d2230');
  g.addColorStop(1, '#141822');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, cw, ch);
  ctx.setTransform(dpr * cam.scale, 0, 0, dpr * cam.scale, dpr * cam.ox, dpr * cam.oy);
  const t = world.t;
  // base plate under the diorama
  const S = world.size;
  poly(ctx, [iso(0, 0, 0), iso(S.w, 0, 0), iso(S.w, S.h, 0), iso(0, S.h, 0)], '#2a3040');
  poly(ctx, [iso(0, S.h, 0), iso(S.w, S.h, 0), iso(S.w, S.h, -0.35), iso(0, S.h, -0.35)], '#202533');
  poly(ctx, [iso(S.w, 0, 0), iso(S.w, S.h, 0), iso(S.w, S.h, -0.35), iso(S.w, 0, -0.35)], '#181c28');

  const ground = world.props.filter((p) => GROUND_KINDS.has(p.kind) && !p.hidden);
  const order: Record<string, number> = { ground: 0, room: 1, ring: 2, floorMark: 3 };
  ground.sort((a, b) => (order[a.kind] ?? 0) - (order[b.kind] ?? 0));
  for (const p of ground) {
    if (p.kind === 'room') drawRoom(ctx, p, lang);
    else if (p.kind === 'ground') drawGround(ctx, p);
    else if (p.kind === 'ring') drawRing(ctx, p);
    else drawFloorMark(ctx, p, lang);
  }

  const items: Drawable[] = [];
  for (const p of world.props) {
    if (p.hidden || GROUND_KINDS.has(p.kind)) continue;
    const w = p.w ?? 1;
    const d = p.d ?? 1;
    const bias = p.depthBias ?? 0;
    if ((p.kind === 'counter' || p.kind === 'bar') && (w > 1 || d > 1)) {
      for (let i = 0; i < w; i++)
        for (let j = 0; j < d; j++) {
          const cell: [number, number] = [i, j];
          items.push({ depth: p.x + i + p.y + j + 1 + bias, draw: () => drawProp(ctx, p, lang, t, cell) });
        }
      continue;
    }
    items.push({ depth: p.x + w / 2 + p.y + d / 2 + (p.z ?? 0) * 0.02 + bias, draw: () => drawProp(ctx, p, lang, t) });
  }
  for (const a of world.actors) items.push({ depth: a.x + a.y + 0.05, draw: () => drawActor(ctx, a, t) });
  for (const f of world.fx) items.push({ depth: f.x + f.y + 0.5 + f.z, draw: () => drawParticle(ctx, f) });
  items.sort((a, b) => a.depth - b.depth);
  for (const it of items) it.draw();
  for (const a of world.actors) drawBubble(ctx, a, lang);
}
