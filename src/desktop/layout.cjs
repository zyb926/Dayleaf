'use strict';

const clamp = (value, lower, upper) => Math.max(lower, Math.min(value, upper));

function validRect(rect) {
  return rect && [rect.x, rect.y, rect.width, rect.height].every(Number.isSafeInteger)
    && Math.abs(rect.x) < 1e6 && Math.abs(rect.y) < 1e6
    && rect.width > 0 && rect.width < 1e6 && rect.height > 0 && rect.height < 1e6;
}

function getWindowBounds(area) {
  const { x, y, width, height } = area;
  const margin = Math.min(18, Math.floor(Math.min(width, height) / 8));
  const gap = Math.min(6, Math.floor(height / 12));
  const size = Math.max(1, Math.min(64, width - 2 * margin, Math.floor((height - 2 * margin) / 3)));
  const right = x + width - margin;
  const panelWidth = Math.min(440, width - 2 * margin);
  const panelHeight = Math.max(1, Math.min(680, height - 2 * margin - size - gap));

  const monthWidth = Math.min(width, Math.max(1100, Math.round(width * 0.85)));
  const monthHeight = Math.min(height, Math.max(680, Math.round(height * 0.85)));

  return {
    launcher: { x: right - size, y: y + margin, width: size, height: size },
    panel: { x: right - panelWidth, y: y + margin + size + gap, width: panelWidth, height: panelHeight },
    minimum: { width: Math.min(350, panelWidth), height: Math.min(440, panelHeight) },
    month: {
      x: x + Math.floor((width - monthWidth) / 2),
      y: y + Math.floor((height - monthHeight) / 2),
      width: monthWidth,
      height: monthHeight,
    },
    monthMinimum: { width: Math.min(960, width), height: Math.min(600, height) },
  };
}

// Saved coordinates are in Electron display-independent pixels and may be negative.
function fitBounds(area, rect, minimum) {
  const width = clamp(rect.width, minimum.width, area.width);
  const height = clamp(rect.height, minimum.height, area.height);
  return {
    x: clamp(rect.x, area.x, area.x + area.width - width),
    y: clamp(rect.y, area.y, area.y + area.height - height),
    width, height,
  };
}

function restoreWindow(screen, kind, saved, anchor = null) {
  // Open the month on the weekly panel's display, even after the user moved it.
  const target = anchor || saved;
  const area = (target ? screen.getDisplayMatching(target) : screen.getPrimaryDisplay()).workArea;
  const defaults = getWindowBounds(area);
  const minimum = kind === 'month' ? defaults.monthMinimum
    : kind === 'panel' ? defaults.minimum : defaults.launcher;
  if (!saved) return { bounds: defaults[kind], minimum };
  let rect = saved;
  if (kind === 'launcher') rect = { ...defaults.launcher, x: saved.x, y: saved.y };
  if (kind === 'month' && anchor) {
    const previous = screen.getDisplayMatching(saved).workArea;
    if (previous.x !== area.x || previous.y !== area.y) {
      rect = {
        ...saved,
        x: area.x + Math.floor((area.width - saved.width) / 2),
        y: area.y + Math.floor((area.height - saved.height) / 2),
      };
    }
  }
  return { bounds: fitBounds(area, rect, minimum), minimum };
}

module.exports = { getWindowBounds, validRect, fitBounds, restoreWindow };
