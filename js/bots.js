// Scripted labs: the five strategies of simulation/simulate_v08.py, ported to the rules engine.
// A bot uses only what its lab may know: its hand, the shared cards, its own results, and public cards.

import { SYSTEMS, TRAITS, OUTCOMES } from "./cards.js?v=16";
import { legal, personalised, random } from "./engine.js?v=16";

export const STRATEGIES = {
  fast: "Fast: generic parts, then simulate early",
  complete: "Complete: a complete generic twin first",
  personaliser: "Personaliser: test first, then personalised parts",
  balanced: "Balanced: data where the case needs it, speed elsewhere",
  collaborator: "Collaborator: balanced, and asks rivals for data",
  tester: "Tester: runs tests on the systems in play, then simulates there",
};
export const POOL = ["fast", "complete", "personaliser", "balanced", "collaborator"]; // rules v0.8
export const POOL_SIMPLE = ["fast", "complete", "tester", "balanced"]; // rules v0.9

// Expected points of recommending tx for cond, as this lab sees it
function value(st, lab, cond, tx) {
  const s = cond.system;
  const pers = personalised(lab, s);
  const nOut = Object.values(OUTCOMES).reduce((n, o) => n + o.copies, 0) - (st.simple ? OUTCOMES.personal.copies : 0);
  const good = OUTCOMES.works.copies + OUTCOMES.recovery.copies + (pers ? OUTCOMES.personal.copies : 0);
  const ev = (good / nOut) * cond.points + OUTCOMES.recovery.copies / nOut;
  if (!s) return ev;
  const pen = st.traitPenalty || 0; // points lost when a trait stops the treatment
  if (Object.prototype.hasOwnProperty.call(lab.known, s)) {
    const res = lab.known[s];
    if (res && res.tx === tx && (res.kind === "clash" || !pers)) return -pen;
    return ev;
  }
  if (TRAITS[s].some((t) => t.tx === tx)) {
    const q = 1 / (st.normalCards + 2); // the chance that this system holds that trait
    return (1 - q) * ev - q * pen;
  }
  return ev;
}
const closing = (cond) => cond.hearts + 1 >= cond.need;

function chooseTurn(st, i) {
  const lab = st.labs[i];
  const opts = legal(st, i);
  const openSys = new Set(st.open.filter((c) => c.system).map((c) => c.system));
  const sims = opts.filter((o) => o.type === "simulate").map((o) => {
    const cond = st.open.find((c) => c.uid === o.condUid);
    const ev = value(st, lab, cond, o.tx);
    return { o, cond, ev, key: ev + (closing(cond) ? 0.5 : 0) };
  }).sort((a, b) => b.key - a.key);
  const builds = opts.filter((o) => o.type === "build");
  const tests = opts.filter((o) => o.type === "test");

  const simulate = (minEv, closingOnly = false, personalOnly = false) => {
    for (const x of sims) {
      if (x.ev < minEv || (closingOnly && !closing(x.cond))) continue;
      const backed = st.simple ? Object.prototype.hasOwnProperty.call(lab.known, x.cond.system) : personalised(lab, x.cond.system);
      if (personalOnly && x.cond.system && !backed) continue;
      return x.o;
    }
    return null;
  };
  const sortBy = (arr, keyFn) => arr.slice().sort((a, b) => keyFn(a) - keyFn(b));
  const buildPersonal = () => sortBy(builds.filter((o) => lab.data.includes(o.sys)), (o) => !openSys.has(o.sys))[0] || null;
  const testPart = (openOnly) => sortBy(tests.filter((o) => lab.parts[o.sys] && lab.parts[o.sys].kind === "generic" && (!openOnly || openSys.has(o.sys))), (o) => !openSys.has(o.sys))[0] || null;
  const testFirst = (openOnly) => sortBy(tests.filter((o) => !lab.parts[o.sys] && (!openOnly || openSys.has(o.sys))),
    (o) => 2 * !openSys.has(o.sys) + !lab.hand.some((c) => c.type === "part" && c.sys === o.sys))[0] || null;
  const generic = (openOnly) => sortBy(builds.filter((o) => !openOnly || openSys.has(o.sys)), (o) => 2 * !openSys.has(o.sys) + !lab.data.includes(o.sys))[0] || null;
  const collaborate = () => {
    const asks = opts.filter((o) => o.type === "collab" && openSys.has(o.sys) && !Object.prototype.hasOwnProperty.call(lab.known, o.sys));
    if (!asks.length) return null;
    const s = asks.map((o) => o.sys).sort()[0];
    const forS = asks.filter((o) => o.sys === s);
    return forS[Math.floor(random(st) * forS.length)];
  };

  const plans = {
    fast: [() => simulate(0.5), () => generic(true), () => simulate(0.01), () => generic(false)],
    complete: [() => generic(false), () => simulate(0.5), () => simulate(0.01, true)],
    personaliser: [() => simulate(1.0, false, true), buildPersonal, () => testPart(true), () => testFirst(true),
      () => simulate(1.2, true), () => generic(true), () => testPart(false), () => testFirst(false)],
    balanced: [() => simulate(0.5, true), buildPersonal, () => testPart(true), () => generic(true), () => testFirst(true),
      () => simulate(1.0), () => simulate(0.3)],
    collaborator: [() => simulate(0.5, true), buildPersonal, collaborate, () => testPart(true), () => generic(true),
      () => testFirst(true), () => simulate(1.0), () => simulate(0.3)],
  }[lab.strategy === "tester" ? "personaliser" : lab.strategy] || [() => simulate(0.5), () => generic(true)];
  for (const plan of plans) {
    const a = plan();
    if (a) return a;
  }
  return { type: "pass" };
}

// A lab agrees to share unless the asking lab is ahead by 2 or more (recommendations + parts, both public)
function chooseAnswer(st, p) {
  const count = (l) => [...st.open, ...st.closed].filter((c) => c.recs.some((r) => r.lab === l.idx)).length
    + SYSTEMS.filter((s) => l.parts[s]).length;
  return { yes: count(st.labs[p.asker]) - count(st.labs[p.lab]) < 2 };
}

// Discard cards it cannot use any more first, then at random
function chooseDiscard(st, p) {
  const lab = st.labs[p.lab];
  const dead = (c) => (c.type === "part" && lab.parts[c.sys]) || (c.type === "test" && (lab.data.includes(c.sys) || personalised(lab, c.sys)));
  const hand = lab.hand.slice();
  const out = [];
  while (out.length < p.count) {
    const d = hand.filter(dead);
    const c = d.length ? d[0] : hand[Math.floor(random(st) * hand.length)];
    hand.splice(hand.indexOf(c), 1);
    out.push(c.id);
  }
  return { cardIds: out };
}

export function botDecide(st, i) {
  const p = st.pending;
  if (p.type === "turn") return chooseTurn(st, i);
  if (p.type === "answer") return chooseAnswer(st, p);
  return chooseDiscard(st, p);
}
