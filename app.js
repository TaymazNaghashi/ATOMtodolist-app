/* ATOM To-do - Inbox, Today, Upcoming, Completed and projects (with sections and subtasks),
 * a quick-add field that reads dates, times, repeats, #projects, @tags and priorities as you type,
 * and today's habits in the Today list. Data: todos.json (tasks), habits.json (read and ticked off). */
(function () {
  "use strict";
  const { $, $$, esc, icon, dkey, today, addDays, dayLabel, WD, MON, shortClock, minsLabel, openSheet, closeSheet, toast, haptic } = Kit;

  const VIEWS = { inbox: { name: "Inbox", icon: "inbox" }, today: { name: "Today", icon: "sun" },
                  upcoming: { name: "Upcoming", icon: "upcoming" }, done: { name: "Completed", icon: "done" } };
  let view = localStorage.getItem("todo.view") || "today";
  let selecting = false;
  const selected = new Set();
  let showDoneToday = false;

  const tk = () => dkey(today());
  const projects = () => Hub.projects();
  const project = (id) => projects().find((p) => p.id === id);
  const open = () => Hub.tasks().filter((t) => !t.done);

  // ---- counts -----------------------------------------------------------------------------------
  function counts() {
    const all = Hub.tasks(), k = tk();
    const top = all.filter((t) => !t.parent);
    const habitsToday = Hub.habitList().map((h) => Model.habitToday(Hub.habits.doc, h, today(), Hub.weekStart()))
      .filter((s) => s && (s.state === "due" || s.state === "urgent")).length;
    return {
      inbox: top.filter((t) => !t.done && !t.project).length,
      today: top.filter((t) => !t.done && t.due && t.due <= k).length + habitsToday,
      upcoming: top.filter((t) => !t.done && t.due && t.due > k && t.due <= Model.addKey(k, 6)).length,
      done: 0,
      project: (id) => top.filter((t) => !t.done && t.project === id).length,
    };
  }

  // ---- chrome -----------------------------------------------------------------------------------
  function renderTabs() {
    const isProj = view.startsWith("project:");
    const tabs = [["inbox", "Inbox", "inbox"], ["today", "Today", "sun"], ["upcoming", "Upcoming", "upcoming"], ["projects", "Projects", "folder"], ["done", "Done", "done"]];
    $("#tabbar").innerHTML = tabs.map(([id, name, ic]) => `<button data-view="${id}" class="${view === id || (id === "projects" && isProj) ? "on" : ""}">${icon(ic)}${name}</button>`).join("");
  }
  function renderHead() {
    const t = today();
    const p = view.startsWith("project:") ? project(view.slice(8)) : null;
    $("#title").textContent = $("#small").textContent = p ? p.name : (VIEWS[view] || VIEWS.today).name;
    $("#title").className = "h1" + (p ? ` c-${p.color || "blue"}` : "");
    const n = view === "done" ? Hub.tasks().filter((x) => x.done).length : list().length;
    $("#eyebrow").textContent = `${WD[t.getDay()]} ${t.getDate()} ${MON[t.getMonth()]} · ${view === "done" ? `${n} done` : `${n} open`}`;
    $("#btn-select").classList.toggle("on", selecting);
    $("#dock").hidden = view === "done";
    document.documentElement.style.setProperty("--dock", view === "done" ? "0px" : "70px");
  }

  // ---- the list ---------------------------------------------------------------------------------
  function list() {
    if (view.startsWith("project:")) return Model.taskView(Hub.tasks(), "project", tk(), view.slice(8));
    return Model.taskView(Hub.tasks(), view, tk());
  }
  const ctx = (extra = {}) => Object.assign({ todayKey: tk(), projects: projects(), selecting, selected, showProject: !view.startsWith("project:") }, extra);
  function withKids(t, extra) {
    const kids = Model.childrenOf(Hub.tasks(), t.id);
    const shownKids = view === "done" ? [] : kids.filter((k) => !k.done);
    return Widgets.taskRow(t, ctx(Object.assign({ kids }, extra))) + shownKids.map((k) => Widgets.taskRow(k, ctx({ sub: true, showProject: false }))).join("");
  }
  const group = (label, rows, cls = "", count = null) => rows.length || count != null
    ? `<div class="section-label ${cls}"><span>${label}</span><span class="count">${count ?? ""}</span></div><div class="list">${rows.join("")}</div>` : "";

  function renderList() {
    const el = $("#list"), k = tk();
    let html = "";
    if (view === "today") {
      const ts = list(), late = ts.filter((t) => t.due < k), now = ts.filter((t) => t.due === k);
      const ws = Hub.weekStart(), dis = new Set(Hub.dismissed());
      const hs = Hub.habitList().map((h) => ({ h, st: Model.habitToday(Hub.habits.doc, h, today(), ws) }))
        .filter((x) => x.st && !(x.st.state === "optional" && dis.has(x.h.id)));
      const n = Model.nudge(Hub.habits.doc, Hub.habitList(), new Date(), ws);
      if (n) html += `<div class="nudge">${icon("bell")}<div>${esc(n.text)}</div></div>`;
      if (late.length) html += group("Overdue", late.map((t) => withKids(t)), "red", late.length);
      // today's tasks and habits in one list: timed ones by time, then the rest; done habits sink
      const rows = now.map((t) => ({ at: Model.mins(t.time) ?? 1e4, w: 0, p: Model.prioOf(t), html: withKids(t) }))
        .concat(hs.map(({ h, st }) => ({ at: Model.mins(st.info.time) ?? 1e4, w: st.state === "done" ? 3 : st.state === "optional" ? 2 : st.state === "urgent" ? 0 : 1, p: 5,
          html: Widgets.habitRow(h, st, { dismissible: true, showStreak: true }) })))
        .sort((a, b) => (a.w >= 2) - (b.w >= 2) || a.at - b.at || a.w - b.w || a.p - b.p);
      const doneToday = Hub.tasks().filter((t) => t.done && !t.parent && t.doneAt && dkey(new Date(t.doneAt)) === k);
      if (rows.length) html += group("Today", rows.map((r) => r.html), "", now.length + hs.filter((x) => x.st.state !== "done" && x.st.state !== "optional").length || "");
      if (!rows.length && !late.length) html += empty("sun", "All clear for today", "Add something above, or enjoy the space.");
      if (doneToday.length) {
        html += `<button class="section-label" data-toggle-done style="width:calc(100% - 4px);text-align:left">${icon(showDoneToday ? "down" : "right", "sm")}<span>Done today</span><span class="count">${doneToday.length}</span></button>`;
        if (showDoneToday) html += `<div class="list">${doneToday.map((t) => Widgets.taskRow(t, ctx())).join("")}</div>`;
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
    } else if (view === "done") {
      const ts = list();
      const byDay = new Map();
      for (const t of ts) { const d = t.doneAt ? dkey(new Date(t.doneAt)) : "earlier"; if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(t); }
      for (const [d, rows] of byDay) html += group(d === "earlier" ? "Earlier" : dayLabel(d), rows.map((t) => Widgets.taskRow(t, ctx())), "", rows.length);
      if (ts.length) html += `<div style="padding:18px 0"><button class="btn ghost block" data-clear>${icon("trash", "sm")} Clear completed</button></div>`;
      else html += empty("done", "Nothing completed yet", "Finished tasks land here.");
    } else if (view.startsWith("project:")) {
      const p = project(view.slice(8));
      if (!p) { view = "today"; return render(); }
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
      html += `<div style="display:flex;gap:8px;padding:18px 0"><button class="btn ghost sm" data-newsection>${icon("plus", "sm")} Section</button>
        <button class="btn ghost sm" data-editproject>${icon("edit", "sm")} Edit project</button></div>`;
    } else {
      const ts = list();
      html += ts.length ? `<div class="list" style="margin-top:14px">${ts.map((t) => withKids(t)).join("")}</div>`
        : empty("inbox", "Inbox zero", "Tasks without a project collect here.");
    }
    el.innerHTML = html;
    renderSelectBar();
  }
  const empty = (ic, h, p) => `<div class="empty">${icon(ic)}<h3>${esc(h)}</h3><p>${esc(p)}</p></div>`;

  function render() {
    renderTabs(); renderHead(); renderList();
  }

  // ---- quick add: live highlighting of what's understood ----------------------------------------
  const KIND_COLOR = { date: "blue", time: "blue", repeat: "violet", dur: "amber", project: "teal", tag: "teal" };
  function parseNow() {
    return Model.parseQuick($("#quick").value, { today: today() });
  }
  function paintQuick() {
    const text = $("#quick").value, r = parseNow();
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
    const b = [];
    if (r.due) b.push(`<span class="badge c-blue">${icon("calendar")}${esc(dayLabel(r.due))}${r.time ? " " + esc(shortClock(r.time)) : ""}</span>`);
    else if (r.time) b.push(`<span class="badge c-blue">${icon("clock")}${esc(shortClock(r.time))}</span>`);
    if (r.repeat) b.push(`<span class="badge c-violet">${icon("repeat")}${esc(Model.repeatLabel(r.repeat))}</span>`);
    if (r.dur) b.push(`<span class="badge c-amber">${icon("hourglass")}${minsLabel(r.dur)}</span>`);
    if (r.prio && r.prio < 4) b.push(`<span class="badge c-${Model.PRIO_COLOR[r.prio]}">${icon("flag")}P${r.prio}</span>`);
    if (r.project) {
      const ex = projects().find((p) => p.name.toLowerCase() === r.project.toLowerCase());
      b.push(`<span class="badge c-teal">${icon("hash")}${esc(ex ? ex.name : r.project)}${ex ? "" : " · new"}</span>`);
    }
    for (const g of r.tags) b.push(`<span class="badge c-teal">@${esc(g)}</span>`);
    $("#parse").innerHTML = text.trim() ? b.join("")
      : document.activeElement === $("#quick") ? `<div class="hint">Try “lab report tomorrow 5pm #school !high”</div>` : "";
  }
  function ensureProject(name) {
    const ex = projects().find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (ex) return ex.id;
    const colors = ["blue", "violet", "amber", "teal"];
    const p = { id: Hub.uid("p"), name: name[0].toUpperCase() + name.slice(1), color: colors[projects().length % 4], sections: [] };
    Hub.todo.setSetting("projects", [...(Hub.todo.doc.settings.projects || []), p]);
    return p.id;
  }
  function addFromQuick(extra = {}) {
    const raw = $("#quick").value.trim();
    if (!raw) return;
    const r = parseNow();
    const title = r.title || raw;
    const t = { id: Hub.uid("t"), title: title.slice(0, 300), notes: "", done: false, doneAt: 0, due: r.due, time: r.time, dur: r.dur || 0,
                prio: r.prio || 4, tags: r.tags, repeat: r.repeat, project: "", section: "", parent: "", order: Date.now(), createdAt: Date.now() };
    if (r.project) t.project = ensureProject(r.project);
    else if (view.startsWith("project:")) t.project = view.slice(8);
    if (!t.due && view === "today") t.due = tk();
    Object.assign(t, extra);
    Hub.putTask(t, `Add ${t.title.slice(0, 40)}`);
    $("#quick").value = ""; paintQuick();
    haptic(6);
    $("#quick").focus();
    render();
    const where = t.due ? dayLabel(t.due) : t.project ? project(t.project).name : "Inbox";
    toast(`Added · ${where}`, () => { Hub.todo.remove(t.id, "Undo add"); render(); });
  }

  // ---- task editor ------------------------------------------------------------------------------
  function editTask(id) {
    const orig = Hub.todo.get(id);
    if (!orig) return;
    const t = JSON.parse(JSON.stringify(orig));
    t.prio = Model.prioOf(t);
    const ps = projects();
    const kidsHTML = () => Model.childrenOf(Hub.tasks(), t.id).map((k) => `
      <div class="row" style="padding:9px 12px"><button class="check c-gray ${k.done ? "on" : ""}" data-subdone="${k.id}" aria-label="Complete">${icon("check")}</button>
        <div class="row-body"><div class="row-title" style="${k.done ? "color:var(--text-3);text-decoration:line-through" : ""}">${esc(k.title)}</div></div>
        <div class="tail"><button class="icon-btn" data-subdel="${k.id}" aria-label="Delete subtask">${icon("x", "sm")}</button></div></div>`).join("");
    const secOptions = (pid) => {
      const p = ps.find((x) => x.id === pid);
      return `<option value="">No section</option>` + (p ? (p.sections || []).map((s) => `<option ${s === t.section ? "selected" : ""}>${esc(s)}</option>`).join("") : "");
    };
    openSheet(t.parent ? "Subtask" : "Task", `
      <div class="stack">
        <input class="input" id="e-title" value="${esc(t.title)}" maxlength="300" placeholder="Title" style="font-size:17px;font-weight:550">
        <textarea class="input" id="e-notes" placeholder="Notes" maxlength="4000">${esc(t.notes || "")}</textarea>
        <div class="row-fields">
          <label class="field"><span>Date</span><input class="input mono" type="date" id="e-due" value="${esc(t.due || "")}"></label>
          <label class="field"><span>Time</span><input class="input mono" type="time" id="e-time" value="${esc(t.time || "")}"></label>
        </div>
        <div class="field"><span>Duration</span><div class="chips" id="e-dur">${[0, 15, 30, 60, 120].map((m) => `<button type="button" class="chip c-amber ${(t.dur || 0) === m ? "on" : ""}" data-m="${m}">${m ? minsLabel(m) : "None"}</button>`).join("")}</div></div>
        <div class="field"><span>Priority</span><div class="seg full" id="e-prio">${[1, 2, 3, 4].map((p) => `<button type="button" class="c-${Model.PRIO_COLOR[p]} ${t.prio === p ? "on" : ""}" data-p="${p}"><span style="color:var(--accent)">${icon("flag", "sm")}</span>&nbsp;P${p}</button>`).join("")}</div></div>
        ${t.parent ? "" : `<div class="row-fields">
          <label class="field"><span>Project</span><select class="input" id="e-project"><option value="">Inbox</option>${ps.map((p) => `<option value="${p.id}" ${p.id === t.project ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
          <label class="field"><span>Section</span><select class="input" id="e-section">${secOptions(t.project)}</select></label>
        </div>`}
        <label class="field"><span>Repeat</span><input class="input" id="e-repeat" placeholder="e.g. every weekday" value="${esc(t.repeat ? Model.repeatLabel(t.repeat).toLowerCase().replace(" after done", " after completion") : "")}">
          <div class="help" id="e-repeat-label" style="margin:6px 2px 0">${t.repeat ? esc(Model.repeatLabel(t.repeat)) : "Doesn't repeat"}</div></label>
        ${t.parent ? "" : `<div class="field"><span>Subtasks</span><div class="list" id="e-kids">${kidsHTML()}</div>
          <form id="e-addkid" style="margin-top:8px"><input class="input" id="e-kid" placeholder="Add a subtask" enterkeyhint="done"></form></div>`}
        <button class="btn danger block" id="e-del">${icon("trash", "sm")} Delete ${t.parent ? "subtask" : "task"}</button>
      </div>`, (el) => {
      el.querySelector(".sheet-head h2").insertAdjacentHTML("afterend", `<button class="btn sm" id="e-save">Save</button>`);

      $("#e-dur", el).onclick = (e) => { const b = e.target.closest("[data-m]"); if (!b) return; t.dur = +b.dataset.m; $$("#e-dur .chip", el).forEach((x) => x.classList.toggle("on", x === b)); };
      $("#e-prio", el).onclick = (e) => { const b = e.target.closest("[data-p]"); if (!b) return; t.prio = +b.dataset.p; $$("#e-prio button", el).forEach((x) => x.classList.toggle("on", x === b)); };
      const pj = $("#e-project", el);
      if (pj) pj.onchange = () => { t.project = pj.value; t.section = ""; $("#e-section", el).innerHTML = secOptions(pj.value); };
      const rep = $("#e-repeat", el);
      let repeat = t.repeat || null;
      rep.oninput = () => {
        const v = rep.value.trim();
        repeat = v ? Model.parseQuick(/^every|daily|weekly|monthly|yearly|weekday/i.test(v) ? v : "every " + v, { today: today() }).repeat : null;
        $("#e-repeat-label", el).textContent = v ? (repeat ? Model.repeatLabel(repeat) : "Not understood - try “every 2 weeks”") : "Doesn't repeat";
      };
      const kids = $("#e-kids", el);
      if (kids) kids.onclick = (e) => {
        const d = e.target.closest("[data-subdone]"), x = e.target.closest("[data-subdel]");
        if (d) { const k = Hub.todo.get(d.dataset.subdone); Hub.completeTask(k.id, !k.done); }
        if (x) Hub.removeTask(x.dataset.subdel);
        kids.innerHTML = kidsHTML(); render();
      };
      const addKid = $("#e-addkid", el);
      if (addKid) addKid.onsubmit = (e) => {
        e.preventDefault();
        const v = $("#e-kid", el).value.trim(); if (!v) return;
        const r = Model.parseQuick(v, { today: today() });
        Hub.putTask({ id: Hub.uid("t"), title: r.title || v, notes: "", done: false, doneAt: 0, due: r.due || "", time: r.time || "", dur: r.dur || 0, prio: r.prio || 4,
                      tags: r.tags, parent: t.id, project: t.project || "", section: t.section || "", order: Date.now(), createdAt: Date.now() }, `Add subtask ${v.slice(0, 30)}`);
        $("#e-kid", el).value = ""; kids.innerHTML = kidsHTML(); render();
      };
      $("#e-save", el).onclick = () => {
        const title = $("#e-title", el).value.trim();
        if (!title) { $("#e-title", el).focus(); return; }
        Object.assign(t, { title, notes: $("#e-notes", el).value.trim(), due: $("#e-due", el).value || "", time: $("#e-time", el).value || "", repeat });
        if (pj) t.section = $("#e-section", el).value;
        if (t.repeat && !t.due) t.due = Model.firstDue(t.repeat, tk());
        // keep what ATOM / other devices added meanwhile, change only what this sheet edits
        const live = Hub.todo.get(id) || orig;
        Hub.putTask(Object.assign({}, live, t, { done: live.done, doneAt: live.doneAt }), `Edit ${title.slice(0, 40)}`);
        closeSheet(); render();
      };
      $("#e-del", el).onclick = () => { closeSheet(); del(id); };
    });
  }

  // ---- actions ----------------------------------------------------------------------------------
  function complete(id) {
    const t = Hub.todo.get(id);
    if (!t) return;
    const done = !t.done;
    const r = Hub.completeTask(id, done);
    haptic(done ? 10 : 5);
    // let the check fill before the row leaves the list
    const row = $(`.swipe[data-id="${id}"] .check`);
    if (row && done) row.classList.add("on");
    setTimeout(render, done ? 260 : 0);
    if (!r) return;
    const msg = r.next ? `Next: ${dayLabel(r.next)}` : done ? "Completed" : "Reopened";
    toast(msg, () => { r.undo(); render(); });
  }
  function del(id) {
    const t = Hub.todo.get(id);
    const r = Hub.removeTask(id);
    if (!r) return;
    render();
    toast(`Deleted “${t.title.slice(0, 28)}${t.title.length > 28 ? "…" : ""}”`, () => { r.undo(); render(); });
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
      <button ${dis} data-bulk="delete" style="color:var(--red)">${icon("trash", "sm")}</button>
      <button class="icon-btn" data-bulk="close" aria-label="Done selecting">${icon("x", "sm")}</button>`;
  }
  function bulk(change, label) {
    const ids = [...selected], before = ids.map((id) => JSON.parse(JSON.stringify(Hub.todo.get(id)))).filter(Boolean);
    for (const id of ids) { const t = Hub.todo.get(id); if (t) change(t); }
    setSelecting(false);
    toast(`${label} · ${ids.length} task${ids.length === 1 ? "" : "s"}`, () => { before.forEach((t) => Hub.putTask(t, "Undo")); render(); });
  }
  function bulkAction(kind) {
    if (kind === "close") return setSelecting(false);
    if (!selected.size) return;
    if (kind === "done") return bulk((t) => Hub.completeTask(t.id, true), "Completed");
    if (kind === "delete") {
      const copies = [...selected].map((id) => JSON.parse(JSON.stringify(Hub.todo.get(id)))).filter(Boolean);
      [...selected].forEach((id) => Hub.removeTask(id));
      const n = copies.length; setSelecting(false);
      return toast(`Deleted ${n} task${n === 1 ? "" : "s"}`, () => { copies.forEach((c) => Hub.todo.put(c, "Undo delete")); render(); });
    }
    const menu = (title, items, apply) => openSheet(title, `<div class="menu">${items.map(([v, label, cls]) => `<button data-v="${esc(v)}" class="${cls || ""}">${label}</button>`).join("")}</div>`,
      (el) => { $(".menu", el).onclick = (e) => { const b = e.target.closest("[data-v]"); if (!b) return; closeSheet(); apply(b.dataset.v); }; });
    if (kind === "date") {
      const k = tk(), nextMon = dkey(addDays(Kit.startOfWeek(today(), 1), 7));
      return menu("Reschedule", [[k, `${icon("sun")}Today`], [Model.addKey(k, 1), `${icon("arrow")}Tomorrow`], [nextMon, `${icon("upcoming")}Next week`], ["", `${icon("x")}No date`]],
        (v) => bulk((t) => Hub.putTask(Object.assign(t, { due: v })), v ? `Moved to ${dayLabel(v)}` : "Date removed"));
    }
    if (kind === "prio") return menu("Priority", [1, 2, 3, 4].map((p) => [p, `<span class="c-${Model.PRIO_COLOR[p]}" style="color:var(--accent)">${icon("flag")}</span>Priority ${p}`]),
      (v) => bulk((t) => Hub.putTask(Object.assign(t, { prio: +v })), `P${v}`));
    if (kind === "move") return menu("Move to", [["", `${icon("inbox")}Inbox`]].concat(projects().map((p) => [p.id, `<span class="c-${p.color}" style="width:18px;display:grid;place-items:center"><span style="width:9px;height:9px;border-radius:3px;background:var(--accent)"></span></span>${esc(p.name)}`])),
      (v) => bulk((t) => Hub.putTask(Object.assign(t, { project: v, section: "" })), v ? `Moved to ${project(v).name}` : "Moved to Inbox"));
  }

  // ---- projects -----------------------------------------------------------------------------------
  function saveProjects(list) { Hub.todo.setSetting("projects", list); }
  function editProject(id) {
    const all = Hub.todo.doc.settings.projects || [];
    const p = id ? JSON.parse(JSON.stringify(all.find((x) => x.id === id))) : { id: Hub.uid("p"), name: "", color: "blue", sections: [] };
    openSheet(id ? "Edit project" : "New project", `
      <div class="stack">
        <label class="field"><span>Name</span><input class="input" id="p-name" value="${esc(p.name)}" placeholder="School, Home, Work…" autofocus></label>
        <div class="field"><span>Colour</span><div class="swatches" id="p-color">${["blue", "violet", "amber", "teal", "red"].map((c) => `<button type="button" class="swatch c-${c} ${p.color === c ? "on" : ""}" data-c="${c}" aria-label="${c}">${icon("check", "sm")}</button>`).join("")}</div></div>
        ${id ? `<label class="field"><span>Sections (one per line)</span><textarea class="input" id="p-secs">${esc((p.sections || []).join("\n"))}</textarea></label>` : ""}
        <div style="display:flex;gap:8px"><button class="btn" id="p-save" style="flex:1">Save</button>${id ? `<button class="btn danger" id="p-del">${icon("trash", "sm")}</button>` : ""}</div>
      </div>`, (el) => {
      $("#p-color", el).onclick = (e) => { const b = e.target.closest("[data-c]"); if (!b) return; p.color = b.dataset.c; $$(".swatch", el).forEach((x) => x.classList.toggle("on", x === b)); };
      $("#p-save", el).onclick = () => {
        p.name = $("#p-name", el).value.trim(); if (!p.name) return $("#p-name", el).focus();
        const secs = $("#p-secs", el);
        if (secs) p.sections = [...new Set(secs.value.split("\n").map((s) => s.trim()).filter(Boolean))];
        saveProjects(id ? all.map((x) => x.id === id ? p : x) : [...all, p]);
        closeSheet(); view = "project:" + p.id; render();
      };
      const d = $("#p-del", el);
      if (d) d.onclick = () => {
        const n = Hub.tasks().filter((t) => t.project === id && !t.done).length;
        if (n && !d.dataset.armed) { d.dataset.armed = "1"; d.innerHTML = `${icon("trash", "sm")} ${n} open task${n === 1 ? "" : "s"} go to Inbox`; return; }
        Hub.tasks().filter((t) => t.project === id).forEach((t) => Hub.putTask(Object.assign(t, { project: "", section: "" })));
        saveProjects(all.filter((x) => x.id !== id));
        closeSheet(); view = "inbox"; render();
      };
    });
  }
  function projectPicker() {
    openSheet("Projects", `<div class="menu">${projects().map((p) => `<button data-v="project:${p.id}" class="c-${p.color}"><span style="width:18px;display:grid;place-items:center"><span style="width:9px;height:9px;border-radius:3px;background:var(--accent)"></span></span>${esc(p.name)}<span class="faint mono" style="margin-left:auto;font-size:12px">${counts().project(p.id) || ""}</span></button>`).join("")}
      <button data-v="new">${icon("plus")}New project</button></div>`, (el) => {
      $(".menu", el).onclick = (e) => { const b = e.target.closest("[data-v]"); if (!b) return; closeSheet(); if (b.dataset.v === "new") editProject(null); else setView(b.dataset.v); };
    });
  }
  function addSection(name) {
    const id = view.slice(8);
    const all = Hub.todo.doc.settings.projects || [];
    saveProjects(all.map((p) => p.id === id ? Object.assign({}, p, { sections: [...new Set([...(p.sections || []), name])] }) : p));
  }

  function setView(v) {
    if (v === "projects") return projectPicker();
    view = v; try { localStorage.setItem("todo.view", v); } catch (e) { /* */ }
    if (selecting) setSelecting(false);
    render(); scrollTo({ top: 0 });
  }

  // ---- wiring -------------------------------------------------------------------------------------
  function settings() {
    Hub.settingsSheet({ extra: `
      <div><div class="section-label" style="margin-top:4px">Quick add</div>
        <div class="help">Dates: today, tomorrow, fri, next week, dec 3, in 3 days · times: 5pm, at 9, 17:30 · repeats: every weekday, every 3 days after completion, first monday of the month · <b>#project</b> · <b>@tag</b> · priority: !high, !2, p3 · length: 30m, 1h.</div></div>` });
  }
  function bind() {
    $("#plus").innerHTML = icon("plus");
    $("#btn-select").innerHTML = icon("select");
    $("#btn-settings").innerHTML = icon("settings");
    $("#btn-settings").onclick = settings;
    $("#btn-select").onclick = () => setSelecting(!selecting);
    const q = $("#quick");
    q.addEventListener("input", paintQuick);
    q.addEventListener("focus", paintQuick);
    q.addEventListener("blur", () => setTimeout(paintQuick, 150));
    q.addEventListener("scroll", () => { $("#mirror").scrollLeft = q.scrollLeft; });
    $("#composer").onsubmit = (e) => { e.preventDefault(); addFromQuick(); };
    document.addEventListener("click", (e) => {
      const v = e.target.closest("[data-view]");
      if (v) return setView(v.dataset.view);
      if (e.target.closest("[data-newproject]")) return editProject(null);
      if (e.target.closest("[data-editproject]")) return editProject(view.slice(8));
      if (e.target.closest("[data-newsection]")) {
        return openSheet("New section", `<form id="ns" class="stack"><input class="input" id="ns-name" placeholder="Section name" autofocus><button class="btn">Add section</button></form>`,
          (el) => { $("#ns", el).onsubmit = (ev) => { ev.preventDefault(); const n = $("#ns-name", el).value.trim(); if (n) addSection(n); closeSheet(); render(); }; });
      }
      const bb = e.target.closest("[data-bulk]");
      if (bb) return bulkAction(bb.dataset.bulk);
    });
    const listEl = $("#list");
    Widgets.bindHabitRows(listEl, render);
    Kit.bindSwipes(listEl, (id, act, el) => {
      if (el.dataset.kind === "habit") {
        const h = Hub.habits.doc.habits[id];
        const r = Widgets.restDay(h, tk());
        render(); toast(`${h.name}: rest day`, () => { r.undo(); render(); });
        return;
      }
      if (act === "delete") del(id);
    });
    listEl.addEventListener("click", (e) => {
      const s = e.target.closest("[data-sel]");
      if (s) { const id = s.dataset.sel; selected.has(id) ? selected.delete(id) : selected.add(id); haptic(4); return renderList(); }
      const d = e.target.closest("[data-done]");
      if (d) return complete(d.dataset.done);
      const x = e.target.closest("[data-del]");
      if (x) return del(x.dataset.del);
      const o = e.target.closest("[data-open]");
      if (o) {
        if (selecting) { const id = o.dataset.open; selected.has(id) ? selected.delete(id) : selected.add(id); return renderList(); }
        return editTask(o.dataset.open);
      }
      const ho = e.target.closest("[data-habit-open]");
      if (ho) return Widgets.habitSheet(Hub.habits.doc.habits[ho.dataset.habitOpen], tk(), render);
      if (e.target.closest("[data-toggle-done]")) { showDoneToday = !showDoneToday; return renderList(); }
      if (e.target.closest("[data-clear]")) {
        const done = Hub.tasks().filter((t) => t.done), copies = done.map((t) => JSON.parse(JSON.stringify(t)));
        done.forEach((t) => Hub.todo.remove(t.id, "Clear completed"));
        render();
        return toast(`Cleared ${done.length}`, () => { copies.forEach((c) => Hub.todo.put(c, "Undo clear")); render(); });
      }
      const ao = e.target.closest("[data-addon]");
      if (ao) { $("#quick").value = `${$("#quick").value.trim()} ${dayLabel(ao.dataset.addon).toLowerCase() === "today" ? "today" : ao.dataset.addon} `.trimStart(); paintQuick(); $("#quick").focus(); return; }
      const as = e.target.closest("[data-addsec]");
      if (as) {
        const name = as.dataset.addsec;
        openSheet(`Add to ${name}`, `<form id="as" class="stack"><input class="input" id="as-t" placeholder="Task" autofocus><button class="btn">Add</button></form>`, (el) => {
          $("#as", el).onsubmit = (ev) => { ev.preventDefault(); const v = $("#as-t", el).value; if (!v.trim()) return; $("#quick").value = v; addFromQuick({ section: name }); closeSheet(); };
        });
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.target.matches("input, textarea, select") || Kit.sheetOpen) return;
      if (e.key === "n" || e.key === "/") { e.preventDefault(); $("#quick").focus(); }
      if (e.key === "Escape" && selecting) setSelecting(false);
    });
    // the day can roll over while the app stays open
    let day = tk();
    setInterval(() => { if (tk() !== day) { day = tk(); render(); } }, 30000);
    setInterval(() => { if (view === "today" && !Kit.sheetOpen && !selecting) renderList(); }, 60000);   // nudges age in
  }

  bind();
  Hub.init("todo", (app, statusOnly) => { if (statusOnly) return; if (!Kit.sheetOpen) render(); });
  render();
  Kit.loadHabitIcons();
  Kit.onHabitIcons(render);
  Kit.registerSW();
})();
