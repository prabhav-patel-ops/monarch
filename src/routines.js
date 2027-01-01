// Routine plans live in the private save, never in the public defaults.
const localDate = (key) => new Date(`${key}T12:00:00`);
const previousKey = (key) => {
  const d = localDate(key);
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

// Built into Monarch so existing phone installations receive the routines on
// their next reload; completion history still remains device-local.
export const DEFAULT_ROUTINE_PLAN = {
  version: 1,
  builtInRevision: 3,
  start: "2026-10-21",
  tasks: [
    {
      key: "routine_morning_prayer",
      title: "Morning prayer",
      detail: "Complete the morning prayer. Wednesday and the first Friday of each month use the special prayer.",
      time: "07:00",
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      variants: [
        { weekdays: [3], title: "Wednesday special prayer", detail: "Complete the special Wednesday morning prayer." },
        { weekdays: [5], monthWeek: 1, title: "First-Friday special prayer", detail: "Complete the special prayer for the first Friday of the month." },
      ],
    },
    {
      key: "routine_thursday_mandir",
      title: "Visit mandir",
      detail: "Complete the weekly Thursday mandir visit.",
      weekdays: [4],
    },
    {
      key: "routine_sunday_moong",
      title: "Eat moong with Sunday dinner",
      detail: "Include moong in Sunday dinner.",
      weekdays: [0],
    },
    {
      key: "routine_wednesday_lasun",
      title: "Eat lasun",
      detail: "Include lasun on Wednesday.",
      weekdays: [3],
    },
    {
      key: "plan_tomorrow",
      title: "Make tomorrow's timetable",
      detail: "Before sleeping, write tomorrow's timetable. This compulsory gate decides whether the day clears.",
      time: "22:00",
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      xp: 5,
      stat: "PER",
    },
  ],
};

// A retired built-in routine is retained only to evaluate pre-retirement history.
const RETIRED_ROUTINE = {
      key: "routine_vitamin_d",
      title: "Take vitamin D",
      detail: "Take the weekly vitamin D tablet on Friday morning.",
      time: "07:40",
      weekdays: [5],
      priorSchedule: { until: "2026-10-22", weekdays: [0, 1, 2, 3, 4, 5, 6] },
    };
const ROUTINE_RETIREMENT_DATE = "2027-01-01";

const BUILT_IN_KEYS_V1 = [
  "routine_morning_prayer", "routine_vitamin_d", "routine_thursday_mandir",
  "routine_sunday_moong", "routine_wednesday_lasun",
];

// The first automatic release had no revision marker. Recognise only its exact
// task set so a user-imported custom plan is never silently replaced.
export function upgradeBuiltInRoutinePlan(plan) {
  if (!plan) return JSON.parse(JSON.stringify(DEFAULT_ROUTINE_PLAN));
  if (plan.builtInRevision === DEFAULT_ROUTINE_PLAN.builtInRevision) return plan;
  const keys = Array.isArray(plan.tasks) ? plan.tasks.map((task) => task.key).sort() : [];
  const matches = (expected) => keys.length === expected.length && keys.every((key, index) => key === [...expected].sort()[index]);
  if (plan.builtInRevision === 2 && matches([...BUILT_IN_KEYS_V1, "plan_tomorrow"])) {
    return { ...plan, builtInRevision: DEFAULT_ROUTINE_PLAN.builtInRevision,
      tasks: plan.tasks.filter((task) => task.key !== RETIRED_ROUTINE.key) };
  }
  if (!plan.builtInRevision && matches(BUILT_IN_KEYS_V1)) {
    return JSON.parse(JSON.stringify(DEFAULT_ROUTINE_PLAN));
  }
  return plan;
}

function retiredBuiltIn(plan) {
  return plan?.builtInRevision === DEFAULT_ROUTINE_PLAN.builtInRevision &&
    !plan.tasks.some((task) => task.key === RETIRED_ROUTINE.key);
}

export function removeRetiredRoutineReminder(reminders, plan) {
  return retiredBuiltIn(plan) ? reminders.filter((r) => r.id !== RETIRED_ROUTINE.key) : reminders;
}

// Dated additions are a local-save feature, not a replacement plan. Dates
// are local calendar dates, inclusive, and late installation cannot rewrite history.
function validDateKey(key) {
  if (typeof key !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
  const d = localDate(key);
  if (!Number.isFinite(d.getTime())) return false;
  return key === `${String(d.getFullYear()).padStart(4, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

export function decodeDatedRoutineFragment(fragment) {
  const prefix = "#add-routine=";
  if (typeof fragment !== "string" || !fragment.startsWith(prefix)) throw new Error("Invalid dated routine link.");
  const encoded = fragment.slice(prefix.length);
  if (!encoded || encoded.length > 6000 || !/^[a-zA-Z0-9_-]+$/.test(encoded)) throw new Error("Invalid dated routine link.");
  const bytes = Uint8Array.from(atob(encoded.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

export function prepareDatedRoutine(plan, value, today) {
  if (!value || value.version !== 1 || typeof value.key !== "string" ||
      !/^routine_local_[a-z0-9_]{8,64}$/.test(value.key) ||
      typeof value.title !== "string" || !value.title.trim() || value.title.trim().length > 160 ||
      (value.detail != null && (typeof value.detail !== "string" || value.detail.length > 500)) ||
      !validDateKey(value.start) || !validDateKey(value.end) || value.start > value.end ||
      !validDateKey(today)) throw new Error("Choose a valid dated routine.");
  if (Object.keys(value).some((key) => !["version", "key", "title", "detail", "start", "end", "replaceDates"].includes(key))) {
    throw new Error("This dated routine contains unsupported settings.");
  }
  if (value.replaceDates != null && value.replaceDates !== true) throw new Error("Invalid date-update instruction.");
  const task = {
    key: value.key, title: value.title.trim(), detail: value.detail || "",
    start: value.start, end: value.end, addedFrom: today > value.start ? today : value.start,
    weekdays: EVERY_DAY.slice(), xp: 0, stat: "VIT", localDated: true,
  };
  const current = validateRoutinePlan(plan);
  const direct = current.tasks.find((item) => item.key === task.key);
  const sameTitle = value.replaceDates && !direct ? current.tasks.filter((item) => item.localDated &&
    item.title === task.title && item.detail === task.detail && item.start <= task.end && item.end >= task.start) : [];
  if (sameTitle.length > 1) throw new Error("Multiple matching routines exist. Choose the intended one in the routine editor.");
  const existing = direct || sameTitle[0];
  if (existing && !direct) task.key = existing.key;
  if (existing) {
    const matches = existing.localDated === true &&
      ["key", "title", "detail", "start", "end", "xp", "stat"].every((key) => existing[key] === task[key]) &&
      !existing.time && !existing.priorSchedule && !existing.variants &&
      JSON.stringify(existing.weekdays) === JSON.stringify(task.weekdays);
    if (matches) return { plan: current, task: existing, changed: false };
    const sameTask = existing.localDated === true &&
      ["key", "title", "detail", "xp", "stat"].every((key) => existing[key] === task[key]) &&
      !existing.time && !existing.priorSchedule && !existing.variants &&
      JSON.stringify(existing.weekdays) === JSON.stringify(task.weekdays);
    if (!value.replaceDates || !sameTask || task.start < today || task.addedFrom > task.end) {
      throw new Error("A different routine already uses this identifier. Nothing was changed.");
    }
    // Keep elapsed scheduled dates as history. Today's recorded completion
    // can be retained separately without requiring today's task.
    const priorRanges = [...(existing.priorRanges || [])];
    const until = previousKey(today) < existing.end ? previousKey(today) : existing.end;
    if (existing.addedFrom <= until) priorRanges.push({ start: existing.addedFrom, end: until });
    const replacement = { ...task, priorRanges, preservedCompletions: existing.preservedCompletions || [] };
    return { plan: validateRoutinePlan({ ...current, tasks: current.tasks.map((item) =>
      item.key === task.key ? replacement : item) }), task: replacement, changed: true, revised: true };
  }
  const sameRoutine = current.tasks.find((item) => item.localDated === true &&
    ["title", "detail", "start", "end", "xp", "stat"].every((key) => item[key] === task[key]));
  if (sameRoutine) return { plan: current, task: sameRoutine, changed: false };
  if (task.addedFrom > task.end) throw new Error("This routine's end date has already passed.");
  return { plan: validateRoutinePlan({ ...current, tasks: [...current.tasks, task] }), task, changed: true };
}

// Apply a dated routine only to today/future pre-generated boards. Existing
// quests and log records are left alone, including all completion flags.
export function addDatedRoutineToState(state, value, today) {
  const result = prepareDatedRoutine(state.routinePlan, value, today);
  if (!result.changed) return false;
  if ((state.settings?.reminders || []).some((r) => r.id === result.task.key) ||
      (!result.revised && Object.values(state.days || {}).some((day) => day.quests?.some((q) => q.key === result.task.key)))) {
    throw new Error("A different saved item already uses this identifier. Nothing was changed.");
  }
  state.routinePlan = result.plan;
  Object.entries(state.days || {}).forEach(([key, day]) => {
    if (key < today || !Array.isArray(day.quests)) return;
    const quest = routineQuests(key, result.plan).find((q) => q.key === result.task.key);
    const existing = day.quests.find((q) => q.key === result.task.key && q.routine && !q.penalty);
    if (quest && !existing) day.quests.push(quest);
    if (result.revised && !quest && existing) {
      if (existing.done && !existing.excused) {
        const task = state.routinePlan.tasks.find((item) => item.key === result.task.key);
        task.preservedCompletions = [...new Set([...(task.preservedCompletions || []), key])];
      } else day.quests = day.quests.filter((q) => q !== existing);
    }
  });
  return true;
}

export function validateRoutinePlan(value) {
  if (!value || value.version !== 1 || !/^\d{4}-\d{2}-\d{2}$/.test(value.start || "") ||
      !Number.isFinite(localDate(value.start).getTime()) || !Array.isArray(value.tasks) || value.tasks.length > 30) {
    throw new Error("Choose a valid Monarch routine plan.");
  }
  const keys = new Set();
  for (const task of value.tasks) {
    if (!/^(routine_[a-z0-9_]+|plan_tomorrow)$/.test(task.key || "") || keys.has(task.key) ||
        typeof task.title !== "string" || !task.title.trim() || task.title.length > 160 ||
        typeof task.detail !== "string" || task.detail.length > 500 ||
        !Array.isArray(task.weekdays) || !task.weekdays.length ||
        task.weekdays.some((day) => !Number.isInteger(day) || day < 0 || day > 6) ||
        (task.time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(task.time)) ||
        (task.xp != null && (!Number.isInteger(task.xp) || task.xp < 0 || task.xp > 100)) ||
        (task.stat != null && !["STR", "INT", "PER", "AGI", "VIT"].includes(task.stat))) {
      throw new Error("The routine plan contains an invalid task.");
    }
    if ((task.start != null && !validDateKey(task.start)) ||
        (task.end != null && !validDateKey(task.end)) ||
        (task.start && task.end && task.start > task.end) ||
        (task.addedFrom != null && (!validDateKey(task.addedFrom) ||
          !task.start || !task.end || task.addedFrom < task.start || task.addedFrom > task.end))) {
      throw new Error("The routine plan contains invalid task dates.");
    }
    if (task.localDated && (!task.start || !task.end || !task.addedFrom || task.time ||
        task.xp !== 0 || task.stat !== "VIT" || task.priorSchedule || task.variants ||
        JSON.stringify(task.weekdays) !== JSON.stringify(EVERY_DAY))) {
      throw new Error("The routine plan contains an invalid dated addition.");
    }
    if (task.priorRanges != null && (!task.localDated || !Array.isArray(task.priorRanges) || task.priorRanges.length > 30 ||
        task.priorRanges.some((r) => !validDateKey(r.start) || !validDateKey(r.end) || r.start > r.end || r.end >= task.addedFrom))) {
      throw new Error("Invalid historical routine dates.");
    }
    if (task.preservedCompletions != null && (!task.localDated || !Array.isArray(task.preservedCompletions) ||
        task.preservedCompletions.length > 366 || task.preservedCompletions.some((key) => !validDateKey(key)))) {
      throw new Error("Invalid preserved routine dates.");
    }
    keys.add(task.key);
    if (task.priorSchedule != null && (
      !/^\d{4}-\d{2}-\d{2}$/.test(task.priorSchedule.until || "") ||
      !Array.isArray(task.priorSchedule.weekdays) || !task.priorSchedule.weekdays.length ||
      task.priorSchedule.weekdays.some((day) => !Number.isInteger(day) || day < 0 || day > 6)
    )) throw new Error("The routine plan contains an invalid prior schedule.");
    if (task.variants != null && (!Array.isArray(task.variants) || task.variants.length > 10 || task.variants.some((v) =>
      !Array.isArray(v.weekdays) || !v.weekdays.length || v.weekdays.some((d) => !Number.isInteger(d) || d < 0 || d > 6) ||
      (v.monthWeek != null && (!Number.isInteger(v.monthWeek) || v.monthWeek < 1 || v.monthWeek > 5)) ||
      typeof v.title !== "string" || v.title.length > 160 || typeof v.detail !== "string" || v.detail.length > 500))) {
      throw new Error("The routine plan contains an invalid special-day rule.");
    }
  }
  return JSON.parse(JSON.stringify(value));
}

export function routineQuests(key, plan) {
  if (!plan) return [];
  const d = localDate(key);
  const tasks = [...plan.tasks];
  if (retiredBuiltIn(plan) && key >= plan.start && key < ROUTINE_RETIREMENT_DATE) tasks.splice(1, 0, RETIRED_ROUTINE);
  return tasks.filter((task) => {
    const start = task.start || plan.start;
    const historical = task.priorRanges?.some((range) => key >= range.start && key <= range.end);
    if (!historical && (key < start || (task.addedFrom && key < task.addedFrom) || (task.end && key > task.end))) return false;
    const weekdays = task.priorSchedule && key <= task.priorSchedule.until
      ? task.priorSchedule.weekdays
      : task.weekdays;
    return weekdays.includes(d.getDay());
  }).map((task, i) => {
    const variant = task.variants?.find((v) => v.weekdays.includes(d.getDay()) &&
      (v.monthWeek == null || v.monthWeek === Math.ceil(d.getDate() / 7)));
    return {
      key: task.key, title: variant?.title || task.title, detail: variant?.detail || task.detail,
      time: task.time, slot: i, id: `${key}#${task.key}`,
      stat: task.stat || "VIT", xp: task.xp || 0,
      required: true, routine: true, done: false, penalty: false,
    };
  });
}

// Reconcile only today/future on installation or plan edits. Old log stays intact.
export function ensureRoutines(day, plan) {
  if (!day || !Array.isArray(day.quests)) return;
  const tasks = routineQuests(day.date, plan);
  const expected = new Set(tasks.map((q) => q.key));
  day.quests = day.quests.filter((q) => !q.routine || (!q.penalty && (
    expected.has(q.key) || (retiredBuiltIn(plan) && day.date === ROUTINE_RETIREMENT_DATE &&
      q.key === RETIRED_ROUTINE.key && q.done && !q.excused) ||
    (q.done && !q.excused && plan?.tasks?.some((task) => task.key === q.key && task.preservedCompletions?.includes(day.date)))
  )));
  for (const task of tasks) {
    const existing = day.quests.find((q) => q.key === task.key && !q.penalty);
    if (existing) Object.assign(existing, task, { done: !!existing.done, excused: false });
    else day.quests.push(task);
  }
  day.quests.sort((a, b) => {
    const av = typeof a.slot === "number" ? a.slot : 99;
    const bv = typeof b.slot === "number" ? b.slot : 99;
    return av - bv;
  });
}

// A calendar day counts only when every routine due that day is complete.
// An unfinished today leaves yesterday's run visible until the day ends.
export function routineStreak(days, today, plan) {
  if (!plan) return 0;
  const complete = (key) => {
    const expected = routineQuests(key, plan);
    return expected.length > 0 && expected.every((task) =>
      days[key]?.quests?.some((q) => q.key === task.key && q.done && !q.excused && !q.penalty));
  };
  let key = complete(today) ? today : previousKey(today);
  let count = 0;
  const earliest = [plan.start, ...plan.tasks.flatMap((task) => [task.addedFrom || task.start || plan.start, ...(task.priorRanges || []).map((range) => range.start)])].sort()[0];
  while (key >= earliest && complete(key)) {
    count += 1;
    key = previousKey(key);
  }
  return count;
}

