import type { Prop, ScenarioDef, Ticket, Vec } from '../engine/types';
import { L, P, qty } from '../engine/types';
import { COLORS, counterRow, customerLook, patience, shop, staff } from '../engine/kit';
import { Actor, go, Line, run, until, wait } from '../engine/world';

// ------------------------------------------------------------------ cache (warmer)
interface Flavor {
  name: L;
  color: string;
  weight: number;
}

const FLAVORS: Flavor[] = [
  { name: L('X-Clássico', 'X-Classic'), color: '#f0c75a', weight: 5 },
  { name: L('X-Bacon', 'X-Bacon'), color: '#d6453d', weight: 2.2 },
  { name: L('X-Salada', 'X-Salad'), color: '#5fae57', weight: 1.6 },
  { name: L('X-Frango', 'X-Chicken'), color: '#e8833a', weight: 1.1 },
  { name: L('X-Veggie', 'X-Veggie'), color: '#2fa59a', weight: 0.7 },
  { name: L('X-Picanha', 'X-Picanha'), color: '#8e5cc4', weight: 0.6 },
  { name: L('X-Peixe', 'X-Fish'), color: '#40a3d8', weight: 0.5 },
];

interface Slot {
  fresh: number;
  color: string;
  f: number;
  dead?: boolean;
}

interface Job {
  f: number;
  n: number;
  done: boolean;
  started: boolean;
  p: number;
  plan?: boolean;
  ticket: Ticket;
}

type Phase = 'idle' | 'order' | 'lookup' | 'grill' | 'wait' | 'deliver';

interface Reg {
  i: number;
  x: number;
  home: Vec;
  est: Vec;
  gspot: Vec;
  cashier: Actor;
  line: Line;
  cust: Actor | null;
  phase: Phase;
}

export const estufa: ScenarioDef = {
  id: 'estufa',
  group: 'estufa',
  icon: '🔥',
  title: L('A estufa de passagem com 6 vagas', 'The 6-slot pass-through warmer'),
  simulators: ['cache'],
  concepts: ['Cache-Aside (lazy loading)', 'Write-Through', 'Cache Hit / Cache Miss', 'TTL', 'LRU eviction', 'Cache Stampede', 'Request coalescing (lock)'],
  size: { w: 16, h: 12 },
  modes: [
    {
      id: 'aside',
      label: L('Caixa olha a estufa', 'Cashier checks the warmer'),
      kitchen: L(
        'O caixa olha primeiro na estufa aquecida. Se houver o lanche embrulhado, entrega na hora; se a vaga estiver vazia, vai até a chapa, espera assar (bem mais lento) e, na volta, deixa o lanche extra do lote na estufa.',
        'The cashier first looks in the heated warmer. If the wrapped burger is there, it is handed over at once; if the slot is empty, he walks to the grill, waits for it to cook (much slower) and, on the way back, leaves the extra burger of the batch in the warmer.',
      ),
      system: L(
        'Cache-Aside (lazy loading): a aplicação consulta o cache; no Cache Hit responde da memória; no Cache Miss lê do banco (lento) e ela mesma grava o valor no cache para as próximas leituras.',
        'Cache-Aside (lazy loading): the application checks the cache; on a Cache Hit it answers from memory; on a Cache Miss it reads the database (slow) and writes the value into the cache itself for later reads.',
      ),
    },
    {
      id: 'write-through',
      label: L('Chapa abastece a estufa', 'Grill stocks the warmer'),
      kitchen: L(
        'Todo lanche que sai da chapa vai primeiro para a estufa, levado pelo próprio chapeiro. O caixa nunca busca na chapa: só pega na estufa, e quando falta um sabor ele pendura a comanda e espera ali mesmo.',
        'Every burger that leaves the grill goes into the warmer first, carried by the grill cook himself. The cashier never collects at the grill: he only takes from the warmer, and when a flavour is missing he clips the order and waits right there.',
      ),
      system: L(
        'Write-Through: cada escrita passa pelo cache e pelo banco na mesma operação. O cache fica sempre quente e coerente com a fonte, ao custo de escritas mais lentas e de guardar dados que talvez ninguém leia.',
        'Write-Through: every write goes through the cache and the database in the same operation. The cache stays warm and consistent with the source, at the cost of slower writes and of storing data nobody may read.',
      ),
    },
    {
      id: 'validade-e-vaga',
      label: L('Reloginho e vaga cheia', 'Freshness clock and full slots'),
      kitchen: L(
        'Cada lanche na estufa tem um reloginho de frescor: quando zera, o pão murcha e o estufeiro joga fora. Com as 6 vagas cheias, para entrar um lanche novo ele retira o sabor que está há mais tempo sem ninguém pedir (ver a lousa).',
        'Each burger in the warmer has a freshness clock: when it runs out, the bun wilts and the warmer helper throws it away. With all 6 slots full, to fit a new burger he removes the flavour nobody has asked for the longest (see the chalkboard).',
      ),
      system: L(
        'TTL: cada entrada expira após um tempo de vida, limitando dados velhos. LRU (Least Recently Used): com o cache cheio, a política de remoção descarta a chave acessada há mais tempo.',
        'TTL: each entry expires after a time to live, bounding staleness. LRU (Least Recently Used): with the cache full, the eviction policy drops the key accessed longest ago.',
      ),
    },
    {
      id: 'corrida',
      label: L('Quatro caixas gritam juntos', 'Four registers shout at once'),
      kitchen: L(
        'Quatro caixas dividem a mesma estufa. Quando o X-Clássico acaba no mesmo segundo em que os quatro atendem esse pedido, todos gritam para a chapa ao mesmo tempo e os chapeiros afogam em lotes repetidos. Com a regra “um só pede, os outros esperam”, só o primeiro vai à chapa e os demais aguardam o lote dele na estufa.',
        'Four registers share the same warmer. When the X-Classic runs out in the very second all four are taking that order, everyone shouts at the grill at once and the cooks drown in duplicate batches. With the rule “one asks, the others wait”, only the first goes to the grill and the rest wait for that batch at the warmer.',
      ),
      system: L(
        'Cache Stampede (thundering herd): uma chave quente expira e muitas requisições sofrem miss simultâneo, todas recalculando no banco. Correção: request coalescing / lock — só uma busca a origem, as outras esperam o resultado.',
        'Cache Stampede (thundering herd): a hot key expires and many requests miss at once, all recomputing against the database. Fix: request coalescing / lock — only one goes to the origin, the others wait for its result.',
      ),
    },
  ],
  actions: [
    { id: 'esgotar', icon: '🍔', label: L('Esgotar o X-Clássico', 'Sell out the X-Classic'), modes: ['corrida'] },
    { id: 'um-so', icon: '✋', label: L('Um só pede, os outros esperam', 'One asks, the others wait'), modes: ['corrida'] },
  ],
  build(w, mode) {
    const wt = mode === 'write-through';
    const vv = mode === 'validade-e-vaga';
    const corrida = mode === 'corrida';
    const flavors = vv ? FLAVORS : FLAVORS.slice(0, 5);
    const weights = vv ? [3, 2, 1.6, 1.2, 1, 0.8, 0.7] : flavors.map((f) => f.weight);
    const TTL = vv ? 20 : wt ? 26 : 34;
    const BATCH = 3;

    const s = shop(w, { sign: L('Lanchonete Brasa & Pão', 'Brasa & Bun Diner') });
    s.roomProp.zones = [
      { x: 1, y: 1, w: 14, d: 2, floor: 'kitchen' },
      { x: 1, y: 3, w: 5, d: 1, floor: 'kitchen' },
    ];

    // --- kitchen: two griddles, ticket rail, buns, bin
    const grills = [2, 4].map((x) => w.add<Prop>({ kind: 'griddle', x, y: 1, w: 2, d: 1, patties: [], slots: 6 }));
    const rail = w.add<Prop>({ kind: 'rail', x: 2, y: 1, w: 4, face: 'x', z: 1.6, tickets: [] as Ticket[], max: 8 });
    w.add({ kind: 'sign', x: 2.6, y: 1, z: 1.98, len: 2.8, text: L('Chapa', 'Grill') });
    counterRow(w, 6, 1, 4, 'x');
    w.add({ kind: 'basket', x: 6, y: 1, z: 0.9, items: 5, item: 'bread' });
    w.add({ kind: 'board', x: 7, y: 1, z: 0.9 });
    w.add({
      kind: 'chalk',
      x: 7.7,
      y: 1,
      z: 0.98,
      len: 2.1,
      h: 0.95,
      face: 'x',
      title: L('Cardápio', 'Menu'),
      lines: flavors.slice(0, 3).map((f) => ({ t: f.name, c: f.color })),
    });
    w.add({ kind: 'crate', x: 11.6, y: 1.2, s: 0.62, color: '#6d7a8c', label: L('Lixo', 'Bin') });
    w.add({ kind: 'shelf', x: 12.8, y: 1, w: 2, d: 1, items: Array.from({ length: 6 }, (_, k) => ({ color: k % 2 ? '#d6a05a' : '#c98d66' })) });

    // --- the pass counter with the warmer
    counterRow(w, 6, 3, 8, 'x');
    const est = w.add<Prop>({ kind: 'estufa', x: 6.4, y: 3, w: 4, d: 1, z: 0.9, cols: 6, slots: Array(6).fill(null) as (Slot | null)[], flash: -1 });
    w.add({ kind: 'sign', x: 7.3, y: 3.05, z: 1.78, len: 2.2, text: L('Estufa', 'Warmer'), color: '#c8433b' });
    const slots = est.slots as (Slot | null)[];
    const board = vv
      ? w.add<Prop>({ kind: 'chalk', x: 10.55, y: 3, z: 0.95, len: 2.9, h: 1.42, face: 'x', title: L('Último pedido de cada sabor', 'Last order of each flavour'), lines: [] })
      : null;
    const sand = corrida ? w.add<Prop>({ kind: 'hourglass', x: 10.45, y: 3, z: 0.9, p: 0, hidden: true }) : null;
    const flag = corrida ? w.add<Prop>({ kind: 'sign', x: 11.1, y: 3.05, z: 1.15, len: 1.8, hang: false, up: false, color: '#e8b931', ink: '#3a2a18', text: L('Já pedido na chapa', 'Already asked at the grill') }) : null;

    // --- front counter and registers
    counterRow(w, 2, 5, 12, 'x', 'red');
    const xs = corrida ? [3, 6, 10, 13] : [4, 11];
    const estX = corrida ? [7.2, 8.0, 8.8, 9.6] : [7.6, 9.2];
    const M = P(5.55, 4.4);
    const regs: Reg[] = xs.map((x, i) => {
      w.add<Prop>({ kind: 'register', x, y: 5, z: 0.9, label: String(i + 1) });
      w.add({ kind: 'sign', x: x - 0.2, y: 5, z: 1.75, len: 1.4, text: L(`Caixa ${i + 1}`, `Register ${i + 1}`) });
      const home = P(x + 0.5, 4.45);
      return {
        i,
        x,
        home,
        est: P(estX[i], 4.45),
        gspot: P(1.9 + 0.85 * i, 3.55),
        cashier: staff(w, 'cashier', home, 3.3),
        line: new Line([P(x + 0.5, 6.35), P(x + 0.5, 8.5)], 0.7),
        cust: null,
        phase: 'idle',
      };
    });
    w.add({ kind: 'plant', x: 1.1, y: 7.7 });
    w.add({ kind: 'plant', x: 14.1, y: 7.7 });

    // --- staff
    const cooks = grills.map((g, i) => {
      const home = P(3 + i * 2, 2.35);
      return { a: staff(w, 'cook', home), g, home, job: null as Job | null, t: 0 };
    });
    const runnerHome = P(10.7, 2.45);
    const runner = staff(w, 'runner', runnerHome, 2.4);
    runner.data.name = L('Estufeiro', 'Warmer helper');

    // --- state
    const jobs: Job[] = [];
    const lastAsked: number[] = flavors.map(() => -60);
    const pending = new Map<number, Job>();
    const runnerJobs: { k: number; color: string; ref?: Slot }[] = [];
    let coalesce = false;
    let hits = 0;
    let misses = 0;
    let discards = 0;
    let gaveUp = 0;
    let served = 0;
    let orderNo = 10;
    let flashLeft = 0;

    const colX = (k: number) => 6.86 + 0.617 * k;
    const backSpot = (k: number) => P(colX(k), 2.45);
    const binSpot = P(12.1, 2.45);
    const nm = (f: number) => flavors[f].name;

    const pickFlavor = (): number => {
      const total = weights.reduce((a, b) => a + b, 0);
      let r = w.random() * total;
      for (let k = 0; k < weights.length; k++) {
        r -= weights[k];
        if (r <= 0) return k;
      }
      return 0;
    };
    const findFresh = (f: number) => slots.findIndex((x) => !!x && x.f === f && !x.dead);
    const flash = (k: number) => {
      est.flash = k;
      flashLeft = 0.8;
    };
    const route = (a: Actor, to: Vec): Vec[] => {
      const crossing = (a.y < 4 && to.y >= 4 && to.x > 5.6) || (a.y >= 4 && to.y < 4 && a.x > 5.6);
      return crossing ? [M, to] : [to];
    };

    const lruIndex = (): number => {
      let best = -1;
      slots.forEach((x, k) => {
        if (!x) return;
        if (best < 0) {
          best = k;
          return;
        }
        const b = slots[best]!;
        const score = x.dead ? -999 : lastAsked[x.f];
        const bScore = b.dead ? -999 : lastAsked[b.f];
        if (score < bScore || (score === bScore && x.fresh < b.fresh)) best = k;
      });
      return best;
    };

    const insert = (f: number) => {
      let k = slots.findIndex((x) => x === null);
      if (k < 0) {
        k = lruIndex();
        const old = slots[k]!;
        runnerJobs.push({ k, color: old.color });
        const idle = Math.round(w.t - lastAsked[old.f]);
        w.narrate(
          'lru',
          L(
            `Estufa cheia (6 vagas). Para caber o ${nm(f).pt}, o estufeiro tirou o ${nm(old.f).pt}, o sabor que está há mais tempo sem ninguém pedir${idle < 200 ? ` (${idle} s)` : ''}.`,
            `Warmer full (6 slots). To fit the ${nm(f).en}, the helper pulled the ${nm(old.f).en}, the flavour nobody has asked for the longest${idle < 200 ? ` (${idle} s)` : ''}.`,
          ),
          L(
            'Remoção LRU: com o cache na capacidade máxima, sai a chave usada há mais tempo para dar lugar à nova. Chaves quentes ficam; as frias saem primeiro.',
            'LRU eviction: with the cache at capacity, the least recently used key leaves to make room for the new one. Hot keys stay; cold ones go first.',
          ),
          'warn',
          vv ? 9 : 16,
        );
      }
      slots[k] = { fresh: 1, color: flavors[f].color, f };
      flash(k);
    };

    const addTicket = (job: Job, priority: boolean) => {
      const tickets = rail.tickets as Ticket[];
      if (priority) {
        jobs.unshift(job);
        tickets.unshift(job.ticket);
      } else {
        jobs.push(job);
        tickets.push(job.ticket);
      }
      if (tickets.length > 8) tickets.splice(8);
    };
    const removeTicket = (job: Job) => {
      const tickets = rail.tickets as Ticket[];
      const i = tickets.indexOf(job.ticket);
      if (i >= 0) tickets.splice(i, 1);
      const j = jobs.indexOf(job);
      if (j >= 0) jobs.splice(j, 1);
    };
    const newJob = (f: number, n: number, plan = false): Job => ({
      f,
      n,
      done: false,
      started: false,
      p: 0,
      plan,
      ticket: { n: plan ? undefined : ++orderNo % 100, color: flavors[f].color },
    });

    const tryTake = (r: Reg, f: number): boolean => {
      const k = findFresh(f);
      if (k < 0) return false;
      slots[k] = null;
      flash(k);
      r.cashier.hold('burger', flavors[f].color);
      return true;
    };

    const deliver = (r: Reg) => {
      r.phase = 'deliver';
      r.cashier.now(
        go(...route(r.cashier, r.home)),
        run(() => {
          const c = r.cust;
          r.cashier.drop();
          r.phase = 'idle';
          r.cust = null;
          if (!c || c.gone) return;
          const f = c.data.f as number;
          c.hold('burger', flavors[f].color);
          c.mood = w.t - (c.data.orderT as number) > 13 ? 'angry' : 'happy';
          served++;
          r.line.leave(c);
          c.data.done = true;
          s.out(c, [P(c.x, 7.4)]);
        }),
      );
    };

    const goGrill = (r: Reg, f: number) => {
      r.phase = 'grill';
      const job = newJob(f, wt ? 2 : BATCH);
      if (corrida && coalesce) pending.set(f, job);
      const a = r.cashier;
      const post = run(() => {
        addTicket(job, wt);
        a.say(L(`Sai ${job.n > 1 ? `um lote de ${job.n}` : 'um'} ${nm(f).pt}!`, `${job.n > 1 ? `A batch of ${job.n}` : 'One'} ${nm(f).en}, please!`), 1.6);
        a.pose = 'point';
      });
      if (wt) {
        a.now(
          go(...route(a, r.gspot)),
          post,
          wait(0.5),
          run(() => (a.pose = undefined)),
          go(M, r.est),
          run(() => a.think('⏳', 2)),
          until((dt) => {
            a.data.waitEst = (a.data.waitEst ?? 0) + dt;
            return tryTake(r, f) || a.data.waitEst > 14;
          }),
          run(() => {
            a.data.waitEst = 0;
            if (a.carry) deliver(r);
            else lookup(r, false);
          }),
        );
        return;
      }
      a.now(
        go(...route(a, r.gspot)),
        post,
        wait(0.5),
        run(() => (a.pose = undefined)),
        until(() => job.done),
        run(() => a.hold(job.n > 1 ? 'tray' : 'burger', flavors[f].color)),
        ...(job.n > 1
          ? [
              go(M, r.est),
              wait(0.4, 'work'),
              run(() => {
                for (let k = 1; k < job.n; k++) insert(f);
                if (pending.get(f) === job) pending.delete(f);
                a.hold('burger', flavors[f].color);
                w.narrate(
                  'fill',
                  L(
                    `Na volta da chapa, o Caixa ${r.i + 1} deixou ${job.n - 1} ${nm(f).pt} do lote na estufa para os próximos clientes.`,
                    `Back from the grill, Register ${r.i + 1} left ${job.n - 1} ${nm(f).en} from the batch in the warmer for the next customers.`,
                  ),
                  L(
                    'Cache-Aside: depois do miss, é a própria aplicação que grava o valor lido do banco no cache. Só entra no cache o que alguém já pediu.',
                    'Cache-Aside: after the miss, the application itself writes the value read from the database into the cache. Only what someone asked for gets cached.',
                  ),
                  'info',
                  18,
                );
              }),
            ]
          : []),
        run(() => deliver(r)),
      );
    };

    function lookup(r: Reg, count = true) {
      const c = r.cust;
      if (!c || c.gone) {
        r.cust = null;
        r.phase = 'idle';
        r.cashier.now(go(...route(r.cashier, r.home)));
        return;
      }
      const f = c.data.f as number;
      if (tryTake(r, f)) {
        hits++;
        w.narrate(
          'hit',
          L(
            `O Caixa ${r.i + 1} abriu a estufa, pegou um ${nm(f).pt} embrulhado e entregou na hora.`,
            `Register ${r.i + 1} opened the warmer, grabbed a wrapped ${nm(f).en} and handed it over at once.`,
          ),
          L('Cache Hit: o dado estava na memória rápida; a resposta não precisou tocar no banco (a chapa).', 'Cache Hit: the data was in fast memory; the answer never touched the database (the grill).'),
          'good',
          16,
        );
        deliver(r);
        return;
      }
      if (count) misses++;
      const p = pending.get(f);
      if (corrida && coalesce && p && !p.done) {
        r.phase = 'wait';
        p.n = Math.min(6, p.n + 1);
        r.cashier.think('⏳', 2.5);
        r.cashier.say(L('Já pediram, eu espero o lote!', 'Already asked, I’ll wait for the batch!'), 1.6);
        w.narrate(
          'coalesce',
          L(
            `O ${nm(f).pt} acabou, mas a ampulheta na estufa mostra que um colega já pediu o lote. O Caixa ${r.i + 1} espera ali em vez de gritar para a chapa.`,
            `The ${nm(f).en} ran out, but the hourglass on the warmer shows a colleague already asked for a batch. Register ${r.i + 1} waits there instead of shouting at the grill.`,
          ),
          L(
            'Request coalescing: a primeira requisição que sofreu miss pega o lock e busca a origem; as demais se inscrevem no mesmo resultado em vez de bater no banco.',
            'Request coalescing: the first request that missed takes the lock and fetches from the origin; the others subscribe to the same result instead of hitting the database.',
          ),
          'good',
          10,
        );
        r.cashier.now(
          until(() => tryTake(r, f) || !pending.has(f)),
          run(() => (r.cashier.carry ? deliver(r) : lookup(r, false))),
        );
        return;
      }
      w.narrate(
        'miss',
        wt
          ? L(
              `Não havia ${nm(f).pt} na estufa: o Caixa ${r.i + 1} pendurou a comanda na chapa e voltou para esperar o chapeiro trazer o lanche para a estufa.`,
              `No ${nm(f).en} in the warmer: Register ${r.i + 1} clipped the order at the grill and went back to wait for the cook to bring it to the warmer.`,
            )
          : L(
              `A vaga do ${nm(f).pt} estava vazia: o Caixa ${r.i + 1} teve que ir até a chapa e esperar assar, bem mais devagar.`,
              `The ${nm(f).en} slot was empty: Register ${r.i + 1} had to walk to the grill and wait for it to cook, much slower.`,
            ),
        L(
          'Cache Miss: a chave não está no cache e a leitura cai no banco, pagando a latência completa da origem.',
          'Cache Miss: the key is not in the cache and the read falls through to the database, paying the full origin latency.',
        ),
        'warn',
        14,
      );
      goGrill(r, f);
    }

    const serve = (r: Reg) => {
      const c = r.cust!;
      const f = c.data.f as number;
      r.phase = 'order';
      c.data.orderT = w.t;
      lastAsked[f] = w.t;
      c.say(nm(f), 1.4);
      r.cashier.now(
        go(...route(r.cashier, r.home)),
        wait(0.6, 'talk'),
        run(() => (r.phase = 'lookup')),
        go(r.est),
        run(() => lookup(r)),
      );
    };

    const spawn = () => {
      const c = s.customer();
      const f = pickFlavor();
      c.data.f = f;
      c.badge = flavors[f].color;
      c.then(
        go(s.door, s.inside),
        run(() => {
          let best = regs[0];
          for (const r of regs) if (r.line.length < best.line.length) best = r;
          if (best.line.length >= 5) {
            gaveUp++;
            c.think('😩', 2);
            s.out(c);
            return;
          }
          best.line.join(c);
        }),
        until(() => !!c.data.done),
      );
    };

    // --- the grill cooks
    const planJob = (): Job | null => {
      if (!wt) return null;
      const free = slots.filter((x) => x === null).length;
      const coming = jobs.reduce((a, j) => a + j.n, 0) + cooks.reduce((a, k) => a + (k.a.data.away ? 2 : 0), 0);
      if (free - coming <= 0) return null;
      const counts = flavors.map((_, f) => slots.filter((x) => x && x.f === f && !x.dead).length);
      const options = flavors.map((_, f) => f).filter((f) => counts[f] < 2);
      if (!options.length) return null;
      const f = w.chance(0.65) ? options.reduce((a, b) => (weights[b] - counts[b] > weights[a] - counts[a] ? b : a)) : w.pick(options);
      const job = newJob(f, 2, true);
      addTicket(job, false);
      return job;
    };

    const cookTick = (dt: number) => {
      for (const k of cooks) {
        if (k.a.data.away) continue;
        if (!k.job) {
          const j = jobs.find((x) => !x.started) ?? planJob();
          if (j) {
            j.started = true;
            k.job = j;
            k.t = 0;
          }
        }
        const j = k.job;
        if (!j) {
          k.a.pose = undefined;
          k.g.patties = [];
          continue;
        }
        const waiting = jobs.filter((x) => !x.started).length;
        k.a.pose = waiting >= 3 && Math.sin(w.t * 2 + k.home.x) > 0.6 ? 'panic' : 'work';
        k.t += dt;
        const dur = 2 + 0.45 * j.n;
        j.p = Math.min(1, k.t / dur);
        k.g.patties = Array.from({ length: Math.min(6, j.n) }, () => ({ c: 0.1 + 0.8 * j.p }));
        if (w.chance(dt * 3)) w.puff(waiting >= 3 ? 'smoke' : 'steam', P(k.g.x + 1, 1.5), 1.05, 1);
        if (k.t < dur) continue;
        k.g.patties = [];
        removeTicket(j);
        k.job = null;
        if (!wt) {
          j.done = true;
          continue;
        }
        const a = k.a;
        a.data.away = true;
        a.pose = undefined;
        a.hold('tray', flavors[j.f].color);
        const free = slots.findIndex((x) => x === null);
        a.now(
          go(backSpot(free >= 0 ? free : lruIndex() >= 0 ? lruIndex() : 1)),
          wait(0.45, 'work'),
          run(() => {
            for (let n = 0; n < j.n; n++) insert(j.f);
            j.done = true;
            a.drop();
            w.narrate(
              j.plan ? 'wt-plan' : 'wt-order',
              j.plan
                ? L(
                    `O chapeiro terminou ${j.n} ${nm(j.f).pt} e levou direto para a estufa, antes de qualquer caixa pedir.`,
                    `The cook finished ${j.n} ${nm(j.f).en} and carried them straight to the warmer, before any register asked.`,
                  )
                : L(
                    `A comanda do ${nm(j.f).pt} ficou pronta: o chapeiro colocou o lote na estufa e o caixa pegou de lá.`,
                    `The ${nm(j.f).en} order is ready: the cook put the batch in the warmer and the cashier took it from there.`,
                  ),
              L(
                'Write-Through: a escrita atualiza cache e banco juntos. As leituras seguintes já encontram o dado no cache (sempre quente), e a escrita fica mais lenta porque faz os dois passos.',
                'Write-Through: the write updates cache and database together. Later reads find the data already cached (always warm), and the write is slower because it does both steps.',
              ),
              'info',
              14,
            );
          }),
          go(k.home),
          run(() => (a.data.away = false)),
        );
      }
    };

    // --- the warmer helper discards wilted and pulled-out burgers
    const runnerTick = () => {
      if (runner.busy || !runnerJobs.length) return;
      const job = runnerJobs.shift()!;
      if (job.ref && slots[job.k] !== job.ref) return;
      runner.now(
        go(backSpot(job.k)),
        wait(0.4, 'work'),
        run(() => {
          if (job.ref && slots[job.k] === job.ref) slots[job.k] = null;
          runner.hold('burger', job.color);
        }),
        go(binSpot),
        wait(0.3, 'work'),
        run(() => {
          runner.drop();
          discards++;
          w.puff('drop', P(12.1, 1.7), 0.6, 4);
        }),
        go(runnerHome),
      );
    };

    const intro: Record<string, [L, L]> = {
      aside: [
        L('A estufa começa vazia. Cada caixa olha primeiro nela; o que faltar, vai buscar na chapa e deixa o extra do lote na estufa.', 'The warmer starts empty. Each cashier checks it first; whatever is missing he fetches from the grill, leaving the batch’s extra in the warmer.'),
        L('Cache frio: no começo quase tudo é miss. A taxa de acerto sobe à medida que a aplicação popula o cache.', 'Cold cache: at first almost everything misses. The hit rate climbs as the application populates the cache.'),
      ],
      'write-through': [
        L('Nesta casa, a chapa abastece a estufa: tudo o que é assado passa por ela antes de chegar ao cliente.', 'In this place the grill stocks the warmer: everything cooked passes through it before reaching a customer.'),
        L('Write-Through: o caminho de escrita sempre atualiza o cache, então as leituras quase nunca vão à origem.', 'Write-Through: the write path always updates the cache, so reads almost never go to the origin.'),
      ],
      'validade-e-vaga': [
        L('Sete sabores disputam só 6 vagas, e cada lanche tem um reloginho de frescor curto. Olhe a lousa: ela mostra há quanto tempo cada sabor foi pedido.', 'Seven flavours compete for only 6 slots, and each burger has a short freshness clock. Watch the chalkboard: it shows how long ago each flavour was ordered.'),
        L('Capacidade limitada + TTL: o cache precisa decidir o que expira e o que é removido. A lousa é a lista de recência que o LRU consulta.', 'Bounded capacity + TTL: the cache must decide what expires and what gets evicted. The chalkboard is the recency list LRU consults.'),
      ],
      corrida: [
        L('Quatro caixas, uma estufa, e quase todo mundo quer o X-Clássico. Use “Esgotar o X-Clássico” para ver o que acontece quando ele some de uma vez.', 'Four registers, one warmer, and almost everyone wants the X-Classic. Use “Sell out the X-Classic” to see what happens when it vanishes at once.'),
        L('Chave quente compartilhada por muitos clientes do cache: o momento perigoso é quando ela expira.', 'A hot key shared by many cache clients: the dangerous moment is when it expires.'),
      ],
    };
    w.narrate('intro', intro[mode][0], intro[mode][1]);
    if (wt || corrida) {
      [0, 1, 0, 2, 1, 3].forEach((f) => insert(f % flavors.length));
      est.flash = -1;
    }

    return {
      act(id) {
        if (id === 'um-so') {
          coalesce = !coalesce;
          if (!coalesce) pending.clear();
          w.narrate(
            'um-so-' + coalesce,
            coalesce
              ? L('Regra nova no quadro: quando um sabor acaba, só o primeiro caixa pede à chapa e coloca a ampulheta na estufa; os outros esperam o lote dele.', 'New rule on the board: when a flavour runs out, only the first cashier asks the grill and puts the hourglass on the warmer; the others wait for that batch.')
              : L('A regra foi retirada: cada caixa volta a gritar para a chapa por conta própria.', 'The rule was dropped: each cashier shouts at the grill on his own again.'),
            coalesce
              ? L('Lock / single-flight: uma única busca na origem por chave; as requisições concorrentes aguardam o mesmo resultado.', 'Lock / single-flight: a single origin fetch per key; concurrent requests await the same result.')
              : L('Sem coalescing, N misses simultâneos viram N consultas idênticas ao banco.', 'Without coalescing, N simultaneous misses become N identical database queries.'),
            coalesce ? 'good' : 'warn',
            1,
          );
          return;
        }
        if (id !== 'esgotar') return;
        slots.forEach((x, k) => {
          if (x && x.f === 0) {
            slots[k] = null;
            w.puff('steam', P(colX(k), 3.5), 1.3, 3);
          }
        });
        for (const r of regs) {
          if (r.phase !== 'idle' && r.phase !== 'order' && r.phase !== 'lookup') continue;
          if (!r.cust || r.cust.gone) {
            const c = s.customer();
            const front = r.line.spot(0);
            c.x = front.x;
            c.y = front.y;
            c.then(until(() => !!c.data.done));
            r.line.members.unshift(c);
            r.line.layout();
            r.cust = c;
          }
          r.cust.data.f = 0;
          r.cust.badge = flavors[0].color;
          serve(r);
        }
        w.narrate(
          'esgotou',
          L('Uma mesa grande levou todos os X-Clássico da estufa, e no mesmo segundo os quatro caixas receberam pedidos de X-Clássico.', 'A big table took every X-Classic from the warmer, and in the same second all four registers got X-Classic orders.'),
          L('A chave mais quente sumiu do cache (expirou ou foi removida) exatamente quando muitas requisições concorrentes a procuram.', 'The hottest key left the cache (expired or evicted) exactly when many concurrent requests look for it.'),
          'warn',
          1,
        );
      },
      tick(dt) {
        for (let n = w.arrivals(dt, corrida ? 1.1 : vv ? 0.95 : 0.7); n > 0; n--) spawn();

        // freshness clocks
        slots.forEach((x, k) => {
          if (!x || x.dead) return;
          x.fresh -= dt / TTL;
          if (x.fresh > 0) return;
          x.fresh = 0;
          x.dead = true;
          runnerJobs.push({ k, color: x.color, ref: x });
          w.narrate(
            'ttl',
            L(
              `O reloginho de frescor do ${nm(x.f).pt} zerou: o pão murchou e o estufeiro vai jogar o lanche fora.`,
              `The ${nm(x.f).en}’s freshness clock ran out: the bun wilted and the helper will throw it away.`,
            ),
            L(
              wt
                ? 'TTL expirado. Em write-through isso é comum: a cozinha grava no cache itens que nunca foram lidos, e eles expiram sem uso.'
                : 'TTL expirado: a entrada sai do cache para não servir dado velho; o próximo acesso a essa chave será um miss.',
              wt
                ? 'TTL expired. With write-through this is common: the kitchen writes items nobody ever reads, and they expire unused.'
                : 'TTL expired: the entry leaves the cache so stale data isn’t served; the next access to that key will miss.',
            ),
            'bad',
            vv ? 9 : 14,
          );
        });
        if (flashLeft > 0) {
          flashLeft -= dt;
          if (flashLeft <= 0) est.flash = -1;
        }

        for (const r of regs) {
          if (!r.cust && r.phase === 'idle' && !r.cashier.busy) {
            const c = r.line.frontReady();
            if (c) {
              r.cust = c;
              serve(r);
            }
          }
          if (r.cashier.pose === 'point' && !r.cashier.bubble) r.cashier.pose = undefined;
          for (const c of [...r.line.members]) {
            if (c === r.cust) {
              patience(w, c, 13, dt);
              continue;
            }
            if (patience(w, c, 18, dt) && c.data.waited > 30) {
              r.line.leave(c);
              c.data.done = true;
              gaveUp++;
              s.out(c);
              w.narrate(
                'gave-up',
                L(`Um cliente cansou de esperar na fila do Caixa ${r.i + 1} e foi embora.`, `A customer got tired of waiting in Register ${r.i + 1}’s line and left.`),
                L('Quando a origem fica lenta, a fila cresce e clientes desistem: o cache existe para que a maioria nem precise esperar a origem.', 'When the origin is slow the queue grows and clients give up: the cache exists so most of them never wait on the origin.'),
                'bad',
                12,
              );
            }
          }
        }

        cookTick(dt);
        runnerTick();

        // stampede on the grill
        const dup = new Map<number, number>();
        for (const j of jobs) if (!j.plan) dup.set(j.f, (dup.get(j.f) ?? 0) + 1);
        const worst = Math.max(0, ...dup.values());
        if (worst >= 3) {
          const f = [...dup.entries()].find(([, n]) => n === worst)![0];
          w.narrate(
            'stampede',
            L(
              `${worst} caixas gritaram “sai um ${nm(f).pt}!” quase juntos: a chapa recebeu ${worst} lotes iguais e os chapeiros não dão conta.`,
              `${worst} cashiers shouted “one ${nm(f).en}!” almost together: the grill got ${worst} identical batches and the cooks can’t keep up.`,
            ),
            L(
              'Cache Stampede: vários misses simultâneos da mesma chave viram consultas duplicadas na origem, que fica sobrecarregada justamente no pico. Depois, o cache ainda é inundado com cópias da mesma chave.',
              'Cache Stampede: many simultaneous misses on one key become duplicate origin queries, overloading it right at the peak. Afterwards the cache is flooded with copies of the same key.',
            ),
            'bad',
            10,
          );
        }

        if (sand && flag) {
          const job = pending.get(0) ?? [...pending.values()][0];
          sand.hidden = !coalesce;
          sand.p = job ? job.p : 0;
          flag.up = !!job;
        }
        if (board) {
          const present = [...new Set(slots.filter((x): x is Slot => !!x && !x.dead).map((x) => x.f))];
          present.sort((a, b) => lastAsked[a] - lastAsked[b]);
          board.lines = present.slice(0, 5).map((f, k) => {
            const ago = w.t - lastAsked[f];
            const txt = ago > 99 ? L(`${nm(f).pt} — nunca`, `${nm(f).en} — never`) : L(`${nm(f).pt} — há ${Math.round(ago)} s`, `${nm(f).en} — ${Math.round(ago)} s ago`);
            return { t: txt, c: k === 0 && present.length >= 5 ? '#ff9a7a' : flavors[f].color };
          });
        }

        const total = hits + misses;
        w.every('rate', 24, () => {
          if (total < 6) return;
          const pct = Math.round((hits / total) * 100);
          w.narrate(
            'rate',
            L(`Até agora, ${pct}% dos clientes receberam o lanche direto da estufa.`, `So far ${pct}% of customers got their burger straight from the warmer.`),
            L(`Taxa de acerto (hit ratio) = ${pct}%. Cada ponto a mais é carga a menos na origem e espera menor para o usuário.`, `Hit ratio = ${pct}%. Every extra point is less origin load and a shorter wait for the user.`),
            pct >= 60 ? 'good' : 'info',
            1,
          );
        });

        w.stat('hit', L('Entregues na hora', 'Handed over at once'), hits, 'good');
        w.stat('miss', L('Tiveram que esperar a chapa', 'Had to wait for the grill'), misses, misses ? 'warn' : undefined);
        w.stat('rate', L('Saíram da estufa', 'Came from the warmer'), total ? `${Math.round((hits / total) * 100)}%` : '—');
        w.stat('disc', L('Descartados', 'Thrown away'), discards, discards ? 'bad' : undefined);
        if (corrida) w.stat('dup', L('Lotes iguais na chapa', 'Identical batches on the grill'), worst, worst >= 3 ? 'bad' : undefined);
        if (corrida) w.stat('rule', L('Regra “um só pede”', '“One asks” rule'), coalesce ? '✔' : '✘', coalesce ? 'good' : undefined);
        w.stat('served', L('Clientes atendidos', 'Customers served'), served);
        if (gaveUp) w.stat('gave', L('Desistiram', 'Gave up'), gaveUp, 'bad');
      },
    };
  },
};

// ------------------------------------------------------------------ CDN (food trucks)
type Item = 'dia' | 'bacon' | 'raro';

interface Truck {
  i: number;
  name: L;
  prop: Prop;
  board: Prop;
  att: Actor;
  line: Line;
  stock: { dia: number; bacon: number };
  dv: number;
  cur: Actor | null;
  left: number;
  pulling: boolean;
  moto: Vec[];
  spawns: { at: Vec; approach: Vec[] }[];
}

const COMBOS: L[] = [
  L('X-Clássico + fritas', 'X-Classic + fries'),
  L('X-Picanha + anéis', 'X-Picanha + rings'),
  L('X-Frango + salada', 'X-Chicken + salad'),
  L('X-Bacon + milkshake', 'X-Bacon + shake'),
];

export const foodTrucks: ScenarioDef = {
  id: 'food-trucks',
  group: 'estufa',
  icon: '🚚',
  title: L('Cozinha Central e food trucks nas esquinas', 'Central kitchen and corner food trucks'),
  simulators: ['cdn'],
  concepts: ['CDN', 'Edge / PoP', 'Origin server', 'Cache Hit at the edge', 'Origin pull', 'Purge / invalidation', 'Uncacheable content'],
  size: { w: 18, h: 13 },
  modes: [
    {
      id: 'so-matriz',
      label: L('Só a Cozinha Central', 'Central kitchen only'),
      kitchen: L(
        'Só existe a Cozinha Central, no canto de cima do bairro. Quem mora nas esquinas distantes atravessa ruas e praças inteiras, entra na fila da matriz e faz o caminho de volta com o lanche esfriando.',
        'Only the Central Kitchen exists, in the top corner of the neighbourhood. People from the far corners cross whole streets and plazas, queue at the main kitchen and walk all the way back while the burger cools.',
      ),
      system: L(
        'Sem CDN: todo usuário busca o conteúdo no servidor de origem. A distância (RTT) e a fila da origem somam latência, e a origem carrega 100% do tráfego.',
        'No CDN: every user fetches content from the origin server. Distance (RTT) and the origin’s queue add latency, and the origin carries 100% of the traffic.',
      ),
    },
    {
      id: 'com-food-trucks',
      label: L('Com food trucks', 'With food trucks'),
      kitchen: L(
        'Três food trucks ficam nas esquinas, perto de onde os clientes moram, abastecidos com os combos mais pedidos. Se um combo acaba, a moto da Cozinha Central traz mais. Pratos raros só existem na matriz, e quando o combo do dia muda, cada truck precisa trocar o estoque e a lousa.',
        'Three food trucks sit on the corners, close to where customers live, stocked with the most popular combos. When a combo runs out, the Central Kitchen’s motorbike brings more. Rare dishes exist only at the main kitchen, and when the combo of the day changes, each truck must swap its stock and its chalkboard.',
      ),
      system: L(
        'CDN: servidores de borda (PoPs) perto dos usuários guardam cópias do conteúdo popular. Hit na borda = resposta rápida; miss = origin pull. Conteúdo não cacheável vai à origem, e mudanças exigem purge/invalidação ou esperar o TTL.',
        'CDN: edge servers (PoPs) near users keep copies of popular content. Edge hit = fast answer; miss = origin pull. Uncacheable content goes to the origin, and changes need a purge/invalidation or waiting for the TTL.',
      ),
    },
  ],
  actions: [{ id: 'combo', icon: '📋', label: L('Mudar o combo do dia', 'Change the combo of the day') }],
  build(w, mode) {
    const trucksOn = mode === 'com-food-trucks';
    const W = 18;
    const H = 13;
    // --- the neighbourhood
    w.add({ kind: 'ground', x: 0, y: 0, w: W, d: H, style: 'grass' });
    w.add({ kind: 'ground', x: 12, y: 0, w: 6, d: 5.6, style: 'plaza' });
    w.add({ kind: 'ground', x: 12, y: 8.4, w: 6, d: 4.6, style: 'plaza' });
    w.add({ kind: 'ground', x: 0, y: 5.6, w: W, d: 0.8, style: 'sidewalk' });
    w.add({ kind: 'ground', x: 0, y: 7.6, w: W, d: 0.8, style: 'sidewalk' });
    w.add({ kind: 'ground', x: 9.2, y: 0, w: 0.8, d: 5.6, style: 'sidewalk' });
    w.add({ kind: 'ground', x: 11.2, y: 0, w: 0.8, d: 5.6, style: 'sidewalk' });
    w.add({ kind: 'ground', x: 9.2, y: 8.4, w: 0.8, d: 4.6, style: 'sidewalk' });
    w.add({ kind: 'ground', x: 11.2, y: 8.4, w: 0.8, d: 4.6, style: 'sidewalk' });
    w.add({ kind: 'ground', x: 0, y: 6.4, w: W, d: 1.2, style: 'street' });
    w.add({ kind: 'ground', x: 10, y: 0, w: 1.2, d: 6.4, style: 'street' });
    w.add({ kind: 'ground', x: 10, y: 7.6, w: 1.2, d: 5.4, style: 'street' });
    for (const [x, y] of [
      [0.4, 8.8],
      [7.6, 9],
      [1.2, 12],
      [6.8, 11.6],
      [16.8, -0.1],
    ])
      w.add({ kind: 'tree', x, y });
    w.add({ kind: 'bench', x: 13, y: 4.4, w: 2 });
    w.add({ kind: 'bench', x: 13, y: 12, w: 2 });
    w.add({ kind: 'bench', x: 5.6, y: 12.2, w: 2 });

    // --- the central kitchen (origin)
    const room = w.add<Prop>({
      kind: 'room',
      x: 1,
      y: 1,
      w: 7,
      d: 4,
      floor: 'checker',
      walls: 'nw',
      wall: '#e9dcc3',
      sign: L('Cozinha Central', 'Central Kitchen'),
      windows: [],
      lights: true,
    });
    room.zones = [{ x: 1, y: 1, w: 7, d: 1.6, floor: 'kitchen' }];
    w.add({ kind: 'griddle', x: 2, y: 1, w: 2, d: 1, patties: [{ c: 0.4 }, { c: 0.7 }, null, { c: 0.2 }] });
    w.add({ kind: 'fryer', x: 4, y: 1, busy: true });
    counterRow(w, 5, 1, 3, 'x');
    w.add({ kind: 'crate', x: 5, y: 1, z: 0.9, s: 0.5, color: '#c9a36a' });
    w.add({ kind: 'crate', x: 6, y: 1, z: 0.9, s: 0.5, color: '#c9a36a' });
    w.add({ kind: 'oven', x: 7, y: 1 });
    const chef = staff(w, 'chef', P(3, 2.3));
    const cook = staff(w, 'cook', P(5, 2.3));
    counterRow(w, 2, 3, 6, 'x', 'red');
    w.add<Prop>({ kind: 'register', x: 3, y: 3, z: 0.9 });
    w.add({ kind: 'tray', x: 5, y: 3, z: 0.9, items: ['burger', 'fries'] });
    w.add({ kind: 'sign', x: 2.6, y: 3, z: 1.75, len: 1.6, text: L('Pedidos', 'Orders') });
    const menuBoard = w.add<Prop>({
      kind: 'chalk',
      x: 1.9,
      y: 1,
      z: 1.0,
      len: 2.4,
      h: 0.9,
      face: 'x',
      title: L('Combo do dia', 'Combo of the day'),
      lines: [] as { t: L; c?: string }[],
    });
    const cashier = staff(w, 'cashier', P(3.5, 2.45));
    const mLine = new Line([P(3.5, 4.45), P(8.4, 4.45), P(8.6, 5.9), P(8.6, 8.0), P(6, 8)], 0.64);
    const motoPark = [P(8.7, 1.9), P(8.7, 3.3)];

    // --- food trucks (edges)
    const truckDefs = [
      {
        name: L('Truck Praça', 'Plaza Truck'),
        x: 14,
        y: 2,
        line: [P(16.75, 2.6), P(16.75, 5.2)],
        moto: [P(10.6, 2.2), P(13.3, 2.6)],
        spawns: [
          { at: P(18.5, 1.2), approach: [P(16.75, 1.2)] },
          { at: P(18.5, 4.6), approach: [P(17.5, 4.6)] },
          { at: P(13, -0.6), approach: [P(13, 1.3), P(16.75, 1.3)] },
        ],
      },
      {
        name: L('Truck Parque', 'Park Truck'),
        x: 2,
        y: 10,
        line: [P(4.75, 10.6), P(8.6, 10.6)],
        moto: [P(10.6, 2.2), P(10.6, 7), P(3, 7), P(3, 9.3)],
        spawns: [
          { at: P(-0.6, 12.4), approach: [P(4.75, 12.4)] },
          { at: P(-0.6, 9.2), approach: [P(5.2, 9.2)] },
          { at: P(4.5, 13.6), approach: [P(5.4, 12)] },
        ],
      },
      {
        name: L('Truck Esquina', 'Corner Truck'),
        x: 14,
        y: 10,
        line: [P(16.75, 10.6), P(16.75, 12.8)],
        moto: [P(10.6, 2.2), P(10.6, 7), P(13.3, 7), P(13.3, 10.6)],
        spawns: [
          { at: P(18.5, 9.4), approach: [P(16.75, 9.4)] },
          { at: P(18.5, 12.6), approach: [P(17.6, 12.6)] },
          { at: P(12.6, 13.6), approach: [P(12.6, 9.2), P(16.75, 9.2)] },
        ],
      },
    ];
    let version = 0;
    const trucks: Truck[] = truckDefs.map((d, i) => {
      const prop = w.add<Prop>({ kind: 'truck', x: d.x, y: d.y, w: 2, d: 1.2, stock: 0, name: d.name, open: true, color: i === 1 ? '#3f7cc4' : '#d6453d', hidden: !trucksOn });
      const board = w.add<Prop>({ kind: 'chalk', x: d.x + 0.2, y: d.y + 1.55, z: 0.55, len: 1.6, h: 0.62, face: 'x', standing: true, title: L('Combo do dia', 'Combo of the day'), lines: [], hidden: !trucksOn });
      const att = staff(w, 'cashier', P(d.x + 1.85, d.y + 0.6));
      att.data.name = L('Atendente do truck', 'Truck attendant');
      if (!trucksOn) att.gone = true;
      return {
        i,
        name: d.name,
        prop,
        board,
        att,
        line: new Line(d.line, 0.66),
        stock: { dia: 3, bacon: 2 },
        dv: 0,
        cur: null,
        left: 0,
        pulling: false,
        moto: d.moto,
        spawns: d.spawns,
      };
    });
    if (!trucksOn) {
      w.add({ kind: 'bench', x: 14, y: 2.4, w: 2 });
      w.add({ kind: 'bench', x: 2.2, y: 10.4, w: 2 });
      w.add({ kind: 'tree', x: 15, y: 10.2 });
    }
    const motos = motoPark.map((p) => {
      const a = staff(w, 'moto', p, 3.4);
      a.data.name = L('Moto de reabastecimento', 'Restock motorbike');
      const bike = w.add<Prop>({ kind: 'moto', x: p.x - 0.5, y: p.y - 0.3, depthBias: -0.3 });
      return { a, bike, home: p };
    });
    const motoJobs: { t: Truck; kind: 'pull' | 'purge' }[] = [];

    // --- state
    let served = 0;
    let atTruck = 0;
    let atCentral = 0;
    let pulls = 0;
    let stale = 0;
    let purged = 0;
    let gaveUp = 0;
    let totalTime = 0;

    const lane = (p: Vec) => (p.y < 6.4 ? 6.0 : 8.0);
    const toCentral = (p: Vec): Vec[] => [P(p.x, lane(p)), P(8.6, lane(p))];
    const homeFrom = (c: Actor): Vec[] => {
      const home = c.data.home as Vec;
      const y = lane(home);
      const start: Vec[] = c.y < 5 && c.x < 8.4 ? [P(c.x, 4.9), P(8.9, 4.9), P(8.9, y)] : [P(c.x, lane(c))];
      return [...start, P(home.x < 0 ? 0.3 : home.x > W ? W - 0.3 : home.x, y), home];
    };

    const finish = (c: Actor, where: 'truck' | 'central') => {
      served++;
      if (where === 'truck') atTruck++;
      else atCentral++;
      const dt = w.t - (c.data.born as number);
      totalTime += dt;
      c.hold('bag');
      c.data.done = true;
      if (c.mood !== 'angry') c.mood = dt > 30 ? 'angry' : 'happy';
    };

    const sendCentral = (c: Actor) => {
      c.now(
        go(...toCentral(c)),
        run(() => {
          if (mLine.length >= 13) {
            gaveUp++;
            c.mood = 'angry';
            c.think('😩', 2);
            c.leave(...homeFrom(c));
            return;
          }
          mLine.join(c);
        }),
        until(() => !!c.data.done),
        run(() => c.leave(...homeFrom(c))),
      );
    };

    const spawn = () => {
      const t = w.pick(trucks);
      const sp = w.pick(t.spawns);
      const c = w.spawn('customer', customerLook(w), P(sp.at.x, sp.at.y), 1.7 + w.random() * 0.4);
      c.data.home = sp.at;
      c.data.back = [...sp.approach].reverse().concat([sp.at]);
      c.data.born = w.t;
      const r = w.random();
      c.data.item = (r < 0.55 ? 'dia' : r < 0.8 ? 'bacon' : 'raro') as Item;
      if (c.data.item === 'raro') c.badge = COLORS.purple;
      if (!trucksOn) {
        sendCentral(c);
        return;
      }
      c.then(
        go(...sp.approach),
        run(() => {
          if (t.line.length >= 7) {
            c.think('😮‍💨', 2);
            sendCentral(c);
            return;
          }
          t.line.join(c);
        }),
        until(() => !!c.data.next),
      );
    };

    const updateBoards = () => {
      menuBoard.lines = [{ t: COMBOS[version % COMBOS.length], c: '#f6e7a8' }, { t: L('(feito aqui)', '(made here)'), c: '#b9c7b0' }];
      for (const t of trucks) {
        t.board.lines = [{ t: COMBOS[t.dv % COMBOS.length], c: t.dv === version ? '#f4f4ee' : '#ff9a7a' }];
        t.board.stale = t.dv !== version;
        t.prop.stock = t.stock.dia + t.stock.bacon;
      }
    };

    const requestMoto = (t: Truck, kind: 'pull' | 'purge') => {
      if (motoJobs.some((j) => j.t === t && j.kind === kind)) return;
      if (kind === 'pull' && t.pulling) return;
      if (kind === 'pull') t.pulling = true;
      motoJobs.push({ t, kind });
    };

    const motoTick = () => {
      for (const m of motos) {
        m.bike.x = m.a.x - 0.5;
        m.bike.y = m.a.y - 0.3;
        if (m.a.busy || !motoJobs.length) continue;
        const job = motoJobs.shift()!;
        const t = job.t;
        m.a.hold(job.kind === 'purge' ? 'envelope' : 'box', job.kind === 'purge' ? '#e8b931' : undefined);
        m.a.now(
          wait(job.kind === 'purge' ? 2.4 : 1, 'work'),
          go(...t.moto),
          run(() => {
            t.att.pose = 'work';
            m.a.say(job.kind === 'purge' ? L('Combo novo! Troca tudo!', 'New combo! Swap it all!') : L('Reposição da Central!', 'Restock from Central!'), 1.6);
          }),
          wait(1.1, 'work'),
          run(() => {
            t.att.pose = undefined;
            if (job.kind === 'purge' || t.dv !== version) {
              const old = t.dv !== version ? t.stock.dia : 0;
              purged += old;
              if (old) w.puff('drop', P(t.prop.x + 1, t.prop.y + 0.6), 1, 5);
              t.stock.dia = 4;
              t.dv = version;
              w.narrate(
                'purge-' + t.i,
                L(
                  `A moto chegou ao ${t.name.pt} com o aviso do combo novo: o atendente ${old ? `jogou fora ${qty(old, 'combo antigo', 'combos antigos')}, ` : ''}reabasteceu e reescreveu a lousa.`,
                  `The motorbike reached the ${t.name.en} with the new-combo notice: the attendant ${old ? `threw away ${qty(old, 'old combo', 'old combos')}, ` : ''}restocked and rewrote the chalkboard.`,
                ),
                L(
                  'Purge / invalidação: a origem manda a borda descartar a versão antiga; a partir daí a borda serve a versão nova. Sem purge, a borda só se atualizaria quando o TTL vencesse.',
                  'Purge / invalidation: the origin tells the edge to drop the old version; from then on the edge serves the new one. Without a purge the edge would only refresh when the TTL expired.',
                ),
                'good',
                4,
              );
            }
            if (job.kind === 'pull') {
              t.pulling = false;
              pulls++;
              t.stock.dia = Math.max(t.stock.dia, 4);
              t.stock.bacon = Math.max(t.stock.bacon, 3);
              w.narrate(
                'pull',
                L(
                  `A moto da Cozinha Central reabasteceu o ${t.name.pt}. O cliente que esperava na janela já pode levar o combo.`,
                  `The Central Kitchen’s motorbike restocked the ${t.name.en}. The customer waiting at the window can take the combo now.`,
                ),
                L(
                  'Origin pull: no miss, a borda busca o conteúdo na origem, entrega ao usuário e guarda uma cópia para os próximos. Só o primeiro paga a viagem.',
                  'Origin pull: on a miss the edge fetches the content from the origin, serves the user and keeps a copy for the next ones. Only the first pays for the trip.',
                ),
                'info',
                12,
              );
            }
            m.a.drop();
          }),
          go(...[...t.moto].reverse().slice(1), m.home),
        );
      }
    };

    const truckTick = (dt: number) => {
      for (const t of trucks) {
        if (t.att.pose === 'point' && !t.att.bubble) t.att.pose = undefined;
        if (!t.cur) {
          const c = t.line.frontReady();
          if (!c) continue;
          t.cur = c;
          t.left = 1.1;
          c.data.waited = 0;
        }
        const c = t.cur;
        const item = c.data.item as Item;
        if (item === 'raro') {
          t.att.pose = 'point';
          t.att.face(P(4, 3));
          t.att.say(L('Esse prato só tem na Cozinha Central!', 'That dish is only at the Central Kitchen!'), 1.8);
          w.narrate(
            'raro',
            L(
              `Um cliente pediu um prato raro no ${t.name.pt}. O truck não carrega esse prato: ele terá que atravessar o bairro até a Cozinha Central.`,
              `A customer asked for a rare dish at the ${t.name.en}. The truck doesn’t carry it: he’ll have to cross the neighbourhood to the Central Kitchen.`,
            ),
            L(
              'Conteúdo pouco acessado ou não cacheável (dinâmico, personalizado) passa direto pela borda e é servido pela origem, com a latência completa.',
              'Rarely accessed or uncacheable content (dynamic, personalised) passes through the edge and is served by the origin, with the full latency.',
            ),
            'info',
            14,
          );
          t.line.leave(c);
          t.cur = null;
          c.data.next = true;
          sendCentral(c);
          continue;
        }
        const has = item === 'dia' ? t.stock.dia : t.stock.bacon;
        if (has <= 0) {
          if (!t.pulling) {
            requestMoto(t, 'pull');
            t.att.say(L('Acabou! Já pedi à Central, um minutinho.', 'Sold out! I called Central, one moment.'), 2);
            c.think('⏳', 2);
            w.narrate(
              'miss',
              L(
                `O ${t.name.pt} ficou sem ${item === 'dia' ? 'combo do dia' : 'combo de bacon'}. O atendente chamou a moto da Cozinha Central e o cliente espera na janela.`,
                `The ${t.name.en} ran out of the ${item === 'dia' ? 'combo of the day' : 'bacon combo'}. The attendant called the Central Kitchen’s motorbike and the customer waits at the window.`,
              ),
              L('Miss na borda: o PoP não tem a cópia e precisa buscá-la na origem antes de responder.', 'Edge miss: the PoP lacks the copy and must fetch it from the origin before answering.'),
              'warn',
              12,
            );
          }
          if (patience(w, c, 14, dt) && c.data.waited > 24) {
            t.line.leave(c);
            t.cur = null;
            c.data.next = true;
            sendCentral(c);
          }
          continue;
        }
        t.att.pose = 'work';
        t.left -= dt;
        if (t.left > 0) continue;
        t.att.pose = undefined;
        if (item === 'dia') t.stock.dia--;
        else t.stock.bacon--;
        t.line.leave(c);
        t.cur = null;
        c.data.next = true;
        finish(c, 'truck');
        if (item === 'dia' && t.dv !== version) {
          stale++;
          c.mood = 'angry';
          c.say(L('Ué, esse é o combo de ontem!', 'Hey, this is yesterday’s combo!'), 2);
          w.narrate(
            'stale',
            L(
              `O ${t.name.pt} ainda vendeu o combo antigo: a lousa e a prateleira do truck não sabem que a Cozinha Central mudou o combo do dia.`,
              `The ${t.name.en} still sold the old combo: the truck’s board and shelf don’t know the Central Kitchen changed the combo of the day.`,
            ),
            L('Conteúdo obsoleto na borda: até o purge chegar (ou o TTL vencer), o PoP continua servindo a versão antiga.', 'Stale content at the edge: until the purge arrives (or the TTL expires), the PoP keeps serving the old version.'),
            'bad',
            8,
          );
        } else {
          w.narrate(
            'edge-hit',
            L(
              `Um cliente comprou no ${t.name.pt}, a poucos passos de casa, sem atravessar o bairro.`,
              `A customer bought at the ${t.name.en}, a few steps from home, without crossing the neighbourhood.`,
            ),
            L('Hit na borda: o conteúdo popular estava no PoP mais próximo; latência mínima e nenhuma carga na origem.', 'Edge hit: the popular content was at the nearest PoP; minimal latency and no load on the origin.'),
            'good',
            16,
          );
        }
        c.leave(...(c.data.back as Vec[]));
      }
    };

    let mCur: Actor | null = null;
    let mLeft = 0;
    const centralTick = (dt: number) => {
      if (!mCur) {
        const c = mLine.frontReady();
        if (c) {
          mCur = c;
          mLeft = 1.8;
          cashier.pose = 'work';
        }
      } else {
        mLeft -= dt;
        if (mLeft <= 0) {
          const c = mCur;
          mCur = null;
          cashier.pose = undefined;
          mLine.leave(c);
          finish(c, 'central');
          if (!trucksOn && w.t - (c.data.born as number) > 24) {
            w.narrate(
              'far',
              L(
                `Um cliente levou ${Math.round(w.t - (c.data.born as number))} s entre sair de casa e receber o lanche: quase tudo foi caminhada e fila na matriz.`,
                `A customer took ${Math.round(w.t - (c.data.born as number))} s from leaving home to getting the burger: almost all of it walking and queueing at the main kitchen.`,
              ),
              L('Latência dominada pela distância até a origem e pela fila dela: exatamente o que uma CDN corta.', 'Latency dominated by the distance to the origin and its queue: exactly what a CDN cuts.'),
              'warn',
              14,
            );
          }
        }
      }
      chef.pose = mLine.length ? 'work' : undefined;
      cook.pose = mLine.length > 3 ? 'work' : undefined;
      for (const c of mLine.members) {
        if (c === mCur) continue;
        if (patience(w, c, 22, dt) && c.data.waited > 40) {
          mLine.leave(c);
          gaveUp++;
          c.data.done = true;
          c.leave(...homeFrom(c));
        }
      }
      if (mLine.length >= 9) {
        w.narrate(
          'central-queue',
          L(`A fila da Cozinha Central já tem ${mLine.length} pessoas e chega até a rua.`, `The Central Kitchen’s line already has ${mLine.length} people and reaches the street.`),
          L(
            trucksOn ? 'Mesmo com bordas, conteúdo raro e misses sobem até a origem.' : 'A origem atende todo o tráfego sozinha: fila longa = latência alta e risco de sobrecarga.',
            trucksOn ? 'Even with edges, rare content and misses reach the origin.' : 'The origin serves all the traffic alone: long queue = high latency and overload risk.',
          ),
          'warn',
          16,
        );
      }
    };

    updateBoards();
    w.narrate(
      'intro',
      trucksOn
        ? L('Os food trucks abriram nas três esquinas com os combos mais pedidos. A Cozinha Central continua no canto de cima, com o cardápio completo.', 'The food trucks opened on the three corners with the most popular combos. The Central Kitchen stays in the top corner with the full menu.')
        : L('Hoje só a Cozinha Central está aberta. Quem mora nas esquinas distantes vai ter que atravessar o bairro.', 'Today only the Central Kitchen is open. People from the far corners will have to cross the neighbourhood.'),
      trucksOn
        ? L('Três PoPs (bordas) perto dos usuários e uma origem. O teste: quantos pedidos a borda resolve sem incomodar a origem.', 'Three PoPs (edges) near the users and one origin. The test: how many requests the edge resolves without bothering the origin.')
        : L('Uma única origem, longe da maioria dos usuários. Cada pedido paga ida e volta.', 'A single origin, far from most users. Every request pays the round trip.'),
    );

    return {
      act(id) {
        if (id !== 'combo') return;
        version++;
        if (trucksOn) {
          for (const t of trucks) requestMoto(t, 'purge');
          w.narrate(
            'combo',
            L(
              `A Cozinha Central mudou o combo do dia para ${COMBOS[version % COMBOS.length].pt}. As lousas dos trucks ainda mostram o antigo até a moto passar com o aviso.`,
              `The Central Kitchen changed the combo of the day to ${COMBOS[version % COMBOS.length].en}. The trucks’ boards still show the old one until the motorbike drops by with the notice.`,
            ),
            L('O conteúdo mudou na origem. As bordas guardam cópias antigas: é preciso invalidar (purge) cada PoP, ou aceitar dado velho até o TTL.', 'The content changed at the origin. The edges hold old copies: each PoP must be invalidated (purged), or stale data accepted until the TTL.'),
            'warn',
            1,
          );
        } else {
          w.narrate(
            'combo',
            L(
              `O combo do dia virou ${COMBOS[version % COMBOS.length].pt}. Como só existe a Cozinha Central, a troca vale na hora para todo mundo, mas a caminhada continua longa.`,
              `The combo of the day became ${COMBOS[version % COMBOS.length].en}. With only the Central Kitchen, the change applies to everyone at once, but the walk is still long.`,
            ),
            L('Com uma só origem não há cópias para invalidar: consistência imediata, latência alta.', 'With a single origin there are no copies to invalidate: immediate consistency, high latency.'),
            'info',
            1,
          );
        }
        updateBoards();
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 1.25); n > 0; n--) spawn();
        if (trucksOn) truckTick(dt);
        centralTick(dt);
        motoTick();
        updateBoards();
        w.stat('served', L('Clientes com lanche', 'Customers fed'), served, 'good');
        w.stat('avg', L('Tempo médio até o lanche', 'Average time to food'), served ? `${Math.round(totalTime / served)} s` : '—', served && totalTime / served > 25 ? 'warn' : undefined);
        if (trucksOn) w.stat('truck', L('Compraram no truck', 'Bought at a truck'), atTruck, 'good');
        w.stat('central', L('Foram até a Cozinha Central', 'Went to the Central Kitchen'), atCentral, trucksOn ? undefined : 'warn');
        if (trucksOn) w.stat('pulls', L('Viagens da moto', 'Motorbike trips'), pulls);
        if (trucksOn && (stale || purged)) w.stat('stale', L('Combos velhos vendidos', 'Old combos sold'), stale, stale ? 'bad' : undefined);
        if (trucksOn && purged) w.stat('purged', L('Combos velhos jogados fora', 'Old combos thrown away'), purged, 'warn');
        if (gaveUp) w.stat('gave', L('Desistiram', 'Gave up'), gaveUp, 'bad');
      },
    };
  },
};

export const ESTUFA_SCENARIOS: ScenarioDef[] = [estufa, foodTrucks];
