"use strict";

(() => {
  const node = typeof module !== "undefined";
  const dates = node ? require("./dates.js") : { dayOffset, monthOffset, inclusiveDays, timeLabel, deadlineTone };
  const schedule = node ? require("./schedule.js") : DayleafSchedule;

  function weeksFor(day, month) {
    const first = month ? day.slice(0, 8) + "01" : day;
    const offset = (new Date(first + "T00:00:00Z").getUTCDay() + 6) % 7;
    const next = dates.monthOffset(first, 1);
    const length = next ? dates.inclusiveDays(first, next) - 1 : 31;
    const count = month ? Math.ceil((offset + length) / 7) : 1;
    return Array.from({ length: count }, (_, row) =>
      Array.from({ length: 7 }, (_, col) => dates.dayOffset(first, row * 7 - offset + col)));
  }

  function timing(task, now) {
    const label = dates.timeLabel(task, now);
    const level = dates.deadlineTone(task, now);
    const remaining = (task.dueAt ? label?.remaining : label?.text) || "";
    const compact = remaining.replaceAll(" ", "").replace("小时", "时").replace("分钟", "分");
    return { level, compact, time: task.dueAt?.slice(11), detail: task.dueAt
      ? ["截止 " + task.dueAt.replace("T", " "), remaining].filter(Boolean).join(" · ")
      : task.duration > 1 ? ["持续 " + task.duration + " 天", remaining].filter(Boolean).join(" · ") : "" };
  }

  function project(weeks, tasks, parents, { hideDone, onlyDue, now = new Date() }) {
    const days = new Map(weeks.flat().filter(Boolean).map(day => [day, {
      day, ordinal: schedule.dayNumber(day), pending: 0, done: 0, urgent: false, entries: [],
    }]));
    for (const task of tasks) {
      const parent = parents.has(task.id);
      // A parent can carry its own deadline. Show its bar without counting it
      // in addition to its children, just like the daily list.
      if ((parent && !task.dueAt && task.duration === 1) || (onlyDue && !task.dueAt)) continue;
      let clock;
      for (const cell of days.values()) {
        const status = schedule.scheduledStatus(task, cell.day, cell.ordinal);
        if (status === "completed") {
          if (parent) continue;
          cell.done++;
          if (!hideDone) cell.entries.push({ task, done: true });
        } else if (status === "pending" && !task.pausedOn && !task.completedOn) {
          clock ??= timing(task, now);
          if (!parent) cell.pending++;
          cell.urgent ||= clock.level === "urgent";
          cell.entries.push({ task, ...clock });
        }
      }
    }
    return days;
  }

  // One lane spans all consecutive days of a task in this week. A narrow
  // one-day fragment with a countdown gets a second line of its own.
  function packWeek(week, days, capacity) {
    const last = new Map();
    const bars = [];
    const overflow = week.map(() => 0);
    week.forEach((day, col) => {
      for (const entry of days.get(day)?.entries || []) {
        const previous = last.get(entry.task.id);
        if (previous?.end === col) previous.end++;
        else {
          const bar = { ...entry, start: col, end: col + 1 };
          bars.push(bar);
          last.set(entry.task.id, bar);
        }
      }
    });
    function rank(bar) {
      if (bar.done) return 6;
      if (bar.level === "urgent") return bar.time ? 0 : 1;
      if (bar.level === "near") return bar.time ? 2 : 3;
      return bar.task.duration > 1 || bar.time ? 4 : 5;
    }
    bars.sort((a, b) => rank(a) - rank(b) ||
      (a.time && b.time && a.task.dueAt.localeCompare(b.task.dueAt)) ||
      (b.end - b.start) - (a.end - a.start));
    // Reserve one lane per timed entry before using spare lines for details.
    const spare = week.map(day => capacity - (days.get(day)?.entries ?? [])
      .filter(entry => entry.time || entry.compact).length);
    const masks = Array(capacity).fill(0);
    const visible = [], hidden = [];
    for (const bar of bars) {
      const mask = (1 << bar.end) - (1 << bar.start);
      const narrow = bar.end - bar.start === 1 && (bar.time || bar.compact);
      const size = narrow && spare[bar.start] > 0 ? 2 : 1;
      if (size === 2) spare[bar.start]--;
      let lane = 0;
      while (lane + size <= capacity && ((masks[lane] | (size === 2 ? masks[lane + 1] : 0)) & mask)) lane++;
      if (lane + size > capacity) {
        hidden.push(bar);
        for (let i = bar.start; i < bar.end; i++) overflow[i]++;
        continue;
      }
      for (let i = lane; i < lane + size; i++) masks[i] |= mask;
      visible.push({ ...bar, lane, size });
    }
    return { visible, overflow, hidden };
  }

  // Preserve the order the reader saw in the grid, then reveal the omitted bars.
  function dayList(layout, col) {
    const covers = bar => bar.start <= col && col < bar.end;
    return layout.visible.filter(covers).sort((a, b) => a.lane - b.lane)
      .concat(layout.hidden.filter(covers))
      .map(bar => ({ ...bar, start: col, end: col + 1, lane: 0,
        size: bar.time || bar.compact ? 2 : 1 }));
  }

  const api = { weeksFor, project, packWeek, dayList };
  if (node) module.exports = api;
  else globalThis.DayleafPlanning = api;
})();
