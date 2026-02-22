import { parentPort, workerData } from "worker_threads";

/* ============== 基本参数 ============== */
const NPC_N  = workerData.npcCount ?? 30000;  // 全部都是“虚拟玩家”
const ZONE_N = workerData.zoneCount ?? 600;
const TICK_MS = workerData.tickMs ?? 50;

const rand = (n) => (Math.random() * n) | 0;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const pick = (arr) => arr[rand(arr.length)];

/* ============== 世界/境界 ============== */
const WORLD = { XZ:0, XIAN:1, SHEN:2 };
const WORLD_NAME = ["修真界","仙界","神界"];

const REALMS = [
  "凡人","炼气","筑基","金丹","元婴","化神","炼虚","合体","渡劫","大乘",
  "人仙","地仙","天仙","真仙","金仙","大罗金仙","仙君","仙帝",
  "神人","真神","大神","天神","金神","玄神","古神","神王","神君","神帝"
];
const REALM_BASE = 20;
const REALM_STEP = 12;

function realmTier(power){
  return Math.floor(Math.max(0, power - REALM_BASE) / REALM_STEP);
}
function realmText(power){
  const tier = realmTier(power);
  const major = Math.min(REALMS.length - 1, Math.floor(tier / 9));
  const minor = (tier % 9) + 1;
  return `${REALMS[major]}·${minor}层`;
}

/* ============== 地图 ============== */
const ZT = { TOWN:0, WILD:1, AUCTION:2, GOV:3, GUILD:4 };
const ZT_NAME = ["城镇","野外","拍卖行","官府","暗阁"];

const zoneWorld = new Uint8Array(ZONE_N);
const zoneType  = new Uint8Array(ZONE_N);
const zoneName  = Array.from({ length: ZONE_N }, () => "");
const adj = Array.from({ length: ZONE_N }, () => []);

function buildMap(){
  for(let z=0; z<ZONE_N; z++){
    if(z < 420) zoneWorld[z]=WORLD.XZ;
    else if(z < 540) zoneWorld[z]=WORLD.XIAN;
    else zoneWorld[z]=WORLD.SHEN;

    const r = Math.random();
    zoneType[z] = r<0.06 ? ZT.AUCTION :
                  r<0.12 ? ZT.GOV :
                  r<0.18 ? ZT.GUILD :
                  r<0.34 ? ZT.TOWN : ZT.WILD;

    zoneName[z] = `${WORLD_NAME[zoneWorld[z]]}·州${z}·${ZT_NAME[zoneType[z]]}`;
  }

  function link(a,b){
    if(a===b) return;
    if(zoneWorld[a]!==zoneWorld[b]) return;
    if(!adj[a].includes(b)) adj[a].push(b);
    if(!adj[b].includes(a)) adj[b].push(a);
  }

  function buildRing(lo, hi){
    for(let z=lo; z<hi; z++){
      link(z, z+1);
      if(z+3<hi && Math.random()<0.30) link(z, z+3);
      if(z+7<hi && Math.random()<0.15) link(z, z+7);
    }
  }
  buildRing(0, 419);
  buildRing(420, 539);
  buildRing(540, 599);

  for(let k=0;k<ZONE_N*2;k++){
    const a = rand(ZONE_N), b = rand(ZONE_N);
    if(zoneWorld[a]===zoneWorld[b] && Math.random()<0.22) link(a,b);
  }
}
buildMap();

/* ============== 世界事件（控量） ============== */
let now = 0;
const events = [];
function pushEvent(msg){
  events.push({ t: now, msg });
  if(events.length > 900) events.splice(0, events.length-900);
}

/* ============== 两类单位：虚拟玩家 + 特殊NPC ============== */
const ENTITY = { AI_PLAYER:1, SPECIAL:2 };
const ENTITY_NAME = ["","虚拟玩家","特殊NPC"];

const ROLE = { NONE:0, AUCTIONEER:1, MAGISTRATE:2, CONSTABLE:3, GUILD_HOST:4 };
const ROLE_NAME = ["","拍卖师","知府","捕头","接引使"];

/* ============== 名字 ============== */
const SURN = ["柳","韩","沈","苏","顾","秦","陆","温","莫","白","叶","唐","林","楚","萧","纪","洛","霍","云","燕"];
const NAME = ["三","策","青","晚","行舟","墨","遥","言","离","霜","尘","玄","宁","烬","星","渊","月","澜","川","隐","真","玄"];
function randName(){ return SURN[rand(SURN.length)] + NAME[rand(NAME.length)]; }

/* ============== 玩家 ============== */
const player = {
  name:"你",
  zone: 0,
  basePower: 85,
  power: 85,
  hpMax: 220,
  hp: 220,
  money: 260,
  wanted: 0,
  kills: 0,
  inv: [],
  equip: { weapon:null, armor:null, ring:null, talisman:null, manual:null },
  bounty: null,
  contract: null,
};

function recomputePlayer(){
  let atk=0, hpB=0;
  for(const k of ["weapon","armor","ring","talisman","manual"]){
    const it = player.equip[k];
    if(!it) continue;
    atk += it.atk||0;
    hpB += it.hp||0;
  }
  player.power = clamp(player.basePower + atk, 5, 999999999);
  player.hpMax = clamp(220 + hpB, 50, 999999999);
  player.hp = clamp(player.hp, 1, player.hpMax);
}
recomputePlayer();

/* ============== 物品（简化保留） ============== */
let itemSeq = 1;
const SLOT = ["weapon","armor","ring","talisman","manual"];
function makeItem(powerHint){
  const tier = realmTier(powerHint);
  const rarity = clamp((tier/18)|0, 0, 5);
  const slot = pick(SLOT);

  const baseAtk = slot==="weapon" ? 6 : slot==="manual" ? 4 : 2;
  const baseHp  = slot==="armor" ? 40 : slot==="ring" ? 24 : slot==="talisman" ? 18 : 0;

  const atk = baseAtk + rarity*8 + rand(8) + (powerHint/120|0);
  const hp  = baseHp  + rarity*45 + rand(30) + (powerHint/40|0);
  const prefix = ["朴","精","玄","地","天","仙"][rarity];
  const namePool = {
    weapon:["青锋剑","玄铁刀","流光枪","断魂匕","雷鸣锤","赤炎戟","紫电鞭"],
    armor:["青木袍","玄甲","流云衣","赤鳞铠","紫霄甲","寒魄衣"],
    ring:["聚灵戒","纳元戒","护心戒","锁魂戒","青冥戒"],
    talisman:["镇邪符","护体符","追魂符","遁光符","破阵符"],
    manual:["吐纳诀","归元功","青冥经","太虚篇","九幽录","紫霄典","万劫诀","登仙录","证道篇","神衍经"]
  };
  const name = `${prefix}·${pick(namePool[slot])}`;
  const price = clamp(50 + rarity*200 + atk*18 + (hp*2) + rand(120), 30, 999999999);
  return { id:itemSeq++, name, slot, rarity, atk, hp, price };
}

/* ============== AI 玩家数据（NPC_N 全部） ============== */
const npcAlive = new Uint8Array(NPC_N).fill(1);
const npcZone  = new Int32Array(NPC_N);
const npcPower = new Int32Array(NPC_N);
const npcHpMax = new Int32Array(NPC_N);
const npcHp    = new Int32Array(NPC_N);
const npcMoney = new Int32Array(NPC_N);
const npcWanted= new Int16Array(NPC_N);

const npcType  = new Uint8Array(NPC_N).fill(ENTITY.AI_PLAYER); // 全部虚拟玩家
const npcRole  = new Uint8Array(NPC_N).fill(ROLE.NONE);
const npcName  = Array.from({ length: NPC_N }, () => `【虚拟玩家】${randName()}`);

function initPowerByZone(z){
  const w = zoneWorld[z];
  if(w===WORLD.XZ) return 20 + rand(720);
  if(w===WORLD.XIAN) return 950 + rand(1600);
  return 2600 + rand(2800);
}
for(let i=0;i<NPC_N;i++){
  const z = rand(ZONE_N);
  npcZone[i]=z;
  npcPower[i]=initPowerByZone(z) + 80 + rand(260); // 比你强/弱都有
  npcHpMax[i]=60 + npcPower[i]*2;
  npcHp[i]=npcHpMax[i];
  npcMoney[i]=120 + rand(1200);
  npcWanted[i]=0;
}

/* ============== 特殊NPC：固定点（占用AI玩家“身份”但变SPECIAL） ============== */
const specialForZone = new Int32Array(ZONE_N).fill(-1);
const specialRespawnAt = new Int32Array(ZONE_N).fill(0);

function specialRoleForZone(z){
  if(zoneType[z]===ZT.AUCTION) return ROLE.AUCTIONEER;
  if(zoneType[z]===ZT.GOV)     return (Math.random()<0.55 ? ROLE.MAGISTRATE : ROLE.CONSTABLE);
  if(zoneType[z]===ZT.GUILD)   return ROLE.GUILD_HOST;
  return ROLE.NONE;
}
function makeSpecialName(role){
  if(role===ROLE.AUCTIONEER) return `【拍卖师】${randName()}`;
  if(role===ROLE.MAGISTRATE) return `【知府】${randName()}`;
  if(role===ROLE.CONSTABLE)  return `【捕头】${randName()}`;
  if(role===ROLE.GUILD_HOST) return `【接引使】${randName()}`;
  return `【特殊】${randName()}`;
}
function spawnSpecial(z){
  const role = specialRoleForZone(z);
  if(role===ROLE.NONE) return;

  // 随机拿一个AI玩家“变身”为特殊NPC
  let id=-1;
  for(let tries=0; tries<2000; tries++){
    const t=rand(NPC_N);
    if(!npcAlive[t]) continue;
    if(npcType[t]===ENTITY.SPECIAL) continue;
    id=t; break;
  }
  if(id<0) return;

  npcType[id]=ENTITY.SPECIAL;
  npcRole[id]=role;
  npcName[id]=makeSpecialName(role);
  npcZone[id]=z; // 固定
  npcPower[id]=initPowerByZone(z) + 450 + rand(900);
  npcHpMax[id]=220 + npcPower[id]*3;
  npcHp[id]=npcHpMax[id];
  npcMoney[id]=2000 + rand(12000);
  npcWanted[id]=0;

  specialForZone[z]=id;
  pushEvent(`🏛️ ${npcName[id]} 就位于【${zoneName[z]}】`);
}

// 初始化拍卖/官府/暗阁的接待NPC
for(let z=0; z<ZONE_N; z++){
  if(zoneType[z]===ZT.AUCTION || zoneType[z]===ZT.GOV || zoneType[z]===ZT.GUILD){
    spawnSpecial(z);
  }
}

/* ============== 特殊NPC继任者刷新 ============== */
function tickSpecialRespawn(){
  for(let z=0; z<ZONE_N; z++){
    if(specialForZone[z]!==-1) continue;
    if(!specialRespawnAt[z]) continue;
    if(now < specialRespawnAt[z]) continue;
    specialRespawnAt[z]=0;
    spawnSpecial(z);
  }
}

/* ============== 击杀（简化，重点处理特殊NPC被杀） ============== */
function killNpc(victimId, killerName){
  npcAlive[victimId]=0;

  // 大事：只显示【特殊NPC】/【高通缉虚拟玩家】
  const important = (npcType[victimId]===ENTITY.SPECIAL) || (npcWanted[victimId]>=80);
  if(important){
    pushEvent(`💥 【大事】${npcName[victimId]} 陨落于【${zoneName[npcZone[victimId]]}】（凶手：${killerName}）`);
  }

  // 特殊NPC：标记继任者刷新
  if(npcType[victimId]===ENTITY.SPECIAL){
    const z = npcZone[victimId];
    specialForZone[z] = -1;
    specialRespawnAt[z] = now + 240 + rand(240);
    pushEvent(`🚨 ${npcName[victimId]} 被击杀！此地将迎来新的继任者……`);
  }
}

/* ============== AI 行为 ============== */
function npcActOne(id){
  if(!npcAlive[id]) return;

  // 特殊NPC固定不乱跑（捕头对高通缉玩家更凶）
  if(npcType[id]===ENTITY.SPECIAL){
    if(zoneType[npcZone[id]]===ZT.GOV && npcRole[id]===ROLE.CONSTABLE){
      if(player.zone===npcZone[id] && player.wanted>=60 && Math.random()<0.18){
        pushEvent(`🚨 ${npcName[id]} 盘查你（通缉过高）！`);
        player.hp = clamp(player.hp - (14+rand(26)), 1, player.hpMax);
      }
    }
    return;
  }

  // AI玩家移动（更像“玩家”）
  if(Math.random()<0.08){
    const z=npcZone[id];
    const ns=adj[z]||[];
    if(ns.length) npcZone[id] = ns[rand(ns.length)];
  }

  // AI玩家成长
  if(Math.random()<0.10){
    npcPower[id] += 1 + rand(3);
    npcHpMax[id] += 2 + rand(4);
    npcHp[id] = clamp(npcHp[id] + 6, 1, npcHpMax[id]);
  }

  // AI玩家互杀（生态）
  if(Math.random()<0.035){
    const z=npcZone[id];
    let target=-1;
    for(let k=0;k<22;k++){
      const b=rand(NPC_N);
      if(b===id) continue;
      if(!npcAlive[b]) continue;
      if(npcZone[b]!==z) continue;
      if(npcType[b]===ENTITY.SPECIAL) continue;
      target=b; break;
    }
    if(target!==-1){
      const pa = npcPower[id]+rand(30);
      const pb = npcPower[target]+rand(30);
      const win = pa>=pb ? (Math.random()<0.70) : (Math.random()<0.35);

      const dmgT = clamp(((pa-pb)*0.14+20+rand(30))|0, 10, 340);
      const dmgS = clamp(((pb-pa)*0.14+18+rand(28))|0, 10, 320);

      npcHp[target] -= win ? dmgT : (dmgT*0.55|0);
      npcHp[id]     -= win ? (dmgS*0.55|0) : dmgS;

      if(npcHp[target]<=0){
        npcWanted[id] = clamp(npcWanted[id] + 4 + rand(10), 0, 999);
        killNpc(target, npcName[id]);
      }
      if(npcHp[id]<=0){
        npcWanted[target] = clamp(npcWanted[target] + 4 + rand(10), 0, 999);
        killNpc(id, npcName[target]);
      }
    }
  }

  // 通缉自然衰减
  if(npcWanted[id] > 0 && Math.random()<0.06){
    npcWanted[id] = Math.max(0, npcWanted[id] - (1+rand(2)));
  }
}

/* ============== 玩家行为：移动/打坐/攻击/对话 ============== */
function moveTo(to){
  const cur=player.zone;
  if(!adj[cur].includes(to)) return { ok:false, msg:"不可达：不相邻" };
  player.zone=to;
  pushEvent(`🚶 你前往【${zoneName[to]}】`);
  return { ok:true };
}
function meditate(){
  const add = 2 + rand(6);
  const before = realmText(player.power);
  player.basePower += add;
  recomputePlayer();
  player.hp = clamp(player.hp + 18, 1, player.hpMax);
  const after = realmText(player.power);
  pushEvent(before!==after
    ? `🧘 你打坐修炼，修为提升至【${after}】（基础战力+${add}）`
    : `🧘 你打坐修炼（基础战力+${add}）`
  );
}
function playerAttack(targetId){
  if(targetId<0 || targetId>=NPC_N) return { ok:false, msg:"目标无效" };
  if(!npcAlive[targetId]) return { ok:false, msg:"目标已死" };
  if(npcZone[targetId]!==player.zone) return { ok:false, msg:"目标不在附近" };

  const pa = player.power + rand(35);
  const pb = npcPower[targetId] + rand(35);
  const win = pa>=pb ? (Math.random()<0.70) : (Math.random()<0.35);

  const dmgMe = clamp(((pb-player.power)*0.12 + 18 + rand(26))|0, 8, 260);
  const dmgNpc= clamp(((pa-pb)*0.15 + 20 + rand(30))|0, 10, 380);

  player.hp = clamp(player.hp - dmgMe, 1, player.hpMax);
  npcHp[targetId] -= dmgNpc;

  if(npcHp[targetId] <= 0){
    player.kills++;
    // 杀人加通缉：城镇/官府更严重；杀特殊NPC更重
    const scene = zoneType[player.zone];
    let add = (scene===ZT.TOWN || scene===ZT.GOV) ? 18+rand(30) : 6+rand(14);
    if(npcType[targetId]===ENTITY.SPECIAL) add += 30 + rand(35);
    const before = player.wanted;
    player.wanted = clamp(player.wanted + add, 0, 999);

    killNpc(targetId, player.name);
    pushEvent(`🩸 你击杀了 ${npcName[targetId]}（通缉${before}→${player.wanted}）`);
  }else{
    pushEvent(`⚔️ 你与 ${npcName[targetId]} 交手（未杀）`);
  }
  return { ok:true };
}

function talkToNpc(id){
  if(!npcAlive[id]) return { ok:false, msg:"对方已死" };
  if(npcZone[id]!==player.zone) return { ok:false, msg:"对方不在附近" };

  if(npcType[id]===ENTITY.SPECIAL){
    const role = npcRole[id];
    if(role===ROLE.AUCTIONEER) pushEvent(`🗣️ ${npcName[id]}：欢迎。上架宝物、竞价夺宝、一口价秒拍，都找我。`);
    else if(role===ROLE.MAGISTRATE) pushEvent(`🗣️ ${npcName[id]}：官府重地。接悬赏缉凶，或自首缴赎罪金。`);
    else if(role===ROLE.CONSTABLE) pushEvent(`🗣️ ${npcName[id]}：通缉在身还敢来？我盯着你呢。`);
    else if(role===ROLE.GUILD_HOST) pushEvent(`🗣️ ${npcName[id]}：暗阁只认钱。发布暗杀、购买情报、消灾解祸——价码合适就成。`);
    else pushEvent(`🗣️ ${npcName[id]}：……`);
    return { ok:true };
  }

  const lines = [
    "江湖路远，各凭本事。",
    "拍卖行最近出了件好货。",
    "官府抓得严，通缉别太高。",
    "暗阁的水很深。"
  ];
  pushEvent(`🗣️ ${npcName[id]}：${pick(lines)}`);
  return { ok:true };
}

/* ============== 视图：附近只显示【特殊NPC + 虚拟玩家】 ============== */
function getNearby(){
  const z=player.zone;
  const special=[];
  const ai=[];
  for(let k=0;k<4000;k++){
    const id = rand(NPC_N);
    if(!npcAlive[id]) continue;
    if(npcZone[id]!==z) continue;
    if(npcType[id]===ENTITY.SPECIAL) special.push(id);
    else ai.push(id);
    if(special.length>=10 && ai.length>=18) break;
  }
  // 兜底：确保拍卖/官府/暗阁接待NPC必出现
  const sid = specialForZone[z];
  if(sid>=0 && npcAlive[sid] && npcZone[sid]===z && !special.includes(sid)) special.unshift(sid);

  const pack=(id)=>({
    id,
    name:npcName[id],
    type:npcType[id],
    typeName: ENTITY_NAME[npcType[id]],
    roleName: npcType[id]===ENTITY.SPECIAL ? ROLE_NAME[npcRole[id]] : "",
    realm: realmText(npcPower[id]),
    power:npcPower[id],
    hp:npcHp[id],
    hpMax:npcHpMax[id],
    wanted:npcWanted[id]||0
  });

  const out=[...special.map(pack), ...ai.map(pack)];
  out.sort((a,b)=> (b.type-a.type) || (b.power-a.power));
  return out.slice(0,30);
}

function sendState(){
  parentPort.postMessage({
    type:"me",
    me:{
      name:player.name,
      zone:player.zone,
      zoneName:zoneName[player.zone],
      zoneType: ZT_NAME[zoneType[player.zone]],
      worldName: WORLD_NAME[zoneWorld[player.zone]],
      realm: realmText(player.power),
      basePower: player.basePower,
      power: player.power,
      hp: player.hp,
      hpMax: player.hpMax,
      money: player.money,
      wanted: player.wanted,
      kills: player.kills,
      inv: player.inv,
      equip: player.equip
    },
    view:{
      neighbors: (adj[player.zone]||[]).map(id=>({ id, name:zoneName[id], type:ZT_NAME[zoneType[id]] })),
      npcs: getNearby()
    }
  });
}

/* ============== Loop ============== */
function step(){
  now++;

  // AI生态（抽样）
  for(let i=0;i<360;i++){
    npcActOne(rand(NPC_N));
  }

  // 特殊NPC继任者
  if(now%10===0) tickSpecialRespawn();

  if(now%10===0){
    parentPort.postMessage({ type:"events", events: events.slice(-260) });
    sendState();
  }
}
setInterval(step, TICK_MS);

/* ============== 消息接口 ============== */
parentPort.on("message",(msg)=>{
  if(!msg || typeof msg!=="object") return;

  if(msg.type==="move"){
    const r = moveTo(msg.to|0);
    if(!r.ok) parentPort.postMessage({ type:"error", msg:r.msg });
    sendState();
    return;
  }
  if(msg.type==="meditate"){ meditate(); sendState(); return; }
  if(msg.type==="attack"){
    const r = playerAttack(msg.id|0);
    if(!r.ok) parentPort.postMessage({ type:"error", msg:r.msg });
    sendState();
    return;
  }
  if(msg.type==="talk"){
    const r = talkToNpc(msg.id|0);
    if(!r.ok) parentPort.postMessage({ type:"error", msg:r.msg });
    sendState();
    return;
  }
});
