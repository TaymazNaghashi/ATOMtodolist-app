/* ATOM To-do - progress layer (kit Apple style): a daily task goal, XP, bursts,
   short chimes, and the full-screen celebrations (daily goal met). No synced data of its
   own: completions are read from the tasks (doneAt, a repeat's lastDone) plus a small log on this device, because a
   repeating task forgets its earlier rounds. The goal and sound switch are per device. Colours: the kit's greys. */
(() => {
  "use strict";
  const HEX = { blue: "#CBCAC7", violet: "#A9A8A5", amber: "#DEDDDA", teal: "#BDBCB9", red: "#DEDDDA" };   // the kit's greys, for what a script paints
  const ALL5 = [HEX.red, HEX.teal, HEX.violet, HEX.amber, HEX.blue];
  const XP_PER = 10;
  const PFX = /[?&]demo\b/.test(location.search) ? "todo-demo." : "todo.";


  const TROPHY = `<svg class="i trophy" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3.5h10v5a5 5 0 0 1-10 0zM7 5.5H4v1.5a3 3 0 0 0 3 3M17 5.5h3v1.5a3 3 0 0 1-3 3M12 13.5v3.5M8 20.5h8l-1-3.5H9z"/></svg>`;

  // ---- settings on this device -----------------------------------------------------------------------------
  const GOALS = [1, 3, 5, 8, 10];
  const read = (k, d) => { try { const v = localStorage.getItem(PFX + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
  const write = (k, v) => { try { localStorage.setItem(PFX + k, JSON.stringify(v)); } catch (e) { /* full / private */ } };
  const goal = () => { const g = +read("goal", 3); return GOALS.includes(g) ? g : 3; };
  const setGoal = (g) => write("goal", GOALS.includes(+g) ? +g : 3);
  const sound = () => read("sound", true) !== false;
  const setSound = (on) => write("sound", !!on);

  // ---- the numbers: which tasks were finished on which day ------------------------------------------------------
  /* the device log: {day: [task ids]} for 120 days, so a repeating task's earlier rounds still count */
  function logDone(id, day, on) {
    const log = read("donelog", {}), set = new Set(log[day] || []);
    if (on) set.add(id); else set.delete(id);
    if (set.size) log[day] = [...set]; else delete log[day];
    const cut = Kit.dkey(Kit.addDays(Kit.today(), -120));
    for (const k of Object.keys(log)) if (k < cut) delete log[k];
    write("donelog", log);
  }
  function perDay(tasks = Hub.tasks()) {
    const days = {}, add = (d, id) => { (days[d] = days[d] || new Set()).add(id); };
    for (const t of tasks) {
      if (t.parent) continue;                               // a parent's tick also ticks its subtasks: count it once
      if (t.done && t.doneAt) add(Kit.dkey(new Date(t.doneAt)), t.id);
      if (t.repeat && t.lastDone) add(t.lastDone, t.id + "@" + t.lastDone);
    }
    const log = read("donelog", {});
    for (const d of Object.keys(log)) for (const id of log[d]) {
      // the log keys a repeat's round as id@day, like above, so the same round isn't counted twice
      add(d, id);
    }
    const n = {};
    for (const d of Object.keys(days)) n[d] = days[d].size;
    return n;
  }
  /* today's count against the goal, plus every day's count (for the week row and XP) */
  function dayStats(todayKey = Kit.dkey(Kit.today())) {
    const per = perDay(), g = goal(), done = per[todayKey] || 0;
    return { done, goal: g, met: done >= g, per };
  }
  const xpTotal = (per = perDay()) => Object.values(per).reduce((a, b) => a + b, 0) * XP_PER;

  // ---- sound: a few sine notes, only when the switch is on -------------------------------------------------------
  let ctx = null;
  function chime(notes, gap = 0.075) {
    if (!sound()) return;
    try {
      ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state === "suspended") ctx.resume();
      const t0 = ctx.currentTime + 0.01;
      notes.forEach((f, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain(), t = t0 + i * gap;
        o.type = "sine"; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.16, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
        o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.24);
      });
    } catch (e) { /* no audio here */ }
  }
  const SND = { tick: [523.25, 783.99], goal: [523.25, 659.25, 783.99, 1046.5, 1318.5] };
  const buzz = (p) => Kit.haptic && Kit.haptic(p);

  // ---- particles ----------------------------------------------------------------------------------------------
  const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  let layer = null;
  const host = () => {
    if (layer && layer.isConnected) return layer;
    layer = document.createElement("div"); layer.id = "fx-layer"; layer.setAttribute("aria-hidden", "true");
    document.body.appendChild(layer); return layer;
  };
  const add = (cls, x, y) => { const n = document.createElement("i"); n.className = cls; n.style.left = x + "px"; n.style.top = y + "px"; host().appendChild(n); return n; };
  function burst(x, y, colors, n = 12, power = 1, ms = 620) {
    if (calm()) return;
    for (let i = 0; i < n; i++) {
      const c = colors[i % colors.length], a = (i / n) * Math.PI * 2 + Math.random() * 0.5, v = (70 + Math.random() * 70) * power;
      const vx = Math.cos(a) * v, vy = Math.sin(a) * v - 60 * power, spin = (Math.random() - 0.5) * 540;
      const p = add(`fx-p ${["pill", "spark", "dot"][i % 3]}`, x, y); p.style.background = c;
      const frames = [];
      for (let s = 0; s <= 6; s++) {
        const f = s / 6, drag = 1 - Math.pow(1 - f, 2.2);
        frames.push({ transform: `translate(${vx * drag}px, ${vy * drag + 140 * power * f * f}px) rotate(${spin * f}deg) scale(${1 - f * 0.55})`, opacity: f < 0.6 ? 1 : 1 - (f - 0.6) / 0.4 });
      }
      p.animate(frames, { duration: ms + Math.random() * 160, easing: "linear", fill: "forwards" }).onfinish = () => p.remove();
    }
  }
  function ring(x, y, color) {
    if (calm()) return;
    const r = add("fx-ring", x, y); r.style.borderColor = color;
    r.animate([{ transform: "translate(-50%,-50%) scale(.4)", opacity: 0.9 }, { transform: "translate(-50%,-50%) scale(2.1)", opacity: 0 }],
      { duration: 520, easing: "cubic-bezier(0.2, 0.9, 0.25, 1)" }).onfinish = () => r.remove();
  }
  function float(x, y, text, cls = "") {
    const f = add(`fx-xp ${cls}`, x, y); f.textContent = text;
    f.animate([{ transform: "translate(-50%,-50%) scale(.6)", opacity: 0 }, { transform: "translate(-50%,-50%) translateY(-14px) scale(1.08)", opacity: 1, offset: 0.25 },
      { transform: "translate(-50%,-50%) translateY(-28px)", opacity: 0 }], { duration: 1000, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }).onfinish = () => f.remove();
  }
  const centre = (el) => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };

  /* a task got ticked: burst in its colour + "+10 XP" over the check */
  function tick(at, color) {
    const [x, y] = at, c = HEX[color] || HEX.teal;
    burst(x, y, [c, HEX.amber, c], 11, 0.9);
    ring(x, y, c);
    float(x + 34, y - 18, `+${XP_PER} XP`);
    chime(SND.tick, 0.07);
  }

  // ---- full-screen celebrations: queued, one at a time, CONTINUE moves on -------------------------------------------
  const q = [];
  function push(item) { q.push(item); if (q.length === 1) next(); }
  function next() {
    const item = q[0]; if (!item) return;
    if (typeof item === "function" && !item.screen) { q.shift(); item(); next(); return; }
    const el = document.createElement("div");
    el.className = "celebrate"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true");
    const opts = item(el) || {};
    if (opts.id) el.id = opts.id;
    if (opts.label) el.setAttribute("aria-label", opts.label);
    el.insertAdjacentHTML("beforeend", `<div class="cel-foot"><button class="btn block accent" data-full-go>Continue</button></div>`);
    document.body.appendChild(el);
    const btn = el.querySelector("[data-full-go]");
    let gone = false;
    const key = (e) => {
      if (e.key === "Escape" || e.key === "Enter") { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key === "Tab") { e.preventDefault(); btn.focus(); }               // the only control: focus stays on it
    };
    const close = () => {
      if (gone) return; gone = true; removeEventListener("keydown", key, true);
      el.classList.remove("on"); el.classList.add("off");
      setTimeout(() => { el.remove(); q.shift(); next(); }, calm() ? 0 : 260);
    };
    btn.onclick = close; addEventListener("keydown", key, true);
    requestAnimationFrame(() => { el.classList.add("on"); btn.focus({ preventScroll: true }); if (opts.play) opts.play(el); });
  }
  const screen = (fn) => { fn.screen = true; return fn; };
  function countUp(node, a, b, ms = 700, suffix = "") {
    if (!node) return;
    if (calm() || a === b) { node.textContent = b + suffix; return; }
    const t0 = performance.now();
    const step = (now) => {
      const f = Math.min(1, (now - t0) / ms), v = Math.round(a + (b - a) * (1 - Math.pow(1 - f, 3)));
      if (node.textContent !== v + suffix) { node.textContent = v + suffix; node.animate([{ transform: "scale(1.12)" }, { transform: "none" }], { duration: 160, easing: "ease-out" }); }
      if (f < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /* the day's goal was reached: trophy, three tiles counting up */
  function goalMet(wk) {
    push(screen((el) => {
      el.innerHTML = `<div class="cel-body c-amber">
        <div class="cel-icon">${TROPHY}</div>
        <h2 class="cel-h">Daily goal complete</h2>
        <p class="cel-p">${wk.done} task${wk.done === 1 ? "" : "s"} done today. Nice work.</p>
        <div class="stats">
          <div class="stat c-amber"><div class="k">Today's XP</div><div class="v"><b data-n="${wk.done * XP_PER}">0</b></div></div>
          <div class="stat c-teal"><div class="k">Tasks</div><div class="v"><b data-n="${wk.done}">0</b></div></div>
        </div></div>`;
      return {
        id: "cel-goal", label: "Daily goal complete",
        play: (e) => {
          const w = innerWidth, h = innerHeight;
          [[w * 0.15, h * 0.3], [w * 0.5, h * 0.2], [w * 0.85, h * 0.3]].forEach(([x, y], i) => setTimeout(() => burst(x, y, ALL5, 18, 1.5, 900), i * 110));
          chime(SND.goal, 0.09); buzz([14, 40, 14, 40, 24]);
          e.querySelectorAll(".stat b[data-n]").forEach((n, i) => setTimeout(() => countUp(n, 0, +n.dataset.n, 650), 420 + i * 140));
        },
      };
    }));
  }
  /* after a tick: celebrate only the moment the day's goal flips to met (once per day) */
  function after(before) {
    const now = dayStats();
    if (!now.met || before.met) return;
    const day = Kit.dkey(Kit.today());
    if (read("celebrated", "") === day) return;
    write("celebrated", day);
    goalMet(now);
  }

  window.Duo = { HEX, ALL5, XP_PER, TROPHY, GOALS, goal, setGoal, sound, setSound, logDone, perDay, dayStats, xpTotal,
                 chime, burst, ring, float, centre, tick, goalMet, after };
})();
