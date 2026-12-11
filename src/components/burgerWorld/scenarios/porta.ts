import type { Prop, ScenarioDef, Ticket } from '../engine/types';
import { L, P } from '../engine/types';
import { COLORS, counterRow, patience, Seating, shop, staff } from '../engine/kit';
import { Actor, go, Line, run, until, wait } from '../engine/world';

// ------------------------------------------------------------------ load balancer
export const balanceamento: ScenarioDef = {
  id: 'balanceamento',
  group: 'porta',
  icon: '🧑‍💼',
  title: L('Recepcionista e três caixas', 'Host and three registers'),
  simulators: ['load-balancer'],
  concepts: ['Load Balancer', 'Round Robin', 'Least Connections', 'IP Hash / Sticky Sessions', 'Head-of-line blocking'],
  size: { w: 16, h: 12 },
  modes: [
    {
      id: 'rr',
      label: L('Rodízio fixo', 'Round robin'),
      kitchen: L(
        'O recepcionista da porta aponta mecanicamente: Caixa 1, Caixa 2, Caixa 3, e recomeça. Ele não olha para as filas.',
        'The host at the door points mechanically: Register 1, Register 2, Register 3, and starts over. He never looks at the lines.',
      ),
      system: L(
        'Round Robin: o balanceador distribui requisições em sequência fixa, sem considerar a carga atual de cada servidor.',
        'Round Robin: the balancer hands out requests in a fixed sequence, ignoring each server’s current load.',
      ),
    },
    {
      id: 'lc',
      label: L('Fila mais curta', 'Least connections'),
      kitchen: L(
        'Antes de apontar, o recepcionista conta quantas pessoas há em cada fila e manda o cliente para o balcão mais livre.',
        'Before pointing, the host counts the people in each line and sends the customer to the emptiest register.',
      ),
      system: L(
        'Least Connections: cada requisição nova vai para o servidor com menos conexões ativas, absorvendo requisições lentas.',
        'Least Connections: each new request goes to the server with the fewest active connections, absorbing slow requests.',
      ),
    },
    {
      id: 'hash',
      label: L('Comanda aberta', 'Open tab (hash)'),
      kitchen: L(
        'Como no boteco: quem abriu comanda (a cor no peito mostra em qual caixa) volta sempre ao mesmo caixa para pedir mais e para pagar, porque a comanda de papel está guardada lá.',
        'Like a bar tab: customers who opened a tab (the colour on their chest shows at which register) always go back to that same register to order more and to pay, because the paper tab is kept there.',
      ),
      system: L(
        'Hash / afinidade de sessão: a mesma chave (cliente, IP, sessão) cai sempre no mesmo servidor, que guarda o estado local.',
        'Hash / session affinity: the same key (client, IP, session) always lands on the same server, which keeps local state.',
      ),
    },
  ],
  actions: [{ id: 'family', icon: '👨‍👩‍👧', label: L('Mandar cliente indeciso para o Caixa 1', 'Send an indecisive family to Register 1') }],
  build(w, mode) {
    const s = shop(w, { sign: L('Hamburgueria Dinamos', 'Dinamos Burgers'), windows: [1.5, 11] });
    s.roomProp.zones = [{ x: 1, y: 1, w: 14, d: 2, floor: 'kitchen' }];
    counterRow(w, 2, 1, 12, 'x');
    const grills = [3, 6, 9, 12].map((x, i) =>
      w.add<Prop>({ kind: i === 1 ? 'fryer' : 'griddle', x, y: 1, patties: [{ c: 0.4 }, { c: 0.8 }], busy: true }),
    );
    staff(w, 'cook', P(4.5, 2.4)).pose = 'work';
    staff(w, 'cook', P(10.5, 2.4)).pose = 'work';
    counterRow(w, 1, 3, 14, 'x', 'red');
    w.add({ kind: 'plant', x: 14, y: 7.6 });
    w.add({ kind: 'lamp', x: 7, y: 5 });
    const xs = [3, 7, 12];
    const colorOf = [COLORS.blue, COLORS.lettuce, COLORS.orange];
    const regs = xs.map((x, i) => {
      const reg = w.add<Prop>({ kind: 'register', x, y: 3, z: 0.9, label: String(i + 1) });
      w.add({ kind: 'sign', x: x - 0.2, y: 3, z: 1.75, len: 1.4, text: L(`Caixa ${i + 1}`, `Register ${i + 1}`) });
      if (mode === 'hash') w.add({ kind: 'cards', x: x + 1, y: 3, z: 0.9, n: 6, colors: Array(6).fill(colorOf[i]) });
      const cashier = staff(w, 'cashier', P(x + 0.5, 2.45));
      const bend = i === 0 ? [P(x + 0.5, 6.9), P(x - 0.8, 7.6), P(x - 0.8, 8.8)] : i === 1 ? [P(x + 0.5, 6.6), P(x - 1.4, 7.3), P(x - 2.4, 8.4)] : [P(x + 0.5, 6.9), P(x + 1.8, 7.6), P(x + 1.8, 8.8)];
      const line = new Line([P(x + 0.5, 4.4), ...bend], 0.68);
      return { i, x, reg, cashier, line, current: null as Actor | null, left: 0 };
    });
    void grills;
    const hostSpot = P(9.3, 7.9);
    const host = staff(w, 'host', P(9.9, 8.1));
    const askSpot = P(8.6, 8.2);
    let rr = 0;
    let served = 0;
    let gaveUp = 0;

    const choose = (c: Actor): number => {
      if (c.data.forceFirst) return 0;
      if (mode === 'rr') {
        const k = rr;
        rr = (rr + 1) % 3;
        return k;
      }
      if (mode === 'lc') {
        let best = 0;
        regs.forEach((r, k) => {
          const load = r.line.length + (r.current ? 0 : 0);
          const bestLoad = regs[best].line.length;
          if (load < bestLoad) best = k;
        });
        return best;
      }
      return c.data.group as number;
    };

    const routeCustomer = (c: Actor) => {
      const k = choose(c);
      const r = regs[k];
      host.face(P(r.x, 3)).pose = 'point';
      host.say(L(`Caixa ${k + 1}, por favor!`, `Register ${k + 1}, please!`), 1.4);
      const loads = regs.map((x) => x.line.length);
      const min = Math.min(...loads);
      if (mode === 'rr' && loads[k] >= min + 3) {
        w.narrate(
          'rr-blind',
          L(
            `O recepcionista mandou mais um cliente para o Caixa ${k + 1} só porque “era a vez dele”, mesmo com ${loads[k]} pessoas paradas ali e outro caixa com ${min}.`,
            `The host sent another customer to Register ${k + 1} just because “it was its turn”, with ${loads[k]} people stuck there and another register at ${min}.`,
          ),
          L(
            'Round Robin é cego para a carga: um servidor lento continua recebendo 1/N das requisições e sua fila (latência) dispara, enquanto os outros ficam ociosos.',
            'Round Robin is load-blind: a slow server keeps receiving 1/N of the requests and its queue (latency) explodes while the others sit idle.',
          ),
          'warn',
          10,
        );
      }
      if (mode === 'rr' && loads[k] < min + 3) {
        w.narrate(
          'rr-turn',
          L(
            `“Caixa ${k + 1}!” O recepcionista aponta sempre na mesma ordem (1, 2, 3, 1…), sem olhar o tamanho das filas (${loads.join(' · ')}).`,
            `“Register ${k + 1}!” The host always points in the same order (1, 2, 3, 1…), without looking at the lines (${loads.join(' · ')}).`,
          ),
          L(
            'Round Robin: cada nova requisição vai para o próximo servidor da lista. Simples e justo quando servidores e requisições são parecidos.',
            'Round Robin: each new request goes to the next server on the list. Simple and fair when servers and requests are alike.',
          ),
          'info',
          18,
        );
      }
      if (mode === 'lc' && Math.max(...loads) - min < 2) {
        w.narrate(
          'lc-even',
          L(
            `O recepcionista dá uma olhada nas três filas (${loads.join(' · ')}) antes de apontar: elas crescem por igual.`,
            `The host glances at the three lines (${loads.join(' · ')}) before pointing: they grow evenly.`,
          ),
          L(
            'Least Connections consulta a carga atual de cada instância a cada decisão, o que mantém as filas equilibradas mesmo com custos variados.',
            'Least Connections checks each instance’s current load on every decision, keeping queues balanced even with uneven costs.',
          ),
          'info',
          18,
        );
      }
      if (mode === 'lc' && Math.max(...loads) - min >= 2) {
        w.narrate(
          'lc-pick',
          L(
            `O recepcionista contou as filas (${loads.join(' · ')}) e mandou o cliente para o Caixa ${k + 1}, o mais livre.`,
            `The host counted the lines (${loads.join(' · ')}) and sent the customer to Register ${k + 1}, the emptiest.`,
          ),
          L(
            'Least Connections usa o estado atual (conexões abertas) para decidir; um servidor travado por uma requisição pesada para de receber tráfego novo.',
            'Least Connections uses live state (open connections) to decide; a server stuck on a heavy request stops receiving new traffic.',
          ),
          'good',
          12,
        );
      }
      if (mode === 'hash' && c.data.group !== undefined) {
        w.narrate(
          'hash-sticky',
          L(
            `Ficha ${['azul', 'verde', 'laranja'][k]} na camisa: a comanda da mesa está guardada no Caixa ${k + 1}, então o cliente volta sempre para lá.`,
            `${['Blue', 'Green', 'Orange'][k]} ticket on the shirt: the table’s tab is kept at Register ${k + 1}, so the customer always returns there.`,
          ),
          L(
            'Com hash por chave, a mesma sessão cai sempre no mesmo servidor, que já tem o estado em memória. O preço: uma chave muito popular sobrecarrega um único nó.',
            'With key hashing the same session always reaches the same server, which already holds its state. The price: one hot key overloads a single node.',
          ),
          'info',
          14,
        );
        if (loads[k] >= min + 3) {
          w.narrate(
            'hash-hot',
            L(
              `O Caixa ${k + 1} está lotado, mas quem tem comanda ${['azul', 'verde', 'laranja'][k]} não pode ir a outro caixa: a comanda de papel não está lá.`,
              `Register ${k + 1} is packed, but ${['blue', 'green', 'orange'][k]}-tab customers can’t go elsewhere: their paper tab isn’t there.`,
            ),
            L('Hot key: afinidade impede redistribuir carga. Mover a sessão exige migrar o estado (ou usar estado compartilhado).', 'Hot key: affinity prevents spreading load. Moving the session means migrating its state (or sharing it).'),
            'warn',
            14,
          );
        }
      }
      c.then(run(() => r.line.join(c)), until(() => c.data.served === true));
    };

    const spawn = (opts: { family?: boolean } = {}) => {
      const group = mode === 'hash' ? (opts.family ? 0 : Math.floor(w.random() * 3)) : undefined;
      const c = s.customer({ shirt: undefined });
      c.data.group = group;
      if (group !== undefined) c.badge = colorOf[group];
      c.data.slow = !opts.family && w.chance(0.17);
      c.data.service = opts.family ? 13 : c.data.slow ? w.between(8, 11) : w.between(3.5, 6);
      if (opts.family) {
        c.data.forceFirst = true;
        c.data.family = true;
        const kids = [s.customer({ kid: true, side: 'l' }), s.customer({ kid: true, side: 'l' })];
        c.x = kids[0].x - 0.4;
        c.data.kids = kids;
        kids.forEach((kid, n) => {
          kid.x = c.x - 0.5 - n * 0.4;
          kid.data.follow = c;
          kid.data.offset = n + 1;
        });
      }
      c.then(go(s.door, s.inside, askSpot), until(() => !host.data.busy), run(() => {
        host.data.busy = true;
      }), wait(0.5, 'talk'), run(() => {
        host.data.busy = false;
        routeCustomer(c);
      }));
      return c;
    };

    w.narrate(
      'intro',
      L('As portas abriram. O recepcionista recebe cada cliente na entrada e aponta para um dos três caixas.', 'Doors open. The host greets each customer at the entrance and points to one of three registers.'),
      L('O recepcionista é o balanceador de carga; os caixas são instâncias idênticas do mesmo serviço.', 'The host is the load balancer; the registers are identical instances of the same service.'),
    );

    return {
      act(id) {
        if (id === 'family') {
          spawn({ family: true });
          w.narrate(
            'family',
            L('Uma família indecisa entrou e foi mandada ao Caixa 1: vão escolher lanche por lanche e pagar contando moedas.', 'An indecisive family came in and was sent to Register 1: they’ll pick burger by burger and pay counting coins.'),
            L('Uma requisição pesada ocupa um servidor por muito tempo. Quem estiver atrás dela na mesma fila espera (head-of-line blocking).', 'One heavy request occupies a server for a long time. Everyone queued behind it waits (head-of-line blocking).'),
            'warn',
            2,
          );
        }
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 1.15); n > 0; n--) spawn();
        if (host.pose === 'point' && !host.bubble) host.pose = undefined;
        // kids follow the parent at a short distance
        for (const a of w.actors) {
          const p = a.data.follow as Actor | undefined;
          if (!p) continue;
          if (p.gone) {
            a.gone = true;
            continue;
          }
          const tx = p.x - 0.35 * a.data.offset;
          const ty = p.y + 0.3 * a.data.offset;
          if (Math.hypot(a.x - tx, a.y - ty) > 0.25) a.walkTo(P(tx, ty));
        }
        for (const r of regs) {
          r.reg.busy = !!r.current;
          r.reg.open = !!r.current && r.current.data.family;
          if (!r.current) {
            const c = r.line.frontReady();
            if (c) {
              r.current = c;
              c.data.left = c.data.service;
              r.cashier.pose = 'work';
              if (c.data.family || c.data.slow) c.pose = 'count';
              if (c.data.slow) {
                w.narrate(
                  'slow',
                  L(
                    `No Caixa ${r.i + 1}, um cliente resolveu pagar contando moedinha por moedinha. Quem está atrás dele não anda.`,
                    `At Register ${r.i + 1}, a customer decided to pay coin by coin. Nobody behind him moves.`,
                  ),
                  L(
                    'Requisições não custam todas o mesmo: algumas ocupam a instância muito mais tempo. É aí que a estratégia de distribuição faz diferença.',
                    'Requests are not equally expensive: some hold an instance far longer. That is where the distribution strategy matters.',
                  ),
                  'warn',
                  14,
                );
              }
            }
          } else {
            const c = r.current;
            c.data.left -= dt;
            if ((c.data.family || c.data.slow) && w.chance(dt * 1.5)) c.think(w.pick(c.data.slow ? ['🪙', '🪙', '⏳'] : ['🤔', '🪙', '❓']), 1.2);
            if (c.data.left <= 0) {
              r.line.leave(c);
              r.current = null;
              r.cashier.pose = undefined;
              c.pose = undefined;
              c.data.served = true;
              c.mood = c.mood === 'angry' ? 'angry' : 'happy';
              c.hold('bag');
              s.out(c, [P(c.x, 5.6)]);
              served++;
            }
          }
          for (const c of r.line.members) {
            if (c === r.current) continue;
            if (patience(w, c, 22, dt) && c.data.waited > 34) {
              r.line.leave(c);
              s.out(c);
              c.data.served = true;
              gaveUp++;
              w.narrate(
                'gave-up',
                L(`Um cliente cansou de esperar na fila do Caixa ${r.i + 1} e foi embora sem comer.`, `A customer got tired of waiting in Register ${r.i + 1}’s line and left hungry.`),
                L('Requisição abandonada por timeout do cliente: o trabalho na fila foi perdido e o usuário viu erro.', 'Request abandoned by a client timeout: the queued work was lost and the user saw an error.'),
                'bad',
                10,
              );
            }
          }
        }
        w.stat('served', L('Clientes atendidos', 'Customers served'), served, 'good');
        w.stat('gave', L('Desistiram', 'Gave up'), gaveUp, gaveUp ? 'bad' : undefined);
        w.stat('lines', L('Filas (C1 · C2 · C3)', 'Lines (R1 · R2 · R3)'), regs.map((r) => r.line.length).join(' · '));
      },
    };
  },
};

// ------------------------------------------------------------------ rate limiting
export const limite: ScenarioDef = {
  id: 'limite',
  group: 'porta',
  icon: '🧺',
  title: L('Cestinhas, timer e lousa de pedidos', 'Baskets, a timer and the order board'),
  simulators: ['rate-limiter'],
  concepts: ['Rate Limiting', 'Token Bucket', 'Leaky Bucket', 'Sliding Window', '429 / Retry-After'],
  size: { w: 16, h: 12 },
  modes: [
    {
      id: 'token',
      label: L('Cestinhas vermelhas', 'Red baskets'),
      kitchen: L(
        'Só se abre pedido com uma cestinha vermelha da pilha (máx. 10). Uma auxiliar de copa traz uma cestinha limpa a cada poucos segundos.',
        'An order can only be opened with a red basket from the stack (max 10). A dish helper brings one clean basket every few seconds.',
      ),
      system: L(
        'Token Bucket: cada requisição consome um token; tokens são repostos a taxa constante até a capacidade do balde. Rajadas curtas passam, abusos esperam.',
        'Token Bucket: each request spends a token; tokens refill at a constant rate up to the bucket’s capacity. Short bursts pass, abuse waits.',
      ),
    },
    {
      id: 'leaky',
      label: L('Expedidor no ritmo do timer', 'Expediter on a timer'),
      kitchen: L(
        'O caixa prende as comandas no trilho da passagem (cabem 8). O expedidor só solta uma comanda para a chapa a cada volta do timer de cozinha, no ritmo que a chapa aguenta. Trilho cheio, o caixa não aceita mais pedidos.',
        'The cashier clips tickets on the pass rail (room for 8). The expediter only releases one ticket to the grill each time the kitchen timer goes round, at the pace the grill can keep. Rail full, the cashier takes no more orders.',
      ),
      system: L(
        'Leaky Bucket: as requisições entram numa fila de tamanho fixo e saem a taxa constante. Suaviza picos; quando a fila enche, novas requisições são recusadas.',
        'Leaky Bucket: requests enter a fixed-size queue and leave at a constant rate. It smooths spikes; once full, new requests are rejected.',
      ),
    },
    {
      id: 'window',
      label: L('Lousa dos últimos 20 s', 'Last-20-seconds board'),
      kitchen: L(
        'Como o limite de pedidos por período que os apps de delivery oferecem aos restaurantes: a cada pedido aceito, o caixa anota a hora na lousa. Com 6 pedidos nos últimos 20 segundos, ele pede ao próximo cliente que espere; anotações com mais de 20 s são apagadas.',
        'Like the orders-per-period cap delivery apps offer restaurants: for every accepted order the cashier writes the time on the board. With 6 orders in the last 20 seconds he asks the next customer to wait; entries older than 20 s get erased.',
      ),
      system: L(
        'Sliding Window: conta as requisições dentro de uma janela móvel de tempo. Diferente da janela fixa, não permite o dobro do limite na virada do minuto.',
        'Sliding Window: counts requests inside a moving time window. Unlike a fixed window it doesn’t allow twice the limit at the minute boundary.',
      ),
    },
  ],
  actions: [{ id: 'bus', icon: '🚌', label: L('Chegou um ônibus de excursão', 'An excursion bus arrived') }],
  build(w, mode) {
    const s = shop(w, { sign: L('Hamburgueria Dinamos', 'Dinamos Burgers'), windows: [2] });
    s.roomProp.zones = [{ x: 1, y: 1, w: 14, d: 2.2, floor: 'kitchen' }];
    counterRow(w, 2, 1, 7, 'x');
    w.add({ kind: 'griddle', x: 3, y: 1, patties: [{ c: 0.5 }, { c: 0.2 }, null, { c: 0.7 }] });
    w.add({ kind: 'fryer', x: 5, y: 1, busy: true });
    const cookA = staff(w, 'cook', P(3.6, 2.4));
    const cookB = staff(w, 'cook', P(5.6, 2.4));
    counterRow(w, 2, 3.4, 8, 'x', 'red');
    const reg = w.add<Prop>({ kind: 'register', x: 4, y: 3.4, z: 0.9 });
    const cashier = staff(w, 'cashier', P(4.5, 2.9));
    w.add({ kind: 'sign', x: 3.8, y: 3.4, z: 1.75, len: 1.4, text: L('Caixa', 'Register') });
    const line = new Line([P(4.5, 4.9), P(4.5, 6.6), P(6.2, 6.6), P(7.4, 7.4)], 0.66);
    const waitLine = new Line([P(10.2, s.walk + 0.15), P(15.2, s.walk + 0.15)], 0.62);
    const seating = new Seating(w, [P(12.2, 5.4), P(12.2, 7.4), P(14, 6.4)]);
    w.add({ kind: 'plant', x: 14, y: 4 });
    let served = 0;
    let refused = 0;
    let kitchenLoad = 0;

    // --- mode specific furniture
    const stack = w.add<Prop>({ kind: 'baskets', x: 8, y: 6.2, n: 10, max: 10, hidden: mode !== 'token' });
    const stackCounter = mode === 'token' ? counterRow(w, 8, 6.2, 1, 'x', 'wood', 0.75) : null;
    if (stackCounter) stack.z = 0.75;
    const sink = mode === 'token' ? w.add<Prop>({ kind: 'crate', x: 11, y: 3.2, color: '#9fb4c4', s: 0.7, label: L('Pia', 'Sink') }) : null;
    const aux = mode === 'token' ? staff(w, 'runner', P(11.5, 4.3), 2.2) : null;
    const pass = mode === 'leaky' ? w.add<Prop>({ kind: 'pass', x: 7, y: 2.6, len: 2.2, tickets: [] as Ticket[], turn: 0 }) : null;
    if (pass) w.add({ kind: 'sign', x: 7.1, y: 2.6, z: 1.8, len: 2, text: L('Passagem (máx. 8)', 'Pass rail (max 8)') });
    const crank = mode === 'leaky' ? staff(w, 'chef', P(9.7, 2.2)) : null;
    if (crank) {
      crank.look = { ...crank.look, hat: 'tall' };
      crank.data.name = L('Expedidor', 'Expediter');
    }
    const board = mode === 'window' ? w.add<Prop>({ kind: 'chalk', x: 6.2, y: 3.4, z: 1.0, len: 1.8, h: 1.0, title: L('Pedidos (20 s)', 'Orders (20 s)'), lines: [] }) : null;
    const marks: number[] = [];
    const LIMIT = 6;
    const WINDOW = 20;

    const admitMsg = () => {
      if (mode === 'token') {
        w.narrate(
          'token-empty',
          L('A pilha de cestinhas acabou. O próximo cliente fica do lado de fora esperando a auxiliar trazer uma cestinha limpa.', 'The basket stack ran out. The next customer waits outside for the helper to bring a clean basket.'),
          L('Balde de tokens vazio: a requisição é recusada (HTTP 429) ou espera o próximo token. A taxa de reposição define a vazão sustentada.', 'Empty token bucket: the request is rejected (HTTP 429) or waits for the next token. The refill rate defines sustained throughput.'),
          'warn',
        );
      }
    };

    // Baskets promised to customers already walking from the door to the stack.
    let reserved = 0;
    const canAdmit = (): boolean => (mode === 'token' ? (stack.n as number) - reserved > 0 : true);

    const enter = (c: Actor) => {
      c.then(
        go(s.door),
        run(() => {
          if (waitLine.length > 0 || !canAdmit()) {
            waitLine.join(c);
            admitMsg();
            c.think('🧺', 2);
          }
        }),
        until((dt) => {
          if (!waitLine.has(c)) return true;
          if (waitLine.front === c && canAdmit() && c.path.length === 0) {
            waitLine.leave(c);
            return true;
          }
          if (patience(w, c, 14, dt) && c.data.waited > 24) {
            waitLine.leave(c);
            refused++;
            w.narrate(
              'refused',
              L('Um cliente cansou de esperar do lado de fora e foi embora.', 'A customer got tired of waiting outside and left.'),
              L('Requisições limitadas viram erro para o cliente. O limitador protege a cozinha ao custo de recusar parte da demanda.', 'Limited requests become client errors. The limiter protects the kitchen at the cost of refusing part of the demand.'),
              'bad',
            );
            c.leave(s.right);
          }
          return false;
        }),
        run(() => {
          if (mode === 'token') {
            reserved++;
            c.now(
              go(s.inside, P(8.5, 7.1)),
              run(() => {
                reserved--;
                stack.n = Math.max(0, stack.n - 1);
                c.hold('basket');
                if (stack.n === 0) admitMsg();
              }),
              run(() => line.join(c)),
              until(() => !!c.data.done),
            );
          } else c.now(go(s.inside), run(() => line.join(c)), until(() => !!c.data.done));
        }),
      );
    };

    // auxiliar loop: wash one basket, carry it to the stack
    if (aux && sink) {
      const loop = () => {
        aux.then(
          go(P(11.5, 4.3)),
          wait(1.1, 'work'),
          until(() => (stack.n as number) < 10),
          run(() => aux.hold('basket')),
          go(P(9.1, 7.1)),
          run(() => {
            stack.n = Math.min(10, stack.n + 1);
            aux.drop();
          }),
          run(loop),
        );
      };
      loop();
    }

    let current: Actor | null = null;
    let left = 0;
    let crankT = 0;
    const kitchenQueue: number[] = [];
    let orderNo = 40;

    w.narrate(
      'intro',
      mode === 'token'
        ? L('Pilha cheia: 10 cestinhas vermelhas no balcão de entrada. Sem cestinha, a cozinha não aceita o pedido.', 'Full stack: 10 red baskets at the entrance. Without a basket the kitchen won’t accept the order.')
        : mode === 'leaky'
          ? L('O trilho da passagem tem lugar para 8 comandas. O expedidor solta uma para a chapa a cada volta do timer, nem mais rápido, nem mais devagar.', 'The pass rail holds 8 tickets. The expediter releases one to the grill each time the timer goes round, no faster and no slower.')
          : L('A lousa ao lado do caixa guarda a hora de cada pedido aceito nos últimos 20 segundos.', 'The board by the register keeps the time of every order accepted in the last 20 seconds.'),
      L('O controle de entrada protege a cozinha (o serviço) de picos que ela não conseguiria atender.', 'Admission control protects the kitchen (the service) from spikes it can’t handle.'),
    );

    return {
      act(id) {
        if (id === 'bus') {
          for (let k = 0; k < 14; k++) {
            const c = s.customer({ side: 'r' });
            c.x += k * 0.35;
            enter(c);
          }
          w.narrate(
            'bus',
            L('Um ônibus de excursão parou na porta: 14 pessoas querem pedir ao mesmo tempo.', 'An excursion bus pulled up: 14 people want to order at once.'),
            mode === 'token'
              ? L('Rajada: a capacidade do balde (10) absorve os primeiros; o 11º depende da taxa de reposição.', 'Burst: the bucket capacity (10) absorbs the first ones; the 11th depends on the refill rate.')
              : mode === 'leaky'
                ? L('Rajada: a fila absorve até 8; o resto é recusado. A cozinha continua no mesmo ritmo constante.', 'Burst: the queue absorbs up to 8; the rest is rejected. The kitchen keeps the same constant pace.')
                : L('Rajada: a janela aceita 6 em 20 s; os demais esperam a janela deslizar.', 'Burst: the window accepts 6 per 20 s; the others wait for it to slide.'),
            'warn',
            2,
          );
        }
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 1.1); n > 0; n--) enter(s.customer());
        // sliding window bookkeeping
        if (board) {
          while (marks.length && w.t - marks[0] > WINDOW) {
            marks.shift();
            w.puff('chalk', P(7, 3.5), 1.6, 5);
          }
          board.lines = marks.map((m) => `| ${Math.round(w.t - m)}s`);
          if (marks.length >= LIMIT) board.lines.push({ t: L('cheio!', 'full!'), c: '#ff9a7a' });
        }
        reg.busy = !!current;
        if (!current) {
          const c = line.frontReady();
          if (c) {
            if (mode === 'leaky' && (pass!.tickets as Ticket[]).length >= 8) {
              line.leave(c);
              c.data.done = true;
              refused++;
              cashier.say(L('Cozinha lotada, desculpe!', 'Kitchen is full, sorry!'), 1.8);
              c.mood = 'angry';
              s.out(c);
              w.narrate(
                'leaky-full',
                L('O trilho da passagem está com 8 comandas. O caixa recusa o pedido até o expedidor soltar mais uma para a chapa.', 'The pass rail is holding 8 tickets. The cashier refuses the order until the expediter releases another one to the grill.'),
                L('Leaky Bucket cheio: o excesso transborda (requisição descartada). A saída continua constante.', 'Leaky Bucket full: the excess overflows (request dropped). Output stays constant.'),
                'bad',
              );
            } else if (mode === 'window' && marks.length >= LIMIT) {
              cashier.say(L('Um instante, por favor!', 'One moment, please!'), 1.4);
              w.narrate(
                'window-full',
                L(`Já há ${LIMIT} pedidos anotados nos últimos 20 segundos. O caixa pede ao cliente que espere a anotação mais antiga passar dos 20 s.`, `There are already ${LIMIT} orders on the board from the last 20 seconds. The cashier asks the customer to wait until the oldest entry is over 20 s old.`),
                L(`Limite da janela deslizante atingido: Retry-After ≈ ${Math.max(1, Math.round(WINDOW - (w.t - marks[0])))} s, quando a requisição mais antiga sair da janela.`, `Sliding-window limit reached: Retry-After ≈ ${Math.max(1, Math.round(WINDOW - (w.t - marks[0])))} s, when the oldest request leaves the window.`),
                'warn',
              );
            } else {
              current = c;
              left = w.between(1.4, 2.2);
              cashier.pose = 'work';
              if (mode === 'window') {
                marks.push(w.t);
                cashier.hold('chalk');
              }
            }
          }
        } else {
          left -= dt;
          if (left <= 0) {
            const c = current;
            current = null;
            cashier.pose = undefined;
            cashier.drop();
            line.leave(c);
            orderNo++;
            if (mode === 'leaky') {
              (pass!.tickets as Ticket[]).push({ n: orderNo % 100 });
            } else kitchenQueue.push(orderNo);
            kitchenLoad++;
            c.data.done = true;
            c.mood = 'happy';
            c.drop().hold('tray');
            if (!seating.dine(c, s)) {
              c.hold('bag');
              s.out(c, [P(c.x + 1.5, c.y + 0.6)]);
            }
            served++;
          }
        }
        // kitchen: leaky mode only receives tickets the expediter releases on the timer
        if (pass && crank) {
          crankT += dt;
          crank.pose = 'work';
          pass.turn = (pass.turn as number) + dt * 3;
          if (crankT >= 2.2) {
            crankT = 0;
            const tk = (pass.tickets as Ticket[]).shift();
            if (tk) {
              kitchenQueue.push(tk.n ?? 0);
              crank.say(L('Vai uma!', 'Ordering!'), 0.8);
            }
          }
        }
        if (kitchenQueue.length) {
          cookA.pose = 'work';
          cookB.pose = 'work';
          w.every('cook', mode === 'leaky' ? 2.2 : 1.6, () => kitchenQueue.shift());
          if (w.chance(dt * 2)) w.puff('steam', P(3.5, 1.5), 1.1, 1);
        } else {
          cookA.pose = cookB.pose = undefined;
        }
        if (kitchenQueue.length > 8) {
          w.narrate(
            'kitchen-pile',
            L('As comandas estão se acumulando na chapa: a cozinha recebe mais do que consegue preparar.', 'Orders are piling up at the grill: the kitchen receives more than it can cook.'),
            L('Sem limite eficaz, a fila interna cresce e a latência de todos piora. O limitador existe para manter a carga abaixo da capacidade.', 'Without effective limiting the internal queue grows and everyone’s latency worsens. The limiter keeps load below capacity.'),
            'warn',
          );
        }
        w.stat('served', L('Pedidos aceitos', 'Orders accepted'), served, 'good');
        w.stat('refused', L('Recusados / desistiram', 'Refused / gave up'), refused, refused ? 'bad' : undefined);
        if (mode === 'token') w.stat('tokens', L('Cestinhas na pilha', 'Baskets on the stack'), `${stack.n}/10`, stack.n === 0 ? 'bad' : stack.n < 4 ? 'warn' : 'good');
        if (mode === 'leaky') w.stat('queue', L('Comandas na passagem', 'Orders at the pass'), `${(pass!.tickets as Ticket[]).length}/8`, (pass!.tickets as Ticket[]).length >= 8 ? 'bad' : undefined);
        if (mode === 'window') w.stat('marks', L('Pedidos na lousa (20 s)', 'Orders on the board (20 s)'), `${marks.length}/${LIMIT}`, marks.length >= LIMIT ? 'warn' : 'good');
        w.stat('kitchen', L('Comandas na cozinha', 'Orders in the kitchen'), kitchenQueue.length, kitchenQueue.length > 8 ? 'warn' : undefined);
        void kitchenLoad;
      },
    };
  },
};
