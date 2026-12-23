/* Topshelf Merch Production Board - AI production manager add-on
   Adds an "AI production manager" panel to the Suggested runs tab.
   It sends the board data to netlify/functions/chat.js (mode "plan"), where Gemini
   reviews it as a production manager and returns a run plan for the selected day.
   Needs GEMINI_API_KEY set in Netlify. Loaded after app.js in index.html. */
(() => {
"use strict";
const API = "/api/chat";
const DEPTS = { "Screen print": "--sp", "Embroidery": "--em", "DTG": "--dtg", "Heat transfer": "--ht", "Laser": "--la" };
const FLOOR = Object.keys(DEPTS);
const DEFAULTS = {
  cap: { "Screen print": { A: 4, B: 1, hrs: 7 }, "Embroidery": { A: 9, B: 9, hrs: 5.33 }, "DTG": { A: 1, B: 0, hrs: 8 }, "Heat transfer": { A: 2, B: 0, hrs: 8 }, "Laser": { A: 1, B: 0, hrs: 7 } },
  reserve: 15, lead: 2, days: [1, 2, 3, 4, 5], off: { "2026-12-24": 0.5, "2026-12-25": 0 }, asOfMode: "data", mc: {}
};
const results = {};   // day -> plan
let DATA = null, aiReady = null, busy = false;

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = n => String(n).padStart(2, "0");
const ymd = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const parse = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const addD = (s, n) => { const x = parse(s); x.setDate(x.getDate() + n); return ymd(x); };
const fmtDay = s => parse(s).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
const hh = x => { x = Number(x) || 0; return x >= 10 ? Math.round(x).toString() : x.toFixed(1).replace(/\.0$/, ""); };

function settings() {
  let s = null; try { s = JSON.parse(localStorage.getItem("tsm-pb-set")); } catch (e) {}
  return s && s.cap ? { ...DEFAULTS, ...s } : JSON.parse(JSON.stringify(DEFAULTS));
}
function cal(S) {
  const factor = d => S.off[d] == null ? 1 : Number(S.off[d]);
  const isWork = d => S.days.includes(parse(d).getDay()) && factor(d) > 0;
  const addWork = (d, n) => { let x = d, st = n >= 0 ? 1 : -1, k = Math.abs(n), g = 0; while (k > 0 && g++ < 400) { x = addD(x, st); if (isWork(x)) k--; } return x; };
  const next = (d, c) => { const o = []; let x = d, g = 0; while (o.length < c && g++ < 400) { if (isWork(x)) o.push(x); x = addD(x, 1); } return o; };
  const mach = (dep, sh, d) => { const k = dep + "|" + d + "|" + sh; return S.mc[k] != null ? S.mc[k] : S.cap[dep][sh]; };
  const cap = (dep, sh, d) => isWork(d) ? mach(dep, sh, d) * S.cap[dep].hrs * factor(d) : 0;
  return { factor, isWork, addWork, next, mach, cap };
}
async function loadData() { if (!DATA) { const r = await fetch("data/orders.json", { cache: "no-store" }); DATA = await r.json(); } return DATA; }

function buildContext(day) {
  const S = settings(), C = cal(S), T = S.asOfMode === "today" ? ymd(new Date()) : (DATA.meta?.asOf || ymd(new Date()));
  const fin = o => o.due ? C.addWork(o.due, -S.lead) : "";
  const ready = o => o.stage === "Ready" || o.stage === "In production";
  const capLines = FLOOR.map(dep => ["A", "B"].map(sh => { const c = C.cap(dep, sh, day); return `${dep} ${sh}: ${C.mach(dep, sh, day)} machines, capacity ${hh(c)} hrs, usable ${hh(c * (1 - S.reserve / 100))} hrs`; }).join("\n")).join("\n");
  const week = C.next(T, 5).map(d => `${d}: ` + FLOOR.map(dep => `${dep} ${hh(C.cap(dep, "A", d) + C.cap(dep, "B", d))}`).join(", ")).join("\n");
  const orders = (DATA.orders || []).filter(o => o.stage !== "Shipped").sort((a, b) => (fin(a) || "9").localeCompare(fin(b) || "9"));
  return `Board as-of date: ${T}. Planning day: ${day}${C.factor(day) < 1 ? " (half day)" : ""}.
Rules: finish-by = ship date minus ${S.lead} workdays. Hold ${S.reserve}% of every shift for rushes. Hours are machine-hours.
Data: ${DATA.meta?.source || "static"} pulled ${DATA.meta?.pulledAt || ""}. Rep values are demo data.
CAPACITY ON ${day}:
${capLines}
TOTAL CAPACITY NEXT 5 WORKDAYS (hrs per day by department):
${week}
OPEN ORDERS (no|customer|dept|pcs|est hrs|stage|ready|waiting on|ship date|finish-by|past ship date|rep):
${orders.map(o => [o.no, o.cust, o.dept, o.units, o.estHrs, o.stage, ready(o) ? "yes" : "no", (o.waiting || []).join("/"), o.due, fin(o), o.due && o.due < T ? "PAST DUE" : "", o.rep].join("|")).join("\n")}`;
}

function clean(plan) {
  const by = Object.fromEntries((DATA.orders || []).map(o => [o.no, o]));
  const ok = x => x && by[Number(x.no)];
  plan.runs = (plan.runs || []).filter(r => FLOOR.includes(r.dept)).map(r => ({ ...r, sequence: (r.sequence || []).filter(ok) }));
  plan.unblock = (plan.unblock || []).filter(ok);
  plan.staffing = plan.staffing || []; plan.risks = plan.risks || [];
  plan._by = by; return plan;
}

function renderPlan(day) {
  const p = results[day]; if (!p) return "";
  if (p.error) return `<p class="late" style="margin:10px 0 0">${esc(p.error)}</p>`;
  const by = p._by;
  const runs = FLOOR.map(dep => {
    const rs = p.runs.filter(r => r.dept === dep); if (!rs.length) return "";
    return `<div class="run" style="--c:var(${DEPTS[dep]})"><h3><span>${esc(dep)}</span></h3>${rs.map(r => `<div class="grp">${esc(r.shift)} shift${r.plannedHours != null ? ` · ${hh(r.plannedHours)} of ${hh(r.capacityHours)} hrs` : ""}</div>
      ${r.sequence.length ? `<ol>${r.sequence.map(x => { const o = by[Number(x.no)]; return `<li data-no="${o.no}"><div><b>#${o.no}</b> ${esc(o.cust)}<small>${esc(x.why || "")}</small></div><div class="num"><b>${hh(x.hours)}h</b></div></li>`; }).join("")}</ol>` : '<p class="note">Nothing to run.</p>'}`).join("")}</div>`;
  }).join("");
  return `<div class="aipm-out">
    <h3 style="margin:14px 0 4px">${esc(p.headline || "Run plan")}</h3><p style="margin:0 0 12px;color:var(--mute)">${esc(p.summary || "")}</p>
    <div class="runs">${runs || '<p class="note">No runs suggested.</p>'}</div>
    <div class="grid2" style="margin-top:16px">
      <div class="card"><h3>Clear these blockers</h3><p class="sub">Who needs to act so idle capacity gets used.</p>${p.unblock.length ? p.unblock.map(u => { const o = by[Number(u.no)]; return `<div data-no="${o.no}" style="padding:8px 0;border-top:1px solid var(--rule);cursor:pointer"><b>#${o.no}</b> ${esc(o.cust)} <span class="pill">${esc(u.owner || "")}</span><br><span>${esc(u.action || "")}</span><br><small class="note">${esc(u.why || "")}</small></div>`; }).join("") : '<p class="note">None.</p>'}</div>
      <div class="card"><h3>Staffing moves</h3>${p.staffing.length ? p.staffing.map(s => `<div style="padding:8px 0;border-top:1px solid var(--rule)"><b>${esc(s.dept || "")}</b>: ${esc(s.change || "")}<br><small class="note">${esc(s.why || "")}</small></div>`).join("") : '<p class="note">No changes suggested.</p>'}
        <h3 style="margin-top:14px">Risks</h3>${p.risks.length ? `<ul style="margin:4px 0 0;padding-left:18px">${p.risks.map(r => `<li>${esc(r)}</li>`).join("")}</ul>` : '<p class="note">None flagged.</p>'}</div>
    </div>
    <p class="note" style="margin-top:10px">AI suggestion based on board data. Review before running it on the floor.</p></div>`;
}

function panel(day) {
  const label = aiReady === false ? "AI isn't connected yet. Add GEMINI_API_KEY in Netlify to turn this on." : `Have the AI review every open order and capacity for ${fmtDay(day)} and build the run plan like a production manager.`;
  return `<div class="card aipm" id="aiPm" style="margin-bottom:16px;border-top:4px solid var(--brand)">
    <h3>AI production manager</h3><p class="sub">${esc(label)}</p>
    <div class="acts"><input type="text" id="aiNotes" style="flex:1;min-width:220px" placeholder="Anything it should know? e.g. Embroidery is down 2 machines on B shift" value="${esc(window.__aiNotes || "")}">
      <button class="btn pri" type="button" id="aiRun"${aiReady === false || busy ? " disabled" : ""}>${busy ? "Reviewing the board..." : results[day] ? "Re-run AI plan" : "Get AI run plan"}</button></div>
    <div id="aiOut">${renderPlan(day)}</div></div>`;
}

const currentDay = () => $("runDay")?.value || "";
function inject() {
  const v = $("v-runs"); if (!v || !v.innerHTML || $("aiPm")) return;
  const day = currentDay(); if (!day) return;
  const head = v.querySelector(".vhead"); if (!head) return;
  head.insertAdjacentHTML("afterend", panel(day));
}

async function run() {
  const day = currentDay(); if (!day || busy) return;
  window.__aiNotes = $("aiNotes")?.value || "";
  busy = true; refresh();
  try {
    await loadData();
    const r = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "plan", day, notes: window.__aiNotes, context: buildContext(day) }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.plan) throw new Error(j.error || (r.status === 504 ? "The AI took too long. Try again." : "AI request failed (" + r.status + ")."));
    results[day] = clean(j.plan);
  } catch (e) { results[day] = { error: e.message }; }
  busy = false; refresh();
}
function refresh() { const old = $("aiPm"); if (old) old.remove(); inject(); }

document.addEventListener("click", e => { if (e.target.closest("#aiRun")) { e.preventDefault(); run(); } });
document.addEventListener("input", e => { if (e.target.id === "aiNotes") window.__aiNotes = e.target.value; });

async function init() {
  try { const r = await fetch(API); aiReady = r.ok ? !!(await r.json()).configured : false; } catch (e) { aiReady = false; }
  loadData().catch(() => {});
  const v = $("v-runs"); if (!v) return;
  new MutationObserver(() => inject()).observe(v, { childList: true });
  inject();
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
