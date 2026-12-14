import {provinces,regions,landBorders,coastSlots} from './map-data.mjs';
import {tokenArtUrl,tokenTile} from './token-art.mjs';
import {drawProvinceBadge,element as add,emblems,provinceBadgeBounds} from './board-symbols.mjs';
import {drawMapTerrain} from './map-terrain.mjs';
import {provinceBlast,provinceBloom,provinceEmbers,provinceStamp} from './map-impact.mjs';

const ns = 'http://www.w3.org/2000/svg';
const points = new Map(provinces.map(p => [String(p.id),p]));
const clanColors = new Map(Object.values(regions));
const clanRegions = new Map(Object.entries(regions).filter(([id])=>emblems[id])
  .map(([id,[clan]])=>[clan,id]));
const landPoints = new Map(landBorders.flatMap(([a,b,x,y])=>[[a+":"+b,[x,y]],[b+":"+a,[x,y]]]));
const shorePoints = new Map(coastSlots.map(([id,x,y])=>[String(id),[x,y]]));

// Interior spaces measured on map-terrain.png, clear of the province badges.
const orderAreas = {
  1:[103,193,72,50], 2:[311,145,82,58], 3:[445,151,64,50],
  4:[558,201,60,54], 5:[765,157,110,66], 6:[950,300,74,48],
  7:[1090,80,82,56], 8:[1200,152,86,66], 9:[1377,136,100,60],
  10:[165,348,70,50], 11:[428,409,64,54], 12:[567,575,42,48],
  13:[554,449,58,36], 14:[812,408,54,34], 15:[896,390,38,47],
  16:[623,630,50,45], 17:[792,616,58,52], 18:[1003,728,75,52],
  19:[1134,676,60,45], 20:[1107,486,82,66], 21:[1415,504,105,48],
  22:[161,731,80,54], 23:[104,858,62,53], 24:[326,916,65,38],
  25:[1444,640,100,68], 26:[1344,890,105,53], 27:[333,618,55,48],
  28:[443,721,34,46], 29:[567,741,34,40], 30:[690,780,40,44],
};

function countCenterOrders(orders) {
  const counts = new Map();
  for (const order of orders) {
    if (!order.from) counts.set(order.to,(counts.get(order.to) ?? 0)+1);
  }
  return counts;
}

function centerOrderSlot(province,index=0,total=1) {
  const [x,y,width=82,height=56] = orderAreas[province.id] ?? [province.x,province.y];
  const step = 50;
  const scaleFor = columns => Math.min(1,width/(58+(columns-1)*step),
    height/(58+(Math.ceil(total/columns)-1)*step));
  let columns = 1;
  for (let candidate=2; candidate<=total; candidate++) {
    if (scaleFor(candidate)>=scaleFor(columns)) columns = candidate;
  }
  const rows = Math.ceil(total/columns);
  const row = Math.floor(index/columns);
  const rowSize = Math.min(columns,total-row*columns);
  const spacing = scaleFor(columns);
  return {
    point:[x+(index%columns-(rowSize-1)/2)*step*spacing,y+(row-(rows-1)/2)*step*spacing],
    scale:Math.max(.74,spacing),
    hitScale:spacing,
  };
}

function borderPoint(from,to) {
  if (from!=="sea") return landPoints.get(from+":"+to);
  const shore = shorePoints.get(to);
  if (!shore) return;
  // The channel below the Crane capital bends around the neighboring shore.
  if (to==="17") return [835,740];
  const [x,y] = shore;
  const province = points.get(to);
  const dx = x-province.x, dy = y-province.y;
  const length = Math.hypot(dx,dy) || 1;
  return [x+14*dx/length,y+14*dy/length];
}

export function createTableMap(state, pick, selected, beforeBoard) {
  const root = document.createElementNS(ns,'svg');
  root.setAttribute('viewBox','0 0 1536 1024');
  root.setAttribute('class','game-map');
  root.setAttribute('role','group');
  root.setAttribute('aria-label','Поле партии');
  const defs = add(root,'defs',{});
  const tokenClip = add(defs,'clipPath',{id:'map-token-art-clip'});
  add(tokenClip,'circle',{cx:.5,cy:.5,r:.5});
  drawMapTerrain(root);
  const labels = add(root,'g',{'aria-hidden':'true','pointer-events':'none'});
  const tokens = add(root,'g',{'aria-hidden':'true','pointer-events':'none'});
  const claimAreas = add(root,'g',{'aria-hidden':'true'});
  const hits = add(root,'g',{});
  const targets = new Map();
  const badges = new Map();
  function showProvince(id,p=state.board[id]) {
    const point = points.get(id);
    const owner = state.players[p.owner];
    const region = clanRegions.get(owner?.clan) || point.region;
    const color = regions[region][1];
    badges.get(id)?.remove();
    drawProvinceBadge(labels,point,p,owner,region,color);
    badges.set(id,labels.lastElementChild);
    const control = owner ? `${owner.name}, клан ${owner.clan}` : 'свободна';
    const status = p.special ? `, ${p.special}` : '';
    const summary = `${p.name}, ${control}${status}, честь ${p.honor}, защита ${p.defense}`;
    const hit = targets.get(id);
    hit.setAttribute('aria-label',summary);
    hit.firstElementChild.textContent=summary;
  }
  for (const id of Object.keys(state.board)) {
    const province = state.board[id];
    const claimable = state.stage==='setup' && state.turn===state.me && !province.owner && !province.desert;
    if (claimable && orderAreas[id]) {
      const [x,y,width,height] = orderAreas[id];
      const area = add(claimAreas,'rect',{x:x-width/2,y:y-height/2,width,height,class:'claim-area'});
      area.onclick = ()=>pick(id);
    }
    const hit = add(hits,'rect',{...provinceBadgeBounds(points.get(id)),class:claimable ? 'map-hit claimable' : 'map-hit',
      role:'button',tabindex:0});
    hit.onclick=()=>pick(id);
    hit.onkeydown=event=>{
      if (event.key==='Enter'||event.key===' ') {event.preventDefault();pick(id);}
    };
    add(hit,'title',{});
    targets.set(id,hit);
    showProvince(id,beforeBoard?.[id]);
  }
  const centerCounts = new Map();
  const centerTotals = countCenterOrders(state.orders);
  const orderGroups = state.orders.map(()=>{
    return add(tokens,'g',{});
  });
  const orderLayouts = state.orders.map((order,index)=>
    drawOrder(orderGroups[index],order,state.players[order.by]?.clan,centerCounts,centerTotals));
  const orderPoints = orderLayouts.map(layout=>layout?.point);
  const preview = add(root,'g',{'aria-hidden':'true','pointer-events':'none'});
  const feedback = add(root,'g',{'aria-hidden':'true','pointer-events':'none',class:'map-feedback'});
  const dropTargets = add(root,'g',{'aria-hidden':'true'});
  const cardTargets = add(root,'g',{'aria-label':'Доступные цели карты','role':'group'});
  let spots = [];
  const provinceSpots = new Map();
  const update = (to, order) => {
    for (const [id,hit] of targets) hit.setAttribute('aria-pressed',String(id===to));
    preview.replaceChildren();
    if (order && to) {
      const totals = new Map(centerTotals);
      totals.set(to,(totals.get(to) ?? 0)+1);
      drawOrder(preview,order,state.players[state.me]?.clan,new Map(centerCounts),totals);
    }
  };
  function showCardTargets(field, options, pickTarget, selectedOrder=null) {
    cardTargets.replaceChildren();
    for (const hit of targets.values()) {
      hit.setAttribute('tabindex',field ? '-1' : '0');
    }
    hits.style.pointerEvents = field ? 'none' : '';
    if (!['card_target','card_order','card_placement'].includes(field)) return;
    const selectedPoint = orderPoints[selectedOrder];
    if (selectedPoint) {
      add(cardTargets,'circle',{cx:selectedPoint[0],cy:selectedPoint[1],r:24*orderLayouts[selectedOrder].scale,
        class:'map-swap-selected','aria-hidden':'true','pointer-events':'none'});
    }
    for (const [id,label] of options) {
      const province = field==='card_target' ? points.get(id) : null;
      let point = field==='card_order' ? orderPoints[Number(id)] : null;
      if (field==='card_placement') {
        const [to,from] = id.split('|');
        const destination = points.get(to);
        point = from==='center' ? centerOrderSlot(destination).point : borderPoint(from,to);
        if (point && options.has(from+'|'+to)) {
          const dx = destination.x-point[0], dy = destination.y-point[1];
          const length = Math.hypot(dx,dy) || 1;
          point = [point[0]+22*dx/length,point[1]+22*dy/length];
        }
      }
      if (!province && !point) continue;
      const hitScale = field==='card_order' ? orderLayouts[Number(id)]?.hitScale ?? 1 : 1;
      const bounds = province ? provinceBadgeBounds(province) : {cx:point[0],cy:point[1],r:24*hitScale};
      const target = add(cardTargets,province ? 'rect' : 'circle',{
        ...bounds,
        class:'card-map-target','data-card-target':id,role:'button',tabindex:0,'aria-label':label,
      });
      add(target,'title').textContent=label;
      target.onclick=()=>pickTarget(id);
      target.onkeydown=event=>{
        if (event.key!=='Enter' && event.key!==' ') return;
        event.preventDefault();
        pickTarget(id);
      };
    }
  }
  function showDropTargets(token, keyboard) {
    dropTargets.replaceChildren();
    dropTargets.setAttribute("aria-hidden",String(!keyboard));
    spots = [];
    provinceSpots.clear();
    if (!token) return;
    if (state.ronin?.includes(state.me) && ["Погром","Дипломатия"].includes(token.unit)) {
      return;
    } else if (token.unit==="Благословение") {
      state.orders.forEach((order,index)=>{
        if (order.by===state.me && ["Армия","Флот","Синоби"].includes(order.unit) && !order.feint && !order.faceup && orderPoints[index]) {
          spots.push({to:order.to,from:order.from,bless_order:index,point:orderPoints[index],bluff:false});
        }
      });
    } else {
      for (const [to,slots] of Object.entries(state.placements || {})) {
        for (const [placement,units] of Object.entries(slots)) {
          const province = points.get(to);
          const from = placement==="center" ? "" : placement;
          let point = from ? borderPoint(from,to) : centerOrderSlot(province).point;
          if (!point) continue;
          if (from && from!=="sea" && state.placements?.[from]?.[to]) {
            const dx = province.x-point[0], dy = province.y-point[1];
            const length = Math.hypot(dx,dy) || 1;
            point = [point[0]+22*dx/length,point[1]+22*dy/length];
          }
          spots.push({to,from,placement,point,bluff:token.unit!=="Блеф" && !units.includes(token.unit)});
        }
      }
    }
    const pixelScale = root.getScreenCTM()?.a || 1;
    let firstTarget;
    for (const [index,spot] of spots.entries()) {
      const {point:[x,y],bluff,from,to} = spot;
      const radius = Math.max(14,Math.min(23,(from ? 22 : 29)*pixelScale))/pixelScale;
      const circle = add(dropTargets,'circle',{cx:x,cy:y,r:radius,class:'drop-target'+(bluff ? ' drop-bluff' : ''),'data-drop':index});
      spot.element = circle;
      if (bluff) {
        add(dropTargets,'text',{x,y:y+7,class:'drop-symbol','pointer-events':'none'}).textContent='?';
      }
      if (keyboard) {
        circle.setAttribute("role","button");
        circle.setAttribute("tabindex","0");
        circle.setAttribute("aria-label",`${state.board[to].name}${from ? " · граница" : ""}${bluff ? " · блеф" : ""}`);
        circle.onkeydown = event=>{
          if (event.key==="Escape") keyboard.cancel();
          else if (event.key==="Enter" || event.key===" ") {
            event.preventDefault();
            keyboard.place(spot);
          }
        };
        circle.onfocus=()=>update(to,{...spot,unit:token.unit,power:token.power});
        if (!firstTarget || (!bluff && firstTarget.bluff)) firstTarget = spot;
      } else {
        const [cx,cy] = provincePoint(to);
        const priority = Number(bluff)*2 + Number(Boolean(from));
        const distance = Math.hypot(x-cx,y-cy);
        const previous = provinceSpots.get(to);
        if (!previous || priority<previous.priority ||
            (priority===previous.priority && distance<previous.distance)) {
          provinceSpots.set(to,{spot,priority,distance});
        }
      }
    }
    for (const [id,{spot}] of provinceSpots) {
      add(dropTargets,'rect',{...provinceBadgeBounds(points.get(id)),'data-drop-province':id,
        class:'drop-province'+(spot.bluff ? ' drop-bluff' : '')});
    }
    return firstTarget?.element;
  }
  function dropAt(x,y,token) {
    const hit = document.elementFromPoint(x,y);
    const provinceTarget = provinceSpots.get(hit?.dataset.dropProvince);
    let spot = provinceTarget?.spot;
    const matrix = root.getScreenCTM();
    if (!spot && matrix && hit && dropTargets.contains(hit)) {
      const point = new DOMPoint(x,y).matrixTransform(matrix.inverse());
      let closest = Infinity;
      for (const option of spots) {
        const distance = Math.hypot(point.x-option.point[0],point.y-option.point[1]);
        if (distance<closest && distance<=option.element.r.baseVal.value) {
          spot=option;
          closest=distance;
        }
      }
    }
    for (const active of dropTargets.querySelectorAll(".drop-active")) active.classList.remove("drop-active");
    if (spot) {
      spot.element.classList.add("drop-active");
      if (provinceTarget) hit.classList.add("drop-active");
    }
    update(spot?.to,spot && {...spot,unit:token.unit,power:token.power});
    return spot;
  }
  function orderPoint(target) {
    const order = state.orders[target.index];
    return order && order.by===target.by && order.to===target.to && order.from===target.from ?
      orderPoints[target.index] : undefined;
  }
  function provincePoint(id) {
    const province = points.get(id);
    return province && (province.badgePosition || [province.x,province.y]);
  }
  function targetPoint(target) {
    return orderPoint(target) || borderPoint(target.from,target.to) || provincePoint(target.to);
  }
  function orderOrigin(target, lift=false) {
    const matches = orderPoint(target);
    for (const [index,group] of orderGroups.entries()) {
      group.style.visibility = lift && matches && index===target.index ? 'hidden' : '';
    }
    return orderScreenPoint(targetPoint(target));
  }
  function orderScreenPoint(point) {
    const matrix = root.getScreenCTM();
    return point && matrix ? new DOMPoint(...point).matrixTransform(matrix) : undefined;
  }
  function snapshotOrder(target) {
    const point = orderPoint(target);
    if (!point) return;
    const element = orderGroups[target.index].cloneNode(true);
    element.style.visibility = "";
    return {element,point};
  }
  function showPendingOrder(snapshot) {
    tokens.append(snapshot.element);
  }
  function prepareOrderFeedback(event) {
    if (event.round!==state.round || !["order","bless"].includes(event.kind)) return;
    const {order_index:index} = event;
    const point = orderPoint({index,by:event.by,to:event.to,from:event.origin});
    if (!point) return;
    const [x,y] = point;
    const scale = orderLayouts[index].scale;
    const color = clanColors.get(state.players[event.by]?.clan);
    const blessed = event.kind==="bless";
    const group = orderGroups[index];
    const affected = blessed ? group.querySelector('.order-bonus') : group;
    affected?.classList.add('map-pending');
    return {point, play() {
      affected?.classList.remove('map-pending');
      if (!blessed) group.classList.add("map-order-arrival");
      const offset = blessed ? 20*scale : 0;
      const ring = add(feedback,'circle',{cx:x+offset,cy:y-offset,
        r:(blessed ? 14 : 22)*scale,stroke:blessed ? '#f5ce70' : color,class:'map-order-impact'});
      ring.addEventListener("animationend",()=>ring.remove(),{once:true});
    }};
  }
  function prepareRoundReplay(orders, events, round) {
    tokens.classList.add('map-pending');
    const replay = add(feedback,'g',{class:'map-reveal'});
    const slots = new Map(), backSlots = new Map();
    const totals = countCenterOrders(orders);
    const pieces = orders.map((order,index)=>{
      const clan = state.players[order.by]?.clan;
      const piece = add(replay,'g',{class:'map-reveal-piece'});
      if (order.faceup) piece.classList.add('already-open');
      const back = add(piece,'g',{class:'map-reveal-back'});
      const front = add(piece,'g',{class:'map-reveal-front'});
      const {point} = drawOrder(back,{...order,unit:undefined,power:undefined},clan,backSlots,totals);
      drawOrder(front,order,clan,slots,totals);
      const justPlaced = events.some(event=>event.kind==='order' && event.round===round &&
        event.order_index===index && event.by===order.by && event.to===order.to && event.origin===order.from);
      if (justPlaced) piece.classList.add('map-pending');
      return {point, back, justPlaced, reveal() {
        piece.classList.add('is-revealed');
      }, arrive() {
        piece.classList.remove('map-pending');
        piece.classList.add('map-order-arrival');
      }};
    });
    async function swap(indices) {
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const [first,second] = indices.map(index=>pieces[index]);
      if (!first?.point || !second?.point) return;
      const xs = second.point[0]-first.point[0], ys = second.point[1]-first.point[1];
      const distance = Math.hypot(xs,ys) || 1;
      const arc = Math.min(42,distance*.3);
      const animations = [[first,xs,ys],[second,-xs,-ys]].map(([piece,dx,dy])=>
        piece.back.animate([
          {transform:`translate(${dx}px,${dy}px)`},
          {transform:`translate(${dx/2-dy*arc/distance}px,${dy/2+dx*arc/distance}px) scale(1.13)`},
          {transform:"none"},
        ],{duration:900,easing:"ease-in-out"}));
      try {
        await Promise.all(animations.map(animation=>animation.finished));
      } finally {
        animations.forEach(animation=>animation.cancel());
      }
    }
    return {pieces,swap,clear:()=>{ replay.remove();tokens.classList.remove('map-pending'); }};
  }
  function playProvinceFeedback(changes,pace) {
    const groups = [];
    for (const change of changes) {
      const point = points.get(change.id);
      if (!point) continue;
      const [x,y] = point.badgePosition || [point.x,point.y];
      const group = add(feedback,'g',{transform:`translate(${x} ${y})`});
      groups.push(group);
      const effect = add(group,'g',{class:'map-province-effect','data-change':change.control || 'bonus'});
      effect.style.setProperty('--province-effect-time',1120*pace+'ms');
      const color = clanColors.get(state.players[change.owner]?.clan) || '#f0ce84';
      if (change.control) {
        if (change.control!=='Захват' && change.control!=='Занято' && change.control!=='Выжжено') {
          add(effect,'rect',{x:-43,y:-51,width:86,height:96,rx:14,stroke:color,class:'map-province-ring'});
        }
        const width = Math.max(70,change.control.length*10+12);
        add(effect,'rect',{x:-width/2,y:-73,width,height:24,rx:6,fill:'#32271e',stroke:color});
        add(effect,'text',{x:0,y:-55,class:'map-province-caption'}).textContent=change.control;
      }
      const markers = [
        {name:'Честь',amount:change.honor,x:-42,y:-35,symbol:'★',color:'#f9d776'},
        {name:'Защита',amount:change.defense,x:35,y:33,symbol:'🛡',color:'#c7e5ef'},
      ];
      for (const marker of markers) {
        if (!marker.amount) continue;
        const badge = add(effect,'g',{transform:`translate(${marker.x} ${marker.y})`,class:'map-stat-gain'});
        const amount = marker.amount>0 ? `+${marker.amount}` : `−${-marker.amount}`;
        add(badge,'title').textContent=`${marker.name} ${amount}`;
        add(badge,'rect',{x:-26,y:-13,width:52,height:26,rx:7,fill:'#312b25',stroke:marker.color});
        badge.style.color = marker.color;
        add(badge,'text',{x:0,y:6}).textContent=`${marker.symbol} ${amount}`;
      }
    }
    return ()=>groups.forEach(group=>group.remove());
  }
  function playProvinceBlast(id,duration) {
    const point = provincePoint(id);
    return point ? provinceBlast(feedback,point,duration) : ()=>{};
  }
  function playProvinceTransition(id,kind,duration) {
    const point = provincePoint(id);
    if (!point) return ()=>{};
    return (kind==="Перемирие" ? provinceBloom : provinceEmbers)(feedback,point,duration);
  }
  function playClanAbility(id,ability,duration) {
    const point = provincePoint(id);
    if (!point) return ()=>{};
    const [label,color,drawing] = {
      crab:['Краб · защита +2','#a8e1eb','M-44 24 V-23 H-28 V-10 H-10 V-23 H10 V-10 H28 V-23 H44 V24 Z'],
      lion:['Лев · блеф +2','#ffd782','M0-42 L42-21 V8 Q34 32 0 46 Q-34 32-42 8 V-21 Z M-13 0 L-4 9 L16-12'],
      crane:['Журавль · победа при ничьей','#d9f1ff','M-48-15 Q-17-24 0 15 Q17-24 48-15 Q33 20 0 33 Q-33 20-48-15 Z'],
      phoenix:['Феникс · базовая защита −2','#ffad7d','M-45 19 L-11-30 L-14-4 L7-12 L-4 24 M16-22 L39-4 L20 30'],
    }[ability];
    const group = add(feedback,'g',{transform:`translate(${point[0]} ${point[1]})`});
    const effect = add(group,'g',{class:`clan-ability clan-ability-${ability}`});
    effect.style.setProperty('--clan-ability-time',`${duration}ms`);
    add(effect,'path',{d:drawing,fill:color,'fill-opacity':.25,stroke:color,'stroke-width':5,'stroke-linejoin':'round'});
    const width = label.length*9+22;
    add(group,'rect',{x:-width/2,y:-72,width,height:24,rx:7,fill:'#32271e',stroke:color});
    add(group,'text',{x:0,y:-55,class:'map-province-caption'}).textContent=label;
    return ()=>group.remove();
  }
  function playProvinceCapture(id,owner,duration) {
    const point = provincePoint(id);
    const clan = state.players[owner]?.clan;
    const color = clanColors.get(clan) || '#c08d56';
    return point ? provinceStamp(feedback,point,clanRegions.get(clan),color,duration) : ()=>{};
  }
  function honorScreenPoint(id) {
    const badge = badges.get(id)?.querySelector('.map-honor');
    const rect = badge?.getBoundingClientRect();
    return rect && {x:rect.left+rect.width/2,y:rect.top+rect.height/2};
  }
  function highlightScore(ids,color) {
    const group = add(feedback,'g',{class:'map-score-highlight'});
    for (const id of ids) {
      const point = points.get(id);
      if (point) add(group,'rect',{...provinceBadgeBounds(point),fill:color,stroke:color});
    }
    return ()=>group.remove();
  }
  update(selected,null);
  return {root,update,showDropTargets,dropAt,showCardTargets,orderOrigin,provincePoint,targetPoint,
    prepareOrderFeedback,prepareRoundReplay,playProvinceFeedback,playProvinceBlast,playProvinceCapture,showProvince,
    honorScreenPoint,highlightScore,playClanAbility,playProvinceTransition,
    snapshotOrder,showPendingOrder,orderScreenPoint};
}

function drawOrder(parent, order, clan, centerCounts, centerTotals) {
  const to = points.get(order.to);
  if (!to) return;
  const from = points.get(order.from);
  const slot = borderPoint(order.from,order.to);
  const color = clanColors.get(clan) || '#e2f3ee';
  let point = slot;
  let scale = 1;
  let hitScale = 1;
  if (slot) {
    const [x,y] = slot;
    const start = from ?? {x,y};
    const angle = Math.atan2(to.y-start.y,to.x-start.x)*180/Math.PI;
    const group = add(parent,'g',{transform:`translate(${x} ${y}) rotate(${angle})`});
    const arrow = 'M-30 0H49 M34-14L49 0 34 14';
    add(group,'path',{d:arrow,class:'order-arrow-outline'});
    add(group,'path',{d:arrow,stroke:color,class:'order-arrow'});
  } else {
    const index = centerCounts.get(order.to) ?? 0;
    centerCounts.set(order.to,index+1);
    ({point,scale,hitScale} = centerOrderSlot(to,index,centerTotals.get(order.to) ?? 1));
  }
  parent = add(parent,'g',{transform:`translate(${point[0]} ${point[1]}) scale(${scale})`});
  const x = 0, y = 0;
  add(parent,'circle',{cx:x,cy:y,r:22,fill:color,class:'order-marker'});
  const emblem = emblems[clanRegions.get(clan)];
  if (!order.unit && emblem) {
    const back = add(parent,'g',{transform:`translate(${x} ${y})`,class:'order-clan-seal','data-clan':clan});
    add(back,'circle',{r:17.5,fill:'#f1d9a8',stroke:'#674c34','stroke-width':1});
    add(back,'path',{d:emblem,fill:color,stroke:'#412d26','stroke-width':2,'fill-rule':'evenodd',transform:'scale(.53)'});
  } else {
    drawTokenArt(parent,x,y,38,order.unit);
  }
  if (order.power) {
    add(parent,'circle',{cx:x+14,cy:y+14,r:9,class:'order-strength'});
    add(parent,'text',{x:x+14,y:y+19,class:'order-strength-text'}).textContent=order.power;
  }
  if (order.bonus) {
    const badge = add(parent,'g',{class:'order-bonus'});
    add(badge,'circle',{cx:x+20,cy:y-20,r:11,fill:'#f5d180',class:'order-marker'});
    drawTokenArt(badge,x+20,y-20,18,'Благословение');
  }
  return {point,scale,hitScale};
}

function drawTokenArt(parent,x,y,size,unit) {
  const [col,row] = tokenTile(unit);
  const tile = add(parent,'svg',{x:x-size/2,y:y-size/2,width:size,height:size,viewBox:'0 0 1 1',class:'order-art'});
  const clipped = add(tile,'g',{'clip-path':'url(#map-token-art-clip)'});
  add(clipped,'image',{href:tokenArtUrl,x:-col,y:-row,width:3,height:3});
}
