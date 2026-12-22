// Rules engine for rules v0.8. The state is plain data; every random draw uses the seeded
// generator in the state, so a game can be replayed from its seed and the same decisions.
//
// Rules v0.9 (cfg.simple = true, used by the prototype): no personalised parts and no Collaborate.
// A test only lets a lab look at a real heart card, and scores 1 point at the end; every trait
// stops its treatment; parts score nothing by themselves; a tie goes to more treatments that work.
//
// Trial v0.10 (cfg.resolveOnClose): each condition is resolved when it closes. With
// cfg.privateReveal, only the labs that recommended for it see its system's real heart card.
// cfg.traitPenalty: points a lab loses when a trait stops its treatment (the trial: 1).
//
// Flow: newGame() deals and starts round 1. The state then always waits for one decision,
// st.pending = { type: "turn" | "answer" | "discard", lab, ... }. decide() applies it and
// runs the game forward to the next decision, or to the reveal (st.phase === "over").
//
// The log holds English templates with ids as parameters ({ k, p }); i18n.js turns them into
// text in the reader's language, so two online players may read the game in different languages.

import {
  SYSTEMS, TREATMENTS, CONDITIONS, EMERGENCIES, TRAITS, PREFERENCES, OUTCOMES, PATIENTS, RULES,
  LAB_NAMES, LAB_COLOURS,
} from "./cards.js?v=17";

// ---------- random numbers (mulberry32, state kept in st.rs) ----------
export function random(st) {
  st.rs = (st.rs + 0x6d2b79f5) >>> 0;
  let t = st.rs;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export function shuffle(st, a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random(st) * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function pick(st, a) {
  return a[Math.floor(random(st) * a.length)];
}

// ---------- helpers ----------
// to: null (everyone), a lab index (only that lab), or { except: i } (everyone but that lab)
function log(st, k, p = {}, to = null) {
  st.log.push({ round: st.round, k, p, to });
}
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
function makeCard(st, props) {
  return { id: "k" + st.nextCard++, ...props };
}
function makeCond(st, c, emergency) {
  const urgent = emergency || c.urgent;
  return {
    uid: st.nextUid++, key: c.key, name: c.name, system: c.system, treatedBy: c.treatedBy,
    urgent: !!c.urgent, emergency, need: emergency ? 1 : c.urgent ? st.heartsUrgent : st.hearts,
    hearts: 0, points: urgent ? RULES.ptsUrgent : RULES.ptsWork, recs: [], closedRound: null,
  };
}
function newOutcomeDeck(st) {
  const d = [];
  for (const [id, o] of Object.entries(OUTCOMES)) {
    if (st.simple && id === "personal") continue; // v0.9: no "works only with a personalised part" cards
    for (let k = 0; k < o.copies; k++) d.push(id);
  }
  return shuffle(st, d);
}
export function personalised(lab, sys) {
  return !!(sys && lab.parts[sys] && lab.parts[sys].kind !== "generic");
}
// a real heart card as a log parameter: the trait's English name, or null for Normal
const resId = (res) => (res ? res.name : null);

// ---------- setup ----------
// cfg = { labs: [{ name, kind: "human" | "remote" | "bot", strategy, pulse }], preference, seed, collaborate,
//         simple, resolveOnClose, privateReveal, normalCards, hearts, heartsUrgent, traitPenalty }
// preference: an id, "random", or "none" (no preference card: no limits; the prototype uses "none")
export function newGame(cfg) {
  const seed = (cfg.seed ?? Math.floor(Math.random() * 2 ** 31)) >>> 0;
  const st = {
    v: "0.8", seed, rs: seed, round: 0, log: [], testsUsed: 0, nextUid: 1, nextCard: 1,
    phase: "play", pending: null, reveal: null, simple: cfg.simple === true,
    resolveOnClose: cfg.resolveOnClose === true, privateReveal: cfg.resolveOnClose === true && cfg.privateReveal === true,
    revealed: [], normalCards: cfg.normalCards ?? 2,
    hearts: cfg.hearts ?? RULES.hearts, heartsUrgent: cfg.heartsUrgent ?? RULES.heartsUrgent,
    traitPenalty: cfg.traitPenalty ?? 0,
    collaborate: cfg.simple !== true && cfg.collaborate !== false,
    stats: { emergencies: 0, rowUsed: 0, reshuffles: 0, collabAsked: 0, collabAccepted: 0 },
  };
  st.labs = cfg.labs.map((l, i) => ({
    idx: i, name: l.name || LAB_NAMES[i], player: l.player || null, kind: l.kind, strategy: l.strategy || null,
    colour: LAB_COLOURS[i], pulse: l.pulse ?? null, hand: [],
    parts: { Electrical: null, Mechanical: null, Vascular: null },
    data: [], known: {}, tested: [], meds: 0, turns: 0, passes: 0,
  }));
  const prefs = PREFERENCES.filter((p) => !(st.simple && p.v08Only));
  let pref = cfg.preference || "default";
  if (pref === "random") pref = pick(st, prefs).id;
  if (pref === "none") {
    st.preference = { id: "none", quote: "", rule: "" };
  } else {
    const chosen = prefs.find((p) => p.id === pref) || prefs[0];
    st.preference = { ...chosen, rule: st.simple && chosen.v09Rule ? chosen.v09Rule : chosen.rule };
  }
  st.patient = pick(st, PATIENTS);

  // The real heart: one card per system
  st.realHeart = {};
  for (const s of SYSTEMS) {
    // each real heart deck: Normal cards (2 in v0.8 and v0.9; 1 in the trial) and the system's 2 traits
    const t = shuffle(st, [...Array(st.normalCards).fill(null), TRAITS[s][0], TRAITS[s][1]])[0];
    // v0.9: every trait simply stops its treatment
    st.realHeart[s] = t && st.simple ? { ...t, kind: "clash", text: t.simpleText || t.text } : t;
  }

  // The case: 5 conditions, face down
  st.casePile = shuffle(st, CONDITIONS.slice()).slice(0, RULES.caseSize).map((c) => makeCond(st, c, false));
  st.open = [];
  st.closed = [];

  // The lab deck, without the emergencies; deal; then shuffle the emergencies in
  const deck = [];
  for (const s of SYSTEMS) for (let k = 0; k < RULES.partsPerSystem; k++) deck.push(makeCard(st, { type: "part", sys: s }));
  for (const s of SYSTEMS) for (let k = 0; k < RULES.testsPerSystem; k++) deck.push(makeCard(st, { type: "test", sys: s }));
  for (const [tx, t] of Object.entries(TREATMENTS)) for (let k = 0; k < t.copies; k++) deck.push(makeCard(st, { type: "tx", tx }));
  st.deck = shuffle(st, deck);
  st.discard = [];
  for (let k = 0; k < RULES.handStart; k++) for (const lab of st.labs) lab.hand.push(st.deck.pop());
  st.row = [];
  for (let k = 0; k < RULES.row; k++) st.row.push(st.deck.pop());
  for (const e of EMERGENCIES) for (let k = 0; k < e.copies; k++) st.deck.push(makeCard(st, { type: "emergency", key: e.key }));
  shuffle(st, st.deck);
  st.outcome = newOutcomeDeck(st);

  // The lowest heart rate starts (bots get a random resting pulse); a tie: chosen at random
  for (const lab of st.labs) if (lab.pulse == null) lab.pulse = 60 + Math.floor(random(st) * 21);
  const low = Math.min(...st.labs.map((l) => l.pulse));
  st.firstPlayer = pick(st, st.labs.filter((l) => l.pulse === low)).idx;
  log(st, "Patient {patient}.", { patient: st.patient });
  if (st.preference.id !== "none") log(st, "Preference: “{quote:t}” {rule:t}", { quote: st.preference.quote, rule: st.preference.rule });
  log(st, "Pulses: {pulses}. {lab} starts.", { pulses: st.labs.map((l) => [l.idx, l.pulse]), lab: st.firstPlayer });
  startRound(st);
  return st;
}

// ---------- cards ----------
function takeCard(st, who) {
  for (;;) {
    if (!st.deck.length) {
      if (!st.discard.length) return null;
      st.deck = shuffle(st, st.discard);
      st.discard = [];
      st.stats.reshuffles++;
      log(st, "The lab deck is empty: the discards are shuffled into a new deck.");
    }
    const card = st.deck.pop();
    if (card.type !== "emergency") return card;
    const e = EMERGENCIES.find((x) => x.key === card.key);
    const c = makeCond(st, e, true);
    st.open.push(c);
    st.stats.emergencies++;
    const p = { emerg: [c.name, c.system], lab: who };
    if (who != null) log(st, "{lab} draws an emergency: {emerg}. It closes at the end of this round.", p);
    else log(st, "The new shared card is an emergency: {emerg}. It closes at the end of this round.", p);
  }
}
function draw(st, lab, n) {
  for (let k = 0; k < n; k++) {
    const c = takeCard(st, lab.idx);
    if (!c) return;
    lab.hand.push(c);
  }
}
function refillRow(st) {
  while (st.row.length < RULES.row) {
    const c = takeCard(st, null);
    if (!c) return;
    st.row.push(c);
  }
}
// Take a card from the lab's hand or from the shared cards; returns [card, "hand" | "row"]
function takeFrom(st, lab, cardId) {
  let i = lab.hand.findIndex((c) => c.id === cardId);
  if (i >= 0) return [lab.hand.splice(i, 1)[0], "hand"];
  i = st.row.findIndex((c) => c.id === cardId);
  const card = st.row.splice(i, 1)[0];
  st.stats.rowUsed++;
  return [card, "row"];
}

// ---------- rounds and turns ----------
function startRound(st) {
  st.round++;
  if (st.casePile.length) {
    const c = st.casePile.shift();
    st.open.push(c);
    const p = { n: st.round, cond: c.name, sys: c.system, need: c.need, pts: c.points };
    if (c.urgent) log(st, "Round {n}: {cond} turns up ({sys}, Urgent; {need} hearts; {pts} points).", p);
    else log(st, "Round {n}: {cond} turns up ({sys}; {need} hearts; {pts} points).", p);
  } else {
    log(st, "Round {n}: no new condition.", { n: st.round });
  }
  st.turnInRound = 0;
  st.current = st.firstPlayer;
  startTurn(st);
}
function startTurn(st) {
  const lab = st.labs[st.current];
  lab.turns++;
  const before = lab.hand.length;
  draw(st, lab, 1);
  st.lastDrawn = lab.hand.length > before ? lab.hand[lab.hand.length - 1].id : null;
  st.pending = { type: "turn", lab: lab.idx };
}
function afterAction(st, i) {
  const lab = st.labs[i];
  if (lab.hand.length > RULES.handLimit) {
    st.pending = { type: "discard", lab: i, count: lab.hand.length - RULES.handLimit };
    return;
  }
  endTurn(st);
}
function endTurn(st) {
  st.turnInRound++;
  if (st.turnInRound < st.labs.length) {
    st.current = (st.current + 1) % st.labs.length;
    startTurn(st);
  } else {
    endRound(st);
  }
}
function endRound(st) {
  const closing = [];
  for (const c of st.open.slice()) {
    c.hearts++;
    if (c.hearts >= c.need) {
      st.open.splice(st.open.indexOf(c), 1);
      c.closedRound = st.round;
      st.closed.push(c);
      closing.push(c);
    }
  }
  if (closing.length) log(st, "End of round {n}: a heart on every open condition. Closed: {conds}.", { n: st.round, conds: closing.map((c) => c.name) });
  else log(st, "End of round {n}: a heart on every open condition.", { n: st.round });
  if (st.resolveOnClose) for (const c of closing) resolveCondition(st, c);
  st.firstPlayer = (st.firstPlayer + 1) % st.labs.length;
  if (!st.casePile.length && !st.open.length) reveal(st);
  else startRound(st);
}

// ---------- what a lab may do ----------
function canTest(st, lab, sys) {
  if (st.preference.id === "scans" && st.testsUsed >= RULES.scansLimit) return false;
  if (st.revealed.includes(sys)) return false; // v0.10: its real heart card is already face up
  if (st.simple) return !lab.tested.includes(sys) && !has(lab.known, sys); // no test on a card the lab has seen
  if (lab.data.includes(sys)) return false;
  return !personalised(lab, sys);
}
export function canSimulate(st, lab, cond, tx) {
  if (!cond.treatedBy.includes(tx)) return false;
  if (cond.recs.some((r) => r.lab === lab.idx)) return false;
  if (cond.system && !lab.parts[cond.system]) return false;
  const kind = TREATMENTS[tx].kind;
  const backed = st.simple ? lab.tested.includes(cond.system) : personalised(lab, cond.system);
  if (st.preference.id === "surgery" && kind === "invasive" && !backed) return false;
  if (st.preference.id === "tablets" && kind === "medicine" && lab.meds >= 2) return false;
  return true;
}
export function legal(st, i) {
  const lab = st.labs[i];
  const out = [];
  const cards = [...lab.hand.map((c) => [c, "hand"]), ...st.row.map((c) => [c, "row"])];
  for (const [c, from] of cards) {
    if (c.type === "part" && !lab.parts[c.sys]) out.push({ type: "build", cardId: c.id, from, sys: c.sys });
    if (c.type === "test" && canTest(st, lab, c.sys)) out.push({ type: "test", cardId: c.id, from, sys: c.sys });
    if (c.type === "tx") {
      for (const cond of st.open) {
        if (canSimulate(st, lab, cond, c.tx)) out.push({ type: "simulate", cardId: c.id, from, condUid: cond.uid, tx: c.tx });
      }
    }
  }
  if (st.collaborate && st.preference.id !== "keep") {
    for (const s of SYSTEMS) {
      if (!lab.parts[s] || lab.parts[s].kind !== "generic") continue;
      for (const o of st.labs) if (o.idx !== i && o.tested.includes(s)) out.push({ type: "collab", sys: s, partner: o.idx });
    }
  }
  out.push({ type: "pass" });
  return out;
}
function same(a, b) {
  if (a.type !== b.type) return false;
  if (a.type === "pass") return true;
  if (a.type === "collab") return a.sys === b.sys && a.partner === b.partner;
  if (a.cardId !== b.cardId) return false;
  return a.type !== "simulate" || a.condUid === b.condUid;
}

// ---------- decisions ----------
// On a refusal, error is an English template and p its parameters (i18n.js translates them)
export function decide(st, i, d) {
  const p = st.pending;
  if (!p || p.lab !== i) return { ok: false, error: "It is not your decision." };
  if (p.type === "turn") {
    const m = legal(st, i).find((o) => same(o, d));
    if (!m) return { ok: false, error: "That action is not allowed now." };
    act(st, i, m);
  } else if (p.type === "answer") {
    if (typeof d.yes !== "boolean") return { ok: false, error: "Answer yes or no." };
    answer(st, p, d.yes);
  } else if (p.type === "discard") {
    const lab = st.labs[i];
    const ids = Array.isArray(d.cardIds) ? [...new Set(d.cardIds)] : [];
    if (ids.length !== p.count || !ids.every((id) => lab.hand.some((c) => c.id === id))) {
      return { ok: false, error: "Choose exactly {n} card(s) from your hand.", p: { n: p.count } };
    }
    for (const id of ids) st.discard.push(lab.hand.splice(lab.hand.findIndex((c) => c.id === id), 1)[0]);
    log(st, "{lab} discards {n} card(s) down to {limit}.", { lab: i, n: ids.length, limit: RULES.handLimit });
    endTurn(st);
  }
  return { ok: true };
}

function act(st, i, m) {
  const lab = st.labs[i];
  if (m.type === "build") {
    const [card, from] = takeFrom(st, lab, m.cardId);
    const own = lab.data.includes(card.sys);
    lab.parts[card.sys] = { kind: own ? "own" : "generic" };
    if (own) lab.data.splice(lab.data.indexOf(card.sys), 1);
    const p = { lab: i, sys: card.sys, row: from === "row" };
    if (st.simple) log(st, "{lab} builds a {sys} part{row}.", p);
    else if (own) log(st, "{lab} builds a personalised {sys} part{row}, its test card tucked under.", p);
    else log(st, "{lab} builds a generic {sys} part{row}.", p);
    if (from === "row") refillRow(st);
  } else if (m.type === "test") {
    const [card, from] = takeFrom(st, lab, m.cardId);
    const s = card.sys;
    const res = st.realHeart[s];
    lab.known[s] = res;
    lab.tested.push(s);
    st.testsUsed++;
    const p = { lab: i, sys: s, row: from === "row" };
    if (st.simple) {
      log(st, "{lab} runs a test on the {sys} system{row}, and keeps the test card face up (1 point at the end).", p);
    } else if (lab.parts[s] && lab.parts[s].kind === "generic") {
      lab.parts[s] = { kind: "own" };
      log(st, "{lab} runs a test on the {sys} system{row}, and tucks the test card under its part: personalised.", p);
    } else {
      lab.data.push(s);
      log(st, "{lab} runs a test on the {sys} system{row}, and keeps the test card face up until it builds that part.", p);
    }
    if (st.preference.id === "results") {
      for (const o of st.labs) o.known[s] = res;
      log(st, "The patient wants to know: the {sys} real heart card is {res}.", { sys: s, res: resId(res) });
    } else {
      log(st, "You see the {sys} real heart card: {res}.", { sys: s, res: resId(res) }, i);
    }
    if (from === "row") refillRow(st);
  } else if (m.type === "simulate") {
    const [card, from] = takeFrom(st, lab, m.cardId);
    const cond = st.open.find((c) => c.uid === m.condUid);
    cond.recs.push({ lab: i, card });
    if (TREATMENTS[card.tx].kind === "medicine") lab.meds++;
    const p = { lab: i, cond: cond.name, tx: card.tx };
    if (from === "row") log(st, "{lab} simulates a treatment for {cond}, face down ({tx}, a shared card).", p);
    else log(st, "{lab} simulates a treatment for {cond}, face down.", p);
    log(st, "You recommended {tx} for {cond}.", p, i);
    if (from === "row") refillRow(st);
  } else if (m.type === "collab") {
    st.stats.collabAsked++;
    st.pending = { type: "answer", lab: m.partner, asker: i, sys: m.sys };
    log(st, "{lab} asks {lab2} to share its {sys} data.", { lab: i, lab2: m.partner, sys: m.sys });
    return; // the asking lab's turn goes on after the answer
  } else {
    lab.passes++;
    draw(st, lab, 1);
    log(st, "{lab} takes no action and draws 1 more card.", { lab: i });
  }
  afterAction(st, i);
}

function answer(st, p, yes) {
  const q = { lab: p.asker, lab2: p.lab, sys: p.sys };
  if (yes) {
    st.stats.collabAccepted++;
    const asker = st.labs[p.asker];
    asker.known[p.sys] = st.realHeart[p.sys];
    asker.parts[p.sys] = { kind: "shared", sharer: p.lab };
    log(st, "{lab2} agrees: {lab} looks at the {sys} real heart card, and {lab2}’s marker personalises {lab}’s {sys} part (+1 point for {lab2}).", q);
    log(st, "You see the {sys} real heart card: {res}.", { sys: p.sys, res: resId(st.realHeart[p.sys]) }, p.asker);
  } else {
    log(st, "{lab2} refuses: {lab}’s turn ends.", q);
  }
  afterAction(st, p.asker);
}

// ---------- judging a recommendation ----------
// A result row: cond (English name), lab, tx (id), outcome (id or null), works, points, trait (the
// trait that stopped it, or null), and how = { k, p }: what happened, as a template for i18n.js.
function judge(st, lab, c, tx) {
  const s = c.system;
  const res = s ? st.realHeart[s] : null;
  const pers = personalised(lab, s);
  const row = { cond: c.name, lab: lab.idx, tx, outcome: null, works: false, points: 0, trait: null, how: null };
  if (res && res.tx === tx && (res.kind === "clash" || !pers)) {
    row.trait = res.name;
    row.points = -st.traitPenalty; // the trial: a treatment that a trait stops costs points
    row.how = res.kind === "clash"
      ? { k: "Stopped by a trait: {res}.", p: { res: res.name } }
      : { k: "{trait}, and the part is generic: it does not work.", p: { trait: res.name } };
    return row;
  }
  const note = res && res.tx === tx ? res.name : null; // v0.8: a personalised part planned around a block
  if (!st.outcome.length) st.outcome = newOutcomeDeck(st);
  const o = st.outcome.pop();
  row.outcome = o;
  const p = { note, outc: o };
  if (o === "fail") row.how = { k: "{note}Outcome card “{outc}”: it does not work.", p };
  else if (o === "personal" && !pers) row.how = { k: s ? "{note}Outcome card “{outc}”, and the part is generic: it does not work." : "{note}Outcome card “{outc}”, and there is no part: it does not work.", p };
  else {
    row.works = true;
    row.points = c.points + (o === "recovery" ? 1 : 0);
    row.how = { k: "{note}Outcome card “{outc}”: it works.", p };
  }
  return row;
}

// v0.10: a closing condition is resolved at once. Its system's real heart card is turned face up
// for everyone (or, with privateReveal, shown only to the labs that recommended for it), then each
// recommendation is turned face up and judged.
function resolveCondition(st, c) {
  const s = c.system;
  const res = s ? st.realHeart[s] : null;
  const recLabs = c.recs.map((r) => r.lab);
  if (s && st.privateReveal && recLabs.length) {
    log(st, "{cond} is resolved: the labs that recommended for it look at the {sys} real heart card.", { cond: c.name, sys: s });
    for (const i of recLabs) {
      st.labs[i].known[s] = res;
      log(st, "You see the {sys} real heart card: {res}.", { sys: s, res: resId(res) }, i);
    }
  } else if (s && !st.privateReveal && !st.revealed.includes(s)) {
    st.revealed.push(s);
    for (const lab of st.labs) lab.known[s] = res;
    log(st, "{cond} is resolved: the {sys} real heart card is turned face up for everyone: {res}.", { cond: c.name, sys: s, res: resId(res) });
  } else {
    log(st, "{cond} is resolved.", { cond: c.name });
  }
  c.results = c.recs.map((r) => judge(st, st.labs[r.lab], c, r.card.tx));
  for (const row of c.results) {
    const p = { lab: row.lab, tx: row.tx, cond: c.name, how: row.how, n: row.points };
    const k = row.works ? "{lab}’s {tx} for {cond}: {how} +{n}"
      : row.points < 0 ? "{lab}’s {tx} for {cond}: {how} −{n}" : "{lab}’s {tx} for {cond}: {how} 0 points";
    if (row.points < 0) p.n = -row.points;
    if (st.privateReveal && row.trait) {
      // the others see that it failed (and the lost point), not the trait that stopped it
      log(st, k, p, row.lab);
      log(st, k, { ...p, how: hiddenHow(st) }, { except: row.lab });
    } else {
      log(st, k, p);
    }
  }
  if (!c.results.length) log(st, "Nobody recommended a treatment for {cond}.", { cond: c.name });
}

// what the other labs see of a treatment that a trait stopped, with private reveals
const hiddenHow = (st) => (st.traitPenalty ? { k: "Stopped by a trait." } : { k: "It does not work." });

// ---------- the reveal ----------
function reveal(st) {
  st.phase = "over";
  st.pending = null;
  const rows = [];
  const score = st.labs.map(() => ({ treatments: 0, tests: 0, parts: 0, markers: 0, works: 0, total: 0 }));
  if (st.resolveOnClose) {
    log(st, "The game is over: every condition has been resolved. Count the points.");
  } else {
    log(st, "The reveal: the real heart is turned face up. {heart}.", { heart: SYSTEMS.map((s) => [s, resId(st.realHeart[s])]) });
  }
  for (const c of st.closed) {
    const results = st.resolveOnClose ? c.results || []
      : st.labs.filter((lab) => c.recs.some((x) => x.lab === lab.idx)).map((lab) => judge(st, lab, c, c.recs.find((x) => x.lab === lab.idx).card.tx));
    for (const row of results) {
      score[row.lab].treatments += row.points;
      score[row.lab].works += row.works ? 1 : 0;
      rows.push(row);
    }
  }
  for (const lab of st.labs) {
    if (st.simple) {
      score[lab.idx].tests = lab.tested.length; // v0.9: each test card scores 1; parts score nothing
      continue;
    }
    for (const s of SYSTEMS) {
      const p = lab.parts[s];
      if (!p) continue;
      if (p.kind === "generic") score[lab.idx].parts += st.realHeart[s] ? 0 : 1;
      else if (p.kind === "own") score[lab.idx].parts += 1;
      else {
        score[lab.idx].parts += 1 + (st.preference.id === "share" ? 1 : 0);
        score[p.sharer].markers += 1;
      }
    }
  }
  for (const s of score) s.total = s.treatments + s.tests + s.parts + s.markers;
  const best = Math.max(...score.map((s) => s.total));
  let top = st.labs.filter((l) => score[l.idx].total === best);
  if (top.length > 1) {
    // v0.8: more personalised parts; v0.9: more treatments that work
    const key = (l) => (st.simple ? score[l.idx].works : SYSTEMS.filter((s) => personalised(l, s)).length);
    const most = Math.max(...top.map(key));
    top = top.filter((l) => key(l) === most);
  }
  st.reveal = { rows, score, winners: top.map((l) => l.idx) };
  const p = { scores: st.labs.map((l) => [l.idx, score[l.idx].total]), labs: top.map((l) => l.idx) };
  log(st, top.length > 1 ? "Scores: {scores}. Shared win: {labs}." : "Scores: {scores}. Winner: {labs}.", p);
}

// ---------- what one lab may see ----------
export function viewFor(st, v) {
  const over = st.phase === "over";
  // a recommendation is face down until its condition is resolved (or the game is over)
  const recView = (c) => c.recs.map((r) => ({ lab: r.lab, tx: over || r.lab === v || c.results ? r.card.tx : null }));
  // with private reveals, the others do not see which trait stopped a treatment
  const hide = (row) => (st.privateReveal && row.trait && row.lab !== v && !over
    ? { ...row, trait: null, how: hiddenHow(st) } : row);
  const condView = (c) => ({ ...c, recs: recView(c), results: c.results ? c.results.map(hide) : c.results });
  const p = st.pending;
  return {
    you: v, seed: st.seed, round: st.round, phase: st.phase, firstPlayer: st.firstPlayer, current: st.current,
    pending: p ? { ...p } : null,
    legal: p && p.type === "turn" && p.lab === v ? legal(st, v) : null,
    drawn: p && p.lab === v ? st.lastDrawn : null,
    patient: st.patient, preference: st.preference, collaborate: st.collaborate, simple: st.simple, normalCards: st.normalCards,
    realHeart: Object.fromEntries(SYSTEMS.map((s) => {
      const knows = over || (v != null && has(st.labs[v].known, s));
      return [s, knows ? { known: true, res: st.realHeart[s], faceUp: over || st.revealed.includes(s) } : { known: false }];
    })),
    resolveOnClose: st.resolveOnClose, privateReveal: st.privateReveal, hearts: st.hearts, heartsUrgent: st.heartsUrgent,
    traitPenalty: st.traitPenalty,
    outcomeLeft: st.outcome.length,
    caseLeft: st.casePile.length, deckLeft: st.deck.length, discardCount: st.discard.length, testsUsed: st.testsUsed,
    open: st.open.map(condView), closed: st.closed.map(condView), row: st.row,
    labs: st.labs.map((l) => ({
      idx: l.idx, name: l.name, player: l.player, kind: l.kind, strategy: l.strategy, colour: l.colour, pulse: l.pulse,
      handCount: l.hand.length, hand: l.idx === v ? l.hand : null, parts: l.parts, data: l.data,
      tested: l.tested, meds: l.meds, recCount: [...st.open, ...st.closed].filter((c) => c.recs.some((r) => r.lab === l.idx)).length,
      markersOut: st.labs.reduce((n, o) => n + Object.values(o.parts).filter((q) => q && q.kind === "shared" && q.sharer === l.idx).length, 0),
      known: l.idx === v ? l.known : null,
    })),
    log: st.log.filter((e) => e.to == null || e.to === v || (typeof e.to === "object" && e.to.except !== v)),
    reveal: st.reveal,
  };
}
