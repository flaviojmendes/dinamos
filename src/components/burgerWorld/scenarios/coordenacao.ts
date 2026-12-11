import type { Prop, ScenarioDef, Ticket, Vec } from '../engine/types';
import { L, P } from '../engine/types';
import { COLORS, counterRow, shop, staff } from '../engine/kit';
import { Actor, go, Line, run, until, wait } from '../engine/world';

const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);

// ------------------------------------------------------------------ gossip
interface News {
  color: string;
  say: L;
  wrong: L;
}

const NEWS: News[] = [
  {
    color: COLORS.mustard,
    say: L('Acabou o cheddar!', 'We’re out of cheddar!'),
    wrong: L('Um cheddar duplo saindo… cadê o cheddar?!', 'One double cheddar coming… where’s the cheddar?!'),
  },
  {
    color: COLORS.pink,
    say: L('Mesa 7 tem alergia a gergelim!', 'Table 7 is allergic to sesame!'),
    wrong: L('Pão com gergelim para a mesa 7… volta!', 'Sesame bun for table 7… send it back!'),
  },
  {
    color: COLORS.orange,
    say: L('A chapa 2 esfriou!', 'Griddle 2 went cold!'),
    wrong: L('Carne na chapa 2… saiu crua!', 'Patty on griddle 2… came out raw!'),
  },
  {
    color: COLORS.lettuce,
    say: L('Molho da casa acabou, usar barbecue!', 'House sauce is out, use barbecue!'),
    wrong: L('Molho da casa… o pote está vazio!', 'House sauce… the tub is empty!'),
  },
  {
    color: COLORS.purple,
    say: L('Chegou pão brioche para os especiais!', 'Brioche buns arrived for the specials!'),
    wrong: L('Especial no pão comum… refaz!', 'A special on a plain bun… redo it!'),
  },
  {
    color: COLORS.teal,
    say: L('Promoção: batata grande pelo preço da média!', 'Deal: large fries for the price of medium!'),
    wrong: L('Batata média? Na promoção era grande!', 'Medium fries? The deal says large!'),
  },
];

export const cochicho: ScenarioDef = {
  id: 'cochicho',
  group: 'equipe',
  icon: '🤫',
  title: L('Recado cochichado de bancada em bancada', 'News whispered from station to station'),
  simulators: ['gossip'],
  concepts: ['Gossip Protocol', 'Epidemic dissemination', 'O(log N) rounds', 'Rumor mongering', 'Anti-entropy', 'Eventual consistency', 'Single point of failure'],
  size: { w: 15, h: 11 },
  modes: [
    {
      id: 'gerente-avisa-um-por-um',
      label: L('Gerente avisa um por um', 'Manager tells one by one'),
      kitchen: L(
        'Toda novidade vai primeiro para a mesa do gerente. Ele pega a prancheta e passa de bancada em bancada, avisando um cozinheiro de cada vez.',
        'Every piece of news goes to the manager’s desk first. He grabs the clipboard and walks from station to station, telling one cook at a time.',
      ),
      system: L(
        'Disseminação centralizada: um coordenador envia a atualização a cada nó em sequência. Tempo O(N), e o coordenador é gargalo e ponto único de falha.',
        'Centralized dissemination: one coordinator sends the update to each node in turn. O(N) time, and the coordinator is a bottleneck and a single point of failure.',
      ),
    },
    {
      id: 'cochicho',
      label: L('Cochicho entre bancadas', 'Whispers between stations'),
      kitchen: L(
        'Quem sabe da novidade, de tempos em tempos, vai até um colega qualquer e cochicha. A cor no peito mostra quem já sabe. Quem volta do intervalo confere as anotações com o vizinho.',
        'Whoever knows the news walks over to a random colleague every so often and whispers it. The colour on the chest shows who knows. Whoever returns from a break compares notes with a neighbour.',
      ),
      system: L(
        'Gossip (protocolo epidêmico): a cada rodada, cada nó informado envia a atualização a um par aleatório. Todos sabem em O(log N) rodadas, sem coordenador. Anti-entropia reconcilia quem ficou para trás.',
        'Gossip (epidemic protocol): every round each informed node pushes the update to a random peer. Everyone knows within O(log N) rounds, with no coordinator. Anti-entropy reconciles nodes left behind.',
      ),
    },
  ],
  actions: [
    { id: 'news', icon: '📣', label: L('Nova notícia na cozinha', 'New news in the kitchen') },
    { id: 'break', icon: '☕', label: L('Cozinheiro volta do intervalo desatualizado', 'Cook returns from break out of date') },
  ],
  build(w, mode) {
    const gossip = mode === 'cochicho';
    const s = shop(w, { room: { x: 1, y: 1, w: 13, d: 7 }, floor: 'kitchen', sign: L('Cozinha Dinamos', 'Dinamos Kitchen'), doorX: 7.5 });
    // back wall line of stations
    counterRow(w, 2, 1, 11, 'x');
    const northX = [2, 4, 6, 8, 10, 12];
    const northKinds = ['griddle', 'griddle', 'fryer', 'board', 'shake', 'griddle'];
    northX.forEach((x, i) => {
      const k = northKinds[i];
      if (k === 'griddle') w.add({ kind: 'griddle', x, y: 1, patties: [{ c: 0.3 + i * 0.1 }, null, { c: 0.6 }] });
      else if (k === 'fryer') w.add({ kind: 'fryer', x, y: 1, busy: true });
      else w.add({ kind: k as Prop['kind'], x, y: 1, z: 0.9, busy: true });
    });
    w.add({ kind: 'fridge', x: 13, y: 1, label: '❄' });
    const rail = w.add<Prop>({ kind: 'rail', x: 2.2, y: 1, w: 10.6, z: 1.75, tickets: [] as Ticket[], max: 10 });
    // island stations
    const islandX = [3, 7, 11];
    islandX.forEach((x, i) => {
      counterRow(w, x, 5, 2, 'x');
      w.add({ kind: 'board', x, y: 5, z: 0.9, busy: i !== 1 });
      w.add({ kind: 'griddle', x: x + 1, y: 5, patties: [{ c: 0.5 }, { c: 0.2 }] });
    });
    // manager desk on the west wall
    counterRow(w, 1, 3.8, 1, 'y', 'wood');
    w.add({ kind: 'book', x: 1, y: 3.8, z: 0.9, color: COLORS.navy, lines: 6 });
    const phone = w.add<Prop>({ kind: 'phone', x: 1, y: 3.1, face: 'y', z: 1.25, ring: false });
    w.add({ kind: 'sign', x: 1, y: 3.0, z: 1.85, face: 'y', len: 1.9, text: L('Gerência', 'Manager') });
    w.add({ kind: 'bench', x: 9.2, y: 8.0, w: 2 });
    w.add({ kind: 'plant', x: 13.2, y: 7.0 });

    const deskSpot = P(2.45, 4.3);
    const reportSpot = P(3.1, 4.55);
    const benchSpot = P(10.2, 8.6);
    const laneOf = (y: number) => (y < 5 ? 3.5 : 7.3);
    const route = (a: Vec, b: Vec): Vec[] => {
      const la = laneOf(a.y);
      const lb = laneOf(b.y);
      if (la === lb) return [P(a.x, la), P(b.x, lb), b];
      const mid = (a.x + b.x) / 2;
      const gx = [6, 10, 13.6].reduce((best, g) => (Math.abs(g - mid) < Math.abs(best - mid) ? g : best));
      return [P(a.x, la), P(gx, la), P(gx, lb), P(b.x, lb), b];
    };

    const homes: Vec[] = [...northX.map((x) => P(x + 0.5, 2.45)), ...islandX.map((x) => P(x + 1, 6.45))];
    const cooks: Actor[] = homes.map((h, idx) => {
      const c = staff(w, idx % 4 === 1 ? 'fryer' : 'cook', P(h.x, h.y), 3.9);
      c.data.idx = idx;
      c.data.home = h;
      c.data.near = h.y < 5 ? P(h.x + 0.6, 3.05) : P(h.x + 0.6, 7.0);
      c.data.known = 0;
      c.data.zeal = 0;
      c.data.busy = false;
      c.data.away = false;
      c.data.cookT = 0;
      c.data.name = L(`Cozinheiro ${idx + 1}`, `Cook ${idx + 1}`);
      return c;
    });
    const N = cooks.length;
    // the last cook starts on his break, out on the sidewalk bench
    const onBreak = cooks[N - 1];
    onBreak.x = benchSpot.x;
    onBreak.y = benchSpot.y;
    onBreak.data.away = true;
    onBreak.hold('cup');

    const mgr = staff(w, 'manager', P(deskSpot.x, deskSpot.y), gossip ? 2.4 : 2.2);
    mgr.data.knows = 0;
    mgr.data.out = false;
    mgr.data.phone = false;
    mgr.hold('clipboard');
    let ptr = 0;

    let latest = 0;
    let curve: number[] = [];
    let curveStart = 0;
    let curveDone = true;
    let lastDone = '';
    let redone = 0;
    let orderNo = 0;
    const ZEAL = 2;

    const newsOf = (v: number) => NEWS[(v - 1) % NEWS.length];
    const present = () => cooks.filter((c) => !c.data.away);
    const informed = () => cooks.filter((c) => c.data.known >= latest && latest > 0).length;
    const nameOf = (c: Actor) => c.data.name as L;

    const learn = (c: Actor, v: number) => {
      if (c.data.known >= v) return;
      c.data.known = v;
      c.data.zeal = ZEAL;
      c.badge = newsOf(v).color;
      w.puff('note', P(c.x, c.y), 1.9, 1);
    };

    const whisper = (a: Actor, b: Actor, v: number) => {
      a.data.busy = true;
      const spot = b.data.near as Vec;
      const n = newsOf(v);
      a.then(
        go(...route(a.pos, spot)),
        run(() => {
          a.face(b.pos);
          a.say(L(`Psiu… ${n.say.pt}`, `Psst… ${n.say.en}`), 1.4);
        }),
        wait(0.6, 'talk'),
        run(() => {
          if (b.data.away) return;
          if (b.data.known < v) {
            learn(b, v);
            b.say(L('Opa, valeu!', 'Oh, thanks!'), 1.1);
          } else {
            b.say(L('Já sei!', 'I know!'), 1.1);
            a.data.zeal = Math.max(0, a.data.zeal - 1);
            if (a.data.zeal === 0) {
              w.narrate(
                'rumor-dies',
                L(
                  'Ouviu “Já sei!” de novo e desistiu de espalhar. Quem já ouviu muitos “já sei” para de cochichar.',
                  'He heard “I know!” again and stopped spreading it. Whoever hears “I know” too often stops whispering.',
                ),
                L(
                  'Rumor mongering com contador: o nó deixa de propagar após contatos redundantes. Economiza mensagens, mas pode deixar algum nó sem a atualização.',
                  'Counter-based rumor mongering: a node stops pushing after redundant contacts. It saves messages but may leave some node without the update.',
                ),
                'info',
                14,
              );
            }
          }
        }),
        go(...route(spot, a.data.home)),
        run(() => {
          a.data.busy = false;
          a.data.nextWhisper = w.t + 1.2;
        }),
      );
    };

    const compareNotes = (a: Actor, reason: 'break' | 'routine') => {
      const others = present().filter((o) => o !== a);
      if (!others.length) return;
      const nb = others.reduce((best, o) => (dist(o.data.home, a.data.home) < dist(best.data.home, a.data.home) ? o : best));
      a.data.busy = true;
      const spot = nb.data.near as Vec;
      a.then(
        go(...route(a.pos, spot)),
        run(() => {
          a.face(nb.pos);
          a.say(reason === 'break' ? L('O que eu perdi?', 'What did I miss?') : L('Vamos conferir os recados?', 'Shall we compare notes?'), 1.4);
          nb.think('📒', 1.4);
        }),
        wait(1.4, 'talk'),
        run(() => {
          const before = a.data.known;
          const v = Math.max(a.data.known, nb.data.known);
          const changed = a.data.known < v || nb.data.known < v;
          learn(a, v);
          learn(nb, v);
          if (reason === 'break') {
            w.narrate(
              'anti-entropy-break',
              changed
                ? L(
                    `${nameOf(a).pt} voltou do intervalo sem saber de nada. Encostou na bancada do vizinho, os dois compararam as anotações do dia e ele se atualizou.`,
                    `${nameOf(a).en} came back from break knowing nothing. He leaned over the neighbour’s station, they compared the day’s notes and he caught up.`,
                  )
                : L(
                    `${nameOf(a).pt} voltou do intervalo e conferiu as anotações com o vizinho: nada de novo.`,
                    `${nameOf(a).en} came back from break and compared notes with the neighbour: nothing new.`,
                  ),
              L(
                'Anti-entropia: dois nós trocam um resumo do estado (versões, digests, árvores de Merkle) e reconciliam as diferenças. Garante convergência mesmo para quem perdeu os rumores.',
                'Anti-entropy: two nodes exchange a state summary (versions, digests, Merkle trees) and reconcile differences. It guarantees convergence even for nodes that missed the rumors.',
              ),
              'good',
              3,
            );
          } else if (changed) {
            w.narrate(
              'anti-entropy-routine',
              L(
                'Dois vizinhos conferiram os recados por via das dúvidas, e um deles descobriu uma novidade que o cochicho não tinha levado.',
                'Two neighbours compared notes just in case, and one of them found news the whispers never brought.',
              ),
              L(
                'Anti-entropia periódica em segundo plano: pares aleatórios comparam estado e corrigem o que o rumor deixou passar.',
                'Periodic background anti-entropy: random pairs compare state and fix whatever the rumor missed.',
              ),
              'good',
              10,
            );
          }
          if (before < v) a.say(L('Ah, agora sei!', 'Ah, now I know!'), 1.2);
        }),
        go(...route(spot, a.data.home)),
        run(() => {
          a.data.busy = false;
        }),
      );
    };

    const managerVisit = (c: Actor) => {
      mgr.data.out = true;
      const spot = P(c.data.near.x - 0.2, c.data.near.y + 0.1);
      const n = newsOf(mgr.data.knows);
      mgr.then(
        go(...route(mgr.pos, spot)),
        run(() => {
          mgr.face(c.pos);
          mgr.say(L(`Atenção: ${n.say.pt}`, `Listen up: ${n.say.en}`), 2);
        }),
        wait(2.2, 'talk'),
        run(() => {
          if (!c.data.away) learn(c, mgr.data.knows);
          ptr = (c.data.idx + 1) % N;
          const k = informed();
          const p = present().length;
          if (k < p) {
            w.narrate(
              'mgr-progress',
              L(
                `${k} de ${p} já sabem. O gerente ainda tem ${p - k} bancadas pela frente, uma de cada vez.`,
                `${k} of ${p} know. The manager still has ${p - k} stations to go, one at a time.`,
              ),
              L(
                'Crescimento linear: o coordenador entrega uma mensagem por vez, então o tempo total cresce com o número de nós (O(N)).',
                'Linear growth: the coordinator delivers one message at a time, so total time grows with the number of nodes (O(N)).',
              ),
              'info',
              9,
            );
          }
        }),
      );
    };

    const goToBreak = (c: Actor) => {
      c.data.away = true;
      c.data.busy = true;
      c.pose = undefined;
      c.then(
        go(...route(c.pos, s.inside)),
        go(s.door, benchSpot),
        run(() => {
          c.data.busy = false;
          c.hold('cup');
        }),
      );
    };

    const newNews = () => {
      const pool = present().filter((c) => !c.data.busy);
      const src = w.pick(pool.length ? pool : present());
      if (!src) return;
      latest++;
      const v = latest;
      const n = newsOf(v);
      learn(src, v);
      src.say(n.say, 2);
      curve = [informed()];
      curveStart = w.t;
      curveDone = false;
      if (gossip) {
        w.narrate(
          'discover',
          L(
            `${nameOf(src).pt} abriu a geladeira da bancada: “${n.say.pt}” Ninguém chama reunião: ele vai contar para um colega qualquer.`,
            `${nameOf(src).en} opened his station fridge: “${n.say.en}” Nobody calls a meeting: he will tell a random colleague.`,
          ),
          L(
            'Um nó recebe uma atualização nova e passa a propagá-la para pares escolhidos ao acaso a cada rodada (push gossip).',
            'A node receives a new update and starts pushing it to randomly chosen peers every round (push gossip).',
          ),
          'info',
          2,
        );
      } else {
        src.data.busy = true;
        src.then(
          go(...route(src.pos, reportSpot)),
          until(() => {
            const there = mgr.near(deskSpot, 0.35) && !mgr.data.phone;
            if (!there) {
              src.think('⏳', 0.6);
              if (mgr.data.out || mgr.data.phone) {
                w.narrate(
                  'report-wait',
                  L(
                    `${nameOf(src).pt} largou a bancada para avisar o gerente, mas ele não está na mesa. A novidade fica parada esperando.`,
                    `${nameOf(src).en} left his station to tell the manager, but he isn’t at his desk. The news sits there waiting.`,
                  ),
                  L(
                    'Toda atualização precisa passar pelo coordenador; se ele está ocupado, a propagação nem começa (gargalo).',
                    'Every update must go through the coordinator; if it is busy, propagation doesn’t even start (bottleneck).',
                  ),
                  'warn',
                  12,
                );
              }
            }
            return there;
          }),
          run(() => {
            src.face(mgr.pos);
            src.say(L(`Gerente: ${n.say.pt}`, `Boss: ${n.say.en}`), 1.6);
          }),
          wait(1.4, 'talk'),
          run(() => {
            mgr.data.knows = Math.max(mgr.data.knows, v);
            mgr.say(L('Anotado. Vou avisar todo mundo.', 'Noted. I’ll tell everyone.'), 1.5);
            w.narrate(
              'mgr-got',
              L(
                `O gerente anotou “${n.say.pt}” na prancheta e começa a ronda: bancada por bancada, na ordem.`,
                `The manager wrote “${n.say.en}” on his clipboard and starts his round: station by station, in order.`,
              ),
              L(
                'O coordenador recebe a atualização e a envia a cada nó sequencialmente (unicast um a um).',
                'The coordinator receives the update and sends it to each node sequentially (one unicast after another).',
              ),
              'info',
              2,
            );
          }),
          go(...route(reportSpot, src.data.home)),
          run(() => {
            src.data.busy = false;
          }),
        );
      }
    };

    w.narrate(
      'intro',
      gossip
        ? L(
            'Nove bancadas (uma vazia: o cozinheiro está no intervalo), nenhuma reunião. Na Dinamos as novidades correm de boca em boca: quem sabe, cochicha para um colega qualquer.',
            'Nine stations (one empty: its cook is on break), no meetings. At Dinamos news travels by word of mouth: whoever knows whispers it to a random colleague.',
          )
        : L(
            'Nove bancadas (uma vazia: o cozinheiro está no intervalo) e uma regra: toda novidade passa pelo gerente, que avisa cada cozinheiro pessoalmente.',
            'Nine stations (one empty: its cook is on break) and one rule: every piece of news goes through the manager, who tells each cook in person.',
          ),
      gossip
        ? L('Cada cozinheiro é um nó; não há coordenador central. A informação se espalha como uma epidemia.', 'Each cook is a node; there is no central coordinator. Information spreads like an epidemic.')
        : L('O gerente é o coordenador central da disseminação: simples, mas sequencial e frágil.', 'The manager is the central dissemination coordinator: simple, but sequential and fragile.'),
    );

    let firstNews = false;

    return {
      act(id) {
        if (id === 'news') newNews();
        if (id === 'break') {
          const back = cooks.find((c) => c.data.away && !c.data.busy);
          if (!back) return;
          back.data.busy = true;
          back.drop();
          back.say(L('Voltei! O que eu perdi?', 'I’m back! What did I miss?'), 1.6);
          back.then(
            go(s.door, s.inside),
            go(...route(s.inside, back.data.home)),
            run(() => {
              back.data.away = false;
              back.data.busy = false;
              if (gossip) compareNotes(back, 'break');
              else if (back.data.known < latest) {
                w.narrate(
                  'break-mgr',
                  L(
                    `${nameOf(back).pt} voltou do intervalo sem saber da última novidade e só vai saber quando o gerente passar de novo pela bancada dele.`,
                    `${nameOf(back).en} came back from break without the latest news and will only learn it when the manager passes by his station again.`,
                  ),
                  L(
                    'Sem troca entre pares, um nó que perdeu a mensagem depende do coordenador reenviar; nada se corrige sozinho.',
                    'Without peer exchange, a node that missed the message depends on the coordinator resending it; nothing self-heals.',
                  ),
                  'warn',
                  3,
                );
              }
            }),
          );
          const pool = present().filter((c) => !c.data.busy && c !== back);
          if (pool.length) goToBreak(w.pick(pool));
        }
      },
      tick(dt) {
        if (!firstNews && w.t > 2) {
          firstNews = true;
          newNews();
        }
        w.every('auto-news', 30, newNews);
        // orders from the dining room arrive on the rail
        const tickets = rail.tickets as Ticket[];
        for (let n = w.arrivals(dt, 1.3); n > 0; n--) {
          if (tickets.length < 10) tickets.push({ n: (++orderNo % 90) + 10, color: w.pick([COLORS.red, COLORS.mustard, COLORS.blue]) });
        }
        w.every('take', 0.9, () => {
          const free = present().filter((c) => !c.data.busy && c.data.cookT <= 0);
          if (!tickets.length || !free.length) return;
          const c = w.pick(free);
          tickets.shift();
          c.data.cookT = w.between(2.4, 3.4);
          c.data.stale = latest > 0 && c.data.known < latest;
        });
        for (const c of cooks) {
          if (c.data.cookT > 0 && !c.data.busy && !c.data.away) {
            c.data.cookT -= dt;
            if (w.chance(dt * 1.5)) w.puff('steam', P(c.data.home.x, c.data.home.y - 1), 1.1, 1);
            if (c.data.cookT <= 0 && c.data.stale) {
              if (c.data.known < latest) {
                redone++;
                c.say(newsOf(latest).wrong, 1.8);
                w.puff('smoke', P(c.data.home.x, c.data.home.y - 1), 1.1, 3);
                w.narrate(
                  'stale',
                  L(
                    `${nameOf(c).pt} ainda não sabia da novidade: “${newsOf(latest).wrong.pt}” O lanche voltou com o motivo e foi refeito; esse, pelo menos, agora sabe.`,
                    `${nameOf(c).en} hadn’t heard the news yet: “${newsOf(latest).wrong.en}” The burger came back with the reason and was redone; at least this cook knows now.`,
                  ),
                  L(
                    'Nó com estado desatualizado responde com dado velho. Enquanto a disseminação não termina, o sistema fica temporariamente inconsistente (consistência eventual). O erro corrige só aquele nó, como um read repair.',
                    'A node with stale state answers with old data. Until dissemination finishes, the system is temporarily inconsistent (eventual consistency). The error fixes only that node, like a read repair.',
                  ),
                  'bad',
                  9,
                );
                learn(c, latest);
              }
              c.data.stale = false;
            }
          }
          c.pose = !c.data.busy && !c.data.away && c.data.cookT > 0 ? 'work' : undefined;
          if (c.data.away && !c.data.busy) c.pose = 'eat';
        }

        if (gossip) {
          mgr.pose = 'count';
          // gossip rounds: each informed, idle cook whispers to a random colleague, then rests a moment
          if (latest) {
            const here = present();
            for (const a of here) {
              if (a.data.busy || a.data.known < latest || a.data.zeal <= 0 || w.t < (a.data.nextWhisper ?? 0)) continue;
              const targets = here.filter((b) => b !== a);
              if (!targets.length) continue;
              a.data.nextWhisper = w.t + 1.2;
              whisper(a, w.pick(targets), latest);
            }
          }
          w.every('anti-entropy', 11, () => {
            const pool = present().filter((c) => !c.data.busy);
            if (pool.length > 1) compareNotes(w.pick(pool), 'routine');
          });
        } else {
          mgr.pose = mgr.busy ? undefined : 'count';
          if (!mgr.busy && !mgr.data.phone) {
            const pend = present()
              .filter((c) => c.data.known < mgr.data.knows)
              .sort((a, b) => ((a.data.idx - ptr + N) % N) - ((b.data.idx - ptr + N) % N));
            if (pend.length) managerVisit(pend[0]);
            else if (!mgr.near(deskSpot, 0.2)) {
              mgr.then(
                go(...route(mgr.pos, deskSpot)),
                run(() => {
                  mgr.data.out = false;
                }),
              );
            } else mgr.data.out = false;
          }
          if (mgr.data.out && !mgr.data.phone && w.chance(dt * 0.035 * (1 + w.rush))) {
            mgr.data.phone = true;
            phone.ring = true;
            mgr.say(L('O telefone! Já volto.', 'The phone! Be right back.'), 1.5);
            const missing = present().length - informed();
            w.narrate(
              'phone',
              L(
                `O telefone da gerência tocou e o gerente largou a ronda no meio. ${missing > 0 ? `${missing} cozinheiros continuam sem saber.` : ''}`,
                `The office phone rang and the manager dropped his round halfway. ${missing > 0 ? `${missing} cooks still don’t know.` : ''}`,
              ),
              L(
                'Ponto único de falha: se o coordenador para (ou fica lento), toda a disseminação para junto.',
                'Single point of failure: if the coordinator stops (or slows down), the whole dissemination stops with it.',
              ),
              'bad',
              10,
            );
            mgr.now(
              go(...route(mgr.pos, deskSpot)),
              run(() => {
                phone.ring = false;
                phone.offHook = true;
                mgr.hold('phone');
              }),
              wait(4, 'talk'),
              run(() => {
                phone.offHook = false;
                mgr.hold('clipboard');
                mgr.data.phone = false;
                mgr.data.out = false;
              }),
            );
          }
        }

        // epidemic curve, sampled every 3 s
        w.every('curve', 3, () => {
          if (curveDone || !latest) return;
          const k = informed();
          const p = present().length;
          curve.push(k);
          if (curve.length > 14) curve.shift();
          if (gossip && k > curve[curve.length - 2] && k < p) {
            w.narrate(
              'round',
              L(
                `Já são ${k} cozinheiros com a cor da novidade no peito. Cada um que sabe cochicha para mais um, então o número quase dobra a cada rodada.`,
                `${k} cooks now wear the news colour. Each one who knows whispers to one more, so the number nearly doubles every round.`,
              ),
              L(
                'Crescimento epidêmico: o número de nós informados cresce em curva S (quase exponencial no começo); todos são alcançados em O(log N) rodadas.',
                'Epidemic growth: the number of informed nodes follows an S-curve (near exponential at first); everyone is reached in O(log N) rounds.',
              ),
              'info',
              7,
            );
          }
          if (k >= p) {
            curveDone = true;
            const secs = Math.round(w.t - curveStart);
            lastDone = `${secs} s`;
            w.narrate(
              'all-know',
              gossip
                ? L(`Em ${secs} s a cozinha inteira já sabia, sem o gerente sair da mesa.`, `Within ${secs} s the whole kitchen knew, without the manager leaving his desk.`)
                : L(`Em ${secs} s o gerente terminou a ronda: todos sabem.`, `After ${secs} s the manager finished his round: everyone knows.`),
              gossip
                ? L(
                    'Convergência em ~log₂(N) rodadas e tolerância a falhas: nenhum nó é indispensável para a mensagem chegar.',
                    'Convergence in ~log₂(N) rounds and fault tolerance: no single node is required for the message to arrive.',
                  )
                : L('Convergência em N passos sequenciais, sempre dependente do mesmo coordenador.', 'Convergence in N sequential steps, always depending on the same coordinator.'),
              'good',
              4,
            );
          }
        });

        const p = present().length;
        const k = informed();
        w.stat('know', L('No turno, sabem a novidade', 'On shift and know the news'), latest ? `${k}/${p}` : '—', latest && k >= p ? 'good' : 'warn');
        w.stat('curve', L('Curva (a cada 3 s)', 'Curve (every 3 s)'), curve.length ? curve.join(' · ') : '—');
        w.stat('time', L('Tempo até todos saberem', 'Time until all knew'), lastDone || '…', lastDone ? 'good' : undefined);
        w.stat('redo', L('Lanches refeitos', 'Burgers redone'), redone, redone ? 'bad' : undefined);
        w.stat('rail', L('Comandas na parede', 'Tickets on the rail'), tickets.length, tickets.length > 7 ? 'warn' : undefined);
      },
    };
  },
};

// ------------------------------------------------------------------ lamport timestamps
const STEP_NAMES = [L('feito', 'ordered'), L('na chapa', 'on grill'), L('pronto', 'ready'), L('entregue', 'handed out')];
const STATION_NAMES = [L('Caixa', 'Register'), L('Chapa', 'Grill'), L('Montagem', 'Assembly')];

const hhmmss = (secs: number) => {
  const s = Math.max(0, Math.floor(secs));
  const h = Math.floor(s / 3600) % 24;
  const m = Math.floor(s / 60) % 60;
  const ss = s % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
};

interface Fact {
  order: number;
  step: number;
  station: number;
  stamp: number;
}

interface Job {
  from: Vec;
  to: Vec;
  kind: 'ticket' | 'tray';
  label?: string;
  deliver: () => void;
}

export const numerador: ScenarioDef = {
  id: 'numerador',
  group: 'equipe',
  icon: '🔢',
  title: L('O numerador de cada estação', 'Each station’s numbering stamp'),
  simulators: ['lamport-timestamps'],
  concepts: ['Lamport Timestamps', 'Logical clocks', 'Happened-before (→)', 'Clock skew', 'Total order (tie-break by node id)', 'Message reordering'],
  size: { w: 15, h: 11 },
  modes: [
    {
      id: 'relogio-de-parede',
      label: L('Relógio de parede', 'Wall clock'),
      kitchen: L(
        'Caixa, chapa e montagem anotam em cada papelzinho a hora do relógio pendurado na própria parede. Os relógios não batem entre si, e o gerente ordena as cópias pela hora escrita.',
        'Register, grill and assembly write on each slip the time from the clock on their own wall. The clocks don’t agree, and the manager sorts the copies by the written time.',
      ),
      system: L(
        'Relógios físicos por nó com clock skew e drift: ordenar eventos por timestamp físico pode colocar um efeito antes da sua causa.',
        'Per-node physical clocks with skew and drift: ordering events by physical timestamp can put an effect before its cause.',
      ),
    },
    {
      id: 'numerador',
      label: L('Numerador manual', 'Manual numbering stamp'),
      kitchen: L(
        'Cada estação tem um numerador de carimbo. Ao receber um papel com nº N, a estação gira o seu para o maior entre o seu e N, mais um, e só então carimba. O gerente ordena as cópias pelo número.',
        'Each station has a numbering stamp. When it receives a slip numbered N, the station turns its own to the larger of its number and N, plus one, and only then stamps. The manager sorts the copies by number.',
      ),
      system: L(
        'Relógio de Lamport: evento local C = C + 1; ao receber mensagem com carimbo N, C = max(C, N) + 1. Se A → B (A causou B), então C(A) < C(B).',
        'Lamport clock: local event C = C + 1; on receiving a message stamped N, C = max(C, N) + 1. If A → B (A caused B), then C(A) < C(B).',
      ),
    },
  ],
  actions: [
    { id: 'skew', icon: '⏩', label: L('Adiantar o relógio da chapa', 'Set the grill clock ahead'), modes: ['relogio-de-parede'] },
    { id: 'late', icon: '🐢', label: L('Mensageiro demora', 'Messenger dawdles') },
  ],
  build(w, mode) {
    const lamport = mode === 'numerador';
    const s = shop(w, { room: { x: 1, y: 1, w: 13, d: 7 }, sign: L('Hamburgueria Dinamos', 'Dinamos Burgers'), doorX: 11.5, windows: [10.6] });
    s.roomProp.zones = [{ x: 1, y: 1, w: 13, d: 3.6, floor: 'kitchen' }];

    // --- the three stations
    counterRow(w, 5, 1, 3, 'x');
    const griddle = w.add<Prop>({ kind: 'griddle', x: 5, y: 1, patties: [] as ({ c: number } | null)[], slots: 4 });
    counterRow(w, 9, 1, 3, 'x');
    const asmBoard = w.add<Prop>({ kind: 'board', x: 9, y: 1, z: 0.9, busy: false });
    counterRow(w, 8, 5, 5, 'x', 'red');
    const register = w.add<Prop>({ kind: 'register', x: 11, y: 5, z: 0.9 });
    w.add({ kind: 'crate', x: 12, y: 1.1, label: L('Pães', 'Buns'), color: COLORS.wood });
    w.add({ kind: 'fridge', x: 13, y: 1, label: '❄' });
    w.add({ kind: 'plant', x: 1.2, y: 6.8 });
    for (const [tx, ty] of [
      [2.2, 5.2],
      [4.6, 6.0],
    ]) {
      w.add({ kind: 'table', x: tx, y: ty, color: COLORS.red });
      w.add({ kind: 'chair', x: tx - 0.7, y: ty });
      w.add({ kind: 'chair', x: tx + 0.7, y: ty });
    }
    const stampXY = [P(9, 5), P(6, 1), P(10, 1)];
    const outXY = [P(8, 5), P(7, 1), P(11, 1)];
    const stamps = stampXY.map((p) => (lamport ? w.add<Prop>({ kind: 'stamp', x: p.x, y: p.y, z: 0.9, n: 0, flash: -9, color: COLORS.navy }) : null));
    if (!lamport) stampXY.forEach((p) => w.add({ kind: 'emoji', x: p.x, y: p.y, z: 1.05, e: '🕒', size: 11 }));
    const outboxes = outXY.map((p) => w.add<Prop>({ kind: 'basket', x: p.x, y: p.y, z: 0.9, items: 0, item: 'ticket', itemColor: COLORS.white }));
    const signs = [
      w.add<Prop>({ kind: 'sign', x: 9.1, y: 5, z: 1.75, len: 3, text: STATION_NAMES[0] }),
      w.add<Prop>({ kind: 'sign', x: 5.1, y: 1, z: 1.75, len: 2.8, text: STATION_NAMES[1] }),
      w.add<Prop>({ kind: 'sign', x: 9.1, y: 1, z: 1.75, len: 2.8, text: STATION_NAMES[2] }),
    ];
    // --- the manager's desk and the ordering board
    counterRow(w, 1, 1, 3, 'x', 'wood');
    const pileProp = w.add<Prop>({ kind: 'basket', x: 3, y: 1, z: 0.9, items: 0, item: 'ticket', itemColor: COLORS.white, color: COLORS.wood });
    const board = w.add<Prop>({
      kind: 'chalk',
      x: 1.1,
      y: 1,
      len: 2.8,
      h: 1.42,
      z: 0.95,
      title: lamport ? L('Ordem pelo número', 'Order by number') : L('Ordem pela hora', 'Order by time'),
      lines: [],
    });

    const cashier = staff(w, 'cashier', P(10.3, 4.55));
    const grillCook = staff(w, 'cook', P(5.5, 2.45));
    const asmCook = staff(w, 'chef', P(9.5, 2.45));
    const manager = staff(w, 'manager', P(2.0, 2.45));
    manager.data.name = L('Gerente', 'Manager');
    const runners = [staff(w, 'runner', P(7.6, 3.4)), staff(w, 'runner', P(8.2, 3.8))];
    runners.forEach((r, i) => {
      r.data.idle = P(7.6 + i * 0.6, 3.4 + i * 0.45);
      r.data.name = L(`Mensageiro ${i + 1}`, `Runner ${i + 1}`);
    });
    const collectorIdle = P(4.2, 3.7);
    const collector = staff(w, 'waiter', collectorIdle, 2.3);
    collector.data.name = L('Mensageiro das cópias', 'Copy runner');

    const spots = {
      grillDrop: P(6.4, 2.65),
      asmDrop: P(10.4, 2.65),
      regDrop: P(9.4, 4.45),
      out: [P(8.5, 4.45), P(7.5, 2.5), P(11.5, 2.5)],
      desk: P(3.3, 2.5),
    };

    // --- clocks and counters
    const BASE = 12 * 3600 + 37 * 60;
    const offset = [0, 2, -18];
    const rate = [1, 1, 0.97];
    const clockOf = (st: number) => BASE + w.t * rate[st] + offset[st];
    const counters = [0, 0, 0];
    const pile: Fact[] = [];
    const logged: Fact[] = [];
    const flagged = new Set<number>();
    let orderNo = 40;
    let served = 0;
    let carried: Fact[] = [];

    const stampEvent = (st: number, received?: number): number => {
      if (!lamport) return Math.floor(clockOf(st));
      const before = counters[st];
      counters[st] = Math.max(counters[st], received ?? 0) + 1;
      const sp = stamps[st]!;
      sp.n = counters[st];
      sp.flash = w.t;
      if (received !== undefined) {
        const jumped = received > before;
        w.narrate(
          `recv-${jumped ? 'jump' : 'step'}`,
          jumped
            ? L(
                `${STATION_NAMES[st].pt} recebeu um papel com nº ${received}, mas o seu numerador estava em ${before}: girou para ${counters[st]} antes de carimbar.`,
                `${STATION_NAMES[st].en} received a slip numbered ${received}, but its stamp was at ${before}: it turned to ${counters[st]} before stamping.`,
              )
            : L(
                `${STATION_NAMES[st].pt} recebeu um papel com nº ${received}; o seu numerador já estava em ${before}, maior, então só avançou para ${counters[st]}.`,
                `${STATION_NAMES[st].en} received a slip numbered ${received}; its own stamp was already at ${before}, higher, so it just moved to ${counters[st]}.`,
              ),
          L(
            `Regra de recebimento de Lamport: C = max(C, N) + 1 = max(${before}, ${received}) + 1 = ${counters[st]}. O efeito sempre recebe número maior que a causa.`,
            `Lamport receive rule: C = max(C, N) + 1 = max(${before}, ${received}) + 1 = ${counters[st]}. The effect always gets a higher number than its cause.`,
          ),
          'info',
          13,
        );
      }
      return counters[st];
    };

    const outQ: Fact[][] = [[], [], []];
    const pending: { t: number; run: () => void }[] = [];
    const record = (order: number, step: number, station: number, stamp: number) => {
      const f: Fact = { order, step, station, stamp };
      outQ[station].push(f);
      return f;
    };
    const label = (f: Fact) => (lamport ? `${f.stamp}` : hhmmss(f.stamp).slice(-5));

    // --- runners carry slips and trays between stations
    const jobs: Job[] = [];
    const runnerTick = (r: Actor) => {
      if (r.data.dawdle) return;
      if (r.busy && !r.data.homing) return;
      if (!jobs.length) {
        if (!r.busy && !r.near(r.data.idle, 0.2)) {
          r.data.homing = true;
          r.then(go(r.data.idle), run(() => (r.data.homing = false)));
        }
        return;
      }
      const j = jobs.shift()!;
      r.data.homing = false;
      r.now(
        go(j.from),
        run(() => r.hold(j.kind, j.kind === 'ticket' ? COLORS.mustard : COLORS.red, j.label)),
        go(j.to),
        run(() => {
          r.drop();
          j.deliver();
        }),
      );
    };

    // --- customers
    const queue: Actor[] = [];
    const queueSpot = (i: number) => (i === 0 ? P(10.5, 6.45) : i < 3 ? P(10.5 - (i - 1) * 0.7, 7.3) : P(9.1 - (i - 3) * 0.7, 7.3));
    const relayout = () => queue.forEach((c, i) => c.walkTo(queueSpot(i)));
    const waiting: Actor[] = [];
    const waitSpot = (i: number) => P(12.2 + (i % 3) * 0.55, 6.4 + Math.floor(i / 3) * 0.5);
    let cashierBusy = false;

    const spawnCustomer = () => {
      if (queue.length >= 6) return;
      const c = s.customer();
      c.then(
        go(s.door, s.inside),
        run(() => {
          queue.push(c);
          relayout();
        }),
      );
    };

    const takeOrder = (c: Actor) => {
      cashierBusy = true;
      cashier.pose = 'work';
      c.data.order = ++orderNo;
      c.say(L('Um cheese salada, por favor!', 'One cheeseburger, please!'), 1.2);
      c.then(
        wait(1.3),
        run(() => {
          cashier.pose = undefined;
          cashierBusy = false;
          const k = queue.indexOf(c);
          if (k >= 0) queue.splice(k, 1);
          relayout();
          const stamp = stampEvent(0);
          const f = record(c.data.order, 0, 0, stamp);
          waiting.push(c);
          c.walkTo(waitSpot(waiting.length - 1));
          jobs.push({ from: spots.regDrop, to: spots.grillDrop, kind: 'ticket', label: label(f), deliver: () => toGrill(f) });
        }),
        until(() => !!c.data.done),
      );
    };

    const toGrill = (f: Fact) => {
      const stamp = stampEvent(1, f.stamp);
      const g = record(f.order, 1, 1, stamp);
      grillCook.say(L(`Pedido ${f.order} na chapa!`, `Order ${f.order} on the grill!`), 1.2);
      const patties = griddle.patties as ({ c: number; order?: number } | null)[];
      const slot = { c: 0, order: f.order };
      const free = patties.indexOf(null);
      if (free >= 0) patties[free] = slot;
      else patties.push(slot);
      pending.push({ t: w.t + w.between(3.5, 4.5), run: () => {
        const k = patties.indexOf(slot);
        if (k >= 0) patties[k] = null;
        jobs.push({ from: spots.grillDrop, to: spots.asmDrop, kind: 'ticket', label: label(g), deliver: () => toAssembly(g) });
      } });
    };

    const toAssembly = (f: Fact) => {
      const stamp = stampEvent(2, f.stamp);
      const g = record(f.order, 2, 2, stamp);
      asmCook.say(L(`Pedido ${f.order} pronto!`, `Order ${f.order} ready!`), 1.2);
      asmBoard.busy = true;
      pending.push({ t: w.t + 2.2, run: () => {
        asmBoard.busy = false;
        jobs.push({ from: spots.asmDrop, to: spots.regDrop, kind: 'tray', label: label(g), deliver: () => toRegister(g) });
      } });
    };

    const toRegister = (f: Fact) => {
      const stamp = stampEvent(0, f.stamp);
      record(f.order, 3, 0, stamp);
      const c = waiting.find((x) => x.data.order === f.order);
      cashier.say(L(`Pedido ${f.order}!`, `Order ${f.order}!`), 1.2);
      served++;
      if (c) {
        waiting.splice(waiting.indexOf(c), 1);
        waiting.forEach((x, i) => x.walkTo(waitSpot(i)));
        c.data.done = true;
        c.mood = 'happy';
        c.hold('bag');
        s.out(c);
      }
    };

    // --- copy runner: outboxes → manager's desk (in a jumbled order)
    let lastRound = 0;
    const collectRound = () => {
      collector.data.round = true;
      const order = [2, 1, 0];
      const steps = order.flatMap((st) => [
        go(spots.out[st]),
        run(() => {
          carried.push(...outQ[st]);
          outQ[st] = [];
          outboxes[st].items = 0;
          if (carried.length) collector.hold('ticket', COLORS.white, String(carried.length));
        }),
      ]);
      const dawdle = collector.data.dawdle
        ? [
            go(P(6.4, 4.2)),
            run(() => {
              collector.say(L('E o jogo de ontem, hein?', 'How about last night’s game?'), 2.4);
              grillCook.think('⚽', 2);
            }),
            wait(6, 'talk'),
            run(() => (collector.data.dawdle = false)),
          ]
        : [];
      collector.then(
        ...steps,
        ...dawdle,
        go(spots.desk),
        run(() => {
          collector.drop();
          if (carried.length) {
            const shuffled = [...carried];
            for (let i = shuffled.length - 1; i > 0; i--) {
              const j = Math.floor(w.random() * (i + 1));
              [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
            }
            pile.push(...shuffled);
            carried = [];
            w.narrate(
              'pile',
              L(
                'O mensageiro largou a pilha de cópias na mesa do gerente, toda embaralhada: veio primeiro a montagem, depois a chapa, por último o caixa.',
                'The runner dropped the pile of copies on the manager’s desk, all jumbled: assembly first, then grill, register last.',
              ),
              L(
                'Mensagens chegam fora de ordem (caminhos e atrasos diferentes). O receptor não pode confiar na ordem de chegada, só no carimbo.',
                'Messages arrive out of order (different paths and delays). The receiver can’t trust arrival order, only the timestamp.',
              ),
              'info',
              16,
            );
          }
        }),
        go(collectorIdle),
        run(() => {
          collector.data.round = false;
        }),
      );
    };

    const keyOf = (f: Fact) => f.stamp * 4 + f.station * 0.1;
    let lastSort = 0;
    const sortOne = () => {
      const f = pile.shift();
      if (!f) return;
      logged.push(f);
      logged.sort((a, b) => keyOf(a) - keyOf(b));
      if (logged.length > 40) logged.splice(0, logged.length - 40);
      // causality check on this order
      const same = logged.filter((x) => x.order === f.order);
      const bad = same.find((x) => same.some((y) => y.step < x.step && keyOf(y) > keyOf(x)));
      if (bad && !flagged.has(f.order)) {
        flagged.add(f.order);
        const cause = same.find((y) => y.step < bad.step && keyOf(y) > keyOf(bad))!;
        manager.think('🤯', 2);
        manager.say(L(`${STEP_NAMES[bad.step].pt} antes de ${STEP_NAMES[cause.step].pt}?!`, `${STEP_NAMES[bad.step].en} before ${STEP_NAMES[cause.step].en}?!`), 2);
        w.narrate(
          'inversion',
          L(
            `No quadro do gerente, o pedido ${f.order} aparece “${STEP_NAMES[bad.step].pt}” às ${hhmmss(bad.stamp)} e “${STEP_NAMES[cause.step].pt}” às ${hhmmss(cause.stamp)}. Ficou ${STEP_NAMES[bad.step].pt} antes de ser ${STEP_NAMES[cause.step].pt}?`,
            `On the manager’s board, order ${f.order} shows “${STEP_NAMES[bad.step].en}” at ${hhmmss(bad.stamp)} and “${STEP_NAMES[cause.step].en}” at ${hhmmss(cause.stamp)}. ${STEP_NAMES[bad.step].en} before ${STEP_NAMES[cause.step].en}?`,
          ),
          L(
            'Clock skew: cada nó carimba com seu relógio físico; um efeito pode receber timestamp menor que a sua causa. Ordenar por hora física viola a relação happened-before.',
            'Clock skew: each node stamps with its own physical clock; an effect can get a smaller timestamp than its cause. Sorting by physical time violates happened-before.',
          ),
          'bad',
          9,
        );
      }
      if (lamport && same.length === 4 && w.t - lastSort > 14) {
        lastSort = w.t;
        const sorted = [...same].sort((a, b) => a.step - b.step);
        w.narrate(
          'lamport-ok',
          L(
            `Pedido ${f.order}: ${sorted.map((x) => `${STEP_NAMES[x.step].pt} nº ${x.stamp}`).join(' < ')}. As cópias chegaram embaralhadas, mas pelo número a ordem dos fatos sai certa.`,
            `Order ${f.order}: ${sorted.map((x) => `${STEP_NAMES[x.step].en} #${x.stamp}`).join(' < ')}. The copies arrived jumbled, but sorting by number gives the right order of facts.`,
          ),
          L(
            'Ordenar pelo relógio de Lamport respeita happened-before; empates entre eventos concorrentes são desfeitos pelo nome da estação, formando uma ordem total.',
            'Sorting by Lamport clock respects happened-before; ties between concurrent events are broken by station name, giving a total order.',
          ),
          'good',
          14,
        );
      }
    };

    const boardLines = () =>
      logged.slice(-5).map((f) => {
        const same = logged.filter((x) => x.order === f.order);
        const bad = same.some((y) => y.step < f.step && keyOf(y) > keyOf(f));
        const st = lamport ? `nº ${f.stamp}` : hhmmss(f.stamp);
        const stEn = lamport ? `#${f.stamp}` : hhmmss(f.stamp);
        return {
          t: L(`${bad ? '⚠ ' : ''}${st} · ${f.order} ${STEP_NAMES[f.step].pt}`, `${bad ? '⚠ ' : ''}${stEn} · ${f.order} ${STEP_NAMES[f.step].en}`),
          c: bad ? '#ff9a7a' : f.step === 3 ? '#bfe6b0' : undefined,
        };
      });

    w.narrate(
      'intro',
      lamport
        ? L(
            'Caixa, chapa e montagem trocam papeizinhos pelos mensageiros. Cada estação tem seu numerador de carimbo, e uma cópia de cada papel vai para a mesa do gerente.',
            'Register, grill and assembly swap slips through runners. Each station has its own numbering stamp, and a copy of every slip goes to the manager’s desk.',
          )
        : L(
            'Caixa, chapa e montagem trocam papeizinhos pelos mensageiros. Cada estação anota a hora do relógio da sua parede, e os relógios não batem entre si.',
            'Register, grill and assembly swap slips through runners. Each station writes the time from its own wall clock, and the clocks don’t agree.',
          ),
      lamport
        ? L('Três processos trocando mensagens, cada um com um relógio lógico (contador).', 'Three processes exchanging messages, each with a logical clock (a counter).')
        : L('Três processos com relógios físicos dessincronizados: a montagem está 18 s atrasada e ainda anda devagar.', 'Three processes with unsynchronized physical clocks: assembly is 18 s behind and running slow.'),
    );

    let scrapeAt = 9;

    return {
      act(id) {
        if (id === 'skew') {
          offset[1] += 45;
          grillCook.say(L('Acertei o relógio… acho.', 'Fixed the clock… I think.'), 1.6);
          w.narrate(
            'skew',
            L(
              'Alguém adiantou o relógio da chapa em 45 segundos. Agora a carne vai parecer ir para a chapa depois de o lanche ficar pronto.',
              'Someone set the grill clock 45 seconds ahead. Now the patty will seem to hit the grill after the burger is ready.',
            ),
            L(
              'Ajuste manual / NTP saltando o relógio: timestamps físicos não são monotônicos entre nós, e nem sempre dentro do mesmo nó.',
              'A manual or NTP clock jump: physical timestamps aren’t monotonic across nodes, and not always within one node.',
            ),
            'warn',
            2,
          );
        }
        if (id === 'late') {
          collector.data.dawdle = true;
          const r = runners.find((x) => !x.data.dawdle && !x.busy) ?? runners[0];
          if (!r.data.dawdle) {
            r.data.dawdle = true;
            r.now(
              go(P(5.2, 4.1)),
              run(() => r.say(L('Só um minutinho…', 'Just a minute…'), 1.8)),
              wait(5, 'talk'),
              run(() => (r.data.dawdle = false)),
            );
          }
          w.narrate(
            'late',
            L(
              'Um mensageiro parou para conversar no meio do caminho. Os papéis que ele carrega vão chegar bem depois dos que saíram mais tarde.',
              'A runner stopped to chat halfway. The slips he carries will arrive well after ones sent later.',
            ),
            L(
              'Atraso de rede arbitrário: a ordem de chegada das mensagens não reflete a ordem em que os eventos aconteceram.',
              'Arbitrary network delay: message arrival order doesn’t reflect the order in which events happened.',
            ),
            'warn',
            2,
          );
        }
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 0.75); n > 0; n--) spawnCustomer();
        const front = queue[0];
        if (front && !cashierBusy && front.near(queueSpot(0), 0.25) && front.data.order === undefined) takeOrder(front);
        register.busy = cashierBusy;
        for (const r of runners) runnerTick(r);
        for (let i = pending.length - 1; i >= 0; i--) {
          if (w.t >= pending[i].t) {
            const p = pending[i];
            pending.splice(i, 1);
            p.run();
          }
        }
        for (const pt of griddle.patties as ({ c: number } | null)[]) if (pt) pt.c += dt * 0.15;
        grillCook.pose = (griddle.patties as unknown[]).some(Boolean) ? 'work' : undefined;
        asmCook.pose = asmBoard.busy ? 'work' : undefined;
        if ((griddle.patties as unknown[]).some(Boolean) && w.chance(dt * 2)) w.puff('steam', P(5.5, 1.5), 1.1, 1);
        // local event at the grill
        if (w.t > scrapeAt) {
          scrapeAt = w.t + 9;
          if (lamport) {
            const before = counters[1];
            stampEvent(1);
            grillCook.say(L('Chapa raspada!', 'Griddle scraped!'), 1);
            w.narrate(
              'local',
              L(
                `A chapa raspou a grelha e girou o próprio numerador de ${before} para ${counters[1]}, sem falar com ninguém.`,
                `The grill scraped the griddle and turned its own stamp from ${before} to ${counters[1]}, without talking to anyone.`,
              ),
              L(
                'Evento local: C = C + 1. Os números das estações divergem livremente; só a troca de mensagens os amarra.',
                'Local event: C = C + 1. Station counters drift apart freely; only message exchange ties them together.',
              ),
              'info',
              30,
            );
          }
        }
        // copy runner
        const inOut = outQ.reduce((a, q) => a + q.length, 0);
        if (!collector.busy && !collector.data.round && inOut > 0 && (w.t - lastRound > 12 || inOut >= 8)) {
          lastRound = w.t;
          collectRound();
        }
        // manager sorts the pile
        manager.pose = pile.length ? 'count' : undefined;
        if (pile.length) w.every('sort', 0.55, sortOne);
        pileProp.items = pile.length;
        board.lines = boardLines();
        outboxes.forEach((b, i) => (b.items = outQ[i].length));
        if (!lamport) {
          signs.forEach((sg, i) => (sg.text = L(`${STATION_NAMES[i].pt} · ${hhmmss(clockOf(i))}`, `${STATION_NAMES[i].en} · ${hhmmss(clockOf(i))}`)));
        }
        const wrong = flagged.size;
        w.stat('served', L('Pedidos entregues', 'Orders handed out'), served, 'good');
        w.stat('pile', L('Cópias na pilha', 'Copies in the pile'), pile.length + carried.length + inOut);
        w.stat('wrong', L('Pedidos com ordem trocada', 'Orders shown out of order'), wrong, wrong ? 'bad' : 'good');
        if (lamport) w.stat('stamps', L('Numeradores (caixa · chapa · montagem)', 'Stamps (register · grill · assembly)'), counters.join(' · '));
        else w.stat('clocks', L('Relógios (caixa · chapa · montagem)', 'Clocks (register · grill · assembly)'), [0, 1, 2].map((i) => hhmmss(clockOf(i)).slice(-5)).join(' · '));
      },
    };
  },
};

// ------------------------------------------------------------------ dining philosophers
export const mesaRedonda: ScenarioDef = {
  id: 'mesa-redonda',
  group: 'equipe',
  icon: '🥢',
  title: L('Cinco cozinheiros, cinco pegadores', 'Five cooks, five tongs'),
  simulators: ['synchronization'],
  concepts: ['Dining Philosophers', 'Deadlock', 'Circular wait', 'Resource ordering', 'Arbitrator', 'Atomic acquisition', 'Starvation'],
  size: { w: 13, h: 10 },
  modes: [
    {
      id: 'ingenuo',
      label: L('Cada um pega o da esquerda', 'Everyone grabs the left one'),
      kitchen: L(
        'Cinco cozinheiros em volta da chapa redonda, um pegador entre cada dois. Para virar e servir o seu lanche, cada um precisa dos dois pegadores do lado. A regra: pegue o da esquerda e espere o da direita.',
        'Five cooks around the round griddle, one pair of tongs between each two. To flip and serve his burger each cook needs both tongs beside him. The rule: grab the left one, then wait for the right one.',
      ),
      system: L(
        'Jantar dos filósofos ingênuo: cada processo adquire o recurso da esquerda e bloqueia esperando o da direita. Se todos pegam o primeiro ao mesmo tempo, há espera circular: deadlock.',
        'Naive dining philosophers: each process takes its left resource and blocks waiting for the right one. If all take the first at once there is a circular wait: deadlock.',
      ),
    },
    {
      id: 'numerados',
      label: L('Pegadores numerados', 'Numbered tongs'),
      kitchen: L(
        'Os pegadores ganharam números de 1 a 5 e a regra mudou: pegue sempre primeiro o de número menor. Um dos cinco acaba começando pelo lado contrário.',
        'The tongs are numbered 1 to 5 and the rule changed: always grab the lower number first. One of the five ends up starting from the opposite side.',
      ),
      system: L(
        'Ordenação global de recursos: todos adquirem locks em ordem crescente. Sem ciclo no grafo de espera, deadlock é impossível.',
        'Global resource ordering: everyone acquires locks in increasing order. With no cycle in the wait-for graph, deadlock is impossible.',
      ),
    },
    {
      id: 'gerente',
      label: L('Gerente libera quatro', 'Manager lets four in'),
      kitchen: L(
        'O gerente fica ao lado da mesa e só deixa quatro cozinheiros mexerem nos pegadores ao mesmo tempo. Quem ganha o aceno dele usa um crachá verde; o quinto espera.',
        'The manager stands by the table and lets only four cooks touch the tongs at once. Whoever gets his nod wears a green badge; the fifth waits.',
      ),
      system: L(
        'Árbitro (garçom de Dijkstra): limitar a N−1 participantes quebra a espera circular, pois sempre sobra um recurso livre para alguém terminar.',
        'Arbitrator (Dijkstra’s waiter): capping at N−1 participants breaks the circular wait, since one resource is always left for someone to finish.',
      ),
    },
    {
      id: 'os-dois-ou-nada',
      label: L('Os dois ou nada', 'Both or none'),
      kitchen: L(
        'Ninguém segura pegador sozinho: o cozinheiro só estica as mãos quando os dois do lado estão livres, e pega os dois juntos. Se não, espera com as mãos para trás.',
        'Nobody holds a single pair of tongs: a cook only reaches out when both beside him are free, and takes both together. Otherwise he waits with hands behind his back.',
      ),
      system: L(
        'Aquisição atômica (tudo ou nada): sem posse parcial não há “segura e espera”, uma das condições de Coffman. O risco passa a ser starvation de quem tem vizinhos rápidos.',
        'Atomic (all-or-nothing) acquisition: with no partial holding there is no hold-and-wait, one of Coffman’s conditions. The risk becomes starvation of a cook with fast neighbours.',
      ),
    },
  ],
  actions: [{ id: 'race', icon: '🏁', label: L('Todos pegam ao mesmo tempo', 'Everyone grabs at once') }],
  build(w, mode) {
    const s = shop(w, { room: { x: 1, y: 1, w: 11, d: 6 }, floor: 'kitchen', sign: L('Chapa Redonda', 'Round Griddle'), doorX: 6.5 });
    const center = P(6, 3.9);
    const table = w.add<Prop>({
      kind: 'roundTable',
      x: center.x - 0.5,
      y: center.y - 0.5,
      n: 5,
      r: 1.25,
      tongs: [null, null, null, null, null] as (number | null)[],
      patties: [0.05, 0.15, 0.3, 0.4, 0.5] as (number | null)[],
      numbers: mode === 'numerados',
    });
    const tongs = table.tongs as (number | null)[];
    const patties = table.patties as (number | null)[];
    // walls and side furniture
    w.add({ kind: 'fridge', x: 1, y: 1, label: '❄' });
    w.add({ kind: 'shelf', x: 2, y: 1, w: 2, items: Array.from({ length: 8 }, () => ({ color: '#b4644a' })) });
    const rail = w.add<Prop>({ kind: 'rail', x: 4.0, y: 1, w: 2.5, z: 1.6, tickets: [] as Ticket[], max: 8 });
    counterRow(w, 1, 2.6, 3, 'y');
    w.add({ kind: 'board', x: 1, y: 3, z: 0.9 });
    w.add({ kind: 'crate', x: 1.1, y: 4.6, z: 0.9, s: 0.5, label: L('Sal', 'Salt'), color: COLORS.white });
    counterRow(w, 10, 1, 2, 'x', 'wood');
    w.add({ kind: 'book', x: 10, y: 1, z: 0.9, color: COLORS.navy });
    counterRow(w, 9.4, 4.6, 2, 'x', 'steel', 0.75);
    const chute = w.add<Prop>({ kind: 'chute', x: 9.4, y: 4.6, w: 2, plates: 0, max: 4 });
    w.add({ kind: 'sign', x: 9.5, y: 4.6, z: 1.6, len: 1.8, text: L('Saída de pratos', 'Plates out') });
    const rule =
      mode === 'ingenuo'
        ? L('Pegue o da esquerda primeiro', 'Left tongs first')
        : mode === 'numerados'
          ? L('Sempre o número menor primeiro', 'Lowest number first')
          : mode === 'gerente'
            ? L('No máximo 4 com pegador', 'At most 4 with tongs')
            : L('Os dois pegadores ou nenhum', 'Both tongs or none');
    w.add({ kind: 'sign', x: 6.7, y: 1, z: 1.2, len: 3.2, text: rule, color: '#2f3b33' });

    const N = 5;
    const R = 1.9;
    const cooks: Actor[] = [];
    for (let k = 0; k < N; k++) {
      const a = (k / N) * Math.PI * 2 - Math.PI / 2;
      const c = staff(w, k === 2 ? 'chef' : 'cook', P(center.x + Math.cos(a) * R, center.y + Math.sin(a) * R));
      c.face(center);
      c.data.k = k;
      c.data.state = 'cooking';
      c.data.held = [] as number[];
      c.data.reachT = 0;
      c.data.waitT = 0;
      c.data.backoff = 0;
      c.data.name = L(`Cozinheiro ${k + 1}`, `Cook ${k + 1}`);
      cooks.push(c);
    }
    const leftOf = (k: number) => k;
    const rightOf = (k: number) => (k + N - 1) % N;

    const managerHome = mode === 'gerente' ? P(8.8, 2.4) : P(10.9, 2.45);
    const manager = staff(w, 'manager', managerHome, 2.6);
    manager.hold('clipboard');
    manager.face(center);
    let permits = 0;

    const waiter = staff(w, 'waiter', P(10.4, 6.0));
    const waiterLoop = () => {
      waiter.then(
        go(P(10.4, 6.0)),
        until(() => (chute.plates as number) > 0),
        run(() => {
          chute.plates = Math.max(0, (chute.plates as number) - 1);
          waiter.hold('plate', '#7c4a2c');
        }),
        go(s.inside, s.door, P(s.door.x + 2, s.door.y)),
        wait(0.4),
        run(() => waiter.drop()),
        go(s.door, s.inside),
        run(waiterLoop),
      );
    };
    waiterLoop();

    let served = 0;
    let burned = 0;
    let deadlocks = 0;
    let deadT = 0;
    let rescuing = false;
    let maxWait = 0;
    let orderNo = 0;

    const showHands = (c: Actor) => {
      const held = c.data.held as number[];
      if (!held.length) c.drop();
      else c.hold('key', '#9aa4ae', held.map((t) => t + 1).join('·'));
    };
    const take = (c: Actor, t: number) => {
      tongs[t] = c.data.k;
      (c.data.held as number[]).push(t);
      showHands(c);
    };
    const releaseAll = (c: Actor) => {
      for (const t of c.data.held as number[]) if (tongs[t] === c.data.k) tongs[t] = null;
      c.data.held = [];
      showHands(c);
      if (c.data.permit) {
        c.data.permit = false;
        c.badge = undefined;
        permits--;
      }
    };

    const startServing = (c: Actor) => {
      c.data.state = 'serving';
      c.data.serveT = 1.7;
      c.data.waitT = 0;
      c.pose = 'work';
    };

    const acquire = (c: Actor, dt: number) => {
      const k = c.data.k as number;
      const L0 = leftOf(k);
      const R0 = rightOf(k);
      const held = c.data.held as number[];
      if (c.data.backoff > 0) {
        c.data.backoff -= dt;
        return;
      }
      if (mode === 'os-dois-ou-nada') {
        if (tongs[L0] === null && tongs[R0] === null) {
          take(c, L0);
          take(c, R0);
          startServing(c);
        }
        return;
      }
      if (mode === 'gerente' && !c.data.permit) {
        if (permits < N - 1 && !manager.data.busy) {
          permits++;
          c.data.permit = true;
          c.badge = COLORS.lettuce;
          manager.face(c.pos);
          manager.pose = 'point';
          manager.data.pointT = 0.8;
        } else {
          if (w.chance(dt * 0.6)) c.think('✋', 1);
          w.narrate(
            'arbiter',
            L(
              `${(c.data.name as L).pt} quer os pegadores, mas já há 4 crachás verdes na mesa. O gerente faz sinal de espera.`,
              `${(c.data.name as L).en} wants the tongs, but there are already 4 green badges at the table. The manager signals him to wait.`,
            ),
            L(
              'O árbitro admite no máximo N−1 processos na disputa; com 4 pessoas e 5 pegadores, pelo menos um consegue os dois e termina.',
              'The arbitrator admits at most N−1 processes into the contention; with 4 people and 5 tongs, at least one gets both and finishes.',
            ),
            'info',
            14,
          );
          return;
        }
      }
      const first = mode === 'numerados' ? Math.min(L0, R0) : L0;
      const second = first === L0 ? R0 : L0;
      if (!held.includes(first)) {
        if (tongs[first] === null) {
          take(c, first);
          c.data.reachT = 0.7;
        }
        return;
      }
      if (c.data.reachT > 0) {
        c.data.reachT -= dt;
        return;
      }
      if (tongs[second] === null) {
        take(c, second);
        startServing(c);
      }
    };

    w.narrate(
      'intro',
      L(
        'Cinco cozinheiros em volta da chapa redonda, cinco pegadores: um entre cada dois. Para virar e servir, cada um precisa dos dois pegadores do lado.',
        'Five cooks around the round griddle, five tongs: one between each pair. To flip and serve, each one needs both tongs beside him.',
      ),
      L('Cinco processos, cinco recursos compartilhados; cada processo precisa de dois recursos vizinhos ao mesmo tempo.', 'Five processes, five shared resources; each process needs two neighbouring resources at once.'),
    );

    return {
      act(id) {
        if (id !== 'race') return;
        for (const c of cooks) {
          const k = c.data.k as number;
          if (c.data.state === 'serving') {
            served++;
            c.pose = undefined;
          }
          releaseAll(c);
          if (patties[k] === null || c.data.state === 'serving') patties[k] = 0.56;
          else patties[k] = Math.max(patties[k]!, 0.56);
          c.data.state = 'hungry';
          c.data.backoff = 0;
          c.data.reachT = 0;
        }
        w.narrate(
          'race',
          L(
            'Os cinco lanches ficaram no ponto no mesmo instante, e os cinco cozinheiros esticaram as mãos juntos.',
            'All five burgers were done at the same instant, and the five cooks reached out together.',
          ),
          mode === 'ingenuo'
            ? L('Condição de corrida perfeita: todos adquirem o primeiro recurso ao mesmo tempo, o cenário clássico de deadlock.', 'A perfect race: everyone acquires the first resource at once, the classic deadlock setup.')
            : L('Mesma corrida, mas o protocolo de aquisição impede a espera circular.', 'Same race, but the acquisition protocol prevents the circular wait.'),
          'warn',
          2,
        );
      },
      tick(dt) {
        // orders arrive from the dining room
        const tickets = rail.tickets as Ticket[];
        for (let n = w.arrivals(dt, 1.3); n > 0; n--) if (tickets.length < 8) tickets.push({ n: (++orderNo % 90) + 10 });
        if (manager.data.pointT > 0) {
          manager.data.pointT -= dt;
          if (manager.data.pointT <= 0 && !rescuing) manager.pose = undefined;
        }
        for (const c of cooks) {
          const k = c.data.k as number;
          if (patties[k] !== null) {
            patties[k] = patties[k]! + dt * 0.11;
            if (patties[k]! > 1.5 && w.chance(dt * 2.5)) w.puff('smoke', P(center.x + Math.cos((k / N) * Math.PI * 2 - Math.PI / 2) * 0.9, center.y + Math.sin((k / N) * Math.PI * 2 - Math.PI / 2) * 0.9), 0.95, 1);
          }
          switch (c.data.state) {
            case 'idle':
              c.pose = undefined;
              if (tickets.length) {
                tickets.shift();
                patties[k] = 0;
                c.data.state = 'cooking';
                c.say(L('Mais um na chapa!', 'One more on!'), 0.9);
              }
              break;
            case 'cooking':
              c.pose = undefined;
              if (patties[k] === null) c.data.state = 'idle';
              else if (patties[k]! >= 0.55) c.data.state = 'hungry';
              break;
            case 'hungry':
              c.pose = undefined;
              c.data.waitT += dt;
              maxWait = Math.max(maxWait, c.data.waitT);
              if (!rescuing) acquire(c, dt);
              if (patties[k] !== null && patties[k]! > 1.5 && !c.data.burnSaid) {
                c.data.burnSaid = true;
                burned++;
                c.think('🔥', 1.5);
                w.narrate(
                  'burn',
                  L(
                    `O lanche do ${(c.data.name as L).pt} está queimando: ele segura ${(c.data.held as number[]).length === 1 ? 'um pegador' : 'nada'} e não consegue o outro.`,
                    `${(c.data.name as L).en}’s burger is burning: he holds ${(c.data.held as number[]).length === 1 ? 'one pair of tongs' : 'nothing'} and can’t get the other.`,
                  ),
                  L('Processo bloqueado esperando recurso: o trabalho dele perde o prazo enquanto espera.', 'A process blocked waiting for a resource: its work misses its deadline while it waits.'),
                  'bad',
                  10,
                );
              }
              if (mode === 'os-dois-ou-nada' && c.data.waitT > 7) {
                w.narrate(
                  'starve',
                  L(
                    `${(c.data.name as L).pt} espera há ${Math.round(c.data.waitT)} s: os vizinhos pegam e soltam os pegadores, mas nunca os dois estão livres ao mesmo tempo para ele.`,
                    `${(c.data.name as L).en} has waited ${Math.round(c.data.waitT)} s: his neighbours keep taking and dropping tongs, but both are never free at the same time for him.`,
                  ),
                  L('Sem deadlock, mas com risco de starvation: nada garante que um processo será atendido se os vizinhos se revezam.', 'No deadlock, but starvation risk: nothing guarantees a process gets served if its neighbours keep alternating.'),
                  'warn',
                  16,
                );
              }
              break;
            case 'serving':
              c.data.serveT -= dt;
              if (c.data.serveT <= 0) {
                const wasBurned = patties[k] !== null && patties[k]! > 1.5;
                patties[k] = null;
                releaseAll(c);
                c.pose = undefined;
                c.data.burnSaid = false;
                if (wasBurned) {
                  c.say(L('Queimou… pro lixo.', 'Burned… into the bin.'), 1.2);
                } else {
                  served++;
                  chute.plates = Math.min(4, (chute.plates as number) + 1);
                  c.say(L('Saindo!', 'Order up!'), 0.9);
                  w.narrate(
                    'served',
                    L(
                      `${(c.data.name as L).pt} pegou os dois pegadores, virou, serviu e devolveu os dois para a mesa.`,
                      `${(c.data.name as L).en} got both tongs, flipped, served and put both back on the table.`,
                    ),
                    L('Seção crítica concluída: os dois recursos são liberados e os vizinhos podem progredir.', 'Critical section done: both resources are released and the neighbours can progress.'),
                    'good',
                    18,
                  );
                }
                c.data.state = 'rest';
                c.data.restT = w.between(0.8, 2.2) / (1 + 0.4 * w.rush);
              }
              break;
            case 'rest':
              c.pose = undefined;
              c.data.restT -= dt;
              if (c.data.restT <= 0) c.data.state = 'idle';
              break;
          }
        }

        // deadlock: everyone hungry, each holding exactly one pair of tongs
        const stuck = cooks.every((c) => c.data.state === 'hungry' && (c.data.held as number[]).length === 1);
        if (stuck && !rescuing) {
          deadT += dt;
          if (deadT > 1.2 && deadT - dt <= 1.2) {
            deadlocks++;
            cooks.forEach((c) => c.think('😬', 3));
            w.narrate(
              'deadlock',
              L(
                'Travou! Cada cozinheiro segura o pegador da esquerda e espera o da direita, que está na mão do vizinho. Ninguém solta, ninguém vira, e os lanches começam a queimar.',
                'Stuck! Every cook holds his left tongs and waits for the right ones, which are in his neighbour’s hand. Nobody lets go, nobody flips, and the burgers start to burn.',
              ),
              L(
                'Deadlock: exclusão mútua + segura-e-espera + sem preempção + espera circular (as quatro condições de Coffman) estão presentes ao mesmo tempo.',
                'Deadlock: mutual exclusion + hold-and-wait + no preemption + circular wait (all four Coffman conditions) hold at once.',
              ),
              'bad',
              2,
            );
          }
          if (deadT > 8) {
            rescuing = true;
            manager.data.busy = true;
            manager.now(
              go(P(center.x + 0.2, center.y + 2.6)),
              run(() => {
                manager.face(center);
                manager.pose = 'hand';
                manager.say(L('Todo mundo solta os pegadores!', 'Everybody drop the tongs!'), 2);
              }),
              wait(1.2),
              run(() => {
                for (const c of cooks) {
                  releaseAll(c);
                  c.data.backoff = w.between(0.2, 2.6);
                }
                manager.pose = undefined;
                rescuing = false;
                deadT = 0;
                w.narrate(
                  'rescue',
                  L(
                    'O gerente mandou todos soltarem. Cada um espera um tempinho diferente antes de tentar de novo, e a mesa volta a andar.',
                    'The manager made everyone let go. Each cook waits a slightly different moment before trying again, and the table gets moving.',
                  ),
                  L(
                    'Recuperação de deadlock por intervenção externa: preempção forçada dos recursos e novas tentativas com atraso aleatório. Funciona, mas o tempo perdido não volta.',
                    'Deadlock recovery by outside intervention: forced preemption plus retries with random delay. It works, but the lost time is gone.',
                  ),
                  'warn',
                  2,
                );
              }),
              go(managerHome),
              run(() => {
                manager.data.busy = false;
                manager.face(center);
              }),
            );
          }
        } else if (!stuck) deadT = 0;

        w.stat('served', L('Lanches servidos', 'Burgers served'), served, 'good');
        w.stat('burned', L('Lanches queimados', 'Burgers burned'), burned, burned ? 'bad' : undefined);
        w.stat('dead', L('Travamentos da mesa', 'Table freezes'), deadlocks, deadlocks ? 'bad' : 'good');
        w.stat('tongs', L('Pegadores na mesa', 'Tongs on the table'), `${tongs.filter((t) => t === null).length}/5`);
        w.stat('wait', L('Maior espera com fome', 'Longest hungry wait'), `${maxWait.toFixed(1)} s`, maxWait > 8 ? 'warn' : undefined);
        if (mode === 'gerente') w.stat('permits', L('Crachás verdes', 'Green badges'), `${permits}/4`);
      },
    };
  },
};

// ------------------------------------------------------------------ mutex / semaphore
export const despensa: ScenarioDef = {
  id: 'despensa',
  group: 'equipe',
  icon: '🗝️',
  title: L('A lousa da despensa e a câmara fria', 'The pantry chalkboard and the walk-in'),
  simulators: ['synchronization-algorithms'],
  concepts: ['Race condition', 'Lost update', 'Read-modify-write', 'Critical section', 'Mutex', 'Counting semaphore', 'Lock contention'],
  size: { w: 15, h: 11 },
  modes: [
    {
      id: 'sem-chave',
      label: L('Despensa aberta', 'Open pantry'),
      kitchen: L(
        'Quem precisa de pão lê o número na lousa, vai até a prateleira, pega e volta para escrever o número novo. Ninguém espera ninguém: dois podem ler o mesmo número ao mesmo tempo.',
        'Whoever needs buns reads the number on the chalkboard, walks to the shelf, takes some and comes back to write the new number. Nobody waits for anybody: two can read the same number at once.',
      ),
      system: L(
        'Ler-modificar-escrever sem exclusão mútua: condição de corrida. Duas leituras concorrentes do mesmo valor fazem uma escrita apagar a outra (lost update).',
        'Read-modify-write without mutual exclusion: a race condition. Two concurrent reads of the same value make one write erase the other (lost update).',
      ),
    },
    {
      id: 'chave-unica',
      label: L('Chave única no gancho', 'One key on the hook'),
      kitchen: L(
        'A despensa tem uma única chave, pendurada num gancho ao lado da lousa. Só quem está com a chave lê, pega e reescreve o número; os outros esperam encostados na parede.',
        'The pantry has a single key, hanging on a hook by the chalkboard. Only whoever holds the key reads, takes and rewrites the number; the others wait against the wall.',
      ),
      system: L(
        'Mutex: um único processo por vez na seção crítica (ler-modificar-escrever). Sem atualizações perdidas, ao custo de serializar e criar fila (contenção).',
        'Mutex: one process at a time in the critical section (read-modify-write). No lost updates, at the cost of serializing and queueing (contention).',
      ),
    },
    {
      id: 'aventais',
      label: L('Três aventais térmicos', 'Three thermal aprons'),
      kitchen: L(
        'Na porta da câmara fria há três aventais térmicos azuis. Sem avental ninguém entra, então no máximo três pessoas ficam lá dentro; o quarto espera alguém sair e pendurar o avental.',
        'Three blue thermal aprons hang by the walk-in door. Nobody goes in without one, so at most three people are inside; the fourth waits for someone to come out and hang an apron back.',
      ),
      system: L(
        'Semáforo contador iniciado em 3: pegar avental é wait()/P (decrementa, bloqueia em zero); devolver é signal()/V (incrementa e acorda um da fila).',
        'Counting semaphore initialised to 3: taking an apron is wait()/P (decrement, block at zero); hanging it back is signal()/V (increment and wake one waiter).',
      ),
    },
  ],
  actions: [{ id: 'rush', icon: '🏃', label: L('Correria na despensa', 'Pantry rush') }],
  build(w, mode) {
    const keyMode = mode === 'chave-unica';
    const apronMode = mode === 'aventais';
    const s = shop(w, { room: { x: 1, y: 1, w: 13, d: 7 }, floor: 'kitchen', sign: L('Dinamos · Cozinha', 'Dinamos · Kitchen'), doorX: 10.5 });
    s.roomProp.zones = [
      { x: 1, y: 1, w: 4, d: 3, floor: 'wood' },
      { x: 9, y: 1, w: 5, d: 3, floor: 'tile' },
    ];
    // pantry
    const CAP = 12;
    const buns = Array.from({ length: CAP }, (_, i) => ({ color: '#d6a05a', gone: i >= 10 }));
    w.add({ kind: 'shelf', x: 1.2, y: 1, w: 2.6, items: buns });
    let real = 10;
    let boardVal = 10;
    const setReal = (n: number) => {
      real = Math.max(0, Math.min(CAP, n));
      buns.forEach((b, i) => (b.gone = i >= real));
    };
    const board = w.add<Prop>({ kind: 'chalk', x: 3.9, y: 1, len: 2.0, h: 0.8, z: 1.05, title: L('Estoque', 'Stock'), lines: [] });
    w.add({ kind: 'crate', x: 1.1, y: 3.4, label: L('Farinha', 'Flour'), color: '#e8dcc0' });
    w.add({ kind: 'crate', x: 1.1, y: 4.2, label: L('Farinha', 'Flour'), color: '#e8dcc0' });
    w.add({ kind: 'door', x: 1, y: 5.1, face: 'y', len: 1, label: L('Depósito', 'Storeroom') });
    const hook = keyMode ? w.add<Prop>({ kind: 'hook', x: 6.2, y: 1, z: 1.05, key: 1 }) : null;
    if (keyMode) w.add({ kind: 'sign', x: 6.0, y: 1, z: 1.52, len: 1.0, text: L('Chave', 'Key'), hang: false });
    // walk-in freezer, three sections
    const walkins = [10.1, 11.4, 12.7].map((x) =>
      w.add<Prop>({ kind: 'walkin', x, y: 1, w: 1.25, d: 1, h: 1.9, open: false, boxes: [COLORS.red, '#b4644a', COLORS.red, '#b4644a'] }),
    );
    w.add({ kind: 'sign', x: 10.3, y: 1, z: 2.0, len: 3.4, text: apronMode ? L('Câmara fria · só com avental', 'Walk-in · apron required') : L('Câmara fria', 'Walk-in'), color: '#2a3f66' });
    w.add({ kind: 'floorMark', x: 9, y: 3.95, w: 5, d: 0.08, style: 'tape', color: '#40a3d8' });
    w.add({ kind: 'floorMark', x: 9, y: 1, w: 0.08, d: 3, style: 'tape', color: '#40a3d8' });
    const pegs = apronMode ? w.add<Prop>({ kind: 'pegboard', x: 7.4, y: 1, len: 1.3, h: 0.5, z: 1.0, pins: [true, true, true], cols: 3, pinColor: '#40a3d8' }) : null;
    if (apronMode) w.add({ kind: 'sign', x: 7.3, y: 1, z: 1.55, len: 1.5, text: L('Aventais', 'Aprons'), hang: false });
    // cooking island
    counterRow(w, 7, 4.8, 7, 'x');
    [7, 9, 11, 13].forEach((x) => w.add({ kind: 'griddle', x, y: 4.8, patties: [{ c: 0.4 }, { c: 0.7 }] }));
    [8, 10, 12].forEach((x) => w.add({ kind: 'board', x, y: 4.8, z: 0.9 }));
    w.add({ kind: 'plant', x: 1.2, y: 6.9 });

    const homes = [7.5, 9.0, 10.5, 12.0, 13.5].map((x) => P(x, 6.25));
    const cooks = homes.map((h, i) => {
      const c = staff(w, i === 2 ? 'chef' : 'cook', P(h.x, h.y), 2.7);
      c.data.i = i;
      c.data.home = h;
      c.data.pending = 0;
      c.data.trip = false;
      c.data.nextTry = 0;
      c.data.workT = 0;
      c.data.name = L(`Cozinheiro ${i + 1}`, `Cook ${i + 1}`);
      return c;
    });
    const stocker = staff(w, 'stock', P(2.2, 6.2), 2.5);
    stocker.data.i = 5;
    stocker.data.name = L('Estoquista', 'Stock keeper');
    stocker.data.home = P(2.2, 6.2);
    const manager = staff(w, 'manager', P(3.6, 6.7), 2.4);
    manager.hold('clipboard');
    manager.data.home = P(3.6, 6.7);

    const boardSpot = (i: number) => P(4.1 + (i % 3) * 0.42, 2.0 + Math.floor(i / 3) * 0.4);
    const shelfSpot = (i: number) => P(1.7 + (i % 4) * 0.42, 2.2 + Math.floor(i / 4) * 0.4);
    const hookSpot = P(6.45, 1.95);
    const apronSpot = P(8.05, 1.95);
    const slotSpots = walkins.map((wk) => P(wk.x + 0.62, 2.85));
    const slotUsed = [false, false, false];
    const keyLine = new Line([P(6.6, 2.55), P(6.6, 4.3), P(5.4, 4.6), P(4.2, 4.9)], 0.62);
    const apronLine = new Line([P(8.4, 2.45), P(8.4, 3.95), P(6.6, 4.3), P(6.6, 6.2)], 0.62);
    const toWest = (c: Actor): Vec[] => (c.x > 6.5 ? [P(c.x, 6.3), P(6.4, 6.3), P(6.4, 4.4)] : []);
    const toHome = (c: Actor): Vec[] => (c.data.home.x > 6.5 ? [P(6.4, 4.4), P(6.4, 6.3), c.data.home] : [c.data.home]);
    const nm = (c: Actor) => c.data.name as L;

    let lost = 0;
    let served = 0;
    let lastWrite: { who: Actor; read: number; wrote: number; t: number } | null = null;
    let needRestock = false;
    let maxInside = 0;
    let readersNow = 0;

    const readStep = (c: Actor) =>
      run(() => {
        c.data.read = boardVal;
        c.data.readT = w.t;
        readersNow++;
        c.say(L(`Pães: ${boardVal}…`, `Buns: ${boardVal}…`), 1.1);
      });
    const writeStep = (c: Actor) =>
      run(() => {
        readersNow = Math.max(0, readersNow - 1);
        const delta = c.data.delta as number;
        if (!delta) return;
        const before = boardVal;
        const next = Math.max(0, (c.data.read as number) + delta);
        if (before !== c.data.read && lastWrite && lastWrite.who !== c) {
          lost++;
          const other = lastWrite.who;
          w.narrate(
            'lost',
            L(
              `${nm(other).pt} e ${nm(c).pt} leram “Pães: ${c.data.read}” quase juntos. ${nm(other).pt} escreveu ${lastWrite.wrote}; agora ${nm(c).pt} apaga e escreve ${next}. A lousa diz ${next}, a prateleira tem ${real}.`,
              `${nm(other).en} and ${nm(c).en} read “Buns: ${c.data.read}” almost together. ${nm(other).en} wrote ${lastWrite.wrote}; now ${nm(c).en} wipes it and writes ${next}. The board says ${next}, the shelf holds ${real}.`,
            ),
            L(
              'Lost update: as duas operações leram o mesmo valor antigo e a última escrita sobrescreveu a outra. Clássica condição de corrida em ler-modificar-escrever.',
              'Lost update: both operations read the same old value and the last write overwrote the other. A classic read-modify-write race condition.',
            ),
            'bad',
            7,
          );
        }
        boardVal = next;
        lastWrite = { who: c, read: c.data.read, wrote: next, t: w.t };
        w.puff('chalk', P(4.7, 1.1), 1.5, 4);
        c.say(L(`Pães: ${next}`, `Buns: ${next}`), 1);
      });
    const takeStep = (c: Actor, want: number) =>
      run(() => {
        const got = Math.min(want, real);
        setReal(real - got);
        c.data.delta = -got;
        c.data.got = got;
        if (got) c.hold('bread');
        else {
          needRestock = true;
          c.pose = 'panic';
          c.say(L(`A lousa diz ${c.data.read}, mas acabou o pão!`, `The board says ${c.data.read}, but the buns are gone!`), 1.8);
          if (c.data.read > 0) {
            w.narrate(
              'empty',
              L(
                `A lousa dizia ${c.data.read}, mas a prateleira está vazia! ${nm(c).pt} volta de mãos abanando.`,
                `The board said ${c.data.read}, but the shelf is empty! ${nm(c).en} goes back empty-handed.`,
              ),
              L('Decisão tomada sobre um estado compartilhado corrompido: o contador não reflete mais a realidade.', 'A decision made on corrupted shared state: the counter no longer matches reality.'),
              'bad',
              10,
            );
          }
        }
      });
    const finish = (c: Actor) =>
      run(() => {
        c.pose = undefined;
        c.drop();
        c.badge = undefined;
        const got = (c.data.got as number) ?? 0;
        if (c !== stocker) {
          c.data.pending = Math.max(0, c.data.pending - got);
          c.data.workT = 1.3 * got;
          served += got;
        }
        c.data.trip = false;
        c.data.nextTry = w.t + 1;
      });

    let holder: Actor | null = null;
    const pantryTrip = (c: Actor, want: number) => {
      c.data.trip = true;
      c.data.got = 0;
      c.data.delta = 0;
      const i = c.data.i as number;
      const pre = keyMode
        ? [
            go(...toWest(c)),
            run(() => keyLine.join(c)),
            until(() => {
              if (keyLine.frontReady() === c && hook!.key !== null) return true;
              if (keyLine.length >= 3) {
                w.narrate(
                  'key-wait',
                  L(
                    `${keyLine.length} pessoas esperam a chave encostadas na parede, enquanto ${nm(holder ?? c).pt} está lá dentro com ela.`,
                    `${keyLine.length} people wait for the key against the wall while ${nm(holder ?? c).en} is inside with it.`,
                  ),
                  L(
                    'Contenção do mutex: processos bloqueados esperando o lock. A vazão do sistema fica limitada ao tempo da seção crítica.',
                    'Mutex contention: processes blocked waiting for the lock. System throughput is capped by the critical-section time.',
                  ),
                  'warn',
                  14,
                );
              }
              return false;
            }),
            run(() => {
              keyLine.leave(c);
              hook!.key = null;
              holder = c;
              c.badge = COLORS.mustard;
              c.say(L('Peguei a chave.', 'Got the key.'), 0.9);
            }),
            go(boardSpot(i)),
          ]
        : [go(...toWest(c), boardSpot(i))];
      const post = keyMode
        ? [
            go(hookSpot),
            run(() => {
              hook!.key = 1;
              holder = null;
              c.badge = undefined;
              if (boardVal === real && w.t > 12) {
                w.narrate(
                  'key-ok',
                  L(`Chave de volta no gancho. A lousa e a prateleira batem: ${real} pães.`, `Key back on the hook. Board and shelf agree: ${real} buns.`),
                  L('Com exclusão mútua não há atualizações perdidas: as operações ficam serializadas.', 'With mutual exclusion there are no lost updates: operations are serialized.'),
                  'good',
                  20,
                );
              }
            }),
          ]
        : [];
      const middle =
        c === stocker
          ? [
              readStep(c),
              wait(0.6, 'count'),
              go(P(1.6, 5.6)),
              run(() => c.hold('box', COLORS.wood)),
              wait(0.8, 'work'),
              go(shelfSpot(i)),
              run(() => {
                const add = Math.min(6, CAP - real);
                setReal(real + add);
                c.data.delta = add;
                c.drop();
                needRestock = false;
              }),
              wait(0.8, 'work'),
              go(boardSpot(i)),
              writeStep(c),
              run(() => {
                if (!keyMode && boardVal !== real) {
                  w.narrate(
                    'restock-race',
                    L(
                      `O estoquista leu ${c.data.read}, foi buscar a caixa e escreveu ${boardVal}, sem ver o que saiu da prateleira enquanto isso. Na prateleira: ${real}.`,
                      `The stock keeper read ${c.data.read}, fetched the box and wrote ${boardVal}, without seeing what left the shelf meanwhile. On the shelf: ${real}.`,
                    ),
                    L('Incremento não atômico: x = x + n com a leitura e a escrita separadas no tempo deixa o contador errado.', 'Non-atomic increment: x = x + n with read and write separated in time leaves the counter wrong.'),
                    'warn',
                    12,
                  );
                }
              }),
              wait(0.5, 'work'),
            ]
          : [readStep(c), wait(0.7, 'count'), go(shelfSpot(i)), takeStep(c, want), wait(0.6, 'work'), go(boardSpot(i)), writeStep(c), wait(0.5, 'work')];
      c.then(...pre, ...middle, ...post, go(...toHome(c)), finish(c));
    };

    const apronTrip = (c: Actor) => {
      c.data.trip = true;
      c.data.got = 0;
      const pins = pegs!.pins as boolean[];
      const back = c === stocker ? [P(6.6, 4.35), c.data.home] : [P(6.6, 4.35), P(6.6, 6.35), c.data.home];
      c.then(
        go(...(c.x > 6.6 ? [P(c.x, 6.35), P(6.6, 6.35)] : [P(6.6, 6.35)])),
        run(() => apronLine.join(c)),
        until(() => {
          const free = pins.filter(Boolean).length;
          if (apronLine.frontReady() === c && free > 0) return true;
          if (apronLine.frontReady() === c && free === 0) {
            c.think('🥶', 1);
            w.narrate(
              'apron-wait',
              L(
                'Os três aventais estão em uso: tem três pessoas lá dentro. O próximo espera na porta, olhando o gancho vazio.',
                'All three aprons are in use: three people are inside. The next one waits at the door, staring at the empty pegs.',
              ),
              L('Semáforo em zero: wait() bloqueia o processo até alguém chamar signal().', 'Semaphore at zero: wait() blocks the process until someone calls signal().'),
              'warn',
              12,
            );
          }
          return false;
        }),
        run(() => {
          apronLine.leave(c);
          const k = pins.indexOf(true);
          pins[k] = false;
          c.data.look0 = c.look;
          c.look = { ...c.look, apron: '#40a3d8' };
          const slot = slotUsed.indexOf(false);
          slotUsed[slot] = true;
          c.data.slot = slot;
        }),
        go(P(9.4, 3.3)),
        run(() => c.walkTo(slotSpots[c.data.slot])),
        until(() => c.path.length === 0),
        wait(w.between(2.4, 3.4), 'work'),
        run(() => {
          slotUsed[c.data.slot] = false;
          c.hold(c === stocker ? 'box' : 'meat', c === stocker ? COLORS.wood : undefined);
          c.data.got = c === stocker ? 0 : Math.min(2, Math.max(1, c.data.pending));
        }),
        go(P(9.4, 3.3), apronSpot),
        run(() => {
          const k = pins.indexOf(false);
          if (k >= 0) pins[k] = true;
          c.look = c.data.look0;
          if (apronLine.length) {
            w.narrate(
              'apron-back',
              L('Alguém saiu e pendurou o avental; o primeiro da fila já está vestindo.', 'Someone came out and hung the apron back; the first in line is already putting it on.'),
              L('signal(): o contador volta a 1 e um processo bloqueado é acordado.', 'signal(): the counter goes back to 1 and one blocked process is woken up.'),
              'good',
              14,
            );
          }
        }),
        go(...back),
        finish(c),
      );
    };

    const startTrip = (c: Actor) => {
      if (c.data.trip) return;
      if (apronMode) apronTrip(c);
      else pantryTrip(c, Math.min(2, Math.max(1, c.data.pending)));
    };

    w.narrate(
      'intro',
      apronMode
        ? L('A câmara fria tem três aventais térmicos no gancho da porta. Sem avental, ninguém entra.', 'The walk-in has three thermal aprons on the door pegs. No apron, no entry.')
        : keyMode
          ? L('Uma única chave no gancho ao lado da lousa: só quem está com ela mexe na prateleira e no número.', 'A single key on the hook by the chalkboard: only whoever holds it touches the shelf and the number.')
          : L('A lousa da despensa diz quantos pães restam. Quem pega pão lê o número, vai à prateleira e depois corrige a lousa.', 'The pantry chalkboard says how many buns are left. Whoever takes buns reads the number, goes to the shelf and then fixes the board.'),
      apronMode
        ? L('Um semáforo contador com 3 permissões controla o acesso a um recurso que aguenta até 3 usuários.', 'A counting semaphore with 3 permits guards a resource that fits up to 3 users.')
        : keyMode
          ? L('A chave é um mutex: a seção crítica ler-modificar-escrever fica protegida.', 'The key is a mutex: the read-modify-write critical section is protected.')
          : L('Um contador compartilhado atualizado com ler-modificar-escrever, sem nenhum controle de concorrência.', 'A shared counter updated with read-modify-write and no concurrency control at all.'),
    );

    return {
      act(id) {
        if (id !== 'rush') return;
        for (const c of cooks) {
          c.data.pending = Math.min(3, c.data.pending + 1);
          c.data.nextTry = 0;
          startTrip(c);
        }
        if (apronMode) startTrip(stocker);
        w.narrate(
          'rush',
          L('Correria! Os cinco cozinheiros largam a chapa e vão buscar mercadoria ao mesmo tempo.', 'Rush! All five cooks leave the griddle and go fetch supplies at the same time.'),
          apronMode
            ? L('Rajada de acessos concorrentes: o semáforo deixa 3 trabalharem em paralelo e enfileira o resto.', 'A burst of concurrent access: the semaphore lets 3 work in parallel and queues the rest.')
            : keyMode
              ? L('Rajada de acessos concorrentes: o mutex serializa todos; a fila cresce, mas a lousa continua certa.', 'A burst of concurrent access: the mutex serializes everyone; the line grows, but the board stays right.')
              : L('Rajada de acessos concorrentes sem proteção: várias leituras do mesmo valor, várias escritas perdidas.', 'A burst of unprotected concurrent access: many reads of the same value, many lost writes.'),
          'warn',
          2,
        );
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 1.2); n > 0; n--) {
          const c = w.pick(cooks);
          c.data.pending = Math.min(3, c.data.pending + 1);
        }
        for (const c of cooks) {
          if (c.data.workT > 0) {
            c.data.workT -= dt;
            c.pose = 'work';
            if (c.data.workT <= 0) c.pose = undefined;
          } else if (!c.data.trip && c.data.pending > 0 && w.t >= c.data.nextTry) startTrip(c);
          if (!c.data.trip && c.data.pending > 0 && c.data.workT <= 0 && w.chance(dt * 0.3)) c.think(apronMode ? '🥩' : '🍞', 1);
        }
        if (!apronMode) {
          if ((boardVal <= 3 || needRestock) && !stocker.data.trip && real < CAP - 2) pantryTrip(stocker, 0);
          if (mode === 'sem-chave' && !manager.busy) {
            w.every('recount', 24, () => {
              if (boardVal === real || manager.busy) return;
              manager.then(
                go(P(4.9, 2.4)),
                run(() => {
                  manager.pose = 'count';
                  manager.say(L('Deixa eu contar na mão…', 'Let me count by hand…'), 1.4);
                }),
                wait(1.6),
                run(() => {
                  const was = boardVal;
                  boardVal = real;
                  manager.pose = undefined;
                  w.puff('chalk', P(4.7, 1.1), 1.5, 6);
                  w.narrate(
                    'recount',
                    L(`O gerente contou a prateleira na mão: a lousa dizia ${was}, mas são ${real}. Apagou e corrigiu.`, `The manager counted the shelf by hand: the board said ${was}, but there are ${real}. He wiped it and fixed it.`),
                    L('Reconciliação a partir da fonte real. Corrige o sintoma, não a causa: sem exclusão mútua o erro volta.', 'Reconciliation from the source of truth. It fixes the symptom, not the cause: without mutual exclusion the error returns.'),
                    'info',
                    4,
                  );
                }),
                go(manager.data.home),
              );
            });
          }
        } else {
          w.every('stock-cold', 17, () => startTrip(stocker));
          walkins.forEach((wk, k) => (wk.open = slotUsed[k]));
          const inside = (pegs!.pins as boolean[]).filter((p) => !p).length;
          maxInside = Math.max(maxInside, inside);
        }
        if (mode === 'sem-chave' && readersNow >= 2) {
          w.narrate(
            'two-readers',
            L('Dois cozinheiros estão com o mesmo número da lousa na cabeça, cada um indo pegar o seu pão.', 'Two cooks are carrying the same board number in their heads, each going to grab buns.'),
            L('Duas transações concorrentes leram o mesmo estado: a próxima escrita de uma vai apagar a da outra.', 'Two concurrent transactions read the same state: one’s next write will erase the other’s.'),
            'warn',
            16,
          );
        }
        board.lines = apronMode
          ? [L(`Pães: ${boardVal}`, `Buns: ${boardVal}`)]
          : [L(`Pães: ${boardVal}`, `Buns: ${boardVal}`), ...(keyMode ? [hook!.key !== null ? L('chave no gancho', 'key on hook') : L('chave em uso', 'key in use')] : [])];
        const waitingOrders = cooks.reduce((a, c) => a + c.data.pending, 0);
        w.stat('served', L('Lanches montados', 'Burgers assembled'), served, 'good');
        if (apronMode) {
          const free = (pegs!.pins as boolean[]).filter(Boolean).length;
          w.stat('aprons', L('Aventais livres', 'Free aprons'), `${free}/3`, free === 0 ? 'warn' : 'good');
          w.stat('inside', L('Dentro da câmara (máx.)', 'Inside the walk-in (max)'), `${3 - free} (${maxInside})`);
          w.stat('line', L('Fila na porta', 'Line at the door'), apronLine.length, apronLine.length > 2 ? 'warn' : undefined);
          w.stat('pending', L('Pedidos esperando carne', 'Orders waiting for meat'), waitingOrders, waitingOrders > 8 ? 'warn' : undefined);
        } else {
          w.stat('board', L('Lousa diz', 'Board says'), boardVal, boardVal === real ? 'good' : keyMode && holder ? 'warn' : 'bad');
          w.stat('real', L('Pães na prateleira', 'Buns on the shelf'), real, real === 0 ? 'bad' : undefined);
          w.stat('lost', L('Atualizações perdidas', 'Lost updates'), lost, lost ? 'bad' : 'good');
          w.stat('pending', L('Pedidos esperando pão', 'Orders waiting for buns'), waitingOrders, waitingOrders > 8 ? 'warn' : undefined);
          if (keyMode) w.stat('line', L('Fila da chave', 'Key line'), keyLine.length, keyLine.length > 2 ? 'warn' : undefined);
        }
      },
    };
  },
};

// ------------------------------------------------------------------ distributed lock + fencing token
export const chaveNumerada: ScenarioDef = {
  id: 'chave-numerada',
  group: 'equipe',
  icon: '🔑',
  title: L('A chave numerada da câmara fria', 'The numbered cold-room key'),
  simulators: ['distributed-lock'],
  concepts: ['Distributed lock', 'Lease (TTL)', 'Fencing token', 'Process pause / zombie holder', 'Lost update', 'Monotonic counter'],
  size: { w: 15, h: 11 },
  modes: [
    {
      id: 'sem-numero',
      label: L('Chave sem número', 'Unnumbered key'),
      kitchen: L(
        'O gerente empresta a chave da câmara fria e vira a ampulheta: quando a areia acaba, o prazo venceu e ele pode entregar outra cópia. As cópias não têm número, e o estoquista anota no livro o que qualquer um com chave disser.',
        'The manager lends the cold-room key and flips the hourglass: when the sand runs out the loan is over and he may hand out another copy. The copies have no number, and the stock keeper writes in the book whatever anyone holding a key says.',
      ),
      system: L(
        'Lock com lease (TTL) mas sem fencing token: após uma pausa longa, o antigo dono ainda acredita ter o lock e escreve no armazenamento por cima do novo dono.',
        'A lock with a lease (TTL) but no fencing token: after a long pause the old holder still believes it owns the lock and writes to storage over the new holder.',
      ),
    },
    {
      id: 'com-numero',
      label: L('Chave numerada', 'Numbered key'),
      kitchen: L(
        'Cada cópia da chave sai com uma etiqueta numerada, sempre maior que a anterior. O estoquista da porta anota o maior número que já viu e recusa qualquer anotação feita com número menor.',
        'Every key copy leaves with a numbered tag, always higher than the last. The stock keeper at the door notes the highest number he has seen and refuses any entry made with a lower number.',
      ),
      system: L(
        'Fencing token: o serviço de lock entrega um número monotônico a cada concessão; o armazenamento rejeita escritas com token menor que o maior já visto, neutralizando donos zumbis.',
        'Fencing token: the lock service hands a monotonic number with every grant; storage rejects writes whose token is lower than the highest seen, neutralising zombie holders.',
      ),
    },
  ],
  actions: [{ id: 'doze', icon: '😴', label: L('Cozinheiro A cochila', 'Cook A dozes off') }],
  build(w, mode) {
    const fenced = mode === 'com-numero';
    const s = shop(w, { room: { x: 1, y: 1, w: 13, d: 7 }, floor: 'kitchen', sign: L('Dinamos · Cozinha', 'Dinamos · Kitchen'), doorX: 7.5 });
    s.roomProp.zones = [{ x: 10, y: 1, w: 4, d: 4, floor: 'tile' }];
    // cooking line
    counterRow(w, 2, 1, 6, 'x');
    const griddles = [3, 5, 7].map((x) => w.add<Prop>({ kind: 'griddle', x, y: 1, patties: [], slots: 4 }));
    [2, 4, 6].forEach((x) => w.add({ kind: 'board', x, y: 1, z: 0.9 }));
    // cold room
    const shelfA = Array.from({ length: 8 }, () => ({ color: '#b4644a', gone: false }));
    const shelfB = Array.from({ length: 8 }, () => ({ color: '#b4644a', gone: false }));
    w.add({ kind: 'shelf', x: 10.2, y: 1, w: 1.8, items: shelfA });
    w.add({ kind: 'shelf', x: 12.1, y: 1, w: 1.8, items: shelfB });
    w.add({ kind: 'crate', x: 12.9, y: 3.3, s: 0.55, color: COLORS.wood });
    w.add({ kind: 'emoji', x: 11.6, y: 2.6, z: 1.9, e: '❄', size: 12, alpha: 0.55 });
    w.add({ kind: 'floorMark', x: 10, y: 1, w: 0.08, d: 2.6, style: 'tape', color: '#40a3d8' });
    w.add({ kind: 'floorMark', x: 10, y: 4.95, w: 4, d: 0.08, style: 'tape', color: '#40a3d8' });
    w.add({ kind: 'sign', x: 10.9, y: 1, z: 1.95, len: 2.8, text: L('Câmara fria', 'Cold room'), color: '#2a3f66' });
    // stock keeper's stand at the cold-room door
    counterRow(w, 8.8, 2.6, 1, 'x', 'wood');
    const book = w.add<Prop>({ kind: 'book', x: 8.8, y: 2.6, z: 0.9, color: '#7a3b2e', lines: 2, label: L('Caixas: 16', 'Boxes: 16') });
    const chalk = w.add<Prop>({ kind: 'chalk', x: 8.1, y: 1, len: 1.8, h: 0.95, z: 0.55, title: L('Livro da câmara', 'Cold-room book'), lines: [] });
    // manager's desk
    counterRow(w, 2, 5, 2, 'x', 'wood');
    const stamp = fenced ? w.add<Prop>({ kind: 'stamp', x: 2, y: 5, z: 0.9, n: 18, flash: -9, color: COLORS.navy }) : null;
    if (!fenced) w.add({ kind: 'book', x: 2, y: 5, z: 0.9, color: COLORS.navy, lines: 4 });
    const glass = w.add<Prop>({ kind: 'hourglass', x: 3, y: 5, z: 0.9, p: 1 });
    w.add({ kind: 'sign', x: 1.9, y: 5, z: 1.7, len: 2.2, text: L('Chaves da câmara', 'Cold-room keys') });
    w.add({ kind: 'plant', x: 1.2, y: 7 });
    w.add({ kind: 'plant', x: 13.2, y: 7 });

    const manager = staff(w, 'manager', P(3.0, 4.5));
    manager.face(P(3, 7));
    const keeper = staff(w, 'stock', P(9.3, 4.0), 2.4);
    keeper.data.name = L('Estoquista', 'Stock keeper');
    const post = P(9.3, 4.0);
    const keeperFront = P(9.3, 4.85);
    const deskFront = P(3.7, 6.35);
    const entry = P(10.6, 4.35);
    const sleepSpot = P(13.2, 4.3);
    const shelfSpots = [P(11.1, 2.3), P(13.0, 2.3)];
    const homes = [P(3.5, 2.45), P(5.5, 2.45), P(7.5, 2.45)];
    const names = [L('Cozinheiro A', 'Cook A'), L('Cozinheiro B', 'Cook B'), L('Cozinheiro C', 'Cook C')];
    const cooks = homes.map((h, i) => {
      const c = staff(w, 'cook', P(h.x, h.y), 2.6);
      c.data.name = names[i];
      c.data.home = h;
      c.data.meat = [1, 4, 3][i];
      c.data.trip = false;
      c.data.owed = 0;
      c.data.i = i;
      return c;
    });
    const line = new Line([P(3.0, 6.4), P(4.5, 6.75), P(6.0, 7.0), P(7.2, 7.0)], 0.68);
    const nm = (c: Actor) => c.data.name as L;

    const LEASE = 12;
    let real = 16;
    let bookCount = 16;
    let nextNo = 18;
    let highest = 0;
    let holder: Actor | null = null;
    let leaseStart = 0;
    let refused = 0;
    let corrupt = 0;
    let served = 0;
    let sleepy = true;
    const entries: { t: L; c?: string }[] = [];
    const leaseLeft = () => (holder ? LEASE - (w.t - leaseStart) : LEASE);
    const setReal = (n: number) => {
      real = Math.max(0, Math.min(16, n));
      [...shelfA, ...shelfB].forEach((b, i) => (b.gone = i >= real));
    };
    const tag = (n: number) => (fenced ? `#${n}` : '');
    const addEntry = (pt: string, en: string, c?: string) => {
      entries.push({ t: L(pt, en), c });
      if (entries.length > 3) entries.shift();
    };
    const keeperHere = () => keeper.near(post, 0.3);

    const goHome = (c: Actor) => [go(P(4.8, 6.0), P(4.8, 3.6), P(c.data.home.x, 3.6), c.data.home)];

    const returnKey = (c: Actor, then: () => void) => {
      c.then(
        go(deskFront),
        run(() => {
          c.drop();
          manager.face(c.pos);
          if (holder === c) {
            holder = null;
            glass.p = 1;
            manager.say(L('Chave devolvida, obrigado.', 'Key returned, thanks.'), 1.1);
          } else {
            manager.say(L('Essa já tinha vencido.', 'That one had already expired.'), 1.3);
          }
          c.data.key = undefined;
        }),
        ...goHome(c),
        run(then),
      );
    };

    const writeAtKeeper = (c: Actor) => {
      c.then(
        go(entry, keeperFront),
        until(keeperHere),
        run(() => {
          const got = c.data.got as number;
          const key = c.data.key as number;
          keeper.face(c.pos);
          if (fenced && key < highest) {
            refused++;
            keeper.say(L(`A #${key} já venceu: aqui já passou a #${highest}.`, `#${key} has expired: #${highest} already came through.`), 2.2);
            c.say(L('Ué… eu ainda estava com ela!', 'Huh… I still had it!'), 1.8);
            c.pose = 'panic';
            addEntry(`#${key} recusada`, `#${key} refused`, '#ff9a7a');
            w.narrate(
              'refused',
              L(
                `${nm(c).pt} acordou e quis anotar “${c.data.read} − ${got} = ${c.data.read - got}”. O estoquista olhou o livro: a #${key} é menor que a #${highest}. Recusado, ele devolve as caixas e vai pedir chave nova.`,
                `${nm(c).en} woke up and wanted to write “${c.data.read} − ${got} = ${c.data.read - got}”. The stock keeper checked the book: #${key} is lower than #${highest}. Refused, he puts the boxes back and goes for a new key.`,
              ),
              L(
                'Fencing token: o armazenamento rejeita a escrita com token menor que o maior já visto. O dono zumbi não corrompe os dados, mesmo sem saber que perdeu o lock.',
                'Fencing token: storage rejects the write whose token is lower than the highest seen. The zombie holder can’t corrupt the data, even without knowing it lost the lock.',
              ),
              'good',
              3,
            );
            c.then(
              wait(1),
              run(() => (c.pose = undefined)),
              go(entry, shelfSpots[c.data.i % 2]),
              run(() => {
                setReal(real + got);
                c.data.got = 0;
                c.drop().hold('key', '#d9b44a', tag(key));
              }),
              wait(0.6, 'work'),
              go(entry),
            );
            returnKey(c, () => {
              c.data.trip = false;
            });
            return;
          }
          const was = bookCount;
          const next = Math.max(0, (c.data.read as number) - got);
          bookCount = next;
          if (fenced) highest = Math.max(highest, key);
          book.lines = (book.lines as number) + 1;
          addEntry(`${tag(key)} −${got} → ${next}`.trim(), `${tag(key)} −${got} → ${next}`.trim());
          keeper.pose = 'work';
          c.data.inHands = 0;
          const pendingInHands = cooks.reduce((a, x) => a + (x.data.inHands ?? 0), 0);
          if (next !== real + pendingInHands) {
            corrupt++;
            const other = cooks.find((x) => x !== c && x.data.wroteAt && w.t - x.data.wroteAt < 30);
            w.narrate(
              'corrupt',
              L(
                `${nm(c).pt} acordou e anotou “${c.data.read} − ${got} = ${next}” por cima da conta${other ? ` do ${nm(other).pt}` : ''}. O livro diz ${next}, mas há ${real} caixas na câmara.`,
                `${nm(c).en} woke up and wrote “${c.data.read} − ${got} = ${next}” over${other ? ` ${nm(other).en}’s` : ' the'} entry. The book says ${next}, but there are ${real} boxes in the cold room.`,
              ),
              L(
                'Sem fencing token, o armazenamento aceita a escrita do dono antigo depois que o lease expirou: dois “donos” escreveram com base em leituras velhas (lost update).',
                'Without a fencing token, storage accepts the old holder’s write after its lease expired: two “owners” wrote from stale reads (lost update).',
              ),
              'bad',
              3,
            );
          } else if (was !== next && fenced && key === highest && w.t > 4) {
            w.narrate(
              'write-ok',
              L(`O estoquista conferiu a etiqueta #${key} (a maior até agora) e anotou: ficam ${next} caixas.`, `The stock keeper checked tag #${key} (the highest so far) and wrote it down: ${next} boxes left.`),
              L('Escrita aceita: o token é ≥ ao maior já visto pelo armazenamento.', 'Write accepted: the token is ≥ the highest seen by storage.'),
              'info',
              16,
            );
          }
          c.data.wroteAt = w.t;
        }),
        wait(0.7, 'talk'),
        run(() => {
          keeper.pose = undefined;
          c.drop().hold('key', '#d9b44a', tag(c.data.key));
          c.data.owed = (c.data.got as number) * 3;
        }),
      );
      returnKey(c, () => {
        c.data.meat += c.data.owed;
        c.data.owed = 0;
        c.data.trip = false;
      });
    };

    const insideColdRoom = (c: Actor) => {
      const spot = shelfSpots[c.data.i % 2];
      c.then(
        go(entry, spot),
        run(() => {
          const got = Math.min(real, w.pick([2, 3]));
          setReal(real - got);
          c.data.got = got;
          c.data.inHands = got;
          c.hold('box', COLORS.wood, String(got));
        }),
        wait(0.9, 'work'),
        run(() => {
          if (sleepy && c === cooks[0]) {
            sleepy = false;
            c.then(
              go(P(sleepSpot.x - 0.4, sleepSpot.y - 0.3), sleepSpot),
              run(() => {
                c.pose = 'sleep';
                c.data.dozing = true;
                w.narrate(
                  'doze',
                  L(
                    `${nm(c).pt} sentou num caixote lá dentro, com ${c.data.got} caixas no colo e a chave ${fenced ? `#${c.data.key} ` : ''}no bolso… e cochilou. A areia continua caindo.`,
                    `${nm(c).en} sat on a crate inside, ${c.data.got} boxes on his lap and the key ${fenced ? `#${c.data.key} ` : ''}in his pocket… and dozed off. The sand keeps falling.`,
                  ),
                  L(
                    'Pausa do processo (GC stop-the-world, VM congelada, rede lenta): o cliente segue convencido de que tem o lock, mas o lease está expirando.',
                    'A process pause (GC stop-the-world, frozen VM, slow network): the client stays convinced it holds the lock, but the lease is running out.',
                  ),
                  'warn',
                  3,
                );
              }),
              wait(LEASE + 9),
              run(() => {
                c.pose = undefined;
                c.data.dozing = false;
                c.say(L('Hã? Ah, tenho que anotar!', 'Huh? Oh, I must write it down!'), 1.6);
              }),
            );
          }
          writeAtKeeper(c);
        }),
      );
    };

    const request = (c: Actor) => {
      c.data.trip = true;
      c.then(
        go(P(c.data.home.x, 3.6), P(4.8, 3.6), P(4.8, 6.0)),
        run(() => line.join(c)),
        until(() => c.data.key !== undefined),
        go(keeperFront),
        until(keeperHere),
        run(() => {
          const key = c.data.key as number;
          keeper.face(c.pos);
          if (fenced && key < highest) {
            refused++;
            keeper.say(L(`A #${key} já venceu.`, `#${key} has expired.`), 1.6);
            returnKey(c, () => (c.data.trip = false));
            return;
          }
          if (fenced && key > highest) {
            highest = key;
            addEntry(`#${key} entrou`, `#${key} went in`, '#f6e7a8');
            if (holder === c && cooks.some((x) => x !== c && x.data.key !== undefined)) {
              w.narrate(
                'new-highest',
                L(
                  `${nm(c).pt} mostrou a etiqueta #${key}; o estoquista anotou no livro: maior número visto = #${key}.`,
                  `${nm(c).en} showed tag #${key}; the stock keeper wrote in the book: highest number seen = #${key}.`,
                ),
                L('O armazenamento guarda o maior fencing token já apresentado e passa a rejeitar qualquer valor menor.', 'Storage records the highest fencing token presented and from then on rejects any lower value.'),
                'info',
                3,
              );
            }
          }
          c.data.read = bookCount;
          c.say(L(`Livro diz ${bookCount}.`, `Book says ${bookCount}.`), 1.2);
          insideColdRoom(c);
        }),
      );
    };

    w.narrate(
      'intro',
      fenced
        ? L(
            'A chave da câmara fria sai da mesa do gerente com uma etiqueta numerada e uma ampulheta virada. O estoquista anota o maior número que já passou pela porta.',
            'The cold-room key leaves the manager’s desk with a numbered tag and a flipped hourglass. The stock keeper notes the highest number that has come through the door.',
          )
        : L(
            'A chave da câmara fria sai da mesa do gerente com uma ampulheta virada. Quando a areia acaba, ele pode entregar outra cópia.',
            'The cold-room key leaves the manager’s desk with a flipped hourglass. When the sand runs out he may hand out another copy.',
          ),
      fenced
        ? L('Lock distribuído com lease (TTL) e fencing token monotônico verificado pelo armazenamento.', 'A distributed lock with a lease (TTL) and a monotonic fencing token checked by storage.')
        : L('Lock distribuído com lease (TTL): o dono perde o lock quando o prazo expira, mesmo sem devolver.', 'A distributed lock with a lease (TTL): the holder loses the lock when the lease expires, even without releasing it.'),
    );

    return {
      act(id) {
        if (id !== 'doze') return;
        sleepy = true;
        const a = cooks[0];
        if (!a.data.trip) a.data.meat = 0;
        w.narrate(
          'doze-armed',
          L('O Cozinheiro A está morrendo de sono… e vai buscar carne na câmara fria.', 'Cook A is dead tired… and is heading for meat in the cold room.'),
          L('Vamos simular uma pausa longa do processo que detém o lock.', 'We will simulate a long pause of the process holding the lock.'),
          'info',
          2,
        );
      },
      tick(dt) {
        // orders consume meat at the griddles
        for (let n = w.arrivals(dt, 1.1); n > 0; n--) {
          const c = w.pick(cooks);
          if (c.data.meat > 0) {
            c.data.meat--;
            served++;
            c.data.workT = 1.2;
          }
        }
        cooks.forEach((c, i) => {
          if (c.data.workT > 0) c.data.workT -= dt;
          if (!c.data.trip && !c.data.dozing) c.pose = c.data.workT > 0 ? 'work' : undefined;
          const g = griddles[i];
          const want = Math.min(4, c.data.meat);
          const pts = g.patties as { c: number }[];
          while (pts.length < want) pts.push({ c: 0.1 });
          while (pts.length > want) pts.pop();
          for (const p of pts) p.c = Math.min(0.9, p.c + dt * 0.05);
          if (c.data.meat <= 0 && !c.data.trip) {
            c.think('🥩', 1.2);
            request(c);
          }
        });
        // the manager lends the key
        const expired = holder !== null && leaseLeft() <= 0;
        const front = line.frontReady();
        if (front && (holder === null || expired)) {
          const prev = holder;
          const n = nextNo++;
          line.leave(front);
          front.data.key = n;
          front.hold('key', '#d9b44a', tag(n));
          manager.face(front.pos);
          manager.say(fenced ? L(`Chave #${n}. Até a areia acabar.`, `Key #${n}. Until the sand runs out.`) : L('Chave. Até a areia acabar.', 'Key. Until the sand runs out.'), 1.4);
          holder = front;
          leaseStart = w.t;
          glass.p = 0;
          if (stamp) {
            stamp.n = nextNo;
            stamp.flash = w.t;
          }
          if (prev) {
            w.narrate(
              'expired',
              L(
                `A areia acabou e a chave ${fenced ? `#${prev.data.key} ` : ''}não voltou. O gerente entrega outra cópia${fenced ? `, #${n},` : ''} para ${nm(front).pt}. Agora há duas pessoas convencidas de que podem mexer no estoque.`,
                `The sand ran out and the key ${fenced ? `#${prev.data.key} ` : ''}never came back. The manager hands another copy${fenced ? `, #${n},` : ''} to ${nm(front).en}. Now two people are convinced they may touch the stock.`,
              ),
              L(
                'O lease expirou e o serviço de lock concedeu o lock a outro cliente. O dono antigo, pausado, não sabe disso: dois clientes acreditam ter exclusividade.',
                'The lease expired and the lock service granted the lock to another client. The paused old holder doesn’t know: two clients believe they have exclusivity.',
              ),
              'warn',
              3,
            );
          }
        }
        if (expired && !line.length) {
          const idle = cooks.filter((c) => !c.data.trip);
          if (idle.length) {
            const c = w.pick(idle);
            c.data.meat = 0;
          }
        }
        if (holder) glass.p = Math.min(1, (w.t - leaseStart) / LEASE);
        if (line.length >= 2) {
          w.narrate(
            'waiting',
            L(`${line.length} cozinheiros esperam a chave na mesa do gerente, olhando a ampulheta.`, `${line.length} cooks wait for the key at the manager’s desk, watching the hourglass.`),
            L('Clientes bloqueados aguardando o lock; o lease limita quanto tempo um dono travado pode segurar os outros.', 'Clients blocked waiting for the lock; the lease caps how long a stuck holder can block the others.'),
            'info',
            18,
          );
        }
        // delivery when the cold room runs low
        if (real <= 4 && !keeper.data.busy && !cooks.some((c) => (c.data.inHands ?? 0) > 0)) {
          keeper.data.busy = true;
          keeper.then(
            go(entry, shelfSpots[1]),
            run(() => keeper.hold('box', COLORS.wood)),
            wait(2, 'work'),
            run(() => {
              const was = bookCount;
              setReal(16);
              bookCount = 16;
              keeper.drop();
              addEntry('entrega → 16', 'delivery → 16', '#bfe6b0');
              w.narrate(
                'delivery',
                L(
                  `Chegou entrega: o estoquista encheu as prateleiras e recontou tudo. O livro ${was === 16 ? 'continua' : `dizia ${was}, agora volta`} a dizer 16, batendo com a câmara.`,
                  'A delivery arrived: the stock keeper filled the shelves and recounted everything. The book says 16 again, matching the cold room.',
                ),
                L('Reconciliação manual com a fonte real (inventário físico).', 'Manual reconciliation with the source of truth (a physical count).'),
                'info',
                10,
              );
            }),
            go(entry, post),
            run(() => {
              keeper.data.busy = false;
              keeper.face(P(9.3, 7));
            }),
          );
        }
        book.label = L(String(bookCount), String(bookCount));
        chalk.lines = [...entries, ...(fenced ? [{ t: L(`maior nº: #${highest || '—'}`, `highest: #${highest || '—'}`), c: '#f6e7a8' }] : [])];
        const inHands = cooks.reduce((a, x) => a + (x.data.inHands ?? 0), 0);
        const consistent = bookCount === real + inHands;
        const who = holder ? 'ABC'[holder.data.i as number] : '';
        w.stat('key', L('Chave emprestada', 'Key on loan'), holder ? (fenced ? `#${holder.data.key} · ${who}` : who) : '—');
        w.stat('sand', L('Areia restante', 'Sand left'), holder ? `${Math.max(0, Math.ceil(leaseLeft()))} s` : '—', holder && leaseLeft() <= 0 ? 'bad' : holder && leaseLeft() < 4 ? 'warn' : undefined);
        w.stat('book', L('Livro diz', 'Book says'), bookCount, consistent ? 'good' : 'bad');
        w.stat('real', L('Caixas na câmara', 'Boxes in the cold room'), inHands ? `${real} (+${inHands})` : real);
        if (fenced) w.stat('refused', L('Anotações recusadas', 'Entries refused'), refused, refused ? 'good' : undefined);
        w.stat('corrupt', L('Vezes que o livro errou', 'Times the book went wrong'), corrupt, corrupt ? 'bad' : 'good');
        w.stat('served', L('Lanches na chapa', 'Burgers grilled'), served);
      },
    };
  },
};

export const COORDENACAO_SCENARIOS: ScenarioDef[] = [cochicho, numerador, mesaRedonda, despensa, chaveNumerada];
