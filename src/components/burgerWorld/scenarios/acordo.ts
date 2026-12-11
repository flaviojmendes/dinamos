import type { Prop, ScenarioDef, Ticket, Vec } from '../engine/types';
import { L, P, qty } from '../engine/types';
import { COLORS, counterRow, customerLook, patience, shop, staff } from '../engine/kit';
import type { World } from '../engine/world';
import { Actor, go, Line, run, until, wait } from '../engine/world';

const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);

/** A customer stepping in from one end of the sidewalk (for floor plans with several buildings). */
function walker(w: World, from: Vec): Actor {
  return w.spawn('customer', customerLook(w), P(from.x, from.y + (w.random() - 0.5) * 0.4), 1.9 + w.random() * 0.5);
}

function sidewalk(w: World, y: number) {
  w.add({ kind: 'ground', x: 0, y, w: w.size.w, d: 1.6, style: 'sidewalk' });
  w.add({ kind: 'ground', x: 0, y: y + 1.6, w: w.size.w, d: w.size.h - y - 1.6, style: 'street' });
}

// ------------------------------------------------------------------ consensus (Raft-style leader election)
interface Cook {
  a: Actor;
  name: string;
  where: 'kitchen' | 'office' | 'break' | 'walking';
  grill: number;
  chef: boolean;
  atPass: boolean;
  term: number;
  votedFor: Cook | null;
  heard: number;
  patience: number;
  cand: { term: number; votes: Set<Cook>; until: number } | null;
  cook: number;
  plate: boolean;
  worried: boolean;
}

interface Vote {
  at: number;
  from: Cook;
  to: Cook;
  term: number;
}

export const chefeDePasse: ScenarioDef = {
  id: 'chefe-de-passe',
  group: 'equipe',
  icon: '🛎️',
  title: L('O Chapéu Alto e a sineta do passe', 'The tall hat and the pass bell'),
  simulators: ['consensus'],
  concepts: ['Consensus', 'Raft', 'Leader Election', 'Heartbeat', 'Randomized Election Timeout', 'Term', 'Majority Quorum (3 of 5)', 'Split Vote', 'Stale Leader step-down'],
  size: { w: 15, h: 11 },
  modes: [
    {
      id: 'normal',
      label: L('Cozinha completa', 'Full kitchen'),
      kitchen: L(
        'Cinco cozinheiros. Quem usa o Chapéu Alto fica no passe e bate a sineta a cada poucos segundos: só com a sineta o prato sai para o cliente. Se a sineta silencia, cada cozinheiro tem sua própria paciência antes de levantar a mão e pedir o aceno dos colegas.',
        'Five cooks. Whoever wears the Tall Hat stands at the pass and strikes the bell every few seconds: plates only leave when it rings. If the bell goes quiet, each cook has their own patience before raising a hand to ask the others for a nod.',
      ),
      system: L(
        'Eleição de líder (Raft): o líder envia heartbeats; seguidores que ficam sem heartbeat além do seu election timeout aleatório viram candidatos, incrementam o term e pedem votos. Maioria (3 de 5) elege o novo líder; um term com dois candidatos pode empatar e exige nova rodada.',
        'Leader election (Raft): the leader sends heartbeats; followers that miss them beyond their randomized election timeout become candidates, bump the term and request votes. A majority (3 of 5) elects the new leader; a term with two candidates may split and needs another round.',
      ),
    },
    {
      id: 'dois-sairam',
      label: L('Um no intervalo', 'One on a break'),
      kitchen: L(
        'Um cozinheiro está no banco da calçada tomando café. Se o Chefe de Passe também sair, sobram 3 na cozinha: o candidato precisa do aceno de todos eles. Mande mais um para o intervalo e ninguém consegue o Chapéu Alto.',
        'One cook is on the sidewalk bench having coffee. If the pass chef also leaves, 3 remain in the kitchen: the candidate needs a nod from all of them. Send one more on a break and nobody can get the Tall Hat.',
      ),
      system: L(
        'Tolerância a falhas por maioria: com N = 5, o cluster sobrevive à perda de 2 nós (3 ainda formam maioria). Com 3 fora, nenhum candidato alcança o quórum: o sistema fica sem líder (indisponível para escrita), mas nunca elege dois líderes (sem split brain).',
        'Majority fault tolerance: with N = 5 the cluster survives losing 2 nodes (3 still form a majority). With 3 gone no candidate reaches quorum: the system has no leader (unavailable for writes) but never elects two leaders (no split brain).',
      ),
    },
  ],
  actions: [
    { id: 'office', icon: '☎️', label: L('Chamar o Chefe de Passe no Escritório', 'Call the pass chef to the office') },
    { id: 'back', icon: '🚶', label: L('Chefe de Passe volta', 'The pass chef comes back') },
    { id: 'break', icon: '☕', label: L('Mais um cozinheiro sai para o intervalo', 'One more cook goes on a break'), modes: ['dois-sairam'] },
    { id: 'return', icon: '🔙', label: L('Intervalo acabou', 'Break is over'), modes: ['dois-sairam'] },
  ],
  build(w, mode) {
    const s = shop(w, { room: { x: 1, y: 1, w: 13, d: 7 }, sign: L('Hamburgueria Dinamos', 'Dinamos Burgers') });
    s.roomProp.zones = [
      { x: 1, y: 1, w: 13, d: 3, floor: 'kitchen' },
      { x: 1, y: 5, w: 2, d: 3, floor: 'wood' },
    ];
    counterRow(w, 2, 1, 11, 'x');
    const GX = [3, 5, 7, 9, 11];
    const grills = GX.map((x) => w.add<Prop>({ kind: 'griddle', x, y: 1, patties: [] }));
    for (const x of [4, 8]) w.add({ kind: 'board', x, y: 1, z: 0.9 });
    w.add({ kind: 'crate', x: 10, y: 1, z: 0.9, s: 0.45, color: '#e8d6a8', label: L('Pães', 'Buns') });
    const rail = w.add<Prop>({ kind: 'rail', x: 2.2, y: 1, w: 7.8, z: 1.55, tickets: [] as Ticket[], max: 10 });
    const tickets = rail.tickets as Ticket[];
    const board = w.add<Prop>({ kind: 'chalk', x: 10.4, y: 1, len: 2.4, h: 1.0, z: 1.15, title: L('Turno 1', 'Round 1'), lines: [] });

    // the pass: plates wait here until the bell rings
    counterRow(w, 3, 4, 10, 'x');
    const PASS = P(8.5, 3.55);
    const bell = w.add<Prop>({ kind: 'bell', x: 8, y: 4, z: 0.9, ring: -9 });
    w.add({ kind: 'sign', x: 7.4, y: 4, z: 1.75, len: 2.2, text: L('Passe · retire aqui', 'Pass · pick up here') });
    const slots = [4, 5, 6, 7, 9, 10, 11, 12].map((x) => ({
      x,
      prop: w.add<Prop>({ kind: 'tray', x, y: 4, z: 0.9, items: ['burger'], hidden: true }),
      state: 'empty' as 'empty' | 'reserved' | 'full',
      by: null as Cook | null,
    }));

    // office corner with the wall phone
    const phone = w.add<Prop>({ kind: 'phone', x: 1, y: 5.3, face: 'y', z: 1.25, ring: false });
    w.add({ kind: 'sign', x: 1.1, y: 5, z: 1.8, len: 1.8, text: L('Escritório', 'Office') });
    counterRow(w, 1, 6.5, 1, 'y', 'wood', 0.75);
    w.add({ kind: 'book', x: 1, y: 6.5, z: 0.75, lines: 5, color: '#2a3f66' });
    w.add({ kind: 'chair', x: 1.9, y: 6.7, color: COLORS.navy });
    const OFFICE = [P(2.3, 3.55), P(2.3, 5.5), P(1.75, 5.85)];

    // salon
    const seats = [
      { tx: 4.2, ty: 6.3, busy: false },
      { tx: 5.8, ty: 6.9, busy: false },
    ];
    for (const t of seats) {
      w.add({ kind: 'table', x: t.tx, y: t.ty, color: COLORS.red });
      w.add({ kind: 'chair', x: t.tx + 0.55, y: t.ty + 0.75 });
    }
    w.add({ kind: 'plant', x: 13, y: 5.2 });
    w.add({ kind: 'bench', x: 1, y: 7.9, w: 2 });
    const BENCH = P(2.1, 8.45);
    const TO_STREET = [P(2.3, 3.4), P(2.3, 4.6), P(3.6, 5.2), P(6.8, 5.4), s.inside, s.door];

    const line = new Line([P(8.5, 5.4), P(8.5, 6.3), P(10.4, 6.3), P(12.6, 6.3), P(12.6, 7.5)], 0.7);

    // ---- cooks
    const home = (c: Cook) => P(GX[c.grill] + 0.5, 2.4);
    const cooks: Cook[] = ['Ana', 'Bruno', 'Carla', 'Davi', 'Edu'].map((name, i) => {
      const a = staff(w, 'cook', i === 0 ? PASS : P(GX[i - 1] + 0.5, 2.4));
      a.data.name = L(`${name} (cozinheira/o)`, `${name} (cook)`);
      const c: Cook = {
        a,
        name,
        where: 'kitchen',
        grill: i === 0 ? -1 : i - 1,
        chef: i === 0,
        atPass: i === 0,
        term: 1,
        votedFor: null,
        heard: 0,
        patience: w.between(3, 7),
        cand: null,
        cook: -1,
        plate: false,
        worried: false,
      };
      if (c.chef) a.look = { ...a.look, hat: 'tall', hatColor: '#ffffff' };
      return c;
    });
    if (mode === 'dois-sairam') {
      const e = cooks[4];
      e.where = 'break';
      e.grill = -1;
      e.a.x = BENCH.x;
      e.a.y = BENCH.y;
      e.a.hold('cup');
    }

    const present = () => cooks.filter((c) => c.where === 'kitchen');
    const maxTerm = () => Math.max(...cooks.map((c) => c.term));
    const freeGrill = () => GX.findIndex((_, i) => !cooks.some((c) => c.grill === i));
    let msgs: Vote[] = [];
    const candsPerTerm = new Map<number, number>();
    let served = 0;
    let gaveUp = 0;
    let orderNo = 20;
    let ringT = 0;
    let departures = 0;
    let elections = 0;

    const release = (c: Cook) => {
      for (const sl of slots)
        if (sl.by === c && sl.state === 'reserved') {
          sl.state = 'full';
          sl.prop.hidden = false;
          sl.by = null;
          c.plate = false;
        }
      if (c.plate) {
        // nowhere to put it: the plate goes back as an open order
        tickets.unshift({ n: orderNo % 100 });
        c.plate = false;
      }
      if (c.cook >= 0) {
        tickets.unshift({ n: orderNo % 100 });
        c.cook = -1;
      }
      c.a.drop();
      c.a.pose = undefined;
    };

    const toGrill = (c: Cook) => {
      if (c.grill < 0) c.grill = freeGrill();
      if (c.grill >= 0) c.a.then(go(home(c)));
    };

    const stepDownCand = (c: Cook) => {
      c.cand = null;
      c.a.pose = undefined;
    };

    const stepDownChef = (c: Cook) => {
      c.chef = false;
      c.atPass = false;
      c.a.look = { ...c.a.look, hat: 'cap', hatColor: '#d6453d' };
      c.a.now();
      toGrill(c);
    };

    const ring = (chef: Cook) => {
      bell.ring = w.t;
      chef.a.pose = 'work';
      w.puff('note', P(8.5, 4.5), 1.3, 1);
      for (const o of present()) {
        if (o === chef) continue;
        o.heard = w.t;
        o.worried = false;
        if (chef.term > o.term) {
          o.term = chef.term;
          o.votedFor = null;
        }
        if (o.term <= chef.term) {
          if (o.cand) {
            stepDownCand(o);
            o.a.say(L(`Ouvi a sineta da ${chef.name}. Baixo a mão.`, `I hear ${chef.name}'s bell. Hand down.`), 1.6);
          }
          if (o.chef) stepDownChef(o);
        }
      }
      // one plate leaves per strike of the bell, and only if a majority of the kitchen hears it
      const full = slots.filter((sl) => sl.state === 'full').sort((p, q) => Math.abs(p.x - 8) - Math.abs(q.x - 8));
      const c = line.frontReady();
      const hearing = present().length;
      if (full.length && c && hearing < 3) {
        chef.a.say(L('Só nós aqui? Sem a maioria não libero prato.', 'Just us here? Without a majority I won’t release plates.'), 1.4);
        w.narrate(
          'chef-alone',
          L(`${chef.name} continua batendo a sineta, mas só ${hearing} de 5 estão na cozinha para ouvir. Sem a confirmação da maioria, nenhum prato sai do passe.`, `${chef.name} keeps striking the bell, but only ${hearing} of 5 are in the kitchen to hear it. Without the majority’s confirmation no plate leaves the pass.`),
          L('O líder só confirma (commit) uma entrada depois que a maioria a replica. Isolado com uma minoria, ele continua vivo, mas não consegue avançar o log.', 'The leader only commits an entry once a majority has replicated it. Isolated with a minority it stays alive but cannot advance the log.'),
          'bad',
          10,
        );
      } else if (full.length && c) {
        const sl = full[0];
        sl.state = 'empty';
        sl.prop.hidden = true;
        line.leave(c);
        c.data.done = true;
        c.mood = c.mood === 'angry' ? 'angry' : 'happy';
        c.hold('tray', COLORS.red);
        chef.a.say(L(`Pedido ${c.data.order}, saindo!`, `Order ${c.data.order}, up!`), 1.1);
        served++;
        const seat = seats.find((t) => !t.busy);
        if (seat && w.chance(0.6)) {
          seat.busy = true;
          c.now(
            go(P(c.x, 6.0), P(seat.tx + 0.5, seat.ty + 1.25)),
            wait(w.between(4, 7), 'eat'),
            run(() => {
              seat.busy = false;
              c.drop();
              s.out(c, [P(seat.tx + 0.5, 7.6)]);
            }),
          );
        } else s.out(c, [P(c.x - 0.4, 6.0)]);
        if (served === 1)
          w.narrate(
            'heartbeat',
            L('Cada batida da sineta libera um prato do passe e avisa a cozinha inteira: “o passe continua com alguém no comando”.', 'Every strike of the bell releases one plate from the pass and tells the whole kitchen: “someone is still running the pass”.'),
            L('A sineta é o heartbeat do líder: ela reinicia o election timeout de cada seguidor e carrega o term atual. Só o líder confirma (commit) a saída de um pedido.', 'The bell is the leader’s heartbeat: it resets every follower’s election timeout and carries the current term. Only the leader commits an order out.'),
            'good',
            30,
          );
      }
    };

    const startCand = (c: Cook) => {
      c.term += 1;
      c.votedFor = c;
      c.cand = { term: c.term, votes: new Set([c]), until: w.t + 2.8 };
      c.patience = w.between(2.4, 6);
      c.a.pose = 'hand';
      c.a.say(L(`Turno ${c.term}: posso assumir a sineta?`, `Round ${c.term}: may I take the bell?`), 2.2);
      candsPerTerm.set(c.term, (candsPerTerm.get(c.term) ?? 0) + 1);
      elections++;
      for (const o of present()) if (o !== c) msgs.push({ at: w.t + 0.35 + dist(c.a, o.a) * 0.1, from: c, to: o, term: c.term });
      w.narrate(
        'cand',
        L(
          `Silêncio demais: a paciência de ${c.name} acabou primeiro. A mão sobe e ${c.name} pede o aceno dos colegas para o turno ${c.term}.`,
          `Too much silence for ${c.name}: their patience ran out first. They raise a hand and ask the others for a nod in round ${c.term}.`,
        ),
        L(
          `Election timeout expirado: o seguidor vira candidato, incrementa o term para ${c.term}, vota em si mesmo e envia RequestVote aos demais. Timeouts aleatórios fazem um candidato surgir antes dos outros.`,
          `Election timeout expired: the follower becomes a candidate, bumps the term to ${c.term}, votes for itself and sends RequestVote to the others. Randomized timeouts make one candidate rise before the rest.`,
        ),
        'warn',
        4,
      );
    };

    const becomeChef = (c: Cook) => {
      const term = c.term;
      c.cand = null;
      c.chef = true;
      c.atPass = false;
      release(c);
      c.grill = -1;
      c.a.look = { ...c.a.look, hat: 'tall', hatColor: '#ffffff' };
      c.a.say(L(`3 acenos! Eu assumo a sineta no turno ${term}.`, `3 nods! I take the bell for round ${term}.`), 2);
      c.a.now(go(PASS), run(() => {
        if (c.chef && c.where === 'kitchen') {
          c.atPass = true;
          ringT = 0;
          ring(c);
        }
      }));
      w.puff('chalk', P(11.6, 1.2), 1.6, 6);
      w.narrate(
        'elected',
        L(
          `${c.name} recebeu o aceno da maioria (3 de 5), vestiu o Chapéu Alto e escreveu “Turno ${term}” no quadro. A sineta volta a tocar e os pratos voltam a sair.`,
          `${c.name} got nods from the majority (3 of 5), put on the Tall Hat and chalked “Round ${term}” on the board. The bell rings again and plates start leaving.`,
        ),
        L(
          `Novo líder eleito no term ${term} com maioria de votos. Cada nó vota uma única vez por term, então no máximo um líder por term é possível.`,
          `New leader elected in term ${term} by a majority of votes. Each node votes once per term, so at most one leader per term is possible.`,
        ),
        'good',
        3,
      );
    };

    const deliver = (m: Vote) => {
      const v = m.to;
      const cnd = m.from;
      if (v.where !== 'kitchen') return;
      if (m.term > v.term) {
        v.term = m.term;
        v.votedFor = null;
        if (v.cand) stepDownCand(v);
        if (v.chef) stepDownChef(v);
      }
      if (m.term === v.term && (v.votedFor === null || v.votedFor === cnd) && !v.chef) {
        v.votedFor = cnd;
        v.heard = w.t;
        v.worried = false;
        v.patience = w.between(3, 6.5);
        v.a.say(L(`Pode, ${cnd.name}!`, `Go ahead, ${cnd.name}!`), 1.3, '👍');
        if (cnd.cand && cnd.cand.term === m.term && cnd.where === 'kitchen') {
          cnd.cand.votes.add(v);
          if (cnd.cand.votes.size >= 3) becomeChef(cnd);
        }
      } else v.a.think('🙅', 1.4);
    };

    const setPatience = () => {
      const others = present().filter((c) => !c.chef);
      if (!others.length) return;
      const base = w.between(2.6, 3.2);
      const split = departures % 2 === 0 && others.length >= 3;
      if (split) {
        const byX = [...others].sort((p, q) => p.a.x - q.a.x);
        const first = byX[0];
        const last = byX[byX.length - 1];
        first.patience = base;
        last.patience = base + 0.12;
        byX.filter((c) => c !== first && c !== last).forEach((c, k) => (c.patience = base + 2.4 + k * 0.9));
      } else {
        const order = [...others].sort(() => w.random() - 0.5);
        order.forEach((c, k) => (c.patience = base + k * 1.3 + w.between(0, 0.4)));
      }
    };

    const callChef = () => {
      const c = cooks.find((k) => k.chef && k.where === 'kitchen');
      if (!c) return;
      departures++;
      setPatience();
      c.where = 'walking';
      c.atPass = false;
      phone.ring = true;
      c.a.pose = undefined;
      c.a.say(L('Telefone pra mim? Já volto!', 'Phone for me? Be right back!'), 1.6);
      c.a.now(
        go(...OFFICE),
        run(() => {
          phone.ring = false;
          c.where = 'office';
          c.a.hold('phone');
          c.a.pose = 'talk';
          c.a.say(L('Alô? Sim, o fornecedor de pães…', 'Hello? Yes, the bun supplier…'), 2.4);
        }),
      );
      w.narrate(
        'out',
        L(
          `O telefone tocou no escritório e ${c.name} saiu do passe com o Chapéu Alto ainda na cabeça. A sineta parou: os pratos prontos começam a esperar no passe.`,
          `The office phone rang and ${c.name} left the pass with the Tall Hat still on. The bell stopped: finished plates start waiting at the pass.`,
        ),
        L(
          'O líder ficou inacessível (partição ou falha). Sem heartbeats, cada seguidor conta seu próprio election timeout; enquanto isso nenhuma escrita é confirmada.',
          'The leader became unreachable (partition or crash). Without heartbeats each follower counts down its own election timeout; meanwhile no write is committed.',
        ),
        'bad',
        2,
      );
    };

    const arriveKitchen = (c: Cook) => {
      c.where = 'kitchen';
      c.heard = w.t;
      c.patience = w.between(3, 6.5);
      c.a.drop();
      c.a.pose = undefined;
      const others = cooks.filter((o) => o !== c && o.where !== 'office' && o.where !== 'break');
      const top = Math.max(0, ...others.map((o) => o.term));
      const sitting = others.find((o) => o.chef);
      if (c.chef) {
        if (sitting || top > c.term) {
          c.term = Math.max(c.term, top);
          stepDownChef(c);
          c.a.say(
            sitting
              ? L(`Turno ${sitting.term} no quadro e ${sitting.name} de Chapéu Alto… volto para a chapa.`, `Round ${sitting.term} on the board and ${sitting.name} in the Tall Hat… back to the griddle for me.`)
              : L(`Já estão no turno ${top}. Tiro o chapéu e ajudo na chapa.`, `They’re already on round ${top}. Hat off, I’ll help at the griddle.`),
            2.6,
          );
          w.narrate(
            'old-back',
            L(
              `${c.name} voltou do escritório achando que ainda era Chefe de Passe, viu o quadro com um turno maior e tirou o Chapéu Alto sem discutir.`,
              `${c.name} came back from the office still thinking they were the pass chef, saw a higher round on the board and took off the Tall Hat without arguing.`,
            ),
            L(
              'Líder antigo (stale) volta e encontra um term maior: ele se rebaixa a seguidor imediatamente. É o term que impede dois líderes ativos ao mesmo tempo.',
              'The old (stale) leader returns, sees a higher term and immediately steps down to follower. The term is what prevents two active leaders at once.',
            ),
            'info',
            3,
          );
        } else {
          c.a.say(L('Voltei. A sineta continua comigo.', 'I’m back. The bell is still mine.'), 1.8);
          c.a.now(go(PASS), run(() => {
            if (c.chef && c.where === 'kitchen') c.atPass = true;
          }));
          w.narrate(
            'resume',
            L(`${c.name} voltou antes que alguém pedisse o chapéu: o turno no quadro é o mesmo, então a sineta continua na mão de ${c.name}.`, `${c.name} returned before anyone asked for the hat: the round on the board is unchanged, so the bell stays with them.`),
            L('Se nenhum seguidor iniciou eleição (term inalterado), o líder retoma os heartbeats sem troca de liderança.', 'If no follower started an election (term unchanged), the leader simply resumes heartbeats without a leadership change.'),
            'info',
            3,
          );
        }
      } else {
        c.term = Math.max(c.term, top);
        toGrill(c);
      }
    };

    const sendToBreak = () => {
      const c = present().find((k) => !k.chef && !k.cand) ?? present().find((k) => !k.chef);
      if (!c) return;
      release(c);
      c.where = 'walking';
      c.grill = -1;
      c.a.say(L('Vou tomar um café lá fora.', 'Going out for a coffee.'), 1.5);
      c.a.now(
        go(...TO_STREET, BENCH),
        run(() => {
          c.where = 'break';
          c.a.hold('cup');
        }),
      );
      const left = present().length;
      w.narrate(
        'break',
        L(
          `${c.name} saiu para o intervalo. Sobram ${left} na cozinha${left < 3 ? ': menos que 3, ninguém mais junta a maioria — nem para liberar pratos, nem para escolher outro Chefe de Passe' : ''}.`,
          `${c.name} went on a break. ${left} remain in the kitchen${left < 3 ? ': fewer than 3, nobody can gather a majority — neither to release plates nor to pick another pass chef' : ''}.`,
        ),
        L(`Nós ativos: ${left} de 5. A maioria exigida continua 3 — ela é sobre o tamanho do cluster, não sobre quem está online.`, `Live nodes: ${left} of 5. The required majority is still 3 — it’s based on cluster size, not on who is online.`),
        left < 3 ? 'bad' : 'warn',
        2,
      );
    };

    const backFromBreak = () => {
      for (const c of cooks)
        if (c.where === 'break') {
          c.where = 'walking';
          c.a.drop();
          c.a.now(go(s.door, s.inside, P(6.8, 5.4), P(3.6, 5.2), P(2.3, 4.6), P(2.3, 3.4)), run(() => arriveKitchen(c)));
        }
    };

    w.narrate(
      'intro',
      mode === 'dois-sairam'
        ? L('Ana está no passe com o Chapéu Alto e bate a sineta em ritmo constante. Três cozinheiros fritam na chapa; Edu está no banco da calçada tomando café.', 'Ana stands at the pass in the Tall Hat striking the bell at a steady pace. Three cooks work the griddles; Edu is on the sidewalk bench having coffee.')
        : L('Ana está no passe com o Chapéu Alto e bate a sineta em ritmo constante. Os outros quatro cozinheiros fritam na chapa e deixam os pratos no passe.', 'Ana stands at the pass in the Tall Hat striking the bell at a steady pace. The other four cooks work the griddles and leave plates on the pass.'),
      mode === 'dois-sairam'
        ? L('Cinco nós no cluster, um já fora do ar. O líder ainda tem maioria (4 de 5) e continua confirmando escritas.', 'Five nodes in the cluster, one already down. The leader still has a majority (4 of 5) and keeps committing writes.')
        : L('Cinco nós em consenso: um líder (Chapéu Alto) e quatro seguidores. Todas as decisões passam pelo líder.', 'Five nodes in consensus: one leader (Tall Hat) and four followers. Every decision goes through the leader.'),
    );

    return {
      act(id) {
        if (id === 'office') callChef();
        if (id === 'back')
          for (const c of cooks)
            if (c.where === 'office') {
              c.where = 'walking';
              c.a.drop();
              c.a.pose = undefined;
              c.a.now(go(P(2.3, 5.5), P(2.3, 3.55)), run(() => arriveKitchen(c)));
            }
        if (id === 'break') sendToBreak();
        if (id === 'return') backFromBreak();
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 0.9); n > 0; n--) {
          if (line.length >= 11) break;
          const c = s.customer();
          c.then(
            go(s.door, s.inside),
            run(() => {
              line.join(c);
              orderNo++;
              c.data.order = orderNo % 100;
              tickets.push({ n: c.data.order });
            }),
          );
        }
        // heartbeat
        const chef = cooks.find((c) => c.chef && c.where === 'kitchen' && c.atPass);
        if (chef) {
          ringT += dt;
          if (ringT > 0.35 && chef.a.pose === 'work') chef.a.pose = undefined;
          if (ringT >= 1.6) {
            ringT = 0;
            ring(chef);
          }
        }
        // vote messages travelling across the kitchen
        const due = msgs.filter((m) => m.at <= w.t);
        if (due.length) {
          msgs = msgs.filter((m) => m.at > w.t);
          due.forEach(deliver);
        }
        for (const c of cooks) {
          if (c.where !== 'kitchen' || c.chef) continue;
          const silent = w.t - c.heard;
          if (c.cand) {
            if (w.t > c.cand.until) {
              const term = c.cand.term;
              const n = c.cand.votes.size;
              stepDownCand(c);
              c.heard = w.t;
              c.a.think('🤷', 1.4);
              const live = present().length;
              if (live < 3)
                w.narrate(
                  'no-major',
                  L(`${c.name} só conseguiu ${qty(n, 'aceno', 'acenos')}: com ${live} cozinheiros na cozinha ninguém chega a 3. A sineta continua muda e os pratos esfriam no passe.`, `${c.name} only got ${qty(n, 'nod', 'nods')}: with ${live} cooks in the kitchen nobody reaches 3. The bell stays silent and plates cool on the pass.`),
                  L('Sem quórum de maioria não há líder: o cluster prefere ficar indisponível a arriscar dois líderes (consistência acima de disponibilidade).', 'Without a majority quorum there is no leader: the cluster prefers being unavailable to risking two leaders (consistency over availability).'),
                  'bad',
                  10,
                );
              else if ((candsPerTerm.get(term) ?? 0) > 1)
                w.narrate(
                  'split',
                  L(`Duas mãos levantaram quase juntas no turno ${term} e os acenos se dividiram. Ninguém chegou a 3: cada um baixa a mão, espera um pouco diferente e tenta o turno ${term + 1}.`, `Two hands went up almost together in round ${term} and the nods split. Nobody reached 3: each lowers the hand, waits a slightly different time and tries round ${term + 1}.`),
                  L('Split vote: dois candidatos no mesmo term dividem os votos. Ninguém atinge maioria; novos timeouts aleatórios quase sempre desempatam na rodada seguinte.', 'Split vote: two candidates in the same term split the votes. Nobody reaches a majority; fresh random timeouts almost always break the tie next round.'),
                  'warn',
                  4,
                );
            }
            continue;
          }
          if (!c.worried && silent > c.patience * 0.55 && !c.a.busy) {
            c.worried = true;
            c.a.think('⏳', 1.4);
          }
          if (silent > c.patience && !c.a.busy) startCand(c);
        }
        // cooking at the griddles
        for (const c of cooks) {
          if (c.where !== 'kitchen' || c.chef || c.cand || c.grill < 0 || c.a.busy) continue;
          if (c.plate) {
            const sl = slots.filter((q) => q.state === 'empty').sort((p, q) => Math.abs(p.x - GX[c.grill]) - Math.abs(q.x - GX[c.grill]))[0];
            if (sl) {
              sl.state = 'reserved';
              sl.by = c;
              c.a.now(
                go(P(sl.x + 0.5, 3.55)),
                run(() => {
                  if (sl.by !== c) return;
                  sl.state = 'full';
                  sl.prop.hidden = false;
                  sl.by = null;
                  c.plate = false;
                  c.a.drop();
                }),
                go(home(c)),
              );
            } else if (w.chance(dt * 0.4)) c.a.think('🍽️', 1.2);
            continue;
          }
          if (c.cook >= 0) {
            c.cook -= dt;
            c.a.pose = 'work';
            if (w.chance(dt * 2)) w.puff('steam', P(GX[c.grill] + 0.5, 1.5), 1.05, 1);
            if (c.cook < 0) {
              c.a.pose = undefined;
              c.plate = true;
              c.a.hold('plate', COLORS.white);
            }
          } else if (tickets.length) {
            tickets.shift();
            c.cook = w.between(2.6, 3.6);
          } else c.a.pose = undefined;
        }
        grills.forEach((g, i) => {
          const c = cooks.find((k) => k.grill === i && k.cook >= 0);
          g.patties = c ? [{ c: Math.min(0.9, 1 - c.cook / 3.4) }, { c: Math.min(0.9, 0.9 - c.cook / 3.4) }] : [];
        });
        const waiting = slots.filter((q) => q.state === 'full').length;
        if (!chef && waiting >= 5)
          w.narrate(
            'pile',
            L(`${waiting} pratos prontos parados no passe: sem a sineta do Chefe de Passe ninguém pode entregá-los.`, `${waiting} finished plates stuck at the pass: without the pass chef’s bell nobody may hand them out.`),
            L('Sem líder, as escritas ficam pendentes: os seguidores aceitam trabalho, mas nada é confirmado até um novo líder assumir.', 'Without a leader writes stay pending: followers keep working but nothing is committed until a new leader takes over.'),
            'warn',
            14,
          );
        // customers waiting at the pass
        for (const c of [...line.members]) {
          if (patience(w, c, 20, dt) && c.data.waited > 32) {
            line.leave(c);
            c.data.done = true;
            gaveUp++;
            if (tickets.length) tickets.pop();
            s.out(c, [P(c.x - 0.4, 6.0)]);
          }
        }
        // the chalkboard by the griddles
        const top = maxTerm();
        const lines: { t: L; c?: string }[] = [];
        const sitting = cooks.find((c) => c.chef && c.where === 'kitchen');
        lines.push(sitting ? { t: L(`Chefe: ${sitting.name}`, `Pass chef: ${sitting.name}`) } : { t: L('Chefe: ?', 'Pass chef: ?'), c: '#ff9a7a' });
        for (const c of cooks)
          if (c.cand) lines.push({ t: L(`✋ ${c.name} ${c.cand.votes.size}/5`, `✋ ${c.name} ${c.cand.votes.size}/5`), c: '#f6e7a8' });
        board.title = L(`Turno ${top}`, `Round ${top}`);
        board.lines = lines;

        const live = present().length;
        w.stat('term', L('Turno no quadro', 'Round on the board'), top);
        w.stat('chef', L('Chefe de Passe', 'Pass chef'), sitting ? sitting.name : '—', sitting ? 'good' : 'bad');
        w.stat('live', L('Cozinheiros na cozinha', 'Cooks in the kitchen'), L(`${live} de 5`, `${live} of 5`), live < 3 ? 'bad' : live < 5 ? 'warn' : 'good');
        w.stat('plates', L('Pratos parados no passe', 'Plates waiting at the pass'), waiting, waiting >= 5 ? 'warn' : undefined);
        w.stat('served', L('Clientes servidos', 'Customers served'), served, 'good');
        w.stat('gave', L('Desistiram', 'Gave up'), gaveUp, gaveUp ? 'bad' : undefined);
        w.stat('elections', L('Mãos levantadas', 'Hands raised'), elections);
      },
    };
  },
};

// ------------------------------------------------------------------ PACELC (two branches sharing one batch over a wall phone)
interface Branch {
  name: L;
  short: string;
  mgr: Actor;
  cook: Actor;
  phone: Prop;
  chalk: Prop;
  line: Line;
  mgrHome: Vec;
  mgrToPhone: Vec[];
  mgrBack: Vec[];
  cookHome: Vec;
  cookToPhone: Vec[];
  cookBack: Vec[];
  inside: Vec;
  door: Vec;
  side: Vec;
  aisle: number;
  seatIn: number;
  seats: { x: number; y: number; busy: boolean }[];
  board: number;
  sold: number;
  pending: number;
  busy: boolean;
  cookBusy: boolean;
  nextSync: number;
  vouchers: Actor[];
  other: Branch;
}

interface PhoneCall {
  from: Branch;
  caller: Actor;
  answer: Actor;
  stage: 'ringing' | 'talk';
  t: number;
  done: (ok: boolean) => void;
}

export const duasFiliais: ScenarioDef = {
  id: 'duas-filiais',
  group: 'equipe',
  icon: '☎️',
  title: L('Duas lojas, um lote e um telefone de fio', 'Two stores, one batch and a wired phone'),
  simulators: ['pacelc'],
  concepts: ['PACELC', 'CAP Theorem', 'Network Partition', 'CP vs AP', 'Else: Latency vs Consistency (EL / EC)', 'Synchronous coordination', 'Reconciliation / compensation'],
  size: { w: 16, h: 11 },
  modes: [
    {
      id: 'nao-vender-sem-confirmar',
      label: L('Não vender sem confirmar', 'Never sell unconfirmed'),
      kitchen: L(
        'Loja Norte e Loja Sul dividem um lote especial de 10 carnes. Regra da casa: antes de vender o especial, o gerente liga pelo telefone de parede e as duas lousas são riscadas juntas. Sem linha, o gerente recusa o especial.',
        'North Store and South Store share a special batch of 10 patties. House rule: before selling the special the manager calls on the wall phone and both chalkboards are crossed off together. No dial tone, no special.',
      ),
      system: L(
        'PACELC = PC/EC. Com partição (P) o sistema escolhe Consistência e sacrifica Disponibilidade (recusa a escrita). Else (rede ok), escolhe Consistência e paga Latência: cada escrita espera a coordenação síncrona com a outra réplica.',
        'PACELC = PC/EC. Under a Partition the system picks Consistency and gives up Availability (rejects the write). Else (network fine) it picks Consistency and pays Latency: every write waits for synchronous coordination with the other replica.',
      ),
    },
    {
      id: 'vender-e-acertar-depois',
      label: L('Vender sempre e acertar depois', 'Always sell, settle later'),
      kitchen: L(
        'Cada gerente vende o especial na hora olhando só a própria lousa. De tempos em tempos o cozinheiro liga para a outra loja contando quantos vendeu. Se o fio cai, as duas lojas continuam vendendo e só descobrem o furo quando o telefone volta.',
        'Each manager sells the special right away looking only at their own chalkboard. Every so often the cook phones the other store to report sales. If the wire goes down both keep selling and only discover the shortfall when the phone works again.',
      ),
      system: L(
        'PACELC = PA/EL. Com partição, escolhe Disponibilidade (aceita escritas nos dois lados e reconcilia depois). Else, escolhe baixa Latência: responde já e replica de forma assíncrona, aceitando pequenas divergências (consistência eventual + compensação).',
        'PACELC = PA/EL. Under a partition it picks Availability (accepts writes on both sides and reconciles later). Else it picks low Latency: answers immediately and replicates asynchronously, accepting small divergence (eventual consistency + compensation).',
      ),
    },
  ],
  actions: [
    { id: 'cut', icon: '✂️', label: L('Cortar Fio do Telefone entre as Filiais', 'Cut the phone wire between the stores') },
    { id: 'fix', icon: '🔧', label: L('Consertar o fio', 'Repair the wire') },
  ],
  build(w, mode) {
    const CP = mode === 'nao-vender-sem-confirmar';
    const BATCH = 10;
    sidewalk(w, 7);
    w.add({ kind: 'ground', x: 7, y: 0, w: 2, d: 7, style: 'street' });
    const wire = w.add<Prop>({ kind: 'wire', x: 6.36, y: 1, z: 1.5, x2: 9, y2: 1.56, z2: 1.5, cut: false });

    const make = (key: 'N' | 'S'): Branch => {
      const north = key === 'N';
      const rx = north ? 1 : 9;
      const room = w.add<Prop>({ kind: 'room', x: rx, y: 1, w: 6, d: 6, floor: 'checker', walls: 'nw', wall: north ? '#e9dcc3' : '#dfe6d2', sign: north ? L('Loja Norte', 'North Store') : L('Loja Sul', 'South Store'), lights: true });
      room.zones = [{ x: rx, y: 1, w: 6, d: 2, floor: 'kitchen' }];
      const cx = north ? 1 : 11; // counters start here (4 long)
      counterRow(w, cx, 1, 4, 'x');
      counterRow(w, cx, 3, 4, 'x', 'red');
      const reg = north ? 3 : 12;
      w.add({ kind: 'register', x: reg, y: 3, z: 0.9 });
      w.add({ kind: 'griddle', x: north ? 4 : 11, y: 1, patties: [{ c: 0.5 }, { c: 0.3 }] });
      w.add({ kind: 'crate', x: north ? 1 : 14, y: 1, z: 0.9, s: 0.5, color: '#7a3b2e', label: '★' });
      const chalk = w.add<Prop>({ kind: 'chalk', x: north ? 1.2 : 12.4, y: 1, len: 2.4, h: 0.95, z: 1.0, title: L('Lote especial ★', 'Special batch ★'), lines: [] });
      const phone = north ? w.add<Prop>({ kind: 'phone', x: 6.2, y: 1, z: 1.25, ring: false }) : w.add<Prop>({ kind: 'phone', x: 9, y: 1.4, face: 'y', z: 1.25, ring: false });
      const doorX = north ? 4.5 : 11.5;
      w.add({ kind: 'floorMark', x: doorX - 0.5, y: 6.4, w: 1, d: 0.6, style: 'mat' });
      const tx = north ? 5.6 : 9.4;
      const seats = [4.3, 5.7].map((ty) => {
        w.add({ kind: 'table', x: tx, y: ty, color: north ? COLORS.red : COLORS.teal });
        return { x: tx + 0.5, y: ty + 1.15, busy: false };
      });
      w.add({ kind: 'plant', x: north ? 1 : 14, y: 6 });
      const mgrHome = P(reg + 0.5, 2.55);
      const aisle = north ? 5.6 : 10.4;
      const phoneSpot = north ? P(6.35, 1.5) : P(9.4, 1.6);
      const cookHome = P((north ? 4 : 11) + 0.5, 2.25);
      const mgr = staff(w, 'manager', mgrHome);
      mgr.data.name = L(`Gerente da ${north ? 'Loja Norte' : 'Loja Sul'}`, `${north ? 'North' : 'South'} Store manager`);
      const cook = staff(w, 'cook', cookHome);
      cook.data.name = L(`Cozinheiro da ${north ? 'Loja Norte' : 'Loja Sul'}`, `${north ? 'North' : 'South'} Store cook`);
      const lineRoute = north ? [P(3.5, 4.4), P(3.5, 5.2), P(2.5, 5.7), P(1.6, 6.3)] : [P(12.5, 4.4), P(12.5, 5.2), P(13.5, 5.7), P(14.4, 6.3)];
      return {
        name: north ? L('Loja Norte', 'North Store') : L('Loja Sul', 'South Store'),
        short: key,
        mgr,
        cook,
        phone,
        chalk,
        line: new Line(lineRoute, 0.7),
        mgrHome,
        mgrToPhone: [P(aisle, 2.55), phoneSpot],
        mgrBack: [P(aisle, 2.55), mgrHome],
        cookHome,
        cookToPhone: [P(aisle, 2.25), phoneSpot],
        cookBack: [P(aisle, 2.25), cookHome],
        inside: P(doorX, 6.6),
        door: P(doorX, 7.8),
        side: north ? P(-0.6, 7.8) : P(16.6, 7.8),
        aisle,
        seatIn: north ? 4.9 : 11.1,
        seats,
        board: BATCH,
        sold: 0,
        pending: 0,
        busy: false,
        cookBusy: false,
        nextSync: 4,
        vouchers: [],
        other: null as unknown as Branch,
      };
    };
    const N = make('N');
    const S = make('S');
    N.other = S;
    S.other = N;
    const branches = [N, S];

    let call: PhoneCall | null = null;
    const sales: { c: Actor; b: Branch }[] = [];
    let compensated = 0;
    let vouchers = 0;
    let refused = 0;
    let specials = 0;
    let waitSum = 0;
    let restockAt = -1;
    let repair: Actor | null = null;
    let cutAt = -1;

    const leave = (b: Branch, c: Actor) => {
      c.now(go(b.inside, b.door, b.side), run(() => (c.gone = true)));
    };

    const giveSpecial = (b: Branch, c: Actor) => {
      b.line.leave(c);
      c.data.done = true;
      c.mood = 'happy';
      c.hold('burger');
      specials++;
      waitSum += w.t - (c.data.front ?? w.t);
      sales.push({ c, b });
      if (sales.length > 40) sales.shift();
      const seat = b.seats.find((s) => !s.busy);
      if (seat) {
        seat.busy = true;
        c.data.seat = seat;
        c.now(
          go(P(b.seatIn, seat.y), P(seat.x, seat.y)),
          run(() => (c.data.seated = true)),
          wait(w.between(9, 13), 'eat'),
          run(() => {
            seat.busy = false;
            c.data.seated = false;
            leave(b, c);
          }),
        );
      } else leave(b, c);
    };

    const refuse = (b: Branch, c: Actor, why: L) => {
      b.mgr.say(why, 2);
      refused++;
      if (w.chance(0.5)) {
        c.say(L('Tá, me vê o clássico então.', 'Fine, the classic then.'), 1.6);
        c.hold('bag');
      } else {
        c.mood = 'angry';
        c.think('😤', 2);
      }
      b.line.leave(c);
      c.data.done = true;
      leave(b, c);
    };

    const syncBoards = () => {
      const total = N.sold + S.sold;
      N.pending = S.pending = 0;
      N.board = S.board = Math.max(0, BATCH - total);
      w.puff('chalk', P(2.4, 1.1), 1.6, 5);
      w.puff('chalk', P(13.6, 1.1), 1.6, 5);
      const excess = total - BATCH - compensated;
      if (excess > 0) {
        compensated += excess;
        let inStore = 0;
        for (const s of sales.slice(-excess)) {
          const c = s.c;
          if (c.gone || !c.data.seated || c.data.voucher) continue;
          c.data.voucher = true;
          inStore++;
          s.b.vouchers.push(c);
          c.now(
            until(() => !!c.data.vouchered),
            wait(1.4),
            run(() => {
              const seat = c.data.seat as { busy: boolean } | undefined;
              if (seat) seat.busy = false;
              c.data.seated = false;
              leave(s.b, c);
            }),
          );
        }
        vouchers += excess;
        w.narrate(
          'oversold',
          L(
            `As lojas somaram as vendas: ${total} especiais vendidos para um lote de ${BATCH} carnes. ${excess === 1 ? 'Um especial foi vendido' : `${excess} especiais foram vendidos`} depois que a câmara já estava vazia. ${inStore ? `${qty(inStore, 'Cliente na mesa recebe', 'Clientes na mesa recebem')} o clássico, a diferença de volta e um vale-lanche` : 'Esses clientes já foram embora: o gerente vai ligar, devolver a diferença e pedir desculpas'}.`,
            `The stores added up their sales: ${total} specials sold from a batch of ${BATCH} patties. ${excess === 1 ? 'One special was sold' : `${excess} specials were sold`} after the cooler was already empty. ${inStore ? `${qty(inStore, 'The customer at the table gets', 'The customers at the tables get')} the classic, the difference back and a meal voucher` : 'Those customers already left: the manager will call, refund the difference and apologise'}.`,
          ),
          L(
            'Reconciliação após a partição (ou da replicação assíncrona): as escritas aceitas dos dois lados violaram o invariante (estoque ≥ 0). Sistemas AP precisam de compensação no nível do negócio — reembolso, cupom, pedido de desculpas.',
            'Reconciliation after the partition (or async replication): writes accepted on both sides broke the invariant (stock ≥ 0). AP systems need business-level compensation — refund, voucher, apology.',
          ),
          'bad',
          3,
        );
      }
    };

    const endCall = (ok: boolean) => {
      const c = call;
      if (!c) return;
      call = null;
      const to = c.from.other;
      to.phone.ring = false;
      c.caller.drop();
      c.caller.pose = undefined;
      c.answer.drop();
      c.answer.pose = undefined;
      to.cookBusy = true;
      c.answer.now(go(...to.cookBack), run(() => (to.cookBusy = false)));
      c.done(ok);
    };

    const requestCall = (from: Branch, caller: Actor, done: (ok: boolean) => void) => {
      caller.hold('phone');
      caller.pose = 'talk';
      if (wire.cut) {
        caller.say(L('Alô? Alô?… Está mudo.', 'Hello? Hello?… It’s dead.'), 1.4);
        caller.then(
          wait(1.4),
          run(() => {
            caller.drop();
            caller.pose = undefined;
            done(false);
          }),
        );
        return;
      }
      if (call) {
        caller.think('⏳', 1.2);
        caller.then(until(() => !call || wire.cut), run(() => requestCall(from, caller, done)));
        return;
      }
      const to = from.other;
      const answer = to.cook;
      call = { from, caller, answer, stage: 'ringing', t: 0, done };
      to.phone.ring = true;
      to.cookBusy = true;
      answer.now(
        go(...to.cookToPhone),
        run(() => {
          if (!call || call.answer !== answer) return;
          to.phone.ring = false;
          answer.hold('phone');
          answer.pose = 'talk';
          call.stage = 'talk';
          call.t = 1.3;
        }),
      );
    };

    const startService = (b: Branch, c: Actor) => {
      b.busy = true;
      c.data.front = w.t;
      const free = () => (b.busy = false);
      if (!c.data.special) {
        b.mgr.then(
          wait(1.1, 'work'),
          run(() => {
            b.line.leave(c);
            c.data.done = true;
            c.mood = 'happy';
            c.hold('bag');
            leave(b, c);
            free();
          }),
        );
        return;
      }
      if (!CP) {
        b.mgr.then(
          wait(1.1, 'work'),
          run(() => {
            if (b.board > 0) {
              b.board--;
              b.sold++;
              b.pending++;
              b.mgr.say(L('Um especial saindo!', 'One special coming up!'), 1.2);
              giveSpecial(b, c);
              if (!wire.cut)
                w.narrate(
                  'el',
                  L(`A ${b.name.pt} vendeu o especial na hora, olhando só a própria lousa. O cozinheiro avisa a outra loja depois, numa ligação a cada poucos segundos.`, `The ${b.name.en} sold the special at once, looking only at its own board. The cook tells the other store later, in a call every few seconds.`),
                  L('Else → Latência (EL): a escrita é confirmada localmente sem esperar a outra réplica; a replicação é assíncrona. Resposta rápida, mas as réplicas divergem por um tempo.', 'Else → Latency (EL): the write is acknowledged locally without waiting for the other replica; replication is async. Fast response, but replicas diverge for a while.'),
                  'info',
                  30,
                );
            } else refuse(b, c, L('O especial esgotou, desculpe!', 'The special is sold out, sorry!'));
            free();
          }),
        );
        return;
      }
      b.mgr.say(L(`Especial? Deixa eu confirmar com a ${b.other.name.pt}.`, `The special? Let me check with the ${b.other.name.en}.`), 1.6);
      b.mgr.then(
        go(...b.mgrToPhone),
        run(() =>
          requestCall(b, b.mgr, (ok) => {
            let result: 'ok' | 'dead' | 'out' = 'dead';
            if (ok) {
              if (N.sold + S.sold < BATCH) {
                b.sold++;
                N.board = S.board = BATCH - N.sold - S.sold;
                w.puff('chalk', P(2.4, 1.1), 1.6, 4);
                w.puff('chalk', P(13.6, 1.1), 1.6, 4);
                b.other.cook.say(L(`Anotado aqui: restam ${N.board}.`, `Noted here: ${N.board} left.`), 1.4);
                result = 'ok';
              } else result = 'out';
            }
            b.mgr.now(
              go(...b.mgrBack),
              run(() => {
                if (result === 'ok') {
                  giveSpecial(b, c);
                  w.narrate(
                    'ec',
                    L(`Cada especial da ${b.name.pt} só sai depois da ligação: as duas lousas riscadas juntas. O cliente esperou ${Math.round(w.t - c.data.front)} s no balcão.`, `Every special at the ${b.name.en} leaves only after the call: both boards crossed off together. The customer waited ${Math.round(w.t - c.data.front)} s at the counter.`),
                    L('Else → Consistência (EC): mesmo sem partição, cada escrita espera a confirmação síncrona da outra réplica. Nunca há furo, mas toda venda paga a ida e volta da rede.', 'Else → Consistency (EC): even without a partition every write waits for the other replica’s synchronous ack. No shortfall ever, but each sale pays the network round trip.'),
                    'info',
                    30,
                  );
                } else if (result === 'out') refuse(b, c, L('O lote especial acabou nas duas lojas.', 'The special batch is gone in both stores.'));
                else {
                  refuse(b, c, L(`Sem falar com a ${b.other.name.pt} eu não vendo o especial. Quer o clássico?`, `I can’t sell the special without reaching the ${b.other.name.en}. Want the classic?`));
                  w.narrate(
                    'cp-refuse',
                    L(`O telefone está mudo. O gerente da ${b.name.pt} recusa o especial para não furar o estoque, mesmo com carne na lousa.`, `The phone is dead. The ${b.name.en} manager refuses the special so as not to oversell, even with patties on the board.`),
                    L('Partição + CP: o nó que não alcança a outra réplica rejeita a escrita. Consistência preservada, disponibilidade perdida para essa operação.', 'Partition + CP: the node that can’t reach the other replica rejects the write. Consistency preserved, availability lost for that operation.'),
                    'bad',
                    8,
                  );
                }
                free();
              }),
            );
          }),
        ),
      );
    };

    const startSync = (b: Branch) => {
      b.cookBusy = true;
      b.cook.now(
        go(...b.cookToPhone),
        run(() =>
          requestCall(b, b.cook, (ok) => {
            if (ok) {
              const n = b.pending + b.other.pending;
              b.cook.say(L(`Vendi ${b.pending}; você vendeu ${b.other.pending}. Riscando.`, `I sold ${b.pending}; you sold ${b.other.pending}. Crossing off.`), 1.4);
              const wasCut = cutAt >= 0;
              if (wasCut) {
                cutAt = -1;
                w.narrate(
                  'reconnect',
                  L('Primeira ligação depois do conserto: cada loja conta o que vendeu sozinha e as duas lousas voltam a mostrar o mesmo número.', 'First call after the repair: each store reports what it sold alone and both boards show the same number again.'),
                  L('Fim da partição: as réplicas trocam as escritas pendentes e convergem. Se o invariante foi violado, entra a compensação.', 'Partition healed: replicas exchange pending writes and converge. If the invariant was broken, compensation kicks in.'),
                  'good',
                  4,
                );
              }
              syncBoards();
              if (!wasCut && n)
                w.narrate(
                  'sync',
                  L(`Ligação de rotina: as lojas trocam quantos especiais venderam desde a última conversa (${n}) e riscam as duas lousas.`, `Routine call: the stores swap how many specials they sold since the last chat (${n}) and cross off both boards.`),
                  L('Replicação assíncrona em lote: as escritas locais são propagadas depois. Entre uma ligação e outra existe uma janela em que as réplicas discordam.', 'Batched async replication: local writes are propagated later. Between calls there is a window where replicas disagree.'),
                  'info',
                  25,
                );
            } else if (wire.cut)
              w.narrate(
                'ap-diverge',
                L(`O cozinheiro da ${b.name.pt} tentou avisar as vendas, mas o fio está cortado. Cada loja segue vendendo pela própria lousa (Norte ${N.board}, Sul ${S.board}) sem saber o que a outra vendeu.`, `The ${b.name.en} cook tried to report sales but the wire is cut. Each store keeps selling from its own board (North ${N.board}, South ${S.board}) without knowing what the other sold.`),
                L('Partição + AP: os dois lados continuam aceitando escritas com base em sua cópia local. Disponibilidade total, mas o estado diverge até a reconciliação.', 'Partition + AP: both sides keep accepting writes from their local copy. Full availability, but state diverges until reconciliation.'),
                'warn',
                10,
              );
            b.nextSync = w.t + w.between(3.5, 5.5);
            b.cook.now(go(...b.cookBack), run(() => (b.cookBusy = false)));
          }),
        ),
      );
    };

    w.narrate(
      'intro',
      CP
        ? L(`Duas filiais separadas pela rua, um lote especial de ${BATCH} carnes e um telefone de parede com fio ligando as duas cozinhas.`, `Two branches across the street, one special batch of ${BATCH} patties and a wired wall phone linking both kitchens.`)
        : L(`Duas filiais separadas pela rua dividem um lote especial de ${BATCH} carnes. Cada uma vende na hora e avisa a outra pelo telefone de fio quando dá.`, `Two branches across the street share a special batch of ${BATCH} patties. Each sells right away and tells the other over the wired phone when it can.`),
      L('Duas réplicas de um mesmo contador de estoque, ligadas por um único canal de rede.', 'Two replicas of the same stock counter, linked by a single network channel.'),
    );

    return {
      act(id) {
        if (id === 'cut' && !wire.cut) {
          wire.cut = true;
          cutAt = w.t;
          w.puff('spark', P(7.8, 1.6), 1.2, 10);
          if (call) endCall(false);
          w.narrate(
            'cut',
            L('Alguém cortou o fio do telefone que atravessa a rua! As duas lojas continuam abertas, mas não conseguem mais se falar.', 'Someone cut the phone wire across the street! Both stores stay open but can no longer talk to each other.'),
            L('Partição de rede (P): os dois nós estão vivos, mas a comunicação entre eles caiu. Agora é preciso escolher: Consistência ou Disponibilidade.', 'Network partition (P): both nodes are alive but the link between them is down. Now you must choose: Consistency or Availability.'),
            'bad',
            2,
          );
        }
        if (id === 'fix' && wire.cut && !repair) {
          const r = staff(w, 'stock', P(8, 10.8), 2.4);
          r.data.name = L('Técnico da companhia telefônica', 'Phone company technician');
          repair = r;
          r.hold('box', COLORS.mustard);
          r.say(L('Vim consertar o fio!', 'Here to fix the wire!'), 1.6);
          r.then(
            go(P(8, 2.4)),
            wait(2.4, 'work'),
            run(() => {
              wire.cut = false;
              w.puff('spark', P(7.8, 1.6), 1.2, 4);
              r.say(L('Linha de volta!', 'Line is back!'), 1.4);
              w.narrate(
                'fixed',
                L('O técnico emendou o fio. O telefone volta a dar linha entre as duas lojas.', 'The technician spliced the wire. The phone between both stores has a dial tone again.'),
                L('A partição terminou: agora as réplicas podem voltar a coordenar (CP) ou reconciliar o que divergiu (AP).', 'The partition is over: replicas can coordinate again (CP) or reconcile what diverged (AP).'),
                'good',
                2,
              );
            }),
            go(P(8, 10.8)),
            run(() => {
              r.gone = true;
              repair = null;
            }),
          );
        }
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 1.5); n > 0; n--) {
          const b = w.chance(0.5) ? N : S;
          if (b.line.length >= 5) continue;
          const c = walker(w, b.side);
          c.data.special = w.chance(0.75);
          c.then(
            go(b.door, b.inside),
            run(() => {
              b.line.join(c);
              if (c.data.special) c.think('⭐', 1.6);
            }),
          );
        }
        if (call && call.stage === 'talk') {
          call.t -= dt;
          if (call.t <= 0) endCall(true);
        }
        for (const b of branches) {
          if (!b.busy && b.vouchers.length) {
            const c = b.vouchers.shift()!;
            if (!c.gone) {
              b.busy = true;
              const seat = c.data.seat as { x: number; y: number };
              const spot = P(b.seatIn + (b === N ? 0.45 : -0.45), seat.y - 0.15);
              b.mgr.hold('card', COLORS.mustard);
              b.mgr.now(
                go(P(b.aisle, 2.55), spot),
                run(() => {
                  b.mgr.say(L('Desculpe, o especial acabou antes do seu! Vai o clássico, a diferença de volta e um vale.', 'Sorry, the special ran out before yours! Here’s the classic, the difference back and a voucher.'), 2.2);
                  b.mgr.drop();
                  c.hold('card', COLORS.mustard);
                  c.think('🎟️', 1.6);
                  c.mood = 'ok';
                  c.data.vouchered = true;
                }),
                wait(1.6, 'talk'),
                go(P(b.aisle, 2.55), b.mgrHome),
                run(() => (b.busy = false)),
              );
            }
          }
          if (!b.busy) {
            const c = b.line.frontReady();
            if (c) startService(b, c);
          }
          if (!CP && !b.cookBusy && b.pending > 0 && w.t >= b.nextSync) startSync(b);
          for (const c of [...b.line.members]) {
            if (c.data.front !== undefined) continue;
            if (patience(w, c, 18, dt) && c.data.waited > 28) {
              b.line.leave(c);
              c.data.done = true;
              refused++;
              leave(b, c);
            }
          }
          const fresh = b.board;
          const total = N.sold + S.sold;
          const stale = b.board !== Math.max(0, BATCH - total);
          b.chalk.stale = stale;
          b.chalk.lines = [
            { t: L(`Restam: ${fresh}`, `Left: ${fresh}`), c: fresh === 0 ? '#ff9a7a' : stale ? '#f6e7a8' : undefined },
            { t: L(`Vendidos aqui: ${b.sold}`, `Sold here: ${b.sold}`) },
            wire.cut ? { t: L('☎ mudo', '☎ dead'), c: '#ff9a7a' } : { t: L('☎ com linha', '☎ dial tone'), c: '#9be59b' },
          ];
        }
        // fresh batch from the supplier once both boards agree it is gone
        const total = N.sold + S.sold;
        if (restockAt < 0 && total >= BATCH && !wire.cut && !N.pending && !S.pending && !call) restockAt = w.t + 6;
        if (restockAt >= 0 && w.t >= restockAt) {
          restockAt = -1;
          N.sold = S.sold = N.pending = S.pending = 0;
          N.board = S.board = BATCH;
          compensated = 0;
          sales.length = 0;
          for (const b of branches) {
            b.cook.say(L(`Chegou lote novo: ${BATCH} especiais!`, `New batch in: ${BATCH} specials!`), 1.6);
            w.puff('chalk', P(b === N ? 2.4 : 13.6, 1.1), 1.6, 6);
          }
          w.narrate(
            'restock',
            L(`O fornecedor entregou um novo lote especial. As duas lousas voltam para ${BATCH}.`, `The supplier delivered a new special batch. Both boards are back to ${BATCH}.`),
            L('Novo valor escrito nas duas réplicas a partir de um estado já reconciliado.', 'A new value written to both replicas from an already reconciled state.'),
            'info',
            10,
          );
        }
        const real = Math.max(0, BATCH - total);
        const short = Math.max(0, total - BATCH);
        w.stat('real', L('Carnes do lote na câmara', 'Batch patties in the cooler'), real, short ? 'bad' : real === 0 ? 'warn' : 'good');
        if (short) w.stat('short', L('Vendidos sem carne', 'Sold with no patty left'), short, 'bad');
        w.stat('boards', L('Lousas (Norte · Sul)', 'Boards (North · South)'), `${N.board} · ${S.board}`, N.board !== S.board ? 'warn' : undefined);
        w.stat('specials', L('Especiais vendidos', 'Specials sold'), specials, 'good');
        w.stat('wait', L('Espera do especial no balcão', 'Special wait at the counter'), specials ? `${(waitSum / specials).toFixed(1)} s` : '—');
        w.stat('refused', L('Recusados / desistiram', 'Refused / gave up'), refused, refused ? 'bad' : undefined);
        w.stat('vouchers', L('Vales-lanche de desculpas', 'Apology vouchers'), vouchers, vouchers ? 'bad' : undefined);
      },
    };
  },
};

// ------------------------------------------------------------------ replication (master notebook → wall chalkboards)
interface Version {
  v: number;
  price: number;
}

export const lousas: ScenarioDef = {
  id: 'lousas',
  group: 'equipe',
  icon: '🧑‍🏫',
  title: L('O Caderno Mestre e as três lousas', 'The master notebook and three chalkboards'),
  simulators: ['replication'],
  concepts: ['Replication', 'Leader / Primary', 'Followers / Replicas', 'Asynchronous vs Synchronous replication', 'Replication lag', 'Stale reads', 'Eventual consistency', 'Failover & lost writes'],
  size: { w: 15, h: 11 },
  modes: [
    {
      id: 'assincrona',
      label: L('Auxiliar vai e o chef segue', 'Helper goes, chef carries on'),
      kitchen: L(
        'O Chef Principal anota cada mudança de preço no Caderno Mestre e responde ao dono na hora: “anotado!”. Um auxiliar sai com o giz atualizando as 3 lousas, uma por uma. Os garçons cobram o que leem na lousa mais próxima — mesmo que o auxiliar ainda não tenha passado por ela.',
        'The Head Chef writes each price change in the Master Notebook and answers the owner right away: “noted!”. A helper walks off with the chalk updating the 3 boards one by one. Waiters charge what they read on the nearest board — even if the helper hasn’t reached it yet.',
      ),
      system: L(
        'Replicação assíncrona: o primário confirma a escrita assim que grava localmente e propaga para as réplicas depois. Escritas rápidas, mas leituras nas réplicas podem ser antigas (replication lag); se o primário cair, o que não foi copiado se perde.',
        'Asynchronous replication: the primary acknowledges a write as soon as it is stored locally and ships it to replicas later. Fast writes, but replica reads can be stale (replication lag); if the primary dies, whatever wasn’t copied is lost.',
      ),
    },
    {
      id: 'sincrona',
      label: L('Chef espera o auxiliar voltar', 'Chef waits for the helper'),
      kitchen: L(
        'O chef só diz “pode cobrar o preço novo” quando o auxiliar volta confirmando as 3 lousas. Até lá, o dono espera ao lado da bancada e a próxima mudança fica na fila. Nenhum garçom cobra um preço velho.',
        'The chef only says “charge the new price” once the helper returns confirming all 3 boards. Until then the owner waits by the bench and the next change queues up. No waiter ever charges an old price.',
      ),
      system: L(
        'Replicação síncrona: a escrita só é confirmada depois que todas as réplicas a gravaram. Sem leituras desatualizadas em relação ao que foi confirmado, ao custo de escritas lentas e de travar se uma réplica demorar.',
        'Synchronous replication: a write is acknowledged only after every replica has stored it. No reads older than the last acknowledged write, at the cost of slow writes that stall if any replica is slow.',
      ),
    },
  ],
  actions: [
    { id: 'price', icon: '✏️', label: L('Mudar preço do X-Burguer', 'Change the X-Burger price') },
    { id: 'chat', icon: '💬', label: L('Auxiliar para para conversar', 'Helper stops to chat') },
    { id: 'chef', icon: '🚪', label: L('Chef sai da cozinha', 'Chef leaves the kitchen') },
  ],
  build(w, mode) {
    const SYNC = mode === 'sincrona';
    const s = shop(w, { room: { x: 1, y: 1, w: 13, d: 7 }, sign: L('Hamburgueria Dinamos', 'Dinamos Burgers'), windows: [6.8] });
    s.roomProp.zones = [{ x: 1, y: 1, w: 4, d: 2, floor: 'kitchen' }];
    w.add({ kind: 'griddle', x: 1, y: 1, patties: [{ c: 0.4 }, { c: 0.7 }] });
    counterRow(w, 2, 1, 2, 'x', 'wood');
    const book = w.add<Prop>({ kind: 'book', x: 2, y: 1, z: 0.9, label: L('Mestre', 'Master'), lines: 2, color: '#7a3b2e' });
    w.add({ kind: 'sign', x: 1.3, y: 1, z: 1.8, len: 2.8, text: L('Caderno Mestre', 'Master Notebook') });
    const chef = staff(w, 'chef', P(2.6, 2.4));
    chef.data.name = L('Chef Principal', 'Head Chef');
    const owner = staff(w, 'manager', P(4.6, 2.7));
    owner.data.name = L('Dono da hamburgueria', 'Owner');
    const helper = staff(w, 'runner', P(3.7, 2.4), 2.6);
    helper.data.name = L('Auxiliar do giz', 'Chalk helper');
    const HOME = { chef: P(2.6, 2.4), helper: P(3.7, 2.4), owner: P(4.6, 2.7) };

    const boards = [
      { spot: P(6.2, 1.8), prop: w.add<Prop>({ kind: 'chalk', x: 5.2, y: 1, len: 2, h: 1.0, z: 1.1, lines: [] }), v: 1, price: 22 },
      { spot: P(10.6, 1.8), prop: w.add<Prop>({ kind: 'chalk', x: 9.6, y: 1, len: 2, h: 1.0, z: 1.1, lines: [] }), v: 1, price: 22 },
      { spot: P(12.7, 6.75), prop: w.add<Prop>({ kind: 'chalk', x: 12, y: 6, len: 1.4, h: 0.9, z: 0.75, standing: true, lines: [] }), v: 1, price: 22 },
    ];
    const refSign = w.add<Prop>({ kind: 'sign', x: 5.4, y: 1, z: 2.12, len: 1.6, h: 0.22, size: 6, color: '#2f6b3a', text: L('Referência', 'Reference'), up: false });

    const tables: { tx: number; ty: number; seat: Vec; busy: boolean }[] = [];
    for (const ty of [4.2, 5.9])
      for (const tx of [4.2, 6.4, 9.0]) {
        w.add({ kind: 'table', x: tx, y: ty, color: COLORS.red });
        tables.push({ tx, ty, seat: P(tx + 0.5, ty + 1.15), busy: false });
      }
    w.add({ kind: 'plant', x: 1.1, y: 6.8 });
    w.add({ kind: 'plant', x: 13, y: 3.6 });

    let master: Version = { v: 1, price: 22 };
    let committed: Version = { v: 1, price: 22 };
    let delivered = 1;
    let reqs = 0;
    let writeT = -1;
    let chefAway = false;
    let awaitingAck = false;
    let wrong = 0;
    let diff = 0;
    let served = 0;
    let changes = 0;

    // ---- helper: one trip past the three boards
    const H = { out: false, plan: [] as { p: Vec; board?: number }[], i: 0, carry: null as Version | null, workT: 0, chatUntil: -1 };
    const depart = () => {
      H.out = true;
      H.carry = { ...master };
      delivered = master.v;
      H.i = 0;
      H.workT = 0;
      H.plan = [
        { p: boards[0].spot, board: 0 },
        { p: boards[1].spot, board: 1 },
        { p: P(13.7, 2.4) },
        { p: P(13.7, 6.75) },
        { p: boards[2].spot, board: 2 },
        { p: P(13.7, 6.75) },
        { p: P(13.7, 3.2) },
        { p: P(3.7, 3.2) },
        { p: HOME.helper },
      ];
      helper.hold('chalk', COLORS.white);
      helper.say(L(`X-Burguer agora R$ ${master.price}!`, `X-Burger is now R$ ${master.price}!`), 1.6);
    };
    const backHome = () => {
      H.out = false;
      helper.drop();
      if (SYNC && H.carry && boards.every((b) => b.v >= H.carry!.v)) {
        if (!chefAway && H.carry.v > committed.v) {
          committed = { ...H.carry };
          awaitingAck = false;
          chef.say(L('Agora sim: pode cobrar o preço novo.', 'Now it’s official: charge the new price.'), 1.8);
          owner.drop();
          w.narrate(
            'sync-ack',
            L(`O auxiliar voltou: “as 3 lousas dizem R$ ${H.carry.price}”. Só agora o chef confirma ao dono, que esperou a volta inteira ao lado da bancada.`, `The helper is back: “all 3 boards say R$ ${H.carry.price}”. Only now does the chef confirm to the owner, who waited the whole round by the bench.`),
            L('Escrita síncrona confirmada: o ack ao cliente só sai depois que todas as réplicas responderam. A latência da escrita é a da réplica mais lenta.', 'Synchronous write acknowledged: the client ack is sent only after every replica responded. Write latency is that of the slowest replica.'),
            'good',
            10,
          );
        }
      }
      H.carry = null;
    };

    const nearBoards = (p: Vec) => {
      const d = boards.map((b) => dist(b.spot, p));
      const best = Math.min(...d);
      const ok = boards.map((_, i) => i).filter((i) => d[i] <= best + 2.5);
      return w.pick(ok);
    };

    const waiters = [P(5.6, 3.3), P(11.0, 3.3)].map((home) => {
      const a = staff(w, 'waiter', home);
      return { a, home, busy: false };
    });

    const routeTo = (from: Vec, k: number): Vec[] =>
      k === 2 ? [P(from.x, 7.55), P(12.7, 7.55), boards[2].spot] : [P(from.x, 3.2), P(boards[k].spot.x, 3.2), boards[k].spot];

    const serve = (wt: (typeof waiters)[number], t: (typeof tables)[number], c: Actor) => {
      wt.busy = true;
      c.data.state = 'ordering';
      const side = P(t.tx + 1.2, t.seat.y - 0.1);
      const k = nearBoards(t.seat);
      const there = routeTo(side, k);
      const back = [...there].reverse().slice(1).concat(side);
      let read: Version = { v: 0, price: 0 };
      wt.a.now(
        go(P(wt.a.x, 3.2), P(side.x, 3.2), side),
        wait(0.8, 'talk'),
        run(() => c.say(L('Um X-Burguer, por favor.', 'One X-Burger, please.'), 1.2)),
        go(...there),
        wait(0.9, 'count'),
        run(() => {
          const b = boards[k];
          read = { v: b.v, price: b.price };
          wt.a.think('🔍', 0.9);
          if (b.v < committed.v && b.price !== committed.price && H.out)
            w.narrate(
              'stale-read',
              L(`O garçom leu R$ ${b.price} na Lousa ${k + 1}, mas o Caderno Mestre já diz R$ ${committed.price}: o auxiliar com o giz ainda está no meio do caminho.`, `The waiter read R$ ${b.price} on Board ${k + 1}, but the Master Notebook already says R$ ${committed.price}: the chalk helper is still on his way.`),
              L('Leitura desatualizada (stale read): a réplica ainda não recebeu a última escrita confirmada pelo primário. É o replication lag visível para o usuário.', 'Stale read: the replica hasn’t received the primary’s latest acknowledged write yet. That’s replication lag made visible to the user.'),
              'warn',
              8,
            );
        }),
        go(...back),
        wait(0.5, 'talk'),
        run(() => {
          c.drop().hold('tray', COLORS.red);
          w.puff('coin', c.pos, 1, 3);
          served++;
          const right = committed.price;
          if (read.v < committed.v && read.price !== right) {
            wrong++;
            diff += read.price - right;
            wt.a.say(L(`X-Burguer, R$ ${read.price}.`, `X-Burger, R$ ${read.price}.`), 1.4);
            w.narrate(
              'wrong-price',
              L(
                `Cliente pagou R$ ${read.price} por um X-Burguer que já custava R$ ${right}. ${read.price < right ? `O caixa perdeu R$ ${right - read.price}.` : `Cobrou R$ ${read.price - right} a mais — vai dar reclamação.`}`,
                `A customer paid R$ ${read.price} for an X-Burger that already cost R$ ${right}. ${read.price < right ? `The till lost R$ ${right - read.price}.` : `Overcharged by R$ ${read.price - right} — expect a complaint.`}`,
              ),
              L('Decisão tomada sobre dado antigo: com replicação assíncrona, ler da réplica é rápido e escala, mas exige tolerar (ou mascarar) a inconsistência temporária.', 'Decision made on old data: with async replication, reading from a replica is fast and scales, but you must tolerate (or hide) temporary inconsistency.'),
              'bad',
              6,
            );
            if (read.price > right) c.mood = 'angry';
          } else wt.a.say(L(`X-Burguer, R$ ${read.price}. Bom apetite!`, `X-Burger, R$ ${read.price}. Enjoy!`), 1.2);
          c.data.state = 'eating';
          c.then(
            wait(w.between(4, 6), 'eat'),
            run(() => {
              t.busy = false;
              c.drop();
              s.out(c, [P(t.tx + 1.25, t.seat.y), P(t.tx + 1.25, 7.55)]);
            }),
          );
        }),
        go(P(side.x, 3.2), wt.home),
        run(() => (wt.busy = false)),
      );
    };

    const request = () => {
      if (reqs >= 4) return;
      reqs++;
      owner.hold('clipboard');
      owner.say(L('Chef, muda o preço do X-Burguer!', 'Chef, change the X-Burger price!'), 1.6);
      if (SYNC && (H.out || awaitingAck || reqs > 1))
        w.narrate(
          'sync-queue',
          L(`O dono pediu outra mudança, mas o chef não aceita enquanto o auxiliar não voltar das lousas. Pedidos esperando: ${reqs}.`, `The owner asked for another change, but the chef won’t take it until the helper is back from the boards. Changes waiting: ${reqs}.`),
          L('Com replicação síncrona, a vazão de escritas fica limitada pela volta completa às réplicas: novas escritas enfileiram atrás da anterior.', 'With synchronous replication write throughput is bounded by the full round trip to the replicas: new writes queue behind the previous one.'),
          'warn',
          12,
        );
    };

    const chefLeaves = () => {
      if (chefAway) return;
      chefAway = true;
      writeT = -1;
      book.hidden = true;
      chef.hold('book', '#7a3b2e');
      chef.say(L('Vou ao banco, já volto!', 'Off to the bank, back soon!'), 1.6);
      const best = boards.reduce((p, q) => (q.v > p.v ? q : p));
      const ref = boards.indexOf(best);
      const reach = Math.max(best.v, H.carry?.v ?? 0);
      const lost = master.v - reach;
      refSign.up = true;
      refSign.x = best.prop.x + (ref === 2 ? 0 : 0.2);
      refSign.y = best.prop.y;
      refSign.z = ref === 2 ? 1.75 : 2.12;
      chef.now(
        go(P(2.6, 3.2), P(7.5, 3.2), s.inside, s.door, P(4, s.walk + 0.3)),
        wait(9, 'idle'),
        go(s.door, s.inside, P(7.5, 3.2), P(2.6, 3.2), HOME.chef),
        run(() => {
          chefAway = false;
          refSign.up = false;
          book.hidden = false;
          chef.drop();
          const top = boards.reduce((p, q) => (q.v > p.v ? q : p));
          const had = master.v;
          master = { v: top.v, price: top.price };
          if (!SYNC || boards.every((b) => b.v >= master.v)) {
            committed = { ...master };
            awaitingAck = false;
            if (!reqs) owner.drop();
          }
          delivered = Math.min(...boards.map((b) => b.v));
          book.lines = 1 + master.v;
          if (had > master.v) chef.say(L('Risquei do caderno a mudança que nenhuma lousa tinha.', 'I crossed out the change no board had.'), 2);
          else chef.say(L('Copiei a lousa de referência no caderno.', 'Copied the reference board into the notebook.'), 1.8);
        }),
      );
      w.narrate(
        'failover',
        lost > 0
          ? L(`O chef saiu levando o Caderno Mestre. A lousa mais atualizada (Lousa ${ref + 1}) vira a referência — mas a última mudança de preço só estava no caderno: ninguém mais sabe dela.`, `The chef left with the Master Notebook. The most up-to-date board (Board ${ref + 1}) becomes the reference — but the latest price change was only in the notebook: nobody else knows it.`)
          : L(`O chef saiu levando o Caderno Mestre. A lousa mais atualizada (Lousa ${ref + 1}) vira a referência e nada se perdeu.`, `The chef left with the Master Notebook. The most up-to-date board (Board ${ref + 1}) becomes the reference and nothing was lost.`),
        lost > 0
          ? L(`Failover com replicação assíncrona: promove-se a réplica mais adiantada, e as ${lost} escrita(s) já confirmadas que não tinham sido replicadas são perdidas.`, `Failover with async replication: the most advanced replica is promoted, and the ${lost} acknowledged write(s) that hadn’t been replicated are lost.`)
          : L(SYNC ? 'Failover com replicação síncrona: toda escrita confirmada já está em todas as réplicas, então qualquer uma pode assumir sem perda.' : 'Failover: a réplica mais adiantada é promovida; desta vez não havia escrita pendente.', SYNC ? 'Failover with synchronous replication: every acknowledged write is already on all replicas, so any of them can take over without loss.' : 'Failover: the most advanced replica is promoted; this time no write was pending.'),
        lost > 0 ? 'bad' : 'info',
        2,
      );
    };

    w.narrate(
      'intro',
      L('O Chef Principal guarda os preços no Caderno Mestre. Três lousas espalhadas pelo salão copiam o caderno; os garçons leem a mais próxima para cobrar.', 'The Head Chef keeps prices in the Master Notebook. Three boards around the salon copy the notebook; waiters read the nearest one to charge.'),
      L('Um primário (caderno) e três réplicas de leitura (lousas). O auxiliar com o giz é o canal de replicação.', 'One primary (notebook) and three read replicas (boards). The chalk helper is the replication channel.'),
    );

    return {
      act(id) {
        if (id === 'price') request();
        if (id === 'chef') chefLeaves();
        if (id === 'chat' && H.out && H.chatUntil < w.t) {
          H.chatUntil = w.t + 7;
          helper.path = [];
          helper.say(L('E o jogo de ontem, hein?', 'How about last night’s game?'), 2.4);
          w.narrate(
            'chat',
            L('O auxiliar parou no meio do salão para conversar com um cliente. As lousas que faltam continuam com o preço antigo.', 'The helper stopped in the middle of the salon to chat with a customer. The remaining boards keep the old price.'),
            L('Réplica lenta ou rede congestionada: o replication lag cresce. Em modo assíncrono as leituras ficam mais velhas; em modo síncrono as escritas travam esperando.', 'Slow replica or congested link: replication lag grows. In async mode reads get staler; in sync mode writes stall waiting.'),
            'warn',
            3,
          );
        }
      },
      tick(dt) {
        w.every('owner-asks', 13, request);
        // chef writes the next change into the notebook
        const canWrite = !chefAway && reqs > 0 && writeT < 0 && (!SYNC || (!H.out && !awaitingAck));
        if (canWrite) {
          writeT = 1.2;
          chef.pose = 'work';
        }
        if (writeT >= 0 && !chefAway) {
          writeT -= dt;
          if (writeT < 0) {
            chef.pose = undefined;
            reqs--;
            const prices = [18, 19, 21, 22, 24, 26, 28].filter((p) => p !== master.price);
            master = { v: master.v + 1, price: w.pick(prices) };
            book.lines = 1 + master.v;
            changes++;
            if (!SYNC) {
              committed = { ...master };
              chef.say(L(`Anotado: R$ ${master.price}!`, `Noted: R$ ${master.price}!`), 1.2);
              if (!reqs) owner.drop();
              w.narrate(
                'async-write',
                L(`O chef anotou R$ ${master.price} no Caderno Mestre e já disse ao dono que está valendo. As lousas só mudam quando o auxiliar passar por elas.`, `The chef wrote R$ ${master.price} in the Master Notebook and told the owner it’s in force. The boards only change when the helper walks past them.`),
                L('Escrita confirmada só no primário: baixa latência para o cliente; a replicação segue em segundo plano.', 'Write acknowledged on the primary only: low latency for the client; replication follows in the background.'),
                'info',
                20,
              );
            } else {
              awaitingAck = true;
              chef.say(L(`R$ ${master.price} a lápis. Só confirmo quando as 3 lousas tiverem.`, `R$ ${master.price} in pencil. I’ll confirm once all 3 boards have it.`), 1.8);
              owner.think('⏳', 2);
              w.narrate(
                'sync-write',
                L(`O chef escreveu R$ ${master.price} a lápis e mandou o auxiliar às lousas. O dono fica parado ao lado da bancada esperando a confirmação.`, `The chef pencilled in R$ ${master.price} and sent the helper to the boards. The owner stands by the bench waiting for the confirmation.`),
                L('Escrita síncrona em andamento: o primário só responde ao cliente depois do ack de todas as réplicas.', 'Synchronous write in flight: the primary answers the client only after every replica acks.'),
                'info',
                20,
              );
            }
          }
        }
        if (!SYNC && !reqs && owner.carry && writeT < 0) owner.drop();
        // helper trip
        if (!H.out) {
          if (master.v > delivered && helper.near(HOME.helper, 0.2)) depart();
        } else if (H.chatUntil > w.t) {
          helper.pose = 'talk';
        } else {
          if (helper.pose === 'talk') helper.pose = undefined;
          const st = H.plan[H.i];
          if (st && !helper.near(st.p, 0.12)) {
            if (!helper.path.length) helper.walkTo(st.p);
          } else if (st && st.board !== undefined) {
            H.workT += dt;
            helper.pose = 'work';
            if (H.workT >= 1.0) {
              const b = boards[st.board];
              if (H.carry && H.carry.v > b.v) {
                b.v = H.carry.v;
                b.price = H.carry.price;
              }
              w.puff('chalk', P(b.prop.x + 0.8, b.prop.y + 0.1), (b.prop.z as number) + 0.6, 6);
              H.workT = 0;
              helper.pose = undefined;
              H.i++;
            }
          } else if (st) H.i++;
          if (H.i >= H.plan.length) backHome();
        }
        // customers take a table
        for (let n = w.arrivals(dt, 0.85); n > 0; n--) {
          const t = tables.find((q) => !q.busy) ? w.pick(tables.filter((q) => !q.busy)) : null;
          if (!t) continue;
          t.busy = true;
          const c = s.customer();
          c.data.state = 'walking';
          c.then(
            go(s.door, s.inside, P(t.tx + 1.25, 7.55), P(t.tx + 1.25, t.seat.y), t.seat),
            run(() => {
              c.data.state = 'waiting';
              c.data.table = t;
            }),
          );
        }
        for (const wt of waiters) {
          if (wt.busy) continue;
          const t = tables.find((q) => q.busy && w.actors.some((a) => a.data.table === q && a.data.state === 'waiting'));
          if (!t) continue;
          const c = w.actors.find((a) => a.data.table === t && a.data.state === 'waiting')!;
          serve(wt, t, c);
        }
        // boards
        boards.forEach((b, i) => {
          const stale = b.v < committed.v;
          b.prop.stale = stale;
          b.prop.title = L(`Lousa ${i + 1}`, `Board ${i + 1}`);
          b.prop.lines = [
            { t: L(`X-Burguer R$ ${b.price}`, `X-Burger R$ ${b.price}`), c: stale ? '#ffb38a' : '#f4f4ee' },
            { t: L('Batata R$ 9', 'Fries R$ 9') },
            { t: L(`alteração nº ${b.v}`, `change no. ${b.v}`), c: '#c9c3a0' },
          ];
        });
        const lag = master.v - Math.min(...boards.map((b) => b.v));
        w.stat('master', L('Caderno Mestre', 'Master Notebook'), chefAway ? `🚪 R$ ${master.price}` : `R$ ${master.price}`, chefAway ? 'warn' : undefined);
        w.stat('boards', L('Lousas 1 · 2 · 3', 'Boards 1 · 2 · 3'), boards.map((b) => `R$ ${b.price}`).join(' · '), lag ? 'warn' : 'good');
        w.stat('lag', L('Mudanças ainda fora das lousas', 'Changes not yet on all boards'), lag, lag > 1 ? 'bad' : lag ? 'warn' : 'good');
        w.stat('wrong', L('Cobranças com preço velho', 'Charges at an old price'), wrong, wrong ? 'bad' : 'good');
        w.stat('diff', L('Diferença no caixa', 'Till difference'), `R$ ${diff}`, diff ? 'bad' : undefined);
        if (SYNC) w.stat('queue', L('Pedidos de mudança esperando', 'Price changes waiting'), reqs + (awaitingAck ? 1 : 0), reqs ? 'warn' : undefined);
        w.stat('served', L('Clientes atendidos', 'Customers served'), served, 'good');
        void changes;
      },
    };
  },
};

// ------------------------------------------------------------------ quorum replication (three reservation notebooks)
interface Desk {
  i: number;
  x: number;
  clerk: Actor;
  home: Vec;
  side: Vec;
  book: Prop;
  sign: Prop;
  line: Line;
  closed: boolean;
  v: number;
  holder: string | null;
  n: number;
  cur: Actor | null;
  t: number;
}

interface Entry {
  v: number;
  holder: string | null;
  n?: number;
}

const KIDS = ['Bia', 'Caio', 'Duda', 'Enzo', 'Gabi', 'Hugo', 'Iara', 'Juca', 'Lia', 'Malu', 'Nina', 'Otto', 'Rui', 'Sara', 'Téo', 'Vivi'];

export const tresCadernos: ScenarioDef = {
  id: 'tres-cadernos',
  group: 'equipe',
  icon: '🎂',
  title: L('Três livros de reserva e o último bolo', 'Three booking notebooks and the last cake'),
  simulators: ['quorum-replication'],
  concepts: ['Quorum Replication', 'N / W / R', 'W + R > N overlap', 'Versioning (highest wins)', 'Stale reads', 'Read Repair', 'Write availability vs W'],
  size: { w: 15, h: 11 },
  modes: [
    {
      id: 'w1-r1',
      label: L('1 assinatura, 1 consulta', '1 signature, 1 lookup'),
      kitchen: L(
        'Só existe um bolo de aniversário na vitrine. Para reservá-lo basta assinar 1 dos 3 livros de reserva; para saber se está livre, basta perguntar em 1 balcão. Rápido — mas o balcão consultado pode não saber da reserva feita no outro.',
        'There is only one birthday cake in the display. To book it you sign just 1 of the 3 booking notebooks; to check if it’s free you ask at just 1 counter. Fast — but the counter you ask may not know about the booking made at another.',
      ),
      system: L(
        'N = 3, W = 1, R = 1: W + R = 2 ≤ N, então o conjunto lido pode não cruzar com o escrito. Escritas e leituras rápidas e muito disponíveis, mas leituras desatualizadas são esperadas (e geram reservas em dobro).',
        'N = 3, W = 1, R = 1: W + R = 2 ≤ N, so the read set may miss the write set. Fast, highly available reads and writes, but stale reads are expected (and cause double bookings).',
      ),
    },
    {
      id: 'w2-r2',
      label: L('2 assinaturas, 2 consultas', '2 signatures, 2 lookups'),
      kitchen: L(
        'Reservar exige assinatura em 2 livros; consultar exige olhar 2 livros e ficar com o número de reserva mais alto. Como 2 + 2 é mais que 3, pelo menos um livro consultado sempre tem a reserva mais nova.',
        'Booking needs signatures in 2 notebooks; checking means looking at 2 and keeping the highest booking number. Since 2 + 2 is more than 3, at least one notebook you read always has the newest booking.',
      ),
      system: L(
        'N = 3, W = 2, R = 2: W + R > N garante interseção entre quórum de escrita e de leitura; com versões, a leitura sempre retorna o último valor. Tolera 1 nó fora tanto para ler quanto para escrever.',
        'N = 3, W = 2, R = 2: W + R > N guarantees the write and read quorums intersect; with versions, a read always returns the latest value. Tolerates 1 node down for both reads and writes.',
      ),
    },
    {
      id: 'w3-r1',
      label: L('3 assinaturas, 1 consulta', '3 signatures, 1 lookup'),
      kitchen: L(
        'Toda reserva precisa da assinatura dos 3 livros; consultar basta 1. As consultas são rápidas e sempre certas, mas se um balcão fecha, ninguém mais consegue reservar — nem a padeira consegue anunciar um bolo novo.',
        'Every booking needs all 3 notebooks to sign; checking needs just 1. Lookups are fast and always right, but if one counter closes nobody can book — not even the baker can announce a new cake.',
      ),
      system: L(
        'N = 3, W = 3, R = 1: leituras baratas e consistentes (toda réplica tem a última escrita), mas a escrita exige todas as réplicas — um único nó fora deixa o sistema indisponível para escrita.',
        'N = 3, W = 3, R = 1: cheap, consistent reads (every replica has the latest write), but writes need every replica — a single node down makes the system unavailable for writes.',
      ),
    },
  ],
  actions: [
    { id: 'close', icon: '🚫', label: L('Fechar o balcão 3', 'Close counter 3') },
    { id: 'open', icon: '✅', label: L('Reabrir o balcão 3', 'Reopen counter 3') },
  ],
  build(w, mode) {
    const [W, R] = mode === 'w1-r1' ? [1, 1] : mode === 'w2-r2' ? [2, 2] : [3, 1];
    const s = shop(w, { room: { x: 1, y: 1, w: 13, d: 7 }, sign: L('Confeitaria Dinamos', 'Dinamos Bakery'), floor: 'wood' });
    s.roomProp.zones = [{ x: 1, y: 1, w: 13, d: 1, floor: 'tile' }];
    w.add({ kind: 'door', x: 8.6, y: 1, len: 0.9, label: L('Copa', 'Staff') });
    w.add({ kind: 'oven', x: 13, y: 1, loaves: 2 });
    const cakeTable = w.add<Prop>({ kind: 'table', x: 12.6, y: 4.6, cloth: true, items: ['dessert'] });
    w.add({ kind: 'sign', x: 12.2, y: 4.6, z: 1.55, len: 1.8, text: L('Último bolo do dia', 'Last cake of the day') });
    const PICK = P(13.1, 5.95);
    w.add({ kind: 'plant', x: 1.1, y: 6.8 });
    w.add({ kind: 'bench', x: 2, y: 6.8, w: 2 });
    const WAIT_SPOT = P(3, 6.6);
    const baker = staff(w, 'baker', P(13.5, 2.4));
    baker.data.name = L('Padeira', 'Baker');

    const desks: Desk[] = [2, 6, 10].map((x, i) => {
      counterRow(w, x, 2, 2, 'x', 'wood');
      w.add({ kind: 'sign', x: x + 0.2, y: 1, z: 1.75, len: 1.6, text: L(`Balcão ${i + 1}`, `Counter ${i + 1}`) });
      const book = w.add<Prop>({ kind: 'book', x, y: 2, z: 0.9, label: 'nº 1', lines: 3, color: COLORS.lettuce });
      const sign = w.add<Prop>({ kind: 'sign', x: x + 0.7, y: 2.2, z: 0.95, len: 1.2, h: 0.28, size: 6.5, color: '#a3262a', hang: false, up: false, text: L('Fechado', 'Closed') });
      const home = P(x + 1, 1.55);
      const clerk = staff(w, 'host', home);
      clerk.data.name = L(`Atendente do Balcão ${i + 1}`, `Counter ${i + 1} clerk`);
      const line = new Line([P(x + 1, 3.4), P(x + 1, 4.1), P(x + 1, 4.8), P(x + 1, 5.5), P(x + 1, 6.2)], 0.7);
      return { i, x, clerk, home, side: P(x + 2.3, 2.5), book, sign, line, closed: false, v: 1, holder: null, n: 0, cur: null, t: 0 };
    });

    let truth: Entry = { v: 1, holder: null };
    let done: Entry = { v: 1, holder: null };
    let cake = true;
    let delivered = 0;
    let stale = 0;
    let doubles = 0;
    let blocked = 0;
    let repairs = 0;
    let nextBake = 0;
    let bakerBusy = false;
    let names = 0;
    let repairsDue: { at: number; d: Desk; e: Entry }[] = [];

    const entryText = (e: Entry) => (e.holder ? L(`nº ${e.v}: reservado (${e.holder})`, `no. ${e.v}: booked (${e.holder})`) : L(`nº ${e.v}: livre`, `no. ${e.v}: free`));

    const writeBook = (d: Desk, e: Entry) => {
      if (e.v >= d.v) {
        d.v = e.v;
        d.holder = e.holder;
        d.n = e.n ?? 0;
      }
      if (e.v > truth.v) truth = { ...e };
      w.puff('chalk', P(d.x + 0.5, 2.5), 1.0, 3);
    };

    const leave = (c: Actor) => {
      c.drop();
      s.out(c);
    };

    const openDesks = () => desks.filter((d) => !d.closed);
    const pickDesks = (n: number, avoid: number[] = []) => {
      const open = openDesks().filter((d) => !avoid.includes(d.i));
      const order = [...open].sort(() => w.random() - 0.5).slice(0, n);
      return order.sort((p, q) => p.x - q.x).map((d) => d.i);
    };

    const goBlocked = (c: Actor): void => {
      if (!c.data.blockedOnce) blocked++;
      c.data.blockedOnce = true;
      const visited = c.data.visited as number[];
      const need = () => (c.data.phase === 'write' ? W - visited.length : R - visited.length);
      const canGo = () => desks.filter((d) => !d.closed && !visited.includes(d.i)).length >= need();
      c.say(L(`Preciso de ${W} assinaturas e só há ${openDesks().length} balcões abertos! Vou esperar.`, `I need ${W} signatures and only ${openDesks().length} counters are open! I’ll wait.`), 2.2);
      c.mood = 'angry';
      c.now(
        go(P(WAIT_SPOT.x + w.between(-0.8, 0.8), WAIT_SPOT.y)),
        until(() => canGo()),
        run(() => {
          c.mood = 'ok';
          c.data.queue = pickDesks(need(), visited);
          nextVisit(c);
        }),
      );
      w.narrate(
        'blocked',
        L(`Com o Balcão 3 fechado não dá para juntar ${W} assinaturas: a reserva fica travada e o cliente espera no banco.`, `With Counter 3 closed you can’t gather ${W} signatures: the booking is stuck and the customer waits on the bench.`),
        L(`Quórum de escrita inalcançável (W = ${W} com só ${openDesks().length} réplicas vivas): o sistema fica indisponível para escrita. Quanto maior W, menor a tolerância a falhas na escrita.`, `Write quorum unreachable (W = ${W} with only ${openDesks().length} live replicas): the system is unavailable for writes. The higher W, the lower write fault tolerance.`),
        'bad',
        8,
      );
    };

    const finishPhase = (c: Actor): void => {
      if (c.data.phase === 'read') {
        const seen = c.data.seen as Entry;
        // tell stale counters that were consulted (read repair)
        for (const k of c.data.visited as number[]) {
          const d = desks[k];
          if (d.v < seen.v && !d.closed) {
            repairsDue.push({ at: w.t + 1.2, d, e: { ...seen } });
            const last = desks[(c.data.visited as number[])[(c.data.visited as number[]).length - 1]];
            last.clerk.say(L(`Balcão ${d.i + 1}, anota aí: nº ${seen.v}!`, `Counter ${d.i + 1}, write it down: no. ${seen.v}!`), 1.6);
          }
        }
        if (seen.v < done.v) {
          stale++;
          w.narrate(
            'stale',
            L(`O balcão consultado ainda dizia “${entryText(seen).pt}”, mas outro livro já tem “${entryText(done).pt}”. O cliente acredita no que leu.`, `The counter asked still said “${entryText(seen).en}”, but another notebook already has “${entryText(done).en}”. The customer believes what they read.`),
            L('Leitura desatualizada: o quórum de leitura (R) não cruzou com o de escrita (W). Só W + R > N garante que pelo menos uma réplica lida tem a versão mais nova.', 'Stale read: the read quorum (R) didn’t intersect the write quorum (W). Only W + R > N guarantees at least one replica read holds the newest version.'),
            'warn',
            6,
          );
        } else if (R > 1 && (c.data.visited as number[]).length > 1)
          w.narrate(
            'read-max',
            L(`O cliente consultou ${R} livros e ficou com o número de reserva mais alto: “${entryText(seen).pt}”.`, `The customer checked ${R} notebooks and kept the highest booking number: “${entryText(seen).en}”.`),
            L('Leitura por quórum: consulta R réplicas e escolhe a maior versão. Com W + R > N, essa versão é sempre a última escrita.', 'Quorum read: query R replicas and pick the highest version. With W + R > N that version is always the latest write.'),
            'good',
            20,
          );
        if (seen.holder) {
          c.say(L('Ah, já reservaram. Fica pra próxima!', 'Oh, already booked. Next time!'), 1.6);
          leave(c);
          return;
        }
        c.data.phase = 'write';
        c.data.entry = { v: seen.v + 1, holder: c.data.name, n: c.data.ticket } as Entry;
        c.data.visited = [];
        c.data.blockedOnce = false;
        if (openDesks().length < W) return goBlocked(c);
        c.data.queue = pickDesks(W);
        c.hold('card', COLORS.pink, `${seen.v + 1}`);
        c.say(L(`Está livre! Vou reservar: nº ${seen.v + 1}.`, `It’s free! Booking it: no. ${seen.v + 1}.`), 1.4);
        return nextVisit(c);
      }
      // write done: go fetch the cake
      if (c.data.aborted) {
        c.say(L('Alguém foi mais rápido…', 'Someone beat me to it…'), 1.6);
        leave(c);
        return;
      }
      const e = c.data.entry as Entry;
      if (e.v > done.v) done = { ...e };
      c.now(
        go(PICK),
        wait(0.5),
        run(() => {
          if (cake) {
            cake = false;
            cakeTable.items = [];
            c.hold('dessert', COLORS.pink);
            c.mood = 'happy';
            delivered++;
            nextBake = w.t + 6;
            c.say(L('Bolo reservado e na mão!', 'Cake booked and in hand!'), 1.4);
            leave(c);
          } else {
            doubles++;
            c.mood = 'angry';
            c.say(L(`Cadê o bolo? Está no meu nome, nº ${(c.data.entry as Entry).v}!`, `Where’s the cake? It’s in my name, no. ${(c.data.entry as Entry).v}!`), 2.4);
            w.narrate(
              'double',
              L(`${c.data.name} assinou o livro e veio buscar o bolo, mas a vitrine está vazia: outra pessoa reservou o mesmo bolo num livro diferente.`, `${c.data.name} signed a notebook and came for the cake, but the display is empty: someone else booked the same cake in a different notebook.`),
              L('Escritas conflitantes em réplicas que não se sobrepõem: sem interseção de quórum, duas escritas “vencedoras” convivem e o conflito só aparece no mundo real.', 'Conflicting writes on non-overlapping replicas: without quorum intersection two “winning” writes coexist and the conflict surfaces only in the real world.'),
              'bad',
              6,
            );
            c.then(wait(1.8), run(() => leave(c)));
          }
        }),
      );
    };

    const nextVisit = (c: Actor): void => {
      const queue = c.data.queue as number[];
      let k = queue.shift();
      if (k !== undefined && desks[k].closed) {
        const alt = pickDesks(1, [...(c.data.visited as number[]), ...queue]);
        k = alt[0];
        if (k === undefined) return goBlocked(c);
      }
      if (k === undefined) return finishPhase(c);
      (c.data.visited as number[]).push(k);
      desks[k].line.join(c);
    };

    const startCustomer = (c: Actor) => {
      c.data.ticket = ++names;
      c.data.name = KIDS[(names - 1) % KIDS.length];
      c.data.phase = 'read';
      c.data.seen = { v: 0, holder: null } as Entry;
      c.data.visited = [];
      c.data.queue = pickDesks(R);
      nextVisit(c);
    };

    const finishDesk = (d: Desk) => {
      const c = d.cur!;
      d.cur = null;
      d.clerk.pose = undefined;
      d.line.leave(c);
      if (c.data.phase === 'read') {
        const seen = c.data.seen as Entry;
        if (d.v > seen.v) c.data.seen = { v: d.v, holder: d.holder, n: d.n };
        d.clerk.say(entryText({ v: d.v, holder: d.holder }), 1.4);
      } else {
        const e = c.data.entry as Entry;
        const beaten = d.v > e.v || (d.v === e.v && d.holder !== e.holder && d.n < (e.n ?? 0));
        if (beaten) {
          d.clerk.say(L(`Aqui já consta nº ${d.v}${d.holder ? ` para ${d.holder}` : ''}.`, `This book already has no. ${d.v}${d.holder ? ` for ${d.holder}` : ''}.`), 1.6);
          c.data.aborted = true;
          (c.data.queue as number[]).length = 0;
        } else {
          writeBook(d, e);
          d.clerk.say(L(`Assinado: nº ${e.v}, ${c.data.name}.`, `Signed: no. ${e.v}, ${c.data.name}.`), 1.3);
        }
      }
      nextVisit(c);
    };

    let bakerEntry: Entry | null = null;
    let bakerSigned: number[] = [];
    const announce = (): void => {
      if (!bakerEntry) {
        bakerEntry = { v: truth.v + 1, holder: null };
        bakerSigned = [];
      }
      const e = bakerEntry;
      const need = W - bakerSigned.length;
      const avail = openDesks().filter((d) => !bakerSigned.includes(d.i));
      if (avail.length < need) {
        baker.say(L(`Sem ${W} assinaturas o bolo novo não entra nos livros…`, `Without ${W} signatures the new cake can’t go in the books…`), 2.2);
        w.narrate(
          'baker-stuck',
          L('O bolo novo está na vitrine, mas a padeira não consegue registrá-lo como livre: falta a assinatura do Balcão 3. Para os livros, o bolo continua reservado.', 'The new cake is on display, but the baker can’t register it as free: Counter 3’s signature is missing. As far as the books know, the cake is still booked.'),
          L('Mesmo a escrita “administrativa” precisa do quórum W. Com W = N, qualquer réplica fora congela o estado.', 'Even an “administrative” write needs quorum W. With W = N any replica down freezes the state.'),
          'bad',
          10,
        );
        baker.then(go(P(13.5, 3.0), P(13.5, 2.4)), wait(4), run(announce));
        return;
      }
      const ks = avail
        .sort(() => w.random() - 0.5)
        .slice(0, need)
        .map((d) => d.i)
        .sort((p, q) => q - p);
      const steps = ks.flatMap((k) => [
        go(P(desks[k].side.x, 3.0), desks[k].side),
        wait(0.8, 'talk'),
        run(() => {
          if (desks[k].closed) return;
          writeBook(desks[k], e);
          bakerSigned.push(k);
          desks[k].clerk.say(L(`Anotado: nº ${e.v}, bolo livre.`, `Noted: no. ${e.v}, cake free.`), 1.2);
        }),
      ]);
      baker.then(
        ...steps,
        go(P(13.5, 3.0), P(13.5, 2.4)),
        run(() => {
          if (bakerSigned.length < W) return announce();
          if (e.v > done.v) done = { ...e };
          bakerEntry = null;
          bakerBusy = false;
          w.narrate(
            'new-cake',
            L(`A padeira pôs um bolo novo na vitrine e registrou “nº ${e.v}: livre” em ${qty(W, 'livro', 'livros')}.`, `The baker put a new cake on display and wrote “no. ${e.v}: free” in ${qty(W, 'notebook', 'notebooks')}.`),
            L(`Escrita com quórum W = ${W}: confirmada quando ${qty(W, 'réplica grava', 'réplicas gravam')} a nova versão. As demais ficam para trás até um read repair ou nova escrita.`, `Write with quorum W = ${W}: acknowledged once ${qty(W, 'replica stores', 'replicas store')} the new version. The others lag until a read repair or a new write.`),
            'info',
            14,
          );
        }),
      );
    };

    w.narrate(
      'intro',
      L(`Três balcões, três livros de reserva e um só bolo de aniversário. Regra da casa: reservar exige ${qty(W, 'assinatura', 'assinaturas')}; consultar exige olhar ${qty(R, 'livro', 'livros')}.`, `Three counters, three booking notebooks and one birthday cake. House rule: booking needs ${qty(W, 'signature', 'signatures')}; checking means looking at ${qty(R, 'notebook', 'notebooks')}.`),
      L(`N = 3 réplicas, quórum de escrita W = ${W}, quórum de leitura R = ${R} (${W + R > 3 ? 'W + R > N: leituras sempre veem a última escrita' : 'W + R ≤ N: leituras podem perder a última escrita'}).`, `N = 3 replicas, write quorum W = ${W}, read quorum R = ${R} (${W + R > 3 ? 'W + R > N: reads always see the latest write' : 'W + R ≤ N: reads may miss the latest write'}).`),
    );

    return {
      act(id) {
        const d = desks[2];
        if (id === 'close' && !d.closed) {
          d.closed = true;
          d.sign.up = true;
          d.book.open = false;
          d.clerk.say(L('Vou fechar o balcão um pouquinho.', 'Closing the counter for a bit.'), 1.4);
          d.clerk.now(go(P(9.6, 1.5), P(9.1, 1.3)), run(() => (d.clerk.fade = 0)));
          if (d.cur) {
            const c = d.cur;
            d.cur = null;
            d.line.leave(c);
            (c.data.visited as number[]).pop();
            (c.data.queue as number[]).unshift(d.i);
            nextVisit(c);
          }
          for (const c of [...d.line.members]) {
            d.line.leave(c);
            (c.data.visited as number[]).pop();
            (c.data.queue as number[]).unshift(d.i);
            nextVisit(c);
          }
          w.narrate(
            'closed',
            L(`O Balcão 3 fechou e o livro dele ficou fechado na nº ${d.v}. Quem precisava dele procura outro balcão.`, `Counter 3 closed and its notebook stays shut at no. ${d.v}. Whoever needed it looks for another counter.`),
            L(`Uma réplica fora do ar. Com N = 3 sobram 2: ${W <= 2 ? 'o quórum de escrita ainda é alcançável' : 'W = 3 já não é alcançável'}${R <= 2 ? ' e as leituras continuam' : ''}.`, `One replica down. With N = 3, 2 remain: ${W <= 2 ? 'the write quorum is still reachable' : 'W = 3 is no longer reachable'}${R <= 2 ? ' and reads go on' : ''}.`),
            'warn',
            2,
          );
        }
        if (id === 'open' && d.closed) {
          d.clerk.fade = 1;
          d.clerk.now(
            go(P(9.6, 1.5), d.home),
            run(() => {
              d.closed = false;
              d.sign.up = false;
              d.book.open = true;
              const behind = truth.v - d.v;
              w.narrate(
                'reopen',
                behind > 0
                  ? L(`O Balcão 3 reabriu com o livro parado na nº ${d.v}, ${qty(behind, 'reserva', 'reservas')} atrás. Ele só se atualiza quando um cliente traz um número maior ou uma nova reserva passa por ele.`, `Counter 3 reopened with its notebook stuck at no. ${d.v}, ${qty(behind, 'booking', 'bookings')} behind. It only catches up when a customer brings a higher number or a new booking passes through it.`)
                  : L('O Balcão 3 reabriu e o livro dele já estava em dia.', 'Counter 3 reopened and its notebook was already up to date.'),
                L('Réplica volta atrasada. Read repair: quando uma leitura encontra versões diferentes, a mais nova é regravada nas réplicas defasadas.', 'A replica returns behind. Read repair: when a read finds differing versions, the newest is written back to the stale replicas.'),
                behind > 0 ? 'warn' : 'info',
                2,
              );
            }),
          );
        }
      },
      tick(dt) {
        const active = w.count('customer');
        for (let n = w.arrivals(dt, 0.7); n > 0; n--) {
          if (active >= 12) break;
          const c = s.customer();
          c.then(go(s.door, s.inside), run(() => startCustomer(c)));
        }
        for (const d of desks) {
          if (!d.closed && !d.cur) {
            const c = d.line.frontReady();
            if (c) {
              d.cur = c;
              d.t = c.data.phase === 'read' ? 0.9 : 1.1;
              d.clerk.pose = c.data.phase === 'read' ? 'count' : 'work';
            }
          }
          if (d.cur) {
            d.t -= dt;
            if (d.t <= 0) finishDesk(d);
          }
          for (const c of d.line.members) {
            if (c === d.cur) continue;
            patience(w, c, 25, dt);
          }
          d.book.label = `nº ${d.v}`;
          d.book.color = d.holder ? COLORS.red : COLORS.lettuce;
          d.book.lines = Math.min(12, 2 + d.v);
        }
        const due = repairsDue.filter((r) => r.at <= w.t);
        if (due.length) {
          repairsDue = repairsDue.filter((r) => r.at > w.t);
          for (const r of due) {
            if (r.d.closed || r.d.v >= r.e.v) continue;
            writeBook(r.d, r.e);
            repairs++;
            r.d.clerk.say(L(`Atualizado: nº ${r.e.v}.`, `Updated: no. ${r.e.v}.`), 1.2);
            w.narrate(
              'repair',
              L(`O cliente comparou os livros e o Balcão ${r.d.i + 1} estava atrás: o atendente copiou a reserva nº ${r.e.v}.`, `The customer compared notebooks and Counter ${r.d.i + 1} was behind: its clerk copied booking no. ${r.e.v}.`),
              L('Read repair: a leitura que encontrou versões divergentes regrava a mais nova na réplica atrasada, fazendo as réplicas convergirem sem um processo separado.', 'Read repair: the read that found diverging versions writes the newest back to the lagging replica, converging replicas without a separate process.'),
              'good',
              10,
            );
          }
        }
        if (!cake && !bakerBusy && w.t >= nextBake && nextBake > 0) {
          bakerBusy = true;
          baker.then(
            wait(2.5, 'work'),
            run(() => baker.hold('dessert', COLORS.pink)),
            go(P(13.85, 3.2), P(13.85, 5.1)),
            run(() => {
              baker.drop();
              cake = true;
              cakeTable.items = ['dessert'];
            }),
            go(P(13.85, 3.0)),
            run(announce),
          );
        }
        cakeTable.items = cake ? ['dessert'] : [];
        w.stat('books', L('Livros 1 · 2 · 3 (nº)', 'Notebooks 1 · 2 · 3 (no.)'), desks.map((d) => (d.closed ? `${d.v}🚫` : `${d.v}`)).join(' · '), new Set(desks.map((d) => d.v)).size > 1 ? 'warn' : 'good');
        w.stat('cake', L('Bolo na vitrine', 'Cake on display'), cake ? '🎂' : '—');
        w.stat('delivered', L('Bolos entregues', 'Cakes handed over'), delivered, 'good');
        w.stat('stale', L('Consultas desatualizadas', 'Stale lookups'), stale, stale ? 'warn' : 'good');
        w.stat('doubles', L('Bolo reservado em dobro', 'Cake double-booked'), doubles, doubles ? 'bad' : 'good');
        w.stat('blocked', L('Reservas travadas', 'Bookings blocked'), blocked, blocked ? 'bad' : undefined);
        w.stat('repairs', L('Livros corrigidos na consulta', 'Notebooks fixed on lookup'), repairs, repairs ? 'good' : undefined);
      },
    };
  },
};

// ------------------------------------------------------------------ CRDT (G-Counter: one column per branch, merge = max)
type Side = 'W' | 'E';

interface Filial {
  key: Side;
  name: L;
  cashier: Actor;
  cashierHome: Vec;
  chalk: Prop;
  line: Line;
  door: Vec;
  inside: Vec;
  side: Vec;
  /** where the courier stands to read / write this branch's board */
  spot: Vec;
  /** from the board spot down to the bridge end on this side */
  toBridge: Vec[];
  bridgeEnd: Vec;
  busy: boolean;
  real: number;
  cols: Record<Side, number>;
  mine: number;
  recv: number;
  unsent: number;
  other: Filial;
}

type Packet = { from: Side; cols: Record<Side, number>; n: number; t: number };

export const colunas: ScenarioDef = {
  id: 'colunas',
  group: 'equipe',
  icon: '🌉',
  title: L('Uma coluna para cada filial', 'One column per branch'),
  simulators: ['crdt'],
  concepts: ['CRDT', 'G-Counter', 'Merge = max per entry', 'Commutative · associative · idempotent', 'Strong eventual consistency', 'Duplicate delivery', 'Partition tolerance (AP)', 'Global invariants need coordination'],
  size: { w: 16, h: 11 },
  modes: [
    {
      id: 'soma-simples',
      label: L('Somar os bilhetes', 'Add up the slips'),
      kitchen: L(
        'Cada filial tem uma lousa com o total de lanches das duas lojas. O mensageiro atravessa a ponte levando um bilhete “vendemos +N desde o último bilhete”, e a outra filial soma o N ao total. Se o mesmo bilhete chega duas vezes, ele é somado duas vezes.',
        'Each branch keeps a board with the burger total for both shops. The courier crosses the bridge carrying a slip “we sold +N since the last slip”, and the other branch adds N to its total. If the same slip arrives twice, it gets added twice.',
      ),
      system: L(
        'Contador replicado por operações (“+N”) sem deduplicação: só funciona com entrega exatamente uma vez. Mensagem duplicada = contagem em dobro, e a divergência nunca se desfaz sozinha. Soma não é idempotente.',
        'Replicated counter shipping operations (“+N”) without deduplication: it only works with exactly-once delivery. A duplicated message = double counting, and the divergence never heals by itself. Addition is not idempotent.',
      ),
    },
    {
      id: 'colunas-por-filial',
      label: L('Uma coluna por filial', 'One column per branch'),
      kitchen: L(
        'Cada lousa tem uma coluna para cada filial, e cada filial só risca na própria coluna. O mensageiro leva uma cópia da lousa inteira; quem recebe compara coluna por coluna e fica com o maior número. Cópia repetida ou atrasada não muda nada, e as lojas seguem vendendo mesmo com a ponte fechada.',
        'Each board has one column per branch, and each branch only ticks its own column. The courier carries a copy of the whole board; the receiver compares column by column and keeps the larger number. A repeated or late copy changes nothing, and shops keep selling even with the bridge closed.',
      ),
      system: L(
        'G-Counter (CRDT): um vetor com uma entrada por réplica; cada réplica só incrementa a sua; merge = máximo por entrada (comutativo, associativo e idempotente). Duplicatas, reordenação e partições não importam: quem recebeu as mesmas atualizações converge para o mesmo valor (consistência eventual forte). Mas ele só converge contagens — não garante invariantes globais: durante a partição as duas filiais podem dar o “último” milkshake grátis, e impedir isso exige coordenação.',
        'G-Counter (CRDT): a vector with one entry per replica; each replica increments only its own; merge = max per entry (commutative, associative, idempotent). Duplicates, reordering and partitions don’t matter: replicas that received the same updates converge to the same value (strong eventual consistency). But it only converges counts — it can’t enforce global invariants: during a partition both branches may give away the “last” free shake, and preventing that requires coordination.',
      ),
    },
  ],
  actions: [
    { id: 'dup', icon: '📨', label: L('Mensageiro traz o mesmo relatório duas vezes', 'Courier brings the same report twice') },
    { id: 'cut', icon: '🚧', label: L('Cortar a ponte entre as filiais', 'Close the bridge between the branches') },
    { id: 'open', icon: '🌉', label: L('Reabrir a ponte', 'Reopen the bridge') },
  ],
  build(w, mode) {
    const G = mode === 'colunas-por-filial';
    const CROSS_Y = 7.8;
    let quota = 24;

    // grass, river, sidewalks, street and the little bridge
    w.add({ kind: 'ground', x: 0, y: 0, w: 16, d: 7, style: 'grass' });
    w.add({ kind: 'ground', x: 0, y: 7, w: 7, d: 1.6, style: 'sidewalk' });
    w.add({ kind: 'ground', x: 9, y: 7, w: 7, d: 1.6, style: 'sidewalk' });
    w.add({ kind: 'ground', x: 0, y: 8.6, w: 7, d: 2.4, style: 'street' });
    w.add({ kind: 'ground', x: 9, y: 8.6, w: 7, d: 2.4, style: 'street' });
    w.add({ kind: 'floorMark', x: 7, y: 0, w: 2, d: 11, style: 'tape', color: '#3f86c6' });
    for (const [rx, ry] of [
      [7.3, 1.2],
      [8.1, 2.9],
      [7.5, 4.6],
      [8.2, 6.1],
      [7.4, 9.4],
      [8.0, 10.3],
    ])
      w.add({ kind: 'floorMark', x: rx, y: ry, w: 0.6, d: 0.07, style: 'tape', color: '#a9d4f2' });
    w.add({ kind: 'floorMark', x: 6.8, y: 7.15, w: 2.4, d: 1.3, style: 'mat' });
    w.add({ kind: 'rope', x: 6.9, y: 7.2, x2: 9.1, y2: 7.2, color: '#6b4b2e' });
    w.add({ kind: 'rope', x: 6.9, y: 8.4, x2: 9.1, y2: 8.4, color: '#6b4b2e' });
    const barriers = [w.add<Prop>({ kind: 'rope', x: 6.75, y: 7.3, x2: 6.75, y2: 8.3, color: '#c8433b', hidden: true }), w.add<Prop>({ kind: 'rope', x: 9.25, y: 7.3, x2: 9.25, y2: 8.3, color: '#c8433b', hidden: true })];
    const cones = [w.add<Prop>({ kind: 'cone', x: 7.0, y: 7.3, hidden: true }), w.add<Prop>({ kind: 'cone', x: 8.0, y: 7.3, hidden: true })];
    const closedSign = w.add<Prop>({ kind: 'sign', x: 7.2, y: 7.7, z: 0.55, len: 1.6, h: 0.3, size: 6.5, color: '#a3262a', hang: false, up: false, text: L('Ponte fechada', 'Bridge closed') });
    w.add({ kind: 'tree', x: 6.1, y: 0.4 });
    w.add({ kind: 'tree', x: 9.1, y: 5.9 });

    const make = (key: Side): Filial => {
      const west = key === 'W';
      const rx = west ? 1 : 10;
      const room = w.add<Prop>({ kind: 'room', x: rx, y: 1, w: 5, d: 6, floor: 'checker', walls: 'nw', wall: west ? '#e9dcc3' : '#dfe6d2', lights: true });
      room.zones = [{ x: rx, y: 1, w: 5, d: 2, floor: 'kitchen' }];
      counterRow(w, rx + 3, 1, 2, 'x');
      w.add({ kind: 'sign', x: rx + 2.9, y: 1, z: 1.85, len: 2.0, color: '#c8433b', text: west ? L('Filial Oeste', 'West Branch') : L('Filial Leste', 'East Branch') });
      const fx = west ? rx : rx + 1; // front counter leaves a gap on the river side
      counterRow(w, fx, 3, 4, 'x', 'red');
      const reg = west ? 2 : 13;
      w.add({ kind: 'register', x: reg, y: 3, z: 0.9 });
      w.add({ kind: 'griddle', x: west ? 4 : 14, y: 1, patties: [{ c: 0.4 }, { c: 0.7 }] });
      const chalk = w.add<Prop>({ kind: 'chalk', x: rx + 0.2, y: 1, len: 2.4, h: 1.0, z: 0.85, title: L('Lanches vendidos', 'Burgers sold'), lines: [] });
      w.add({ kind: 'plant', x: west ? 1 : 14, y: 6 });
      w.add({ kind: 'table', x: west ? 4.4 : 10.6, y: 4.8, color: west ? COLORS.red : COLORS.teal });
      const cook = staff(w, 'cook', P((west ? 4 : 14) + 0.5, 2.2));
      cook.data.name = L(`Cozinheiro da ${west ? 'Filial Oeste' : 'Filial Leste'}`, `${west ? 'West' : 'East'} Branch cook`);
      cook.pose = 'work';
      const cashierHome = P(reg + 0.5, 2.55);
      const cashier = staff(w, 'cashier', cashierHome);
      cashier.data.name = L(`Caixa da ${west ? 'Filial Oeste' : 'Filial Leste'}`, `${west ? 'West' : 'East'} Branch cashier`);
      const lx = reg + 0.5;
      const doorX = lx;
      w.add({ kind: 'floorMark', x: doorX - 0.5, y: 6.4, w: 1, d: 0.6, style: 'mat' });
      const gapX = west ? 5.5 : 10.5;
      return {
        key,
        name: west ? L('Filial Oeste', 'West Branch') : L('Filial Leste', 'East Branch'),
        cashier,
        cashierHome,
        chalk,
        line: new Line([P(lx, 3.7), P(lx, 4.5), P(lx, 5.3), P(lx, 6.1)], 0.72),
        door: P(doorX, 7.8),
        inside: P(doorX, 6.5),
        side: west ? P(-0.6, 7.8) : P(16.6, 7.8),
        spot: P(rx + 1.4, 1.5),
        toBridge: [P(west ? 3.8 : 11.0, 2.35), P(gapX, 2.4), P(gapX, 3.6), P(gapX, 6.6), P(west ? 6.3 : 9.7, CROSS_Y)],
        bridgeEnd: P(west ? 6.6 : 9.4, CROSS_Y),
        busy: false,
        real: 0,
        cols: { W: 0, E: 0 },
        mine: 0,
        recv: 0,
        unsent: 0,
        other: null as unknown as Filial,
      };
    };
    const Wb = make('W');
    const Eb = make('E');
    Wb.other = Eb;
    Eb.other = Wb;
    const all = [Wb, Eb];

    const total = (b: Filial) => (G ? b.cols.W + b.cols.E : b.mine + b.recv);
    const realTotal = () => Wb.real + Eb.real;

    let bridgeOpen = true;
    let dupNext = false;
    let dups = 0;
    let extra = 0;
    let brioche = 0; // free milkshakes handed out
    let oversoldShown = 0;
    let restockAt = -1;
    let cutAt = -1;
    let reopenedAt = -1;
    let convergeShown = true;
    let soldWhileCut: Record<Side, number> = { W: 0, E: 0 };

    const courier = staff(w, 'runner', Wb.spot, 2.7);
    courier.data.name = L('Mensageiro das filiais', 'Branch courier');
    let packet: Packet | null = null;

    const takeCopy = (b: Filial): Packet => {
      const p: Packet = { from: b.key, cols: { ...b.cols }, n: b.unsent, t: w.t };
      b.unsent = 0;
      courier.hold('envelope', COLORS.mustard, G ? `${p.cols.W}|${p.cols.E}` : `+${p.n}`);
      return p;
    };

    const deliver = (b: Filial, p: Packet, repeat: boolean) => {
      const before = total(b);
      if (G) {
        b.cols.W = Math.max(b.cols.W, p.cols.W);
        b.cols.E = Math.max(b.cols.E, p.cols.E);
      } else b.recv += p.n;
      const changed = total(b) !== before;
      if (changed) w.puff('chalk', P(b.chalk.x + 1.2, 1.1), 1.6, 5);
      const fromName = p.from === 'W' ? L('Oeste', 'West') : L('Leste', 'East');
      if (repeat) {
        dups++;
        if (G) {
          b.cashier.say(L('Esse eu já tinha. Fico com o maior: nada muda.', 'Already had this one. I keep the larger: nothing changes.'), 1.8);
          w.narrate(
            'dup-ok',
            L(`O mensageiro entregou de novo a mesma cópia da lousa ${fromName.pt}. A ${b.name.pt} compara coluna por coluna, fica com o maior número e o total continua ${total(b)}.`, `The courier delivered the same copy of the ${fromName.en} board again. The ${b.name.en} compares column by column, keeps the larger number and the total stays ${total(b)}.`),
            L('Merge idempotente: aplicar o mesmo estado duas vezes dá o mesmo resultado (max(a, a) = a). Entrega duplicada não corrompe o G-Counter.', 'Idempotent merge: applying the same state twice gives the same result (max(a, a) = a). Duplicate delivery can’t corrupt a G-Counter.'),
            'good',
            4,
          );
        } else {
          extra += p.n;
          if (p.n > 0) b.chalk.stale = true;
          b.cashier.say(L(`Mais +${p.n}? Somado!`, `Another +${p.n}? Added!`), 1.6);
          w.narrate(
            'dup-bad',
            p.n > 0
              ? L(`O mesmo bilhete “+${p.n}” chegou duas vezes e a ${b.name.pt} somou as duas. A lousa agora conta ${qty(extra, 'lanche que nunca foi vendido', 'lanches que nunca foram vendidos')} — e esse erro não some mais.`, `The same “+${p.n}” slip arrived twice and the ${b.name.en} added both. The board now counts ${qty(extra, 'burger that was never sold', 'burgers that were never sold')} — and that error never goes away.`)
              : L('O mesmo bilhete chegou duas vezes; desta vez era “+0”, então ninguém percebeu. Com qualquer outro número a soma sairia em dobro.', 'The same slip arrived twice; this time it was “+0”, so nobody noticed. With any other number the sum would be doubled.'),
            L('Operação não idempotente entregue duas vezes: o “+N” é aplicado em dobro. Sem identificador de mensagem e deduplicação, entrega “pelo menos uma vez” vira contagem errada.', 'Non-idempotent operation delivered twice: the “+N” is applied twice. Without message ids and deduplication, at-least-once delivery becomes a wrong count.'),
            p.n > 0 ? 'bad' : 'warn',
            4,
          );
        }
        return;
      }
      if (G)
        w.narrate(
          'merge',
          L(`O mensageiro trouxe a cópia da lousa ${fromName.pt}. A ${b.name.pt} olhou coluna por coluna e ficou com o maior número de cada uma: Oeste ${b.cols.W}, Leste ${b.cols.E}.`, `The courier brought the copy of the ${fromName.en} board. The ${b.name.en} went column by column and kept the larger number of each: West ${b.cols.W}, East ${b.cols.E}.`),
          L('Merge do G-Counter: máximo por entrada do vetor. Como só a dona incrementa cada entrada, o máximo é sempre a informação mais nova — sem relógio e sem ordem de chegada.', 'G-Counter merge: max per vector entry. Since only the owner increments each entry, the max is always the newest information — no clocks, no arrival order.'),
          'info',
          25,
        );
      else if (p.n > 0)
        w.narrate(
          'add',
          L(`O mensageiro trouxe o bilhete “+${p.n}” da ${fromName.pt}, e a ${b.name.pt} somou ao total: ${total(b)}.`, `The courier brought the “+${p.n}” slip from ${fromName.en}, and the ${b.name.en} added it to the total: ${total(b)}.`),
          L('Replicação por operação: cada réplica envia os incrementos e a outra soma. Correto apenas se toda mensagem chegar exatamente uma vez.', 'Operation-based replication: each replica ships its increments and the other adds them. Correct only if every message arrives exactly once.'),
          'info',
          25,
        );
    };

    const crossing = (from: Filial) => [P(from.bridgeEnd.x, CROSS_Y), P(from.other.bridgeEnd.x, CROSS_Y)];

    const trip = (from: Filial) => {
      const to = from.other;
      courier.then(
        go(...from.toBridge),
        run(() => {
          if (bridgeOpen) return;
          courier.say(L('Ponte fechada! Espero aqui com a cópia.', 'Bridge closed! I’ll wait here with the copy.'), 2);
          courier.pose = 'idle';
        }),
        until(() => bridgeOpen),
        go(...crossing(from)),
        go(...[...to.toBridge].reverse(), to.spot),
        wait(0.9, 'work'),
        run(() => {
          const p = packet;
          if (p) deliver(to, p, false);
          const again = p && (dupNext || w.chance(0.12));
          if (p && again) {
            dupNext = false;
            courier.say(L('Opa, tinha outra cópia desse mesmo relatório na bolsa!', 'Oops, I had another copy of this same report in my bag!'), 1.6);
            courier.then(
              wait(1.4, 'work'),
              run(() => {
                deliver(to, p, true);
                packet = takeCopy(to);
                trip(to);
              }),
            );
            return;
          }
          packet = takeCopy(to);
          trip(to);
        }),
      );
    };
    courier.then(
      wait(2),
      run(() => {
        packet = takeCopy(Wb);
        trip(Wb);
      }),
    );

    const sell = (b: Filial, c: Actor) => {
      b.busy = true;
      b.cashier.then(
        wait(1.1, 'work'),
        run(() => {
          b.line.leave(c);
          b.real++;
          if (G) b.cols[b.key]++;
          else {
            b.mine++;
            b.unsent++;
          }
          const freeShake = total(b) - 1 < quota;
          if (freeShake) {
            brioche++;
            b.cashier.say(L('Lanche + milkshake de cortesia!', 'Burger + a free milkshake!'), 1.1);
            c.hold('shake');
            c.mood = 'happy';
          } else {
            b.cashier.say(L('A promoção do milkshake acabou por hoje.', 'The free-milkshake promo is over for today.'), 1.4);
            c.hold('bag');
            c.mood = 'ok';
          }
          if (G)
            w.narrate(
              'tick',
              L(`A ${b.name.pt} vendeu um lanche e riscou um tracinho só na própria coluna.`, `The ${b.name.en} sold a burger and ticked only its own column.`),
              L('Incremento local: cada réplica só altera a própria entrada do vetor, sem pedir licença a ninguém (sempre disponível).', 'Local increment: each replica only changes its own vector entry, asking nobody for permission (always available).'),
              'info',
              40,
            );
          c.now(go(b.inside, b.door, b.side), run(() => (c.gone = true)));
          b.busy = false;
        }),
      );
    };

    w.narrate(
      'intro',
      L(`Duas filiais separadas por um rio, uma ponte e um mensageiro que leva notícias de uma lousa para a outra. Promoção do dia: a rede paga ${quota} milkshakes de cortesia, somando as duas lojas — os primeiros ${quota} lanches ganham.`, `Two branches split by a river, one bridge and a courier carrying news from one board to the other. Today’s promo: the chain pays for ${quota} free milkshakes across both shops — the first ${quota} burgers get one.`),
      G
        ? L('Duas réplicas de um G-Counter trocando estado completo (state-based CRDT).', 'Two replicas of a G-Counter exchanging full state (state-based CRDT).')
        : L('Duas réplicas de um contador trocando operações “+N” por um canal que pode duplicar mensagens.', 'Two replicas of a counter exchanging “+N” operations over a channel that may duplicate messages.'),
    );

    return {
      act(id) {
        if (id === 'dup') {
          dupNext = true;
          courier.think('📨', 1.4);
        }
        if (id === 'cut' && bridgeOpen) {
          bridgeOpen = false;
          cutAt = w.t;
          for (const p of [...barriers, ...cones]) p.hidden = false;
          closedSign.up = true;
          w.narrate(
            'cut',
            L('A prefeitura fechou a ponte! O mensageiro não atravessa mais, mas as duas filiais continuam vendendo e riscando suas lousas.', 'The city closed the bridge! The courier can’t cross any more, but both branches keep selling and ticking their boards.'),
            G
              ? L('Partição de rede: as réplicas seguem aceitando escritas locais (AP). As lousas divergem, mas sem conflito — cada uma só mexe na própria coluna.', 'Network partition: replicas keep accepting local writes (AP). Boards diverge, but without conflict — each one only touches its own column.')
              : L('Partição de rede: as réplicas seguem aceitando escritas locais (AP) e acumulam “+N” pendentes para enviar quando a ponte voltar.', 'Network partition: replicas keep accepting local writes (AP) and pile up pending “+N” to send when the bridge is back.'),
            'bad',
            2,
          );
        }
        if (id === 'open' && !bridgeOpen) {
          bridgeOpen = true;
          reopenedAt = w.t;
          convergeShown = false;
          soldWhileCut = { W: Wb.real, E: Eb.real };
          for (const p of [...barriers, ...cones]) p.hidden = true;
          closedSign.up = false;
          w.narrate(
            'open',
            L(`A ponte reabriu depois de ${Math.round(w.t - cutAt)} s. O mensageiro volta a atravessar com a cópia que estava segurando.`, `The bridge reopened after ${Math.round(w.t - cutAt)} s. The courier crosses again with the copy he was holding.`),
            L('Fim da partição: as réplicas voltam a trocar estado. A cópia antiga que o mensageiro carrega pode chegar fora de ordem — o merge por máximo não se importa.', 'Partition healed: replicas exchange state again. The old copy the courier carries may arrive out of order — max-merge doesn’t care.'),
            'good',
            2,
          );
        }
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 1.4); n > 0; n--) {
          const b = w.chance(0.5) ? Wb : Eb;
          if (b.line.length >= 4) continue;
          const c = walker(w, b.side);
          c.then(go(b.door, b.inside), run(() => b.line.join(c)));
        }
        for (const b of all) {
          if (!b.busy) {
            const c = b.line.frontReady();
            if (c) sell(b, c);
          }
        }
        // the shared promo budget: counts converge, the invariant doesn't
        const used = brioche;
        if (used > quota && used > oversoldShown) {
          oversoldShown = used;
          w.narrate(
            'last-bun',
            L(`Já saíram ${used} milkshakes de cortesia para uma verba de ${quota}: cada filial olhou a própria lousa e achou que ainda tinha. O “último” milkshake grátis foi dado mais de uma vez, e a loja paga a diferença.`, `${used} free milkshakes already went out on a budget of ${quota}: each branch looked at its own board and thought there were some left. The “last” free shake was given away more than once, and the shop pays the difference.`),
            L('Limite do CRDT: as contagens convergem, mas um invariante global (total ≤ verba) não é garantido. Escritas concorrentes nas duas réplicas passam do limite; evitar isso exige coordenação (consenso, reserva de cota por filial).', 'CRDT limit: counts converge, but a global invariant (total ≤ budget) is not guaranteed. Concurrent writes on both replicas overshoot the limit; preventing that needs coordination (consensus, per-branch quota reservation).'),
            'bad',
            12,
          );
        }
        if (restockAt < 0 && used >= quota && total(Wb) >= quota && total(Eb) >= quota && bridgeOpen) restockAt = w.t + 7;
        if (restockAt >= 0 && w.t >= restockAt) {
          restockAt = -1;
          quota = brioche + 24;
          oversoldShown = brioche;
          for (const b of all) w.puff('chalk', P(b.chalk.x + 1.2, 1.1), 1.6, 5);
          w.narrate(
            'restock',
            L('O dono liberou verba para mais 24 milkshakes de cortesia nas duas filiais.', 'The owner approved budget for 24 more free milkshakes across both branches.'),
            L('Novo limite definido de fora, por uma única fonte — o contador em si continua só crescendo.', 'A new limit set from outside by a single source — the counter itself keeps only growing.'),
            'info',
            10,
          );
        }
        const real = realTotal();
        if (!convergeShown && bridgeOpen && w.t > reopenedAt + 2) {
          const same = total(Wb) === total(Eb);
          const caught = all.every((b) => b.cols.W >= soldWhileCut.W && b.cols.E >= soldWhileCut.E);
          if (G && caught) {
            convergeShown = true;
            w.narrate(
              'converge',
              L(`Tudo o que foi vendido até a ponte reabrir, inclusive com ela fechada (Oeste ${soldWhileCut.W}, Leste ${soldWhileCut.E}) já está nas duas lousas${same ? `, que batem em ${total(Wb)}` : ''}. Ninguém perdeu venda nem contou duas vezes.`, `Everything sold until the bridge reopened, closed period included (West ${soldWhileCut.W}, East ${soldWhileCut.E}) is now on both boards${same ? `, which agree at ${total(Wb)}` : ''}. No sale lost, none counted twice.`),
              L('Consistência eventual forte: réplicas que viram o mesmo conjunto de atualizações têm o mesmo estado, sem coordenação e sem conflitos.', 'Strong eventual consistency: replicas that saw the same set of updates have the same state, without coordination or conflicts.'),
              'good',
              4,
            );
          } else if (!G && w.t > reopenedAt + 14) {
            convergeShown = true;
            if (total(Wb) !== real || total(Eb) !== real)
              w.narrate(
                'no-converge',
                L(`Ponte aberta, bilhetes trocados — e as lousas dizem Oeste ${total(Wb)}, Leste ${total(Eb)}, para ${real} lanches de verdade. Bilhete somado duas vezes nunca se desfaz.`, `Bridge open, slips exchanged — and the boards say West ${total(Wb)}, East ${total(Eb)}, for ${real} real burgers. A slip added twice never undoes itself.`),
                L('Sem merge idempotente não há convergência garantida: a duplicata vira divergência permanente.', 'Without an idempotent merge there’s no guaranteed convergence: the duplicate becomes permanent divergence.'),
                'bad',
                4,
              );
          }
        }
        for (const b of all) {
          const t = total(b);
          const left = quota - t;
          const stale = t !== real;
          b.chalk.stale = stale;
          const leftLine = { t: L(`Total ${t} · shakes grátis: ${Math.max(0, left)}`, `Total ${t} · free shakes: ${Math.max(0, left)}`), c: left <= 0 ? '#ff9a7a' : stale ? '#f6e7a8' : '#9be59b' };
          b.chalk.lines = G
            ? [
                { t: L(`Oeste: ${b.cols.W}`, `West: ${b.cols.W}`), c: b.key === 'W' ? '#ffffff' : b.cols.W !== Wb.real ? '#f6e7a8' : undefined },
                { t: L(`Leste: ${b.cols.E}`, `East: ${b.cols.E}`), c: b.key === 'E' ? '#ffffff' : b.cols.E !== Eb.real ? '#f6e7a8' : undefined },
                leftLine,
              ]
            : [{ t: L(`Vendidos aqui: ${b.mine}`, `Sold here: ${b.mine}`), c: '#ffffff' }, { t: L(`Somados da outra: ${b.recv}`, `Added from the other: ${b.recv}`), c: b.recv > b.other.real ? '#ff9a7a' : b.recv !== b.other.real ? '#f6e7a8' : undefined }, leftLine];
        }
        w.stat('real', L('Lanches vendidos de verdade', 'Burgers really sold'), real, 'good');
        w.stat('boards', L('Lousas (Oeste · Leste)', 'Boards (West · East)'), `${total(Wb)} · ${total(Eb)}`, total(Wb) !== real || total(Eb) !== real ? 'warn' : undefined);
        w.stat('brioche', L('Milkshakes grátis / verba', 'Free shakes / budget'), `${brioche} / ${quota}`, brioche > quota ? 'bad' : undefined);
        w.stat('dups', L('Relatórios repetidos', 'Repeated reports'), dups, dups ? 'warn' : undefined);
        if (!G) w.stat('extra', L('Contados em dobro', 'Counted twice'), extra, extra ? 'bad' : undefined);
        w.stat('bridge', L('Ponte', 'Bridge'), bridgeOpen ? '🌉' : '🚧', bridgeOpen ? 'good' : 'bad');
      },
    };
  },
};

export const ACORDO_SCENARIOS: ScenarioDef[] = [chefeDePasse, duasFiliais, lousas, tresCadernos, colunas];
