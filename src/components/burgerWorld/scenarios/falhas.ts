import type { Prop, ScenarioDef, Ticket, Vec } from '../engine/types';
import { L, P } from '../engine/types';
import { COLORS, counterRow, patience, shop, staff } from '../engine/kit';
import { Actor, go, Line, run, wait } from '../engine/world';
import type { Step } from '../engine/world';

const MELTED = '#e8d3c0';
const DESSERTS = ['#6b3d22', '#e8b931'];
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

// ------------------------------------------------------------------ circuit breaker
interface ShakeOrder {
  c: Actor;
  n: number;
  taken: boolean;
}

export const milkshake: ScenarioDef = {
  id: 'milkshake',
  group: 'cozinha',
  icon: '🥤',
  title: L('A máquina de milkshake no fundo da cozinha', 'The milkshake machine at the back of the kitchen'),
  simulators: ['circuit-breaker'],
  concepts: ['Circuit Breaker', 'Closed → Open → Half-Open', 'Failure threshold', 'Fallback', 'Fail fast', 'Cascading failure'],
  size: { w: 15, h: 11 },
  modes: [
    {
      id: 'sem-protecao',
      label: L('Sem proteção', 'No protection'),
      kitchen: L(
        'Cada garçom leva a comanda até a máquina de milkshake no fundo da cozinha e fica ali esperando o copo sair, aconteça o que acontecer.',
        'Each waiter takes the order to the milkshake machine at the back and stands there waiting for the cup, no matter what.',
      ),
      system: L(
        'Chamadas diretas a uma dependência sem disjuntor: se ela fica lenta ou falha, quem chama fica preso esperando e repetindo, e a falha se espalha.',
        'Direct calls to a dependency with no breaker: when it slows down or fails, callers stay stuck waiting and retrying, and the failure spreads.',
      ),
    },
    {
      id: 'com-placa',
      label: L('Placa de madeira do chefe', 'Chef’s wooden sign'),
      kitchen: L(
        'O chefe vigia a máquina e risca na lousa cada copo derretido. Com 3, pendura a placa “Máquina Esfriando” na entrada da estação e o caixa passa a entregar brownie ou pudim gelado na hora.',
        'The chef watches the machine and chalks every melted cup. At 3 he hangs the “Machine cooling” sign at the station entrance and the cashier hands out a chilled brownie or flan right away.',
      ),
      system: L(
        'Circuit Breaker: em Closed conta falhas; no limite abre (Open) e falha rápido com fallback; após o tempo de espera deixa passar uma única chamada de teste (Half-Open).',
        'Circuit Breaker: Closed counts failures; at the threshold it opens (Open) and fails fast with a fallback; after a cool-down it lets a single probe call through (Half-Open).',
      ),
    },
  ],
  actions: [
    { id: 'break', icon: '🔥', label: L('Quebrar Máquina de Milkshake', 'Break the Milkshake Machine') },
    { id: 'fix', icon: '🔧', label: L('Consertar a máquina', 'Fix the machine') },
  ],
  build(w, mode) {
    const guard = mode === 'com-placa';
    const s = shop(w, { room: { x: 1, y: 1, w: 13, d: 7 }, doorX: 7.5, sign: L('Lanchonete Dinamos', 'Dinamos Diner') });
    s.roomProp.zones = [{ x: 1, y: 1, w: 13, d: 3.4, floor: 'kitchen' }];
    s.roomProp.signX = 0.6;

    // back line: grill + fryer, then the milkshake station in the far corner
    counterRow(w, 2, 1, 6, 'x');
    w.add({ kind: 'griddle', x: 3, y: 1, patties: [{ c: 0.5 }, { c: 0.3 }] });
    w.add({ kind: 'fryer', x: 5, y: 1, busy: true });
    staff(w, 'cook', P(3.5, 2.4)).pose = 'work';
    w.add({ kind: 'chalk', x: 2.1, y: 1, face: 'x', z: 1.1, len: 1.8, h: 0.75, title: L('Cardápio', 'Menu'), lines: [L('Milkshake', 'Milkshake'), L('Brownie · Pudim', 'Brownie · Flan')] });
    w.add({ kind: 'crate', x: 8.6, y: 1.1, s: 0.55, color: '#5a5e66', label: L('Lixo', 'Bin') });
    counterRow(w, 10, 1, 4, 'x');
    const shake = w.add<Prop>({ kind: 'shake', x: 11, y: 1, z: 0.9, state: 'ok' });
    w.add({ kind: 'sign', x: 10.3, y: 1, z: 1.95, len: 1.7, text: L('Milkshakes', 'Milkshakes'), hang: false, color: '#e05d8a' });
    const tally = guard
      ? w.add<Prop>({ kind: 'chalk', x: 12.3, y: 1, face: 'x', z: 1.45, len: 1.6, h: 0.7, title: L('Derretidos', 'Melted'), lines: [] })
      : null;
    const glass = guard ? w.add<Prop>({ kind: 'hourglass', x: 13.2, y: 1.3, z: 0.9, p: 0 }) : null;
    const board = w.add<Prop>({
      kind: 'sign',
      x: 9.9,
      y: 1.8,
      face: 'y',
      len: 1.7,
      z: 1.1,
      h: 0.5,
      up: false,
      size: 8,
      text: L('Máquina Esfriando', 'Machine cooling'),
      color: '#8a5a33',
    });
    const COOL_TXT = L('Máquina Esfriando', 'Machine cooling');
    const TEST_TXT = L('Só 1 copo de teste', 'One test cup only');

    // front counter
    counterRow(w, 2, 4.4, 9, 'x', 'red');
    const reg = w.add<Prop>({ kind: 'register', x: 3, y: 4.4, z: 0.9 });
    w.add({ kind: 'sign', x: 2.8, y: 4.4, z: 1.75, len: 1.4, text: L('Caixa', 'Register') });
    const tray = w.add<Prop>({ kind: 'tray', x: 5, y: 4.4, z: 0.92, color: '#8a5a33', items: ['dessert', 'dessert', 'dessert'] });
    w.add({ kind: 'sign', x: 7.6, y: 4.4, z: 1.8, len: 1.8, text: L('Retirada', 'Pick-up') });
    const rail = w.add<Prop>({ kind: 'rail', x: 7.4, y: 4.4, w: 2.4, z: 1.5, max: 6, tickets: [] as Ticket[] });
    const cashier = staff(w, 'cashier', P(3.5, 3.95));
    w.add({ kind: 'table', x: 12, y: 5.2, items: ['shake'] });
    w.add({ kind: 'chair', x: 11.3, y: 5.2 });
    w.add({ kind: 'chair', x: 12.7, y: 5.2 });
    w.add({ kind: 'plant', x: 13.1, y: 7 });
    w.add({ kind: 'lamp', x: 6, y: 5.6 });

    const regLine = new Line([P(3.5, 5.9), P(3.5, 7.2), P(5, 7.4), P(6.4, 7.4)], 0.66);
    const pickLine = new Line([P(7.4, 5.9), P(10.6, 5.9), P(10.6, 7.3), P(12.5, 7.3)], 0.72);
    const stationLine = new Line([P(11.5, 2.45), P(11.5, 3.2), P(10.7, 3.6), P(9.4, 3.6), P(8.4, 3.6)], 0.7);
    const homes = [P(7.3, 3.9), P(8.1, 3.9), P(8.9, 3.9)];
    const waiters = homes.map((h) => {
      const a = staff(w, 'waiter', h);
      a.data.home = h;
      a.data.idle = true;
      return a;
    });
    const CHEF_HOME = P(13.4, 2.5);
    const SIGN_SPOT = P(10.4, 2.7);
    const chef = guard ? staff(w, 'chef', CHEF_HOME) : null;

    const orders: ShakeOrder[] = [];
    let orderNo = 0;
    let fault = false;
    let heat = 0;
    let stalled = false;
    let breaker: 'closed' | 'open' | 'half' = 'closed';
    let fails = 0;
    let coolT = 0;
    const COOL = 10;
    let pour: { a: Actor; t: number; dur: number; done: (ok: boolean) => void } | null = null;
    let regCur: Actor | null = null;
    let regT = 0;
    let trayT = 0;
    let delivered = 0;
    let fallbacks = 0;
    let melted = 0;
    let gaveUp = 0;
    let wasted = 0;

    const closedNow = () => !guard || breaker === 'closed';
    const counterSpot = (c: Actor) => P(clamp(c.x, 2.6, 10.5), 3.95);
    const removeOrder = (o: ShakeOrder) => {
      const i = orders.indexOf(o);
      if (i >= 0) orders.splice(i, 1);
    };
    const takeDessert = () => {
      trayT = 1.2;
    };

    const handoff = (a: Actor, o: ShakeOrder, kind: 'shake' | 'dessert') => {
      const c = o.c;
      const color = a.carry?.color;
      a.drop();
      removeOrder(o);
      if (!c.gone && !c.data.done && pickLine.has(c)) {
        pickLine.leave(c);
        c.data.done = true;
        c.drop().hold(kind, color);
        c.mood = 'happy';
        a.say(kind === 'shake' ? L('Seu milkshake!', 'Your milkshake!') : L('Brownie gelado, por conta da casa!', 'Chilled brownie, on the house!'), 1.4);
        s.out(c, [P(c.x, 6.7)]);
        if (kind === 'shake') delivered++;
        else fallbacks++;
      } else if (kind === 'shake') wasted++;
    };

    const finishTrip = (a: Actor) => {
      a.data.idle = true;
      a.data.order = undefined;
    };

    /** Waiter brings the order back: either a real shake or a dessert grabbed from the counter tray. */
    const bringBack = (a: Actor, o: ShakeOrder, kind: 'shake' | 'dessert', fromStation: boolean) => {
      const steps: Step[] = [];
      if (fromStation) steps.push(go(P(10.6, 3.6), P(9.3, 3.55)));
      if (kind === 'dessert') {
        steps.push(
          go(P(5.5, 3.95)),
          wait(0.5, 'work'),
          run(() => {
            a.hold('dessert', w.pick(DESSERTS));
            takeDessert();
          }),
        );
      }
      a.now(
        ...steps,
        run(() => a.walkTo(counterSpot(o.c))),
        run(() => handoff(a, o, kind)),
        go(a.data.home as Vec),
        run(() => finishTrip(a)),
      );
    };

    const atSign = (a: Actor, o: ShakeOrder) => {
      if (closedNow()) {
        stationLine.join(a);
        return;
      }
      a.say(L('Placa pendurada! Vou de sobremesa.', 'Sign is up! Dessert instead.'), 1.6);
      bringBack(a, o, 'dessert', false);
    };

    const startPour = (a: Actor, done: (ok: boolean) => void) => {
      pour = { a, t: 0, dur: fault ? 2.6 : 1.4, done };
      a.pose = 'work';
    };

    const trip = () => {
      breaker = 'open';
      coolT = 0;
      chef!.now(
        go(SIGN_SPOT),
        wait(0.6, 'hand'),
        run(() => {
          board.up = true;
          board.text = COOL_TXT;
          board.color = '#8a5a33';
        }),
        go(CHEF_HOME),
      );
      for (const a of [...stationLine.members]) {
        stationLine.leave(a);
        a.pose = undefined;
        a.say(L('Placa! Volto com sobremesa.', 'The sign! Back with dessert.'), 1.6);
        bringBack(a, a.data.order as ShakeOrder, 'dessert', true);
      }
      w.narrate(
        'open',
        L(
          'Terceiro copo derretido: o chefe pendurou a placa “Máquina Esfriando” na entrada da estação. Os garçons dão meia-volta e ninguém mais vai até a máquina.',
          'Third melted cup: the chef hung the “Machine cooling” sign at the station entrance. The waiters turn around and nobody walks to the machine anymore.',
        ),
        L(
          'Limite de falhas atingido: o circuito ABRE (Open). As chamadas falham imediatamente, sem tocar na dependência, que ganha tempo para se recuperar.',
          'Failure threshold reached: the circuit OPENS. Calls fail immediately without touching the dependency, which gets time to recover.',
        ),
        'warn',
        2,
      );
    };

    const testResult = (ok: boolean) => {
      const c = chef!;
      if (ok) {
        c.hold('shake');
        c.say(L('Saiu firme! Pode tirar a placa.', 'Nice and thick! Take the sign down.'), 1.8);
        c.now(
          wait(0.9, 'eat'),
          go(SIGN_SPOT),
          wait(0.5, 'hand'),
          run(() => {
            board.up = false;
            breaker = 'closed';
            fails = 0;
            tally!.lines = [];
            c.drop();
            w.narrate(
              'closed',
              L(
                'O copo de teste saiu firme: o chefe tirou a placa e os garçons voltaram a buscar milkshake na máquina.',
                'The test cup came out thick: the chef took the sign down and the waiters are back to fetching milkshakes.',
              ),
              L('Chamada de teste bem-sucedida: o circuito FECHA (Closed) e o tráfego normal volta para a dependência.', 'The probe call succeeded: the circuit CLOSES and normal traffic flows to the dependency again.'),
              'good',
              2,
            );
          }),
          go(CHEF_HOME),
        );
      } else {
        melted++;
        c.hold('cup', MELTED);
        c.say(L('Derreteu de novo!', 'Melted again!'), 1.6);
        c.now(
          wait(0.8),
          run(() => {
            c.drop();
            w.puff('drop', P(11.5, 2.2), 0.9, 4);
          }),
          go(SIGN_SPOT),
          wait(0.5, 'hand'),
          run(() => {
            board.text = COOL_TXT;
            board.color = '#8a5a33';
            breaker = 'open';
            coolT = 0;
            w.narrate(
              'half-fail',
              L(
                'O copo de teste derreteu: o chefe baixa a placa “Máquina Esfriando” de novo e vira a ampulheta outra vez.',
                'The test cup melted: the chef puts the “Machine cooling” sign back and flips the hourglass again.',
              ),
              L('A chamada de teste falhou: o circuito volta para Open e reinicia o tempo de espera.', 'The probe failed: the circuit goes back to Open and restarts the cool-down.'),
              'bad',
              2,
            );
          }),
          go(CHEF_HOME),
        );
      }
    };

    const halfOpen = () => {
      breaker = 'half';
      const c = chef!;
      c.now(
        go(SIGN_SPOT),
        wait(0.5, 'hand'),
        run(() => {
          board.text = TEST_TXT;
          board.color = '#a8822a';
          w.narrate(
            'half',
            L(
              'A ampulheta esvaziou. O chefe levanta a placa só para 1 único copo de teste, que ele mesmo vai tirar.',
              'The hourglass ran out. The chef lifts the sign for one single test cup, which he pours himself.',
            ),
            L('Half-Open: depois do tempo de espera, uma única chamada de teste passa para sondar a dependência; as demais continuam no fallback.', 'Half-Open: after the cool-down a single probe call goes through to test the dependency; everything else stays on the fallback.'),
            'info',
            2,
          );
        }),
        go(P(11.5, 2.45)),
        run(() => startPour(c, testResult)),
      );
    };

    const onCup = (a: Actor, ok: boolean) => {
      const o = a.data.order as ShakeOrder;
      if (ok) {
        stationLine.leave(a);
        a.hold('shake');
        if (guard) {
          fails = 0;
          tally!.lines = [];
        }
        bringBack(a, o, 'shake', true);
        return;
      }
      melted++;
      a.hold('cup', MELTED);
      a.say(L('Saiu derretido!', 'It came out melted!'), 1.2);
      a.now(
        wait(0.8),
        run(() => {
          a.drop();
          w.puff('drop', P(a.x, a.y - 0.3), 0.9, 4);
        }),
      );
      if (guard) {
        fails++;
        tally!.lines = [{ t: '|'.repeat(fails) + ` ${fails}/3`, c: fails >= 2 ? '#ff9a7a' : undefined }];
        if (fails >= 3) trip();
        else {
          w.narrate(
            'count',
            L(
              `Copo derretido! O chefe risca na lousa: ${fails} de 3. O garçom joga fora e tenta de novo.`,
              `Melted cup! The chef chalks it on the board: ${fails} of 3. The waiter tosses it and tries again.`,
            ),
            L('Estado Closed: as chamadas continuam passando, mas o disjuntor conta as falhas seguidas até o limite.', 'Closed state: calls still go through, but the breaker counts consecutive failures up to the threshold.'),
            'warn',
            3,
          );
        }
      } else {
        w.narrate(
          'melt',
          L(
            'Copo derretido! O garçom joga fora e pede de novo na mesma máquina quente, enquanto os outros garçons esperam atrás dele.',
            'Melted cup! The waiter tosses it and asks the same hot machine again, while the other waiters wait behind him.',
          ),
          L('Sem disjuntor, cada chamada vai até a dependência doente, espera e falha; quem chama repete e continua ocupado.', 'Without a breaker every call reaches the sick dependency, waits and fails; callers retry and stay busy.'),
          'warn',
          8,
        );
      }
    };

    const spawn = () => {
      const c = s.customer();
      c.then(go(s.door, s.inside), run(() => regLine.join(c)));
    };

    w.narrate(
      'intro',
      guard
        ? L(
            'Os garçons buscam milkshake na máquina do fundo. O chefe fica ao lado dela com uma lousa, uma ampulheta e uma placa de madeira guardada.',
            'Waiters fetch milkshakes from the machine at the back. The chef stands next to it with a chalkboard, an hourglass and a wooden sign put away.',
          )
        : L('Os garçons pegam a comanda no balcão, vão até a máquina de milkshake do fundo e voltam com o copo.', 'Waiters take the order at the counter, walk to the milkshake machine at the back and return with the cup.'),
      guard
        ? L('Disjuntor em Closed: as chamadas passam normalmente e as falhas são contadas.', 'Breaker Closed: calls go through normally and failures are counted.')
        : L('Cada garçom é uma thread/conexão; a máquina é uma dependência remota chamada de forma síncrona.', 'Each waiter is a thread/connection; the machine is a remote dependency called synchronously.'),
    );

    return {
      act(id) {
        if (id === 'break') {
          fault = true;
          w.narrate(
            'break',
            L('A máquina de milkshake começou a superaquecer e soltar fumaça: os copos saem demorados e derretidos.', 'The milkshake machine started overheating and smoking: cups come out slowly and melted.'),
            L('A dependência começou a falhar e a responder devagar: cada chamada agora custa mais tempo e termina em erro.', 'The dependency started failing and responding slowly: every call now takes longer and ends in an error.'),
            'bad',
            2,
          );
        }
        if (id === 'fix') {
          const wasStalled = stalled;
          fault = false;
          stalled = false;
          heat = 0;
          w.narrate(
            'fix',
            L(
              wasStalled ? 'O técnico trocou o motor travado. A máquina voltou a bater milkshake firme.' : 'O técnico ajustou a máquina: ela voltou a bater milkshake firme.',
              wasStalled ? 'The technician replaced the jammed motor. The machine makes thick shakes again.' : 'The technician adjusted the machine: it makes thick shakes again.',
            ),
            guard
              ? L('A dependência se recuperou, mas o disjuntor ainda não sabe: só a chamada de teste do Half-Open vai descobrir.', 'The dependency recovered, but the breaker doesn’t know yet: only the Half-Open probe will find out.')
              : L('A dependência voltou; as chamadas presas finalmente terminam, mas quem desistiu na espera já foi embora.', 'The dependency is back; stuck calls finally complete, but those who gave up waiting are already gone.'),
            'good',
            2,
          );
        }
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 0.8); n > 0; n--) spawn();

        // register: takes shake orders, or hands a chilled dessert while the station is closed
        reg.busy = !!regCur;
        if (!regCur) {
          const c = regLine.frontReady();
          if (c) {
            regCur = c;
            regT = 1.1;
            cashier.pose = 'work';
          }
        } else {
          regT -= dt;
          if (regT <= 0) {
            const c = regCur;
            regCur = null;
            cashier.pose = undefined;
            regLine.leave(c);
            c.data.waited = 0;
            c.mood = 'ok';
            if (!closedNow()) {
              c.data.done = true;
              c.hold('dessert', w.pick(DESSERTS));
              c.mood = 'happy';
              takeDessert();
              cashier.say(L('A máquina está esfriando: leva um brownie gelado?', 'The machine is cooling: how about a chilled brownie?'), 1.8);
              s.out(c, [P(c.x + 0.8, 6.4)]);
              fallbacks++;
              w.narrate(
                'fallback',
                L('Nenhuma espera: no próprio balcão o caixa entrega na hora um brownie ou pudim gelado já pronto.', 'No waiting at all: right at the counter the cashier hands over a ready chilled brownie or flan.'),
                L('Fallback com fail fast: com o circuito aberto, a resposta alternativa sai imediatamente, sem ocupar ninguém com a dependência doente.', 'Fallback with fail fast: while the circuit is open the alternative answer is immediate, tying nobody up on the sick dependency.'),
                'good',
                12,
              );
            } else {
              orderNo++;
              const o: ShakeOrder = { c, n: orderNo % 100, taken: false };
              orders.push(o);
              c.hold('ticket', COLORS.pink, String(o.n));
              pickLine.join(c);
            }
          }
        }

        // waiters pick up pending orders
        for (const a of waiters) {
          if (!a.data.idle) continue;
          const o = orders.find((x) => !x.taken);
          if (!o) break;
          o.taken = true;
          a.data.idle = false;
          a.data.order = o;
          if (!closedNow()) {
            bringBack(a, o, 'dessert', false);
            continue;
          }
          a.hold('ticket', COLORS.pink, String(o.n));
          a.now(go(P(a.x, 3.5), P(9.3, 3.55)), run(() => atSign(a, o)));
        }

        // the machine
        if (!pour && !stalled && closedNow()) {
          const f = stationLine.frontReady();
          if (f && !f.busy) startPour(f, (ok) => onCup(f, ok));
        }
        if (pour) {
          pour.t += dt;
          if (pour.t >= pour.dur) {
            const p = pour;
            pour = null;
            const ok = !fault;
            if (!ok) heat++;
            p.a.pose = undefined;
            p.done(ok);
          }
        } else if (stationLine.length === 0) heat = Math.max(0, heat - dt * 0.4);
        if (fault && !guard && heat >= 4 && !stalled) {
          stalled = true;
          pour = null;
          w.narrate(
            'stall',
            L(
              'O motor da máquina travou de vez. Os garçons continuam parados na frente dela, um atrás do outro, esperando o motor responder.',
              'The machine’s motor jammed for good. The waiters keep standing in front of it, one behind the other, waiting for the motor to respond.',
            ),
            L('Threads bloqueadas esperando uma dependência morta: o pool de quem chama se esgota e ninguém atende mais nada (falha em cascata).', 'Threads blocked on a dead dependency: the caller’s pool is exhausted and nothing else gets served (cascading failure).'),
            'bad',
            4,
          );
        }
        if (stalled && stationLine.length >= 3) {
          w.narrate(
            'stuck',
            L(
              `Fila inútil: ${stationLine.length} garçons parados na máquina quebrada e ${pickLine.length} clientes esperando no balcão de retirada sem ninguém para atendê-los.`,
              `Useless line: ${stationLine.length} waiters stuck at the broken machine and ${pickLine.length} customers waiting at pick-up with nobody to serve them.`,
            ),
            L('Todos os recursos de quem chama estão presos na dependência quebrada; até pedidos que não dependem dela ficariam sem atendimento.', 'All of the caller’s resources are stuck on the broken dependency; even work that doesn’t need it would go unserved.'),
            'bad',
            14,
          );
        }

        // breaker clock
        if (guard && breaker === 'open' && board.up) {
          coolT += dt;
          if (coolT >= COOL && chef && !chef.busy) halfOpen();
        }
        if (glass) glass.p = breaker === 'open' ? coolT / COOL : breaker === 'half' ? 1 : 0;

        // patience
        for (const c of [...pickLine.members]) {
          if (patience(w, c, 22, dt) && c.data.waited > 34) {
            pickLine.leave(c);
            c.data.done = true;
            c.drop();
            const o = orders.find((x) => x.c === c);
            if (o && !o.taken) removeOrder(o);
            s.out(c);
            gaveUp++;
            w.narrate(
              'gave-up',
              L('Um cliente cansou de esperar o milkshake no balcão de retirada e foi embora.', 'A customer got tired of waiting for a milkshake at pick-up and left.'),
              L('O usuário desistiu (timeout do cliente) enquanto a requisição estava presa na dependência.', 'The user gave up (client timeout) while the request was stuck on the dependency.'),
              'bad',
              10,
            );
          }
        }
        for (const c of [...regLine.members]) {
          if (c === regCur) continue;
          if (patience(w, c, 26, dt) && c.data.waited > 40) {
            regLine.leave(c);
            c.data.done = true;
            s.out(c);
            gaveUp++;
          }
        }

        // visuals
        shake.state = stalled ? 'broken' : guard && breaker === 'open' ? 'cooling' : guard && breaker === 'half' ? 'test' : fault ? 'hot' : 'ok';
        const smoke = stalled ? 6 : shake.state === 'hot' ? (pour ? 5 : 2) : shake.state === 'cooling' && fault ? 0.8 : 0;
        if (smoke && w.chance(dt * smoke)) w.puff('smoke', P(11.5, 1.4), 1.9, stalled ? 2 : 1);
        trayT = Math.max(0, trayT - dt);
        tray.items = trayT > 0 ? ['dessert', 'dessert'] : ['dessert', 'dessert', 'dessert'];
        rail.tickets = orders.filter((o) => !o.taken).slice(0, 6).map((o) => ({ n: o.n, color: COLORS.pink }));
        for (const a of stationLine.members) if (stalled && w.chance(dt * 0.25)) a.think(w.pick(['⌛', '😩', '🔧']), 1.6);

        w.stat('delivered', L('Milkshakes entregues', 'Milkshakes delivered'), delivered, 'good');
        if (guard) w.stat('fallback', L('Brownies e pudins no lugar', 'Brownies and flans instead'), fallbacks, fallbacks ? 'warn' : undefined);
        w.stat('melted', L('Copos derretidos', 'Melted cups'), melted, melted ? 'bad' : undefined);
        w.stat('stuck', L('Garçons parados na máquina', 'Waiters stuck at the machine'), stationLine.length, stationLine.length >= 2 && (stalled || fault) ? 'bad' : undefined);
        w.stat('gave', L('Desistiram', 'Gave up'), gaveUp, gaveUp ? 'bad' : undefined);
        if (guard) w.stat('board', L('Placa da estação', 'Station sign'), breaker === 'closed' ? '—' : breaker === 'open' ? '🪧 ⏳' : '🧪', breaker === 'closed' ? 'good' : 'warn');
        void wasted;
      },
    };
  },
};

// ------------------------------------------------------------------ retries / backoff / jitter
interface Caller {
  i: number;
  name: L;
  cook: Actor;
  spot: Vec;
  basket: Prop;
  phone: Prop;
  glass: Prop;
  die: Prop;
  buns: number;
  state: 'work' | 'ring' | 'busy' | 'wait' | 'talk' | 'pending' | 'fetch';
  fails: number;
  t: number;
  waitDur: number;
  tries: number;
  workUntil: number;
}

export const telefonePadaria: ScenarioDef = {
  id: 'telefone-padaria',
  group: 'cozinha',
  icon: '☎️',
  title: L('O telefone da padaria vizinha', 'The phone line to the bakery next door'),
  simulators: ['retries'],
  concepts: ['Retry', 'Retry storm', 'Exponential backoff', 'Jitter', 'Thundering herd', 'Metastable failure'],
  size: { w: 16, h: 11 },
  modes: [
    {
      id: 'rediscagem',
      label: L('Rediscar na hora', 'Redial right away'),
      kitchen: L(
        'Cada estação tem um ramal na parede. Deu ocupado ou ninguém atendeu? Desliga e liga de novo no mesmo instante, quantas vezes for preciso.',
        'Each station has a wall extension. Busy or no answer? Hang up and dial again that very instant, as many times as it takes.',
      ),
      system: L(
        'Retry imediato, sem espera: cada falha vira uma nova chamada instantânea. Com o serviço sobrecarregado, as retentativas multiplicam a carga (retry storm).',
        'Immediate retry with no delay: every failure turns into a new call right away. With the service overloaded, retries multiply the load (retry storm).',
      ),
    },
    {
      id: 'espera-crescente',
      label: L('Ampulheta que dobra', 'Doubling hourglass'),
      kitchen: L(
        'Ao lado de cada ramal há uma ampulheta. A cada falha o cozinheiro espera mais antes de ligar de novo: 1, 2, 4, 8 segundos.',
        'Next to each extension there is an hourglass. After each failure the cook waits longer before calling again: 1, 2, 4, 8 seconds.',
      ),
      system: L(
        'Exponential backoff: o intervalo entre tentativas dobra a cada falha, aliviando o serviço. Mas clientes que falharam juntos continuam sincronizados.',
        'Exponential backoff: the delay between attempts doubles after each failure, relieving the service. But clients that failed together stay in sync.',
      ),
    },
    {
      id: 'espera-sorteada',
      label: L('Ampulheta e dado', 'Hourglass and die'),
      kitchen: L(
        'Além da ampulheta que dobra, cada cozinheiro joga um dado e soma uns segundos a mais. Cada um acaba ligando num momento diferente.',
        'Besides the doubling hourglass, each cook rolls a die and adds a few extra seconds. Everyone ends up calling at a different moment.',
      ),
      system: L(
        'Backoff com jitter: um atraso aleatório desfaz a sincronia entre clientes e espalha as retentativas no tempo.',
        'Backoff with jitter: a random delay breaks the sync between clients and spreads retries over time.',
      ),
    },
  ],
  actions: [{ id: 'overload', icon: '🥖', label: L('Padaria fica sobrecarregada', 'The bakery gets overloaded') }],
  build(w, mode) {
    const s = shop(w, { room: { x: 1, y: 1, w: 9, d: 7 }, doorX: 5.5, sign: L('Dinamos Burger', 'Dinamos Burger') });
    s.roomProp.zones = [{ x: 1, y: 1, w: 9, d: 3.6, floor: 'kitchen' }];
    // the bakery next door, separated by a brick wall with a bread hatch
    w.add({ kind: 'room', x: 10, y: 1, w: 6, d: 7, floor: 'wood', walls: 'n', wall: '#f1e4c9', sign: L('Padaria Trigo Bom', 'Good Wheat Bakery'), windows: [], lights: true });
    w.add({ kind: 'floorMark', x: 12.6, y: 7.4, w: 1, d: 0.6, style: 'mat' });
    counterRow(w, 10, 1, 2, 'y', 'brick', 1.2);
    counterRow(w, 10, 3, 1, 'y', 'wood', 0.95);
    counterRow(w, 10, 4, 4, 'y', 'brick', 0.7);
    const hatch = w.add<Prop>({ kind: 'basket', x: 10, y: 3, z: 0.95, items: 0, item: 'bread', color: '#b98a55' });
    const oven = w.add<Prop>({ kind: 'oven', x: 14, y: 1, w: 2, d: 1, loaves: 2 });
    const bakeryPhone = w.add<Prop>({ kind: 'phone', x: 12.3, y: 1, face: 'x', z: 1.35, color: '#3f7cc4', ring: false });
    w.add({ kind: 'wire', x: 9.8, y: 1, z: 2.25, x2: 12.46, y2: 1, z2: 1.75 });
    const orderBoard = w.add<Prop>({ kind: 'chalk', x: 12.9, y: 1, face: 'x', z: 1.15, len: 2.6, h: 0.75, title: L('Encomendas', 'Orders'), lines: [] });
    counterRow(w, 12, 4, 3, 'x', 'wood');
    w.add({ kind: 'basket', x: 13, y: 4, z: 0.9, items: 3, item: 'bread', color: '#c99464' });
    w.add({ kind: 'shelf', x: 11.2, y: 5.9, w: 1.5, d: 1, items: [{ color: '#d6a05a' }, { color: '#c98d56' }, { color: '#d6a05a' }, { color: '#e2b673' }] });
    const party = [
      w.add<Prop>({ kind: 'crate', x: 14.2, y: 5.7, s: 0.6, color: '#c9a36a', label: L('Festa', 'Party'), hidden: true }),
      w.add<Prop>({ kind: 'crate', x: 14.9, y: 5.7, s: 0.6, color: '#c9a36a', hidden: true }),
      w.add<Prop>({ kind: 'crate', x: 14.55, y: 6.4, s: 0.6, color: '#b98a55', hidden: true }),
    ];
    const BAKER_HOME = P(13.5, 3.55);
    const PHONE_SPOT = P(12.45, 1.75);
    const baker = staff(w, 'baker', BAKER_HOME, 2.4);
    baker.data.name = L('Padeira (uma só linha de telefone)', 'Baker (a single phone line)');

    // burger kitchen: four stations, each with its own wall extension and bun basket
    counterRow(w, 2, 1, 8, 'x');
    const names = [L('Chapa 1', 'Grill 1'), L('Chapa 2', 'Grill 2'), L('Montagem 1', 'Assembly 1'), L('Montagem 2', 'Assembly 2')];
    const startBuns = [6, 4, 5, 3];
    const stations: Caller[] = [2, 4, 6, 8].map((tx, i) => {
      if (i < 2) w.add({ kind: 'griddle', x: tx, y: 1, patties: [{ c: 0.4 }] });
      else w.add({ kind: 'board', x: tx, y: 1, z: 0.9 });
      const spot = P(tx + 1, 2.4);
      const cook = staff(w, i < 2 ? 'cook' : 'fryer', spot);
      cook.data.name = names[i];
      return {
        i,
        name: names[i],
        cook,
        spot,
        basket: w.add<Prop>({ kind: 'basket', x: tx + 1, y: 1, z: 0.9, items: startBuns[i], item: 'bread', color: '#b98a55' }),
        phone: w.add<Prop>({ kind: 'phone', x: tx + 0.85, y: 1, face: 'x', z: 1.4 }),
        glass: w.add<Prop>({ kind: 'hourglass', x: tx + 0.5, y: 1.45, z: 0.92, p: 0, hidden: true }),
        die: w.add<Prop>({ kind: 'emoji', x: tx + 0.9, y: 1.3, z: 1.05, e: '🎲', size: 9, hidden: true }),
        buns: startBuns[i],
        state: 'work',
        fails: 0,
        t: 0,
        waitDur: 0,
        tries: 0,
        workUntil: 0,
      };
    });
    counterRow(w, 2, 4.6, 7, 'x', 'red');
    const reg = w.add<Prop>({ kind: 'register', x: 3, y: 4.6, z: 0.9 });
    w.add({ kind: 'sign', x: 2.8, y: 4.6, z: 1.75, len: 1.4, text: L('Caixa', 'Register') });
    const noBread = w.add<Prop>({ kind: 'sign', x: 5.2, y: 4.6, z: 1.7, len: 2, up: false, color: '#c8433b', text: L('Sem pão, aguarde', 'Out of buns, please wait') });
    const cashier = staff(w, 'cashier', P(3.5, 4.15));
    w.add({ kind: 'plant', x: 8.6, y: 6.8 });
    w.add({ kind: 'table', x: 7.2, y: 5.8, items: ['burger'] });
    const regLine = new Line([P(3.5, 6.1), P(3.5, 7.3), P(5, 7.4), P(6.6, 7.4)], 0.66);

    const PATIENCE = 2.6;
    const line = { caller: null as Caller | null, ringT: 0, talking: false };
    let stress = 0;
    let wasOverloaded = false;
    let bState: 'knead' | 'toPhone' | 'talk' | 'back' | 'bake' = 'knead';
    let talkT = 0;
    const bakeQueue: number[] = [];
    const deliveries: number[] = [];
    const busyAt: { t: number; i: number }[] = [];
    let unanswered = 0;
    let tries = 0;
    let busyN = 0;
    let answered = 0;
    let wastedTrips = 0;
    let served = 0;
    let gaveUp = 0;
    let regCur: Actor | null = null;
    let regT = 0;

    const reaction = () => 0.7 + 3.4 * stress;
    const ringing = () => !!line.caller && !line.talking;
    const refreshBoard = () => {
      const lines: { t: L; c?: string }[] = [];
      if (stress > 0.3) lines.push({ t: L('Festa: 300 pães!', 'Party: 300 rolls!'), c: '#ff9a7a' });
      for (const i of bakeQueue) lines.push({ t: stations[i].name });
      for (const i of deliveries) lines.push({ t: L(`${stations[i].name.pt} ✓ na janela`, `${stations[i].name.en} ✓ at hatch`), c: '#9fe0a0' });
      orderBoard.lines = lines.slice(0, 5);
    };

    const attempt = (st: Caller) => {
      st.tries++;
      tries++;
      st.phone.offHook = true;
      st.cook.hold('phone');
      st.glass.hidden = true;
      st.die.hidden = true;
      st.t = 0;
      if (!line.caller) {
        line.caller = st;
        line.ringT = 0;
        st.state = 'ring';
        stress = Math.min(1, stress + 0.05);
        if (st.tries === 1) st.cook.say(L('Vou pedir pão à padaria.', 'I’ll order buns from the bakery.'), 1.4);
      } else {
        st.state = 'busy';
        busyN++;
        st.cook.say(L('Ocupado…', 'Busy…'), 0.9);
        busyAt.push({ t: w.t, i: st.i });
        const recent = new Set(busyAt.filter((b) => w.t - b.t < 0.7).map((b) => b.i));
        if (mode === 'espera-crescente' && recent.size >= 2) {
          w.narrate(
            'waves',
            L(
              `${recent.size + 1} ramais ligaram no mesmo segundo de novo: como todos começaram juntos, as ampulhetas viram juntas e as ligações batem umas nas outras em ondas.`,
              `${recent.size + 1} extensions dialed in the same second again: since they all started together, their hourglasses flip together and the calls collide in waves.`,
            ),
            L('Backoff sem jitter mantém os clientes sincronizados: as retentativas chegam em rajadas (thundering herd) e colidem de novo.', 'Backoff without jitter keeps clients in lockstep: retries arrive in bursts (thundering herd) and collide again.'),
            'warn',
            12,
          );
        }
      }
    };

    const hangUp = (st: Caller) => {
      st.phone.offHook = false;
      st.cook.drop();
      st.fails++;
      const base = Math.min(8, 2 ** (st.fails - 1));
      let d = 0.35;
      if (mode === 'espera-crescente') d = base;
      if (mode === 'espera-sorteada') {
        const extra = Math.round(w.between(0, base) * 10) / 10;
        d = base + extra;
        st.die.hidden = false;
        st.cook.think('🎲', 1.2);
        w.narrate(
          'jitter',
          L(
            `${st.name.pt} virou a ampulheta de ${base} s e jogou o dado: mais ${extra.toFixed(1)} s antes de ligar de novo.`,
            `${st.name.en} flipped the ${base} s hourglass and rolled the die: ${extra.toFixed(1)} s more before calling again.`,
          ),
          L('Jitter: cada cliente soma um atraso aleatório ao backoff, então as retentativas não chegam todas juntas.', 'Jitter: each client adds a random delay to its backoff, so retries don’t all land together.'),
          'info',
          9,
        );
      } else if (mode === 'espera-crescente') {
        w.narrate(
          'backoff',
          L(`${st.name.pt} não conseguiu e virou a ampulheta de ${d} s antes de ligar de novo.`, `${st.name.en} didn’t get through and flipped the ${d} s hourglass before calling again.`),
          L(`Exponential backoff: a ${st.fails}ª falha espera ${d} s (1, 2, 4, 8…), dando fôlego ao serviço.`, `Exponential backoff: failure #${st.fails} waits ${d} s (1, 2, 4, 8…), giving the service room to breathe.`),
          'info',
          9,
        );
      } else {
        w.narrate(
          'redial',
          L('Não deu: o cozinheiro bate o gancho e já disca de novo, sem esperar nada.', 'No luck: the cook slams the hook and dials again right away, without waiting at all.'),
          L('Retry imediato: a falha volta para o serviço na hora, como carga extra.', 'Immediate retry: the failure goes straight back to the service as extra load.'),
          'warn',
          12,
        );
      }
      st.state = 'wait';
      st.t = 0;
      st.waitDur = d;
      st.glass.hidden = mode === 'rediscagem';
      st.glass.p = 0;
    };

    const finishCall = (st: Caller) => {
      st.phone.offHook = false;
      st.cook.drop();
      st.state = 'pending';
      w.narrate(
        'answered',
        L(
          `A padeira atendeu ${st.name.pt}${st.tries > 1 ? ` na ${st.tries}ª tentativa` : ''} e anotou um saco de pão na lousa.`,
          `The baker answered ${st.name.en}${st.tries > 1 ? ` on attempt #${st.tries}` : ''} and chalked a bag of buns on the board.`,
        ),
        L(
          mode === 'espera-sorteada' ? 'Com as tentativas espalhadas, a linha fica livre entre chamadas e o serviço consegue completar requisições.' : 'Requisição concluída: o serviço tinha folga para atender quando a chamada chegou.',
          mode === 'espera-sorteada' ? 'With retries spread out, the line is free between calls and the service can complete requests.' : 'Request completed: the service had headroom when the call arrived.',
        ),
        'good',
        mode === 'espera-sorteada' ? 10 : 14,
      );
      st.fails = 0;
      st.tries = 0;
      bakeQueue.push(st.i);
      answered++;
      unanswered = 0;
      line.caller = null;
      line.talking = false;
      refreshBoard();
    };

    const spawn = () => {
      const c = s.customer();
      c.then(go(s.door, s.inside), run(() => regLine.join(c)));
    };

    w.narrate(
      'intro',
      L(
        'Cada estação da cozinha tem um ramal na parede para pedir pão à padaria do lado. A padaria tem uma única linha e uma única padeira.',
        'Each kitchen station has a wall extension to order buns from the bakery next door. The bakery has a single line and a single baker.',
      ),
      L('Vários clientes (os ramais) chamam o mesmo serviço remoto (a padaria), que só atende uma chamada por vez.', 'Several clients (the extensions) call the same remote service (the bakery), which handles one call at a time.'),
    );

    return {
      act(id) {
        if (id !== 'overload') return;
        stress = 1;
        wasOverloaded = true;
        party.forEach((p) => (p.hidden = false));
        for (const st of stations) {
          if (st.state === 'work') {
            st.buns = Math.min(st.buns, 1);
            st.basket.items = st.buns;
          }
        }
        refreshBoard();
        w.narrate(
          'overload',
          L(
            'A padaria recebeu uma encomenda enorme para uma festa e a entrega da manhã atrasou: os cestos de pão das quatro estações acabaram juntos e todo mundo correu para o telefone.',
            'The bakery got a huge party order and the morning delivery is late: all four stations ran out of buns together and everyone rushed to the phone.',
          ),
          L('O serviço ficou lento (sobrecarga) e todos os clientes falham ao mesmo tempo: o cenário clássico para uma tempestade de retentativas.', 'The service slowed down (overload) and all clients fail at the same time: the classic setup for a retry storm.'),
          'bad',
          2,
        );
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 0.9); n > 0; n--) spawn();

        // callers
        for (const st of stations) {
          st.t += dt;
          if (st.state === 'work' && st.buns <= 1 && w.t >= st.workUntil) attempt(st);
          else if (st.state === 'busy' && st.t >= 0.5) hangUp(st);
          else if (st.state === 'ring' && line.caller === st && !line.talking && line.ringT >= PATIENCE) {
            line.caller = null;
            unanswered++;
            st.cook.say(L('Ninguém atende!', 'Nobody answers!'), 1);
            hangUp(st);
          } else if (st.state === 'wait') {
            st.glass.p = st.t / st.waitDur;
            if (st.t > 1.2) st.die.hidden = true;
            if (st.t >= st.waitDur) attempt(st);
          } else if (st.state === 'pending' && deliveries.includes(st.i)) {
            st.state = 'fetch';
            const sx = st.spot.x;
            st.cook.now(
              go(P(sx, 3.2), P(9.55, 3.2), P(9.55, 3.5)),
              run(() => {
                deliveries.splice(deliveries.indexOf(st.i), 1);
                hatch.items = deliveries.length;
                st.cook.hold('bread');
                refreshBoard();
              }),
              go(P(9.55, 3.2), P(sx, 3.2), st.spot),
              run(() => {
                st.cook.drop();
                st.buns = 6;
                st.basket.items = 6;
                st.state = 'work';
              }),
            );
          }
          const onPhone = st.state === 'ring' || st.state === 'busy' || st.state === 'talk';
          st.cook.pose = onPhone ? 'talk' : st.state === 'fetch' ? undefined : w.t < st.workUntil ? 'work' : undefined;
          if (onPhone && st.state === 'ring' && w.chance(dt * 0.5)) st.cook.think('☎️', 1);
        }
        if (mode === 'rediscagem' && unanswered >= 4 && stress > 0.8) {
          w.narrate(
            'storm',
            L(
              'O telefone da padaria não para de tocar, mas cada ramal desliga antes de a padeira limpar a farinha das mãos e chegar ao aparelho. Ela não atende ninguém e nem consegue terminar a fornada.',
              'The bakery phone never stops ringing, but each extension hangs up before the baker can wipe the flour off her hands and reach it. She answers nobody and can’t even finish her batch.',
            ),
            L(
              'Retry storm: as retentativas mantêm o serviço permanentemente sobrecarregado, ele gasta capacidade com chamadas que já foram abandonadas e nunca se recupera (falha metaestável).',
              'Retry storm: retries keep the service permanently overloaded; it burns capacity on calls that were already abandoned and never recovers (metastable failure).',
            ),
            'bad',
            14,
          );
        }

        // the bakery line and the baker
        if (ringing()) line.ringT += dt;
        else stress = Math.max(0, stress - dt * 0.06);
        bakeryPhone.ring = ringing();
        if (bState === 'knead' && ringing() && line.ringT >= reaction()) {
          bState = 'toPhone';
          baker.pose = undefined;
          baker.now(go(PHONE_SPOT));
        }
        if (bState === 'toPhone' && !baker.busy) {
          if (ringing()) {
            const st = line.caller!;
            line.talking = true;
            st.state = 'talk';
            bState = 'talk';
            talkT = 0;
            bakeryPhone.offHook = true;
            baker.hold('phone');
            baker.pose = 'talk';
            baker.say(L('Padaria, pois não?', 'Bakery, how can I help?'), 1.2);
            st.cook.say(L('Manda um saco de pão, por favor!', 'Send a bag of buns, please!'), 1.4);
          } else {
            wastedTrips++;
            stress = Math.min(1, stress + 0.04);
            baker.say(L('Alô? … Desligaram!', 'Hello? … They hung up!'), 1.4);
            bState = 'back';
            baker.now(wait(0.6, 'talk'), go(BAKER_HOME), run(() => (bState = 'knead')));
            w.narrate(
              'wasted',
              L('A padeira largou a massa e correu até o telefone… mas desligaram antes de ela atender.', 'The baker dropped the dough and ran to the phone… but they hung up before she answered.'),
              L('Trabalho desperdiçado: o servidor processa chamadas cujo cliente já desistiu, porque o prazo do cliente é menor que o tempo de resposta.', 'Wasted work: the server handles calls whose client already gave up, because the client deadline is shorter than the response time.'),
              'warn',
              12,
            );
          }
        }
        if (bState === 'talk') {
          talkT += dt;
          if (talkT >= 1.6 && line.caller) {
            finishCall(line.caller);
            bakeryPhone.offHook = false;
            baker.drop();
            baker.pose = undefined;
            bState = 'back';
            baker.now(go(BAKER_HOME), run(() => (bState = 'knead')));
          }
        }
        if (bState === 'knead' && bakeQueue.length && !ringing()) {
          bState = 'bake';
          const i = bakeQueue.shift()!;
          baker.pose = undefined;
          baker.now(
            go(P(15, 2.4)),
            wait(1 + 2 * stress, 'work'),
            run(() => {
              oven.loaves = 4;
              baker.hold('bag');
            }),
            go(P(11.45, 3.5)),
            run(() => {
              baker.drop();
              deliveries.push(i);
              hatch.items = deliveries.length;
              oven.loaves = 2;
              refreshBoard();
            }),
            go(BAKER_HOME),
            run(() => (bState = 'knead')),
          );
        }
        if (bState === 'knead' && !baker.busy) {
          baker.pose = 'work';
          if (w.chance(dt * (1 + stress * 3))) w.puff('chalk', P(13.5, 4.3), 1.0, 2);
          if (stress > 0.6 && w.chance(dt * 0.3)) baker.think(w.pick(['😰', '🥖', '☎️']), 1.4);
        }
        if (wasOverloaded && stress < 0.2) {
          wasOverloaded = false;
          party.forEach((p) => (p.hidden = true));
          refreshBoard();
          w.narrate(
            'recovered',
            L('A encomenda da festa saiu e o telefone deu uma trégua: a padaria voltou ao ritmo normal.', 'The party order is out and the phone gave her a break: the bakery is back to its normal pace.'),
            L('Com a carga de retentativas sob controle, o serviço drena a sobrecarga e se recupera.', 'With the retry load under control, the service drains its backlog and recovers.'),
            'good',
            4,
          );
        }

        // register: each burger uses a bun from a station whose cook is free
        reg.busy = !!regCur;
        const avail = stations.filter((st) => st.buns > 0 && (st.state === 'work' || st.state === 'wait' || st.state === 'pending'));
        noBread.up = avail.length === 0;
        if (!regCur) {
          const c = regLine.frontReady();
          if (c) {
            if (avail.length) {
              regCur = c;
              regT = 1.3;
              cashier.pose = 'work';
              const st = avail.reduce((a, b) => (b.buns > a.buns ? b : a));
              st.buns--;
              st.basket.items = st.buns;
              st.workUntil = w.t + 1.2;
              if (w.chance(0.5)) w.puff('steam', P(st.spot.x - 0.5, 1.5), 1.1, 2);
            } else if (!c.data.told) {
              c.data.told = true;
              cashier.say(L('Acabou o pão, só um instante!', 'We’re out of buns, just a moment!'), 1.8);
              w.narrate(
                'no-bread',
                L('Nenhuma estação tem pão livre: os cozinheiros estão sem pão ou presos no telefone. O cliente espera no caixa.', 'No station has a free bun: cooks are out of buns or stuck on the phone. The customer waits at the register.'),
                L('A falha da dependência chega ao usuário final, e os próprios clientes que retentam ficam ocupados em vez de trabalhar.', 'The dependency failure reaches the end user, and the retrying clients themselves stay busy instead of working.'),
                'warn',
                12,
              );
            }
          }
        } else {
          regT -= dt;
          if (regT <= 0) {
            const c = regCur;
            regCur = null;
            cashier.pose = undefined;
            regLine.leave(c);
            c.data.done = true;
            c.hold('bag');
            c.mood = c.mood === 'angry' ? 'angry' : 'happy';
            s.out(c, [P(c.x + 0.8, 6.6)]);
            served++;
          }
        }
        for (const c of [...regLine.members]) {
          if (c === regCur) continue;
          if (patience(w, c, 24, dt) && c.data.waited > 36) {
            regLine.leave(c);
            c.data.done = true;
            s.out(c);
            gaveUp++;
          }
        }

        w.stat('tries', L('Ligações feitas', 'Calls dialed'), tries);
        w.stat('busy', L('Deu ocupado', 'Busy signals'), busyN, busyN > 10 ? 'warn' : undefined);
        w.stat('answered', L('Encomendas anotadas', 'Orders taken'), answered, 'good');
        w.stat('wasted', L('Corridas à toa da padeira', 'Baker’s wasted trips'), wastedTrips, wastedTrips ? 'bad' : undefined);
        w.stat('stress', L('Aperto na padaria', 'Bakery strain'), `${Math.round(stress * 100)}%`, stress > 0.6 ? 'bad' : stress > 0.25 ? 'warn' : 'good');
        w.stat('served', L('Clientes atendidos', 'Customers served'), served, 'good');
        w.stat('gave', L('Desistiram', 'Gave up'), gaveUp, gaveUp ? 'bad' : undefined);
        if (busyAt.length > 30) busyAt.splice(0, busyAt.length - 30);
      },
    };
  },
};

// ------------------------------------------------------------------ timeout
interface Charge {
  /** Whether the bank actually took the money (unknown to the cashier while the signal is down). */
  charged: boolean | null;
  hung: boolean;
}

export const maquininha: ScenarioDef = {
  id: 'maquininha',
  group: 'cozinha',
  icon: '💳',
  title: L('A maquininha de cartão sem sinal', 'The card machine that loses signal'),
  simulators: ['timeout'],
  concepts: ['Timeout', 'Deadline', 'Unknown outcome', 'Double charge', 'Idempotency / reconciliation', 'Resource blocking'],
  size: { w: 14, h: 10 },
  modes: [
    {
      id: 'sem-prazo',
      label: L('Esperar o “processando…”', 'Wait for “processing…”'),
      kitchen: L(
        'O caixa passa o cartão e fica olhando a maquininha até ela responder, o tempo que for. Se der erro, passa o cartão de novo.',
        'The cashier swipes the card and watches the machine until it answers, however long it takes. If it errors, he swipes again.',
      ),
      system: L(
        'Chamada sem timeout: o recurso (o caixa) fica bloqueado enquanto a dependência não responde, e um erro ambíguo leva a retentar às cegas.',
        'A call with no timeout: the resource (the cashier) stays blocked while the dependency doesn’t answer, and an ambiguous error leads to blind retries.',
      ),
    },
    {
      id: 'com-prazo',
      label: L('Ampulheta e caderno de canhotos', 'Hourglass and slip book'),
      kitchen: L(
        'Ao passar o cartão o caixa vira uma ampulheta de 5 segundos. Se a areia acabar, ele cancela, pede ao cliente que aguarde ao lado e só cobra de novo depois de conferir o caderno de canhotos.',
        'When swiping the card the cashier flips a 5-second hourglass. If the sand runs out he cancels, asks the customer to wait aside, and only charges again after checking the slip book.',
      ),
      system: L(
        'Timeout: limita quanto tempo se espera pela dependência e libera o recurso. Como o resultado fica incerto, consulta-se o estado antes de retentar.',
        'Timeout: caps how long we wait on the dependency and frees the resource. Since the outcome is uncertain, check the state before retrying.',
      ),
    },
  ],
  actions: [{ id: 'drop', icon: '📶', label: L('Sinal da maquininha cai', 'Card machine loses signal') }],
  build(w, mode) {
    const guard = mode === 'com-prazo';
    const s = shop(w, { room: { x: 1, y: 1, w: 12, d: 6 }, doorX: 8.5, sign: L('Dinamos Burger', 'Dinamos Burger') });
    s.roomProp.zones = [{ x: 1, y: 1, w: 12, d: 2.4, floor: 'kitchen' }];
    s.roomProp.signX = 5.6;
    counterRow(w, 2, 1, 8, 'x');
    w.add({ kind: 'griddle', x: 3, y: 1, w: 2, patties: [{ c: 0.4 }, { c: 0.7 }, { c: 0.2 }, null] });
    w.add({ kind: 'fryer', x: 6, y: 1, busy: true });
    w.add({ kind: 'estufa', x: 8, y: 1, w: 2, z: 0.9, cols: 2, slots: [{ fresh: 0.9 }, { fresh: 0.7 }, { fresh: 0.6 }, null] });
    staff(w, 'cook', P(4, 2.4)).pose = 'work';
    staff(w, 'fryer', P(6.5, 2.4)).pose = 'work';
    w.add({ kind: 'chalk', x: 1.9, y: 1, face: 'x', z: 1.25, len: 3, h: 0.85, title: L('Cartão ou dinheiro', 'Card or cash'), lines: [L('X-Burger', 'Cheeseburger'), L('Batata · Refri', 'Fries · Soda')] });

    counterRow(w, 2, 3.4, 9, 'x', 'red');
    const reg = w.add<Prop>({ kind: 'register', x: 3, y: 3.4, z: 0.9 });
    w.add({ kind: 'sign', x: 2.8, y: 3.4, z: 1.75, len: 1.4, text: L('Caixa', 'Register') });
    const machine = w.add<Prop>({ kind: 'cardMachine', x: 4, y: 3.55, z: 0.9, state: 'idle' });
    const sig = w.add<Prop>({ kind: 'emoji', x: 4.05, y: 3.5, z: 1.5, e: '📶', size: 9 });
    const glass = guard ? w.add<Prop>({ kind: 'hourglass', x: 5, y: 3.45, z: 0.9, p: 0 }) : null;
    const book = guard ? w.add<Prop>({ kind: 'book', x: 6, y: 3.45, z: 0.92, label: L('Canhotos', 'Slips'), lines: 3, color: '#3f6fb0' }) : null;
    if (guard) w.add({ kind: 'sign', x: 7.3, y: 3.4, z: 1.75, len: 1.9, text: L('Aguarde aqui', 'Please wait here'), color: '#3f7cc4' });
    const cashier = staff(w, 'cashier', P(3.95, 2.95));
    const CASHIER_HOME = P(3.95, 2.95);
    w.add({ kind: 'table', x: 11.8, y: 4.4, items: ['burger', 'fries'] });
    w.add({ kind: 'chair', x: 11.1, y: 4.4 });
    w.add({ kind: 'plant', x: 1.3, y: 5.7 });

    const regLine = new Line([P(4.5, 4.9), P(4.5, 6.2), P(6, 6.3), P(7.6, 6.3)], 0.66);
    const aside = new Line([P(7.4, 4.9), P(10, 4.9), P(10, 6.1), P(11.6, 6.1)], 0.7);
    const LIMIT = 5;
    let signal = true;
    let downLeft = 0;
    let cur: Actor | null = null;
    let phase: 'ring' | 'cash' | 'card' = 'ring';
    let t = 0;
    let payDur = 2;
    let machineHold = 0;
    let checking = false;
    let slips = 3;
    let served = 0;
    let doubles = 0;
    let checked = 0;
    let timeouts = 0;
    let gaveUp = 0;
    let longest = 0;

    const newCharge = (c: Actor) => {
      c.data.charge = { charged: null, hung: false } satisfies Charge;
      payDur = w.between(1.3, 2.3);
      c.hold('card', COLORS.blue);
    };

    const finish = (c: Actor) => {
      regLine.leave(c);
      aside.leave(c);
      c.pose = undefined;
      c.data.done = true;
      c.drop().hold('bag');
      if (c.mood !== 'angry') c.mood = 'happy';
      s.out(c, [P(c.x + 0.9, 5.6)]);
      served++;
      if (cur === c) cur = null;
      cashier.pose = undefined;
      if (glass) glass.p = 0;
    };

    const toAside = (c: Actor, why: L) => {
      machine.state = 'fail';
      machineHold = 1.2;
      regLine.leave(c);
      c.pose = undefined;
      c.drop();
      c.data.waited = 0;
      c.mood = 'ok';
      aside.join(c);
      cashier.say(why, 2);
      cur = null;
      cashier.pose = undefined;
      timeouts++;
      if (glass) glass.p = 1;
    };

    const startCheck = (c: Actor) => {
      checking = true;
      cashier.now(
        go(P(6.5, 2.95)),
        run(() => cashier.hold('book', '#3f6fb0')),
        wait(1.4, 'count'),
        run(() => {
          aside.leave(c);
          if (c.gone || c.data.done) return;
          const ch = c.data.charge as Charge;
          checked++;
          if (ch.charged) {
            cashier.say(L('Achei o canhoto: já está pago!', 'Found the slip: it’s already paid!'), 1.8);
            w.narrate(
              'check-paid',
              L(
                'O caixa abriu o caderno de canhotos: a cobrança tinha passado, sim! Ele entrega o lanche sem passar o cartão de novo.',
                'The cashier opened the slip book: the charge had gone through after all! He hands over the burger without swiping again.',
              ),
              L('Reconciliação antes de retentar: consultar o estado real evita duplicar uma operação que já aconteceu (o papel de uma chave de idempotência).', 'Reconcile before retrying: checking the real state avoids repeating an operation that already happened (the job of an idempotency key).'),
              'good',
              6,
            );
            finish(c);
          } else {
            cashier.say(L('Não tem canhoto: não passou. Vamos de novo!', 'No slip: it didn’t go through. Let’s try again!'), 1.8);
            w.narrate(
              'check-not',
              L('Não há canhoto daquele pagamento no caderno: não foi cobrado. Agora sim o caixa chama o cliente para passar o cartão de novo.', 'There is no slip for that payment in the book: nothing was charged. Only now does the cashier call the customer back to swipe again.'),
              L('Estado confirmado como “não executado”: só então a retentativa é segura.', 'State confirmed as “not executed”: only then is the retry safe.'),
              'info',
              6,
            );
            c.data.waited = 0;
            c.data.charge = undefined;
            regLine.members.unshift(c);
            regLine.layout();
          }
        }),
        go(CASHIER_HOME),
        run(() => {
          cashier.drop();
          checking = false;
        }),
      );
    };

    const spawn = () => {
      const c = s.customer();
      c.data.cash = w.chance(0.3);
      c.then(go(s.door, s.inside), run(() => regLine.join(c)));
    };

    w.narrate(
      'intro',
      guard
        ? L('Ao lado da maquininha ficam uma ampulheta de 5 segundos e o caderno onde o caixa guarda os canhotos dos pagamentos.', 'Next to the card machine sit a 5-second hourglass and the book where the cashier keeps payment slips.')
        : L('Um único caixa, uma maquininha de cartão. Três em cada dez clientes pagam em dinheiro.', 'One register, one card machine. Three in ten customers pay cash.'),
      L('A maquininha é uma chamada remota ao serviço de pagamento; o caixa é o recurso (thread/conexão) que fica esperando a resposta.', 'The card machine is a remote call to the payment service; the cashier is the resource (thread/connection) waiting for the answer.'),
    );

    return {
      act(id) {
        if (id !== 'drop') return;
        signal = false;
        downLeft = 16;
        w.narrate(
          'drop',
          L('O sinal da maquininha caiu: a tela mostra “processando…” e não diz se a compra passou ou não.', 'The card machine lost signal: the screen shows “processing…” and doesn’t say whether the payment went through.'),
          L('A rede até o serviço de pagamento ficou instável: respostas atrasam ou se perdem, mesmo quando a operação foi executada do outro lado.', 'The network to the payment service became flaky: replies are delayed or lost, even when the operation ran on the other side.'),
          'bad',
          2,
        );
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 0.85); n > 0; n--) spawn();
        if (!signal) {
          downLeft -= dt;
          if (downLeft <= 0) {
            signal = true;
            w.narrate(
              'back',
              L('O sinal da maquininha voltou.', 'The card machine has signal again.'),
              L('A dependência voltou a responder; o que ficou pendente precisa ser resolvido com cuidado.', 'The dependency answers again; whatever was left pending must be resolved carefully.'),
              'good',
              2,
            );
          }
        }
        sig.alpha = signal ? 1 : 0.15 + (Math.sin(w.t * 6) > 0 ? 0.2 : 0);
        if (book) book.lines = slips;

        // pick the next customer, or (with the hourglass) first settle someone waiting aside
        reg.busy = !!cur;
        if (!cur && !checking) {
          const back = guard && signal ? aside.frontReady() : undefined;
          if (back) startCheck(back);
          else {
            const c = regLine.frontReady();
            if (c) {
              cur = c;
              phase = 'ring';
              t = 0;
              cashier.pose = 'work';
            }
          }
        }
        if (cur) {
          const c = cur;
          t += dt;
          if (phase === 'ring' && t >= 0.9) {
            t = 0;
            if (c.data.cash) {
              phase = 'cash';
              c.hold('coins');
            } else {
              phase = 'card';
              if (!c.data.charge) newCharge(c);
              else c.hold('card', COLORS.blue);
            }
          } else if (phase === 'cash' && t >= 1) {
            w.puff('coin', P(3.5, 3.9), 1.1, 3);
            finish(c);
          } else if (phase === 'card') {
            const ch = c.data.charge as Charge;
            machine.state = 'wait';
            c.pose = 'hand';
            cashier.pose = undefined;
            if (!signal && !ch.hung) {
              ch.hung = true;
              if (ch.charged === null) ch.charged = w.chance(0.5);
              if (ch.charged) slips++;
            }
            if (!ch.hung && t >= payDur) {
              ch.charged = true;
              slips++;
              machine.state = 'ok';
              machineHold = 0.9;
              if (c.data.prevCharged) {
                doubles++;
                c.mood = 'angry';
                c.think('💸', 3);
                w.narrate(
                  'double',
                  L(
                    'A segunda tentativa passou… mas a primeira também tinha passado! O celular do cliente apita duas vezes: cobrado em dobro.',
                    'The second try went through… but so had the first! The customer’s phone beeps twice: charged twice.',
                  ),
                  L('Resultado incerto ≠ falha: retentar uma operação não idempotente depois de um erro ambíguo gera duplicidade.', 'Unknown outcome ≠ failure: retrying a non-idempotent operation after an ambiguous error creates duplicates.'),
                  'bad',
                  6,
                );
              }
              finish(c);
            } else if (ch.hung) {
              longest = Math.max(longest, t);
              if (guard) {
                glass!.p = t / LIMIT;
                if (t >= LIMIT || signal) {
                  toAside(c, L('Não confirmou. Aguarde ali que eu confiro no caderno!', 'It didn’t confirm. Please wait there while I check the book!'));
                  w.narrate(
                    'timeout',
                    L(
                      'A areia da ampulheta acabou: o caixa cancela na maquininha, pede ao cliente que aguarde ao lado e chama o próximo da fila.',
                      'The hourglass ran out: the cashier cancels on the machine, asks the customer to wait aside and calls the next in line.',
                    ),
                    L('Timeout: a espera tem limite e o recurso é liberado. A operação fica em estado desconhecido, então não se retenta às cegas.', 'Timeout: waiting is bounded and the resource is freed. The operation is in an unknown state, so we don’t retry blindly.'),
                    'warn',
                    8,
                  );
                }
              } else if (signal) {
                machine.state = 'fail';
                machineHold = 1;
                cashier.say(L('Deu erro… vou passar de novo.', 'It errored… I’ll swipe again.'), 1.8);
                c.data.prevCharged = ch.charged;
                newCharge(c);
                t = 0;
                w.narrate(
                  'retry-blind',
                  L('O sinal voltou e a maquininha mostrou “erro”. O caixa, sem saber se a compra passou, simplesmente passa o cartão outra vez.', 'Signal is back and the machine shows “error”. Not knowing whether the payment went through, the cashier just swipes again.'),
                  L('Erro após o envio não prova que a operação falhou: a resposta pode ter se perdido no caminho de volta.', 'An error after sending doesn’t prove the operation failed: the reply may have been lost on the way back.'),
                  'warn',
                  6,
                );
              } else if (t > 6) {
                if (w.chance(dt * 0.4)) cashier.think('⌛', 1.5);
                w.narrate(
                  'stuck',
                  L(
                    `“Processando…” há ${Math.round(t)} s. O caixa e o cliente olham a tela parada, e a fila inteira espera atrás, até quem ia pagar em dinheiro.`,
                    `“Processing…” for ${Math.round(t)} s. The cashier and the customer stare at the frozen screen while the whole line waits behind, even cash payers.`,
                  ),
                  L('Sem timeout, uma chamada lenta segura o recurso indefinidamente; a fila cresce sem limite e todos sofrem pela dependência.', 'With no timeout one slow call holds the resource indefinitely; the queue grows without bound and everyone suffers for the dependency.'),
                  'bad',
                  10,
                );
              }
            } else if (glass) glass.p = t / LIMIT;
          }
        }
        if (guard && aside.length && regLine.length && !signal && !checking && cur && (cur as Actor).data.cash) {
          w.narrate(
            'flow',
            L('Enquanto os clientes do cartão esperam ao lado, o caixa segue atendendo: quem paga em dinheiro passa direto.', 'While card customers wait aside the cashier keeps going: cash payers go straight through.'),
            L('Com timeout, a vazão do caixa não fica refém da dependência lenta: o trabalho que não depende dela continua.', 'With a timeout the register’s throughput isn’t hostage to the slow dependency: work that doesn’t need it keeps flowing.'),
            'good',
            14,
          );
        }
        if (machineHold > 0) machineHold -= dt;
        else if (!cur || phase !== 'card') machine.state = 'idle';
        if (glass && !cur) glass.p = 0;

        for (const c of [...regLine.members]) {
          if (c === cur) continue;
          if (patience(w, c, 20, dt) && c.data.waited > 32) {
            regLine.leave(c);
            c.data.done = true;
            s.out(c);
            gaveUp++;
            w.narrate(
              'gave-up',
              L('Um cliente cansou de esperar a fila andar e foi embora sem comer.', 'A customer got tired of waiting for the line to move and left hungry.'),
              L('O bloqueio de um único recurso virou erro para outros usuários que nem dependiam da maquininha.', 'One blocked resource became an error for other users who didn’t even need the card machine.'),
              'bad',
              10,
            );
          }
        }
        for (const c of [...aside.members]) {
          if (patience(w, c, 34, dt) && c.data.waited > 50) {
            aside.leave(c);
            c.data.done = true;
            s.out(c);
            gaveUp++;
          }
        }

        w.stat('served', L('Clientes atendidos', 'Customers served'), served, 'good');
        w.stat('line', L('Fila no caixa', 'Line at the register'), regLine.length, regLine.length > 6 ? 'bad' : regLine.length > 3 ? 'warn' : undefined);
        w.stat('wait', L('Maior “processando…” (s)', 'Longest “processing…” (s)'), Math.round(longest), longest > LIMIT + 1 ? 'bad' : undefined);
        if (guard) {
          w.stat('aside', L('Aguardando ao lado', 'Waiting aside'), aside.length, aside.length ? 'warn' : undefined);
          w.stat('checked', L('Conferidos no caderno', 'Checked in the book'), checked, checked ? 'good' : undefined);
        }
        w.stat('double', L('Cobranças em dobro', 'Double charges'), doubles, doubles ? 'bad' : 'good');
        w.stat('gave', L('Desistiram', 'Gave up'), gaveUp, gaveUp ? 'bad' : undefined);
        void timeouts;
      },
    };
  },
};

// ------------------------------------------------------------------ backpressure
interface PilePlate {
  age: number;
  prop: Prop;
}

export const calha: ScenarioDef = {
  id: 'calha',
  group: 'cozinha',
  icon: '🛝',
  title: L('Calha de 4 pratos que freia o chapeiro', 'The 4-plate chute that holds back the grill cook'),
  simulators: ['backpressure'],
  concepts: ['Backpressure', 'Bounded buffer', 'Producer / consumer', 'Unbounded queue', 'Load shedding at the edge', 'Flow control'],
  size: { w: 15, h: 11 },
  modes: [
    {
      id: 'sem-calha',
      label: L('Bancada livre', 'Open counter'),
      kitchen: L(
        'O chapeiro grelha tudo o que chega no trilho e deixa os pratos na bancada para o montador. Não há limite: se o montador demora, os pratos se amontoam e esfriam.',
        'The grill cook grills whatever reaches the rail and leaves plates on the counter for the assembler. There is no limit: if the assembler is slow, plates pile up and go cold.',
      ),
      system: L(
        'Produtor e consumidor ligados por um buffer sem limite. Sem sinal de volta, o produtor nunca desacelera e a fila cresce até estourar.',
        'Producer and consumer joined by an unbounded buffer. With no feedback signal the producer never slows down and the queue grows until it overflows.',
      ),
    },
    {
      id: 'com-calha',
      label: L('Calha de 4 pratos', '4-plate chute'),
      kitchen: L(
        'Entre a chapa e o montador há uma calha inclinada com 4 lugares e uma luz: verde, pode mandar; vermelha, calha cheia. O trilho de comandas também só aceita 4.',
        'Between the grill and the assembler sits a sloped chute with 4 slots and a light: green, keep sending; red, chute full. The ticket rail also holds only 4.',
      ),
      system: L(
        'Backpressure com buffers limitados: quando o consumidor não dá conta, o buffer enche, o produtor para e o sinal se propaga até a entrada do sistema.',
        'Backpressure with bounded buffers: when the consumer can’t keep up, the buffer fills, the producer stops and the signal propagates back to the system’s entrance.',
      ),
    },
  ],
  actions: [{ id: 'toilet', icon: '🚻', label: L('Montador vai ao banheiro', 'Assembler goes to the restroom') }],
  build(w, mode) {
    const guard = mode === 'com-calha';
    const s = shop(w, { room: { x: 1, y: 1, w: 13, d: 7 }, doorX: 9.5, sign: L('Dinamos Burger', 'Dinamos Burger') });
    s.roomProp.zones = [{ x: 1, y: 1, w: 13, d: 3.4, floor: 'kitchen' }];
    s.roomProp.signX = 7.5;

    // grill → chute (or plain counter) → assembly station
    counterRow(w, 2, 1, 3, 'x');
    const grill = w.add<Prop>({ kind: 'griddle', x: 2, y: 1, w: 2, patties: [null, null] });
    w.add({ kind: 'tray', x: 4, y: 1, z: 0.9, color: '#9aa4ae', items: ['meat', 'meat'] });
    const chute = guard ? w.add<Prop>({ kind: 'chute', x: 5, y: 1, w: 3, plates: 0, max: 4 }) : null;
    counterRow(w, 5, 1, 3, 'x', 'steel', guard ? 0.7 : 0.9);
    w.add({
      kind: 'sign',
      x: 5.1,
      y: 1,
      z: 1.75,
      len: 2.8,
      hang: false,
      text: guard ? L('Calha: cabem 4 pratos', 'Chute: 4 plates max') : L('Bancada de pratos', 'Plate counter'),
      color: guard ? '#2fa59a' : '#b57b48',
    });
    counterRow(w, 8, 1, 3, 'x');
    w.add({ kind: 'board', x: 8, y: 1, z: 0.9, busy: true });
    w.add({ kind: 'basket', x: 9, y: 1, z: 0.9, items: 5, item: 'bread', color: '#b98a55' });
    w.add({ kind: 'crate', x: 10, y: 1, z: 0.9, s: 0.4, color: COLORS.mustard });
    const door = w.add<Prop>({ kind: 'door', x: 1, y: 1.9, face: 'y', len: 1, label: L('Banheiro', 'Restroom') });
    const rail = w.add<Prop>({ kind: 'rail', x: 2.2, y: 3.3, w: 3, z: 1.6, tickets: [] as Ticket[], max: guard ? 4 : undefined });

    const COOK_HOME = P(3.2, 2.4);
    const DROP_SPOT = P(4.9, 2.4);
    const ASM_HOME = P(9, 2.4);
    const cook = staff(w, 'cook', COOK_HOME);
    cook.data.name = L('Chapeiro', 'Grill cook');
    const asm = staff(w, 'fryer', ASM_HOME);
    asm.data.name = L('Montador', 'Assembler');

    counterRow(w, 2, 4.4, 10, 'x', 'red');
    const reg = w.add<Prop>({ kind: 'register', x: 3, y: 4.4, z: 0.9 });
    const regSign = w.add<Prop>({ kind: 'sign', x: 2.6, y: 4.4, z: 1.75, len: 1.8, text: L('Caixa', 'Register') });
    w.add({ kind: 'sign', x: 9, y: 4.4, z: 1.75, len: 1.8, text: L('Retirada', 'Pick-up') });
    const cashier = staff(w, 'cashier', P(3.5, 3.95));
    w.add({ kind: 'plant', x: 13, y: 4.5 });
    w.add({ kind: 'table', x: 6.5, y: 6.2, items: ['fries'] });
    w.add({ kind: 'chair', x: 5.8, y: 6.2 });

    const regLine = new Line([P(3.5, 5.9), P(3.5, 7.2), P(5.2, 7.4), P(7, 7.4)], 0.66);
    const pickLine = new Line([P(9.5, 5.9), P(12.4, 5.9), P(12.4, 7.3)], 0.72);
    const pile: PilePlate[] = [];
    const COLD = 10;
    const PILE_MAX = 6;
    let cookState: 'idle' | 'grill' | 'carry' | 'blocked' = 'idle';
    let grillT = 0;
    let asmState: 'idle' | 'build' | 'away' = 'idle';
    let wantsBreak = false;
    let regCur: Actor | null = null;
    let regT = 0;
    let orderNo = 0;
    let delivered = 0;
    let cold = 0;
    let dropped = 0;
    let gaveUp = 0;
    let halted = false;
    let prevHalted = false;

    const plates = () => (chute ? (chute.plates as number) : pile.length);
    const layoutPile = () => {
      pile.forEach((pl, k) => {
        pl.prop.x = 4.9 + (k % 4) * 0.72;
        pl.prop.y = 0.8 + Math.floor(k / 4) * 0.45;
        const isCold = pl.age > COLD;
        pl.prop.color = isCold ? '#9aa0a8' : '#c8433b';
        pl.prop.meat = isCold ? '#4a3a30' : undefined;
      });
    };

    const goToilet = () => {
      wantsBreak = false;
      asmState = 'away';
      asm.now(
        go(P(asm.x, 3.3), P(1.6, 3.3), P(1.45, 2.4)),
        run(() => (door.open = true)),
        wait(0.4),
        run(() => {
          asm.fade = 0;
          door.open = false;
        }),
        wait(16),
        run(() => {
          door.open = true;
          asm.fade = 1;
        }),
        wait(0.4),
        run(() => (door.open = false)),
        go(P(1.6, 3.3), P(ASM_HOME.x, 3.3), ASM_HOME),
        run(() => {
          asmState = 'idle';
          w.narrate(
            'back',
            L(`O montador voltou do banheiro e encontrou ${plates()} pratos esperando por ele.`, `The assembler came back from the restroom and found ${plates()} plates waiting for him.`),
            guard
              ? L('O consumidor voltou: o buffer limitado drena rápido e nada foi perdido.', 'The consumer is back: the bounded buffer drains quickly and nothing was lost.')
              : L('O consumidor voltou, mas o buffer sem limite já acumulou itens velhos (latência alta) e perdas.', 'The consumer is back, but the unbounded buffer already holds stale items (high latency) and losses.'),
            'info',
            2,
          );
        }),
      );
      w.narrate(
        'toilet',
        L('O montador foi ao banheiro. Ninguém está tirando pratos do lado dele.', 'The assembler went to the restroom. Nobody is taking plates off his side.'),
        L('O consumidor parou (pausa, reinício, lentidão): tudo que o produtor gerar agora precisa esperar em algum lugar.', 'The consumer stopped (pause, restart, slowness): whatever the producer makes now must wait somewhere.'),
        'warn',
        2,
      );
    };

    const handoff = (isCold: boolean) => {
      asm.drop();
      const c = pickLine.front;
      if (!c) return;
      pickLine.leave(c);
      c.data.done = true;
      c.hold('burger', isCold ? '#4a3a30' : undefined);
      delivered++;
      if (isCold) {
        cold++;
        c.mood = 'sad';
        c.think('🥶', 2.5);
        w.narrate(
          'cold',
          L('O cliente recebeu um lanche frio, que estava parado na pilha da bancada havia muito tempo.', 'The customer got a cold burger that had been sitting on the counter pile for ages.'),
          L('Itens velhos na fila: com buffer sem limite a latência cresce e o trabalho entregue já perdeu valor.', 'Stale items in the queue: with an unbounded buffer latency grows and delivered work has already lost its value.'),
          'bad',
          10,
        );
      } else c.mood = c.mood === 'angry' ? 'angry' : 'happy';
      s.out(c, [P(c.x, 6.8)]);
    };

    const spawn = () => {
      const c = s.customer();
      c.then(go(s.door, s.inside), run(() => regLine.join(c)));
    };

    w.narrate(
      'intro',
      guard
        ? L('A calha inclinada entre a chapa e o montador tem 4 lugares e uma luz verde. O trilho de comandas também só tem 4 pregadores.', 'The sloped chute between the grill and the assembler has 4 slots and a green light. The ticket rail also has only 4 clips.')
        : L('O chapeiro grelha e deixa cada prato na bancada ao lado. O montador pega, monta e leva até a retirada.', 'The grill cook grills and leaves each plate on the counter next to him. The assembler picks it up, builds and carries it to pick-up.'),
      guard
        ? L('Buffers limitados entre os estágios: quando um enche, o estágio anterior é obrigado a esperar.', 'Bounded buffers between stages: when one fills up, the previous stage is forced to wait.')
        : L('Pipeline de estágios ligados por uma fila sem limite.', 'A pipeline of stages joined by an unbounded queue.'),
    );

    return {
      act(id) {
        if (id !== 'toilet' || asmState === 'away') return;
        if (asmState === 'idle') goToilet();
        else wantsBreak = true;
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 0.8); n > 0; n--) spawn();
        const tickets = rail.tickets as Ticket[];

        // register: with the chute, a full chute or rail stops new orders
        halted = guard && ((chute!.plates as number) >= 4 || tickets.length >= 4);
        if (prevHalted && !halted) {
          w.narrate(
            'resume',
            L('A calha esvaziou e a luz ficou verde: o chapeiro volta a grelhar e o caixa tira a placa.', 'The chute emptied and the light turned green: the grill cook resumes and the cashier takes the sign down.'),
            L('O consumidor drenou o buffer: o sinal de “pode mandar” volta pela cadeia e a entrada reabre, sem nada perdido.', 'The consumer drained the buffer: the “go ahead” signal travels back up the chain and intake reopens, nothing lost.'),
            'good',
            10,
          );
        }
        prevHalted = halted;
        regSign.text = halted ? L('Aguarde um instante', 'One moment, please') : L('Caixa', 'Register');
        regSign.color = halted ? '#c8433b' : '#b57b48';
        reg.busy = !!regCur;
        if (!regCur) {
          const c = regLine.frontReady();
          if (c) {
            if (halted) {
              if (!c.data.told) {
                c.data.told = true;
                c.think('⏳', 2);
                cashier.say(L('Só um instante, a cozinha está cheia!', 'Just a moment, the kitchen is full!'), 2);
                w.narrate(
                  'halt',
                  L(
                    'O chapeiro avisou o caixa, que pendurou a placa “Aguarde um instante”: os clientes esperam na fila sem fazer pedido, em vez de pagar por um lanche que ficaria esfriando.',
                    'The grill cook warned the cashier, who hung the “One moment, please” sign: customers wait in line without ordering, instead of paying for a burger that would sit getting cold.',
                  ),
                  L('A pressão chegou à borda: o sistema atrasa a entrada em vez de aceitar trabalho que não consegue concluir.', 'The pressure reached the edge: the system delays intake instead of accepting work it can’t finish.'),
                  'warn',
                  12,
                );
              }
            } else {
              regCur = c;
              regT = 1;
              cashier.pose = 'work';
            }
          }
        } else {
          regT -= dt;
          if (regT <= 0) {
            const c = regCur;
            regCur = null;
            cashier.pose = undefined;
            regLine.leave(c);
            orderNo++;
            tickets.push({ n: orderNo % 100, color: COLORS.mustard });
            c.hold('ticket', COLORS.mustard, String(orderNo % 100));
            c.data.waited = 0;
            c.mood = 'ok';
            pickLine.join(c);
            if (!guard && tickets.length >= 6) {
              w.narrate(
                'rail-grow',
                L(`O trilho já tem ${tickets.length} comandas penduradas e o caixa continua aceitando pedidos e cobrando.`, `The rail already has ${tickets.length} tickets and the cashier keeps taking and charging orders.`),
                L('Sem backpressure a entrada não sabe que o fim da linha travou: aceita trabalho que vai demorar ou se perder.', 'Without backpressure the entrance doesn’t know the end of the line is stuck: it accepts work that will be slow or lost.'),
                'warn',
                14,
              );
            }
          }
        }

        // grill cook (producer)
        if (cookState === 'idle' || cookState === 'blocked') {
          const full = guard && (chute!.plates as number) >= 4;
          if (tickets.length && !full) {
            tickets.shift();
            cookState = 'grill';
            grillT = 0;
            grill.patties = [{ c: 0.1 }, null];
            cook.pose = 'work';
          } else if (full && cookState !== 'blocked') {
            cookState = 'blocked';
            cook.pose = undefined;
            cook.say(L('Calha cheia! Segura os pedidos aí!', 'Chute is full! Hold the orders!'), 2.2);
            cook.think('✋', 2);
            w.narrate(
              'full',
              L('Calha cheia, luz vermelha! O chapeiro para de grelhar e grita para o caixa segurar os pedidos.', 'Chute full, red light! The grill cook stops grilling and shouts to the cashier to hold the orders.'),
              L('Backpressure: o buffer limitado cheio bloqueia o produtor, que repassa o sinal para o estágio anterior.', 'Backpressure: the full bounded buffer blocks the producer, which passes the signal to the previous stage.'),
              'warn',
              10,
            );
          }
        }
        if (cookState === 'grill') {
          grillT += dt;
          grill.patties = [{ c: 0.1 + (grillT / 1.4) * 0.7 }, null];
          if (w.chance(dt * 3)) w.puff('steam', P(2.8, 1.5), 1.1, 1);
          if (grillT >= 1.4) {
            cookState = 'carry';
            grill.patties = [null, null];
            cook.pose = undefined;
            cook.hold('plate', '#6b3d22');
            cook.now(
              go(DROP_SPOT),
              run(() => {
                cook.drop();
                if (chute) chute.plates = Math.min(4, (chute.plates as number) + 1);
                else {
                  pile.push({ age: 0, prop: w.add<Prop>({ kind: 'tray', x: 5, y: 1, z: 0.9, items: ['burger'], color: '#c8433b' }) });
                  if (pile.length > PILE_MAX) {
                    const k = 1 + Math.floor(w.random() * (pile.length - 1));
                    const [gone] = pile.splice(k, 1);
                    w.remove(gone.prop);
                    dropped++;
                    w.puff('drop', P(6.5, 2.3), 0.5, 6);
                    w.narrate(
                      'fall',
                      L('A bancada lotou: um lanche escorregou da pilha, caiu no chão e foi para o lixo.', 'The counter is overflowing: a burger slid off the pile, hit the floor and went in the bin.'),
                      L('Buffer estourado: sem limite explícito, o excesso vira perda (descarte, falta de memória).', 'Buffer overflow: with no explicit limit, the excess becomes loss (drops, out-of-memory).'),
                      'bad',
                      8,
                    );
                  } else if (pile.length >= 5) {
                    w.narrate(
                      'pile',
                      L(`Já são ${pile.length} pratos amontoados na bancada, esfriando, e o chapeiro continua grelhando no mesmo ritmo.`, `There are already ${pile.length} plates piled on the counter, getting cold, and the grill cook keeps grilling at the same pace.`),
                      L('Sem backpressure o produtor ignora o consumidor: o buffer cresce sem limite e os itens envelhecem lá dentro.', 'Without backpressure the producer ignores the consumer: the buffer grows unbounded and items age inside it.'),
                      'warn',
                      12,
                    );
                  }
                  layoutPile();
                }
              }),
              go(COOK_HOME),
              run(() => (cookState = 'idle')),
            );
          }
        }
        if (cookState === 'blocked') cook.pose = undefined;

        // assembler (consumer)
        if (asmState === 'idle' && !asm.busy) {
          if (wantsBreak) goToilet();
          else if (plates() > 0) {
            let isCold = false;
            if (chute) chute.plates = (chute.plates as number) - 1;
            else {
              const pl = pile.shift()!;
              isCold = pl.age > COLD;
              w.remove(pl.prop);
              layoutPile();
            }
            asmState = 'build';
            asm.hold('plate', isCold ? '#4a3a30' : '#6b3d22');
            asm.now(
              wait(1, 'work'),
              run(() => asm.hold('burger', isCold ? '#4a3a30' : undefined)),
              go(P(9.5, 3.95)),
              run(() => handoff(isCold)),
              go(ASM_HOME),
              run(() => (asmState = 'idle')),
            );
          }
        }

        // pile ageing
        if (pile.length) {
          for (const pl of pile) {
            pl.age += dt;
            if (pl.age < COLD && w.chance(dt * 0.6)) w.puff('steam', P(pl.prop.x + 0.5, pl.prop.y + 0.5), 1.05, 1);
          }
          layoutPile();
        }

        // patience
        for (const c of [...regLine.members]) {
          if (c === regCur) continue;
          if (patience(w, c, 28, dt) && c.data.waited > 42) {
            regLine.leave(c);
            c.data.done = true;
            s.out(c);
            gaveUp++;
          }
        }
        for (const c of [...pickLine.members]) {
          if (patience(w, c, 30, dt) && c.data.waited > 46) {
            pickLine.leave(c);
            c.data.done = true;
            c.drop();
            s.out(c);
            gaveUp++;
            w.narrate(
              'gave-up',
              L('Um cliente que já tinha pago cansou de esperar na retirada e foi embora sem o lanche.', 'A customer who had already paid got tired of waiting at pick-up and left without the burger.'),
              L('Trabalho aceito e nunca entregue: o pior resultado de uma fila sem controle de fluxo.', 'Work accepted and never delivered: the worst outcome of a queue without flow control.'),
              'bad',
              12,
            );
          }
        }

        w.stat('delivered', L('Lanches entregues', 'Burgers delivered'), delivered, 'good');
        w.stat('waiting', guard ? L('Pratos na calha', 'Plates in the chute') : L('Pratos na bancada', 'Plates on the counter'), guard ? `${plates()}/4` : plates(), plates() >= 4 ? 'warn' : undefined);
        w.stat('rail', L('Comandas no trilho', 'Tickets on the rail'), tickets.length, tickets.length > 4 ? 'bad' : undefined);
        if (guard) w.stat('halt', L('Caixa segurando pedidos', 'Register holding orders'), halted ? '✋' : '—', halted ? 'warn' : 'good');
        w.stat('cold', L('Lanches frios servidos', 'Cold burgers served'), cold, cold ? 'bad' : undefined);
        w.stat('dropped', L('Jogados fora', 'Thrown away'), dropped, dropped ? 'bad' : undefined);
        w.stat('gave', L('Desistiram', 'Gave up'), gaveUp, gaveUp ? 'bad' : undefined);
      },
    };
  },
};

// ------------------------------------------------------------------ bulkhead
interface KitchenOrder {
  kind: 's' | 'd';
  who: Actor;
  t0: number;
  n: number;
}

interface Parking {
  cx: number;
  cy: number;
  used: boolean;
}

interface Bike {
  prop: Prop;
  slot: Parking;
  state: 'in' | 'parked' | 'out';
}

export const janelaMotoboy: ScenarioDef = {
  id: 'janela-motoboy',
  group: 'cozinha',
  icon: '🛵',
  title: L('Cozinha dividida entre salão e janela de motoboys', 'Kitchen split between the salon and the delivery-rider window'),
  simulators: ['bulkhead'],
  concepts: ['Bulkhead', 'Resource isolation', 'Dedicated pools', 'Noisy neighbor', 'Fault containment'],
  size: { w: 16, h: 12 },
  modes: [
    {
      id: 'compartilhada',
      label: L('Uma cozinha para tudo', 'One kitchen for everything'),
      kitchen: L(
        'Uma só equipe de 4 chapeiros atende o salão e a janela dos motoboys, sempre pegando a comanda mais antiga do trilho, seja de quem for.',
        'A single team of 4 grill cooks serves both the salon and the delivery-rider window, always taking the oldest ticket on the rail, whoever it’s for.',
      ),
      system: L(
        'Um único pool de recursos (threads, conexões) compartilhado por dois tipos de tráfego: um pico em um deles consome o pool inteiro.',
        'A single resource pool (threads, connections) shared by two kinds of traffic: a spike in one of them eats the whole pool.',
      ),
    },
    {
      id: 'dividida',
      label: L('Divisória no balcão', 'Counter divider'),
      kitchen: L(
        'Uma divisória de madeira corta a cozinha: 2 chapeiros e 2 chapas só para o salão, 2 só para a janela de entregas, cada lado com seu próprio trilho de comandas.',
        'A wooden divider splits the kitchen: 2 cooks and 2 griddles only for the salon, 2 only for the delivery window, each side with its own ticket rail.',
      ),
      system: L(
        'Bulkhead: pools isolados por tipo de tráfego, como os compartimentos estanques de um navio. A saturação de um lado não afunda o outro.',
        'Bulkhead: pools isolated per traffic type, like a ship’s watertight compartments. Saturating one side doesn’t sink the other.',
      ),
    },
  ],
  actions: [{ id: 'flood', icon: '🌧️', label: L('Chuva de pedidos de entrega', 'Downpour of delivery orders') }],
  build(w, mode) {
    const split = mode === 'dividida';
    const s = shop(w, { room: { x: 1, y: 1, w: 11, d: 8 }, doorX: 6.5, sign: L('Dinamos Burger', 'Dinamos Burger') });
    s.roomProp.zones = [{ x: 1, y: 1, w: 11, d: 4, floor: 'kitchen' }];
    w.add({ kind: 'ground', x: 12, y: 1, w: 4, d: 8, style: 'sidewalk' });
    w.add({ kind: 'tree', x: 15, y: 0.4 });

    counterRow(w, 2, 1, 9, 'x');
    const grills = [2, 4, 7, 9].map((x) => w.add<Prop>({ kind: 'griddle', x, y: 1, patties: [null] }));
    w.add({ kind: 'board', x: 3, y: 1, z: 0.9 });
    w.add({ kind: 'fryer', x: 5, y: 1, busy: true });
    w.add({ kind: 'crate', x: 6, y: 1, z: 0.9, s: 0.4, color: COLORS.ketchup });
    w.add({ kind: 'board', x: 8, y: 1, z: 0.9 });
    w.add({ kind: 'fryer', x: 10, y: 1, busy: true });
    if (split) {
      counterRow(w, 6, 2, 3, 'y', 'wood', 1.1);
      w.add({ kind: 'sign', x: 2.6, y: 1, z: 1.55, h: 0.28, len: 2.6, hang: false, color: '#c8433b', text: L('Salão', 'Salon') });
      w.add({ kind: 'sign', x: 7.6, y: 1, z: 1.55, h: 0.28, len: 2.6, hang: false, color: '#2fa59a', text: L('Entregas', 'Delivery') });
    } else {
      w.add({ kind: 'sign', x: 5, y: 1, z: 1.55, h: 0.28, len: 3, hang: false, text: L('Um trilho para tudo', 'One rail for all') });
    }
    const railS = w.add<Prop>({ kind: 'rail', x: 2.1, y: 1, z: 1.35, w: split ? 3.8 : 8.8, tickets: [] as Ticket[], max: split ? 6 : 12 });
    const railD = split ? w.add<Prop>({ kind: 'rail', x: 7.1, y: 1, z: 1.35, w: 3.8, tickets: [] as Ticket[], max: 6 }) : null;

    // delivery window on the side alley, salon counter at the front
    counterRow(w, 11, 2, 3, 'y', 'red');
    w.add({ kind: 'sign', x: 12, y: 2.2, face: 'y', len: 2.6, z: 1.6, text: L('Janela de Entregas', 'Delivery Window'), color: '#2fa59a' });
    counterRow(w, 6, 5, 5, 'x', 'steel');
    for (const bx of [7.2, 8.4, 9.6]) w.add({ kind: 'crate', x: bx, y: 5, z: 0.9, s: 0.35, color: '#c9a36a' });
    counterRow(w, 2, 5, 4, 'x', 'red');
    const reg = w.add<Prop>({ kind: 'register', x: 2, y: 5, z: 0.9 });
    w.add({ kind: 'sign', x: 1.9, y: 5, z: 1.75, len: 1.3, text: L('Caixa', 'Register') });
    w.add({ kind: 'sign', x: 3.9, y: 5, z: 1.75, len: 1.8, text: L('Retirada', 'Pick-up') });
    const cashier = staff(w, 'cashier', P(2.5, 4.55));
    w.add({ kind: 'table', x: 8.5, y: 6.4, items: ['burger', 'fries'] });
    w.add({ kind: 'chair', x: 7.8, y: 6.4 });
    w.add({ kind: 'table', x: 10.3, y: 7.3, items: ['shake'] });
    w.add({ kind: 'chair', x: 11, y: 7.3 });
    w.add({ kind: 'plant', x: 11.1, y: 8.1 });

    const regLine = new Line([P(2.5, 6.5), P(2.5, 8.2), P(4, 8.4), P(5.4, 8.4)], 0.66);
    const pickLine = new Line([P(4.4, 6.5), P(5.8, 6.5), P(5.8, 7.7), P(7.4, 7.9)], 0.7);
    const windowLine = new Line([P(12.5, 2.6), P(12.5, 4.8), P(13.1, 5.6), P(13.1, 8.6)], 0.7);
    const slots: Parking[] = [];
    for (const cy of [1.7, 3, 4.3, 5.6, 6.9, 8.2]) for (const cx of [14.4, 15.4]) slots.push({ cx, cy, used: false });
    const bikes: Bike[] = [];

    const spots = [P(2.5, 2.4), P(4.5, 2.4), P(7.5, 2.4), P(9.5, 2.4)];
    const cooks = spots.map((sp, k) => {
      const a = staff(w, 'cook', sp);
      a.data.k = k;
      a.data.free = true;
      if (split) a.data.name = k < 2 ? L('Chapeiro do salão', 'Salon cook') : L('Chapeiro das entregas', 'Delivery cook');
      return a;
    });
    const shared: KitchenOrder[] = [];
    const salonQ: KitchenOrder[] = [];
    const delivQ: KitchenOrder[] = [];
    const recentWaits: number[] = [];
    let orderNo = 0;
    let regCur: Actor | null = null;
    let regT = 0;
    let floodLeft = 0;
    let salonServed = 0;
    let bagsOut = 0;
    let salonGaveUp = 0;
    let ridersGaveUp = 0;

    const queueOf = (o: KitchenOrder) => (!split ? shared : o.kind === 's' ? salonQ : delivQ);
    const enqueue = (o: KitchenOrder) => queueOf(o).push(o);
    const dequeueGone = (o: KitchenOrder) => {
      const q = queueOf(o);
      const i = q.indexOf(o);
      if (i >= 0) q.splice(i, 1);
    };
    const take = (k: number) => (!split ? shared.shift() : k < 2 ? salonQ.shift() : delivQ.shift());
    const ticketOf = (o: KitchenOrder): Ticket => ({ n: o.n, color: o.kind === 's' ? COLORS.red : COLORS.teal });

    const riderLeave = (r: Actor) => {
      const b = r.data.bike as Bike;
      r.now(
        go(P(b.slot.cx - 0.7, b.slot.cy + 0.25)),
        run(() => {
          r.gone = true;
          b.state = 'out';
        }),
      );
    };

    const arriveBike = (): boolean => {
      const slot = slots.find((p) => !p.used);
      if (!slot) return false;
      slot.used = true;
      const prop = w.add<Prop>({ kind: 'moto', x: slot.cx - 0.5, y: 11.4, color: w.pick(['#d6453d', '#3f7cc4', '#e8b931', '#2fa59a', '#8e5cc4']) });
      bikes.push({ prop, slot, state: 'in' });
      return true;
    };

    const riderArrives = (b: Bike) => {
      const r = staff(w, 'moto', P(b.slot.cx - 0.7, b.slot.cy + 0.25));
      r.data.bike = b;
      r.data.name = L('Motoboy', 'Delivery rider');
      r.then(
        run(() => {
          orderNo++;
          const o: KitchenOrder = { kind: 'd', who: r, t0: w.t, n: orderNo % 100 };
          r.data.order = o;
          r.hold('ticket', COLORS.teal, String(o.n));
          windowLine.join(r);
          enqueue(o);
        }),
      );
    };

    const handSalon = (a: Actor, o: KitchenOrder) => {
      a.drop();
      const c = o.who;
      if (c.gone || c.data.done || !pickLine.has(c)) return;
      pickLine.leave(c);
      c.data.done = true;
      c.drop().hold('burger');
      c.mood = c.mood === 'angry' ? 'angry' : 'happy';
      s.out(c, [P(c.x + 0.4, 7.4)]);
      salonServed++;
      recentWaits.push(w.t - o.t0);
      if (recentWaits.length > 6) recentWaits.shift();
    };

    const handBag = (a: Actor, o: KitchenOrder) => {
      a.drop();
      const r = o.who;
      if (r.gone || r.data.done || !windowLine.has(r)) return;
      windowLine.leave(r);
      r.data.done = true;
      r.drop().hold('bag');
      r.mood = r.mood === 'angry' ? 'angry' : 'happy';
      bagsOut++;
      riderLeave(r);
    };

    const startJob = (a: Actor, o: KitchenOrder) => {
      const k = a.data.k as number;
      const sp = spots[k];
      a.data.free = false;
      a.data.job = o;
      a.data.cookUntil = w.t + 2.4;
      const back = [go(P(sp.x, 3.6), sp), run(() => (a.data.free = true))];
      if (o.kind === 's') {
        a.now(
          wait(2.4, 'work'),
          run(() => {
            grills[k].patties = [null];
            a.hold('burger');
          }),
          go(P(sp.x, 3.6)),
          run(() => a.walkTo(P(clamp(o.who.x, 3, 5.6), 4.55))),
          run(() => handSalon(a, o)),
          ...back,
        );
      } else {
        a.now(
          wait(2.4, 'work'),
          run(() => {
            grills[k].patties = [null];
            a.hold('bag');
          }),
          go(P(sp.x, 3.6), P(10.55, 3.6), P(10.55, 2.6)),
          run(() => handBag(a, o)),
          go(P(10.55, 3.6)),
          ...back,
        );
      }
    };

    const spawnSalon = () => {
      const c = s.customer();
      c.then(go(s.door, s.inside), run(() => regLine.join(c)));
    };

    w.narrate(
      'intro',
      split
        ? L('A divisória de madeira separa a cozinha: as duas chapas da esquerda só fazem lanches do salão, as duas da direita só sacolas da janela dos motoboys.', 'The wooden divider splits the kitchen: the two left griddles only make salon burgers, the two right ones only delivery bags.')
        : L('Quatro chapeiros, um trilho só. Comandas do salão (vermelhas) e da janela dos motoboys (verdes) entram na mesma fila.', 'Four grill cooks, one rail. Salon tickets (red) and delivery-window tickets (green) join the same queue.'),
      split
        ? L('Bulkhead: cada tipo de tráfego tem seu próprio pool de capacidade reservada.', 'Bulkhead: each traffic type gets its own pool of reserved capacity.')
        : L('Pool compartilhado: qualquer recurso livre atende qualquer requisição, em ordem de chegada.', 'Shared pool: any free resource serves any request, in arrival order.'),
    );

    return {
      act(id) {
        if (id !== 'flood') return;
        floodLeft += 14;
        w.narrate(
          'flood',
          L('Começou a chover e os pedidos de entrega dispararam: uma fila de motos está encostando na janela lateral.', 'It started raining and delivery orders exploded: a line of motorbikes is pulling up at the side window.'),
          L('Pico em um único tipo de tráfego (o vizinho barulhento): agora vemos se ele contamina o resto.', 'A spike in a single traffic type (the noisy neighbor): now we see whether it contaminates the rest.'),
          'warn',
          2,
        );
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 1.05); n > 0; n--) {
          if (w.chance(0.3)) arriveBike();
          else spawnSalon();
        }
        if (floodLeft > 0) w.every('flood', 0.45, () => {
          if (floodLeft > 0 && arriveBike()) floodLeft--;
        });

        // motorbikes drive up the alley, park, and leave
        for (const b of [...bikes]) {
          if (b.state === 'in') {
            b.prop.y -= dt * 4;
            if (b.prop.y <= b.slot.cy - 0.5) {
              b.prop.y = b.slot.cy - 0.5;
              b.state = 'parked';
              riderArrives(b);
            }
          } else if (b.state === 'out') {
            b.prop.y += dt * 4;
            if (b.prop.y > 11.6) {
              w.remove(b.prop);
              b.slot.used = false;
              bikes.splice(bikes.indexOf(b), 1);
            }
          }
        }

        // salon register
        reg.busy = !!regCur;
        if (!regCur) {
          const c = regLine.frontReady();
          if (c) {
            regCur = c;
            regT = 0.9;
            cashier.pose = 'work';
          }
        } else {
          regT -= dt;
          if (regT <= 0) {
            const c = regCur;
            regCur = null;
            cashier.pose = undefined;
            regLine.leave(c);
            orderNo++;
            const o: KitchenOrder = { kind: 's', who: c, t0: w.t, n: orderNo % 100 };
            c.data.order = o;
            c.data.waited = 0;
            c.mood = 'ok';
            c.hold('ticket', COLORS.red, String(o.n));
            pickLine.join(c);
            enqueue(o);
          }
        }

        // cooks
        for (const a of cooks) {
          if (!a.data.free) {
            const k = a.data.k as number;
            const left = (a.data.cookUntil as number) - w.t;
            if (left > 0) {
              grills[k].patties = [{ c: 0.2 + (1 - left / 2.4) * 0.6 }];
              if (w.chance(dt * 2)) w.puff('steam', P(spots[k].x, 1.5), 1.1, 1);
            }
            continue;
          }
          const o = take(a.data.k as number);
          if (o) startJob(a, o);
        }

        // rails mirror the queues
        if (split) {
          railS.tickets = salonQ.slice(0, 6).map(ticketOf);
          railD!.tickets = delivQ.slice(0, 6).map(ticketOf);
        } else railS.tickets = shared.slice(0, 12).map(ticketOf);

        const salonWaiting = (split ? salonQ : shared).filter((o) => o.kind === 's');
        const deliveryWaiting = (split ? delivQ : shared).filter((o) => o.kind === 'd');
        const oldestSalon = salonWaiting.length ? w.t - salonWaiting[0].t0 : 0;
        const onBags = cooks.filter((a) => !a.data.free && (a.data.job as KitchenOrder).kind === 'd').length;
        if (!split && onBags >= 3 && oldestSalon > 8) {
          const ahead = shared.indexOf(salonWaiting[0]);
          w.narrate(
            'starve',
            L(
              `${onBags} dos 4 chapeiros estão fazendo sacolas de entrega. A comanda do salão mais antiga espera há ${Math.round(oldestSalon)} s, com ${ahead} comandas de motoboy na frente dela no trilho.`,
              `${onBags} of the 4 cooks are making delivery bags. The oldest salon ticket has waited ${Math.round(oldestSalon)} s, with ${ahead} rider tickets ahead of it on the rail.`,
            ),
            L('Sem isolamento, o tráfego de entregas ocupou o pool compartilhado e o salão passa fome: o vizinho barulhento derrubou quem não tinha nada a ver com o pico.', 'Without isolation, delivery traffic took over the shared pool and the salon starves: the noisy neighbor took down traffic that had nothing to do with the spike.'),
            'bad',
            12,
          );
        }
        const avgWait = recentWaits.length ? recentWaits.reduce((a, b) => a + b, 0) / recentWaits.length : 0;
        if (split && deliveryWaiting.length >= 5) {
          w.narrate(
            'contained',
            L(
              `Do lado das entregas há ${deliveryWaiting.length} sacolas na fila, mas o salão segue no ritmo normal: o lanche sai em cerca de ${Math.max(3, Math.round(avgWait))} s.`,
              `The delivery side has ${deliveryWaiting.length} bags queued, but the salon keeps its normal pace: burgers come out in about ${Math.max(3, Math.round(avgWait))} s.`,
            ),
            L('O bulkhead conteve o pico: só o compartimento saturado degrada; o outro mantém a sua capacidade reservada.', 'The bulkhead contained the spike: only the saturated compartment degrades; the other keeps its reserved capacity.'),
            'good',
            14,
          );
        }
        if (split && deliveryWaiting.length >= 4 && salonQ.length === 0 && cooks[0].data.free && cooks[1].data.free) {
          w.narrate(
            'idle-cost',
            L(
              `Os dois chapeiros do salão estão com a chapa livre, mas do outro lado da divisória há ${deliveryWaiting.length} sacolas esperando, e a divisória não deixa ninguém ajudar.`,
              `Both salon cooks have an idle griddle, but across the divider ${deliveryWaiting.length} bags are waiting, and the divider lets nobody help.`,
            ),
            L('O custo do bulkhead: capacidade reservada pode ficar ociosa enquanto o outro compartimento está saturado. Dimensionar os pools é um compromisso.', 'The cost of bulkheads: reserved capacity can sit idle while the other compartment is saturated. Sizing the pools is a trade-off.'),
            'info',
            18,
          );
        }
        if (windowLine.length >= 7) {
          const r = w.pick(windowLine.members);
          if (w.chance(dt * 0.6)) r.say(L('Vai demorar? Tá chovendo!', 'Will it take long? It’s raining!'), 1.6);
        }

        // patience
        for (const c of [...regLine.members]) {
          if (c === regCur) continue;
          if (patience(w, c, 26, dt) && c.data.waited > 38) {
            regLine.leave(c);
            c.data.done = true;
            s.out(c);
            salonGaveUp++;
          }
        }
        for (const c of [...pickLine.members]) {
          if (patience(w, c, 16, dt) && c.data.waited > 26) {
            pickLine.leave(c);
            c.data.done = true;
            c.drop();
            dequeueGone(c.data.order as KitchenOrder);
            s.out(c);
            salonGaveUp++;
            w.narrate(
              'gave-up',
              L('Um cliente do salão desistiu de esperar o lanche no balcão e foi embora.', 'A salon customer gave up waiting for the burger at the counter and left.'),
              L('Requisições de um tráfego que não tinha pico estourando o prazo por causa do outro: falha em cascata entre vizinhos.', 'Requests from traffic that had no spike miss their deadline because of the other: cascading failure between neighbors.'),
              'bad',
              10,
            );
          }
        }
        for (const r of [...windowLine.members]) {
          if (patience(w, r, 45, dt) && r.data.waited > 70) {
            windowLine.leave(r);
            r.data.done = true;
            r.drop();
            dequeueGone(r.data.order as KitchenOrder);
            ridersGaveUp++;
            riderLeave(r);
          }
        }

        w.stat('salon', L('Lanches do salão', 'Salon burgers'), salonServed, 'good');
        w.stat('bags', L('Sacolas de entrega', 'Delivery bags'), bagsOut, 'good');
        w.stat('wait', L('Espera do salão (s)', 'Salon wait (s)'), Math.round(Math.max(avgWait, oldestSalon)), avgWait > 14 || oldestSalon > 14 ? 'bad' : avgWait > 8 ? 'warn' : 'good');
        w.stat('riders', L('Motos na janela', 'Riders at the window'), windowLine.length, windowLine.length >= 6 ? 'warn' : undefined);
        w.stat('gave', L('Desistiram no salão', 'Salon gave up'), salonGaveUp, salonGaveUp ? 'bad' : undefined);
        void ridersGaveUp;
      },
    };
  },
};

export const FALHAS_SCENARIOS: ScenarioDef[] = [milkshake, telefonePadaria, maquininha, calha, janelaMotoboy];
