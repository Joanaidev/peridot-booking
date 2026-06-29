// Peridot Images booking · all server logic in one Vercel function.
// Routes by ?op= : slots | hold | admin | cron
// Secrets live in Vercel environment variables, never in the browser.

const URL = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_KEY;
const RESEND = process.env.RESEND_API_KEY;
const FROM = process.env.FROM_EMAIL || 'Peridot Images <onboarding@resend.dev>';
const REPLY_TO = process.env.REPLY_TO || process.env.OWNER_EMAIL;
const OWNER = process.env.OWNER_EMAIL;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN;
const CRON_SECRET = process.env.CRON_SECRET;
const TZ = 'America/Toronto';
const HOLD_MS = 8 * 60 * 60 * 1000; // 8 hour soft hold

// New Supabase secret keys (sb_secret_...) authenticate via the apikey header only.
// Legacy service_role keys are JWTs (start with "ey") and also use a Bearer header.
const sbHeaders = {
  apikey: KEY,
  'Content-Type': 'application/json',
};
if (KEY && KEY.startsWith('ey')) sbHeaders.Authorization = `Bearer ${KEY}`;

async function sbGet(path) {
  const r = await fetch(`${URL}/rest/v1/${path}`, { headers: sbHeaders });
  if (!r.ok) throw new Error('sb get ' + r.status + ' ' + (await r.text()));
  return r.json();
}
async function sbPatch(path, body) {
  const r = await fetch(`${URL}/rest/v1/${path}`, {
    method: 'PATCH',
    headers: { ...sbHeaders, Prefer: 'return=representation' },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error('sb patch ' + r.status + ' ' + (await r.text()));
  return r.json();
}
async function sbInsert(rows) {
  const r = await fetch(`${URL}/rest/v1/slots`, {
    method: 'POST',
    headers: { ...sbHeaders, Prefer: 'return=representation' },
    body: JSON.stringify(rows),
  });
  if (!r.ok) throw new Error('sb insert ' + r.status + ' ' + (await r.text()));
  return r.json();
}

async function sendEmail(to, subject, text) {
  if (!RESEND) { console.log('no RESEND_API_KEY, skipped:', subject); return; }
  try {
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${RESEND}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to, reply_to: REPLY_TO, subject, text }),
    });
  } catch (e) { console.error('email failed', e); }
}

const fmtDay = (iso) =>
  new Date(iso).toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', timeZone: TZ });
const fmtTime = (iso) =>
  new Date(iso).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit', timeZone: TZ }).toLowerCase();

// Reopen any holds whose 8 hours have passed, and let the client know.
async function sweepExpired() {
  const nowISO = new Date().toISOString();
  let expired = [];
  try {
    expired = await sbGet(`slots?status=eq.held&held_until=lt.${nowISO}&select=*`);
  } catch (e) { return 0; }
  for (const s of expired) {
    await sendEmail(
      s.client_email,
      'your held time has reopened',
      `hi ${s.client_name}, the hold on your ${s.label} for ${fmtDay(s.starts_at)} at ${fmtTime(s.starts_at)} has expired and the time is open again. if you still want it, just hold it again on the booking page. peridot images`
    );
    await sbPatch(`slots?id=eq.${s.id}`, {
      status: 'open', client_name: null, client_email: null, client_phone: null, held_until: null,
    });
  }
  return expired.length;
}

// Send the two-days-before reminder for confirmed sessions.
async function sendReminders() {
  const now = Date.now();
  const nowISO = new Date(now).toISOString();
  const soonISO = new Date(now + 2 * 24 * 3600 * 1000).toISOString();
  let due = [];
  try {
    due = await sbGet(
      `slots?status=eq.booked&reminder_sent=eq.false&starts_at=gte.${nowISO}&starts_at=lte.${soonISO}&select=*`
    );
  } catch (e) { return 0; }
  for (const s of due) {
    await sendEmail(
      s.client_email,
      'see you soon',
      `hi ${s.client_name}, a gentle reminder your ${s.label} is coming up on ${fmtDay(s.starts_at)} at ${fmtTime(s.starts_at)}. your balance is due 48 hours before. cant wait. peridot images`
    );
    await sbPatch(`slots?id=eq.${s.id}`, { reminder_sent: true });
  }
  return due.length;
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-admin-token');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const q = req.query || {};
  const body = req.body || {};
  const op = q.op || body.op;

  try {
    // ---------- CRON: reopen expired holds + send reminders ----------
    if (op === 'cron') {
      const auth = req.headers.authorization || '';
      const ok = auth === `Bearer ${CRON_SECRET}` || q.secret === CRON_SECRET;
      if (!ok) return res.status(401).json({ error: 'unauthorized' });
      const reopened = await sweepExpired();
      const reminded = await sendReminders();
      return res.status(200).json({ ok: true, reopened, reminded });
    }

    // ---------- LIST SLOTS ----------
    if (op === 'slots') {
      await sweepExpired(); // lazy cleanup: holds reopen on any page view, no frequent cron needed
      const adminTok = q.admin || req.headers['x-admin-token'];
      if (adminTok) {
        if (adminTok !== ADMIN_TOKEN) return res.status(401).json({ error: 'unauthorized' });
        return res.status(200).json(await sbGet(`slots?select=*&order=starts_at.asc`));
      }
      if (q.key) {
        return res.status(200).json(
          await sbGet(`slots?status=eq.open&visibility=eq.private&share_key=eq.${encodeURIComponent(q.key)}&select=*&order=starts_at.asc`)
        );
      }
      return res.status(200).json(
        await sbGet(`slots?status=eq.open&visibility=eq.public&select=*&order=starts_at.asc`)
      );
    }

    // ---------- HOLD (client picks a time) ----------
    if (op === 'hold') {
      const { id, name, email, phone } = body;
      if (!id || !name || !email) return res.status(400).json({ error: 'missing fields' });
      const held_until = new Date(Date.now() + HOLD_MS).toISOString();
      // Atomic: only succeeds if the slot is still open. If two people race, one gets 409.
      const updated = await sbPatch(`slots?id=eq.${id}&status=eq.open`, {
        status: 'held', held_until, client_name: name, client_email: email, client_phone: phone || null,
      });
      if (!updated.length) return res.status(409).json({ error: 'taken' });
      const s = updated[0];
      await sendEmail(
        email,
        'your time is held',
        `hi ${name}, your ${s.label} on ${fmtDay(s.starts_at)} at ${fmtTime(s.starts_at)} is held just for you. to secure it, a fifty percent retainer is due within 8 hours. once it is received your date is locked in. if it is not secured in time the slot quietly reopens. just reply here with any questions. peridot images`
      );
      await sendEmail(
        OWNER,
        `new hold · ${name} · ${s.label}`,
        `${name} just held ${s.label} on ${fmtDay(s.starts_at)} at ${fmtTime(s.starts_at)}.\n\nemail: ${email}\nphone: ${phone || 'not given'}\n\nthe 8 hour window has started. approve it in your studio panel once the retainer lands, or it will reopen on its own.`
      );
      return res.status(200).json({ ok: true, held_until, slot: s });
    }

    // ---------- ADMIN ACTIONS (you) ----------
    if (op === 'admin') {
      const token = body.token || req.headers['x-admin-token'];
      if (token !== ADMIN_TOKEN) return res.status(401).json({ error: 'unauthorized' });
      const { action, id } = body;

      if (action === 'add') {
        const { label, starts_at, visibility, share_key } = body;
        if (!label || !starts_at) return res.status(400).json({ error: 'missing label or time' });
        const row = await sbInsert([{
          label, starts_at,
          visibility: visibility || 'public',
          share_key: visibility === 'private' ? (share_key || null) : null,
          status: 'open',
        }]);
        return res.status(200).json({ ok: true, slot: row[0] });
      }
      if (action === 'approve') {
        const upd = await sbPatch(`slots?id=eq.${id}`, { status: 'booked', held_until: null });
        const s = upd[0];
        if (s && s.client_email) {
          await sendEmail(
            s.client_email,
            'youre booked',
            `hi ${s.client_name}, your ${s.label} on ${fmtDay(s.starts_at)} at ${fmtTime(s.starts_at)} is confirmed. your balance is due 48 hours before the session. i will be in touch with everything you need before the day. peridot images`
          );
          await sendEmail(
            OWNER,
            `booked · ${s.client_name} · ${fmtDay(s.starts_at)}`,
            `confirmed ${s.client_name} for ${s.label} on ${fmtDay(s.starts_at)} at ${fmtTime(s.starts_at)}.`
          );
        }
        return res.status(200).json({ ok: true });
      }
      if (action === 'release' || action === 'cancel') {
        await sbPatch(`slots?id=eq.${id}`, {
          status: 'open', client_name: null, client_email: null, client_phone: null, held_until: null, reminder_sent: false,
        });
        return res.status(200).json({ ok: true });
      }
      if (action === 'extend') {
        const held_until = new Date(Date.now() + HOLD_MS).toISOString();
        await sbPatch(`slots?id=eq.${id}`, { held_until });
        return res.status(200).json({ ok: true, held_until });
      }
      if (action === 'block') {
        await sbPatch(`slots?id=eq.${id}`, {
          status: 'blocked', client_name: null, client_email: null, client_phone: null, held_until: null,
        });
        return res.status(200).json({ ok: true });
      }
      if (action === 'unblock') {
        await sbPatch(`slots?id=eq.${id}`, { status: 'open' });
        return res.status(200).json({ ok: true });
      }
      if (action === 'remove') {
        await fetch(`${URL}/rest/v1/slots?id=eq.${id}`, { method: 'DELETE', headers: sbHeaders });
        return res.status(200).json({ ok: true });
      }
      return res.status(400).json({ error: 'unknown action' });
    }

    return res.status(400).json({ error: 'unknown op' });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: String(e.message || e) });
  }
};
