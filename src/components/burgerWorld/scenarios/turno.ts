import type { Prop, ScenarioDef, Ticket, Vec } from '../engine/types';
import { L, P, qty } from '../engine/types';
import { COLORS, counterRow, patience, shop, staff } from '../engine/kit';
import type { Shop } from '../engine/kit';
import { Actor, go, Line, run, until, wait } from '../engine/world';
import type { Step, World } from '../engine/world';

// ------------------------------------------------------------------ desired state, reconciliation, probes
interface Station {
  i: number;
  x: number;
  cell: number;
  grid: Prop;
  lamp: Prop;
  tray: Prop;
  blocked: boolean;
  cook: Actor | null;
  arrived: boolean;
  warm: number;
  ready: boolean;
  draining: boolean;
  placedAt: number;
  queue: number[];
  cooking: { n: number; t: number } | null;
  carrying: boolean;
  plated: number | null;
  orphan: number;
}

const COOK_T = 4;

export const planoDeEquipe: ScenarioDef = {
  id: 'plano-de-equipe',
  group: 'escala',
  icon: '📋',
  title: L('Plano do turno e a ronda da gerente', 'The shift plan and the manager’s round'),
  simulators: [],
  concepts: [
    'Kubernetes',
    'Estado desejado vs estado atual',
    'Loop de reconciliação',
    'Scheduler',
    'Pods',
    'Readiness probe',
    'Liveness probe',
    'Horizontal Pod Autoscaler',
  ],
  size: { w: 16, h: 11 },
  modes: [
    {
      id: 'na-mao',
      label: L('Dono resolve na mão', 'Owner fixes it by hand'),
      kitchen: L(
        'Não há plano escrito. O dono toma café no salão e só levanta quando os clientes reclamam; chapa vazia fica vazia até alguém perceber.',
        'There is no written plan. The owner sips coffee in the dining room and only gets up when customers complain; an empty griddle stays empty until someone notices.',
      ),
      system: L(
        'Operação manual: sem estado desejado declarado e sem controlador, a recuperação depende de um humano notar o problema. MTTR alto e nenhum self-healing.',
        'Manual operations: with no declared desired state and no controller, recovery depends on a human noticing the problem. High MTTR and no self-healing.',
      ),
    },
    {
      id: 'plano',
      label: L('Plano na prancheta', 'Plan on the clipboard'),
      kitchen: L(
        'A prancheta diz "3 chapeiros". A gerente faz a ronda sem parar: conta quem está na chapa, chama alguém da copa para uma chapa livre e manda descansar quem passou mal. Chapeiro novo só recebe comanda depois que a chapa esquenta e a lampadinha acende.',
        'The clipboard says "3 cooks". The manager walks her round non-stop: she counts who is at the griddles, calls someone from the break room to a free griddle and sends anyone who feels sick to rest. A new cook only gets tickets once the griddle is hot and the little lamp lights up.',
      ),
      system: L(
        'Kubernetes: o Deployment declara replicas: 3 (estado desejado). O controlador compara isso em loop com os pods rodando (estado atual) e corrige a diferença; o scheduler escolhe um nó com recursos livres; readiness e liveness probes decidem quem recebe tráfego e quem é reiniciado.',
        'Kubernetes: the Deployment declares replicas: 3 (desired state). The controller keeps comparing it with the running pods (current state) and fixes the difference; the scheduler picks a node with free resources; readiness and liveness probes decide who gets traffic and who gets restarted.',
      ),
    },
    {
      id: 'plano-elastico',
      label: L('Plano que acompanha a fila', 'Plan that follows the line'),
      kitchen: L(
        'Na ronda, a gerente olha a fila do caixa antes de escrever o número na prancheta: fila comprida vira 5 chapeiros, salão calmo volta para 2. O resto da ronda é igual.',
        'On each round the manager checks the register line before writing the number on the clipboard: a long line becomes 5 cooks, a calm room goes back to 2. The rest of the round is the same.',
      ),
      system: L(
        'Horizontal Pod Autoscaler: uma métrica (fila, CPU, req/s) ajusta replicas entre um mínimo e um máximo; o loop de reconciliação cria ou remove pods para chegar lá. Subir é rápido; descer espera uma janela de estabilização.',
        'Horizontal Pod Autoscaler: a metric (queue, CPU, req/s) adjusts replicas between a min and a max; the reconciliation loop then creates or removes pods to get there. Scaling up is fast; scaling down waits for a stabilisation window.',
      ),
    },
  ],
  actions: [
    { id: 'faint', icon: '😵', label: L('Chapeiro Passa Mal', 'A Cook Feels Faint') },
    { id: 'plan5', icon: '📝', label: L('Mudar Plano para 5', 'Change Plan to 5'), modes: ['plano'] },
  ],
  build(w, mode) {
    const s = shop(w, { room: { x: 1, y: 1, w: 14, d: 7 }, doorX: 8 });
    s.roomProp.zones = [
      { x: 1, y: 1, w: 10, d: 3, floor: 'kitchen' },
      { x: 11, y: 1, w: 4, d: 3, floor: 'wood' },
    ];
    const managed = mode !== 'na-mao';
    const elastic = mode === 'plano-elastico';
    const LANE = 3.1;

    // --- six griddle stations along the back wall
    const XS = [1.4, 3.0, 4.6, 6.2, 7.8, 9.4];
    const stations: Station[] = XS.map((x, i) => {
      const blocked = i === 2;
      const grid = w.add<Prop>({ kind: 'griddle', x, y: 1, patties: [], slots: 2, hot: false });
      w.add({ kind: 'sign', x: x + 0.05, y: 1, z: 1.75, len: 0.9, h: 0.3, size: 7, text: L(`Chapa ${i + 1}`, `Griddle ${i + 1}`) });
      const lamp = w.add<Prop>({ kind: 'emoji', x, y: 0.8, w: 1, d: 0.4, z: 1.3, e: '💡', size: 10, alpha: 0.18 });
      const cell = Math.floor(x + 0.5);
      const tray = w.add<Prop>({ kind: 'tray', x: cell, y: 3.8, z: 0.9, items: [], hidden: true });
      if (blocked) {
        w.add({ kind: 'crate', x, y: 1, z: 0.9, s: 0.7, color: '#a5814f', label: L('Batatas', 'Potatoes') });
      }
      return { i, x, cell, grid, lamp, tray, blocked, cook: null, arrived: false, warm: 0, ready: false, draining: false, placedAt: 0, queue: [], cooking: null, carrying: false, plated: null, orphan: 0 };
    });
    const stationSpot = (st: Station) => P(st.x + 0.5, 2.35);
    const laneAt = (st: Station) => P(st.x + 0.5, LANE);

    // --- break room: bench of spare cooks and a resting bench
    w.add({ kind: 'sign', x: 13.0, y: 1, z: 1.95, len: 1.9, text: L('Copa da Equipe', 'Staff Room') });
    w.add({ kind: 'fridge', x: 14, y: 1 });
    w.add({ kind: 'bench', x: 11.4, y: 2.0, w: 3.6 });
    w.add({ kind: 'floorMark', x: 12.8, y: 3.35, w: 2.2, d: 1.0, color: COLORS.teal, label: L('Descanso', 'Rest') });
    w.add({ kind: 'bench', x: 12.8, y: 3.4, w: 2.2 });
    const SEATS = [P(11.9, 2.55), P(12.6, 2.55), P(13.3, 2.55), P(14.0, 2.55), P(14.7, 2.55)];
    const REST = [P(13.4, 3.95), P(14.3, 3.95)];
    const seatBy: (Actor | null)[] = SEATS.map(() => null);
    const restBy: (Actor | null)[] = REST.map(() => null);

    // --- plan board
    const plan = { n: elastic ? 2 : 3 };
    const board = w.add<Prop>({
      kind: 'chalk',
      x: 11.1,
      y: 1,
      z: 1.0,
      len: 1.85,
      h: 1.0,
      title: managed ? L('Plano do Turno', 'Shift Plan') : L('Sem plano', 'No plan'),
      lines: [],
    });

    // --- pass counter, register, ticket rail, pickup area
    counterRow(w, 1, 3.8, 10, 'x', 'red');
    const reg = w.add<Prop>({ kind: 'register', x: 10, y: 3.8, z: 0.9 });
    w.add({ kind: 'sign', x: 9.9, y: 3.8, z: 1.85, len: 1.3, text: L('Caixa', 'Register') });
    const rail = w.add<Prop>({ kind: 'rail', x: 7.2, y: 3.85, w: 2.6, z: 1.6, tickets: [] as Ticket[], max: 8 });
    const cashier = staff(w, 'cashier', P(10.5, 3.35));
    const exp = staff(w, 'chef', P(8.6, 3.3), 3);
    exp.look = { ...exp.look, hat: 'tall' };
    exp.data.name = L('Expedidor', 'Expediter');
    const EXP_HOME = P(8.6, 3.3);
    w.add({ kind: 'floorMark', x: 3, y: 5.4, w: 5.6, d: 1.1, color: COLORS.mustard, label: L('Retirada', 'Pick-up') });
    const line = new Line([P(10.5, 5.25), P(10.5, 6.1), P(13.8, 6.1), P(13.8, 7.3), P(11.2, 7.3)], 0.66);
    w.add({ kind: 'plant', x: 14.3, y: 4.7 });
    w.add({ kind: 'lamp', x: 5.2, y: 5.5 });
    w.add({ kind: 'lamp', x: 12, y: 6.4 });

    // --- owner (only relevant by hand)
    w.add({ kind: 'table', x: 1.3, y: 6.7, color: COLORS.red, items: ['cup'] });
    w.add({ kind: 'chair', x: 2.05, y: 6.7, color: COLORS.red });
    const OWNER_SEAT = P(2.45, 7.2);
    const owner = mode === 'na-mao' ? staff(w, 'ze', OWNER_SEAT, 1.7) : null;
    if (owner) {
      owner.data.name = L('Dono', 'Owner');
      owner.pose = 'eat';
    }
    const mgr = managed ? staff(w, 'manager', P(11.9, 1.75), 2.7) : null;
    if (mgr) {
      mgr.data.name = L('Gerente do turno', 'Shift manager');
      mgr.hold('clipboard', undefined, String(plan.n));
    }

    // --- cooks: three at work, four on the bench
    const cooks: Actor[] = [];
    for (let k = 0; k < 7; k++) {
      const c = staff(w, 'cook', P(12, 2.55), 2.4);
      c.data.station = -1;
      cooks.push(c);
    }
    let placed = 0;
    [0, 1, 3].forEach((si, k) => {
      const st = stations[si];
      const c = cooks[k];
      c.x = stationSpot(st).x;
      c.y = stationSpot(st).y;
      c.data.station = si;
      st.cook = c;
      st.arrived = true;
      st.warm = 1;
      st.ready = true;
      st.placedAt = placed++;
    });
    cooks.slice(3).forEach((c, k) => {
      c.x = SEATS[k].x;
      c.y = SEATS[k].y;
      seatBy[k] = c;
      c.data.seated = true;
      c.hold('cup');
    });

    let orderNo = 0;
    let served = 0;
    let gaveUp = 0;
    let turned = 0;
    let burnt = 0;
    let complaints = 0;
    let planRevert = 0;
    let lowRounds = 0;
    let frozenAt = 0;
    const waiting = new Map<number, Actor>();

    const sit = (c: Actor) => {
      let k = seatBy.findIndex((a) => a === null);
      if (k < 0) k = 0;
      seatBy[k] = c;
      const seat = SEATS[k];
      c.data.station = -1;
      c.now(
        go(P(c.x, LANE), P(seat.x, LANE), seat),
        run(() => {
          c.data.seated = true;
          c.hold('cup');
          c.face(P(seat.x, 5));
        }),
      );
    };

    const sendToStation = (c: Actor, st: Station) => {
      const k = seatBy.indexOf(c);
      if (k >= 0) seatBy[k] = null;
      c.data.seated = false;
      c.data.station = st.i;
      c.drop();
      st.cook = c;
      st.arrived = false;
      st.warm = 0;
      st.ready = false;
      st.draining = false;
      st.placedAt = placed++;
      c.now(
        go(P(c.x, LANE), laneAt(st), stationSpot(st)),
        run(() => {
          st.arrived = true;
          c.face(P(st.x + 0.5, 1));
          w.narrate(
            'warming',
            L(
              `O chapeiro chegou na Chapa ${st.i + 1} e está esquentando a chapa (fumaça subindo). ${managed ? 'Enquanto a lampadinha não acende, o expedidor não pendura comanda para ele.' : 'Ninguém espera: o expedidor já manda comanda para a chapa ainda fria.'}`,
              `The cook reached Griddle ${st.i + 1} and is heating it up (smoke rising). ${managed ? 'Until the little lamp lights up, the expediter won’t send him any ticket.' : 'Nobody waits: the expediter already sends tickets to the still-cold griddle.'}`,
            ),
            managed
              ? L(
                  'Readiness probe: o pod está Running mas ainda não Ready (aquecendo cache, abrindo conexões). O Service só manda tráfego quando a sonda de prontidão passar.',
                  'Readiness probe: the pod is Running but not yet Ready (warming caches, opening connections). The Service only routes traffic once the readiness probe passes.',
                )
              : L(
                  'Sem readiness probe, a instância recebe tráfego assim que sobe: as primeiras requisições pegam um processo frio e ficam lentas ou falham.',
                  'Without a readiness probe, the instance gets traffic as soon as it starts: the first requests hit a cold process and are slow or fail.',
                ),
            managed ? 'info' : 'warn',
            12,
          );
        }),
      );
    };

    const freeStation = (st: Station) => {
      const back: Ticket[] = [];
      if (st.cooking) {
        if (st.cooking.t > COOK_T * 1.3) {
          burnt++;
          w.puff('smoke', P(st.x + 0.5, 1.5), 1.0, 6);
        }
        back.push({ n: st.cooking.n, color: COLORS.red });
      }
      for (const n of st.queue) back.push({ n, color: COLORS.red });
      (rail.tickets as Ticket[]).unshift(...back.filter((t) => waiting.has(t.n ?? -1)));
      st.queue = [];
      st.cooking = null;
      st.grid.patties = [];
      st.cook = null;
      st.arrived = false;
      st.ready = false;
      st.warm = 0;
      st.draining = false;
      return back.length;
    };

    const sendToRest = (c: Actor) => {
      c.data.frozen = false;
      c.data.resting = true;
      c.data.station = -1;
      c.pose = undefined;
      c.drop();
      let k = restBy.findIndex((a) => a === null);
      if (k < 0) k = 0;
      restBy[k] = c;
      const spot = REST[k];
      c.speed = 1.3;
      c.now(
        go(P(c.x, LANE), P(11.2, LANE), P(spot.x, 3.3), spot),
        run(() => (c.pose = 'sleep')),
        wait(14),
        run(() => {
          c.pose = undefined;
          c.speed = 2.4;
          c.data.resting = false;
          restBy[k] = null;
          sit(c);
        }),
      );
    };

    const activeStations = () => stations.filter((st) => st.cook && !st.draining);
    const spare = () => cooks.find((c) => c.data.seated && c.data.station === -1 && !c.data.resting);

    // --- the shift manager's reconciliation loop
    const readPlan = () => {
      if (!mgr) return;
      if (elastic) {
        const demand = line.length + waiting.size;
        const target = Math.max(2, Math.min(5, 1 + Math.ceil(demand / 4)));
        if (target > plan.n) {
          plan.n = target;
          lowRounds = 0;
          w.puff('chalk', P(12.1, 1.2), 1.5, 6);
          w.narrate(
            'scale-up',
            L(
              `A gerente contou ${demand} clientes esperando (fila do caixa + retirada): apagou o número e escreveu ${target} chapeiros na prancheta.`,
              `The manager counted ${demand} customers waiting (register line + pick-up): she erased the number and wrote ${target} cooks on the clipboard.`,
            ),
            L(
              `HPA: a métrica passou do alvo, então replicas sobe para ${target}. Quem cria os pods novos continua sendo o loop de reconciliação.`,
              `HPA: the metric crossed its target, so replicas goes up to ${target}. Creating the new pods is still the reconciliation loop’s job.`,
            ),
            'warn',
            8,
          );
        } else if (target < plan.n) {
          lowRounds++;
          if (lowRounds >= 2) {
            plan.n -= 1;
            lowRounds = 0;
            w.puff('chalk', P(12.1, 1.2), 1.5, 6);
            w.narrate(
              'scale-down',
              L(
                `O salão acalmou faz duas rondas: a gerente baixou o plano para ${plan.n} chapeiros.`,
                `The room has been calm for two rounds: the manager lowered the plan to ${plan.n} cooks.`,
              ),
              L(
                'Scale down com janela de estabilização: o autoscaler espera a métrica ficar baixa por um tempo antes de remover réplicas, evitando subir e descer sem parar (flapping).',
                'Scale-down with a stabilisation window: the autoscaler waits for the metric to stay low for a while before removing replicas, avoiding constant up-and-down (flapping).',
              ),
              'info',
              10,
            );
          }
        } else lowRounds = 0;
      }
      mgr.hold('clipboard', undefined, String(plan.n));
    };

    const decide = () => {
      if (!mgr) return;
      const frozen = stations.find((st) => st.cook?.data.frozen && st.cook.data.noticed);
      if (frozen) {
        const c = frozen.cook!;
        mgr.now(
          go(laneAt(frozen)),
          run(() => {
            mgr.face(c);
            mgr.say(L('Vá descansar, eu chamo alguém!', 'Go rest, I’ll call someone!'), 2);
            const n = freeStation(frozen);
            sendToRest(c);
            w.narrate(
              'liveness',
              L(
                `Na ronda, a gerente viu que o chapeiro da Chapa ${frozen.i + 1} não se mexe há ${Math.round(w.t - frozenAt)} s: mandou ele descansar e devolveu ${qty(n, 'comanda', 'comandas')} para o trilho.`,
                `On her round the manager saw the Griddle ${frozen.i + 1} cook hasn’t moved for ${Math.round(w.t - frozenAt)} s: she sent him to rest and put ${qty(n, 'ticket', 'tickets')} back on the rail.`,
              ),
              L(
                'Liveness probe falhou: o processo existe mas não responde. O kubelet mata o container e o controlador recria um pod para voltar a replicas: N. A demora é o período da sonda × limite de falhas.',
                'Liveness probe failed: the process exists but doesn’t respond. The kubelet kills the container and the controller recreates a pod to get back to replicas: N. The delay is the probe period × failure threshold.',
              ),
              'warn',
              4,
            );
          }),
          wait(0.6),
          run(decide),
        );
        return;
      }
      const active = activeStations();
      if (active.length < plan.n) {
        const c = spare();
        const target = stations.find((st) => !st.cook && !st.blocked);
        if (c && target) {
          const skipped = stations.find((st) => !st.cook && st.blocked && st.i < target.i);
          mgr.now(
            go(P(c.x, LANE)),
            run(() => {
              mgr.face(c);
              mgr.pose = 'point';
              mgr.say(L(`Você, Chapa ${target.i + 1}!`, `You, Griddle ${target.i + 1}!`), 1.6);
              sendToStation(c, target);
              w.narrate(
                'reconcile-add',
                L(
                  `A gerente contou ${qty(active.length, 'chapeiro trabalhando', 'chapeiros trabalhando')} e a prancheta diz ${plan.n}: chamou um da copa para a Chapa ${target.i + 1}.`,
                  `The manager counted ${qty(active.length, 'cook working', 'cooks working')} and the clipboard says ${plan.n}: she called one from the break room to Griddle ${target.i + 1}.`,
                ),
                L(
                  'Loop de reconciliação: observar o estado atual, comparar com o desejado e agir para reduzir a diferença, de novo e de novo. Ninguém dá a ordem "crie um pod"; declara-se "quero 3".',
                  'Reconciliation loop: observe the current state, compare it with the desired one and act to close the gap, over and over. Nobody says "create a pod"; you declare "I want 3".',
                ),
                'info',
                6,
              );
              if (skipped) {
                w.narrate(
                  'scheduler',
                  L(
                    `A Chapa ${skipped.i + 1} está tomada por um saco de batatas, então a gerente escolheu a Chapa ${target.i + 1}, que tem espaço livre.`,
                    `Griddle ${skipped.i + 1} is taken up by a sack of potatoes, so the manager picked Griddle ${target.i + 1}, which has free space.`,
                  ),
                  L(
                    'Scheduler: filtra os nós sem recursos suficientes (CPU, memória, taints), pontua os que sobram e faz o bind do pod no melhor nó.',
                    'Scheduler: filters out nodes without enough resources (CPU, memory, taints), scores the rest and binds the pod to the best node.',
                  ),
                  'info',
                  20,
                );
              }
            }),
            wait(0.8),
            run(() => (mgr.pose = undefined)),
            run(decide),
          );
          return;
        }
        if (!c) {
          w.narrate(
            'no-spare',
            L(
              `A prancheta pede ${plan.n}, mas não há ninguém descansado na copa: a chapa livre fica esperando alguém voltar do descanso.`,
              `The clipboard asks for ${plan.n}, but nobody in the break room is fit to work: the free griddle waits for someone to come back from rest.`,
            ),
            L(
              'Pod Pending: o estado desejado não pode ser atingido agora (sem capacidade). O loop continua tentando a cada ronda até haver recurso.',
              'Pod Pending: the desired state can’t be reached right now (no capacity). The loop keeps trying every round until resources appear.',
            ),
            'warn',
            15,
          );
        }
      } else if (active.length > plan.n) {
        const extra = [...active].sort((a, b) => b.placedAt - a.placedAt)[0];
        extra.draining = true;
        extra.ready = false;
        mgr.now(
          go(laneAt(extra)),
          run(() => {
            mgr.face(P(extra.x + 0.5, 1));
            mgr.say(L('Termine essas e volte pra copa.', 'Finish those and head back to the break room.'), 2);
            w.narrate(
              'reconcile-remove',
              L(
                `Sobrou gente: ${active.length} na chapa e o plano diz ${plan.n}. A gerente apagou a lampadinha da Chapa ${extra.i + 1}; o chapeiro termina o que tem e volta para a copa.`,
                `Too many: ${active.length} at the griddles and the plan says ${plan.n}. The manager switched off Griddle ${extra.i + 1}’s lamp; the cook finishes what he has and goes back to the break room.`,
              ),
              L(
                'Scale down gracioso: o pod sai dos endpoints primeiro (para de receber tráfego), termina as requisições em andamento e só então é encerrado (SIGTERM + grace period).',
                'Graceful scale-down: the pod leaves the endpoints first (stops getting traffic), finishes in-flight requests and only then terminates (SIGTERM + grace period).',
              ),
              'info',
              6,
            );
          }),
          wait(0.6),
          run(decide),
        );
        return;
      } else {
        w.narrate(
          'converged',
          L(
            `Ronda conferida: ${active.length} chapeiros trabalhando, prancheta diz ${plan.n}. A gerente não mexe em nada e começa outra volta.`,
            `Round checked: ${active.length} cooks working, the clipboard says ${plan.n}. The manager changes nothing and starts another lap.`,
          ),
          L(
            'Estado atual = estado desejado: o controlador não age. O loop é idempotente; rodar de novo sem diferença não causa efeito.',
            'Current state = desired state: the controller does nothing. The loop is idempotent; running it again with no difference has no effect.',
          ),
          'good',
          30,
        );
      }
      round();
    };

    const round = () => {
      if (!mgr) return;
      const steps: Step[] = [go(P(11.0, LANE), P(11.0, 1.9), P(11.9, 1.75)), run(() => mgr.face(P(11.9, 1))), wait(0.7, 'count'), run(readPlan), go(P(11.0, 1.9), P(11.0, LANE))];
      for (const st of [...stations].reverse()) {
        steps.push(
          go(laneAt(st)),
          wait(0.3, 'count'),
          run(() => {
            if (st.cook?.data.frozen) st.cook.data.noticed = true;
          }),
        );
      }
      steps.push(run(decide));
      mgr.then(...steps);
    };
    if (mgr) round();

    // --- owner (by hand): only reacts to complaints
    const ownerFix = () => {
      if (!owner) return;
      owner.data.busy = true;
      owner.pose = undefined;
      owner.say(L('Já vou ver, já vou ver…', 'Coming, coming…'), 2);
      const frozen = stations.find((st) => st.cook?.data.frozen);
      const empty = stations.find((st) => !st.cook && !st.blocked);
      const target = frozen ?? empty;
      const steps: Step[] = [wait(2.5, 'eat'), go(P(3.2, 7.3), P(11.3, 5.0), P(11.3, LANE))];
      if (target) {
        steps.push(
          go(laneAt(target)),
          run(() => {
            if (frozen && frozen.cook) {
              const c = frozen.cook;
              owner.say(L('Ei! Vai descansar!', 'Hey! Go get some rest!'), 1.8);
              freeStation(frozen);
              sendToRest(c);
              w.narrate(
                'owner-found',
                L(
                  `Só depois das reclamações o dono levantou e achou o chapeiro da Chapa ${frozen.i + 1} parado há ${Math.round(w.t - frozenAt)} s, com comandas acumuladas.`,
                  `Only after the complaints did the owner get up and find the Griddle ${frozen.i + 1} cook frozen for ${Math.round(w.t - frozenAt)} s, with tickets piling up.`,
                ),
                L(
                  'Detecção por reclamação do usuário: sem health check, a falha só é descoberta quando o cliente sente. O tempo de detecção domina o MTTR.',
                  'Detection by user complaint: without health checks the failure is only found when customers feel it. Detection time dominates MTTR.',
                ),
                'bad',
                4,
              );
            }
          }),
          wait(0.6),
        );
      }
      steps.push(
        run(() => {
          const c = spare();
          const st = stations.find((x) => !x.cook && !x.blocked);
          if (c && st) {
            owner.now(
              go(P(c.x, LANE)),
              run(() => {
                owner.say(L(`Você aí, Chapa ${st.i + 1}!`, `You there, Griddle ${st.i + 1}!`), 1.6);
                sendToStation(c, st);
              }),
              wait(0.8),
              run(ownerBack),
            );
          } else ownerBack();
        }),
      );
      owner.now(...steps);
    };
    const ownerBack = () => {
      if (!owner) return;
      owner.now(
        go(P(11.3, LANE), P(11.3, 5.0), P(3.2, 7.3), OWNER_SEAT),
        run(() => {
          owner.pose = 'eat';
          owner.data.busy = false;
          complaints = 0;
        }),
      );
    };

    // --- expediter: hangs tickets on a ready cook
    const pickStation = (): Station | null => {
      let best: Station | null = null;
      let bestLoad = 99;
      for (const st of stations) {
        if (!st.cook || !st.arrived || st.draining) continue;
        if (managed && !st.ready) continue;
        const load = st.queue.length + (st.cooking ? 1 : 0);
        if (load >= 2) continue;
        if (load < bestLoad) {
          best = st;
          bestLoad = load;
        }
      }
      return best;
    };
    const expLoop = () => {
      exp.then(
        go(EXP_HOME),
        until(() => (rail.tickets as Ticket[]).length > 0 && pickStation() !== null),
        run(() => {
          const st = pickStation();
          const rt = rail.tickets as Ticket[];
          if (!st || !rt.length) {
            expLoop();
            return;
          }
          // Fill the griddle up to two orders in one walk, like an expediter calling "two on three!".
          const room = 2 - (st.queue.length + (st.cooking ? 1 : 0));
          const tks = rt.splice(0, Math.max(1, room));
          const tk = tks[0];
          exp.hold('ticket', tk.color, tks.length > 1 ? `×${tks.length}` : String((tk.n ?? 0) % 100));
          exp.now(
            go(laneAt(st)),
            wait(0.3, 'hand'),
            run(() => {
              exp.drop();
              if (st.cook && st.arrived && !st.draining) {
                for (const t of tks) st.queue.push(t.n ?? 0);
                if (st.cook.data.frozen) {
                  w.narrate(
                    'frozen-fed',
                    L(
                      `O expedidor pendurou mais uma comanda na Chapa ${st.i + 1}: a lampadinha continua acesa, mas o chapeiro está parado.`,
                      `The expediter hung another ticket at Griddle ${st.i + 1}: the lamp is still on, but the cook isn’t moving.`,
                    ),
                    L(
                      'Prontidão não é vivacidade: um processo travado pode continuar nos endpoints e recebendo tráfego até alguém (liveness probe) perceber que ele não responde.',
                      'Readiness is not liveness: a hung process can stay in the endpoints and keep getting traffic until something (the liveness probe) notices it doesn’t respond.',
                    ),
                    'bad',
                    12,
                  );
                }
              } else (rail.tickets as Ticket[]).unshift(...tks);
            }),
            run(expLoop),
          );
        }),
      );
    };
    expLoop();

    // --- customers
    const callCustomer = (st: Station, n: number) => {
      const c = waiting.get(n);
      if (!c || c.gone) {
        st.orphan = 3;
        return;
      }
      waiting.delete(n);
      c.data.called = true;
      c.now(
        go(P(st.cell + 0.5, 5.25)),
        wait(0.4),
        run(() => {
          st.tray.items = [];
          st.tray.hidden = true;
          st.plated = null;
          c.hold('bag');
          if (c.mood !== 'angry') c.mood = 'happy';
          served++;
          s.out(c, [P(c.x, 6.9)]);
        }),
      );
    };

    const spawn = () => {
      const c = s.customer();
      c.then(
        go(s.door, s.inside),
        run(() => {
          if (line.length >= 11) {
            c.think('😩', 2);
            turned++;
            w.narrate(
              'turned',
              L('A fila do caixa dá a volta no salão: um cliente olhou e desistiu na porta.', 'The register line wraps around the room: a customer took one look and left at the door.'),
              L('Capacidade abaixo da demanda: sem mais réplicas, as requisições excedentes são perdidas na entrada.', 'Capacity below demand: without more replicas, the excess requests are lost at the entrance.'),
              'bad',
              12,
            );
            c.leave(s.door, w.chance(0.5) ? s.left : s.right);
            return;
          }
          line.join(c);
        }),
      );
    };

    let regCur: Actor | null = null;
    let regLeft = 0;

    w.narrate(
      'intro',
      managed
        ? L(
            `Seis chapas na parede, três chapeiros trabalhando e quatro tomando café na copa. A prancheta da gerente diz: ${plan.n} chapeiros.`,
            `Six griddles on the wall, three cooks working and four having coffee in the break room. The manager’s clipboard says: ${plan.n} cooks.`,
          )
        : L(
            'Seis chapas na parede, três chapeiros trabalhando e quatro tomando café na copa. Ninguém anotou quantos deveriam estar na chapa.',
            'Six griddles on the wall, three cooks working and four having coffee in the break room. Nobody wrote down how many should be cooking.',
          ),
      managed
        ? L('A prancheta é o manifesto (estado desejado); a gerente é o controlador; cada chapeiro numa chapa é um pod num nó.', 'The clipboard is the manifest (desired state); the manager is the controller; each cook at a griddle is a pod on a node.')
        : L('Sem manifesto nem controlador: a infraestrutura só muda quando alguém lembra de mudar.', 'No manifest and no controller: the infrastructure only changes when someone remembers to change it.'),
    );

    return {
      act(id) {
        if (id === 'faint') {
          const cands = stations.filter((st) => st.cook && st.arrived && !st.cook.data.frozen && !st.carrying && !st.draining);
          if (!cands.length) return;
          const st = cands.find((x) => x.cooking) ?? w.pick(cands);
          const c = st.cook!;
          c.data.frozen = true;
          c.data.noticed = false;
          c.now();
          c.pose = 'sleep';
          c.think('😵', 3);
          frozenAt = w.t;
          w.narrate(
            'faint',
            L(
              `O chapeiro da Chapa ${st.i + 1} passou mal e congelou na frente da chapa. A lampadinha continua acesa e o hambúrguer dele começa a queimar.`,
              `The Griddle ${st.i + 1} cook felt faint and froze in front of the griddle. His lamp is still on and his patty starts to burn.`,
            ),
            L(
              'Processo travado (deadlock, loop infinito, GC sem fim): o container continua "Running", mas não faz trabalho útil.',
              'Hung process (deadlock, infinite loop, endless GC): the container is still "Running" but does no useful work.',
            ),
            'bad',
            2,
          );
        }
        if (id === 'plan5' && mgr) {
          plan.n = 5;
          planRevert = w.t + 26;
          w.puff('chalk', P(12.1, 1.2), 1.5, 8);
          w.narrate(
            'plan5',
            L(
              'O dono apagou o 3 da prancheta e escreveu 5: vem aí o horário de pico. A gerente só vai perceber na próxima passada pelo quadro.',
              'The owner erased the 3 on the clipboard and wrote 5: rush hour is coming. The manager will only notice on her next pass by the board.',
            ),
            L(
              'kubectl scale / editar o manifesto: muda-se só o estado desejado. O controlador descobre a diferença no próximo ciclo e cria os pods que faltam.',
              'kubectl scale / editing the manifest: only the desired state changes. The controller finds the difference on its next cycle and creates the missing pods.',
            ),
            'info',
            2,
          );
        }
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 1.2); n > 0; n--) spawn();

        if (planRevert && w.t >= planRevert && mgr) {
          planRevert = 0;
          plan.n = 3;
          w.puff('chalk', P(12.1, 1.2), 1.5, 8);
          w.narrate(
            'plan3',
            L('O pico combinado acabou: o dono voltou a prancheta para 3 chapeiros.', 'The agreed rush is over: the owner set the clipboard back to 3 cooks.'),
            L('Novo estado desejado menor: o controlador vai remover as réplicas excedentes, uma de cada vez.', 'A smaller desired state: the controller will remove the extra replicas one at a time.'),
            'info',
            4,
          );
        }

        // register
        reg.busy = !!regCur;
        if (!regCur) {
          const c = line.frontReady();
          if (c) {
            regCur = c;
            regLeft = 1.4;
            cashier.pose = 'work';
          }
        } else {
          regLeft -= dt;
          if (regLeft <= 0) {
            const c = regCur;
            regCur = null;
            cashier.pose = undefined;
            line.leave(c);
            orderNo++;
            (rail.tickets as Ticket[]).push({ n: orderNo, color: COLORS.red });
            c.data.ticket = orderNo;
            c.data.waited = 0;
            c.mood = 'ok';
            c.hold('ticket', COLORS.red, String(orderNo % 100));
            waiting.set(orderNo, c);
            const spot = P(w.between(3.3, 8.3), w.between(5.7, 6.3));
            c.data.spot = spot;
            c.now(go(spot));
          }
        }
        for (const c of line.members) {
          if (c === regCur) continue;
          if (patience(w, c, 26, dt) && c.data.waited > 40) {
            line.leave(c);
            gaveUp++;
            s.out(c);
          }
        }

        // customers waiting at the pick-up area
        for (const [n, c] of [...waiting]) {
          if (c.data.called) continue;
          c.data.waited = (c.data.waited ?? 0) + dt;
          if (c.data.waited > 18 && c.mood !== 'angry') {
            c.mood = 'angry';
            c.think('⌛', 2);
          }
          if (owner && !c.data.complained && c.data.waited > 20 && !c.busy) {
            c.data.complained = true;
            const back = c.data.spot as Vec;
            c.now(
              go(P(3.3, 7.3)),
              run(() => {
                owner.think('😧', 2);
                c.say(L('Meu lanche não sai nunca?', 'Is my burger ever coming?'), 2);
                complaints++;
                if (complaints === 1) {
                  w.narrate(
                    'complaint',
                    L('Um cliente foi reclamar com o dono. Ele ouviu, mas terminou o café primeiro.', 'A customer went to complain to the owner. He listened, but finished his coffee first.'),
                    L('Sem monitoramento, o primeiro sinal de falha é o usuário abrindo um chamado.', 'Without monitoring, the first failure signal is a user filing a ticket.'),
                    'warn',
                    10,
                  );
                }
              }),
              wait(1.6, 'talk'),
              go(back),
            );
          }
          if (c.data.waited > 52) {
            waiting.delete(n);
            const rt = rail.tickets as Ticket[];
            const k = rt.findIndex((t) => t.n === n);
            if (k >= 0) rt.splice(k, 1);
            for (const st of stations) st.queue = st.queue.filter((q) => q !== n);
            gaveUp++;
            c.drop();
            s.out(c);
            w.narrate(
              'gave-up',
              L('Um cliente cansou de esperar o lanche e foi embora; a comanda dele foi rasgada.', 'A customer got tired of waiting for the burger and left; his ticket was torn up.'),
              L('Requisição abandonada pelo cliente: capacidade insuficiente vira erro visível para o usuário.', 'Request abandoned by the client: insufficient capacity becomes a user-visible error.'),
              'bad',
              10,
            );
          }
        }
        if (owner && complaints >= 2 && !owner.data.busy) ownerFix();

        // stations
        for (const st of stations) {
          const c = st.cook;
          if (st.plated !== null && st.orphan > 0) {
            st.orphan -= dt;
            if (st.orphan <= 0) {
              st.tray.items = [];
              st.tray.hidden = true;
              st.plated = null;
            }
          }
          st.grid.hot = !!(c && st.arrived) && !st.blocked;
          if (!c || !st.arrived) {
            st.lamp.alpha = 0.18;
            continue;
          }
          if (st.warm < 1) {
            st.warm += dt / 4.5;
            if (w.chance(dt * 6)) w.puff('smoke', P(st.x + 0.5, 1.5), 1.0, 1);
            if (st.warm >= 1) {
              st.warm = 1;
              st.ready = true;
              if (managed) {
                w.narrate(
                  'ready',
                  L(
                    `A Chapa ${st.i + 1} parou de soltar fumaça e a lampadinha acendeu: agora o expedidor pendura comandas para ela.`,
                    `Griddle ${st.i + 1} stopped smoking and its lamp lit up: now the expediter hangs tickets for it.`,
                  ),
                  L('Readiness probe passou: o pod entra nos endpoints do Service e começa a receber tráfego.', 'Readiness probe passed: the pod joins the Service endpoints and starts receiving traffic.'),
                  'good',
                  12,
                );
              }
            }
          }
          st.lamp.alpha = st.ready && !st.draining ? 1 : 0.18;
          if (c.data.frozen) {
            if (st.cooking) {
              st.cooking.t += dt;
              st.grid.patties = [{ c: st.cooking.t / COOK_T }];
              if (st.cooking.t > COOK_T * 1.3 && w.chance(dt * 4)) w.puff('smoke', P(st.x + 0.4, 1.4), 1.0, 1);
            }
            if (w.chance(dt * 0.4)) c.think('😵', 2);
            if (!managed && w.t - frozenAt > 12) {
              w.narrate(
                'unnoticed',
                L(
                  `Faz ${Math.round(w.t - frozenAt)} s que o chapeiro da Chapa ${st.i + 1} está parado e ninguém da casa percebeu.`,
                  `The Griddle ${st.i + 1} cook has been frozen for ${Math.round(w.t - frozenAt)} s and nobody on staff has noticed.`,
                ),
                L('Sem liveness probe, uma instância travada fica no ar indefinidamente, recebendo tráfego e falhando.', 'Without a liveness probe, a hung instance stays up indefinitely, receiving traffic and failing.'),
                'bad',
                14,
              );
            }
            continue;
          }
          if (st.carrying) continue;
          if (st.cooking) {
            st.cooking.t += dt * (st.warm < 1 ? 0.4 : 1);
            st.grid.patties = [{ c: Math.min(1, st.cooking.t / COOK_T) }];
            c.pose = 'work';
            if (w.chance(dt * 1.5)) w.puff('steam', P(st.x + 0.5, 1.5), 1.0, 1);
            if (st.cooking.t >= COOK_T && st.plated === null) {
              const n = st.cooking.n;
              st.cooking = null;
              st.grid.patties = [];
              st.carrying = true;
              c.pose = undefined;
              c.hold('burger');
              c.now(
                go(P(st.cell + 0.5, 3.35)),
                wait(0.3, 'hand'),
                run(() => {
                  c.drop();
                  st.tray.items = ['burger'];
                  st.tray.hidden = false;
                  st.plated = n;
                  callCustomer(st, n);
                }),
                go(stationSpot(st)),
                run(() => {
                  st.carrying = false;
                  c.face(P(st.x + 0.5, 1));
                }),
              );
            }
          } else if (st.queue.length) {
            st.cooking = { n: st.queue.shift()!, t: 0 };
          } else c.pose = undefined;
          if (st.draining && !st.cooking && !st.queue.length && !st.carrying) {
            const cook = c;
            st.cook = null;
            st.arrived = false;
            st.ready = false;
            st.warm = 0;
            st.draining = false;
            cook.pose = undefined;
            sit(cook);
          }
        }

        // plan board & stats
        const active = activeStations().length;
        const readyN = stations.filter((st) => st.ready && st.cook && !st.draining).length;
        board.lines = managed
          ? [
              { t: L(`Chapeiros: ${plan.n}`, `Cooks: ${plan.n}`), c: '#f6e7a8' },
              { t: L(`Na chapa: ${active}`, `At griddles: ${active}`), c: active === plan.n ? '#a7e3a0' : '#ff9a7a' },
              L(`Lâmpadas acesas: ${readyN}`, `Lamps on: ${readyN}`),
            ]
          : [L('O dono resolve', 'The owner sorts it'), L('quando reclamam', 'when they complain')];
        w.stat('served', L('Clientes servidos', 'Customers served'), served, 'good');
        w.stat('plan', L('Na chapa / plano', 'Cooking / plan'), managed ? `${active} / ${plan.n}` : `${active} / —`, managed && active !== plan.n ? 'warn' : undefined);
        w.stat('ready', L('Lampadinhas acesas', 'Lamps on'), readyN);
        w.stat('rail', L('Comandas no trilho', 'Tickets on the rail'), (rail.tickets as Ticket[]).length, (rail.tickets as Ticket[]).length > 6 ? 'warn' : undefined);
        w.stat('gave', L('Desistiram', 'Gave up'), gaveUp + turned, gaveUp + turned ? 'bad' : undefined);
        w.stat('burnt', L('Hambúrgueres queimados', 'Burnt patties'), burnt, burnt ? 'bad' : undefined);
      },
    };
  },
};

// ------------------------------------------------------------------ feature flags
interface Order {
  n: number;
  isNew: boolean;
  bad: boolean;
  cust: Actor | null;
  taste?: boolean;
}

interface Kitchen {
  a: Actor;
  grid: Prop;
  home: Vec;
  q: Order[];
  cur: Order | null;
  t: number;
  busy: boolean;
  isNew: boolean;
}

const SAUCE_OK = '#b8452f';
const SAUCE_BURNT = '#2e1d16';
const NEW_MEAT = '#4a2a3a';
const GOLD = '#e8b931';

export const cardapioSecreto: ScenarioDef = {
  id: 'cardapio-secreto',
  group: 'escala',
  icon: '🎛️',
  title: L('O Quadro de Novidades', 'The Novelties Board'),
  simulators: [],
  concepts: ['Feature Flags', 'Rollout progressivo', 'Kill switch', 'Segmentação por grupo', 'Dark launch', 'Deploy ≠ release'],
  size: { w: 16, h: 11 },
  modes: [
    {
      id: 'todos-de-uma-vez',
      label: L('Direto no cardápio', 'Straight onto the menu'),
      kitchen: L(
        'O Smash Trufado foi escrito direto no cardápio da parede: todo cliente vê e pode pedir. Se o molho novo der errado, todo mundo come o molho errado até a cozinha fazer outro.',
        'The Truffle Smash was written straight onto the wall menu: every customer sees it and can order it. If the new sauce goes wrong, everyone eats the bad sauce until the kitchen makes a new batch.',
      ),
      system: L(
        'Big-bang release: o deploy da funcionalidade é também a liberação para 100% dos usuários. Um bug atinge todos, e a única correção é um novo deploy (ou rollback).',
        'Big-bang release: deploying the feature is also releasing it to 100% of users. A bug hits everyone, and the only fix is a new deploy (or a rollback).',
      ),
    },
    {
      id: 'cartao-fidelidade',
      label: L('Primeiro quem tem cartão', 'Loyalty card first'),
      kitchen: L(
        'O caixa só oferece o Smash Trufado a quem mostra o cartão fidelidade. Com elogios suficientes, a gerente libera a oferta para a seção das mesas 1 a 3 (as de toalha, metade do salão) e depois para "todos".',
        'The cashier only offers the Truffle Smash to customers showing a loyalty card. With enough compliments, the manager opens the offer to the tables 1–3 section (the ones with tablecloths, half the room) and then to "everyone".',
      ),
      system: L(
        'Rollout progressivo com segmentação: a flag é avaliada por usuário (atributo "cartão", depois 50% por grupo, depois 100%). Cada passo só avança se as métricas do passo anterior estiverem saudáveis; um bug atinge só o segmento ligado.',
        'Progressive rollout with targeting: the flag is evaluated per user (a "card" attribute, then 50% by group, then 100%). Each step only advances if the previous step’s metrics are healthy; a bug only reaches the enabled segment.',
      ),
    },
    {
      id: 'desligar',
      label: L('Chave de desligar', 'Off switch'),
      kitchen: L(
        'O Smash Trufado está ligado para todos no Quadro de Novidades. Quando o molho der errado, a gerente só abaixa a chave: no mesmo instante o caixa para de oferecer, e a cozinha continua exatamente como estava.',
        'The Truffle Smash is switched on for everyone on the Novelties Board. When the sauce goes wrong, the manager just flips the switch down: the cashier stops offering it instantly, and the kitchen stays exactly as it was.',
      ),
      system: L(
        'Kill switch: desligar a flag em tempo de execução remove a funcionalidade sem deploy nem rollback. O código continua em produção (dark launch) e pode voltar com um clique depois da correção.',
        'Kill switch: turning the flag off at runtime removes the feature with no deploy and no rollback. The code stays in production (dark launch) and can come back with one click after the fix.',
      ),
    },
  ],
  actions: [{ id: 'burn', icon: '🔥', label: L('Molho Novo Deu Errado', 'The New Sauce Went Wrong') }],
  build(w, mode) {
    const s = shop(w, { room: { x: 1, y: 1, w: 14, d: 7 }, doorX: 7.5 });
    s.roomProp.zones = [{ x: 1, y: 1, w: 14, d: 3, floor: 'kitchen' }];
    const bigBang = mode === 'todos-de-uma-vez';

    // --- kitchen: regular griddle, and the novelty station (always there: dark launch)
    const regGrid = w.add<Prop>({ kind: 'griddle', x: 2, y: 1, patties: [], slots: 2 });
    w.add({ kind: 'fryer', x: 3, y: 1, busy: true });
    counterRow(w, 4, 1, 1, 'x');
    w.add({ kind: 'board', x: 4, y: 1, z: 0.9, busy: true });
    w.add({ kind: 'sign', x: 2, y: 1, z: 1.9, len: 2.2, text: L('Chapa da casa', 'House griddle') });
    const newGrid = w.add<Prop>({ kind: 'griddle', x: 6, y: 1, patties: [], slots: 2 });
    counterRow(w, 7, 1, 2, 'x', 'wood');
    const pot = w.add<Prop>({ kind: 'crate', x: 7, y: 1, z: 0.9, s: 0.5, color: SAUCE_OK, label: L('Molho', 'Sauce') });
    w.add({ kind: 'book', x: 8, y: 1, z: 0.9, color: COLORS.purple, lines: 9, label: L('Receita', 'Recipe') });
    w.add({ kind: 'sign', x: 6, y: 1, z: 1.9, len: 3, color: '#7a4fa8', text: L('Bancada da Novidade', 'Novelty Station') });
    const menu = w.add<Prop>({ kind: 'chalk', x: 1.25, y: 6.6, z: 0.55, len: 1.9, h: 1.4, standing: true, title: L('Cardápio', 'Menu'), lines: [] });
    menu.lines = bigBang
      ? ['X-Burger', 'X-Salada', L('Batata Rústica', 'Rustic Fries'), { t: L('★ Smash Trufado (novo!)', '★ Truffle Smash (new!)'), c: '#f2c94c' }]
      : ['X-Burger', 'X-Salada', L('Batata Rústica', 'Rustic Fries'), 'Milkshake'];
    w.add({ kind: 'fridge', x: 14, y: 1 });
    const regCook: Kitchen = { a: staff(w, 'cook', P(2.5, 2.35)), grid: regGrid, home: P(2.5, 2.35), q: [], cur: null, t: 0, busy: false, isNew: false };
    const chefA = staff(w, 'chef', P(6.5, 2.35));
    chefA.data.name = L('Cozinheira da novidade', 'Novelty cook');
    const newCook: Kitchen = { a: chefA, grid: newGrid, home: P(6.5, 2.35), q: [], cur: null, t: 0, busy: false, isNew: true };

    // --- pass, register
    counterRow(w, 2, 3.6, 12, 'x', 'red');
    const reg = w.add<Prop>({ kind: 'register', x: 3, y: 3.6, z: 0.9 });
    w.add({ kind: 'sign', x: 2.8, y: 3.6, z: 1.8, len: 1.4, text: L('Caixa', 'Register') });
    const cashier = staff(w, 'cashier', P(3.5, 3.15));
    const passTray = w.add<Prop>({ kind: 'tray', x: 8, y: 3.6, z: 0.9, items: [], meat: NEW_MEAT, hidden: true });
    const tasteTray = w.add<Prop>({ kind: 'tray', x: 6, y: 3.6, z: 0.9, items: ['burger'], meat: NEW_MEAT, color: COLORS.purple, hidden: true });
    const bell = w.add<Prop>({ kind: 'bell', x: 9, y: 3.6, z: 0.9 });

    // --- the Novelties Board: wooden toggles on the kitchen wall, behind the pass
    w.add({ kind: 'sign', x: 10.3, y: 1, z: 1.95, len: 3.3, size: 7, hang: false, text: L('Quadro de Novidades · Smash Trufado', 'Novelties Board · Truffle Smash'), hidden: bigBang });
    const TOGGLE_ON = '#3f8a4a';
    const TOGGLE_OFF = '#5a5e66';
    const toggles = [L('Cartão', 'Card'), L('Mesas 1–3', 'Tables 1–3'), L('Todos', 'Everyone')].map((text, k) =>
      w.add<Prop>({ kind: 'sign', x: 10.35 + k * 1.1, y: 1, z: 1.5, len: 1.0, h: 0.32, size: 7, hang: false, color: TOGGLE_OFF, text, hidden: bigBang }),
    );
    const panel = w.add<Prop>({ kind: 'pegboard', x: 10.35, y: 1, z: 1.05, len: 3.2, h: 0.38, cols: 3, pins: [false, false, false], pinColor: COLORS.lettuce, hi: [], hidden: bigBang });
    const MGR_PANEL = P(11.9, 2.3);
    const mgr = staff(w, 'manager', MGR_PANEL, 2.6);
    mgr.data.name = L('Gerente', 'Manager');

    // --- tables: 1–3 with cloth (half the room), 4–6 plain
    interface Seat {
      p: Vec;
      cloth: boolean;
      taken: boolean;
    }
    const seats: Seat[] = [];
    [
      { x: 10, y: 4.7, n: 1, cloth: true },
      { x: 10, y: 5.9, n: 2, cloth: true },
      { x: 10, y: 7.0, n: 3, cloth: true },
      { x: 12.8, y: 4.7, n: 4, cloth: false },
      { x: 12.8, y: 5.9, n: 5, cloth: false },
      { x: 12.8, y: 7.0, n: 6, cloth: false },
    ].forEach((t) => {
      w.add({ kind: 'table', x: t.x, y: t.y, number: t.n, cloth: t.cloth, color: COLORS.red });
      w.add({ kind: 'chair', x: t.x - 0.75, y: t.y, color: COLORS.red });
      w.add({ kind: 'chair', x: t.x + 0.75, y: t.y, color: COLORS.red });
      seats.push({ p: P(t.x - 0.35, t.y + 0.5), cloth: t.cloth, taken: false }, { p: P(t.x + 1.35, t.y + 0.5), cloth: t.cloth, taken: false });
    });
    w.add({ kind: 'plant', x: 14.4, y: 3.9 });
    const line = new Line([P(3.5, 5.05), P(3.5, 6.2), P(5.4, 6.2), P(5.4, 7.3), P(7.0, 7.3)], 0.64);

    // --- state
    type Sauce = 'bom' | 'queimado' | 'refazendo';
    let sauce: Sauce = 'bom';
    let stage = mode === 'desligar' ? 2 : bigBang ? 2 : 0;
    let stagePraise = 0;
    let orderNo = 0;
    let served = 0;
    let smashServed = 0;
    let praise = 0;
    let bad = 0;
    let turned = 0;
    let lastTaste = -6;
    let detected = false;
    let pendingOn = false;
    const ready: Order[] = [];

    const stageName = (): L =>
      stage < 0
        ? L('Desligado', 'Off')
        : stage === 0
          ? L('Só cartão', 'Card only')
          : stage === 1
            ? L('Cartão + mesas 1–3', 'Card + tables 1–3')
            : L('Todos', 'Everyone');

    const showBoard = () => {
      panel.pins = [stage >= 0, stage >= 1, stage >= 2];
      toggles.forEach((t, k) => (t.color = stage >= k ? TOGGLE_ON : TOGGLE_OFF));
    };
    showBoard();

    const flip = (to: number, after?: () => void) => {
      mgr.data.busy = true;
      mgr.now(
        go(P(mgr.x, 3.0), P(MGR_PANEL.x, 3.0), MGR_PANEL),
        run(() => mgr.face(P(11.9, 1))),
        wait(0.6, 'work'),
        run(() => {
          const changed = [0, 1, 2].filter((k) => stage >= k !== to >= k);
          stage = to;
          panel.hi = changed;
          for (const k of changed) w.puff('spark', P(10.85 + k * 1.1, 1.1), 1.5, 5);
          showBoard();
          after?.();
        }),
        wait(0.6, 'point'),
        run(() => {
          panel.hi = [];
          mgr.data.busy = false;
        }),
      );
    };

    const offered = (c: Actor, seat: Seat | null): boolean => {
      if (bigBang) return true;
      if (stage < 0) return false;
      if (stage >= 2) return true;
      if (c.data.card) return true;
      return stage >= 1 && !!seat?.cloth;
    };

    let remakeWanted = false;
    const startRemake = () => {
      if (sauce === 'refazendo') return;
      if (newCook.busy) {
        remakeWanted = true;
        return;
      }
      sauce = 'refazendo';
      newCook.busy = true;
      chefA.pose = undefined;
      chefA.now(
        go(P(6.5, 2.4), P(14.5, 2.4)),
        wait(0.8, 'work'),
        run(() => chefA.hold('box', '#d9b26f')),
        go(P(7.5, 2.4)),
        run(() => {
          chefA.drop();
          chefA.face(P(7.5, 1));
        }),
        wait(7, 'work'),
        run(() => {
          sauce = 'bom';
          pot.color = SAUCE_OK;
          detected = false;
          w.narrate(
            'fixed',
            L('A cozinheira jogou o molho queimado fora e preparou uma panela nova.', 'The cook threw away the burnt sauce and made a fresh pot.'),
            bigBang
              ? L('A correção só chega a todos com um novo deploy: o tempo de exposição ao bug foi o tempo de detectar + corrigir + publicar.', 'The fix only reaches everyone with a new deploy: exposure to the bug lasted detect + fix + ship.')
              : L('Correção feita com a flag ainda restrita: ninguém fora do segmento ligado esperou por ela.', 'Fix shipped while the flag was still restricted: nobody outside the enabled segment had to wait for it.'),
            'good',
            4,
          );
          if (mode === 'desligar') pendingOn = true;
        }),
        go(newCook.home),
        run(() => {
          newCook.busy = false;
          chefA.face(P(6.5, 1));
        }),
      );
      w.narrate(
        'remake',
        L('A cozinheira foi buscar ingredientes na geladeira para refazer o molho do Smash Trufado.', 'The cook went to the fridge for ingredients to remake the Truffle Smash sauce.'),
        bigBang
          ? L('Sem flag, consertar exige um novo deploy; até lá, todo pedido novo cai no código com bug ou fica esperando.', 'Without a flag, fixing needs a new deploy; until then every new order hits the buggy code or waits.')
          : L('O conserto (novo deploy) acontece em paralelo; a flag já limitou quem é afetado.', 'The fix (a new deploy) happens in parallel; the flag has already limited who is affected.'),
        'info',
        4,
      );
    };

    const onComplaint = () => {
      if (sauce !== 'queimado' || detected) return;
      detected = true;
      if (bigBang) {
        mgr.say(L('O molho novo está ruim! Refaz!', 'The new sauce is bad! Remake it!'), 2);
        w.narrate(
          'bad-all',
          L(
            `${qty(bad, 'cliente já reclamou', 'clientes já reclamaram')} do molho. Como o Smash está no cardápio da parede, todo mundo continua pedindo enquanto a cozinha não refaz.`,
            `${qty(bad, 'customer has', 'customers have')} already complained about the sauce. Since the Smash is on the wall menu, everyone keeps ordering it until the kitchen remakes it.`,
          ),
          L('Raio de impacto de 100%: a funcionalidade com bug foi liberada para todos de uma vez, sem como desligar sem novo deploy.', '100% blast radius: the buggy feature was released to everyone at once, with no way to turn it off without a new deploy.'),
          'bad',
          4,
        );
        startRemake();
      } else if (mode === 'cartao-fidelidade') {
        const was = stage;
        flip(0, () => {
          w.narrate(
            'rollback-stage',
            L(
              was > 0
                ? 'Reclamação do molho: a gerente voltou o quadro para "só cartão" e pausou a liberação até a cozinha consertar.'
                : 'Reclamação do molho: só clientes de cartão provaram. A gerente segura a liberação em "só cartão" até a cozinha consertar.',
              was > 0
                ? 'A sauce complaint: the manager set the board back to "card only" and paused the rollout until the kitchen fixes it.'
                : 'A sauce complaint: only card holders tried it. The manager holds the rollout at "card only" until the kitchen fixes it.',
            ),
            L('Rollout pausado/revertido por métrica ruim: o raio de impacto ficou restrito ao segmento já ligado.', 'Rollout paused/reverted on a bad metric: the blast radius stayed limited to the segment already enabled.'),
            'warn',
            4,
          );
        });
        startRemake();
      }
    };

    // --- customers
    const spawn = () => {
      const c = s.customer();
      c.data.card = w.chance(0.35);
      if (c.data.card) c.badge = GOLD;
      c.then(
        go(s.door, s.inside),
        run(() => {
          if (line.length >= 9) {
            c.think('😩', 2);
            turned++;
            c.leave(s.door, w.chance(0.5) ? s.left : s.right);
            return;
          }
          line.join(c);
        }),
      );
    };

    const plate = (k: Kitchen, o: Order) => {
      bell.ring = w.t;
      if (o.taste) {
        tasteTray.hidden = false;
        mgr.data.busy = true;
        mgr.now(
          go(P(mgr.x, 3.0), P(7.2, 3.0)),
          run(() => mgr.face(P(6.5, 3.6))),
          wait(0.4),
          run(() => {
            tasteTray.hidden = true;
            mgr.pose = 'eat';
          }),
          wait(1.6),
          run(() => {
            mgr.pose = undefined;
            mgr.say(L('Ficou ótimo!', 'Tastes great!'), 1.6);
            w.puff('heart', P(7.2, 3.0), 1.3, 2);
            w.narrate(
              'taste',
              L(
                'Sem cliente nenhum pedindo, a cozinheira fez um Smash Trufado de teste e a gerente provou no balcão: a receita já está pronta na cozinha, só não é oferecida.',
                'With no customer ordering it, the cook made a test Truffle Smash and the manager tasted it at the pass: the recipe is ready in the kitchen, just not offered.',
              ),
              L('Dark launch: o código já está em produção, exercitado por usuários internos, mas escondido atrás da flag. Deploy é separado de release.', 'Dark launch: the code is already in production, exercised by internal users but hidden behind the flag. Deploy is decoupled from release.'),
              'info',
              20,
            );
            if (pendingOn && mode === 'desligar') {
              pendingOn = false;
              flip(2, () =>
                w.narrate(
                  'back-on',
                  L('Molho aprovado: a gerente levantou a chave de novo e o caixa voltou a oferecer o Smash Trufado a todos.', 'Sauce approved: the manager flipped the switch back up and the cashier offers the Truffle Smash to everyone again.'),
                  L('Reativar a flag depois da correção: a funcionalidade volta sem deploy, e o histórico do quadro mostra exatamente quando ficou desligada.', 'Re-enabling the flag after the fix: the feature returns without a deploy, and the board’s history shows exactly when it was off.'),
                  'good',
                  4,
                ),
              );
            } else mgr.data.busy = false;
          }),
          go(P(MGR_PANEL.x, 3.0), MGR_PANEL),
        );
        return;
      }
      const c = o.cust;
      if (!c || c.gone) return;
      ready.push(o);
      passTray.items = ready.map(() => 'burger');
      passTray.hidden = false;
      c.now(
        go(P(8.5, 5.05)),
        wait(0.35),
        run(() => {
          const i = ready.indexOf(o);
          if (i >= 0) ready.splice(i, 1);
          passTray.items = ready.map(() => 'burger');
          passTray.hidden = ready.length === 0;
          c.hold('plate', o.isNew ? NEW_MEAT : undefined);
          const seat = c.data.seat as Seat | null;
          if (!seat) {
            c.drop().hold('bag');
            served++;
            if (o.isNew) smashServed++;
            s.out(c, [P(8.5, 6.6)]);
            return;
          }
          c.now(
            go(P(seat.p.x, seat.p.y + 0.6), seat.p),
            run(() => c.drop()),
            wait(w.between(3.2, 4.4), 'eat'),
            run(() => {
              served++;
              if (!o.isNew) {
                c.mood = 'happy';
                return;
              }
              smashServed++;
              if (o.bad) {
                bad++;
                c.mood = 'angry';
                c.say(L('Eca, que molho amargo!', 'Yuck, this sauce is bitter!'), 2.4);
                onComplaint();
                if (mode !== 'desligar') {
                  w.narrate(
                    'bad-few',
                    L(
                      `Mais um cliente comeu o molho queimado (${bad} até agora). ${bigBang ? 'Qualquer um pode ter pedido.' : 'Só quem estava no grupo liberado recebeu o Smash.'}`,
                      `Another customer ate the burnt sauce (${bad} so far). ${bigBang ? 'Anyone could have ordered it.' : 'Only people in the enabled group got the Smash.'}`,
                    ),
                    bigBang ? L('Todos os usuários estão expostos ao bug.', 'Every user is exposed to the bug.') : L('Só o segmento ligado está exposto ao bug.', 'Only the enabled segment is exposed to the bug.'),
                    'bad',
                    9,
                  );
                }
              } else {
                praise++;
                stagePraise++;
                c.mood = 'happy';
                w.puff('heart', P(c.x, c.y), 1.3, 3);
                if (w.chance(0.5)) c.say(L('Que delícia esse Smash!', 'This Smash is delicious!'), 1.8);
              }
            }),
            wait(1.2, 'eat'),
            run(() => {
              seat.taken = false;
              s.out(c, [P(c.x, c.y + 0.6)]);
            }),
          );
        }),
      );
    };

    const COOK = 3;
    const kitchenTick = (k: Kitchen, dt: number) => {
      if (k.busy) return;
      if (!k.cur) {
        if (k.isNew && sauce === 'refazendo') {
          k.a.pose = undefined;
          return;
        }
        const o = k.q.shift();
        if (!o) {
          k.a.pose = undefined;
          k.grid.patties = [];
          if (k.isNew && !bigBang && sauce === 'bom' && w.t - lastTaste > 18 && !mgr.data.busy && (stage < 2 || pendingOn)) {
            lastTaste = w.t;
            k.q.push({ n: 0, isNew: true, bad: false, cust: null, taste: true });
          }
          return;
        }
        k.cur = o;
        k.t = 0;
      }
      k.t += dt;
      k.a.pose = 'work';
      k.grid.patties = [{ c: Math.min(1, k.t / COOK) }];
      if (k.t >= COOK) {
        const o = k.cur;
        k.cur = null;
        k.grid.patties = [];
        k.busy = true;
        k.a.pose = undefined;
        if (o.isNew) o.bad = sauce === 'queimado';
        k.a.hold('plate', o.isNew ? NEW_MEAT : undefined);
        const drop = o.taste ? P(6.5, 3.15) : P(8.5, 3.15);
        k.a.now(
          go(P(k.home.x, 3.0), drop),
          wait(0.3, 'hand'),
          run(() => {
            k.a.drop();
            plate(k, o);
          }),
          go(P(k.home.x, 3.0), k.home),
          run(() => {
            k.busy = false;
            k.a.face(P(k.home.x, 1));
          }),
        );
      }
    };

    let cur: Actor | null = null;
    let left = 0;

    w.narrate(
      'intro',
      bigBang
        ? L('O Smash Trufado estreou direto no cardápio da parede. A receita nova está na Bancada da Novidade, com o molho no fogo.', 'The Truffle Smash debuted straight on the wall menu. The new recipe sits at the Novelty Station, with its sauce on the stove.')
        : L(
            'O Smash Trufado já está pronto na Bancada da Novidade: receita aberta, molho no fogo. Quem decide a quem o caixa oferece é o Quadro de Novidades, ao lado do balcão.',
            'The Truffle Smash is already ready at the Novelty Station: recipe open, sauce on the stove. Who the cashier offers it to is decided by the Novelties Board next to the pass.',
          ),
      bigBang
        ? L('Deploy e release acontecem juntos: o código entrou em produção já visível para 100% dos usuários.', 'Deploy and release happen together: the code went to production already visible to 100% of users.')
        : L('Feature flag: o código está implantado (dark launch) e a flag, avaliada a cada requisição, decide quem vê a funcionalidade.', 'Feature flag: the code is deployed (dark launch) and the flag, evaluated on every request, decides who sees the feature.'),
    );

    return {
      act(id) {
        if (id !== 'burn' || sauce !== 'bom') return;
        sauce = 'queimado';
        pot.color = SAUCE_BURNT;
        w.puff('smoke', P(7.5, 1.5), 1.2, 10);
        w.narrate(
          'burnt',
          L('O molho novo queimou no fundo da panela! Todo Smash Trufado que sair agora vai amargo.', 'The new sauce burnt at the bottom of the pot! Every Truffle Smash going out now will be bitter.'),
          L('Um bug na funcionalidade nova chegou à produção. O que importa agora é quantos usuários a alcançam e quão rápido dá para tirá-la do ar.', 'A bug in the new feature reached production. What matters now is how many users it reaches and how fast it can be taken down.'),
          'bad',
          2,
        );
        if (mode === 'desligar') {
          detected = true;
          flip(-1, () => {
            let moved = 0;
            for (const o of newCook.q) {
              if (o.taste) continue;
              o.isNew = false;
              regCook.q.push(o);
              moved++;
            }
            newCook.q = newCook.q.filter((o) => o.taste);
            w.narrate(
              'kill',
              L(
                `A gerente abaixou a chave do Smash Trufado: no mesmo instante o caixa parou de oferecer${moved ? ` e ${qty(moved, 'comanda pendente virou', 'comandas pendentes viraram')} X-Burger` : ''}. Ninguém mexeu na cozinha.`,
                `The manager flipped the Truffle Smash switch down: the cashier stopped offering it instantly${moved ? ` and ${moved === 1 ? '1 pending ticket became an X-Burger' : `${moved} pending tickets became X-Burgers`}` : ''}. Nobody touched the kitchen.`,
              ),
              L('Kill switch: desligar a flag em tempo de execução tira a funcionalidade do ar em segundos, sem deploy, sem rollback, sem tocar no código implantado.', 'Kill switch: turning the flag off at runtime takes the feature down in seconds, with no deploy, no rollback and no change to the deployed code.'),
              'good',
              2,
            );
            startRemake();
          });
        }
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 1.1); n > 0; n--) spawn();

        // register: the cashier checks the board before offering
        reg.busy = !!cur;
        if (!cur) {
          const c = line.frontReady();
          if (c) {
            cur = c;
            left = 1.7;
            cashier.pose = 'talk';
            if (c.data.card) c.hold('card', GOLD);
            const free = seats.filter((x) => !x.taken);
            const seat = free.length ? w.pick(free) : null;
            if (seat) seat.taken = true;
            c.data.seat = seat;
            const off = offered(c, seat);
            const wants = off && w.chance(bigBang ? 0.6 : 0.8);
            c.data.isNew = wants;
            if (!bigBang && off) {
              cashier.face(P(11, 1)).say(L('Quer provar o Smash Trufado?', 'Want to try the Truffle Smash?'), 1.5);
              if (wants) c.think('😋', 1.5);
              if (stage === 0) {
                w.narrate(
                  'offer-card',
                  L('Cliente com cartão fidelidade: o caixa olhou o Quadro de Novidades e ofereceu o Smash Trufado. Quem não tem cartão nem fica sabendo.', 'A loyalty-card customer: the cashier glanced at the Novelties Board and offered the Truffle Smash. Customers without a card never hear about it.'),
                  L('Segmentação por atributo: a flag é ligada só para um grupo (beta testers, funcionários, clientes fiéis).', 'Attribute targeting: the flag is on only for one group (beta testers, employees, loyal customers).'),
                  'info',
                  16,
                );
              } else if (stage === 1 && !c.data.card) {
                w.narrate(
                  'offer-half',
                  L('Sem cartão, mas sentado na seção das mesas 1 a 3: este cliente também recebeu a oferta do Smash.', 'No card, but seated in the tables 1–3 section: this customer got the Smash offer too.'),
                  L('Rollout de 50%: a flag cobre uma fração estável dos usuários (por grupo/hash do usuário), sempre os mesmos.', '50% rollout: the flag covers a stable fraction of users (by group/user hash), always the same ones.'),
                  'info',
                  16,
                );
              }
            } else if (bigBang && wants) {
              c.think('😋', 1.5);
              w.narrate(
                'board',
                L('O cliente leu o cardápio da parede e pediu o Smash Trufado, como quase todo mundo hoje.', 'The customer read the wall menu and ordered the Truffle Smash, like almost everyone today.'),
                L('Sem flag, não há segmento: 100% do tráfego exercita o código novo desde o primeiro minuto.', 'Without a flag there is no segment: 100% of traffic exercises the new code from minute one.'),
                'info',
                20,
              );
            }
          }
        } else {
          left -= dt;
          if (left <= 0) {
            const c = cur;
            cur = null;
            cashier.pose = undefined;
            line.leave(c);
            c.drop();
            orderNo++;
            const o: Order = { n: orderNo, isNew: !!c.data.isNew, bad: false, cust: c };
            if (o.isNew && stage < 0) o.isNew = false;
            (o.isNew ? newCook : regCook).q.push(o);
            c.hold('ticket', o.isNew ? COLORS.purple : COLORS.red, String(orderNo % 100));
            c.now(go(P(w.between(6.0, 8.8), w.between(5.25, 5.9))));
          }
        }
        for (const c of line.members) {
          if (c === cur) continue;
          if (patience(w, c, 24, dt) && c.data.waited > 36) {
            line.leave(c);
            turned++;
            s.out(c);
          }
        }

        if (remakeWanted && !newCook.busy) {
          remakeWanted = false;
          startRemake();
        }
        kitchenTick(regCook, dt);
        kitchenTick(newCook, dt);
        if (sauce === 'queimado' && w.chance(dt * 3)) w.puff('smoke', P(7.5, 1.5), 1.2, 1);
        if (sauce === 'refazendo' && newCook.a.near(P(7.5, 2.4), 0.3) && w.chance(dt * 3)) w.puff('steam', P(7.5, 1.5), 1.2, 1);

        // progressive rollout: the manager advances when compliments pile up
        if (mode === 'cartao-fidelidade' && sauce === 'bom' && stage < 2 && !mgr.data.busy && stagePraise >= (stage === 0 ? 3 : 4)) {
          stagePraise = 0;
          const next = stage + 1;
          flip(next, () =>
            w.narrate(
              `rollout-${next}`,
              next === 1
                ? L('Três elogios seguidos de clientes de cartão: a gerente levantou a chave "mesas 1–3". Agora metade do salão recebe a oferta.', 'Three compliments in a row from card holders: the manager flipped up "tables 1–3". Now half the room gets the offer.')
                : L('Metade do salão aprovou: a gerente levantou a última chave, "todos". O Smash Trufado agora é oferecido a qualquer cliente.', 'Half the room approved: the manager flipped up the last switch, "everyone". The Truffle Smash is now offered to every customer.'),
              next === 1
                ? L('Rollout progressivo: com o primeiro segmento saudável, a porcentagem sobe (ex.: 5% → 50%).', 'Progressive rollout: with the first segment healthy, the percentage goes up (e.g. 5% → 50%).')
                : L('Rollout completo (100%). A flag pode ser removida do código depois de um tempo estável, para não acumular dívida técnica.', 'Full rollout (100%). The flag can be removed from the code after a stable period, to avoid flag debt.'),
              'good',
              4,
            ),
          );
        }

        w.stat('served', L('Clientes atendidos', 'Customers served'), served, 'good');
        w.stat('smash', L('Smash Trufado servidos', 'Truffle Smash served'), smashServed);
        w.stat('praise', L('Elogios ao Smash', 'Smash compliments'), praise, praise ? 'good' : undefined);
        w.stat('bad', L('Comeram molho queimado', 'Ate burnt sauce'), bad, bad ? 'bad' : undefined);
        if (!bigBang) {
          const lbl = stageName();
          w.stat('flag', L(`Quadro: ${lbl.pt}`, `Board: ${lbl.en}`), [0, 1, 2].map((k) => (stage >= k ? '●' : '○')).join(''), stage < 0 ? 'warn' : 'good');
        }
        w.stat('sauce', L('Molho novo', 'New sauce'), sauce === 'bom' ? '✔' : sauce === 'queimado' ? '🔥' : '♨', sauce === 'bom' ? 'good' : 'bad');
        w.stat('gave', L('Desistiram', 'Gave up'), turned, turned ? 'bad' : undefined);
      },
    };
  },
};

// ------------------------------------------------------------------ disaster recovery
interface Branch {
  key: 'c' | 'b';
  bx: number;
  door: Vec;
  inside: Vec;
  cashier: Actor;
  cook: Actor;
  reg: Prop;
  book: Prop;
  tray: Prop;
  grid: Prop;
  fryer: Prop;
  phone: Prop;
  safe: Prop;
  chalk: Prop;
  line: Line;
  cur: Actor | null;
  left: number;
  foodQ: Actor[];
  cooking: number;
  carrying: boolean;
  down: boolean;
  orders: number;
  ringUntil: number;
}

function buildBranch(w: World, key: 'c' | 'b', bx: number, door: Vec, inside: Vec): Branch {
  counterRow(w, bx + 1, 1, 3, 'x');
  const grid = w.add<Prop>({ kind: 'griddle', x: bx + 1, y: 1, patties: [], slots: 2 });
  const fryer = w.add<Prop>({ kind: 'fryer', x: bx + 2, y: 1, busy: true });
  w.add({ kind: 'book', x: bx + 3, y: 1, z: 0.9, color: COLORS.lettuce, lines: 10, label: L('Receitas', 'Recipes') });
  const safe = w.add<Prop>({ kind: 'safe', x: bx + 4.4, y: 1.05, locks: 1 });
  const chalk = w.add<Prop>({ kind: 'chalk', x: bx + 3.6, y: 1, z: 1.05, len: 2.3, h: 0.85, title: '', lines: [] });
  const phone = w.add<Prop>({ kind: 'phone', x: bx, y: 2.0, z: 1.3, face: 'y', ring: false });
  counterRow(w, bx + 1, 3.2, 4, 'x', 'red');
  const reg = w.add<Prop>({ kind: 'register', x: bx + 2, y: 3.2, z: 0.9 });
  const book = w.add<Prop>({ kind: 'book', x: bx + 3, y: 3.2, z: 0.9, color: COLORS.brown, lines: 3, label: L('Caderno', 'Order book') });
  const tray = w.add<Prop>({ kind: 'tray', x: bx + 4, y: 3.2, z: 0.9, items: [], hidden: true });
  w.add({ kind: 'plant', x: bx + 5.2, y: 6.0 });
  const cook = staff(w, 'cook', P(bx + 1.5, 2.3));
  const cashier = staff(w, 'cashier', P(bx + 2.5, 2.75));
  const line = new Line([P(bx + 2.5, 4.65), P(bx + 2.5, 5.5), P(bx + 0.9, 5.5), P(bx + 0.9, 6.6)], 0.62);
  return { key, bx, door, inside, cashier, cook, reg, book, tray, grid, fryer, phone, safe, chalk, line, cur: null, left: 0, foodQ: [], cooking: 0, carrying: false, down: false, orders: 0, ringUntil: 0 };
}

export const cozinhaReserva: ScenarioDef = {
  id: 'cozinha-reserva',
  group: 'escala',
  icon: '🧯',
  title: L('Duas filiais e o cofre do outro lado', 'Two branches and the safe across town'),
  simulators: [],
  concepts: ['Disaster Recovery', 'Backup', 'RPO', 'RTO', 'Multi-região', 'Failover entre regiões', 'Ativo-passivo', 'Ativo-ativo'],
  size: { w: 17, h: 11 },
  modes: [
    {
      id: 'sem-copia',
      label: L('Sem cópia', 'No copy'),
      kitchen: L(
        'O caderno de pedidos e o de receitas da Filial Centro só existem no Centro. O cofre do Bairro guarda apenas papéis do Bairro.',
        'Downtown’s order book and recipe notebook only exist downtown. The Neighbourhood safe holds only Neighbourhood papers.',
      ),
      system: L(
        'Sem backup fora da região: um desastre local destrói os dados de vez. RPO infinito (perde tudo) e RTO = reconstruir do zero.',
        'No off-region backup: a local disaster destroys the data for good. Infinite RPO (everything is lost) and RTO = rebuild from scratch.',
      ),
    },
    {
      id: 'copia-noturna',
      label: L('Cópia toda noite', 'Nightly copy'),
      kitchen: L(
        'Toda noite, às 22h, o mensageiro copia o caderno de pedidos do Centro e leva até o cofre da Filial Bairro. A cópia é tão velha quanto a última viagem.',
        'Every night at 10 pm the runner copies Downtown’s order book and carries it to the Neighbourhood branch safe. The copy is as old as the last trip.',
      ),
      system: L(
        'Ativo-passivo com backup periódico em outra região: RPO = intervalo entre cópias (o que entrou depois da última se perde); RTO = detectar + abrir o cofre + restaurar + redirecionar clientes.',
        'Active-passive with periodic backups in another region: RPO = interval between copies (anything after the last one is lost); RTO = detect + open the safe + restore + redirect customers.',
      ),
    },
    {
      id: 'duas-ativas',
      label: L('Duas filiais abertas', 'Both branches open'),
      kitchen: L(
        'As duas filiais atendem o dia todo e cada pedido é ditado por telefone para a outra, que anota no próprio caderno. Os dois cadernos andam juntos.',
        'Both branches serve all day and every order is phoned to the other one, which writes it in its own book. The two books move together.',
      ),
      system: L(
        'Ativo-ativo multi-região: as duas regiões servem tráfego e replicam escritas entre si. RPO ≈ só o que estava "no telefone"; RTO ≈ tempo de o cliente atravessar a rua. Custo: capacidade dobrada e coordenação de escrita.',
        'Active-active multi-region: both regions serve traffic and replicate writes to each other. RPO ≈ only what was "on the phone"; RTO ≈ the time to cross the street. Cost: double capacity and write coordination.',
      ),
    },
  ],
  actions: [{ id: 'flood', icon: '💦', label: L('Cano Estoura na Filial Centro', 'A Pipe Bursts Downtown') }],
  build(w, mode) {
    const s: Shop = shop(w, { room: { x: 1, y: 1, w: 6, d: 6 }, doorX: 4, sign: L('Filial Centro', 'Downtown') });
    s.roomProp.zones = [{ x: 1, y: 1, w: 6, d: 2, floor: 'kitchen' }];
    w.add({ kind: 'ground', x: 7, y: 1, w: 3, d: 6, style: 'grass' });
    w.add({
      kind: 'room',
      x: 10,
      y: 1,
      w: 6,
      d: 6,
      floor: 'checker',
      wall: '#dfe6cf',
      sign: L('Filial Bairro', 'Neighbourhood'),
      windows: [],
      lights: true,
      walls: 'nw',
      zones: [{ x: 10, y: 1, w: 6, d: 2, floor: 'kitchen' }],
    });
    w.add({ kind: 'floorMark', x: 12.5, y: 6.4, w: 1, d: 0.6, style: 'mat' });
    w.add({ kind: 'tree', x: 8, y: 1.6 });
    w.add({ kind: 'bench', x: 7.6, y: 4.2, w: 1.8 });
    w.add({ kind: 'tree', x: 8.2, y: 5.6 });

    const centro = buildBranch(w, 'c', 1, s.door, s.inside);
    const bairro = buildBranch(w, 'b', 10, P(13, s.walk), P(13, 6.6));
    const other = (b: Branch) => (b === centro ? bairro : centro);

    const water = w.add<Prop>({ kind: 'floorMark', x: 1, y: 1, w: 6, d: 6, style: 'tape', color: '#3f7cc4', hidden: true });
    const pipe = w.add<Prop>({ kind: 'emoji', x: 1.4, y: 0.8, w: 1, d: 0.4, z: 1.5, e: '💦', size: 16, hidden: true });
    const puddle = w.add<Prop>({ kind: 'emoji', x: 3.4, y: 4.6, z: 0.05, e: '💧', size: 12, hidden: true });
    const closed = w.add<Prop>({ kind: 'chalk', x: 1.5, y: 7.05, z: 0.85, len: 1.7, h: 0.6, standing: true, title: L('Fechado', 'Closed'), lines: [L('cano estourado', 'burst pipe')], hidden: true });
    const arrow = w.add<Prop>({ kind: 'arrow', x: 8, y: 6.9, z: 1.0, dx: 1, dy: 0, label: L('Filial Bairro', 'Neighbourhood'), hidden: true });
    const welcome = w.add<Prop>({ kind: 'chalk', x: 14.2, y: 7.05, z: 0.85, len: 1.8, h: 0.6, standing: true, title: L('Clientes do Centro', 'Downtown customers'), lines: [L('atendidos aqui', 'served here')], hidden: true });
    const hourglass = w.add<Prop>({ kind: 'hourglass', x: 11, y: 3.2, z: 0.9, p: 0, hidden: true });

    const RUNNER_HOME = P(5.9, 6.5);
    const runner = mode === 'copia-noturna' ? staff(w, 'runner', RUNNER_HOME, 2.8) : null;
    if (runner) runner.data.name = L('Mensageiro', 'Runner');
    const bmgr = mode === 'copia-noturna' ? staff(w, 'manager', P(15.4, 6.4), 2.6) : null;
    if (bmgr) bmgr.data.name = L('Gerente do Bairro', 'Neighbourhood manager');

    // --- the books: Downtown's own order book and the copy kept at the Neighbourhood branch
    let encNo = 105;
    const centroEnc = new Set<number>([101, 102, 103, 104, 105]);
    let bairroCopy = new Set<number>(mode === 'duas-ativas' ? centroEnc : mode === 'copia-noturna' ? [101, 102] : []);
    let copyNo = mode === 'copia-noturna' ? 102 : 0;
    let copyAt = mode === 'copia-noturna' ? L('ontem 22h', 'yesterday 10 pm') : L('—', '—');
    let copyMin = -60;
    // The copy that existed when the pipe burst: the only one that can explain a lost order.
    let floodCopyNo = copyNo;
    let floodCopyAt = copyAt;
    const delivered = new Set<number>();
    // Where each order was written down, so its customer comes back to that branch.
    const encAt = new Map<number, Branch>();
    const returns: { at: number; n: number }[] = [
      { at: 9, n: 101 },
      { at: 15, n: 103 },
      { at: 21, n: 104 },
      { at: 27, n: 102 },
      { at: 33, n: 105 },
    ];
    const phoneQ: { at: number; to: Branch; n?: number }[] = [];

    let served = 0;
    let lost = 0;
    let turned = 0;
    let floodAt = -1;
    let rto = -1;
    let bairroAccept = mode === 'duas-ativas';
    let repairAt = 0;
    let lastTripDay = -1;
    let dayIdx = 0;
    let clockMin = 0;

    const CLOCK0 = 21 * 60 + 40 - 660;
    const clock = () => {
      const total = CLOCK0 + w.t * 20;
      dayIdx = Math.floor(total / 720);
      clockMin = 660 + (total % 720);
      return total;
    };
    const fmt = (m: number) => `${Math.floor(m / 60)}h${String(Math.floor(m % 60)).padStart(2, '0')}`;

    const known = (b: Branch, n: number) => !delivered.has(n) && (b === centro ? centroEnc.has(n) : bairroCopy.has(n));

    const leaveTown = (c: Actor, from: Branch | null) => {
      const side = c.x < 8.5 ? s.left : s.right;
      if (from) c.now(go(from.inside, from.door, side), run(() => (c.gone = true)));
      else c.now(go(P(c.x, s.walk), side), run(() => (c.gone = true)));
    };

    const outsideBairro = () => P(w.between(10.3, 12.2), w.between(7.55, 8.15));

    const arriveAt = (c: Actor, b: Branch) => {
      if (b.down) {
        reroute(c, b);
        return;
      }
      if (b === bairro && c.data.home === 'c' && centro.down && !bairroAccept) {
        c.data.outside = true;
        c.data.waited = 0;
        c.now(go(outsideBairro()));
        return;
      }
      if (b.line.length >= 9) {
        c.think('😩', 2);
        turned++;
        leaveTown(c, null);
        return;
      }
      c.data.at = b.key;
      c.data.waited = 0;
      b.line.join(c);
    };

    const goTo = (c: Actor, b: Branch) => {
      const inCentro = c.x < 7.2 && c.y < 7.2;
      const inBairro = c.x > 9.8 && c.y < 7.2;
      const pts: Vec[] = [];
      if (inCentro && b !== centro) pts.push(centro.inside, centro.door);
      if (inBairro && b !== bairro) pts.push(bairro.inside, bairro.door);
      if (!inCentro && !inBairro && Math.abs(c.y - s.walk) > 0.6) pts.push(P(c.x, s.walk));
      pts.push(b.door);
      c.now(
        go(...pts),
        run(() => {
          if (b.down) {
            reroute(c, b);
            return;
          }
          c.now(go(b.inside), run(() => arriveAt(c, b)));
        }),
      );
    };

    const reroute = (c: Actor, from: Branch) => {
      if (mode === 'sem-copia') {
        c.mood = 'angry';
        c.think('🚫', 2.5);
        turned++;
        if (c.data.kind === 'pickup') {
          lost++;
          w.narrate(
            'lost-enc',
            L(`O cliente da encomenda #${c.data.enc} chegou e encontrou a filial fechada. O caderno com o pedido dele boiou na água.`, `The customer for order #${c.data.enc} arrived to find the branch closed. The book with his order floated away.`),
            L('Sem cópia, a escrita confirmada ao cliente simplesmente deixou de existir: perda de dados permanente.', 'With no copy, a write confirmed to the customer simply ceased to exist: permanent data loss.'),
            'bad',
            8,
          );
        }
        leaveTown(c, null);
        return;
      }
      c.data.home = 'c';
      goTo(c, other(from));
    };

    const record = (b: Branch, n: number) => {
      encAt.set(n, b);
      if (b === centro) centroEnc.add(n);
      else bairroCopy.add(n);
      if (mode === 'duas-ativas') phoneQ.push({ at: w.t + 1.2, to: other(b), n });
    };

    const spawn = () => {
      const toCentro = w.chance(0.55);
      const c = s.customer({ side: toCentro ? (w.chance(0.8) ? 'l' : 'r') : w.chance(0.8) ? 'r' : 'l' });
      c.data.home = toCentro ? 'c' : 'b';
      c.data.kind = toCentro && w.chance(0.4) ? 'encomenda' : 'eat';
      goTo(c, toCentro ? centro : bairro);
    };

    const spawnReturn = (n: number) => {
      const at = encAt.get(n) ?? centro;
      const c = s.customer({ side: at === centro ? 'l' : 'r' });
      c.data.home = at === centro ? 'c' : 'b';
      c.data.kind = 'pickup';
      c.data.enc = n;
      c.hold('ticket', COLORS.orange, `#${n}`);
      goTo(c, at);
    };

    const serveTick = (b: Branch, dt: number) => {
      if (b.down) return;
      b.reg.busy = !!b.cur;
      if (!b.cur) {
        const c = b.line.frontReady();
        if (c) {
          b.cur = c;
          b.left = c.data.kind === 'pickup' ? 1.6 : 1.3;
          b.cashier.pose = c.data.kind === 'pickup' ? 'count' : 'work';
        }
      } else {
        b.left -= dt;
        if (b.left <= 0) {
          const c = b.cur;
          b.cur = null;
          b.cashier.pose = undefined;
          b.line.leave(c);
          if (c.data.kind === 'pickup') {
            const n = c.data.enc as number;
            if (known(b, n)) {
              delivered.add(n);
              b.foodQ.push(c);
              c.now(go(P(w.between(b.bx + 3.4, b.bx + 5.4), w.between(5.0, 5.8))));
              if (b === bairro && centro.down) {
                w.narrate(
                  'copy-found',
                  L(`A encomenda #${n} estava na cópia guardada no Bairro: o cliente do Centro vai receber o lanche dele.`, `Order #${n} was in the copy kept at the Neighbourhood branch: the Downtown customer gets his burger.`),
                  L('Dado recuperado da réplica/backup na outra região: tudo escrito antes do último ponto de cópia sobrevive ao desastre.', 'Data recovered from the replica/backup in the other region: everything written before the last copy point survives the disaster.'),
                  'good',
                  10,
                );
              }
            } else {
              lost++;
              c.mood = 'angry';
              b.cashier.say(L(`Não achei a #${n} no caderno…`, `I can’t find #${n} in the book…`), 2.2);
              c.say(L('Mas eu encomendei hoje!', 'But I ordered it today!'), 2.2);
              c.drop();
              w.narrate(
                'rpo-miss',
                mode === 'copia-noturna'
                  ? L(
                      `A encomenda #${n} foi anotada depois da última viagem do mensageiro antes do cano estourar (cópia até a #${floodCopyNo}, ${floodCopyAt.pt}). Ela não existe no caderno do Bairro.`,
                      `Order #${n} was written after the runner’s last trip before the pipe burst (copy up to #${floodCopyNo}, ${floodCopyAt.en}). It doesn’t exist in the Neighbourhood book.`,
                    )
                  : L(`A encomenda #${n} sumiu: o caderno que tinha esse pedido não existe mais.`, `Order #${n} vanished: the book that held it no longer exists.`),
                L('RPO na prática: tudo o que foi escrito depois do último backup se perde no failover. Backups mais frequentes (ou replicação contínua) reduzem o RPO.', 'RPO in practice: everything written after the last backup is lost on failover. More frequent backups (or continuous replication) shrink the RPO.'),
                'bad',
                8,
              );
              leaveTown(c, b);
            }
          } else if (c.data.kind === 'encomenda') {
            encNo++;
            const n = encNo;
            record(b, n);
            b.orders++;
            c.hold('ticket', COLORS.orange, `#${n}`);
            c.say(L('Volto mais tarde!', 'I’ll be back later!'), 1.6);
            returns.push({ at: w.t + w.between(12, 18), n });
            served++;
            leaveTown(c, b);
          } else {
            b.orders++;
            if (mode === 'duas-ativas') phoneQ.push({ at: w.t + 1.2, to: other(b) });
            b.foodQ.push(c);
            c.now(go(P(w.between(b.bx + 3.4, b.bx + 5.4), w.between(5.0, 5.8))));
          }
          if (mode === 'duas-ativas') {
            const o = other(b);
            o.ringUntil = w.t + 1.2;
            w.narrate(
              'phone',
              L(
                `Pedido anotado no ${b === centro ? 'Centro' : 'Bairro'}: o caixa já ligou para a outra filial, que anotou o mesmo pedido no caderno dela.`,
                `Order written ${b === centro ? 'Downtown' : 'in the Neighbourhood'}: the cashier already phoned the other branch, which wrote the same order in its own book.`,
              ),
              L('Replicação entre regiões ativas: cada escrita é propagada para a outra região (aqui com ~1 s de atraso, ou seja, assíncrona).', 'Replication between active regions: every write is propagated to the other region (here with ~1 s delay, i.e. asynchronous).'),
              'info',
              30,
            );
          }
        }
      }
      for (const c of b.line.members) {
        if (c === b.cur) continue;
        if (patience(w, c, 26, dt) && c.data.waited > 40) {
          b.line.leave(c);
          turned++;
          leaveTown(c, b);
        }
      }
      // kitchen
      if (!b.carrying && b.foodQ.length && b.tray.hidden) {
        b.cooking += dt;
        b.cook.pose = 'work';
        b.grid.patties = [{ c: Math.min(1, b.cooking / 2.4) }];
        if (b.cooking >= 2.4) {
          b.cooking = 0;
          b.grid.patties = [];
          b.carrying = true;
          b.cook.pose = undefined;
          b.cook.hold('burger');
          b.cook.now(
            go(P(b.bx + 4.5, 2.75)),
            wait(0.3, 'hand'),
            run(() => {
              b.cook.drop();
              b.tray.items = ['burger'];
              b.tray.hidden = false;
              const c = b.foodQ.shift();
              if (!c || c.gone) {
                b.tray.hidden = true;
                return;
              }
              c.now(
                go(P(b.bx + 4.5, 4.6)),
                wait(0.35),
                run(() => {
                  b.tray.hidden = true;
                  c.hold('bag');
                  c.mood = c.mood === 'angry' ? 'angry' : 'happy';
                  served++;
                  leaveTown(c, b);
                }),
              );
            }),
            go(P(b.bx + 1.5, 2.3)),
            run(() => (b.carrying = false)),
          );
        }
      } else if (!b.carrying) b.cook.pose = undefined;
    };

    const flood = () => {
      if (centro.down) return;
      centro.down = true;
      floodAt = w.t;
      repairAt = w.t + 28;
      rto = -1;
      s.roomProp.lights = false;
      water.hidden = false;
      pipe.hidden = false;
      puddle.hidden = false;
      closed.hidden = false;
      centro.book.color = '#6d86a0';
      centro.book.label = L('Ensopado', 'Soaked');
      centro.book.lines = 0;
      centro.grid.patties = [];
      centro.grid.hot = false;
      centro.fryer.busy = false;
      centro.fryer.cold = true;
      centro.tray.hidden = true;
      centro.reg.busy = false;
      floodCopyNo = copyNo;
      floodCopyAt = copyAt;
      // Customers still waiting for their food have not collected it yet.
      for (const c of centro.foodQ) if (c.data.kind === 'pickup') delivered.delete(c.data.enc as number);
      const lostBook = [...centroEnc].filter((n) => !delivered.has(n) && !bairroCopy.has(n)).length;
      centroEnc.clear();
      if (mode !== 'sem-copia') arrow.hidden = false;
      const victims = [...centro.line.members, ...centro.foodQ];
      centro.line.members = [];
      centro.foodQ = [];
      centro.cur = null;
      centro.carrying = false;
      centro.cooking = 0;
      for (const c of victims) {
        c.data.kind = c.data.kind === 'pickup' ? 'pickup' : 'eat';
        reroute(c, centro);
      }
      const staffOut = [centro.cashier, centro.cook];
      if (runner && !runner.data.busy) staffOut.push(runner);
      staffOut.forEach((a, k) => {
        a.drop();
        a.pose = 'panic';
        const spot = P(1.6 + k * 0.8, 7.75);
        const warn = a === centro.cashier && mode === 'copia-noturna';
        a.now(
          wait(1.2),
          run(() => (a.pose = undefined)),
          go(P(6.6, a.y), P(6.6, 6.6), P(6.6, s.walk)),
          ...(warn
            ? [
                go(bairro.door, P(14.6, 5.0)),
                run(() => {
                  a.say(L('Estourou um cano no Centro! Abram o cofre!', 'A pipe burst Downtown! Open the safe!'), 2.4);
                  openSafe();
                }),
                wait(1.5, 'talk'),
                go(bairro.door, spot),
              ]
            : [go(spot)]),
          run(() => (a.pose = 'idle')),
        );
      });
      w.narrate(
        'flood',
        L(
          `Estourou um cano na Filial Centro! Água no chão, luz apagada e o caderno de pedidos ensopado: ${lostBook === 0 ? 'por sorte, toda encomenda dele também está anotada no Bairro' : lostBook === 1 ? '1 encomenda de hoje estava só nele' : `${lostBook} encomendas de hoje estavam só nele`}.`,
          `A pipe burst at the Downtown branch! Water on the floor, lights out and the order book soaked: ${lostBook === 0 ? 'luckily, every order in it is also written down at the Neighbourhood branch' : lostBook === 1 ? '1 order from today was only in it' : `${lostBook} orders from today were only in it`}.`,
        ),
        L('Desastre regional: uma região inteira (datacenter, zona) cai de uma vez, com seus discos. Só sobrevive o que estava copiado em outro lugar.', 'Regional disaster: a whole region (datacenter, zone) goes down at once, disks included. Only what was copied elsewhere survives.'),
        'bad',
        2,
      );
      if (mode === 'sem-copia') {
        w.narrate(
          'no-copy',
          L('Não há cópia em lugar nenhum: a Filial Centro fechou as portas e quem chega dá meia-volta. O Bairro não sabe nada das encomendas do Centro.', 'There is no copy anywhere: the Downtown branch closed its doors and anyone arriving turns back. The Neighbourhood branch knows nothing about Downtown’s orders.'),
          L('Sem backup off-site, o RPO é "tudo" e o RTO é o tempo de consertar e recomeçar do zero.', 'With no off-site backup, RPO is "everything" and RTO is the time to repair and start over.'),
          'bad',
          4,
        );
      } else if (mode === 'copia-noturna') {
        w.narrate(
          'redirect',
          L('A placa manda os clientes do Centro para a Filial Bairro, mas lá a cópia ainda está trancada no cofre: eles esperam na calçada.', 'The sign sends Downtown customers to the Neighbourhood branch, but the copy is still locked in its safe there: they wait on the sidewalk.'),
          L('Failover ativo-passivo: o site passivo precisa ser promovido (restaurar o backup, subir serviços) antes de aceitar o tráfego. Esse tempo entra no RTO.', 'Active-passive failover: the passive site must be promoted (restore the backup, start services) before taking traffic. That time counts toward the RTO.'),
          'warn',
          4,
        );
      } else {
        rto = 0;
        w.narrate(
          'active-active',
          L('Os clientes do Centro só atravessaram a praça: o Bairro já estava aberto e o caderno dele tem todas as encomendas que vieram por telefone.', 'Downtown customers just crossed the square: the Neighbourhood branch was already open and its book has every order that came by phone.'),
          L('Ativo-ativo: o tráfego só muda de região (DNS/anycast). RTO ≈ 0 e RPO ≈ apenas escritas ainda não replicadas.', 'Active-active: traffic simply moves to the other region (DNS/anycast). RTO ≈ 0 and RPO ≈ only writes not yet replicated.'),
          'good',
          4,
        );
      }
    };

    const openSafe = () => {
      if (!bmgr || bairroAccept || !centro.down) return;
      bmgr.data.busy = true;
      bmgr.now(
        go(P(15.5, 5.0), P(15.5, 2.6), P(14.9, 2.3)),
        run(() => bmgr.hold('key')),
        wait(1.4, 'work'),
        run(() => {
          bairro.safe.open = true;
          bmgr.hold('book', COLORS.brown);
        }),
        wait(0.6),
        go(P(13.6, 2.6)),
        wait(2.2, 'count'),
        run(() => {
          bairro.safe.open = false;
          bmgr.drop();
        }),
        go(P(15.5, 2.6), P(15.5, 5.0), P(14.8, 6.8)),
        run(() => {
          if (!centro.down) return;
          bairroAccept = true;
          welcome.hidden = false;
          rto = w.t - floodAt;
          bmgr.say(L('Clientes do Centro, podem entrar!', 'Downtown customers, come in!'), 2);
          w.narrate(
            'reopened',
            L(
              `Cofre aberto e caderno de ontem lido: ${Math.round(rto)} s depois do cano estourar, o Bairro começou a atender os clientes do Centro.`,
              `Safe opened and yesterday’s book read: ${Math.round(rto)} s after the pipe burst, the Neighbourhood branch started serving Downtown customers.`,
            ),
            L(`RTO medido: ${Math.round(rto)} s entre a queda e o serviço voltar (detecção + promoção do passivo + restauração). Ensaiar o failover é o único jeito de saber esse número.`, `Measured RTO: ${Math.round(rto)} s between the outage and service returning (detection + promoting the passive site + restore). Rehearsing failover is the only way to know this number.`),
            'good',
            4,
          );
          for (const a of w.actors) {
            if (a.data.outside && !a.gone) {
              a.data.outside = false;
              arriveAt(a, bairro);
            }
          }
          bmgr.data.busy = false;
        }),
        go(P(15.4, 6.4)),
      );
    };

    const repair = () => {
      repairAt = 0;
      centro.down = false;
      if (rto < 0) rto = w.t - floodAt;
      s.roomProp.lights = true;
      water.hidden = true;
      pipe.hidden = true;
      puddle.hidden = true;
      closed.hidden = true;
      arrow.hidden = true;
      welcome.hidden = true;
      hourglass.hidden = true;
      if (mode !== 'duas-ativas') bairroAccept = false;
      centro.grid.hot = true;
      centro.fryer.busy = true;
      centro.fryer.cold = false;
      centro.book.color = COLORS.brown;
      if (mode === 'sem-copia') {
        centro.book.label = L('Novo', 'New');
      } else {
        centro.book.label = L('Caderno', 'Order book');
        for (const n of bairroCopy) centroEnc.add(n);
      }
      const back = [centro.cashier, centro.cook];
      back[0].now(go(P(6.6, s.walk), P(6.6, 2.75), P(3.5, 2.75)));
      back[1].now(go(P(6.6, s.walk), P(6.6, 2.3), P(2.5, 2.3)));
      if (runner && !runner.data.busy) runner.now(go(P(6.6, s.walk), RUNNER_HOME));
      w.narrate(
        'repair',
        mode === 'sem-copia'
          ? L('O encanador consertou o cano e o Centro reabriu com um caderno novo, em branco: as encomendas antigas nunca mais voltam.', 'The plumber fixed the pipe and Downtown reopened with a brand-new, blank book: the old orders are gone for good.')
          : L('O encanador consertou o cano e o Centro reabriu: o caderno foi refeito a partir do que o Bairro guardava.', 'The plumber fixed the pipe and Downtown reopened: its book was rebuilt from what the Neighbourhood branch kept.'),
        mode === 'sem-copia'
          ? L('Recuperação sem dados: o serviço volta, mas o estado anterior ao desastre foi perdido.', 'Recovery without data: the service is back, but the pre-disaster state is lost.')
          : L('Failback: a região original volta e é ressincronizada a partir da região que assumiu, antes de receber tráfego de novo.', 'Failback: the original region comes back and is resynced from the region that took over, before receiving traffic again.'),
        'good',
        4,
      );
    };

    const trip = () => {
      if (!runner) return;
      runner.data.busy = true;
      lastTripDay = dayIdx;
      const snap = new Set(centroEnc);
      const snapNo = encNo;
      const at = L(`${fmt(clockMin)}`, `${fmt(clockMin)}`);
      const atMin = clock();
      runner.now(
        go(P(4.5, 4.4)),
        wait(1.2, 'work'),
        run(() => {
          runner.hold('book', COLORS.brown);
          w.narrate(
            'copy-leave',
            L(`22h: o mensageiro copiou o caderno do Centro (até a encomenda #${snapNo}) e saiu a pé para a Filial Bairro.`, `10 pm: the runner copied Downtown’s book (up to order #${snapNo}) and set off on foot to the Neighbourhood branch.`),
            L('Backup periódico enviado para outra região. Tudo o que for escrito depois deste instante só estará protegido na próxima cópia.', 'A periodic backup shipped to another region. Anything written after this moment is only protected by the next copy.'),
            'info',
            4,
          );
        }),
        go(P(4, 6.6), P(4, s.walk), P(13, s.walk), P(13, 6.6), P(15.5, 5.0), P(15.5, 2.6), P(14.9, 2.3)),
        run(() => (bairro.safe.open = true)),
        wait(1, 'work'),
        run(() => {
          for (const n of snap) bairroCopy.add(n);
          copyNo = snapNo;
          copyAt = at;
          copyMin = atMin;
          bairro.safe.open = false;
          runner.drop();
          w.narrate(
            'copy-stored',
            L(`A cópia (até a #${snapNo}) está trancada no cofre do Bairro.`, `The copy (up to #${snapNo}) is locked in the Neighbourhood safe.`),
            L('Backup off-site armazenado. A idade dessa cópia é o RPO que você tem até a próxima viagem.', 'Off-site backup stored. This copy’s age is the RPO you have until the next trip.'),
            'good',
            4,
          );
        }),
        go(P(15.5, 2.6), P(15.5, 5.0), P(13, 6.6), P(13, s.walk), P(4, s.walk)),
        run(() => {
          if (centro.down) runner.now(go(P(5.0, 7.75)), run(() => (runner.data.busy = false)));
          else runner.now(go(P(4, 6.6), RUNNER_HOME), run(() => (runner.data.busy = false)));
        }),
      );
    };

    w.narrate(
      'intro',
      mode === 'sem-copia'
        ? L('Duas filiais em lados opostos da praça. O Centro guarda seus cadernos só no próprio balcão.', 'Two branches on opposite sides of the square. Downtown keeps its books only on its own counter.')
        : mode === 'copia-noturna'
          ? L('Duas filiais em lados opostos da praça. O cofre do Bairro guarda uma cópia do caderno do Centro, trazida toda noite pelo mensageiro.', 'Two branches on opposite sides of the square. The Neighbourhood safe holds a copy of Downtown’s book, brought every night by the runner.')
          : L('Duas filiais em lados opostos da praça, as duas atendendo. Cada pedido é ditado por telefone para a outra.', 'Two branches on opposite sides of the square, both serving. Every order is phoned to the other one.'),
      L('Cada filial é uma região. A pergunta do DR: quanto dado posso perder (RPO) e quanto tempo posso ficar fora (RTO)?', 'Each branch is a region. The DR question: how much data can I lose (RPO) and how long can I be down (RTO)?'),
    );

    return {
      act(id) {
        if (id === 'flood') flood();
      },
      tick(dt) {
        const total = clock();
        for (let n = w.arrivals(dt, 1.2); n > 0; n--) spawn();
        for (let k = returns.length - 1; k >= 0; k--) {
          if (w.t >= returns[k].at) {
            spawnReturn(returns[k].n);
            returns.splice(k, 1);
          }
        }
        if (runner && !runner.data.busy && !centro.down && clockMin >= 22 * 60 && lastTripDay < dayIdx) trip();
        if (repairAt && w.t >= repairAt) repair();

        // phone line between active branches
        for (let k = phoneQ.length - 1; k >= 0; k--) {
          const m = phoneQ[k];
          if (w.t < m.at) continue;
          phoneQ.splice(k, 1);
          if (m.to.down) continue;
          m.to.orders++;
          if (m.n !== undefined) {
            if (m.to === centro) centroEnc.add(m.n);
            else bairroCopy.add(m.n);
          }
        }
        for (const b of [centro, bairro]) {
          b.phone.ring = w.t < b.ringUntil && !b.down;
          if (b.phone.ring && !b.cur) b.cashier.pose = 'talk';
          else if (!b.cur && b.cashier.pose === 'talk') b.cashier.pose = undefined;
          if (!b.down) b.book.lines = Math.min(12, 2 + Math.floor(b.orders / 2));
          serveTick(b, dt);
        }

        // flooded kitchen
        if (centro.down) {
          pipe.alpha = 0.6 + Math.sin(w.t * 8) * 0.4;
          puddle.alpha = 0.5 + Math.sin(w.t * 3) * 0.3;
          if (w.chance(dt * 4)) w.puff('steam', P(w.between(1.5, 6.5), w.between(1.5, 6.5)), 0.05, 1);
          if (mode === 'copia-noturna' && !bairroAccept) {
            hourglass.hidden = false;
            hourglass.p = Math.min(1, (w.t - floodAt) / 16);
          }
          const waitingOut = w.actors.filter((a) => a.data.outside && !a.gone).length;
          if (waitingOut >= 3) {
            w.narrate(
              'waiting-out',
              L(`${waitingOut} clientes do Centro esperam na calçada do Bairro enquanto a gerente abre o cofre.`, `${waitingOut} Downtown customers wait on the Neighbourhood sidewalk while the manager opens the safe.`),
              L('Durante o RTO o serviço está indisponível para os usuários daquela região, mesmo com outra região de pé.', 'During the RTO the service is unavailable to that region’s users, even with another region up.'),
              'warn',
              12,
            );
          }
          if (bairro.line.length >= 6) {
            w.narrate(
              'overload',
              L(`O Bairro está atendendo as duas freguesias: fila de ${bairro.line.length} pessoas para um caixa só.`, `The Neighbourhood branch is serving both crowds: a line of ${bairro.line.length} for a single register.`),
              L('Capacidade de failover: a região sobrevivente precisa aguentar a carga das duas (N+1). Sem folga, o failover vira lentidão e desistência.', 'Failover capacity: the surviving region must carry both loads (N+1). Without headroom, failover turns into slowness and abandonment.'),
              'warn',
              14,
            );
          }
        }
        for (const a of w.actors) {
          if (!a.data.outside || a.gone) continue;
          a.data.waited = (a.data.waited ?? 0) + dt;
          if (a.data.waited > 30) {
            a.data.outside = false;
            a.mood = 'angry';
            turned++;
            leaveTown(a, null);
          }
        }

        // boards
        const pending = [...centroEnc].filter((n) => !delivered.has(n)).length;
        centro.chalk.title = L('Hoje', 'Today');
        centro.chalk.lines = centro.down ? [{ t: L('Cano estourou!', 'Burst pipe!'), c: '#ff9a7a' }, fmt(clockMin)] : [fmt(clockMin), L(`Encomendas até #${encNo}`, `Orders up to #${encNo}`)];
        if (mode === 'copia-noturna') {
          bairro.chalk.title = L('Cofre: cópia do Centro', 'Safe: Downtown copy');
          bairro.chalk.lines = [L(`até a #${copyNo}`, `up to #${copyNo}`), L(`levada ${copyAt.pt}`, `brought ${copyAt.en}`)];
        } else if (mode === 'duas-ativas') {
          bairro.chalk.title = L('Caderno do Centro', 'Downtown book');
          bairro.chalk.lines = [L('ditado por telefone', 'dictated by phone'), L(`até a #${Math.max(0, ...bairroCopy)}`, `up to #${Math.max(0, ...bairroCopy)}`)];
          centro.chalk.title = L('Hoje · por telefone', 'Today · by phone');
        } else {
          bairro.chalk.title = L('Cofre', 'Safe');
          bairro.chalk.lines = [L('só papéis do Bairro', 'Neighbourhood papers only')];
        }

        const age = mode === 'copia-noturna' ? Math.max(0, total - copyMin) : 0;
        w.stat('clock', L('Relógio', 'Clock'), fmt(clockMin));
        w.stat('served', L('Clientes atendidos', 'Customers served'), served, 'good');
        w.stat('enc', L('Encomendas no caderno do Centro', 'Orders in Downtown’s book'), centro.down ? '💦' : pending);
        w.stat(
          'copy',
          L('Cópia guardada no Bairro', 'Copy kept at Neighbourhood'),
          mode === 'sem-copia' ? '—' : mode === 'duas-ativas' ? `#${Math.max(0, ...bairroCopy)}` : `#${copyNo}`,
          mode === 'sem-copia' ? 'bad' : undefined,
        );
        w.stat(
          'age',
          L('Idade da cópia', 'Age of the copy'),
          mode === 'sem-copia' ? '∞' : mode === 'duas-ativas' ? '≈ 1 s' : `${Math.floor(age / 60)}h${String(Math.floor(age % 60)).padStart(2, '0')}`,
          mode === 'sem-copia' ? 'bad' : mode === 'duas-ativas' ? 'good' : 'warn',
        );
        w.stat('lost', L('Encomendas perdidas', 'Orders lost'), lost, lost ? 'bad' : undefined);
        w.stat('turned', L('Clientes mandados embora', 'Customers turned away'), turned, turned ? 'bad' : undefined);
        w.stat(
          'rto',
          L('Tempo até voltar a atender', 'Time to serve again'),
          floodAt < 0 ? '—' : rto >= 0 ? `${Math.round(rto)} s` : `${Math.round(w.t - floodAt)} s…`,
          rto >= 0 && rto < 3 ? 'good' : 'warn',
        );
        w.stat('bline', L('Fila no Bairro', 'Neighbourhood line'), bairro.line.length, bairro.line.length >= 6 ? 'warn' : undefined);
      },
    };
  },
};

export const TURNO_SCENARIOS: ScenarioDef[] = [planoDeEquipe, cardapioSecreto, cozinhaReserva];
