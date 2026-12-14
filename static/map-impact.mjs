import {element as svg,emblems} from './board-symbols.mjs';

let blastCount = 0;

function layer(parent,[x,y],className,duration) {
  const effect = svg(parent,"g",{transform:`translate(${x} ${y})`});
  const motion = svg(effect,"g",{class:className});
  motion.style.setProperty("--effect-time",duration+"ms");
  return {effect,motion};
}

function scatter(parent,count,distance,palette,className) {
  for (let index=0;index<count;index++) {
    const angle = index*2*Math.PI/count+.15;
    const reach = distance*(.64+(index%4)*.13);
    const spark = svg(parent,"circle",{cx:Math.cos(angle)*12,cy:Math.sin(angle)*12,
      r:2+index%3,fill:palette[index%palette.length],class:className});
    spark.style.setProperty("--dx",Math.cos(angle)*reach+"px");
    spark.style.setProperty("--dy",Math.sin(angle)*reach+"px");
    spark.style.setProperty("--spark-skew",(index%4)*30+"ms");
  }
}

export function provinceStamp(parent,point,crest,color,duration) {
  const {effect,motion} = layer(parent,point,"map-capture",duration);
  const echo = svg(motion,"circle",{r:30,fill:"none",stroke:color,class:"map-capture-echo"});
  echo.setAttribute("stroke-width","5");
  scatter(motion,12,65,["#f0c46e",color,"#ffefb4"],"map-capture-spark");
  const seal = svg(motion,"g",{class:"map-capture-stamp"});
  svg(seal,"circle",{r:37,fill:"#533022",stroke:"#ffd787","stroke-width":3});
  svg(seal,"circle",{r:31,fill:color,stroke:"#f5ddb0","stroke-width":2});
  svg(seal,"circle",{r:24,fill:"#f9e8bc",stroke:"#69432d","stroke-width":2,"stroke-dasharray":"2 3"});
  if (emblems[crest]) {
    svg(seal,"path",{d:emblems[crest],transform:"scale(.69)",fill:color,
      stroke:"#42281d","stroke-width":2.5,"fill-rule":"evenodd"});
  }
  return ()=>effect.remove();
}

export function provinceBloom(parent,point,duration) {
  const {effect,motion} = layer(parent,point,"map-bloom",duration);
  svg(motion,"circle",{r:43,fill:"#f9ddd5","fill-opacity":.28});
  for (let index=0;index<7;index++) {
    const stem = svg(motion,"g",{transform:`rotate(${index*360/7})`});
    const petal = svg(stem,"path",{d:"M0 5C-10-6-21-26-10-38Q0-47 10-38C21-26 10-6 0 5Z",
      fill:index%2 ? "#f8c7db" : "#f7e1d3",stroke:"#ba7d93","stroke-width":1.5,class:"map-bloom-petal"});
    petal.style.animationDelay = index*55+"ms";
  }
  svg(motion,"circle",{r:9,fill:"#f4c664",stroke:"#fff0ba","stroke-width":2});
  return ()=>effect.remove();
}

export function provinceEmbers(parent,point,duration) {
  const {effect,motion} = layer(parent,point,"map-embers",duration);
  svg(motion,"ellipse",{cy:13,rx:23,ry:8,fill:"#65402c","fill-opacity":.65});
  svg(motion,"path",{d:"M0 17C-24 13-21-2-12-10Q-13 1-7 0Q-2-8 0-23Q17-11 13-3Q21-1 19-9C28 4 17 17 0 17Z",
    fill:"#ed733c",stroke:"#ce5433","stroke-width":2,class:"map-ember-flame"});
  svg(motion,"path",{d:"M0 13C-10 11-7 3 2-9Q2 1 9 2Q10 10 0 13Z",fill:"#ffe195",class:"map-ember-flame"});
  scatter(motion,6,24,["#ffd783","#ef7d45"],"map-capture-spark");
  return ()=>effect.remove();
}

export function provinceBlast(parent,point,duration) {
  const {effect,motion} = layer(parent,point,"map-blast",duration);
  const defs = svg(motion,"defs");
  const id = "province-blast-"+(++blastCount);
  function gradient(name,stops) {
    const fillId = id+"-"+name;
    const fill = svg(defs,"radialGradient",{id:fillId});
    for (const [offset,color,opacity] of stops) {
      svg(fill,"stop",{offset,"stop-color":color,"stop-opacity":opacity});
    }
    return "url(#"+fillId+")";
  }
  const ash = gradient("ash",[[0,"#090807",1],[.55,"#1d1513",1],[.83,"#4c2920",.94],[.95,"#a84c2a",.9],[1,"#e98a4a",.8]]);
  const fire = gradient("fire",[[0,"#fff8cd",1],[.27,"#ffdf83",.98],[.57,"#ffa13d",.86],[.8,"#f65023",.54],[1,"#b73c19",0]]);
  const smoke = gradient("smoke",[[0,"#221b19",1],[.52,"#413028",.9],[.8,"#574337",.37],[1,"#654b3f",0]]);
  svg(motion,"path",{class:"map-blast-scorch",
    d:"M-79-11-63-25-67-40-47-51-43-67-23-61-4-70 11-61 34-66 44-50 67-47 61-30 81-18 71-3 85 11 67 22 70 40 49 43 41 59 20 53 5 64-15 58-38 61-46 48-69 41-65 25-81 17-70 3Z",
    fill:ash,stroke:"#ab532d","stroke-width":3,"stroke-linejoin":"round"});
  svg(motion,"path",{class:"map-blast-cracks",
    d:"M-74-12-47-17-35-9-23-17 M57-25 34-20 23-26 16-17 M-52 37-41 20-30 17 M11 51 9 29 18 21 M65 20 48 10 39 13",
    fill:"none",stroke:"#e89347","stroke-width":3,"stroke-linecap":"round"});
  const cloud = svg(motion,"g",{class:"map-blast-smoke"});
  for (const [cx,cy,rx,ry] of [[-37,-9,49,37],[34,-18,51,43],[-5,-49,55,50],[7,-87,40,47],[49,8,36,26],[-47,16,40,28]]) {
    svg(cloud,"ellipse",{cx,cy,rx,ry,fill:smoke});
  }
  svg(motion,"ellipse",{rx:54,ry:38,class:"map-blast-ring",fill:"none",stroke:"#ffd17c","stroke-width":6});
  svg(motion,"ellipse",{rx:49,ry:33,class:"map-blast-shock",fill:"none",stroke:"#fff3cf","stroke-width":3});
  const core = svg(motion,"g",{class:"map-blast-core"});
  svg(core,"ellipse",{rx:97,ry:75,fill:fire});
  svg(core,"ellipse",{cx:-46,cy:4,rx:57,ry:39,fill:fire});
  svg(core,"ellipse",{cx:37,cy:-19,rx:54,ry:45,fill:fire});
  svg(core,"ellipse",{cx:-7,cy:-44,rx:46,ry:72,fill:fire});
  scatter(motion,36,205,["#ffac54","#e46b32","#fbdc81","#663227"],"map-blast-ember");
  scatter(motion,14,145,["#261a17","#613722","#cf7646"],"map-blast-debris");

  const board = parent.ownerSVGElement;
  const transform = effect.getScreenCTM();
  const flash = document.createElement("div");
  flash.className = "map-blast-flash";
  flash.setAttribute("aria-hidden","true");
  flash.style.setProperty("--effect-time",duration+"ms");
  if (transform) {
    flash.style.setProperty("--blast-x",transform.e+"px");
    flash.style.setProperty("--blast-y",transform.f+"px");
  }
  document.body.append(flash);
  const shake = matchMedia("(prefers-reduced-motion: reduce)").matches ? null : board.animate([
    {transform:"none"},
    {transform:"translate(-8px, 5px) scale(1.035)",offset:.19},
    {transform:"translate(6px, -4px) scale(1.025)",offset:.34},
    {transform:"translate(-3px, 2px) scale(1.014)",offset:.53},
    {transform:"none"},
  ],{delay:95,duration:540,easing:"ease-out"});
  return ()=>{ shake?.cancel(); effect.remove(); flash.remove(); };
}
