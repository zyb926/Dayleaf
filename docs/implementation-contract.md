# Dayleaf 开发接口

应用沿用 `com.dayperch.planner`、旧版 DayPerch 的用户数据目录和 `dayperch://panel` 来源，保留历史任务与浏览器偏好。主进程与存储使用 CommonJS，渲染层使用本地 HTML、CSS 和 JS。开发版可以通过 `DAYPERCH_DATA_DIR` 指定独立数据目录。

## 任务存储

`src/core/store.cjs` 导出 `createStore(path)` 和 `countPending(snapshot)`。文件版本仍为 1，使用临时文件原子替换。日期为本地民用日期 `YYYY-MM-DD`，计算连续天数时避免夏令时偏差。

`store.getDay(day)` 返回以下字段。

- `day` 是请求的日期，`today` 是本机当天。
- `parents` 保留所有条目的 `id, title, kind, parentId`，用于组织树和选择上级。
- `tasks` 为全量任务快照，含排期、暂缓、移动及完成情况。若父任务的后代任务全部完成，快照会推导其 `completedOn` 并标记 `autoCompleted`，不修改原始手动记录。
- `items` 包括当天排期、完成、移出及当前全部暂缓记录，含 `status, actionable, canMove` 和可选的 `movedTo`。历史任务同一天可能同时有历史排期和当前暂缓状态。
- `countPending` 只统计当日可操作的待办叶子，排除分组与有任务后代的父任务。

`store.mutate(action)` 成功返回目标 ID，失败时抛错。上级 ID 可以是分组、任务或 null，最多三级。

- `create` 传入 `kind, title, parentId`。任务还需要 `dayFrom, duration`，天数包含首尾。可选的 `dueAt` 是最后一天的本地时间 `YYYY-MM-DDTHH:mm`，`showRemaining` 默认 true，`remindBefore` 为 null 或提前分钟数 0、15、30、60。
- `update` 对指定 ID 更新部分字段。调整有截止时间的排期时同步提交对应的截止日期。`delete` 连同子项一起删除。
- `ungroup` 仅删除指定分组，将它的直接下级移交给原上级或顶层，保留任务 ID、历史和其余层级。界面默认使用此操作，用户明确勾选同时删除内容后才对分组调用 `delete`。
- `complete` 和 `reopen` 使用 `id, day`，只允许当天或过去完成，完成后结束后续排期。撤销子任务后自动完成状态同步解除。
- `pause` 从本机当天开始暂缓，`resume` 恢复到今天。`moveToToday` 只移动所选的过去日期，保留原日期的移出记录。
- 每次修改后重新读取快照。分组和父任务的进度来自所有叶子，折叠与筛选不改变计数。

## 桌面与渲染

- `src/desktop/main.cjs` 维护两个独立窗口。主进程刷新今日数字并按分钟检查系统提醒，启动、唤醒及任务变动时也检查。`desktop.json` 保存置顶、位置、尺寸、主题和提醒去重信息。
- 面板的 `window.planner` 暴露 Promise 方法 `getDay, mutate, setMonthMode, hidePanel, hideLauncher, getPinned, setPinned, setTheme, quit`。悬浮球使用独立 preload。主进程验证 IPC 来源。
- `src/renderer/dates.js` 实现日期与倒计时，`planner.js` 负责列表和窗口，`editor.js` 负责底部任务编辑和分组窗口，`calendar.js` 复用一套日历进行日期跳转、排期和截止设置。
- 运行 `npm test` 覆盖存储、日期、提醒和窗口边界。跨平台验收需额外检查原生通知权限、前后台置顶、显示器缩放和托盘恢复。

## 周视图与月历规划

- 单周与月历共用选中日期、任务列表和编辑草稿。每周从周一开始。单周左右箭头切换整周，在外观设置中隐藏日期条后改为逐日切换。点击日期标题仍可直接跳转。
- 调用 `window.planner.setMonthMode(boolean)` 在同一窗口切换视图。返回值是实际启用状态。`desktop.json` 中的 `panel` 和可选的 `month` 独立保存尺寸与位置。视图切换不影响用户数据目录。
- `planning-model.js` 从 `getDay` 返回的全量任务快照计算各日排期，和存储共用 `schedule.js` 的日期状态规则。只统计可操作的待办叶子与已完成叶子。带截止时间或多日排期的父任务也显示时间条，避免漏掉独立截止时间。
- 月历按自然周拆分连续色条，优先展示即将截止或逾期的任务。倒计时按本机时间每 30 秒及窗口聚焦时刷新，遵循每项任务的 `showRemaining`。只看截止仅筛选月历中设有明确截止时间的任务，保留右侧完整清单。`almanac.js` 提供农历及 2025 至 2027 年的中国大陆休班数据，未收录的年份不显示休班标记。
- 单击日期查看清单，双击或按 Shift + Enter 在该日添加任务。可将色条或侧栏任务标题拖到另一日期，也能通过任务菜单选择任意日期。按 Esc 取消拖动并保留编辑草稿。

## 改期与撤销

- 所有可操作待办的 `canMove` 均为 true。调用 `mutate({ type: "reschedule", id, day, target, shiftDeadline, includeChildren })`，其中 `day` 为操作来源日，`target` 为新开始日。未指定的布尔选项默认 false。
- 普通任务保持天数，有明确截止时间的任务默认保留原截止时间并重算持续天数。新开始日晚于截止日期时须勾选同时平移截止时间。平移后保留本地时分及提醒设置。勾选移动子任务时，未完成且未暂缓的子任务采用与父任务相同的日期偏移，整体校验通过后再写入。
- 文件版本仍为 1。可选数组 `task.reschedules` 记录旧排期及其 `moves`、`resumedDays`、`pauses` 和目标日期范围。原日期不在新排期中时显示移出链接。重叠日期优先使用新排期，移出记录不计数。旧版 `moveToToday` 的单日移动记录继续有效。
- 操作后 9 秒内可从界面调用 `mutate({ type: "undoReschedule", id })`。仅支持本次运行期间最后一次改期，后续写入会使撤销失效。

## 月历外观与单栏浏览

- 月历模式合并标题栏和月份导航。筛选菜单提供只看截止、农历、休班开关。月历和清单默认约为 73% 与 27%，右栏支持收起。收起时单击日期保持全宽，双击、Shift + Enter、点击任务或更多项、查看改期目标时展开右栏。折叠不清空草稿，返回单周后清单始终可见。
- 月历、图例和清单共用到期等级。逾期及距离截止不超过 24 小时为莓红菱形，超过 24 小时且不超过 72 小时为蓝色空心圆，其余为松石绿实心点。无明确时间的多日任务按最后一个本地自然日结束计算，无明确时间的单日任务为普通任务。深色主题使用对应浅色。分类只影响显示，不改变实际排期和通知。
- macOS 清单由原生窗口统一裁切四角。保留 Windows 的圆角样式以及减少透明度时的不透明背景。
- 有折叠任务的日期格支持滚轮与触控板上下浏览。日期头固定，滚动仅影响指针所在格，先按原有位置列出可见任务，再展示被折叠的任务。回到顶部恢复跨天色条。「+N」仍可打开当天清单。浏览不改变当前选中日期、排期或编辑草稿。
- 外观增加深海蓝（ocean）、雾紫（lilac）、樱花粉（sakura）、石墨灰（graphite）。沿用现有主题偏好和 IPC，单周、月历和悬浮球同步切换。仅「跟随系统」根据系统外观切换深浅。
