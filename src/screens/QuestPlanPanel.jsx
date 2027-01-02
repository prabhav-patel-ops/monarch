import React, { useEffect, useState } from "react";
import { questTrackingStatus, questChecklistItems, checkedQuestItems, planTaskItems, QUEST_PLAN_DEADLINE, QUEST_ACTUAL_DEADLINE } from "../questTracking.js";

const label = (value) => ({ logged:"Logged", pending:"Pending", absent:"Absent · deadline missed", late:"Entered late · deadline missed", fixed:"Fixed routine", "not-required":"Not required" }[value] || value);
const percentText = value => `${Math.floor(value * 100)}%`;
export function QuestTrackingSummary({ q, date, now }) {
  const status = questTrackingStatus(q, date, now);
  if (!status) return null;
  return <div className="quest-tracking-summary" aria-label="Quest tracking status">
    <span data-status={status.plan}>Plan: {label(status.plan)}{status.planEditedLate ? " · edited late" : ""}</span>
    <span data-status={status.actual}>Actual: {label(status.actual)}{status.actualEditedLate ? " · edited late" : ""}{status.legacyTick ? " · previous tick" : ` · ${percentText(status.fraction)}`}</span>
  </div>;
}
export default function QuestPlanPanel({ q, date, now, expanded, toggle, onQuestPlan, onQuestActual }) {
  const savedPlan = q.tracking?.plan;
  const savedActual = q.tracking?.actual;
  const [planText, setPlanText] = useState(savedPlan?.text || "");
  const [target, setTarget] = useState(savedPlan?.target ?? "");
  const [unit, setUnit] = useState(savedPlan?.unit || "");
  const [actualText, setActualText] = useState(savedActual?.text || "");
  const [value, setValue] = useState(savedActual?.value ?? "");
  useEffect(() => {
    setPlanText(savedPlan?.text || ""); setTarget(savedPlan?.target ?? ""); setUnit(savedPlan?.unit || "");
  }, [q.id, savedPlan?.updatedAt]);
  useEffect(() => {
    setActualText(savedActual?.text || ""); setValue(savedActual?.value ?? "");
  }, [q.id, savedActual?.updatedAt]);
  const numeric = savedPlan?.target != null;
  const items = questChecklistItems(q);
  const checked = checkedQuestItems(q);
  const checklist = items.length > 0;
  const draftItems = target === "" ? planTaskItems(planText) : [];
  const legacyProgress = savedActual && savedActual.mode !== "checklist";
  const manualProgress = numeric || legacyProgress;
  return <div className="quest-plan-panel">
    <QuestTrackingSummary q={q} date={date} now={now} />
    {checklist && <div className="quest-checklist">
      <div className="quest-plan-heading">Today's tasks · {checked.length}/{items.length} complete</div>
      {items.map(item => <label key={item} className="quest-subtask" data-done={checked.includes(item)}>
        <input type="checkbox" checked={checked.includes(item)} onChange={e => onQuestActual(date, q.id, {checklist:true, item, done:e.target.checked})} />
        <span>{item}</span>
      </label>)}
      <div className="quest-checklist-footer">
        <span className="faint">Auto-saved · {percentText(checked.length/items.length)} complete</span>
        {!checked.length && !savedActual && <button type="button" className="ghost quest-plan-button" onClick={()=>onQuestActual(date,q.id,{checklist:true,none:true})}>Record no work</button>}
      </div>
    </div>}
    <button type="button" className="ghost quest-plan-button" onClick={toggle} aria-expanded={expanded} aria-label={`${expanded ? "Hide" : "Open"} plan & progress for ${q.title}`}>
      {checklist ? (expanded ? "▴ Hide plan editor" : "▾ Edit plan") : (expanded ? "▴ Hide plan & progress" : "▾ Plan & progress")}
    </button>
    {expanded && <div className="quest-plan-fields">
      <form onSubmit={(e) => { e.preventDefault(); onQuestPlan(date, q.id, { text: planText, target, unit }); }}>
        <div className="quest-plan-heading">Morning plan · due {QUEST_PLAN_DEADLINE}</div>
        <label className="field"><span>Tasks (one per line)</span>
          <textarea rows={3} maxLength={1000} required value={planText} onChange={(e) => setPlanText(e.target.value)} placeholder={"Read chapter 3\nSolve 5 practice problems\nReview notes"} />
        </label>
        {draftItems.length > 0 && !legacyProgress && <p className="faint" style={{margin:"4px 0 8px"}}>{draftItems.length} checkbox{draftItems.length===1?"":"es"} will be created.</p>}
        <details className="quest-quantity-option" open={target !== "" || undefined}>
        <summary>Use a quantity target instead (optional)</summary>
        <div className="row">
          <label className="field" style={{ flex: 1 }}><span>Quantity target</span>
            <input type="number" min="0.000001" max="1000000000" step="any" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="e.g. 5" />
          </label>
          <label className="field" style={{ flex: 1 }}><span>Unit</span>
            <input value={unit} onChange={(e) => setUnit(e.target.value)} maxLength={60} required={target !== ""} placeholder="e.g. applications" />
          </label>
        </div>
        </details>
        <button type="submit" className="solid none">Save plan</button>
        {savedPlan && <p className="faint" style={{ margin: "6px 0" }}>First logged {savedPlan.firstAt.replace("T", " ")}. {savedPlan.updatedAt !== savedPlan.firstAt ? `Last edited ${savedPlan.updatedAt.replace("T"," ")}. Original: ${savedPlan.original?.text || savedPlan.text}` : ""}</p>}
      </form>
      {manualProgress && <form onSubmit={(e) => { e.preventDefault(); onQuestActual(date, q.id, { text: actualText, value }); }}>
        <div className="quest-plan-heading">Actual work · due {QUEST_ACTUAL_DEADLINE}</div>
        <label className="field"><span>{numeric ? `Actual quantity (${savedPlan.unit}) of ${savedPlan.target}` : "Actual completion (%)"}</span>
          <input type="number" required min="0" max={numeric ? "1000000000" : "100"} step="any" value={value} onChange={(e) => setValue(e.target.value)} placeholder="0 means no work" />
        </label>
        <label className="field"><span>Actual outcome {numeric ? "(optional details)" : "(required details)"}</span>
          <textarea rows={2} maxLength={1000} required={!numeric} value={actualText} onChange={(e) => setActualText(e.target.value)} placeholder="What actually happened? Be specific." />
        </label>
        <button type="submit" className="solid none">Save actual progress</button>
        {savedActual && <p className="faint" style={{ margin: "6px 0" }}>First logged {savedActual.firstAt.replace("T", " ")}. {savedActual.updatedAt !== savedActual.firstAt ? `Last edited ${savedActual.updatedAt.replace("T"," ")}. Original: ${savedActual.original?.value ?? savedActual.value}` : ""}</p>}
      </form>}
      {!savedPlan && !manualProgress && <p className="faint">Save your plan first, then tick tasks as you finish them.</p>}
      <p className="faint" style={{ margin: 0 }}>Only 100% is a full tick. Partial work earns only its proportional quest XP. Late corrections remain visible.</p>
    </div>}
  </div>;
}
