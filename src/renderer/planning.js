"use strict";

const board = byId("month-board");
const grid = byId("month-grid");
const strip = byId("week-strip");
const preferences = {
  lunar: localStorage.getItem("calendar-lunar") !== "false",
  holidays: localStorage.getItem("calendar-holidays") !== "false",
  onlyDue: false,
};
const sidebarToggle = byId("sidebar-toggle");
function setSidebar(visible) {
  byId("day-panel").hidden = !visible;
  sidebarToggle.setAttribute("aria-expanded", String(visible));
  sidebarToggle.title = visible ? "收起右侧清单" : "展开右侧清单";
  sidebarToggle.setAttribute("aria-label", sidebarToggle.title);
  requestAnimationFrame(updateDecoration);
}
sidebarToggle.onclick = () => setSidebar(byId("day-panel").hidden);
byId("month-today").onclick = () => chooseDay(state.today);

let previousPress;
let adjacentTimer;
document.addEventListener("pointerdown", () => clearTimeout(adjacentTimer), true);
document.addEventListener("keydown", () => clearTimeout(adjacentTimer), true);


async function switchView(month) {
  if (state.saving || controls.calendarButton.disabled) return;
  controls.calendarButton.disabled = byId("single-week").disabled = true;
  closeMenu(false);
  try {
    state.monthMode = await plannerApi.setMonthMode(month);
    board.hidden = !state.monthMode;
    if (!state.monthMode) setSidebar(true);
    document.querySelector(".panel").classList.toggle("expanded", state.monthMode);
    renderPlanning();
    renderList();
  } catch (error) {
    displayError(cleanError(error, "无法调整窗口，请重试。"));
  } finally {
    controls.calendarButton.disabled = byId("single-week").disabled = false;
  }
}

function describeCell(cell) {
  return shortDay(cell.day, "") + " " + weekday(cell.day) + "，待办 " + cell.pending + " 项，完成 " + cell.done + " 项";
}

function dayButton(cell, className) {
  const button = make("button", className);
  button.type = "button";
  button.dataset.day = cell.day;
  button.setAttribute("aria-label", describeCell(cell));
  button.setAttribute("aria-pressed", String(cell.day === state.day));
  if (cell.day === state.today) button.setAttribute("aria-current", "date");
  if (className === "week-day") button.title = describeCell(cell);
  return button;
}

function renderStrip(week, cells) {
  const buttons = week.map((day, index) => {
    if (!day) return make("span");
    const cell = cells.get(day);
    const button = dayButton(cell, "week-day");
    const ring = make("span", "day-ring", String(Number(day.slice(-2))));
    const total = cell.pending + cell.done;
    if (total) ring.style.setProperty("--progress", (cell.done / total) + "turn");
    if (cell.done && !cell.pending) ring.classList.add("finished");
    if (cell.urgent) ring.classList.add("urgent");
    const mark = preferences.holidays ? DayleafAlmanac.holiday(day) : "";
    const note = day === state.today ? "今天" + (mark ? " " + mark : "") : mark;
    button.append(make("span", "", "一二三四五六日"[index]), ring,
      make("span", mark === "班" ? "work" : "", note));
    button.onclick = () => chooseDay(day);
    return button;
  });
  strip.replaceChildren(...buttons);
}

function atPosition(row, x) {
  const rect = row.getBoundingClientRect();
  const col = Math.max(0, Math.min(6, Math.floor(7 * (x - rect.left) / rect.width)));
  return row.children[col].dataset.day;
}

async function selectGridDay(day, quick = false) {
  if (state.saving || !day) return;
  if (day !== state.day || state.loading) await chooseDay(day);
  if (!state.data || state.day !== day) return;
  if (quick) {
    setSidebar(true);
    if (draft && !draft.id && draft.dayFrom !== day) {
      displayError("请先保存或取消底部另一日期的草稿。");
      controls.quickTitle.focus();
      return;
    }
    selectTab("pending");
    beginTask();
  }
}

// Selection rebuilds the grid from a fresh snapshot. Detect the second press
// by date, even if the original button has already been replaced.
function pressCell(event, day) {
  const quick = event.detail && previousPress?.day === day &&
    (event.detail >= 2 || event.timeStamp - previousPress.time < 400);
  previousPress = !quick && event.detail ? { day, time: event.timeStamp } : null;
  // Keep the adjacent-month cell under the pointer until the second click.
  // Otherwise Jan 1 in December's last row would turn into Jan 29.
  clearTimeout(adjacentTimer);
  if (!quick && event.detail && state.day.slice(0, 7) !== day.slice(0, 7)) {
    adjacentTimer = setTimeout(() => selectGridDay(day), 400);
  } else selectGridDay(day, quick);
}

function monthCell(cell, col, overflow) {
  const button = cell ? dayButton(cell, "month-cell") : make("span", "month-cell");
  button.style.gridColumn = col + 1;
  if (!cell) return button;
  const { day, pending } = cell;
  const other = day.slice(0, 7) !== state.day.slice(0, 7);
  if (other) button.classList.add("outside");
  const head = make("span", "cell-top");
  const number = Number(day.slice(-2));
  head.append(make("strong", "", String(number)));
  if (preferences.lunar) head.append(make("span", "lunar", DayleafAlmanac.lunar(day)));
  const mark = preferences.holidays ? DayleafAlmanac.holiday(day) : "";
  if (mark) head.append(make("span", mark === "班" ? "work" : "rest", mark));
  if (pending) head.append(make("span", "day-count", String(pending)));
  button.append(head);
  if (overflow) {
    const extra = make("span", "extra", "+" + overflow);
    extra.title = "另有 " + overflow + " 项，上下滚动浏览，点击打开当天清单";
    head.append(extra);
  }
  button.onclick = e => {
    if (e.target.closest(".extra")) {
      setSidebar(true);
      selectTab("pending");
      return selectGridDay(day);
    }
    pressCell(e, day);
  };
  button.onkeydown = e => {
    const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (offset) {
      e.preventDefault();
      const next = dayOffset(day, offset);
      if (!next) return;
      const neighbor = grid.querySelector('[data-day="' + next + '"]');
      if (neighbor) neighbor.focus();
      else chooseDay(next).then(() => grid.querySelector('[aria-pressed=true]')?.focus());
    } else if (e.key === "Enter" && e.shiftKey) {
      e.preventDefault();
      selectGridDay(day, true);
    }
  };
  return button;
}

function taskBar(row, week, bar) {
  const { start, end, lane, size, task, time, compact, done } = bar;
  const node = make("button", "plan-bar " + (done ? "done" : bar.level));
  node.type = "button";
  node.dataset.task = task.id;
  node.style.gridColumn = (start + 1) + " / " + (end + 1);
  node.style.gridRow = (lane + 2) + " / span " + size;
  node.title = [task.title, bar.detail].filter(Boolean).join(" · ");
  node.setAttribute("aria-label", node.title);
  if (task.duration > 1) {
    node.classList.add("range");
    if (start === 0 && week[0] > task.dayFrom) node.classList.add("continues-left");
    if (end === 7 && week[6] < dayOffset(task.dayFrom, task.duration - 1)) node.classList.add("continues-right");
  }
  node.append(make("span", "bar-name", task.title));
  if (compact || time) {
    const detail = make("span", "bar-clock");
    const condensed = size === 1 && end - start === 1;
    if (condensed) node.classList.add("condensed");
    if (time && (!condensed || !compact)) detail.append(make("span", "bar-time", time));
    if (compact) {
      const brief = compact.replace(/(天|时)\d+[时分]$/, "$1");
      detail.append(make("span", "", condensed ? brief : compact));
    }
    node.append(detail);
  }
  if (size > 1) node.classList.add("stack");
  const sourceDay = e => e.detail ? atPosition(row, e.clientX) :
    week.slice(start, end).includes(state.day) ? state.day : week[start];
  node.onclick = e => {
    previousPress = null;
    const day = sourceDay(e);
    setSidebar(true);
    selectGridDay(day).then(() => {
      if (!state.data || state.day !== day) return;
      expandAncestors(task.parentId);
      selectTab("pending");
      renderList();
      const item = Array.from(controls.taskView.querySelectorAll(".task-row")).find(el => el.dataset.id === task.id);
      item?.scrollIntoView({ block: "nearest" });
      item?.querySelector(".row-title")?.focus({ preventScroll: true });
    });
  };
  if (!done) attachDrag(node, task.id, e => atPosition(row, e.clientX));
  return node;
}

function capacityFor(rows) {
  return Math.max(2, Math.floor((grid.clientHeight / rows - 27) / 19));
}

// Spanning bars are siblings of the date buttons. Resolve the column under
// the pointer even when the wheel is over a bar that began on another day.
function enableDayScroll(row, week, layout, offsets) {
  const lists = new Map();
  function close(col) {
    lists.get(col).remove();
    lists.delete(col);
    const extra = row.children[col].querySelector(".extra");
    extra.textContent = "+" + layout.overflow[col];
    extra.classList.remove("browsing");
  }
  function open(col) {
    const list = make("div", "day-scroll");
    list.dataset.date = week[col];
    list.setAttribute("role", "group");
    list.setAttribute("aria-label", shortDay(week[col], "") + " 任务");
    list.style.gridColumn = (col + 1) + " / " + (col + 2);
    for (const bar of DayleafPlanning.dayList(layout, col)) {
      list.append(taskBar(row, week, bar));
    }
    const extra = row.children[col].querySelector(".extra");
    extra.textContent = "清单";
    extra.classList.add("browsing");
    list.onclick = e => {
      if (e.target === list) pressCell(e, week[col]);
    };
    let fade;
    list.onscroll = () => {
      if (lists.get(col) !== list) return;
      if (list.scrollTop <= 0) return close(col);
      list.classList.add("scrolling");
      clearTimeout(fade);
      fade = setTimeout(() => list.classList.remove("scrolling"), 650);
    };
    row.append(list);
    lists.set(col, list);
    return list;
  }
  week.forEach((day, col) => {
    if (layout.overflow[col] && offsets.has(day)) open(col);
  });
  row.addEventListener("wheel", e => {
    if (e.ctrlKey || !e.deltaY || Math.abs(e.deltaX) > Math.abs(e.deltaY) ||
        document.body.classList.contains("dragging")) return;
    const col = week.indexOf(atPosition(row, e.clientX));
    if (!layout.overflow[col]) return;
    e.preventDefault();
    let list = lists.get(col);
    if (!list && e.deltaY < 0) return;
    clearTimeout(adjacentTimer);
    previousPress = null;
    list ??= open(col);
    const unit = e.deltaMode === 1 ? 19 : e.deltaMode === 2 ? list.clientHeight : 1;
    const step = Math.min(Math.abs(e.deltaY * unit), Math.max(19, list.clientHeight - 19));
    list.scrollTop += Math.sign(e.deltaY) * step;
    // A spanning bar can be hidden by a busy neighbor even if all entries
    // fit in this one column. Keep that list open until an upward gesture.
    if (e.deltaY < 0 && list.scrollTop <= 0) close(col);
  }, { passive: false });
}

function renderBoard(weeks, cells) {
  const date = utcDate(state.day);
  byId("month-heading").firstElementChild.textContent = date.getUTCFullYear() + " 年 " + (date.getUTCMonth() + 1) + " 月";
  byId("month-back").disabled = !monthOffset(state.day, -1);
  byId("month-forward").disabled = !monthOffset(state.day, 1);
  const capacity = capacityFor(weeks.length);
  // Keep the reading position across the periodic countdown refresh.
  const offsets = new Map();
  const month = state.day.slice(0, 7);
  if (grid.dataset.month === month) {
    for (const list of grid.querySelectorAll(".day-scroll")) offsets.set(list.dataset.date, list.scrollTop);
  }
  grid.dataset.month = month;
  const rows = weeks.map(week => {
    const row = make("div", "month-row");
    row.style.setProperty("--lanes", capacity);
    row.classList.toggle("extra-space", grid.clientHeight / weeks.length - capacity * 19 >= 40);
    const layout = DayleafPlanning.packWeek(week, cells, capacity);
    week.forEach((day, col) => row.append(monthCell(cells.get(day), col, layout.overflow[col])));
    for (const bar of layout.visible) row.append(taskBar(row, week, bar));
    if (layout.overflow.some(Boolean)) enableDayScroll(row, week, layout, offsets);
    return row;
  });
  grid.replaceChildren(...rows);
  for (const list of grid.querySelectorAll(".day-scroll")) list.scrollTop = offsets.get(list.dataset.date);
}

function renderPlanning() {
  strip.hidden = !state.showWeek || state.monthMode;
  if (!state.data || (strip.hidden && !state.monthMode) || document.body.classList.contains("dragging")) return;
  const active = document.activeElement;
  const day = active?.dataset.day;
  const weeks = DayleafPlanning.weeksFor(state.day, state.monthMode);
  const cells = DayleafPlanning.project(weeks, state.data.tasks, state.progress, {
    hideDone: state.hideDone, onlyDue: state.monthMode && preferences.onlyDue,
  });
  if (state.monthMode) renderBoard(weeks, cells);
  else renderStrip(weeks[0], cells);
  if (day && !active.isConnected) {
    const root = state.monthMode ? grid : strip;
    root.querySelector('[data-day="' + day + '"]')?.focus({ preventScroll: true });
  }
}

byId("show-week").checked = state.showWeek;
byId("show-week").onchange = e => {
  state.showWeek = e.target.checked;
  localStorage.setItem("show-week", String(state.showWeek));
  renderDate();
  renderPlanning();
};
controls.calendarButton.onclick = () => switchView(true);
byId("single-week").onclick = () => switchView(false);
byId("month-heading").onclick = () => openCalendar();
byId("month-back").onclick = () => chooseDay(monthOffset(state.day, -1));
byId("month-forward").onclick = () => chooseDay(monthOffset(state.day, 1));

for (const [id, key] of [["only-due", "onlyDue"], ["lunar", "lunar"], ["show-holidays", "holidays"]]) {
  const button = byId(id);
  button.setAttribute("aria-pressed", String(preferences[key]));
  button.onclick = () => {
    preferences[key] = !preferences[key];
    if (key === "onlyDue") {
      byId("filter-toggle").classList.toggle("filtered", preferences.onlyDue);
      byId("filter-toggle").title = preferences.onlyDue ? "只看截止 · 月历显示选项" : "月历显示选项";
    }
    button.setAttribute("aria-pressed", String(preferences[key]));
    if (key !== "onlyDue") localStorage.setItem("calendar-" + key, String(preferences[key]));
    renderPlanning();
  };
}
new ResizeObserver(() => {
  if (!state.monthMode || !grid.childElementCount) return;
  renderPlanning();
}).observe(grid);
