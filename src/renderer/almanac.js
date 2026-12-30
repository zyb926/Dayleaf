"use strict";

(() => {
  // 国务院办公厅年度通知。仅标记通知中的放假区间和调休上班日。
  const schedule = {
    // 国办发明电〔2024〕12号 https://www.kashi.gov.cn/ksdqxzgs/c115966/202411/e116097ae08f4324ae5802863f2a96ba.shtml
    2025: {
      rest: [["01-01", "01-01"], ["01-28", "02-04"], ["04-04", "04-06"],
        ["05-01", "05-05"], ["05-31", "06-02"], ["10-01", "10-08"]],
      work: ["01-26", "02-08", "04-27", "09-28", "10-11"],
    },
    // 国办发明电〔2025〕7号 https://www.beijing.gov.cn/fuwu/bmfw/sy/jrts/202511/t20251104_4258838.html
    2026: {
      rest: [["01-01", "01-03"], ["02-15", "02-23"], ["04-04", "04-06"],
        ["05-01", "05-05"], ["06-19", "06-21"], ["09-25", "09-27"], ["10-01", "10-07"]],
      work: ["01-04", "02-14", "02-28", "05-09", "09-20", "10-10"],
    },
    // 国办发明电〔2026〕10号 https://chinajob.mohrss.gov.cn/h5/c/2026-11-09/635850.shtml
    2027: {
      rest: [["01-01", "01-03"], ["02-05", "02-13"], ["04-03", "04-05"],
        ["05-01", "05-05"], ["06-09", "06-09"], ["09-15", "09-15"], ["10-01", "10-07"]],
      work: ["01-31", "02-14", "05-08", "09-26", "10-09"],
    },
  };

  // Use a fixed zone for both parsing and formatting, regardless of the machine's location.
  const formatter = new Intl.DateTimeFormat("zh-CN-u-ca-chinese", {
    timeZone: "UTC", month: "long", day: "numeric",
  });
  const days = ["", "初一", "初二", "初三", "初四", "初五", "初六", "初七", "初八", "初九", "初十",
    "十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十",
    "廿一", "廿二", "廿三", "廿四", "廿五", "廿六", "廿七", "廿八", "廿九", "三十"];

  function lunar(day) {
    if (!day) return "";
    const date = new Date(day + "T00:00:00Z");
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) return "";
    // Some ICU versions put 2027 Chinese New Year one day late. Both agree on 3/8.
    // https://www.hko.gov.hk/tc/gts/time/calendar/text/files/T2027c.txt
    if (day >= "2027-02-06" && day < "2027-03-08") {
      const offset = (date - Date.UTC(2027, 1, 6)) / 86400000;
      return offset === 0 ? "正月" : days[offset + 1];
    }
    const parts = formatter.formatToParts(date);
    const number = Number(parts.find(p => p.type === "day")?.value);
    return number === 1 ? parts.find(p => p.type === "month")?.value || "" : days[number] || "";
  }

  function holiday(day) {
    const year = schedule[day?.slice(0, 4)];
    if (!year) return "";
    const md = day.slice(5);
    if (year.work.includes(md)) return "班";
    return year.rest.some(([start, end]) => start <= md && md <= end) ? "休" : "";
  }

  const known = day => Object.hasOwn(schedule, day?.slice(0, 4));
  const api = { lunar, holiday, known };
  if (typeof module !== "undefined") module.exports = api;
  else window.DayleafAlmanac = api;
})();
