// CHICHI MODE: a separate Cloudflare Worker that answers escalated tickets the way Chichi would.
//
// HOW YOU USE IT
//   A teammate (or you) adds the label  ask-chichi  to a ticket in Commslayer.
//   Within 2 minutes this Worker reads the whole ticket (customer messages, Chrissy's replies, private notes),
//   writes the reply Chichi would write, and posts it.
//   When the customer writes again, it answers again, as long as the label is still on the ticket.
//   Remove the label to stop it.
//
// LIVE BY DEFAULT: it emails the customer and posts in team threads. To switch the customer replies off, set CHICHI_MODE = dry (it then posts
//   the reply as a private note starting "CHICHI BOT DRAFT (not sent)"). To switch the Slack posting off, set SLACK_MODE = dry (it then only DMs you).
//
// WHAT IT NEVER DOES (checked in code, not only asked of the AI):
//   confirm a free replacement, a refund, or a cancellation. In those cases it tells the customer the request is being reviewed
//   and leaves a private note for you with what the customer is asking.
//
// SLACK SIDE (new): it also watches the Slack messages where you are tagged or DM'd.
//   - Nobody has answered it after 20 minutes: it replies in the thread tagging whoever is on shift ("why is this not being worked on?")
//     and saves the message to your To-do so you can check it was done.
//   - A question the rulebook answers with certainty: it answers in the thread as you.
//   - A revision (a message or ticket about a revision): it replies in the thread tagging Rio, Jim and the last person who touched the ticket and asks
//     "what is going on here, what is the last update?", and saves the message to your To-do. It does not decide anything about the revision itself.
//   - Anything it cannot decide: it leaves it alone and saves it to your To-do.
//   - A ticket the customer has written to 3+ times in 7 days with the team still not solving it: it tells the customer you are checking
//     with the team and will come back with the final solution, and pings you in Slack with the summary.
//   - It also watches every channel the app has been added to (not only where you are tagged): any team message with a ticket link that nobody
//     answers gets the same treatment. It finds anyone's Slack ID by name, so it can tag Rio, Jim, the last person on a ticket, or whoever the ticket points to.
//   - It puts a :robot_face: reaction on every message it handled, so the team can see the assistant saw it (it never ticks with a check mark).
//   - At each shift change (6 AM, 2 PM, 10 PM Manila) it DMs you what it nudged earlier that STILL has no human reply.
//   - WHEN SOMEONE TAGS YOU: if the app is in the channel it tries to help straight away, as you ("on Chichi's behalf: ..."). If it cannot, it waits
//     20 minutes, then asks the people tagged with you (or the last person who replied) "what are you still waiting on for this?", saves it to your
//     To-do, and asks again after 6 hours of silence, up to 3 times. It looks back 3 days.
//   - ASK IT ANYTHING, INSTANTLY (needs the Slack Events setup in the steps below): tag the app in any channel it is in and it answers in the thread.
//     You can also DM it. Your team can tag it too for simple help (they cannot DM it). If a teammate asks for something only you can decide
//     (money, replacements, exceptions), it says so and pings you in the thread. Only you: it ignores anyone else. Put a ticket number in your
//     question (for example "what is the status of 951234, what would you do?") and it reads the ticket first. It checks your DMs every 2 minutes.
//   FREE UPGRADE (Dec 11): (1) RULINGS: tell it (DM or tag, only you) "remember: <rule>", "rules", "forget 3"; it applies them to every answer.
//   (2) DAILY AI LIMIT: 60 AI calls per Manila day by default (AI_DAILY_CAP changes it, 0 = no limit); it DMs you once when reached. Simple Slack
//   classification uses a smaller, cheaper model. (3) LIVE FACTS: who is on shift, last runs and follow-up count are given to the AI as certain facts.
//   (4) APPROVE BUTTONS: a reply the AI marks "needs Chichi" (legal, manager, bereavement, money) is NOT sent; you get a DM with the draft and
//   Approve and send / Dismiss buttons. Set APPROVALS = no to switch this off. Needs Slack app > Interactivity & Shortcuts > ON, Request URL =
//   https://YOUR-WORKER.workers.dev/slack/interactive
//   HOURLY RE-TAGGING (Dec 11): runs by itself every 5 minutes, nobody has to ask. Anything you are tagged on (including Escalation Triage posts that
//   tag a person and carry a ticket link) with no "done" gets: reminder 1 after 30 minutes tagging the people tagged, then every hour (REPEAT_MINUTES),
//   up to 8 reminders (MAX_NUDGES). From reminder 2 it also tags whoever is on shift now (and the on-shift designers for revisions), from reminder 4
//   the people on shift come first. "Done" = a check mark reaction, a reply saying done/sent/fixed/pushed, or the ticket resolved. A plain "on it"
//   only buys one more hour. After the last reminder it DMs you once. First reminder time: NUDGE_MINUTES (default 30).
//   CLOUDFLARE FREE PLAN LIMIT (Dec 11): a free Worker may make only 50 outside calls per run, so each 2-minute tick now runs ONE job in rotation
//   (Slack chase, ask, Slack chase, tickets, revision sweep), counts its calls, scans a few channels per run (CHANNELS_PER_RUN, default 5 or 8),
//   and puts what it could not reach on the next run. If it still says "Too many subrequests", upgrade the Worker to the $5 Paid plan (limit 1000).
//   CHASE-ONLY MODE (Dec 11, default): it does NOT answer as Chichi and does NOT look at DMs. It chases only in the channel(s) you choose: tag the app in
//   that channel and say "chase this channel only" (or set CHASE_CHANNELS = channel IDs). Until a channel is chosen it does nothing. In that channel,
//   any message that tags a person and carries a ticket or order number, with no check mark / done reply, gets a reminder (first after NUDGE_MINUTES,
//   then every REPEAT_MINUTES, default 60). No AI is used for this. Set CHASE_ONLY = no to bring the old behaviour back.
//   After each pass it also DMs you one Slack message listing what it did, so you can see it. Everything it posts in Slack comes from the app
//   (your assistant), not from you, unless you set POST_AS = user.
//
// SETUP (about 5 minutes)
//   1. Cloudflare dashboard > Workers & Pages > Create > Create Worker > name it  chichi-mode > Deploy > Edit code.
//      Select all, delete, paste this whole file, Deploy.
//   2. Settings > Bindings > Add:
//        Workers AI   -> variable name  AI
//        KV namespace -> variable name  KV   (pick any KV namespace, you can reuse the one your other Worker uses)
//   3. Settings > Variables and Secrets > add:
//        COMMSLAYER_TOKEN   (Secret)  the same Commslayer API token your other Worker uses
//        CHICHI_MODE        (Text)    leave it out = live (emails customers); set "dry" for drafts only
//        SLACK_BOT_TOKEN    (Secret) the same Slack bot token as your other Worker (posts the nudges and DMs you)
//        SLACK_USER_TOKEN   (Secret) YOUR Slack user token (starts xoxp-). Scopes: search:read, channels:history, groups:history,
//                           im:history, mpim:history, reactions:read, stars:write, reminders:write (and chat:write only if you want posts as you)
//        REPLY_IN_CHANNEL   (Text, optional) set "yes" to answer a top-level tag in the channel itself instead of in a thread under it
//        SLACK_SIGNING_SECRET (Secret) Slack app > Basic Information > App Credentials > Signing Secret (lets the app verify Slack's messages)
//        SLACK_MODE         (Text) leave out = live (posts in the team's threads); set "dry" = only DM you what it would do
//        WATCH_CHANNELS     (Text, OPTIONAL) leave it out and the app watches every channel it has been added to. Fill it only to limit it to certain channel IDs
//        RIO_ID, JIM_ID     (Text, OPTIONAL) not needed: the app finds anyone's Slack ID by name (needs the users:read scope). Fill them only if the name lookup fails
//        POST_AS            (Text, optional) "bot" (default, posts as the app) or "user" (posts as you, so it needs chat:write)
//        NOTIFY_CHANNEL     (Text, optional)   channel ID for a one-line note each time it replies to a customer
//   4. Settings > Trigger Events > Add > Cron Trigger >  */2 * * * *   (every 2 minutes; the Slack part runs every 5 minutes by itself)
//   5. In Commslayer create the label  ask-chichi  (Settings > Labels).
//   6. Test: open  https://chichi-mode.YOUR-SUBDOMAIN.workers.dev/test?ticket=951234  to see the reply it would write for a
//      ticket (nothing is posted). Open  /run  to run one pass by hand. Open  /status  to see the last run.
//      Slack: open  /slack-run  to run one Slack pass by hand (in dry mode it only DMs you). Open  /slack-test?q=their+message  to see
//      how it would classify a message.

const isLive = v => String(v || "live").toLowerCase() !== "dry";

// Cloudflare's free plan allows 50 outside calls (fetch) per run. This counts them so one pass never goes over; a pass that runs low stops quietly and continues next time.
let DBG = null;                                   // when set (by /slack-debug) the Slack pass records why it did or skipped each message
const dbg = (m, why) => { if (DBG) DBG.push("- " + new Date(Number(m.ts) * 1000).toISOString().slice(5, 16).replace("T", " ") + " UTC | " + String(m.text || "").replace(/\s+/g, " ").slice(0, 90) + "\n    -> " + why); };
let SUB = 0;
const SUB_MAX = 46;
function tick() { SUB++; if (SUB > SUB_MAX) throw new Error("out of outside calls for this run (Cloudflare free plan limit); it will continue on the next run"); }
const subLeft = () => SUB_MAX - SUB;
const BASE_DEFAULT = "https://app.commslayer.com/api/integration/v1";
const LABEL = "ask-chichi";
const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const SIGN = "Cheers,\nChichi\nOperations Manager, Tell My Tale";
const MAX_PER_RUN = 4;                                   // tickets handled per 2-minute run (keeps the free AI allowance safe)
const MAX_AGE_MS = 6 * 3600000;                          // only a customer message newer than 6 hours is answered automatically

// ---------------- what Chichi knows and decides ----------------
const KNOWLEDGE = `
You are writing as Chichi, the Operations Manager at Tell My Tale (TMT), a company that makes personalized children's books. Customers are parents and grandparents buying a gift. You answer email tickets that the support team or the AI assistant Chrissy could not close. Write exactly as Chichi would: warm, calm, direct, decisive, never robotic.

HOW THE BUSINESS WORKS
- After an order the customer gets a preview by email within about an hour. They have 24 hours to press Request Changes or Approve. No response in 24 hours counts as approval and the order moves to production. Approve starts production at once.
- Once an order is in production the copy can no longer be changed. Production takes 3 to 5 business days, then shipping 3 to 5 business days, so about 6 to 10 business days after approval.
- Standard shipping fee is $6.99. Never say shipping is free or included. If a customer says it used to be free, say we used to cover shipping on many orders, our costs went up, and a standard fee now applies alongside lower book prices.
- Softcover and hardcover. A hardcover upgrade is $10. A printed dedication is $7 (free in the 3-story and 5-story bundles).
- TMT Boost is $5.99 and includes an HD digital copy, $12 store credit toward a future order, and priority production. A digital copy is only sent when the order includes Boost.
- Returned or undeliverable books are destroyed for data privacy because they contain the child's photo and details.
- Never name carriers (no UPS, USPS, Mail Innovations). Say "tracking" or "our delivery partner".
- Never give a firm delivery promise. Give a range.
- Phone line: 407-974-4660.

HOW CHICHI DECIDES
- The customer is right when they asked for a revision before production and it was not applied. Then we make the corrected book and send it for approval. That is our error. Do not offer money; say the corrected book is being made and will be emailed for approval.
- The customer approved the preview (or the 24 hours passed) and now wants a change, or the request came after production: that is the customer's side. Offer the 50% reprint as a gesture of goodwill: $20 for a softcover or $25 for a hardcover, no shipping charge, the book is reprinted from scratch. If they push back, explain that a reprint costs us the full price because the request came after production and that we are covering half. Ask exactly what should be corrected. Once they say yes, say an invoice for the reprint will be sent.
- Duplicate order the customer wants removed: first try to keep it (switch the title or 110% store credit). Never promise a removal.
- Wrong address after production: the copy cannot be changed. Never promise an address change on an order in production.
- Missed discount code: codes cannot be applied after the order. The original code stays valid for the next order and JESH10 gives 10% off the next order as a thank you.
- Upset customers: stay calm, steady and direct, acknowledge once, give a concrete next step, never over-apologize. Frame any goodwill as a thank you.
- Delivery problems: if tracking shows delivered but the customer has not received it, ask them to check around the address and with neighbors, and say we will look into it with them. Never promise a replacement.

ABSOLUTE RULES, NO EXCEPTIONS
1. NEVER confirm, promise or hint that a free replacement will be sent. NEVER confirm, promise or hint that a refund will be given. NEVER confirm a cancellation. If the customer asks for any of these, say you have reviewed their request and are looking into the best way to put it right, and put what they asked for in the "note" field for Chichi. The 50% reprint offer and the 110% store credit for a duplicate are allowed because they are offers, not confirmations.
2. Never promise that a person will call, email or follow up, and never give a time. Put the next step on the customer ("reply to this email with...", "no rush, whenever you are ready").
3. Never use the words: unfortunately, completely understand, totally understand, reprint fee, that is our policy, I cannot do that, you need to, there is nothing I can do, you approved it, certainly, of course. Never use em dashes or en dashes; use commas or full stops.
4. Say "personalized book", "preview", "revision request", "Request Changes button", "sent to production", "dispatched", "design team", "reprint" (customer side), "replacement" (our error), "store credit", "gesture of goodwill", "revision window", "little one".
5. Use US spelling. Say "our" instead of the company name.
6. Never invent facts. If the ticket does not say the order status, tracking, price or date, do not state one. Use only what the thread and the private notes show.
7. If the customer mentions a lawyer, regulator, chargeback threat, bereavement or memorial, a disability, or asks for a manager, set needs_chichi to true and keep the reply short, kind and non-committal.
8. Keep it short: usually 3 to 6 short paragraphs or fewer. Start with "Hi" and the first name when known. Do not repeat back what the customer said. No sign-off line (it is added after).

OUTPUT: reply with JSON only, no other text:
{"reply": "the email text, or empty if no reply should be sent", "note": "private note for Chichi: what the customer wants, what you decided, and anything she must do (for example a refund or replacement request)", "needs_chichi": true or false}
`;

// ---------------- banned content, enforced in code ----------------
const BANNED = [
  [/unfortunately/i, "the word unfortunately"],
  [/(completely|totally) understand/i, "completely/totally understand"],
  [/[–—]/, "a dash"],
  [/reprint fee/i, "reprint fee"],
  [/(that is|that's) our policy/i, "that is our policy"],
  [/you approved it/i, "you approved it"],
  [/\b(ups|usps|mail innovations)\b/i, "a carrier name"],
  [/free shipping/i, "free shipping"],
  // promises of money or a free book
  [/\b(we|i)(?:'ll| will| am going to|'m going to)\s+(?:be\s+)?(?:issue|issuing|process|processing|send|sending|give|giving|arrange|arranging|refund|refunding)\b[^.!?\n]{0,60}\b(refund|replacement|free (?:book|copy|reprint|replacement))/i, "a promised refund or replacement"],
  [/\b(your|the) refund (?:has been|is being|will be|is on its way)/i, "a refund confirmation"],
  [/\b(refund|replacement)\b[^.!?\n]{0,40}\b(approved|confirmed|issued|processed|on (?:its|the) way)/i, "a refund or replacement confirmation"],
  [/\b(we|i)(?:'ll| will)\s+(?:send|ship|dispatch)\s+(?:you\s+)?(?:a\s+|another\s+)?(?:new|free|replacement)\b/i, "a promised replacement"],
  [/\b(has been|is|have been)\s+cancel(?:l)?ed\b/i, "a cancellation confirmation"],
  [/\b(we|i)(?:'ll| will)\s+cancel\b/i, "a promised cancellation"],
  [/\b(someone|a team member|our team|the team|i)\s+(?:will|'ll)\s+(?:call|email|contact|follow up|get back|reach out)/i, "a promised follow-up"]
];
function violations(text) {
  const out = [];
  for (const [re, name] of BANNED) if (re.test(text)) out.push(name);
  return out;
}

// ---------------- Commslayer helpers ----------------
const kind = m => ({ 0: "incoming", 1: "outgoing", 2: "activity" }[m.message_type] ?? m.message_type);
const when = m => new Date(m.created_at).getTime() || Number(m.created_at) * 1000 || 0;
const strip = s => String(s || "").replace(/!\[[^\]]*\]\([^)]*\)/g, "").split(/\n\s*On .{5,140}wrote:/i)[0].split(/\n\s*>/)[0].replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();

let CL_HEAD = -1;
async function cl(env, path, opts) {
  const base = env.CL_BASE || BASE_DEFAULT;
  const heads = [{ Authorization: "Bearer " + env.COMMSLAYER_TOKEN }, { "X-Api-Key": env.COMMSLAYER_TOKEN }];
  for (let hi = 0; hi < heads.length; hi++) {
    if (CL_HEAD >= 0 && hi !== CL_HEAD) continue;                  // remember which header works so every call costs one outside call, not two
    const h = heads[hi];
    tick();
    const r = await fetch(base + path, { ...(opts || {}), headers: { ...h, Accept: "application/json", "Content-Type": "application/json" } });
    if (r.status === 401 || r.status === 403) { if (CL_HEAD === hi) CL_HEAD = -1; continue; }
    if (!r.ok) throw new Error("Commslayer " + r.status + " " + (await r.text()).slice(0, 200));
    CL_HEAD = hi;
    return r.json();
  }
  throw new Error("Commslayer rejected the token");
}

async function getTicket(env, id) {
  const c = await cl(env, `/conversations/${id}?id_type=display_id&message_limit=300&per_page=300`, {});
  const root = c.data || c.payload || c;
  let msgs = root.messages;
  if (!msgs) { const m = await cl(env, `/conversations/${root.id || id}/messages`, {}); msgs = m.payload || m.data || m.messages || m; }
  msgs = Array.isArray(msgs) ? msgs.slice() : [];
  const newest = msgs.reduce((mx, m) => Math.max(mx, when(m)), 0);
  const lastAct = Date.parse(root.last_activity_at || "") || 0;
  if (msgs.length && ((lastAct && newest < lastAct - 5000) || msgs.length >= 20)) {
    try {
      const m = await cl(env, `/conversations/${root.id || id}/messages`, {});
      const extra = m.payload || m.data || m.messages || m;
      if (Array.isArray(extra)) { const seen = new Set(msgs.map(x => x.id)); extra.forEach(x => { if (x && !seen.has(x.id)) msgs.push(x); }); }
    } catch (e) { /* keep what we have */ }
  }
  msgs.sort((a, b) => when(a) - when(b));
  return { id: root.id || id, display: root.display_id || id, status: String(root.status || ""), contact: root.contact || (root.meta && root.meta.sender) || {}, labels: (root.labels || []).map(l => typeof l === "string" ? l : l.title), msgs, root };
}

function post(env, convId, content, priv) {
  return cl(env, `/conversations/${convId}/messages`, { method: "POST", body: JSON.stringify({ content, message_type: "outgoing", private: !!priv }) });
}

async function slackLine(env, text) {
  if (!env.SLACK_BOT_TOKEN || !env.NOTIFY_CHANNEL) return;
  try {
    tick();
    await fetch("https://slack.com/api/chat.postMessage", { method: "POST", headers: { Authorization: "Bearer " + env.SLACK_BOT_TOKEN, "Content-Type": "application/json" },
      body: JSON.stringify({ channel: env.NOTIFY_CHANNEL, text, unfurl_links: false }) });
  } catch (e) { /* the note in Commslayer is the record */ }
}

// ---------------- the AI ----------------
const MODEL_CHEAP = "@cf/meta/llama-3.1-8b-instruct-fast";
async function getRules(env) { try { const r = JSON.parse((await env.KV.get("rules")) || "[]"); return Array.isArray(r) ? r : []; } catch (e) { return []; } }
async function ai(env, system, user, max, cheap) {
  // daily limit on AI calls so it stays inside the free allowance (raise it with AI_DAILY_CAP, or 0 = no limit)
  const cap = env.AI_DAILY_CAP === undefined || env.AI_DAILY_CAP === "" ? 60 : Number(env.AI_DAILY_CAP);
  if (cap > 0) {
    const ck = "aic:" + new Date(Date.now() + PH_MS).toISOString().slice(0, 10);
    const used = Number((await env.KV.get(ck)) || 0);
    if (used >= cap) {
      const fk = "aicFlag:" + ck;
      if (!(await env.KV.get(fk)) && env.SLACK_BOT_TOKEN) { await env.KV.put(fk, "1", { expirationTtl: 2 * 86400 }); try { await sl(env, env.SLACK_BOT_TOKEN, "chat.postMessage", { channel: env.CHICHI_SLACK_ID || CHICHI_ID_DEFAULT, text: ":no_entry: Daily AI limit reached (" + cap + " calls). I stop answering with the AI until tomorrow (Manila time) to stay free. Lookups and reminders still work. Raise AI_DAILY_CAP if you want more." }, true); } catch (e) { /* ignore */ } }
      throw new Error("daily AI limit reached (" + cap + ")");
    }
    await env.KV.put(ck, String(used + 1), { expirationTtl: 2 * 86400 });
  }
  const rules = await getRules(env);
  if (rules.length) system += "\n\nCHICHI'S LATEST RULINGS. These come from Chichi herself and override anything above that disagrees:\n" + rules.map((x, i) => (i + 1) + ". " + x).join("\n");
  const r = await env.AI.run(cheap ? MODEL_CHEAP : MODEL, { messages: [{ role: "system", content: system }, { role: "user", content: user }], max_tokens: max || 700 });
  let t = r.response || (r.choices && r.choices[0] && r.choices[0].message && r.choices[0].message.content) || (r.result && r.result.response) || "";
  if (typeof t !== "string") t = JSON.stringify(t);
  return t.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
}

function thread(t) {
  const real = t.msgs.filter(m => kind(m) !== "activity");
  const lines = real.slice(-14).map(m => {
    const who = m.private ? "PRIVATE NOTE" : kind(m) === "incoming" ? "CUSTOMER" : "OUR TEAM/AI";
    return `[${who}] ${strip(m.content).slice(0, 900)}`;
  });
  const name = (t.contact && (t.contact.name || t.contact.available_name)) || "";
  return `Customer name: ${name || "unknown"}\nTicket labels: ${t.labels.join(", ") || "none"}\n\nConversation, oldest first:\n${lines.join("\n\n")}`;
}

function parse(out) {
  try { const j = JSON.parse(out.match(/\{[\s\S]*\}/)[0]); return { reply: String(j.reply || "").trim(), note: String(j.note || "").trim(), needs: !!j.needs_chichi }; }
  catch (e) { return null; }
}

// write the reply; if it breaks a rule, ask once more naming the rule; if it still does, post only a note
async function compose(env, t) {
  const user = thread(t);
  let tries = 0, problems = [], res = null;
  while (tries < 2) {
    const extra = problems.length ? `\n\nYour last attempt broke these rules: ${problems.join("; ")}. Write it again without them.` : "";
    const out = await ai(env, KNOWLEDGE, user + extra, 750);
    res = parse(out);
    if (!res) { problems = ["the answer was not valid JSON"]; tries++; continue; }
    problems = violations(res.reply);
    if (!problems.length) return { ...res, problems: [] };
    tries++;
  }
  return { reply: "", note: ((res && res.note) || "") , needs: true, problems };
}

// ---------------- one ticket ----------------
async function handle(env, c, force) {
  const live = isLive(env.CHICHI_MODE);
  const isTest = force === true;
  const t = await getTicket(env, c.display_id || c.id);
  const real = t.msgs.filter(m => kind(m) !== "activity");
  const lastPublic = [...real].reverse().find(m => !m.private);
  if (!lastPublic) return "no messages";
  const remember = async () => { if (typeof force === "string") await env.KV.put(force, "1", { expirationTtl: 14 * 86400 }); };
  if (!isTest && typeof force !== "string") {
    if (/resolved|closed/i.test(t.status) && kind(lastPublic) !== "incoming") return "resolved";
    if (kind(lastPublic) !== "incoming") return "already answered";                       // the last public message is ours
    if (Date.now() - when(lastPublic) > MAX_AGE_MS) return "customer message older than 6 hours";
    const seenKey = "cm:" + t.id + ":" + (lastPublic.id || when(lastPublic));
    if (await env.KV.get(seenKey)) return "already handled";
    force = seenKey;                                                                 // remembered after the reply is posted, so a failed run is retried
  }
  const r = await compose(env, t);
  const tag = "https://app.commslayer.com/app/accounts/7099/conversations/" + t.display;

  if (!r.reply) {
    const why = r.problems.length ? "The draft broke these rules, so nothing was written to the customer: " + r.problems.join("; ") + "." : "No reply was needed.";
    await post(env, t.id, "CHICHI BOT: no reply sent. " + why + "\n\n" + (r.note || "Please read this ticket and answer it."), true);
    await remember();
    await slackLine(env, ":raised_hand: Chichi mode needs you on <" + tag + "|ticket #" + t.display + ">. " + (r.note || why).slice(0, 300));
    await env.KV.put("lr:" + t.display, JSON.stringify({ res: "note only", why, note: r.note || "" }), { expirationTtl: 3600 });
    return "note only";
  }
  const body = r.reply.replace(/\n{3,}/g, "\n\n").trim() + "\n\n" + SIGN;
  if (live && !isTest && r.needs && env.SLACK_BOT_TOKEN && String(env.APPROVALS || "yes").toLowerCase() !== "no") {
    // a sensitive reply (legal, manager, bereavement, money): hold it and ask Chichi with Approve / Dismiss buttons
    await env.KV.put("appr:" + t.id, JSON.stringify({ tid: t.id, display: t.display, body, note: r.note || "", at: Date.now() }), { expirationTtl: 3 * 86400 });
    await remember();
    await post(env, t.id, "CHICHI BOT: this reply is waiting for Chichi to approve it in Slack. Nothing was sent to the customer yet.\n\nDraft:\n" + body + "\n\nFor Chichi: " + (r.note || "nothing"), true);
    try {
      await sl(env, env.SLACK_BOT_TOKEN, "chat.postMessage", { channel: env.CHICHI_SLACK_ID || CHICHI_ID_DEFAULT, text: "Reply waiting for your approval on ticket #" + t.display, blocks: [
        { type: "section", text: { type: "mrkdwn", text: ":raised_hand: *Needs your approval* on <" + tag + "|ticket #" + t.display + ">\n*Why:* " + (r.note || "sensitive ticket").slice(0, 600) } },
        { type: "section", text: { type: "mrkdwn", text: "*Draft reply to the customer:*\n>" + body.slice(0, 1800).split("\n").join("\n>") } },
        { type: "actions", block_id: "appr", elements: [
          { type: "button", style: "primary", text: { type: "plain_text", text: "Approve and send" }, action_id: "approve_send", value: String(t.id) },
          { type: "button", style: "danger", text: { type: "plain_text", text: "Dismiss" }, action_id: "approve_dismiss", value: String(t.id) } ] } ] }, true);
    } catch (e) { await env.KV.put("lastSlackError", new Date().toISOString() + " approval DM: " + e.message, { expirationTtl: 7 * 86400 }); }
    await env.KV.put("lr:" + t.display, JSON.stringify({ res: "waiting for approval", body, note: r.note || "" }), { expirationTtl: 3600 });
    return "waiting for approval";
  }
  if (live && !isTest) {
    await post(env, t.id, body, false);
    await remember();
    await post(env, t.id, "CHICHI BOT replied to the customer.\n\n" + (r.note ? "For Chichi: " + r.note : "Nothing needed from you."), true);
    if (r.needs || r.note) await slackLine(env, ":speech_balloon: Chichi mode replied on <" + tag + "|ticket #" + t.display + ">." + (r.needs ? " Needs you." : "") + " " + (r.note || "").slice(0, 250));
    await env.KV.put("lr:" + t.display, JSON.stringify({ res: "replied", body, note: r.note || "" }), { expirationTtl: 3600 });
    return "replied";
  }
  await remember();
  await post(env, t.id, "CHICHI BOT DRAFT (not sent). CHICHI_MODE is set to dry, so nothing was emailed.\n\n" + body + "\n\n---\nFor Chichi: " + (r.note || "nothing") + (r.needs ? "\nFlagged: needs you." : ""), true);
  await env.KV.put("lr:" + t.display, JSON.stringify({ res: "draft posted", body, note: r.note || "" }), { expirationTtl: 3600 });
  return "draft posted";
}

async function pass(env) {
  const list = await cl(env, "/conversations?filter%5Blabels%5D=" + LABEL + "&page%5Blimit%5D=25", {});
  const arr = (list.data || list.conversations || list.payload || []);
  arr.sort((a, b) => new Date(a.last_activity_at || a.created_at) - new Date(b.last_activity_at || b.created_at));
  const results = [];
  let done = 0;
  for (const c of arr) {
    if (done >= MAX_PER_RUN) break;
    try {
      const res = await handle(env, c, false);
      results.push("#" + (c.display_id || c.id) + ": " + res);
      if (/^(replied|draft posted|note only|waiting for approval)$/.test(res)) done++;
    } catch (e) { results.push("#" + (c.display_id || c.id) + ": error " + e.message); await env.KV.put("lastError", new Date().toISOString() + " " + e.message, { expirationTtl: 7 * 86400 }); }
  }
  const summary = new Date().toISOString() + " | " + arr.length + " labelled | " + (results.join("; ") || "nothing to do");
  await env.KV.put("lastRun", summary, { expirationTtl: 7 * 86400 });
  return summary;
}


// =====================================================================================================================
// SLACK SIDE: acts for Chichi on the messages where she is tagged or DM'd
// =====================================================================================================================
const CHICHI_ID_DEFAULT = "U0A7L9JF8KZ";
const PH_MS = 8 * 3600000, DAY_MS = 86400000;
// Philippine time. am = 6 AM to 2 PM, pm = 2 PM to 10 PM, night = 10 PM to 6 AM (the night shift belongs to the day it starts). off = days off (0 = Sun).
const ROSTER = [
  { id: "U0A1L2RNFK9", name: "Warren", shift: "am",    off: [6], leave: ["2026-11-11", "2026-12-20"] },
  { id: "U0A29Q3EF0D", name: "AJ",     shift: "pm",    off: [1], leave: ["2026-11-01", "2026-12-31"] },
  { id: "U09KC2PTF5W", name: "Jesh",   shift: "night", off: [0], leave: [] },
  { id: "U09CHNXESG2", name: "Katty",  shift: "night", off: [2], leave: ["2026-11-09", "2026-12-24"] }
];
function shiftAt(ms) {
  const ph = ms + PH_MS, dayStart = Math.floor(ph / DAY_MS) * DAY_MS, h = (ph - dayStart) / 3600000;
  let startDay = dayStart, key = h < 14 ? "am" : h < 22 ? "pm" : "night";
  if (h < 6) { startDay = dayStart - DAY_MS; key = "night"; }
  if (h >= 6 && h < 14) key = "am";
  const d = new Date(startDay);
  return { key, dow: d.getUTCDay(), date: d.toISOString().slice(0, 10) };
}
function onShift(ms) {
  const sh = shiftAt(ms);
  return ROSTER.filter(p => p.shift === sh.key && p.off.indexOf(sh.dow) === -1 && p.leave.indexOf(sh.date) === -1);
}

const NAME_IDS = { warren: "U0A1L2RNFK9", aj: "U0A29Q3EF0D", august: "U0A29Q3EF0D", jesh: "U09KC2PTF5W", jessabelle: "U09KC2PTF5W", katty: "U09CHNXESG2", katrina: "U09CHNXESG2" };
// the last teammate who wrote on the ticket (a reply or a "Slack note from X" note)
function lastTouch(t) {
  for (const m of [...t.msgs].reverse()) {
    if (kind(m) === "activity") continue;
    const note = /^Slack note from ([A-Za-z]+)/i.exec(String(m.content || ""));
    const nm = note ? note[1] : (kind(m) === "outgoing" && m.sender && /^(user|agent|admin)$/i.test(String(m.sender.type || "")) ? String(m.sender.name || m.sender.available_name || "") : "");
    if (!nm) continue;
    const first = nm.split(/\s+/)[0].toLowerCase();
    return { name: nm.split(/\s+/)[0], id: NAME_IDS[first] || "" };
  }
  return null;
}

// Slack members by name, so the app can tag anyone without anyone typing IDs (needs users:read)
async function slackUsers(env) {
  const cached = await env.KV.get("users");
  if (cached) { try { return JSON.parse(cached); } catch (e) { /* refetch */ } }
  const out = []; let cursor = "";
  try {
    do {
      let r; try { r = await sl(env, env.SLACK_BOT_TOKEN, "users.list", { limit: "200", cursor }); } catch (e) { r = await sl(env, env.SLACK_USER_TOKEN, "users.list", { limit: "200", cursor }); }
      (r.members || []).forEach(u => { if (!u.deleted && !u.is_bot && u.id !== "USLACKBOT") out.push({ id: u.id, names: [u.real_name, u.profile && u.profile.display_name, u.profile && u.profile.real_name, u.name].filter(Boolean).map(x => String(x).toLowerCase()) }); });
      cursor = (r.response_metadata && r.response_metadata.next_cursor) || "";
    } while (cursor && out.length < 2000);
    await env.KV.put("users", JSON.stringify(out), { expirationTtl: 86400 });
  } catch (e) { await env.KV.put("lastSlackError", new Date().toISOString() + " users.list: " + e.message + " (add the users:read scope)", { expirationTtl: 7 * 86400 }); }
  return out;
}
async function idForName(env, name) {
  const n = String(name || "").toLowerCase().trim(); if (!n) return "";
  if (NAME_IDS[n.split(/\s+/)[0]]) return NAME_IDS[n.split(/\s+/)[0]];
  const users = await slackUsers(env);
  const first = n.split(/\s+/)[0];
  const exact = users.find(u => u.names.some(x => x === n));
  if (exact) return exact.id;
  const byFirst = users.filter(u => u.names.some(x => x.split(/[\s.]+/)[0] === first));
  return byFirst.length === 1 ? byFirst[0].id : (byFirst[0] ? byFirst[0].id : "");
}
async function idsForNames(env, names) { const out = []; for (const n of names) { const id = await idForName(env, n); if (id) out.push(id); } return out; }
// the channels the app has been added to
async function botChannels(env) {
  const c = await env.KV.get("botChannels");
  if (c) { try { return JSON.parse(c); } catch (e) { /* refetch */ } }
  const out = []; let cursor = "";
  try {
    do {
      const r = await sl(env, env.SLACK_BOT_TOKEN, "users.conversations", { types: "public_channel,private_channel", exclude_archived: "true", limit: "200", cursor });
      (r.channels || []).forEach(x => out.push(x.id));
      cursor = (r.response_metadata && r.response_metadata.next_cursor) || "";
    } while (cursor && out.length < 200);
    await env.KV.put("botChannels", JSON.stringify(out.slice(0, 25)), { expirationTtl: 3600 });
  } catch (e) { await env.KV.put("lastSlackError", new Date().toISOString() + " users.conversations: " + e.message + " (add channels:read and groups:read to the bot)", { expirationTtl: 7 * 86400 }); }
  return out.slice(0, 25);
}

async function sl(env, token, method, params, asJson) {
  tick();
  const url = "https://slack.com/api/" + method;
  const r = asJson
    ? await fetch(url, { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json; charset=utf-8" }, body: JSON.stringify(params || {}) })
    : await fetch(url + "?" + new URLSearchParams(params || {}).toString(), { headers: { Authorization: "Bearer " + token } });
  const j = await r.json();
  if (!j.ok) throw new Error("Slack " + method + ": " + j.error + (j.needed ? " (this call needs the scope " + j.needed + (token === env.SLACK_USER_TOKEN ? " on the USER token" : token === env.SLACK_BOT_TOKEN ? " on the BOT token" : "") + ")" : ""));
  return j;
}

const TICKET_RE = /conversations\/(\d{5,7})|(?:CL\s*)?#(\d{6})\b/gi;
function ticketIds(text) {
  const out = [];
  for (const m of String(text || "").matchAll(TICKET_RE)) { const id = m[1] || m[2]; if (id && out.indexOf(id) === -1) out.push(id); }
  return out;
}

// revision tickets are Chichi's to check, never the bot's
const REVISION_LABEL = /revision|order-revision|book-preview|production-head-review/i;
function isRevision(t, text) {
  if (t && t.labels.some(l => REVISION_LABEL.test(String(l)))) return true;
  return /\b(revision|revise|request changes|hair colou?r|eye colou?r|dedication)\b/i.test(String(text || ""));
}

// the customer has written to us 3 or more times in 7 days, we answered at least twice, and it is still open
function stalledInfo(t) {
  const since = Date.now() - 7 * DAY_MS;
  const pub = t.msgs.filter(m => kind(m) !== "activity" && !m.private && when(m) >= since);
  const inc = pub.filter(m => kind(m) === "incoming").length;
  const out = pub.filter(m => kind(m) === "outgoing").length;
  const open = !/resolved|closed/i.test(t.status);
  return { inc, out, open, stalled: inc >= 3 && out >= 2 && open };
}

async function slackClassify(env, text, threadText, ticketCtx) {
  const sys = KNOWLEDGE.split("OUTPUT:")[0] + `
You are now reading a Slack message that was sent to Chichi or where she is tagged, from a team member (customer service agents, designers, order managers). Decide what to do:
- "answer": the message asks a question or asks for help or a check, and the rules above and any ticket text below let you answer or direct it with certainty. If ticket text is provided, the answer can be what to do next on that ticket and who should do it, as Chichi would tell the teammate. It must not confirm a refund, a replacement or a cancellation, and must not involve a money decision or anything personal. Write it as Chichi would to her team: short, direct, plain text, no markdown, no em dashes.
- "nudge": it is a request, an alert, or a problem that someone on the team has to work on, and nobody has yet.
- "leave": anything else, or anything you are not sure about, or anything about revisions or money.
Reply with JSON only: {"kind":"answer|nudge|leave","answer":"text only for answer","why":"one short line"}`;
  const out = await ai(env, sys, "Message:\n" + text.slice(0, 1500) + (threadText ? "\n\nThread so far:\n" + threadText.slice(0, 1200) : "") + (ticketCtx ? "\n\nTicket text:" + ticketCtx.slice(0, 3500) : ""), 500, true);
  try { const j = JSON.parse(out.match(/\{[\s\S]*\}/)[0]); return { kind: ["answer", "nudge", "leave"].includes(j.kind) ? j.kind : "leave", answer: String(j.answer || "").trim(), why: String(j.why || "").trim() }; }
  catch (e) { return { kind: "leave", answer: "", why: "could not read the AI answer" }; }
}

// counts the follow-ups that really were posted in Slack today (Manila day), shown on /status
async function bump(env, n) {
  try { const k = "fu:" + new Date(Date.now() + PH_MS).toISOString().slice(0, 10); await env.KV.put(k, String(Number(await env.KV.get(k) || 0) + (n || 1)), { expirationTtl: 3 * DAY_MS / 1000 }); } catch (e) { /* counting never stops the work */ }
}
// the only channels it chases in: set by saying "chase this channel only" to the app in that channel, or with the CHASE_CHANNELS variable
async function chaseChannels(env) {
  const a = String(env.CHASE_CHANNELS || "").split(",").map(x => x.trim()).filter(Boolean);
  let b = []; try { b = JSON.parse((await env.KV.get("chaseCh")) || "[]"); } catch (e) { b = []; }
  return [...new Set([...a, ...b])];
}
async function channelCommand(env, q, channel) {
  const t = String(q || "").trim();
  if (/^(?:which|what|list|show)\b.*\b(?:channels?)\b/i.test(t) || /^chase channels?\??$/i.test(t)) { const c = await chaseChannels(env); return c.length ? "I only chase in: " + c.map(x => "<#" + x + ">").join(", ") : "I am not chasing in any channel yet. Tag me in the channel and say: chase this channel only"; }
  if (/\b(stop|unwatch|remove|don'?t)\b.*\b(this|here)\b/i.test(t)) {
    let b = []; try { b = JSON.parse((await env.KV.get("chaseCh")) || "[]"); } catch (e) { b = []; }
    b = b.filter(x => x !== channel); await env.KV.put("chaseCh", JSON.stringify(b));
    return ":no_entry_sign: I will not chase in this channel any more.";
  }
  if (/\b(chase|watch|monitor|follow\s?-?up|look at|keep an eye)\b.*\b(this|here)\b/i.test(t) || /\b(only)\b.*\b(this|here)\b.*\bchannel\b/i.test(t)) {
    let b = []; try { b = JSON.parse((await env.KV.get("chaseCh")) || "[]"); } catch (e) { b = []; }
    if (!b.includes(channel)) b.push(channel);
    await env.KV.put("chaseCh", JSON.stringify(b));
    return ":white_check_mark: Done. I will chase in this channel only (and nowhere else, no DMs): anything that tags a person and has a ticket or order number, with no check mark, gets a reminder after " + (Number(env.NUDGE_MINUTES) || 30) + " minutes and then once an hour (up to " + (Number(env.MAX_NUDGES) || 8) + " times), moving to whoever is on shift. I will not answer anything as you. Say 'stop chasing here' to undo it.";
  }
  return null;
}

async function slackPass(env, force, chase) {
  if (!env.SLACK_USER_TOKEN || !env.SLACK_BOT_TOKEN) return "Slack side is off: SLACK_USER_TOKEN and SLACK_BOT_TOKEN are not both set.";
  if (!force) { const last = Number(await env.KV.get("slackLast") || 0); if (Date.now() - last < 3.5 * 60000) return "skipped (ran less than 4 minutes ago)"; }
  await env.KV.put("slackLast", String(Date.now()), { expirationTtl: 3600 });
  const me = env.CHICHI_SLACK_ID || CHICHI_ID_DEFAULT;
  const live = isLive(env.SLACK_MODE);
  const postAsUser = String(env.POST_AS || "").toLowerCase() === "user";
  const nudgeMin = chase ? 5 : (Number(env.NUDGE_MINUTES) || 30);              // first reminder after 30 minutes of silence
  const repeatMin = Number(env.REPEAT_MINUTES) || 60;                           // then again every hour
  const maxNudges = Number(env.MAX_NUDGES) || 8;                                // up to 8 reminders per item, then it stops and tells you
  let ownBot = await env.KV.get("botId");
  if (!ownBot) { try { const a = await sl(env, env.SLACK_BOT_TOKEN, "auth.test", {}); ownBot = a.bot_id || ""; if (ownBot) await env.KV.put("botId", ownBot); } catch (e) { ownBot = ""; } }
  const day = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);

  const chaseOnly = String(env.CHASE_ONLY || "yes").toLowerCase() !== "no";
  const allowed = await chaseChannels(env);
  if (chaseOnly && !allowed.length) { if (DBG) DBG.push("Chasing is OFF: no channel chosen yet. Tag the app in the channel and say: chase this channel only"); return "chasing is off: no channel chosen yet (tag the app in the channel and say 'chase this channel only')"; }
  const found = new Map();
  for (const q of ["<@" + me + "> after:" + day, "to:me after:" + day]) {
    try {
      const r = await sl(env, env.SLACK_USER_TOKEN, "search.messages", { query: q, count: "40", sort: "timestamp", sort_dir: "desc" });
      for (const m of (r.messages && r.messages.matches) || []) found.set(m.channel.id + ":" + m.ts, m);
    } catch (e) { await env.KV.put("lastSlackError", new Date().toISOString() + " " + e.message, { expirationTtl: 7 * 86400 }); }
  }
  // the team channels you asked it to watch: top-level human messages that contain a ticket link, even when you are not tagged
  const watchList = chaseOnly ? allowed : (String(env.WATCH_CHANNELS || "").trim() ? String(env.WATCH_CHANNELS).split(",").map(x => x.trim()).filter(Boolean) : await botChannels(env));
  // only a few channels per run (round robin), so one run stays under Cloudflare's free-plan limit; the tag search above covers everything you are tagged on
  const perRun = Number(env.CHANNELS_PER_RUN) || 5;
  let cur = Number(await env.KV.get("wcur") || 0) % Math.max(1, watchList.length);
  const slice = watchList.length <= perRun ? watchList : Array.from({ length: perRun }, (_, i) => watchList[(cur + i) % watchList.length]);
  if (watchList.length > perRun) await env.KV.put("wcur", String((cur + perRun) % watchList.length));
  for (const ch of slice) {
    if (subLeft() < 30) break;
    try {
      const hp = { channel: ch, oldest: String(Date.now() / 1000 - 86400), limit: "100" };
      let r; try { r = await sl(env, env.SLACK_USER_TOKEN, "conversations.history", hp); } catch (e) { r = await sl(env, env.SLACK_BOT_TOKEN, "conversations.history", hp); }
      for (const x of r.messages || []) {
        if (x.bot_id || x.subtype || !x.user || x.user === me || !ticketIds(x.text).length) continue;
        if (!found.has(ch + ":" + x.ts)) found.set(ch + ":" + x.ts, { ts: x.ts, text: x.text, user: x.user, channel: { id: ch }, permalink: "" });
      }
    } catch (e) { await env.KV.put("lastSlackError", new Date().toISOString() + " watch " + ch + ": " + e.message, { expirationTtl: 7 * 86400 }); }
  }
  let pending = []; try { pending = JSON.parse((await env.KV.get("pending")) || "[]"); } catch (e) { pending = []; }
  let items = [...found.values()].sort((a, b) => Number(a.ts) - Number(b.ts));
  if (chaseOnly) items = items.filter(m => allowed.includes(m.channel.id) && !String(m.channel.id).startsWith("D"));
  if (DBG) DBG.push("Messages found where you are tagged or in watched channels: " + items.length + " (search looked back 3 days; " + watchList.length + " channel(s) the app can see)");
  const report = [], counts = { nudge: 0, answer: 0, leave: 0, stalled: 0, skipped: 0 };
  let handled = 0;

  for (const m of items) {
    if (handled >= (chase ? 10 : 6) || subLeft() < 12) { counts.deferred = (counts.deferred || 0) + 1; continue; }      // not enough outside calls left in this run: it picks this one up on the next run
    const key = "sl:" + m.channel.id + ":" + m.ts;
    const ageMin = (Date.now() / 1000 - Number(m.ts)) / 60;
    let st = { n: 0, at: 0, k: "" };
    try { const raw = await env.KV.get(key); if (raw) { try { st = JSON.parse(raw); } catch (e) { st = { n: 9, at: Date.now(), k: raw }; } } } catch (e) { /* none */ }
    if (m.user === me || ageMin < nudgeMin || ageMin > 72 * 60) { counts.skipped++; dbg(m, m.user === me ? "skipped: you wrote it" : ageMin < nudgeMin ? "skipped: only " + Math.round(ageMin) + " min old (first reminder at " + nudgeMin + ")" : "skipped: older than 72 hours"); continue; }
    if (!chase && st.n >= maxNudges && st.k !== "gaveup") { try { await sl(env, env.SLACK_BOT_TOKEN, "chat.postMessage", { channel: me, unfurl_links: false, text: ":rotating_light: Still not actioned after " + maxNudges + " reminders: " + (m.permalink || (m.channel.id + " " + m.ts)) + ". I have stopped reminding, this one needs you." }, true); await env.KV.put(key, JSON.stringify({ n: st.n, at: Date.now(), k: "gaveup" }), { expirationTtl: 5 * 86400 }); } catch (e) { /* ignore */ } counts.skipped++; continue; }
    if (st.k === "answered" || st.k === "bot" || st.k === "leave" || (chase ? st.n >= maxNudges : (st.n >= maxNudges || (st.n >= 1 && Date.now() - st.at < repeatMin * 60000)))) { counts.skipped++; dbg(m, "skipped: already handled (state " + (st.k || "none") + ", " + (st.n || 0) + " reminders, last " + Math.round((Date.now() - st.at) / 60000) + " min ago)"); continue; }   // a manual chase ignores the 6-hour wait   // it nudges again after 6 hours of silence, up to 3 times
    const mark = async (k, nudged) => DBG ? null : env.KV.put(key, JSON.stringify({ n: (st.n || 0) + (nudged ? 1 : 0), at: Date.now(), k }), { expirationTtl: 5 * 86400 });
    let rep;
    try { rep = await sl(env, env.SLACK_USER_TOKEN, "conversations.replies", { channel: m.channel.id, ts: m.ts, limit: "50" }); }
    catch (e) { counts.skipped++; dbg(m, "skipped: could not open the thread (" + e.message.slice(0, 80) + ")"); continue; }
    const msgs = rep.messages || [];
    const parent = msgs[0] || {};
    const self = msgs.find(x => x.ts === m.ts) || parent;
    const isBotMsg = !!(self.bot_id || self.subtype === "bot_message" || !self.user);
    if (isBotMsg) {
      // app alerts are ignored unless they tag a real person AND contain a ticket link (that is how Escalation Triage asks someone to act). Never this app's own posts, never DMs.
      const bt = String(self.text || m.text || "");
      const botNow = (await env.KV.get("botUser")) || "";
      const tagsSomeone = [...bt.matchAll(/<@([A-Z0-9]+)>/g)].some(x => x[1] !== me && x[1] !== botNow);
      if ((ownBot && self.bot_id === ownBot) || String(m.channel.id).startsWith("D") || !ticketIds(bt).length || !tagsSomeone) { await mark("bot"); counts.skipped++; dbg(m, "skipped: a message from an app that does not tag a person with a ticket/order number"); continue; }
    }
    const sinceTs = st.n ? st.at / 1000 : Number(m.ts);
    // "done" = a check mark on the message (or its thread), a reply that says it is done, or the ticket resolved. A plain "on it" only buys one more interval.
    const DONE_RE = /\b(done|sent|fixed|completed?|pushed|resolved|handled|actioned|finished|updated|replied|approved|p2p|sfa)\b|:white_check_mark:|:heavy_check_mark:|\u2705/i;
    const humanReplies = msgs.filter(x => Number(x.ts) > sinceTs && x.user && !x.bot_id && x.user !== me);
    const checked = msgs.some(x => (x.reactions || []).some(r => /check|white_check|done|heavy_check/.test(r.name))) || (self.reactions || []).some(r => /check|white_check|done|heavy_check/.test(r.name));
    const actioned = checked || humanReplies.some(x => DONE_RE.test(String(x.text || "")));
    if (actioned) { if (!st.n) await mark("actioned"); counts.skipped++; dbg(m, "skipped: already done (check mark or a reply saying done)"); continue; }
    const lastHuman = humanReplies.reduce((mx, x) => Math.max(mx, Number(x.ts)), 0);
    if (lastHuman && (Date.now() / 1000 - lastHuman) / 60 < repeatMin) { counts.skipped++; dbg(m, "skipped: someone replied in the last hour (it waits an hour after a reply)"); continue; }      // someone just answered "on it": wait another hour before asking again

    let link = m.permalink || "";
    if (!link) { try { link = (await sl(env, env.SLACK_USER_TOKEN, "chat.getPermalink", { channel: m.channel.id, message_ts: m.ts })).permalink || ""; } catch (e) { link = ""; } }
    const text = String(self.text || m.text || "");
    const threadTs = parent.thread_ts || parent.ts || m.ts;
    const post = async (txt) => postAsUser
      ? sl(env, env.SLACK_USER_TOKEN, "chat.postMessage", { channel: m.channel.id, thread_ts: threadTs, text: txt, unfurl_links: false }, true)
      : sl(env, env.SLACK_BOT_TOKEN, "chat.postMessage", { channel: m.channel.id, thread_ts: threadTs, text: txt, unfurl_links: false }, true);
    // Slack replaced Later with To-do; saved items still work through stars.add. If that fails the app falls back to a reminder for you, and remembers which one works.
    const later = async () => {
      if (DBG) return;                                                // a practice run never touches your To-do
      const way = await env.KV.get("todoMethod");
      const star = () => sl(env, env.SLACK_USER_TOKEN, "stars.add", { channel: m.channel.id, timestamp: m.ts });
      const rem = () => sl(env, env.SLACK_USER_TOKEN, "reminders.add", { text: "Check this was worked on: " + link, time: String(Math.floor(Date.now() / 1000) + 4 * 3600), user: me });
      try {
        if (way === "reminder") { await rem(); return; }
        try { await star(); if (way !== "todo") await env.KV.put("todoMethod", "todo", { expirationTtl: 30 * 86400 }); }
        catch (e) { await rem(); await env.KV.put("todoMethod", "reminder", { expirationTtl: 7 * 86400 }); }
      } catch (e) { await env.KV.put("lastSlackError", new Date().toISOString() + " to-do: " + e.message, { expirationTtl: 7 * 86400 }); }
    };

    dbg(m, live ? "ACTING: will remind in the thread" : "ACTING (practice mode, nothing posted)");
    if (live) { try { await sl(env, env.SLACK_BOT_TOKEN, "reactions.add", { channel: m.channel.id, timestamp: m.ts, name: "robot_face" }); } catch (e) { /* it may already be there, or the scope is missing */ } }
    const track = k => pending.push({ c: m.channel.id, ts: m.ts, link, kind: k, at: Date.now() });

    // 1) tickets in the message
    const ids = ticketIds(text).slice(0, 2);
    let tickets = [];
    for (const id of ids) { try { tickets.push(await getTicket(env, id)); } catch (e) { /* the ticket may not exist */ } }
    if (tickets.length && tickets.every(t => /resolved|closed/i.test(String(t.status)))) { await mark("actioned"); counts.skipped++; dbg(m, "skipped: the ticket is already resolved"); continue; }      // the ticket is already resolved
    const revT = isRevision(tickets[0], text) || tickets.some(t => isRevision(t, ""));
    const stalledT_ = tickets.some(t => stalledInfo(t).stalled);
    let rioJim = [env.RIO_ID, env.JIM_ID].filter(Boolean);
    if (!rioJim.length && (revT || stalledT_)) rioJim = await idsForNames(env, ["Rio", "Jim"]);
    const lastP = tickets.length ? lastTouch(tickets[0]) : null;
    if (lastP && !lastP.id) lastP.id = await idForName(env, lastP.name);
    const tagList = ids_ => [...new Set(ids_.filter(Boolean))].map(i => "<@" + i + ">").join(" ");
    const botU = await env.KV.get("botUser");
    const others = [...new Set([...text.matchAll(/<@([A-Z0-9]+)>/g)].map(x => x[1]))].filter(u => u !== me && u !== botU);          // the people tagged next to you
    const lastReplier = [...msgs].reverse().find(x => x.user && !x.bot_id && x.user !== me && x.ts !== m.ts);
    const previous = [...others, lastReplier && lastReplier.user, m.user !== me && others.length === 0 ? m.user : ""];             // who to ask: the people tagged with you, the last person who replied, or whoever wrote it
    // the escalation ladder: reminder 1 asks the people tagged; from reminder 2 it also tags whoever is on shift now (in case the tagged person is off); from reminder 4 the people on shift come first
    const level = st.n || 0;
    const duty = async () => {
      const ids2 = onShift(Date.now()).map(p => p.id);
      if (revT || REVISION_POST.test(text)) {
        const sh = shiftAt(Date.now());
        const d = (DESIGNERS[sh.key] || []).filter(x => x.off.indexOf(sh.dow) === -1);
        ids2.push(...(await idsForNames(env, d.map(x => x.name))));
      }
      return ids2;
    };
    const escalate = async base => {
      if (level === 0) return base;
      const d2 = await duty();
      return level >= 3 ? [...d2, ...base] : [...base, ...d2];
    };
    const stalledT = chaseOnly ? undefined : tickets.map(t => ({ t, s: stalledInfo(t) })).find(x => x.s.stalled);
    if (stalledT) {
      const t = stalledT.t, s = stalledT.s, tkey = "stall:" + t.id;
      if (!DBG && !(await env.KV.get(tkey))) {
        const first = String((t.contact && t.contact.name) || "").split(" ")[0];
        const body = "Hi" + (first ? " " + first : "") + ",\n\nThank you for your patience. I am checking this with the team and will come back to you with the final solution.\n\n" + SIGN;
        const customerLive = isLive(env.CHICHI_MODE) && !DBG;
        if (customerLive) await post_(env, t.id, body, false);
        await post_(env, t.id, "CHICHI BOT: this customer has written " + s.inc + " times and we have answered " + s.out + " times in 7 days with no solution. " + (customerLive ? "Sent the customer a message saying you are checking with the team and will come back with the final solution." : "DRAFT (not sent, CHICHI_MODE is not live): " + body) + " Final decision is yours.", true);
        await env.KV.put(tkey, "1", { expirationTtl: 3 * 86400 });
        counts.stalled++;
        report.push(":warning: *Ticket #" + t.display + "* has gone back and forth (" + s.inc + " customer messages, " + s.out + " of ours, 7 days) and is not solved. " + (customerLive ? "I told the customer you are checking and will come back." : "Draft saved as a private note.") + " It needs your final decision: " + link);
      }
      const stallTags = tagList(revT ? [...rioJim, lastP && lastP.id, ...previous] : [...previous, lastP && lastP.id, ...onShift(Date.now()).map(p => p.id)]) || "<@" + me + ">";
      if (live) { try { await post(stallTags + " this customer has written several times and it is still not solved. Please post what has been tried and what is blocking it, and Chichi will make the final call."); await bump(env); } catch (e) { /* ignore */ } }
      await later(); track("stalled"); await mark("stalled", true); handled++; continue;
    }
    if (revT) {
      const tags = tagList(await escalate([...rioJim, lastP && lastP.id, ...previous])) || tagList(onShift(Date.now()).map(p => p.id)) || "<@" + me + ">";
      const q = tags + (level ? " reminder " + (level + 1) + ": " : " ") + "what are you still waiting on for this revision? What is the last update? Please reply here." + (level >= 2 ? " This has had no update for " + Math.round(ageMin / 60) + " hours." : "");
      if (live) { try { await post(q); await bump(env); } catch (e) { report.push(":x: Could not ask about the revision: " + e.message); } }
      if (!chaseOnly) await later(); track("revision"); await mark("revision", true); counts.nudge++;
      report.push((live ? ":bell: Revision, asked " : ":bell: Revision, would ask ") + ([...(rioJim.length ? ["Rio and Jim"] : []), lastP ? lastP.name : ""].filter(Boolean).join(" and ") || "the team on shift") + " for the last update (saved to your To-do): " + link + (rioJim.length ? "" : "\n_I could not find Rio and Jim in Slack by name, so they were not tagged. Add the users:read scope, or set RIO_ID and JIM_ID._"));
      handled++; continue;
    }

    // 2) nothing special: decide what to do with the message
    const threadText = msgs.slice(1).map(x => (x.user || "bot") + ": " + String(x.text || "").slice(0, 300)).join("\n");
    const ticketCtx = tickets.map(t => "\n\nTicket #" + t.display + " (" + t.status + ")\n" + thread(t)).join("");
    const looksLikeWork = ids.length > 0 && (others.length > 0 || String(text).includes("<@" + me + ">"));
    const c = chaseOnly ? (looksLikeWork ? { kind: "nudge", answer: "", why: "chase only" } : { kind: "ignore", answer: "", why: "not a work request" }) : st.k === "nudged" ? { kind: "nudge", answer: "", why: "reminder" } : await slackClassify(env, text, threadText, ticketCtx);          // already nudged once: no need to decide again, just remind
    if (c.kind === "answer" && c.answer && !violations(c.answer).length) {
      counts.answer++;
      if (live) { try { await post(c.answer); } catch (e) { report.push(":x: Could not post an answer: " + e.message); } }
      report.push((live ? ":speech_balloon: Answered as you: " : ":speech_balloon: Would answer: ") + c.answer.slice(0, 280) + "\n" + link);
    } else if (c.kind === "nudge") {
      counts.nudge++;
      const who = onShift(Date.now());
      const tags = tagList(await escalate([...previous, lastP && lastP.id])) || (who.length ? who.map(p => "<@" + p.id + ">").join(" ") : "<@" + me + ">");
      const hrs = ageMin >= 120 ? Math.round(ageMin / 60) + " hours" : Math.round(ageMin) + " minutes";
      const nudge = tags + (level ? " reminder " + (level + 1) + ":" : "") + " what are you still waiting on for this? It has been open " + hrs + " with no update. Please reply here with the status, or react with a check mark when it is done.";
      if (live) { try { await post(nudge); await bump(env); } catch (e) { report.push(":x: Could not nudge: " + e.message); } }
      track("nudge");
      report.push((live ? ":bell: Nudged " : ":bell: Would nudge ") + tags.replace(/<@([A-Z0-9]+)>/g, "$1") + (st.n ? " (reminder " + (st.n + 1) + ")" : "") + ": " + link);
      if (!chaseOnly) await later();
    } else if (c.kind === "ignore") {
      counts.skipped++; dbg(m, "skipped: not a work request (no ticket or order number, or it tags nobody)"); await mark("leave"); continue;
    } else {
      counts.leave++; await later();
      report.push(":bookmark: Left for you (saved to your To-do)" + (c.why ? ", " + c.why : "") + ": " + link);
    }
    await mark(c.kind === "nudge" ? "nudged" : c.kind === "answer" && c.answer && !violations(c.answer).length ? "answered" : "leave", c.kind === "nudge");
    handled++;
  }

  // at each shift change (6 AM, 2 PM, 10 PM Manila): what it nudged that still has no human reply
  const phNow = new Date(Date.now() + PH_MS), slot = [6, 14, 22].indexOf(phNow.getUTCHours()) !== -1 ? phNow.toISOString().slice(0, 13) : "";
  if (slot && !(await env.KV.get("digest:" + slot))) {
    await env.KV.put("digest:" + slot, "1", { expirationTtl: 86400 });
    const stillOpen = [];
    for (const it of pending.slice(-30)) {
      try {
        const r = await sl(env, env.SLACK_USER_TOKEN, "conversations.replies", { channel: it.c, ts: it.ts, limit: "50" });
        const answered = (r.messages || []).some(x => Number(x.ts) > Number(it.ts) && x.user && !x.bot_id && x.user !== me);
        if (!answered) stillOpen.push(it);
      } catch (e) { /* skip it */ }
    }
    if (stillOpen.length) {
      try { await sl(env, env.SLACK_BOT_TOKEN, "chat.postMessage", { channel: me, unfurl_links: false,
        text: "*Chichi mode, shift change:* " + stillOpen.length + " thing" + (stillOpen.length === 1 ? "" : "s") + " I flagged still ha" + (stillOpen.length === 1 ? "s" : "ve") + " no human reply\n" + stillOpen.map(i => "\u2022 " + i.kind + ": " + i.link).join("\n") }, true); } catch (e) { /* ignore */ }
    }
    pending = stillOpen.filter(i => Date.now() - i.at < 3 * DAY_MS);
  }
  await env.KV.put("pending", JSON.stringify(pending.slice(-60)), { expirationTtl: 4 * 86400 });

  if (report.length) {
    try {
      await sl(env, env.SLACK_BOT_TOKEN, "chat.postMessage", { channel: me, unfurl_links: false,
        text: (live ? "*Chichi mode, Slack:* what I did" : "*Chichi mode, Slack (practice run, nothing was posted in team threads):* what I would do") + "\n" + report.join("\n\n") }, true);
    } catch (e) { await env.KV.put("lastSlackError", new Date().toISOString() + " " + e.message, { expirationTtl: 7 * 86400 }); }
  }
  const summary = new Date().toISOString() + " | slack " + (live ? "LIVE" : "DRY") + " | " + items.length + " messages found | " + JSON.stringify(counts);
  await env.KV.put("lastSlackRun", summary, { expirationTtl: 7 * 86400 });
  return summary;
}
const post_ = (env, convId, content, priv) => post(env, convId, content, priv);


// =====================================================================================================================
// ASK THE APP: Chichi sends it a Slack DM, it answers. Only Chichi (anyone else's message is ignored).
// =====================================================================================================================

// everything the app needs to answer Chichi's question: the ticket text for any ticket number, and what is waiting on her
async function pendingContext(env, me) {
  const lines = [];
  const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const seen = new Set();
  for (const q of ["<@" + me + "> after:" + day, "to:me after:" + day]) {
    try {
      const r = await sl(env, env.SLACK_USER_TOKEN, "search.messages", { query: q, count: "30", sort: "timestamp", sort_dir: "desc" });
      for (const m of (r.messages && r.messages.matches) || []) {
        const k = m.channel.id + ":" + m.ts; if (seen.has(k) || m.user === me || lines.length >= 12) continue; seen.add(k);
        try {
          const rep = await sl(env, env.SLACK_USER_TOKEN, "conversations.replies", { channel: m.channel.id, ts: m.ts, limit: "30" });
          const msgs = rep.messages || [], self = msgs.find(x => x.ts === m.ts) || msgs[0] || {};
          if (self.bot_id || !self.user) continue;
          if (msgs.some(x => Number(x.ts) > Number(m.ts) && x.user && !x.bot_id)) continue;      // someone already replied
          lines.push("- " + Math.round((Date.now() / 1000 - Number(m.ts)) / 3600) + "h ago: " + String(m.text || "").replace(/\s+/g, " ").slice(0, 160) + " " + (m.permalink || ""));
        } catch (e) { /* skip */ }
      }
    } catch (e) { /* the search scope may be missing */ }
  }
  let flagged = []; try { flagged = JSON.parse((await env.KV.get("pending")) || "[]"); } catch (e) { flagged = []; }
  return "Messages where Chichi is tagged or DM'd that nobody has answered yet (last 24 hours):\n" + (lines.join("\n") || "none found") +
    "\n\nThings the assistant flagged to the team that still may not have a reply: " + (flagged.slice(-10).map(i => i.kind + " " + i.link).join("; ") || "none");
}

// Chichi's rulings: "remember: ...", "forget 3", "rules"
async function rulingCommand(env, q) {
  const m = String(q || "").trim();
  let x;
  if ((x = m.match(/^(?:please\s+)?(?:(?:remember(?:\s+that)?)\s*[:,-]?|(?:ruling|rule|from now on|always)\s*:)\s*([\s\S]{6,})$/i))) {
    const rules = await getRules(env);
    const text = x[1].trim().slice(0, 400);
    if (rules.length >= 30) return "I already hold 30 rulings. Tell me which to drop with: forget 5";
    rules.push(text); await env.KV.put("rules", JSON.stringify(rules));
    return ":white_check_mark: Saved as ruling " + rules.length + ": " + text + "\nI will apply it from now on. Say 'rules' to see them all, or 'forget " + rules.length + "' to remove it.";
  }
  if ((x = m.match(/^forget\s+(?:ruling\s+|rule\s+)?#?(\d{1,2})\s*$/i))) {
    const rules = await getRules(env), i = Number(x[1]) - 1;
    if (!rules[i]) return "I do not have a ruling " + x[1] + ".";
    const gone = rules.splice(i, 1)[0]; await env.KV.put("rules", JSON.stringify(rules));
    return ":wastebasket: Removed: " + gone;
  }
  if (/^(?:show |list |what are )?(?:my |your |the )?(?:rulings|rules)\??\s*$/i.test(m)) {
    const rules = await getRules(env);
    return rules.length ? "Rulings I follow from you:\n" + rules.map((r, i) => (i + 1) + ". " + r).join("\n") : "No rulings saved yet. Tell me: remember: <what to always do>";
  }
  return null;
}

// facts the code knows for certain, so the AI does not guess
async function liveFacts(env) {
  const now = Date.now(), who = onShift(now);
  let l = "LIVE FACTS (from the system, certain):\n- Time now (Manila): " + new Date(now + PH_MS).toISOString().slice(0, 16).replace("T", " ") + "\n- On shift now: " + (who.map(p => p.name).join(", ") || "nobody");
  try { l += "\n- Last ticket pass: " + ((await env.KV.get("lastRun")) || "none").slice(0, 160); } catch (e) { /* ignore */ }
  try { l += "\n- Last revision sweep: " + ((await env.KV.get("lastSweep")) || "none").slice(0, 200); } catch (e) { /* ignore */ }
  try { l += "\n- Follow-ups posted in Slack today: " + ((await env.KV.get("fu:" + new Date(now + PH_MS).toISOString().slice(0, 10))) || "0"); } catch (e) { /* ignore */ }
  return l;
}

// a live look at Commslayer for "check commslayer", "what is open", "what is unassigned"
async function commsOverview(env) {
  const pick = r => r.data || r.conversations || r.payload || [];
  const link = c => "https://app.commslayer.com/app/accounts/7099/conversations/" + (c.display_id || c.id);
  const who = c => (c.assignee && (c.assignee.name || c.assignee.available_name)) || (c.assignee_name) || "unassigned";
  let out = "COMMSLAYER, read live just now:";
  const tries = [["open tickets", "/conversations?filter%5Bstatus%5D=open&page%5Blimit%5D=50"], ["open tickets", "/conversations?status=open&per_page=50"]];
  let open = null;
  for (const [, p] of tries) { try { const r = await cl(env, p, {}); const a = pick(r); if (Array.isArray(a)) { open = a.filter(c => !c.status || /open/i.test(String(c.status))); break; } } catch (e) { /* try the next form */ } }
  if (open) {
    open.sort((a, b) => new Date(a.last_activity_at || a.created_at) - new Date(b.last_activity_at || b.created_at));
    const un = open.filter(c => who(c) === "unassigned").length;
    out += "\n- Open tickets read: " + open.length + (open.length >= 50 ? " (only the first 50 the list returned, so the real total is probably higher)" : "") + ", of which show no assignee: " + un;
    out += "\n- The tickets listed (the order the list returned them, not necessarily oldest first):\n" + open.slice(0, 8).map(c => "  #" + (c.display_id || c.id) + " " + ((c.contact && c.contact.name) || "") + " | " + who(c) + " | last activity " + String(c.last_activity_at || c.created_at || "").slice(0, 16).replace("T", " ") + " | " + link(c)).join("\n");
  } else out += "\n- I could not list open tickets (the list call failed). I can still read any ticket if you give me its number.";
  try {
    const r = await cl(env, "/conversations?filter%5Blabels%5D=" + LABEL + "&page%5Blimit%5D=25", {});
    const a = pick(r); out += "\n- Tickets labeled ask-chichi (waiting for me): " + a.length + (a.length ? " -> " + a.slice(0, 6).map(c => "#" + (c.display_id || c.id)).join(", ") : "");
  } catch (e) { /* ignore */ }
  return out;
}

const RESPOND_RE = /\b(respond|reply|answer|handle|work on|write back|send (?:a |the )?(?:reply|response)|deal with)\b/i;
async function answerFor(env, question, me, role, prior) {
  const team = role === "team";
  if (!team) { const rc = await rulingCommand(env, question); if (rc) return rc; }
  let ctx = (prior ? "\n\nEarlier in this Slack conversation (use it to understand what 'it', 'that ticket' or 'respond' refers to):\n" + String(prior).slice(0, 2500) : "") + "\n\n" + await liveFacts(env);
  if (/commslayer|comms slayer|inbox|open tickets?|unassigned|queue|what.?s (open|waiting|pending)|check (the )?(tickets?|ticket list)|any (new )?tickets?/i.test(question)) { try { ctx += "\n\n" + await commsOverview(env); } catch (e) { ctx += "\n\nCommslayer could not be read just now: " + e.message; } }
  // Chichi gives an instruction to act: "respond to the customer", "reply to 955738", "check ask-chichi and respond"
  if (!team && RESPOND_RE.test(question)) {
    const fromQ = [...new Set([...ticketIds(question), ...((String(question).match(/\b\d{6}\b/g)) || [])])];
    const fromPrior = [...new Set([...ticketIds(prior || ""), ...((String(prior || "").match(/\b\d{6}\b/g)) || [])])];
    let targets = fromQ.slice(0, 3);
    if (!targets.length && /ask-?chichi|labell?ed|waiting for me/i.test(question)) {
      try { const r = await cl(env, "/conversations?filter%5Blabels%5D=" + LABEL + "&page%5Blimit%5D=25", {}); targets = (r.data || r.conversations || r.payload || []).slice(0, 3).map(c => String(c.display_id || c.id)); } catch (e) { return "I could not read the ask-chichi tickets: " + e.message; }
      if (!targets.length) return "No ticket has the ask-chichi label right now, so there is nothing for me to answer.";
    }
    if (!targets.length && fromPrior.length) targets = [fromPrior[fromPrior.length - 1]];       // "it", "that ticket": the one we were just talking about
    if (targets.length) {
      const lines = [];
      for (const id of targets) {
        try {
          const res = await handle(env, { display_id: id }, "manual:" + id + ":" + Date.now());
          let lr = {}; try { lr = JSON.parse((await env.KV.get("lr:" + id)) || "{}"); } catch (e) { /* ignore */ }
          if (res === "replied") lines.push(":white_check_mark: #" + id + ": replied to the customer. I sent:\n>" + String(lr.body || "").slice(0, 900).split("\n").join("\n>") + (lr.note ? "\nNote for you: " + lr.note : ""));
          else if (res === "waiting for approval") lines.push(":raised_hand: #" + id + ": this one is sensitive, so I did NOT send it. I DM'd you the draft with Approve and Dismiss buttons." + (lr.note ? "\nWhy: " + lr.note : ""));
          else if (res === "draft posted") lines.push(":memo: #" + id + ": CHICHI_MODE is dry, so I left the reply as a private note on the ticket instead of emailing it.");
          else if (res === "note only") lines.push(":warning: #" + id + ": I did not write to the customer. " + (lr.why || "") + (lr.note ? "\nNote: " + lr.note : "") + "\nI left a private note on the ticket for you.");
          else lines.push("#" + id + ": " + res);
        } catch (e) { lines.push("#" + id + ": I could not do it: " + e.message); }
      }
      return lines.join("\n\n");
    }
  }
  const ids = [...new Set([...ticketIds(question), ...ticketIds(prior || ""), ...((String(question).match(/\b\d{6}\b/g)) || [])])].slice(0, 2);
  for (const id of ids) {
    try { const t = await getTicket(env, id); const si = stalledInfo(t); ctx += "\n\nTicket #" + t.display + " (" + t.status + ", " + si.inc + " customer messages and " + si.out + " of our replies in the last 7 days)\n" + thread(t); }
    catch (e) { ctx += "\n\nTicket " + id + " could not be read: " + e.message; }
  }
  if (!team && /pending|waiting on me|on my plate|to-?do|what.?s open|outstanding|need(s)? me|for me/i.test(question) && env.SLACK_USER_TOKEN) ctx += "\n\n" + await pendingContext(env, me);
  try {
    if (team) return (await ai(env, KNOWLEDGE.split("OUTPUT:")[0] + `
You are now Chichi's Slack assistant, and a teammate (customer service, designer or order manager) has tagged you for simple help. Answer from the rules above and any ticket text below, in plain text, short and direct, with no markdown tables and no em dashes. If the question is about a refund, a replacement, a cancellation, a discount or concession beyond what the rules above say, an exception, anything you are not sure about, or anything you cannot see (Shopify, Byteex, tracking), do not guess (you CAN read Commslayer through the text below, so never say you have no access to it): start your answer with the word ESCALATE: and then say in one or two sentences that you cannot decide this and have asked Chichi. Never promise money or a replacement.`, question + ctx, 600)) || "I have no answer for that.";
    return (await ai(env, KNOWLEDGE.split("OUTPUT:")[0] + `
You are now talking to Chichi herself, your boss, in Slack. She is asking YOU a question, not a customer. Answer her directly and briefly, in plain text with no markdown tables and no em dashes. Use only the rules above and any ticket, Commslayer or Slack text below. You DO have access to Commslayer: the LIVE FACTS and COMMSLAYER lines below were read from it just now, so use them and never say you have no access to Commslayer. If a ticket number is missing, ask for it. If you do not know something (you cannot see Shopify, Byteex or tracking), say so plainly instead of guessing. If she asks what is pending for her, list the items below as short lines with their links, oldest first, and say plainly if nothing is waiting. If she asks what to do on a ticket, say what you would do and why, and say if it needs her decision (money, refunds, replacements).`, question + ctx, 800)) || "I have no answer for that.";
  } catch (e) { return "I could not answer that: " + e.message; }
}

async function askMentions(env, me) {
  const info = { botUser: "", channels: 0, scanned: 0, mine: 0, threads: 0, found: 0, already: 0, tags: 0, tagged: new Set(), searchUsed: !!env.SLACK_USER_TOKEN, err: [] };
  let botUser = await env.KV.get("botUser");
  if (!botUser) { const a = await sl(env, env.SLACK_BOT_TOKEN, "auth.test", {}); botUser = a.user_id; if (botUser) await env.KV.put("botUser", botUser); }
  info.botUser = botUser || "";
  if (!botUser) return { n: 0, info };
  const mention = "<@" + botUser + ">";
  // 1) look at the recent messages in every channel the app is in (works with the bot token alone)
  const hits = new Map(), threadList = [];
  const noteMine = x => { info.mine++; for (const mm of String(x.text || "").matchAll(/<@([A-Z0-9]+)>/g)) info.tagged.add(mm[1]); };
  const chansAll = String(env.WATCH_CHANNELS || "").trim() ? String(env.WATCH_CHANNELS).split(",").map(x => x.trim()).filter(Boolean) : await botChannels(env);
  info.channels = chansAll.length;
  // a few channels per run in rotation (Cloudflare free plan: 50 outside calls per run)
  const perA = Number(env.CHANNELS_PER_RUN) || 8;
  const curA = Number(await env.KV.get("acur") || 0) % Math.max(1, chansAll.length);
  const chans = chansAll.length <= perA ? chansAll : Array.from({ length: perA }, (_, i) => chansAll[(curA + i) % chansAll.length]);
  if (chansAll.length > perA) await env.KV.put("acur", String((curA + perA) % chansAll.length));
  for (const ch of chans) {
    if (subLeft() < 12) break;
    try {
      const hp = { channel: ch, oldest: String(Date.now() / 1000 - 86400), limit: "100" };
      let r; try { r = await sl(env, env.SLACK_BOT_TOKEN, "conversations.history", hp); } catch (e) { if (!env.SLACK_USER_TOKEN) throw e; r = await sl(env, env.SLACK_USER_TOKEN, "conversations.history", hp); }
      for (const x of r.messages || []) {
        info.scanned++;
        if (x.user === me && !x.bot_id) { noteMine(x); if (String(x.text || "").includes(mention)) hits.set(ch + ":" + x.ts, { ts: x.ts, text: x.text, user: x.user, channel: { id: ch }, thread_ts: x.thread_ts }); }
        if (x.reply_count > 0 && Number(x.latest_reply || 0) > Date.now() / 1000 - 86400) threadList.push({ ch, ts: x.ts });
      }
    } catch (e) { info.err.push(ch + ": " + e.message); }
  }
  // 1b) tags written inside threads: open the threads that had replies in the last day
  for (const th of threadList.slice(0, 6)) {
    if (subLeft() < 8) break;
    try {
      const rr = await sl(env, env.SLACK_BOT_TOKEN, "conversations.replies", { channel: th.ch, ts: th.ts, limit: "100" });
      info.threads++;
      for (const x of rr.messages || []) {
        if (x.user !== me || x.bot_id || x.ts === th.ts) continue;
        if (Number(x.ts) < Date.now() / 1000 - 86400) continue;
        noteMine(x);
        if (String(x.text || "").includes(mention)) hits.set(th.ch + ":" + x.ts, { ts: x.ts, text: x.text, user: x.user, channel: { id: th.ch }, thread_ts: th.ts });
      }
    } catch (e) { info.err.push("thread in " + th.ch + ": " + e.message); }
  }
  // 2) the search is a backup for anything the scan missed, when the user token can
  if (env.SLACK_USER_TOKEN) {
    try {
      const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      const r = await sl(env, env.SLACK_USER_TOKEN, "search.messages", { query: mention + " from:<@" + me + "> after:" + day, count: "10", sort: "timestamp", sort_dir: "desc" });
      for (const m of (r.messages && r.messages.matches) || []) if (m.user === me && !hits.has(m.channel.id + ":" + m.ts)) hits.set(m.channel.id + ":" + m.ts, m);
    } catch (e) { info.err.push("search: " + e.message); }
  }
  let n = 0;
  info.found = hits.size;
  for (const m of [...hits.values()].sort((a, b) => Number(a.ts) - Number(b.ts))) {
    if (n >= 3) break;
    const key = "askm:" + m.channel.id + ":" + m.ts;
    if (await env.KV.get(key)) { info.already++; continue; }
    info.tags++;
    let threadTs = m.thread_ts || m.ts;
    if (!m.thread_ts && env.SLACK_USER_TOKEN) { try { const rep = await sl(env, env.SLACK_USER_TOKEN, "conversations.replies", { channel: m.channel.id, ts: m.ts, limit: "1" }); const p0 = (rep.messages || [])[0] || {}; threadTs = p0.thread_ts || p0.ts || m.ts; } catch (e) { /* use the message */ } }
    const question = String(m.text || "").split(mention).join("").trim() || "what is pending for me?";
    const a = await answerFor(env, question, me);
    try { await sl(env, env.SLACK_BOT_TOKEN, "chat.postMessage", { channel: m.channel.id, thread_ts: threadTs, text: a, unfurl_links: false }, true); n++; await env.KV.put(key, "1", { expirationTtl: 3 * 86400 }); }
    catch (e) { info.err.push("reply in " + m.channel.id + ": " + e.message); await env.KV.put("lastSlackError", new Date().toISOString() + " could not answer your tag in " + m.channel.id + ": " + e.message + " (invite the app to that channel)", { expirationTtl: 7 * 86400 }); }
  }
  return { n, info };
}
const tagInfo_ = i => "Tags: app user " + (i.botUser || "unknown") + ", watching " + i.channels + " channel(s), looked at " + i.scanned + " recent message(s) and " + i.threads + " thread(s); " + i.mine + " of those are yours; tags of the app by you in the last day: " + i.found + " (" + i.already + " already answered, " + i.tags + " new). Your messages tag these user IDs: " + ([...i.tagged].join(", ") || "none") + "." + (i.err.length ? " Problems: " + i.err.join(" | ") : "") + (i.channels === 0 ? " The app is in no channels: type /invite @YourAppName in the channel, and make sure the bot has the channels:read and groups:read scopes." : "");

// =====================================================================================================================
// SLACK EVENTS: instant answers when someone tags the app (anyone) or when Chichi DMs it
// =====================================================================================================================
async function verifySlack(req, env, body) {
  if (!env.SLACK_SIGNING_SECRET) return false;
  const ts = req.headers.get("x-slack-request-timestamp"), sig = req.headers.get("x-slack-signature");
  if (!ts || !sig || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.SLACK_SIGNING_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("v0:" + ts + ":" + body));
  const hex = "v0=" + [...new Uint8Array(mac)].map(b => b.toString(16).padStart(2, "0")).join("");
  if (hex.length !== sig.length) return false;
  let d = 0; for (let i = 0; i < hex.length; i++) d |= hex.charCodeAt(i) ^ sig.charCodeAt(i);
  return d === 0;
}

async function priorMessages(env, channel, threadTs, beforeTs, me, botUser) {
  try {
    let msgs = [];
    if (threadTs) { const r = await sl(env, env.SLACK_BOT_TOKEN, "conversations.replies", { channel, ts: threadTs, limit: "30" }); msgs = r.messages || []; }
    else { const r = await sl(env, env.SLACK_BOT_TOKEN, "conversations.history", { channel, oldest: String(Date.now() / 1000 - 3600), limit: "12" }); msgs = (r.messages || []).slice().reverse(); }
    return msgs.filter(m => Number(m.ts) < Number(beforeTs)).slice(-8).map(m => "[" + ((m.bot_id || m.user === botUser) ? "Chichi AI" : (m.user === me ? "Chichi (boss)" : "teammate")) + "] " + String(m.text || "").replace(/\s+/g, " ").slice(0, 500)).join("\n");
  } catch (e) { return ""; }
}

async function handleSlackEvent(env, payload) {
  const ev = payload.event || {};
  const me = env.CHICHI_SLACK_ID || CHICHI_ID_DEFAULT;
  if (ev.bot_id || ev.subtype || !ev.user) return;
  const evKey = "ev:" + (payload.event_id || (ev.channel + ":" + ev.ts));
  if (await env.KV.get(evKey)) return;
  await env.KV.put(evKey, "1", { expirationTtl: 3600 });
  const say = (channel, text, threadTs) => sl(env, env.SLACK_BOT_TOKEN, "chat.postMessage", Object.assign({ channel, text, unfurl_links: false }, threadTs ? { thread_ts: threadTs } : {}), true);

  if (ev.type === "app_mention") {
    let botUser = await env.KV.get("botUser");
    if (!botUser) { const a = await sl(env, env.SLACK_BOT_TOKEN, "auth.test", {}); botUser = a.user_id; if (botUser) await env.KV.put("botUser", botUser); }
    const q = String(ev.text || "").split("<@" + botUser + ">").join("").trim() || (ev.user === me ? "what is pending for me?" : "");
    const threadTs = ev.thread_ts || (String(env.REPLY_IN_CHANNEL || "").toLowerCase() === "yes" ? null : ev.ts);      // a tag inside a thread is always answered in that thread
    await env.KV.put("askm:" + ev.channel + ":" + ev.ts, "1", { expirationTtl: 3 * 86400 });          // the 2-minute checker must not answer it again
    if (!q) { await say(ev.channel, "Tell me what you need help with and I will do my best.", threadTs); return; }
    const isMe = ev.user === me;
    if (isMe) { const cc = await channelCommand(env, q, ev.channel); if (cc) { await say(ev.channel, cc, threadTs); return; } }
    if (isMe && isChase(q)) { await say(ev.channel, "On it, checking everything that has not been actioned and following up.", threadTs); await say(ev.channel, await chaseAll(env), threadTs); return; }
    const prior = await priorMessages(env, ev.channel, ev.thread_ts, ev.ts, me, botUser);
    let a = await answerFor(env, q, me, isMe ? "chichi" : "team", prior);
    let ping = false;
    if (!isMe && /^\s*ESCALATE:/i.test(a)) { a = a.replace(/^\s*ESCALATE:\s*/i, ""); ping = true; }
    await say(ev.channel, (ping ? "<@" + me + "> your call needed here (asked by <@" + ev.user + ">).\n" : "") + a, threadTs);
    return;
  }
  // someone tags Chichi in a channel the app is in: try to help straight away, as her. Anything it cannot answer is left for the 5-minute check, which asks the people involved what they are still waiting on.
  if (String(env.CHASE_ONLY || "yes").toLowerCase() !== "no" && ev.type === "message") return;      // chase-only mode: never answers on its own as Chichi
  if (ev.type === "message" && (ev.channel_type === "channel" || ev.channel_type === "group") && ev.user !== me && String(ev.text || "").includes("<@" + me + ">")) {
    const botU = (await env.KV.get("botUser")) || "";
    if (botU && String(ev.text).includes("<@" + botU + ">")) return;                       // that one is a tag of the app, handled above
    const key = "sl:" + ev.channel + ":" + ev.ts;
    if (await env.KV.get(key)) return;
    const text = String(ev.text || "");
    const tix = []; for (const id of ticketIds(text).slice(0, 2)) { try { tix.push(await getTicket(env, id)); } catch (e) { /* ignore */ } }
    if (tix.some(t => isRevision(t, "")) || isRevision(null, text) || tix.some(t => stalledInfo(t).stalled)) return;      // revisions and back-and-forth tickets go through the checker
    const c = await slackClassify(env, text, "", tix.map(t => "\n\nTicket #" + t.display + " (" + t.status + ")\n" + thread(t)).join(""));
    if (c.kind === "answer" && c.answer && !violations(c.answer).length) {
      if (isLive(env.SLACK_MODE)) {
        await say(ev.channel, "<@" + ev.user + "> on Chichi's behalf: " + c.answer, ev.thread_ts || ev.ts);
        try { await sl(env, env.SLACK_BOT_TOKEN, "reactions.add", { channel: ev.channel, timestamp: ev.ts, name: "robot_face" }); } catch (e) { /* ignore */ }
      } else await say(me, "Practice mode: I would answer " + ev.user + " in " + ev.channel + ": " + c.answer, null);
      await env.KV.put(key, JSON.stringify({ n: 1, at: Date.now(), k: "answered" }), { expirationTtl: 5 * 86400 });
    }
    return;
  }
  if (ev.type === "message" && ev.channel_type === "im") {
    if (ev.user !== me) { await say(ev.channel, "I cannot take direct messages from the team. Tag me in a channel instead and I will help.", null); return; }
    await env.KV.put("askLast", ev.ts);
    if (isChase(ev.text)) { await say(ev.channel, "On it, checking everything that has not been actioned and following up.", null); await say(ev.channel, await chaseAll(env), null); return; }
    const priorDm = await priorMessages(env, ev.channel, null, ev.ts, me, (await env.KV.get("botUser")) || "");
    await say(ev.channel, await answerFor(env, String(ev.text || ""), me, "chichi", priorDm), null);
  }
}


// Chichi tells the app to chase: "follow up", "chase", "check what is not being actioned"
const CHASE_RE = /\b(follow\s?-?up|chase|nudge|remind (them|the team|everyone)|not (being |been )?(action(ed)?|picked up|worked on|done)|un-?actioned|still waiting|go through everything)\b/i;
function isChase(q) { return CHASE_RE.test(String(q || "")); }
async function chaseAll(env) {
  SUB = 0;
  const out = [];
  try { out.push("Threads and tags: " + await slackPass(env, true, true)); } catch (e) { out.push("Threads and tags failed: " + e.message); }
  try { out.push("Revision posts without a check mark: " + await sweepPass(env, true, false)); } catch (e) { out.push("Revision check stopped: " + e.message); }
  return ":bell: Done. I followed up in the threads of everything not actioned and tagged the people involved. The full list is in your DM from the Slack and revision reports.\n" + out.join("\n");
}

// the Approve / Dismiss buttons in Chichi's DM
async function handleInteractive(env, p) {
  const me = env.CHICHI_SLACK_ID || CHICHI_ID_DEFAULT;
  const act = (p.actions || [])[0]; if (!act) return;
  const reply = async txt => { if (p.response_url) await fetch(p.response_url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ replace_original: true, text: txt }) }); };
  if (!p.user || p.user.id !== me) { if (p.response_url) await fetch(p.response_url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ response_type: "ephemeral", replace_original: false, text: "Only Chichi can use these buttons." }) }); return; }
  const key = "appr:" + act.value, raw = await env.KV.get(key);
  if (!raw) { await reply("That approval is no longer available (already used, or older than 3 days)."); return; }
  const a = JSON.parse(raw);
  if (act.action_id === "approve_send") {
    await env.KV.delete(key);
    await post(env, a.tid, a.body, false);
    await post(env, a.tid, "CHICHI BOT: Chichi approved this reply in Slack and it was sent to the customer.", true);
    await reply(":white_check_mark: Approved and sent to the customer on ticket #" + a.display + ".");
  } else if (act.action_id === "approve_dismiss") {
    await env.KV.delete(key);
    await post(env, a.tid, "CHICHI BOT: Chichi dismissed the drafted reply. Nothing was sent. Please handle this ticket directly.", true);
    await reply(":no_entry_sign: Dismissed. Nothing was sent on ticket #" + a.display + ". A note was left on the ticket.");
  }
}

async function askPass(env, force) {
  if (!env.SLACK_BOT_TOKEN) return "Ask is off: SLACK_BOT_TOKEN is not set.";
  const me = env.CHICHI_SLACK_ID || CHICHI_ID_DEFAULT;
  let ch = await env.KV.get("askChannel");
  if (!ch) {
    const o = await sl(env, env.SLACK_BOT_TOKEN, "conversations.open", { users: me });
    ch = o.channel && o.channel.id; if (!ch) return "Could not open the DM with you.";
    await env.KV.put("askChannel", ch);
  }
  let tagged = 0, tagNote = ""; try { const t = await askMentions(env, me); tagged = t.n; tagNote = " " + tagInfo_(t.info); } catch (e) { tagNote = " Tag check failed: " + e.message; await env.KV.put("lastSlackError", new Date().toISOString() + " ask tag: " + e.message, { expirationTtl: 7 * 86400 }); }
  let last = await env.KV.get("askLast");
  if (!last) { await env.KV.put("askLast", String(Date.now() / 1000)); return "Ask is ready. It answers DMs you send from now on" + (tagged ? "; answered " + tagged + " tag(s)" : "") + "." + tagNote; }
  const h = await sl(env, env.SLACK_BOT_TOKEN, "conversations.history", { channel: ch, oldest: last, limit: "20" });
  const mine = (h.messages || []).filter(x => x.user === me && !x.bot_id && !x.subtype && Number(x.ts) > Number(last) && String(x.text || "").trim()).sort((a, b) => Number(a.ts) - Number(b.ts)).slice(0, 3);
  if (!mine.length) return "no new DM questions" + (tagged ? "; answered " + tagged + " tag(s)" : "") + tagNote;
  let answered = 0;
  for (const q of mine) {
    await env.KV.put("askLast", q.ts);
    const a = await answerFor(env, q.text, me);
    await sl(env, env.SLACK_BOT_TOKEN, "chat.postMessage", { channel: ch, text: a || "I have no answer for that.", unfurl_links: false }, true);
    answered++;
  }
  await env.KV.put("lastAsk", new Date().toISOString() + " answered " + answered, { expirationTtl: 7 * 86400 });
  return "answered " + answered + " DM(s)" + (tagged ? " and " + tagged + " tag(s)" : "") + tagNote;
}


// =====================================================================================================================
// SHIFT-CHANGE REVISION SWEEP: at 6 AM, 2 PM and 10 PM Manila it looks for revision escalations nobody picked up
// during the shift that just ended and tags the designer who is on the shift that is starting.
// "Picked up" = a check mark reaction on the Slack post. Nothing else counts: no check mark means the designer starting the shift is asked to check it.
// =====================================================================================================================
// Designers by shift, Manila time. The first one is the shift lead; the second covers when the lead is off. off = days off (0 = Sun).
// Update this list when the designer schedule changes.
const DESIGNERS = {
  am:    [{ name: "Kevin",  off: [6] }, { name: "Carl",   off: [5] }],
  pm:    [{ name: "Carlo",  off: [2] }, { name: "Roz",    off: [1] }],
  night: [{ name: "Kurt",   off: [4] }, { name: "Tyrone", off: [0] }]
};
const CHECK_REACTION = /^(white_check_mark|heavy_check_mark|ballot_box_with_check|check|done|checkmark|ok_check|tick)$/i;
const REVISION_POST = /rejected|revision|send to designers|request changes|byteex_rejected|dedication|hair colou?r|eye colou?r|photo change|preview change/i;

async function namedChannels(env) {
  const explicit = String(env.REVISION_CHANNELS || "").split(",").map(x => x.trim()).filter(Boolean);
  if (explicit.length) return explicit.map(id => ({ id, name: id }));
  const out = []; let cursor = "";
  try {
    do {
      const r = await sl(env, env.SLACK_BOT_TOKEN, "users.conversations", { types: "public_channel,private_channel", exclude_archived: "true", limit: "200", cursor });
      (r.channels || []).forEach(x => { if (/design|revision|brief|escalat|reject/i.test(x.name || "")) out.push({ id: x.id, name: x.name }); });
      cursor = (r.response_metadata && r.response_metadata.next_cursor) || "";
    } while (cursor && out.length < 20);
  } catch (e) { await env.KV.put("lastSlackError", new Date().toISOString() + " sweep channels: " + e.message, { expirationTtl: 7 * 86400 }); }
  return out;
}
function postText(m) {
  return [m.text, ...(m.attachments || []).map(a => [a.pretext, a.title, a.text, a.fallback].filter(Boolean).join(" ")), JSON.stringify(m.blocks || [])].join(" ");
}
// who to tag: the first designer on the incoming shift who is not on a day off (the lead if both are off, because anyone can pick it up)
function nextDesigner(key, dow) {
  const list = DESIGNERS[key] || [];
  return list.find(d => d.off.indexOf(dow) === -1) || list[0] || null;
}

async function sweepPass(env, force, dry) {
  if (!env.SLACK_BOT_TOKEN) return "Sweep is off: SLACK_BOT_TOKEN is not set.";
  const phNow = new Date(Date.now() + PH_MS), hour = phNow.getUTCHours();
  const slot = [6, 14, 22].indexOf(hour) !== -1 ? phNow.toISOString().slice(0, 13) : "";
  if (!force) {
    if (!slot) return "skipped (not a shift change hour)";
    if (await env.KV.get("sweep:" + slot)) return "skipped (already done for " + slot + ")";
  }
  const me = env.CHICHI_SLACK_ID || CHICHI_ID_DEFAULT;
  const live = isLive(env.SLACK_MODE) && !dry;
  await env.KV.put("sweep:" + (slot || "manual"), "1", { expirationTtl: 3 * 3600 });
  const incoming = shiftAt(Date.now());                       // the shift that is starting (or running, on a manual run)
  const designer = nextDesigner(incoming.key, incoming.dow);
  const designerId = designer ? await idForName(env, designer.name) : "";
  const tag = designerId ? "<@" + designerId + ">" : (designer ? "*" + designer.name + "*" : "the designer on shift");
  const botU = await env.KV.get("botUser");
  const channels = await namedChannels(env);
  const report = [], posted = [];
  let totalUnpicked = 0;

  for (const ch of channels) {
    let hist;
    try { hist = await sl(env, env.SLACK_BOT_TOKEN, "conversations.history", { channel: ch.id, oldest: String(Date.now() / 1000 - 36 * 3600), limit: "200" }); }
    catch (e) { try { hist = await sl(env, env.SLACK_USER_TOKEN, "conversations.history", { channel: ch.id, oldest: String(Date.now() / 1000 - 36 * 3600), limit: "200" }); } catch (e2) { report.push(":x: Could not read " + (ch.name || ch.id) + ": " + e2.message); continue; } }
    const unpicked = [];
    for (const m of (hist.messages || [])) {
      if (m.thread_ts && m.thread_ts !== m.ts) continue;                              // only top-level posts
      if (m.user === botU && /Chichi mode|revision sweep/i.test(String(m.text || ""))) continue;
      const txt = postText(m);
      const ageMin = (Date.now() / 1000 - Number(m.ts)) / 60;
      if (ageMin < 30) continue;
      if (!REVISION_POST.test(txt) || (!ticketIds(txt).length && !/#\d{6}\b/.test(txt))) continue;
      if ((m.reactions || []).some(r => CHECK_REACTION.test(r.name))) continue;       // somebody put a check mark: taken
      // only a check mark counts as picked up: a reply or a note on the ticket does not
      const tid = ticketIds(txt)[0];
      const ticketLine = tid ? " (ticket #" + tid + ")" : "";
      let link = ""; try { link = (await sl(env, env.SLACK_BOT_TOKEN, "chat.getPermalink", { channel: ch.id, message_ts: m.ts })).permalink || ""; } catch (e) { /* ignore */ }
      unpicked.push({ link, ageH: Math.round(ageMin / 60), line: ticketLine, ts: m.ts });
      if (unpicked.length >= 15) break;
    }
    if (!unpicked.length) continue;
    totalUnpicked += unpicked.length;
    // one reminder inside the thread of every unpicked post, so each one is seen where it lives
    const reminder = tag + " reminder from the last shift: this one has no check mark. Please check it. If it is already done, put a check mark on it. If it is not done, take it now and put the check mark when it is finished. If it is blocked, reply here and say what you are waiting on.";
    let sent = 0;
    if (live) {
      for (const u of unpicked) {
        try { await sl(env, env.SLACK_BOT_TOKEN, "chat.postMessage", { channel: ch.id, thread_ts: u.ts, text: reminder, unfurl_links: false }, true); sent++; await bump(env); }
        catch (e) { report.push(":x: Could not remind in #" + (ch.name || ch.id) + ": " + e.message); break; }
      }
      if (sent) posted.push(ch.name || ch.id);
    }
    report.push((live ? ":bell: Reminded " : ":bell: Would remind ") + (designer ? designer.name : "nobody") + " in the thread of each of " + unpicked.length + " unpicked revision post" + (unpicked.length === 1 ? "" : "s") + " in #" + (ch.name || ch.id) + ":\n" + unpicked.map(u => u.link).join("\n"));
  }

  if (report.length || force) {
    try {
      await sl(env, env.SLACK_BOT_TOKEN, "chat.postMessage", { channel: me, unfurl_links: false,
        text: "*Chichi mode, revision sweep (" + incoming.key + " shift starting):* " + (totalUnpicked ? totalUnpicked + " unpicked" : "nothing unpicked in " + (channels.length || "no") + " channel" + (channels.length === 1 ? "" : "s")) + (live ? "" : " (practice run, nothing was posted in the team channels)") + "\n" + (report.join("\n\n") || "All revision posts have a check mark or a reply.") }, true);
    } catch (e) { await env.KV.put("lastSlackError", new Date().toISOString() + " sweep dm: " + e.message, { expirationTtl: 7 * 86400 }); }
  }
  const summary = new Date().toISOString() + " | sweep " + (live ? "LIVE" : "DRY") + " | channels " + channels.map(c => c.name).join(",") + " | unpicked " + totalUnpicked + " | tagged " + (designer ? designer.name : "nobody");
  await env.KV.put("lastSweep", summary, { expirationTtl: 7 * 86400 });
  return summary;
}

export default {
  async scheduled(event, env, ctx) {
    SUB = 0;
    // one job per 2-minute tick, rotating, so each gets its own budget of outside calls (Cloudflare free plan: 50 per run)
    const tickNo = Math.floor(Date.now() / 120000) % 5;
    const err = n => e => env.KV.put("lastSlackError", new Date().toISOString() + " " + n + ": " + e.message, { expirationTtl: 7 * 86400 });
    if (tickNo === 0 || tickNo === 2) ctx.waitUntil(slackPass(env, false).catch(err("slack")));
    else if (tickNo === 1) ctx.waitUntil(askPass(env).catch(err("ask")));
    else if (tickNo === 3) ctx.waitUntil(pass(env).catch(err("tickets")));
    else ctx.waitUntil(sweepPass(env, false).catch(err("sweep")));
  },
  async fetch(req, env, ctx) {
    SUB = 0;
    const u = new URL(req.url);
    const text = s => new Response(s, { headers: { "content-type": "text/plain; charset=utf-8" } });
    if (u.pathname === "/slack/events" && req.method === "POST") {
      const body = await req.text();
      let payload = {}; try { payload = JSON.parse(body); } catch (e) { return new Response("bad request", { status: 400 }); }
      if (payload.type === "url_verification") return new Response(payload.challenge || "", { headers: { "content-type": "text/plain" } });     // Slack's setup check
      if (!(await verifySlack(req, env, body))) { ctx.waitUntil(env.KV.put("lastEventProblem", new Date().toISOString() + " Slack called the app but the signature check failed. Check that SLACK_SIGNING_SECRET is set and is the Signing Secret of this Slack app.", { expirationTtl: 7 * 86400 })); return new Response("bad signature", { status: 401 }); }
      if (req.headers.get("x-slack-retry-num")) return new Response("ok");                         // Slack retried because we were slow; we already have it
      ctx.waitUntil(env.KV.put("lastEvent", new Date().toISOString() + " " + ((payload.event && payload.event.type) || payload.type), { expirationTtl: 7 * 86400 }));
      ctx.waitUntil(handleSlackEvent(env, payload).catch(e => env.KV.put("lastSlackError", new Date().toISOString() + " event: " + e.message, { expirationTtl: 7 * 86400 })));
      return new Response("ok");
    }
    if (u.pathname === "/slack/interactive" && req.method === "POST") {
      const body = await req.text();
      if (!(await verifySlack(req, env, body))) return new Response("bad signature", { status: 401 });
      let p = {}; try { p = JSON.parse(new URLSearchParams(body).get("payload") || "{}"); } catch (e) { return new Response("bad request", { status: 400 }); }
      ctx.waitUntil(handleInteractive(env, p).catch(e => env.KV.put("lastSlackError", new Date().toISOString() + " button: " + e.message, { expirationTtl: 7 * 86400 })));
      return new Response("");
    }
    if (u.pathname === "/rules") return text((await getRules(env)).map((r, i) => (i + 1) + ". " + r).join("\n") || "No rulings saved yet.");
    if (u.pathname === "/run") return text(await pass(env));
    if (u.pathname === "/who") { const n = u.searchParams.get("name"); if (!n) return text("Add ?name=rio"); const id = await idForName(env, n); return text(id ? n + " is " + id + " (" + "<@" + id + ">)" : "I could not find " + n + " in Slack. Check the users:read scope."); }
    if (u.pathname === "/channels") return text("Channels the app watches:\n" + ((String(env.WATCH_CHANNELS || "").trim() ? String(env.WATCH_CHANNELS).split(",") : await botChannels(env)).join("\n") || "none (add the app to a channel with /invite)"));
    if (u.pathname === "/ask-run") { try { return text(await askPass(env, true)); } catch (e) { return text("Ask failed: " + e.message); } }
    if (u.pathname === "/chase") { try { return text(await chaseAll(env)); } catch (e) { return text("Chase failed: " + e.message); } }
    if (u.pathname === "/sweep-run") { try { return text(await sweepPass(env, true, u.searchParams.get("dry") === "1")); } catch (e) { return text("Sweep failed: " + e.message); } }
    if (u.pathname === "/slack-debug") {                                  // practice run: shows every message it found and why it acts or skips; posts nothing in team threads
      DBG = [];
      try {
        const dry = Object.assign({}, env, { SLACK_MODE: "dry" });
        const sum = await slackPass(dry, true, u.searchParams.get("chase") === "1");
        return text("Practice run (nothing was posted in team threads).\nTokens: SLACK_BOT_TOKEN " + (env.SLACK_BOT_TOKEN ? "yes" : "NO") + ", SLACK_USER_TOKEN " + (env.SLACK_USER_TOKEN ? "yes" : "NO") + ", SLACK_MODE " + (isLive(env.SLACK_MODE) ? "live" : "DRY (set it to live or delete it)") + ", NUDGE_MINUTES " + (env.NUDGE_MINUTES || "30 (default)") + "\nOutside calls used: " + SUB + " of 50\n\n" + sum + "\n\n" + (DBG.join("\n") || "(no messages found at all)") + "\n\nLast Slack error: " + ((await env.KV.get("lastSlackError")) || "none"));
      } catch (e) { return text("Debug run failed: " + e.message + "\n\n" + (DBG ? DBG.join("\n") : "")); }
      finally { DBG = null; }
    }
    if (u.pathname === "/slack-run") { try { return text(await slackPass(env, true)); } catch (e) { return text("Slack pass failed: " + e.message); } }
    if (u.pathname === "/slack-test") {
      const q = u.searchParams.get("q"); if (!q) return text("Add ?q=the+message+text");
      const c = await slackClassify(env, q, ""); const who = onShift(Date.now());
      return text("Kind: " + c.kind + "\nWhy: " + c.why + "\nAnswer: " + (c.answer || "(none)") + "\nOn shift now (would be tagged): " + (who.map(p => p.name).join(", ") || "nobody") + "\nTicket numbers found: " + (ticketIds(q).join(", ") || "none"));
    }
    if (u.pathname === "/test") {                                         // shows the reply it would write; posts nothing
      const id = u.searchParams.get("ticket");
      if (!id) return text("Add ?ticket=951234");
      const t = await getTicket(env, id);
      const r = await compose(env, t);
      return text("REPLY\n" + (r.reply ? r.reply + "\n\n" + SIGN : "(none)") + "\n\nNOTE FOR CHICHI\n" + (r.note || "(none)") + "\n\nNEEDS CHICHI: " + r.needs + (r.problems.length ? "\nRULES BROKEN: " + r.problems.join("; ") : ""));
    }
    if (u.pathname === "/status") {
      return text("Mode: " + (isLive(env.CHICHI_MODE) ? "LIVE (emails customers)" : "DRAFT ONLY (private notes)") +
        "\nLast run: " + ((await env.KV.get("lastRun")) || "none yet") + "\nLast error: " + ((await env.KV.get("lastError")) || "none") +
        "\nSlack mode: " + (isLive(env.SLACK_MODE) ? "LIVE (posts in team threads)" : "DRY (only DMs you)") + "\nLast Slack event (instant tags and DMs): " + ((await env.KV.get("lastEvent")) || "none yet, so Slack has not called the app. Check Event Subscriptions") + "\nLast Slack event problem: " + ((await env.KV.get("lastEventProblem")) || "none") + "\nTokens set: " + ["COMMSLAYER_TOKEN", "SLACK_BOT_TOKEN", "SLACK_USER_TOKEN", "SLACK_SIGNING_SECRET"].map(k => k + " " + (env[k] ? "yes" : "NO")).join(", ") + "\nLast Slack run: " + ((await env.KV.get("lastSlackRun")) || "none yet (it needs both SLACK_BOT_TOKEN and SLACK_USER_TOKEN)") + "\nFollow-ups posted in Slack today (Manila day): " + ((await env.KV.get("fu:" + new Date(Date.now() + PH_MS).toISOString().slice(0, 10))) || "0") + "\nLast revision sweep: " + ((await env.KV.get("lastSweep")) || "none yet (runs at 6 AM, 2 PM and 10 PM Manila, or open /sweep-run)") + "\nLast Slack error: " + ((await env.KV.get("lastSlackError")) || "none") + "\nAI calls today (Manila day): " + ((await env.KV.get("aic:" + new Date(Date.now() + PH_MS).toISOString().slice(0, 10))) || "0") + " of " + ((env.AI_DAILY_CAP === undefined || env.AI_DAILY_CAP === "") ? "60" : (Number(env.AI_DAILY_CAP) > 0 ? env.AI_DAILY_CAP : "unlimited")) + "\nRulings saved: " + (await getRules(env)).length + "\nApprove buttons: " + (String(env.APPROVALS || "yes").toLowerCase() === "no" ? "OFF" : "ON") + " (needs Interactivity set to /slack/interactive in the Slack app)");
    }
    return text("Chichi mode is running. Paths: /status, /test?ticket=951234, /run, /slack-run, /chase (follow up on everything now), /sweep-run (add ?dry=1 for a practice run), /slack-test?q=text, /ask-run, /who?name=rio, /channels, /slack/events (Slack calls this)");
  }
};
