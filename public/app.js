const ws = new WebSocket(`ws://${location.host}`);

ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.type === "events") renderEvents(msg.events);
  if (msg.type === "me") render(msg.me, msg.view);
  if (msg.type === "error") alert(msg.msg);
};

function send(o){ if(ws.readyState===1) ws.send(JSON.stringify(o)); }
function h(s){
  return String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
}

function renderEvents(list){
  const box=document.getElementById("events");
  box.textContent = (list||[]).map(e=>`[t=${e.t}] ${e.msg}`).join("\n");
  box.scrollTop = box.scrollHeight;
}

function render(me, view){
  document.getElementById("status").textContent =
    `${me.worldName} | ${me.zoneName}（${me.zoneType}） | 境界:${me.realm} | 战力:${me.power}(基础${me.basePower}) | HP:${me.hp}/${me.hpMax} | 灵石:${me.money} | 通缉:${me.wanted} | 击杀:${me.kills}`;

  // 邻接移动
  const n=view.neighbors||[];
  document.getElementById("neighbors").innerHTML =
    n.map(x=>`<button onclick="moveTo(${x.id})">去：${h(x.name)}</button>`).join(" ") || "无路可走";

  // 装备 + 背包
  const SLOT_CN = { weapon:"武器", armor:"护甲", ring:"戒指", talisman:"符器", manual:"功法" };
  const eq=me.equip||{};
  const eqHtml = Object.keys(SLOT_CN).map(k=>{
    const it=eq[k];
    return it
      ? `<div class="pill">${SLOT_CN[k]}：${h(it.name)}（战力+${it.atk||0} HP+${it.hp||0}） <button onclick="unequip('${k}')">卸下</button></div>`
      : `<div class="pill">${SLOT_CN[k]}：无</div>`;
  }).join("");
  document.getElementById("equip").innerHTML = eqHtml;

  const inv = me.inv||[];
  const invRows = inv.slice(0,50).map(it=>`
    <tr>
      <td>${h(it.name)}</td>
      <td>${h(it.slot)}</td>
      <td>${it.rarity}</td>
      <td>${it.atk||0}</td>
      <td>${it.hp||0}</td>
      <td>${it.price}</td>
      <td><button onclick="equipItem(${it.id})">装备</button></td>
    </tr>
  `).join("");
  document.getElementById("inv").innerHTML = `
    <table>
      <thead><tr><th>名称</th><th>类型</th><th>稀有</th><th>战力+</th><th>HP+</th><th>估值</th><th>操作</th></tr></thead>
      <tbody>${invRows || `<tr><td colspan="7">背包空</td></tr>`}</tbody>
    </table>
  `;

  // NPC 列表（核心：明确区分 NPC/虚拟玩家/特殊NPC + 专门接待NPC会显示角色）
  const npcs=view.npcs||[];
  const rows = npcs.map(n=>{
    const role = n.roleName ? `（${h(n.roleName)}）` : "";
    return `
      <tr>
        <td>${h(n.name)} ${role}</td>
        <td>${h(n.typeName)}</td>
        <td>${h(n.realm)}</td>
        <td>${n.power}</td>
        <td>${n.hp}/${n.hpMax}</td>
        <td>${n.wanted||0}</td>
        <td>
          <button onclick="talk(${n.id})">对话</button>
          <button onclick="attack(${n.id})">攻击</button>
        </td>
      </tr>
    `;
  }).join("");
  document.getElementById("npcs").innerHTML = `
    <table>
      <thead><tr><th>名字</th><th>类型</th><th>境界</th><th>战力</th><th>HP</th><th>通缉</th><th>操作</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="7">附近没人</td></tr>`}</tbody>
    </table>
    <div class="muted">说明：特殊NPC固定地点（拍卖师/官员/接引使）；虚拟玩家是“类真人修士”；普通NPC只显示少量避免刷屏。</div>
  `;

  // 尸体
  const corpses=view.corpses||[];
  document.getElementById("corpses").innerHTML =
    corpses.length ? corpses.map(c=>{
      const looted = c.lootedBy ? `已被【${h(c.lootedBy)}】搜刮` : "可搜索";
      return `
        <div class="pill">
          ${h(c.stageName)}：${h(c.victimName)}（凶手：${h(c.killerName)}，消散倒计时${c.vanishIn}） - ${looted}
          ${c.lootedBy ? "" : `<button onclick="lootCorpse(${c.cid})">搜索</button>`}
        </div>
      `;
    }).join("") : "（附近没有尸体/白骨）";
}

// ===== 全局按钮函数 =====
window.moveTo = (to) => send({ type:"move", to });
window.meditate = () => send({ type:"meditate" });

window.attack = (id) => send({ type:"attack", id });
window.talk = (id) => send({ type:"talk", id });

window.lootCorpse = (cid) => send({ type:"corpse_loot", cid });

window.equipItem = (itemId) => send({ type:"equip", itemId });
window.unequip = (slot) => send({ type:"unequip", slot });
