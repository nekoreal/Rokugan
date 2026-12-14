import {element as svg} from './board-symbols.mjs';
import {playPaperTear} from './turn-feedback.mjs';
import {waitToReadCard} from './card-reading.mjs';

const scoringPace = 2.4;

function node(parent,tag,className,text) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text) item.textContent = text;
  parent.append(item);
  return item;
}

function seal(parent,clan,colors,emblems) {
  const holder = node(parent,"span","scoring-seal");
  holder.style.setProperty("--score-color",colors.get(clan) || "#b8a47a");
  const crest = svg(holder,"svg",{viewBox:"-35 -35 70 70","aria-hidden":"true"});
  const path = emblems.get(clan);
  if (path) svg(crest,"path",{d:path,"fill-rule":"evenodd"});
  return holder;
}

function center(item) {
  const rect = item.getBoundingClientRect();
  return {x:rect.left+rect.width/2,y:rect.top+rect.height/2};
}

export async function showFinalScoring(panel,state,options) {
  const {map,camera,colors,emblems,sound,animate,onClose,onRepeat} = options;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const players = Object.entries(state.score_breakdown);
  const stage = node(panel,"div","scoring-stage");
  const skip = node(panel,"button","scoring-skip","Пропустить подсчёт");
  skip.type = "button";
  panel.hidden = false;
  let clearHighlight = ()=>{};
  let stop;
  let skipped = !animate;
  const interrupted = new Promise(resolve=>{ stop=resolve; });
  const pause = time=>Promise.race([new Promise(resolve=>setTimeout(resolve,time*scoringPace)),interrupted]);
  function motion(item,keys,time) {
    const effect = item.animate(keys,{duration:reduced ? 0 : time*scoringPace,fill:"both",easing:"ease-in-out"});
    return Promise.race([effect.finished,interrupted]);
  }
  skip.onclick = ()=>{
    skipped = true;
    camera?.stopFlight();
    stop();
  };
  function highlight(ids,color) {
    clearHighlight();
    clearHighlight = map?.highlightScore(ids,color) ?? (()=>{});
  }

  async function flyStar(points,origin,counter,amount) {
    const end = center(counter);
    const start = origin || {x:innerWidth/2,y:innerHeight/2};
    const star = node(stage,"span","scoring-flight","★ +"+points);
    star.style.left = start.x+"px";
    star.style.top = start.y+"px";
    await motion(star,[
      {transform:"translate(-50%, -50%) scale(.8)",opacity:0},
      {transform:"translate(-50%, -70%) scale(1.05)",opacity:1,offset:.21},
      {transform:`translate(calc(-50% + ${end.x-start.x}px),calc(-50% + ${end.y-start.y}px)) scale(.65)`,opacity:1},
    ],460);
    star.remove();
    if (!skipped) {
      counter.textContent = amount+points;
      motion(counter,[{transform:"scale(1.18)"},{transform:"scale(1)"}],220);
    }
    return amount+points;
  }

  async function presentGoal(bonus,counter,score) {
    const card = node(stage,"article","scoring-goal");
    const text = node(card,"div","scoring-goal-content");
    node(text,"small",null,"Тайная цель");
    node(text,"h3",null,bonus.goal);
    node(text,"p",null,bonus.goal_description);
    await motion(card,[{transform:"translateY(12px) scale(.93)",opacity:0},{transform:"none",opacity:1}],330);
    if (skipped) return;
    await waitToReadCard(text,3050*scoringPace,interrupted);
    if (skipped) return;
    if (bonus.met) {
      node(text,"strong","scoring-goal-result","Выполнена");
      await flyStar(bonus.goal_points,center(card),counter,score);
      await pause(600);
    } else {
      node(text,"strong","scoring-goal-result is-failed","Не выполнена");
      await pause(420);
      if (skipped) return;
      playPaperTear(sound);
      if (!reduced) {
        const left = text.cloneNode(true), right = text.cloneNode(true);
        for (const [part,name] of [[left,"left"],[right,"right"]]) {
          part.classList.add("scoring-torn","scoring-torn-"+name);
          part.setAttribute("aria-hidden","true");
          card.append(part);
        }
        text.style.visibility = "hidden";
        card.classList.add("is-torn");
      }
      await pause(780);
    }
    card.remove();
  }

  async function presentClan(uid,details) {
    stage.replaceChildren();
    const player = state.players[uid];
    const color = colors.get(player.clan);
    const intro = node(stage,"div","scoring-intro");
    const bigSeal = seal(intro,player.clan,colors,emblems);
    node(intro,"h2",null,player.clan);
    const hud = node(stage,"div","scoring-hud");
    const smallSeal = seal(hud,player.clan,colors,emblems);
    const info = node(hud,"div","scoring-hud-info");
    node(info,"strong",null,player.clan);
    const caption = node(info,"small",null,player.name);
    const counter = node(hud,"output","scoring-counter","0");
    hud.style.visibility = "hidden";
    await motion(intro,[{transform:"scale(.8)",opacity:0},{transform:"scale(1)",opacity:1}],360);
    await pause(480);
    if (skipped) return;
    const start = center(bigSeal), end = center(smallSeal);
    intro.querySelector("h2").style.visibility = "hidden";
    await motion(bigSeal,[
      {transform:"none"},{transform:`translate(${end.x-start.x}px,${end.y-start.y}px) scale(.43)`},
    ],490);
    intro.remove();
    hud.style.visibility = "";
    let score = 0;
    for (const [id,points] of Object.entries(details.provinces)) {
      if (skipped) return;
      if (!points) continue;
      caption.textContent = state.board[id].name;
      let origin = map?.honorScreenPoint(id);
      if (origin && (origin.x<45 || origin.x>innerWidth-45 || origin.y<90 || origin.y>innerHeight-35)) {
        const point = map.provincePoint(id);
        if (point) await camera?.focus(point,300);
        origin = map.honorScreenPoint(id);
      }
      if (skipped) return;
      highlight([id],color);
      score = await flyStar(points,origin,counter,score);
      await pause(125);
    }
    for (const [region,award] of Object.entries(details.regions)) {
      if (skipped) return;
      caption.textContent = "Весь регион · "+region;
      const points = award.provinces.map(id=>map?.provincePoint(id)).filter(Boolean);
      await camera?.fitPoints(points);
      if (skipped) return;
      highlight(award.provinces,colors.get(region) || color);
      await pause(620);
      const origins = award.provinces.map(id=>map?.honorScreenPoint(id)).filter(Boolean);
      const origin = origins.length && {
        x:origins.reduce((sum,p)=>sum+p.x,0)/origins.length,
        y:origins.reduce((sum,p)=>sum+p.y,0)/origins.length,
      };
      score = await flyStar(award.points,origin,counter,score);
      await pause(610);
    }
    clearHighlight();
    const bonus = state.bonuses?.[uid];
    if (bonus?.clan_points && !skipped) {
      caption.textContent = "Бонус клана";
      score = await flyStar(bonus.clan_points,null,counter,score);
    }
    if (bonus?.goal && !skipped) {
      caption.textContent = "Тайная цель";
      await presentGoal(bonus,counter,score);
    }
    if (!skipped) {
      counter.textContent = state.scores[uid];
      caption.textContent = "Итог";
      await pause(650);
    }
  }

  try {
    for (const [uid,details] of players) {
      if (skipped) break;
      await presentClan(uid,details);
    }
  } finally {
    clearHighlight();
    skip.remove();
    stage.replaceChildren();
    const podium = node(stage,"article","scoring-podium");
    node(podium,"h2",null,state.winners.length>1 ? "Общая победа" : "Итоги партии");
    const places = node(podium,"div","scoring-places");
    const ordered = players.sort(([,a],[,b])=>a.place-b.place);
    for (const position of [2,1,3]) {
      const occupants = ordered.filter(([,score])=>score.place===position);
      if (!occupants.length) continue;
      const place = node(places,"section","scoring-place");
      place.dataset.place = position;
      node(place,"h3",null,position+" место");
      for (const [uid] of occupants) {
        const player = state.players[uid];
        seal(place,player.clan,colors,emblems);
        node(place,"strong",null,player.clan);
        node(place,"small",null,player.name);
        node(place,"span","scoring-podium-score","★ "+state.scores[uid]);
      }
    }
    const rest = ordered.filter(([,score])=>score.place>3);
    if (rest.length) {
      const list = node(podium,"ul","scoring-rest");
      for (const [uid,details] of rest) {
        node(list,"li",null,`${details.place}. ${state.players[uid].clan} · ★ ${state.scores[uid]}`);
      }
    }
    const buttons = node(podium,"div","scoring-podium-actions");
    const repeat = node(buttons,"button",null,"Повторить подсчёт");
    repeat.type = "button";
    repeat.onclick = onRepeat;
    const close = node(buttons,"button",null,"Закрыть");
    close.type = "button";
    close.onclick = onClose;
    podium.animate([{opacity:0,transform:reduced ? "none" : "translateY(12px)"},{opacity:1,transform:"none"}],
      {duration:reduced ? 0 : 470,fill:"both"});
  }
}
