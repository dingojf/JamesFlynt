// Netlify function: proxy public Sqorz event JSON without exposing any private credentials.
exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: corsHeaders(), body: "" };
  }
  if (event.httpMethod !== "GET") {
    return respond(405, { error: "Use GET." });
  }
  const id = String(event.queryStringParameters?.id || "").trim();
  if (!/^[a-f0-9]{16,32}$/i.test(id)) {
    return respond(400, { error: "Enter a valid Sqorz event ID." });
  }
  try {
    const upstream = await fetch("https://our.sqorz.com/json/event/" + encodeURIComponent(id), {
      headers: { "Accept": "application/json", "User-Agent": "FULLSEND-BMX/1.0" },
      signal: AbortSignal.timeout(15000)
    });
    if (!upstream.ok) {
      return respond(upstream.status, { error: "Sqorz returned HTTP " + upstream.status + "." });
    }
    const text = await upstream.text();
    let data;
    try { data = JSON.parse(text); }
    catch { return respond(502, { error: "Sqorz did not return valid JSON." }); }
    return {
      statusCode: 200,
      headers: { ...corsHeaders(), "Content-Type": "application/json", "Cache-Control": "public, max-age=20" },
      body: JSON.stringify({ source: "Sqorz", eventId: id, fetchedAt: new Date().toISOString(), data })
    };
  } catch (error) {
    return respond(502, { error: "Could not reach Sqorz: " + (error.name === "TimeoutError" ? "request timed out" : error.message) });
  }
};
function corsHeaders() {
  return { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" };
}
function respond(statusCode, body) {
  return { statusCode, headers: { ...corsHeaders(), "Content-Type": "application/json" }, body: JSON.stringify(body) };
}
