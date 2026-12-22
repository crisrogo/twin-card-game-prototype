// The game screen: lobby, table, and controls. Plain DOM, no framework.
// Every text goes through T() (i18n.js): English is the key, Spanish comes from the dictionary.
import { newGame, decide, viewFor } from "./engine.js?v=16";
import { botDecide, POOL_SIMPLE as POOL } from "./bots.js?v=16";
import { SYSTEMS, SYSTEM_INFO, TREATMENTS, TREATS, TREAT_SYSTEMS, RULES, LAB_NAMES } from "./cards.js?v=16";
import { T, FMT, LANG, setLang, joinAnd } from "./i18n.js?v=16";
import * as net from "./net.js?v=16";

const VERSION = "16"; // bump_version.py keeps this in step with the ?v= of every file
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
  form: null,             // the lobby fields, kept when the language changes
  msg: null,              // { k, p }: a message, translated when shown
  error: null,
};

// The rules the prototype plays: the v0.10 trial with the smaller card set, 1 Normal card and
// 2 traits per real heart deck, private reveals, 4 hearts per condition (Urgent 3), and -1 point
// when a trait stops your treatment
const TRIAL = { preference: "none", simple: true, resolveOnClose: true, privateReveal: true, normalCards: 1, hearts: 4, heartsUrgent: 3, traitPenalty: 1 };
const BOT_SPEED = 700; // ms between bot moves

const goal = () => `<p><b>${T("Your goal:")}</b> ${T("score the most points by recommending treatments that will work, before each condition closes.")}</p>
  <ul>
  <li>${T("A condition needs a twin part in its system: Electrical, Mechanical, or Vascular.")}</li>
  <li>${T("A trait in the real heart stops one treatment: −1 point. Running a test shows which, and scores 1.")}</li>
  </ul>`;

const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const tr = (m) => (m ? T(m.k, m.p) : "");
const sysClass = (s) => (s ? "sys-" + s[0] : "sys-X");
const letter = (i) => "ABCDE"[i];
const whoIs = (v, l) => (l.kind === "bot" ? T("bot, {strategy}", { strategy: l.strategy }) : l.idx === v.you ? "" : l.player);
const labName = (v, i) => {
  const l = v.labs[i];
  const w = l.kind === "bot" ? T("bot, {strategy}", { strategy: l.strategy }) : l.player;
  return w ? `${FMT.lab(i)} (${w})` : FMT.lab(i);
};
const cardName = (c) => (c.type === "part" ? T("{sys} part", { sys: c.sys }) : c.type === "test" ? FMT.test(c.sys) : FMT.tx(c.tx));

// ---------------- language ----------------
const langSwitch = () => `<span class="lang">${[["en", "English"], ["es", "Español"]]
  .map(([l, n]) => `<button class="${LANG === l ? "on" : ""}" data-lang="${l}" lang="${l}">${n}</button>`).join("")}</span>`;
function wireLang() {
  app.querySelectorAll("[data-lang]").forEach((b) => {
    b.onclick = () => {
      if (S.mode === "lobby") S.form = readForm();
      setLang(b.dataset.lang);
      if (S.mode === "lobby") renderLobby();
      else if (S.mode === "host-wait") renderHostWait();
      else if (S.mode === "guest-wait") renderGuestWait();
      else render();
    };
  });
}

// ---------------- lobby ----------------
function readForm() {
  const val = (id) => document.getElementById(id)?.value;
  return { name: val("name"), pulse: val("pulse"), nbots: val("nbots"), code: val("code") };
}
function you() {
  const name = (document.getElementById("name")?.value || "").trim() || T("Player");
  const pulse = parseInt(document.getElementById("pulse")?.value, 10);
  localStorage.setItem("twincg-name", name);
  return { name, pulse: Number.isFinite(pulse) ? pulse : 70 };
}

function renderLobby() {
  const f = S.form || {};
  const name = f.name ?? localStorage.getItem("twincg-name") ?? "";
  const nbots = f.nbots || "2";
  app.innerHTML = `
  <div class="topline">${langSwitch()}</div>
  <h1>${T("Cardiac twin card game: online prototype")}</h1>
  <p class="sub">${T("Rules v0.10 trial: 6 conditions and 8 treatments; a trait in two systems out of three; 4 hearts per condition (Urgent 3); each condition is resolved when it closes, and only the labs that recommended for it see its real heart card; a treatment that a trait stops scores −1. Personalised parts, Collaborate, and preference cards are set aside for now. A bare-minimum prototype for trying the dynamics; the name of the game is still a placeholder. Prototype version {v}.", { v: VERSION })}</p>
  <section class="panel goal">${goal()}</section>
  <section class="panel">
    <label>${T("Your name")} <input id="name" value="${esc(name)}" placeholder="${esc(T("Your name"))}"></label>
    <label>${T("Your resting pulse, beats per minute")} <input id="pulse" type="number" min="30" max="200" value="${esc(f.pulse || "70")}"></label>
    <p class="hint">${T("Count your pulse for 15 seconds and multiply by 4. The lowest heart rate starts.")}</p>
  </section>
  <section class="panel">
    <h2>${T("Play against bots")}</h2>
    <label>${T("Bots")} <select id="nbots">${[1, 2, 3, 4].map((n) => `<option ${String(n) === nbots ? "selected" : ""}>${n}</option>`).join("")}</select></label>
    <p class="hint">${T("Each bot plays one of four strategies, chosen at random.")}</p>
    <button id="startBots">${T("Start")}</button>
  </section>
  <section class="panel">
    <h2>${T("Play online with one more player")}</h2>
    <p>${T("One of you creates a room and shares the code; the other joins with it. Bots can fill more seats.")}</p>
    <button id="create">${T("Create a room")}</button>
    <span class="or">${T("or")}</span>
    <label class="inline">${T("Room code")} <input id="code" maxlength="4" size="5" style="text-transform:uppercase" value="${esc(f.code || "")}"></label>
    <button id="join">${T("Join")}</button>
    <p class="status">${esc(tr(S.msg))}</p>
  </section>
  ${cheatSheet()}`;
  S.form = null;
  document.getElementById("startBots").onclick = startLocal;
  document.getElementById("create").onclick = createRoom;
  document.getElementById("join").onclick = joinRoomUI;
  wireLang();
}

function cheatSheet() {
  return `<details class="panel"><summary>${T("How to play: the cheat sheet")}</summary>
  <p>${T("<b>The idea.</b> Each player leads a lab that builds a digital twin of one patient, one part per system (Electrical, Mechanical, Vascular), and uses it to simulate treatments. One condition of the patient’s case turns up each round. The real heart (three face-down cards) says how this patient differs from the average. When a condition closes, the labs that recommended for it look at its real heart card, and each recommendation scores if it works.")}</p>
  ${cheatBody()}</details>`;
}

function cheatBody() {
  return `<h3>${T("Cheat sheet")}</h3>
  ${goal()}
  <p>${T("<b>Your turn:</b> you draw 1 card. Then one action, with a card from your hand or the shared cards:")}</p>
  <ul>
  <li>${T("<b>Build</b> a twin part, one per system: your lab can then simulate treatments for that system.")}</li>
  <li>${T("<b>Run a test:</b> look, alone, at one real heart card you have not seen yet. Keep the test card face up: 1 point at the end.")}</li>
  <li>${T("<b>Simulate:</b> a treatment face down on an open condition it treats. You need a part in its system. Once per condition.")}</li>
  <li>${T("<b>No action:</b> draw 1 more.")}</li>
  </ul>
  <p>${T("Keep at most 6 cards. <b>Emergencies</b> close at the end of the round they turn up.")}</p>
  <p>${T("<b>Shared cards:</b> 4 face-up cards that any lab may use in place of a card from its hand; a new one goes out at once.")}</p>
  <p>${T("<b>End of round:</b> a heart on every open condition; outlines full: closed. A condition has 4 hearts (Urgent 3).")}</p>
  <p>${T("<b>A closed condition is resolved at once:</b> the labs that recommended for it look, alone, at its system’s real heart card; then each recommendation is turned face up. A trait stops its treatment: −1 point, and the card stays in front of you. Otherwise draw an Outcome card.")}</p>
  <p>${T("<b>Scoring:</b> a treatment that works: its condition’s points. A treatment that a trait stops: −1. Each of your test cards: 1 point. Tie: more treatments that work.")}</p>`;
}

// ---------------- starting games ----------------
function startLocal() {
  const me = you();
  const nbots = parseInt(document.getElementById("nbots").value, 10);
  S.speed = BOT_SPEED;
  const labs = [{ name: LAB_NAMES[0], player: me.name, kind: "human", pulse: me.pulse }];
  for (let k = 0; k < nbots; k++) labs.push(botLab(LAB_NAMES[k + 1]));
  S.settings = { labs, ...TRIAL };
  S.mode = "local";
  S.me = 0;
  begin();
}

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
  S.error = null;
  refresh();
}

// ---------------- online ----------------
async function createRoom() {
  const me = you();
  S.code = net.newCode();
  S.msg = { k: "Opening a room..." };
  renderLobby();
  try {
    S.conn = await net.hostRoom(S.code, {
      onOpen: () => { S.mode = "host-wait"; S.me = 0; S.hostYou = me; renderHostWait(); },
      onGuest: () => { S.msg = { k: "A player connected." }; },
      onData: (m) => hostReceive(m),
      onClose: () => { S.guestGone = true; S.error = { k: "The other player has left the room." }; if (S.mode === "host") refresh(); else renderHostWait(); },
      onError: (e) => {
        if (e.type === "unavailable-id") { S.conn?.close(); createRoom(); return; }
        S.msg = { k: "Connection problem: {msg}", p: { msg: e.message || e.type } };
        if (S.mode === "lobby") renderLobby(); else { S.error = S.msg; render(); }
      },
    });
  } catch (e) {
    S.msg = { k: e.message };
    renderLobby();
  }
}

function renderHostWait() {
  app.innerHTML = `
  <div class="topline">${langSwitch()}</div>
  <h1>${T("Room {code}", { code: esc(S.code) })}</h1>
  <section class="panel">
    <p class="big">${T("Room code: <b>{code}</b>", { code: esc(S.code) })}</p>
    <p>${S.guest ? T("<b>{name}</b> has joined (pulse {n}).", { name: esc(S.guest.name), n: S.guest.pulse }) : T("Waiting for the other player to join with this code...")}</p>
    <label>${T("Extra bots")} <select id="nbots">${[0, 1, 2, 3].map((n) => `<option>${n}</option>`).join("")}</select></label>
    <p class="hint">${T("Bots play random strategies.")}</p>
    <button id="startOnline" ${S.guest ? "" : "disabled"}>${T("Start the game")}</button>
    <button id="leave">${T("Leave")}</button>
    <p class="status">${esc(tr(S.error))}</p>
  </section>`;
  document.getElementById("startOnline").onclick = startOnline;
  document.getElementById("leave").onclick = leave;
  wireLang();
}

function hostReceive(m) {
  if (m.t === "hello") {
    S.guest = { name: String(m.name || "Guest").slice(0, 24), pulse: Number.isFinite(m.pulse) ? m.pulse : 70 };
    S.error = null;
    if (S.mode === "host-wait") renderHostWait();
  } else if (m.t === "decide" && S.mode === "host" && S.st && S.st.pending && S.st.pending.lab === S.guestIdx) {
    const r = decide(S.st, S.guestIdx, m.d);
    if (!r.ok) S.conn.send({ t: "error", error: r.error, p: r.p });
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
  S.settings = { labs, ...TRIAL };
  S.mode = "host";
  S.me = 0;
  S.guestIdx = 1;
  begin();
}

function renderGuestWait() {
  app.innerHTML = `<div class="topline">${langSwitch()}</div><h1>${T("Room {code}", { code: esc(S.code) })}</h1>
    <section class="panel"><p>${T("Connected. Waiting for the host to start the game...")}</p><button id="leave">${T("Leave")}</button></section>`;
  document.getElementById("leave").onclick = leave;
  wireLang();
}

async function joinRoomUI() {
  const me = you();
  const code = document.getElementById("code").value.trim().toUpperCase();
  if (code.length !== 4) { S.msg = { k: "Type the 4-letter room code." }; renderLobby(); return; }
  S.code = code;
  S.msg = { k: "Connecting..." };
  renderLobby();
  const timeout = setTimeout(() => { if (S.mode === "lobby") { S.msg = { k: "No answer from that room. Check the code, or ask the host to create a new room." }; renderLobby(); } }, 20000);
  try {
    S.conn = await net.joinRoom(code, {
      onOpen: () => {
        clearTimeout(timeout);
        S.conn.send({ t: "hello", name: me.name, pulse: me.pulse });
        S.mode = "guest-wait";
        renderGuestWait();
      },
      onData: (m) => {
        if (m.t === "view") { S.mode = "guest"; S.view = m.view; S.me = m.view.you; S.error = null; render(); }
        else if (m.t === "error") { S.error = { k: m.error, p: m.p }; render(); }
        else if (m.t === "full") { S.msg = { k: "That room already has two players." }; S.mode = "lobby"; renderLobby(); }
      },
      onClose: () => { S.error = { k: "The host has left the room." }; if (S.mode === "guest") render(); else { S.mode = "lobby"; S.msg = S.error; renderLobby(); } },
      onError: (e) => {
        clearTimeout(timeout);
        S.msg = e.type === "peer-unavailable" ? { k: "There is no room {code}. Check the code.", p: { code } } : { k: "Connection problem: {msg}", p: { msg: e.message || e.type } };
        if (S.mode === "guest") { S.error = S.msg; render(); } else { S.mode = "lobby"; renderLobby(); }
      },
    });
  } catch (e) {
    S.msg = { k: e.message };
    renderLobby();
  }
}

function leave() {
  S.conn?.close();
  S.conn = null;
  S.guest = null;
  S.mode = "lobby";
  S.msg = null;
  S.error = null;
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
  S.error = null;
  if (S.mode === "guest") {
    S.conn.send({ t: "decide", d });
    S.selected = null;
    S.discards.clear();
    return;
  }
  const r = decide(S.st, S.me, d);
  if (!r.ok) S.error = { k: r.error, p: r.p };
  S.selected = null;
  S.discards.clear();
  refresh();
}

// ---------------- drawing the table ----------------
const sysTag = (sys) => `<span class="tag ${sysClass(sys)}">${esc(FMT.sys(sys))}</span>`;

// Can my lab use this card now? { ok, lines } with one line per reason (null when the game is over)
function statusFor(v, c) {
  if (v.phase === "over") return null;
  const me = v.labs[v.you];
  const p = { sys: c.sys };
  if (c.type === "part") {
    return me.parts[c.sys]
      ? { ok: false, lines: [T("✗ You already have a {sys} part.", p)] }
      : { ok: true, lines: [T("✓ Build it: your twin gets a {sys} part.", p)] };
  }
  if (c.type === "test") {
    if (v.preference.id === "scans" && v.testsUsed >= RULES.scansLimit) return { ok: false, lines: [T("✗ The 4 tests of this game are used up.")] };
    if (v.realHeart[c.sys].faceUp) return { ok: false, lines: [T("✗ The {sys} real heart card is already face up for everyone.", p)] };
    if (me.tested.includes(c.sys)) return { ok: false, lines: [T("✗ You have already run the {sys} test.", p)] };
    if (v.realHeart[c.sys].known) return { ok: false, lines: [T("✗ You have already seen the {sys} real heart card.", p)] };
    return { ok: true, lines: [T("✓ Run this test: see the {sys} real heart card; 1 point at the end.", p)] };
  }
  const targets = v.open.filter((cond) => cond.treatedBy.includes(c.tx));
  if (!targets.length) return { ok: false, lines: [T("✗ No open condition it treats right now.")] };
  let ok = false;
  const lines = targets.map((cond) => {
    const why = simWhy(v, me, cond, c.tx);
    if (!why) ok = true;
    if (!why && stoppedForMe(v, cond, c.tx)) return T("⚠ {cond}: the real heart card you saw stops it (−1 point).", { cond: cond.name });
    return why ? T("✗ {cond}: {why}", { cond: cond.name, why }) : T("✓ {cond}: you can simulate it.", { cond: cond.name });
  });
  return { ok, lines };
}

// Does a real heart card that my lab has seen stop tx for cond?
function stoppedForMe(v, cond, tx) {
  const me = v.labs[v.you];
  if (!cond.system || !me.known || !Object.prototype.hasOwnProperty.call(me.known, cond.system)) return false;
  const res = me.known[cond.system];
  return !!(res && res.tx === tx);
}

// Why my lab cannot simulate tx for cond (the same checks as canSimulate in engine.js), or null
function simWhy(v, me, cond, tx) {
  if (cond.recs.some((r) => r.lab === v.you)) return T("you already recommended for it.");
  if (cond.system && !me.parts[cond.system]) return T("needs a {sys} part.", { sys: cond.system });
  const kind = TREATMENTS[tx].kind;
  if (v.preference.id === "surgery" && kind === "invasive" && !me.tested.includes(cond.system)) return T("the patient accepts an invasive treatment only if you have tested the {sys} system.", { sys: cond.system });
  if (v.preference.id === "tablets" && kind === "medicine" && me.meds >= 2) return T("you have already recommended 2 medicines.");
  return null;
}

// A compact card for the pinned bar. The full card text is in its tooltip.
function cardMini(c, opts = {}) {
  const st = opts.status;
  const state = st ? (st.ok ? "ok" : "no") : "";
  const cls = c.type === "part" ? sysClass(c.sys) : c.type === "test" ? "test b-" + c.sys[0] : "tx k-" + TREATMENTS[c.tx].kind;
  let sub = T("Twin part");
  let tip = T("Lets your lab simulate treatments for {sys} conditions.", { sys: c.sys });
  if (c.type === "test") {
    sub = T("{tag} test", { tag: sysTag(c.sys) });
    tip = T("Run this test to look, alone, at the real heart’s {sys} card. Keep it face up: 1 point at the end.", { sys: c.sys });
  } else if (c.type === "tx") {
    const t = TREATMENTS[c.tx];
    sub = `${esc(T(t.kind))}: ${TREAT_SYSTEMS[c.tx].map(sysTag).join(" ")}`;
    tip = T("Treats: {list}.", { list: TREATS[c.tx].map((n) => T(n)).join(", ") }) + (t.watch ? " " + T("Watch out: {w}.", { w: T(t.watch) }) : "");
  }
  const line = st ? (st.ok ? st.lines.find((l) => l.startsWith("✓")) || st.lines.find((l) => l.startsWith("⚠")) : st.lines[0]) : "";
  const warn = st && st.ok && !st.lines.some((l) => l.startsWith("✓")) ? " warn" : "";
  const more = st && st.lines.length > 1 ? ` <span class="more">${T("+{n} more", { n: st.lines.length - 1 })}</span>` : "";
  const fullTip = st ? `${tip}\n${st.lines.join("\n")}` : tip;
  return `<div class="card mini-card ${cls} ${state}${warn} ${opts.selected ? "selected" : ""} ${opts.click ? "click" : ""}" data-card="${c.id}" title="${esc(fullTip)}">
    <div class="ct">${esc(cardName(c))}${opts.isNew ? ` <span class="new">${T("New")}</span>` : ""}</div>
    <div class="cs">${sub}</div>
    ${st ? `<div class="st ${state}${warn}">${esc(line)}${more}</div>` : ""}</div>`;
}

function condHTML(c, v) {
  const hearts = "♥".repeat(c.hearts) + "♡".repeat(c.need - c.hearts);
  const recs = c.recs.map((r) => {
    const l = v.labs[r.lab];
    return `<span class="mk" style="background:${l.colour}" title="${esc(labName(v, r.lab))}">${letter(r.lab)}${r.tx ? ": " + esc(FMT.tx(r.tx)) : ""}</span>`;
  }).join(" ");
  const kind = c.emergency ? T("Emergency") : c.urgent ? T("Urgent") : "";
  let need = "";
  if (!c.closedRound && v.phase !== "over") {
    const part = c.system ? v.labs[v.you].parts[c.system] : null;
    const p = { sys: c.system };
    need = !c.system
      ? `<div class="need ok">${T("Needs no twin part.")}</div>`
      : part
        ? `<div class="need ok">${T("Needs a {sys} part. ✓ You have one.", p)}</div>`
        : `<div class="need no">${T("Needs a {sys} part. ✗ You have none.", p)}</div>`;
  }
  const results = c.results
    ? `<div class="results">${c.results.length ? c.results.map((x) => `<div class="res ${x.works ? "ok" : "no"}" title="${esc(FMT.how(x.how))}"><b>${letter(x.lab)}</b> ${esc(FMT.tx(x.tx))}: ${x.works ? `✓ +${x.points}` : x.points < 0 ? `✗ −${-x.points}` : "✗ 0"}</div>`).join("") : `<span class="small">${T("No recommendations")}</span>`}</div>`
    : `<div class="recs">${recs || `<span class="small">${T("No recommendations")}</span>`}</div>`;
  return `<div class="cond ${sysClass(c.system)} ${c.closedRound ? "closed" : ""}">
    <div class="ct">${esc(T(c.name))}</div>
    <div class="cs">${esc(FMT.sys(c.system))}${kind ? ", " + kind : ""}</div>
    ${need}
    <div class="cx">${esc(T("Treated by: {list}", { list: c.treatedBy.map(FMT.tx).join(", ") }))}</div>
    <div class="hearts" title="${esc(T("{a} of {b} hearts", { a: c.hearts, b: c.need }))}">${hearts} <span class="small">${c.closedRound ? T("closed") : T("{n} round(s) left", { n: c.need - c.hearts })}</span></div>
    <div class="cx"><b>${T("Works: {n} points", { n: c.points })}</b></div>
    ${results}</div>`;
}

function labHTML(v, l) {
  const who = l.idx === v.you ? T("you") : l.kind === "bot" ? whoIs(v, l) : l.player ? T("{name}, online", { name: l.player }) : "";
  const parts = SYSTEMS.map((s) => `<span class="part ${l.parts[s] ? sysClass(s) : "none"}">${esc(FMT.sys(s))}: ${l.parts[s] ? T("built") : T("none")}</span>`).join(" ");
  const turn = v.pending && v.pending.lab === l.idx ? " turn" : "";
  const first = l.idx === v.firstPlayer ? " · " + T("first player this round") : "";
  const tests = l.tested.length ? l.tested.map(FMT.sys).join(", ") : T("none");
  return `<div class="lab${turn}" style="border-color:${l.colour}">
    <div><b style="color:${l.colour}">${esc(FMT.lab(l.idx))}</b> <span class="small">(${esc(who)}; ${T("pulse {n}", { n: l.pulse })})${first}</span></div>
    <div>${parts}</div>
    <div class="small">${esc(T("Recommendations: {n} · test cards: {tests} · cards in hand: {h}", { n: l.recCount, tests, h: l.handCount }))}</div></div>`;
}

function realHeartHTML(v) {
  const me = v.labs[v.you];
  return SYSTEMS.map((s) => {
    const r = v.realHeart[s];
    if (!r.known) return `<div class="rh ${sysClass(s)} down"><div class="ct">${esc(FMT.sys(s))}</div><div class="cx">${T("Real heart, face down")}</div></div>`;
    const res = r.res;
    const how = r.faceUp ? T("Face up for everyone") : me.tested.includes(s) ? T("Only you know (your test)") : T("Only you know (you recommended for a condition here)");
    return `<div class="rh b-${s[0]}"><div class="ct">${esc(FMT.sys(s))}: ${esc(res ? T(res.name) : T("Normal"))}</div><div class="cx">${esc(res ? T(res.text) : T(SYSTEM_INFO[s].normal))}</div><div class="small">${how}</div></div>`;
  }).join("");
}

function statusHTML(v) {
  const p = v.pending;
  if (v.phase === "over") return T("The game is over: see the count below.");
  const name = esc(labName(v, p.lab));
  if (p.type === "turn") return p.lab === v.you ? T("<b>Your turn.</b> Your card for this turn is already drawn. Choose one action below.") : T("{name} is taking a turn...", { name });
  if (p.type === "answer") {
    return p.lab === v.you
      ? T("<b>{name} asks you to share your {sys} data.</b>", { name: esc(labName(v, p.asker)), sys: p.sys })
      : T("{name} is deciding whether to share {sys} data with {name2}...", { name, sys: p.sys, name2: esc(labName(v, p.asker)) });
  }
  return p.lab === v.you ? T("<b>Discard {n} card(s)</b> down to {limit}.", { n: p.count, limit: RULES.handLimit }) : T("{name} is discarding...", { name });
}

function actionsHTML(v) {
  const p = v.pending;
  if (!p || p.lab !== v.you) return "";
  if (p.type === "answer") {
    return `<p>${T("If you agree, they look at the {sys} real heart card, and your marker personalises their {sys} part: +1 point for you at the end, but their twin now sees that system as well as yours.", { sys: p.sys })}</p>
      <button data-act='{"yes":true}'>${T("Agree to share")}</button> <button data-act='{"yes":false}'>${T("Refuse")}</button>`;
  }
  if (p.type === "discard") {
    return `<p>${T("Click cards in your hand to choose them ({a} of {b}).", { a: S.discards.size, b: p.count })}</p>
      <button id="doDiscard" ${S.discards.size === p.count ? "" : "disabled"}>${T("Discard the chosen cards")}</button>`;
  }
  const L = v.legal || [];
  const condName = (uid) => v.open.find((c) => c.uid === uid)?.name;
  const where = (o) => (o.from === "row" ? " " + T("(shared card)") : "");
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
  const builds = of("build").map((o) => btn(o, T("{sys} part", { sys: o.sys }) + where(o)));
  const tests = of("test").map((o) => btn(o, T("{test}: the {sys} system", { test: o.sys, sys: o.sys }) + where(o)));
  const sims = of("simulate").map((o) => {
    const cond = v.open.find((c) => c.uid === o.condUid);
    const label = stoppedForMe(v, cond, o.tx) ? T("{tx} for {cond} (a trait stops it: −1)", { tx: o.tx, cond: cond.name }) : T("{tx} for {cond}", { tx: o.tx, cond: cond.name });
    return btn(o, label + where(o));
  });
  const collabs = of("collab").map((o) => btn(o, T("Ask {name} for {sys} data", { name: labName(v, o.partner), sys: o.sys })));
  const collabNone = v.collaborate && v.preference.id !== "keep"
    ? T("you need a generic part in a system that another lab has tested")
    : T("not allowed in this game");
  return `<p class="small">${T("Choose <b>one</b> action. The card you just drew is marked {new}.", { new: `<span class="new">${T("New")}</span>` })}</p>
    ${group(T("Build a twin part:"), builds, T("no part card for a system you are missing"))}
    ${group(T("Run a test:"), tests, T("no test card you can use"))}
    ${group(T("Simulate a treatment:"), sims, T("no treatment card for an open condition in a system your twin models"))}
    ${v.collaborate ? group(T("Collaborate (if they refuse, your turn ends):"), collabs, collabNone) : ""}
    <div class="grp"><b>${T("Or:")}</b> <button data-act='{"type":"pass"}'>${T("No action: draw 1 more card")}</button></div>
    <p class="small">${T("Click a card to highlight the actions that use it.")}</p>`;
}

function revealHTML(v) {
  const r = v.reveal;
  if (!r) return "";
  const rows = r.rows.map((x) => `<tr class="${x.works ? "ok" : "no"}"><td>${esc(T(x.cond))}</td><td>${esc(labName(v, x.lab))}</td><td>${esc(FMT.tx(x.tx))}</td><td>${esc(FMT.how(x.how))}</td><td>${x.points < 0 ? "−" + -x.points : x.points}</td></tr>`).join("");
  const scores = v.labs.map((l) => {
    const s = r.score[l.idx];
    const win = r.winners.includes(l.idx);
    return `<tr class="${win ? "win" : ""}"><td>${esc(labName(v, l.idx))}${win ? " 🏆" : ""}</td><td>${s.treatments < 0 ? "−" + -s.treatments : s.treatments}</td><td>${s.tests}</td><td><b>${s.total < 0 ? "−" + -s.total : s.total}</b></td></tr>`;
  }).join("");
  const again = S.mode === "local" || S.mode === "host" ? `<button id="again">${T("Play again (new shuffle)")}</button>` : "";
  const names = esc(joinAnd(r.winners.map((i) => labName(v, i))));
  return `<section class="panel reveal"><h2>${T("The count")}</h2>
    <table><tr><th>${T("Condition")}</th><th>${T("Lab")}</th><th>${T("Treatment")}</th><th>${T("What happened")}</th><th>${T("Points")}</th></tr>${rows || `<tr><td colspan=5>${T("No recommendations.")}</td></tr>`}</table>
    <h3>${T("Scores")}</h3>
    <table><tr><th>${T("Lab")}</th><th>${T("Points from treatments")}</th><th>${T("Test cards")}</th><th>${T("Total")}</th></tr>${scores}</table>
    <p>${r.winners.length > 1 ? T("Shared win: {names}. A tie goes to the lab with more treatments that work.", { names }) : T("Winner: {names}. A tie goes to the lab with more treatments that work.", { names })}</p>
    ${again} <button id="lobby">${T("Back to the lobby")}</button></section>`;
}

function render() {
  const v = S.view;
  if (!v) return;
  const me = v.labs[v.you];
  const myTurn = v.pending && v.pending.lab === v.you;
  const canPick = myTurn && v.pending.type === "turn";
  const discarding = myTurn && v.pending.type === "discard";
  const hand = (me.hand || []).map((c) => cardMini(c, {
    click: canPick || discarding,
    selected: S.selected === c.id || S.discards.has(c.id),
    isNew: c.id === v.drawn,
    status: statusFor(v, c),
  })).join("");
  const row = v.row.map((c) => cardMini(c, { click: canPick, selected: S.selected === c.id, status: statusFor(v, c) })).join("");
  const line = (e) => esc(T(e.k, e.p));
  const recent = v.log.slice(-3).reverse().map((e) => `<li class="${typeof e.to === "number" ? "private" : ""}">${line(e)}</li>`).join("");
  const error = S.error ? ` <span class="error">${esc(tr(S.error))}</span>` : "";
  const dock = v.phase === "over" ? "" : `
  <div class="dock">
    <div class="dock-cards">
      <div class="dock-row"><div class="dock-label">${T("Your hand ({n} of {m})", { n: me.handCount, m: RULES.handLimit })}</div><div class="flex">${hand}</div></div>
      <div class="dock-row"><div class="dock-label">${T("Shared cards: any lab may use one in place of a card from its hand")}</div><div class="flex">${row}</div></div>
    </div>
    <div class="dock-actions">
      <div class="status">${statusHTML(v)}${error}</div>
      ${myTurn ? actionsHTML(v) : `<ul class="recent">${recent}</ul>`}
    </div>
  </div>`;
  const log = v.log.slice(-80).reverse().map((e) => `<li class="${typeof e.to === "number" ? "private" : ""}">${e.round ? `<span class="small">R${e.round}</span> ` : ""}${line(e)}</li>`).join("");
  const scans = v.preference.id === "scans" ? " · " + T("tests used: {a} of {b}", { a: v.testsUsed, b: RULES.scansLimit }) : "";
  const pref = v.preference.id === "none" ? ""
    : `<div class="pref"><div class="ct">${T("Preference")}</div><div class="cx">“${esc(T(v.preference.quote))}”</div><div class="cx"><b>${esc(T(v.preference.rule))}</b></div></div>`;
  app.innerHTML = `
  <header>
    <span><b>${T("Round {n}", { n: v.round })}</b> · ${T("case: {n} face down", { n: v.caseLeft })} · ${T("lab deck: {n}", { n: v.deckLeft })} · ${T("Outcome deck: {n}", { n: v.outcomeLeft })} · ${T("discards: {n}", { n: v.discardCount })}${scans} · ${T("you are {who}", { who: `<b style="color:${me.colour}">${esc(FMT.lab(me.idx))}</b>` })} · ${T("seed {n}", { n: v.seed })}</span>
    <span class="right">${langSwitch()} <button id="lobbyTop">${T("Leave")}</button></span>
  </header>
  <section class="goal goalbar">${goal()}</section>
  ${v.phase === "over" ? `<div class="status">${statusHTML(v)}</div>` : ""}
  <div class="layout">
    <div class="main">
      <section class="panel"><h3>${T("The patient: {name}", { name: esc(v.patient) })}</h3>
        <div class="flex">${pref}${realHeartHTML(v)}</div>
      </section>
      <section class="panel"><h3>${T("Open conditions")}</h3><div class="flex">${v.open.map((c) => condHTML(c, v)).join("") || `<span class="small">${T("None")}</span>`}</div>
        ${v.closed.length ? `<h3>${T("Closed")}</h3><div class="flex">${v.closed.map((c) => condHTML(c, v)).join("")}</div>` : ""}</section>
      <section class="panel"><h3>${T("Labs")}</h3>${v.labs.map((l) => labHTML(v, l)).join("")}</section>
      ${revealHTML(v)}
    </div>
    <div class="side">
      <section class="panel cheat">${cheatBody()}</section>
      <aside class="panel log"><h3>${T("What happened")}</h3><ul>${log}</ul></aside>
    </div>
  </div>${dock}`;
  fitToWindow();
  wireLang();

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
    if (b) b.onclick = () => { if (S.mode === "local" || confirm(T("Leave this game?"))) leave(); };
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

setLang(LANG);
renderLobby();
