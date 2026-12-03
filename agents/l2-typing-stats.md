# L2 · 打字（码字）统计

## 模块概要

- **后台自动统计，无面板无命令（v0.4.5+）**：插件运行期间监听 `workspace.on("editor-change")`，把**当前激活小说目录内**（书根/案头资料/卷「文档」/章，全部 .md 覆盖）的键入按**固定时长的段**聚合（段长＝设置项「码字记录段长」，缺省 10 分钟；epoch 对齐＝本地整小时下的 :00/:10/:20… 边界），每段追加一行到书级《案头资料/码字记录.md》（非模板文档、建书不播种，首次写入自动带表头创建；`码字记录.md` 自身改动不计数）。
- **每段记录三件事**（＝表格五列）：日期、时间段（HH:MM–HH:MM）、**净增字数**、**停顿时长**、**码字速度**（v0.4.5+ 起第三列名「净增字数」；旧文件里的旧列名「有效字数」只是文字不同，`parseStatsRow` 按列位置解析、读回不受影响）。
  - **净增字数**＝`segNetChars()`＝段内编辑器 diff 的**新增非空白字符 − 删除非空白字符**（下限 0）：**删除不算码字**，且会把先前敲进去的字抵掉（写 100 又删 80＝记 20 字）。空白（空格/换行/全角空格）两侧都不计，与写字台「纯文字总字数」口径相近；
  - **纯删除不计键入事件**：一次改动只删没写（`added===0`）→ 不开段、不进 `edits`（不影响停顿/活跃时长），只把 `deleted` 累加到**仍在窗口内的进行中段**上抵减；一次性删除 >`MAX_TYPE_DELTA` 的整块剪贴同样不参与抵减（与粘贴对称）。改动同时含增与删（替换/回删）→ 记一次键入事件并把 `deleted` 即时抵减；
  - **停顿时长**＝段内**三段空档同口径**累加（每段只取超过 `PAUSE_MS＝30 秒` 的**超出部分**）：① **段首空档**（段起→第一次键入）、② 相邻两次有效键入间隔、③ 段尾（最后键入→段末，「写完就走」在该段记为停顿）。**段首空档计入是本轮口径修正**：段起点＝整点网格、不是开敲时刻，旧口径（段首不算停顿）把那段发呆留在「跨度 − 停顿」里当成码字时长，每段最多虚增一个段长、速度随之被压低。三段同口径后**跨度＝停顿＋活跃**恒成立，读回《码字记录.md》做汇总也跟着自洽（**旧行按旧口径、时长略偏高，不回填**）。
  - **码字速度**＝净增字数 ÷（段长 − 停顿）外推到「N 字/小时」；无字数或活跃时长归零显示「—」。
- **计数防误判四条**：① 文件首次被看见只立 diff 基线不计数（防打开整章即计全文）；② 单次变更新增非空白字符 > `MAX_TYPE_DELTA＝300` 判**粘贴/程序化写入**（LLM 落盘、外部改动回声）——只更新基线、不记字也不记键入事件；③ 只统计激活小说目录内文件，工作目录里其它 md（SKILLS/、设置、别的书）不计数；④ **v0.4.6+ 修 C7：程序化写盘回声守卫**——`vault.on("modify")` 把各文件写盘时刻记进 `lastModifyAt`（路径→时间戳，>500 条时清理 5s 前旧项），`onTypingEdit` 里若该文件最近 modify 距本次 editor-change **<500ms** 即判为程序化回声（错别字 span 落盘、LLM 覆盖、时间线面板写回、状态文档同步等：次序是 modify → 编辑器缓冲刷新 → editor-change；用户键入则相反、自动保存 ≥2s 滞后）——**只刷基线、不记字、不计键入事件、不锚定本次**，与 ② 互补（②拦大块、④拦任意大小的程序化回声）。已知残余误差基本收敛：LLM 对已打开章节的小段重写现由 ④ 拦截；仅当事件时序异常（modify 与 editor-change 间隔 >500ms 的极端环境）才可能漏判。
- **flush 时机**：下一次键入跨过段边界 / 切书 / 改了段长 / 15 秒定时器发现段已满（写作中途停下、无后续 editor-change 时兜底；定时器只按「开窗时的段长」判定，故短段长也能及时结算）；**只有含至少一次有效键入的段才写行**（纯空闲段整段跳过、不产生噪音行；**净增为 0 的段——写的全删回去——仍写一行**，字数 0、速度「—」：`writeTypeRow` 只判 `seg.edits.length` 与 `end>seg.start`，不再按 `segNetChars` 拦截——否则该段活跃时长在攒段期间被面板算着、落盘时又被整段抹掉，「本次时长／写作总时长」会在 flush 瞬间回跳，破坏**时长守恒**；插件退出/重载时刻尚未攒满一段的缓冲丢弃不结算）。**新开段的起点经 `nextSegmentStart(now, segMs, typePrevSegEnd)` 夹到上一段末之后**：改段长时旧段按旧段长提前结算、新段却按新段长回溯对齐，两段区间会重叠（真实见过 5 分钟段 20:30–20:35 与 30 分钟段 20:30–21:00 并存），那段时间被两段各算一次活跃时长；切书时 `typePrevSegEnd` 归 0（另一本书的文件、区间不相干）。追加写经**串行 Promise 队列**（读-改-写互斥，防并发覆盖），失败只 `console.debug`、绝不打扰写作（无 Notice）。
- **双端行为**：桌面/移动一致（editor-change＋interval 均跨端可用）；移动端虚拟键盘键入同样计数。
- **「本次写作」会话与写字台读数（v0.4.5+，懒锚定）**：面板上不新增命令/面板——读数挂在**写字台的「码字状态」Tab**（与「小说状态」合并成一个 Tab 区、**默认显示码字状态**，见 [l2-writing-desk.md](./l2-writing-desk.md)）。
  - **起点＝本次内的第一次有效键入**（`anchorTypeSession`），**不是写字台打开的时刻**——Obsidian 启动即打开写字台，「打开即计时」会把挂机时间灌进「总时长」。未锚定前该页显示「本次未开始」、本次各值一律「—」（`StatusTyping.started=false`）。
  - **结束本次**（`endTypeSession`）三处：写字台打开/重开（StatusView.onOpen 的第 7 个构造回调）、切书（applyStorySwitch）、**停笔超过一个段长**（`tickTypingStats`：`now − typeLastEditAt > segmentMs(设置项)`）。结束动作＝把进行中的段先结算进它自己的《码字记录.md》＋清累加与缓冲 ⇒ **不会把上一次本次的字带进下一次**；之后再敲字自动重开一次。采段与落盘始终独立于本次会话在跑（《码字记录.md》不因本次结束少行）。
  - **窗口夹取**：段起点按整点网格对齐、可能早于本次锚点，故本次字数与活跃时长只算锚点之后的部分——走 `liveSegStats(seg, now, segMs, 锚点)`／`segActiveMs(seg, end, 锚点)`（与 `segmentPauseMs` 同一停顿口径，`segmentPauseMs` 现即其 from=段起点的特例），「本次时长」因此不会超过墙钟「总时长」。
  - 该页六项口径：本次码字（**净增**，**行尾状态标签**见下条）／本次时长（本次各已完成段的「跨度−停顿」＋当前段写到此刻）／总时长（此刻−本次开始，墙钟）／码字速度（本次平均 ＋ 本次最近一个已完成段）／写作总时长（**读《码字记录.md》全文汇总** `summarizeStatsFile` ＋ 未落盘当前段**整段**，＝本书口径的累计敲字时间，重启后仍连续、**不受本次结束影响**），其括注的**本书累计字数**与之同口径＝`summarizeStatsFile().chars ＋ live.chars`（旧实现只取文件 chars，恒落后一个段长、每落一盘跳一格）。
  - **live 段核算一律传 `typeSeg.segMs`（开窗时的段长）**而非当前设置值——改过段长而旧段尚未结算时，按新段长会把「此刻」夹到过去、停顿与活跃时长当场失真。已完成段在**落盘时刻**计入本次（不是按段的起始时刻）。
- **段长为设置项**（v0.4.5+）：设置页顶层「**码字记录段长（分钟）**」（`data.json` 的 `typingSegmentMin`）＝一段的时长，缺省 **10 分钟**；有效范围 **1–120**，留空/非整数/越界一律回落 10（校验与回落同走 `typing_stats.normalizeSegmentMinutes`）。段边界按 epoch 对齐＝整点网格（10→:00/:10/:20…；5/15/30/60 同理；不能整除 60 的值以整点为原点顺次切段，非整十分时区下边界相应平移、口径不受影响）。**改动从下一段起生效**：正在累积的旧段按开窗时的段长先结算落盘。**停顿阈值（30 秒）与粘贴判定阈值（300 字符）仍为代码常量**（`PAUSE_MS`/`MAX_TYPE_DELTA`），不做设置项。

## v0.4.14+ 码字日历（写字台独立 Tab 页「码字日历」）

- **纯函数（`src/typing_stats.ts` 末段，全部可单测、无 IO）**：`DailyStats{chars,activeMs,pauseMs,segments}`（`pauseMs`＝该天停顿合计＝**日历里的摸鱼时长**）；`dayKeyOf(ms)`＝`fmtDate` 的别名语义（本地 `YYYY-MM-DD`，与记录表日期列同口径）；`summarizeStatsByDay(text)`＝逐行按**日期列**（`line.split("|")[1]`）聚合 → `Record<date, DailyStats>`（先粗筛日期格式再 `parseStatsRow`，无效行跳过；跨零点段整段归**开始日**，与表里写的日期一致）；`monthCalendarCells(monthStartMs)`＝月历网格（**周一起**：头部补位 `(getDay()+6)%7`、尾部补到整周），单元 `{key, blank}`。
- **数据接线（main.ts `getStatusTyping`）**：读《码字记录.md》的那一次 IO 同时喂 `summarizeStatsFile`（时长/字数汇总）与 `summarizeStatsByDay`（日历）＝不多读一次盘；`StatusTyping` 新增 `daily`（含 `live?: true` 标记）与 `todayKey`。**当前未落盘段并入日历**：key＝`dayKeyOf(typeSeg.start)`（跨零点段归段起点那天），累加整段 `live` 口径、`segments+1`、标 `live:true`（悬停文案注明「含尚未落盘的当前段」），于是今天的格子随敲字实时增长、不必等 flush。
- **渲染（共用组件 `src/typing_calendar.ts` 的 `TypingCalendar.render(box, t, onChange)`）**：写字台**第三个 Tab 页「码字日历」的月历渲染**（`tab: "story"|"typing"|"cal"`，按钮排在「码字状态」之后、图标 `calendar`；月历不再出现在「码字状态」页里）：**页内不加说明段**（曾有的「有记录的日子：…」一行已按用户要求去掉），抬头直接打头＝‹ › 翻月＋`YYYY 年 M 月`＋（非当月时）「本月」＋右侧当月小结（本月合计字数／有记录天数／码字时长／**摸鱼时长**＝当月各段停顿合计）；网格＝7 个 `.aw-st-cal-wd` 星期头 + `monthCalendarCells` 单元（补位格 `.aw-st-cal-blank`＝`visibility:hidden` 保留网格占位），格内 `.aw-st-cal-day`（日期号）＋有记录时 `.aw-st-cal-num`（小字净增字数）、今天加 `.aw-st-cal-today`（强调色描边）。翻月状态存组件实例私有 `month`（epoch ms，**0＝跟随当前月**；会话内保持、不落盘），翻月/回本月通过 `onChange` 让调用方重绘承载区块（写字台＝`renderTyping(lastTyping)`；仪表盘已不接日历）。
- **格子详情卡＝自绘浮层（不用 `setTooltip`）**：内核 `setTooltip` 只接一行 string（写进 `aria-label`，`.tooltip` 里多行文案挤成一坨＝排版不可控）。卡片内容＝标题 `YYYY-MM-DD（周X）`＋两列对齐的「净增字数／**码字时长**／**摸鱼时长**／段数／平均速度」（`live` 再补一行「含尚未落盘的当前段」），**没有记录的日期也弹卡**＝一行「当天没有码字记录」（悬停任意日期都有反馈）。**交互口径**：桌面＝悬停（进格即显、离开网格即收，格内移动到小字上不掉）；触屏＝点按日期显、点别处收（共用件 `attachOutsideClose`）；滚动／翻月／重渲染／面板卸载一律收起。事件挂在**网格**上（委托）＝格子重建不丢监听。
- **点按日期＝选中态（v0.4.14+）**：点一下某格把它标成「选中」，再点同一格取消、点别的格换选（**只有 `click` 改选中，悬停不改**）。选中态存组件实例私有 `selectedKey`（空＝无选中，与会话内的 `month` 同口径、**不落盘**），翻月不丢（切回那个月仍高亮）。样式与「今天」**刻意不同色**：今天＝`--interactive-accent` 实线外框＋日期号强调色；选中＝`--color-orange`（缺失回落 `#e8843c`）外框＋内圈 `box-shadow` 环＋`--background-modifier-hover` 底色；同一格既是今天又选中时外框保留今天的强调色、选中靠内圈环与底色＝两种标记都看得见。点按只改 class（`toggleClass`）＝不重渲染，详情卡与滚动位置都不被打断。
- **样式（styles.css `.aw-st-cal*`）**：抬头 flex（窄容器 `flex-wrap:wrap`）＋下边框；`grid-template-columns: repeat(7,1fr)`、格 `min-height:3.1em`＋1px 边框＋`background-primary-alt`；数字 `font-variant-numeric: tabular-nums`；`@media (max-width:420px)` 再压一档格高与字号（手机抽屉里 7 列不挤）。 详情卡样式＝`.aw-st-cal-tip`（fixed 浮层、`pointer-events:none`、`z-index:999`）＋`-title`/`-row`/`-k`/`-v`/`-note`，数值一律 `tabular-nums` 上下对齐。注：`.aw-st-cal-today` 只用于今天格子，「本月」按钮另用 `.aw-st-cal-back`（避免同族类互覆）。
- **「本次码字」行尾状态标签＝此刻在不在写（v0.4.14+）**：快照字段 `typingNow`＝本次已开始 **且** 距 `typeLastEditAt`（本次内最后一次有效键入）≤ `typing_stats.PAUSE_MS`（30 秒）；本次未开始一律＝假＝显示「摸鱼」。显示口径＝`码字`（强调色＋加粗，`.aw-st-typing-sub.is-typing`）／`摸鱼`（淡色，沿用旁注样式），文字与配色只由这一个类切换。**实时性**：摸鱼→码字 由**敲字事件**立刻翻（main.ts 在 `typeActiveFlag` 跃变时调 `StatusView.markTypingActivity(true)`＝只改那一处 span 的文字、不重读《码字记录.md》）；反向（码字→摸鱼）交给写字台 10 秒定时器重渲染兜＝最长滞后 10 秒。标签 span 存私有 `typingStateEl`（`renderTyping` 赋值／`box.empty()` 前置 null），`isConnected` 已断＝不动。**只挂在这一行**（其余行无标签）。
- **口径提醒**：日历字数＝**净增**（与《码字记录.md》第三列、本次/累计字数同一口径，见 l2）；**摸鱼时长＝该天各段停顿合计**（＝该天跨度 − 码字时长，与写字台「摸鱼时长」＝墙钟 − 活跃同口径；`summarizeStatsByDay` 的 `pauseMs` 与 `summarizeStatsFile` 的 `pauseMs` 合计恒等）；无记录的日期不入 `daily`（格内无小字，但仍弹「当天没有码字记录」卡）；统计范围仍是**当前激活小说**（每本书各自的《码字记录.md》）。

## 引用索引（相关文档）

| 层 | 文件 | 承载内容 |
| --- | --- | --- |
| L3 | [l3-typing-stats.md](./l3-typing-stats.md) | `typing_stats.ts` 纯模块函数与 `main.ts` 接线（字段、事件、flush 链、文件格式） |
| L3 | [l3-main-ts-flow.md](./l3-main-ts-flow.md) | main.ts 通用辅助与事件注册惯例 |
| L3 | [l3-state-and-volumes.md](./l3-state-and-volumes.md) | storyPath/deskDocsPath 路径口径 |
| L3 | [l3-settings-page.md](./l3-settings-page.md) | 设置页顶层 key `typingSegmentMin` 的落盘与回落口径 |
| L2/L3 | [l2-writing-desk.md](./l2-writing-desk.md)、[l3-status-view.md](./l3-status-view.md) | 写字台「码字状态」Tab（与小说状态合并）的展示语义与实现（StatusTyping、refreshTyping、open-typing-record） |
