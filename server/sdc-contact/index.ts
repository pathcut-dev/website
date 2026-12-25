// Sign Design and Cut - contact form.
//
// The home page posts its form here; this e-mails it through Resend, with Reply-To set to the visitor.
// Secrets: RESEND_API_KEY (shared with activation-email), SDC_CONTACT_TO (where messages go),
//          SDC_CONTACT_FROM (optional: the sender, once signdesignandcut.com is verified in Resend). Until then
//          Resend's own test sender is used, which can only write to the Resend account's own address.
// Uses the message limit made for vlw-contact (vlw_contact_try): 5 an hour from one address, 40 a day,
// counted together with that site's form.
// Deploy without JWT checking: it is public, anyone may send the form.

const env = (name: string) => (Deno.env.get(name) ?? "").trim();
const FROM = env("SDC_CONTACT_FROM") || "Sign Design and Cut website <onboarding@resend.dev>";
const TO = env("SDC_CONTACT_TO");

const cors = {
  "Access-Control-Allow-Origin": "https://signdesignandcut.com",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type",
};
const reply = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

/** "" may be sent, "you" / "all": too many. If the count can't be reached, the message still goes out. */
async function tooMany(req: Request): Promise<string> {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const ip = (req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim().slice(0, 60);
  const headers: Record<string, string> = { apikey: key, "Content-Type": "application/json" };
  if (key.startsWith("eyJ")) headers.Authorization = `Bearer ${key}`;
  try {
    const r = await fetch(`${env("SUPABASE_URL")}/rest/v1/rpc/vlw_contact_try`, {
      method: "POST", headers, body: JSON.stringify({ p_ip: ip }),
    });
    if (r.ok) return String(await r.json() ?? "");
    console.error(`sdc-contact: count ${r.status} ${await r.text()}`);
  } catch (e) {
    console.error(`sdc-contact: count ${String(e)}`);
  }
  return "";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return reply(405, { error: "Please use the form on our website." });
  if (Number(req.headers.get("content-length") ?? 0) > 100_000) return reply(413, { error: "That message is too long." });

  let form: FormData;
  try {
    form = await req.formData();
  } catch (_) {
    return reply(400, { error: "The form could not be read. Please try again." });
  }
  const field = (k: string) => String(form.get(k) ?? "").trim();
  if (field("_honey")) return reply(200, { ok: true }); // hidden field: only robots fill it in

  const name = oneLine(field("name")).slice(0, 120);
  const email = oneLine(field("email")).slice(0, 200);
  const message = field("message").slice(0, 5000);
  if (!name || !email || !message) return reply(400, { error: "Please fill in your name, email and message." });
  if (!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(email)) {
    return reply(400, { error: "That email address doesn't look right. Please check it." });
  }

  const apiKey = env("RESEND_API_KEY");
  const missing = Object.entries({ RESEND_API_KEY: apiKey, SDC_CONTACT_TO: TO }).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) {
    console.error(`sdc-contact: not set: ${missing.join(", ")}`);
    return reply(500, { error: "The form isn't working right now. Please try again later." });
  }
  const many = await tooMany(req);
  if (many) {
    return reply(429, { error: many === "you"
      ? "You've sent several messages in the last hour. Please try again later."
      : "The form has had too many messages today. Please try again tomorrow." });
  }

  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: FROM, to: [TO], reply_to: email,
        subject: `Website message from ${name}`,
        text: `From: ${name} <${email}>\n\n${message}\n\nReply to this email to answer them.`,
      }),
    });
    if (r.ok) return reply(200, { ok: true });
    console.error(`sdc-contact: Resend ${r.status} ${await r.text()}`);
  } catch (e) {
    console.error(`sdc-contact: ${String(e)}`);
  }
  return reply(502, { error: "Your message couldn't be sent. Please try again in a minute." });
});
