"use strict";

const $ = (id) => document.getElementById(id);

const connStatus = $("connStatus");

const viewJoin = $("viewJoin");
const viewChat = $("viewChat");

const inpName = $("inpName");
const inpRoom = $("inpRoom");
const btnJoin = $("btnJoin");

const lblRoom = $("lblRoom");
const lblMe = $("lblMe");

const msgList = $("msgList");
const userList = $("userList");

const chatForm = $("chatForm");
const inpMsg = $("inpMsg");

const btnLeave = $("btnLeave");

// --- App state ---
let ws = null;
let myName = "";
let myRoom = "";
let joined = false;
let reconnectTimer = null;

function wsUrl() {
  // otomatis pakai ws:// atau wss:// sesuai host halaman
  const proto = location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${location.host}`;
}

function setStatus(text) {
  connStatus.textContent = text;
}

function showJoin() {
  viewJoin.classList.remove("hidden");
  viewChat.classList.add("hidden");
}

function showChat() {
  viewJoin.classList.add("hidden");
  viewChat.classList.remove("hidden");
}

function clearChatUI() {
  msgList.innerHTML = "";
  userList.innerHTML = "";
  lblRoom.textContent = "-";
  lblMe.textContent = "-";
}

function addMessage({ kind, meta, text }) {
  const wrap = document.createElement("div");
  wrap.className = `msg ${kind === "system" ? "system" : ""}`;

  const metaEl = document.createElement("div");
  metaEl.className = "meta";
  metaEl.textContent = meta;

  const bubble = document.createElement("div");
  bubble.className = "bubble";
  bubble.textContent = text;

  wrap.appendChild(metaEl);
  wrap.appendChild(bubble);
  msgList.appendChild(wrap);
  msgList.scrollTop = msgList.scrollHeight;
}

function renderUsers(users) {
  userList.innerHTML = "";
  for (const u of users) {
    const li = document.createElement("li");
    li.textContent = u;
    userList.appendChild(li);
  }
}

function connect() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;

  setStatus("CONNECTING...");
  ws = new WebSocket(wsUrl());

  ws.addEventListener("open", () => {
    setStatus("CONNECTED");
    // kalau sudah punya room+name, join otomatis (untuk reconnect)
    if (myRoom && myName) {
      ws.send(JSON.stringify({ type: "join_room", room: myRoom, name: myName }));
    }
  });

  ws.addEventListener("message", (ev) => {
    const msg = safeParse(ev.data);
    if (!msg || !msg.type) return;

    if (msg.type === "error") {
      addMessage({ kind: "system", meta: "Error", text: msg.message || "Unknown error" });
      return;
    }

    if (msg.type === "room_joined") {
      joined = true;
      showChat();
      lblRoom.textContent = msg.room;
      lblMe.textContent = msg.name;

      renderUsers(msg.users || []);

      // tampilkan history kalau ada
      const hist = msg.history || [];
      if (hist.length) {
        for (const h of hist) {
          addMessage({
            kind: "chat",
            meta: `${h.name} • ${formatTime(h.ts)}`,
            text: h.text
          });
        }
      } else {
        addMessage({ kind: "system", meta: "System", text: `Joined room ${msg.room}` });
      }
      return;
    }

    if (msg.type === "system") {
      addMessage({ kind: "system", meta: `System • ${formatTime(msg.ts)}`, text: msg.text });
      return;
    }

    if (msg.type === "room_state") {
      renderUsers(msg.users || []);
      return;
    }

    if (msg.type === "chat_message") {
      addMessage({
        kind: "chat",
        meta: `${msg.name} • ${formatTime(msg.ts)}`,
        text: msg.text
      });
      return;
    }
  });

  ws.addEventListener("close", () => {
    setStatus("DISCONNECTED");
    joined = false;
    // auto reconnect kalau user sebelumnya sudah join
    if (myRoom && myName) scheduleReconnect();
  });

  ws.addEventListener("error", () => {
    setStatus("DISCONNECTED");
    // biarkan close handler yang schedule reconnect
  });
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, 1000); // 1 detik (simpel)
}

function safeParse(s) {
  try { return JSON.parse(s); } catch { return null; }
}

function formatTime(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

// --- Events ---
btnJoin.addEventListener("click", () => {
  const name = inpName.value.trim();
  const room = inpRoom.value.trim().toUpperCase();

  if (!name) return alert("Nama wajib diisi");
  if (!room) return alert("Kode room wajib diisi");

  myName = name.slice(0, 20);
  myRoom = room.slice(0, 12);

  clearChatUI();
  showChat();
  lblRoom.textContent = myRoom;
  lblMe.textContent = myName;
  addMessage({ kind: "system", meta: "System", text: "Connecting..." });

  connect();
});

chatForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const text = inpMsg.value.trim();
  if (!text) return;

  if (!ws || ws.readyState !== WebSocket.OPEN) {
    addMessage({ kind: "system", meta: "System", text: "Not connected. Trying to reconnect..." });
    connect();
    return;
  }

  ws.send(JSON.stringify({ type: "chat_message", text }));
  inpMsg.value = "";
});

btnLeave.addEventListener("click", () => {
  myName = "";
  myRoom = "";
  joined = false;

  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  if (ws && ws.readyState === WebSocket.OPEN) {
    try { ws.send(JSON.stringify({ type: "leave_room" })); } catch {}
  }
  try { ws && ws.close(); } catch {}

  ws = null;
  clearChatUI();
  showJoin();
  setStatus("DISCONNECTED");
});

// Start state
showJoin();
setStatus("DISCONNECTED");
