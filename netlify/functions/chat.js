// AI for the production board, powered by Google Gemini.
//   mode "chat" (default): answers questions in the Ask the board chat.
//   mode "plan": acts as the production manager and returns a structured run plan.
// Setup: Netlify > Site configuration > Environment variables > add GEMINI_API_KEY.
// Optional: GEMINI_MODEL (defaults to gemini-2.5-flash).
// If no key is set, the board falls back to its built-in answers automatically.

const KEY = () => process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY2 || "";
const MODEL = () => process.env.GEMINI_MODEL || "gemini-2.5-flash";

const CHAT_SYSTEM = `You are the production board assistant for Topshelf Merch, a decorated apparel shop in Greeley, Colorado
(screen print, embroidery, DTG, heat transfer, laser). Answer ONLY from the board data provided with the question.
Be brief and practical: lead with the answer, then up to 8 short bullet lines with order numbers and customers.
Use plain text, no markdown tables, no em dashes. If the data does not contain the answer, say so.
Capacity is in machine-hours. "Past ship date" means the requested ship date is before the as-of date.
"At risk" means the order can't finish by its finish-by date. Rep and ordered dates are demo values.`;

const PLAN_SYSTEM = `You are the production manager at Topshelf Merch, a decorated apparel shop in Greeley, Colorado.
Departments: Screen print, Embroidery, DTG, Heat transfer, Laser. Work runs on an A shift and a B shift.
You are given open orders, machine-hour capacity per department and shift, and planning rules.
Build the run plan for the requested day the way an experienced production manager would:
- Only schedule orders that are Ready (or In production) on the requested day. Not-ready orders can't run until their blocker clears.
- Never schedule more hours in a department and shift than its usable capacity. Leave the rush reserve open.
- Priority: orders already past their ship date, then earliest finish-by date, then orders that keep a customer's jobs together.
- Batch the same customer back to back to save setups. Big jobs may be split across shifts; say so.
- Point out idle capacity and which blocked orders would fill it if someone cleared the blocker today, and who should act (art, sales/CSR, purchasing, receiving, screens).
- Suggest staffing moves when one department is overloaded and another is idle.
- Use only order numbers that appear in the data. Never invent orders, hours or dates.
- Plain, direct language. No em dashes.
Return JSON only, matching this shape exactly:
{"headline":"one sentence","summary":"2 to 4 sentences",
 "runs":[{"dept":"Screen print","shift":"A","plannedHours":0,"capacityHours":0,"sequence":[{"no":12345,"hours":0,"why":"short reason"}]}],
 "unblock":[{"no":12345,"action":"what to do","owner":"Art|Sales/CSR|Purchasing|Receiving|Screens|Production","why":"short reason"}],
 "staffing":[{"dept":"Embroidery","change":"short change","why":"short reason"}],
 "risks":["short risk"]}`;

const json = (status, body) => ({ statusCode: status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(body) });

async function gemini({ system, contents, asJson, maxTokens }) {
  const model = MODEL();
  const generationConfig = { temperature: 0.2, maxOutputTokens: maxTokens };
  if (asJson) generationConfig.responseMimeType = "application/json";
  if (/2\.5-flash/.test(model)) generationConfig.thinkingConfig = { thinkingBudget: 0 }; // faster replies
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(KEY())}`;
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents, generationConfig }) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message || "AI request failed");
  return (j.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("").trim();
}

exports.handler = async (event) => {
  if (event.httpMethod === "GET") return json(200, { ok: true, configured: !!KEY(), model: MODEL() });
  if (event.httpMethod !== "POST") return json(405, { error: "Use POST" });
  if (!KEY()) return json(503, { error: "AI not configured. Add GEMINI_API_KEY in Netlify." });

  let body;
  try { body = JSON.parse(event.body || "{}"); } catch (e) { return json(400, { error: "Bad JSON" }); }
  const context = String(body.context || "").slice(0, 150000);

  try {
    if (body.mode === "plan") {
      const day = String(body.day || "");
      const notes = String(body.notes || "").slice(0, 1500);
      const text = await gemini({
        system: PLAN_SYSTEM, asJson: true, maxTokens: 6000,
        contents: [{ role: "user", parts: [{ text: `BOARD DATA\n${context}\n\nPLAN THIS DAY: ${day}\n${notes ? "NOTES FROM THE TEAM: " + notes : ""}` }] }]
      });
      let plan;
      try { plan = JSON.parse(text.replace(/^```(json)?|```$/g, "").trim()); } catch (e) { return json(502, { error: "AI returned an unreadable plan. Try again." }); }
      return json(200, { plan });
    }

    const question = String(body.question || "").slice(0, 1000);
    if (!question) return json(400, { error: "Missing question" });
    const history = Array.isArray(body.history) ? body.history.slice(-6) : [];
    const answer = await gemini({
      system: CHAT_SYSTEM, asJson: false, maxTokens: 1500,
      contents: [
        ...history.map(h => ({ role: h.role === "model" ? "model" : "user", parts: [{ text: String(h.text || "").slice(0, 4000) }] })),
        { role: "user", parts: [{ text: `BOARD DATA\n${context}\n\nQUESTION\n${question}` }] }
      ]
    });
    return answer ? json(200, { answer }) : json(502, { error: "Empty answer" });
  } catch (e) {
    return json(502, { error: e.message || "AI request failed" });
  }
};
