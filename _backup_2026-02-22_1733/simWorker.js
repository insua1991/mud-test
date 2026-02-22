pm2 restart xianmud
# 或者你没用 pm2 就 Ctrl+C 后 npm start
import { parentPort, workerData } from "worker_threads";

const NPC_N = workerData.npcCount ?? 30000;
const ZONE_N = workerData.zoneCount ?? 600;
const TICK_MS = workerData.tickMs ?? 50;
const SPEED = workerData.speed ?? 8;

const rand = (n) => (Math.random() * n) | 0;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

const SURN = ["柳","韩","沈","苏","顾","秦","陆","温","莫","白","叶","唐","林","楚","萧","纪","洛"];
const NAME = ["三","策","青","晚","行舟","墨","遥","言","离","霜","尘","玄","宁","烬","星","渊","月"];
function genName() { return SURN[rand(SURN.length)] + NAME[rand(NAME.length)]; }

// ===== 境界（每个境界 1~9 层）=====
const REALMS = ["凡人","炼气","筑基","金丹","元婴","化神","炼虚","合体","大乘","渡劫"];

// 调这个两项决定升级速度：
// REALM_STEP 越小 -> 升层越快（更爽）；越大 -> 升层越慢（更耐玩）
const REALM_BASE = 20;   // 低于它算凡人
const REALM_STEP = 12;   // 每层战力跨度

function realmTierByPower(power){
  const x = Math.max(0, power - REALM_BASE);
  return Math.floor(x / REALM_STEP); // 0,1,2...
}
function realmMajorMinor(power){
  const tier = realmTierByPower(power);
  const major = Math.min(REALMS.length - 1, Math.floor(tier / 9)); // 大境界
  const minor = Math.min(9, (tier % 9) + 1);                       // 1..9层
  return { major, minor };
}
function realmTextByPower(power){
  const { major, minor } = realmMajorMinor(power);
  return `${REALMS[major]}·${minor}层`;
}

const FACTIONS = ["仙盟","魔域","散修会","官府","暗阁"];
const ROLES = ["散修","商人","捕快","杀手","丹师","门人","游侠"];

// ===== 地图（州-城镇-野外-门派/官府/暗阁/拍卖行 + 邻接移动）=====
const ZT = { TOWN:0, WILD:1, SECT:2, GOV:3, GUILD:4, AUCTION:5, DUNGEON:6 };
const ZT_NAME = ["城镇","野外","门派","官府","暗阁","拍卖行","秘境"];

const REGION_N = 30;
const zoneRegion = new Int16Array(ZONE_N);
const zoneType = new Uint8Array(ZONE_N).fill(255);
const zoneName = Array.from({ length: ZONE_N }, () => "");
const adj = Array.from({ length: ZONE_N }, () => []);

function buildMap() {
  const zonesByRegion = Array.from({ length: REGION_N }, () => []);
  for (let z=0; z<ZONE_N; z++) {
    const r = z % REGION_N;
    zoneRegion[z] = r;
    zonesByRegion[r].push(z);
  }

  const hubs = Array.from({ length: REGION_N }, () => ({
    town:-1, wild:[], sect:-1, gov:-1, guild:-1, auction:-1
  }));

  for (let r=0; r<REGION_N; r++) {
    const zs = zonesByRegion[r];
    const pick = () => zs[rand(zs.length)];
    hubs[r].town = pick();
    hubs[r].sect = pick();
    hubs[r].gov = pick();
    hubs[r].guild = pick();
    for (let k=0;k<6;k++) hubs[r].wild.push(pick());
    if (Math.random()<0.20) hubs[r].auction = pick();
  }

  for (let r=0; r<REGION_N; r++) {
    const h = hubs[r];
    zoneType[h.town] = ZT.TOWN; zoneName[h.town] = `州${r}·主城`;
    zoneType[h.sect] = ZT.SECT; zoneName[h.sect] = `州${r}·宗门`;
    zoneType[h.gov]  = ZT.GOV;  zoneName[h.gov]  = `州${r}·官府`;
    zoneType[h.guild]= ZT.GUILD;zoneName[h.guild]=`州${r}·暗阁`;
    if (h.auction!==-1){ zoneType[h.auction]=ZT.AUCTION; zoneName[h.auction]=`州${r}·拍卖行`; }
    for (const w of h.wild){ zoneType[w]=ZT.WILD; if(!zoneName[w]) zoneName[w]=`州${r}·野外`; }
  }

  for (let z=0; z<ZONE_N; z++) {
    if (!zoneName[z]) zoneName[z] = `州${zoneRegion[z]}·荒野`;
    if (zoneType[z] === 255) zoneType[z] = ZT.WILD;
  }

  function link(a,b){
    if (a===b) return;
    if (!adj[a].includes(b)) adj[a].push(b);
    if (!adj[b].includes(a)) adj[b].push(a);
  }

  for (let r=0; r<REGION_N; r++) {
    const h = hubs[r];
    const w = h.wild;
    for (const wz of w) link(h.town, wz);
    for (let i=0;i<w.length;i++){
      for (let k=0;k<2;k++){
        link(w[i], w[rand(w.length)]);
      }
    }
    for (let k=0;k<3;k++) link(h.sect, w[rand(w.length)]);
    for (let k=0;k<2;k++) link(h.gov,  w[rand(w.length)]);
    for (let k=0;k<2;k++) link(h.guild,w[rand(w.length)]);
    if (h.auction!==-1) link(h.auction, h.town);
  }

  // 州际：主城连成环 + 少量捷径
  for (let r=0;r<REGION_N;r++){
    const r2=(r+1)%REGION_N;
    link(hubs[r].town, hubs[r2].town);
  }
  for (let k=0;k<REGION_N;k++){
    if (Math.random()<0.25){
      const a=rand(REGION_N), b=rand(REGION_N);
      if (a!==b) link(hubs[a].town, hubs[b].town);
    }
  }
}
buildMap();

// ===== 最小堆：事件调度（NPC nextActAt）=====
class MinHeap {
  constructor(){ this.a=[]; }
  push(x){
    const a=this.a; a.push(x);
    let i=a.length-1;
    while(i>0){
      const p=(i-1)>>1;
      if(a[p].t<=a[i].t) break;
      [a[p],a[i]]=[a[i],a[p]];
      i=p;
    }
  }
  pop(){
    const a=this.a;
    if(!a.length) return null;
    const top=a[0];
    const last=a.pop();
    if(a.length){
      a[0]=last;
      let i=0;
      while(true){
        const l=i*2+1, r=l+1;
        let m=i;
        if(l<a.length && a[l].t<a[m].t) m=l;
        if(r<a.length && a[r].t<a[m].t) m=r;
        if(m===i) break;
        [a[i],a[m]]=[a[m],a[i]];
        i=m;
      }
    }
    return top;
  }
  peek(){ return this.a.length?this.a[0]:null; }
  size(){ return this.a.length; }
}

// ===== 稀疏仇恨（后续可扩到通缉/暗阁追杀链）=====
const REL_K = 32;
const relKey  = Array.from({ length: NPC_N }, () => new Int32Array(REL_K).fill(-1));
const relHate = Array.from({ length: NPC_N }, () => new Int16Array(REL_K));
const relLast = Array.from({ length: NPC_N }, () => new Int32Array(REL_K));
function touchHate(a,b,delta,now){
  const keys=relKey[a];
  let idx=-1;
  for(let i=0;i<REL_K;i++) if(keys[i]===b){ idx=i; break; }
  if(idx===-1){
    let empty=-1, oldest=0, oldestT=1e9;
    for(let i=0;i<REL_K;i++){
      if(keys[i]===-1){ empty=i; break; }
      const t=relLast[a][i];
      if(t<oldestT){ oldestT=t; oldest=i; }
    }
    idx=empty!==-1?empty:oldest;
    keys[idx]=b;
    relHate[a][idx]=0;
  }
  relHate[a][idx]=clamp(relHate[a][idx]+delta,0,200);
  relLast[a][idx]=now;
}
function mostHated(a){
  let best=-1,bh=0;
  const keys=relKey[a];
  for(let i=0;i<REL_K;i++){
    const b=keys[i];
    if(b===-1) continue;
    const h=relHate[a][i];
    if(h>bh){ bh=h; best=b; }
  }
  return bh>=25?best:-1;
}

// ===== NPC 数据 =====
const npcName = Array.from({ length: NPC_N }, () => genName());
const npcZone = new Int32Array(NPC_N);
const npcPower = new Int16Array(NPC_N);
const npcHP = new Int16Array(NPC_N);
const npcHPMax = new Int16Array(NPC_N);
const npcMoney = new Int32Array(NPC_N);
const npcAlive = new Uint8Array(NPC_N);
const npcFaction = new Uint8Array(NPC_N);
const npcRole = new Uint8Array(NPC_N);

const trCaut = new Int8Array(NPC_N);
const trGreed= new Int8Array(NPC_N);
const trAgg  = new Int8Array(NPC_N);

const zonePop = new Int32Array(ZONE_N);
const zoneHeat= new Int16Array(ZONE_N);
const zoneWealth=new Int32Array(ZONE_N);

// 初始化 NPC
for(let i=0;i<NPC_N;i++){
  const z=rand(ZONE_N);
  npcZone[i]=z; zonePop[z]++;
  const p=20+rand(650);
  npcPower[i]=p;
  const hp=30+p*2;
  npcHPMax[i]=hp; npcHP[i]=hp;
  npcMoney[i]=50+rand(400);
  npcAlive[i]=1;
  npcFaction[i]=rand(FACTIONS.length);
  npcRole[i]=rand(ROLES.length);
  trCaut[i]=rand(5)-2;
  trGreed[i]=rand(5)-2;
  trAgg[i]=rand(5)-2;
}
for(let z=0;z<ZONE_N;z++) zoneWealth[z]=1000+rand(5000);

// ===== 玩家（你）=====
const player = {
  name:"你",
  zone: rand(ZONE_N),
  power: 85,
  hpMax: 220,
  hp: 220,
  money: 120,
  inv: { "回气丹": 3, "凝露草": 1 }
};

// ===== 世界事件（给前端滚动）=====
let now=0;
const events=[];
function pushEvent(e){
  events.push({ t: now, ...e });
  if(events.length>500) events.splice(0, events.length-500);
}

// ===== 战斗/选择对手 =====
function pickOpponentInZone(z, avoid){
  for(let k=0;k<12;k++){
    const b=rand(NPC_N);
    if(b!==avoid && npcAlive[b] && npcZone[b]===z) return b;
  }
  return -1;
}

function resolveFight(a,b){
  const pa = npcPower[a]+rand(30)+trAgg[a]*5-trCaut[a]*3;
  const pb = npcPower[b]+rand(30)+trAgg[b]*5-trCaut[b]*3;
  const winA = pa>=pb ? (Math.random()<0.72) : (Math.random()<0.38);

  const dmgA = clamp(((pb-npcPower[a])*0.15+20+rand(30))|0,10,220);
  const dmgB = clamp(((pa-npcPower[b])*0.15+20+rand(30))|0,10,220);

  if(winA){
    npcHP[a]=clamp(npcHP[a]-dmgA,1,npcHPMax[a]);
    npcHP[b]=npcHP[b]-dmgB;

    touchHate(b,a,25+rand(25),now);
    touchHate(a,b,10+rand(10),now);

    const loot=Math.min(npcMoney[b], 10+rand(60)+(npcPower[b]/10|0));
    npcMoney[b]-=loot; npcMoney[a]+=loot;

    if(npcHP[b]<=0){
      npcAlive[b]=0; zonePop[npcZone[b]]--;
      zoneHeat[npcZone[a]]=clamp(zoneHeat[npcZone[a]]+3,0,999);
      pushEvent({ type:"death", zone:npcZone[a], msg:`${npcName[a]} 击杀了 ${npcName[b]}（掠夺${loot}）` });
    }else{
      zoneHeat[npcZone[a]]=clamp(zoneHeat[npcZone[a]]+1,0,999);
      if(Math.random()<0.08) pushEvent({ type:"fight", zone:npcZone[a], msg:`${npcName[a]} 与 ${npcName[b]} 交手（胜）` });
    }
  }else{
    npcHP[b]=clamp(npcHP[b]-dmgB,1,npcHPMax[b]);
    npcHP[a]=npcHP[a]-dmgA;

    touchHate(a,b,25+rand(25),now);
    touchHate(b,a,10+rand(10),now);

    const loot=Math.min(npcMoney[a], 10+rand(60)+(npcPower[a]/10|0));
    npcMoney[a]-=loot; npcMoney[b]+=loot;

    if(npcHP[a]<=0){
      npcAlive[a]=0; zonePop[npcZone[a]]--;
      zoneHeat[npcZone[b]]=clamp(zoneHeat[npcZone[b]]+3,0,999);
      pushEvent({ type:"death", zone:npcZone[b], msg:`${npcName[b]} 击杀了 ${npcName[a]}（掠夺${loot}）` });
    }else{
      zoneHeat[npcZone[b]]=clamp(zoneHeat[npcZone[b]]+1,0,999);
      if(Math.random()<0.08) pushEvent({ type:"fight", zone:npcZone[b], msg:`${npcName[b]} 与 ${npcName[a]} 交手（胜）` });
    }
  }
}

// ===== NPC 行为（按邻接移动）=====
function npcAct(id){
  if(!npcAlive[id]) return;

  const z=npcZone[id];

  if(npcHP[id]<npcHPMax[id] && Math.random()<0.35){
    npcHP[id]=clamp(npcHP[id]+10+rand(20),1,npcHPMax[id]);
  }

  // 寻仇
  const hated=mostHated(id);
  if(hated!==-1 && npcAlive[hated]){
    if(npcZone[hated]!==z && Math.random()<0.35){
      // 追杀跨区（简单：直接跳到目标区；后续可改为沿邻接寻路）
      zonePop[z]--;
      npcZone[id]=npcZone[hated];
      zonePop[npcZone[id]]++;
      if(Math.random()<0.02) pushEvent({ type:"move", zone:npcZone[id], msg:`${npcName[id]} 跨区追杀仇敌` });
      return;
    }
    if(npcZone[hated]===npcZone[id] && Math.random()<0.80){
      resolveFight(id,hated); return;
    }
  }

  // 热区打架
  if(zoneHeat[z]>20 && Math.random()<0.16+trAgg[id]*0.05-trCaut[id]*0.04){
    const opp=pickOpponentInZone(z,id);
    if(opp!==-1) resolveFight(id,opp);
    return;
  }

  // 采集/赚钱
  if(Math.random()<0.32+trGreed[id]*0.04){
    const gain=5+rand(30)+(zoneWealth[z]>2000?6:0);
    npcMoney[id]+=gain;
    zoneWealth[z]=Math.max(0, zoneWealth[z]-(gain>>1));
    return;
  }

  // 修炼
  if(Math.random()<0.28){
    const inc=1+rand(3);
    npcPower[id]=clamp(npcPower[id]+inc,5,999);
    npcHPMax[id]=clamp(npcHPMax[id]+inc*2,10,6000);
    npcHP[id]=clamp(npcHP[id]+inc*2,1,npcHPMax[id]);
    return;
  }

  // 移动：按邻接表移动（大世界路线感）
  if(Math.random()<0.18-trCaut[id]*0.03){
    const options=adj[z];
    if(options && options.length){
      const nz=options[rand(options.length)];
      zonePop[z]--; npcZone[id]=nz; zonePop[nz]++;
      return;
    }
  }
}

// ===== NPC 对话（离线模板）=====
function npcTalk(id, topic){
  const z=npcZone[id];
  const heat=zoneHeat[z];
  const open=["嗯？","说。","你来得正好。","别磨叽。","道友请。"];
  const role=ROLES[npcRole[id]];
  const roleHook={
    "散修":["江湖路远。","秘境之事少问。","修行靠缘。"],
    "商人":["想买？得加钱。","货紧价高。","我这里有门路。"],
    "捕快":["官府办案。","通缉榜贴满了。","别惹事。"],
    "杀手":["收钱办事。","你想消失？","暗阁规矩你懂。"],
    "丹师":["灵草呢？","丹火不等人。","别扰我炼丹。"],
    "门人":["门规森严。","闲杂人等退。","你可有引荐？"],
    "游侠":["刀口舔血。","这世道不太平。","热闹处必有祸。"],
  };
  const topicHook={
    "问候":["礼数我收下。","你还算懂规矩。"],
    "传闻":[
      heat>30 ? "此地杀气重，别乱走。" : "听说附近要开秘境。",
      "拍卖行最近有压轴宝物。","暗阁在暗中收人。"
    ],
    "威胁":["你会后悔。","别逼我动手。"]
  };
  const a=open[rand(open.length)];
  const b=(roleHook[role]||["……"])[rand((roleHook[role]||["……"]).length)];
  const c=(topicHook[topic]||["……"])[rand((topicHook[topic]||["……"]).length)];
  return `${a} ${b} ${c}`;
}

function npcProfile(id){
  return {
    id,
    name: npcName[id],
    realm: realmTextByPower(npcPower[id]),
    power: npcPower[id],
    hp: npcHP[id],
    hpMax: npcHPMax[id],
    money: npcMoney[id],
    faction: FACTIONS[npcFaction[id]],
    role: ROLES[npcRole[id]],
    zone: npcZone[id],
    traits: { cautious: trCaut[id], greedy: trGreed[id], aggressive: trAgg[id] }
  };
}

function nearbyView(limit=80){
  const z=player.zone;
  const list=[];
  for(let i=0;i<NPC_N;i++){
    if(!npcAlive[i]) continue;
    if(npcZone[i]!==z) continue;
    list.push(i);
    if(list.length>=limit) break;
  }
  list.sort((a,b)=>npcPower[b]-npcPower[a]);
  return {
    zone: z,
    zoneName: zoneName[z],
    zoneType: ZT_NAME[zoneType[z]],
    region: zoneRegion[z],
    pop: zonePop[z],
    heat: zoneHeat[z],
    wealth: zoneWealth[z],
    npcs: list.map(i=>({
      id:i, name:npcName[i],
      realm: realmTextByPower(npcPower[i]),
      power:npcPower[i],
      hp:npcHP[i], hpMax:npcHPMax[i],
      faction: FACTIONS[npcFaction[i]],
      role: ROLES[npcRole[i]],
      money:npcMoney[i],
    }))
  };
}

function neighborPayload(){
  const options=adj[player.zone]||[];
  return options.map(z=>({ id:z, name: zoneName[z], type: ZT_NAME[zoneType[z]] }));
}

// ===== 玩家动作：攻击/打坐/用药 =====
function playerAttack(targetId){
  if(!npcAlive[targetId] || npcZone[targetId]!==player.zone){
    return { ok:false, msg:"目标不在附近。" };
  }
  const pa=player.power+rand(30);
  const pb=npcPower[targetId]+rand(30);
  const win = pa>=pb ? (Math.random()<0.70) : (Math.random()<0.35);
  const dmgMe = clamp(((pb-player.power)*0.15+18+rand(25))|0,8,160);
  const dmgNpc= clamp(((pa-npcPower[targetId])*0.15+18+rand(25))|0,8,200);

  if(win){
    player.hp=clamp(player.hp-dmgMe,1,player.hpMax);
    npcHP[targetId]-=dmgNpc;
    const loot=Math.min(npcMoney[targetId], 10+rand(60));
    npcMoney[targetId]-=loot;
    player.money+=loot;

    if(npcHP[targetId]<=0){
      npcAlive[targetId]=0; zonePop[player.zone]--;
      zoneHeat[player.zone]=clamp(zoneHeat[player.zone]+3,0,999);
      pushEvent({ type:"me_kill", zone: player.zone, msg:`你击杀了 ${npcName[targetId]}，掠夺${loot}` });
    }else{
      zoneHeat[player.zone]=clamp(zoneHeat[player.zone]+1,0,999);
      pushEvent({ type:"me_win", zone: player.zone, msg:`你击败了 ${npcName[targetId]}（未杀）` });
    }
  }else{
    player.hp-=dmgMe;
    npcHP[targetId]=clamp(npcHP[targetId]-dmgNpc,1,npcHPMax[targetId]);
    pushEvent({ type:"me_lose", zone: player.zone, msg:`你与 ${npcName[targetId]} 交手失利，受伤${dmgMe}` });
    if(player.hp<=0){
      player.hp=Math.floor(player.hpMax/2);
      pushEvent({ type:"me_escape", zone: player.zone, msg:`你重伤遁走，恢复到 ${player.hp}` });
    }
  }
  return { ok:true };
}

// ===== NPC 调度堆初始化 =====
const heap=new MinHeap();
for(let i=0;i<NPC_N;i++){
  heap.push({ t: rand(200), id: i });
}

// ===== 与前端通信 =====
parentPort.on("message", (msg) => {
  if(!msg || typeof msg!=="object") return;

  if(msg.type==="getMe"){
    parentPort.postMessage({ type:"me", me: player, view: nearbyView(80), neighbors: neighborPayload() });
    return;
  }

  if(msg.type==="move"){
    const cur=player.zone;
    const to=msg.to|0;
    const options=adj[cur]||[];
    if(!options.includes(to)){
      parentPort.postMessage({ type:"error", msg:"无法移动：目标不相邻。" });
      parentPort.postMessage({ type:"me", me: player, view: nearbyView(80), neighbors: neighborPayload() });
      return;
    }
    player.zone=to;
    pushEvent({ type:"me_move", zone: to, msg:`你从【${zoneName[cur]}】前往【${zoneName[to]}】` });
    parentPort.postMessage({ type:"me", me: player, view: nearbyView(80), neighbors: neighborPayload() });
    return;
  }

  if(msg.type==="meditate"){
    const before = realmTextByPower(player.power);
    const inc=2+rand(5);
    player.power+=inc;
    player.hp=clamp(player.hp+10,1,player.hpMax);
    const after = realmTextByPower(player.power);

    if (after !== before) {
      pushEvent({ type:"me_train", zone: player.zone, msg:`你打坐修炼，修为突破至【${after}】（战力+${inc}）` });
    } else {
      pushEvent({ type:"me_train", zone: player.zone, msg:`你打坐修炼（战力+${inc}）` });
    }

    parentPort.postMessage({ type:"me", me: player, view: nearbyView(80), neighbors: neighborPayload() });
    return;
  }

  if(msg.type==="useItem"){
    const item=msg.item;
    if(player.inv[item]>0){
      player.inv[item]--;
      if(player.inv[item]<=0) delete player.inv[item];
      if(item==="回气丹") player.hp=clamp(player.hp+60,1,player.hpMax);
      pushEvent({ type:"me_item", zone: player.zone, msg:`你使用了 ${item}` });
    }else{
      pushEvent({ type:"me_item", zone: player.zone, msg:`你没有 ${item}` });
    }
    parentPort.postMessage({ type:"me", me: player, view: nearbyView(80), neighbors: neighborPayload() });
    return;
  }

  if(msg.type==="attack"){
    const r=playerAttack(msg.id|0);
    if(!r.ok) parentPort.postMessage({ type:"error", msg:r.msg });
    parentPort.postMessage({ type:"me", me: player, view: nearbyView(80), neighbors: neighborPayload() });
    return;
  }

  if(msg.type==="getNPC"){
    const id=msg.id|0;
    if(id<0 || id>=NPC_N){ parentPort.postMessage({ type:"error", msg:"无效NPC" }); return; }
    parentPort.postMessage({ type:"npc", npc: npcProfile(id) });
    return;
  }

  if(msg.type==="talkNPC"){
    const id=msg.id|0;
    if(!npcAlive[id] || npcZone[id]!==player.zone){
      parentPort.postMessage({ type:"talk", id, topic: msg.topic, text:"对方不在附近。" });
      return;
    }
    parentPort.postMessage({ type:"talk", id, topic: msg.topic, text: npcTalk(id, msg.topic || "问候") });
    return;
  }
});

// ===== 主循环：推进世界 =====
function step(){
  now += 1;

  let processed=0;
  const batch=500*SPEED;

  while(processed<batch){
    const top=heap.peek();
    if(!top || top.t>now) break;
    const ev=heap.pop();
    const id=ev.id;
    npcAct(id);

    const base=12+rand(30);
    const adjust=-trAgg[id]*2+trCaut[id]*2;
    heap.push({ t: now+clamp(base+adjust,6,80), id });
    processed++;
  }

  // 自然衰减
  if(now%30===0){
    for(let z=0;z<ZONE_N;z++){
      zoneHeat[z]=clamp((zoneHeat[z]*0.97)|0,0,999);
      zoneWealth[z]=clamp(zoneWealth[z]+10+rand(25),0,2000000000);
    }
  }

  if(now%10===0 && events.length){
    parentPort.postMessage({ type:"events", events: events.slice(-60) });
  }
}

setInterval(step, TICK_MS);
