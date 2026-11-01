import type { Prop, ScenarioDef, Ticket } from '../engine/types';
import { L, P } from '../engine/types';
import { COLORS, counterRow, patience, Seating, shop, staff } from '../engine/kit';
import { Actor, go, Line, run, until, wait } from '../engine/world';

// ------------------------------------------------------------------ observability: metrics, alerts, SLO
/** Simulated seconds per restaurant minute (the wall clock starts at 12:00). */
const MIN = 2.5;
const META = 8;
const GARANTIA = 20;
const LIMITE = 8;
const SENSIVEL = 3;
const BUDGET = 10;
const HORA = 60 * MIN;
const RECEITAS = [L('Burger de Abacaxi', 'Pineapple Burger'), L('Burger de Gorgonzola', 'Gorgonzola Burger'), L('Burger Picante', 'Spicy Burger'), L('Burger de Cogumelo', 'Mushroom Burger')];

const hhmm = (minute: number) => {
  const m = 12 * 60 + Math.floor(minute);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
};
const tally = (n: number) => {
  if (n <= 0) return '—';
  const groups: string[] = [];
  for (let k = 0; k < Math.min(n, 20); k += 5) groups.push('|'.repeat(Math.min(5, n - k)));
  return groups.join(' ') + (n > 20 ? ` +${n - 20}` : '');
};
const quantile = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.max(0, Math.min(s.length - 1, Math.ceil(q * s.length) - 1))];
};

type Ln = L | string | { t: L | string; c?: string };
const CLEAR = 'rgba(0,0,0,0)';
const ZS = 34;

/**
 * The renderer lays face-'x' wall text out over twice the prop's length (centred on its right edge),
 * so wall text rides on a transparent sign half as long as the backing prop it labels.
 */
const twinOf = (bg: Prop, o: Partial<Prop> = {}): Prop => ({
  kind: 'sign',
  x: bg.x,
  y: bg.y,
  z: bg.z,
  len: (bg.len ?? 1.4) / 2,
  h: bg.h ?? 0.34,
  size: bg.size,
  ink: bg.ink,
  text: '',
  color: CLEAR,
  hang: false,
  depthBias: 0.02,
  ...o,
});

interface Order {
  n: number;
  c: Actor;
  t0: number;
  slow: boolean;
  cook: number;
  ticket: Ticket;
}

interface Reg {
  i: number;
  x: number;
  prop: Prop;
  sign: Prop;
  signBg: Prop;
  line: Line;
  staff: Actor | null;
  open: boolean;
  cur: Actor | null;
  left: number;
}

export const quadroDaGerencia: ScenarioDef = {
  id: 'quadro-da-gerencia',
  group: 'gerencia',
  icon: '🔔',
  title: L('O quadro da gerência', 'The manager’s chalkboard'),
  simulators: [],
  concepts: [
    'Métricas: contador, gauge, histograma',
    'Percentis p50 / p99 (a média esconde a cauda)',
    'Alertas: limiar + duração',
    'Fadiga de alertas',
    'Runbook',
    'SLI / SLO / SLA',
    'Error budget',
    'Monitoramento de performance',
  ],
  size: { w: 16, h: 12 },
  modes: [
    {
      id: 'contagens',
      label: L('Contagens', 'Tallies'),
      kitchen: L(
        'Um ajudante leva as comandas servidas ao escritório: põe um grão no pote por lanche, risca tracinhos por bloco de 5 minutos e espeta cada comanda na coluna dos minutos que ela levou. O gerente lê o termômetro do óleo e escreve "metade em até X min / quase todos em até Y min".',
        'A helper carries served tickets to the office: one bean in the jar per burger, tally marks per 5-minute block, and each ticket pinned in the column of minutes it took. The manager reads the oil thermometer and writes "half within X min / almost all within Y min".',
      ),
      system: L(
        'Três tipos de métrica: contador (só cresce: o pote de grãos; a taxa é a inclinação), gauge (valor instantâneo que sobe e desce: o termômetro) e histograma (distribuição em faixas: o quadro de pinos), de onde saem os percentis p50 e p99. A média esconde a cauda lenta.',
        'Three metric types: counter (only grows: the bean jar; the rate is its slope), gauge (instant value that goes up and down: the thermometer) and histogram (distribution in buckets: the pin board), from which p50 and p99 percentiles come. The average hides the slow tail.',
      ),
    },
    {
      id: 'alarme',
      label: L('Sino da gerência', 'Manager’s bell'),
      kitchen: L(
        'Regra no quadro: "se a fila passar de 8 por 2 minutos, toque o sino". A recepcionista vira a ampulheta quando a fila passa de 8; se a areia acabar com a fila ainda grande, ela toca o sino e o gerente pega a pasta vermelha e abre o Caixa 2.',
        'Rule on the board: "if the line passes 8 for 2 minutes, ring the bell". The host flips the hourglass when the line passes 8; if the sand runs out with the line still long, she rings the bell and the manager grabs the red folder and opens Register 2.',
      ),
      system: L(
        'Alerta = limiar + duração (for: 2m): picos curtos não acordam ninguém, problemas sustentados sim. Todo alerta deve apontar para um runbook (a pasta vermelha). Um limiar sensível demais causa fadiga de alertas: o time passa a ignorar o sino e perde o incidente real.',
        'Alert = threshold + duration (for: 2m): short blips wake nobody, sustained problems do. Every alert should point to a runbook (the red folder). An oversensitive threshold causes alert fatigue: the team starts ignoring the bell and misses the real incident.',
      ),
    },
    {
      id: 'promessa',
      label: L('A promessa da casa', 'House promise'),
      kitchen: L(
        'O quadro diz "9 de cada 10 lanches em até 8 min" e mostra a conta desta hora. Uma tira de 10 quadradinhos é a folga para atrasos: cada lanche atrasado apaga um. Sem quadradinhos, nada de receita nova. Na porta, a placa: passou de 20 min, a sobremesa é por nossa conta.',
        'The board says "9 out of 10 burgers within 8 min" and shows this hour’s count. A strip of 10 squares is the allowance for late burgers: each late one erases a square. Out of squares, no new recipes. At the door, the sign: over 20 min, dessert is on us.',
      ),
      system: L(
        'SLI = a medida (fração de lanches em até 8 min). SLO = a meta interna (90%). Error budget = os 10% que podem falhar; mudanças (receitas novas) gastam esse orçamento, e quando ele acaba o time congela mudanças e foca em confiabilidade. SLA = o contrato com o cliente, mais frouxo que o SLO, com multa (a sobremesa grátis).',
        'SLI = the measurement (fraction of burgers within 8 min). SLO = the internal target (90%). Error budget = the 10% allowed to fail; changes (new recipes) spend it, and when it runs out the team freezes changes and focuses on reliability. SLA = the customer contract, looser than the SLO, with a penalty (the free dessert).',
      ),
    },
  ],
  actions: [
    { id: 'esfriar', icon: '🥶', label: L('Chapa Começa a Esfriar', 'Griddle Starts Cooling') },
    { id: 'onibus', icon: '🚌', label: L('Ônibus Chega', 'Bus Arrives') },
    { id: 'sensivel', icon: '🔔', label: L('Sino Muito Sensível', 'Oversensitive Bell'), modes: ['alarme'] },
  ],
  build(w, mode) {
    const s = shop(w, { doorX: 10.5 });
    s.roomProp.zones = [
      { x: 1, y: 1, w: 6, d: 3, floor: 'wood' },
      { x: 7, y: 1, w: 8, d: 3, floor: 'kitchen' },
    ];
    const label = (o: Partial<Prop> & { x: number; y: number; z: number; len: number }): [Prop, Prop] => {
      const bg = w.add<Prop>({ kind: 'sign', ...o, text: '' });
      return [bg, w.add(twinOf(bg, { text: o.text ?? '' }))];
    };
    const chalkboard = (x: number, y: number, z: number, len: number, h: number, rows: number, extra: Partial<Prop> = {}) => {
      w.add<Prop>({ kind: 'chalk', x, y, face: 'x', len, h, z, title: '', lines: [], ...extra });
      const top = z + h;
      const at = (px: number, size: number, ink: string) =>
        w.add<Prop>({ kind: 'sign', x: x + 0.1, y, z: top - px / ZS - 0.1, len: len / 2 - 0.1, h: 0.2, size, ink, text: '', color: CLEAR, hang: false, depthBias: 0.02 });
      const step = Math.min(8.5, (h * ZS - 21) / Math.max(1, rows - 1));
      const titleP = at(7.5, 7, '#f6e7a8');
      const rowP = Array.from({ length: rows }, (_, k) => at(17 + k * step, 6.4, '#f4f4ee'));
      return {
        set title(v: L | string) {
          titleP.text = v;
        },
        set lines(v: Ln[]) {
          rowP.forEach((p, k) => {
            const ln = v[k];
            const obj = ln && typeof ln === 'object' && 't' in ln ? ln : { t: ln ?? '', c: undefined };
            p.text = obj.t;
            p.ink = obj.c ?? '#f4f4ee';
          });
        },
      };
    };
    label({ x: 7.05, y: 1, z: 1.95, len: 4.5, h: 0.38, size: 10, color: '#c8433b', ink: '#fff4dc', hang: false, text: L('Lanchonete da Esquina', 'Corner Burger Joint') });

    // --- kitchen back line
    counterRow(w, 7, 1, 8, 'x');
    const griddle = w.add<Prop>({ kind: 'griddle', x: 7, y: 1, w: 2, d: 1, patties: [], slots: 5, hot: true });
    const fryer = w.add<Prop>({ kind: 'fryer', x: 9, y: 1, busy: false });
    w.add({ kind: 'emoji', x: 9, y: 1, z: 1.05, e: '🌡️', size: 11 });
    const cutting = w.add<Prop>({ kind: 'board', x: 10, y: 1, z: 0.9, busy: false });
    const [, gauge] = label({ x: 7.05, y: 1, z: 1.45, len: 2.9, h: 0.3, color: '#2b2b30', hang: false });
    const clock = w.add<Prop>({ kind: 'emoji', x: 9.8, y: 0.5, z: 1.5, e: '🕛', size: 15 });
    const [, clockSign] = label({ x: 10.65, y: 1, z: 1.45, len: 1.0, h: 0.3, color: '#2b2b30', hang: false, text: '12:00' });
    w.add({ kind: 'crate', x: 14, y: 2.1, s: 0.6, color: COLORS.ketchup, label: L('Gás', 'Gas') });
    const cookA = staff(w, 'cook', P(7.6, 2.45));
    const cookB = staff(w, 'cook', P(8.6, 2.45));
    const fryGuy = staff(w, 'fryer', P(9.5, 2.45));

    // --- front counter: two registers + the pickup pass
    counterRow(w, 6, 3.8, 4, 'x', 'red');
    counterRow(w, 10, 3.8, 4, 'x');
    const rail = w.add<Prop>({ kind: 'rail', x: 10.1, y: 3.8, w: 3.8, z: 1.7, tickets: [] as Ticket[], max: 12 });
    label({ x: 11.1, y: 3.8, z: 2.0, len: 1.8, text: L('Retirada', 'Pick-up') });
    const passChef = staff(w, 'chef', P(12, 3.3), 3.4);
    passChef.look = { ...passChef.look, hat: 'tall' };
    const line1 = new Line([P(7, 5.2), P(7, 8.3), P(1.6, 8.3), P(1.6, 6.3)], 0.62);
    const line2 = new Line([P(9, 5.2), P(9, 8.4), P(9, 9.8)], 0.62);
    const regs: Reg[] = [line1, line2].map((line, i) => {
      const x = 6.5 + i * 2;
      const prop = w.add<Prop>({ kind: 'register', x, y: 3.8, z: 0.9, label: String(i + 1) });
      const [signBg, sign] = label({ x: x - 0.2, y: 3.8, z: 1.75, len: 1.4, text: L(`Caixa ${i + 1}`, `Register ${i + 1}`) });
      const closed = mode === 'alarme' && i === 1;
      if (closed) {
        sign.text = L('Caixa 2 · fechado', 'Register 2 · closed');
        signBg.color = '#6d7a8c';
        prop.label = undefined;
      }
      return { i, x, prop, sign, signBg, line, staff: closed ? null : staff(w, 'cashier', P(x + 0.5, 3.3)), open: !closed, cur: null, left: 0 };
    });
    const [reg1, reg2] = regs;

    // --- salon
    const seating = new Seating(w, [P(11.3, 6.9), P(13.5, 6.9)]);
    w.add({ kind: 'plant', x: 14.2, y: 4.9 });
    w.add({ kind: 'lamp', x: 12.3, y: 6.2 });
    const spots: (Actor | null)[] = Array(14).fill(null);
    const spotPos = (k: number) => P(10.45 + (k % 7) * 0.6, k < 7 ? 5.25 : 5.95);

    // --- the manager's office (all boards on the back wall)
    const boardA = chalkboard(3.55, 1, 1.0, 3.4, 1.3, 4);
    const boardB = chalkboard(11.7, 1, 1.0, 3.2, 1.3, 4);
    counterRow(w, 2, 2.2, 2, 'x', 'wood', 0.8);
    counterRow(w, 1, 4, 3, 'x', 'wood', 0.6);
    const bell = w.add<Prop>({ kind: 'bell', x: 1.3, y: 4, z: 0.6, ring: -9 });
    const mgr = staff(w, 'manager', P(3.2, 1.75));
    mgr.data.name = L('Gerente', 'Manager');
    const DESK = P(3.2, 1.75);
    const BOARD_A = P(5.0, 1.5);
    const PEG = P(2.3, 1.5);
    const OUT = [P(4.6, 1.75), P(6.5, 2.95)];
    const BACK = [P(6.5, 2.95), P(4.6, 1.75)];

    // mode-specific office furniture
    // the pin board's pins spread over twice its length too: a full-size blank board behind a half-length one with the pins
    if (mode === 'contagens') w.add({ kind: 'pegboard', x: 1.15, y: 1, face: 'x', len: 2.3, h: 0.95, z: 1.1, pins: [], cols: 10 });
    const peg = mode === 'contagens' ? w.add<Prop>({ kind: 'pegboard', x: 1.15, y: 1, face: 'x', len: 1.15, h: 0.95, z: 1.1, pins: Array(60).fill(false), cols: 10, hi: [], depthBias: 0.02 }) : null;
    const pegTitle =
      mode === 'contagens' ? label({ x: 1.15, y: 1, z: 2.08, len: 2.3, h: 0.22, size: 5.5, hang: false, text: L('Minutos de espera · 1 pino = 1 lanche', 'Minutes waited · 1 pin = 1 burger') })[1] : null;
    if (peg) {
      const [axis] = label({ x: 1.15, y: 1, z: 0.88, len: 2.3, h: 0.2, color: '#2b2b30', hang: false });
      ['2', '4', '6', '8', '10', '12', '14', '16', '18', '20+'].forEach((t, k) =>
        w.add(twinOf(axis, { x: 1.15 + (k + 0.5) * 0.23 - 0.115, len: 0.115, size: 5, text: t, depthBias: 0.04 })),
      );
    }
    const sideBoard = mode !== 'contagens' ? chalkboard(1.15, 1, 1.0, 2.3, 1.3, 3) : null;
    const jar = mode === 'contagens' ? w.add<Prop>({ kind: 'basket', x: 2, y: 2.2, z: 0.8, items: 0, item: 'coins', itemColor: '#6b3d22', color: '#cfe3ea' }) : null;
    const folder = mode === 'alarme' ? w.add<Prop>({ kind: 'book', x: 3, y: 2.2, z: 0.8, color: COLORS.red, label: L('Pasta', 'Folder') }) : null;
    const hourglass = mode === 'alarme' ? w.add<Prop>({ kind: 'hourglass', x: 2.3, y: 4, z: 0.6, p: 0 }) : null;
    const host = mode === 'alarme' ? staff(w, 'host', P(2.6, 5.45)) : null;
    if (host) host.data.name = L('Recepcionista', 'Host');
    const spike = mode === 'contagens' ? w.add<Prop>({ kind: 'spike', x: 13, y: 3.8, z: 0.9, n: 0, colors: [] }) : null;
    const helper = mode === 'contagens' ? staff(w, 'runner', P(13.2, 2.95), 2.5) : null;
    if (helper) helper.data.name = L('Ajudante da gerência', 'Manager’s helper');
    const recipeBook = mode === 'promessa' ? w.add<Prop>({ kind: 'book', x: 12, y: 1, z: 0.9, color: '#2a7a4a', label: L('Receitas', 'Recipes') }) : null;
    if (mode === 'promessa') w.add({ kind: 'emoji', x: 13, y: 1, z: 0.95, e: '🍍', size: 12 });
    const chef = mode === 'promessa' ? staff(w, 'chef', P(12.6, 2.45)) : null;
    if (chef) chef.data.name = L('Chef das receitas novas', 'New-recipe chef');
    if (mode === 'promessa') {
      const sla = chalkboard(11.0, 8.45, 0.75, 1.9, 0.9, 2, { standing: true });
      sla.title = L('Nossa garantia', 'Our guarantee');
      sla.lines = [L('Passou de 20 min?', 'Over 20 min?'), L('Sobremesa grátis!', 'Free dessert!')];
    }

    // --- shared state
    let served = 0;
    let gaveUp = 0;
    let orderNo = 40;
    const queue: Order[] = [];
    const slots: (Order | null)[] = Array(8).fill(null);
    const ready: Order[] = [];
    let passBusy = false;
    let grillT = 215;
    let oilT = 178;
    let cold = false;
    let coldAt = 0;
    let fixing = false;
    let chefHelping = false;
    let newRecipeLeft = 0;
    const minuteNow = () => w.t / MIN;
    const total = () => line1.length + line2.length;

    // contagens
    const spiked: { mins: number; at: number }[] = [];
    let spikedSince = 0;
    const pinned: number[] = [];
    const blocks = new Map<number, number>();
    let lastBlock = -1;
    let beans = 0;
    let oilNote: { v: number; at: number } | null = null;

    // alarme
    let sensitive = false;
    let timing = false;
    let underFor = 0;
    let overT = 0;
    let alarm = false;
    let ack = false;
    let mgrState: 'desk' | 'runbook' | 'check' | 'trip' = 'desk';
    let calmFor = 0;
    let rings = 0;
    let blips = 0;
    let falseAlarms = 0;
    let falseTotal = 0;
    let ignoring = false;
    let realOver = 0;
    let missedSaid = false;
    let teamAt = 0;
    let wasAbove = false;
    let hostHandUntil = 0;
    const bellLog: (L | { t: L; c?: string })[] = [];

    // promessa
    let hour = 0;
    let hourOk = 0;
    let hourTot = 0;
    let hourLate = 0;
    let pendingErase = 0;
    let erased = 0;
    let frozen = false;
    let desserts = 0;
    let recipeIdx = -1;

    const logBell = (entry: L | { t: L; c?: string }) => {
      bellLog.push(entry);
      if (bellLog.length > 4) bellLog.shift();
    };

    // --- customers
    const chooseLine = (): Line => {
      if (!reg2.open) return line1;
      const load = (r: Reg) => r.line.length + (r.cur ? 1 : 0);
      return load(reg2) < load(reg1) ? line2 : line1;
    };
    const enter = (c: Actor) => {
      c.then(
        go(s.door, s.inside),
        run(() => {
          c.data.t0 = w.t;
          chooseLine().join(c);
        }),
        until(() => !!c.data.ordered),
      );
    };
    const spawnGroup = (n: number, side: 'l' | 'r') => {
      for (let k = 0; k < n; k++) {
        const c = s.customer({ side });
        c.x += (side === 'l' ? -1 : 1) * k * 0.4;
        enter(c);
      }
    };

    // --- kitchen
    const cookTime = (o: Order) => {
      const heat = Math.pow(215 / Math.max(110, grillT), 2);
      const load = Math.min(1.5, 1 + 0.04 * Math.max(0, queue.length - 4));
      return 5 * heat * load * (o.slow ? 1.6 : 1);
    };

    const ring = () => {
      bell.ring = w.t;
      rings++;
      w.puff('note', P(1.8, 4.5), 1.0, 2);
      if (host) {
        host.pose = 'hand';
        hostHandUntil = w.t + 0.5;
      }
    };

    // --- alarme: manager routines
    const openReg2 = () => {
      reg2.open = true;
      calmFor = 0;
      reg2.staff = mgr;
      reg2.prop.label = '2';
      reg2.sign.text = L('Caixa 2', 'Register 2');
      reg2.signBg.color = undefined;
      const back = line1.members.slice(Math.ceil(line1.length / 2));
      for (const m of back) {
        line1.leave(m);
        line2.join(m);
      }
      mgr.say(L('Fila da direita, venham para cá!', 'Right half of the line, over here!'), 2);
      logBell({ t: L(`${hhmm(minuteNow())} sino: Caixa 2 aberto`, `${hhmm(minuteNow())} bell: Register 2 open`), c: '#9fe3a0' });
      w.narrate(
        'open2',
        L(
          `Passo 1 da pasta vermelha: o gerente abriu o Caixa 2 e chamou metade da fila (${line2.length} pessoas) para lá.`,
          `Red folder step 1: the manager opened Register 2 and called half of the line (${line2.length} people) over.`,
        ),
        L(
          'Mitigação seguindo o runbook: escalar capacidade (mais uma instância atendendo). O runbook transforma o alerta numa ação conhecida, sem improviso às pressas.',
          'Mitigation by the runbook: scale out capacity (one more instance serving). The runbook turns the alert into a known action, no improvising under pressure.',
        ),
        'good',
        6,
      );
    };
    const closeReg2 = () => {
      for (const m of [...line2.members]) {
        line2.leave(m);
        line1.join(m);
      }
      reg2.open = false;
      reg2.staff = null;
      reg2.prop.label = undefined;
      reg2.sign.text = L('Caixa 2 · fechado', 'Register 2 · closed');
      reg2.signBg.color = '#6d7a8c';
      mgr.pose = undefined;
      alarm = false;
      ack = false;
      w.narrate(
        'close2',
        L('A fila acalmou. O gerente fecha o Caixa 2, devolve a pasta vermelha à mesa e anota no caderno do sino.', 'The line calmed down. The manager closes Register 2, puts the red folder back on the desk and notes it in the bell log.'),
        L('O alerta se resolveu sozinho quando a métrica voltou abaixo do limiar; o registro alimenta o pós-incidente (o que tocou, quando, o que foi feito).', 'The alert resolved once the metric dropped below the threshold; the log feeds the post-incident review (what fired, when, what was done).'),
        'info',
        10,
      );
    };
    const runbook = () => {
      mgrState = 'runbook';
      ack = true;
      mgr.now(
        go(P(3.5, 1.75)),
        run(() => {
          if (folder) folder.hidden = true;
          mgr.hold('book', COLORS.red);
          mgr.say(L('Pasta vermelha, passo 1: abrir o Caixa 2!', 'Red folder, step 1: open Register 2!'), 2.2);
          w.narrate(
            'runbook',
            L('O gerente ouviu o sino, pegou a pasta vermelha e leu o passo 1 sem precisar pensar: abrir o Caixa 2.', 'The manager heard the bell, grabbed the red folder and read step 1 without having to think: open Register 2.'),
            L('Runbook: cada alerta aponta para um procedimento escrito. Quem atende não precisa diagnosticar do zero às 3 da manhã.', 'Runbook: every alert points to a written procedure. Whoever answers doesn’t have to diagnose from scratch at 3 a.m.'),
            'info',
            6,
          );
        }),
        wait(1.3, 'talk'),
        go(...OUT, P(9, 2.95), P(9, 3.3)),
        run(() => {
          mgr.drop();
          openReg2();
        }),
        until(() => calmFor >= 6 && !reg2.cur),
        run(closeReg2),
        go(P(9, 2.95), ...BACK, DESK),
        run(() => {
          if (folder) folder.hidden = false;
          mgrState = 'desk';
        }),
      );
    };
    const checkTrip = () => {
      mgrState = 'check';
      mgr.now(
        go(P(4.6, 1.75), P(5, 3.4), P(5, 5.0)),
        run(() => mgr.face(P(7, 7))),
        wait(0.9),
        run(() => {
          if (realOver >= 2 * MIN) {
            runbook();
            return;
          }
          falseAlarms++;
          falseTotal++;
          mgr.say(L('De novo? A fila está andando...', 'Again? The line is moving...'), 1.8);
          logBell({ t: L(`${hhmm(minuteNow())} sino: alarme falso`, `${hhmm(minuteNow())} bell: false alarm`), c: '#f6c77a' });
          w.narrate(
            'false-alarm',
            L(
              `O sino tocou com só ${total()} pessoas na fila. O gerente largou tudo, foi olhar e voltou: alarme falso nº ${falseAlarms}.`,
              `The bell rang with only ${total()} people in line. The manager dropped everything, went to look and came back: false alarm #${falseAlarms}.`,
            ),
            L('Falso positivo: o alerta disparou sem impacto real. Cada um custa atenção e confiança no alerta.', 'False positive: the alert fired with no real impact. Each one costs attention and trust in the alert.'),
            'warn',
            4,
          );
        }),
        go(P(5, 3.4), P(4.6, 1.75), DESK),
        run(() => {
          mgrState = 'desk';
          if (falseAlarms >= 3 && !ignoring && sensitive) {
            ignoring = true;
            missedSaid = false;
            teamAt = w.t + 3;
            mgr.think('🙉', 3);
            mgr.say(L('Esse sino não para! Vou ignorar.', 'That bell never stops! I’ll ignore it.'), 2.4);
            w.narrate(
              'fatigue',
              L('Depois de 3 alarmes falsos, o gerente parou de levantar quando o sino toca. Agora ele toca e ninguém vem.', 'After 3 false alarms the manager stopped getting up when the bell rings. Now it rings and nobody comes.'),
              L('Fadiga de alertas: alertas barulhentos ensinam o time a ignorá-los. O problema não é o sino, é a regra sem duração e com limiar baixo.', 'Alert fatigue: noisy alerts teach the team to ignore them. The problem isn’t the bell, it’s the rule with no duration and a low threshold.'),
              'bad',
              6,
            );
          }
        }),
      );
    };

    const realize = () => {
      ignoring = false;
      sensitive = false;
      falseAlarms = 0;
      wasAbove = false;
      mgr.say(L('Esse era de verdade! Volta a regra antiga.', 'That one was real! Bring back the old rule.'), 2.4);
      logBell({ t: L(`${hhmm(minuteNow())} cliente reclamou!`, `${hhmm(minuteNow())} customer complained!`), c: '#ff9a7a' });
      w.narrate(
        'fix-rule',
        L('Só quando um cliente veio reclamar na porta do escritório o gerente percebeu. Ele volta a regra "acima de 8 por 2 minutos" e corre com a pasta vermelha.', 'Only when a customer came to complain at the office door did the manager notice. He restores the "above 8 for 2 minutes" rule and runs with the red folder.'),
        L('Detectado pelo cliente, não pelo alerta: o pior jeito de descobrir um incidente. Correção: alertas acionáveis, com limiar e duração baseados no impacto real, poucos e confiáveis, cada um com runbook.', 'Detected by the customer, not the alert: the worst way to learn about an incident. Fix: actionable alerts with impact-based threshold and duration, few and trustworthy, each with a runbook.'),
        'good',
        10,
      );
      alarm = true;
      runbook();
    };
    const complain = () => {
      const from = line1.length ? line1 : line2;
      const c = from.members[from.length - 1];
      if (!c) {
        if (mgrState === 'desk') realize();
        return;
      }
      from.leave(c);
      c.data.ordered = true;
      c.mood = 'angry';
      gaveUp++;
      c.now(
        go(P(5, 5.4)),
        run(() => c.say(L('Ninguém vai abrir outro caixa?!', 'Is nobody opening another register?!'), 2.2)),
        wait(1.8, 'talk'),
        run(() => {
          if (mgrState === 'desk') realize();
          else ignoring = sensitive = false;
          s.out(c);
        }),
      );
    };

    // --- contagens: manager round and helper loop
    const writePercentiles = () => {
      if (pinned.length < 3) {
        boardA.lines = [L('Poucos pinos ainda...', 'Too few pins yet...')];
        return;
      }
      const p50 = Math.round(quantile(pinned, 0.5));
      const p99 = Math.round(quantile(pinned, 0.99));
      const avg = pinned.reduce((a, b) => a + b, 0) / pinned.length;
      const slow = pinned.filter((m) => m > META).length;
      const hides = slow > 0 && p99 >= avg * 1.5;
      const avgEn = avg.toFixed(1);
      const avgPt = avgEn.replace('.', ',');
      boardA.lines = [
        L(`Metade em até ${p50} min`, `Half within ${p50} min`),
        L(`Quase todos em até ${p99} min`, `Almost all within ${p99} min`),
        { t: L(`Média: ${avgPt} min`, `Average: ${avgEn} min`), c: '#f6c77a' },
        hides ? { t: L(`${slow} ${slow > 1 ? 'esperaram' : 'esperou'} mais de ${META} min!`, `${slow} waited over ${META} min!`), c: '#ff9a7a' } : L('Todos parecidos, tudo bem', 'All similar, all good'),
      ];
      if (peg) {
        const col = (m: number) => Math.min(9, Math.floor(m / 2));
        const counts = Array(10).fill(0) as number[];
        for (const m of pinned) counts[col(m)]++;
        const unit = Math.max(1, Math.ceil(Math.max(...counts) / 6));
        const top = (c: number) => (6 - Math.ceil(counts[c] / unit)) * 10 + c;
        peg.hi = [top(col(p50)), top(col(p99))];
      }
      w.narrate(
        'percentis',
        L(
          `O gerente contou os pinos e escreveu: metade dos clientes recebeu o lanche em até ${p50} min; quase todos em até ${p99} min.`,
          `The manager counted the pins and wrote: half of the customers got their burger within ${p50} min; almost all within ${p99} min.`,
        ),
        L(`Percentis do histograma: p50 = ${p50} min (mediana), p99 = ${p99} min (a cauda). O p99 é o que o cliente mais azarado sente.`, `Histogram percentiles: p50 = ${p50} min (median), p99 = ${p99} min (the tail). p99 is what the unluckiest customer feels.`),
        'info',
        20,
      );
      if (hides) {
        w.narrate(
          'media',
          L(
            `A média diz ${avgPt} min e parece ótima, mas ${slow > 1 ? `${slow} clientes esperaram` : 'um cliente esperou'} mais de ${META} min. Os pinos lá na direita do quadro contam a história que a média esconde.`,
            `The average says ${avgEn} min and looks great, but ${slow > 1 ? `${slow} customers` : 'one customer'} waited over ${META} min. The pins on the right of the board tell the story the average hides.`,
          ),
          L('A média dilui a cauda: alguns pedidos muito lentos mal mexem nela. Monitore p95/p99 (ou o histograma inteiro), não só a média.', 'The average dilutes the tail: a few very slow requests barely move it. Monitor p95/p99 (or the whole histogram), not just the mean.'),
          'warn',
          20,
        );
      }
    };
    const updatePegboard = () => {
      if (!peg) return;
      const counts = Array(10).fill(0) as number[];
      for (const m of pinned) counts[Math.min(9, Math.floor(m / 2))]++;
      const unit = Math.max(1, Math.ceil(Math.max(...counts) / 6));
      const pins: boolean[] = [];
      for (let r = 0; r < 6; r++) for (let c = 0; c < 10; c++) pins.push(5 - r < Math.ceil(counts[c] / unit));
      peg.pins = pins;
      if (pegTitle) pegTitle.text = L(`Minutos de espera · 1 pino = ${unit} lanche${unit > 1 ? 's' : ''}`, `Minutes waited · 1 pin = ${unit} burger${unit > 1 ? 's' : ''}`);
    };
    const writeBoardB = () => {
      const blk = Math.floor(minuteNow() / 5) * 5;
      boardB.lines = [
        L(`Pote: ${beans} lanches desde 12:00`, `Jar: ${beans} burgers since 12:00`),
        `${hhmm(blk - 5)}  ${tally(blocks.get(blk - 5) ?? 0)}`,
        `${hhmm(blk)}  ${tally(blocks.get(blk) ?? 0)}`,
        oilNote ? L(`Óleo às ${hhmm(oilNote.at)}: ${oilNote.v}°`, `Oil at ${hhmm(oilNote.at)}: ${oilNote.v}°`) : L('Óleo: ainda não medido', 'Oil: not read yet'),
      ];
    };
    const mgrRound = () => {
      mgr.then(
        wait(2.5),
        go(...OUT, P(9.5, 2.95)),
        run(() => mgr.face(P(9.5, 1.5))),
        wait(1.1, 'count'),
        run(() => {
          const v = Math.round(oilT);
          oilNote = { v, at: minuteNow() };
          mgr.say(L(`Óleo ${v}°, chapa ${Math.round(grillT)}°.`, `Oil ${v}°, griddle ${Math.round(grillT)}°.`), 1.8);
          w.narrate(
            'gauge',
            L(
              `O gerente leu o termômetro do óleo: ${v}°. Diferente do pote de grãos, esse número sobe e desce o dia todo; ele anota a leitura com a hora.`,
              `The manager read the oil thermometer: ${v}°. Unlike the bean jar, this number goes up and down all day; he notes the reading with the time.`,
            ),
            L('Gauge: valor instantâneo (temperatura, fila, memória em uso). Só faz sentido a leitura do momento; somar gauges não significa nada.', 'Gauge: an instant value (temperature, queue size, memory in use). Only the current reading matters; summing gauges means nothing.'),
            'info',
            24,
          );
        }),
        go(P(12.6, 2.95), P(12.6, 2.45)),
        run(() => mgr.hold('chalk')),
        wait(0.9, 'work'),
        run(() => {
          mgr.drop();
          writeBoardB();
        }),
        go(P(12.6, 2.95), ...BACK, PEG),
        run(() => mgr.face(P(2.3, 0.5))),
        wait(1.3, 'count'),
        go(BOARD_A),
        run(() => mgr.hold('chalk')),
        wait(1.0, 'work'),
        run(() => {
          mgr.drop();
          writePercentiles();
          w.puff('chalk', P(5, 1.1), 1.6, 3);
        }),
        go(DESK),
        run(mgrRound),
      );
    };
    const helperLoop = () => {
      if (!helper || !spike || !jar) return;
      const HOME = P(13.2, 2.95);
      let carrying: { mins: number; at: number }[] = [];
      helper.then(
        go(HOME),
        until(() => spiked.length >= 4 || (spiked.length > 0 && w.t - spikedSince > 7)),
        run(() => {
          carrying = spiked.splice(0);
          spike.n = 0;
          spike.colors = [];
          helper.hold('ticket', COLORS.mustard, String(carrying.length));
        }),
        go(P(13.4, 2.45)),
        wait(0.9, 'work'),
        run(() => {
          for (const it of carrying) {
            const blk = Math.floor(it.at / 5) * 5;
            blocks.set(blk, (blocks.get(blk) ?? 0) + 1);
            if (blk > lastBlock) {
              const prev = lastBlock;
              lastBlock = blk;
              const n = blocks.get(prev) ?? 0;
              if (prev >= 0 && n > 0) {
                w.narrate(
                  'rate',
                  L(
                    `Fechou o bloco das ${hhmm(prev)}: ${n} ${n === 1 ? 'tracinho' : 'tracinhos'} em 5 minutos, ${(n / 5).toFixed(1).replace('.', ',')} lanche${n === 5 ? '' : 's'} por minuto.`,
                    `The ${hhmm(prev)} block closed: ${n} mark${n === 1 ? '' : 's'} in 5 minutes, ${(n / 5).toFixed(1)} burgers per minute.`,
                  ),
                  L('Taxa = quanto o contador cresceu numa janela de tempo (rate(x[5m])). O contador total quase não diz nada; a inclinação mostra a vazão atual.', 'Rate = how much the counter grew over a time window (rate(x[5m])). The raw total says little; the slope shows current throughput.'),
                  'info',
                  14,
                );
              }
            }
          }
          w.puff('chalk', P(13.4, 1.2), 1.6, 3);
          writeBoardB();
        }),
        go(P(13.4, 2.95), P(6.5, 2.95), P(4.6, 3.6), P(2.5, 3.6)),
        run(() => helper.face(P(2.5, 2.7))),
        wait(0.9, 'work'),
        run(() => {
          beans += carrying.length;
          jar.items = beans;
          w.puff('coin', P(2.5, 2.7), 1.0, Math.min(4, carrying.length));
          writeBoardB();
          if (beans >= 3) {
            w.narrate(
              'counter',
              L(
                `O ajudante jogou ${carrying.length} grãos no pote: um por lanche servido. O pote só enche, nunca esvazia: já são ${beans} desde o meio-dia.`,
                `The helper dropped ${carrying.length} beans in the jar: one per burger served. The jar only fills, never empties: ${beans} since noon.`,
              ),
              L('Contador: valor que só cresce (pedidos atendidos, erros, bytes enviados). Sozinho diz pouco; o interessante é a taxa de crescimento.', 'Counter: a value that only grows (requests served, errors, bytes sent). Alone it says little; the growth rate is what matters.'),
              'info',
              30,
            );
          }
        }),
        go(P(1.5, 3.6), P(1.5, 1.6), P(1.9, 1.5)),
        run(() => helper.face(P(1.9, 0.5))),
        wait(1.0, 'work'),
        run(() => {
          for (const it of carrying) pinned.push(it.mins);
          updatePegboard();
          helper.drop();
          const slowOnes = carrying.filter((it) => it.mins > META).length;
          w.narrate(
            'histogram',
            L(
              `O ajudante espetou ${carrying.length} comandas no quadro de pinos, cada uma na coluna de quantos minutos o cliente esperou${slowOnes ? ` (${slowOnes} lá na direita, passaram de ${META} min)` : ''}.`,
              `The helper pinned ${carrying.length} tickets on the pin board, each in the column of how many minutes the customer waited${slowOnes ? ` (${slowOnes} far right, over ${META} min)` : ''}.`,
            ),
            L('Histograma: cada observação cai num balde de faixa (0–2, 2–4… min). Guardar a distribuição, e não só a soma, é o que permite calcular percentis depois.', 'Histogram: each observation falls into a range bucket (0–2, 2–4… min). Keeping the distribution, not just the sum, is what lets you compute percentiles later.'),
            slowOnes ? 'warn' : 'info',
            16,
          );
        }),
        go(P(1.5, 1.6), P(1.5, 3.6), P(4.6, 3.6), P(6.5, 2.95), HOME),
        run(helperLoop),
      );
    };

    // --- promessa: board and freeze
    const writePromise = () => {
      const pct = hourTot ? Math.round((100 * hourOk) / hourTot) : 100;
      const left = Math.max(0, BUDGET - erased);
      const over = erased >= BUDGET ? hourLate - BUDGET : 0;
      boardA.title = L('Nossa meta', 'Our target');
      boardA.lines = [
        L(`9 de cada 10 lanches em até ${META} min`, `9 out of 10 burgers within ${META} min`),
        { t: L(`Nesta hora: ${hourOk}/${hourTot} no prazo · ${pct}%`, `This hour: ${hourOk}/${hourTot} on time · ${pct}%`), c: pct >= 90 ? '#9fe3a0' : '#ff9a7a' },
        L('Atrasos que ainda cabem:', 'Late burgers still allowed:'),
        { t: '■'.repeat(left) + '□'.repeat(BUDGET - left) + (over > 0 ? `  (−${over})` : ''), c: left <= 3 ? '#ff9a7a' : '#bff0b0' },
      ];
      if (sideBoard) {
        sideBoard.title = L('Lanches desta hora', 'Burgers this hour');
        sideBoard.lines = [
          L(`No prazo: ${hourOk}`, `On time: ${hourOk}`),
          { t: L(`Atrasados: ${hourLate}`, `Late: ${hourLate}`), c: hourLate ? '#f6c77a' : undefined },
          { t: L(`Sobremesas grátis: ${desserts}`, `Free desserts: ${desserts}`), c: desserts ? '#ff9a7a' : undefined },
        ];
      }
      boardB.title = L('Cardápio de hoje', 'Today’s menu');
      boardB.lines = frozen
        ? [{ t: L('Nada de receita nova hoje!', 'No new recipes today!'), c: '#ff9a7a' }, L('Todo mundo na chapa.', 'Everyone on the griddle.'), L('Só o de sempre, bem rápido.', 'Just the usual, fast.')]
        : [L('Novidade da semana:', 'New this week:'), { t: recipeIdx >= 0 ? RECEITAS[recipeIdx % RECEITAS.length] : L('(em teste)', '(testing)'), c: '#f6e7a8' }];
    };
    const freeze = () => {
      frozen = true;
      mgrState = 'trip';
      mgr.now(
        run(() => mgr.say(L('Acabaram os quadradinhos!', 'We’re out of squares!'), 1.6)),
        wait(1.0, 'talk'),
        go(...OUT, P(12.6, 2.95)),
        run(() => {
          mgr.say(L('Nada de receita nova hoje! Todo mundo na chapa.', 'No new recipes today! Everyone on the griddle.'), 2.6);
          if (recipeBook) recipeBook.open = false;
          newRecipeLeft = 0;
          writePromise();
          chef?.now(
            run(() => (chef.pose = undefined)),
            go(P(12.6, 2.95), P(10.5, 2.95), P(10.5, 2.45)),
            run(() => {
              chefHelping = true;
              chef.pose = 'work';
            }),
          );
          w.narrate(
            'freeze',
            L(
              `O último quadradinho foi apagado. O gerente fechou o caderno de receitas e mandou o chef ajudar na chapa: hoje é só o cardápio de sempre, o mais rápido possível.`,
              `The last square is erased. The manager closed the recipe book and sent the chef to help at the griddle: today it’s only the usual menu, as fast as possible.`,
            ),
            L('Error budget esgotado: congelamento de mudanças (feature freeze). O time troca entregas novas por trabalho de confiabilidade até o orçamento se recompor.', 'Error budget exhausted: change freeze. The team trades new features for reliability work until the budget recovers.'),
            'bad',
            30,
          );
        }),
        wait(1.4, 'point'),
        go(P(12.6, 2.95), ...BACK, DESK),
        run(() => (mgrState = 'desk')),
      );
    };
    const eraseTrip = () => {
      mgrState = 'trip';
      mgr.now(
        go(BOARD_A),
        run(() => mgr.hold('cloth', COLORS.white)),
        wait(0.6, 'work'),
        run(() => {
          pendingErase--;
          if (erased < BUDGET) erased++;
          mgr.drop();
          w.puff('chalk', P(6, 1.1), 1.4, 5);
          writePromise();
          const left = BUDGET - erased;
          if (left === 3) {
            w.narrate(
              'budget-low',
              L(`Só restam 3 quadradinhos na tira desta hora. O gerente olha para o chef das receitas novas, preocupado.`, `Only 3 squares left on this hour’s strip. The manager glances worriedly at the new-recipe chef.`),
              L('Orçamento quase no fim: hora de reduzir risco (adiar mudanças arriscadas). Alertar pela taxa de queima do orçamento avisa antes de ele zerar.', 'Budget almost gone: time to cut risk (postpone risky changes). Alerting on the budget burn rate warns before it hits zero.'),
              'warn',
              30,
            );
          }
          if (erased >= BUDGET && !frozen) {
            freeze();
            return;
          }
          mgrState = 'desk';
        }),
        go(DESK),
      );
    };

    // --- serving
    const serve = (o: Order) => {
      const c = o.c;
      const mins = (w.t - o.t0) / MIN;
      rail.tickets = (rail.tickets as Ticket[]).filter((t) => t !== o.ticket);
      if (c.data.spot !== undefined) spots[c.data.spot] = null;
      c.data.served = true;
      served++;
      const late = mins > META;
      if (mode === 'contagens' && spike) {
        if (!spiked.length) spikedSince = w.t;
        spiked.push({ mins, at: minuteNow() });
        spike.n = spiked.length;
        spike.colors = spiked.map((it) => (it.mins > META ? COLORS.ketchup : COLORS.mustard));
      }
      if (mode === 'promessa') {
        hourTot++;
        if (late) {
          hourLate++;
          pendingErase++;
          w.narrate(
            'late',
            L(
              `O lanche nº ${o.n} saiu em ${Math.ceil(mins)} min, passou dos ${META}. O gerente vai até o quadro e apaga um quadradinho da tira.`,
              `Burger #${o.n} came out in ${Math.ceil(mins)} min, over ${META}. The manager walks to the board and erases one square from the strip.`,
            ),
            L('Cada evento fora do SLO consome o error budget. Com SLO de 90%, a hora pode ter 10% de atrasos; a tira mostra quanto desse orçamento ainda resta.', 'Every event outside the SLO consumes error budget. With a 90% SLO, the hour may have 10% late; the strip shows how much budget is left.'),
            'warn',
            14,
          );
        } else hourOk++;
        if (hourTot === 6) {
          const pct = Math.round((100 * hourOk) / hourTot);
          w.narrate(
            'sli',
            L(`A conta desta hora está no quadro: ${hourOk} de ${hourTot} lanches no prazo (${pct}%). A meta é 9 de cada 10.`, `This hour’s count is on the board: ${hourOk} of ${hourTot} burgers on time (${pct}%). The target is 9 out of 10.`),
            L('SLI: a medida real (bons / total). SLO: o alvo para o SLI (≥ 90% em até 8 min, por hora). Medir no ponto em que o cliente sente: na entrega do lanche.', 'SLI: the real measurement (good / total). SLO: the target for the SLI (≥ 90% within 8 min, per hour). Measure where the customer feels it: at the hand-off.'),
            'info',
            30,
          );
        }
        if (mins > GARANTIA) {
          desserts++;
          c.hold('dessert');
          passChef.say(L('Passou de 20 min: a sobremesa é por nossa conta!', 'Over 20 min: dessert is on us!'), 2.2);
          w.puff('heart', P(c.x, c.y), 1.6, 2);
          w.narrate(
            'sla',
            L(
              `O cliente do nº ${o.n} esperou ${Math.round(mins)} min. Como diz a placa da porta, ganhou a sobremesa: custa dinheiro de verdade à casa.`,
              `Customer #${o.n} waited ${Math.round(mins)} min. As the door sign says, they get a free dessert: it costs the house real money.`,
            ),
            L('SLA: promessa externa com penalidade (crédito, multa). É mais frouxa que o SLO (20 min vs 8 min) para que o time reaja ao SLO bem antes de pagar o SLA.', 'SLA: an external promise with a penalty (credits, fines). It is looser than the SLO (20 vs 8 min) so the team reacts to the SLO well before paying the SLA.'),
            'bad',
            12,
          );
        } else c.hold('tray');
        writePromise();
      } else c.hold('tray');
      if (!seating.dine(c, s, 6)) {
        c.hold('bag');
        s.out(c, [P(c.x, 6.6)]);
      }
    };

    // --- intro
    if (mode === 'contagens') {
      boardA.title = L('Espera dos clientes', 'Customer wait');
      boardA.lines = [L('Poucos pinos ainda...', 'Too few pins yet...')];
      boardB.title = L('Contas do dia', 'Today’s counts');
      writeBoardB();
      mgrRound();
      helperLoop();
      w.narrate(
        'intro',
        L('Meio-dia. O ajudante da gerência vai buscar as comandas servidas no espeto da retirada para contar tudo no escritório.', 'Noon. The manager’s helper collects the served tickets from the pick-up spike to count everything in the office.'),
        L('Monitoramento começa por instrumentar: decidir o que medir (vazão, tempo de espera, temperatura) e com que tipo de métrica.', 'Monitoring starts with instrumentation: deciding what to measure (throughput, wait time, temperature) and with which metric type.'),
      );
    } else if (mode === 'alarme') {
      if (sideBoard) {
        sideBoard.title = L('Pasta vermelha', 'Red folder');
        sideBoard.lines = [L('1. Abrir o Caixa 2', '1. Open Register 2'), L('2. Chamar metade da fila', '2. Call half the line over'), L('3. Fechar quando acalmar', '3. Close when it calms down')];
      }
      boardB.title = L('Caderno do sino', 'Bell log');
      w.narrate(
        'intro',
        L('A regra está no quadro: fila acima de 8 por 2 minutos, toca o sino. A recepcionista vigia a fila com uma ampulheta de 2 minutos ao lado do sino.', 'The rule is on the board: line above 8 for 2 minutes, ring the bell. The host watches the line with a 2-minute hourglass next to the bell.'),
        L('Regra de alerta com limiar (fila > 8) e duração (for: 2m). A ampulheta é o "pending": a condição precisa se manter até o fim para disparar.', 'Alert rule with a threshold (queue > 8) and a duration (for: 2m). The hourglass is the "pending" state: the condition must hold to the end to fire.'),
      );
    } else {
      writePromise();
      w.narrate(
        'intro',
        L('No quadro, a promessa da casa: 9 de cada 10 lanches em até 8 min. Ao lado, 10 quadradinhos de giz: os atrasos que a hora ainda aguenta.', 'On the board, the house promise: 9 out of 10 burgers within 8 min. Next to it, 10 chalk squares: the late burgers this hour can still afford.'),
        L('SLO = meta para um SLI, numa janela de tempo. O complemento (10%) é o error budget, que o time pode "gastar" com mudanças.', 'SLO = target for an SLI over a time window. Its complement (10%) is the error budget, which the team may "spend" on changes.'),
      );
    }

    return {
      act(id) {
        if (id === 'esfriar' && !cold) {
          cold = true;
          coldAt = w.t;
          griddle.hot = false;
          cookA.say(L('A chapa está esfriando!', 'The griddle is cooling down!'), 2);
          w.narrate(
            'cold',
            mode === 'alarme'
              ? L('A chapa começou a esfriar e os lanches demoram mais, mas a fila do caixa continua andando. O sino só olha a fila, então fica quieto.', 'The griddle started cooling and burgers take longer, but the register line keeps moving. The bell only watches the line, so it stays quiet.')
              : mode === 'promessa'
                ? L('A chapa começou a esfriar: cada lanche demora mais e vários vão passar dos 8 minutos.', 'The griddle started cooling: every burger takes longer and several will go over 8 minutes.')
                : L('A chapa começou a esfriar: o termômetro cai e os lanches demoram mais. Logo aparecem pinos nas colunas da direita do quadro.', 'The griddle started cooling: the thermometer drops and burgers take longer. Soon pins show up in the right-hand columns of the board.'),
            mode === 'alarme'
              ? L('Um alerta só cobre o que mede: lentidão na cozinha não aparece na métrica da fila. Prefira alertar sobre o sintoma que o cliente sente (tempo até o lanche).', 'An alert only covers what it measures: kitchen slowness doesn’t show up in the queue metric. Prefer alerting on the symptom customers feel (time to burger).')
              : mode === 'promessa'
                ? L('Uma degradação queima o error budget rápido (burn rate alto). O SLI cai antes de qualquer reclamação.', 'A degradation burns the error budget fast (high burn rate). The SLI drops before any complaint.')
                : L('Gauge caindo (temperatura) antecipa o efeito no histograma: a cauda (p99) cresce antes que a média se mexa.', 'A falling gauge (temperature) foreshadows the histogram: the tail (p99) grows before the average moves.'),
            'warn',
            3,
          );
        }
        if (id === 'onibus') {
          const n = mode === 'alarme' ? 16 : 12;
          spawnGroup(n, 'r');
          w.narrate(
            'bus',
            L(`Um ônibus de excursão parou na porta: ${n} pessoas entram de uma vez.`, `An excursion bus pulled up: ${n} people walk in at once.`),
            mode === 'alarme'
              ? L('Pico sustentado: a fila fica acima do limiar por mais tempo que a duração da regra, então o alerta dispara de verdade.', 'Sustained spike: the line stays above the threshold longer than the rule’s duration, so the alert truly fires.')
              : mode === 'promessa'
                ? L('Rajada de carga: o tempo de espera sobe para todos e o SLI desta hora cai.', 'Load burst: wait time rises for everyone and this hour’s SLI drops.')
                : L('Rajada: a taxa (tracinhos por bloco) dispara; o contador total só mostra isso se você olhar a inclinação.', 'Burst: the rate (marks per block) spikes; the raw counter only shows it if you look at its slope.'),
            'warn',
            3,
          );
        }
        if (id === 'sensivel' && mode === 'alarme' && !sensitive) {
          sensitive = true;
          falseAlarms = 0;
          timing = false;
          overT = 0;
          if (hourglass) hourglass.p = 0;
          w.narrate(
            'sensitive',
            L('Alguém apagou a regra e escreveu: "fila passou de 3? Toque o sino já!". Sem ampulheta, qualquer grupinho faz o sino tocar.', 'Someone erased the rule and wrote: "line over 3? Ring the bell now!". With no hourglass, any small group makes the bell ring.'),
            L('Limiar baixo e sem duração: o alerta dispara em todo pico normal. Muitos falsos positivos são o caminho para a fadiga de alertas.', 'Low threshold and no duration: the alert fires on every normal blip. Many false positives are the road to alert fatigue.'),
            'warn',
            3,
          );
        }
      },
      tick(dt) {
        for (let n = w.arrivals(dt, mode === 'alarme' ? 0.8 : 1.0); n > 0; n--) enter(s.customer());
        if (mode === 'alarme') {
          w.every('turma', 24, () => {
            if (sensitive) return;
            spawnGroup(9, 'l');
            w.narrate(
              'turma',
              L('Uma turma de 9 amigos entrou de uma vez e encompridou a fila por alguns instantes.', 'A group of 9 friends walked in together and stretched the line for a moment.'),
              L('Picos curtos são normais em qualquer sistema; uma boa regra de alerta não deve acordar ninguém por eles.', 'Short spikes are normal in any system; a good alert rule shouldn’t wake anyone for them.'),
              'info',
              30,
            );
          });
          if (sensitive && !ignoring) w.every('familia', 8, () => spawnGroup(4, w.chance(0.5) ? 'l' : 'r'));
          if (teamAt && w.t >= teamAt) {
            teamAt = 0;
            spawnGroup(14, 'r');
            w.narrate(
              'team',
              L('Um time de futebol inteiro chegou com fome. A fila cresce de verdade e o sino toca... como sempre.', 'A whole football team arrived hungry. The line really grows and the bell rings... as always.'),
              L('O incidente real chega no meio do ruído: o alerta dispara igual aos falsos, e quem está cansado deles não distingue.', 'The real incident arrives amid the noise: the alert fires just like the false ones, and a fatigued team can’t tell them apart.'),
              'warn',
              10,
            );
          }
        }

        // clock and gauges
        const minute = minuteNow();
        clockSign.text = hhmm(minute);
        const face = Math.floor(minute / 5) % 12;
        clock.e = face === 0 ? '🕛' : String.fromCodePoint(0x1f550 + face - 1);
        grillT += ((cold ? 110 : 215) - grillT) * Math.min(1, dt * 0.3);
        const active = slots.filter(Boolean).length;
        const oilTarget = 182 - Math.min(26, active * 3 + queue.length * 1.2) + Math.sin(w.t * 0.7) * 2;
        oilT += (oilTarget - oilT) * Math.min(1, dt * 0.5);
        gauge.text = L(`Chapa ${Math.round(grillT)}° · Óleo ${Math.round(oilT)}°`, `Griddle ${Math.round(grillT)}° · Oil ${Math.round(oilT)}°`);
        gauge.ink = cold ? '#9fd6ff' : '#ffd9a0';

        // griddle recovery
        if (cold && !fixing && w.t - coldAt > 18) {
          fixing = true;
          cookA.pose = undefined;
          cookA.now(
            go(P(7.6, 2.95), P(13.7, 2.95)),
            run(() => cookA.hold('box', COLORS.ketchup)),
            wait(0.6, 'work'),
            go(P(7.6, 2.95), P(7.6, 2.45)),
            run(() => {
              cookA.drop();
              cold = false;
              fixing = false;
              griddle.hot = true;
              cookA.say(L('Botijão novo, chapa quente!', 'New gas bottle, griddle hot!'), 1.8);
              w.narrate(
                'fixed',
                L('O cozinheiro trocou o botijão de gás e a chapa volta a esquentar.', 'The cook swapped the gas bottle and the griddle heats up again.'),
                mode === 'contagens'
                  ? L('O gauge se recupera na hora; o histograma e os percentis melhoram devagar, porque refletem os atendimentos já feitos.', 'The gauge recovers at once; the histogram and percentiles improve slowly, because they reflect requests already served.')
                  : mode === 'promessa'
                    ? L('A causa foi corrigida, mas o orçamento gasto não volta: o error budget só se recompõe com o passar da janela de tempo.', 'The cause is fixed, but the spent budget doesn’t come back: the error budget only refills as the time window rolls.')
                    : L('A cozinha se recuperou sem nenhum alerta ter disparado: um ponto cego da regra que só olha a fila.', 'The kitchen recovered without any alert firing: a blind spot of the rule that only watches the line.'),
                'good',
                5,
              );
            }),
          );
        }

        // registers
        const free = () => spots.findIndex((x) => !x);
        for (const r of regs) {
          r.prop.busy = !!r.cur;
          if (!r.open) continue;
          if (!r.cur) {
            const c = r.line.frontReady();
            const k = free();
            if (c && k >= 0) {
              r.cur = c;
              r.left = mode === 'alarme' ? (r.i === 0 ? 0.8 : 1.2) : 1.8 * (1 + 0.03 * queue.length);
              c.data.spot = k;
              spots[k] = c;
              if (r.staff) r.staff.pose = 'work';
            } else if (c && k < 0) {
              w.narrate(
                'pickup-full',
                L('O balcão de retirada está lotado de gente esperando lanche. O caixa segura os novos pedidos até a cozinha liberar espaço.', 'The pick-up counter is packed with people waiting for food. The cashier holds new orders until the kitchen frees up space.'),
                L('Saturação: a cozinha é o gargalo e a fila de espera se propaga para trás (back-pressure). O tempo de espera dispara para todos.', 'Saturation: the kitchen is the bottleneck and the queue propagates backwards (back-pressure). Wait time explodes for everyone.'),
                'bad',
                20,
              );
            }
          } else {
            r.left -= dt;
            if (r.left <= 0) {
              const c = r.cur;
              r.cur = null;
              if (r.staff) r.staff.pose = undefined;
              r.line.leave(c);
              orderNo++;
              const slow = newRecipeLeft > 0;
              if (slow) newRecipeLeft--;
              const ticket: Ticket = { n: orderNo % 100, color: slow ? COLORS.mustard : undefined };
              (rail.tickets as Ticket[]).push(ticket);
              queue.push({ n: orderNo, c, t0: c.data.t0 ?? w.t, slow, cook: 0, ticket });
              c.data.ordered = true;
              c.drop().hold('ticket', COLORS.white, String(orderNo % 100));
              c.now(go(spotPos(c.data.spot)), until(() => !!c.data.served));
            }
          }
          for (const c of [...r.line.members]) {
            if (c === r.cur) continue;
            if (patience(w, c, 24, dt) && c.data.waited > 38) {
              r.line.leave(c);
              c.data.ordered = true;
              s.out(c);
              gaveUp++;
              w.narrate(
                'gave-up',
                L('Um cliente cansou de esperar na fila e foi embora sem comer.', 'A customer got tired of waiting in line and left hungry.'),
                L('Requisição abandonada: o usuário desistiu antes de ser atendido. Isso deveria aparecer em alguma métrica (e em algum alerta).', 'Abandoned request: the user gave up before being served. This should show up in some metric (and some alert).'),
                'bad',
                12,
              );
            }
          }
        }

        // kitchen: griddle slots
        const cap = (mode === 'alarme' ? 6 : 5) + (chefHelping ? 2 : 0);
        griddle.slots = cap;
        for (let k = 0; k < cap; k++) if (!slots[k] && queue.length) slots[k] = queue.shift()!;
        for (let k = 0; k < slots.length; k++) {
          const o = slots[k];
          if (!o) continue;
          o.cook += dt / cookTime(o);
          if (o.cook >= 1) {
            ready.push(o);
            slots[k] = null;
          }
        }
        griddle.patties = slots.slice(0, cap).map((o) => (o ? { c: Math.min(1, o.cook) * 0.95 } : null));
        const cooking = slots.some(Boolean);
        fryer.busy = cooking;
        cutting.busy = chefHelping && cooking;
        if (!fixing) cookA.pose = cooking ? 'work' : undefined;
        cookB.pose = cooking ? 'work' : undefined;
        fryGuy.pose = cooking ? 'work' : undefined;
        if (cooking && w.chance(dt * 2)) w.puff(cold ? 'steam' : 'smoke', P(8, 1.5), 1.0, 1);
        if (!passBusy && ready.length) {
          const o = ready.shift()!;
          passBusy = true;
          const sp = spotPos(o.c.data.spot ?? 3);
          passChef.now(
            run(() => passChef.hold('tray')),
            go(P(sp.x, 3.3)),
            wait(0.25, 'hand'),
            run(() => {
              passChef.drop();
              serve(o);
              passBusy = false;
            }),
          );
        }

        // ------------------------------------------------ mode logic
        if (mode === 'alarme' && host && hourglass) {
          if (host.pose === 'hand' && w.t > hostHandUntil) host.pose = undefined;
          const len = total();
          realOver = len > LIMITE ? realOver + dt : 0;
          if (reg2.open) calmFor = len <= 2 ? calmFor + dt : 0;
          hourglass.hidden = sensitive;
          if (!sensitive) {
            if (len > LIMITE) {
              if (!timing && !alarm) {
                timing = true;
                overT = 0;
                host.say(L('Passou de 8! Virei a ampulheta.', 'Over 8! Hourglass flipped.'), 1.6);
                w.narrate(
                  'flip',
                  L(`A fila chegou a ${len} pessoas. A recepcionista virou a ampulheta de 2 minutos, mas ainda não tocou o sino.`, `The line reached ${len} people. The host flipped the 2-minute hourglass, but hasn’t rung the bell yet.`),
                  L('Condição acima do limiar: o alerta fica "pendente" e só dispara se continuar verdadeiro durante toda a duração.', 'Condition above threshold: the alert goes "pending" and only fires if it stays true for the whole duration.'),
                  'info',
                  14,
                );
              }
            }
            underFor = len > LIMITE ? 0 : underFor + dt;
            if (timing && underFor < 1.2 && (len > LIMITE || overT < 2 * MIN)) {
              overT += dt;
              hourglass.p = Math.min(1, overT / (2 * MIN));
              if (overT >= 2 * MIN && len > LIMITE) {
                timing = false;
                alarm = true;
                ring();
                host.say(L('Dois minutos e a fila não baixou!', 'Two minutes and the line didn’t drop!'), 1.8);
                logBell({ t: L(`${hhmm(minute)} TOCOU: fila de ${len}`, `${hhmm(minute)} RANG: line of ${len}`), c: '#ff9a7a' });
                w.narrate(
                  'ring',
                  L(`A areia acabou e a fila continua com ${len} pessoas. A recepcionista toca o sino da gerência.`, `The sand ran out and the line still has ${len} people. The host rings the manager’s bell.`),
                  L('O alerta disparou (firing): a condição se manteve pela duração inteira. É um problema sustentado, que merece a atenção de alguém.', 'The alert fired: the condition held for the whole duration. It is a sustained problem that deserves someone’s attention.'),
                  'bad',
                  10,
                );
              }
            } else if (timing) {
              timing = false;
              hourglass.p = 0;
              blips++;
              host.say(L('Foi só um pico, já baixou.', 'Just a blip, it’s down already.'), 1.6);
              logBell({ t: L(`${hhmm(minute)} pico curto, sem sino`, `${hhmm(minute)} short blip, no bell`), c: '#9fe3a0' });
              w.narrate(
                'blip',
                L(`A fila baixou antes de a areia acabar (${((overT - underFor) / MIN).toFixed(1).replace('.', ',')} min). A recepcionista deita a ampulheta: o gerente nem ficou sabendo.`, `The line dropped before the sand ran out (${((overT - underFor) / MIN).toFixed(1)} min). The host lays the hourglass down: the manager never even knew.`),
                L('A duração filtra picos transitórios: a condição deixou de valer antes do "for", então o alerta volta a inativo sem notificar ninguém.', 'The duration filters transient spikes: the condition stopped holding before the "for" elapsed, so the alert returns to inactive without notifying anyone.'),
                'good',
                14,
              );
            }
            if (alarm && !ack) {
              w.every('ring', 1.4, ring);
              if (mgrState === 'desk') runbook();
            }
          } else {
            const above = len > SENSIVEL;
            const ringS = (first: boolean) => {
              ring();
              if (first) logBell({ t: L(`${hhmm(minute)} sino: fila de ${len}`, `${hhmm(minute)} bell: line of ${len}`), c: '#f6c77a' });
              if (ignoring) mgr.think('🙉', 1.5);
              else if (mgrState === 'desk' && !mgr.busy) checkTrip();
            };
            if (above && !wasAbove) ringS(true);
            else if (above) w.every('ring-s', 3, () => ringS(false));
            wasAbove = above;
            if (ignoring && realOver > 2 * MIN && !missedSaid) {
              missedSaid = true;
              w.narrate(
                'missed',
                L(`A fila está com ${len} pessoas há mais de 2 minutos e o sino tocou várias vezes, mas o gerente nem levantou: ele já não acredita no sino.`, `The line has had ${len} people for over 2 minutes and the bell rang many times, but the manager didn’t even get up: he no longer trusts the bell.`),
                L('Incidente real perdido: com fadiga de alertas, o sinal verdadeiro se afoga no ruído. O tempo até detectar (MTTD) explode.', 'Real incident missed: with alert fatigue, the true signal drowns in noise. Time to detect (MTTD) explodes.'),
                'bad',
                20,
              );
              complain();
            }
          }
          boardA.title = L('Regra do sino', 'Bell rule');
          boardA.lines = sensitive
            ? [
                { t: L(`Fila passou de ${SENSIVEL}?`, `Line over ${SENSIVEL}?`), c: '#ff9a7a' },
                { t: L('Toque o sino JÁ!', 'Ring the bell NOW!'), c: '#ff9a7a' },
                { t: L(`Fila agora: ${len}`, `Line now: ${len}`), c: len > LIMITE ? '#ff9a7a' : undefined },
                L(`Toques do sino: ${rings}`, `Bell rings: ${rings}`),
              ]
            : [
                L(`Fila passou de ${LIMITE}`, `Line over ${LIMITE}`),
                L('por 2 min? Toque o sino!', 'for 2 min? Ring the bell!'),
                { t: L(`Fila agora: ${len}`, `Line now: ${len}`), c: len > LIMITE ? '#ff9a7a' : '#9fe3a0' },
                timing ? { t: L(`Acima de 8 há ${(overT / MIN).toFixed(1).replace('.', ',')} min`, `Above 8 for ${(overT / MIN).toFixed(1)} min`), c: '#f6c77a' } : alarm ? { t: L('SINO TOCADO', 'BELL RUNG'), c: '#ff9a7a' } : L('Tudo calmo', 'All calm'),
              ];
          boardB.lines = bellLog.length ? [...bellLog] : [L('(nada ainda)', '(nothing yet)')];
          w.stat('line', L('Pessoas na fila', 'People in line'), len, len > LIMITE ? 'bad' : len > SENSIVEL ? 'warn' : 'good');
          w.stat('rings', L('Toques do sino', 'Bell rings'), rings, rings ? 'warn' : undefined);
          w.stat('blips', L('Picos que não tocaram', 'Blips that didn’t ring'), blips, 'good');
          w.stat('false', L('Alarmes falsos', 'False alarms'), falseTotal, falseTotal ? 'bad' : undefined);
        }

        if (mode === 'promessa' && chef) {
          const h = Math.floor(w.t / HORA);
          if (h !== hour) {
            hour = h;
            hourOk = hourTot = hourLate = erased = pendingErase = 0;
            if (frozen) {
              frozen = false;
              chefHelping = false;
              if (recipeBook) recipeBook.open = true;
              chef.now(go(P(10.5, 2.95), P(12.6, 2.95), P(12.6, 2.45)));
            }
            writePromise();
            w.narrate(
              'new-hour',
              L(`Bateu ${hhmm(minute)}: hora nova, tira nova de 10 quadradinhos no quadro.`, `It’s ${hhmm(minute)}: new hour, a fresh strip of 10 squares on the board.`),
              L('A janela do SLO rolou e o error budget se recompôs; mudanças voltam a ser permitidas.', 'The SLO window rolled and the error budget refilled; changes are allowed again.'),
              'good',
              20,
            );
          }
          if (!frozen && !chefHelping) {
            chef.pose = chef.busy ? undefined : 'work';
            w.every('receita', 15, () => {
              recipeIdx++;
              newRecipeLeft = 4;
              const name = RECEITAS[recipeIdx % RECEITAS.length];
              chef.say(L(`Saindo a receita nova: ${name.pt}!`, `New recipe coming up: ${name.en}!`), 2.2);
              writePromise();
              w.narrate(
                'recipe',
                L(
                  `O chef lançou o ${name.pt}. Os cozinheiros ainda não pegaram o jeito: os próximos 4 pedidos (comandas amarelas) vão demorar mais.`,
                  `The chef launched the ${name.en}. The cooks haven’t got the knack yet: the next 4 orders (yellow tickets) will take longer.`,
                ),
                L('Mudança = risco. Cada lançamento gasta um pouco do error budget; enquanto sobra orçamento, o time pode inovar.', 'Change = risk. Each release spends some error budget; while budget remains, the team may innovate.'),
                'info',
                20,
              );
            });
          }
          if (pendingErase > 0 && mgrState === 'desk' && !mgr.busy) eraseTrip();
          const pct = hourTot ? Math.round((100 * hourOk) / hourTot) : 100;
          w.stat('sli', L('No prazo nesta hora', 'On time this hour'), `${pct}%`, pct >= 90 ? 'good' : 'bad');
          w.stat('budget', L('Atrasos que ainda cabem', 'Late burgers still allowed'), `${Math.max(0, BUDGET - erased)}/${BUDGET}`, erased >= BUDGET ? 'bad' : erased >= BUDGET - 3 ? 'warn' : 'good');
          w.stat('desserts', L('Sobremesas grátis', 'Free desserts'), desserts, desserts ? 'bad' : undefined);
        }

        if (mode === 'contagens') {
          w.stat('beans', L('Grãos no pote', 'Beans in the jar'), beans, 'good');
          w.stat('oil', L('Termômetro do óleo', 'Oil thermometer'), `${Math.round(oilT)}°`, oilT < 165 ? 'warn' : undefined);
          if (pinned.length >= 3) {
            w.stat('p50', L('Metade em até', 'Half within'), `${Math.round(quantile(pinned, 0.5))} min`);
            w.stat('p99', L('Quase todos em até', 'Almost all within'), `${Math.round(quantile(pinned, 0.99))} min`, quantile(pinned, 0.99) > META ? 'warn' : 'good');
          }
        }
        w.stat('served', L('Lanches entregues', 'Burgers handed out'), served, 'good');
        w.stat('gave', L('Desistiram da fila', 'Left the line'), gaveUp, gaveUp ? 'bad' : undefined);
      },
    };
  },
};

export const PAINEL_SCENARIOS: ScenarioDef[] = [quadroDaGerencia];
