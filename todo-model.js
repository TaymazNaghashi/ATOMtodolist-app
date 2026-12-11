/* To-do only rules, no DOM: the filter query language and reminders. The rules every app shares
 * (quick add, repeats, task views) stay in model.js. Runs in the browser (window.TodoModel) and in
 * Node (web/kit/test_todo.js). atom_todos.py has the same reminder rules for the laptop.
 *
 * Filter queries (Todoist-style):
 *   today  overdue  tomorrow  "no date"  "7 days" / "next 7 days" / "N days"  recurring  deadline
 *   blocked  subtask  partial  p1..p4  #project name  @tag  search: words  plain words (title / notes)
 *   combined with & (and), | (or), ! (not) and parentheses; keywords next to each other are ANDed
 *   ("p1 today"). Done tasks never match. */
(function (root) {
  "use strict";
  const M = typeof Model !== "undefined" ? Model     // Node (the tests): the kit's model.js, kept as parts
    : require("../../../tools/assemble.js").load(require("path").join(__dirname, "../../../kit/src/model"));

  // ---- filters ------------------------------------------------------------------------------------
  const norm = (s) => String(s || "").toLowerCase().replace(/[\s_-]+/g, " ").trim();
  function keyword(word, ctx) {
    const w = norm(word), k = ctx.todayKey;
    const byId = ctx.byId;
    let m;
    if (w === "today") return (t) => !!t.due && t.due <= k;
    if (w === "overdue") return (t) => !!t.due && t.due < k;
    if (w === "tomorrow") return (t) => t.due === M.addKey(k, 1);
    if (w === "no date" || w === "nodate" || w === "no due date") return (t) => !t.due;
    if (w === "recurring" || w === "repeating") return (t) => !!t.repeat;
    if (w === "deadline" || w === "has deadline") return (t) => !!t.deadline;
    if (w === "partial") return (t) => !!t.partial;
    if (w === "subtask" || w === "subtasks") return (t) => !!t.parent;
    if (w === "blocked") return (t) => byId ? M.isBlocked(t, byId) : (t.blockedBy || []).length > 0;
    if (w === "no project" || w === "inbox") return (t) => !t.project;
    if ((m = /^(?:next )?(\d+) days?$/.exec(w))) { const end = M.addKey(k, +m[1] - 1); return (t) => !!t.due && t.due >= k && t.due <= end; }
    if ((m = /^p([1-4])$/.exec(w))) return (t) => M.prioOf(t) === +m[1];
    return null;
  }
  function term(text, ctx) {
    const raw = text.trim();
    if (!raw) return null;
    if (/^search:/i.test(raw)) { const q = norm(raw.slice(7)); return (t) => norm(t.title + " " + (t.notes || "")).includes(q); }
    if (raw[0] === "#") {
      const name = norm(raw.slice(1));
      const ids = new Set((ctx.projects || []).filter((p) => norm(p.name) === name || norm(p.name).replace(/ /g, "") === name.replace(/ /g, "")).map((p) => p.id));
      return (t) => ids.has(t.project);
    }
    if (raw[0] === "@") { const tag = norm(raw.slice(1)); return (t) => (t.tags || []).some((g) => norm(g) === tag); }
    const whole = keyword(raw, ctx);
    if (whole) return whole;
    // several keywords in a row ("p1 today", "@errands today") are ANDed; anything else is a search
    const words = raw.split(/\s+/);
    const parts = words.map((w) => (w[0] === "@" || w[0] === "#") ? term(w, ctx) : keyword(w, ctx));
    if (words.length > 1 && parts.every(Boolean)) return (t) => parts.every((f) => f(t));
    const q = norm(raw);
    return (t) => norm(t.title + " " + (t.notes || "")).includes(q);
  }
  /* -> {test(task), error} ; error is a short sentence when the query can't be read */
  function compileFilter(query, ctx = {}) {
    const src = String(query || "");
    const toks = [];
    let buf = "";
    for (const ch of src) {
      if ("&|!()".includes(ch)) { if (buf.trim()) toks.push({ t: "term", v: buf }); buf = ""; toks.push({ t: ch }); }
      else buf += ch;
    }
    if (buf.trim()) toks.push({ t: "term", v: buf });
    let i = 0;
    const fail = (msg) => { throw new Error(msg); };
    function primary() {
      const tok = toks[i];
      if (!tok) return fail(i ? `Something is missing after ${toks[i - 1].t === "term" ? "that" : toks[i - 1].t}` : "Type a filter");
      if (tok.t === "!") { i++; const f = primary(); return (t) => !f(t); }
      if (tok.t === "(") { i++; const f = or(); if (!toks[i] || toks[i].t !== ")") fail("A bracket isn't closed"); i++; return f; }
      if (tok.t === "term") { i++; return term(tok.v, ctx); }
      return fail(`Something is missing after ${toks[i - 1] ? toks[i - 1].t : "the start"}`);
    }
    function and() {
      let f = primary();
      while (toks[i] && (toks[i].t === "&" || toks[i].t === "!" || toks[i].t === "(" || toks[i].t === "term")) {
        if (toks[i].t === "&") i++;
        const g = primary(), prev = f;
        f = (t) => prev(t) && g(t);
      }
      return f;
    }
    function or() {
      let f = and();
      while (toks[i] && toks[i].t === "|") { i++; const g = and(), prev = f; f = (t) => prev(t) || g(t); }
      return f;
    }
    try {
      const f = or();
      if (i < toks.length) fail(toks[i].t === ")" ? "There's an extra )" : "That filter can't be read");
      return { test: (t) => !t.done && !t.deleted && f(t), error: "" };
    } catch (e) {
      return { test: () => false, error: e.message };
    }
  }

  // ---- reminders ------------------------------------------------------------------------------------
  /* reminders: [{at: ms} | {offsetMin: n (before the task's date + time; 9:00 when it has no time)}, firedAt?] */
  function reminderTime(t, r) {
    if (r.at) return +r.at;
    if (r.offsetMin == null || !t.due) return null;
    const d = M.parseKey(t.due), m = M.mins(t.time) ?? 9 * 60;
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), Math.floor(m / 60), m % 60).getTime() - r.offsetMin * 60000;
  }
  /* reminders that should fire now: due, not fired, at most `stale` ms late (a laptop that was asleep
     all night doesn't fire yesterday's reminders) */
  function dueReminders(tasks, now = Date.now(), stale = 6 * 3600e3) {
    const out = [];
    for (const t of tasks) {
      if (!t || t.done || t.deleted || !Array.isArray(t.reminders)) continue;
      t.reminders.forEach((r, i) => {
        if (!r || r.firedAt) return;
        const at = reminderTime(t, r);
        if (at != null && at <= now && now - at <= stale) out.push({ task: t, i, at });
      });
    }
    return out.sort((a, b) => a.at - b.at);
  }
  /* the next reminder still to come, for the editor's label */
  function nextReminder(t, now = Date.now()) {
    let best = null;
    for (const r of t.reminders || []) { const at = reminderTime(t, r); if (at != null && !r.firedAt && at > now && (best == null || at < best)) best = at; }
    return best;
  }
  /* a repeating task moved on: offset reminders arm again for the new date, one-off times are dropped */
  const rearm = (reminders) => (reminders || []).filter((r) => r && r.offsetMin != null).map((r) => ({ offsetMin: r.offsetMin }));
  const snooze = (t, i, minutes, now = Date.now()) => {
    const rs = (t.reminders || []).map((r, j) => (j === i ? Object.assign({}, r, { firedAt: now }) : r));
    rs.push({ at: now + minutes * 60000 });
    return rs;
  };

  const api = { compileFilter, reminderTime, dueReminders, nextReminder, rearm, snooze };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.TodoModel = api;
})(typeof window !== "undefined" ? window : globalThis);
