// Bot-only games, to check the engine against simulation/simulate_v08.py.
// In the browser console:  const m = await import("./js/sim.js"); m.runBatch(1000, 3)

import { newGame, decide, personalised, random } from "./engine.js?v=17";
import { botDecide, POOL_SIMPLE as POOL } from "./bots.js?v=17";
import { SYSTEMS } from "./cards.js?v=17";

export function playBotGame(nLabs, seed, strategies) {
  const st = newGame({
    seed, preference: "default", simple: true, resolveOnClose: true, privateReveal: true, normalCards: 1, hearts: 4, heartsUrgent: 3, traitPenalty: 1,
    labs: strategies.map((s) => ({ kind: "bot", strategy: s })),
  });
  let guard = 0;
  while (st.phase !== "over") {
    const i = st.pending.lab;
    const r = decide(st, i, botDecide(st, i));
    if (!r.ok) throw new Error(`Bot ${i} made an illegal move: ${r.error}`);
    if (++guard > 5000) throw new Error("Game did not end");
  }
  return st;
}

export function runBatch(n = 1000, nLabs = 3, seed = 1) {
  const appear = {}, wins = {};
  let turns = 0, passes = 0, recs = 0, parts = 0, pers = 0, emerg = 0, rounds = 0, asks = 0, accepted = 0, winScore = 0;
  const pick = { rs: (seed * 2654435761) >>> 0 }; // a seeded generator for the strategies
  for (let g = 0; g < n; g++) {
    // each lab's strategy at random, repeats allowed, as in simulate_v08.py (a hash of the seat gave
    // every lab in a game a different strategy, which shifted the shares of wins)
    const strategies = Array.from({ length: nLabs }, () => POOL[Math.floor(random(pick) * POOL.length)]);
    const st = playBotGame(nLabs, seed * 100003 + g, strategies);
    rounds += st.round;
    emerg += st.stats.emergencies;
    asks += st.stats.collabAsked;
    accepted += st.stats.collabAccepted;
    winScore += Math.max(...st.reveal.score.map((s) => s.total));
    for (const lab of st.labs) {
      appear[lab.strategy] = (appear[lab.strategy] || 0) + 1;
      turns += lab.turns;
      passes += lab.passes;
      recs += [...st.closed].filter((c) => c.recs.some((r) => r.lab === lab.idx)).length;
      parts += SYSTEMS.filter((s) => lab.parts[s]).length;
      pers += SYSTEMS.filter((s) => personalised(lab, s)).length;
    }
    for (const w of st.reveal.winners) wins[st.labs[w].strategy] = (wins[st.labs[w].strategy] || 0) + 1 / st.reveal.winners.length;
  }
  const labsTotal = n * nLabs;
  const out = {
    games: n, labs: nLabs,
    rounds: +(rounds / n).toFixed(2),
    noAction: +(100 * passes / turns).toFixed(1),
    recsPerLab: +(recs / labsTotal).toFixed(2),
    partsPerLab: +(parts / labsTotal).toFixed(2),
    personalisedPerLab: +(pers / labsTotal).toFixed(2),
    emergenciesPerGame: +(emerg / n).toFixed(2),
    collabAsksPerGame: +(asks / n).toFixed(2),
    collabAccepted: asks ? +(100 * accepted / asks).toFixed(1) : 0,
    winningScore: +(winScore / n).toFixed(2),
    winIndex: Object.fromEntries(Object.keys(appear).map((s) => [s, +(((wins[s] || 0) / appear[s]) * nLabs).toFixed(2)])),
  };
  return out;
}
