import React, { useState, useMemo, useEffect, useRef } from "react";
import DatedRoutineForm from "./DatedRoutineForm.jsx";
import QuestPlanPanel, { QuestTrackingSummary } from "./QuestPlanPanel.jsx";
import { isTrackedQuest, questFraction, questEarnedXp, localQuestStamp, QUEST_TRACKING_FROM } from "../questTracking.js";
import { Win, Ico } from "../ui.jsx";
import { routineStreak } from "../routines.js";
import {
  DIFFICULTY, STAT_META, dayChargeableXp,
  dayExtras, rawExtraXp, extraCeiling, dayExtraXp, sideXp,
  SIDE_SIGNIFICANCE, significanceOf,
  shiftKey, parseKey, STATS,
  gradeDay, dayPenalty, escalationAt, projectedPenalty, streakRecovery,
} from "../engine.js";

const WD = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function pretty(k) {
  const d = parseKey(k);
  return `${WD[d.getDay()]} ${d.getDate()} ${MO[d.getMonth()]}`;
}

/* ---------------- side quests ----------------
   Work that was not on the board. Priced by significance first and duration
   second, and capped for the day, so it supplements the board rather than
   becoming a way around it. */

function SideQuests({ day, viewKey, isToday, onAddExtra, onRemoveExtra }) {
  const [title, setTitle] = useState("");
  const [stat, setStat] = useState("INT");
  const [sig, setSig] = useState("useful");
  const [mins, setMins] = useState(60);
  const [open, setOpen] = useState(false);

  const extras = dayExtras(day);
  const raw = rawExtraXp(day);
  const ceiling = extraCeiling(day);
  const credited = dayExtraXp(day);
  const capped = raw > ceiling;

  const preview = useMemo(() => sideXp(sig, mins), [sig, mins]);
  const canAdd = title.trim().length > 0;

  const add = () => {
    if (!canAdd) return;
    onAddExtra(viewKey, { title, stat, sig, mins });
    setTitle("");
    setMins(60);
    setOpen(false);
  };

  return (
    <Win title="Side quests" right={credited ? `+${credited} xp` : `${extras.length || "none"}`}>
      {extras.length === 0 && !open && (
        <p className="faint" style={{ marginTop: 0 }}>
          Anything real you did that the board did not ask for. Worth less than a board quest, and never counted
          against the day you are being graded on.
        </p>
      )}

      {extras.map((x) => (
        <div className="kv" key={x.id}>
          <span>
            {x.title}
            <span className="faint" style={{ fontSize: 10, marginLeft: 6 }}>
              {significanceOf(x.sig).label.toLowerCase()} · {x.mins} min
            </span>
          </span>
          <b style={{ color: STAT_META[x.stat].color }}>
            +{x.xp}
            {isToday && (
              <button
                className="ghost"
                style={{ padding: "0 6px", marginLeft: 8, fontSize: 10, clipPath: "none" }}
                onClick={() => onRemoveExtra(viewKey, x.id)}
                aria-label={`Remove ${x.title}`}
              >
                ×
              </button>
            )}
          </b>
        </div>
      ))}

      {capped && (
        <p className="faint" style={{ color: "var(--gold)", marginBottom: 0, marginTop: 8 }}>
          {raw} logged, {credited} credited. Side work stops at a quarter of the board — past that, the board is what
          needs doing.
        </p>
      )}

      {isToday && !open && (
        <button className="ghost" style={{ marginTop: 10 }} onClick={() => setOpen(true)}>+ Log something</button>
      )}

      {isToday && open && (
        <div style={{ marginTop: 10, borderTop: "1px solid var(--line-soft)", paddingTop: 12 }}>
          <input
            autoFocus
            placeholder="Demat and mutual fund portfolio analysis"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") add(); }}
          />

          <div className="faint" style={{ fontSize: 10, letterSpacing: 1.2, textTransform: "uppercase", margin: "12px 0 5px" }}>
            What it moves
          </div>
          <div className="pill-row">
            {SIDE_SIGNIFICANCE.map((o) => (
              <button key={o.key} className="pill" data-on={sig === o.key} onClick={() => setSig(o.key)}>{o.label}</button>
            ))}
          </div>
          <p className="faint" style={{ fontSize: 10, margin: "5px 0 0" }}>{significanceOf(sig).hint}</p>

          <div className="faint" style={{ fontSize: 10, letterSpacing: 1.2, textTransform: "uppercase", margin: "12px 0 5px" }}>
            Which stat
          </div>
          <div className="pill-row">
            {STATS.map((st) => (
              <button key={st} className="pill" data-on={stat === st} onClick={() => setStat(st)}>{st}</button>
            ))}
          </div>

          <div className="row" style={{ marginTop: 12, alignItems: "flex-end" }}>
            <label className="field" style={{ flex: 1 }}>
              <span>Minutes</span>
              <input
                type="number" min="0" max="600" step="5" value={mins}
                onChange={(e) => setMins(Math.max(0, Math.min(600, +e.target.value || 0)))}
              />
            </label>
            <div style={{ flex: 1, textAlign: "right" }}>
              <div className="stat-num" style={{ fontSize: 26, color: "var(--agi)" }}>+{preview}</div>
              <div className="faint" style={{ fontSize: 10 }}>xp for this</div>
            </div>
          </div>

          <p className="faint" style={{ fontSize: 10, margin: "8px 0 0" }}>
            Significance sets the price. Time barely moves it — otherwise the way to level up would be to work slowly.
          </p>

          <div className="row" style={{ marginTop: 12 }}>
            <button className="ghost" onClick={() => { setOpen(false); setTitle(""); }}>Cancel</button>
            <button className="solid none" disabled={!canAdd} onClick={add}>Log it</button>
          </div>
        </div>
      )}
    </Win>
  );
}

export default function Quests({ state, todayKey, onToggle, onExcuse, onAddExtra, onRemoveExtra, onNailBite, onQuestPlan, onQuestActual, onBinaryActual, onAddDatedRoutine, onRefreshApp, flash }) {
  const [viewKey, setViewKey] = useState(todayKey);
  const prevToday = useRef(todayKey);
  const [now, setNow] = useState(() => localQuestStamp());
  const [expanded, setExpanded] = useState({});
  useEffect(() => {
    if (prevToday.current !== todayKey) {
      const previous = prevToday.current;
      setViewKey((key) => key === previous ? todayKey : key);
      prevToday.current = todayKey;
    }
  }, [todayKey]);
  useEffect(() => {
    const refresh = () => setNow(localQuestStamp());
    const timer = setInterval(refresh, 15000);
    window.addEventListener("focus", refresh);
    return () => { clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, []);
  const day = state.days[viewKey];
  const isToday = viewKey === todayKey;
  const isFuture = viewKey > todayKey;

  if (!day) {
    return (
      <Win title="Quest board" right={pretty(viewKey)}>
        <div className="empty">
          {isFuture
            ? "Tomorrow's quests are written the morning they begin."
            : "No log for this day."}
        </div>
        <div className="row" style={{ marginTop: 12 }}>
          <button className="ghost" onClick={() => setViewKey(shiftKey(viewKey, -1))}>Earlier</button>
          <button className="ghost" onClick={() => setViewKey(todayKey)}>Today</button>
        </div>
      </Win>
    );
  }

  const dailyGrade = gradeDay(day, state.settings.difficulty);
  const avail = dayChargeableXp(day);
  const earned = day.quests
    .filter((q) => !q.excused)
    .reduce((sum, q) => sum + questEarnedXp(q), 0);
  const pct = dailyGrade.ratio * 100;
  const cleared = dailyGrade.grade === "clean" || dailyGrade.grade === "held";
  const routines = day.quests.filter((q) => q.routine && !q.penalty).sort((a, b) => a.slot - b.slot);
  const routinesLeft = routines.filter((q) => !q.done).length;
  const routineRun = routineStreak(state.days, todayKey, state.routinePlan);
  const normal = day.quests.filter((q) => !q.penalty && !q.routine).sort((a, b) => a.slot - b.slot);
  const penalties = day.quests.filter((q) => q.penalty);
  const mode = state.settings.difficulty;
  const numbers = state.settings.showNumbers;
  const grade = gradeDay(day, mode);
  const esc = escalationAt(state.days, viewKey, isToday ? viewKey : null, mode);
  const charge = dayPenalty(day, esc.multiplier, DIFFICULTY[mode || "normal"].depth, mode);
  const owed = charge.byStat;
  const owedTotal = charge.total;
  const previousKey = shiftKey(viewKey, -1);
  const recovery = streakRecovery(state.days, previousKey, mode);
  const missedKeys = new Set(recovery.eligible
    ? state.days[previousKey].quests.filter((q) => !q.done && !q.excused).map((q) => q.key)
    : []);
  const carriedForYesterday = day.quests.filter((q) =>
    q.penalty && missedKeys.has(q.key) &&
    (!q.recoveryFor || q.recoveryFor === previousKey)
  );
  const recoveryKeys = new Set(carriedForYesterday.length
    ? carriedForYesterday.map((q) => q.key)
    : missedKeys);
  const nailLog = state.body.nailBiting || {};
  const nailCount = Number(nailLog[viewKey]) || 0;
  const nailHistory = Array.from({ length: 7 }, (_, index) => {
    const key = shiftKey(viewKey, index - 6);
    return { key, count: Number(nailLog[key]) || 0, label: WD[parseKey(key).getDay()].slice(0, 2) };
  });

  const renderQuestRow = (q) => {
    const tracked = isTrackedQuest(viewKey, q);
    const open = !!expanded[q.id];
    const togglePanel = () => setExpanded((old) => ({ ...old, [q.id]: !old[q.id] }));
    const activate = () => tracked ? togglePanel() : !isFuture && onToggle(viewKey, q.id);
    return <React.Fragment key={q.id}>
    <div
      className="quest"
      data-done={q.done}
      role={tracked ? "button" : "checkbox"}
      aria-expanded={tracked ? open : undefined}
      aria-checked={tracked ? undefined : q.done}
      tabIndex={0}
      onClick={() => !isFuture && activate()}
      onKeyDown={(e) => {
        if ((e.key === "Enter" || e.key === " ") && !isFuture) {
          e.preventDefault();
          activate();
        }
      }}
    >
      <div className="qbox"><Ico.check /></div>
      <div className="qbody">
        <div className="qtitle">{q.title}</div>
        {q.detail && <div className="qdetail">{q.detail}</div>}
        <div className="qmeta">
          <span className="chip" style={{ color: STAT_META[q.stat].color }}>{q.stat}</span>
          {q.required && <span className="chip chip--pen">Compulsory</span>}
          {q.penalty && <span className="chip chip--pen">Penalty</span>}
          {recoveryKeys.has(q.key) && (!q.recoveryFor || q.recoveryFor === previousKey) &&
            <span className="chip chip--pen">Streak catch-up</span>}
          <span className="qxp">{tracked ? `${questEarnedXp(q)}/${q.xp} xp · ${Math.floor(questFraction(q)*100)}%` : `${q.xp} xp`}</span>
          {!q.done && !isFuture && !q.required && (
            <button
              className="ghost"
              style={{ padding: "1px 7px", fontSize: 10, clipPath: "none" }}
              onClick={(e) => { e.stopPropagation(); onExcuse(viewKey, q.id); }}
            >
              Excuse
            </button>
          )}
          {q.excused && <span className="qxp" style={{ color: "var(--text-faint)" }}>excused</span>}
        </div>
      </div>
    </div>
    {tracked && !isFuture && <QuestPlanPanel {...{ q, date: viewKey, now, expanded: open, toggle: togglePanel, onQuestPlan, onQuestActual }} />}
    {q.routine && viewKey >= QUEST_TRACKING_FROM && <div className="quest-plan-panel"><QuestTrackingSummary q={q} date={viewKey} now={now} />{!q.done && !isFuture && <button type="button" className="ghost quest-plan-button" onClick={() => onBinaryActual(viewKey, q.id)}>Record not done</button>}</div>}
    </React.Fragment>;
  };

  return (
    <>
      {routines.length > 0 && (
        <Win title="Compulsory routines" tone={routinesLeft ? undefined : "accent"} right={`${routines.length - routinesLeft}/${routines.length} complete`}>
          <p className="faint" style={{ marginTop: 0 }}>
            Required to clear this day. Most earn 0 XP; tomorrow planning earns 5 XP. These stay on their scheduled date.
          </p>
          {routines.map(renderQuestRow)}
          <p className="faint" style={{ marginBottom: 0 }}>
            Routine streak: {routineRun} days · {Math.min(30, routineRun)}/30 toward a month of consistency.
            {routineRun >= 30 ? " 30-day milestone reached." : ""} No bonus XP enabled.
          </p>
        </Win>
      )}
      <Win title="Nail-biting counter" right={isToday ? "Today" : pretty(viewKey)}>
        <div className="row" style={{ alignItems: "center", gap: 16 }}>
          <div style={{ flex: 1 }}>
            <div className="stat-num" style={{ fontSize: 38 }}>{nailCount}</div>
            <div className="faint">times hand reached mouth</div>
          </div>
          {isToday && (
            <div className="row" style={{ width: "auto", gap: 8 }}>
              <button
                className="ghost"
                style={{ minWidth: 48, padding: "12px 14px" }}
                onClick={() => onNailBite(viewKey, -1)}
                disabled={nailCount === 0}
                aria-label="Undo one nail-biting count"
              >−1</button>
              <button
                className="solid"
                style={{ minWidth: 88, padding: "13px 18px" }}
                onClick={() => onNailBite(viewKey, 1)}
                aria-label="Add one nail-biting count"
              >+1</button>
            </div>
          )}
        </div>
        <div className="row" style={{ gap: 6, marginTop: 16 }} aria-label="Last seven days of nail-biting counts">
          {nailHistory.map((item) => (
            <div key={item.key} style={{ flex: 1, textAlign: "center" }}>
              <div className="faint" style={{ fontSize: 10 }}>{item.label}</div>
              <b style={{ color: item.key === viewKey ? "var(--rune)" : "var(--text)" }}>{item.count}</b>
            </div>
          ))}
        </div>
        <p className="faint" style={{ marginBottom: 0, fontSize: 11 }}>
          Tap +1 as soon as you notice the movement. This is awareness only: no XP and no day penalty.
        </p>
      </Win>
      <Win tone={cleared ? "accent" : undefined} title="Daily quest" right={pretty(viewKey)}>
        {viewKey >= QUEST_TRACKING_FROM && <p className="faint" style={{ marginTop: 0 }}>Plan each quest before 05:00; log actual work before 22:00. Missing entries are marked absent. Late entries remain possible and are labelled late.</p>}
        <div className="xp-row">
          <div className="xp-level stat-num" style={{ fontSize: 26, color: cleared ? "var(--rune)" : "var(--text)" }}>
            {earned}
            <span style={{ fontSize: 14, color: "var(--text-faint)" }}> / {avail} xp</span>
          </div>
          <div className="xp-frac">
            {cleared ? "Day cleared" : routinesLeft && dailyGrade.needed === 0
              ? `${routinesLeft} compulsory routines left`
              : `${dailyGrade.needed} xp to clear${routinesLeft ? " + routines" : ""}`}
          </div>
        </div>
        <div className="bar"><i style={{ width: `${pct}%` }} /></div>

        <div style={{ marginTop: 12 }}>
          {normal.map(renderQuestRow)}
        </div>

        <div className="row" style={{ marginTop: 14 }}>
          <button className="ghost" onClick={() => setViewKey(shiftKey(viewKey, -1))}>Earlier</button>
          {!isToday && <button className="ghost" onClick={() => setViewKey(todayKey)}>Today</button>}
          <button className="ghost" onClick={() => setViewKey(shiftKey(viewKey, 1))} disabled={viewKey >= todayKey}>
            Later
          </button>
        </div>
      </Win>

      {isToday && <Win title="Add or update a dated routine" right="Private">
        <DatedRoutineForm {...{ state, todayKey, onAddDatedRoutine, flash }} />
        <div style={{ marginTop: 16, borderTop: "1px solid var(--line-soft)", paddingTop: 12 }}>
          <button type="button" className="ghost" onClick={onRefreshApp}>Refresh app version (keeps data)</button>
          <p className="faint" style={{ marginBottom: 0 }}>Check for the current app version without clearing the local save.</p>
        </div>
      </Win>}
      {recovery.eligible && (
        <Win tone={recovery.complete ? "accent" : "danger"} title="Keep your streak" right={`${recovery.done}/${recovery.total} caught up`}>
          <p className="faint" style={{ margin: 0 }}>
            {recovery.complete
              ? "Yesterday's missed work is complete. Its place in your streak is restored. Clear today's board to extend the run."
              : carriedForYesterday.length
                ? "Finish every carried Penalty quest from yesterday today to keep that day in your streak."
                : "No separate Penalty quests were carried. Finish the repeated missed tasks today to keep yesterday in your streak."}
            {" "}Yesterday's XP charge and grade remain unchanged.
          </p>
        </Win>
      )}

      {penalties.length > 0 && (
        <Win tone="danger" title="Penalty quests" right={`${penalties.length} carried over`}>
          <p className="faint" style={{ marginTop: 0 }}>
            Left undone yesterday and not already on today's board. Worth one and a half times face value if you clear them today.
          </p>
          {penalties.map(renderQuestRow)}
        </Win>
      )}

      {isToday && owedTotal > 0 && (
        <Win title="At stake" tone="danger" right={`${grade.needed} xp short`}>
          <p className="faint" style={{ marginTop: 0 }}>
            {grade.needed} xp short of clearing the day — {Math.round(grade.ratio * 100)}% of the{" "}
            {Math.round(grade.bar * 100)}% you need. If it ended now it would cost {owedTotal} xp,{" "}
            {charge.days} days of work
            {esc.multiplier > 1 && ` at ${esc.multiplier.toFixed(2)}× escalation`}. Clear the day and it costs
            nothing at all.
          </p>
          {esc.effective > 0 && (
            <p className="faint">
              {esc.lapses} lapse{esc.lapses === 1 ? "" : "s"} in the last fortnight
              {esc.forgiven > 0 && `, ${esc.forgiven} forgiven by clean days`}.
              {esc.multiplier >= 6 && " Escalation is capped."}
            </p>
          )}
        </Win>
      )}

      {!isToday && !isFuture && owedTotal > 0 && (
        <Win title="Charged" tone="danger" right={`−${charge.days} days`}>
          <p className="faint" style={{ marginTop: 0 }}>
            Closed at {Math.round(grade.ratio * 100)}%, under the {Math.round(grade.bar * 100)}% bar, at{" "}
            {esc.multiplier.toFixed(2)}× escalation.
            That cost {owedTotal} xp, or {charge.days} days of work.
          </p>
          {STATS.filter((s) => owed[s] > 0).map((s) => (
            <div className="kv" key={s}>
              <span style={{ color: STAT_META[s].color }}>{s}</span>
              <b className="flagged">−{owed[s]}</b>
            </div>
          ))}
        </Win>
      )}

      {day && (
        <SideQuests
          day={day}
          viewKey={viewKey}
          isToday={isToday}
          onAddExtra={onAddExtra}
          onRemoveExtra={onRemoveExtra}
        />
      )}

      {isToday && state.lastRatchet?.date === todayKey && state.lastRatchet.items?.length > 0 && (
        <Win tone="gold" title="Difficulty raised">
          {state.lastRatchet.items.map((r, i) => (
            <div className="kv" key={i}>
              <span style={{ color: STAT_META[r.stat].color }}>{r.stat}</span>
              <b>{r.from} → {r.to} {r.unit}</b>
            </div>
          ))}
          <p className="faint" style={{ marginBottom: 0, marginTop: 8 }}>
            Five clean runs in a row. The System raised the bar. Adjust the rate in settings if it moved too fast.
          </p>
        </Win>
      )}
    </>
  );
}

