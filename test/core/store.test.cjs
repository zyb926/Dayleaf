const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createStore, countPending } = require('../../src/core/store.cjs');

// Node's test runner isolates this file in its own process.
process.env.TZ = 'America/New_York';

function fixture(t, today = '2026-12-11') {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(`${today}T12:00:00`) });
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dayperch-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'data', 'tasks.json');
  return { store: createStore(file), file };
}

function task(store, title, dayFrom, duration = 1, parentId = null) {
  return store.mutate({ type: 'create', kind: 'task', title, parentId, dayFrom, duration });
}

function rows(store, day) {
  return store.getDay(day).items.map(({ id, status }) => [id, status]);
}

test('civil schedule includes every selected date across daylight saving time', (t) => {
  const { store } = fixture(t);
  t.mock.timers.setTime(Date.parse('2026-03-09T02:00:00Z'));

  const id = task(store, '跨三天', '2026-03-07', 3);
  assert.equal(store.getDay('2026-03-09').today, '2026-03-08');
  assert.deepEqual(rows(store, '2026-03-06'), []);
  assert.equal(store.getDay('2026-03-07').items[0].canMove, true);
  assert.deepEqual(rows(store, '2026-03-08'), [[id, 'pending']]);
  assert.deepEqual(rows(store, '2026-03-09'), [[id, 'pending']]);
  assert.deepEqual(rows(store, '2026-03-10'), []);
  assert.throws(() => store.getDay('2026-02-29'), /有效的日期/);
  assert.throws(() => task(store, '无效日期', '2026-03-7'), /有效的日期/);
  assert.throws(() => task(store, '无效天数', '2026-03-07', 0), /持续天数/);
  assert.throws(() => task(store, '日期越界', '9999-12-31', 2), /持续天数/);
  assert.throws(() => task(store, '  ', '2026-03-07'), /名称/);
});

test('moving a past occurrence is idempotent and retains its original parent and other dates', (t) => {
  const { store, file } = fixture(t);
  const group = store.mutate({ type: 'create', kind: 'group', title: '课题' });
  const parent = task(store, '整理文献', '2026-12-10', 1, group);
  const child = task(store, '整理笔记', '2026-12-09', 4, parent);
  const move = { type: 'moveToToday', id: child, day: '2026-12-09' };

  store.mutate(move);
  const saved = fs.readFileSync(file, 'utf8');
  store.mutate(move);
  assert.equal(fs.readFileSync(file, 'utf8'), saved);
  assert.deepEqual(store.getDay('2026-12-09').items, [{
    id: child,
    title: '整理笔记',
    kind: 'task',
    parentId: parent,
    dayFrom: '2026-12-09',
    duration: 4,
    status: 'moved',
    actionable: false,
    canMove: false,
    movedTo: '2026-12-11',
  }]);
  assert.deepEqual(store.getDay('2026-12-11').parents, [
    { id: group, title: '课题', kind: 'group', parentId: null },
    { id: parent, title: '整理文献', kind: 'task', parentId: group },
    { id: child, title: '整理笔记', kind: 'task', parentId: parent },
  ]);
  assert.deepEqual(rows(store, '2026-12-10'), [[parent, 'pending'], [child, 'pending']]);
  assert.deepEqual(rows(store, '2026-12-11'), [[child, 'pending']]);
  assert.deepEqual(rows(store, '2026-12-12'), [[child, 'pending']]);
  assert.throws(() => task(store, '第四级', '2026-12-11', 1, child), /最多支持三级/);
  assert.throws(() => task(store, '无上级', '2026-12-11', 1, 'unknown'), /找不到所选上级/);
  assert.throws(() => store.mutate({ ...move, day: '2026-12-11' }), /过去/);

  t.mock.timers.setTime(Date.parse('2026-12-13T12:00:00-05:00'));
  store.mutate(move);
  assert.equal(store.getDay('2026-12-09').items[0].movedTo, '2026-12-11');
  store.mutate({ ...move, day: '2026-12-11' });
  assert.deepEqual(rows(store, '2026-12-13'), [[child, 'pending']]);
  assert.equal(store.getDay('2026-12-11').items[0].movedTo, '2026-12-13');
});

test('backdated completion cuts off later dates and reopen restores the schedule', (t) => {
  const { store } = fixture(t);
  const id = task(store, '阅读', '2026-12-08', 6);
  const child = task(store, '做笔记', '2026-12-11', 3, id);

  assert.throws(() => store.mutate({ type: 'complete', id, day: '2026-12-12' }), /未来/);
  assert.throws(() => store.mutate({ type: 'complete', id, day: '2026-12-07' }), /没有可操作/);
  store.mutate({ type: 'complete', id, day: '2026-12-09' });

  const earlyRow = store.getDay('2026-12-08').items[0];
  assert.equal(earlyRow.status, 'pending');
  assert.equal(earlyRow.canMove, false);
  assert.equal(earlyRow.actionable, false);
  assert.deepEqual(rows(store, '2026-12-09'), [[id, 'completed']]);
  assert.deepEqual(rows(store, '2026-12-10'), []);
  assert.deepEqual(rows(store, '2026-12-11'), [[child, 'pending']]);
  assert.deepEqual(rows(store, '2026-12-13'), [[child, 'pending']]);
  assert.throws(() => store.mutate({ type: 'moveToToday', id, day: '2026-12-08' }), /没有可操作/);
  assert.throws(() => store.mutate({ type: 'reopen', id, day: '2026-12-08' }), /没有可撤销/);

  store.mutate({ type: 'reopen', id, day: '2026-12-09' });
  assert.equal(store.getDay('2026-12-08').items[0].canMove, true);
  assert.deepEqual(rows(store, '2026-12-11'), [[id, 'pending'], [child, 'pending']]);
  assert.deepEqual(rows(store, '2026-12-13'), [[id, 'pending'], [child, 'pending']]);
});

test('pausing from a future row starts today and resuming leaves the elapsed pause in history', (t) => {
  const { store } = fixture(t);
  const id = task(store, '分批处理', '2026-12-09', 8);
  const move = { type: 'moveToToday', id, day: '2026-12-09' };
  store.mutate(move);

  store.mutate({ type: 'pause', id, day: '2026-12-13' });
  assert.deepEqual(rows(store, '2026-12-09'), [[id, 'moved'], [id, 'paused']]);
  assert.deepEqual(rows(store, '2026-12-10'), [[id, 'pending'], [id, 'paused']]);
  assert.equal(store.getDay('2026-12-10').items[0].actionable, false);
  assert.deepEqual(rows(store, '2026-12-11'), [[id, 'paused']]);
  assert.deepEqual(rows(store, '2026-12-17'), [[id, 'paused']]);
  assert.throws(() => store.mutate({ type: 'complete', id, day: '2026-12-10' }), /没有可操作/);

  t.mock.timers.setTime(Date.parse('2026-12-14T12:00:00-05:00'));
  store.mutate({ type: 'resume', id });
  assert.deepEqual(rows(store, '2026-12-09'), [[id, 'moved']]);
  assert.deepEqual(rows(store, '2026-12-10'), [[id, 'pending']]);
  assert.deepEqual(rows(store, '2026-12-11'), []);
  assert.deepEqual(rows(store, '2026-12-13'), []);
  assert.deepEqual(rows(store, '2026-12-14'), [[id, 'pending']]);
  assert.deepEqual(rows(store, '2026-12-16'), [[id, 'pending']]);
  assert.deepEqual(rows(store, '2026-12-17'), []);
  assert.throws(() => store.mutate({ type: 'resume', id }), /没有暂缓/);
});

test('resuming an expired one-day task creates a current occurrence', (t) => {
  const { store } = fixture(t);
  const id = task(store, '预约', '2026-12-10');
  store.mutate({ type: 'pause', id, day: '2026-12-10' });
  assert.deepEqual(rows(store, '2026-12-10'), [[id, 'pending'], [id, 'paused']]);

  store.mutate({ type: 'resume', id });
  assert.deepEqual(rows(store, '2026-12-10'), [[id, 'pending']]);
  assert.deepEqual(rows(store, '2026-12-11'), [[id, 'pending']]);
  assert.deepEqual(rows(store, '2026-12-12'), []);
  store.mutate({ type: 'complete', id, day: '2026-12-11' });
  assert.deepEqual(rows(store, '2026-12-11'), [[id, 'completed']]);
});

test('a failed atomic replacement keeps the previous state readable', (t) => {
  const { store, file } = fixture(t);
  assert.deepEqual(store.getDay('2026-12-11').parents, []);
  const id = task(store, '原有任务', '2026-12-11');
  const saved = fs.readFileSync(file, 'utf8');

  const rename = t.mock.method(fs, 'renameSync', () => {
    throw new Error('simulated replacement failure');
  });
  assert.throws(() => store.mutate({ type: 'complete', id, day: '2026-12-11' }), /replacement failure/);
  assert.equal(fs.readFileSync(file, 'utf8'), saved);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['tasks.json']);
  assert.deepEqual(rows(createStore(file), '2026-12-11'), [[id, 'pending']]);

  rename.mock.restore();
  createStore(file).mutate({ type: 'complete', id, day: '2026-12-11' });
  assert.deepEqual(rows(store, '2026-12-11'), [[id, 'completed']]);
});

test('an unreadable save is not silently replaced with a new plan', (t) => {
  const { store, file } = fixture(t);
  task(store, '原有任务', '2026-12-11');
  const corruptData = '{ incomplete data';
  fs.writeFileSync(file, corruptData, 'utf8');
  assert.throws(() => store.getDay('2026-12-11'), /无法读取/);
  assert.throws(() => task(store, '新增任务', '2026-12-11'), /无法读取/);
  assert.equal(fs.readFileSync(file, 'utf8'), corruptData);
});

test('updating entries validates hierarchy depth, cycles, and schedules', (t) => {
  const { store } = fixture(t);
  const groupA = store.mutate({ type: 'create', kind: 'group', title: '版本规划' });
  const groupB = store.mutate({ type: 'create', kind: 'group', title: '用户研究' });
  const parent = task(store, '梳理需求', '2026-12-11', 2, groupA);
  const child = task(store, '核对结论', '2026-12-11', 1, parent);

  store.mutate({ type: 'update', id: groupA, title: '核心规划' });
  store.mutate({ type: 'update', id: parent, title: '梳理下版本需求', dayFrom: '2026-12-12', duration: 3, parentId: groupB });

  const day12 = store.getDay('2026-12-12');
  assert.equal(day12.parents.find((p) => p.id === groupA).title, '核心规划');
  const updatedParent = day12.items.find((i) => i.id === parent);
  assert.equal(updatedParent.title, '梳理下版本需求');
  assert.equal(updatedParent.parentId, groupB);
  assert.equal(updatedParent.duration, 3);

  assert.throws(() => store.mutate({ type: 'update', id: parent, parentId: parent }), /自身或子项/);
  assert.throws(() => store.mutate({ type: 'update', id: parent, parentId: child }), /自身或子项/);
  assert.throws(() => store.mutate({ type: 'update', id: groupB, parentId: groupA }), /最多支持三级/);
  assert.throws(() => store.mutate({ type: 'update', id: parent, title: '   ' }), /名称/);
  assert.throws(() => store.mutate({ type: 'update', id: parent, duration: 0 }), /持续天数/);
});

test('ungroup removes a group outside the selected day and preserves the entire task history on restart', (t) => {
  const { store, file } = fixture(t);
  const group = store.mutate({ type: 'create', kind: 'group', title: '旧分组' });
  const completed = task(store, '已考科目', '2026-11-11', 1, group);
  store.mutate({ type: 'complete', id: completed, day: '2026-11-11' });
  const paused = task(store, '暂缓任务', '2026-12-11', 1, group);
  store.mutate({ type: 'pause', id: paused, day: '2026-12-11' });
  const sub = store.mutate({ type: 'create', kind: 'group', title: '考试', parentId: group });
  const future = task(store, '考试通知', '2027-01-01', 2, sub);
  store.mutate({ type: 'update', id: future, dueAt: '2027-01-02T15:00', remindBefore: 30 });
  const before = store.getDay('2026-12-11').tasks;
  store.mutate({ type: 'ungroup', id: group });
  const reloaded = createStore(file);
  const snapshot = reloaded.getDay('2026-12-11');
  assert.equal(snapshot.parents.some(p => p.id === group), false);
  assert.equal(snapshot.parents.find(p => p.id === sub).parentId, null);
  assert.deepEqual(snapshot.tasks, before.map(t => t.parentId === group ? { ...t, parentId: null } : t));
  assert.equal(reloaded.getDay('2026-11-11').items.find(t => t.id === completed).status, 'completed');
  assert.equal(snapshot.items.find(t => t.id === paused).status, 'paused');
  assert.equal(reloaded.getDay('2027-01-02').items.find(t => t.id === future).parentId, sub);
});

test('ungroup promotes only direct children and refuses stale IDs or task IDs', (t) => {
  const { store, file } = fixture(t);
  const parentId = store.mutate({ type: 'create', kind: 'group', title: '学校' });
  const id = store.mutate({ type: 'create', kind: 'group', title: '旧分组', parentId });
  const child = task(store, '体检', '2026-12-11', 1, id);
  const other = store.mutate({ type: 'create', kind: 'group', title: '旧分组' });
  store.mutate({ type: 'ungroup', id });
  assert.equal(store.getDay('2026-12-11').items[0].parentId, parentId);
  const saved = fs.readFileSync(file, 'utf8');
  assert.throws(() => store.mutate({ type: 'ungroup', id }), /找不到/);
  assert.throws(() => store.mutate({ type: 'ungroup', id: child }), /找不到/);
  assert.equal(fs.readFileSync(file, 'utf8'), saved);
  store.mutate({ type: 'ungroup', id: other });
  assert.deepEqual(store.getDay('2026-12-11').parents.map(p => p.id), [parentId, child]);
});

test('deleting a group or parent task cascades cleanly to descendants', (t) => {
  const { store } = fixture(t);
  const group = store.mutate({ type: 'create', kind: 'group', title: '临时分组' });
  const parent = task(store, '父任务', '2026-12-11', 1, group);
  const child = task(store, '子任务', '2026-12-11', 1, parent);
  const standalone = task(store, '独立任务', '2026-12-11', 1);

  store.mutate({ type: 'delete', id: group });
  const today = store.getDay('2026-12-11');
  assert.deepEqual(today.items.map((i) => i.id), [standalone]);
  assert.deepEqual(today.parents.map((p) => p.id), [standalone]);
  assert.throws(() => store.mutate({ type: 'delete', id: child }), /找不到/);
});

test('legacy v1 data gains display defaults without rewriting the file or changing old rows', (t) => {
  const { store, file } = fixture(t);
  const entry = {
    id: 'legacy', title: '已有任务', kind: 'task', parentId: null, dayFrom: '2026-12-10', duration: 1,
    completedOn: null, pausedOn: null, pauses: [], resumedDays: [], moves: {},
  };
  fs.mkdirSync(path.dirname(file));
  const original = JSON.stringify({ version: 1, entries: [entry] });
  fs.writeFileSync(file, original);

  const today = store.getDay('2026-12-11');
  assert.deepEqual(today.items, []);
  assert.deepEqual(today.tasks, [{ ...entry, dueAt: null, showRemaining: true, remindBefore: null }]);
  const day = store.getDay(entry.dayFrom);
  assert.deepEqual(day.parents, [{ id: 'legacy', title: '已有任务', kind: 'task', parentId: null }]);
  assert.deepEqual(day.items, [{
    ...day.parents[0], dayFrom: entry.dayFrom, duration: 1, status: 'pending', actionable: true, canMove: true,
  }]);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  store.mutate({ type: 'update', id: entry.id, title: '改名' });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { version: 1, entries: [{ ...entry, title: '改名' }] });
});

test('deadline and reminder edits retain local time across DST and preserve unrelated task history', (t) => {
  const { store, file } = fixture(t);
  const options = { dueAt: '2026-03-09T00:01', showRemaining: false, remindBefore: 0 };
  const id = store.mutate({
    type: 'create', kind: 'task', title: '截止', dayFrom: '2026-03-07', duration: 3, ...options,
  });
  store.mutate({ type: 'update', id, title: '改名' });
  store.mutate({ type: 'moveToToday', id, day: '2026-03-07' });
  const reloaded = createStore(file);
  for (const day of ['2026-03-07', '2026-03-08', '2026-03-09', '2026-12-11']) {
    const { dueAt, showRemaining, remindBefore } = reloaded.getDay(day).items[0];
    assert.deepEqual({ dueAt, showRemaining, remindBefore }, options);
  }
  const update = { type: 'update', id, dayFrom: '2026-10-31', dueAt: '2026-11-02T23:59', showRemaining: true };
  for (const remindBefore of [15, 30, 60, null]) {
    store.mutate({ ...update, remindBefore });
    assert.equal(store.getDay('2026-11-02').items[0].remindBefore, remindBefore);
  }
  store.mutate({ type: 'update', id, remindBefore: 15 });
  store.mutate({ type: 'update', id, dueAt: null });
  const [edited] = store.getDay('2026-11-03').tasks;
  assert.equal(edited.dueAt, null);
  assert.equal(edited.remindBefore, null);
  assert.equal(edited.showRemaining, true);
  assert.deepEqual(edited.moves, { '2026-03-07': '2026-12-11' });
});

test('invalid deadlines, reminder offsets and display options never alter an existing entry', (t) => {
  const { store, file } = fixture(t);
  const create = {
    type: 'create', kind: 'task', title: '截止', dayFrom: '2026-03-07', duration: 2, dueAt: '2026-03-08T03:00',
  };
  const id = store.mutate(create);
  const saved = fs.readFileSync(file, 'utf8');
  for (const invalid of [
    { dueAt: '2026-03-08T02:30' }, { dueAt: '2026-03-07T23:59' }, { dueAt: '2026-03-09T00:00' },
    { dueAt: '2026-02-29T08:00' }, { dueAt: '2026-03-08T3:00' }, { dueAt: '2026-03-08T24:00' },
    { dueAt: '2026-03-08T03:60' }, { dueAt: '2026-03-08T03:00Z' }, { dueAt: '2026-03-08T03:00:00' },
    { dueAt: '' }, { dueAt: 0 }, { duration: 1 }, { dayFrom: '2026-03-06' },
    { showRemaining: 1 }, { showRemaining: null }, { remindBefore: '15' }, { remindBefore: false },
    { remindBefore: 5 }, { remindBefore: -15 }, { dueAt: null, remindBefore: 0 },
  ]) {
    assert.throws(() => store.mutate({ ...create, ...invalid }), /截止|日期|提醒|剩余/);
    assert.throws(() => store.mutate({ type: 'update', id, title: '误改', ...invalid }), /截止|日期|提醒|剩余/);
  }
  assert.equal(fs.readFileSync(file, 'utf8'), saved);
});

test('ancestors use the latest completion across days, even when tasks are reparented out of order', (t) => {
  const { store, file } = fixture(t);
  const day = '2026-12-11';
  const middle = task(store, '中层', '2026-12-08', 5);
  const leaf = task(store, '子任务', day, 1, middle);
  const root = task(store, '上级', '2026-12-08');
  store.mutate({ type: 'update', id: middle, parentId: root });
  const past = task(store, '过去任务', '2026-12-09', 1, root);
  store.mutate({ type: 'complete', id: leaf, day });
  assert.deepEqual(store.getDay(day).tasks.map((item) => item.completedOn), [day, day, null, null]);
  store.mutate({ type: 'complete', id: past, day: '2026-12-09' });

  const snapshot = createStore(file).getDay(day);
  assert.deepEqual(snapshot.items.map((item) => [item.id, item.status, item.autoCompleted]), [
    [middle, 'completed', true], [leaf, 'completed', undefined], [root, 'completed', true],
  ]);
  assert.deepEqual(snapshot.tasks.map((item) => item.completedOn), [day, day, day, '2026-12-09']);
  assert.equal(store.getDay('2026-12-08').items[1].actionable, false);
  assert.deepEqual(rows(store, '2026-12-12'), []);
  assert.throws(() => store.mutate({ type: 'reopen', id: root, day }), /子任务/);
  assert.throws(() => store.mutate({ type: 'complete', id: middle, day: '2026-12-09' }), /子任务/);
  store.mutate({ type: 'reopen', id: leaf, day });
  assert.deepEqual(store.getDay(day).tasks.map((item) => item.completedOn), [null, null, null, '2026-12-09']);
  assert.deepEqual(rows(store, '2026-12-12'), [[middle, 'pending']]);
  assert.equal(store.getDay('2026-12-08').items[1].actionable, true);
});

test('new, paused, future, moved and removed descendants affect completion through groups', (t) => {
  const { store } = fixture(t);
  const day = '2026-12-11';
  const root = task(store, '上级', day);
  const group = store.mutate({ type: 'create', kind: 'group', title: '分组', parentId: root });
  const child = task(store, '子任务', day, 1, group);
  const completion = () => store.getDay(day).tasks[0].completedOn;
  store.mutate({ type: 'complete', id: child, day });
  assert.equal(completion(), day);
  const future = task(store, '未来任务', '2026-12-12', 1, group);
  assert.equal(completion(), null);
  store.mutate({ type: 'pause', id: future, day: '2026-12-12' });
  assert.equal(completion(), null);
  assert.equal(store.getDay(day).tasks[2].pausedOn, day);
  store.mutate({ type: 'resume', id: future });
  assert.equal(completion(), null);
  store.mutate({ type: 'update', id: future, parentId: null });
  assert.equal(completion(), day);
  store.mutate({ type: 'update', id: future, parentId: root });
  assert.equal(completion(), null);
  store.mutate({ type: 'delete', id: future });
  assert.equal(completion(), day);
  store.mutate({ type: 'delete', id: child });
  assert.equal(completion(), null);
  assert.equal(countPending(store.getDay(day)), 1);
});

test('manual completion remains independent and never masks an unfinished grandchild', (t) => {
  const { store } = fixture(t);
  const day = '2026-12-11';
  const root = task(store, '上级', day);
  const middle = task(store, '中层', '2026-12-10', 2, root);
  const leaf = task(store, '子任务', day, 1, middle);
  store.mutate({ type: 'complete', id: middle, day: '2026-12-10' });
  assert.deepEqual(rows(store, day), [[root, 'pending'], [leaf, 'pending']]);
  store.mutate({ type: 'complete', id: leaf, day });
  assert.deepEqual(rows(store, day), [[root, 'completed'], [leaf, 'completed']]);
  assert.equal(store.getDay(day).tasks[1].completedOn, '2026-12-10');
  store.mutate({ type: 'reopen', id: leaf, day });
  assert.deepEqual(rows(store, '2026-12-10'), [[middle, 'completed']]);
  assert.deepEqual(rows(store, day), [[root, 'pending'], [leaf, 'pending']]);
  store.mutate({ type: 'reopen', id: middle, day: '2026-12-10' });
  store.mutate({ type: 'pause', id: middle, day });
  store.mutate({ type: 'complete', id: leaf, day });
  assert.deepEqual(rows(store, day), [[root, 'pending'], [middle, 'paused'], [leaf, 'completed']]);
  store.mutate({ type: 'resume', id: middle });
  assert.deepEqual(rows(store, day), [[root, 'completed'], [middle, 'completed'], [leaf, 'completed']]);
});

test('launcher counts only open pending leaves, including moved tasks on the target day', (t) => {
  const { store } = fixture(t);
  const day = '2026-12-11';
  const root = task(store, '上级', day);
  const group = store.mutate({ type: 'create', kind: 'group', title: '分组', parentId: root });
  const leaf = task(store, '未来', '2026-12-12', 1, group);
  const middle = task(store, '独立分支', day, 1, root);
  const past = task(store, '过去', '2026-12-09', 1, middle);
  const solo = task(store, '独立', '2026-12-09', 3);
  assert.equal(countPending(store.getDay(day)), 1);
  assert.equal(countPending(store.getDay('2026-12-09')), 2);
  store.mutate({ type: 'moveToToday', id: past, day: '2026-12-09' });
  assert.equal(countPending(store.getDay(day)), 2);
  store.mutate({ type: 'pause', id: solo, day });
  assert.equal(countPending(store.getDay(day)), 1);
  assert.equal(countPending(store.getDay('2026-12-09')), 0);
  store.mutate({ type: 'complete', id: past, day });
  assert.equal(countPending(store.getDay(day)), 0);
  store.mutate({ type: 'update', id: leaf, dayFrom: day });
  assert.equal(countPending(store.getDay(day)), 1);
});

test('whole-range rescheduling supports overlaps, repeated moves, moving back and one-step undo', (t) => {
  const { store, file } = fixture(t);
  const id = task(store, '跨周排期', '2026-12-10', 3);
  const move = { type: 'reschedule', id, day: '2026-12-11', target: '2026-12-12' };
  assert.equal(store.getDay('2026-12-11').items[0].canMove, true);
  assert.equal(store.getDay('2026-12-12').items[0].canMove, true);
  assert.equal(store.mutate(move), id);
  const afterFirst = fs.readFileSync(file, 'utf8');
  for (const date of ['2026-12-10', '2026-12-11']) {
    const item = store.getDay(date).items[0];
    assert.equal(item.status, 'moved');
    assert.equal(item.movedTo, move.target);
    assert.equal(item.canMove, false);
  }
  for (const date of ['2026-12-12', '2026-12-13', '2026-12-14']) {
    assert.deepEqual(rows(store, date), [[id, 'pending']]);
  }
  assert.deepEqual(rows(store, '2026-12-15'), []);
  assert.throws(() => store.mutate(move), /没有可操作/);
  store.mutate({ ...move, day: '2026-12-13', target: '2026-12-10' });
  const restarted = createStore(file);
  assert.deepEqual(rows(restarted, '2026-12-10'), [[id, 'pending']]);
  assert.deepEqual(rows(restarted, '2026-12-12'), [[id, 'pending']]);
  assert.equal(restarted.getDay('2026-12-14').items[0].movedTo, '2026-12-10');
  assert.equal(store.mutate({ type: 'undoReschedule', id }), id);
  assert.equal(fs.readFileSync(file, 'utf8'), afterFirst);
  assert.throws(() => store.mutate({ type: 'undoReschedule', id }), /无法撤销/);
});

test('legacy moves and pauses keep their history without leaving extra pending dates', (t) => {
  const { store, file } = fixture(t);
  const id = task(store, '旧版计划', '2026-12-09');
  store.mutate({ type: 'moveToToday', id, day: '2026-12-09' });
  store.mutate({ type: 'pause', id, day: '2026-12-11' });
  t.mock.timers.setTime(Date.parse('2026-12-13T12:00:00-05:00'));
  store.mutate({ type: 'resume', id });
  const before = fs.readFileSync(file, 'utf8');
  const move = { type: 'reschedule', id, day: '2026-12-13', target: '2027-01-01' };
  store.mutate(move);
  assert.equal(store.getDay('2026-12-09').items[0].movedTo, '2026-12-11');
  assert.deepEqual(rows(store, '2026-12-11'), []);
  assert.equal(store.getDay('2026-12-13').items[0].movedTo, '2027-01-01');
  assert.deepEqual(rows(store, '2027-01-01'), [[id, 'pending']]);
  store.mutate({ type: 'undoReschedule', id });
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  store.mutate({ ...move, target: '2026-12-09' });
  assert.deepEqual(rows(store, '2026-12-09'), [[id, 'pending']]);
  assert.deepEqual(rows(store, '2026-12-13'), [[id, 'moved']]);
  store.mutate({ ...move, day: '2026-12-09', target: '2026-12-12' });
  assert.deepEqual(rows(store, '2026-12-12'), [[id, 'pending']]);
  store.mutate({ type: 'complete', id, day: '2026-12-12' });
  assert.deepEqual(rows(store, '2026-12-12'), [[id, 'completed']]);
});

test('fixed deadlines adjust duration, shifted deadlines preserve wall time and reminders', (t) => {
  const { store, file } = fixture(t);
  const id = store.mutate({
    type: 'create', kind: 'task', title: '体检', dayFrom: '2026-12-29', duration: 3,
    dueAt: '2026-12-31T15:30', remindBefore: 30, showRemaining: false,
  });
  const move = { type: 'reschedule', id, day: '2026-12-30', target: '2027-01-01' };
  const before = fs.readFileSync(file, 'utf8');
  assert.throws(() => store.mutate(move), /晚于截止/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  store.mutate({ ...move, target: '2026-12-30' });
  const fixed = store.getDay('2026-12-31').items[0];
  assert.equal(fixed.duration, 2);
  assert.equal(fixed.dueAt, '2026-12-31T15:30');
  store.mutate({ ...move, shiftDeadline: true });
  const shifted = store.getDay('2027-01-02').items[0];
  assert.equal(shifted.duration, 2);
  assert.equal(shifted.dueAt, '2027-01-02T15:30');
  assert.equal(shifted.remindBefore, 30);
  assert.equal(shifted.showRemaining, false);
  store.mutate({ ...move, day: '2027-01-02', target: '2026-12-30' });
  assert.equal(store.getDay('2027-01-02').items[0].duration, 4);
});

test('rescheduling descendants is optional, atomic and skips paused and completed branches', (t) => {
  const { store, file } = fixture(t);
  const id = task(store, '项目', '2026-12-10', 2);
  const child = task(store, '准备', '2026-12-11', 2, id);
  const due = store.mutate({
    type: 'create', kind: 'task', parentId: child, title: '交付', dayFrom: '2026-12-12',
    duration: 1, dueAt: '2026-12-12T16:00',
  });
  const paused = task(store, '暂缓', '2026-12-11', 1, id);
  const done = task(store, '自动完成', '2026-12-11', 1, id);
  const leaf = task(store, '已完成', '2026-12-11', 1, done);
  store.mutate({ type: 'pause', id: paused, day: '2026-12-11' });
  store.mutate({ type: 'complete', id: leaf, day: '2026-12-11' });
  const move = { type: 'reschedule', id, day: '2026-12-11', target: '2026-12-31', includeChildren: true };
  const before = fs.readFileSync(file, 'utf8');
  assert.throws(() => store.mutate(move), /晚于截止/);
  assert.throws(() => store.mutate({ ...move, id: paused }), /没有可操作/);
  assert.throws(() => store.mutate({ ...move, id: leaf }), /没有可操作/);
  assert.throws(() => store.mutate({ ...move, id: done }), /自动完成/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  store.mutate({ ...move, shiftDeadline: true });
  const entries = new Map(store.getDay(move.target).tasks.map(task => [task.id, task]));
  assert.equal(entries.get(id).dayFrom, '2026-12-31');
  assert.equal(entries.get(child).dayFrom, '2027-01-01');
  assert.equal(entries.get(due).dueAt, '2027-01-02T16:00');
  for (const untouched of [paused, done, leaf]) {
    assert.equal(entries.get(untouched).dayFrom, '2026-12-11');
  }
  store.mutate({ type: 'undoReschedule', id });
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  store.mutate({ ...move, includeChildren: false });
  assert.equal(store.getDay('2026-12-11').tasks.find(task => task.id === child).dayFrom, '2026-12-11');
});

test('rescheduling guards civil day boundaries, local DST gaps and invalid options', (t) => {
  const { store, file } = fixture(t);
  const id = store.mutate({
    type: 'create', kind: 'task', title: '跨时区会议', dayFrom: '2026-03-06',
    duration: 2, dueAt: '2026-03-07T02:30',
  });
  task(store, '准备', '2026-03-05', 1, id);
  const move = { type: 'reschedule', id, day: '2026-03-06', target: '2026-03-07', shiftDeadline: true };
  const before = fs.readFileSync(file, 'utf8');
  assert.throws(() => store.mutate(move), /时区不存在/);
  assert.throws(() => store.mutate({ ...move, target: '2026-02-29' }), /有效的日期/);
  assert.throws(() => store.mutate({ ...move, target: '9999-12-31' }), /超出支持范围/);
  assert.throws(() => store.mutate({ ...move, target: '0001-01-01', includeChildren: true }), /超出支持范围/);
  assert.throws(() => store.mutate({ ...move, shiftDeadline: 'true' }), /改期选项/);
  assert.throws(() => store.mutate({ ...move, includeChildren: 1 }), /改期选项/);
  assert.throws(() => store.mutate({ ...move, target: move.day }), /其他开始日期/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  store.mutate({ ...move, target: '2026-03-08', includeChildren: true });
  assert.equal(store.getDay('2026-03-09').items[0].dueAt, '2026-03-09T02:30');
});

test('undo cannot overwrite an intervening local or external change', (t) => {
  const { store, file } = fixture(t);
  const id = task(store, '阅读', '2026-12-10');
  const move = { type: 'reschedule', id, day: '2026-12-10', target: '2026-12-11' };
  const undo = { type: 'undoReschedule', id };
  store.mutate(move);
  assert.throws(() => store.mutate({ ...undo, id: 'different' }), /无法撤销/);
  store.mutate({ type: 'update', id, title: '已编辑' });
  assert.throws(() => store.mutate(undo), /无法撤销/);
  store.mutate({ ...move, day: '2026-12-11', target: '2026-12-12' });
  createStore(file).mutate({ type: 'update', id, title: '外部编辑' });
  assert.throws(() => store.mutate(undo), /无法撤销/);
  assert.equal(store.getDay('2026-12-12').items[0].title, '外部编辑');
});

test('a later schedule edit cannot invent a move on a date shared by both ranges', (t) => {
  const { store } = fixture(t);
  const id = task(store, '重合排期', '2026-12-09', 4);
  store.mutate({ type: 'reschedule', id, day: '2026-12-09', target: '2026-12-11' });
  store.mutate({ type: 'update', id, dayFrom: '2026-12-13', duration: 2 });
  assert.equal(store.getDay('2026-12-09').items[0].movedTo, '2026-12-11');
  assert.deepEqual(rows(store, '2026-12-11'), []);
  assert.deepEqual(rows(store, '2026-12-12'), []);
  assert.deepEqual(rows(store, '2026-12-13'), [[id, 'pending']]);
});

test('month grid can project a single snapshot with the same script and statuses as the store', (t) => {
  const { store } = fixture(t);
  const id = task(store, '排期', '2026-12-07', 3);
  store.mutate({ type: 'reschedule', id, day: '2026-12-08', target: '2026-12-10' });
  store.mutate({ type: 'complete', id, day: '2026-12-11' });
  const snapshot = store.getDay('2026-12-01').tasks[0];
  const context = {};
  const source = fs.readFileSync(require.resolve('../../src/renderer/schedule.js'), 'utf8');
  require('node:vm').runInNewContext(source, context);
  const { scheduledStatus, movedTo } = context.DayleafSchedule;
  for (const day of ['2026-12-07', '2026-12-10', '2026-12-11', '2026-12-12']) {
    const item = store.getDay(day).items[0];
    assert.equal(scheduledStatus(snapshot, day), item?.status ?? null);
    assert.equal(movedTo(snapshot, day), item?.movedTo ?? null);
  }
});
