import {createTableMap} from './table-map.mjs';
import {tokenFace} from './token-art.mjs';
import {attachMapCamera} from './map-camera.mjs';
import {provinces, regions} from './map-data.mjs';
import {element as svg, emblems, playerInitial} from './board-symbols.mjs';
import {setupGameSound,showOwnTurn,playBlastSound,playProvinceSound} from './turn-feedback.mjs';
import {showFinalScoring} from './final-scoring.mjs';
import {waitToReadCard} from './card-reading.mjs';

const el = id => document.getElementById(id);
const room = new URLSearchParams(window.location.search).get("room");
let busy = false;
let inFlight;
let queuedAction;
let current;
let renderKey;
let disconnected = false;
const choices = {};
let mapView;
let selectOrderToken;
let syncOrderPreview;
let cancelTokenDrag;
let activeCard;
let cardTargeting;
let regionalTargeting;
let playerListKey;
let inspectedProvince;
let mapCamera;
let roundReplay;
let pendingRoundReplay = false;
let activitySeen;
let firstSwapOrder = null;
let scorpionTargeting = false;
let dealtRound;
const dealingTokens = new Set();
let returningDragonToken;
let liftedOrder;
let playingCardAnimations = false;
const cardAnimations = [];
const pendingOrderRemovals = new Map();
const pendingCardProvinces = new Map();
const roundPace = 2.4;
const camera = {x:0.5,y:0.5};
const clanColors = new Map(Object.values(regions));
const clanEmblems = new Map(Object.entries(emblems).map(([id,path])=>[regions[id][0],path]));
setupGameSound(el("turn-sound"));

function fillSelect(input, id, options) {
  input.replaceChildren();
  for (const [value, name] of options) input.add(new Option(name, value));
  if (options.some(([value]) => value === choices[id])) input.value = choices[id];
  choices[id] = input.value;
}

function select(id, label, options, update) {
  const field = document.createElement("label");
  field.textContent = label;
  const input = document.createElement("select");
  fillSelect(input,id,options);
  input.onchange = () => {
    choices[id] = input.value;
    update?.();
  };
  field.append(input);
  el("actions").append(field);
  return input;
}

function renderBoard(s, beforeBoard) {
  mapCamera?.detach();
  mapCamera = undefined;
  const panel = el("board");
  panel.replaceChildren();
  mapView = null;
  selectOrderToken = null;
  syncOrderPreview = null;
  panel.hidden = !s.stage;
  document.body.classList.toggle("table-viewport",Boolean(s.stage && s.board_version===2));
  if (!s.stage) return;
  const provinces = Object.entries(s.board).map(([id,p]) => [id,p.name || (Number(id)+1) + " · " + p.region]);
  if (s.board_version === 2) {
    const displayedBoard = {...beforeBoard};
    for (const changes of [...pendingCardProvinces.values()].reverse()) {
      for (const [id,{before}] of Object.entries(changes)) displayedBoard[id] = before;
    }
    mapView = createTableMap(s,id=>{
      inspectedProvince = id;
      mapView.update(id,null);
      if (canClaimProvince(current,id)) refresh("move",{to:id});
    },inspectedProvince,displayedBoard);
    for (const snapshot of pendingOrderRemovals.values()) {
      if (snapshot.round===s.round || snapshot.beforeRound) mapView.showPendingOrder(snapshot);
    }
    const frame = document.createElement("div");
    frame.className = "map-frame";
    frame.append(mapView.root);
    panel.append(frame);
    mapCamera = attachMapCamera(frame,mapView.root,camera);
    syncOrderPreview = () => mapView?.update(inspectedProvince,null);
  } else {
    renderLegacyBoard(s,panel);
  }
  if (s.phase === "finished") {
    if (beforeBoard && Object.keys(beforeBoard).length) return;
    const results = el("actions");
    if (s.score_breakdown) {
      button("Показать подсчёт",null,undefined,results).onclick = ()=>openFinalScoring(s,true);
    }
    if (s.winners?.length) {
      const winner = document.createElement("h3");
      winner.textContent = (s.winners.length === 1 ? "Победитель · " : "Общая победа · ") +
        s.winners.map(id=>s.players[id].clan).join(", ");
      results.append(winner);
    }
    if (s.finish_reason==="concession") help("Партия завершилась после выхода соперника.",results);
    for (const [uid,score] of Object.entries(s.scores || {})) {
      const line = document.createElement("p");
      line.textContent = s.players[uid].clan + " · " + score + " очков чести";
      results.append(line);
      const bonus = s.bonuses?.[uid];
      if (bonus?.goal) {
        help(`${bonus.goal} · ${bonus.met ? "выполнена" : "не выполнена"} · +${bonus.goal_points}` +
          (bonus.clan_points ? " · способность клана +" + bonus.clan_points : ""),results);
      }
    }
    return;
  }
  if (s.me === s.turn && s.stage === "upkeep") {
    button("Пропустить карты регионов","move",{upkeep_pass:true});
  } else if (!mapView && s.me === s.turn && s.stage==="orders") {
    renderTurn(s,provinces);
  }
}

function activityText(s,event) {
  const player = s.players[event.by]?.name;
  const province = event.to ? s.board[event.to]?.name || "№"+(Number(event.to)+1) : "";
  switch (event.kind) {
    case "goal": return player+" выбирает тайную цель";
    case "claim": return player+" занимает провинцию «"+province+"»";
    case "order": return player+" размещает закрытый жетон · "+province;
    case "unicorn_swap": return player+" меняет местами два закрытых жетона";
    case "scorpion_scout": return player+" использует скрытую разведку Скорпиона";
    case "dragon_return": return player+" возвращает один жетон в запас";
    case "bless": return player+" благословляет жетон · "+province;
    case "discard": return player+" сбрасывает жетон";
    case "card": return player+" играет карту «"+event.card+"»"+(event.region ? " · "+event.region : "")+
      (province ? " · "+province : "")+removedTokenText(s,event);
    case "pass": return player+" пропускает оставшиеся ходы";
    case "upkeep_pass": return player+" пропускает карты регионов";
    case "initiative": return "Раунд "+event.round+" · "+player+" ходит первым · "+event.reason;
    case "leave": return player+" покидает стол";
    case "reveal": return "Раунд "+event.round+" · приказы раскрыты";
  }
}

function updateRecentActivity(s) {
  const events = s.activity || [];
  el("activity-overlay").hidden = !s.stage;
  const from = activitySeen ?? events.length;
  for (const event of events.slice(Math.max(from,events.length-4))) {
    appendActivityToast(s,event);
  }
  const fresh = events.slice(from);
  for (const [offset,event] of fresh.entries()) {
    const index = from+offset;
    if (event.kind==="scorpion_scout") {
      queueScorpionScout(s,index);
      continue;
    }
    if (event.kind!=="card" || !event.description) continue;
    if (Object.keys(event.province_changes || {}).length) {
      pendingCardProvinces.set(index,{...event.province_changes});
    }
    const target = event.order_target;
    if (["first_player","shugenja","dark_finish"].includes(event.effect) && target && event.round===s.round) {
      const snapshot = mapView?.snapshotOrder(target);
      if (snapshot) pendingOrderRemovals.set(index,{...snapshot,round:event.round});
    }
    if (event.effect==="purge") {
      for (const [position,target] of (event.discard_targets || []).entries()) {
        const snapshot = mapView?.snapshotOrder(target);
        if (snapshot) pendingOrderRemovals.set(`${index}:${position}`,{
          ...snapshot,round:event.round,beforeRound:event.round!==s.round,
        });
      }
    }
    cardAnimations.push({event,index,player:s.players[event.by],targetPlayer:s.players[target?.by],
      origin:target && mapView?.orderOrigin(target),
      spy:event.effect==="spies" && event.by===s.me ? s.campaign?.spy : undefined,
      secret:event.by===s.me ? s.campaign?.scout_replays?.[index] : undefined});
  }
  if (activitySeen===undefined && s.phase==="playing" && s.stage==="scorpion_scout"
      && s.turn===s.me && s.scorpion_scout) {
    queueScorpionScout(s,s.scorpion_scout.event);
  }
  activitySeen = events.length;
  return fresh;
}

function provinceChanges(previous,s,settled) {
  const battles = new Map(settled?.results.map(result=>[result.province,result.battle]));
  const fortified = new Map(settled?.results.filter(result=>result.fortified)
    .map(result=>[result.province,result.defense_gain ?? 1]));
  const changes = [];
  for (const [id,province] of Object.entries(s.board || {})) {
    const before = previous?.board?.[id];
    if (!before) continue;
    let control = "";
    if (province.special!==before.special && ["Пепел","Мир"].includes(province.special)) {
      control = province.special==="Пепел" ? "Выжжено" : "Перемирие";
    } else if (province.owner!==before.owner) {
      control = province.owner ? (previous.stage==="setup" ? "Занято" : "Захват") : "Свободна";
    } else if (province.special!==before.special) {
      control = province.special || (before.special==="Мир" ? "Перемирие снято" : "Эффект снят");
    }
    const defenseDelta = province.defense-before.defense;
    const defense = province.owner===before.owner ? Math.max(defenseDelta,fortified.get(id) ?? defenseDelta) : 0;
    const honorDelta = province.honor-before.honor;
    const honor = fortified.has(id) && !province.desert ? Math.max(honorDelta,1) : honorDelta;
    const battle = battles.get(id);
    const abilities = [
      battle?.lion_bluff && "lion",
      battle?.phoenix_defense && "phoenix",
      battle?.crane_tiebreak && "crane",
      fortified.get(id)===2 && "crab",
    ].filter(Boolean);
    if (control || defense || honor || abilities.length) {
      changes.push({id,owner:province.owner,control,defense,honor,abilities});
    }
  }
  return changes;
}

function shouldAnnounceTurn(previous,s) {
  return previous && s.phase==="playing" && s.turn===s.me && s.players[s.me]?.active &&
    s.stage!=="scorpion_scout" &&
    (previous.turn!==s.turn || previous.round!==s.round || previous.stage!==s.stage ||
     previous.remaining?.[s.me]!==s.remaining?.[s.me]);
}

function announceTurn() {
  showOwnTurn(el("turn-cue"),el("turn-indicator"),el("turn-sound"));
}

function openFinalScoring(state,animate) {
  if (!state.score_breakdown) return;
  const panel = el("final-scoring");
  panel.replaceChildren();
  showFinalScoring(panel,state,{
    map:mapView,camera:mapCamera,colors:clanColors,emblems:clanEmblems,sound:el("turn-sound"),animate,
    onClose:()=>{ panel.hidden=true;panel.replaceChildren(); },
    onRepeat:()=>openFinalScoring(state,true),
  }).catch(error=>{ el("error").textContent=error.message; });
}

function focusAction(view,point,manual,duration) {
  if (point && view===mapView && (camera.manual ?? 0)===manual) {
    return mapCamera?.focus(point,duration);
  }
}

async function showProvinceChanges(view,changes,manual,{alive=()=>view===mapView,pause=animationDelay,pace=1,
  reveal=change=>view.showProvince(change.id)}={}) {
  for (const change of changes) {
    if (!alive()) break;
    await focusAction(view,view.provincePoint(change.id),manual,300*pace);
    if (!alive()) break;
    for (const ability of change.abilities || []) {
      const duration = 950+(pace-1)*300;
      const clearAbility = view.playClanAbility(change.id,ability,duration);
      try {
        await pause(duration);
      } finally {
        clearAbility();
      }
      if (!alive()) break;
    }
    if (!alive()) break;
    if (["Выжжено","Перемирие"].includes(change.control)) {
      const duration = 1250+(pace-1)*375;
      const clearTransition = view.playProvinceTransition(change.id,change.control,duration);
      try {
        playProvinceSound(el("turn-sound"),change.control);
        await pause(duration*.65);
        if (!alive()) break;
        reveal(change);
        await pause(duration*.35);
      } finally {
        clearTransition();
      }
    } else if (change.control==="Захват" || change.control==="Занято") {
      const duration = 970+(pace-1)*500;
      const clearStamp = view.playProvinceCapture(change.id,change.owner,duration);
      try {
        await pause(duration*.53);
        if (!alive()) break;
        playProvinceSound(el("turn-sound"),"Печать");
        reveal(change);
        await pause(duration*.47);
      } finally {
        clearStamp();
      }
    } else {
      reveal(change);
    }
    if (!alive()) break;
    const feedback = ["Выжжено","Перемирие"].includes(change.control) ? {...change,control:""} : change;
    if (!feedback.control && !feedback.honor && !feedback.defense) continue;
    const clearFeedback = view.playProvinceFeedback([feedback],pace);
    try {
      await pause(1120*pace);
    } finally {
      clearFeedback();
    }
  }
}

function startRoundReplay(previous,s,settled,events) {
  const view = mapView;
  const controls = el("round-replay-controls");
  const label = el("round-replay-label");
  const next = el("continue-round-replay");
  const sequence = view.prepareRoundReplay(settled.orders,events,settled.round);
  const swap = events.find(event=>event.kind==="unicorn_swap" && event.round===settled.round);
  const changes = provinceChanges(previous,s,settled);
  const manual = camera.manual ?? 0;
  const replay = {before:previous,skip:false};
  roundReplay = replay;
  let release;
  const stopped = new Promise(resolve=>{ release=resolve; });
  const pause = ms=>Promise.race([animationDelay(ms),stopped]);
  const alive = ()=>!replay.skip && view===mapView;
  controls.hidden = false;
  next.hidden = true;
  el("game-hand").inert = el("actions").inert = true;
  el("skip-round-replay").onclick = ()=>{
    replay.skip = true;
    mapCamera?.stopFlight();
    release();
  };
  cancelTokenDrag?.();
  replay.done = (async ()=>{
    try {
      if (swap && alive()) {
        label.textContent = "Единорог · смена позиций";
        const points = swap.indices.map(index=>sequence.pieces[index]?.point).filter(Boolean);
        if (points.length===2 && (camera.manual ?? 0)===manual) {
          await mapCamera?.fitPoints(points,550);
        }
        if (alive()) await Promise.race([sequence.swap(swap.indices),stopped]);
      }
      for (const [index,piece] of sequence.pieces.entries()) {
        if (!alive()) break;
        label.textContent = `Раскрытие · ${index+1}/${sequence.pieces.length}`;
        await focusAction(view,piece.point,manual,(sequence.pieces.length>12 ? 390 : 490)*roundPace);
        if (!alive()) break;
        if (piece.justPlaced) {
          piece.arrive();
          await pause(200*roundPace);
        }
        if (!alive()) break;
        piece.reveal();
        if (settled.raids?.includes(index)) {
          await pause(280);
          if (!alive()) break;
          const duration = 2350;
          const clearBlast = view.playProvinceBlast(settled.orders[index].to,duration);
          try {
            playBlastSound(el("turn-sound"));
            await pause(duration);
          } finally {
            clearBlast();
          }
        }
        await pause((sequence.pieces.length>12 ? 600 : 740)*roundPace);
      }
      if (alive()) {
        label.textContent = "Приказы раскрыты";
        if ((camera.manual ?? 0)===manual) {
          await mapCamera?.fitPoints(sequence.pieces.map(piece=>piece.point).filter(Boolean),420*roundPace);
        }
        if (!alive()) return;
        const ready = new Promise(resolve=>{ next.onclick=resolve; });
        next.hidden = false;
        await Promise.race([ready,stopped]);
        next.hidden = true;
        next.onclick = null;
      }
      sequence.clear();
      if (alive() && changes.length) {
        label.textContent = "Итоги сражений";
        await showProvinceChanges(view,changes,camera.manual ?? 0,{alive,pause,pace:roundPace});
      }
    } finally {
      controls.hidden = true;
      el("game-hand").inert = el("actions").inert = false;
      roundReplay = null;
      el("actions").replaceChildren();
      renderBoard(current);
      updateLiftedOrder();
      renderHand(current);
      renderScorpionScout(current);
      renderUnicornSwap(current);
      if (current.phase==="finished") {
        button("Новая комната","create");
        openFinalScoring(current,true);
      }
      if (shouldAnnounceTurn(replay.before,current)) announceTurn();
    }
  })();
  replay.done.catch(error=>{ el("error").textContent=error.message; });
}

async function playTableFeedback(previous,s,events,settled) {
  if (!previous) return;
  const view = mapView;
  if (settled?.orders.length && view) {
    const purge = cardAnimations.findLast(replay=>replay.event.effect==="purge" && replay.event.round===settled.round);
    if (purge) {
      pendingRoundReplay = true;
      try {
        await new Promise(resolve=>{ purge.finishBeforeRound=resolve; });
      } finally {
        pendingRoundReplay = false;
      }
      if (view!==mapView) return;
    }
    startRoundReplay(previous,s,settled,events);
    return;
  }
  if (shouldAnnounceTurn(previous,s)) announceTurn();
  if (!view) return;
  const manual = camera.manual ?? 0;
  const arrivals = events.map(view.prepareOrderFeedback).filter(Boolean);
  const pendingIds = new Set([...pendingCardProvinces.values()].flatMap(changes=>Object.keys(changes)));
  const changes = provinceChanges(previous,s,settled).filter(change=>!pendingIds.has(change.id));
  const lastCard = events.findLast(event=>event.kind==="card" && event.description &&
    event.effect!=="dark_finish" && !event.province_changes);
  let deferChanges = false;
  if (changes.length && lastCard && !settled && !events.some(event=>["claim","order","bless"].includes(event.kind))) {
    const replay = cardAnimations.findLast(item=>item.event===lastCard);
    if (replay) {
      replay.provinceChanges = changes;
      deferChanges = true;
    }
  }
  for (const arrival of arrivals) {
    await focusAction(view,arrival.point,manual);
    if (view!==mapView || roundReplay) return;
    arrival.play();
    await animationDelay(400);
  }
  if (!deferChanges) await showProvinceChanges(view,changes,manual);
}

const logKeywords = /(«[^»]+»|[+−]\d+|(?<!\p{L})(?:тайную цель|занимает провинцию|закрыты[йх] жетон(?:а|ов)?|скрытую разведку|благословляет|сбрасывает|сброс(?:ил|а|ен)?|первым|приказы раскрыты|удержана|защит[аеуы]|чести|сила \d+|при ничьей|Пепел|Мир|Блеф|Погром|Дипломатия|Синоби|Благословение|Армия|Флот)(?!\p{L}))/giu;

function logMessage(line,message) {
  for (const [index,part] of message.split(logKeywords).entries()) {
    if (index % 2===0) {
      line.append(part);
    } else {
      const key = document.createElement("mark");
      key.textContent = part;
      line.append(key);
    }
  }
}

function logEntry(s,tag,message,{by,to,token,card,removed=[]}={}) {
  const line = document.createElement(tag);
  line.className = "log-entry";
  const icons = document.createElement("span");
  icons.className = "log-icons";
  icons.setAttribute("aria-hidden","true");
  const player = s.players[by];
  if (player) {
    const crest = tokenSide(null,player,"log-crest");
    crest.style.setProperty("--clan-color",clanColors.get(player.clan));
    icons.append(crest);
  }
  if (card) icons.append(cardArtwork(card));
  if (token) icons.append(tokenSide(token,player,"log-token"));
  const point = provinces.find(province=>String(province.id)===String(to));
  if (point) {
    const photo = document.createElement("span");
    photo.className = "log-province";
    setMapCrop(photo,point,136);
    icons.append(photo);
  }
  for (const discarded of removed) icons.append(tokenSide(discarded,s.players[discarded.by],"log-token"));
  if (icons.childElementCount) line.append(icons);
  const text = document.createElement("span");
  logMessage(text,message);
  line.append(text);
  return line;
}

function activityEntry(s,event) {
  const message = activityText(s,event);
  if (!message) return null;
  const unit = {claim:"Контроль",order:"Рубашка",unicorn_swap:"Рубашка",dragon_return:"Рубашка",
    discard:"Рубашка",reveal:"Рубашка",bless:"Благословение"}[event.kind];
  const card = ["card","scorpion_scout"].includes(event.kind) ? event : undefined;
  return logEntry(s,"li",message,{by:event.by,to:event.to,token:unit && {unit},card,
    removed:[event.removed,event.second_removed].filter(Boolean)});
}

function appendActivityToast(s,event) {
  const feed = el("recent-activity");
  const line = activityEntry(s,event);
  if (!line) return;
  feed.prepend(line);
  while (feed.children.length>4) feed.lastElementChild.remove();
  window.setTimeout(()=>{
    line.classList.add("activity-fading");
    window.setTimeout(()=>line.remove(),300);
  },5000);
}

function renderHistory(s) {
  const events = s.activity || [];
  const turns = s.history || [];
  el("history-empty").hidden = Boolean(events.length || turns.length);
  const log = el("activity-history");
  const rounds = el("round-history");
  log.replaceChildren();
  rounds.replaceChildren();
  for (const event of [...events].reverse()) {
    const line = activityEntry(s,event);
    if (line) log.append(line);
  }
  for (const h of [...turns].reverse()) {
    const entry = document.createElement("details");
    const title = document.createElement("summary");
    title.textContent = "Раскрытые приказы · раунд " + h.round;
    entry.append(title);
    for (const card of h.cards || []) entry.append(cardEvent(s,card));
    for (const o of h.orders) {
      const destination = s.board[o.to]?.name || "№" + (Number(o.to)+1);
      const message = s.players[o.by].clan + " · " + o.unit + " → " + destination +
        (o.power ? " · сила " + o.power : "") + (o.feint ? " · сброшен после раскрытия" : "");
      entry.append(logEntry(s,"div",message,{by:o.by,to:o.to,token:o}));
    }
    for (const result of h.results) {
      const province = s.board[result.province]?.name || "№" + (Number(result.province)+1);
      let message = province + " · " + (result.special || s.players[result.owner]?.clan || "свободна");
      if (result.battle) {
        const attacks = Object.entries(result.battle.attacks).map(([uid,power])=>s.players[uid].clan+" "+power);
        message += " · "+[...attacks,"защита "+result.battle.defense].join(", ");
        if (result.battle.lion_bluff) message += " · блеф Льва +"+result.battle.lion_bluff+" к защите";
        if (result.battle.crane_tiebreak) message += " · Журавль победил при ничьей";
        for (const defense of Object.values(result.battle.phoenix_defense || {})) {
          message += " · защита против Феникса " + defense;
        }
      }
      if (result.fortified) {
        message += " · удержана · +" + (result.defense_gain ?? 1) + " к защите" +
          (s.board[result.province]?.desert ? "" : " и +1 к чести");
      }
      entry.append(logEntry(s,"div",message,{by:result.owner,to:result.province}));
    }
    rounds.append(entry);
  }
}

function renderTurnIndicator(s) {
  const player = s.players[s.turn];
  const panel = el("turn-indicator");
  panel.hidden = s.phase!=="playing" || !player;
  if (panel.hidden) return;
  const stage = {goals:"Тайные цели",setup:"Расстановка",dragon_draw:"Добор жетонов",upkeep:"Перегруппировка",orders:"Приказы",
    scorpion_scout:"Скрытая разведка",unicorn_swap:"Смена позиций"};
  const own = s.turn===s.me;
  panel.classList.toggle("your-turn",own);
  const round = ["dragon_draw","upkeep","orders","scorpion_scout","unicorn_swap"].includes(s.stage) ? "Раунд "+s.round+"/5 · " : "";
  const remaining = s.remaining?.[s.turn];
  const detail = {
    goals:"Осталось выбрать цель",
    setup:(own ? "Нажмите на свободную провинцию. " : "")+"Осталось занять: "+remaining,
    dragon_draw:own ? "Нажмите на жетон, чтобы вернуть его в запас. Блеф остаётся в руке."
      : "Дракон выбирает жетон для возврата в запас",
    upkeep:own ? "Сыграйте карту региона или пропустите" : "Розыгрыш карты или пропуск",
    orders:"Действий осталось: "+remaining,
    scorpion_scout:own ? (s.scorpion_scout ? "Подтвердите просмотр фишки" : "Выберите закрытую фишку или пропустите")
      : "Скорпион может посмотреть одну фишку",
    unicorn_swap:own ? "Поменяйте два жетона или пропустите обмен" : "Единорог выбирает жетоны перед раскрытием",
  };
  for (const [id,label] of [["turn-stage",round+stage[s.stage]],["turn-player",own ? "Ваш ход" : "Ходит "+player.name],
    ["turn-detail",detail[s.stage]]]) {
    if (el(id).textContent!==label) el(id).textContent = label;
  }
}

function renderUnicornSwap(s) {
  const controls = el("unicorn-swap-controls");
  if (!s?.unicorn_swap_pairs?.length || roundReplay) {
    if (!controls.hidden && !scorpionTargeting) mapView?.showCardTargets(null,new Map());
    controls.hidden = true;
    firstSwapOrder = null;
    return;
  }
  controls.hidden = false;
  const pairs = s.unicorn_swap_pairs;
  if (!pairs.some(pair=>pair.includes(firstSwapOrder))) firstSwapOrder = null;
  const candidates = firstSwapOrder===null ? pairs.flat() : pairs.filter(pair=>pair.includes(firstSwapOrder))
    .map(pair=>pair.find(index=>index!==firstSwapOrder));
  const options = new Map([...new Set(candidates)].map(index=>{
    const order = s.orders[index];
    return [String(index),tokenLabel(order)+" · "+s.board[order.to].name];
  }));
  const pick = value=>{
    if (!options.has(value)) return;
    const index = Number(value);
    if (firstSwapOrder===null) {
      firstSwapOrder = index;
      renderUnicornSwap(s);
      el("unicorn-swap-reset").focus();
    } else {
      refresh("move",{unicorn_swap:[firstSwapOrder,index]});
    }
  };
  el("unicorn-swap-label").textContent = firstSwapOrder===null
    ? "Единорог · выберите первый жетон"
    : "Единорог · выберите второй жетон для обмена";
  el("unicorn-swap-reset").hidden = firstSwapOrder===null;
  const list = el("unicorn-swap-orders");
  const choose = el("unicorn-swap-pick");
  list.hidden = choose.hidden = Boolean(mapView);
  if (!mapView) {
    list.replaceChildren(...[...options].map(([id,label])=>new Option(label,id)));
    choose.onclick = ()=>pick(list.value);
  }
  mapView?.showCardTargets("card_order",options,pick,firstSwapOrder);
}

function resetUnicornSwap() {
  firstSwapOrder = null;
  renderUnicornSwap(current);
  mapView?.root.querySelector(".card-map-target")?.focus();
}

function cardEvent(s,card) {
  const name = s.players[card.by].clan;
  const message = name + " · карта «" + card.card + "»" +
    (card.region ? " · "+card.region : "") +
    (card.to ? " → "+s.board[card.to].name : "")+removedTokenText(s,card);
  return logEntry(s,"div",message,{by:card.by,to:card.to,card,
    removed:[card.removed,card.second_removed].filter(Boolean)});
}

function removedTokenText(s, event) {
  return [event.removed,event.second_removed].filter(Boolean).map(token=>
    ` · сброс клана «${s.players[token.by].clan}» · ${tokenLabel(token)}`).join("");
}

function help(text,parent=el("actions")) {
  const note = document.createElement("p");
  note.className="card-note";
  note.textContent=text;
  parent.append(note);
  return note;
}

function appendScreenTokens(content, title, tokens, clan, emptyMessage) {
  const heading = document.createElement("h3");
  heading.textContent = title;
  content.append(heading);
  if (!tokens.length) {
    help(emptyMessage,content);
    return;
  }
  const rack = document.createElement("ul");
  rack.className = "screen-token-rack";
  rack.style.setProperty("--token-color",clanColors.get(clan));
  for (const token of tokens) {
    const item = document.createElement("li");
    const label = token.unit==="Рубашка" ? "Закрытая фишка" : tokenLabel(token);
    const face = document.createElement("span");
    face.className = "screen-token";
    face.title = label;
    face.setAttribute("role","img");
    face.setAttribute("aria-label",label);
    face.append(...tokenFace(token));
    item.append(face);
    rack.append(item);
  }
  content.append(rack);
}

let guideClan;

function updateClanScreen(s) {
  const clan = guideClan;
  for (const button of el("guide-clan").children) {
    button.setAttribute("aria-pressed",String(button.dataset.clan===clan));
  }
  const [title,description] = s.clan_guide.abilities[clan];
  const content = el("screen-content");
  el("clan-heading").textContent = "Ширма клана «"+clan+"»";
  content.replaceChildren();
  help(title+". "+description,content);
  const extra = s.clan_guide.extra_tokens?.[clan];
  const upgrade = s.clan_guide.upgrades[clan];
  if (extra) {
    appendScreenTokens(content,"Особенность набора",extra.map(([unit,power])=>({unit,power})),clan);
    if (clan==="Лев" && extra.length===2) help("В наборе одно благословение силой 2.",content);
  } else if (upgrade) {
    const [unit,oldPower,newPower] = upgrade;
    appendScreenTokens(content,"Особенность набора",[{unit,power:newPower}],clan);
    help(`Один жетон «${unit}» имеет силу ${newPower} вместо ${oldPower}.`,content);
  }

  const seat = Object.keys(s.players).find(uid=>s.players[uid].clan===clan);
  const reserveCount = s.reserve_counts?.[seat];
  const reserve = reserveCount===undefined
    ? Object.entries(s.clan_guide.loadouts[clan]).flatMap(([unit,strengths])=>
      strengths.map(power=>({unit,power})))
    : seat===s.me ? s.reserve : Array.from({length:reserveCount},()=>({unit:"Рубашка"}));
  appendScreenTokens(content,"Запас",reserve,clan,"Запас пуст.");
  const discard = (s.discard_piles?.[seat] || []).flatMap(token=>Array(token.count).fill(token));
  appendScreenTokens(content,"Сброс",discard,clan,"Сброс пока пуст.");
  if (s.players[s.me]?.active && s.players[s.me].clan===clan) {
    const goal = s.campaign?.goals?.length===1 && s.campaign.goals[0];
    if (goal) help(`Тайная цель · ${goal.name} (+${goal.points}). ${goal.description}`,content);
    for (const order of s.campaign?.scouted || []) help(scoutResult(s,order),content);
    if (s.scorpion_scout) help(scoutResult(s,s.scorpion_scout.order),content);
    const spy = s.campaign?.spy;
    if (spy) help(`Рука игрока ${s.players[spy.by].name} после разведки · ${spy.tokens.map(tokenLabel).join(", ")}`,content);
    for (const card of s.campaign?.cards || []) {
      help(card.name+(card.region ? " · "+card.region : "")+" ×"+card.count+". "+card.description,content);
    }
  }
}

function showGuideSection(showClans) {
  el("rules-content").hidden = showClans;
  el("clans-content").hidden = !showClans;
  el("guide-rules").setAttribute("aria-pressed",String(!showClans));
  el("guide-clans").setAttribute("aria-pressed",String(showClans));
  if (showClans) updateClanScreen(current);
}

function openGuide(clan) {
  const picker = el("guide-clan");
  if (!picker.children.length) {
    for (const name of current.clans) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.clan = name;
      button.title = name;
      button.setAttribute("aria-label",name);
      button.style.setProperty("--clan-color",clanColors.get(name));
      const emblem = svg(button,"svg",{viewBox:"-35 -35 70 70","aria-hidden":"true"});
      svg(emblem,"path",{d:clanEmblems.get(name),"fill-rule":"evenodd"});
      button.onclick = () => {
        guideClan = name;
        updateClanScreen(current);
      };
      picker.append(button);
    }
  }
  guideClan = clan || guideClan || current.players[current.me]?.clan || current.clans[0];
  showGuideSection(Boolean(clan));
  el("clan-screen").showModal();
}

el("open-guide").onclick = () => openGuide();
el("guide-rules").onclick = () => showGuideSection(false);
el("guide-clans").onclick = () => showGuideSection(true);
el("open-settings").onclick = () => el("table-settings").showModal();
el("open-history").onclick = () => {
  renderHistory(current);
  el("history-dialog").showModal();
};

function scoutResult(s,order) {
  return `${order.via || "Разведка"} · ${s.players[order.by].clan}, ${order.unit}${order.power ? " "+order.power : ""} → ${s.board[order.to].name}`;
}

function setMapCrop(node,point,diameter) {
  node.style.backgroundSize = `${1536/diameter*100}% ${1024/diameter*100}%`;
  node.style.backgroundPosition = `${Math.max(0,Math.min(1,(point.x-diameter/2)/(1536-diameter)))*100}% ${Math.max(0,Math.min(1,(point.y-diameter/2)/(1024-diameter)))*100}%`;
}

function cardArtwork(card) {
  const picture = document.createElement("span");
  picture.className = "card-illustration";
  const artwork = {
    scout:"0 0", shugenja:"100% 0", first_player:"0 100%",
  };
  picture.style.backgroundPosition = card.region ? "100% 100%" : artwork[card.effect || card.id] || "100% 100%";
  if (card.region) {
    const capital = provinces.find(p=>p.capital && p.clan===card.region);
    if (capital) {
      const seal = document.createElement("span");
      seal.className = "card-clan-seal";
      setMapCrop(seal,capital,84);
      picture.append(seal);
    }
  }
  return picture;
}

function cardFace(card) {
  const face = document.createElement("span");
  face.className = "card-face";
  face.setAttribute("aria-hidden","true");
  if (card.region) face.style.setProperty("--card-accent",clanColors.get(card.region) || "#b8a47a");
  const title = document.createElement("strong");
  title.className = "card-name";
  title.textContent = card.name;
  face.append(cardArtwork(card),title);
  if (card.region) {
    const region = document.createElement("small");
    region.className = "card-region";
    region.textContent = card.region;
    face.append(region);
  }
  if (card.count>1) {
    const count = document.createElement("span");
    count.className = "card-count";
    count.textContent = "×"+card.count;
    face.append(count);
  }
  return face;
}

function animationDelay(ms) {
  return new Promise(resolve=>window.setTimeout(resolve,ms));
}

function animationMotion(node, keyframes, ms) {
  const duration = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : ms;
  return node.animate(keyframes,{duration,easing:"ease-in-out",fill:"both"}).finished;
}

function fromScreenPoint(point, scale) {
  const centerX = innerWidth/2, centerY = innerHeight/2;
  const x = Math.max(12,Math.min(innerWidth-12,point?.x ?? centerX));
  const y = Math.max(12,Math.min(innerHeight-12,point?.y ?? centerY));
  return `translate(${x-centerX}px,${y-centerY}px) scale(${scale})`;
}

function tokenSide(token, owner, className = "replay-token-side") {
  const side = document.createElement("span");
  side.className = className;
  if (token) {
    side.append(...tokenFace(token));
  } else {
    const emblem = svg(side,"svg",{viewBox:"-35 -35 70 70","aria-hidden":"true"});
    svg(emblem,"path",{d:clanEmblems.get(owner?.clan),"fill-rule":"evenodd"});
  }
  return side;
}

function screenCenter(node) {
  const rect = node?.getBoundingClientRect();
  return rect && {x:rect.x+rect.width/2,y:rect.y+rect.height/2};
}

function handSlot(id) {
  return [...el("hand-tokens").querySelectorAll(".hand-token")].find(item=>item.dataset.tokenId===id);
}

function playerPortrait(uid) {
  return [...el("players").children].find(row=>row.dataset.player===uid)?.querySelector(".player-avatar");
}

async function animateHand(s,tokens,returning=false) {
  const overlay = el("hand-animation");
  const hand = el("hand-tokens");
  const cards = el("hand-cards");
  hand.inert = cards.inert = true;
  overlay.hidden = false;
  try {
    for (const token of tokens) {
      if (current?.round!==s.round || current?.phase!=="playing") break;
      const piece = document.createElement("div");
      piece.className = "replay-token hand-animation-piece";
      piece.style.setProperty("--clan-color",clanColors.get(s.players[s.me].clan));
      piece.append(tokenSide(token,s.players[s.me]));
      overlay.replaceChildren(piece);
      const slot = screenCenter(handSlot(token.id));
      const reserve = screenCenter(playerPortrait(s.me));
      const center = {transform:"none",opacity:1};
      const nearSlot = {transform:fromScreenPoint(slot,.36),opacity:1};
      const nearReserve = {transform:fromScreenPoint(reserve,.25),opacity:0};
      await animationMotion(piece,[returning ? nearSlot : nearReserve,center],returning ? 340 : 220);
      await animationMotion(piece,[center,center],returning ? 240 : 130);
      await animationMotion(piece,[center,returning ? nearReserve : nearSlot],returning ? 400 : 260);
      dealingTokens.delete(token.id);
      handSlot(token.id)?.classList.remove("awaiting-deal");
    }
  } finally {
    hand.inert = cards.inert = false;
    overlay.replaceChildren();
    overlay.hidden = true;
    dealingTokens.clear();
    for (const item of hand.querySelectorAll(".awaiting-deal")) item.classList.remove("awaiting-deal");
  }
}

async function returnDragonToken(s,token) {
  if (returningDragonToken || current?.stage!=="dragon_draw") return;
  returningDragonToken = token.id;
  handSlot(token.id)?.classList.add("awaiting-deal");
  try {
    await animateHand(s,[token],true);
    await refresh("move",{dragon_return:token.id});
  } finally {
    returningDragonToken = null;
    handSlot(token.id)?.classList.remove("awaiting-deal");
  }
}

function updateLiftedOrder(target=liftedOrder) {
  if (target && target.round===current?.round) {
    return mapView?.orderOrigin(target.order, Boolean(liftedOrder));
  }
}

function queueScorpionScout(s,index) {
  const event = s.activity[index];
  const target = event.order_target;
  const secret = s.scorpion_scout?.event===index && event.by===s.me ? s.scorpion_scout.order : undefined;
  cardAnimations.push({event,index,secret,targetPlayer:s.players[target.by],
    origin:mapView?.orderOrigin(target)});
}

async function animateOrder({event,index,targetPlayer,secret,origin}, overlay) {
  const target = {round:event.round,order:event.order_target};
  const darkInspection = event.effect==="dark_inspect";
  const inspecting = event.effect==="scout" || darkInspection;
  const toReserve = event.effect==="first_player";
  const pending = pendingOrderRemovals.get(index);
  const revealed = inspecting || toReserve ? secret : event.removed;
  if (pending || event.round===current?.round) {
    await focusAction(mapView,pending?.point || mapView?.targetPoint(target.order),camera.manual ?? 0);
  }
  if (inspecting) liftedOrder = target;
  const start = (pending && mapView?.orderScreenPoint(pending.point)) || updateLiftedOrder(target) || origin;
  const piece = document.createElement("div");
  piece.className = "replay-token";
  piece.style.setProperty("--clan-color",clanColors.get(targetPlayer?.clan));
  const faces = document.createElement("div");
  faces.className = "replay-token-faces";
  faces.append(tokenSide(null,targetPlayer));
  if (revealed) {
    const front = tokenSide(revealed,targetPlayer);
    front.classList.add("replay-token-front");
    faces.append(front);
  }
  piece.append(faces);
  overlay.replaceChildren(piece);
  if (darkInspection || ["dark_finish","purge"].includes(event.effect)) {
    const notice = document.createElement("div");
    notice.className = "replay-confirm";
    const label = document.createElement("span");
    label.textContent = darkInspection ? "Тайный просмотр" : "Открытый сброс";
    notice.append(label);
    overlay.append(notice);
  }
  pending?.element.remove();
  pendingOrderRemovals.delete(index);
  try {
    await animationMotion(piece,[{transform:fromScreenPoint(start,.32)},{transform:"none"}],550);
    if (revealed) {
      await animationMotion(faces,[{transform:"rotateY(0deg)"},{transform:"rotateY(180deg)"}],430);
    }
    if (darkInspection) {
      await animationDelay(950);
      if (revealed) {
        await animationMotion(faces,[{transform:"rotateY(180deg)"},{transform:"rotateY(0deg)"}],320);
      }
    } else if (inspecting && secret) {
      const notice = document.createElement("div");
      notice.className = "replay-confirm";
      const label = document.createElement("span");
      label.textContent = tokenLabel(secret);
      const confirm = document.createElement("button");
      confirm.type = "button";
      confirm.textContent = "Посмотрел";
      notice.append(label,confirm);
      overlay.append(notice);
      await new Promise(resolve=>{ confirm.onclick=resolve; confirm.focus(); });
      notice.remove();
      if (event.kind==="card") request("/table",{action:"scout_seen",room,event:index}).catch(()=>{});
      await animationMotion(faces,[{transform:"rotateY(180deg)"},{transform:"rotateY(0deg)"}],400);
    } else if (inspecting) {
      const expires = performance.now()+15000;
      while (!current?.activity?.[index]?.seen && current?.round===event.round && performance.now()<expires) {
        await animationDelay(250);
      }
    } else {
      await animationDelay(1000);
    }
    const end = updateLiftedOrder(target) || start;
    if (toReserve && revealed) {
      await animationMotion(faces,[{transform:"rotateY(180deg)"},{transform:"rotateY(0deg)"}],270);
    }
    await animationMotion(piece,[{transform:"none",opacity:1},
      {transform:inspecting ? fromScreenPoint(end,.32) :
        toReserve ? fromScreenPoint(screenCenter(playerPortrait(target.order.by)),.26) :
          "translateY(45vh) scale(.5)",opacity:0}],500);
  } finally {
    liftedOrder = null;
    if (target.round===current?.round) mapView?.orderOrigin(target.order);
  }
  if (event.kind==="scorpion_scout" && secret) {
    await refresh("scout_seen",{event:index});
  }
}

async function animatePurge(replay,overlay) {
  const {event,index,player} = replay;
  const piece = document.createElement("div");
  piece.className = "replay-token hand-animation-piece";
  piece.style.setProperty("--clan-color",clanColors.get(player.clan));
  piece.append(tokenSide(event.hand_discard,player));
  const notice = document.createElement("div");
  notice.className = "replay-confirm";
  const label = document.createElement("span");
  label.textContent = "Сброс из руки";
  notice.append(label);
  overlay.replaceChildren(piece,notice);
  await animationMotion(piece,[{transform:fromScreenPoint(screenCenter(playerPortrait(event.by)),.28),opacity:0},
    {transform:"none",opacity:1}],400);
  await animationDelay(520);
  await animationMotion(piece,[{transform:"none",opacity:1},{transform:"translateY(45vh) scale(.5)",opacity:0}],400);
  for (const [position,target] of event.discard_targets.entries()) {
    await animateOrder({
      event:{...event,order_target:target,removed:position===0 ? event.removed : event.second_removed},
      index:`${index}:${position}`,
      targetPlayer:current.players[target.by],
    },overlay);
  }
}

async function showSpyHand(spy,overlay) {
  const owner = current.players[spy.by];
  const panel = document.createElement("section");
  panel.className = "spy-hand-replay";
  panel.setAttribute("aria-label","Тайные осведомители");
  const title = document.createElement("h2");
  title.textContent = "Рука игрока " + owner.name;
  const hand = document.createElement("div");
  hand.className = "spy-hand-tokens";
  for (const token of spy.tokens) {
    const piece = document.createElement("span");
    const label = document.createElement("span");
    label.textContent = tokenLabel(token);
    piece.style.setProperty("--clan-color",clanColors.get(owner.clan));
    piece.append(tokenSide(token,owner),label);
    hand.append(piece);
  }
  if (!spy.tokens.length) hand.textContent = "В руке нет фишек.";
  const next = document.createElement("button");
  next.type = "button";
  next.textContent = "Далее";
  panel.append(title,hand,next);
  const focused = document.activeElement;
  overlay.replaceChildren(panel);
  try {
    await new Promise(resolve=>{ next.onclick=resolve; next.focus(); });
  } finally {
    focused?.focus();
  }
}

async function animateCardProvinces(index,overlay,fearSteps) {
  const provinces = pendingCardProvinces.get(index);
  if (!provinces) return;
  const before = {}, after = {};
  for (const [id,change] of Object.entries(provinces)) {
    before[id] = change.before;
    after[id] = change.after;
  }
  const changes = provinceChanges({board:before},{board:after});
  const reveal = ({id})=>{
    delete provinces[id];
    mapView?.showProvince(id,after[id]);
  };
  overlay.replaceChildren();
  try {
    if (fearSteps?.length) {
      for (const step of fearSteps) {
        const view = mapView;
        if (!view) break;
        const {id,before,after} = step;
        await focusAction(view,view.provincePoint(id),camera.manual ?? 0,330);
        const control = step.kind==="control" ? "Жетон контроля снят" :
          before.special==="Мир" ? "Перемирие снято" :
          before.special ? "Снято · "+before.special : "Бонус снят";
        const clear = mapView?.playProvinceFeedback([{
          id,owner:before.owner,control,defense:after.defense-before.defense,honor:after.honor-before.honor,
        }],1.2);
        try {
          await animationDelay(520);
          provinces[id].before = after;
          mapView?.showProvince(id,after);
          await animationDelay(820);
        } finally {
          clear?.();
        }
      }
      return;
    }
    if (mapView) await showProvinceChanges(mapView,changes,camera.manual ?? 0,{reveal});
  } finally {
    for (const id of Object.keys(provinces)) reveal({id});
    pendingCardProvinces.delete(index);
  }
}

async function playCardAnimations() {
  if (playingCardAnimations || !cardAnimations.length) return;
  playingCardAnimations = true;
  const overlay = el("card-animation");
  let activeReplay;
  try {
    while (cardAnimations.length) {
      const replay = cardAnimations.shift();
      activeReplay = replay;
      const {event,player} = replay;
      if (event.kind==="scorpion_scout" || event.effect==="dark_finish") {
        if (roundReplay) await roundReplay.done;
        if (event.order_target) {
          overlay.hidden = false;
          await animateOrder(replay,overlay);
        }
        continue;
      }
      const card = document.createElement("article");
      card.className = "replay-card";
      const details = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = event.card;
      const playedBy = document.createElement("small");
      playedBy.textContent = player.name + (event.region ? " · "+event.region : "");
      const description = document.createElement("p");
      description.textContent = event.description;
      details.append(title,playedBy,description);
      card.append(cardFace({name:event.card,effect:event.effect,region:event.region,count:1}),details);
      overlay.replaceChildren(card);
      overlay.hidden = false;
      const source = [...el("players").children].find(row=>row.dataset.player===event.by)?.getBoundingClientRect();
      const point = source && {x:source.x+source.width/2,y:source.y+source.height/2};
      await animationMotion(card,[{transform:fromScreenPoint(point,.22),opacity:0},{transform:"none",opacity:1}],450);
      await waitToReadCard(details,10000);
      await animationMotion(card,[{opacity:1},{opacity:0}],180);
      if (roundReplay) await roundReplay.done;
      if (event.effect==="purge" && event.discard_targets) {
        await animatePurge(replay,overlay);
      } else if (replay.spy) {
        await showSpyHand(replay.spy,overlay);
      } else if (event.order_target) {
        await animateOrder(replay,overlay);
      } else if (pendingCardProvinces.has(replay.index)) {
        await animateCardProvinces(replay.index,overlay,event.fear_steps);
      } else if (replay.provinceChanges?.length) {
        overlay.replaceChildren();
        if (mapView) await showProvinceChanges(mapView,replay.provinceChanges,camera.manual ?? 0);
      } else if (event.to && event.round===current?.round) {
        await focusAction(mapView,mapView?.provincePoint(event.to),camera.manual ?? 0);
        const point = mapView?.orderOrigin({index:-1,to:event.to,from:""});
        if (point) {
          const highlight = document.createElement("span");
          highlight.className = "replay-province";
          highlight.style.left = point.x+"px";
          highlight.style.top = point.y+"px";
          overlay.replaceChildren(highlight);
          await animationMotion(highlight,[
            {transform:"translate(-50%,-50%) scale(.6)",opacity:1},
            {transform:"translate(-50%,-50%) scale(1.35)",opacity:0},
          ],800);
        }
      }
      if (event.effect==="dark_favors") {
        for (const [position,target] of (event.inspected_targets || []).entries()) {
          await animateOrder({
            event:{...event,effect:"dark_inspect",order_target:target},
            targetPlayer:current.players[target.by],
            secret:replay.secret?.[position],
          },overlay);
        }
      }
      if (event.by===current?.me && event.effect==="dark_favors" && current.turn===current.me) {
        const next = current.campaign.cards.find(item=>item.id==="dark_finish");
        if (next && !regionalTargeting) startRegionalTargeting(next);
      }
      replay.finishBeforeRound?.();
    }
  } finally {
    activeReplay?.finishBeforeRound?.();
    overlay.replaceChildren();
    overlay.hidden = true;
    playingCardAnimations = false;
  }
}

function renderGoalDialog(s) {
  const dialog = el("goal-dialog");
  if (s.phase!=="playing" || s.stage!=="goals" || s.me!==s.turn || !s.campaign?.goals?.length) {
    if (dialog.open) dialog.close();
    return;
  }
  const options = el("goal-options");
  options.replaceChildren();
  for (const goal of s.campaign.goals) {
    help(`${goal.name} · +${goal.points}. ${goal.description}`,options);
    button("Выбрать «"+goal.name+"»","move",{goal:goal.id},options);
  }
  if (!dialog.open) dialog.showModal();
}

function cardPlay(s, card) {
  if (card.wizard) {
    const phase = card.stage==="upkeep" ? "в перегруппировке" : "при размещении жетонов";
    const reason = s.phase!=="playing" || s.stage!==card.stage || s.me!==s.turn || !s.players[s.me]?.active
      ? `Карту можно использовать в свой ход ${phase}.`
      : !card.playable ? "Сначала завершите розыгрыш карты пустыни." : "";
    return {reason};
  }
  const effect = card.effect || card.id;
  const swap = ["supply","first_player"].includes(effect);
  const temporaryDefense = effect==="ward";
  const province = temporaryDefense || ["fortify","honor"].includes(effect);
  let field;
  let options = [];
  if (effect==="scout" || effect==="shugenja") {
    field = "card_order";
    options=s.campaign.scout_options.map(order=>
      [String(order.index),s.players[order.by].clan+" → "+s.board[order.to].name]);
  } else if (swap) {
    field = "token";
    options=(s.hand || []).filter(t=>t.id!=="blank").map(t=>[t.id,tokenLabel(t)]);
  } else if (province) {
    field = "card_target";
    options=Object.entries(s.board).filter(([id,p])=>p.owner===s.me && !p.special &&
      (!temporaryDefense || !s.campaign.wards[id]) && (effect!=="honor" || p.honor>0)).map(([id,p])=>[id,p.name]);
  }
  const reason = s.phase!=="playing" || s.stage!=="orders" || s.me!==s.turn || !s.players[s.me]?.active
    ? "Карту можно использовать в свой ход при размещении жетонов."
    : s.campaign?.pending_card ? "Сначала завершите розыгрыш карты пустыни."
    : !card.playable ? "Карта пока недоступна." : field && !options.length ? "Сейчас для карты нет подходящей цели." : "";
  return {card,field,options,reason};
}

const cardTargetPrompts = {
  card_target:"Выберите провинцию на карте",
  card_order:"Выберите чужую фишку на карте",
  token:"Выберите жетон в руке",
};

function showCardTargeting(s, cardId=cardTargeting?.card.id) {
  const card = s.campaign?.cards?.find(item=>item.id===cardId);
  const play = card && cardPlay(s,card);
  cardTargeting = play?.field && !play.reason ? play : null;
  const prompt = cardTargeting && `${card.name}. ${cardTargetPrompts[cardTargeting.field]}.`;
  const field = cardTargeting?.field;
  const options = cardTargeting?.options || [];
  const tiles = field==="token" ? options.flatMap(([id,label])=>{
    const token = s.hand?.find(item=>item.id===id);
    return token ? [{id,label,owner:s.players[s.me],token}] : [];
  }) : [];
  const list = field==="card_order" && !mapView ? options : [];
  renderCardTargets(field,options,prompt,playCardOnTarget,list,tiles);
}

function renderCardTargets(field, options=[], prompt, pick, listOptions=[], tiles=[]) {
  el("card-targeting").hidden = !prompt;
  el("card-target-prompt").textContent = prompt || "";
  if (prompt) document.body.dataset.cardTarget = field || "list";
  else delete document.body.dataset.cardTarget;
  const list = el("card-step-options");
  const choose = el("card-step-pick");
  const tilePanel = el("card-step-tiles");
  tilePanel.hidden = !tiles.length;
  tilePanel.replaceChildren(...tiles.map(({id,label,owner,token})=>{
    const item = document.createElement("button");
    const caption = document.createElement("span");
    item.type = "button";
    item.style.setProperty("--token-color",clanColors.get(owner.clan));
    caption.textContent = label;
    item.append(tokenSide(token,owner,"card-target-token"),caption);
    item.onclick = ()=>pick(id);
    return item;
  }));
  list.hidden = choose.hidden = !listOptions.length;
  if (listOptions.length) {
    const selected = list.value;
    list.replaceChildren(...listOptions.map(([id,label])=>new Option(label,id)));
    if (listOptions.some(([id])=>id===selected)) list.value = selected;
    choose.onclick = ()=>pick(list.value);
  }
  const targets = new Map(options);
  mapView?.showCardTargets(field,targets,pick);
  for (const token of el("hand-tokens").querySelectorAll(".hand-token")) {
    const eligible = field==="token" && targets.has(token.dataset.tokenId);
    token.classList.toggle("hand-card-target",eligible);
    token.inert = field==="token" && !eligible;
    token.disabled = eligible ? false : token.dataset.disabled==="true";
  }
}

function renderScorpionScout(s) {
  const controls = el("cancel-card-target");
  const available = s?.phase==="playing" && s.stage==="scorpion_scout" && s.turn===s.me && !roundReplay;
  if (!available) {
    if (scorpionTargeting) {
      renderCardTargets();
      controls.textContent = "Отменить выбор";
      controls.title = "Отменить выбор (Esc)";
      controls.setAttribute("aria-keyshortcuts","Escape");
      scorpionTargeting = false;
    }
    return;
  }
  scorpionTargeting = true;
  if (s.scorpion_scout) {
    controls.textContent = "Посмотреть";
    controls.title = "Посмотреть выбранную фишку";
    controls.removeAttribute("aria-keyshortcuts");
    renderCardTargets(undefined,[],"Скорпион · скрытая разведка");
    return;
  }
  controls.textContent = "Пропустить";
  controls.title = "Пропустить разведку (Esc)";
  controls.setAttribute("aria-keyshortcuts","Escape");
  const options = s.scorpion_scout_options.map(index=>{
    const order = s.orders[index];
    return [String(index),`${s.players[order.by].clan} · ${s.board[order.to].name} · №${index+1}`];
  });
  renderCardTargets("card_order",options,"Скорпион · выберите закрытую фишку",
    value=>refresh("move",{scorpion_order:Number(value)}),mapView ? [] : options);
}

function stopCardTargeting() {
  const id = (regionalTargeting || cardTargeting)?.card.id;
  regionalTargeting = null;
  showCardTargeting(current,null);
  [...el("hand-cards").children].find(item=>item.dataset.cardId===id)?.focus();
}

function validRegionalTurn(wizard, state) {
  return state.phase==="playing" && state.me===state.turn &&
    state.round===wizard.request.step[0] && state.stage===wizard.request.step[1] &&
    state.remaining[state.me]===wizard.request.step[2] &&
    (state.orders_revision ?? 0)===wizard.request.orders_revision;
}

function showRegionalTargeting() {
  const wizard = regionalTargeting;
  const step = wizard.step;
  const field = {province:"card_target",order:"card_order",hand:"token",placement:"card_placement"}[step?.kind];
  const options = step?.options || [];
  const tileOptions = field==="card_order" && !step?.show_inspected_orders ? [] : options;
  const tiles = tileOptions.flatMap(([id,label])=>{
    const piece = step.pieces?.[id];
    const owner = current.players[step.kind==="player" ? id : piece?.by];
    return owner ? [{id,label,owner,token:piece?.unit ? piece : undefined}] : [];
  });
  const choices = !field || !mapView ? options :
    options.filter(([id])=>id==="-" || id.startsWith("recovered:"));
  const tileIds = new Set(tiles.map(tile=>tile.id));
  const list = choices.filter(([id])=>!tileIds.has(id));
  const message = wizard.error || (wizard.loading ? "Загрузка целей…" :
    step?.prompt + (options.length ? "" : " · Нет доступных целей"));
  renderCardTargets(field,options,`${wizard.card.name} · ${message}`,pickRegionalTarget,list,tiles);
}

async function loadRegionalStep(wizard) {
  wizard.loading = true;
  showRegionalTargeting();
  try {
    const {step} = await request("/table",{...wizard.request,selections:wizard.selections});
    if (regionalTargeting!==wizard) return;
    if (!validRegionalTurn(wizard,current)) {
      stopCardTargeting();
      return;
    }
    if (step) {
      wizard.step = step;
    } else {
      const {card,step:turn,orders_revision} = wizard.request;
      stopCardTargeting();
      await refresh("move",{card,step:turn,orders_revision,selections:wizard.selections});
    }
  } catch (error) {
    wizard.step = null;
    wizard.error = error.message;
  } finally {
    wizard.loading = false;
    if (regionalTargeting===wizard) showRegionalTargeting();
  }
}

function startRegionalTargeting(card) {
  cancelTokenDrag?.();
  regionalTargeting = {card,selections:[],request:tableRequest("card_options",{card:card.id})};
  loadRegionalStep(regionalTargeting);
  el("cancel-card-target").focus();
}

function pickRegionalTarget(value) {
  const wizard = regionalTargeting;
  if (!wizard || wizard.loading || !wizard.step?.options.some(([id])=>id===value)) return;
  if (busy && (inFlight!=="view" || queuedAction)) return;
  wizard.selections.push(value);
  wizard.step = null;
  loadRegionalStep(wizard);
}

function playCardOnTarget(value) {
  if (!cardTargeting || !cardTargeting.options.some(([id])=>id===value)) return;
  if (busy && (inFlight!=="view" || queuedAction)) return;
  const {card,field} = cardTargeting;
  showCardTargeting(current,null);
  refresh("move",{card:card.id,[field]:field==="card_order" ? Number(value) : value});
}

function updateCardDialog(s) {
  const dialog = el("card-dialog");
  const card = s.campaign?.cards?.find(item=>item.id===activeCard);
  if (!card || !s.players[s.me]?.active) {
    dialog.close();
    return;
  }
  el("card-title").textContent = card.name;
  el("card-preview").replaceChildren(cardFace({...card,count:1}));
  el("card-description").textContent = card.description;
  const target = el("card-target");
  const submit = el("use-card");
  const {field,options,reason} = cardPlay(s,card);
  const useList = field && !mapView && options.length;
  el("card-target-field").hidden = !useList;
  if (useList) {
    el("card-target-label").textContent = cardTargetPrompts[field];
    target.replaceChildren(...options.map(([id,label])=>new Option(label,id)));
  }
  el("card-status").textContent = reason;
  submit.disabled = Boolean(reason);
  submit.onclick = () => {
    if (busy && (inFlight!=="view" || queuedAction)) return;
    if (card.wizard) {
      dialog.close();
      startRegionalTargeting(card);
      return;
    }
    if (field && mapView) {
      cancelTokenDrag?.();
      dialog.close();
      showCardTargeting(current,card.id);
      el("cancel-card-target").focus();
      return;
    }
    const extra = {card:card.id};
    if (field) extra[field] = field==="card_order" ? Number(target.value) : target.value;
    submit.disabled = true;
    refresh("move",extra);
  };
}

function tokenLabel(token) {
  return token.unit+(token.power ? " · "+token.power : "");
}

function enableTokenDrag(control,token,view) {
  const discard = el("discard-target");
  let start;
  let ghost;
  const place = async spot=>{
    const body = tableRequest("move",{
      token:token.id,to:spot.to,placement:spot.placement,bless_order:spot.bless_order,as_bluff:spot.bluff,
    });
    if (spot.bluff && !await confirmAction("Поставить жетон для блефа?",
      "Противники увидят закрытый приказ. При раскрытии жетон уйдёт с поля до сражений.", "Поставить")) return;
    refresh("move",undefined,body);
  };
  const clear = () => {
    start = undefined;
    if (!ghost) return;
    ghost.remove();
    ghost = undefined;
    control.classList.remove("token-dragging");
    discard.hidden = true;
    discard.classList.remove("discard-active");
    view.showDropTargets(null);
    syncOrderPreview?.();
    cancelTokenDrag = undefined;
  };
  control.onpointerdown = event=>{
    if (cardTargeting || regionalTargeting || !event.isPrimary || event.button!==0) return;
    if (mapCamera?.stopFlight()) camera.manual = (camera.manual ?? 0)+1;
    cancelTokenDrag?.();
    start = {x:event.clientX,y:event.clientY};
    control.setPointerCapture(event.pointerId);
  };
  control.onpointermove = event=>{
    if (!event.isPrimary || !start) return;
    if (!ghost && Math.hypot(event.clientX-start.x,event.clientY-start.y)<5) return;
    if (!ghost) {
      ghost = document.createElement("span");
      ghost.className = "token-ghost";
      ghost.style.setProperty("--token-color",control.style.getPropertyValue("--token-color"));
      ghost.append(...tokenFace(token));
      document.body.append(ghost);
      control.classList.add("token-dragging");
      discard.hidden = false;
      view.showDropTargets(token);
      cancelTokenDrag = clear;
    }
    ghost.style.transform = `translate(${event.clientX}px,${event.clientY}px) translate(-50%,-50%)`;
    discard.classList.toggle("discard-active",!discard.hidden && document.elementFromPoint(event.clientX,event.clientY)===discard);
    view.dropAt(event.clientX,event.clientY,token);
  };
  control.onpointerup = event=>{
    if (!event.isPrimary || !start) return;
    const releasedInDiscard = ghost && !discard.hidden && document.elementFromPoint(event.clientX,event.clientY)===discard;
    const moved = Boolean(ghost);
    const spot = ghost && !releasedInDiscard && view.dropAt(event.clientX,event.clientY,token);
    clear();
    if (releasedInDiscard) {
      refresh("move",{token:token.id,discard:true});
      return;
    }
    if (!spot) {
      if (moved) el("hand-status").textContent = "Жетон остался в руке.";
      return;
    }
    place(spot);
  };
  control.onpointercancel = control.onlostpointercapture = clear;
  control.onclick = event=>{
    if (event.detail!==0) return;
    cancelTokenDrag?.();
    const finish = ()=>{
      view.showDropTargets(null);
      syncOrderPreview?.();
      cancelTokenDrag = undefined;
      control.focus();
    };
    const first = view.showDropTargets(token,{place:spot=>{finish();place(spot);},cancel:finish});
    if (!first) return;
    cancelTokenDrag = finish;
    first.focus();
  };
}

function renderHand(s) {
  const visible = s.phase==="playing" && s.players[s.me]?.active && Boolean(s.campaign || s.hand);
  el("game-hand").hidden = !visible;
  if (!visible) return;
  const cardInteractors = (s.campaign?.cards || []).map(card=>{
    const item = document.createElement("button");
    item.type = "button";
    item.className = "hand-card";
    item.dataset.cardId = card.id;
    const label = card.name+(card.region ? " · "+card.region : "")+(card.count>1 ? " ×"+card.count : "");
    item.setAttribute("aria-label",label);
    item.title = label;
    item.append(cardFace(card));
    item.setAttribute("aria-haspopup","dialog");
    item.onclick = ()=>{
      activeCard = card.id;
      updateCardDialog(current);
      el("card-dialog").showModal();
    };
    return item;
  });
  const canAct = s.turn===s.me && s.stage==="orders" && !s.campaign?.pending_card;
  const returningToken = s.turn===s.me && s.stage==="dragon_draw";
  const hand = s.stage==="setup" ? [] : s.hand || [];
  const deal = document.documentElement.dataset.demoDeal!=="off" &&
    !roundReplay && dealtRound!==s.round && hand.length>0 &&
    ["dragon_draw","upkeep","orders"].includes(s.stage);
  if (deal) {
    dealtRound = s.round;
    for (const token of hand) dealingTokens.add(token.id);
  }
  const tokenInteractors = hand.map(token=>{
    const item = document.createElement("button");
    item.type = "button";
    item.className = "hand-token";
    item.dataset.tokenId = token.id;
    item.setAttribute("aria-label",tokenLabel(token));
    item.title = tokenLabel(token);
    item.append(...tokenFace(token));
    item.style.setProperty("--token-color",clanColors.get(s.players[s.me].clan));
    const bluffBlocked = token.id==="blank" && s.campaign?.bluff_blocked;
    item.disabled = returningToken ? token.unit==="Блеф" : !canAct || Boolean(bluffBlocked);
    item.dataset.disabled = String(item.disabled);
    if (bluffBlocked) item.title = "В этом раунде соперник запретил ваш жетон блефа.";
    item.classList.toggle("awaiting-deal",dealingTokens.has(token.id) || returningDragonToken===token.id);
    item.onclick = returningToken ? ()=>returnDragonToken(s,token) : ()=>selectOrderToken?.(token.id);
    if (canAct && mapView) enableTokenDrag(item,token,mapView);
    return item;
  });
  if (s.stage==="orders" && canAct && mapView && s.ronin?.includes(s.me)) {
    const skip = document.createElement("button");
    skip.type = "button";
    skip.textContent = "Пропустить";
    skip.onclick = ()=>refresh("move",{unit:"Пропуск"});
    tokenInteractors.push(skip);
  }
  el("hand-cards").replaceChildren(...cardInteractors);
  el("hand-tokens").replaceChildren(...tokenInteractors);
  el("token-table").hidden = !tokenInteractors.length;
  if (deal) animateHand(s,hand).catch(error=>{ el("error").textContent=error.message; });
}

function canClaimProvince(s,id) {
  const province = s?.board[id];
  return s?.phase==="playing" && s.stage==="setup" && s.turn===s.me &&
    s.players[s.me]?.active && province && !province.owner && !province.desert;
}

function renderLegacyBoard(s,panel) {
  const grid = document.createElement("div");
  grid.className = "grid";
  for (const [id,p] of Object.entries(s.board)) {
    const available = canClaimProvince(s,id);
    const tile = document.createElement(available ? "button" : "div");
    if (available) {
      tile.type = "button";
      tile.onclick = ()=>refresh("move",{to:id});
    }
    tile.style.gridColumn = String(Number(id)%4+1);
    tile.style.gridRow = String(Math.floor(Number(id)/4)+1);
    const name = (Number(id)+1) + " · " + p.region;
    const orders = s.orders.filter(o => o.to === id);
    tile.textContent = [name, p.capital ? "Столица" : "", p.coast ? "Берег" : "",
      p.special || s.players[p.owner]?.clan || "Свободна", `Честь ${p.honor} · защита ${p.defense}`,
      ...orders.map(o => s.players[o.by].clan + " · " + (o.unit || "закрытый приказ") + (o.from ? " ← " + (o.from === "sea" ? "море" : Number(o.from)+1) : ""))].filter(Boolean).join("\n");
    grid.append(tile);
  }
  panel.append(grid);
}

function renderTurn(s,provinces) {
  const ronin = s.ronin?.includes(s.me);
  let placement;
  let blessing;
  let submit;
  const hint = help("");
  hint.setAttribute("role","status");
  const refreshPreview = (preferEffective = false) => {
    const to = choices.to;
    if (!to) {
      if (submit) submit.disabled=!to;
      return;
    }
    const token = s.hand?.find(entry=>entry.id===choices.token);
    const unit = s.hand ? token?.unit : choices.unit;
    const skipping = choices.token==="skip" || unit==="Пропуск";
    const blessingSelected = unit==="Благословение";
    const cannotUse = ronin && ["Погром","Дипломатия"].includes(unit);
    const slots = s.placements?.[to] || {};
    placement.parentElement.hidden = skipping || blessingSelected || cannotUse;
    blessing.parentElement.hidden = !blessingSelected;
    if (blessingSelected) {
      fillSelect(blessing,"bless_order",s.orders.flatMap((order,index)=>
        order.to===to && order.by===s.me && ["Армия","Флот","Синоби"].includes(order.unit) && !order.feint && !order.faceup
        ? [[String(index),`${order.unit} ${order.power} · №${index+1}`]] : []));
    } else if (!placement.parentElement.hidden) {
      const options = Object.keys(slots).map(id=>{
        const label = id==="center" ? "Центр провинции" : id==="sea" ? "Прибрежная граница" :
          "Граница со стороны «"+(s.board[id].name || "№"+(Number(id)+1))+"»";
        const effective = slots[id].includes(unit);
        return {id,effective,label:unit==="Блеф" || effective ? label : label+" · для блефа"};
      });
      options.sort((a,b)=>Number(b.effective)-Number(a.effective));
      if (preferEffective) choices.placement = options[0]?.id;
      fillSelect(placement,"placement",options.map(({id,label})=>[id,label]));
    }
    const selected = slots[choices.placement];
    let reason = "";
    if (cannotUse) reason = "Ронину этот жетон недоступен.";
    else if (blessingSelected && !choices.bless_order) reason = "В этой провинции нет вашего приказа, который можно благословить.";
    else if (!skipping && !blessingSelected && !selected) reason = "Здесь нет подходящего места для жетона.";
    const canPlace = Boolean(unit && !reason && !blessingSelected && !skipping);
    const bluff = canPlace && !selected.includes(unit);
    hint.textContent = reason || (bluff ? "Жетон здесь не сработает. Вы можете поставить его только для блефа." : "");
    hint.hidden = !hint.textContent;
    hint.classList.toggle("unavailable",Boolean(reason || bluff));
    submit.disabled = !(skipping || Boolean(unit && !reason));
    submit.textContent = skipping ? "Пропустить ход" : bluff ? "Поставить для блефа" : "Подтвердить приказ";
    submit.onclick = () => refresh("move",{as_bluff:bluff});
  };
  const choicesOnMap = provinces.filter(([id]) => !s.board[id].special);
  select("to","Целевая провинция",choicesOnMap,()=>refreshPreview(true));
  if (s.hand) {
    const tokens=s.hand.map(t=>[t.id,t.unit+(t.power?" · "+t.power:"")]);
    if (ronin) tokens.push(["skip","Пропустить оставшиеся ходы"]);
    const input = select("token","Жетон из руки",tokens,()=>refreshPreview(true));
    selectOrderToken = id=>{
      input.value = id;
      input.onchange();
    };
  } else {
    select("unit","Жетон из вашей руки",(ronin?[...s.units,"Пропуск"]:s.units).map(u=>[u,u]),()=>refreshPreview(true));
    select("power","Сила боевого жетона",Array.from("123456",n=>[n,n]));
  }
  placement=select("placement","Куда положить жетон",[],refreshPreview);
  blessing=select("bless_order","Какой приказ усилить",[],refreshPreview);
  submit=button("Подтвердить приказ","move");
  if (s.hand) button("Сбросить жетон","move",{discard:true});
  syncOrderPreview = refreshPreview;
  refreshPreview();
}

async function request(path, body) {
  const options = body === undefined ? {} :
    {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)};
  const response = await fetch(path, {...options, signal:AbortSignal.timeout(10000)});
  if (!response.ok) {
    const error = new Error((await response.json().catch(() => ({}))).error || "Не удалось подключиться.");
    error.status = response.status;
    throw error;
  }
  return response.json();
}

function confirmAction(title,detail,label,tone="") {
  const dialog = el("confirm-action");
  if (dialog.open) return Promise.resolve(false);
  el("confirm-title").textContent = title;
  el("confirm-detail").textContent = detail;
  dialog.querySelector(".confirm-accept").textContent = label;
  dialog.dataset.tone = tone;
  dialog.returnValue = "";
  return new Promise(resolve=>{
    dialog.addEventListener("close",()=>resolve(dialog.returnValue==="accept"),{once:true});
    dialog.showModal();
  });
}

function button(label, action, extra, parent=el("actions")) {
  const node = document.createElement("button");
  node.textContent = label;
  node.onclick = async () => {
    if (action === "create") {
      createRoom(node);
      return;
    }
    if (action==="leave") {
      const phase = current.phase;
      const playing = phase==="playing";
      const accepted = await confirmAction(playing ? "Выйти из партии?" : "Освободить место за столом?",
        playing ? "Ваше место будет освобождено до конца игры." : "Вы сможете выбрать свободный клан или наблюдать за столом.",
        playing ? "Выйти из партии" : "Освободить место",playing ? "danger" : "");
      if (!accepted || current.phase!==phase) return;
    }
    refresh(action,extra);
  };
  parent.append(node);
  return node;
}

function tableRequest(action, extra) {
  const step = current?.remaining && [current.round,current.stage,current.remaining[current.me]];
  const unit = current?.hand ? choices.token==="skip" ? "Пропуск" : undefined : choices.unit;
  const blessing = current?.hand?.find(t=>t.id===choices.token)?.unit==="Благословение" || unit==="Благословение";
  const blessOrder = blessing && choices.bless_order ? Number(choices.bless_order) : undefined;
  return {...choices, unit, power:Number(choices.power), bless_order:blessOrder,
    orders_revision:current?.orders_revision ?? 0, action, room, step, ...extra};
}

function playerAvatar(player) {
  const avatar = document.createElement("span");
  avatar.className = "player-avatar";
  avatar.setAttribute("aria-hidden","true");
  avatar.textContent = playerInitial(player.name);
  if (player.clan) avatar.style.setProperty("--clan-color",clanColors.get(player.clan));
  if (player.avatar) {
    const photo = document.createElement("img");
    photo.alt = "";
    photo.referrerPolicy = "no-referrer";
    photo.addEventListener("error",()=>photo.remove(),{once:true});
    photo.src = player.avatar;
    avatar.append(photo);
  }
  return avatar;
}

function renderSeating(s,active) {
  const occupied = new Map(Object.entries(s.players).filter(([,player])=>player.active)
    .map(([id,player])=>[player.clan,{...player,id}]));
  const canJoin = active.length < 5 || s.players[s.me]?.active;
  const seats = s.clans.map(clan=>{
    const player = occupied.get(clan);
    const own = player?.id===s.me;
    const seat = document.createElement("li");
    const claim = document.createElement("button");
    claim.type = "button";
    claim.className = "clan-seat";
    claim.style.setProperty("--clan-color",clanColors.get(clan));
    claim.disabled = Boolean(player || !canJoin);
    claim.classList.toggle("own-seat",own);
    claim.setAttribute("aria-label",player ? `${clan} · ${player.name}` : `Выбрать клан ${clan}`);
    const emblem = svg(claim,"svg",{viewBox:"-35 -35 70 70","aria-hidden":"true"});
    svg(emblem,"path",{d:clanEmblems.get(clan),"fill-rule":"evenodd"});
    const name = document.createElement("span");
    name.textContent = clan;
    claim.append(name);
    claim.onclick = ()=>refresh("join",{clan});
    seat.append(claim);
    if (player) {
      const owner = document.createElement("span");
      owner.className = "seat-owner";
      owner.append(playerAvatar(player),player.name+(own ? " · вы" : ""));
      seat.append(owner);
    }
    return seat;
  });
  el("clan-seats").replaceChildren(...seats);
  const spectators = Object.entries(s.spectators || {}).map(([id,player])=>{
    const row = document.createElement("li");
    row.append(playerAvatar(player),player.name+(id===s.me ? " · вы" : ""));
    return row;
  });
  el("spectators").replaceChildren(...spectators);
  el("spectators-empty").hidden = Boolean(spectators.length);
}

function renderPlayers(s) {
  const rows = Object.entries(s.players).map(([id,p])=>({
    id,name:p.name, avatar:p.avatar, clan:p.clan, own:id===s.me, turn:s.phase==="playing" && id===s.turn,
    first:s.phase==="playing" && ["upkeep","orders"].includes(s.stage) && id===s.first,
    hand:s.phase==="playing" && s.campaign?.public_hands?.[id],
    status:p.active ? s.now-p.seen>15 ? "Нет связи" : "На связи" : "Покинул партию",
  }));
  const key = JSON.stringify(rows);
  if (key===playerListKey) return;
  playerListKey = key;
  const items = rows.map(player=>{
    const row = document.createElement("li");
    row.dataset.player = player.id;
    if (player.turn) row.setAttribute("aria-current","true");
    const portrait = document.createElement("span");
    portrait.className = "player-portrait";
    portrait.append(playerAvatar(player));
    if (player.first) {
      const initiative = document.createElement("span");
      initiative.className = "first-player-badge";
      initiative.setAttribute("role","img");
      initiative.setAttribute("aria-label","Первый игрок раунда");
      initiative.title = "Первый игрок раунда";
      initiative.textContent = "1";
      portrait.append(initiative);
    }
    const info = document.createElement("div");
    info.className = "player-info";
    const name = document.createElement("strong");
    name.textContent = player.name + (player.own ? " · вы" : "");
    const clan = document.createElement("button");
    clan.type = "button";
    clan.className = "player-clan";
    clan.setAttribute("aria-haspopup","dialog");
    clan.setAttribute("aria-label","Открыть ширму клана "+player.clan);
    clan.title = player.clan+" · открыть ширму";
    clan.style.setProperty("--clan-color",clanColors.get(player.clan));
    const emblem = svg(clan,"svg",{viewBox:"-35 -35 70 70","aria-hidden":"true"});
    svg(emblem,"path",{d:clanEmblems.get(player.clan), "fill-rule":"evenodd"});
    clan.onclick = () => openGuide(player.clan);
    const clanName = document.createElement("small");
    clanName.className = "player-clan-name";
    clanName.textContent = player.clan;
    info.append(name,clanName);
    if (player.hand) {
      const {scout,shugenja,regions} = player.hand;
      const cards = [["Разведка",scout],["Сюгэндзю",shugenja],
        ...Object.entries(regions).map(([region,count])=>["Карта · "+region,count])];
      const summary = document.createElement("small");
      summary.className = "player-cards";
      for (const [label,count] of cards) {
        if (!count) continue;
        const card = document.createElement("span");
        card.textContent = label+" ×"+count;
        summary.append(card);
      }
      if (summary.childElementCount) info.append(summary);
    }
    if (player.status!=="На связи") {
      const status = document.createElement("small");
      status.textContent = player.status;
      info.append(status);
    }
    row.append(portrait,info,clan);
    return row;
  });
  el("players").replaceChildren(...items);
}

async function refresh(action = "view", extra, body = tableRequest(action,extra)) {
  if (busy) {
    if (action!=="view" && inFlight==="view" && !queuedAction) queuedAction={action,body};
    return;
  }
  busy = true;
  inFlight = action;
  const playedCard = body.card && current?.campaign?.cards?.find(card=>card.id===body.card);
  try {
    const s = await request("/table",body);
    const previous = current;
    if (disconnected) el("error").textContent = "";
    disconnected = false;
    current = s;
    const seated = s.players[s.me]?.active;
    const active = Object.values(s.players).filter(p => p.active);
    const phases = {waiting:"Набор игроков", playing:"Стол закрыт для новых игроков", finished:"Стол завершён"};
    const status = phases[s.phase] + " · " + (seated ? "Вы за столом" : "Вы наблюдаете");
    if (el("status").textContent!==status) el("status").textContent = status;
    renderTurnIndicator(s);
    const waiting = s.phase==="waiting";
    el("room-seating").hidden = !waiting;
    el("players").hidden = waiting;
    if (!waiting) renderPlayers(s);
    const events = updateRecentActivity(s);
    const {now,players,...game} = s;
    const nextKey = JSON.stringify([game,Object.entries(players).map(([id,{seen,...player}])=>[id,player])]);
    if (nextKey===renderKey && action==="view") return;
    renderKey = nextKey;
    if (s.phase==="finished" && !el("final-scoring").hidden) return;
    cancelTokenDrag?.();
    if (el("clan-screen").open && !el("clans-content").hidden) updateClanScreen(s);
    el("actions").replaceChildren();
    if (waiting) renderSeating(s,active);
    if (!roundReplay && !pendingRoundReplay) {
      const settled = s.history?.length>(previous?.history?.length ?? 0) && previous ? s.history.at(-1) : null;
      const before = settled?.orders.length ? previous.board :
        Object.fromEntries(provinceChanges(previous,s,settled).map(({id})=>[id,previous.board[id]]));
      renderBoard(s,before);
      updateLiftedOrder();
      playTableFeedback(previous,s,events,settled).catch(error=>{ el("error").textContent=error.message; });
    }
    renderHand(s);
    if (cardTargeting) showCardTargeting(s);
    if (regionalTargeting) {
      if (validRegionalTurn(regionalTargeting,s)) showRegionalTargeting();
      else stopCardTargeting();
    }
    renderScorpionScout(s);
    renderUnicornSwap(s);
    renderGoalDialog(s);
    if (el("history-dialog").open) renderHistory(s);
    if (action==="move" && body.card) {
      if (body.card===activeCard) el("card-dialog").close();
      const scout = s.campaign?.scouted?.at(-1);
      if (playedCard?.effect==="first_player" && scout) appendActivityToast(scoutResult(s,scout));
    }
    playCardAnimations().catch(error=>{ el("error").textContent = error.message; });
    if (el("card-dialog").open) updateCardDialog(s);
    if (s.phase === "waiting" && active.length >= 2 && s.host === s.me) button("Начать", "start");
    if (waiting && seated) button("Стать наблюдателем","leave");
    const leave = el("leave-table");
    leave.replaceChildren();
    if (seated) button("Покинуть стол","leave",undefined,leave);
    else if (action==="leave" && el("table-settings").open) el("table-settings").close();
    if (s.phase === "finished" && !roundReplay && !pendingRoundReplay) {
      button("Новая комната", "create");
      if (previous?.phase!=="finished") openFinalScoring(s,Boolean(previous));
    }
    el("error").textContent = "";
  } catch (e) {
    disconnected = !e.status || e.status >= 500;
    if (disconnected) {
      el("status").textContent = "Нет связи с сервером. Повторяем подключение…";
      if (!el("turn-indicator").hidden) el("turn-detail").textContent = "Переподключение…";
    }
    el("error").textContent = e.message;
    if (body.card && el("card-dialog").open) {
      updateCardDialog(current);
      el("card-status").textContent = e.message;
    }
    if (e.status===404 || e.status===401) clearInterval(poll);
  }
  finally {
    busy = false;
    if (queuedAction) {
      const next = queuedAction;
      queuedAction = null;
      refresh(next.action,undefined,next.body);
    }
  }
}

function roomUrl(code) {
  const url = new URL("/",window.location.origin);
  url.searchParams.set("room",code);
  return url;
}

async function createRoom(control) {
  control.disabled = true;
  try {
    const result = await request("/rooms",{});
    window.location.assign(roomUrl(result.room));
  } catch (error) {
    el("error").textContent = error.message;
    control.disabled = false;
  }
}

let poll;
let entering = false;
let signedIn = false;
function showLobby(name,telegram=false) {
  if (signedIn) return;
  signedIn = true;
  el("guest").hidden = true;
  el("telegram-login").hidden = true;
  for (const button of document.querySelectorAll(".telegram-logout")) button.hidden = !telegram;
  if (!room) {
    el("status").textContent = "Вы вошли как "+name;
    el("lobby").hidden = false;
    return;
  }
  el("table").hidden = false;
  el("room-info").hidden = false;
  el("invite-link").value = roomUrl(room).href;
  poll = setInterval(refresh,5000);
  window.addEventListener("online",()=>refresh());
  refresh();
}

el("cancel-card-target").onclick = ()=>{
  if (!scorpionTargeting) return stopCardTargeting();
  if (!current.scorpion_scout) return refresh("move",{skip_scorpion_scout:true});
  if (!playingCardAnimations) {
    queueScorpionScout(current,current.scorpion_scout.event);
    playCardAnimations().catch(error=>{ el("error").textContent=error.message; });
  }
};
el("unicorn-swap-reset").onclick = resetUnicornSwap;
el("unicorn-swap-skip").onclick = ()=>refresh("move",{skip_unicorn_swap:true});
document.addEventListener("keydown",event=>{
  if (event.key!=="Escape") return;
  if (firstSwapOrder!==null) {
    event.preventDefault();
    resetUnicornSwap();
  } else if (scorpionTargeting && !current.scorpion_scout) {
    event.preventDefault();
    refresh("move",{skip_scorpion_scout:true});
  } else if (cardTargeting || regionalTargeting) {
    event.preventDefault();
    stopCardTargeting();
  }
});
el("hand-tokens").addEventListener("click",event=>{
  const regionalHand = regionalTargeting?.step?.kind==="hand";
  if (!regionalHand && cardTargeting?.field!=="token") return;
  event.stopPropagation();
  const token = event.target.closest(".hand-token");
  if (token) (regionalHand ? pickRegionalTarget : playCardOnTarget)(token.dataset.tokenId);
},true);
el("create-room").onclick = event=>createRoom(event.currentTarget);
for (const button of document.querySelectorAll(".telegram-logout")) {
  button.onclick = async () => {
    button.disabled = true;
    try {
      await request("/logout",{});
      window.location.reload();
    } catch (error) {
      el("error").textContent = error.message;
      button.disabled = false;
    }
  };
}
el("copy-link").onclick = async () => {
  const input = el("invite-link");
  try {
    await navigator.clipboard.writeText(input.value);
    el("copy-status").textContent = "Ссылка скопирована.";
  } catch {
    input.focus();
    input.select();
    el("copy-status").textContent = "Скопируйте выделенную ссылку.";
  }
};
el("guest").onsubmit = async event => {
  event.preventDefault();
  const submit = event.currentTarget.querySelector("button");
  submit.disabled=true;
  try {
    const {name} = await request("/guest",{name:el("guest-name").value});
    el("error").textContent = "";
    showLobby(name);
  } catch (error) {
    el("error").textContent=error.message;
  } finally {submit.disabled=false;}
};

async function loginWithTelegram(path,body) {
  await request(path,body);
  const {name,telegram} = await request("/session");
  if (!name || !telegram) throw new Error("Браузер не сохранил сессию Telegram.");
  el("error").textContent = "";
  showLobby(name,telegram);
}

function showTelegramLogin(initData) {
  const button = el("telegram-login");
  if (!initData && !button.dataset.botId) return false;
  button.hidden = false;
  if (button.onclick) return true;
  const finish = async (path,body) => {
    if (!body || signedIn) return;
    button.disabled = true;
    try {
      await loginWithTelegram(path,body);
    } catch (error) {
      el("error").textContent = error.status!==403 ? error.message
        : initData ? "Не удалось подтвердить вход. Откройте игру заново из меню бота."
        : "Не удалось подтвердить вход через Telegram. Попробуйте войти снова.";
    } finally {
      button.disabled = false;
    }
  };
  if (initData) {
    button.onclick = ()=>finish("/login",{initData});
    button.disabled = false;
    return true;
  }
  button.onclick = () => {
    el("error").textContent = "";
    window.Telegram.Login.auth({bot_id:Number(button.dataset.botId),lang:"ru"},user=>finish("/login/widget",user));
  };
  const script = document.createElement("script");
  script.src = "https://telegram.org/js/telegram-widget.js?22";
  script.async = true;
  const loadFailed = ()=>{
    el("error").textContent = "Не удалось загрузить кнопку входа. Игру также можно открыть из меню бота в Telegram.";
  };
  script.onload = ()=>{
    if (window.Telegram?.Login?.auth) button.disabled = false;
    else loadFailed();
  };
  script.onerror = loadFailed;
  document.head.append(script);
  return true;
}

async function enter() {
  if (entering || signedIn) return;
  entering = true;
  try {
    const {name,telegram,auth_mode:authMode,signed_out:signedOut} = await request("/session");
    const app = window.Telegram?.WebApp;
    app?.ready();
    if (authMode!=="guest" && !telegram && !signedOut && app?.initData) {
      try {
        await loginWithTelegram("/login",{initData:app.initData});
        return;
      } catch (error) {
        el("error").textContent = error.status===503 ? "Telegram-вход не настроен на сервере."
          : error.status===403 ? "Telegram не подтвердил вход. Откройте игру заново из меню бота."
          : "Не удалось выполнить вход через Telegram.";
      }
    }
    if (name) {
      showLobby(name,telegram);
    } else {
      const widget = authMode!=="guest" && showTelegramLogin(app?.initData);
      if (authMode==="telegram") {
        el("status").textContent = widget ? "Войдите через Telegram, чтобы продолжить."
          : "Для входа откройте игру из меню бота в Telegram.";
      } else {
        el("status").textContent = widget ? "Войдите через Telegram или введите имя."
          : room ? "Введите имя, чтобы открыть комнату." : "Введите имя, чтобы создать комнату.";
        el("guest").hidden = false;
      }
    }
  } catch (e) {
    el("status").textContent = "Не удалось подключиться.";
    el("error").textContent = e.message;
  } finally { entering = false; }
}
enter();
