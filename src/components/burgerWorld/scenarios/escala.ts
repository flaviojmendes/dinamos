import type { CarryKind, Prop, ScenarioDef, Ticket, Vec } from '../engine/types';
import { L, P, qty } from '../engine/types';
import { COLORS, counterRow, customerLook, patience, shop, staff } from '../engine/kit';
import { Actor, go, Line, run, until, wait } from '../engine/world';
import type { World } from '../engine/world';
import { pattyColor } from '../engine/render';

// ------------------------------------------------------------------ shared kitchen helpers
const DONE = 0.8;
const CHAR = 1.2;
const BURNT = 1.55;

interface Patty {
  c: number;
  burnt?: boolean;
  v?: number;
}

const freeSlot = (slots: unknown[]): number => slots.findIndex((p) => !p);
const countOf = (slots: unknown[]): number => slots.filter(Boolean).length;
const avgOf = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const secs = (v: number): string => `${Math.round(v)} s`;

function grid(x0: number, y0: number, cols: number, rows: number, dx: number, dy: number): Vec[] {
  const out: Vec[] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out.push(P(x0 + c * dx, y0 + r * dy));
  return out;
}

/** Floor position of patty slot `k` on a griddle (same layout as the renderer). */
function slotAt(g: Prop, k: number): Vec {
  const w = g.w ?? 1;
  const d = g.d ?? 1;
  const n = Math.max((g.patties as unknown[]).length, 1);
  const cols = Math.ceil(Math.sqrt(n * (w / d)));
  const rows = Math.ceil(n / cols);
  return P(g.x + ((k % cols) + 0.5) * (w / cols), g.y + (Math.floor(k / cols) + 0.5) * (d / rows));
}

/** Cook every patty on a hot griddle; chars, smokes and finally burns if nobody takes it off. */
function sizzle(w: World, g: Prop, dt: number, rate: number, onBurn?: (k: number) => void) {
  const pats = g.patties as (Patty | null)[];
  pats.forEach((p, k) => {
    if (!p || g.hot === false) return;
    p.c = Math.min(2, p.c + rate * dt);
    const at = slotAt(g, k);
    if (p.c >= BURNT) {
      if (!p.burnt) {
        p.burnt = true;
        w.puff('smoke', at, 1.0, 4, 0.15);
        onBurn?.(k);
      }
      if (w.chance(dt * 7)) w.puff('smoke', at, 1.0, 1, 0.15);
    } else if (p.c >= CHAR) {
      if (w.chance(dt * 3)) w.puff('smoke', at, 1.0, 1, 0.1);
    } else if (w.chance(dt * 0.9)) w.puff('steam', at, 0.98, 1, 0.1);
  });
}

/** Customers who make the line impatient walk away. */
function impatient(w: World, line: Line, dt: number, limit: number, onLeave: (c: Actor) => void) {
  for (const c of [...line.members]) {
    if (c.data.atReg) continue;
    if (patience(w, c, limit, dt) && c.data.waited > limit * 1.6) {
      line.leave(c);
      onLeave(c);
    }
  }
}

interface PickupOpts {
  spots: Vec[];
  counter: Vec;
  exit: (c: Actor) => void;
  carry?: CarryKind;
  limit?: number;
  /** Take one finished order for this customer (default: one from `stock`). */
  take?: (c: Actor) => boolean;
  onPick?: (c: Actor) => void;
  onGiveUp?: (c: Actor) => void;
}

/** Paid customers waiting on the floor until their order shows up on the counter. */
class Pickup {
  waiting: Actor[] = [];
  stock = 0;
  served = 0;
  gaveUp = 0;
  waits: number[] = [];

  constructor(
    private w: World,
    private o: PickupOpts,
  ) {}

  add(c: Actor) {
    c.data.ordered = true;
    c.data.atReg = false;
    c.data.waited = 0;
    c.pose = undefined;
    c.now();
    this.waiting.push(c);
    this.layout();
  }

  give(n = 1) {
    this.stock += n;
  }

  clear(): Actor[] {
    const out = this.waiting;
    this.waiting = [];
    return out;
  }

  get avg(): number {
    return avgOf(this.waits.slice(-16));
  }

  private spot(i: number): Vec {
    const sp = this.o.spots;
    if (i < sp.length) return sp[i];
    const last = sp[sp.length - 1];
    const k = i - sp.length;
    return P(last.x - (k % 4) * 0.4, last.y + 0.35 + Math.floor(k / 4) * 0.35);
  }

  private layout() {
    this.waiting.forEach((c, i) => {
      const sp = this.spot(i);
      if (Math.hypot(c.x - sp.x, c.y - sp.y) > 0.05 && (!c.path.length || Math.hypot(c.path[c.path.length - 1].x - sp.x, c.path[c.path.length - 1].y - sp.y) > 0.05)) c.walkTo(sp);
    });
  }

  tick(dt: number) {
    const w = this.w;
    while (this.waiting.length) {
      const c = this.waiting[0];
      const ok = this.o.take ? this.o.take(c) : this.stock > 0 ? (this.stock--, true) : false;
      if (!ok) break;
      this.waiting.shift();
      c.data.picking = true;
      c.now(
        go(this.o.counter),
        wait(0.35),
        run(() => {
          c.hold(this.o.carry ?? 'bag');
          if (c.mood !== 'angry') c.mood = 'happy';
          this.served++;
          this.waits.push(w.t - (c.data.t0 ?? w.t));
          this.o.onPick?.(c);
          this.o.exit(c);
        }),
      );
      this.layout();
    }
    const limit = this.o.limit ?? 34;
    for (const c of [...this.waiting]) {
      if (patience(w, c, limit, dt) && c.data.waited > limit * 1.7) {
        this.waiting.splice(this.waiting.indexOf(c), 1);
        this.gaveUp++;
        c.think('😤', 2);
        this.o.onGiveUp?.(c);
        this.o.exit(c);
        this.layout();
      }
    }
  }
}

interface MiniOpts {
  griddle: Prop;
  fryer?: Prop;
  basket: Prop;
  reg: Prop;
  cook: Actor;
  cashier: Actor;
  line: Line;
  cookSpot: Vec;
  pickBehind: Vec;
  pickFront: Vec;
  waitSpots: Vec[];
  exit: (c: Actor) => void;
  onServed?: (c: Actor) => void;
}

/** One small, complete kitchen: register → griddle → bag on the counter. */
class MiniKitchen {
  on = true;
  cur: Actor | null = null;
  left = 0;
  toCook = 0;
  ready = 0;
  darkT = 0;
  pickup: Pickup;

  constructor(
    private w: World,
    public o: MiniOpts,
  ) {
    this.pickup = new Pickup(w, {
      spots: o.waitSpots,
      counter: o.pickFront,
      exit: o.exit,
      limit: 30,
      take: () => (this.ready > 0 ? (this.ready--, true) : false),
      onPick: o.onServed,
    });
  }

  get load(): number {
    return this.o.line.length + this.pickup.waiting.length;
  }

  get idle(): boolean {
    return !this.cur && !this.o.line.length && !this.pickup.waiting.length && this.toCook === 0 && !countOf(this.o.griddle.patties);
  }

  powerOff(): Actor[] {
    const o = this.o;
    this.on = false;
    this.darkT = 0;
    const people = [...o.line.members, ...this.pickup.clear()];
    for (const c of [...o.line.members]) o.line.leave(c);
    this.cur = null;
    this.toCook = 0;
    o.cook.now().drop();
    o.cashier.now();
    return people;
  }

  powerOn() {
    this.on = true;
    this.o.cook.pose = undefined;
    this.o.cashier.pose = undefined;
    this.o.cook.then(go(this.o.cookSpot));
  }

  tick(dt: number) {
    const { o, w } = this;
    o.reg.busy = !!this.cur;
    o.basket.items = this.ready;
    o.griddle.hot = this.on;
    if (o.fryer) {
      o.fryer.cold = !this.on;
      o.fryer.busy = this.on && (this.toCook > 0 || countOf(o.griddle.patties) > 0);
    }
    if (!this.on) {
      this.darkT += dt;
      o.cook.pose = o.cashier.pose = this.darkT < 1.6 ? 'panic' : 'hand';
      return;
    }
    sizzle(w, o.griddle, dt, 0.15);
    if (!this.cur) {
      const c = o.line.frontReady();
      if (c) {
        this.cur = c;
        c.data.atReg = true;
        this.left = w.between(1.5, 2.1);
        o.cashier.pose = 'work';
      }
    } else {
      this.left -= dt;
      if (this.left <= 0) {
        const c = this.cur;
        this.cur = null;
        o.cashier.pose = undefined;
        o.line.leave(c);
        this.toCook++;
        this.pickup.add(c);
      }
    }
    if (!o.cook.busy) {
      const sl = o.griddle.patties as (Patty | null)[];
      const k = sl.findIndex((p) => p && p.c >= DONE);
      if (k >= 0) {
        o.cook.then(
          wait(0.3, 'work'),
          run(() => {
            sl[k] = null;
            o.cook.hold('bag');
          }),
          go(o.pickBehind),
          wait(0.15),
          run(() => {
            o.cook.drop();
            if (this.on) this.ready++;
          }),
          go(o.cookSpot),
        );
      } else if (this.toCook > 0 && freeSlot(sl) >= 0) {
        o.cook.then(
          wait(0.6, 'work'),
          run(() => {
            const f = freeSlot(sl);
            if (f >= 0 && this.toCook > 0) {
              sl[f] = { c: 0 };
              this.toCook--;
              w.puff('steam', slotAt(o.griddle, f), 1, 3, 0.1);
            }
          }),
        );
      } else o.cook.then(wait(0.3));
    }
    this.pickup.tick(dt);
  }
}

// ------------------------------------------------------------------ 1. monolith → scale up → scale out
export const escala: ScenarioDef = {
  id: 'escala',
  group: 'escala',
  icon: '🏗️',
  title: L('Seu Zé sozinho, o chef veloz e as bancadas', 'Zé alone, the speedy chef and the stations'),
  simulators: ['service-architecture', 'vertical-scaling', 'horizontal-scaling', 'scalability'],
  concepts: ['Monólito', 'Microsserviços', 'Escala vertical (scale up)', 'Escala horizontal (scale out)', 'Ponto único de falha (SPOF)', 'Operação bloqueante', 'Gargalo'],
  size: { w: 16, h: 12 },
  modes: [
    {
      id: 'monolito',
      label: L('Seu Zé sozinho', 'Zé on his own'),
      kitchen: L(
        'Um único funcionário, o Seu Zé, corre sozinho entre a caixa registradora, a tábua de corte, a chapa e a fritadeira. Enquanto ele está preso no caixa, ninguém tira a carne da chapa.',
        'A single worker, Zé, runs alone between the register, the cutting board, the griddle and the fryer. While he is stuck at the register, nobody takes the meat off the griddle.',
      ),
      system: L(
        'Monólito: todas as funções rodam no mesmo processo e disputam o mesmo executor. Uma operação lenta e bloqueante em um módulo (pagamento) atrasa e quebra os outros (preparo).',
        'Monolith: every function runs in the same process and competes for the same executor. One slow, blocking operation in a module (payment) delays and breaks the others (cooking).',
      ),
    },
    {
      id: 'vertical',
      label: L('Chef superveloz', 'Speedy chef'),
      kitchen: L(
        'O Seu Zé foi trocado por um chef superveloz, com uma chapa enorme e fritadeira dupla. Ele faz tudo em metade do tempo, mas continua sozinho: se ele para, tudo para.',
        'Zé was replaced by a speedy chef with a huge griddle and a double fryer. He does everything in half the time, but he is still alone: if he stops, everything stops.',
      ),
      system: L(
        'Escala vertical (scale up): uma máquina maior e mais rápida, sem mudar a arquitetura. Funciona até um teto físico, custa cada vez mais e continua sendo um ponto único de falha.',
        'Vertical scaling (scale up): a bigger, faster machine with the same architecture. It works up to a physical ceiling, costs more and more, and is still a single point of failure.',
      ),
    },
    {
      id: 'horizontal',
      label: L('Bancadas especializadas', 'Specialised stations'),
      kitchen: L(
        'A cozinha foi dividida em bancadas: Caixa, Chapa, Fritura e Montagem. As comandas viajam num trilho de alumínio e vários chapeiros trabalham lado a lado na mesma estação.',
        'The kitchen is split into stations: Register, Griddle, Fryer and Assembly. Orders travel on an aluminium rail and several grill cooks work side by side at the same station.',
      ),
      system: L(
        'Microsserviços + escala horizontal: cada responsabilidade vira um serviço independente que se comunica por mensagens (comandas) e escala sozinho — mais instâncias só onde está o gargalo.',
        'Microservices + horizontal scaling: each responsibility becomes an independent service that talks through messages (orders) and scales on its own — more instances only where the bottleneck is.',
      ),
    },
  ],
  actions: [
    { id: 'coins', icon: '🪙', label: L('Cliente contando moedas no caixa', 'Customer counting coins at the register'), modes: ['monolito', 'vertical'] },
    { id: 'phone', icon: '☎️', label: L('Chef vai atender o telefone', 'Chef goes to answer the phone'), modes: ['vertical'] },
    { id: 'bench', icon: '🔥', label: L('Adicionar Nova Bancada de Chapa', 'Add a New Griddle Station'), modes: ['horizontal'] },
  ],
  build(w, mode) {
    const solo = mode !== 'horizontal';
    const s = shop(w, { sign: solo ? L('Lanchonete do Seu Zé', 'Zé’s Burger Joint') : undefined, windows: solo ? [1.6] : [1.6, 12.4] });
    s.roomProp.zones = [{ x: 1, y: 1, w: 14, d: 3, floor: 'kitchen' }];
    s.roomProp.signX = 8.6;
    counterRow(w, 2, 1, 12, 'x');
    counterRow(w, 1, 4, 14, 'x', 'red');
    const reg = w.add<Prop>({ kind: 'register', x: 3, y: 4, z: 0.9 });
    w.add({ kind: 'sign', x: 2.8, y: 4, z: 1.75, len: 1.4, text: L('Caixa', 'Register') });
    const bx = solo ? 9 : 12;
    const bags = w.add<Prop>({ kind: 'basket', x: bx, y: 4, z: 0.9, items: 0, item: 'bag' });
    w.add({ kind: 'sign', x: bx - 0.2, y: 4, z: 1.75, len: 1.4, text: L('Retirada', 'Pick-up') });
    w.add({ kind: 'crate', x: 14, y: 1, s: 0.62, color: '#6d7a8c', label: L('Lixo', 'Bin') });
    w.add({ kind: 'lamp', x: 6, y: 6 });
    w.add({ kind: 'lamp', x: 11, y: 6 });
    w.add({ kind: 'plant', x: 14, y: 7.8 });
    const line = new Line([P(3.5, 5.4), P(3.5, 6.5), P(7.2, 6.5), P(7.2, 7.7)], 0.66);
    let burned = 0;
    let lost = 0;
    const gaveUpBeat = () =>
      w.narrate(
        'gave-up',
        L('Um cliente cansou de esperar e foi embora com fome.', 'A customer got tired of waiting and left hungry.'),
        L('Requisição abandonada pelo cliente: a fila cresceu além do que ele tolera esperar.', 'Request abandoned by the client: the queue grew beyond what it tolerates.'),
        'bad',
        12,
      );
    const pickup = new Pickup(w, {
      spots: solo ? grid(10.4, 5.8, 5, 3, 0.8, 0.8) : grid(9.2, 5.8, 6, 3, 0.8, 0.8),
      counter: P(bx + 0.5, 5.35),
      exit: (c) => s.out(c),
      limit: 34,
      onGiveUp: gaveUpBeat,
    });
    const RATE = 0.45;

    const enter = (coins?: 'big') => {
      const c = s.customer();
      c.data.t0 = w.t;
      c.data.coins = coins ?? (w.chance(0.06) ? 'small' : undefined);
      const far = c.x < s.door.x ? s.right : s.left;
      if (line.length >= 9 && !coins) {
        c.then(
          go(s.door),
          run(() => {
            c.think('😩', 2);
            lost++;
            w.narrate(
              'door-full',
              L('A fila do caixa chegou na porta. Quem passa na calçada olha, desiste e segue andando.', 'The register line reaches the door. Passers-by look in, give up and keep walking.'),
              L('Saturação: com a capacidade esgotada, a demanda extra é perdida (ou espera sem limite).', 'Saturation: with capacity exhausted, extra demand is lost (or waits without bound).'),
              'bad',
              14,
            );
          }),
          go(far),
          run(() => (c.gone = true)),
        );
        return c;
      }
      c.then(go(s.door, s.inside), run(() => line.join(c)), until(() => !!c.data.ordered));
      return c;
    };

    const onBurn = (who: L) => () => {
      burned++;
      w.narrate(
        'burn',
        L(`A carne passou do ponto e soltou fumaça preta: ${who.pt}. Vai para o lixo e o lanche recomeça do zero.`, `The patty overcooked and is smoking black: ${who.en}. It goes in the bin and the burger starts over.`),
        L(
          'Uma tarefa sensível ao tempo morreu de fome porque o único executor estava ocupado com outra coisa. No monólito, a lentidão de um módulo vira falha em outro.',
          'A time-sensitive task starved because the only executor was busy elsewhere. In a monolith, slowness in one module becomes failure in another.',
        ),
        'bad',
        6,
      );
    };

    const commonStats = () => {
      w.stat('served', L('Clientes atendidos', 'Customers served'), pickup.served, 'good');
      w.stat('burned', L('Lanches queimados', 'Burnt burgers'), burned, burned ? 'bad' : undefined);
      w.stat('wait', L('Espera média', 'Average wait'), secs(pickup.avg), pickup.avg > 40 ? 'bad' : pickup.avg > 25 ? 'warn' : 'good');
      w.stat('line', L('Fila no caixa', 'Register line'), line.length, line.length >= 7 ? 'warn' : undefined);
      w.stat('lost', L('Desistiram', 'Gave up'), lost + pickup.gaveUp, lost + pickup.gaveUp ? 'bad' : undefined);
    };

    const leaveLine = (c: Actor) => {
      lost++;
      s.out(c);
      gaveUpBeat();
    };

    // ---------------------------------------------------------------- one worker (Zé or the speedy chef)
    if (solo) {
      const fast = mode === 'vertical';
      const f = fast ? 0.45 : 1;
      const board = w.add<Prop>({ kind: 'board', x: 2, y: 1, z: 0.9 });
      const g = w.add<Prop>({ kind: 'griddle', x: 3, y: 1, w: fast ? 3 : 2, patties: Array(fast ? 6 : 4).fill(null) });
      const fryers = fast ? [w.add<Prop>({ kind: 'fryer', x: 6, y: 1 }), w.add<Prop>({ kind: 'fryer', x: 7, y: 1 })] : [w.add<Prop>({ kind: 'fryer', x: 5, y: 1 })];
      const ax = fast ? 8 : 7;
      const tray = w.add<Prop>({ kind: 'tray', x: ax, y: 1, z: 0.9, items: [] as string[] });
      w.add({ kind: 'sign', x: 3.2, y: 1, z: 1.95, len: 1.6, text: fast ? L('Chapa gigante', 'Giant griddle') : L('Chapa', 'Griddle') });
      w.add({ kind: 'sign', x: ax - 0.2, y: 1, z: 1.95, len: 1.4, text: L('Montagem', 'Assembly') });
      const phone = fast ? w.add<Prop>({ kind: 'phone', face: 'y', x: 1, y: 1.9, z: 1.3, ring: false }) : null;
      const W = staff(w, fast ? 'chef' : 'ze', P(4, 2.4), fast ? 5.5 : 3.4);
      W.data.name = fast ? L('Chef Veloz', 'Speedy Chef') : L('Seu Zé', 'Zé');
      if (fast) W.look = { ...W.look, hat: 'tall' };
      const at = {
        board: P(2.5, 2.4),
        grill: P(g.x + (fast ? 1.5 : 1), 2.4),
        fry: P(fast ? 7 : 5.5, 2.4),
        asm: P(ax + 0.5, 2.4),
        reg: P(3.5, 3.5),
        pick: P(bx + 0.5, 3.5),
        bin: P(14.5, 2.45),
        phone: P(1.45, 2.1),
      };
      const slots = g.patties as (Patty | null)[];
      let toCook = 0;
      let regC: Actor | null = null;
      let regLeft = 0;
      let fryT = 0;
      let phonePending = false;
      let onPhone = false;
      let stopped = 0;
      const whereNow = (): L => (onPhone ? L('o chef estava no telefone', 'the chef was on the phone') : regC ? (fast ? L('o chef estava preso no caixa', 'the chef was stuck at the register') : L('o Seu Zé estava preso no caixa', 'Zé was stuck at the register')) : fast ? L('o chef não deu conta', 'the chef could not keep up') : L('o Seu Zé não deu conta', 'Zé could not keep up'));

      const startCoins = (c: Actor) => {
        c.pose = 'count';
        reg.open = true;
        c.think('🪙', 3);
        if (c.data.coins === 'big' || w.chance(0.5)) {
          w.narrate(
            'coins',
            fast
              ? L('Cliente contando moedinha por moedinha. O chef é rapidíssimo, mas não consegue fazer o cliente contar mais rápido — e a carne continua na chapa.', 'A customer is counting coin by coin. The chef is lightning fast, but he cannot make the customer count faster — and the meat stays on the griddle.')
              : L('Um cliente resolveu pagar contando moedinha por moedinha. O Seu Zé ficou preso no caixa, e a carne na chapa continua fritando sem ninguém olhar.', 'A customer decided to pay coin by coin. Zé is stuck at the register, and the meat on the griddle keeps cooking with nobody watching.'),
            fast
              ? L('Hardware mais rápido não acelera a espera por I/O externo: uma chamada bloqueante continua prendendo o único executor.', 'Faster hardware does not speed up waiting on external I/O: a blocking call still holds the only executor.')
              : L('Operação bloqueante no monólito: enquanto o único executor espera uma requisição lenta, as outras tarefas ficam sem atenção.', 'Blocking operation in the monolith: while the only executor waits on a slow request, every other task is left unattended.'),
            'warn',
            6,
          );
        }
      };

      const finishOrder = () => {
        const c = regC;
        regC = null;
        reg.busy = false;
        reg.open = false;
        if (!c) return;
        c.pose = undefined;
        line.leave(c);
        toCook++;
        pickup.add(c);
      };

      const takeOrder = (c: Actor) => {
        c.data.atReg = true;
        W.then(
          go(at.reg),
          run(() => {
            regC = c;
            regLeft = c.data.coins === 'big' ? 12 : c.data.coins ? 8 : w.between(1.6, 2.2) * (fast ? 0.5 : 1);
            if (c.data.coins) startCoins(c);
            reg.busy = true;
          }),
          until((dt) => {
            regLeft -= dt;
            if (regC?.data.coins && w.chance(dt * 1.6)) w.puff('coin', P(3.5, 4.6), 1.0, 1);
            return regLeft <= 0;
          }, 'work'),
          run(finishOrder),
        );
      };

      const prep = () =>
        W.then(
          go(at.board),
          run(() => (board.busy = true)),
          wait(0.7 * f, 'work'),
          run(() => {
            board.busy = false;
            W.hold('meat', pattyColor(0));
          }),
          go(at.grill),
          wait(0.3 * f, 'work'),
          run(() => {
            const k = freeSlot(slots);
            if (k >= 0 && toCook > 0) {
              slots[k] = { c: 0 };
              toCook--;
              w.puff('steam', slotAt(g, k), 1, 3, 0.1);
            }
            W.drop();
          }),
          go(at.fry),
          run(() => (fryT = 6)),
          wait(0.4 * f, 'work'),
        );

      const toBin = () =>
        W.now(
          go(at.bin),
          wait(0.3, 'work'),
          run(() => {
            W.drop();
            w.puff('smoke', P(14.5, 1.5), 1, 3);
          }),
        );

      const collect = (k: number) =>
        W.then(
          go(at.grill),
          wait(0.35 * f, 'work'),
          run(() => {
            const p = slots[k];
            if (!p) {
              W.now();
              return;
            }
            slots[k] = null;
            if (p.burnt) {
              W.hold('meat', '#1c1310');
              toCook++;
              toBin();
              return;
            }
            W.hold('meat', pattyColor(p.c));
          }),
          go(at.asm),
          run(() => (tray.items = ['bread', 'fries'])),
          wait(0.9 * f, 'work'),
          run(() => {
            tray.items = [];
            W.hold('bag');
          }),
          go(at.pick),
          wait(0.2),
          run(() => {
            W.drop();
            pickup.give(1);
          }),
        );

      const trashAt = (k: number) =>
        W.then(
          go(at.grill),
          wait(0.3, 'work'),
          run(() => {
            if (!slots[k]) {
              W.now();
              return;
            }
            slots[k] = null;
            toCook++;
            W.hold('meat', '#1c1310');
            toBin();
          }),
        );

      const answerPhone = () => {
        phonePending = false;
        onPhone = true;
        W.then(
          go(at.phone),
          run(() => {
            if (phone) {
              phone.ring = false;
              phone.offHook = true;
            }
            W.hold('phone');
            W.say(L('Alô? Sim… não… pode repetir o endereço?', 'Hello? Yes… no… could you repeat the address?'), 3);
            w.narrate(
              'spof',
              L('O chef foi atender o telefone. O caixa parou, a chapa ficou sozinha, ninguém monta nada: a lanchonete inteira congelou junto com ele.', 'The chef went to answer the phone. The register stopped, the griddle is alone, nobody assembles anything: the whole joint froze with him.'),
              L('Ponto único de falha (SPOF): por mais potente que seja, uma única instância parada derruba o sistema inteiro. Escala vertical não traz redundância.', 'Single point of failure (SPOF): however powerful, one stalled instance takes the whole system down. Vertical scaling brings no redundancy.'),
              'bad',
              4,
            );
          }),
          wait(10, 'talk'),
          run(() => {
            if (phone) phone.offHook = false;
            W.drop();
            onPhone = false;
            W.say(L('Pronto, voltei!', 'Done, I’m back!'), 1.6);
            w.narrate(
              'phone-back',
              L(`O chef desligou. Foram ${Math.round(stopped)} segundos com a lanchonete toda parada.`, `The chef hung up. That was ${Math.round(stopped)} seconds with the whole joint stopped.`),
              L('Sem redundância, o tempo de indisponibilidade é o tempo que a única instância fica fora.', 'Without redundancy, downtime equals the time the only instance is out.'),
              'warn',
              4,
            );
          }),
        );
      };

      const plan = () => {
        if (phonePending) return answerPhone();
        const burnt = slots.findIndex((p) => p && p.burnt);
        if (burnt >= 0) return trashAt(burnt);
        const done = slots.findIndex((p) => p && p.c >= DONE);
        if (done >= 0) return collect(done);
        if (toCook > 0 && freeSlot(slots) >= 0) return prep();
        const front = line.frontReady();
        if (front && toCook + countOf(slots) < slots.length) return takeOrder(front);
        W.then(go(at.grill), wait(0.25));
      };

      w.narrate(
        'intro',
        fast
          ? L('O chef superveloz assumiu: chapa gigante, fritadeira dupla e o dobro de velocidade. Mas é um homem só.', 'The speedy chef took over: giant griddle, double fryer and twice the speed. But it is one man.')
          : L('Lanchonete aberta. O Seu Zé faz tudo sozinho: anota no caixa, corta, põe a carne na chapa, frita a batata, monta e entrega.', 'Doors open. Zé does it all alone: takes the order, cuts, puts the meat on the griddle, fries, assembles and hands it over.'),
        fast
          ? L('Escala vertical: mais CPU, memória e disco na mesma máquina. Nenhuma linha de código mudou.', 'Vertical scaling: more CPU, memory and disk on the same machine. Not a line of code changed.')
          : L('Monólito: um único processo cuida de todas as funções. Simples de construir e operar — até que uma parte lenta trave as demais.', 'Monolith: a single process handles every function. Simple to build and run — until one slow part stalls the rest.'),
      );

      return {
        act(id) {
          if (id === 'coins') {
            if (regC) {
              regC.data.coins = 'big';
              regLeft = Math.max(regLeft, 12);
              startCoins(regC);
            } else if (line.front) line.front.data.coins = 'big';
            else enter('big');
          }
          if (id === 'phone' && phone && !phonePending && !onPhone) {
            phonePending = true;
            phone.ring = true;
            w.narrate(
              'ring',
              L('O telefone da parede está tocando. O chef vai terminar o que está fazendo e atender.', 'The wall phone is ringing. The chef will finish what he is doing and pick up.'),
              L('Uma tarefa nova e longa chega para a única instância.', 'A new, long task arrives at the only instance.'),
              'warn',
              4,
            );
          }
        },
        tick(dt) {
          for (let n = w.arrivals(dt, RATE); n > 0; n--) enter();
          sizzle(w, g, dt, fast ? 0.2 : 0.13, onBurn(whereNow()));
          fryT = Math.max(0, fryT - dt);
          for (const fr of fryers) fr.busy = fryT > 0;
          if (!W.busy) plan();
          if (onPhone) {
            stopped += dt;
            for (const c of line.members) if (w.chance(dt * 0.25)) c.think('❓', 1.2);
          }
          pickup.tick(dt);
          bags.items = pickup.stock;
          impatient(w, line, dt, 26, leaveLine);
          if (line.length >= 7) {
            w.narrate(
              'ceiling',
              fast
                ? L('Nem o chef superveloz dá conta dessa calçada: ele só tem duas mãos e um par de pernas.', 'Not even the speedy chef can handle this sidewalk: he has two hands and one pair of legs.')
                : L('A fila cresce e o Seu Zé não tem mais mãos: cada cliente novo espera todos os lanches da frente.', 'The line grows and Zé has no more hands: every new customer waits for all the burgers ahead.'),
              fast
                ? L('Escala vertical tem teto: não existe máquina infinitamente maior, e o preço cresce mais rápido que o desempenho.', 'Vertical scaling has a ceiling: there is no infinitely bigger machine, and price grows faster than performance.')
                : L('Capacidade de uma única instância esgotada: a fila (e o tempo de resposta) cresce sem limite.', 'Single-instance capacity exhausted: the queue (and response time) grows without bound.'),
              'warn',
              18,
            );
          }
          if (w.rush === 0 && w.t > 12 && line.length <= 1 && pickup.avg < 22 && pickup.served > 2) {
            w.narrate(
              'calm-ok',
              L('Com a calçada calma, dá conta sozinho: é simples, barato e ninguém precisa combinar nada com ninguém.', 'With a calm sidewalk, one person copes: simple, cheap and no coordination with anyone.'),
              L('Com pouca carga o monólito (ou uma máquina grande) é a solução mais simples de operar. Distribuir tem custo.', 'Under light load a monolith (or one big machine) is the simplest thing to run. Distribution has a cost.'),
              'good',
              40,
            );
          }
          commonStats();
          if (fast) {
            w.stat('stopped', L('Tempo com tudo parado', 'Time fully stopped'), secs(stopped), stopped > 0 ? 'bad' : undefined);
            w.stat('cost', L('Custo da mão de obra (vs. Seu Zé)', 'Labour cost (vs. Zé)'), '3×', 'warn');
          }
        },
      };
    }

    // ---------------------------------------------------------------- specialised stations
    const rail = w.add<Prop>({ kind: 'rail', x: 2, y: 1, w: 8, z: 1.62, tickets: [] as Ticket[], max: 10 });
    const estufa = w.add<Prop>({ kind: 'estufa', x: 8, y: 4, w: 2, d: 1, z: 0.9, slots: Array(6).fill(null), cols: 3 });
    const fryer = w.add<Prop>({ kind: 'fryer', x: 10, y: 1 });
    const friesTray = w.add<Prop>({ kind: 'tray', x: 11, y: 1, z: 0.9, items: [] as string[] });
    w.add({ kind: 'sign', x: 4.3, y: 1, z: 2.02, len: 1.4, text: L('Chapa', 'Griddle') });
    w.add({ kind: 'sign', x: 9.6, y: 1, z: 2.02, len: 1.3, text: L('Fritura', 'Fryer') });
    w.add({ kind: 'sign', x: 11.1, y: 1, z: 2.02, len: 1.5, text: L('Montagem', 'Assembly') });
    const cashier = staff(w, 'cashier', P(3.5, 3.5));
    const fryerGuy = staff(w, 'fryer', P(10.5, 2.45));
    const asm = staff(w, 'runner', P(11.8, 2.45));
    asm.data.name = L('Montador', 'Assembler');
    let fries = 2;
    let regC: Actor | null = null;
    let regLeft = 0;
    let orderNo = 0;
    const tickets = rail.tickets as Ticket[];
    const benches: { g: Prop; board: Prop; cook: Actor; spot: Vec }[] = [];

    const addBench = (initial: boolean): boolean => {
      const i = benches.length;
      if (i >= 4) return false;
      const gx = 2 + i * 2;
      const g = w.add<Prop>({ kind: 'griddle', x: gx, y: 1, patties: [null, null] });
      const board = w.add<Prop>({ kind: 'board', x: gx + 1, y: 1, z: 0.9 });
      const spot = P(gx + 1, 2.4);
      const cook = staff(w, 'cook', initial ? spot : P(14.4, 2.9));
      cook.data.name = L(`Chapeiro ${i + 1}`, `Grill cook ${i + 1}`);
      if (!initial) {
        cook.then(go(P(spot.x, 2.9), spot));
        w.puff('spark', P(gx + 0.5, 1.5), 1.0, 10, 0.4);
      }
      benches.push({ g, board, cook, spot });
      return true;
    };
    addBench(true);
    addBench(true);

    const planBench = (b: (typeof benches)[number]) => {
      const sl = b.g.patties as (Patty | null)[];
      const burnt = sl.findIndex((p) => p && p.burnt);
      if (burnt >= 0) {
        b.cook.then(
          wait(0.3, 'work'),
          run(() => {
            sl[burnt] = null;
            b.cook.hold('meat', '#1c1310');
            tickets.unshift({ n: 0, stained: true });
          }),
          go(P(b.spot.x, 2.9), P(14.5, 2.45)),
          run(() => b.cook.drop()),
          go(P(b.spot.x, 2.9), b.spot),
        );
        return;
      }
      const done = sl.map((p, k) => (p && p.c >= DONE ? k : -1)).filter((k) => k >= 0);
      if (done.length) {
        let carried = 0;
        b.cook.then(
          wait(0.3, 'work'),
          run(() => {
            for (const k of done) if (sl[k]) {
              sl[k] = null;
              carried++;
            }
            if (!carried) {
              b.cook.now();
              return;
            }
            b.cook.hold('meat', pattyColor(0.9));
          }),
          go(P(b.spot.x, 2.95), P(9, 3.5)),
          until(() => {
            while (carried > 0) {
              const f = freeSlot(estufa.slots);
              if (f < 0) return false;
              estufa.slots[f] = { fresh: 1, color: '#c98d4a' };
              carried--;
            }
            return true;
          }, 'work'),
          run(() => b.cook.drop()),
          go(P(b.spot.x, 2.95), b.spot),
        );
        return;
      }
      if (tickets.length && freeSlot(sl) >= 0) {
        b.cook.then(
          run(() => {
            if (!tickets.shift()) {
              b.cook.now();
              return;
            }
            b.cook.hold('ticket');
            b.board.busy = true;
          }),
          wait(0.8, 'work'),
          run(() => {
            b.board.busy = false;
            const k = freeSlot(sl);
            if (k >= 0) {
              sl[k] = { c: 0 };
              w.puff('steam', slotAt(b.g, k), 1, 3, 0.1);
            }
            b.cook.drop();
          }),
        );
        return;
      }
      b.cook.then(wait(0.3));
    };

    w.narrate(
      'intro',
      L('Cozinha em bancadas: o caixa só anota, os chapeiros só cuidam da chapa, o fritador só frita e o montador só monta e entrega.', 'Kitchen in stations: the cashier only takes orders, the grill cooks only grill, the fryer only fries and the assembler only assembles and hands out.'),
      L('Cada bancada é um serviço com uma única responsabilidade; as comandas no trilho são as mensagens entre eles.', 'Each station is a single-responsibility service; the orders on the rail are the messages between them.'),
    );

    return {
      act(id) {
        if (id !== 'bench') return;
        if (!addBench(false)) {
          w.narrate(
            'bench-max',
            L('Não cabe mais nenhuma chapa na parede: as quatro bancadas estão montadas.', 'No more griddles fit on the wall: all four stations are set up.'),
            L('Escalar horizontalmente também tem limites (espaço, rede, dependências compartilhadas).', 'Horizontal scaling has limits too (space, network, shared dependencies).'),
            'info',
            4,
          );
          return;
        }
        w.narrate(
          'bench-add',
          L(`Nova bancada de chapa montada: agora são ${benches.length} chapeiros em paralelo, todos pegando comandas do mesmo trilho.`, `New griddle station set up: now ${benches.length} grill cooks work in parallel, all taking orders from the same rail.`),
          L('Escala horizontal: mais uma instância idêntica do serviço de chapa consumindo da mesma fila. Como ela não guarda estado próprio, basta ligar e começar.', 'Horizontal scaling: one more identical instance of the griddle service consuming from the same queue. Being stateless, it just starts working.'),
          'good',
          2,
        );
      },
      tick(dt) {
        for (let n = w.arrivals(dt, RATE); n > 0; n--) enter();
        // register: only takes orders and hangs them on the rail
        reg.busy = !!regC;
        reg.open = !!regC?.data.coins;
        if (!regC) {
          const c = line.frontReady();
          if (c) {
            regC = c;
            c.data.atReg = true;
            regLeft = c.data.coins ? 8 : w.between(1.5, 2.1);
            cashier.pose = 'work';
            if (c.data.coins) {
              c.pose = 'count';
              c.think('🪙', 3);
              w.narrate(
                'h-coins',
                L('Um cliente está pagando com moedinhas. Só o caixa parou: chapeiros, fritador e montador seguem trabalhando nas comandas do trilho.', 'A customer is paying in small coins. Only the register stopped: grill cooks, fryer and assembler keep working on the rail’s orders.'),
                L('Isolamento de falhas: com serviços separados, a lentidão de um (pagamento) fica contida na própria fila e não queima nada nos outros.', 'Fault isolation: with separate services, slowness in one (payment) stays in its own queue and burns nothing elsewhere.'),
                'good',
                14,
              );
            }
          }
        } else {
          regLeft -= dt;
          if (regC.data.coins && w.chance(dt * 1.6)) w.puff('coin', P(3.5, 4.6), 1.0, 1);
          if (regLeft <= 0) {
            const c = regC;
            regC = null;
            cashier.pose = undefined;
            c.pose = undefined;
            line.leave(c);
            tickets.push({ n: ++orderNo % 100 });
            pickup.add(c);
          }
        }
        for (const b of benches) {
          sizzle(w, b.g, dt, 0.11, onBurn(L('o chapeiro estava esperando lugar na estufa', 'the grill cook was waiting for room in the warmer')));
          if (!b.cook.busy) planBench(b);
        }
        // fryer station
        if (!fryerGuy.busy) {
          if (fries < 4) {
            fryerGuy.then(
              run(() => (fryer.busy = true)),
              wait(2.4, 'work'),
              run(() => {
                fryer.busy = false;
                fryerGuy.hold('fries');
              }),
              go(P(11.15, 2.45)),
              wait(0.2),
              run(() => {
                fryerGuy.drop();
                fries += 2;
              }),
              go(P(10.5, 2.45)),
            );
          } else fryerGuy.then(wait(0.4));
        }
        friesTray.items = Array(Math.min(fries, 3)).fill('fries');
        // assembly station
        if (!asm.busy) {
          if (countOf(estufa.slots) > 0 && fries > 0) {
            asm.then(
              go(P(9.6, 3.5)),
              wait(0.3, 'work'),
              run(() => {
                const sl = estufa.slots as unknown[];
                let n = 0;
                for (let k = 0; k < sl.length && n < Math.min(2, fries); k++) {
                  if (sl[k]) {
                    sl[k] = null;
                    n++;
                  }
                }
                if (!n) {
                  asm.now();
                  return;
                }
                fries -= n;
                asm.data.n = n;
                asm.hold('meat', pattyColor(0.9));
              }),
              go(P(11.8, 2.45)),
              wait(0.8, 'work'),
              run(() => asm.hold('bag')),
              go(P(12.5, 3.5)),
              wait(0.15),
              run(() => {
                asm.drop();
                pickup.give(asm.data.n ?? 1);
              }),
              go(P(11.8, 2.45)),
            );
          } else asm.then(wait(0.3));
        }
        pickup.tick(dt);
        bags.items = pickup.stock;
        impatient(w, line, dt, 26, leaveLine);
        if (tickets.length >= 6) {
          w.narrate(
            'rail-pile',
            L(`Já são ${tickets.length} comandas penduradas no trilho: os chapeiros não dão conta. Hora de montar mais uma bancada de chapa.`, `${tickets.length} orders are hanging on the rail: the grill cooks can’t keep up. Time to set up another griddle station.`),
            L('Fila de mensagens crescendo = consumidores insuficientes. Basta adicionar instâncias do serviço que é o gargalo, sem mexer nos outros.', 'A growing message queue means too few consumers. Add instances of the bottleneck service only, without touching the others.'),
            'warn',
            14,
          );
        }
        if (benches.length >= 3 && line.length >= 6 && tickets.length <= 1) {
          w.narrate(
            'bottleneck-moved',
            L('Agora as chapas esperam comandas: quem segura a fila é o caixa, que continua sendo um só.', 'Now the griddles wait for orders: the register, still only one, is what holds the line.'),
            L('O gargalo mudou de lugar: escalar um serviço só ajuda até o próximo componente saturar. Meça e escale o gargalo real.', 'The bottleneck moved: scaling one service only helps until the next component saturates. Measure and scale the real bottleneck.'),
            'info',
            20,
          );
        }
        commonStats();
        w.stat('benches', L('Bancadas de chapa', 'Griddle stations'), `${benches.length}/4`);
        w.stat('rail', L('Comandas no trilho', 'Orders on the rail'), tickets.length, tickets.length >= 6 ? 'warn' : undefined);
      },
    };
  },
};

// ------------------------------------------------------------------ 2. availability zones
export const zonas: ScenarioDef = {
  id: 'zonas',
  group: 'escala',
  icon: '🏢',
  title: L('Três prédios, cada um com sua luz', 'Three buildings, each with its own power'),
  simulators: ['availability-zones'],
  concepts: ['Zonas de disponibilidade (AZ)', 'Domínio de falha', 'Multi-AZ', 'Health check e failover', 'Capacidade N+1', 'Dependência compartilhada'],
  size: { w: 16, h: 11 },
  modes: [
    {
      id: 'um-predio',
      label: L('Um prédio só', 'One building'),
      kitchen: L(
        'Três balcões completos lado a lado, mas todos no mesmo prédio, no mesmo quadro de luz e no mesmo cano de água. Se a luz cai, cai para todo mundo.',
        'Three complete counters side by side, but all in the same building, on the same fuse box and the same water pipe. If the power drops, it drops for everyone.',
      ),
      system: L(
        'Várias instâncias numa única zona de disponibilidade: redundância de processo, mas um único domínio de falha. Uma queda de energia, rede ou refrigeração derruba todas juntas.',
        'Several instances in a single availability zone: process redundancy, but one failure domain. A power, network or cooling failure takes them all down together.',
      ),
    },
    {
      id: 'predios-separados',
      label: L('Prédios separados', 'Separate buildings'),
      kitchen: L(
        'Três prédios separados por um jardim, cada um com seu quadro de luz e sua caixa d’água. Na calçada, o recepcionista mantém uma lousa com os prédios abertos e manda cada cliente para um prédio aceso. A carne de todos, porém, vem do mesmo frigorífico.',
        'Three buildings separated by a garden, each with its own fuse box and water tank. On the sidewalk the host keeps a chalkboard of open buildings and sends each customer to a lit one. All the meat, though, comes from the same supplier.',
      ),
      system: L(
        'Multi-AZ: zonas com energia, rede e refrigeração independentes, perto o bastante para baixa latência. O balanceador tira a zona doente da rotação. Atenção: dependências compartilhadas (o mesmo fornecedor, DNS, provedor de identidade, plano de controle) ainda acoplam as zonas.',
        'Multi-AZ: zones with independent power, network and cooling, close enough for low latency. The balancer pulls the sick zone out of rotation. Beware: shared dependencies (same supplier, DNS, identity provider, control plane) still couple the zones.',
      ),
    },
  ],
  actions: [
    { id: 'cut', icon: '⚡', label: L('Queda de energia no prédio A', 'Power cut in building A') },
    { id: 'restore', icon: '💡', label: L('Religar a energia', 'Restore the power') },
  ],
  build(w, mode) {
    const split = mode === 'predios-separados';
    const BX = [1, 6, 11];
    const NAMES = ['A', 'B', 'C'];
    const walkY = 7.8;
    const left = P(-0.6, walkY);
    const right = P(16.6, walkY);
    w.add({ kind: 'ground', x: 0, y: 0, w: 16, d: 7, style: 'grass' });
    w.add({ kind: 'ground', x: 0, y: 7, w: 16, d: 1.6, style: 'sidewalk' });
    w.add({ kind: 'ground', x: 0, y: 8.6, w: 16, d: 2.4, style: 'street' });
    const rooms: Prop[] = split
      ? BX.map((bx, i) =>
          w.add<Prop>({ kind: 'room', x: bx, y: 1, w: 4, d: 6, floor: 'checker', walls: 'nw', wall: '#e9dcc3', sign: L(`Prédio ${NAMES[i]}`, `Building ${NAMES[i]}`), windows: [], lights: true, zones: [{ x: bx, y: 1, w: 4, d: 3, floor: 'kitchen' }] }),
        )
      : [w.add<Prop>({ kind: 'room', x: 1, y: 1, w: 14, d: 6, floor: 'checker', walls: 'nw', wall: '#e9dcc3', sign: L('Prédio A · Hamburgueria', 'Building A · Burgers'), windows: [4.6, 9.6], lights: true, zones: [{ x: 1, y: 1, w: 14, d: 3, floor: 'kitchen' }] })];
    if (!split) {
      w.add({ kind: 'plant', x: 5, y: 5.4 });
      w.add({ kind: 'plant', x: 10, y: 5.4 });
      w.add({ kind: 'crate', x: 0.85, y: 4.9, s: 0.46, color: '#e8b931', label: L('Luz', 'Power') });
      w.add({ kind: 'crate', x: 0.85, y: 5.6, s: 0.46, color: '#6fa8dc', label: L('Água', 'Water') });
    } else {
      w.add({ kind: 'tree', x: 5, y: 2.5 });
      w.add({ kind: 'tree', x: 10, y: 4.2 });
      w.add({ kind: 'bench', x: 5, y: 5.6 });
    }
    let served = 0;
    let lost = 0;
    let moved = 0;
    let darkTime = 0;
    let cutDone = false;

    const exitVia = (k: { door: Vec; inside: Vec }) => (c: Actor) => {
      const side = c.x < 8 ? left : right;
      c.now(go(k.inside, P(k.door.x, walkY), side), run(() => (c.gone = true)));
    };

    const kitchens = BX.map((bx, i) => {
      counterRow(w, bx, 1, 4, 'x');
      const griddle = w.add<Prop>({ kind: 'griddle', x: bx, y: 1, w: 2, patties: [null, null] });
      const fryer = w.add<Prop>({ kind: 'fryer', x: bx + 2, y: 1 });
      counterRow(w, bx, 3.4, 4, 'x', 'red');
      const reg = w.add<Prop>({ kind: 'register', x: bx + 1, y: 3.4, z: 0.9, label: split ? NAMES[i] : String(i + 1) });
      const basket = w.add<Prop>({ kind: 'basket', x: bx + 3, y: 3.4, z: 0.9, items: 0, item: 'bag' });
      w.add({ kind: 'lamp', x: bx + 1.5, y: 4.4, color: '#e8b931' });
      w.add({ kind: 'floorMark', x: bx + 1.5, y: 6.4, w: 1, d: 0.6, style: 'mat' });
      if (split) {
        w.add({ kind: 'crate', x: bx - 0.15, y: 4.9, s: 0.44, color: '#e8b931', label: L(`Luz ${NAMES[i]}`, `Power ${NAMES[i]}`) });
        w.add({ kind: 'crate', x: bx - 0.15, y: 5.6, s: 0.44, color: '#6fa8dc', label: L(`Água ${NAMES[i]}`, `Water ${NAMES[i]}`) });
      }
      const cookSpot = P(bx + 1, 2.35);
      const cook = staff(w, 'cook', cookSpot);
      const cashier = staff(w, 'cashier', P(bx + 1.5, 2.95));
      const door = P(bx + 2, walkY);
      const inside = P(bx + 2, 6.6);
      const line = new Line([P(bx + 1.5, 4.85), P(bx + 1.5, 5.5), P(bx + 1.1, 6.35)], 0.6);
      const k = new MiniKitchen(w, {
        griddle,
        fryer,
        basket,
        reg,
        cook,
        cashier,
        line,
        cookSpot,
        pickBehind: P(bx + 3.5, 2.95),
        pickFront: P(bx + 3.5, 4.85),
        waitSpots: [P(bx + 3.3, 5.0), P(bx + 3.75, 5.6), P(bx + 3.25, 6.15), P(bx + 3.75, 6.6)],
        exit: exitVia({ door, inside }),
        onServed: () => served++,
      });
      return { k, name: split ? NAMES[i] : String(i + 1), door, inside, room: split ? rooms[i] : rooms[0] };
    });

    // sidewalk host and chalkboard
    const board = w.add<Prop>({ kind: 'chalk', x: 4.5, y: 7.05, face: 'x', len: 1.4, h: 0.72, z: 0.4, standing: true, title: L('Hoje', 'Today'), lines: [] });
    const host = staff(w, 'host', P(6.1, 7.4));
    host.data.name = L('Recepcionista', 'Host');
    const askSpot = P(6.1, 8.15);
    // shared supplier
    w.add({ kind: 'truck', x: 9.4, y: 9.7, w: 3, d: 1.1, name: L('Frigorífico Boi Bom', 'Boi Bom Meats'), stock: 3 });
    const driver = staff(w, 'stock', P(8.3, 9.6));
    driver.data.name = L('Entregador do frigorífico', 'Meat supplier driver');
    let nextDrop = 0;

    const pickKitchen = () => {
      const open = kitchens.filter((x) => x.k.on);
      if (!open.length) return null;
      return open.reduce((a, b) => (b.k.load < a.k.load ? b : a));
    };

    const arrive = (c: Actor) =>
      c.then(
        go(P(askSpot.x + w.between(-0.3, 0.3), askSpot.y + w.between(-0.1, 0.15))),
        until(() => !host.data.busy),
        run(() => (host.data.busy = true)),
        wait(0.45, 'talk'),
        run(() => {
          host.data.busy = false;
          route(c);
        }),
      );

    const route = (c: Actor) => {
      const best = pickKitchen();
      const away = c.x < 8 ? right : left;
      if (!best || best.k.load >= 8) {
        host.say(best ? L('Está lotado, desculpe!', 'We’re full, sorry!') : L('Sem luz, estamos fechados!', 'No power, we’re closed!'), 1.6);
        c.think('😞', 2);
        lost++;
        if (!best) {
          w.narrate(
            'closed',
            L('Clientes chegam, veem tudo apagado e vão embora. Não há nenhum balcão funcionando.', 'Customers arrive, see everything dark and walk away. No counter is working.'),
            L('Indisponibilidade total: todas as instâncias estavam no mesmo domínio de falha.', 'Total outage: every instance lived in the same failure domain.'),
            'bad',
            12,
          );
        }
        c.now(go(away), run(() => (c.gone = true)));
        return;
      }
      host.face(best.door).pose = 'point';
      host.say(split ? L(`Prédio ${best.name}, por favor!`, `Building ${best.name}, please!`) : L(`Balcão ${best.name}, por favor!`, `Counter ${best.name}, please!`), 1.3);
      if (split && !kitchens[0].k.on) {
        w.narrate(
          'failover',
          L(`A lousa da calçada marca o prédio A como apagado. O recepcionista manda todo mundo para os prédios B e C, e quem chega nem percebe a falta de luz.`, `The sidewalk board marks building A as dark. The host sends everyone to buildings B and C, and newcomers never notice the outage.`),
          L('Failover entre zonas: o balanceador detecta a zona doente (health check) e redistribui o tráfego entre as zonas saudáveis.', 'Cross-zone failover: the balancer detects the sick zone (health check) and spreads traffic over the healthy zones.'),
          'good',
          16,
        );
      }
      c.then(
        go(P(best.door.x, walkY), best.inside),
        run(() => {
          if (!best.k.on) {
            reroute(c, best);
            return;
          }
          best.k.o.line.join(c);
        }),
        until(() => !!c.data.ordered),
      );
    };

    const reroute = (c: Actor, from: (typeof kitchens)[number]) => {
      c.data.ordered = false;
      c.data.atReg = false;
      c.data.waited = 0;
      c.pose = undefined;
      c.think('💡', 2);
      c.now(go(from.inside, P(from.door.x, walkY)));
      arrive(c);
    };

    const spawn = () => {
      const side = w.chance(0.5) ? left : right;
      const c = w.spawn('customer', customerLook(w), P(side.x, side.y + w.between(-0.2, 0.2)), 1.9 + w.random() * 0.5);
      c.data.t0 = w.t;
      arrive(c);
    };

    const cut = () => {
      if (cutDone) return;
      cutDone = true;
      const victims = split ? [kitchens[0]] : kitchens;
      const people: Actor[] = [];
      for (const v of victims) {
        people.push(...v.k.powerOff());
        v.room.lights = false;
        v.k.o.griddle.hot = false;
      }
      if (split) {
        for (const c of people) {
          if (c.data.ordered) moved++;
          reroute(c, kitchens[0]);
        }
        host.say(L('O prédio A apagou! Vamos para o B ou o C.', 'Building A went dark! Let’s go to B or C.'), 2.2);
        w.narrate(
          'cut-split',
          L(`Caiu a energia do prédio A: chapa fria, equipe de mãos para o alto. ${people.length} clientes saíram de lá e voltaram à calçada para serem mandados ao prédio vizinho.`, `Building A lost power: cold griddle, staff with hands up. ${people.length} customers walked out and went back to the sidewalk to be sent next door.`),
          L('Falha de uma zona inteira. Requisições em andamento nela falham e precisam ser refeitas em outra zona (idealmente de forma idempotente).', 'A whole zone fails. In-flight requests there fail and must be redone in another zone (ideally idempotently).'),
          'warn',
          2,
        );
      } else {
        for (const c of people) {
          c.think('😞', 2);
          lost++;
          const k = kitchens.find((x) => Math.abs(x.door.x - c.x) < 2.6) ?? kitchens[1];
          exitVia(k)(c);
        }
        w.narrate(
          'cut-one',
          L('Caiu a energia do prédio! As três chapas esfriaram ao mesmo tempo, os três caixas apagaram e a equipe inteira ficou de mãos para o alto.', 'The building lost power! All three griddles went cold at once, the three registers went dark and the whole staff stands with hands up.'),
          L('Três instâncias redundantes, mas na mesma zona: um único evento físico derrubou todas. Redundância só protege se os domínios de falha forem independentes.', 'Three redundant instances, but in the same zone: one physical event took them all down. Redundancy only protects if failure domains are independent.'),
          'bad',
          2,
        );
      }
    };

    const restore = () => {
      if (!cutDone) return;
      cutDone = false;
      for (const x of kitchens) {
        if (!x.k.on) x.k.powerOn();
        x.room.lights = true;
      }
      w.narrate(
        'restore',
        L('A energia voltou. As chapas esquentam de novo e o recepcionista apaga o aviso da lousa.', 'Power is back. The griddles heat up again and the host wipes the notice off the board.'),
        L('A zona volta a passar no health check e retorna à rotação do balanceador.', 'The zone passes its health check again and rejoins the balancer rotation.'),
        'good',
        2,
      );
    };

    w.narrate(
      'intro',
      split
        ? L('Três prédios independentes, cada um com seu quadro de luz e sua caixa d’água. O recepcionista na calçada distribui os clientes entre eles.', 'Three independent buildings, each with its own fuse box and water tank. The host on the sidewalk spreads customers between them.')
        : L('Um prédio com três balcões completos. Tudo ligado no mesmo quadro de luz.', 'One building with three complete counters. Everything wired to the same fuse box.'),
      split
        ? L('Cada prédio é uma zona de disponibilidade: um domínio de falha isolado dos outros.', 'Each building is an availability zone: a failure domain isolated from the others.')
        : L('Três instâncias, uma zona: redundância contra falha de processo, não contra falha do local.', 'Three instances, one zone: redundancy against process failure, not against site failure.'),
    );

    return {
      act(id) {
        if (id === 'cut') cut();
        if (id === 'restore') restore();
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 0.95); n > 0; n--) spawn();
        if (host.pose === 'point' && !host.bubble) host.pose = undefined;
        for (const x of kitchens) {
          x.k.tick(dt);
          impatient(w, x.k.o.line, dt, 24, (c) => {
            lost++;
            exitVia(x)(c);
          });
        }
        if (cutDone) darkTime += dt;
        // sidewalk chalkboard
        board.lines = split
          ? [kitchens.map((x) => `${x.name} ${x.k.on ? '✓' : '✗'}`).join(' · '), kitchens[0].k.on ? { t: L('Todos abertos', 'All open'), c: '#bfe3b4' } : { t: L('A: sem luz', 'A: no power'), c: '#ff9a7a' }]
          : [cutDone ? { t: L('Sem luz', 'No power'), c: '#ff9a7a' } : { t: L('Aberto', 'Open'), c: '#bfe3b4' }];
        // the meat supplier serves every building
        if (!driver.busy && w.t >= nextDrop) {
          const x = kitchens[Math.floor(w.t / 7) % 3];
          nextDrop = w.t + 14;
          driver.then(
            run(() => driver.hold('box', '#c9a36a')),
            go(P(8.3, walkY), P(x.door.x, walkY), x.inside),
            wait(0.6, 'work'),
            run(() => driver.drop()),
            go(P(x.door.x, walkY), P(8.3, walkY), P(8.3, 9.6)),
          );
          if (w.t > 8) {
            w.narrate(
              'supplier',
              L('O caminhão do frigorífico Boi Bom abastece os três prédios. Luz e água são separadas, mas a carne de todos vem do mesmo lugar.', 'The Boi Bom meat truck supplies all three buildings. Power and water are separate, but everybody’s meat comes from the same place.'),
              L('Dependência compartilhada: se o fornecedor comum falhar (DNS, autenticação, região de controle, um serviço de terceiros), todas as zonas caem juntas. Isolamento real exige olhar todas as dependências.', 'Shared dependency: if the common supplier fails (DNS, authentication, control region, a third-party service), all zones fall together. Real isolation means checking every dependency.'),
              'info',
              45,
            );
          }
        }
        if (split && cutDone && kitchens[1].k.load + kitchens[2].k.load >= 12) {
          w.narrate(
            'n-plus-one',
            L('Os prédios B e C estão recebendo a clientela do A e as filas engrossaram.', 'Buildings B and C are absorbing building A’s customers and their lines grew.'),
            L('Capacidade N+1: cada zona precisa de folga para absorver a carga de uma zona perdida; sem isso o failover vira sobrecarga.', 'N+1 capacity: each zone needs headroom to absorb a lost zone’s load; otherwise failover becomes overload.'),
            'warn',
            18,
          );
        }
        const lit = kitchens.filter((x) => x.k.on).length;
        w.stat('served', L('Clientes atendidos', 'Customers served'), served, 'good');
        w.stat('lost', L('Clientes mandados embora', 'Customers turned away'), lost, lost ? 'bad' : undefined);
        if (split) w.stat('moved', L('Pedidos refeitos no prédio vizinho', 'Orders redone next door'), moved, moved ? 'warn' : undefined);
        w.stat('lit', split ? L('Prédios com luz', 'Buildings with power') : L('Balcões com luz', 'Counters with power'), `${lit}/3`, lit === 3 ? 'good' : lit ? 'warn' : 'bad');
        w.stat('dark', L('Tempo no escuro', 'Time in the dark'), secs(darkTime), darkTime ? 'warn' : undefined);
      },
    };
  },
};

// ------------------------------------------------------------------ 3. chaos engineering
export const caos: ScenarioDef = {
  id: 'caos',
  group: 'escala',
  icon: '🧯',
  title: L('O treino da fritadeira quebrada', 'The broken-fryer drill'),
  simulators: ['chaos'],
  concepts: ['Chaos Engineering', 'Hipótese de estado estável', 'Condição de parada (abort)', 'Raio de impacto (blast radius)', 'Fallback / degradação graciosa', 'Runbook', 'MTTR'],
  size: { w: 15, h: 11 },
  modes: [
    {
      id: 'sem-treino',
      label: L('Sem treino', 'No drill'),
      kitchen: L(
        'A cozinha nunca ensaiou o que fazer se a fritadeira quebrar. Existe um forno no fundo que daria para assar batata rústica, mas ninguém lembra disso no meio do movimento.',
        'The kitchen never rehearsed what to do if the fryer breaks. There is an oven at the back that could bake rustic potatoes, but nobody remembers it in the middle of the rush.',
      ),
      system: L(
        'Sem experimentos de caos, o primeiro teste do plano B é o incidente real: o fallback existe no papel, mas ninguém sabe usá-lo e o tempo de recuperação (MTTR) explode.',
        'Without chaos experiments, the first test of plan B is the real incident: the fallback exists on paper, but nobody knows how to use it and recovery time (MTTR) explodes.',
      ),
    },
    {
      id: 'treino-planejado',
      label: L('Treino planejado', 'Planned drill'),
      kitchen: L(
        'Na hora calma o gerente escreve na lousa uma hipótese e a condição de parada, põe um cone de “fora de serviço” na fritadeira de propósito, a equipe pratica a rota até o forno e ele mede a espera dos clientes antes de religar tudo.',
        'During a calm hour the manager writes a hypothesis and a stop condition on the chalkboard, puts an “out of order” cone on the fryer on purpose, the staff practises the route to the oven, and he measures customer waiting time before switching everything back.',
      ),
      system: L(
        'Chaos engineering: hipótese sobre o estado estável, falha injetada de forma controlada, raio de impacto pequeno, métrica observada e condição de parada. O objetivo é validar o fallback antes que a falha real aconteça.',
        'Chaos engineering: a steady-state hypothesis, a controlled injected failure, small blast radius, an observed metric and a stop condition. The goal is to validate the fallback before the real failure happens.',
      ),
    },
  ],
  actions: [
    { id: 'drill', icon: '🦺', label: L('Iniciar treino: desligar a fritadeira', 'Start drill: switch off the fryer'), modes: ['treino-planejado'] },
    { id: 'break', icon: '💥', label: L('Fritadeira quebra de verdade', 'Fryer really breaks') },
  ],
  build(w, mode) {
    const drillMode = mode === 'treino-planejado';
    const s = shop(w, { room: { x: 1, y: 1, w: 13, d: 7 }, windows: [1.4] });
    s.roomProp.zones = [{ x: 1, y: 1, w: 13, d: 3, floor: 'kitchen' }];
    counterRow(w, 2, 1, 11, 'x');
    const g = w.add<Prop>({ kind: 'griddle', x: 2, y: 1, w: 2, patties: [null, null, null, null] });
    w.add({ kind: 'board', x: 4, y: 1, z: 0.9 });
    const rail = w.add<Prop>({ kind: 'rail', x: 2, y: 1, w: 4, z: 1.62, tickets: [] as Ticket[], max: 8 });
    const fryer = w.add<Prop>({ kind: 'fryer', x: 7, y: 1 });
    const oven = w.add<Prop>({ kind: 'oven', x: 11, y: 1, loaves: 0 });
    w.add({ kind: 'sign', x: 2.3, y: 1, z: 2.02, len: 1.4, text: L('Chapa', 'Griddle') });
    w.add({ kind: 'sign', x: 6.8, y: 1, z: 2.02, len: 1.4, text: L('Fritura', 'Fryer') });
    w.add({ kind: 'sign', x: 10.8, y: 1, z: 2.02, len: 1.4, text: L('Forno', 'Oven') });
    const outSign = w.add<Prop>({ kind: 'sign', x: 6.9, y: 1, z: 1.12, len: 1.2, h: 0.3, color: '#e8b931', ink: '#2b2b30', hang: false, size: 7, up: false, text: L('Fora de serviço', 'Out of order') });
    const cone = w.add<Prop>({ kind: 'cone', x: 6.55, y: 1.7, hidden: true });
    const tape = w.add<Prop>({ kind: 'floorMark', x: 7.5, y: 2.8, w: 4, d: 0.1, style: 'tape', color: '#e8b931', hidden: true });
    const chalk = w.add<Prop>({ kind: 'chalk', x: 12, y: 1, face: 'x', len: 1.9, h: 1.05, z: 1.15, title: drillMode ? L('Treino de hoje', 'Today’s drill') : L('Avisos', 'Notices'), lines: drillMode ? [L('Plano B: forno', 'Plan B: oven')] : [L('Combo do dia', 'Combo of the day'), L('Plano B: ???', 'Plan B: ???')] });
    counterRow(w, 2, 3.6, 11, 'x', 'red');
    const reg = w.add<Prop>({ kind: 'register', x: 3, y: 3.6, z: 0.9 });
    const burgerBasket = w.add<Prop>({ kind: 'basket', x: 8, y: 3.6, z: 0.9, items: 0, item: 'burger' });
    const friesBasket = w.add<Prop>({ kind: 'basket', x: 9, y: 3.6, z: 0.9, items: 0, item: 'fries' });
    w.add({ kind: 'sign', x: 8.2, y: 3.6, z: 1.8, len: 1.6, text: L('Retirada', 'Pick-up') });
    w.add({ kind: 'plant', x: 13, y: 7 });
    w.add({ kind: 'lamp', x: 9.5, y: 5.6 });
    const cook = staff(w, 'cook', P(3, 2.45));
    const fg = staff(w, 'fryer', P(7.5, 2.45));
    fg.data.name = L('Fritador', 'Fry cook');
    const cashier = staff(w, 'cashier', P(3.5, 3.15));
    const manager = staff(w, 'manager', P(13.5, 2.6));
    manager.data.name = L('Gerente', 'Manager');
    manager.hold('clipboard');
    const at = { grill: P(3, 2.45), fry: P(7.5, 2.45), oven: P(11.5, 2.45), burger: P(8.5, 3.15), fries: P(9.5, 3.15), chalk: P(12.9, 2.45), boss: P(13.5, 2.6), watch: P(13.3, 5.0) };
    const line = new Line([P(3.5, 5.05), P(3.5, 6.4), P(6.4, 6.4), P(6.4, 7.4)], 0.66);
    const tickets = rail.tickets as Ticket[];
    let burgers = 0;
    let fries = 0;
    let needF = 0;
    let regC: Actor | null = null;
    let regLeft = 0;
    let orderNo = 0;
    let lost = 0;
    // failure / drill state
    let broken = false;
    let everBroken = false;
    let fixAt = 0;
    let chaosUntil = 0;
    let trained = false;
    let drill: 'idle' | 'wait-calm' | 'prep' | 'run' | 'restore' = 'idle';
    let drillOn = false;
    let drillStart = 0;
    let drillWaits: number[] = [];
    let drillBatches = 0;
    let drills = 0;
    let scramble = 0;
    let lastOvenBeat = -99;

    const pickup = new Pickup(w, {
      spots: grid(8, 5.3, 6, 3, 0.8, 0.8),
      counter: P(8.9, 5.05),
      exit: (c) => s.out(c),
      limit: 34,
      take: () => {
        if (burgers > 0 && fries > 0) {
          burgers--;
          fries--;
          return true;
        }
        return false;
      },
      onPick: (c) => {
        if (drillOn) drillWaits.push(w.t - c.data.t0);
      },
    });

    const routeKnown = () => drillOn || (broken && (trained || w.t >= chaosUntil));
    const fryerUsable = () => !broken && !drillOn;

    const enter = () => {
      const c = s.customer();
      c.data.t0 = w.t;
      if (line.length >= 9) {
        const far = c.x < s.door.x ? s.right : s.left;
        lost++;
        c.then(go(s.door), run(() => c.think('😩', 2)), go(far), run(() => (c.gone = true)));
        return;
      }
      c.then(go(s.door, s.inside), run(() => line.join(c)), until(() => !!c.data.ordered));
    };

    const planCook = () => {
      const sl = g.patties as (Patty | null)[];
      const done = sl.map((p, k) => (p && p.c >= DONE ? k : -1)).filter((k) => k >= 0);
      if (done.length) {
        let n = 0;
        cook.then(
          wait(0.3, 'work'),
          run(() => {
            for (const k of done) if (sl[k]) {
              sl[k] = null;
              n++;
            }
            if (!n) {
              cook.now();
              return;
            }
            cook.hold('meat', pattyColor(0.9));
          }),
          go(P(3.2, 3.0), at.burger),
          wait(0.2),
          run(() => {
            cook.drop();
            burgers += n;
          }),
          go(P(3.2, 3.0), at.grill),
        );
        return;
      }
      if (tickets.length && freeSlot(sl) >= 0) {
        cook.then(
          run(() => {
            tickets.shift();
            cook.hold('ticket');
          }),
          wait(0.7, 'work'),
          run(() => {
            const k = freeSlot(sl);
            if (k >= 0) sl[k] = { c: 0 };
            cook.drop();
          }),
        );
        return;
      }
      cook.then(wait(0.3));
    };

    const planFryer = () => {
      if (needF <= 0) {
        fg.then(go(at.fry), wait(0.3));
        return;
      }
      if (fryerUsable()) {
        fg.then(
          go(at.fry),
          run(() => (fryer.busy = true)),
          wait(2.6, 'work'),
          run(() => {
            fryer.busy = false;
            fg.data.n = Math.min(2, needF);
            needF -= fg.data.n;
            fg.hold('fries');
          }),
          go(at.fries),
          wait(0.2),
          run(() => {
            fg.drop();
            fries += fg.data.n;
          }),
          go(at.fry),
        );
        return;
      }
      if (routeKnown()) {
        fg.then(
          go(P(fg.x, 2.85), P(11.5, 2.85), at.oven),
          run(() => (oven.loaves = 3)),
          wait(5, 'work'),
          run(() => {
            oven.loaves = 0;
            fg.data.n = Math.min(3, needF);
            needF -= fg.data.n;
            fg.hold('fries', '#c98d3a');
            if (drillOn) drillBatches++;
            if (w.t - lastOvenBeat > 25) {
              lastOvenBeat = w.t;
              w.narrate(
                'oven-route',
                drillOn
                  ? L('A equipe pratica a rota reserva: batata rústica no forno. Sai mais devagar, mas os pedidos continuam saindo.', 'The staff practises the backup route: rustic potatoes in the oven. Slower, but orders keep going out.')
                  : L('Batata rústica saindo do forno: a rota reserva está funcionando.', 'Rustic potatoes coming out of the oven: the backup route is working.'),
                L('Fallback / degradação graciosa: o serviço continua com qualidade ou velocidade reduzida em vez de parar.', 'Fallback / graceful degradation: the service keeps going at reduced quality or speed instead of stopping.'),
                'good',
                10,
              );
            }
          }),
          go(P(11.5, 2.85), at.fries),
          wait(0.2),
          run(() => {
            fg.drop();
            fries += fg.data.n;
          }),
        );
        return;
      }
      // nobody knows what to do
      fg.then(
        run(() => {
          fg.pose = 'panic';
          fg.think(w.pick(['😱', '❓', '🔥']), 1.4);
        }),
        wait(1.1),
        run(() => (fg.pose = undefined)),
        go(P(w.between(5.5, 10), w.between(2.3, 2.9))),
        wait(0.3),
      );
    };

    const showDrillProps = (on: boolean) => {
      cone.hidden = !on;
      outSign.up = on;
    };

    const beginDrill = () => {
      drill = 'prep';
      manager.now(
        go(at.chalk),
        run(() => manager.hold('chalk')),
        wait(1.2, 'work'),
        run(() => {
          chalk.title = L('Treino: sem fritadeira', 'Drill: no fryer');
          chalk.lines = [L('Hipótese: espera < 45 s', 'Hypothesis: wait < 45 s'), L('Parar se fila > 6', 'Stop if line > 6'), L('Rota: forno', 'Route: oven')];
          w.puff('chalk', P(12.9, 1.2), 1.6, 6);
        }),
        wait(1.0, 'work'),
        run(() => manager.hold('clipboard')),
        go(P(8.2, 2.65)),
        wait(0.6, 'work'),
        run(() => {
          showDrillProps(true);
          drillOn = true;
          drillStart = w.t;
          drillWaits = [];
          drillBatches = 0;
          drill = 'run';
          fryer.cold = true;
          fryer.busy = false;
          manager.say(L('Treino! A fritadeira está fora. Batata no forno!', 'Drill! The fryer is out. Potatoes in the oven!'), 2.4);
          w.narrate(
            'drill-start',
            L('Hora calma: o gerente escreveu na lousa a hipótese (“sem fritadeira, a espera fica abaixo de 45 s”) e a condição de parada, e pôs o cone de “fora de serviço” na fritadeira de propósito.', 'Calm hour: the manager wrote the hypothesis (“without the fryer, waiting stays under 45 s”) and the stop condition on the board, and put the “out of order” cone on the fryer on purpose.'),
            L('Experimento de caos: hipótese sobre o estado estável, falha injetada de forma controlada, em horário de baixo risco e com raio de impacto limitado.', 'Chaos experiment: a steady-state hypothesis and a controlled injected failure, at a low-risk time with a limited blast radius.'),
            'info',
            2,
          );
        }),
        go(P(12.9, 2.9), P(13.5, 4.5), at.watch),
        run(() => manager.face(P(9, 5))),
      );
    };

    const endDrill = (aborted: boolean) => {
      if (drill !== 'run') return;
      drill = 'restore';
      const measured = avgOf(drillWaits);
      manager.now(
        go(P(13.5, 4.5), P(12.9, 2.9), P(8.2, 2.65)),
        wait(0.5, 'work'),
        run(() => {
          showDrillProps(false);
          drillOn = false;
          if (!broken) fryer.cold = false;
        }),
        go(at.chalk),
        run(() => manager.hold('chalk')),
        wait(1.0, 'work'),
        run(() => {
          drills++;
          trained = trained || drillBatches > 0;
          tape.hidden = !trained;
          chalk.lines = [
            L(`Espera medida: ${Math.round(measured)} s`, `Measured wait: ${Math.round(measured)} s`),
            aborted ? { t: L('Parado: fila > 6', 'Stopped: line > 6'), c: '#ff9a7a' } : measured < 45 ? { t: L('Hipótese ✓', 'Hypothesis ✓'), c: '#bfe3b4' } : { t: L('Hipótese ✗', 'Hypothesis ✗'), c: '#ff9a7a' },
            L('Rota do forno: treinada', 'Oven route: practised'),
          ];
          manager.hold('clipboard');
          drill = 'idle';
          w.narrate(
            'drill-end',
            L(`Treino encerrado: o gerente religou a fritadeira e anotou na lousa a espera medida (${Math.round(measured)} s). A rota até o forno ficou marcada com fita amarela no chão.`, `Drill over: the manager switched the fryer back on and wrote the measured wait (${Math.round(measured)} s) on the board. The route to the oven is now marked with yellow tape on the floor.`),
            L('Fim do experimento: restaura-se o sistema, compara-se a métrica com a hipótese e registra-se o aprendizado (runbook atualizado).', 'End of experiment: restore the system, compare the metric with the hypothesis and record the learning (updated runbook).'),
            'good',
            2,
          );
        }),
        go(at.boss),
      );
      if (aborted) {
        w.narrate(
          'drill-abort',
          L('A fila passou de 6 pessoas: a condição de parada escrita na lousa foi atingida e o gerente encerrou o treino na hora.', 'The line went past 6 people: the stop condition written on the board was hit and the manager ended the drill at once.'),
          L('Condição de parada (abort): se o indicador de saúde passa do limite, o experimento é revertido imediatamente — o caos nunca pode virar incidente.', 'Stop condition (abort): if the health indicator crosses the limit, the experiment is rolled back immediately — chaos must never become an incident.'),
          'warn',
          2,
        );
      }
    };

    const startDrill = () => {
      if (drill !== 'idle' || broken) return;
      if (line.length > 3 || w.rush >= 2) {
        drill = 'wait-calm';
        manager.say(L('Agora não: vamos esperar o movimento acalmar.', 'Not now: let’s wait for the rush to calm down.'), 2.2);
        chalk.lines = [L('Treino marcado', 'Drill scheduled'), L('Esperando hora calma', 'Waiting for a calm hour')];
        w.narrate(
          'drill-wait',
          L('O gerente quer treinar, mas a lanchonete está cheia. Ele adia: treino é na hora calma.', 'The manager wants to drill, but the place is packed. He postpones: drills happen in calm hours.'),
          L('Experimentos de caos começam em janelas de baixo risco; só depois de ganhar confiança se testa sob carga real.', 'Chaos experiments start in low-risk windows; only after gaining confidence do you test under real load.'),
          'info',
          10,
        );
        return;
      }
      beginDrill();
    };

    const breakFryer = () => {
      if (broken) return;
      broken = true;
      everBroken = true;
      fixAt = w.t + 28;
      const midDrill = drill === 'run' || drill === 'prep';
      if (midDrill) {
        trained = true;
        tape.hidden = false;
        drill = 'idle';
        drillOn = false;
        showDrillProps(false);
        manager.now(go(at.boss)).hold('clipboard');
      }
      fryer.cold = true;
      fryer.busy = false;
      outSign.up = true;
      w.puff('spark', P(7.5, 1.5), 1.0, 14, 0.4);
      w.puff('smoke', P(7.5, 1.5), 1.0, 4, 0.2);
      if (trained) {
        chaosUntil = w.t;
        fg.say(L('Plano B, igual ao treino: forno!', 'Plan B, just like the drill: oven!'), 2.4);
        w.narrate(
          'break-trained',
          L('A fritadeira quebrou de verdade, no meio do movimento — e o fritador foi direto para o forno pela fita amarela, igual ao treino. Quase ninguém percebeu.', 'The fryer really broke, mid-rush — and the fry cook went straight to the oven along the yellow tape, just like the drill. Almost nobody noticed.'),
          L('Resiliência praticada: o fallback já foi exercitado, então a recuperação é imediata. É o objetivo do chaos engineering: transformar incidentes em rotina.', 'Practised resilience: the fallback has been exercised, so recovery is immediate. That is the goal of chaos engineering: turning incidents into routine.'),
          'good',
          2,
        );
      } else {
        chaosUntil = w.t + 13;
        fg.now().say(L('Socorro! A fritadeira!', 'Help! The fryer!'), 2);
        w.narrate(
          'break-chaos',
          L('A fritadeira quebrou de verdade no meio do movimento! O fritador corre de um lado para o outro, o gerente não sabe o que fazer e as comandas de batata se acumulam.', 'The fryer really broke mid-rush! The fry cook runs back and forth, the manager has no idea what to do and the fries orders pile up.'),
          L('Falha real sem preparo: ninguém conhece o fallback, o diagnóstico é improvisado e o tempo de recuperação (MTTR) é dominado por descobrir o que fazer.', 'Real failure without preparation: nobody knows the fallback, diagnosis is improvised and recovery time (MTTR) is dominated by figuring out what to do.'),
          'bad',
          2,
        );
      }
    };

    w.narrate(
      'intro',
      drillMode
        ? L('Cozinha com chapa, fritadeira e um forno no fundo. O gerente tem uma lousa e uma prancheta: aqui se treina o plano B antes de precisar dele.', 'Kitchen with a griddle, a fryer and an oven at the back. The manager has a chalkboard and a clipboard: here plan B is rehearsed before it is needed.')
        : L('Cozinha com chapa, fritadeira e um forno no fundo. Ninguém nunca ensaiou o que fazer se a fritadeira parar.', 'Kitchen with a griddle, a fryer and an oven at the back. Nobody ever rehearsed what to do if the fryer stops.'),
      L('Todo sistema tem dependências que vão falhar; a pergunta é se a equipe já viu essa falha antes.', 'Every system has dependencies that will fail; the question is whether the team has seen that failure before.'),
    );

    return {
      act(id) {
        if (id === 'drill') startDrill();
        if (id === 'break') breakFryer();
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 0.8); n > 0; n--) enter();
        if (drillMode && w.t > 4 && drills === 0 && drill === 'idle' && !everBroken) startDrill();
        if (!drillMode && !everBroken && w.t > 24) breakFryer();
        if (drill === 'wait-calm' && line.length <= 3 && w.rush < 2) beginDrill();
        if (drill === 'run') {
          if (line.length > 6) endDrill(true);
          else if (w.t - drillStart > 18) endDrill(false);
          else if (w.chance(dt * 0.6)) manager.think('⏱️', 1.2);
        }
        // register
        reg.busy = !!regC;
        if (!regC) {
          const c = line.frontReady();
          if (c) {
            regC = c;
            c.data.atReg = true;
            regLeft = w.between(1.6, 2.2);
            cashier.pose = 'work';
          }
        } else {
          regLeft -= dt;
          if (regLeft <= 0) {
            const c = regC;
            regC = null;
            cashier.pose = undefined;
            line.leave(c);
            tickets.push({ n: ++orderNo % 100 });
            needF++;
            pickup.add(c);
          }
        }
        sizzle(w, g, dt, 0.13);
        if (!cook.busy) planCook();
        if (!fg.busy) planFryer();
        if (broken) {
          if (w.chance(dt * 2.5)) w.puff('spark', P(7.5, 1.5), 1.0, 2, 0.3);
          if (w.chance(dt * 1.2)) w.puff('smoke', P(7.5, 1.5), 1.0, 1, 0.2);
          if (!routeKnown()) {
            scramble += dt;
            if (!manager.busy) {
              manager.then(
                run(() => {
                  manager.pose = 'panic';
                  manager.say(w.pick([L('Alguém sabe consertar isso?', 'Does anyone know how to fix this?'), L('Liga pro técnico!', 'Call the repair guy!'), L('E agora, sem batata?', 'What now, no fries?')]), 1.6);
                }),
                wait(1.0),
                run(() => (manager.pose = undefined)),
                go(P(w.between(8, 12.5), w.between(2.4, 2.9))),
                wait(0.4),
              );
            }
          } else if (!trained && chaosUntil > 0 && w.t >= chaosUntil && !manager.data.remembered) {
            manager.data.remembered = true;
            manager.now(
              run(() => {
                manager.pose = 'point';
                manager.say(L('O forno! Façam batata rústica no forno!', 'The oven! Make rustic potatoes in the oven!'), 2.4);
              }),
              wait(1.4),
              run(() => (manager.pose = undefined)),
              go(at.boss),
            );
            w.narrate(
              'chaos-late',
              L(`Depois de ${Math.round(scramble)} segundos de correria, alguém finalmente lembrou do forno.`, `After ${Math.round(scramble)} seconds of scrambling, someone finally remembered the oven.`),
              L('Sem runbook testado, a mitigação depende de alguém se lembrar sob pressão: lenta e imprevisível.', 'Without a tested runbook, mitigation depends on someone remembering under pressure: slow and unpredictable.'),
              'warn',
              2,
            );
          }
          if (w.t >= fixAt) {
            broken = false;
            manager.data.remembered = false;
            fryer.cold = drillOn;
            outSign.up = drillOn;
            fg.say(L('A fritadeira voltou!', 'The fryer is back!'), 1.6);
            w.narrate(
              'fixed',
              L('O técnico trocou a resistência e a fritadeira voltou a borbulhar.', 'The repair guy replaced the heating element and the fryer is bubbling again.'),
              L('Recuperação completa do componente; o fallback é desligado e o tráfego volta ao caminho principal.', 'Component fully recovered; the fallback is switched off and traffic returns to the main path.'),
              'good',
              2,
            );
          }
        }
        if (!broken && !drillOn) fryer.cold = false;
        pickup.tick(dt);
        burgerBasket.items = burgers;
        friesBasket.items = fries;
        impatient(w, line, dt, 26, (c) => {
          lost++;
          s.out(c);
        });
        if (needF >= 6 && !fryerUsable()) {
          w.narrate(
            'no-fries',
            L(`${needF} pedidos esperando batata. Os hambúrgueres estão prontos na retirada, mas sozinhos não saem.`, `${needF} orders waiting for fries. The burgers are ready at the pick-up, but they can’t go out alone.`),
            L('Uma dependência fora para a requisição inteira: o pedido só fica completo quando todas as partes respondem.', 'One dependency down stalls the whole request: the order is only complete when every part responds.'),
            'warn',
            14,
          );
        }
        w.stat('served', L('Clientes atendidos', 'Customers served'), pickup.served, 'good');
        w.stat('wait', L('Espera média', 'Average wait'), secs(pickup.avg), pickup.avg > 45 ? 'bad' : pickup.avg > 30 ? 'warn' : 'good');
        w.stat('fries', L('Pedidos esperando batata', 'Orders waiting for fries'), needF, needF >= 6 ? 'warn' : undefined);
        w.stat('scramble', L('Tempo perdido na correria', 'Time lost scrambling'), secs(scramble), scramble ? 'bad' : undefined);
        w.stat('lost', L('Desistiram', 'Gave up'), lost + pickup.gaveUp, lost + pickup.gaveUp ? 'bad' : undefined);
        if (drillMode) w.stat('drills', L('Treinos feitos', 'Drills done'), drills, drills ? 'good' : undefined);
      },
    };
  },
};

// ------------------------------------------------------------------ 4. canary and blue-green
export const implantacao: ScenarioDef = {
  id: 'implantacao',
  group: 'escala',
  icon: '🚩',
  title: L('Receita nova: palitinho e cozinha reserva', 'New recipe: toothpick flag and a spare kitchen'),
  simulators: ['canary-deployment', 'blue-green'],
  concepts: ['Canary deployment', 'Rollout progressivo', 'Rollback', 'Blue-green deployment', 'Troca de tráfego', 'Connection draining', 'Smoke test'],
  size: { w: 16, h: 12 },
  modes: [
    {
      id: 'canario',
      label: L('Palitinho 🚩 (1 em 10)', 'Toothpick flag 🚩 (1 in 10)'),
      kitchen: L(
        'A receita nova sai para só 1 em cada 10 clientes, marcada com um palitinho de bandeira 🚩 no lanche. O gerente risca na lousa as caras felizes e os pratos devolvidos de cada receita.',
        'The new recipe goes to only 1 in 10 customers, marked with a little toothpick flag 🚩 on the burger. The manager tallies happy faces and returned plates for each recipe on the chalkboard.',
      ),
      system: L(
        'Canary deployment: uma fração pequena do tráfego recebe a versão nova; as métricas do canário são comparadas com a versão estável. Se piorarem, reverte-se (rollback) com impacto mínimo; se estiverem boas, aumenta-se a fatia.',
        'Canary deployment: a small slice of traffic gets the new version; canary metrics are compared against the stable one. If they worsen, roll back with minimal impact; if healthy, widen the slice.',
      ),
    },
    {
      id: 'azul-verde',
      label: L('Cozinha azul e verde', 'Blue and green kitchens'),
      kitchen: L(
        'Duas cozinhas completas, uma de balcão e aventais azuis e outra verde. A verde é montada e provada sem nenhum cliente. O recepcionista vira uma placa de madeira com uma seta: pedidos novos vão para a verde e quem já estava na azul termina lá.',
        'Two complete kitchens, one with blue counters and aprons, the other green. The green one is set up and taste-tested with no customers. The host flips a wooden arrow sign: new orders go to green while those already in blue finish there.',
      ),
      system: L(
        'Blue-green deployment: dois ambientes idênticos; o novo é validado sem tráfego e o roteador troca tudo de uma vez. As requisições em andamento drenam no antigo, que fica intacto para um rollback instantâneo.',
        'Blue-green deployment: two identical environments; the new one is validated without traffic and the router switches everything at once. In-flight requests drain in the old one, which stays intact for instant rollback.',
      ),
    },
  ],
  actions: [
    { id: 'salty', icon: '🧂', label: L('Receita nova sai salgada demais', 'New recipe comes out too salty'), modes: ['canario'] },
    { id: 'green', icon: '🟩', label: L('Virar a placa para a cozinha verde', 'Flip the sign to the green kitchen'), modes: ['azul-verde'] },
    { id: 'blue', icon: '🟦', label: L('Voltar para a cozinha azul', 'Back to the blue kitchen'), modes: ['azul-verde'] },
  ],
  build(w, mode) {
    const s = shop(w, { windows: mode === 'canario' ? [12] : [] });
    if (mode === 'canario') {
      s.roomProp.zones = [{ x: 1, y: 1, w: 10, d: 3, floor: 'kitchen' }];
      counterRow(w, 2, 1, 9, 'x');
      const g = w.add<Prop>({ kind: 'griddle', x: 3, y: 1, w: 2, patties: [null, null, null, null] });
      w.add({ kind: 'board', x: 2, y: 1, z: 0.9 });
      const bookOld = w.add<Prop>({ kind: 'book', x: 6, y: 1, z: 0.9, color: '#7a3b2e', lines: 8, label: L('Casa', 'House') });
      const bookNew = w.add<Prop>({ kind: 'book', x: 7, y: 1, z: 0.9, color: '#c9a14a', lines: 5, label: L('Nova 🚩', 'New 🚩') });
      w.add({ kind: 'fryer', x: 9, y: 1, busy: true });
      const rail = w.add<Prop>({ kind: 'rail', x: 2, y: 1, w: 4, z: 1.62, tickets: [] as Ticket[], max: 8 });
      w.add({ kind: 'sign', x: 5.8, y: 1, z: 2.0, len: 2.2, text: L('Livros de receita', 'Recipe books') });
      counterRow(w, 2, 3.4, 9, 'x', 'red');
      const reg = w.add<Prop>({ kind: 'register', x: 3, y: 3.4, z: 0.9 });
      const pass = w.add<Prop>({ kind: 'tray', x: 7, y: 3.4, z: 0.9, items: [] as string[] });
      w.add({ kind: 'sign', x: 6.8, y: 3.4, z: 1.75, len: 1.4, text: L('Retirada', 'Pick-up') });
      const returns = w.add<Prop>({ kind: 'basket', x: 10, y: 3.4, z: 0.9, items: 0, item: 'plate' });
      w.add({ kind: 'sign', x: 9.7, y: 3.4, z: 1.75, len: 1.6, text: L('Devolução', 'Returns') });
      const chalk = w.add<Prop>({ kind: 'chalk', x: 11.6, y: 1, face: 'x', len: 2.8, h: 1.05, z: 1.1, title: L('Pratos de hoje', 'Today’s plates'), lines: [] });
      const seats: { p: Vec; t: Vec; who: Actor | null }[] = [];
      for (const [tx, ty] of [
        [9.4, 5.2],
        [12.2, 5.2],
        [9.4, 7.3],
        [12.2, 7.3],
      ]) {
        w.add({ kind: 'table', x: tx, y: ty, cloth: true });
        for (const dx of [-0.75, 0.75]) {
          w.add({ kind: 'chair', x: tx + dx, y: ty - 0.1, color: COLORS.red });
          seats.push({ p: P(tx + 0.5 + dx, ty + 0.75), t: P(tx + 0.5, ty + 0.5), who: null });
        }
      }
      w.add({ kind: 'plant', x: 14, y: 3.6 });
      const cook = staff(w, 'cook', P(4, 2.45));
      const cashier = staff(w, 'cashier', P(3.5, 2.95));
      const manager = staff(w, 'manager', P(13.2, 3.7));
      manager.data.name = L('Gerente', 'Manager');
      manager.hold('clipboard');
      const managerHome = P(13.2, 3.7);
      const line = new Line([P(3.5, 4.85), P(3.5, 6.4), P(1.8, 6.4), P(1.8, 8.3)], 0.66);
      const tickets = rail.tickets as (Ticket & { v: number })[];
      const plates: number[] = [];
      const flags = new Map<Actor, Prop>();
      let regC: Actor | null = null;
      let regLeft = 0;
      let orderNo = 0;
      let pct = 0.1;
      let v2On = true;
      let salty = false;
      let stopping = false;
      let lost = 0;
      const tally = { v1: { good: 0, bad: 0 }, v2: { good: 0, bad: 0 } };
      const MEAT = ['#6b3d22', '#a0522d'];

      const flag = (c: Actor) => {
        const f = w.add<Prop>({ kind: 'emoji', x: c.x - 0.5, y: c.y - 0.5, z: 0.95, e: '🚩', size: 9 });
        flags.set(c, f);
      };

      const sit = (c: Actor) => {
        const seat = seats.find((x) => !x.who);
        if (!seat) {
          c.drop().hold('bag');
          s.out(c);
          return;
        }
        seat.who = c;
        c.now(
          go(seat.p),
          run(() => c.face(seat.t)),
          wait(4, 'eat'),
          run(() => {
            seat.who = null;
            react(c);
          }),
        );
      };

      const react = (c: Actor) => {
        const v2 = c.data.v === 1;
        const bad = v2 ? w.chance(c.data.salty ? 0.85 : 0.05) : w.chance(0.04);
        const t = v2 ? tally.v2 : tally.v1;
        manager.think('📝', 1.2);
        if (!bad) {
          t.good++;
          c.mood = 'happy';
          w.puff('heart', P(c.x, c.y), 1.3, 2);
          s.out(c);
          return;
        }
        t.bad++;
        c.mood = 'angry';
        c.think(v2 && c.data.salty ? '🧂' : '😖', 2.4);
        c.now(
          go(P(10.5, 4.85)),
          wait(0.3),
          run(() => {
            c.drop();
            returns.items = (returns.items as number) + 1;
            s.out(c);
          }),
        );
        if (v2 && c.data.salty) {
          w.narrate(
            'complaint-v2',
            L('Um cliente com palitinho 🚩 devolveu o prato: “salgado demais!”. O gerente risca um tracinho na coluna da receita nova.', 'A flagged 🚩 customer returned the plate: “way too salty!”. The manager adds a mark in the new recipe’s column.'),
            L('Erro observado no canário. Como a versão nova só atende uma fatia pequena, o defeito aparece concentrado nas métricas dela.', 'Error observed on the canary. Because the new version serves only a small slice, the defect shows up concentrated in its metrics.'),
            'warn',
            8,
          );
        }
      };

      const planCook = () => {
        const sl = g.patties as (Patty | null)[];
        const k = sl.findIndex((p) => p && p.c >= DONE);
        if (k >= 0) {
          const p = sl[k]!;
          sl[k] = null;
          cook.then(
            run(() => cook.hold('plate', MEAT[p.v ?? 0])),
            go(P(7.5, 2.95)),
            wait(0.2),
            run(() => {
              cook.drop();
              plates.push(p.v ?? 0);
            }),
            go(P(4, 2.45)),
          );
          return;
        }
        if (tickets.length && freeSlot(sl) >= 0) {
          const tk = tickets.shift()!;
          cook.hold('ticket', tk.color);
          if (tk.v === 1) {
            cook.then(go(P(7.5, 2.45)), wait(0.6, 'work'), go(P(4, 2.45)));
          }
          cook.then(
            wait(0.5, 'work'),
            run(() => {
              const f = freeSlot(sl);
              if (f >= 0) sl[f] = { c: 0, v: tk.v };
              cook.drop();
            }),
          );
          return;
        }
        cook.then(wait(0.3));
      };

      const pickup = new Pickup(w, {
        spots: grid(5.4, 5.3, 4, 3, 0.75, 0.75),
        counter: P(7.5, 4.85),
        exit: sit,
        carry: 'plate',
        limit: 34,
        take: (c) => {
          if (!plates.length) return false;
          c.data.v = plates.shift();
          c.data.salty = salty;
          return true;
        },
        onPick: (c) => {
          c.hold('plate', MEAT[c.data.v]);
          if (c.data.v === 1) {
            c.badge = '#e8b931';
            flag(c);
            w.narrate(
              'first-v2',
              L(`Este lanche saiu com um palitinho de bandeira 🚩: é da receita nova. Só 1 em cada ${Math.round(1 / Math.max(pct, 0.01))} clientes recebe.`, `This burger left with a toothpick flag 🚩: it’s the new recipe. Only 1 in ${Math.round(1 / Math.max(pct, 0.01))} customers gets it.`),
              L('Canário: a versão nova recebe uma fração pequena do tráfego real, identificada para que suas métricas possam ser separadas.', 'Canary: the new version gets a small fraction of real traffic, tagged so that its metrics can be separated.'),
              'info',
              30,
            );
          }
        },
      });

      const enter = () => {
        const c = s.customer();
        c.data.t0 = w.t;
        if (line.length >= 9) {
          lost++;
          c.then(go(s.door), run(() => c.think('😩', 2)), go(c.x < s.door.x ? s.right : s.left), run(() => (c.gone = true)));
          return;
        }
        c.then(go(s.door, s.inside), run(() => line.join(c)), until(() => !!c.data.ordered));
      };

      w.narrate(
        'intro',
        L('A cozinha tem dois livros de receita no balcão: o da casa e o da receita nova. O gerente acompanha tudo pela lousa.', 'The kitchen has two recipe books on the counter: the house one and the new one. The manager follows everything on the chalkboard.'),
        L('Duas versões em produção ao mesmo tempo, com o tráfego dividido de forma controlada.', 'Two versions in production at the same time, with traffic split in a controlled way.'),
      );

      return {
        act(id) {
          if (id !== 'salty') return;
          salty = true;
          if (!v2On) {
            v2On = true;
            pct = 0.1;
            bookNew.open = true;
          }
          w.narrate(
            'salty',
            L('Alguém errou o sal da receita nova. Só os lanches com palitinho 🚩 saem salgados — os outros 9 em cada 10 continuam iguais.', 'Someone got the new recipe’s salt wrong. Only the flagged 🚩 burgers come out salty — the other 9 in 10 stay the same.'),
            L('Defeito na versão nova. Com o canário, o raio de impacto é limitado à fatia que recebe essa versão.', 'Defect in the new version. With a canary, the blast radius is limited to the slice that gets it.'),
            'warn',
            2,
          );
        },
        tick(dt) {
          for (let n = w.arrivals(dt, 0.85); n > 0; n--) enter();
          reg.busy = !!regC;
          if (!regC) {
            const c = line.frontReady();
            if (c) {
              regC = c;
              c.data.atReg = true;
              regLeft = w.between(1.5, 2.1);
              cashier.pose = 'work';
            }
          } else {
            regLeft -= dt;
            if (regLeft <= 0) {
              const c = regC;
              regC = null;
              cashier.pose = undefined;
              line.leave(c);
              orderNo++;
              const v = v2On && pct > 0 && (orderNo + 7) % Math.round(1 / pct) === 0 ? 1 : 0;
              tickets.push({ n: orderNo % 100, v, color: v ? '#e8b931' : '#d6453d' });
              pickup.add(c);
            }
          }
          sizzle(w, g, dt, 0.13);
          if (!cook.busy) planCook();
          pass.items = plates.slice(0, 3).map(() => 'burger');
          pass.meat = MEAT[plates[0] ?? 0];
          pickup.tick(dt);
          impatient(w, line, dt, 26, (c) => {
            lost++;
            s.out(c);
          });
          for (const [a, f] of flags) {
            if (a.gone || !a.carry) {
              w.remove(f);
              flags.delete(a);
              continue;
            }
            f.x = a.x - 0.42;
            f.y = a.y - 0.42;
          }
          // the manager reads the board
          const { v1, v2 } = tally;
          const v1Rate = v1.bad / Math.max(1, v1.good + v1.bad);
          const v2Rate = v2.bad / Math.max(1, v2.good + v2.bad);
          if (v2On && !stopping && v2.bad >= 1 && v2Rate >= 0.5 && v2Rate > v1Rate * 3) {
            stopping = true;
            manager.now(
              run(() => manager.say(L('Parem a receita nova! Todo mundo na da casa.', 'Stop the new recipe! Everyone back on the house one.'), 2.4)),
              go(P(11.6, 3.0), P(7.5, 2.45)),
              wait(0.6, 'work'),
              run(() => {
                v2On = false;
                pct = 0;
                bookNew.open = false;
                stopping = false;
                for (const tk of tickets) {
                  tk.v = 0;
                  tk.color = '#d6453d';
                }
                w.narrate(
                  'stop-v2',
                  L(`A lousa não deixa dúvida: as reclamações estão todas do lado do palitinho 🚩. O gerente fechou o livro da receita nova. Dos ${pickup.served} clientes atendidos, só ${v2.bad === 1 ? '1 notou' : `${v2.bad} notaram`} algo errado.`, `The board leaves no doubt: the complaints are all on the flagged 🚩 side. The manager closed the new recipe book. Of ${pickup.served} customers served, only ${v2.bad} noticed anything wrong.`),
                  L('Rollback do canário: comparando com a linha de base, a versão nova piorou a métrica e foi retirada. A maioria dos usuários nunca foi exposta ao defeito.', 'Canary rollback: compared with the baseline, the new version worsened the metric and was pulled. Most users were never exposed to the defect.'),
                  'good',
                  2,
                );
              }),
              go(P(11.6, 3.0), managerHome),
            );
          }
          if (v2On && !salty && pct < 0.5 && v2.good >= (pct < 0.2 ? 4 : 10) && v2.bad <= 1) {
            pct = pct < 0.2 ? 0.25 : 0.5;
            manager.say(L(`Pode mandar a nova para 1 em ${Math.round(1 / pct)}!`, `Send the new one to 1 in ${Math.round(1 / pct)}!`), 2);
            w.narrate(
              'widen',
              L(`Ninguém reclamou da receita nova: o gerente passou a servi-la para 1 em cada ${Math.round(1 / pct)} clientes.`, `Nobody complained about the new recipe: the manager now serves it to 1 in ${Math.round(1 / pct)} customers.`),
              L('Rollout progressivo: a fatia do canário cresce em degraus enquanto as métricas continuarem saudáveis.', 'Progressive rollout: the canary slice grows in steps while the metrics stay healthy.'),
              'good',
              4,
            );
          }
          chalk.lines = [
            L(`Casa: 😀 ${v1.good}  😖 ${v1.bad}`, `House: 😀 ${v1.good}  😖 ${v1.bad}`),
            { t: L(`Nova 🚩: 😀 ${v2.good}  😖 ${v2.bad}`, `New 🚩: 😀 ${v2.good}  😖 ${v2.bad}`), c: v2.bad >= 2 ? '#ff9a7a' : undefined },
            v2On ? L(`Nova para 1 em ${Math.round(1 / pct)}`, `New for 1 in ${Math.round(1 / pct)}`) : { t: L('Nova: suspensa', 'New: suspended'), c: '#ff9a7a' },
          ];
          bookOld.open = true;
          w.stat('served', L('Clientes atendidos', 'Customers served'), pickup.served, 'good');
          w.stat('v2', L('Provaram a receita nova', 'Tried the new recipe'), v2.good + v2.bad);
          w.stat('noticed', L('Reclamaram da nova', 'Complained about the new one'), v2.bad, v2.bad ? 'bad' : undefined);
          w.stat('never', L('Nunca notaram nada', 'Never noticed anything'), Math.max(0, pickup.served - v2.bad - v1.bad), 'good');
          w.stat('share', L('Fatia da receita nova', 'New recipe share'), v2On ? `${Math.round(pct * 100)}%` : '0%', v2On ? undefined : 'warn');
          w.stat('lost', L('Desistiram', 'Gave up'), lost + pickup.gaveUp, lost + pickup.gaveUp ? 'bad' : undefined);
        },
      };
    }

    // ---------------------------------------------------------------- blue / green kitchens
    s.roomProp.zones = [
      { x: 1, y: 1, w: 6, d: 3, floor: 'kitchen' },
      { x: 9, y: 1, w: 6, d: 3, floor: 'kitchen' },
    ];
    const BLUE = COLORS.blue;
    const GREEN = '#4f8a5b';
    let served = 0;
    let lost = 0;
    const mk = (side: 'blue' | 'green') => {
      const blue = side === 'blue';
      const x0 = blue ? 1 : 9;
      counterRow(w, x0, 1, 6, 'x', side);
      const griddle = w.add<Prop>({ kind: 'griddle', x: x0 + 1, y: 1, w: 2, patties: [null, null, null, null] });
      const fryer = w.add<Prop>({ kind: 'fryer', x: x0 + 3, y: 1 });
      w.add({ kind: 'board', x: x0 + 4, y: 1, z: 0.9 });
      counterRow(w, x0, 3.4, 6, 'x', side);
      const regX = blue ? x0 + 1 : x0 + 4;
      const pickX = blue ? x0 + 4 : x0 + 1;
      const reg = w.add<Prop>({ kind: 'register', x: regX, y: 3.4, z: 0.9 });
      const basket = w.add<Prop>({ kind: 'basket', x: pickX, y: 3.4, z: 0.9, items: 0, item: 'bag', color: blue ? '#7fa6d6' : '#8cc08f' });
      w.add({ kind: 'sign', x: x0 + 1.6, y: 1, z: 1.98, len: 2.4, color: blue ? BLUE : GREEN, text: blue ? L('Cozinha Azul', 'Blue Kitchen') : L('Cozinha Verde', 'Green Kitchen') });
      const cookSpot = P(x0 + 2, 2.35);
      const cook = staff(w, 'cook', cookSpot);
      const cashier = staff(w, 'cashier', P(regX + 0.5, 2.95));
      const tint = blue ? BLUE : GREEN;
      cook.look = { ...cook.look, apron: tint, hatColor: tint };
      cashier.look = { ...cashier.look, shirt: tint, hatColor: tint };
      const lx = regX + 0.5;
      const line = new Line(blue ? [P(lx, 4.85), P(lx, 6.6), P(lx + 2.6, 6.6), P(lx + 2.6, 7.6)] : [P(lx, 4.85), P(lx, 6.6), P(lx - 2.6, 6.6), P(lx - 2.6, 7.6)], 0.64);
      const px = pickX + 0.5;
      const k = new MiniKitchen(w, {
        griddle,
        fryer,
        basket,
        reg,
        cook,
        cashier,
        line,
        cookSpot,
        pickBehind: P(px, 2.95),
        pickFront: P(px, 4.85),
        waitSpots: blue ? grid(px - 1.4, 5.3, 3, 2, 0.7, 0.7) : grid(px - 0.6, 5.3, 3, 2, 0.7, 0.7),
        exit: (c) => s.out(c),
        onServed: () => served++,
      });
      return k;
    };
    const blue = mk('blue');
    const green = mk('green');
    green.toCook = 3;
    w.add({ kind: 'plant', x: 7.5, y: 1.3 });
    w.add({ kind: 'plant', x: 7.5, y: 3.0 });
    const tasteBoard = w.add<Prop>({ kind: 'chalk', x: 13.1, y: 1, face: 'x', len: 1.8, h: 0.95, z: 1.15, title: L('Prova da verde', 'Green taste test'), lines: [L('Montando…', 'Setting up…')] });
    const taster = staff(w, 'manager', P(12.4, 2.7));
    taster.data.name = L('Gerente provador', 'Tasting manager');
    const arrow = w.add<Prop>({ kind: 'arrow', x: 7.5, y: 5.4, z: 1.55, dx: -1, dy: 0, color: '#b57b48', label: L('Pedidos novos', 'New orders') });
    w.add({ kind: 'rope', x: 8, y: 5.9, x2: 8, y2: 5.95, color: '#b57b48' });
    const host = staff(w, 'host', P(8.7, 6.6));
    host.data.name = L('Recepcionista', 'Host');
    const askSpot = P(8, 7.4);
    let flipped = false;
    let tasted = 0;
    let drainedBeat = false;

    const enter = () => {
      const c = s.customer();
      c.data.t0 = w.t;
      c.then(
        go(s.door, s.inside, P(askSpot.x + w.between(-0.3, 0.3), askSpot.y + w.between(-0.1, 0.2))),
        until(() => !host.data.busy),
        run(() => (host.data.busy = true)),
        wait(0.4, 'talk'),
        run(() => {
          host.data.busy = false;
          const k = flipped ? green : blue;
          if (k.load >= 12) {
            lost++;
            c.think('😩', 2);
            s.out(c);
            return;
          }
          host.face(flipped ? P(13, 5) : P(3, 5)).pose = 'point';
          host.say(flipped ? L('Cozinha verde, por favor!', 'Green kitchen, please!') : L('Cozinha azul, por favor!', 'Blue kitchen, please!'), 1.2);
          c.then(run(() => k.o.line.join(c)), until(() => !!c.data.ordered));
        }),
      );
    };

    w.narrate(
      'intro',
      L('Todos os clientes vão para a cozinha azul. Ao lado, a cozinha verde está sendo montada com a receita nova e o gerente vai provar os primeiros lanches.', 'All customers go to the blue kitchen. Next to it, the green kitchen is being set up with the new recipe and the manager will taste the first burgers.'),
      L('Azul = produção atual. Verde = nova versão, provisionada em paralelo e sem tráfego.', 'Blue = current production. Green = new version, provisioned in parallel with no traffic.'),
    );

    const flip = (toGreen: boolean) => {
      if (flipped === toGreen) return;
      host.now(
        go(P(8.3, 6.2)),
        wait(0.6, 'work'),
        run(() => {
          flipped = toGreen;
          arrow.dx = toGreen ? 1 : -1;
          drainedBeat = false;
          host.say(toGreen ? L('A partir de agora, verde!', 'From now on, green!') : L('Voltamos para a azul!', 'Back to blue!'), 1.8);
        }),
        go(P(8.7, 6.6)),
      );
      if (toGreen) {
        w.narrate(
          'flip-green',
          tasted >= 3
            ? L('O recepcionista virou a placa de madeira: pedidos novos vão para a cozinha verde. Quem já estava na fila da azul termina lá mesmo.', 'The host flipped the wooden sign: new orders go to the green kitchen. Whoever was already in the blue line finishes there.')
            : L('A placa foi virada antes de a prova da verde terminar: pedidos novos já vão para lá sem a cozinha estar aprovada.', 'The sign was flipped before the green taste test finished: new orders go there without the kitchen being approved.'),
          L('Troca de tráfego no roteador: atômica para requisições novas, enquanto as em andamento drenam no ambiente antigo (connection draining).', 'Traffic switch at the router: atomic for new requests, while in-flight ones drain in the old environment (connection draining).'),
          tasted >= 3 ? 'good' : 'warn',
          2,
        );
      } else {
        w.narrate(
          'flip-blue',
          L('O recepcionista virou a placa de volta: pedidos novos voltam para a azul na mesma hora, sem esperar ninguém montar nada.', 'The host flipped the sign back: new orders return to blue immediately, without waiting for anyone to set anything up.'),
          L('Rollback no blue-green = virar o roteamento de volta. É instantâneo porque o azul nunca foi desmontado. Cuidado com dados: mudanças de esquema precisam servir às duas versões.', 'Blue-green rollback = flip the routing back. Instant because blue was never torn down. Mind the data: schema changes must work for both versions.'),
          'good',
          2,
        );
      }
    };

    return {
      act(id) {
        if (id === 'green') flip(true);
        if (id === 'blue') flip(false);
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 0.85); n > 0; n--) enter();
        if (host.pose === 'point' && !host.bubble) host.pose = undefined;
        blue.tick(dt);
        green.tick(dt);
        // taste test in the green kitchen, with no customers
        if (green.ready > 0 && !green.pickup.waiting.length && !flipped && !taster.busy && tasted < 3) {
          green.ready--;
          taster.then(
            go(P(10.5, 2.95)),
            run(() => taster.hold('burger')),
            go(P(12.4, 2.7)),
            wait(2, 'eat'),
            run(() => {
              taster.drop();
              tasted++;
              w.puff('heart', P(12.4, 2.7), 1.3, 2);
              tasteBoard.lines = [L(`Provados: ${tasted}/3`, `Tasted: ${tasted}/3`), ...(tasted >= 3 ? [{ t: L('Aprovada ✓', 'Approved ✓'), c: '#bfe3b4' }] : [])];
              if (tasted >= 3) {
                w.narrate(
                  'green-ready',
                  L('A cozinha verde está montada, quente e aprovada na prova — sem nenhum cliente nela ainda. Basta virar a placa.', 'The green kitchen is set up, hot and approved in the taste test — with no customers in it yet. Just flip the sign.'),
                  L('Smoke test no ambiente novo antes de receber tráfego: valida-se a versão com ela já em produção, porém isolada.', 'Smoke test on the new environment before it gets traffic: the version is validated already in production, but isolated.'),
                  'good',
                  2,
                );
              }
            }),
          );
        }
        for (const k of [blue, green]) {
          impatient(w, k.o.line, dt, 26, (c) => {
            lost++;
            s.out(c);
          });
        }
        const old = flipped ? blue : green;
        if (flipped && old.idle && !drainedBeat) {
          drainedBeat = true;
          w.narrate(
            'drained',
            L('A cozinha azul terminou os últimos pedidos e ficou parada, ainda quente, com a equipe a postos.', 'The blue kitchen finished its last orders and stands idle, still hot, staff ready.'),
            L('O ambiente antigo drenou e fica ocioso mas intacto: é o seguro para um rollback instantâneo (ao custo de manter dois ambientes).', 'The old environment drained and stays idle but intact: insurance for an instant rollback (at the cost of running two environments).'),
            'info',
            2,
          );
        }
        w.stat('route', L('Placa aponta para', 'Sign points to'), flipped ? '🟩' : '🟦', flipped ? 'good' : undefined);
        w.stat('blue', L('Pedidos na azul', 'Orders in blue'), blue.load + (blue.cur ? 1 : 0));
        w.stat('green', L('Pedidos na verde', 'Orders in green'), green.load + (green.cur ? 1 : 0));
        w.stat('served', L('Clientes atendidos', 'Customers served'), served, 'good');
        w.stat('pause', L('Fila parada pela troca', 'Line stopped by the switch'), '0 s', 'good');
        w.stat('kitchens', L('Cozinhas montadas (custo dobrado)', 'Kitchens running (double cost)'), 2, 'warn');
        w.stat('lost', L('Desistiram', 'Gave up'), lost + blue.pickup.gaveUp + green.pickup.gaveUp, lost ? 'bad' : undefined);
      },
    };
  },
};

// ------------------------------------------------------------------ 5. autoscaling griddles
export const chapasExtras: ScenarioDef = {
  id: 'chapas-extras',
  group: 'escala',
  icon: '🔥',
  title: L('Chapas extras conforme a fila', 'Extra griddles as the line grows'),
  simulators: ['gpu-autoscaler'],
  concepts: ['Autoscaling', 'Cold start', 'Scale-out / scale-in', 'Drenagem (graceful shutdown)', 'Custo vs. latência', 'Capacidade ociosa'],
  size: { w: 16, h: 12 },
  modes: [
    {
      id: 'chapas-fixas',
      label: L('Três chapas fixas', 'Three fixed griddles'),
      kitchen: L(
        'Três chapas ficam acesas o dia todo, com ou sem cliente. As outras três nunca são ligadas. O gás queima igual na hora calma e na hora do ônibus de excursão.',
        'Three griddles stay lit all day, customers or not. The other three are never switched on. Gas burns the same in the calm hour and when the excursion bus arrives.',
      ),
      system: L(
        'Capacidade fixa: paga-se pelos recursos (GPUs) o tempo todo. Na calmaria há desperdício; no pico, a fila e o tempo de resposta crescem sem limite.',
        'Fixed capacity: you pay for the resources (GPUs) all the time. When calm it is wasted; at peak the queue and response time grow without bound.',
      ),
    },
    {
      id: 'liga-conforme-fila',
      label: L('Liga conforme a fila', 'Light up with the line'),
      kitchen: L(
        'O gerente olha o trilho de comandas: quando acumula, chama um chapeiro da copa para acender mais uma chapa. Chapa fria leva alguns segundos para esquentar. Quando o movimento cai, a chapa só é apagada depois de terminar as carnes que estão nela.',
        'The manager watches the order rail: when it piles up, he calls a cook from the break room to light another griddle. A cold griddle takes a few seconds to heat. When the rush ends, a griddle is switched off only after finishing the patties on it.',
      ),
      system: L(
        'Autoscaler orientado à fila: a métrica (tamanho da fila) dispara scale-out; cada réplica nova sofre cold start antes de atender. No scale-in, a réplica é drenada (para de receber trabalho e termina o que tem) antes de ser desligada.',
        'Queue-driven autoscaler: the metric (queue length) triggers scale-out; each new replica suffers a cold start before serving. On scale-in, the replica is drained (stops taking work, finishes what it has) before shutdown.',
      ),
    },
  ],
  actions: [{ id: 'bus', icon: '🚌', label: L('Ônibus de excursão chegou', 'An excursion bus arrived') }],
  build(w, mode) {
    const auto = mode === 'liga-conforme-fila';
    const HEAT = 6;
    const s = shop(w, { windows: [] });
    s.roomProp.zones = [{ x: 1, y: 1, w: 14, d: 3, floor: 'kitchen' }];
    counterRow(w, 2, 1, 12, 'x');
    const rail = w.add<Prop>({ kind: 'rail', x: 2, y: 1, w: 12, z: 1.68, tickets: [] as Ticket[], max: 16 });
    type GState = 'off' | 'called' | 'heating' | 'on' | 'draining';
    const G = [2, 4, 6, 8, 10, 12].map((gx, i) => ({
      i,
      g: w.add<Prop>({ kind: 'griddle', x: gx, y: 1, patties: [null, null], hot: false }),
      glass: w.add<Prop>({ kind: 'hourglass', x: gx + 1, y: 1, z: 0.9, p: 0, hidden: true }),
      spot: P(gx + 0.5, 2.4),
      state: 'off' as GState,
      heat: 0,
      cook: null as Actor | null,
    }));
    G.forEach((x) => w.add({ kind: 'sign', x: x.g.x - 0.05, y: 1, z: 2.08, len: 1.1, h: 0.26, size: 7, text: L(`Chapa ${x.i + 1}`, `Griddle ${x.i + 1}`) }));
    counterRow(w, 1, 4, 12, 'x', 'red');
    const estufa = w.add<Prop>({ kind: 'estufa', x: 9, y: 4, w: 3, d: 1, z: 0.9, slots: Array(6).fill(null), cols: 3 });
    w.add({ kind: 'sign', x: 9.6, y: 4, z: 1.78, len: 1.6, text: L('Retirada', 'Pick-up') });
    w.add({ kind: 'bench', x: 13.2, y: 5.5, w: 1.7 });
    w.add({ kind: 'sign', x: 13.2, y: 1, z: 1.6, len: 1.6, text: L('Copa →', 'Break room →') });
    const manager = staff(w, 'manager', P(1.5, 2.9));
    manager.data.name = L('Gerente', 'Manager');
    manager.hold('clipboard');
    const tickets = rail.tickets as Ticket[];
    const restSpots = [P(13.5, 6.5), P(14.1, 6.5), P(14.6, 6.5), P(13.5, 7.2), P(14.1, 7.2), P(14.6, 7.2)];
    const cooks: Actor[] = [];
    const nCooks = auto ? 6 : 3;
    for (let k = 0; k < nCooks; k++) {
      const onDuty = auto ? k === 0 : true;
      const c = staff(w, 'cook', onDuty ? G[k].spot : restSpots[k]);
      c.data.g = onDuty ? k : -1;
      c.data.rest = restSpots[k];
      c.data.name = L(`Chapeiro ${k + 1}`, `Grill cook ${k + 1}`);
      cooks.push(c);
      if (onDuty) {
        G[k].state = 'on';
        G[k].g.hot = true;
        G[k].cook = c;
      }
    }
    const regs = [3, 6].map((x) => ({ x, prop: w.add<Prop>({ kind: 'register', x, y: 4, z: 0.9 }), cashier: staff(w, 'cashier', P(x + 0.5, 3.5)), front: P(x + 0.5, 5.35), cur: null as Actor | null, left: 0 }));
    const line = new Line([P(4.9, 6.1), P(4.9, 7.0), P(2.0, 7.0), P(2.0, 8.0), P(6.6, 8.0)], 0.64);
    let orderNo = 0;
    let gas = 0;
    let idleGas = 0;
    let calmT = 0;
    let lost = 0;
    let decideT = 0;
    const pickup = new Pickup(w, {
      spots: grid(8.4, 5.7, 6, 3, 0.8, 0.75),
      counter: P(10.5, 5.35),
      exit: (c) => s.out(c),
      limit: 34,
      take: () => {
        const sl = estufa.slots as unknown[];
        const k = sl.findIndex(Boolean);
        if (k < 0) return false;
        sl[k] = null;
        return true;
      },
    });

    const toGriddle = (x: (typeof G)[number]) => [P(14.2, 4.6), P(14.2, 3.0), P(x.spot.x, 3.0), x.spot];

    const light = () => {
      const x = G.find((g) => g.state === 'off');
      const c = cooks.find((k) => k.data.g < 0 && !k.busy);
      if (!x || !c) return;
      x.state = 'called';
      x.cook = c;
      c.data.g = x.i;
      manager.pose = 'point';
      manager.say(L(`Acende a chapa ${x.i + 1}!`, `Light griddle ${x.i + 1}!`), 1.6);
      w.narrate(
        'scale-out',
        L(`O gerente contou ${tickets.length} comandas no trilho e chamou um chapeiro da copa para acender a chapa ${x.i + 1}.`, `The manager counted ${tickets.length} orders on the rail and called a cook from the break room to light griddle ${x.i + 1}.`),
        L('Scale-out: a métrica de fila passou do limite e o autoscaler pede mais uma réplica.', 'Scale-out: the queue metric crossed its threshold and the autoscaler requests one more replica.'),
        'info',
        8,
      );
      c.now(
        go(...toGriddle(x)),
        wait(0.5, 'work'),
        run(() => {
          x.state = 'heating';
          x.heat = 0;
          x.glass.hidden = false;
          c.say(L('Esquentando…', 'Heating up…'), 1.6);
          w.narrate(
            'cold-start',
            L(`A chapa ${x.i + 1} acabou de acender e ainda está fria: brilha e solta vapor, mas não dá para fritar nada até a ampulheta virar.`, `Griddle ${x.i + 1} was just lit and is still cold: it shimmers and steams, but nothing can be cooked until the hourglass runs out.`),
            L('Cold start: a réplica nova leva segundos (ou minutos, numa GPU carregando o modelo) para ficar pronta. Enquanto isso a fila continua crescendo — por isso se escala cedo ou se mantém reserva quente.', 'Cold start: a new replica takes seconds (or minutes, for a GPU loading a model) to be ready. Meanwhile the queue keeps growing — so scale early or keep a warm pool.'),
            'warn',
            14,
          );
        }),
      );
    };

    const drainOne = () => {
      const x = [...G].reverse().find((g) => g.state === 'on' && g.i > 0);
      if (!x) return;
      x.state = 'draining';
      x.cook?.say(L('Termino estas e desligo.', 'I’ll finish these and switch off.'), 1.8);
      w.narrate(
        'drain',
        L(`O movimento caiu. A chapa ${x.i + 1} não pega comandas novas, termina as carnes que já estão nela e só então será apagada.`, `The rush is over. Griddle ${x.i + 1} takes no new orders, finishes the patties already on it, and only then is switched off.`),
        L('Scale-in com drenagem: a réplica sai do balanceamento, conclui o trabalho em andamento e só depois é encerrada (graceful shutdown).', 'Scale-in with draining: the replica leaves the pool, completes in-flight work and only then shuts down (graceful shutdown).'),
        'info',
        10,
      );
    };

    const planCook = (x: (typeof G)[number]) => {
      const c = x.cook!;
      const sl = x.g.patties as (Patty | null)[];
      const done = sl.map((p, k) => (p && p.c >= DONE ? k : -1)).filter((k) => k >= 0);
      if (done.length) {
        let carried = 0;
        c.then(
          wait(0.3, 'work'),
          run(() => {
            for (const k of done) if (sl[k]) {
              sl[k] = null;
              carried++;
            }
            c.hold('meat', pattyColor(0.9));
          }),
          go(P(x.spot.x, 3.0), P(10.5, 3.5)),
          until(() => {
            while (carried > 0) {
              const f = freeSlot(estufa.slots);
              if (f < 0) return false;
              estufa.slots[f] = { fresh: 1, color: '#c98d4a' };
              carried--;
            }
            return true;
          }, 'work'),
          run(() => c.drop()),
          go(P(x.spot.x, 3.0), x.spot),
        );
        return;
      }
      if (x.state === 'on' && tickets.length && freeSlot(sl) >= 0) {
        c.then(
          run(() => {
            if (!tickets.shift()) {
              c.now();
              return;
            }
            c.hold('ticket');
          }),
          wait(0.5, 'work'),
          run(() => {
            const k = freeSlot(sl);
            if (k >= 0) {
              sl[k] = { c: 0 };
              w.puff('steam', slotAt(x.g, k), 1, 2, 0.1);
            }
            c.drop();
          }),
        );
        return;
      }
      c.then(wait(0.3));
    };

    const enter = (side?: 'l' | 'r') => {
      const c = s.customer({ side });
      c.data.t0 = w.t;
      if (line.length >= 15) {
        lost++;
        c.then(go(s.door), run(() => c.think('😩', 2)), go(c.x < s.door.x ? s.right : s.left), run(() => (c.gone = true)));
        return c;
      }
      c.then(go(s.door, s.inside), run(() => line.join(c)), until(() => !!c.data.ordered));
      return c;
    };

    w.narrate(
      'intro',
      auto
        ? L('Seis chapas na parede, só uma acesa. Os outros chapeiros esperam na copa até o gerente chamar.', 'Six griddles on the wall, only one lit. The other cooks wait in the break room until the manager calls.')
        : L('Seis chapas na parede: três acesas o dia inteiro, três sempre apagadas.', 'Six griddles on the wall: three lit all day, three always off.'),
      auto ? L('Autoscaling: a capacidade acompanha a demanda medida.', 'Autoscaling: capacity follows measured demand.') : L('Capacidade provisionada fixa, dimensionada para um pico médio.', 'Fixed provisioned capacity, sized for an average peak.'),
    );

    return {
      act(id) {
        if (id !== 'bus') return;
        for (let k = 0; k < 14; k++) {
          const c = enter('r');
          c.x += k * 0.35;
        }
        w.narrate(
          'bus',
          L('Um ônibus de excursão parou na porta: 14 pessoas de uma vez.', 'An excursion bus pulled up: 14 people at once.'),
          auto ? L('Pico súbito: o autoscaler vai reagir, mas cada réplica nova ainda paga o cold start.', 'Sudden spike: the autoscaler will react, but every new replica still pays the cold start.') : L('Pico súbito contra capacidade fixa: a fila cresce até o pico passar.', 'Sudden spike against fixed capacity: the queue grows until the spike passes.'),
          'warn',
          2,
        );
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 1.0); n > 0; n--) enter();
        if (manager.pose === 'point' && !manager.bubble) manager.pose = undefined;
        for (const r of regs) {
          r.prop.busy = !!r.cur;
          if (!r.cur) {
            const c = line.frontReady();
            if (c) {
              line.leave(c);
              r.cur = c;
              c.data.atReg = true;
              r.left = w.between(1.3, 1.8);
              c.now(go(r.front));
            }
          } else if (r.cur.near(r.front, 0.15)) {
            r.cashier.pose = 'work';
            r.left -= dt;
            if (r.left <= 0) {
              tickets.push({ n: ++orderNo % 100 });
              r.cashier.pose = undefined;
              pickup.add(r.cur);
              r.cur = null;
            }
          }
        }
        // griddles
        let lit = 0;
        for (const x of G) {
          if (x.state === 'heating') {
            x.heat += dt;
            x.glass.p = x.heat / HEAT;
            x.g.hot = Math.sin(w.t * 14 + x.i) > 0.3;
            if (w.chance(dt * 5)) w.puff('steam', P(x.g.x + 0.5, 1.5), 0.95, 1, 0.4);
            if (x.heat >= HEAT) {
              x.state = 'on';
              x.g.hot = true;
              x.glass.hidden = true;
              x.cook?.say(L('Quente! Pode mandar.', 'Hot! Send them over.'), 1.4);
            }
          }
          if (x.state === 'heating' || x.state === 'on' || x.state === 'draining') {
            lit++;
            gas += dt;
            if (!countOf(x.g.patties) && x.state !== 'heating') idleGas += dt;
          }
          if (x.state === 'on' || x.state === 'draining') {
            sizzle(w, x.g, dt, 0.13);
            if (x.cook && !x.cook.busy && x.cook.near(x.spot, 0.3)) planCook(x);
          }
          if (x.state === 'draining' && !countOf(x.g.patties) && x.cook && !x.cook.busy && !x.cook.carry) {
            const c = x.cook;
            x.state = 'off';
            x.g.hot = false;
            x.cook = null;
            c.data.g = -1;
            c.now(go(P(x.spot.x, 3.0), P(14.2, 3.0), P(14.2, 4.6), c.data.rest));
            w.narrate(
              'off',
              L(`Chapa ${x.i + 1} apagada depois de entregar a última carne; o chapeiro voltou para a copa.`, `Griddle ${x.i + 1} switched off after its last patty; the cook went back to the break room.`),
              L('Réplica encerrada sem perder trabalho: o custo cai junto com a demanda.', 'Replica shut down without losing work: cost drops along with demand.'),
              'good',
              10,
            );
          }
        }
        // the manager watches the rail
        if (auto) {
          decideT += dt;
          if (tickets.length === 0) calmT += dt;
          else calmT = 0;
          if (decideT >= 1.5) {
            decideT = 0;
            const active = G.filter((x) => x.state !== 'off' && x.state !== 'draining').length;
            const desired = Math.min(6, 1 + Math.floor(tickets.length / 3));
            if (desired > active) light();
            else if (calmT >= 8 && active > 1) {
              drainOne();
              calmT = 4;
            }
          }
        } else {
          if (tickets.length >= 8) {
            w.narrate(
              'fixed-full',
              L('O trilho encheu de comandas e não há ninguém para acender as outras três chapas: a espera dispara.', 'The rail filled with orders and nobody is there to light the other three griddles: waiting skyrockets.'),
              L('Capacidade fixa abaixo do pico: a fila cresce sem limite durante a rajada.', 'Fixed capacity below peak: the queue grows without bound during the burst.'),
              'bad',
              14,
            );
          }
          const idle = G.filter((x) => x.state === 'on' && !countOf(x.g.patties)).length;
          if (idle >= 2 && tickets.length === 0 && w.t > 10) {
            w.narrate(
              'fixed-idle',
              L(`${idle} chapas acesas sem nenhuma carne em cima: o gás queima à toa.`, `${idle} lit griddles with no meat on them: gas is burning for nothing.`),
              L('Capacidade ociosa: recursos provisionados para o pico continuam sendo cobrados na calmaria.', 'Idle capacity: resources provisioned for the peak are still billed when it is calm.'),
              'warn',
              22,
            );
          }
        }
        pickup.tick(dt);
        impatient(w, line, dt, 30, (c) => {
          lost++;
          s.out(c);
        });
        w.stat('lit', L('Chapas acesas', 'Griddles lit'), `${lit}/6`, auto ? undefined : 'info');
        w.stat('gas', L('Gás gasto (chapa·min)', 'Gas used (griddle·min)'), (gas / 60).toFixed(1));
        w.stat('idle', L('Gás queimado à toa (chapa·min)', 'Gas wasted idle (griddle·min)'), (idleGas / 60).toFixed(1), idleGas > 60 ? 'warn' : undefined);
        w.stat('wait', L('Espera média', 'Average wait'), secs(pickup.avg), pickup.avg > 40 ? 'bad' : pickup.avg > 25 ? 'warn' : 'good');
        w.stat('rail', L('Comandas no trilho', 'Orders on the rail'), tickets.length, tickets.length >= 8 ? 'warn' : undefined);
        w.stat('served', L('Clientes atendidos', 'Customers served'), pickup.served, 'good');
        w.stat('lost', L('Desistiram', 'Gave up'), lost + pickup.gaveUp, lost + pickup.gaveUp ? 'bad' : undefined);
      },
    };
  },
};

// ------------------------------------------------------------------ 6. batching on the clamshell press
interface PressTicket extends Ticket {
  need: number;
}

export const lote: ScenarioDef = {
  id: 'lote',
  group: 'escala',
  icon: '🥪',
  title: L('A prensa de oito carnes', 'The eight-patty press'),
  simulators: ['inference-batching'],
  concepts: ['Batching', 'Static batching', 'Continuous batching', 'Latência vs. throughput', 'Utilização da GPU', 'Head-of-line blocking'],
  size: { w: 15, h: 11 },
  modes: [
    {
      id: 'um-por-vez',
      label: L('Uma carne por vez', 'One patty at a time'),
      kitchen: L(
        'A prensa grande tem 8 lugares, mas o chapeiro fecha a tampa para uma carne só a cada vez. Comanda amarela é carne fina (rápida), vermelha é normal, marrom é dupla (demorada).',
        'The big press has 8 spots, but the cook closes the lid on a single patty each time. Yellow orders are thin patties (fast), red are regular, brown are double (slow).',
      ),
      system: L(
        'Sem batching: cada requisição ocupa o acelerador sozinha. Latência mínima quando há pouca carga, mas throughput péssimo e hardware ocioso.',
        'No batching: each request has the accelerator to itself. Lowest latency under light load, but terrible throughput and idle hardware.',
      ),
    },
    {
      id: 'lote-fixo',
      label: L('Lote fechado', 'Fixed batch'),
      kitchen: L(
        'O chapeiro vai enchendo a prensa e só fecha a tampa com as 8 carnes ou quando a ampulheta acaba. A tampa só abre quando a carne mais grossa fica pronta.',
        'The cook keeps filling the press and only closes the lid with 8 patties or when the hourglass runs out. The lid only opens when the thickest patty is done.',
      ),
      system: L(
        'Static batching: espera-se formar o lote (tamanho máximo ou tempo máximo). O throughput sobe, mas a primeira requisição paga a espera do lote e as curtas ficam presas até a mais longa terminar.',
        'Static batching: wait to form the batch (max size or max time). Throughput rises, but the first request pays the batch wait and short ones stay stuck until the longest finishes.',
      ),
    },
    {
      id: 'lote-continuo',
      label: L('Lote contínuo', 'Continuous batch'),
      kitchen: L(
        'O chapeiro deixa a tampa levantada e usa a prensa como uma chapa aberta comum, com um tempo para cada carne. Assim que uma fica pronta, ele tira só aquela e já coloca a próxima no lugar, sem esperar as demais.',
        'The cook leaves the lid up and works the press like an ordinary open flat-top, timing each patty on its own. As soon as one is done he takes just that one off and drops the next in its spot, without waiting for the rest.',
      ),
      system: L(
        'Continuous batching (escalonamento por iteração): requisições entram e saem do lote a cada passo. O acelerador fica sempre cheio e cada requisição só espera o próprio trabalho.',
        'Continuous batching (iteration-level scheduling): requests join and leave the batch at every step. The accelerator stays full and each request only waits for its own work.',
      ),
    },
  ],
  build(w, mode) {
    const MAXWAIT = 8;
    const s = shop(w, { room: { x: 1, y: 1, w: 13, d: 7 }, windows: [11] });
    s.roomProp.zones = [{ x: 1, y: 1, w: 13, d: 3, floor: 'kitchen' }];
    counterRow(w, 2, 1, 11, 'x');
    const press = w.add<Prop>({ kind: 'press', x: 4, y: 1, w: 5, d: 1, slots: Array(8).fill(null), lid: false });
    w.add({ kind: 'board', x: 3, y: 1, z: 0.9 });
    const glass = w.add<Prop>({ kind: 'hourglass', x: 9, y: 1, z: 0.9, p: 0, hidden: mode !== 'lote-fixo' });
    const rail = w.add<Prop>({ kind: 'rail', x: 4, y: 1, w: 5, z: 1.72, tickets: [] as PressTicket[], max: 12 });
    w.add({ kind: 'sign', x: 5.8, y: 1, z: 2.08, len: 1.4, text: L('Prensa', 'Press') });
    w.add({ kind: 'fryer', x: 11, y: 1, busy: true });
    counterRow(w, 2, 3.6, 11, 'x', 'red');
    const reg = w.add<Prop>({ kind: 'register', x: 3, y: 3.6, z: 0.9 });
    const estufa = w.add<Prop>({ kind: 'estufa', x: 7, y: 3.6, w: 3, d: 1, z: 0.9, slots: Array(8).fill(null), cols: 4 });
    w.add({ kind: 'sign', x: 7.6, y: 3.6, z: 1.8, len: 1.8, text: L('Retirada', 'Pick-up') });
    w.add({ kind: 'plant', x: 13, y: 7 });
    w.add({ kind: 'lamp', x: 9, y: 5.8 });
    const cashier = staff(w, 'cashier', P(3.5, 3.15));
    const cook = staff(w, 'cook', P(6.5, 2.45), 3.2);
    cook.data.name = L('Chapeiro da prensa', 'Press cook');
    const raw = rail.tickets as PressTicket[];
    const pm: ({ t: number; need: number } | null)[] = Array(8).fill(null);
    const reserved = new Set<number>();
    const slotSpot = (k: number) => P(4 + ((k % 4) + 0.5) * 1.25, 2.45);
    const KINDS = [
      { need: 3, color: '#e8b931' },
      { need: 4.5, color: '#d6453d' },
      { need: 7, color: '#8a5a33' },
    ];
    let phase: 'fill' | 'cook' | 'unload' = 'fill';
    let fillStart = -1;
    let carried = 0;
    let regC: Actor | null = null;
    let regLeft = 0;
    let orderNo = 0;
    let lost = 0;
    let idleSlotSecs = 0;
    const outTimes: number[] = [];
    const line = new Line([P(3.5, 5.05), P(3.5, 6.4), P(6.0, 6.4), P(6.0, 7.4)], 0.66);
    const pickup = new Pickup(w, {
      spots: grid(7.0, 5.4, 6, 3, 0.75, 0.75),
      counter: P(8.5, 5.05),
      exit: (c) => s.out(c),
      limit: 36,
      take: () => {
        const sl = estufa.slots as unknown[];
        const k = sl.findIndex(Boolean);
        if (k < 0) return false;
        sl[k] = null;
        return true;
      },
    });

    const isDone = (k: number) => {
      const p = pm[k];
      return !!p && p.t >= p.need;
    };
    const freeIdx = () => pm.map((p, k) => (!p && !reserved.has(k) ? k : -1)).filter((k) => k >= 0);
    const doneIdx = () => pm.map((_, k) => (isDone(k) ? k : -1)).filter((k) => k >= 0);

    const load = (m: number) => {
      const tks = raw.splice(0, m);
      const targets = freeIdx().slice(0, tks.length);
      targets.forEach((k) => reserved.add(k));
      cook.then(go(P(3.5, 2.45)), wait(0.3, 'work'), run(() => cook.hold('meat', pattyColor(0), tks.length > 1 ? `×${tks.length}` : undefined)));
      targets.forEach((k, i) => {
        cook.then(
          go(slotSpot(k)),
          wait(0.25, 'work'),
          run(() => {
            pm[k] = { t: 0, need: tks[i].need };
            reserved.delete(k);
            if (fillStart < 0) fillStart = w.t;
            w.puff('steam', P(slotSpot(k).x, 1.5), 0.95, 2, 0.1);
          }),
        );
      });
      cook.then(run(() => cook.drop()));
    };

    const unload = (ks: number[]) => {
      for (const k of ks) {
        cook.then(
          go(slotSpot(k)),
          wait(0.2, 'work'),
          run(() => {
            if (!pm[k]) return;
            pm[k] = null;
            carried++;
            cook.hold('meat', pattyColor(0.85), carried > 1 ? `×${carried}` : undefined);
          }),
        );
      }
      cook.then(
        go(P(8.5, 3.15)),
        until(() => {
          while (carried > 0) {
            const f = freeSlot(estufa.slots);
            if (f < 0) return false;
            estufa.slots[f] = { fresh: 1, color: '#c98d4a' };
            carried--;
            outTimes.push(w.t);
          }
          return true;
        }, 'work'),
        run(() => cook.drop()),
        go(P(6.5, 2.45)),
      );
    };

    const closeLid = () => {
      phase = 'cook';
      press.lid = true;
      glass.p = 1;
    };

    const plan = () => {
      const free = freeIdx();
      const ready = doneIdx();
      if (mode === 'lote-continuo') {
        if (ready.length) return unload(ready);
        if (raw.length && free.length) return load(Math.min(4, free.length, raw.length));
      } else if (phase === 'unload') {
        if (ready.length) {
          unload(ready);
          cook.then(
            run(() => {
              if (!pm.some(Boolean)) {
                phase = 'fill';
                fillStart = -1;
              }
            }),
          );
          return;
        }
        phase = 'fill';
        fillStart = -1;
      } else if (phase === 'fill') {
        if (mode === 'um-por-vez') {
          if (raw.length && !pm.some(Boolean)) {
            load(1);
            cook.then(run(closeLid));
            return;
          }
        } else if (raw.length && free.length) return load(Math.min(4, free.length, raw.length));
      }
      cook.then(go(P(6.5, 2.45)), wait(0.3));
    };

    w.narrate(
      'intro',
      mode === 'um-por-vez'
        ? L('A prensa enorme fecha para uma carne só: os outros 7 lugares ficam vazios a cada ciclo.', 'The huge press closes on a single patty: the other 7 spots stay empty every cycle.')
        : mode === 'lote-fixo'
          ? L('A prensa só fecha cheia ou quando a ampulheta ao lado acaba. Fechada, só abre quando a carne mais grossa estiver pronta.', 'The press only closes when full or when the hourglass next to it runs out. Once closed, it only opens when the thickest patty is done.')
          : L('Tampa levantada, chapa aberta: entra carne, sai carne, o tempo todo.', 'Lid up, open flat-top: patties go on and come off all the time.'),
      L('A prensa é a GPU; cada carne é uma requisição de inferência; a espessura é o número de tokens a gerar.', 'The press is the GPU; each patty is an inference request; thickness is the number of tokens to generate.'),
    );

    return {
      tick(dt) {
        for (let n = w.arrivals(dt, 0.85); n > 0; n--) {
          const c = s.customer();
          c.data.t0 = w.t;
          if (line.length >= 10) {
            lost++;
            c.then(go(s.door), run(() => c.think('😩', 2)), go(c.x < s.door.x ? s.right : s.left), run(() => (c.gone = true)));
          } else c.then(go(s.door, s.inside), run(() => line.join(c)), until(() => !!c.data.ordered));
        }
        reg.busy = !!regC;
        if (!regC) {
          const c = line.frontReady();
          if (c) {
            regC = c;
            c.data.atReg = true;
            regLeft = w.between(1.2, 1.6);
            cashier.pose = 'work';
          }
        } else {
          regLeft -= dt;
          if (regLeft <= 0) {
            const c = regC;
            regC = null;
            cashier.pose = undefined;
            line.leave(c);
            const r = w.random();
            const kind = KINDS[r < 0.35 ? 0 : r < 0.75 ? 1 : 2];
            raw.push({ n: ++orderNo % 100, color: kind.color, need: kind.need });
            pickup.add(c);
          }
        }
        // cooking
        const cooking = mode === 'lote-continuo' || phase === 'cook';
        if (press.lid && w.chance(dt * 4)) w.puff('steam', P(4.3 + w.random() * 4.4, 1.5), 1.15, 1, 0.15);
        let trapped = 0;
        pm.forEach((p, k) => {
          if (!p) {
            press.slots[k] = null;
            if (phase === 'cook') idleSlotSecs += dt;
            return;
          }
          if (cooking) p.t += dt;
          const f = Math.min(1, p.t / p.need);
          press.slots[k] = 0.12 + 0.73 * f + Math.min(0.2, Math.max(0, p.t - p.need) * 0.03);
          if (p.t >= p.need && phase === 'cook') {
            trapped++;
            idleSlotSecs += dt;
          }
          if (cooking && f < 1 && w.chance(dt * 1.2)) w.puff('steam', P(slotSpot(k).x, 1.5), 1.05, 1, 0.1);
        });
        if (mode !== 'lote-continuo' && phase === 'cook' && pm.every((p, k) => !p || isDone(k))) {
          phase = 'unload';
          press.lid = false;
          glass.p = 0;
          w.puff('steam', P(6.5, 1.5), 1.1, 8, 0.8);
        }
        if (mode === 'lote-fixo') {
          const loaded = countOf(pm);
          if (phase === 'fill') {
            glass.p = fillStart >= 0 ? Math.min(1, (w.t - fillStart) / MAXWAIT) : 0;
            if (loaded > 0 && !reserved.size && (loaded === 8 || w.t - fillStart >= MAXWAIT)) {
              closeLid();
              w.narrate(
                loaded === 8 ? 'fixed-full' : 'fixed-timer',
                loaded === 8
                  ? L('Oito carnes na prensa: tampa fechada. Quem pedir agora espera este lote inteiro terminar.', 'Eight patties in the press: lid closed. Anyone ordering now waits for this whole batch to finish.')
                  : L(`A ampulheta acabou com só ${loaded} carnes: a tampa fecha assim mesmo, com lugares vazios.`, `The hourglass ran out with only ${loaded} patties: the lid closes anyway, with empty spots.`),
                L('Static batching: o lote sai por tamanho máximo ou por tempo máximo de espera — um compromisso entre latência e utilização.', 'Static batching: the batch is dispatched at max size or max wait time — a trade-off between latency and utilisation.'),
                'info',
                14,
              );
            } else if (loaded > 0 && loaded < 4 && w.t - fillStart > 3) {
              w.narrate(
                'fixed-wait',
                L(`Só ${qty(loaded, 'carne', 'carnes')} na prensa e a tampa aberta: o chapeiro espera encher ou a ampulheta acabar. O primeiro cliente fica esperando os outros.`, `Only ${qty(loaded, 'patty', 'patties')} in the press with the lid open: the cook waits for it to fill or for the hourglass. The first customer waits for the others.`),
                L('O custo do batching estático: a primeira requisição do lote paga o tempo de formação do lote.', 'The cost of static batching: the batch’s first request pays for batch formation time.'),
                'warn',
                18,
              );
            }
          }
          if (phase === 'cook' && trapped > 0 && trapped < loaded) {
            w.narrate(
              'trapped',
              L('Uma carne fina já ficou pronta, mas continua presa sob a tampa até a carne dupla terminar.', 'A thin patty is already done, but it stays trapped under the lid until the double one finishes.'),
              L('Em lotes estáticos, requisições curtas terminam cedo e o lugar delas fica ocioso até a mais longa acabar (padding / head-of-line).', 'In static batches, short requests finish early and their slot idles until the longest one ends (padding / head-of-line).'),
              'warn',
              16,
            );
          }
        }
        if (mode === 'lote-continuo') {
          press.lid = false;
          if (doneIdx().length && countOf(pm) >= 3) {
            w.narrate(
              'continuous',
              L('Uma carne ficou pronta: o chapeiro tirou só aquela e já pôs a próxima no lugar, sem mexer nas outras.', 'A patty is done: the cook took just that one off and dropped the next in its spot, leaving the others alone.'),
              L('Continuous batching: a cada passo, requisições terminadas saem e novas entram. Alta utilização e baixa espera ao mesmo tempo.', 'Continuous batching: at every step finished requests leave and new ones join. High utilisation and low waiting at the same time.'),
              'good',
              20,
            );
          }
        }
        if (mode === 'um-por-vez' && raw.length >= 5) {
          w.narrate(
            'one-queue',
            L(`${raw.length} comandas esperando no trilho enquanto a prensa cozinha uma única carne.`, `${raw.length} orders waiting on the rail while the press cooks a single patty.`),
            L('Throughput limitado a uma requisição por ciclo: com chegada maior que a vazão, a fila cresce sem limite.', 'Throughput capped at one request per cycle: when arrivals exceed capacity, the queue grows without bound.'),
            'bad',
            16,
          );
        }
        if (!cook.busy) plan();
        pickup.tick(dt);
        impatient(w, line, dt, 28, (c) => {
          lost++;
          s.out(c);
        });
        while (outTimes.length && w.t - outTimes[0] > 30) outTimes.shift();
        const perMin = w.t > 30 ? outTimes.length * 2 : Math.round((outTimes.length * 60) / Math.max(10, w.t));
        w.stat('wait', L('Espera média', 'Average wait'), secs(pickup.avg), pickup.avg > 40 ? 'bad' : pickup.avg > 25 ? 'warn' : 'good');
        w.stat('rate', L('Lanches por minuto', 'Burgers per minute'), perMin, perMin >= 12 ? 'good' : perMin <= 5 ? 'warn' : undefined);
        w.stat('slots', L('Lugares da prensa em uso', 'Press spots in use'), `${countOf(pm)}/8`);
        w.stat('idle', L('Lugares parados sob a tampa', 'Spots idle under the lid'), secs(idleSlotSecs), mode === 'lote-continuo' ? undefined : idleSlotSecs > 30 ? 'warn' : undefined);
        w.stat('rail', L('Comandas no trilho', 'Orders on the rail'), raw.length, raw.length >= 6 ? 'warn' : undefined);
        w.stat('served', L('Clientes atendidos', 'Customers served'), pickup.served, 'good');
        w.stat('lost', L('Desistiram', 'Gave up'), lost + pickup.gaveUp, lost + pickup.gaveUp ? 'bad' : undefined);
      },
    };
  },
};

export const ESCALA_SCENARIOS: ScenarioDef[] = [escala, zonas, caos, implantacao, chapasExtras, lote];
