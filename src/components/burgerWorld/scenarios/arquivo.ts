import type { Prop, Runtime, ScenarioDef, Ticket, Vec } from '../engine/types';
import { L, P, qty } from '../engine/types';
import type { Shop } from '../engine/kit';
import { COLORS, counterRow, patience, Seating, shop, staff } from '../engine/kit';
import type { Actor, World } from '../engine/world';
import { go, Line, run, until, wait } from '../engine/world';

// ------------------------------------------------------------------ shared helpers

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const pad2 = (n: number) => String(n).padStart(2, '0');
/** Day of the season: 1–31 = October, 32+ = November. */
const dayL = (d: number) => {
  const m = d > 31 ? 11 : 10;
  const dd = d > 31 ? d - 31 : d;
  return L(`${pad2(dd)}/${m}`, `${m}/${pad2(dd)}`);
};
const dec = (v: number, digits = 1) => L(v.toFixed(digits).replace('.', ','), v.toFixed(digits));

/** One cell of a shelf where a labelled box can rest. */
interface Slot {
  code: string;
  shelf: string;
  /** Crate prop position (its centre is x + 0.5, y + 0.5). */
  x: number;
  y: number;
  z: number;
  cx: number;
  /** Aisle point in front of the slot. */
  front: Vec;
  taken: boolean;
}

function shelfSlots(w: World, letter: string, x: number, y: number, cols: number, levels: number, aisleY: number, width = cols): Slot[] {
  const unit = width / cols;
  // One rack unit per column, so each box can be depth-sorted right after its own unit.
  for (let c = 0; c < cols; c++) w.add({ kind: 'shelf', x: x + c * unit, y, w: unit, d: 1, levels, items: [] });
  const out: Slot[] = [];
  for (let lv = 0; lv < levels; lv++)
    for (let c = 0; c < cols; c++) {
      const cx = x + (c + 0.5) * unit;
      out.push({ code: `${letter}${out.length + 1}`, shelf: letter, x: cx - 0.5, y, z: lv * 0.55 + 0.06, cx, front: P(cx, aisleY), taken: false });
    }
  return out;
}

function putCrate(w: World, s: Slot, color: string, label: string): Prop {
  s.taken = true;
  return w.add<Prop>({ kind: 'crate', x: s.x, y: s.y - 0.05, z: s.z, s: 0.42, color, label, depthBias: 0.1 });
}

interface CounterOpts {
  reg?: Prop;
  service: () => number;
  blocked?: () => boolean;
  onServed: (c: Actor) => void;
  seating?: Seating;
  patience?: number;
}

/** A register with its physical queue: customers wait, get served, eat or leave. */
class Counter {
  current: Actor | null = null;
  left = 0;
  served = 0;
  gaveUp = 0;

  constructor(
    private w: World,
    private s: Shop,
    public line: Line,
    public cashier: Actor,
    private o: CounterOpts,
  ) {}

  admit(c: Actor) {
    c.then(go(this.s.door, this.s.inside), run(() => this.line.join(c)), until(() => !!c.data.done));
  }

  tick(dt: number) {
    const blocked = this.o.blocked?.() ?? false;
    if (this.o.reg) this.o.reg.busy = !!this.current && !blocked;
    if (!this.current) {
      const c = blocked ? undefined : this.line.frontReady();
      if (c) {
        this.current = c;
        this.left = this.o.service();
        this.cashier.pose = 'work';
      }
    } else if (!blocked) {
      this.cashier.pose = 'work';
      this.left -= dt;
      if (this.left <= 0) {
        const c = this.current;
        this.current = null;
        this.cashier.pose = undefined;
        this.line.leave(c);
        c.data.done = true;
        this.served++;
        if (c.mood !== 'angry') c.mood = 'happy';
        this.o.onServed(c);
        c.hold('tray');
        if (!this.o.seating?.dine(c, this.s, 5)) {
          c.hold('bag');
          this.s.out(c);
        }
      }
    } else this.cashier.pose = undefined;
    const limit = this.o.patience ?? 20;
    for (const c of [...this.line.members]) {
      if (c === this.current) continue;
      if (patience(this.w, c, limit, dt) && c.data.waited > limit + 12) {
        this.line.leave(c);
        c.data.done = true;
        this.gaveUp++;
        this.s.out(c);
      }
    }
  }
}

// ------------------------------------------------------------------ scene 1 · object storage (sealed labelled boxes)

interface KitDef {
  key: string;
  name: L;
  color: string;
}

const KITS: KitDef[] = [
  { key: 'molho', name: L('molho', 'sauce'), color: '#b8322a' },
  { key: 'pao', name: L('pão', 'buns'), color: '#d6a05a' },
  { key: 'carne', name: L('carne', 'beef'), color: '#8a5a33' },
  { key: 'queijo', name: L('queijo', 'cheese'), color: '#e8b931' },
  { key: 'alface', name: L('alface', 'lettuce'), color: '#5fae57' },
  { key: 'tomate', name: L('tomate', 'tomato'), color: '#e05d4a' },
  { key: 'cebola', name: L('cebola', 'onion'), color: '#c9a0c9' },
  { key: 'picles', name: L('picles', 'pickles'), color: '#7a9a3a' },
  { key: 'bacon', name: L('bacon', 'bacon'), color: '#a9573a' },
  { key: 'batata', name: L('batata', 'potato'), color: '#e0c070' },
  { key: 'copos', name: L('copos', 'cups'), color: '#e9e4d8' },
  { key: 'guardanapo', name: L('guardanapos', 'napkins'), color: '#cfc7b6' },
];
const SAUCE = KITS[0];
const SAUCE_SHADES = ['#7a2a22', '#b8322a', '#e8603a', '#e8833a', '#f0a040', '#d6453d'];
const sauceColor = (v: number) => SAUCE_SHADES[(v - 1) % SAUCE_SHADES.length];

interface Box {
  def: KitDef;
  v: number;
  day: number;
  slot: Slot;
  crate: Prop;
  out: boolean;
  gone: boolean;
  /** Runners already told to fetch this box. */
  wanted: number;
}

function buildCaixas(w: World): Runtime {
  const s = shop(w, { room: { x: 1, y: 1, w: 13, d: 7 }, doorX: 12, sign: L('Depósito dos fundos', 'Back stockroom') });
  s.roomProp.signX = 1;
  s.roomProp.zones = [
    { x: 1, y: 1, w: 8, d: 7, floor: 'stone' },
    { x: 9, y: 1, w: 5, d: 4, floor: 'kitchen' },
  ];
  const J = P(10.45, 5.3);
  const K = P(8.2, 5.3);
  const UP = P(8.2, 2.6);
  const DOOR_IN = P(1.6, 5.9);
  const BIN_FRONT = P(2.45, 7.2);
  const CLERK_SPOT = P(8.55, 3.5);
  const CLERK_TALK = P(8.15, 4.35);
  const COOK_SPOT = P(12.4, 2.7);
  const KITCHEN_IN = [P(11.0, 4.8), P(11.0, 2.7)];

  // --- warehouse: four racks of sealed boxes
  const slots = [
    ...shelfSlots(w, 'A', 1.5, 1, 3, 3, 2.6),
    ...shelfSlots(w, 'B', 4.7, 1, 3, 3, 2.6),
    ...shelfSlots(w, 'C', 1.5, 3.6, 3, 2, 5.2),
    ...shelfSlots(w, 'D', 4.7, 3.6, 3, 2, 5.2),
  ];
  for (const [letter, x, y] of [
    ['A', 1.5, 2.05],
    ['B', 4.7, 2.05],
    ['C', 1.5, 4.65],
    ['D', 4.7, 4.65],
  ] as const)
    w.add({ kind: 'floorMark', x: x + 1.1, y, w: 0.8, d: 0.4, label: letter, color: COLORS.mustard });
  const wallRow = (sl: Slot) => sl.y < 2;
  const toSlot = (sl: Slot) => (wallRow(sl) ? [J, K, UP, sl.front] : [J, K, sl.front]);
  const fromSlot = (sl: Slot) => (wallRow(sl) ? [UP, K, J] : [K, J]);

  const board = w.add<Prop>({ kind: 'chalk', x: 5.6, y: 7.45, face: 'x', len: 2.0, z: 0.25, h: 1.6, standing: true, title: L('Molho: versões', 'Sauce: versions'), lines: [] });
  const door = w.add<Prop>({ kind: 'door', x: 1, y: 5.4, face: 'y', len: 1, label: L('Entrega', 'Deliveries') });
  w.add({ kind: 'crate', x: 1.1, y: 6.7, s: 0.7, color: '#6d7a8c', label: L('Descarte', 'Discard') });

  // --- storekeeper's desk with the label ledger
  counterRow(w, 9, 2, 3, 'y', 'wood');
  const book = w.add<Prop>({ kind: 'book', x: 9, y: 2.8, z: 0.9, color: '#5b3a22', label: 'A2', lines: 9 });
  const roll = w.add<Prop>({ kind: 'roll', x: 8.3, y: 1, face: 'x', len: 2.5, z: 2.3, max: 8, lines: [] as L[] });
  const clerk = staff(w, 'advisor', CLERK_SPOT);
  clerk.data.name = L('Almoxarife', 'Storekeeper');
  clerk.hold('clipboard');

  // --- kitchen
  counterRow(w, 11, 1, 3, 'x');
  w.add({ kind: 'griddle', x: 11, y: 1, patties: [{ c: 0.4 }, { c: 0.7 }] });
  w.add({ kind: 'fryer', x: 12, y: 1, busy: true });
  w.add({ kind: 'board', x: 13, y: 1, z: 0.9 });
  const rail = w.add<Prop>({ kind: 'rail', x: 11, y: 1, w: 3, face: 'x', z: 1.75, max: 8, tickets: [] as Ticket[] });
  counterRow(w, 11.5, 3.2, 2, 'x');
  const pads = [11.8, 12.5, 13.2].map((x) => w.add<Prop>({ kind: 'crate', x: x - 0.5, y: 3.2, z: 0.9, s: 0.4, color: '#999', label: '', hidden: true }));
  const cook = staff(w, 'cook', COOK_SPOT);

  // --- order counter
  counterRow(w, 10, 5.6, 4, 'x', 'red');
  const reg = w.add<Prop>({ kind: 'register', x: 13, y: 5.6, z: 0.9 });
  w.add({ kind: 'sign', x: 10.3, y: 5.6, z: 1.7, len: 2.2, text: L('Pedidos', 'Orders') });
  w.add({ kind: 'rope', x: 9.5, y: 5.9, x2: 9.5, y2: 7.9 });
  const cashier = staff(w, 'cashier', P(13.5, 5.15));
  const line = new Line([P(13.5, 7.0), P(10.8, 7.0), P(10.3, 7.6)], 0.7);

  // --- boxes and ledger
  const boxes: Box[] = [];
  const byCode = (c: string) => slots.find((sl) => sl.code === c)!;
  const initial: [number, string, number][] = [
    [0, 'A2', 28],
    [1, 'A4', 25],
    [2, 'A6', 26],
    [3, 'A8', 27],
    [4, 'B1', 29],
    [5, 'B3', 29],
    [6, 'B5', 24],
    [7, 'B9', 23],
    [8, 'C2', 30],
    [9, 'C5', 30],
    [10, 'D1', 22],
    [11, 'D4', 21],
  ];
  for (const [k, code, d] of initial) {
    const sl = byCode(code);
    const def = KITS[k];
    boxes.push({ def, v: 1, day: d, slot: sl, crate: putCrate(w, sl, k === 0 ? sauceColor(1) : def.color, code), out: false, gone: false, wanted: 0 });
  }
  const log = (d: number, code: string, what: L, verb: L) => {
    const lines = roll.lines as L[];
    lines.push(L(`${dayL(d).pt} ${code} ${what.pt} ${verb.pt}`, `${dayL(d).en} ${code} ${what.en} ${verb.en}`));
    if (lines.length > 8) lines.shift();
  };
  const IN = L('entrou', 'in');
  log(28, 'A2', L('molho v1', 'sauce v1'), IN);
  log(29, 'B1', KITS[4].name, IN);
  log(29, 'B3', KITS[5].name, IN);
  log(30, 'C2', KITS[8].name, IN);
  log(30, 'C5', KITS[9].name, IN);

  const sauces = () => boxes.filter((b) => b.def === SAUCE && !b.gone).sort((a, b) => a.v - b.v);
  const latest = (def: KitDef): Box | undefined => {
    let best: Box | undefined;
    for (const b of boxes) if (b.def === def && !b.gone && (!best || b.v > best.v)) best = b;
    return best;
  };
  const pending: number[] = [];
  const updateBoard = () => {
    const list = sauces();
    const top = list[list.length - 1];
    board.lines = [
      ...list.map((b) =>
        b === top
          ? { t: L(`v${b.v} · ${b.slot.code} · ${dayL(b.day).pt} ← atual`, `v${b.v} · ${b.slot.code} · ${dayL(b.day).en} ← current`), c: '#a6e38a' }
          : L(`v${b.v} · ${b.slot.code} · ${dayL(b.day).pt}`, `v${b.v} · ${b.slot.code} · ${dayL(b.day).en}`),
      ),
      ...pending.map((v) => ({ t: L(`v${v} · chegando…`, `v${v} · arriving…`), c: '#f6e7a8' })),
    ];
  };
  updateBoard();

  let clerkUntil = 0;
  let nextV = 2;
  let today = 31;
  let fetched = 0;
  let discarded = 0;
  let refusedOpen = 0;
  let cleaning = false;
  let tinkering = false;
  let autoCleanAt = Infinity;
  const glow: { crate: Prop; until: number }[] = [];

  // --- orders that need a kit from the stockroom
  const orders: { def: KitDef; ticket: Ticket }[] = [];
  let orderNo = 10;
  const syncRail = () => (rail.tickets = orders.map((o) => o.ticket));

  const counter = new Counter(w, s, line, cashier, {
    reg,
    service: () => w.between(1.3, 2.0),
    patience: 18,
    onServed: () => {
      if (orders.length < 8 && w.chance(0.35)) {
        const def = w.chance(0.3) ? SAUCE : w.pick(KITS.slice(1, 10));
        orderNo++;
        orders.push({ def, ticket: { n: orderNo % 100, color: def.color } });
        syncRail();
      }
    },
  });

  // --- runners: ticket → storekeeper → shelf → workbench → back to the shelf
  const deskLine = new Line([P(10.45, 3.5), P(10.45, 4.2), P(10.45, 4.9), P(11.0, 5.25)], 0.7);
  const homes = [P(10.9, 2.2), P(13.75, 2.3), P(13.75, 2.95)];
  const runners = homes.map((h, i) => {
    const r = staff(w, 'runner', h, 2.9);
    r.data.home = h;
    r.data.pad = i;
    r.data.name = L('Corredor', 'Runner');
    return r;
  });
  const askReady = (r: Actor) => deskLine.frontReady() === r && w.t >= clerkUntil && !!latest(r.data.def as KitDef);
  const runnerLoop = (r: Actor) => {
    r.then(
      go(r.data.home),
      until(() => orders.length > 0),
      run(() => {
        const o = orders.shift()!;
        syncRail();
        r.data.def = o.def;
        r.hold('ticket', o.def.color);
        r.now(go(P(11.0, 2.7)), run(() => deskLine.join(r)), until(() => askReady(r)), run(() => fetchBox(r)));
      }),
    );
  };
  const fetchBox = (r: Actor) => {
    const def = r.data.def as KitDef;
    const b = latest(def)!;
    b.wanted++;
    clerkUntil = w.t + 1.8;
    clerk.pose = 'count';
    r.say(L(`Kit de ${def.name.pt}, por favor!`, `${cap(def.name.en)} kit, please!`), 1.3);
    const pad = pads[r.data.pad as number];
    const padFront = P(pad.x + 0.5, 4.65);
    r.now(
      wait(1.0, 'talk'),
      run(() => {
        book.label = b.slot.code;
        clerk.pose = 'point';
        clerk.face(b.slot.front);
        clerk.say(
          b.out
            ? L(`${cap(def.name.pt)} v${b.v}: caixa ${b.slot.code}. Está na bancada, espere voltar.`, `${cap(def.name.en)} v${b.v}: box ${b.slot.code}. It's at the workbench, wait for it.`)
            : L(`${cap(def.name.pt)} v${b.v}: caixa ${b.slot.code}.`, `${cap(def.name.en)} v${b.v}: box ${b.slot.code}.`),
          1.8,
        );
        deskLine.leave(r);
        w.narrate(
          'lookup',
          L(
            `O corredor pediu o kit de ${def.name.pt}. O almoxarife nem levantou: achou no livro "versão ${b.v}, caixa ${b.slot.code}" e apontou a prateleira.`,
            `The runner asked for the ${def.name.en} kit. The storekeeper didn't even get up: the ledger said "version ${b.v}, box ${b.slot.code}" and he pointed at the rack.`,
          ),
          L(
            `GET cozinha/${def.key}: o índice de metadados resolve bucket + chave para a versão mais recente e o local físico do objeto. Ninguém varre o depósito.`,
            `GET kitchen/${def.name.en.replace(/ /g, '-')}: the metadata index resolves bucket + key to the latest version and the object's physical location. Nobody scans the warehouse.`,
          ),
          'info',
          18,
        );
      }),
      go(...toSlot(b.slot)),
      until(() => {
        if (b.out && w.chance(0.02)) r.think('⏳', 1);
        return !b.out;
      }),
      run(() => {
        b.out = true;
        b.wanted--;
      }),
      wait(0.5, 'work'),
      run(() => {
        b.crate.hidden = true;
        r.hold('box', b.crate.color, b.slot.code);
      }),
      go(...fromSlot(b.slot), padFront),
      run(() => {
        r.drop();
        pad.hidden = false;
        pad.color = b.crate.color;
        pad.label = b.slot.code;
        w.puff('steam', P(pad.x + 0.5, 3.7), 1.2, 2);
        w.narrate(
          'whole',
          L(
            'A caixa veio inteira para a bancada. O cozinheiro confere a ficha e as amostras lá dentro, sem tirar nada, e a caixa volta lacrada para o mesmo lugar.',
            'The whole box came to the workbench. The cook checks the recipe card and samples inside without taking anything out, and the box goes back sealed to the same spot.',
          ),
          L(
            'Objetos são lidos inteiros (ou por faixa de bytes) e nunca editados no lugar: ideal para fotos, vídeos, backups e grandes arquivos de dados.',
            'Objects are read whole (or by byte range) and never edited in place: ideal for photos, videos, backups and large data files.',
          ),
          'info',
          30,
        );
      }),
      wait(1.5, 'idle'),
      run(() => {
        pad.hidden = true;
        r.hold('box', b.crate.color, b.slot.code);
      }),
      go(J, ...toSlot(b.slot).slice(1)),
      wait(0.4, 'work'),
      run(() => {
        b.crate.hidden = false;
        b.out = false;
        r.drop();
        fetched++;
      }),
      go(...fromSlot(b.slot), ...KITCHEN_IN),
      run(() => runnerLoop(r)),
    );
  };
  runners.forEach(runnerLoop);

  // --- a whole new sauce box gets labelled, written in the ledger and shelved
  const deliver = (a: Actor, approach: Vec[], after: (a: Actor, sl: Slot) => void): boolean => {
    const slot = slots.find((sl) => !sl.taken);
    if (!slot) return false;
    slot.taken = true;
    const v = nextV++;
    const d = ++today;
    pending.push(v);
    updateBoard();
    a.hold('box', sauceColor(v), `v${v}`);
    a.then(
      go(...approach, CLERK_TALK),
      until(() => w.t >= clerkUntil),
      run(() => {
        clerkUntil = w.t + 1.6;
        clerk.pose = 'work';
        clerk.face(a.pos);
        a.say(L(`Molho novo, versão ${v}.`, `New sauce, version ${v}.`), 1.3);
      }),
      wait(1.4, 'talk'),
      run(() => {
        book.label = slot.code;
        clerk.say(L(`Anotado: molho v${v}, ${dayL(d).pt}, vai na ${slot.code}.`, `Noted: sauce v${v}, ${dayL(d).en}, goes to ${slot.code}.`), 1.8);
        log(d, slot.code, L(`molho v${v}`, `sauce v${v}`), IN);
        w.narrate(
          'label',
          L(
            `Antes de guardar, o almoxarife escreve a etiqueta no livro: caixa ${slot.code}, molho, versão ${v}, data ${dayL(d).pt}. Ninguém abre a caixa para saber o que tem dentro.`,
            `Before shelving, the storekeeper writes the label in the ledger: box ${slot.code}, sauce, version ${v}, date ${dayL(d).en}. Nobody opens the box to know what's inside.`,
          ),
          L(
            'Metadados (chave, versão, tipo, data, tamanho, tags) são gravados junto do objeto e indexados: é por eles que se lista e busca, nunca abrindo o conteúdo.',
            'Metadata (key, version, content type, date, size, tags) is stored with the object and indexed: listing and lookups use it, never the content.',
          ),
          'info',
          20,
        );
      }),
      go(...(wallRow(slot) ? [UP, slot.front] : [K, slot.front])),
      wait(0.6, 'work'),
      run(() => {
        a.drop();
        const crate = putCrate(w, slot, sauceColor(v), slot.code);
        glow.push({ crate, until: w.t + 6 });
        boxes.push({ def: SAUCE, v, day: d, slot, crate, out: false, gone: false, wanted: 0 });
        pending.splice(pending.indexOf(v), 1);
        updateBoard();
        w.narrate(
          'new-version',
          L(
            `Receita nova do molho: em vez de mexer na caixa antiga, chegou uma caixa nova com etiqueta "v${v}" e foi para a ${slot.code}. A v${v - 1} continua na prateleira; quem pedir "molho" agora recebe a v${v}.`,
            `New sauce recipe: instead of touching the old box, a brand-new box labelled "v${v}" went to ${slot.code}. v${v - 1} stays on the rack; whoever asks for "sauce" now gets v${v}.`,
          ),
          L(
            `PUT com versionamento ligado: a chave "molho" passa a apontar para a v${v}; as versões anteriores continuam legíveis pelo id de versão até uma regra de limpeza apagá-las.`,
            `PUT with versioning enabled: the key "molho" now points to v${v}; older versions stay readable by version id until a cleanup rule deletes them.`,
          ),
          'good',
          4,
        );
        if (sauces().length > 3 && autoCleanAt === Infinity) autoCleanAt = w.t + 5;
      }),
      run(() => after(a, slot)),
    );
    return true;
  };

  const truckDelivery = () => {
    const a = staff(w, 'stock', DOOR_IN);
    a.data.name = L('Entregador', 'Delivery');
    const ok = deliver(a, [P(2.2, 5.9), P(8.2, 5.9)], (x, sl) => x.then(go(...(wallRow(sl) ? [UP, K, DOOR_IN] : [DOOR_IN])), run(() => (x.gone = true))));
    if (!ok) {
      a.gone = true;
      return;
    }
    w.narrate(
      'arrive',
      L('Um entregador entrou pela porta dos fundos com uma caixa lacrada nova do molho. Ele vai direto ao almoxarife, não à prateleira.', 'A delivery man came through the back door with a new sealed sauce box. He goes straight to the storekeeper, not to the rack.'),
      L('Escrita de objeto: o cliente envia o objeto inteiro de uma vez (ou em partes, no multipart upload) e só depois ele fica visível sob a chave.', 'Object write: the client uploads the whole object at once (or in parts, via multipart upload) and only then does it become visible under the key.'),
      'info',
      6,
    );
  };

  // --- lifecycle cleanup: old sauce boxes go to the discard bin
  const cleanup = (keep: number, manual: boolean) => {
    if (cleaning) return;
    const list = sauces();
    const victims = list.slice(0, Math.max(0, list.length - keep)).filter((b) => !b.out && !b.wanted);
    if (!victims.length) {
      if (manual)
        w.narrate(
          'nothing',
          L(`Só há ${qty(list.length, 'caixa de molho guardada', 'caixas de molho guardadas')}: nada antigo para jogar fora.`, `Only ${qty(list.length, 'sauce box', 'sauce boxes')} on the racks: nothing old to throw out.`),
          L('A regra de ciclo de vida não encontrou versões não-correntes para expirar.', 'The lifecycle rule found no noncurrent versions to expire.'),
          'info',
          4,
        );
      return;
    }
    cleaning = true;
    const h = staff(w, 'stock', DOOR_IN);
    h.data.name = L('Faxina', 'Cleaner');
    h.hold('cloth');
    for (const b of victims) {
      b.out = true;
      h.then(
        go(...(wallRow(b.slot) ? [K, UP, b.slot.front] : [b.slot.front])),
        wait(0.6, 'work'),
        run(() => {
          w.remove(b.crate);
          b.gone = true;
          b.slot.taken = false;
          h.hold('box', b.crate.color, `v${b.v}`);
          log(today, b.slot.code, L(`molho v${b.v}`, `sauce v${b.v}`), L('descartado', 'discarded'));
          updateBoard();
          w.narrate(
            'cleanup',
            L(
              `Faxina: a caixa do molho v${b.v} saiu da ${b.slot.code} e vai para o descarte. Ficam só as versões mais novas.`,
              `Clean-out: the sauce v${b.v} box left ${b.slot.code} for the discard bin. Only the newest versions stay.`,
            ),
            L(
              'Regra de ciclo de vida (lifecycle): versões não-correntes expiram depois de N versões ou N dias, ou vão para uma camada mais barata (ex.: Glacier).',
              'Lifecycle rule: noncurrent versions expire after N versions or N days, or move to a cheaper storage class (e.g. Glacier).',
            ),
            'warn',
            3,
          );
        }),
        go(...(wallRow(b.slot) ? [UP, K, P(3.0, 6.3), BIN_FRONT] : [P(b.slot.cx, 5.6), BIN_FRONT])),
        wait(0.5, 'work'),
        run(() => {
          h.hold('cloth');
          discarded++;
          w.puff('smoke', P(1.6, 7.2), 0.7, 3);
        }),
      );
    }
    h.then(
      go(DOOR_IN),
      run(() => {
        h.gone = true;
        cleaning = false;
      }),
    );
  };

  // --- someone tries to open a sealed box to change one item
  const tinker = () => {
    if (tinkering) return;
    const target = latest(SAUCE);
    if (!target || target.out) return;
    tinkering = true;
    target.out = true;
    cook.pose = undefined;
    cook.now(
      go(...KITCHEN_IN.slice().reverse(), ...toSlot(target.slot)),
      run(() => {
        cook.pose = 'work';
        cook.think('✂️', 1.4);
        cook.say(L('Só vou trocar o sal desta caixa…', 'Just swapping the salt in this box…'), 1.6);
      }),
      wait(1.4, 'work'),
      run(() => {
        cook.pose = undefined;
        target.out = false;
        refusedOpen++;
        clerkUntil = Math.max(clerkUntil, w.t + 1.4);
        clerk.pose = 'hand';
        clerk.face(cook.pos);
        clerk.say(L('Não! Caixa lacrada não se abre. Monte uma caixa nova inteira!', 'No! Sealed boxes stay shut. Build a whole new box!'), 2.4);
        w.narrate(
          'immutable',
          L(
            'O cozinheiro tentou abrir a caixa do molho só para trocar o sal. O almoxarife barrou: aqui caixa lacrada não se abre; para mudar um item, monta-se uma caixa nova inteira.',
            'The cook tried to open the sauce box just to swap the salt. The storekeeper stopped him: sealed boxes never get opened here; to change one item you build a whole new box.',
          ),
          L(
            'Objetos são imutáveis: não existe update parcial. Mudar 1 byte significa regravar o objeto inteiro como uma nova versão (PUT completo).',
            'Objects are immutable: there is no partial update. Changing 1 byte means rewriting the whole object as a new version (a full PUT).',
          ),
          'warn',
          4,
        );
      }),
      wait(1.0),
      go(...fromSlot(target.slot), ...KITCHEN_IN, COOK_SPOT),
      run(() => cook.say(L('Montando a caixa inteira de novo…', 'Packing the whole box again…'), 2)),
      wait(3.2, 'work'),
      run(() => {
        w.narrate(
          'rebuild',
          L('Por causa de uma pitada de sal, o cozinheiro montou e lacrou uma caixa inteira nova. Agora ela vai ao almoxarife ganhar etiqueta.', 'For one pinch of salt, the cook packed and sealed a whole new box. Now it goes to the storekeeper for a label.'),
          L('O custo da imutabilidade: alterar 1 KB de um objeto de 5 GB exige regravar os 5 GB. Em troca: leituras simples, cache fácil e nenhuma escrita pela metade.', 'The cost of immutability: changing 1 KB of a 5 GB object rewrites all 5 GB. In return: simple reads, easy caching and no half-written objects.'),
          'info',
          4,
        );
        const ok = deliver(cook, [P(11.0, 2.7), ...KITCHEN_IN.slice().reverse(), J, K], (a, sl) =>
          a.then(
            go(...(wallRow(sl) ? [UP, K, J] : [K, J]), ...KITCHEN_IN, COOK_SPOT),
            run(() => {
              tinkering = false;
            }),
          ),
        );
        if (!ok) tinkering = false;
      }),
    );
  };

  w.narrate(
    'intro',
    L(
      'No depósito dos fundos ficam caixas lacradas em estantes altas. Cada etiqueta diz o código da prateleira, o conteúdo e a data; o almoxarife só consulta o livro de etiquetas.',
      'The back stockroom keeps sealed boxes on tall racks. Each label gives the shelf code, contents and date; the storekeeper only reads the label ledger.',
    ),
    L(
      'Object Storage (S3, GCS): cada objeto é guardado inteiro sob bucket + chave, com metadados. Não há pastas de verdade nem edição no lugar; o acesso é por chave via HTTP.',
      'Object Storage (S3, GCS): each object is stored whole under bucket + key, with metadata. There are no real folders and no in-place edits; access is by key over HTTP.',
    ),
  );

  return {
    act(id) {
      if (id === 'nova-receita') truckDelivery();
      if (id === 'trocar-item') tinker();
      if (id === 'faxina') cleanup(1, true);
    },
    tick(dt) {
      const waiting = line.length + deskLine.length;
      for (let n = w.arrivals(dt, 0.9); n > 0; n--) if (waiting < 9) counter.admit(s.customer());
      counter.tick(dt);
      w.every('truck', 30, truckDelivery);
      if (w.t >= autoCleanAt) {
        autoCleanAt = Infinity;
        cleanup(2, false);
      }
      if (w.t > clerkUntil + 0.3 && !tinkering) clerk.pose = undefined;
      if (!tinkering) cook.pose = pads.some((p) => !p.hidden) ? 'work' : undefined;
      for (const g of glow) g.crate.hi = w.t < g.until;
      door.open = w.actors.some((a) => a.role === 'stock' && Math.hypot(a.x - DOOR_IN.x, a.y - DOOR_IN.y) < 0.9);
      if (orders.length >= 5)
        w.narrate(
          'rush',
          L(
            `${orders.length} comandas esperando kit no trilho: os corredores fazem fila no balcão do almoxarife e a bancada não para.`,
            `${orders.length} tickets waiting for kits on the rail: runners queue at the storekeeper's desk and the workbench never rests.`,
          ),
          L(
            'Leituras paralelas escalam bem no Object Storage, mas cada GET tem latência de rede alta; por isso se põe CDN/cache na frente e se lê em paralelo por faixas.',
            'Parallel reads scale well on Object Storage, but each GET has high network latency; that is why a CDN/cache sits in front and large reads use parallel byte ranges.',
          ),
          'warn',
          16,
        );
      w.stat('fetched', L('Caixas buscadas', 'Boxes fetched'), fetched, 'good');
      w.stat('waiting', L('Comandas esperando kit', 'Tickets waiting for a kit'), orders.length, orders.length >= 5 ? 'warn' : undefined);
      w.stat('versions', L('Versões do molho guardadas', 'Sauce versions kept'), sauces().length, sauces().length > 3 ? 'warn' : undefined);
      w.stat('discarded', L('Caixas descartadas', 'Boxes discarded'), discarded);
      w.stat('opened', L('Caixas abertas para mexer', 'Boxes opened to edit'), 0, 'good');
      w.stat('refused', L('Tentativas barradas', 'Attempts stopped'), refusedOpen, refusedOpen ? 'warn' : undefined);
    },
  };
}

// ------------------------------------------------------------------ scene 1 · distributed file system (volumes in rooms)

const VOL_COLORS = [COLORS.blue, COLORS.lettuce, COLORS.orange, COLORS.purple, COLORS.teal, COLORS.pink];
const ROOMS = ['A', 'B', 'C'];

interface Copy {
  vol: number;
  sala: number;
  slot: Slot | null;
  crate: Prop | null;
  state: 'shelf' | 'out' | 'desk' | 'moving' | 'lost';
}

type Job = { kind: 'copy' | 'move' | 'shelve'; copy: Copy; to: Slot; toSala: number };

function buildVolumes(w: World): Runtime {
  const s = shop(w, { room: { x: 1, y: 1, w: 13, d: 8 }, doorX: 12 });
  s.roomProp.zones = [
    { x: 4, y: 1, w: 3, d: 3, floor: 'wood' },
    { x: 7, y: 1, w: 3, d: 3, floor: 'tile' },
    { x: 10, y: 1, w: 3, d: 3, floor: 'stone' },
    { x: 8, y: 4, w: 6, d: 3, floor: 'kitchen' },
  ];
  w.add({ kind: 'plant', x: 13.1, y: 1.2 });

  // --- three reading rooms, each with its own rack of volumes
  const salas = ROOMS.map((name, i) => {
    const x = 4 + i * 3;
    const slots = shelfSlots(w, name, x + 0.15, 1, 3, 2, 2.55, 2.7);
    w.add({ kind: 'sign', x: x + 0.4, y: 1, z: 1.55, len: 2.2, text: L(`Sala ${name}`, `Room ${name}`) });
    const water = w.add<Prop>({ kind: 'floorMark', x, y: 1, w: 3, d: 3, color: '#3f7cc4', hidden: true });
    const drips = [0.6, 1.5, 2.4].map((dx) => w.add<Prop>({ kind: 'emoji', x: x + dx - 0.5, y: 1.9, z: 2, e: '💧', size: 11, hidden: true }));
    return { i, name, x, slots, water, drips, flooded: false, dryAt: 0 };
  });

  // --- librarian corner: catalogue on the wall, card box on the desk
  const catalogue = w.add<Prop>({ kind: 'chalk', x: 1.15, y: 1, face: 'x', len: 2.7, z: 0.3, h: 1.95, title: L('Catálogo dos volumes', 'Volume catalogue'), lines: [] });
  counterRow(w, 2.2, 4.4, 2, 'y', 'wood');
  const cards = w.add<Prop>({ kind: 'cards', x: 2.2, y: 4.5, z: 0.9, n: 6, colors: VOL_COLORS, hi: [] as number[] });
  const deskBook = w.add<Prop>({ kind: 'book', x: 2.2, y: 5.5, z: 0.9, color: '#2a3f66', label: L('Fichas', 'Cards') });
  const DESK_SPOT = P(1.7, 5.4);
  const librarian = staff(w, 'advisor', DESK_SPOT);
  librarian.data.name = L('Bibliotecária', 'Librarian');
  const deskLine = new Line([P(3.65, 5.4), P(3.65, 6.15), P(3.65, 6.9), P(4.3, 7.6)], 0.75);

  // --- copy desk with the returns basket
  counterRow(w, 4.5, 5.6, 2, 'x', 'wood');
  w.add({ kind: 'sign', x: 4.5, y: 5.6, z: 1.65, len: 2, text: L('Mesa de cópias', 'Copy desk') });
  const copyBook = w.add<Prop>({ kind: 'book', x: 4.6, y: 5.6, z: 0.9, color: '#7a3b2e', label: '', hidden: true });
  const basket = w.add<Prop>({ kind: 'basket', x: 5.6, y: 5.6, z: 0.9, items: 0, item: 'book', itemColor: '#7a3b2e' });
  const HELPER_HOME = P(5.5, 5.15);
  const helper = staff(w, 'runner', HELPER_HOME, 3.3);
  helper.data.name = L('Ajudante', 'Helper');

  // --- kitchen + order counter
  counterRow(w, 8, 5.4, 6, 'x');
  w.add({ kind: 'griddle', x: 9, y: 5.4, patties: [{ c: 0.3 }, { c: 0.6 }] });
  w.add({ kind: 'fryer', x: 10, y: 5.4, busy: true });
  const lecterns = [11, 12].map((x) => w.add<Prop>({ kind: 'book', x, y: 5.4, z: 0.9, color: '#555', label: '', hidden: true }));
  const reg = w.add<Prop>({ kind: 'register', x: 13, y: 5.4, z: 0.9 });
  const rail = w.add<Prop>({ kind: 'rail', x: 8.6, y: 5.4, w: 4, face: 'x', z: 1.75, max: 8, tickets: [] as Ticket[] });
  const cashier = staff(w, 'cashier', P(13.5, 4.95));
  const seating = new Seating(w, [P(6.4, 7.2)]);
  const tickets: { vol: number; ticket: Ticket }[] = [];
  let orderNo = 30;
  const counter = new Counter(w, s, new Line([P(13.5, 6.8), P(12.2, 7.6), P(9.4, 7.6)], 0.7), cashier, {
    reg,
    service: () => w.between(1.4, 2.1),
    seating,
    patience: 20,
    onServed: () => {
      if (tickets.length < 8) {
        const vol = 1 + Math.floor(w.random() * 6);
        orderNo++;
        tickets.push({ vol, ticket: { n: orderNo % 100, color: VOL_COLORS[vol - 1] } });
        rail.tickets = tickets.map((t) => t.ticket);
      }
    },
  });

  // --- copies of each volume
  const copies: Copy[] = [];
  const rehome = (c: Copy, sala: number, slot: Slot) => {
    c.sala = sala;
    c.slot = slot;
    slot.taken = true;
    c.crate = putCrate(w, slot, VOL_COLORS[c.vol - 1], `Vol.${c.vol}`);
    c.state = 'shelf';
  };
  const unshelve = (c: Copy) => {
    if (c.crate) w.remove(c.crate);
    if (c.slot) c.slot.taken = false;
    c.crate = null;
    c.slot = null;
  };
  const placement: [number, number][] = [
    [1, 0],
    [1, 1],
    [2, 1],
    [2, 2],
    [3, 0],
    [3, 2],
    [4, 0],
    [4, 1],
    [5, 1],
    [5, 2],
    [6, 2],
    [6, 0],
  ];
  for (const [vol, sala] of placement) {
    const c: Copy = { vol, sala, slot: null, crate: null, state: 'shelf' };
    copies.push(c);
    rehome(c, sala, salas[sala].slots.find((sl) => !sl.taken)!);
  }
  const freeSlot = (sala: number) => salas[sala].slots.find((sl) => !sl.taken);
  let job: Job | null = null;
  const inRoom = (c: Copy) => c.state === 'shelf' || c.state === 'out';
  const hasVol = (sala: number, vol: number) => copies.some((c) => c.vol === vol && c.sala === sala && inRoom(c)) || (!!job && job.toSala === sala && job.copy.vol === vol);
  const alive = (vol: number) => copies.filter((c) => c.vol === vol && c.state !== 'lost').length + (job?.kind === 'copy' && job.copy.vol === vol ? 1 : 0);
  const targetSala = (vol: number): number | undefined => {
    let best: number | undefined;
    let bestLoad = 99;
    for (const r of salas) {
      if (r.flooded || hasVol(r.i, vol) || !freeSlot(r.i)) continue;
      const load = r.slots.filter((sl) => sl.taken).length;
      if (load < bestLoad) {
        best = r.i;
        bestLoad = load;
      }
    }
    return best;
  };
  const shelfCopy = (vol: number) => {
    const list = copies.filter((c) => c.vol === vol && c.state === 'shelf' && !salas[c.sala].flooded);
    return list.length ? w.pick(list) : undefined;
  };
  const lostFrom = new Set<number>();
  let rebalance = 0;
  let copiesMade = 0;
  let dishes = 0;
  let libAway = false;
  let wantCover = false;
  let helperAtDesk = false;
  let deskUntil = 0;
  let cardsHiUntil = 0;
  let wasShort = false;
  let coverAt = Infinity;
  const soggy: { crate: Prop; slot: Slot; at: number }[] = [];

  const deskAgent = (): Actor | null => {
    if (!libAway && librarian.near(DESK_SPOT, 0.3)) return librarian;
    if (helperAtDesk && helper.near(DESK_SPOT, 0.3)) return helper;
    return null;
  };

  // --- cooks: ticket → librarian → room → reading stand → back to the room
  const cooks = [P(9.5, 4.95), P(10.5, 4.95)].map((home, i) => {
    const c = staff(w, 'cook', home);
    c.data.home = home;
    c.data.read = P(11.5 + i, 4.95);
    c.data.lectern = lecterns[i];
    return c;
  });
  const askReady = (c: Actor) => deskLine.frontReady() === c && !!deskAgent() && w.t >= deskUntil && !!shelfCopy(c.data.vol as number);
  const cookLoop = (c: Actor) => {
    c.then(
      go(c.data.home),
      until(() => tickets.length > 0),
      run(() => {
        const t = tickets.shift()!;
        rail.tickets = tickets.map((x) => x.ticket);
        c.data.vol = t.vol;
        c.hold('ticket', VOL_COLORS[t.vol - 1]);
        c.now(go(P(4.6, 4.8)), run(() => deskLine.join(c)), until(() => askReady(c)), run(() => borrow(c)));
      }),
    );
  };
  const borrow = (c: Actor) => {
    const vol = c.data.vol as number;
    const agent = deskAgent()!;
    const copy = shelfCopy(vol)!;
    copy.state = 'out';
    deskUntil = w.t + 1.6;
    cardsHiUntil = w.t + 1.8;
    cards.hi = [vol - 1];
    deskBook.label = `Vol.${vol}`;
    agent.pose = 'count';
    c.say(L(`Volume ${vol}, por favor!`, `Volume ${vol}, please!`), 1.3);
    const lectern = c.data.lectern as Prop;
    c.now(
      wait(1.0, 'talk'),
      run(() => {
        const where = ROOMS[copy.sala];
        const rooms = copies.filter((x) => x.vol === vol && inRoom(x)).map((x) => ROOMS[x.sala]);
        agent.pose = 'point';
        agent.face(copy.slot!.front);
        agent.say(L(`Volume ${vol}: Sala ${where}.`, `Volume ${vol}: Room ${where}.`), 1.6);
        deskLine.leave(c);
        if (lostFrom.has(vol))
          w.narrate(
            'failover',
            L(
              `Pediram o volume ${vol}. A cópia da Sala A estragou, então a ficha só mostra a Sala ${where} e a bibliotecária mandou direto para lá. O cozinheiro nem percebeu a enchente.`,
              `Someone asked for volume ${vol}. The Room A copy was ruined, so the card only shows Room ${where} and the librarian sent him straight there. The cook never noticed the flood.`,
            ),
            L(
              'Leitura com a réplica sobrevivente: o namenode só devolve datanodes vivos. Perder um nó não interrompe as leituras enquanto houver outra réplica do bloco.',
              'Reading from the surviving replica: the namenode only returns live datanodes. Losing a node does not stop reads while another replica of the block exists.',
            ),
            'good',
            10,
          );
        else
          w.narrate(
            'lookup',
            L(
              `Um cozinheiro pediu o volume ${vol}. A bibliotecária olhou a ficha ("Sala ${rooms.join(' e Sala ')}") e apontou a Sala ${where}; ele mesmo vai buscar o livro.`,
              `A cook asked for volume ${vol}. The librarian checked the card ("Room ${rooms.join(' and Room ')}") and pointed to Room ${where}; he fetches the book himself.`,
            ),
            L(
              'O cliente pergunta ao namenode onde está o bloco e lê direto do datanode: os dados nunca passam pela mesa do namenode, que só guarda o mapa bloco → nós.',
              'The client asks the namenode where the block lives and reads straight from the datanode: data never flows through the namenode, which only keeps the block → nodes map.',
            ),
            'info',
            16,
          );
      }),
      go(copy.slot!.front),
      wait(0.5, 'work'),
      run(() => {
        if (copy.crate) copy.crate.hidden = true;
        c.hold('book', VOL_COLORS[vol - 1], String(vol));
      }),
      go(c.data.read),
      run(() => {
        c.drop();
        lectern.hidden = false;
        lectern.color = VOL_COLORS[vol - 1];
        lectern.label = `Vol.${vol}`;
        c.pose = 'work';
      }),
      wait(3.0, 'work'),
      run(() => {
        lectern.hidden = true;
        c.pose = undefined;
        dishes++;
        w.puff('steam', P(9.5, 5.9), 1.1, 3);
        c.hold('book', VOL_COLORS[vol - 1], String(vol));
        giveBack(c, copy);
      }),
    );
  };
  const toBasket = (c: Actor, copy: Copy) => {
    c.now(
      go(P(6.1, 5.15)),
      wait(0.4, 'work'),
      run(() => {
        unshelve(copy);
        copy.state = 'desk';
        c.drop();
        w.narrate(
          'basket',
          L(
            `Um cozinheiro voltou com o volume ${copy.vol}, mas a sala dele alagou: deixou o livro no cesto da mesa de cópias para o ajudante guardar em outra sala.`,
            `A cook came back with volume ${copy.vol}, but its room flooded: he left the book in the copy desk basket for the helper to shelve elsewhere.`,
          ),
          L('Um bloco que estava em trânsito vira uma réplica avulsa: o namenode a registra de novo num datanode saudável.', 'A block that was in flight becomes a loose replica: the namenode registers it again on a healthy datanode.'),
          'info',
          10,
        );
      }),
      go(c.data.home),
      run(() => cookLoop(c)),
    );
  };
  const giveBack = (c: Actor, copy: Copy) => {
    if (salas[copy.sala].flooded) return toBasket(c, copy);
    c.now(
      go(copy.slot!.front),
      wait(0.4, 'work'),
      run(() => {
        if (salas[copy.sala].flooded) return toBasket(c, copy);
        if (copy.crate) copy.crate.hidden = false;
        copy.state = 'shelf';
        c.drop();
        c.now(go(c.data.home), run(() => cookLoop(c)));
      }),
    );
  };
  cooks.forEach(cookLoop);

  // --- helper: re-copies missing volumes, shelves loose books, rebalances
  const nextJob = (): Job | null => {
    const loose = copies.find((c) => c.state === 'desk');
    if (loose) {
      const t = targetSala(loose.vol);
      if (t !== undefined) return { kind: 'shelve', copy: loose, toSala: t, to: freeSlot(t)! };
    }
    for (let vol = 1; vol <= 6; vol++) {
      if (alive(vol) >= 2) continue;
      const src = shelfCopy(vol);
      const t = targetSala(vol);
      if (src && t !== undefined) return { kind: 'copy', copy: src, toSala: t, to: freeSlot(t)! };
    }
    if (rebalance > 0 && !salas[0].flooded && freeSlot(0)) {
      for (let vol = 1; vol <= 6; vol++) {
        if (hasVol(0, vol)) continue;
        const src = copies.find((c) => c.vol === vol && c.state === 'shelf' && c.sala !== 0);
        if (src) return { kind: 'move', copy: src, toSala: 0, to: freeSlot(0)! };
      }
      rebalance = 0;
    }
    return null;
  };
  const finish = () => {
    job = null;
    helper.drop();
    helper.now(go(HELPER_HOME), run(helperLoop));
  };
  const place = (c: Copy, sala: number, slot: Slot) => {
    if (salas[sala].flooded) {
      slot.taken = false;
      c.state = 'desk';
      return;
    }
    slot.taken = false;
    rehome(c, sala, slot);
  };
  const doJob = (j: Job) => {
    job = j;
    j.to.taken = true;
    const vol = j.copy.vol;
    const color = VOL_COLORS[vol - 1];
    const deliverTo = () => [
      run(() => helper.hold('book', color, String(vol))),
      go(j.to.front),
      wait(0.5, 'work'),
      run(() => {
        if (j.kind === 'copy') {
          const fresh: Copy = { vol, sala: j.toSala, slot: null, crate: null, state: 'desk' };
          copies.push(fresh);
          place(fresh, j.toSala, j.to);
          copiesMade++;
        } else place(j.copy, j.toSala, j.to);
        if (alive(vol) >= 2) lostFrom.delete(vol);
      }),
      run(finish),
    ];
    if (j.kind === 'copy') {
      const src = j.copy;
      src.state = 'out';
      w.narrate(
        'recopy',
        L(
          `A bibliotecária mandou o ajudante copiar o volume ${vol} da Sala ${ROOMS[src.sala]} para a Sala ${ROOMS[j.toSala]}.`,
          `The librarian sent the helper to copy volume ${vol} from Room ${ROOMS[src.sala]} to Room ${ROOMS[j.toSala]}.`,
        ),
        L(
          'Re-replicação: o namenode percebe blocos sub-replicados e manda um datanode vivo copiar o bloco para outro nó até voltar ao fator de replicação.',
          'Re-replication: the namenode spots under-replicated blocks and tells a live datanode to copy the block to another node until the replication factor is back.',
        ),
        'warn',
        6,
      );
      helper.now(
        go(src.slot!.front),
        wait(0.5, 'work'),
        run(() => {
          if (src.crate) src.crate.hidden = true;
          helper.hold('book', color, String(vol));
        }),
        go(HELPER_HOME),
        run(() => {
          helper.drop();
          copyBook.hidden = false;
          copyBook.color = color;
          copyBook.label = `Vol.${vol}`;
        }),
        wait(2.0, 'work'),
        run(() => {
          copyBook.hidden = true;
          w.puff('note', P(5.1, 6.1), 1.2, 3);
          helper.hold('book', color, String(vol));
        }),
        go(src.slot!.front),
        wait(0.4, 'work'),
        run(() => {
          if (salas[src.sala].flooded) {
            unshelve(src);
            src.state = 'desk';
          } else {
            if (src.crate) src.crate.hidden = false;
            src.state = 'shelf';
          }
        }),
        ...deliverTo(),
      );
    } else if (j.kind === 'shelve') {
      j.copy.state = 'moving';
      helper.now(go(P(6.1, 5.15)), wait(0.4, 'work'), ...deliverTo());
    } else {
      const src = j.copy;
      rebalance--;
      w.narrate(
        'rebalance',
        L(
          `A Sala A secou. O ajudante leva o volume ${vol} da Sala ${ROOMS[src.sala]} para lá, para as salas ficarem equilibradas.`,
          `Room A dried out. The helper carries volume ${vol} from Room ${ROOMS[src.sala]} over there so the rooms stay balanced.`,
        ),
        L('Um nó recuperado volta vazio; o balanceador move blocos para equilibrar o uso de disco entre os datanodes.', 'A recovered node comes back empty; the balancer moves blocks to even out disk usage across datanodes.'),
        'info',
        12,
      );
      helper.now(
        go(src.slot!.front),
        wait(0.5, 'work'),
        run(() => {
          src.state = 'moving';
          unshelve(src);
        }),
        ...deliverTo(),
      );
    }
  };
  const cover = () => {
    wantCover = false;
    helper.now(
      go(P(4.2, 4.2), P(1.7, 4.1), DESK_SPOT),
      run(() => {
        if (!libAway) {
          helper.now(go(P(1.7, 4.1), P(4.2, 4.2), HELPER_HOME), run(helperLoop));
          return;
        }
        helperAtDesk = true;
        helper.hold('book', '#2a3f66');
        w.narrate(
          'cover',
          L('O ajudante assumiu a mesa com o caderno-reserva do catálogo e voltou a apontar as salas.', 'The helper took over the desk with the spare catalogue notebook and started pointing to rooms again.'),
          L('Failover para o namenode standby, que acompanha o journal de edições e tem o mesmo mapa de blocos. Sem ele, o cluster inteiro para.', 'Failover to the standby namenode, which tails the edit journal and holds the same block map. Without it, the whole cluster stops.'),
          'good',
          4,
        );
      }),
    );
  };
  let pendingJob: Job | null = null;
  const helperLoop = () => {
    helper.then(
      go(HELPER_HOME),
      until(() => {
        if (wantCover && libAway) return true;
        pendingJob = nextJob();
        return !!pendingJob;
      }),
      run(() => {
        if (wantCover && libAway) cover();
        else if (pendingJob) doJob(pendingJob);
      }),
    );
  };
  helperLoop();

  const flood = () => {
    const A = salas[0];
    if (A.flooded) {
      A.dryAt = Math.max(A.dryAt, w.t + 10);
      return;
    }
    A.flooded = true;
    A.dryAt = w.t + 24;
    A.water.hidden = false;
    for (const d of A.drips) d.hidden = false;
    const lost: number[] = [];
    for (const c of copies) {
      if (c.sala !== 0 || c.state !== 'shelf') continue;
      c.state = 'lost';
      lost.push(c.vol);
      lostFrom.add(c.vol);
      if (c.crate && c.slot) {
        c.crate.color = '#7d8a96';
        soggy.push({ crate: c.crate, slot: c.slot, at: w.t + 2.5 });
      }
      c.crate = null;
      c.slot = null;
    }
    librarian.say(L('A Sala A alagou! Vou riscar a Sala A das fichas.', 'Room A flooded! Crossing Room A off the cards.'), 2.4);
    w.narrate(
      'flood',
      lost.length
        ? L(
            `A Sala A alagou! Os volumes ${lost.join(', ')} de lá ficaram encharcados. A bibliotecária risca "Sala A" das fichas; cada um desses volumes ainda tem a outra cópia.`,
            `Room A flooded! Volumes ${lost.join(', ')} in there got soaked. The librarian crosses "Room A" off the cards; each of those volumes still has its other copy.`,
          )
        : L('A Sala A alagou de novo, mas estava vazia: nenhum volume se perdeu.', 'Room A flooded again, but it was empty: no volume was lost.'),
      L(
        'Falha de datanode: o namenode para de receber heartbeats, marca os blocos daquele nó como perdidos e eles ficam sub-replicados (1 de 2).',
        'Datanode failure: the namenode stops receiving heartbeats, marks that node’s blocks as lost and they become under-replicated (1 of 2).',
      ),
      'bad',
      2,
    );
  };

  const lunch = () => {
    if (libAway) return;
    libAway = true;
    librarian.now(
      go(P(1.7, 4.1), P(4.2, 4.2), P(4.2, 8.4), s.inside, s.door, P(15.2, s.walk)),
      wait(14),
      go(s.door, s.inside, P(4.2, 8.4), P(4.2, 4.2), P(1.7, 4.1), DESK_SPOT),
      run(() => {
        libAway = false;
        if (helperAtDesk) {
          helperAtDesk = false;
          helper.drop();
          helper.now(go(P(1.7, 4.1), P(4.2, 4.2), HELPER_HOME), run(helperLoop));
        }
        w.narrate('back', L('A bibliotecária voltou do almoço e reassumiu a mesa com as fichas.', 'The librarian came back from lunch and took the desk with the cards again.'), L('O namenode original volta como ativo (ou vira o novo standby).', 'The original namenode comes back as active (or becomes the new standby).'), 'info', 4);
      }),
    );
    librarian.say(L('Vou almoçar, volto já!', 'Off to lunch, back soon!'), 1.8);
    w.narrate(
      'away',
      L(
        'A bibliotecária saiu para almoçar. Os livros continuam nas salas, mas sem as fichas ninguém sabe em qual sala está cada volume: os cozinheiros ficam parados na mesa.',
        'The librarian went to lunch. The books are still in the rooms, but without the cards nobody knows which room holds each volume: cooks stall at the desk.',
      ),
      L(
        'O namenode é ponto único de falha: sem os metadados, os blocos nos datanodes ficam inacessíveis. Por isso o HDFS usa namenode standby em alta disponibilidade.',
        'The namenode is a single point of failure: without metadata, blocks on the datanodes are unreachable. That is why HDFS runs a standby namenode for high availability.',
      ),
      'bad',
      2,
    );
    coverAt = w.t + 5;
  };

  w.narrate(
    'intro',
    L(
      'A enciclopédia de receitas é grande demais para um livro só: foi dividida em 6 volumes, e cada volume tem 2 cópias em salas diferentes. A bibliotecária não guarda livros, só as fichas do catálogo.',
      'The recipe encyclopedia is too big for one book: it was split into 6 volumes, and each volume has 2 copies in different rooms. The librarian keeps no books, only the catalogue cards.',
    ),
    L(
      'Sistema de arquivos distribuído (HDFS/GFS): o arquivo é cortado em blocos grandes (64–128 MB), cada bloco replicado em datanodes diferentes; o namenode guarda só o mapa bloco → nós.',
      'Distributed file system (HDFS/GFS): a file is cut into large blocks (64–128 MB), each replicated on different datanodes; the namenode only keeps the block → nodes map.',
    ),
  );

  return {
    act(id) {
      if (id === 'sala-a') flood();
      if (id === 'folga') lunch();
    },
    tick(dt) {
      const waiting = counter.line.length;
      for (let n = w.arrivals(dt, 0.9); n > 0; n--) if (waiting < 7) counter.admit(s.customer());
      counter.tick(dt);
      if (w.t >= coverAt) {
        coverAt = Infinity;
        if (libAway) wantCover = true;
      }
      for (const r of salas) {
        if (r.flooded && w.t >= r.dryAt) {
          r.flooded = false;
          r.water.hidden = true;
          for (const d of r.drips) d.hidden = true;
          rebalance = 4;
        }
        if (r.flooded) {
          r.drips.forEach((d, k) => (d.z = 2.1 - ((w.t * 1.4 + k * 0.37) % 1) * 2.1));
          if (w.chance(dt * 3)) w.puff('steam', P(r.x + w.between(0.3, 2.7), w.between(1.4, 3.6)), 0.05, 1);
        }
      }
      for (let k = soggy.length - 1; k >= 0; k--) {
        if (w.t < soggy[k].at) continue;
        w.remove(soggy[k].crate);
        soggy[k].slot.taken = false;
        soggy.splice(k, 1);
      }
      if (w.t > cardsHiUntil) cards.hi = [];
      for (const a of [librarian, helper]) if (a.pose && w.t > deskUntil + 0.4 && (a !== helper || helperAtDesk)) a.pose = undefined;
      basket.items = copies.filter((c) => c.state === 'desk').length;
      // catalogue cards on the wall
      catalogue.lines = [1, 2, 3, 4, 5, 6].map((vol) => {
        const cs = copies.filter((c) => c.vol === vol && c.state !== 'lost');
        const pt = cs.map((c) => (inRoom(c) ? ROOMS[c.sala] : 'mesa'));
        const en = cs.map((c) => (inRoom(c) ? ROOMS[c.sala] : 'desk'));
        const going = job && job.copy.vol === vol && job.kind !== 'move' ? ` → ${ROOMS[job.toSala]}…` : '';
        const short = alive(vol) < 2 && !going;
        const text = L(`Vol ${vol}: ${pt.join(' · ')}${going}${short ? ' (falta 1)' : ''}`, `Vol ${vol}: ${en.join(' · ')}${going}${short ? ' (1 short)' : ''}`);
        return going ? { t: text, c: '#f6e7a8' } : cs.length < 2 ? { t: text, c: '#ffb36b' } : text;
      });
      const single = [1, 2, 3, 4, 5, 6].filter((v) => copies.filter((c) => c.vol === v && c.state !== 'lost').length < 2).length;
      if (single > 0) wasShort = true;
      if (wasShort && single === 0 && !job) {
        wasShort = false;
        w.narrate(
          'restored',
          L('Todos os volumes voltaram a ter 2 cópias em salas diferentes. Pode alagar mais uma sala que nenhuma receita se perde.', 'Every volume has 2 copies in different rooms again. Another room could flood and no recipe would be lost.'),
          L('Fator de replicação restaurado: o sistema volta a tolerar a perda de mais um datanode sem perder dados.', 'Replication factor restored: the system can again lose one more datanode without losing data.'),
          'good',
          4,
        );
      }
      if (deskLine.length > 0 && !deskAgent() && libAway)
        w.narrate(
          'stuck',
          L(`${qty(deskLine.length, 'cozinheiro parado', 'cozinheiros parados')} na mesa vazia, com a comanda na mão. Os livros estão a poucos passos, mas ninguém sabe a sala.`, `${qty(deskLine.length, 'cook', 'cooks')} stuck at the empty desk, ticket in hand. The books are a few steps away, but nobody knows the room.`),
          L('Sem namenode, nenhum cliente consegue abrir arquivos, mesmo com todos os datanodes saudáveis.', 'Without a namenode no client can open files, even with every datanode healthy.'),
          'bad',
          10,
        );
      if (tickets.length >= 5)
        w.narrate(
          'rush',
          L(`${tickets.length} comandas no trilho: os cozinheiros vão e voltam das salas sem parar e a fila na mesa da bibliotecária cresce.`, `${tickets.length} tickets on the rail: cooks shuttle to the rooms nonstop and the line at the librarian's desk grows.`),
          L('Cada abertura de arquivo consulta o namenode; com muitos arquivos pequenos ele vira gargalo de metadados. HDFS prefere poucos arquivos grandes.', 'Every file open hits the namenode; with many small files it becomes a metadata bottleneck. HDFS prefers few large files.'),
          'warn',
          18,
        );
      w.stat('dishes', L('Pratos feitos', 'Dishes made'), dishes, 'good');
      w.stat('single', L('Volumes com 1 cópia só', 'Volumes with a single copy'), single, single ? 'bad' : 'good');
      w.stat('copies', L('Cópias refeitas', 'Copies remade'), copiesMade);
      w.stat('queue', L('Cozinheiros na fila da mesa', 'Cooks queued at the desk'), deskLine.length, deskLine.length >= 2 ? 'warn' : undefined);
      w.stat('tickets', L('Comandas no trilho', 'Tickets on the rail'), tickets.length, tickets.length >= 5 ? 'warn' : undefined);
    },
  };
}

// ------------------------------------------------------------------ scene 2 · OLTP vs OLAP (slips and the big ledger)

const ITEMS = [
  { name: L('Burgers', 'Burgers'), color: COLORS.brown },
  { name: L('Fritas', 'Fries'), color: COLORS.mustard },
  { name: L('Shakes', 'Shakes'), color: COLORS.pink },
];

function buildCaixaArquivo(w: World): Runtime {
  const s = shop(w, { room: { x: 1, y: 1, w: 13, d: 7 }, doorX: 10 });
  s.roomProp.zones = [
    { x: 1, y: 1, w: 4, d: 4, floor: 'wood' },
    { x: 5, y: 1, w: 9, d: 2, floor: 'kitchen' },
  ];

  // --- back office: one hanging sheet per item (columns), desk with the big ledger
  const history = [
    [12, 15, 11],
    [9, 13, 10],
    [4, 6, 5],
  ];
  const sheets = ITEMS.map((it, i) => {
    const x = 1.25 + i * 1.25;
    w.add({ kind: 'sign', x, y: 1, z: 2.03, len: 1.1, h: 0.3, hang: false, size: 7, text: it.name, color: it.color });
    return w.add<Prop>({ kind: 'roll', x, y: 1, face: 'x', len: 1.1, z: 2.0, max: 6, lines: history[i].map((n, d) => L(`Dia ${d + 1}: ${n}`, `Day ${d + 1}: ${n}`)) });
  });
  counterRow(w, 1.6, 3.0, 3, 'x', 'wood');
  w.add({ kind: 'sign', x: 1.8, y: 3.0, z: 1.8, len: 2.6, text: L('Escritório', 'Back office') });
  const ledger = w.add<Prop>({ kind: 'book', x: 2.4, y: 3.0, z: 0.9, color: '#3d4a2e', label: L('Dia 4', 'Day 4'), lines: 6 });
  const CLERK_HOME = P(3.1, 2.55);
  const OWNER_HOME = P(4.45, 2.3);
  const clerk = staff(w, 'advisor', CLERK_HOME);
  clerk.data.name = L('Auxiliar do escritório', 'Office clerk');
  const owner = staff(w, 'manager', OWNER_HOME);
  owner.data.name = L('Dono', 'Owner');

  // --- kitchen
  counterRow(w, 6, 1, 8, 'x');
  w.add({ kind: 'griddle', x: 7, y: 1, patties: [{ c: 0.3 }, { c: 0.7 }, { c: 0.5 }] });
  w.add({ kind: 'fryer', x: 9, y: 1, busy: true });
  w.add({ kind: 'griddle', x: 11, y: 1, patties: [{ c: 0.6 }, { c: 0.2 }] });
  w.add({ kind: 'shake', x: 13, y: 1, z: 0 });
  staff(w, 'cook', P(7.5, 2.3)).pose = 'work';
  staff(w, 'cook', P(11.5, 2.3)).pose = 'work';

  // --- two registers, each with its slip box
  counterRow(w, 6, 3.8, 8, 'x', 'red');
  const regs = [8, 11].map((x, i) => w.add<Prop>({ kind: 'register', x, y: 3.8, z: 0.9, label: String(i + 1) }));
  const drawers = [7, 12].map((x) => w.add<Prop>({ kind: 'drawer', x, y: 3.8, z: 0.9, slips: 5, open: false }));
  [7.6, 10.6].forEach((x, i) => w.add({ kind: 'sign', x, y: 3.8, z: 1.75, len: 1.4, text: L(`Caixa ${i + 1}`, `Register ${i + 1}`) }));
  const cashiers = [8.5, 11.5].map((x) => staff(w, 'cashier', P(x, 3.35)));
  const seating = new Seating(w, [P(1.9, 5.9), P(4.3, 5.9)]);
  const DRAWER_SPOTS = [P(7.5, 3.3), P(12.5, 3.3)];
  const OWNER_DRAWER = P(7.15, 3.3);

  const slipsTotal = [40, 38];
  const today = [
    [0, 0, 0],
    [0, 0, 0],
  ];
  let day = 4;
  let naiveActive = false;
  let naiveLeft = 0;
  let blockedSecs = 0;
  let etl = false;
  let reports = 0;
  let nextItem = 1;

  const lines = [
    new Line([P(8.5, 5.2), P(8.5, 6.3), P(7.3, 7.2), P(6.2, 7.4)], 0.68),
    new Line([P(11.5, 5.2), P(11.5, 6.3), P(12.7, 7.2), P(13.6, 7.4)], 0.68),
  ];
  const counters = [0, 1].map(
    (i) =>
      new Counter(w, s, lines[i], cashiers[i], {
        reg: regs[i],
        seating,
        patience: 16,
        service: () => w.between(1.2, 1.9),
        blocked: () => i === 0 && naiveActive,
        onServed: () => {
          const items = [1 + (w.chance(0.4) ? 1 : 0), w.chance(0.7) ? 1 + (w.chance(0.3) ? 1 : 0) : 0, w.chance(0.35) ? 1 : 0];
          items.forEach((n, k) => (today[i][k] += n));
          slipsTotal[i]++;
          drawers[i].slips = Math.min(5, (drawers[i].slips as number) + 1);
          w.puff('note', P(i === 0 ? 7.5 : 12.5, 4.3), 1.2, 1);
          w.narrate(
            'slip',
            L(
              `Venda anotada num bloquinho e jogada na caixinha do Caixa ${i + 1}: um papel curto, escrito em 2 segundos, sem atrapalhar a fila.`,
              `Sale written on a slip and dropped in Register ${i + 1}'s slip box: one short note, written in 2 seconds, without holding up the line.`,
            ),
            L(
              'OLTP: muitas transações curtas (INSERT de uma linha por venda), índices pequenos e latência baixa. O banco do caixa é otimizado para escrever rápido, não para somar o mês.',
              'OLTP: many short transactions (one-row INSERT per sale), small indexes and low latency. The register database is tuned for fast writes, not for summing the month.',
            ),
            'info',
            40,
          );
        },
      }),
  );

  // --- the shift close: copy the day's slips into the per-item sheets, away from the registers
  const closeShift = (manual: boolean) => {
    if (etl) return;
    etl = true;
    const carried = [0, 0, 0];
    const grab = (i: number) =>
      run(() => {
        today[i].forEach((n, k) => (carried[k] += n));
        today[i] = [0, 0, 0];
        clerk.hold('box', '#e8d9a8', String(carried.reduce((a, b) => a + b, 0)));
        w.puff('note', DRAWER_SPOTS[i], 1.2, 2);
      });
    clerk.now(
      go(P(5.3, 2.9), P(7.4, 2.9), DRAWER_SPOTS[0]),
      until(() => !naiveActive),
      wait(0.6, 'work'),
      grab(0),
      go(P(7.7, 2.9), P(12.3, 2.9), DRAWER_SPOTS[1]),
      wait(0.6, 'work'),
      grab(1),
      run(() =>
        w.narrate(
          'etl-pick',
          L(
            manual
              ? 'Fechamento antecipado: o auxiliar passou nos dois caixas e levou as cópias carbono dos bloquinhos do dia. Os caixas nem pararam de atender.'
              : 'Fim do turno: o auxiliar passou nos dois caixas e levou as cópias carbono dos bloquinhos do dia. Os caixas nem pararam de atender.',
            manual
              ? 'Early close: the clerk stopped by both registers and took the carbon copies of the day’s slips. The registers never stopped serving.'
              : 'End of shift: the clerk stopped by both registers and took the carbon copies of the day’s slips. The registers never stopped serving.',
          ),
          L(
            'ETL — Extract: os dados novos saem do banco transacional (cópia/CDC), sem segurar locks nem competir com as vendas.',
            'ETL — Extract: new rows leave the transactional database (snapshot/CDC) without holding locks or competing with sales.',
          ),
          'info',
          4,
        ),
      ),
      go(P(12.3, 2.9), P(5.3, 2.9), CLERK_HOME),
      run(() => {
        clerk.drop();
        clerk.data.copyLeft = 1.8 + Math.min(4, carried.reduce((a, b) => a + b, 0) * 0.08);
      }),
      until((dt) => (clerk.data.copyLeft -= dt) <= 0, 'work'),
      run(() => {
        carried.forEach((n, k) => {
          const ls = sheets[k].lines as L[];
          ls.push(L(`Dia ${day}: ${n}`, `Day ${day}: ${n}`));
          if (ls.length > 6) ls.shift();
          history[k].push(n);
        });
        day++;
        ledger.label = L(`Dia ${day}`, `Day ${day}`);
        ledger.lines = Math.min(12, (ledger.lines as number) + 2);
        etl = false;
        w.narrate(
          'etl-load',
          L(
            `No escritório, o auxiliar somou o dia por item e escreveu uma linha em cada folha: ${carried[0]} burgers, ${carried[1]} fritas, ${carried[2]} shakes.`,
            `In the office, the clerk totalled the day per item and wrote one line on each sheet: ${carried[0]} burgers, ${carried[1]} fries, ${carried[2]} shakes.`,
          ),
          L(
            'ETL — Transform + Load: agrega (soma por item/dia), padroniza e carrega no data warehouse em lote, fora do caminho das transações.',
            'ETL — Transform + Load: aggregate (sum per item/day), clean up and bulk-load into the data warehouse, off the transactions’ path.',
          ),
          'good',
          4,
        );
        analyse();
      }),
      go(CLERK_HOME),
    );
  };

  const analyse = () => {
    if (naiveActive || owner.data.naive) return;
    const k = nextItem;
    nextItem = (nextItem + 1) % 3;
    const col = history[k];
    const total = col.reduce((a, b) => a + b, 0);
    const last = col[col.length - 1];
    const prev = col.slice(0, -1).reduce((a, b) => a + b, 0) / Math.max(1, col.length - 1);
    const pct = Math.round(((last - prev) / Math.max(1, prev)) * 100);
    const spot = P(1.8 + k * 1.25, 1.75);
    owner.now(
      go(spot),
      run(() => {
        owner.pose = 'point';
        owner.face(P(spot.x, 1));
        owner.say(
          L(`${ITEMS[k].name.pt}: ${total} em ${col.length} dias, ${pct >= 0 ? '+' : ''}${pct}% hoje.`, `${ITEMS[k].name.en}: ${total} in ${col.length} days, ${pct >= 0 ? '+' : ''}${pct}% today.`),
          2.6,
        );
        reports++;
        w.narrate(
          'olap',
          L(
            `O dono quer o total de ${ITEMS[k].name.pt.toLowerCase()}: lê só a folha de ${ITEMS[k].name.pt.toLowerCase()}, de cima a baixo, com calma, sem encostar nos caixas.`,
            `The owner wants total ${ITEMS[k].name.en.toLowerCase()}: he reads only the ${ITEMS[k].name.en.toLowerCase()} sheet, top to bottom, calmly, without touching the registers.`,
          ),
          L(
            'OLAP em armazenamento colunar: a consulta lê só a coluna agregada, comprimida e contígua, em vez de varrer linhas inteiras. Leituras analíticas no warehouse não competem com as transações.',
            'OLAP on columnar storage: the query reads only the aggregated column, compressed and contiguous, instead of scanning whole rows. Analytical reads on the warehouse never compete with transactions.',
          ),
          'good',
          4,
        );
      }),
      wait(2.4, 'point'),
      run(() => (owner.pose = undefined)),
      go(OWNER_HOME),
    );
  };

  const naive = () => {
    if (naiveActive || owner.data.naive) return;
    owner.data.naive = true;
    owner.pose = undefined;
    owner.now(
      go(P(5.3, 2.9), P(7.0, 2.9), OWNER_DRAWER),
      run(() => {
        naiveActive = true;
        naiveLeft = Math.min(16, 3 + slipsTotal[0] * 0.12);
        drawers[0].open = true;
        drawers[0].slips = 5;
        owner.pose = 'count';
        owner.say(L('Me dá essa caixinha, vou somar o mês aqui mesmo…', 'Hand me that slip box, I’ll sum the month right here…'), 2.2);
        cashiers[0].say(L('Mas eu preciso dela para anotar as vendas!', 'But I need it to write the sales!'), 2.2);
        w.narrate(
          'naive',
          L(
            `O dono pegou a caixinha do Caixa 1 (${slipsTotal[0]} bloquinhos do mês) e está somando ali no balcão, papel por papel. Sem a caixinha, o caixa não consegue anotar nenhuma venda.`,
            `The owner grabbed Register 1’s slip box (${slipsTotal[0]} slips this month) and is summing them right at the counter, slip by slip. Without the box, the cashier can’t write a single sale.`,
          ),
          L(
            'Consulta analítica pesada direto no banco OLTP: um full scan de milhares de linhas disputa CPU, I/O e locks com as transações curtas, e a latência das vendas dispara.',
            'A heavy analytical query straight on the OLTP database: a full scan over thousands of rows fights short transactions for CPU, I/O and locks, and sale latency explodes.',
          ),
          'bad',
          3,
        );
      }),
      until((dt) => {
        naiveLeft -= dt;
        if (w.chance(dt * 1.2)) owner.think(w.pick(['🧮', '📄', '🤔']), 1);
        return naiveLeft <= 0;
      }, 'count'),
      run(() => {
        naiveActive = false;
        drawers[0].open = false;
        owner.pose = undefined;
        owner.data.naive = false;
        owner.say(L('Pronto… mas olha o tamanho da fila.', 'Done… but look at that line.'), 2);
        w.narrate(
          'naive-done',
          L(
            `O dono devolveu a caixinha. Enquanto ele somava, a fila do Caixa 1 chegou a ${lines[0].length} pessoas.`,
            `The owner gave the slip box back. While he was summing, Register 1’s line reached ${lines[0].length} people.`,
          ),
          L(
            'Por isso relatórios rodam numa réplica de leitura ou no data warehouse, nunca no primário que atende as vendas.',
            'That is why reports run on a read replica or in the data warehouse, never on the primary serving sales.',
          ),
          'warn',
          3,
        );
      }),
      go(P(7.0, 2.9), P(5.3, 2.9), OWNER_HOME),
    );
  };

  w.narrate(
    'intro',
    L(
      'Na frente, cada venda vira um bloquinho rápido na caixinha do caixa. Lá atrás, o escritório tem o livro grande: uma folha pendurada por item, com o total de cada dia.',
      'Up front, every sale becomes a quick slip in the register’s box. In the back, the office keeps the big ledger: one hanging sheet per item, with each day’s total.',
    ),
    L(
      'OLTP x OLAP: o banco transacional recebe muitas escritas pequenas; o data warehouse recebe cópias periódicas (ETL) organizadas em colunas para leituras analíticas grandes.',
      'OLTP vs OLAP: the transactional database takes many small writes; the data warehouse gets periodic copies (ETL) laid out in columns for large analytical reads.',
    ),
  );

  return {
    act(id) {
      if (id === 'relatorio') naive();
      if (id === 'fechar') closeShift(true);
    },
    tick(dt) {
      for (let n = w.arrivals(dt, 1.2); n > 0; n--) {
        const assigned = [0, 0];
        for (const a of w.actors) if (a.role === 'customer' && a.data.k !== undefined && !a.data.done) assigned[a.data.k as number]++;
        if (assigned[0] + assigned[1] >= 14) continue;
        const k = assigned[0] <= assigned[1] ? 0 : 1;
        const c = s.customer();
        c.data.k = k;
        counters[k].admit(c);
      }
      counters.forEach((c) => c.tick(dt));
      w.every('close', 26, () => closeShift(false));
      if (naiveActive) {
        blockedSecs += dt;
        if (lines[0].length >= 4)
          w.narrate(
            'naive-line',
            L(`A fila do Caixa 1 já tem ${lines[0].length} pessoas paradas, e o Caixa 2 sozinho não dá conta.`, `Register 1’s line already has ${lines[0].length} people stuck, and Register 2 alone can’t keep up.`),
            L('Contenção: a leitura analítica longa bloqueia as escritas curtas; o throughput de vendas cai pela metade.', 'Contention: the long analytical read blocks short writes; sales throughput halves.'),
            'bad',
            12,
          );
      }
      const todayTotal = today[0].reduce((a, b) => a + b, 0) + today[1].reduce((a, b) => a + b, 0);
      const gave = counters[0].gaveUp + counters[1].gaveUp;
      w.stat('today', L('Itens vendidos desde o fechamento', 'Items sold since last close'), todayTotal);
      w.stat('slips', L('Bloquinhos na caixinha (C1 · C2)', 'Slips in the box (R1 · R2)'), `${slipsTotal[0]} · ${slipsTotal[1]}`);
      w.stat('days', L('Dias no livro grande', 'Days in the big ledger'), day - 1, 'good');
      w.stat('lines', L('Fila (C1 · C2)', 'Line (R1 · R2)'), `${lines[0].length} · ${lines[1].length}`, lines[0].length >= 5 ? 'bad' : undefined);
      w.stat('blocked', L('Caixa 1 travado (s)', 'Register 1 blocked (s)'), Math.round(blockedSecs), blockedSecs > 0 ? 'bad' : 'good');
      w.stat('reports', L('Relatórios lidos no escritório', 'Reports read in the office'), reports, 'good');
      w.stat('gave', L('Desistiram', 'Gave up'), gave, gave ? 'bad' : undefined);
    },
  };
}

// ------------------------------------------------------------------ scene 2 · time series (thermometers and the long roll)

function buildTermometros(w: World): Runtime {
  const s = shop(w, { room: { x: 1, y: 1, w: 13, d: 7 }, doorX: 10 });
  s.roomProp.zones = [{ x: 1, y: 1, w: 13, d: 4, floor: 'kitchen' }];
  const HOUR = 20;
  const clockMin = () => 600 + Math.floor((w.t / HOUR) * 60);
  const hhmm = (m: number) => `${Math.floor(m / 60)}:${pad2(m % 60)}`;

  // --- cold line: two fridges + fryer, each with a thermometer dial
  const fridges = [1.3, 2.5].map((x, i) =>
    w.add<Prop>({ kind: 'fridge', x, y: 1, label: String(i + 1), boxes: [COLORS.brown, COLORS.lettuce, COLORS.mustard, COLORS.red, COLORS.brown, COLORS.white] }),
  );
  const dials = [
    ...[1.3, 2.5].map((x) => {
      w.add({ kind: 'emoji', x, y: 1, z: 1.95, e: '🌡️', size: 12 });
      return w.add<Prop>({ kind: 'sign', x: x + 0.05, y: 2.0, z: 1.05, len: 0.9, h: 0.3, hang: false, size: 7, color: '#f4f1ea', ink: '#2b2b30', text: '' });
    }),
  ];
  counterRow(w, 4, 1, 6, 'x');
  const fryer = w.add<Prop>({ kind: 'fryer', x: 5, y: 1, busy: true });
  w.add({ kind: 'emoji', x: 5, y: 1, z: 1.4, e: '🌡️', size: 11 });
  dials.push(w.add<Prop>({ kind: 'sign', x: 5.05, y: 2.0, z: 0.95, len: 0.9, h: 0.3, hang: false, size: 7, color: '#f4f1ea', ink: '#2b2b30', text: '' }));
  const griddle = w.add<Prop>({ kind: 'griddle', x: 7, y: 1, w: 2, patties: [null, null, null, null] });
  w.add({ kind: 'board', x: 9, y: 1, z: 0.9 });
  const clock = w.add<Prop>({ kind: 'sign', x: 6.6, y: 1, z: 1.95, len: 1.2, color: '#2b2b30', text: '10:00' });

  // --- records: long roll (detail), hourly summary board, card box, pin chart
  const roll = w.add<Prop>({ kind: 'roll', x: 3.7, y: 1, face: 'x', len: 1.45, z: 2.32, max: 10, lines: [] as L[] });
  counterRow(w, 10.2, 1, 2, 'x', 'wood');
  const cardBox = w.add<Prop>({ kind: 'cards', x: 10.5, y: 1, z: 0.9, n: 5, colors: Array(10).fill(COLORS.blue) });
  const summary = w.add<Prop>({ kind: 'chalk', x: 10.2, y: 1, face: 'x', len: 2.1, z: 1.05, h: 1.33, title: L('Resumo por hora (mín/méd/máx)', 'Hourly summary (min/avg/max)'), lines: [] });
  const COLS = 6;
  const pegboard = w.add<Prop>({ kind: 'pegboard', x: 12.4, y: 1, face: 'x', len: 1.6, z: 0.55, h: 1.4, cols: COLS, pins: Array(COLS * 5).fill(false), hi: [] as number[], pinColor: COLORS.blue });
  w.add({ kind: 'sign', x: 12.4, y: 1, z: 2.02, len: 1.6, h: 0.3, hang: false, size: 6.5, text: L('Gel. 2 · média/hora', 'Fdg 2 · hourly avg') });
  w.add({ kind: 'crate', x: 1.15, y: 4.9, s: 0.55, color: '#6d7a8c', label: L('Lixo', 'Bin') });

  // --- order counter + salon
  counterRow(w, 5, 4.6, 7, 'x', 'red');
  const reg = w.add<Prop>({ kind: 'register', x: 9, y: 4.6, z: 0.9 });
  const cashier = staff(w, 'cashier', P(9.5, 4.15));
  const seating = new Seating(w, [P(2.3, 6.3), P(5.6, 6.9)]);
  const COOK_HOME = P(7.6, 2.35);
  const cook = staff(w, 'cook', COOK_HOME);
  const SPOTS = [P(1.8, 2.55), P(3.0, 2.55), P(5.5, 2.5)];
  const ROLL_SPOT = P(4.4, 2.6);
  const BIN_SPOT = P(2.35, 5.3);
  const helper = staff(w, 'advisor', ROLL_SPOT);
  helper.data.name = L('Auxiliar dos termômetros', 'Thermometer helper');
  helper.hold('clipboard');
  const MANAGER_HOME = P(13.3, 3.4);
  const manager = staff(w, 'manager', MANAGER_HOME);
  manager.data.name = L('Gerente', 'Manager');

  // --- temperatures
  const temp = [
    { base: 3.6, heat: 0, val: 3.6 },
    { base: 4.0, heat: 0, val: 4.0 },
    { base: 178, heat: 0, val: 178 },
  ];
  const NAMES = [L('Gel.1', 'Fdg1'), L('Gel.2', 'Fdg2'), L('Frit.', 'Fryer')];
  let warming = false;
  let alarm = false;
  let fixes = 0;
  let spoiled = false;
  let spoiledCount = 0;
  let torn = 0;
  let cookJobs = 0;
  let meals = 0;
  let readingsTotal = 0;

  interface Reading {
    m: number;
    s: number;
    v: number;
  }
  const detail: Reading[] = [];
  const pendingReads: Reading[] = [];
  const g2recent: number[] = [];
  const hourAvgs = [4.1, 3.8, 4.3, 3.9, 4.0];
  const summaries: L[] = [
    L('8h  G2 3/4/5°  Fr 171/177/181°', '8h  F2 3/4/5°  Fr 171/177/181°'),
    L('9h  G2 3/4/5°  Fr 170/176/180°', '9h  F2 3/4/5°  Fr 170/176/180°'),
  ];
  summary.lines = summaries.slice(-4);
  let hourIdx = 0;
  let hourDue = false;

  const fmt = (r: Reading) => {
    const v = r.s === 2 ? L(r.v.toFixed(0), r.v.toFixed(0)) : dec(r.v);
    return L(`${hhmm(r.m)} ${NAMES[r.s].pt} ${v.pt}°`, `${hhmm(r.m)} ${NAMES[r.s].en} ${v.en}°`);
  };
  const syncRoll = () => (roll.lines = detail.map(fmt));
  const band = (v: number) => Math.max(0, Math.min(4, Math.floor((v - 1) / 2)));
  const currentAvg = () => {
    const xs = detail.filter((r) => r.s === 1).map((r) => r.v);
    return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : temp[1].val;
  };
  const syncPegs = () => {
    const cols = [...hourAvgs.slice(-(COLS - 1)), currentAvg()];
    const pins = Array(COLS * 5).fill(false);
    cols.forEach((v, c) => (pins[(4 - band(v)) * COLS + c] = true));
    pegboard.pins = pins;
    const live = (4 - band(cols[cols.length - 1])) * COLS + cols.length - 1;
    pegboard.hi = [live];
    pegboard.pinColor = band(cols[cols.length - 1]) >= 2 ? COLORS.red : COLORS.blue;
  };

  const read = (k: number) => {
    const v = temp[k].val;
    pendingReads.push({ m: clockMin(), s: k, v });
    readingsTotal++;
    if (k !== 1) return;
    g2recent.push(v);
    if (g2recent.length > 5) g2recent.shift();
    const last4 = g2recent.slice(-3);
    const rising = last4.length === 3 && last4.every((x, i) => i === 0 || x > last4[i - 1] + 0.1) && last4[2] - last4[0] >= 0.8;
    const windowAvg = g2recent.slice(0, -1).reduce((a, b) => a + b, 0) / Math.max(1, g2recent.length - 1);
    if (warming && rising && last4[2] >= 5 && !alarm) {
      alarm = true;
      helper.say(L('A Geladeira 2 só sobe! Chama o gerente!', 'Fridge 2 keeps climbing! Call the manager!'), 2.4);
      w.narrate(
        'trend',
        L(
          `O auxiliar comparou as últimas leituras da Geladeira 2 (${last4.map((x) => x.toFixed(1).replace('.', ',')).join(' → ')}) e o pino da hora subindo no quadro: não é porta aberta, é tendência. Chamou o gerente.`,
          `The helper compared Fridge 2’s last readings (${last4.map((x) => x.toFixed(1)).join(' → ')}) and the hour pin climbing on the board: not an open door, a trend. He called the manager.`,
        ),
        L(
          'Alerta por tendência: uma consulta por janela (média dos últimos N minutos) e a taxa de variação (derivada) disparam antes do limite crítico, sem alarmar por um pico isolado.',
          'Trend alerting: a windowed query (average of the last N minutes) and the rate of change (derivative) fire before the critical threshold, without paging on a single spike.',
        ),
        'warn',
        4,
      );
      manager.now(
        go(P(12.8, 3.4), SPOTS[1]),
        run(() => {
          manager.pose = 'work';
          manager.say(L('Borracha da porta soltou. Trocando!', 'Door gasket came loose. Replacing it!'), 2);
        }),
        wait(3.0, 'work'),
        run(() => {
          manager.pose = undefined;
          warming = false;
          fridges[1].open = false;
          fixes++;
          w.narrate(
            'fixed',
            L('O gerente trocou a borracha da porta da Geladeira 2. As próximas linhas do rolo já mostram a temperatura caindo.', 'The manager replaced Fridge 2’s door gasket. The next lines on the roll already show the temperature dropping.'),
            L('A série temporal confirma a correção: a janela seguinte volta à faixa normal e o alerta se resolve sozinho.', 'The time series confirms the fix: the next window returns to the normal band and the alert resolves itself.'),
            'good',
            4,
          );
        }),
        go(P(12.8, 3.4), MANAGER_HOME),
      );
    } else if (!warming && g2recent.length >= 3 && v > windowAvg + 1.0) {
      w.narrate(
        'spike',
        L(
          `A Geladeira 2 marcou ${v.toFixed(1).replace('.', ',')}° logo depois de o cozinheiro abrir a porta, mas a média da hora quase não mexeu. O auxiliar não chama ninguém por um pico.`,
          `Fridge 2 read ${v.toFixed(1)}° right after the cook opened the door, but the hourly average barely moved. The helper doesn’t call anyone over one spike.`,
        ),
        L('Agregação por janela suaviza ruído: alertas devem olhar avg/max da janela, não um ponto isolado.', 'Window aggregation smooths noise: alerts should look at the window’s avg/max, not at a single point.'),
        'info',
        20,
      );
    }
  };

  const round = () => {
    helper.then(
      go(SPOTS[0]),
      wait(0.45, 'work'),
      run(() => read(0)),
      go(SPOTS[1]),
      wait(0.45, 'work'),
      run(() => read(1)),
      go(SPOTS[2]),
      wait(0.45, 'work'),
      run(() => read(2)),
      go(ROLL_SPOT),
      wait(0.9, 'work'),
      run(() => {
        detail.push(...pendingReads.splice(0));
        syncRoll();
        syncPegs();
        w.narrate(
          'write',
          L(
            'O auxiliar fez a volta dos termômetros e escreveu três linhas no rolo: hora, aparelho e temperatura. Sempre embaixo, nunca apaga nem corrige uma linha.',
            'The helper did the thermometer round and wrote three lines on the roll: time, appliance and temperature. Always at the bottom, never erasing or fixing a line.',
          ),
          L(
            'Time Series Database: pontos (timestamp, série, valor) chegam em alta frequência e em ordem de tempo; escrita só no fim (append), quase sem updates — o banco é otimizado para isso.',
            'Time Series Database: points (timestamp, series, value) arrive at high frequency in time order; append-only writes, almost no updates — the engine is built for exactly that.',
          ),
          'info',
          40,
        );
      }),
      run(() => (hourDue ? summarise() : round())),
    );
  };

  const summarise = () => {
    hourDue = false;
    const cut = 600 + hourIdx * 60;
    const old = detail.filter((r) => r.m < cut);
    const stat3 = (k: number) => {
      const xs = old.filter((r) => r.s === k).map((r) => r.v);
      if (!xs.length) return null;
      return [Math.min(...xs), xs.reduce((a, b) => a + b, 0) / xs.length, Math.max(...xs)];
    };
    const g2 = stat3(1);
    const fr = stat3(2);
    const h = Math.floor(cut / 60) - 1;
    helper.then(
      go(P(11.2, 2.35)),
      wait(1.1, 'work'),
      run(() => {
        if (g2) {
          const g = g2.map((x) => Math.round(x));
          const f = fr ? fr.map((x) => Math.round(x)) : [0, 0, 0];
          summaries.push(L(`${h}h  G2 ${g.join('/')}°  Fr ${f.join('/')}°`, `${h}h  F2 ${g.join('/')}°  Fr ${f.join('/')}°`));
          summary.lines = summaries.slice(-4);
          hourAvgs.push(g2[1]);
          cardBox.n = (cardBox.n as number) + 1;
          w.puff('chalk', P(11.2, 1.1), 1.8, 4);
          w.narrate(
            'downsample',
            L(
              `Fechou a hora das ${h}h: as ${old.length} linhas viraram uma ficha só (Geladeira 2 mín ${g[0]}°, média ${g[1]}°, máx ${g[2]}°) e um pino novo no quadro.`,
              `The ${h}h hour closed: its ${old.length} lines became a single card (Fridge 2 min ${g[0]}°, avg ${g[1]}°, max ${g[2]}°) and a new pin on the board.`,
            ),
            L(
              'Downsampling: agregação por janela de tempo (1 h) guarda min/avg/max por série e descarta o detalhe; consultas de longo prazo leem só os agregados.',
              'Downsampling: aggregation per time window (1 h) keeps min/avg/max per series and drops the detail; long-range queries read only the rollups.',
            ),
            'good',
            6,
          );
        }
      }),
      go(P(13.2, 2.35)),
      wait(0.5, 'work'),
      run(() => syncPegs()),
      go(ROLL_SPOT),
      wait(0.7, 'work'),
      run(() => {
        const n = detail.length;
        for (let i = detail.length - 1; i >= 0; i--) if (detail[i].m < cut) detail.splice(i, 1);
        const removed = n - detail.length;
        torn += removed;
        syncRoll();
        helper.hold('cloth');
        w.puff('chalk', P(4.4, 1.3), 1.6, 6);
        if (removed)
          w.narrate(
            'retention',
            L(
              `O auxiliar arrancou o pedaço velho do rolo (${removed} linhas) e jogou no lixo. Só a hora atual fica com leitura por leitura; o resto já está nas fichas.`,
              `The helper tore the old part off the roll (${removed} lines) and binned it. Only the current hour keeps reading-by-reading detail; the rest lives on the cards.`,
            ),
            L('Política de retenção: dados brutos vivem pouco (ex.: 7 dias) e os agregados vivem muito (ex.: 1 ano); o disco não cresce sem limite.', 'Retention policy: raw points live briefly (e.g. 7 days) and rollups live long (e.g. 1 year); storage doesn’t grow without bound.'),
            'info',
            6,
          );
      }),
      go(BIN_SPOT),
      wait(0.4, 'work'),
      run(() => helper.hold('clipboard')),
      run(round),
    );
  };
  round();

  // --- cook: every order means a trip to a fridge (door opens) and maybe the fryer
  const cookLoop = () => {
    cook.then(
      go(COOK_HOME),
      until(() => cookJobs > 0),
      run(() => {
        cookJobs--;
        const k = w.chance(0.6) ? 1 : 0;
        cook.now(
          go(SPOTS[k]),
          run(() => {
            fridges[k].open = true;
            temp[k].heat += 2.4;
          }),
          wait(0.8, 'work'),
          run(() => {
            if (!(k === 1 && warming)) fridges[k].open = false;
            cook.hold('meat');
          }),
          go(COOK_HOME),
          run(() => {
            cook.drop();
            cook.pose = 'work';
            const pats = griddle.patties as ({ c: number } | null)[];
            const free = pats.indexOf(null);
            if (free >= 0) pats[free] = { c: 0.1 };
            if (w.chance(0.6)) temp[2].heat += 7;
          }),
          wait(1.4, 'work'),
          run(() => {
            cook.pose = undefined;
            meals++;
          }),
          run(cookLoop),
        );
      }),
    );
  };
  cookLoop();

  const counter = new Counter(w, s, new Line([P(9.5, 6.0), P(9.5, 7.0), P(11, 7.4), P(13, 7.4)], 0.68), cashier, {
    reg,
    seating,
    patience: 18,
    service: () => w.between(1.3, 2.0),
    onServed: () => {
      if (cookJobs < 6) cookJobs++;
    },
  });

  syncPegs();
  w.narrate(
    'intro',
    L(
      'As duas geladeiras e a fritadeira têm termômetro. Um auxiliar faz a volta a cada poucos segundos e anota hora + leitura num rolo comprido de papel na parede.',
      'Both fridges and the fryer have thermometers. A helper makes the round every few seconds and writes time + reading on a long paper roll on the wall.',
    ),
    L(
      'Time Series Database (InfluxDB, Prometheus, TimescaleDB): grava medições com timestamp em alta frequência e responde consultas por intervalo e por janela de tempo.',
      'Time Series Database (InfluxDB, Prometheus, TimescaleDB): stores timestamped measurements at high frequency and answers range and time-window queries.',
    ),
  );

  return {
    act(id) {
      if (id !== 'esquentando' || warming) return;
      warming = true;
      alarm = false;
      fridges[1].open = true;
      w.narrate(
        'warming',
        L(
          'A borracha da porta da Geladeira 2 soltou: a porta não veda mais. Ninguém sente nada ainda, mas cada leitura vem um pouco mais alta que a anterior.',
          'Fridge 2’s door gasket came loose: the door no longer seals. Nobody feels anything yet, but each reading comes in a bit higher than the last.',
        ),
        L('Uma série que deriva devagar: nenhum ponto isolado parece grave, só a tendência ao longo da janela revela o problema.', 'A slowly drifting series: no single point looks serious; only the trend across the window reveals the problem.'),
        'warn',
        2,
      );
    },
    tick(dt) {
      for (let n = w.arrivals(dt, 1.0); n > 0; n--) if (counter.line.length < 8) counter.admit(s.customer());
      counter.tick(dt);
      // physics of the appliances
      for (let k = 0; k < 3; k++) temp[k].heat *= Math.exp(-dt / (k === 2 ? 5 : 7));
      if (warming) temp[1].base = Math.min(13, temp[1].base + 0.2 * dt);
      else temp[1].base += (4.0 - temp[1].base) * Math.min(1, dt * 0.18);
      temp[0].val = temp[0].base + temp[0].heat + Math.sin(w.t * 0.7) * 0.15;
      temp[1].val = temp[1].base + temp[1].heat + Math.sin(w.t * 0.9 + 1) * 0.15;
      temp[2].val = temp[2].base - temp[2].heat + Math.sin(w.t * 0.5) * 1.2;
      fryer.busy = temp[2].heat < 4;
      dials.forEach((d, k) => {
        const v = k === 2 ? L(`${temp[2].val.toFixed(0)}°`, `${temp[2].val.toFixed(0)}°`) : L(`${dec(temp[k].val).pt}°`, `${dec(temp[k].val).en}°`);
        d.text = v;
        d.color = k === 1 && temp[1].val > 7 ? '#f6c6b8' : '#f4f1ea';
      });
      clock.text = hhmm(clockMin());
      const pats = griddle.patties as ({ c: number } | null)[];
      pats.forEach((p, i) => {
        if (!p) return;
        p.c += dt * 0.35;
        if (p.c > 0.95) pats[i] = null;
      });
      if (warming && w.chance(dt * 0.8)) w.puff('steam', P(3.0, 2.1), 0.9, 1);
      // hour boundary → the helper owes a summary
      const hi = Math.floor(w.t / HOUR);
      if (hi > hourIdx) {
        hourIdx = hi;
        hourDue = true;
      }
      if (temp[1].val > 10 && !spoiled) {
        spoiled = true;
        spoiledCount++;
        w.narrate(
          'spoiled',
          L('A Geladeira 2 passou de 10°C: a carne de lá dentro precisou ir para o lixo.', 'Fridge 2 went past 10°C: the meat inside had to be thrown out.'),
          L('Alerta tardio por limiar fixo: quando o valor absoluto estoura, o estrago já aconteceu. A tendência teria avisado antes.', 'Late alert on a fixed threshold: by the time the absolute value breaks, the damage is done. The trend would have warned earlier.'),
          'bad',
          10,
        );
      }
      if (temp[1].val < 6) spoiled = false;
      if (w.rush === 2 && cookJobs >= 3)
        w.narrate(
          'rush',
          L('Movimento de excursão: o cozinheiro abre as geladeiras toda hora e os termômetros pulam a cada volta.', 'Bus-tour rush: the cook opens the fridges constantly and the thermometers jump on every round.'),
          L('Mais eventos, mais ruído na série: é por isso que se armazena e alerta em agregados por janela, não em pontos crus.', 'More events, more noise in the series: that is why we store and alert on windowed aggregates, not raw points.'),
          'warn',
          20,
        );
      const avg = currentAvg();
      w.stat('g2', L('Geladeira 2 agora', 'Fridge 2 now'), `${dec(temp[1].val).pt}°`, temp[1].val > 7 ? 'bad' : temp[1].val > 5 ? 'warn' : 'good');
      w.stat('avg', L('Média da hora (Gel. 2)', 'Hourly avg (Fdg 2)'), `${dec(avg).pt}°`, avg > 6 ? 'warn' : undefined);
      w.stat('roll', L('Linhas no rolo', 'Lines on the roll'), detail.length);
      w.stat('cards', L('Fichas por hora', 'Hourly cards'), cardBox.n as number, 'good');
      w.stat('torn', L('Linhas arrancadas do rolo', 'Lines torn off the roll'), torn);
      w.stat('reads', L('Leituras feitas', 'Readings taken'), readingsTotal);
      w.stat('meals', L('Pedidos na chapa', 'Orders cooked'), meals);
      if (fixes || spoiledCount) w.stat('fixes', L('Portas consertadas · carne perdida', 'Doors fixed · meat lost'), `${fixes} · ${spoiledCount}`, spoiledCount ? 'bad' : 'good');
    },
  };
}

// ------------------------------------------------------------------ scenarios

export const ARQUIVO_SCENARIOS: ScenarioDef[] = [
  {
    id: 'deposito',
    group: 'estoque',
    icon: '📦',
    title: L('Depósito de caixas e salas de volumes', 'Box stockroom and volume rooms'),
    simulators: [],
    concepts: ['Object Storage', 'Bucket / chave', 'Metadados', 'Objeto imutável', 'Versionamento', 'Lifecycle', 'Distributed File System', 'HDFS / GFS', 'Blocos', 'NameNode', 'Replicação de blocos'],
    size: { w: 15, h: 11 },
    modes: [
      {
        id: 'caixas-etiquetadas',
        label: L('Caixas lacradas', 'Sealed boxes'),
        kitchen: L(
          'Estantes altas de caixas lacradas com etiqueta (código, conteúdo, data). Corredores pedem o kit ao almoxarife, que acha o código no livro; ninguém abre caixa: receita nova chega numa caixa nova com versão nova.',
          'Tall racks of sealed labelled boxes (code, contents, date). Runners ask the storekeeper for a kit and he finds the code in the ledger; nobody opens a box: a new recipe arrives in a new box with a new version.',
        ),
        system: L(
          'Object Storage: objetos inteiros e imutáveis sob bucket/chave, com metadados indexados e versionamento. Leitura e escrita sempre do objeto completo; regras de ciclo de vida limpam versões antigas.',
          'Object Storage: whole, immutable objects under bucket/key, with indexed metadata and versioning. Reads and writes always cover the full object; lifecycle rules clean up old versions.',
        ),
      },
      {
        id: 'volumes-espalhados',
        label: L('Volumes em várias salas', 'Volumes across rooms'),
        kitchen: L(
          'A enciclopédia de receitas foi dividida em 6 volumes, cada um com 2 cópias em salas diferentes. A bibliotecária só guarda as fichas ("volume 3: Sala A e Sala C"); se uma sala alaga, ela manda copiar de novo.',
          'The recipe encyclopedia is split into 6 volumes, each with 2 copies in different rooms. The librarian only keeps the cards ("volume 3: Room A and Room C"); if a room floods, she has it copied again.',
        ),
        system: L(
          'Sistema de arquivos distribuído (HDFS/GFS): arquivos em blocos replicados entre datanodes; o namenode guarda só os metadados, detecta falhas e re-replica blocos sub-replicados.',
          'Distributed file system (HDFS/GFS): files as blocks replicated across datanodes; the namenode keeps only metadata, detects failures and re-replicates under-replicated blocks.',
        ),
      },
    ],
    actions: [
      { id: 'nova-receita', icon: '📦', label: L('Chegou Receita Nova do Molho', 'New Sauce Recipe Arrived'), modes: ['caixas-etiquetadas'] },
      { id: 'trocar-item', icon: '✂️', label: L('Abrir Caixa para Trocar Só o Sal', 'Open a Box to Swap Just the Salt'), modes: ['caixas-etiquetadas'] },
      { id: 'faxina', icon: '🧹', label: L('Faxina das Caixas Antigas', 'Clear Out Old Boxes'), modes: ['caixas-etiquetadas'] },
      { id: 'sala-a', icon: '🌊', label: L('Sala A Alaga', 'Room A Floods'), modes: ['volumes-espalhados'] },
      { id: 'folga', icon: '🥪', label: L('Bibliotecária Sai para Almoçar', 'Librarian Goes to Lunch'), modes: ['volumes-espalhados'] },
    ],
    build(w, mode) {
      return mode === 'volumes-espalhados' ? buildVolumes(w) : buildCaixas(w);
    },
  },
  {
    id: 'historico-de-vendas',
    group: 'estoque',
    icon: '📒',
    title: L('Bloquinhos, livro grande e termômetros', 'Slips, big ledger and thermometers'),
    simulators: [],
    concepts: ['OLTP vs OLAP', 'ETL', 'Data Warehouse', 'Armazenamento colunar', 'Leitura analítica', 'Time Series Database', 'Retenção', 'Downsampling', 'Agregação por janela'],
    size: { w: 15, h: 11 },
    modes: [
      {
        id: 'caixa-e-arquivo',
        label: L('Bloquinhos e livro grande', 'Slips and big ledger'),
        kitchen: L(
          'Os caixas anotam cada venda num bloquinho rápido. No fim do turno o auxiliar leva as cópias carbono para o escritório e passa os totais para folhas separadas por item, onde o dono analisa com calma.',
          'Cashiers write every sale on a quick slip. At the end of the shift the clerk takes the carbon copies to the office and copies the totals onto separate sheets per item, where the owner analyses calmly.',
        ),
        system: L(
          'OLTP (muitas escritas curtas) separado de OLAP (leituras analíticas grandes). ETL periódico copia do banco transacional para o data warehouse colunar; relatórios nunca rodam no primário.',
          'OLTP (many short writes) kept apart from OLAP (large analytical reads). A periodic ETL copies from the transactional database into the columnar data warehouse; reports never run on the primary.',
        ),
      },
      {
        id: 'termometros',
        label: L('Termômetros e rolo', 'Thermometers and roll'),
        kitchen: L(
          'Um auxiliar lê os termômetros das geladeiras e da fritadeira a cada poucos segundos e anota num rolo comprido. A cada hora resume as linhas numa ficha (mín/méd/máx), espeta um pino no quadro e arranca o pedaço velho do rolo.',
          'A helper reads the fridge and fryer thermometers every few seconds and writes on a long roll. Every hour he sums the lines up on a card (min/avg/max), pins the board and tears the old piece off the roll.',
        ),
        system: L(
          'Time Series Database: escrita append-only de pontos com timestamp, downsampling por janela, política de retenção para o dado bruto e alertas baseados em tendência da janela.',
          'Time Series Database: append-only writes of timestamped points, window downsampling, a retention policy for raw data and alerts based on window trends.',
        ),
      },
    ],
    actions: [
      { id: 'relatorio', icon: '📊', label: L('Dono Pede Relatório Agora', 'Owner Wants the Report Now'), modes: ['caixa-e-arquivo'] },
      { id: 'fechar', icon: '🔒', label: L('Fechar o Turno Agora', 'Close the Shift Now'), modes: ['caixa-e-arquivo'] },
      { id: 'esquentando', icon: '🌡️', label: L('Geladeira Esquentando', 'Fridge Warming Up'), modes: ['termometros'] },
    ],
    build(w, mode) {
      return mode === 'termometros' ? buildTermometros(w) : buildCaixaArquivo(w);
    },
  },
];
