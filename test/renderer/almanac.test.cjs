const assert = require("node:assert/strict");
const { test } = require("node:test");
const { lunar, holiday, known } = require("../../src/renderer/almanac.js");

test("holiday badges mark official days only and leave unsupported years blank", () => {
  for (const [year, rest, work] of [[2025, 28, 5], [2026, 33, 6], [2027, 29, 5]]) {
    assert.equal(known(year + "-01-01"), true);
    const marks = [];
    const cursor = new Date(Date.UTC(year, 0, 1));
    while (cursor.getUTCFullYear() === year) {
      marks.push(holiday(cursor.toISOString().slice(0, 10)));
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    assert.equal(marks.filter(m => m === "休").length, rest);
    assert.equal(marks.filter(m => m === "班").length, work);
  }
  assert.equal(holiday("2025-01-26"), "班");
  assert.equal(holiday("2025-05-31"), "休");
  assert.equal(holiday("2025-06-02"), "休");
  assert.equal(holiday("2026-12-26"), "");
  assert.equal(holiday("2026-12-31"), "");
  assert.equal(holiday("2027-01-01"), "休");
  assert.equal(holiday("2027-01-03"), "休");
  assert.equal(holiday("2027-01-04"), "");
  assert.equal(holiday("2027-02-14"), "班");
  assert.equal(known("2028-01-01"), false);
  assert.equal(holiday("2028-01-01"), "");
});

test("lunar captions include leap month, year boundary, and the full 2027 first month", () => {
  assert.equal(lunar("2025-07-25"), "闰六月");
  assert.equal(lunar("2026-12-31"), "廿三");
  assert.equal(lunar("2027-01-01"), "廿四");
  assert.equal(lunar("2027-02-05"), "廿九");
  assert.equal(lunar("2027-02-06"), "正月");
  assert.equal(lunar("2027-02-07"), "初二");
  assert.equal(lunar("2027-02-20"), "十五");
  assert.equal(lunar("2027-03-07"), "三十");
  assert.equal(lunar("2027-03-08"), "二月");
  assert.equal(lunar("2027-02-29"), "");
  assert.equal(lunar(null), "");
});
