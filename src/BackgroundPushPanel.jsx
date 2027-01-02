import React,{useState} from "react";

export default function BackgroundPushPanel({push}) {
  const [code,setCode]=useState("");
  if(!push) return null;
  return <>
    <div className="kv">
      <span>Alerts while app is closed</span>
      <b style={{color:push.ready?"var(--agi)":push.active?"var(--gold)":"#ff5c5c"}}>{push.verified&&!push.ready?"Sync pending — not verified":push.status}</b>
    </div>
    <p className="faint">
      Closed-app notifications use Apple's or your browser's push service, not a page timer.
      A device must be enrolled and a test must actually reach its service worker before this shows Yes.
      Alerts depend on internet access and iOS notification / Focus settings; timing is best-effort.
    </p>
    <label className="field">
      <span>Also remind before daily quest deadlines (08:15 and 21:45)</span>
      <button type="button" className="pill" data-on={push.deadlines} aria-pressed={push.deadlines}
        onClick={()=>push.setDeadlines(!push.deadlines)}>{push.deadlines?"On":"Off"}</button>
    </label>
    <p className="faint">Opt-in sends only scheduled clock times, time zone and a device push subscription to the private relay. Your routine names, quest entries and health records never leave the device.</p>
    {push.scheduleError&&<p className="faint" role="alert">{push.scheduleError}</p>}
    {!push.active&&push.available&&<form onSubmit={e=>{e.preventDefault();void push.enroll(code);setCode("");}}>
      <label className="field"><span>Private setup code (enter once here)</span>
        <input type="password" value={code} autoComplete="off" onChange={e=>setCode(e.target.value)} maxLength={128} required />
      </label>
      <button className="solid none" type="submit" disabled={push.busy||!code||!!push.scheduleError}>Enable closed-app alerts</button>
    </form>}
    {push.active&&<p className="faint">{push.scheduleCount || 0} distinct scheduled clock times on the relay. The test is sent after roughly 1–2 minutes; close the app after tapping.</p>}
    {push.active&&<button className="solid none" disabled={push.busy} onClick={()=>void push.test()}>Test while app is closed</button>}
    {(push.active||push.hasToken)&&<button className="ghost" disabled={push.busy} onClick={()=>void push.disable()}>Disable background alerts</button>}
    {push.configured&&<button className="ghost" disabled={push.busy} onClick={()=>void push.refresh()}>Recheck connection</button>}
    {!push.ready&&<p className="faint">Until push is verified, use Calendar export below for an iPhone alarm that works even when this app is closed.</p>}
  </>;
}
