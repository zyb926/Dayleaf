const assert = require("node:assert/strict");
const { test } = require("node:test");
const { weeksFor, project, packWeek, dayList } = require("../../src/renderer/planning-model.js");
const { dayOffset } = require("../../src/renderer/dates.js");

const today = "2026-12-31";
const now = new Date(today + "T14:30");
const week = weeksFor(today, false)[0];
function task(id, fields = {}) {
  return { id, dayFrom: today, duration: 1, completedOn: null, pausedOn: null,
    moves: {}, resumedDays: [], pauses: [], ...fields };
}

test("weeks start Monday and calendar cells cross months without shifting the selected date", () => {
  assert.deepEqual(week, ["2026-12-28", "2026-12-29", "2026-12-30", today, "2027-01-01", "2027-01-02", "2027-01-03"]);
  assert.equal(weeksFor("2027-05-01", true).length, 6);
  assert.equal(weeksFor("2028-02-29", true).flat().includes("2028-02-29"), true);
  assert.equal(weeksFor("0001-01-01", true)[0][0], "0001-01-01");
  assert.deepEqual(weeksFor("9999-12-31", true).at(-1).slice(-3), ["9999-12-31", null, null]);
});

test("pending counts exclude containers and historical entries, but independent parent deadlines remain visible", () => {
  const tasks = [
    task("parent", { dueAt: today + "T17:00" }), task("child", { parentId: "parent" }),
    task("done", { completedOn: today }), task("paused", { pausedOn: today }),
    task("history", { pausedOn: "2027-01-01" }), task("moved", { moves: { [today]: "2027-01-03" } }),
  ];
  const parents = new Set(["parent"]);
  const cell = project([week], tasks, parents, { now }).get(today);
  assert.deepEqual([cell.pending, cell.done, cell.urgent], [1, 1, true]);
  assert.deepEqual(cell.entries.map(e => e.task.id), ["parent", "child", "done"]);
  assert.equal(project([week], tasks, parents, { now, hideDone: true }).get(today).entries.length, 2);
  const filtered = project([week], tasks, parents, { now, onlyDue: true }).get(today);
  assert.equal(filtered.entries.length, 1);
  assert.equal(filtered.entries[0].time, "17:00");
  assert.equal(filtered.entries[0].compact, "剩2时30分");
});

test("deadline, date-only duration, late and hidden countdowns honor the task's settings", () => {
  const tasks = [task("due", { dueAt: today + "T14:20" }),
    task("duration", { duration: 3 }), task("last", { dayFrom: "2026-12-30", duration: 2 }),
    task("silent", { duration: 2, showRemaining: false }),
    task("silent-due", { dueAt: today + "T23:59", showRemaining: false })];
  const entries = project([week], tasks, new Set(), { now }).get(today).entries;
  assert.deepEqual(entries.map(e => e.compact), ["已逾期", "剩3天", "最后1天", "", ""]);
  assert.equal(entries[1].level, "near");
  assert.equal(entries[4].time, "23:59");
});

test("a continuous task splits at week boundaries and terminates when completed early", () => {
  const weeks = weeksFor("2027-01-01", true);
  const tasks = [task("span", { duration: 7 })];
  const cells = project(weeks, tasks, new Set(), { now });
  assert.deepEqual(weeks.slice(0, 2).map(w => {
    const { visible: [bar] } = packWeek(w, cells, 3);
    return [bar.start, bar.end, bar.compact];
  }), [[3, 7, "剩7天"], [0, 3, "剩7天"]]);
  tasks[0].completedOn = today;
  const completed = project(weeks, tasks, new Set(), { now });
  assert.equal(completed.get(today).done, 1);
  assert.equal(completed.get("2027-01-01").entries.length, 0);
});

test("calendar bars never overlap, and overflow accounts for every entry in a crowded week", () => {
  const tasks = Array.from({ length: 28 }, (_, i) => task(i, {
    duration: 1 + i % 4, dayFrom: dayOffset(week[0], (i * 3) % 7),
  }));
  tasks.push(task("due", { dueAt: today + "T16:00" }));
  const cells = project([week], tasks, new Set(), { now });
  for (const capacity of [2, 3, 4, 6]) {
    const { visible, overflow } = packWeek(week, cells, capacity);
    assert.ok(visible.some(bar => bar.task.id === "due" && bar.compact === "剩1时30分"));
    week.forEach((day, i) => {
      const rows = new Set();
      const present = visible.filter(b => b.start <= i && b.end > i);
      for (const bar of present) {
        for (let row = bar.lane; row < bar.lane + bar.size; row++) {
          assert.ok(!rows.has(row) && row < capacity);
          rows.add(row);
        }
      }
      assert.equal(present.length + overflow[i], cells.get(day).entries.length);
    });
  }
});

test("two deadlines share a small date cell without displacing the earlier deadline or its countdown", () => {
  const tasks = [task("child", { dueAt: today + "T17:00" }), task("parent", { dueAt: today + "T15:00" })];
  const cells = project([week], tasks, new Set(["parent"]), { now, onlyDue: true });
  const { visible } = packWeek(week, cells, 2);
  assert.deepEqual(visible.map(b => [b.task.id, b.size, b.compact]), [["parent", 1, "剩30分"], ["child", 1, "剩2时30分"]]);
  assert.deepEqual(packWeek(week, cells, 4).visible.map(b => b.size), [2, 2]);
});

test("scrolling one date keeps visible order, includes hidden tasks and leaves spans intact", () => {
  const tasks = [task("span", { duration: 4 }), task("due", { dueAt: today + "T17:00" }),
    task("next", { dayFrom: "2027-01-01" }), task("walk"), task("done", { completedOn: today })];
  const cells = project([week], tasks, new Set(), { now });
  const layout = packWeek(week, cells, 3);
  const before = structuredClone(layout);
  const items = dayList(layout, 3);
  assert.equal(layout.overflow[3], 2);
  assert.deepEqual(items.map(item => item.task.id), ["due", "span", "walk", "done"]);
  assert.ok(items.every(item => item.start === 3 && item.end === 4));
  assert.equal(items[1].compact, "剩4天");
  assert.equal(items[0].time, "17:00");
  assert.ok(items.at(-1).done);
  assert.deepEqual(dayList(layout, 4).map(item => item.task.id), ["next", "span"]);
  assert.deepEqual(layout, before);
});

test("date list reveals a cross-day entry blocked by another day and respects filters", () => {
  const tasks = [task("span", { duration: 3 }), task("first", { dueAt: today + "T12:00" }),
    task("second", { dueAt: today + "T16:00" }), task("done", { completedOn: today })];
  for (const onlyDue of [false, true]) {
    const cells = project([week], tasks, new Set(), { now, onlyDue, hideDone: true });
    const layout = packWeek(week, cells, 2);
    assert.deepEqual(dayList(layout, 4).map(b => b.task.id), onlyDue ? [] : ["span"]);
    assert.equal(layout.overflow[4], onlyDue ? 0 : 1);
    assert.deepEqual(dayList(layout, 3).map(b => b.task.id),
      onlyDue ? ["first", "second"] : ["first", "second", "span"]);
  }
});
