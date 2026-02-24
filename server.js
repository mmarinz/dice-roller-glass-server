import express from "express";
import http from "http";
import { Server } from "socket.io";

const app = express();
const server = http.createServer(app);

// CORS aberto (para você abrir o HTML local e conectar)
const io = new Server(server, { cors: { origin: "*" } });

app.get("/", (_, res) => res.send("Dice server online"));

const MAX_PLAYERS = 5;
// roomState: Map(roomId -> { users: Map(socketId -> nickname) })
const roomState = new Map();

function getRoom(roomId){
  if (!roomState.has(roomId)) roomState.set(roomId, { users: new Map() });
  return roomState.get(roomId);
}

function rollInt(min, max){
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

io.on("connection", (socket) => {
  socket.on("join_room", ({ roomId, nickname }, ack) => {
    roomId = String(roomId || "").trim().toUpperCase().slice(0, 8);
    nickname = String(nickname || "").trim().slice(0, 20);

    if (!roomId || !nickname){
      return ack?.({ ok:false, error:"roomId e nickname são obrigatórios" });
    }

    const room = getRoom(roomId);
    if (room.users.size >= MAX_PLAYERS){
      return ack?.({ ok:false, error:"Sala cheia (máx 5)" });
    }

    socket.join(roomId);
    room.users.set(socket.id, nickname);

    io.to(roomId).emit("room_users", {
      roomId,
      users: Array.from(room.users.values())
    });

    return ack?.({ ok:true });
  });

  socket.on("roll_request", ({ roomId, pool, mod }, ack) => {
    roomId = String(roomId || "").trim().toUpperCase().slice(0, 8);
    const room = roomState.get(roomId);
    if (!room) return ack?.({ ok:false, error:"Sala não existe" });

    const nickname = room.users.get(socket.id) || "Anon";

    const safePool = Array.isArray(pool) ? pool : [];
    const safeMod = Number.isFinite(mod) ? Math.max(-200, Math.min(200, mod)) : 0;

    const allowedSides = new Set([2,4,6,8,10,12,20,100]);

    const normalized = safePool
      .map(x => ({
        sides: Number(x?.sides),
        qty: Number(x?.qty)
      }))
      .filter(x => allowedSides.has(x.sides) && Number.isFinite(x.qty) && x.qty >= 1 && x.qty <= 20);

    if (normalized.length === 0){
      return ack?.({ ok:false, error:"Pool inválido" });
    }

    // Gera no servidor (mais justo)
    const result = normalized.map(x => {
      const rolls = Array.from({ length: x.qty }, () => rollInt(1, x.sides));
      const sum = rolls.reduce((a,b)=>a+b,0);
      return { ...x, rolls, sum };
    });

    const totalSum = result.reduce((a,r)=>a+r.sum,0);
    const total = totalSum + safeMod;

    const payload = {
      ts: Date.now(),
      roomId,
      nickname,
      mod: safeMod,
      pool: normalized,
      result,
      totalSum,
      total
    };

    io.to(roomId).emit("roll_broadcast", payload);
    return ack?.({ ok:true, payload });
  });

  socket.on("disconnect", () => {
    for (const [roomId, room] of roomState.entries()){
      if (room.users.has(socket.id)){
        room.users.delete(socket.id);
        io.to(roomId).emit("room_users", {
          roomId,
          users: Array.from(room.users.values())
        });
        if (room.users.size === 0) roomState.delete(roomId);
      }
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Server on port ${PORT}`));
