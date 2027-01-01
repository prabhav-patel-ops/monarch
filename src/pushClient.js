import { useCallback,useEffect,useRef,useState } from "react";
import { isIOS,isStandalone,notificationState } from "./platform.js";
import { PUSH_SERVICE_URL } from "./pushConfig.js";

// The only credential on the device is its own random bearer token, intentionally
// outside Monarch's backup/export. The reusable enrollment code is never stored.
const TOKEN_KEY = "monarch.push.device.v1";
const DEADLINES_KEY = "monarch.push.deadlines.v1";
const configured = String(import.meta.env?.VITE_MONARCH_PUSH_URL || PUSH_SERVICE_URL || "").replace(/\/+$/, "");
let apiOrigin = "";
try {
  const u = new URL(configured);
  if (u.protocol === "https:" && !u.username && !u.password && !u.port && !u.search && !u.hash && u.pathname === "/") apiOrigin = u.origin;
} catch {}
const allDays = [0,1,2,3,4,5,6];
export const deadlineReminders = [
  {id:"daily_plan_prompt",title:"Plan today's quests",body:"Complete morning planning before the deadline.",time:"04:45",mins:5,on:true,weekdays:allDays},
  {id:"daily_progress_prompt",title:"Record actual quest progress",body:"Record honest completion before the deadline.",time:"21:45",mins:5,on:true,weekdays:allDays},
];
const tokenRead = () => { try { return localStorage.getItem(TOKEN_KEY) || ""; } catch { return ""; } };
const tokenWrite = value => { if (value) localStorage.setItem(TOKEN_KEY,value); else localStorage.removeItem(TOKEN_KEY); };
const encode = a => btoa(String.fromCharCode(...a)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const decode = s => Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")+"=".repeat((4-s.length%4)%4)),x=>x.charCodeAt(0));
const hash = async value => encode(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))));
export function pushSchedules(reminders, deadlines = false) {
  const merged = new Map();
  for (const r of [...(reminders || []), ...(deadlines ? deadlineReminders : [])]) {
    if (!r?.on || !/^([01]\d|2[0-3]):[0-5]\d$/.test(r.time || "")) continue;
    // Unsupported custom recurrence stays calendar-only. The relay accepts only
    // generic weekly or daily clock slots, never title, description or routine ID.
    if (r.rrule && !/^FREQ=DAILY$/.test(r.rrule)) continue;
    const [h,m] = r.time.split(":").map(Number), minute=h*60+m;
    const days=Array.isArray(r.weekdays)&&r.weekdays.length?r.weekdays.filter(d=>Number.isInteger(d)&&d>=0&&d<7):allDays;
    if (!days.length) continue;
    const set = merged.get(minute)||new Set();
    days.forEach(d=>set.add(d)); merged.set(minute,set);
  }
  const schedules=[...merged].sort(([a],[b])=>a-b).map(([minute,set])=>({minute,weekdays:[...set].sort()}));
  if (schedules.length>20) throw new Error("At most twenty distinct reminder times can be pushed.");
  return schedules;
}
const timezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const allowed = () => typeof window!=="undefined" && window.isSecureContext && "serviceWorker" in navigator &&
  "PushManager" in window && "Notification" in window && (!isIOS() || isStandalone());
async function request(path,{token,body,method=body===undefined?"GET":"POST"}={}) {
  if (!apiOrigin) throw new Error("Background reminder service is not configured.");
  const controller = new AbortController(); const timeout = setTimeout(()=>controller.abort(),12000);
  let response;
  try { response=await fetch(apiOrigin+path,{method,cache:"no-store",credentials:"omit",redirect:"error",signal:controller.signal,
    headers:{...(token?{Authorization:"Bearer "+token}:{}),...(body===undefined?{}:{"Content-Type":"application/json"})},
    ...(body===undefined?{}:{body:JSON.stringify(body)}),
  }); } finally { clearTimeout(timeout); }
  const data=await response.json().catch(()=>({}));
  if(!response.ok){const error=new Error(data.error||"Reminder service unavailable");error.status=response.status;throw error;}
  return data;
}
function receipt() {
  return new Promise(resolve=>{
    if(typeof indexedDB==="undefined") return resolve(0);
    const req=indexedDB.open("monarch-push-receipts.v1",1);
    req.onupgradeneeded=()=>req.result.createObjectStore("receipts");
    req.onerror=()=>resolve(0);
    req.onsuccess=()=>{
      const db=req.result, tx=db.transaction("receipts","readonly"), get=tx.objectStore("receipts").get("lastTest");
      get.onsuccess=()=>resolve(Number(get.result)||0);
      get.onerror=()=>resolve(0); tx.oncomplete=tx.onabort=()=>db.close();
    };
  });
}
function readDeadlines() {
  try { return localStorage.getItem(DEADLINES_KEY)!=="off"; } catch { return true; }
}
const initial={active:false,verified:false,available:false,status:"Checking"};
export function useBackgroundPush(reminders, canSync = true) {
  const [status,setStatus]=useState(initial),[deadlines,setDeadlinesState]=useState(readDeadlines);
  const [busy,setBusy]=useState(false);
  const context=useRef(null),lastSync=useRef(""),generation=useRef(0), latest=useRef(""), pending=useRef(Promise.resolve());
  let scheduleJson="", scheduleError="";
  try { if (canSync) scheduleJson=JSON.stringify({timezone:timezone(),schedules:pushSchedules(reminders,deadlines)}); }
  catch(error){scheduleError=error.message;}
  latest.current=scheduleJson;
  const setDeadlines=value=>{
    try{localStorage.setItem(DEADLINES_KEY,value?"on":"off");}catch{}
    setDeadlinesState(value);
  };
  const runRefresh=useCallback(async ()=>{
    const run=++generation.current;
    const update=(value)=>{if(run===generation.current)setStatus(value);};
    if(!apiOrigin){context.current=null;return update({...initial,status:"No — server setup pending"});}
    if(!allowed()){context.current=null;return update({...initial,status:"No — installed app required"});}
    try{
      const reg=await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(new Error("Service worker unavailable; reload app")),8000))]);
      const healthy=await request("/health");
      if(!healthy.ready||typeof healthy.publicKey!=="string"||decode(healthy.publicKey).length!==65)throw new Error("Invalid push configuration");
      const sub=await reg.pushManager.getSubscription();
      context.current={reg,key:decode(healthy.publicKey),sub};
      const token=tokenRead();
      if(notificationState()!=="granted"||!sub||!token){
        lastSync.current="";
        return update({...initial,available:true,status:notificationState()==="denied"?"No — iOS permission denied":"No — not enrolled"});
      }
      let server=await request("/status",{token});
      if(!server.active||await hash(sub.endpoint)!==server.endpointHash)throw new Error("This device needs enrollment again");
      if(latest.current && latest.current!==lastSync.current){
        const desired=latest.current;
        server=await request("/schedule",{token,body:JSON.parse(desired)});
        lastSync.current=desired;
      }
      const tested=await receipt();
      const verified=!!server.lastTestAcceptedAt&&tested>=server.lastTestAcceptedAt-10000;
      update({active:true,verified,available:true,status:server.testDueAt?"Test scheduled — close app":verified?"Yes — test received":"Connected — test required",scheduleCount:server.scheduleCount});
    }catch(error){
      const setup=context.current!==null;
      update({...initial,available:setup,status:error.status===404?"No — enroll again":"No — "+error.message});
    }
  },[]);
  const refresh=useCallback(()=>{
    // Serialize schedule updates so a slow old request cannot overwrite a newer edit.
    const next=pending.current.catch(()=>{}).then(runRefresh);
    pending.current=next;
    return next;
  },[runRefresh]);
  useEffect(()=>{
    void refresh();
    const focus=()=>{if(document.visibilityState==="visible")void refresh();};
    const message=e=>{if(e.data?.type==="MONARCH_PUSH_RECEIVED")void refresh();};
    document.addEventListener("visibilitychange",focus);
    navigator.serviceWorker?.addEventListener("message",message);
    return ()=>{generation.current++;document.removeEventListener("visibilitychange",focus);navigator.serviceWorker?.removeEventListener("message",message);};
  },[refresh]);
  // Also works when a reminder is edited outside the Reminders tab. Do not
  // make remote calls before a device has explicitly opted in.
  useEffect(()=>{
    if(!apiOrigin||!tokenRead()||!scheduleJson||scheduleJson===lastSync.current) return;
    const timer=setTimeout(()=>{void refresh();},500);
    return ()=>clearTimeout(timer);
  },[scheduleJson,refresh]);
  const enroll=async code=>{
    const ctx=context.current;
    if(!ctx||!scheduleJson||!code||busy) return;
    setBusy(true);
    try{
      // No await between the user's button press and subscribe: iOS requires
      // user activation on the installed Home Screen app.
      const sub=ctx.sub || await ctx.reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:ctx.key});
      if(notificationState()!=="granted")throw new Error("Allow iOS notifications first");
      if(sub.options?.applicationServerKey&&encode(new Uint8Array(sub.options.applicationServerKey))!==encode(ctx.key))
        throw new Error("The server key changed. Disable the old subscription and enroll again.");
      let token=tokenRead();
      if(!token){token=encode(crypto.getRandomValues(new Uint8Array(32)));tokenWrite(token);}
      const data=sub.toJSON();
      await request("/register",{token,body:{code,subscription:{endpoint:sub.endpoint,keys:{p256dh:data.keys.p256dh,auth:data.keys.auth}},...JSON.parse(scheduleJson)}});
      lastSync.current=scheduleJson;
      await refresh();
    } catch(error){setStatus({...initial,available:true,status:"No — "+error.message});}
    finally{setBusy(false);}
  };
  const test=async ()=>{
    if(busy||!status.active)return;
    setBusy(true);
    try{
      const result=await request("/test",{token:tokenRead(),body:{}});
      if(!result.scheduled)throw new Error("Test was not scheduled");
      // The server cron sends the test after at least 45 seconds. The device
      // can be closed during that interval. A worker receipt is required.
      setStatus(s=>({...s,status:"Test scheduled — close app now"}));
      setTimeout(()=>{void refresh();},110000);
    }catch(error){setStatus(s=>({...s,status:"Test failed — "+error.message}));}
    finally{setBusy(false);}
  };
  const disable=async ()=>{
    if(busy)return;
    setBusy(true);
    try{
      const token=tokenRead();
      if(token){
        try{await request("/disable",{token,body:{}});}
        catch(error){if(error.status!==404)throw error;}
      }
      const sub=await context.current?.reg.pushManager.getSubscription();
      if(sub)await sub.unsubscribe();
      tokenWrite("");lastSync.current="";
      await refresh();
    }catch(error){setStatus(s=>({...s,status:"Could not disable on server — "+error.message}));}
    finally{setBusy(false);}
  };
  return {...status,deadlines,setDeadlines,busy,enroll,test,disable,refresh,scheduleError,
    configured:!!apiOrigin,hasToken:!!tokenRead(),ready:status.active&&status.verified&&!!scheduleJson&&scheduleJson===lastSync.current};
}
