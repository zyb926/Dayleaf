"use strict";

const childrenSwitch = byId("move-children");
const dueSwitch = byId("move-due");
const moveNotice = byId("move-notice");
let movePlan;
let noticeTimer;

// All successful writes invalidate the store's single undo slot.
async function writeAction(action) {
  const result = await plannerApi.mutate(action);
  clearTimeout(noticeTimer);
  moveNotice.hidden = true;
  return result;
}

function startMove(id, day, target) {
  if (state.saving || !state.data) return;
  const task = state.data.tasks.find(t => t.id === id);
  if (!task || task.completedOn || task.pausedOn) return;
  const ids = collectDescendants(state.data.parents, id);
  if (draft?.id && ids.has(draft.id)) {
    displayError("请先保存或取消正在编辑的任务，再移动排期。");
    return;
  }
  const children = state.data.tasks.filter(t => t.id !== id && ids.has(t.id) && !t.completedOn && !t.pausedOn);
  movePlan = { task, children, day, target: target || day };
  childrenSwitch.checked = children.length > 0;
  childrenSwitch.parentElement.hidden = !childrenSwitch.checked;
  dueSwitch.checked = false;
  if (target && !task.dueAt && !children.length && task.duration === 1) {
    saveMove();
    return;
  }
  openCalendar("move");
}

function updateMovePreview(target) {
  const { task, children } = movePlan;
  movePlan.target = target;
  const moving = childrenSwitch.checked ? [task, ...children] : [task];
  dueSwitch.parentElement.hidden = !moving.some(t => t.dueAt);
  const delta = inclusiveDays(task.dayFrom, target) - 1;
  const unchanged = delta === 0 && movePlan.day === target;
  let message = "";
  let range = "";
  for (const item of moving) {
    const start = dayOffset(item.dayFrom, delta);
    const end = item.dueAt && !dueSwitch.checked ? item.dueAt.slice(0, 10) :
      start && dayOffset(start, item.duration - 1);
    if (!start || !end) {
      message = "新排期超出支持的日期范围。";
      break;
    }
    if (start > end) {
      message = (item === task ? "新排期" : "子任务") + "晚于原截止日期，请同时平移截止时间。";
      break;
    }
    if (item === task) {
      range = shortDay(start, state.today);
      if (end !== start) range += " – " + shortDay(end, state.today);
      if (item.dueAt) range += " " + item.dueAt.slice(11) + " 截止";
    }
  }
  const preview = byId("move-preview");
  preview.textContent = (range ? range + "  ·  " : "") + task.title;
  preview.title = preview.textContent;
  byId("move-error").textContent = message;
  byId("move-error").hidden = !message;
  byId("move-submit").disabled = unchanged || Boolean(message);
}

function showMoveNotice(id, target, day) {
  moveNotice.querySelector("span").textContent = "已移至 " + shortDay(target, state.today);
  moveNotice.hidden = false;
  byId("view-move").onclick = () => {
    setSidebar(true);
    selectTab("pending");
    chooseDay(target);
  };
  byId("undo-move").onclick = async () => {
    if (state.saving) return;
    if (draft?.id) {
      displayError("请先结束任务编辑，再撤销改期。");
      return;
    }
    state.saving = true;
    try {
      await writeAction({ type: "undoReschedule", id });
      await loadDay(day);
      controls.announcement.textContent = "已撤销改期";
    } catch (error) {
      displayError(cleanError(error, "撤销失败。"));
    } finally {
      state.saving = false;
    }
  };
  noticeTimer = setTimeout(() => { moveNotice.hidden = true; }, 9000);
}

async function saveMove() {
  if (state.saving) return;
  const { task, day, target } = movePlan;
  state.saving = true;
  try {
    await writeAction({ type: "reschedule", id: task.id, day, target,
      includeChildren: childrenSwitch.checked, shiftDeadline: dueSwitch.checked });
    if (controls.datePicker.open) controls.datePicker.close();
    await loadDay();
    showMoveNotice(task.id, target, day);
  } catch (error) {
    const message = cleanError(error, "无法移动任务。");
    if (controls.datePicker.open) {
      byId("move-error").textContent = message;
      byId("move-error").hidden = false;
    } else displayError(message);
  } finally {
    state.saving = false;
  }
}

byId("move-submit").onclick = saveMove;
childrenSwitch.onchange = dueSwitch.onchange = () => updateMovePreview(selectedDay);
byId("move-shortcuts").onclick = e => {
  const index = Array.from(e.currentTarget.children).indexOf(e.target);
  if (index < 0) return;
  const weekdayIndex = (utcDate(state.today).getUTCDay() + 6) % 7;
  moveCalendar(dayOffset(state.today, [0, 1, 7 - weekdayIndex][index]), true);
};

// Pointer capture allows a single continuous gesture across the day list,
// spanning bars and adjacent-month cells without exposing task data to the OS.
function attachDrag(node, id, source) {
  node.classList.add("can-drag");
  let suppress = false;
  node.addEventListener("click", e => {
    if (suppress) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, true);
  node.onpointerdown = down => {
    if (down.button !== 0 || !down.isPrimary || state.loading || state.saving) return;
    suppress = false;
    const day = typeof source === "function" ? source(down) : source;
    let ghost, hover;
    const hit = e => {
      const row = document.elementFromPoint(e.clientX, e.clientY)?.closest(".month-row");
      const target = row && atPosition(row, e.clientX);
      hover?.classList.remove("drop-here");
      hover = target && row.querySelector('[data-day="' + target + '"]');
      hover?.classList.add("drop-here");
      return target;
    };
    const move = e => {
      if (!ghost) {
        if (Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 5) return;
        ghost = make("div", "drag-ghost", state.data.tasks.find(t => t.id === id)?.title);
        document.body.append(ghost);
        document.body.classList.add("dragging");
        suppress = true;
      }
      ghost.style.left = Math.min(e.clientX + 12, innerWidth - ghost.offsetWidth - 8) + "px";
      ghost.style.top = Math.min(e.clientY + 14, innerHeight - ghost.offsetHeight - 8) + "px";
      hit(e);
    };
    const cancel = () => {
      hover?.classList.remove("drop-here");
      ghost?.remove();
      document.body.classList.remove("dragging");
      node.onpointermove = node.onpointerup = node.onlostpointercapture = null;
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("blur", cancel);
      if (node.hasPointerCapture(down.pointerId)) node.releasePointerCapture(down.pointerId);
      setTimeout(() => { suppress = false; }, 0);
    };
    const escape = e => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      cancel();
    };
    node.setPointerCapture(down.pointerId);
    node.onpointermove = move;
    node.onpointerup = e => {
      const target = ghost && hit(e);
      cancel();
      if (target && target !== day) startMove(id, day, target);
    };
    node.onlostpointercapture = cancel;
    window.addEventListener("keydown", escape, true);
    window.addEventListener("blur", cancel);
  };
}
