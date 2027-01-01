// Private reminder relay: no routine names, health details or quest contents are accepted.
import { equalSecret, from64, sha, publicVapid, validateKeys, validEndpoint, sendPush } from "./crypto.mjs";
const MAX_DEVICES = 3, MAX_SLOTS = 20;
const json = (data, status, origin) => new Response(JSON.stringify(data), { status, headers: {
  "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff", Vary: "Origin", ...(origin ? { "Access-Control-Allow-Origin": origin } : {}),
} });
const fail = (message, status, origin) => json({ error: message }, status, origin);

const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export function validSchedule(schedules, timezone) {
  if (typeof timezone !== "string" || timezone.length > 80 || !/^[A-Za-z0-9_+/-]+$/.test(timezone)) throw new Error("Invalid timezone");
  try { new Intl.DateTimeFormat("en-US", { timeZone: timezone }); } catch { throw new Error("Invalid timezone"); }
  if (!Array.isArray(schedules) || schedules.length > MAX_SLOTS) throw new Error("Invalid reminders");
  const map = new Map();
  for (const s of schedules) {
    if (!s || Object.keys(s).some(k => !["minute", "weekdays"].includes(k)) || !Number.isInteger(s.minute) || s.minute < 0 || s.minute > 1439 ||
      !Array.isArray(s.weekdays) || !s.weekdays.length || s.weekdays.length > 7 ||
      s.weekdays.some(d => !Number.isInteger(d) || d < 0 || d > 6)) throw new Error("Invalid reminders");
    const days = map.get(s.minute) || new Set();
    s.weekdays.forEach(d => days.add(d));
    map.set(s.minute, days);
  }
  return [...map].sort(([a], [b]) => a-b).map(([minute, set]) => ({ minute, weekdays: [...set].sort() }));
}
export function dueSlot(device, epoch) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: device.timezone, year:"numeric", month:"2-digit",
    day:"2-digit", weekday:"short", hour:"2-digit", minute:"2-digit", hourCycle:"h23" }).formatToParts(new Date(epoch)).map(p => [p.type,p.value]));
  const minute = +parts.hour * 60 + +parts.minute, weekday = dayNames.indexOf(parts.weekday);
  const slot = parts.year + "-" + parts.month + "-" + parts.day + "T" + parts.hour + ":" + parts.minute;
  return JSON.parse(device.schedules).some(s => s.minute === minute && s.weekdays.includes(weekday)) ? slot : null;
}
const cfg = env => {
  if (typeof env.ENROLLMENT_CODE !== "string" || env.ENROLLMENT_CODE.length < 32 || !env.DB || !env.REQUEST_LIMITER ||
      !env.APP_ORIGIN || !env.VAPID_PRIVATE_JWK || !env.VAPID_SUBJECT) throw new Error("Server not configured");
  const jwk = JSON.parse(env.VAPID_PRIVATE_JWK);
  const publicKey = publicVapid(jwk);
  if (!/^https:\/\//.test(env.VAPID_SUBJECT) && !/^mailto:/.test(env.VAPID_SUBJECT)) throw new Error("Invalid subject");
  return { jwk, publicKey };
};
async function smallJson(request) {
  if (!request.headers.get("content-type")?.startsWith("application/json") || !request.body) throw new Error("JSON required");
  const reader = request.body.getReader();
  const chunks = []; let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > 8192) { await reader.cancel(); throw new Error("Request too large"); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const all = new Uint8Array(size); let offset = 0;
  chunks.forEach(chunk => { all.set(chunk, offset); offset += chunk.byteLength; });
  return JSON.parse(new TextDecoder().decode(all));
}
async function deviceHash(request) {
  const header = request.headers.get("authorization") || "", token = header.startsWith("Bearer ") ? header.slice(7) : "";
  try { from64(token, 32); } catch { return null; }
  return sha(token);
}
const find = (env, hash) => env.DB.prepare("SELECT * FROM devices WHERE device_hash = ?").bind(hash).first();
const drop = (env, hash) => env.DB.prepare("DELETE FROM devices WHERE device_hash = ?").bind(hash).run();
const state = async (device) => ({ active: !!device, scheduleCount: device ? JSON.parse(device.schedules).length : 0,
  endpointHash: device ? await sha(device.endpoint) : null, lastTestAcceptedAt: device?.last_test || null,
  testDueAt: device?.test_due_at || null });
export async function handler(request, env) {
  const origin = request.headers.get("origin");
  if (origin !== env.APP_ORIGIN) return fail("Origin not allowed", 403);
  const path = new URL(request.url).pathname;
  if (!["/health", "/register", "/schedule", "/status", "/test", "/disable"].includes(path)) return fail("Not found",404,origin);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: {
    "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods":"GET, POST, OPTIONS",
    "Access-Control-Allow-Headers":"authorization, content-type","Access-Control-Max-Age":"600",Vary:"Origin",
  }});
  const method = ["/health","/status"].includes(path) ? "GET" : "POST";
  if (request.method !== method) return fail("Method not allowed",405,origin);
  try {
    const { jwk, publicKey } = cfg(env);
    // Location-scoped, platform-enforced limit before DB or cryptographic work.
    const ip = request.headers.get("CF-Connecting-IP") || "unidentified";
    const rate = await env.REQUEST_LIMITER.limit({ key: ip });
    if (!rate.success) return fail("Try again later",429,origin);
    if (path === "/health") {
      await env.DB.prepare("SELECT 1 FROM devices LIMIT 1").all();
      return json({ ready:true, version:1, publicKey },200,origin);
    }
    const hash = await deviceHash(request);
    if (!hash) return fail("Device authorization required",401,origin);
    if (path === "/register") {
      let body, schedules;
      try {
        body = await smallJson(request);
        if (!body || Object.keys(body).some(k => !["code","subscription","schedules","timezone"].includes(k)) ||
          Object.keys(body.subscription || {}).some(k => !["endpoint","keys"].includes(k)) ||
          Object.keys(body.subscription?.keys || {}).some(k => !["p256dh","auth"].includes(k))) throw new Error("Unexpected data");
        schedules = validSchedule(body.schedules, body.timezone);
        if (!validEndpoint(body.subscription?.endpoint)) throw new Error("Invalid endpoint");
        if (typeof body.code !== "string" || body.code.length > 128) throw new Error("Invalid code");
      } catch { return fail("Invalid setup data",400,origin); }
      if (!await equalSecret(body.code,env.ENROLLMENT_CODE)) return fail("Invalid setup code",401,origin);
      try { await validateKeys(body.subscription.keys); } catch { return fail("Invalid subscription keys",400,origin); }
      const {endpoint,keys:{p256dh,auth}} = body.subscription;
      // Atomic maximum device cap and unique endpoint. Existing device may rotate its own endpoint;
      // no one may overwrite another device's row or obtain any subscription detail.
      const existing = await find(env,hash);
      if (existing) {
        const result = await env.DB.prepare("UPDATE OR IGNORE devices SET endpoint=?,p256dh=?,auth=?,timezone=?,schedules=?,updated_at=? WHERE device_hash=?")
          .bind(endpoint,p256dh,auth,body.timezone,JSON.stringify(schedules),Date.now(),hash).run();
        if (!result.meta.changes) return fail("Device already enrolled elsewhere",409,origin);
      } else {
        const result = await env.DB.prepare("INSERT OR IGNORE INTO devices(device_hash,endpoint,p256dh,auth,timezone,schedules,updated_at) SELECT ?,?,?,?,?,?,? WHERE (SELECT count(*) FROM devices) < ?")
          .bind(hash,endpoint,p256dh,auth,body.timezone,JSON.stringify(schedules),Date.now(),MAX_DEVICES).run();
        if (!result.meta.changes) return fail("Setup unavailable; remove an existing device if necessary",409,origin);
      }
      return json(await state(await find(env,hash)),200,origin);
    }
    const device = await find(env,hash);
    if (!device) return fail("Device not enrolled",404,origin);
    if (path === "/status") return json(await state(device),200,origin);
    if (path === "/disable") {
      await drop(env,hash);
      return json({ active:false },200,origin);
    }
    if (path === "/schedule") {
      let body,schedules;
      try {
        body = await smallJson(request);
        if (!body || Object.keys(body).some(k=>!["schedules","timezone"].includes(k))) throw new Error("Unexpected data");
        schedules = validSchedule(body.schedules,body.timezone);
      } catch { return fail("Invalid reminders",400,origin); }
      await env.DB.prepare("UPDATE devices SET schedules=?,timezone=?,updated_at=? WHERE device_hash=?")
        .bind(JSON.stringify(schedules),body.timezone,Date.now(),hash).run();
      return json(await state(await find(env,hash)),200,origin);
    }
    if (path === "/test") {
      const now = Date.now(), due = now + 45000;
      // The test is sent by the Cron (not by this open page), after the user
      // has time to close their app. Atomic cooldown and pending test limit.
      const claimed = await env.DB.prepare("UPDATE devices SET last_attempt=?,test_due_at=? WHERE device_hash=? AND last_attempt<? AND test_due_at=0")
        .bind(now,due,hash,now-60000).run();
      if (!claimed.meta.changes) return fail("A test is already pending or was requested recently",429,origin);
      return json({ scheduled:true, earliestAt:due },200,origin);
    }
  } catch { return fail("Reminder server unavailable",503,origin); }
  return fail("Not found",404,origin);
}
export async function tick(env, scheduledTime, send = sendPush) {
  const { jwk } = cfg(env);
  const now = Date.now();
  if (Math.abs(now - scheduledTime) > 5*60*1000) return; // stale invocations do not create surprise alerts.
  const devices = (await env.DB.prepare("SELECT * FROM devices LIMIT 3").all()).results;
  for (const device of devices) {
    try {
      // Process deferred tests even if there is no normal reminder due.
      if (device.test_due_at > 0 && device.test_due_at <= now) {
        const testClaim = await env.DB.prepare("UPDATE devices SET test_due_at=0 WHERE device_hash=? AND test_due_at=?")
          .bind(device.device_hash,device.test_due_at).run();
        if (testClaim.meta.changes && now - device.test_due_at < 5*60*1000) {
          let code = 0;
          try { code = await send(device,jwk,env.VAPID_SUBJECT,"test"); } catch {}
          if (code === 404 || code === 410) { await drop(env,device.device_hash); continue; }
          if (code >= 200 && code < 300) await env.DB.prepare("UPDATE devices SET last_test=? WHERE device_hash=?").bind(now,device.device_hash).run();
        }
      }
      const slot = dueSlot(device,scheduledTime);
      if (!slot) continue;
      // Claim once before sending; avoids duplication on scheduler retries.
      // Local date+minute dedupes the repeated hour during a clock change.
      const claim = await env.DB.prepare("UPDATE devices SET last_slot=? WHERE device_hash=? AND (last_slot IS NULL OR last_slot<?)")
        .bind(slot,device.device_hash,slot).run();
      if (!claim.meta.changes) continue;
      const code = await send(device,jwk,env.VAPID_SUBJECT,"reminder");
      if (code === 404 || code === 410) await drop(env,device.device_hash);
    } catch { /* One invalid/expired device must not affect the others; never log keys or endpoint. */ }
  }
}
export default {
  fetch: handler,
  scheduled: (event, env, ctx) => ctx.waitUntil(tick(env,event.scheduledTime)),
};
