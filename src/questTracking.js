// Private daily quest plans and progress. Untouched older quest records retain
// their original binary grading. New planning is introduced on this release date.
export const QUEST_TRACKING_FROM = "2027-01-02";
export const QUEST_PLAN_DEADLINE = "08:30";
export const QUEST_ACTUAL_DEADLINE = "22:00";
export const isBinaryQuest = quest => !quest.penalty && (quest.routine || quest.key === "wake");
export const isTrackedQuest = (date, quest) => date >= QUEST_TRACKING_FROM && !isBinaryQuest(quest) && !quest.penalty;
const pad = n => String(n).padStart(2,"0");
export function localQuestStamp(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}
const safeText = (value, limit) => typeof value === "string" && value.trim().length <= limit ? value.trim() : null;
const validStamp = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(value);
const number = value => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1e9;
// Use explicit line breaks, bullets, semicolons, or numbered list markers.
// Commas and ordinary sentences inside a task remain part of that task.
export function planTaskItems(text) {
  if (typeof text !== "string") return [];
  const items = text.split(/\r?\n|[;•]|\s+(?=\d+[.)]\s)/)
    .map(item => item.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);
  return [...new Set(items)];
}
export function questChecklistItems(q) {
  const { plan, actual } = q?.tracking || {};
  return plan && plan.target == null && (!actual || actual.mode === "checklist") ? planTaskItems(plan.text) : [];
}
export function checkedQuestItems(q) {
  const items = questChecklistItems(q);
  const actual = q?.tracking?.actual;
  const checked = actual?.mode === "checklist" && Array.isArray(actual.checked) ? actual.checked : !actual && q?.done ? items : [];
  return items.filter(item => checked.includes(item));
}
export function questFraction(q) {
  if (q && (isBinaryQuest(q) || q.tracking?.simpleCompletion === true)) return q.done ? 1 : 0;
  if (q?.tracking?.actual?.mode === "checklist") {
    const items = questChecklistItems(q);
    return items.length ? checkedQuestItems(q).length / items.length : 0;
  }
  if (q?.tracking?.actual && number(q.tracking.actual.value)) {
    const { actual, plan } = q.tracking;
    if (actual.mode === "quantity" && number(plan?.target) && plan.target > 0) return Math.min(1, actual.value / plan.target);
    if (actual.mode === "percent") return Math.min(1, actual.value / 100);
    return 0;
  }
  return q?.done ? 1 : 0;
}
export function questEarnedXp(q) {
  if (isBinaryQuest(q) || q.tracking?.simpleCompletion === true || !q.tracking?.actual) return q.done ? q.xp : 0;
  if (q.excused) return 0;
  return Math.floor(q.xp * questFraction(q));
}
export const questRemainingXp = q => Math.max(0, q.xp - questEarnedXp(q));

export function recordQuestPlan(q, date, values, stamp = localQuestStamp()) {
  if (!isTrackedQuest(date, q) || !validStamp(stamp) || stamp.slice(0,10) < date) throw new Error("This quest cannot be planned yet.");
  const text = safeText(values.text, 1000);
  const target = values.target == null || values.target === "" ? null : Number(values.target);
  const unit = target == null ? "" : safeText(values.unit, 60);
  if (!text || (target == null && !planTaskItems(text).length) || (target != null && (!number(target) || target <= 0 || !unit))) throw new Error("Enter a specific plan, and a positive target with a unit if measuring quantity.");
  const old = q.tracking?.plan;
  const actual = q.tracking?.actual;
  if (actual && ((target == null ? (actual.mode === "checklist" ? "checklist" : "percent") : "quantity") !== actual.mode || (target != null && old?.unit !== unit))) {
    throw new Error("Keep the same measurement type and unit after logging actual work.");
  }
  q.tracking = { ...q.tracking, plan: {
    text, target, unit, firstAt: old?.firstAt || stamp, updatedAt: stamp,
    original: old?.original || { text, target, unit },
  }};
  if (actual?.mode === "checklist") {
    const items = questChecklistItems(q), checked = checkedQuestItems(q);
    // Reordering does not reset checked items; removing or renaming a task
    // cannot accidentally transfer completion to a different task.
    if (JSON.stringify(planTaskItems(old?.text).sort()) !== JSON.stringify([...items].sort())) {
      q.tracking.actual = { ...actual, checked, value: 100 * checked.length / items.length, updatedAt: stamp };
    }
  }
  if (actual) q.done = questFraction(q) === 1;
  return q;
}
export function recordQuestActual(q, date, values, stamp = localQuestStamp()) {
  if (!isTrackedQuest(date, q) || !validStamp(stamp) || stamp.slice(0,10) < date) throw new Error("This quest cannot be logged yet.");
  const mode = q.tracking?.plan?.target != null ? "quantity" : "percent";
  if (q.tracking?.actual?.mode === "checklist") throw new Error("Use the planned task checkboxes.");
  const value = values.value === "" || values.value == null ? NaN : Number(values.value);
  const text = safeText(values.text, 1000);
  if (!number(value) || (mode === "percent" && value > 100) || text === null || (mode === "percent" && !text)) throw new Error("Enter valid actual progress and a brief outcome (required for percentage progress).");
  const old = q.tracking?.actual;
  q.tracking = { ...q.tracking, actual: {
    mode, value, text, firstAt: old?.firstAt || stamp, updatedAt: stamp,
    original: old?.original || { mode, value, text },
  }};
  q.done = questFraction(q) === 1;
  q.excused = false;
  return q;
}
export function recordQuestChecklist(q, date, { item, done, none = false }, stamp = localQuestStamp()) {
  if (!isTrackedQuest(date, q) || !validStamp(stamp) || stamp.slice(0,10) < date) throw new Error("This quest cannot be logged yet.");
  const items = questChecklistItems(q);
  if (!items.length || (!none && (!items.includes(item) || typeof done !== "boolean"))) throw new Error("Select a saved plan task.");
  const checked = new Set(checkedQuestItems(q));
  if (none) checked.clear();
  else if (done) checked.add(item);
  else checked.delete(item);
  const selected = items.filter(task => checked.has(task));
  const value = 100 * selected.length / items.length;
  const old = q.tracking?.actual;
  q.tracking = { ...q.tracking, actual: {
    mode:"checklist", value, checked:selected, firstAt:old?.firstAt || stamp, updatedAt:stamp,
    original:old?.original || { mode:"checklist",value,checked:selected },
  }};
  q.done = selected.length === items.length;
  q.excused = false;
  return q;
}

export function recordBinaryRoutine(q, date, done, stamp = localQuestStamp()) {
  if (!isBinaryQuest(q) || date < QUEST_TRACKING_FROM) return q;
  const old = q.tracking?.binary;
  q.tracking = { ...q.tracking, binary: { done: !!done, firstAt: old?.firstAt || stamp, updatedAt: stamp }};
  return q;
}

// Status is computed in the device's local calendar, so deadlines are
// reflected even in a closed/offline PWA without synthetic completion records.
// First valid entry remains the audit anchor after edits.
export function questTrackingStatus(q, date, now = localQuestStamp()) {
  if (date < QUEST_TRACKING_FROM) return null;
  const binary = isBinaryQuest(q);
  const tracked = isTrackedQuest(date, q);
  if (!binary && !tracked) return null;
  const p = binary ? null : q.tracking?.plan, a = binary ? q.tracking?.binary : q.tracking?.actual;
  const pd = `${date}T${QUEST_PLAN_DEADLINE}:00`, ad = `${date}T${QUEST_ACTUAL_DEADLINE}:00`;
  const status = (entry, deadline) => entry?.firstAt ? (entry.firstAt >= deadline ? "late" : "logged") : now >= deadline ? "absent" : "pending";
  return {
    plan: binary ? (q.routine ? "fixed" : "not-required") : status(p, pd),
    actual: status(a, ad),
    planEditedLate: !!p && p.firstAt < pd && p.updatedAt >= pd,
    actualEditedLate: !!a && a.firstAt < ad && a.updatedAt >= ad,
    fraction: questFraction(q),
    legacyTick: !a && q.done === true,
  };
}

// The optional day-level notepad has no effect on XP, grading, or reminders.
// Preserve all existing plans and actuals; show previously typed plan text
// on that day until the user saves their own list (even an empty list).
export const DAILY_TODO_LIMIT = 2000;
export function dailyTodoText(day) {
  if (typeof day?.todoText === "string") return day.todoText;
  const legacy = (day?.quests || []).filter(q => !q.routine && !q.penalty)
    .map(q => q.tracking?.plan?.text).filter(t => typeof t === "string" && t.trim());
  return legacy.join("\n").slice(0, DAILY_TODO_LIMIT);
}
export function recordDailyTodo(day, text) {
  if (!day || typeof text !== "string" || text.length > DAILY_TODO_LIMIT)
    throw new Error("Enter up to 2,000 characters.");
  day.todoText = text;
  return day;
}
// A deliberate new checkbox edit supersedes the old fractional grading for
// this quest only. The previous plan and actual are retained in saved history.
export function toggleSimpleQuest(q) {
  q.done = !q.done;
  if (q.done) q.excused = false;
  if (q.tracking?.actual) q.tracking = { ...q.tracking, simpleCompletion: true };
  return q;
}
