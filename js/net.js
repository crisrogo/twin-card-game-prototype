// Online play for two people through PeerJS (WebRTC, with the free public PeerJS server only
// for the first handshake). The host's browser runs the game; the guest sends decisions and
// receives what its lab may see. Nothing is stored anywhere.

const PREFIX = "twincg-v08-";
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const PEERJS_URL = "https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js";

function loadPeer() {
  if (window.Peer) return Promise.resolve(window.Peer);
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = PEERJS_URL;
    s.onload = () => (window.Peer ? resolve(window.Peer) : reject(new Error("PeerJS did not load.")));
    s.onerror = () => reject(new Error("Could not load PeerJS: check the internet connection."));
    document.head.appendChild(s);
  });
}

export function newCode() {
  let c = "";
  for (let k = 0; k < 4; k++) c += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  return c;
}

// handlers: onOpen(code), onGuest(), onData(msg), onClose(), onError(err)
export async function hostRoom(code, h) {
  const Peer = await loadPeer();
  const peer = new Peer(PREFIX + code, { debug: 1 });
  let conn = null;
  peer.on("open", () => h.onOpen(code));
  peer.on("connection", (c) => {
    if (conn && conn.open) {
      c.on("open", () => {
        c.send({ t: "full" });
        setTimeout(() => c.close(), 500);
      });
      return;
    }
    conn = c;
    c.on("open", () => h.onGuest());
    c.on("data", (d) => h.onData(d));
    c.on("close", () => h.onClose());
  });
  peer.on("error", (e) => h.onError(e));
  peer.on("disconnected", () => {
    if (!peer.destroyed) peer.reconnect();
  });
  return {
    send: (m) => conn && conn.open && conn.send(m),
    close: () => peer.destroy(),
  };
}

// handlers: onOpen(), onData(msg), onClose(), onError(err)
export async function joinRoom(code, h) {
  const Peer = await loadPeer();
  const peer = new Peer({ debug: 1 });
  let conn = null;
  peer.on("open", () => {
    conn = peer.connect(PREFIX + code.toUpperCase(), { reliable: true, serialization: "json" });
    conn.on("open", () => h.onOpen());
    conn.on("data", (d) => h.onData(d));
    conn.on("close", () => h.onClose());
    conn.on("error", (e) => h.onError(e));
  });
  peer.on("error", (e) => h.onError(e));
  return {
    send: (m) => conn && conn.open && conn.send(m),
    close: () => peer.destroy(),
  };
}
