import {
  DEFAULT_PROGRESSION, DEFAULT_TEMPLATES, MISSION,
  SEED_GATES, SEED_SHADOWS, SEEDS_VERSION,
  DEFAULT_REMINDERS, FOCUS_TARGETS, JOB_QUESTS, WEEKLY_QUESTS,
} from "./data.js";
import { STATS, DEFAULT_SCHEDULE, dateKey, CLEAR_THRESHOLD, FIXED_CLEAR_BAR_FROM } from "./engine.js";
import { DEFAULT_ROUTINE_PLAN, ensureRoutines, upgradeBuiltInRoutinePlan, validateRoutinePlan, removeRetiredRoutineReminder } from "./routines.js";

export const KEY = "monarch.v1";
export const META_KEY = "monarch.v1.meta";
export const LAST_GOOD_KEY = "monarch.v1.lastGood";
export const PENDING_KEY = "monarch.v1.pending";
export const BRANCH_KEY = "monarch.v1.preservedBranch";

const PORTABLE_FORMAT = "monarch.backup";
const PORTABLE_VERSION = 1;
const RECOVERY_DB = "monarch-recovery";
const RECOVERY_STORE = "snapshots";
/* localStorage writes temporarily hold live + pending + rollback copies. Keep
   the live payload well below common 5 MiB quotas so safety itself has room. */
const MAX_STATE_BYTES = 1_000_000;
const MAX_SNAPSHOTS = 30;
const MAX_LINEAGE = 100;

/* Bump when DEFAULT_TEMPLATES changes shape OR when quest XP is repriced.
   Saved templates below this are replaced on load, because an old save can
   carry stale quest copy and stale prices. */
export const TEMPLATES_VERSION = 15;

const DIFFICULTY_KEYS = ["normal", "hard", "monarch"];

const jobRowsForWeekday = (weekday) => [
  JOB_QUESTS.APPLY,
  JOB_QUESTS.STUDY,
  JOB_QUESTS.PROJECT,
  ...(weekday === 0 || weekday === 6 ? [JOB_QUESTS.RESUME] : []),
];

function ensureJobTemplates(templates) {
  for (let weekday = 0; weekday < 7; weekday += 1) {
    const rows = Array.isArray(templates[weekday]) ? templates[weekday] : [];
    rows.splice(0, rows.length, ...rows.filter((q) => q.key !== JOB_QUESTS.RESUME.key || weekday === 0 || weekday === 6));
    jobRowsForWeekday(weekday).forEach((template) => {
      const existing = rows.find((q) => q.key === template.key);
      if (existing) Object.assign(existing, template, { xp: template.key === JOB_QUESTS.APPLY.key ? template.xp : (existing.xp || template.xp) });
      else rows.push({ ...template });
    });
    rows.sort((a, b) => (Number.isFinite(a.slot) ? a.slot : 99) - (Number.isFinite(b.slot) ? b.slot : 99));
    templates[weekday] = rows;
  }
}

function ensureJobDay(day, weekday) {
  if (!day || !Array.isArray(day.quests)) return;
  day.quests = day.quests.filter((q) => q.penalty || q.key !== JOB_QUESTS.RESUME.key || weekday === 0 || weekday === 6);
  jobRowsForWeekday(weekday).forEach((template, index) => {
    const existing = day.quests.find((q) => q.key === template.key && !q.penalty);
    if (existing) {
      const progress = { id: existing.id, done: !!existing.done, excused: !!existing.excused };
      Object.assign(existing, template, progress, { xp: template.key === JOB_QUESTS.APPLY.key ? template.xp : (existing.xp || template.xp) });
    } else {
      day.quests.push({
        ...template,
        id: `${day.date}#job${index}#${template.key}`,
        done: false,
        penalty: false,
      });
    }
  });
  day.quests.sort((a, b) => {
    const av = Number.isFinite(a.slot) ? a.slot : 99;
    const bv = Number.isFinite(b.slot) ? b.slot : 99;
    return av - bv;
  });
}

function weeklyRowsForWeekday(weekday) {
  return [
    weekday === 2 ? WEEKLY_QUESTS.TUESDAY_START : null,
    weekday === 2 ? WEEKLY_QUESTS.REST : WEEKLY_QUESTS.MOVEMENT,
    ...(weekday === 0 || weekday === 6 ? [WEEKLY_QUESTS.CAREER] : []),
  ].filter(Boolean);
}

function ensureWeeklyScheduleTemplates(templates) {
  for (let weekday = 0; weekday < 7; weekday += 1) {
    const rows = Array.isArray(templates[weekday]) ? templates[weekday] : [];
    const allowed = new Set(weeklyRowsForWeekday(weekday).map((q) => q.key));
    const filtered = rows.filter((q) => !["gym", "rest", "career_daily"].includes(q.key) || allowed.has(q.key));
    weeklyRowsForWeekday(weekday).forEach((template) => {
      const existing = filtered.find((q) => q.key === template.key);
      if (existing) Object.assign(existing, template, { xp: existing.xp || template.xp });
      else filtered.push({ ...template });
    });
    if (weekday === 2) {
      const wake = filtered.find((q) => q.key === "wake");
      if (wake) Object.assign(wake, WEEKLY_QUESTS.TUESDAY_START, { xp: wake.xp || WEEKLY_QUESTS.TUESDAY_START.xp });
      else filtered.push({ ...WEEKLY_QUESTS.TUESDAY_START });
    }
    filtered.sort((a, b) => (Number.isFinite(a.slot) ? a.slot : 99) - (Number.isFinite(b.slot) ? b.slot : 99));
    templates[weekday] = filtered;
  }
}

function ensureWeeklyScheduleDay(day, weekday) {
  if (!day || !Array.isArray(day.quests)) return;
  const allowed = new Set(weeklyRowsForWeekday(weekday).map((q) => q.key));
  day.quests = day.quests.filter((q) => q.penalty || !["gym", "rest", "career_daily"].includes(q.key) || allowed.has(q.key));
  weeklyRowsForWeekday(weekday).forEach((template, index) => {
    const existing = day.quests.find((q) => q.key === template.key && !q.penalty);
    if (existing) {
      const progress = { id: existing.id, done: !!existing.done, excused: !!existing.excused };
      Object.assign(existing, template, progress, { xp: existing.xp || template.xp });
    } else {
      day.quests.push({ ...template, id: `${day.date}#weekly${index}#${template.key}`, done: false, penalty: false });
    }
  });
  if (weekday === 2) {
    const wake = day.quests.find((q) => q.key === "wake" && !q.penalty);
    if (wake) {
      const progress = { id: wake.id, done: !!wake.done, excused: !!wake.excused };
      Object.assign(wake, WEEKLY_QUESTS.TUESDAY_START, progress, { xp: wake.xp || WEEKLY_QUESTS.TUESDAY_START.xp });
    }
  }
  day.quests.sort((a, b) => {
    const av = Number.isFinite(a.slot) ? a.slot : 99;
    const bv = Number.isFinite(b.slot) ? b.slot : 99;
    return av - bv;
  });
}

function bundledState() {
  return emptyState();
}

export function emptyState() {
  const statXp = {};
  STATS.forEach((s) => (statXp[s] = 0));
  return {
    version: 1,
    templatesVersion: TEMPLATES_VERSION,
    seedsVersion: SEEDS_VERSION,
    hunter: { name: MISSION.hunter, createdAt: null },
    totalXp: 0,
    statXp,
    seenLevel: 1,
    progression: { ...DEFAULT_PROGRESSION },
    templates: JSON.parse(JSON.stringify(DEFAULT_TEMPLATES)),
    days: {},
    routinePlan: JSON.parse(JSON.stringify(DEFAULT_ROUTINE_PLAN)),
    streak: { current: 0, best: 0 },
    cfHistory: [],
    lastRatchet: null,
    gates: SEED_GATES.map((g) => ({ ...g })),
    seasons: [],
    shadows: SEED_SHADOWS.map((s) => ({ ...s })),
    body: {
      weights: [],
      waist: [],
      meals: {},
      water: {},
      sleep: {},
      training: {},
      exNames: {},
      focus: {},
      journal: {},
      nailBiting: {},
      photos: [],
    },
    settings: {
      targets: { ...MISSION.targets },
      ratchetStreak: 8,
      soundOn: true,
      difficulty: "normal",
      /* Governs the earned figures only — what today is worth, what the
         log adds up to. The distance to the next level is never shown, so a
         promotion still arrives rather than being counted down to. */
      showNumbers: true,
      notifyOn: false,
      reminders: DEFAULT_REMINDERS.map((r) => ({ ...r })),
      schedule: JSON.parse(JSON.stringify(DEFAULT_SCHEDULE)),
      focusCaps: FOCUS_TARGETS.map((f) => ({ ...f })),
    },
  };
}

/**
 * Backfill sessions that were trained before the app logged loads. Anything
 * already recorded for that day wins — a seed never overwrites real input.
 */
/**
 * Merge a saved blob over a fresh state. Nested sections are merged one level
 * deeper so a backup written by an older version cannot leave a hole that
 * crashes a screen.
 */
export function hydrate(parsed) {
  const base = emptyState();
  if (!parsed || typeof parsed !== "object") return base;
  const merged = { ...base, ...parsed };
  ["hunter", "progression", "body", "settings", "statXp"].forEach((k) => {
    merged[k] = { ...base[k], ...(parsed[k] || {}) };
  });
  merged.settings.targets = { ...base.settings.targets, ...(parsed.settings?.targets || {}) };
  ["days", "gates", "shadows", "cfHistory"].forEach((k) => {
    if (merged[k] == null) merged[k] = base[k];
  });
  merged.streak = { ...base.streak, ...(parsed.streak || {}) };

  /* Every training entry carries both shapes: `done` for the legacy checklist
     days and `sets` for the days that log real loads. */
  Object.keys(merged.body.training || {}).forEach((dk) => {
    const e = merged.body.training[dk] || {};
    merged.body.training[dk] = {
      ...e,
      done: Array.isArray(e.done) ? e.done : [],
      sets: e.sets && typeof e.sets === "object" ? e.sets : {},
    };
  });
  merged.seedsVersion = SEEDS_VERSION;

  /* Sections that arrived after the first release. A save written before them
     has no key at all, so each needs a floor rather than a shallow merge. */
  if (!Array.isArray(merged.seasons)) merged.seasons = [];

  /* Days written before side quests existed have no extras array, and every
     screen that reads one maps over it. */
  Object.values(merged.days || {}).forEach((day) => {
    if (!Array.isArray(day.extras)) day.extras = [];
  });
  if (!merged.body.focus || typeof merged.body.focus !== "object") merged.body.focus = {};
  if (!merged.body.journal || typeof merged.body.journal !== "object") merged.body.journal = {};
  if (!merged.body.nailBiting || typeof merged.body.nailBiting !== "object") merged.body.nailBiting = {};
  if (!merged.body.exNames || typeof merged.body.exNames !== "object") merged.body.exNames = {};
  if (!DIFFICULTY_KEYS.includes(merged.settings.difficulty)) merged.settings.difficulty = "normal";
  if (typeof merged.settings.showNumbers !== "boolean") merged.settings.showNumbers = true;
  merged.settings.schedule = {
    ...base.settings.schedule,
    ...(parsed.settings?.schedule || {}),
    fixed: Array.isArray(parsed.settings?.schedule?.fixed)
      ? parsed.settings.schedule.fixed
      : base.settings.schedule.fixed,
  };

  /* Reminders merge by id so a new default reminder added in a later release
     appears for existing users, while their edited times and toggles survive. */
  const saved = new Map((parsed.settings?.reminders || []).map((r) => [r.id, r]));
  merged.settings.reminders = DEFAULT_REMINDERS.map((d) => ({ ...d, ...(saved.get(d.id) || {}) }));
  (parsed.settings?.reminders || []).forEach((r) => {
    if (!DEFAULT_REMINDERS.some((d) => d.id === r.id)) merged.settings.reminders.push({ ...r });
  });

  const caps = new Map((parsed.settings?.focusCaps || []).map((c) => [c.id, c]));
  merged.settings.focusCaps = FOCUS_TARGETS.map((f) => ({ ...f, ...(caps.get(f.id) || {}) }));

  /* Tomorrow planning now lives in the compulsory routine panel. Remove it
     from ordinary templates; generated days are converted below and retain
     their completion state. */
  if ((parsed.templatesVersion || 0) < TEMPLATES_VERSION) {
    const privateTemplates = parsed.templates && typeof parsed.templates === "object"
      ? JSON.parse(JSON.stringify(parsed.templates))
      : JSON.parse(JSON.stringify(DEFAULT_TEMPLATES));
    for (let weekday = 0; weekday < 7; weekday += 1) {
      const list = Array.isArray(privateTemplates[weekday]) ? privateTemplates[weekday] : [];
      privateTemplates[weekday] = list.filter((quest) => quest.key !== "plan_tomorrow");
    }

    merged.templates = privateTemplates;
    ensureJobTemplates(merged.templates);
    ensureWeeklyScheduleTemplates(merged.templates);
    merged.templatesVersion = TEMPLATES_VERSION;
  }

  const routineToday = dateKey(new Date());
  merged.routinePlan = validateRoutinePlan(upgradeBuiltInRoutinePlan(parsed.routinePlan));
  merged.settings.reminders = removeRetiredRoutineReminder(merged.settings.reminders, merged.routinePlan);
  Object.entries(merged.days).forEach(([key, day]) => {
    if (key >= routineToday) {
      ensureRoutines(day, merged.routinePlan);
      ensureJobDay(day, new Date(`${key}T12:00:00`).getDay());
      ensureWeeklyScheduleDay(day, new Date(`${key}T12:00:00`).getDay());
    }
    if (key >= FIXED_CLEAR_BAR_FROM) day.bar = CLEAR_THRESHOLD;
  });
  return merged;
}

function storageArea() {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function uuid() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `mn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/* An integrity checksum, not a security primitive. It catches truncation and
   accidental edits without adding a dependency or a paid/network service. */
export function checksum(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

function hasEmbeddedPhotoBytes(value) {
  if (!value) return false;
  if (typeof value === "string") {
    return value.startsWith("data:image/") || value.startsWith("blob:") || value.length > 64_000;
  }
  if (Array.isArray(value)) return value.some(hasEmbeddedPhotoBytes);
  if (typeof value === "object") return Object.values(value).some(hasEmbeddedPhotoBytes);
  return false;
}

export function validateState(candidate) {
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    throw new Error("That file is not a MONARCH backup.");
  }
  if (!candidate.statXp || typeof candidate.statXp !== "object" || Array.isArray(candidate.statXp)) {
    throw new Error("The backup has no valid stat history.");
  }
  if (candidate.days != null && (typeof candidate.days !== "object" || Array.isArray(candidate.days))) {
    throw new Error("The backup has an invalid day log.");
  }
  if (hasEmbeddedPhotoBytes(candidate.body?.photos)) {
    throw new Error("Photo bytes cannot be stored inside monarch.v1. Keep photos as separate files.");
  }

  const normalized = hydrate(candidate);
  const raw = JSON.stringify(normalized);
  if (raw.length > MAX_STATE_BYTES) {
    throw new Error("This save is too large for safe browser storage. Export or remove large attachments first.");
  }
  return { state: normalized, raw, hash: checksum(raw) };
}

function parseObject(raw) {
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid record.");
  return parsed;
}

function cleanHistory(values, stateHash) {
  return [...new Set((Array.isArray(values) ? values : []).filter((x) => typeof x === "string" && x !== stateHash))]
    .slice(-MAX_LINEAGE);
}

function baselineLineage(stateHash) {
  return {
    format: "monarch.lineage",
    version: 1,
    branchId: uuid(),
    revision: 0,
    stateHash,
    parentHash: null,
    history: [],
    updatedAt: new Date().toISOString(),
  };
}

function normalizeLineage(value, stateHash) {
  if (!value || typeof value !== "object" || value.stateHash !== stateHash) {
    return baselineLineage(stateHash);
  }
  return {
    format: "monarch.lineage",
    version: 1,
    branchId: typeof value.branchId === "string" && value.branchId ? value.branchId : uuid(),
    revision: Math.max(0, Number.isFinite(value.revision) ? Math.trunc(value.revision) : 0),
    stateHash,
    parentHash: typeof value.parentHash === "string" ? value.parentHash : null,
    history: cleanHistory(value.history, stateHash),
    updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : new Date().toISOString(),
  };
}

function readLineage(area, stateHash) {
  try {
    return normalizeLineage(parseObject(area?.getItem(META_KEY) || "null"), stateHash);
  } catch {
    return baselineLineage(stateHash);
  }
}

function nextLineage(current, currentHash, nextHash) {
  const base = normalizeLineage(current, currentHash);
  return {
    ...base,
    revision: base.revision + 1,
    stateHash: nextHash,
    parentHash: currentHash,
    history: cleanHistory([...base.history, currentHash], nextHash),
    updatedAt: new Date().toISOString(),
  };
}

function recoveryRecord(raw, meta, hash) {
  return JSON.stringify({
    format: "monarch.recovery",
    version: 1,
    raw,
    hash,
    lineage: meta,
    createdAt: new Date().toISOString(),
  });
}

function verifiedRecovery(raw) {
  const record = parseObject(raw);
  if (record.format !== "monarch.recovery" || typeof record.raw !== "string") {
    throw new Error("Invalid recovery record.");
  }
  if (record.hash !== checksum(record.raw)) throw new Error("Recovery checksum mismatch.");
  const checked = validateState(JSON.parse(record.raw));
  return { ...checked, lineage: normalizeLineage(record.lineage, checked.hash) };
}

function restoreLocalRecord(area, record) {
  area.setItem(KEY, record.raw);
  area.setItem(META_KEY, JSON.stringify(record.lineage));
  area.removeItem(PENDING_KEY);
}

/**
 * Reads monarch.v1 without ever replacing corrupt data with seed/empty state.
 * A verified transaction checkpoint is restored automatically; otherwise
 * callers receive `blocked: true` and writes remain guarded.
 */
export function loadState() {
  const area = storageArea();
  if (!area) {
    return { state: bundledState(), status: "unavailable", blocked: false, meta: null };
  }

  let raw;
  try {
    raw = area.getItem(KEY);
  } catch (error) {
    return { state: bundledState(), status: "unavailable", blocked: true, error, meta: null };
  }

  /* A device with no save of its own opens on the exported log. It is only a
     starting view; the first verified save creates monarch.v1. */
  if (raw == null) {
    try {
      const recovered = verifiedRecovery(area.getItem(PENDING_KEY));
      restoreLocalRecord(area, recovered);
      return { ...recovered, status: "recovered", blocked: false };
    } catch {
      /* There was no complete first-write transaction to recover. */
    }
    return { state: bundledState(), status: "seed", blocked: false, meta: null };
  }

  try {
    const checked = validateState(JSON.parse(raw));
    let meta = readLineage(area, checked.hash);
    const pendingRaw = area.getItem(PENDING_KEY);
    if (pendingRaw) {
      try {
        const pending = parseObject(pendingRaw);
        if (pending.hash === checked.hash) {
          meta = normalizeLineage(pending.lineage, checked.hash);
          area.setItem(META_KEY, JSON.stringify(meta));
        }
        /* A matching marker completed after the live write; a different one
           never committed. Either way the verified live state wins. */
        area.removeItem(PENDING_KEY);
      } catch {
        /* A malformed marker is not evidence against a verified live save. */
      }
    }
    return { ...checked, status: "ok", blocked: false, meta };
  } catch (error) {
    for (const recoveryKey of [LAST_GOOD_KEY, PENDING_KEY]) {
      try {
        const recovered = verifiedRecovery(area.getItem(recoveryKey));
        restoreLocalRecord(area, recovered);
        return { ...recovered, status: "recovered", blocked: false, error };
      } catch {
        /* Try the next independently verified recovery boundary. */
      }
    }
    return {
      state: bundledState(),
      status: "corrupt",
      blocked: true,
      error,
      meta: null,
      corruptRaw: raw,
    };
  }
}

export function load() {
  return loadState().state;
}

export function hasLocalSave() {
  try {
    return storageArea()?.getItem(KEY) !== null;
  } catch {
    return false;
  }
}

let snapshotTimer = null;
function scheduleSnapshot(state, reason, lineage) {
  if (typeof window === "undefined" || typeof indexedDB === "undefined") return;
  clearTimeout(snapshotTimer);
  snapshotTimer = setTimeout(() => {
    createRecoverySnapshot(state, reason, lineage).catch(() => {});
  }, 1500);
}

/**
 * Transactional localStorage adapter. The live key remains exactly monarch.v1
 * and contains the same plain state shape older builds expect. Metadata,
 * staging, and rollback data live under separate keys.
 */
export function saveState(state, options = {}) {
  const area = storageArea();
  if (!area) return { ok: false, code: "unavailable", reason: "Browser storage is unavailable." };

  let checked;
  try {
    checked = validateState(state);
  } catch (error) {
    return { ok: false, code: "invalid", reason: error.message, error };
  }

  let previousRaw = null;
  let previousMetaRaw = null;
  let previousHash = null;
  let previousMeta = null;

  try {
    previousRaw = area.getItem(KEY);
    previousMetaRaw = area.getItem(META_KEY);
    if (previousRaw != null) {
      try {
        const previous = validateState(JSON.parse(previousRaw));
        previousHash = previous.hash;
        previousMeta = readLineage(area, previous.hash);
      } catch (error) {
        if (!options.allowCorruptReplace) {
          return {
            ok: false,
            code: "corrupt-live",
            reason: "The live save is corrupt. Export or restore it before writing new data.",
            error,
          };
        }
      }
    }

    const hasExpectation = options.expectedHash !== undefined;
    if (hasExpectation && (options.expectedHash || null) !== (previousHash || null)) {
      scheduleSnapshot(checked.state, "stale-tab-conflict", options.lineage || null);
      return {
        ok: false,
        code: "conflict",
        reason: "A newer tab or device save exists. This change was not allowed to overwrite it.",
        currentHash: previousHash,
      };
    }

    if (previousHash === checked.hash) {
      return { ok: true, hash: checked.hash, meta: previousMeta, unchanged: true };
    }

    let lineage;
    if (options.lineage) {
      lineage = normalizeLineage(options.lineage, checked.hash);
    } else if (previousHash) {
      lineage = nextLineage(previousMeta, previousHash, checked.hash);
    } else {
      lineage = { ...baselineLineage(checked.hash), revision: 1 };
    }

    const pending = recoveryRecord(checked.raw, lineage, checked.hash);
    area.setItem(PENDING_KEY, pending);
    if (previousRaw != null && previousHash) {
      area.setItem(LAST_GOOD_KEY, recoveryRecord(previousRaw, previousMeta, previousHash));
    }

    area.setItem(KEY, checked.raw);
    const verify = validateState(JSON.parse(area.getItem(KEY)));
    if (verify.hash !== checked.hash) throw new Error("The browser did not verify the written save.");
    area.setItem(META_KEY, JSON.stringify(lineage));
    area.removeItem(PENDING_KEY);
    scheduleSnapshot(checked.state, options.reason || "autosave", lineage);
    return { ok: true, hash: checked.hash, meta: lineage };
  } catch (error) {
    try {
      if (previousRaw == null) area.removeItem(KEY);
      else area.setItem(KEY, previousRaw);
      if (previousMetaRaw == null) area.removeItem(META_KEY);
      else area.setItem(META_KEY, previousMetaRaw);
      area.removeItem(PENDING_KEY);
    } catch {
      /* Keep the original error; loadState still has lastGood as a fallback. */
    }
    return { ok: false, code: "write-failed", reason: "The save failed and the previous state was kept.", error };
  }
}

export function save(state) {
  const current = loadState();
  return saveState(state, { expectedHash: current.hash }).ok;
}

function openRecoveryDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is unavailable."));
      return;
    }
    const request = indexedDB.open(RECOVERY_DB, 1);
    request.onerror = () => reject(request.error || new Error("Could not open recovery storage."));
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(RECOVERY_STORE)) {
        request.result.createObjectStore(RECOVERY_STORE, { keyPath: "sequence", autoIncrement: true });
      }
    };
    request.onsuccess = () => resolve(request.result);
  });
}

function transact(db, mode, work) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(RECOVERY_STORE, mode);
    const store = tx.objectStore(RECOVERY_STORE);
    let result;
    try {
      result = work(store);
    } catch (error) {
      reject(error);
      return;
    }
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error || new Error("Recovery transaction failed."));
    tx.onabort = () => reject(tx.error || new Error("Recovery transaction was aborted."));
  });
}

export async function createRecoverySnapshot(state, reason = "manual", lineage = null) {
  const checked = validateState(state);
  const area = storageArea();
  const meta = normalizeLineage(lineage || readLineage(area, checked.hash), checked.hash);
  const db = await openRecoveryDb();
  try {
    await transact(db, "readwrite", (store) => store.add({
      format: "monarch.snapshot",
      version: 1,
      reason,
      raw: checked.raw,
      hash: checked.hash,
      lineage: meta,
      createdAt: new Date().toISOString(),
    }));

    const records = await new Promise((resolve, reject) => {
      const tx = db.transaction(RECOVERY_STORE, "readonly");
      const req = tx.objectStore(RECOVERY_STORE).getAllKeys();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
    const excess = records.slice(0, Math.max(0, records.length - MAX_SNAPSHOTS));
    if (excess.length) {
      await transact(db, "readwrite", (store) => excess.forEach((key) => store.delete(key)));
    }
    return { ok: true, hash: checked.hash };
  } finally {
    db.close();
  }
}

export async function listRecoverySnapshots(limit = 5) {
  const db = await openRecoveryDb();
  try {
    const records = await new Promise((resolve, reject) => {
      const tx = db.transaction(RECOVERY_STORE, "readonly");
      const req = tx.objectStore(RECOVERY_STORE).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
    return records.sort((a, b) => b.sequence - a.sequence).slice(0, Math.max(0, limit));
  } finally {
    db.close();
  }
}

export function summarizeRecoveryRecord(record, id = "checkpoint") {
  if (!record || typeof record.raw !== "string" || typeof record.hash !== "string") {
    throw new Error("Invalid recovery checkpoint.");
  }
  if (checksum(record.raw) !== record.hash) throw new Error("The recovery checkpoint failed validation.");
  const checked = validateState(JSON.parse(record.raw));
  const dayKeys = Object.keys(checked.state.days || {}).sort();
  return {
    id,
    hash: checked.hash,
    createdAt: typeof record.createdAt === "string" ? record.createdAt : null,
    reason: typeof record.reason === "string" ? record.reason : "verified checkpoint",
    totalXp: Number(checked.state.totalXp) || 0,
    streakCurrent: Number(checked.state.streak?.current) || 0,
    streakBest: Number(checked.state.streak?.best) || 0,
    daysLogged: dayKeys.length,
    lastDate: dayKeys[dayKeys.length - 1] || null,
  };
}

/** Return verified, non-current checkpoints without exposing diary contents. */
export async function listRecoveryCheckpoints(limit = 15) {
  const current = loadState();
  const seen = new Set([current.hash]);
  const out = [];
  try {
    const snapshots = await listRecoverySnapshots(limit);
    for (const entry of snapshots) {
      try {
        const summary = summarizeRecoveryRecord(entry, `snapshot:${entry.sequence}`);
        if (!seen.has(summary.hash)) {
          seen.add(summary.hash);
          out.push(summary);
        }
      } catch {
        /* Invalid snapshots are omitted rather than offered for restoration. */
      }
    }
  } catch {
    /* Fall through to synchronous verified checkpoints. */
  }

  for (const [id, key, reason] of [
    ["preserved-branch", BRANCH_KEY, "preserved branch"],
    ["last-good", LAST_GOOD_KEY, "last verified write"],
  ]) {
    try {
      const fallback = verifiedRecovery(storageArea()?.getItem(key));
      const summary = summarizeRecoveryRecord({ ...fallback, reason }, id);
      if (!seen.has(summary.hash)) {
        seen.add(summary.hash);
        out.push(summary);
      }
    } catch {
      /* This fallback does not exist or failed verification. */
    }
  }
  return out;
}

async function recoveryRecordById(id) {
  if (id === "preserved-branch") return verifiedRecovery(storageArea()?.getItem(BRANCH_KEY));
  if (id === "last-good") return verifiedRecovery(storageArea()?.getItem(LAST_GOOD_KEY));
  const match = /^snapshot:(\d+)$/.exec(id || "");
  if (!match) throw new Error("Choose a valid recovery checkpoint.");
  const db = await openRecoveryDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(RECOVERY_STORE, "readonly");
      const req = tx.objectStore(RECOVERY_STORE).get(Number(match[1]));
      req.onsuccess = () => req.result ? resolve(req.result) : reject(new Error("That recovery checkpoint no longer exists."));
      req.onerror = () => reject(req.error || new Error("Could not read the recovery checkpoint."));
    });
  } finally {
    db.close();
  }
}

export async function restoreRecoveryCheckpoint(id) {
  const record = await recoveryRecordById(id);
  const summary = summarizeRecoveryRecord(record, id);
  const checked = validateState(JSON.parse(record.raw));
  const result = await replaceState(checked.state, {
    allowCorruptReplace: true,
    lineage: record.lineage,
    reason: "chosen-recovery",
  });
  return { ...result, checkpoint: summary };
}

export async function replaceState(state, options = {}) {
  const current = loadState();
  let durableSnapshot = false;
  if (!current.blocked) {
    try {
      await createRecoverySnapshot(current.state, `before-${options.reason || "replace"}`, current.meta);
      durableSnapshot = true;
    } catch {
      /* lastGood below remains the synchronous rollback boundary. */
    }
  }

  if (options.preserveBranch && !current.blocked && !durableSnapshot) {
    try {
      const area = storageArea();
      area.setItem(BRANCH_KEY, recoveryRecord(current.raw, current.meta, current.hash));
      verifiedRecovery(area.getItem(BRANCH_KEY));
    } catch (error) {
      return {
        ok: false,
        code: "branch-not-preserved",
        reason: "The current branch could not be preserved, so the divergent import was cancelled.",
        error,
      };
    }
  }
  const result = saveState(state, {
    expectedHash: current.hash,
    allowCorruptReplace: Boolean(options.allowCorruptReplace),
    lineage: options.lineage,
    reason: options.reason || "replace",
  });
  if (result.ok) {
    try {
      await createRecoverySnapshot(state, `after-${options.reason || "replace"}`, result.meta);
    } catch {
      /* Persistence may be denied/private; local lastGood still permits rollback. */
    }
  }
  return result;
}

export async function restoreLatestSnapshot() {
  const current = loadState();
  let snapshot = null;
  try {
    const snapshots = await listRecoverySnapshots(MAX_SNAPSHOTS);
    snapshot = snapshots.find((entry) => entry.hash !== current.hash) || null;
  } catch {
    /* Fall through to the synchronous recovery records below. */
  }
  if (!snapshot) {
    for (const key of [BRANCH_KEY, LAST_GOOD_KEY]) {
      try {
        const fallback = verifiedRecovery(storageArea()?.getItem(key));
        if (fallback.hash !== current.hash) {
          snapshot = { raw: fallback.raw, hash: fallback.hash, lineage: fallback.lineage };
          break;
        }
      } catch {
        /* Try the next verified local recovery record. */
      }
    }
  }
  if (!snapshot) return { ok: false, code: "none", reason: "No earlier recovery checkpoint exists on this device." };
  if (snapshot.hash !== checksum(snapshot.raw)) {
    return { ok: false, code: "invalid", reason: "The recovery checkpoint failed validation." };
  }
  const checked = validateState(JSON.parse(snapshot.raw));
  return replaceState(checked.state, {
    allowCorruptReplace: true,
    lineage: snapshot.lineage,
    reason: "recovery",
  });
}

export async function requestPersistentStorage() {
  try {
    if (typeof navigator === "undefined" || !navigator.storage) return { status: "unavailable" };
    if (typeof navigator.storage.persisted === "function" && await navigator.storage.persisted()) {
      return { status: "granted" };
    }
    if (typeof navigator.storage.persist !== "function") return { status: "unavailable" };
    return { status: (await navigator.storage.persist()) ? "granted" : "denied" };
  } catch {
    return { status: "unavailable" };
  }
}

export function exportJson(state) {
  const checked = validateState(state);
  const area = storageArea();
  const lineage = readLineage(area, checked.hash);
  return JSON.stringify({
    format: PORTABLE_FORMAT,
    version: PORTABLE_VERSION,
    exportedAt: new Date().toISOString(),
    lineage,
    checksum: checked.hash,
    state: checked.state,
  }, null, 2);
}

export function exportDamagedJson(raw) {
  if (typeof raw !== "string" || !raw) throw new Error("No damaged save is available to export.");
  return raw;
}

export function prepareImport(text, currentState = null) {
  const parsed = JSON.parse(text);
  let candidate;
  let incomingLineage = null;
  let source = "legacy";

  if (parsed?.format === PORTABLE_FORMAT) {
    if (parsed.version !== PORTABLE_VERSION) throw new Error("This MONARCH backup version is not supported.");
    candidate = validateState(parsed.state);
    if (parsed.checksum !== candidate.hash) throw new Error("The backup checksum does not match its contents.");
    incomingLineage = normalizeLineage(parsed.lineage, candidate.hash);
    source = "portable";
  } else {
    candidate = validateState(parsed);
  }

  const current = currentState ? validateState(currentState) : null;
  let relation = "divergent";
  if (current && current.hash === candidate.hash) {
    relation = "identical";
  } else if (current && incomingLineage) {
    const area = storageArea();
    const currentLineage = readLineage(area, current.hash);
    if (incomingLineage.history.includes(current.hash) || incomingLineage.parentHash === current.hash) {
      relation = "descendant";
    } else if (currentLineage.history.includes(candidate.hash) || currentLineage.parentHash === candidate.hash) {
      relation = "older";
    } else if (incomingLineage.branchId === currentLineage.branchId) {
      relation = incomingLineage.revision > currentLineage.revision ? "descendant" : "older";
    }
  }

  return { ...candidate, lineage: incomingLineage, relation, source };
}

export function importJson(text) {
  return prepareImport(text).state;
}




