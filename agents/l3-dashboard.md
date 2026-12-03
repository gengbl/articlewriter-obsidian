# L3 · 仪表盘实现细节

模块级行为见 [l2-dashboard.md](./l2-dashboard.md)。

## 相关源文件

| 文件 | 职责 |
| --- | --- |
| `src/dashboard.ts` | **纯聚合模块**（无 DOM／无 vault，可单测）：`DashboardVolumeRow`／`DashboardChapterRow`／`DashboardModel` 与 `buildDashboardModel(detail, typing)`；另含柱状图纯函数 `buildDashboardChart(daily, createdAt, unit, nowMs)`（`DashboardChartUnit = "day"|"week"|"month"`，桶 `{key,label,startMs,chars,activeMs,pauseMs}`）。`buildDashboardModel` 输出当前章、当前卷名、卷聚合、未归卷统计、环状进度、`createdAt`、`today`；**不输出章节列表**。图表从 `created_at` 逐天补到当天，无记录补 0，周/月桶求和；无创建时间回落最早记录/最近 20 天。 |
| `src/dashboard_view.ts` | **文档区自绘视图** `DashboardView extends ItemView`（`VIEW_TYPE = "articlewriter-dashboard"`）：`DashboardSource` 注入 `getSnapshot`／`getTyping`＋**v0.4.19+ 三个可选缩略图数据源** `getRelationship`／`getScenes`／`getTimeline`＋`openPanel`（双击缩略图卡片开对应面板）；文档式头部（标题＋当前书＋刷新）＋五个**可折叠**区块（顺序＝当前状态 → 卷状态 → 写作进度 → 码字统计 → 关系 · 场景 · 事件；`section()` 自带 ▾/▸ 开合，折叠态存 `collapsedSections` 会话内保持；**无卷模式（`!model.useVolumes`）时 `renderVolumes` 直接 return＝卷状态区块整块不渲染**，故实际只有四块）。柱状图为三色分组柱、左轴字数右轴分钟、横向滚动＋鼠标拖动、日/周/月切换；书名走 `story_types.storyDisplayName`（只显示书名＝《故事状态.md》的 title，为空回落目录名，**不补「（目录：xxx）」**）；无书籍下拉框、无章节列表、无码字日历、只读。 |
| `src/typing_calendar.ts` | **码字日历共用组件** `TypingCalendar`（v0.4.19+ 从写字台抽出）：月份/选中日期/详情卡状态全在实例里；`render(box, typing, onChange)` 每次重绘复用同一实例状态；**仅写字台「码字日历」Tab 使用**（仪表盘已移除日历，不要再把它接回仪表盘）。 |
| `src/status_view.ts` | 入口与日历复用：`StatusAction` 的 `{kind:"open-dashboard"}`；「小说状态」页书名行 `dblclick`＋`.aw-st-status-title-clickable`；「书籍列表」标题行右键「打开仪表盘…」；写字台自身码字日历改持 `TypingCalendar` 实例（与仪表盘无关）。 |
| `src/main.ts` | `registerView(DashboardView.VIEW_TYPE, …)`；命令 `dashboard`→`openDashboard`；`openDashboard(activate = true)` 用 `workspace.getLeaf(true)` 在文档区新标签打开（已有则激活并刷新）；`openStatusPanel` 末尾 `await ensureDashboardVisible()`＝点写字台按钮／命令激活写字台时，仪表盘未开则 `openDashboard(false)` 新开（不抢焦点）；另注册 `workspace.on("active-leaf-change")`（`leaf.view instanceof StatusView` 时也调，覆盖直接点左栏 tab）与 `onLayoutReady` 补一次（重载插件会关掉自定义视图标签，此时把仪表盘补回来）；`ensureDashboardVisible` 只看「有没有开」＝已开直接返回、`dashboardOpening` 标志做并发去重、布局未就绪跳过；`refreshDashboardViews()` 遍历已打开视图调 `refresh()`；`applyStorySwitch` 与 `notifyContextChanged` 都广播刷新，且**显式切书**（`closeIfNoArchive=true` 的入口：写字台下拉框／`switch-story`／选择目录／新建书）在末尾 `await openDashboard()` 把仪表盘显示出来（已开则激活并刷新，未开则新开标签；隐式解析当前书不触发）；`buildStoryDetail` 增 `chapterTargetWords`（word_range 中值）与 `createdAt`（`state.created_at`，图表起点）；v0.4.19+ 注册注入再加 `getRelationship: getRelationshipSnapshot`／`getScenes: getSceneSnapshot`／`getTimeline: getTimelineSnapshot`（与三面板同源，仪表盘不自行读盘）＋`openPanel: (kind) => …`（按 kind 调 `openRelationshipPanel`／`openScenePanel`／`openTimelinePanel`＝面板打开的业务实现留在 main）＋`openCurrentChapter: () => openCurrentChapterForWriting()`（双击「当前章进度」环：`loadState` → `current_chapter` → `manager.chapterBodyFile` → `manager.openMarkdown`，正文缺失/无当前章给 Notice）。 |
| `styles.css` | `.aw-st-status-title-clickable`；文档视图 `.aw-db-doc`／`.aw-db-view-head`／`.aw-db-section`（去卡片、标题下划线＝文档感）；环 `.aw-db-ring*`（SVG `pathLength=100`＋`stroke-dashoffset`，旋转 -90°）；卷行/徽章/空态；**v0.4.19+ 区块折叠 `.aw-db-sec-caret`（▾/▸）／`.aw-db-section.is-collapsed`（正文 `display:none`、标题下边距归零、`.aw-db-sec-head` cursor pointer）＋底部缩略图 `.aw-db-atlas`（`flex-wrap`，宽度够一行/不够换行）／`.aw-db-atlas-card`（`flex:1 1 240px; min-width:220px`、cursor pointer＋hover 描边＝提示可双击）／`.aw-db-atlas-svg`（高 150px）／`.aw-db-atlas-edge`、`-dot`、`-label`、`-link`、`-scene`、`-events`、`-ev*`**；`max-width:600px` 手机口径。 |
| `src/dashboard.test.ts` | 8 例：卷聚合/当前卷章/未归卷；环状进度公式；无卷模式与无当前章；今日码字含 live；柱状图日粒度补零、周/月求和（周一起/自然月）、缺创建时间回落 20 天；横轴 1 日显示月份/其它日显示日号。已进 `package.json` test entries。 |

## 实现要点

- **文档区而非弹窗**：`DashboardView` 由 `registerView` 注册，`openDashboard()` 用 `getLeaf(true)` 在 root split 新标签打开；CSS 用 `.aw-db-doc` 居中限宽（780px）模拟自绘文档，不套 `Modal`/`AwModal`。重复触发只 `setActiveLeaf`＋`refresh()`。
- **无切书**：视图不持有切书回调；切书/切章的唯一刷新源是 main.ts：`applyStorySwitch` 末尾与 `notifyContextChanged()` 里调 `refreshDashboardViews()`（`getLeavesOfType` → `view instanceof DashboardView` → `void view.refresh()`）。**显式切书还会自动显示仪表盘**：`applyStorySwitch(..., true)` 末尾 `await openDashboard()`（`ensureWorkDir` → 已有标签则 `setActiveLeaf`＋`refresh`，否则 `getLeaf(true)`＋`setViewState`）；隐式解析（`closeIfNoArchive=false`）只刷新不新开。
- **全量刷新与并发闸**：`refresh()` 用 `busy` 串行化；刷新中再次触发只置 `pending`，当前轮结束后补跑一轮——切书广播与手动刷新不会互相覆盖成旧书数据。
- **码字块单独刷新**：10 秒定时器走 `refreshTyping()`，只调 `getTyping()` 并重绘「码字统计」柱状图；`onClose` 必须 `clearInterval`（仪表盘已无日历，不需要 `hideTip`）。
- **柱状图（`renderChart`）**：码字统计区不再渲染文字读数，只画图；`buildDashboardChart` 产出桶后画三色分组柱（accent＝字数、green＝码字时长、blue＝摸鱼时长；三色由 `.aw-db-chart` 上的 `--aw-db-color-chars/-active/-pause` 单点定义，legend 圆点与柱子共用——v0.4.19+ 摸鱼原用 orange 与 green 过近不可辨，已改 blue）；左轴 max 按最大字数、右轴 max 按单个时间桶最大分钟（码字/摸鱼取大者），柱高分别除以各自 max。桶宽日 26px／周 46px／月 64px，`.aw-db-chart-plot` 宽度用动态 `setCssStyles`（不是静态内联样式）；`.aw-db-chart-scroll` 横向滚动，渲染后 `scrollLeft = max(0, scrollWidth - slot*20)`＝默认最近 20 桶，定时刷新前把旧 `scrollLeft` 记进 `chartScrollLeft` 再还原（换粒度/切书置 null＝回最近 20 桶）；`requestAnimationFrame` 补一次首帧宽度未定的定位。
- **鼠标拖动平移**：`pointerdown` 仅接 `pointerType==="mouse"`＋左键＋命中 `.aw-db-chart-plot`（点在原生滚动条上不接管），记录起点与 `scrollLeft` 并 `setPointerCapture`；`pointermove` 按 `clientX` 差量改 `scrollLeft`；`pointerup/pointercancel/lostpointercapture` 收拖并释放捕获。触屏不接管＝保留系统横向滚动；CSS `.is-dragging` 切 `grabbing`，`user-select:none` 防拖动选中文字。
- **x 轴标签**：`dashboardChartAxisLabel(startMs, unit)`（`dashboard.ts`，单测覆盖）——日粒度 1 日显示「M月」、其它日只显示日号；周粒度仅“包含 1 日的那一周”显示月份，其它周显示周起始日号；月粒度 `YYYY-MM`。图表桶的 `label` 仍保留完整 `MM-DD` 供测试/调试（tooltip 用带年份的 `key`）。
- **创建时间**：`StatusDetail.createdAt` 由 `buildStoryDetail` 取 `state.created_at`；图表缺省/非法时回落《码字记录.md》最早一天，仍没有则最近 20 天（含今天）。日粒度逐天补 0；周桶周一起、月桶自然月，首尾桶允许不完整。
- **当前章进度可双击（v0.4.19+）**：`ringCard(..., onDblClick?)` 存在回调时给卡片加 `.is-clickable`＋`setTooltip("双击打开当前章准备写作")`＋`dblclick`；只有「当前章进度」在 `m.currentChapter` 存在时传回调 → `DashboardSource.openCurrentChapter()` → main `openCurrentChapterForWriting()`（`loadState` 取 `current_chapter` → `manager.chapterBodyFile` → `manager.openMarkdown`；无当前章/正文缺失给 Notice，不写盘）。
- **环状进度**：`bookTargetWords = chapterCount × chapterTargetWords`（0 章＝0）；`bookProgress / chapterProgress` 原样保留（可 >1），渲染时 `clamp(0,1)` 决定 `stroke-dashoffset`，百分比文字仍显示真实值。SVG 圆环用 `pathLength="100"` 免算周长。
- **只读**：不写《故事状态.md》、不写《码字记录.md》；唯一副作用是打开视图标签（与写字台切书无关）。
- **底部三块缩略图（v0.4.19+，`renderAtlas`）**：`renderBody` 末尾调一次，建一个 section「关系 · 场景 · 事件」，内层 `.aw-db-atlas`（`display:flex; flex-wrap:wrap`）＋三张 `.aw-db-atlas-card`（`flex:1 1 240px; min-width:220px`）＝**宽度够一行三张、不够自动换行**，不需要 ResizeObserver/JS 量宽。三块数据在 `refresh()` 全量轮读取（`readOptional` 包住：未注入或读失败＝null＝该块只显示占位，绝不拖垮整页）：
  - **人物关系**（`atlasRelCard`）：`buildRelationGraph`（**模块级导出在 `relationship_view.ts`，与关系面板共用同一套节点/边合并口径**，面板内 `renderGraph` 也调它）→ `forceLayout`（`graph_layout.ts`，宽 320×高 150、`iterations:220`、`hubUp:0.24`）→ `edgeCurvePath` 画弧线、圆点半径按度数 `min(6.5, 2.4+deg*0.7)`，只给度数前 6 名标名（全标会糊）。SVG 用 `<title>` 子元素做原生提示（缩略图不接自定义 tip）。
  - **场景**（`atlasSceneCard` + `sceneThumbPoints`/`sceneGridPoints`）：有 `- 位置：x,y` 的场景按真实坐标的包围盒等比映射到视口，无坐标的退化为 `ceil(√n)` 列网格落点；`parent` 与 `related` 两端都在图内时画点线；方块颜色取 `sceneTerrainColor`（`- 颜色：` > `- 地形：` 色板）。
  - **事件**（`atlasTlCard`）：`rows` 按 `timelinePointEpochMs` 升序，取前 30 条渲染「色点（`tlLaneStyle(laneIndex).color` 泳道色）＋时间文本（`timelineTimeText`）＋事件名（`tlRowName`）」，限高滚动，超出给「仅列前 30 条」提示。
  - 样式全在 `styles.css` 的 `.aw-db-atlas*` 段；三块都只读（不挂拖动/写盘）。
  - **双击打开面板**：`atlasCard(parent, kind, title, sub)` 给卡片挂 `dblclick` → `this.src.openPanel?.(kind)`（`kind: "relationship"|"scene"|"timeline"`，`PANEL_LABEL` 出提示文案），面板打开与写操作全在 main.ts，仪表盘不碰面板实例。
- **区块折叠（v0.4.19+）**：`section()` 在标题行前建 `.aw-db-sec-caret`（▾/▸），`head` 点击切换 `collapsedSections`（`Set<string>`，key＝`db:<标题>`）并 `toggleClass("is-collapsed")`；CSS 折叠态只隐藏 `.aw-db-sec-body`。折叠态只存在视图实例里（不落盘）；全量刷新重建区块时按 key 还原；10 秒 `refreshTyping()` 只改码字块 body 内容、不重建 section＝折叠态不受影响。

## 扩展指引

- 新增仪表盘字段：先在 `dashboard.ts` 的 `DashboardModel` 里加数据（尽量从 `StatusDetail`/`StatusTyping` 聚合，不新增读盘），补 `dashboard.test.ts`，再在 `dashboard_view.ts` 对应 `render*` 里加 `kv`、环或行。
- 新增入口：复用 `StatusAction {kind:"open-dashboard"}` 或命令 `dashboard`，不要让视图直接读 vault 或提供切书写操作。
- 码字日历只在写字台：相关改动改 `typing_calendar.ts` 与 `status_view.ts`；仪表盘已不接日历，不要重新引入。
