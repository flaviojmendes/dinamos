import type { Prop, ScenarioDef, Ticket, Vec } from '../engine/types';
import { L, P } from '../engine/types';
import { COLORS, counterRow, GROUP, patience, shop, staff } from '../engine/kit';
import { Actor, go, Line, run, until, wait } from '../engine/world';
import type { Step, World } from '../engine/world';

/** Kids (or helpers) with `data.follow` walk a step behind their parent. */
function followParents(w: World) {
  for (const a of w.actors) {
    const p = a.data.follow as Actor | undefined;
    if (!p) continue;
    if (p.gone) {
      a.gone = true;
      continue;
    }
    const k = (a.data.offset as number | undefined) ?? 1;
    const tx = p.x - 0.35 * k;
    const ty = p.y + 0.3 * k;
    if (Math.hypot(a.x - tx, a.y - ty) > 0.25) a.walkTo(P(tx, ty));
  }
}

const clock = (t: number) => {
  const m = 4 + Math.floor(t / 6);
  return `12:${String(m % 60).padStart(2, '0')}`;
};

// ------------------------------------------------------------------ saga
export const saga: ScenarioDef = {
  id: 'saga',
  group: 'pedidos',
  icon: '🍨',
  title: L('Combo Família em três bancadas', 'Family Combo across three stations'),
  simulators: ['saga'],
  concepts: ['Saga', 'Transação de compensação', 'Orquestração', 'Coreografia', 'Ordem reversa de compensação', 'Consistência eventual'],
  size: { w: 16, h: 11 },
  modes: [
    {
      id: 'orquestrada',
      label: L('Coordenador de prancheta', 'Coordinator with a clipboard'),
      kitchen: L(
        'Cada Combo Família passa por Chapa → Fritadeira → Sorveteira. Um coordenador de prancheta chama uma bancada por vez, leva a bandeja adiante e, se algo falhar, manda desfazer do fim para o começo.',
        'Each Family Combo goes Grill → Fryer → Ice-cream machine. A coordinator with a clipboard calls one station at a time, carries the tray along and, if something fails, orders the undo from last to first.',
      ),
      system: L(
        'Saga orquestrada: um orquestrador central guarda o estado da saga, invoca cada passo (transação local) em sequência e dispara as compensações em ordem reversa quando um passo falha.',
        'Orchestrated saga: a central orchestrator keeps the saga state, invokes each step (a local transaction) in sequence and triggers compensations in reverse order when a step fails.',
      ),
    },
    {
      id: 'coreografada',
      label: L('Cada bancada passa adiante', 'Each station passes it on'),
      kitchen: L(
        'Ninguém coordena: cada bancada reage quando a comanda ou a bandeja chega na sua frente, faz a sua parte e empurra a bandeja para a próxima tocando a campainha. Se a sorveteira falhar, ela toca o sino e cada bancada desfaz a sua parte sozinha.',
        'Nobody coordinates: each station reacts when the slip or the tray arrives in front of it, does its part and pushes the tray to the next one, ringing the bell. If the ice-cream station fails it rings the big bell and each station undoes its own part.',
      ),
      system: L(
        'Saga coreografada: cada serviço escuta eventos e publica o próximo ("hambúrguer pronto", "batata pronta"). A falha vira um evento que cada participante trata com a própria compensação, sem ponto central.',
        'Choreographed saga: each service listens to events and publishes the next one ("burger ready", "fries ready"). A failure becomes an event each participant handles with its own compensation, with no central point.',
      ),
    },
  ],
  actions: [{ id: 'gallon', icon: '🥛', label: L('Galão da sorveteira acabou', 'The ice-cream gallon ran out') }],
  build(w, mode) {
    const orch = mode === 'orquestrada';
    const s = shop(w, { room: { x: 1, y: 1, w: 14, d: 7 }, doorX: 7.5 });
    s.roomProp.zones = [{ x: 1, y: 1, w: 14, d: 2.4, floor: 'kitchen' }];
    counterRow(w, 1, 1, 10, 'x');
    const griddle = w.add<Prop>({ kind: 'griddle', x: 2, y: 1, patties: [] });
    const fryer = w.add<Prop>({ kind: 'fryer', x: 5, y: 1, busy: false });
    const sundae = w.add<Prop>({ kind: 'sundae', x: 8, y: 1, z: 0.9, level: 1 });
    const ST = [
      { x: 2, item: 'burger' as const, t: 2.8, name: L('Chapa', 'Grill'), what: L('um hambúrguer', 'one burger'), role: 'cook' as const },
      { x: 5, item: 'fries' as const, t: 2.2, name: L('Fritadeira', 'Fryer'), what: L('uma batata', 'one fries'), role: 'fryer' as const },
      { x: 8, item: 'shake' as const, t: 1.6, name: L('Sorveteira', 'Ice-cream'), what: L('um milkshake', 'one milkshake'), role: 'barman' as const },
    ];
    ST.forEach((st, i) => w.add({ kind: 'sign', x: st.x - 0.2, y: 1, z: 1.9, len: 1.4, text: L(`${i + 1}. ${st.name.pt}`, `${i + 1}. ${st.name.en}`) }));
    const home = ST.map((st) => P(st.x + 0.5, 2.2));
    const passSpot = (i: number) => P(ST[i].x + 0.5, 2.95);
    const cooks = ST.map((st, i) => staff(w, st.role, home[i]));
    cooks.forEach((c, i) => (c.data.name = L(`Bancada ${i + 1}: ${ST[i].name.pt}`, `Station ${i + 1}: ${ST[i].name.en}`)));
    const storeDoor = w.add<Prop>({ kind: 'door', x: 12.6, y: 1, len: 1, label: L('Depósito', 'Storeroom'), open: false });

    // pass counter with the tray, the bells and the "venda avulsa" warmer
    counterRow(w, 1, 3.4, 11, 'x', 'red');
    const tray = w.add<Prop>({ kind: 'tray', x: 2, y: 3.4, z: 0.92, items: [] as string[], hidden: true, color: '#c8433b' });
    const bells = ST.map((st) => w.add<Prop>({ kind: 'bell', x: st.x + 1, y: 3.4, w: 0.5, d: 0.5, z: 0.9, ring: -9 }));
    const warmer = w.add<Prop>({ kind: 'estufa', x: 10, y: 3.4, w: 2, d: 1, z: 0.9, cols: 2, slots: [null, null, null, null] as ({ fresh: number; color: string; item: string } | null)[] });
    w.add({ kind: 'sign', x: 10.3, y: 3.4, z: 1.75, len: 1.4, text: L('Venda avulsa', 'Sold singly') });
    w.add({ kind: 'sign', x: 7.9, y: 3.4, z: 1.75, len: 1.2, text: L('Retirada', 'Pickup'), color: '#c8433b' });

    // register
    counterRow(w, 13, 3.4, 2, 'x', 'wood');
    const reg = w.add<Prop>({ kind: 'register', x: 13, y: 3.4, z: 0.9 });
    w.add({ kind: 'sign', x: 12.9, y: 3.4, z: 1.75, len: 1.3, text: L('Caixa', 'Register') });
    const cashier = staff(w, 'cashier', P(13.5, 2.95));
    const regLine = new Line([P(13.5, 4.8), P(13.5, 6.4), P(12.4, 7.2)], 0.68);

    // coordinator (orchestrated) or the slip rail at the grill (choreographed)
    const rail = w.add<Prop>({ kind: 'rail', x: orch ? 10.9 : 3.05, y: 1, w: 1.5, z: orch ? 1.95 : 1.5, tickets: [] as Ticket[], max: 5 });
    const peg = orch ? w.add<Prop>({ kind: 'pegboard', x: 10.9, y: 1, z: 1.05, len: 1.5, h: 0.36, pins: [false, false, false, false], cols: 4, hi: [] as number[], pinColor: COLORS.lettuce }) : null;
    if (peg) w.add({ kind: 'sign', x: 10.9, y: 1, z: 1.45, len: 1.5, h: 0.22, text: L('pago · 1 · 2 · 3', 'paid · 1 · 2 · 3'), size: 6, hang: false });
    const mHome = P(11.6, 2.5);
    const manager = orch ? staff(w, 'manager', mHome) : null;
    if (manager) {
      manager.hold('clipboard');
      manager.data.name = L('Coordenador do combo', 'Combo coordinator');
    }
    const mSpot = (i: number) => P(ST[i].x + 1.7, 2.95);

    // salon
    const tables = [P(2, 5.2), P(4.4, 5.2), P(2, 6.7), P(4.4, 6.7)];
    tables.forEach((t, k) => w.add({ kind: 'table', x: t.x, y: t.y, number: k + 1 }));
    const tableSpot = (k: number) => P(tables[k].x + 1.35, tables[k].y + 0.55);
    w.add({ kind: 'plant', x: 14, y: 7 });
    w.add({ kind: 'plant', x: 6.4, y: 7 });
    w.add({ kind: 'lamp', x: 3.2, y: 5.8 });
    const pickupSpot = P(8.5, 4.8);

    interface Fam {
      n: number;
      a: Actor;
      table: number;
      ready?: boolean;
      picking?: boolean;
    }
    const fams: Fam[] = [];
    const queue: Fam[] = [];
    const refunds: { f: Fam; cb: () => void }[] = [];
    let job: Fam | null = null;
    let comp: { f: Fam; left: number; t: number } | null = null;
    let orderNo = 11;
    let delivered = 0;
    let undone = 0;

    const say = (a: Actor, pt: string, en: string, secs = 2.2) => a.say(L(pt, en), secs);

    const spawnFamily = () => {
      const free = tables.findIndex((_, k) => !fams.some((f) => f.table === k));
      if (free < 0) return;
      const a = s.customer();
      const kid = s.customer({ kid: true, side: a.x < 0 ? 'l' : 'r' });
      kid.x = a.x + (a.x < 0 ? -0.5 : 0.5);
      kid.y = a.y;
      kid.data.follow = a;
      const f: Fam = { n: 0, a, table: free };
      a.data.fam = f;
      a.data.kid = kid;
      fams.push(f);
      a.then(go(s.door, s.inside), run(() => regLine.join(a)), until(() => !!a.data.paid));
    };

    const familyLeave = (f: Fam, happy: boolean) => {
      const i = fams.indexOf(f);
      if (i >= 0) fams.splice(i, 1);
      f.a.mood = happy ? 'happy' : 'ok';
      s.out(f.a, [P(f.a.x, 7.4)]);
    };

    const putInWarmer = (item: string) => {
      const slots = warmer.slots as ({ fresh: number; color: string; item: string } | null)[];
      let k = slots.findIndex((x) => !x);
      if (k < 0) {
        k = 0;
        slots.forEach((x, j) => {
          if (x && slots[k] && x.fresh < slots[k]!.fresh) k = j;
        });
      }
      slots[k] = { fresh: 1, color: item === 'burger' ? '#c98a4a' : COLORS.mustard, item };
      warmer.flash = k;
      w.puff('steam', P(10.5 + (k % 2), 3.8), 1.4, 2);
    };

    /** One station prepares its item and lays it on the tray. */
    const work = (i: number, f: Fam, done: (ok: boolean) => void) => {
      const c = cooks[i];
      const st = ST[i];
      if (i === 2) {
        if ((sundae.level as number) < 0.2) {
          c.now(
            go(home[i]),
            wait(0.8, 'work'),
            run(() => {
              c.pose = 'panic';
              say(c, 'O galão acabou! Não sai milkshake!', 'The gallon is empty! No milkshake!', 2.6);
              w.puff('drop', P(8.5, 1.8), 1.3, 4);
            }),
            wait(1.4),
            run(() => {
              c.pose = undefined;
              done(false);
            }),
          );
          return;
        }
        sundae.level = Math.max(0, (sundae.level as number) - 0.34);
      }
      c.now(
        go(home[i]),
        run(() => (c.data.cooking = 0.001)),
        wait(st.t, 'work'),
        run(() => {
          c.data.cooking = 0;
          c.hold(st.item);
        }),
        go(passSpot(i)),
        run(() => {
          c.drop();
          (tray.items as string[]).push(st.item);
          done(true);
        }),
        wait(0.3, 'work'),
        go(home[i]),
      );
      void f;
    };

    /** Compensation of one station: the ready item goes to the "sold singly" warmer. */
    const toWarmer = (i: number, cb: () => void) => {
      const c = cooks[i];
      const item = ST[i].item;
      c.now(
        go(P(8.5 + (i === 0 ? -0.3 : 0.3), 2.95)),
        run(() => {
          const items = tray.items as string[];
          const k = items.indexOf(item);
          if (k >= 0) items.splice(k, 1);
          c.hold(item);
        }),
        go(P(i === 0 ? 10.5 : 11.5, 2.95)),
        wait(0.5, 'work'),
        run(() => {
          c.drop();
          putInWarmer(item);
          w.inc('moved', L('Itens levados à venda avulsa', 'Items moved to single sale'), 1);
        }),
        go(home[i]),
        run(cb),
      );
    };

    const doRefund = (r: { f: Fam; cb: () => void }) => {
      const f = r.f;
      const spot = tableSpot(f.table);
      cashier.data.busy = true;
      cashier.now(
        run(() => cashier.hold('coins')),
        go(P(12.5, 2.95), P(12.5, 4.9), P(spot.x + 0.6, spot.y + 0.2)),
        run(() => {
          cashier.face(f.a);
          say(cashier, `Família ${f.n}, o valor do combo de volta. Desculpem!`, `Family ${f.n}, here is the combo money back. Sorry!`, 2.4);
          w.puff('coin', P(f.a.x, f.a.y), 1.2, 5);
          w.inc('refund', L('Pagamentos devolvidos', 'Payments refunded'), 1, 'warn');
          w.narrate(
            'refund',
            L(`O caixa foi até a mesa ${f.table + 1} e devolveu o valor do combo à família ${f.n}. O dinheiro voltou, mas a cobrança continua anotada, seguida do estorno.`, `The cashier walked to table ${f.table + 1} and gave family ${f.n} their combo money back. The money is back, but the charge stays recorded, followed by the refund.`),
            L('Compensação do primeiro passo (pagamento) concluída: o sistema volta a um estado consistente, ainda que não idêntico ao inicial — o histórico guarda a cobrança e o estorno.', 'Compensation of the first step (payment) done: the system is consistent again, though not identical to the start — history keeps both the charge and the refund.'),
            'good',
            8,
          );
        }),
        wait(1.4, 'hand'),
        run(() => {
          cashier.drop();
          f.a.say(L('Tudo bem, voltamos outro dia!', 'No problem, we’ll come back!'), 2);
          familyLeave(f, false);
          r.cb();
        }),
        go(P(12.5, 4.9), P(12.5, 2.95), P(13.5, 2.95)),
        run(() => (cashier.data.busy = false)),
      );
    };

    const endJob = () => {
      job = null;
      comp = null;
      tray.items = [];
      tray.hidden = true;
      tray.x = ST[0].x;
      tray.stage = 0;
      if (peg) {
        peg.pins = [false, false, false, false];
        peg.hi = [];
      }
    };

    const failBeat = (f: Fam) => {
      undone++;
      w.narrate(
        'fail',
        L(`O galão da sorveteira acabou no 3º passo do combo ${f.n}, com o hambúrguer e a batata já prontos na bandeja e o combo já pago.`, `The ice-cream gallon ran out at step 3 of combo ${f.n}, with the burger and fries already on the tray and the combo already paid.`),
        L('Um passo falhou depois que os anteriores já confirmaram suas transações locais. Não existe “desfazer tudo” global: a saga precisa executar compensações.', 'A step failed after the earlier ones already committed their local transactions. There is no global “undo everything”: the saga must run compensations.'),
        'bad',
        4,
      );
      w.narrate(
        'not-uncook',
        L('Ninguém “descozinha” um hambúrguer: a comida pronta vai para a Estufa de Venda Avulsa e o dinheiro volta para a família. São ações novas, não uma borracha.', 'Nobody “un-cooks” a burger: the ready food goes to the Sold-Singly warmer and the money goes back to the family. These are new actions, not an eraser.'),
        L('Compensação ≠ rollback: é uma nova ação de negócio, semanticamente inversa (reaproveitar estoque, estornar pagamento), registrada como fato novo.', 'Compensation ≠ rollback: it is a new business action, semantically inverse (reuse stock, refund payment), recorded as a new fact.'),
        'info',
        4,
      );
    };

    // ---------------------------------------------------------- orchestrated
    let reply: boolean | null = null;
    const pin = (k: number, on: boolean) => {
      if (!peg) return;
      const pins = [...(peg.pins as boolean[])];
      pins[k] = on;
      peg.pins = pins;
    };
    const callStation = (f: Fam, i: number) => {
      const m = manager!;
      const steps: Step[] = [];
      if (i > 0) {
        steps.push(
          go(passSpot(i - 1)),
          run(() => {
            tray.hidden = true;
            m.hold('tray');
          }),
          go(passSpot(i)),
          run(() => {
            tray.x = ST[i].x;
            tray.hidden = false;
            m.hold('clipboard');
          }),
        );
      }
      steps.push(
        go(mSpot(i)),
        run(() => {
          m.face(cooks[i]);
          m.pose = 'point';
          m.say(L(`${ST[i].name.pt}: ${ST[i].what.pt} do combo ${f.n}!`, `${ST[i].name.en}: ${ST[i].what.en} for combo ${f.n}!`), 2);
          reply = null;
          if (i === 0) {
            w.narrate(
              'orch-call',
              L(`O coordenador leu a prancheta e chamou a chapa: “um hambúrguer do combo ${f.n}”. Ele só segue quando ouvir “pronto”.`, `The coordinator read the clipboard and called the grill: “one burger for combo ${f.n}”. He only moves on after hearing “ready”.`),
              L('O orquestrador envia um comando a cada participante e espera a resposta antes do próximo passo; o estado da saga (quais passos já confirmaram) fica com ele.', 'The orchestrator sends a command to each participant and waits for the reply before the next step; the saga state (which steps committed) lives with it.'),
              'info',
              14,
            );
          }
          work(i, f, (ok) => (reply = ok));
        }),
        until(() => reply !== null),
        run(() => {
          m.pose = undefined;
          if (reply) {
            pin(i + 1, true);
            if (i === 1) {
              w.narrate(
                'orch-carry',
                L('Hambúrguer e batata na bandeja. O coordenador carrega a bandeja até a sorveteira e risca mais um passo na prancheta.', 'Burger and fries on the tray. The coordinator carries the tray to the ice-cream station and ticks another step on his clipboard.'),
                L('Cada passo concluído é uma transação local já confirmada. O orquestrador registra o progresso para saber o que compensar se algo falhar.', 'Each finished step is an already-committed local transaction. The orchestrator records progress so it knows what to compensate if something fails.'),
                'info',
                16,
              );
            }
            if (i < 2) callStation(f, i + 1);
            else finishOrch(f);
          } else compensateOrch(f);
        }),
      );
      m.then(...steps);
    };
    const finishOrch = (f: Fam) => {
      const m = manager!;
      m.then(
        run(() => {
          bells[2].ring = w.t;
          say(m, `Combo ${f.n} completo! Família ${f.n}, pode retirar.`, `Combo ${f.n} complete! Family ${f.n}, come and get it.`);
          f.ready = true;
        }),
        go(mHome),
      );
    };
    const compensateOrch = (f: Fam) => {
      const m = manager!;
      if (peg) peg.hi = [3];
      failBeat(f);
      m.then(
        run(() => say(m, `Combo ${f.n} não fecha. Desfazendo do fim para o começo!`, `Combo ${f.n} can’t close. Undoing from last to first!`, 2.4)),
        wait(1.2, 'talk'),
        go(mSpot(1)),
        run(() => {
          m.pose = 'point';
          say(m, 'Fritadeira: batata pronta para a venda avulsa!', 'Fryer: ready fries go to single sale!');
          w.narrate(
            'orch-reverse',
            L('O coordenador lê a prancheta de trás para frente: primeiro a batata, depois o hambúrguer e, por último, o pagamento.', 'The coordinator reads the clipboard backwards: first the fries, then the burger and, last, the payment.'),
            L('O orquestrador dispara as compensações em ordem reversa dos passos confirmados e aguarda a confirmação de cada uma — compensações também precisam poder ser repetidas com segurança.', 'The orchestrator fires compensations in reverse order of the committed steps and waits for each confirmation — compensations must also be safely repeatable.'),
            'warn',
            10,
          );
          reply = null;
          toWarmer(1, () => (reply = true));
        }),
        until(() => reply !== null),
        run(() => {
          pin(2, false);
          m.pose = undefined;
        }),
        go(mSpot(0)),
        run(() => {
          m.pose = 'point';
          say(m, 'Chapa: hambúrguer pronto para a venda avulsa!', 'Grill: the ready burger goes to single sale!');
          reply = null;
          toWarmer(0, () => (reply = true));
        }),
        until(() => reply !== null),
        run(() => {
          pin(1, false);
          m.pose = undefined;
        }),
        go(P(12.5, 2.6)),
        run(() => {
          m.face(cashier);
          say(m, `Caixa: devolva o pagamento da família ${f.n}!`, `Register: refund family ${f.n}!`);
          reply = null;
          refunds.push({ f, cb: () => (reply = true) });
        }),
        until(() => reply !== null),
        run(() => {
          pin(0, false);
          endJob();
        }),
        go(mHome),
      );
    };

    // ---------------------------------------------------------- choreographed
    const slideTo = (k: number) => {
      tray.slide = { from: tray.x as number, to: ST[k].x, t: 0, k };
      bells[k].ring = w.t;
      say(cooks[k - 1], k === 1 ? 'Vai, fritadeira!' : 'Vai, sorveteira!', k === 1 ? 'Your turn, fryer!' : 'Your turn, ice-cream!', 1.4);
      w.narrate(
        'choreo-pass',
        L(`A ${ST[k - 1].name.pt.toLowerCase()} terminou a sua parte, empurrou a bandeja pelo balcão e tocou a campainha da ${ST[k].name.pt.toLowerCase()}. Ninguém mandou: ela reagiu à bandeja.`, `The ${ST[k - 1].name.en.toLowerCase()} finished its part, slid the tray along the counter and rang the ${ST[k].name.en.toLowerCase()} bell. Nobody ordered it: it reacted to the tray.`),
        L('Na coreografia, cada passo é disparado por um evento publicado pelo anterior (“hambúrguer pronto”). O fluxo existe só como soma das reações de cada serviço.', 'In choreography each step is triggered by an event published by the previous one (“burger ready”). The flow exists only as the sum of each service’s reactions.'),
        'info',
        14,
      );
    };
    const choreoFail = (f: Fam) => {
      comp = { f, left: 3, t: w.t };
      failBeat(f);
      say(cooks[2], `Galão acabou! Combo ${f.n} cancelado!`, `Gallon’s out! Combo ${f.n} cancelled!`, 2.4);
      const done = () => {
        if (!comp) return;
        comp.left--;
        if (comp.left <= 0) endJob();
      };
      cooks[1].now(
        wait(0.5),
        run(() => {
          say(cooks[1], 'Ouvi o sino! Minha batata vai para a venda avulsa.', 'Heard the bell! My fries go to single sale.');
          toWarmer(1, done);
        }),
      );
      cooks[0].now(
        wait(0.9),
        run(() => {
          say(cooks[0], 'Meu hambúrguer também!', 'My burger too!');
          toWarmer(0, done);
        }),
      );
      cashier.say(L('Ouvi o sino! Vou devolver o dinheiro.', 'Heard the bell! I’ll refund them.'), 2);
      refunds.push({ f, cb: done });
      w.narrate(
        'choreo-comp',
        L('O sino da sorveteira tocou. Fritadeira, chapa e caixa ouviram e cada um desfez a própria parte ao mesmo tempo — ninguém tem a lista completa do que já foi desfeito.', 'The ice-cream bell rang. Fryer, grill and register heard it and each undid its own part at the same time — nobody holds the full list of what has been undone.'),
        L('Na coreografia, o evento de falha é publicado e cada participante executa a sua compensação. Sem orquestrador, é difícil enxergar o estado global da saga e depurar falhas parciais.', 'In choreography the failure event is published and each participant runs its own compensation. Without an orchestrator the saga’s global state is hard to see and partial failures are hard to debug.'),
        'warn',
        4,
      );
    };
    const choreoTick = () => {
      if (!job || comp || tray.slide) return;
      const f = job;
      const stg = tray.stage as number;
      if (stg === 0 && !cooks[0].busy) {
        tray.stage = 0.5;
        (rail.tickets as Ticket[]).shift();
        say(cooks[0], `Comanda do combo ${f.n} no trilho! Hambúrguer na chapa.`, `Combo ${f.n} slip on the rail! Burger on the grill.`);
        work(0, f, () => slideTo(1));
      } else if (stg === 1 && !cooks[1].busy) {
        tray.stage = 1.5;
        work(1, f, () => slideTo(2));
      } else if (stg === 2 && !cooks[2].busy) {
        tray.stage = 2.5;
        work(2, f, (ok) => {
          if (ok) {
            bells[2].ring = w.t;
            say(cooks[2], `Combo ${f.n} completo! Pode retirar!`, `Combo ${f.n} complete! Come and get it!`);
            f.ready = true;
          } else choreoFail(f);
        });
      }
    };

    const startJob = (f: Fam) => {
      job = f;
      tray.items = [];
      tray.x = ST[0].x;
      tray.hidden = false;
      tray.stage = 0;
      if (orch) {
        const m = manager!;
        m.then(
          go(mHome),
          run(() => {
            (rail.tickets as Ticket[]).shift();
            m.hold('clipboard');
            pin(0, true);
            say(m, `Combo ${f.n}: chapa, fritadeira, sorveteira. Nessa ordem!`, `Combo ${f.n}: grill, fryer, ice-cream. In that order!`);
          }),
          wait(0.8, 'talk'),
          run(() => callStation(f, 0)),
        );
      }
    };

    w.narrate(
      'intro',
      orch
        ? L('Cada Combo Família tem três passos: chapa, fritadeira e sorveteira. O coordenador, de prancheta na mão, chama uma bancada de cada vez.', 'Each Family Combo has three steps: grill, fryer and ice-cream. The coordinator, clipboard in hand, calls one station at a time.')
        : L('Cada Combo Família tem três passos: chapa, fritadeira e sorveteira. Aqui não há coordenador: a bandeja corre pelo balcão e cada bancada reage quando ela chega.', 'Each Family Combo has three steps: grill, fryer and ice-cream. There is no coordinator here: the tray runs along the counter and each station reacts when it arrives.'),
      orch
        ? L('Saga orquestrada: sequência de transações locais conduzida por um orquestrador central.', 'Orchestrated saga: a sequence of local transactions driven by a central orchestrator.')
        : L('Saga coreografada: sequência de transações locais encadeadas por eventos, sem coordenador central.', 'Choreographed saga: a sequence of local transactions chained by events, with no central coordinator.'),
    );

    return {
      act(id) {
        if (id === 'gallon') {
          sundae.level = 0;
          w.puff('drop', P(8.5, 1.8), 1.3, 5);
          cooks[2].think('😱', 2.5);
          w.narrate(
            'gallon',
            L('A sorveteira raspou o fundo: o galão acabou. O próximo combo que chegar ao 3º passo não vai fechar.', 'The ice-cream station scraped the bottom: the gallon is out. The next combo to reach step 3 won’t close.'),
            L('Falha injetada no último participante: os passos 1 e 2 vão confirmar e o passo 3 vai falhar, forçando as compensações.', 'Fault injected at the last participant: steps 1 and 2 will commit and step 3 will fail, forcing compensations.'),
            'warn',
            2,
          );
        }
      },
      tick(dt) {
        for (let n = w.arrivals(dt, 0.5); n > 0; n--) {
          const hasSingles = (warmer.slots as unknown[]).some((x) => x);
          if (hasSingles && w.chance(0.5)) {
            const c = s.customer();
            c.then(
              go(s.door, s.inside, P(11, 4.8)),
              run(() => {
                const slots = warmer.slots as ({ fresh: number; color: string; item: string } | null)[];
                const k = slots.findIndex((x) => x);
                if (k < 0) {
                  c.think('🤷', 1.5);
                } else {
                  const it = slots[k]!;
                  slots[k] = null;
                  c.hold(it.item === 'burger' ? 'burger' : 'fries');
                  c.say(L(it.item === 'burger' ? 'Um hambúrguer avulso, por favor!' : 'Uma batata avulsa, por favor!', it.item === 'burger' ? 'One burger on its own, please!' : 'One fries on its own, please!'), 1.8);
                  w.puff('coin', P(11, 4.4), 1.1, 2);
                  c.mood = 'happy';
                  w.inc('sold', L('Vendidos avulsos (reaproveitados)', 'Sold singly (reused)'), 1, 'good');
                  w.narrate(
                    'reuse',
                    L('Um cliente de passagem comprou da Estufa de Venda Avulsa: o lanche do combo desfeito não foi para o lixo.', 'A walk-in customer bought from the Sold-Singly warmer: the food from the undone combo didn’t go to waste.'),
                    L('Compensações bem desenhadas preservam valor: o efeito do passo é revertido no negócio (estoque reaproveitado), não apagado da história.', 'Well-designed compensations preserve value: the step’s effect is reversed in business terms (stock reused), not erased from history.'),
                    'good',
                    14,
                  );
                }
              }),
              wait(0.8),
              run(() => s.out(c)),
            );
          } else if (fams.length < 4) spawnFamily();
        }
        followParents(w);

        // register: refunds first, then the next family in line
        reg.busy = !!cashier.data.busy;
        if (!cashier.data.busy) {
          const r = refunds.shift();
          if (r) doRefund(r);
          else {
            const c = regLine.frontReady();
            if (c) {
              cashier.data.busy = true;
              c.pose = 'count';
              cashier.now(
                wait(1.8, 'work'),
                run(() => {
                  const f = c.data.fam as Fam;
                  f.n = ++orderNo;
                  regLine.leave(c);
                  c.pose = undefined;
                  c.data.paid = true;
                  c.badge = GROUP[f.n % GROUP.length];
                  const kid = c.data.kid as Actor | undefined;
                  if (kid) kid.badge = c.badge;
                  c.data.name = L(`Família ${f.n}`, `Family ${f.n}`);
                  w.puff('coin', P(13.5, 3.9), 1.1, 3);
                  queue.push(f);
                  (rail.tickets as Ticket[]).push({ n: f.n, color: c.badge });
                  if (orch) say(cashier, `Combo Família nº ${f.n}, pago! Comanda para o coordenador.`, `Family Combo #${f.n}, paid! Slip to the coordinator.`);
                  else {
                    bells[0].ring = w.t;
                    say(cashier, `Combo Família nº ${f.n}, pago! Comanda no trilho da chapa.`, `Family Combo #${f.n}, paid! Slip on the grill rail.`);
                  }
                  w.narrate(
                    'paid',
                    L(`O caixa cobrou o combo da família ${f.n} antes de qualquer coisa ser preparada. A cobrança já aconteceu de verdade.`, `The cashier charged family ${f.n} for the combo before anything was cooked. The charge really happened.`),
                    L('Passo 0, transação local já confirmada. Não há trava global sobre as bancadas: se um passo adiante falhar, este precisará de uma compensação (estorno).', 'Step 0, a local transaction already committed. There is no global lock across stations: if a later step fails, this one will need a compensation (refund).'),
                    'info',
                    20,
                  );
                  const spot = tableSpot(f.table);
                  c.then(go(P(c.x, 5.4), spot), run(() => c.face(P(tables[f.table].x + 0.5, tables[f.table].y + 0.5))));
                  cashier.data.busy = false;
                }),
              );
            }
          }
        }

        // kitchen
        if (!job && !comp && queue.length && (!manager || !manager.busy)) startJob(queue.shift()!);
        if (!orch) choreoTick();
        if (tray.slide) {
          const sl = tray.slide as { from: number; to: number; t: number; k: number };
          sl.t += dt / 0.9;
          tray.x = sl.from + (sl.to - sl.from) * Math.min(1, sl.t);
          if (sl.t >= 1) {
            tray.stage = sl.k;
            tray.slide = null;
          }
        }
        if (comp && w.t - comp.t < 2.4 && (w.t * 2.5) % 1 < 0.12) bells[2].ring = w.t;

        // pickup
        for (const f of fams) {
          if (!f.ready || f.picking) continue;
          f.picking = true;
          const a = f.a;
          a.now(
            go(P(a.x, 5.4), pickupSpot),
            run(() => {
              tray.hidden = true;
              a.hold('tray');
              delivered++;
              a.mood = 'happy';
              w.narrate(
                'done',
                L(`Combo ${f.n} completo: hambúrguer, batata e milkshake na bandeja. A família ${f.n} veio buscar.`, `Combo ${f.n} complete: burger, fries and milkshake on the tray. Family ${f.n} came to pick it up.`),
                L('Todos os passos confirmaram: a saga terminou com sucesso sem nenhuma trava distribuída segurando as três bancadas ao mesmo tempo.', 'Every step committed: the saga finished successfully without any distributed lock holding the three stations at once.'),
                'good',
                18,
              );
              endJob();
            }),
            go(P(8.5, 5.4), tableSpot(f.table)),
            wait(4, 'eat'),
            run(() => familyLeave(f, true)),
          );
        }

        // stations' small animations
        const g = cooks[0].data.cooking as number;
        if (g > 0) {
          cooks[0].data.cooking = g + dt;
          griddle.patties = [{ c: Math.min(1.1, (g / ST[0].t) * 0.9) }];
          if (w.chance(dt * 3)) w.puff('steam', P(2.5, 1.5), 1.1, 1);
        } else griddle.patties = [];
        const fr = cooks[1].data.cooking as number;
        fryer.busy = fr > 0;
        if (fr > 0) cooks[1].data.cooking = fr + dt;
        for (const sl of warmer.slots as ({ fresh: number } | null)[]) if (sl) sl.fresh = Math.max(0.05, sl.fresh - dt / 90);

        // a fresh gallon arrives from the storeroom now and then
        w.every('gallon', 32, () => {
          if ((sundae.level as number) > 0.9 || w.count('stock')) return;
          const st = staff(w, 'stock', P(13.1, 1.5), 2.2);
          st.hold('box', '#f4f1ea');
          storeDoor.open = true;
          st.then(
            go(P(13.1, 2.4), P(9.4, 2.4)),
            run(() => {
              storeDoor.open = false;
              sundae.level = 1;
              st.drop();
              say(st, 'Galão novo na sorveteira!', 'New gallon at the ice-cream machine!', 1.8);
              w.narrate(
                'refill',
                L('Chegou um galão novo do depósito: a sorveteira volta a fechar combos.', 'A new gallon came from the storeroom: the ice-cream station can close combos again.'),
                L('Recurso restaurado: novas sagas conseguem completar o 3º passo. As que já foram compensadas não voltam — o cliente precisaria fazer um pedido novo.', 'Resource restored: new sagas can complete step 3. Those already compensated don’t come back — the customer would need a new order.'),
                'info',
                20,
              );
            }),
            wait(0.6, 'work'),
            run(() => (storeDoor.open = true)),
            go(P(13.1, 2.4), P(13.1, 1.3)),
            run(() => {
              storeDoor.open = false;
              st.gone = true;
            }),
          );
        });

        const lvl = sundae.level as number;
        w.stat('delivered', L('Combos entregues', 'Combos delivered'), delivered, 'good');
        w.stat('undone', L('Combos desfeitos', 'Combos undone'), undone, undone ? 'warn' : undefined);
        w.stat('gallon', L('Galão da sorveteira', 'Ice-cream gallon'), `${Math.round(lvl * 100)}%`, lvl < 0.2 ? 'bad' : lvl < 0.5 ? 'warn' : 'good');
        w.stat('waiting', L('Combos na fila', 'Combos queued'), queue.length + (job ? 1 : 0));
      },
    };
  },
};

// ------------------------------------------------------------------ two-phase commit
export const panoBranco: ScenarioDef = {
  id: 'pano-branco',
  group: 'pedidos',
  icon: '🧺',
  title: L('O pano branco da mesa grande', 'The big table’s white cloth'),
  simulators: ['two-phase-commit'],
  concepts: ['Two-Phase Commit (2PC)', 'Fase de preparação / voto', 'Commit / Abort', 'Travas durante a votação', 'Bloqueio por falha do coordenador'],
  size: { w: 16, h: 10 },
  modes: [
    {
      id: 'pano',
      label: L('Pano branco nas três bancadas', 'White cloth on three stations'),
      kitchen: L(
        'Uma mesa grande pede 2 pães, 2 hambúrgueres e 2 milkshakes — ou sai tudo, ou nada. O gerente manda Padeiro, Chapeiro e Barman cobrirem os últimos itens com um pano branco; enquanto o pano está lá, a fila normal daquela bancada para. Só quando os três confirmam o preparo começa; se um não tiver, todos tiram o pano.',
        'A big table orders 2 breads, 2 burgers and 2 milkshakes — all or nothing. The manager has Baker, Grill cook and Barman cover their last items with a white cloth; while the cloth is on, that station’s normal line stops. Only when all three confirm does cooking start; if one can’t, everyone removes the cloth.',
      ),
      system: L(
        'Two-Phase Commit: na fase 1 (prepare) o coordenador pede que cada participante reserve e trave os recursos e vote; na fase 2 envia commit (todos sim) ou abort (algum não). Travas ficam presas durante a votação e, se o coordenador cair, os participantes que votaram sim ficam bloqueados.',
        'Two-Phase Commit: in phase 1 (prepare) the coordinator asks each participant to reserve and lock resources and vote; in phase 2 it sends commit (all yes) or abort (any no). Locks are held through the vote and, if the coordinator crashes, participants that voted yes are blocked.',
      ),
    },
  ],
  actions: [
    { id: 'short', icon: '🍹', label: L('Barman sem o último item', 'Barman out of the last item') },
    { id: 'away', icon: '🚪', label: L('Gerente sai no meio da votação', 'Manager walks out mid-vote') },
  ],
  build(w) {
    const s = shop(w, { room: { x: 1, y: 1, w: 14, d: 6 }, doorX: 7, windows: [] });
    s.roomProp.zones = [{ x: 1, y: 1, w: 9.6, d: 2, floor: 'kitchen' }];
    const KIND = ['bread', 'burger', 'shake'] as const;
    const COLOR = ['#d6a05a', '#7c4a2c', '#f5b8c9'];
    const NAME = [L('Padeiro', 'Baker'), L('Chapeiro', 'Grill cook'), L('Barman', 'Barman')];
    const ROLE = ['baker', 'cook', 'barman'] as const;
    type Vote = 'wait' | 'yes' | 'no' | null;
    interface Station {
      i: number;
      x0: number;
      clerk: Actor;
      shelf: Prop;
      line: Line;
      busy: boolean;
      vote: Vote;
      heard: boolean;
      locked: boolean;
      todo: 'prepare' | 'commit' | 'abort' | null;
      short: number;
    }
    const oven = w.add<Prop>({ kind: 'oven', x: 2, y: 1, loaves: 3 });
    const griddle = w.add<Prop>({ kind: 'griddle', x: 5, y: 1, patties: [{ c: 0.4 }] });
    w.add({ kind: 'bar', x: 8, y: 1, w: 1, d: 1, h: 0.9 });
    void oven;
    void griddle;
    const st: Station[] = [2, 5, 8].map((x0, i) => {
      const shelf = w.add<Prop>({ kind: 'shelf', x: x0 + 1, y: 1, w: 1, d: 1, levels: 2, items: Array.from({ length: 4 }, () => ({ color: COLOR[i], covered: false, gone: false })) });
      w.add({ kind: 'sign', x: x0 - 0.1, y: 1, z: 1.85, len: 2.2, text: NAME[i] });
      counterRow(w, x0, 3, 2, 'x', 'red');
      const clerk = staff(w, ROLE[i], P(x0 + 1, 2.55));
      clerk.data.name = NAME[i];
      const line = new Line([P(x0 + 1, 4.4), P(x0 + 1, 6.6)], 0.72);
      return { i, x0, clerk, shelf, line, busy: false, vote: null, heard: false, locked: false, todo: null, short: 0 };
    });
    const serveSpot = (x: Station) => P(x.x0 + 1, 2.55);
    const shelfSpot = (x: Station) => P(x.x0 + 1.5, 2.05);
    const items = (x: Station) => x.shelf.items as { color: string; covered: boolean; gone: boolean }[];
    const free = (x: Station) => items(x).filter((it) => !it.gone && !it.covered);

    // big table, manager post, the manager's chalkboard and office
    const tabs = [11.4, 12.5, 13.6].map((x) => w.add<Prop>({ kind: 'table', x, y: 4.6, cloth: true, items: [] as string[] }));
    const seats = [P(11.9, 5.8), P(13.0, 5.8), P(14.1, 5.8), P(11.0, 4.7), P(14.6, 4.9)];
    const board = w.add<Prop>({ kind: 'chalk', x: 10.7, y: 1, z: 1.0, len: 2.8, h: 1.3, title: L('Mesa grande: 2 de cada', 'Big table: 2 of each'), lines: [] });
    const office = w.add<Prop>({ kind: 'door', x: 13.9, y: 1, len: 1, label: L('Escritório', 'Office'), open: false });
    const post = P(10.6, 3.6);
    const mgr = staff(w, 'manager', post);
    mgr.hold('clipboard');
    mgr.data.name = L('Gerente', 'Manager');
    w.add({ kind: 'plant', x: 14.2, y: 6 });
    w.add({ kind: 'lamp', x: 12.5, y: 5 });

    interface Group {
      members: Actor[];
      phase: 'arrive' | 'order' | 'prepare' | 'commit' | 'abort' | 'eat' | 'gone';
      delivered: number;
      t: number;
    }
    let group: Group | null = null;
    let nextGroup = 5;
    let leaveMid = false;
    let away = 0;
    let served = 0;
    let cancelled = 0;
    let gaveUp = 0;
    let normal = 0;

    const voteText = (v: Vote, heard: boolean) => (!heard || v === 'wait' ? L('…', '…') : v === 'yes' ? L('coberto ✓', 'covered ✓') : v === 'no' ? L('não tem ✗', 'can’t ✗') : L('—', '—'));
    const drawBoard = (decision?: L) => {
      const lines: { t: L; c?: string }[] = st.map((x) => {
        const v = voteText(x.vote, x.heard);
        return { t: L(`${NAME[x.i].pt}: ${v.pt}`, `${NAME[x.i].en}: ${v.en}`), c: x.heard && x.vote === 'no' ? '#ff9a7a' : x.heard && x.vote === 'yes' ? '#b8f0a8' : undefined };
      });
      if (decision) lines.push({ t: decision, c: '#f6e7a8' });
      board.lines = lines;
    };

    const spawnGroup = () => {
      const members: Actor[] = [];
      for (let k = 0; k < 5; k++) {
        const c = s.customer({ shirt: COLORS.purple, side: 'r' });
        c.x += k * 0.4;
        c.badge = COLORS.mustard;
        c.data.name = L('Mesa grande', 'Big table');
        c.then(go(s.door, s.inside, seats[k]), run(() => (c.data.seated = true)));
        members.push(c);
      }
      group = { members, phase: 'arrive', delivered: 0, t: w.t };
    };

    const startPrepare = (g: Group) => {
      g.phase = 'prepare';
      for (const x of st) {
        x.vote = 'wait';
        x.heard = false;
        x.todo = 'prepare';
      }
      drawBoard();
      mgr.pose = 'point';
      mgr.face(P(5, 2));
      mgr.say(L('Padeiro, Chapeiro, Barman: separem 2 de cada e cubram com o pano branco!', 'Baker, Grill, Barman: set aside 2 each and cover them with the white cloth!'), 2.8);
      w.narrate(
        'prepare',
        L('Fase 1: o gerente pediu às três bancadas que separem 2 itens cada e os cubram com o pano branco. Até ele decidir, ninguém da fila normal leva esses itens.', 'Phase 1: the manager asked the three stations to set aside 2 items each and cover them with the white cloth. Until he decides, nobody in the normal lines gets those items.'),
        L('Fase de preparação (PREPARE): cada participante reserva e trava os recursos e responde com um voto. Depois de votar SIM, não pode mais desistir sozinho.', 'Prepare phase: each participant reserves and locks resources and replies with a vote. After voting YES it can no longer back out on its own.'),
        'info',
        6,
      );
      if (leaveMid) {
        leaveMid = false;
        mgr.now(wait(1.6), run(() => walkOut()));
      }
    };

    const walkOut = () => {
      mgr.pose = undefined;
      mgr.say(L('Já volto, vou atender o telefone do escritório!', 'Be right back, the office phone is ringing!'), 2);
      mgr.now(
        go(P(14.4, 2.6), P(14.4, 1.4)),
        run(() => {
          office.open = true;
          mgr.fade = 0;
          away = 15;
        }),
        wait(0.4),
        run(() => (office.open = false)),
      );
      w.narrate(
        'away',
        L('O gerente saiu no meio da votação. Quem já cobriu os itens não pode tirar o pano sozinho: só o gerente sabe o que os outros responderam.', 'The manager walked out mid-vote. Whoever already covered items can’t remove the cloth alone: only the manager knows what the others answered.'),
        L('Falha do coordenador entre as fases: participantes que votaram SIM ficam “em dúvida” e bloqueados, segurando as travas indefinidamente — o problema clássico do 2PC (motivação para 3PC e coordenadores replicados por consenso).', 'Coordinator failure between phases: participants that voted YES are “in doubt” and blocked, holding locks indefinitely — the classic 2PC problem (motivating 3PC and consensus-replicated coordinators).'),
        'bad',
        4,
      );
    };

    const decide = (g: Group) => {
      const allYes = st.every((x) => x.vote === 'yes');
      if (allYes) {
        g.phase = 'commit';
        drawBoard(L('→ podem preparar!', '→ go ahead and cook!'));
        mgr.pose = 'point';
        mgr.say(L('Os três cobriram! Podem preparar!', 'All three covered! Go ahead and cook!'), 2.4);
        for (const x of st) x.todo = 'commit';
        w.narrate(
          'commit',
          L('Os três confirmaram. Fase 2: o gerente mandou preparar — os panos saem e os itens vão direto para a mesa grande.', 'All three confirmed. Phase 2: the manager said “cook” — the cloths come off and the items go straight to the big table.'),
          L('Todos votaram SIM: o coordenador grava a decisão COMMIT e a envia a todos. Cada participante efetiva a mudança local e libera as travas.', 'Everyone voted YES: the coordinator logs the COMMIT decision and sends it to all. Each participant applies its local change and releases its locks.'),
          'good',
          6,
        );
      } else {
        g.phase = 'abort';
        drawBoard(L('→ tirem o pano!', '→ remove the cloth!'));
        mgr.pose = 'point';
        mgr.say(L('Faltou item! Tirem o pano, volta tudo para a prateleira!', 'Something’s missing! Cloths off, everything back on the shelf!'), 2.6);
        for (const x of st) x.todo = x.vote === 'yes' ? 'abort' : null;
        for (const x of st) if (x.vote !== 'yes') x.vote = null;
        cancelled++;
        w.narrate(
          'abort',
          L('Uma bancada não tinha os itens. O gerente mandou todo mundo tirar o pano e devolver os itens à prateleira: a mesa grande não sai, nem pela metade.', 'One station didn’t have the items. The manager told everyone to remove the cloth and put the items back on the shelf: the big table doesn’t get served, not even halfway.'),
          L('Algum voto NÃO: o coordenador decide ABORT. Quem votou SIM desfaz a reserva e libera as travas. Atomicidade preservada: nenhuma parte foi efetivada.', 'Some vote was NO: the coordinator decides ABORT. Those who voted YES undo the reservation and release locks. Atomicity preserved: no part was applied.'),
          'warn',
          6,
        );
        mgr.then(
          wait(1.2),
          go(P(12.4, 3.95)),
          run(() => {
            mgr.say(L('Desculpem, hoje não dá para servir a mesa toda.', 'Sorry, we can’t serve the whole table today.'), 2.4);
            for (const m of g.members) {
              m.mood = 'sad';
              s.out(m, [P(m.x, 6.5)]);
            }
            g.phase = 'gone';
          }),
          wait(1),
          go(post),
          run(() => {
            mgr.pose = undefined;
            for (const x of st) x.vote = null;
            drawBoard();
          }),
        );
      }
    };

    const stationTick = (x: Station, dt: number) => {
      const c = x.clerk;
      if (x.short > 0) x.short -= dt;
      // the oven / grill / bar slowly restock the shelf
      w.every(`regen${x.i}`, 4.5, () => {
        if (x.short > 0) return;
        const it = items(x).find((k) => k.gone);
        if (it) {
          it.gone = false;
          w.puff('steam', P(x.x0 + 1.5, 1.5), 1.2, 2);
        }
      });
      if (x.busy) return;
      if (x.todo === 'prepare') {
        x.todo = null;
        x.busy = true;
        c.now(
          go(shelfSpot(x)),
          wait(1 + w.random() * 1.4, 'work'),
          run(() => {
            const f = free(x);
            if (f.length >= 2) {
              f[0].covered = true;
              f[1].covered = true;
              x.vote = 'yes';
              x.locked = true;
              c.hold('cloth');
            } else x.vote = 'no';
          }),
          go(serveSpot(x)),
          run(() => {
            c.drop();
            x.busy = false;
            x.heard = away <= 0;
            if (x.vote === 'yes') {
              c.pose = 'hand';
              c.say(L('Coberto! Pode contar comigo.', 'Covered! Count me in.'), 2);
              w.narrate(
                `yes${x.i}`,
                L(`O ${NAME[x.i].pt.toLowerCase()} cobriu 2 itens com o pano branco e levantou a mão. A fila dele está parada até o gerente decidir.`, `The ${NAME[x.i].en.toLowerCase()} covered 2 items with the white cloth and raised a hand. His line is stopped until the manager decides.`),
                L('Voto SIM: o participante garante que conseguirá efetivar e mantém as travas até receber a decisão do coordenador.', 'YES vote: the participant guarantees it can apply the change and keeps its locks until it receives the coordinator’s decision.'),
                'info',
                12,
              );
            } else {
              c.pose = 'panic';
              c.say(L('Não tenho 2 para separar!', 'I don’t have 2 to set aside!'), 2.2);
              w.narrate(
                `no${x.i}`,
                L(`O ${NAME[x.i].pt.toLowerCase()} não tem 2 itens na prateleira e respondeu “não dá”.`, `The ${NAME[x.i].en.toLowerCase()} doesn’t have 2 items on the shelf and answered “can’t”.`),
                L('Voto NÃO: basta um participante recusar para que o coordenador aborte a transação inteira.', 'NO vote: a single participant refusing is enough for the coordinator to abort the whole transaction.'),
                'warn',
                8,
              );
            }
            if (away > 0) c.think('❓', 2);
            drawBoard();
          }),
          wait(1.2),
          run(() => (c.pose = undefined)),
        );
        return;
      }
      if (x.todo === 'commit') {
        x.todo = null;
        x.busy = true;
        const tab = tabs[x.i];
        const drop = P(tab.x + 0.5, 3.95);
        c.now(
          go(shelfSpot(x)),
          run(() => {
            for (const it of items(x)) if (it.covered) {
              it.covered = false;
              it.gone = true;
            }
            c.hold(KIND[x.i]);
          }),
          wait(1.3, 'work'),
          go(P(x.x0 + 1, 2.55), P(10.4, 2.55), drop),
          run(() => {
            (tab.items as string[]).push(KIND[x.i], KIND[x.i]);
            tab.items = [...(tab.items as string[])];
            c.drop();
            x.locked = false;
            x.vote = null;
            if (group) group.delivered++;
          }),
          go(P(10.4, 2.55), serveSpot(x)),
          run(() => (x.busy = false)),
        );
        return;
      }
      if (x.todo === 'abort') {
        x.todo = null;
        x.busy = true;
        c.now(
          go(shelfSpot(x)),
          wait(0.8, 'work'),
          run(() => {
            for (const it of items(x)) it.covered = false;
            x.locked = false;
            c.hold('cloth');
          }),
          go(serveSpot(x)),
          run(() => {
            c.drop();
            x.busy = false;
          }),
        );
        return;
      }
      if (x.locked) {
        if (x.line.length && w.chance(dt * 0.4)) {
          c.think('⏳', 1.6);
          if (away > 0) c.say(L('Sem o gerente não posso tirar o pano!', 'I can’t lift the cloth without the manager!'), 1.8);
          else c.say(L('Um instante, esses estão reservados.', 'One moment, those are reserved.'), 1.6);
        }
        return;
      }
      const cust = x.line.frontReady();
      if (!cust) return;
      const it = free(x)[0];
      if (!it) return;
      x.busy = true;
      c.now(
        go(shelfSpot(x)),
        run(() => {
          it.gone = true;
          c.hold(KIND[x.i]);
        }),
        wait(0.6, 'work'),
        go(serveSpot(x)),
        run(() => {
          c.drop();
          x.line.leave(cust);
          cust.hold(KIND[x.i]);
          cust.mood = 'happy';
          cust.data.done = true;
          normal++;
          s.out(cust, [P(cust.x + 0.6, 6.6)]);
          x.busy = false;
        }),
      );
    };

    w.narrate(
      'intro',
      L('O gerente cuida dos pedidos de mesa grande: ou sai pão, hambúrguer e milkshake para todos, ou não sai nada. Cada bancada tem só 4 últimos itens na prateleira.', 'The manager handles big-table orders: either bread, burger and milkshake go out for everyone, or nothing does. Each station has only its 4 last items on the shelf.'),
      L('Two-Phase Commit: o gerente é o coordenador, as três bancadas são participantes. Objetivo: atomicidade entre recursos independentes.', 'Two-Phase Commit: the manager is the coordinator, the three stations are participants. Goal: atomicity across independent resources.'),
    );

    return {
      act(id) {
        if (id === 'short') {
          const bar = st[2];
          let left = 1;
          for (const it of items(bar)) {
            if (it.covered) continue;
            if (left > 0 && !it.gone) left--;
            else it.gone = true;
          }
          bar.short = 18;
          bar.clerk.think('🍹', 2);
          bar.clerk.say(L('Vendi as últimas garrafas, só sobrou uma!', 'Sold the last bottles, only one left!'), 2.2);
          w.narrate(
            'short',
            L('O barman vendeu quase tudo: sobrou 1 item na prateleira dele, e a reposição vai demorar.', 'The barman sold almost everything: 1 item left on his shelf, and restocking will take a while.'),
            L('Um participante sem recurso suficiente vai votar NÃO na próxima fase de preparação.', 'A participant without enough resources will vote NO in the next prepare phase.'),
            'warn',
            2,
          );
          if (!group) nextGroup = Math.min(nextGroup, w.t);
        }
        if (id === 'away') {
          if (away > 0) return;
          if (group && group.phase === 'prepare') walkOut();
          else {
            leaveMid = true;
            if (!group) nextGroup = Math.min(nextGroup, w.t);
          }
        }
      },
      tick(dt) {
        // normal customers pick the shortest line
        for (let n = w.arrivals(dt, 0.9); n > 0; n--) {
          const x = [...st].sort((a, b) => a.line.length - b.line.length)[0];
          if (x.line.length >= 4) continue;
          const c = s.customer();
          c.then(go(s.door, s.inside), run(() => x.line.join(c)), until(() => !!c.data.done));
        }
        for (const x of st) {
          for (const c of [...x.line.members]) {
            if (c.data.done) continue;
            if (patience(w, c, 16, dt) && c.data.waited > 28) {
              x.line.leave(c);
              c.data.done = true;
              gaveUp++;
              s.out(c);
              if (x.locked) {
                w.narrate(
                  'gave-up',
                  L(`Um cliente da fila do ${NAME[x.i].pt.toLowerCase()} desistiu: havia itens na prateleira, mas cobertos por um pano que só o gerente pode mandar tirar.`, `A customer in the ${NAME[x.i].en.toLowerCase()}’s line gave up: there were items on the shelf, but under a cloth only the manager can order removed.`),
                  L('Travas mantidas durante o 2PC derrubam a disponibilidade de quem nem participa da transação; com o coordenador fora, o bloqueio não tem prazo.', 'Locks held during 2PC hurt availability for clients that aren’t even in the transaction; with the coordinator gone the block has no deadline.'),
                  'bad',
                  10,
                );
              }
            }
          }
          stationTick(x, dt);
        }
        const blocked = st.filter((x) => x.locked).reduce((n, x) => n + x.line.length, 0);
        if (blocked >= 3) {
          w.narrate(
            'blocked',
            L(`${blocked} clientes da fila normal estão parados diante de itens cobertos pelo pano branco.`, `${blocked} normal-line customers are stuck in front of items under the white cloth.`),
            L('Custo do 2PC: recursos ficam travados por toda a votação (pelo menos uma ida e volta ao participante mais lento); a vazão cai para todo mundo.', '2PC cost: resources stay locked for the whole vote (at least one round trip to the slowest participant); throughput drops for everyone.'),
            'warn',
            14,
          );
        }

        // the big table
        if (!group && w.t >= nextGroup) spawnGroup();
        const g = group as Group | null;
        if (g) {
          if (g.phase === 'arrive' && g.members.every((m) => m.data.seated || m.gone) && !mgr.busy && away <= 0) {
            g.phase = 'order';
            mgr.now(
              go(P(12.4, 3.95)),
              run(() => {
                mgr.face(g.members[1]);
                mgr.say(L('Mesa grande: 2 pães, 2 hambúrgueres, 2 milkshakes. Ou sai tudo, ou nada!', 'Big table: 2 breads, 2 burgers, 2 milkshakes. All or nothing!'), 2.4);
              }),
              wait(1.6, 'talk'),
              go(post),
              run(() => startPrepare(g)),
            );
          }
          if (g.phase === 'prepare' && away <= 0 && !mgr.busy && st.every((x) => x.heard && x.vote !== 'wait')) decide(g);
          if (g.phase === 'commit' && g.delivered >= 3) {
            g.phase = 'eat';
            g.t = w.t;
            mgr.pose = undefined;
            for (const m of g.members) m.pose = 'eat';
            served++;
            drawBoard(L('servida ✓', 'served ✓'));
          }
          if (g.phase === 'eat' && w.t - g.t > 5) {
            for (const m of g.members) {
              m.pose = undefined;
              m.mood = 'happy';
              s.out(m, [P(m.x, 6.5)]);
            }
            for (const t of tabs) t.items = [];
            g.phase = 'gone';
            for (const x of st) x.vote = null;
          }
          if (g.phase === 'gone' && g.members.every((m) => m.gone)) {
            group = null;
            nextGroup = w.t + 10;
            board.lines = [];
          }
        }

        // the manager away (coordinator down)
        if (away > 0) {
          away -= dt;
          if (st.some((x) => x.locked)) {
            w.narrate(
              'in-doubt',
              L('Quem já cobriu os itens fica olhando para a porta do escritório: não sabe se a mesa grande vai sair ou não, nem o que as outras bancadas responderam.', 'Whoever already covered items keeps staring at the office door: they don’t know whether the big table will be served, nor what the other stations answered.'),
              L('Participantes em dúvida não podem decidir sozinhos: abortar poderia contrariar um COMMIT já decidido, efetivar poderia contrariar um ABORT.', 'In-doubt participants can’t decide alone: aborting might contradict a COMMIT already decided, applying might contradict an ABORT.'),
              'warn',
              12,
            );
          }
          if (away <= 0) {
            office.open = true;
            mgr.fade = 1;
            for (const x of st) if (x.vote !== 'wait') x.heard = true;
            mgr.now(
              go(P(14.4, 2.6), post),
              run(() => {
                office.open = false;
                mgr.say(L('Voltei! Deixa eu ver o quadro…', 'I’m back! Let me check the board…'), 2);
                drawBoard();
                w.narrate(
                  'back',
                  L('O gerente voltou, conferiu as respostas no quadro e só agora pode decidir. Durante todo esse tempo as bancadas ficaram travadas.', 'The manager came back, checked the answers on the board and only now can decide. All that time the stations stayed locked.'),
                  L('Recuperação do coordenador: ele relê o seu registro de votos e envia a decisão. Até ele voltar, ninguém pôde avançar — 2PC não tolera a queda do coordenador sem bloquear.', 'Coordinator recovery: it rereads its vote log and sends the decision. Until it came back nobody could proceed — 2PC can’t survive a coordinator crash without blocking.'),
                  'info',
                  4,
                );
              }),
            );
          }
        }
        if (mgr.pose === 'point' && !mgr.bubble) mgr.pose = undefined;

        w.stat('served', L('Mesas grandes servidas', 'Big tables served'), served, 'good');
        w.stat('cancel', L('Mesas grandes canceladas', 'Big tables cancelled'), cancelled, cancelled ? 'warn' : undefined);
        w.stat('normal', L('Clientes avulsos atendidos', 'Walk-in customers served'), normal);
        w.stat('blocked', L('Parados diante do pano', 'Stuck in front of the cloth'), blocked, blocked ? 'warn' : undefined);
        w.stat('gave', L('Desistiram da fila', 'Gave up waiting'), gaveUp, gaveUp ? 'bad' : undefined);
      },
    };
  },
};

// ------------------------------------------------------------------ transactional outbox
export const carbono: ScenarioDef = {
  id: 'carbono',
  group: 'pedidos',
  icon: '📒',
  title: L('A via amarela no cesto de saída', 'The yellow copy in the outgoing basket'),
  simulators: ['outbox'],
  concepts: ['Transactional Outbox', 'Dual write', 'Relay / polling publisher', 'Entrega pelo menos uma vez', 'Consumidor idempotente'],
  size: { w: 15, h: 11 },
  modes: [
    {
      id: 'duas-anotacoes',
      label: L('Duas anotações separadas', 'Two separate notes'),
      kitchen: L(
        'O caixa anota a venda no livro e depois, separadamente, vai até a cozinha pendurar a comanda. Se ele for interrompido entre as duas coisas, uma acontece sem a outra: pago e nunca preparado, ou preparado e nunca anotado.',
        'The cashier writes the sale in the book and then, separately, walks to the kitchen to hang the slip. If he’s interrupted in between, one happens without the other: paid but never cooked, or cooked but never recorded.',
      ),
      system: L(
        'Dual write: a aplicação grava no banco e publica a mensagem em duas operações independentes. Uma queda entre elas deixa estado e eventos inconsistentes, e não há transação que cubra os dois.',
        'Dual write: the application writes to the database and publishes the message in two independent operations. A crash between them leaves state and events inconsistent, and no transaction spans both.',
      ),
    },
    {
      id: 'carbono',
      label: L('Livro com papel carbono', 'Carbon-copy sales book'),
      kitchen: L(
        'O livro de vendas tem papel carbono: ao escrever o pedido, a via amarela sai no mesmo traço e fica presa no cesto de saída da gaveta. De tempos em tempos um mensageiro recolhe as vias e pendura na cozinha; a chapa confere o número antes de preparar.',
        'The sales book has carbon paper: writing the order produces the yellow copy in the same stroke, clipped in the drawer’s outgoing basket. Every so often a runner collects the copies and hangs them in the kitchen; the grill checks the number before cooking.',
      ),
      system: L(
        'Transactional Outbox: o pedido e a mensagem a publicar são gravados na mesma transação local (tabela outbox). Um relay lê a outbox e publica com entrega pelo menos uma vez; o consumidor deduplica pelo id.',
        'Transactional Outbox: the order and the message to publish are written in the same local transaction (outbox table). A relay reads the outbox and publishes at-least-once; the consumer deduplicates by id.',
      ),
    },
  ],
  actions: [
    { id: 'interrupt', icon: '☎️', label: L('Caixa é interrompido no meio do pedido', 'Cashier is interrupted mid-order') },
    { id: 'trip', icon: '🤕', label: L('Mensageiro tropeça', 'Runner trips'), modes: ['carbono'] },
  ],
  build(w, mode) {
    const carbon = mode === 'carbono';
    const YEL = '#f6d94a';
    const s = shop(w, { room: { x: 1, y: 1, w: 13, d: 7 }, doorX: 7.5 });
    s.roomProp.zones = [{ x: 1, y: 1, w: 13, d: 2.4, floor: 'kitchen' }];

    // kitchen: rail of slips, grill, "numbers on the grill" board, pickup trays
    counterRow(w, 7, 1, 7, 'x');
    const griddle = w.add<Prop>({ kind: 'griddle', x: 9, y: 1, w: 2, d: 1, patties: [] });
    const rail = w.add<Prop>({ kind: 'rail', x: 7.05, y: 1, w: 1.8, z: 1.55, tickets: [] as Ticket[], max: 6 });
    w.add({ kind: 'sign', x: 7.1, y: 1, z: 1.95, len: 1.7, text: L('Comandas', 'Slips') });
    const seenBoard = carbon ? w.add<Prop>({ kind: 'chalk', x: 11.4, y: 1, z: 1.0, len: 2.5, h: 1.2, title: L('Números já na chapa', 'Numbers already cooked'), lines: [] }) : null;
    const cook = staff(w, 'cook', P(10, 2.2));
    counterRow(w, 9, 3.4, 5, 'x', 'red');
    w.add({ kind: 'sign', x: 10.3, y: 3.4, z: 1.75, len: 1.4, text: L('Retirada', 'Pickup'), color: '#c8433b' });
    const trays = [9, 10, 11, 12, 13].map((x) => w.add<Prop>({ kind: 'tray', x, y: 3.4, z: 0.92, items: ['burger'], hidden: true, owner: 0, t: 0 }));

    // register: drawer, book, outgoing basket, phone, the closing board
    counterRow(w, 2, 3.4, 4, 'x', 'red');
    const drawer = w.add<Prop>({ kind: 'drawer', x: 2, y: 3.4, z: 0.9, open: false, slips: 0 });
    const reg = w.add<Prop>({ kind: 'register', x: 3, y: 3.4, z: 0.9 });
    const book = w.add<Prop>({ kind: 'book', x: 4, y: 3.4, z: 0.92, lines: 0, label: L('Vendas', 'Sales'), color: carbon ? '#2a3f66' : '#7a3b2e' });
    const basket = w.add<Prop>({ kind: 'basket', x: 5, y: 3.4, z: 0.9, items: 0, item: 'ticket', itemColor: YEL, hidden: !carbon });
    w.add({ kind: 'sign', x: 2.6, y: 3.4, z: 1.75, len: 1.3, text: L('Caixa', 'Register') });
    if (carbon) w.add({ kind: 'sign', x: 4.7, y: 3.4, z: 1.75, len: 1.5, text: L('Cesto de saída', 'Outgoing basket'), color: '#c9a14a', ink: '#3a2a18' });
    const phone = w.add<Prop>({ kind: 'phone', x: 4.3, y: 1, z: 1.25, ring: false });
    const closing = w.add<Prop>({ kind: 'chalk', x: 1.3, y: 1, z: 1.0, len: 2.6, h: 1.3, title: L('Conferência do caixa', 'Till check'), lines: [] });
    const cashierHome = P(3.5, 2.95);
    const cashier = staff(w, 'cashier', cashierHome);
    const phoneSpot = P(4.5, 1.6);
    const railSpot = P(7.9, 2.0);
    const line = new Line([P(3.5, 4.8), P(3.5, 6.6), P(5, 7.4)], 0.68);
    w.add({ kind: 'plant', x: 1.2, y: 7 });
    w.add({ kind: 'bench', x: 9.6, y: 7.2, w: 2 });
    w.add({ kind: 'lamp', x: 11, y: 5.6 });

    const runner = carbon ? staff(w, 'runner', P(7, 2.6), 2.3) : null;
    if (runner) runner.data.name = L('Mensageiro das vias', 'Copy runner');
    const runnerHome = P(6.9, 2.7);

    interface Ord {
      n: number;
      c: Actor;
      inBook: boolean;
      sent: boolean;
      cooked: boolean;
    }
    const orders = new Map<number, Ord>();
    const carbons: number[] = [];
    const seen = new Set<number>();
    const seenList: number[] = [];
    let orderNo = 40;
    let forceInterrupt = false;
    let tripNext = false;
    let flipKind = false;
    let paidNeverCooked = 0;
    let cookedNoRecord = 0;
    let dupIgnored = 0;
    let served = 0;

    const toWaiting = (o: Ord) => {
      const c = o.c;
      line.leave(c);
      c.data.n = o.n;
      c.badge = YEL;
      c.data.name = L(`Cliente nº ${o.n}`, `Customer #${o.n}`);
      c.pose = undefined;
      w.puff('coin', P(3, 3.9), 1.1, 3);
      drawer.open = true;
      drawer.until = w.t + 0.8;
      c.then(go(P(c.x, 5.4), P(w.between(9.2, 13.2), w.between(5.4, 6.7))), run(() => c.face(P(11, 3.4))));
      c.data.waiting = true;
    };
    const writeBook = (o: Ord) => {
      o.inBook = true;
      book.lines = (book.lines as number) + 1;
      w.puff('note', P(4.5, 3.8), 1.1, 1);
    };
    const pinSlip = (n: number, color: string) => {
      (rail.tickets as Ticket[]).push({ n, color });
      rail.tickets = [...(rail.tickets as Ticket[])];
    };
    const ring = (on: boolean) => {
      phone.ring = on;
    };
    const answerPhone = (): Step[] => [
      run(() => {
        ring(true);
        cashier.say(L('Um instante, o telefone!', 'One moment, the phone!'), 1.4);
      }),
      go(phoneSpot),
      run(() => {
        ring(false);
        cashier.hold('phone');
      }),
      wait(2.6, 'talk'),
      run(() => cashier.drop()),
      go(cashierHome),
    ];

    const serveNext = (c: Actor) => {
      cashier.data.busy = true;
      const o: Ord = { n: ++orderNo, c, inBook: false, sent: false, cooked: false };
      orders.set(o.n, o);
      c.pose = 'count';
      const p = [0.03, 0.09, 0.16][w.rush] ?? 0.09;
      const interrupt = forceInterrupt || w.chance(p);
      forceInterrupt = false;
      const done = run(() => (cashier.data.busy = false));
      if (carbon) {
        cashier.now(
          wait(0.8, 'work'),
          ...(interrupt
            ? [
                ...answerPhone(),
                run(() => {
                  cashier.say(L(`Onde eu estava? Recomeço o nº ${o.n} do zero.`, `Where was I? Starting #${o.n} over.`), 2);
                  w.narrate(
                    'carbon-interrupt',
                    L(`O telefone tocou antes de a caneta encostar no livro. O caixa atendeu e recomeçou o nº ${o.n}: nem o livro nem a via amarela ficaram pela metade.`, `The phone rang before the pen touched the book. The cashier answered and restarted #${o.n}: neither the book nor the yellow copy was left half-done.`),
                    L('Com o outbox, estado e mensagem são gravados juntos ou nada é gravado. Não existe o meio-termo da escrita dupla.', 'With the outbox, state and message are written together or not at all. The dual-write middle ground doesn’t exist.'),
                    'good',
                    6,
                  );
                }),
              ]
            : []),
          wait(1.0, 'work'),
          run(() => {
            writeBook(o);
            carbons.push(o.n);
            basket.items = carbons.length;
            cashier.say(L(`Nº ${o.n} anotado — a via amarela já está no cesto.`, `#${o.n} written — the yellow copy is already in the basket.`), 1.8);
            w.narrate(
              'carbon-write',
              L(`O caixa escreveu o nº ${o.n} no livro e, no mesmo traço, o carbono deixou a via amarela presa no cesto de saída da gaveta.`, `The cashier wrote #${o.n} in the book and, in the same stroke, the carbon left the yellow copy clipped in the drawer’s outgoing basket.`),
              L('Estado e evento na mesma transação local: a linha do pedido e a linha da outbox são confirmadas juntas — é impossível ter uma sem a outra.', 'State and event in the same local transaction: the order row and the outbox row commit together — one can’t exist without the other.'),
              'info',
              18,
            );
            toWaiting(o);
          }),
          done,
        );
        return;
      }
      // two separate notes
      const toKitchen = (): Step[] => [
        go(P(5.5, 2.7), railSpot),
        run(() => {
          o.sent = true;
          pinSlip(o.n, COLORS.white);
          cashier.say(L(`Saiu um nº ${o.n}!`, `One #${o.n} coming up!`), 1.4);
        }),
        go(P(5.5, 2.7), cashierHome),
      ];
      if (!interrupt) {
        cashier.now(wait(1.1, 'work'), run(() => {
          writeBook(o);
          toWaiting(o);
        }), ...toKitchen(), done);
        return;
      }
      flipKind = !flipKind;
      if (flipKind) {
        cashier.now(
          wait(1.1, 'work'),
          run(() => {
            writeBook(o);
            toWaiting(o);
          }),
          ...answerPhone(),
          run(() => {
            paidNeverCooked++;
            o.c.data.lost = true;
            cashier.say(L('Próximo, por favor!', 'Next, please!'), 1.4);
            w.narrate(
              'lost',
              L(`O telefone tocou logo depois de o caixa anotar o nº ${o.n}. Ele atendeu, voltou e chamou o próximo: a cozinha nunca soube do nº ${o.n}, que já está pago.`, `The phone rang right after the cashier wrote #${o.n}. He answered, came back and called the next one: the kitchen never heard of #${o.n}, which is already paid.`),
              L('Queda entre as duas escritas: o banco confirmou, a mensagem nunca foi publicada. Nenhum outro serviço sabe que o pedido existe.', 'Crash between the two writes: the database committed, the message was never published. No other service knows the order exists.'),
              'bad',
              4,
            );
          }),
          done,
        );
      } else {
        cashier.now(
          run(() => {
            cashier.say(L('Vou já gritar na cozinha, depois anoto!', 'I’ll shout it to the kitchen first, then write it down!'), 1.8);
            toWaiting(o);
          }),
          ...toKitchen(),
          ...answerPhone(),
          run(() => {
            cookedNoRecord++;
            cashier.say(L('Próximo, por favor!', 'Next, please!'), 1.4);
            w.narrate(
              'unrecorded',
              L(`Desta vez o caixa gritou o nº ${o.n} na cozinha antes de anotar; o telefone tocou e o livro ficou sem essa venda. O lanche sai, mas o caixa vai fechar errado.`, `This time the cashier shouted #${o.n} to the kitchen before writing it; the phone rang and the book never got that sale. The burger goes out, but the till won’t add up.`),
              L('Falha na ordem inversa: a mensagem foi publicada mas o estado não foi gravado. Trocar a ordem das escritas só troca qual inconsistência acontece.', 'Failure in the other order: the message was published but the state was never written. Swapping the order of the writes only swaps which inconsistency you get.'),
              'bad',
              4,
            );
          }),
          done,
        );
      }
    };

    const runnerLoop = () => {
      const r = runner!;
      let take: number[] = [];
      r.then(
        go(runnerHome),
        wait(3.2),
        until(() => carbons.length > 0),
        go(P(5.5, 2.95)),
        run(() => {
          take = carbons.splice(0);
          basket.items = 0;
          r.hold('ticket', YEL, String(take.length));
          w.narrate(
            'relay',
            L(`O mensageiro recolheu ${take.length} via${take.length > 1 ? 's' : ''} amarela${take.length > 1 ? 's' : ''} do cesto de saída e levou para o trilho da cozinha.`, `The runner collected ${take.length} yellow cop${take.length > 1 ? 'ies' : 'y'} from the outgoing basket and took ${take.length > 1 ? 'them' : 'it'} to the kitchen rail.`),
            L('O relay (polling publisher ou CDC) lê as linhas pendentes da outbox e as publica no broker, fora da transação do pedido.', 'The relay (polling publisher or CDC) reads the pending outbox rows and publishes them to the broker, outside the order’s transaction.'),
            'info',
            16,
          );
        }),
        go(P(7, 2.4), railSpot),
        run(() => {
          const trip = tripNext || w.chance([0, 0.04, 0.08][w.rush] ?? 0.04);
          tripNext = false;
          if (!trip) {
            for (const n of take) pinSlip(n, YEL);
            r.drop();
            return;
          }
          for (const n of take) pinSlip(n, YEL);
          r.now(
            run(() => {
              r.pose = 'panic';
              r.say(L('Opa! Tropecei e espalhei as vias!', 'Oops! I tripped and scattered the copies!'), 2);
              w.puff('note', P(r.x, r.y), 0.6, 6, 0.8);
            }),
            wait(1.4),
            run(() => {
              r.pose = 'work';
              r.say(L('Será que já pendurei estas? Penduro de novo, por garantia.', 'Did I already hang these? I’ll hang them again, just in case.'), 2.4);
            }),
            wait(1.2),
            run(() => {
              r.pose = undefined;
              for (const n of take) pinSlip(n, YEL);
              r.drop();
              w.narrate(
                'trip',
                L('O mensageiro tropeçou na porta da cozinha e espalhou as vias. Sem saber quais já tinha pendurado, pendurou todas de novo.', 'The runner tripped at the kitchen door and scattered the copies. Not knowing which he had already hung, he hung them all again.'),
                L('O relay entrega pelo menos uma vez: depois de uma falha, ele pode republicar mensagens já entregues. Duplicatas são esperadas.', 'The relay delivers at least once: after a failure it may republish messages already delivered. Duplicates are expected.'),
                'warn',
                4,
              );
            }),
            run(runnerLoop),
          );
        }),
        go(runnerHome),
        run(runnerLoop),
      );
    };
    if (runner) runnerLoop();

    const cookNext = () => {
      const tks = rail.tickets as Ticket[];
      if (!tks.length || cook.busy) return;
      const spot = trays.findIndex((t) => t.hidden);
      if (spot < 0) return;
      const tk = tks[0];
      const n = tk.n ?? 0;
      cook.now(
        go(railSpot),
        run(() => {
          (rail.tickets as Ticket[]).shift();
          rail.tickets = [...(rail.tickets as Ticket[])];
          if (seen.has(n)) {
            dupIgnored++;
            cook.say(L(`O ${n} já está na chapa! Via repetida, vai pro lixo.`, `#${n} is already on the grill! Duplicate copy, into the bin.`), 2.2);
            w.puff('smoke', P(8.2, 1.9), 0.8, 2);
            w.narrate(
              'dedupe',
              L(`A chapa conferiu o quadro: o nº ${n} já está lá. A via repetida foi descartada, sem fazer um lanche a mais.`, `The grill checked the board: #${n} is already there. The duplicate copy was discarded, no extra burger made.`),
              L('Consumidor idempotente: deduplica pelo identificador da mensagem. Outbox (pelo menos uma vez) + deduplicação = efeito exatamente uma vez.', 'Idempotent consumer: deduplicates by message id. Outbox (at-least-once) + deduplication = exactly-once effect.'),
              'good',
              6,
            );
            cook.now(go(P(10, 2.2)));
            return;
          }
          seen.add(n);
          seenList.push(n);
          cook.hold('ticket', carbon ? YEL : COLORS.white);
        }),
        go(P(10, 2.2)),
        run(() => {
          cook.drop();
          cook.data.cooking = 0.001;
        }),
        wait(2.4, 'work'),
        run(() => {
          cook.data.cooking = 0;
          cook.hold('burger');
        }),
        go(P(trays[spot].x + 0.5, 2.95)),
        run(() => {
          cook.drop();
          const tr = trays[spot];
          tr.hidden = false;
          tr.owner = n;
          tr.t = w.t;
          const o = orders.get(n);
          if (o) {
            o.cooked = true;
            if (!o.c.gone) o.c.data.pickup = spot + 1;
          }
          cook.say(L(`Número ${n}!`, `Number ${n}!`), 1.4);
        }),
        go(P(10, 2.2)),
      );
    };

    w.narrate(
      'intro',
      carbon
        ? L('O livro de vendas tem papel carbono: escrever o pedido já produz a via amarela, que fica no cesto de saída até o mensageiro levá-la à cozinha.', 'The sales book has carbon paper: writing the order already produces the yellow copy, which waits in the outgoing basket until the runner takes it to the kitchen.')
        : L('O caixa faz duas anotações para cada pedido: uma no livro de vendas e outra, andando, no trilho da cozinha.', 'The cashier makes two notes for each order: one in the sales book and another, on foot, on the kitchen rail.'),
      carbon
        ? L('Transactional Outbox: o pedido e a mensagem nascem na mesma transação local; a publicação é assíncrona.', 'Transactional Outbox: the order and the message are born in the same local transaction; publishing is asynchronous.')
        : L('Dual write: banco e fila são atualizados por operações separadas, sem garantia de que ambas aconteçam.', 'Dual write: database and queue are updated by separate operations, with no guarantee both happen.'),
    );

    return {
      act(id) {
        if (id === 'interrupt') {
          forceInterrupt = true;
          w.narrate(
            'force',
            L('O telefone do caixa vai tocar no meio do próximo pedido.', 'The register phone will ring in the middle of the next order.'),
            L('Falha injetada no meio da operação de escrita do pedido.', 'Fault injected in the middle of the order’s write path.'),
            'warn',
            2,
          );
        }
        if (id === 'trip') tripNext = true;
      },
      tick(dt) {
        const waiting = w.actors.filter((a) => a.data.waiting && !a.gone).length;
        for (let n = w.arrivals(dt, 0.8); n > 0; n--) {
          if (line.length >= 6 || waiting >= 9) continue;
          const c = s.customer();
          c.then(go(s.door, s.inside), run(() => line.join(c)), until(() => !!c.data.waiting));
        }
        reg.busy = !!cashier.data.busy;
        if (drawer.open && w.t > (drawer.until as number)) drawer.open = false;
        drawer.slips = 0;
        if (!cashier.data.busy) {
          const c = line.frontReady();
          if (c) serveNext(c);
        }
        cookNext();
        const g = cook.data.cooking as number;
        if (g > 0) {
          cook.data.cooking = g + dt;
          griddle.patties = [{ c: Math.min(1, g / 2.6) }];
          if (w.chance(dt * 3)) w.puff('steam', P(10, 1.5), 1.1, 1);
        } else griddle.patties = [];

        // waiting customers pick up their number or give up
        for (const a of w.actors) {
          if (!a.data.waiting || a.data.left) continue;
          if (a.data.pickup && !a.data.picking) {
            a.data.picking = true;
            const tr = trays[(a.data.pickup as number) - 1];
            a.now(
              go(P(tr.x + 0.5, 4.8)),
              run(() => {
                tr.hidden = true;
                tr.owner = 0;
                a.hold('burger');
                a.mood = 'happy';
                a.data.left = true;
                served++;
                s.out(a, [P(a.x, 5.6)]);
              }),
            );
            continue;
          }
          if (!a.data.picking && a.path.length === 0 && patience(w, a, a.data.lost ? 18 : 34, dt) && a.data.waited > (a.data.lost ? 26 : 48)) {
            a.data.left = true;
            a.say(L('Paguei e meu lanche nunca saiu!', 'I paid and my burger never came!'), 2.4);
            s.out(a);
            if (a.data.lost) {
              w.narrate(
                'lost-left',
                L(`O cliente nº ${a.data.n} foi embora bravo: pagou, está no livro, mas a cozinha nunca recebeu a comanda.`, `Customer #${a.data.n} left angry: paid, recorded in the book, but the kitchen never got the slip.`),
                L('Inconsistência visível ao usuário: o estado foi gravado e o evento se perdeu. Ninguém vai reprocessar o que nunca foi publicado.', 'User-visible inconsistency: the state was written and the event was lost. Nobody will reprocess what was never published.'),
                'bad',
                6,
              );
            }
          }
        }
        // a burger nobody comes for is cleared after a while
        for (const tr of trays) if (!tr.hidden && w.t - (tr.t as number) > 16) tr.hidden = true;

        const inBook = [...orders.values()].filter((o) => o.inBook).length;
        const inKitchen = seen.size;
        closing.lines = carbon
          ? [
              { t: L(`No livro: ${inBook}`, `In the book: ${inBook}`) },
              { t: L(`Na cozinha: ${inKitchen}`, `In the kitchen: ${inKitchen}`) },
              { t: L(`Vias no cesto: ${carbons.length}`, `Copies in basket: ${carbons.length}`), c: '#f6d94a' },
              { t: L(`Repetidas descartadas: ${dupIgnored}`, `Duplicates discarded: ${dupIgnored}`) },
            ]
          : [
              { t: L(`No livro: ${inBook}`, `In the book: ${inBook}`) },
              { t: L(`Na cozinha: ${inKitchen}`, `In the kitchen: ${inKitchen}`) },
              { t: L(`Pagos sem preparo: ${paidNeverCooked}`, `Paid, never cooked: ${paidNeverCooked}`), c: paidNeverCooked ? '#ff9a7a' : undefined },
              { t: L(`Feitos sem registro: ${cookedNoRecord}`, `Cooked, unrecorded: ${cookedNoRecord}`), c: cookedNoRecord ? '#ff9a7a' : undefined },
            ];
        if (seenBoard) seenBoard.lines = seenList.slice(-4).map((n) => ({ t: `nº ${n} ✓` }));

        w.stat('served', L('Lanches entregues', 'Burgers handed out'), served, 'good');
        if (carbon) {
          w.stat('basket', L('Vias no cesto de saída', 'Copies in the basket'), carbons.length);
          w.stat('dup', L('Vias repetidas descartadas', 'Duplicate copies discarded'), dupIgnored, dupIgnored ? 'good' : undefined);
        } else {
          w.stat('lost', L('Pagos e nunca preparados', 'Paid, never cooked'), paidNeverCooked, paidNeverCooked ? 'bad' : undefined);
          w.stat('unrec', L('Preparados sem registro', 'Cooked, never recorded'), cookedNoRecord, cookedNoRecord ? 'bad' : undefined);
        }
        w.stat('line', L('Fila do caixa', 'Register line'), line.length);
      },
    };
  },
};

// ------------------------------------------------------------------ delivery semantics
export const talao: ScenarioDef = {
  id: 'talao',
  group: 'pedidos',
  icon: '🎟️',
  title: L('O quadro de talões já na chapa', 'The board of slips already on the grill'),
  simulators: ['delivery-semantics'],
  concepts: ['At-most-once', 'At-least-once', 'Effectively-once', 'Ack / confirmação', 'Reenvio', 'Idempotência por id'],
  size: { w: 16, h: 11 },
  modes: [
    {
      id: 'no-maximo-uma',
      label: L('Leva uma vez só', 'Carry it once'),
      kitchen: L(
        'O mensageiro leva cada talão do caixa até a chapa uma única vez e nunca volta para conferir. Se um talão voar na porta vai-e-vem, aquele pedido some.',
        'The runner carries each slip from the register to the grill exactly once and never checks back. If a slip flies off at the swinging door, that order is gone.',
      ),
      system: L(
        'At-most-once: o produtor envia e esquece, sem reenvio. Não há duplicatas, mas qualquer perda de mensagem é definitiva.',
        'At-most-once: the producer fires and forgets, with no resend. No duplicates, but any lost message is lost for good.',
      ),
    },
    {
      id: 'pelo-menos-uma',
      label: L('Leva de novo sem canhoto', 'Carry again without a stub'),
      kitchen: L(
        'O caixa guarda a cópia de cada talão até o canhoto da cozinha voltar. Sem canhoto, o mensageiro leva o talão de novo. Se o que se perdeu foi só o canhoto, a chapa faz dois hambúrgueres iguais.',
        'The register keeps a copy of every slip until the kitchen’s stub comes back. No stub, the runner carries the slip again. If only the stub was lost, the grill makes two identical burgers.',
      ),
      system: L(
        'At-least-once: o produtor reenvia até receber o ack. Nenhuma mensagem se perde, mas o consumidor pode recebê-la mais de uma vez e repetir o efeito.',
        'At-least-once: the producer resends until it gets the ack. No message is lost, but the consumer may receive it more than once and repeat the effect.',
      ),
    },
    {
      id: 'efetivamente-uma',
      label: L('Quadro de talões na chapa', 'Slip board at the grill'),
      kitchen: L(
        'Igual ao anterior — o mensageiro leva de novo quando o canhoto não volta —, mas o chapeiro anota cada número de talão num quadro ao lado da chapa e descarta o talão repetido.',
        'Same as before — the runner carries again when no stub returns — but the grill cook writes every slip number on a board by the grill and throws away the repeated slip.',
      ),
      system: L(
        'Effectively-once: entrega pelo menos uma vez + consumidor idempotente, que deduplica pelo id da mensagem. A mensagem pode chegar duas vezes; o efeito acontece uma vez.',
        'Effectively-once: at-least-once delivery + an idempotent consumer that deduplicates by message id. The message may arrive twice; the effect happens once.',
      ),
    },
  ],
  actions: [{ id: 'lose', icon: '💨', label: L('Recibo se perde no caminho', 'Receipt gets lost on the way') }],
  build(w, mode) {
    const atMost = mode === 'no-maximo-uma';
    const dedupe = mode === 'efetivamente-uma';
    const s = shop(w, { room: { x: 1, y: 1, w: 14, d: 7 }, doorX: 5.5, windows: [2] });
    s.roomProp.zones = [{ x: 8, y: 1, w: 7, d: 3, floor: 'kitchen' }];

    // kitchen wall with a swinging door
    counterRow(w, 8, 1, 1, 'y');
    const swing = w.add<Prop>({ kind: 'door', x: 8, y: 2, len: 1, face: 'y', open: false, color: '#b57b48' });
    counterRow(w, 8, 3, 1, 'y');
    counterRow(w, 8, 4, 7, 'x', 'red');
    counterRow(w, 10, 1, 5, 'x');
    const griddle = w.add<Prop>({ kind: 'griddle', x: 11, y: 1, w: 2, d: 1, patties: [] });
    const inRail = w.add<Prop>({ kind: 'rail', x: 9.1, y: 1, w: 1.8, z: 1.55, tickets: [] as Ticket[], max: 6 });
    w.add({ kind: 'sign', x: 9.1, y: 1, z: 1.95, len: 1.8, text: L('Talões', 'Slips') });
    const slipBoard = dedupe ? w.add<Prop>({ kind: 'chalk', x: 13.1, y: 1, z: 1.0, len: 1.8, h: 1.3, title: L('Já na chapa', 'Already cooked'), lines: [] }) : null;
    const cook = staff(w, 'cook', P(12, 2.2));
    const cookHome = P(12, 2.2);
    const warmer = w.add<Prop>({ kind: 'estufa', x: 10, y: 4, w: 3, d: 1, z: 0.9, cols: 3, slots: [null, null, null, null, null, null] as ({ fresh: number; color: string; n: number; dup?: boolean } | null)[] });
    const readyRail = w.add<Prop>({ kind: 'rail', x: 10, y: 4, w: 3, z: 1.72, tickets: [] as Ticket[], max: 6 });
    w.add({ kind: 'crate', x: 13.4, y: 2.6, color: '#6d7a8c', s: 0.6, label: L('Lixo', 'Bin') });

    // register with the pending-slips clip and the stub spike
    counterRow(w, 2, 3.6, 4, 'x', 'red');
    const reg = w.add<Prop>({ kind: 'register', x: 2, y: 3.6, z: 0.9 });
    const cashier = staff(w, 'cashier', P(2.5, 3.15));
    const pendRail = w.add<Prop>({ kind: 'rail', x: 3.2, y: 3.6, w: 2, z: 1.6, tickets: [] as Ticket[], max: 6 });
    w.add({ kind: 'sign', x: 3.2, y: 3.6, z: 1.95, len: 2, text: atMost ? L('Talões a levar', 'Slips to carry') : L('Esperando canhoto', 'Awaiting stub') });
    const spike = w.add<Prop>({ kind: 'spike', x: 5, y: 3.6, z: 0.9, n: 0, colors: [] as string[] });
    const line = new Line([P(2.5, 5.0), P(2.5, 7.0), P(3.9, 7.6)], 0.68);
    const runner = staff(w, 'runner', P(5.4, 3.0), 2.3);
    runner.data.name = L('Mensageiro de talões', 'Slip runner');
    const counterSpot = P(5.4, 3.0);
    const railSpot = P(9.9, 2.05);
    const doorIn = P(8.5, 2.5);
    w.add({ kind: 'plant', x: 7.2, y: 7 });
    w.add({ kind: 'bench', x: 10, y: 7.2, w: 2 });
    w.add({ kind: 'lamp', x: 11.5, y: 6 });

    interface Slip {
      n: number;
      color: string;
      tries: number;
      done?: boolean;
    }
    const pending: Slip[] = [];
    const seen = new Set<number>();
    const seenList: number[] = [];
    let orderNo = 40;
    let loseNext = false;
    let delivered = 0;
    let lostOrders = 0;
    let wasted = 0;
    let discarded = 0;
    let resends = 0;

    const showPending = () => {
      pendRail.tickets = pending.map((p) => ({ n: p.n, color: p.color, tries: p.tries }));
    };

    const trip = () => {
      let batch: Slip[] = [];
      let arrived: Slip[] = [];
      let stubs: Slip[] = [];
      runner.then(
        go(counterSpot),
        until(() => pending.length > 0),
        wait(0.6, 'work'),
        run(() => {
          batch = pending.slice(0, 3);
          if (atMost) pending.splice(0, batch.length);
          for (const b of batch) {
            if (b.tries > 0) {
              resends++;
              w.narrate(
                'resend',
                L(`Nenhum canhoto voltou para o nº ${b.n}: o mensageiro leva o mesmo talão outra vez (${b.tries + 1}ª viagem).`, `No stub came back for #${b.n}: the runner carries the same slip again (trip ${b.tries + 1}).`),
                L('Sem ack dentro do prazo, o produtor reenvia. Ele não sabe se a mensagem se perdeu ou se só a confirmação se perdeu.', 'Without an ack in time the producer resends. It can’t tell whether the message was lost or only the acknowledgement.'),
                'warn',
                10,
              );
            }
            b.tries++;
          }
          showPending();
          runner.hold('ticket', COLORS.white, String(batch.length));
        }),
        go(P(6.8, 2.5), P(7.7, 2.5)),
        run(() => {
          swing.open = true;
          arrived = [];
          for (const b of batch) {
            if (w.chance(0.12)) {
              w.puff('note', doorIn, 1.0, 4, 0.6);
              runner.say(L(`Ih! O talão ${b.n} voou!`, `Oops! Slip ${b.n} flew away!`), 1.8);
              if (atMost) {
                w.narrate(
                  'slip-lost',
                  L(`O talão nº ${b.n} voou na porta vai-e-vem. O mensageiro não volta para buscar: para a cozinha, esse pedido nunca existiu.`, `Slip #${b.n} flew off at the swinging door. The runner doesn’t go back for it: for the kitchen, that order never existed.`),
                  L('At-most-once: cada mensagem é enviada uma única vez. Perdeu, acabou — sem duplicatas, mas com pedidos perdidos.', 'At-most-once: each message is sent exactly once. Lost means gone — no duplicates, but lost orders.'),
                  'bad',
                  6,
                );
              } else {
                w.narrate(
                  'slip-lost-safe',
                  L(`O talão nº ${b.n} voou na porta, mas o caixa guardou a cópia: sem canhoto de volta, ele será levado de novo.`, `Slip #${b.n} flew off at the door, but the register kept a copy: with no stub back, it will be carried again.`),
                  L('At-least-once: o produtor mantém a mensagem até receber o ack; perdas no caminho são recuperadas pelo reenvio.', 'At-least-once: the producer keeps the message until it gets the ack; losses on the way are recovered by resending.'),
                  'info',
                  10,
                );
              }
            } else arrived.push(b);
          }
        }),
        go(doorIn, P(9.6, 2.5), railSpot),
        run(() => {
          swing.open = false;
          for (const b of arrived) (inRail.tickets as Ticket[]).push({ n: b.n, color: b.color, tries: b.tries });
          inRail.tickets = [...(inRail.tickets as Ticket[])];
          stubs = [...arrived];
          if (arrived.length) cook.say(L('Recebido! Toma os canhotos.', 'Got them! Here are the stubs.'), 1.4);
          runner.hold('ticket', COLORS.white, String(stubs.length));
        }),
        wait(0.6, 'hand'),
        go(P(9.6, 2.5), doorIn),
        run(() => {
          swing.open = true;
          const kept: Slip[] = [];
          const forced = loseNext && stubs.length > 0;
          if (forced) loseNext = false;
          for (const b of stubs) {
            if (forced || w.chance(0.14)) {
              w.puff('note', doorIn, 1.0, 3, 0.6);
              runner.say(L('O canhoto voou!', 'The stub flew away!'), 1.6);
              w.narrate(
                atMost ? 'stub-lost-most' : 'stub-lost',
                atMost
                  ? L(`O canhoto do nº ${b.n} voou, mas tanto faz: nesta casa ninguém confere canhoto.`, `The stub for #${b.n} flew away, but it doesn’t matter: nobody checks stubs here.`)
                  : L(`O canhoto do nº ${b.n} voou na porta. O talão chegou à chapa, mas o caixa não sabe disso e vai mandar de novo.`, `The stub for #${b.n} flew off at the door. The slip did reach the grill, but the register doesn’t know and will send it again.`),
                atMost
                  ? L('Sem confirmação não há reenvio: o remetente nunca sabe se a entrega aconteceu.', 'Without acknowledgements there is no resend: the sender never knows whether delivery happened.')
                  : L('Ack perdido: a mensagem foi processada, mas o produtor vai reenviá-la. É assim que nascem as duplicatas.', 'Lost ack: the message was processed, but the producer will resend it. This is how duplicates are born.'),
                'warn',
                6,
              );
            } else kept.push(b);
          }
          stubs = kept;
          runner.hold('ticket', COLORS.white, String(stubs.length));
        }),
        go(P(7.7, 2.5), P(6.8, 2.5), counterSpot),
        run(() => {
          swing.open = false;
          runner.drop();
          for (const b of stubs) {
            spike.n = (spike.n as number) + 1;
            spike.colors = [...(spike.colors as string[]), b.color].slice(-10);
            if (!atMost) {
              const k = pending.indexOf(b);
              if (k >= 0) pending.splice(k, 1);
            }
          }
          if (spike.n > 10) spike.n = 10;
          showPending();
        }),
        run(trip),
      );
    };
    trip();

    const cookNext = () => {
      const tks = inRail.tickets as Ticket[];
      if (!tks.length || cook.busy) return;
      const slots = warmer.slots as ({ fresh: number; color: string; n: number; dup?: boolean } | null)[];
      const free = slots.findIndex((x) => !x);
      if (free < 0) return;
      const tk = tks[0];
      const n = tk.n ?? 0;
      cook.now(
        go(railSpot),
        run(() => {
          tks.shift();
          inRail.tickets = [...tks];
          if (dedupe && seen.has(n)) {
            discarded++;
            cook.say(L(`O ${n} já está no quadro! Talão repetido, descarto.`, `#${n} is already on the board! Repeated slip, discarded.`), 2.2);
            w.puff('smoke', P(13.7, 2.8), 0.8, 2);
            w.narrate(
              'dedupe',
              L(`O chapeiro conferiu o quadro de talões: o nº ${n} já está na chapa. Jogou o talão repetido fora — nenhum hambúrguer a mais.`, `The grill cook checked the slip board: #${n} is already on the grill. He threw the repeated slip away — no extra burger.`),
              L('Effectively-once: a mensagem chegou duas vezes, mas o consumidor idempotente reconhece o id e não repete o efeito.', 'Effectively-once: the message arrived twice, but the idempotent consumer recognises the id and doesn’t repeat the effect.'),
              'good',
              6,
            );
            cook.now(go(cookHome));
            return;
          }
          const dup = seen.has(n);
          seen.add(n);
          seenList.push(n);
          cook.data.dup = dup;
          cook.hold('ticket', tk.color);
          if (dup) {
            w.narrate(
              'dup-cooked',
              L(`A chapa recebeu o talão nº ${n} pela segunda vez e está fazendo outro hambúrguer igual.`, `The grill got slip #${n} a second time and is making another identical burger.`),
              L('Duplicata processada por um consumidor não idempotente: o efeito colateral se repete (aqui, um lanche; na vida real, uma cobrança dupla).', 'Duplicate processed by a non-idempotent consumer: the side effect repeats (here a burger; in real life, a double charge).'),
              'bad',
              6,
            );
          }
        }),
        go(cookHome),
        run(() => {
          cook.drop();
          cook.data.cooking = 0.001;
        }),
        wait(2.3, 'work'),
        run(() => {
          cook.data.cooking = 0;
          cook.hold('burger');
        }),
        go(P(10.5 + (free % 3), 3.55)),
        run(() => {
          cook.drop();
          const sl = warmer.slots as ({ fresh: number; color: string; n: number; dup?: boolean } | null)[];
          const k = sl[free] ? sl.findIndex((x) => !x) : free;
          if (k >= 0) sl[k] = { fresh: 1, color: '#c98a4a', n, dup: !!cook.data.dup };
          cook.say(L(`Saiu o ${n}!`, `#${n} is up!`), 1.2);
        }),
        go(cookHome),
      );
    };

    w.narrate(
      'intro',
      atMost
        ? L('O mensageiro leva os talões do caixa até a chapa, passando pela porta vai-e-vem. Ele não espera canhoto nenhum.', 'The runner carries slips from the register to the grill, through the swinging door. He doesn’t wait for any stub.')
        : dedupe
          ? L('O mensageiro leva os talões e volta com os canhotos; sem canhoto, leva de novo. O chapeiro anota cada número no quadro ao lado da chapa.', 'The runner carries slips and returns with stubs; no stub, he carries again. The grill cook writes every number on the board by the grill.')
          : L('O mensageiro leva os talões e volta com os canhotos. O caixa só tira a cópia do grampo quando o canhoto volta.', 'The runner carries slips and comes back with stubs. The register only unclips the copy when the stub returns.'),
      L('O talão é a mensagem, o canhoto é a confirmação (ack); a porta vai-e-vem é a rede, que às vezes perde coisas.', 'The slip is the message, the stub is the acknowledgement (ack); the swinging door is the network, which sometimes loses things.'),
    );

    return {
      act(id) {
        if (id === 'lose') {
          loseNext = true;
          w.narrate(
            'force-lose',
            L('Na próxima volta, um vento na porta vai-e-vem vai levar os canhotos do mensageiro.', 'On the next return trip, a draught at the swinging door will blow the runner’s stubs away.'),
            L('Perda de ack injetada: as mensagens chegam, as confirmações não.', 'Ack loss injected: the messages arrive, the acknowledgements don’t.'),
            'warn',
            2,
          );
        }
      },
      tick(dt) {
        const waiting = w.actors.filter((a) => a.data.n && !a.data.left).length;
        for (let n = w.arrivals(dt, 0.55); n > 0; n--) {
          if (line.length >= 5 || waiting >= 9) continue;
          const c = s.customer();
          c.then(go(s.door, s.inside), run(() => line.join(c)), until(() => !!c.data.n));
        }
        reg.busy = !!cashier.data.busy;
        if (!cashier.data.busy) {
          const c = line.frontReady();
          if (c) {
            cashier.data.busy = true;
            c.pose = 'count';
            cashier.now(
              wait(1.3, 'work'),
              run(() => {
                const n = ++orderNo;
                const color = GROUP[n % GROUP.length];
                line.leave(c);
                c.pose = undefined;
                c.data.n = n;
                c.badge = color;
                c.data.name = L(`Talão nº ${n}`, `Slip #${n}`);
                w.puff('coin', P(2.5, 4.1), 1.1, 2);
                pending.push({ n, color, tries: 0 });
                showPending();
                c.then(go(P(c.x + 1, 5.6), P(w.between(9.2, 13.8), w.between(5.7, 6.9))), run(() => c.face(P(11.5, 4))));
                cashier.data.busy = false;
              }),
            );
          }
        }
        cookNext();
        const g = cook.data.cooking as number;
        if (g > 0) {
          cook.data.cooking = g + dt;
          griddle.patties = [{ c: Math.min(1, g / 2.5) }];
          if (w.chance(dt * 3)) w.puff('steam', P(12, 1.5), 1.1, 1);
        } else griddle.patties = [];

        // customers collect their number; orphans wilt and go to the bin
        const slots = warmer.slots as ({ fresh: number; color: string; n: number; dup?: boolean } | null)[];
        for (const a of w.actors) {
          const n = a.data.n as number | undefined;
          if (!n || a.data.left || a.data.picking || a.path.length) continue;
          const k = slots.findIndex((x) => x && x.n === n);
          if (k >= 0) {
            a.data.picking = true;
            const pick = P(10.5 + (k % 3), 5.4);
            a.now(
              go(pick),
              run(() => {
                const cur = slots.findIndex((x) => x && x.n === n);
                if (cur >= 0) slots[cur] = null;
                a.hold('burger');
                a.mood = 'happy';
                a.data.left = true;
                delivered++;
                s.out(a, [P(a.x, 6.2)]);
              }),
            );
            continue;
          }
          if (patience(w, a, 24, dt) && a.data.waited > 34) {
            a.data.left = true;
            const resent = mode !== 'no-maximo-uma';
            a.say(resent ? L('Está demorando demais, vou embora!', 'This is taking too long, I’m off!') : L('Meu pedido sumiu!', 'My order vanished!'), 2.2);
            lostOrders++;
            s.out(a);
            if (!seen.has(n)) w.narrate(
              'gave-up',
              resent
                ? L(`O cliente do talão nº ${n} cansou de esperar e foi embora: a via dele ainda estava a caminho da chapa, numa nova viagem.`, `The customer with slip #${n} got tired of waiting and left: his slip was still on its way to the grill, on another trip.`)
                : L(`O cliente do talão nº ${n} desistiu: a cozinha nunca recebeu o pedido dele.`, `The customer with slip #${n} gave up: the kitchen never received the order.`),
              resent
                ? L('“Pelo menos uma vez” garante que a mensagem chega, não que chega a tempo: cada reenvio soma espera, e um cliente com timeout pode desistir antes.', 'At-least-once guarantees the message arrives, not that it arrives in time: every resend adds waiting, and a client with a timeout may give up first.')
                : L('Mensagem perdida sem reenvio: o efeito nunca acontece e o cliente vê o erro.', 'Message lost with no resend: the effect never happens and the client sees the failure.'),
              'bad',
              8,
            );
          }
        }
        const owners = new Set(w.actors.filter((a) => a.data.n && !a.data.left).map((a) => a.data.n as number));
        slots.forEach((sl, k) => {
          if (!sl) return;
          const orphan = !owners.has(sl.n) || slots.some((o, j) => j < k && o && o.n === sl.n);
          if (!orphan) return;
          sl.fresh -= dt / 10;
          if (sl.fresh <= 0.05) {
            slots[k] = null;
            wasted++;
            w.puff('smoke', P(13.7, 2.9), 1, 3);
            w.narrate(
              'waste',
              L(`Ninguém veio buscar o segundo hambúrguer nº ${sl.n}: o dono já tinha levado o dele. Foi para o lixo.`, `Nobody came for the second burger #${sl.n}: its owner already took theirs. Into the bin it went.`),
              L('Custo do at-least-once sem deduplicação: trabalho e insumo desperdiçados — ou, num sistema real, cobrança dupla, e-mail duplo, estoque baixado duas vezes.', 'Cost of at-least-once without deduplication: wasted work and stock — or, in a real system, double charges, duplicate emails, stock decremented twice.'),
              'bad',
              8,
            );
          }
        });
        readyRail.tickets = slots.filter((x) => x).map((x) => ({ n: x!.n, color: x!.dup ? '#d6453d' : COLORS.lettuce }));
        if (slipBoard) slipBoard.lines = seenList.slice(-4).map((n) => ({ t: `nº ${n} ✓` }));

        w.stat('delivered', L('Pedidos entregues', 'Orders delivered'), delivered, 'good');
        if (atMost) w.stat('lost', L('Pedidos perdidos', 'Orders lost'), lostOrders, lostOrders ? 'bad' : undefined);
        else w.stat('resend', L('Talões levados de novo', 'Slips carried again'), resends, resends ? 'warn' : undefined);
        if (mode === 'pelo-menos-uma') w.stat('waste', L('Lanches repetidos no lixo', 'Duplicate burgers binned'), wasted, wasted ? 'bad' : undefined);
        if (dedupe) w.stat('disc', L('Talões repetidos descartados', 'Repeated slips discarded'), discarded, discarded ? 'good' : undefined);
        w.stat('pending', L('Talões sem canhoto', 'Slips without stub'), pending.length);
      },
    };
  },
};

// ------------------------------------------------------------------ event sourcing
export const bobina: ScenarioDef = {
  id: 'bobina',
  group: 'pedidos',
  icon: '🧻',
  title: L('A bobina que nunca usa borracha', 'The paper roll that never uses an eraser'),
  simulators: ['event-sourcing'],
  concepts: ['Event Sourcing', 'Log append-only', 'Projeção / read model', 'Replay', 'Evento de correção', 'Auditoria'],
  size: { w: 15, h: 10 },
  modes: [
    {
      id: 'lousa-com-borracha',
      label: L('Lousa com borracha', 'Chalkboard and eraser'),
      kitchen: L(
        'O único registro dos pedidos é a lousa da retirada. Quando o cliente troca algo, o caixa apaga e reescreve; quando o pedido sai, a linha é apagada. Se alguém reclamar depois, não sobra nada para conferir.',
        'The only record of orders is the pickup chalkboard. When a customer changes something the cashier erases and rewrites; when the order goes out, the line is wiped. If someone complains later, nothing is left to check.',
      ),
      system: L(
        'Estado mutável (CRUD): só o valor atual é guardado e cada atualização sobrescreve o anterior. Não há histórico, auditoria nem como reconstruir o que aconteceu.',
        'Mutable state (CRUD): only the current value is kept and each update overwrites the previous one. No history, no audit trail, no way to rebuild what happened.',
      ),
    },
    {
      id: 'bobina-continua',
      label: L('Bobina contínua', 'Continuous paper roll'),
      kitchen: L(
        'Cada fato vira uma linha nova na bobina de papel contínuo do caixa: “41 aberto”, “41 + batata”, “41 pago”, “41 trocou cheddar por prato”… Correção é linha nova, nunca borracha. A lousa da retirada é só um resumo que dá para apagar e refazer lendo a bobina.',
        'Every fact becomes a new line on the cashier’s continuous paper roll: “41 opened”, “41 + fries”, “41 paid”, “41 swapped cheddar for plain”… A correction is a new line, never an eraser. The pickup chalkboard is just a summary you can wipe and redo by reading the roll.',
      ),
      system: L(
        'Event Sourcing: grava-se a sequência imutável de eventos (log append-only) e o estado atual é derivado dela. Projeções (read models) podem ser descartadas e reconstruídas por replay.',
        'Event Sourcing: you store the immutable sequence of events (append-only log) and derive current state from it. Projections (read models) can be discarded and rebuilt by replay.',
      ),
    },
  ],
  actions: [
    { id: 'swap', icon: '🔁', label: L('Cliente troca o pedido', 'Customer changes the order') },
    { id: 'rebuild', icon: '🧽', label: L('Apagar a lousa e reconstruir pela bobina', 'Wipe the board and rebuild from the roll'), modes: ['bobina-continua'] },
  ],
  build(w, mode) {
    const roll = mode === 'bobina-continua';
    const s = shop(w, { room: { x: 1, y: 1, w: 13, d: 6 }, doorX: 7 });
    s.roomProp.zones = [{ x: 1, y: 1, w: 13, d: 2, floor: 'kitchen' }];
    counterRow(w, 8, 1, 6, 'x');
    const griddle = w.add<Prop>({ kind: 'griddle', x: 9, y: 1, w: 2, d: 1, patties: [] });
    const fryer = w.add<Prop>({ kind: 'fryer', x: 11, y: 1, busy: false });
    const cook = staff(w, 'cook', P(10, 2.2));
    const cookHome = P(10, 2.2);
    counterRow(w, 8, 3, 5, 'x', 'red');
    const trays = [8, 9, 10, 11, 12].map((x) => w.add<Prop>({ kind: 'tray', x, y: 3, z: 0.92, items: [] as string[], hidden: true, n: 0 }));
    w.add({ kind: 'sign', x: 9.3, y: 3, z: 1.75, len: 1.4, text: L('Retirada', 'Pickup'), color: '#c8433b' });

    counterRow(w, 2, 3, 4, 'x', 'red');
    const reg = w.add<Prop>({ kind: 'register', x: 3, y: 3, z: 0.9 });
    const cashierHome = P(3.5, 2.55);
    const cashier = staff(w, 'cashier', cashierHome);
    const paper = roll ? w.add<Prop>({ kind: 'roll', x: 1.4, y: 1, z: 2.3, len: 4.4, h: 1.6, lines: [] as (L | string)[], max: 12 }) : null;
    if (roll) w.add({ kind: 'sign', x: 2.6, y: 1, z: 0.45, len: 2, h: 0.24, text: L('Bobina do caixa', 'Register roll'), size: 6, hang: false });
    const board = w.add<Prop>({ kind: 'chalk', x: 6.05, y: 1, z: 0.95, len: 1.9, h: 1.35, title: roll ? L('Retirada (da bobina)', 'Pickup (from roll)') : L('Pedidos', 'Orders'), lines: [] });
    const line = new Line([P(3.5, 4.4), P(3.5, 6.3), P(5, 6.7)], 0.66);
    const tables = [P(12.8, 4.1), P(12.8, 5.6)].map((p) => w.add<Prop>({ kind: 'table', x: p.x, y: p.y, items: [] as string[] }));
    const eatSpot = (k: number) => P(13.75, k === 0 ? 4.65 : 6.15);
    const tableUsed: (Actor | null)[] = [null, null];
    const disputeSpot = P(5.6, 4.4);
    const helper = roll ? staff(w, 'runner', P(7.3, 2.4), 2.2) : null;
    if (helper) helper.data.name = L('Ajudante da lousa', 'Board helper');
    const helperHome = P(7.3, 2.4);
    w.add({ kind: 'lamp', x: 10, y: 5.2 });

    const BURGERS = [L('cheddar', 'cheddar'), L('prato', 'plain'), L('salada', 'salad'), L('bacon', 'bacon')];
    type K = 'open' | 'fries' | 'paid' | 'grill' | 'ready' | 'swap' | 'done' | 'fix';
    interface Ev {
      n: number;
      k: K;
      b?: number;
      from?: number;
      t: number;
    }
    interface Row {
      n: number;
      b: number;
      fries: boolean;
      st: 'open' | 'paid' | 'grill' | 'ready';
    }
    const evs: Ev[] = [];
    let shown = 0;
    let rebuilding = false;
    const slate = new Map<number, Row>();
    const ST = { open: L('aberto', 'open'), paid: L('pago', 'paid'), grill: L('na chapa', 'on grill'), ready: L('PRONTO', 'READY') };

    const evText = (e: Ev): L => {
      const h = clock(e.t);
      switch (e.k) {
        case 'open':
          return L(`${h} ${e.n} aberto (${BURGERS[e.b!].pt})`, `${h} ${e.n} opened (${BURGERS[e.b!].en})`);
        case 'fries':
          return L(`${h} ${e.n} + batata`, `${h} ${e.n} + fries`);
        case 'paid':
          return L(`${h} ${e.n} pago`, `${h} ${e.n} paid`);
        case 'grill':
          return L(`${h} ${e.n} na chapa`, `${h} ${e.n} on the grill`);
        case 'ready':
          return L(`${h} ${e.n} pronto`, `${h} ${e.n} ready`);
        case 'swap':
          return L(`${h} ${e.n} trocou ${BURGERS[e.from!].pt} por ${BURGERS[e.b!].pt}`, `${h} ${e.n} swapped ${BURGERS[e.from!].en} for ${BURGERS[e.b!].en}`);
        case 'done':
          return L(`${h} ${e.n} entregue`, `${h} ${e.n} handed out`);
        case 'fix':
          return L(`${h} ${e.n} batata entregue à parte`, `${h} ${e.n} fries handed separately`);
      }
    };
    const project = (list: Ev[]): Map<number, Row> => {
      const m = new Map<number, Row>();
      for (const e of list) {
        if (e.k === 'open') m.set(e.n, { n: e.n, b: e.b!, fries: false, st: 'open' });
        const r = m.get(e.n);
        if (!r) continue;
        if (e.k === 'fries') r.fries = true;
        if (e.k === 'paid' || e.k === 'grill' || e.k === 'ready') r.st = e.k;
        if (e.k === 'swap') r.b = e.b!;
        if (e.k === 'done') m.delete(e.n);
      }
      return m;
    };
    const rowsNow = (): Map<number, Row> => (roll ? project(evs.slice(0, shown)) : slate);
    const drawBoard = () => {
      const rows = [...rowsNow().values()].slice(-4);
      board.lines = rows.map((r) => ({
        t: L(`${r.n} ${BURGERS[r.b].pt}${r.fries ? ' + batata' : ''} · ${ST[r.st].pt}`, `${r.n} ${BURGERS[r.b].en}${r.fries ? ' + fries' : ''} · ${ST[r.st].en}`),
        c: r.st === 'ready' ? '#b8f0a8' : undefined,
      }));
    };
    /** Record a fact: a new line on the roll, or chalk on the only board. */
    const record = (e: Ev, erase = false) => {
      if (roll) {
        evs.push(e);
        paper!.lines = evs.flatMap((x) => [evText(x), '']);
        if (!rebuilding) shown = evs.length;
        w.puff('note', P(3.2, 1.3), 1.9, 1);
      } else {
        evs.push(e);
        if (e.k === 'open') slate.set(e.n, { n: e.n, b: e.b!, fries: false, st: 'open' });
        const r = slate.get(e.n);
        if (r) {
          if (e.k === 'fries') r.fries = true;
          if (e.k === 'paid' || e.k === 'grill' || e.k === 'ready') r.st = e.k;
          if (e.k === 'swap') r.b = e.b!;
          if (e.k === 'done') slate.delete(e.n);
        }
        if (erase || e.k === 'done' || e.k === 'swap') w.puff('chalk', P(7, 1.3), 1.6, 5);
      }
      drawBoard();
    };
    const factsOf = (n: number) => evs.filter((e) => e.n === n);

    let orderNo = 40;
    const kitchen: number[] = [];
    let resolved = 0;
    let blind = 0;
    let swaps = 0;

    const customerOf = (n: number) => w.actors.find((a) => a.data.n === n && !a.gone);

    const serve = (c: Actor) => {
      cashier.data.busy = true;
      const n = ++orderNo;
      const b = w.pick([0, 0, 1, 2, 3]);
      const fries = w.chance(0.55);
      c.data.n = n;
      c.pose = 'count';
      cashier.now(
        wait(0.7, 'work'),
        run(() => record({ n, k: 'open', b, t: w.t })),
        wait(0.5, 'work'),
        run(() => {
          if (fries) record({ n, k: 'fries', t: w.t });
        }),
        wait(0.6, 'work'),
        run(() => {
          record({ n, k: 'paid', t: w.t });
          kitchen.push(n);
          line.leave(c);
          c.pose = undefined;
          c.badge = GROUP[n % GROUP.length];
          c.data.name = L(`Pedido ${n}`, `Order ${n}`);
          c.data.waiting = true;
          w.puff('coin', P(3.5, 3.6), 1.1, 2);
          c.then(go(P(c.x + 0.8, 5), P(w.between(8.2, 11.6), w.between(4.6, 6.3))), run(() => c.face(P(7, 1))));
          if (roll) {
            w.narrate(
              'append',
              L(`O caixa acrescentou três linhas no fim da bobina para o pedido ${n}: aberto, ${fries ? 'batata, ' : ''}pago. Nada do que já estava escrito foi tocado.`, `The cashier appended lines at the end of the roll for order ${n}: opened, ${fries ? 'fries, ' : ''}paid. Nothing already written was touched.`),
              L('Cada evento é anexado ao final do log, em ordem, e nunca alterado. O log é a fonte da verdade.', 'Each event is appended to the end of the log, in order, and never modified. The log is the source of truth.'),
              'info',
              20,
            );
          }
          cashier.data.busy = false;
        }),
      );
    };

    const cookNext = () => {
      if (cook.busy || !kitchen.length) return;
      const spot = trays.findIndex((t) => t.hidden);
      if (spot < 0) return;
      const n = kitchen.shift()!;
      const row = (roll ? project(evs) : slate).get(n);
      if (!row) return;
      const forget = row.fries && w.chance(0.3);
      record({ n, k: 'grill', t: w.t });
      cook.now(
        go(cookHome),
        run(() => (cook.data.cooking = 0.001)),
        wait(2.6, 'work'),
        run(() => {
          cook.data.cooking = 0;
          cook.hold('burger');
        }),
        go(P(trays[spot].x + 0.5, 2.55)),
        run(() => {
          cook.drop();
          const tr = trays[spot];
          tr.items = row.fries && !forget ? ['burger', 'fries'] : ['burger'];
          tr.hidden = false;
          tr.n = n;
          const c = customerOf(n);
          if (c) c.data.forgot = forget;
          record({ n, k: 'ready', t: w.t });
          cook.say(L(`${n} pronto!`, `${n} ready!`), 1.2);
        }),
        go(cookHome),
      );
    };

    const settle = (c: Actor) => {
      const n = c.data.n as number;
      const legit = !!c.data.forgot;
      c.data.disputing = true;
      c.say(L(legit ? 'Eu pedi batata e não veio!' : 'Eu tinha pedido com batata!', legit ? 'I ordered fries and they never came!' : 'I had ordered fries with it!'), 2.4);
      c.now(go(disputeSpot), run(() => disputes.push(c)));
    };
    const disputes: Actor[] = [];
    const resolve = (c: Actor) => {
      const n = c.data.n as number;
      const legit = !!c.data.forgot;
      cashier.data.busy = true;
      cashier.face(c);
      if (roll) {
        cashier.now(
          go(P(3.2, 1.7)),
          run(() => (cashier.pose = 'count')),
          wait(1.8),
          run(() => {
            cashier.pose = undefined;
            const had = factsOf(n).some((e) => e.k === 'fries');
            resolved++;
            if (had) {
              cashier.say(L(`Está na bobina: “${n} + batata”. Já sai a sua batata!`, `It’s on the roll: “${n} + fries”. Your fries are coming!`), 2.6);
              record({ n, k: 'fix', t: w.t });
              c.hold('fries');
              c.mood = 'happy';
              w.narrate(
                'audit-ok',
                L(`O cliente ${n} reclamou da batata. O caixa desenrolou a bobina, achou “${n} + batata” e entregou a que faltava — anotando isso numa linha nova.`, `Customer ${n} complained about the fries. The cashier unrolled the paper, found “${n} + fries” and handed over the missing one — writing that down on a new line.`),
                L('Auditoria: o log responde exatamente o que foi pedido, pago e entregue, em que ordem. A correção vira mais um evento.', 'Audit: the log answers exactly what was ordered, paid and handed out, in which order. The correction becomes one more event.'),
                'good',
                8,
              );
            } else {
              const b = factsOf(n).find((e) => e.k === 'open');
              cashier.say(L(`Na bobina, o ${n} foi ${b ? BURGERS[b.b!].pt : 'lanche'} sem batata, pago às ${b ? clock(b.t) : '12:00'}.`, `On the roll, ${n} was ${b ? BURGERS[b.b!].en : 'a burger'} without fries, paid at ${b ? clock(b.t) : '12:00'}.`), 2.8);
              c.say(L('Ah, é verdade… foi mal!', 'Oh, right… my bad!'), 1.8);
              w.narrate(
                'audit-no',
                L(`O cliente ${n} jurou que tinha pedido batata. Na bobina, o pedido ${n} nunca teve batata — conversa encerrada com educação.`, `Customer ${n} swore he ordered fries. On the roll, order ${n} never had fries — conversation politely closed.`),
                L('Com o histórico completo, o sistema responde perguntas sobre o passado (“o que exatamente aconteceu?”) sem depender da memória de ninguém.', 'With the full history the system answers questions about the past (“what exactly happened?”) without relying on anyone’s memory.'),
                'good',
                8,
              );
            }
          }),
          wait(1.2),
          run(() => {
            s.out(c);
            c.data.left = true;
          }),
          go(cashierHome),
          run(() => (cashier.data.busy = false)),
        );
      } else {
        cashier.now(
          go(P(5.6, 2.3)),
          run(() => {
            cashier.face(P(7, 1));
            cashier.pose = 'count';
          }),
          wait(1.4),
          run(() => {
            cashier.pose = undefined;
            blind++;
            cashier.say(L(`O ${n} já foi apagado da lousa… Tome, devolvo a batata em dinheiro.`, `${n} was already wiped off the board… Here, I’ll refund the fries.`), 2.6);
            w.puff('coin', P(c.x, c.y), 1.1, 3);
            c.mood = legit ? 'angry' : 'happy';
            w.narrate(
              legit ? 'blind-legit' : 'blind-false',
              legit
                ? L(`O cliente ${n} tinha razão, mas a linha dele já foi apagada da lousa. O caixa devolveu dinheiro sem conseguir conferir nada.`, `Customer ${n} was right, but his line had already been wiped off the board. The cashier refunded without being able to check anything.`)
                : L(`O cliente ${n} não tinha pedido batata, mas não há como provar: a lousa só mostra o agora. O caixa devolveu dinheiro no escuro.`, `Customer ${n} never ordered fries, but there’s no way to prove it: the board only shows the present. The cashier refunded blind.`),
              L('Sem histórico, disputas viram palavra contra palavra: o estado atual não guarda como se chegou nele.', 'Without history, disputes become word against word: current state doesn’t record how it got there.'),
              'bad',
              8,
            );
          }),
          wait(1.2),
          run(() => {
            s.out(c);
            c.data.left = true;
          }),
          go(cashierHome),
          run(() => (cashier.data.busy = false)),
        );
      }
    };

    const rebuild = () => {
      const h = helper!;
      if (rebuilding || h.busy) return;
      rebuilding = true;
      h.now(
        go(P(4.6, 1.7)),
        run(() => {
          h.face(P(4, 1));
          h.pose = 'count';
          h.say(L('Lendo a bobina de cima a baixo…', 'Reading the roll top to bottom…'), 2);
        }),
        wait(1.8),
        run(() => {
          h.pose = undefined;
          h.hold('chalk');
        }),
        go(P(7, 1.7)),
        run(() => {
          shown = 0;
          board.lines = [];
          w.puff('chalk', P(7, 1.2), 1.6, 10, 0.8);
          h.face(P(7, 1));
          h.pose = 'work';
          w.narrate(
            'rebuild',
            L('O ajudante apagou a lousa inteira e agora reescreve o quadro relendo a bobina, linha por linha, do primeiro pedido do dia até o último.', 'The helper wiped the whole board and is now rewriting it by rereading the roll, line by line, from the first order of the day to the last.'),
            L('Replay: a projeção é descartada e recalculada do zero aplicando todos os eventos em ordem. Projeções novas podem nascer da mesma forma.', 'Replay: the projection is discarded and recomputed from scratch by applying every event in order. New projections can be born the same way.'),
            'info',
            4,
          );
        }),
        until((dt) => {
          h.data.acc = ((h.data.acc as number) ?? 0) + dt;
          if (h.data.acc > 0.22) {
            h.data.acc = 0;
            shown = Math.min(evs.length, shown + 2);
            drawBoard();
            w.puff('chalk', P(6.4 + w.random() * 1.2, 1.15), 1.7, 1);
          }
          return shown >= evs.length;
        }),
        run(() => {
          rebuilding = false;
          h.pose = undefined;
          h.drop();
          h.say(L('Lousa refeita pela bobina — igualzinha!', 'Board rebuilt from the roll — identical!'), 2);
          w.narrate(
            'rebuilt',
            L(`A lousa voltou exatamente como estava: ${evs.length} linhas de bobina lidas, nenhuma informação perdida.`, `The board is back exactly as it was: ${evs.length} roll lines read, no information lost.`),
            L('Como o estado é função pura dos eventos, reconstruir sempre dá o mesmo resultado. Com logs longos, snapshots periódicos evitam reler tudo.', 'Because state is a pure function of the events, rebuilding always yields the same result. With long logs, periodic snapshots avoid rereading everything.'),
            'good',
            4,
          );
        }),
        go(helperHome),
      );
    };

    w.narrate(
      'intro',
      roll
        ? L('Cada coisa que acontece com um pedido vira uma linha nova na bobina de papel contínuo do caixa. A lousa da retirada é só um resumo copiado dela.', 'Everything that happens to an order becomes a new line on the cashier’s continuous paper roll. The pickup board is just a summary copied from it.')
        : L('O único registro dos pedidos é a lousa da retirada: o caixa escreve, apaga e reescreve conforme os pedidos mudam.', 'The only record of orders is the pickup board: the cashier writes, erases and rewrites as orders change.'),
      roll
        ? L('Event Sourcing: o log de eventos é a fonte da verdade; a lousa é uma projeção derivada.', 'Event Sourcing: the event log is the source of truth; the board is a derived projection.')
        : L('Estado mutável: cada atualização sobrescreve a anterior; o histórico não existe.', 'Mutable state: each update overwrites the previous one; history doesn’t exist.'),
    );

    return {
      act(id) {
        if (id === 'rebuild' && helper) rebuild();
        if (id === 'swap') {
          const cands = w.actors.filter((a) => a.data.waiting && !a.data.left && !a.data.swapped && !a.path.length);
          const c = cands.find((a) => kitchen.includes(a.data.n as number)) ?? cands[0];
          if (!c) return;
          c.data.swapped = true;
          const n = c.data.n as number;
          const row = (roll ? project(evs) : slate).get(n);
          if (!row) return;
          const from = row.b;
          const to = from === 1 ? 0 : 1;
          c.now(
            go(disputeSpot),
            run(() => c.say(L(`Troca o ${BURGERS[from].pt} por ${BURGERS[to].pt}, por favor!`, `Swap the ${BURGERS[from].en} for ${BURGERS[to].en}, please!`), 2)),
            wait(1.2, 'talk'),
            run(() => {
              swaps++;
              record({ n, k: 'swap', b: to, from, t: w.t }, true);
              cashier.say(roll ? L('Anotado numa linha nova!', 'Written on a new line!') : L('Apaguei e reescrevi.', 'Erased and rewrote it.'), 1.6);
              w.narrate(
                roll ? 'swap-roll' : 'swap-slate',
                roll
                  ? L(`O cliente ${n} trocou ${BURGERS[from].pt} por ${BURGERS[to].pt}. O caixa não rasurou nada: escreveu “${n} trocou ${BURGERS[from].pt} por ${BURGERS[to].pt}” no fim da bobina.`, `Customer ${n} swapped ${BURGERS[from].en} for ${BURGERS[to].en}. The cashier crossed nothing out: he wrote “${n} swapped ${BURGERS[from].en} for ${BURGERS[to].en}” at the end of the roll.`)
                  : L(`O cliente ${n} trocou ${BURGERS[from].pt} por ${BURGERS[to].pt}. O caixa passou a borracha e reescreveu a linha: ninguém mais sabe que um dia foi ${BURGERS[from].pt}.`, `Customer ${n} swapped ${BURGERS[from].en} for ${BURGERS[to].en}. The cashier wiped the line and rewrote it: nobody can tell it was ever ${BURGERS[from].en}.`),
                roll
                  ? L('Mudanças são novos eventos; o evento antigo continua no log. O estado atual é a dobra (fold) de todos eles.', 'Changes are new events; the old event stays in the log. Current state is the fold of all of them.')
                  : L('Atualização no lugar (update in-place): o valor anterior é perdido para sempre.', 'In-place update: the previous value is lost forever.'),
                roll ? 'info' : 'warn',
                3,
              );
            }),
            go(P(w.between(8.2, 11.6), w.between(4.4, 6.3))),
          );
        }
      },
      tick(dt) {
        const waiting = w.actors.filter((a) => a.data.waiting && !a.data.left).length;
        for (let n = w.arrivals(dt, 0.6); n > 0; n--) {
          if (line.length >= 5 || waiting >= 8) continue;
          const c = s.customer();
          c.then(go(s.door, s.inside), run(() => line.join(c)), until(() => !!c.data.waiting));
        }
        reg.busy = !!cashier.data.busy;
        if (!cashier.data.busy) {
          const d = disputes.shift();
          if (d) resolve(d);
          else {
            const c = line.frontReady();
            if (c) serve(c);
          }
        }
        cookNext();
        const g = cook.data.cooking as number;
        if (g > 0) {
          cook.data.cooking = g + dt;
          griddle.patties = [{ c: Math.min(1, g / 2.8) }];
        } else griddle.patties = [];
        fryer.busy = g > 0;

        // customers read the board and collect when their line says ready
        const rows = rowsNow();
        for (const a of w.actors) {
          if (!a.data.waiting || a.data.left || a.data.picking || a.data.disputing || a.path.length) continue;
          const n = a.data.n as number;
          const k = trays.findIndex((t) => !t.hidden && t.n === n);
          if (k < 0 || rows.get(n)?.st !== 'ready') continue;
          a.data.picking = true;
          const tr = trays[k];
          a.now(
            go(P(tr.x + 0.5, 4.4)),
            run(() => {
              tr.hidden = true;
              tr.n = 0;
              a.hold((tr.items as string[]).includes('fries') ? 'tray' : 'burger');
              record({ n, k: 'done', t: w.t });
              const free = tableUsed.findIndex((x) => !x);
              if (free < 0) {
                a.data.left = true;
                a.mood = 'happy';
                s.out(a, [P(a.x, 5.2)]);
                return;
              }
              tableUsed[free] = a;
              a.now(
                go(eatSpot(free)),
                run(() => {
                  a.drop();
                  tables[free].items = ['burger'];
                  a.face(P(13.3, free === 0 ? 4.6 : 6.1));
                }),
                wait(3.5, 'eat'),
                run(() => {
                  tables[free].items = [];
                  tableUsed[free] = null;
                  if (a.data.forgot || w.chance(0.25)) settle(a);
                  else {
                    a.data.left = true;
                    a.mood = 'happy';
                    s.out(a);
                  }
                }),
              );
            }),
          );
        }
        for (const a of w.actors) {
          if (a.data.waiting && !a.data.left && !a.data.picking && a.path.length === 0 && patience(w, a, 30, dt) && a.data.waited > 44) {
            a.data.left = true;
            s.out(a);
          }
        }
        if (roll && evs.length > 0 && !rebuilding) {
          w.narrate(
            'projection',
            L('Os clientes olham a lousa da retirada, mas quem manda é a bobina: a lousa é só um resumo copiado dela.', 'Customers look at the pickup board, but the roll is what counts: the board is just a summary copied from it.'),
            L('A lousa é uma projeção (read model): uma visão derivada dos eventos, otimizada para leitura, que pode ser descartada e recalculada.', 'The board is a projection (read model): a view derived from the events, optimised for reading, that can be discarded and recomputed.'),
            'info',
            40,
          );
        }

        w.stat('lines', roll ? L('Linhas na bobina', 'Lines on the roll') : L('Linhas na lousa', 'Lines on the board'), roll ? evs.length : slate.size);
        w.stat('swaps', L('Trocas de pedido', 'Order changes'), swaps);
        if (roll) w.stat('resolved', L('Reclamações conferidas na bobina', 'Complaints checked on the roll'), resolved, resolved ? 'good' : undefined);
        else w.stat('blind', L('Devoluções sem prova', 'Refunds without proof'), blind, blind ? 'bad' : undefined);
      },
    };
  },
};

// ---------------------------------------------------------------------------
// 6. CQRS — the order book takes writes; a lagging number board serves reads
// ---------------------------------------------------------------------------
export const painelSenhas: ScenarioDef = {
  id: 'painel-senhas',
  group: 'pedidos',
  icon: '📟',
  title: L('O painel de senhas do salão', 'The dining-room number board'),
  simulators: ['cqrs'],
  concepts: ['CQRS', 'Comando vs consulta', 'Read model', 'Projeção assíncrona', 'Consistência eventual', 'Escalar leituras'],
  size: { w: 16, h: 11 },
  modes: [
    {
      id: 'tudo-no-caixa',
      label: L('Tudo no caixa', 'Everything at the register'),
      kitchen: L(
        'Não há painel. Quem quer saber se o lanche saiu volta para a fila do caixa e pergunta; o caixa larga os pedidos, vai espiar a estufa e volta com a resposta. Cada pergunta segura quem só queria fazer um pedido novo.',
        'There is no board. Anyone who wants to know if their food is out goes back to the register line and asks; the cashier drops the orders, goes to peek at the warmer and comes back with the answer. Every question holds up people who just wanted to order.',
      ),
      system: L(
        'Um único modelo atende comandos (escritas) e consultas (leituras). As leituras disputam o mesmo recurso que as escritas: sob muita consulta, o lado que grava fica lento, e não dá para escalar um sem o outro.',
        'A single model serves commands (writes) and queries (reads). Reads compete for the same resource as writes: under heavy querying the write side slows down, and you cannot scale one without the other.',
      ),
    },
    {
      id: 'painel-separado',
      label: L('Painel separado', 'Separate number board'),
      kitchen: L(
        'O caixa só anota pedidos no livro. Um ajudante olha a estufa de tempos em tempos e copia os números prontos para um painel alto que o salão inteiro enxerga. Muita gente lê o painel ao mesmo tempo sem atrapalhar o caixa — só que ele mostra o que estava pronto alguns segundos atrás.',
        'The cashier only writes orders in the book. Every so often a helper checks the warmer and copies the ready numbers onto a high board the whole room can see. Lots of people read the board at once without bothering the cashier — but it shows what was ready a few seconds ago.',
      ),
      system: L(
        'CQRS: o lado de comandos (write model) é separado do lado de consultas (read model). Uma projeção assíncrona copia as mudanças para um modelo otimizado para leitura; as leituras escalam à vontade, ao custo de consistência eventual.',
        'CQRS: the command side (write model) is separated from the query side (read model). An asynchronous projection copies changes into a read-optimised model; reads scale freely at the cost of eventual consistency.',
      ),
    },
  ],
  actions: [{ id: 'lotacao', icon: '👥', label: L('Lotação no salão', 'Packed dining room') }],
  build(w, mode) {
    const split = mode === 'painel-separado';
    const s = shop(w, { room: { x: 1, y: 1, w: 14, d: 7 }, doorX: 8.5 });
    s.roomProp.zones = [{ x: 8, y: 1, w: 7, d: 2, floor: 'kitchen' }];

    counterRow(w, 8, 1, 7, 'x');
    const grills = [w.add<Prop>({ kind: 'griddle', x: 9, y: 1, w: 2, d: 1, patties: [] }), w.add<Prop>({ kind: 'griddle', x: 12, y: 1, w: 2, d: 1, patties: [] })];
    const fryer = w.add<Prop>({ kind: 'fryer', x: 11, y: 1, busy: false });
    const cookHomes = [P(10, 2.2), P(13, 2.2)];
    const cooks = [staff(w, 'cook', cookHomes[0]), staff(w, 'fryer', cookHomes[1])];
    counterRow(w, 8, 3, 7, 'x', 'red');
    const estufa = w.add<Prop>({ kind: 'estufa', x: 10, y: 3, w: 3, d: 1, z: 0.9, slots: Array(6).fill(null), cols: 3, flash: -1 });
    const slotN: number[] = Array(6).fill(0);
    const reserved: boolean[] = Array(6).fill(false);
    const slotX = (k: number) => 10.15 + ((k % 3) + 0.5) * 0.9;
    w.add({ kind: 'sign', x: 13.2, y: 3, z: 1.45, len: 1.6, text: L('Retirada', 'Pickup'), color: '#c8433b' });
    const panel = split ? w.add<Prop>({ kind: 'panel', x: 8.2, y: 3, z: 1.95, len: 3.6, h: 0.6, title: L('Prontos', 'Ready'), numbers: [] as number[], max: 4, flash: -9 }) : null;

    counterRow(w, 2, 3, 4, 'x', 'red');
    const reg = w.add<Prop>({ kind: 'register', x: 3, y: 3, z: 0.9 });
    const book = w.add<Prop>({ kind: 'book', x: 4.4, y: 3, z: 0.9, color: '#7a3b2e', lines: 0, label: L('Pedidos', 'Orders') });
    const cashierHome = P(3.5, 2.55);
    const cashier = staff(w, 'cashier', cashierHome);
    const peek = P(7.3, 2.55);
    const line = new Line([P(3.5, 4.3), P(3.5, 6.5), P(6.5, 6.5)], 0.66);
    const helperHome = P(8.7, 2.5);
    const helper = split ? staff(w, 'runner', helperHome, 2.2) : null;
    if (helper) helper.data.name = L('Ajudante do painel', 'Board helper');
    w.add({ kind: 'plant', x: 1.6, y: 7.2 });
    w.add({ kind: 'plant', x: 14.4, y: 7.2 });
    w.add({ kind: 'lamp', x: 11, y: 5.6 });

    const hallSpot = () => P(w.between(8.8, 14.2), w.between(5.1, 7.2));
    const readyAt = new Map<number, number>();
    const kitchen: number[] = [];
    let orderNo = 40;
    let served = 0;
    let questions = 0;
    let gaveUp = 0;
    let reads = 0;
    let recentReads: number[] = [];
    let newWait = 0;
    let lag = 0;
    let wasted = 0;

    const owner = (n: number) => w.actors.find((a) => a.data.n === n && !a.gone && !a.data.left);
    const newOrder = (): number => {
      const n = ++orderNo;
      kitchen.push(n);
      book.lines = Math.min(12, ((book.lines as number) ?? 0) + 1);
      return n;
    };
    const wait4 = (a: Actor, n: number) => {
      a.badge = GROUP[n % GROUP.length];
      a.data.n = n;
      a.data.name = L(`Senha ${n}`, `Number ${n}`);
      a.data.waiting = true;
      a.data.since = w.t;
      a.data.askAt = w.t + w.between(8, 12);
      a.data.lookAt = w.t + w.between(0.5, 2);
    };

    const pickup = (a: Actor, k: number, how: 'board' | 'told') => {
      a.data.picking = true;
      a.data.waiting = false;
      a.now(
        go(P(slotX(k), 4.5)),
        run(() => {
          a.face(P(slotX(k), 3));
          if (slotN[k] !== a.data.n) {
            a.data.picking = false;
            a.data.waiting = true;
            a.then(go(hallSpot()));
            return;
          }
          (estufa.slots as unknown[])[k] = null;
          slotN[k] = 0;
          a.hold('bag', a.badge);
          a.mood = 'happy';
          a.data.left = true;
          served++;
          if (how === 'board') {
            w.narrate(
              'pickup-board',
              L(`O cliente da senha ${a.data.n} viu o número no painel e foi direto à retirada, sem perguntar nada a ninguém.`, `The customer with number ${a.data.n} saw it on the board and went straight to pickup, without asking anyone.`),
              L('O cliente consulta o read model, uma visão feita sob medida para leitura, e não o serviço que processa os comandos.', 'The customer queries the read model, a view tailored for reading, not the service that processes commands.'),
              'good',
              16,
            );
          }
          s.out(a, [P(a.x, 5.5)]);
        }),
      );
    };

    const serve = (c: Actor) => {
      cashier.data.busy = true;
      cashier.face(c);
      const sample = w.t - ((c.data.joinedAt as number) ?? w.t);
      newWait = newWait ? newWait * 0.7 + sample * 0.3 : sample;
      c.pose = 'count';
      cashier.now(
        wait(0.6, 'talk'),
        wait(0.6, 'work'),
        run(() => {
          const n = newOrder();
          line.leave(c);
          c.pose = undefined;
          wait4(c, n);
          w.puff('coin', P(3.5, 3.6), 1.1, 2);
          cashier.say(L(`Senha ${n}!`, `Number ${n}!`), 1.2);
          c.then(go(P(c.x + 0.6, 5.2), hallSpot()), run(() => c.face(P(10, 3))));
          cashier.data.busy = false;
        }),
      );
    };

    const answer = (a: Actor) => {
      cashier.data.busy = true;
      const n = a.data.n as number;
      questions++;
      a.say(L(`O ${n} já saiu?`, `Is ${n} out yet?`), 1.6);
      const behind = line.members.filter((m) => m.data.kind === 'new').length;
      cashier.now(
        wait(0.4, 'talk'),
        run(() => cashier.say(L('Deixa eu ver na cozinha…', 'Let me check the kitchen…'), 1.4)),
        go(peek),
        run(() => {
          cashier.face(P(11, 3));
          cashier.pose = 'count';
        }),
        wait(0.8),
        run(() => (cashier.pose = undefined)),
        go(cashierHome),
        run(() => {
          cashier.face(a);
          line.leave(a);
          a.data.kind = undefined;
          const k = slotN.indexOf(n);
          if (k >= 0) {
            cashier.say(L('Já saiu! Pode retirar.', 'It’s out! Go pick it up.'), 1.6);
            const sat = w.t - (readyAt.get(n) ?? w.t);
            pickup(a, k, 'told');
            if (sat > 6) {
              w.narrate(
                'cold',
                L(`O lanche ${n} ficou ${Math.round(sat)} s pronto na estufa, esfriando, porque o dono só ficou sabendo quando chegou a vez dele na fila do caixa.`, `Order ${n} sat ready in the warmer for ${Math.round(sat)} s, getting cold, because its owner only found out when his turn came in the register line.`),
                L('Sem um modelo de leitura, o cliente só descobre o estado perguntando de novo e de novo (polling) ao mesmo serviço que grava.', 'Without a read model, the client only learns the state by asking again and again (polling) the same service that does the writes.'),
                'warn',
                14,
              );
            }
          } else {
            cashier.say(L('Ainda não…', 'Not yet…'), 1.4);
            a.think('😒', 1);
            a.data.askAt = w.t + w.between(7, 11);
            a.then(go(P(a.x + 0.6, 5.2), hallSpot()));
          }
          cashier.data.busy = false;
        }),
      );
      w.narrate(
        'ask',
        L(`O cliente da senha ${n} voltou para a fila do caixa só para perguntar se o lanche saiu. O caixa larga os pedidos e vai espiar a estufa.`, `The customer with number ${n} went back into the register line just to ask whether his food is out. The cashier stops taking orders and goes to peek at the warmer.`),
        L('Uma consulta passando pelo mesmo caminho dos comandos: o modelo de escrita gasta tempo respondendo leituras.', 'A query going through the same path as commands: the write model spends its time answering reads.'),
        'warn',
        14,
      );
      if (behind >= 2) {
        w.narrate(
          'blocked',
          L(`Na fila do caixa há ${behind} pessoas querendo fazer pedido, presas atrás de quem só quer saber se o lanche saiu.`, `There are ${behind} people in the register line wanting to order, stuck behind people who only want to know if their food is out.`),
          L('Contenção: a carga de leitura degrada as escritas. Sem separar os dois lados, não dá para escalar as leituras sem mexer no caixa.', 'Contention: read load degrades writes. Without separating the two sides, you cannot scale reads without touching the register.'),
          'bad',
          18,
        );
      }
    };

    const cookTick = (i: number, dt: number) => {
      const ck = cooks[i];
      const g = ck.data.cooking as number;
      if (g > 0) {
        ck.data.cooking = g + dt;
        grills[i].patties = [{ c: Math.min(1, g / 2.4) }, { c: Math.min(1, g / 2.6) }];
      } else grills[i].patties = [];
      if (ck.busy || !kitchen.length) return;
      const k = slotN.findIndex((v, j) => v === 0 && !reserved[j]);
      if (k < 0) {
        if (!split) ck.think('🫠', 1.2);
        return;
      }
      const n = kitchen.shift()!;
      reserved[k] = true;
      ck.now(
        go(cookHomes[i]),
        run(() => (ck.data.cooking = 0.001)),
        wait(2.4, 'work'),
        run(() => {
          ck.data.cooking = 0;
          ck.hold('burger');
        }),
        go(P(slotX(k), 2.5)),
        run(() => {
          ck.drop();
          reserved[k] = false;
          if (!owner(n)) return;
          (estufa.slots as unknown[])[k] = { fresh: 1, color: GROUP[n % GROUP.length] };
          slotN[k] = n;
          estufa.flash = k;
          readyAt.set(n, w.t);
        }),
        go(cookHomes[i]),
      );
    };

    /** The helper reads the warmer, then writes what he saw on the board: always a little behind. */
    const helperLoop = () => {
      const h = helper!;
      if (h.busy) return;
      let seen: number[] = [];
      h.now(
        go(P(11.4, 2.5)),
        run(() => {
          h.face(P(11.4, 3));
          h.pose = 'count';
        }),
        wait(0.7),
        run(() => {
          h.pose = undefined;
          seen = slotN.filter((v) => v > 0).sort((a, b) => (readyAt.get(a) ?? 0) - (readyAt.get(b) ?? 0));
          h.hold('clipboard');
        }),
        go(helperHome),
        run(() => h.face(P(9, 3))),
        wait(0.6, 'work'),
        run(() => {
          h.drop();
          const before = (panel!.numbers as number[]).slice();
          panel!.numbers = seen;
          const fresh = seen.filter((n) => !before.includes(n));
          if (fresh.length) {
            panel!.flash = w.t;
            const l = fresh.map((n) => w.t - (readyAt.get(n) ?? w.t));
            lag = l.reduce((x, y) => x + y, 0) / l.length;
          }
          w.puff('note', P(9.6, 3.2), 2.4, 1);
          w.narrate(
            'copy',
            L('O ajudante olhou a estufa, anotou os números prontos e atualizou o painel. O caixa nem parou de anotar pedidos.', 'The helper looked at the warmer, noted the ready numbers and updated the board. The cashier never stopped taking orders.'),
            L('Projeção assíncrona: um processo à parte lê o que mudou no lado de escrita e atualiza o read model.', 'Asynchronous projection: a separate process reads what changed on the write side and updates the read model.'),
            'info',
            40,
          );
        }),
        wait(1.4 - Math.min(1, w.rush * 0.4)),
      );
    };

    w.narrate(
      'intro',
      split
        ? L('O caixa só anota pedidos. Quem espera olha para o painel alto de números prontos, que um ajudante atualiza a cada poucos segundos.', 'The cashier only takes orders. People waiting look at the high board of ready numbers, which a helper updates every few seconds.')
        : L('Não há painel: quem quiser saber do lanche tem que voltar à fila do caixa e perguntar.', 'There is no board: whoever wants news about their food has to go back to the register line and ask.'),
      split
        ? L('CQRS: comandos vão para o write model (livro); consultas vão para um read model separado (painel).', 'CQRS: commands go to the write model (book); queries go to a separate read model (board).')
        : L('Leituras e escritas no mesmo modelo, competindo pelo mesmo recurso.', 'Reads and writes on the same model, competing for the same resource.'),
    );

    return {
      act(id) {
        if (id !== 'lotacao') return;
        const crowd = w.actors.filter((a) => a.role === 'customer' && !a.gone).length;
        const k = Math.max(0, Math.min(8, 24 - crowd));
        if (!k) return;
        for (let i = 0; i < k; i++) {
          const c = s.customer();
          const n = newOrder();
          c.data.phone = true;
          c.then(
            go(s.door, s.inside),
            run(() => {
              wait4(c, n);
              c.data.askAt = w.t + w.between(1, 5);
              c.then(go(hallSpot()), run(() => c.face(P(10, 3))));
            }),
          );
        }
        w.narrate(
          'lotacao',
          L(`Chegaram ${k} pessoas de uma vez com pedidos feitos por telefone, já anotados no livro. Agora todas querem saber quando o lanche sai.`, `${k} people arrived at once with phone orders already written in the book. Now all of them want to know when their food is out.`),
          split
            ? L('Pico de leitura: o read model absorve as consultas; o lado de escrita nem percebe.', 'Read spike: the read model absorbs the queries; the write side does not even notice.')
            : L('Pico de leitura no mesmo modelo que grava: as consultas vão travar as escritas.', 'Read spike on the same model that writes: the queries are about to choke the writes.'),
          split ? 'info' : 'warn',
          2,
        );
      },
      tick(dt) {
        const crowd = w.actors.filter((a) => a.role === 'customer' && !a.gone).length;
        for (let n = w.arrivals(dt, 0.75); n > 0; n--) {
          if (crowd >= 22) continue;
          const c = s.customer();
          c.then(
            go(s.door, s.inside),
            run(() => {
              if (line.length >= 9) {
                gaveUp++;
                c.think('😩', 1.5);
                c.mood = 'sad';
                c.data.left = true;
                s.out(c);
                return;
              }
              c.data.kind = 'new';
              c.data.joinedAt = w.t;
              line.join(c);
            }),
          );
        }

        reg.busy = !!cashier.data.busy;
        if (!cashier.data.busy) {
          const c = line.frontReady();
          if (c) {
            if (c.data.kind === 'ask') answer(c);
            else serve(c);
          }
        }
        cookTick(0, dt);
        cookTick(1, dt);
        fryer.busy = cooks.some((c) => (c.data.cooking as number) > 0);
        if (helper) helperLoop();

        const slots = estufa.slots as ({ fresh: number; color?: string } | null)[];
        slots.forEach((sl, k) => {
          if (!sl) return;
          sl.fresh = Math.max(0.05, sl.fresh - dt / 45);
          if (!owner(slotN[k])) {
            slots[k] = null;
            slotN[k] = 0;
            wasted++;
            w.puff('smoke', P(slotX(k), 3.4), 1.2, 2);
          }
        });
        if (typeof estufa.flash === 'number' && estufa.flash >= 0 && w.chance(dt / 1.2)) estufa.flash = -1;

        recentReads = recentReads.filter((t) => w.t - t < 5);
        const shown = (panel?.numbers as number[] | undefined) ?? [];
        for (const a of w.actors) {
          if (!a.data.waiting || a.data.left || a.data.picking || a.gone) continue;
          const n = a.data.n as number;
          if (w.t - (a.data.since as number) > 60 && !line.has(a)) {
            a.data.left = true;
            a.data.waiting = false;
            a.mood = 'angry';
            a.say(L('Cansei de esperar!', 'I’m done waiting!'), 1.6);
            gaveUp++;
            const q = kitchen.indexOf(n);
            if (q >= 0) kitchen.splice(q, 1);
            s.out(a, [P(a.x, 5.5)]);
            w.narrate(
              'gave-up',
              L(`O cliente da senha ${n} cansou de esperar e foi embora.`, `The customer with number ${n} got tired of waiting and left.`),
              L('Tempo de resposta alto vira desistência: o usuário abandona antes do resultado chegar.', 'High response time turns into abandonment: the user leaves before the result arrives.'),
              'bad',
              20,
            );
            continue;
          }
          if (a.path.length || a.script.length || line.has(a)) continue;
          if (split) {
            if (w.t < (a.data.lookAt as number)) continue;
            a.data.lookAt = w.t + w.between(2, 3.5);
            a.face(P(10, 3));
            a.think('👀', 0.8);
            reads++;
            recentReads.push(w.t);
            const k = slotN.indexOf(n);
            if (shown.includes(n) && k >= 0) pickup(a, k, 'board');
            else if (k >= 0 && w.t - (readyAt.get(n) ?? w.t) > 2.5) {
              w.narrate(
                'lag',
                L(`O lanche ${n} já está na estufa, mas o painel ainda não mostra: o ajudante só atualiza a cada poucos segundos.`, `Order ${n} is already in the warmer, but the board doesn’t show it yet: the helper only updates every few seconds.`),
                L('Consistência eventual: o read model fica alguns segundos atrás do write model, e depois alcança.', 'Eventual consistency: the read model lags a few seconds behind the write model, then catches up.'),
                'warn',
                22,
              );
            }
          } else if (w.t >= (a.data.askAt as number)) {
            if (line.length >= 9) {
              a.data.askAt = w.t + 3;
              continue;
            }
            a.data.kind = 'ask';
            line.join(a);
          }
        }
        if (split && recentReads.length >= 8) {
          w.narrate(
            'many',
            L(`Em poucos segundos, ${recentReads.length} olhadas no painel — e a fila do caixa continuou andando no mesmo ritmo.`, `${recentReads.length} glances at the board in a few seconds — and the register line kept moving at the same pace.`),
            L('Leituras escalam de forma independente: muitos leitores no read model não pesam no lado de escrita.', 'Reads scale independently: many readers on the read model put no load on the write side.'),
            'good',
            24,
          );
        }

        const askers = line.members.filter((m) => m.data.kind === 'ask').length;
        w.stat('served', L('Lanches retirados', 'Orders picked up'), served, 'good');
        w.stat('wait', L('Espera para pedir', 'Wait to order'), `${newWait.toFixed(1)} s`, newWait > 12 ? 'bad' : undefined);
        if (split) {
          w.stat('reads', L('Olhadas no painel', 'Board glances'), reads);
          w.stat('lag', L('Atraso do painel', 'Board delay'), `${lag.toFixed(1)} s`, lag > 6 ? 'warn' : undefined);
        } else {
          w.stat('questions', L('Perguntas no caixa', 'Questions at the register'), questions, questions ? 'warn' : undefined);
          w.stat('askers', L('Na fila só para perguntar', 'In line just to ask'), askers, askers >= 3 ? 'bad' : undefined);
        }
        w.stat('gaveUp', L('Desistiram', 'Gave up'), gaveUp, gaveUp ? 'bad' : undefined);
        if (wasted) w.stat('wasted', L('Lanches sem dono', 'Unclaimed orders'), wasted, 'bad');
      },
    };
  },
};

// ---------------------------------------------------------------------------
// 7. CDC — the stock keeper follows the yellow copies in order, with a clip
// ---------------------------------------------------------------------------
export const viasAmarelas: ScenarioDef = {
  id: 'vias-amarelas',
  group: 'pedidos',
  icon: '📎',
  title: L('As vias amarelas do estoquista', 'The stock keeper’s yellow copies'),
  simulators: ['cdc'],
  concepts: ['Change Data Capture', 'Log de transações', 'Offset / checkpoint', 'Ordem dos eventos', 'Varredura completa vs incremental', 'Deduplicação'],
  size: { w: 16, h: 11 },
  modes: [
    {
      id: 'conferir-livro-inteiro',
      label: L('Conferir o livro inteiro', 'Recount the whole book'),
      kitchen: L(
        'De tempos em tempos o estoquista leva o livro de vendas inteiro para a sala dele e reconta tudo desde a abertura. Enquanto conta, o caixa fica sem livro e não vende. Entre uma conferência e outra, o quadro do estoque não vê nenhuma venda — e o pedido ao fornecedor sai tarde.',
        'Every so often the stock keeper takes the whole sales book to his room and recounts everything since opening. While he counts, the cashier has no book and can’t sell. Between recounts the stock board sees no sales at all — and the supplier order goes out late.',
      ),
      system: L(
        'Varredura completa periódica (polling da tabela inteira / batch): fica mais pesada conforme os dados crescem, carrega a origem enquanto lê e deixa a cópia derivada desatualizada entre uma execução e outra, sem ver as mudanças intermediárias.',
        'Periodic full scan (polling the whole table / batch): it gets heavier as data grows, loads the source while reading, and leaves the derived copy stale between runs, blind to intermediate changes.',
      ),
    },
    {
      id: 'vias-em-ordem',
      label: L('Vias amarelas em ordem', 'Yellow copies in order'),
      kitchen: L(
        'Cada venda e cada entrega deixa uma via amarela numerada no espeto do caixa. O estoquista recolhe as vias na ordem, risca o quadro do estoque uma a uma e prende o prendedor na última que passou. O caixa nunca para de vender.',
        'Every sale and every delivery leaves a numbered yellow copy on the register spike. The stock keeper collects the copies in order, updates the stock board one by one and clips the last one he handled. The cashier never stops selling.',
      ),
      system: L(
        'CDC (Change Data Capture): cada mudança na origem vira um evento no log de transações. Um consumidor lê o log em ordem e aplica na cópia derivada, salvando o offset (checkpoint) do último evento aplicado; eventos repetidos são descartados pelo número.',
        'CDC (Change Data Capture): every change at the source becomes an event in the transaction log. A consumer reads the log in order and applies it to the derived copy, saving the offset (checkpoint) of the last applied event; repeated events are dropped by their number.',
      ),
    },
  ],
  actions: [{ id: 'almoco', icon: '🍱', label: L('Estoquista sai para o almoço', 'Stock keeper goes to lunch') }],
  build(w, mode) {
    const vias = mode === 'vias-em-ordem';
    const s = shop(w, { room: { x: 1, y: 1, w: 14, d: 7 }, doorX: 7.5 });
    s.roomProp.zones = [{ x: 9, y: 1, w: 6, d: 7, floor: 'stone' }];

    const NAMES = [L('Pão', 'Buns'), L('Carne', 'Patties'), L('Queijo', 'Cheese')];
    const ITEM_C = ['#d6a05a', '#8a3b2a', '#e8c04a'];
    const FULL = 10;
    const real = [FULL, FULL, FULL];
    const shown = [FULL, FULL, FULL];
    const shelves = [1.4, 3, 4.6].map((x, i) => w.add<Prop>({ kind: 'shelf', x, y: 1, w: 1.5, d: 1, items: Array.from({ length: FULL }, () => ({ color: ITEM_C[i] })) }));
    const grab: Vec[] = [P(2.15, 1.95), P(3.75, 1.95), P(5.35, 1.95)];
    const syncShelf = (i: number) => {
      shelves[i].items = Array.from({ length: FULL }, (_, k) => ({ color: ITEM_C[i], gone: k >= real[i] }));
    };

    counterRow(w, 2, 3, 4, 'x', 'red');
    const reg = w.add<Prop>({ kind: 'register', x: 2, y: 3, z: 0.9 });
    const book = w.add<Prop>({ kind: 'book', x: 3.6, y: 3, z: 0.9, color: '#7a3b2e', lines: 0, label: L('Vendas', 'Sales') });
    const spike = vias ? w.add<Prop>({ kind: 'spike', x: 5.2, y: 3, z: 0.9, n: 0, colors: [] as string[] }) : null;
    const cashierHome = P(3.5, 2.55);
    const cashier = staff(w, 'cashier', cashierHome);
    const line = new Line([P(3.5, 4.3), P(3.5, 6.3), P(5.8, 6.9)], 0.66);
    const reach = P(5.7, 2.45);

    counterRow(w, 10, 1, 3, 'x', 'wood');
    const board = w.add<Prop>({ kind: 'chalk', x: 10.1, y: 1, z: 1.2, len: 2.8, h: 1.15, title: L('Estoque', 'Stock'), lines: [] });
    const stamp = vias ? w.add<Prop>({ kind: 'stamp', x: 10.5, y: 1, z: 0.9, n: 0, flash: -9, color: COLORS.navy }) : null;
    const done = vias ? w.add<Prop>({ kind: 'spike', x: 12.4, y: 1, z: 0.9, n: 0, colors: [] as string[] }) : null;
    if (!vias) w.add({ kind: 'book', x: 12.4, y: 1, z: 0.9, color: '#5b6b3a', lines: 6 });
    const staffDoor = w.add<Prop>({ kind: 'door', x: 14, y: 1, len: 1, face: 'x', open: false });
    const deskHome = P(11.5, 2.2);
    const keeper = staff(w, 'stock', deskHome, 2.6);
    keeper.data.name = L('Estoquista', 'Stock keeper');
    w.add({ kind: 'crate', x: 13.6, y: 5.2, s: 0.7, color: '#b98a55' });
    w.add({ kind: 'crate', x: 14.3, y: 6.1, s: 0.6, color: '#a77a48' });
    w.add({ kind: 'crate', x: 13.7, y: 6.4, s: 0.5, color: '#c99a62' });
    w.add({ kind: 'plant', x: 1.6, y: 7.2 });

    interface Copy {
      n: number;
      d: number[];
      what: 'sale' | 'in';
      item?: number;
    }
    const log: Copy[] = [];
    let pending: Copy[] = [];
    let batch: Copy[] = [];
    let lastApplied: Copy | null = null;
    let seq = 100;
    let clip = 0;
    let doneCount = 0;
    let away = false;
    let lunchAsked = false;
    let bookAway = false;
    let nextRead = 22;
    let lastCount = 0;
    let sold = 0;
    let lost = 0;
    let dups = 0;
    let blockedFor = 0;
    const ordered = [false, false, false];
    const deliveries: { i: number; at: number }[] = [];

    const drawBoard = () => {
      board.lines = [
        ...shown.map((v, i) => ({ t: L(`${NAMES[i].pt}: ${v}`, `${NAMES[i].en}: ${v}`), c: v <= 4 ? '#ffb4a8' : undefined })),
        vias ? { t: L(`Prendedor na via ${clip || '—'}`, `Clip on copy ${clip || '—'}`), c: '#f6e7a8' } : { t: L(`Conferido às ${clock(lastCount)}`, `Counted at ${clock(lastCount)}`), c: '#f6e7a8' },
      ];
    };
    drawBoard();
    const drawSpike = () => {
      if (!spike) return;
      spike.n = pending.length;
      spike.colors = pending.map(() => '#f2d24a');
    };
    const record = (c: Copy) => {
      log.push(c);
      book.lines = Math.min(12, ((book.lines as number) ?? 0) + 1);
      if (vias) {
        pending.push(c);
        drawSpike();
      }
    };

    const reorder = () => {
      shown.forEach((v, i) => {
        if (v > 4 || ordered[i]) return;
        ordered[i] = true;
        deliveries.push({ i, at: w.t + 2 });
        keeper.say(L(`Pede mais ${NAMES[i].pt.toLowerCase()}!`, `Order more ${NAMES[i].en.toLowerCase()}!`), 1.6);
        w.narrate(
          'reorder',
          L(`O quadro marca ${v} de ${NAMES[i].pt.toLowerCase()}: o estoquista já pediu mais ao fornecedor.`, `The board says ${v} ${NAMES[i].en.toLowerCase()}: the stock keeper has already ordered more from the supplier.`),
          L('Sistemas derivados reagem às mudanças (aqui, a reposição) assim que elas chegam à cópia; se a cópia atrasa, a reação atrasa junto.', 'Derived systems react to changes (here, restocking) as soon as they reach the copy; if the copy lags, the reaction lags too.'),
          'info',
          18,
        );
      });
    };

    const deliver = (i: number) => {
      const m = staff(w, 'moto', s.left, 3.2);
      m.data.name = L('Entregador', 'Delivery person');
      m.hold('box', ITEM_C[i]);
      m.then(
        go(s.door, s.inside, P(7, 2.45), grab[i]),
        run(() => {
          m.drop();
          const add = FULL - real[i];
          real[i] = FULL;
          syncShelf(i);
          ordered[i] = false;
          const d = [0, 0, 0];
          d[i] = add;
          m.hold('ticket', '#f2d24a');
          m.data.copy = { n: ++seq, d, what: 'in', item: i } as Copy;
        }),
        go(reach),
        run(() => {
          m.drop();
          record(m.data.copy as Copy);
          m.say(L(`Nota da entrega no ${vias ? 'espeto' : 'livro'}.`, `Delivery note on the ${vias ? 'spike' : 'book'}.`), 1.4);
        }),
        go(P(7, 2.45), s.inside, s.door, s.right),
        run(() => (m.gone = true)),
      );
    };

    const serve = (c: Actor) => {
      cashier.data.busy = true;
      cashier.face(c);
      const need = w.chance(0.5) ? [0, 1, 2] : [0, 1];
      const missing = need.find((i) => real[i] <= 0);
      const steps: Step[] = [wait(0.5, 'talk')];
      if (missing !== undefined) {
        steps.push(
          go(grab[missing]),
          run(() => cashier.face(P(grab[missing].x, 1))),
          wait(0.4),
          go(cashierHome),
          run(() => {
            cashier.face(c);
            cashier.say(L(`Acabou o ${NAMES[missing].pt.toLowerCase()}…`, `We’re out of ${NAMES[missing].en.toLowerCase()}…`), 1.6);
            lost++;
            line.leave(c);
            c.mood = 'sad';
            c.think('😞', 1.4);
            s.out(c);
            if (shown[missing] > 0) {
              w.narrate(
                'stale-out',
                vias
                  ? L(`Acabou ${NAMES[missing].pt.toLowerCase()} na prateleira; o quadro ainda diz ${shown[missing]} porque as últimas vias estão a caminho do estoquista.`, `The shelf ran out of ${NAMES[missing].en.toLowerCase()}; the board still says ${shown[missing]} because the latest copies are on their way to the stock keeper.`)
                  : L(`Acabou ${NAMES[missing].pt.toLowerCase()} na prateleira, mas o quadro ainda mostra ${shown[missing]}: a última conferência foi às ${clock(lastCount)}. Ninguém pediu mais a tempo.`, `The shelf ran out of ${NAMES[missing].en.toLowerCase()}, but the board still shows ${shown[missing]}: the last recount was at ${clock(lastCount)}. Nobody reordered in time.`),
                vias
                  ? L('Mesmo com CDC há um pequeno atraso: a cópia derivada é eventualmente consistente.', 'Even with CDC there is a small delay: the derived copy is eventually consistent.')
                  : L('Entre varreduras, a cópia derivada fica cega às mudanças, e decisões tomadas sobre ela chegam tarde.', 'Between scans the derived copy is blind to changes, and decisions made on it arrive late.'),
                vias ? 'warn' : 'bad',
                12,
              );
            }
            cashier.data.busy = false;
          }),
        );
        cashier.now(...steps);
        return;
      }
      for (const i of need) {
        steps.push(
          go(grab[i]),
          run(() => {
            cashier.face(P(grab[i].x, 1));
            real[i] = Math.max(0, real[i] - 1);
            syncShelf(i);
          }),
          wait(0.2, 'work'),
        );
      }
      steps.push(
        go(cashierHome),
        run(() => {
          cashier.face(c);
          cashier.hold('burger');
        }),
        wait(0.4, 'work'),
        run(() => {
          cashier.drop();
          const d = [0, 1, 2].map((i) => (need.includes(i) ? -1 : 0));
          const copy: Copy = { n: ++seq, d, what: 'sale' };
          record(copy);
          if (vias && w.chance(0.06)) {
            pending.push(copy);
            drawSpike();
          }
          sold++;
          line.leave(c);
          c.hold('bag');
          c.mood = 'happy';
          w.puff('coin', P(3.5, 3.6), 1.1, 2);
          s.out(c);
          cashier.data.busy = false;
        }),
      );
      cashier.now(...steps);
    };

    const applyOne = (c: Copy) => {
      if (c.n <= clip) {
        dups++;
        keeper.think('♻️', 1);
        w.narrate(
          'dup',
          L(`A via ${c.n} já tinha passado — o prendedor está na ${clip}. O estoquista põe de lado sem contar de novo.`, `Copy ${c.n} was already handled — the clip is on ${clip}. The stock keeper sets it aside without counting it again.`),
          L('Entrega pelo menos uma vez + descarte pelo número sequencial (offset) = efeito de exatamente uma vez na cópia derivada.', 'At-least-once delivery + dropping by sequence number (offset) = an exactly-once effect on the derived copy.'),
          'good',
          10,
        );
        return;
      }
      c.d.forEach((v, i) => (shown[i] += v));
      clip = c.n;
      lastApplied = c;
      stamp!.n = clip;
      stamp!.flash = w.t;
      doneCount++;
      done!.n = Math.min(10, doneCount);
      done!.colors = Array(done!.n).fill('#f2d24a');
      w.puff('chalk', P(11.4, 1.6), 1.7, 2);
      drawBoard();
      w.narrate(
        'apply',
        L('O estoquista pega as vias amarelas na ordem do número e risca o quadro uma a uma; o prendedor fica sempre na última que ele passou.', 'The stock keeper takes the yellow copies in number order and updates the board one by one; the clip always sits on the last one he handled.'),
        L('CDC: o consumidor lê o log de transações em ordem e aplica cada mudança na cópia derivada, salvando o offset do último evento aplicado.', 'CDC: the consumer reads the transaction log in order and applies each change to the derived copy, saving the offset of the last applied event.'),
        'info',
        40,
      );
      reorder();
    };

    const collect = () => {
      if (keeper.busy || away || !pending.length) return;
      keeper.now(
        go(reach),
        run(() => {
          keeper.face(P(5.2, 3));
          batch = pending;
          pending = [];
          drawSpike();
          keeper.hold('ticket', '#f2d24a');
        }),
        go(deskHome),
        run(() => {
          keeper.face(P(11.5, 1));
          keeper.data.acc = 0;
        }),
        until((dt) => {
          keeper.data.acc = (keeper.data.acc as number) + dt;
          if (keeper.data.acc < 0.45) return false;
          keeper.data.acc = 0;
          const c = batch.shift();
          if (c) applyOne(c);
          return batch.length === 0;
        }, 'work'),
        run(() => keeper.drop()),
      );
    };

    const recount = () => {
      if (keeper.busy || away || cashier.data.busy || w.t < nextRead) return;
      let secs = 0;
      keeper.now(
        go(reach),
        run(() => {
          keeper.face(P(3.6, 3));
          bookAway = true;
          book.hidden = true;
          keeper.hold('book');
          secs = Math.min(8, 2 + log.length * 0.07);
          w.narrate(
            'recount',
            L('Hora da conferência: o estoquista levou o livro de vendas inteiro e vai recontar tudo desde a abertura. Sem o livro, o caixa não consegue vender.', 'Recount time: the stock keeper took the whole sales book and will recount everything since opening. Without the book, the cashier can’t sell.'),
            L('Varredura completa: lê a origem inteira a cada execução e a sobrecarrega enquanto lê.', 'Full scan: reads the whole source on every run and loads it while reading.'),
            'warn',
            30,
          );
        }),
        go(deskHome),
        run(() => {
          keeper.face(P(11.5, 1));
          keeper.pose = 'count';
          keeper.data.acc = 0;
        }),
        until((dt) => {
          keeper.data.acc = (keeper.data.acc as number) + dt;
          if (w.chance(dt * 3)) w.puff('note', P(11.5, 1.4), 1.6, 1);
          return keeper.data.acc >= secs;
        }),
        run(() => {
          keeper.data.acc = 0;
          keeper.pose = undefined;
          for (let i = 0; i < 3; i++) shown[i] = FULL + log.reduce((acc, c) => acc + c.d[i], 0);
          lastCount = w.t;
          board.stale = false;
          w.puff('chalk', P(11.4, 1.6), 1.7, 6);
          drawBoard();
          if (secs >= 4) {
            w.narrate(
              'slow',
              L(`Desta vez a conferência levou ${secs.toFixed(0)} s: o livro só cresce, e cada conferência relê tudo de novo.`, `This time the recount took ${secs.toFixed(0)} s: the book only grows, and every recount rereads all of it.`),
              L('Custo da varredura completa cresce com o tamanho da tabela, não com o número de mudanças.', 'The cost of a full scan grows with table size, not with the number of changes.'),
              'bad',
              25,
            );
          }
        }),
        go(reach),
        run(() => {
          keeper.drop();
          book.hidden = false;
          bookAway = false;
        }),
        go(deskHome),
        run(() => {
          keeper.face(P(11.5, 1));
          reorder();
          nextRead = w.t + 22;
        }),
      );
    };

    const goLunch = () => {
      if (away) return;
      if (bookAway) {
        lunchAsked = true;
        return;
      }
      away = true;
      lunchAsked = false;
      if (vias) {
        const back = [...batch];
        if (lastApplied && !back.includes(lastApplied)) back.unshift(lastApplied);
        batch = [];
        pending = [...back, ...pending];
      }
      keeper.pose = undefined;
      keeper.now(
        run(() => {
          keeper.drop();
          keeper.say(vias ? L('Vou almoçar — as vias ficam no espeto.', 'Off to lunch — the copies stay on the spike.') : L('Vou almoçar!', 'Off to lunch!'), 1.8);
        }),
        ...(vias ? [go(reach), run(() => drawSpike())] : []),
        go(P(14.5, 2.2)),
        run(() => {
          staffDoor.open = true;
        }),
        go(P(14.5, 1.3)),
        run(() => {
          keeper.fade = 0;
          staffDoor.open = false;
        }),
        wait(14),
        run(() => {
          keeper.fade = 1;
          staffDoor.open = true;
        }),
        go(P(14.5, 2.2)),
        run(() => (staffDoor.open = false)),
        go(deskHome),
        run(() => {
          keeper.face(P(10.5, 1));
          away = false;
          if (vias) {
            keeper.say(clip ? L(`O prendedor está na ${clip}: sigo da próxima.`, `The clip is on ${clip}: I’ll carry on from the next one.`) : L('Prendedor vazio: começo pela primeira via.', 'Clip is empty: I’ll start from the first copy.'), 2);
            const where = clip ? L(`olhou o prendedor (via ${clip}) e continuou pela próxima`, `checked the clip (copy ${clip}) and carried on from the next one`) : L('viu o prendedor ainda vazio e começou pela primeira via', 'saw the clip still empty and started from the first copy');
            w.narrate(
              'resume',
              L(`O estoquista voltou, ${where.pt}, em ordem — sem reler o livro e sem pular nenhuma via. Há ${pending.length} vias esperando no espeto.`, `The stock keeper came back, ${where.en}, in order — without rereading the book and without skipping a copy. ${pending.length} copies are waiting on the spike.`),
              L('O consumidor reinicia a partir do offset salvo: o log guardou tudo enquanto ele estava fora.', 'The consumer restarts from the saved offset: the log kept everything while it was away.'),
              'good',
              4,
            );
          } else {
            nextRead = Math.min(nextRead, w.t + 1);
          }
        }),
      );
      w.narrate(
        'lunch',
        vias
          ? L('O estoquista saiu para almoçar no meio das vias. Deixou no espeto as que faltavam — e, sem querer, uma que ele já tinha passado.', 'The stock keeper went to lunch in the middle of the copies. He left the remaining ones on the spike — and, by accident, one he had already handled.')
          : L('O estoquista saiu para almoçar. A próxima conferência vai esperar a volta dele, e o quadro continua parado.', 'The stock keeper went to lunch. The next recount will wait until he’s back, and the board stays frozen.'),
        vias
          ? L('Consumidor fora do ar: os eventos continuam se acumulando no log, sem perda.', 'Consumer down: events keep piling up in the log, nothing is lost.')
          : L('Job em batch parado: a cópia derivada envelhece até a próxima execução completa.', 'Batch job stopped: the derived copy ages until the next full run.'),
        'warn',
        4,
      );
    };

    w.narrate(
      'intro',
      vias
        ? L('Cada venda deixa uma via amarela numerada no espeto. O estoquista segue as vias na ordem e prende um prendedor na última que passou.', 'Every sale leaves a numbered yellow copy on the spike. The stock keeper follows the copies in order and clips the last one he handled.')
        : L('O estoquista atualiza o quadro do estoque relendo o livro de vendas inteiro, de tempos em tempos.', 'The stock keeper updates the stock board by rereading the whole sales book, every so often.'),
      vias
        ? L('CDC: o log de transações é lido em ordem, de forma incremental, a partir do último offset.', 'CDC: the transaction log is read in order, incrementally, from the last offset.')
        : L('Sincronização por varredura completa periódica da origem.', 'Sync by periodic full scans of the source.'),
    );

    return {
      act(id) {
        if (id === 'almoco') goLunch();
      },
      tick(dt) {
        const crowd = w.actors.filter((a) => a.role === 'customer' && !a.gone).length;
        for (let n = w.arrivals(dt, 0.6); n > 0; n--) {
          if (crowd >= 14) continue;
          const c = s.customer();
          c.then(
            go(s.door, s.inside),
            run(() => {
              if (line.length >= 7) {
                c.think('😩', 1.4);
                c.mood = 'sad';
                s.out(c);
                return;
              }
              line.join(c);
            }),
          );
        }
        for (const a of line.members) {
          if (a !== line.front && patience(w, a, 20, dt) && a.data.waited > 30) {
            line.leave(a);
            lost++;
            s.out(a);
            break;
          }
        }

        reg.busy = !!cashier.data.busy;
        if (!cashier.data.busy) {
          const c = line.frontReady();
          if (c && !bookAway) serve(c);
          else if (c && bookAway) {
            blockedFor += dt;
            if (w.chance(dt / 3)) cashier.say(L('Sem o livro não dá para anotar a venda…', 'No book, no way to write the sale down…'), 1.6);
            w.narrate(
              'no-book',
              L('Tem cliente na frente do caixa, mas o livro de vendas está na sala do estoquista sendo recontado: ninguém compra até ele voltar.', 'There is a customer at the register, but the sales book is in the stock room being recounted: nobody buys until it comes back.'),
              L('A leitura completa trava (ou pesa sobre) a origem: as escritas esperam a varredura terminar.', 'The full read locks (or weighs on) the source: writes wait for the scan to finish.'),
              'bad',
              25,
            );
          }
        }

        for (let k = deliveries.length - 1; k >= 0; k--) {
          if (w.t >= deliveries[k].at) {
            deliver(deliveries[k].i);
            deliveries.splice(k, 1);
          }
        }

        if (vias) collect();
        else {
          if (lunchAsked && !bookAway && !keeper.busy) goLunch();
          recount();
          board.stale = w.t - lastCount > 10;
        }
        w.stat('sold', L('Vendas', 'Sales'), sold, 'good');
        w.stat('lost', L('Vendas perdidas', 'Lost sales'), lost, lost ? 'bad' : undefined);
        if (vias) {
          w.stat('clip', L('Prendedor na via', 'Clip on copy'), clip || '—');
          w.stat('pending', L('Vias no espeto', 'Copies on the spike'), pending.length, pending.length > 6 ? 'warn' : undefined);
          w.stat('dups', L('Vias repetidas postas de lado', 'Repeated copies set aside'), dups, dups ? 'good' : undefined);
        } else {
          const age = w.t - lastCount;
          w.stat('age', L('Quadro sem atualizar há', 'Board not updated for'), `${age.toFixed(0)} s`, age > 15 ? 'bad' : undefined);
          w.stat('blocked', L('Caixa parado sem livro', 'Register idle without book'), `${blockedFor.toFixed(0)} s`, blockedFor > 0 ? 'warn' : undefined);
        }
      },
    };
  },
};

export const PEDIDOS_SCENARIOS: ScenarioDef[] = [saga, panoBranco, carbono, talao, bobina, painelSenhas, viasAmarelas];
