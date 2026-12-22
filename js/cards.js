// Card data for rules v0.8 (design_notes.md, section 4; cards_v08.md). Same counts as simulation/simulate_v08.py.

export const SYSTEMS = ["Electrical", "Mechanical", "Vascular"];

export const SYSTEM_INFO = {
  Electrical: { plain: "the wiring: rhythm", test: "ECG", normal: "Normal: no trait in this system; any treatment can work." },
  Mechanical: { plain: "the pump: muscle and valves", test: "Heart MRI", normal: "Normal: no trait in this system; any treatment can work." },
  Vascular: { plain: "the pipes: arteries", test: "CT scan of the arteries", normal: "Normal: no trait in this system; any treatment can work." },
};

// key -> name, copies, kind (medicine, invasive, procedure), the trait to watch out for
export const TREATMENTS = {
  "beta-blocker": { name: "Beta-blocker", copies: 4, kind: "medicine", watch: "Very weak pump (Mechanical conditions)" },
  "antiarrhythmic": { name: "Antiarrhythmic drug", copies: 3, kind: "medicine", watch: "Long QT" },
  "ACE inhibitor": { name: "ACE inhibitor", copies: 3, kind: "medicine", watch: null },
  "water tablet": { name: "Water tablet", copies: 3, kind: "medicine", watch: null },
  "antibiotics": { name: "Antibiotics", copies: 3, kind: "medicine", watch: null },
  "ablation": { name: "Catheter ablation", copies: 3, kind: "invasive", watch: "Scar" },
  "pacemaker": { name: "Pacemaker", copies: 3, kind: "invasive", watch: null },
  "ICD": { name: "ICD", copies: 2, kind: "invasive", watch: null },
  "stent": { name: "Stent", copies: 3, kind: "invasive", watch: "Calcified arteries" },
  "bypass": { name: "Bypass surgery", copies: 2, kind: "invasive", watch: "Narrowing all along" },
  "valve replacement": { name: "Valve replacement", copies: 3, kind: "invasive", watch: "Unusual valve shape" },
  "electric shock": { name: "Electric shock", copies: 2, kind: "procedure", watch: null },
};

export const CONDITIONS = [
  { key: "af", name: "Atrial fibrillation", system: "Electrical", treatedBy: ["beta-blocker", "antiarrhythmic", "ablation", "electric shock"], urgent: false },
  { key: "block", name: "Heart block", system: "Electrical", treatedBy: ["pacemaker"], urgent: false },
  { key: "vt", name: "Ventricular tachycardia", system: "Electrical", treatedBy: ["antiarrhythmic", "ablation", "ICD"], urgent: true },
  { key: "flutter", name: "Atrial flutter", system: "Electrical", treatedBy: ["beta-blocker", "ablation", "electric shock"], urgent: false },
  { key: "hf", name: "Heart failure", system: "Mechanical", treatedBy: ["ACE inhibitor", "beta-blocker", "water tablet"], urgent: false },
  { key: "stiff", name: "Stiff valve", system: "Mechanical", treatedBy: ["valve replacement"], urgent: false },
  { key: "thick", name: "Inherited thick heart muscle", system: "Mechanical", treatedBy: ["beta-blocker", "ICD"], urgent: false },
  { key: "leaky", name: "Leaky valve", system: "Mechanical", treatedBy: ["valve replacement", "water tablet"], urgent: false },
  { key: "blocked", name: "Blocked artery", system: "Vascular", treatedBy: ["stent", "bypass"], urgent: true },
  { key: "narrowed", name: "Narrowed artery", system: "Vascular", treatedBy: ["beta-blocker", "stent", "bypass"], urgent: false },
  { key: "hbp", name: "High blood pressure", system: "Vascular", treatedBy: ["ACE inhibitor", "beta-blocker", "water tablet"], urgent: false },
  { key: "aorta", name: "Bulging aorta", system: "Vascular", treatedBy: ["stent", "beta-blocker"], urgent: false },
];

export const EMERGENCIES = [
  { key: "infection", name: "New infection", system: null, treatedBy: ["antibiotics"], copies: 2 },
  { key: "fluid", name: "Fluid on the lungs", system: "Mechanical", treatedBy: ["water tablet"], copies: 1 },
  { key: "fast", name: "Sudden fast heartbeat", system: "Electrical", treatedBy: ["electric shock", "antiarrhythmic"], copies: 1 },
];

// "clash": the treatment never works in that system. "block": it works only with a personalised part there.
export const TRAITS = {
  Electrical: [
    { name: "Long QT", kind: "clash", tx: "antiarrhythmic", text: "An antiarrhythmic drug does not work." },
    { name: "Scar from an old heart attack", kind: "block", tx: "ablation", text: "Catheter ablation works only with a personalised Electrical part.", simpleText: "Catheter ablation does not work." },
  ],
  Mechanical: [
    { name: "Very weak pump", kind: "clash", tx: "beta-blocker", text: "A beta-blocker does not work for a Mechanical condition." },
    { name: "Unusual valve shape", kind: "block", tx: "valve replacement", text: "Valve replacement works only with a personalised Mechanical part.", simpleText: "Valve replacement does not work." },
  ],
  Vascular: [
    { name: "Narrowing all along the arteries", kind: "clash", tx: "bypass", text: "Bypass surgery does not work." },
    { name: "Hard, calcified arteries", kind: "block", tx: "stent", text: "A stent works only with a personalised Vascular part.", simpleText: "A stent does not work." },
  ],
};

export const PREFERENCES = [
  { id: "default", quote: "Do what’s best for me.", rule: "No limits." },
  { id: "surgery", quote: "I’d rather avoid surgery, unless my twin shows it will work.", rule: "A lab may recommend an invasive treatment only if its part in that system is personalised.", v09Rule: "A lab may recommend an invasive treatment only if it has tested that system." },
  { id: "tablets", quote: "I already take lots of tablets: no more than two new medicines.", rule: "Each lab may recommend at most 2 medicines." },
  { id: "scans", quote: "Not too many scans, please.", rule: "Only 4 tests in this game, for all labs together." },
  { id: "results", quote: "I want to know my results.", rule: "After a test, the real heart card is turned face up for everyone." },
  { id: "keep", quote: "Keep my data in this hospital.", rule: "No Collaborate.", v08Only: true },
  { id: "share", quote: "Share my data if it helps others.", rule: "Collaborate: the part that receives the data also scores 1 more point.", v08Only: true },
];

export const OUTCOMES = {
  works: { name: "Works", text: "It works, as your twin predicted.", copies: 15 },
  personal: { name: "Works only with a personalised part", text: "This patient is not average. It works only if your part in this system is personalised.", copies: 2 },
  fail: { name: "Comorbidity found", text: "Another health problem shows up. It does not work.", copies: 2 },
  recovery: { name: "Quick recovery", text: "It works, and the patient is home early: +1 point.", copies: 1 },
};

export const PATIENTS = ["Sam, 62", "Priya, 47", "Tomás, 71", "Grace, 35", "Kwame, 58", "Mei, 66"];

export const RULES = {
  handStart: 4, handLimit: 6, row: 4, caseSize: 5, hearts: 3, heartsUrgent: 2,
  ptsWork: 2, ptsUrgent: 3, partsPerSystem: 5, testsPerSystem: 4, scansLimit: 4,
};

export const LAB_NAMES = ["Lab A", "Lab B", "Lab C", "Lab D", "Lab E"];
export const LAB_COLOURS = ["#2b6f8f", "#a0479b", "#2e7d32", "#c25e00", "#555555"];

// Which conditions (and emergencies) each treatment treats, for the card text
export const TREATS = {};
for (const c of [...CONDITIONS, ...EMERGENCIES]) {
  for (const tx of c.treatedBy) (TREATS[tx] ||= []).push(c.name);
}

// The systems each treatment works in (null: the New infection, which needs no part)
export const TREAT_SYSTEMS = {};
for (const tx of Object.keys(TREATMENTS)) {
  const sys = [...CONDITIONS, ...EMERGENCIES].filter((x) => x.treatedBy.includes(tx)).map((x) => x.system);
  TREAT_SYSTEMS[tx] = [...new Set(sys)].sort((a, b) => (a === null) - (b === null) || String(a).localeCompare(String(b)));
}

// The text printed on each card
export function cardText(card) {
  if (card.type === "part") {
    const i = SYSTEM_INFO[card.sys];
    return `Build: put me in front of you. Your lab can now simulate treatments for ${card.sys} conditions. Tuck your ${i.test} under me: personalised. Score: 1 point; 0 if I am generic and the real heart shows a trait.`;
  }
  if (card.type === "test") {
    return `Test: look, alone, at the real heart’s ${card.sys} card. Tuck me under your ${card.sys} part: personalised. No part yet? Keep me face up and tuck me under it when you build it.`;
  }
  if (card.type === "tx") {
    const t = TREATMENTS[card.tx];
    const watch = t.watch ? ` Watch out: ${t.watch}.` : "";
    return `${cap(t.kind)}. Treats: ${TREATS[card.tx].join(", ")}.${watch} Simulate: face down beside an open condition I treat, with your marker. Your twin needs a part in its system.`;
  }
  return "";
}

export function cardTitle(card) {
  if (card.type === "part") return `${card.sys} part`;
  if (card.type === "test") return SYSTEM_INFO[card.sys].test;
  if (card.type === "tx") return TREATMENTS[card.tx].name;
  return "?";
}

export function cap(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
