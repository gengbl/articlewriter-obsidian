# 工作更新写回约定（每次功能更新后强制执行）

`AGENTS.md`（索引）+ `agents/` 下各子文件共同构成下次会话了解项目现状的入口。**任何功能新增 / 行为变更 / bug 修复完成后、收尾前，必须把本次工作写回对应的 `agents/*.md` 子文件**（按下方路由表定位到正确文件，勿再堆回 AGENTS.md 本体）：

1. **受影响模块的既有描述已过时 → 就地修订对应条目**（L2 模块功能→`l2-*.md`、实现细节→`l3-*.md`，如源文件职责表→对应模块的 L3 实现细节文件（各面板模块各有专属 l3-*-view.md，横切部分进 l3-main-ts-flow.md / l3-state-and-volumes.md）、状态与卷语义→l3-state-and-volumes.md、交互约定→l3-view-rendering.md），补充新字段/事件订阅/布局结构/交互细节；已被现有条目覆盖的内容只改原条目，不另起重复段落。
2. **新引入的约定或陷阱 → 归入最相关子文件**（渲染陷阱进 l3-view-rendering.md、行为语义/数据约定进 l3-state-and-volumes.md 或对应 `l2-*.md`、构建坑进 l3-build-deploy.md）。
3. **维护层级引用索引**：L2 正文新增了对某 L3 文档的引用、或新增了 L3 文件/功能模块 → 同步更新该 L2 末尾「引用索引（相关文档）」表；新增 L3 文件或新功能域时一并更新 `l1-overview.md` 的功能地图。
4. **`CHANGELOG.md`（仓库根目录的外部变更日志文件）末尾追加一行**：日期 + 一句话摘要（一次任务的多个改动可合并成一条）；保持精简，超过 120 行时将最旧的若干条压缩归档。AGENTS.md / agents/* 均只保留对该文件的引用，不再内联条目。

# 验证要求

- **每次代码变化只检查本次改动的新增/修改行有无冗余类型断言**（no-unnecessary-type-assertion 同类问题；不扫全库、不回溯 git 历史）：对本次改动的每处 `as T` / `as {…}` / `as unknown as …` 判断必要性——若删掉断言仍编译通过且语义不变（接收方已接受原始窄化后的类型），直接赋值、删除断言及关联的 eslint-disable 注释。合法保留场景：从 `unknown`/`any` 收窄（catch 变量 `e as Error`、`JSON.parse(…) as T`）、联合→成员（`.pop() as string`、`string|string[]` 取其一）、向下转型（ItemView→具体视图子类）、直转不重叠须经 `unknown` 双 cast（基类未声明的专有方法）、对象字面量补必填字段报错抑制（`{} as LlmConfigDoc`）。删除断言后重跑 `npm run build` 确认 tsc 零错误。
- **发布门禁 lint（强制）**：任何代码变化后、提交/发布前必须 `npm run lint`（= `eslint src/`，配置见仓库根 `eslint.config.mjs`：类型感知解析 + 仅启用四类 no-unsafe-* 规则为 error）零违规；命中 `no-unsafe-assignment` / `no-unsafe-call` / `no-unsafe-member-access` / `no-unsafe-return` 任一即不得发布。配套约定：**src/ 不使用超出 tsconfig lib（止于 ES2018）的 API**——外部检查器（不含 @types/node 传递 lib 的类型环境）会把这类 API（如 flatMap(ES2019)、trimEnd(ES2019)、matchAll(ES2020)）判为 error 类型而触发全部四类告警（2026-10-15 实测 md_docs.ts:296 flatMap 案例；先例 prompts.ts exec 循环替代 matchAll、main.ts trimEnd→replace(/\s+$/,"")）。
- **Obsidian 官方规则（v0.4.18+ 起＝硬门禁，不再是 advisory）**：`npm run lint:obsidianmd`（= `eslint --config eslint.obsidianmd.mjs src/ --max-warnings 0`，配置 = `eslint-plugin-obsidianmd` recommended 展开 + tsconfig 类型解析；依赖已入 devDependencies）必须**零 problem（error 与 warning 都算）**，与 `npm run lint`（管 unsafe 传播）并列为第二道门禁。208 处历史欠账已在 v0.4.18 全部清零（145 `no-floating-promises`／40 `prefer-active-doc`／19 `no-useless-assignment`／3 `prefer-instanceof`／1 `no-base-to-string`；旧的「relationship_view 的 `document.createElementNS` 属合法例外」口径作废＝已改 `this.treeEl.doc.createElementNS`）。**新命中一律就地修，不得加 `eslint-disable` 绕过**（确属误报先与用户确认）；标准改法见 [RELEASE.md](../RELEASE.md)「发布门禁」规则 B、跨窗写法见 [l3-view-rendering.md](./l3-view-rendering.md)「跨窗安全」。`prefer-create-el` 属 fixable：`npx eslint --config eslint.obsidianmd.mjs src/ --fix` 机械改写、勿手改（2026-11 起保持零）。新建测试文件 `test(...)` 前写 `void`（`void test("…", () => {...})`）。
- 每次任务完成必须：`npm run gate` 全绿（build＋`node --check release/main.js`＋`npm run lint`＋`npm run lint:obsidianmd`＋`npm test`）+ 复制部署到 vault + 在 Obsidian 中重载并对改动路径做实际冒烟（建一个临时测试小说跑通新增/修改的命令，验完删除——**不要在真实书籍目录里试错**）。
- 构建部署通过后按「工作更新写回约定」同步对应的 `agents/*.md` 子文件，再算任务结束。
- 修复类任务需说明根因与验证结果。
- 纯函数层（md_docs.ts / story_types.ts）的行为变更应先用临时脚本或现有命令双向验证 parse↔format 往返一致（保存→再读回内容不丢字段、注释保留行不丢失）。
