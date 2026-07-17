"use strict";
/* Movie Log — offline-first movie tracker. Data lives in localStorage on this device. */

const LS_DATA = "movielog.v1";
const LS_THEME = "movielog.theme";
const DEFAULT_PLATFORMS = ["Plex", "Netflix", "Theater", "Prime", "Disney+", "Other"];

/* ---------------- state & storage ---------------- */
let movies = [];      // {id,title,rating(1-5|null),platform,notes,timesWatched,watches:[iso…] sorted}
let watchlist = [];   // {id,title,added(iso)}
let editingId = null;
let rangeSel = { kind: "all" };   // {kind:"all"} | {kind:"months",n} | {kind:"year",y}
let currentTab = "log";
let searchQ = "";
let movieYearSel = "all";     // "all" | "2026" | …
let movieRatingSel = "any";   // "any" | 1-5 | "none"

function load() {
  try {
    const raw = localStorage.getItem(LS_DATA);
    if (raw) {
      const d = JSON.parse(raw);
      movies = d.movies || [];
      watchlist = d.watchlist || [];
      return;
    }
  } catch (e) { /* corrupted store — start fresh */ }
  movies = [];
  watchlist = [];
}
function save() {
  localStorage.setItem(LS_DATA, JSON.stringify({ v: 1, movies, watchlist }));
}
function uid() {
  return (crypto.randomUUID ? crypto.randomUUID() : "id-" + Date.now() + "-" + Math.random().toString(36).slice(2));
}

/* ---------------- derived data ---------------- */
const lastWatched = (m) => m.watches[m.watches.length - 1];
const firstWatched = (m) => m.watches[0];
const normTitle = (t) => t.toLowerCase().replace(/\s+/g, " ").trim();
const findMovie = (title) => movies.find((m) => normTitle(m.title) === normTitle(title));

function inRange(dateISO) {
  if (rangeSel.kind === "months") {
    const d = new Date();
    d.setMonth(d.getMonth() - rangeSel.n);
    return dateISO >= d.toISOString().slice(0, 10);
  }
  if (rangeSel.kind === "year") return dateISO.slice(0, 4) === rangeSel.y;
  return true;
}

/* ---------------- formatting ---------------- */
const fmtInt = (n) => n.toLocaleString("en-NZ");
const fmtNZDate = (iso) => { const [y, m, d] = iso.split("-"); return `${d}/${m}/${y}`; };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_FULL = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const fmtMonth = (key) => { const [y, m] = key.split("-"); return MONTHS[+m - 1] + " " + y.slice(2); };
const starStr = (n) => "★".repeat(n);
function todayISO() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

/* ---------------- tiny DOM helpers ---------------- */
const $ = (s) => document.querySelector(s);
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
const SVGNS = "http://www.w3.org/2000/svg";
function sv(tag, attrs) {
  const n = document.createElementNS(SVGNS, tag);
  for (const k in attrs || {}) n.setAttribute(k, attrs[k]);
  return n;
}
let toastTimer = null;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2400);
}

/* ---------------- tabs ---------------- */
function switchTab(name) {
  currentTab = name;
  document.querySelectorAll(".tab").forEach((s) => { s.hidden = s.id !== "tab-" + name; });
  document.querySelectorAll(".tabbar button").forEach((b) => b.classList.toggle("on", b.dataset.tab === name));
  if (name === "movies") renderMovies();
  if (name === "watchlist") renderWatchlist();
  if (name === "dash") renderDash();
  if (name === "data") renderData();
  if (name === "log" && !editingId) prepLogForm();
  window.scrollTo(0, 0);
}

/* ---------------- log / edit form ---------------- */
function platformsByUse() {
  const count = {};
  for (const m of movies) if (m.platform) count[m.platform] = (count[m.platform] || 0) + 1;
  const used = Object.keys(count).sort((a, b) => count[b] - count[a]);
  const rest = DEFAULT_PLATFORMS.filter((p) => !used.some((u) => u.toLowerCase() === p.toLowerCase()));
  return used.concat(rest).slice(0, 6);
}

function setStars(v) {
  document.querySelectorAll("#starSeg button").forEach((b) => {
    b.classList.toggle("lit", v != null && +b.dataset.v <= v);
    b.setAttribute("aria-checked", +b.dataset.v === v ? "true" : "false");
  });
  $("#starSeg").dataset.value = v ?? "";
}
const getStars = () => ($("#starSeg").dataset.value ? +$("#starSeg").dataset.value : null);

function renderPlatformChips(selected) {
  const box = $("#platSeg");
  box.textContent = "";
  const opts = platformsByUse();
  if (selected && !opts.some((p) => p.toLowerCase() === selected.toLowerCase())) opts.unshift(selected);
  for (const p of opts.slice(0, 7)) {
    const b = el("button", null, p);
    b.type = "button";
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", selected && p.toLowerCase() === selected.toLowerCase() ? "true" : "false");
    b.addEventListener("click", () => {
      const on = b.getAttribute("aria-checked") === "true";
      box.querySelectorAll("button").forEach((x) => x.setAttribute("aria-checked", "false"));
      if (!on) b.setAttribute("aria-checked", "true");   // tap again to clear
    });
    box.appendChild(b);
  }
}
function getPlatform() {
  const b = document.querySelector('#platSeg button[aria-checked="true"]');
  return b ? b.textContent : "";
}

function renderTitleList() {
  const dl = $("#titleList");
  dl.textContent = "";
  const titles = new Set();
  for (const w of watchlist) titles.add(w.title);
  for (const m of movies) titles.add(m.title);
  for (const t of titles) {
    const o = document.createElement("option");
    o.value = t;
    dl.appendChild(o);
  }
}

function prepLogForm(prefillTitle) {
  editingId = null;
  $("#logTitle").textContent = "Log a movie";
  $("#saveBtn").textContent = "Save";
  $("#cancelEditBtn").hidden = true;
  $("#deleteBtn").hidden = true;
  $("#editExtra").hidden = true;
  $("#logForm").reset();
  $("#mDate").value = todayISO();
  $("#mTitle").value = prefillTitle || "";
  $("#mNotes").value = "";
  $("#notesField").hidden = true;
  $("#notesToggle").hidden = false;
  setStars(null);
  renderPlatformChips("");
  renderTitleList();
  updateRewatchHint();
}

function updateRewatchHint() {
  const hint = $("#rewatchHint");
  if (editingId) { hint.hidden = true; return; }
  const m = $("#mTitle").value.trim() ? findMovie($("#mTitle").value) : null;
  if (!m) {
    const w = $("#mTitle").value.trim() && watchlist.find((x) => normTitle(x.title) === normTitle($("#mTitle").value));
    hint.hidden = !w;
    if (w) hint.textContent = "On your watchlist — logging it will tick it off ✓";
    return;
  }
  hint.hidden = false;
  hint.textContent = `Rewatch — seen ${m.timesWatched}× · last ${fmtNZDate(lastWatched(m))}` +
    (m.rating ? ` · rated ${starStr(m.rating)}` : "");
  if (getStars() == null && m.rating) setStars(m.rating);
  if (!getPlatform() && m.platform) renderPlatformChips(m.platform);
}

function onSubmitLog(ev) {
  ev.preventDefault();
  const title = $("#mTitle").value.replace(/\s+/g, " ").trim();
  const date = $("#mDate").value;
  if (!title || !date) { toast("Add a title and date"); return; }
  const rating = getStars();
  const platform = getPlatform();
  const notes = $("#mNotes").value.trim();

  if (editingId) {
    const m = movies.find((x) => x.id === editingId);
    if (!m) return;
    let first = $("#eFirst").value || date;
    if (first > date) [first] = [date];
    const mid = m.watches.filter((d) => d > first && d < date);
    m.title = title;
    m.rating = rating;
    m.platform = platform;
    m.notes = notes;
    m.watches = [...new Set([first, ...mid, date])].sort();
    m.timesWatched = Math.max(parseInt($("#eTimes").value, 10) || 1, m.watches.length);
    save();
    toast("Movie updated");
    editingId = null;
    switchTab("movies");
    return;
  }

  const existing = findMovie(title);
  if (existing) {
    if (!existing.watches.includes(date)) existing.watches = [...existing.watches, date].sort();
    existing.timesWatched = Math.max(existing.timesWatched + 1, existing.watches.length);
    if (rating != null) existing.rating = rating;
    if (platform) existing.platform = platform;
    if (notes) existing.notes = existing.notes ? existing.notes + " — " + notes : notes;
    save();
    toast(`Rewatch logged — ${existing.title} (${existing.timesWatched}×)`);
  } else {
    movies.push({
      id: uid(), title, rating, platform, notes,
      timesWatched: 1, watches: [date],
    });
    save();
    toast(`Added — ${title}`);
  }
  const wl = watchlist.find((x) => normTitle(x.title) === normTitle(title));
  if (wl) {
    watchlist = watchlist.filter((x) => x.id !== wl.id);
    save();
    toast(`${title} logged & ticked off the watchlist ✓`);
  }
  prepLogForm();
}

function startEdit(id) {
  const m = movies.find((x) => x.id === id);
  if (!m) return;
  editingId = id;
  switchTab("log");
  $("#logTitle").textContent = "Edit movie";
  $("#saveBtn").textContent = "Save changes";
  $("#cancelEditBtn").hidden = false;
  $("#deleteBtn").hidden = false;
  $("#editExtra").hidden = false;
  $("#mTitle").value = m.title;
  $("#mDate").value = lastWatched(m);
  $("#eFirst").value = firstWatched(m);
  $("#eTimes").value = m.timesWatched;
  $("#watchDatesHint").textContent = m.watches.length > 1
    ? "Logged watch dates: " + m.watches.map(fmtNZDate).join(" · ")
    : "";
  setStars(m.rating);
  renderPlatformChips(m.platform);
  $("#mNotes").value = m.notes || "";
  const hasNotes = !!(m.notes || "").trim();
  $("#notesField").hidden = !hasNotes;
  $("#notesToggle").hidden = hasNotes;
  $("#rewatchHint").hidden = true;
  renderTitleList();
}

/* ---------------- movies list ---------------- */
function renderMovieFilters() {
  const yb = $("#yearFilters");
  yb.textContent = "";
  for (const [label, v] of [["All years", "all"], ...dataYears().map((y) => [y, y])]) {
    const btn = el("button", v === movieYearSel ? "on" : null, label);
    btn.addEventListener("click", () => { movieYearSel = v; renderMovies(); });
    yb.appendChild(btn);
  }
  const rb = $("#ratingFilters");
  rb.textContent = "";
  const rdefs = [["Any rating", "any"], ["5★", 5], ["4★", 4], ["3★", 3], ["2★", 2], ["1★", 1], ["No rating", "none"]];
  for (const [label, v] of rdefs) {
    const btn = el("button", v === movieRatingSel ? "on" : null, label);
    btn.addEventListener("click", () => { movieRatingSel = v; renderMovies(); });
    rb.appendChild(btn);
  }
}

// When a year filter is on, sort/group by each movie's latest watch inside that year.
function displayDate(m) {
  if (movieYearSel === "all") return lastWatched(m);
  return m.watches.filter((d) => d.slice(0, 4) === movieYearSel).pop();
}

function renderMovies() {
  renderMovieFilters();
  const box = $("#moviesList");
  box.textContent = "";
  const q = normTitle(searchQ);
  const list = movies
    .filter((m) => !q || normTitle(m.title).includes(q))
    .filter((m) => movieYearSel === "all" || m.watches.some((d) => d.slice(0, 4) === movieYearSel))
    .filter((m) => movieRatingSel === "any" ||
      (movieRatingSel === "none" ? m.rating == null : m.rating === movieRatingSel))
    .sort((a, b) => displayDate(b).localeCompare(displayDate(a)) || a.title.localeCompare(b.title));
  const rated = movies.filter((m) => m.rating != null).length;
  const totalWatches = movies.reduce((s, m) => s + m.timesWatched, 0);
  const filtered = q || movieYearSel !== "all" || movieRatingSel !== "any";
  $("#moviesSummary").textContent = movies.length
    ? `${movies.length} movies · ${fmtInt(totalWatches)} watches · ${rated} rated` + (filtered ? ` · showing ${list.length}` : "")
    : "";
  if (!movies.length) {
    box.appendChild(el("div", "empty", "No movies yet — log your first one."));
    return;
  }
  if (!list.length) {
    box.appendChild(el("div", "empty", "No titles match these filters."));
    return;
  }
  let month = "";
  for (const m of list) {
    const mk = displayDate(m).slice(0, 7);
    if (mk !== month) {
      month = mk;
      const [y, mo] = mk.split("-");
      box.appendChild(el("div", "month-head", MONTHS[+mo - 1] + " " + y));
    }
    const row = el("button", "movie-row");
    row.type = "button";
    const left = el("div");
    const l1 = el("div", "l1", m.title);
    if (m.platform) l1.appendChild(el("span", "badge", m.platform));
    const l2 = el("div", "l2",
      `Last ${fmtNZDate(lastWatched(m))}` + (m.timesWatched > 1 ? ` · watched ${m.timesWatched}×` : ""));
    left.append(l1, l2);
    const right = el("div", "r");
    right.appendChild(el("div", "star-line" + (m.rating ? "" : " none"), m.rating ? starStr(m.rating) : "—"));
    row.append(left, right);
    row.addEventListener("click", () => startEdit(m.id));
    box.appendChild(row);
  }
}

/* ---------------- watchlist ---------------- */
function renderWatchlist() {
  const box = $("#wlList");
  box.textContent = "";
  const list = [...watchlist].sort((a, b) => b.added.localeCompare(a.added));
  $("#wlSummary").textContent = list.length
    ? `${list.length} ${list.length === 1 ? "movie" : "movies"} to watch`
    : "";
  if (!list.length) {
    box.appendChild(el("div", "empty", "Nothing on the watchlist — add a movie you want to see."));
    return;
  }
  for (const w of list) {
    const row = el("div", "wl-row");
    const left = el("div");
    left.appendChild(el("div", "l1", w.title));
    left.appendChild(el("div", "l2", "Added " + fmtNZDate(w.added)));
    const acts = el("div", "acts");
    const watch = el("button", "watch", "Watched ✓");
    watch.type = "button";
    watch.addEventListener("click", () => {
      switchTab("log");
      prepLogForm(w.title);
      updateRewatchHint();
      $("#mDate").focus();
    });
    const del = el("button", "del", "✕");
    del.type = "button";
    del.setAttribute("aria-label", "Remove " + w.title);
    del.addEventListener("click", () => {
      watchlist = watchlist.filter((x) => x.id !== w.id);
      save();
      renderWatchlist();
      toast("Removed from watchlist");
    });
    acts.append(watch, del);
    row.append(left, acts);
    box.appendChild(row);
  }
}

function onAddWatchlist(ev) {
  ev.preventDefault();
  const title = $("#wlTitle").value.replace(/\s+/g, " ").trim();
  if (!title) return;
  const seen = findMovie(title);
  if (seen && !confirm(`You've already watched "${seen.title}" (${seen.timesWatched}×). Add it to the watchlist anyway?`)) {
    $("#wlTitle").value = "";
    return;
  }
  if (watchlist.some((w) => normTitle(w.title) === normTitle(title))) {
    toast("Already on the watchlist");
    return;
  }
  watchlist.push({ id: uid(), title, added: todayISO() });
  save();
  $("#wlTitle").value = "";
  renderWatchlist();
  toast(`Added to watchlist — ${title}`);
}

/* ---------------- dashboard ---------------- */
function dataYears() {
  const ys = new Set();
  for (const m of movies) for (const d of m.watches) ys.add(d.slice(0, 4));
  return [...ys].sort().reverse();
}
function renderRangeChips() {
  const box = $("#rangeChips");
  box.textContent = "";
  const defs = [
    ["All", { kind: "all" }],
    ["3 mo", { kind: "months", n: 3 }],
    ["6 mo", { kind: "months", n: 6 }],
    ["12 mo", { kind: "months", n: 12 }],
    ...dataYears().map((y) => [y, { kind: "year", y }]),
  ];
  for (const [label, sel] of defs) {
    const btn = el("button", null, label);
    if (sel.kind === rangeSel.kind && sel.n === rangeSel.n && sel.y === rangeSel.y) btn.classList.add("on");
    btn.addEventListener("click", () => { rangeSel = sel; renderDash(); });
    box.appendChild(btn);
  }
}

// Watch events in range: [{date, movie}]
function eventsInRange() {
  const ev = [];
  for (const m of movies) for (const d of m.watches) if (inRange(d)) ev.push({ date: d, movie: m });
  return ev.sort((a, b) => a.date.localeCompare(b.date));
}

function renderDash() {
  renderRangeChips();
  const events = eventsInRange();
  const inR = movies.filter((m) => m.watches.some(inRange));
  renderTiles(inR, events);
  renderWatchedChart(events);
  renderRatingsChart(inR);
  renderPlatformChart(inR);
  renderInsights(inR, events);
}

function monthsSpan(events) {
  if (rangeSel.kind === "months") return rangeSel.n;
  if (rangeSel.kind === "year") {
    const y = +rangeSel.y;
    const now = new Date();
    return y === now.getFullYear() ? now.getMonth() + 1 : 12;
  }
  if (!events.length) return 0;
  const a = new Date(events[0].date), b = new Date(events[events.length - 1].date);
  return Math.max((b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth() + 1, 1);
}

function renderTiles(inR, events) {
  const box = $("#tiles");
  box.textContent = "";
  const rated = inR.filter((m) => m.rating != null);
  const avg = rated.length ? rated.reduce((s, m) => s + m.rating, 0) / rated.length : 0;
  const five = rated.filter((m) => m.rating === 5).length;
  const plat = {};
  for (const m of inR) if (m.platform) plat[m.platform] = (plat[m.platform] || 0) + 1;
  const topPlat = Object.entries(plat).sort((a, b) => b[1] - a[1])[0];
  const span = monthsSpan(events);
  const pace = span ? inR.length / span : 0;
  const oldestWl = [...watchlist].sort((a, b) => a.added.localeCompare(b.added))[0];
  const tiles = [
    ["Movies watched", inR.length ? fmtInt(inR.length) : "–", "", `${events.length} watch${events.length === 1 ? "" : "es"} logged`],
    ["Avg rating", rated.length ? avg.toFixed(1) : "–", "★", rated.length + " rated"],
    ["Five-star films", rated.length ? String(five) : "–", "", rated.length ? Math.round((five / rated.length) * 100) + "% of rated" : ""],
    ["Top platform", topPlat ? topPlat[0] : "–", "", topPlat ? `${topPlat[1]} of ${inR.length} movies` : "no platform data", true],
    ["Watch pace", pace ? pace.toFixed(1) : "–", "/mo", "movies per month"],
    ["Watchlist", String(watchlist.length), "", oldestWl ? "next up: " + oldestWl.title : "nothing queued", watchlist.length > 0],
  ];
  for (const [label, value, unit, note, small] of tiles) {
    const t = el("div", "tile");
    t.appendChild(el("div", "t-label", label));
    const v = el("div", "t-value" + (small && String(value).length > 8 ? " small" : ""), String(value));
    if (unit) v.appendChild(el("span", "t-unit", unit));
    t.appendChild(v);
    t.appendChild(el("div", "t-note", note));
    box.appendChild(t);
  }
}

/* ---------------- chart primitives ---------------- */
function niceTicks(min, max, n = 4) {
  if (min === max) { min -= 1; max += 1; }
  const span = max - min;
  const step0 = span / n;
  const mag = Math.pow(10, Math.floor(Math.log10(step0)));
  let step = mag;
  for (const m of [1, 2, 2.5, 5, 10]) if (m * mag >= step0) { step = m * mag; break; }
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 1e6; v += step) ticks.push(+v.toFixed(6));
  return { lo, hi, ticks };
}

function clearChart(box) { box.textContent = ""; }

function makeTip(box) {
  const tip = el("div", "viz-tip");
  tip.hidden = true;
  box.appendChild(tip);
  return tip;
}
function placeTip(tip, box, px, py) {
  tip.hidden = false;
  const bw = box.clientWidth, tw = tip.offsetWidth, th = tip.offsetHeight;
  let x = px + 12;
  if (x + tw > bw - 4) x = px - tw - 12;
  let y = py - th - 10;
  if (y < 0) y = py + 14;
  tip.style.left = Math.max(2, x) + "px";
  tip.style.top = y + "px";
}
function tipRow(tip, label, value, strongValue) {
  const r = el("div");
  if (strongValue) {
    r.appendChild(el("span", "v", value));
    if (label) { r.append(" "); r.append(label); }
  } else {
    r.append(label + (label ? " " : ""));
    r.appendChild(el("span", null, value));
  }
  tip.appendChild(r);
}

// Vertical bar chart. bars: [{label, y, tipLines}]
function barChart(box, bars, { fmtY, height = 200, maxLabels = 6 }) {
  clearChart(box);
  if (!bars.length || !bars.some((b) => b.y > 0)) {
    box.appendChild(el("div", "empty", "Not enough data in this range."));
    return;
  }
  const W = Math.max(box.clientWidth, 280), H = height;
  const M = { l: 34, r: 8, t: 12, b: 24 };
  const iw = W - M.l - M.r, ih = H - M.t - M.b;
  const { lo, hi, ticks } = niceTicks(0, Math.max(...bars.map((b) => b.y), 1));
  const Y = (v) => M.t + (1 - (v - lo) / (hi - lo || 1)) * ih;
  const band = iw / bars.length;
  const bw = Math.min(34, Math.max(3, band - 2));

  const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img" });
  for (const t of ticks) {
    svg.appendChild(sv("line", { x1: M.l, x2: W - M.r, y1: Y(t), y2: Y(t), stroke: "var(--grid)", "stroke-width": 1 }));
    const txt = sv("text", { x: M.l - 7, y: Y(t) + 3.5, "text-anchor": "end" });
    txt.textContent = fmtY(t);
    svg.appendChild(txt);
  }
  svg.appendChild(sv("line", { x1: M.l, x2: W - M.r, y1: Y(0), y2: Y(0), stroke: "var(--axis)", "stroke-width": 1 }));

  const tip = makeTip(box);
  const rects = [];
  bars.forEach((b, i) => {
    const cx = M.l + band * i + band / 2;
    const x = cx - bw / 2;
    const yTop = Y(b.y), y0 = Y(0);
    const h = Math.max(y0 - yTop, 0);
    const r = Math.min(4, bw / 2, h);
    const d = h <= 0 ? "" :
      `M ${x} ${y0} L ${x} ${yTop + r} Q ${x} ${yTop} ${x + r} ${yTop} L ${x + bw - r} ${yTop} Q ${x + bw} ${yTop} ${x + bw} ${yTop + r} L ${x + bw} ${y0} Z`;
    const path = sv("path", { d, fill: "var(--series-1)" });
    svg.appendChild(path);
    rects.push(path);
    const hit = sv("rect", { x: M.l + band * i, y: M.t, width: band, height: ih, fill: "transparent" });
    hit.addEventListener("pointermove", () => {
      rects.forEach((p) => p.setAttribute("opacity", 1));
      path.setAttribute("opacity", 0.75);
      tip.textContent = "";
      for (const l of b.tipLines) tipRow(tip, l.label, l.v, l.strong);
      const rect = svg.getBoundingClientRect();
      placeTip(tip, box, (cx / W) * rect.width, (yTop / H) * rect.height);
    });
    hit.addEventListener("pointerleave", () => { path.setAttribute("opacity", 1); tip.hidden = true; });
    svg.appendChild(hit);
  });

  const every = Math.ceil(bars.length / maxLabels);
  bars.forEach((b, i) => {
    if (i % every && i !== bars.length - 1) return;
    const txt = sv("text", { x: M.l + band * i + band / 2, y: H - 7, "text-anchor": "middle" });
    txt.textContent = b.label;
    svg.appendChild(txt);
  });
  box.appendChild(svg);
}

// Horizontal bars. rows: [{label, sub, y}]
function hbarChart(box, rows, { fmtY }) {
  clearChart(box);
  if (!rows.length) { box.appendChild(el("div", "empty", "Not enough data in this range.")); return; }
  const W = Math.max(box.clientWidth, 280);
  const rowH = 34, M = { l: 8, r: 44, t: 4, b: 4 };
  const H = M.t + M.b + rows.length * rowH;
  const iw = W - M.l - M.r;
  const maxV = Math.max(...rows.map((r) => r.y));
  const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img" });
  const tip = makeTip(box);
  rows.forEach((r, i) => {
    const yTop = M.t + i * rowH;
    const name = sv("text", { x: M.l, y: yTop + 12, "text-anchor": "start", fill: "var(--ink-2)" });
    name.textContent = r.label + (r.sub ? "  ·  " + r.sub : "");
    svg.appendChild(name);
    const bw = Math.max((r.y / maxV) * iw, 2);
    const bh = 10, by = yTop + 17;
    const rad = Math.min(4, bh / 2, bw);
    const d = `M ${M.l} ${by} L ${M.l + bw - rad} ${by} Q ${M.l + bw} ${by} ${M.l + bw} ${by + rad} L ${M.l + bw} ${by + bh - rad} Q ${M.l + bw} ${by + bh} ${M.l + bw - rad} ${by + bh} L ${M.l} ${by + bh} Z`;
    svg.appendChild(sv("path", { d, fill: "var(--series-1)" }));
    const val = sv("text", { x: M.l + bw + 7, y: by + bh - 1, "text-anchor": "start", class: "dl" });
    val.textContent = fmtY(r.y);
    svg.appendChild(val);
    const hit = sv("rect", { x: 0, y: yTop, width: W, height: rowH, fill: "transparent" });
    hit.addEventListener("pointermove", () => {
      tip.textContent = "";
      tipRow(tip, "", fmtY(r.y), true);
      tipRow(tip, "", r.label + (r.sub ? " · " + r.sub : ""));
      const rect = svg.getBoundingClientRect();
      placeTip(tip, box, (M.l + bw) / W * rect.width, (yTop / H) * rect.height + 10);
    });
    hit.addEventListener("pointerleave", () => { tip.hidden = true; });
    svg.appendChild(hit);
  });
  box.appendChild(svg);
}

/* ---------------- dashboard charts ---------------- */
function renderWatchedChart(events) {
  const box = $("#chartWatched");
  if (!events.length) { barChart(box, [], { fmtY: fmtInt }); return; }
  const span = monthsSpan(events);
  const byYear = span > 26;   // long ranges read better as yearly bars
  $("#watchedSub").textContent = byYear ? "watches logged per year" : "watches logged per month";
  const key = (d) => (byYear ? d.slice(0, 4) : d.slice(0, 7));
  const agg = new Map();
  for (const e of events) {
    const k = key(e.date);
    const a = agg.get(k) || { n: 0, titles: [] };
    a.n++;
    if (a.titles.length < 3) a.titles.push(e.movie.title);
    agg.set(k, a);
  }
  const keys = [...agg.keys()].sort();
  const bars = [];
  if (byYear) {
    for (let y = +keys[0]; y <= +keys[keys.length - 1]; y++) {
      const v = agg.get(String(y)) || { n: 0, titles: [] };
      bars.push(mkBar(String(y), v));
    }
  } else {
    let [y, m] = keys[0].split("-").map(Number);
    const [ey, em] = keys[keys.length - 1].split("-").map(Number);
    while (y < ey || (y === ey && m <= em)) {
      const k = `${y}-${String(m).padStart(2, "0")}`;
      bars.push(mkBar(fmtMonth(k), agg.get(k) || { n: 0, titles: [] }));
      m++; if (m > 12) { m = 1; y++; }
    }
  }
  function mkBar(label, v) {
    const lines = [
      { v: `${v.n} watch${v.n === 1 ? "" : "es"}`, label: "", strong: true },
      { v: label, label: "" },
    ];
    if (v.titles.length) lines.push({ v: v.titles.join(", ") + (v.n > 3 ? "…" : ""), label: "" });
    return { label, y: v.n, tipLines: lines };
  }
  barChart(box, bars, { fmtY: fmtInt });
}

function renderRatingsChart(inR) {
  const rated = inR.filter((m) => m.rating != null);
  const unrated = inR.length - rated.length;
  $("#ratingsSub").textContent = rated.length
    ? `how you rated the movies in this range` + (unrated ? ` · ${unrated} unrated` : "")
    : "how you rated the movies in this range";
  const bars = [1, 2, 3, 4, 5].map((r) => {
    const n = rated.filter((m) => m.rating === r).length;
    return {
      label: starStr(r), y: n,
      tipLines: [
        { v: `${n} movie${n === 1 ? "" : "s"}`, label: "", strong: true },
        { v: `rated ${starStr(r)}`, label: "" },
      ],
    };
  });
  barChart($("#chartRatings"), rated.length ? bars : [], { fmtY: fmtInt, height: 170, maxLabels: 5 });
}

function renderPlatformChart(inR) {
  const agg = new Map();
  let unknown = 0;
  for (const m of inR) {
    if (m.platform) agg.set(m.platform, (agg.get(m.platform) || 0) + 1);
    else unknown++;
  }
  $("#platformsSub").textContent = "where you watched · number of movies" +
    (unknown ? ` · ${unknown} without a platform` : "");
  const rows = [...agg.entries()]
    .map(([label, n]) => ({ label, sub: "", y: n }))
    .sort((a, b) => b.y - a.y)
    .slice(0, 8);
  hbarChart($("#chartPlatforms"), rows, { fmtY: fmtInt });
}

function renderInsights(inR, events) {
  const ul = $("#insightsList");
  ul.textContent = "";
  const add = (emoji, frag) => {
    const li = el("li");
    li.appendChild(el("span", "em", emoji));
    const d = el("div");
    d.append(...frag);
    li.appendChild(d);
    ul.appendChild(li);
  };
  const b = (t) => el("strong", null, t);
  if (!inR.length) { add("·", ["No movies in this range."]); return; }

  // most rewatched
  const most = [...inR].sort((a, b2) => b2.timesWatched - a.timesWatched)[0];
  if (most && most.timesWatched > 1) {
    add("🔁", ["Most rewatched: ", b(most.title), ` — ${most.timesWatched} times`,
      most.rating ? ` (${starStr(most.rating)})` : "", "."]);
  }

  // busiest month
  const byMonth = new Map();
  for (const e of events) byMonth.set(e.date.slice(0, 7), (byMonth.get(e.date.slice(0, 7)) || 0) + 1);
  const busiest = [...byMonth.entries()].sort((a, b2) => b2[1] - a[1])[0];
  if (busiest && byMonth.size > 1) {
    const [y, m] = busiest[0].split("-");
    add("📅", ["Busiest month: ", b(MONTHS[+m - 1] + " " + y), ` with ${busiest[1]} watches.`]);
  }

  // five-star share
  const rated = inR.filter((m) => m.rating != null);
  if (rated.length >= 5) {
    const five = rated.filter((m) => m.rating === 5);
    add("⭐", [b(five.length + " of " + rated.length), ` rated movies got five stars (${Math.round((five.length / rated.length) * 100)}%).`,
      five.length ? " Latest: " + five.sort((a, b2) => lastWatched(b2).localeCompare(lastWatched(a)))[0].title + "." : ""]);
  }

  // platform share
  const plat = {};
  for (const m of inR) if (m.platform) plat[m.platform] = (plat[m.platform] || 0) + 1;
  const top = Object.entries(plat).sort((a, b2) => b2[1] - a[1])[0];
  if (top && top[1] >= 3) {
    add("📺", ["Most of your watching is on ", b(top[0]), ` — ${Math.round((top[1] / inR.length) * 100)}% of movies in this range.`]);
  }

  // watchlist nudge
  if (watchlist.length) {
    const oldest = [...watchlist].sort((a, b2) => a.added.localeCompare(b2.added))[0];
    add("🍿", [b(String(watchlist.length)), ` title${watchlist.length === 1 ? "" : "s"} on the watchlist — `,
      b(oldest.title), ` has been waiting since ${fmtNZDate(oldest.added)}.`]);
  }
}

/* ---------------- data tab: export / import ---------------- */
function toCSV() {
  const esc = (s) => { s = String(s ?? ""); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const head = "Title,Status,Rating,Platform,First Watched,Last Watched,Times Watched,Watch Dates,Notes,Added";
  const lines = [];
  for (const m of [...movies].sort((a, b) => lastWatched(a).localeCompare(lastWatched(b)))) {
    lines.push([esc(m.title), "watched", m.rating ?? "", esc(m.platform || ""), firstWatched(m),
      lastWatched(m), m.timesWatched, m.watches.join("; "), esc(m.notes || ""), ""].join(","));
  }
  for (const w of watchlist) {
    lines.push([esc(w.title), "watchlist", "", "", "", "", "", "", "", w.added].join(","));
  }
  return head + "\n" + lines.join("\n") + "\n";
}
function csvFileName() {
  return "movie-log-" + new Date().toISOString().slice(0, 10) + ".csv";
}
function exportCSV() {
  const blob = new Blob([toCSV()], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = csvFileName();
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast("CSV downloaded");
}
async function shareCSV() {
  const file = new File([toCSV()], csvFileName(), { type: "text/csv" });
  try {
    await navigator.share({ files: [file], title: "Movie Log export" });
  } catch (e) { /* user cancelled the share sheet */ }
}

function parseCSV(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((x) => x !== "")) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x !== "")) rows.push(row);
  return rows;
}
function parseDateCell(s) {
  s = (s || "").replace(/\s+/g, " ").trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  m = s.match(/^([A-Za-z]+) (\d{1,2}), (\d{4})$/);   // Notion: "January 1, 2022"
  if (m) {
    const mi = MONTH_FULL.indexOf(m[1].toLowerCase());
    if (mi >= 0) return `${m[3]}-${String(mi + 1).padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  }
  return null;
}
function parseRatingCell(s) {
  s = (s || "").trim();
  if (!s) return null;
  const stars = (s.match(/⭐|★/g) || []).length;
  if (stars) return Math.min(stars, 5);
  const n = parseInt(s, 10);
  return n >= 1 && n <= 5 ? n : null;
}
const cleanCell = (s) => (s || "").replace(/\s+/g, " ").trim();

function importCSV(text) {
  const rows = parseCSV(text);
  if (rows.length < 2) throw new Error("No data rows found");
  const head = rows[0].map((h) => h.toLowerCase().trim());
  const col = (...names) => {
    for (const n of names) {
      const i = head.findIndex((h) => h.startsWith(n));
      if (i >= 0) return i;
    }
    return -1;
  };
  const isNotion = head.includes("movie title");
  const iTitle = col("movie title", "title");
  if (iTitle < 0) throw new Error("No Title column found");
  const iFirst = col("first watched"), iLast = col("last watched"),
    iTimes = col("times watched"), iRating = col("rating"), iPlatform = col("platform"),
    iStatus = col("status"), iNotes = col("notes"), iDates = col("watch dates"),
    iAdded = col("added"), iThoughts = col("my thoughts"), iComments = col("comments"),
    iRec = col("recommended by");

  const outMovies = [], outWl = [];
  for (const r of rows.slice(1)) {
    const title = cleanCell(r[iTitle]);
    if (!title) continue;
    const status = iStatus >= 0 ? cleanCell(r[iStatus]).toLowerCase() : "watched";
    if (status === "watchlist") {
      outWl.push({ id: uid(), title, added: (iAdded >= 0 && parseDateCell(r[iAdded])) || todayISO() });
      continue;
    }
    let watches = [];
    if (iDates >= 0 && r[iDates]) {
      watches = r[iDates].split(";").map((d) => parseDateCell(d)).filter(Boolean);
    }
    let first = iFirst >= 0 ? parseDateCell(r[iFirst]) : null;
    let last = iLast >= 0 ? parseDateCell(r[iLast]) : null;
    if (first && last && first > last) [first, last] = [last, first];
    if (first) watches.push(first);
    if (last) watches.push(last);
    watches = [...new Set(watches)].sort();
    if (!watches.length) continue;
    const times = iTimes >= 0 ? parseInt(r[iTimes], 10) : NaN;
    let notes = iNotes >= 0 ? (r[iNotes] || "").trim() : "";
    if (isNotion) {
      const parts = [cleanCell(r[iThoughts]), cleanCell(r[iComments])];
      if (iRec >= 0 && cleanCell(r[iRec])) parts.push("Recommended by: " + cleanCell(r[iRec]));
      notes = parts.filter(Boolean).join(" — ");
    }
    outMovies.push({
      id: uid(), title,
      rating: iRating >= 0 ? parseRatingCell(r[iRating]) : null,
      platform: iPlatform >= 0 ? cleanCell(r[iPlatform]) : "",
      notes,
      timesWatched: Math.max(Number.isFinite(times) ? times : 1, watches.length),
      watches,
    });
  }
  if (!outMovies.length && !outWl.length) throw new Error("No valid rows found");
  return { movies: outMovies, watchlist: outWl };
}

function renderData() {
  $("#dataSummary").textContent =
    `${movies.length} movies and ${watchlist.length} watchlist titles on this device.`;
  $("#shareBtn").hidden = !(navigator.share && navigator.canShare &&
    navigator.canShare({ files: [new File(["x"], "x.csv", { type: "text/csv" })] }));
}

/* ---------------- theme ---------------- */
function applyTheme() {
  const t = localStorage.getItem(LS_THEME) || "auto";
  if (t === "auto") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", t);
}
function cycleTheme() {
  const order = ["auto", "light", "dark"];
  const cur = localStorage.getItem(LS_THEME) || "auto";
  const next = order[(order.indexOf(cur) + 1) % order.length];
  localStorage.setItem(LS_THEME, next);
  applyTheme();
  toast("Theme: " + next);
  if (currentTab === "dash") renderDash();
}

/* ---------------- wire up ---------------- */
function init() {
  load();
  applyTheme();

  document.querySelectorAll(".tabbar button").forEach((b) =>
    b.addEventListener("click", () => {
      if (editingId && b.dataset.tab !== "log") { editingId = null; }
      switchTab(b.dataset.tab);
    }));

  $("#logForm").addEventListener("submit", onSubmitLog);
  $("#mTitle").addEventListener("input", updateRewatchHint);
  $("#mTitle").addEventListener("change", updateRewatchHint);
  document.querySelectorAll("#starSeg button").forEach((b) =>
    b.addEventListener("click", () => setStars(getStars() === +b.dataset.v ? null : +b.dataset.v)));
  $("#notesToggle").addEventListener("click", () => {
    $("#notesField").hidden = false;
    $("#notesToggle").hidden = true;
    $("#mNotes").focus();
  });
  $("#cancelEditBtn").addEventListener("click", () => { editingId = null; switchTab("movies"); });
  $("#deleteBtn").addEventListener("click", () => {
    if (!editingId) return;
    const m = movies.find((x) => x.id === editingId);
    if (confirm(`Delete "${m.title}" and its watch history?`)) {
      movies = movies.filter((x) => x.id !== editingId);
      save();
      editingId = null;
      toast("Movie deleted");
      switchTab("movies");
    }
  });

  $("#searchBox").addEventListener("input", (ev) => { searchQ = ev.target.value; renderMovies(); });
  $("#wlForm").addEventListener("submit", onAddWatchlist);

  $("#themeBtn").addEventListener("click", cycleTheme);
  $("#exportBtn").addEventListener("click", exportCSV);
  $("#shareBtn").addEventListener("click", shareCSV);
  $("#importBtn").addEventListener("click", () => $("#importFile").click());
  $("#importFile").addEventListener("change", async (ev) => {
    const f = ev.target.files[0];
    ev.target.value = "";
    if (!f) return;
    try {
      const imp = importCSV(await f.text());
      const cur = movies.length + watchlist.length;
      const inc = imp.movies.length + imp.watchlist.length;
      if (confirm(`Replace the ${cur} records on this device with ${inc} imported records?`)) {
        movies = imp.movies;
        watchlist = imp.watchlist;
        save();
        toast(`Imported ${imp.movies.length} movies` + (imp.watchlist.length ? ` + ${imp.watchlist.length} watchlist` : ""));
        renderData();
      }
    } catch (err) {
      alert("Couldn't import that file: " + err.message);
    }
  });
  $("#wipeBtn").addEventListener("click", () => {
    if (confirm("Erase ALL movie data from this device? Consider exporting a CSV first.") &&
        confirm("Really erase everything? This cannot be undone.")) {
      movies = [];
      watchlist = [];
      save();
      toast("All data erased");
      renderData();
    }
  });

  let rT = null;
  window.addEventListener("resize", () => {
    clearTimeout(rT);
    rT = setTimeout(() => { if (currentTab === "dash") renderDash(); }, 200);
  });

  switchTab("log");

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
}

init();
