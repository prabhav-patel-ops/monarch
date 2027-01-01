import React, { useState } from "react";
import { shiftKey } from "../engine.js";
import { decodeDatedRoutineFragment } from "../routines.js";

export default function DatedRoutineForm({ state, todayKey, onAddDatedRoutine, flash }) {
  const [title, setTitle] = useState("");
  const [start, setStart] = useState(todayKey);
  const [end, setEnd] = useState(() => shiftKey(todayKey, 29));
  const [editKey, setEditKey] = useState("");
  const [privateLink, setPrivateLink] = useState("");
  const editable = (state.routinePlan?.tasks || []).filter((task) => task.localDated && task.end >= todayKey);
  const selected = editable.find((task) => task.key === editKey);
  const select = (key) => {
    setEditKey(key);
    const task = editable.find((item) => item.key === key);
    setTitle(task?.title || "");
    setStart(task && task.start > todayKey ? task.start : todayKey);
    setEnd(task?.end || shiftKey(todayKey,29));
  };
  const submit = (event) => {
    event.preventDefault();
    const id = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().replace(/-/g, "")
      : Date.now().toString(36) + Math.random().toString(36).slice(2);
    onAddDatedRoutine({ version: 1, key: selected?.key || `routine_local_${id}`, title,
      detail: selected?.detail || "", start, end, ...(selected ? { replaceDates: true } : {}) });
  };
  const useLink = () => {
    try {
      const input = privateLink.trim();
      const parsed = input.startsWith("#") ? input : new URL(input);
      if (typeof parsed !== "string" && parsed.origin !== window.location.origin) throw new Error("Use a link from this Monarch app.");
      onAddDatedRoutine(decodeDatedRoutineFragment(typeof parsed === "string" ? parsed : parsed.hash));
    } catch (error) { flash(error.message || "Invalid routine link."); }
  };
  return (
    <div style={{ marginTop: 12 }}>
      <p className="faint">Private daily routine · zero XP · no timed reminder. Ends automatically after the last date.</p>
      <form onSubmit={submit}>
        {editable.length > 0 && <label className="field"><span>Add or adjust dates</span>
          <select value={editKey} onChange={(e) => select(e.target.value)}>
            <option value="">New routine</option>
            {editable.map((task) => <option key={task.key} value={task.key}>{task.title} · {task.end}</option>)}
          </select>
        </label>}
        <label className="field"><span>Routine title</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} readOnly={!!selected} required />
        </label>
        <label className="field"><span>First day</span>
          <input type="date" value={start} onChange={(e) => setStart(e.target.value)} required />
        </label>
        <label className="field"><span>Last day (inclusive)</span>
          <input type="date" min={start} value={end} onChange={(e) => setEnd(e.target.value)} required />
        </label>
        <button className="solid none" type="submit">{selected ? "Update routine dates" : "Add dated routine"}</button>
      </form>
      <label className="field" style={{ marginTop: 14 }}><span>Or paste your private routine link</span>
        <input value={privateLink} onChange={(e) => setPrivateLink(e.target.value)} placeholder="Monarch routine link" spellCheck={false} autoComplete="off" />
      </label>
      <button className="ghost" type="button" disabled={!privateLink.trim()} onClick={useLink}>Review pasted routine</button>
      <p className="faint" style={{ marginBottom: 0 }}>Open your usual installed app before adding. These details are saved to this device only.</p>
    </div>
  );
}
