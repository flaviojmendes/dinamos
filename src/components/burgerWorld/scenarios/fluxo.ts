import type { Prop, ScenarioDef, Ticket } from '../engine/types';
import { L, P, qty } from '../engine/types';
import type { Shop } from '../engine/kit';
import { COLORS, counterRow, customerLook, patience, Seating, shop, staff } from '../engine/kit';
import { Actor, go, Line, run, until, wait } from '../engine/world';

const hhmm = (m: number): string => {
  const mm = Math.floor(m);
  return `${Math.floor(mm / 60)}:${String(((mm % 60) + 60) % 60).padStart(2, '0')}`;
};

// ------------------------------------------------------------------ stream processing
/** Sim seconds per 5-minute block on the restaurant clock. */
const WIN = 12;
const GRACE = (WIN * 2) / 5;
const MPS = 5 / WIN;
const DAY = 40;
const TRAY_COLORS = [COLORS.blue, COLORS.lettuce, COLORS.orange, COLORS.purple];
const TRAY_NAMES = [L('azul', 'blue'), L('verde', 'green'), L('laranja', 'orange'), L('roxa', 'purple')];
const mod4 = (k: number) => ((k % 4) + 4) % 4;

interface RailTicket {
  prop: Prop;
  n: number;
  at: number;
  win: number;
  read: boolean;
  owner: Actor;
}

interface Tray {
  x: number;
  basket: Prop;
  sign: Prop;
  win: number;
  count: number;
  state: 'cur' | 'open' | 'closed';
}

interface Slip {
  n: number;
  win: number;
  at: number;
  rider?: Actor;
}

export const esteira: ScenarioDef = {
  id: 'esteira-de-cinco-minutos',
  group: 'cozinha',
  icon: '🧺',
  title: L('Trilho de comandas e bandejas de 5 minutos', 'Ticket rail and 5-minute trays'),
  simulators: [],
  concepts: [
    'Stream Processing',
    'Tumbling Window',
    'Sliding Window',
    'Watermark',
    'Late Events / Allowed Lateness',
    'Continuous Aggregation',
    'Batch vs Stream Processing',
    'Event Time vs Processing Time',
  ],
  size: { w: 16, h: 11 },
  modes: [
    {
      id: 'fim-do-dia',
      label: L('Conta no fim do dia', 'Count at closing'),
      kitchen: L(
        'Cada comanda usada vai para a caixa do fechamento e o gerente só a conta no fim do dia. A lousa da chapa mostra o plano de ontem; o estoquista só busca carne quando a geladeira esvazia.',
        'Every used ticket goes into the closing box and the manager only counts it at the end of the day. The grill chalkboard shows yesterday’s plan; the stock keeper only fetches meat when the fridge is empty.',
      ),
      system: L(
        'Processamento em lote (batch): os eventos são acumulados e processados de uma vez ao fim do período. O resultado é exato, mas chega tarde demais para reagir a um pico que está acontecendo agora.',
        'Batch processing: events are accumulated and processed at once at the end of the period. The result is exact but arrives too late to react to a spike happening right now.',
      ),
    },
    {
      id: 'janelas',
      label: L('Bandejas de 5 min', '5-minute trays'),
      kitchen: L(
        'Um contador lê cada comanda que passa no trilho e põe um papelzinho por lanche na bandeja dos 5 minutos atuais. A lousa da chapa mostra sempre a última bandeja: o chapeiro pré-aquece e o estoquista traz carne antes do pico.',
        'A tallier reads every ticket sliding along the rail and drops one slip per burger into the tray of the current 5 minutes. The grill chalkboard always shows the latest tray: the grill cook pre-heats and the stock keeper brings meat before the rush.',
      ),
      system: L(
        'Stream processing com janelas fixas (tumbling) de 5 min: cada evento atualiza a agregação assim que chega. A soma das 3 últimas bandejas na lousa é uma janela deslizante de 15 min.',
        'Stream processing with 5-minute tumbling windows: each event updates the aggregate as soon as it arrives. The sum of the last 3 trays on the board is a 15-minute sliding window.',
      ),
    },
    {
      id: 'atrasados',
      label: L('Comandas atrasadas', 'Late tickets'),
      kitchen: L(
        'Cada comanda conta na bandeja da hora escrita nela, não da hora em que chegou. A bandeja anterior fica aberta mais 2 minutos (placa na parede e ampulheta); o que chega depois disso vai para a cesta de atrasados e é anotado à parte.',
        'Each ticket counts in the tray of the time written on it, not the time it arrived. The previous tray stays open 2 more minutes (wall sign and hourglass); anything later goes into the late basket and is noted separately.',
      ),
      system: L(
        'Event time + watermark: a janela só fecha quando o watermark (maior hora vista − atraso permitido) passa do fim dela. Eventos mais atrasados viram late data e vão para um side output, sem alterar um resultado já emitido.',
        'Event time + watermark: a window only closes once the watermark (max time seen − allowed lateness) passes its end. Later events become late data and go to a side output instead of changing an already emitted result.',
      ),
    },
  ],
  actions: [{ id: 'rider', icon: '🛵', label: L('Motoboy Traz Comandas Atrasadas', 'Rider Brings Late Tickets'), modes: ['atrasados'] }],
  build(w, mode) {
    const batch = mode === 'fim-do-dia';
    const late = mode === 'atrasados';
    const s = shop(w, { room: { x: 1, y: 1, w: 14, d: 7 }, doorX: 10.5, sign: L('Lanchonete do Trilho', 'Rail Burger Bar') });
    s.roomProp.zones = [{ x: 1, y: 1, w: 14, d: 3, floor: 'kitchen' }];

    // --- back wall: grill, fridge, prep, trays, walk-in
    const patties: ({ c: number } | null)[] = Array(8).fill(null);
    w.add<Prop>({ kind: 'griddle', x: 2, y: 1, w: 3, d: 1, patties, slots: 8 });
    const fridge = w.add<Prop>({ kind: 'fridge', x: 5, y: 1, boxes: [], label: '🥩' });
    counterRow(w, 6, 1, 2, 'x');
    w.add({ kind: 'board', x: 6, y: 1, z: 0.9 });
    counterRow(w, 8, 1, 4, 'x', 'wood');
    const walkin = w.add<Prop>({ kind: 'walkin', x: 12.3, y: 1, w: 2.5, d: 1.4 });
    const chalk = w.add<Prop>({
      kind: 'chalk',
      x: 2,
      y: 1,
      z: 1.12,
      len: 2.9,
      h: 1.12,
      stale: batch,
      title: batch ? L('Plano (de ontem)', 'Plan (from yesterday)') : L('Próximos 5 min', 'Next 5 min'),
      lines: [],
    });
    const clock = w.add<Prop>({ kind: 'sign', x: 6.05, y: 1, z: 1.8, len: 1.85, hang: false, color: '#2b2b30', text: '' });

    const trays: Tray[] = [8, 9, 10, 11].map((x, i) => ({
      x,
      basket: w.add<Prop>({ kind: 'basket', x, y: 1, z: 0.9, items: 0, item: 'ticket', itemColor: TRAY_COLORS[i], hidden: batch }),
      sign: w.add<Prop>({ kind: 'sign', x: x + 0.05, y: 1, z: 1.32, len: 0.9, h: 0.26, size: 6.5, hang: false, up: !batch, text: '', color: TRAY_COLORS[i] }),
      win: 0,
      count: 0,
      state: 'closed' as Tray['state'],
    }));
    const trayOf = (k: number) => trays[mod4(k)];
    if (!batch) {
      w.add({
        kind: 'sign',
        x: 8.1,
        y: 1,
        z: 1.85,
        len: 3.8,
        color: late ? '#4f8a5b' : undefined,
        text: late ? L('Esperamos até 2 min de atraso', 'We wait up to 2 min for late tickets') : L('Bandejas de 5 minutos', '5-minute trays'),
      });
    } else {
      w.add({ kind: 'book', x: 9.6, y: 1, z: 0.9, label: L('Caderno', 'Ledger'), lines: 6 });
      w.add({ kind: 'sign', x: 8.1, y: 1, z: 1.85, len: 3.8, text: L('Contagem só no fechamento', 'Counting only at closing') });
    }
    const side = w.add<Prop>({
      kind: 'basket',
      x: 7,
      y: 1,
      z: 0.9,
      items: 0,
      item: 'ticket',
      color: batch ? '#b98a55' : '#6b4b2e',
      itemColor: COLORS.red,
      hidden: !batch && !late,
    });
    if (batch) w.add({ kind: 'sign', x: 7.05, y: 1, z: 1.32, len: 0.9, h: 0.26, size: 6, hang: false, text: L('Caixa do dia', 'Day box') });
    if (late) w.add({ kind: 'sign', x: 7.05, y: 1, z: 1.32, len: 0.9, h: 0.26, size: 6, hang: false, color: '#7a2a20', text: L('Atrasados', 'Late') });
    if (!batch && !late) w.add({ kind: 'crate', x: 7, y: 1, z: 0.9, s: 0.5, color: '#e8c27a', label: L('Pães', 'Buns') });

    // --- divider counter with the ticket rail
    counterRow(w, 2, 4, 12, 'x', 'red');
    w.add({ kind: 'rail', x: 5.6, y: 4.5, w: 7.5, z: 1.62, tickets: [], max: 1 });
    const reg = w.add<Prop>({ kind: 'register', x: 12, y: 4, z: 0.9 });
    w.add({ kind: 'floorMark', x: 11.8, y: 5.0, w: 1.4, d: 0.45, color: COLORS.mustard, label: L('Pedidos', 'Order here') });
    w.add({ kind: 'floorMark', x: 3.8, y: 5.0, w: 1.4, d: 0.45, color: COLORS.lettuce, label: L('Retirada', 'Pick-up') });
    const pickupTray = w.add<Prop>({ kind: 'tray', x: 4, y: 4, z: 0.9, items: [] as string[] });
    const hourglass = w.add<Prop>({ kind: 'hourglass', x: 9.2, y: 4, z: 0.9, p: 0, hidden: true });
    const moto = w.add<Prop>({ kind: 'moto', x: 9.0, y: 9.7, hidden: true, color: COLORS.teal });
    w.add({ kind: 'plant', x: 14.1, y: 4.9 });
    w.add({ kind: 'lamp', x: 7.5, y: 5.6 });
    const seating = new Seating(w, [P(1.9, 6.5), P(5.6, 6.8)]);

    // --- staff
    const grillSpot = P(3.5, 2.4);
    const fridgeSpot = P(5.5, 2.4);
    const readSpot = P(10.4, 3.45);
    const chap = staff(w, 'cook', grillSpot);
    chap.data.name = L('Chapeiro', 'Grill cook');
    const mont = staff(w, 'chef', P(5.3, 3.45));
    mont.data.name = L('Montador', 'Assembler');
    const helper = staff(w, batch ? 'manager' : 'advisor', batch ? P(10.1, 2.4) : readSpot);
    helper.data.name = batch ? L('Gerente', 'Manager') : L('Contador de bandejas', 'Tray tallier');
    const stock = staff(w, 'stock', P(13.5, 2.9), 2.7);
    stock.data.name = L('Estoquista', 'Stock keeper');
    const cashier = staff(w, 'cashier', P(12.5, 3.45));

    // --- clock and windows
    let day = 1;
    let dayStart = 0;
    const clockMin = () => 721 + (w.t - (batch ? dayStart : 0)) * MPS;
    const winOfMin = (m: number) => Math.floor((m - 720) / 5);
    const winStart = (k: number) => 720 + 5 * k;
    let curWin = 0;
    let lastClosed = 5;
    let openTray: Tray | null = null;
    let openUntil = -1;
    [4, 5, 5].forEach((c, i) => {
      const tr = trayOf(i - 3);
      tr.win = i - 3;
      tr.count = c;
      tr.state = 'closed';
    });
    trayOf(0).win = 0;
    trayOf(0).count = 2;
    trayOf(0).state = 'cur';

    // batch bookkeeping
    let plan = 3;
    let yTotal = 10;
    let yPeak = '12:05 · 4';
    let boxBurgers = 0;
    let dayHist: number[] = [];
    let closing = false;

    // --- shared state
    let fridgeN = 6;
    const rail: RailTicket[] = [];
    const q: Slip[] = [];
    let served = 0;
    let gaveUp = 0;
    let outages = 0;
    let starving = false;
    let lateOk = 0;
    let lateBasket = 0;
    let pickupCount = 0;
    const waits: number[] = [];

    const ready = () => patties.filter((p) => p && p.c >= 0.72).length;
    const onGrill = () => patties.filter(Boolean).length;
    const pending = () => rail.reduce((a, r) => a + r.n, 0);
    const forecast = () => (batch ? plan : Math.max(lastClosed, trayOf(curWin).count, openTray ? openTray.count : 0));
    const base = () => (batch ? 1 : Math.min(6, Math.ceil(forecast() * 0.5)));
    const want = () => Math.min(8, base() + pending());
    const sum15 = () => trays.filter((t) => t.win >= curWin - 2 && t.win <= curWin).reduce((a, t) => a + t.count, 0);

    const closeTray = (tr: Tray) => {
      const before = lastClosed;
      tr.state = 'closed';
      lastClosed = tr.count;
      if (late) {
        w.narrate(
          'close-late',
          L(
            `Acabou a tolerância de 2 minutos: a bandeja das ${hhmm(winStart(tr.win))} fecha de vez com ${tr.count} lanches e vai para a lousa da chapa.`,
            `The 2-minute grace is over: the ${hhmm(winStart(tr.win))} tray closes for good with ${tr.count} burgers and goes to the grill board.`,
          ),
          L(
            'O watermark passou do fim da janela + atraso permitido: o resultado final é emitido e o estado da janela pode ser descartado.',
            'The watermark passed the end of the window + allowed lateness: the final result is emitted and the window state can be dropped.',
          ),
          'info',
          20,
        );
      }
      if (tr.count >= before + 4 && tr.count >= 7) {
        w.narrate(
          'rush',
          L(
            `A bandeja das ${hhmm(winStart(tr.win))} encheu: ${tr.count} lanches em 5 minutos (a anterior tinha ${before})! A lousa já mostra o pico e o estoquista sai para buscar carne antes de faltar.`,
            `The ${hhmm(winStart(tr.win))} tray filled up: ${tr.count} burgers in 5 minutes (the previous had ${before})! The board already shows the rush and the stock keeper heads off for meat before it runs out.`,
          ),
          L(
            'Agregação contínua: o consumidor do stream (estoque) reage à métrica da janela em segundos, não no dia seguinte.',
            'Continuous aggregation: the stream consumer (stock) reacts to the window metric within seconds, not the next day.',
          ),
          'good',
          14,
        );
      }
    };

    const rotate = (k: number) => {
      const prev = trayOf(curWin);
      if (openTray) closeTray(openTray);
      openTray = null;
      if (late) {
        prev.state = 'open';
        openTray = prev;
        openUntil = w.t + GRACE;
        if (k % 4 === 1) callRider();
      } else closeTray(prev);
      curWin = k;
      const nt = trayOf(k);
      nt.win = k;
      nt.count = 0;
      nt.state = 'cur';
      w.puff('chalk', P(nt.x + 0.5, 1.5), 1.2, 5);
      if (late) {
        w.narrate(
          'rotate-late',
          L(
            `Deu ${hhmm(winStart(k))}, mas a bandeja das ${hhmm(winStart(prev.win))} continua aberta por mais 2 minutos (ampulheta no balcão): comandas atrasadas dessa hora ainda entram nela.`,
            `It’s ${hhmm(winStart(k))}, but the ${hhmm(winStart(prev.win))} tray stays open 2 more minutes (hourglass on the counter): late tickets from that time still go in.`,
          ),
          L(
            'Allowed lateness: a janela [início, fim) espera o watermark avançar além de fim + 2 min antes de emitir o resultado final.',
            'Allowed lateness: the window [start, end) waits for the watermark to move past end + 2 min before emitting the final result.',
          ),
          'info',
          22,
        );
      } else {
        w.narrate(
          'rotate',
          L(
            `Deu ${hhmm(winStart(k))}: a bandeja das ${hhmm(winStart(prev.win))} fechou com ${prev.count} lanches e a lousa da chapa já diz "≈ ${forecast()}". Começa a bandeja ${TRAY_NAMES[mod4(k)].pt}.`,
            `It’s ${hhmm(winStart(k))}: the ${hhmm(winStart(prev.win))} tray closed with ${prev.count} burgers and the grill board already says "≈ ${forecast()}". The ${TRAY_NAMES[mod4(k)].en} tray starts.`,
          ),
          L(
            'Tumbling window: janelas de tamanho fixo e sem sobreposição. Ao fechar, o agregado é emitido para quem consome (a chapa e o estoque).',
            'Tumbling window: fixed-size, non-overlapping windows. When one closes, its aggregate is emitted to the consumers (grill and stock).',
          ),
          'info',
          22,
        );
        if (k >= 2) {
          w.narrate(
            'sliding',
            L(
              `Na última linha da lousa: últimos 15 minutos = soma das 3 bandejas mais recentes (${sum15()} lanches). Cada comanda conta em três dessas somas.`,
              `Bottom line of the board: last 15 minutes = sum of the 3 most recent trays (${sum15()} burgers). Every ticket counts in three of those sums.`,
            ),
            L(
              'Sliding (hopping) window: janela de 15 min que avança de 5 em 5 min. Ao contrário da tumbling, cada evento pertence a várias janelas.',
              'Sliding (hopping) window: a 15-minute window advancing every 5 minutes. Unlike tumbling, each event belongs to several windows.',
            ),
            'info',
            40,
          );
        }
      }
    };

    // --- tickets on the rail
    const addTicket = (owner: Actor, n: number) => {
      const at = clockMin();
      const win = winOfMin(at);
      const tk: Ticket = { n, color: batch ? COLORS.red : TRAY_COLORS[mod4(win)] };
      const prop = w.add<Prop>({ kind: 'rail', x: 12.9, y: 4.5, w: 0.02, z: 1.62, tickets: [tk], max: 1, depthBias: 0.6 });
      rail.push({ prop, n, at, win, read: batch, owner });
      if (batch) dayHist[win] = (dayHist[win] ?? 0) + n;
    };

    // --- grill cook: keeps patties on the griddle according to the board
    const chapLoop = (): void => {
      chap.then(
        until(() => want() - onGrill() > 0 && fridgeN > 0 && onGrill() < 8, 'work'),
        go(fridgeSpot),
        run(() => (fridge.open = true)),
        wait(0.35, 'work'),
        run(() => {
          fridge.open = false;
          const take = Math.max(0, Math.min(3, fridgeN, want() - onGrill(), 8 - onGrill()));
          chap.data.take = take;
          fridgeN -= take;
          if (take > 0) chap.hold('meat');
        }),
        go(grillSpot),
        wait(0.3, 'work'),
        run(() => {
          for (let k = 0; k < chap.data.take; k++) {
            const i = patties.indexOf(null);
            if (i >= 0) patties[i] = { c: 0.1 };
          }
          chap.drop();
          w.puff('steam', P(3.5, 1.5), 1.0, 3);
        }),
        run(chapLoop),
      );
    };
    chapLoop();

    // --- assembler: takes the front ticket, grabs ready patties, bags the order
    const montLoop = (): void => {
      mont.then(
        until(() => {
          const f = rail[0];
          return !!f && f.prop.x <= 5.95 && ready() >= f.n;
        }),
        run(() => {
          const f = rail.shift()!;
          w.remove(f.prop);
          mont.hold('ticket', (f.prop.tickets[0] as Ticket).color, String(f.n));
          if (batch) {
            mont.then(
              go(P(7.5, 2.4)),
              wait(0.25, 'work'),
              run(() => {
                side.items = (side.items as number) + 1;
                boxBurgers += f.n;
              }),
            );
          }
          mont.then(
            go(P(4.4, 2.4)),
            wait(0.3, 'work'),
            run(() => {
              let left = f.n;
              for (let i = 0; i < patties.length && left > 0; i++) {
                const p = patties[i];
                if (p && p.c >= 0.72) {
                  patties[i] = null;
                  left--;
                }
              }
              mont.hold('meat');
            }),
            go(P(4.5, 3.45)),
            wait(0.5, 'work'),
            run(() => {
              mont.drop();
              pickupCount++;
              pickupTray.items = Array(Math.min(pickupCount, 3)).fill('bag');
              f.owner.data.ready = true;
            }),
            go(P(5.3, 3.45)),
            run(montLoop),
          );
        }),
      );
    };
    montLoop();

    // --- stock keeper: walk-in freezer → fridge by the grill
    const stockLoop = (): void => {
      stock.then(
        until(() => (batch ? fridgeN <= 1 : fridgeN < Math.min(16, forecast() + 4))),
        run(() => {
          if (!batch && fridgeN > 2) {
            w.narrate(
              'stock-ahead',
              L(
                `O estoquista olhou a lousa (≈ ${forecast()} lanches nos próximos 5 min) e foi buscar carne com ${fridgeN} ainda na geladeira.`,
                `The stock keeper read the board (≈ ${forecast()} burgers in the next 5 min) and went for meat with ${fridgeN} still in the fridge.`,
              ),
              L(
                'Decisão orientada pelo agregado em tempo real: o recurso é reposto antes de faltar, com base na janela mais recente.',
                'Decision driven by the real-time aggregate: the resource is refilled before it runs out, based on the latest window.',
              ),
              'good',
              24,
            );
          }
        }),
        go(P(13.5, 2.75)),
        run(() => (walkin.open = true)),
        wait(batch ? 2.2 : 0.9, 'work'),
        run(() => {
          walkin.open = false;
          stock.hold('box', COLORS.ketchup);
        }),
        go(P(6.2, 2.75)),
        wait(0.4, 'work'),
        run(() => {
          fridgeN = Math.min(16, fridgeN + (batch ? plan + 1 : 8));
          stock.drop();
          w.puff('steam', P(5.6, 2.2), 1.2, 2);
        }),
        go(P(13.5, 2.9)),
        run(stockLoop),
      );
    };
    stockLoop();

    // --- tallier (stream modes): reads each passing ticket, files slips in the right tray
    const fileTo = (job: Slip): { spot: { x: number; y: number }; color: string; file: () => void } => {
      const win = late ? job.win : curWin;
      const tr = trayOf(win);
      if (win === curWin || (late && openTray && win === openTray.win)) {
        const isLate = win !== curWin;
        return {
          spot: P(tr.x + 0.5, 2.35),
          color: TRAY_COLORS[mod4(win)],
          file: () => {
            tr.count += job.n;
            if (isLate) {
              lateOk++;
              w.narrate(
                'late-ok',
                L(
                  `Comanda das ${hhmm(job.at)} chegou só agora (${hhmm(clockMin())}), mas a bandeja das ${hhmm(winStart(win))} ainda está aberta: entrou na conta certa.`,
                  `A ${hhmm(job.at)} ticket only arrived now (${hhmm(clockMin())}), but the ${hhmm(winStart(win))} tray is still open: it went into the right count.`,
                ),
                L(
                  'Evento atrasado dentro do atraso permitido: atualiza a janela do seu event time, que ainda não foi finalizada pelo watermark.',
                  'Late event within allowed lateness: it updates the window of its event time, which the watermark has not finalised yet.',
                ),
                'good',
                10,
              );
            }
          },
        };
      }
      return {
        spot: P(7.5, 2.35),
        color: COLORS.red,
        file: () => {
          lateBasket += job.n;
          side.items = (side.items as number) + 1;
          w.narrate(
            'late-basket',
            L(
              `Comanda das ${hhmm(job.at)}: a bandeja dessa hora já fechou e foi para a lousa. Vai para a cesta de atrasados e é anotada à parte (${qty(lateBasket, 'lanche', 'lanches')} lá).`,
              `A ${hhmm(job.at)} ticket: that tray has already closed and been posted. It goes into the late basket and is noted separately (${qty(lateBasket, 'burger', 'burgers')} there).`,
            ),
            L(
              'Evento além do watermark + atraso permitido: em vez de reabrir um resultado já emitido, vai para um side output (late data) para correção posterior.',
              'Event beyond watermark + allowed lateness: instead of reopening an emitted result, it goes to a side output (late data) for later correction.',
            ),
            'warn',
            10,
          );
        },
      };
    };

    const helpLoop = (): void => {
      helper.then(
        until(() => q.length > 0),
        run(() => {
          const jobs = q.splice(0, q.length);
          const riders = new Set(jobs.map((j) => j.rider).filter((r): r is Actor => !!r));
          riders.forEach((r) => (r.pose = 'hand'));
          const stops = new Map<number, { spot: { x: number; y: number }; files: (() => void)[] }>();
          let color = COLORS.white as string;
          for (const job of jobs) {
            const dest = fileTo(job);
            color = dest.color;
            const key = Math.round(dest.spot.x * 10);
            const stop = stops.get(key) ?? { spot: dest.spot, files: [] };
            stop.files.push(dest.file);
            stops.set(key, stop);
          }
          helper.hold('ticket', color, jobs.length > 1 ? `×${jobs.length}` : hhmm(jobs[0].at));
          const route = [...stops.values()].sort((a, b) => b.spot.x - a.spot.x);
          helper.then(
            wait(riders.size ? 0.6 : 0.25, 'count'),
            run(() =>
              riders.forEach((r) => {
                r.pose = undefined;
                r.data.stack = 0;
              }),
            ),
            ...route.flatMap((st) => [go(st.spot), wait(0.3, 'work'), run(() => st.files.forEach((f) => f()))]),
            run(() => helper.drop()),
            go(readSpot),
            run(helpLoop),
          );
        }),
      );
    };
    if (!batch) helpLoop();

    // --- batch: manager counts the day box at closing
    const closeDay = () => {
      closing = true;
      helper.then(
        go(P(7.5, 2.4)),
        wait(3, 'count'),
        run(() => {
          const total = boxBurgers;
          let peak = 0;
          let peakWin = 0;
          dayHist.forEach((v, k) => {
            if (v > peak) {
              peak = v;
              peakWin = k;
            }
          });
          yTotal = total;
          yPeak = `${hhmm(winStart(peakWin))} · ${peak}`;
          plan = Math.max(2, Math.round(total / (DAY / WIN)));
          w.narrate(
            'closing',
            L(
              `Fechamento do dia ${day}: o gerente contou a caixa — ${total} lanches, pico às ${hhmm(winStart(peakWin))} com ${peak} em 5 minutos. A chapa só fica sabendo disso agora, depois que a carne já faltou.`,
              `Day ${day} closing: the manager counted the box — ${total} burgers, peak at ${hhmm(winStart(peakWin))} with ${peak} in 5 minutes. The grill only learns this now, after the meat already ran out.`,
            ),
            L(
              'Job em lote ao fim do período: o resultado é exato e completo, mas a latência é de um dia inteiro. Serve para relatório, não para reagir.',
              'End-of-period batch job: the result is exact and complete, but its latency is a whole day. Good for reporting, not for reacting.',
            ),
            'warn',
            2,
          );
          side.items = 0;
          boxBurgers = 0;
          dayHist = [];
          day++;
          dayStart = w.t;
        }),
        go(P(2.6, 2.6)),
        run(() => helper.hold('chalk')),
        wait(1, 'work'),
        run(() => {
          helper.drop();
          w.puff('chalk', P(3.4, 1.2), 1.6, 6);
          w.narrate(
            'plan',
            L(
              `Lousa nova: "≈ ${plan} lanches a cada 5 min" — a média de ontem. Se hoje o movimento mudar, a chapa só vai saber amanhã.`,
              `New board: "≈ ${plan} burgers every 5 min" — yesterday’s average. If today’s crowd changes, the grill will only know tomorrow.`,
            ),
            L(
              'Planejamento por histórico: o modelo é recalculado em lote e aplicado ao período seguinte, sempre um ciclo atrasado.',
              'History-based planning: the model is recomputed in batch and applied to the next period, always one cycle behind.',
            ),
            'info',
            2,
          );
        }),
        go(P(10.1, 2.4)),
        run(() => (closing = false)),
      );
    };

    // --- late tickets brought by a rider
    const handover = (r: Actor) => {
      const m = clockMin();
      const start = winStart(curWin);
      const phase = m - start;
      const times = [m - phase * 0.4, start - 0.6, m - 10, m - phase * 0.8, start - 1.5, m - 11.5];
      r.data.stack = times.length;
      for (const at of times) q.push({ n: w.chance(0.5) ? 1 : 2, win: winOfMin(at), at, rider: r });
      r.say(L('Comandas das vendas na rua!', 'Tickets from street sales!'), 2);
      w.narrate(
        'rider',
        L(
          `O motoboy chegou às ${hhmm(m)} com 6 comandas que vendeu na rua; algumas têm hora escrita de 10 minutos atrás. O contador separa uma por uma pela hora escrita.`,
          `The rider arrived at ${hhmm(m)} with 6 tickets from street sales; some have a written time from 10 minutes ago. The tallier sorts them one by one by written time.`,
        ),
        L(
          'Eventos fora de ordem: o event time (hora escrita na comanda) é bem anterior ao processing time (hora em que chegou ao contador).',
          'Out-of-order events: the event time (written on the ticket) is well before the processing time (when it reached the tallier).',
        ),
        'info',
        6,
      );
    };

    const callRider = () => {
      const n = w.count('moto');
      if (n >= 2) return;
      const spot = n === 0 ? P(10.6, 5.4) : P(11.4, 5.4);
      moto.hidden = false;
      const r = staff(w, 'moto', P(9.9, 10.0), 2.6);
      r.data.name = L('Motoboy', 'Delivery rider');
      r.hold('ticket', COLORS.white, '×6');
      r.then(
        go(s.door, s.inside, spot),
        run(() => handover(r)),
        until(() => (r.data.stack as number) <= 0),
        run(() => {
          r.drop();
          r.say(L('Valeu, até a próxima!', 'Thanks, see you!'), 1.6);
        }),
        go(s.inside, s.door, P(9.9, 10.0)),
        run(() => {
          r.gone = true;
          if (w.count('moto') === 0) moto.hidden = true;
        }),
      );
    };

    // --- customers
    const regLine = new Line([P(12.5, 5.35), P(12.5, 6.5), P(13.6, 7.1), P(14.5, 7.6)], 0.66);
    const pickLine = new Line([P(4.5, 5.35), P(9.2, 5.35), P(9.2, 6.3)], 0.62);
    let atReg: Actor | null = null;
    let regT = 0;
    const spawn = () => {
      if (w.count('customer') > 38) return;
      const c = s.customer();
      c.data.n = w.chance(0.5) ? 1 : 2;
      c.then(go(s.door, s.inside), run(() => regLine.join(c)), until(() => !!c.data.done));
    };

    w.narrate(
      'intro',
      batch
        ? L(
            'Dia normal: cada comanda usada vai para a caixa do fechamento. A lousa da chapa mostra o plano de ontem: ~3 lanches a cada 5 minutos.',
            'A normal day: every used ticket goes into the closing box. The grill board shows yesterday’s plan: ~3 burgers every 5 minutes.',
          )
        : late
          ? L(
              'Placa na parede: "esperamos até 2 min de atraso". Cada comanda vai para a bandeja da hora escrita nela, mesmo que chegue um pouco depois.',
              'Wall sign: "we wait up to 2 min for late tickets". Each ticket goes to the tray of the time written on it, even if it arrives a bit later.',
            )
          : L(
              'O contador lê cada comanda que passa pelo trilho e põe um papelzinho por lanche na bandeja das 12:00. A lousa da chapa se atualiza sozinha.',
              'The tallier reads every ticket passing on the rail and drops one slip per burger into the 12:00 tray. The grill board updates itself.',
            ),
      batch
        ? L(
            'Processamento em lote: os dados ficam guardados e só são processados ao fim do período. As decisões de agora usam números velhos.',
            'Batch processing: data is stored and only processed at the end of the period. Decisions made now rely on old numbers.',
          )
        : late
          ? L('Janelas por event time com watermark de 2 minutos (allowed lateness).', 'Event-time windows with a 2-minute watermark (allowed lateness).')
          : L(
              'Stream processing: cada evento é processado ao chegar; a contagem por janela fixa de 5 min está sempre atualizada.',
              'Stream processing: each event is processed on arrival; the count per fixed 5-minute window is always up to date.',
            ),
    );

    return {
      act(id) {
        if (id === 'rider') callRider();
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 0.75); n > 0; n--) spawn();

        // clock & windows
        const now = clockMin();
        clock.text = batch ? L(`Dia ${day} · ${hhmm(now)}`, `Day ${day} · ${hhmm(now)}`) : `🕐 ${hhmm(now)}`;
        if (!batch) {
          const k = winOfMin(now);
          if (k !== curWin) rotate(k);
          if (openTray && w.t >= openUntil) {
            closeTray(openTray);
            openTray = null;
          }
          hourglass.hidden = !openTray;
          hourglass.p = openTray ? 1 - (openUntil - w.t) / GRACE : 0;
          for (const tr of trays) {
            tr.basket.items = tr.count;
            const mark = tr.state === 'cur' ? '✎' : tr.state === 'open' ? '⏳' : '✓';
            tr.sign.text = `${hhmm(winStart(tr.win))} ${mark}`;
            tr.sign.color = tr.state === 'closed' ? '#7a6a5a' : TRAY_COLORS[mod4(tr.win)];
          }
          const cur = trayOf(curWin);
          chalk.lines = [
            { t: L(`≈ ${forecast()} lanches`, `≈ ${forecast()} burgers`), c: '#ffd27a' },
            L(`agora ${cur.count} · antes ${lastClosed}`, `now ${cur.count} · before ${lastClosed}`),
            L(`últimos 15 min: ${sum15()}`, `last 15 min: ${sum15()}`),
          ];
        } else {
          chalk.lines = [
            { t: L(`≈ ${plan} lanches / 5 min`, `≈ ${plan} burgers / 5 min`), c: '#d8c98a' },
            L(`ontem: ${yTotal} lanches`, `yesterday: ${yTotal} burgers`),
            L(`pico: ${yPeak}`, `peak: ${yPeak}`),
          ];
          if (!closing && w.t - dayStart >= DAY) closeDay();
        }

        // grill
        for (const p of patties) if (p && p.c < 0.8) p.c = Math.min(0.8, p.c + dt * 0.17);
        if (onGrill() && w.chance(dt * 1.5)) w.puff('steam', P(2.5 + w.random() * 3, 1.5), 1.0, 1);
        fridge.boxes = Array(Math.ceil(fridgeN / 3)).fill(COLORS.ketchup);
        fridge.hi = fridgeN === 0;
        const nowStarving = want() - onGrill() > 0 && fridgeN === 0 && ready() < (rail[0]?.n ?? 1);
        if (nowStarving && !starving) {
          outages++;
          chap.say(L('Acabou a carne!', 'Out of meat!'), 2);
          w.narrate(
            'outage',
            L(
              `Acabou a carne da geladeira! O chapeiro está de mãos vazias e ${rail.length} comandas esperam no trilho até o estoquista voltar do freezer.`,
              `The fridge is out of meat! The grill cook stands empty-handed and ${rail.length} tickets wait on the rail until the stock keeper returns from the freezer.`,
            ),
            batch
              ? L(
                  'Sem dados em tempo real, a capacidade foi planejada pelo histórico de ontem; o pico de hoje esgotou o recurso antes que alguém percebesse.',
                  'Without real-time data, capacity was planned from yesterday’s history; today’s spike exhausted the resource before anyone noticed.',
                )
              : L(
                  'Mesmo com stream, um pico maior que a capacidade de reposição esgota o recurso — mas o sinal chega na hora, não no fechamento.',
                  'Even with streaming, a spike larger than refill capacity exhausts the resource — but the signal arrives right away, not at closing.',
                ),
            'bad',
            12,
          );
        }
        starving = nowStarving;
        chap.pose = starving ? 'panic' : undefined;
        if (!batch && base() >= 3 && ready() >= 3 && rail.length <= 1) {
          w.narrate(
            'preheat',
            L(
              `O chapeiro já tem ${ready()} carnes no ponto antes das comandas chegarem: a lousa avisou "≈ ${forecast()}".`,
              `The grill cook already has ${ready()} patties ready before the tickets arrive: the board said "≈ ${forecast()}".`,
            ),
            L(
              'O consumidor usa o agregado da janela para pré-alocar capacidade (como um autoscaling preditivo), reduzindo a espera.',
              'The consumer uses the window aggregate to pre-allocate capacity (like predictive autoscaling), cutting wait time.',
            ),
            'good',
            30,
          );
        }

        // rail
        rail.forEach((r, i) => {
          const stop = Math.min(12.9, 5.9 + i * 0.34);
          if (r.prop.x > stop) r.prop.x = Math.max(stop, r.prop.x - dt * 1.3);
          if (!r.read && r.prop.x <= 10.5) {
            r.read = true;
            q.push({ n: r.n, win: r.win, at: r.at });
          }
        });

        // register
        reg.busy = !!atReg;
        if (!atReg) {
          const c = regLine.frontReady();
          if (c) {
            atReg = c;
            regT = 1.1;
            cashier.pose = 'work';
          }
        } else {
          regT -= dt;
          if (regT <= 0) {
            const c = atReg;
            atReg = null;
            cashier.pose = undefined;
            regLine.leave(c);
            addTicket(c, c.data.n);
            c.data.orderedAt = w.t;
            c.think('🧾', 1.2);
            pickLine.join(c);
          }
        }
        for (const c of [...regLine.members]) {
          if (c === atReg) continue;
          if (patience(w, c, 24, dt) && c.data.waited > 38) {
            regLine.leave(c);
            c.data.done = true;
            gaveUp++;
            s.out(c);
          }
        }

        // pick-up
        for (const c of pickLine.members) {
          c.data.picked = (c.data.picked ?? 0) + dt;
          if (c.data.picked > 18 && c.mood !== 'angry') {
            c.mood = 'angry';
            c.think('⌛', 2);
          }
        }
        const f = pickLine.frontReady();
        if (f && f.data.ready) {
          pickLine.leave(f);
          pickupCount--;
          pickupTray.items = Array(Math.max(0, Math.min(pickupCount, 3))).fill('bag');
          const waited = (w.t - f.data.orderedAt) * MPS;
          waits.push(waited);
          if (waits.length > 12) waits.shift();
          served++;
          f.data.done = true;
          f.hold('bag');
          if (f.mood !== 'angry') f.mood = 'happy';
          if (!seating.dine(f, s, 5)) s.out(f, [P(f.x, 6.0)]);
        }
        if (pickLine.length >= 7) {
          w.narrate(
            'queue',
            L(
              `${pickLine.length} clientes esperando no balcão de retirada: a chapa cozinha só o que já está no trilho, sem saber quantos ainda vêm.`,
              `${pickLine.length} customers waiting at pick-up: the grill only cooks what is already on the rail, without knowing how many more are coming.`,
            ),
            batch
              ? L(
                  'Sem visão do volume atual, o sistema só reage depois que a fila (backlog) se formou: a latência explode no pico.',
                  'With no view of current volume, the system only reacts after the backlog has formed: latency explodes at the peak.',
                )
              : L(
                  'O agregado mostra o pico, mas a vazão da cozinha tem limite: o backlog cresce quando a chegada supera a capacidade.',
                  'The aggregate shows the spike, but kitchen throughput is finite: the backlog grows when arrivals exceed capacity.',
                ),
            'warn',
            16,
          );
        }

        const avg = waits.length ? waits.reduce((a, b) => a + b, 0) / waits.length : 0;
        w.stat('served', L('Pedidos entregues', 'Orders handed out'), served, 'good');
        w.stat('wait', L('Espera na retirada (min)', 'Pick-up wait (min)'), Math.round(avg * 10) / 10, avg > 4 ? 'bad' : avg > 2.5 ? 'warn' : 'good');
        w.stat('fridge', L('Carne na geladeira', 'Meat in the fridge'), fridgeN, fridgeN === 0 ? 'bad' : fridgeN < 3 ? 'warn' : undefined);
        w.stat('outages', L('Vezes que a carne acabou', 'Times meat ran out'), outages, outages ? 'bad' : undefined);
        if (batch) w.stat('box', L('Comandas na caixa (sem contar)', 'Tickets in the box (uncounted)'), side.items as number, 'warn');
        else w.stat('forecast', L('Lousa: próximos 5 min', 'Board: next 5 min'), forecast(), 'good');
        if (late) {
          w.stat('lateOk', L('Atrasadas na bandeja certa', 'Late tickets in the right tray'), lateOk, 'good');
          w.stat('lateBasket', L('Lanches na cesta de atrasados', 'Burgers in the late basket'), lateBasket, lateBasket ? 'warn' : undefined);
        }
        w.stat('gave', L('Desistiram na fila', 'Gave up in line'), gaveUp, gaveUp ? 'bad' : undefined);
      },
    };
  },
};

// ------------------------------------------------------------------ vector clocks
const NORTE = 0;
const SUL = 1;
const CENTRO = 2;
/** Room x of each branch (vector order is [N, S, C]; on the floor: North · Center · South). */
const BX = [0.25, 10.75, 5.5];
const BCOL = [COLORS.blue, COLORS.lettuce, COLORS.orange];
const BNAME = [L('Norte', 'North'), L('Sul', 'South'), L('Centro', 'Center')];

const FIELDS: { name: L; opts: L[] }[] = [
  { name: L('Molho', 'Sauce'), opts: [L('da casa', 'house'), L('picante', 'spicy'), L('com mel', 'honey'), L('de alho', 'garlic')] },
  { name: L('Picles', 'Pickles'), opts: [L('2 fatias', '2 slices'), L('sem', 'none'), L('4 fatias', '4 slices')] },
  { name: L('Pão', 'Bun'), opts: [L('brioche', 'brioche'), L('australiano', 'dark rye'), L('gergelim', 'sesame')] },
];

const REQUESTS: { field: number; opt: number; say: L }[] = [
  { field: 0, opt: 1, say: L('Podia ser mais picante!', 'Could be spicier!') },
  { field: 0, opt: 2, say: L('Que tal molho com mel?', 'How about a honey sauce?') },
  { field: 0, opt: 3, say: L('Eu amo alho!', 'I love garlic!') },
  { field: 1, opt: 1, say: L('Sem picles, por favor!', 'No pickles, please!') },
  { field: 1, opt: 2, say: L('Mais picles!', 'More pickles!') },
  { field: 2, opt: 1, say: L('Pão australiano seria ótimo.', 'A dark rye bun would be great.') },
  { field: 2, opt: 2, say: L('Pão com gergelim!', 'Sesame bun, please!') },
];

interface Field {
  v: number;
  ev: number[];
  by: number;
  at: number;
}

interface Card {
  f: Field[];
  vc: number[];
  stamp: number;
}

type Order = 'eq' | 'newer' | 'older' | 'conc';
const cmpVC = (a: number[], b: number[]): Order => {
  let ge = true;
  let le = true;
  for (let i = 0; i < a.length; i++) {
    if (a[i] < b[i]) ge = false;
    if (a[i] > b[i]) le = false;
  }
  return ge && le ? 'eq' : ge ? 'newer' : le ? 'older' : 'conc';
};
const maxVC = (a: number[], b: number[]) => a.map((x, i) => Math.max(x, b[i]));
const cloneCard = (c: Card): Card => ({ f: c.f.map((x) => ({ ...x, ev: [...x.ev] })), vc: [...c.vc], stamp: c.stamp });
const vcs = (vc: number[]) => `N${vc[0]} · S${vc[1]} · C${vc[2]}`;
const optOf = (i: number, v: number) => FIELDS[i].opts[v];
const fieldText = (i: number, v: number) => L(`${FIELDS[i].name.pt} ${optOf(i, v).pt}`, `${FIELDS[i].name.en} ${optOf(i, v).en}`);

interface Branch {
  b: number;
  x0: number;
  board: Prop;
  clock: Prop;
  pin: Prop;
  phone: Prop;
  reg: Prop;
  chef: Actor;
  cashier: Actor;
  line: Line;
  seating: Seating;
  current: Actor | null;
  left: number;
  q: { field: number; opt: number }[];
  nextEdit: number;
  merge: { inc: Card; from: number } | null;
  lostField: number;
  shop: Shop;
}

interface Runner {
  a: Actor;
  /** Branch whose board the runner stands at, or -1 on the sidewalk. */
  at: number;
  cycle: number[][];
  k: number;
  prio: number[][];
}

export const receitas: ScenarioDef = {
  id: 'receitas-concorrentes',
  group: 'equipe',
  icon: '📇',
  title: L('Três filiais, um cartão de receita', 'Three branches, one recipe card'),
  simulators: [],
  concepts: ['Vector Clocks', 'Causality (happens-before)', 'Concurrent Events', 'Conflict Detection', 'Version Vectors', 'Last-Write-Wins', 'Clock Skew'],
  size: { w: 16, h: 10 },
  modes: [
    {
      id: 'so-horario',
      label: L('Só a hora no cartão', 'Time only on the card'),
      kitchen: L(
        'Cada filial guarda uma cópia da receita da casa. Quem muda o cartão anota a hora do relógio da parede; quando chega uma cópia, fica a que tem a hora mais tarde. O relógio do Norte está adiantado.',
        'Each branch keeps a copy of the house recipe. Whoever changes the card writes the time from the wall clock; when a copy arrives, the one with the later time stays. The North clock runs fast.',
      ),
      system: L(
        'Last-Write-Wins por timestamp físico: barato, mas com relógios dessincronizados (clock skew) uma escrita antiga “vence” e escritas novas ou concorrentes são perdidas em silêncio.',
        'Last-Write-Wins by physical timestamp: cheap, but with clock skew an old write “wins” and newer or concurrent writes are silently lost.',
      ),
    },
    {
      id: 'contadores',
      label: L('Contadores no canto', 'Counters in the corner'),
      kitchen: L(
        'No canto de cada cartão há três números [Norte · Sul · Centro]. Quem muda soma 1 no seu número; quem recebe uma cópia pega o maior de cada número. Se cada cartão é maior numa posição diferente, o chef prende as duas versões no quadro e liga para combinar à mão.',
        'Each card has three numbers in its corner [North · South · Center]. Whoever edits adds 1 to their own number; whoever receives a copy keeps the larger of each number. If each card is bigger in a different position, the chef pins both versions on the board and phones to merge by hand.',
      ),
      system: L(
        'Vector clocks: comparando posição a posição sabemos se uma versão aconteceu-antes da outra (substituir é seguro) ou se são concorrentes (conflito detectado, resolvido por merge).',
        'Vector clocks: comparing position by position tells whether one version happened-before the other (safe to replace) or whether they are concurrent (conflict detected, resolved by merge).',
      ),
    },
  ],
  actions: [
    { id: 'concurrent', icon: '✍️', label: L('Norte e Sul Mudam a Receita ao Mesmo Tempo', 'North and South Change the Recipe at Once') },
    { id: 'clock', icon: '⏰', label: L('Relógio do Norte Adiantado', 'North Clock Runs Fast') },
  ],
  build(w, mode) {
    const lww = mode === 'so-horario';
    w.add({ kind: 'ground', x: 0, y: 7, w: 16, d: 1.6, style: 'sidewalk' });
    w.add({ kind: 'ground', x: 0, y: 8.6, w: 16, d: 1.4, style: 'street' });
    const offset = [6, 0, 0];
    const realMin = () => 12 * 60 + 20 + w.t / 6;
    const localMin = (b: number) => realMin() + offset[b];
    const cards: Card[] = [0, 1, 2].map(() => ({
      f: FIELDS.map(() => ({ v: 0, ev: [0, 0, 0], by: -1, at: -9 })),
      vc: [0, 0, 0],
      stamp: 12 * 60 + 15,
    }));
    const radio = w.add<Prop>({ kind: 'chalk', x: 6.3, y: 7.15, face: 'x', standing: true, z: 0.55, len: 1.3, h: 0.55, title: L('Rádio: hora certa', 'Radio: exact time'), lines: [] });
    w.add({ kind: 'tree', x: 0.3, y: 8.7 });
    w.add({ kind: 'bench', x: 13.2, y: 7.05, w: 1.4 });

    const doorOf = (b: number) => P(BX[b] + 3.4, 7.8);
    const insideOf = (b: number) => P(BX[b] + 3.4, 6.6);
    const midOf = (b: number) => P(BX[b] + 2.2, 4.95);
    const boardSpot = (b: number) => P(BX[b] + 1.3, 2.05);
    const runSpot = (b: number) => P(BX[b] + 1.9, 2.75);
    const phoneSpot = (b: number) => P(BX[b] + 0.55, 4.95);

    const brs: Branch[] = [0, 1, 2].map((b) => {
      const x0 = BX[b];
      w.add({
        kind: 'room',
        x: x0,
        y: 1,
        w: 5,
        d: 6,
        floor: 'checker',
        walls: 'nw',
        wall: b === NORTE ? '#dfe6ee' : b === SUL ? '#e2eedb' : '#efe0c8',
        windows: [],
        lights: true,
        zones: [{ x: x0, y: 1, w: 5, d: 2, floor: 'kitchen' }],
      });
      w.add({ kind: 'floorMark', x: x0 + 2.9, y: 6.4, w: 1, d: 0.6, style: 'mat' });
      const board = w.add<Prop>({ kind: 'chalk', x: x0 + 0.15, y: 1, z: 1.05, len: 2.5, h: 1.25, title: L('Receita da casa', 'House recipe'), lines: [] });
      w.add<Prop>({ kind: 'griddle', x: x0 + 2.75, y: 1, w: 2, d: 1, patties: [{ c: 0.4 }, { c: 0.7 }, null, { c: 0.2 }] });
      const pin = w.add<Prop>({ kind: 'chalk', x: x0 + 2.8, y: 1, z: 1.2, len: 1.95, h: 0.95, title: L('Duas versões!', 'Two versions!'), lines: [], hidden: true });
      const clock = w.add<Prop>({ kind: 'sign', x: x0 + 2.45, y: 3.7, z: 1.95, len: 2.1, color: BCOL[b], text: '' });
      const phone = w.add<Prop>({ kind: 'phone', x: x0, y: 4.5, face: 'y', z: 1.2, ring: false });
      counterRow(w, x0 + 2.5, 3.7, 2, 'x', 'red');
      const reg = w.add<Prop>({ kind: 'register', x: x0 + 3.5, y: 3.7, z: 0.9 });
      const seating = new Seating(w, [P(x0 + 0.8, 5.5)], BCOL[b] as typeof COLORS.red);
      const cook = staff(w, 'cook', P(x0 + 3.75, 2.35));
      cook.pose = 'work';
      const chef = staff(w, 'chef', boardSpot(b));
      chef.data.name = L(`Chef do ${BNAME[b].pt}`, `${BNAME[b].en} chef`);
      chef.badge = BCOL[b];
      chef.data.q = [];
      const cashier = staff(w, 'cashier', P(x0 + 4.0, 3.2));
      const line = new Line([P(x0 + 4.0, 5.1), P(x0 + 4.0, 5.9), P(x0 + 4.6, 6.5)], 0.62);
      const shopRef = {
        out(a: Actor, via: { x: number; y: number }[] = []) {
          const side = a.x < 8 ? P(-0.6, 7.8) : P(16.6, 7.8);
          a.now(go(...via, insideOf(b), doorOf(b), side), run(() => (a.gone = true)));
        },
      } as unknown as Shop;
      return {
        b,
        x0,
        board,
        clock,
        pin,
        phone,
        reg,
        chef,
        cashier,
        line,
        seating,
        current: null,
        left: 0,
        q: [],
        nextEdit: b === CENTRO ? 40 + w.random() * 8 : 7 + b * 9 + w.random() * 4,
        merge: null,
        lostField: -1,
        shop: shopRef,
      };
    });

    let edits = 0;
    let copies = 0;
    let lost = 0;
    let conflicts = 0;
    let fastForward = 0;

    const applyEdit = (b: number, field: number, wanted: number) => {
      const card = cards[b];
      const cur = card.f[field].v;
      const opt = wanted !== cur ? wanted : (cur + 1) % FIELDS[field].opts.length;
      card.vc[b]++;
      card.f[field] = { v: opt, ev: [...card.vc], by: b, at: w.t };
      card.stamp = localMin(b);
      edits++;
      w.puff('chalk', P(BX[b] + 1.4, 1.3), 1.7, 6);
      w.narrate(
        `edit-${b}`,
        lww
          ? L(
              `O chef do ${BNAME[b].pt} mudou a receita (${FIELDS[field].name.pt}: ${optOf(field, opt).pt}) e anotou a hora do relógio da parede: ${hhmm(card.stamp)}.`,
              `The ${BNAME[b].en} chef changed the recipe (${FIELDS[field].name.en}: ${optOf(field, opt).en}) and wrote the wall-clock time: ${hhmm(card.stamp)}.`,
            )
          : L(
              `O chef do ${BNAME[b].pt} mudou a receita (${FIELDS[field].name.pt}: ${optOf(field, opt).pt}) e somou 1 no número do ${BNAME[b].pt}: ${vcs(card.vc)}.`,
              `The ${BNAME[b].en} chef changed the recipe (${FIELDS[field].name.en}: ${optOf(field, opt).en}) and added 1 to the ${BNAME[b].en} number: ${vcs(card.vc)}.`,
            ),
        lww
          ? L(
              'Write local carimbado com o relógio físico da réplica — que pode estar adiantado ou atrasado em relação aos outros.',
              'Local write stamped with the replica’s physical clock — which may be ahead of or behind the others.',
            )
          : L(
              'Evento local: a réplica incrementa a sua própria posição do vector clock antes de gravar.',
              'Local event: the replica increments its own vector clock position before writing.',
            ),
        'info',
        12,
      );
    };

    // chef: edits at the board, answers / makes phone calls
    const chefLoop = (br: Branch): void => {
      const chef = br.chef;
      chef.then(
        until(() => (chef.data.callUntil ?? 0) > w.t || br.q.length > 0),
        run(() => {
          if ((chef.data.callUntil ?? 0) > w.t) {
            chef.then(
              go(phoneSpot(br.b)),
              run(() => {
                chef.hold('phone', BCOL[br.b]);
                br.phone.ring = false;
                br.phone.offHook = true;
              }),
              until(() => w.t >= chef.data.callUntil, 'talk'),
              run(() => {
                chef.drop();
                br.phone.offHook = false;
                if (br.merge) finishMerge(br);
              }),
              go(boardSpot(br.b)),
              run(() => chefLoop(br)),
            );
            return;
          }
          const job = br.q.shift()!;
          chef.then(
            go(boardSpot(br.b)),
            run(() => {
              chef.data.writing = true;
              chef.hold('chalk');
              chef.face(P(BX[br.b] + 1.3, 1));
            }),
            wait(1.2, 'work'),
            run(() => {
              applyEdit(br.b, job.field, job.opt);
              chef.data.writing = false;
              chef.drop();
            }),
            run(() => chefLoop(br)),
          );
        }),
      );
    };
    brs.forEach(chefLoop);

    const finishMerge = (br: Branch) => {
      const m = br.merge!;
      br.merge = null;
      const loc = cards[br.b];
      const inc = m.inc;
      const vc = maxVC(loc.vc, inc.vc);
      vc[br.b]++;
      const picked: string[] = [];
      const pickedEn: string[] = [];
      const f = loc.f.map((fa, i) => {
        const fb = inc.f[i];
        if (fa.v === fb.v) return { ...fa, ev: maxVC(fa.ev, fb.ev) };
        const o = cmpVC(fa.ev, fb.ev);
        const win = o === 'newer' ? fa : o === 'older' ? fb : w.chance(0.5) ? fa : fb;
        if (o === 'conc') {
          picked.push(`${FIELDS[i].name.pt} ${optOf(i, win.v).pt} (escolhido pelo chef)`);
          pickedEn.push(`${FIELDS[i].name.en} ${optOf(i, win.v).en} (chef’s pick)`);
          return { v: win.v, ev: [...vc], by: br.b, at: w.t };
        }
        picked.push(`${FIELDS[i].name.pt} ${optOf(i, win.v).pt}`);
        pickedEn.push(`${FIELDS[i].name.en} ${optOf(i, win.v).en}`);
        return { ...win, ev: [...win.ev], at: w.t };
      });
      cards[br.b] = { f, vc, stamp: localMin(br.b) };
      br.pin.hidden = true;
      w.puff('chalk', P(BX[br.b] + 1.4, 1.3), 1.7, 8);
      br.chef.mood = 'happy';
      w.narrate(
        'merged',
        L(
          `Combinado por telefone: o ${BNAME[br.b].pt} juntou as duas versões (${picked.join(' · ') || 'nada a mudar'}) e escreveu ${vcs(vc)} no canto do cartão.`,
          `Agreed on the phone: ${BNAME[br.b].en} combined both versions (${pickedEn.join(' · ') || 'nothing to change'}) and wrote ${vcs(vc)} in the card’s corner.`,
        ),
        L(
          'Merge: o novo vector clock é o máximo posição a posição, +1 na réplica que resolveu. A versão combinada domina as duas e se propaga normalmente.',
          'Merge: the new vector clock is the position-wise maximum, +1 at the resolving replica. The merged version dominates both and propagates normally.',
        ),
        'good',
        4,
      );
    };

    const startConflict = (br: Branch, inc: Card, from: number) => {
      const loc = cards[br.b];
      conflicts++;
      br.merge = { inc: cloneCard(inc), from };
      const diff = FIELDS.map((_, i) => i).filter((i) => loc.f[i].v !== inc.f[i].v);
      const join = (c: Card, lang: 'pt' | 'en') => diff.map((i) => fieldText(i, c.f[i].v)[lang]).join(' · ') || '—';
      br.pin.lines = [
        { t: L(`Daqui: ${join(loc, 'pt')}`, `Here: ${join(loc, 'en')}`), c: '#ffd27a' },
        { t: L(`Do ${BNAME[from].pt}: ${join(inc, 'pt')}`, `From ${BNAME[from].en}: ${join(inc, 'en')}`), c: '#9fd3ff' },
      ];
      br.pin.hidden = false;
      const callees = [0, 1, 2].filter((k) => k !== br.b && loc.vc[k] !== inc.vc[k]);
      if (!callees.length) callees.push(from);
      const until2 = w.t + 4.5;
      br.chef.data.callUntil = Math.max(br.chef.data.callUntil ?? 0, until2);
      br.chef.say(L('Edições ao mesmo tempo!', 'Edits at the same time!'), 2.2);
      br.chef.mood = 'ok';
      for (const k of callees) {
        brs[k].chef.data.callUntil = Math.max(brs[k].chef.data.callUntil ?? 0, until2 + 1);
        brs[k].phone.ring = true;
      }
      const names = callees.map((k) => BNAME[k]);
      w.narrate(
        'conflict',
        L(
          `No ${BNAME[br.b].pt}: ${vcs(inc.vc)} contra ${vcs(loc.vc)} — cada cartão tem um número maior numa posição diferente. Edições ao mesmo tempo! O chef prende as duas versões no quadro e liga para ${names.map((n) => n.pt).join(' e ')}.`,
          `At ${BNAME[br.b].en}: ${vcs(inc.vc)} versus ${vcs(loc.vc)} — each card is bigger in a different position. Edits at the same time! The chef pins both versions on the board and calls ${names.map((n) => n.en).join(' and ')}.`,
        ),
        L(
          'Eventos concorrentes: nenhum vector clock domina o outro, então não existe ordem causal. Em vez de escolher às cegas, o conflito é detectado e vai para resolução (merge manual / siblings).',
          'Concurrent events: neither vector clock dominates, so there is no causal order. Instead of picking blindly, the conflict is detected and sent to resolution (manual merge / siblings).',
        ),
        'warn',
        4,
      );
    };

    const deliver = (to: number, inc: Card, from: number) => {
      const br = brs[to];
      const loc = cards[to];
      const order = cmpVC(inc.vc, loc.vc);
      if (lww) {
        if (inc.stamp > loc.stamp) {
          const lostFields = FIELDS.map((_, i) => i).filter((i) => loc.f[i].v !== inc.f[i].v && cmpVC(loc.f[i].ev, inc.f[i].ev) !== 'older');
          const vc = maxVC(loc.vc, inc.vc);
          cards[to] = { ...cloneCard(inc), vc };
          w.puff('chalk', P(BX[to] + 1.4, 1.3), 1.7, 5);
          if (lostFields.length) {
            lost += lostFields.length;
            for (const i of lostFields) if (loc.f[i].by === to) br.lostField = i;
            const by = loc.f[lostFields[0]].by;
            w.narrate(
              'lww-lost',
              L(
                `No ${BNAME[to].pt}: o cartão do ${BNAME[from].pt} marca ${hhmm(inc.stamp)}, mais tarde que ${hhmm(loc.stamp)}, e substituiu o daqui. A mudança "${fieldText(lostFields[0], loc.f[lostFields[0]].v).pt}"${by >= 0 ? ` feita no ${BNAME[by].pt}` : ''} sumiu sem ninguém perceber.`,
                `At ${BNAME[to].en}: the card from ${BNAME[from].en} says ${hhmm(inc.stamp)}, later than ${hhmm(loc.stamp)}, and replaced this one. The change "${fieldText(lostFields[0], loc.f[lostFields[0]].v).en}"${by >= 0 ? ` made at ${BNAME[by].en}` : ''} vanished without anyone noticing.`,
              ),
              L(
                'Lost update por LWW: o timestamp maior venceu, mas a outra versão tinha uma escrita que ele não conhecia (concorrente ou até mais nova, por clock skew).',
                'Lost update under LWW: the larger timestamp won, but the other version had a write it did not know about (concurrent, or even newer because of clock skew).',
              ),
              'bad',
              6,
            );
          } else {
            w.narrate(
              'lww-replace',
              L(
                `No ${BNAME[to].pt}: o cartão que chegou do ${BNAME[from].pt} marca ${hhmm(inc.stamp)}, mais tarde que ${hhmm(loc.stamp)}; o chef troca o cartão inteiro.`,
                `At ${BNAME[to].en}: the card from ${BNAME[from].en} says ${hhmm(inc.stamp)}, later than ${hhmm(loc.stamp)}; the chef swaps the whole card.`,
              ),
              L('Last-Write-Wins: a versão com maior timestamp substitui a outra por completo.', 'Last-Write-Wins: the version with the larger timestamp replaces the other completely.'),
              'info',
              14,
            );
          }
        } else {
          const dropped = FIELDS.map((_, i) => i).filter((i) => loc.f[i].v !== inc.f[i].v && cmpVC(inc.f[i].ev, loc.f[i].ev) !== 'older');
          cards[to].vc = maxVC(loc.vc, inc.vc);
          if (dropped.length) {
            lost += dropped.length;
            const by = inc.f[dropped[0]].by;
            w.narrate(
              'lww-drop',
              L(
                `No ${BNAME[to].pt}: a cópia do ${BNAME[from].pt} marca ${hhmm(inc.stamp)}, "mais velha" que a daqui (${hhmm(loc.stamp)}). O chef jogou fora — e junto a mudança "${fieldText(dropped[0], inc.f[dropped[0]].v).pt}"${by >= 0 ? ` do ${BNAME[by].pt}` : ''}.`,
                `At ${BNAME[to].en}: the copy from ${BNAME[from].en} says ${hhmm(inc.stamp)}, "older" than this one (${hhmm(loc.stamp)}). The chef threw it away — and with it the change "${fieldText(dropped[0], inc.f[dropped[0]].v).en}"${by >= 0 ? ` from ${BNAME[by].en}` : ''}.`,
              ),
              L(
                'LWW descarta a escrita de timestamp menor mesmo quando ela é causalmente nova: o relógio adiantado do Norte faz escritas velhas parecerem recentes.',
                'LWW discards the lower-timestamp write even when it is causally new: the fast North clock makes old writes look recent.',
              ),
              'bad',
              6,
            );
          } else {
            w.narrate(
              'lww-same',
              L(`No ${BNAME[to].pt}: a cópia do ${BNAME[from].pt} não trouxe nada novo; fica o cartão daqui.`, `At ${BNAME[to].en}: the copy from ${BNAME[from].en} brought nothing new; this card stays.`),
              L('Timestamp menor ou igual: a escrita recebida é ignorada.', 'Lower or equal timestamp: the incoming write is ignored.'),
              'info',
              18,
            );
          }
        }
        return;
      }
      if (order === 'newer') {
        cards[to] = cloneCard(inc);
        fastForward++;
        w.puff('chalk', P(BX[to] + 1.4, 1.3), 1.7, 5);
        w.narrate(
          'ff',
          L(
            `No ${BNAME[to].pt}: o cartão do ${BNAME[from].pt} tem ${vcs(inc.vc)}, todos os números ≥ ${vcs(loc.vc)}. É uma versão mais nova da mesma história: o chef troca o cartão.`,
            `At ${BNAME[to].en}: the card from ${BNAME[from].en} has ${vcs(inc.vc)}, every number ≥ ${vcs(loc.vc)}. It is a newer version of the same story: the chef swaps the card.`,
          ),
          L(
            'Se V(a) ≥ V(b) em todas as posições, b aconteceu-antes de a (happens-before). Substituir é seguro: nada se perde.',
            'If V(a) ≥ V(b) in every position, b happened-before a. Replacing is safe: nothing is lost.',
          ),
          'good',
          12,
        );
      } else if (order === 'older' || order === 'eq') {
        w.narrate(
          'old',
          L(
            `No ${BNAME[to].pt}: a cópia trazida (${vcs(inc.vc)}) não tem nada que o ${BNAME[to].pt} não saiba (${vcs(loc.vc)}). Fica o cartão daqui.`,
            `At ${BNAME[to].en}: the copy (${vcs(inc.vc)}) has nothing ${BNAME[to].en} doesn’t already know (${vcs(loc.vc)}). This card stays.`,
          ),
          L(
            'V(recebido) ≤ V(local): a versão recebida é ancestral da local; descartá-la não perde informação.',
            'V(incoming) ≤ V(local): the incoming version is an ancestor of the local one; dropping it loses nothing.',
          ),
          'info',
          16,
        );
      } else if (loc.f.every((fa, i) => fa.v === inc.f[i].v)) {
        cards[to] = { f: loc.f.map((fa, i) => ({ ...fa, ev: maxVC(fa.ev, inc.f[i].ev) })), vc: maxVC(loc.vc, inc.vc), stamp: loc.stamp };
        w.narrate(
          'same-text',
          L(
            `No ${BNAME[to].pt}: os números (${vcs(inc.vc)} e ${vcs(loc.vc)}) não se ordenam, mas a receita escrita é idêntica. O chef só anota o maior de cada número: ${vcs(cards[to].vc)}.`,
            `At ${BNAME[to].en}: the numbers (${vcs(inc.vc)} and ${vcs(loc.vc)}) can’t be ordered, but the written recipe is identical. The chef just keeps the larger of each: ${vcs(cards[to].vc)}.`,
          ),
          L(
            'Versões concorrentes com o mesmo valor: os siblings colapsam sem intervenção; o vector clock resultante é o máximo posição a posição.',
            'Concurrent versions holding the same value: the siblings collapse without intervention; the resulting vector clock is the position-wise maximum.',
          ),
          'info',
          16,
        );
      } else startConflict(br, inc, from);
    };

    // runners carry copies between branches (North ↔ Center, South ↔ Center)
    const runners: Runner[] = [
      { a: staff(w, 'runner', P(5.38, 7.85), 3), at: -1, cycle: [[NORTE, CENTRO], [CENTRO, NORTE]], k: 0, prio: [] },
      { a: staff(w, 'runner', P(10.62, 7.85), 3), at: -1, cycle: [[SUL, CENTRO], [CENTRO, SUL]], k: 1, prio: [] },
    ];
    runners[0].a.data.name = L('Mensageiro Norte–Centro', 'North–Center runner');
    runners[1].a.data.name = L('Mensageiro Sul–Centro', 'South–Center runner');
    const pathTo = (R: Runner, b: number) =>
      R.at === b
        ? []
        : R.at < 0
          ? [doorOf(b), insideOf(b), midOf(b), runSpot(b)]
          : [midOf(R.at), insideOf(R.at), doorOf(R.at), doorOf(b), insideOf(b), midOf(b), runSpot(b)];
    const runLoop = (R: Runner): void => {
      const [from, to] = R.prio.shift() ?? R.cycle[R.k++ % 2];
      const a = R.a;
      a.then(
        go(...pathTo(R, from)),
        until(() => !brs[from].chef.data.writing && !brs[from].merge),
        wait(0.8, 'work'),
        run(() => {
          const copy = cloneCard(cards[from]);
          a.data.copy = copy;
          a.hold('card', BCOL[from], lww ? hhmm(copy.stamp) : `${copy.vc[0]}·${copy.vc[1]}·${copy.vc[2]}`);
          copies++;
          w.narrate(
            'copy',
            L(
              `O mensageiro copiou o cartão do ${BNAME[from].pt} (${lww ? hhmm(copy.stamp) : vcs(copy.vc)}) e leva para o ${BNAME[to].pt}.`,
              `The runner copied the ${BNAME[from].en} card (${lww ? hhmm(copy.stamp) : vcs(copy.vc)}) and carries it to ${BNAME[to].en}.`,
            ),
            lww
              ? L('A réplica envia seu estado com o timestamp físico do último write.', 'The replica ships its state with the physical timestamp of its last write.')
              : L('A réplica envia seu estado junto com o vector clock [N, S, C].', 'The replica ships its state along with the vector clock [N, S, C].'),
            'info',
            20,
          );
        }),
        go(midOf(from), insideOf(from), doorOf(from), doorOf(to), insideOf(to), midOf(to), runSpot(to)),
        until(() => !brs[to].merge && !brs[to].chef.data.writing),
        wait(0.5, 'talk'),
        run(() => {
          deliver(to, a.data.copy as Card, from);
          a.drop();
          R.at = to;
        }),
        until((dt) => {
          a.data.rest = (a.data.rest ?? 0) + dt;
          if (R.prio.length || a.data.rest > 1.4) {
            a.data.rest = 0;
            return true;
          }
          return false;
        }),
        run(() => runLoop(R)),
      );
    };
    runners.forEach(runLoop);

    const spawn = () => {
      if (w.count('customer') > 30) return;
      const b = w.pick([NORTE, CENTRO, SUL]);
      const br = brs[b];
      if (br.line.length >= 4) return;
      const from = BX[b] < 3 || (BX[b] < 8 && w.chance(0.5)) ? P(-0.6, 7.75 + w.random() * 0.3) : P(16.6, 7.75 + w.random() * 0.3);
      const c = w.spawn('customer', customerLook(w), from, 1.9 + w.random() * 0.5);
      c.then(go(doorOf(b), insideOf(b)), run(() => br.line.join(c)), until(() => !!c.data.done));
    };

    w.narrate(
      'intro',
      lww
        ? L(
            'Três filiais, cada uma com sua cópia da receita da casa. Quem muda anota a hora do relógio da parede; o relógio do Norte está 6 minutos adiantado (compare com o rádio na calçada).',
            'Three branches, each with its own copy of the house recipe. Whoever edits writes the wall-clock time; the North clock is 6 minutes fast (compare with the radio on the sidewalk).',
          )
        : L(
            'Três filiais, cada uma com sua cópia da receita. No canto de cada cartão: N · S · C. Os mensageiros levam cópias Norte ↔ Centro e Sul ↔ Centro.',
            'Three branches, each with its own recipe copy. In each card’s corner: N · S · C. Runners carry copies North ↔ Center and South ↔ Center.',
          ),
      lww
        ? L('Três réplicas com Last-Write-Wins por relógio físico, com clock skew no Norte.', 'Three replicas using Last-Write-Wins on physical clocks, with clock skew at North.')
        : L('Três réplicas com vector clocks; a propagação é assíncrona (anti-entropy por mensageiros).', 'Three replicas with vector clocks; propagation is asynchronous (anti-entropy via runners).'),
    );

    return {
      act(id) {
        if (id === 'concurrent') {
          brs[NORTE].q.unshift({ field: 1, opt: cards[NORTE].f[1].v === 1 ? 2 : 1 });
          brs[SUL].q.unshift({ field: 0, opt: cards[SUL].f[0].v === 1 ? 2 : 1 });
          runners[0].prio = [[NORTE, CENTRO]];
          runners[1].prio = [[SUL, CENTRO]];
          brs[NORTE].chef.say(L('Vou mudar o picles!', 'Changing the pickles!'), 1.8);
          brs[SUL].chef.say(L('Vou mudar o molho!', 'Changing the sauce!'), 1.8);
          w.narrate(
            'both',
            L(
              'Norte e Sul mudam a receita ao mesmo tempo, sem saber um do outro: o Norte mexe no picles, o Sul no molho. Os dois mensageiros correm para o Centro.',
              'North and South change the recipe at the same time, unaware of each other: North edits the pickles, South the sauce. Both runners hurry to Center.',
            ),
            lww
              ? L(
                  'Duas escritas concorrentes em réplicas diferentes. Com LWW só uma sobrevive inteira — a de maior timestamp, não a mais nova.',
                  'Two concurrent writes on different replicas. Under LWW only one survives whole — the larger timestamp, not the newest.',
                )
              : L(
                  'Duas escritas concorrentes: [N+1, S, C] e [N, S+1, C]. Nenhuma domina a outra; o Centro vai detectar o conflito.',
                  'Two concurrent writes: [N+1, S, C] and [N, S+1, C]. Neither dominates; Center will detect the conflict.',
                ),
            'warn',
            2,
          );
        }
        if (id === 'clock') {
          offset[NORTE] += 15;
          brs[NORTE].clock.color = '#a3262a';
          brs[NORTE].clock.flashUntil = w.t + 4;
          brs[NORTE].chef.say(L('Já é essa hora?', 'Is it that late already?'), 1.8);
          w.narrate(
            'clock',
            L(
              `Alguém adiantou o relógio do Norte: agora ele marca ${hhmm(localMin(NORTE))}, ${Math.round(offset[NORTE])} minutos à frente do rádio.`,
              `Someone pushed the North clock forward: it now reads ${hhmm(localMin(NORTE))}, ${Math.round(offset[NORTE])} minutes ahead of the radio.`,
            ),
            lww
              ? L(
                  'Clock skew maior: toda escrita do Norte vai “ganhar” por muito tempo, apagando escritas legítimas das outras réplicas.',
                  'Bigger clock skew: every North write will “win” for a long time, erasing legitimate writes from the other replicas.',
                )
              : L(
                  'Vector clocks não usam o relógio da parede: contam eventos. O relógio errado não muda nenhuma comparação.',
                  'Vector clocks ignore the wall clock: they count events. The wrong clock changes no comparison.',
                ),
            lww ? 'bad' : 'good',
            2,
          );
        }
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 0.9); n > 0; n--) spawn();
        radio.lines = [hhmm(realMin())];

        for (const br of brs) {
          const card = cards[br.b];
          br.clock.text = L(`${BNAME[br.b].pt} · 🕐 ${hhmm(localMin(br.b))}`, `${BNAME[br.b].en} · 🕐 ${hhmm(localMin(br.b))}`);
          if (br.clock.flashUntil && w.t > br.clock.flashUntil) {
            br.clock.color = BCOL[br.b];
            br.clock.flashUntil = 0;
          }
          br.board.lines = [
            ...FIELDS.map((F, i) => {
              const fv = card.f[i];
              const txt = L(`${F.name.pt}: ${optOf(i, fv.v).pt}`, `${F.name.en}: ${optOf(i, fv.v).en}`);
              return w.t - fv.at < 3 ? { t: txt, c: '#ffd27a' } : txt;
            }),
            lww ? { t: `🕐 ${hhmm(card.stamp)}`, c: '#9fd3ff' } : { t: vcs(card.vc), c: '#9fd3ff' },
          ];
          // spontaneous recipe tweaks
          if (w.t >= br.nextEdit) {
            br.nextEdit = w.t + (br.b === CENTRO ? w.between(45, 60) : w.between(28, 40));
            if (!br.q.length) br.q.push({ field: Math.floor(w.random() * FIELDS.length), opt: Math.floor(w.random() * 4) % 3 });
          }
          // register
          br.reg.busy = !!br.current;
          if (!br.current) {
            const c = br.line.frontReady();
            if (c) {
              br.current = c;
              br.left = w.between(1.3, 2);
              br.cashier.pose = 'work';
            }
          } else {
            br.left -= dt;
            if (br.left <= 0) {
              const c = br.current;
              br.current = null;
              br.cashier.pose = undefined;
              br.line.leave(c);
              c.data.done = true;
              c.hold('tray');
              c.mood = 'happy';
              if (br.lostField >= 0) {
                const i = br.lostField;
                br.lostField = -1;
                c.mood = 'angry';
                c.say(L(`Ué, o ${FIELDS[i].name.pt.toLowerCase()} voltou a ser o antigo?`, `Huh, is the ${FIELDS[i].name.en.toLowerCase()} back to the old one?`), 2.6);
                w.narrate(
                  'noticed',
                  L(
                    `Um cliente do ${BNAME[br.b].pt} reparou: o ${FIELDS[i].name.pt.toLowerCase()} que essa filial tinha mudado voltou ao antigo, e o chef nem sabe por quê.`,
                    `A ${BNAME[br.b].en} customer noticed: the ${FIELDS[i].name.en.toLowerCase()} this branch had changed is back to the old one, and the chef has no idea why.`,
                  ),
                  L(
                    'A perda do LWW é silenciosa: nenhuma réplica registra o conflito; só o usuário percebe que sua escrita sumiu.',
                    'LWW loss is silent: no replica records a conflict; only the user notices their write disappeared.',
                  ),
                  'bad',
                  10,
                );
              } else if (w.chance(br.b === CENTRO ? 0.05 : 0.12)) {
                const r = w.pick(REQUESTS);
                if (card.f[r.field].v !== r.opt && !br.q.length && !br.merge) {
                  c.say(r.say, 2.2);
                  br.q.push({ field: r.field, opt: r.opt });
                }
              }
              if (!br.seating.dine(c, br.shop, 5)) br.shop.out(c, [P(c.x, c.y + 0.5)]);
            }
          }
        }

        const same = [0, 1, 2].every((i) => cards[0].f[i].v === cards[1].f[i].v && cards[1].f[i].v === cards[2].f[i].v);
        w.stat('edits', L('Mudanças na receita', 'Recipe changes'), edits);
        w.stat('copies', L('Cópias levadas', 'Copies carried'), copies);
        if (lww) w.stat('lost', L('Mudanças perdidas sem aviso', 'Changes silently lost'), lost, lost ? 'bad' : 'good');
        else {
          w.stat('ff', L('Cartões trocados com segurança', 'Cards safely replaced'), fastForward, 'good');
          w.stat('conflicts', L('Edições ao mesmo tempo (combinadas à mão)', 'Simultaneous edits (merged by hand)'), conflicts, conflicts ? 'warn' : undefined);
        }
        w.stat('same', L('Os 3 cartões iguais?', 'All 3 cards equal?'), same ? '✓' : '✗', same ? 'good' : 'warn');
        w.stat('skew', L('Relógio do Norte adiantado', 'North clock ahead'), `+${Math.round(offset[NORTE])} min`, offset[NORTE] > 10 ? 'bad' : 'warn');
      },
    };
  },
};

export const FLUXO_SCENARIOS: ScenarioDef[] = [esteira, receitas];
