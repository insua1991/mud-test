cat > server.js <<'JS'
import express from "express";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import { Worker } from "worker_threads";
import { WebSocketServer } from "ws";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = process.env.PORT || 3000;

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

app.use(express.static(path.join(__dirname, "public")));

let latestEvents = [];
const MAX_EVENTS = 200;

// 启动仿真 Worker
const sim = new Worker(path.join(__dirname, "simWorker.js"), {
  workerData: { npcCount: 30000, zoneCount: 600, tickMs: 50, speed: 8 }
});

sim.on("message", (msg) => {
  if (msg.type === "events") {
    for (const e of msg.events) latestEvents.push(e);
    if (latestEvents.length > MAX_EVENTS) latestEvents = latestEvents.slice(-MAX_EVENTS);
    broadcast({ type:"events", events: msg.events });
  } else if (msg.type === "me" || msg.type === "npc" || msg.type === "talk" || msg.type === "error") {
    // 这些是点对点的消息：由下面的 ws 处理转发
  }
});

sim.on("error", (e) => console.error("Sim worker error:", e));
sim.on("exit", (code) => console.log("Sim worker exit:", code));

function broadcast(obj) {
  const data = JSON.stringify(obj);
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(data);
  }
}

wss.on("connection", (ws) => {
  // 首次推送世界事件
  if (latestEvents.length) ws.send(JSON.stringify({ type:"events", events: latestEvents }));

  // Worker 回复需要回到这个 ws：我们用“临时回调”模式（单机自己玩足够）
  const onWorker = (msg) => {
    if (!msg || typeof msg !== "object") return;
    // 单机：把 worker 回包直接发给当前连接
    if (msg.type === "me" || msg.type === "npc" || msg.type === "talk" || msg.type === "error") {
      ws.send(JSON.stringify(msg));
    }
  };
  sim.on("message", onWorker);

  ws.on("message", (buf) => {
    let msg;
    try { msg = JSON.parse(buf.toString()); } catch { return; }
    sim.postMessage(msg);
  });

  ws.on("close", () => {
    sim.off("message", onWorker);
  });
});

server.listen(PORT, () => {
  console.log(`Open: http://localhost:${PORT}`);
});
JS
