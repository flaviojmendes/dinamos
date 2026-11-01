import type { Prop, ScenarioDef, Ticket, Vec } from '../engine/types';
import { L, P } from '../engine/types';
import { COLORS, counterRow, GROUP, patience, shop, staff } from '../engine/kit';
import type { Shop } from '../engine/kit';
import { Actor, go, Line, run, until, wait } from '../engine/world';
import type { Step, World } from '../engine/world';

// ------------------------------------------------------------------ shared salon helpers
interface Seat {
  at: Vec;
  table: Prop;
  n: number;
  who: Actor | null;
}

/** Numbered tables with a chair on the right side of each one. */
function seating(w: World, spots: [number, number][], first = 1, chair: string = COLORS.mustard): Seat[] {
  return spots.map(([x, y], i) => {
    const table = w.add<Prop>({ kind: 'table', x, y, number: first + i, items: [] });
    const at = P(x + 1.2, y + 0.55);
    w.add({ kind: 'chair', x: at.x - 0.5, y: at.y - 0.5, color: chair });
    return { at, table, n: first + i, who: null };
  });
}

function freeSeat(seats: Seat[], w: World): Seat | undefined {
  const free = seats.filter((s) => !s.who);
  return free.length ? w.pick(free) : undefined;
}

/** Seat a customer who already ordered, or make them wait standing when every table is taken. */
function seatOrStand(w: World, c: Actor, seats: Seat[], standing: Line, aisleY: number, fromX: number, onSeat?: () => void): boolean {
  const seat = freeSeat(seats, w);
  if (seat) {
    seat.who = c;
    c.data.seat = seat;
    c.now(
      go(P(fromX, aisleY), P(seat.at.x, aisleY), seat.at),
      run(() => {
        c.face(seat.table);
        onSeat?.();
      }),
    );
    return true;
  }
  standing.join(c);
  return false;
}

/** A seated (or standing) customer walks to the pick-up spot; `onPick` runs when they get there. */
function walkToPickup(c: Actor, standing: Line, aisleY: number, spot: Vec, onPick: () => void) {
  const seat = c.data.seat as Seat | undefined;
  const via = seat ? [P(seat.at.x, aisleY)] : [P(c.x, aisleY)];
  if (standing.has(c)) standing.leave(c);
  c.now(
    go(...via, spot),
    run(() => {
      if (seat) seat.who = null;
      c.data.seat = undefined;
      onPick();
    }),
  );
}

/** Walk out through the open front of the salon at column `x`, then along the sidewalk. */
function exitFront(s: Shop, a: Actor, x: number, via: Vec[] = []) {
  const side = x < s.door.x ? s.left : s.right;
  a.now(go(...via, P(x, s.walk - 0.5), P(x, s.walk), side), run(() => (a.gone = true)));
}

// ------------------------------------------------------------------ sync vs async
interface Cook {
  a: Actor;
  spot: Vec;
  grill: Prop;
  out: boolean;
  tk: Ticket | null;
  job: { n: number; left: number; done: boolean } | null;
}

export const trilho: ScenarioDef = {
  id: 'trilho',
  group: 'cozinha',
  icon: '🧾',
  title: L('O trilho de comandas', 'The ticket rail'),
  simulators: ['async-sync', 'message-queue'],
  concepts: ['Síncrono vs. Assíncrono', 'Message Queue', 'Producer / Consumer', 'Desacoplamento temporal', 'Buffer / Backpressure', 'FIFO', '202 Accepted + notificação'],
  size: { w: 15, h: 11 },
  modes: [
    {
      id: 'sincrono',
      label: L('Cliente espera no caixa', 'Customer waits at the till'),
      kitchen: L(
        'O caixa anota o pedido, leva o papel até a chapa e fica lá esperando o lanche ficar pronto. O cliente não sai da frente do caixa, e ninguém atrás dele é atendido.',
        'The cashier writes the order, carries the slip to the grill and stands there until the burger is done. The customer never leaves the till, and nobody behind him gets served.',
      ),
      system: L(
        'Chamada síncrona (bloqueante): o cliente espera a resposta completa antes de liberar o atendente. A vazão fica presa ao passo mais lento e qualquer atraso na dependência trava toda a fila.',
        'Synchronous (blocking) call: the client waits for the full response before releasing the worker. Throughput is tied to the slowest step and any delay in the dependency stalls the whole queue.',
      ),
    },
    {
      id: 'assincrono',
      label: L('Comanda no trilho e senha', 'Rail ticket and table number'),
      kitchen: L(
        'O caixa prende a comanda de papel no trilho de alumínio, entrega uma senha de mesa e já chama o próximo. Os chapeiros puxam a comanda mais antiga do trilho no ritmo deles e chamam a senha quando o lanche sai.',
        'The cashier clips the paper ticket on the aluminium rail, hands over a table number and calls the next customer. The cooks pull the oldest ticket at their own pace and call the number when the burger is ready.',
      ),
      system: L(
        'Assíncrono com fila de mensagens: o produtor publica e recebe só um “recebido” (202 Accepted + id). Consumidores retiram mensagens em ordem (FIFO) quando podem; o resultado chega depois por notificação.',
        'Asynchronous with a message queue: the producer publishes and only gets an acknowledgement (202 Accepted + id). Consumers pull messages in order (FIFO) when they can; the result arrives later via a notification.',
      ),
    },
  ],
  actions: [{ id: 'meat', icon: '🥩', label: L('Chapeiro sai para buscar carne', 'Grill cook goes to fetch meat') }],
  build(w, mode) {
    const async = mode === 'assincrono';
    const s = shop(w, { room: { x: 1, y: 1, w: 13, d: 7 }, doorX: 12, sign: L('Lanchonete do Trilho', 'The Rail Diner'), windows: [6.4] });
    s.roomProp.zones = [{ x: 1, y: 1, w: 13, d: 2, floor: 'kitchen' }];
    // back line: two griddles next to the head of the rail, fryer and a cutting board
    counterRow(w, 2, 1, 8, 'x');
    const grillA = w.add<Prop>({ kind: 'griddle', x: 2, y: 1, w: 2, patties: [null, null] });
    const grillB = w.add<Prop>({ kind: 'griddle', x: 4, y: 1, w: 2, patties: [null, null] });
    w.add({ kind: 'fryer', x: 6, y: 1, busy: true });
    w.add({ kind: 'board', x: 7, y: 1, z: 0.9 });
    w.add({ kind: 'crate', x: 8.1, y: 1, z: 0.9, s: 0.5, color: '#e9d7b0', label: L('Pães', 'Buns') });
    w.add({ kind: 'walkin', x: 12, y: 1, w: 2, d: 1 });
    w.add({ kind: 'sign', x: 12.2, y: 1, z: 2.0, len: 1.6, text: L('Câmara fria', 'Walk-in') });
    // front counter with the aluminium rail hanging over it
    counterRow(w, 2, 3, 11, 'x', 'red');
    const reg = w.add<Prop>({ kind: 'register', x: 11, y: 3, z: 0.9 });
    w.add({ kind: 'sign', x: 10.8, y: 3, z: 1.75, len: 1.4, text: L('Caixa', 'Till') });
    const rail = w.add<Prop>({ kind: 'rail', x: 2.4, y: 3, w: 8, z: 1.5, max: 10, tickets: [] as Ticket[], hidden: !async });
    if (async) w.add({ kind: 'sign', x: 6.2, y: 3, z: 2.0, len: 2.4, text: L('Trilho de comandas', 'Ticket rail') });
    const pickup = w.add<Prop>({ kind: 'basket', x: 2, y: 3, z: 0.9, items: 0, item: 'bag' });
    const bell = w.add<Prop>({ kind: 'bell', x: 3, y: 3, z: 0.9 });
    w.add({ kind: 'sign', x: 1.9, y: 3, z: 1.75, len: 1.3, text: L('Retirada', 'Pick-up') });
    w.add({ kind: 'plant', x: 13, y: 7 });
    // salon: numbered tables (only used when customers get a table number)
    const seats = seating(w, [
      [2, 5],
      [4.4, 5],
      [6.8, 5],
      [9.2, 5],
      [2, 6.7],
      [4.4, 6.7],
      [6.8, 6.7],
      [9.2, 6.7],
    ]);
    const cashier = staff(w, 'cashier', P(11.5, 2.55));
    const home = P(11.5, 2.55);
    const cooks: Cook[] = [
      { a: staff(w, 'cook', P(3, 2.35)), spot: P(3, 2.35), grill: grillA, out: false, tk: null, job: null },
      { a: staff(w, 'cook', P(5, 2.35)), spot: P(5, 2.35), grill: grillB, out: false, tk: null, job: null },
    ];
    cooks[0].a.data.name = L('Chapeiro 1', 'Grill cook 1');
    cooks[1].a.data.name = L('Chapeiro 2', 'Grill cook 2');
    const line = new Line([P(11.5, 4.45), P(11.5, 7.55), P(11, 8.75), P(0.2, 8.75)], 0.66);
    const standing = new Line([P(13.4, 4.6), P(13.4, 7.6)], 0.62);
    const head = P(2.9, 2.5);
    const pickupIn = P(2.5, 2.45);
    const pickupOut = P(2.55, 4.45);
    const ready: number[] = [];
    let orderNo = 0;
    let busy = false;
    let served = 0;
    let gaveUp = 0;
    let balked = 0;
    let stuckSecs = 0;

    const callNumber = (n: number) => {
      const c = w.actors.find((a) => a.role === 'customer' && a.data.n === n && !a.data.called);
      if (!c) return;
      c.data.called = true;
      c.think('🙋', 1.4);
      const fromSeat = c.data.seat as Seat | undefined;
      const via = fromSeat ? [P(fromSeat.at.x, 4.45)] : standing.has(c) ? [P(13.4, 4.45)] : [];
      if (standing.has(c)) standing.leave(c);
      c.now(
        go(...via, pickupOut),
        run(() => {
          if (fromSeat) fromSeat.who = null;
          const k = ready.indexOf(n);
          if (k >= 0) ready.splice(k, 1);
          pickup.items = Math.max(0, pickup.items - 1);
          c.drop().hold('bag');
          c.mood = c.mood === 'angry' ? 'angry' : 'happy';
          served++;
          exitFront(s, c, 1.5, [P(1.5, 4.6)]);
        }),
      );
    };

    // --- asynchronous cooks: pull the oldest ticket, grill it, call the number
    const cookLoop = (ck: Cook) => {
      ck.a.then(
        until(() => !ck.out && (rail.tickets as Ticket[]).length > 0),
        run(() => {
          ck.tk = (rail.tickets as Ticket[]).shift() ?? null;
          if (!ck.tk) return;
          ck.a.hold('ticket', ck.tk.color, String(ck.tk.n));
          w.narrate(
            'pull',
            L(
              `${ck.a === cooks[0].a ? 'O chapeiro 1' : 'O chapeiro 2'} puxou a comanda ${ck.tk.n}, a mais antiga do trilho. Ninguém precisou esperar por ele no caixa.`,
              `${ck.a === cooks[0].a ? 'Cook 1' : 'Cook 2'} pulled ticket ${ck.tk.n}, the oldest one on the rail. Nobody had to wait for him at the till.`,
            ),
            L(
              'Consumidor puxa (pull) a próxima mensagem da fila no seu próprio ritmo. A ordem de chegada é preservada (FIFO) e cada mensagem vai para um único consumidor.',
              'A consumer pulls the next message at its own pace. Arrival order is preserved (FIFO) and each message goes to exactly one consumer.',
            ),
            'info',
            16,
          );
        }),
        go(head),
        go(ck.spot),
        run(() => {
          if (!ck.tk) return;
          ck.a.drop();
          ck.a.pose = 'work';
          ck.grill.patties = [{ c: 0 }, null];
        }),
        until((dt) => {
          if (!ck.tk) return true;
          const pt = (ck.grill.patties as ({ c: number } | null)[])[0];
          if (pt) pt.c += dt / 3.9;
          if (w.chance(dt * 3)) w.puff('steam', P(ck.spot.x, 1.5), 1.1, 1);
          return !pt || pt.c >= 0.9;
        }, 'work'),
        run(() => {
          ck.a.pose = undefined;
          ck.grill.patties = [null, null];
          if (ck.tk) ck.a.hold('bag');
        }),
        go(pickupIn),
        run(() => {
          const tk = ck.tk;
          ck.tk = null;
          ck.a.drop();
          if (tk) {
            pickup.items += 1;
            ready.push(tk.n ?? 0);
            bell.ring = w.t;
            ck.a.say(L(`Senha ${tk.n}!`, `Number ${tk.n}!`), 1.4);
            callNumber(tk.n ?? 0);
            w.narrate(
              'called',
              L(
                `“Senha ${tk.n}!” O cliente levanta da mesa, busca o saco na retirada e vai embora.`,
                `“Number ${tk.n}!” The customer gets up, takes the bag at the pick-up and leaves.`,
              ),
              L(
                'O resultado volta por notificação, correlacionado pelo id que o produtor recebeu na hora do pedido (a senha). O cliente não ficou bloqueado enquanto esperava.',
                'The result comes back as a notification, correlated by the id handed out at request time (the number). The client was never blocked while waiting.',
              ),
              'good',
              18,
            );
          }
        }),
        go(ck.spot),
        run(() => cookLoop(ck)),
      );
    };
    if (async) cooks.forEach(cookLoop);

    // --- arrivals
    const spawn = () => {
      const c = s.customer();
      c.data.service = w.between(0.8, 1.3);
      if (line.length >= 15) {
        balked++;
        c.think('😩', 2);
        c.then(go(P(s.door.x - 1.5, s.walk + 0.3)), run(() => s.out(c)));
        w.narrate(
          'balk',
          L('Um cliente olhou a fila dando volta na calçada e desistiu antes mesmo de entrar.', 'A customer saw the line wrapping around the sidewalk and gave up before even getting in.'),
          L('Fila sem limite vira espera sem limite: o cliente desiste (load shedding implícito) porque o atendente está bloqueado.', 'An unbounded queue becomes unbounded waiting: clients drop out (implicit load shedding) because the worker is blocked.'),
          'bad',
          12,
        );
        return;
      }
      c.then(go(s.door), run(() => line.join(c)), until(() => !!c.data.ordered));
    };

    // --- the till
    const serveSync = (c: Actor) => {
      busy = true;
      const n = ++orderNo;
      const ck = cooks.find((k) => !k.out && !k.job) ?? cooks[1];
      cashier.now(
        wait(c.data.service, 'talk'),
        run(() => {
          cashier.hold('ticket', GROUP[n % GROUP.length], String(n));
          c.think('⏳', 2);
        }),
        go(P(10.5, 2.5), P(ck.spot.x + 1.1, 2.5)),
        run(() => {
          cashier.drop().face(ck.spot);
          ck.job = { n, left: 2.4, done: false };
          w.narrate(
            'sync-wait',
            L(
              'O caixa largou o balcão e está parado ao lado da chapa esperando o lanche ficar pronto. Lá na frente, o cliente espera em pé e a fila não anda.',
              'The cashier left the till and is standing next to the grill waiting for the burger. Up front, the customer waits standing and the line does not move.',
            ),
            L(
              'Chamada bloqueante: a thread do atendente fica presa esperando a dependência responder. Enquanto isso ela não aceita nenhum trabalho novo.',
              'Blocking call: the worker thread is stuck waiting for the dependency to reply. Meanwhile it accepts no new work.',
            ),
            'warn',
            20,
          );
        }),
        until(() => !!ck.job?.done),
        run(() => {
          ck.job = null;
          cashier.hold('bag');
        }),
        go(P(10.5, 2.5), home),
        run(() => {
          cashier.drop();
          line.leave(c);
          c.data.ordered = true;
          c.hold('bag');
          c.mood = c.mood === 'angry' ? 'angry' : 'happy';
          served++;
          s.out(c, [P(12.4, 5.2)]);
          busy = false;
        }),
      );
    };

    const serveAsync = (c: Actor) => {
      busy = true;
      cashier.now(
        wait(c.data.service, 'talk'),
        run(() => {
          const n = ++orderNo;
          const color = GROUP[n % GROUP.length];
          (rail.tickets as Ticket[]).push({ n, color });
          rail.max = Math.max(10, (rail.tickets as Ticket[]).length);
          cashier.say(L(`Senha ${n}, pode sentar!`, `Number ${n}, take a seat!`), 1.3);
          c.hold('card', color, String(n));
          c.data.n = n;
          c.data.ordered = true;
          c.data.waited = 0;
          line.leave(c);
          const seat = freeSeat(seats, w);
          if (seat) {
            seat.who = c;
            c.data.seat = seat;
            c.now(go(P(seat.at.x, 4.45), seat.at), run(() => c.face(seat.table)));
          } else {
            standing.join(c);
            w.narrate(
              'standing',
              L('Todas as mesas estão ocupadas: quem tem senha espera em pé perto da janela, mas o caixa continua atendendo.', 'Every table is taken: customers with a number wait standing by the window, yet the till keeps serving.'),
              L('O produtor continua aceitando trabalho enquanto a fila tiver espaço. O gargalo agora é visível e mensurável (tamanho da fila), não um caixa travado.', 'The producer keeps accepting work while the queue has room. The bottleneck is now visible and measurable (queue depth), not a blocked till.'),
              'warn',
              16,
            );
          }
          w.narrate(
            'clip',
            L(
              `O caixa prendeu a comanda ${n} no trilho, entregou a senha e já chamou o próximo da fila.`,
              `The cashier clipped ticket ${n} on the rail, handed over the number and already called the next one in line.`,
            ),
            L(
              'Produtor publica a mensagem na fila e responde na hora com um “recebido”. Ele não espera o processamento: cliente e cozinha ficam desacoplados no tempo.',
              'The producer publishes the message and replies immediately with an acknowledgement. It never waits for processing: client and kitchen are decoupled in time.',
            ),
            'good',
            18,
          );
          busy = false;
        }),
      );
    };

    w.narrate(
      'intro',
      async
        ? L('Hoje o caixa só anota, prende a comanda no trilho de alumínio e entrega uma senha de mesa. A chapa trabalha no ritmo dela.', 'Today the cashier only writes, clips the ticket on the aluminium rail and hands out a table number. The grill works at its own pace.')
        : L('Hoje o caixa leva cada pedido até a chapa e espera o lanche ficar pronto antes de atender o próximo cliente.', 'Today the cashier carries each order to the grill and waits for the burger before serving the next customer.'),
      async
        ? L('Fila de mensagens entre produtor (caixa) e consumidores (chapeiros): cada lado trabalha na sua velocidade.', 'Message queue between producer (till) and consumers (cooks): each side works at its own speed.')
        : L('Request/response síncrono: o atendente (thread) fica ocupado durante toda a chamada à dependência (a chapa).', 'Synchronous request/response: the worker (thread) stays busy for the whole call to the dependency (the grill).'),
    );

    return {
      act(id) {
        if (id !== 'meat') return;
        const ck = async ? cooks.find((k) => !k.out) : (cooks.find((k) => k.job && !k.out) ?? cooks.find((k) => !k.out));
        if (!ck) return;
        ck.out = true;
        if (ck.tk) {
          (rail.tickets as Ticket[]).unshift(ck.tk);
          ck.tk = null;
        }
        ck.grill.patties = [null, null];
        ck.a.pose = undefined;
        ck.a.drop();
        ck.a.say(L('Vou buscar carne!', 'Getting more meat!'), 1.6);
        ck.a.now(
          go(P(ck.spot.x, 2.45), P(12.5, 2.4)),
          wait(8, 'work'),
          run(() => ck.a.hold('meat')),
          go(P(ck.spot.x, 2.45), ck.spot),
          run(() => {
            ck.a.drop();
            ck.out = false;
            w.narrate(
              'back',
              async
                ? L(`O chapeiro voltou com a carne e começou a puxar as ${(rail.tickets as Ticket[]).length} comandas que esperavam penduradas, na ordem.`, `The cook came back with the meat and started pulling the ${(rail.tickets as Ticket[]).length} tickets that were hanging there, in order.`)
                : L('O chapeiro voltou. Só agora o caixa recebe o lanche, volta para o balcão e a fila anda um passo.', 'The cook is back. Only now does the cashier get the burger, return to the till and the line moves one step.'),
              async
                ? L('O consumidor volta e drena o acúmulo (consumer lag). Nenhuma mensagem se perdeu: a fila guardou tudo enquanto ele estava fora.', 'The consumer returns and drains the backlog (consumer lag). No message was lost: the queue kept everything while it was away.')
                : L('Quando a dependência volta, as requisições represadas são atendidas uma a uma; o tempo perdido nunca é recuperado.', 'When the dependency returns, the dammed-up requests are served one at a time; the lost time is never recovered.'),
              'good',
              2,
            );
            if (async) cookLoop(ck);
          }),
        );
        w.narrate(
          'meat',
          async
            ? L('Um chapeiro foi até a câmara fria buscar carne. As comandas continuam chegando ao trilho e ficam penduradas esperando; o caixa nem percebe.', 'A cook went to the walk-in for meat. Tickets keep arriving on the rail and just hang there; the till doesn’t even notice.')
            : L('O chapeiro foi até a câmara fria buscar carne. O caixa está parado ao lado da chapa vazia, o cliente parado no caixa e a fila inteira parada atrás dele.', 'The cook went to the walk-in for meat. The cashier is standing by the empty grill, the customer at the till and the whole line frozen behind him.'),
          async
            ? L('Consumidor indisponível não derruba o produtor: a fila absorve o pico e as mensagens esperam (desacoplamento temporal).', 'An unavailable consumer doesn’t take down the producer: the queue absorbs it and messages wait (temporal decoupling).')
            : L('Falha em cascata: a dependência síncrona ficou indisponível, então o chamador bloqueia e todas as requisições atrás dele também.', 'Cascading stall: the synchronous dependency became unavailable, so the caller blocks and so does every request behind it.'),
          async ? 'info' : 'bad',
          2,
        );
      },
      tick(dt) {
        for (let n = w.arrivals(dt, async ? 1.15 : 0.6); n > 0; n--) spawn();
        if (!busy) {
          const c = line.frontReady();
          if (c) (async ? serveAsync : serveSync)(c);
        }
        reg.busy = busy;
        if (!async) {
          for (const ck of cooks) {
            if (ck.job && !ck.out && !ck.job.done) {
              if (ck.a.near(ck.spot, 0.3)) {
                ck.a.pose = 'work';
                ck.grill.patties = [{ c: 1 - ck.job.left / 2.4 }, null];
                ck.job.left -= dt;
                if (w.chance(dt * 3)) w.puff('steam', P(ck.spot.x, 1.5), 1.1, 1);
                if (ck.job.left <= 0) {
                  ck.job.done = true;
                  ck.grill.patties = [null, null];
                  ck.a.pose = undefined;
                }
              }
            } else if (!ck.out) {
              ck.a.pose = undefined;
              if (busy && w.chance(dt * 0.3)) ck.a.think('🥱', 1.5);
            }
          }
          const idle = cooks.filter((k) => !k.job && !k.out).length;
          if (busy && idle > 0 && line.length >= 4) {
            w.narrate(
              'sync-idle',
              L(`Repare: ${idle === 2 ? 'os dois chapeiros estão' : 'um chapeiro está'} de braços cruzados com ${line.length} pessoas na fila. Só existe um pedido em preparo por vez.`, `Look: ${idle === 2 ? 'both cooks are' : 'one cook is'} idle with ${line.length} people in line. Only one order is ever in progress.`),
              L('Recursos ociosos: o chamador bloqueado serializa o trabalho. Adicionar chapeiros não ajuda enquanto quem recebe os pedidos espera cada resposta.', 'Idle capacity: the blocked caller serialises the work. Adding cooks won’t help while whoever takes orders waits for each reply.'),
              'warn',
              22,
            );
          }
          if (line.length >= 7) {
            w.narrate(
              'sync-long',
              L(`A fila já tem ${line.length} pessoas e sai pela porta até a calçada, só porque o caixa precisa esperar cada lanche sair da chapa.`, `The line has ${line.length} people and runs out the door onto the sidewalk, just because the cashier must wait for each burger.`),
              L('Em chamadas síncronas encadeadas, o tempo de resposta do cliente é a soma de todos os passos e a fila cresce assim que a chegada supera 1 / (tempo total da chamada).', 'With chained synchronous calls, client response time is the sum of every step and the queue grows as soon as arrivals exceed 1 / (total call time).'),
              'bad',
              20,
            );
          }
        } else {
          const n = (rail.tickets as Ticket[]).length;
          rail.max = Math.max(10, n);
          if (n >= 6) {
            w.narrate(
              'rail-long',
              L(`Há ${n} comandas penduradas no trilho. Os clientes estão sentados com a senha na mão, e o caixa continua livre para atender.`, `There are ${n} tickets hanging on the rail. Customers sit with their number, and the till stays free to serve.`),
              L('A fila absorve o pico: cresce a profundidade da fila e o tempo até o lanche, mas o produtor não trava. Ela é o sinal para escalar consumidores.', 'The queue absorbs the spike: queue depth and time-to-burger grow, but the producer never blocks. It is the signal to scale consumers.'),
              'warn',
              20,
            );
          }
          for (const ck of cooks) {
            if (!ck.out && !ck.tk && n === 0 && !ck.a.busy && w.chance(dt * 0.15)) ck.a.think('👀', 1.2);
          }
        }
        // patience: standing in line is painful; seated with a number is not
        for (const c of line.members) {
          if (c === line.front && busy) continue;
          if (patience(w, c, 26, dt) && c.data.waited > 38) {
            line.leave(c);
            c.data.ordered = true;
            gaveUp++;
            s.out(c, [P(c.x + 0.6, Math.max(c.y, 7.9))]);
            w.narrate(
              'gave-up',
              L('Um cliente cansou de esperar em pé na fila e foi embora com fome.', 'A customer got tired of standing in line and left hungry.'),
              L('Timeout do cliente: a requisição nem chegou a ser processada, mas o trabalho de quem esperou foi perdido.', 'Client timeout: the request was never even processed, and the waiting was wasted.'),
              'bad',
              12,
            );
          }
        }
        w.stat('served', L('Lanches entregues', 'Burgers handed out'), served, 'good');
        if (!async && cashier.y < 2.52 && cashier.x < 10) stuckSecs += dt;
        w.stat('cashier', L('Segundos do caixa parado na chapa', 'Seconds the cashier stood at the grill'), Math.round(stuckSecs), stuckSecs > 0 ? 'warn' : 'good');
        w.stat('line', L('Pessoas na fila do caixa', 'People in the till line'), line.length, line.length >= 7 ? 'bad' : line.length >= 4 ? 'warn' : undefined);
        if (async) {
          w.stat('rail', L('Comandas no trilho', 'Tickets on the rail'), (rail.tickets as Ticket[]).length, (rail.tickets as Ticket[]).length >= 6 ? 'warn' : undefined);
          w.stat('seated', L('Esperando sentados', 'Waiting seated'), seats.filter((x) => x.who).length + standing.length);
        } else {
          w.stat('idle', L('Chapeiros parados', 'Idle cooks'), cooks.filter((k) => !k.job && !k.out).length, 'warn');
        }
        w.stat('gave', L('Desistiram', 'Gave up'), gaveUp + balked, gaveUp + balked ? 'bad' : undefined);
      },
    };
  },
};

// ------------------------------------------------------------------ pub/sub log + consumer groups
interface Reader {
  a: Actor;
  team: number;
  station: Vec;
  away: boolean;
  busy: boolean;
}

export const mural: ScenarioDef = {
  id: 'mural',
  group: 'cozinha',
  icon: '📌',
  title: L('O mural de pedidos e os prendedores', 'The order board and the clothespins'),
  simulators: ['kafka'],
  concepts: ['Pub/Sub', 'Log append-only', 'Partições (por chave)', 'Consumer Groups', 'Offset por grupo', 'Rebalance', 'Replay / retenção', 'Consumer lag'],
  size: { w: 15, h: 11 },
  modes: [
    {
      id: 'mural',
      label: L('Mural com prendedores', 'Board with clothespins'),
      kitchen: L(
        'O caixa pendura cada pedido, em ordem, num dos quatro trilhos do mural: lanches de pedido ímpar, lanches de pedido par, fritas e bebidas. Ninguém tira papel do mural. Cada equipe tem um prendedor colorido em cada trilho que lê e o avança no seu ritmo: chapa (vermelho), fritadeira (amarelo), copa (roxo) e o estoquista (verde), que lê todos os trilhos para contar ingredientes.',
        'The cashier hangs each order, in sequence, on one of the four board rails: odd-numbered burgers, even-numbered burgers, fries and drinks. Nobody takes paper off the board. Each team keeps a coloured clothespin on every rail it reads and moves it at its own pace: grill (red), fryer (yellow), drinks (purple) and the stock keeper (green), who reads every rail to count ingredients.',
      ),
      system: L(
        'Kafka: um tópico é um log append-only dividido em partições (aqui, por chave). Mensagens não são apagadas ao serem lidas. Cada consumer group guarda seu próprio offset por partição; dentro de um grupo, cada partição pertence a um único membro.',
        'Kafka: a topic is an append-only log split into partitions (here, by key). Messages are not deleted when read. Each consumer group keeps its own offset per partition; inside a group, each partition belongs to exactly one member.',
      ),
    },
  ],
  actions: [
    { id: 'second', icon: '👨‍🍳', label: L('Adicionar segundo chapeiro à equipe da chapa', 'Add a second cook to the grill team') },
    { id: 'away', icon: '🚶', label: L('Estoquista sai e volta', 'Stock keeper steps out and returns') },
    { id: 'replay', icon: '⏮️', label: L('Reler desde o começo do turno', 'Re-read from the start of the shift') },
  ],
  build(w) {
    const s = shop(w, { room: { x: 1, y: 1, w: 13, d: 7 }, doorX: 12.5 });
    s.roomProp.zones = [{ x: 1, y: 1, w: 13, d: 3, floor: 'kitchen' }];
    // the board: cork panel with four long aluminium rails
    w.add({ kind: 'pegboard', x: 3.3, y: 1, len: 10.55, h: 1.62, z: 0.72, pins: [] });
    const RX = 4.75;
    const RLEN = 9.0;
    const MAX = 24;
    const railZ = [1.95, 1.62, 1.29, 0.96];
    const railName = [L('🍔 ímpares', '🍔 odd'), L('🍔 pares', '🍔 even'), L('🍟 fritas', '🍟 fries'), L('🥤 bebidas', '🥤 drinks')];
    const railColor = [COLORS.red, COLORS.ketchup, COLORS.mustard, COLORS.blue];
    const rails = railZ.map((z, r) => {
      w.add({ kind: 'sign', x: 3.4, y: 1, z: z - 0.3, h: 0.26, len: 1.3, size: 6, hang: false, color: '#6b4b2e', text: railName[r] });
      return w.add<Prop>({ kind: 'rail', x: RX, y: 1, w: RLEN, z, max: MAX, tickets: [] as Ticket[] });
    });
    w.add({ kind: 'sign', x: RX, y: 1, z: 2.08, h: 0.22, len: RLEN, size: 6, hang: false, color: '#6b4b2e', text: L('Prendedores:  🔴 chapa   🟡 fritadeira   🟣 copa   🟢 estoquista', 'Clothespins:  🔴 grill   🟡 fryer   🟣 drinks   🟢 stock keeper') });
    // stations in front of the board
    counterRow(w, 3, 2.6, 10, 'x');
    const grills = [w.add<Prop>({ kind: 'griddle', x: 3, y: 2.6, w: 2, patties: [null, null] }), w.add<Prop>({ kind: 'griddle', x: 5, y: 2.6, w: 2, patties: [null, null] })];
    const fryer = w.add<Prop>({ kind: 'fryer', x: 8, y: 2.6, busy: false });
    const shake = w.add<Prop>({ kind: 'shake', x: 10, y: 2.6, z: 0.9, state: 'ok' });
    const tray = w.add<Prop>({ kind: 'tray', x: 11, y: 2.6, z: 0.9, items: [] as string[] });
    const bell = w.add<Prop>({ kind: 'bell', x: 11.5, y: 2.6, z: 0.9 });
    const reg = w.add<Prop>({ kind: 'register', x: 12, y: 2.6, z: 0.9 });
    w.add({ kind: 'shelf', x: 1.2, y: 2.6, w: 1.7, d: 1, items: [COLORS.wood, '#e9d7b0', COLORS.mustard, COLORS.white, COLORS.lettuce, COLORS.ketchup].map((color) => ({ color })) });
    const tally = w.add<Prop>({ kind: 'chalk', x: 1.15, y: 1, len: 2.05, h: 1.05, z: 1.2, title: L('Contagem do estoquista', 'Stock keeper’s count'), lines: [] });
    w.add({ kind: 'plant', x: 13, y: 7 });
    const seats = seating(w, [
      [2.4, 4.8],
      [4.8, 4.8],
      [7.2, 4.8],
      [2.4, 6.5],
      [4.8, 6.5],
      [7.2, 6.5],
    ]);

    // the log: one append-only sequence per rail
    const log: number[][] = [[], [], [], []];
    // teams: 0 grill, 1 fryer, 2 drinks, 3 stock keeper
    const TEAM_COLOR = [COLORS.red, COLORS.mustard, COLORS.purple, COLORS.lettuce];
    const TEAM_RAILS = [[0, 1], [2], [3], [0, 1, 2, 3]];
    const off: number[][] = [0, 1, 2, 3].map(() => [0, 0, 0, 0]);
    const inflight: boolean[][] = [0, 1, 2, 3].map(() => [false, false, false, false]);
    const pins: Prop[][] = TEAM_RAILS.map((rs, t) =>
      [0, 1, 2, 3].map((r) => w.add<Prop>({ kind: 'crate', x: 0, y: 0.53, z: 0, s: 0.14, color: TEAM_COLOR[t], hidden: !rs.includes(r) })),
    );
    const base = [0, 0, 0, 0];
    const slotX = (r: number, idx: number) => RX + (RLEN * (Math.max(0, Math.min(MAX - 1, idx - base[r])) + 0.5)) / MAX;

    const cashier = staff(w, 'cashier', P(12.5, 2.15));
    const mk = (role: 'cook' | 'fryer' | 'barman' | 'stock', team: number, at: Vec, name: L): Reader => {
      const a = staff(w, role, at);
      a.data.name = name;
      return { a, team, station: at, away: false, busy: false };
    };
    const chapa: Reader[] = [mk('cook', 0, P(4, 2.15), L('Chapeiro 1 (equipe da chapa)', 'Cook 1 (grill team)'))];
    const fritador = mk('fryer', 1, P(8.5, 2.15), L('Fritador', 'Fryer'));
    const copeiro = mk('barman', 2, P(10.5, 2.15), L('Copeiro', 'Drinks'));
    const estoquista = mk('stock', 3, P(2.1, 2.0), L('Estoquista', 'Stock keeper'));
    const counts = { bread: 0, fries: 0, cups: 0 };
    const orders = new Map<number, { pending: number; c: Actor; burger: boolean; fries: boolean; drink: boolean }>();
    const line = new Line([P(12.5, 4.1), P(12.5, 7.5), P(12, 8.75), P(0.3, 8.75)], 0.66);
    const standing = new Line([P(10.6, 5), P(10.6, 7.6)], 0.62);
    let orderNo = 0;
    let busy = false;
    let served = 0;
    let gaveUp = 0;
    let rebalancing = 0;

    const railsOf = (rd: Reader): number[] => {
      if (rd.team !== 0) return TEAM_RAILS[rd.team];
      const members = chapa.filter((m) => !m.away);
      const i = members.indexOf(rd);
      if (i < 0) return [];
      return TEAM_RAILS[0].filter((_, k) => k % members.length === i);
    };

    const nextFor = (rd: Reader): { r: number; idx: number } | null => {
      let best: { r: number; idx: number; n: number } | null = null;
      for (const r of railsOf(rd)) {
        if (inflight[rd.team][r]) continue;
        const idx = off[rd.team][r];
        if (idx >= log[r].length) continue;
        const n = log[r][idx];
        if (!best || n < best.n) best = { r, idx, n };
      }
      return best;
    };

    const finishSlip = (n: number) => {
      const o = orders.get(n);
      if (!o) return;
      o.pending--;
      if (o.pending > 0) return;
      orders.delete(n);
      if (o.c.gone || o.c.data.left) return;
      (tray.items as string[]).push('burger');
      if ((tray.items as string[]).length > 3) (tray.items as string[]).shift();
      bell.ring = w.t;
      cashier.say(L(`Pedido ${n}!`, `Order ${n}!`), 1.2);
      const c = o.c;
      c.data.called = true;
      const seat = c.data.seat as Seat | undefined;
      if (standing.has(c)) standing.leave(c);
      c.now(
        go(...(seat ? [P(seat.at.x, 4.1)] : [P(10.6, 4.3)]), P(11.4, 4.1)),
        run(() => {
          if (seat) seat.who = null;
          (tray.items as string[]).pop();
          c.drop().hold('tray');
          c.mood = c.mood === 'angry' ? 'angry' : 'happy';
          served++;
          exitFront(s, c, 10.2, [P(10.2, 4.3)]);
        }),
      );
    };

    const station = (rd: Reader, on: boolean) => {
      if (rd.team === 0) {
        const g = grills[chapa.indexOf(rd)] ?? grills[0];
        g.patties = on ? [{ c: 0.3 }, { c: 0.6 }] : [null, null];
      } else if (rd.team === 1) fryer.busy = on;
      else if (rd.team === 2) shake.state = on ? 'test' : 'ok';
    };

    const readerLoop = (rd: Reader) => {
      let job: { r: number; idx: number } | null = null;
      const prep = rd.team === 0 ? 3.0 : rd.team === 1 ? 2.4 : rd.team === 2 ? 1.7 : 0;
      rd.a.then(
        until(() => {
          if (rd.away || rebalancing > 0) return false;
          job = nextFor(rd);
          if (job) inflight[rd.team][job.r] = true;
          return !!job;
        }),
        run(() => {
          rd.busy = true;
        }),
        until(() => {
          if (!job) return true;
          rd.a.walkTo(P(slotX(job.r, job.idx), 1.62));
          return true;
        }),
        until(() => rd.a.path.length === 0),
        wait(rd.team === 3 ? 0.45 : 0.6, rd.team === 3 ? 'count' : 'work'),
        run(() => {
          if (!job) return;
          const n = log[job.r][job.idx];
          inflight[rd.team][job.r] = false;
          if (off[rd.team][job.r] === job.idx) off[rd.team][job.r] = job.idx + 1;
          if (rd.team === 3) {
            if (job.r <= 1) counts.bread++;
            else if (job.r === 2) counts.fries++;
            else counts.cups++;
            rd.a.data.read = (rd.a.data.read ?? 0) + 1;
            job = null;
          } else {
            rd.a.data.slip = n;
            rd.a.think(['🍔', '🍔', '🍟', '🥤'][job.r], 1);
          }
        }),
        until(() => {
          if (rd.team === 3) return true;
          rd.a.walkTo(rd.station);
          return true;
        }),
        until(() => rd.a.path.length === 0),
        run(() => {
          if (rd.team !== 3) {
            rd.a.pose = 'work';
            station(rd, true);
          }
        }),
        wait(prep, 'work'),
        run(() => {
          rd.busy = false;
          if (rd.team !== 3) {
            rd.a.pose = undefined;
            station(rd, false);
            const n = rd.a.data.slip as number | undefined;
            rd.a.data.slip = undefined;
            if (n !== undefined) finishSlip(n);
          }
          job = null;
          readerLoop(rd);
        }),
      );
    };
    [...chapa, fritador, copeiro, estoquista].forEach(readerLoop);

    const spawn = () => {
      if (line.length >= 12) return;
      const c = s.customer();
      c.then(go(s.door), run(() => line.join(c)), until(() => !!c.data.ordered));
    };

    const takeOrder = (c: Actor) => {
      busy = true;
      cashier.now(
        wait(w.between(0.8, 1.2), 'talk'),
        run(() => {
          const n = ++orderNo;
          const fries = w.chance(0.65);
          const drink = w.chance(0.6);
          c.data.ordered = true;
          c.data.waited = 0;
          c.hold('card', COLORS.mustard, String(n));
          orders.set(n, { pending: 1 + (fries ? 1 : 0) + (drink ? 1 : 0), c, burger: true, fries, drink });
          cashier.hold('ticket', COLORS.red, String(n));
          line.leave(c);
          const seat = freeSeat(seats, w);
          if (seat) {
            seat.who = c;
            c.data.seat = seat;
            c.now(go(P(12.1, 4.2), P(seat.at.x, 4.15), seat.at));
          } else standing.join(c);
          cashier.then(
            go(P(12.9, 1.62)),
            wait(0.35, 'work'),
            run(() => {
              log[n % 2 ? 0 : 1].push(n);
              if (fries) log[2].push(n);
              if (drink) log[3].push(n);
              cashier.drop();
              w.narrate(
                'pin',
                L(
                  `O caixa pendurou o pedido ${n} no mural: o lanche no trilho dos ${n % 2 ? 'ímpares' : 'pares'}${fries ? ', as fritas no trilho das fritas' : ''}${drink ? ', a bebida no trilho da copa' : ''}. Cada papel entra no fim da sua fila.`,
                  `The cashier hung order ${n} on the board: the burger on the ${n % 2 ? 'odd' : 'even'} rail${fries ? ', the fries on the fries rail' : ''}${drink ? ', the drink on the drinks rail' : ''}. Each slip goes to the end of its rail.`,
                ),
                L(
                  'O produtor publica no tópico; a chave (número do pedido) decide a partição. A ordem só é garantida dentro de cada partição.',
                  'The producer publishes to the topic; the key (order number) picks the partition. Ordering is only guaranteed within each partition.',
                ),
                'info',
                24,
              );
            }),
            go(P(12.5, 2.15)),
            run(() => (busy = false)),
          );
        }),
      );
    };

    w.narrate(
      'intro',
      L(
        'Turno aberto. No mural, os papéis só se acumulam: cada equipe marca até onde já leu com o seu prendedor e ninguém some com o papel do outro.',
        'Shift open. On the board, slips only pile up: each team marks how far it has read with its own clothespin and nobody takes anyone else’s slip.',
      ),
      L('Log distribuído: leitores independentes (consumer groups) consomem o mesmo fluxo de eventos, cada um com seu offset.', 'Distributed log: independent readers (consumer groups) consume the same event stream, each with its own offset.'),
    );

    return {
      act(id) {
        if (id === 'second') {
          if (chapa.length >= 2) {
            w.narrate('second-again', L('A equipe da chapa já tem dois chapeiros: um para cada trilho de lanches.', 'The grill team already has two cooks: one per burger rail.'), L('Num grupo, membros além do número de partições ficam ociosos: o paralelismo máximo é o número de partições.', 'In a group, members beyond the partition count sit idle: max parallelism equals the number of partitions.'), 'info', 4);
            return;
          }
          const a = staff(w, 'cook', P(s.right.x, s.walk));
          a.data.name = L('Chapeiro 2 (equipe da chapa)', 'Cook 2 (grill team)');
          const rd: Reader = { a, team: 0, station: P(6, 2.15), away: true, busy: false };
          chapa.push(rd);
          a.then(
            go(s.door, P(13.5, 7.6), P(13.5, 2.15), rd.station),
            run(() => {
              rebalancing = 1.8;
              rd.away = false;
              chapa[0].a.say(L('Você fica com os pares, eu com os ímpares!', 'You take the evens, I take the odds!'), 1.8);
              w.narrate(
                'rebalance',
                L(
                  'Chegou o segundo chapeiro. A equipe parou um instante para dividir os trilhos: um lê só os lanches ímpares, o outro só os pares, e cada um continua do prendedor vermelho do seu trilho.',
                  'The second cook arrived. The team paused briefly to split the rails: one reads only odd burgers, the other only even ones, and each continues from the red clothespin on its rail.',
                ),
                L(
                  'Rebalance do consumer group: as partições são redistribuídas entre os membros, que retomam do offset já commitado. O consumo para por um momento durante a troca.',
                  'Consumer-group rebalance: partitions are reassigned among members, who resume from the committed offset. Consumption pauses briefly during the handover.',
                ),
                'good',
                2,
              );
            }),
          );
          readerLoop(rd);
          return;
        }
        if (id === 'away') {
          const st = estoquista;
          if (st.away) return;
          st.away = true;
          st.a.say(L('Vou ao fornecedor, já volto!', 'Off to the supplier, back soon!'), 1.6);
          const was = [0, 1, 2, 3].map((r) => off[3][r]).reduce((a, b) => a + b, 0);
          st.a.now(
            until(() => !st.busy || st.a.path.length === 0),
            run(() => {
              st.busy = false;
              for (let r = 0; r < 4; r++) inflight[3][r] = false;
            }),
            go(P(2.1, 2.1), P(13.5, 2.1), P(13.5, 7.6), s.door, s.right),
            run(() => (st.a.fade = 0)),
            wait(11),
            run(() => (st.a.fade = 1)),
            go(s.door, P(13.5, 7.6), P(13.5, 2.1), st.station),
            run(() => {
              st.away = false;
              const lag = [0, 1, 2, 3].reduce((acc, r) => acc + log[r].length - off[3][r], 0);
              st.a.say(L('Onde eu parei? No prendedor verde!', 'Where was I? At the green clothespin!'), 1.8);
              w.narrate(
                'resume',
                L(
                  `O estoquista voltou e não perguntou nada a ninguém: foi direto aos seus prendedores verdes e retomou a leitura. Há ${lag} papéis novos para ele contar.`,
                  `The stock keeper came back and asked nobody anything: he went straight to his green clothespins and resumed reading. There are ${lag} new slips for him to count.`,
                ),
                L(
                  'O consumidor reinicia a partir do offset commitado. Enquanto esteve fora, os outros grupos seguiram normalmente e as mensagens ficaram retidas no log.',
                  'The consumer restarts from its committed offset. While it was away the other groups carried on and the messages stayed retained in the log.',
                ),
                'good',
                2,
              );
              readerLoop(st);
            }),
          );
          w.narrate(
            'away',
            L(
              `O estoquista saiu para falar com o fornecedor. Os prendedores verdes ficaram parados onde estavam (${was} papéis lidos); a chapa, a fritadeira e a copa nem perceberam.`,
              `The stock keeper went out to see the supplier. The green clothespins stay where they were (${was} slips read); the grill, fryer and drinks teams didn’t even notice.`,
            ),
            L('Um consumer group parado acumula lag, mas não afeta os outros grupos nem apaga mensagens.', 'A stopped consumer group builds up lag, but it doesn’t affect other groups or delete messages.'),
            'info',
            2,
          );
          return;
        }
        if (id === 'replay') {
          const total = log.reduce((a, l) => a + l.length, 0);
          for (let r = 0; r < 4; r++) {
            off[3][r] = 0;
            inflight[3][r] = false;
          }
          counts.bread = counts.fries = counts.cups = 0;
          w.puff('chalk', P(1.2, 5.6), 1.5, 8);
          estoquista.a.say(L('Vou recontar tudo do começo do turno!', 'Recounting everything from the start of the shift!'), 1.8);
          w.narrate(
            'replay',
            L(
              `O gerente pediu uma recontagem. O estoquista apagou a lousa e levou os quatro prendedores verdes de volta ao primeiro pedido do turno. Os ${total} papéis continuam no mural, então ele só precisa reler.`,
              `The manager asked for a recount. The stock keeper wiped the chalkboard and moved his four green clothespins back to the first order of the shift. All ${total} slips are still on the board, so he just re-reads them.`,
            ),
            L(
              'Replay: como o log é retido, um grupo pode resetar seu offset (ex.: para o início) e reprocessar o histórico sem afetar os offsets dos outros grupos.',
              'Replay: because the log is retained, a group can reset its offset (e.g. to the beginning) and reprocess history without touching other groups’ offsets.',
            ),
            'good',
            2,
          );
        }
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 0.8); n > 0; n--) spawn();
        if (rebalancing > 0) rebalancing -= dt;
        if (!busy) {
          const c = line.frontReady();
          if (c) takeOrder(c);
        }
        reg.busy = busy;
        // board: what is visible on each rail and where every clothespin sits
        for (let r = 0; r < 4; r++) {
          const lg = log[r];
          base[r] = Math.max(0, lg.length + 1 - MAX);
          const prodTeam = r <= 1 ? 0 : r === 2 ? 1 : 2;
          rails[r].tickets = lg.slice(base[r]).map((n, k) => ({ n, color: railColor[r], done: base[r] + k < off[prodTeam][r] }));
          for (let t = 0; t < 4; t++) {
            const pin = pins[t][r];
            if (pin.hidden) continue;
            pin.x = slotX(r, off[t][r]) - 0.5;
            pin.z = railZ[r] + (t === 3 ? 0.13 : 0.01);
            pin.hi = off[t][r] < base[r];
          }
        }
        tally.lines = [
          L(`Pães: ${counts.bread}`, `Buns: ${counts.bread}`),
          L(`Carnes: ${counts.bread}`, `Patties: ${counts.bread}`),
          L(`Batatas: ${counts.fries}`, `Potatoes: ${counts.fries}`),
          L(`Copos: ${counts.cups}`, `Cups: ${counts.cups}`),
        ];
        const lagOf = (t: number) => TEAM_RAILS[t].reduce((acc, r) => acc + log[r].length - off[t][r], 0);
        const grillLag = lagOf(0);
        const stockLag = lagOf(3);
        if (grillLag >= 6 && chapa.length === 1) {
          w.narrate(
            'grill-lag',
            L(
              `O chapeiro sozinho está ${grillLag} lanches atrás do caixa nos dois trilhos de lanches, enquanto fritas e bebidas já estão em dia.`,
              `The lone cook is ${grillLag} burgers behind the till across both burger rails, while fries and drinks are already caught up.`,
            ),
            L('Consumer lag de um grupo: a distância entre o fim do log e o offset dele. Cada grupo tem o seu; o lento não segura os rápidos.', 'Consumer lag of one group: the gap between the log end and its offset. Each group has its own; the slow one doesn’t hold back the fast ones.'),
            'warn',
            20,
          );
        }
        if (!estoquista.away && stockLag === 0 && log[0].length + log[1].length > 4 && (estoquista.a.data.read ?? 0) > 6) {
          w.narrate(
            'stock-all',
            L(
              `O estoquista leu os quatro trilhos inteiros sem tirar nenhum papel: ${counts.bread} pães, ${counts.fries} porções de batata e ${counts.cups} copos até agora.`,
              `The stock keeper read all four rails without removing a single slip: ${counts.bread} buns, ${counts.fries} potato portions and ${counts.cups} cups so far.`,
            ),
            L('Fan-out por pub/sub: um grupo que assina todas as partições recebe todas as mensagens, independentemente de outros grupos já as terem lido.', 'Pub/sub fan-out: a group subscribed to every partition receives every message, whether or not other groups have already read them.'),
            'good',
            26,
          );
        }
        if (base.some((b) => b > 0)) {
          w.narrate(
            'roll',
            L('O começo do turno já não cabe no mural: a parte mais antiga foi enrolada na ponta esquerda, mas continua guardada para quem precisar reler.', 'The start of the shift no longer fits on the board: the oldest part is rolled up at the left end, but it is still kept for whoever needs to re-read it.'),
            L('Retenção: o log guarda mensagens por tempo/tamanho configurado, não até alguém consumi-las.', 'Retention: the log keeps messages for a configured time/size, not until someone consumes them.'),
            'info',
            40,
          );
        }
        for (const seat of seats) {
          const c = seat.who;
          if (!c || c.data.called) continue;
          if (patience(w, c, 40, dt) && c.data.waited > 58) {
            seat.who = null;
            c.data.left = true;
            gaveUp++;
            exitFront(s, c, seat.at.x, [P(seat.at.x, seat.at.y)]);
          }
        }
        w.stat('orders', L('Papéis no mural', 'Slips on the board'), log.reduce((a, l) => a + l.length, 0));
        w.stat('grill', L('Atraso da chapa (papéis)', 'Grill lag (slips)'), grillLag, grillLag >= 6 ? 'bad' : grillLag >= 3 ? 'warn' : 'good');
        w.stat('fry', L('Atraso fritas + copa', 'Fries + drinks lag'), lagOf(1) + lagOf(2));
        w.stat('stock', L('Atraso do estoquista', 'Stock keeper lag'), stockLag, estoquista.away ? 'warn' : undefined);
        w.stat('served', L('Bandejas entregues', 'Trays handed out'), served, 'good');
        if (gaveUp) w.stat('gave', L('Desistiram', 'Gave up'), gaveUp, 'bad');
      },
    };
  },
};

// ------------------------------------------------------------------ dead letter queue
export const pregoVermelho: ScenarioDef = {
  id: 'prego-vermelho',
  group: 'cozinha',
  icon: '📍',
  title: L('O prego vermelho do gerente', 'The manager’s red spike'),
  simulators: ['dead-letter-queue'],
  concepts: ['Dead Letter Queue', 'Poison message', 'Max retries', 'Head-of-line blocking', 'Erro transitório vs. permanente', 'Redrive'],
  size: { w: 15, h: 11 },
  modes: [
    {
      id: 'sem-prego',
      label: L('Sem prego: insistir', 'No spike: keep trying'),
      kitchen: L(
        'O chapeiro sempre pega a comanda da ponta do trilho. Se ela estiver borrada ou faltar ingrediente, ele tenta de novo, e de novo, e de novo. Tudo o que está atrás dela no trilho espera.',
        'The cook always takes the ticket at the head of the rail. If it is smudged or an ingredient is missing, he tries again, and again, and again. Everything behind it on the rail waits.',
      ),
      system: L(
        'Fila sem DLQ: o consumidor reprocessa indefinidamente a mensagem que falha. Uma poison message na cabeça da fila causa head-of-line blocking e o backlog cresce sem limite.',
        'Queue without a DLQ: the consumer reprocesses the failing message forever. A poison message at the head causes head-of-line blocking and the backlog grows without bound.',
      ),
    },
    {
      id: 'prego-vermelho',
      label: L('Prego vermelho do gerente', 'Manager’s red spike'),
      kitchen: L(
        'Se a comanda falhar duas vezes, o chapeiro a espeta no prego vermelho do gerente, no canto do balcão, e segue com a próxima. O gerente confere o pedido com o cliente, reescreve a comanda e a pendura de volta no fim do trilho.',
        'If a ticket fails twice, the cook spikes it on the manager’s red spike at the corner of the counter and moves on. The manager checks the order with the customer, rewrites the ticket and hangs it back at the end of the rail.',
      ),
      system: L(
        'Dead Letter Queue: após N tentativas (max retries = 2) a mensagem é desviada para uma fila separada. A fila principal continua fluindo; a DLQ é inspecionada, corrigida e reenviada (redrive).',
        'Dead Letter Queue: after N attempts (max retries = 2) the message is diverted to a separate queue. The main queue keeps flowing; the DLQ is inspected, fixed and replayed (redrive).',
      ),
    },
  ],
  actions: [
    { id: 'oil', icon: '🛢️', label: L('Derramar óleo numa comanda', 'Spill oil on a ticket') },
    { id: 'pickles', icon: '🥒', label: L('Acabar o picles', 'Run out of pickles') },
  ],
  build(w, mode) {
    const dlq = mode === 'prego-vermelho';
    const s = shop(w, { room: { x: 1, y: 1, w: 13, d: 7 }, doorX: 12, sign: L('Lanchonete do Prego', 'The Spike Diner'), windows: [8.2] });
    s.roomProp.zones = [{ x: 1, y: 1, w: 13, d: 2, floor: 'kitchen' }];
    counterRow(w, 2, 1, 8, 'x');
    const grill = w.add<Prop>({ kind: 'griddle', x: 3, y: 1, w: 2, patties: [null, null] });
    w.add({ kind: 'board', x: 5, y: 1, z: 0.9 });
    const jar = w.add<Prop>({ kind: 'crate', x: 6, y: 1, z: 0.9, s: 0.42, color: COLORS.lettuce, label: L('Picles', 'Pickles') });
    w.add({ kind: 'fryer', x: 7, y: 1, busy: true });
    w.add({ kind: 'crate', x: 8.1, y: 1, z: 0.9, s: 0.5, color: '#e9d7b0', label: L('Pães', 'Buns') });
    w.add({ kind: 'walkin', x: 12, y: 1, w: 2, d: 1 });
    counterRow(w, 2, 3, 10, 'x', 'red');
    const reg = w.add<Prop>({ kind: 'register', x: 11, y: 3, z: 0.9 });
    w.add({ kind: 'sign', x: 10.8, y: 3, z: 1.78, len: 1.4, text: L('Caixa', 'Till') });
    const rail = w.add<Prop>({ kind: 'rail', x: 2.6, y: 3, w: 7.8, z: 1.5, max: 10, tickets: [] as Ticket[] });
    w.add({ kind: 'sign', x: 5.8, y: 3, z: 2.0, len: 2.4, text: L('Trilho de comandas', 'Ticket rail') });
    const pickup = w.add<Prop>({ kind: 'basket', x: 2, y: 3, z: 0.9, items: 0, item: 'bag' });
    const bell = w.add<Prop>({ kind: 'bell', x: 2.55, y: 3, z: 0.9 });
    const nail = w.add<Prop>({ kind: 'nail', x: 1.1, y: 3, z: 1.15, tickets: [] as Ticket[], hidden: !dlq });
    if (dlq) w.add({ kind: 'sign', x: 0.95, y: 3.55, z: 1.75, len: 1.3, color: '#a3262a', text: L('Prego do gerente', 'Manager’s spike') });
    w.add({ kind: 'plant', x: 13, y: 7 });
    const seats = seating(w, [
      [2.6, 5.1],
      [5, 5.1],
      [7.4, 5.1],
      [2.6, 6.8],
      [5, 6.8],
      [7.4, 6.8],
    ]);
    const standing = new Line([P(10, 5), P(10, 7.6)], 0.62);
    const line = new Line([P(11.5, 4.45), P(11.5, 7.55), P(11, 8.75), P(0.2, 8.75)], 0.66);
    const AISLE = 4.45;
    const cashier = staff(w, 'cashier', P(11.5, 2.55));
    const cook = staff(w, 'cook', P(4, 2.35));
    cook.data.name = L('Chapeiro', 'Grill cook');
    const spot = P(4, 2.35);
    const headSpot = P(3.05, 2.5);
    const manager = staff(w, 'manager', P(1.6, 4.5));
    manager.data.name = L('Gerente', 'Manager');
    const mgrHome = P(1.6, 4.5);
    const runner = staff(w, 'stock', P(12.6, 2.3));
    runner.data.name = L('Estoquista', 'Stock keeper');
    const pickles = new Map<number, boolean>();
    let pickleStock = true;
    let orderNo = 0;
    let busy = false;
    let served = 0;
    let gaveUp = 0;
    let fixed = 0;
    let pendingStain = false;
    let natural = false;
    const colorOf = (n: number) => (pickles.get(n) ? COLORS.lettuce : COLORS.red);

    const customerOf = (n: number) => w.actors.find((a) => a.role === 'customer' && a.data.n === n && !a.data.left && !a.gone);

    const deliver = (n: number) => {
      const c = customerOf(n);
      if (!c) {
        w.narrate(
          'orphan',
          L(`O lanche ${n} ficou pronto, mas o cliente já tinha ido embora de tanto esperar.`, `Burger ${n} is ready, but its customer already left after waiting too long.`),
          L('Processar tarde demais também é falha: o resultado chegou depois do timeout do cliente e foi descartado.', 'Processing too late is also a failure: the result arrived after the client timeout and was thrown away.'),
          'bad',
          12,
        );
        return;
      }
      pickup.items += 1;
      c.data.called = true;
      c.think('🙋', 1.2);
      walkToPickup(c, standing, AISLE, P(2.6, AISLE), () => {
        pickup.items = Math.max(0, pickup.items - 1);
        c.drop().hold('bag');
        c.mood = c.mood === 'angry' ? 'angry' : 'happy';
        served++;
        exitFront(s, c, 1.7, [P(1.9, 4.8)]);
      });
    };

    const tryHead = () => {
      const tk = (rail.tickets as Ticket[])[0];
      if (!tk) {
        cookLoop();
        return;
      }
      const needs = !!pickles.get(tk.n ?? 0);
      const fail = tk.stained ? 'stain' : needs && !pickleStock ? 'pickle' : null;
      if (!fail) {
        (rail.tickets as Ticket[]).shift();
        const retried = (tk.tries ?? 0) > 0;
        if (retried && !dlq) {
          w.narrate(
            'unstuck',
            L(`Ufa: era só falta de picles. Com o pote cheio de novo, a comanda ${tk.n} passou na tentativa ${(tk.tries ?? 0) + 1} e o trilho voltou a andar.`, `Phew: it was only missing pickles. With the jar refilled, ticket ${tk.n} went through on attempt ${(tk.tries ?? 0) + 1} and the rail moves again.`),
            L('Erro transitório: insistir acaba funcionando quando a dependência volta. Já uma comanda borrada é erro permanente: sem DLQ, nunca destrava.', 'Transient error: retrying eventually works once the dependency is back. A smudged ticket is a permanent error: without a DLQ it never clears.'),
            'good',
            4,
          );
        }
        cook.hold('ticket', tk.color, String(tk.n));
        cook.now(
          go(spot),
          run(() => {
            cook.drop();
            grill.patties = [{ c: 0.2 }, null];
          }),
          until((dt) => {
            const pt = (grill.patties as ({ c: number } | null)[])[0];
            if (pt) pt.c += dt / 3.2;
            if (w.chance(dt * 3)) w.puff('steam', P(4, 1.5), 1.1, 1);
            return !pt || pt.c >= 0.9;
          }, 'work'),
          run(() => {
            grill.patties = [null, null];
            cook.hold('bag');
          }),
          go(P(2.5, 2.5)),
          run(() => {
            cook.drop();
            bell.ring = w.t;
            cook.say(L(`Senha ${tk.n}!`, `Number ${tk.n}!`), 1.2);
            deliver(tk.n ?? 0);
          }),
          run(cookLoop),
        );
        return;
      }
      tk.tries = (tk.tries ?? 0) + 1;
      cook.say(fail === 'stain' ? L('Não dá pra ler isso!', 'I can’t read this!') : L('Cadê o picles?!', 'Where are the pickles?!'), 1.4);
      cook.think(fail === 'stain' ? '❓' : '🥒', 1.4);
      if (tk.tries === 1) {
        w.narrate(
          'fail1',
          fail === 'stain'
            ? L(`O chapeiro pegou a comanda ${tk.n} e não conseguiu ler: a gordura apagou o pedido. Ele vai tentar mais uma vez.`, `The cook took ticket ${tk.n} and couldn’t read it: grease wiped the order out. He’ll try once more.`)
            : L(`A comanda ${tk.n} pede picles e o pote está vazio. O chapeiro devolve à ponta do trilho e tenta de novo.`, `Ticket ${tk.n} asks for pickles and the jar is empty. The cook puts it back at the head of the rail and tries again.`),
          L('Falha no processamento: a mensagem volta para a fila (nack) e é reentregue para nova tentativa.', 'Processing failure: the message goes back to the queue (nack) and is redelivered for another attempt.'),
          'warn',
          6,
        );
      }
      if (dlq && tk.tries >= 2) {
        (rail.tickets as Ticket[]).shift();
        cook.hold('ticket', tk.color, String(tk.n));
        cook.now(
          go(P(1.75, 2.6)),
          run(() => {
            cook.drop();
            (nail.tickets as Ticket[]).push(tk);
            cook.say(L('Pro prego do gerente!', 'Onto the manager’s spike!'), 1.3);
            w.puff('spark', P(1.6, 3.5), 1.2, 3);
            w.narrate(
              'to-nail',
              L(
                `Segunda tentativa falhou: o chapeiro espetou a comanda ${tk.n} no prego vermelho do gerente e já voltou para a próxima comanda do trilho.`,
                `Second attempt failed: the cook spiked ticket ${tk.n} on the manager’s red spike and went straight back to the next ticket on the rail.`,
              ),
              L(
                'Após max retries, a mensagem é movida para a Dead Letter Queue. A fila principal não fica bloqueada e o problema fica isolado para análise.',
                'After max retries, the message is moved to the Dead Letter Queue. The main queue isn’t blocked and the problem is isolated for analysis.',
              ),
              'good',
              6,
            );
          }),
          go(headSpot),
          run(cookLoop),
        );
        return;
      }
      if (!dlq && tk.tries >= 3) {
        const behind = (rail.tickets as Ticket[]).length - 1;
        w.narrate(
          'stuck',
          L(
            `Já são ${tk.tries} tentativas na mesma comanda ${tk.n}. As ${behind} comandas atrás dela estão paradas no trilho, com clientes esperando sentados.`,
            `That’s ${tk.tries} attempts on the same ticket ${tk.n}. The ${behind} tickets behind it are frozen on the rail, with customers waiting at their tables.`,
          ),
          L(
            'Head-of-line blocking: uma poison message na frente da fila e retries infinitos travam todo o consumo. O lag cresce mesmo com o consumidor 100% ocupado.',
            'Head-of-line blocking: a poison message at the head plus infinite retries stall all consumption. Lag grows even with the consumer 100% busy.',
          ),
          'bad',
          14,
        );
      }
      cook.now(wait(1.5, 'idle'), run(cookLoop));
    };

    function cookLoop() {
      cook.then(until(() => (rail.tickets as Ticket[]).length > 0), go(headSpot), wait(1.0, 'work'), run(tryHead));
    }
    cookLoop();

    const mgrLoop = () => {
      manager.then(
        until(() => (nail.tickets as Ticket[]).length > 0),
        go(P(1.6, 4.4)),
        wait(1.2, 'count'),
        run(() => {
          const tk = (nail.tickets as Ticket[]).shift();
          if (!tk) return mgrLoop();
          manager.hold('ticket', tk.color, String(tk.n));
          const c = customerOf(tk.n ?? 0);
          if (!c) {
            manager.drop();
            manager.say(L('O cliente já foi... vai pro lixo.', 'The customer left... into the bin.'), 1.6);
            w.narrate(
              'discard',
              L(`O dono da comanda ${tk.n} já foi embora; o gerente descarta o papel em vez de mandar fazer um lanche que ninguém vai comer.`, `The owner of ticket ${tk.n} already left; the manager throws the slip away instead of cooking a burger nobody will eat.`),
              L('Nem toda mensagem da DLQ deve ser reenviada: algumas expiraram e são descartadas (com registro) após a análise.', 'Not every DLQ message should be replayed: some have expired and are discarded (and logged) after analysis.'),
              'info',
              8,
            );
            return mgrLoop();
          }
          const stained = !!tk.stained;
          const seat = c.data.seat as Seat | undefined;
          const at = seat ? P(seat.at.x + 0.6, seat.at.y) : P(c.x - 0.7, c.y);
          manager.now(
            go(P(1.9, AISLE), P(at.x, AISLE), at),
            run(() => {
              manager.face(c);
              manager.say(stained ? L('Desculpe, o que era seu pedido?', 'Sorry, what was your order?') : L('Acabou o picles. Pode ser sem?', 'We’re out of pickles. OK without?'), 1.8);
            }),
            wait(1.9, 'talk'),
            run(() => c.say(stained ? L('X-burguer com bacon!', 'Bacon burger!') : L('Pode sim!', 'Sure!'), 1.4)),
            wait(1.2, 'work'),
            run(() => {
              const clean: Ticket = { n: tk.n, color: COLORS.red, tries: 0 };
              if (!stained) pickles.set(tk.n ?? 0, false);
              manager.hold('ticket', clean.color, String(clean.n));
              manager.data.clean = clean;
            }),
            go(P(at.x, AISLE), P(10.2, AISLE)),
            run(() => {
              const clean = manager.data.clean as Ticket;
              manager.drop();
              (rail.tickets as Ticket[]).push(clean);
              fixed++;
              w.narrate(
                'redrive',
                L(
                  `O gerente conferiu o pedido ${clean.n} na mesa, reescreveu a comanda ${stained ? 'limpa' : 'sem picles'} e pendurou de volta no fim do trilho.`,
                  `The manager checked order ${clean.n} at the table, rewrote the ticket ${stained ? 'cleanly' : 'without pickles'} and hung it back at the end of the rail.`,
                ),
                L(
                  'Redrive: depois de corrigir a causa, a mensagem volta para a fila principal. O consumidor precisa ser idempotente, pois ela pode ser processada de novo.',
                  'Redrive: after fixing the cause, the message goes back to the main queue. The consumer must be idempotent, since it may be processed again.',
                ),
                'good',
                6,
              );
            }),
            go(P(1.9, AISLE), mgrHome),
            run(mgrLoop),
          );
        }),
      );
    };
    if (dlq) mgrLoop();

    const spawn = () => {
      if (line.length >= 12) return;
      const c = s.customer();
      c.then(go(s.door), run(() => line.join(c)), until(() => !!c.data.ordered));
    };

    const takeOrder = (c: Actor) => {
      busy = true;
      cashier.now(
        wait(w.between(0.8, 1.2), 'talk'),
        run(() => {
          const n = ++orderNo;
          pickles.set(n, w.chance(0.5));
          const tk: Ticket = { n, color: colorOf(n), tries: 0 };
          if (pendingStain) {
            tk.stained = true;
            pendingStain = false;
          }
          (rail.tickets as Ticket[]).push(tk);
          rail.max = Math.max(10, (rail.tickets as Ticket[]).length);
          c.hold('card', COLORS.mustard, String(n));
          c.data.n = n;
          c.data.ordered = true;
          c.data.waited = 0;
          line.leave(c);
          seatOrStand(w, c, seats, standing, AISLE, 11.2);
          busy = false;
        }),
      );
    };

    const stainOne = (tk: Ticket, k: number) => {
      tk.stained = true;
      w.puff('drop', P(2.6 + (7.8 * (k + 0.5)) / (rail.max as number), 3), 1.45, 6);
      w.narrate(
        'oil',
        L(`Respingou óleo da fritadeira na comanda ${tk.n}: a gordura borrou o pedido e ninguém mais consegue ler o que estava escrito.`, `Fryer oil splashed on ticket ${tk.n}: the grease smudged the order and nobody can read what was written anymore.`),
        L('Poison message: uma mensagem corrompida que nunca será processada com sucesso, não importa quantas vezes seja tentada.', 'Poison message: a corrupted message that will never be processed successfully, no matter how many times it is retried.'),
        'bad',
        2,
      );
    };

    w.narrate(
      'intro',
      dlq
        ? L('O trilho anda da direita para a esquerda até o chapeiro. No canto do balcão fica o prego vermelho do gerente, para as comandas que não dá para fazer.', 'The rail runs right to left towards the cook. At the corner of the counter stands the manager’s red spike, for tickets that cannot be made.')
        : L('O trilho anda da direita para a esquerda até o chapeiro. Ele sempre faz a comanda da ponta antes de olhar para a próxima.', 'The rail runs right to left towards the cook. He always makes the ticket at the head before looking at the next one.'),
      L('Fila FIFO com um consumidor. Comandas com faixa verde levam picles (dependem de um ingrediente).', 'FIFO queue with one consumer. Green-striped tickets need pickles (they depend on an ingredient).'),
    );

    return {
      act(id) {
        if (id === 'oil') {
          const list = rail.tickets as Ticket[];
          const candidates = list.map((tk, k) => ({ tk, k })).filter((x) => !x.tk.stained);
          if (candidates.length) {
            const pick = candidates[Math.min(candidates.length - 1, 1)];
            stainOne(pick.tk, pick.k);
          } else {
            pendingStain = true;
            w.narrate('oil-next', L('O óleo respingou no bloco de comandas: a próxima comanda já sai borrada.', 'Oil splashed on the ticket pad: the next ticket comes out smudged.'), L('A próxima mensagem publicada já nasce corrompida (poison message).', 'The next published message is born corrupted (poison message).'), 'bad', 2);
          }
          return;
        }
        if (id === 'pickles') {
          if (!pickleStock) return;
          pickleStock = false;
          jar.color = '#cfd4d8';
          jar.label = L('vazio', 'empty');
          runner.say(L('Vou ao mercado buscar picles!', 'Off to the market for pickles!'), 1.6);
          runner.now(
            go(P(13.5, 2.4), P(13.5, 7.6), s.door, s.right),
            run(() => (runner.fade = 0)),
            wait(13),
            run(() => (runner.fade = 1)),
            go(s.door, P(13.5, 7.6), P(13.5, 2.4), P(6.5, 2.4)),
            run(() => runner.hold('box', COLORS.lettuce)),
            wait(0.8, 'work'),
            run(() => {
              runner.drop();
              pickleStock = true;
              jar.color = COLORS.lettuce;
              jar.label = L('Picles', 'Pickles');
              w.narrate(
                'pickles-back',
                L('O estoquista voltou do mercado e encheu o pote de picles. As comandas com faixa verde voltam a ser possíveis.', 'The stock keeper is back from the market and refilled the pickle jar. Green-striped tickets can be made again.'),
                L('A dependência se recuperou: mensagens com erro transitório passam a ser processadas normalmente.', 'The dependency recovered: messages with a transient error are processed normally again.'),
                'good',
                2,
              );
            }),
            go(P(12.6, 2.3)),
          );
          w.narrate(
            'pickles',
            L('Acabou o picles! Toda comanda com faixa verde vai falhar até o estoquista voltar do mercado.', 'Out of pickles! Every green-striped ticket will fail until the stock keeper returns from the market.'),
            L('Falha de dependência (erro transitório): a mesma mensagem pode dar certo mais tarde, mas agora falha em toda tentativa.', 'Dependency failure (transient error): the same message may succeed later, but right now it fails on every attempt.'),
            'warn',
            2,
          );
        }
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 0.55); n > 0; n--) spawn();
        if (!busy) {
          const c = line.frontReady();
          if (c) takeOrder(c);
        }
        reg.busy = busy;
        const list = rail.tickets as Ticket[];
        rail.max = Math.max(10, list.length);
        if (!natural && w.t > 14 && list.length >= 2 && !list[1].stained) {
          natural = true;
          stainOne(list[1], 1);
        }
        for (const seat of seats) {
          const c = seat.who;
          if (!c || c.data.called) continue;
          if (patience(w, c, 36, dt) && c.data.waited > 50) {
            seat.who = null;
            c.data.left = true;
            gaveUp++;
            exitFront(s, c, seat.at.x, [P(seat.at.x, seat.at.y)]);
            w.narrate(
              'gave-up',
              L('Um cliente cansou de esperar sentado e foi embora sem o lanche.', 'A customer got tired of waiting at the table and left without the burger.'),
              L('O atraso causado pela mensagem travada vira timeout para usuários que nada tinham a ver com ela.', 'The delay caused by the stuck message becomes a timeout for users who had nothing to do with it.'),
              'bad',
              12,
            );
          }
        }
        for (const c of standing.members) {
          if (c.data.called) continue;
          if (patience(w, c, 30, dt) && c.data.waited > 44) {
            standing.leave(c);
            c.data.left = true;
            gaveUp++;
            exitFront(s, c, 10.6);
          }
        }
        w.stat('rail', L('Comandas no trilho', 'Tickets on the rail'), list.length, list.length >= 7 ? 'bad' : list.length >= 4 ? 'warn' : undefined);
        w.stat('tries', L('Tentativas na comanda da ponta', 'Attempts on the head ticket'), list[0]?.tries ?? 0, (list[0]?.tries ?? 0) >= 3 ? 'bad' : (list[0]?.tries ?? 0) > 0 ? 'warn' : undefined);
        if (dlq) {
          w.stat('nail', L('No prego vermelho', 'On the red spike'), (nail.tickets as Ticket[]).length, (nail.tickets as Ticket[]).length ? 'warn' : undefined);
          w.stat('fixed', L('Refeitas pelo gerente', 'Rewritten by the manager'), fixed, 'good');
        }
        w.stat('served', L('Lanches entregues', 'Burgers handed out'), served, 'good');
        w.stat('gave', L('Desistiram', 'Gave up'), gaveUp, gaveUp ? 'bad' : undefined);
        w.stat('pickles', L('Pote de picles', 'Pickle jar'), pickleStock ? '🥒' : '∅', pickleStock ? 'good' : 'bad');
      },
    };
  },
};

// ------------------------------------------------------------------ polling, webhooks, SSE, WebSocket
interface ReadyOrder {
  n: number;
  c: Actor;
  ready: boolean;
  readyAt: number;
  knewAt?: number;
  hold: boolean;
  shake: boolean;
}

type Task = { k: 'notify' | 'answer' | 'onion' | 'shake'; o?: ReadyOrder; c?: Actor };

export const avisos: ScenarioDef = {
  id: 'avisos',
  group: 'cozinha',
  icon: '📟',
  title: L('Como o cliente fica sabendo que o lanche saiu', 'How customers learn their burger is ready'),
  simulators: ['polling-webhooks', 'realtime-push'],
  concepts: ['Polling', 'Webhook / callback', 'Server-Sent Events', 'WebSocket (full-duplex)', 'Push vs. pull', 'Latência de notificação'],
  size: { w: 15, h: 11 },
  modes: [
    {
      id: 'perguntar',
      label: L('Ir perguntar', 'Go and ask'),
      kitchen: L(
        'Ninguém avisa nada. De tempos em tempos cada cliente levanta da mesa e vai ao balcão perguntar “tá pronto?”. Quase sempre ouve “ainda não” e volta a sentar; o lanche pronto fica no balcão até o dono aparecer.',
        'Nobody announces anything. Every few seconds each customer gets up and asks at the counter “is it ready?”. Usually the answer is “not yet” and they sit back down; a ready burger waits on the counter until its owner shows up.',
      ),
      system: L(
        'Polling: o cliente pergunta periodicamente ao servidor. A maioria das requisições volta vazia, o servidor gasta tempo respondendo e a notificação atrasa, em média, metade do intervalo.',
        'Polling: the client asks the server periodically. Most requests come back empty, the server spends time answering and the notification is late by half the interval on average.',
      ),
    },
    {
      id: 'pager',
      label: L('Pager que vibra', 'Buzzing pager'),
      kitchen: L(
        'No caixa, o cliente recebe um pager de mesa. Quando o lanche sai, o atendente aperta o botão daquele pager, ele vibra na mesa e o cliente vai buscar. Uma viagem só.',
        'At the till the customer gets a table pager. When the burger is out, the attendant presses that pager’s button, it buzzes on the table and the customer goes to pick it up. A single trip.',
      ),
      system: L(
        'Webhook / callback: o cliente registra um endereço e o servidor o chama quando o evento acontece. Sem desperdício, mas é preciso tratar entrega que falha (pager sem bateria → retry ou reconciliação).',
        'Webhook / callback: the client registers an address and the server calls it when the event happens. No waste, but failed deliveries must be handled (dead pager → retry or reconciliation).',
      ),
    },
    {
      id: 'alto-falante',
      label: L('Alto-falante', 'Loudspeaker'),
      kitchen: L(
        'A cozinha anuncia as senhas no alto-falante do salão. Todos escutam, só o dono da senha levanta. Mas o alto-falante só fala: para pedir algo, o cliente ainda precisa ir até o balcão.',
        'The kitchen announces numbers over the salon loudspeaker. Everyone hears, only the owner gets up. But the speaker only talks: to ask for anything, the customer still has to walk to the counter.',
      ),
      system: L(
        'Server-Sent Events: o servidor empurra eventos por uma conexão aberta, num só sentido (servidor → cliente). Para enviar algo, o cliente faz uma requisição separada.',
        'Server-Sent Events: the server pushes events over an open connection, one way only (server → client). To send anything, the client makes a separate request.',
      ),
    },
    {
      id: 'interfone',
      label: L('Telefone de mesa', 'Table phone'),
      kitchen: L(
        'Cada mesa tem um telefone ligado à cozinha. A cozinha liga para avisar que saiu, e a conversa vai e volta: o cliente pode pedir um milkshake e a cozinha pode perguntar “pode ser sem cebola?” sem ninguém levantar.',
        'Every table has a phone wired to the kitchen. The kitchen calls when the burger is out, and the conversation goes both ways: the customer can add a milkshake and the kitchen can ask “OK without onion?” without anyone getting up.',
      ),
      system: L(
        'WebSocket: conexão persistente full-duplex. Servidor e cliente enviam mensagens a qualquer momento, com baixa latência, ao custo de manter uma conexão aberta por cliente.',
        'WebSocket: a persistent full-duplex connection. Server and client send messages at any time, with low latency, at the cost of one open connection per client.',
      ),
    },
  ],
  actions: [
    { id: 'shake', icon: '🥤', label: L('Cliente quer adicionar um milkshake', 'A customer wants to add a milkshake') },
    { id: 'onion', icon: '🧅', label: L('Acabou a cebola', 'Out of onions') },
    { id: 'dead', icon: '🪫', label: L('Pager sem bateria', 'Pager with a dead battery'), modes: ['pager'] },
  ],
  build(w, mode) {
    const s = shop(w, { room: { x: 1, y: 1, w: 13, d: 7 }, doorX: 12.5, sign: L('Lanchonete do Aviso', 'The Call Diner'), windows: [9.6] });
    s.roomProp.zones = [{ x: 1, y: 1, w: 13, d: 2, floor: 'kitchen' }];
    counterRow(w, 2, 1, 9, 'x');
    const grill = w.add<Prop>({ kind: 'griddle', x: 2, y: 1, w: 2, patties: [null, null] });
    w.add({ kind: 'fryer', x: 4, y: 1, busy: true });
    w.add({ kind: 'board', x: 5, y: 1, z: 0.9 });
    const shakeM = w.add<Prop>({ kind: 'shake', x: 6, y: 1, z: 0.9, state: 'ok' });
    const onions = w.add<Prop>({ kind: 'crate', x: 7.1, y: 1, z: 0.9, s: 0.45, color: '#e7d3e8', label: L('Cebola', 'Onion') });
    w.add({ kind: 'walkin', x: 12, y: 1, w: 2, d: 1 });
    counterRow(w, 2, 3, 12, 'x', 'red');
    const reg = w.add<Prop>({ kind: 'register', x: 12, y: 3, z: 0.9 });
    w.add({ kind: 'sign', x: 11.8, y: 3, z: 1.78, len: 1.4, text: L('Caixa', 'Till') });
    w.add({ kind: 'sign', x: 2.6, y: 3, z: 1.78, len: 3, text: L('Retirada', 'Pick-up') });
    const trays = [2, 3, 4, 5].map((x) => w.add<Prop>({ kind: 'tray', x, y: 3, z: 0.9, items: ['burger', 'fries'], hidden: true }));
    const pagers = w.add<Prop>({ kind: 'basket', x: 10, y: 3, z: 0.9, items: 8, item: 'phone', itemColor: COLORS.black, hidden: mode !== 'pager' });
    const mic = w.add<Prop>({ kind: 'emoji', x: 7.5, y: 3, z: 1.05, e: '🎙️', size: 11, hidden: mode !== 'alto-falante' });
    const speakers = mode === 'alto-falante' ? [w.add<Prop>({ kind: 'speaker', x: 4, y: 0.5, z: 2.05, on: false }), w.add<Prop>({ kind: 'speaker', x: 0.5, y: 5, z: 2.05, on: false })] : [];
    const kphone = w.add<Prop>({ kind: 'phone', x: 8.5, y: 1, z: 1.25, ring: false, hidden: mode !== 'interfone' });
    w.add({ kind: 'plant', x: 13, y: 7 });
    void mic;
    const seats = seating(w, [
      [1.6, 4.9],
      [4, 4.9],
      [6.4, 4.9],
      [8.8, 4.9],
      [1.6, 6.6],
      [4, 6.6],
      [6.4, 6.6],
      [8.8, 6.6],
    ]);
    const phones = new Map<Seat, Prop>();
    if (mode === 'interfone') for (const st of seats) phones.set(st, w.add<Prop>({ kind: 'phone', x: st.table.x + 0.34, y: st.table.y + 0.5, z: 0.78, color: COLORS.red, ring: false }));
    const AISLE = 4.5;
    const standing = new Line([P(11.3, 5), P(11.3, 7.6)], 0.62);
    const line = new Line([P(12.5, 4.5), P(12.5, 7.5), P(12, 8.75), P(0.3, 8.75)], 0.66);
    const slots: (Actor | null)[] = [null, null, null, null, null, null];
    const slotAt = (k: number) => P(2.6 + k * 0.72, AISLE);
    const cashier = staff(w, 'cashier', P(12.5, 2.55));
    const cook = staff(w, 'cook', P(3, 2.35));
    const att = staff(w, 'runner', P(5.2, 2.55));
    att.data.name = L('Atendente da retirada', 'Pick-up attendant');
    const attHome = P(5.2, 2.55);
    const queue: ReadyOrder[] = [];
    const readyList: ReadyOrder[] = [];
    const tasks: Task[] = [];
    const POLL = 4.5;
    let orderNo = 0;
    let busy = false;
    let served = 0;
    let trips = 0;
    let wasted = 0;
    let waitSum = 0;
    let onionsOut = false;

    const orderOf = (c: Actor) => c.data.order as ReadyOrder | undefined;
    const freeSlot = (c: Actor) => {
      const k = c.data.slot as number | undefined;
      if (k !== undefined && slots[k] === c) slots[k] = null;
      c.data.slot = undefined;
    };
    const takeSlot = (c: Actor): Vec => {
      let k = slots.findIndex((x) => x === null);
      if (k < 0) k = Math.floor(w.random() * slots.length);
      slots[k] = c;
      c.data.slot = k;
      return slotAt(k);
    };

    const backToSeat = (c: Actor) => {
      freeSlot(c);
      c.data.atSeat = false;
      const seat = c.data.seat as Seat | undefined;
      if (seat) {
        c.now(
          go(P(seat.at.x, AISLE), seat.at),
          run(() => {
            c.data.atSeat = true;
            c.data.nextAsk = w.t + POLL * w.between(0.8, 1.2);
          }),
        );
      } else {
        standing.join(c);
        c.data.atSeat = true;
        c.data.nextAsk = w.t + POLL * w.between(0.8, 1.2);
      }
    };

    const pickUp = (c: Actor, o: ReadyOrder) => {
      const k = readyList.indexOf(o);
      if (k >= 0) readyList.splice(k, 1);
      const seat = c.data.seat as Seat | undefined;
      if (seat) seat.who = null;
      c.data.seat = undefined;
      freeSlot(c);
      if (mode === 'pager') pagers.items = Math.min(8, pagers.items + 1);
      c.drop().hold('tray');
      c.mood = c.mood === 'angry' ? 'angry' : 'happy';
      c.data.done = true;
      served++;
      waitSum += (o.knewAt ?? w.t) - o.readyAt;
      exitFront(s, c, 1.25, [P(1.25, AISLE)]);
    };

    /** Customer gets up and walks to the counter for `reason`. */
    const toCounter = (c: Actor, reason: 'poll' | 'shake' | 'onion' | 'pickup') => {
      if (c.data.done || c.data.walking) return;
      c.data.walking = true;
      c.data.atSeat = false;
      c.data.reason = reason;
      if (standing.has(c)) standing.leave(c);
      const seat = c.data.seat as Seat | undefined;
      const spot = takeSlot(c);
      c.now(
        go(P(seat ? seat.at.x : c.x, AISLE), spot),
        run(() => {
          c.data.walking = false;
          trips++;
          const o = orderOf(c);
          if (reason === 'pickup' && o && o.ready) pickUp(c, o);
          else tasks.push({ k: 'answer', c });
        }),
      );
    };

    const ringTable = (c: Actor, on: boolean) => {
      const seat = c.data.seat as Seat | undefined;
      const ph = seat ? phones.get(seat) : undefined;
      if (ph) ph.ring = on;
      return !!ph;
    };

    const notifySteps = (group: ReadyOrder[], text: L, after: (o: ReadyOrder) => void) => {
      const o = group[0];
      const c = o.c;
      if (mode === 'pager') {
        return [
          go(P(10.5, 2.55)),
          wait(0.5, 'work'),
          run(() => {
            for (const g of group) {
              if (g.c.data.deadPager) {
                g.c.data.fallbackAt = w.t + 14;
                w.narrate(
                  'dead-buzz',
                  L(`O atendente apertou o botão do pager ${g.n}, mas ele está sem bateria: nada vibra e o cliente continua sentado, sem saber que o lanche saiu.`, `The attendant pressed pager ${g.n}’s button, but its battery is dead: nothing buzzes and the customer keeps sitting, unaware the burger is out.`),
                  L('Entrega de webhook falhou: sem retry e sem reconciliação, o evento se perde. O cliente acaba voltando a fazer polling como plano B.', 'Webhook delivery failed: without retries or reconciliation the event is lost. The client ends up falling back to polling.'),
                  'bad',
                  2,
                );
                continue;
              }
              g.c.think('📳', 1.4);
              w.puff('zap', P(g.c.x, g.c.y), 1.0, 5);
              after(g);
            }
          }),
        ];
      }
      if (mode === 'alto-falante') {
        return [
          go(P(8, 2.55)),
          run(() => {
            speakers.forEach((sp) => (sp.on = true));
            att.say(text, 1.6);
            for (const a of w.actors) if (a.role === 'customer' && a.data.atSeat && a !== c && w.chance(0.5)) a.think('👂', 1.2);
          }),
          wait(1.5, 'talk'),
          run(() => {
            speakers.forEach((sp) => (sp.on = false));
            group.forEach(after);
          }),
        ];
      }
      // table phone
      if (!c.data.seat) {
        return [run(() => att.say(text, 1.4)), wait(0.8, 'talk'), run(() => after(o))];
      }
      return [
        go(P(8.7, 2.3)),
        run(() => {
          kphone.offHook = true;
          ringTable(c, true);
        }),
        wait(0.8),
        run(() => {
          ringTable(c, false);
          c.pose = 'talk';
          att.say(text, 1.6);
        }),
        wait(1.5, 'talk'),
        run(() => {
          kphone.offHook = false;
          c.pose = undefined;
          after(o);
        }),
      ];
    };

    const attLoop = () => {
      if (!tasks.length && Math.hypot(att.x - attHome.x, att.y - attHome.y) > 0.3) att.then(go(attHome));
      att.then(
        until(() => tasks.length > 0),
        run(() => {
          const t = tasks.shift();
          if (!t) return attLoop();
          if (t.k === 'answer' && t.c) {
            const c = t.c;
            const o = orderOf(c);
            if (!o || c.gone) return attLoop();
            att.now(
              go(P(c.x, 2.55)),
              run(() => att.face(c)),
              wait(0.7, 'talk'),
              run(() => {
                if (o.hold) {
                  att.say(L('Acabou a cebola, pode ser sem?', 'We’re out of onion, OK without?'), 1.6);
                  c.say(L('Pode, sem cebola!', 'Sure, no onion!'), 1.3);
                  o.hold = false;
                  if (c.data.reason === 'onion' && mode === 'pager') {
                    wasted++;
                    w.narrate(
                      'onion-pager',
                      L(`O pager vibrou e o cliente ${o.n} veio achando que era o lanche. Era só para perguntar da cebola: volta a sentar de mãos vazias.`, `The pager buzzed and customer ${o.n} came thinking it was the burger. It was only to ask about the onion: back to the table empty-handed.`),
                      L('Um webhook só carrega o aviso combinado; não dá para conversar por ele. Qualquer pergunta extra exige outro canal ou outra ida e volta.', 'A webhook only carries the agreed notification; you can’t hold a conversation over it. Any extra question needs another channel or round trip.'),
                      'warn',
                      6,
                    );
                  }
                  backToSeat(c);
                } else if (c.data.reason === 'shake') {
                  att.say(L('Anotado, sai junto!', 'Noted, it comes together!'), 1.3);
                  o.shake = true;
                  backToSeat(c);
                } else if (o.ready) {
                  att.say(L('Tá aqui!', 'Here it is!'), 1.1);
                  pickUp(c, o);
                } else {
                  att.say(L('Ainda não!', 'Not yet!'), 1.1);
                  c.think('😑', 1.2);
                  wasted++;
                  w.narrate(
                    'not-yet',
                    L(`“Tá pronto?” “Ainda não!” O cliente ${o.n} levantou à toa e volta a sentar. Daqui a pouco pergunta de novo.`, `“Is it ready?” “Not yet!” Customer ${o.n} got up for nothing and sits back down. He’ll ask again shortly.`),
                    L('Requisição de polling vazia: custo de rede e de servidor sem nenhuma informação nova. Encurtar o intervalo reduz o atraso, mas multiplica essas viagens.', 'Empty polling request: network and server cost with no new information. Shortening the interval cuts the delay but multiplies these trips.'),
                    'warn',
                    14,
                  );
                  backToSeat(c);
                }
              }),
              run(attLoop),
            );
            return;
          }
          const o = t.o;
          if (!o || o.c.gone || o.c.data.done) return attLoop();
          const c = o.c;
          if (t.k === 'notify') {
            const group = [o];
            if (mode !== 'interfone') {
              for (let i = 0; i < tasks.length; i++) {
                const x = tasks[i];
                if (x.k !== 'notify' || !x.o || x.o.c.gone || x.o.c.data.done) continue;
                group.push(x.o);
                tasks.splice(i--, 1);
              }
            }
            const nums = group.map((g) => g.n).join(', ');
            const text =
              mode === 'interfone'
                ? L(`Mesa ${(c.data.seat as Seat | undefined)?.n ?? ''}, seu lanche saiu!`, `Table ${(c.data.seat as Seat | undefined)?.n ?? ''}, your burger is out!`)
                : group.length > 1
                  ? L(`Senhas ${nums}!`, `Numbers ${nums}!`)
                  : L(`Senha ${o.n}!`, `Number ${o.n}!`);
            att.now(
              ...notifySteps(group, text, (o) => {
                const c = o.c;
                o.knewAt = w.t;
                if (mode === 'interfone') c.say(L('Já vou!', 'Coming!'), 1.1);
                toCounter(c, 'pickup');
                w.narrate(
                  `push-${mode}`,
                  mode === 'pager'
                    ? L(`O pager da senha ${o.n} vibrou na mesa. O cliente levantou uma única vez, já para buscar o lanche.`, `Pager ${o.n} buzzed on the table. The customer got up exactly once, straight to pick up the burger.`)
                    : mode === 'alto-falante'
                      ? L(`“Senha ${o.n}!” Todo o salão escutou o alto-falante, mas só o dono da senha levantou.`, `“Number ${o.n}!” The whole salon heard the speaker, but only the number’s owner got up.`)
                      : L(`A cozinha ligou para a mesa do pedido ${o.n}: “seu lanche saiu!”. O cliente respondeu no mesmo telefone e foi buscar.`, `The kitchen phoned order ${o.n}’s table: “your burger is out!”. The customer answered on the same phone and went to get it.`),
                  mode === 'pager'
                    ? L('Webhook: o servidor chama o endereço registrado assim que o evento acontece. Zero requisições vazias e atraso mínimo.', 'Webhook: the server calls the registered address as soon as the event happens. Zero empty requests and minimal delay.')
                    : mode === 'alto-falante'
                      ? L('SSE: um fluxo de eventos do servidor para os clientes conectados; cada cliente filtra o que é dele. Comunicação em um só sentido.', 'SSE: a stream of events from the server to connected clients; each client filters what concerns it. One-way communication.')
                      : L('WebSocket: a mesma conexão aberta leva a notificação do servidor e a resposta do cliente, nos dois sentidos.', 'WebSocket: the same open connection carries the server’s notification and the client’s reply, both ways.'),
                  'good',
                  16,
                );
              }),
              run(attLoop),
            );
            return;
          }
          if (t.k === 'onion') {
            if (mode === 'interfone' && c.data.seat) {
              att.now(
                go(P(8.7, 2.3)),
                run(() => {
                  kphone.offHook = true;
                  ringTable(c, true);
                }),
                wait(0.8),
                run(() => {
                  ringTable(c, false);
                  c.pose = 'talk';
                  att.say(L('Acabou a cebola, pode ser sem?', 'We’re out of onion, OK without?'), 1.6);
                }),
                wait(1.4, 'talk'),
                run(() => {
                  c.say(L('Pode, sem cebola!', 'Sure, no onion!'), 1.3);
                  c.pose = undefined;
                  kphone.offHook = false;
                  o.hold = false;
                  w.narrate(
                    'onion-phone',
                    L(`A cozinha ligou para a mesa ${(c.data.seat as Seat).n}: “acabou a cebola, pode ser sem?”. Resposta na hora, pelo mesmo telefone, e ninguém levantou.`, `The kitchen phoned table ${(c.data.seat as Seat).n}: “out of onion, OK without?”. Instant answer, on the same phone, and nobody got up.`),
                    L('Full-duplex: o servidor também pode iniciar uma pergunta e receber a resposta pela mesma conexão, sem o cliente abrir uma nova requisição.', 'Full-duplex: the server can also start a question and get the answer over the same connection, without the client opening a new request.'),
                    'good',
                    4,
                  );
                }),
                go(attHome),
                run(attLoop),
              );
              return;
            }
            const text = L(`Senha ${o.n}, venha ao balcão, por favor!`, `Number ${o.n}, please come to the counter!`);
            att.now(
              ...notifySteps([o], text, () => {
                toCounter(c, 'onion');
                if (mode === 'alto-falante') {
                  w.narrate(
                    'onion-speaker',
                    L(`A cozinha precisa perguntar da cebola ao cliente ${o.n}, mas pelo alto-falante só dá para chamar: ele tem que vir até o balcão para responder.`, `The kitchen needs to ask customer ${o.n} about the onion, but the speaker can only call him: he has to come to the counter to answer.`),
                    L('SSE é só servidor → cliente. A resposta do cliente precisa de outra requisição (ida e volta extra).', 'SSE is server → client only. The client’s reply needs a separate request (an extra round trip).'),
                    'warn',
                    4,
                  );
                }
              }),
              run(attLoop),
            );
            return;
          }
          if (t.k === 'shake') {
            att.now(
              go(P(8.7, 2.3)),
              run(() => (kphone.offHook = true)),
              wait(0.4),
              run(() => att.say(L('Anotado, sai junto!', 'Noted, it comes together!'), 1.3)),
              wait(1.0, 'talk'),
              run(() => {
                kphone.offHook = false;
                kphone.ring = false;
                c.pose = undefined;
                o.shake = true;
              }),
              run(attLoop),
            );
            return;
          }
          attLoop();
        }),
      );
    };
    attLoop();

    // kitchen
    const cookLoop = () => {
      let batch: ReadyOrder[] = [];
      const finish = () => {
        for (const o of batch) {
          o.ready = true;
          o.readyAt = w.t;
          readyList.push(o);
          if (!o.c.gone && !o.c.data.done && mode !== 'perguntar') tasks.push({ k: 'notify', o });
        }
        cookLoop();
      };
      cook.then(
        until(() => queue.some((q) => !q.hold)),
        run(() => {
          batch = queue.filter((q) => !q.hold).slice(0, 2);
          for (const o of batch) queue.splice(queue.indexOf(o), 1);
          cook.pose = 'work';
          grill.patties = batch.map(() => ({ c: 0.1 }));
        }),
        until((dt) => {
          for (const pt of grill.patties as { c: number }[]) if (pt) pt.c += dt / 6.5;
          if (w.chance(dt * 3)) w.puff('steam', P(3, 1.5), 1.1, 1);
          return ((grill.patties as { c: number }[])[0]?.c ?? 1) >= 0.95;
        }, 'work'),
        run(() => {
          grill.patties = [null, null];
          cook.pose = undefined;
          if (batch.some((o) => o.shake)) cook.now(go(P(6.5, 2.35)), run(() => (shakeM.state = 'test')), wait(1.4, 'work'), run(() => (shakeM.state = 'ok')), go(P(3, 2.35)), run(finish));
          else finish();
        }),
      );
    };
    cookLoop();

    const spawn = () => {
      if (line.length >= 12) return;
      const c = s.customer();
      c.then(go(s.door), run(() => line.join(c)), until(() => !!c.data.ordered));
    };

    const takeOrder = (c: Actor) => {
      busy = true;
      cashier.now(
        wait(w.between(0.8, 1.2), 'talk'),
        run(() => {
          const n = ++orderNo;
          const o: ReadyOrder = { n, c, ready: false, readyAt: 0, hold: false, shake: false };
          queue.push(o);
          c.data.order = o;
          c.data.ordered = true;
          if (mode === 'pager') {
            pagers.items = Math.max(0, pagers.items - 1);
            c.hold('phone', COLORS.black);
          } else c.hold('card', COLORS.mustard, String(n));
          line.leave(c);
          const seated = seatOrStand(w, c, seats, standing, AISLE, 11.9, () => {
            c.data.atSeat = true;
            c.data.nextAsk = w.t + POLL * w.between(0.6, 1.1);
          });
          if (!seated) {
            c.data.atSeat = true;
            c.data.nextAsk = w.t + POLL;
          }
          busy = false;
        }),
      );
    };

    w.narrate(
      'intro',
      mode === 'perguntar'
        ? L('Aqui ninguém chama o cliente. Quem quiser saber do lanche tem que levantar e perguntar no balcão de retirada.', 'Nobody calls customers here. Whoever wants to know about their burger must get up and ask at the pick-up counter.')
        : mode === 'pager'
          ? L('Cada cliente leva um pager de mesa. A cozinha faz vibrar só o pager do pedido que ficou pronto.', 'Each customer takes a table pager. The kitchen buzzes only the pager of the order that is ready.')
          : mode === 'alto-falante'
            ? L('Há um alto-falante no salão. A cozinha anuncia as senhas; os clientes só escutam.', 'There is a loudspeaker in the salon. The kitchen announces numbers; customers just listen.')
            : L('Cada mesa tem um telefone ligado direto à cozinha. Dá para falar e ouvir dos dois lados.', 'Each table has a phone wired straight to the kitchen. Both sides can talk and listen.'),
      mode === 'perguntar'
        ? L('Pull: o cliente consulta o estado periodicamente.', 'Pull: the client checks the state periodically.')
        : mode === 'pager'
          ? L('Push por callback (webhook) registrado no momento do pedido.', 'Push via a callback (webhook) registered when ordering.')
          : mode === 'alto-falante'
            ? L('Push por fluxo unidirecional (SSE).', 'Push over a one-way stream (SSE).')
            : L('Canal bidirecional persistente (WebSocket).', 'Persistent bidirectional channel (WebSocket).'),
    );

    const waitingSeated = () => w.actors.filter((a) => a.role === 'customer' && a.data.order && !a.data.done && a.data.atSeat && !a.data.walking && !(a.data.order as ReadyOrder).ready);

    return {
      act(id) {
        if (id === 'shake') {
          const list = waitingSeated();
          if (!list.length) return;
          const c = w.pick(list);
          const o = orderOf(c);
          if (!o) return;
          if (mode === 'interfone' && c.data.seat) {
            c.pose = 'talk';
            c.say(L('Dá pra adicionar um milkshake?', 'Can I add a milkshake?'), 1.6);
            kphone.ring = true;
            tasks.unshift({ k: 'shake', o, c });
            w.narrate(
              'shake-phone',
              L(`A mesa ${(c.data.seat as Seat).n} tirou o telefone do gancho e pediu um milkshake. Ninguém levantou; o pedido foi ampliado pela mesma linha.`, `Table ${(c.data.seat as Seat).n} picked up the phone and asked for a milkshake. Nobody got up; the order was extended over the same line.`),
              L('No WebSocket o cliente também envia mensagens a qualquer momento pela conexão já aberta, sem abrir uma nova requisição.', 'With WebSocket the client can also send messages at any time over the already-open connection, without a new request.'),
              'good',
              2,
            );
            return;
          }
          toCounter(c, 'shake');
          w.narrate(
            'shake-walk',
            mode === 'alto-falante'
              ? L('Um cliente quer um milkshake, mas o alto-falante não escuta ninguém: ele teve que levantar e ir até o balcão pedir.', 'A customer wants a milkshake, but the loudspeaker doesn’t listen: he had to get up and ask at the counter.')
              : mode === 'pager'
                ? L('Um cliente quer um milkshake. O pager só vibra, não fala: ele teve que levantar e ir até o balcão.', 'A customer wants a milkshake. The pager only buzzes, it can’t talk: he had to get up and walk to the counter.')
                : L('Um cliente quer um milkshake e foi pedir no balcão, como tudo neste salão.', 'A customer wants a milkshake and went to ask at the counter, like everything in this salon.'),
            mode === 'alto-falante'
              ? L('SSE é unidirecional: para o cliente enviar algo ao servidor é preciso outra requisição HTTP.', 'SSE is one-way: for the client to send something to the server it needs another HTTP request.')
              : L('Sem canal bidirecional, cada mensagem do cliente é uma nova requisição.', 'Without a bidirectional channel, each client message is a new request.'),
            'warn',
            2,
          );
          return;
        }
        if (id === 'onion') {
          onionsOut = true;
          onions.color = '#cfd4d8';
          onions.label = L('vazio', 'empty');
          const o = queue.find((q) => !q.hold && !q.c.gone && !q.c.data.done);
          w.narrate(
            'onion',
            L('Acabou a cebola! A cozinha precisa perguntar ao dono do próximo pedido se pode ser sem.', 'Out of onions! The kitchen must ask the next order’s owner whether it’s OK without.'),
            L('Agora é o servidor que precisa iniciar uma conversa com o cliente e esperar uma resposta.', 'Now the server needs to start a conversation with the client and wait for a reply.'),
            'warn',
            2,
          );
          if (!o) return;
          o.hold = true;
          if (mode === 'perguntar') {
            w.narrate(
              'onion-poll',
              L(`O pedido ${o.n} ficou parado: a cozinha não tem como chamar o cliente e precisa esperar ele vir perguntar “tá pronto?” para tirar a dúvida da cebola.`, `Order ${o.n} is on hold: the kitchen has no way to call the customer and must wait for him to come and ask “is it ready?” to settle the onion question.`),
              L('Com polling o servidor não consegue iniciar contato: qualquer pergunta dele espera a próxima consulta do cliente.', 'With polling the server can’t initiate contact: any question it has waits for the client’s next poll.'),
              'bad',
              2,
            );
          } else tasks.push({ k: 'onion', o, c: o.c });
          return;
        }
        if (id === 'dead') {
          const list = waitingSeated();
          if (!list.length) return;
          const c = w.pick(list);
          c.data.deadPager = true;
          c.think('🪫', 1.6);
          w.narrate(
            'dead',
            L(`O pager do cliente ${orderOf(c)?.n ?? ''} descarregou na mesa. Ele nem percebeu.`, `Customer ${orderOf(c)?.n ?? ''}’s pager died on the table. He didn’t even notice.`),
            L('O endereço do webhook ficou fora do ar: o próximo aviso vai falhar silenciosamente.', 'The webhook endpoint went offline: the next notification will fail silently.'),
            'warn',
            2,
          );
        }
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 0.6); n > 0; n--) spawn();
        if (!busy) {
          const c = line.frontReady();
          if (c) takeOrder(c);
        }
        reg.busy = busy;
        trays.forEach((t, k) => (t.hidden = k >= readyList.length));
        readyList.slice(0, 4).forEach((o, k) => {
          if (w.t - o.readyAt < 5 && w.chance(dt * 3)) w.puff('steam', P(k + 2.5, 3.5), 1.05, 1);
        });
        if (onionsOut && !queue.some((q) => q.hold) && w.chance(dt * 0.05)) {
          onionsOut = false;
          onions.color = '#e7d3e8';
          onions.label = L('Cebola', 'Onion');
        }
        const askers = slots.filter((x) => x && x.data.reason === 'poll').length;
        for (const a of w.actors) {
          if (a.role !== 'customer' || !a.data.order || a.data.done || a.data.walking || !a.data.atSeat) continue;
          if (mode === 'perguntar' && w.t >= (a.data.nextAsk ?? Infinity)) toCounter(a, 'poll');
          else if (mode === 'pager' && a.data.fallbackAt && w.t >= a.data.fallbackAt) {
            a.data.fallbackAt = undefined;
            a.think('🤔', 1.4);
            toCounter(a, 'poll');
            w.narrate(
              'fallback',
              L('O cliente do pager mudo cansou de esperar e foi perguntar no balcão. O lanche dele já estava pronto havia um bom tempo.', 'The customer with the silent pager got tired of waiting and went to ask at the counter. His burger had been ready for a while.'),
              L('Plano B do webhook perdido: o cliente reconcilia por polling. Por isso integrações sérias combinam webhooks com retries e consultas periódicas.', 'Fallback for a lost webhook: the client reconciles by polling. That is why serious integrations combine webhooks with retries and periodic checks.'),
              'warn',
              4,
            );
          }
        }
        if (mode === 'perguntar' && askers >= 3) {
          w.narrate(
            'crowd',
            L(`${askers} clientes amontoados no balcão perguntando a mesma coisa. O atendente passa o tempo respondendo “ainda não”.`, `${askers} customers crowding the counter asking the same thing. The attendant spends his time saying “not yet”.`),
            L('Muitos clientes fazendo polling geram carga constante no servidor, mesmo quando nada mudou.', 'Many polling clients generate constant server load, even when nothing has changed.'),
            'bad',
            18,
          );
        }
        const cold = readyList.filter((o) => w.t - o.readyAt > 5).length;
        if (mode === 'perguntar' && cold > 0) {
          w.narrate(
            'cold',
            L('Tem lanche pronto esfriando no balcão enquanto o dono está sentado, esperando a hora de perguntar de novo.', 'A ready burger is getting cold on the counter while its owner sits waiting for the next time to ask.'),
            L('Atraso de notificação no polling: em média metade do intervalo entre consultas, e no pior caso o intervalo inteiro.', 'Polling notification delay: on average half the interval between polls, worst case the full interval.'),
            'warn',
            20,
          );
        }
        w.stat('trips', L('Viagens ao balcão', 'Trips to the counter'), trips);
        w.stat('wasted', L('Viagens à toa', 'Wasted trips'), wasted, wasted ? 'bad' : 'good');
        w.stat('ready', L('Lanches prontos no balcão', 'Ready burgers on the counter'), readyList.length, cold ? 'warn' : undefined);
        w.stat('delay', L('Segundos até o cliente saber que saiu', 'Seconds until the customer knows it’s out'), served ? Math.round((waitSum / served) * 10) / 10 : 0, served && waitSum / served > 3 ? 'warn' : 'good');
        w.stat('served', L('Bandejas entregues', 'Trays handed out'), served, 'good');
      },
    };
  },
};

// ------------------------------------------------------------------ REST vs GraphQL vs gRPC
interface Wants {
  duplo: boolean;
  pickles: boolean;
  fries: boolean;
  drink: 'none' | 'soda' | 'shake';
}

interface FormatOrder {
  n: number;
  c: Actor;
  burger: boolean;
  shake: boolean;
  code: string;
  read: number;
  unwanted: string[];
  missingShake: boolean;
}

export const formatos: ScenarioDef = {
  id: 'formatos',
  group: 'cozinha',
  icon: '📝',
  title: L('Combo, formulário ou código da casa', 'Combo, order form or house code'),
  simulators: ['api-styles'],
  concepts: ['REST (recursos fixos)', 'Over-fetching', 'Under-fetching (N+1 idas)', 'GraphQL (consulta sob medida)', 'gRPC + Protobuf', 'Contrato / esquema compartilhado'],
  size: { w: 15, h: 11 },
  modes: [
    {
      id: 'combo',
      label: L('Combos numerados', 'Numbered combos'),
      kitchen: L(
        'O quadro só tem combos fixos: lanche com picles, fritas e refrigerante. O cliente pede “combo 2” e recebe tudo, até o que não queria, que vai para o lixo. Se ele queria um milkshake, precisa voltar para a fila e pedir de novo.',
        'The board only lists fixed combos: burger with pickles, fries and soda. The customer orders “combo 2” and gets everything, even what he didn’t want, which goes in the bin. If he wanted a milkshake he has to queue again and order it separately.',
      ),
      system: L(
        'REST: recursos com formato fixo definido pelo servidor. Simples e fácil de cachear, mas causa over-fetching (dados que o cliente descarta) e under-fetching (mais requisições para completar a tela).',
        'REST: resources with a fixed shape chosen by the server. Simple and cache-friendly, but it causes over-fetching (data the client discards) and under-fetching (more requests to complete the screen).',
      ),
    },
    {
      id: 'monte',
      label: L('Formulário “monte o seu”', '“Build your own” form'),
      kitchen: L(
        'Na entrada há um bloco de formulários. Na fila, o cliente marca exatamente o que quer (sem picles, sem fritas, com milkshake) e entrega a folha. Uma ida ao caixa, nada no lixo; em troca, o caixa e a cozinha levam mais tempo lendo cada folha diferente.',
        'There is a pad of order forms at the entrance. While queuing, the customer ticks exactly what he wants (no pickles, no fries, add a milkshake) and hands in the sheet. One trip to the till, nothing in the bin; in exchange, till and kitchen take longer reading each unique sheet.',
      ),
      system: L(
        'GraphQL: o cliente declara a forma exata da resposta numa única consulta. Elimina over/under-fetching, mas o servidor precisa interpretar consultas arbitrárias, o que custa processamento e dificulta cache.',
        'GraphQL: the client declares the exact shape of the response in a single query. It removes over/under-fetching, but the server must interpret arbitrary queries, which costs processing and makes caching harder.',
      ),
    },
    {
      id: 'codigo',
      label: L('Código da casa (só equipe)', 'House code (staff only)'),
      kitchen: L(
        'O cliente fala o pedido normalmente, mas entre o caixa e a cozinha só circulam papeletas impressas com códigos curtos, como “X1-PC+MK”. Escrever e ler leva um instante, desde que se conheça a tabela de códigos pendurada na cozinha. Cliente nenhum entende aquilo.',
        'Customers say their order normally, but between till and kitchen only pre-printed slips with short codes travel, like “X1-PC+MK”. Writing and reading take an instant, as long as you know the code table hanging in the kitchen. No customer can make sense of it.',
      ),
      system: L(
        'gRPC + Protobuf: contrato tipado (.proto) compartilhado e mensagens binárias compactas sobre HTTP/2. Muito rápido entre serviços internos, mas ilegível sem o esquema e pouco amigável para navegadores.',
        'gRPC + Protobuf: a typed shared contract (.proto) and compact binary messages over HTTP/2. Very fast between internal services, but unreadable without the schema and unfriendly to browsers.',
      ),
    },
  ],
  actions: [
    { id: 'picky', icon: '🙋', label: L('Cliente quer X-burguer sem picles e um milkshake', 'Customer wants a burger without pickles and a milkshake') },
    { id: 'peek', icon: '👀', label: L('Cliente espia a papeleta', 'Customer peeks at the slip'), modes: ['codigo'] },
    { id: 'trainee', icon: '🧑‍🍳', label: L('Chega um novato na cozinha', 'A trainee joins the kitchen'), modes: ['codigo'] },
  ],
  build(w, mode) {
    const s = shop(w, { room: { x: 1, y: 1, w: 13, d: 7 }, doorX: 12.5, sign: L('Lanchonete do Pedido', 'The Order Diner'), windows: [11] });
    s.roomProp.zones = [{ x: 1, y: 1, w: 13, d: 2, floor: 'kitchen' }];
    counterRow(w, 2, 1, 9, 'x');
    w.add({ kind: 'crate', x: 2.1, y: 1, z: 0.9, s: 0.5, color: '#e9d7b0', label: L('Pães', 'Buns') });
    w.add({ kind: 'crate', x: 3.1, y: 1, z: 0.9, s: 0.45, color: COLORS.white, label: L('Copos', 'Cups') });
    w.add({ kind: 'board', x: 4, y: 1, z: 0.9 });
    w.add({ kind: 'fryer', x: 5, y: 1, busy: true });
    const grill = w.add<Prop>({ kind: 'griddle', x: 6, y: 1, w: 2, patties: [null, null] });
    const shakeM = w.add<Prop>({ kind: 'shake', x: 8, y: 1, z: 0.9, state: 'ok' });
    w.add({ kind: 'crate', x: 9.1, y: 1, z: 0.9, s: 0.42, color: COLORS.lettuce, label: L('Picles', 'Pickles') });
    w.add({ kind: 'walkin', x: 12, y: 1, w: 2, d: 1 });
    if (mode === 'codigo') {
      w.add({
        kind: 'chalk',
        x: 8.6,
        y: 1,
        z: 1.2,
        len: 2.6,
        h: 1.05,
        title: L('Códigos (só equipe)', 'Codes (staff only)'),
        lines: [L('X1 lanche · X2 duplo', 'X1 burger · X2 double'), L('-PC sem picles', '-PC no pickles'), L('+FR fritas · +RF refri', '+FR fries · +RF soda'), L('+MK milkshake', '+MK milkshake')],
      });
    }
    w.add({
      kind: 'chalk',
      x: 2,
      y: 1,
      z: 1.2,
      len: 3.6,
      h: 1.05,
      title: mode === 'combo' ? L('Combos', 'Combos') : mode === 'monte' ? L('Monte o seu', 'Build your own') : L('Cardápio', 'Menu'),
      lines:
        mode === 'combo'
          ? [L('1 · lanche + fritas + refri', '1 · burger + fries + soda'), L('2 · duplo + fritas + refri', '2 · double + fries + soda'), L('(todos com picles)', '(all with pickles)'), L('avulso: milkshake', 'single: milkshake')]
          : [L('lanche · duplo', 'burger · double'), L('picles? fritas?', 'pickles? fries?'), L('refri · milkshake', 'soda · milkshake')],
    });
    counterRow(w, 2, 3, 12, 'x', 'red');
    const reg = w.add<Prop>({ kind: 'register', x: 12, y: 3, z: 0.9 });
    w.add({ kind: 'sign', x: 11.8, y: 3, z: 1.78, len: 1.4, text: L('Caixa', 'Till') });
    const rail = w.add<Prop>({ kind: 'rail', x: 7.6, y: 3, w: 4.2, z: 1.5, max: 6, tickets: [] as Ticket[] });
    const trays = [4, 5].map((x) => w.add<Prop>({ kind: 'tray', x, y: 3, z: 0.9, items: [] as string[], hidden: true }));
    w.add({ kind: 'sign', x: 3.9, y: 3, z: 1.78, len: 2.2, text: L('Retirada', 'Pick-up') });
    const bin = w.add<Prop>({ kind: 'basket', x: 1.1, y: 4.1, items: 0, item: 'fries', color: '#7a7f87' });
    w.add({ kind: 'floorMark', x: 1.1, y: 4.1, w: 1, d: 1, color: '#8d939c', label: L('Lixo', 'Bin') });
    if (mode === 'monte') {
      counterRow(w, 13, 6.4, 1, 'x', 'wood');
      w.add({ kind: 'cards', x: 13, y: 6.4, z: 0.9, n: 8 });
      w.add({ kind: 'sign', x: 12.9, y: 6.4, z: 1.55, len: 1.2, text: L('Formulários', 'Order forms') });
    }
    w.add({ kind: 'plant', x: 13, y: 4.2 });
    const seats = seating(w, [
      [2, 5.3],
      [4.4, 5.3],
      [6.8, 5.3],
      [9.2, 5.3],
      [2, 6.9],
      [4.4, 6.9],
      [6.8, 6.9],
    ]);
    const AISLE = 4.5;
    const line = new Line([P(12.5, 4.5), P(12.5, 7.5), P(12, 8.75), P(0.3, 8.75)], 0.66);
    const waitSlots: (Actor | null)[] = [null, null, null, null, null, null];
    const waitAt = (k: number) => P(4.3 + k * 0.72, AISLE);
    const cashier = staff(w, 'cashier', P(12.5, 2.55));
    let kc = staff(w, 'cook', P(7, 2.35));
    kc.data.name = L('Chapeiro', 'Grill cook');
    const regular = kc;
    const headSpot = P(7.95, 2.5);
    const grillSpot = P(7, 2.35);
    const orders = new Map<number, FormatOrder>();
    const readyTrays: number[] = [];
    let orderNo = 0;
    let busy = false;
    let trips = 0;
    let visitors = 0;
    let waste = 0;
    let happy = 0;
    let slipSum = 0;
    let slipCount = 0;
    let trainee = false;
    let cur: FormatOrder | null = null;
    let gen = 0;

    const randomWants = (): Wants => {
      const r = w.random();
      return { duplo: w.chance(0.4), pickles: w.chance(0.4), fries: w.chance(0.5), drink: r < 0.35 ? 'shake' : r < 0.7 ? 'soda' : 'none' };
    };
    const codeOf = (x: Wants) => `${x.duplo ? 'X2' : 'X1'}${x.pickles ? '' : '-PC'}${x.fries ? '+FR' : ''}${x.drink === 'soda' ? '+RF' : x.drink === 'shake' ? '+MK' : ''}`;

    const freeWait = (c: Actor) => {
      const k = c.data.slot as number | undefined;
      if (k !== undefined && waitSlots[k] === c) waitSlots[k] = null;
      c.data.slot = undefined;
    };

    const finishVisit = (c: Actor) => {
      happy++;
      c.mood = c.mood === 'angry' ? 'angry' : 'happy';
      const seat = freeSeat(seats, w);
      if (!seat) {
        exitFront(s, c, 11.4, [P(11.4, AISLE)]);
        return;
      }
      seat.who = c;
      c.now(
        go(P(seat.at.x, AISLE), seat.at),
        run(() => {
          c.face(seat.table);
          c.drop();
          seat.table.items = ['burger', 'fries'];
        }),
        wait(w.between(4, 6), 'eat'),
        run(() => {
          seat.who = null;
          seat.table.items = [];
          exitFront(s, c, seat.at.x, [P(seat.at.x, seat.at.y)]);
        }),
      );
    };

    const queueAgain = (c: Actor) => {
      trips++;
      c.data.ordered = false;
      c.data.second = true;
      c.say(L('Agora um milkshake avulso...', 'Now a milkshake on its own...'), 1.6);
      c.now(go(P(11.8, AISLE), P(11.8, 7.9)), run(() => line.join(c)), until(() => !!c.data.ordered));
      w.narrate(
        'under',
        L('O combo não tinha milkshake. O cliente teve que voltar para o fim da fila e fazer um segundo pedido só para isso.', 'The combo had no milkshake. The customer had to go back to the end of the line and place a second order just for it.'),
        L('Under-fetching: o recurso fixo não traz tudo o que a tela precisa, e o cliente faz outra requisição (o problema das N+1 idas ao servidor).', 'Under-fetching: the fixed resource doesn’t carry everything the screen needs, so the client makes another request (the N+1 round-trip problem).'),
        'warn',
        14,
      );
    };

    const collect = (o: FormatOrder) => {
      const c = o.c;
      if (c.gone) return;
      c.now(
        go(P(c.x, AISLE), P(5, AISLE)),
        run(() => {
          freeWait(c);
          const k = readyTrays.indexOf(o.n);
          if (k >= 0) readyTrays.splice(k, 1);
          c.drop().hold(o.burger ? 'tray' : 'shake');
          if (o.unwanted.length) {
            c.say(L(`Eu nem queria ${o.unwanted.map((u) => (u === 'pickles' ? 'picles' : u === 'fries' ? 'fritas' : 'refri')).join(' nem ')}!`, `I didn’t even want ${o.unwanted.map((u) => (u === 'pickles' ? 'pickles' : u === 'fries' ? 'fries' : 'soda')).join(' or ')}!`), 1.8);
            c.now(
              go(P(2.6, AISLE), P(2.1, 4.7)),
              wait(0.9, 'work'),
              run(() => {
                waste += o.unwanted.length;
                bin.items += o.unwanted.length;
                w.narrate(
                  'over',
                  L(`O cliente do pedido ${o.n} jogou no lixo ${o.unwanted.length === 1 ? 'um item' : `${o.unwanted.length} itens`} do combo que ele nunca pediu.`, `Order ${o.n}’s customer binned ${o.unwanted.length === 1 ? 'one item' : `${o.unwanted.length} items`} from the combo he never asked for.`),
                  L('Over-fetching: o endpoint devolve o recurso inteiro e o cliente descarta campos que não usa, gastando banda e processamento à toa.', 'Over-fetching: the endpoint returns the whole resource and the client discards fields it doesn’t use, wasting bandwidth and processing.'),
                  'warn',
                  12,
                );
                if (o.missingShake && !c.data.second) queueAgain(c);
                else finishVisit(c);
              }),
            );
            return;
          }
          if (o.missingShake && !c.data.second) queueAgain(c);
          else finishVisit(c);
        }),
      );
    };

    const kitchenLoop = (cook: Actor, g: number) => {
      cook.then(
        until(() => g === gen && (rail.tickets as Ticket[]).length > 0),
        go(headSpot),
        run(() => {
          if (g !== gen) return;
          const tk = (rail.tickets as Ticket[]).shift();
          cur = tk ? (orders.get(tk.n ?? 0) ?? null) : null;
          if (cur) cook.hold('ticket', COLORS.mustard, cur.code);
        }),
        until(() => {
          if (!cur || g !== gen) return true;
          const o = cur;
          const lookup = trainee && cook !== regular;
          const steps: Step[] = [wait(o.read, 'work')];
          if (lookup) {
            cook.think('❓', 1.2);
            steps.push(go(P(9.9, 2.3)), wait(1.4, 'count'), run(() => cook.think('💡', 0.8)), go(headSpot));
          }
          cook.now(
            ...steps,
            run(() => {
              cook.drop();
              if (lookup) {
                w.narrate(
                  'lookup',
                  L(`O novato não sabe o que significa “${o.code}”: largou a papeleta e foi conferir a tabela de códigos na parede.`, `The trainee doesn’t know what “${o.code}” means: he put the slip down and went to check the code table on the wall.`),
                  L('Mensagens Protobuf não se descrevem sozinhas: sem o mesmo arquivo .proto (o contrato), o binário é ilegível. Os dois lados precisam compartilhar e versionar o esquema.', 'Protobuf messages are not self-describing: without the same .proto file (the contract) the binary is unreadable. Both sides must share and version the schema.'),
                  'warn',
                  12,
                );
              }
            }),
            ...(o.burger
              ? [
                  go(grillSpot),
                  run(() => (grill.patties = [{ c: 0.3 }, null])),
                  until((dt) => {
                    const pt = (grill.patties as ({ c: number } | null)[])[0];
                    if (pt) pt.c += dt / 2.6;
                    if (w.chance(dt * 3)) w.puff('steam', P(7, 1.5), 1.1, 1);
                    return !pt || pt.c >= 0.95;
                  }, 'work'),
                  run(() => (grill.patties = [null, null])),
                ]
              : []),
            ...(o.shake ? [go(P(8.5, 2.35)), run(() => (shakeM.state = 'test')), wait(1.2, 'work'), run(() => (shakeM.state = 'ok'))] : []),
            go(P(5.5, 2.5)),
            run(() => {
              cur = null;
              readyTrays.push(o.n);
              collect(o);
            }),
            run(() => {
              if (g === gen) kitchenLoop(cook, g);
            }),
          );
          return false;
        }),
        run(() => {
          if (g === gen) kitchenLoop(cook, g);
        }),
      );
    };
    kitchenLoop(kc, gen);

    const spawn = (wants?: Wants) => {
      if (line.length >= 12 && !wants) return;
      const c = s.customer();
      c.data.wants = wants ?? randomWants();
      trips++;
      visitors++;
      if (mode === 'monte') {
        c.data.fill = w.between(2, 3);
        c.then(
          go(s.door, P(13.5, 7.85)),
          wait(0.4, 'work'),
          run(() => c.hold('clipboard')),
          go(P(12.6, 7.85)),
          run(() => line.join(c)),
          until(() => !!c.data.ordered),
        );
      } else c.then(go(s.door), run(() => line.join(c)), until(() => !!c.data.ordered));
      return c;
    };

    const takeOrder = (c: Actor) => {
      busy = true;
      const x = c.data.wants as Wants;
      const second = !!c.data.second;
      let talk = 0.9;
      let write = 0.5;
      let read = 0.35;
      let code = second ? 'MK' : `C${x.duplo ? 2 : 1}`;
      let say = second ? L('Um milkshake, por favor.', 'One milkshake, please.') : L(`Combo ${x.duplo ? 2 : 1}!`, `Combo ${x.duplo ? 2 : 1}!`);
      if (mode === 'monte') {
        talk = 0.4 + Math.max(0, c.data.fill ?? 0);
        write = 1.2;
        read = 1.0;
        code = '✓✓✓';
        say = L('Tá tudo marcado aqui.', 'It’s all ticked here.');
      } else if (mode === 'codigo') {
        talk = 1.2;
        write = 0.3;
        read = 0.15;
        code = codeOf(x);
        say = L(`${x.duplo ? 'Duplo' : 'Lanche'}${x.pickles ? '' : ' sem picles'}${x.fries ? ', fritas' : ''}${x.drink === 'shake' ? ', milkshake' : x.drink === 'soda' ? ', refri' : ''}.`, `${x.duplo ? 'Double' : 'Burger'}${x.pickles ? '' : ' no pickles'}${x.fries ? ', fries' : ''}${x.drink === 'shake' ? ', milkshake' : x.drink === 'soda' ? ', soda' : ''}.`);
      }
      cashier.now(
        run(() => {
          c.say(say, 1.6);
          if (mode === 'monte') c.pose = 'work';
        }),
        wait(talk, 'talk'),
        run(() => {
          c.pose = undefined;
          if (mode === 'monte') c.drop();
          cashier.hold(mode === 'monte' ? 'clipboard' : 'ticket', COLORS.mustard, mode === 'codigo' ? code : undefined);
        }),
        wait(write, 'work'),
        run(() => {
          const n = ++orderNo;
          const unwanted: string[] = [];
          if (mode === 'combo' && !second) {
            if (!x.pickles) unwanted.push('pickles');
            if (!x.fries) unwanted.push('fries');
            if (x.drink !== 'soda') unwanted.push('soda');
          }
          const o: FormatOrder = {
            n,
            c,
            burger: !second,
            shake: second || (mode !== 'combo' && x.drink === 'shake'),
            code,
            read,
            unwanted,
            missingShake: mode === 'combo' && !second && x.drink === 'shake',
          };
          orders.set(n, o);
          slipSum += write + read;
          slipCount++;
          (rail.tickets as Ticket[]).push({ n, color: mode === 'codigo' ? COLORS.navy : mode === 'monte' ? COLORS.lettuce : COLORS.red });
          rail.max = Math.max(6, (rail.tickets as Ticket[]).length);
          cashier.drop();
          c.data.ordered = true;
          c.hold('card', COLORS.mustard, String(n));
          line.leave(c);
          let k = waitSlots.findIndex((q) => q === null);
          if (k < 0) k = Math.floor(w.random() * waitSlots.length);
          waitSlots[k] = c;
          c.data.slot = k;
          c.now(go(P(11.8, AISLE), waitAt(k)));
          if (mode === 'codigo') {
            w.narrate(
              'code',
              L(`O caixa ouviu o pedido inteiro e escreveu só “${code}” na papeleta impressa. A cozinha bate o olho e já sabe o que fazer.`, `The cashier heard the whole order and wrote just “${code}” on the printed slip. The kitchen glances at it and knows exactly what to do.`),
              L('Entre serviços internos, gRPC troca mensagens binárias pequenas seguindo um contrato fixo: serializar e desserializar é muito mais rápido que texto livre.', 'Between internal services, gRPC exchanges small binary messages that follow a fixed contract: serialising and parsing is much faster than free text.'),
              'good',
              18,
            );
          } else if (mode === 'monte') {
            w.narrate(
              'form',
              L(`O formulário do pedido ${n} diz exatamente o que o cliente quer. Uma ida ao caixa só, mas o caixa e o chapeiro precisam ler cada folha com atenção.`, `Order ${n}’s form says exactly what the customer wants. A single trip to the till, but the cashier and the cook must read every sheet carefully.`),
              L('GraphQL: uma única consulta com a forma exata da resposta. O custo passa para o servidor, que precisa interpretar e resolver consultas diferentes a cada vez.', 'GraphQL: one query with the exact response shape. The cost moves to the server, which must parse and resolve a different query each time.'),
              'good',
              18,
            );
          }
          busy = false;
        }),
      );
    };

    w.narrate(
      'intro',
      mode === 'combo'
        ? L('Hoje só se pede por número de combo. Rápido de falar, mas cada combo vem sempre do mesmo jeito.', 'Today you can only order by combo number. Quick to say, but each combo always comes the same way.')
        : mode === 'monte'
          ? L('Hoje cada cliente pega um formulário na entrada e marca item por item o que quer.', 'Today every customer takes a form at the entrance and ticks item by item what he wants.')
          : L('Hoje o caixa traduz cada pedido para o código curto da casa, que só a equipe sabe ler.', 'Today the cashier translates each order into the short house code that only the staff can read.'),
      mode === 'combo'
        ? L('Endpoints REST com recursos de formato fixo.', 'REST endpoints with fixed-shape resources.')
        : mode === 'monte'
          ? L('Uma API GraphQL: o cliente escolhe os campos.', 'A GraphQL API: the client picks the fields.')
          : L('Comunicação interna via gRPC com contrato Protobuf.', 'Internal communication via gRPC with a Protobuf contract.'),
    );

    return {
      act(id) {
        if (id === 'picky') {
          const c = spawn({ duplo: false, pickles: false, fries: false, drink: 'shake' });
          if (c) c.think('🙋', 2);
          w.narrate(
            'picky',
            mode === 'combo'
              ? L('Chegou um cliente que quer só um lanche sem picles e um milkshake. No quadro de combos não existe essa opção.', 'A customer arrived who only wants a burger without pickles and a milkshake. There is no such option on the combo board.')
              : mode === 'monte'
                ? L('Chegou um cliente que quer só um lanche sem picles e um milkshake. Ele marca exatamente isso no formulário.', 'A customer arrived who only wants a burger without pickles and a milkshake. He ticks exactly that on the form.')
                : L('Chegou um cliente que quer só um lanche sem picles e um milkshake. Na papeleta isso vira “X1-PC+MK”.', 'A customer arrived who only wants a burger without pickles and a milkshake. On the slip it becomes “X1-PC+MK”.'),
            mode === 'combo'
              ? L('Com recursos fixos, o pedido sob medida custa dados descartados e requisições extras.', 'With fixed resources, a custom request costs discarded data and extra requests.')
              : mode === 'monte'
                ? L('A consulta declara os campos desejados e a resposta vem sob medida.', 'The query declares the wanted fields and the response comes tailor-made.')
                : L('O esquema Protobuf define cada campo com um número; a mensagem leva só o necessário.', 'The Protobuf schema numbers each field; the message carries only what is needed.'),
            'info',
            2,
          );
          return;
        }
        if (id === 'peek') {
          const c = w.actors.find((a) => a.role === 'customer' && a.data.slot !== undefined) ?? line.front;
          const o = [...orders.values()].pop();
          if (!c) return;
          c.say(L(`“${o?.code ?? 'X1-PC+MK'}”?! Isso é grego para mim!`, `“${o?.code ?? 'X1-PC+MK'}”?! That’s Greek to me!`), 2);
          c.think('🤨', 2);
          w.narrate(
            'peek',
            L('Um cliente espiou a papeleta e não entendeu nada: o código da casa foi feito para a equipe, não para quem está do lado de fora do balcão.', 'A customer peeked at the slip and understood nothing: the house code is made for the staff, not for whoever is outside the counter.'),
            L('Protobuf é binário e não legível por humanos; navegadores não falam gRPC nativamente. Por isso gRPC costuma ficar entre serviços internos, com REST ou GraphQL na borda.', 'Protobuf is binary and not human-readable; browsers don’t speak gRPC natively. That is why gRPC usually stays between internal services, with REST or GraphQL at the edge.'),
            'info',
            2,
          );
          return;
        }
        if (id === 'trainee') {
          if (trainee) return;
          trainee = true;
          gen++;
          if (cur) {
            (rail.tickets as Ticket[]).unshift({ n: cur.n, color: COLORS.navy });
            cur = null;
          }
          grill.patties = [null, null];
          shakeM.state = 'ok';
          regular.drop();
          regular.say(L('Vou fazer uma pausa, o novato assume!', 'Taking a break, the trainee takes over!'), 1.6);
          regular.now(go(P(12.6, 2.3)), wait(0.2));
          const t = staff(w, 'cook', P(s.right.x, s.walk));
          t.look = { ...t.look, hat: 'beanie', hatColor: COLORS.mustard };
          t.data.name = L('Chapeiro novato', 'Trainee cook');
          kc = t;
          const g = gen;
          t.then(go(s.door, P(13.5, 7.6), P(13.5, 2.4), grillSpot));
          kitchenLoop(t, g);
          w.narrate(
            'trainee',
            L('O chapeiro saiu para uma pausa e entrou um novato que ainda não decorou o código da casa.', 'The cook went on a break and a trainee who hasn’t memorised the house code took over.'),
            L('Um novo serviço consumidor só entende as mensagens se tiver o mesmo contrato .proto que o produtor.', 'A new consumer service only understands the messages if it has the same .proto contract as the producer.'),
            'warn',
            2,
          );
          regular.then(
            wait(20),
            run(() => {
              gen++;
              const back = gen;
              if (cur) {
                (rail.tickets as Ticket[]).unshift({ n: cur.n, color: COLORS.navy });
                cur = null;
              }
              grill.patties = [null, null];
              t.drop();
              t.leave(P(13.5, 2.4), P(13.5, 7.6), s.door, s.right);
              trainee = false;
              kc = regular;
              regular.then(go(grillSpot));
              kitchenLoop(regular, back);
            }),
          );
        }
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 0.6); n > 0; n--) spawn();
        if (!busy) {
          const c = line.frontReady();
          if (c) takeOrder(c);
        }
        reg.busy = busy;
        if (mode === 'monte') {
          for (const c of line.members) {
            if (c.data.fill > 0 && c.path.length === 0) {
              c.data.fill -= dt;
              c.pose = 'work';
              if (c.data.fill <= 0) c.pose = undefined;
            }
          }
        }
        trays.forEach((t, k) => {
          t.hidden = k >= readyTrays.length;
          const o = orders.get(readyTrays[k]);
          t.items = o ? (o.burger ? (mode === 'combo' ? ['burger', 'fries', 'cup'] : ['burger']) : ['shake']) : [];
        });
        if (line.length >= 7) {
          w.narrate(
            'line',
            L(`A fila do caixa tem ${line.length} pessoas.`, `The till line has ${line.length} people.`),
            mode === 'combo'
              ? L('Parte da fila é gente voltando pela segunda vez: requisições extras de under-fetching também ocupam o servidor.', 'Part of the line is people coming back a second time: extra under-fetching requests also load the server.')
              : mode === 'monte'
                ? L('Cada formulário diferente exige mais trabalho de leitura no servidor: flexibilidade tem custo de processamento.', 'Each different form needs more parsing work on the server: flexibility has a processing cost.')
                : L('Mesmo com mensagens rápidas entre serviços, a borda pública continua sendo o gargalo.', 'Even with fast messages between services, the public edge remains the bottleneck.'),
            'warn',
            25,
          );
        }
        void kc;
        const perVisitor = visitors ? Math.round((trips / visitors) * 100) / 100 : 1;
        w.stat('trips', L('Idas ao caixa por cliente', 'Trips to the till per customer'), perVisitor, perVisitor > 1.05 ? 'bad' : 'good');
        w.stat('waste', L('Itens jogados no lixo', 'Items thrown in the bin'), waste, waste ? 'bad' : 'good');
        w.stat('slip', L('Escrever + ler cada comanda (s)', 'Write + read each ticket (s)'), slipCount ? Math.round((slipSum / slipCount) * 100) / 100 : 0, mode === 'codigo' ? 'good' : mode === 'monte' ? 'warn' : undefined);
        w.stat('happy', L('Clientes atendidos', 'Customers served'), happy, 'good');
        w.stat('line', L('Fila do caixa', 'Till line'), line.length, line.length >= 7 ? 'warn' : undefined);
      },
    };
  },
};

export const COMANDAS_SCENARIOS: ScenarioDef[] = [trilho, mural, pregoVermelho, avisos, formatos];
