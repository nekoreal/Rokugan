export async function waitToReadCard(parent, milliseconds, interrupted) {
  const next = document.createElement("button");
  next.type = "button";
  next.className = "continue-card";
  next.textContent = "Далее";
  let release;
  const read = new Promise(resolve=>{ release=resolve; });
  next.onclick = release;
  parent.append(next);
  const timer = setTimeout(release,milliseconds);
  try {
    await (interrupted ? Promise.race([read,interrupted]) : read);
  } finally {
    clearTimeout(timer);
    next.remove();
  }
}
