// ！！！重点修改：这里强制指向了你的上海服务器 ！！！
const ws = new WebSocket('ws://101.132.119.200:3000');

let lastSnapshot = null;
let selectedNpcId = null;

ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);

  if (msg.type === "snapshot") {
    lastSnapshot = msg.snapshot;
    renderSnapshot(msg.snapshot);
  }
  if (msg.type === "events") renderEvents(msg.events);
  if (msg.type === "zone") renderZone(msg);
  if (msg.type === "npc") renderNpc(msg.npc);
  if (msg.type === "talk") renderTalk(msg);
};

function send(obj) {
  if (ws.readyState === 1) ws.send(JSON.stringify(obj));
}

function renderSnapshot(s) {
  document.getElementById("status").textContent =
    `t=${s.now} | NPC总数=${s.npcTotal} | 存活=${s.alive} | Zone=${s.zoneCount} | 事件堆=${s.heapSize}`;

  const topHeat = s.topHeat.map(([z,heat,pop]) => `Zone ${z}: heat=${heat}, pop=${pop}`).join("\n");
  const topWealth = s.topWealth.map(([z,w,pop]) => `Zone ${z}: wealth=${w}, pop=${pop}`).join("\n");
  document.getElementById("topHeat").textContent = topHeat || "-";
  document.getElementById("topWealth").textContent = topWealth || "-";
}

function renderEvents(list) {
  const box = document.getElementById("events");
  const lines = list.map(e => `[t=${e.t}] ${e.msg}`).join("\n");
  box.textContent = lines;
  box.scrollTop = box.scrollHeight;
}

window.getZone = function() {
  const zoneId = Number(document.getElementById("zoneId").value || 0);
  send({ type: "getZone", zoneId, limit: 80 });
};

window.sparkWar = function() {
  const zoneId = Number(document.getElementById("zoneId").value || 0);
  send({ type: "sparkWar", zoneId });
};

function renderZone(z) {
  document.getElementById("zoneInfo").textContent =
    `Zone ${z.zoneId} | pop=${z.pop} | heat=${z.heat} | wealth=${z.wealth}`;

  const rows = z.roster.map(n => `
    <tr>
      <td><button onclick="selectNpc(${n.id})">查看</button></td>
      <td>${n.id}</td>
      <td>${n.name}</td>
      <td>${n.realm}</td>
      <td>${n.power}</td>
      <td>${n.hp}/${n.hpMax}</td>
      <td>${n.faction}</td>
      <td>${n.role}</td>
      <td>${n.money}</td>
    </tr>
  `).join("");

  document.getElementById("roster").innerHTML = `
    <table>
      <thead><tr>
        <th></th><th>ID</th><th>名字</th><th>境界</th><th>战力</th><th>HP</th><th>阵营</th><th>职业</th><th>钱</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
  `;
}

window.selectNpc = function(id) {
  selectedNpcId = id;
  send({ type: "getNPC", id });
};

function renderNpc(n) {
  document.getElementById("npcPanel").textContent =
    `#${n.id} ${n.name} | ${n.faction}·${n.role} | 境界:${n.realm} | 战力:${n.power} | HP:${n.hp}/${n.hpMax} | 钱:${n.money} | Zone:${n.zone}
traits: cautious=${n.traits.cautious}, greedy=${n.traits.greedy}, proud=${n.traits.proud}, kind=${n.traits.kind}, aggressive=${n.traits.aggressive}`;
  document.getElementById("talkBox").textContent = "";
}

window.talk = function(topic) {
  if (selectedNpcId === null) return;
  send({ type: "talkNPC", id: selectedNpcId, topic });
};

function renderTalk(t) {
  document.getElementById("talkBox").textContent = `你：${t.topic}\nNPC：${t.text}`;
}

// 自动加载一个zone
ws.onopen = () => {
  setTimeout(() => getZone(), 300);
};
