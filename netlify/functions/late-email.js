// Late-order email alert (test version) using Resend (resend.com).
// Visit:  https://YOUR-SITE.netlify.app/api/late-email?key=YOUR_NOTIFY_SECRET
// It reads data/orders.json from the site, finds orders past their ship date
// and orders due soon that aren't ready, and emails a summary.
//
// Netlify environment variables:
//   RESEND_API_KEY   from resend.com > API Keys
//   ALERT_EMAIL_TO   who gets the email (for the free test sender, use the email you signed up to Resend with)
//   NOTIFY_SECRET    any password you make up; required in the link so strangers can't trigger emails
//   ALERT_EMAIL_FROM optional; leave unset to use Resend's test sender

const json = (s, b) => ({ statusCode: s, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(b) });
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = n => String(n).padStart(2, "0");
const ymd = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const parse = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const fmt = s => parse(s).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const daysBetween = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);

exports.handler = async (event) => {
  const q = event.queryStringParameters || {};
  const { RESEND_API_KEY, ALERT_EMAIL_TO, NOTIFY_SECRET, ALERT_EMAIL_FROM, URL } = process.env;
  if (!NOTIFY_SECRET || q.key !== NOTIFY_SECRET) return json(401, { error: "Missing or wrong key in the link." });
  if (!RESEND_API_KEY || !ALERT_EMAIL_TO) return json(503, { error: "Set RESEND_API_KEY and ALERT_EMAIL_TO in Netlify, then redeploy." });

  try {
    const base = URL || `https://${event.headers.host}`;
    const r = await fetch(`${base}/data/orders.json`, { cache: "no-store" });
    if (!r.ok) throw new Error("Couldn't read data/orders.json (" + r.status + ")");
    const data = await r.json();
    const asOf = data.meta?.asOf || ymd(new Date());
    const orders = (data.orders || []).filter(o => o.stage !== "Shipped");
    const ready = o => o.stage === "Ready" || o.stage === "In production";
    const late = orders.filter(o => o.due && o.due < asOf).sort((a, b) => a.due.localeCompare(b.due));
    const soon = orders.filter(o => o.due && o.due >= asOf && daysBetween(asOf, o.due) <= 3 && !ready(o)).sort((a, b) => a.due.localeCompare(b.due));

    const row = (o, flag) => `<tr><td style="padding:6px 8px;border-bottom:1px solid #e5e9f0"><a href="${esc(base)}/" style="color:#1f8fc4;font-weight:700;text-decoration:none">#${o.no}</a></td><td style="padding:6px 8px;border-bottom:1px solid #e5e9f0">${esc(o.cust)}</td><td style="padding:6px 8px;border-bottom:1px solid #e5e9f0">${esc(o.dept)}</td><td style="padding:6px 8px;border-bottom:1px solid #e5e9f0;white-space:nowrap">${fmt(o.due)}</td><td style="padding:6px 8px;border-bottom:1px solid #e5e9f0;color:${flag === "late" ? "#c0262d" : "#92400e"};font-weight:700;white-space:nowrap">${flag === "late" ? daysBetween(o.due, asOf) + "d late" : "due soon"}</td><td style="padding:6px 8px;border-bottom:1px solid #e5e9f0;color:#92400e">${esc((o.waiting || []).join(", ") || "Ready")}</td><td style="padding:6px 8px;border-bottom:1px solid #e5e9f0">${esc(o.rep || "")}</td></tr>`;
    const tbl = (title, list, flag) => list.length ? `<h3 style="margin:18px 0 6px;font-family:Arial,sans-serif;color:#0a0f1a">${title} (${list.length})</h3>
      <table cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse;font-family:Arial,sans-serif;font-size:13px"><tr style="background:#0a0f1a;color:#fff;text-align:left">${["Order", "Customer", "Dept", "Ship", "Status", "Waiting on", "Rep"].map(h => `<th style="padding:7px 8px;font-size:11px;text-transform:uppercase">${h}</th>`).join("")}</tr>${list.slice(0, 40).map(o => row(o, flag)).join("")}</table>${list.length > 40 ? `<p style="font-family:Arial,sans-serif;color:#6b7280">...and ${list.length - 40} more on the board.</p>` : ""}` : "";

    const html = `<div style="max-width:900px;margin:0 auto">
      <div style="background:#0a0f1a;color:#fff;padding:16px 20px;border-bottom:4px solid #27a8e0;font-family:Arial,sans-serif">
        <div style="font-size:18px;font-weight:800;letter-spacing:.06em">TOPSHELF MERCH</div><div style="color:#b9c6d8;font-size:13px">Production Board · Late order alert</div></div>
      <p style="font-family:Arial,sans-serif;font-size:14px;color:#111827;margin:16px 0 4px"><b>${late.length}</b> orders are past their ship date and <b>${soon.length}</b> not-ready orders ship within 3 days (board date ${fmt(asOf)}).</p>
      ${tbl("Past ship date", late, "late")}${tbl("Due within 3 days, not ready", soon, "soon")}
      <p style="margin:20px 0"><a href="${esc(base)}/" style="background:#27a8e0;color:#04121b;padding:10px 18px;border-radius:6px;font-family:Arial,sans-serif;font-weight:700;text-decoration:none">Open the production board</a></p>
      <p style="font-family:Arial,sans-serif;font-size:11px;color:#6b7280">Test alert from static proof-of-concept data. Rep values are demo data.</p></div>`;

    const send = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Authorization": `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: ALERT_EMAIL_FROM || "TSM Production Board <onboarding@resend.dev>",
        to: ALERT_EMAIL_TO.split(",").map(s => s.trim()).filter(Boolean),
        subject: `Late orders: ${late.length} past ship date, ${soon.length} at risk`,
        html
      })
    });
    const out = await send.json().catch(() => ({}));
    if (!send.ok) return json(502, { error: out.message || "Email service rejected the message", details: out });
    return json(200, { ok: true, sentTo: ALERT_EMAIL_TO, late: late.length, dueSoonNotReady: soon.length, id: out.id });
  } catch (e) {
    return json(500, { error: e.message });
  }
};
