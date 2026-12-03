# L3 · 品牌图标资产与四处出口（v0.4.20+）

一句话：**一批品牌资产 → 四个出口（vault 内《使用说明.md》、设置页、README、Obsidian ribbon/命令）**，全部走同一批事实源，改图只改一次、跑一个脚本。

## 资产事实源与生成脚本

| 层 | 文件 | 说明 |
| --- | --- | --- |
| 原始素材（入库，`res/`） | `res/logo.png`（1536² 3D 瓷砖稿）、`res/Sidebar.png`（1536² 深色浮雕版）、`res/head.png`（2752×928 图标＋「构文」字标横幅） | ⚠️ 三张都**没有 alpha**：「透明背景」是画上去的浅灰棋盘／白底（四角 ≈(240,240,245)／(254,254,254)）。直接当图标＝带一块灰底 |
| 生成脚本 | `scripts/make_icons.py` | 确定性流水线（不调模型）。`python3 scripts/make_icons.py [--src-dir res] [--out res/icons] [--docs-out …] [--head-out …] [--head-width 720]` |
| 中间产物（`res/icons/`，**全部 .gitignore**） | `master-1024.png`／`articlewriter-{16..512}.png`／`flat-*`／`mono-{dark,light,brand}-*`／`brand-tile-1024.png`／`fullbleed-{256,512,1024}.png`／`head-transparent.png`／`articlewriter.ico`／`articlewriter-flat.ico`／`favicon.ico`／`articlewriter.icns` | 需要时可重产＝不入库；见下方脚本要点 |
| 矢量源（手写，入库） | `res/icons/articlewriter-glyph.svg`（彩色扁平＝光栅化成 `flat-*.png`）、`articlewriter-glyph-mono.svg`（`stroke="currentColor"` 描线）、`articlewriter-ribbon.svg`（彩色＋`var()` 主题化＝`src/icons.ts` 的主图设计稿） | **小尺寸与 UI 的唯一真相**：16/24px 下 3D 渲染稿会糊，矢量版不糊 |
| **入库成品（唯一进 git 的两张图）** | `docs/articlewriter-icon.png`（256px 方形图标，≈60KB）、`docs/articlewriter-head.png`（754×316 横幅卡片，≈157KB） | 都走 esbuild `.png=dataurl` 内联进 `release/main.js`（base64 约 80KB／210KB＝**加图要算 main.js 体积**）；README `<img>` 也 src 前者 |

脚本关键处理（踩过的坑都在里面）：

- `key_background()`＝**从四边泛洪**去「画上去的背景」（逐像素连续 → 能把柔和阴影一起吃掉），tol 16（logo）／10（Sidebar、head）。
- 主体实测 1188×1244 **不是正方形**＝程序图标必须正方 → `square_from()` 里 `crop.resize((side, side))` 归一。
- 用「从顶边扫、左边缘内缩 ≤2px 的那一行」测出**瓷砖圆角半径 ≈150px**，生成 4× 超采样圆角遮罩去乘 alpha＝掐掉残余阴影光晕（矩形遮罩会切掉圆角、纯 alpha 又留光晕）。
- 留 6% 透明安全边距；`fullbleed-*` 才是满幅版（**macOS/iOS 会自己套 squircle 遮罩**，用满幅版才对）。
- 小尺寸走 `rasterize()`＝ImageMagick 直接按目标尺寸渲染 SVG（比位图缩放清楚）。
- `write_icns()`＝**手写 ICNS 容器**（Linux 没有 `iconutil`）：11 个 PNG 条目按 Apple 类型码（ic07/ic14/ic13/ic09/ic12/ic08/ic10/ic05/ic06/ic11/ic04）打包；`file` 可识别为 `Mac OS X icon`（`magick identify` 读不了＝正常）。
- `Sidebar.png` 只出 `brand-tile-1024.png`（About/壁纸用）；实测 16–48px 浮雕对比不足＝糊成深色方块，**别当小图标**。
- `head_card()`＝head.png 去白底后**裁主体＋垫浅色圆角卡片**（填充 `#F7F8FA`＋细边）⚠️ **不能直接透明化**：字标是深藏青色，Obsidian 深色主题下＝看不见；卡片版在深浅两种主题下都读得清。宽度由 `--head-width` 控（720≈157KB／880≈220KB，PNG 必须留 RGBA＝卡片四角透明，转 RGB 会变黑角）。

## 出口 1：《使用说明.md》顶部横幅＋文末二维码（同一条资源投放管道）

- 事实源＝`src/usage_guide_default.ts` 的 **`USAGE_BUNDLED_IMAGES`**：`{key, name, dataUrl, size?}`，现含两项——`WECHAT_QR`→`articlewriter-wechat-qr.png`、`HEAD`→`articlewriter-head.png`（`size: 560`＝md 显示宽 `![[articlewriter-head.png|560]]`，实际文件 754px＝Retina 约 1.35 倍）。
- ⚠️ **表里只登记 md 真正引用的图**＝不给用户工作目录丢孤儿文件；方形图标 `articlewriter-icon.png` 现在**只**服务设置页 DOM（`USAGE_ICON_DATA_URL`），**不在表里、不落盘**。`usage_guide_default.test.ts` 有「一一对应」断言兜这条（多余投放＝报缺引用、漏登记＝报残留 `{{KEY}}`）。
- `embedUsageGuideImages()`＝`split/join` 替换 `{{KEY}}`（**不用正则**＝避免 `{`/`}` 转义坑，曾经踩过）；幂等。
- `main.ts writeUsageDocAssets(docPath)`：遍历该表 `atob`→`ArrayBuffer`→`vault.adapter.writeBinary()` 写到《使用说明.md》同目录（**移动端没有 Node Buffer，只能 `atob`**；单项解码失败只 `console.warn` 跳过、不阻断说明生成）。
- 启动自检 `syncUsageDocOnStartup()`：版本一致时**也按表补投**被用户删掉的资源（逐个 `adapter.exists`，命中缺的就整批重投一次）。
- ⚠️ 硬约束：**阅读模式不渲染 md 内联 `data:` 图＝空白**，所以文档里的图必须走资源文件＋wikilink（资源名带 `articlewriter-` 前缀防撞名）。

## 出口 2：设置页顶部品牌块

- `ArticleWriterSettingTab.getSettingDefinitions()` **首项**＝`render` 形态（`SettingDefinitionRender`）：`name`/`desc` 由声明式框架渲染（名称＝`构文（ArticleWriter）`、描述＝版本＋一句话），`render(setting)` 只做两件事——给行挂 `.aw-settings-brand`、把 `<img class="aw-brand-icon" src=USAGE_ICON_DATA_URL>` 建在 `setting.infoEl` 再 `insertBefore(img, infoEl.firstChild)` 挪到名称之前（⚠️ `SettingDefinitionBase.name` 是必填、没有 hideName，别用空串占名＝搜索里出现空行；图标插 `infoEl` 而不是 `settingEl`，样式才走 `.setting-item-info` 的 flex）。
- 样式＝`styles.css` 的 `.aw-settings-brand`（`.setting-item-info` 改 flex＋`gap:14px`；图标 56px、圆角 12px；`.is-phone` 降到 44px）。注意设置页里 `.aw-settings-form .setting-item-info` 有两条同名规则（max-width 80% 那条在前），别改错处。

## 出口 3：ribbon／写字台 tab／命令图标（矢量＝`res/icons/articlewriter-ribbon.svg`）

- `src/icons.ts` 两个常量：`AW_ICON_ID = "articlewriter"`；**`AW_ICON_SVG`＝品牌彩色主图**（深色瓷砖＋白纸折角＋两条紫色滑杆，无星芒＝24px 下星芒会糊成一个十字）；**`AW_ICON_MONO_SVG`＝单色描线版**（吃 currentColor，留给面板内 16px 小图标）。两者都**只放 `<svg>` 内部内容**（Obsidian 外套 `viewBox="0 0 24 24"`＋`fill=none`＋`stroke=currentColor`）。
- **颜色走 CSS 变量**：`addIcon()` 注入的是**内联 SVG**＝插件 `styles.css` 的变量会级联进来，所以瓷砖/纸/折角/紫色件写成 `var(--aw-icon-tile,#2B303C)` 这种「变量＋兜底色」。`styles.css` 里 `body`（浅主题）／`body.theme-dark`（深主题＝瓷砖提到 `#464F61`）各一档 ⚠️ **Obsidian 把 `theme-dark`/`theme-light` 挂在 `<body>` 上**＝必须写 `body.theme-dark`，写 `.theme-dark body` 匹配不到。不改的话深侧栏底下 `#2B303C` 的瓷砖会化进背景（只剩白纸）。
- 接线点（三处，全部同一个 ID＝改图标只改 `src/icons.ts`）：`main.ts` ribbon `addRibbonIcon(AW_ICON_ID, "打开写字台…")`；**`status_view.getIcon()` 返回 `AW_ICON_ID`**＝写字台 tab 头图标（旧值 `book-open`）；`awCmd("cli", …, { icon: AW_ICON_ID })`＝系统命令面板那一条的图标。
- 改几何＝同步 `res/icons/articlewriter-ribbon.svg`（设计稿，var 写法与 TS 一致）与 `src/icons.ts`；两者一致性可用「剥掉空白后字符串相等」核（脚本：抽 `AW_ICON_SVG` 数组里的字符串字面量拼回，注意数组元素**单双引号混用**＝正则要同时吃 `'…'` 与 `"…"`）。
- 注册时机：`onload()` 里**先** `addIcon(AW_ICON_ID, AW_ICON_SVG)`（obsidian 模块级 API）、再 `addRibbonIcon(...)`／`getIcon()` 才认这个 ID。
- `awCmd(id, name, cb, opts)` 的 `opts.icon` 只对进命令面板白名单（`PALETTE_COMMAND_IDS`，现只有 `cli`）的命令有意义：`addCommand({id, name, icon, callback})`＝系统 Ctrl+P 列表里带自绘图标；其余命令不进系统面板＝`icon` 无意义。
- 单色描线版的设计稿＝`res/icons/articlewriter-glyph-mono.svg`（与 `AW_ICON_MONO_SVG` 同口径）；彩色位图小尺寸套（`flat-*.png`）由 `res/icons/articlewriter-glyph.svg` 光栅化，供 Obsidian 之外的宿主用。

## 出口 4：README / README_ZN

- **README 是单文件双语、中文在前**（v0.4.20+）：`# 构文 ArticleWriter for Obsidian` → 图标 `<img>` → `## 第一部分 · 中文` → `---` → `## Part II · English`；顶部只留一张图标图片 `<img src="docs/articlewriter-icon.png" width="88" align="right" hspace="10">`＋一行版本。**`README_ZN.md` 停用＝只有一行跳转**（避免同一份内容两处维护），中文正文在 README.md 第一部分。
- ⚠️ README 里的「Base64 用法」披露段（社区审核会看）＝`atob` 次数口径：**唯一一处 `atob` 位于唯一的内置资源写盘循环**（二维码＋横幅两张图共用）。改管道/换图时同步这两段文案（**中/英文各一份，都在 README.md 内**＝`atob` 段与「工作流程」第 1 条各提一次内置图片）。

## 加/换一张内置图片的最短路径

1. 素材放 `res/`（入库，脚本输入）；跑 `python3 scripts/make_icons.py` → 成品落到 `docs/<name>.png`（**只有 `docs/` 下的成品入库**，`res/icons/` 全是 .gitignore 的中间产物）；
2. `usage_guide_default.ts` 加 import ＋ **仅当 md 要引用它**才往 `USAGE_BUNDLED_IMAGES` 加 `{key, name, dataUrl, size?}`（纯 UI 用的图只导出 dataurl 常量）；
3. `docs/使用说明.md` 里写 `{{KEY}}`；
4. `src/usage_guide_default.test.ts` 补断言（占位符已换掉＋资源名带前缀；「一一对应」那条会自动兜住漏登记/多余投放）；
5. 算体积：每张内联图＝base64（约原 PNG 的 1.33 倍）进 `main.js`，横幅级别（≈157KB）要确认 main.js 尺寸可接受；
6. `npm run gate`（含 `lint:obsidianmd`）＋ 同步 README 两处披露文案 ＋ 部署 vault。
