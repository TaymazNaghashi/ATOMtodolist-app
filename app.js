/* ATOM To-do - Inbox, Today, Upcoming, Completed, projects (with sections and subtasks) and saved
 * filters; a quick-add field that reads dates, times, repeats, #projects, @tags, priorities and
 * {deadlines} as you type; search; manual drag order; reminders; undo / redo; and today's habits in
 * the Today list. Data: todos.json (tasks), habits.json (read and ticked off). */
(function () {
/* app.js 1/3: list and quick add - one closure with the other parts in this folder (parts.json; built by web/tools/publish.py) */
  "use strict";
  const { $, $$, esc, icon, dkey, today, addDays, dayLabel, WD, MON, shortClock, minsLabel, openSheet, closeSheet, toast, haptic } = Kit;
  const TM = window.TodoModel;

  const VIEWS = { inbox: { name: "Inbox", icon: "inbox" }, today: { name: "Today", icon: "sun" },
                  upcoming: { name: "Upcoming", icon: "upcoming" }, projects: { name: "Projects", icon: "folder" },
                  done: { name: "Completed", icon: "done" } };
  const SORT_NAMES = { smart: "Smart", manual: "My order", due: "Date", prio: "Priority", title: "Name" };
  const GROUP_NAMES = { none: "None", prio: "Priority", due: "Date", project: "Project" };
  let view = localStorage.getItem("todo.view") || "today";
  let selecting = false;
  const selected = new Set();
  let showDoneToday = false;
  let quickOff = new Set();             // kinds tapped off in the quick-add badges ("don't read that")
  const pending = new Set();            // tasks being completed (a double tap must not complete twice)
  let ringing = [];                     // reminders showing in the banner: [{id, i}]
  let snap = null;                      // this render's tasks, index and counts

  const tk = () => dkey(today());
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const projects = () => Hub.projects();
  const project = (id) => projects().find((p) => p.id === id) || null;
  const projectName = (id) => (project(id) || { name: "Inbox" }).name;
  const filterOf = (id) => Hub.filters().find((f) => f.id === id) || null;
  const short = (s, n = 28) => (String(s).length > n ? String(s).slice(0, n) + "…" : String(s));
  /* priority as signal bars - P1 all three lit, P2 two, P3 one, P4 none - in the priority's colour */
  const PRIO_NAME = { 1: "High", 2: "Medium", 3: "Low", 4: "None" };
  function prioIcon(p, cls = "") {
    const lit = 4 - p;
    const bar = (i, x, h) => `<rect x="${x}" y="${19.5 - h}" width="4" height="${h}" rx="1.6" fill="currentColor"${i < lit ? "" : ' fill-opacity=".28"'}/>`;
    return `<svg class="i pi ${cls}" viewBox="0 0 24 24" aria-hidden="true" style="stroke:none">${bar(0, 4, 7)}${bar(1, 10, 11)}${bar(2, 16, 15)}</svg>`;
  }
  const qid = (id) => (window.CSS && CSS.escape ? CSS.escape(id) : String(id).replace(/["\\]/g, "\\$&"));

  // ---- one snapshot per render: counts come from the same views the lists use ---------------------
  function snapshot() {
    const all = Hub.tasks(), k = tk(), byId = Model.indexTasks(all);
    const v = (name, pid) => Model.taskView(all, name, k, pid, { byId });
    const habitsToday = Hub.habitList().map((h) => Model.habitToday(Hub.habits.doc, h, today(), Hub.weekStart()))
      .filter((s) => s && (s.state === "due" || s.state === "urgent")).length;
    const perProject = new Map();
    for (const t of v("all")) if (t.project) perProject.set(t.project, (perProject.get(t.project) || 0) + 1);
    snap = { all, byId, k, counts: { inbox: v("inbox").length, today: v("today").length + habitsToday, upcoming: v("upcoming").length,
                                       project: (id) => perProject.get(id) || 0 } };
    return snap;
  }
  const sortOf = (v = view) => ((Hub.todo.doc.settings.sort || {})[v]) || "smart";
  const groupOf = (v = view) => ((Hub.todo.doc.settings.group || {})[v]) || "none";
  const canGroup = (v = view) => v === "inbox" || v.startsWith("filter:");

  // ---- chrome -----------------------------------------------------------------------------------
  function renderTabs() {
    const isProj = view.startsWith("project:") || view.startsWith("filter:");
    const tabs = [["inbox", "Inbox", "inbox"], ["today", "Today", "sun"], ["upcoming", "Upcoming", "upcoming"], ["projects", "Projects", "folder"], ["done", "Done", "done"]];
    const bar = $("#tabbar");
    // built once; after that only the "on" class moves, so the tab you pressed is never swapped out from
    // under your finger and its colour / indicator transitions actually play
    if (bar.children.length !== tabs.length) bar.innerHTML = tabs.map(([id, name, ic]) => `<button data-view="${id}">${icon(ic)}${name}</button>`).join("");
    for (const b of bar.children) {
      const id = b.dataset.view, on = view === id || (id === "projects" && isProj);
      b.classList.toggle("on", on);
      if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    }
  }
  function viewTitle() {
    if (view.startsWith("project:")) { const p = project(view.slice(8)); return p ? p.name : "Project"; }
    if (view.startsWith("filter:")) { const f = filterOf(view.slice(7)); return f ? f.name : "Filter"; }
    return (VIEWS[view] || VIEWS.today).name;
  }
  function renderHead() {
    const t = today();
    const p = view.startsWith("project:") ? project(view.slice(8)) : null;
    $("#title").textContent = $("#small").textContent = viewTitle();
    $("#title").className = "h1" + (p ? ` c-${esc(Kit.nearestColor(p.color))}` : "");
    const date = `${WD[t.getDay()]} ${t.getDate()} ${MON[t.getMonth()]}`;
    if (view === "projects") {
      const n = projects().length;
      $("#eyebrow").textContent = `${date} · ${n} project${n === 1 ? "" : "s"}`;
    } else {
      const n = view === "done" ? snap.all.filter((x) => x.done).length : view === "today" ? snap.counts.today : list().length;
      $("#eyebrow").textContent = `${date} · ${view === "done" ? `${n} done` : `${n} open`}`;
    }
    // inside a project or filter, the bar leads with a way back to the projects page
    const inner = view.startsWith("project:") || view.startsWith("filter:");
    $("#btn-back").hidden = !inner;
    $("#btn-settings").hidden = inner;
    $("#btn-select").hidden = view === "projects";
    $("#btn-select").classList.toggle("on", selecting);
    $("#dock").hidden = view === "done";
    const q = $("#quick"), ph = view === "projects" ? "New project" : "Add a task";
    if (q.placeholder !== ph) { q.placeholder = ph; q.setAttribute("aria-label", ph); paintQuick(); }
    fitDock();
  }
  /* the list's bottom padding follows the dock's real height (it grows when the quick-add badges show) */
  function fitDock() {
    const d = $("#dock");
    document.documentElement.style.setProperty("--dock", d.hidden ? "0px" : `${d.offsetHeight}px`);
  }

  // ---- the list ---------------------------------------------------------------------------------
  function list() {
    const o = { byId: snap.byId, sort: sortOf() };
    if (view.startsWith("project:")) return Model.taskView(snap.all, "project", snap.k, view.slice(8), Object.assign(o, { showBlocked: true }));
    if (view.startsWith("filter:")) {
      const f = filterOf(view.slice(7));
      if (!f) return [];
      const q = TM.compileFilter(f.query, { todayKey: snap.k, projects: projects(), byId: snap.byId });
      return snap.all.filter(q.test).sort(Model.SORTS[sortOf()] || Model.taskSort);
    }
    return Model.taskView(snap.all, view, snap.k, null, o);
  }
  const ctx = (extra = {}) => Object.assign({ todayKey: snap.k, projects: projects(), selecting, selected,
                                              showProject: !view.startsWith("project:"), manual: sortOf() === "manual" && view !== "done" }, extra);
  function row(t, extra = {}) {
    return Widgets.taskRow(t, ctx(Object.assign({ blocked: Model.isBlocked(t, snap.byId) }, extra)));
  }
  function withKids(t, extra) {
    const kids = Model.childrenOf(snap.all, t.id);
    const shownKids = view === "done" || t.done ? [] : kids.filter((k) => !k.done);
    return row(t, Object.assign({ kids }, extra)) + shownKids.map((k) => row(k, { sub: true, showProject: false, manual: false })).join("");
  }
  const group = (label, rows, cls = "", count = null) => rows.length || count != null
    ? `<div class="section-label ${cls}"><span>${label}</span><span class="count">${count ?? ""}</span></div><div class="list">${rows.join("")}</div>` : "";
  /* inbox / filters can be grouped by priority, date or project */
  function grouped(ts) {
    const mode = groupOf();
    if (mode === "none" || !canGroup()) return `<div class="list" style="margin-top:14px">${ts.map((t) => withKids(t)).join("")}</div>`;
    const key = (t) => mode === "prio" ? Model.prioOf(t) : mode === "project" ? (t.project || "") : (t.due ? (t.due < snap.k ? "0" : t.due) : "~");
    const label = (g) => mode === "prio" ? (g === 4 ? "No priority" : `Priority ${g}`) : mode === "project" ? esc(projectName(g))
      : g === "0" ? "Overdue" : g === "~" ? "No date" : esc(dayLabel(g));
    const groups = new Map();
    for (const t of ts) { const g = key(t); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(t); }
    return [...groups.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      .map((g) => group(label(g), groups.get(g).map((t) => withKids(t)), g === "0" ? "red" : "", groups.get(g).length)).join("");
  }
  function reminderBanner() {
    ringing = ringing.filter((r) => { const t = Hub.todo.get(r.id); return t && !t.done; });
    return ringing.map((r) => {
      const t = Hub.todo.get(r.id);
      return `<div class="nudge" role="alert">${icon("bell")}<div style="flex:1"><b>${esc(t.title)}</b>${t.due ? `<div class="faint">${esc(dayLabel(t.due))}${t.time ? " " + esc(shortClock(t.time)) : ""}</div>` : ""}
        <div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap"><button class="btn sm" data-rem="done" data-rid="${esc(t.id)}">${icon("check", "sm")} Done</button>
        <button class="btn ghost sm" data-rem="snooze" data-rid="${esc(t.id)}">+15 min</button><button class="btn ghost sm" data-rem="tomorrow" data-rid="${esc(t.id)}">Tomorrow</button>
        <button class="icon-btn" data-rem="dismiss" data-rid="${esc(t.id)}" aria-label="Dismiss">${icon("x", "sm")}</button></div></div></div>`;
    }).join("");
  }
  function viewOptions() {
    if (view === "done" || view === "projects") return "";
    return `<div style="display:flex;gap:8px;padding:18px 0 0"><button class="btn ghost sm" data-sortmenu>${icon("list", "sm")} Sort: ${SORT_NAMES[sortOf()]}</button>
      ${canGroup() ? `<button class="btn ghost sm" data-groupmenu>${icon("layers", "sm")} Group: ${GROUP_NAMES[groupOf()]}</button>` : ""}</div>`;
  }

  function projectsPage() {
    const ps = projects(), fs = Hub.filters();
    let html = ps.length
      ? `<div class="list" style="margin-top:14px">${ps.map((p) => {
          const n = snap.counts.project(p.id), secs = (p.sections || []).length;
          return `<button class="row prow c-${esc(Kit.nearestColor(p.color))}" data-view="project:${esc(p.id)}" data-id="p:${esc(p.id)}">
            <span class="dot"></span><span class="row-body"><span class="row-title">${esc(p.name)}</span>${secs ? `<span class="sub">${secs} section${secs === 1 ? "" : "s"}</span>` : ""}</span>
            <span class="n">${n || ""}</span>${icon("right", "sm chev")}</button>`;
        }).join("")}</div>`
      : empty("folder", "No projects yet", "Type a name in the field below to start one.");
    html += `<div class="section-label"><span>Filters</span><span class="grow"></span>
      <button class="icon-btn" data-newfilter aria-label="New filter">${icon("plus", "sm")}</button></div>`;
    html += fs.length
      ? `<div class="list">${fs.map((f) => `<button class="row prow" data-view="filter:${esc(f.id)}" data-id="f:${esc(f.id)}">
            <span class="ficon">${icon("search", "sm")}</span><span class="row-body"><span class="row-title">${esc(f.name)}</span><span class="sub mono">${esc(short(f.query, 40))}</span></span>
            ${icon("right", "sm chev")}</button>`).join("")}</div>`
      : `<div class="faint" style="font-size:14px;padding:0 2px 4px">Saved searches show up here. Tap + or save one from Search.</div>`;
    return html;
  }
  /* the dock on the projects page: the name you type becomes a project */
  function addProject(raw) {
    const name = raw.replace(/^#/, "").trim().slice(0, 60);
    if (!name) return;
    const ex = projects().find((p) => p.name.toLowerCase() === name.toLowerCase());
    $("#quick").value = ""; paintQuick();
    if (ex) { toast(`You already have “${short(ex.name)}”`); return; }
    const r = Hub.batch(`Project ${name}`, () => { ensureProject(name); return {}; });
    haptic(6);
    render();
    $("#quick").focus();
    toast(`Added project · ${short(name)}`, () => { r.undo(); render(); });
  }

  /* ?widget: the card beside ATOM's island - every open task, soonest first (the big view has the rest) */
  function widgetList() {
    const open = Model.taskView(snap.all, "all", snap.k, null, { byId: snap.byId, sort: "due" });
    const buttons = Kit.widgetButton({ stage: true }, "expand", "Open To-do") + Kit.widgetButton({ command: "add todo " }, "plus", "Add a task");
    return Kit.widgetHead("To-do", open.length ? String(open.length) : "", buttons)
      + (open.length ? `<div class="list">${open.map((t) => row(t)).join("")}</div>` : `<div class="w-empty">Nothing to do</div>`);
  }

  function renderList() {
    const el = $("#list"), k = snap.k;
    if (Kit.widget) return Kit.patch(el, widgetList());
    let html = reminderBanner();
    if (view === "projects") {
      html += projectsPage();
    } else if (view === "today") {
      const ts = list(), late = ts.filter((t) => (t.due && t.due < k) || (!t.due && t.deadline < k)), now = ts.filter((t) => !late.includes(t));
      const ws = Hub.weekStart(), dis = new Set(Hub.dismissed());
      const hs = Hub.habitList().map((h) => ({ h, st: Model.habitToday(Hub.habits.doc, h, today(), ws) }))
        .filter((x) => x.st && !(x.st.state === "optional" && dis.has(x.h.id)));
      html += hud();
      const n = Model.nudge(Hub.habits.doc, Hub.habitList(), new Date(), ws);
      if (n) html += `<div class="nudge">${icon("bell")}<div>${esc(n.text)}</div></div>`;
      if (late.length) html += group("Overdue", late.map((t) => withKids(t)), "red", late.length);
      // today's tasks and habits in one list: timed ones by time, then the rest; done habits sink.
      // In "my order" the tasks keep the order you dragged them into.
      const manual = sortOf() === "manual";
      const rows = now.map((t, i) => ({ at: manual ? i : Model.mins(t.time) ?? 1e4, w: 0, p: Model.prioOf(t), html: withKids(t) }))
        .concat(hs.map(({ h, st }) => ({ at: manual ? 1e5 : Model.mins(st.info.time) ?? 1e4, w: st.state === "done" ? 3 : st.state === "optional" ? 2 : st.state === "urgent" ? 0 : 1, p: 5,
          html: Widgets.habitRow(h, st, { dismissible: true, showStreak: true }) })));
      if (!manual) rows.sort((a, b) => (a.w >= 2) - (b.w >= 2) || a.at - b.at || a.w - b.w || a.p - b.p);
      const doneToday = snap.all.filter((t) => t.done && !t.parent && t.doneAt && dkey(new Date(t.doneAt)) === k);
      if (rows.length) html += group("Today", rows.map((r) => r.html), "", now.length + hs.filter((x) => x.st.state !== "done" && x.st.state !== "optional").length || "");
      if (!rows.length && !late.length) html += empty("sun", "All clear for today", "Add something above, or enjoy the space.");
      if (doneToday.length) {
        html += `<button class="section-label" data-toggle-done style="width:calc(100% - 4px);text-align:left">${icon(showDoneToday ? "down" : "right", "sm")}<span>Done today</span><span class="count">${doneToday.length}</span></button>`;
        if (showDoneToday) html += `<div class="list">${doneToday.map((t) => row(t)).join("")}</div>`;
      }
    } else if (view === "upcoming") {
      const ts = list();
      for (let i = 0; i < 7; i++) {
        const day = addDays(today(), i), dk = dkey(day), rows = ts.filter((t) => t.due === dk);
        const name = i === 0 ? "Today" : i === 1 ? "Tomorrow" : Kit.WDL[day.getDay()];
        html += `<div class="section-label"><span>${name}</span><span class="sub">${day.getDate()} ${MON[day.getMonth()]}</span><span class="grow"></span>
          <button class="icon-btn" data-addon="${dk}" aria-label="Add a task on ${name}">${icon("plus", "sm")}</button></div>`;
        html += rows.length ? `<div class="list">${rows.map((t) => withKids(t)).join("")}</div>` : `<div class="faint" style="font-size:14px;padding:0 2px 4px">Nothing planned</div>`;
      }
      const later = Model.taskView(snap.all, "later", k, null, { byId: snap.byId });
      if (later.length) html += group("Later", later.map((t) => withKids(t)), "", later.length);
    } else if (view === "done") {
      const ts = list();
      const byDay = new Map();
      for (const t of ts) { const d = t.doneAt ? dkey(new Date(t.doneAt)) : "earlier"; if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(t); }
      for (const [d, rows] of byDay) html += group(d === "earlier" ? "Earlier" : esc(dayLabel(d)), rows.map((t) => row(t)), "", rows.length);
      if (ts.length) html += `<div style="padding:18px 0"><button class="btn ghost block" data-clear>${icon("trash", "sm")} Clear completed</button></div>`;
      else html += empty("done", "Nothing completed yet", "Finished tasks land here.");
    } else if (view.startsWith("project:")) {
      const p = project(view.slice(8));
      if (!p) { view = "projects"; return render(); }
      const ts = list(), secs = p.sections || [];
      const loose = ts.filter((t) => !t.section || !secs.includes(t.section));
      if (loose.length) html += `<div class="list" style="margin-top:14px">${loose.map((t) => withKids(t)).join("")}</div>`;
      for (const s of secs) {
        const rows = ts.filter((t) => t.section === s);
        html += `<div class="section-label"><span>${esc(s)}</span><span class="count">${rows.length || ""}</span><span class="grow"></span>
          <button class="icon-btn" data-addsec="${esc(s)}" aria-label="Add to ${esc(s)}">${icon("plus", "sm")}</button></div>`;
        html += rows.length ? `<div class="list">${rows.map((t) => withKids(t)).join("")}</div>` : `<div class="faint" style="font-size:13px;padding:2px 4px 6px">No tasks in this section</div>`;
      }
      if (!ts.length && !secs.length) html += empty("folder", "An empty project", "Add tasks above, or split it into sections.");
      html += `<div style="display:flex;gap:8px;padding:18px 0 0"><button class="btn ghost sm" data-newsection>${icon("plus", "sm")} Section</button>
        <button class="btn ghost sm" data-editproject>${icon("edit", "sm")} Edit project</button></div>`;
    } else if (view.startsWith("filter:")) {
      const f = filterOf(view.slice(7));
      if (!f) { view = "projects"; return render(); }
      const ts = list();
      html += `<div class="faint mono" style="font-size:12px;padding:10px 2px 0">${esc(f.query)}</div>`;
      html += ts.length ? grouped(ts) : empty("search", "Nothing matches", "Tasks that match this filter show up here.");
      html += `<div style="display:flex;gap:8px;padding:18px 0 0"><button class="btn ghost sm" data-editfilter="${esc(f.id)}">${icon("edit", "sm")} Edit filter</button></div>`;
    } else {
      const ts = list();
      html += ts.length ? grouped(ts) : empty("inbox", "Inbox zero", "Tasks without a project collect here.");
    }
    html += viewOptions();
    Kit.patch(el, html);                      // in place: boxes keep their outlines (no flash on the iPhone)
    renderSelectBar();
  }
  /* Today's header: the daily goal (tap to change it), XP, and the last seven days */
  function hud() {
    const wk = Duo.dayStats(), xp = Duo.xpTotal(wk.per), p = Math.min(1, wk.done / wk.goal);
    let days = "";
    for (let i = 6; i >= 0; i--) {
      const d = addDays(today(), -i), n = wk.per[dkey(d)] || 0, on = n >= wk.goal;
      days += `<div class="daypill${on ? " perfect" : ""}${i === 0 ? " today" : ""}" title="${n} done"><span>${WD[d.getDay()].slice(0, 1)}</span><b>${on ? icon("check", "sm") : d.getDate()}</b><i style="--p:${Math.min(1, n / wk.goal).toFixed(3)}"></i></div>`;
    }
    const left = wk.goal - wk.done;
    return `<button class="card goalcard c-amber${wk.met ? " met" : ""}" data-duo-goal aria-label="${wk.done} of ${wk.goal} done today. Change the daily goal">
        <span class="gc-head"><span class="grow"><span class="gc-t" style="display:block">${wk.met ? "Daily goal met" : "Daily goal"}</span>
          <span class="gc-s" style="display:block">${wk.met ? `${xp} XP all time` : `${left} more task${left === 1 ? "" : "s"} today · ${xp} XP`}</span></span>
          <span class="gc-n mono">${wk.done}/${wk.goal}</span></span>
        <span class="pbar" role="progressbar" aria-label="Daily goal" aria-valuemin="0" aria-valuemax="${wk.goal}" aria-valuenow="${Math.min(wk.done, wk.goal)}" style="display:block"><i style="--p:${p.toFixed(3)}"></i></span>
      </button>
      <div class="days">${days}</div>`;
  }
  /* tap the goal card: the daily goal and the sound switch (both per device) */
  function goalSheet() {
    const draw = () => `<div class="stack"><p class="help">How many tasks you aim to finish each day. Saved on this device.</p>
        <div class="seg goals">${Duo.GOALS.map((g) => `<button data-goal="${g}" class="${Duo.goal() === g ? "on" : ""}">${g}</button>`).join("")}</div>
        <div class="kv card" style="padding:10px 12px"><span>Sounds</span><button class="toggle${Duo.sound() ? " on" : ""}" data-sound role="switch" aria-checked="${Duo.sound()}" aria-label="Sounds"><i></i></button></div></div>`;
    openSheet("Daily goal", draw(), (el) => {
      el.addEventListener("click", (e) => {
        const g = e.target.closest("[data-goal]"), s = e.target.closest("[data-sound]");
        if (g) { Duo.setGoal(+g.dataset.goal); haptic(4); }
        else if (s) { Duo.setSound(!Duo.sound()); haptic(4); if (Duo.sound()) Duo.chime([523.25, 783.99]); }
        else return;
        $(".stack", el).outerHTML = draw();
        render();
      });
    });
  }
  const empty = (ic, h, p) => `<div class="empty">${icon(ic)}<h3>${esc(h)}</h3><p>${esc(p)}</p></div>`;

  function render() {
    snapshot(); renderTabs(); renderHead(); renderList();
  }

  // ---- quick add: live highlighting of what's understood ----------------------------------------
  const KIND_COLOR = { date: "blue", time: "blue", repeat: "violet", dur: "amber", project: "teal", tag: "teal", deadline: "red", partial: "teal" };
  const KIND_NAME = { date: "date", time: "time", repeat: "repeat", dur: "length", prio: "priority", project: "project", tag: "tag", deadline: "deadline", partial: "partial task" };
  function parseNow(text = $("#quick").value) {
    return Model.parseQuick(text, { today: today(), off: [...quickOff] });
  }
  function paintQuick() {
    const text = $("#quick").value;
    if (!text.trim()) quickOff.clear();
    if (view === "projects") {
      $("#mirror").textContent = text;
      $("#parse").innerHTML = "";
      fitDock();
      return;
    }
    const r = parseNow();
    let html = "", i = 0;
    for (const s of r.spans) {
      html += esc(text.slice(i, s.start));
      const c = s.kind === "prio" ? Model.PRIO_COLOR[r.prio] : KIND_COLOR[s.kind];
      html += `<mark class="c-${c === "gray" ? "blue" : c}">${esc(text.slice(s.start, s.end))}</mark>`;
      i = s.end;
    }
    html += esc(text.slice(i));
    $("#mirror").innerHTML = html;
    $("#mirror").scrollLeft = $("#quick").scrollLeft;
    // each badge is a button: tap it and that part stays in the title instead
    const b = [];
    const badge = (kind, cls, inner) => b.push(`<button type="button" class="badge ${cls}" data-off="${kind}" aria-label="Don't read this as a ${KIND_NAME[kind]}" title="Tap to keep it as text">${inner}</button>`);
    if (r.due) badge("date", "c-blue", `${icon("calendar")}${esc(dayLabel(r.due))}${r.time ? " " + esc(shortClock(r.time)) : ""}`);
    else if (r.time) badge("time", "c-blue", `${icon("clock")}${esc(shortClock(r.time))}`);
    if (r.deadline) badge("deadline", "c-red", `${icon("target")}Due ${esc(dayLabel(r.deadline))}${r.deadlineTime ? " " + esc(shortClock(r.deadlineTime)) : ""}`);
    if (r.repeat) badge("repeat", "c-violet", `${icon("repeat")}${esc(Model.repeatLabel(r.repeat))}`);
    if (r.dur) badge("dur", "c-amber", `${icon("hourglass")}${minsLabel(r.dur)}`);
    if (r.prio) badge("prio", `c-${Model.PRIO_COLOR[r.prio]}`, `${prioIcon(r.prio)}P${r.prio}`);
    if (r.project) {
      const ex = projects().find((p) => p.name.toLowerCase() === r.project.toLowerCase());
      badge("project", "c-teal", `${icon("hash")}${esc(ex ? ex.name : r.project)}${ex ? "" : " · new"}`);
    }
    for (const g of r.tags) badge("tag", "c-teal", `@${esc(g)}`);
    if (r.partial) badge("partial", "c-teal", `${icon("chart")}Partial`);
    if (quickOff.size) b.push(`<button type="button" class="badge" data-reread aria-label="Read everything again">${icon("undo")}Read all</button>`);
    $("#parse").innerHTML = text.trim() ? b.join("")
      : document.activeElement === $("#quick") ? `<div class="hint">Try “lab report tomorrow 5pm #school !high {fri}”</div>` : "";
    fitDock();
  }
  function ensureProject(name) {
    const ex = projects().find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (ex) return ex.id;
    const colors = ["blue", "violet", "amber", "teal"];
    const p = { id: Hub.uid("p"), name: name[0].toUpperCase() + name.slice(1), color: colors[projects().length % 4], sections: [] };
    Hub.saveProject(p);
    return p.id;
  }
  /* add from the quick-add field, or from `text` (the section sheet) without touching the field */
  function addFromQuick(extra = {}, text = null) {
    const fromField = text == null;
    const raw = (fromField ? $("#quick").value : text).trim();
    if (!raw) return;
    const r = fromField ? parseNow() : Model.parseQuick(raw, { today: today() });
    const title = r.title || raw;
    const t = { id: Hub.uid("t"), title: title.slice(0, 300), notes: "", done: false, doneAt: 0, due: r.due, time: r.time, dur: r.dur || 0,
                prio: r.prio || 4, tags: r.tags, repeat: r.repeat, deadline: r.deadline || "", project: "", section: "", parent: "",
                order: Date.now(), createdAt: Date.now() };
    if (r.deadlineTime) t.deadlineTime = r.deadlineTime;
    if (r.partial) Object.assign(t, { partial: true, progress: 0 });
    const res = Hub.batch(`Add ${t.title.slice(0, 40)}`, () => {
      if (r.project) t.project = ensureProject(r.project);
      else if (view.startsWith("project:")) t.project = view.slice(8);
      if (!t.due && view === "today") t.due = tk();
      Object.assign(t, extra);
      Hub.putTask(t, `Add ${t.title.slice(0, 40)}`);
      return {};
    });
    if (fromField) { $("#quick").value = ""; quickOff.clear(); paintQuick(); $("#quick").focus(); }
    haptic(6);
    render();
    const where = t.due ? dayLabel(t.due) : t.project ? projectName(t.project) : "Inbox";
    toast(`Added · ${where}`, () => { res.undo(); render(); });
  }

/* app.js 2/3: task editor - one closure with the other parts in this folder (parts.json; built by web/tools/publish.py) */
  // ---- task editor ------------------------------------------------------------------------------
  const REMINDER_CHOICES = [[0, "At the time"], [10, "10 min before"], [60, "1 hour before"], [1440, "1 day before"]];
  function reminderLabel(t, r) {
    if (r.offsetMin != null) { const c = REMINDER_CHOICES.find(([m]) => m === r.offsetMin); return c ? c[1] : `${minsLabel(r.offsetMin)} before`; }
    const d = new Date(r.at);
    return `${esc(dayLabel(dkey(d)))} ${esc(shortClock(Model.hhmm(d.getHours() * 60 + d.getMinutes())))}`;
  }
  function editTask(id) {
    const orig = Hub.todo.get(id);
    if (!orig) return;
    const base = clone(orig);                       // as the sheet opened: only what changes from this is saved
    const t = clone(orig);
    t.prio = Model.prioOf(t);
    t.tags = t.tags || []; t.blockedBy = t.blockedBy || []; t.reminders = t.reminders || [];
    const ps = projects();
    const kidsHTML = () => {
      const r = Model.rollup(Hub.tasks(), t.id);
      return (r.total ? `<div class="faint mono" style="font-size:12px;padding:8px 12px 0">${r.done}/${r.total} done${r.minsLeft ? ` · ${minsLabel(r.minsLeft)} left` : ""}</div>` : "") +
        r.kids.map((k) => `
      <div class="row" style="padding:9px 12px"><button class="check c-gray ${k.done ? "on" : ""}" data-subdone="${esc(k.id)}" aria-label="Complete">${icon("check")}</button>
        <div class="row-body"><div class="row-title" style="${k.done ? "color:var(--text-3);text-decoration:line-through" : ""}">${esc(k.title)}</div></div>
        <div class="tail"><button class="icon-btn" data-subdel="${esc(k.id)}" aria-label="Delete subtask">${icon("x", "sm")}</button></div></div>`).join("");
    };
    const secOptions = (pid) => {
      const p = ps.find((x) => x.id === pid);
      return `<option value="">No section</option>` + (p ? (p.sections || []).map((s) => `<option ${s === t.section ? "selected" : ""}>${esc(s)}</option>`).join("") : "");
    };
    const blockersHTML = () => t.blockedBy.map((bid) => {
      const b = Hub.todo.get(bid);
      return `<span class="chip ${b && !b.done ? "c-amber on" : ""}">${esc(b ? short(b.title, 30) : "Deleted task")}${b && b.done ? " ✓" : ""}<button type="button" class="icon-btn" data-unblock="${esc(bid)}" aria-label="Remove">${icon("x", "sm")}</button></span>`;
    }).join("");
    const blockerOptions = () => `<option value="">Waits for…</option>` + Hub.tasks()
      .filter((x) => !x.done && x.id !== t.id && x.parent !== t.id && !t.blockedBy.includes(x.id) && !(x.blockedBy || []).includes(t.id))
      .sort(Model.taskSort).slice(0, 200).map((x) => `<option value="${esc(x.id)}">${esc(short(x.title, 50))}</option>`).join("");
    const remindersHTML = () => t.reminders.map((r, i) => `<span class="chip ${r.firedAt ? "" : "c-violet on"}">${icon("bell", "sm")}${reminderLabel(t, r)}<button type="button" class="icon-btn" data-unremind="${i}" aria-label="Remove reminder">${icon("x", "sm")}</button></span>`).join("");
    const linked = Hub.linkedHabit ? Hub.linkedHabit(t.id) : null;
    openSheet(t.parent ? "Subtask" : "Task", `
      <div class="stack">
        <input class="input" id="e-title" value="${esc(t.title)}" maxlength="300" placeholder="Title" style="font-size:17px;font-weight:550">
        <textarea class="input" id="e-notes" placeholder="Notes" maxlength="4000">${esc(t.notes || "")}</textarea>
        <div class="row-fields">
          <label class="field"><span>Date</span><input class="input mono" type="date" id="e-due" value="${esc(t.due || "")}"></label>
          <label class="field"><span>Time</span><input class="input mono" type="time" id="e-time" value="${esc(t.time || "")}"></label>
        </div>
        <div class="field"><span>Deadline</span>
          <div class="row-fields"><input class="input mono" type="date" id="e-deadline" aria-label="Deadline date" value="${esc(t.deadline || "")}">
            <input class="input mono" type="time" id="e-dtime" aria-label="Deadline time" value="${esc(t.deadlineTime || "")}"></div>
          <div class="help" style="margin:6px 2px 0">When it really has to be done by (type “due fri 5pm” when adding). Date above is when you plan to do it.</div></div>
        <div class="field"><span>Duration</span><div class="chips" id="e-dur">${[0, 15, 30, 60, 120].map((m) => `<button type="button" class="chip c-amber ${(t.dur || 0) === m ? "on" : ""}" data-m="${m}">${m ? minsLabel(m) : "None"}</button>`).join("")}</div></div>
        <div class="field"><span>Priority</span><div class="prio-grid" id="e-prio" role="radiogroup" aria-label="Priority">${[1, 2, 3, 4].map((p) =>
          `<button type="button" role="radio" aria-checked="${t.prio === p}" class="prio-tile c-${Model.PRIO_COLOR[p]} ${t.prio === p ? "on" : ""}" data-p="${p}" aria-label="P${p}, ${PRIO_NAME[p]}">${prioIcon(p)}<b>P${p}</b><small>${PRIO_NAME[p]}</small></button>`).join("")}</div></div>
        ${t.done ? "" : `<div class="field"><span>Progress</span><div id="e-prog"></div>
          <button type="button" class="btn ghost sm" id="e-partial" style="margin-top:8px"></button></div>`}
        ${t.parent ? "" : `<div class="row-fields">
          <label class="field"><span>Project</span><select class="input" id="e-project"><option value="">Inbox</option>${ps.map((p) => `<option value="${esc(p.id)}" ${p.id === t.project ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
          <label class="field"><span>Section</span><select class="input" id="e-section">${secOptions(t.project)}</select></label>
        </div>`}
        <label class="field"><span>Tags</span><input class="input" id="e-tags" placeholder="errands, home" value="${esc(t.tags.join(", "))}" autocapitalize="off"></label>
        <label class="field"><span>Repeat</span><input class="input" id="e-repeat" placeholder="e.g. every weekday" value="${esc(Model.repeatToInput(t.repeat))}">
          <div class="help" id="e-repeat-label" style="margin:6px 2px 0">${t.repeat ? esc(Model.repeatLabel(t.repeat)) : "Doesn't repeat"}</div></label>
        <div class="field"><span>Reminders</span><div class="chips" id="e-rems">${remindersHTML()}</div>
          <div class="chips" id="e-remadd" style="margin-top:8px">${REMINDER_CHOICES.map(([m, l]) => `<button type="button" class="chip" data-remind="${m}">${icon("plus", "sm")}${l}</button>`).join("")}</div>
          <input class="input mono" type="datetime-local" id="e-remat" aria-label="Remind me at" style="margin-top:8px">
          <div class="help" id="e-remhelp" style="margin:6px 2px 0">${"Notification" in window && Notification.permission !== "granted" ? "Reminders show in the app; allow notifications in Settings to get them when it's closed." : "Offsets count back from the date and time (9:00 when there's no time)."}</div></div>
        <div class="field"><span>Waits for</span><div class="chips" id="e-blockers">${blockersHTML()}</div>
          <select class="input" id="e-blockadd" style="margin-top:8px">${blockerOptions()}</select>
          <div class="help" style="margin:6px 2px 0">Until those are done, this stays out of Today and Upcoming.</div></div>
        ${t.parent || !Hub.trackTaskAsHabit ? "" : `<div class="field"><span>Habit</span>${linked
          ? `<div style="display:flex;gap:8px;align-items:center"><span class="muted" style="flex:1">${icon("link", "sm")} Tracked as “${esc(linked.name)}” - ticking either ticks both</span><button type="button" class="btn ghost sm" id="e-unlink">Unlink</button></div>`
          : `<button type="button" class="btn ghost sm" id="e-track">${icon("habits", "sm")} Track as a habit</button>`}</div>`}
        ${t.parent ? "" : `<div class="field"><span>Subtasks</span><div class="list" id="e-kids">${kidsHTML()}</div>
          <form id="e-addkid" style="margin-top:8px"><input class="input" id="e-kid" placeholder="Add a subtask" enterkeyhint="done"></form></div>`}
        <button class="btn danger block" id="e-del">${icon("trash", "sm")} Delete ${t.parent ? "subtask" : "task"}</button>
      </div>`, (el) => {
      el.querySelector(".sheet-head h2").insertAdjacentHTML("afterend", `<button class="btn sm" id="e-save">Save</button>`);

      $("#e-dur", el).onclick = (e) => { const b = e.target.closest("[data-m]"); if (!b) return; t.dur = +b.dataset.m; $$("#e-dur .chip", el).forEach((x) => x.classList.toggle("on", x === b)); };
      $("#e-prio", el).onclick = (e) => {
        const b = e.target.closest("[data-p]"); if (!b) return;
        t.prio = +b.dataset.p; haptic(4);
        $$("#e-prio button", el).forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-checked", String(x === b)); });
      };
      // progress: a partial task gets the slider; 100% saves the sheet and finishes it
      const progHost = $("#e-prog", el), partialBtn = $("#e-partial", el);
      const drawProgress = () => {
        if (!progHost) return;
        partialBtn.innerHTML = t.partial ? `${icon("check", "sm")} Use a tick instead` : `${icon("chart", "sm")} Track progress`;
        if (!t.partial) { progHost.innerHTML = ""; return; }
        progressSlider(progHost, { value: pctOf(t), color: progColor(t),
          onRelease: (v) => { t.progress = v; },
          onFinish: () => { t.progress = 100; $("#e-save", el).click(); } });
      };
      if (partialBtn) partialBtn.onclick = () => {
        if (t.partial) { delete t.partial; delete t.progress; } else Object.assign(t, { partial: true, progress: 0 });
        haptic(4); drawProgress();
      };
      drawProgress();
      const pj = $("#e-project", el);
      if (pj) pj.onchange = () => { t.project = pj.value; t.section = ""; $("#e-section", el).innerHTML = secOptions(pj.value); };
      const rep = $("#e-repeat", el);
      let repeat = t.repeat || null, repeatEdited = false;
      rep.oninput = () => {
        const v = rep.value.trim();
        repeatEdited = true;
        repeat = v ? Model.parseQuick(/^every|daily|weekly|monthly|yearly|annually|weekday|weekend|first|second|third|fourth|last/i.test(v) ? v : "every " + v, { today: today() }).repeat : null;
        if (repeat) delete repeat.dom;              // anchored to the date when saved
        $("#e-repeat-label", el).textContent = v ? (repeat ? Model.repeatLabel(repeat) : "Not understood - try “every 2 weeks on mon, wed”") : "Doesn't repeat";
      };
      // reminders
      const rems = $("#e-rems", el);
      $("#e-remadd", el).onclick = (e) => {
        const b = e.target.closest("[data-remind]"); if (!b) return;
        const m = +b.dataset.remind;
        if (!t.reminders.some((r) => r.offsetMin === m && !r.firedAt)) t.reminders.push({ offsetMin: m });
        rems.innerHTML = remindersHTML();
      };
      $("#e-remat", el).onchange = (e) => {
        const at = new Date(e.target.value).getTime();
        if (at > Date.now()) { t.reminders.push({ at }); rems.innerHTML = remindersHTML(); }
        e.target.value = "";
      };
      rems.onclick = (e) => { const b = e.target.closest("[data-unremind]"); if (!b) return; t.reminders.splice(+b.dataset.unremind, 1); rems.innerHTML = remindersHTML(); };
      // dependencies
      const blk = $("#e-blockers", el), add = $("#e-blockadd", el);
      add.onchange = () => { if (add.value) t.blockedBy.push(add.value); blk.innerHTML = blockersHTML(); add.innerHTML = blockerOptions(); };
      blk.onclick = (e) => { const b = e.target.closest("[data-unblock]"); if (!b) return; t.blockedBy = t.blockedBy.filter((x) => x !== b.dataset.unblock); blk.innerHTML = blockersHTML(); add.innerHTML = blockerOptions(); };
      // habit link (Hub's To-do <-> Habits bridge)
      const tr = $("#e-track", el);
      if (tr) tr.onclick = () => { const h = Hub.trackTaskAsHabit(t.id); closeSheet(); render(); if (h) toast(`Tracking “${short(h.name)}” in Habits`); };
      const ul = $("#e-unlink", el);
      if (ul) ul.onclick = () => { Hub.unlinkTask(linked.id); closeSheet(); render(); toast("Unlinked"); };
      // subtasks
      const kids = $("#e-kids", el);
      if (kids) kids.onclick = (e) => {
        const d = e.target.closest("[data-subdone]"), x = e.target.closest("[data-subdel]");
        if (d) { const k = Hub.todo.get(d.dataset.subdone); if (k) Hub.completeTask(k.id, !k.done); }
        if (x) Hub.removeTask(x.dataset.subdel);
        kids.innerHTML = kidsHTML(); render();
      };
      const addKid = $("#e-addkid", el);
      if (addKid) addKid.onsubmit = (e) => {
        e.preventDefault();
        const v = $("#e-kid", el).value.trim(); if (!v) return;
        const r = Model.parseQuick(v, { today: today() });
        const live = Hub.todo.get(t.id) || t;
        Hub.putTask({ id: Hub.uid("t"), title: r.title || v, notes: "", done: false, doneAt: 0, due: r.due || "", time: r.time || "", dur: r.dur || 0, prio: r.prio || 4,
                      tags: r.tags, parent: t.id, project: live.project || "", section: live.section || "", order: Date.now(), createdAt: Date.now() }, `Add subtask ${v.slice(0, 30)}`);
        $("#e-kid", el).value = ""; kids.innerHTML = kidsHTML(); render();
      };
      $("#e-save", el).onclick = () => {
        const title = $("#e-title", el).value.trim();
        if (!title) { $("#e-title", el).focus(); return; }
        Object.assign(t, { title, notes: $("#e-notes", el).value.trim(), due: $("#e-due", el).value || "", time: $("#e-time", el).value || "",
                           deadline: $("#e-deadline", el).value || "", deadlineTime: $("#e-dtime", el).value || "",
                           tags: [...new Set($("#e-tags", el).value.split(/[,\s]+/).map((g) => g.replace(/^[@#]/, "").toLowerCase()).filter(Boolean))] });
        if (pj) t.section = $("#e-section", el).value;
        // a month / year repeat follows the date it's moved to (dom = the new day of the month)
        if (repeatEdited || (repeat && t.due !== base.due)) { repeat = repeat ? clone(repeat) : null; if (repeat) delete repeat.dom; }
        t.repeat = repeat;
        if (t.repeat && !t.due) t.due = Model.firstDue(t.repeat, tk());
        if (t.due !== base.due || t.time !== base.time) t.reminders = t.reminders.map((r) => (r.offsetMin != null ? { offsetMin: r.offsetMin } : r));
        if (!t.reminders.length) delete t.reminders;
        if (!t.blockedBy.length) delete t.blockedBy;
        if (t.deadlineTime && !t.deadline) t.deadline = tk();          // a time alone means today, like "due 5pm"
        if (!t.deadline) delete t.deadline;
        if (!t.deadline || !t.deadlineTime) delete t.deadlineTime;
        // save only what this sheet changed, on top of what ATOM / other devices changed meanwhile
        const live = Hub.todo.get(id);
        if (!live) { closeSheet(); toast("That task was deleted meanwhile"); render(); return; }
        const next = clone(live);
        for (const k of new Set([...Object.keys(t), ...Object.keys(base)])) {
          if (k === "updatedAt" || k === "_t" || k === "done" || k === "doneAt") continue;
          if (JSON.stringify(t[k]) === JSON.stringify(base[k])) continue;
          if (k in t) next[k] = t[k]; else delete next[k];
        }
        const r = Hub.putTask(next, `Edit ${title.slice(0, 40)}`);
        closeSheet(); render();
        if (next.partial && !next.done && pctOf(next) >= 100) return void setTimeout(() => complete(id, true), 140);   // dragged to 100%
        toast("Saved", () => { r.undo(); render(); });
      };
      $("#e-del", el).onclick = () => { closeSheet(); del(id); };
    });
  }

  // ---- partial tasks: finished by progress reaching 100%, never by a tick ----------------------------
  const pctOf = (t) => Math.max(0, Math.min(100, Math.round(+t.progress || 0)));
  const progColor = (t) => { const p = Model.prioOf(t); return p < 4 ? Model.PRIO_COLOR[p] : "teal"; };
  const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  /* the thick progress slider: a pill track the fill grows across, snapping to 5%. Held at 100% it
     shimmers and pulses; let go there and it bursts, the number turns into a check, then onFinish runs.
     opts: {value, color, onRelease(v), onFinish()} */
  function progressSlider(host, opts) {
    host.innerHTML = `<div class="pslide c-${opts.color}">
        <div class="ps-read" aria-hidden="true"><span class="ps-val"><b class="ps-num">0</b><span class="ps-unit">%</span></span><span class="ps-done">${icon("check")}</span></div>
        <div class="ps-track" role="slider" tabindex="0" aria-label="Progress" aria-valuemin="0" aria-valuemax="100">
          <div class="ps-fill"><i class="ps-shine"></i><i class="ps-grip"></i></div>
          ${[25, 50, 75].map((v) => `<i class="ps-tick" data-at="${v}" style="--at:${v / 100}"></i>`).join("")}
          <div class="ps-burst"></div>
        </div>
        <div class="ps-stops">${[0, 25, 50, 75, 100].map((v) => `<button type="button" data-stop="${v}">${v}%</button>`).join("")}</div>
        <div class="ps-hint">Drag to 100% to finish</div>
      </div>`;
    const root = $(".pslide", host), track = $(".ps-track", root), num = $(".ps-num", root), hint = $(".ps-hint", root);
    let v = -1, finished = false, dragging = false;
    const set = (x, quiet) => {
      x = Math.max(0, Math.min(100, Math.round(x / 5) * 5));
      if (x === v) return;
      if (!quiet && v >= 0) haptic(x === 100 ? 14 : x % 25 ? 2 : 6);
      v = x;
      root.style.setProperty("--v", x / 100);
      num.textContent = x;
      track.setAttribute("aria-valuenow", x); track.setAttribute("aria-valuetext", `${x}%`);
      $$(".ps-stops button", root).forEach((b) => b.classList.toggle("on", +b.dataset.stop <= x));
      $$(".ps-tick", root).forEach((t) => t.classList.toggle("past", +t.dataset.at <= x));
      const was = root.classList.contains("max");
      root.classList.toggle("max", x === 100);
      if (x === 100 && !was && !quiet) { root.classList.remove("hit"); void root.offsetWidth; root.classList.add("hit"); }
      hint.textContent = x === 100 ? (dragging ? "Let go to finish" : "Finishing…") : "Drag to 100% to finish";
    };
    const finish = () => {
      if (finished) return;
      finished = true;
      root.classList.add("done");
      haptic([10, 40, 18]);
      hint.textContent = "Done";
      if (!calm()) {
        $(".ps-burst", root).innerHTML = Array.from({ length: 16 }, (_, i) => {
          const a = (i / 16) * 360 + (i % 2 ? 9 : -9), d = 44 + (i % 3) * 22, s = i % 4 ? 7 : 11;
          return `<i style="--a:${a}deg;--d:${d}px;--s:${s}px;--dl:${(i % 4) * 18}ms"></i>`;
        }).join("");
      }
      setTimeout(() => opts.onFinish && opts.onFinish(), calm() ? 250 : 760);
    };
    const release = () => { if (finished) return; if (v === 100) finish(); else if (opts.onRelease) opts.onRelease(v); };
    const fromX = (x) => {
      const r = track.getBoundingClientRect(), knob = r.height - 12;        // the fill never gets narrower than its round end
      return ((x - r.left - 6 - knob / 2) / (r.width - 12 - knob)) * 100;
    };
    track.addEventListener("pointerdown", (e) => {
      if (finished || e.button > 0) return;
      e.preventDefault(); e.stopPropagation();
      track.setPointerCapture(e.pointerId); track.focus({ preventScroll: true });
      dragging = true; root.classList.add("press");
      set(fromX(e.clientX));                       // jumps there with the spring, then follows the finger 1:1
    });
    track.addEventListener("pointermove", (e) => { if (!dragging) return; root.classList.add("drag"); set(fromX(e.clientX)); });
    const up = () => { if (!dragging) return; dragging = false; root.classList.remove("drag", "press"); if (v === 100) hint.textContent = "Finishing…"; release(); };
    track.addEventListener("pointerup", up); track.addEventListener("pointercancel", up);
    track.addEventListener("keydown", (e) => {
      if (finished) return;
      const k = e.key, step = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5, PageUp: 25, PageDown: -25 }[k];
      if (step != null) set(v + step);
      else if (k === "Home") set(0);
      else if (k === "End") set(100);
      else if ((k === "Enter" || k === " ") && v === 100) { e.preventDefault(); finish(); return; }
      else return;
      e.preventDefault();
      if (v < 100) release();
    });
    $(".ps-stops", root).onclick = (e) => { const b = e.target.closest("[data-stop]"); if (!b || finished) return; set(+b.dataset.stop); release(); };
    set(opts.value, true);
    return { get value() { return v; } };
  }
  /* save a partial task's progress (only that field, on top of what synced meanwhile) */
  function setProgress(id, v) {
    const live = Hub.todo.get(id);
    if (!live || pctOf(live) === v) return;
    Hub.putTask(Object.assign(clone(live), { progress: v }), `Progress ${v}% · ${live.title.slice(0, 30)}`);
    render();
  }
  function progressSheet(id) {
    const t = Hub.todo.get(id);
    if (!t) return;
    openSheet("Progress", `<div class="stack">
        <button type="button" class="ps-title" data-edit><span>${esc(t.title)}</span>${icon("arrow", "sm")}</button>
        <div id="ps-host"></div></div>`, (el) => {
      progressSlider($("#ps-host", el), { value: pctOf(t), color: progColor(t),
        onRelease: (v) => setProgress(id, v),
        onFinish: () => { closeSheet(); setTimeout(() => complete(id, true), 140); } });
      $("[data-edit]", el).onclick = () => editTask(id);
    });
  }

  // ---- actions ----------------------------------------------------------------------------------
  function complete(id, finished = false) {
    const t = Hub.todo.get(id);
    if (!t || pending.has(id)) return;           // a second tap while the first one animates
    if (t.partial && !t.done && !finished) return progressSheet(id);    // only 100% finishes a partial task
    const done = !t.done;
    pending.add(id);
    const before = Duo.dayStats();
    const r = Hub.completeTask(id, done);
    haptic(done ? 10 : 5);
    if (!t.parent) Duo.logDone(t.repeat ? `${id}@${tk()}` : id, tk(), done);
    // let the check fill before the row leaves the list
    const row = $(`.swipe[data-id="${qid(id)}"] .check`);
    if (done) {
      const at = row ? Duo.centre(row) : [innerWidth / 2, innerHeight / 2];
      Duo.tick(at, ((row && row.className.match(/\bc-(\w+)/)) || [])[1] || "teal");
      setTimeout(() => Duo.after(before), 700);
    }
    const ring = done && row && row.classList.contains("prog");
    if (ring) { row.style.setProperty("--p", 1); const n = row.querySelector(".pn"); if (n) n.textContent = "100"; setTimeout(() => row.classList.add("on"), 260); }   // the ring closes, then fills
    else if (row && done) row.classList.add("on");
    setTimeout(() => { pending.delete(id); render(); }, ring ? 620 : done ? 260 : 0);
    if (!r) return;
    const msg = r.next ? `Next: ${dayLabel(r.next)}` : done ? "Completed" : "Reopened";
    toast(msg, () => { r.undo(); render(); });
  }
  function del(id) {
    const t = Hub.todo.get(id);
    if (!t) return;
    const r = Hub.removeTask(id);
    if (!r) return;
    render();
    toast(`Deleted “${short(t.title)}”${r.count > 1 ? ` + ${r.count - 1} subtask${r.count > 2 ? "s" : ""}` : ""}`, () => { r.undo(); render(); });
  }
  function undoLast(redo = false) {
    const label = redo ? Hub.redo() : Hub.undo();
    render();
    toast(label ? `${redo ? "Redid" : "Undid"}: ${short(label, 40)}` : redo ? "Nothing to redo" : "Nothing to undo");
  }

  // ---- manual order: drag a row by its handle, or arrow keys on the handle ------------------------
  function reorder(id, ids, to) {
    const rest = ids.filter((x) => x !== id);
    to = Math.max(0, Math.min(rest.length, to));
    rest.splice(to, 0, id);
    const tasks = rest.map((x) => Hub.todo.get(x)).filter(Boolean);
    const i = tasks.findIndex((x) => x.id === id);
    const before = tasks[i - 1], after = tasks[i + 1];
    let order = Model.orderBetween(before ? before.order || 0 : null, after ? after.order || 0 : null);
    const fits = (!before || order > (before.order || 0)) && (!after || order < (after.order || 0));
    Hub.batch("Reorder", () => {
      if (fits) Hub.putTask(Object.assign(clone(tasks[i]), { order }), "Reorder");
      else tasks.forEach((x, n) => { const o = (n + 1) * 1024; if (x.order !== o) Hub.putTask(Object.assign(clone(x), { order: o }), "Reorder"); });   // equal orders: spread them out
      return {};
    });
    haptic(6);
    render();
  }
  function bindDrag(listEl) {
    let drag = null;
    const rowsOf = (el) => [...el.parentElement.children].filter((x) => x.dataset.kind === "task" && x.dataset.id && !x.querySelector(".row.sub"));
    listEl.addEventListener("pointerdown", (e) => {        // capture: before the swipe handler sees it
      const g = e.target.closest("[data-grip]");
      if (!g || selecting) return;
      e.preventDefault(); e.stopPropagation();
      Kit.closeSwipes();
      const el = g.closest(".swipe"), rows = rowsOf(el);
      drag = { id: g.dataset.grip, el, ids: rows.map((x) => x.dataset.id), mids: rows.map((x) => { const b = x.getBoundingClientRect(); return b.top + b.height / 2; }),
               y0: e.clientY, from: rows.indexOf(el) };
      el.style.position = "relative"; el.style.zIndex = "3";
      try { g.setPointerCapture(e.pointerId); } catch (err) { /* */ }
    }, true);
    listEl.addEventListener("pointermove", (e) => {
      if (!drag) return;
      drag.el.style.transform = `translateY(${e.clientY - drag.y0}px)`;
    }, true);
    const end = (e) => {
      if (!drag) return;
      const d = drag; drag = null;
      d.el.style.transform = ""; d.el.style.zIndex = ""; d.el.style.position = "";
      const y = d.mids[d.from] + (e.clientY - d.y0);
      const to = d.mids.filter((m, i) => i !== d.from && m < y).length;
      if (to !== d.from) reorder(d.id, d.ids, to);
    };
    listEl.addEventListener("pointerup", end, true);
    listEl.addEventListener("pointercancel", end, true);
    listEl.addEventListener("keydown", (e) => {
      const g = e.target.closest("[data-grip]");
      if (!g || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
      e.preventDefault();
      const el = g.closest(".swipe"), ids = rowsOf(el).map((x) => x.dataset.id), from = ids.indexOf(g.dataset.grip);
      const id = g.dataset.grip;
      reorder(id, ids, from + (e.key === "ArrowUp" ? -1 : 1));
      const again = $(`[data-grip="${qid(id)}"]`); if (again) again.focus();
    });
  }

  // ---- multi-select -----------------------------------------------------------------------------
  function setSelecting(on) {
    selecting = on; selected.clear(); Kit.closeSwipes(); render();
  }
  function renderSelectBar() {
    let bar = $("#selbar");
    if (!selecting) { if (bar) bar.remove(); return; }
    if (!bar) { document.body.insertAdjacentHTML("beforeend", `<div class="select-bar" id="selbar"></div>`); bar = $("#selbar"); }
    const n = selected.size, dis = n ? "" : "disabled";
    bar.innerHTML = `<span class="n">${n}</span>
      <button ${dis} data-bulk="date">${icon("calendar", "sm")}<span>Reschedule</span></button>
      <button ${dis} data-bulk="prio">${icon("flag", "sm")}<span>Priority</span></button>
      <button ${dis} data-bulk="move">${icon("folder", "sm")}<span>Move</span></button>
      <button ${dis} data-bulk="done">${icon("check", "sm")}<span>Complete</span></button>
      <button ${dis} data-bulk="delete" class="red" aria-label="Delete">${icon("trash", "sm")}</button>
      <button class="icon-btn" data-bulk="close" aria-label="Done selecting">${icon("x", "sm")}</button>`;
  }
  /* one undo step for the whole selection, subtasks included */
  function bulk(change, label) {
    const ids = [...selected];
    const r = Hub.batch(label, () => { for (const id of ids) { const t = Hub.todo.get(id); if (t) change(clone(t)); } return {}; });
    setSelecting(false);
    toast(`${label} · ${ids.length} task${ids.length === 1 ? "" : "s"}`, () => { r.undo(); render(); });
  }
  function bulkAction(kind) {
    if (kind === "close") return setSelecting(false);
    if (!selected.size) return;
    if (kind === "done") {
      const part = [...selected].filter((id) => { const t = Hub.todo.get(id); return t && t.partial && !t.done; });
      part.forEach((id) => selected.delete(id));
      if (part.length && !selected.size) return toast(`Partial tasks finish at 100% - drag ${part.length === 1 ? "its" : "their"} progress`);
      const before = Duo.dayStats();
      bulk((t) => { Hub.completeTask(t.id, true); if (!t.parent) Duo.logDone(t.repeat ? `${t.id}@${tk()}` : t.id, tk(), true); }, "Completed");
      return Duo.after(before);
    }
    if (kind === "delete") return bulk((t) => Hub.removeTask(t.id), "Deleted");
    const menu = (title, items, apply) => openSheet(title, `<div class="menu">${items.map(([v, label, cls]) => `<button data-v="${esc(v)}" class="${cls || ""}">${label}</button>`).join("")}</div>`,
      (el) => { $(".menu", el).onclick = (e) => { const b = e.target.closest("[data-v]"); if (!b) return; closeSheet(); apply(b.dataset.v); }; });
    if (kind === "date") {
      const k = tk(), nextMon = dkey(addDays(Kit.startOfWeek(today(), 1), 7));
      return menu("Reschedule", [[k, `${icon("sun")}Today`], [Model.addKey(k, 1), `${icon("arrow")}Tomorrow`], [nextMon, `${icon("upcoming")}Next week`], ["", `${icon("x")}No date`]],
        (v) => bulk((t) => Hub.putTask(Object.assign(t, { due: v })), v ? `Moved to ${dayLabel(v)}` : "Date removed"));
    }
    if (kind === "prio") return menu("Priority", [1, 2, 3, 4].map((p) => [p, `<span class="c-${Model.PRIO_COLOR[p]}" style="color:var(--accent)">${prioIcon(p)}</span>P${p} · ${PRIO_NAME[p]}`]),
      (v) => bulk((t) => Hub.putTask(Object.assign(t, { prio: +v })), `P${v}`));
    if (kind === "move") return menu("Move to", [["", `${icon("inbox")}Inbox`]].concat(projects().map((p) => [p.id, `<span class="c-${esc(Kit.nearestColor(p.color))}" style="width:18px;display:grid;place-items:center"><span style="width:9px;height:9px;border-radius:3px;background:var(--accent)"></span></span>${esc(p.name)}`])),
      (v) => bulk((t) => Hub.putTask(Object.assign(t, { project: v, section: "" })), `Moved to ${projectName(v)}`));
  }

/* app.js 3/3: projects and wiring - one closure with the other parts in this folder (parts.json; built by web/tools/publish.py) */
  // ---- projects and filters ---------------------------------------------------------------------
  function editProject(id) {
    const cur = id ? project(id) : null;
    if (id && !cur) { toast("That project was deleted"); return render(); }
    const p = cur ? clone(cur) : { id: Hub.uid("p"), name: "", color: "blue", sections: [] };
    openSheet(id ? "Edit project" : "New project", `
      <div class="stack">
        <label class="field"><span>Name</span><input class="input" id="p-name" value="${esc(p.name)}" placeholder="School, Home, Work…" autofocus></label>
        <div class="field"><span>Colour</span><div class="swatches" id="p-color">${Kit.COLORS.map((c) => `<button type="button" class="swatch c-${c} ${p.color === c ? "on" : ""}" data-c="${c}" aria-label="${c}">${icon("check", "sm")}</button>`).join("")}</div></div>
        ${id ? `<label class="field"><span>Sections (one per line)</span><textarea class="input" id="p-secs">${esc((p.sections || []).join("\n"))}</textarea></label>` : ""}
        <div style="display:flex;gap:8px"><button class="btn" id="p-save" style="flex:1">Save</button>${id ? `<button class="btn danger" id="p-del" aria-label="Delete project">${icon("trash", "sm")}</button>` : ""}</div>
      </div>`, (el) => {
      $("#p-color", el).onclick = (e) => { const b = e.target.closest("[data-c]"); if (!b) return; p.color = Kit.nearestColor(b.dataset.c); $$(".swatch", el).forEach((x) => x.classList.toggle("on", x === b)); };
      $("#p-save", el).onclick = () => {
        p.name = $("#p-name", el).value.trim(); if (!p.name) return $("#p-name", el).focus();
        const secs = $("#p-secs", el);
        if (secs) p.sections = [...new Set(secs.value.split("\n").map((s) => s.trim()).filter(Boolean))];
        Hub.saveProject(p);
        closeSheet(); view = "project:" + p.id; render();
      };
      const d = $("#p-del", el);
      if (d) d.onclick = () => {
        const n = Hub.tasks().filter((t) => t.project === id && !t.done).length;
        if (n && !d.dataset.armed) { d.dataset.armed = "1"; d.innerHTML = `${icon("trash", "sm")} ${n} open task${n === 1 ? "" : "s"} go to Inbox`; return; }
        const r = Hub.deleteProject(id);
        closeSheet(); setView("projects");
        toast(`Deleted ${short(p.name)}`, () => { r.undo(); view = "project:" + id; render(); });
      };
    });
  }
  function editFilter(id, query = "") {
    const cur = id ? filterOf(id) : null;
    const f = cur ? clone(cur) : { id: Hub.uid("f"), name: "", query };
    openSheet(id ? "Edit filter" : "New filter", `
      <div class="stack">
        <label class="field"><span>Name</span><input class="input" id="f-name" value="${esc(f.name)}" placeholder="Errands this week" autofocus></label>
        <label class="field"><span>Show tasks matching</span><input class="input mono" id="f-q" value="${esc(f.query)}" placeholder="@errands & 7 days" autocapitalize="off" spellcheck="false">
          <div class="help" id="f-help" style="margin:6px 2px 0"></div></label>
        <div class="help">today · overdue · tomorrow · no date · 7 days · recurring · deadline · blocked · p1-p4 · #project · @tag · search: words - join with &amp; (and), | (or), ! (not), ( ).</div>
        <div style="display:flex;gap:8px"><button class="btn" id="f-save" style="flex:1">Save</button>${id ? `<button class="btn danger" id="f-del" aria-label="Delete filter">${icon("trash", "sm")}</button>` : ""}</div>
      </div>`, (el) => {
      const check = () => {
        const q = $("#f-q", el).value, c = TM.compileFilter(q, { todayKey: tk(), projects: projects(), byId: Model.indexTasks(Hub.tasks()) });
        $("#f-help", el).textContent = !q.trim() ? "" : c.error || `${Hub.tasks().filter(c.test).length} tasks match now`;
        return c;
      };
      $("#f-q", el).oninput = check; check();
      $("#f-save", el).onclick = () => {
        f.name = $("#f-name", el).value.trim(); f.query = $("#f-q", el).value.trim();
        if (!f.query || check().error) return $("#f-q", el).focus();
        if (!f.name) f.name = f.query.slice(0, 40);
        Hub.saveFilter(f);
        closeSheet(); setView("filter:" + f.id);
      };
      const d = $("#f-del", el);
      if (d) d.onclick = () => { const r = Hub.deleteFilter(id); closeSheet(); setView("projects"); toast(`Deleted ${short(f.name)}`, () => { r.undo(); render(); }); };
    });
  }
  function addSection(name) {
    const p = project(view.slice(8));
    if (!p) return;
    Hub.saveProject(Object.assign(clone(p), { sections: [...new Set([...(p.sections || []), name])] }));
  }

  // ---- search -----------------------------------------------------------------------------------
  function search() {
    openSheet("Search", `<div class="stack">
        <input class="input" id="q" placeholder="Words, or a filter like p1 & today" autocapitalize="off" spellcheck="false" autofocus enterkeyhint="search">
        <div class="help" id="q-help"></div><div id="q-res"></div>
        <button class="btn ghost sm" id="q-save" hidden>${icon("plus", "sm")} Save as filter</button></div>`, (el) => {
      const run = () => {
        const q = $("#q", el).value;
        if (!q.trim()) { $("#q-res", el).innerHTML = ""; $("#q-help", el).textContent = ""; $("#q-save", el).hidden = true; return; }
        snapshot();
        const c = TM.compileFilter(q, { todayKey: snap.k, projects: projects(), byId: snap.byId });
        const hits = c.error ? [] : snap.all.filter(c.test).sort(Model.taskSort).slice(0, 100);
        $("#q-help", el).textContent = c.error || `${hits.length}${hits.length === 100 ? "+" : ""} open task${hits.length === 1 ? "" : "s"}`;
        $("#q-res", el).innerHTML = hits.length ? `<div class="list">${hits.map((t) => Widgets.taskRow(t, { todayKey: snap.k, projects: projects(), showProject: true })).join("")}</div>` : "";
        $("#q-save", el).hidden = !!c.error;
      };
      $("#q", el).oninput = run;
      $("#q-save", el).onclick = () => { const q = $("#q", el).value; closeSheet(); setTimeout(() => editFilter(null, q), 300); };
      $("#q-res", el).addEventListener("click", (e) => {
        const d = e.target.closest("[data-done]");
        if (d) { e.stopPropagation(); complete(d.dataset.done); setTimeout(run, 300); return; }
        const o = e.target.closest("[data-open]");
        if (o) { closeSheet(); setTimeout(() => editTask(o.dataset.open), 300); }
      });
    });
  }

  // ---- sort / group -----------------------------------------------------------------------------
  function optionMenu(title, names, cur, save) {
    openSheet(title, `<div class="menu">${Object.entries(names).map(([v, l]) => `<button data-v="${v}">${v === cur ? icon("check") : `<span style="width:20px"></span>`}${l}</button>`).join("")}</div>`,
      (el) => { $(".menu", el).onclick = (e) => { const b = e.target.closest("[data-v]"); if (!b) return; closeSheet(); save(b.dataset.v); render(); }; });
  }
  const setPerView = (key, v) => Hub.setTodoSetting(key, Object.assign({}, Hub.todo.doc.settings[key] || {}, { [view]: v }), key === "sort" ? "Sort" : "Group");

  // ---- reminders ----------------------------------------------------------------------------------
  let swReg = null;
  function checkReminders() {
    const due = TM.dueReminders(Hub.tasks(), Date.now());
    if (!due.length) return;
    for (const { task, i } of due) {
      const t = clone(task);
      t.reminders[i] = Object.assign({}, t.reminders[i], { firedAt: Date.now() });
      Hub.todo.put(t, `Reminder ${t.title.slice(0, 30)}`);       // not an undo step: it just happened
      if (!ringing.some((r) => r.id === t.id)) ringing.push({ id: t.id, i });
      notify(t);
    }
    haptic([10, 40, 10]);
    if (!Kit.sheetOpen) render();
  }
  function notify(t) {
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    const body = t.due ? `${dayLabel(t.due)}${t.time ? " " + shortClock(t.time) : ""}` : "To-do";
    const opts = { body, tag: "todo-" + t.id, data: { id: t.id }, renotify: true,
                   actions: [{ action: "done", title: "Done" }, { action: "snooze", title: "+15 min" }, { action: "tomorrow", title: "Tomorrow" }] };
    if (swReg && swReg.showNotification) swReg.showNotification(t.title, opts).catch(() => {});
    else if (document.visibilityState !== "visible") { try { new Notification(t.title, { body, tag: opts.tag }); } catch (e) { /* */ } }
  }
  function reminderAction(id, act) {
    const t = Hub.todo.get(id);
    ringing = ringing.filter((r) => r.id !== id);
    if (!t) return render();
    if (act === "done") return complete(id);
    if (act === "snooze") { Hub.putTask(Object.assign(clone(t), { reminders: TM.snooze(t, -1, 15) }), "Snooze"); toast("Reminding you in 15 min"); }
    if (act === "tomorrow") {
      const k = Model.addKey(tk(), 1);
      Hub.putTask(Object.assign(clone(t), { due: k, reminders: TM.rearm(t.reminders).length ? TM.rearm(t.reminders) : [{ offsetMin: 0 }] }), "Tomorrow");
      toast(`Moved to ${dayLabel(k)}`);
    }
    render();
  }

  // ---- wiring -------------------------------------------------------------------------------------
  function setView(v) {
    const moved = v !== view;
    view = v; try { localStorage.setItem("todo.view", v); } catch (e) { /* */ }
    Kit.closeSwipes();
    if (selecting) { selecting = false; selected.clear(); }
    render(); scrollTo({ top: 0 });
    if (moved) Kit.enterView();         // a tab tap has already started it; this covers opening a project and going back
  }
  /* Settings is its own full-screen page (not a pop-up): it slides up over everything and the X closes it */
  let settingsOpen = false;
  function closeSettings() {
    const pg = $("#settings-page");
    if (!settingsOpen) return;
    settingsOpen = false;
    if (pg.contains(document.activeElement)) document.activeElement.blur();
    pg.classList.remove("on");
    pg.setAttribute("aria-hidden", "true");
    clearTimeout(pg._t); pg._t = setTimeout(() => { if (!settingsOpen) { pg.hidden = true; $("#settings-body").innerHTML = ""; } }, 420);
    document.documentElement.classList.remove("page-open");
    $("#btn-settings").focus({ preventScroll: true });
  }
  function settings() {
    const canNotify = "Notification" in window;
    const pg = $("#settings-page");
    clearTimeout(pg._t);
    pg.hidden = false; pg.setAttribute("aria-hidden", "false"); pg.scrollTop = 0;
    settingsOpen = true;
    void pg.offsetWidth; pg.classList.add("on");
    document.documentElement.classList.add("page-open");
    Hub.settingsSheet({ host: $("#settings-body"), done: closeSettings, extra: `
      <div><div class="section-label" style="margin-top:4px">Quick add</div>
        <div class="help">Dates: today, tomorrow, fri, next week, dec 3, in 3 days · times: 5pm, at 9, 17:30 · repeats: every weekday, every 2 weeks on mon, wed, every 3 days after completion, first monday of the month · <b>#project</b> · <b>@tag</b> · priority: p1-p4, !high · length: 30m, for 1h · deadline: due fri 5pm (or {fri}) · keep words as text: "in quotes", or tap a badge.</div></div>
      <div><div class="section-label" style="margin-top:4px">Reminders</div>
        ${canNotify && Notification.permission !== "granted" ? `<button class="btn ghost sm" id="s-notify">${icon("bell", "sm")} Allow notifications</button>` : ""}
        <div class="help" style="margin-top:6px">${!canNotify ? "This browser can't show notifications; reminders show in the app while it's open." : Notification.permission === "granted" ? "Notifications are on. ATOM on the laptop rings the same reminders." : "Reminders show in the app while it's open; allow notifications to get them as alerts."}</div></div>
      <div><div class="section-label" style="margin-top:4px">Undo</div><div class="help">Ctrl/⌘ Z undoes the last 50 changes on this device, Ctrl/⌘ Shift Z redoes.</div></div>`,
      mount: (el) => {
        const b = $("#s-notify", el);
        if (b) b.onclick = () => Notification.requestPermission().then((p) => { closeSettings(); toast(p === "granted" ? "Notifications on" : "Notifications stay off"); });
      } });
  }
  function bind() {
    $("#plus").innerHTML = icon("plus");
    $("#btn-select").innerHTML = icon("select");
    $("#btn-settings").innerHTML = icon("settings");
    $("#btn-search").innerHTML = icon("search");
    $("#btn-back").innerHTML = icon("left");
    $("#btn-back").onclick = () => setView("projects");
    if (window.ResizeObserver) new ResizeObserver(fitDock).observe($("#dock"));
    $("#btn-settings").onclick = settings;
    $("#settings-close").innerHTML = icon("x");
    $("#settings-close").onclick = closeSettings;
    $("#btn-select").onclick = () => setSelecting(!selecting);
    $("#btn-search").onclick = search;
    const q = $("#quick");
    q.addEventListener("input", paintQuick);
    q.addEventListener("focus", paintQuick);
    q.addEventListener("blur", () => setTimeout(paintQuick, 150));
    q.addEventListener("scroll", () => { $("#mirror").scrollLeft = q.scrollLeft; });
    $("#composer").onsubmit = (e) => { e.preventDefault(); if (view === "projects") addProject($("#quick").value); else addFromQuick(); };
    $("#parse").addEventListener("pointerdown", (e) => { if (e.target.closest("button")) e.preventDefault(); });   // keep the keyboard up
    $("#parse").addEventListener("click", (e) => {
      const off = e.target.closest("[data-off]");
      if (off) { quickOff.add(off.dataset.off); haptic(4); paintQuick(); q.focus(); return; }
      if (e.target.closest("[data-reread]")) { quickOff.clear(); paintQuick(); q.focus(); }
    });
    document.addEventListener("click", (e) => {
      const v = e.target.closest("[data-view]");
      if (v) return setView(v.dataset.view);
      if (e.target.closest("[data-newproject]")) return editProject(null);
      if (e.target.closest("[data-newfilter]")) return editFilter(null);
      if (e.target.closest("[data-editproject]")) return editProject(view.slice(8));
      const ef = e.target.closest("[data-editfilter]");
      if (ef) return editFilter(ef.dataset.editfilter);
      if (e.target.closest("[data-sortmenu]")) return optionMenu("Sort", SORT_NAMES, sortOf(), (v2) => setPerView("sort", v2));
      if (e.target.closest("[data-groupmenu]")) return optionMenu("Group", GROUP_NAMES, groupOf(), (v2) => setPerView("group", v2));
      if (e.target.closest("[data-newsection]")) {
        return openSheet("New section", `<form id="ns" class="stack"><input class="input" id="ns-name" placeholder="Section name" autofocus><button class="btn">Add section</button></form>`,
          (el) => { $("#ns", el).onsubmit = (ev) => { ev.preventDefault(); const n = $("#ns-name", el).value.trim(); if (n) addSection(n); closeSheet(); render(); }; });
      }
      const bb = e.target.closest("[data-bulk]");
      if (bb) return bulkAction(bb.dataset.bulk);
    });
    const listEl = $("#list");
    bindDrag(listEl);
    Widgets.bindHabitRows(listEl, render);
    Kit.bindSwipes(listEl, (id, act, el) => {
      if (el.dataset.kind === "habit") {
        const h = Hub.habits.doc.habits[id];
        if (!h) return render();
        const r = Widgets.restDay(h, tk());
        render(); toast(`${h.name}: rest day`, () => { r.undo(); render(); });
        return;
      }
      if (act === "delete") del(id);
    });
    listEl.addEventListener("click", (e) => {
      const rem = e.target.closest("[data-rem]");
      if (rem) { if (rem.dataset.rem === "dismiss") { ringing = ringing.filter((r) => r.id !== rem.dataset.rid); return render(); } return reminderAction(rem.dataset.rid, rem.dataset.rem); }
      if (e.target.closest("[data-grip]")) return;
      const s = e.target.closest("[data-sel]");
      if (s) { const id = s.dataset.sel; selected.has(id) ? selected.delete(id) : selected.add(id); haptic(4); return renderList(); }
      const d = e.target.closest("[data-done]");
      if (d) return complete(d.dataset.done);
      const pg = e.target.closest("[data-prog]");
      if (pg) { haptic(4); return progressSheet(pg.dataset.prog); }
      const x = e.target.closest("[data-del]");
      if (x) return del(x.dataset.del);
      const o = e.target.closest("[data-open]");
      if (o) {
        if (selecting) { const id = o.dataset.open; selected.has(id) ? selected.delete(id) : selected.add(id); return renderList(); }
        return editTask(o.dataset.open);
      }
      const ho = e.target.closest("[data-habit-open]");
      if (ho) return Widgets.habitSheet(Hub.habits.doc.habits[ho.dataset.habitOpen], tk(), render);
      if (e.target.closest("[data-duo-goal]")) { haptic(4); return goalSheet(); }
      if (e.target.closest("[data-toggle-done]")) { showDoneToday = !showDoneToday; return renderList(); }
      if (e.target.closest("[data-clear]")) {
        // completed tasks go (with their finished subtasks); a still-open subtask of one is kept, on its own
        const done = Hub.tasks().filter((t) => t.done);
        const r = Hub.batch("Clear completed", () => {
          const gone = new Set(done.map((t) => t.id));
          for (const k of Hub.tasks()) if (!k.done && gone.has(k.parent)) Hub.putTask(Object.assign(clone(k), { parent: "" }), "Keep open subtask");
          for (const t of done) if (Hub.todo.get(t.id)) Hub.removeTask(t.id);
          return {};
        });
        render();
        return toast(`Cleared ${done.length}`, () => { r.undo(); render(); });
      }
      const ao = e.target.closest("[data-addon]");
      if (ao) { $("#quick").value = `${$("#quick").value.trim()} ${dayLabel(ao.dataset.addon).toLowerCase() === "today" ? "today" : ao.dataset.addon} `.trimStart(); paintQuick(); $("#quick").focus(); return; }
      const as = e.target.closest("[data-addsec]");
      if (as) {
        const name = as.dataset.addsec;
        openSheet(`Add to ${name}`, `<form id="as" class="stack"><input class="input" id="as-t" placeholder="Task" autofocus><button class="btn">Add</button></form>`, (el) => {
          $("#as", el).onsubmit = (ev) => { ev.preventDefault(); const v = $("#as-t", el).value; if (!v.trim()) return; addFromQuick({ section: name }, v); closeSheet(); };
        });
      }
    });
    document.addEventListener("keydown", (e) => {
      const mod = e.ctrlKey || e.metaKey;
      const typing = e.target.matches("input, textarea, select");
      if (mod && !typing && !Kit.sheetOpen && !settingsOpen && (e.key === "z" || e.key === "Z" || e.key === "y")) {
        e.preventDefault();
        return undoLast(e.key === "y" || e.shiftKey);
      }
      if (settingsOpen && e.key === "Escape" && !Kit.sheetOpen) return closeSettings();
      if (typing || Kit.sheetOpen || settingsOpen || Kit.widget) return;
      if (e.key === "n" || e.key === "/") { e.preventDefault(); $("#quick").focus(); }
      if (e.key === "f" && !mod) { e.preventDefault(); search(); }
      if (e.key === "Escape" && selecting) setSelecting(false);
    });
    // the day can roll over while the app stays open
    let day = tk();
    setInterval(() => { if (tk() !== day) { day = tk(); render(); } }, 30000);
    setInterval(() => { if (view === "today" && !Kit.sheetOpen && !selecting) { Kit.closeSwipes(); render(); } }, 60000);   // nudges age in
    setInterval(checkReminders, 20000);
    setTimeout(checkReminders, 1500);
    // a notification's buttons (sw.js), or the app opened from one
    if (navigator.serviceWorker) {
      navigator.serviceWorker.ready.then((r) => { swReg = r; }).catch(() => {});
      navigator.serviceWorker.addEventListener("message", (e) => { if (e.data && e.data.type === "reminder") reminderAction(e.data.id, e.data.act); });
    }
    const params = new URLSearchParams(location.search);
    if (params.get("reminder")) setTimeout(() => { reminderAction(params.get("reminder"), params.get("act") || "open"); history.replaceState(null, "", location.pathname); }, 800);
  }

  bind();
  Hub.init("todo", (app, statusOnly) => { if (statusOnly) return; if (!Kit.sheetOpen) render(); });
  render();
  Kit.loadHabitIcons();
  Kit.onHabitIcons(render);
  Kit.registerSW();
})();
