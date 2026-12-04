import { ItemView, Menu, Notice, setTooltip, TFile, WorkspaceLeaf, type MarkdownView } from "obsidian";
import { deleteTimelineBlock, insertTimelineBlock, parseTimelineHeading, parseTimelineTime, rewriteTimelineEntryTimes, rewriteTimelineRelated, rewriteTimelineOffset, tlRelatedItems, docRelPath, docLocationLabel, shiftTimelinePointBy, timelinePointEpochMs, timelineTimeText, updateTimelineBlock, TIMELINE_DAY_MS, type TimelineEntry, type TimelineEntryInput, type TimelinePoint, type TimelineTimeMove, type TimelineUnit, type TlLink } from "./md_docs";
import { ConfirmModal, EventEditModal, TextInputModal, type EventEditResult } from "./modals"; // v0.3.3+ 合并大事件：面板承担原事件树面板的新增/编辑/删除/完成切换；v0.4.21+ 连线说明输入用共用 TextInputModal
import { nearestTlAnchor, projectTlLinks, tlAnchorOf, tlDxOf, tlIsAncestorPair, tlIsRepeatClick, tlLinkKey, tlPolylineDistance, tlPolylinePoints, type TlAnchor, type TlBox, type TlLinkEdge, type TlLinkNode, type TlRawLink } from "./timeline_links"; // v0.4.21+ 连线折叠归并＋四边中点锚点＋横偏移口径＋折线命中判定（纯函数＋单测）
import { polylineMidpoint, relEdgePathD } from "./scene_geometry"; // v0.4.21+ 连线走线与中点定位与场景面板共用同一份纯函数（就近选边折线）
import { buildOutlineTree, countSubtree, flattenOutlineOrdered, subtreeHas, type OutlineNode } from "./outline_tree"; // v0.3.1+：轮廓树算法与事件树面板共用（v0.4.9+ 树挂视图另用 subtreeHas 剪枝；v0.4.11+ flattenOutlineOrdered＝全局时间序压平）
import { CanvasPanel } from "./panel_canvas"; // v0.3.1+：缩放/平移画布设施与事件树面板共用
import { revealEditorLine } from "./editor_nav"; // v0.4.3+：「在编辑器里定位到某一行」与灵感工具包/写字台共用
import { assignTlLaneXs, tlRailTieGeom } from "./timeline_lanes"; // v0.4.11+：子时间线轨道的横向通道分配；v0.4.21+ 另有「轨道→被摆开的子事件」水平连接线几何（纯函数＋单测）

/** 时间线条目所属层级（书根 / 卷 / 章） */
export type TlScope = "book" | "volume" | "chapter";

/** 面板展示用时间线条目：解析结果 + 稳定标识、层级归属、来源路径与层级标签 */
export interface TlRow extends TimelineEntry {
	id: string; // 稳定标识（来源路径#文档内序号）：折叠状态跨刷新保持、切书重置
	scope: TlScope;
	sourcePath: string; // 来源《时间线.md》的 vault 相对路径
	sourceLabel: string; // 层级标签（书籍级 / 卷 · <卷名> / 章 · 第N章 <标题>），合并展示时随条目显示出处
	lane: string; // v0.4.7+ 多时间线泳道名（默认《时间线.md》＝"默认"、《时间线-战斗线.md》＝"战斗线"）
	laneIndex: number; // v0.4.7+ 泳道序号（按快照 lanes 顺序）：驱动行配色 .tl-l<idx>
}

/** v0.4.9+ 一本书里的**每份时间线文档**（快照带下来＝弹窗「级别」下拉的候选，无需再读盘）：路径＋层级＋泳道＋是否已落盘 */
export interface TlDocRef {
	path: string; // vault 相对路径（《时间线.md》／《时间线-战斗线.md》／章级《01-初见-时间线.md》；未创建时＝新格式候选路径）
	scope: TlScope; // 该文档所属层级（书级／卷级／章级）
	lane: string; // 泳道名（默认时间线＝"默认"）
	exists: boolean; // 磁盘上是否已有该文件（候选路径＝false；章级候选路径动辄几十条，下拉里只列已存在的）
}

/** v0.4.7+ 多时间线泳道：一条时间线（可跨书/卷/章多份同名文档），面板按泳道配色、可单独筛显 */
export interface TlLane {
	name: string; // 泳道名："默认"（时间线.md）或《时间线-xxx.md》里的 xxx
	count: number; // 该泳道的事件条数（各容器同名泳道合并计数）
	paths: string[]; // 该泳道涉及的文档路径（可能多份）
}

/** 合并时间轴的轮廓节点（v0.3.1+ 起复用 outline_tree 通用算法）：条目 + 子节点。**挂父按文档结构**：父＝**同一《时间线.md》内**其前最近一条级别更小的条目（跨文档不挂父）；无更小级别前驱者为根 */
type TlNode = OutlineNode<TlRow>;

/** 一次拖动手势的会话状态（v0.4.21+ 同一只手势按**位移主方向定档**：上下＝改时间点、左右＝改卡片横向位置）：
 *  `startX/startY`＝起手屏幕点；`axis`＝已定档方向（起手为 ""＝第一次越阈值时定）；`dxNew`＝横向拖动算出的新 `- 横偏移：`（相对父事件、布局 px）；
 *  `els`＝本行＋其**全部已渲染**结构后代行（预览一起平移）；`badge`／`kids`＝自身与各后代的时间徽章（上下拖时实时显示各自新时间点） */
interface TlDragState {
	row: TlRow;
	node: TlNode;
	startX: number;
	startY: number;
	axis: "" | "x" | "y";
	dxNew: number;
	els: HTMLElement[];
	badge: HTMLElement | null;
	kids: Array<{ row: TlRow; badge: HTMLElement | null }>;
}

/** v0.4.9+（用户要求＝默认树挂、去掉显示方式选项）：时间线面板只有**树挂分支**一种渲染——
 *  轮廓树先压平成「全部可见条目按时间全局升序」的行序列（`renderTlTree`＋`flattenOutlineOrdered`），旧的「扁平时间升序趟」（buildFlatRows/TlFlatNode/祖先链折叠判定）已删除 */

export interface TlStoryEntry {
	name: string;
	title: string;
	active: boolean;
}

/** 时间线面板快照（main.ts 非交互读取构建，只含展示字段）：各层已合并为单一行列表，**保持文档枚举顺序**（书级 → 未归卷章节 → 各卷及其成员章）；时间点升序仅由面板渲染趟负责 */
export interface TlSnapshot {
	workDir: string;
	stories: TlStoryEntry[];
	activeStory: string | null;
	activeStoryTitle: string;
	useVolumes: boolean; // 有卷/无卷模式（空态文案据此给出对应的建文档位置提示）
	rows: TlRow[]; // 书/卷/章全部条目合并，文档枚举顺序（面板据此按文档结构挂父，再扁平化为时间升序渲染）
	totalCount: number; // 全部层解析出的事件总条数
	bookTimelinePath: string; // 书级《时间线.md》路径（＝头部「＋ 事件」根级新增的写入目标；文件可尚不存在，mutate 时自动创建）
	lanes: TlLane[]; // v0.4.7+ 本书全部时间线泳道（含仅默认一条时），顺序＝行内首次出现序（默认泳道恒最先）
	docs: TlDocRef[]; // v0.4.9+ 本书全部《时间线*.md》文档（含未创建的候选）＝「＋ 事件」级别下拉的候选
	storyDir: string; // 当前书的目录（vault 相对）＝位置文案里要剥掉的仓库前缀（空＝无当前书）
}

/** 某行是否命中筛选词（人物名 + 事件名 + 事件正文匹配） */
/** v0.4.7+ 条目显示名：标题带事件名用事件名；**无名条目（纯时间点标题）把「事件」字段首行当作名字**——面板名称徽章、关联索引/候选、各类文案统一走此口径（不改写文档，标题仍无名） */
/** 条目的显示名（v0.4.8+ 导出＝场景面板/候选注入共用口径）：标题里的时间点之后那段文字；旧「纯时间点」标题回落事件正文首行 */
export function tlRowName(r: { title?: string; desc?: string }): string {
	const t = (r.title ?? "").trim();
	return t || (r.desc ?? "").split("\n")[0].trim(); // 无名条目回落「详情」首行（v0.4.11+ 旧「事件」字段已并入详情）
}

function matchRow(r: TlRow, q: string): boolean {
	return (r.chars.join(" ") + " " + (r.title ?? "") + " " + (r.desc ?? "")).toLowerCase().includes(q);
}

const TL_ZOOM_MIN = 0.4; // 画布模式缩放上下限（传入 CanvasPanel；同关系面板图面量级，防缩到看不见/大到无意义）
const TL_ZOOM_MAX = 3;
const TL_PX_PER_DAY = 5; // 时间比例间距基准比例尺：100% 缩放下每过一天拉开约 5px（密度调节另有 Ctrl|Shift 滚轮缩放）；随画布缩放等比变化
const TL_SPACER_MAX_DAYS = 90; // 比例留白上限（天）：相邻间隔在此内按真实比例出留白；超出压成定高「⋯ 约 N 年 ⋯」时间跳跃标记块——防极端跨度的孤立点（如公元前测试时间点）把画布拉到无法使用
const TL_DRAG_PX_PER_UNIT = 50; // 拖动手势灵敏度：纯年/只含月条目每纵向拖动 50 布局 px 增减 1 年/1 月（含日条目仍按 TL_PX_PER_DAY 逐日）。不能用 TL_PX_PER_DAY 换算拖动——年精度条目 1 年＝365 天要拖 1825px，远超可操作距离，且年间隔被 TL_SPACER_MAX_DAYS 压成定高 skip 块后画面间距与真实天数脱钩
const TL_LANE_COLORS = ["#8a8f98", "#4f8cff", "#e8683a", "#34b37a", "#c9a227", "#b5527d", "#2f9e9e", "#8a63d2", "#a0632b", "#5b7fd4"]; // v0.4.7+ 多时间线泳道配色：索引＝laneIndex % 长度（默认泳道恒 0＝中性灰）；CSS 类 .tl-l<n> 与汇总 chip 内联色同一口径
const TL_LANE_CLASS_MAX = 9; // 泳道配色类封顶（超出取模，避免 CSS 类无限增长）

/** 泳道序号 → 配色（十六进制）与 CSS 类名（`.tl-l<n>`，样式见 styles.css） */
export function tlLaneStyle(index: number): { color: string; cls: string } {
	return { color: TL_LANE_COLORS[index % TL_LANE_COLORS.length], cls: `tl-l${String(Math.min(index, TL_LANE_CLASS_MAX))}` };
}

/** 时间点升序比较（年→月→日，缺月日按 0）：树挂视图主轴与各层侧线上兄弟序的共用口径（同刻条目保持原相对序＝sort 稳定） */
function tlTimeCmp(a: { time: number; month?: number; day?: number }, b: { time: number; month?: number; day?: number }): number {
	return a.time - b.time || (a.month ?? 0) - (b.month ?? 0) || (a.day ?? 0) - (b.day ?? 0);
}

/** v0.4.9+（用户要求＝卡片不占满整宽、固定大小且偏小；卡片左缘从本行时间线 X 轴起）树挂视图的事件卡片固定宽度（布局 px，不含 24px 左内衬）。
 *  事实源＝此常量：renderTlTree 把同值写进列表容器的 `--tl-card-w`，styles.css 只消费该变量（缺省兜底值与此一致） */
const TL_TREE_CARD_W = 240;

/** v0.4.11+（用户要求＝「子时间轴的绘制和走向很难看」→ 方法一「连续轨道＋小出针」＋列距收窄封顶 56px）：
 *  一条子时间线＝**父事件独占的一条连续轨道**（`layoutTlLanes` 实测行块坐标后绘制 `.aw-tl-rail`），列距＝父事件所在 X 到其子轨道 X 的水平距离。
 *  上限 56px（旧口径「子线族摊面板 2/3 宽」会让列距涨到 ~150px、把出针弧撑成横跨整行的大弯＝难看主因之一），面板窄时按层数收缩、下限 28px */
const TL_LANE_STEP = 56;
const TL_LANE_STEP_MIN = 28;

/** 主轴圆心的 list 内坐标（`styles.css` `.aw-tl-list::before{left:3px;width:2px}` ⇒ 中心 4px；list `padding-left:14px` ⇒ 深度 0 行 `margin-left = 4 − 14 = −10`） */
const TL_AXIS_X = 4;

/** 圆点圆心距行块顶部的距离（`styles.css`：默认 dot `top:7px`＋半高 4 ＝ 11；一级 `top:5px`＋半高 6 ＝ 11 ⇒ 各级恒 11，与旧 `.aw-tl-branch-out{top:11px}` 同一口径） */
const TL_DOT_CY = 11;

/** 判定「两条轨道在时间上重叠」的纵向安全间距：区间相距不足此值就不给它们同一个 X（否则两条子时间线在视觉上糊成一条） */
const TL_RAIL_VGAP = 8;

/** v0.4.11+（用户要求＝「增加按住 Ctrl 后才能拖动时间卡片的限制，不能随意拖动；手机上长按卡片后再拖动」）：
 *  桌面＝**按住 Ctrl/⌘ 才能拖动**条目卡片（常态＝普通点击/双击/平移视野，不会一碰就改时间）；
 *  触屏＝**长按时间点徽章 ≥ 此毫秒数且手指位移小于 TL_HOLD_MOVE_PX** ＝「抓住」这张卡片（描边高亮＋提示），
 *  之后在这张卡片上按下手指上下拖动＝改时间（本次 pointerdown 会 stopPropagation＝画布不平移，`touch-action:none`＝原生滚动也不抢）。
 *  取 400ms＝早于 Chromium 长按 contextmenu（约 500ms）＝长按判定先赢、不弹节点菜单；节点菜单仍可从卡片**其它部位**长按唤出 */
const TL_HOLD_MS = 400;
const TL_HOLD_MOVE_PX = 10; // 长按判定期间手指允许的最大位移（超过＝用户在滚动页面＝取消「抓住」）

/** 底部汇总行末尾的拖动手势提示（同一文案也写进《使用说明》＝口径唯一） */
const TL_DRAG_HINT = "改时间点：按住 Ctrl/⌘ 再上下拖卡片 · 左右拖＝改卡片横向位置 · 手机长按时间徽章抓住再拖 · 从卡片四边中点拖到另一张卡片＝加关联（画连接线）· 单击关联线＝改关联/双击＝直接改说明";

/** v0.4.21+ 手动连线：松手时把橡皮筋**吸附**到目标卡片某个引出点（四边中点）的最大距离（布局 px）＝
 *  超出此距离＝松手处没有可连的卡片＝放弃这条线。取 48px≈卡片高的 1/2、够贴到相邻卡片边缘 */
const TL_LINK_SNAP_PX = 48;

/** v0.4.21+ 「单击/双击关联线＝改关联」的命中容差（布局 px）＝离折线（任何一段）不超过这么近就算点在这条线上。
 *  可见线只有 1.5px，纯按描边判定根本点不中；再宽就会抢走「双击空白＝别的手势」，故取 9px≈一指的半宽 */
const TL_LINK_HIT_PX = 9;

/** v0.4.21+ 连线上的单击／双击如何分家：两次左键按下相隔 ≤`TL_EDGE_REPEAT_MS` 且位置相差 ≤`TL_EDGE_REPEAT_PX`（屏幕 px）
 *  ＝判定为同一次双击的第二下＝把刚弹出的菜单收掉、不再弹新的，交给「双击＝直接改说明」 */
const TL_EDGE_REPEAT_MS = 350;
const TL_EDGE_REPEAT_PX = 8;

/** 从**线上**点出来的菜单要往右下挪开指针这么多屏幕 px＝菜单不压在光标下：
 *  否则双击的第二下落在菜单项上（＝误选第一项），也轮不到 list 收到第二次 click/dblclick */
const TL_EDGE_MENU_OFF_PX = 14;

/**
 * 时间线面板（自定义 ItemView，可停靠任意区域、重载保留位置）：
 * 把当前小说**书根 / 卷目录 / 章节目录三层全部「时间线开头」的文档**（默认《时间线.md》＋扩展《时间线-***.md》，v0.4.7+ 多时间线）合并成一条自上而下的纵向时间轴——一级事件按时间点（支持 年 / 年-月 / 年-月-日）升序挂在主轴上，每条带来源层级标签；标题深度即事件级别（#=一级、##=二级、###=三级，可更深）。**父子关系按文档结构**：同一文档内「父＝其前最近一条级别更小的条目」（跨文档不挂父）。
 * **多时间线（v0.4.7+）**：同容器内《时间线-战斗线.md》之类文档自动并入面板，与默认时间线**按时间合并绘制**；每条泳道一种配色（徽章描边 + 非默认泳道的彩色名称 chip），底部汇总行下给出「时间线」图例（色点＋名称＋条数，点击＝只看该泳道／恢复全部），头部另有时间线下拉；「＋ 事件」写入当前所选泳道的文档（未选＝书级《时间线.md》）。
 * **树挂分支渲染（v0.4.9+ 用户要求＝「按向下生长的树挂事件」，后确认取消显示方式选项＝树挂是唯一渲染；v0.4.11+ 改为「连续轨道＋小出针」＝用户投诉「子时间轴的绘制和走向很难看」）**：**全部事件（一级与各级子事件）按时间点全局升序排成一条纵向序列（v0.4.11+：Y 值只由时间决定，不会出现时间晚的在上、时间早的在下）**；一级事件钉在主轴上，**每个有子事件的父事件独占一条连续子时间线轨道**（`.aw-tl-rail`＝`layoutTlLanes` 实测行块坐标后绘制的绝对定位元素：自父事件圆点圆心水平出针、以小圆角（12px）向下弯、一路到**其最后一个直接子事件的圆点**为止，不再垂直一路向下、也没有旧的大半径 swoosh）；子事件的卡片左缘＝该轨道 X（行内联 `--tl-x`）＝圆点端正挂在轨道上；孙事件在更右一层（相对本轨道再进一个列距）。**同一 X 上时间区间重叠的轨道逐条右移一个列距**＝不同一级事件各自有子时间线、它们的子事件在时间上交错时不会糊成一条（v0.4.11+ 用户明确要求处理的重叠问题）。列距＝`TL_LANE_STEP`（上限 56px，面板窄时按层数收缩、下限 28px）；轨道 `z-index:-1` 沉到卡片之下＝穿过别人卡片的部分被不透明卡底盖住、通道里的段落可见（用户既有口径＝卡片在时间线上面）。**相邻行的留白＝相邻事件的真实时差（各级共用同一条时间尺度，`tlPrevMs` 全局游标）**；挂父口径按 `sourcePath` 连续段 `buildOutlineTree`，行序由 `flattenOutlineOrdered` 统一按时间全局排序（同刻保持文档先序＝父先于子）。
 * **时间比例间距**：相邻条目的垂直间隔按其时间差成比例拉开（基准 5px/天、90 天内按真实比例出留白，超过 90 天的间隔压成定高「⋯ 约 N 年 ⋯」时间跳跃标记块防极端点拉爆画布；密度另可用 Ctrl|Shift 滚轮缩放调节）；筛选模式下改紧凑堆叠（命中稀疏不成比例）。汇总行附「跨度 N 年 M 月」（最早到最晚的总时长）。
 * 顶部筛选框可按人物/事件关键词过滤（筛选时显示命中条目及其祖先链、忽略折叠状态）。**双击**条目弹出**编辑事件弹窗**（v0.4.9+ 用户要求＝不再在编辑器打开文档＝与场景面板卡片同口径；单击不触发，避免误触）；
 * **点击圆点**切换有子事件条目的折叠状态；**右键条目**弹出节点菜单（编辑/添加子事件/添加同级/完成切换/**打开来源文档**＝在编辑器打开来源《时间线.md》并定位到该时间点标题行，图标 `file-text`／删除）。
 * **事件编辑（v0.3.3+ 合并大事件后由本面板承担，原「大事件」面板已退场）**：头部「＋ 事件」＝书级《时间线.md》文档末尾追加一级节点；条目行右侧动作组（＋／✎／✓○／🗑）＝添加子事件、编辑、完成状态快速切换、删除（删除经 ConfirmModal，根节点＝整棵子树删除）；条目还可带**影响**行（内联小字）与**关联** chip（点击跳到目标事件所在文档标题，并给该条目 1.2s 高亮闪烁）。所有写回按条目 `sourcePath` 定位（updateTimelineBlock/insertTimelineBlock/deleteTimelineBlock），书级文档不存在时自动创建；子事件级别封顶 6（标题深度上限）。
 * **拖动更新时间点**（仅非筛选比例视图、鼠标左键）：按住条目沿轴上下拖过阈值后整棵子树实时平移、**自身与已显示子事件的时间徽章立即变为各自新时间点**、光标旁浮标按条目精度给增减量；松手把新时间写回对应《时间线.md》的标题行——**连同全部子事件（含折叠隐藏的）一起平移**（父的精度决定单位、子事件保持自身精度），经「注释掩码＋原文标题行全文匹配＋旧值反解校验」批量防误写，成功后由 vault 变更防抖自动重渲染；源文档已变化则整批放弃并提示刷新。**每次移动压入撤销栈**，头部「↶ 撤销」可逐次撤回（含整棵子树），**点「刷新」按钮清空撤销栈**。
 * **画布交互**：主体区 overflow:auto——普通滚轮/滚动条/触屏原生滚动（内容放得下时滚动页面），Ctrl|Shift＋滚轮以鼠标位置为不动点缩放（0.4×–3×），左键按住拖动平移（驱动容器滚动位置），头部倍率标签点击复位。
 * 数据经构造注入的 getter 实时读取；文件变更由 main.ts 防抖调 refresh()。
 * 渲染陷阱同 StatusView / RelationshipView：UI 必须建在 onOpen 的 contentEl（本环境不调用 getEmptyStateElement）。
 */
export class TimelineView extends ItemView {
	static readonly VIEW_TYPE = "articlewriter-timeline";
	private getData: () => Promise<TlSnapshot>;
	private getCharOptions: () => Promise<string[]>;
	private built = false;
	private rootEl!: HTMLElement;
	private topEl!: HTMLElement;
	private canvas!: CanvasPanel; // 缩放/平移画布设施（v0.3.1+ 与事件树面板共用；bodyEl/sizerEl/zoomEl 为其元素引用快捷方式）
	private bodyEl!: HTMLElement; // 画布容器：overflow:auto——普通滚轮/触屏原生滚动，Ctrl|Shift+滚轮缩放
	private sizerEl!: HTMLElement; // 定尺寸载体：宽高＝内容×缩放（JS 设置），决定可滚动范围
	private zoomEl!: HTMLElement; // 缩放载体（绝对定位，transform scale，transform-origin 左上角；宽度由 JS 设为视口宽）
	private sumEl!: HTMLElement; // 底部固定汇总行（不参与缩放/平移）
	private busy = false;
	private lastSnap: TlSnapshot | null = null;
	private filterText = "";
	// v0.4.7+ 多时间线：泳道筛选（""＝全部时间线；否则泳道名）＋本次渲染趟的「泳道名→序号」索引（renderBody 每趟重建，条目 laneIndex 与配色/图例同一口径）
	private laneFilter = "";
	private laneNameIdx = new Map<string, number>();
	private tlTreeMaxDepth = 0; // 树挂趟本次渲染画出的最深深度（≥1 才有一条子轨道）：renderTlTree 用它把列距在面板变窄时按比例收缩
	// 折叠中的条目 id 集合（圆点点击切换；重渲染不清零、切书重置）
	private collapsedIds = new Set<string>();
	private lastStoryKey = "";
	// 事件编辑支撑（v0.3.3+ 合并大事件）：条目 id → 条目行元素（关联 chip 跳转后高亮闪烁定位）；「事件名（小写 trim）→ 行 id」关联索引（renderBody 每趟重建，仅带事件名的条目入索引）
	private nodeEls = new Map<string, HTMLElement>();
	private relatedIndex = new Map<string, string>();
	// v0.4.21+ 画布化（关联连线＝`- 关联：名（说明）` ＋横向偏移 `- 横偏移：`）：
	private rowById = new Map<string, TlRow>(); // 行 id → 行（连线标签菜单要按 id 找回条目与它关联列表里的下标才能写回）
	private linkIndex = new Map<string, string>(); // 事件名（小写 trim）→ 行 id＝关联目标解析口径（同 relatedIndex，但覆盖折叠中的条目）
	private linkBoxes = new Map<string, TlBox>(); // 行 id → 卡片矩形（list 内布局坐标）＝layoutTlLanes 实测写入＝连线端点／四边引出点／落点吸附共用的几何
	private linkSvg: SVGSVGElement | null = null; // 本次渲染的连线层（绝对定位、沉在卡片下层；重渲染随 zoomEl 一起拆）
	private linkChipLayer: HTMLElement | null = null; // 连线标签层（DOM chip＝承载 setTooltip 与点击菜单，故不能沉到下层）
	private linkSources = new Map<string, Array<{ rowId: string; linkIdx: number }>>(); // 投影边（`tlLinkKey`）→ 它归并了哪几条原始连线（折叠归并后一条可见线可能代表多条）
	private linkHitEdges: { edge: TlLinkEdge; pts: Array<{ x: number; y: number }> }[] = []; // 本次绘制的连线（端点已展平成折线顶点）＝「单击/双击线上任意一处＝改关联」的几何命中判定表
	private tlEdgeMenu: Menu | null = null; // 单击连线/标签弹出的那个菜单（同一时刻只允许一个＝弹新的之前必先收旧的）
	private tlEdgeMenuEl: Element | null = null; // 那个菜单挂到文档 body 上的根元素（`.menu`）＝`hide()` 没拆干净时硬摘用（实测会叠出好几层）
	private tlEdgeMenuOff: (() => void) | null = null; // 「点菜单外面即收起」监听的摘除函数（必须成对摘除＝不留野监听）
	private tlEdgeClick: { ms: number; x: number; y: number } | null = null; // 上一次「单击在连线上」的时间与屏幕坐标＝判定第二下（＝双击的第二击）用
	private linkTrees: TlLinkNode[] = []; // 本次渲染的轮廓树（`{id,children}` 口径）＝折叠归并、祖孙不连线判定与新建连线挡重共用同一份结构
	private tlLinkDrag: { row: TlRow; box: TlBox; side: TlAnchor["side"]; temp: SVGPathElement; targetId: string | null } | null = null; // 正在拖的橡皮筋（起手卡片＋起手那个引出点）
	// 时间比例间距的本次渲染趟状态（renderBody 每趟开头重置，随同步 DFS 渲染逐条推进）：是否启用＋上一条已渲染条目的毫秒时刻
	private tlSpacingOn = false;
	private tlPrevMs: number | null = null;
	// 拖动更新时间点的手势状态（仅非筛选比例视图挂载；元素引用每次 renderRow 重建、不跨渲染持有）：见 `TlDragState`
	// v0.4.21+ 同一只手势按**位移主方向定档**：上下拖＝改时间点（axis="y"）、左右拖＝改卡片横向位置（axis="x"，写 `- 横偏移：`）
	private tlDrag: TlDragState | null = null;
	private tlDragLive = false; // 本手势是否越过阈值成为有效拖拽（未越界＝普通点击/双击，照常放行）
	private tlDragSteps = 0; // 拖动中最近一次算出的 Δ 步数（步＝条目自身精度单位：含日＝天、只含月＝月、纯年＝年；松手时据此决定是否写回）
	private tlDragLbl: HTMLElement | null = null; // 拖动期间跟随光标的目标时间浮标（挂 rootEl——zoomEl 有 transform 会破坏 position:fixed）
	// v0.4.11+ 拖动闸门（用户要求＝桌面按住 Ctrl 才能拖动／手机长按后再拖动）：手机长按判定中的待定块（定时器 id＋卡片元素）；已「抓住」的卡片（下次在这张上起手＝直接进拖动）；「已抓住」提示浮标；
	// 长按「抓住」之后要吞掉的那次 contextmenu（**用时间戳而不是布尔**＝最多影响 800ms 内来的那一次菜单，绝不会滞留成「以后右键都没反应」）
	// ⚠ 硬规矩：**「能不能拖」一律读指针事件自带的 `ev.ctrlKey/ev.metaKey`**（按下那一瞬间的真实状态），不看下面跟踪的 `tlModHeld`；
	//   `tlModHeld` 只用来切光标手相——Obsidian 弹窗的 Scope 会吞掉某些按键事件（keydown/keyup 不到 document），跟踪标志可能滞留，闸门与节点菜单都不能被它带偏
	//   （v0.4.11+ 实测坑位＝「添加完事件后不响应右键，再双击打开编辑框后才响应」）
	private tlModHeld = false;
	private tlHoldPending: { item: HTMLElement; timer: number } | null = null;
	private tlHeld: { row: TlRow; node: TlNode; item: HTMLElement } | null = null;
	private tlHoldLbl: HTMLElement | null = null;
	private tlHoldMenuBlockUntil = 0;
	private setTlModHeld(held: boolean): void {
		if (held === this.tlModHeld) return;
		this.tlModHeld = held;
		this.rootEl.toggleClass("is-tl-mod", held);
	}
	/** Ctrl/⌘ 按住状态跟踪（document keydown/keyup＋窗口 blur 兜底＋pointerdown 自纠）：**只用于光标手相**，不参与「能不能拖」判定，也不参与任何快捷键语义（撤销另有 onUndoKey） */
	private readonly onModKeyChange = (ev: KeyboardEvent): void => { this.setTlModHeld(ev.ctrlKey || ev.metaKey); };
	private readonly onModBlur = (): void => { this.setTlModHeld(false); };
	// 移动事件撤销栈（v0.4.11+）：每条存源文档路径＋改写前/后整份文本＋可显示的摘要；只由「移动事件」写回压栈，只有头部「刷新」按钮清空
	private tlUndo: Array<{ path: string; before: string; after: string; label: string }> = [];
	private tlUndoBtn: HTMLButtonElement | null = null; // 当前头部「↶ 撤销」按钮（renderTop 每次重建头部后重取）
	private tlPointerIn = false; // 光标是否在本面板内（拖动后焦点未必落回面板，靠它兜底让 Ctrl/Cmd+Z 仍作用于刚操作过的面板）
	private static readonly TL_UNDO_LIMIT = 20; // 撤销栈上限（防止长时间使用无限留存整份文档文本）
	/** 撤销快捷键（v0.4.11+）：面板内 Ctrl/Cmd+Z ≡ 点「↶ 撤销」。document capture 挂载，且只在「焦点在本面板内或本面板是当前 active view」时拦截；
	 *  队列空 / 输入框 / 弹窗里一律放行，不抢 Obsidian 编辑器与输入框自己的撤销。 */
	private readonly onUndoKey = (ev: KeyboardEvent): void => {
		if (!(ev.ctrlKey || ev.metaKey) || ev.shiftKey || ev.altKey || ev.key.toLowerCase() !== "z") return;
		if (!this.built || !this.tlUndo.length) return; // 无可撤销记录 → 交回 Obsidian（编辑器/输入框的撤销照常）
		const tgt = ev.target as HTMLElement | null;
		if (tgt?.closest("input, textarea, select, [contenteditable='true'], .modal-container")) return;
		const inPanel = tgt ? this.rootEl.contains(tgt) : false;
		if (!inPanel && !this.tlPointerIn && this.app.workspace.getActiveViewOfType(TimelineView) !== this) return;
		ev.preventDefault();
		ev.stopPropagation();
		void this.undoTlMove();
	};

	constructor(leaf: WorkspaceLeaf, getData: () => Promise<TlSnapshot>, getCharOptions: () => Promise<string[]>) {
		super(leaf);
		this.getData = getData;
		this.getCharOptions = getCharOptions; // 事件编辑弹窗的人物候选（该书三层《人物.md》角色名）
	}

	getViewType(): string {
		return TimelineView.VIEW_TYPE;
	}

	getDisplayText(): string {
		return "时间线";
	}

	getIcon(): string {
		return "history";
	}

	async onOpen(): Promise<void> {
		if (!this.built) this.buildUI(this.contentEl);
		this.registerTlKeyHooks(); // 每次打开都重挂（先摘再挂＝幂等）：onClose 摘过之后若不重挂，面板「关闭再打开」会丢撤销快捷键与 Ctrl 光标跟踪
		void this.refresh();
	}

	async onClose(): Promise<void> {
		this.containerEl.doc.removeEventListener("keydown", this.onUndoKey, true); // 撤销快捷键随面板关闭一起摘掉（多实例时各管各的）
		this.containerEl.doc.removeEventListener("keydown", this.onModKeyChange); // 拖动闸门的 Ctrl/⌘ 跟踪同摘（否则多实例会重复挂）
		this.containerEl.doc.removeEventListener("keyup", this.onModKeyChange);
		window.removeEventListener("blur", this.onModBlur);
		this.clearTlHold(); // 关闭前收尾：长按定时器与「已抓住」卡片/提示浮标一并清掉（浮标挂 rootEl，DOM 即将整体拆除）
		this.clearTlLinkDrag(); // v0.4.21+ 正在拖的连线橡皮筋同摘（document 级监听不随面板拆除自动消失＝摘干净才不会下一次打开时误判「正在连线」）
		this.hideTlEdgeMenu(); // 连线菜单的「点外面即收起」监听同样挂在文档上＝面板关闭必须摘掉，否则菜单收不掉、监听也漏到下一次打开
		this.canvas?.dispose(); // v0.4.3+：断开尺寸观察器（避免观察器持有已移除的 DOM）
	}

	/** v0.4.3+ ItemView 尺寸变化钩子；v0.4.9+ 改为**催画布走与尺寸观察器同一套**防抖处理（apply 重算尺寸＋宽度真变化才重渲染内容——原来只 apply＝窗口变宽后条目仍按旧宽度换行/排层级） */
	onResize(): void {
		if (this.built) this.canvas.notifyResize();
	}

	/** 面板级 document/window 监听（撤销快捷键＋Ctrl/⌘ 光标跟踪）：**先摘再挂＝幂等**，`buildUI`（首次）与 `onOpen`（含关闭后重开，此时 `buildUI` 不再跑）都调；`onClose` 统一摘。
	 *  每个实例持有自己的箭头函数引用，多实例并存互不影响。注意：**「能不能拖」不依赖这里的键盘跟踪**（`attachTlDrag` 读按下事件自带的修饰键），
	 *  跟踪标志只影响光标手相——Obsidian 弹窗的 `Scope` 会吞掉部分按键事件（不到 document），跟踪标志可能滞留，绝不能拿它当闸门（v0.4.11+ 实测＝添加完事件后右键/拖动失灵） */
	private registerTlKeyHooks(): void {
		this.containerEl.doc.removeEventListener("keydown", this.onUndoKey, true);
		this.containerEl.doc.removeEventListener("keydown", this.onModKeyChange);
		this.containerEl.doc.removeEventListener("keyup", this.onModKeyChange);
		window.removeEventListener("blur", this.onModBlur);
		this.containerEl.doc.addEventListener("keydown", this.onUndoKey, true); // 面板内 Ctrl/Cmd+Z 撤销最近一次移动（capture 早于 Obsidian 全局热键）
		this.containerEl.doc.addEventListener("keydown", this.onModKeyChange); // Ctrl/⌘ 按住＝卡片给 grab 手相（仅此用途）
		this.containerEl.doc.addEventListener("keyup", this.onModKeyChange);
		window.addEventListener("blur", this.onModBlur); // 切窗口时松开过 Ctrl＝浏览器不补 keyup，兜底复位
	}

	private buildUI(parent: HTMLElement): void {
		this.built = true;
		this.rootEl = parent.createDiv({ cls: "aw-status-view aw-tl-view" }); // 复用写字台的容器/字体/滚动布局样式
		this.rootEl.addEventListener("pointerenter", () => { this.tlPointerIn = true; }); // 光标在面板内＝快捷键意图归属本面板（拖动后焦点可能仍在外面）
		this.rootEl.addEventListener("pointerleave", () => { this.tlPointerIn = false; });
		this.registerTlKeyHooks(); // 撤销快捷键＋Ctrl/⌘ 光标跟踪（onOpen 也调＝关闭再打开时不会丢）
		this.topEl = this.rootEl.createDiv({ cls: "aw-st-top" }); // 固定头部：倍率标签 + 筛选框 + 刷新按钮
		this.canvas = new CanvasPanel(this.rootEl, {
			bodyCls: "aw-st-tree aw-tl-body",
			sizerCls: "aw-tl-sizer",
			zoomCls: "aw-tl-zoom",
			zoomVar: "--tl-transform",
			zoomLabelCls: "aw-dim aw-tl-zoomlbl is-hidden",
			min: TL_ZOOM_MIN,
			max: TL_ZOOM_MAX,
			onResize: () => this.onCanvasResize(), // v0.4.3+：面板尺寸变化时按新宽度重渲染内容（画布尺寸已由 CanvasPanel 先 apply）
		}); // 画布主体：overflow:auto 原生滚动＋Ctrl|Shift+滚轮缩放＋左键拖动平移（设施共用）
		this.bodyEl = this.canvas.bodyEl;
		this.sizerEl = this.canvas.sizerEl;
		this.zoomEl = this.canvas.zoomEl;
		this.bodyEl.addEventListener("pointerdown", () => { this.clearTlHeld(); }); // 在卡片以外（空白/留白/导轨）按下＝取消手机上「已抓住」的那张卡片（卡片起手拖动的分支会 stopPropagation＝不会走到这里；长按待定态由自己的 move/up 监听管＝这里不碰）
		this.sumEl = this.rootEl.createDiv({ cls: "aw-dim aw-rel-summary aw-tl-sumrow" }); // 底部固定汇总行
	}

	/** 重新拉取快照并重渲染（「刷新」按钮与插件侧文件变更防抖都会调到这里） */
	async refresh(): Promise<void> {
		if (this.busy || !this.built) return;
		this.busy = true;
		try {
			const snap = await this.getData();
			this.lastSnap = snap;
			this.render(snap);
		} catch (e) {
			this.lastSnap = null;
			this.topEl.empty();
			this.zoomElClear();
			this.sumEl.empty();
			this.topEl.createDiv({ text: `加载失败：${e instanceof Error ? e.message : String(e)}`, cls: "aw-st-error" });
		} finally {
			this.busy = false;
		}
	}

	/** v0.4.3+ 面板尺寸变化（拖侧栏 / 分屏 / 窗口缩放 / 移动端抽屉开合）→ 用最近快照同步重渲染内容与布局：
	 *  宽度变化会改变条目换行、层级列坐标与时间比例间距的可用横向空间；不重新读盘（防 resize 触发摘要生成等 IO），
	 *  重渲染只清 zoomEl——缩放倍率、滚动位置、折叠状态都保持。
	 *  拖动更新时间点手势期间跳过：行元素正被拖动逻辑持有，清 DOM 会中断手势。 */
	private onCanvasResize(): void {
		if (!this.built || this.busy || this.tlDrag || this.tlLinkDrag || !this.lastSnap) return; // v0.4.21+ 连线橡皮筋进行中同样跳过＝重建 DOM 会拆掉正在跟手的 path（同「拖动期间跳过」口径）
		this.render(this.lastSnap);
	}

	/** 重渲染前清主体：条目元素索引与 DOM 同步作废（关联 chip 的旧引用一并失效） */
	private zoomElClear(): void {
		this.nodeEls.clear();
		this.clearTlHold(); // 卡片元素整体重建＝长按待定态与「已抓住」卡片（连同描边/提示浮标）一并作废，否则旧引用会指向已拆除的行
		this.clearTlLinkDrag(); // v0.4.21+ 正在拖的连线橡皮筋同理：先摘 document 监听、归零标志（手势标志滞留＝之后每次按下都算「在连线」）
		this.linkSvg = null;
		this.linkChipLayer = null;
		this.linkBoxes.clear();
		this.zoomEl.empty();
	}

	private render(snap: TlSnapshot): void {
		this.topEl.empty();
		this.renderTop();
		this.renderBody(snap);
	}

	/** 固定头部：倍率标签（缩放≠100% 时出现、点击复位）+ 筛选输入框 + 「时间线」下拉（v0.4.7+ 多时间线：全部/单条泳道，多条时才出现）+ 「＋ 事件」（新增根级事件，写入当前所选时间线）+「↶ 撤销」（撤销最近一次移动事件，含子事件同步；无记录时置灰）+ 刷新按钮（**点它才清空撤销队列**，不展示工作目录与小说列表，面板只呈现时间线本身） */
	private renderTop(): void {
		const filterRow = this.topEl.createDiv({ cls: "aw-rel-filter-row" }); // 复用关系面板的头部行布局
		this.canvas.attachZoomLabel(filterRow); // 倍率标签（缩放≠100% 时出现、点击复位；类与提示经 CanvasPanel 选项给出，内部已按当前缩放刷新显示）
		const input = filterRow.createEl("input", { type: "text", cls: "aw-rel-filter aw-tl-filter", placeholder: "筛选人物 / 事件…" });
		input.value = this.filterText;
		input.addEventListener("input", () => {
			this.filterText = input.value; // 只重渲染主体区（头部保持不动，输入焦点与光标不丢）
			if (this.lastSnap) this.renderBody(this.lastSnap);
		});
		const lanes = this.lanesOf(this.lastSnap);
		if (lanes.length > 1) { // 只有一条时间线时不出下拉（无意义），多条时可按泳道单独筛显/合并绘制
			const sel = filterRow.createEl("select", { cls: "aw-tl-lanesel" });
			sel.createEl("option", { text: "全部时间线", value: "" });
			for (const l of lanes) sel.createEl("option", { text: `${l.name}（${String(l.count)}）`, value: l.name });
			sel.value = lanes.some((l) => l.name === this.laneFilter) ? this.laneFilter : "";
			setTooltip(sel, "选择要绘制的时间线：默认＝《时间线.md》，其它＝《时间线-***.md》；「＋ 事件」会写入所选时间线的文档");
			sel.addEventListener("change", () => {
				this.laneFilter = sel.value;
				if (this.lastSnap) this.renderBody(this.lastSnap);
			});
		}
		const btns = filterRow.createSpan({ cls: "aw-st-actions" });
		btns.createEl("button", { text: "＋ 事件" }).addEventListener("click", () => void this.openAddRoot()); // 根级新增：追加到当前所选时间线文档末尾（默认＝书级《时间线.md》，不存在则自动创建）
		const undoBtn = btns.createEl("button", { text: "↶ 撤销", cls: "aw-tl-undo" });
		undoBtn.addEventListener("click", () => void this.undoTlMove());
		this.tlUndoBtn = undoBtn;
		this.syncTlUndoBtn(); // 栈空则置灰（保留按钮可见＝让用户知道有撤销能力）
		btns.createEl("button", { text: "刷新" }).addEventListener("click", () => {
			this.tlUndo.length = 0; // 用户点「刷新」＝明确接受当前磁盘状态，撤销队列清空（自动刷新不在这条路径上，故移动后的自动重渲染不会把刚产生的记录冲掉）
			this.syncTlUndoBtn();
			void this.refresh();
		});
	}

	/** 同步「↶ 撤销」按钮的可点态与提示文案（renderTop 重建头部、压栈、出栈、清空都会调） */
	private syncTlUndoBtn(): void {
		const b = this.tlUndoBtn;
		if (!b) return;
		const last = this.tlUndo[this.tlUndo.length - 1];
		b.toggleClass("is-disabled", !last); // 不用原生 disabled：禁用态也保留 hover 提示（解释为何不能点）
		setTooltip(b, last
			? `撤销上一次移动：${last.label}（面板内也可按 Ctrl/⌘+Z；可继续撤回更早的移动；点「刷新」会清空撤销队列）`
			: "暂无可撤销的移动：拖动事件改时间后可在这里或按 Ctrl/⌘+Z 撤销（含同步平移的子事件）；点「刷新」会清空撤销队列");
	}

	/** v0.4.7+ 快照里的泳道列表（按 laneIndex 序，默认泳道恒最先）；无快照＝空 */
	private lanesOf(snap: TlSnapshot | null): TlLane[] {
		return snap?.lanes ?? [];
	}

	/** 当前「＋ 事件」的写入目标文档：选中某条泳道＝该泳道已有文档（优先书级→卷级→章级首个真实文档），否则书级《时间线.md》 */
	private addTargetPath(snap: TlSnapshot): string {
		if (!this.laneFilter) return snap.bookTimelinePath;
		const inLane = snap.rows.filter((r) => r.lane === this.laneFilter);
		for (const scope of ["book", "volume", "chapter"] as const) {
			const hit = inLane.find((r) => r.scope === scope);
			if (hit) return hit.sourcePath;
		}
		return this.lanesOf(snap).find((l) => l.name === this.laneFilter)?.paths[0] ?? snap.bookTimelinePath;
	}

	/** 某条目/某份文档的**所在位置**（v0.4.9+ 用户要求＝面板与弹窗都要看得到「这条事件在哪份文档」）＝`层级词 · 书内路径`
	 *  （＝场景面板「场景所在位置」同口径：从书籍目录起算、不带《工作目录/<书名>/》前缀；卷名/章名/泳道名本就在目录名与文件名里） */
	private locationOf(scope: TlScope, path: string): string {
		return docLocationLabel(scope, path, this.lastSnap?.storyDir ?? "");
	}

	/** 「＋ 事件」的**级别**候选（v0.4.9+ 用户要求＝新增事件也要有级别信息，同场景弹窗）＝当前所选泳道下的各层《时间线*.md》：
	 *  按**书级 → 卷级 → 章级**排，每项文案＝`层级词 · 书内路径`（＝落哪份文档一目了然）；候选＝快照带来的 snap.docs（含尚未创建的卷/章文档＝写入时自动创建），
	 *  **章级只列磁盘上已存在的文档**（每章的候选路径动辄几十条，全列会淹没下拉）；
	 *  默认选中＝旧口径（`addTargetPath`＝未选泳道＝书级《时间线.md》／选中泳道＝该泳道已有文档）＝行为不变，只是现在看得见、也能改 */
	private levelChoices(snap: TlSnapshot): { options: { value: string; label: string }[]; value: string } {
		const lane = this.laneFilter || "默认";
		const options: { value: string; label: string }[] = [];
		for (const scope of ["book", "volume", "chapter"] as const) {
			for (const d of snap.docs.filter((x) => x.scope === scope && x.lane === lane && (scope !== "chapter" || x.exists))) {
				options.push({ value: d.path, label: docLocationLabel(scope, d.path, snap.storyDir) });
			}
		}
		const def = this.addTargetPath(snap);
		return { options, value: options.some((o) => o.value === def) ? def : options[0]?.value ?? "" };
	}

	/** 主体区：单一合并纵向时间轴（**树挂分支**：一级事件按时间升序挂主轴、子事件挂在各节点自己弯出的侧向时间线上，每条带来源标签；折叠按结构子树整棵隐藏；同层相邻条目间按时间差插比例间隔——90 天内为留白块 .aw-tl-spacer〔基准 5px/天〕、超出压成定高时间跳跃标记 .aw-tl-skip；筛选模式紧凑堆叠）+ 无有效条目文档的格式提示；汇总行固定显示在底部 sumEl（非筛选视图附「跨度」＝最早到最晚总时长，按可见行 min/max 计算）。
	 *  v0.4.7+ 多时间线：同书全部《时间线.md》/《时间线-***.md》合并绘制，每条泳道一种配色（行 `.tl-l<n>` 类 + 非默认泳道的彩色名称 chip）；头部下拉选单条时间线时只显示该泳道条目（时间线 chip 与图例随可见行变化）。重渲染只清 zoomEl——缩放/滚动位置/折叠状态保持。
	 *  **v0.4.9+ 唯一渲染＝树挂分支**：`buildTlRoots` 取各棵轮廓树的根，交给 `renderTlTree` 经 `flattenOutlineOrdered` 把全部可见条目按时间全局升序压平后逐行渲染（＝一条主轴＋**每个有子事件的父事件自己的一条连续子时间线轨道**；**v0.4.11+ Y 值按事件时间安排，子事件不再整块跟在父事件后面插队**；**v0.4.11+ 轨道＝实测坐标绘制＝见 `layoutTlLanes`**），容器恒挂 `is-tl-tree` 类（卡片固定宽挂在轨道 X 上、负层级不穿卡片，见 l3 文档）。共用 `renderRow`/`pushTlSpacer`，筛选与折叠语义＝筛选时忽略折叠、按 `subtreeHas` 整支剪枝（本节点与全部后代都不命中＝整支不画）；折叠＝隐去整棵侧枝并留「已折叠 N 条」提示 */
	private renderBody(snap: TlSnapshot): void {
		this.zoomElClear();
		// 本次渲染趟的泳道索引：按快照 lanes 序（默认恒 0），缺失名按出现序补号
		this.laneNameIdx.clear();
		for (const l of this.lanesOf(snap)) this.laneNameIdx.set(l.name, this.laneNameIdx.size);
		for (const r of snap.rows) if (!this.laneNameIdx.has(r.lane)) this.laneNameIdx.set(r.lane, this.laneNameIdx.size);
		const visible = this.laneFilter ? snap.rows.filter((r) => r.lane === this.laneFilter) : snap.rows;
		// 关联 chip 的跳转索引：带事件名（或无名条目按详情首行推导的显示名，tlRowName）的条目入索引（v0.4.7+ 无名条目也可被关联命中）
		this.relatedIndex.clear();
		// v0.4.21+ 关联连线（＝连线）的目标索引：同样按**事件名**（`- 关联：` 的口径），但要把折叠隐藏的子事件也收进来（＝连线归并到父事件绘制时目标仍解析得到）；
		// 只收当前泳道筛选下的条目＝跨泳道的连线在当前视图不画（行本身都不在树上，见 drawTlLinks）
		this.linkIndex.clear();
		this.rowById.clear();
		for (const r of visible) {
			const n = tlRowName(r);
			if (!n) continue;
			this.relatedIndex.set(n.toLowerCase(), r.id);
			this.linkIndex.set(n.toLowerCase(), r.id);
		}
		for (const r of snap.rows) this.rowById.set(r.id, r); // 写回路径按 id 找回条目（含折叠/筛选隐藏的行＝连线菜单可能命中归并后的父事件）
		const ph = this.placeholderFor(snap);
		if (ph) {
			this.sumEl.empty();
			this.zoomEl.createDiv({ text: ph, cls: "aw-dim aw-st-hint" });
			this.canvas.apply(); // 空态内容尺寸也变了 → 同步 sizer 与滚动限位
			return;
		}
		// 折叠状态按小说隔离：切换当前书时重置，避免上一本书的 id 残留
		const storyKey = snap.activeStory ?? "";
		if (storyKey !== this.lastStoryKey) {
			this.lastStoryKey = storyKey;
			this.collapsedIds.clear();
		}
		const q = this.filterText.trim().toLowerCase();
		this.tlSpacingOn = q === ""; // 时间比例间距仅非筛选视图（筛选命中稀疏，按真实间隔会拉出荒长空白）
		this.tlPrevMs = null;
		if (q) {
			const matchCount = visible.filter((r) => matchRow(r, q)).length;
			if (!matchCount) {
				this.zoomEl.createDiv({ text: `没有匹配「${this.filterText.trim()}」的时间线条目。`, cls: "aw-dim aw-st-hint" });
			} else {
				const list = this.zoomEl.createDiv({ cls: "aw-tl-list is-tl-tree" }); // 纵向时间轴（主轴＋各节点自己弯出的侧向时间线），一级事件按时间点升序挂在主轴上
				this.renderTlTree(list, this.buildTlRoots(visible), q);
			}
			this.sumEl.setText(`匹配 ${String(matchCount)} 条（共 ${String(visible.length)} 条）`);
			this.renderLaneLegend(visible);
		} else {
			const list = this.zoomEl.createDiv({ cls: "aw-tl-list is-tl-tree" });
			this.renderTlTree(list, this.buildTlRoots(visible), "");
			const perScope: Record<TlScope, number> = { book: 0, volume: 0, chapter: 0 };
			let doneCount = 0;
			for (const r of visible) {
				perScope[r.scope]++;
				if (r.done) doneCount++;
			}
			let spanTxt = "";
			if (visible.length >= 2) {
				// rows 为文档顺序（非时间序）→ min/max 遍历求最早到最晚总时长（缺月日按年初/一号计）
				let lo = Number.POSITIVE_INFINITY;
				let hi = Number.NEGATIVE_INFINITY;
				for (const r of visible) {
					const ms = timelinePointEpochMs(r);
					if (ms < lo) lo = ms;
					if (ms > hi) hi = ms;
				}
				const days = Math.round((hi - lo) / TIMELINE_DAY_MS);
				if (days > 0) spanTxt = `｜跨度 ${this.formatTlSpan(days)}`;
			}
			const scopeTotal = this.laneFilter ? `共 ${String(visible.length)} 条（时间线「${this.laneFilter}」）` : `共 ${String(snap.totalCount)} 条`;
			this.sumEl.setText(`${scopeTotal}：书籍级 ${String(perScope.book)} · 卷 ${String(perScope.volume)} · 章 ${String(perScope.chapter)}${doneCount ? `｜已完成 ${String(doneCount)}` : ""}${spanTxt}`);
			this.renderLaneLegend(visible);
			this.sumEl.createDiv({ cls: "aw-dim aw-tl-draghint", text: TL_DRAG_HINT }); // 拖动闸门说明（筛选趟不挂拖动手势＝不显示本提示）
		}
		this.canvas.apply(); // 内容尺寸变化 → 同步 sizer 与滚动限位
	}

	/** v0.4.7+ 汇总行之下的时间线图例：可见行涉及的每条泳道一个「色点＋名称＋条数」chip（点击切换为该泳道单独显示／回到全部）；只有一条泳道时不占行 */
	private renderLaneLegend(visible: TlRow[]): void {
		const counts = new Map<string, number>();
		for (const r of visible) counts.set(r.lane, (counts.get(r.lane) ?? 0) + 1);
		if (counts.size < 2) return;
		const row = this.sumEl.createDiv({ cls: "aw-tl-legend" });
		row.createSpan({ text: "时间线", cls: "aw-dim aw-tl-rels-lbl" });
		for (const [name, n] of counts) {
			const chip = row.createSpan({ cls: "aw-tl-lane-chip" });
			chip.createSpan({ cls: "aw-tl-lane-dot" }).style.backgroundColor = tlLaneStyle(this.laneNameIdx.get(name) ?? 0).color;
			chip.createSpan({ text: name === "默认" ? "默认（时间线.md）" : name });
			chip.createSpan({ text: String(n), cls: "aw-dim aw-tl-lane-n" });
			setTooltip(chip, this.laneFilter === name ? "当前只显示这条时间线，点击恢复全部" : `只显示「${name}」这条时间线（合并绘制＝选「全部时间线」）`);
			chip.addEventListener("click", () => {
				this.laneFilter = this.laneFilter === name ? "" : name;
				if (this.lastSnap) this.render(this.lastSnap); // 重渲头部（下拉选中项同步）＋主体
			});
		}
	}

	/** 某节点的全部后代条数（折叠提示用；countSubtree 含自身，减 1） */
	private descendantCount(node: TlNode): number {
		return countSubtree(node) - 1;
	}

	/** 树挂视图的根集合＝**按文档结构挂父后的各棵轮廓树的根**（按 `sourcePath` 连续段逐文档 `buildOutlineTree`，跨文档不挂父——否则章文档首条会挂到前一书/卷文档末条名下，破坏 addChild/delete 等文档内子树锚点语义；快照 rows 按文档枚举顺序 → 同文档条目必相邻，泳道筛选后的子集亦然）。
	 *  根按文档先序返回；**行序不再在这里排**——`renderTlTree` 用 `flattenOutlineOrdered` 把所有根与各级子事件一起按时间全局升序（同刻保持文档先序＝父先于子） */
	private buildTlRoots(rows: TlRow[]): TlNode[] {
		const roots: TlNode[] = [];
		let i = 0;
		while (i < rows.length) {
			let j = i + 1;
			while (j < rows.length && rows[j].sourcePath === rows[i].sourcePath) j++; // rows 按文档枚举顺序 → 同文档条目必连续
			roots.push(...buildOutlineTree(rows.slice(i, j)));
			i = j;
		}
		return roots;
	}

	/** v0.4.9+ 树挂视图渲染入口（筛选/非筛选两趟共用）：
	 *  **先按时间把全部可见条目（一级事件与各级子事件一起）排成一个全局升序行序列**（v0.4.11+ 用户要求＝Y 值按每个事件的时间安排，
	 *  不得出现「时间晚的在上、时间早的在下」；旧的「子树整块输出、逐层各自排序」会让晚于后一条一级事件的子事件压在它上面）；
	 *  层级只由「挂在哪条轨道上」表达，不再让整棵子树插队。折叠＝保留本行、不下钻；筛选＝整支不命中剪掉。
	 *  行画完后取**列距 `step`**（v0.4.11+ 用户要求＝「收窄封顶约 56px」，旧口径「子线族摊面板 2/3 宽」会让列距涨到 ~150px＝弧线撑满整行＝难看主因）
	 *  ＝ `TL_LANE_STEP`（56）为上限、面板窄时按层数收缩、下限 `TL_LANE_STEP_MIN`（28），交给 `layoutTlLanes` 逐父事件排轨道＋给每行写 `--tl-x`。
	 *  容器另写 `--tl-card-w`＝卡片固定宽（styles.css `.aw-tl-list.is-tl-tree .aw-tl-item` 消费）。
	 *  宽度变化（拖宽/分屏/窗口缩放）会走 onCanvasResize→重渲染＝预算与轨道坐标自动重算 */
	private renderTlTree(list: HTMLElement, roots: TlNode[], q: string): void {
		this.tlTreeMaxDepth = 0;
		const rows = flattenOutlineOrdered(roots, (a, b) => tlTimeCmp(a, b), {
			keep: q ? (n) => subtreeHas(n, (item) => matchRow(item, q)) : undefined, // 筛选：自身与全部后代都不命中＝整支剪掉（不留一条不命中事件带着空侧枝占屏）
			descend: (n) => !(n.children.length > 0 && q === "" && this.collapsedIds.has(n.item.id)), // 折叠：保留本行、不下钻（筛选趟忽略折叠）
		});
		for (const r of rows) {
			const d = Math.min(r.depth, 6); // 深度封顶 6（与 tl-d6 同一口径）：列距收缩预算按实际画出的最深列摊
			if (d > this.tlTreeMaxDepth) this.tlTreeMaxDepth = d;
		}
		this.tlPrevMs = null; // 全局时间游标：相邻行的留白＝相邻事件真实时差（各级共用同一条时间尺度，Y 值只由时间决定）
		for (const r of rows) {
			const hasKids = r.node.children.length > 0;
			const collapsed = hasKids && q === "" && this.collapsedIds.has(r.node.item.id); // 折叠只在非筛选趟生效（筛选时忽略折叠，命中链一律展开）
			this.renderRow(list, r.node, Math.min(r.depth, 6), q, collapsed ? this.descendantCount(r.node) : null); // 树挂趟的父子关系写在 DOM 结构里＝深度类给出卡片宽度语义，横坐标随后由 layoutTlLanes 写 `--tl-x`
		}
		list.style.setProperty("--tl-card-w", `${String(TL_TREE_CARD_W)}px`);
		const vw = this.bodyEl.clientWidth / (this.canvas.zoom > 0 ? this.canvas.zoom : 1); // 视口宽换算成内容布局 px（缩放态下 sizer 比视口宽）
		const usable = Math.max(0, vw - 40); // 扣 list 左边距 10＋padding 14＋行右边距 6 等画布留白
		const levels = Math.max(1, this.tlTreeMaxDepth);
		const fit = Math.round((usable - 4 - TL_TREE_CARD_W) / levels); // 面板窄时按层数收缩列距，别让最深一层卡片整个推出视口
		const step = Math.max(TL_LANE_STEP_MIN, Math.min(TL_LANE_STEP, fit));
		// 轨道布局（v0.4.11+ 方法一）：行块画完后再按实测坐标给每行写 `--tl-x`（＝它挂在哪条轨道的 X 上）＋给每个有子事件的父事件画一条连续轨道
		const maxX = this.layoutTlLanes(list, roots, step);
		// 横向滚动范围（画布共用 setContentWidth）：最右一条轨道上的卡片右缘超出视口时撑出可滚区（apply 取 max(视口, contentW)）
		const contentW = maxX + TL_TREE_CARD_W + 38; // 卡片右缘＝最右卡片 X ＋ 盒宽（30px 内衬＋--tl-card-w）＋画布留白
		this.canvas.setContentWidth(contentW);
		this.drawTlLinks(list, roots, contentW); // v0.4.21+ 手动连线：必须排在布局之后（端点＝layoutTlLanes 实测存下的卡片矩形），且尺寸取刚算出的内容宽
	}

	/**
	 * 子时间线轨道布局（v0.4.11+ 方法一「连续轨道＋小出针」，用户要求＝修掉「子时间轴绘制与走向难看」）：
	 * ① **一条轨道＝一个父事件独占**（旧口径按深度共用同一列 ⇒ 不同一级事件的子时间线并成一条道、分不清归属；这也是「重叠」投诉的根因）；
	 * ② 轨道 X＝父事件所在 X ＋ `step`，**同一 X 上时间区间重叠的轨道逐条右移一个 `step`**（Y 序＝全局时间序 ⇒ 不同子树的子事件会在时间上交错、纵向区间重叠，若同 X 就糊成一条＝用户要求处理的「不同一级事件的子时间线在时间上重叠」）；
	 * ③ 轨道从父事件圆点圆心起、水平一段后以小圆角（CSS `.aw-tl-rail` 的 `border-top-right-radius:12px`）向下弯到**其最后一个直接子事件圆点**为止＝不再垂直一路向下、也没有旧的大半径 swoosh；
	 * ④ 子事件卡片左缘＝该轨道 X（行内联 `--tl-x`，styles.css `.is-tl-tree .aw-tl-item{margin-left:calc(var(--tl-x) - 14px)}`）＝圆点端正挂在轨道上。
	 * ⑤ **v0.4.21+ 手动横向偏移**：每行再叠上自己的 `dx`（＝《时间线.md》`- 横偏移：`，**相对父事件**的布局 px，缺省 0）。
	 *    轨道 X 本身就是「父事件所在 X ＋ step」，dx 由 `assignTlLaneXs` 并进基准 ⇒ **祖先的偏移沿挂载链自动继承**＝
	 *    左右拖动父事件时，没自己存过偏移的整支子时间线跟着一起走；卡片左缘＝`所挂轨道 X ＋ 本行 dx`（夹到 ≥0＝绝不画到列表左缘之外）。
	 * **不测宽度、只测 Y**：卡片宽度与各深度无关（固定 `--tl-card-w`）⇒ 行高与 X 无关，故先按默认 X 排完版再实测 `offsetTop/offsetHeight` 写 X，坐标不会自我循环。
	 * 顺带把每行卡片矩形（`x`＝上面算出的左缘、`y/w/h`＝实测 `offsetTop/offsetWidth/offsetHeight`，全是 list 内坐标）存进 `linkBoxes`
	 * ＝连线端点、卡片四边中点锚点与落点吸附共用的几何（与 `.aw-tl-rail`／连线层同一坐标系）。
	 * 返回最右卡片／轨道 X（供撑横向滚动区）。折叠中的父事件没有已渲染子行 ⇒ 不画轨道。
	 */
	private layoutTlLanes(list: HTMLElement, roots: TlNode[], step: number): number {
		const geo = new Map<string, { top: number; bottom: number }>(); // rowId → 行块纵向区间（offsetParent＝list，list 已 position:relative）
		const collect = (ns: TlNode[]): void => {
			for (const n of ns) {
				const el = this.nodeEls.get(n.item.id);
				if (el) geo.set(n.item.id, { top: el.offsetTop, bottom: el.offsetTop + el.offsetHeight });
				collect(n.children);
			}
		};
		collect(roots);
		const slots: { node: TlNode; parentId: string | null; top: number; bottom: number }[] = []; // 先序收集「有已渲染子事件的父事件」＝待分配轨道（父先于子＝assignTlLaneXs 的解析前提）
		const walk = (node: TlNode, parentId: string | null): void => {
			const kids = node.children.filter((c) => geo.has(c.item.id)); // 只认已渲染的子行（折叠/筛选剪掉的不上轨）
			const g = geo.get(node.item.id);
			if (kids.length > 0 && g) {
				const cy = g.top + TL_DOT_CY; // 父事件圆点圆心
				let top = cy;
				let bottom = cy;
				for (const c of kids) {
					const cg = geo.get(c.item.id);
					if (!cg) continue;
					const kx = cg.top + TL_DOT_CY;
					if (kx < top) top = kx; // 子事件时间点早于父事件（数据异常）＝轨道也把它盖进去，不塌成 0 高
					if (kx > bottom) bottom = kx; // 正常情况＝终点＝最后一个直接子事件的圆点
				}
				slots.push({ node, parentId, top, bottom });
			}
			for (const c of node.children) if (geo.has(c.item.id)) walk(c, node.item.id);
		};
		for (const r of roots) walk(r, null); // 一级事件钉主轴（X＝TL_AXIS_X＝`.aw-tl-list::before` 圆心）
		const lanes = assignTlLaneXs(slots.map((s) => ({ id: s.node.item.id, parentId: s.parentId, top: s.top, bottom: s.bottom, dx: tlDxOf(s.node.item) })), TL_AXIS_X, step, TL_RAIL_VGAP);
		const cardX = new Map<string, number>(); // rowId → 卡片左缘（list 内布局 px）＝所挂轨道 X ＋ 本行 dx
		const placeX = (node: TlNode, parentId: string | null): void => {
			const base = parentId === null ? TL_AXIS_X : (lanes.get(parentId) ?? TL_AXIS_X); // 一级事件钉主轴，其余挂在父事件那条轨道上
			const x = Math.max(0, base + tlDxOf(node.item));
			cardX.set(node.item.id, x);
			const el = this.nodeEls.get(node.item.id);
			if (el) el.style.setProperty("--tl-x", `${String(Math.round(x))}px`); // 卡片左缘＝轨道 X ＋ 本行横偏移＝子事件圆点端正挂在轨道上
			for (const c of node.children) if (geo.has(c.item.id)) placeX(c, node.item.id);
		};
		for (const r of roots) placeX(r, null);
		let maxX = TL_AXIS_X;
		for (const x of cardX.values()) if (x > maxX) maxX = x;
		for (const s of slots) {
			const laneX = lanes.get(s.node.item.id) ?? (TL_AXIS_X + step);
			const parentX = cardX.get(s.node.item.id) ?? TL_AXIS_X; // 出针起点＝父卡片当前真实左缘（已含它自己的横偏移）
			if (laneX > maxX) maxX = laneX;
			this.drawTlRail(list, s.node, parentX, laneX, s.top, s.bottom);
			// v0.4.21+ 用户要求＝「拖动子事件时，父事件到子事件的时间线要水平连接到子事件上：原来的竖线保留，水平线从竖线连接到子事件」。
			// 子事件带自己的 `- 横偏移：`＝卡片左缘不再落在轨道 X 上＝竖线补一条水平线接到那颗圆点（竖线与出针本身一律照旧）
			for (const c of s.node.children) {
				const g = geo.get(c.item.id);
				const cx = cardX.get(c.item.id);
				if (!g || cx == null) continue; // 未渲染的子行（被折叠/筛选剪掉）＝不画
				this.drawTlTie(list, s.node, laneX, cx, g.top + TL_DOT_CY);
			}
		}
		this.linkBoxes.clear();
		for (const n of this.flattenRendered(roots)) {
			const el = this.nodeEls.get(n.item.id);
			const x = cardX.get(n.item.id);
			if (!el || x == null) continue;
			this.linkBoxes.set(n.item.id, { id: n.item.id, x, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight });
		}
		return maxX;
	}

	/** 轮廓树里**已渲染**（在 nodeEls 里有行元素＝未被折叠/筛选剪掉）的全部节点，先序展平＝本次画面上看得见的那批条目 */
	private flattenRendered(roots: TlNode[]): TlNode[] {
		const out: TlNode[] = [];
		const walk = (n: TlNode): void => {
			if (!this.nodeEls.has(n.item.id)) return;
			out.push(n);
			for (const c of n.children) walk(c);
		};
		for (const r of roots) walk(r);
		return out;
	}

	/** 画一条子时间线轨道：盒子左上角＝父圆点圆心，宽＝到子轨道的水平距离＋1（2px 右描边的**中心线**正好落在轨道 X＝子卡片左缘/子圆点上），高＝父圆点到最后一个子圆点。
	 *  形状＝`border-top`＋`border-right`＋小圆角（`styles.css` `.aw-tl-rail`）＝「先水平出针、再小圆角向下弯」；`z-index:-1` 沉到卡片之下＝穿过别人卡片的部分被盖住（用户既有口径＝卡片在时间线上面），通道里的段落可见 */
	private drawTlRail(list: HTMLElement, node: TlNode, fromX: number, laneX: number, top: number, bottom: number): void {
		const rail = list.createDiv({ cls: `aw-tl-rail lv-${String(Math.min(node.item.level, 5))}` });
		rail.style.left = `${String(Math.round(fromX))}px`;
		rail.style.top = `${String(Math.round(top))}px`;
		rail.style.width = `${String(Math.max(16, Math.round(laneX - fromX) + 1))}px`;
		rail.style.height = `${String(Math.max(1, Math.round(bottom - top)))}px`;
	}

	/** 补一段「轨道竖线 → 被横偏移摆开的子事件」的**水平连接线**（v0.4.21+ 用户要求＝「原来的竖线保留，水平线从竖线连接到子事件」）：
	 *  只在**子卡片左缘 ≠ 轨道 X** 时画（＝该子事件自己存了 `- 横偏移：`）。2px 横线的**中心线**正好落在该子事件圆点的圆心上（与轨道/主轴同一「描边中心线＝列 X」口径）；
	 *  线段两端各让开 1px＝不与轨道那条 2px 描边、也不与卡片 outline 重叠（两段 `opacity:.7` 叠在一起会在接口处显出一块深色＝接缝脏）；
	 *  颜色随**父事件**那条轨道（同一个 lv-N 类＝一整支子时间线一种颜色，读起来是「这条轨道伸到这张卡片上」而不是另一条线）；`z-index:-1`＋`pointer-events:none`＝同轨道一起沉在卡片之下、不吃指针 */
	private drawTlTie(list: HTMLElement, parent: TlNode, laneX: number, cardX: number, dotCy: number): void {
		const tie = tlRailTieGeom(laneX, cardX); // 口径与取整全在纯函数里（含「两端各让 1px 不留接缝深色」）
		if (!tie) return; // 卡片正挂在轨道上＝不需要连接段
		const el = list.createDiv({ cls: `aw-tl-rail-tie lv-${String(Math.min(parent.item.level, 5))}` });
		el.style.left = `${String(tie.left)}px`;
		el.style.top = `${String(Math.round(dotCy) - 1)}px`; // 2px 粗线的中心线＝该子事件圆点圆心
		el.style.width = `${String(tie.width)}px`;
	}

	/** 切换某条目的折叠状态（圆点点击；仅对有子事件的条目生效） */
	private toggleCollapse(id: string): void {
		if (this.collapsedIds.has(id)) this.collapsedIds.delete(id);
		else this.collapsedIds.add(id);
	}

	// ---------- v0.4.21+ 关联连线（《时间线.md》`- 关联：目标事件（说明）`）：折叠归并绘制＋四边中点引出点＋橡皮筋新建关联 ----------

	/** TlNode 轮廓树 → 连线投影要的最小结构（`{id, children}`＝`timeline_links` 纯函数的入参口径；每次渲染现建，条目量级很小） */
	private tlLinkTrees(roots: TlNode[]): TlLinkNode[] {
		const walk = (n: TlNode): TlLinkNode => ({ id: n.item.id, children: n.children.map(walk) });
		return roots.map(walk);
	}

	/** 画本次视图的全部**关联连接线**（v0.4.21+ 用户口径＝「给关联事件绘制连接线，不是另起一个连线属性」＝`- 关联：` 就是连线的事实源；**必须排在 `layoutTlLanes` 之后**＝端点取刚实测的卡片矩形 `linkBoxes`）：
	 *  ① 原始连线＝轮廓树里**全部**条目（含折叠隐藏的子事件）的关联项（`tlRelatedItems`＝`related`＋`relatedNotes`），目标按**事件名**查 `linkIndex`
	 *     （查不到＝那是个面板里不存在的事件名/不在当前泳道＝chip 照旧置灰、这条线不画）；
	 *  ② `projectTlLinks` 做折叠归并：子事件指向外部的线**改由最靠上的可见祖先绘出**、结构上的祖孙之间不画（层级已有子时间线轨道）、
	 *     归并后塌成同一个点（＝父子/同一折叠子树内部）不画、同一对可见端点的多条线合成一条（说明并列）；
	 *  ③ 走线复用场景面板同一份 `relEdgePathD`（几何就近选边的直角折线，**边侧不落盘**）、标签走 `polylineMidpoint` 挂折线中点；
	 *  ④ 线本身 `pointer-events:none` 且 `z-index:-1` 沉在卡片下层（同 `.aw-tl-rail`＝不抢拖卡片/平移视野）；DOM 标签 chip 可点＝弹「改关联说明／删除关联」菜单；
	 *     同时记下每条线的折线顶点（`linkHitEdges`）＝**单击线上任意一处**弹该边的菜单、**双击**直接弹「关联说明」输入框（几何命中，见 `tlEdgeAt`）；
	 *     标签必须是 DOM 而非 svg text＝`setTooltip` 只吃 HTMLElement。 */
	private drawTlLinks(list: HTMLElement, roots: TlNode[], contentW: number): void {
		this.linkSvg = null;
		this.linkChipLayer = null;
		this.linkTrees = this.tlLinkTrees(roots); // 无条件建＝`createLink` 的「祖孙不给连线」判定与投影共用同一份结构（哪怕本次一条连线都没有）
		this.linkSources.clear();
		this.linkHitEdges = [];
		const raw: TlRawLink[] = [];
		const collect = (n: TlNode): void => {
			const links = tlRelatedItems(n.item.related, n.item.relatedNotes); // v0.4.21+ 用户口径＝**关联即连线**：`- 关联：` 里能解析到事件名的项就地绘制连接线，不另设字段
			if (links.length) {
				for (let i = 0; i < links.length; i++) {
					const to = this.linkIndex.get(links[i].to.trim().toLowerCase());
					if (!to || to === n.item.id) continue; // 目标名解析不到（事件被删/不在当前泳道）或自连＝不画
					raw.push({ fromId: n.item.id, toId: to, note: links[i].note });
					const key = tlLinkKey(n.item.id, to); // 写回查表＝「这条可见线归并了哪几条原始连线（哪个条目的第几条）」
					const arr = this.linkSources.get(key) ?? [];
					arr.push({ rowId: n.item.id, linkIdx: i });
					this.linkSources.set(key, arr);
				}
			}
			for (const c of n.children) collect(c);
		};
		for (const r of roots) collect(r);
		// 层与 svg/标签层**无条件建**＝一条连线都没有时也要有橡皮筋的宿主（否则「第一次连线」无处可画）
		const w = Math.max(1, Math.round(contentW));
		const h = Math.max(1, list.offsetHeight);
		const layer = list.createDiv({ cls: "aw-tl-link-layer" }); // 沉在下层、不吃指针（拖卡片/平移视野完全不受影响）
		layer.style.width = `${String(w)}px`;
		layer.style.height = `${String(h)}px`;
		const svg = layer.createSvg("svg", { cls: "aw-tl-link-svg" });
		svg.setAttribute("width", String(w));
		svg.setAttribute("height", String(h));
		this.linkSvg = svg;
		const chips = list.createDiv({ cls: "aw-tl-link-chips" }); // 标签层：盖在卡片之上、只有 chip 自己吃指针
		chips.style.width = `${String(w)}px`;
		chips.style.height = `${String(h)}px`;
		this.linkChipLayer = chips;
		list.addEventListener("click", (ev: MouseEvent) => this.onTlEdgeClick(ev)); // 「单击关联线上任意一处＝弹该边的菜单」
		list.addEventListener("dblclick", (ev: MouseEvent) => this.onTlEdgeDblClick(ev)); // 「双击关联线上任意一处＝直接改说明」；两者都按几何判定（见 `tlEdgeAt`＝线本身照旧完全不吃指针）
		this.hideTlEdgeMenu(); // 本次重绘＝上一个菜单（若还开着）随旧 DOM 一起作废
		if (!raw.length) return;
		const edges = projectTlLinks(this.linkTrees, raw, this.collapsedIds);
		for (const e of edges) {
			const a = this.linkBoxes.get(e.fromId);
			const b = this.linkBoxes.get(e.toId);
			if (!a || !b) continue; // 端点行没被渲染（筛选/折叠边界外）＝不画
			const d = relEdgePathD(a, b);
			if (!d) continue;
			svg.createSvg("path", { cls: "aw-tl-link-edge", attr: { d } });
			// 记下这条线的顶点＝面板侧「**单击/双击线上任意一处**＝改关联」的命中判定用（见 `tlEdgeAt`）
			this.linkHitEdges.push({ edge: e, pts: tlPolylinePoints(d) });
			const note = e.notes.join("、");
			const chip = chips.createDiv({ cls: `aw-tl-link-chip${note ? "" : " is-tl-link-blank"}`, text: note || "·" });
			const mid = polylineMidpoint(d); // 折线按总段长取半＝与场景面板同一口径
			if (mid) {
				chip.style.left = `${String(Math.round(mid.x))}px`;
				chip.style.top = `${String(Math.round(mid.y))}px`;
			}
			setTooltip(chip, this.linkTip(e));
			chip.addEventListener("click", (ev: MouseEvent) => { ev.stopPropagation(); this.onLinkClick(ev, e, 0); }); // 标签＝菜单尖对准指针；线上的点击见 `onTlEdgeClick`（要让开指针）
			chip.addEventListener("dblclick", (ev: MouseEvent) => ev.stopPropagation()); // 标签上的双击不弹编辑弹窗
		}
	}

	/** 条目的关联项列表（`related`＋按名保存的 `relatedNotes` → `{to,note}[]`）＝连线与写回的统一口径 */
	private relItemsOf(row: TlRow): TlLink[] {
		return tlRelatedItems(row.related, row.relatedNotes);
	}

	/** 连线标签的悬停说明：两端事件名＋关联说明＋（折叠归并时）它代表几条关联 */
	private linkTip(e: TlLinkEdge): string {
		const name = (id: string): string => {
			const r = this.rowById.get(id);
			return r ? tlRowName(r) || timelineTimeText(r) : "?";
		};
		const merged = e.count > 1 ? `｜折叠归并了 ${String(e.count)} 条关联` : "";
		const notes = e.notes.length ? `（说明：${e.notes.join("、")}）` : "（无说明）";
		return `关联：${name(e.fromId)} ↔ ${name(e.toId)}${notes}${merged}｜单击这条线＝弹菜单，双击＝直接改说明`;
	}

	/** 连线标签点击菜单＝关联连线的编辑入口（卡片上的关联 chip 只管跳转，说明在这里改）。
	 *  折叠归并后一条可见线可能代表多条关联（不同条目各写一条）＝逐条列出「改说明／删除」，写回精确到「哪个条目的第几条」。
	 *  `off`＝菜单相对指针的偏移（**从线上点出来的菜单必须让开指针**＝否则它正压在光标下，双击的第二下会点在菜单项上，
	 *  而不是收起菜单交给「双击＝直接改说明」；标签那颗沿用原口径＝菜单尖对准指针＝传 0） */
	private openLinkMenu(ev: MouseEvent, edge: TlLinkEdge, off: number): void {
		const srcs = this.linkSources.get(tlLinkKey(edge.fromId, edge.toId)) ?? [];
		const items = srcs
			.map((s) => ({ row: this.rowById.get(s.rowId), idx: s.linkIdx }))
			.filter((x): x is { row: TlRow; idx: number } => {
				const r = x.row;
				return !!r && x.idx < this.relItemsOf(r).length;
			});
		if (!items.length) { new Notice("这条关联已不可写回（原文可能已变化），请点「刷新」后再操作"); return; }
		this.hideTlEdgeMenu(); // **任何时候最多只有一层菜单**＝先把上一个彻底收掉（含它那条「点外面即收起」监听）
		const menu = new Menu();
		// 强制走 Obsidian 的 DOM 菜单（不用系统原生菜单）：原生菜单由系统弹，`Menu.hide()` 够不着它＝
		// 「再点一次＝先收旧的」这套生命周期全部失效＝连点连线标签会叠出好几层菜单（用户实测报的坑）
		menu.setUseNativeMenu(false);
		for (const it of items) {
			const link = this.relItemsOf(it.row)[it.idx];
			if (!link) continue;
			const note = link.note?.trim() ?? "";
			const owner = items.length > 1 ? `（来自「${tlRowName(it.row) || timelineTimeText(it.row)}」）` : "";
			const tag = `${note ? `「${note}」` : "（无说明）"}${owner}`;
			menu.addItem((mi) => mi.setTitle(`改关联说明 ${tag}`).setIcon("pencil").onClick(() => void this.editLinkNote(it.row, it.idx)));
			menu.addItem((mi) => mi.setTitle(`删除关联 ${tag}`).setIcon("trash").onClick(() => void this.deleteLink(it.row, it.idx)));
		}
		menu.onHide(() => {
			// Obsidian 任何路径收起（点菜单项／Esc／点外面）＝我们的引用与监听一起归零＝不会对已拆的菜单再 hide，也不留野监听
			if (this.tlEdgeMenu !== menu) return; // 已被更新的菜单接手＝不动状态（否则会摘掉新菜单那条监听）
			this.tlEdgeMenu = null;
			this.tlEdgeMenuEl = null;
			this.disarmEdgeMenuDismiss();
		});
		const doc = this.bodyEl.doc; // 面板所在文档（面板在独立窗口里时＝那个窗口的 document）
		const before = Array.from(doc.body.querySelectorAll(".menu"));
		menu.showAtPosition({ x: ev.x + off, y: ev.y + off }, doc); // 明确投给面板所在文档＝不会投到别的窗口去
		this.tlEdgeMenu = menu;
		// 记下本次挂上去的那颗 `.menu`（前后差集＝不认错别的菜单）＝`hide()` 拆不干净时硬摘用
		this.tlEdgeMenuEl = Array.from(doc.body.querySelectorAll(".menu")).find((el) => !before.includes(el)) ?? null;
		this.armEdgeMenuDismiss();
	}

	/** 「点菜单外面即收起」＝我们在**面板所在文档**上自己补一道（capture 阶段 `pointerdown`＝比 click 早，
	 *  所以「再点一次连线/标签」一定是先收旧的再弹新的＝结构上不可能叠层）。
	 *  为什么不只靠 Obsidian 自带的收起：它把监听注册在 `activeWindow` 上（面板在独立窗口/焦点在别的窗时收不到本窗的按下）
	 *  且原生菜单路径下压根不注册＝实测「鼠标移动/点别处都不收、再点一次又冒出一个」 */
	private armEdgeMenuDismiss(): void {
		this.disarmEdgeMenuDismiss();
		const doc = this.bodyEl.doc;
		const onDown = (ev: UIEvent): void => { // UIEvent＝Obsidian 给事件补的 `targetNode`（跨窗口安全＝`instanceOf` 判定）
			const t = ev.targetNode;
			const el = t ? (t.instanceOf(HTMLElement) ? t : t.parentElement) : null;
			if (el && el.closest(".menu")) return; // 点在菜单内部＝让菜单项自己的 click 走完（这里收了就点不到项了）
			this.hideTlEdgeMenu();
		};
		doc.addEventListener("pointerdown", onDown, true);
		this.tlEdgeMenuOff = () => doc.removeEventListener("pointerdown", onDown, true);
	}

	/** 摘掉那条「点外面即收起」监听（幂等） */
	private disarmEdgeMenuDismiss(): void {
		if (!this.tlEdgeMenuOff) return;
		this.tlEdgeMenuOff();
		this.tlEdgeMenuOff = null;
	}

	/** 收起连线/标签弹出的菜单＝三层兜底：摘监听 → `Menu.hide()` → 还挂在页面上就硬摘 DOM
	 *  （用户报的「叠出好几个菜单」＝菜单收不掉，宁可硬摘也不能留残影） */
	private hideTlEdgeMenu(): void {
		this.disarmEdgeMenuDismiss(); // 先摘监听＝自己收自己不会递归
		const menu = this.tlEdgeMenu;
		const el = this.tlEdgeMenuEl;
		this.tlEdgeMenu = null;
		this.tlEdgeMenuEl = null;
		if (!menu) return;
		menu.hide();
		if (el && el.isConnected) el.detach(); // `hide()` 没拆干净（实测的叠层残影）＝硬摘
	}

	/** 双击**线本身**（折线任意一段，几何命中＝见 `onTlEdgeDblClick`）＝直接弹「关联说明」输入框
	 *  （v0.4.21+ 用户要求＝「在关联线上双击关联线的任何一处都能弹出修改关联说明框」＝不必再瞄准折线中点那颗小标签）。
	 *  折叠归并后一条可见线可能代表多条关联（不同条目各写一条）＝这时没法只改一条，退化成弹标签菜单逐条列出 */
	private editRelFromEdge(ev: MouseEvent, edge: TlLinkEdge): void {
		const srcs = this.linkSources.get(tlLinkKey(edge.fromId, edge.toId)) ?? [];
		const one = srcs.length === 1 ? this.rowById.get(srcs[0].rowId) : undefined;
		if (!one || srcs[0].linkIdx >= this.relItemsOf(one).length) { this.openLinkMenu(ev, edge, TL_EDGE_MENU_OFF_PX); return; }
		void this.editLinkNote(one, srcs[0].linkIdx);
	}

	/** 命中 `TL_LINK_HIT_PX` 容差内最近的那条连线（**几何**判定＝`linkHitEdges`＋`tlPolylineDistance`）。
	 *  为什么不给线加可点的描边：可见线那层 `pointer-events:none`＋`z-index:-1`（既有口径＝线绝不吃指针＝拖卡片/平移视野/原生滚动一律不受影响），
	 *  实测这种层里的 path 连 `elementFromPoint` 都轮不到（负 z-index 输给容器背景）。
	 *  卡片（＝编辑事件）、连线标签、引出点上的点击/双击各有自己的手势＝这里一概不抢 */
	private tlEdgeAt(ev: MouseEvent): TlLinkEdge | null {
		if (this.tlDrag || this.tlLinkDrag || !this.linkHitEdges.length) return null;
		const t = ev.target as HTMLElement | null;
		if (t && typeof t.closest === "function" && t.closest(".aw-tl-item, .aw-tl-link-chip, .aw-tl-anchor")) return null;
		const p = this.linkPoint(ev.clientX, ev.clientY);
		let best: TlLinkEdge | null = null;
		let bestD = TL_LINK_HIT_PX;
		for (const h of this.linkHitEdges) {
			const dist = tlPolylineDistance(h.pts, p);
			if (dist <= bestD) {
				bestD = dist;
				best = h.edge;
			}
		}
		return best;
	}

	/** **单击关联线上任意一处**＝弹「改关联说明／删除关联」菜单（v0.4.21+ 用户要求＝不必再瞄准折线中点那颗小标签）。
	 *  与点标签走同一条口径（`onLinkClick`），差别只是菜单要让开指针（`TL_EDGE_MENU_OFF_PX`）＝不让菜单尖压在光标下 */
	private onTlEdgeClick(ev: MouseEvent): void {
		if (ev.button !== 0) return; // 左键专用＝中键/右键一概不动
		const edge = this.tlEdgeAt(ev);
		if (!edge) return;
		this.onLinkClick(ev, edge, TL_EDGE_MENU_OFF_PX);
	}

	/** 一条关联线（线上任意一处）或它的中点标签被**单击**＝弹该边的菜单。
	 *  紧跟着的第二次快速点击（同一处附近）＝判定为「这是双击的第二下」＝把刚弹出的菜单收掉且不再弹新的，
	 *  让位给 `onTlEdgeDblClick`（直接改说明）＝不会出现「菜单＋输入框」同屏或两层菜单叠着 */
	private onLinkClick(ev: MouseEvent, edge: TlLinkEdge, off: number): void {
		const last = this.tlEdgeClick;
		const now = { ms: Date.now(), x: ev.clientX, y: ev.clientY };
		const rapid = tlIsRepeatClick(last, now, TL_EDGE_REPEAT_MS, TL_EDGE_REPEAT_PX);
		this.tlEdgeClick = now;
		if (rapid) { this.hideTlEdgeMenu(); return; }
		ev.preventDefault(); // 只吞默认行为（选中/拖拽起点），不 stopPropagation＝画布平移那套按下逻辑照旧
		this.openLinkMenu(ev, edge, off);
	}

	/** 双击**关联线上任意一处**＝直接弹「关联说明」输入框（v0.4.21+ 用户要求＝「在关联线上双击关联线的任何一处都能弹出修改关联说明框」）。
	 *  紧随单击弹出的那个菜单＝这次不算菜单的第二次操作，先 `hide()` 掉它（第二次按下通常已让它自己收起＝`hide()` 兜底幂等） */
	private onTlEdgeDblClick(ev: MouseEvent): void {
		const edge = this.tlEdgeAt(ev);
		if (!edge) return;
		ev.preventDefault();
		this.tlEdgeClick = null; // 这一对点击已经用掉＝下一次按下重新计数
		this.hideTlEdgeMenu();
		this.editRelFromEdge(ev, edge);
	}

	/** 改一条关联的说明（留空＝删掉说明、只留连线）：复用共用 `TextInputModal`（空串也照样提交＝留空合法） */
	private async editLinkNote(row: TlRow, idx: number): Promise<void> {
		const link = this.relItemsOf(row)[idx];
		if (!link) return;
		const from = tlRowName(row) || timelineTimeText(row);
		const cur = link.note ?? "";
		new TextInputModal(
			this.app,
			`关联说明：${from} → ${link.to}`,
			"这两个事件是什么关系（可留空＝只连线）",
			(value) => {
				if (value === cur.trim()) { new Notice("说明没有变化"); return; }
				const next = this.relItemsOf(row).map((l, i) => (i === idx ? (value ? { to: l.to, note: value } : { to: l.to }) : { ...l }));
				void this.writeRelated(row, next, value ? "已更新关联说明" : "已清空关联说明");
			},
			undefined,
			"说明写在该条目的 `- 关联：目标事件（说明）` 行里，提示词【时间线】块同样看得见（括号/顿号会被规范成「·」）。",
			cur,
		).open();
	}

	/** 删掉一条关联＝连线一起消失（最后一项时由 `rewriteTimelineRelated` 连字段行一并删掉） */
	private async deleteLink(row: TlRow, idx: number): Promise<void> {
		const next = this.relItemsOf(row).filter((_, i) => i !== idx).map((l) => ({ ...l }));
		await this.writeRelated(row, next, "已删除这条关联");
	}

	/** 新建关联（橡皮筋落到另一张卡片）＝写进起点条目的 `- 关联：`＝面板随即给这两个事件绘出连接线。
	 *  先挡掉无效组合，再弹说明输入（留空合法），确认后写回 */
	private async createLink(from: TlRow, to: TlRow): Promise<void> {
		const toName = tlRowName(to);
		if (!toName) { new Notice("目标事件没有事件名，无法连线（先给它起个名字）"); return; }
		if ((this.linkIndex.get(toName.toLowerCase()) ?? "") !== to.id) { new Notice(`事件名「${toName}」在当前视图里有重名，关联按名索引会指错，请先消除重名`); return; }
		if (tlIsAncestorPair(this.linkTrees, from.id, to.id)) { new Notice("这两个事件之间已有子时间线（父子关系），不需要再连线"); return; }
		const fromName = tlRowName(from);
		const dup = this.relItemsOf(from).some((l) => l.to.trim().toLowerCase() === toName.toLowerCase()) ||
			(!!fromName && this.relItemsOf(to).some((l) => l.to.trim().toLowerCase() === fromName.toLowerCase()));
		if (dup) { new Notice(`「${fromName || timelineTimeText(from)}」与「${toName}」已互相关联`); return; }
		const items = this.relItemsOf(from);
		items.push({ to: toName });
		const label = `${tlRowName(from) || timelineTimeText(from)} → ${toName}`;
		new TextInputModal(
			this.app,
			`关联说明：${label}`,
			"这两个事件是什么关系（可留空＝只连线）",
			(value) => {
				if (value) items[items.length - 1] = { to: toName, note: value };
				void this.writeRelated(from, items, `已关联：${label}`);
			},
			() => new Notice("已取消，未写入关联"),
			"留空＝只画一条不带说明的线；取消＝不写入。",
		).open();
	}

	/** 关联写回（新建连线／改说明／删关联共用）：条目里**全部**关联写法（含旧 `- 连线：` 行）按 `expectOld`＝面板快照值校验后归一为一行 `- 关联：`，
	 *  原文已变 → null＝提示刷新；成功压撤销栈（与「移动事件」同一栈，「↶ 撤销」与 Ctrl/Cmd+Z 可撤回） */
	private async writeRelated(row: TlRow, next: TlLink[], okMsg: string): Promise<void> {
		if (!row.srcHeading || row.srcOrdinal == null) { new Notice("写回失败：该条目缺少来源定位信息，请点「刷新」后重试"); return; }
		const head = row.srcHeading;
		const ord = row.srcOrdinal;
		const expect = this.relItemsOf(row);
		await this.mutateCanvas(okMsg, row.sourcePath, (text) => rewriteTimelineRelated(text, head, ord, expect.length ? expect : null, next), okMsg);
	}

	/** 画布字段写回通道（横偏移／连线共用）：与 `mutate` 同一套「adapter 读 → 纯函数改写 → 写回 → 重渲染」，
	 *  多出来的一步＝把改写前/后整份文本压进 `tlUndo`（＝头部「↶ 撤销」与 Ctrl/Cmd+Z 也能撤回卡片位置与连线；点「刷新」仍清空）。
	 *  `requireChange`＝改写前后一样时中止＝拖回原位（横偏移没变）不空跑一次 IO */
	private async mutateCanvas(okMsg: string, docPath: string, fn: (text: string) => string | null, label: string): Promise<void> {
		if (this.busy) { new Notice("正在刷新时间线，请稍候再试"); return; }
		this.busy = true;
		let res: { before: string; after: string } | null;
		try {
			res = await this.readModifyWrite(docPath, fn, true);
		} finally {
			this.busy = false;
		}
		if (!res) return;
		this.pushTlUndo(docPath, res.before, res.after, label);
		new Notice(okMsg);
		void this.refresh();
	}

	/** 读→改→写的底层通道（`mutate`／`mutateCanvas` 共用）：adapter 读目标《时间线.md》（不存在按空文档处理＝写入即自动创建）
	 *  → fn 生成新文本（null＝定位失败/原文已变＝提示刷新）→ adapter 写回。成功返回改写前/后整份文本（供撤销栈），失败返回 null（已弹提示） */
	private async readModifyWrite(docPath: string, fn: (text: string) => string | null, requireChange: boolean): Promise<{ before: string; after: string } | null> {
		let before = "";
		try {
			if (await this.app.vault.adapter.exists(docPath)) before = await this.app.vault.adapter.read(docPath);
		} catch (e) {
			new Notice(`读取《时间线.md》失败：${e instanceof Error ? e.message : String(e)}`);
			return null;
		}
		let made: string | null;
		try {
			made = fn(before); // 纯函数侧抛异常＝同样按「写回失败」报出，不留未处理的 promise rejection
		} catch (e) {
			new Notice(`写回失败：${e instanceof Error ? e.message : String(e)}`);
			return null;
		}
		if (made === null) { new Notice("写回失败：源文档自面板加载后可能已变化，请点「刷新」后重试"); return null; }
		if (requireChange && made === before) { new Notice("没有变化"); return null; }
		const after = made;
		try {
			await this.app.vault.adapter.write(docPath, after);
		} catch (e) {
			new Notice(`写入《时间线.md》失败：${e instanceof Error ? e.message : String(e)}`);
			return null;
		}
		return { before, after };
	}

	/** 撤销栈压栈（移动事件／画布字段共用）＋上限裁剪＋按钮态同步 */
	private pushTlUndo(path: string, before: string, after: string, label: string): void {
		this.tlUndo.push({ path, before, after, label });
		if (this.tlUndo.length > TimelineView.TL_UNDO_LIMIT) this.tlUndo.shift();
		this.syncTlUndoBtn();
	}

	/** 卡片四边中点＝引出点（v0.4.21+ 用户要求＝「卡片四边各一个引出点，从引出点拖到另一事件即连线」＝这次拖动写的是**关联**＝`- 关联：目标事件（说明）`）。
	 *  这里只建**抓取起点**（四个小圆点、hover 显现，见 `styles.css` `.aw-tl-anchor`）；连线的**端点边侧不落盘**＝
	 *  绘制时由 `relEdgePathD` 按几何就近选边（同场景面板口径）＝手动摆位之后走线仍自动贴合 */
	private attachTlAnchors(item: HTMLElement, row: TlRow): void {
		for (const side of ["left", "right", "top", "bottom"] as const) {
			const dot = item.createDiv({ cls: `aw-tl-anchor aw-tl-anchor-${side}` });
			setTooltip(dot, "按住拖到另一张卡片＝给这两个事件加关联（画连接线）");
			dot.addEventListener("pointerdown", (ev: PointerEvent) => {
				if (ev.button !== 0) return; // 右键＝仍交回条目节点菜单
				ev.stopPropagation(); // 这次起手专用于连线＝不进「改时间点」拖动、也不被画布平移抢走
				ev.preventDefault();
				this.beginTlLink(row, side);
			});
			dot.addEventListener("dblclick", (ev: MouseEvent) => ev.stopPropagation()); // 引出点上的双击不弹编辑弹窗
		}
	}

	/** 起手一条连线（从某个引出点）：建橡皮筋 `<path>`，document 级 move/up/cancel 接管（与拖动改时同一监听口径，跨卡片不丢事件） */
	private beginTlLink(row: TlRow, side: TlAnchor["side"]): void {
		const svg = this.linkSvg;
		const box = this.linkBoxes.get(row.id);
		if (!svg || !box) { new Notice("连线层尚未就绪，请先点「刷新」"); return; }
		this.clearTlLinkDrag(); // 上一根还没收尾（异常路径）＝先拆干净，绝不让两根橡皮筋并存
		const temp = svg.createSvg("path", { cls: "aw-tl-link-temp" });
		this.tlLinkDrag = { row, box, side, temp, targetId: null };
		this.nodeEls.get(row.id)?.addClass("is-tl-link-source");
		this.containerEl.doc.addEventListener("pointermove", this.onTlLinkMove);
		this.containerEl.doc.addEventListener("pointerup", this.endTlLink);
		this.containerEl.doc.addEventListener("pointercancel", this.endTlLink);
	}

	/** 屏幕坐标 → list 内布局坐标（`list.getBoundingClientRect()` 已含画布 transform＝除以 zoom 即布局 px；
	 *  比 `viewPointToContent` 更直接＝不必知道 sizer/zoomEl 的偏移） */
	private linkPoint(cx: number, cy: number): { x: number; y: number } {
		const listEl = this.linkChipLayer?.parentElement;
		const z = this.canvas.zoom > 0 ? this.canvas.zoom : 1;
		if (!listEl) return { x: 0, y: 0 };
		const r = listEl.getBoundingClientRect();
		return { x: (cx - r.left) / z, y: (cy - r.top) / z };
	}

	/** 橡皮筋跟随：吸附到最近的目标卡片引出点（≤`TL_LINK_SNAP_PX`）＝直接用最终走线 `relEdgePathD`（所见即所得）；
	 *  没吸到＝退化成一条从起手引出点到光标的直线段（预览用，不预判最终形状）。同时给目标卡片描边高亮 */
	private onTlLinkMove = (ev: PointerEvent): void => {
		const d = this.tlLinkDrag;
		if (!d) return;
		ev.preventDefault();
		const pt = this.linkPoint(ev.clientX, ev.clientY);
		// 吸附候选＝排除自己与**结构上的祖孙**（它们之间本来就不给连线＝`createLink` 会拒，这里干脆不吸附＝橡皮筋不会误停在不能连的卡片上）
		const boxes = [...this.linkBoxes.values()].filter((b) => !tlIsAncestorPair(this.linkTrees, d.row.id, b.id));
		const hit = nearestTlAnchor(pt, boxes, d.row.id, TL_LINK_SNAP_PX);
		if (d.targetId && d.targetId !== (hit?.id ?? "")) this.markLinkTarget(d.targetId, false);
		const anchor = tlAnchorOf(d.box, d.side);
		if (hit) {
			const to = this.linkBoxes.get(hit.id);
			d.temp.setAttribute("d", to ? relEdgePathD(d.box, to) : `M ${String(anchor.x)} ${String(anchor.y)} L ${String(Math.round(pt.x))} ${String(Math.round(pt.y))}`);
		} else {
			d.temp.setAttribute("d", `M ${String(Math.round(anchor.x))} ${String(Math.round(anchor.y))} L ${String(Math.round(pt.x))} ${String(Math.round(pt.y))}`);
		}
		d.targetId = hit?.id ?? null;
		if (hit) this.markLinkTarget(hit.id, true);
	};

	/** 目标卡片高亮开关（`is-tl-link-target`＝可松手落点；起手卡片另挂 `is-tl-link-source`） */
	private markLinkTarget(id: string, on: boolean): void {
		const el = this.nodeEls.get(id);
		if (!el) return;
		if (on) el.addClass("is-tl-link-target");
		else el.removeClass("is-tl-link-target");
	}

	/** 拆掉橡皮筋：摘 document 监听＋删临时 path＋去高亮。⚠ 手势标志一律在此归零（滞留＝之后每次按下都被当成「在连线」，与 v0.4.11+ 拖动标志滞留同类坑） */
	private clearTlLinkDrag(): void {
		this.containerEl.doc.removeEventListener("pointermove", this.onTlLinkMove);
		this.containerEl.doc.removeEventListener("pointerup", this.endTlLink);
		this.containerEl.doc.removeEventListener("pointercancel", this.endTlLink);
		const d = this.tlLinkDrag;
		this.tlLinkDrag = null;
		if (!d) return;
		d.temp.remove(); // 视图已重建＝节点早不在 DOM，remove() 对未连接节点是安全 no-op
		this.markLinkTarget(d.targetId ?? d.row.id, false);
		this.nodeEls.get(d.row.id)?.removeClass("is-tl-link-source");
	}

	/** 松手收尾：有吸附到的目标卡片＝进入「连线说明」弹窗（取消＝不写）；没吸到＝静默作废 */
	private endTlLink = (): void => {
		const d = this.tlLinkDrag;
		const targetId = d?.targetId ?? null;
		const from = d?.row ?? null;
		this.clearTlLinkDrag();
		if (!d || !from || !targetId) return;
		const to = this.rowById.get(targetId);
		if (!to) return;
		void this.createLink(from, to);
	};

	/** 时间比例间距：本条目时刻与上一条已渲染条目之差 Δ，在**当前容器内、本条目之前**插入间隔元素，随后更新 tlPrevMs。Δ≤TL_SPACER_MAX_DAYS 天 → `.aw-tl-spacer` 纯留白定高块（按 TL_PX_PER_DAY px/天 换算，空白即「故事里流逝的时间」）；Δ＞上限 → `.aw-tl-skip` 定高时间跳跃标记块（居中「⋯ 约 N 年 ⋯」小字），防极端跨度的孤立点把画布拉到无法使用。v0.4.11+：间隔块**自身不再画任何层级导引线**——子时间线是 list 级绝对定位的连续轨道（`drawTlRail`），本来就一整条贯穿留白，不需要逐块接长。渲染行序列已按 (年,月,日) **全局**升序（v0.4.11+；timelinePointEpochMs 缺月日按年初/一号＝同序）→ 渲染顺序恒为时间非降序 → Δ≥0；同刻条目不插块自然堆叠；折叠隐藏的条目被跳过后，其前后可见行之间的间隔＝两者真实时差；筛选趟（tlSpacingOn=false）整体跳过保持紧凑布局 */
	private pushTlSpacer(parent: HTMLElement, row: TlRow): void {
		if (!this.tlSpacingOn) return; // 筛选模式紧凑堆叠
		const ms = timelinePointEpochMs(row);
		if (this.tlPrevMs !== null && ms > this.tlPrevMs) {
			const days = (ms - this.tlPrevMs) / TIMELINE_DAY_MS;
			if (days > TL_SPACER_MAX_DAYS) {
				const sk = parent.createDiv({ cls: "aw-tl-skip" }); // 轨道（绝对定位、通段）自 list 坐标系贯穿留白＝比例留白里子时间线不断线，块本身不再画层级导引
				sk.createSpan({ text: `⋯ 约 ${String(this.formatTlSpan(Math.round(days)))} ⋯`, cls: "aw-dim aw-tl-skiplbl" });
			} else {
				const px = Math.round(days * TL_PX_PER_DAY);
				if (px > 0) {
					const sp = parent.createDiv({ cls: "aw-tl-spacer" });
					sp.style.height = `${String(px)}px`; // 动态值（与 sizer 宽高同一模式）
				}
			}
		}
		this.tlPrevMs = ms;
	}

	/** 时间间隔天数人读化（跳跃标记与汇总行跨度共用）：＜90 天→「N 天」；不足一年→「N 个月」（避免出现「0 年 N 月」）；≥一年→「N 年 M 月」近似 */
	private formatTlSpan(days: number): string {
		if (days < 90) return `${String(days)} 天`;
		const y = Math.floor(days / 365);
		const m = Math.floor((days % 365) / 30);
		if (y === 0) return `${String(m)} 个月`;
		return m > 0 ? `${String(y)} 年 ${String(m)} 月` : `${String(y)} 年`;
	}

	/** 空态/引导文案：无可展示数据时返回文案，否则 null */
	private placeholderFor(snap: TlSnapshot): string | null {
		if (!snap.activeStory) {
			if (!snap.workDir) return "未设置工作目录：请先执行「选择工作目录」命令。";
			if (!snap.stories.length) return "该目录下还没有小说，可用「创建新小说」开始。";
			return "尚未选择当前小说：请执行「切换当前小说」命令（或在写字台里点小说）后返回。";
		}
		if (!snap.totalCount) {
			const where = snap.useVolumes
				? "书根 `<书名>/时间线.md`、卷目录 `<卷名>-时间线.md`、章节目录 `<编号>-<标题>-时间线.md`"
				: "书根 `<书名>/时间线.md` 或章节目录 `<编号>-<标题>-时间线.md`";
			return `还没有时间线：点头部「＋ 事件」新建，或在${where}手动记录——每条事件一个标题块，标题＝时间点 + 空格 + 事件名（如 \`## 120-06-15 黑市陷阱\`；只写时间点＝无名条目），可带 \`- 人物：A、B\` / \`- 完成：是\` / \`- 事件：…\` / \`- 详情：…\`（旧写法 \`- 描述：\` 也兼容） / \`- 影响：…\` / \`- 关联：标题A、标题B\` 字段行；标题深度即事件级别（\`#\`=一级、\`##\`=二级、\`###\`=三级，可更深＝更细的子事件），面板会把三层合并成一条按时间排序的时间轴并按级别嵌套展示。\n多条时间线：默认那份叫《时间线.md》，其它按《时间线-名字.md》命名（如《时间线-战斗线.md》），放在同一层容器里即自动并入面板、按泳道配色。`;
		}
		return null;
	}

	/** 渲染树挂时间轴的一个条目行（DOM＝list 下的兄弟行序列，父子关系由行深度类＋层级导引线表达，不建嵌套容器；**行序＝全局时间升序**，由 `renderTlTree` 统一给出）。
	 * 条目带 `lv-<级别>` 类（级别＝标题深度，≥5 归入 lv-5）——圆点大小/颜色与正文强调按级别区分；另带 `tl-d<深度>` 类（≥6 归入 6＝深度语义与旧口径的兜底）。**行横坐标不再由深度公式推导**：v0.4.11+ 由 `layoutTlLanes` 按实测布局给每行写内联 `--tl-x`＝它挂在哪个父事件的那条子时间线轨道的 X 上（根事件＝主轴 `TL_AXIS_X`；styles.css `.aw-tl-list.is-tl-tree .aw-tl-item{margin-left:calc(var(--tl-x,4px) - 14px)}`）＝圆点端正挂在轨道上；有子事件另挂 `.aw-tl-caret` 折叠标识（▾展开/▸折叠，点击切换、Tip 带子事件条数）。
	 * **详情内容（row.desc）＝唯一正文内容字段（v0.4.11+；用户要求＝不内联显示在卡片上，仅悬浮 Tip 展示）**：非空时用 setTooltip（aria-label 驱动 Obsidian 自绘 .tooltip，可 CSS 定制）给条目与圆点挂同一份 Tip（类 aw-tl-tip，CSS 里左对齐＋保留换行）——卡片上不再出现详情正文，圆点仅 5–12px、悬停稍有偏差落到条目上也能看到详情；无详情则不挂 Tip。圆点为真实元素 .aw-tl-dot、有子事件时可点击切换折叠状态（折叠隐藏＝全部结构后代，无论其时间排在何处）；**双击**条目在编辑器打开来源文档并定位到该时间点。**拖动更新时间点**（q==="" 时 attachTlDrag 挂载、鼠标左键沿轴上下拖）：该条目＋其全部**已渲染**后代行实时平移＋浮标提示目标时间，松手写回源《时间线.md》标题行。
	 * collapsedCount 非 null（仅非筛选趟、本条折叠且有后代时由 renderBody 给出）→ 行尾追加「（已折叠 N 条子事件）」。
	 * **编辑态元素**：条目行注册进 nodeEls（关联 chip 跳转闪烁定位 + 拖动收集后代行）；有事件名时渲染 `.aw-tl-name` 名称徽章、done 时渲染「✓ 已完成」徽章（`.aw-tl-done`）；有 `- 影响：` 时内联一行 `.aw-tl-impact`；`- 关联：` 每项渲染可点 chip（`.aw-tl-rel`，索引未命中加 `is-tl-dead` 置灰）。动作组 `.aw-tl-acts`（v0.4.7+：不再绝对定位右上角，改为**事件内容下方独占一行**——`.aw-tl-item` 内、`.aw-tl-evwrap` 之后，左缘随条目缩进；CSS 悬停显现＝＋子事件（级别＜6）/✎ 编辑/✓○ 完成切换/🗑 删除）；右键条目弹节点菜单。动作组 pointerdown 阻止冒泡以免进入拖动改时手势。
	 * 渲染顺序＝本行之前先经 pushTlSpacer 按与同层上一条**已渲染**条目的时间差插比例间隔块（间隔块与条目行同为 list 的后续兄弟＝不建嵌套容器） */
	private renderRow(parent: HTMLElement, node: TlNode, depth: number, q: string, collapsedCount: number | null): void {
		const row = node.item;
		const cappedDepth = Math.min(depth, 6); // 深度封顶 6（与 tl-d6 深度类同一口径）：卡片左缘列、导引线列数、圆点列都按它
		const hasKids = node.children.length > 0;
		this.pushTlSpacer(parent, row); // 时间比例间距（筛选趟/首条为 no-op）——子时间线由 list 级轨道元素贯穿留白，间隔块自身不再画导引
		const item = parent.createDiv({ cls: `aw-tl-item lv-${String(Math.min(row.level, 5))} tl-d${String(cappedDepth)}${row.done ? " is-tl-done-row" : ""} ${tlLaneStyle(this.laneNameIdx.get(row.lane) ?? row.laneIndex).cls}` }); // 级别类＝圆点样式；深度类＝语义/回落；done 行另挂 is-tl-done-row（条目名弱化样式用，替代 :has 选择器）；v0.4.7+ 泳道类＝该时间线配色（圆点/时间徽章着色）
		this.nodeEls.set(row.id, item); // 条目行索引（关联 chip 跳转后高亮闪烁定位；拖动时按结构子树收集后代行；轨道布局趟按它实测行块坐标）
		const dot = item.createSpan({ cls: "aw-tl-dot" }); // 节点圆点：落在本行深度列的圆心（与竖向层级通道同一坐标），有子事件时可点击切换折叠
		const toggleKids = () => {
			this.toggleCollapse(row.id);
			if (this.lastSnap) this.renderBody(this.lastSnap);
		};
		if (hasKids) {
			dot.addClass("has-kids");
			dot.addEventListener("click", toggleKids);
		}
		if (row.desc) {
			// 描述内容只经悬停 Tip 显示（不内联）：条目与圆点同挂一份——圆点仅 5–12px，悬停稍有偏差即落到条目上，两处一致保证看到的都是描述；无描述则不挂 Tip
			setTooltip(item, row.desc, { classes: ["aw-tl-tip"] });
			setTooltip(dot, row.desc, { classes: ["aw-tl-tip"] });
		}
		if (hasKids) {
			const caret = item.createSpan({ text: this.collapsedIds.has(row.id) ? "▸" : "▾", cls: "aw-tl-caret" }); // 可折叠标识：▾＝展开中 / ▸＝已折叠，排在时间徽章之前（圆点→caret→徽章）、点击与圆点同一切换
			setTooltip(caret, this.collapsedIds.has(row.id) ? `已折叠 ${String(this.descendantCount(node))} 条子事件，点击展开` : "有子事件，点击折叠");
			caret.addEventListener("click", (ev: MouseEvent) => { ev.stopPropagation(); toggleKids(); });
			caret.addEventListener("pointerdown", (ev: PointerEvent) => ev.stopPropagation()); // caret 不进入拖动改时手势
			caret.addEventListener("dblclick", (ev: MouseEvent) => ev.stopPropagation());
		}
		item.createSpan({ text: timelineTimeText(row), cls: "aw-tl-time" }); // 时间徽章紧跟圆点：负 margin 从内容缩进拉回圆点右后侧（几何见 styles.css .aw-tl-time），读作「该圆点＝此时间点」；前有 caret 时由兄弟选择器免掉拉回（.aw-tl-caret + .aw-tl-time）
		const rowName = tlRowName(row); // v0.4.7+ 无名条目把「事件」字段首行当事件名（文档标题仍无名、不改写）
		if (rowName) {
			const nameEl = item.createSpan({ text: rowName, cls: "aw-tl-name" }); // 事件名徽章（无名条目＝详情首行，悬停注明出处）
			if (!row.title) setTooltip(nameEl, "该事件没有事件名：以「事件」字段首行作为名称显示");
		}
		if (row.done) item.createSpan({ text: "✓ 已完成", cls: "aw-tl-done" });
		if (row.sourceLabel) {
			// v0.4.9+ 用户要求＝事件要看得到所在文档：默认泳道在标签后补出文档文件名（非默认泳道的标签里已带泳道名），悬停给出完整「层级词 · 书内路径」
			const docName = row.sourcePath.slice(row.sourcePath.lastIndexOf("/") + 1).replace(/\.md$/, "");
			const srcEl = item.createSpan({ text: row.lane === "默认" ? `${row.sourceLabel} · ${docName}` : row.sourceLabel, cls: "aw-dim aw-tl-src" });
			setTooltip(srcEl, this.locationOf(row.scope, row.sourcePath));
		}
		if (row.lane && row.lane !== "默认") { // v0.4.7+ 多时间线：非默认泳道挂彩色名称 chip（默认时间线不占位，配色已由圆点/徽章体现）
			const laneChip = item.createSpan({ text: row.lane, cls: "aw-tl-lane aw-tl-lane-tag" });
			const color = tlLaneStyle(this.laneNameIdx.get(row.lane) ?? row.laneIndex).color;
			laneChip.style.borderColor = color;
			laneChip.style.color = color;
			setTooltip(laneChip, `时间线「${row.lane}」· ${row.sourcePath}`);
		}
		const wrap = item.createDiv({ cls: "aw-tl-evwrap" });
		if (row.chars.length) {
			const chars = wrap.createDiv({ cls: "aw-tl-chars" });
			for (const c of row.chars) chars.createSpan({ text: c, cls: "aw-tl-char" });
		}
		// v0.4.11+ 用户要求：详情**不内联显示在卡片上**，只在悬浮 Tip 里展示（setTooltip 见下）；空卡片仍给一行提示，避免看上去像丢条目
		if (!row.desc && !row.chars.length && !rowName) wrap.createDiv({ text: "（未填写详情与人物）", cls: "aw-dim aw-st-hint" });
		if (row.impact) wrap.createDiv({ text: `影响：${row.impact}`, cls: "aw-tl-impact" });
		if (row.related?.length) {
			// 关联 chip：事件名命中索引 → 点击跳到该条目所在文档并闪烁高亮；未命中（无名/未找到）→ 置灰不可点
			const rels = wrap.createDiv({ cls: "aw-tl-rels" });
			rels.createSpan({ text: "关联", cls: "aw-dim aw-tl-rels-lbl" });
			// v0.4.21+：关联还是面板**连接线**的事实源（带说明的项在连线中点的标签上显示），chip 本身只管跳转＝说明进 Tip
			for (const name of row.related) {
				const target = this.relatedIndex.get(name.trim().toLowerCase());
				const chip = rels.createSpan({ text: name, cls: target ? "aw-tl-rel" : "aw-tl-rel is-tl-dead" });
				const note = (row.relatedNotes?.[name.trim()] ?? "").trim();
				if (target) chip.addEventListener("click", (ev) => { ev.stopPropagation(); void this.jumpToRelated(name, target); });
				setTooltip(chip, [note ? `关系：${note}` : "", target ? "点击跳到该事件所在文档" : "未在当前时间线中找到同名事件"].filter(Boolean).join("｜"));
			}
		}
		const acts = item.createDiv({ cls: "aw-tl-acts" }); // 动作组（v0.4.7+ 独占一行、排在事件内容最下边；悬停条目显现）：＋子事件 / ✎ 编辑 / ✓○ 完成切换 / 🗑 删除
		acts.addEventListener("pointerdown", (ev: PointerEvent) => ev.stopPropagation()); // 按钮不进入拖动改时手势
		acts.addEventListener("dblclick", (ev: MouseEvent) => ev.stopPropagation());
		if (row.level < 6) {
			const bAdd = acts.createEl("button", { text: "＋", cls: "aw-tl-act" });
			setTooltip(bAdd, "添加子事件");
			bAdd.addEventListener("click", (ev) => { ev.stopPropagation(); void this.openAddChild(row); });
		}
		const bEdit = acts.createEl("button", { text: "✎", cls: "aw-tl-act" });
		setTooltip(bEdit, "编辑事件（与双击条目同）");
		bEdit.addEventListener("click", (ev) => { ev.stopPropagation(); void this.openEdit(row); });
		const bDone = acts.createEl("button", { text: row.done ? "✓" : "○", cls: `aw-tl-act ${row.done ? "is-tl-done-on" : "is-tl-done-off"}` });
		setTooltip(bDone, row.done ? "标记为未完成" : "标记为已完成");
		bDone.addEventListener("click", (ev) => { ev.stopPropagation(); void this.toggleDone(row); });
		const bDel = acts.createEl("button", { text: "🗑", cls: "aw-tl-act is-tl-danger" });
		setTooltip(bDel, node.children.length ? "删除事件及全部子事件" : "删除事件");
		bDel.addEventListener("click", (ev) => { ev.stopPropagation(); this.deleteNode(row, node); });
		item.addEventListener("contextmenu", (ev: MouseEvent) => {
			ev.preventDefault();
			if (this.tlDragLive && !this.tlDrag) this.tlDragLive = false; // 陈旧标志自愈＝手势早已松手（tlDrag 已清空）却仍标着「在拖动」，一律作废：菜单永不被滞留标志吞掉
			if (this.tlDrag && this.tlDragLive) return; // 只在**这一次手势真的在拖动**（tlDrag 在飞＋已越过 5px 阈值）时不弹菜单；不按 Ctrl／只按下没移动／松手之后＝一律照常弹菜单（v0.4.11+ 两次实测坑位＝「添加完事件后不响应右键」＝吞菜单的条件用了一次性布尔，标志滞留＝以后每次右键都没菜单）
			if (Date.now() < this.tlHoldMenuBlockUntil) return; // 这一次长按已经用来「抓住」卡片（手机）＝它紧随的 contextmenu 不再弹菜单。时间戳口径＝最多影响 800ms 内那一次，绝不会滞留成「以后右键都没反应」
			this.openNodeMenu(ev, row, node);
		}); // 右键菜单＝编辑动作的替代入口（触屏/长按同用）
		item.addEventListener("dblclick", () => void this.openEdit(row)); // v0.4.9+ 用户要求＝双击弹**编辑事件弹窗**（不再在编辑器打开文档＝与场景面板同口径）；打开来源文档＝右键「打开来源文档」。提示文字仍不占用 Tip（Tip 专显描述内容）
		if (q === "") this.attachTlDrag(item, row, node); // 拖动更新时间点仅非筛选比例视图（筛选紧凑布局下位移无比例语义）
		this.attachTlAnchors(item, row); // v0.4.21+ 四边中点引出点（筛选视图也可连线＝只是排布紧凑，连线语义与写回完全一致）
		if (collapsedCount !== null) item.createSpan({ text: `（已折叠 ${String(collapsedCount)} 条子事件）`, cls: "aw-dim aw-tl-collapsed-hint" }); // 折叠提示（按结构子树条数，由 renderBody 判定）
	}

	/** 条目右键菜单（编辑动作替代入口）：编辑事件 / 添加子事件（级别＜6 时）/ 添加同级 / 标记完成或未完成 / 打开来源文档（v0.4.9+ 用户要求＝文案由「在编辑器打开」统一改名，图标 `file-text` 不变） / 删除（含子事件时文案注明） */
	private openNodeMenu(ev: MouseEvent, row: TlRow, node: TlNode): void {
		const menu = new Menu();
		menu.addItem((it) => it.setTitle("编辑事件").setIcon("pencil").onClick(() => void this.openEdit(row)));
		if (row.level < 6) menu.addItem((it) => it.setTitle("添加子事件").setIcon("plus").onClick(() => void this.openAddChild(row)));
		menu.addItem((it) => it.setTitle("添加同级事件").setIcon("list-plus").onClick(() => void this.openAddSibling(row)));
		menu.addItem((it) => it.setTitle(row.done ? "标记为未完成" : "标记为已完成").setIcon("check").onClick(() => void this.toggleDone(row)));
		menu.addItem((it) => it.setTitle("打开来源文档").setIcon("file-text").onClick(() => void this.openAt(row))); // v0.4.9+ 用户要求＝菜单项文案由「在编辑器打开」统一为「打开来源文档」（与人物关系／场景面板菜单同词），图标沿用 `file-text`
		menu.addSeparator();
		menu.addItem((it) => it.setTitle(node.children.length ? "删除事件及子事件" : "删除事件").setIcon("trash").onClick(() => this.deleteNode(row, node)));
		menu.showAtPosition({ x: ev.x, y: ev.y });
	}

	/** 给条目行挂「拖动更新时间点」手势（仅非筛选比例视图调用）。**拖动闸门（v0.4.11+ 用户要求＝「不能随意拖动」）**：
	 *  ① 鼠标＝**必须按住 Ctrl/⌘**（判定读 `ev.ctrlKey || ev.metaKey`＝按下那一瞬间的真实状态）才进入拖动，否则按下＝普通点击/双击/画布平移照旧；
	 *  ② 触屏/手写笔＝**长按卡片上的时间徽章**（`.aw-tl-time`／圆点 `.aw-tl-dot`，≥`TL_HOLD_MS` 毫秒且手指位移 <`TL_HOLD_MOVE_PX`）＝「抓住」这张卡片（描边高亮＋提示浮标，并吃掉紧随其后的长按 contextmenu＝不弹节点菜单），
	 *     随后**在这张卡片上再按下手指上下拖动**＝改时间。分两步是必需的：长按之前那次 pointerdown 已经交给画布平移与原生滚动，同一次手势里再拖动会把整幅画面一起拽走；
	 *     「抓住」时给该卡片写 `touch-action:none`＝下一次从这张卡片起手既不平移也不滚动＝整根手指归拖动。卡片其它部位的长按仍是右键菜单（编辑/删除/打开来源文档）
	 *  ③ 进入拖动后：pointermove 越过 5px 阈值才激活（未越界＝普通点击/双击，语义不受影响），期间该条目＋其全部**已渲染**结构后代行随光标平移＋浮标提示按条目精度单位增减的步数；松手时按位移算出的新时间点≠原值才写回源文档。stopPropagation 使本手势优先于画布平移（bodyEl pointerdown）独占 */
	private attachTlDrag(item: HTMLElement, row: TlRow, node: TlNode): void {
		item.addClass("aw-tl-movable"); // 光标提示（常态 default／按住 Ctrl＝grab／拖动中＝grabbing，样式见 styles.css）
		item.addEventListener("pointerdown", (ev: PointerEvent) => {
			this.setTlModHeld(ev.ctrlKey || ev.metaKey); // 光标手相跟着按下事件自纠（键盘 keyup 被弹窗/Obsidian Scope 吞掉时也不会滞留）
			if (ev.button !== 0) return; // 右键＝交给 contextmenu（本监听只管左键手势）
			if (ev.pointerType === "mouse") {
				if (!(ev.ctrlKey || ev.metaKey)) return; // 桌面闸门＝**读按下事件自带的修饰键**（不看跟踪标志，标志可能滞留）；没按住 Ctrl/⌘＝不拖，点击/双击/平移视野完全照旧
				ev.stopPropagation(); // 拦掉画布平移对本手势的接管
				ev.preventDefault(); // 不触发文字选中等副作用
				this.beginTlDrag(item, row, node, ev.clientX, ev.clientY);
				return;
			}
			if (this.tlHeld && this.tlHeld.item !== item) this.clearTlHeld(); // 按到别的卡片＝上一张「已抓住」作废
			if (this.tlHeld && this.tlHeld.item === item) {
				ev.stopPropagation(); // 已抓住的卡片被再次按下＝本次起手专用于拖动（不平移视野）
				this.beginTlDrag(item, row, node, ev.clientX, ev.clientY);
				return;
			}
			if (!this.tlHoldPending) {
				const zone = (ev.target as HTMLElement | null)?.closest(".aw-tl-time, .aw-tl-dot"); // 只有长按「时间点」才判定抓住＝卡片别处的长按留给右键菜单（长按＝菜单是触屏既有习惯）
				if (!zone) return;
				this.beginTlHoldWatch(item, row, node, ev);
			}
		});
	}

	/** 触屏长按看门狗：定时器到点＝`armTlHold`；期间手指位移超阈值或松手/取消＝作废（＝正常滚动/长按菜单语义不受影响） */
	private beginTlHoldWatch(item: HTMLElement, row: TlRow, node: TlNode, ev: PointerEvent): void {
		const pid = ev.pointerId;
		const sx = ev.clientX;
		const sy = ev.clientY;
		const cancel = (): void => {
			const p = this.tlHoldPending;
			if (p) {
				window.clearTimeout(p.timer);
				this.tlHoldPending = null;
			}
			item.removeEventListener("pointermove", mv);
			item.removeEventListener("pointerup", cancel);
			item.removeEventListener("pointercancel", cancel);
		};
		const mv = (e: PointerEvent): void => {
			if (e.pointerId !== pid) return;
			if (Math.abs(e.clientY - sy) > TL_HOLD_MOVE_PX || Math.abs(e.clientX - sx) > TL_HOLD_MOVE_PX) cancel();
		};
		const timer = window.setTimeout(() => {
			this.tlHoldPending = null;
			item.removeEventListener("pointermove", mv);
			item.removeEventListener("pointerup", cancel);
			item.removeEventListener("pointercancel", cancel);
			if (!item.isConnected) return; // 长按期间视图重渲染／面板关闭＝行元素已拆除
			this.armTlHold(item, row, node);
		}, TL_HOLD_MS);
		this.tlHoldPending = { item, timer };
		item.addEventListener("pointermove", mv);
		item.addEventListener("pointerup", cancel);
		item.addEventListener("pointercancel", cancel);
	}

	/** 「抓住」该卡片（手机长按判定通过）＝描边高亮＋提示浮标＋`touch-action:none`；同时置标志吃掉紧随其后的长按 contextmenu（否则弹节点菜单）。真正拖动从**下一次在这张卡片上的 pointerdown** 开始 */
	private armTlHold(item: HTMLElement, row: TlRow, node: TlNode): void {
		this.clearTlHeld();
		this.tlHeld = { row, node, item };
		this.tlHoldMenuBlockUntil = Date.now() + 800;
		item.addClass("is-tl-held"); // styles.css 该类带 touch-action:none＝之后从这张卡片起手＝视野不平移、页面不滚动＝手指位移全部归拖动
		const r = item.getBoundingClientRect();
		this.tlHoldLbl = this.rootEl.createDiv({ cls: "aw-tl-holdlbl", text: "已抓住 · 上下拖动改时间点" });
		this.tlHoldLbl.style.left = `${String(Math.round(r.left + 16))}px`;
		this.tlHoldLbl.style.top = `${String(Math.max(4, Math.round(r.top - 26)))}px`;
	}

	/** 取消「已抓住」状态（去描边、撤 touch-action、摘提示浮标）：在别处按下／重渲染／完成一次真实拖动时调用 */
	private clearTlHeld(): void {
		const h = this.tlHeld;
		this.tlHeld = null;
		if (h) h.item.removeClass("is-tl-held"); // touch-action 随类一起撤
		const lbl = this.tlHoldLbl;
		this.tlHoldLbl = null;
		lbl?.remove();
	}

	/** 长按待定态＋已抓住态全清（重渲染/面板关闭/一次真实拖动收尾用） */
	private clearTlHold(): void {
		const p = this.tlHoldPending;
		if (p) {
			window.clearTimeout(p.timer);
			this.tlHoldPending = null;
		}
		this.tlHoldMenuBlockUntil = 0;
		this.clearTlHeld();
	}

	/** 起手进入拖动：记录条目行＋其全部已渲染结构后代行（位移与预览徽章一起走）、挂 document 的 move/up/cancel 监听。startX/startY＝起手点（屏幕 px）；
	 *  `axis` 起手未定档＝第一次越过阈值时按位移主方向定（上下＝改时间点、左右＝改横向位置） */
	private beginTlDrag(item: HTMLElement, row: TlRow, node: TlNode, startX: number, startY: number): void {
		this.tlDrag = { row, node, startX, startY, axis: "", dxNew: tlDxOf(row), els: [item], badge: item.querySelector<HTMLElement>(".aw-tl-time") ?? null, kids: [] };
		this.collectTlDescendantEls(node, this.tlDrag.els, this.tlDrag.kids); // 结构后代行一并位移（v0.4.11+ 行序＝全局时间序，后代可能被其它事件隔开＝按结构递归收集条目行，不依赖 DOM 连续段）
		this.tlDragLive = false;
		this.tlDragSteps = 0;
		this.containerEl.doc.addEventListener("pointermove", this.onTlDragMove);
		this.containerEl.doc.addEventListener("pointerup", this.endTlDrag);
		this.containerEl.doc.addEventListener("pointercancel", this.endTlDrag);
	}

	/** 拖动位移收集：深度优先遍历结构子树，把**已渲染**（在 nodeEls 中＝未被祖先折叠隐藏）的后代行元素加入位移集合（kids 另记各自时间徽章，供拖动预览同步显示新时间点）。被折叠的后代不在 DOM，天然跳过；递归只在可见节点内继续 */
	private collectTlDescendantEls(node: TlNode, els: HTMLElement[], kids: Array<{ row: TlRow; badge: HTMLElement | null }>): void {
		for (const c of node.children) {
			const el = this.nodeEls.get(c.item.id);
			if (el) {
				els.push(el);
				kids.push({ row: c.item, badge: el.querySelector<HTMLElement>(".aw-tl-time") ?? null });
				this.collectTlDescendantEls(c, els, kids);
			}
		}
	}

	/** 条目精度对应的拖动单位：含日＝天（灵敏度沿用比例尺 TL_PX_PER_DAY 逐日）、只含月＝月、纯年＝年（后两者用 TL_DRAG_PX_PER_UNIT，保证正常拖动距离内就能整年/整月增减）。kind 供平移换算、char 供浮标文案 */
	private tlDragUnit(r: TlRow): { kind: TimelineUnit; char: string; px: number } {
		if (r.day != null) return { kind: "day", char: "天", px: TL_PX_PER_DAY };
		if (r.month != null) return { kind: "month", char: "月", px: TL_DRAG_PX_PER_UNIT };
		return { kind: "year", char: "年", px: TL_DRAG_PX_PER_UNIT };
	}

	/** 拖动移动：先按位移**主方向定档**（v0.4.21+ 用户要求＝「纵向移动」改为「横向拖动改变事件位置」＝同一只手势两档语义，起手后第一次越阈值时定）：
	 *  ① 上下档＝改时间点（原口径）：屏幕位移÷画布缩放→布局 px，再按条目精度单位的灵敏度（tlDragUnit）换算 Δ 步数，对子树块各元素施加 translateY＋更新浮标；
	 *  ② 左右档＝改卡片横向位置（见 `previewTlOffset`）。未越阈值不动作＝点击/双击语义完全不受影响 */
	private onTlDragMove = (ev: PointerEvent): void => {
		const d = this.tlDrag;
		if (!d) return;
		ev.preventDefault();
		const dxScreen = ev.clientX - d.startX;
		const dyScreen = ev.clientY - d.startY;
		if (!this.tlDragLive) {
			if (Math.abs(dxScreen) < 5 && Math.abs(dyScreen) < 5) return; // 未越阈值 → 仍属点击手势
			this.tlDragLive = true;
			d.axis = Math.abs(dxScreen) >= Math.abs(dyScreen) ? "x" : "y"; // 主方向定档＝这一次手势要么改时间、要么改位置，不会中途换语义
			d.els.forEach((el) => el.addClass("is-dragging"));
			this.tlDragLbl = this.rootEl.createDiv({ cls: "aw-tl-draglbl" });
		}
		const zoom = this.canvas.zoom > 0 ? this.canvas.zoom : 1; // 屏幕 px → 画布局部 px（zoomEl transform scale＝画布倍率）
		if (d.axis === "x") { this.previewTlOffset(d, dxScreen / zoom, ev); return; }
		const dyLayout = dyScreen / zoom;
		const unit = this.tlDragUnit(d.row);
		this.tlDragSteps = Math.round(dyLayout / unit.px);
		const ty = `translateY(${String(Math.round(dyLayout))}px)`; // 动态值（与 spacer 高度/sizer 宽高同一模式）
		d.els.forEach((el) => { el.style.transform = ty; });
		const np = this.shiftTlPoint(d.row, this.tlDragSteps);
		d.badge?.setText(timelineTimeText(np)); // 条目自身时间徽章立即变为目标时间点（松手还原；写回成功后 refresh 重建布局）
		for (const kid of d.kids) kid.badge?.setText(timelineTimeText(shiftTimelinePointBy(kid.row, unit.kind, this.tlDragSteps))); // 子事件徽章同步预览各自新时间点（精度各自保留，与松手写回同一算法）
		if (this.tlDragLbl) {
			this.tlDragLbl.setText(`${this.tlDragSteps > 0 ? "+" : ""}${String(this.tlDragSteps)} ${unit.char}`); // 浮标只给增减量——新日期已由徽章实时显示，不重复
			this.tlDragLbl.style.left = `${String(ev.clientX + 14)}px`;
			this.tlDragLbl.style.top = `${String(ev.clientY - 30)}px`;
		}
	};

	/** 左右档预览：卡片连同其**全部已渲染后代**一起 translateX（`- 横偏移：`＝**相对父事件**，故祖先一挪整支子时间线都跟着走；
	 *  存过自己偏移的子事件只是在此基础上再叠一次＝与 `layoutTlLanes`＋`assignTlLaneXs` 的继承口径一致）。
	 *  位移夹到「卡片左缘不越过 list 左缘」＝写回的横偏移不会把卡片画到看不见的负坐标区。
	 *  轨道与连线不做实时预览（刷新后由 `layoutTlLanes`＋`drawTlLinks` 按新值整体重画） */
	private previewTlOffset(d: TlDragState, dxLayout: number, ev: PointerEvent): void {
		const box = this.linkBoxes.get(d.row.id);
		const dx = Math.max(-(box?.x ?? 0), dxLayout); // 卡片当前左缘 box.x ＋ Δ ≥ 0
		d.dxNew = tlDxOf(d.row) + Math.round(dx);
		const tx = `translateX(${String(Math.round(dx))}px)`;
		d.els.forEach((el) => { el.style.transform = tx; });
		if (this.tlDragLbl) {
			this.tlDragLbl.setText(`横偏移 ${String(d.dxNew)}px${d.dxNew === 0 ? "（复位到轨道默认位置）" : ""}`);
			this.tlDragLbl.style.left = `${String(ev.clientX + 14)}px`;
			this.tlDragLbl.style.top = `${String(ev.clientY - 30)}px`;
		}
	}

	/** 拖动结束：摘监听、移除浮标、复位样式；有效拖拽且算出的新时间点 ≠ 原值 → 写回源文档，否则原地还原（粗精度条目拖动距离不足一个精度单位时新点＝原值，不写回） */
	private endTlDrag = (): void => {
		this.containerEl.doc.removeEventListener("pointermove", this.onTlDragMove);
		this.containerEl.doc.removeEventListener("pointerup", this.endTlDrag);
		this.containerEl.doc.removeEventListener("pointercancel", this.endTlDrag);
		const d = this.tlDrag;
		this.tlDrag = null;
		const live = this.tlDragLive; // 本次手势是否成为真拖动——先取值，随后**必须把标志复位**
		this.tlDragLive = false; // ⚠ 硬规矩：闸门标志一律在松手时归零。它若滞留成 true，节点菜单的「正在拖动」判定会把之后**每一次**右键全部吞掉（＝「拖过一次之后右键再没反应」，与 v0.4.11+ 旧的 tlModHeld 滞留同类的坑）
		const lbl = this.tlDragLbl;
		this.tlDragLbl = null;
		lbl?.remove(); // 手势中途视图已关闭时节点不在 DOM——remove() 对未连接节点是安全 no-op
		if (!d) return;
		d.els.forEach((el) => el.removeClass("is-dragging"));
		if (!live) return; // 点击级手势 → click/dblclick 语义完全不动（手机上「已抓住」状态保留＝用户可能只是摸了一下）
		this.clearTlHeld(); // 真的拖动过＝这张卡片的「已抓住」状态用完即弃（下次要改时间＝重新长按抓住）
		this.canvas.suppressClicks(400); // 吞掉紧随的 click/dblclick（zoomEl 捕获阶段判定）
		d.els.forEach((el) => el.style.removeProperty("transform")); // 拖动中的平移只是手势预览：一律先还原（removeProperty 而非赋空串，no-static-styles-assignment）——写回成功后由 refresh 按新间隔重建布局；未写回或写回失败则保持原位不留残影
		d.badge?.setText(timelineTimeText(d.row)); // 徽章同步还原原值（写回成功时 refresh 会整体重建，此处保证失败路径显示正确）
		for (const kid of d.kids) kid.badge?.setText(timelineTimeText(kid.row));
		if (d.axis === "x") { // v0.4.21+ 左右档＝改卡片横向位置：新值≠原值才写回 `- 横偏移：`（新值 0＝删行＝复位到轨道默认位置）
			this.tlDragSteps = 0;
			if (d.dxNew === tlDxOf(d.row)) return;
			void this.commitTlOffset(d.row, d.dxNew);
			return;
		}
		const steps = this.tlDragSteps;
		this.tlDragSteps = 0;
		if (steps === 0) return;
		const unit = this.tlDragUnit(d.row).kind;
		const np = shiftTimelinePointBy(d.row, unit, steps);
		if (timelineTimeText(np) === timelineTimeText(d.row)) return; // 时间点没实际移动 → 不写回
		void this.commitTlMove(d.row, d.node, np, unit, steps);
	};

	/** Δ 步数（步＝条目自身精度单位）→ 新时间点（保持原条目精度）：与子事件同步平移共用 `shiftTimelinePointBy` 同一份日历运算 */
	private shiftTlPoint(r: TlRow, steps: number): TimelinePoint {
		return shiftTimelinePointBy(r, this.tlDragUnit(r).kind, steps);
	}

	/** 拖后写回源《时间线.md》标题行：**被拖条目连同其全部结构后代（含折叠隐藏的）同步平移同一组步数**——
	 *  父事件精度决定平移单位（天/月/年），每个后代保持自身精度（日→日期、月→年月、年→年；月末自动夹到合法日期）。
	 *  原文经「注释掩码＋srcHeading 全文匹配＋出现序号」逐条定位、旧值反解校验通过才替换（rewriteTimelineEntryTimes 一次性批量改写：
	 *  先在原文本上解析全部行号再统一替换，避免逐条改写导致同名标题的出现序号漂移）。任一条定位失败/跨文档/旧值不符 → 整批放弃并提示刷新重试；
	 *  成功把「源文档路径＋改写前/后整份文本＋摘要」压入撤销栈（只这里压栈；头部「刷新」按钮清空）→ Notice 报告同步的子事件条数＋立即重渲染
	 *  （vault modify 事件的防抖刷新兜底，busy 标志去重；这条自动重渲染路径不清撤销栈）。 */
	private async commitTlMove(row: TlRow, node: TlNode, np: TimelinePoint, unit: TimelineUnit, steps: number): Promise<void> {
		const moves: TimelineTimeMove[] = [];
		const bad: string[] = [];
		let synced = 0;
		const walk = (n: TlNode, target: TimelinePoint, isRoot: boolean): void => {
			if (timelineTimeText(target) !== timelineTimeText(n.item)) {
				if (!n.item.srcHeading || n.item.srcOrdinal == null || n.item.sourcePath !== row.sourcePath) bad.push(tlRowName(n.item) || timelineTimeText(n.item));
				else {
					moves.push({ srcHeading: n.item.srcHeading, srcOrdinal: n.item.srcOrdinal, expectOld: { time: n.item.time, month: n.item.month, day: n.item.day }, newPoint: target });
					if (!isRoot) synced++;
				}
			}
			for (const c of n.children) walk(c, shiftTimelinePointBy(c.item, unit, steps), false);
		};
		walk(node, np, true);
		if (bad.length) { new Notice(`写回失败：${bad.join("、")} 缺少来源定位信息，请先点「刷新」再拖动`); return; }
		if (!moves.length) return;
		const f = this.app.vault.getAbstractFileByPath(row.sourcePath);
		if (!(f instanceof TFile)) { new Notice(`未找到来源文档：${row.sourcePath}`); return; }
		let text: string;
		try { text = await this.app.vault.adapter.read(f.path); } catch (e) { new Notice(`读取来源文档失败：${e instanceof Error ? e.message : String(e)}`); return; }
		const newText = rewriteTimelineEntryTimes(text, moves);
		if (newText === null) { new Notice("写回失败：源文档自面板加载后可能已变化，请点「刷新」后再拖"); return; }
		try { await this.app.vault.adapter.write(f.path, newText); } catch (e) { new Notice(`写入《时间线.md》失败：${e instanceof Error ? e.message : String(e)}`); return; }
		const syncText = synced > 0 ? `（连同 ${String(synced)} 条子事件同步平移）` : "";
		const label = `移动「${tlRowName(row) || timelineTimeText(row)}」至 ${timelineTimeText(np)}${syncText}`;
		this.pushTlUndo(f.path, text, newText, label); // 撤销栈：存整份文本而非逆向补丁——标题时间点已变，按标题再定位不可靠；整份还原能精确恢复同名标题/字段/注释
		new Notice(`已将「${tlRowName(row) || timelineTimeText(np)}」移至 ${timelineTimeText(np)}${syncText}（${row.sourceLabel}）`);
		void this.refresh(); // 立即重渲染；vault modify 事件还会触发防抖刷新——双保险
	}

	/** v0.4.21+ 左右拖卡片＝写 `- 横偏移：`（＝该事件**相对父事件**的布局 px）：只改这一条的偏移，
	 *  没自己存过偏移的全部后代因「偏移沿挂载链继承」自动跟着走（见 `layoutTlLanes`／`assignTlLaneXs`）。
	 *  写回经 `rewriteTimelineOffset`：按 `srcHeading`＋`srcOrdinal` 定位自块、旧值＝快照 `dx` 反查校验通过才替换（0＝删行＝复位）；
	 *  定位失败/原文已变 → 提示刷新。成功压撤销栈（与移动事件同一栈、「↶ 撤销」与 Ctrl/Cmd+Z 可撤回） */
	private async commitTlOffset(row: TlRow, dx: number): Promise<void> {
		if (!row.srcHeading || row.srcOrdinal == null) { new Notice("写回失败：该条目缺少来源定位信息，请点「刷新」后再拖"); return; }
		const head = row.srcHeading;
		const ord = row.srcOrdinal;
		const expect = row.dx ?? null;
		const name = tlRowName(row) || timelineTimeText(row);
		const msg = dx === 0 ? `已复位「${name}」的横向位置（回到轨道默认位置）` : `已把「${name}」横向偏移 ${String(dx)}px（其子时间线跟着走）`;
		await this.mutateCanvas(msg, row.sourcePath, (text) => rewriteTimelineOffset(text, head, ord, expect, dx), `移动「${name}」横向位置至 ${String(dx)}px`);
	}

	/** 撤销最近一次「移动事件」（含同步平移的子事件）：弹出栈顶，把源文档**整份还原为改写前文本**。
	 *  为防止覆盖移动之后的外部改动，写入前先比对当前文本是否仍等于本次移动写入的文本；不等则放弃并提示刷新（不静默覆盖别人的改动）。
	 *  「刷新」按钮会清空整个撤销栈；自动刷新与其他写操作不清（但文本比对会挡住冲突）。 */
	private async undoTlMove(): Promise<void> {
		if (this.busy) { new Notice("正在刷新时间线，请稍候再撤销"); return; }
		const rec = this.tlUndo.pop();
		if (!rec) { new Notice("暂无可撤销的移动"); this.syncTlUndoBtn(); return; }
		this.syncTlUndoBtn();
		const f = this.app.vault.getAbstractFileByPath(rec.path);
		if (!(f instanceof TFile)) { new Notice("撤销失败：来源文档已不存在"); return; }
		let cur: string;
		try { cur = await this.app.vault.adapter.read(f.path); } catch (e) { new Notice(`撤销失败：读取来源文档失败：${e instanceof Error ? e.message : String(e)}`); return; }
		if (cur !== rec.after) { new Notice("撤销失败：源文档在移动后又被改动，请点「刷新」后再操作"); return; }
		try { await this.app.vault.adapter.write(f.path, rec.before); } catch (e) { new Notice(`撤销失败：写回《时间线.md》失败：${e instanceof Error ? e.message : String(e)}`); return; }
		new Notice(`已撤销：${rec.label}`);
		void this.refresh(); // 自动重渲染（不清撤销栈——栈里更早的移动仍可继续撤销）
	}

	// ---------- 事件编辑（v0.3.3+ 合并大事件：原事件树面板的增删改/完成切换由本面板承担） ----------

	/** 关联事件候选：当前快照全部条目的显示名（tlRowName：事件名，无名条目＝详情首行；去重、去空白；excludeName 排除自身防自关联） */
	private eventOptions(excludeName?: string): string[] {
		const seen = new Set<string>();
		const out: string[] = [];
		const ex = (excludeName ?? "").trim().toLowerCase();
		for (const r of this.lastSnap?.rows ?? []) {
			const t = tlRowName(r);
			if (!t) continue;
			const k = t.toLowerCase();
			if (k === ex || seen.has(k)) continue;
			seen.add(k);
			out.push(t);
		}
		return out;
	}

	/** 条目行 → 写回输入（显式逐字段构造，不带上原文定位字段 srcHeading/srcOrdinal）；patch 覆盖被改动的字段。
	 *  ⚠ v0.4.21+ 必须原样带上 `dx`/`relatedNotes`：写回走 `updateTimelineBlock`＝整块重写，漏带一次就等于把卡片位置与关联说明抹掉 */
	private entryFrom(row: TlRow, patch: Partial<TimelineEntryInput>): TimelineEntryInput {
		return {
			level: patch.level ?? row.level,
			time: patch.time ?? row.time,
			month: patch.month ?? row.month,
			day: patch.day ?? row.day,
			title: patch.title ?? row.title,
			chars: patch.chars ?? row.chars,
			desc: patch.desc ?? row.desc,
			impact: patch.impact ?? row.impact,
			related: patch.related ?? row.related,
			relatedNotes: patch.relatedNotes ?? row.relatedNotes, // 关联说明（写盘＝`名（说明）`）＝面板连线标签菜单写；编辑弹窗只交名字列表＝说明按名原样带过去
			done: patch.done ?? row.done,
			dx: patch.dx ?? row.dx, // 横向偏移（`- 横偏移：`）＝面板左右拖卡片写，编辑弹窗不碰它
		};
	}

	/** 写回统一通道：读→改→写走共用的 `readModifyWrite`（adapter 读目标《时间线.md》，不存在按空文档处理＝写入即自动创建；
	 *  fn 返回 null＝定位失败，提示刷新）→ Notice＋重渲染。画布字段（横偏移/连线）走 `mutateCanvas`＝同一条通道另压撤销栈 */
	private async mutate(okMsg: string, docPath: string, fn: (text: string) => string | null): Promise<void> {
		if (this.busy) { new Notice("正在刷新时间线，请稍候再试"); return; }
		this.busy = true;
		let res: { before: string; after: string } | null;
		try {
			res = await this.readModifyWrite(docPath, fn, false);
		} finally {
			this.busy = false;
		}
		if (!res) return;
		new Notice(okMsg);
		void this.refresh();
	}

	/** 头部「＋ 事件」＝根级新增：level 1、写**弹窗「级别」下拉所选那份**《时间线*.md》的文档末尾（默认＝旧口径：未筛选泳道＝书级《时间线.md》；选中某条时间线＝该泳道已有文档；文档不存在时经 mutate 自动创建）。不能用 level 2 追加末尾——buildOutlineTree 父＝前最近更小级别条目，会挂成最后一条一级事件的子事件 */
	private async openAddRoot(): Promise<void> {
		const snap = this.lastSnap;
		if (!snap) { new Notice("时间线尚未加载，请先点「刷新」"); return; }
		const lv = this.levelChoices(snap);
		await this.openAddAt(1, "新增事件", this.addTargetPath(snap), null, 0, undefined, undefined, { options: lv.options, value: lv.value });
	}

	/** 添加子事件：级别＝父+1（封顶 6），锚点＝该条目自身（insertTimelineBlock 挂整棵子树末尾）、写回该条目所在文档。缺定位信息的条目退化为文档末尾追加 */
	private async openAddChild(row: TlRow): Promise<void> {
		await this.openAddAt(Math.min(6, row.level + 1), `添加子事件（父：${tlRowName(row) || timelineTimeText(row)}）`, row.sourcePath, row.srcHeading ?? null, row.srcOrdinal ?? 0, row, row, { label: this.locationOf(row.scope, row.sourcePath) }); // v0.4.9+ 级别行只读＝子事件随父同一份文档（时间线的父子按同一文档内的标题序列成立）
	}

	/** 添加同级事件：级别＝该条目级别，锚点＝该条目自身（插到其整棵子树之后＝其后首个同级）、写回该条目所在文档 */
	private async openAddSibling(row: TlRow): Promise<void> {
		await this.openAddAt(row.level, `添加同级事件（同${tlRowName(row) || timelineTimeText(row)}级）`, row.sourcePath, row.srcHeading ?? null, row.srcOrdinal ?? 0, row, row, { label: this.locationOf(row.scope, row.sourcePath) }, "sibling"); // v0.4.9+ 级别行只读＝同级随该条同一份文档
	}

	/** 新增节点公共流程：先取人物候选再开弹窗；弹窗内时间点必填（非法内联报错）；写回按 level/锚点校验——**锚点关系分两种**：`parent`（添加子事件）＝锚点级别必须比新节点浅一级、`sibling`（添加同级事件）＝锚点级别必须与新节点相同，不符＝快照过期（提示先刷新），通过则 insertTimelineBlock 到锚点子树末尾（锚点 null＝文档末尾） */
	private async openAddAt(level: number, label: string, docPath: string, anchorHeading: string | null, anchorOrdinal: number, anchorRow: TlRow | undefined, defaultTimeRow: TlRow | undefined, levelChoice: { options?: readonly { value: string; label: string }[]; value?: string; label?: string } | undefined = undefined, anchorRelation: "parent" | "sibling" = "parent"): Promise<void> {
		if (anchorHeading !== null && anchorRow && (anchorRelation === "sibling" ? level !== anchorRow.level : level <= anchorRow.level)) { new Notice("锚点条目级别与新节点不符，请先点「刷新」后重试"); return; }
		let chars: string[] = [];
		try { chars = await this.getCharOptions(); } catch { /* 人物候选读取失败：弹窗人物区显示「暂无」 */ }
		const related = this.eventOptions(anchorRow ? tlRowName(anchorRow) : undefined);
		const initial: Partial<EventEditResult> = { timeText: defaultTimeRow ? timelineTimeText(defaultTimeRow) : "" };
		const modal = new EventEditModal(this.app, label, initial, chars, related, levelChoice, (res) => { // v0.4.9+ levelChoice＝「＋ 事件」的级别下拉（选写入哪份《时间线.md》）／子事件与同级＝只读的位置行
			const p = parseTimelineTime(res.timeText); // 弹窗已校验；闭包里对 row 的窄化会丢失，这里就地复解析收窄类型
			if (!p) { new Notice(`时间点无效：「${res.timeText}」`); return; }
			const entry: TimelineEntryInput = { level, time: p.time, month: p.month, day: p.day, title: res.title, chars: res.chars, desc: res.desc, impact: res.impact, related: res.related, done: res.done };
			const target = res.scope && res.scope.trim() ? res.scope : docPath; // v0.4.9+ 弹窗「级别」下拉所选文档（只读级别行不带回＝沿用锚点所在文档）
			void this.mutate(`已新增事件「${tlRowName(res) || timelineTimeText(p)}」（${docRelPath(target, this.lastSnap?.storyDir ?? "")}）`, target, (text) => insertTimelineBlock(text, entry, anchorHeading, anchorOrdinal));
		});
		modal.open();
	}

	/** 编辑节点：弹窗预填时间点/事件名/人物/完成/详情/影响/关联（时间点＝该条目规范时间文本），提交经 updateTimelineBlock 只换自块、保留全部子节点 */
	private async openEdit(row: TlRow): Promise<void> {
		if (!row.srcHeading || row.srcOrdinal == null) { new Notice("该条目缺少来源定位信息，请先点「刷新」"); return; }
		let chars: string[] = [];
		try { chars = await this.getCharOptions(); } catch { /* 同上：候选缺失不拦编辑 */ }
		const head = row.srcHeading; // async 回调里 row 的可选字段窄化会丢失——先捕获为 const
		const ord = row.srcOrdinal;
		const initial: EventEditResult = {
			timeText: timelineTimeText(row),
			title: row.title ?? "",
			chars: row.chars,
			done: !!row.done,
			desc: row.desc ?? "",
			impact: row.impact ?? "",
			related: row.related ?? [],
		};
		const related = this.eventOptions(tlRowName(row));
		const modal = new EventEditModal(this.app, "编辑事件", initial, chars, related, { label: this.locationOf(row.scope, row.sourcePath) }, (res) => { // v0.4.9+ 级别行只读＝该事件所在位置（层级词 · 书内路径）；跨文档挪块＝去对应《时间线.md》里挪
			const p = parseTimelineTime(res.timeText);
			if (!p) { new Notice(`时间点无效：「${res.timeText}」`); return; }
			// ⚠ 必须原样带上 dx/relatedNotes（整块重写＝漏带就抹掉卡片摆位与关联说明）；时间点三字段按弹窗所解析的值给（`??` 会把「用户删掉了月/日」错误地退回旧值）
			const entry: TimelineEntryInput = { level: row.level, time: p.time, month: p.month, day: p.day, title: res.title, chars: res.chars, desc: res.desc, impact: res.impact, related: res.related, relatedNotes: row.relatedNotes, done: res.done, dx: row.dx };
			void this.mutate(`已更新事件「${tlRowName(res) || timelineTimeText(p)}」`, row.sourcePath, (text) => updateTimelineBlock(text, head, ord, entry));
		});
		modal.open();
	}

	/** 完成状态快速切换：保留其余字段原样，只翻转 done（true→写出 `- 完成：是`，false→该行消失） */
	private async toggleDone(row: TlRow): Promise<void> {
		if (!row.srcHeading || row.srcOrdinal == null) { new Notice("该条目缺少来源定位信息，请先点「刷新」"); return; }
		const head = row.srcHeading;
		const ord = row.srcOrdinal;
		const entry = this.entryFrom(row, { done: !row.done });
		void this.mutate(row.done ? "已标记为未完成" : "已标记为已完成", row.sourcePath, (text) => updateTimelineBlock(text, head, ord, entry));
	}

	/** 删除节点（ConfirmModal 二次确认）：有子事件时整棵子树删除（subtree＝children 非空），否则只删自块；根级节点删除即连带全部后代 */
	private deleteNode(row: TlRow, node: TlNode): void {
		if (!row.srcHeading || row.srcOrdinal == null) { new Notice("该条目缺少来源定位信息，请先点「刷新」"); return; }
		const head = row.srcHeading;
		const ord = row.srcOrdinal;
		const name = tlRowName(row) || timelineTimeText(row);
		const kids = countSubtree(node);
		new ConfirmModal(
			this.app,
			"删除事件",
			kids ? `将删除「${name}」及其 ${String(kids)} 条子事件（整棵子树从《时间线.md》移除，不可撤销）。确认删除？` : `将从《时间线.md》删除「${name}」（不可撤销）。确认删除？`,
			"删除",
			() => { void this.mutate(`已删除事件「${name}」${kids ? `（含 ${String(kids)} 条子事件）` : ""}`, row.sourcePath, (text) => deleteTimelineBlock(text, head, ord, row.level, node.children.length > 0)); }
		).open();
	}

	/** 关联 chip 点击：在编辑器打开目标条目所在文档并定位标题行，同时给面板内该条目 1.2s 高亮闪烁（条目不存在＝快照已过期，静默） */
	private async jumpToRelated(name: string, targetId: string): Promise<void> {
		const target = (this.lastSnap?.rows ?? []).find((r) => r.id === targetId);
		if (!target) { new Notice(`未找到关联事件「${name}」`); return; }
		await this.openAt(target);
		this.focusNode(targetId);
	}

	/** v0.4.8+ 场景卡片「🕐」区跳转（main.ts 激活本面板后调用）：按事件名定位条目行＝滚动进视口＋`is-tl-target` 闪烁。
	 *  名字口径＝`tlRowName`（与关联 chip 索引同一个 `relatedIndex`）；目标行当前不在 DOM（搜索/泳道筛选、祖先折叠）＝先复位筛选、必要时展开全部折叠，再重渲染一次找回。
	 *  时间线里没有同名事件＝Notice 提示并返回 false（调用方无需再处理） */
	async revealEvent(name: string): Promise<boolean> {
		const key = name.trim().toLowerCase();
		const find = (): HTMLElement | null => {
			const id = this.relatedIndex.get(key);
			return id ? this.nodeEls.get(id) ?? null : null;
		};
		if (!find()) {
			this.filterText = ""; // 清搜索（renderTop 重建头部时输入框跟着清空）
			this.laneFilter = "";
			this.collapsedIds.clear(); // 折叠的祖先会整棵隐藏后代＝先展开再找回
			await this.refresh();
		}
		const id = this.relatedIndex.get(key);
		if (!id) {
			new Notice(`时间线中没有事件「${name}」（可能已改名或删除）`, 5000);
			return false;
		}
		const el = this.nodeEls.get(id);
		if (el) {
			el.scrollIntoView({ block: "center", behavior: "smooth" });
			this.focusNode(id);
		}
		return true;
	}

	/** 给面板内某条目行加 is-tl-target 高亮 1.2s 后摘除（重渲染会重建 DOM，旧元素上的类随之消失，无需额外清理） */
	private focusNode(id: string): void {
		const el = this.nodeEls.get(id);
		if (!el) return;
		el.addClass("is-tl-target");
		window.setTimeout(() => el.removeClass("is-tl-target"), 1200);
	}

	/** 在编辑器打开来源《时间线.md》并滚动定位到该事件的 ## 标题行（v0.4.9+ 起入口＝右键「打开来源文档」与关联 chip 跳转；双击已改为弹编辑弹窗） */
	private async openAt(row: TlRow): Promise<void> {
		const f = this.app.vault.getAbstractFileByPath(row.sourcePath);
		if (!(f instanceof TFile)) return; // 候选路径（文档尚未创建）静默忽略
		const leaf = this.app.workspace.getLeaf(); // getLeaf() 同步返回既有/新建叶子（dts：WorkspaceLeaf），await 非 Promise 会触发 lint
		await leaf.openFile(f);
		this.locateHeading(leaf, row);
	}

	/** 在已打开的 Markdown 视图内定位匹配的时间点标题行（任意深度 ATX 标题；按解析后的值比对，兼容未补零的原始写法；优先条目级别精确匹配、退而求其次任意级别同时间点标题；移动端/内容未就绪则降级为仅打开文档）。首次尝试可能早于编辑器装载完成，250ms 后重试一次 */
	private locateHeading(leaf: WorkspaceLeaf, row: TlRow): void {
		for (const delay of [0, 250]) {
			window.setTimeout(() => {
				const ed = (leaf.view as MarkdownView | null)?.editor;
				if (!ed) return;
				let lines: string[] = [];
				try { lines = ed.getValue().split("\n"); } catch { return; }
				const findIdx = (exactLevel: boolean): number =>
					lines.findIndex((l) => {
						const m = /^(#{1,6})\s+(.*)$/.exec(l.trim());
						if (!m) return false;
						if (exactLevel && m[1].length !== row.level) return false;
						const p = parseTimelineHeading(m[2])?.point; // 标题＝时间点＋可选事件名（旧纯时间点标题同样兼容）
						return !!p && p.time === row.time && (p.month ?? 0) === (row.month ?? 0) && (p.day ?? 0) === (row.day ?? 0);
					});
				const idx = findIdx(true) >= 0 ? findIdx(true) : findIdx(false);
				if (idx < 0) return;
				revealEditorLine(leaf, idx, [0]); // 定位动作共用（editor_nav）：本方法外层已按 [0,250] 重试，故这里只试一次
			}, delay);
		}
	}

}
