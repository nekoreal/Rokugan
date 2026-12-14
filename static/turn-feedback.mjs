const preferenceKey = "rokugan-turn-sound";
let audio;
let cueAnimation;

function storedSoundPreference() {
  try {
    return localStorage.getItem(preferenceKey) !== "off";
  } catch {
    return true;
  }
}

export function setupGameSound(control) {
  control.checked = storedSoundPreference();
  function unlockAudio() {
    if (!control.checked || !window.AudioContext) return;
    audio ||= new AudioContext();
    if (audio.state === "suspended") audio.resume().catch(()=>{});
  }
  document.addEventListener("pointerdown",unlockAudio,{passive:true});
  document.addEventListener("pointerup",unlockAudio,{passive:true});
  document.addEventListener("keydown",unlockAudio);
  control.onchange = () => {
    try { localStorage.setItem(preferenceKey,control.checked ? "on" : "off"); } catch {}
    unlockAudio();
  };
}

export function playBlastSound(control) {
  if (!control.checked || audio?.state !== "running") return;
  playNoise(control,{duration:1.16,bursts:[.035,.10,.21,.33,.52,.78],frequency:650,peak:.57,grain:38});
  const start = audio.currentTime;
  const thump = audio.createOscillator();
  const volume = audio.createGain();
  thump.type = "triangle";
  thump.frequency.setValueAtTime(112,start);
  thump.frequency.exponentialRampToValueAtTime(39,start+.46);
  thump.connect(volume).connect(audio.destination);
  volume.gain.setValueAtTime(0,start);
  volume.gain.linearRampToValueAtTime(.20,start+.02);
  volume.gain.exponentialRampToValueAtTime(.001,start+.68);
  thump.start(start);
  thump.stop(start+.69);
}

export function playPaperTear(control) {
  playNoise(control,{duration:.45,bursts:[.09,.135,.17,.215,.255],frequency:2650,peak:.42,grain:85});
}

export function playProvinceSound(control,action) {
  if (action==="Выжжено") {
    playNoise(control,{duration:1.2,bursts:[.06,.16,.32,.49,.68,.94],frequency:1350,peak:.26,grain:65});
    return;
  }
  if (action==="Печать") {
    playNoise(control,{duration:.22,bursts:[.026,.061],frequency:360,peak:.8,grain:100});
    return;
  }
  if (!control.checked || audio?.state!=="running") return;
  [440,554,659].forEach((frequency,index)=>{
    const start = audio.currentTime+index*.12;
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.type = "sine";
    tone.frequency.value = frequency;
    tone.connect(volume).connect(audio.destination);
    volume.gain.setValueAtTime(.001,start);
    volume.gain.exponentialRampToValueAtTime(.09,start+.04);
    volume.gain.exponentialRampToValueAtTime(.001,start+.55);
    tone.start(start);
    tone.stop(start+.56);
  });
}

function playNoise(control,{duration,bursts,frequency,peak,grain}) {
  if (!control.checked || audio?.state !== "running") return;
  const buffer = audio.createBuffer(1, Math.ceil(audio.sampleRate*duration), audio.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i=0;i<samples.length;i++) {
    const time = i/audio.sampleRate;
    let crackles = .18;
    for (const center of bursts) crackles += .42*Math.exp(-Math.abs(time-center)*grain);
    samples[i] = (Math.random()*2-1)*crackles;
  }
  const noise = audio.createBufferSource();
  const tone = audio.createBiquadFilter();
  const volume = audio.createGain();
  noise.buffer = buffer;
  tone.type = "bandpass";
  tone.frequency.value = frequency;
  tone.Q.value = .65;
  noise.connect(tone).connect(volume).connect(audio.destination);
  const start = audio.currentTime;
  volume.gain.setValueAtTime(0,start);
  volume.gain.linearRampToValueAtTime(peak,start+.035);
  volume.gain.exponentialRampToValueAtTime(.001,start+duration);
  noise.start(start);
}

export function showOwnTurn(cue, indicator, sound) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  cueAnimation?.cancel();
  cue.hidden = false;
  cueAnimation = cue.animate(reduced ? [
    {opacity:1},{opacity:1,offset:.85},{opacity:0},
  ] : [
    {opacity:0,transform:"translate(-50%, -6px) scale(.96)"},
    {opacity:1,transform:"translate(-50%, 0) scale(1)",offset:.18},
    {opacity:1,transform:"translate(-50%, 0) scale(1)",offset:.8},
    {opacity:0,transform:"translate(-50%, -4px) scale(.98)"},
  ],{duration:1350,easing:"ease-out"});
  cueAnimation.onfinish = () => { cue.hidden = true; };
  if (!reduced) indicator.animate([{boxShadow:"0 0 0 3px #a4d5be"},{boxShadow:"0 0 0 0 transparent"}],550);
  if (sound.checked && audio?.state === "running") playTurnSound();
}

function playTurnSound() {
  const start = audio.currentTime;
  for (const [frequency,offset] of [[523.25,0],[659.25,.09]]) {
    const time = start+offset;
    const note = audio.createOscillator();
    const volume = audio.createGain();
    note.type = "sine";
    note.frequency.value = frequency;
    note.connect(volume).connect(audio.destination);
    volume.gain.setValueAtTime(0,time);
    volume.gain.linearRampToValueAtTime(.085,time+.025);
    volume.gain.exponentialRampToValueAtTime(.001,time+.20);
    note.start(time);
    note.stop(time+.21);
  }
}
