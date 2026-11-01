import type { Prop, ScenarioDef, Ticket, Vec } from '../engine/types';
import { L, P } from '../engine/types';
import { COLORS, counterRow, patience, shop, staff } from '../engine/kit';
import type { Step } from '../engine/world';
import { Actor, go, Line, run, until, wait } from '../engine/world';

const TAU = Math.PI * 2;
const norm = (a: number) => ((a % TAU) + TAU) % TAU;

/** A few diners already eating, so the salon never looks empty. */
function diners(w: import('../engine/world').World, s: ReturnType<typeof shop>, tables: Vec[]) {
  tables.forEach((t, k) => {
    w.add({ kind: 'table', x: t.x, y: t.y, items: k % 2 ? ['burger', 'shake'] : ['burger', 'fries'] });
    w.add({ kind: 'chair', x: t.x - 0.75, y: t.y + 0.1 });
    w.add({ kind: 'chair', x: t.x + 0.1, y: t.y + 0.8 });
    const a = s.customer();
    a.x = t.x - 0.25;
    a.y = t.y + 0.6;
    a.pose = 'eat';
    if (k % 2 === 0) {
      const b = s.customer();
      b.x = t.x + 0.6;
      b.y = t.y + 1.25;
      b.pose = 'eat';
    }
  });
}

// ------------------------------------------------------------------ sharding / consistent hashing
interface Box {
  pt: string;
  en: string;
  color: string;
  code: number;
  weight: number;
  loc: Fridge | null;
  moving: boolean;
}

interface Fridge {
  prop: Prop;
  a: number;
  label: string;
  line: Line;
  user: Actor | null;
  sign?: Prop;
  lo: string;
  hi: string;
}

interface FridgeOrder {
  box: Box;
  n: number;
  done: boolean;
  cancelled: boolean;
}

// name pt, name en (same initial letter on purpose), colour, label number, popularity
const STOCK: [string, string, string, number, number][] = [
  ['Abacate', 'Avocado', '#7fb04a', 52, 0.04],
  ['Alface', 'American lettuce', '#5fae57', 46, 0.08],
  ['Bacon', 'Bacon', '#b5523b', 7, 0.2],
  ['Cebola crispy', 'Crispy onion', '#d9a35a', 33, 0.1],
  ['Cheddar', 'Cheddar', '#e8a531', 18, 0.18],
  ['Funghi', 'Funghi', '#8a6a4a', 61, 0.03],
  ['Gorgonzola', 'Gorgonzola', '#9ec1d9', 76, 0.03],
  ['Jalapeño', 'Jalapeño', '#3f8f3a', 85, 0.04],
  ['Ketchup', 'Ketchup', '#c0392b', 91, 0.05],
  ['Mostarda', 'Mustard', '#e8d031', 12, 0.05],
  ['Nachos', 'Nachos', '#f0c75a', 27, 0.03],
  ['Picles', 'Pickles', '#6c9a3a', 38, 0.06],
  ['Rúcula', 'Rocket', '#2f7a3a', 59, 0.03],
  ['Shiitake', 'Shiitake', '#6b4b2e', 66, 0.02],
  ['Tomate', 'Tomato', '#e0533d', 84, 0.05],
  ['Wasabi', 'Wasabi', '#a6d36b', 94, 0.01],
];

export const geladeiras: ScenarioDef = {
  id: 'geladeiras',
  group: 'estoque',
  icon: '🧊',
  title: L('Geladeiras numeradas em roda', 'Numbered fridges in a ring'),
  simulators: ['sharding', 'consistent-hashing'],
  concepts: ['Sharding', 'Range partitioning', 'Hot shard / hotspot', 'Hash mod N', 'Resharding', 'Consistent Hashing', 'Hash ring', 'Virtual nodes'],
  size: { w: 16, h: 12 },
  modes: [
    {
      id: 'faixas',
      label: L('Por letra', 'By letter'),
      kitchen: L(
        'Cada geladeira tem uma placa com uma faixa do alfabeto: a 1 guarda de A a F, a 2 de G a M… Bacon, cheddar e cebola moram todos na Geladeira 1, e é ali que os cozinheiros fazem fila.',
        'Each fridge has a plate with a slice of the alphabet: fridge 1 keeps A to F, fridge 2 G to M… Bacon, cheddar and onion all live in Fridge 1, and that is where the cooks line up.',
      ),
      system: L(
        'Range sharding: cada shard guarda um intervalo contíguo de chaves. Roteamento simples e buscas por faixa baratas, mas chaves populares vizinhas criam um hot shard.',
        'Range sharding: each shard holds a contiguous key range. Simple routing and cheap range scans, but popular neighbouring keys create a hot shard.',
      ),
    },
    {
      id: 'resto-da-divisao',
      label: L('Resto da divisão', 'Remainder'),
      kitchen: L(
        'Cada caixa tem um número na etiqueta. A lousa manda dividir pelo número de geladeiras: o resto diz onde ela mora (caixa 7 com 4 geladeiras → resto 3 → Geladeira 3). Geladeira nova muda a conta de quase todas.',
        'Every box has a number on its label. The chalkboard says: divide by the number of fridges, the remainder is its home (box 7 with 4 fridges → remainder 3 → Fridge 3). A new fridge changes the sum for almost every box.',
      ),
      system: L(
        'Hash mod N: shard = hash(chave) mod N. Distribui bem e roteia sem tabela, mas mudar N remapeia ~N/(N+1) das chaves (resharding massivo).',
        'Hash mod N: shard = hash(key) mod N. Spreads evenly and routes without a table, but changing N remaps ~N/(N+1) of the keys (massive resharding).',
      ),
    },
    {
      id: 'roda',
      label: L('Roda no chão', 'Ring on the floor'),
      kitchen: L(
        'Uma roda está pintada no chão da cozinha. Cada caixa tem sua marca na roda e mora na primeira geladeira seguindo no sentido horário. Geladeira nova só recebe caixas da vizinha.',
        'A ring is painted on the kitchen floor. Each box has its mark on the ring and lives in the first fridge going clockwise. A new fridge only takes boxes from its neighbour.',
      ),
      system: L(
        'Consistent hashing: chaves e nós no mesmo anel; cada chave pertence ao primeiro nó no sentido horário. Adicionar um nó move só ~K/N chaves, todas vindas do sucessor.',
        'Consistent hashing: keys and nodes share one ring; each key belongs to the first node clockwise. Adding a node moves only ~K/N keys, all from its successor.',
      ),
    },
  ],
  actions: [{ id: 'add', icon: '🧊', label: L('Adicionar Nova Geladeira', 'Add a New Fridge') }],
  build(w, mode) {
    const s = shop(w, { room: { x: 1, y: 1, w: 14, d: 9 }, doorX: 3, floor: 'kitchen', sign: L('Hamburgueria Dinamos', 'Dinamos Burgers') });
    const CX = 8;
    const CY = 5.8;
    const R = 3;
    const STAND = 2.05;
    const INNER = 1.7;
    const OUTER = 4.2;
    const OPEN = 1.4;
    const ringPt = (a: number, r: number) => P(CX + r * Math.cos(a - Math.PI / 4), CY + r * Math.sin(a - Math.PI / 4));
    const angleOf = (p: Vec) => norm(Math.atan2(p.y - CY, p.x - CX) + Math.PI / 4);
    const codeAngle = (code: number) => (code / 100) * TAU;
    /** Points along a circle from a0 to a1; dir 1 = clockwise on screen, 0 = shortest way. */
    const arc = (a0: number, a1: number, r: number, dir = 0): Vec[] => {
      let d = norm(a1 - a0);
      if (dir === 0 && d > Math.PI) d -= TAU;
      const n = Math.max(1, Math.ceil(Math.abs(d) / 0.3));
      const pts: Vec[] = [];
      for (let i = 1; i <= n; i++) pts.push(ringPt(a0 + (d * i) / n, r));
      return pts;
    };

    const ring = mode === 'roda' ? w.add<Prop>({ kind: 'ring', x: CX, y: CY, cx: CX, cy: CY, r: R, marks: [] }) : null;
    if (ring) {
      for (const a of [2.2, 5.75]) {
        const p = ringPt(a, R);
        const th = a - Math.PI / 4;
        w.add({ kind: 'arrow', x: p.x - 0.5, y: p.y - 0.5, z: 0.08, dx: -Math.sin(th), dy: Math.cos(th), color: '#e8b931', label: a < 3 ? L('sentido horário', 'clockwise') : undefined });
      }
    }

    // central grill island and its ticket rail
    w.add({ kind: 'griddle', x: 7, y: 5.3, w: 2, d: 1, patties: [{ c: 0.4 }, { c: 0.7 }, null, { c: 0.2 }] });
    const rail = w.add<Prop>({ kind: 'rail', x: 7, y: 5.3, w: 2, z: 1.65, tickets: [] as Ticket[], max: 8 });

    const chalk = w.add<Prop>({ kind: 'chalk', x: 9.4, y: 1, face: 'x', z: 1.05, len: 3.2, h: 1.1, title: L('Onde mora cada caixa', 'Where each box lives'), lines: [] });

    // pick-up window on the sidewalk
    counterRow(w, 12, 9, 3, 'x', 'red');
    w.add({ kind: 'register', x: 12, y: 9, z: 0.9 });
    w.add({ kind: 'tray', x: 14, y: 9, z: 0.9, items: ['bag', 'bag'] });
    w.add({ kind: 'sign', x: 12.2, y: 9, z: 1.75, len: 2.6, text: L('Retirada', 'Pick-up') });
    const cashier = staff(w, 'cashier', P(12.5, 8.55));

    // stock keeper's corner with the spare fridges
    w.add({ kind: 'sign', x: 1, y: 2.0, face: 'y', z: 1.85, len: 3.6, hang: false, text: L('Geladeiras reserva', 'Spare fridges') });
    const spares = [P(1.15, 2.1), P(1.15, 3.4), P(1.15, 4.7)].map((spot) => ({ spot, prop: w.add<Prop>({ kind: 'fridge', x: spot.x, y: spot.y, h: 1.15, boxes: [], open: false, hi: false }) }));
    w.add({ kind: 'crate', x: 1.2, y: 6.3, color: '#b98a55', s: 0.6 });
    w.add({ kind: 'crate', x: 1.2, y: 7.1, color: '#a8794a', s: 0.55 });
    w.add({ kind: 'crate', x: 1.9, y: 8.3, color: '#b98a55', s: 0.6 });
    w.add({ kind: 'plant', x: 14.1, y: 1.3 });
    const DEPOT = P(3, 7.2);
    const keeper = staff(w, 'stock', DEPOT, 3.2);
    keeper.data.name = L('Estoquista', 'Stock keeper');

    // ----- boxes and fridges
    const boxes: Box[] = STOCK.map(([pt, en, color, code, weight]) => ({ pt, en, color, code, weight, loc: null, moving: false }));
    const letter = (b: Box) => b.pt[0].toUpperCase();
    const fridges: Fridge[] = [];
    const rangeText = (lo: string, hi: string) => (lo === hi ? lo : `${lo}–${hi}`);
    const owner = (b: Box): Fridge => {
      if (mode === 'faixas') return fridges.find((f) => letter(b) >= f.lo && letter(b) <= f.hi) ?? fridges[0];
      if (mode === 'resto-da-divisao') return fridges[b.code % fridges.length];
      const ab = codeAngle(b.code);
      let best = fridges[0];
      let bd = Infinity;
      for (const f of fridges) {
        const d = norm(f.a - ab);
        if (d < bd) {
          bd = d;
          best = f;
        }
      }
      return best;
    };
    const makeLine = (a: number) =>
      new Line([ringPt(a, STAND), ringPt(a, INNER + 0.05), ringPt(a + 0.45, INNER + 0.05), ringPt(a + 0.9, INNER + 0.05), ringPt(a + 1.35, INNER + 0.05)], 0.6);
    const install = (prop: Prop, a: number, label: string, lo = '', hi = ''): Fridge => {
      const c = ringPt(a, R);
      prop.x = c.x - 0.5;
      prop.y = c.y - 0.5;
      prop.label = label;
      const f: Fridge = { prop, a, label, line: makeLine(a), user: null, lo, hi };
      if (mode === 'faixas') f.sign = w.add<Prop>({ kind: 'sign', x: prop.x - 0.2, y: prop.y + 1, z: 1.5, len: 1.4, h: 0.34, size: 9, text: rangeText(lo, hi) });
      fridges.push(f);
      return f;
    };
    const SLOTS = [Math.PI / 4, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4];
    if (mode === 'roda') {
      [0, 22, 48, 70].forEach((code, i) => install(w.add<Prop>({ kind: 'fridge', x: 0, y: 0, h: 1.15, boxes: [] }), codeAngle(code), String(i + 1)));
    } else {
      const ranges = [
        ['A', 'F'],
        ['G', 'M'],
        ['N', 'S'],
        ['T', 'Z'],
      ];
      [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2].forEach((a, i) =>
        install(w.add<Prop>({ kind: 'fridge', x: 0, y: 0, h: 1.15, boxes: [] }), a, mode === 'resto-da-divisao' ? String(i) : String(i + 1), ranges[i][0], ranges[i][1]),
      );
    }
    for (const b of boxes) b.loc = owner(b);

    // ----- cooks around the island
    const HOMES = [P(7.5, 4.85), P(8.5, 4.85), P(9.45, 5.8), P(8.5, 6.75), P(7.5, 6.75), P(6.55, 5.8)];
    const cooks = HOMES.map((h) => {
      const c = staff(w, 'cook', h);
      c.data.home = h;
      return c;
    });
    const orders: FridgeOrder[] = [];
    let orderNo = 0;
    let delivered = 0;
    let gaveUp = 0;
    let wasted = 0;
    let moved = 0;
    let planned = 0;
    let changeStart = 0;
    let peak = 0;

    const pickBox = (): Box => {
      let r = w.random();
      for (const b of boxes) {
        r -= b.weight;
        if (r <= 0) return b;
      }
      return boxes[2];
    };
    const toFridge = (a: Actor, f: Fridge): Vec[] => {
      const a0 = angleOf(a.pos);
      return [ringPt(a0, INNER), ...arc(a0, f.a, INNER), ringPt(f.a, STAND)];
    };
    const toHome = (a: Actor): Vec[] => {
      const a0 = angleOf(a.pos);
      const h = a.data.home as Vec;
      return [ringPt(a0, INNER), ...arc(a0, angleOf(h), INNER), h];
    };

    const explainLookup = (b: Box, f: Fridge) => {
      if (mode === 'faixas') {
        w.narrate(
          'lookup',
          L(
            `Pedido com ${b.pt}: começa com ${letter(b)}, então o cozinheiro vai direto à Geladeira ${f.label} (placa ${rangeText(f.lo, f.hi)}).`,
            `Order with ${b.en}: it starts with ${letter(b)}, so the cook walks straight to Fridge ${f.label} (plate ${rangeText(f.lo, f.hi)}).`,
          ),
          L('Roteamento por intervalo: a chave é comparada com os limites de cada shard (uma pequena tabela de faixas).', 'Range routing: the key is compared with each shard’s boundaries (a small range table).'),
          'info',
          22,
        );
      } else if (mode === 'resto-da-divisao') {
        const n = fridges.length;
        w.narrate(
          'lookup',
          L(
            `Pedido com ${b.pt}: a caixa é a nº ${b.code}. ${b.code} ÷ ${n} deixa resto ${b.code % n}, então o cozinheiro vai à Geladeira ${f.label}.`,
            `Order with ${b.en}: its box is nº ${b.code}. ${b.code} ÷ ${n} leaves remainder ${b.code % n}, so the cook goes to Fridge ${f.label}.`,
          ),
          L('shard = hash(chave) mod N: cálculo local, sem tabela de roteamento, e distribuição uniforme das chaves.', 'shard = hash(key) mod N: a local computation, no routing table, and an even spread of keys.'),
          'info',
          22,
        );
      } else {
        w.narrate(
          'lookup',
          L(
            `Pedido com ${b.pt}: o cozinheiro acha a marca da caixa no chão e anda na roda, no sentido horário, até a primeira geladeira: a ${f.label}.`,
            `Order with ${b.en}: the cook finds the box’s mark on the floor and walks the ring clockwise to the first fridge: number ${f.label}.`,
          ),
          L('Lookup no anel: hash(chave) dá uma posição; o dono é o primeiro nó com posição ≥ a da chave (busca binária nas posições ordenadas).', 'Ring lookup: hash(key) gives a position; the owner is the first node at or after it (binary search over sorted positions).'),
          'info',
          22,
        );
      }
    };

    const finish = (c: Actor, o: FridgeOrder) => {
      c.drop();
      o.done = true;
      if (!o.cancelled) delivered++;
      w.puff('steam', P(8, 5.8), 1.1, 2);
      cookLoop(c);
    };
    const fetch = (c: Actor, o: FridgeOrder, retry: boolean) => {
      const b = o.box;
      const f = retry && b.loc ? b.loc : owner(b);
      if (!retry) explainLookup(b, f);
      if (mode === 'roda' && !retry) {
        const a0 = angleOf(c.pos);
        const ab = codeAngle(b.code);
        c.then(go(ringPt(a0, INNER), ...arc(a0, ab, INNER), ringPt(ab, STAND)), wait(0.45, 'point'), go(...arc(ab, f.a, STAND, 1)));
      } else c.then(go(...toFridge(c, f)));
      c.then(
        run(() => f.line.join(c)),
        until(() => f.line.frontReady() === c && !f.user),
        run(() => {
          f.user = c;
          f.prop.open = true;
          f.prop.hi = true;
        }),
        wait(OPEN, 'work'),
        run(() => {
          f.prop.open = false;
          f.prop.hi = false;
          f.user = null;
          f.line.leave(c);
          if (b.loc === f && !b.moving) {
            c.hold('box', b.color);
            c.then(go(...toHome(c)), wait(1.2, 'work'), run(() => finish(c, o)));
            return;
          }
          wasted++;
          c.say(L(`Cadê o ${b.pt}? Não está aqui!`, `Where’s the ${b.en}? Not here!`), 2);
          c.think('❓', 1.5);
          w.narrate(
            'miss',
            L(
              `O cozinheiro foi à Geladeira ${f.label} pela conta nova, mas a caixa de ${b.pt} ainda não foi mudada para lá. Ele volta à geladeira antiga para pegá-la.`,
              `The cook went to Fridge ${f.label} by the new rule, but the ${b.en} box hasn’t been moved there yet. He walks back to the old fridge to get it.`,
            ),
            L(
              'Durante o resharding a chave ainda está no shard antigo: a leitura erra e precisa consultar o local anterior (dupla leitura) até a migração terminar.',
              'During resharding the key still sits on the old shard: the read misses and must check the previous location (dual read) until migration ends.',
            ),
            'warn',
            10,
          );
          c.then(until(() => !b.moving), run(() => fetch(c, o, true)));
        }),
      );
    };
    const cookLoop = (c: Actor) => {
      c.then(
        until(() => orders.length > 0),
        run(() => {
          let o = orders.shift();
          while (o && o.cancelled) o = orders.shift();
          if (!o) {
            cookLoop(c);
            return;
          }
          c.hold('ticket', o.box.color);
          fetch(c, o, false);
        }),
      );
    };
    cooks.forEach(cookLoop);

    // ----- customers at the pick-up window
    const qLine = new Line([P(12.5, 10.45), P(11.3, 10.95), P(4.5, 10.95)], 0.66);
    let cashC: Actor | null = null;
    let cashT = 0;
    let waitK = 0;
    const spawnCustomer = () => {
      if (qLine.length >= 8) return;
      const c = s.customer();
      c.then(
        run(() => qLine.join(c)),
        until((dt) => {
          if (c.data.order) return true;
          if (c !== cashC && patience(w, c, 24, dt) && c.data.waited > 38) {
            qLine.leave(c);
            gaveUp++;
            c.leave(c.x < 8 ? s.left : s.right);
          }
          return false;
        }),
        until((dt) => {
          const o = c.data.order as FridgeOrder;
          if (o.done) return true;
          c.data.wait2 = (c.data.wait2 ?? 0) + dt;
          if (c.data.wait2 > 30 && c.mood !== 'angry') {
            c.mood = 'angry';
            c.think('⌛', 2);
          }
          if (c.data.wait2 > 55) {
            o.cancelled = true;
            gaveUp++;
            c.leave(s.right);
          }
          return false;
        }),
        run(() => {
          c.hold('bag');
          if (c.mood !== 'angry') c.mood = 'happy';
          c.leave(s.right);
        }),
      );
    };

    // ----- stock keeper: new fridges and box moves
    let keeperBusy = false;
    let keeperInside = false;
    let pushing: Prop | null = null;
    let trail: Vec[] = [];
    const moves: { b: Box; to: Fridge }[] = [];
    const depotA = angleOf(DEPOT);
    const gapAngle = (near: number) => {
      const as = fridges.map((f) => f.a).sort((x, y) => x - y);
      let best = 0;
      let bd = Infinity;
      as.forEach((a, i) => {
        const nxt = as[(i + 1) % as.length];
        const mid = norm(a + (norm(nxt - a) || TAU) / 2);
        const d = Math.abs(norm(mid - near + Math.PI) - Math.PI);
        if (d < bd) {
          bd = d;
          best = mid;
        }
      });
      return best;
    };
    const keeperTo = (f: Fridge): Vec[] => {
      if (keeperInside) return toFridge(keeper, f);
      keeperInside = true;
      const a0 = angleOf(keeper.pos);
      const g = gapAngle(a0);
      return [ringPt(a0, OUTER), ...arc(a0, g, OUTER), ringPt(g, INNER), ...arc(g, f.a, INNER), ringPt(f.a, STAND)];
    };
    const keeperOut = (): Vec[] => {
      const a0 = angleOf(keeper.pos);
      let pts: Vec[] = [];
      if (keeperInside) {
        const g = gapAngle(a0);
        pts = [ringPt(a0, INNER), ...arc(a0, g, INNER), ringPt(g, OUTER), ...arc(g, depotA, OUTER)];
      } else if (Math.hypot(keeper.x - DEPOT.x, keeper.y - DEPOT.y) > 0.3) {
        pts = [ringPt(a0, OUTER), ...arc(a0, depotA, OUTER)];
      }
      keeperInside = false;
      return [...pts, DEPOT];
    };
    const labelOf = (f: Fridge) => f.label;

    const nextMove = () => {
      const m = moves.shift();
      if (!m) {
        keeper.then(
          run(() => keeper.then(go(...keeperOut()))),
          run(() => {
            keeperBusy = false;
            if (planned > 0) {
              w.narrate(
                'moves-done',
                L(`Mudança terminada: o estoquista carregou ${planned} caixa${planned > 1 ? 's' : ''} de uma geladeira para outra.`, `Move finished: the stock keeper carried ${planned} box${planned > 1 ? 'es' : ''} from one fridge to another.`),
                mode === 'roda'
                  ? L('Rebalanceamento local: só o sucessor perdeu chaves; os demais nós nem perceberam a mudança.', 'Local rebalancing: only the successor lost keys; the other nodes never noticed.')
                  : mode === 'faixas'
                    ? L('Split de intervalo concluído: só as chaves da metade dividida migraram.', 'Range split complete: only the keys of the split half migrated.')
                    : L('Resharding concluído, mas quase todo o conjunto de dados atravessou a rede para chegar até aqui.', 'Resharding complete, but almost the whole dataset crossed the network to get here.'),
                mode === 'resto-da-divisao' ? 'warn' : 'good',
                2,
              );
            }
          }),
        );
        return;
      }
      const from = m.b.loc as Fridge;
      keeper.then(
        go(...keeperTo(from)),
        until(() => !from.user),
        run(() => {
          from.user = keeper;
          from.prop.open = true;
          from.prop.hi = true;
        }),
        wait(0.5, 'work'),
        run(() => {
          m.b.moving = true;
          keeper.hold('box', m.b.color, String(m.b.code));
          from.prop.open = false;
          from.prop.hi = false;
          from.user = null;
          keeper.then(
            go(...keeperTo(m.to)),
            until(() => !m.to.user),
            run(() => {
              m.to.user = keeper;
              m.to.prop.open = true;
              m.to.prop.hi = true;
            }),
            wait(0.45, 'work'),
            run(() => {
              m.b.loc = m.to;
              m.b.moving = false;
              keeper.drop();
              m.to.prop.open = false;
              m.to.prop.hi = false;
              m.to.user = null;
              moved++;
              nextMove();
            }),
          );
        }),
      );
    };

    const splitPlan = (): { hot: Fridge; cut: string } | null => {
      const load = (f: Fridge) => boxes.filter((b) => owner(b) === f).reduce((sum, b) => sum + b.weight, 0);
      const hot = fridges.slice().sort((x, y) => load(y) - load(x))[0];
      const mine = boxes.filter((b) => owner(b) === hot);
      const letters = [...new Set(mine.map(letter))].sort();
      if (letters.length < 2) return null;
      let best = 1;
      let bd = Infinity;
      for (let k = 1; k < letters.length; k++) {
        const left = mine.filter((b) => letter(b) < letters[k]).reduce((sum, b) => sum + b.weight, 0);
        const right = load(hot) - left;
        if (Math.abs(left - right) < bd) {
          bd = Math.abs(left - right);
          best = k;
        }
      }
      return { hot, cut: letters[best] };
    };

    const rodaAngle = (): number => {
      const sorted = fridges.map((f) => f.a).sort((x, y) => x - y);
      const n = sorted.length;
      let pick: { a: number; take: number; load: number } | null = null;
      let widest = { a: 0, len: 0 };
      sorted.forEach((fa, i) => {
        const prev = sorted[(i - 1 + n) % n];
        const len = norm(fa - prev) || TAU;
        if (len > widest.len) widest = { a: norm(prev + len / 2), len };
        const inside = boxes
          .map((b) => norm(codeAngle(b.code) - prev))
          .filter((d) => d > 0 && d <= len)
          .sort((x, y) => x - y);
        inside.forEach((d, j) => {
          const nextD = j + 1 < inside.length ? inside[j + 1] : len;
          const mid = (d + nextD) / 2;
          if (mid < 0.5 || len - mid < 0.5) return;
          const cand = { a: norm(prev + mid), take: j + 1, load: inside.length };
          const better =
            !pick ||
            (cand.take === 1 && pick.take !== 1) ||
            (cand.take === pick.take && cand.load > pick.load) ||
            (pick.take !== 1 && cand.take < pick.take);
          if (better) pick = cand;
        });
      });
      return pick ? (pick as { a: number }).a : widest.a;
    };

    const deliver = (spare: { spot: Vec; prop: Prop }, a: number, onPlace: () => void) => {
      keeperBusy = true;
      const side = P(spare.spot.x + 1.5, spare.spot.y + 0.5);
      keeper.then(
        run(() => keeper.then(go(...keeperOut(), side), wait(0.6, 'work'), run(() => {
          pushing = spare.prop;
          trail = [P(spare.spot.x + 0.5, spare.spot.y + 0.5), keeper.pos];
          const a0 = angleOf(keeper.pos);
          keeper.then(
            go(ringPt(a0, OUTER), ...arc(a0, a, OUTER)),
            run(() => {
              pushing = null;
              w.puff('steam', ringPt(a, R), 0.6, 5);
              onPlace();
            }),
          );
        }))),
      );
    };

    const refreshChalk = () => {
      if (mode === 'faixas') chalk.lines = fridges.map((f) => L(`Geladeira ${f.label}: ${rangeText(f.lo, f.hi)}`, `Fridge ${f.label}: ${rangeText(f.lo, f.hi)}`));
      else if (mode === 'resto-da-divisao')
        chalk.lines = [
          L(`nº da caixa ÷ ${fridges.length}`, `box nº ÷ ${fridges.length}`),
          L('o resto é a geladeira', 'the remainder is the fridge'),
          L(`ex.: 7 ÷ ${fridges.length} → resto ${7 % fridges.length}`, `e.g. 7 ÷ ${fridges.length} → remainder ${7 % fridges.length}`),
        ];
      else
        chalk.lines = [
          L('1. ache a marca no chão', '1. find the mark on the floor'),
          L('2. ande no sentido horário', '2. walk clockwise'),
          L('3. a 1ª geladeira é a dona', '3. the first fridge owns it'),
        ];
    };
    refreshChalk();

    w.narrate(
      'intro',
      mode === 'faixas'
        ? L('Quatro geladeiras numeradas formam uma roda em volta da chapa central, cada uma com a placa de uma faixa de letras.', 'Four numbered fridges stand in a ring around the central grill, each with a plate showing a slice of the alphabet.')
        : mode === 'resto-da-divisao'
          ? L('Quatro geladeiras numeradas de 0 a 3. A lousa ensina a conta: número da caixa dividido por 4, o resto é a geladeira.', 'Four fridges numbered 0 to 3. The chalkboard teaches the sum: box number divided by 4, the remainder is the fridge.')
          : L('Uma roda pintada no chão: as bolinhas coloridas são as marcas das caixas, e as geladeiras ficam em pé sobre a roda.', 'A ring painted on the floor: the coloured dots are the boxes’ marks, and the fridges stand on the ring.'),
      mode === 'faixas'
        ? L('Range sharding: cada shard é dono de um intervalo contíguo de chaves.', 'Range sharding: each shard owns a contiguous key range.')
        : mode === 'resto-da-divisao'
          ? L('Hash mod N: cada shard recebe as chaves cujo hash deixa resto i na divisão por N.', 'Hash mod N: each shard gets the keys whose hash leaves remainder i when divided by N.')
          : L('Anel de consistent hashing: nós e chaves recebem posições no mesmo círculo.', 'Consistent hashing ring: nodes and keys get positions on the same circle.'),
    );

    return {
      act(id) {
        if (id !== 'add') return;
        if (keeperBusy) {
          w.narrate(
            'busy',
            L('O estoquista ainda está no meio da última mudança de caixas. Espere ele terminar.', 'The stock keeper is still in the middle of the last box move. Wait for him to finish.'),
            L('Rebalanceamento em andamento: adicionar outro nó agora só aumentaria o volume de chaves em trânsito.', 'Rebalancing in progress: adding another node now would only increase the keys in flight.'),
            'warn',
            4,
          );
          return;
        }
        if (!spares.length) {
          w.narrate(
            'full',
            L('Não há mais geladeiras reserva no canto do estoquista.', 'There are no spare fridges left in the stock keeper’s corner.'),
            L('Capacidade máxima do cluster neste cenário: 7 shards.', 'Maximum cluster capacity in this scene: 7 shards.'),
            'info',
            4,
          );
          return;
        }
        let a: number;
        let plan: { hot: Fridge; cut: string } | null = null;
        if (mode === 'faixas') {
          plan = splitPlan();
          if (!plan) {
            w.narrate(
              'hot-letter',
              L('A geladeira mais procurada só tem uma letra: não há como dividir a placa. O ingrediente quente continua num lugar só.', 'The busiest fridge holds a single letter: its plate can’t be split. The hot ingredient stays in one place.'),
              L('Hot key: split de intervalo não resolve uma única chave popular; é preciso réplicas de leitura ou cache dessa chave.', 'Hot key: a range split can’t fix one popular key; it needs read replicas or caching for that key.'),
              'warn',
              4,
            );
            return;
          }
          a = SLOTS[fridges.length - 4];
        } else if (mode === 'resto-da-divisao') a = SLOTS[fridges.length - 4];
        else a = rodaAngle();
        const spare = spares.shift()!;
        const label = mode === 'resto-da-divisao' ? String(fridges.length) : String(fridges.length + 1);
        keeper.say(L('Lá vou eu com a geladeira nova!', 'Here comes the new fridge!'), 1.8);
        deliver(spare, a, () => {
          const p = plan;
          let oldRange = '';
          if (p) {
            oldRange = rangeText(p.hot.lo, p.hot.hi);
            const hi = p.hot.hi;
            p.hot.hi = String.fromCharCode(p.cut.charCodeAt(0) - 1);
            if (p.hot.sign) p.hot.sign.text = rangeText(p.hot.lo, p.hot.hi);
            install(spare.prop, a, label, p.cut, hi);
          } else install(spare.prop, a, label);
          const f = fridges[fridges.length - 1];
          moves.length = 0;
          for (const b of boxes) {
            const t = owner(b);
            if (t !== b.loc) moves.push({ b, to: t });
          }
          planned = moves.length;
          changeStart = moved;
          refreshChalk();
          const total = boxes.length;
          if (mode === 'faixas' && p) {
            w.narrate(
              'add',
              L(
                `Geladeira ${label} chegou e a placa ${oldRange} foi dividida: ${rangeText(p.hot.lo, p.hot.hi)} fica na Geladeira ${p.hot.label}, ${rangeText(f.lo, f.hi)} vai para a nova. ${planned === 1 ? 'Só uma caixa troca' : `Só ${planned} caixas trocam`} de lugar.`,
                `Fridge ${label} arrived and plate ${oldRange} was split: ${rangeText(p.hot.lo, p.hot.hi)} stays in Fridge ${p.hot.label}, ${rangeText(f.lo, f.hi)} goes to the new one. Only ${planned === 1 ? 'one box moves' : `${planned} boxes move`}.`,
              ),
              L(
                `Split de shard por intervalo: o ponto de corte foi escolhido pela carga. ${planned}/${total} chaves migram, só do shard dividido.`,
                `Range shard split: the cut point was chosen by load. ${planned}/${total} keys migrate, only from the split shard.`,
              ),
              'good',
              2,
            );
            const lonely = fridges.find((g) => {
              const mine = boxes.filter((b) => owner(b) === g);
              return mine.length === 1 && mine[0].weight >= 0.15;
            });
            if (lonely) {
              const only = boxes.find((b) => owner(b) === lonely)!;
              w.narrate(
                'lonely',
                L(
                  `A Geladeira ${lonely.label} ficou só com o ${only.pt}, e mesmo assim é a mais procurada: dividir a placa não esfria um ingrediente quente.`,
                  `Fridge ${lonely.label} now holds only ${only.en}, and it is still the busiest: splitting the plate can’t cool down a hot ingredient.`,
                ),
                L('Hot key: uma única chave popular não se divide por range; precisa de réplicas ou cache dedicado.', 'Hot key: a single popular key can’t be split by range; it needs replicas or a dedicated cache.'),
                'warn',
                2,
              );
            }
          } else if (mode === 'resto-da-divisao') {
            w.narrate(
              'add',
              L(
                `Geladeira ${label} chegou. Agora a conta é ÷ ${fridges.length}: ${planned} das ${total} caixas mudam de geladeira! O estoquista vai ter que carregar quase tudo.`,
                `Fridge ${label} arrived. Now the sum is ÷ ${fridges.length}: ${planned} of the ${total} boxes change fridge! The stock keeper has to carry almost everything.`,
              ),
              L(
                `hash mod ${fridges.length}: trocar N remapeou ${planned}/${total} chaves (${Math.round((planned / total) * 100)}%). Em produção isso é migrar quase todo o dataset, com leituras errando o shard durante a mudança.`,
                `hash mod ${fridges.length}: changing N remapped ${planned}/${total} keys (${Math.round((planned / total) * 100)}%). In production that means migrating almost the whole dataset, with reads missing their shard meanwhile.`,
              ),
              'bad',
              2,
            );
          } else {
            const others = fridges.filter((g) => g !== f);
            const prev = others.reduce((x, y) => (norm(f.a - y.a) < norm(f.a - x.a) ? y : x));
            const next = others.reduce((x, y) => (norm(y.a - f.a) < norm(x.a - f.a) ? y : x));
            const names = moves.map((m) => m.b.pt).join(', ');
            const namesEn = moves.map((m) => m.b.en).join(', ');
            w.narrate(
              'add',
              L(
                `Geladeira ${label} entrou na roda entre a ${labelOf(prev)} e a ${labelOf(next)}. Só ${planned === 1 ? 'uma caixa muda' : `${planned} caixas mudam`} (${names}), vinda${planned === 1 ? '' : 's'} da vizinha, a Geladeira ${labelOf(next)}. O resto da cozinha nem se mexe.`,
                `Fridge ${label} joined the ring between ${labelOf(prev)} and ${labelOf(next)}. Only ${planned === 1 ? 'one box moves' : `${planned} boxes move`} (${namesEn}), from its neighbour, Fridge ${labelOf(next)}. The rest of the kitchen doesn’t budge.`,
              ),
              L(
                `Consistent hashing: o novo nó assume só o arco entre o predecessor e ele. ${planned}/${total} chaves migram, todas do sucessor (com mod N seriam ~${Math.round(total * (fridges.length - 1) / fridges.length)}).`,
                `Consistent hashing: the new node takes over only the arc between its predecessor and itself. ${planned}/${total} keys migrate, all from the successor (with mod N it would be ~${Math.round(total * (fridges.length - 1) / fridges.length)}).`,
              ),
              'good',
              2,
            );
          }
          nextMove();
        });
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 1.2); n > 0; n--) spawnCustomer();
        // cashier takes orders at the window
        if (!cashC) {
          const c = qLine.frontReady();
          if (c) {
            cashC = c;
            cashT = 1.0;
            cashier.pose = 'work';
            const b = pickBox();
            c.data.want = b;
            c.say(L(`Um com ${b.pt} extra!`, `One with extra ${b.en}!`), 1.6);
          }
        } else {
          cashT -= dt;
          if (cashT <= 0) {
            const c = cashC;
            cashC = null;
            cashier.pose = undefined;
            const o: FridgeOrder = { box: c.data.want as Box, n: ++orderNo, done: false, cancelled: false };
            orders.push(o);
            c.data.order = o;
            qLine.leave(c);
            const k = waitK++ % 4;
            c.walkTo(P(13.2 + k * 0.5, 11.05 + (k % 2) * 0.3));
          }
        }
        // pushed fridge trails behind the stock keeper
        if (pushing) {
          const last = trail[trail.length - 1];
          if (Math.hypot(keeper.x - last.x, keeper.y - last.y) > 0.05) trail.push(keeper.pos);
          let need = 0.95;
          let pt = trail[0];
          for (let i = trail.length - 1; i > 0; i--) {
            const seg = Math.hypot(trail[i].x - trail[i - 1].x, trail[i].y - trail[i - 1].y);
            if (seg >= need) {
              const f = need / seg;
              pt = P(trail[i].x + (trail[i - 1].x - trail[i].x) * f, trail[i].y + (trail[i - 1].y - trail[i].y) * f);
              break;
            }
            need -= seg;
          }
          if (trail.length > 80) trail.splice(0, trail.length - 80);
          pushing.x = pt.x - 0.5;
          pushing.y = pt.y - 0.5;
        }
        rail.tickets = orders
          .filter((o) => !o.cancelled)
          .slice(0, 8)
          .map((o) => ({ n: o.n % 100, color: o.box.color }));
        for (const f of fridges) f.prop.boxes = boxes.filter((b) => b.loc === f && !b.moving).map((b) => b.color);
        if (ring) {
          ring.marks = [
            ...boxes.map((b) => ({ a: codeAngle(b.code), color: b.moving ? '#ffffff' : b.color })),
            ...fridges.map((f) => ({ a: f.a, color: COLORS.red, big: true })),
          ];
        }
        let maxLine = 0;
        let busiest = fridges[0];
        for (const f of fridges) {
          const q = f.line.length;
          if (q > maxLine) {
            maxLine = q;
            busiest = f;
          }
        }
        peak = Math.max(peak, maxLine);
        if (mode === 'faixas' && maxLine >= 3) {
          const load = (f: Fridge) => boxes.filter((b) => b.loc === f).reduce((sum, b) => sum + b.weight, 0);
          const idle = fridges.reduce((x, y) => (load(y) < load(x) ? y : x));
          w.narrate(
            'hot',
            L(
              `${maxLine} cozinheiros parados na frente da Geladeira ${busiest.label} (${rangeText(busiest.lo, busiest.hi)}), enquanto a Geladeira ${idle.label} (${rangeText(idle.lo, idle.hi)}) quase não é aberta.`,
              `${maxLine} cooks stuck in front of Fridge ${busiest.label} (${rangeText(busiest.lo, busiest.hi)}), while Fridge ${idle.label} (${rangeText(idle.lo, idle.hi)}) is barely opened.`,
            ),
            L(
              'Hot shard: a divisão por intervalo seguiu a ordem das chaves, não a carga. Um shard satura (fila, latência) enquanto outros ficam ociosos.',
              'Hot shard: range partitioning followed key order, not load. One shard saturates (queueing, latency) while others sit idle.',
            ),
            'warn',
            14,
          );
        }
        if (mode !== 'faixas' && maxLine >= 3) {
          w.narrate(
            'queue',
            L(`Fila de ${maxLine} cozinheiros na Geladeira ${busiest.label}: muitos pedidos seguidos caíram na mesma geladeira.`, `A line of ${maxLine} cooks at Fridge ${busiest.label}: many orders in a row landed on the same fridge.`),
            L('Mesmo com distribuição uniforme de chaves, a carga instantânea pode concentrar num shard (rajada ou chave popular).', 'Even with an even key spread, instantaneous load can pile onto one shard (bursts or a popular key).'),
            'info',
            20,
          );
        }
        if (mode === 'roda' && w.t > 25) {
          const big = fridges.find((f) => boxes.filter((b) => b.loc === f).length >= 5);
          if (big) {
            w.narrate(
              'arc',
              L(
                `A Geladeira ${big.label} cuida de um trecho comprido da roda e guarda ${boxes.filter((b) => b.loc === big).length} caixas; outras guardam bem menos.`,
                `Fridge ${big.label} covers a long stretch of the ring and keeps ${boxes.filter((b) => b.loc === big).length} boxes; others keep far fewer.`,
              ),
              L('Com poucos nós o anel fica desigual. Nós virtuais (várias posições por nó) equilibram os arcos.', 'With few nodes the ring is uneven. Virtual nodes (many positions per node) even out the arcs.'),
              'info',
              45,
            );
          }
        }
        w.stat('moved', L('Caixas movidas', 'Boxes moved'), moved, mode === 'resto-da-divisao' && moved > 4 ? 'warn' : undefined);
        if (planned) w.stat('change', L('Mudança atual', 'Current move'), `${moved - changeStart}/${planned}`, moves.length ? 'warn' : 'good');
        w.stat('queue', L('Fila na geladeira mais cheia', 'Line at the busiest fridge'), maxLine, maxLine >= 3 ? 'bad' : maxLine >= 2 ? 'warn' : 'good');
        w.stat('peak', L('Maior fila até agora', 'Longest line so far'), peak);
        w.stat('served', L('Lanches entregues', 'Burgers handed out'), delivered, 'good');
        if (wasted) w.stat('wasted', L('Viagens em vão', 'Wasted trips'), wasted, 'warn');
        if (gaveUp) w.stat('gave', L('Desistiram', 'Gave up'), gaveUp, 'bad');
        w.stat('fridges', L('Geladeiras', 'Fridges'), fridges.length);
      },
    };
  },
};

// ------------------------------------------------------------------ bloom filter
interface Item {
  pt: string;
  en: string;
  color: string;
}

const HOLES = 24;
const holesOf = (name: string): number[] => {
  const out: number[] = [];
  for (const seed of [0x811c9dc5, 0x9747b28c, 0x2f6b1d3a]) {
    let h = seed;
    for (const ch of name.toLowerCase()) {
      h ^= ch.charCodeAt(0);
      h = Math.imul(h, 16777619) >>> 0;
    }
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b) >>> 0;
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35) >>> 0;
    h = (h ^ (h >>> 16)) >>> 0;
    let k = h % HOLES;
    while (out.includes(k)) k = (k + 1) % HOLES;
    out.push(k);
  }
  return out;
};

const item = (pt: string, en: string, color = '#c9b27a'): Item => ({ pt, en, color });
const PANTRY: Item[] = [
  item('Picles', 'Pickles', '#6c9a3a'),
  item('Cheddar', 'Cheddar', '#e8a531'),
  item('Bacon', 'Bacon', '#b5523b'),
  item('Jalapeño', 'Jalapeño', '#3f8f3a'),
  item('Rúcula', 'Rocket', '#2f7a3a'),
  item('Cebola roxa', 'Red onion', '#8e3b6b'),
];
const NEW_ITEMS: Item[] = [
  item('Gorgonzola', 'Gorgonzola', '#9ec1d9'),
  item('Abacaxi', 'Pineapple', '#f0c75a'),
  item('Shiitake', 'Shiitake', '#6b4b2e'),
  item('Ovo caipira', 'Free-range egg', '#f4e3b5'),
  item('Queijo coalho', 'Grilling cheese', '#e9d8a6'),
  item('Palmito', 'Heart of palm', '#e6e1c8'),
  item('Pastrami', 'Pastrami', '#a3473a'),
  item('Brie', 'Brie', '#f2ead3'),
];
const EXOTIC: Item[] = [
  item('Trufa negra', 'Black truffle'),
  item('Caviar', 'Caviar'),
  item('Kimchi', 'Kimchi'),
  item('Foie gras', 'Foie gras'),
  item('Wasabi', 'Wasabi'),
  item('Queijo vegano', 'Vegan cheese'),
  item('Escargot', 'Escargot'),
  item('Polvo', 'Octopus'),
  item('Cogumelo enoki', 'Enoki mushroom'),
  item('Lagosta', 'Lobster'),
  item('Alcaparras', 'Capers'),
  item('Natto', 'Natto'),
  item('Ovas de peixe', 'Fish roe'),
  item('Jaca', 'Jackfruit'),
  item('Tofu defumado', 'Smoked tofu'),
  item('Pão de queijo', 'Cheese bread'),
];

export const tabuleta: ScenarioDef = {
  id: 'tabuleta',
  group: 'estoque',
  icon: '📌',
  title: L('Tabuleta de furos no caixa', 'Pegboard at the register'),
  simulators: ['bloom-filter'],
  concepts: ['Bloom Filter', 'k funções hash', 'Falso positivo', 'Nunca falso negativo', 'Taxa de falso positivo', 'Evitar leitura cara'],
  size: { w: 16, h: 11 },
  modes: [
    {
      id: 'sem-tabuleta',
      label: L('Sempre ir à câmara', 'Always walk to the cold room'),
      kitchen: L(
        'Não há tabuleta. A cada “vocês têm…?”, o caixa larga o balcão e atravessa a cozinha até a câmara fria no fundo para conferir, tenha a casa o ingrediente ou não. A fila espera.',
        'There is no pegboard. For every “do you have…?”, the cashier leaves the counter and crosses the kitchen to the cold room at the back to check, whether the house stocks it or not. The line waits.',
      ),
      system: L(
        'Sem filtro: toda consulta, inclusive por chaves que não existem, paga a leitura cara (disco, rede ou banco).',
        'No filter: every lookup, including for keys that don’t exist, pays for the expensive read (disk, network or database).',
      ),
    },
    {
      id: 'com-tabuleta',
      label: L('Tabuleta de furos', 'Pegboard'),
      kitchen: L(
        'Atrás do caixa há uma tabuleta com 24 furos. Cada ingrediente da casa espetou pinos em 3 furos, escolhidos pelas letras do nome. Algum dos 3 furos vazio? “Não trabalhamos”, na hora. Todos com pino? Aí sim o caixa vai conferir na câmara fria.',
        'Behind the register hangs a pegboard with 24 holes. Every ingredient the house stocks has put pins in 3 holes, picked from the letters of its name. Any of the 3 holes empty? “We don’t carry it”, right away. All pinned? Only then does the cashier walk to the cold room.',
      ),
      system: L(
        'Bloom filter: vetor de m=24 bits e k=3 funções hash. Algum bit 0 ⇒ ausente com certeza; todos 1 ⇒ “talvez” (pode ser falso positivo). Nunca há falso negativo.',
        'Bloom filter: an m=24 bit array and k=3 hash functions. Any bit 0 ⇒ definitely absent; all 1 ⇒ “maybe” (could be a false positive). Never a false negative.',
      ),
    },
  ],
  actions: [
    { id: 'exotico', icon: '🦑', label: L('Cliente pede item exótico', 'Customer asks for an exotic item') },
    { id: 'cadastrar', icon: '📌', label: L('Cadastrar ingrediente novo', 'Register a new ingredient'), modes: ['com-tabuleta'] },
  ],
  build(w, mode) {
    const board = mode === 'com-tabuleta';
    const s = shop(w, { doorX: 6.5, sign: L('Hamburgueria Dinamos', 'Dinamos Burgers'), windows: [9] });
    s.roomProp.zones = [{ x: 1, y: 1, w: 14, d: 2.2, floor: 'kitchen' }];
    counterRow(w, 2, 3.2, 5, 'x', 'red');
    const reg = w.add<Prop>({ kind: 'register', x: 3, y: 3.2, z: 0.9 });
    w.add({ kind: 'sign', x: 2.8, y: 3.2, z: 1.75, len: 1.4, text: L('Caixa', 'Register') });
    const HOME = P(3.5, 2.75);
    const BOARD = P(3.5, 1.5);
    const cashier = staff(w, 'cashier', HOME, 3.2);

    const pins: boolean[] = Array(HOLES).fill(false);
    const stocked: Item[] = [...PANTRY];
    for (const it of stocked) for (const h of holesOf(it.pt)) pins[h] = true;
    const peg = w.add<Prop>({ kind: 'pegboard', x: 2.2, y: 1, face: 'x', z: 1.0, len: 2.6, h: 0.8, pins, cols: 8, hi: [] as number[], hidden: !board });
    w.add({ kind: 'sign', x: 2.2, y: 1, z: 1.88, len: 2.6, hang: false, up: board, text: L('Furo vazio? Não temos!', 'Empty hole? We don’t carry it!') });
    const chalk = w.add<Prop>({ kind: 'chalk', x: 5.1, y: 1, face: 'x', z: 0.95, len: 2.5, h: 1.2, title: L('Na câmara fria', 'In the cold room'), lines: [] });

    counterRow(w, 8, 1, 3, 'x');
    w.add({ kind: 'griddle', x: 8, y: 1, patties: [{ c: 0.5 }, { c: 0.2 }, null, { c: 0.8 }] });
    w.add({ kind: 'fryer', x: 10, y: 1, busy: true });
    staff(w, 'cook', P(8.5, 2.4)).pose = 'work';
    const walkin = w.add<Prop>({ kind: 'walkin', x: 12.1, y: 1.05, w: 2.7, d: 2.3, boxes: [], open: false, hi: false });
    w.add({ kind: 'sign', x: 12.35, y: 3.35, z: 2.2, len: 2.2, text: L('Câmara fria', 'Cold room') });
    const COLD = P(13.45, 4.2);
    const TO_COLD = [P(7.55, 2.85), P(11.55, 2.85), P(11.8, 4.0), COLD];
    const FROM_COLD = [P(11.8, 4.0), P(11.55, 2.85), P(7.55, 2.85), HOME];

    diners(w, s, [P(9.4, 5.4), P(12.0, 5.5), P(10.4, 7.3)]);
    w.add({ kind: 'table', x: 13.1, y: 7.4 });
    w.add({ kind: 'plant', x: 14.2, y: 5.2 });
    w.add({ kind: 'lamp', x: 10.5, y: 6.2 });
    const line = new Line([P(3.5, 4.65), P(3.5, 6.3), P(5.0, 7.0), P(7.6, 7.3)], 0.66);

    let busy = false;
    let trips = 0;
    let wastedTrips = 0;
    let instant = 0;
    let found = 0;
    let gaveUp = 0;
    let falsePos = 0;
    let keeperBusy = false;
    const newPool = [...NEW_ITEMS];
    const filled = () => pins.filter(Boolean).length;
    const fpRate = () => Math.round(Math.pow(filled() / HOLES, 3) * 100);

    const ask = (forceExotic = false) => {
      if (line.length >= 9) return;
      const c = s.customer();
      const exotic = forceExotic || !w.chance(0.35);
      const pool = exotic ? EXOTIC.filter((e) => !stocked.includes(e)) : stocked;
      c.data.item = w.pick(pool);
      c.then(go(s.door, s.inside), run(() => line.join(c)), until(() => !!c.data.done));
    };

    const finish = (c: Actor, result: 'yes' | 'no' | 'fp' | 'none') => {
      const it = c.data.item as Item;
      cashier.drop();
      peg.hi = [];
      line.leave(c);
      c.data.done = true;
      reg.busy = false;
      if (result === 'yes') {
        cashier.say(L(`Temos ${it.pt}! Sai já.`, `We have ${it.en}! Coming right up.`), 1.8);
        c.mood = 'happy';
        c.hold('bag');
        found++;
      } else if (result === 'no') {
        c.say(L('Tudo bem, vou de clássico!', 'No problem, I’ll take the classic!'), 1.6);
        c.hold('bag');
      } else {
        cashier.say(L(`Desculpe, não temos ${it.pt}.`, `Sorry, we don’t have ${it.en}.`), 1.8);
        c.mood = 'sad';
      }
      s.out(c, [P(4.8, 5.3)]);
      busy = false;
    };

    const walkToCold = (c: Actor) => {
      const it = c.data.item as Item;
      cashier.then(
        go(...TO_COLD),
        run(() => {
          walkin.open = true;
          walkin.hi = true;
          trips++;
        }),
        wait(1.3, 'work'),
        run(() => {
          walkin.open = false;
          walkin.hi = false;
          const has = stocked.includes(it);
          if (has) cashier.hold('box', it.color);
          else {
            cashier.think('🤷', 2);
            wastedTrips++;
            if (board) {
              falsePos++;
              w.narrate(
                'fp',
                L(
                  `${it.pt}: os 3 furos tinham pino, mas eram pinos de outros ingredientes. O caixa foi até a câmara à toa.`,
                  `${it.en}: all 3 holes had pins, but they belonged to other ingredients. The cashier walked to the cold room for nothing.`,
                ),
                L(
                  `Falso positivo: os k bits foram ligados por outras chaves. Com ${filled()}/${HOLES} bits em 1, a taxa ≈ (${filled()}/${HOLES})³ ≈ ${fpRate()}%.`,
                  `False positive: the k bits were set by other keys. With ${filled()}/${HOLES} bits set, the rate ≈ (${filled()}/${HOLES})³ ≈ ${fpRate()}%.`,
                ),
                'warn',
                6,
              );
            } else {
              w.narrate(
                'nothing',
                L(`Caminhada inteira até a câmara para descobrir que a casa não trabalha com ${it.pt}.`, `A full walk to the cold room just to find out the house doesn’t carry ${it.en}.`),
                L('Consulta negativa sem filtro: custa a mesma leitura cara de uma positiva, e é a maioria das perguntas.', 'Negative lookup without a filter: it costs the same expensive read as a positive one, and most questions are negative.'),
                'warn',
                12,
              );
            }
          }
          cashier.then(go(...FROM_COLD), run(() => finish(c, has ? 'yes' : board ? 'fp' : 'none')));
        }),
      );
    };

    const checkBoard = (c: Actor) => {
      const it = c.data.item as Item;
      const holes = holesOf(it.pt);
      cashier.then(
        go(BOARD),
        run(() => {
          peg.hi = holes;
          cashier.pose = 'point';
        }),
        wait(0.9),
        run(() => {
          cashier.pose = undefined;
          const empty = holes.filter((h) => !pins[h]);
          if (empty.length) {
            instant++;
            cashier.say(L(`Não trabalhamos com ${it.pt}, desculpe!`, `We don’t carry ${it.en}, sorry!`), 1.8);
            w.narrate(
              'empty',
              L(
                `${it.pt}: ${empty.length === 1 ? 'um dos 3 furos está vazio' : `${empty.length} dos 3 furos estão vazios`}. Resposta na hora, sem ninguém sair do balcão.`,
                `${it.en}: ${empty.length === 1 ? 'one of its 3 holes is empty' : `${empty.length} of its 3 holes are empty`}. Answer on the spot, nobody leaves the counter.`,
              ),
              L('Bit 0 ⇒ a chave definitivamente não existe. O filtro evitou uma leitura cara (disco/banco) sem chance de erro.', 'Bit 0 ⇒ the key definitely doesn’t exist. The filter skipped an expensive read (disk/database) with zero chance of error.'),
              'good',
              10,
            );
            cashier.then(go(HOME), run(() => finish(c, 'no')));
            return;
          }
          const real = stocked.includes(it);
          w.narrate(
            real ? 'maybe-real' : 'maybe',
            L(
              `${it.pt}: os 3 furos estão com pino. Pode ser que tenha, então o caixa vai conferir na câmara fria.`,
              `${it.en}: all 3 holes are pinned. Maybe we have it, so the cashier walks to the cold room to check.`,
            ),
            real
              ? L('Todos os bits em 1 ⇒ “talvez”. Uma chave inserida sempre encontra seus k bits ligados: nunca há falso negativo.', 'All bits set ⇒ “maybe”. An inserted key always finds its k bits set: there are never false negatives.')
              : L('Todos os bits em 1 ⇒ “talvez”: o filtro não sabe quem ligou cada bit, então a leitura no armazenamento é obrigatória.', 'All bits set ⇒ “maybe”: the filter doesn’t know who set each bit, so the storage read is required.'),
            'info',
            14,
          );
          walkToCold(c);
        }),
      );
    };

    const serve = (c: Actor) => {
      busy = true;
      reg.busy = true;
      c.data.serving = true;
      const it = c.data.item as Item;
      c.say(L(`Vocês têm ${it.pt}?`, `Do you have ${it.en}?`), 2);
      cashier.now(
        wait(0.7, 'talk'),
        run(() => (board ? checkBoard(c) : walkToCold(c))),
      );
    };

    w.narrate(
      'intro',
      board
        ? L('Na parede atrás do caixa, a tabuleta de 24 furos: os 6 ingredientes da casa já espetaram seus pinos, 3 cada um.', 'On the wall behind the register, the 24-hole pegboard: the house’s 6 ingredients already put in their pins, 3 each.')
        : L('Sem tabuleta: toda pergunta sobre ingrediente vira uma caminhada até a câmara fria, no fundo da cozinha.', 'No pegboard: every ingredient question turns into a walk to the cold room at the back of the kitchen.'),
      board
        ? L('Bloom filter com m=24 bits e k=3: cada inserção liga 3 bits escolhidos por funções hash do nome.', 'Bloom filter with m=24 bits and k=3: each insert sets 3 bits chosen by hash functions of the name.')
        : L('Sem filtro probabilístico na frente do armazenamento, cada lookup vira I/O.', 'Without a probabilistic filter in front of storage, every lookup turns into I/O.'),
    );

    return {
      act(id) {
        if (id === 'exotico') {
          ask(true);
          w.narrate(
            'exotic',
            L('Entrou um cliente curioso, querendo um ingrediente que quase nenhuma hamburgueria tem.', 'A curious customer walked in, after an ingredient almost no burger joint carries.'),
            L('Consulta por chave provavelmente inexistente: o caso em que um Bloom filter mais economiza.', 'Lookup for a key that probably doesn’t exist: the case where a Bloom filter saves the most.'),
            'info',
            3,
          );
        }
        if (id === 'cadastrar' && board) {
          if (keeperBusy || !newPool.length) return;
          const it = newPool.shift()!;
          keeperBusy = true;
          const holes = holesOf(it.pt);
          const k = staff(w, 'stock', P(s.door.x, s.door.y), 2.8);
          k.hold('box', it.color);
          const steps: Step[] = [go(s.inside, P(7.55, 5.0), P(7.55, 2.85), P(2.8, 1.5)), run(() => (peg.hi = holes))];
          for (const h of holes) {
            steps.push(
              wait(0.45, 'work'),
              run(() => {
                pins[h] = true;
                w.puff('spark', P(3.5, 1.05), 1.4, 2);
              }),
            );
          }
          steps.push(
            run(() => {
              w.narrate(
                'add',
                L(
                  `${it.pt} entrou no cardápio: o estoquista espetou 3 pinos novos. A tabuleta tem agora ${filled()} de ${HOLES} furos ocupados.`,
                  `${it.en} joined the menu: the stock keeper put in 3 new pins. The pegboard now has ${filled()} of ${HOLES} holes filled.`,
                ),
                L(
                  `Inserção liga k bits. Mais elementos ⇒ mais bits em 1 ⇒ taxa de falso positivo ≈ ${fpRate()}%. Dimensione m e k pelo n esperado; remover exige um counting Bloom filter.`,
                  `An insert sets k bits. More elements ⇒ more bits set ⇒ false-positive rate ≈ ${fpRate()}%. Size m and k for the expected n; deleting needs a counting Bloom filter.`,
                ),
                filled() > 17 ? 'warn' : 'info',
                2,
              );
            }),
            go(P(7.55, 2.85), P(11.55, 2.85), P(11.8, 4.0), COLD),
            run(() => (walkin.open = true)),
            wait(0.8, 'work'),
            run(() => {
              walkin.open = false;
              stocked.push(it);
              k.drop();
              peg.hi = [];
              keeperBusy = false;
              k.leave(P(8.3, 4.6), s.inside, s.door, s.right);
            }),
          );
          k.then(...steps);
        }
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 0.35); n > 0; n--) ask();
        if (!busy) {
          const c = line.frontReady();
          if (c) serve(c);
        }
        for (const c of [...line.members]) {
          if (c.data.serving) continue;
          if (patience(w, c, 20, dt) && c.data.waited > 32) {
            line.leave(c);
            c.data.done = true;
            gaveUp++;
            s.out(c);
            w.narrate(
              'gave-up',
              L('Um cliente cansou de esperar o caixa voltar da câmara fria e foi embora.', 'A customer got tired of waiting for the cashier to come back from the cold room and left.'),
              L('Cada lookup caro bloqueia a fila: a latência de cauda cresce e clientes desistem (timeouts).', 'Each expensive lookup blocks the queue: tail latency grows and clients give up (timeouts).'),
              'bad',
              12,
            );
          }
        }
        if (!board && line.length >= 5) {
          w.narrate(
            'line',
            L(`${line.length} pessoas na fila enquanto o caixa caminha até a câmara para cada pergunta.`, `${line.length} people in line while the cashier walks to the cold room for every question.`),
            L('Sem filtro, a vazão do caixa é limitada pela leitura mais lenta, até para respostas “não existe”.', 'Without a filter, throughput is bound by the slowest read, even for “doesn’t exist” answers.'),
            'warn',
            16,
          );
        }
        if (board && filled() >= 19) {
          w.narrate(
            'crowded',
            L('A tabuleta está quase toda espetada: quase toda pergunta passa no teste dos 3 furos e vira caminhada.', 'The pegboard is almost fully pinned: nearly every question passes the 3-hole test and becomes a walk.'),
            L('Filtro saturado: com quase todos os bits em 1 ele deixa de filtrar. Hora de um vetor maior (m) ou de reconstruir.', 'Saturated filter: with almost every bit set it stops filtering. Time for a bigger array (m) or a rebuild.'),
            'bad',
            30,
          );
        }
        walkin.boxes = stocked.slice(-8).map((it) => it.color);
        chalk.lines = stocked.length > 7 ? [...stocked.slice(0, 6).map((it) => L(it.pt, it.en)), L(`+${stocked.length - 6} itens`, `+${stocked.length - 6} items`)] : stocked.map((it) => L(it.pt, it.en));
        w.stat('trips', L('Idas à câmara fria', 'Walks to the cold room'), trips);
        w.stat('wasted', L('Idas em vão', 'Wasted walks'), wastedTrips, wastedTrips ? 'warn' : undefined);
        w.stat('found', L('Achados na câmara', 'Found in the cold room'), found, 'good');
        if (board) {
          w.stat('instant', L('Respondidos na hora', 'Answered on the spot'), instant, 'good');
          w.stat('fp', L('Tabuleta enganou', 'Pegboard fooled us'), falsePos, falsePos ? 'warn' : undefined);
          w.stat('holes', L('Furos com pino', 'Pinned holes'), `${filled()}/${HOLES}`, filled() > 17 ? 'warn' : undefined);
        }
        w.stat('line', L('Fila no caixa', 'Line at the register'), line.length, line.length >= 5 ? 'warn' : undefined);
        if (gaveUp) w.stat('gave', L('Desistiram', 'Gave up'), gaveUp, 'bad');
      },
    };
  },
};

// ------------------------------------------------------------------ inverted index
interface Card {
  pt: string;
  en: string;
  saypt: string;
  sayen: string;
  color: string;
}
interface Recipe {
  n: number;
  tags: number[];
  indexed: number[];
}

const CARDS: Card[] = [
  { pt: 'Bacon', en: 'Bacon', saypt: 'com bacon', sayen: 'with bacon', color: '#b5523b' },
  { pt: 'Cheddar', en: 'Cheddar', saypt: 'com cheddar', sayen: 'with cheddar', color: '#e8a531' },
  { pt: 'Cebola', en: 'Onion', saypt: 'com cebola', sayen: 'with onion', color: '#c98d4a' },
  { pt: 'Sem glúten', en: 'Gluten-free', saypt: 'sem glúten', sayen: 'gluten-free', color: '#e9d8a6' },
  { pt: 'Picles', en: 'Pickles', saypt: 'com picles', sayen: 'with pickles', color: '#6c9a3a' },
  { pt: 'Frango', en: 'Chicken', saypt: 'de frango', sayen: 'chicken', color: '#f0c75a' },
  { pt: 'Vegano', en: 'Vegan', saypt: 'vegano', sayen: 'vegan', color: '#5fae57' },
  { pt: 'Ovo', en: 'Egg', saypt: 'com ovo', sayen: 'with egg', color: '#f4e3b5' },
  { pt: 'Cogumelo', en: 'Mushroom', saypt: 'com cogumelo', sayen: 'with mushrooms', color: '#8a6a4a' },
  { pt: 'Pimenta', en: 'Chilli', saypt: 'apimentado', sayen: 'spicy', color: '#d6453d' },
];
const BOOK: number[][] = [
  [0, 1, 2],
  [5, 4],
  [6, 8, 3],
  [0, 7, 1],
  [5, 9, 2],
  [3, 0, 4],
  [1, 8],
  [6, 9, 2, 3],
  [7, 5],
  [0, 9],
  [1, 2, 4],
  [3, 5, 1],
  [8, 7, 3],
  [0, 2],
  [6, 4],
  [5, 8, 1],
  [3, 0, 1],
  [9, 7],
  [2, 8],
  [6, 3],
];
const NEW_RECIPES: number[][] = [
  [0, 8, 3],
  [6, 9, 4],
  [5, 1, 2],
  [7, 0, 9],
];
const AND_ASKS: [number, number][] = [
  [3, 0],
  [1, 2],
  [5, 8],
  [6, 9],
  [7, 0],
  [4, 6],
  [8, 3],
  [0, 2],
];
const OR_ASKS: [number, number][] = [
  [1, 2],
  [6, 8],
  [4, 9],
  [5, 7],
  [3, 6],
];
const HARD_AND: [number, number][] = [
  [9, 1],
  [6, 7],
  [8, 3],
];
const HARD_OR: [number, number][] = [
  [6, 9],
  [7, 4],
];
const joinList = (ns: number[], and: string) => (ns.length < 2 ? ns.join('') : `${ns.slice(0, -1).join(', ')} ${and} ${ns[ns.length - 1]}`);

export const fichario: ScenarioDef = {
  id: 'fichario',
  group: 'estoque',
  icon: '🗂️',
  title: L('Fichário de ingredientes', 'Ingredient card index'),
  simulators: ['inverted-index'],
  concepts: ['Inverted Index', 'Posting list', 'Full scan', 'AND = interseção', 'OR = união', 'Custo de atualização do índice'],
  size: { w: 16, h: 11 },
  modes: [
    {
      id: 'folhear-livro',
      label: L('Folhear o livro', 'Flip through the book'),
      kitchen: L(
        'Cliente com pedido difícil? O caixa vai até o livro de receitas e folheia página por página, conferindo os ingredientes de cada receita. A fila espera cada página.',
        'A customer with a tricky order? The cashier goes to the recipe book and flips page by page, checking every recipe’s ingredients. The line waits for every page.',
      ),
      system: L(
        'Full scan: sem índice, cada busca lê todos os documentos. Custo O(N) por consulta, crescendo com o acervo.',
        'Full scan: without an index every search reads every document. O(N) per query, growing with the collection.',
      ),
    },
    {
      id: 'fichario-e',
      label: L('Fichário: os dois', 'Card index: both'),
      kitchen: L(
        'No balcão há um fichário com uma ficha por ingrediente; cada ficha lista os números das receitas que o usam. Para “sem glúten e com bacon”, o caixa puxa as 2 fichas e risca os números que aparecem nas duas.',
        'On the counter sits a card box with one card per ingredient; each card lists the numbers of the recipes that use it. For “gluten-free and with bacon”, the cashier pulls the 2 cards and circles the numbers that appear on both.',
      ),
      system: L(
        'Índice invertido: termo → posting list de IDs. Consulta AND = interseção das listas ordenadas (merge linear), sem tocar nos documentos.',
        'Inverted index: term → posting list of IDs. An AND query = intersection of sorted lists (linear merge), never touching the documents.',
      ),
    },
    {
      id: 'fichario-ou',
      label: L('Fichário: qualquer um', 'Card index: either'),
      kitchen: L(
        'Mesmo fichário, mas o cliente aceita qualquer um dos dois (“com cheddar ou com cebola”): o caixa junta todos os números das 2 fichas, sem repetir.',
        'Same card box, but the customer takes either (“with cheddar or with onion”): the cashier gathers every number from both cards, without repeats.',
      ),
      system: L(
        'Consulta OR = união das posting lists. Motores de busca ranqueiam o resultado (TF-IDF/BM25) pela quantidade de termos casados.',
        'An OR query = union of posting lists. Search engines rank the result (TF-IDF/BM25) by how many terms matched.',
      ),
    },
  ],
  actions: [
    { id: 'dificil', icon: '🤔', label: L('Cliente com pedido difícil', 'Customer with a tricky order') },
    { id: 'receita', icon: '📖', label: L('Receita nova no cardápio', 'New recipe on the menu') },
  ],
  build(w, mode) {
    const indexMode = mode !== 'folhear-livro';
    const s = shop(w, { doorX: 6.5, sign: L('Hamburgueria Dinamos', 'Dinamos Burgers'), windows: [9.5] });
    s.roomProp.zones = [{ x: 1, y: 1, w: 14, d: 2.4, floor: 'kitchen' }];
    counterRow(w, 2, 3.4, 6, 'x', 'red');
    const reg = w.add<Prop>({ kind: 'register', x: 3, y: 3.4, z: 0.9 });
    w.add({ kind: 'sign', x: 2.8, y: 3.4, z: 1.75, len: 1.4, text: L('Caixa', 'Register') });
    const HOME = P(3.5, 2.95);
    const CARD_SPOT = P(5.5, 2.95);
    const BOOK_SPOT = P(7.0, 2.5);
    const cashier = staff(w, 'cashier', HOME);
    const cards = w.add<Prop>({ kind: 'cards', x: 5, y: 3.4, z: 0.9, n: CARDS.length, hi: [] as number[], colors: CARDS.map((c) => c.color), hidden: !indexMode });
    if (indexMode) w.add({ kind: 'sign', x: 4.9, y: 3.4, z: 1.55, len: 1.2, size: 7, text: L('Fichário', 'Card box') });
    counterRow(w, 6, 1, 2, 'x', 'wood');
    const book = w.add<Prop>({ kind: 'book', x: 6.5, y: 1, z: 0.9, lines: 6, label: L('Receitas', 'Recipes'), color: '#7a3b2e' });
    const slate = w.add<Prop>({ kind: 'chalk', x: 2.2, y: 1, face: 'x', z: 1.0, len: 3.6, h: 1.15, title: L('Pedido do cliente', 'Customer’s order'), lines: [] });

    counterRow(w, 10, 1, 4, 'x');
    w.add({ kind: 'griddle', x: 11, y: 1, patties: [{ c: 0.5 }, { c: 0.8 }, null, { c: 0.3 }] });
    w.add({ kind: 'fryer', x: 12, y: 1, busy: true });
    staff(w, 'cook', P(11.5, 2.45)).pose = 'work';
    const CHEF_HOME = P(13.5, 2.55);
    const chef = staff(w, 'chef', CHEF_HOME);
    chef.pose = 'work';
    w.add({ kind: 'chalk', x: 10.2, y: 1, face: 'x', z: 1.55, len: 3.4, h: 0.65, title: L('Cardápio do dia', 'Today’s menu'), lines: [L('20 receitas da casa', '20 house recipes')] });
    diners(w, s, [P(10, 5.2), P(12.4, 5.3), P(10.9, 7.3)]);
    w.add({ kind: 'table', x: 13.3, y: 7.4 });
    w.add({ kind: 'plant', x: 14.2, y: 4.2 });
    w.add({ kind: 'lamp', x: 11.3, y: 6.2 });
    const line = new Line([P(3.5, 4.85), P(3.5, 6.5), P(5.4, 7.2), P(8, 7.5)], 0.66);

    const recipes: Recipe[] = BOOK.map((tags, i) => ({ n: i + 1, tags, indexed: [...tags] }));
    const newPool = [...NEW_RECIPES];
    const posting = (i: number) => recipes.filter((r) => r.indexed.includes(i)).map((r) => r.n);
    let busy = false;
    let served = 0;
    let gaveUp = 0;
    let pages = 0;
    let pulled = 0;
    let answerTime = 0;
    let answers = 0;
    let chefBusy = false;

    const askOf = (c: Actor) => c.data.ask as { a: number; b: number; or: boolean };
    const phrase = (q: { a: number; b: number; or: boolean }) =>
      q.or
        ? L(`Pode ser ${CARDS[q.a].saypt} ou ${CARDS[q.b].saypt}!`, `Either ${CARDS[q.a].sayen} or ${CARDS[q.b].sayen}!`)
        : L(`Quero um ${CARDS[q.a].saypt} e ${CARDS[q.b].saypt}!`, `Something ${CARDS[q.a].sayen} and ${CARDS[q.b].sayen}!`);
    const title = (q: { a: number; b: number; or: boolean }) =>
      L(`${CARDS[q.a].saypt} ${q.or ? 'OU' : 'E'} ${CARDS[q.b].saypt}`, `${CARDS[q.a].sayen} ${q.or ? 'OR' : 'AND'} ${CARDS[q.b].sayen}`);

    const spawn = (hard = false) => {
      if (line.length >= 9) return;
      const c = s.customer();
      const or = mode === 'fichario-ou' || (mode === 'folhear-livro' && w.chance(0.4));
      const [a, b] = w.pick(hard ? (or ? HARD_OR : HARD_AND) : or ? OR_ASKS : AND_ASKS);
      c.data.ask = { a, b, or };
      c.then(go(s.door, s.inside), run(() => line.join(c)), until(() => !!c.data.done));
    };

    const answer = (c: Actor, result: number[]) => {
      const q = askOf(c);
      answerTime += w.t - (c.data.askedAt as number);
      answers++;
      line.leave(c);
      c.data.done = true;
      reg.busy = false;
      if (result.length) {
        const list = joinList(result.slice(0, 4), 'e');
        const listEn = joinList(result.slice(0, 4), 'and');
        cashier.say(
          result.length === 1 ? L(`Temos a receita nº ${list}!`, `We have recipe nº ${listEn}!`) : L(`Temos as receitas nº ${list}!`, `We have recipes nº ${listEn}!`),
          2,
        );
        c.mood = 'happy';
      } else {
        cashier.say(L('Nenhuma receita tem os dois…', 'No recipe has both…'), 2);
        c.say(L('Então um clássico!', 'A classic, then!'), 1.6);
      }
      if (!q.or && !result.length) {
        w.narrate(
          'empty-and',
          L(`${CARDS[q.a].pt} e ${CARDS[q.b].pt}: nenhum número aparece nas duas fichas, então a resposta é “não temos”.`, `${CARDS[q.a].en} and ${CARDS[q.b].en}: no number appears on both cards, so the answer is “we don’t have it”.`),
          L('Interseção vazia: o índice prova a ausência sem abrir um único documento.', 'Empty intersection: the index proves absence without opening a single document.'),
          'info',
          14,
        );
      }
      c.hold('bag');
      served++;
      s.out(c, [P(4.8, 5.5)]);
      busy = false;
    };

    const flipBook = (c: Actor) => {
      const q = askOf(c);
      let p = 0;
      let acc = 0;
      const hits: number[] = [];
      const total = recipes.length;
      cashier.then(
        go(BOOK_SPOT),
        until((dt) => {
          acc += dt;
          if (acc < 0.4) return false;
          acc = 0;
          const r = recipes[p];
          p++;
          pages++;
          book.label = `p. ${p}`;
          book.lines = 3 + ((p * 5) % 8);
          if (r) {
            const hasA = r.tags.includes(q.a);
            const hasB = r.tags.includes(q.b);
            if (q.or ? hasA || hasB : hasA && hasB) hits.push(r.n);
          }
          slate.title = title(q);
          slate.lines = [L(`folheando: página ${p} de ${total}`, `flipping: page ${p} of ${total}`), { t: L(`achadas: ${hits.join(' ') || '—'}`, `found: ${hits.join(' ') || '—'}`), c: '#f6e7a8' }];
          return p >= total;
        }, 'work'),
        run(() => {
          book.label = L('Receitas', 'Recipes');
          w.narrate(
            'flip',
            L(
              `O caixa folheou as ${total} páginas do livro para um único pedido (${CARDS[q.a].saypt} ${q.or ? 'ou' : 'e'} ${CARDS[q.b].saypt}) e ${hits.length ? `achou a${hits.length > 1 ? 's' : ''} nº ${joinList(hits, 'e')}` : 'não achou nenhuma'}.`,
              `The cashier flipped all ${total} pages for a single order (${CARDS[q.a].sayen} ${q.or ? 'or' : 'and'} ${CARDS[q.b].sayen}) and found ${hits.length ? `nº ${joinList(hits, 'and')}` : 'nothing'}.`,
            ),
            L(`Full scan: ${total} documentos lidos para responder uma consulta. Cada receita nova deixa todas as buscas mais lentas.`, `Full scan: ${total} documents read to answer one query. Every new recipe makes every search slower.`),
            'warn',
            12,
          );
        }),
        go(HOME),
        run(() => answer(c, hits)),
      );
    };

    const pullCards = (c: Actor) => {
      const q = askOf(c);
      cashier.then(
        go(CARD_SPOT),
        run(() => {
          cards.hi = [q.a, q.b];
          pulled += 2;
        }),
        wait(0.8, 'work'),
        run(() => {
          const la = posting(q.a);
          const lb = posting(q.b);
          const res = q.or ? [...new Set([...la, ...lb])].sort((x, y) => x - y) : la.filter((n) => lb.includes(n));
          slate.title = title(q);
          slate.lines = [
            L(`${CARDS[q.a].pt}: ${la.join(' ')}`, `${CARDS[q.a].en}: ${la.join(' ')}`),
            L(`${CARDS[q.b].pt}: ${lb.join(' ')}`, `${CARDS[q.b].en}: ${lb.join(' ')}`),
            { t: q.or ? L(`em qualquer uma: ${res.join(' ') || '—'}`, `on either: ${res.join(' ') || '—'}`) : L(`nas duas: ${res.join(' ') || '—'}`, `on both: ${res.join(' ') || '—'}`), c: '#9fe39a' },
          ];
          cashier.pose = 'point';
          c.data.res = res;
          if (q.or) {
            w.narrate(
              'or',
              L(
                `${CARDS[q.a].pt} (${la.join(' ')}) ou ${CARDS[q.b].pt} (${lb.join(' ')}): o caixa junta os números das duas fichas, sem repetir: ${res.length} receitas.`,
                `${CARDS[q.a].en} (${la.join(' ')}) or ${CARDS[q.b].en} (${lb.join(' ')}): the cashier merges both cards’ numbers, without repeats: ${res.length} recipes.`,
              ),
              L('OR = união das posting lists ordenadas (merge linear). Resultados que casam mais termos sobem no ranking.', 'OR = union of sorted posting lists (linear merge). Results matching more terms rank higher.'),
              'good',
              14,
            );
          } else if (res.length) {
            w.narrate(
              'and',
              L(
                `${CARDS[q.a].pt} (${la.join(' ')}) e ${CARDS[q.b].pt} (${lb.join(' ')}): ${res.length === 1 ? `o único número nas duas fichas é o ${res[0]}` : `os números que aparecem nas duas fichas são ${joinList(res, 'e')}`}. Duas fichas, nenhuma página folheada.`,
                `${CARDS[q.a].en} (${la.join(' ')}) and ${CARDS[q.b].en} (${lb.join(' ')}): ${res.length === 1 ? `the only number on both cards is ${res[0]}` : `the numbers on both cards are ${joinList(res, 'and')}`}. Two cards, no pages flipped.`,
              ),
              L('AND = interseção das posting lists: custo proporcional ao tamanho das listas, não ao número total de documentos.', 'AND = intersection of posting lists: cost proportional to list sizes, not to the total number of documents.'),
              'good',
              14,
            );
          }
        }),
        wait(1.0, 'point'),
        run(() => {
          cashier.pose = undefined;
          cards.hi = [];
        }),
        go(HOME),
        run(() => answer(c, c.data.res as number[])),
      );
    };

    const serve = (c: Actor) => {
      busy = true;
      reg.busy = true;
      c.data.serving = true;
      c.data.askedAt = w.t;
      c.say(phrase(askOf(c)), 2.2);
      slate.title = title(askOf(c));
      slate.lines = [];
      cashier.now(wait(0.8, 'talk'), run(() => (indexMode ? pullCards(c) : flipBook(c))));
    };

    w.narrate(
      'intro',
      indexMode
        ? L('No balcão, um fichário de madeira: uma ficha por ingrediente, cada uma com os números das receitas que levam aquele ingrediente.', 'On the counter, a wooden card box: one card per ingredient, each with the numbers of the recipes that use it.')
        : L('O livro de receitas fica na bancada atrás do caixa: 20 páginas, uma receita por página, sem nenhum índice.', 'The recipe book sits on the bench behind the register: 20 pages, one recipe per page, no index at all.'),
      indexMode
        ? L('Índice invertido: para cada termo, a lista ordenada de documentos que o contêm (posting list).', 'Inverted index: for each term, the sorted list of documents containing it (posting list).')
        : L('Sem índice: a única forma de responder é varrer todos os documentos (full scan).', 'No index: the only way to answer is to scan every document (full scan).'),
    );

    return {
      act(id) {
        if (id === 'dificil') {
          spawn(true);
          w.narrate(
            'hard',
            L('Entrou um cliente com um pedido difícil, que poucas receitas (ou nenhuma) atendem.', 'A customer walked in with a tricky order that few recipes (or none) can satisfy.'),
            indexMode
              ? L('Consulta seletiva: o índice responde lendo só duas posting lists curtas.', 'Selective query: the index answers by reading just two short posting lists.')
              : L('Consulta seletiva ou não, o full scan lê todos os documentos do mesmo jeito.', 'Selective or not, the full scan reads every document all the same.'),
            'info',
            3,
          );
        }
        if (id === 'receita') {
          if (chefBusy) return;
          const tags = newPool.shift() ?? [w.pick([0, 1, 2, 5]), w.pick([3, 6, 8]), w.pick([4, 7, 9])];
          const r: Recipe = { n: recipes.length + 1, tags, indexed: [] };
          chefBusy = true;
          chef.pose = undefined;
          chef.hold('book');
          const names = tags.map((t) => CARDS[t].pt).join(', ');
          const namesEn = tags.map((t) => CARDS[t].en).join(', ');
          const steps: Step[] = [
            go(P(13.5, 2.75), P(7.6, 2.6)),
            wait(1.1, 'work'),
            run(() => {
              recipes.push(r);
              if (!indexMode) r.indexed = [...tags];
              book.lines = 12;
              w.puff('note', P(7, 1.5), 1.2, 2);
            }),
          ];
          if (indexMode) {
            steps.push(go(P(7.6, 2.75), P(5.0, 2.75)));
            for (const t of tags) {
              steps.push(
                run(() => (cards.hi = [t])),
                wait(0.8, 'work'),
                run(() => {
                  r.indexed.push(t);
                  pulled++;
                  chef.say(L(`Nº ${r.n} na ficha ${CARDS[t].pt}`, `Nº ${r.n} on the ${CARDS[t].en} card`), 0.9);
                }),
              );
            }
            steps.push(run(() => (cards.hi = [])));
          }
          steps.push(
            run(() => {
              w.narrate(
                'recipe',
                indexMode
                  ? L(
                      `Receita nº ${r.n} entrou no cardápio (${names}): o chef escreveu a página no livro e depois anotou o ${r.n} em ${tags.length} fichas.`,
                      `Recipe nº ${r.n} joined the menu (${namesEn}): the chef wrote its page in the book and then added ${r.n} to ${tags.length} cards.`,
                    )
                  : L(`Receita nº ${r.n} entrou no cardápio (${names}): o chef só acrescentou uma página no fim do livro.`, `Recipe nº ${r.n} joined the menu (${namesEn}): the chef just added a page at the end of the book.`),
                indexMode
                  ? L('Atualizar o índice invertido custa uma escrita por termo (várias posting lists). Escrita mais cara, leitura muito mais barata; até terminar, a receita não aparece nas buscas.', 'Updating an inverted index costs one write per term (several posting lists). Pricier writes, far cheaper reads; until it’s done, the recipe doesn’t show up in searches.')
                  : L('Sem índice a escrita é um append barato, mas toda leitura futura paga uma página a mais no full scan.', 'Without an index a write is a cheap append, but every future read pays one more page in the full scan.'),
                'info',
                2,
              );
            }),
            go(P(7.6, 2.75), CHEF_HOME),
            run(() => {
              chef.drop();
              chef.pose = 'work';
              chefBusy = false;
            }),
          );
          chef.then(...steps);
        }
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 0.9); n > 0; n--) spawn();
        if (!busy) {
          const c = line.frontReady();
          if (c) serve(c);
        }
        for (const c of [...line.members]) {
          if (c.data.serving) continue;
          if (patience(w, c, 22, dt) && c.data.waited > 34) {
            line.leave(c);
            c.data.done = true;
            gaveUp++;
            s.out(c);
            w.narrate(
              'gave-up',
              L('Um cliente desistiu de esperar na fila do caixa.', 'A customer gave up waiting in the register line.'),
              L('Consultas lentas na frente da fila seguram todas as outras (head-of-line blocking).', 'Slow queries at the head of the line hold up all the others (head-of-line blocking).'),
              'bad',
              12,
            );
          }
        }
        if (!indexMode && line.length >= 5) {
          w.narrate(
            'line',
            L(`${line.length} clientes esperando enquanto o caixa folheia o livro inteiro para cada pedido.`, `${line.length} customers waiting while the cashier flips through the whole book for every order.`),
            L('Full scan por consulta: a vazão cai à medida que o acervo cresce.', 'One full scan per query: throughput drops as the collection grows.'),
            'warn',
            16,
          );
        }
        w.stat('served', L('Clientes atendidos', 'Customers served'), served, 'good');
        w.stat('avg', L('Tempo por pergunta (s)', 'Time per question (s)'), answers ? Math.round((answerTime / answers) * 10) / 10 : '—', answers && answerTime / answers > 6 ? 'warn' : 'good');
        if (indexMode) w.stat('pulled', L('Fichas consultadas', 'Cards consulted'), pulled);
        else w.stat('pages', L('Páginas folheadas', 'Pages flipped'), pages, 'warn');
        w.stat('recipes', L('Receitas no livro', 'Recipes in the book'), recipes.length);
        w.stat('line', L('Fila no caixa', 'Line at the register'), line.length, line.length >= 5 ? 'warn' : undefined);
        if (gaveUp) w.stat('gave', L('Desistiram', 'Gave up'), gaveUp, 'bad');
      },
    };
  },
};

// ------------------------------------------------------------------ storage engines (B-tree vs LSM)
interface Slip {
  name: string;
  v: number;
}
interface Bundle {
  map: Map<string, number>;
  color: string;
  merged: boolean;
  merging: boolean;
  hi: boolean;
}

const NAMES = ['Ana', 'Bruno', 'Carla', 'Davi', 'Elisa', 'Fábio', 'Gabi', 'Hugo', 'Iara', 'João', 'Lia', 'Marcos', 'Nina', 'Otávio', 'Paula', 'Rafa', 'Sara', 'Téo', 'Vera', 'Zeca'];
const BUNDLE_COLORS = ['#e8b931', '#e8833a', '#5fae57', '#3f7cc4', '#8e5cc4', '#2fa59a'];
const initial = (n: string) => n.normalize('NFD')[0].toUpperCase();
const cmp = (a: string, b: string) => a.localeCompare(b, 'pt');

export const livroOuEspeto: ScenarioDef = {
  id: 'livro-ou-espeto',
  group: 'estoque',
  icon: '📒',
  title: L('Livro em ordem ou espeto de comandas', 'Sorted ledger or order spike'),
  simulators: ['storage-engine'],
  concepts: ['B-Tree', 'Page split', 'LSM-Tree', 'Memtable', 'SSTable', 'Compaction', 'Write amplification', 'Read amplification'],
  size: { w: 16, h: 11 },
  modes: [
    {
      id: 'livro-ordenado',
      label: L('Livro em ordem', 'Sorted ledger'),
      kitchen: L(
        'O anotador mantém um livro de pedidos em ordem alfabética. Cada comanda nova é encaixada na página certa: ele acha a página, reescreve-a com o nome no meio e, se a página lotou, copia metade para uma página nova. Anotar é lento; consultar é rápido.',
        'The clerk keeps an order ledger in alphabetical order. Each new slip is squeezed into the right page: he finds the page, rewrites it with the name in the middle and, if the page is full, copies half onto a new page. Writing is slow; looking up is fast.',
      ),
      system: L(
        'B-Tree: páginas ordenadas no disco, atualização in-place. Cada escrita localiza a folha e reescreve a página (I/O aleatório, write amplification); páginas cheias sofrem split. Leitura O(log n).',
        'B-Tree: sorted on-disk pages, updated in place. Each write locates the leaf and rewrites the page (random I/O, write amplification); full pages split. Reads are O(log n).',
      ),
    },
    {
      id: 'espeto-e-macos',
      label: L('Espeto e maços', 'Spike and bundles'),
      kitchen: L(
        'O anotador só espeta cada comanda no espeto do balcão, num instante. Com o espeto cheio, o ajudante ordena as comandas por nome e prende num maço com elástico na prateleira; de tempos em tempos junta maços velhos e joga fora as comandas substituídas. Para achar um pedido antigo, olha o espeto e depois os maços, do mais novo ao mais velho.',
        'The clerk just spikes each slip on the counter spike, in an instant. When the spike is full, the helper sorts the slips by name and rubber-bands them into a bundle on the shelf; now and then he merges old bundles and throws away superseded slips. To find an old order, look at the spike, then the bundles from newest to oldest.',
      ),
      system: L(
        'LSM-Tree: escritas vão para a memtable em memória (sequenciais, baratas). Cheia, vira um SSTable imutável e ordenado (flush). Compaction junta SSTables e descarta versões velhas. Leituras consultam memtable + vários SSTables (read amplification).',
        'LSM-Tree: writes go to the in-memory memtable (sequential, cheap). When full it becomes an immutable sorted SSTable (flush). Compaction merges SSTables and drops old versions. Reads check the memtable + several SSTables (read amplification).',
      ),
    },
  ],
  actions: [
    { id: 'correria', icon: '🏃', label: L('Correria de pedidos', 'Order rush') },
    { id: 'antigo', icon: '🔎', label: L('Cliente pergunta por um pedido antigo', 'Customer asks about an old order') },
  ],
  build(w, mode) {
    const lsm = mode === 'espeto-e-macos';
    const s = shop(w, { doorX: 5.5, sign: L('Hamburgueria Dinamos', 'Dinamos Burgers'), windows: [13] });
    s.roomProp.zones = [{ x: 1, y: 1, w: 14, d: 2.2, floor: 'kitchen' }];
    // kitchen at the back left
    counterRow(w, 1.2, 1, 3, 'x');
    w.add({ kind: 'griddle', x: 1.2, y: 1, patties: [{ c: 0.4 }, { c: 0.9 }, { c: 0.2 }, null] });
    w.add({ kind: 'fryer', x: 3.2, y: 1, busy: true });
    staff(w, 'cook', P(2.2, 2.45)).pose = 'work';
    // register
    counterRow(w, 2, 4.2, 3, 'x', 'red');
    const reg = w.add<Prop>({ kind: 'register', x: 3, y: 4.2, z: 0.9 });
    w.add({ kind: 'sign', x: 2.8, y: 4.2, z: 1.75, len: 1.4, text: L('Caixa', 'Register') });
    const CASH = P(3.5, 3.75);
    const DROP = P(5.55, 3.0);
    const cashier = staff(w, 'cashier', CASH);
    // clerk desk
    counterRow(w, 6, 3.2, 3, 'x', 'wood');
    const inboxProp = w.add<Prop>({ kind: 'basket', x: 6, y: 3.2, z: 0.9, items: 0, item: 'ticket', itemColor: '#f6e7a8' });
    const CLERK = P(7.5, 2.75);
    const clerk = staff(w, 'manager', CLERK);
    clerk.data.name = L('Anotador', 'Clerk');
    const book = lsm ? null : w.add<Prop>({ kind: 'book', x: 7.2, y: 3.2, z: 0.9, lines: 6, label: 'A', color: '#2a3f66' });
    const spikeProp = lsm ? w.add<Prop>({ kind: 'spike', x: 8, y: 3.2, z: 0.9, n: 0, colors: [] as string[] }) : null;
    w.add({ kind: 'sign', x: 6.4, y: 3.2, z: 1.75, len: 2.2, text: L('Anotação de pedidos', 'Order records') });
    const wall = w.add<Prop>({ kind: 'chalk', x: 6, y: 1, face: 'x', z: 0.85, len: 3.8, h: 1.45, title: lsm ? L('Espeto e maços', 'Spike and bundles') : L('Livro de pedidos', 'Order ledger'), lines: [] });
    // back right: helper area (spike mode) or old ledgers
    const shelf = w.add<Prop>({ kind: 'shelf', x: 10.6, y: 1.05, w: 3.4, d: 0.9, levels: 2, items: [] });
    const SHELF_HELPER = P(12.8, 2.35);
    const SHELF_CLERK = P(11.3, 2.35);
    const TABLE = P(12, 3.15);
    const GRAB = P(8.6, 2.6);
    const HELPER_HOME = P(12.4, 2.9);
    const helper = lsm ? staff(w, 'runner', HELPER_HOME) : null;
    if (helper) helper.data.name = L('Ajudante', 'Helper');
    if (lsm) {
      counterRow(w, 11, 3.6, 2, 'x', 'wood');
      w.add({ kind: 'sign', x: 11.1, y: 3.6, z: 1.6, len: 1.8, size: 7, text: L('Mesa de ordenar', 'Sorting table') });
    } else {
      shelf.items = [{ color: '#2a3f66', covered: false }, { color: '#2a3f66' }, { color: '#4a3f66' }, { color: '#2a3f66' }];
      w.add({ kind: 'sign', x: 10.8, y: 1.05, z: 1.75, len: 3, hang: false, text: L('Livros antigos', 'Old ledgers') });
      w.add({ kind: 'plant', x: 12, y: 3.8 });
    }
    // salon
    diners(w, s, [P(11, 6.1), P(13.2, 6.3)]);
    w.add({ kind: 'table', x: 12, y: 8 });
    w.add({ kind: 'lamp', x: 12, y: 5.4 });
    const line = new Line([P(3.5, 5.65), P(3.5, 7.2), P(5.3, 7.8), P(7.6, 8.1)], 0.66);
    const readers = new Line([P(7.5, 4.65), P(8.7, 5.3), P(9.7, 5.9)], 0.7);

    // ----- shared record state
    const versions = new Map<string, number>();
    const lastWrite = new Map<string, number>();
    const inbox: Slip[] = [];
    let written = 0;
    let writeTime = 0;
    let lastChecks = 0;
    let served = 0;
    let gaveUp = 0;
    let splits = 0;
    let discarded = 0;
    let flushes = 0;
    let stalled = false;

    const slipFor = (name: string): Slip => {
      const v = (versions.get(name) ?? 0) + 1;
      versions.set(name, v);
      return { name, v };
    };

    // B-tree pages
    const CAP = 5;
    const pages: { keys: string[] }[] = [];
    // LSM structures
    const spike: Slip[] = [];
    let inHands: Slip[] = [];
    const bundles: Bundle[] = [];
    let bundleNo = 0;
    const SPIKE_FULL = 8;
    const SPIKE_MAX = 10;

    // history: the first 12 names were written before opening
    const seeded = NAMES.slice(0, 12);
    if (!lsm) {
      for (let p = 0; p < 3; p++) pages.push({ keys: seeded.slice(p * 4, p * 4 + 4).sort(cmp) });
      seeded.forEach((n, i) => {
        versions.set(n, 1);
        lastWrite.set(n, -40 + i);
      });
    } else {
      const older = new Map<string, number>();
      const newer = new Map<string, number>();
      seeded.forEach((n, i) => {
        versions.set(n, 1);
        lastWrite.set(n, -40 + i);
        (i < 8 ? older : newer).set(n, 1);
      });
      bundles.push({ map: older, color: BUNDLE_COLORS[bundleNo++ % BUNDLE_COLORS.length], merged: false, merging: false, hi: false });
      bundles.push({ map: newer, color: BUNDLE_COLORS[bundleNo++ % BUNDLE_COLORS.length], merged: false, merging: false, hi: false });
    }

    const pageIndex = (name: string) => {
      let idx = 0;
      for (let i = 1; i < pages.length; i++) if (cmp(name, pages[i].keys[0]) >= 0) idx = i;
      return idx;
    };
    const pageRange = (i: number) => {
      const lo = i === 0 ? 'A' : initial(pages[i].keys[0]);
      const hi = i === pages.length - 1 ? 'Z' : String.fromCharCode(Math.max(initial(pages[i + 1].keys[0]).charCodeAt(0) - 1, lo.charCodeAt(0)));
      return lo === hi ? lo : `${lo}–${hi}`;
    };

    const refreshWall = () => {
      if (!lsm) {
        const rows: { t: string; c?: string }[] = [];
        for (let i = 0; i < pages.length; i += 2) {
          const cell = (k: number) => `${pageRange(k)} ${'●'.repeat(pages[k].keys.length)}${'○'.repeat(Math.max(0, CAP - pages[k].keys.length))}`;
          const full = pages[i].keys.length >= CAP || (pages[i + 1] && pages[i + 1].keys.length >= CAP);
          rows.push({ t: pages[i + 1] ? `${cell(i)} · ${cell(i + 1)}` : cell(i), c: full ? '#ffb38a' : undefined });
        }
        wall.lines = rows;
      } else {
        wall.lines = [
          L(`no espeto: ${spike.length}/${SPIKE_FULL}`, `on the spike: ${spike.length}/${SPIKE_FULL}`),
          L(`maços na prateleira: ${bundles.length}`, `bundles on the shelf: ${bundles.length}`),
          L(`comandas nos maços: ${bundles.reduce((sum, b) => sum + b.map.size, 0)}`, `slips in bundles: ${bundles.reduce((sum, b) => sum + b.map.size, 0)}`),
          { t: L(`última busca: ${lastChecks} lugar${lastChecks === 1 ? '' : 'es'}`, `last search: ${lastChecks} place${lastChecks === 1 ? '' : 's'}`), c: lastChecks > 3 ? '#ffb38a' : '#f6e7a8' },
        ];
      }
    };

    // ----- clerk: reads first, then writes
    const clerkLoop = () => {
      clerk.then(
        until(() => !!readers.frontReady() || inbox.length > 0),
        run(() => {
          const r = readers.frontReady();
          if (r) doRead(r);
          else doWrite(inbox.shift()!);
        }),
      );
    };

    const doneWrite = (slip: Slip, started: number) => {
      written++;
      writeTime += w.t - started;
      lastWrite.set(slip.name, w.t);
      clerkLoop();
    };

    const doWrite = (slip: Slip) => {
      const started = w.t;
      if (!lsm) {
        clerk.then(
          wait(0.6, 'count'),
          run(() => {
            const i = pageIndex(slip.name);
            const page = pages[i];
            book!.label = pageRange(i);
            const exists = page.keys.includes(slip.name);
            const split = !exists && page.keys.length >= CAP;
            const cost = (exists ? 0.9 : 1.5) + (split ? 2.2 : 0);
            clerk.then(
              wait(cost, 'work'),
              run(() => {
                if (!exists) {
                  page.keys.push(slip.name);
                  page.keys.sort(cmp);
                }
                book!.lines = page.keys.length * 2;
                if (split) {
                  const before = pageRange(i);
                  const half = Math.ceil(page.keys.length / 2);
                  const right = page.keys.splice(half);
                  pages.splice(i + 1, 0, { keys: right });
                  splits++;
                  w.puff('note', P(7.7, 3.6), 1.2, 3);
                  w.narrate(
                    'split',
                    L(
                      `A página ${before} lotou com o pedido de ${slip.name}: o anotador copiou metade dos nomes para uma página nova (${pageRange(i)} e ${pageRange(i + 1)}).`,
                      `Page ${before} filled up with ${slip.name}’s order: the clerk copied half of the names onto a new page (${pageRange(i)} and ${pageRange(i + 1)}).`,
                    ),
                    L('Page split: a folha cheia divide-se em duas e o nó pai ganha uma chave nova. Escrita extra, mas a árvore continua balanceada.', 'Page split: the full leaf divides in two and the parent gains a new key. Extra writes, but the tree stays balanced.'),
                    'warn',
                    6,
                  );
                } else {
                  w.narrate(
                    'squeeze',
                    exists
                      ? L(`Pedido de ${slip.name} mudou: o anotador achou a página ${pageRange(i)} e reescreveu a linha no lugar.`, `${slip.name}’s order changed: the clerk found page ${pageRange(i)} and rewrote the line in place.`)
                      : L(`Pedido de ${slip.name}: o anotador abriu na página ${pageRange(i)} e reescreveu a página inteira para encaixar o nome no meio.`, `${slip.name}’s order: the clerk opened page ${pageRange(i)} and rewrote the whole page to squeeze the name in.`),
                    L('Atualização in-place: cada escrita reescreve uma página inteira em posição aleatória do disco (write amplification + I/O aleatório).', 'In-place update: every write rewrites a whole page at a random disk position (write amplification + random I/O).'),
                    'info',
                    16,
                  );
                }
                refreshWall();
                doneWrite(slip, started);
              }),
            );
          }),
        );
        return;
      }
      if (spike.length >= SPIKE_MAX) {
        stalled = true;
        clerk.think('⏳', 2);
        w.narrate(
          'stall',
          L('O espeto está lotado e o ajudante ainda não voltou para esvaziá-lo: o anotador fica parado esperando.', 'The spike is packed and the helper hasn’t come back to empty it: the clerk stands waiting.'),
          L('Write stall: flush/compaction não acompanham a taxa de escrita, e o motor passa a frear as escritas.', 'Write stall: flush/compaction can’t keep up with the write rate, so the engine throttles writes.'),
          'bad',
          10,
        );
        clerk.then(
          until(() => spike.length < SPIKE_MAX),
          run(() => {
            stalled = false;
            inbox.unshift(slip);
            clerkLoop();
          }),
        );
        return;
      }
      clerk.then(
        wait(0.35, 'work'),
        run(() => {
          spike.push(slip);
          w.narrate(
            'spiked',
            L(`Comanda de ${slip.name} espetada em menos de um segundo. Ninguém procura página nenhuma.`, `${slip.name}’s slip spiked in under a second. Nobody looks for any page.`),
            L('Escrita na memtable (e append no WAL): sequencial e barata, independe do volume já gravado.', 'Write to the memtable (plus a WAL append): sequential and cheap, regardless of how much is stored.'),
            'good',
            30,
          );
          refreshWall();
          doneWrite(slip, started);
        }),
      );
    };

    const answer = (r: Actor, name: string, where: L) => {
      readers.leave(r);
      r.data.done = true;
      served++;
      const v = versions.get(name) ?? 1;
      clerk.say(L(`Pedido de ${name}: ${v}ª versão, ${where.pt}!`, `Order for ${name}: version ${v}, ${where.en}!`), 2.2);
      r.mood = 'happy';
      r.leave(P(r.x + 1, 5.6), s.inside, s.door, r.x < 8 ? s.left : s.right);
      refreshWall();
      clerkLoop();
    };

    const doRead = (r: Actor) => {
      const name = r.data.ask as string;
      r.say(L(`E o pedido de ${name}?`, `What about ${name}’s order?`), 1.8);
      if (!lsm) {
        clerk.then(
          wait(0.6, 'count'),
          run(() => {
            const i = pageIndex(name);
            book!.label = pageRange(i);
            book!.lines = pages[i].keys.length * 2;
          }),
          wait(0.5, 'work'),
          run(() => {
            lastChecks = 1;
            const i = pageIndex(name);
            w.narrate(
              'read',
              L(`Pergunta sobre o pedido de ${name}: o anotador abriu direto na página ${pageRange(i)} e respondeu.`, `Question about ${name}’s order: the clerk opened straight to page ${pageRange(i)} and answered.`),
              L('Leitura na B-Tree: desce da raiz até uma única folha, O(log n) páginas, sem procurar em vários lugares.', 'B-Tree read: walk from the root down to one leaf, O(log n) pages, never searching several places.'),
              'good',
              10,
            );
            answer(r, name, L('está na página', 'on the page'));
          }),
        );
        return;
      }
      clerk.then(
        wait(0.5, 'count'),
        run(() => {
          lastChecks = 1;
          if (spike.some((x) => x.name === name) || inHands.some((x) => x.name === name)) {
            answer(r, name, L('está no espeto', 'on the spike'));
            return;
          }
          const check = (i: number) => {
            const b = bundles[bundles.length - 1 - i];
            if (!b) {
              clerk.then(go(P(10.2, 2.6), CLERK), run(() => answer(r, name, L('não achei nos maços', 'not in the bundles'))));
              return;
            }
            b.hi = true;
            clerk.then(
              wait(0.6, 'work'),
              run(() => {
                b.hi = false;
                lastChecks++;
                if (b.map.has(name)) {
                  const n = lastChecks - 1;
                  w.narrate(
                    'read',
                    L(
                      `Pedido de ${name}: o anotador olhou o espeto e depois ${n} maço${n > 1 ? 's' : ''}, do mais novo ao mais velho, até achar.`,
                      `${name}’s order: the clerk checked the spike and then ${n} bundle${n > 1 ? 's' : ''}, newest to oldest, until he found it.`,
                    ),
                    L(
                      `Read amplification: uma leitura consultou memtable + ${n} SSTable${n > 1 ? 's' : ''}. Bloom filters por SSTable e compaction reduzem esse custo.`,
                      `Read amplification: one read touched the memtable + ${n} SSTable${n > 1 ? 's' : ''}. Per-SSTable Bloom filters and compaction cut this cost.`,
                    ),
                    n >= 3 ? 'warn' : 'info',
                    8,
                  );
                  clerk.then(go(P(10.2, 2.6), CLERK), run(() => answer(r, name, L('estava num maço', 'it was in a bundle'))));
                } else check(i + 1);
              }),
            );
          };
          clerk.then(go(P(10.2, 2.6), SHELF_CLERK), run(() => check(0)));
        }),
      );
    };
    clerkLoop();

    // ----- helper: flush and compaction (spike mode)
    let helperBusy = false;
    const flush = () => {
      if (!helper) return;
      helperBusy = true;
      helper.now(
        go(P(10.2, 2.7), GRAB),
        run(() => {
          inHands = spike.splice(0);
          helper.hold('ticket', '#f6e7a8');
          w.narrate(
            'flush',
            L(
              `Espeto cheio: o ajudante tirou as ${inHands.length} comandas, vai ordená-las por nome e prender num maço com elástico.`,
              `Spike full: the helper took off all ${inHands.length} slips, to sort them by name and rubber-band them into a bundle.`,
            ),
            L('Flush: a memtable cheia é congelada e gravada como um SSTable imutável e ordenado; uma memtable nova já recebe escritas.', 'Flush: the full memtable is frozen and written out as an immutable sorted SSTable; a fresh memtable already takes writes.'),
            'info',
            10,
          );
        }),
        go(P(10.2, 2.7), TABLE),
        wait(2.0, 'work'),
        go(SHELF_HELPER),
        run(() => {
          const map = new Map<string, number>();
          for (const x of inHands) map.set(x.name, Math.max(map.get(x.name) ?? 0, x.v));
          bundles.push({ map, color: BUNDLE_COLORS[bundleNo++ % BUNDLE_COLORS.length], merged: false, merging: false, hi: false });
          inHands = [];
          helper.drop();
          flushes++;
          refreshWall();
        }),
        go(HELPER_HOME),
        run(() => (helperBusy = false)),
      );
    };
    const compact = () => {
      if (!helper) return;
      helperBusy = true;
      const k = Math.min(3, bundles.length - 1);
      const old = bundles.slice(0, k);
      old.forEach((b) => (b.merging = true));
      helper.now(
        go(SHELF_HELPER),
        wait(2.8, 'work'),
        run(() => {
          const map = new Map<string, number>();
          let total = 0;
          for (const b of old) {
            total += b.map.size;
            for (const [n, v] of b.map) map.set(n, Math.max(map.get(n) ?? 0, v));
          }
          const dropped = total - map.size;
          discarded += dropped;
          bundles.splice(0, k, { map, color: '#8a5a33', merged: true, merging: false, hi: false });
          w.puff('chalk', P(12.3, 1.5), 1.2, 4);
          w.narrate(
            'compact',
            L(
              `O ajudante juntou os ${k} maços mais velhos num só e jogou fora ${dropped} comanda${dropped === 1 ? '' : 's'} antiga${dropped === 1 ? '' : 's'}, já substituída${dropped === 1 ? '' : 's'} por versões mais novas.`,
              `The helper merged the ${k} oldest bundles into one and threw away ${dropped} old slip${dropped === 1 ? '' : 's'}, already replaced by newer versions.`,
            ),
            L('Compaction: merge-sort de SSTables, mantendo só a versão mais recente de cada chave. Menos arquivos para ler, ao custo de I/O em segundo plano.', 'Compaction: merge-sort of SSTables keeping only the newest version per key. Fewer files to read, at the cost of background I/O.'),
            'good',
            6,
          );
          refreshWall();
        }),
        go(HELPER_HOME),
        run(() => (helperBusy = false)),
      );
    };

    // ----- customers and couriers
    let cashC: Actor | null = null;
    let cashBusy = false;
    const spawnCustomer = () => {
      if (line.length >= 9) return;
      const c = s.customer();
      const name = w.pick(NAMES);
      c.data.name = L(name, name);
      c.data.slipName = name;
      c.then(go(s.door, s.inside), run(() => line.join(c)), until(() => !!c.data.done));
    };
    const spawnReader = (old: boolean, courier: boolean) => {
      if (readers.length >= 4) return;
      const known = [...versions.keys()];
      const name = old ? known.reduce((x, y) => ((lastWrite.get(y) ?? 0) < (lastWrite.get(x) ?? 0) ? y : x)) : w.pick(known);
      const r = courier ? staff(w, 'moto', P(s.right.x, s.walk), 2.4) : s.customer();
      r.data.ask = name;
      r.then(go(s.door, s.inside), run(() => readers.join(r)), until(() => !!r.data.done));
    };

    refreshWall();
    w.narrate(
      'intro',
      lsm
        ? L('No balcão do anotador há um espeto de comandas; no fundo, a mesa do ajudante e a prateleira com os maços presos por elástico.', 'The clerk’s counter has an order spike; at the back, the helper’s table and the shelf with rubber-banded bundles.')
        : L('O anotador guarda todos os pedidos num livro em ordem alfabética, e a lousa mostra as páginas e quanto cada uma ainda comporta.', 'The clerk keeps every order in an alphabetical ledger, and the chalkboard shows the pages and how full each one is.'),
      lsm
        ? L('LSM-Tree: memtable (espeto) + SSTables imutáveis (maços) + compaction em segundo plano.', 'LSM-Tree: memtable (spike) + immutable SSTables (bundles) + background compaction.')
        : L('B-Tree: páginas de tamanho fixo, ordenadas por chave, atualizadas no lugar.', 'B-Tree: fixed-size pages, sorted by key, updated in place.'),
    );

    return {
      act(id) {
        if (id === 'correria') {
          const runner = staff(w, 'runner', P(s.door.x, s.door.y), 3);
          runner.hold('clipboard');
          runner.then(
            go(s.inside, P(6.5, 4.75)),
            run(() => {
              for (let k = 0; k < 10; k++) inbox.push(slipFor(w.pick(NAMES)));
              runner.drop();
              w.narrate(
                'rush',
                L('Chegou uma leva de 10 pedidos por telefone de uma vez: a cesta do anotador transbordou.', 'A batch of 10 phone orders arrived at once: the clerk’s basket overflowed.'),
                lsm
                  ? L('Rajada de escritas: a LSM absorve com appends sequenciais na memtable; o custo fica para flush e compaction depois.', 'Write burst: the LSM absorbs it with sequential memtable appends; the cost is paid later by flush and compaction.')
                  : L('Rajada de escritas: cada insert na B-Tree é uma leitura + reescrita de página aleatória; a fila de escrita cresce.', 'Write burst: each B-Tree insert is a random page read + rewrite; the write queue grows.'),
                'warn',
                2,
              );
            }),
            run(() => runner.leave(s.inside, s.door, s.right)),
          );
        }
        if (id === 'antigo') {
          spawnReader(true, false);
          w.narrate(
            'old',
            L('Um cliente entrou perguntando por um pedido feito há bastante tempo.', 'A customer came in asking about an order placed a long while ago.'),
            lsm
              ? L('Chave antiga: provavelmente só existe nos SSTables mais velhos, o pior caso de leitura numa LSM.', 'Old key: it probably lives only in the oldest SSTables, the worst read case for an LSM.')
              : L('Na B-Tree a idade da chave não importa: toda leitura desce a mesma altura da árvore.', 'In a B-Tree the key’s age doesn’t matter: every read descends the same tree height.'),
            'info',
            3,
          );
        }
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 1.1); n > 0; n--) spawnCustomer();
        w.every('courier', 14, () => spawnReader(w.chance(0.5), true));
        // cashier takes orders and drops slips in the clerk's basket
        reg.busy = cashBusy;
        if (!cashBusy) {
          const c = line.frontReady();
          if (c) {
            cashBusy = true;
            cashC = c;
            c.data.serving = true;
            c.say(L('Um cheddar duplo, por favor!', 'A double cheddar, please!'), 1.5);
            cashier.now(
              wait(0.9, 'talk'),
              run(() => {
                const cust = cashC!;
                line.leave(cust);
                cust.data.done = true;
                cust.mood = 'happy';
                cust.hold('bag');
                s.out(cust, [P(4.8, 6.0)]);
                cashier.hold('ticket', '#f6e7a8');
              }),
              go(DROP),
              run(() => {
                inbox.push(slipFor(cashC!.data.slipName as string));
                cashier.drop();
              }),
              go(CASH),
              run(() => {
                cashBusy = false;
                cashC = null;
              }),
            );
          }
        }
        for (const c of [...line.members]) {
          if (c.data.serving) continue;
          if (patience(w, c, 22, dt) && c.data.waited > 34) {
            line.leave(c);
            c.data.done = true;
            gaveUp++;
            s.out(c);
          }
        }
        if (helper && !helperBusy) {
          if (spike.length >= SPIKE_FULL) flush();
          else if (bundles.length >= 4) compact();
        }
        if (!lsm && inbox.length >= 5) {
          w.narrate(
            'pile',
            L(`${inbox.length} comandas na cesta esperando para entrar no livro: o anotador não dá conta de encaixar cada uma na página certa.`, `${inbox.length} slips in the basket waiting to go into the ledger: the clerk can’t squeeze each one into the right page fast enough.`),
            L('Vazão de escrita da B-Tree limitada por I/O aleatório de página; sob rajada, a fila de escrita (e a latência) cresce.', 'B-Tree write throughput is bound by random page I/O; under bursts the write queue (and latency) grows.'),
            'warn',
            14,
          );
        }
        inboxProp.items = inbox.length;
        if (spikeProp) {
          spikeProp.n = spike.length;
          spikeProp.colors = spike.map((x) => (x.v > 1 ? '#f2a65a' : '#e8b931'));
        }
        if (lsm) shelf.items = bundles.map((b) => ({ color: b.hi ? '#fff4b8' : b.color, covered: b.merging }));
        w.stat('written', L('Pedidos anotados', 'Orders recorded'), written, 'good');
        w.stat('inbox', L('Comandas na cesta', 'Slips in the basket'), inbox.length, inbox.length >= 5 ? 'bad' : inbox.length >= 2 ? 'warn' : 'good');
        w.stat('wt', L('Tempo por anotação (s)', 'Time per record (s)'), written ? Math.round((writeTime / written) * 10) / 10 : '—', written && writeTime / written > 1.5 ? 'warn' : 'good');
        w.stat(
          'checks',
          lsm ? L('Lugares olhados na última busca', 'Places checked in last search') : L('Páginas abertas na última busca', 'Pages opened in last search'),
          lastChecks,
          lastChecks > 3 ? 'warn' : undefined,
        );
        if (lsm) {
          w.stat('bundles', L('Maços na prateleira', 'Bundles on the shelf'), bundles.length, bundles.length >= 4 ? 'warn' : undefined);
          w.stat('discarded', L('Comandas jogadas fora na junção', 'Slips discarded when merging'), discarded);
          w.stat('flushes', L('Maços amarrados', 'Bundles tied'), flushes);
          if (stalled) w.stat('stall', L('Anotador parado', 'Clerk stalled'), '⏳', 'bad');
          else w.stats.delete('stall');
        } else {
          w.stat('pages', L('Páginas no livro', 'Pages in the ledger'), pages.length);
          w.stat('splits', L('Páginas divididas', 'Pages split'), splits, splits ? 'warn' : undefined);
        }
        w.stat('answered', L('Perguntas respondidas', 'Questions answered'), served);
        if (gaveUp) w.stat('gave', L('Desistiram', 'Gave up'), gaveUp, 'bad');
      },
    };
  },
};

export const ESTOQUE_SCENARIOS: ScenarioDef[] = [geladeiras, tabuleta, fichario, livroOuEspeto];
