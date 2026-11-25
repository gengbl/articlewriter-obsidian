# L2：命令行（面板内指令输入框＝命令面板同款 SuggestModal）＋命令注册收口

> v0.4.13+（cli-driver 分支）。用户口径＝**贴合 Obsidian 插件哲学**：不做外部进程／URI 通道（初版 obsidian:// 方案已废弃撤销），一切照旧活在 Obsidian 窗口内。「命令行」补两个缺口——①**命令面板不能带参数**（键入「审阅 12」「编写 3 要点」直接驱动）；②**命令面板不该塞 87 条长命令**（注册收口＝Ctrl+P 只留核心 12 条，其余全部收进命令行，见下）。

## 行为约定

- **入口**：命令 `articlewriter:cli`（在 Ctrl+P 保留名单里）→ `main.ts openCliPalette()` 调起 `modals.ts CliPaletteModal`（`extends SuggestModal<CliAction>`＝与命令面板同一核心组件：输入框＋实时候选列表＋底部 Instruction 提示，核心 `Instruction＝{command, purpose}`⚠️不是 desc）。ribbon／写字台／面板按钮不受收口影响（本来就不走命令注册）。
- **命令注册收口（v0.4.13+）**：main.ts 不再直接 `addCommand`，全部 87 条走私有 `awCmd(id, name, callback)`＝一律登记进 `awCommands` 表（唯一事实源：id→name＋回调）；**仅 `PALETTE_IDS` 名单（核心 12 条＝选择工作目录/切换小说/创建新小说/创作章节/续写当前章/停止全自动写书/命令行/写字台/LLM 对话/人物关系面板/时间线面板/场景面板）同时 `addCommand` 进 Ctrl+P**。⚠️ 从名单挪进挪出＝重新 addCommand／退出核心注册＝用户既有快捷键失效，改动须在《使用说明》与 command-reference.md 同步口径。
- **候选＝全覆盖两来源**（`openCliPalette` 现建清单传进模态框）：手写 `CLI_ACTIONS` 表在前（浏览顺序稳定）＋`mergedCliActions` 把 `awCommands` 全表派生补全（`cliActionFromCommand`＝动词＝命令名「（」前短名、别名＝命令 id、kind=cmd、hint＝命令全名；按 target 去重＝手写动词优先）。留空浏览＝全部；输入任意词＝动词/别名**前缀命中**（「审阅12」不带空格也命中、英文 id 如 `pack-chapters` 可整段键入）；歧义前缀取最长动词（「读章大纲 5」＝read_chapter_outline 而非 read_chapter、「场景管理」不被短动词「场景」截胡）。
- **Ctrl+P 核心 12＝手写一等入口置顶（v0.4.13+）**：表首一块＝面板类短动词六条（`工作目录`/`对话`/`写字台`/`人物关系`/`时间线`/`场景`，别名带全名＋英文 id）＋既有五条补 id 别名（换书/建书/停止自动写作＝cmd 直调；编写/续写＝tool 通道等价）；被手写覆盖的 target 派生不再重复（⚠️ 去重后该命令的英文 id 别名只有手写 alias 提供，进手写块记得把 id 写进 alias）。
- **执行＝两条通道分派**（代码重用，不另写业务）：
  - `kind=tool` → **`chatExecTool(name, argsJson)`**＝对话面板 21 工具的同一条代跑路径（章定位 switchChapter、弹窗预答 chatToolCtx、取文 peekGenPanelText 全已封好）。含 LLM 写作命令（审阅/续写/重写/编写/润色/去AI味/连续编写）与生成命令（世界观/策划/全书大纲/卷大纲/展开大纲/时间线）与读类指令（读章/读文档/读章卷大纲/搜索/设当前章）。**写作/生成类产物仍进「生成过程」面板等你点保存＝人证闸门不变**；读类指令返回文本 → `TextPanelModal` 文本面板展示。
  - `kind=cmd` → **`awCommands.get(target).callback()` 直调**＝与命令面板执行同一回调（弹窗照旧在界面完成；命令是否进 Ctrl+P 不影响命令行可用性）。⚠️ 不再用 `app.commands.executeCommandById`——该通道补型已删（`src/obsidian_undocumented.d.ts` 现只剩默认热键三方法，见下「默认热键」条）。
- **默认热键＝可配置（v0.4.13+）**：设置页「命令行默认热键」文本框（`settings.cliHotkey`，缺省 `Ctrl+Shift+A`＝核心只占 Mod+P、实测空闲；存归一化字符串，留空＝无预设）。解析/序列化纯函数在 cli_palette＝`parseHotkeyString`/`hotkeyToString`/`CliHotkey`（大小写顺序随意、别名 option→Alt/esc→Escape 等；⚠️ 必须含修饰键，裸键一律拒）。生效路径＝`applyCliHotkey()`：核心把默认热键快照进 **`app.hotkeyManager`** 的 `defaultKeys`（baked 缓存），运行期改走 `hotkeyManager.removeDefaultHotkeys/addDefaultHotkeys`（补型在 `src/obsidian_undocumented.d.ts`；⚠️ **方法不在 `app.commands`**——首版误挂即运行时 TypeError，app.js 实测 `Commands.addCommand` 源码＝`e.hotkeys && app.hotkeyManager.addDefaultHotkeys`；调用带 typeof 守卫兜底旧核心）；id＝`manifest.id:cli`（核心 Plugin.addCommand 自动前缀）。onload 注册 `cli` 后立即调一次。⚠️ 坑＝**别经 addCommand 传 hotkeys**——会吃 `obsidianmd/commands/no-default-hotkeys` advisory 且 eslint-comments 禁定向 disable（`no-restricted-disable`），addDefaultHotkeys 路线零触发。用户在核心快捷键设置手动绑过该命令的，以用户绑定为准（覆盖默认值）。
- **章号回落**：写作类指令没写章号（`needsChapter` 且无数字）→ main.ts `currentChapterNum()` 回落《故事状态.md》`current_chapter` 的章号；没有当前章 → Notice 要求带章号。剩余文本（去掉已消费的数字段）＝ `instruction` 创作要点，与对话工具同键。
- **动作表单一事实源**＝`cli_palette.ts CLI_ACTIONS`（verb/别名/kind/target/hint/槽位旗标）＋`awCommands` 表（派生候选）；加命令＝只加一行 `awCmd`，命令行自动能键入。

## 测试与坑位

- `src/cli_palette.test.ts`（8 条＝留空全表/前缀候选排序、最长动词消歧、章节号+要点拆分、无数字回落语义 instruction 不丢、文档名/检索词/生成类 instruction 透传、命令→动作派生口径、合并去重＋手写段顺序不变＋id 别名整段前缀键入＋核心 12 一等入口置顶/面板短动词不重复派生、热键串解析/序列化往返）；**新增测试文件必须同时加进 package.json 的 entries**。
- `SuggestModal.onChooseSuggestion(item, evt)` 里读 `this.inputEl.value` 再 `parseCliInput(input, actions)`＝候选/解析共用模态框持有的合并清单（漏传第二参＝派生命令永远解析不到）。
- `awCmd` 的 callback 形参类型＝`() => unknown`：写成 `() => void` 会被 `obsidianmd/no-misused-promises` 批量标 75 条（async 命令回调返回 Promise）；advisory 基线 205 必须持平。
- ⚠️ 设置页文本控件两处排版口径（`styles.css`）：①「输入框太小」根因＝`.aw-form .setting-item-info{flex:0 1 auto}` 时长中文说明的 **max-content 当 flex basis** 几乎占满整行、控件列按比例被挤扁——修＝info 封顶 `max-width:60%`＋control `min-width:40%` 成对；②「与开关行对齐」＝`.aw-settings-form`（仅设置页、弹窗不吃）把 control **直接子代** input/select 设等宽 `min(130px,100%)` 贴右＋`text-align:right`（control `justify-content:flex-end`，toggle 同贴右＝同一视觉列；用户第二轮＝缩半＋说明列放宽为 info 80%/control 20%）；⚠️ 选择器必须 `>`（嵌 `.aw-phase-tabs-container` 面板里的输入框仍撑满、不误伤），手机端整组复位＝60/40＋占满＋左对齐。
- 纯 Node 环境测不到界面与执行（需要真机 Obsidian：命令面板调「命令行」试 `状态`、`审阅 1`、`管理卷`、`pack-chapters` 等；并确认 Ctrl+P 里只剩 12 条 articlewriter 命令）。

## 引用索引（相关文档）

| 层 | 文档/文件 | 说明 |
| --- | --- | --- |
| L3 | [code-structure.md](./code-structure.md) `cli_palette.ts`／`main.ts` 行 | 源文件职责 |
| L3 | [l3-llm-chat-view.md](./l3-llm-chat-view.md)／[l2-llm-writing-commands.md](./l2-llm-writing-commands.md) | `chatExecTool` 代跑通道与弹窗预答接缝细节、写作命令行为约定 |
| 横切 | [command-reference.md](./command-reference.md) | 各命令语义速查（id/参数不变，仅进不进 Ctrl+P 变了） |
| 用户 | 《使用说明.md》「4.6 命令行（面板内指令）」 | 用法与示例 |
