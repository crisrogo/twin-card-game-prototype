// The game screen: lobby, table, and controls. Plain DOM, no framework.
import { newGame, decide, viewFor } from "./engine.js?v=13";
import { botDecide, POOL_SIMPLE as POOL } from "./bots.js?v=13";
import { SYSTEMS, SYSTEM_INFO, TREATMENTS, TREATS, TREAT_SYSTEMS, RULES, LAB_NAMES, cardTitle } from "./cards.js?v=13";
import * as net from "./net.js?v=13";

const VERSION = "13"; // bump_version.py keeps this in step with the ?v= of every file
const app = document.getElementById("app");
const S = {
  mode: "lobby",          // lobby | local | host-wait | host | guest-wait | guest
  st: null,               // the game state (local and host only)
  me: 0,                  // my lab
  view: null,             // what I may see
  selected: null,         // selected card id
  discards: new Set(),
  speed: 700,
  timer: null,
  conn: null,             // network connection
  code: "",
  guest: null,            // { name, pulse } when hosting
  guestIdx: 1,
  settings: null,         // to play again
  msg: "",
  error: "",
};

const GOAL = `<p><b>Your goal:</b> score the most points by recommending treatments that will work, before each condition closes.</p>
  <ul>
  <li>A condition needs a twin part in its system: Electrical, Mechanical, or Vascular.</li>
  <li>Running a test shows which treatment will fail, and scores 1.</li>
  </ul>`;

const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const sysClass = (s) => (s ? "sys-" + s[0] : "sys-X");
const txName = (tx) => TREATMENTS[tx].name;
const labName = (v, i) => {
  const l = v.labs[i];
  return l.player ? `${l.name} (${l.player})` : l.name;
};

// ---------------- lobby ----------------
function you() {
  const name = (document.getElementById("name")?.value || "").trim() || "Player";
  const pulse = parseInt(document.getElementById("pulse")?.value, 10);
  localStorage.setItem("twincg-name", name);
  return { name, pulse: Number.isFinite(pulse) ? pulse : 70 };
}

function renderLobby() {
  const saved = localStorage.getItem("twincg-name") || "";
  app.innerHTML = `
  <h1>Cardiac twin card game: online prototype</h1>
  <p class="sub">Rules v0.10 trial: each condition is resolved when it closes; 6 conditions and 8 treatments; a trait in two systems out of three. Personalised parts, Collaborate, and preference cards are set aside for now. A bare-minimum prototype for trying the dynamics; the name of the game is still a placeholder. Prototype version ${VERSION}.</p>
  <section class="panel goal">${GOAL}</section>
  <section class="panel">
    <label>Your name <input id="name" value="${esc(saved)}" placeholder="Your name"></label>
    <label>Your resting pulse, beats per minute <input id="pulse" type="number" min="30" max="200" value="70"></label>
    <p class="hint">Count your pulse for 15 seconds and multiply by 4. The lowest heart rate starts.</p>
  </section>
  <section class="panel">
    <h2>Play against bots</h2>
    <label>Bots <select id="nbots">${[1, 2, 3, 4].map((n) => `<option ${n === 2 ? "selected" : ""}>${n}</option>`).join("")}</select></label>
    <p class="hint">Each bot plays one of four strategies, chosen at random.</p>
    <button id="startBots">Start</button>
  </section>
  <section class="panel">
    <h2>Play online with one more player</h2>
    <p>One of you creates a room and shares the code; the other joins with it. Bots can fill more seats.</p>
    <button id="create">Create a room</button>
    <span class="or">or</span>
    <label class="inline">Room code <input id="code" maxlength="4" size="5" style="text-transform:uppercase"></label>
    <button id="join">Join</button>
    <p class="status">${esc(S.msg)}</p>
  </section>
  ${cheatSheet()}`;
  document.getElementById("startBots").onclick = startLocal;
  document.getElementById("create").onclick = createRoom;
  document.getElementById("join").onclick = joinRoomUI;
}

function cheatSheet() {
  return `<details class="panel"><summary>How to play: the cheat sheet</summary>
  <p><b>The idea.</b> Each player leads a lab that builds a digital twin of one patient, one part per system (Electrical, Mechanical, Vascular), and uses it to simulate treatments. One condition of the patient’s case turns up each round. The real heart (three face-down cards) says how this patient differs from the average. At the end it is turned over and each lab scores.</p>
  ${cheatBody()}</details>`;
}

function cheatBody() {
  return `<h3>Cheat sheet</h3>
  ${GOAL}
  <p><b>Your turn:</b> you draw 1 card. Then one action, with a card from your hand or the shared cards:</p>
  <ul>
  <li><b>Build</b> a twin part, one per system: your lab can then simulate treatments for that system.</li>
  <li><b>Run a test:</b> look, alone, at one real heart card that is still face down. Keep the test card face up: 1 point at the end.</li>
  <li><b>Simulate:</b> a treatment face down on an open condition it treats. You need a part in its system. Once per condition.</li>
  <li><b>No action:</b> draw 1 more.</li>
  </ul>
  <p>Keep at most 6 cards. <b>Emergencies</b> close at the end of the round they turn up.</p>
  <p><b>Shared cards:</b> 4 face-up cards that any lab may use in place of a card from its hand; a new one goes out at once.</p>
  <p><b>End of round:</b> a heart on every open condition; outlines full: closed.</p>
  <p><b>A closed condition is resolved at once:</b> turn its system’s real heart card face up for everyone, then turn up each recommendation. A trait stops its treatment; otherwise draw an Outcome card.</p>
  <p><b>Scoring:</b> a treatment that works: its condition’s points. Each of your test cards: 1 point. Tie: more treatments that work.</p>`;
}

// ---------------- starting games ----------------
function startLocal() {
  const me = you();
  const nbots = parseInt(document.getElementById("nbots").value, 10);
  S.speed = BOT_SPEED;
  const labs = [{ name: LAB_NAMES[0], player: me.name, kind: "human", pulse: me.pulse }];
  for (let k = 0; k < nbots; k++) labs.push(botLab(LAB_NAMES[k + 1]));
  S.settings = { labs, preference: "none", simple: true, resolveOnClose: true, normalCards: 1 };
  S.mode = "local";
  S.me = 0;
  begin();
}

const BOT_SPEED = 700; // ms between bot moves

// A bot with a strategy chosen at random
function botLab(name) {
  const s = POOL[Math.floor(Math.random() * POOL.length)];
  return { name, player: `bot, ${s}`, kind: "bot", strategy: s };
}

// Every game: a new random seed and, for "play again", new random bot strategies
function begin(again = false) {
  const cfg = { ...S.settings };
  if (again) cfg.labs = cfg.labs.map((l) => (l.kind === "bot" ? botLab(l.name) : l));
  S.st = newGame(cfg);
  S.selected = null;
  S.discards.clear();
  S.error = "";
  refresh();
}

// ---------------- online ----------------
async function createRoom() {
  const me = you();
  S.code = net.newCode();
  S.msg = "Opening a room...";
  renderLobby();
  try {
    S.conn = await net.hostRoom(S.code, {
      onOpen: () => { S.mode = "host-wait"; S.me = 0; S.hostYou = me; renderHostWait(); },
      onGuest: () => { S.msg = "A player connected."; },
      onData: (m) => hostReceive(m),
      onClose: () => { S.guestGone = true; S.error = "The other player has left the room."; if (S.mode === "host") refresh(); else renderHostWait(); },
      onError: (e) => {
        if (e.type === "unavailable-id") { S.conn?.close(); createRoom(); return; }
        S.msg = "Connection problem: " + (e.message || e.type);
        if (S.mode === "lobby") renderLobby(); else { S.error = S.msg; render(); }
      },
    });
  } catch (e) {
    S.msg = e.message;
    renderLobby();
  }
}

function renderHostWait() {
  app.innerHTML = `
  <h1>Room ${esc(S.code)}</h1>
  <section class="panel">
    <p class="big">Room code: <b>${esc(S.code)}</b></p>
    <p>${S.guest ? `<b>${esc(S.guest.name)}</b> has joined (pulse ${S.guest.pulse}).` : "Waiting for the other player to join with this code..."}</p>
    <label>Extra bots <select id="nbots">${[0, 1, 2, 3].map((n) => `<option>${n}</option>`).join("")}</select></label>
    <p class="hint">Bots play random strategies.</p>
    <button id="startOnline" ${S.guest ? "" : "disabled"}>Start the game</button>
    <button id="leave">Leave</button>
    <p class="status">${esc(S.error)}</p>
  </section>`;
  document.getElementById("startOnline").onclick = startOnline;
  document.getElementById("leave").onclick = leave;
}

function hostReceive(m) {
  if (m.t === "hello") {
    S.guest = { name: String(m.name || "Guest").slice(0, 24), pulse: Number.isFinite(m.pulse) ? m.pulse : 70 };
    S.error = "";
    if (S.mode === "host-wait") renderHostWait();
  } else if (m.t === "decide" && S.mode === "host" && S.st && S.st.pending && S.st.pending.lab === S.guestIdx) {
    const r = decide(S.st, S.guestIdx, m.d);
    if (!r.ok) S.conn.send({ t: "error", error: r.error });
    refresh();
  }
}

function startOnline() {
  const nbots = parseInt(document.getElementById("nbots").value, 10);
  S.speed = BOT_SPEED;
  const labs = [
    { name: LAB_NAMES[0], player: S.hostYou.name, kind: "human", pulse: S.hostYou.pulse },
    { name: LAB_NAMES[1], player: S.guest.name, kind: "remote", pulse: S.guest.pulse },
  ];
  for (let k = 0; k < nbots; k++) labs.push(botLab(LAB_NAMES[k + 2]));
  S.settings = { labs, preference: "none", simple: true, resolveOnClose: true, normalCards: 1 };
  S.mode = "host";
  S.me = 0;
  S.guestIdx = 1;
  begin();
}

async function joinRoomUI() {
  const me = you();
  const code = document.getElementById("code").value.trim().toUpperCase();
  if (code.length !== 4) { S.msg = "Type the 4-letter room code."; renderLobby(); return; }
  S.code = code;
  S.msg = "Connecting...";
  renderLobby();
  const timeout = setTimeout(() => { if (S.mode === "lobby") { S.msg = "No answer from that room. Check the code, or ask the host to create a new room."; renderLobby(); } }, 20000);
  try {
    S.conn = await net.joinRoom(code, {
      onOpen: () => {
        clearTimeout(timeout);
        S.conn.send({ t: "hello", name: me.name, pulse: me.pulse });
        S.mode = "guest-wait";
        app.innerHTML = `<h1>Room ${esc(code)}</h1><section class="panel"><p>Connected. Waiting for the host to start the game...</p><button id="leave">Leave</button></section>`;
        document.getElementById("leave").onclick = leave;
      },
      onData: (m) => {
        if (m.t === "view") { S.mode = "guest"; S.view = m.view; S.me = m.view.you; S.error = ""; render(); }
        else if (m.t === "error") { S.error = m.error; render(); }
        else if (m.t === "full") { S.msg = "That room already has two players."; S.mode = "lobby"; renderLobby(); }
      },
      onClose: () => { S.error = "The host has left the room."; if (S.mode === "guest") render(); else { S.mode = "lobby"; S.msg = S.error; renderLobby(); } },
      onError: (e) => {
        clearTimeout(timeout);
        S.msg = e.type === "peer-unavailable" ? `There is no room ${code}. Check the code.` : "Connection problem: " + (e.message || e.type);
        if (S.mode === "guest") { S.error = S.msg; render(); } else { S.mode = "lobby"; renderLobby(); }
      },
    });
  } catch (e) {
    S.msg = e.message;
    renderLobby();
  }
}

function leave() {
  S.conn?.close();
  S.conn = null;
  S.guest = null;
  S.mode = "lobby";
  S.msg = "";
  S.error = "";
  clearTimeout(S.timer);
  S.timer = null;
  renderLobby();
}

// ---------------- the game loop ----------------
function refresh() {
  S.view = viewFor(S.st, S.me);
  if (S.mode === "host") S.conn?.send({ t: "view", view: viewFor(S.st, S.guestIdx) });
  render();
  pumpBots();
}

function pumpBots() {
  const st = S.st;
  if (!st || st.phase === "over" || S.timer) return;
  const i = st.pending.lab;
  if (st.labs[i].kind !== "bot") return;
  S.timer = setTimeout(() => {
    S.timer = null;
    if (S.st !== st || st.phase === "over" || st.pending.lab !== i) return;
    const r = decide(st, i, botDecide(st, i));
    if (!r.ok) console.error("Bot move refused:", r.error);
    refresh();
  }, S.speed);
}

function send(d) {
  S.error = "";
  if (S.mode === "guest") {
    S.conn.send({ t: "decide", d });
    S.selected = null;
    S.discards.clear();
    return;
  }
  const r = decide(S.st, S.me, d);
  if (!r.ok) S.error = r.error;
  S.selected = null;
  S.discards.clear();
  refresh();
}

// ---------------- drawing the table ----------------
const sysTag = (sys) => `<span class="tag ${sysClass(sys)}">${sys || "No system"}</span>`;

// Can my lab use this card now? { ok, lines } with one line per reason (null when the game is over)
function statusFor(v, c) {
  if (v.phase === "over") return null;
  const me = v.labs[v.you];
  if (c.type === "part") {
    return me.parts[c.sys]
      ? { ok: false, lines: [`✗ You already have a ${c.sys} part.`] }
      : { ok: true, lines: [`✓ Build it: your twin gets a ${c.sys} part.`] };
  }
  if (c.type === "test") {
    if (v.preference.id === "scans" && v.testsUsed >= RULES.scansLimit) return { ok: false, lines: ["✗ The 4 tests of this game are used up."] };
    if (v.realHeart[c.sys].faceUp) return { ok: false, lines: [`✗ The ${c.sys} real heart card is already face up for everyone.`] };
    if (me.tested.includes(c.sys)) return { ok: false, lines: [`✗ You have already run the ${c.sys} test.`] };
    return { ok: true, lines: [`✓ Run this test: see the ${c.sys} real heart card; 1 point at the end.`] };
  }
  const targets = v.open.filter((cond) => cond.treatedBy.includes(c.tx));
  if (!targets.length) return { ok: false, lines: ["✗ No open condition it treats right now."] };
  let ok = false;
  const lines = targets.map((cond) => {
    const why = simWhy(v, me, cond, c.tx);
    if (!why) ok = true;
    return why ? `✗ ${cond.name}: ${why}` : `✓ ${cond.name}: you can simulate it.`;
  });
  return { ok, lines };
}

// Why my lab cannot simulate tx for cond (the same checks as canSimulate in engine.js), or null
function simWhy(v, me, cond, tx) {
  if (cond.recs.some((r) => r.lab === v.you)) return "you already recommended for it.";
  if (cond.system && !me.parts[cond.system]) return `needs a ${cond.system} part (it is a ${cond.system} condition).`;
  const kind = TREATMENTS[tx].kind;
  if (v.preference.id === "surgery" && kind === "invasive" && !me.tested.includes(cond.system)) return `the patient accepts an invasive treatment only if you have tested the ${cond.system} system.`;
  if (v.preference.id === "tablets" && kind === "medicine" && me.meds >= 2) return "you have already recommended 2 medicines.";
  return null;
}

function cardHTML(c, opts = {}) {
  const st = opts.status;
  const state = st ? (st.ok ? "ok" : "no") : "";
  const statusBlock = st ? `<div class="st ${state}">${st.lines.map(esc).join("<br>")}</div>` : "";
  const top = `<div class="ct">${esc(cardTitle(c))}${opts.isNew ? ' <span class="new">New</span>' : ""}</div>`;
  let body;
  if (c.type === "part") {
    body = `<div class="cs">Twin part: ${esc(SYSTEM_INFO[c.sys].plain)}</div>
      <div class="cx">Lets your lab simulate treatments for <b>${c.sys}</b> conditions.</div>`;
  } else if (c.type === "test") {
    body = `<div class="cs">${sysTag(c.sys)} test</div>
      <div class="cx">Run me to look, alone, at the real heart’s ${c.sys} card. Keep me face up in front of you: 1 point at the end.</div>`;
  } else {
    const t = TREATMENTS[c.tx];
    const open = new Set((opts.openNames || []));
    const treats = TREATS[c.tx].map((n) => (open.has(n) ? `<b>${esc(n)} (open)</b>` : esc(n))).join(", ");
    body = `<div class="cs">${esc(t.kind)}</div>
      <div class="tags">Works in: ${TREAT_SYSTEMS[c.tx].map(sysTag).join(" ")}</div>
      <div class="cx">Treats: ${treats}.</div>
      ${t.watch ? `<div class="cx">Watch out: ${esc(t.watch)}.</div>` : ""}
      <div class="cx small2">Simulate: face down beside an open condition it treats. Your twin needs a part in that condition’s system.</div>`;
  }
  const cls = c.type === "part" ? sysClass(c.sys) : c.type === "test" ? "test b-" + c.sys[0] : "tx k-" + TREATMENTS[c.tx].kind;
  return `<div class="card ${cls} ${state} ${opts.selected ? "selected" : ""} ${opts.click ? "click" : ""}" data-card="${c.id}">
    ${top}${body}${statusBlock}</div>`;
}

// A compact card for the pinned bar. The full card text is in its tooltip.
function cardMini(c, opts = {}) {
  const st = opts.status;
  const state = st ? (st.ok ? "ok" : "no") : "";
  const cls = c.type === "part" ? sysClass(c.sys) : c.type === "test" ? "test b-" + c.sys[0] : "tx k-" + TREATMENTS[c.tx].kind;
  let sub = "Twin part";
  let tip = `Lets your lab simulate treatments for ${c.type === "part" ? c.sys : ""} conditions.`;
  if (c.type === "test") {
    sub = `${sysTag(c.sys)} test`;
    tip = `Run this test to look, alone, at the real heart’s ${c.sys} card. Keep it face up: 1 point at the end.`;
  } else if (c.type === "tx") {
    const t = TREATMENTS[c.tx];
    sub = `${esc(t.kind)}: ${TREAT_SYSTEMS[c.tx].map(sysTag).join(" ")}`;
    tip = `Treats: ${TREATS[c.tx].join(", ")}.${t.watch ? ` Watch out: ${t.watch}.` : ""}`;
  }
  const line = st ? (st.ok ? st.lines.find((l) => l.startsWith("✓")) : st.lines[0]).replace(/ \(it is an? \w+ condition\)/, "") : "";
  const more = st && st.lines.length > 1 ? ` <span class="more">+${st.lines.length - 1} more</span>` : "";
  const fullTip = st ? `${tip}\n${st.lines.join("\n")}` : tip;
  return `<div class="card mini-card ${cls} ${state} ${opts.selected ? "selected" : ""} ${opts.click ? "click" : ""}" data-card="${c.id}" title="${esc(fullTip)}">
    <div class="ct">${esc(cardTitle(c))}${opts.isNew ? ' <span class="new">New</span>' : ""}</div>
    <div class="cs">${sub}</div>
    ${st ? `<div class="st ${state}">${esc(line)}${more}</div>` : ""}</div>`;
}

function condHTML(c, v) {
  const hearts = "♥".repeat(c.hearts) + "♡".repeat(c.need - c.hearts);
  const recs = c.recs.map((r) => {
    const l = v.labs[r.lab];
    return `<span class="mk" style="background:${l.colour}" title="${esc(labName(v, r.lab))}">${esc(l.name.slice(-1))}${r.tx ? ": " + esc(txName(r.tx)) : ""}</span>`;
  }).join(" ");
  const kind = c.emergency ? "Emergency" : c.urgent ? "Urgent" : "";
  let need = "";
  if (!c.closedRound && v.phase !== "over") {
    const part = c.system ? v.labs[v.you].parts[c.system] : null;
    need = !c.system
      ? `<div class="need ok">Needs no twin part.</div>`
      : part
        ? `<div class="need ok">Needs a ${c.system} part. ✓ You have one.</div>`
        : `<div class="need no">Needs a ${c.system} part. ✗ You have none.</div>`;
  }
  return `<div class="cond ${sysClass(c.system)} ${c.closedRound ? "closed" : ""}">
    <div class="ct">${esc(c.name)}</div>
    <div class="cs">${esc(c.system || "No system")}${kind ? ", " + kind : ""}</div>
    ${need}
    <div class="cx">Treated by: ${esc(c.treatedBy.map(txName).join(", "))}</div>
    <div class="hearts" title="${c.hearts} of ${c.need} hearts">${hearts} <span class="small">${c.closedRound ? "closed" : `${c.need - c.hearts} round(s) left`}</span></div>
    <div class="cx"><b>Works: ${c.points} points</b></div>
    ${c.results ? `<div class="results">${c.results.length ? c.results.map((x) => `<div class="res ${x.works ? "ok" : "no"}" title="${esc(x.how)}"><b>${esc(v.labs[x.lab].name.slice(-1))}</b> ${esc(x.tx)}: ${x.works ? `✓ +${x.points}` : "✗ 0"}</div>`).join("") : '<span class="small">No recommendations</span>'}</div>`
      : `<div class="recs">${recs || '<span class="small">No recommendations</span>'}</div>`}</div>`;
}

function partText(v, p) {
  return p ? "built" : "none";
}

function labHTML(v, l) {
  const who = l.idx === v.you ? "you" : l.kind === "bot" ? l.player : l.player ? `${l.player}, online` : "";
  const parts = SYSTEMS.map((s) => `<span class="part ${l.parts[s] ? sysClass(s) : "none"}">${s}: ${esc(partText(v, l.parts[s]))}</span>`).join(" ");
  const waiting = "";
  const turn = v.pending && v.pending.lab === l.idx ? " turn" : "";
  return `<div class="lab${turn}" style="border-color:${l.colour}">
    <div><b style="color:${l.colour}">${esc(l.name)}</b> <span class="small">(${esc(who)}; pulse ${l.pulse})${l.idx === v.firstPlayer ? " · first player this round" : ""}</span></div>
    <div>${parts}</div>${waiting}
    <div class="small">Recommendations: ${l.recCount} · test cards: ${l.tested.length ? l.tested.join(", ") : "none"} · cards in hand: ${l.handCount}</div></div>`;
}

function realHeartHTML(v) {
  return SYSTEMS.map((s) => {
    const r = v.realHeart[s];
    if (!r.known) return `<div class="rh ${sysClass(s)} down"><div class="ct">${s}</div><div class="cx">Real heart, face down</div></div>`;
    const res = r.res;
    return `<div class="rh b-${s[0]}"><div class="ct">${s}: ${esc(res ? res.name : "Normal")}</div><div class="cx">${esc(res ? res.text : SYSTEM_INFO[s].normal)}</div><div class="small">${r.faceUp ? "Face up for everyone" : "Only you know (your test)"}</div></div>`;
  }).join("");
}

function statusHTML(v) {
  const p = v.pending;
  if (v.phase === "over") return "The game is over: see the reveal below.";
  const name = labName(v, p.lab);
  if (p.type === "turn") return p.lab === v.you ? "<b>Your turn.</b> Your card for this turn is already drawn. Choose one action below." : `${esc(name)} is taking a turn...`;
  if (p.type === "answer") return p.lab === v.you ? `<b>${esc(labName(v, p.asker))} asks you to share your ${p.sys} data.</b>` : `${esc(name)} is deciding whether to share ${p.sys} data with ${esc(labName(v, p.asker))}...`;
  return p.lab === v.you ? `<b>Discard ${p.count} card(s)</b> down to ${RULES.handLimit}.` : `${esc(name)} is discarding...`;
}

function actionsHTML(v) {
  const p = v.pending;
  if (!p || p.lab !== v.you) return "";
  if (p.type === "answer") {
    return `<p>If you agree, they look at the ${p.sys} real heart card, and your marker personalises their ${p.sys} part: +1 point for you at the end, but their twin now sees that system as well as yours.</p>
      <button data-act='{"yes":true}'>Agree to share</button> <button data-act='{"yes":false}'>Refuse</button>`;
  }
  if (p.type === "discard") {
    return `<p>Click cards in your hand to choose them (${S.discards.size} of ${p.count}).</p>
      <button id="doDiscard" ${S.discards.size === p.count ? "" : "disabled"}>Discard the chosen cards</button>`;
  }
  const L = v.legal || [];
  const condName = (uid) => v.open.find((c) => c.uid === uid)?.name;
  const where = (o) => (o.from === "row" ? " (shared card)" : "");
  // one button per different choice: two identical cards in the hand give one button
  const seen = new Set();
  const uniq = L.filter((o) => {
    const k = [o.type, o.sys, o.tx, o.condUid, o.partner, o.from].join("|");
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const btn = (o, label) => `<button class="${S.selected && o.cardId === S.selected ? "hl" : ""}" data-act='${esc(JSON.stringify(o))}'>${esc(label)}</button>`;
  const group = (title, items, none) => `<div class="grp"><b>${title}</b> ${items.length ? items.join(" ") : `<span class="small">${none}</span>`}</div>`;
  const of = (type) => uniq.filter((o) => o.type === type);
  const builds = of("build").map((o) => btn(o, `${o.sys} part${where(o)}`));
  const tests = of("test").map((o) => btn(o, `${SYSTEM_INFO[o.sys].test}: the ${o.sys} system${where(o)}`));
  const sims = of("simulate").map((o) => btn(o, `${txName(o.tx)} for ${condName(o.condUid)}${where(o)}`));
  const collabs = of("collab").map((o) => btn(o, `Ask ${labName(v, o.partner)} for ${o.sys} data`));
  const collabNone = v.collaborate && v.preference.id !== "keep"
    ? "you need a generic part in a system that another lab has tested"
    : "not allowed in this game";
  const cards = [...(v.labs[v.you].hand || []), ...v.row];
  const why = [...new Set(cards.filter((c) => c.type === "tx").flatMap((c) => {
    const stt = statusFor(v, c);
    return stt ? stt.lines.filter((l) => l.startsWith("✗") && !l.includes("No open condition")).map((l) => `${txName(c.tx)}: ${l.slice(2)}`) : [];
  }))];
  const unusable = why.length ? `<div class="whynot"><b>Treatments in your hand or the shared cards that you cannot simulate yet:</b><ul>${why.map((w) => `<li>${esc(w)}</li>`).join("")}</ul></div>` : "";
  return `<p class="small">Choose <b>one</b> action. The card you just drew is marked <span class="new">New</span>.</p>
    ${group("Build a twin part:", builds, "no part card for a system you are missing")}
    ${group("Run a test:", tests, "no test card you can use")}
    ${group("Simulate a treatment:", sims, "no treatment card for an open condition in a system your twin models")}
    ${v.collaborate ? group("Collaborate (if they refuse, your turn ends):", collabs, collabNone) : ""}
    <div class="grp"><b>Or:</b> <button data-act='{"type":"pass"}'>No action: draw 1 more card</button></div>
    <p class="small">Click a card to highlight the actions that use it.</p>`;
}

function revealHTML(v) {
  const r = v.reveal;
  if (!r) return "";
  const rows = r.rows.map((x) => `<tr class="${x.works ? "ok" : "no"}"><td>${esc(x.cond)}</td><td>${esc(labName(v, x.lab))}</td><td>${esc(x.tx)}</td><td>${esc(x.how)}</td><td>${x.points}</td></tr>`).join("");
  const scores = v.labs.map((l) => {
    const s = r.score[l.idx];
    const win = r.winners.includes(l.idx);
    return `<tr class="${win ? "win" : ""}"><td>${esc(labName(v, l.idx))}${win ? " 🏆" : ""}</td><td>${s.treatments}</td><td>${s.tests}</td><td><b>${s.total}</b></td></tr>`;
  }).join("");
  const again = S.mode === "local" || S.mode === "host" ? `<button id="again">Play again (new shuffle)</button>` : "";
  return `<section class="panel reveal"><h2>The reveal</h2>
    <table><tr><th>Condition</th><th>Lab</th><th>Treatment</th><th>What happened</th><th>Points</th></tr>${rows || "<tr><td colspan=5>No recommendations.</td></tr>"}</table>
    <h3>Scores</h3>
    <table><tr><th>Lab</th><th>Points from treatments</th><th>Test cards</th><th>Total</th></tr>${scores}</table>
    <p>${r.winners.length > 1 ? "Shared win" : "Winner"}: ${r.winners.map((i) => esc(labName(v, i))).join(" and ")}. A tie goes to the lab with more treatments that work.</p>
    ${again} <button id="lobby">Back to the lobby</button></section>`;
}

function render() {
  const v = S.view;
  if (!v) return;
  const me = v.labs[v.you];
  const myTurn = v.pending && v.pending.lab === v.you;
  const canPick = myTurn && v.pending.type === "turn";
  const discarding = myTurn && v.pending.type === "discard";
  const openNames = v.open.map((c) => c.name);
  const hand = (me.hand || []).map((c) => cardMini(c, {
    click: canPick || discarding,
    selected: S.selected === c.id || S.discards.has(c.id),
    isNew: c.id === v.drawn,
    status: statusFor(v, c),
    openNames,
  })).join("");
  const row = v.row.map((c) => cardMini(c, { click: canPick, selected: S.selected === c.id, status: statusFor(v, c), openNames })).join("");
  const recent = v.log.slice(-3).reverse().map((e) => `<li class="${e.to != null ? "private" : ""}">${esc(e.text)}</li>`).join("");
  const dock = v.phase === "over" ? "" : `
  <div class="dock">
    <div class="dock-cards">
      <div class="dock-row"><div class="dock-label">Your hand (${me.handCount} of ${RULES.handLimit})</div><div class="flex">${hand}</div></div>
      <div class="dock-row"><div class="dock-label">Shared cards: any lab may use one in place of a card from its hand</div><div class="flex">${row}</div></div>
    </div>
    <div class="dock-actions">
      <div class="status">${statusHTML(v)}${S.error ? ` <span class="error">${esc(S.error)}</span>` : ""}</div>
      ${myTurn ? actionsHTML(v) : `<ul class="recent">${recent}</ul>`}
    </div>
  </div>`;
  const log = v.log.slice(-80).reverse().map((e) => `<li class="${e.to != null ? "private" : ""}">${e.round ? `<span class="small">R${e.round}</span> ` : ""}${esc(e.text)}</li>`).join("");
  const scans = v.preference.id === "scans" ? ` · tests used: ${v.testsUsed} of ${RULES.scansLimit}` : "";
  app.innerHTML = `
  <header>
    <b>Round ${v.round}</b> · case: ${v.caseLeft} face down · lab deck: ${v.deckLeft} · Outcome deck: ${v.outcomeLeft} · discards: ${v.discardCount}${scans} · you are <b style="color:${me.colour}">${esc(me.name)}</b> · seed ${v.seed}
    <button id="lobbyTop" class="right">Leave</button>
  </header>
  <section class="goal goalbar">${GOAL}</section>
  ${v.phase === "over" ? `<div class="status">${statusHTML(v)}</div>` : ""}
  <div class="layout">
    <div class="main">
      <section class="panel"><h3>The patient: ${esc(v.patient)}</h3>
        <div class="flex">${v.preference.id === "none" ? "" : `<div class="pref"><div class="ct">Preference</div><div class="cx">“${esc(v.preference.quote)}”</div><div class="cx"><b>${esc(v.preference.rule)}</b></div></div>`}${realHeartHTML(v)}</div>
      </section>
      <section class="panel"><h3>Open conditions</h3><div class="flex">${v.open.map((c) => condHTML(c, v)).join("") || '<span class="small">None</span>'}</div>
        ${v.closed.length ? `<h3>Closed</h3><div class="flex">${v.closed.map((c) => condHTML(c, v)).join("")}</div>` : ""}</section>
      <section class="panel"><h3>Labs</h3>${v.labs.map((l) => labHTML(v, l)).join("")}</section>
      ${revealHTML(v)}
    </div>
    <div class="side">
      <section class="panel cheat">${cheatBody()}</section>
      <aside class="panel log"><h3>What happened</h3><ul>${log}</ul></aside>
    </div>
  </div>${dock}`;
  fitToWindow();

  app.querySelectorAll(".card.click").forEach((el) => {
    el.onclick = () => {
      const id = el.dataset.card;
      if (discarding) {
        if (S.discards.has(id)) S.discards.delete(id);
        else if (S.discards.size < v.pending.count) S.discards.add(id);
      } else {
        S.selected = S.selected === id ? null : id;
      }
      render();
    };
  });
  app.querySelectorAll("[data-act]").forEach((el) => {
    el.onclick = () => send(JSON.parse(el.dataset.act));
  });
  const dd = document.getElementById("doDiscard");
  if (dd) dd.onclick = () => send({ cardIds: [...S.discards] });
  const again = document.getElementById("again");
  if (again) again.onclick = () => begin(true);
  for (const id of ["lobby", "lobbyTop"]) {
    const b = document.getElementById(id);
    if (b) b.onclick = () => { if (S.mode === "local" || confirm("Leave this game?")) leave(); };
  }
}

// Keep the table clear of the pinned bar, now and whenever the window changes size
function fitToWindow() {
  const bar = app.querySelector(".dock");
  const h = bar ? bar.offsetHeight : 0;
  app.style.paddingBottom = h ? `${h + 16}px` : "";
  const side = app.querySelector(".side");
  if (side) side.style.maxHeight = `calc(100vh - ${h + 24}px)`;
}
let resizeTimer = null;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => (S.view && S.mode !== "lobby" ? render() : fitToWindow()), 100);
});

renderLobby();
