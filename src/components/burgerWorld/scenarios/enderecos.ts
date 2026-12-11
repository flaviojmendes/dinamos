import type { CarryKind, Prop, ScenarioDef, Ticket, Vec } from '../engine/types';
import { L, P, qty } from '../engine/types';
import { COLORS, counterRow, customerLook, GROUP, patience, shop, staff, staffLook } from '../engine/kit';
import { Actor, go, Line, run, until, wait } from '../engine/world';
import type { Step, World } from '../engine/world';

const secs = (v: number): L => L(v.toFixed(1).replace('.', ','), v.toFixed(1));
const BLANK = L('', '');
const CLEAR = 'rgba(0,0,0,0)';

/** Text centred on a face-'x' wall plate: plane text is centred on the far end of its sign, so it rides on a clear half-length twin. */
function wallText(w: World, x: number, y: number, z: number, len: number, text: L, o: { h?: number; ink?: string; size?: number; bias?: number } = {}): Prop {
  return w.add<Prop>({ kind: 'sign', x, y, z, len: len / 2, h: o.h ?? 0.34, text, color: CLEAR, ink: o.ink, size: o.size, hang: false, depthBias: (o.bias ?? 0) + 0.06 });
}

function wallSign(w: World, x: number, y: number, z: number, len: number, text: L, o: { h?: number; color?: string; ink?: string; size?: number; hang?: boolean; bias?: number } = {}) {
  const plate = w.add<Prop>({ kind: 'sign', x, y, z, len, h: o.h ?? 0.34, text: BLANK, color: o.color, hang: o.hang, depthBias: o.bias ?? 0 });
  const label = wallText(w, x, y, z, len, text, o);
  return {
    plate,
    label,
    set up(v: boolean) {
      plate.up = v;
      label.up = v;
    },
  };
}

/** Red shop-front sign on a north wall. */
const shopSign = (w: World, x: number, y: number, len: number, text: L) => wallSign(w, x, y, 1.95, len, text, { h: 0.38, color: '#c8433b', ink: '#fff4dc', size: 8, hang: false });

/** Chalkboard with a title and `n` lines of centred chalk writing. */
function chalkBoard(w: World, x: number, y: number, z: number, len: number, h: number, n: number, o: { standing?: boolean; size?: number } = {}) {
  const board = w.add<Prop>({ kind: 'chalk', x, y, z, len, h, standing: o.standing, lines: [] });
  const title = wallText(w, x, y, z + h - 0.25, len, BLANK, { h: 0.2, ink: '#f6e7a8', size: 7 });
  const lines = Array.from({ length: n }, (_, k) => wallText(w, x, y, z + h - 0.47 - k * 0.21, len, BLANK, { h: 0.2, ink: '#f4f4ee', size: o.size ?? 6.2 }));
  return {
    board,
    title,
    lines,
    write(rows: { t: L; c?: string }[]) {
      lines.forEach((p, k) => {
        p.text = rows[k]?.t ?? BLANK;
        p.ink = rows[k]?.c ?? '#f4f4ee';
      });
    },
  };
}

// ------------------------------------------------------------------ DNS: the neighbourhood guide kiosk
const BRANCHES = [
  { short: L('Centro', 'Downtown'), name: L('Dinamos Centro', 'Dinamos Downtown') },
  { short: L('Estação', 'Station'), name: L('Dinamos Estação', 'Dinamos Station') },
  { short: L('Parque', 'Park'), name: L('Dinamos Parque', 'Dinamos Park') },
];
const ADDR = [L('R. das Flores 12', '12 Flower St'), L('Av. da Estação 40', '40 Station Ave'), L('R. do Lago 3', '3 Lake St'), L('R. do Porto 7', '7 Harbour St')];

interface Slip {
  site: number;
  until: number;
  ttl: number;
}

export const guiaDeFiliais: ScenarioDef = {
  id: 'guia-de-filiais',
  group: 'porta',
  icon: '📒',
  title: L('O Guia do Bairro e os bilhetes de endereço', 'The neighbourhood guide and its address slips'),
  simulators: [],
  concepts: ['DNS', 'Resolução recursiva', 'Servidor autoritativo', 'Cache de DNS', 'TTL', 'Registro desatualizado (stale)', 'Flush de cache'],
  size: { w: 16, h: 12 },
  modes: [
    {
      id: 'direto',
      label: L('Sempre telefona', 'Always phones'),
      kitchen: L(
        'O Juca, do quiosque Guia do Bairro, não guarda nada: para cada cliente que pergunta onde fica uma Dinamos, ele liga para a Central e espera o telefonista achar o endereço no livro grande.',
        'Juca at the Neighbourhood Guide kiosk keeps nothing: for every customer asking where a Dinamos is, he phones the head office and waits for the operator to find the address in the big book.',
      ),
      system: L(
        'Sem cache: toda consulta DNS percorre a resolução completa até o servidor autoritativo. Todos esperam a ida e volta inteira e a carga no autoritativo cresce junto com o tráfego.',
        'No cache: every DNS query runs the full resolution up to the authoritative server. Everyone waits the whole round trip and the authoritative load grows with traffic.',
      ),
    },
    {
      id: 'anotado',
      label: L('Bilhetes com validade', 'Slips with expiry'),
      kitchen: L(
        'Na primeira pergunta o Juca telefona; depois anota o endereço num bilhete que "vale por 18 s", prende no quadro do quiosque e vira uma ampulheta ao lado. Enquanto houver areia, responde na hora.',
        'On the first question Juca phones; then he writes the address on a slip "good for 18 s", pins it to the kiosk board and turns an hourglass beside it. While there is sand left he answers instantly.',
      ),
      system: L(
        'Resolvedor recursivo com cache: a resposta do autoritativo fica guardada pelo TTL do registro. Consultas repetidas viram cache hit; quando o TTL expira, o resolvedor consulta de novo.',
        'Caching recursive resolver: the authoritative answer is kept for the record’s TTL. Repeated queries become cache hits; once the TTL expires the resolver asks again.',
      ),
    },
    {
      id: 'mudanca',
      label: L('Filial de mudança', 'Branch on the move'),
      kitchen: L(
        'Os bilhetes de hoje valem 40 s. Logo cedo a Dinamos Estação se muda para a Rua do Porto: a Central corrige o livro na hora, mas o bilhete do quiosque continua mandando gente para a porta antiga até a areia acabar.',
        'Today’s slips are good for 40 s. Early on, Dinamos Station moves to Harbour St: the head office fixes its book at once, but the kiosk slip keeps sending people to the old door until the sand runs out.',
      ),
      system: L(
        'Registro desatualizado: o autoritativo já mudou, mas os caches servem o valor antigo até o TTL vencer. TTL longo economiza consultas; TTL curto faz mudanças chegarem mais rápido. Antes de mudar um endereço, baixa-se o TTL.',
        'Stale record: the authoritative server has changed, but caches serve the old value until the TTL expires. A long TTL saves queries; a short TTL spreads changes faster. Before moving an address, you lower the TTL.',
      ),
    },
  ],
  actions: [
    { id: 'move', icon: '🚚', label: L('Filial Mudou de Endereço', 'Branch Moved Address') },
    { id: 'tear', icon: '🗑️', label: L('Rasgar Todos os Bilhetes', 'Tear Up Every Slip'), modes: ['anotado', 'mudanca'] },
  ],
  build(w, mode) {
    const TTL = mode === 'anotado' ? 18 : mode === 'mudanca' ? 40 : 0;
    const WALK = 10;
    const LEFT = P(-0.6, WALK);
    const RIGHT = P(16.6, WALK);
    w.add({ kind: 'ground', x: 0, y: 0, w: 16, d: 9.4, style: 'plaza' });
    w.add({ kind: 'ground', x: 0, y: 9.4, w: 16, d: 1.2, style: 'sidewalk' });
    w.add({ kind: 'ground', x: 0, y: 10.6, w: 16, d: 1.4, style: 'street' });

    // --- branches (three open, one empty storefront on the west side of the plaza)
    interface Site {
      room: Prop;
      sign: Prop;
      cx: number;
      cashY: number;
      innerR: number;
      stand: Vec;
      entry: Vec;
      door: Prop;
      moved: { up: boolean };
      cashier: Actor | null;
      open: boolean;
      busy: number;
    }
    const sites: Site[] = [P(0.4, 0.4), P(4.2, 0.4), P(8, 0.4), P(0.4, 4.6)].map((r, i) => {
      const open = i < 3;
      const room = w.add<Prop>({ kind: 'room', x: r.x, y: r.y, w: 3, d: 3, floor: 'checker', walls: 'nw', wall: '#e9dcc3', windows: [], lights: open });
      const sign = shopSign(w, r.x + 0.3, r.y, 2.4, open ? BRANCHES[i].name : L('Aluga-se', 'For rent')).label;
      const cx = r.x + 1.5;
      counterRow(w, cx - 1, r.y + 1, 2, 'x', 'red');
      w.add({ kind: 'register', x: cx - 1, y: r.y + 1, z: 0.9 });
      w.add({ kind: 'tray', x: cx, y: r.y + 1, z: 0.9, items: ['burger', 'fries'] });
      const door = w.add<Prop>({ kind: 'door', x: cx - 0.5, y: r.y + 3, face: 'x', len: 1, hidden: open });
      const moved = wallSign(w, cx - 0.9, r.y + 3, 1.0, 1.8, L('Mudamos!', 'We moved!'), { color: '#e8b931', ink: '#3a2414', hang: false, bias: 0.4, size: 8 });
      moved.up = false;
      const cashier = open ? staff(w, 'cashier', P(cx, r.y + 0.55)) : null;
      if (cashier) cashier.data.name = L(`Caixa da ${BRANCHES[i].name.pt}`, `${BRANCHES[i].name.en} cashier`);
      return { room, sign, cx, cashY: r.y + 0.55, innerR: r.x + 2.65, stand: P(cx, r.y + 2.4), entry: P(cx, r.y + 3.5), door, moved, cashier, open, busy: 0 };
    });
    const branchSite = [0, 1, 2];

    // --- head office switchboard, far away in the corner
    w.add({ kind: 'room', x: 12.2, y: 0.4, w: 3, d: 3, floor: 'wood', walls: 'nw', wall: '#dfe6ee', windows: [], lights: true });
    shopSign(w, 12.4, 0.4, 2.6, L('Central Dinamos', 'Dinamos Head Office'));
    counterRow(w, 12.7, 1.4, 2, 'x', 'wood');
    const book = w.add<Prop>({ kind: 'book', x: 12.7, y: 1.4, z: 0.9, label: L('Endereços', 'Addresses'), color: COLORS.navy, lines: 9 });
    w.add({ kind: 'cards', x: 13.7, y: 1.4, z: 0.9, n: 9, colors: [COLORS.red, COLORS.blue, COLORS.lettuce, COLORS.red, COLORS.blue, COLORS.lettuce, COLORS.red, COLORS.blue, COLORS.lettuce] });
    const hqPhone = w.add<Prop>({ kind: 'phone', x: 14.5, y: 0.4, z: 1.25, face: 'x' });
    w.add({ kind: 'plant', x: 14.3, y: 2.5 });
    const op = staff(w, 'host', P(13.7, 0.95));
    op.data.name = L('Telefonista da Central Dinamos (dona do livro de endereços)', 'Dinamos head-office operator (keeper of the address book)');

    // --- the kiosk on the plaza
    counterRow(w, 7.4, 6.0, 3, 'x', 'wood');
    const board = chalkBoard(w, 7.0, 5.0, 1.0, 3.2, 1.1, 3, { standing: true });
    board.title.text = L('Guia do Bairro · bilhetes', 'Neighbourhood Guide · slips');
    const glasses = [0, 1, 2].map((k) => w.add<Prop>({ kind: 'hourglass', x: 7.0 + k * 0.5, y: 5.8, z: 0.9, p: 0, hidden: true }));
    const phone = w.add<Prop>({ kind: 'phone', x: 10.3, y: 5.02, z: 1.2, face: 'x' });
    const wire = w.add<Prop>({ kind: 'wire', x: 10.46, y: 5.02, z: 1.5, x2: 14.66, y2: 0.42, z2: 1.5, hidden: true });
    const att = staff(w, 'advisor', P(9.9, 5.55));
    att.data.name = L('Juca, atendente do Guia do Bairro', 'Juca, the neighbourhood guide attendant');
    const BOARD = P(8.6, 5.0);
    const slipAt = (b: number) => P(7.6 + b * 0.9, 5.0);

    // --- plaza life
    w.add({ kind: 'tree', x: 11.3, y: 1.4 });
    w.add({ kind: 'tree', x: 13.2, y: 5.6 });
    w.add({ kind: 'tree', x: 5.6, y: 8.3 });
    w.add({ kind: 'bench', x: 12.2, y: 7.3, w: 1.6 });
    w.add({ kind: 'bench', x: 1.0, y: 8.5, w: 1.6 });
    w.add({ kind: 'plant', x: 3.8, y: 8.8 });
    w.add({ kind: 'plant', x: 14.6, y: 4.3 });

    const queue = new Line([P(8.9, 7.45), P(8.9, 8.6), P(10.2, 9.05), P(15, 9.05)], 0.62);
    const slips: (Slip | null)[] = [null, null, null];
    if (mode === 'mudanca') {
      slips[0] = { site: 0, until: 27, ttl: TTL };
      slips[1] = { site: 1, until: 31, ttl: TTL };
      slips[2] = { site: 2, until: 23, ttl: TTL };
    }

    let hits = 0;
    let calls = 0;
    let lost = 0;
    let gaveUp = 0;
    let ate = 0;
    let waitSum = 0;
    let waitN = 0;
    let moving = false;
    let autoMoved = false;

    const routeTo = (si: number): Vec[] => (si === 2 ? [P(11.6, 7.5), P(11.6, 3.9)] : si === 3 ? [P(4.6, 7.5), P(4.6, 8.15)] : [P(4.6, 7.5), P(4.6, 3.9)]);
    const exitFrom = (si: number): Vec[] => (si === 2 ? [P(11.6, 3.9), P(11.6, WALK), RIGHT] : si === 3 ? [P(1.9, WALK), LEFT] : [P(4.6, 3.9), P(4.6, WALK), LEFT]);
    const backToKiosk = (si: number): Vec[] => (si === 2 ? [P(11.6, 3.9), P(11.6, 7.6), P(11.0, 7.7)] : si === 3 ? [P(4.6, 8.15), P(6.8, 7.8)] : [P(4.6, 3.9), P(4.6, 7.8), P(6.8, 7.8)]);

    const bounce = (c: Actor, si: number) => {
      lost++;
      const back = backToKiosk(si);
      const spot = back[back.length - 1];
      const out = spot.x < 8 ? [P(spot.x, WALK), LEFT] : [P(spot.x, WALK), RIGHT];
      c.now(
        wait(0.8),
        run(() => {
          c.mood = 'angry';
          c.say(L('Fechado?! “Mudamos!”…', 'Closed?! “We moved!”…'), 1.8);
        }),
        wait(1.3),
        go(...back),
        run(() => {
          c.face(P(8, 6));
          c.say(L('Seu bilhete me mandou para uma porta fechada!', 'Your slip sent me to a closed door!'), 2.2);
        }),
        wait(1.6, 'talk'),
        go(...out),
        run(() => (c.gone = true)),
      );
      w.narrate(
        'stale-trip',
        L(
          'Um cliente seguiu o bilhete, deu com a porta fechada e o aviso “Mudamos!”, e voltou bravo ao quiosque. O Juca não tinha como saber: o bilhete ainda estava dentro do prazo.',
          'A customer followed the slip, found a closed door with a “We moved!” sign and came back angry. Juca couldn’t know: the slip was still within its time.',
        ),
        L(
          'Registro desatualizado (stale): o cache respondeu com confiança um endereço que não existe mais. O resolvedor só reconsulta o autoritativo quando o TTL expira.',
          'Stale record: the cache confidently answered with an address that no longer exists. The resolver only asks the authoritative server again when the TTL expires.',
        ),
        'bad',
        10,
      );
    };

    const enter = (c: Actor, si: number) => {
      const site = sites[si];
      const spot = P(site.stand.x + w.between(-0.6, 0.6), site.stand.y + w.between(-0.15, 0.2));
      c.now(
        go(spot),
        until(() => {
          if (!site.open && !site.cashier) {
            bounce(c, si);
            return false;
          }
          if (site.busy > 0 || !site.cashier || !site.open) return false;
          site.busy = 1.3;
          return true;
        }),
        wait(1.3),
        run(() => {
          c.hold('bag');
          if (c.mood !== 'angry') c.mood = 'happy';
          ate++;
        }),
        go(site.entry, ...exitFrom(si)),
        run(() => (c.gone = true)),
      );
    };

    const sendTo = (c: Actor, si: number) => {
      const site = sites[si];
      c.now(go(...routeTo(si), site.entry), run(() => (site.open ? enter(c, si) : bounce(c, si))));
    };

    // --- the attendant's routine
    type Phase = 'idle' | 'ask' | 'look' | 'ring' | 'lookup' | 'hear' | 'write' | 'tell';
    let ph: Phase = 'idle';
    let phT = 0;
    let cur: Actor | null = null;
    let curB = 0;
    let truth = 0;

    const answer = (si: number) => {
      const c = cur;
      cur = null;
      ph = 'idle';
      att.drop();
      if (!c || c.gone) return;
      att.pose = 'point';
      att.face(sites[si].entry);
      att.say(L(`${BRANCHES[curB].short.pt}: ${ADDR[si].pt}!`, `${BRANCHES[curB].short.en}: ${ADDR[si].en}!`), 1.6);
      c.pose = undefined;
      c.data.answered = true;
      queue.leave(c);
      waitSum += w.t - c.data.t0;
      waitN++;
      sendTo(c, si);
    };

    const startCall = () => {
      ph = 'ring';
      phT = 0.9;
      phone.offHook = true;
      hqPhone.ring = true;
      wire.hidden = false;
      att.hold('phone');
      att.pose = 'talk';
      att.face(P(14, 0.5));
      const expired = mode !== 'direto' && slips.some((s) => s === null) && calls > 0;
      w.narrate(
        'call',
        mode === 'direto'
          ? L(
              `Mais uma pergunta pela ${BRANCHES[curB].short.pt}: o Juca liga para a Central e o cliente fica esperando enquanto o telefonista procura no livro grande.`,
              `Another question about ${BRANCHES[curB].short.en}: Juca phones the head office and the customer waits while the operator searches the big book.`,
            )
          : L(
              `Não há bilhete da ${BRANCHES[curB].short.pt} no quadro${expired ? ' (o último já venceu)' : ''}: o Juca telefona para a Central e só depois responde ao cliente.`,
              `There’s no ${BRANCHES[curB].short.en} slip on the board${expired ? ' (the last one expired)' : ''}: Juca phones the head office and only then answers the customer.`,
            ),
        L(
          'Resolução recursiva: o cliente só pergunta ao resolvedor (o guia), que faz toda a consulta em seu nome até o servidor autoritativo (a Central), a fonte da verdade do endereço.',
          'Recursive resolution: the client only asks the resolver (the guide), which runs the whole lookup on its behalf up to the authoritative server (head office), the source of truth.',
        ),
        'info',
        14,
      );
    };

    const move = () => {
      if (moving) return;
      const from = branchSite[1];
      const to = from === 1 ? 3 : 1;
      const A = sites[from];
      const B = sites[to];
      const k = A.cashier;
      if (!k) return;
      moving = true;
      autoMoved = true;
      branchSite[1] = to;
      A.open = false;
      A.cashier = null;
      A.room.lights = false;
      A.door.hidden = false;
      A.moved.up = true;
      B.sign.text = BRANCHES[1].name;
      B.room.lights = true;
      B.door.hidden = true;
      B.moved.up = false;
      k.pose = undefined;
      k.hold('box', COLORS.wood);
      k.say(L('Vamos para o endereço novo!', 'Off to the new address!'), 1.6);
      k.now(
        go(P(A.innerR, A.cashY), P(A.innerR, A.entry.y), P(4.6, A.entry.y), P(4.6, B.entry.y), P(B.innerR, B.entry.y), P(B.innerR, B.cashY), P(B.cx, B.cashY)),
        run(() => {
          k.drop();
          B.cashier = k;
          B.open = true;
          moving = false;
        }),
      );
      book.lines = ((book.lines as number) % 12) + 1;
      op.say(L(`Anotado no livro: Estação agora na ${ADDR[to].pt}.`, `Noted in the book: Station is now at ${ADDR[to].en}.`), 2.4);
      const s = slips[1];
      w.narrate(
        'moved',
        s
          ? L(
              `A Dinamos Estação mudou para a ${ADDR[to].pt}. A Central já corrigiu o livro, mas o bilhete do Juca ainda diz ${ADDR[s.site].pt} e vale mais ${Math.ceil(s.until - w.t)} s.`,
              `Dinamos Station moved to ${ADDR[to].en}. Head office fixed its book, but Juca’s slip still says ${ADDR[s.site].en} and is good for another ${Math.ceil(s.until - w.t)} s.`,
            )
          : L(
              `A Dinamos Estação mudou para a ${ADDR[to].pt}. A Central corrigiu o livro e o Juca não tinha bilhete dela: a próxima pergunta já sai com o endereço novo.`,
              `Dinamos Station moved to ${ADDR[to].en}. Head office fixed its book and Juca had no slip for it: the next question gets the new address.`,
            ),
        L(
          'O registro mudou no servidor autoritativo, mas cada resolvedor continua servindo a cópia em cache até o TTL vencer: a famosa “propagação de DNS” é só a espera desses TTLs.',
          'The record changed on the authoritative server, but every resolver keeps serving its cached copy until the TTL runs out: the famous “DNS propagation” is just waiting for those TTLs.',
        ),
        'warn',
        2,
      );
    };

    const spawn = () => {
      const side = w.chance(0.5) ? 'l' : 'r';
      const from = side === 'l' ? LEFT : RIGHT;
      const c = w.spawn('customer', customerLook(w), P(from.x, from.y + w.between(-0.2, 0.25)), w.between(1.9, 2.4));
      const r = w.random();
      c.data.branch = r < 0.4 ? 0 : r < 0.75 ? 1 : 2;
      c.data.t0 = w.t;
      if (queue.length >= 10) {
        c.think('😩', 2);
        c.now(go(side === 'l' ? RIGHT : LEFT), run(() => (c.gone = true)));
        gaveUp++;
        return;
      }
      c.then(
        go(P(side === 'l' ? 3 : 13, WALK)),
        run(() => queue.join(c)),
        until(() => !!c.data.answered),
      );
    };

    w.narrate(
      'intro',
      mode === 'direto'
        ? L('Na praça, o quiosque Guia do Bairro responde onde fica cada Dinamos. O Juca não anota nada: toda pergunta vira um telefonema para a Central.', 'On the plaza, the Neighbourhood Guide kiosk tells people where each Dinamos is. Juca writes nothing down: every question becomes a phone call to head office.')
        : mode === 'anotado'
          ? L('O quadro do quiosque está vazio. Cada endereço descoberto por telefone vira um bilhete com ampulheta de 18 s.', 'The kiosk board is empty. Every address learned by phone becomes a slip with an 18-second hourglass.')
          : L('O Juca já chegou com os bilhetes da manhã no quadro, todos com validade longa de 40 s.', 'Juca arrived with the morning slips already on the board, all with a long 40-second validity.'),
      L('O guia é o resolvedor DNS recursivo; a Central é o servidor autoritativo; as filiais são os endereços (registros A).', 'The guide is the recursive DNS resolver; head office is the authoritative server; the branches are the addresses (A records).'),
    );

    return {
      act(id) {
        if (id === 'move') move();
        if (id === 'tear') {
          slips.fill(null);
          att.say(L('Vou rasgar tudo e perguntar de novo.', 'I’ll tear them all up and ask again.'), 1.8);
          w.puff('chalk', BOARD, 1.6, 10);
          w.narrate(
            'tear',
            L('O Juca arrancou todos os bilhetes do quadro. As próximas perguntas vão todas virar telefonema, mas ninguém mais recebe endereço velho.', 'Juca ripped every slip off the board. The next questions will all become phone calls, but nobody gets an old address anymore.'),
            L('Flush do cache: força nova resolução de todos os nomes. Corrige registros desatualizados na hora, ao custo de uma rajada de consultas ao autoritativo.', 'Cache flush: forces every name to be resolved again. It fixes stale records at once, at the cost of a burst of queries to the authoritative server.'),
            'info',
            2,
          );
        }
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 1.0); n > 0; n--) spawn();
        if (mode === 'mudanca' && !autoMoved && w.t > 9) move();

        // slips expire
        slips.forEach((s, b) => {
          if (s && s.until <= w.t) {
            slips[b] = null;
            w.puff('chalk', slipAt(b), 1.7, 6);
            const wasStale = s.site !== branchSite[b];
            w.narrate(
              wasStale ? 'expired-stale' : 'expired',
              wasStale
                ? L(`A areia da Estação acabou: o Juca arrancou o bilhete velho (${ADDR[s.site].pt}). A próxima pergunta vai buscar o endereço certo na Central.`, `The Station sand ran out: Juca ripped off the old slip (${ADDR[s.site].en}). The next question will fetch the right address from head office.`)
                : L(`A ampulheta da ${BRANCHES[b].short.pt} esvaziou: o bilhete foi arrancado do quadro. A próxima pergunta exige outro telefonema.`, `The ${BRANCHES[b].short.en} hourglass emptied: the slip came off the board. The next question needs another phone call.`),
              L('TTL expirado: o registro sai do cache e a próxima consulta volta a ser resolvida no autoritativo, trazendo o valor atual.', 'TTL expired: the record leaves the cache and the next query is resolved at the authoritative server again, bringing the current value.'),
              wasStale ? 'good' : 'info',
              wasStale ? 2 : 16,
            );
          }
        });

        // attendant
        phT -= dt;
        if (att.pose === 'point' && !att.bubble) att.pose = undefined;
        if (cur && cur.gone) {
          cur = null;
          ph = 'idle';
          att.drop();
          att.pose = undefined;
          wire.hidden = true;
          phone.offHook = false;
          hqPhone.ring = false;
          op.drop();
          op.pose = undefined;
        }
        if (ph === 'idle') {
          const c = queue.frontReady();
          if (c) {
            cur = c;
            curB = c.data.branch;
            ph = 'ask';
            phT = 0.7;
            c.pose = 'talk';
            c.say(L(`Onde fica a ${BRANCHES[curB].name.pt}?`, `Where is ${BRANCHES[curB].name.en}?`), 1.4);
            att.face(c.pos);
          }
        } else if (phT <= 0) {
          if (ph === 'ask') {
            const s = slips[curB];
            if (s && s.until > w.t) {
              ph = 'look';
              phT = 0.55;
              att.pose = 'count';
              att.face(BOARD);
            } else startCall();
          } else if (ph === 'look' && !slips[curB]) {
            startCall();
          } else if (ph === 'look') {
            const s = slips[curB]!;
            hits++;
            const stale = s.site !== branchSite[curB];
            if (stale) {
              w.narrate(
                'stale-answer',
                L(
                  `O Juca leu o bilhete e mandou o cliente para a ${ADDR[s.site].pt} — mas a Estação já não está lá. O bilhete ainda vale ${Math.ceil(s.until - w.t)} s.`,
                  `Juca read the slip and sent the customer to ${ADDR[s.site].en} — but Station isn’t there anymore. The slip is still good for ${Math.ceil(s.until - w.t)} s.`,
                ),
                L('O cache serve o registro antigo sem saber que o autoritativo mudou. Quanto maior o TTL, mais tempo o erro dura.', 'The cache serves the old record without knowing the authoritative server changed. The longer the TTL, the longer the error lasts.'),
                'warn',
                12,
              );
            } else {
              w.narrate(
                'hit',
                L(`Resposta na hora: o Juca só olhou o bilhete da ${BRANCHES[curB].short.pt}. ${hits === 1 ? 'Primeira resposta' : `Já são ${hits} respostas`} sem tirar o telefone do gancho.`, `Instant answer: Juca just glanced at the ${BRANCHES[curB].short.en} slip. ${hits === 1 ? 'That’s the first answer' : `That’s ${hits} answers`} without lifting the phone.`),
                L('Cache hit: a resposta sai da memória do resolvedor, sem ir ao autoritativo. Menos espera para o cliente e menos carga na Central.', 'Cache hit: the answer comes from the resolver’s memory without going to the authoritative server. Less waiting for the client and less load on head office.'),
                'good',
                15,
              );
            }
            answer(s.site);
          } else if (ph === 'ring') {
            hqPhone.ring = false;
            hqPhone.offHook = true;
            op.hold('phone');
            op.pose = 'work';
            op.face(P(12.9, 1.6));
            book.lines = ((book.lines as number) % 12) + 1;
            ph = 'lookup';
            phT = 1.5;
          } else if (ph === 'lookup') {
            truth = branchSite[curB];
            calls++;
            op.pose = 'talk';
            op.say(L(`${BRANCHES[curB].short.pt}? Fica na ${ADDR[truth].pt}.`, `${BRANCHES[curB].short.en}? It’s at ${ADDR[truth].en}.`), 1.6);
            ph = 'hear';
            phT = 0.8;
          } else if (ph === 'hear') {
            hqPhone.offHook = false;
            op.drop();
            op.pose = undefined;
            phone.offHook = false;
            wire.hidden = true;
            att.drop();
            if (TTL) {
              ph = 'write';
              phT = 0.7;
              att.hold('chalk');
              att.pose = 'work';
              att.face(BOARD);
            } else {
              ph = 'tell';
              phT = 0.3;
              att.pose = undefined;
            }
          } else if (ph === 'write') {
            slips[curB] = { site: truth, until: w.t + TTL, ttl: TTL };
            w.puff('chalk', slipAt(curB), 1.7, 5);
            att.drop();
            att.pose = undefined;
            const fixed = curB === 1 && truth !== 1;
            w.narrate(
              fixed ? 'fresh' : 'slip',
              fixed
                ? L(`Bilhete novo: Estação → ${ADDR[truth].pt}. A partir de agora todos chegam à porta certa.`, `New slip: Station → ${ADDR[truth].en}. From now on everyone reaches the right door.`)
                : L(`O Juca anotou “${BRANCHES[curB].short.pt}: ${ADDR[truth].pt}” num bilhete, prendeu no quadro e virou a ampulheta: vale por ${TTL} s.`, `Juca wrote “${BRANCHES[curB].short.en}: ${ADDR[truth].en}” on a slip, pinned it up and turned the hourglass: good for ${TTL} s.`),
              fixed
                ? L('Depois do TTL, o resolvedor reconsulta o autoritativo e o cache converge para o valor novo.', 'After the TTL, the resolver asks the authoritative server again and the cache converges to the new value.')
                : L('A resposta entra no cache do resolvedor junto com o TTL definido pelo dono do registro.', 'The answer enters the resolver cache together with the TTL set by the record’s owner.'),
              fixed ? 'good' : 'info',
              fixed ? 2 : 18,
            );
            ph = 'tell';
            phT = 0.3;
          } else if (ph === 'tell') {
            answer(truth);
          }
        }

        // the line
        for (const c of [...queue.members]) {
          if (c === cur) continue;
          if (patience(w, c, 20, dt) && c.data.waited > 34) {
            queue.leave(c);
            gaveUp++;
            c.say(L('Desisto, vou perguntar em outro lugar.', 'I give up, I’ll ask somewhere else.'), 1.8);
            c.now(go(P(c.x, WALK), c.x < 8 ? LEFT : RIGHT), run(() => (c.gone = true)));
            w.narrate(
              'gave-up',
              L('Um cliente cansou de esperar na fila do quiosque e foi embora sem saber o endereço.', 'A customer got tired of the kiosk line and left without the address.'),
              L('Consulta abandonada: a resolução demorou mais do que o cliente aceitava esperar (o navegador desiste e mostra erro).', 'Abandoned lookup: resolution took longer than the client would wait (the browser gives up and shows an error).'),
              'bad',
              12,
            );
          }
        }
        if (mode === 'direto' && queue.length >= 5) {
          w.narrate(
            'direto-queue',
            L(`Sem bilhetes, cada cliente espera um telefonema inteiro: já são ${queue.length} pessoas na fila do quiosque e o telefonista não para.`, `With no slips, every customer waits through a whole phone call: ${queue.length} people are in the kiosk line and the operator never rests.`),
            L('Sem cache, a latência de toda consulta inclui a ida ao autoritativo, e o autoritativo recebe 100 % do tráfego.', 'Without a cache, every query’s latency includes the trip to the authoritative server, which receives 100 % of the traffic.'),
            'warn',
            14,
          );
        }

        // branch counters
        for (const site of sites) {
          site.busy = Math.max(0, site.busy - dt);
          if (site.cashier && !site.cashier.busy) site.cashier.pose = site.busy > 0 ? 'work' : undefined;
        }

        // board and hourglasses
        if (TTL) {
          board.write(BRANCHES.map((b, k) => {
            const s = slips[k];
            glasses[k].hidden = !s;
            if (!s) return { t: L(`${b.short.pt}: —`, `${b.short.en}: —`), c: '#9aa49c' };
            const f = Math.max(0, (s.until - w.t) / s.ttl);
            glasses[k].p = 1 - f;
            const left = Math.max(0, Math.ceil(s.until - w.t));
            return { t: L(`${b.short.pt}: ${ADDR[s.site].pt} · ${left}s`, `${b.short.en}: ${ADDR[s.site].en} · ${left}s`), c: f > 0.5 ? '#bfe3b0' : f > 0.2 ? '#f6e7a8' : '#ff9a7a' };
          }));
        } else {
          board.write([{ t: L('Não anotamos nada:', 'We write nothing down:') }, { t: L('ligamos para a Central', 'we phone head office') }, { t: L('a cada pergunta', 'for every question') }]);
        }

        w.stat('hits', L('Respostas pelo bilhete', 'Answers from a slip'), hits, 'good');
        w.stat('calls', L('Telefonemas à Central', 'Calls to head office'), calls);
        w.stat('queue', L('Fila no quiosque', 'Kiosk line'), queue.length, queue.length > 6 ? 'warn' : undefined);
        w.stat('wait', L('Espera média (s)', 'Average wait (s)'), waitN ? (waitSum / waitN).toFixed(1) : '—');
        w.stat('lost', L('Viagens à porta fechada', 'Trips to a closed door'), lost, lost ? 'bad' : undefined);
        w.stat('gave', L('Desistiram', 'Gave up'), gaveUp, gaveUp ? 'bad' : undefined);
        w.stat('ate', L('Lanches comprados', 'Burgers bought'), ate, 'good');
      },
    };
  },
};

// ------------------------------------------------------------------ Service discovery: the presence board
const COOK_NAMES = ['Ana', 'Beto', 'Duda', 'Caio', 'Elis', 'Fábio', 'Gil', 'Iara', 'Juno'];
const ORDERS = [L('Um X-burger!', 'One cheeseburger!'), L('Um duplo, por favor!', 'A double, please!'), L('Um cheddar!', 'A cheddar one!'), L('Um da casa!', 'The house burger!')];

export const quadroDeEscala: ScenarioDef = {
  id: 'quadro-de-escala',
  group: 'porta',
  icon: '📌',
  title: L('O Quadro de Presença da chapa', 'The griddle presence board'),
  simulators: [],
  concepts: ['Service Discovery', 'Service Registry', 'Auto-registro', 'Health check', 'Heartbeat', 'Deregistro', 'Lista estática de instâncias'],
  size: { w: 16, h: 12 },
  modes: [
    {
      id: 'decorado',
      label: L('Tábua pintada', 'Painted plank'),
      kitchen: L(
        'O chefe da passagem distribui os pedidos lendo a tábua pintada na parede: "Chapas 1 · 2 · 3 · 4". A tábua não sabe quem veio trabalhar: a Chapa 4 está vazia e recebe pedidos mesmo assim, e o Caio, que chegou para a Chapa 5, fica de braços cruzados.',
        'The pass chef hands out orders by reading the plank painted on the wall: "Griddles 1 · 2 · 3 · 4". The plank doesn’t know who came in: Griddle 4 is empty and still gets orders, while Caio, who showed up at Griddle 5, stands around with nothing to do.',
      ),
      system: L(
        'Lista estática de instâncias (escrita na configuração): quem roteia só conhece os endereços gravados à mão. Instância nova não recebe tráfego até alguém editar a lista; instância que caiu continua recebendo pedidos que nunca serão atendidos.',
        'Static instance list (hard-coded in config): the router only knows the addresses written by hand. A new instance gets no traffic until someone edits the list; a dead instance keeps receiving requests nobody will ever serve.',
      ),
    },
    {
      id: 'quadro',
      label: L('Quadro de presença', 'Presence board'),
      kitchen: L(
        'Quem chega pendura o próprio cartão no Quadro de Presença e, a cada ~6 s, dá um toque no cartão para mostrar que continua ali. O chefe da passagem só manda pedido para chapa com cartão. A gerente passa de tempos em tempos e tira o cartão de quem parou de tocar.',
        'Whoever arrives hangs their own card on the Presence Board and, every ~6 s, taps it to show they’re still there. The pass chef only sends orders to griddles with a card. The manager walks by now and then and removes the card of anyone who stopped tapping.',
      ),
      system: L(
        'Service discovery com registry: cada instância se auto-registra ao subir e envia heartbeats periódicos. O roteador consulta o registry a cada pedido. Quando o heartbeat atrasa além do prazo, o health check faz o deregistro e o tráfego pendente é redistribuído.',
        'Service discovery with a registry: each instance self-registers on start-up and sends periodic heartbeats. The router looks up the registry for every request. When a heartbeat is overdue, the health check deregisters the instance and its pending traffic is redistributed.',
      ),
    },
  ],
  actions: [
    { id: 'hire', icon: '🧑‍🍳', label: L('Chamar Mais um Chapeiro', 'Call One More Griddle Cook') },
    { id: 'leave', icon: '🚪', label: L('Chapeiro Sai Sem Avisar', 'Cook Walks Out Without a Word') },
  ],
  build(w, mode) {
    const BOARDED = mode === 'quadro';
    const COOK = 3.2;
    const TAP_EVERY = 6.5;
    const STALE = 15;
    const s = shop(w, { doorX: 8, floor: 'tile' });
    const DOOR_IN = P(1.4, 2.45);
    const sideDoor = w.add<Prop>({ kind: 'door', x: 1, y: 1.95, face: 'y', len: 0.9 });
    for (const x of [3, 5, 11, 13, 14]) counterRow(w, x, 1, 1, 'x', 'steel');
    counterRow(w, 2, 3.4, 12, 'x', 'red');
    w.add({ kind: 'rail', x: 2, y: 1.04, z: 2.3, w: 12, tickets: [] });
    w.add({ kind: 'plant', x: 14.2, y: 7.6 });
    w.add({ kind: 'plant', x: 1.2, y: 7.6 });

    // --- the board between Griddle 3 and Griddle 4
    const BX = 7.1;
    const BL = 2.8;
    const cardX = (i: number) => BX + ((i + 0.5) * BL) / 5;
    let pins: Prop | null = null;
    if (BOARDED) {
      w.add<Prop>({ kind: 'pegboard', x: BX, y: 1, z: 0.95, len: BL, h: 0.8, pins: [] });
      pins = w.add<Prop>({ kind: 'pegboard', x: BX, y: 1, z: 0.95, len: BL / 2, h: 0.8, pins: Array(10).fill(false), cols: 5, hi: [], pinColor: COLORS.red, depthBias: 0.05 });
      for (let i = 0; i < 5; i++) wallText(w, cardX(i) - 0.25, 1, 1.77, 0.5, L(`${i + 1}`, `${i + 1}`), { h: 0.16, size: 6.5, ink: '#3a2414' });
      wallSign(w, BX, 1, 1.98, BL, L('Quadro de Presença', 'Presence Board'), { h: 0.3, color: COLORS.navy, ink: '#fff4dc', size: 8, hang: false });
      w.add({ kind: 'cards', x: 9.6, y: 3.4, z: 0.9, n: 6, colors: [COLORS.red, COLORS.red, COLORS.red, COLORS.red, COLORS.red, COLORS.red] });
    } else {
      wallSign(w, BX, 1, 1.05, BL, L('Chapas: 1 · 2 · 3 · 4', 'Griddles: 1 · 2 · 3 · 4'), { h: 0.55, color: '#b57b48', ink: '#fff6e0', size: 9, hang: false });
      wallSign(w, BX, 1, 1.98, BL, L('Escala da casa', 'House roster'), { h: 0.3, color: COLORS.navy, ink: '#fff4dc', size: 8, hang: false });
    }

    // --- griddle stations
    interface Station {
      i: number;
      gx: number;
      post: Vec;
      griddle: Prop;
      rail: Prop;
      tray: Prop;
      pickup: Line;
      cook: Actor | null;
      card: boolean;
      lastTap: number;
      flash: number;
      queue: Ticket[];
      ready: number[];
      cooking: { tk: Ticket; t: number } | null;
      burnt: number | null;
      idleT: number;
    }
    const stations: Station[] = [2, 4, 6, 10, 12].map((gx, i) => {
      wallSign(w, gx + 0.05, 1, 1.9, 0.9, L(`Chapa ${i + 1}`, `Griddle ${i + 1}`), { h: 0.26, size: 7, color: COLORS.black, ink: '#f4f1ea', hang: false });
      return {
        i,
        gx,
        post: P(gx + 0.5, 2.45),
        griddle: w.add<Prop>({ kind: 'griddle', x: gx, y: 1, w: 1, d: 1, slots: 1, patties: [] }),
        rail: w.add<Prop>({ kind: 'rail', x: gx, y: 1.02, z: 1.6, w: 1, max: 5, tickets: [] }),
        tray: w.add<Prop>({ kind: 'tray', x: gx, y: 3.4, z: 0.9, items: [] }),
        pickup: new Line([P(gx + 0.5, 4.85), P(gx + 0.5, 7.9), P(gx + 1.2, 8.3)], 0.6),
        cook: null,
        card: false,
        lastTap: -99,
        flash: -9,
        queue: [],
        ready: [],
        cooking: null,
        burnt: null,
        idleT: 0,
      };
    });
    const listed = (st: Station) => (BOARDED ? st.card : st.i < 4);
    const present = (st: Station) => !!st.cook && !!st.cook.data.on;

    const exp = staff(w, 'chef', P(8.5, 2.75));
    exp.data.name = L('Chefe da passagem (distribui os pedidos)', 'Pass chef (hands out the orders)');
    const MGR_HOME = P(14.4, 2.5);
    const mgr = staff(w, 'manager', MGR_HOME);
    mgr.data.name = L('Gerente Marta (cuida do quadro)', 'Marta the manager (looks after the board)');
    const orderLine = new Line([P(8.5, 4.85), P(8.5, 7.9), P(9.2, 8.3)], 0.6);

    let ticketN = 0;
    let served = 0;
    let gaveUp = 0;
    let waitSum = 0;
    let waitN = 0;
    let rr = 0;
    let names = 0;
    const away: { name: string; i: number; back: number }[] = [];

    const route = (): Station | null => {
      const r = stations.filter(listed);
      return r.length ? r[rr++ % r.length] : null;
    };

    // --- tickets ride the wire from the pass to a griddle rail
    interface Flight {
      prop: Prop;
      st: Station;
      tk: Ticket;
      x0: number;
      t: number;
      dur: number;
    }
    const flights: Flight[] = [];
    const fly = (tk: Ticket, st: Station, fromX: number) => {
      const prop = w.add<Prop>({ kind: 'emoji', e: '🧾', x: fromX, y: 1.15, z: 2.05, w: 0, d: 0, size: 11 });
      flights.push({ prop, st, tk, x0: fromX, t: 0, dur: Math.max(0.35, Math.abs(st.gx + 0.5 - fromX) / 6.5) });
    };
    const owner = (n: number | undefined) => stations.flatMap((st) => st.pickup.members).find((c) => c.data.n === n);
    const moveTicket = (tk: Ticket, from: Station, to: Station) => {
      fly(tk, to, from.gx + 0.5);
      const c = owner(tk.n);
      if (c && from.pickup.has(c)) {
        from.pickup.leave(c);
        to.pickup.join(c);
        c.data.st = to;
        c.think('↪️', 1.2);
      }
    };
    const reroute = (st: Station): number => {
      const tks = st.queue.splice(0);
      let moved = 0;
      for (const tk of tks) {
        const to = route();
        if (!to || to === st) st.queue.push(tk);
        else {
          moveTicket(tk, st, to);
          moved++;
        }
      }
      return moved;
    };

    // --- cooks
    const tapTrip = (st: Station) => {
      const c = st.cook!;
      const x = cardX(st.i);
      c.pose = undefined;
      c.now(
        go(P(x, 2.45), P(x, 1.5)),
        wait(0.35, 'hand'),
        run(() => {
          st.lastTap = w.t;
          st.flash = w.t;
          w.narrate(
            'tap',
            L(`${c.data.first} deu o toque no cartão da Chapa ${st.i + 1}: "continuo aqui". A gerente vê o toque recente e deixa o cartão onde está.`, `${c.data.first} tapped the Griddle ${st.i + 1} card: "still here". The manager sees a recent tap and leaves the card alone.`),
            L('Heartbeat: a instância avisa periodicamente o registry de que está viva, renovando o próprio registro.', 'Heartbeat: the instance periodically tells the registry it is alive, renewing its own registration.'),
            'info',
            30,
          );
        }),
        go(P(x, 2.45), st.post),
        run(() => c.face(P(st.gx + 0.5, 1))),
      );
    };

    const arrive = (st: Station, c: Actor, back: boolean) => {
      c.data.on = true;
      c.face(P(st.gx + 0.5, 1));
      if (!BOARDED && st.i === 4) {
        c.say(L('Cheguei para a Chapa 5! Cadê os pedidos?', 'Here for Griddle 5! Where are the orders?'), 2);
      }
      if (back && !BOARDED && st.queue.length) {
        c.say(L(`Nossa, ${st.queue.length} pedidos me esperando!`, `Wow, ${st.queue.length} orders waiting for me!`), 2);
      }
    };

    const register = (st: Station, c: Actor, back: boolean) => {
      st.card = true;
      st.lastTap = w.t;
      st.flash = w.t;
      c.say(L('Cartão no quadro: pode mandar pedido!', 'Card on the board: send me orders!'), 1.8);
      w.narrate(
        back ? 'back' : 'register',
        back
          ? L(`${c.data.first} voltou e pendurou o cartão de novo na Chapa ${st.i + 1}. Logo em seguida o chefe da passagem volta a mandar pedidos para essa chapa.`, `${c.data.first} came back and hung the card again at Griddle ${st.i + 1}. Right away the pass chef starts sending orders to that griddle again.`)
          : L(`${c.data.first} chegou, pendurou o próprio cartão no Quadro de Presença e assumiu a Chapa ${st.i + 1}. Ninguém precisou repintar nada: o próximo pedido já pode ir para essa chapa.`, `${c.data.first} arrived, hung a card of their own on the Presence Board and took Griddle ${st.i + 1}. Nobody repainted anything: the next order can already go there.`),
        L('Auto-registro: a instância nova se inscreve sozinha no service registry ao subir e passa a receber tráfego sem mudança de configuração.', 'Self-registration: the new instance signs itself up in the service registry on start-up and starts getting traffic with no config change.'),
        'good',
        4,
      );
    };

    const hireAt = (st: Station, name: string, back: boolean) => {
      const c = staff(w, 'cook', DOOR_IN);
      c.data.first = name;
      c.data.name = L(`${name}, chapeiro`, `${name}, griddle cook`);
      st.cook = c;
      sideDoor.open = true;
      const x = cardX(st.i);
      if (BOARDED) {
        c.then(
          wait(0.3),
          run(() => (sideDoor.open = false)),
          go(P(x, 2.45), P(x, 1.5)),
          wait(0.6, 'hand'),
          run(() => register(st, c, back)),
          go(P(x, 2.45), st.post),
          run(() => arrive(st, c, back)),
        );
      } else {
        c.then(wait(0.3), run(() => (sideDoor.open = false)), go(P(c.x, 2.45), st.post), run(() => arrive(st, c, back)));
      }
    };

    const hire = () => {
      const empty = stations.filter((st) => !st.cook);
      if (!empty.length) {
        mgr.say(L('Todas as chapas já têm gente!', 'Every griddle is already staffed!'), 1.8);
        return;
      }
      const st = !BOARDED ? (empty.find((e) => !listed(e)) ?? empty[0]) : empty[0];
      const name = COOK_NAMES[3 + (names++ % (COOK_NAMES.length - 3))];
      hireAt(st, name, false);
      if (!BOARDED && !listed(st)) {
        w.narrate(
          'hire-plank',
          L(`${name} chegou para a Chapa ${st.i + 1}, mas a tábua pintada não tem esse número. O chefe da passagem nem olha para essa chapa.`, `${name} came in for Griddle ${st.i + 1}, but that number isn’t painted on the plank. The pass chef never even looks that way.`),
          L('Instância nova fora da lista estática: está pronta, mas não recebe tráfego até alguém editar a configuração e reiniciar quem roteia.', 'New instance missing from the static list: it is ready but gets no traffic until someone edits the config and restarts the router.'),
          'warn',
          4,
        );
      }
    };

    const leave = () => {
      const cands = stations.filter(present);
      if (!cands.length) return;
      const st = [...cands].sort((a, b) => b.queue.length + (b.cooking ? 1 : 0) - (a.queue.length + (a.cooking ? 1 : 0)))[0];
      const c = st.cook!;
      st.cook = null;
      c.data.on = false;
      c.pose = undefined;
      if (st.cooking) {
        st.queue.unshift(st.cooking.tk);
        st.burnt = Math.max(0.6, st.cooking.t / COOK);
        st.cooking = null;
      }
      c.say(L('Vou ali tomar um café…', 'Just popping out for a coffee…'), 2);
      c.now(
        go(P(c.x, 2.45), DOOR_IN),
        run(() => (sideDoor.open = true)),
        wait(0.4),
        run(() => {
          sideDoor.open = false;
          c.gone = true;
        }),
      );
      away.push({ name: c.data.first, i: st.i, back: w.t + 24 });
      w.narrate(
        'left',
        BOARDED
          ? L(`${c.data.first} saiu da Chapa ${st.i + 1} sem tirar o cartão do quadro. Para o chefe da passagem a chapa continua ocupada, e os pedidos seguem indo para lá.`, `${c.data.first} left Griddle ${st.i + 1} without taking the card down. To the pass chef the griddle still looks staffed, and orders keep going there.`)
          : L(`${c.data.first} saiu da Chapa ${st.i + 1} sem avisar. A tábua pintada continua dizendo que a chapa existe, e o chefe da passagem continua mandando pedido para lá.`, `${c.data.first} left Griddle ${st.i + 1} without a word. The painted plank still says the griddle exists, so the pass chef keeps sending orders there.`),
        L('Instância caiu sem se desregistrar (crash). Até alguém detectar a falha, o roteador continua enviando tráfego para um destino morto.', 'An instance died without deregistering (crash). Until someone detects the failure, the router keeps sending traffic to a dead target.'),
        'bad',
        3,
      );
    };

    // --- manager rounds
    const cleanGriddles = () => {
      for (const st of stations) {
        if (st.burnt === null || st.cook) continue;
        mgr.then(
          go(P(9.95, 2.45), P(st.gx + 0.5, 2.45)),
          run(() => mgr.face(P(st.gx + 0.5, 1))),
          wait(1, 'work'),
          run(() => {
            st.burnt = null;
            st.griddle.patties = [];
          }),
        );
      }
    };
    const sweep = () => {
      const stale = stations.filter((st) => st.card && w.t - st.lastTap > STALE);
      if (!stale.length) {
        mgr.say(L('Todos os cartões com toque recente.', 'Every card has a recent tap.'), 1.4);
        return;
      }
      for (const st of stale) {
        const ago = Math.round(w.t - st.lastTap);
        st.card = false;
        st.flash = w.t;
        const moved = reroute(st);
        mgr.say(L(`Chapa ${st.i + 1} sem toque há ${ago} s: cartão fora!`, `Griddle ${st.i + 1} no tap for ${ago} s: card off!`), 2.2);
        w.narrate(
          'sweep',
          L(`A gerente viu que o cartão da Chapa ${st.i + 1} não recebe toque há ${ago} s, tirou do quadro e passou ${qty(moved, 'pedido parado', 'pedidos parados')} para as chapas com gente.`, `The manager saw the Griddle ${st.i + 1} card hadn’t been tapped for ${ago} s, took it off the board and passed ${qty(moved, 'stuck order', 'stuck orders')} to staffed griddles.`),
          L('Health check: sem heartbeat dentro do prazo, o registry remove a instância (deregistro). O roteador deixa de enviá-la tráfego e os pedidos pendentes são redistribuídos.', 'Health check: with no heartbeat within the deadline, the registry removes the instance (deregistration). The router stops sending it traffic and pending requests are redistributed.'),
          'good',
          3,
        );
      }
    };
    const rounds = () => {
      if (mgr.busy) return;
      if (BOARDED) {
        mgr.now(go(P(9.95, 2.45), P(9.95, 1.6)), run(() => mgr.face(P(8.5, 1))), wait(0.9, 'count'), run(sweep));
      } else {
        mgr.now(
          go(P(9.95, 2.45), P(9.95, 1.6)),
          run(() => mgr.face(P(8.5, 1))),
          wait(0.9, 'count'),
          run(() => {
            mgr.say(L('A tábua? Está certinha, como sempre.', 'The plank? Spot on, as always.'), 1.8);
            const ghost = stations.find((st) => listed(st) && !present(st) && st.queue.length);
            const idle = stations.find((st) => !listed(st) && present(st));
            if (ghost || idle) {
              w.narrate(
                'plank',
                L('A gerente leu a tábua, achou tudo certo e voltou. Ninguém repinta a tábua no meio do almoço: quem mudou de lugar continua errado nela.', 'The manager read the plank, found it fine and walked back. Nobody repaints the plank mid-lunch: whoever moved is still wrong on it.'),
                L('Lista estática não tem verificação de saúde: ela só muda quando alguém faz um novo deploy da configuração.', 'A static list has no health checking: it only changes when someone ships a new config.'),
                'warn',
                20,
              );
            }
          }),
        );
      }
      cleanGriddles();
      mgr.then(go(P(9.95, 2.45), MGR_HOME));
    };

    // --- customers
    const spawn = () => {
      if (orderLine.length >= 7) return;
      const c = s.customer();
      c.then(
        go(s.door, s.inside),
        run(() => {
          if (orderLine.length >= 8) {
            c.think('😩', 1.5);
            gaveUp++;
            s.out(c);
            return;
          }
          c.data.t0 = w.t;
          orderLine.join(c);
        }),
      );
    };
    const quit = (c: Actor, line: Line, st: Station | null) => {
      line.leave(c);
      gaveUp++;
      if (st) {
        const n = c.data.n;
        st.queue = st.queue.filter((tk) => tk.n !== n);
        const k = st.ready.indexOf(n);
        if (k >= 0) {
          st.ready.splice(k, 1);
          st.tray.items.pop();
        }
        for (const f of flights) if (f.tk.n === n) f.tk.done = true;
      }
      c.say(L('Cansei de esperar meu lanche!', 'I’m tired of waiting for my burger!'), 1.8);
      s.out(c);
      w.narrate(
        'gave-up',
        st && !present(st)
          ? L(`Um cliente desistiu na frente da Chapa ${st.i + 1}: o pedido dele estava pendurado numa chapa sem ninguém.`, `A customer gave up in front of Griddle ${st.i + 1}: his order was hanging over a griddle with nobody at it.`)
          : L('Um cliente cansou de esperar e foi embora.', 'A customer got tired of waiting and left.'),
        L('Pedido perdido: foi roteado para uma instância que não processa nada, e o cliente desistiu antes de qualquer resposta.', 'Lost request: it was routed to an instance that processes nothing, and the client gave up before any response.'),
        'bad',
        10,
      );
    };

    // --- pass chef routine
    let xp: 'idle' | 'order' | 'look' | 'rest' = 'idle';
    let xT = 0;
    let xc: Actor | null = null;

    // --- opening crew
    ['Ana', 'Beto', 'Duda'].forEach((name, i) => {
      const st = stations[i];
      const c = staff(w, 'cook', st.post);
      c.data.first = name;
      c.data.name = L(`${name}, chapeiro`, `${name}, griddle cook`);
      c.data.on = true;
      c.face(P(st.gx + 0.5, 1));
      st.cook = c;
      st.card = BOARDED;
      st.lastTap = -i * 2;
    });
    let caio = false;

    w.narrate(
      'intro',
      BOARDED
        ? L('Ana, Beto e Duda já penduraram seus cartões no Quadro de Presença. O chefe da passagem olha o quadro antes de cada pedido e só manda para quem tem cartão.', 'Ana, Beto and Duda have already hung their cards on the Presence Board. The pass chef checks the board before every order and only sends to griddles with a card.')
        : L('Hoje a escala é a tábua pintada: Chapas 1, 2, 3 e 4. Só que a Chapa 4 está sem ninguém, e o Caio veio cobrir a Chapa 5, que a tábua não conhece.', 'Today the roster is the painted plank: Griddles 1, 2, 3 and 4. But nobody is at Griddle 4, and Caio came in for Griddle 5, which the plank doesn’t know about.'),
      BOARDED
        ? L('O quadro é o service registry: a lista de instâncias vivas, mantida pelas próprias instâncias.', 'The board is the service registry: the list of live instances, kept up by the instances themselves.')
        : L('A tábua é uma lista estática de hosts: escrita uma vez, nunca reflete quem realmente está de pé.', 'The plank is a static host list: written once, it never reflects who is actually up.'),
    );

    return {
      act(id) {
        if (id === 'hire') hire();
        if (id === 'leave') leave();
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 0.95); n > 0; n--) spawn();
        if (!caio && w.t > 3.5) {
          caio = true;
          names++;
          hireAt(BOARDED ? stations[3] : stations[4], 'Caio', false);
        }
        for (let k = away.length - 1; k >= 0; k--) {
          if (away[k].back > w.t) continue;
          const a = away.splice(k, 1)[0];
          const st = stations[a.i].cook ? stations.find((e) => !e.cook) : stations[a.i];
          if (st) hireAt(st, a.name, true);
        }
        w.every('rounds', BOARDED ? 8 : 11, rounds);

        // pass chef
        xT -= dt;
        if (xc && xc.gone) {
          xc = null;
          xp = 'idle';
        }
        if (exp.pose === 'point' && xT < -0.6) exp.pose = undefined;
        if (xp === 'idle' || xp === 'rest') {
          if (xp === 'rest' && xT > 0) {
            // let the pointing gesture read
          } else {
            xp = 'idle';
            const c = orderLine.frontReady();
            if (c) {
              xc = c;
              xp = 'order';
              xT = 0.7;
              c.pose = 'talk';
              c.say(w.pick(ORDERS), 1.2);
              exp.pose = 'talk';
              exp.face(c.pos);
            }
          }
        } else if (xT <= 0 && xp === 'order') {
          xp = 'look';
          xT = 0.55;
          exp.pose = 'count';
          exp.face(P(8.5, 1));
        } else if (xT <= 0 && xp === 'look' && xc) {
          const st = route();
          if (!st) {
            exp.say(L('Ninguém no quadro… só um instante!', 'Nobody on the board… one moment!'), 1.4);
            xT = 1.5;
          } else {
            const c = xc;
            const tk: Ticket = { n: ++ticketN, color: GROUP[ticketN % GROUP.length] };
            c.data.n = tk.n;
            c.data.st = st;
            c.data.waited = 0;
            c.badge = tk.color;
            c.pose = undefined;
            orderLine.leave(c);
            st.pickup.join(c);
            waitSum += w.t - (c.data.t0 ?? w.t);
            waitN++;
            fly(tk, st, 8.5);
            exp.pose = 'point';
            exp.face(P(st.gx + 0.5, 1));
            exp.say(L(`Chapa ${st.i + 1}!`, `Griddle ${st.i + 1}!`), 0.9);
            xc = null;
            xp = 'rest';
            xT = 0.4;
            if (present(st) && BOARDED) {
              const cards = stations.filter(listed).length;
              w.narrate(
                'route',
                L(`O chefe da passagem olhou o quadro (${cards} cartões), escolheu a Chapa ${st.i + 1} na vez e pendurou o pedido #${tk.n} no fio. Ninguém decorou nada: a lista de quem está aqui é o próprio quadro.`, `The pass chef glanced at the board (${cards} cards), picked Griddle ${st.i + 1} in turn and clipped order #${tk.n} to the wire. Nobody memorised anything: the list of who is here is the board itself.`),
                L('Descoberta no lado do cliente: a cada pedido o roteador consulta o registry e balanceia entre as instâncias registradas.', 'Client-side discovery: for every request the router looks up the registry and balances across the registered instances.'),
                'info',
                24,
              );
            }
            if (!present(st)) {
              w.narrate(
                'ghost',
                BOARDED
                  ? L(`O chefe da passagem viu o cartão da Chapa ${st.i + 1} no quadro e mandou o pedido #${tk.n} para lá — mas não tem ninguém na chapa.`, `The pass chef saw the Griddle ${st.i + 1} card on the board and sent order #${tk.n} there — but nobody is at that griddle.`)
                  : L(`A tábua diz "Chapa ${st.i + 1}", então o pedido #${tk.n} foi para lá. Ninguém vai fritar esse lanche.`, `The plank says "Griddle ${st.i + 1}", so order #${tk.n} went there. Nobody is going to cook it.`),
                BOARDED
                  ? L('Registro ainda válido de uma instância morta: até o prazo do heartbeat vencer, o roteador acredita nela.', 'A still-valid registration for a dead instance: until the heartbeat deadline passes, the router trusts it.')
                  : L('A lista estática continua apontando para um host fora do ar; os pedidos se acumulam sem resposta.', 'The static list still points at a host that is down; requests pile up with no response.'),
                'bad',
                12,
              );
            }
          }
        }

        // tickets in flight
        for (let k = flights.length - 1; k >= 0; k--) {
          const f = flights[k];
          f.t += dt;
          const to = f.st.gx + 0.5;
          f.prop.x = f.x0 + (to - f.x0) * Math.min(1, f.t / f.dur);
          if (f.t < f.dur) continue;
          w.remove(f.prop);
          flights.splice(k, 1);
          if (f.tk.done) continue;
          if (BOARDED && !f.st.card) {
            const alt = route();
            if (alt && alt !== f.st) {
              moveTicket(f.tk, f.st, alt);
              continue;
            }
          }
          f.st.queue.push(f.tk);
        }

        // griddles
        for (const st of stations) {
          st.rail.tickets = st.queue.slice(0, 5);
          if (st.burnt !== null) {
            st.burnt = Math.min(2, st.burnt + dt * 0.25);
            st.griddle.patties = [{ c: Math.max(1.3, st.burnt) }];
            if (w.chance(dt * 1.6)) w.puff('smoke', P(st.gx + 0.5, 1.5), 1.0, 1);
            if (st.burnt > 1.1)
              w.narrate(
                'burn',
                L(`Na Chapa ${st.i + 1} ficou uma carne no fogo e ninguém para virar: fumaça subindo.`, `A patty was left on Griddle ${st.i + 1} with nobody to flip it: smoke is rising.`),
                L('Trabalho em andamento perdido quando a instância cai no meio da tarefa.', 'Work in progress lost when the instance dies mid-task.'),
                'warn',
                20,
              );
          }
          const c = st.cook;
          if (!c || !c.data.on || c.busy) {
            st.idleT = 0;
            continue;
          }
          if (st.burnt !== null) {
            c.now(wait(0.8, 'work'), run(() => {
              st.burnt = null;
              st.griddle.patties = [];
            }));
            continue;
          }
          if (st.cooking) {
            c.pose = 'work';
            st.cooking.t += dt;
            st.griddle.patties = [{ c: Math.min(1, st.cooking.t / COOK) }];
            if (st.cooking.t >= COOK && st.tray.items.length < 3) {
              st.ready.push(st.cooking.tk.n!);
              st.tray.items = [...st.tray.items, 'burger'];
              st.cooking = null;
              st.griddle.patties = [];
              c.pose = undefined;
              w.puff('steam', P(st.gx + 0.5, 3.8), 1.1, 2);
            }
            st.idleT = 0;
            continue;
          }
          c.pose = undefined;
          if (BOARDED && w.t - st.lastTap > TAP_EVERY) {
            tapTrip(st);
            continue;
          }
          if (st.queue.length && st.tray.items.length < 3) {
            st.cooking = { tk: st.queue.shift()!, t: 0 };
            st.idleT = 0;
            continue;
          }
          st.idleT += dt;
          if (st.idleT > 5 && !c.bubble && w.chance(dt * 0.4)) c.think('🥱', 1.6);
          if (st.idleT > 6 && !listed(st)) {
            w.narrate(
              'idle-new',
              L(`${c.data.first} está pronto na Chapa ${st.i + 1} há ${Math.round(st.idleT)} s sem receber nenhum pedido, enquanto a fila cresce nas outras chapas.`, `${c.data.first} has been ready at Griddle ${st.i + 1} for ${Math.round(st.idleT)} s without a single order, while the other griddles’ lines grow.`),
              L('Capacidade desperdiçada: a instância está de pé, mas ninguém a descobre, porque não está na lista que o roteador consulta.', 'Wasted capacity: the instance is up, but nobody discovers it because it isn’t on the list the router reads.'),
              'warn',
              16,
            );
          }
        }

        // pickups
        for (const st of stations) {
          const c = st.pickup.frontReady();
          if (c) {
            const k = st.ready.indexOf(c.data.n);
            if (k >= 0) {
              st.ready.splice(k, 1);
              st.tray.items = st.tray.items.slice(1);
              st.pickup.leave(c);
              c.hold('bag');
              c.badge = undefined;
              c.mood = c.mood === 'angry' ? 'ok' : 'happy';
              served++;
              s.out(c, [P(c.x, 5.6)]);
            }
          }
          for (const m of [...st.pickup.members]) if (patience(w, m, 26, dt) && m.data.waited > 42) quit(m, st.pickup, st);
        }
        for (const m of [...orderLine.members]) if (m !== xc && patience(w, m, 20, dt) && m.data.waited > 32) quit(m, orderLine, null);

        // the board itself
        if (pins) {
          pins.pins = stations.map((st) => st.card).concat(stations.map((st) => st.card && w.t - st.lastTap < 8));
          pins.hi = stations.flatMap((st) => (w.t - st.flash < 0.7 ? [st.i, st.i + 5] : xp === 'look' && st.card ? [st.i] : []));
        }

        const stuck = stations.reduce((n, st) => n + (present(st) ? 0 : st.queue.length), 0);
        const idle = stations.filter((st) => present(st) && !st.cooking && !st.queue.length && st.idleT > 2).length;
        w.stat('served', L('Lanches entregues', 'Burgers handed out'), served, 'good');
        w.stat('stuck', L('Pedidos em chapa vazia', 'Orders on an empty griddle'), stuck, stuck ? 'bad' : undefined);
        w.stat('idle', L('Chapeiros sem pedido', 'Cooks with no orders'), idle, idle ? 'warn' : undefined);
        w.stat('board', BOARDED ? L('Cartões no quadro', 'Cards on the board') : L('Chapas na tábua', 'Griddles on the plank'), stations.filter(listed).length);
        w.stat('wait', L('Espera no balcão (s)', 'Wait at the pass (s)'), waitN ? (waitSum / waitN).toFixed(1) : '—');
        w.stat('gave', L('Desistiram', 'Gave up'), gaveUp, gaveUp ? 'bad' : undefined);
      },
    };
  },
};

// ------------------------------------------------------------------ Service mesh: pass helpers
const ST_NAMES = [L('Chapa', 'Griddle'), L('Fritadeira', 'Fryer'), L('Montagem', 'Assembly'), L('Embalagem', 'Packing'), L('Balcão', 'Counter')];
const ST_SHORT = [L('chapa', 'grill'), L('frita', 'fry'), L('monta', 'build'), L('emba', 'pack'), L('balcão', 'desk')];
const RULES = [
  { color: COLORS.mustard, name: L('amarela', 'yellow'), wait: 3, knocks: 2 },
  { color: COLORS.lettuce, name: L('verde', 'green'), wait: 1.5, knocks: 3 },
];

export const ajudantesDePassagem: ScenarioDef = {
  id: 'ajudantes-de-passagem',
  group: 'porta',
  icon: '🦺',
  title: L('Os ajudantes de passagem entre as bancadas', 'The pass helpers between the stations'),
  simulators: [],
  concepts: ['Service Mesh', 'Sidecar proxy', 'mTLS', 'Retries e timeouts', 'Control plane', 'Observabilidade / tracing', 'Fallback'],
  size: { w: 16, h: 12 },
  modes: [
    {
      id: 'cada-um-por-si',
      label: L('Cada um por si', 'Every cook for himself'),
      kitchen: L(
        'Cada cozinheiro leva o próprio prato até a bancada seguinte, do seu jeito: o Beto pula a fritura quando ela está cheia, o Caio larga o prato na bancada do canto se a Rosa está ocupada, a Rosa espera no balcão até o cliente pegar, a Lu nunca anota nada no caderno e ninguém bate duas vezes na porta da fritadeira.',
        'Each cook carries his own plate to the next station, his own way: Beto skips the fryer when it’s busy, Caio dumps the plate on the corner bench if Rosa is busy, Rosa waits at the counter until the customer picks up, Lu never writes anything in the logbook, and nobody knocks twice on the fryer.',
      ),
      system: L(
        'Sem service mesh: cada serviço implementa sozinho a chamada ao próximo — verificação de identidade, retries, timeouts e telemetria. Cada time faz de um jeito, mudar uma regra exige convencer serviço por serviço, e as falhas ficam invisíveis.',
        'No service mesh: every service implements its own calls to the next one — identity checks, retries, timeouts and telemetry. Each team does it differently, changing a rule means convincing service after service, and failures stay invisible.',
      ),
    },
    {
      id: 'ajudantes',
      label: L('Ajudantes de passagem', 'Pass helpers'),
      kitchen: L(
        'Cada bancada ganhou um ajudante de colete verde-água e braçadeira. O cozinheiro só cozinha; o ajudante leva o prato, confere a braçadeira de quem recebe, anota a hora no caderno de passagem, bate de novo se ninguém responde e segue as Regras da Casa que a gerente escreve no quadro.',
        'Each station got a helper in a teal vest and armband. The cook only cooks; the helper carries the plate, checks the receiver’s armband, writes the time in the pass logbook, knocks again if nobody answers, and follows the House Rules the manager writes on the board.',
      ),
      system: L(
        'Service mesh: um sidecar proxy ao lado de cada serviço cuida da comunicação. mTLS confere a identidade dos dois lados, retries e timeouts seguem a política central do control plane e cada chamada gera telemetria uniforme. Mudou a política? Todos os sidecars obedecem de uma vez, sem mexer no código dos serviços.',
        'Service mesh: a sidecar proxy next to each service handles communication. mTLS verifies both sides’ identity, retries and timeouts follow the control plane’s central policy, and every call emits uniform telemetry. Policy changed? Every sidecar obeys at once, without touching service code.',
      ),
    },
  ],
  actions: [
    { id: 'rule', icon: '📋', label: L('Gerente Muda a Regra da Casa', 'Manager Changes the House Rule') },
    { id: 'fryer', icon: '🍟', label: L('Fritadeira Para de Responder', 'Fryer Stops Answering') },
  ],
  build(w, mode) {
    const MESH = mode === 'ajudantes';
    const T = [2.4, 1.8, 1.8, 1.2];
    const s = shop(w, { doorX: 8, floor: 'tile' });

    // --- back line: griddle · fryer · (gap) · assembly · packing
    counterRow(w, 3, 1, 2, 'x', 'steel');
    counterRow(w, 6, 1, 1, 'x', 'steel');
    counterRow(w, 9, 1, 6, 'x', 'steel');
    const griddle = w.add<Prop>({ kind: 'griddle', x: 2, y: 1, w: 1, d: 1, slots: 1, patties: [] });
    const fryer = w.add<Prop>({ kind: 'fryer', x: 5, y: 1, busy: false, cold: false });
    const cutting = w.add<Prop>({ kind: 'board', x: 10, y: 1, z: 0.9, busy: false });
    w.add({ kind: 'crate', x: 13, y: 1, z: 0.9, label: L('Sacos', 'Bags'), color: '#c9a46a', s: 0.55 });
    const rail = w.add<Prop>({ kind: 'rail', x: 2, y: 1.02, z: 1.6, w: 1, max: 5, tickets: [] });
    const bell = w.add<Prop>({ kind: 'bell', x: 4.6, y: 1.35, w: 0.4, d: 0.4, z: 0.9, ring: -9 });
    const tray = (x: number) => w.add<Prop>({ kind: 'tray', x, y: 1, z: 0.9, items: [] });
    const inTray: (Prop | null)[] = [null, tray(3.85), tray(9), tray(12)];
    const outTray = [tray(3), tray(6), tray(11), tray(14)];
    wallSign(w, 2.1, 1, 1.95, 1.8, ST_NAMES[0], { h: 0.26, size: 7, color: COLORS.black, ink: '#f4f1ea', hang: false });
    wallSign(w, 4.1, 1, 1.95, 2.6, ST_NAMES[1], { h: 0.26, size: 7, color: COLORS.black, ink: '#f4f1ea', hang: false });
    wallSign(w, 9.2, 1, 1.95, 2.6, ST_NAMES[2], { h: 0.26, size: 7, color: COLORS.black, ink: '#f4f1ea', hang: false });
    wallSign(w, 12.1, 1, 1.95, 2.7, ST_NAMES[3], { h: 0.26, size: 7, color: COLORS.black, ink: '#f4f1ea', hang: false });
    const SHEET = 3;
    w.add<Prop>({ kind: 'sign', x: 6.9, y: 1, z: 2.33 - SHEET * 0.2 - 0.05, len: 2.2, h: SHEET * 0.2 + 0.05, text: BLANK, color: '#fbf9f1', hang: false });
    const sheet = Array.from({ length: SHEET }, (_, k) => wallText(w, 6.9, 1, 2.33 - (k + 1) * 0.2, 2.2, BLANK, { h: 0.2, ink: '#333', size: 5.8 }));
    let logLines: L[] = [];

    // --- the gap: house-rules board (helpers) or the corner bench (everyone for himself)
    let ruleIx = 0;
    let version = 0;
    const chalk = MESH ? chalkBoard(w, 7, 1, 0.8, 2, 0.9, 2) : null;
    const writeRules = () => {
      if (!chalk) return;
      const r = RULES[ruleIx];
      chalk.write([{ t: L(`Braçadeira: ${r.name.pt}`, `Armband: ${r.name.en}`), c: r.color }, { t: L(`Sem resposta: ${secs(r.wait).pt} s · ${r.knocks}×`, `No answer: ${secs(r.wait).en} s · ${r.knocks}×`) }]);
    };
    if (chalk) {
      chalk.title.text = L('Regras da Casa', 'House Rules');
      writeRules();
    }
    let bench: Prop | null = null;
    if (!MESH) {
      counterRow(w, 7, 1, 2, 'x', 'wood');
      bench = w.add<Prop>({ kind: 'tray', x: 7.5, y: 1, z: 0.9, items: [], color: COLORS.brown });
      wallSign(w, 7, 1, 1.2, 2, L('Bancada do canto', 'Corner bench'), { h: 0.26, size: 7, color: '#b57b48', ink: '#fff6e0', hang: false });
    }

    // --- front counter
    counterRow(w, 2, 5, 13, 'x', 'red');
    w.add({ kind: 'register', x: 2, y: 5, z: 0.9 });
    const pickupTray = w.add<Prop>({ kind: 'tray', x: 13, y: 5, z: 0.9, items: [] });
    wallSign(w, 12.6, 5, 1.55, 1.8, L('Retirada', 'Pick-up'), { h: 0.3, color: COLORS.red, ink: '#fff4dc', size: 7, hang: true });
    const cashier = staff(w, 'cashier', P(2.5, 4.4));
    cashier.data.name = L('Caixa', 'Cashier');
    w.add({ kind: 'plant', x: 14.2, y: 7.6 });

    // --- crew
    const posts = [P(2.5, 2.45), P(5.5, 2.45), P(10.5, 2.45), P(13.5, 2.45)];
    const inSpot = (k: number) => (k === 4 ? P(13.5, 4.35) : P([3.2, 4.9, 9.5, 12.5][k], 3.35));
    const homes = [P(3.2, 3.35), P(5.9, 3.35), P(10.4, 3.35), P(13.5, 3.35)];
    interface Order {
      n: number;
      tk: Ticket;
      t0: number;
      fries: boolean;
      where: number;
      since: number;
      cust: Actor | null;
    }
    interface St {
      k: number;
      cook: Actor;
      inQ: Order[];
      outQ: Order[];
      cur: Order | null;
      curT: number;
      down: boolean;
    }
    const sts: St[] = (
      [
        ['Beto', 'cook'],
        ['Lu', 'fryer'],
        ['Caio', 'cook'],
        ['Rosa', 'cook'],
      ] as const
    ).map(([name, role], k) => {
      const c = staff(w, role, posts[k]);
      c.data.first = name;
      c.data.name = L(`${name}, ${ST_NAMES[k].pt.toLowerCase()}`, `${name}, ${ST_NAMES[k].en.toLowerCase()}`);
      c.face(P(posts[k].x, 1));
      return { k, cook: c, inQ: [], outQ: [], cur: null, curT: 0, down: false };
    });
    const heard = [-1, -1, -1, -1];
    const helpers: Actor[] = MESH
      ? homes.map((h, k) => {
          const a = w.spawn('helper', { ...staffLook('runner', w), shirt: COLORS.teal, hatColor: COLORS.teal }, h, 3.4);
          a.badge = RULES[0].color;
          a.data.name = L(`Ajudante da ${ST_NAMES[k].pt} (braçadeira = regra da casa)`, `${ST_NAMES[k].en} helper (armband = house rule)`);
          a.face(P(h.x, 1));
          return a;
        })
      : [];
    const MGR_HOME = P(8, 2.55);
    const mgr = staff(w, 'manager', MGR_HOME);
    mgr.data.name = L('Gerente Marta', 'Marta the manager');

    const regLine = new Line([P(2.5, 6.45), P(2.5, 8.2), P(3.8, 8.6)], 0.62);
    const orders: Order[] = [];
    const pickup: Order[] = [];
    const benchQ: Order[] = [];
    const waiting: Actor[] = [];
    let n = 0;
    let served = 0;
    let noFries = 0;
    let gaveUp = 0;
    let abandoned = 0;
    let unlogged = 0;
    let logged = 0;
    let reknocks = 0;
    let waitSum = 0;
    let waitN = 0;
    let downUntil = 0;

    const log = (pt: string, en: string) => {
      logLines = [...logLines, L(pt, en)].slice(-SHEET);
      sheet.forEach((p, k) => (p.text = logLines[k] ?? BLANK));
      logged++;
    };
    const dropOrder = (o: Order) => {
      const i = orders.indexOf(o);
      if (i >= 0) orders.splice(i, 1);
    };

    const place = (o: Order, from: number, to: number, A: Actor, t0: number, knocks: number) => {
      A.drop();
      o.where = to;
      o.since = w.t;
      if (to === 4) {
        if (o.cust && !o.cust.gone) pickup.push(o);
        else dropOrder(o);
      } else sts[to].inQ.push(o);
      const dt = secs(w.t - t0);
      if (MESH) {
        log(`#${o.n} ${ST_SHORT[from].pt}→${ST_SHORT[to].pt} ${dt.pt}${knocks > 1 ? ` ×${knocks}` : ''}`, `#${o.n} ${ST_SHORT[from].en}→${ST_SHORT[to].en} ${dt.en}${knocks > 1 ? ` ×${knocks}` : ''}`);
      } else if (from === 0) log(`#${o.n} foi`, `#${o.n} sent`);
      else if (from === 2) log(`montei ${o.n}`, `built ${o.n}`);
      else if (from === 3) log(`${o.n} ✓`, `${o.n} ✓`);
      else unlogged++;
    };

    const knock = (A: Actor) => {
      bell.ring = w.t;
      A.say(L('Toc, toc! Fritadeira?', 'Knock knock! Fryer?'), 0.9);
    };

    const deliver = (A: Actor, from: number, o: Order, to: number) => {
      const t0 = w.t;
      const back = MESH ? homes[from] : posts[from];
      const R = to < 4 ? sts[to] : null;
      const RH = MESH && to < 4 ? helpers[to] : null;
      const careful = MESH || heard[from] === version;
      const waitFor = MESH ? RULES[ruleIx].wait : careful ? 3 : 0.8;
      const maxKnocks = MESH ? RULES[ruleIx].knocks : careful ? 2 : 1;
      let waited = 0;
      let knocks = 0;
      A.pose = undefined;
      A.hold(to === 4 ? 'bag' : 'plate', o.tk.color, `${o.n}`);
      A.data.away = true;
      const home = () => [go(back), run(() => (A.data.away = false))];
      A.now(
        go(inSpot(to)),
        until((dt) => {
          if (!R) return true;
          if (R.down) {
            waited += dt;
            if (knocks === 0 || waited >= waitFor) {
              if (knocks >= maxKnocks) {
                if (!careful) {
                  A.say(L('Ninguém? Deixo aqui mesmo.', 'Nobody? I’ll just leave it here.'), 1.6);
                  return true;
                }
                o.fries = false;
                if (MESH) {
                  log(`#${o.n} frita ×${knocks} → monta`, `#${o.n} fry ×${knocks} → build`);
                  w.narrate(
                    'fallback',
                    L(`A fritadeira não respondeu a ${knocks} batidas. O ajudante seguiu a regra da casa: anotou no caderno e levou o #${o.n} direto para a montagem, sem batata, em vez de deixar o prato parado.`, `The fryer didn’t answer ${knocks} knocks. The helper followed the house rule: noted it in the logbook and took #${o.n} straight to assembly, without fries, instead of leaving the plate stuck.`),
                    L('Retries limitados com timeout e fallback definidos na política do mesh: o serviço degrada (sem batata), mas não trava, e a falha fica registrada na telemetria.', 'Bounded retries with timeout and a fallback defined by mesh policy: the service degrades (no fries) but doesn’t hang, and the failure is recorded in telemetry.'),
                    'warn',
                    10,
                  );
                }
                deliver(A, from, o, 2);
                return false;
              }
              if (knocks > 0) reknocks++;
              knock(A);
              knocks++;
              waited = 0;
            }
            return false;
          }
          if (!MESH && to === 3 && (sts[3].cook.data.away || sts[3].cur)) {
            if (!careful) {
              abandoned++;
              o.where = -1;
              o.since = w.t;
              benchQ.push(o);
              A.drop();
              A.say(L('A Rosa está ocupada… deixo na bancada.', 'Rosa’s busy… I’ll leave it on the bench.'), 1.8);
              w.narrate(
                'bench',
                L(`O Caio chegou na embalagem, a Rosa estava ocupada, e ele largou o #${o.n} na bancada do canto. Ninguém foi avisado.`, `Caio reached packing, Rosa was busy, and he dumped #${o.n} on the corner bench. Nobody was told.`),
                L('Chamada sem retry nem confirmação de entrega: o pedido se perde silenciosamente quando o destino está ocupado.', 'A call with no retry and no delivery confirmation: the request is silently lost when the target is busy.'),
                'bad',
                10,
              );
              A.now(...home());
              return false;
            }
            waited += dt;
            return waited > 3;
          }
          return !RH || (!RH.data.down && Math.hypot(RH.x - homes[to].x, RH.y - homes[to].y) < 1.6);
        }),
        ...(RH
          ? [
              run(() => {
                A.face(RH.pos);
                if (!RH.busy) {
                  RH.face(A.pos);
                  RH.now(wait(0.5, 'hand'));
                }
                if (w.chance(0.25)) A.think('🤝', 0.6);
              }),
              wait(0.5, 'hand'),
            ]
          : []),
        run(() => place(o, from, to, A, t0, knocks)),
        ...(to === 4 ? [run(() => A.say(L(`Número ${o.n}!`, `Number ${o.n}!`), 1)), wait(0.9, 'talk')] : []),
        ...(to === 4 && !MESH ? [until((dt) => !pickup.includes(o) || (waited += dt) > 4)] : []),
        ...home(),
      );
    };

    // --- customers
    const spawn = () => {
      if (regLine.length >= 8) return;
      const c = s.customer();
      c.then(go(s.door, s.inside), run(() => regLine.join(c)));
    };
    let cc: Actor | null = null;
    let cT = 0;

    const take = (c: Actor, o: Order) => {
      const i = pickup.indexOf(o);
      if (i >= 0) pickup.splice(i, 1);
      dropOrder(o);
      const k = waiting.indexOf(c);
      if (k >= 0) waiting.splice(k, 1);
      c.hold('bag');
      c.badge = undefined;
      served++;
      waitSum += w.t - o.t0;
      waitN++;
      if (!o.fries) {
        noFries++;
        c.mood = 'angry';
        c.say(L('Cadê a minha batata?!', 'Where are my fries?!'), 1.8);
        w.narrate(
          'nofries',
          L(`O cliente do #${o.n} abriu o saco e não achou batata.`, `The #${o.n} customer opened the bag and found no fries.`),
          MESH
            ? L('Resposta degradada pelo fallback: pior que a completa, melhor que nenhuma — e o caderno explica o porquê.', 'Response degraded by the fallback: worse than a full one, better than none — and the logbook explains why.')
            : L('Um serviço pulou uma dependência por conta própria; sem telemetria comum, ninguém descobre em qual etapa o pedido mudou.', 'One service skipped a dependency on its own; with no shared telemetry, nobody can tell at which hop the order changed.'),
          'bad',
          12,
        );
      } else if (c.mood !== 'angry') c.mood = 'happy';
      s.out(c, [P(c.x, 7)]);
    };

    // --- actions
    const changeRule = () => {
      if (mgr.busy) return;
      ruleIx ^= 1;
      version++;
      const r = RULES[ruleIx];
      if (MESH) {
        mgr.now(
          go(P(8, 2.1)),
          run(() => mgr.face(P(8, 1))),
          wait(1, 'work'),
          run(() => {
            writeRules();
            w.puff('chalk', P(8, 1.3), 1.4, 8);
            for (const h of helpers) {
              h.badge = r.color;
              h.think('👌', 1.2);
            }
            mgr.say(L(`Nova regra: braçadeira ${r.name.pt}, ${r.knocks} batidas.`, `New rule: ${r.name.en} armband, ${r.knocks} knocks.`), 2);
            w.narrate(
              'rule',
              L(`A gerente apagou o quadro e escreveu: braçadeira ${r.name.pt}, esperar ${secs(r.wait).pt} s, bater até ${r.knocks}×. No mesmo instante os 4 ajudantes trocaram a braçadeira — nenhum cozinheiro precisou parar.`, `The manager wiped the board and wrote: ${r.name.en} armband, wait ${secs(r.wait).en} s, knock up to ${r.knocks}×. At that same moment all 4 helpers switched armbands — no cook had to stop.`),
              L('Control plane: a política (certificados, retries, timeouts) é alterada num lugar só e propagada para todos os sidecars, sem deploy dos serviços.', 'Control plane: policy (certificates, retries, timeouts) is changed in one place and pushed to every sidecar, with no service redeploy.'),
              'good',
              3,
            );
          }),
          go(MGR_HOME),
        );
        return;
      }
      mgr.say(L('Regra nova! Vou passar de bancada em bancada.', 'New rule! I’ll go station by station.'), 1.8);
      let told = 0;
      sts.forEach((st, k) => {
        let stood = 0;
        mgr.then(
          go(P(posts[k].x, 3.4)),
          until((dt) => (stood += dt) > 4 || !st.cook.data.away),
          run(() => {
            mgr.face(st.cook.pos);
            const missed = st.cook.data.away || (k === 2 && w.chance(0.6));
            if (missed) {
              st.cook.think('❓', 1.4);
              mgr.say(L(`${st.cook.data.first}? Ah, deixa…`, `${st.cook.data.first}? Oh, never mind…`), 1.2);
            } else {
              heard[k] = version;
              told++;
              mgr.say(L('Sem resposta, espera 3 s e bate de novo. E nada de largar prato!', 'No answer? Wait 3 s and knock again. And no dumping plates!'), 1.4);
              st.cook.say(L('Entendi!', 'Got it!'), 1);
            }
          }),
          wait(1.1, 'talk'),
        );
      });
      mgr.then(
        run(() => {
          const missing = sts.filter((st) => heard[st.k] !== version).map((st) => st.cook.data.first as string);
          const list = (and: string) => (missing.length > 1 ? `${missing.slice(0, -1).join(', ')} ${and} ${missing[missing.length - 1]}` : (missing[0] ?? ''));
          const many = missing.length > 1;
          w.narrate(
            'rule',
            missing.length
              ? L(`A gerente passou nas 4 bancadas, mas só ${told} ouviram a regra nova. ${list('e')} ${many ? 'continuam' : 'continua'} no jeito antigo.`, `The manager visited all 4 stations, but only ${told} heard the new rule. ${list('and')} ${many ? 'keep' : 'keeps'} the old habits.`)
              : L('A gerente passou nas 4 bancadas e, desta vez, todos ouviram a regra nova. Levou um tempão.', 'The manager visited all 4 stations and, this time, everyone heard the new rule. It took ages.'),
            L('Sem plano de controle, cada serviço precisa ser alterado e reimplantado; a mudança chega aos poucos e alguns ficam para trás.', 'Without a control plane, every service must be changed and redeployed; the change rolls out slowly and some are left behind.'),
            missing.length ? 'warn' : 'info',
            3,
          );
        }),
        go(MGR_HOME),
      );
    };

    const breakFryer = () => {
      const st = sts[1];
      if (st.down) return;
      st.down = true;
      downUntil = w.t + 16;
      fryer.cold = true;
      st.cook.say(L('Pifou! Vou consertar.', 'It died! I’ll fix it.'), 1.8);
      if (MESH) {
        helpers[1].data.down = true;
        helpers[1].say(L('Vou ajudar a Lu.', 'I’ll help Lu.'), 1.4);
        helpers[1].now(go(P(5.5, 3.05)));
      }
      w.puff('smoke', P(5.5, 1.5), 1, 4);
      w.narrate(
        'fryer',
        L('A fritadeira apagou e a Lu está agachada tentando consertar. Quem bater na porta dela agora não vai ter resposta por um bom tempo.', 'The fryer died and Lu is crouched down fixing it. Anyone knocking on her station now won’t get an answer for quite a while.'),
        L('Um serviço da cadeia parou de responder: o que acontece agora depende de como cada chamador lida com timeouts e retries.', 'A service in the chain stopped answering: what happens next depends on how each caller handles timeouts and retries.'),
        'bad',
        3,
      );
    };

    w.narrate(
      'intro',
      MESH
        ? L('Cada bancada tem seu ajudante de braçadeira amarela. Os cozinheiros só cozinham; todo prato que passa de uma bancada para outra vai pela mão de um ajudante e ganha uma linha no caderno.', 'Each station has its helper with a yellow armband. Cooks only cook; every plate moving between stations goes by a helper’s hand and gets a line in the logbook.')
        : L('Beto, Lu, Caio e Rosa cozinham e também levam os próprios pratos para a bancada seguinte, cada um com o seu costume.', 'Beto, Lu, Caio and Rosa cook and also carry their own plates to the next station, each with their own habits.'),
      MESH
        ? L('Cada ajudante é um sidecar proxy: fica ao lado do serviço e faz toda a comunicação por ele.', 'Each helper is a sidecar proxy: it sits next to the service and handles all its communication.')
        : L('Cada serviço fala direto com o próximo, com a sua própria biblioteca de cliente e os seus próprios defeitos.', 'Each service talks straight to the next one, with its own client library and its own quirks.'),
    );

    return {
      act(id) {
        if (id === 'rule') changeRule();
        if (id === 'fryer') breakFryer();
      },
      tick(dt) {
        for (let k = w.arrivals(dt, 0.9); k > 0; k--) spawn();

        // cashier
        if (cc && cc.gone) cc = null;
        if (!cc) {
          const c = regLine.frontReady();
          if (c) {
            cc = c;
            cT = 0.9;
            c.pose = 'talk';
            c.say(w.pick(ORDERS), 1.1);
            cashier.pose = 'work';
          }
        } else if ((cT -= dt) <= 0) {
          const c = cc;
          cc = null;
          cashier.pose = undefined;
          const o: Order = { n: ++n, tk: { n, color: GROUP[n % GROUP.length] }, t0: w.t, fries: true, where: 0, since: w.t, cust: c };
          orders.push(o);
          sts[0].inQ.push(o);
          regLine.leave(c);
          c.pose = undefined;
          c.badge = o.tk.color;
          c.data.o = o;
          c.data.waited = 0;
          waiting.push(c);
          c.now(go(P(c.x, 7.2), P(w.between(6.2, 12.2), w.between(6.7, 8.1))));
        }

        // fryer repair
        const fs = sts[1];
        if (fs.down && w.t >= downUntil) {
          fs.down = false;
          fryer.cold = false;
          fs.cook.say(L('Voltou a fritar!', 'Frying again!'), 1.6);
          if (MESH) {
            helpers[1].data.down = false;
            helpers[1].now(go(homes[1]));
          }
          w.narrate(
            'fryer-back',
            L(`A Lu consertou a fritadeira. ${fs.inQ.length ? `${fs.inQ.length === 1 ? 'Havia 1 prato esperando' : `Havia ${fs.inQ.length} pratos esperando`} na bandeja dela.` : 'Nenhum prato ficou esquecido na bandeja dela.'}`, `Lu fixed the fryer. ${fs.inQ.length ? `${fs.inQ.length === 1 ? '1 plate was' : `${fs.inQ.length} plates were`} waiting on her tray.` : 'No plate was left forgotten on her tray.'}`),
            L('O serviço voltou; o que ficou na fila dele sem timeout esperou o tempo todo da falha.', 'The service is back; whatever sat in its queue with no timeout waited out the whole outage.'),
            'info',
            3,
          );
        }

        // stations
        for (const st of sts) {
          const c = st.cook;
          if (st.down) {
            if (!c.busy) {
              c.pose = 'work';
              c.face(P(5.5, 1));
            }
            continue;
          }
          if (c.busy) continue;
          if (st.cur) {
            c.pose = 'work';
            st.curT += dt;
            if (st.curT >= T[st.k]) {
              st.outQ.push(st.cur);
              st.cur = null;
              c.pose = undefined;
            }
            continue;
          }
          c.pose = undefined;
          if (!MESH && st.outQ.length) {
            const o = st.outQ.shift()!;
            let to = st.k + 1;
            const fryerBusy = !!sts[1].cur || sts[1].inQ.length > 0 || sts[1].down;
            if (st.k === 0 && heard[0] !== version && fryerBusy && w.chance(0.6)) {
              to = 2;
              o.fries = false;
              c.say(L('Batata? Dá para pular hoje.', 'Fries? Let’s skip them today.'), 1.4);
              w.narrate(
                'skip',
                L(`O Beto achou a fritadeira cheia e levou o #${o.n} direto para a montagem. Ninguém mais sabe que esse pedido não tem batata.`, `Beto found the fryer busy and took #${o.n} straight to assembly. Nobody else knows this order has no fries.`),
                L('Cada cliente HTTP decide sozinho o que fazer quando a dependência está lenta; o comportamento muda de serviço para serviço.', 'Each HTTP client decides on its own what to do when a dependency is slow; behaviour varies service by service.'),
                'warn',
                16,
              );
            }
            deliver(c, st.k, o, to);
            continue;
          }
          if (st.inQ.length && st.outQ.length < 3) {
            st.cur = st.inQ.shift()!;
            st.curT = 0;
          }
        }
        if (MESH) {
          helpers.forEach((h, k) => {
            if (h.busy || h.data.down || !sts[k].outQ.length) return;
            deliver(h, k, sts[k].outQ.shift()!, k + 1);
          });
        }

        // the manager: logbook in one mode, rescuing the bench in the other
        w.every('watch', 7, () => {
          const old = orders.filter((o) => o.where < 4).sort((a, b) => a.t0 - b.t0)[0];
          if (!old || w.t - old.t0 < 20 || mgr.busy) return;
          const age = Math.round(w.t - old.t0);
          const at = old.where < 0 ? L('na bancada do canto', 'on the corner bench') : L(`na ${ST_NAMES[old.where].pt.toLowerCase()}`, `at ${ST_NAMES[old.where].en.toLowerCase()}`);
          mgr.now(go(P(8, 2.1)), run(() => mgr.face(P(8, 1))), wait(0.9, 'count'), go(MGR_HOME));
          if (MESH) {
            w.narrate(
              'trace',
              L(`A gerente leu o caderno de passagem: o #${old.n} entrou há ${age} s e a última linha mostra que está ${at.pt}. Ela já sabe onde agir.`, `The manager read the pass logbook: #${old.n} came in ${age} s ago and the last line shows it is ${at.en}. She knows exactly where to act.`),
              L('Observabilidade: como todo salto passa por um sidecar, cada chamada gera a mesma telemetria e o caminho do pedido (trace) pode ser reconstruído.', 'Observability: since every hop goes through a sidecar, every call emits the same telemetry and the request path (trace) can be rebuilt.'),
              'info',
              14,
            );
          } else {
            w.narrate(
              'blind',
              L(`A gerente procura o #${old.n} (há ${age} s na casa) no caderno: cada um anota de um jeito, a Lu nunca anota, e ninguém sabe dizer onde ele parou.`, `The manager looks for #${old.n} (${age} s in the house) in the logbook: everyone writes differently, Lu never writes, and nobody can say where it stopped.`),
              L('Sem telemetria uniforme não há trace: cada serviço loga num formato e alguns não logam nada.', 'Without uniform telemetry there is no trace: each service logs in its own format and some log nothing.'),
              'warn',
              14,
            );
          }
        });
        if (!MESH && benchQ.length && !mgr.busy) {
          w.every('rescue', 12, () => {
            if (mgr.busy || !benchQ.length) return;
            const got = benchQ.splice(0);
            mgr.now(
              go(P(8, 2.15)),
              wait(0.6, 'work'),
              run(() => mgr.hold('plate', got[0].tk.color, `${got.length}`)),
              go(inSpot(3)),
              run(() => {
                mgr.drop();
                for (const o of got) {
                  o.where = 3;
                  o.since = w.t;
                  sts[3].inQ.push(o);
                }
                mgr.say(L('Quem largou isto na bancada?!', 'Who left these on the bench?!'), 1.8);
              }),
              go(MGR_HOME),
            );
          });
        }

        // customers waiting for their bag
        for (const c of [...waiting]) {
          const o: Order = c.data.o;
          if (c.data.going) continue;
          if (pickup.includes(o)) {
            c.data.going = true;
            c.now(go(P(13.5 + w.between(-0.35, 0.35), 6.45)), wait(0.3), run(() => take(c, o)));
            continue;
          }
          if (patience(w, c, 30, dt) && c.data.waited > 50) {
            waiting.splice(waiting.indexOf(c), 1);
            o.cust = null;
            gaveUp++;
            c.say(L('Cadê o meu lanche? Desisto.', 'Where’s my burger? I give up.'), 1.8);
            s.out(c, [P(c.x, 7.4)]);
          }
        }
        for (const m of [...regLine.members]) {
          if (m !== cc && patience(w, m, 22, dt) && m.data.waited > 36) {
            regLine.leave(m);
            gaveUp++;
            s.out(m);
          }
        }
        for (const o of [...pickup]) {
          if (!o.cust || o.cust.gone) {
            pickup.splice(pickup.indexOf(o), 1);
            dropOrder(o);
          }
        }

        // props
        rail.tickets = sts[0].inQ.slice(0, 5).map((o) => o.tk);
        griddle.patties = sts[0].cur ? [{ c: Math.min(1, sts[0].curT / T[0]) }] : [];
        fryer.busy = !!sts[1].cur && !sts[1].down;
        cutting.busy = !!sts[2].cur;
        const look: CarryKind[] = ['burger', 'fries', 'burger', 'bag'];
        sts.forEach((st, k) => {
          outTray[k].items = st.outQ.slice(0, 3).map(() => look[k]);
          const it = inTray[k];
          if (it) it.items = st.inQ.slice(0, 3).map(() => 'plate');
        });
        if (bench) bench.items = benchQ.slice(0, 3).map(() => 'plate');
        pickupTray.items = pickup.slice(0, 3).map(() => 'bag');

        w.stat('served', L('Lanches entregues', 'Burgers handed out'), served, 'good');
        w.stat('nofries', L('Saíram sem batata', 'Left without fries'), noFries, noFries ? 'bad' : undefined);
        if (MESH) {
          w.stat('log', L('Linhas no caderno', 'Logbook lines'), logged);
          w.stat('knocks', L('Batidas repetidas', 'Repeat knocks'), reknocks);
        } else {
          w.stat('bench', L('Pratos largados na bancada', 'Plates dumped on the bench'), abandoned, abandoned ? 'bad' : undefined);
          w.stat('unlogged', L('Passagens sem anotação', 'Hand-offs not written down'), unlogged, unlogged ? 'warn' : undefined);
        }
        w.stat('wait', L('Espera média (s)', 'Average wait (s)'), waitN ? (waitSum / waitN).toFixed(1) : '—');
        w.stat('gave', L('Desistiram', 'Gave up'), gaveUp, gaveUp ? 'bad' : undefined);
      },
    };
  },
};

// ------------------------------------------------------------------ TLS: the sealed delivery across the plaza
export const entregaLacrada: ScenarioDef = {
  id: 'entrega-lacrada',
  group: 'porta',
  icon: '🔒',
  title: L('A entrega lacrada pela praça', 'The sealed delivery across the plaza'),
  simulators: [],
  concepts: ['SSL/TLS', 'Handshake', 'Certificado digital', 'Autoridade certificadora (CA)', 'Troca de chaves', 'Criptografia simétrica de sessão', 'Man-in-the-middle'],
  size: { w: 16, h: 12 },
  modes: [
    {
      id: 'aberto',
      label: L('Sacola aberta', 'Open bag'),
      kitchen: L(
        'O entregador atravessa a praça com a sacola aberta e o bilhete do pedido por cima. O curioso do banco espia tudo e às vezes troca o bilhete; um impostor com placa de "Alvará" pode se passar pelo escritório e levar a entrega.',
        'The courier crosses the plaza with an open bag and the order note on top. The nosy man on the bench reads everything and sometimes swaps the note; an impostor with a "Licence" sign can pose as the office and take the delivery.',
      ),
      system: L(
        'Tráfego em texto puro (HTTP): qualquer um no caminho lê (sniffing), altera (adulteração) ou se passa pelo destino (man-in-the-middle). Não há como provar quem é o servidor nem detectar mudanças no conteúdo.',
        'Plain-text traffic (HTTP): anyone on the path can read it (sniffing), alter it (tampering) or pose as the destination (man-in-the-middle). There is no way to prove who the server is or to detect changes to the content.',
      ),
    },
    {
      id: 'lacrado',
      label: L('Malote com cadeado', 'Padlocked pouch'),
      kitchen: L(
        'Antes da primeira entrega do dia, o entregador vai ao escritório com seu livrinho de carimbos e confere o alvará emoldurado da Prefeitura. O escritório lhe dá um cadeado aberto; a lanchonete tranca nele a combinação do dia e só o escritório abre. Dali em diante, toda sacola vai num malote fechado com essa combinação.',
        'Before the first delivery of the day, the courier visits the office with his booklet of stamps and checks the framed City Hall licence. The office gives him an open padlock; the joint locks the day’s combination inside it and only the office can open it. From then on every bag travels in a pouch locked with that combination.',
      ),
      system: L(
        'TLS: no handshake o servidor apresenta seu certificado, assinado por uma autoridade certificadora em que o cliente já confia. Com a chave pública do servidor (o cadeado aberto) as partes combinam uma chave de sessão, e toda a conversa passa a usar criptografia simétrica rápida.',
        'TLS: during the handshake the server presents its certificate, signed by a certificate authority the client already trusts. Using the server’s public key (the open padlock) both sides agree on a session key, and the whole conversation then uses fast symmetric encryption.',
      ),
    },
  ],
  actions: [
    { id: 'impostor', icon: '🎭', label: L('Impostor com Alvará Falso', 'Impostor With a Fake Licence') },
    { id: 'nosy', icon: '👀', label: L('Curioso na Praça', 'Nosy Parker on the Plaza') },
  ],
  build(w, mode) {
    const SEALED = mode === 'lacrado';
    const DAY = COLORS.purple;
    const LEFT = P(-0.6, 10.2);
    const RIGHT = P(16.6, 10.2);
    w.add({ kind: 'ground', x: 0, y: 0, w: 16, d: 9.6, style: 'plaza' });
    w.add({ kind: 'ground', x: 0, y: 9.6, w: 16, d: 1.2, style: 'sidewalk' });
    w.add({ kind: 'ground', x: 0, y: 10.8, w: 16, d: 1.2, style: 'street' });

    // --- the burger joint
    w.add({ kind: 'room', x: 0.4, y: 0.4, w: 5, d: 4, floor: 'checker', walls: 'nw', wall: '#e9dcc3', windows: [], lights: true });
    shopSign(w, 2.9, 0.4, 2.4, L('Dinamos', 'Dinamos'));
    const griddle = w.add<Prop>({ kind: 'griddle', x: 0.9, y: 0.4, w: 1, d: 1, slots: 2, patties: [] });
    w.add({ kind: 'fryer', x: 1.9, y: 0.4, busy: true });
    counterRow(w, 2.9, 0.4, 2, 'x', 'steel');
    counterRow(w, 1.4, 2.6, 3, 'x', 'red');
    const basket = w.add<Prop>({ kind: 'basket', x: 3.4, y: 2.6, z: 0.9, items: 0, item: 'bag', color: '#b98a55' });
    const cook = staff(w, 'cook', P(1.9, 1.85));
    cook.data.name = L('Cozinheira', 'Cook');
    const packer = staff(w, 'cashier', P(3.9, 2.05));
    packer.data.name = L('Empacotador (fecha as sacolas)', 'Packer (closes the bags)');
    const HOME = P(3.9, 4.0);
    const courier = staff(w, 'moto', HOME);
    courier.data.name = L('Entregador da Dinamos', 'Dinamos courier');

    // --- the partner office
    w.add({ kind: 'room', x: 10.6, y: 0.4, w: 5, d: 4, floor: 'wood', walls: 'nw', wall: '#dfe6ee', windows: [], lights: true });
    shopSign(w, 10.9, 0.4, 2.6, L('Escritório Parceiro', 'Partner Office'));
    wallSign(w, 13.6, 0.4, 1.1, 1.5, L('Alvará ✔ Prefeitura', 'Licence ✔ City Hall'), { h: 0.45, color: '#f6efd8', ink: COLORS.navy, size: 6.5, hang: false });
    const LICENCE = P(14.35, 0.5);
    counterRow(w, 11.6, 2.2, 3, 'x', 'wood');
    const inbox = w.add<Prop>({ kind: 'basket', x: 11.6, y: 2.2, z: 0.9, items: 0, item: 'bag', color: '#8a5a33' });
    const stamp = w.add<Prop>({ kind: 'stamp', x: 14, y: 2.2, z: 0.9, n: 0, flash: -9 });
    const safe = w.add<Prop>({ kind: 'safe', x: 11, y: 0.5, open: false, locks: 0 });
    const CLERK_HOME = P(13.1, 1.75);
    const SAFE_SPOT = P(11.5, 1.75);
    const clerk = staff(w, 'host', CLERK_HOME);
    clerk.data.name = L('Atendente do Escritório Parceiro (dono do alvará e do cofre)', 'Partner office clerk (holds the licence and the safe)');
    const DESK = P(13.1, 3.65);

    // --- the plaza
    for (const [x, y] of [
      [6.4, 1.6],
      [8.4, 1.0],
      [14.4, 6.2],
    ]) w.add({ kind: 'tree', x, y });
    w.add({ kind: 'bench', x: 7, y: 7.5, w: 1.6 });
    w.add({ kind: 'bench', x: 12.4, y: 7.9, w: 1.6 });
    w.add({ kind: 'plant', x: 5.6, y: 8.6 });
    const BENCH = P(7.8, 8.25);
    const by = w.spawn('customer', { ...customerLook(w, COLORS.orange), hat: 'beanie', hatColor: COLORS.mustard }, BENCH, 2.2);
    by.data.name = L('Seu Bisbilho, o curioso do banco', 'Mr Snoop, the nosy man on the bench');
    by.face(P(7.5, 6.6));

    // --- the impostor's stall (hidden until the button)
    const fakeTable = w.add<Prop>({ kind: 'counter', x: 9.2, y: 5.0, w: 1, d: 1, h: 0.75, color: 'wood', hidden: true });
    const fakeEasel = w.add<Prop>({ kind: 'chalk', x: 8.2, y: 4.7, z: 0.9, len: 1, h: 0.6, standing: true, stale: true, lines: [], hidden: true });
    const fakeText = wallText(w, 8.2, 4.7, 1.2, 1, L('Alvará ✔', 'Licence ✔'), { h: 0.2, ink: '#f6e7a8', size: 7 });
    fakeText.up = false;
    const IMP_SPOT = P(9.7, 6.4);

    const R1 = [P(4.4, 5.2), P(6.2, 6.6)];
    const PEEK = P(7.5, 6.6);
    const FORK = P(9.0, 6.5);
    const R2 = [P(10.3, 6.6), P(12.2, 5.2), DESK];
    const BACK = [P(12.2, 5.2), P(10.3, 6.6), P(7.5, 6.6), P(6.2, 6.6), P(4.4, 5.2), HOME];

    let sess: 'none' | 'hello' | 'lock' | 'ready' = SEALED ? 'none' : 'ready';
    let delivered = 0;
    let leaks = 0;
    let swaps = 0;
    let stolen = 0;
    let blocked = 0;
    let refused = 0;
    let trips = 0;
    let perKey = 0;
    let nosyUntil = -1;
    let load: { k: number; tampered: boolean } | null = null;
    let imp: Actor | null = null;
    let impSince = 0;
    let impHits = 0;
    const complaints: { t: number; k: number }[] = [];

    // --- the bystander's peek, while the courier waits for the crowd to open up
    const peekMoment = () => {
      const nosy = w.t < nosyUntil;
      if (by.busy || !courier.carry || !(nosy || w.chance(0.5))) return;
      by.data.peeking = true;
      by.now(
        go(P(7.6, 7.3)),
        run(() => {
          by.face(courier.pos);
          by.think('👀', 0.9);
        }),
        wait(nosy ? 1.1 : 0.8, 'count'),
        run(() => {
          by.data.peeking = false;
          const box = courier.carry?.kind === 'box';
          if (box) {
            blocked++;
            if (nosy) by.say(L('Esse cadeado não abre de jeito nenhum!', 'This padlock just won’t open!'), 1.6);
            else by.think('🤷', 1);
            w.narrate(
              'peek-locked',
              sess === 'ready'
                ? L('O curioso esticou o pescoço, mas só viu um malote trancado com o cadeado do dia. Não leu o pedido nem conseguiu trocar nada.', 'The nosy man craned his neck but only saw a pouch locked with the day’s padlock. He couldn’t read the order or swap anything.')
                : L('O curioso espiou o aperto de mão: só viu um cadeado e uma caixinha trancada. Saber como o cadeado é não ajuda a abri-lo.', 'The nosy man watched the handshake: he only saw a padlock and a locked box. Knowing what the padlock looks like doesn’t help open it.'),
              L('Criptografia: quem intercepta o tráfego vê apenas bytes cifrados. A chave pública pode ser vista por todos; só a chave privada (no cofre do escritório) decifra a chave de sessão.', 'Encryption: whoever intercepts the traffic only sees ciphertext. The public key can be seen by anyone; only the private key (in the office safe) decrypts the session key.'),
              'good',
              14,
            );
          } else if (courier.carry?.kind === 'bag' && load) {
            leaks++;
            if (nosy || w.chance(0.3)) {
              load.tampered = true;
              swaps++;
              by.say(L('Hehe… troquei o bilhete.', 'Heh… swapped the note.'), 1.6);
              w.narrate(
                'swap',
                L('O curioso leu o bilhete da sacola aberta e, sem o entregador perceber, trocou por outro. O escritório vai receber um pedido que ninguém fez.', 'The nosy man read the open bag’s note and, without the courier noticing, swapped it for another. The office will receive an order nobody placed.'),
                L('Adulteração em trânsito: sem integridade (MAC/assinatura), o destino não tem como saber que a mensagem foi alterada no caminho.', 'Tampering in transit: without integrity protection (MAC/signature), the receiver can’t tell the message was altered on the way.'),
                'bad',
                10,
              );
            } else {
              by.say(L('Hum, dois X-tudo para o escritório…', 'Hmm, two deluxe burgers for the office…'), 1.4);
              w.narrate(
                'peek',
                L('O curioso do banco leu o bilhete da sacola aberta: já sabe o que o escritório pediu e quanto pagou.', 'The nosy man on the bench read the open bag’s note: he now knows what the office ordered and what it paid.'),
                L('Sniffing: em texto puro, qualquer um no caminho (Wi-Fi público, roteador, provedor) lê o conteúdo inteiro.', 'Sniffing: in plain text, anyone on the path (public Wi-Fi, router, ISP) reads the whole content.'),
                'warn',
                12,
              );
            }
          }
        }),
        go(BENCH),
        run(() => by.face(P(7.5, 6.6))),
      );
    };

    const atHome = () => {
      courier.drop();
      courier.face(P(3.4, 2.6));
    };
    const deliverAtDesk = () => {
      if (!load) return;
      const got = load;
      load = null;
      courier.drop();
      courier.face(P(13.1, 2.2));
      clerk.face(DESK);
      delivered += got.k;
      perKey += got.k;
      inbox.items = Math.min(9, (inbox.items as number) + got.k);
      stamp.n = (stamp.n as number) + got.k;
      stamp.flash = w.t;
      if (SEALED) {
        clerk.now(wait(0.6, 'work'), run(() => clerk.say(L('Combinação do dia: abriu!', 'Day’s combination: open!'), 1.2)));
        w.narrate(
          'reuse',
          L(`${got.k === 1 ? 'Mais uma sacola' : `Mais ${got.k} sacolas`} no malote com a mesma combinação de hoje. Nada de novo aperto de mão: já são ${perKey} sacolas com um só cadeado.`, `${qty(got.k, 'more bag', 'more bags')} in the pouch with today’s same combination. No new handshake: that’s ${perKey} bags on a single padlock.`),
          L('A chave de sessão é reaproveitada por toda a conexão: o custo do handshake (assimétrico, caro) é pago uma vez e o resto usa criptografia simétrica barata.', 'The session key is reused for the whole connection: the costly asymmetric handshake is paid once and everything else uses cheap symmetric encryption.'),
          'good',
          22,
        );
      } else if (got.tampered) {
        clerk.mood = 'angry';
        clerk.say(L('Vinte X-tudo?! Ninguém pediu isso!', 'Twenty deluxe burgers?! Nobody ordered that!'), 1.8);
        w.narrate(
          'tampered',
          L('O escritório abriu a sacola e achou um bilhete que não era o seu. Recebeu a entrega, mas não tem como saber o que foi mexido no caminho.', 'The office opened the bag and found a note that wasn’t theirs. It got the delivery, but has no way to know what was changed on the way.'),
          L('Sem verificação de integridade, dados alterados chegam como se fossem legítimos.', 'Without integrity checks, altered data arrives looking legitimate.'),
          'bad',
          10,
        );
      } else {
        clerk.mood = 'ok';
        clerk.say(L('Recebido, obrigado!', 'Received, thanks!'), 1);
      }
    };

    // --- impostor stop on the way
    const impostorGate = (after: () => void) => {
      if (!imp) {
        after();
        return;
      }
      const im = imp;
      courier.now(
        go(IMP_SPOT),
        run(() => {
          courier.face(im.pos);
          im.say(L('Entrega do escritório? É aqui mesmo!', 'Office delivery? Right here!'), 1.4);
          im.pose = 'point';
        }),
        wait(SEALED ? 1.0 : 0.6, SEALED ? 'count' : 'talk'),
        run(() => {
          im.pose = undefined;
          if (SEALED) {
            refused++;
            impHits++;
            courier.say(L('Esse carimbo não está no meu livrinho. Não entrego!', 'That stamp isn’t in my booklet. Not handing it over!'), 1.8);
            im.think('😒', 1.4);
            w.narrate(
              'refused',
              L('O impostor mostrou uma placa de "Alvará", mas o entregador comparou com o livrinho de carimbos da Prefeitura: não confere. Seguiu para o escritório de verdade.', 'The impostor showed a "Licence" sign, but the courier compared it with his booklet of City Hall stamps: no match. He carried on to the real office.'),
              L('Validação de certificado: o cliente só aceita certificados assinados por uma CA da sua lista de confiança. Um certificado falso (ou autoassinado) faz o handshake falhar e barra o man-in-the-middle.', 'Certificate validation: the client only accepts certificates signed by a CA in its trust store. A fake (or self-signed) certificate fails the handshake and stops the man-in-the-middle.'),
              'good',
              6,
            );
            after();
            return;
          }
          const got = load;
          load = null;
          courier.drop();
          im.hold('bag');
          impHits++;
          if (got) {
            stolen += got.k;
            complaints.push({ t: w.t + 7, k: got.k });
          }
          courier.say(L('Entregue! Até a próxima.', 'Delivered! See you next time.'), 1.2);
          w.narrate(
            'impostor',
            L('O entregador viu a placa de "Alvará" na barraquinha e entregou a sacola ali mesmo. Era um impostor — nada garantia que aquele era o escritório parceiro.', 'The courier saw the "Licence" sign on the stall and handed the bag over right there. It was an impostor — nothing proved that was the partner office.'),
            L('Man-in-the-middle: sem autenticar o servidor, o cliente fala com quem estiver no caminho e entrega os dados ao atacante.', 'Man-in-the-middle: without authenticating the server, the client talks to whoever sits on the path and hands the data to the attacker.'),
            'bad',
            6,
          );
          courier.now(go(...BACK.slice(2)), run(atHome));
        }),
      );
    };
    const legOut = (after: () => void): Step[] => [go(...R1, PEEK), run(peekMoment), until(() => !by.data.peeking), go(FORK), run(() => impostorGate(after))];

    // --- handshake (sealed mode)
    const hello = () => {
      sess = 'hello';
      trips++;
      courier.hold('book', COLORS.navy);
      courier.say(L('Primeiro, conferir o alvará do escritório.', 'First, check the office’s licence.'), 1.6);
      courier.now(
        ...legOut(() =>
          courier.now(
            go(...R2),
            run(() => {
              courier.face(LICENCE);
              courier.think('🔍', 1.1);
              clerk.pose = 'point';
              clerk.face(LICENCE);
            }),
            wait(1.1, 'count'),
            run(() => {
              clerk.pose = undefined;
              courier.say(L('Carimbo da Prefeitura: confere com o livrinho.', 'City Hall stamp: matches my booklet.'), 1.6);
              w.narrate(
                'licence',
                L('No escritório, o entregador comparou o alvará emoldurado com o livrinho de carimbos que a Prefeitura distribui. O carimbo confere: é mesmo o Escritório Parceiro.', 'At the office, the courier compared the framed licence with the booklet of stamps City Hall hands out. The stamp matches: this really is the Partner Office.'),
                L('O servidor envia seu certificado; o cliente verifica a assinatura com as CAs que já traz instaladas (trust store), além do nome e da validade.', 'The server sends its certificate; the client verifies the signature against the CAs it ships with (trust store), plus the name and expiry.'),
                'info',
                4,
              );
              clerk.now(go(SAFE_SPOT), run(() => (safe.open = true)), wait(0.6, 'work'), run(() => clerk.hold('key', DAY, '🔓')), go(CLERK_HOME), run(() => (safe.open = false)));
            }),
            until(() => !clerk.busy),
            run(() => {
              clerk.drop();
              courier.hold('key', DAY, '🔓');
              courier.say(L('Um cadeado aberto. Só vocês têm a chave dele.', 'An open padlock. Only you have its key.'), 1.6);
              w.narrate(
                'padlock',
                L('O escritório entregou um cadeado aberto. Qualquer um pode fechar esse cadeado, mas a única chave que o abre fica no cofre do escritório.', 'The office handed over an open padlock. Anyone can snap it shut, but the only key that opens it stays in the office safe.'),
                L('Chave pública: vai junto com o certificado e serve só para cifrar. A chave privada correspondente nunca sai do servidor.', 'Public key: travels with the certificate and can only encrypt. The matching private key never leaves the server.'),
                'info',
                4,
              );
            }),
            go(...BACK),
            run(lockBox),
          ),
        ),
      );
    };
    const lockBox = () => {
      sess = 'lock';
      trips++;
      courier.face(packer.pos);
      packer.face(courier.pos);
      courier.now(
        run(() => {
          packer.pose = 'work';
          packer.say(L('Combinação do dia na caixinha, cadeado deles fechado.', 'Day’s combination in the little box, their padlock shut.'), 1.6);
        }),
        wait(1.2, 'hand'),
        run(() => {
          packer.pose = undefined;
          courier.hold('box', DAY, '🔒');
          w.narrate(
            'keybox',
            L('O empacotador escreveu a combinação do dia, guardou numa caixinha e fechou com o cadeado do escritório. Agora nem o próprio entregador consegue abrir.', 'The packer wrote down the day’s combination, put it in a little box and shut it with the office’s padlock. Now not even the courier can open it.'),
            L('Troca de chaves: o cliente gera o segredo da sessão e o envia cifrado com a chave pública do servidor (no TLS 1.3, via Diffie-Hellman efêmero). Só o servidor consegue recuperá-lo.', 'Key exchange: the client creates the session secret and sends it encrypted with the server’s public key (in TLS 1.3, via ephemeral Diffie-Hellman). Only the server can recover it.'),
            'info',
            4,
          );
        }),
        ...legOut(() =>
          courier.now(
            go(...R2),
            run(() => {
              courier.drop();
              clerk.now(go(SAFE_SPOT), run(() => (safe.open = true)), wait(0.8, 'work'), run(() => (safe.open = false)), go(CLERK_HOME));
            }),
            until(() => !clerk.busy),
            run(() => {
              sess = 'ready';
              perKey = 0;
              for (const a of [courier, clerk, packer]) a.badge = DAY;
              safe.locks = 1;
              safe.lockColors = [DAY];
              clerk.say(L('Abri com a chave do cofre. Combinação anotada!', 'Opened it with the safe key. Combination noted!'), 1.6);
              w.narrate(
                'ready',
                L('Com a chave do cofre o escritório abriu a caixinha e leu a combinação. Agora a lanchonete e o escritório — e mais ninguém — conhecem o segredo do dia, marcado com a fitinha roxa.', 'With the safe key the office opened the little box and read the combination. Now the joint and the office — and nobody else — share the day’s secret, marked with the purple ribbon.'),
                L('Handshake concluído: os dois lados derivaram a mesma chave de sessão simétrica. A partir daqui cada mensagem é cifrada e autenticada com ela.', 'Handshake complete: both sides derived the same symmetric session key. From here on every message is encrypted and authenticated with it.'),
                'good',
                4,
              );
            }),
            go(...BACK),
            run(atHome),
          ),
        ),
      );
    };

    const deliveryRun = () => {
      const k = Math.min(3, basket.items as number);
      basket.items = (basket.items as number) - k;
      load = { k, tampered: false };
      packer.pose = 'hand';
      if (SEALED) courier.hold('box', DAY, `🔒${k}`);
      else courier.hold('bag', undefined, k > 1 ? `${k}` : undefined);
      courier.now(wait(0.5, 'hand'), run(() => (packer.pose = undefined)), ...legOut(() => courier.now(go(...R2), run(deliverAtDesk), wait(0.7, 'hand'), go(...BACK), run(atHome))));
    };

    // --- walkers crossing the plaza
    const walker = () => {
      if (w.count('customer') > 22) return;
      const fromL = w.chance(0.5);
      const y0 = w.between(7.0, 9.2);
      const y1 = w.between(7.0, 9.2);
      const a = w.spawn('customer', customerLook(w), fromL ? P(-0.6, y0) : P(16.6, y0), w.between(1.6, 2.2));
      a.then(go(P(fromL ? 16.6 : -0.6, y1)), run(() => (a.gone = true)));
    };

    w.narrate(
      'intro',
      SEALED
        ? L('Hoje ainda não há combinação combinada. Antes de levar a primeira sacola, o entregador vai conferir o alvará do escritório e buscar um cadeado.', 'There’s no agreed combination yet today. Before carrying the first bag, the courier will check the office’s licence and fetch a padlock.')
        : L('O entregador leva cada sacola aberta pela praça movimentada. O Seu Bisbilho está no banco de sempre, de olho em quem passa.', 'The courier carries each open bag across the busy plaza. Mr Snoop sits on his usual bench, watching whoever walks by.'),
      SEALED
        ? L('Antes de qualquer dado, o cliente abre uma conexão TLS: handshake, verificação de certificado e combinação da chave de sessão.', 'Before any data, the client opens a TLS connection: handshake, certificate check and session-key agreement.')
        : L('Conexão HTTP sem TLS: o conteúdo viaja legível e sem prova de quem está do outro lado.', 'HTTP connection without TLS: content travels readable and with no proof of who is on the other side.'),
    );

    return {
      act(id) {
        if (id === 'nosy') {
          nosyUntil = w.t + 20;
          by.say(L('Vou ver de pertinho o que passa por aqui!', 'I’m going to look closely at what goes by!'), 1.8);
          by.mood = 'happy';
        }
        if (id === 'impostor' && !imp) {
          imp = staff(w, 'host', P(16.6, 4.6));
          imp.data.name = L('Impostor com placa de alvará falsa', 'Impostor with a fake licence sign');
          imp.look = { ...imp.look, hat: 'cap', hatColor: COLORS.black, shirt: '#6d4a7a' };
          impSince = w.t;
          impHits = 0;
          fakeTable.hidden = false;
          fakeEasel.hidden = false;
          fakeText.up = true;
          imp.then(go(P(9.7, 4.55)), run(() => imp?.face(IMP_SPOT)));
          imp.say(L('Escritório Parceiro! Entregas aqui!', 'Partner Office! Deliveries here!'), 2);
        }
      },
      tick(dt) {
        for (let k = w.arrivals(dt, 0.8); k > 0; k--) walker();

        // the kitchen keeps producing bags
        w.every('bag', [9, 5.5, 3.6][w.rush] ?? 5.5, () => {
          if ((basket.items as number) >= 9) {
            w.narrate(
              'pile',
              L('Nove sacolas esperando no balcão da lanchonete: o entregador não dá conta de tantas idas e voltas.', 'Nine bags waiting on the joint’s counter: the courier can’t keep up with so many round trips.'),
              L('O gargalo é a ida e volta (latência de rede); por isso o handshake só acontece uma vez por conexão, e várias mensagens seguem na mesma sessão.', 'The bottleneck is the round trip (network latency); that’s why the handshake only happens once per connection and many messages share the same session.'),
              'warn',
              20,
            );
            return;
          }
          basket.items = (basket.items as number) + 1;
          w.puff('steam', P(2.4, 1.0), 1.1, 2);
        });
        cook.pose = 'work';
        griddle.patties = [{ c: (w.t % 4) / 4 }, { c: ((w.t + 2) % 4) / 4 }];

        // the courier's day
        if (!courier.busy && courier.near(HOME, 0.3)) {
          if (sess === 'none') hello();
          else if (sess === 'ready' && (basket.items as number) > 0) deliveryRun();
        }

        // the office notices what never arrived
        for (let k = complaints.length - 1; k >= 0; k--) {
          if (complaints[k].t > w.t) continue;
          const c = complaints.splice(k, 1)[0];
          clerk.say(L('Cadê o nosso pedido? Já era para ter chegado!', 'Where’s our order? It should be here by now!'), 2);
          w.narrate(
            'stolen',
            L(`O escritório telefonou reclamando: ${qty(c.k, 'sacola nunca chegou', 'sacolas nunca chegaram')}. O entregador jura que entregou para "o pessoal do alvará".`, `The office phoned to complain: ${qty(c.k, 'bag never arrived', 'bags never arrived')}. The courier swears he handed them to "the licence people".`),
            L('Sem autenticação do servidor, o cliente nem percebe que falou com o atacante: o erro só aparece depois, no destino real.', 'Without server authentication, the client doesn’t even notice it talked to the attacker: the error only shows up later, at the real destination.'),
            'bad',
            6,
          );
        }

        // the impostor packs up
        if (imp && (impHits >= 2 || w.t - impSince > 30) && !courier.near(IMP_SPOT, 1.2)) {
          const im = imp;
          imp = null;
          fakeTable.hidden = true;
          fakeEasel.hidden = true;
          fakeText.up = false;
          im.say(SEALED ? L('Ninguém cai nessa por aqui…', 'Nobody falls for it around here…') : L('Por hoje já deu!', 'That’s enough for today!'), 1.6);
          im.now(go(P(9.7, 4.2), P(16.6, 4.2)), run(() => (im.gone = true)));
        }

        // passers-by glance at an open bag
        if (!SEALED && courier.carry?.kind === 'bag') {
          for (const a of w.actors) {
            if (a.role !== 'customer' || a === by || a.data.peeked) continue;
            if (Math.hypot(a.x - courier.x, a.y - courier.y) > 1.1) continue;
            a.data.peeked = true;
            a.think('👀', 1);
            leaks++;
            w.narrate(
              'crowd',
              L('Quem passava pela praça deu uma olhada na sacola aberta e leu o bilhete do pedido.', 'Someone walking across the plaza glanced into the open bag and read the order note.'),
              L('Todo nó intermediário enxerga o tráfego em texto puro, não só o atacante.', 'Every intermediate node can see plain-text traffic, not just the attacker.'),
              'warn',
              16,
            );
          }
        }
        if (w.t < nosyUntil && !by.busy && w.chance(dt * 0.5)) by.think('🧐', 1);

        w.stat('done', L('Sacolas entregues', 'Bags delivered'), delivered, 'good');
        if (SEALED) {
          w.stat('blocked', L('Espiadas sem sucesso', 'Failed peeks'), blocked, blocked ? 'good' : undefined);
          w.stat('per', L('Sacolas com o cadeado do dia', 'Bags on today’s padlock'), sess === 'ready' ? perKey : '—');
          w.stat('trips', L('Viagens de aperto de mão', 'Handshake trips'), trips);
          w.stat('refused', L('Recusas ao impostor', 'Impostor refusals'), refused, refused ? 'good' : undefined);
        } else {
          w.stat('leaks', L('Bilhetes lidos no caminho', 'Notes read on the way'), leaks, leaks ? 'bad' : undefined);
          w.stat('swaps', L('Bilhetes trocados', 'Notes swapped'), swaps, swaps ? 'bad' : undefined);
          w.stat('stolen', L('Levadas pelo impostor', 'Taken by the impostor'), stolen, stolen ? 'bad' : undefined);
        }
        w.stat('wait', L('Sacolas esperando', 'Bags waiting'), basket.items as number, (basket.items as number) > 5 ? 'warn' : undefined);
      },
    };
  },
};

export const ENDERECOS_SCENARIOS: ScenarioDef[] = [guiaDeFiliais, quadroDeEscala, ajudantesDePassagem, entregaLacrada];
