# Cardiac twin card game: online prototype

A bare-minimum browser prototype of a public-engagement card game about cardiac digital twins (rules v0.10 trial: each condition is resolved when it closes; the name of the game is still a placeholder). It exists to try out the dynamics before a paper prototype.

Rival research labs build digital twins of one patient, one part per system of the heart (Electrical, Mechanical, Vascular), and use them to simulate treatments. One condition of the patient's case turns up each round; three face-down cards, the real heart, say how this patient differs from the average. At the end the real heart is turned over, and each lab scores for its recommendations that work and its twin parts that match the patient.

## Play

- **Against bots:** choose 1 to 4 scripted labs. Each plays one of four strategies (fast, complete, tester, balanced), chosen at random. No AI models: fixed rules of thumb. The shuffle is random in every game.
- **With one more person:** one player creates a room and shares the 4-letter code; the other joins with it. The host's browser runs the game; bots can fill more seats. The connection uses [PeerJS](https://peerjs.com/) (WebRTC); the public PeerJS server is used only to connect the two browsers, and nothing is stored. Some strict networks block WebRTC.

The cheat sheet sits beside the game while you play. Every card on screen shows its own rule.

## Run it locally

```
python -m http.server 8765
```

then open http://localhost:8765. (The page uses JavaScript modules, so it must be served, not opened as a file.)

## Files

- `js/cards.js`: the cards and their counts.
- `js/engine.js`: the rules engine (seeded, so a game can be replayed from its seed).
- `js/bots.js`: the five scripted strategies.
- `js/net.js`: online play.
- `js/ui.js`, `index.html`, `style.css`: the screen.
- `js/sim.js`: bot-only games for checking balance. In the browser console: `const m = await import("./js/sim.js"); m.runBatch(1000, 3)`.

## Changing it

After changing any file, run `python bump_version.py` before you commit and push. It gives every file a new version number (`?v=N` in each address, and the version shown in the lobby), so browsers load the new copies at once.

## Not in this prototype

The patient's preference cards are left out of the prototype for now (every patient accepts any treatment). Personalised twin parts and Collaborate (rules v0.8) are set aside for now; the engine and bots still support them (`newGame({ simple: false })`), but the screen does not show them.

The Flash! sand timer, the Junior variant, art, and any tie-break beyond personalised parts (a tie after that is shared).
