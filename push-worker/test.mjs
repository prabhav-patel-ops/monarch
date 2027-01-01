import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";
import { b64,from64,encryptPush,vapid,publicVapid,validEndpoint,validateKeys,sendPush } from "./crypto.mjs";
import { handler, validSchedule, dueSlot, tick } from "./worker.mjs";

// RFC 8291 §5 / Appendix A, public standard test vector. These are test keys,
// not real application credentials or user data.
const publicPoint = "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8";
const raw = from64(publicPoint,65);
const pair = {
  publicKey: await crypto.subtle.importKey("raw",raw,{name:"ECDH",namedCurve:"P-256"},true,[]),
  privateKey: await crypto.subtle.importKey("jwk",{kty:"EC",crv:"P-256",x:b64(raw.slice(1,33)),y:b64(raw.slice(33)),d:"yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"}, {name:"ECDH",namedCurve:"P-256"},false,["deriveBits"]),
};
const keys = { p256dh:"BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth:"BTBZMqHH6r4Tts7J_aSIgg" };
const encrypted = await encryptPush(keys,"When I grow up, I want to be a watermelon",{pair,salt:from64("DGv6ra1nlYgDCS1FRnbzlw",16)});
assert.equal(b64(encrypted),"DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
const ec = await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
const jwk = await crypto.subtle.exportKey("jwk",ec.privateKey);
const auth = await vapid(jwk,"https://web.push.apple.com/synthetic","https://example.com/");
const m = auth.match(/^vapid t=(.*), k=(.*)$/);
assert.equal(m[2],publicVapid(jwk));
const [h,p,s] = m[1].split(".");
assert.equal(JSON.parse(new TextDecoder().decode(from64(p))).aud,"https://web.push.apple.com");
assert.equal(await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},ec.publicKey,from64(s),new TextEncoder().encode(h+"."+p)),true);
for (const url of ["https://web.push.apple.com.example.com/x","https://127.0.0.1/x","https://user@web.push.apple.com/x","http://web.push.apple.com/x","https://web.push.apple.com:444/x","https://web.push.apple.com/x#y","https://push.apple.com/x","https://evil.example/x"]) assert.equal(validEndpoint(url),false,url);
assert.equal(validEndpoint("https://web.push.apple.com/x"),true);
await validateKeys(keys);
await assert.rejects(validateKeys({...keys, auth:"AAAA"}));
let transportCalls=0;
assert.equal(await sendPush({endpoint:"https://web.push.apple.com/synthetic",...keys},jwk,"https://example.com/","test",async (url, options)=>{
  transportCalls++;
  assert.equal(url,"https://web.push.apple.com/synthetic");
  assert.equal(options.redirect,"manual");
  assert.equal(options.headers["Content-Encoding"],"aes128gcm");
  assert.ok(options.body.length>86);
  return {status:201};
}),201);
await assert.rejects(sendPush({endpoint:"https://evil.example/x",...keys},jwk,"https://example.com/","test",async ()=>{transportCalls++;}));
assert.equal(transportCalls,1);

assert.deepEqual(validSchedule([{minute:270,weekdays:[1,2]},{minute:270,weekdays:[0,1]}],"Asia/Kolkata"),[{minute:270,weekdays:[0,1,2]}]);
assert.throws(()=>validSchedule([{minute:1,weekdays:[0],title:"Private"}],"UTC"));
assert.throws(()=>validSchedule([{minute:1440,weekdays:[0]}],"UTC"));
assert.throws(()=>validSchedule([],"not/a/timezone"));
assert.equal(dueSlot({ timezone:"Asia/Kolkata",schedules:JSON.stringify([{minute:300,weekdays:[6]}]) },Date.parse("2027-01-01T23:30:00Z")),"2027-01-02T05:00");
assert.equal(dueSlot({ timezone:"Asia/Kolkata",schedules:JSON.stringify([{minute:300,weekdays:[5]}]) },Date.parse("2027-01-01T23:30:00Z")),null);

// Exercise real SQL in isolated in-memory SQLite with D1 contract adapter.
const db = new DatabaseSync(":memory:");
db.exec(await readFile(new URL("./schema.sql",import.meta.url),"utf8"));
const DB = { prepare(sql) {
  const stmt = db.prepare(sql);
  const bind = (...args)=>({
    async first(){return stmt.get(...args)||null;},
    async all(){return {results:stmt.all(...args)};},
    async run(){return {meta:{changes:stmt.run(...args).changes}};},
  });
  return {...bind(), bind};
}};
const env = { DB, APP_ORIGIN:"https://test.example", VAPID_SUBJECT:"https://example.com/", ENROLLMENT_CODE:b64(crypto.getRandomValues(new Uint8Array(32))), VAPID_PRIVATE_JWK:JSON.stringify(jwk), REQUEST_LIMITER:{limit:async()=>({success:true})}};
const token=b64(crypto.getRandomValues(new Uint8Array(32))), other=b64(crypto.getRandomValues(new Uint8Array(32)));
const call = (path,{method="GET",body,auth=token,origin=env.APP_ORIGIN}={}) => handler(new Request("https://relay.example"+path,{method,headers:{origin,authorization:"Bearer "+auth,"content-type":"application/json"},body:body===undefined?undefined:JSON.stringify(body)}),env);
assert.equal((await call("/health",{origin:"https://evil.example"})).status,403);
assert.equal((await call("/health")).status,200);
assert.equal((await call("/status")).status,404);
const base = {code:env.ENROLLMENT_CODE,subscription:{endpoint:"https://web.push.apple.com/synthetic",keys},timezone:"UTC",schedules:[]};
assert.equal((await call("/register",{method:"POST",body:{...base,code:"wrong"}})).status,401);
assert.equal((await call("/register",{method:"POST",body:{...base,subscription:{...base.subscription,endpoint:"https://localhost/x"}}})).status,400);
assert.equal((await call("/register",{method:"POST",body:{...base,health:"private"}})).status,400);
assert.equal((await call("/register",{method:"POST",body:base})).status,200);
assert.equal((await call("/register",{method:"POST",body:base,auth:other})).status,409);
const status=await (await call("/status")).json();
assert.equal(status.active,true); assert.equal(status.scheduleCount,0);
assert.ok(status.endpointHash); assert.equal(status.endpoint,undefined); assert.equal(status.auth,undefined);
const now = new Date(), minute=now.getUTCHours()*60+now.getUTCMinutes();
assert.equal((await call("/schedule",{method:"POST",body:{timezone:"UTC",schedules:[{minute,weekdays:[now.getUTCDay()],detail:"private"}]}})).status,400);
assert.equal((await call("/schedule",{method:"POST",body:{timezone:"UTC",schedules:[{minute,weekdays:[now.getUTCDay()]}]}})).status,200);
let sends=0; await tick(env,now.getTime(),async (_dev,_key,_subject,kind)=>{assert.equal(kind,"reminder");sends++;return 201;});
await tick(env,now.getTime(),async()=>{sends++;return 201;});
assert.equal(sends,1,"one cron slot must not be sent twice");
const realFetch=globalThis.fetch; let testsSent=0;
try {
  globalThis.fetch=async()=>{throw new Error("test must not send from an open page");};
  const response=await call("/test",{method:"POST",body:{}});
  assert.equal(response.status,200);
  assert.equal((await response.json()).scheduled,true);
  assert.equal((await call("/test",{method:"POST",body:{}})).status,429);
  assert.equal((await (await call("/status")).json()).lastTestAcceptedAt,null);
  // Simulate reaching the due time, not actual network or sleep.
  db.prepare("UPDATE devices SET test_due_at=?").run(Date.now()-1);
  await tick(env,Date.now(),async (_device,_key,_sub,kind)=>{assert.equal(kind,"test");testsSent++;return 201;});
  await tick(env,Date.now(),async()=>{testsSent++;return 201;});
  assert.equal(testsSent,1);
  assert.ok((await (await call("/status")).json()).lastTestAcceptedAt>0);
} finally { globalThis.fetch=realFetch; }
env.REQUEST_LIMITER.limit=async()=>({success:false});
assert.equal((await call("/status")).status,429);
env.REQUEST_LIMITER.limit=async()=>({success:true});
assert.equal((await call("/disable",{method:"POST"})).status,200);
assert.equal((await call("/status")).status,404);
assert.equal(db.prepare("SELECT count(*) AS n FROM devices").get().n,0);
db.close();
console.log("Web Push RFC vector, VAPID signature, endpoint validation, scheduling, real SQL enrollment, privacy, cooldown/dedup and disable tests passed.");
