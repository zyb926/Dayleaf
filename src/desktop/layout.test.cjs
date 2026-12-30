'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { getWindowBounds, fitBounds, restoreWindow } = require('./layout.cjs');

test('anchors both windows within the primary display work area', () => {
  const workArea = { x: -900, y: 40, width: 900, height: 800 };
  const { launcher, panel } = getWindowBounds(workArea);
  assert.deepEqual(launcher, { x: -82, y: 58, width: 64, height: 64 });
  assert.deepEqual(panel, { x: -458, y: 128, width: 440, height: 680 });
});

test('shrinks both dimensions of the panel on a small display', () => {
  const workArea = { x: 56, y: 23, width: 300, height: 420 };
  const { launcher, panel } = getWindowBounds(workArea);
  assert.ok(panel.x >= workArea.x && panel.y >= launcher.y + launcher.height);
  assert.equal(panel.x + panel.width, launcher.x + launcher.width);
  assert.equal(panel.width, 264);
  assert.equal(panel.y + panel.height, workArea.y + workArea.height - 18);
});

test('clamps panel size and position without losing a negative monitor origin', () => {
  const area = { x: -1536, y: -10, width: 1536, height: 864 };
  const { minimum } = getWindowBounds(area);
  assert.deepEqual(minimum, { width: 350, height: 440 });
  assert.deepEqual(fitBounds(area, { x: 4, y: 500, width: 80, height: 72 }, minimum),
    { x: -350, y: 414, width: 350, height: 440 });
  assert.deepEqual(fitBounds(area, { x: -2300, y: -100, width: 2000, height: 1000 }, minimum), area);
});

test('reconnecting a monitor restores its saved panel, independent of the launcher', () => {
  const primary = { workArea: { x: 0, y: 0, width: 800, height: 600 } };
  const second = { workArea: { x: -1280, y: 0, width: 1280, height: 900 } };
  let connected = false;
  const screen = {
    getPrimaryDisplay: () => primary,
    getDisplayMatching: rect => connected && rect.x < 0 ? second : primary,
  };
  const panel = { x: -944, y: 110, width: 512, height: 722 };
  assert.deepEqual(restoreWindow(screen, 'panel', panel).bounds, { x: 0, y: 0, width: 512, height: 600 });
  connected = true;
  assert.deepEqual(restoreWindow(screen, 'panel', panel).bounds, panel);
  assert.deepEqual(restoreWindow(screen, 'launcher', null).bounds, getWindowBounds(primary.workArea).launcher);
  assert.deepEqual(restoreWindow(screen, 'launcher', { x: -20, y: 868, width: 20, height: 20 }).bounds,
    { x: -64, y: 836, width: 64, height: 64 });
});

test('tiny work areas still allow the entire panel to fit', () => {
  const area = { x: 0, y: 10, width: 290, height: 320 };
  const { minimum, panel } = getWindowBounds(area);
  assert.equal(minimum.width, panel.width);
  assert.equal(minimum.height, panel.height);
  assert.deepEqual(fitBounds(area, panel, minimum), panel);
});

test('centers the month at 85% with a practical default size on laptops', () => {
  const laptop = getWindowBounds({ x: 0, y: 30, width: 1352, height: 786 });
  assert.deepEqual(laptop.panel, { x: 894, y: 118, width: 440, height: 680 });
  const { month, monthMinimum } = getWindowBounds({ x: 0, y: 33, width: 1512, height: 874 });
  assert.deepEqual(month, { x: 113, y: 98, width: 1285, height: 743 });
  assert.deepEqual(monthMinimum, { width: 960, height: 600 });
  assert.deepEqual(getWindowBounds({ x: 0, y: 0, width: 1200, height: 720 }).month,
    { x: 50, y: 20, width: 1100, height: 680 });
});

test('month opens on the weekly display, remembers its own geometry and fits small screens', () => {
  const primary = { workArea: { x: 0, y: 0, width: 850, height: 540 } };
  const second = { workArea: { x: -1440, y: 20, width: 1440, height: 900 } };
  const screen = {
    getPrimaryDisplay: () => primary,
    getDisplayMatching: rect => rect.x < 0 ? second : primary,
  };
  const weekly = { x: -560, y: 150, width: 437, height: 612 };
  const saved = { x: -1320, y: 80, width: 1160, height: 725 };
  assert.deepEqual(restoreWindow(screen, 'month', null, weekly).bounds, getWindowBounds(second.workArea).month);
  assert.deepEqual(restoreWindow(screen, 'month', saved, weekly).bounds, saved);
  assert.deepEqual(restoreWindow(screen, 'panel', weekly).bounds, weekly);
  assert.deepEqual(restoreWindow(screen, 'month', { ...saved, x: 60 }, weekly).bounds,
    { x: -1300, y: 107, width: 1160, height: 725 });
  assert.deepEqual(restoreWindow(screen, 'month', saved, { ...weekly, x: 0 }), {
    bounds: primary.workArea,
    minimum: { width: 850, height: 540 },
  });
});
