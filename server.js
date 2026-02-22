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

const sim = new Worker(path.join(__dirname, "simWorker.js"), {
  workerData: { npcCount: 30000, zoneCount: 600, tickMs: 50, speed: 8 }
});

sim.on("message", (msg) => {
  if (msg?.type === "events") {
    for (const e of msg.events) latestEvents.push(e);
    if (latestEvents.length > MAX_EVENTS) latestEvents = latestEvents.slice(-MAX_EVENTS);
    broadcast({ type: "events", events: msg.events });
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
  if (latestEvents.length) ws.send(JSON.stringify({ type: "events", events: latestEvents }));

  const onWorker = (msg) => {
    if (msg?.type === "me" || msg?.type === "npc" || msg?.type === "talk" || msg?.type === "error") {
      ws.send(JSON.stringify(msg));
    }
  };
  sim.on("message", onWorker);

  ws.on("message", (buf) => {
    let msg;
    try { msg = JSON.parse(buf.toString()); } catch { return; }
    sim.postMessage(msg);
  });

  ws.on("close", () => sim.off("message", onWorker));
});

server.listen(PORT, () => {
  console.log(`Open: http://0.0.0.0:${PORT}`);
});
