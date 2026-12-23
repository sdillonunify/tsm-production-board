// Board assistant: answers questions using Google Gemini, grounded in the board data
// the browser sends with each question. Set GEMINI_API_KEY in Netlify:
// Site configuration > Environment variables. Optional: GEMINI_MODEL.
// If no key is set, the board falls back to its built-in answers automatically.

const KEY = () => process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY2 || "";
const MODEL = () => process.env.GEMINI_MODEL || "gemini-2.5-flash";

const SYSTEM = `You are the production board assistant for Topshelf Merch, a decorated apparel shop in Greeley, Colorado
(screen print, embroidery, DTG, heat transfer, laser). Answer ONLY from the board data provided with the question.
Be brief and practical: lead with the answer, then up to 8 short bullet lines with order numbers and customers.
Use plain text, no markdown tables, no em dashes. If the data does not contain the answer, say so.
Capacity is in machine-hours. "Past ship date" means the requested ship date is before the as-of date.
"At risk" means the plan finishes after the finish-by date. Rep and ordered dates are demo values.`;

const json = (status, body) => ({ statusCode: status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(body) });

exports.handler = async (event) => {
  if (event.httpMethod === "GET") return json(200, { ok: true, configured: !!KEY(), model: MODEL() });
  if (event.httpMethod !== "POST") return json(405, { error: "Use POST" });
  if (!KEY()) return json(503, { error: "AI not configured" });

  let body;
  try { body = JSON.parse(event.body || "{}"); } catch (e) { return json(400, { error: "Bad JSON" }); }
  const question = String(body.question || "").slice(0, 1000);
  const context = String(body.context || "").slice(0, 120000);
  const history = Array.isArray(body.history) ? body.history.slice(-6) : [];
  if (!question) return json(400, { error: "Missing question" });

  const contents = [
    ...history.map(h => ({ role: h.role === "model" ? "model" : "user", parts: [{ text: String(h.text || "").slice(0, 4000) }] })),
    { role: "user", parts: [{ text: `BOARD DATA\n${context}\n\nQUESTION\n${question}` }] }
  ];

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(MODEL())}:generateContent?key=${encodeURIComponent(KEY())}`;
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: SYSTEM }] }, contents, generationConfig: { temperature: 0.2, maxOutputTokens: 900 } })
    });
    const j = await r.json();
    if (!r.ok) return json(502, { error: j.error?.message || "AI request failed" });
    const answer = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("").trim();
    return answer ? json(200, { answer }) : json(502, { error: "Empty answer" });
  } catch (e) {
    return json(502, { error: e.message || "AI request failed" });
  }
};
