# L3 · 世界地图面板实现细节（v0.4.25+）

fantasy-map-editor 全量移植：12 个新源文件＋main.ts 接线＋status_view 快捷行按钮＋styles.css `.aw-map-*` 段。纯函数层（map_types/map_utils/map_doc/map_legend/map_state/mapgen/map_clip）无 DOM/Obsidian 依赖、node 单测可跑（8 个 `*.test.ts`，共 82 例）；位图导出链路（map_export 的 canvas 部分）只在浏览器侧。

| 源文件 | 职责与实现要点 |
| --- | --- |
| `src/map_types.ts`（278 行） | 类型与常量单一事实源：`MapPoint`/`MapLayer`/9 种对象联合 `MapObject`（polygon/path/line/text/city/mountain/wave/compass/legend）＋**`MapObjectInput`＝id 可省略**（addObject 入参）；`MapGenParams`（countryCount/terrain/detail/rivers/mountains/parchment/ocean/islands/borderTerrain/decor）＋`DEFAULT_GEN_PARAMS`；`MapDoc{version,canvasWidth,canvasHeight,elasticContactPx,layers,objects,gen}`＋`emptyMapDoc()`；`REGION_TYPES`（sea/forest/desert/lake/swamp/tundra/country…）＋`regionType(id)` 回落；`RIVER_COLOR`、`COUNTRY_COLORS`（国家配色板，转正时避让已占色）、四个规范图层 id 常量 `LAYER_BG/TERRAIN/BORDER/LABEL`；v0.4.25+ `MapPolygonObj.sceneParent?`＝场景父级（父场景 scene_id、缺省＝顶层；同级碰撞判定用＝仅同父兄弟互碰，随场景导入写入/更新） |
| `src/map_utils.ts`（424 行） | 几何/噪声纯函数：`PerlinNoise`（种子置换表）、`makeRng(seed)`（mulberry32）、`dist`/`distToSegment`、`pointInPolygon`、`polygonArea`/`polygonCentroid`、`simplifyPolyline`（RDP）、`chaikinOpen`/`chaikinSmooth`、`resamplePolyline`、`riverizePath`/`regionizePath`（蜿蜒化）、`uid`/`clamp`/`lerp`/`deepClone` |
| `src/map_legend.ts`（59 行） | 图例条目计算：`legendEntries(layers, objects)`＝国家色块（按国名去重取首色、cap 10、fill=none 不进）→海域（存在可见海洋底色才追加）→非国家区域按类型聚合去重（隐藏图层不参与、region=country 不走聚合）→固定尾三条「山脉/城市/河流」；`legendBoxSize(entries)`＝w 固定 200、h＝46＋26×条数＋12 |
| `src/map_state.ts`（402 行） | 运行态核心 `MapState`：doc/layers/objects＋视图态（selectedId/editingId/zoom/panX/panY/spaceKey/tool/fill/stroke/strokeWidth/brushSize/fontSize/noFill/regionTypeId/mountainSize/activeLayerId）；图层增删改名（`renameLayer` 返 boolean＝重名拒绝）；对象增删查（`addObject(MapObjectInput)` 补 id、`visibleObjects()` 按图层可见性过滤）；`setOcean(on)`（海洋底色对象增删）；`smoothAllPaths()`（全 path Chaikin）；`objBounds`/`getMapRect(pad)`（导出范围＝对象包围盒含描边余量＋pad，无对象回落画布原样）；**撤销栈＝JSON 快照（上限 50）＋`onUndoPush` 钩子**（全量变更统一信号＝视图据此 scheduleSave；undo/redo/restore 不动钩子）；`screenToWorld`/`worldToScreen`/`hasOceanFill` 纯函数 |
| `src/map_doc.ts`（601 行） | **《案头资料/世界地图.md》双向序列化（纯函数）**：`MAP_DOC_TITLE`＝「世界地图」；`formatMapDoc(doc)`＝规范序写盘（H1＋`- 画布：W×H`＋`## 生成参数`（开关值＝开/关）＋`## 图层`（`- <名>：显示\|隐藏`）＋`## 对象`（每对象一行：首段 `类型[：名称]`＋`；` 分隔 `键=值`，顶点＝空格分隔 `x,y` 取整））；`parseMapDoc(text)`＝宽容解析（`×/x/X/*` 通配、键序乱序、全角逗号、同义词；非法输入返回 null）——**设计要点**：图层按名称落盘、载入时规范名映射规范 id（layer_bg…）其余生成新 id，对象按名称解析回图层（解析不到回落首层）；对象 id 不落盘＝载入时重新生成（文档内无跨对象 id 引用）；文字/城市名内容里的「；」写盘净化为「、」、换行折叠为空格；城市 填充/描边＝默认值（#f5edd8/#2d2418）时省略、解析按默认补全；悬空图层对象写盘跳过（外部删图层后不写悬空引用）；生成参数越界夹取、开关值宽容（开/是/true/1）。⚠️ 坑位（已修）：`key: value` 解析门必须在分段路由**之后**——对象行首段可无「：」（`- 直线；图层=…`），先过键值门会整行丢弃。v0.4.25+ 场景导入标记＝`场景=<场景id>` 键（polygon/text 两种对象行；含分段符「；」的 id 导入侧拒收、序列化侧兜底不写）；v0.4.25+ 场景父级＝`父场景=<父id>` 键（**仅 polygon 行**，同兜底；同级碰撞判定用） |
| `src/mapgen.ts`（1695 行） | 程序化生成器 `MapGen(st)`（构造注入、种子＝Math.random() 不可注入→测试只断言结构不变量）＋纯函数 `contourField`（marching squares）/`chainSegments`/`ELASTIC_CONTACT_PX`。**generate() 十四步**：0 海洋底色（铺满画布的海域多边形置对象最底，陆地盖在上面＝海岸线自动吻合）→1 高度图（Perlin 多倍频）→2 陆地掩码（海平面阈值）→2.5 填充内陆湖与封闭海湾→3 海岸线轮廓（平滑高度场等值线）→4 国家种子点（最远点采样）→5 国家划分→6 提取每国轮廓→7 写入国家填充（country 字段＝国名）→8 海岸线（coast:true 标记＝拖动国家后据此重算）→9 国名标注（质心上方 text）→10 城市（2–4 个/国）→11 山脉→12 河流→12.5 近海岛屿→13 海洋波纹→14 罗盘与图例装饰（全图粗扫描选陆地侵入最少的角部位置）。**promoteRegionToCountry(obj)**＝手绘闭合 path 转正为国家（path→polygon、配色避让已占色、质心上方加国名标注、移除 closed/hand/smoothed 字段；非区域对象返回空串不变更）；**redivideCountry(name, oldPolys)**＝拖动国家边界后重划（`{ok,changed}`；旧多边形回传＝弹性边界重算＋海岸线重提取＋桥接碎片；位移过小拒绝；内部 `elasticContactFill`/`rasterizePolys`/`bridgeFragments`/`reextractCoast`） |
| `src/map_renderer.ts`（568 行） | Canvas 渲染器 `MapRenderer(st, canvas)`：`resize(cssW,cssH)`（DPR 适配）、`render()`（整帧＝背景＋可见对象）、**`drawScene(ctx)`（离屏导出复用同一绘制路径）**、`hasOcean()`；背景三分支＝海洋铺海色／羊皮纸渐变＋颗粒滤镜／素色底；逐对象绘制（path/polygon/line/text/city/mountain/wave/compass/legend）；`worldToScreen` 未用已删；**v0.4.25+ 虚线边框调整手柄**＝`drawSelection` 里给选中多边形（海洋/海岸线除外、<3 点除外）的虚线选择框四角＋四边中点画 8 个方形手柄（屏幕恒定尺寸 ÷zoom；drawSelection 不在 drawScene 里＝导出不带手柄），交互在 map_tools `boxDrag` |
| `src/map_tools.ts`（1153 行） | 13 种手绘工具交互 `MapTools(st, renderer, gen, canvas, host)`：`attach()`/`detach()`（onOpen/onClose 成对）＋`cancelTransient()`（取消进行中手势）；`editSelected()`（选中对象进编辑态）；回调 `onZoomChange`/`onSelectionChange`。手势状态机＝drawing/panning/dragging 三态互斥；**国家拖动＝`CountryMove{name,items,oldPolys}` 整组语义**（拖一国边界＝该国全部块一起动，松手走 `redivideCountry`）；橡皮＝点掉对象；文字/城市＝画布上直接落输入框（`.canvas-text-input` 类＋`is-centered`/`is-city`/`.is-city-edit` 修饰类，**样式全走 CSS 类＝obsidianmd no-static-styles-assignment 只拦字面量值**）；山脉单击单峰/拖动画山脉（`mtnStart/mtnLast/mtnCount`）；多边形点起点闭合；坐标经 `screenToWorld` 换算；**场景碰撞变形（v0.4.25+）**＝拖场景多边形时 `sceneDrag{id,sibs}` 快照同父兄弟（`sceneParent??""` 相同且场景不同）原始点集，selectMove 每帧 `polygonDifference(兄弟快照, 被拖当前点集)` 重算写回（不增量累加；无碰撞返回原引用＝还原快照克隆），松手清理（变形保留、撤销由 `dragUndoSnap` 整档快照覆盖）；**场景层级随动（v0.4.25+ 用户拍板）**＝文字从属于场景、子场景从属于父场景：拖场景多边形时按 `sceneParent` 传递闭包收集**全部后代场景**（visited 防环），`sceneGroup[{id,snap}]`＝本场景文字＋后代多边形与文字（deepClone），selectMove 按同一 delta `applyDelta`；拖子场景不带动父场景（只向下收集）、拖文字本身＝独立移动不建组不触发碰撞；碰撞 clip＝被拖场景（后代随组刚性移动、不单独咬邻居）；**虚线边框调整（v0.4.25+）**＝`boxHandleHit(world)` 只测选中多边形虚线框（objBounds 外扩 6/zoom、与 drawSelection 同口径）的四角＋四边中点手柄（容差 7px÷zoom；海洋/海岸线/<3 点无手柄），selectDown 手柄命中优先于对象命中→`boxDrag{id,dirX,dirY,cx,cy,snap}`（方向 ∈{-1,0,1}×2、`snapshotObj=null` 不走整对象平移），selectMove 每帧从顶点快照重算＝**按轴分别分界**（按下时框中心为界）：边手柄＝该侧顶点沿该轴动；角手柄＝相邻两边各自沿自己的轴拉伸（角部顶点双轴、单侧半区顶点单轴）——两方向包围盒极值顶点总在动、虚线框始终跟手（旧象限 AND 分类拖角向内收框不缩，已修）；对侧顶点原位（不增量累加、不触发随动/碰撞、提前返回），松手清理（撤销由 dragUndoSnap 覆盖；手柄绘制在 map_renderer drawSelection） |
| `src/map_view.ts`（995 行） | **WorldMapView ItemView**（view type `articlewriter-worldmap`）＋**`WorldMapIO` 五回调接口**（`load`/`save`/`writeExport(fileName, data: string\|ArrayBuffer)`——**无 binary 布尔参**，main.ts 用 `typeof data === "string"` 收窄 SVG 文本 vs 位图；v0.4.25+ 另加 `readScenes`/`writeSceneMapPositions`＝场景导入读写）。构造注入 `(leaf, io)`；**浮动工具栏（v0.4.25+）**＝顶栏挂 canvas-wrap 内 absolute 浮顶部（`right:288px` 让出侧栏）、侧栏 absolute 右侧全高、均脱离文档流＝画布占满面板；底部居中「⋯ 工具栏」开关 `toggleTopBar()` 统一收放顶栏＋侧栏（手机端 `Platform.isMobileApp` 初始收起）；topbar＝生成/清空（ConfirmModal）/撤销重做/缩放指示器（双击重设 fit）/导出 scale 1x2x4x＋SVG/PNG/JPG；canvas-wrap（tabIndex=0，keydown/keyup 挂这里）；侧栏＝13 工具按钮＋属性组按工具显隐＋区域类型/归属国家下拉＋预设配色＋生成参数（直写 doc.gen）＋弹性接触/曲线化＋图层列表（内联改名唯一性守卫）＋**场景节（v0.4.25+）**（「⤓ 导入场景」按钮→`importScenes()`：单向导入三层《场景.md》＝多边形〔地形层〕＋质心场景名文字〔标注层〕、`scene` 标记幂等更新〔**v0.4.25+ 同步 `sceneParent`**＝同级碰撞判定用，新增/更新两路径都写〕、整批一条撤销、陈旧标记保留计数 Notice）。**落盘**＝`MapState.onUndoPush` 钩子→`scheduleSave()`（1.5s 防抖）；undo/redo/图层显隐显式 scheduleSave；`flushSave()`（onClose 与切书前调用）；`refresh()`（切书后重载）。**fitView**＝`fitPending`＋`tryFit()`（RO 首触发与载入完成谁先到谁执行、只一次）。**键盘**＝13 工具键/空格平移/Ctrl+Z/Y/Delete/Escape/Enter（输入框聚焦跳过＝`"tagName" in tgt` 收窄）；Ctrl+S 不接管。导出＝scale 离屏 renderToCanvas→canvasToBlob→io.writeExport；SVG＝buildMapSVG 直写 |
| `src/map_export.ts`（281 行） | 导出链路：`exportTimestamp(d)`＝YYYYMMDD_HHMMSS；**`buildMapSVG(st)`＝纯函数（node 可测）**——动态范围 getMapRect、背景三分支、对象逐个序列化（多边形坐标一位小数、开放路径强制不填充、闭合带 Z、文字 XML 转义＋对齐锚点＋光晕 paint-order、rgba→hex＋stroke-opacity、隐藏图层跳过、**海洋对象不按点集导出**＝背景已铺海色）；`renderToCanvas(st, renderer, scale, doc)`＝离屏复用 `renderer.drawScene`（**doc 参数＝宿主文档**＝prefer-active-doc）；`canvasToBlob`/`withWhiteBase`（JPG 垫白底）依赖 DOM canvas、node 不测 |
| `src/map_scene_import.ts`（v0.4.25+，306 行） | **场景导入纯函数（无 DOM/Obsidian 依赖，node 可测）**：`MapSceneInput`（main.ts 从场景面板快照行映射；带 sourcePath 供写回）；`autoLayoutSceneMaps`＝三级自动布点（①有 `- 地图位置：` 原样 ②只有场景面板 `- 位置：`＝包围盒线性缩放映射进画布〔留边 min(100, W/10, H/10)、单轴退化居中〕＝保留相对格局 ③其余：父已布点＝黄金角环排〔半径 90+26×兄弟序〕、无父可挂＝网格兜底；多趟收敛）；`buildScenePolygons`＝多边形规格（`- 地图边界：`≥3 点优先→父场景区域框〔子场景包围盒＋PAD 28，递归先算子、成环保护断环按叶子〕→四边形〔地图位置为心、`- 地图大小：` 或默认 80×60〕）＋质心文字（polygonCentroid）＋写回清单（needWriteBack 且带 sourcePath）＋拒收清单（scene_id 含「；」）；`sceneFillFor`＝`- 颜色：`→`sceneTerrainColor` 色板→默认 `#b8a888`；**`orderScenePolygons(doc)`（v0.4.25+ 场景层级 z 序）**＝场景多边形按「祖先在前、后代在后」重排（`sceneParent` 上溯深度稳定升序、回填原槽位、非场景对象不动、seen 防环；返回是否重排）——map_view 载入与导入后各调一次（子场景画在父场景之上、命中优先）；常量 `SCENE_RECT_DEFAULT/SCENE_REGION_PAD/SCENE_TEXT_FONT_SIZE(14)/SCENE_TEXT_COLOR/SCENE_STROKE(1.5)`；`ScenePolySpec.parent`＝场景父级透传（v0.4.25+ 来自 `MapSceneInput.parent`，map_view 落对象 `sceneParent` 供同级碰撞判定） |
| `src/map_clip.ts`（v0.4.25+，170 行） | **Greiner–Hormann 多边形差纯函数** `polygonDifference(subj, clip)`＝subj 减 clip 后的边界（咬痕沿 clip 边缘走；用户拍板＝场景碰撞只变形邻居让位）：两多边形先规整逆时针→收集真交点（包围盒排斥＋ε 探针 `pointInPolygon` 定 enter/exit＋同边近重合去重）→从任一 enter 交点起 clip **反向**/subj **正向**交替遍历至绕回起点（subj 正向边段＝保留部分、clip 反向边段＝咬痕曲线）。**退化一律原样返回 subj（引用相同＝调用方跳过写回）**：无交点（相离/包含带洞）／输出顶点 <3 或面积≈0（细丝/空集）／**多分量保护**（clip 把 subj 完全横断成多块＝GH 单环只能表达其一——subj 顶点与输出环内外自洽校验：clip 外顶点须落在环内或环边上、`distToSegment` 容环边接触，发现走丢分量即原样返回）／游走未闭合（guard） |
| `src/main.ts`（接线） | `import WorldMapView/WorldMapIO/formatMapDoc/parseMapDoc`；`awCmd("worldmap-panel", …)`（命令行可达）＋`registerView(WorldMapView.VIEW_TYPE, (leaf) => new WorldMapView(leaf, this.worldMapIO()))`＋`openWorldMapPanel()`（常驻面板通道）；**`worldMapIO()`**＝回调调用时按当前 `lastStory` 解析路径：load＝`deskDocsPath/世界地图.md` 不存在返 null、解析失败 throw（视图 Notice＋空画布不覆盖坏文件）；save＝formatMapDoc→TFile 用 vault.modify、否则 vault.create（自动补建案头资料/）；writeExport＝《案头资料/地图导出/》同名加 `_n` 后缀、string→vault.create、ArrayBuffer→vault.createBinary、返回完整路径；v0.4.25+ readScenes＝`getSceneSnapshot()` 行映射 `MapSceneInput[]`（无激活小说 throw）、writeSceneMapPositions＝按来源文档合并 `rewriteSceneMapPosition`（单条失败跳过不拦整组；走共用通道 `mutateSceneDoc`＝顺带刷新场景面板）。**切书钩子**＝`applyStorySwitch` 前 `flushWorldMapPanels()`（逐叶子 `instanceof WorldMapView` 收窄后 flushSave——写回旧书）、后 `refreshWorldMapViews()`。**handleStatusAction "open-panel"** 加 `worldmap` 分支 |
| `src/status_view.ts` | panel 联合类型扩 `"worldmap"`；面板快捷行第 5 按钮「世界地图」（lucide `globe`，`panelBtn` 签名不变；场景地图之后、AI对话之前） |
| `styles.css` | `.aw-map-*` 全套：topbar/side/canvas-wrap/tool-grid/layer 行/`.canvas-text-input`（is-centered/is-city/is-city-edit）；**浮动布局（v0.4.25+）**＝`.aw-map-view{position:relative}`、`.aw-map-top{position:absolute;top:8px;left:8px;right:288px;z-index:10;opacity:.92}`（hover 全实、max-height 自身滚动）、`.aw-map-side{position:absolute;top/right/bottom:0;z-index:9;width:264px;带背景投影}`、`.aw-map-top-toggle`（底部居中、全平台）；**画布光标走 CSS 自定义属性 `--aw-map-cursor`**（`.aw-map-canvas { cursor: var(--aw-map-cursor, default); }`＋setCssProps 写 `"--aw-map-cursor"`＝`--*` 豁免 no-static-styles-assignment 字面量拦截） |

## 文档格式（《案头资料/世界地图.md》）

```markdown
# 世界地图

- 画布：1600×1200

## 生成参数
- 国家数：5
- 地形：50
…（开关值＝开/关；弹性接触、背景随 doc 落盘）

## 图层
- 背景：显示
- 地形：显示
- 边界：显示
- 标注：显示
- <自定义层名>：显示|隐藏

## 对象
- 多边形；图层=地形；填充=#8fae6a；描边=#3d3226；线宽=1.5；国家=艾瑟兰；顶点=100,100 300,120 280,300
- 文字；图层=标注；位置=400,50；文字=北方要地；字号=22；颜色=#2d2418；光晕=开；对齐=left
- 城市；图层=标注；位置=150,200；城市=王都；半径=5；字号=13
```

- 对象行＝首段 `类型[：名称]`＋`；` 分隔 `键=值`；顶点＝空格分隔 `x,y` 对（**取整**——像素画布无损观感、md 体积减半）。
- 内部标记去 `_` 前缀落盘：`ocean`/`coast`/`island`/`hand`/`smoothed`/`region`/`country`。
- 规范层名（背景/地形/边界/标注）映射规范 id；自定义层名载入生成新 id、对象按名称解析（解析不到回落首层）。
- 写盘是规范序＝唯一事实源；解析对键序/同义词/全角标点宽容（手改过的文档也能读回）。

## 测试

8 个测试文件（package.json `test` 脚本显式登记）：`map_utils.test.ts`（几何/噪声不变量）、`map_state.test.ts`（undo/图层/范围）、`map_doc.test.ts`（往返/净化/宽容解析/幂等）、`map_legend.test.ts`（去重/聚合/cap/固定尾三条）、`map_export.test.ts`（exportTimestamp/buildMapSVG 纯函数部分）、`mapgen.test.ts`（小画布 600×450 结构不变量/转正/重划冒烟）、`map_scene_import.test.ts`（自动布点三级/多边形构建/成环保护/拒收/scene 标记 map_doc 往返）、`map_clip.test.ts`（部分重叠精确顶点/相离包含同引用/顺逆时针规整/十字与 L 形贯穿＝多分量同引用/斜条带面积守恒/退化输入）。另《场景.md》侧新字段（地图位置/边界/大小解析＋往返＋编辑保留＋rewriteSceneMapPosition）测试在 `scene_docs.test.ts`。位图链路（renderToCanvas/canvasToBlob/withWhiteBase）依赖 DOM 不在 node 测试范围。

## 引用索引（相关文档）

| 层 | 文件 | 承载内容 |
| --- | --- | --- |
| L2 | [l2-world-map.md](./l2-world-map.md) | 面板行为约定（入口/落盘时机/切书安全/工具/导出） |
| L3 | [l3-view-rendering.md](./l3-view-rendering.md) | 跨窗安全与样式规则对策 |
| L3 | [l3-main-ts-flow.md](./l3-main-ts-flow.md) | applyStorySwitch 切书流程（flush/refresh 钩子挂载点） |