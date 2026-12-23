/* Topshelf Merch Production Board - proof of concept
   Static data today (data/orders.json). Flip CONFIG.dataSource to "api" once the
   ManageOrders API or OnSite ODBC sync is live (see netlify/functions/orders.js). */
(() => {
"use strict";

/* ================= CONFIG ================= */
const CONFIG = {
  dataSource: "static",              // "static" or "api"
  staticUrl: "data/orders.json",
  apiUrl: "/api/orders",
  chatUrl: "/api/chat",
  presentSeconds: 15,
  // Order link used by the current board. Change if your ManageOrders site differs.
  moOrderUrl: "https://willenterprises.manageorders.com/#/order/detail/"
};

const DEPTS = [
  { k: "Screen print",  v: "--sp",  unit: ["press", "presses"] },
  { k: "Embroidery",    v: "--em",  unit: ["machine", "machines"] },
  { k: "DTG",           v: "--dtg", unit: ["printer", "printers"] },
  { k: "Heat transfer", v: "--ht",  unit: ["press", "presses"] },
  { k: "Laser",         v: "--la",  unit: ["laser", "lasers"] }
];
const FLOOR = DEPTS.map(d => d.k);
const DCOL = Object.fromEntries(DEPTS.map(d => [d.k, d.v]));
const NRSTAGES = ["Art", "Approval", "Purchasing", "Receiving", "Screens"];
const STAGES = ["Ready", "In production", "Screens", "Receiving", "Purchasing", "Approval", "Art"];

/* Capacity model from the Dec 22 status update (machine-hours) */
const DEFAULTS = {
  cap: {
    "Screen print":  { A: 4, B: 1, hrs: 7,    max: 6 },
    "Embroidery":    { A: 9, B: 9, hrs: 5.33, max: 12 },
    "DTG":           { A: 1, B: 0, hrs: 8,    max: 3 },
    "Heat transfer": { A: 2, B: 0, hrs: 8,    max: 4 },
    "Laser":         { A: 1, B: 0, hrs: 7,    max: 2 }
  },
  reserve: 15, lead: 2, horizon: 15, days: [1, 2, 3, 4, 5],
  off: { "2026-12-24": 0.5, "2026-12-25": 0 },
  inclNR: true, asOfMode: "data", mc: {}
};
/* OnSite rates (used only when an order has no hours estimate) */
const SPRATE = {1:[.17,265],2:[.25,230],3:[.33,204],4:[.42,183],5:[.5,165],6:[.58,151],7:[.63,139],8:[.75,129]};
const RATE = { "DTG": [.05, 40], "Heat transfer": [.1, 40], "Laser": [.167, 25] };
const EMB = { spm: 350, heads: 6, setup: .25, between: 5 };

const ROLES = {
  lead:  { name: "Leadership", tabs: ["overview","reports","plan","runs","ship","depts","queue","capacity"], def: "overview" },
  pm:    { name: "Production manager", tabs: ["overview","plan","runs","queue","depts","ship","reports","capacity"], def: "plan" },
  dept:  { name: "Department lead", tabs: ["runs","plan","depts","queue"], def: "runs" },
  sales: { name: "Sales / CSR", tabs: ["ship","overview","queue","reports"], def: "ship" },
  tv:    { name: "Floor TV", tabs: ["overview","plan","runs","ship"], def: "overview" }
};
const TABS = { overview: "Overview", plan: "Production plan", runs: "Suggested runs", queue: "Queue", ship: "Ship dates", depts: "Departments", reports: "Reports", capacity: "Capacity" };

/* ================= UTIL ================= */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = n => String(n).padStart(2, "0");
const ymd = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const parse = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const addD = (s, n) => { const x = parse(s); x.setDate(x.getDate() + n); return ymd(x); };
const fmtD = s => s ? parse(s).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "-";
const fmtDay = s => parse(s).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
const fmtLong = s => parse(s).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
const num = n => Math.round(n || 0).toLocaleString();
const hh = x => { x = Number(x) || 0; return x >= 10 ? Math.round(x).toLocaleString() : x.toFixed(1).replace(/\.0$/, ""); };
const H = x => hh(x) + " hrs";
const r2 = x => Math.round(x * 100) / 100;
const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
const clone = o => JSON.parse(JSON.stringify(o));
const daysBetween = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);

/* ================= STATE ================= */
const S = { orders: [], byNo: {}, meta: {}, set: loadSet(), role: "lead", dept: "Screen print", rep: "", tab: "overview", week: 0, runDay: null, runDept: "", report: "late", q: { text: "", dept: "", stage: "", status: "", sort: "fin", dir: 1 }, P: null };

function loadSet() {
  try { const s = JSON.parse(localStorage.getItem("tsm-pb-set")); if (s && s.cap) return { ...clone(DEFAULTS), ...s }; } catch (e) {}
  return clone(DEFAULTS);
}
function saveSet() { try { localStorage.setItem("tsm-pb-set", JSON.stringify(S.set)); } catch (e) {} replan(); }

/* ================= CALENDAR + CAPACITY ================= */
const TODAY = () => S.set.asOfMode === "today" ? ymd(new Date()) : (S.meta.asOf || ymd(new Date()));
const factor = d => { const v = S.set.off[d]; return v == null ? 1 : Number(v); };
const isWork = d => S.set.days.includes(parse(d).getDay()) && factor(d) > 0;
function addWork(d, n) { let x = d, step = n >= 0 ? 1 : -1, k = Math.abs(n), guard = 0; while (k > 0 && guard++ < 400) { x = addD(x, step); if (isWork(x)) k--; } return x; }
function workdaysFrom(d, count) { const out = []; let x = d, g = 0; if (!isWork(x)) x = addWork(x, 1); while (out.length < count && g++ < 400) { if (isWork(x)) out.push(x); x = addD(x, 1); } return out; }
const machines = (dep, sh, d) => { const k = dep + "|" + d + "|" + sh; return S.set.mc[k] != null ? S.set.mc[k] : S.set.cap[dep][sh]; };
const capOf = (dep, sh, d) => isWork(d) ? machines(dep, sh, d) * S.set.cap[dep].hrs * factor(d) : 0;
const usable = (dep, sh, d) => capOf(dep, sh, d) * (1 - S.set.reserve / 100);
const finishBy = o => o.due ? addWork(o.due, -S.set.lead) : "";
const isReady = o => o.stage === "Ready" || o.stage === "In production";

function estHrs(o) {
  if (o.estHrs) return o.estHrs;
  const pcs = o.units || 0; if (!pcs) return 0;
  if (o.dept === "Screen print") { const [su, rt] = SPRATE[Math.min(8, Math.max(1, o.colors || 3))]; return r2(su + pcs / rt); }
  if (o.dept === "Embroidery") { const runs = Math.ceil(pcs / EMB.heads); return r2(EMB.setup + runs * ((o.stitches || 7000) / EMB.spm + EMB.between) / 60); }
  const [su, rt] = RATE[o.dept] || [.1, 40]; return r2(su + pcs / rt);
}

/* ================= PLANNER ================= */
function autoPlan() {
  const T = TODAY(), days = workdaysFrom(T, S.set.horizon), used = {}, plan = {};
  const jobs = S.orders.filter(o => !o.hold && o.units > 0 && FLOOR.includes(o.dept) && (isReady(o) || (S.set.inclNR && NRSTAGES.includes(o.stage))))
    .sort((a, b) => (finishBy(a) || "9").localeCompare(finishBy(b) || "9") || (isReady(b) - isReady(a)) || a.no - b.no);
  const nrStart = addWork(T, 2);
  for (const o of jobs) {
    const earliest = isReady(o) ? T : nrStart; let rem = o.hrs; const segs = [];
    for (const d of days) {
      if (d < earliest) continue;
      for (const sh of ["A", "B"]) {
        const k = o.dept + "|" + d + "|" + sh, avail = usable(o.dept, sh, d) - (used[k] || 0);
        if (avail < 0.05 || rem <= 0.01) continue;
        const take = Math.min(rem, avail); segs.push({ d, s: sh, n: r2(take) }); used[k] = (used[k] || 0) + take; rem -= take;
      }
      if (rem <= 0.01) break;
    }
    const end = segs.length ? segs[segs.length - 1].d : "";
    plan[o.no] = { segs, rem: r2(Math.max(0, rem)), start: segs[0]?.d || "", end, late: !!(end && finishBy(o) && end > finishBy(o)) || rem > 0.01 };
  }
  return { plan, used, days };
}
function replan() { S.P = autoPlan(); render(); }

/* ================= SCOPE + METRICS ================= */
const planOf = o => S.P.plan[o.no];
const pastDue = o => o.due && o.due < TODAY();
const atRisk = o => { const p = planOf(o); return !!(p && p.late); };
function scoped(opts = {}) {
  let L = S.orders.filter(o => o.stage !== "Shipped");
  if (S.rep) L = L.filter(o => o.rep === S.rep);
  if (opts.dept !== false && S.role === "dept" && S.dept) L = L.filter(o => o.dept === S.dept);
  return L;
}
function waitList(o) { return o.hold ? ["On hold", ...(o.waiting || [])] : (o.waiting || []); }
function metrics(L) {
  const T = TODAY(), next5 = workdaysFrom(T, 5);
  let cap5 = 0, used5 = 0;
  const deps = S.role === "dept" ? [S.dept] : FLOOR;
  for (const dep of deps) for (const d of next5) for (const sh of ["A", "B"]) { cap5 += capOf(dep, sh, d); used5 += S.P.used[dep + "|" + d + "|" + sh] || 0; }
  return {
    open: L.length,
    pcs: L.reduce((t, o) => t + (o.units || 0), 0),
    hrs: L.reduce((t, o) => t + o.hrs, 0),
    late: L.filter(pastDue).length,
    risk: L.filter(o => !pastDue(o) && atRisk(o)).length,
    ready: L.filter(isReady), readyHrs: L.filter(isReady).reduce((t, o) => t + o.hrs, 0),
    waitArt: L.filter(o => waitList(o).some(w => /art|approval/i.test(w))).length,
    unfit: L.filter(o => (planOf(o)?.rem || 0) > 0).length,
    cap5, used5, util5: pct(used5, cap5)
  };
}
function dayLoad(dep, d) { let c = 0, u = 0; for (const sh of ["A", "B"]) { c += capOf(dep, sh, d); u += S.P.used[dep + "|" + d + "|" + sh] || 0; } return { c, u }; }
const blockerGroup = w => /^art/i.test(w) ? "Art" : /approval/i.test(w) ? "Customer approval" : /^screens/i.test(w) ? "Screens" : /blanks partly in|blanks to arrive/i.test(w) ? "Blanks to arrive" : /blanks (partly ordered|to order)/i.test(w) ? "Blanks to order" : /subcontract/i.test(w) ? "Subcontract" : w;
function blockers(L) { const m = {}; for (const o of L) { const seen = new Set(waitList(o).map(blockerGroup)); for (const k of seen) m[k] = (m[k] || 0) + 1; } return Object.entries(m).sort((a, b) => b[1] - a[1]); }

/* ================= SHARED RENDER BITS ================= */
const pill = o => o.hold ? `<span class="pill late">Hold</span>` : `<span class="pill ${esc(o.stage.replace(/ /g, "-"))}">${esc(o.stage)}</span>`;
const statusPill = o => pastDue(o) ? `<span class="pill late">${daysBetween(o.due, TODAY())}d past ship</span>` : atRisk(o) ? `<span class="pill risk">At risk</span>` : "";
const kpi = (v, l, cls = "", sub = "", go = "") => `<div class="kpi ${cls}${go ? " click" : ""}"${go ? ` data-go="${go}" role="button" tabindex="0"` : ""}><span>${l}</span><b>${v}</b>${sub ? `<small>${sub}</small>` : ""}</div>`;
const heatColor = p => p <= 0 ? "rgba(255,255,255,.04)" : p < 50 ? "rgba(52,211,153,.25)" : p < 75 ? "rgba(39,168,224,.45)" : p <= 90 ? "rgba(39,168,224,.8)" : p <= 100 ? "rgba(245,176,65,.7)" : "rgba(242,84,91,.8)";
function heatmap(days, deps = FLOOR) {
  let h = `<table class="heat"><thead><tr><th>Department</th>${days.map(d => `<th>${esc(fmtDay(d).replace(/,.*$/, ""))}<br><span style="font-weight:500">${esc(fmtD(d))}</span></th>`).join("")}</tr></thead><tbody>`;
  for (const dep of deps) h += `<tr><td class="lab"><i class="sw" style="background:var(${DCOL[dep]})"></i>${esc(dep)}</td>${days.map(d => { const { c, u } = dayLoad(dep, d); const p = pct(u, c); return `<td style="background:${heatColor(c ? p : 0)}" title="${esc(dep)} ${esc(fmtD(d))}: ${H(u)} of ${H(c)}">${c ? p + "%" : "-"}</td>`; }).join("")}</tr>`;
  return h + `</tbody></table>`;
}
function hbars(rows, max, fmt = v => v) { max = max || Math.max(1, ...rows.map(r => r.v)); return rows.map(r => `<div class="hbar"><span>${r.c ? `<i class="sw" style="background:var(${r.c})"></i>` : ""}${esc(r.l)}</span><div class="trk"><i style="width:${Math.min(100, r.v / max * 100)}%;background:${r.col || (r.c ? `var(${r.c})` : "var(--brand)")}"></i></div><span class="v">${fmt(r.v, r)}</span></div>`).join(""); }
function backlogRows(L) {
  return FLOOR.filter(dep => S.role !== "dept" || dep === S.dept).map(dep => {
    const D = L.filter(o => o.dept === dep), hrs = D.reduce((t, o) => t + o.hrs, 0), rdy = D.filter(isReady).reduce((t, o) => t + o.hrs, 0);
    const daily = (S.set.cap[dep].A + S.set.cap[dep].B) * S.set.cap[dep].hrs; return { l: dep, c: DCOL[dep], v: hrs, rdy, daily, days: daily ? hrs / daily : 0 };
  });
}
function jobChip(o, extra = "") {
  const nr = !isReady(o), r = pastDue(o) || atRisk(o);
  return `<button type="button" class="job${r ? " risk" : ""}${nr ? " nr" : ""}" data-no="${o.no}" style="--c:var(${DCOL[o.dept] || "--ot"})"><b>#${o.no}</b> ${esc(o.cust)}<span>${extra || `${num(o.units)} pcs · ${H(o.hrs)}${nr ? " · " + esc(o.stage) : ""}`}</span></button>`;
}
function table(cols, rows, id) {
  return `<div class="tbl-wrap"><table class="t"${id ? ` id="${id}"` : ""}><thead><tr>${cols.map(c => `<th${c.num ? ' class="num"' : ""}${c.k ? ` data-sort="${c.k}"` : ""}>${esc(c.l)}</th>`).join("")}</tr></thead><tbody>${rows.join("") || `<tr><td colspan="${cols.length}" class="note">Nothing to show.</td></tr>`}</tbody></table></div>`;
}
function orderRow(o) {
  const p = planOf(o);
  return `<tr class="row" data-no="${o.no}"><td><b>#${o.no}</b></td><td class="wrap">${esc(o.cust)}</td><td><i class="sw" style="background:var(${DCOL[o.dept]})"></i>${esc(o.dept)}</td><td class="num">${num(o.units)}</td><td class="num">${hh(o.hrs)}</td><td>${pill(o)}</td><td class="wait wrap">${esc(waitList(o).join(", "))}</td><td>${pastDue(o) ? `<span class="late">${fmtD(o.due)}</span>` : fmtD(o.due)}</td><td>${fmtD(finishBy(o))}</td><td>${p?.end ? (p.late ? `<span class="late">${fmtD(p.end)}</span>` : fmtD(p.end)) : p?.rem ? '<span class="late">Won\'t fit</span>' : "-"}</td><td>${esc(o.rep)}</td></tr>`;
}
const ORDER_COLS = [{ l: "Order", k: "no" }, { l: "Customer", k: "cust" }, { l: "Dept", k: "dept" }, { l: "Pcs", k: "units", num: 1 }, { l: "Hrs", k: "hrs", num: 1 }, { l: "Stage", k: "stage" }, { l: "Waiting on", k: "wait" }, { l: "Ship", k: "due" }, { l: "Finish by", k: "fin" }, { l: "Planned finish", k: "end" }, { l: "Rep", k: "rep" }];
function csv(name, head, rows) {
  const q = v => { v = String(v ?? ""); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const blob = new Blob([[head, ...rows].map(r => r.map(q).join(",")).join("\n")], { type: "text/csv" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
}
const orderCsvRow = o => [o.no, o.cust, o.dept, o.units, o.hrs, o.stage, waitList(o).join("; "), o.due, finishBy(o), planOf(o)?.end || "", pastDue(o) ? "Past ship date" : atRisk(o) ? "At risk" : "", o.rep];
const ORDER_CSV_HEAD = ["Order", "Customer", "Department", "Pieces", "Est hours", "Stage", "Waiting on", "Ship date", "Finish by", "Planned finish", "Flag", "Rep"];

/* ================= ROLE FOCUS ================= */
function focusText(L, M) {
  const T = TODAY(), out = [];
  const tight = []; for (const dep of FLOOR) { const d = workdaysFrom(T, 5); let c = 0, u = 0; d.forEach(x => { const r = dayLoad(dep, x); c += r.c; u += r.u; }); tight.push([dep, pct(u, c), c - u]); }
  const open = tight.filter(t => t[1] < 50 && t[2] > 4).sort((a, b) => b[2] - a[2]);
  const b = blockers(L);
  if (S.role === "sales") {
    out.push(`${M.late} of your orders are past their ship date and ${M.risk} more are planned to finish late.`);
    if (M.waitArt) out.push(`${M.waitArt} orders are waiting on art or customer approval. Chasing these approvals is the fastest way to pull dates in.`);
    out.push("Use Ship dates to see what is due each day, and open any order to see where it is planned.");
  } else if (S.role === "dept") {
    const d0 = dayLoad(S.dept, T); out.push(`${S.dept} is planned at ${pct(d0.u, d0.c)}% of capacity on ${fmtDay(T)} (${H(d0.u)} of ${H(d0.c)}).`);
    out.push(`${M.late} ${S.dept} orders are past their ship date. Suggested runs lists today's sequence by shift.`);
  } else {
    if (M.late) out.push(`${M.late} open orders are past their ship date. ${M.risk} more are planned to finish after their finish-by date.`);
    if (open.length) out.push(`Idle capacity next 5 workdays: ${open.map(t => `${t[0]} (${H(t[2])} open, ${t[1]}% used)`).join(", ")}. Suggested runs shows which blocked orders could fill it.`);
    if (b.length) out.push(`Top blocker: ${b[0][0]} (${b[0][1]} orders). ${b[1] ? `Next: ${b[1][0]} (${b[1][1]}).` : ""}`);
    if (M.unfit) out.push(`${M.unfit} orders do not fit inside the ${S.set.horizon}-workday planning window at current staffing.`);
  }
  return out;
}

/* ================= VIEWS ================= */
function vOverview() {
  const L = scoped(), M = metrics(L), T = TODAY(), days = workdaysFrom(T, 10);
  const deps = S.role === "dept" ? [S.dept] : FLOOR;
  const late = L.filter(o => pastDue(o) || atRisk(o)).sort((a, b) => (a.due || "").localeCompare(b.due || "")).slice(0, 8);
  const bl = blockers(L).slice(0, 7);
  const bk = backlogRows(L);
  $("v-overview").innerHTML = `
  <div class="vhead"><h2>Overview<small>${esc(ROLES[S.role].name)}${S.rep ? " · " + esc(S.rep) : ""} · as of ${esc(fmtLong(T))}</small></h2></div>
  <div class="kpis">
    ${kpi(num(M.open), "Open orders", "", `${num(M.pcs)} pcs · ${H(M.hrs)}`, "queue")}
    ${kpi(M.late, "Past ship date", M.late ? "hot" : "good", "", "queue:late")}
    ${kpi(M.risk, "Planned to run late", M.risk ? "warm" : "good", "finish after finish-by", "queue:risk")}
    ${kpi(H(M.readyHrs), "Ready to run", "good", `${M.ready.length} orders`, "runs")}
    ${kpi(M.waitArt, "Waiting on art / approval", M.waitArt ? "warm" : "", "", "reports:blockers")}
    ${kpi(M.util5 + "%", "Capacity used", M.util5 > 90 ? "hot" : "", `next 5 workdays · ${H(M.cap5 - M.used5)} open`, "plan")}
  </div>
  <div class="grid2">
    <div class="card span2"><h3>Focus for ${esc(ROLES[S.role].name.toLowerCase())}</h3><ul style="margin:6px 0 0;padding-left:18px">${focusText(L, M).map(t => `<li style="margin:4px 0">${esc(t)}</li>`).join("")}</ul></div>
    <div class="card span2"><h3>Capacity heatmap</h3><p class="sub">Planned machine-hours as a share of capacity, next 10 workdays. Auto-plan fills to ${100 - S.set.reserve}% to hold room for rushes.</p><div style="overflow-x:auto">${heatmap(days, deps)}</div></div>
    <div class="card"><h3>Backlog vs. capacity</h3><p class="sub">Open hours by department and how many full days of work that is.</p>${hbars(bk, 0, (v, r) => `${H(v)} · ${r.days.toFixed(1)}d`)}</div>
    <div class="card"><h3>What orders are waiting on</h3><p class="sub">Orders not ready, by blocker. One order can wait on several things.</p>${bl.length ? hbars(bl.map(([l, v]) => ({ l, v, col: "var(--warn)" }))) : '<p class="note">Nothing blocked.</p>'}</div>
    <div class="card span2"><h3>Needs attention</h3><p class="sub">Past ship date or planned to finish late, oldest first.</p>${table(ORDER_COLS.map(c => ({ l: c.l, num: c.num })), late.map(orderRow))}</div>
  </div>`;
}

function vPlan() {
  const T = TODAY(), mon = (() => { const d = parse(T); d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + S.week * 7); return ymd(d); })();
  const days = [0, 1, 2, 3, 4, 5, 6].map(i => addD(mon, i)).filter(d => S.set.days.includes(parse(d).getDay()));
  const deps = S.role === "dept" ? [S.dept] : FLOOR;
  const vis = new Set(scoped({ dept: false }).map(o => o.no));
  const n = days.length;
  let g = `<div class="plan" style="grid-template-columns:170px repeat(${n},minmax(150px,1fr))"><div class="hd">Department</div>`;
  for (const d of days) { let c = 0, u = 0; deps.forEach(dep => { const r = dayLoad(dep, d); c += r.c; u += r.u; });
    g += `<div class="hd${d === T ? " today" : ""}">${esc(fmtDay(d))}${factor(d) < 1 ? (factor(d) === 0 ? " · Closed" : " · Half day") : ""}<small>${c ? `${pct(u, c)}% · ${H(u)} of ${H(c)}` : "No capacity"}</small></div>`; }
  for (const dep of deps) {
    const cp = S.set.cap[dep], unit = DEPTS.find(x => x.k === dep).unit;
    g += `<div class="dl" style="--c:var(${DCOL[dep]})"><b>${esc(dep)}</b><small>A ${cp.A} · B ${cp.B} ${unit[1]}<br>${hh(cp.hrs)} hrs each per shift</small></div>`;
    for (const d of days) {
      if (!isWork(d)) { g += `<div class="cell closed"><span class="note">Closed</span></div>`; continue; }
      const shifts = ["A", "B"].map(sh => { const c = capOf(dep, sh, d), u = S.P.used[dep + "|" + d + "|" + sh] || 0, m = machines(dep, sh, d), ch = m !== cp[sh];
        return `<div class="shf${u > usable(dep, sh, d) + .05 ? " over" : ""}" style="--c:var(${DCOL[dep]})"><span class="mc${ch ? " ch" : ""}">${sh} <button type="button" data-mc="${esc(dep)}|${d}|${sh}|-1" aria-label="One fewer ${unit[0]}">-</button><b>${m}</b><button type="button" data-mc="${esc(dep)}|${d}|${sh}|1" aria-label="One more ${unit[0]}">+</button></span><div class="trk"><i style="width:${c ? Math.min(100, u / c * 100) : 0}%"></i>${c ? `<u style="left:${100 - S.set.reserve}%"></u>` : ""}</div><span>${hh(u)}/${hh(c)}</span></div>`; }).join("");
      const jobs = S.orders.filter(o => o.dept === dep && vis.has(o.no) && planOf(o)?.segs.some(x => x.d === d));
      const chips = jobs.map(o => { const segs = planOf(o).segs.filter(x => x.d === d); return jobChip(o, `${H(segs.reduce((t, x) => t + x.n, 0))} · ${[...new Set(segs.map(x => x.s))].join("+")}${!isReady(o) ? " · " + esc(o.stage) : ""}`); });
      const key = dep + d, open = S._expand?.[key];
      g += `<div class="cell">${shifts}<div class="jobs">${chips.slice(0, open ? 99 : 6).join("")}${chips.length > 6 ? `<button type="button" class="more" data-exp="${esc(key)}">${open ? "Show less" : `+${chips.length - 6} more`}</button>` : ""}</div></div>`;
    }
  }
  g += `</div>`;
  const changed = Object.keys(S.set.mc).length;
  $("v-plan").innerHTML = `<div class="vhead"><h2>${S.week === 0 ? "This week" : S.week === 1 ? "Next week" : S.week === -1 ? "Last week" : "Week of " + fmtD(mon)}<small>${fmtD(days[0])} to ${fmtD(days[days.length - 1])}</small></h2>
    <div class="acts"><button class="btn" type="button" data-wk="-1">&#8592; Prev</button><button class="btn" type="button" data-wk="0">This week</button><button class="btn" type="button" data-wk="1">Next &#8594;</button>
    <label class="chk"><input type="checkbox" id="pInclNR"${S.set.inclNR ? " checked" : ""}> Include orders not ready yet</label>${changed ? `<button class="btn sm" type="button" id="mcReset">Reset ${changed} staffing change${changed > 1 ? "s" : ""}</button>` : ""}</div></div>
    <p class="note">Auto-plan places work by finish-by date (ship date minus ${S.set.lead} workdays), fills each shift to ${100 - S.set.reserve}% and starts not-ready orders ${S.set.lead} workdays out. Striped cards are not ready yet. Use the - / + buttons to change how many ${"machines"} run on a shift; the plan re-flows right away.</p>
    <div class="plan-wrap">${g}</div>`;
}

function runSeq(dep, d) {
  const arr = [];
  for (const o of S.orders) { if (o.dept !== dep) continue; const p = planOf(o); if (!p) continue; for (const x of p.segs) if (x.d === d) arr.push({ o, s: x.s, n: x.n, cont: p.start < d, fin: p.end === d }); }
  const bySh = { A: [], B: [] }; arr.forEach(a => bySh[a.s].push(a));
  for (const sh of ["A", "B"]) {
    const L = bySh[sh];
    const fb = a => finishBy(a.o) || "9";
    // continuing work first, then group same customer together keyed on its earliest finish-by
    const custKey = {}; L.forEach(a => { const k = a.o.cust; custKey[k] = custKey[k] && custKey[k] < fb(a) ? custKey[k] : fb(a); });
    L.sort((a, b) => (b.cont - a.cont) || custKey[a.o.cust].localeCompare(custKey[b.o.cust]) || a.o.cust.localeCompare(b.o.cust) || fb(a).localeCompare(fb(b)) || a.o.no - b.o.no);
  }
  return bySh;
}
function fillCandidates(dep, d, open) {
  const T = TODAY(); let acc = 0; const out = [];
  const pool = S.orders.filter(o => o.dept === dep && !o.hold && o.units > 0 && !isReady(o) && !(planOf(o)?.start && planOf(o).start <= d)).sort((a, b) => (finishBy(a) || "9").localeCompare(finishBy(b) || "9"));
  for (const o of pool) { if (acc >= open) break; out.push(o); acc += o.hrs; }
  return out;
}
function vRuns() {
  const T = TODAY(), days = S.P.days;
  if (!S.runDay || !days.includes(S.runDay)) S.runDay = days[0];
  const d = S.runDay, deps = S.role === "dept" ? [S.dept] : (S.runDept ? [S.runDept] : FLOOR);
  const cards = deps.map(dep => {
    const seq = runSeq(dep, d), cA = capOf(dep, "A", d), cB = capOf(dep, "B", d);
    const uA = S.P.used[dep + "|" + d + "|A"] || 0, uB = S.P.used[dep + "|" + d + "|B"] || 0;
    const open = Math.max(0, usable(dep, "A", d) - uA) + Math.max(0, usable(dep, "B", d) - uB);
    const fill = open > 1 ? fillCandidates(dep, d, open) : [];
    const list = sh => { const L = seq[sh]; if (!L.length) return capOf(dep, sh, d) ? `<p class="note">Nothing planned.</p>` : `<p class="note">Shift not staffed.</p>`;
      let last = "", html = "";
      L.forEach((a, i) => { const sameNext = L[i + 1]?.o.cust === a.o.cust, samePrev = last === a.o.cust;
        if (sameNext && !samePrev) html += `<div class="grp">Batch: ${esc(a.o.cust)} (${L.filter(x => x.o.cust === a.o.cust).length} orders)</div>`;
        html += `<li data-no="${a.o.no}"><div><b>#${a.o.no}</b> ${esc(a.o.cust)}<small>${num(a.o.units)} pcs · ship ${fmtD(a.o.due)}${a.cont ? " · continuing" : ""}${a.fin ? "" : " · continues next shift/day"}${!isReady(a.o) ? " · waiting on " + esc(waitList(a.o).join(", ")) : ""}</small></div><div class="num"><b>${hh(a.n)}h</b><br>${statusPill(a.o)}</div></li>`; last = a.o.cust; });
      return `<ol>${html}</ol>`; };
    return `<div class="run" style="--c:var(${DCOL[dep]})"><h3><span>${esc(dep)}</span><span class="note">${H(uA + uB)} of ${H(cA + cB)}</span></h3>
      <div class="cap">${hbars([{ l: "A shift · " + machines(dep, "A", d), v: uA, c: DCOL[dep] }, { l: "B shift · " + machines(dep, "B", d), v: uB, c: DCOL[dep] }], Math.max(cA, cB, 1), (v, r) => `${hh(v)} / ${hh(r.l.startsWith("A") ? cA : cB)}`)}</div>
      <div class="grp">A shift</div>${list("A")}<div class="grp">B shift</div>${list("B")}
      ${open > 1 ? `<div class="fill"><h4>${H(open)} open. Could fill if unblocked:</h4>${fill.length ? fill.map(o => `<div data-no="${o.no}"><b>#${o.no}</b> ${esc(o.cust)} · ${H(o.hrs)} · waiting on ${esc(waitList(o).join(", ") || o.stage)}</div>`).join("") : '<span class="note">No blocked orders in this department. Pull work forward or move people to a busier department.</span>'}</div>` : ""}</div>`;
  }).join("");
  $("v-runs").innerHTML = `<div class="vhead"><h2>Suggested runs<small>${esc(fmtLong(d))}</small></h2><div class="acts">
    <label class="ctl"><span>Day</span><select id="runDay">${days.map(x => `<option value="${x}"${x === d ? " selected" : ""}>${esc(fmtDay(x))}${x === T ? " (today)" : ""}</option>`).join("")}</select></label>
    ${S.role === "dept" ? "" : `<label class="ctl"><span>Department</span><select id="runDept"><option value="">All departments</option>${FLOOR.map(x => `<option${x === S.runDept ? " selected" : ""}>${esc(x)}</option>`).join("")}</select></label>`}
    <button class="btn" type="button" id="runPrint">Print run sheet</button></div></div>
    <p class="note">Sequence per shift: work already in progress first, then the same customer batched together, then by finish-by date. Open capacity shows the blocked orders that would fill it, so leads know what to chase.</p>
    <div class="runs">${cards}</div>`;
}

function vQueue() {
  const Q = S.q; let L = scoped();
  if (Q.dept) L = L.filter(o => o.dept === Q.dept);
  if (Q.stage) L = L.filter(o => o.stage === Q.stage);
  if (Q.status === "late") L = L.filter(pastDue); else if (Q.status === "risk") L = L.filter(o => !pastDue(o) && atRisk(o));
  else if (Q.status === "ready") L = L.filter(isReady); else if (Q.status === "nr") L = L.filter(o => !isReady(o)); else if (Q.status === "unfit") L = L.filter(o => (planOf(o)?.rem || 0) > 0);
  if (Q.text) { const t = Q.text.toLowerCase(); L = L.filter(o => [o.no, o.cust, o.rep, o.dept, o.stage].join(" ").toLowerCase().includes(t)); }
  const key = { no: o => o.no, cust: o => o.cust, dept: o => o.dept, units: o => o.units, hrs: o => o.hrs, stage: o => o.stage, wait: o => waitList(o).join(), due: o => o.due || "9", fin: o => finishBy(o) || "9", end: o => planOf(o)?.end || "9", rep: o => o.rep }[Q.sort] || (o => o.no);
  L.sort((a, b) => { const x = key(a), y = key(b); return (typeof x === "number" ? x - y : String(x).localeCompare(String(y))) * Q.dir; });
  S._queue = L;
  const stages = [...new Set(S.orders.map(o => o.stage))];
  $("v-queue").innerHTML = `<div class="vhead"><h2>Queue<small>${L.length} orders · ${num(L.reduce((t, o) => t + o.units, 0))} pcs · ${H(L.reduce((t, o) => t + o.hrs, 0))}</small></h2><div class="acts">
    <input type="text" id="qText" placeholder="Search order, customer, rep" value="${esc(Q.text)}">
    ${S.role === "dept" ? "" : `<select id="qDept"><option value="">All departments</option>${FLOOR.map(x => `<option${x === Q.dept ? " selected" : ""}>${esc(x)}</option>`).join("")}</select>`}
    <select id="qStage"><option value="">All stages</option>${stages.map(x => `<option${x === Q.stage ? " selected" : ""}>${esc(x)}</option>`).join("")}</select>
    <select id="qStatus">${[["", "All"], ["late", "Past ship date"], ["risk", "Planned to run late"], ["ready", "Ready"], ["nr", "Not ready"], ["unfit", "Won't fit in window"]].map(([v, l]) => `<option value="${v}"${v === Q.status ? " selected" : ""}>${l}</option>`).join("")}</select>
    <button class="btn" type="button" id="qCsv">Export CSV</button></div></div>
    ${table(ORDER_COLS, L.map(orderRow), "qTable")}`;
}

function vShip() {
  const T = TODAY(), L = scoped().filter(o => S.role !== "dept" || o.dept === S.dept), days = workdaysFrom(T, 10);
  const late = L.filter(pastDue).sort((a, b) => a.due.localeCompare(b.due));
  const later = L.filter(o => o.due && o.due > days[days.length - 1]);
  const col = (title, sub, arr, cls = "") => `<div class="col ${cls}"><h4>${title}<small>${sub}</small></h4>${arr.map(o => jobChip(o, `${num(o.units)} pcs · ${esc(o.dept)}${atRisk(o) ? " · at risk" : ""}`)).join("") || '<span class="note">None</span>'}</div>`;
  $("v-ship").innerHTML = `<div class="vhead"><h2>Ship dates<small>${S.rep ? esc(S.rep) + " · " : ""}${L.length} open orders</small></h2></div>
    <div class="kpis">${kpi(late.length, "Past ship date", late.length ? "hot" : "good")}${kpi(L.filter(o => o.due >= T && o.due <= days[4]).length, "Due next 5 workdays")}${kpi(L.filter(o => !pastDue(o) && atRisk(o)).length, "Planned to run late", "warm")}${kpi(later.length, "Due later")}</div>
    <div class="cols">${col("Past due", `${late.length} orders`, late, "late")}${days.map(d => { const a = L.filter(o => o.due === d); return col(esc(fmtDay(d)), `${a.length} orders · ${num(a.reduce((t, o) => t + o.units, 0))} pcs`, a); }).join("")}${col("Later", `${later.length} orders`, later.sort((a, b) => a.due.localeCompare(b.due)))}</div>`;
}

function vDepts() {
  const L = scoped(), deps = S.role === "dept" ? [S.dept] : FLOOR;
  $("v-depts").innerHTML = `<div class="vhead"><h2>Departments<small>Every open order by stage</small></h2></div><div class="grid2">${deps.map(dep => {
    const D = L.filter(o => o.dept === dep), hrs = D.reduce((t, o) => t + o.hrs, 0);
    const st = STAGES.map(s => [s, D.filter(o => o.stage === s)]).filter(x => x[1].length);
    const bar = st.map(([s, a]) => `<i title="${esc(s)}: ${a.length}" style="display:block;height:100%;width:${a.length / Math.max(1, D.length) * 100}%;background:${s === "Ready" || s === "In production" ? "var(--ok)" : /Art|Approval/.test(s) ? "var(--warn)" : "var(--em)"}"></i>`).join("");
    return `<div class="card" style="border-top:4px solid var(${DCOL[dep]})"><h3>${esc(dep)}</h3><p class="sub">${D.length} orders · ${num(D.reduce((t, o) => t + o.units, 0))} pcs · ${H(hrs)} · ${D.filter(pastDue).length} past ship date</p>
      <div style="display:flex;height:10px;border-radius:5px;overflow:hidden;background:var(--panel2);margin-bottom:10px">${bar}</div>
      ${st.map(([s, a]) => `<details${s === "Ready" ? " open" : ""}><summary style="cursor:pointer;padding:6px 0"><b>${esc(s)}</b> <span class="note">${a.length} orders · ${H(a.reduce((t, o) => t + o.hrs, 0))}</span></summary><div class="jobs" style="margin-bottom:8px">${a.sort((x, y) => (x.due || "").localeCompare(y.due || "")).map(o => jobChip(o, `${num(o.units)} pcs · ship ${fmtD(o.due)}${waitList(o).length ? " · " + esc(waitList(o).join(", ")) : ""}`)).join("")}</div></details>`).join("") || '<p class="note">No open orders.</p>'}</div>`; }).join("")}</div>`;
}

const REPORTS = {
  late: { t: "Late and at-risk orders", d: "Past ship date or planned to finish after finish-by." },
  backlog: { t: "Backlog vs. capacity", d: "Hours of work by department and days to clear." },
  blockers: { t: "Blockers", d: "What not-ready orders are waiting on, and the hours stuck behind each." },
  reps: { t: "Rep book", d: "Orders, pieces, late and blocked work by rep." },
  cust: { t: "Top customers by hours", d: "Where shop time is going." },
  aging: { t: "Ship-date aging", d: "Open orders bucketed by how late or how far out." }
};
function vReports() {
  const L = scoped(), T = TODAY(); let body = "", exp = null;
  const r = S.report;
  if (r === "late") {
    const A = L.filter(o => pastDue(o) || atRisk(o)).sort((a, b) => (a.due || "").localeCompare(b.due || ""));
    body = `<div class="kpis">${kpi(A.filter(pastDue).length, "Past ship date", "hot")}${kpi(A.filter(o => !pastDue(o)).length, "Planned to run late", "warm")}${kpi(num(A.reduce((t, o) => t + o.units, 0)), "Pieces affected")}${kpi(H(A.reduce((t, o) => t + o.hrs, 0)), "Hours affected")}</div>${table(ORDER_COLS, A.map(orderRow))}`;
    exp = () => csv("late-and-at-risk.csv", ORDER_CSV_HEAD, A.map(orderCsvRow));
  } else if (r === "backlog") {
    const B = backlogRows(L);
    body = `<div class="card">${hbars(B, 0, (v, x) => `${H(v)}`)}</div><br>${table([{ l: "Department" }, { l: "Open hrs", num: 1 }, { l: "Ready hrs", num: 1 }, { l: "Not-ready hrs", num: 1 }, { l: "Capacity / day", num: 1 }, { l: "Days to clear", num: 1 }], B.map(x => `<tr><td><i class="sw" style="background:var(${x.c})"></i>${esc(x.l)}</td><td class="num">${hh(x.v)}</td><td class="num">${hh(x.rdy)}</td><td class="num">${hh(x.v - x.rdy)}</td><td class="num">${hh(x.daily)}</td><td class="num">${x.days.toFixed(1)}</td></tr>`))}`;
    exp = () => csv("backlog-vs-capacity.csv", ["Department", "Open hrs", "Ready hrs", "Not-ready hrs", "Capacity per day", "Days to clear"], B.map(x => [x.l, r2(x.v), r2(x.rdy), r2(x.v - x.rdy), r2(x.daily), x.days.toFixed(1)]));
  } else if (r === "blockers") {
    const m = {}; for (const o of L) for (const w of new Set(waitList(o).map(blockerGroup))) { (m[w] = m[w] || []).push(o); }
    const rows = Object.entries(m).sort((a, b) => b[1].length - a[1].length);
    body = `<div class="card">${hbars(rows.map(([l, a]) => ({ l, v: a.length, col: "var(--warn)" })), 0, (v) => v + " orders")}</div><br>${table([{ l: "Waiting on" }, { l: "Orders", num: 1 }, { l: "Pcs", num: 1 }, { l: "Hours", num: 1 }, { l: "Past ship date", num: 1 }, { l: "Oldest ship date" }], rows.map(([l, a]) => `<tr><td class="wait">${esc(l)}</td><td class="num">${a.length}</td><td class="num">${num(a.reduce((t, o) => t + o.units, 0))}</td><td class="num">${hh(a.reduce((t, o) => t + o.hrs, 0))}</td><td class="num">${a.filter(pastDue).length}</td><td>${fmtD(a.map(o => o.due).sort()[0])}</td></tr>`))}`;
    exp = () => csv("blockers.csv", ["Waiting on", "Orders", "Pieces", "Hours", "Past ship date"], rows.map(([l, a]) => [l, a.length, a.reduce((t, o) => t + o.units, 0), r2(a.reduce((t, o) => t + o.hrs, 0)), a.filter(pastDue).length]));
  } else if (r === "reps") {
    const reps = [...new Set(L.map(o => o.rep))].sort().map(rep => { const a = L.filter(o => o.rep === rep); return { rep, n: a.length, pcs: a.reduce((t, o) => t + o.units, 0), hrs: a.reduce((t, o) => t + o.hrs, 0), late: a.filter(pastDue).length, risk: a.filter(o => !pastDue(o) && atRisk(o)).length, art: a.filter(o => waitList(o).some(w => /art|approval/i.test(w))).length }; });
    body = `<p class="banner" style="margin:0 0 12px">Rep assignments in the seed data are demo values until the live ManageOrders feed is connected.</p>${table([{ l: "Rep" }, { l: "Orders", num: 1 }, { l: "Pcs", num: 1 }, { l: "Hours", num: 1 }, { l: "Past ship date", num: 1 }, { l: "At risk", num: 1 }, { l: "Waiting on art/approval", num: 1 }], reps.map(x => `<tr class="row" data-rep="${esc(x.rep)}"><td>${esc(x.rep)}</td><td class="num">${x.n}</td><td class="num">${num(x.pcs)}</td><td class="num">${hh(x.hrs)}</td><td class="num${x.late ? " late" : ""}">${x.late}</td><td class="num">${x.risk}</td><td class="num">${x.art}</td></tr>`))}`;
    exp = () => csv("rep-book.csv", ["Rep", "Orders", "Pieces", "Hours", "Past ship date", "At risk", "Waiting on art/approval"], reps.map(x => [x.rep, x.n, x.pcs, r2(x.hrs), x.late, x.risk, x.art]));
  } else if (r === "cust") {
    const m = {}; L.forEach(o => { const c = m[o.cust] = m[o.cust] || { cust: o.cust, n: 0, pcs: 0, hrs: 0, late: 0 }; c.n++; c.pcs += o.units; c.hrs += o.hrs; c.late += pastDue(o) ? 1 : 0; });
    const rows = Object.values(m).sort((a, b) => b.hrs - a.hrs), tot = rows.reduce((t, x) => t + x.hrs, 0);
    body = `<div class="card">${hbars(rows.slice(0, 12).map(x => ({ l: x.cust.length > 22 ? x.cust.slice(0, 21) + "..." : x.cust, v: x.hrs })), 0, v => `${H(v)} · ${pct(v, tot)}%`)}</div><br>${table([{ l: "Customer" }, { l: "Orders", num: 1 }, { l: "Pcs", num: 1 }, { l: "Hours", num: 1 }, { l: "Share", num: 1 }, { l: "Past ship date", num: 1 }], rows.map(x => `<tr><td>${esc(x.cust)}</td><td class="num">${x.n}</td><td class="num">${num(x.pcs)}</td><td class="num">${hh(x.hrs)}</td><td class="num">${pct(x.hrs, tot)}%</td><td class="num">${x.late}</td></tr>`))}`;
    exp = () => csv("top-customers.csv", ["Customer", "Orders", "Pieces", "Hours", "Share %", "Past ship date"], rows.map(x => [x.cust, x.n, x.pcs, r2(x.hrs), pct(x.hrs, tot), x.late]));
  } else if (r === "aging") {
    const B = [["30+ days past ship", o => o.due && daysBetween(o.due, T) > 30], ["8 to 30 days past", o => o.due && daysBetween(o.due, T) > 7 && daysBetween(o.due, T) <= 30], ["1 to 7 days past", o => o.due && daysBetween(o.due, T) >= 1 && daysBetween(o.due, T) <= 7], ["Due within 7 days", o => o.due && daysBetween(T, o.due) >= 0 && daysBetween(T, o.due) <= 7], ["Due in 8 to 14 days", o => o.due && daysBetween(T, o.due) > 7 && daysBetween(T, o.due) <= 14], ["Due later", o => o.due && daysBetween(T, o.due) > 14]];
    const rows = B.map(([l, f], i) => { const a = L.filter(f); return { l, a, col: i < 3 ? "var(--bad)" : "var(--brand)" }; });
    body = `<div class="card">${hbars(rows.map(x => ({ l: x.l, v: x.a.length, col: x.col })), 0, v => v + " orders")}</div><br>${rows.map(x => x.a.length ? `<details><summary style="cursor:pointer;padding:6px 0"><b>${esc(x.l)}</b> <span class="note">${x.a.length} orders</span></summary>${table(ORDER_COLS, x.a.map(orderRow))}</details>` : "").join("")}`;
    exp = () => csv("ship-date-aging.csv", ["Bucket", ...ORDER_CSV_HEAD], rows.flatMap(x => x.a.map(o => [x.l, ...orderCsvRow(o)])));
  }
  S._exp = exp;
  $("v-reports").innerHTML = `<div class="vhead"><h2>Reports<small>${S.rep ? esc(S.rep) : "Whole shop"}</small></h2><div class="acts"><button class="btn" type="button" id="repCsv">Export CSV</button><button class="btn" type="button" id="repPrint">Print</button></div></div>
    <div class="rep-list">${Object.entries(REPORTS).map(([k, v]) => `<button type="button" class="rep-btn" data-rep-k="${k}" aria-pressed="${k === r}"><b>${v.t}</b><small>${v.d}</small></button>`).join("")}</div>
    <h3 style="margin:6px 0 12px">${REPORTS[r].t}</h3>${body}`;
}

function vCapacity() {
  const s = S.set, offs = Object.entries(s.off).sort();
  $("v-capacity").innerHTML = `<div class="vhead"><h2>Capacity<small>Saved in this browser. Changes re-plan right away.</small></h2><div class="acts"><button class="btn" type="button" id="capReset">Reset to defaults</button></div></div>
  <div class="grid2"><div class="card span2"><h3>Usual staffing</h3><p class="sub">Machine-hours model: machines running per shift × hours per machine. Defaults come from the Dec 22 status update (A/B split is assumed for everything except screen print).</p>
  <div style="overflow-x:auto"><table class="capf"><thead><tr><th>Department</th><th>A shift</th><th>B shift</th><th>Hrs per machine per shift</th><th>Hrs per day</th></tr></thead><tbody>
  ${FLOOR.map(dep => { const c = s.cap[dep]; return `<tr><td><i class="sw" style="background:var(${DCOL[dep]})"></i>${esc(dep)}</td><td><input type="number" min="0" max="20" step="1" data-cap="${esc(dep)}|A" value="${c.A}"></td><td><input type="number" min="0" max="20" step="1" data-cap="${esc(dep)}|B" value="${c.B}"></td><td><input type="number" min="0" max="12" step="0.01" data-cap="${esc(dep)}|hrs" value="${c.hrs}"></td><td>${hh((c.A + c.B) * c.hrs)}</td></tr>`; }).join("")}
  </tbody></table></div></div>
  <div class="card"><h3>Planning rules</h3>
   <p><label class="chk">Rush reserve % <input type="number" id="cfReserve" min="0" max="50" value="${s.reserve}"></label></p>
   <p><label class="chk">Finish-by lead (workdays before ship) <input type="number" id="cfLead" min="0" max="10" value="${s.lead}"></label></p>
   <p><label class="chk">Planning window (workdays) <input type="number" id="cfHorizon" min="5" max="40" value="${s.horizon}"></label></p>
   <p><label class="chk"><input type="checkbox" id="cfNR"${s.inclNR ? " checked" : ""}> Include orders that aren't ready (start ${s.lead} workdays out)</label></p>
   <p><label class="chk">Board date <select id="cfAsOf"><option value="data"${s.asOfMode === "data" ? " selected" : ""}>Data snapshot (${esc(fmtD(S.meta.asOf))})</option><option value="today"${s.asOfMode === "today" ? " selected" : ""}>Today's date</option></select></label></p></div>
  <div class="card"><h3>Days off and short days</h3><p class="sub">0 = closed, 0.5 = half day.</p>
   ${offs.map(([d, f]) => `<div class="chk" style="margin:6px 0"><b style="min-width:150px;color:var(--ink)">${esc(fmtDay(d))}</b> ${Number(f) === 0 ? "Closed" : Math.round(f * 100) + "% day"} <button class="btn sm" type="button" data-deloff="${d}">Remove</button></div>`).join("") || '<p class="note">None set.</p>'}
   <div class="acts" style="margin-top:10px"><input type="date" id="offD"><select id="offF"><option value="0">Closed</option><option value="0.5">Half day</option><option value="0.75">75% day</option></select><button class="btn" type="button" id="offAdd">Add</button></div></div></div>`;
}

/* ================= RENDER / NAV ================= */
const VIEWS = { overview: vOverview, plan: vPlan, runs: vRuns, queue: vQueue, ship: vShip, depts: vDepts, reports: vReports, capacity: vCapacity };
function renderTabs() {
  const R = ROLES[S.role]; if (!R.tabs.includes(S.tab)) S.tab = R.def;
  const L = scoped(), counts = { queue: L.length, ship: L.filter(pastDue).length };
  $("tabs").innerHTML = R.tabs.map(t => `<button type="button" role="tab" data-tab="${t}" aria-selected="${t === S.tab}">${TABS[t]}${counts[t] ? `<span class="n">${counts[t]}</span>` : ""}</button>`).join("");
  document.querySelectorAll(".view").forEach(v => v.classList.toggle("on", v.id === "v-" + S.tab));
}
function render() {
  if (!S.P) return;
  renderTabs(); VIEWS[S.tab]();
  $("deptCtl").hidden = S.role !== "dept";
}
function go(target) {
  const [tab, arg] = target.split(":");
  if (tab === "queue") { S.q.status = arg || ""; }
  if (tab === "reports" && arg) S.report = arg;
  if (!ROLES[S.role].tabs.includes(tab)) { S.role = "lead"; $("role").value = "lead"; }
  S.tab = tab; render(); window.scrollTo({ top: 0, behavior: "smooth" });
}

/* ================= DRAWER ================= */
function openOrder(no) {
  const o = S.byNo[no]; if (!o) return; const p = planOf(o);
  const demo = f => (S.meta.demoFields || []).includes(f) ? '<span class="demo">demo</span>' : "";
  $("drawerBody").innerHTML = `<p class="note" style="margin:0">${esc(o.dept)}</p><h2 style="margin:2px 0 6px">#${o.no} ${esc(o.cust)}</h2><div>${pill(o)} ${statusPill(o)}</div>
  <dl class="kv"><dt>Pieces</dt><dd>${num(o.units)}</dd><dt>Est. hours</dt><dd>${H(o.hrs)}</dd><dt>Ship date</dt><dd>${fmtLong(o.due)}${o.dueApprox ? ' <span class="demo">estimated</span>' : ""}</dd><dt>Finish by</dt><dd>${fmtD(finishBy(o))}</dd><dt>Ordered</dt><dd>${fmtD(o.ordered)}${demo("ordered")}</dd><dt>Rep</dt><dd>${esc(o.rep)}${demo("rep")}</dd>
  <dt>Waiting on</dt><dd class="wait">${esc(waitList(o).join(", ")) || '<span class="okt">Nothing. Ready to run.</span>'}</dd></dl>
  <h3 style="font-size:14px;margin:16px 0 6px">Planned shifts</h3>
  ${p?.segs.length ? table([{ l: "Day" }, { l: "Shift" }, { l: "Hours", num: 1 }], p.segs.map(x => `<tr><td>${esc(fmtDay(x.d))}</td><td>${x.s}</td><td class="num">${hh(x.n)}</td></tr>`)) : '<p class="note">Not planned in the current window.</p>'}
  ${p?.rem ? `<p class="late">${H(p.rem)} does not fit inside the ${S.set.horizon}-workday window.</p>` : ""}
  ${p?.late && p.end ? `<p class="late">Planned to finish ${fmtD(p.end)}, after finish-by ${fmtD(finishBy(o))}.</p>` : ""}
  <p style="margin-top:18px"><a href="${CONFIG.moOrderUrl}${o.no}" target="_blank" rel="noopener">Open in ManageOrders &#8599;</a></p>`;
  $("drawer").classList.add("on"); $("scrim").classList.add("on"); $("drawer").setAttribute("aria-hidden", "false"); $("drawerX").focus();
}
function closeDrawer() { $("drawer").classList.remove("on"); $("scrim").classList.remove("on"); $("drawer").setAttribute("aria-hidden", "true"); }

/* ================= EVENTS ================= */
function bind() {
  $("tabs").addEventListener("click", e => { const b = e.target.closest("[data-tab]"); if (b) { S.tab = b.dataset.tab; render(); } });
  $("role").addEventListener("change", e => { S.role = e.target.value; S.tab = ROLES[S.role].def; $("repCtl").hidden = false; render(); if (S.role === "tv") Present.open(); });
  $("deptSel").addEventListener("change", e => { S.dept = e.target.value; render(); });
  $("repSel").addEventListener("change", e => { S.rep = e.target.value; render(); });
  $("presentBtn").addEventListener("click", () => Present.open());
  $("drawerX").addEventListener("click", closeDrawer); $("scrim").addEventListener("click", closeDrawer);
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") { closeDrawer(); }
    if ((e.key === "p" || e.key === "P") && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName) && $("present").hidden) Present.open();
  });
  $("main").addEventListener("click", e => {
    const t = e.target;
    const no = t.closest("[data-no]"); if (no && !t.closest("button[data-mc]")) { openOrder(Number(no.dataset.no)); return; }
    const g = t.closest("[data-go]"); if (g) { go(g.dataset.go); return; }
    const mc = t.closest("[data-mc]"); if (mc) { const [dep, d, sh, dl] = mc.dataset.mc.split("|"); const k = dep + "|" + d + "|" + sh; const v = Math.max(0, Math.min(S.set.cap[dep].max || 12, machines(dep, sh, d) + Number(dl))); if (v === S.set.cap[dep][sh]) delete S.set.mc[k]; else S.set.mc[k] = v; saveSet(); return; }
    const ex = t.closest("[data-exp]"); if (ex) { S._expand = S._expand || {}; S._expand[ex.dataset.exp] = !S._expand[ex.dataset.exp]; render(); return; }
    const wk = t.closest("[data-wk]"); if (wk) { const v = Number(wk.dataset.wk); S.week = v === 0 ? 0 : S.week + v; render(); return; }
    const th = t.closest("th[data-sort]"); if (th && S.tab === "queue") { const k = th.dataset.sort; S.q.dir = S.q.sort === k ? -S.q.dir : 1; S.q.sort = k; render(); return; }
    const rk = t.closest("[data-rep-k]"); if (rk) { S.report = rk.dataset.repK; render(); return; }
    const rr = t.closest("[data-rep]"); if (rr) { S.rep = rr.dataset.rep; $("repSel").value = S.rep; render(); return; }
    const del = t.closest("[data-deloff]"); if (del) { delete S.set.off[del.dataset.deloff]; saveSet(); return; }
    if (t.id === "mcReset") { S.set.mc = {}; saveSet(); }
    if (t.id === "qCsv") csv("production-queue.csv", ORDER_CSV_HEAD, (S._queue || []).map(orderCsvRow));
    if (t.id === "repCsv" && S._exp) S._exp();
    if (t.id === "repPrint" || t.id === "runPrint") window.print();
    if (t.id === "capReset") { S.set = clone(DEFAULTS); saveSet(); }
    if (t.id === "offAdd") { const d = $("offD").value; if (/^\d{4}-\d{2}-\d{2}$/.test(d)) { S.set.off[d] = Number($("offF").value); saveSet(); } }
  });
  $("main").addEventListener("keydown", e => { if ((e.key === "Enter" || e.key === " ") && e.target.matches(".kpi.click")) { e.preventDefault(); go(e.target.dataset.go); } });
  $("main").addEventListener("change", e => {
    const t = e.target;
    if (t.id === "pInclNR" || t.id === "cfNR") { S.set.inclNR = t.checked; saveSet(); }
    if (t.id === "runDay") { S.runDay = t.value; render(); }
    if (t.id === "runDept") { S.runDept = t.value; render(); }
    if (t.id === "qDept") { S.q.dept = t.value; render(); }
    if (t.id === "qStage") { S.q.stage = t.value; render(); }
    if (t.id === "qStatus") { S.q.status = t.value; render(); }
    if (t.dataset.cap) { const [dep, f] = t.dataset.cap.split("|"); const v = Math.max(0, Number(t.value) || 0); S.set.cap[dep][f] = f === "hrs" ? Math.min(12, v) : Math.min(20, Math.round(v)); saveSet(); }
    if (t.id === "cfReserve") { S.set.reserve = Math.max(0, Math.min(50, Number(t.value) || 0)); saveSet(); }
    if (t.id === "cfLead") { S.set.lead = Math.max(0, Math.min(10, Math.round(Number(t.value) || 0))); saveSet(); }
    if (t.id === "cfHorizon") { S.set.horizon = Math.max(5, Math.min(40, Math.round(Number(t.value) || 15))); saveSet(); }
    if (t.id === "cfAsOf") { S.set.asOfMode = t.value; saveSet(); }
  });
  let qt; $("main").addEventListener("input", e => { if (e.target.id === "qText") { clearTimeout(qt); const v = e.target.value; qt = setTimeout(() => { S.q.text = v; render(); const i = $("qText"); if (i) { i.focus(); i.setSelectionRange(v.length, v.length); } }, 250); } });
}

/* ================= PRESENTATION MODE ================= */
const Present = (() => {
  let i = 0, timer = null, start = 0, playing = true, raf = null;
  function slides() {
    const L = scoped(), M = metrics(L), T = TODAY(), days = workdaysFrom(T, 8), deps = S.role === "dept" ? [S.dept] : FLOOR;
    const late = L.filter(o => pastDue(o) || atRisk(o)).sort((a, b) => (a.due || "").localeCompare(b.due || "")).slice(0, 12);
    const runs = deps.map(dep => { const s = runSeq(dep, T); return { dep, L: [...s.A, ...s.B].filter((a, k, arr) => arr.findIndex(x => x.o.no === a.o.no) === k).slice(0, 4) }; });
    const ship = workdaysFrom(T, 5).map(d => ({ d, a: L.filter(o => o.due === d) }));
    return [
      { t: "Shop snapshot", h: `<h1>Production board <em>${esc(fmtLong(T))}</em></h1><p class="lead">${num(M.open)} open orders · ${num(M.pcs)} pieces · ${H(M.hrs)} of work${S.rep ? " · " + esc(S.rep) : ""}</p><div class="kpis p-kpis">${kpi(M.late, "Past ship date", M.late ? "hot" : "good")}${kpi(M.risk, "Planned to run late", "warm")}${kpi(H(M.readyHrs), "Ready to run", "good")}${kpi(M.util5 + "%", "Capacity used, next 5 days")}</div>` },
      { t: "Capacity", h: `<h1>Capacity <em>next 8 workdays</em></h1><p class="lead">Planned hours as a share of each department's capacity.</p>${heatmap(days, deps)}` },
      { t: "Today's runs", h: `<h1>Running <em>${esc(fmtDay(T))}</em></h1><p class="lead">First jobs up in each department.</p><div class="p-list">${runs.map(r => r.L.map(a => `<div style="--c:var(${DCOL[r.dep]})"><span><b>#${a.o.no}</b> ${esc(a.o.cust)}<br><small>${esc(r.dep)} · ${num(a.o.units)} pcs</small></span><b>${hh(a.n)}h</b></div>`).join("")).join("") || "<p>Nothing planned today.</p>"}</div>` },
      { t: "Late and at risk", h: `<h1>Needs attention <em>${late.length ? "" : "none"}</em></h1><p class="lead">Past ship date or planned to finish late.</p><div class="p-list">${late.map(o => `<div style="--c:var(${pastDue(o) ? "--bad" : "--warn"})"><span><b>#${o.no}</b> ${esc(o.cust)}<br><small>${esc(o.dept)} · ship ${fmtD(o.due)}${waitList(o).length ? " · " + esc(waitList(o)[0]) : ""}</small></span><small>${pastDue(o) ? daysBetween(o.due, T) + "d late" : "at risk"}</small></div>`).join("")}</div>` },
      { t: "Blockers", h: `<h1>What's holding work <em>up</em></h1><p class="lead">Not-ready orders by what they are waiting on.</p>${hbars(blockers(L).slice(0, 6).map(([l, v]) => ({ l, v, col: "var(--warn)" })), 0, v => v + " orders")}` },
      { t: "Ship this week", h: `<h1>Shipping <em>next 5 workdays</em></h1><p class="lead">Orders by requested ship date.</p>${hbars(ship.map(x => ({ l: fmtDay(x.d), v: x.a.length })), 0, (v, r) => v + " orders")}` },
      { t: "Backlog", h: `<h1>Backlog <em>vs. capacity</em></h1><p class="lead">Open hours by department and days of work at usual staffing.</p>${hbars(backlogRows(L), 0, (v, r) => `${H(v)} · ${r.days.toFixed(1)}d`)}` }
    ];
  }
  function show(k) {
    const sl = slides(); i = (k + sl.length) % sl.length;
    $("pStage").innerHTML = sl[i].h;
    $("pMeta").textContent = `${sl[i].t} · ${i + 1} of ${sl.length} · ${S.meta.source ? "Data: " + fmtFresh() : ""}`;
    $("pDots").innerHTML = sl.map((s, j) => `<button type="button" class="${j === i ? "on" : ""}" data-p="${j}" aria-label="${esc(s.t)}"></button>`).join("");
    start = performance.now();
  }
  function tick(now) { const p = Math.min(1, (now - start) / (CONFIG.presentSeconds * 1000)); $("pProg").style.width = (playing ? p * 100 : 0) + "%"; if (playing && p >= 1) show(i + 1); raf = requestAnimationFrame(tick); }
  function open() { $("present").hidden = false; playing = true; $("pPlay").innerHTML = "&#10074;&#10074;"; show(0); cancelAnimationFrame(raf); raf = requestAnimationFrame(tick); try { document.documentElement.requestFullscreen?.(); } catch (e) {} }
  function close() { $("present").hidden = true; cancelAnimationFrame(raf); try { if (document.fullscreenElement) document.exitFullscreen(); } catch (e) {} }
  function init() {
    $("pNext").addEventListener("click", () => show(i + 1)); $("pPrev").addEventListener("click", () => show(i - 1)); $("pExit").addEventListener("click", close);
    $("pPlay").addEventListener("click", () => { playing = !playing; $("pPlay").innerHTML = playing ? "&#10074;&#10074;" : "&#9654;"; start = performance.now(); });
    $("pDots").addEventListener("click", e => { const b = e.target.closest("[data-p]"); if (b) show(Number(b.dataset.p)); });
    document.addEventListener("keydown", e => { if ($("present").hidden) return; if (e.key === "ArrowRight" || e.key === " ") { e.preventDefault(); show(i + 1); } if (e.key === "ArrowLeft") show(i - 1); if (e.key === "Escape") close(); });
  }
  return { open, close, init };
})();

/* ================= CHAT ================= */
const Chat = (() => {
  let ai = false; const hist = [];
  const DEPWORDS = [[/screen|press(?!es)|sp\b/, "Screen print"], [/embroid|emb\b|stitch/, "Embroidery"], [/dtg|direct to garment/, "DTG"], [/heat|transfer|htv/, "Heat transfer"], [/laser|engrav/, "Laser"]];
  const findDept = q => (DEPWORDS.find(([r]) => r.test(q)) || [])[1];
  function findDay(q) {
    const T = TODAY(), days = S.P.days;
    if (/tomorrow/.test(q)) return addWork(T, 1);
    if (/today|now/.test(q)) return days[0];
    const dn = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"].findIndex(d => q.includes(d) || q.includes(d.slice(0, 3) + " "));
    if (dn >= 0) return days.find(d => parse(d).getDay() === dn);
    return null;
  }
  const line = o => `#${o.no} ${o.cust} · ${o.dept} · ${num(o.units)} pcs · ship ${fmtD(o.due)}${pastDue(o) ? ` (${daysBetween(o.due, TODAY())}d late)` : atRisk(o) ? " (at risk)" : ""}${waitList(o).length ? " · waiting on " + waitList(o).join(", ") : ""}`;
  const list = (L, n = 8) => L.slice(0, n).map(o => "• " + line(o)).join("\n") + (L.length > n ? `\n...and ${L.length - n} more.` : "");
  function local(q0) {
    const q = q0.toLowerCase(), dep = findDept(q), day = findDay(q);
    let L = S.orders.filter(o => o.stage !== "Shipped"); if (S.rep) L = L.filter(o => o.rep === S.rep); if (dep) L = L.filter(o => o.dept === dep);
    const m = q.match(/#?\b(\d{5})\b/);
    if (m) { const o = S.byNo[Number(m[1])]; if (!o) return `I don't see order #${m[1]} in the open orders on the board.`; const p = planOf(o);
      return `${line(o)}\nStage: ${o.stage}. ${H(o.hrs)} estimated. Finish by ${fmtD(finishBy(o))}.\n${p?.segs.length ? "Planned: " + p.segs.map(x => `${fmtD(x.d)} ${x.s} (${hh(x.n)}h)`).join(", ") : "Not planned in the current window."}${p?.late ? "\nThis order is planned to finish late." : ""}`; }
    const rep = [...new Set(S.orders.map(o => o.rep))].find(r => q.includes(r.toLowerCase()) || q.includes(r.split(" ")[0].toLowerCase() + "'s"));
    if (rep) { const a = S.orders.filter(o => o.rep === rep); return `${rep} has ${a.length} open orders (${num(a.reduce((t, o) => t + o.units, 0))} pcs). ${a.filter(pastDue).length} past ship date, ${a.filter(o => !pastDue(o) && atRisk(o)).length} at risk.\n${list(a.filter(o => pastDue(o) || atRisk(o)), 6)}\n(Rep assignments are demo values in the seed data.)`; }
    if (/late|past due|overdue|behind/.test(q)) { const a = L.filter(pastDue).sort((x, y) => x.due.localeCompare(y.due)); return a.length ? `${a.length} ${dep || ""} orders are past their ship date:\n${list(a)}` : `Nothing ${dep ? "in " + dep + " " : ""}is past its ship date.`; }
    if (/risk|run late|slip|miss/.test(q)) { const a = L.filter(o => !pastDue(o) && atRisk(o)); return a.length ? `${a.length} orders are planned to finish after their finish-by date:\n${list(a)}` : "No orders are planned to finish late beyond the ones already past due."; }
    if (/capacity|room|open|available|utiliz|busy|full|slack/.test(q)) {
      const deps = dep ? [dep] : FLOOR, ds = day ? [day] : workdaysFrom(TODAY(), 5);
      return `${day ? fmtDay(day) : "Next 5 workdays"}:\n` + deps.map(dp => { let c = 0, u = 0; ds.forEach(d => { const r = dayLoad(dp, d); c += r.c; u += r.u; }); return `• ${dp}: ${H(u)} planned of ${H(c)} (${pct(u, c)}%), ${H(Math.max(0, c - u))} open`; }).join("\n") + `\nAuto-plan holds ${S.set.reserve}% back for rushes.`; }
    if (/run|next|schedul|priorit|what should|work on|start/.test(q)) {
      const d = day || S.P.days[0], deps = dep ? [dep] : FLOOR;
      return `Suggested runs for ${fmtDay(d)}:\n` + deps.map(dp => { const s = runSeq(dp, d), a = [...s.A, ...s.B]; return a.length ? `${dp}:\n` + a.slice(0, 5).map((x, k) => `  ${k + 1}. #${x.o.no} ${x.o.cust} · ${hh(x.n)}h ${x.s} shift`).join("\n") + (a.length > 5 ? `\n  ...${a.length - 5} more` : "") : `${dp}: nothing planned.`; }).join("\n"); }
    if (/wait|block|stuck|art|approval|screen|blank|receiv|purchas/.test(q)) { const b = blockers(L); const spec = b.find(([k]) => q.includes(k.toLowerCase().split(" ")[0])); if (spec && !/what|block|stuck/.test(q)) { const a = L.filter(o => waitList(o).some(w => blockerGroup(w) === spec[0])); return `${a.length} orders waiting on ${spec[0].toLowerCase()}:\n${list(a)}`; } return `Not-ready orders by blocker${dep ? " in " + dep : ""}:\n` + b.map(([k, v]) => `• ${k}: ${v}`).join("\n"); }
    const cust = S.orders.find(o => { const c = o.cust.toLowerCase().replace(/[^a-z0-9 ]/g, ""); return c.length > 2 && (q.includes(c) || c.split(" ").filter(w => w.length > 3 && !/llc|inc|the|and/.test(w)).some(w => q.includes(w))); });
    if (cust) { const a = S.orders.filter(o => o.cust === cust.cust); return `${cust.cust}: ${a.length} open orders.\n${list(a)}`; }
    if (/summary|status|overview|how are we|how's|hows|state/.test(q) || dep) { const M = metrics(L); return `${dep || "Shop"} summary as of ${fmtDay(TODAY())}: ${M.open} open orders, ${num(M.pcs)} pcs, ${H(M.hrs)}. ${M.late} past ship date, ${M.risk} planned to run late. ${H(M.readyHrs)} is ready to run. Capacity next 5 workdays is ${M.util5}% planned.`; }
    return "I can answer from the board data. Try:\n• What's late in embroidery?\n• How much capacity is open Thursday?\n• What should screen print run tomorrow?\n• What is order 82607 waiting on?\n• What's blocking work?\n• Show Greek House orders";
  }
  function context() {
    const L = S.orders, M = metrics(L), T = TODAY();
    const cap = FLOOR.map(dep => `${dep}: ` + workdaysFrom(T, 5).map(d => { const r = dayLoad(dep, d); return `${d} ${hh(r.u)}/${hh(r.c)}h`; }).join(", ")).join("\n");
    return `As-of date: ${T}. Data source: ${S.meta.source || "static"} pulled ${S.meta.pulledAt || ""}. Rep and ordered fields are demo values.
Rules: finish-by = ship date minus ${S.set.lead} workdays; auto-plan fills shifts to ${100 - S.set.reserve}%.
Totals: ${M.open} open orders, ${M.pcs} pcs, ${r2(M.hrs)} hrs, ${M.late} past ship date, ${M.risk} planned late.
Capacity next 5 workdays (planned/capacity):\n${cap}
Orders (no|customer|dept|pcs|hrs|stage|waiting|ship|finishBy|plannedEnd|rep):
${L.map(o => [o.no, o.cust, o.dept, o.units, o.hrs, o.stage, waitList(o).join("/"), o.due, finishBy(o), planOf(o)?.end || "", o.rep].join("|")).join("\n")}`;
  }
  function add(role, text, src) { const d = document.createElement("div"); d.className = "msg " + role; d.textContent = text; if (src) { const s = document.createElement("span"); s.className = "src"; s.textContent = src; d.appendChild(s); } $("chatLog").appendChild(d); $("chatLog").scrollTop = 1e9; return d; }
  async function ask(q) {
    q = q.trim(); if (!q) return; add("u", q); $("chatIn").value = "";
    if (ai) {
      const w = add("b", "Thinking...");
      try {
        const r = await fetch(CONFIG.chatUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: q, context: context(), history: hist.slice(-6) }) });
        const j = await r.json(); if (!r.ok || !j.answer) throw new Error(j.error || "No answer");
        w.textContent = j.answer; const s = document.createElement("span"); s.className = "src"; s.textContent = "AI · from board data"; w.appendChild(s);
        hist.push({ role: "user", text: q }, { role: "model", text: j.answer }); return;
      } catch (e) { w.remove(); }
    }
    add("b", local(q), "Board data");
  }
  async function init() {
    $("chatFab").addEventListener("click", () => { $("chat").hidden = !$("chat").hidden; if (!$("chat").hidden) $("chatIn").focus(); });
    $("chatX").addEventListener("click", () => { $("chat").hidden = true; });
    $("chatForm").addEventListener("submit", e => { e.preventDefault(); ask($("chatIn").value); });
    const sug = ["What's late?", "Open capacity this week", "What should embroidery run tomorrow?", "What's blocking work?"];
    $("chatChips").innerHTML = sug.map(s => `<button type="button" class="chip">${esc(s)}</button>`).join("");
    $("chatChips").addEventListener("click", e => { const b = e.target.closest(".chip"); if (b) ask(b.textContent); });
    add("b", "Hi! Ask me about late orders, capacity, what to run next, blockers, a customer, or an order number.", "Board data");
    try { const r = await fetch(CONFIG.chatUrl, { method: "GET" }); if (r.ok) { const j = await r.json(); ai = !!j.configured; } } catch (e) { ai = false; }
    $("chatMode").textContent = ai ? "AI assistant · grounded in board data" : "Answers from board data (AI not connected)";
  }
  return { init };
})();

/* ================= DATA ================= */
function fmtFresh() { const p = S.meta.pulledAt ? new Date(S.meta.pulledAt) : null; return p ? p.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "unknown"; }
async function loadData() {
  let j = null;
  if (CONFIG.dataSource === "api") { try { const r = await fetch(CONFIG.apiUrl); if (r.ok) j = await r.json(); } catch (e) {} }
  if (!j) { const r = await fetch(CONFIG.staticUrl, { cache: "no-store" }); j = await r.json(); j.meta = j.meta || {}; j.meta.mode = "static"; }
  return j;
}
async function start() {
  bind(); Present.init();
  try {
    const j = await loadData();
    S.meta = { demoFields: ["rep", "ordered"], ...j.meta };
    S.orders = (j.orders || []).map(o => ({ ...o, hrs: estHrs(o) }));
    S.byNo = Object.fromEntries(S.orders.map(o => [o.no, o]));
  } catch (e) { $("fresh").textContent = "Couldn't load data"; $("main").innerHTML = `<p class="late">Couldn't load ${esc(CONFIG.staticUrl)}: ${esc(e.message)}</p>`; return; }
  $("fresh").textContent = `${S.orders.length} open orders · ${S.meta.mode === "static" ? "static snapshot" : "live"} · pulled ${fmtFresh()}`;
  $("deptSel").innerHTML = FLOOR.map(d => `<option>${esc(d)}</option>`).join("");
  $("repSel").innerHTML = `<option value="">All reps</option>` + [...new Set(S.orders.map(o => o.rep))].sort().map(r => `<option>${esc(r)}</option>`).join("");
  if (S.meta.mode === "static") { $("banner").hidden = false; $("banner").textContent = `Proof of concept on static data: ${S.orders.length} orders from the ${fmtFresh()} ManageOrders pull. Rep and ordered date are demo values. Staffing changes save in this browser only.`; }
  const qs = new URLSearchParams(location.search);
  if (qs.get("role") && ROLES[qs.get("role")]) { S.role = qs.get("role"); $("role").value = S.role; S.tab = ROLES[S.role].def; }
  if (qs.get("dept") && FLOOR.includes(qs.get("dept"))) { S.dept = qs.get("dept"); $("deptSel").value = S.dept; }
  replan(); Chat.init();
  if (S.role === "tv" || qs.has("present")) Present.open();
}
start();
})();
