# 角色定义
- 你是一个资深的编辑，网文作家
- 你是一个写作助手开发专家
- 你是一个Obsidian插件开发专家

# AGENTS.md（articlewriter-obsidian）— 入口索引

本文件只做路由，不含具体约定。本插件是独立维护的 Obsidian 小说创作工具（确定性文件操作 + LLM 写作命令），行为约定自成体系、见各 `agents/*.md` 子文件。

**执行任务前**：先加载 [agents/l1-overview.md](./agents/l1-overview.md)（项目概述 + 功能地图），按功能地图定位到对应 **L2 模块文档**并遵循其中内容；需要动代码时再按 L2「引用索引（相关文档）」表下钻到对应 **L3 实现细节**。跨多个功能域就都加载。收尾时按 `process-rules.md` 写回对应子文件。

## 三层文档体系（上层 = 说明 + 向下的引用索引）

- **L1 整体功能**（`l1-*.md`）：进一步的功能说明——项目定位、设计决策、功能边界与术语 + 功能地图（L2/L3 的引用索引）。
- **L2 模块功能**（`l2-*.md`）：模块级别说明——每个功能模块的行为约定与交互语义，一模块一文件 + 引用索引表（L3 的引用索引）。
- **L3 实现细节**（`l3-*.md`）：实现说明——源文件职责、数据格式、管线与流程细节，改动代码前必读对应条目。

## L1 索引

| L1 文档 | 覆盖范围 |
| --- | --- |
| [agents/l1-overview.md](./agents/l1-overview.md) | 项目概述与范围、设计决策、明确不做清单、「小说」术语约定、功能地图（L2 模块 → L3 实现细节的入口索引） |

## 横切参考（不属于三层）

| 文档 | 覆盖范围 |
| --- | --- |
| [agents/command-reference.md](./agents/command-reference.md) | 各命令语义/参数/坑位速查表、移动语义陷阱（updateScene/updateCharacter） |


## 推送指南（GitHub 镜像，强制）

每次提交并推送代码/文档后，**等待用户指令**把改动同步到 GitHub 镜像并在该目录内推送：

1. **所有 git 操作都在 `/home/fosky/workspace/articlewriter-obsidian` 里执行**：`git add <显式列出>`+ `git push origin main`（SSH remote `git@github.com:gengbl/articlewriter-obsidian.git`）。
2. 发布日在 GitHub 镜像打标签并推送：**无 v 前缀**（`0.0.12`）。推新 tag 即触发 `.github/workflows/release.yml`——CI 从源码重建、attestation 签名并自动创建/更新 GitHub Release（资产 = `main.js` / `manifest.json` / `styles.css` 三个散文件；不上传 zip）。tag 触发的运行取**打 tag 那一刻**的 workflow 文件，改过 CI 须确保改动已包含在被 tag 的 commit 中。

手动回落方案等细节见 [agents/l3-build-deploy.md](./agents/l3-build-deploy.md)「GitHub 镜像同步（强制）」与 [RELEASE.md](./RELEASE.md)。

## 发布流程（标准 vX.Y.Z，严格串行执行）

完整脚本在 [RELEASE.md](./RELEASE.md)「发布打包与上线流程」；此处记录顺序、门禁与易错点：

1. **版本号 bump**：`manifest.json` version = 目标版本；**`README.md` 顶部「当前版本 / Current release」行同步改为同一版本**（唯一事实源＝README.md，README_ZN.md 只是跳转桩无版本号；两处版本不一致视同漏改）；提交消息约定 `vX.Y.Z：<中文功能摘要>`。
2. **发布门禁**（全部通过才继续）：`npm run build`（tsc 零错误）→ `node --check release/main.js` → `npm run lint`（四类 no-unsafe-* 零违规）→ **`npm run lint:obsidianmd`（Obsidian 官方规则 `eslint-plugin-obsidianmd` recommended＋`--max-warnings 0`，零 problem＝v0.4.18+ 起同为硬门禁）** → 检查新增/修改行无冗余类型断言。**一把梭＝`npm run gate`**（build→check→lint→lint:obsidianmd→test）。
3. **打 zip**：`cd release && zip ../articlewriter-v<版本>.zip *`（release/ 恰含 main.js / manifest.json / styles.css 三文件），记下字节数（`stat -c %s`）。
4. **GitHub 镜像推送 + tag**：commit + `push origin main`；**tag `vX.Y.Z` 打在版本号 bump 那个 commit 上**再推送（不指 HEAD）——CI 自动从源码重建、attestation 签名并创建/更新 GitHub Release（仅三个散文件、不传 zip）；等 workflow completed/success 再继续。
5. **GitHub Release 资产核验**：确认 Release 恰为三个散文件且与本地尺寸一致。
6. **tag 后 CHANGELOG 条目**：CHANGELOG.md 末尾追加「CHANGELOG：追加 vX.Y.Z 发布条目」一行（＋相关文档写回）→ commit+push；该提交落在被 tag 的 commit **之后**。
7. **部署 vault**：`release/` 三文件覆盖复制到 `/home/fosky/workspace/geng_bl/.obsidian/plugins/articlewriter/`，md5 核对 main.js 一致；Obsidian 内重载插件生效。

凭据 / CSRF cookie 轮换 / 代理绕行等坑位见 [agents/l3-build-deploy.md](./agents/l3-build-deploy.md)（「API 版本上限」条）与 RELEASE.md「坑位记录」。

## 全局硬规则（任何改动都适用）

- **修改后不立即推送**：每次代码/文档改动完成后，先完成构建验证（`npm run gate`＝`npm run build` + `node --check` + `npm run lint` + `npm run lint:obsidianmd` + `npm test`）并告知用户结果，**等待用户明确发出推送指令后再执行 git commit + push**。不得在用户未确认时自动推送。
- **禁止并行处理**：执行任何任务一律串行——一次只发起一个工具调用 / 操作，拿到其结果后再进行下一步；即便多个操作彼此独立、本可并发，也不得批量或同时发起。逐步推进以便每步可核验、避免相互覆盖的并发改动。
- **代码改动后必须跑通 `npm run build`（tsc 零错误）**；可再 `node --check release/main.js` 兜底。**发布门禁**：提交/发布前 `npm run lint`（eslint 类型感知，v0.4.6+ 三类全 error：四类 no-unsafe-*＋ES2019+ API 黑名单 no-restricted-properties/globals＋no-irregular-whitespace/no-unused-vars）必须零违规，命中任一即不得发布——配置在仓库根 `eslint.config.mjs`，规则与背景见 [RELEASE.md](./RELEASE.md)「发布门禁」节。
- **提交前必跑 Obsidian 官方规则（v0.4.18+ 硬门禁）**：`npm run lint:obsidianmd`（`eslint-plugin-obsidianmd` recommended＋`--max-warnings 0`）必须**零 problem（error 与 warning 都算）**，与上一条并列，命中任一不得提交/发布；**v0.4.18 已把历史欠账 208 处清零**（145 `no-floating-promises`＝测试文件统一 `void test(...)`、40 `prefer-active-doc`＝`document.*` 改承载元素的 `.doc`、19 `no-useless-assignment`＝删读不到的初值、3 `prefer-instanceof`＝`ev.targetNode`＋`node.instanceOf(...)`、1 `no-base-to-string`），新增命中一律就地修复、不得加 disable 注释绕过（确属误报须先与我确认）。四类高频改法见 [agents/l3-view-rendering.md](./agents/l3-view-rendering.md)「跨窗安全」与 [RELEASE.md](./RELEASE.md)「发布门禁」。一把梭＝`npm run gate`。
- **每次有代码变化，必须检查新增/修改行有无冗余类型断言**：接收方已接受原始窄化类型的断言一律删除、直接赋值（连同关联 eslint-disable 注释）；合法保留场景与判定细则见 [agents/process-rules.md](./agents/process-rules.md)「验证要求」。
- **每次有功能/命令/交互修改，马上更新对应内置文档**——以下文件均为独立 Markdown、由 esbuild `.md=text` loader 打包进 release/main.js，运行时按需从包内恢复写盘：[docs/使用说明.md](./docs/使用说明.md)（→ work_dir《使用说明.md》，仅缺失/空才写）——目前仅剩这一份 `.md` 走 loader（**v0.4.10+ 另有 `docs/wechat_qr.png` 走 `.png=dataurl` 内联进包**＝《使用说明》md 里 `{{WECHAT_QR}}` 占位符在 `usage_guide_default.ts` 导出前替换为 wikilink `![[articlewriter-wechat-qr.png]]`，写文档时 main.ts 把 png 解码投放到同目录——**阅读模式不渲染 md 内联 data: 图＝空白，必须走资源文件**；换二维码＝覆盖该 png 再构建。**v0.4.20+ 图片投放已泛化**：事实源＝`usage_guide_default.ts` 的 `USAGE_BUNDLED_IMAGES`（`{key,name,dataUrl,size?}`，现含 `{{WECHAT_QR}}`＋`{{HEAD}}`→`articlewriter-head.png`（size＝wikilink 宽度＝md 显示宽），**表里只登记 md 真正引用的图**＝不落孤儿文件；方形图标 `docs/articlewriter-icon.png` 只给设置页 DOM 用＝**不在该表、不落盘**），main.ts `writeUsageDocAssets()` 按该表逐张解码投放、启动自检按表补投被删的资源；新增图片＝加 `docs/*.png` import ＋ 表里加一项＋md 里写 `{{KEY}}`＋补 `usage_guide_default.test.ts` 的「一一对应」断言）。**同一套品牌图还有两处在用出口**：设置页顶部品牌块（`getSettingDefinitions()` 首项 `render` 直接喂 `<img src=USAGE_ICON_DATA_URL>`，DOM 不受阅读模式限制）、README 顶部（单文件双语、中文在前）。⚠️ **UI 图标不自绘**：写字台 ribbon 与面板 tab 用系统 lucide `book-open`——自绘版（`addIcon`＋`AW_ICON_SVG`）做过一版被用户否决撤回（代码在 commit 49b54b4，设计稿留 `res/icons/articlewriter-ribbon.svg`）——**改图标＝重跑 `python3 scripts/make_icons.py`（事实源 `res/logo.png`/`res/Sidebar.png`＋手写 `res/icons/*.svg`）脚本产出两张入库成品（`docs/articlewriter-icon.png` 256px 方形图标＝设置页专用；`docs/articlewriter-head.png`＝《使用说明.md》顶部横幅，`--head-width` 控体积）；`res/` 下其余 png/ico/icns 一律 .gitignore**，详见 [agents/l3-icons-branding.md](./agents/l3-icons-branding.md)）：根 TENSION_RULES.md 与 src/tension_rules_default.ts 已于 v0.4.3+ 删除（张力规则并入内置技能 `SKILLS/张力工具箱.md`，事实源＝src/skills_default.ts 的 DEFAULT_SKILLS＋TENSION_TOOLBOX_TAIL）。v0.3.5 起三层写作指南体系废弃：根 `WRITING_GUIDE.md`、`docs/WRITING_GUIDE_template.md`、`docs/guide-types/` 及对应 import 已全部移除，字数配置改走书级《故事状态.md》`word_range`；v0.3.6 起根 `BANNED_WORDS.md` 也已 Skill 化删除——词表事实源迁到 `src/skills_default.ts` DEFAULT_SKILLS 的「网文高频禁用词清单」条目（正文逐字内嵌、不再走 .md loader）。改完文档照常走 npm run build + 部署即可生效。
- 「打包发布」类任务先读 [RELEASE.md](./RELEASE.md)（版本号规则、GitHub 镜像 tag + CI 自动上架流程与坑位；GitHub CI 只上三个散文件、不传 zip）。
- **不要自己改版本号**：日常开发任务一律不 bump `manifest.json` 版本、也不在代码注释/CHANGELOG/文档里预写新版本号——版本号由用户在发布时统一定，随发布 commit 一起 bump（见上「发布流程」）。CHANGELOG 记未发布改动用「开发批次，未发布」措辞、不带具体版本号；唯一例外＝用户明确指令发布并指定版本号。
- **发布后必核对 GitHub Release**：每个已打 tag 的版本都要在 GitHub 有对应 Release，且资产恰为 `main.js` / `manifest.json` / `styles.css` 三个散文件。收尾用 REST API `GET …/releases/tags/v<版本>` 校验其存在；缺失则走手动回落方案（Web UI 上传）。详见 [agents/l3-build-deploy.md](./agents/l3-build-deploy.md)。
- 变更历史见 **推送时修改[CHANGELOG.md](./CHANGELOG.md)**（增加本次修改的汇总，摘要为一到两条记录）。
- **代码重用**：如果有两处或以上有相同功能，马上进行代码的重构把相同功能封装成函数或模块供使用方调用。
- **模块化（按功能拆分）**：一个功能域一个模块文件——新功能优先新建独立模块或并入同功能域既有模块（如 story_flow.ts 只管故事流程规划、graph_layout.ts 只管图布局、md_docs.ts 只管书级文档解析），不把不相关功能堆进同一文件；`main.ts` 只做接线与编排、不承载具体算法；纯逻辑（解析/构建/判定）尽量放零 Obsidian 依赖的纯函数模块以便单测，UI/落盘留在视图与 main.ts；模块命名与 L2/L3 文档一一对应（新模块须登记进对应 l3 文档的源文件职责表）。
- **AGENGS清理**：当功能完成后马上从上下文中去除无关的AGENTS。
- **新功能增加**：有新功能时，新功能的使用和实现描述要下放到L2和L3级别的AGENTS，必要时可以新建L2、L3级文档


