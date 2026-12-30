# RELEASE.md — 代码提交与版本发布约定（articlewriter-obsidian）

## 仓库与凭据

- GitHub 远端 `git@github.com:gengbl/articlewriter-obsidian.git`，分支 main；版本标签 `vX.Y.Z`（tag 打在版本号 bump commit 上，不指 HEAD）
- git 操作使用 `~/.git-credentials` 中 geng_bl 的既有凭据；REST API 用 curl `-u user:pass` Basic 鉴权即可通过
- **凭据提取陷阱**：URL 里端口是百分号编码（`%3a`），从整行解析 user/pass 时只取 `@` 之前的部分，否则主机名混进密码导致 401
- `.gitignore` 排除 `node_modules/`、`/release/`、`articlewriter-v*.zip`：**只有源码 + manifest.json + 文档进 git，zip 永不入库**（本地留一份）

## 版本号规则

- `manifest.json` 语义化版本；每批功能新增 / 修复在发布时 patch +1（如 0.0.3 → 0.0.4）。改完必须重新构建让 esbuild 把新 manifest.json 同步进 `release/` 再打包。

## 发布门禁：两类 lint（强制，v0.4.18+ 双门禁）

- **规则 A（自研门禁）**：任何提交 / 发布前必须跑 `npm run lint`（= `eslint src/`）且**零违规**；命中任一即视为发布失败、先修复再走后续步骤。v0.4.6+ 起门禁分三类：
  1. 四类 `@typescript-eslint/no-unsafe-*`（error/any 类型的赋值 / 调用 / 成员访问 / 返回）；
  2. **ES2019+ API 黑名单**（`no-restricted-properties`/`no-restricted-globals`）：flatMap/flat/trimStart/trimEnd/matchAll/replaceAll/at/Object.fromEntries/structuredClone/globalThis——把「src/ 只用 ≤ES2018 API」的约定从注释升级为硬拦截（外部检查器缺 @types/node 传递 lib 时这些退化为 error/any，曾命中 v0.4.6 评审 main.ts:5607 trimEnd）；
  3. `no-irregular-whitespace`（模板字面量内 U+3000/NBSP＝error；普通字符串/注释/正则放行，测试数据全角字符不误伤）＋ `@typescript-eslint/no-unused-vars`（`_` 前缀豁免）。
- **工具**：devDependencies `eslint` + `typescript-eslint`（flat config），配置在仓库根 `eslint.config.mjs`——类型感知解析（`parserOptions.project: ./tsconfig.json`），上述规则全部 error、不做其他风格检查；新规则上线前用探针文件自测（故意植入 trimEnd/flatMap/U+3000 确认被拦，v0.4.6+ 实测）。
- **背景与配套约定**：外部检查器（不含 `@types/node` 传递 lib 的类型环境）曾把超出 tsconfig lib（止于 ES2018）的 ES2019 API（`Array.prototype.flatMap`，src/md_docs.ts:296）判为 error 类型、一次触发全部四类告警——已改为显式循环修复。先例：prompts.ts 以 exec 循环替代 matchAll(ES2020)；已知实例清单见 l3-build-deploy.md「API 版本上限」条。
- **规则 B＝Obsidian 官方规则（v0.4.18+ 新增，同样零容忍）**：`npm run lint:obsidianmd`（= `eslint --config eslint.obsidianmd.mjs src/ --max-warnings 0`，`eslint-plugin-obsidianmd` recommended＋类型感知）必须**零 problem，warning 也算**。历史：v0.4.17 前该扫描只是 advisory，欠账 208 处；v0.4.18 全量清零并升级为硬门禁。**标准改法（照抄即可）**：
  - `@typescript-eslint/no-floating-promises` → 测试文件 `test(...)` 一律 `void test(...)`（仓内多数文件早已这么写）；src 里 fire-and-forget 同理 `void`。
  - `obsidianmd/prefer-active-doc` → 别用全局 `document`：监听/建元素都用**承载元素自己的 doc**——面板 `this.containerEl.doc`（add 与 remove 必须同一 doc，否则摘不掉）、共用画布 `this.bodyEl.doc`、往某容器里建 SVG 用 `宿主元素.doc.createElementNS(...)`；浮层挂 `this.containerEl.doc.body`（popout 窗里挂全局 `document.body`＝看不见）。
  - `obsidianmd/prefer-instanceof` → 跨窗 `el instanceof HTMLElement` 会假阴性：改 Obsidian 增补的 `node.instanceOf(HTMLElement)`（配合 `ev.targetNode`＝popout 安全的 target）；`relatedTarget` 无对应增补，用 `row.contains(rt as Node)` 这类窄化断言替代（注释写明理由）。
  - `no-useless-assignment` → 删掉「读不到的初值」：`let x: T;`（分支穷尽赋值）或改成 `const x = await promise.catch(() => null); if (!x) return;`（取代 `let x = …; try { x = await … } catch { return }`）；循环里找首行改 `arr.find(...)`。
  - `@typescript-eslint/no-base-to-string` → 不 `String(unknown)`：按 `typeof` 分支只 stringify 标量，对象/数组返回空串。
  - `obsidianmd/no-static-styles-assignment`（v0.4.17 已清零）→ 静态样式进 `styles.css` 类（动态坐标走 `el.setCssStyles({...})`）。
- 一把梭跑全套门禁＝**`npm run gate`**（build → `node --check release/main.js` → lint → lint:obsidianmd → test）；新增命中一律就地修，**不得加 `eslint-disable` 绕过**（确属误报先与用户确认再局部豁免）。

## 代码提交流程（每次任务收尾）

1. `npm run gate` 全绿（＝`npm run build && node --check release/main.js`＋`npm run lint`＋`npm run lint:obsidianmd --max-warnings 0`＋`npm test`，发布门禁两类 lint 见上节）
2. 部署：`release/` 下全部文件覆盖复制到 `/home/fosky/workspace/geng_bl/.obsidian/plugins/articlewriter/`（vault 根 = `/home/fosky/workspace/geng_bl`，内含用户工作目录「我的工作/写书计划」；2026-10-09 实测确认——旧记载的 `/home/fosky/.obsidian/geng_bl` 已不存在）
3. 按 AGENTS.md「工作更新写回约定」修订条目 + CHANGELOG.md 末尾追加一行摘要
4. `git add <显式列出改动文件>`（不用 `git add .`）
5. `git commit -m "vX.Y.Z：中文摘要"`（非发布的普通提交直接写功能描述即可）
6. `git push origin main`



## 发布打包与上线流程（用户要求"打包发布"时）

1. bump `manifest.json` version ＋ **`README.md` 顶部「当前版本 / Current release」行同步改为同一版本**（唯一事实源＝README.md；README_ZN.md 只是跳转桩无版本号）
2. `npm run build` 重建（esbuild 自动拷入新版 manifest.json、styles.css；写作指南 WRITING_GUIDE.md 自本次起不再拷入 release/）+ `npm run lint` 必须零违规——四类 no-unsafe-* 任一命中即中止发布、修复后重跑
3. **整体压缩 `release/` 全部文件**：`cd release && zip ../articlewriter-v<版本>.zip *`——release/ 现仅含 main.js / manifest.json / styles.css（不含 WRITING_GUIDE.md），直接整目录打包即可
4. 提交打标签：`git add manifest.json …` → commit → `git push origin main` → **`git tag <版本>`（无 v 前缀，如 `0.4.5`）打在版本号 bump commit 上、不指 HEAD** → `git push origin <版本>`——CI 自动重建、签名并创建 GitHub Release。**主仓 push 即触发 release.yml**（v0.4.2+ 实测，无需再向 `articlewriter-obsidian-git` 镜像克隆同步，见 [agents/l3-build-deploy.md](./agents/l3-build-deploy.md)「GitHub 镜像同步（已停用于 v0.4.2+）」）；若 `git push` 因 `~/.ssh/config` 的 github.com `ProxyCommand` 失败，改用 `GIT_SSH_COMMAND="ssh -o ProxyCommand=none -o BatchMode=yes" git push …` 直连（2026-11-17 实测可用，勿改用户 ssh 配置）
5. **验证**：确认 GitHub Release 存在且恰为三个散文件（main.js / manifest.json / styles.css）
6. 需要修正已发布的资产时：Web UI 删除旧 Release 后重新上传

## GitHub Release 要求（社区插件目录校验）

- GitHub 仓库 `gengbl/articlewriter-obsidian`（标签**无 v 前缀**，如 `0.0.7`；历史为工作树拷贝式独立提交，非 clone），其 tag 对应的 Release **必须把 `main.js`、`manifest.json`、`styles.css` 作为独立资产直接上传**——校验器只认 Release assets 里的散文件，zip 内的不算；**不要把 `articlewriter-v<版本>.zip` 传进 GitHub Release**（CI 不打包/上传 zip）。
- **现已自动化**：`.github/workflows/release.yml` 在新 tag 推送时触发（也可 Actions → Run workflow 手动跑）：checkout → npm ci → npm run build（官方未 patch 的 obsidian d.ts 下 tsc 零错误已验证）→ gh release create/update，资产只传 `main.js` / `manifest.json` / `styles.css` 三个散文件（v0.0.14 后不再包含写作指南 WRITING_GUIDE.md；**不打包、不上传 zip**；已存在的 release 走 --clobber 覆盖同名资产，不会删除旧版残留的其他文件[如 0.0.14 Release 上仍挂着的 WRITING_GUIDE.md 需手动删除]）→ `actions/attest-build-provenance` 对 main.js/styles.css/manifest.json 签名（消除目录校验「Missing artifact attestations」建议项）。workflow `permissions:` 必须同时声明 `contents: write` + `id-token: write` + **`attestations: write`**——缺最后一项时 attest 步骤报「Failed to persist attestation: Resource not accessible by integration」（persist/create-storage-record 经 REST create-an-attestation 落库所需；Rekor/Fulcio 透明日志条目不受影响、照常生成），v0.0.9 补齐后推 tag 验证通过。注意 tag 触发的运行取的是**打 tag 那一刻**的 workflow 文件，修完 CI 须推新 tag 或走 workflow_dispatch 才生效。tag 与 manifest version 不一致立即失败；无 tag 手动运行时以 HEAD 的 manifest version 为目标。
- CI 不可用时的手动回落：Web UI `https://github.com/gengbl/articlewriter-obsidian/releases/new?tag=<版本>&target=main`，上传本地 `release/` 三个散文件（main.js / manifest.json / styles.css；WRITING_GUIDE.md 不再上 GitHub，同样不传 zip），发布说明用下方模板。
- manifest minAppVersion 必须覆盖代码用到的全部 API 的 @since 版本（当前 =1.13.0：声明式设置 getSettingDefinitions 等 @since 1.13.0、fileManager.trashFile @since 1.6.6），否则 `obsidianmd/no-unsupported-api` 报错。
- **`manifest.name` 只能 ASCII（v0.4.15 实测坑位）**：给插件加中文名「构文」时把 name 写成 `"ArticleWriter 构文"`，社区目录校验直接返回「The name "ArticleWriter 构文" is not allowed in the directory. Your entry has been hidden until you change the name in your manifest.json」＝**条目从市场隐藏**。正确做法＝`name` 保持 `"ArticleWriter"`、**不加 `displayName`**（manifest 无该字段）、中文名写进 `description` 开头＋内置《使用说明》/「关于」页；出现该报错要**出新 patch 版本重发**（旧 tag 的 Release 资产里 manifest 已带坏名字，别复用版本号），提交目录的 PR 随之更新。

## Release 保留策略（策略已定、**暂缓执行**）

- 口径＝**只保留最近 5 个 Release**（按 `published_at` 倒序）。2026-12-03 实测：共 **58 个** Release，保留 `0.4.20 / 0.4.17 / 0.4.16 / 0.4.15 / 0.4.12`，待删 **53 个**（`0.4.11` 及更早）。**用户决定＝先不删，等 GitHub 空间吃紧再执行。**
- 执行器＝`scripts/trim_releases.py`（已就位、`--dry-run` 已验证）：`python3 scripts/trim_releases.py --dry-run` 无需凭据只出清单；真删＝`umask 077 && read -rs PAT && printf '%s\n' "$PAT" > /tmp/gh_pat` 后 `python3 scripts/trim_releases.py --yes`，跑完 `rm /tmp/gh_pat`。
- ⚠️ 三条硬口径：①**只删 Release、保留全部 git tag**（`DELETE /releases/{id}`，绝不 cleanup-tag／不删 refs/tags）——tag 是发布锚点，保留后才能像 0.4.11 那样重推 tag 让 CI 重建 Release；②**市场提交版本必须留在保留范围内**（当前提交版本 ≥0.4.12，安全），将来若市场仍指向更旧的版本号先把 `--keep` 调大；③本机**无 GitHub 写凭据**（无 `gh` CLI、`~/.git-credentials` 里 0 条 github 行、那条 `geng_bl` 是内网 Gitea），SSH key 只能推 git、调不了 REST，所以删除必须先拿 PAT（Fine-grained、仅本仓、**Contents: Read and write**）。
- 顺带收益：`0.0.7–0.0.14` 那批旧 Release 挂着 4–5 个资产（含已废弃的 `WRITING_GUIDE.md`/zip＝上文「需手动删除的残留」），一并清掉。
- 顺带发现（**未处理**）：仓库根仍跟踪着 v0.2.2x 时代的陈旧拷贝 `main.js`(2.08MB)／`main.ts`／`plugin_config.ts`／`llm_chat_view.ts`（最后改动 2026-11-08/09，src/ 拆分后已失效）。⚠️ 社区目录校验器只在**仓库根**／`dist`／`build`／`out` 找构建产物 `main.js`，而这个根 `main.js` 是陈旧构建物＝有被判成构建产物的风险；清理＝`git rm main.js main.ts plugin_config.ts llm_chat_view.ts`（历史里仍在；`.git` 29MB、不必重写历史）。

## 发布说明模板

```
**vX.Y.Z**

- 中文要点，每条一个改动（功能 / 修复 / 行为变更），保持精简
```

## 坑位记录

- zsh 行首不要写未加引号的 `===`（= 展开报错）；本机 curl 不支持 `-F "body<文件"` 语法（报 "badly used here"），正文用 shell 变量经 -F 传或改用 JSON
- 标签已存在 release 时必须先删再重建；删除后重新取新建页（csrf 可能变化）
