"use strict";

const path = require("path");
const http = require("http");
const express = require("express");
const WebSocket = require("ws");

const PORT = process.env.PORT || 3000;

const app = express();
app.use(express.static(path.join(__dirname, "public")));

app.get("/health", (_req, res) => res.json({ ok: true }));

const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

// In-memory rooms: Map<roomCode, {clients:Set<ws>, users:Map<ws,{name}>, history:Array}>
const rooms = new Map();

function nowIso() {
  return new Date().toISOString();
}

function safeParseJson(str) {
  try {
    return JSON.parse(str);
  } catch {
    return null;
  }
}

function send(ws, obj) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
}

function broadcast(room, obj) {
  const payload = JSON.stringify(obj);
  for (const client of room.clients) {
    if (client.readyState === WebSocket.OPEN) client.send(payload);
  }
}

function getOrCreateRoom(roomCode) {
  const code = roomCode.toUpperCase();
  if (!rooms.has(code)) {
    rooms.set(code, { clients: new Set(), users: new Map(), history: [] });
  }
  return rooms.get(code);
}

function listUsers(room) {
  const arr = [];
  for (const [, info] of room.users) arr.push(info.name);
  arr.sort((a, b) => a.localeCompare(b));
  return arr;
}

function cleanup(ws) {
  const meta = ws.meta;
  if (!meta?.roomCode) return;

  const room = rooms.get(meta.roomCode);
  if (!room) return;

  const userInfo = room.users.get(ws);

  room.clients.delete(ws);
  room.users.delete(ws);

  if (userInfo?.name) {
    broadcast(room, { type: "system", text: `${userInfo.name} left`, ts: nowIso() });
    broadcast(room, { type: "room_state", users: listUsers(room) });
  }

  if (room.clients.size === 0) rooms.delete(meta.roomCode);

  ws.meta.roomCode = null;
  ws.meta.name = null;
}

// Ping/pong supaya koneksi mati cepat terdeteksi
const pingInterval = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.meta && ws.meta.isAlive === false) {
      ws.terminate();
      continue;
    }
    if (ws.meta) ws.meta.isAlive = false;
    ws.ping();
  }
}, 30000);

wss.on("close", () => clearInterval(pingInterval));

wss.on("connection", (ws) => {
  ws.meta = { roomCode: null, name: null, isAlive: true };

  ws.on("pong", () => {
    if (ws.meta) ws.meta.isAlive = true;
  });

  ws.on("message", (data) => {
    const msg = safeParseJson(data.toString());
    if (!msg || typeof msg.type !== "string") {
      return send(ws, { type: "error", message: "Invalid message (must be JSON with type)" });
    }

    // JOIN
    if (msg.type === "join_room") {
      const roomCode = String(msg.room || "").trim().toUpperCase();
      const name = String(msg.name || "").trim();

      if (!roomCode || roomCode.length > 12) {
        return send(ws, { type: "error", message: "Room code invalid" });
      }
      if (!name || name.length > 20) {
        return send(ws, { type: "error", message: "Name invalid" });
      }

      // kalau sudah join sebelumnya, bersihkan dulu
      if (ws.meta.roomCode) cleanup(ws);

      const room = getOrCreateRoom(roomCode);
      ws.meta.roomCode = roomCode;
      ws.meta.name = name;

      room.clients.add(ws);
      room.users.set(ws, { name });

      // kirim info ke user ini
      send(ws, {
        type: "room_joined",
        room: roomCode,
        name,
        users: listUsers(room),
        history: room.history
      });

      // broadcast ke semua
      broadcast(room, { type: "system", text: `${name} joined`, ts: nowIso() });
      broadcast(room, { type: "room_state", users: listUsers(room) });
      return;
    }

    // selain join, harus sudah masuk room
    if (!ws.meta.roomCode) {
      return send(ws, { type: "error", message: "Join a room first" });
    }

    const room = rooms.get(ws.meta.roomCode);
    if (!room) {
      ws.meta.roomCode = null;
      return send(ws, { type: "error", message: "Room not found (server reset?)" });
    }

    // CHAT
    if (msg.type === "chat_message") {
      const text = String(msg.text || "").trim();
      if (!text) return;

      const payload = {
        type: "chat_message",
        name: ws.meta.name,
        text: text.slice(0, 500),
        ts: nowIso()
      };

      room.history.push(payload);
      if (room.history.length > 50) room.history.shift();

      broadcast(room, payload);
      return;
    }

    // LEAVE (opsional)
    if (msg.type === "leave_room") {
      cleanup(ws);
      return send(ws, { type: "left_ok" });
    }

    return send(ws, { type: "error", message: "Unknown message type" });
  });

  ws.on("close", () => cleanup(ws));
  ws.on("error", () => cleanup(ws));
});

server.listen(PORT, () => {
  console.log(`Server running: http://localhost:${PORT}`);
});
