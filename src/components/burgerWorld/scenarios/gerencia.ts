import type { Prop, ScenarioDef, Ticket, Vec } from '../engine/types';
import { L, P } from '../engine/types';
import { COLORS, counterRow, GROUP, patience, shop, staff } from '../engine/kit';
import { Actor, go, Line, run, until, wait } from '../engine/world';

const pad = (n: number) => String(n).padStart(2, '0');
/** Wall-clock time of the restaurant: the scene opens at noon. */
const clock = (t: number) => {
  const s = Math.max(0, Math.round(12 * 3600 + t));
  return `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
};

// ------------------------------------------------------------------ logs & tracing
const STAGES: L[] = [L('Caixa', 'Register'), L('Chapa', 'Grill'), L('Fritas', 'Fries'), L('Montagem', 'Assembly'), L('Retirada', 'Pickup')];
const DONE: L[] = [L('pedido aberto', 'order opened'), L('carne pronta', 'patty done'), L('fritas prontas', 'fries done'), L('lanche montado', 'burger assembled'), L('entregue', 'handed over')];
const VAGUE: L[] = [L('', ''), L('', ''), L('saiu uma porção', 'a portion came out'), L('montei mais um', 'assembled another one'), L('', '')];

interface Order {
  n: number;
  c: Actor | null;
  /** Time the order entered each stage (0 register … 4 pickup, 5 handed over). */
  st: (number | undefined)[];
  stage: number;
  t: number;
  working: boolean;
  delayAt: number;
  delay: number;
  tk: Ticket;
  called?: boolean;
}

interface Entry {
  k: number;
  n: number | null;
  t: number;
}

export const livroOcorrencias: ScenarioDef = {
  id: 'livro-ocorrencias',
  group: 'gerencia',
  icon: '📒',
  title: L('O livro de ocorrências e o ticket carimbado', 'The kitchen log book and the stamped ticket'),
  simulators: ['logs', 'tracing'],
  concepts: ['Structured logging', 'Correlation ID', 'Log search', 'Distributed tracing', 'Span', 'Critical path'],
  size: { w: 15, h: 11 },
  modes: [
    {
      id: 'livro',
      label: L('Livro de ocorrências', 'Kitchen log book'),
      kitchen: L(
        'Cada estação anota uma linha na bobina da cozinha quando termina sua parte: hora, estação e o número da comanda. Só que a fritadeira e a montagem têm o costume de anotar sem o número. Quando um cliente reclama, a gerente vai até a bobina procurar o número dele.',
        'Each station writes a line on the kitchen roll when it finishes its part: time, station and the order number. But the fryer and the assembler usually write without the number. When a customer complains, the manager goes to the roll to search for his number.',
      ),
      system: L(
        'Logs: cada serviço emite eventos com timestamp. Com logs estruturados e um correlation ID (o número da comanda), basta filtrar pelo ID; linhas soltas sem ID não podem ser ligadas a uma requisição.',
        'Logs: every service emits timestamped events. With structured logs and a correlation ID (the order number) you just filter by the ID; loose lines without an ID can’t be tied to a request.',
      ),
    },
    {
      id: 'rastro',
      label: L('Ticket carimbado', 'Stamped ticket'),
      kitchen: L(
        'O ticket de cada pedido recebe um carimbo com a hora em cada estação: caixa, chapa, fritas, montagem e retirada. Quando um cliente reclama, a gerente pega o ticket e cola os carimbos numa linha do tempo na lousa: o trecho mais comprido mostra onde o pedido ficou parado.',
        'Each order’s ticket gets a time stamp at every station: register, grill, fries, assembly and pickup. When a customer complains, the manager takes the ticket and lays the stamps on a timeline on the chalkboard: the longest stretch shows where the order sat.',
      ),
      system: L(
        'Distributed tracing: um trace ID acompanha a requisição; cada serviço registra um span com início e fim. A linha do tempo dos spans revela o caminho crítico e o serviço que concentrou a latência.',
        'Distributed tracing: a trace ID travels with the request; each service records a span with start and end. The span timeline reveals the critical path and the service that held the latency.',
      ),
    },
  ],
  actions: [
    { id: 'reclama', icon: '😠', label: L('Cliente reclama da demora do pedido 42', 'Customer complains order 42 took too long') },
    { id: 'regra', icon: '✍️', label: L('Combinar: toda linha leva o número da comanda', 'Agree: every line carries the order number'), modes: ['livro'] },
  ],
  build(w, mode) {
    const livro = mode === 'livro';
    const s = shop(w, { room: { x: 1, y: 1, w: 13, d: 7 }, sign: L('Hamburgueria do Bairro', 'Neighbourhood Burgers') });
    s.roomProp.zones = [{ x: 1, y: 1, w: 13, d: 3, floor: 'kitchen' }];

    // --- back stations
    const grill = w.add<Prop>({ kind: 'griddle', x: 3, y: 1, w: 2, d: 1, patties: [], slots: 4 });
    counterRow(w, 5, 1, 1, 'x');
    const fryerProp = w.add<Prop>({ kind: 'fryer', x: 6, y: 1, busy: true });
    counterRow(w, 7, 1, 3, 'x');
    const board = w.add<Prop>({ kind: 'board', x: 8, y: 1, z: 0.9 });
    const rails = [
      null,
      w.add<Prop>({ kind: 'rail', x: 3, y: 1, w: 2, face: 'x', z: 1.62, tickets: [], max: 4 }),
      w.add<Prop>({ kind: 'rail', x: 5.8, y: 1, w: 1.6, face: 'x', z: 1.62, tickets: [], max: 3 }),
      w.add<Prop>({ kind: 'rail', x: 7.8, y: 1, w: 2, face: 'x', z: 1.62, tickets: [], max: 4 }),
      w.add<Prop>({ kind: 'rail', x: 10, y: 4, w: 3, face: 'x', z: 1.5, tickets: [], max: 5 }),
    ];
    w.add({ kind: 'sign', x: 3.2, y: 1, z: 1.98, len: 1.6, text: STAGES[1] });
    w.add({ kind: 'sign', x: 5.8, y: 1, z: 1.98, len: 1.6, text: STAGES[2] });
    w.add({ kind: 'sign', x: 8.1, y: 1, z: 1.98, len: 1.6, text: STAGES[3] });
    const roll = w.add<Prop>({ kind: 'roll', x: 10.3, y: 1, z: 2.28, len: 3.4, h: 1.3, lines: [] as L[], max: 8, hidden: !livro });

    // --- front counter
    counterRow(w, 2, 4, 11, 'x', 'red');
    w.add<Prop>({ kind: 'register', x: 4, y: 4, z: 0.9 });
    w.add({ kind: 'sign', x: 3.8, y: 4, z: 1.75, len: 1.4, text: STAGES[0] });
    w.add({ kind: 'tray', x: 11, y: 4, z: 0.9, items: ['burger', 'fries'] });
    const bell = w.add<Prop>({ kind: 'bell', x: 12, y: 4, z: 0.92, ring: -9 });
    w.add({ kind: 'sign', x: 10.6, y: 4, z: 1.9, len: 1.8, text: STAGES[4] });
    const stampAt: [number, number][] = [
      [5, 4],
      [5, 1],
      [7, 1],
      [9, 1],
      [10, 4],
    ];
    const stamps = stampAt.map(([x, y]) => w.add<Prop>({ kind: 'stamp', x, y, z: 0.9, n: 0, flash: -9, hidden: livro }));

    // --- manager corner
    w.add({ kind: 'table', x: 1.2, y: 6.6 });
    const chalk = w.add<Prop>({
      kind: 'chalk',
      x: 1.2,
      y: 5.5,
      z: 0.55,
      len: 2.6,
      h: 1.55,
      face: 'x',
      standing: true,
      depthBias: 2,
      title: livro ? L('Busca no livro', 'Log book search') : L('Linha do tempo', 'Timeline'),
      lines: [],
    });
    const deskBook = w.add<Prop>({ kind: 'book', x: 1.2, y: 6.6, z: 0.79, lines: 0, label: L('Livro', 'Log'), hidden: !livro });
    w.add({ kind: 'table', x: 12.8, y: 6.8 });
    w.add({ kind: 'chair', x: 12.2, y: 7.2, color: '#c8433b' });
    w.add({ kind: 'plant', x: 13.2, y: 5.2 });

    // --- staff
    const cashier = staff(w, 'cashier', P(4.5, 3.45));
    const crew = [cashier, staff(w, 'cook', P(4, 2.35)), staff(w, 'fryer', P(6.5, 2.35)), staff(w, 'cook', P(9, 2.35)), staff(w, 'runner', P(11.5, 3.45))];
    const manager = staff(w, 'manager', P(2.9, 6.5));
    manager.data.name = L('Gerente', 'Manager');
    const mHome = P(2.9, 6.5);

    // --- orders
    const CAP = [1, 3, 2, 1];
    const DUR = [1.2, 2.6, 1.8, 1.3];
    let fryCap = 2;
    let calmFries = false;
    const queues: Order[][] = [[], [], [], [], []];
    const orders = new Map<number, Order>();
    const entries: Entry[] = [];
    let rule = false;
    let vagueLines = 0;
    let delivered = 0;
    let next = 43;
    const line = new Line([P(4.5, 5.4), P(4.5, 7.3), P(6.6, 7.6)], 0.66);

    const writeLog = (k: number, o: Order, at = w.t) => {
      if (!livro) return;
      const vague = !rule && (k === 2 || k === 3);
      const time = clock(at);
      const ln = vague
        ? L(`${time} ${STAGES[k].pt}: ${VAGUE[k].pt}`, `${time} ${STAGES[k].en}: ${VAGUE[k].en}`)
        : L(`${time} ${STAGES[k].pt} #${o.n} ${DONE[k].pt}`, `${time} ${STAGES[k].en} #${o.n} ${DONE[k].en}`);
      (roll.lines as L[]).push(ln);
      if ((roll.lines as L[]).length > 12) (roll.lines as L[]).shift();
      deskBook.lines = Math.min(12, (deskBook.lines as number) + 1);
      entries.push({ k, n: vague ? null : o.n, t: at });
      if (vague) vagueLines++;
      if (at === w.t && k < crew.length) crew[k].think('✍️', 0.8);
      if (vague && at === w.t) {
        w.narrate(
          'vague',
          L(
            `A ${k === 2 ? 'fritadeira' : 'montagem'} anotou “${VAGUE[k].pt}” na bobina, sem o número da comanda.`,
            `The ${k === 2 ? 'fryer' : 'assembler'} wrote “${VAGUE[k].en}” on the roll, without the order number.`,
          ),
          L(
            'Log não estruturado e sem correlation ID: a linha existe, mas é impossível saber a qual requisição ela pertence.',
            'Unstructured log without a correlation ID: the line exists, but there is no way to know which request it belongs to.',
          ),
          'warn',
          22,
        );
      } else if (at === w.t && k === 1) {
        w.narrate(
          'structured',
          L(`O chapeiro anotou “${ln.pt}”: hora, estação e número da comanda.`, `The grill cook wrote “${ln.en}”: time, station and order number.`),
          L('Log estruturado: timestamp + serviço + correlation ID. Dá para filtrar todas as linhas de uma requisição.', 'Structured log: timestamp + service + correlation ID. All lines of one request can be filtered.'),
          'info',
          30,
        );
      }
    };

    const stamp = (k: number, o: Order) => {
      o.st[k] = w.t;
      if (livro || k > 4) return;
      stamps[k].n = o.n;
      stamps[k].flash = w.t;
      if (o.n === 42)
        w.narrate(
          'stamp-42-' + k,
          L(`O ticket 42 levou o carimbo da ${STAGES[k].pt} às ${clock(w.t)}.`, `Ticket 42 got the ${STAGES[k].en} stamp at ${clock(w.t)}.`),
          L(`Início do span “${STAGES[k].en}” no trace do pedido 42: o trace ID viaja com a requisição e cada serviço registra seu trecho.`, `Start of the “${STAGES[k].en}” span in order 42’s trace: the trace ID travels with the request and each service records its stretch.`),
          'info',
          1,
        );
    };

    const newOrder = (n: number, c: Actor | null, at: number): Order => {
      const o: Order = { n, c, st: [], stage: 1, t: 0, working: false, delayAt: 0, delay: 0, tk: { n, color: COLORS.mustard } };
      if (n === 42) {
        o.delayAt = 2;
        o.delay = 11;
      } else if (w.chance(calmFries ? 0.1 : 0.22)) {
        o.delayAt = 1 + Math.floor(w.random() * 3);
        o.delay = w.between(3, 6);
        if (o.delayAt === 2 && calmFries) o.delay *= 0.4;
      }
      o.st[0] = at - DUR[0];
      orders.set(n, o);
      return o;
    };

    // the morning: orders 30–41 already went through; 42 is on the grill and its owner waits at pickup
    for (let n = 30; n < 42; n++) {
      const t0 = -150 + (n - 30) * 11;
      const o = newOrder(n, null, t0);
      o.stage = 5;
      [0, 1, 2, 3, 4].forEach((k) => {
        o.st[k + 1] = t0 + (k + 1) * w.between(1.5, 3);
        writeLog(k, o, o.st[k + 1]!);
      });
    }
    const waitSpot = () => P(w.between(9.4, 12.4), w.between(5.5, 6.6));
    const c42first = s.customer({ side: 'r' });
    c42first.x = 11.2;
    c42first.y = 6;
    c42first.hold('ticket', COLORS.mustard, '42');
    c42first.badge = COLORS.mustard;
    let c42: Actor = c42first;
    const o42 = newOrder(42, c42, -3);
    writeLog(0, o42, -3);
    o42.st[1] = -2.2;
    queues[1].push(o42);
    o42.tk = { n: 42, color: COLORS.red };

    const toStage = (o: Order, k: number) => {
      o.stage = k;
      o.working = false;
      stamp(k, o);
      if (k <= 4) queues[k].push(o);
    };

    const deliver = (o: Order) => {
      const i = queues[4].indexOf(o);
      if (i >= 0) queues[4].splice(i, 1);
      stamp(5, o);
      o.stage = 5;
      writeLog(4, o);
      delivered++;
      const c = o.c;
      if (!c || c.gone) return;
      c.drop().hold('bag');
      c.data.done = true;
      const waited = (o.st[5] ?? w.t) - (o.st[0] ?? w.t);
      c.mood = waited > 20 ? 'angry' : 'happy';
      if (o.n === 42) {
        c.data.atTable = true;
        c.now(go(P(12.6, 6.4), P(12.6, 7.6)), run(() => c.drop().hold('ticket', COLORS.mustard, '42')), until(() => false, 'eat'));
        w.narrate(
          'got-42',
          L(`O dono do pedido 42 finalmente recebeu o lanche, ${Math.round(waited)} s depois de pedir, e sentou emburrado.`, `Order 42’s owner finally got his burger, ${Math.round(waited)} s after ordering, and sat down grumpy.`),
          L('Uma requisição lenta entre muitas rápidas: a média esconde o problema; é preciso olhar a requisição específica.', 'One slow request among many fast ones: the average hides it; you need to look at that specific request.'),
          'warn',
          1,
        );
      } else s.out(c, [P(c.x, 7.4)]);
    };

    // --- the complaint
    let investigating = false;
    let complaints = 0;
    const pickTarget = (): Order => {
      if (complaints === 0) return o42;
      let best: Order | null = null;
      for (const o of orders.values()) if (o.n !== 42 && o.delay > 2 && o.stage > o.delayAt && o.st[0]! > 0 && (!best || o.st[0]! > best.st[0]!)) best = o;
      return best ?? o42;
    };
    const fromKitchen = (to: Vec): Vec[] => (to.y < 4 ? [P(1.6, 5.9), P(1.6, 3.3), to] : [to]);
    const toSalon = (from: Actor, to: Vec): Vec[] => (from.y < 4 ? [P(1.6, 3.3), P(1.6, 5.9), to] : [to]);
    const investigate = () => {
      if (investigating) return;
      investigating = true;
      const o = pickTarget();
      complaints++;
      const N = o.n;
      let c = o.c;
      if (!c || c.gone || (c.data.done && !c.data.atTable)) {
        c = s.customer({ side: 'r' });
        c.hold('ticket', COLORS.mustard, String(N));
        o.c = c;
      }
      const cust = c;
      cust.badge = COLORS.mustard;
      cust.mood = 'angry';
      cust.data.complaining = true;
      cust.now(
        ...(cust.data.atTable ? [go(P(12.6, 6.6), P(6, 6.8), P(3.6, 7.6))] : cust.y > 8 ? [go(s.door, s.inside, P(3.6, 7.6))] : [go(P(3.6, 7.6))]),
        run(() => {
          cust.face(manager);
          cust.say(L(`Meu pedido ${N} demorou demais!`, `My order ${N} took way too long!`), 2.6);
          cust.pose = 'point';
        }),
        until(() => !investigating),
        run(() => (cust.pose = undefined)),
      );
      w.narrate(
        'complaint-' + N,
        N === 42
          ? L('O cliente do pedido 42 foi até a gerente: “Meu pedido demorou demais!”. Onde ele ficou parado?', 'Order 42’s customer went to the manager: “My order took way too long!”. Where did it sit?')
          : L(`Agora é o cliente do pedido ${N} que reclama da demora. A gerente repete a investigação.`, `Now order ${N}’s customer complains about the wait. The manager repeats the investigation.`),
        L('Investigação de latência de uma requisição específica, a partir do seu identificador.', 'Latency investigation of one specific request, starting from its identifier.'),
        'warn',
        1,
      );
      const done = (happy: boolean) => {
        investigating = false;
        cust.data.complaining = false;
        cust.mood = happy ? 'happy' : 'angry';
        if (happy) cust.say(L('Agora entendi, obrigado!', 'Now I get it, thanks!'), 1.6);
        if (o.stage < 5) {
          cust.now(go(waitSpot()), until(() => !!cust.data.done));
          return;
        }
        cust.data.atTable = false;
        s.out(cust);
      };
      const finish = (found: number | null) => {
        manager.pose = undefined;
        if (found === null) {
          manager.say(L(`Sem o número nas linhas, não sei onde o ${N} parou!`, `Without the number on the lines, I can’t tell where ${N} got stuck!`), 2.6);
          manager.think('🤷', 2);
          manager.then(wait(2.4), run(() => done(false)));
          return;
        }
        const spot = found >= 1 && found <= 3 ? P(crew[found].x, 3.3) : found === 0 ? P(4.5, 4.9) : P(11.5, 4.9);
        manager.then(
          go(...fromKitchen(spot)),
          run(() => {
            manager.say(found === 2 ? L('Vamos deixar um cesto reserva nas fritas!', 'Let’s keep a spare basket at the fries!') : L('Achei o gargalo, vamos ajustar aqui.', 'Found the bottleneck, let’s fix it here.'), 2.2);
            if (found === 2) {
              fryCap = 3;
              calmFries = true;
            }
          }),
          wait(1.6, 'talk'),
          run(() => manager.now(go(...toSalon(manager, mHome)), run(() => done(true)))),
        );
      };
      if (livro) {
        const reading = Math.min(5, 1.5 + entries.length * 0.05);
        manager.now(
          wait(1.6),
          run(() => manager.say(L(`Vou procurar o ${N} no livro.`, `I’ll look for ${N} in the log.`), 1.6)),
          go(P(1.6, 5.9), P(1.6, 3.3), P(12, 3.3), P(12, 1.8)),
          run(() => (manager.pose = 'count')),
          wait(reading),
          run(() => {
            manager.pose = undefined;
            w.narrate(
              'search',
              L(`A gerente leu a bobina inteira (${entries.length} linhas) procurando “#${N}”.`, `The manager read the whole roll (${entries.length} lines) looking for “#${N}”.`),
              L('Busca em logs: filtrar por correlation ID. Sem índice nem ID padronizado, vira leitura linha a linha.', 'Log search: filter by correlation ID. Without an index or a standard ID, it becomes reading line by line.'),
              'info',
              1,
            );
          }),
          go(P(12, 3.3), P(1.6, 3.3), P(1.6, 5.9), P(2.4, 6.1)),
          run(() => (manager.pose = 'work')),
          wait(1.2),
          run(() => {
            const times: (number | null)[] = [0, 1, 2, 3, 4].map((k) => entries.find((e) => e.n === N && e.k === k)?.t ?? null);
            const gaps = times.map((t, k) => (t !== null && k > 0 && times[k - 1] !== null ? t - (times[k - 1] as number) : -1));
            const worst = gaps.indexOf(Math.max(...gaps));
            const missing = times.some((t, k) => t === null && o.stage > k);
            chalk.title = L(`Pedido ${N} no livro`, `Order ${N} in the log`);
            chalk.lines = times.map((t, k) =>
              t !== null
                ? {
                    t: L(`${STAGES[k].pt} ${clock(t)}${gaps[k] > 0 ? ` (+${Math.round(gaps[k])} s)` : ''}`, `${STAGES[k].en} ${clock(t)}${gaps[k] > 0 ? ` (+${Math.round(gaps[k])} s)` : ''}`),
                    c: k === worst && !missing ? '#ff9a7a' : undefined,
                  }
                : o.stage > k
                  ? { t: L(`${STAGES[k].pt}: ???`, `${STAGES[k].en}: ???`), c: '#e8b931' }
                  : { t: L(`${STAGES[k].pt}: ainda não`, `${STAGES[k].en}: not yet`), c: '#9aa49a' },
            );
            if (missing) {
              w.narrate(
                'search-fail',
                L(
                  `Na bobina há linhas com “#${N}” do caixa e da chapa, mas as das fritas e da montagem dizem só “saiu uma porção”. Impossível saber qual era o ${N}.`,
                  `The roll has “#${N}” lines from the register and grill, but the fries and assembly lines just say “a portion came out”. No way to tell which was ${N}.`,
                ),
                L(
                  rule
                    ? 'O padrão novo só vale para linhas novas: logs antigos sem correlation ID continuam inúteis para essa investigação.'
                    : 'Sem correlation ID em todos os serviços, a trilha da requisição se perde no meio. Padronize o formato e propague o ID.',
                  rule
                    ? 'The new standard only applies to new lines: old logs without a correlation ID stay useless for this investigation.'
                    : 'Without a correlation ID in every service, the request’s trail is lost halfway. Standardise the format and propagate the ID.',
                ),
                'bad',
                1,
              );
              finish(null);
            } else {
              w.narrate(
                'search-ok',
                L(
                  `Com o número em todas as linhas, a gerente achou as anotações do ${N} e calculou os intervalos à mão: a maior demora foi na ${STAGES[worst].pt}.`,
                  `With the number on every line, the manager found ${N}’s entries and worked out the gaps by hand: the longest delay was at ${STAGES[worst].en}.`,
                ),
                L('Logs estruturados + correlation ID permitem reconstruir a requisição, mas a linha do tempo ainda é montada à mão a partir de eventos soltos.', 'Structured logs + correlation ID let you rebuild the request, but the timeline is still assembled by hand from loose events.'),
                'good',
                1,
              );
              finish(worst >= 0 ? worst : null);
            }
          }),
        );
        return;
      }
      const where = (): Vec => (o.stage >= 5 ? P(cust.x + 0.6, cust.y) : o.stage === 4 ? P(11.5, 4.9) : P(crew[o.stage].x, 3.3));
      const after = () => {
        manager.hold('ticket', COLORS.mustard, String(N));
        if (o.stage >= 5) cust.drop();
        manager.now(
          wait(0.5, 'count'),
          go(...toSalon(manager, P(2.4, 6.1))),
          run(() => (manager.pose = 'work')),
          wait(1.0),
          run(() => {
            manager.drop();
            const d = [0, 1, 2, 3, 4].map((k) => {
              const a = o.st[k];
              if (a === undefined) return -1;
              return (o.st[k + 1] ?? w.t) - a;
            });
            const worst = d.indexOf(Math.max(...d));
            chalk.title = L(`Linha do tempo do ${N}`, `Order ${N} timeline`);
            chalk.lines = d.map((v, k) => {
              const bar = '▮'.repeat(Math.max(1, Math.min(12, Math.round(v))));
              return v < 0
                ? { t: L(`${STAGES[k].pt}: ainda não`, `${STAGES[k].en}: not yet`), c: '#9aa49a' }
                : { t: L(`${STAGES[k].pt} ${bar} ${Math.round(v)} s`, `${STAGES[k].en} ${bar} ${Math.round(v)} s`), c: k === worst ? '#ff9a7a' : undefined };
            });
            w.narrate(
              'trace',
              L(
                `A gerente colou os carimbos do ticket ${N} na lousa: o trecho da ${STAGES[worst].pt} durou ${Math.round(d[worst])} s, muito mais que os outros.`,
                `The manager laid ticket ${N}’s stamps on the board: the ${STAGES[worst].en} stretch took ${Math.round(d[worst])} s, far longer than the others.`,
              ),
              L('O trace mostra cada span com duração; o span mais longo do caminho crítico aponta o serviço culpado, sem ler os logs de cada um.', 'The trace shows every span with its duration; the longest span on the critical path points at the culprit service, without reading each one’s logs.'),
              'good',
              1,
            );
            finish(worst);
          }),
        );
      };
      manager.now(
        wait(1.6),
        run(() => manager.say(L(`Me dá o ticket ${N}.`, `Give me ticket ${N}.`), 1.4)),
        run(() => manager.now(go(...fromKitchen(where())), run(after))),
      );
    };

    const spawn = () => {
      const c = s.customer();
      c.then(
        go(s.door, s.inside),
        run(() => {
          if (line.length >= 6) {
            c.think('😩', 2);
            s.out(c);
            return;
          }
          line.join(c);
        }),
        until(() => !!c.data.ordered),
        go(waitSpot()),
        until(() => !!c.data.done),
      );
    };

    let regCur: Actor | null = null;
    let regLeft = 0;
    w.narrate(
      'intro',
      livro
        ? L('Cada estação anota o que fez na bobina pendurada na parede da cozinha. O pedido 42 já está na chapa e o dono espera na retirada.', 'Each station writes what it did on the roll hanging on the kitchen wall. Order 42 is already on the grill and its owner waits at pickup.')
        : L('Cada estação tem um carimbo com relógio. O ticket do pedido 42 já está na chapa e o dono espera na retirada.', 'Each station has a clock stamp. Order 42’s ticket is already on the grill and its owner waits at pickup.'),
      livro
        ? L('Cada serviço gera seus logs; o número da comanda é o correlation ID que liga as linhas de uma mesma requisição.', 'Each service produces its logs; the order number is the correlation ID tying one request’s lines together.')
        : L('O ticket é o contexto de trace propagado de serviço em serviço; cada carimbo abre um span.', 'The ticket is the trace context propagated from service to service; each stamp opens a span.'),
    );

    return {
      act(id) {
        if (id === 'regra') {
          rule = true;
          w.narrate(
            'regra',
            L('Combinado na cozinha: a partir de agora, toda linha da bobina leva hora, estação e o número da comanda.', 'Agreed in the kitchen: from now on every line on the roll carries time, station and the order number.'),
            L('Padronizar o formato (log estruturado) e propagar o correlation ID em todos os serviços.', 'Standardise the format (structured logs) and propagate the correlation ID through every service.'),
            'good',
            1,
          );
          return;
        }
        if (id === 'reclama') investigate();
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 0.8); n > 0; n--) spawn();
        // register
        if (!regCur) {
          const c = line.frontReady();
          if (c) {
            regCur = c;
            regLeft = DUR[0];
            cashier.pose = 'work';
          }
        } else {
          regLeft -= dt;
          if (regLeft <= 0) {
            const c = regCur;
            regCur = null;
            cashier.pose = undefined;
            line.leave(c);
            const n = next++;
            if (next > 99) next = 43;
            const o = newOrder(n, c, w.t);
            writeLog(0, o);
            stamps[0].n = n;
            stamps[0].flash = w.t;
            c.hold('ticket', COLORS.mustard, String(n));
            c.data.ordered = true;
            toStage(o, 1);
          }
        }
        // kitchen stations
        for (let k = 1; k <= 3; k++) {
          const q = queues[k];
          const cap = k === 2 ? fryCap : CAP[k];
          let busy = false;
          for (let i = 0; i < Math.min(cap, q.length); i++) {
            const o = q[i];
            busy = true;
            if (!o.working) {
              o.working = true;
              o.t = DUR[k] + (o.delayAt === k ? o.delay : 0);
              if (o.n === 42 && k === 2) {
                crew[2].say(L('Ih! O cesto do 42 caiu no chão!', 'Oops! The 42 basket fell on the floor!'), 2.2);
                crew[2].pose = 'panic';
                w.puff('drop', P(6.5, 1.8), 0.9, 6);
                w.narrate(
                  'cesto',
                  L('Na fritadeira, o cesto do pedido 42 caiu no chão e as fritas tiveram que ser refeitas. Ninguém avisou o salão.', 'At the fryer, order 42’s basket fell on the floor and the fries had to be redone. Nobody told the dining room.'),
                  L('Um serviço no meio da cadeia ficou lento só para esta requisição: pelo lado de fora, só se vê a latência total.', 'A service mid-chain became slow just for this request: from the outside, only the total latency shows.'),
                  'warn',
                  1,
                );
              }
            }
            o.t -= dt;
            if (o.t > 0) continue;
            if (k === 2 && crew[2].pose === 'panic') crew[2].pose = undefined;
            q.splice(i, 1);
            i--;
            writeLog(k, o);
            toStage(o, k + 1);
          }
          if (crew[k].pose !== 'panic') crew[k].pose = busy ? 'work' : undefined;
          (rails[k]!.tickets as Ticket[]).splice(0, 99, ...q.slice(0, 4).map((o) => o.tk));
        }
        grill.patties = queues[1].slice(0, 4).map((o) => ({ c: Math.min(1, 1 - o.t / (DUR[1] + 4)) }));
        fryerProp.busy = queues[2].length > 0;
        board.busy = queues[3].length > 0;
        // pickup
        (rails[4]!.tickets as Ticket[]).splice(0, 99, ...queues[4].slice(0, 5).map((o) => o.tk));
        for (const o of [...queues[4]]) {
          const c = o.c;
          if (!c || c.gone) {
            deliver(o);
            continue;
          }
          if (o.called || c.data.complaining) continue;
          o.called = true;
          bell.ring = w.t;
          crew[4].say(L(`Número ${o.n}!`, `Number ${o.n}!`), 1.2);
          c.now(go(P(11.5 + (o.n % 2) * 0.8, 5.4)), wait(0.4), run(() => deliver(o)));
        }
        if (!investigating && manager.near(mHome, 0.3)) manager.face(P(2, 5));
        for (const c of line.members) if (c !== regCur) patience(w, c, 20, dt);

        const waited42 = (o42.st[5] ?? w.t) - (o42.st[0] ?? 0);
        w.stat('delivered', L('Pedidos entregues', 'Orders handed over'), delivered, 'good');
        w.stat('w42', L('Espera do pedido 42', 'Order 42 wait'), `${Math.round(waited42)} s`, waited42 > 15 ? 'bad' : undefined);
        if (livro) {
          w.stat('lines', L('Linhas na bobina', 'Lines on the roll'), entries.length);
          w.stat('vague', L('Linhas sem número', 'Lines without number'), vagueLines, vagueLines ? 'warn' : undefined);
        } else {
          w.stat('stamps', L('Carimbos no ticket 42', 'Stamps on ticket 42'), o42.st.filter((x) => x !== undefined).length);
        }
      },
    };
  },
};

// ------------------------------------------------------------------ RAG & vector search
interface Question {
  q: L;
  ans: L;
  bad: L;
  /** Flavour map position: gx sweet (0) → savoury (4), gy light (0) → heavy (1). */
  gx: number;
  gy: number;
  j: number;
  allergen: boolean;
}

const QUESTIONS: Question[] = [
  { q: L('Tem amendoim no X-Thai?', 'Any peanut in the X-Thai?'), ans: L('leva pasta de amendoim.', 'it has peanut paste.'), bad: L('Não tem amendoim, pode pedir!', 'No peanuts, go ahead!'), gx: 3, gy: 1, j: 2, allergen: true },
  { q: L('O molho da casa leva leite?', 'Does the house sauce have milk?'), ans: L('leva creme de leite.', 'it has cream.'), bad: L('Não leva leite, não.', 'No milk in it.'), gx: 2, gy: 1, j: 5, allergen: true },
  { q: L('Qual é o lanche mais leve?', 'Which burger is the lightest?'), ans: L('X-Salada Fit, 380 kcal.', 'X-Salad Fit, 380 kcal.'), bad: L('O X-Tudo é levinho!', 'The X-Everything is light!'), gx: 2, gy: 0, j: 1, allergen: false },
  { q: L('Tem sobremesa sem açúcar?', 'Any sugar-free dessert?'), ans: L('salada de frutas sem açúcar.', 'sugar-free fruit salad.'), bad: L('Sem açúcar? Não temos nada.', 'Sugar-free? We have nothing.'), gx: 0, gy: 0, j: 3, allergen: false },
  { q: L('O que combina com milkshake de morango?', 'What goes with a strawberry shake?'), ans: L('brownie com calda.', 'brownie with fudge.'), bad: L('Combina com o X-Peixe!', 'It goes with the X-Fish!'), gx: 0, gy: 1, j: 6, allergen: false },
  { q: L('Qual é o mais apimentado?', 'Which is the spiciest?'), ans: L('X-Diabo com jalapeño.', 'X-Devil with jalapeño.'), bad: L('O X-Frango é bem apimentado!', 'The X-Chicken is really spicy!'), gx: 4, gy: 1, j: 0, allergen: false },
  { q: L('Tem pão sem glúten?', 'Is there a gluten-free bun?'), ans: L('só o pão de mandioca.', 'only the cassava bun.'), bad: L('Todos os pães são sem glúten!', 'All our buns are gluten-free!'), gx: 4, gy: 0, j: 4, allergen: true },
];

const tasteColor = (gx: number, gy: number) => {
  const sweet = ['#f5b8c9', '#f2c98a', '#e8b931', '#c98d66', '#a9573a'];
  return gy ? sweet[gx] : ['#fbd5df', '#f7dcae', '#f3d36d', '#e0b08f', '#c7805f'][gx];
};

export const consultor: ScenarioDef = {
  id: 'consultor',
  group: 'gerencia',
  icon: '🗂️',
  title: L('O consultor do cardápio e a estante de fichas', 'The menu advisor and the recipe-card shelf'),
  simulators: ['rag-pipeline', 'vector-search'],
  concepts: ['LLM hallucination', 'RAG (retrieval-augmented generation)', 'Top-k retrieval', 'Grounding / citations', 'Embeddings', 'Vector search (nearest neighbours)', 'Brute-force vs ANN'],
  size: { w: 15, h: 11 },
  modes: [
    {
      id: 'de-cabeca',
      label: L('Responde de cabeça', 'Answers from memory'),
      kitchen: L(
        'O consultor do balcão de dúvidas responde tudo de memória, na hora. É rápido e simpático, mas às vezes inventa: diz que um lanche não tem amendoim e o cliente alérgico volta reclamando.',
        'The advisor at the questions desk answers everything from memory, at once. Fast and friendly, but sometimes he makes things up: he says a burger has no peanuts and the allergic customer comes back to complain.',
      ),
      system: L(
        'Um LLM sozinho responde só com o que “lembra” do treino: fluente, rápido e sem fonte. Quando não sabe, alucina com a mesma confiança.',
        'An LLM on its own answers only from what it “remembers” from training: fluent, fast and sourceless. When it doesn’t know, it hallucinates with the same confidence.',
      ),
    },
    {
      id: 'com-fichas',
      label: L('Consulta as fichas', 'Checks the recipe cards'),
      kitchen: L(
        'Antes de responder, o consultor vai até a estante de fichas de receita, percorre as caixas, separa as 3 fichas mais relevantes, lê e responde citando o número da ficha. Acerta sempre, mas demora mais.',
        'Before answering, the advisor walks to the recipe-card shelf, goes through the boxes, pulls the 3 most relevant cards, reads them and answers citing the card number. Always right, but slower.',
      ),
      system: L(
        'RAG: recupera os k documentos mais relevantes (retrieval), coloca-os no contexto (augmentation) e gera a resposta ancorada neles, com citação. A busca percorre todo o acervo.',
        'RAG: retrieve the k most relevant documents, put them in the context (augmentation) and generate an answer grounded in them, with a citation. Here the search scans the whole collection.',
      ),
    },
    {
      id: 'mapa-de-sabores',
      label: L('Mapa de sabores', 'Flavour map'),
      kitchen: L(
        'As caixas de fichas agora ficam num mapa de sabores no chão: do doce ao salgado e do leve ao pesado. O consultor vai direto à vizinhança do gosto do cliente e pega as fichas mais próximas, sem olhar caixa por caixa.',
        'The card boxes now sit on a flavour map on the floor: from sweet to savoury and from light to heavy. The advisor goes straight to the neighbourhood of the customer’s taste and grabs the nearest cards, without checking box by box.',
      ),
      system: L(
        'Vector search: cada documento vira um vetor (embedding) num espaço onde proximidade = semelhança. Um índice de vizinhos mais próximos (ANN) compara só a região da consulta em vez do acervo inteiro.',
        'Vector search: each document becomes a vector (embedding) in a space where closeness = similarity. A nearest-neighbour index (ANN) compares only the query’s region instead of the whole collection.',
      ),
    },
  ],
  build(w, mode) {
    const memory = mode === 'de-cabeca';
    const map = mode === 'mapa-de-sabores';
    const s = shop(w, { room: { x: 1, y: 1, w: 13, d: 7 }, sign: L('Hamburgueria Sabor & Saber', 'Taste & Tell Burgers'), floor: 'checker' });
    s.roomProp.zones = [{ x: 1, y: 1, w: 13, d: 3.6, floor: 'wood' }];

    // --- the card boxes: a numbered shelf, or a flavour map on the floor
    const boxes: { prop: Prop; gx: number; gy: number; spot: Vec }[] = [];
    if (!map) {
      counterRow(w, 2, 1, 10, 'x', 'wood');
      const order = [3, 8, 1, 6, 0, 9, 4, 7, 2, 5];
      for (let b = 0; b < 10; b++) {
        const gx = b % 5;
        const gy = Math.floor(b / 5);
        const prop = w.add<Prop>({ kind: 'cards', x: 2 + order.indexOf(b), y: 1, z: 0.9, n: 8, hi: [], color: memory ? '#7a6a5a' : '#8a5a33', colors: Array(8).fill(memory ? '#9a948a' : tasteColor(gx, gy)) });
        boxes[b] = { prop, gx, gy, spot: P(2.5 + order.indexOf(b), 2.35) };
      }
      w.add({ kind: 'sign', x: 1.3, y: 1, z: 1.5, len: 3.6, text: L('Fichas nº 1–80', 'Cards no. 1–80') });
      if (memory) for (const [x, y] of [[4.5, 1.4], [9.2, 1.5]] as [number, number][]) w.add({ kind: 'emoji', x, y, z: 1.3, e: '🕸️', size: 12, alpha: 0.6 });
    } else {
      for (let b = 0; b < 10; b++) {
        const gx = b % 5;
        const gy = Math.floor(b / 5);
        const x = 2.4 + gx * 2.2;
        const y = 1.2 + gy * 1.8;
        counterRow(w, x, y, 1, 'x', 'wood', 0.75);
        const prop = w.add<Prop>({ kind: 'cards', x, y, z: 0.75, n: 8, hi: [], color: shadeBox(gx), colors: Array(8).fill(tasteColor(gx, gy)) });
        boxes[b] = { prop, gx, gy, spot: P(x + 0.5, 2.6) };
      }
      w.add({ kind: 'sign', x: 1.3, y: 1, z: 1.45, len: 3.6, text: L('Doce  →  Salgado', 'Sweet  →  Savoury') });
      w.add({ kind: 'floorMark', x: 1.1, y: 1.3, w: 1.1, d: 0.7, label: L('Leve', 'Light'), color: '#5fae57' });
      w.add({ kind: 'floorMark', x: 1.1, y: 3.1, w: 1.1, d: 0.7, label: L('Pesado', 'Heavy'), color: '#d6453d' });
    }

    // --- the questions desk and the dining room
    counterRow(w, 5, 5, 5, 'x', 'wood');
    w.add({ kind: 'sign', x: 6.3, y: 5, z: 1.75, len: 2.4, text: L('Balcão de dúvidas', 'Questions desk') });
    w.add({ kind: 'book', x: 8.6, y: 5, z: 0.9, lines: 6, color: '#2a3f66' });
    const tables = [P(1.5, 5.4), P(2.7, 6.8), P(11.6, 5.4), P(12.6, 6.8)];
    tables.forEach((t, k) => w.add({ kind: 'table', x: t.x, y: t.y, number: k + 1 }));
    w.add({ kind: 'plant', x: 13.2, y: 1.3 });
    const advisor = staff(w, 'advisor', P(7.5, 4.5), 3);
    advisor.data.name = L('Consultor do cardápio', 'Menu advisor');
    const home = P(7.5, 4.5);
    const line = new Line([P(7.5, 6.4), P(7.5, 7.5), P(5.6, 7.8)], 0.66);

    let cited = 0;
    let invented = 0;
    let complaints = 0;
    let lastCompared = 0;
    let totalCompared = 0;
    let answered = 0;
    let totalTime = 0;
    let busy = false;
    let clearHi = 0;
    const tableUse = tables.map(() => 0);

    const cardNo = (q: Question) => (q.gy * 5 + q.gx) * 8 + q.j + 1;

    const afterAnswer = (c: Actor, wrongAllergen: boolean) => {
      line.leave(c);
      let k = tableUse.indexOf(Math.min(...tableUse));
      tableUse[k]++;
      const t = tables[k];
      const seat = P(t.x + 0.5 + (k % 2 ? -0.62 : 0.62), t.y + 0.75);
      c.hold('burger');
      c.now(
        go(P(c.x, 7.2), seat),
        run(() => c.face(P(t.x + 0.5, t.y + 0.5))),
        wait(3.5, 'eat'),
        run(() => {
          tableUse[k]--;
          k = -1;
          c.drop();
          if (!wrongAllergen) {
            s.out(c);
            return;
          }
          complaints++;
          c.mood = 'angry';
          c.pose = 'panic';
          c.say(L('Tinha! Você disse que não tinha!', 'It had it! You said it didn’t!'), 2.4);
          w.narrate(
            'allergy',
            L('O cliente alérgico passou mal e voltou ao balcão: o lanche tinha exatamente o ingrediente que o consultor garantiu que não tinha.', 'The allergic customer felt sick and came back to the desk: the burger had exactly the ingredient the advisor swore it didn’t.'),
            L('Alucinação com consequência: a resposta soou certa, mas não estava ancorada em nenhuma fonte. Em domínios sensíveis isso é inaceitável.', 'A hallucination with consequences: the answer sounded right but wasn’t grounded in any source. In sensitive domains that’s unacceptable.'),
            'bad',
            6,
          );
          c.then(
            wait(1.2),
            run(() => (c.pose = undefined)),
            go(P(9.8, 6.5)),
            run(() => c.say(L('Quero falar com o gerente!', 'I want to see the manager!'), 1.8)),
            wait(1.6, 'point'),
            run(() => s.out(c)),
          );
        }),
      );
    };

    const answer = (c: Actor, q: Question, picked: number[]) => {
      const n = cardNo(q);
      advisor.drop();
      advisor.say(L(`Ficha ${n}: ${q.ans.pt}`, `Card ${n}: ${q.ans.en}`), 2.4);
      cited++;
      answered++;
      totalTime += w.t - (c.data.asked as number);
      c.mood = 'happy';
      busy = false;
      w.narrate(
        map ? 'map-answer' : 'cards-answer',
        map
          ? L(
              `O consultor foi direto à região “${q.gx < 2 ? 'doce' : q.gx > 2 ? 'salgado' : 'meio-termo'}, ${q.gy ? 'pesado' : 'leve'}” do mapa, comparou só ${lastCompared} fichas e respondeu citando a ficha ${n}.`,
              `The advisor went straight to the “${q.gx < 2 ? 'sweet' : q.gx > 2 ? 'savoury' : 'in-between'}, ${q.gy ? 'heavy' : 'light'}” area of the map, compared just ${lastCompared} cards and answered citing card ${n}.`,
            )
          : L(
              `O consultor percorreu as 10 caixas (${lastCompared} fichas), separou as fichas ${picked.join(', ')}, leu e respondeu citando a ficha ${n}.`,
              `The advisor went through all 10 boxes (${lastCompared} cards), pulled cards ${picked.join(', ')}, read them and answered citing card ${n}.`,
            ),
        map
          ? L('Busca vetorial: a pergunta vira um vetor e o índice devolve os vizinhos mais próximos (top-k) olhando só a vizinhança, em vez de comparar com todos os documentos.', 'Vector search: the question becomes a vector and the index returns the nearest neighbours (top-k) looking only at the neighbourhood, instead of comparing against every document.')
          : L('RAG com busca exaustiva: recuperar top-3, aumentar o contexto e gerar com citação. Correto e verificável, mas o custo da busca cresce com o acervo (O(N)).', 'RAG with exhaustive search: retrieve top-3, augment the context and generate with a citation. Correct and verifiable, but the search cost grows with the collection (O(N)).'),
        'good',
        14,
      );
      clearHi = 3;
      afterAnswer(c, false);
    };

    const serve = (c: Actor) => {
      busy = true;
      const q = w.pick(QUESTIONS);
      c.data.asked = w.t;
      c.say(q.q, 2.2);
      if (memory) {
        const wrong = w.chance(q.allergen ? 0.5 : 0.3);
        advisor.now(
          wait(1.1, 'talk'),
          run(() => {
            answered++;
            lastCompared = 0;
            totalTime += w.t - (c.data.asked as number);
            busy = false;
            if (wrong) {
              invented++;
              advisor.say(q.bad, 2.2);
              w.narrate(
                'invented',
                L(
                  `“${q.bad.pt}”, respondeu o consultor na hora, sem olhar nada. A ficha ${cardNo(q)} da estante diz outra coisa: ${q.ans.pt}`,
                  `“${q.bad.en}”, the advisor answered at once, without checking anything. Card ${cardNo(q)} on the shelf says otherwise: ${q.ans.en}`,
                ),
                L('Alucinação: o modelo produz uma resposta plausível e confiante que não corresponde aos fatos, porque não consultou nenhuma fonte.', 'Hallucination: the model produces a plausible, confident answer that doesn’t match the facts, because it consulted no source.'),
                'warn',
                10,
              );
            } else {
              advisor.say(q.ans, 2);
              w.narrate(
                'memory-ok',
                L('O consultor respondeu de cabeça em um segundo. Dessa vez acertou, mas ninguém tem como conferir de onde veio a resposta.', 'The advisor answered from memory in a second. This time he got it right, but nobody can check where the answer came from.'),
                L('Resposta paramétrica: rápida e barata, porém sem citação nem garantia; certa por sorte e não por evidência.', 'Parametric answer: fast and cheap, but with no citation or guarantee; right by luck, not by evidence.'),
                'info',
                18,
              );
            }
            afterAnswer(c, wrong && q.allergen);
          }),
        );
        return;
      }
      const target = q.gy * 5 + q.gx;
      const picked = [cardNo(q)];
      if (!map) {
        // walk the whole shelf, box by box, in shelf order
        const inOrder = [...boxes].sort((a, b) => a.spot.x - b.spot.x);
        const steps = inOrder.flatMap((bx) => [
          go(bx.spot),
          wait(0.24, 'count'),
          run(() => {
            const b = boxes.indexOf(bx);
            if (b === target) bx.prop.hi = [q.j, (q.j + 3) % 8];
            else if (Math.abs(bx.gx - q.gx) + Math.abs(bx.gy - q.gy) === 1 && picked.length < 3) {
              bx.prop.hi = [(q.j + 1) % 8];
              picked.push(b * 8 + ((q.j + 1) % 8) + 1);
            }
          }),
        ]);
        lastCompared = 80;
        totalCompared += 80;
        advisor.now(
          wait(0.8, 'talk'),
          ...steps,
          run(() => advisor.hold('card', tasteColor(q.gx, q.gy), String(cardNo(q)))),
          go(home),
          wait(0.8, 'count'),
          run(() => answer(c, q, picked)),
        );
        return;
      }
      // flavour map: walk straight to the neighbourhood of the question
      const main = boxes[target];
      const nb = boxes[q.gy * 5 + (q.gx < 4 ? q.gx + 1 : q.gx - 1)];
      picked.push(boxes.indexOf(nb) * 8 + ((q.j + 2) % 8) + 1, cardNo(q) + (q.j < 7 ? 1 : -1));
      lastCompared = 16;
      totalCompared += 16;
      advisor.now(
        wait(0.8, 'talk'),
        go(P(8.4, 4.5), P(8.4, 2.6), main.spot),
        wait(0.35, 'count'),
        run(() => (main.prop.hi = [q.j, q.j < 7 ? q.j + 1 : q.j - 1])),
        go(nb.spot),
        wait(0.35, 'count'),
        run(() => {
          nb.prop.hi = [(q.j + 2) % 8];
          advisor.hold('card', tasteColor(q.gx, q.gy), String(cardNo(q)));
        }),
        go(P(8.4, 2.6), P(8.4, 4.5), home),
        wait(0.8, 'count'),
        run(() => answer(c, q, picked)),
      );
    };

    const spawn = () => {
      const c = s.customer();
      c.then(
        go(s.door, s.inside),
        run(() => {
          if (line.length >= 6) {
            c.think('😩', 2);
            s.out(c);
            return;
          }
          line.join(c);
        }),
        until(() => !!c.data.served),
      );
    };

    w.narrate(
      'intro',
      memory
        ? L('O consultor sabe o cardápio “de cor”. A estante de fichas está empoeirada: ninguém consulta.', 'The advisor knows the menu “by heart”. The card shelf is dusty: nobody checks it.')
        : map
          ? L('As 80 fichas estão organizadas num mapa de sabores: caixas vizinhas guardam lanches parecidos.', 'The 80 cards are laid out on a flavour map: neighbouring boxes hold similar dishes.')
          : L('As 80 fichas de receita estão na estante, por número, em 10 caixas. O consultor só responde depois de consultá-las.', 'The 80 recipe cards sit on the shelf by number, in 10 boxes. The advisor only answers after checking them.'),
      memory
        ? L('Modelo de linguagem sem recuperação: só conhecimento paramétrico.', 'Language model without retrieval: parametric knowledge only.')
        : map
          ? L('Base vetorial: documentos indexados por embedding; semelhança = distância no espaço.', 'Vector store: documents indexed by embedding; similarity = distance in space.')
          : L('Base de conhecimento externa ao modelo; a resposta será ancorada nos documentos recuperados.', 'A knowledge base outside the model; the answer will be grounded in the retrieved documents.'),
    );

    return {
      tick(dt) {
        for (let n = w.arrivals(dt, 0.5); n > 0; n--) spawn();
        if (!busy) {
          const c = line.frontReady();
          if (c && !c.data.served) {
            c.data.served = true;
            serve(c);
          }
        }
        if (clearHi > 0) {
          clearHi -= dt;
          if (clearHi <= 0) for (const b of boxes) b.prop.hi = [];
        }
        for (const c of line.members) if (!c.data.served) patience(w, c, 20, dt);
        if (line.length >= 5)
          w.narrate(
            'queue',
            L(`Já são ${line.length} pessoas esperando no balcão de dúvidas.`, `There are already ${line.length} people waiting at the questions desk.`),
            L(
              map ? 'Mesmo com índice, cada resposta tem custo de recuperação + leitura; a fila mostra o throughput do pipeline.' : memory ? 'Rápido, mas a fila só é curta porque nada é verificado.' : 'A busca exaustiva domina o tempo de resposta: com mais documentos ou mais perguntas, a fila explode.',
              map ? 'Even with an index each answer costs retrieval + reading; the line shows the pipeline’s throughput.' : memory ? 'Fast, but the line is short only because nothing is verified.' : 'Exhaustive search dominates the response time: with more documents or more questions, the line explodes.',
            ),
            'warn',
            18,
          );
        w.stat('answered', L('Perguntas respondidas', 'Questions answered'), answered, 'good');
        if (memory) {
          w.stat('invented', L('Respostas inventadas', 'Made-up answers'), invented, invented ? 'bad' : undefined);
          w.stat('complaints', L('Reclamações de alergia', 'Allergy complaints'), complaints, complaints ? 'bad' : undefined);
        } else {
          w.stat('cited', L('Respostas com ficha citada', 'Answers citing a card'), cited, 'good');
          w.stat('compared', L('Fichas comparadas por pergunta', 'Cards compared per question'), lastCompared, map ? 'good' : 'warn');
        }
        w.stat('time', L('Tempo médio de resposta', 'Average answer time'), answered ? `${(totalTime / answered).toFixed(1)} s` : '—');
        void totalCompared;
      },
    };
  },
};

function shadeBox(gx: number): string {
  return ['#b0607a', '#b98a55', '#a88a2a', '#8a5a33', '#6b3d22'][gx];
}

// ------------------------------------------------------------------ LLM gateway
interface Desk {
  i: number;
  senior: boolean;
  a: Actor;
  home: Vec;
  line: Line;
  cur: Actor | null;
  left: number;
  away: boolean;
  jar: Prop;
  coins: number;
}

export const coordenador: ScenarioDef = {
  id: 'coordenador',
  group: 'gerencia',
  icon: '🧑‍🏫',
  title: L('O coordenador dos consultores', 'The advisors’ coordinator'),
  simulators: ['llm-gateway'],
  concepts: ['LLM Gateway', 'Model routing by difficulty', 'Per-tenant quota', 'Fallback model', 'Usage / cost metering'],
  size: { w: 15, h: 11 },
  modes: [
    {
      id: 'direto',
      label: L('Cada um vai direto', 'Everyone goes straight'),
      kitchen: L(
        'Os clientes das mesas levantam e vão direto ao consultor que quiserem. Quase todos escolhem o consultor experiente (e caro), mesmo para perguntas simples; os dois juniores ficam à toa e ninguém anota quanto cada mesa já consumiu.',
        'Customers get up from their tables and walk straight to whichever advisor they like. Nearly everyone picks the senior (expensive) advisor, even for simple questions; the two juniors sit idle and nobody notes how much each table has used.',
      ),
      system: L(
        'Sem gateway: cada cliente chama o modelo diretamente. O modelo mais caro satura, não há cota por cliente nem fallback, e o custo por tenant é invisível.',
        'No gateway: each client calls a model directly. The priciest model saturates, there is no per-client quota or fallback, and per-tenant cost is invisible.',
      ),
    },
    {
      id: 'coordenador',
      label: L('Com coordenador', 'With a coordinator'),
      kitchen: L(
        'Um coordenador de prancheta fica na frente dos três consultores. Ele ouve a pergunta, manda as fáceis aos juniores e as difíceis ao experiente, risca na lousa o consumo de cada mesa e segura a mesa que passou da cota. Se o experiente está ocupado ou no intervalo, encaminha a um júnior.',
        'A coordinator with a clipboard stands in front of the three advisors. He hears the question, sends easy ones to the juniors and hard ones to the senior, tallies each table’s usage on the board and holds back a table over its quota. If the senior is busy or on break, he redirects to a junior.',
      ),
      system: L(
        'LLM Gateway: ponto único na frente dos modelos que faz roteamento por custo/dificuldade, rate limit e cota por tenant, fallback quando um modelo está indisponível e medição de uso.',
        'LLM Gateway: a single entry in front of the models doing routing by cost/difficulty, per-tenant rate limits and quotas, fallback when a model is unavailable, and usage metering.',
      ),
    },
  ],
  actions: [{ id: 'intervalo', icon: '☕', label: L('Consultor experiente sai para o intervalo', 'Senior advisor goes on break') }],
  build(w, mode) {
    const coord = mode === 'coordenador';
    const s = shop(w, { room: { x: 1, y: 1, w: 13, d: 7 }, sign: L('Consultoria do Lanche', 'Burger Advice Corner') });
    s.roomProp.zones = [{ x: 1, y: 1, w: 13, d: 2.6, floor: 'wood' }];
    const PRICE = [3, 1, 1];
    const desks: Desk[] = [2, 6, 10].map((x, i) => {
      counterRow(w, x, 2, 2, 'x', 'wood');
      const senior = i === 0;
      w.add({ kind: 'sign', x: x + 0.1, y: 2, z: 1.72, len: 1.8, text: senior ? L('Experiente · 3 moedas', 'Senior · 3 coins') : L('Júnior · 1 moeda', 'Junior · 1 coin'), color: senior ? '#8a5a33' : '#b57b48' });
      const jar = w.add<Prop>({ kind: 'basket', x: x + 1.2, y: 2, z: 0.9, items: 0, item: 'coins', color: '#c9a36a' });
      w.add({ kind: 'book', x: x + 0.1, y: 2, z: 0.9, lines: senior ? 10 : 4, color: senior ? '#7a3b2e' : '#3f6fb0' });
      const a = staff(w, 'advisor', P(x + 1, 1.55));
      if (senior) {
        a.look = { ...a.look, apron: '#c9a14a', hair: '#c9c9c9' };
        a.badge = '#e8b931';
        a.data.name = L('Consultor experiente', 'Senior advisor');
      } else a.data.name = L('Consultor júnior', 'Junior advisor');
      return { i, senior, a, home: P(x + 1, 1.55), line: new Line([P(x + 1, 3.45), P(x + 1, 5.2)], 0.6), cur: null, left: 0, away: false, jar, coins: 0 };
    });
    w.add({ kind: 'bench', x: 12.5, y: 1.2, w: 1.5 });
    w.add({ kind: 'sign', x: 12.5, y: 1, z: 1.75, len: 1.4, text: L('Copa', 'Break room') });
    w.add({ kind: 'plant', x: 1.1, y: 1.2 });
    const tables = [P(1.4, 6.5), P(4, 6.6), P(10, 6.6), P(12.6, 6.5)];
    const seats: { at: Vec; table: number; c: Actor | null }[] = [];
    tables.forEach((t, k) => {
      w.add({ kind: 'table', x: t.x, y: t.y, number: k + 1, color: GROUP[k] });
      for (const dx of [-0.7, 0.7]) {
        const at = P(t.x + 0.5 + dx, t.y + 0.55);
        w.add({ kind: 'chair', x: at.x - 0.5, y: at.y - 0.3, color: GROUP[k] });
        seats.push({ at: P(at.x, at.y + 0.1), table: k, c: null });
      }
    });
    const board = coord
      ? w.add<Prop>({ kind: 'chalk', x: 12, y: 4.2, z: 0.5, len: 2, h: 1.4, face: 'x', standing: true, depthBias: 1, title: L('Consumo das mesas', 'Table usage'), lines: [] })
      : null;
    const coordSpot = P(8.7, 5.75);
    const coordinator = coord ? staff(w, 'manager', coordSpot) : null;
    if (coordinator) {
      coordinator.hold('clipboard');
      coordinator.data.name = L('Coordenador', 'Coordinator');
    }
    const cLine = new Line([P(8.7, 6.5), P(7.5, 7.3), P(6.4, 7.7)], 0.62);
    const QUOTA = 7;
    const WINDOW = 30;
    const usage: { t: number; table: number; coins: number }[] = [];

    let answered = 0;
    let spent = 0;
    let refused = 0;
    let fallback = 0;
    let gaveUp = 0;
    let hardBySenior = 0;
    let poor = 0;
    let cBusy = false;
    const senior = desks[0];

    // seated customers
    seats.forEach((st) => {
      const c = s.customer();
      c.x = st.at.x;
      c.y = st.at.y;
      c.badge = GROUP[st.table];
      c.data.table = st.table;
      c.data.seat = st;
      st.c = c;
    });

    const backToSeat = (c: Actor, mood?: 'happy' | 'angry' | 'sad') => {
      if (mood) c.mood = mood;
      const st = c.data.seat as { at: Vec };
      c.data.asking = false;
      c.now(go(P(c.x, 5.9), P(st.at.x, 5.9), st.at), run(() => (c.mood = 'ok')));
    };

    const joinDesk = (c: Actor, d: Desk) => {
      c.data.desk = d.i;
      c.now(go(P(c.x, 5.9), P(d.home.x, 5.6)), run(() => d.line.join(c)), until(() => !c.data.asking || !d.line.has(c)));
    };

    const routeAtCoordinator = (c: Actor) => {
      const table = c.data.table as number;
      const hard = c.data.hard as boolean;
      const used = usage.filter((u) => u.table === table && w.t - u.t < WINDOW).reduce((a, u) => a + u.coins, 0);
      cLine.leave(c);
      cBusy = false;
      if (used >= QUOTA) {
        refused++;
        coordinator!.say(L(`A mesa ${table + 1} já usou a cota. Volte daqui a pouco!`, `Table ${table + 1} has used its quota. Come back in a bit!`), 2);
        c.think('😒', 2);
        w.narrate(
          'quota',
          L(`A mesa ${table + 1} já gastou ${used} moedas nos últimos ${WINDOW} s: o coordenador pediu que o cliente volte depois.`, `Table ${table + 1} already spent ${used} coins in the last ${WINDOW} s: the coordinator asked the customer to come back later.`),
          L('Cota por tenant no gateway: um cliente barulhento não consome a capacidade (nem o orçamento) de todos.', 'Per-tenant quota at the gateway: one noisy client can’t eat everyone’s capacity (or budget).'),
          'warn',
          10,
        );
        backToSeat(c, 'sad');
        return;
      }
      const juniors = [desks[1], desks[2]].sort((a, b) => a.line.length - b.line.length);
      let d: Desk;
      if (hard && !senior.away && senior.line.length < 3) {
        d = senior;
        coordinator!.say(L('Pergunta difícil: com o experiente.', 'Hard question: to the senior.'), 1.4);
      } else if (hard) {
        d = juniors[0];
        fallback++;
        coordinator!.say(senior.away ? L('O experiente está no intervalo, o júnior te ajuda.', 'The senior is on break, a junior will help.') : L('O experiente está cheio, o júnior te ajuda.', 'The senior is swamped, a junior will help.'), 1.8);
        w.narrate(
          'fallback',
          L(
            senior.away ? 'O experiente está no intervalo: o coordenador mandou a pergunta difícil a um júnior, que consulta o livro grosso com mais calma.' : 'A fila do experiente está cheia: o coordenador encaminhou a pergunta difícil a um júnior.',
            senior.away ? 'The senior is on break: the coordinator sent the hard question to a junior, who checks the thick book more slowly.' : 'The senior’s line is full: the coordinator forwarded the hard question to a junior.',
          ),
          L('Fallback: quando o modelo preferido está indisponível ou saturado, o gateway roteia para outro modelo, aceitando qualidade/latência um pouco piores em vez de erro.', 'Fallback: when the preferred model is unavailable or saturated, the gateway routes to another model, accepting slightly worse quality/latency instead of an error.'),
          'info',
          10,
        );
      } else {
        d = juniors[0];
        coordinator!.say(L(`Fácil: Júnior ${d.i}.`, `Easy one: Junior ${d.i}.`), 1.2);
        w.narrate(
          'route-easy',
          L('Pergunta simples (“tem opção sem cebola?”): o coordenador mandou ao júnior, que cobra 1 moeda em vez de 3.', 'Simple question (“any option without onion?”): the coordinator sent it to a junior, who charges 1 coin instead of 3.'),
          L('Roteamento por custo/dificuldade: o gateway escolhe o modelo mais barato capaz de responder, reservando o modelo caro para o que precisa dele.', 'Cost/difficulty routing: the gateway picks the cheapest model able to answer, saving the expensive model for what needs it.'),
          'good',
          16,
        );
      }
      usage.push({ t: w.t, table, coins: PRICE[d.i] });
      joinDesk(c, d);
    };

    const ask = (st: { c: Actor | null; table: number }) => {
      const c = st.c;
      if (!c || c.data.asking) return;
      c.data.asking = true;
      c.data.hard = w.chance(0.3);
      c.data.waited = 0;
      c.mood = 'ok';
      if (coord) {
        c.now(
          go(P(c.x, 5.9)),
          run(() => cLine.join(c)),
          until(() => !cLine.has(c)),
        );
        return;
      }
      const d = c.data.hard || w.chance(0.7) ? senior : w.pick([desks[1], desks[2]]);
      joinDesk(c, d);
    };

    w.narrate(
      'intro',
      coord
        ? L('O coordenador já está de prancheta na mão. Cada mesa tem cota de 7 moedas a cada 30 s; a mesa 3 é a mais tagarela.', 'The coordinator already has his clipboard. Each table has a quota of 7 coins per 30 s; table 3 is the chattiest.')
        : L('Sem ninguém organizando, cada cliente escolhe o consultor. A mesa 3 é a mais tagarela.', 'With nobody organising, each customer picks an advisor. Table 3 is the chattiest.'),
      coord
        ? L('Gateway na frente de 3 modelos: 1 grande e caro, 2 pequenos e baratos.', 'Gateway in front of 3 models: 1 large and pricey, 2 small and cheap.')
        : L('Clientes chamando os modelos diretamente, sem roteamento, cota ou medição.', 'Clients calling the models directly, with no routing, quota or metering.'),
    );

    return {
      act(id) {
        if (id !== 'intervalo' || senior.away) return;
        senior.away = true;
        senior.a.say(L('Vou tomar um café, volto já.', 'Grabbing a coffee, back soon.'), 1.8);
        senior.a.now(
          go(P(5, 1.55), P(12.2, 1.55), P(13.2, 1.9)),
          run(() => senior.a.hold('cup')),
          wait(16, 'eat'),
          run(() => senior.a.drop()),
          go(P(12.2, 1.55), senior.home),
          run(() => {
            senior.away = false;
            w.narrate(
              'back',
              L('O consultor experiente voltou do intervalo.', 'The senior advisor is back from his break.'),
              L('O modelo principal voltou a ficar disponível; o gateway volta a rotear para ele.', 'The primary model is available again; the gateway routes to it again.'),
              'info',
              1,
            );
          }),
        );
        w.narrate(
          'break',
          coord
            ? L('O consultor experiente saiu para o intervalo. O coordenador passa a mandar as perguntas difíceis aos juniores.', 'The senior advisor went on break. The coordinator starts sending hard questions to the juniors.')
            : L('O consultor experiente saiu para o intervalo, mas a fila dele continua lá, parada, esperando a volta.', 'The senior advisor went on break, but his line stays there, stuck, waiting for him.'),
          coord
            ? L('Indisponibilidade do provedor principal: o gateway detecta e aplica fallback automático.', 'Primary provider outage: the gateway detects it and applies automatic fallback.')
            : L('Sem gateway, a indisponibilidade de um modelo vira erro/espera para todos os clientes acoplados a ele.', 'Without a gateway, one model’s outage becomes errors/waits for every client tied to it.'),
          'warn',
          1,
        );
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 0.8); n > 0; n--) {
          const idle = seats.filter((st) => st.c && !st.c.data.asking);
          if (!idle.length) break;
          const weighted = idle.flatMap((st) => (st.table === 2 ? [st, st, st] : [st]));
          ask(w.pick(weighted));
        }
        // coordinator
        if (coordinator && !cBusy) {
          const c = cLine.frontReady();
          if (c) {
            cBusy = true;
            c.say(c.data.hard ? L('Pergunta difícil sobre alergias!', 'A hard allergy question!') : L('Tem opção sem cebola?', 'Any option without onion?'), 1.2);
            coordinator.pose = 'count';
            coordinator.now(
              wait(0.7, 'count'),
              run(() => {
                coordinator.pose = undefined;
                routeAtCoordinator(c);
              }),
            );
          }
        }
        // advisors
        for (const d of desks) {
          if (d.away) {
            for (const c of d.line.members) {
              if (patience(w, c, 10, dt) && c.data.waited > 18) {
                d.line.leave(c);
                gaveUp++;
                backToSeat(c, 'angry');
                w.narrate(
                  'stuck',
                  L('Um cliente cansou de esperar o experiente voltar do intervalo e voltou para a mesa sem resposta.', 'A customer got tired of waiting for the senior to return from his break and went back to his table with no answer.'),
                  L('Sem fallback, a indisponibilidade de um modelo vira timeout para quem estava preso nele.', 'Without fallback, one model being down becomes a timeout for whoever was tied to it.'),
                  'bad',
                  10,
                );
              }
            }
            continue;
          }
          if (!d.cur) {
            const c = d.line.frontReady();
            if (c) {
              d.cur = c;
              const hard = c.data.hard as boolean;
              d.left = d.senior ? 2 : hard ? 3.6 : 2.2;
              d.a.pose = d.senior || !hard ? 'talk' : 'count';
            }
          } else {
            d.left -= dt;
            if (d.left <= 0) {
              const c = d.cur;
              d.cur = null;
              d.a.pose = undefined;
              d.line.leave(c);
              answered++;
              spent += PRICE[d.i];
              d.coins += PRICE[d.i];
              d.jar.items = d.coins;
              w.puff('coin', P(d.home.x + 0.7, 2.5), 1.2, PRICE[d.i]);
              const hard = c.data.hard as boolean;
              if (hard && d.senior) hardBySenior++;
              const weak = hard && !d.senior && w.chance(0.3);
              if (weak) poor++;
              d.a.say(weak ? L('Acho que sim… não tenho certeza.', 'I think so… not sure.') : d.senior ? L('Pode pedir tranquilo!', 'You can order safely!') : L('Prontinho!', 'All set!'), 1.3);
              backToSeat(c, weak ? 'sad' : 'happy');
            }
          }
          for (const c of d.line.members) if (c !== d.cur) patience(w, c, 14, dt);
        }
        if (!coord && senior.line.length >= 4)
          w.narrate(
            'swamped',
            L(`A fila do consultor experiente tem ${senior.line.length} pessoas, a maioria com perguntas simples, enquanto os juniores estão parados.`, `The senior advisor’s line has ${senior.line.length} people, most with simple questions, while the juniors sit idle.`),
            L('Todo o tráfego no modelo mais caro: latência alta, custo alto e capacidade barata ociosa. Falta roteamento.', 'All traffic on the most expensive model: high latency, high cost and cheap capacity idle. Routing is missing.'),
            'warn',
            14,
          );
        if (board) {
          board.lines = tables.map((_, k) => {
            const used = usage.filter((u) => u.table === k && w.t - u.t < WINDOW).reduce((a, u) => a + u.coins, 0);
            return { t: L(`Mesa ${k + 1}: ${'|'.repeat(Math.min(9, used))} ${used}/${QUOTA}`, `Table ${k + 1}: ${'|'.repeat(Math.min(9, used))} ${used}/${QUOTA}`), c: used >= QUOTA ? '#ff9a7a' : undefined };
          });
          w.every('meter', 26, () => {
            const per = tables.map((_, k) => usage.filter((u) => u.table === k).reduce((a, u) => a + u.coins, 0));
            w.narrate(
              'meter',
              L(`Na lousa do coordenador: mesa 1 gastou ${per[0]}, mesa 2 ${per[1]}, mesa 3 ${per[2]} e mesa 4 ${per[3]} moedas até agora.`, `On the coordinator’s board: table 1 spent ${per[0]}, table 2 ${per[1]}, table 3 ${per[2]} and table 4 ${per[3]} coins so far.`),
              L('Medição de uso por tenant: o gateway sabe quanto cada cliente consumiu e pode faturar, alertar ou limitar.', 'Per-tenant usage metering: the gateway knows how much each client consumed and can bill, alert or throttle.'),
              'info',
              1,
            );
          });
        }
        if (coordinator && !cBusy && coordinator.near(coordSpot, 0.2)) coordinator.face(P(8.7, 7));
        w.stat('answered', L('Perguntas respondidas', 'Questions answered'), answered, 'good');
        w.stat('spent', L('Moedas gastas', 'Coins spent'), spent, answered && spent / answered > 2.2 ? 'warn' : undefined);
        w.stat('sline', L('Fila do experiente', 'Senior’s line'), senior.line.length, senior.line.length >= 4 ? 'bad' : undefined);
        if (coord) {
          w.stat('refused', L('Seguradas pela cota', 'Held by quota'), refused, refused ? 'warn' : undefined);
          w.stat('fallback', L('Encaminhadas a um júnior', 'Redirected to a junior'), fallback);
        }
        w.stat('hard', L('Difíceis com o experiente', 'Hard ones with the senior'), hardBySenior);
        if (poor) w.stat('poor', L('Respostas inseguras', 'Unsure answers'), poor, 'warn');
        if (gaveUp) w.stat('gave', L('Voltaram sem resposta', 'Went back unanswered'), gaveUp, 'bad');
      },
    };
  },
};

// ------------------------------------------------------------------ agent orchestration
type Task = 'carnes' | 'paes' | 'hamb' | 'bolo' | 'brioche';
const TASKS: Record<Task, { label: L; color: string; x: number }> = {
  carnes: { label: L('Carnes 50', 'Patties 50'), color: '#c96b5b', x: 9.2 },
  paes: { label: L('Pães 50', 'Buns 50'), color: '#d6a05a', x: 10.2 },
  brioche: { label: L('Brioche 50', 'Brioche 50'), color: '#e8b931', x: 10.2 },
  hamb: { label: L('Hambúrgueres', 'Burgers'), color: '#7c4a2c', x: 11.2 },
  bolo: { label: L('Bolo p/ 50', 'Cake for 50'), color: '#f5b8c9', x: 12.2 },
};

export const festa: ScenarioDef = {
  id: 'festa',
  group: 'gerencia',
  icon: '🎉',
  title: L('A festa para 50 pessoas', 'The party for 50 people'),
  simulators: ['agent-orchestration'],
  concepts: ['Orchestrator agent', 'Task decomposition / planning', 'Sub-agents & tools', 'Dependencies', 'Result verification', 'Re-planning on failure'],
  size: { w: 15, h: 11 },
  modes: [
    {
      id: 'cada-um-por-si',
      label: L('Cada um por si', 'Everyone on their own'),
      kitchen: L(
        'O caixa anota a festa, confirma na hora para o cliente e pendura o pedido na cozinha. Estoque, chapa e confeitaria fazem cada um a sua parte do jeito que entenderam, sem ninguém conferir. Se os pães não chegam, ninguém percebe até o dia da festa.',
        'The cashier writes down the party, confirms it to the customer on the spot and pins the order in the kitchen. Stock, grill and pastry each do their part the way they understood it, with nobody checking. If the buns don’t arrive, nobody notices until party day.',
      ),
      system: L(
        'Agentes sem orquestração: cada um age sozinho, sem plano compartilhado nem verificação. O sistema declara sucesso antes de ter o resultado e falhas parciais passam despercebidas.',
        'Agents without orchestration: each acts alone, with no shared plan or verification. The system declares success before having the result, and partial failures go unnoticed.',
      ),
    },
    {
      id: 'gerente-confere',
      label: L('Gerente planeja e confere', 'Manager plans and checks'),
      kitchen: L(
        'A gerente recebe o pedido da festa, quebra em tarefas na lousa (carnes, pães, hambúrgueres, bolo), entrega cada uma a quem sabe fazer, confere cada resultado na mesa da festa e só então confirma ao cliente. Se a padaria falha, ela refaz o plano.',
        'The manager takes the party order, breaks it into tasks on the board (patties, buns, burgers, cake), hands each to whoever can do it, checks every result on the party table and only then confirms to the customer. If the bakery fails, she re-plans.',
      ),
      system: L(
        'Orquestrador: decompõe o objetivo em subtarefas, delega a sub-agentes/ferramentas, respeita dependências, verifica cada saída e replaneja diante de falhas antes de responder ao usuário.',
        'Orchestrator: decomposes the goal into subtasks, delegates to sub-agents/tools, respects dependencies, verifies every output and re-plans on failure before answering the user.',
      ),
    },
  ],
  actions: [{ id: 'falha', icon: '🥖', label: L('Padaria não entrega os pães', 'Bakery fails to deliver the buns') }],
  build(w, mode) {
    const orch = mode === 'gerente-confere';
    const s = shop(w, { room: { x: 1, y: 1, w: 13, d: 7 }, sign: L('Hamburgueria & Eventos', 'Burgers & Events') });
    s.roomProp.zones = [{ x: 1, y: 1, w: 13, d: 2.8, floor: 'kitchen' }];

    // --- stations
    w.add({ kind: 'shelf', x: 1.3, y: 1, w: 2, d: 1, items: ['#d6a05a', '#c96b5b', '#d6a05a', '#c96b5b', '#e8c27a', '#d6a05a'].map((color) => ({ color })) });
    w.add({ kind: 'fridge', x: 3.4, y: 1, label: L('Carnes', 'Meat') });
    w.add({ kind: 'sign', x: 1.5, y: 1, z: 2.0, len: 1.8, text: L('Estoque', 'Stock') });
    const grill = w.add<Prop>({ kind: 'griddle', x: 5.5, y: 1, w: 2, d: 1, patties: [], slots: 6 });
    w.add({ kind: 'sign', x: 5.7, y: 1, z: 2.0, len: 1.6, text: L('Chapa', 'Grill') });
    const oven = w.add<Prop>({ kind: 'oven', x: 9, y: 1, loaves: 0 });
    counterRow(w, 10, 1, 2, 'x');
    w.add({ kind: 'board', x: 10, y: 1, z: 0.9 });
    w.add({ kind: 'sign', x: 9.4, y: 1, z: 2.0, len: 2.2, text: L('Confeitaria', 'Pastry') });
    w.add({ kind: 'crate', x: 12.6, y: 1.2, s: 0.6, color: '#b98a55' });
    const breadPile = w.add<Prop>({ kind: 'basket', x: 1.1, y: 3.4, items: 5, item: 'bread', hidden: true });

    // --- the party table
    counterRow(w, 9, 5, 4, 'x', 'wood');
    w.add({ kind: 'sign', x: 9.6, y: 5, z: 1.7, len: 2.6, text: L('Mesa da festa', 'Party table') });
    const staged = new Map<Task, Prop>();
    (Object.keys(TASKS) as Task[]).forEach((k) => {
      const t = TASKS[k];
      staged.set(k, w.add<Prop>({ kind: 'crate', x: t.x, y: 5.15, z: 0.9, s: 0.55, color: t.color, label: t.label, hidden: true, hi: false }));
    });
    w.add({ kind: 'plant', x: 13.3, y: 6.8 });
    w.add({ kind: 'table', x: 6.6, y: 6.3 });
    w.add({ kind: 'chair', x: 7.4, y: 6.6 });

    // --- front: manager desk + plan board, or a plain register
    const board = orch
      ? w.add<Prop>({ kind: 'chalk', x: 2.4, y: 4.5, z: 0.5, len: 3, h: 1.5, face: 'x', standing: true, depthBias: 2, title: L('Festa dos 50', 'Party of 50'), lines: [] })
      : null;
    if (orch) w.add({ kind: 'table', x: 1.4, y: 5.6, items: ['clipboard'] });
    const rail = !orch ? w.add<Prop>({ kind: 'rail', x: 5, y: 1, w: 0.4, face: 'x', z: 1.6, tickets: [], max: 1 }) : null;
    if (!orch) {
      counterRow(w, 2, 4.6, 3, 'x', 'red');
      w.add<Prop>({ kind: 'register', x: 3, y: 4.6, z: 0.9 });
      w.add({ kind: 'sign', x: 2.8, y: 4.6, z: 1.75, len: 1.4, text: L('Caixa', 'Register') });
    }
    const manager = orch ? staff(w, 'manager', P(3.4, 6.3)) : staff(w, 'cashier', P(3.5, 4.1));
    manager.data.name = orch ? L('Gerente', 'Manager') : L('Caixa', 'Cashier');
    const mHome = orch ? P(3.4, 6.3) : P(3.5, 4.1);
    const custSpot = orch ? P(3.4, 7.4) : P(3.5, 6.0);
    const stockA = staff(w, 'stock', P(2.6, 2.4));
    const cook = staff(w, 'cook', P(6.5, 2.35));
    const baker = staff(w, 'baker', P(10.5, 2.35));
    const homes = new Map<Actor, Vec>([
      [stockA, P(2.6, 2.4)],
      [cook, P(6.5, 2.35)],
      [baker, P(10.5, 2.35)],
    ]);
    const behind = (t: Task) => P(TASKS[t].x + 0.3, 4.5);
    const front = (t: Task) => P(TASKS[t].x + 0.3, 6.5);

    // --- state
    let phase: 'idle' | 'order' | 'work' | 'party' = 'idle';
    let idleT = 1.5;
    let breadFail = false;
    let breadDue = 0;
    let breadArrived = false;
    let replanned = false;
    let organizer: Actor | null = null;
    let partyT = 0;
    let complete = 0;
    let earlyConfirm = 0;
    let failed = 0;
    let replans = 0;
    let checks = 0;
    const ready = new Set<Task>();
    const checked = new Set<Task>();
    const checkQueue: Task[] = [];
    let plan: { task: Task | 'fail'; who: L; ok: boolean; bad?: boolean }[] = [];

    const drawBoard = () => {
      if (!board) return;
      board.lines = plan.map((p) => ({
        t:
          p.task === 'fail'
            ? L('✗ Pães: padaria falhou', '✗ Buns: bakery failed')
            : L(`${p.ok ? '☑' : '☐'} ${TASKS[p.task].label.pt}`, `${p.ok ? '☑' : '☐'} ${TASKS[p.task].label.en}`),
        c: p.task === 'fail' ? '#ff9a7a' : p.ok ? '#9fe0a0' : undefined,
      }));
    };

    const stage = (t: Task, label?: L) => {
      const p = staged.get(t)!;
      p.hidden = false;
      if (label) p.label = label;
      ready.add(t);
      if (orch) checkQueue.push(t);
    };

    const carry = (a: Actor, t: Task, kind: 'box' | 'tray' | 'dessert' | 'bread', work: number, label?: L, onDone?: () => void) => {
      const h = homes.get(a)!;
      a.then(
        wait(work, 'work'),
        run(() => a.hold(kind, TASKS[t].color)),
        go(P(h.x, 3.4), behind(t)),
        run(() => {
          a.drop();
          stage(t, label);
          onDone?.();
        }),
        go(P(h.x, 3.4), h),
      );
    };

    const bakery = () => {
      breadDue = w.t + (orch ? 9 : 7);
      breadArrived = false;
    };

    const startWork = () => {
      phase = 'work';
      bakery();
      // stock: patties, then wait for the bakery
      stockA.then(go(P(3.9, 2.4)), run(() => (stockA.pose = 'work')), wait(1.2), run(() => (stockA.pose = undefined)), go(homes.get(stockA)!));
      carry(stockA, 'carnes', 'box', 0.2);
      // grill: needs patties first when orchestrated
      cook.then(
        until(() => !orch || ready.has('carnes'), 'idle'),
        run(() => {
          cook.pose = 'work';
          grill.patties = Array.from({ length: 6 }, () => ({ c: 0.2 }));
        }),
        until((dt) => {
          for (const p of grill.patties as { c: number }[]) p.c += dt / (4 + w.rush * 1.5);
          return (grill.patties as { c: number }[])[0].c >= 0.85;
        }, 'work'),
        run(() => {
          grill.patties = [];
          cook.pose = undefined;
        }),
      );
      carry(cook, 'hamb', 'tray', 0.1);
      // pastry: the cake (misread as 30 when nobody checks)
      const misread = !orch && w.chance(0.6);
      baker.then(run(() => (oven.loaves = 2)));
      carry(baker, 'bolo', 'dessert', 4.5, misread ? L('Bolo p/ 30', 'Cake for 30') : TASKS.bolo.label, () => {
        oven.loaves = 0;
        if (misread) {
          staged.get('bolo')!.color = '#e05d8a';
          w.narrate(
            'misread',
            L('A confeiteira leu “30” no papel pendurado e fez um bolo pequeno demais. Ninguém comparou com o pedido.', 'The pastry cook read “30” on the pinned slip and baked a cake too small. Nobody compared it with the order.'),
            L('Sub-agente interpretou mal a tarefa e ninguém validou a saída contra o objetivo.', 'A sub-agent misread its task and nobody validated the output against the goal.'),
            'warn',
            1,
          );
        }
      });
    };

    const newParty = () => {
      phase = 'order';
      plan = [];
      replanned = false;
      ready.clear();
      checked.clear();
      checkQueue.length = 0;
      for (const p of staged.values()) {
        p.hidden = true;
        p.hi = false;
      }
      staged.get('bolo')!.color = TASKS.bolo.color;
      staged.get('bolo')!.label = TASKS.bolo.label;
      drawBoard();
      const c = s.customer({ shirt: COLORS.purple });
      organizer = c;
      c.data.name = L('Organizador da festa', 'Party organiser');
      c.then(
        go(s.door, s.inside, custSpot),
        run(() => {
          c.face(manager);
          c.say(L('Quero uma festa para 50 pessoas!', 'I want a party for 50 people!'), 2.2);
        }),
        wait(1.6, 'talk'),
        run(() => (orch ? planParty() : confirmNow())),
      );
    };

    const confirmNow = () => {
      manager.say(L('Confirmado! Pode contar com a gente!', 'Confirmed! You can count on us!'), 2);
      earlyConfirm++;
      (rail!.tickets as Ticket[]).splice(0, 9, { n: 50, color: COLORS.purple });
      w.narrate(
        'early',
        L('O caixa confirmou a festa na hora, antes de saber se havia pães, carne ou bolo, e pendurou o pedido na cozinha para quem quisesse ler.', 'The cashier confirmed the party on the spot, before knowing whether there were buns, patties or cake, and pinned the order in the kitchen for whoever cared to read.'),
        L('Sucesso declarado antes do resultado: sem orquestrador, ninguém garante que as subtarefas foram concluídas.', 'Success declared before the result: with no orchestrator, nobody guarantees the subtasks were completed.'),
        'warn',
        1,
      );
      const c = organizer!;
      c.mood = 'happy';
      c.leave(s.inside, s.door, s.right);
      partyT = 24;
      startWork();
    };

    const planParty = () => {
      manager.say(L('Vou montar o plano na lousa.', 'Let me put the plan on the board.'), 1.6);
      plan = [
        { task: 'carnes', who: L('Estoque', 'Stock'), ok: false },
        { task: 'paes', who: L('Padaria', 'Bakery'), ok: false },
        { task: 'hamb', who: L('Chapa', 'Grill'), ok: false },
        { task: 'bolo', who: L('Confeitaria', 'Pastry'), ok: false },
      ];
      manager.now(
        go(P(3.9, 5.6)),
        run(() => (manager.pose = 'work')),
        wait(1.4),
        run(() => {
          manager.pose = undefined;
          drawBoard();
          w.narrate(
            'plan',
            L('A gerente quebrou a festa em quatro tarefas na lousa: carnes do estoque, pães da padaria, hambúrgueres na chapa (depois das carnes) e o bolo da confeitaria.', 'The manager broke the party into four tasks on the board: patties from stock, buns from the bakery, burgers on the grill (after the patties) and the cake from pastry.'),
            L('Planejamento: o orquestrador decompõe o objetivo em subtarefas com responsáveis e dependências antes de executar.', 'Planning: the orchestrator decomposes the goal into subtasks with owners and dependencies before executing.'),
            'info',
            1,
          );
          manager.hold('ticket', COLORS.purple);
        }),
        go(P(1.6, 5), P(1.6, 3.3), P(2.6, 3.3)),
        run(() => manager.say(L('50 carnes e receber os pães!', '50 patties and receive the buns!'), 1.4)),
        wait(0.8, 'talk'),
        go(P(6.5, 3.3)),
        run(() => manager.say(L('Hambúrgueres assim que a carne sair.', 'Burgers as soon as the patties are out.'), 1.4)),
        wait(0.8, 'talk'),
        go(P(10.5, 3.3)),
        run(() => manager.say(L('Um bolo para 50, por favor.', 'A cake for 50, please.'), 1.4)),
        wait(0.8, 'talk'),
        run(() => {
          manager.drop();
          startWork();
          w.narrate(
            'delegate',
            L('A gerente entregou um bilhete a cada estação. A chapa só começa quando as carnes estiverem separadas.', 'The manager handed a slip to each station. The grill only starts once the patties are ready.'),
            L('Delegação a sub-agentes especializados, com a dependência carnes → hambúrgueres respeitada pelo orquestrador.', 'Delegation to specialised sub-agents, with the patties → burgers dependency enforced by the orchestrator.'),
            'info',
            1,
          );
        }),
        go(P(1.6, 3.3), P(1.6, 5), mHome),
      );
    };

    const replan = () => {
      replanned = true;
      replans++;
      plan = plan.filter((p) => p.task !== 'paes');
      plan.splice(1, 0, { task: 'fail', who: L('Padaria', 'Bakery'), ok: false, bad: true }, { task: 'brioche', who: L('Confeitaria', 'Pastry'), ok: false });
      drawBoard();
      w.narrate(
        'replan',
        L('A gerente riscou a padaria da lousa e refez o plano: a confeitaria vai assar 50 pães brioche depois do bolo.', 'The manager crossed the bakery off the board and re-planned: pastry will bake 50 brioche buns after the cake.'),
        L('Replanejamento: ao detectar a falha de uma subtarefa, o orquestrador escolhe uma alternativa (outra ferramenta/agente) em vez de seguir ou desistir.', 'Re-planning: on detecting a failed subtask, the orchestrator picks an alternative (another tool/agent) instead of carrying on or giving up.'),
        'good',
        1,
      );
      manager.now(
        go(P(1.6, 5), P(1.6, 3.3), P(10.5, 3.3)),
        run(() => manager.say(L('Mudança de plano: 50 brioches!', 'Change of plan: 50 brioches!'), 1.8)),
        wait(1, 'talk'),
        go(P(1.6, 3.3), P(1.6, 5), mHome),
      );
      baker.then(run(() => (oven.loaves = 5)));
      carry(baker, 'brioche', 'bread', 4, undefined, () => (oven.loaves = 0));
    };

    const deliveryRun = () => {
      breadArrived = true;
      const d = staff(w, 'baker', s.right, 2.4);
      d.data.name = L('Entregador da padaria', 'Bakery courier');
      d.look = { ...d.look, shirt: '#a0522d' };
      d.hold('bread');
      let atDoor = false;
      d.then(
        go(s.door, s.inside, P(1.6, 5), P(1.6, 3.6)),
        run(() => {
          d.drop();
          atDoor = true;
          breadPile.hidden = false;
          d.say(L('50 pães da padaria!', '50 buns from the bakery!'), 1.4);
        }),
        run(() => d.leave(P(1.6, 5), s.inside, s.door, s.right)),
      );
      stockA.then(
        until(() => atDoor),
        go(P(2.6, 3.4), P(2, 3.4)),
        run(() => {
          breadPile.hidden = true;
          stockA.hold('bread', TASKS.paes.color);
        }),
        go(P(2.6, 3.4), behind('paes')),
        run(() => {
          stockA.drop();
          stage('paes');
        }),
        go(P(2.6, 3.4), homes.get(stockA)!),
      );
    };

    w.narrate(
      'intro',
      orch
        ? L('Hoje tem encomenda grande. A gerente tem uma lousa, uma prancheta e o hábito de conferir tudo na mesa da festa.', 'A big order today. The manager has a board, a clipboard and the habit of checking everything on the party table.')
        : L('Hoje tem encomenda grande. Quem atender, anota e pendura na cozinha; cada estação se vira.', 'A big order today. Whoever takes it writes it down and pins it in the kitchen; each station manages on its own.'),
      orch
        ? L('Um agente orquestrador coordena três sub-agentes e uma ferramenta externa (a padaria).', 'An orchestrator agent coordinates three sub-agents and an external tool (the bakery).')
        : L('Vários agentes autônomos sem coordenador, plano ou verificação.', 'Several autonomous agents with no coordinator, plan or verification.'),
    );

    return {
      act(id) {
        if (id !== 'falha') return;
        breadFail = true;
        w.narrate(
          'falha',
          L('A padaria ligou: hoje não vai conseguir entregar os pães.', 'The bakery called: it can’t deliver the buns today.'),
          L('Falha de uma ferramenta externa no meio do fluxo. Quem vai perceber?', 'An external tool fails mid-flow. Who will notice?'),
          'bad',
          1,
        );
      },
      tick(dt) {
        // regular walk-ins keep the dining room busy (and the grill shared)
        for (let n = w.arrivals(dt, 0.35); n > 0; n--) {
          const c = s.customer();
          const seat = P(w.between(5.2, 8), w.between(6.2, 7.4));
          c.then(go(s.door, s.inside, seat), wait(w.between(3, 6), 'eat'), run(() => s.out(c)));
        }
        if (phase === 'idle') {
          idleT -= dt;
          if (idleT <= 0) newParty();
          return;
        }
        if (phase === 'work') {
          // the bakery delivery
          if (!breadArrived && w.t >= breadDue) {
            if (breadFail || (!orch && w.chance(0.35))) {
              breadArrived = true;
              breadFail = false;
              if (orch) {
                stockA.then(
                  go(P(2.6, 3.4), P(1.6, 3.4), P(1.6, 5), P(2.6, 6.2)),
                  run(() => stockA.say(L('Os pães da padaria não vieram!', 'The bakery’s buns never came!'), 2)),
                  wait(1.2, 'talk'),
                  run(() => {
                    w.narrate(
                      'no-bread',
                      L('O estoquista esperou a padaria até o horário combinado e avisou a gerente: os pães não vieram.', 'The stock keeper waited for the bakery until the agreed time and told the manager: the buns never came.'),
                      L('Falha detectada e reportada ao orquestrador por um sub-agente, com prazo (deadline) explícito.', 'Failure detected and reported to the orchestrator by a sub-agent, with an explicit deadline.'),
                      'bad',
                      1,
                    );
                    replan();
                  }),
                  go(P(1.6, 5), P(1.6, 3.4), homes.get(stockA)!),
                );
              } else {
                w.narrate(
                  'no-bread-silent',
                  L('A padaria não entregou os pães. O estoquista nem estava esperando, então ninguém percebeu.', 'The bakery didn’t deliver the buns. The stock keeper wasn’t even waiting, so nobody noticed.'),
                  L('Falha silenciosa: sem dono para a subtarefa e sem verificação, o erro só aparece para o usuário final.', 'Silent failure: with no owner for the subtask and no verification, the error only shows up for the end user.'),
                  'bad',
                  1,
                );
              }
            } else deliveryRun();
          }
          // manager checks each staged result
          if (orch && !manager.busy && checkQueue.length) {
            const t = checkQueue.shift()!;
            manager.now(
              go(front(t)),
              run(() => (manager.pose = 'count')),
              wait(1),
              run(() => {
                manager.pose = undefined;
                checks++;
                checked.add(t);
                staged.get(t)!.hi = true;
                const p = plan.find((x) => x.task === t);
                if (p) p.ok = true;
                drawBoard();
                w.narrate(
                  'check',
                  L(`A gerente foi até a mesa da festa e conferiu: ${TASKS[t].label.pt}, certinho. Marcou na lousa.`, `The manager walked to the party table and checked: ${TASKS[t].label.en}, all good. Ticked it on the board.`),
                  L('Verificação: o orquestrador valida a saída de cada sub-agente antes de considerá-la concluída.', 'Verification: the orchestrator validates each sub-agent’s output before marking it done.'),
                  'good',
                  6,
                );
              }),
              go(mHome),
            );
          }
          const breadOk = checked.has('paes') || checked.has('brioche');
          if (orch && breadOk && checked.has('carnes') && checked.has('hamb') && checked.has('bolo') && !manager.busy) {
            phase = 'party';
            const c = organizer!;
            manager.now(
              go(P(custSpot.x + 0.6, custSpot.y - 0.6)),
              run(() => {
                manager.say(L('Festa confirmada: tudo conferido!', 'Party confirmed: everything checked!'), 2.2);
                complete++;
                c.mood = 'happy';
                w.narrate(
                  'confirm',
                  L(`Só depois de conferir tudo na mesa da festa${replanned ? ' (com brioche no lugar do pão da padaria)' : ''}, a gerente confirmou ao cliente.`, `Only after checking everything on the party table${replanned ? ' (with brioche instead of the bakery’s buns)' : ''} did the manager confirm to the customer.`),
                  L('Resposta final só após todas as subtarefas verificadas: o orquestrador agrega os resultados e entrega um resultado confiável.', 'Final answer only after every subtask is verified: the orchestrator aggregates the results and delivers a reliable outcome.'),
                  'good',
                  1,
                );
              }),
              wait(1.6, 'talk'),
              go(mHome),
              run(() => {
                s.out(c);
                phase = 'idle';
                idleT = 4;
              }),
            );
          }
          if (!orch) {
            partyT -= dt;
            if (partyT <= 0) {
              phase = 'party';
              const missingBread = !ready.has('paes');
              const smallCake = staged.get('bolo')!.label !== TASKS.bolo.label;
              const c = s.customer({ shirt: COLORS.purple });
              organizer = c;
              c.then(
                go(s.door, s.inside, P(11, 6.6)),
                run(() => {
                  c.face(P(11, 5));
                  if (missingBread || smallCake) {
                    failed++;
                    c.mood = 'angry';
                    c.pose = 'point';
                    c.say(missingBread ? L('Cadê os pães?! Vocês confirmaram!', 'Where are the buns?! You confirmed!') : L('Bolo para 30? Somos 50!', 'A cake for 30? We are 50!'), 2.6);
                    w.narrate(
                      'party-fail',
                      L(
                        missingBread ? 'Dia da festa: há hambúrgueres e bolo na mesa, mas nenhum pão. A confirmação do caixa era só promessa.' : 'Dia da festa: o bolo serve 30, não 50. Ninguém conferiu o que cada estação entregou.',
                        missingBread ? 'Party day: there are burgers and cake on the table, but no buns. The cashier’s confirmation was just a promise.' : 'Party day: the cake serves 30, not 50. Nobody checked what each station delivered.',
                      ),
                      L('Erro descoberto pelo usuário final: sem verificação nem replanejamento, a falha de uma parte compromete o objetivo inteiro.', 'Error found by the end user: with no verification or re-planning, one part failing ruins the whole goal.'),
                      'bad',
                      1,
                    );
                  } else {
                    complete++;
                    c.mood = 'happy';
                    c.say(L('Deu tudo certo, que sorte!', 'It all worked out, lucky!'), 2);
                  }
                }),
                wait(2.4),
                run(() => {
                  c.pose = undefined;
                  s.out(c);
                  phase = 'idle';
                  idleT = 4;
                  (rail!.tickets as Ticket[]).splice(0, 9);
                }),
              );
            }
          }
        }
        if (!manager.busy && manager.near(mHome, 0.3)) manager.face(P(mHome.x, mHome.y + 2));
        w.stat('complete', L('Festas entregues completas', 'Parties delivered complete'), complete, 'good');
        if (orch) {
          w.stat('checks', L('Tarefas conferidas', 'Tasks checked'), checks);
          w.stat('replans', L('Planos refeitos', 'Re-plans'), replans, replans ? 'info' : undefined);
        } else {
          w.stat('early', L('Confirmadas antes de prontas', 'Confirmed before ready'), earlyConfirm, earlyConfirm ? 'warn' : undefined);
          w.stat('failed', L('Festas com problema', 'Parties gone wrong'), failed, failed ? 'bad' : undefined);
        }
        w.stat('table', L('Na mesa da festa', 'On the party table'), [...ready].length);
      },
    };
  },
};

export const GERENCIA_SCENARIOS: ScenarioDef[] = [livroOcorrencias, consultor, coordenador, festa];
