// Pure date projection shared by the file store and the month grid.
(() => {
  'use strict';

  const DAY_MS = 24 * 60 * 60 * 1000;

  function dayNumber(day) {
    if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day.startsWith('0000')) {
      throw new Error('请选择有效的日期。');
    }

    // UTC is used only to count civil days. The actual current day is local.
    const date = new Date(`${day}T00:00:00Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day) {
      throw new Error('请选择有效的日期。');
    }
    return date.getTime() / DAY_MS;
  }

  function covers(schedule, day, ordinal) {
    const start = dayNumber(schedule.dayFrom);
    return (start <= ordinal && ordinal < start + schedule.duration)
      || schedule.resumedDays.includes(day) || Object.values(schedule.moves).includes(day);
  }

  function paused(schedule, day) {
    return schedule.pauses.some(({ from, until }) => from <= day && day < until);
  }

  function archivedMove(task, day, ordinal) {
    // The newest matching range wins. Legacy moves represent a single day,
    // whereas a reschedule moves the entire range without expanding its dates.
    for (let i = (task.reschedules?.length ?? 0) - 1; i >= 0; i--) {
      const old = task.reschedules[i];
      // Overlapping dates never moved out, even if a later edit shortened the range.
      if (old.target <= day && day <= old.targetEnd) return null;
      if (Object.hasOwn(old.moves, day)) return old.moves[day];
      if (covers(old, day, ordinal) && !paused(old, day)) return old.target;
    }
    return null;
  }

  function movedTo(task, day, ordinal = dayNumber(day)) {
    if (task.completedOn === day) return null;
    if (Object.hasOwn(task.moves, day)) return task.moves[day];
    if (covers(task, day, ordinal)) return null;
    return archivedMove(task, day, ordinal);
  }

  function scheduledStatus(task, day, ordinal = dayNumber(day)) {
    if (task.completedOn === day) return 'completed';
    if (Object.hasOwn(task.moves, day)) return 'moved';
    if (!covers(task, day, ordinal)) return archivedMove(task, day, ordinal) ? 'moved' : null;
    if (task.completedOn !== null && day > task.completedOn) return null;
    if (task.pausedOn !== null && day >= task.pausedOn) return null;
    if (paused(task, day)) return null;
    return 'pending';
  }

  const api = { dayNumber, scheduledStatus, movedTo };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.DayleafSchedule = api;
})();
