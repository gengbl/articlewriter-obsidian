# L3 · 品牌图标资产与三处在用出口（v0.4.20+）

一句话：**一批品牌资产 → 三个在用出口（vault 内《使用说明.md》横幅、设置页顶部图片、README 图片）**，全部走同一批事实源，改图只改一次、跑一个脚本。
**UI 图标（ribbon／面板 tab）不自绘**＝试过被否决，见「出口 3」；`res/icons/` 里那套矢量与 png/ico/icns 是资产库与备用（Obsidian 内没有可插位）。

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

## 出口 3：ribbon／写字台 tab／命令图标 —— **当前不接**（设计稿留着）

**结论（v0.4.20 实测后用户否决）：写字台的 ribbon 与面板 tab 头仍用系统 lucide `book-open`，插件不再自绘 UI 图标。** 试过一版自绘彩色瓷砖图标（`addIcon()` 注册＋ribbon＋`status_view.getIcon()`＋`awCmd(..., {icon})`），效果不满意已整体撤回：`src/icons.ts` 已删、`styles.css` 的 `--aw-icon-*` 变量块已删、`awCmd` 的 `opts.icon` 参数已去掉。**撤回过程的完整代码在 git 里（commit `49b54b4`）**，接回＝恢复 `addIcon(AW_ICON_ID, svg)` ＋ ribbon/`getIcon()` 两处 ID ＋（可选）`awCmd` 的 icon 参数。

留下的东西（都不是运行时依赖）：

- `res/icons/articlewriter-ribbon.svg`＝ribbon 用过的彩色图设计稿（含主题化写法）；`articlewriter-glyph-mono.svg`＝描线版；`articlewriter-glyph.svg`＝彩色扁平版（脚本靠它光栅化 `flat-*.png`）。
- **踩到的两条口径**（将来真要接 UI 图标会再撞上）：
  1. `addIcon()` 注入的是**内联 SVG**＝插件 `styles.css` 的 CSS 变量能级联进来，所以颜色可以写 `var(--aw-icon-tile,#2B303C)` 这种「变量＋兜底色」；但 **Obsidian 把 `theme-dark`/`theme-light` 挂在 `<body>` 上**＝必须写 `body.theme-dark {}`，写 `.theme-dark body` 匹配不到。不改的后果＝深侧栏底下 `#2B303C` 的瓷砖化进背景（只剩一张白纸）。
  2. 24px 下**星芒会糊成十字**、3D 渲染稿整体发糊（`<image href=dataurl>` 复用已内联 png 也救不了）＝要走矢量版并砍掉小细节。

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
