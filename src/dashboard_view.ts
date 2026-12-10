import { ItemView, Notice, setIcon, setTooltip, WorkspaceLeaf } from "obsidian";
import { buildDashboardAtlasHealth, buildDashboardCardMeters, buildDashboardCharRows, buildDashboardChapterHealth, buildDashboardForeshadowRows, buildDashboardSceneRows, buildDashboardChapterProgress, buildDashboardChart, buildDashboardForecast, buildDashboardGaps, buildDashboardModel, buildDashboardPlan, buildDashboardRhythm, buildDashboardStructure, buildDashboardTodo, dashboardBarColor, dashboardCellHeat, dashboardChartAxisLabel, formatForecastDays, plannedChapterTotal, resolveDailyPassWords, DEFAULT_DAILY_WORDS, type DashboardAtlasHealth, type DashboardChapterHealth, type DashboardChapterRef, type DashboardChartUnit, type DashboardForeshadowRow, type DashboardGap, type DashboardModel, type DashboardProgress, type DashboardRhythm } from "./dashboard";
import { sceneTerrainColor, timelinePointEpochMs, timelineTimeText, timelineTimeTextShort, type ForeshadowItem } from "./md_docs";
import { buildRelationGraph } from "./relationship_view"; // v0.4.19+ 底部缩略图复用关系面板的聚合口径（同一份节点/边合并规则）
import type { RelRow, RelSnapshot } from "./relationship_view";
import type { SceneRow, SceneScope, SceneSnapshot } from "./scene_view";
import { formatLocalDateTime } from "./story_types";
import type { TimelineDocSource } from "./story_manager";
import { tlLaneStyle, tlRowName } from "./timeline_view";
import type { TlRow, TlSnapshot } from "./timeline_view";
import { durText } from "./typing_stats";
import type { StatusSnapshot, StatusTyping } from "./status_view";

/** v0.4.19+ 底部缩略图可打开的常驻面板（关系 / 场景 / 时间线；v0.4.24+ 起单击＝打开） */
export type DashboardPanelKind = "relationship" | "scene" | "timeline";

/** 三个面板的显示名（卡片提示文案用） */
const PANEL_LABEL: Record<DashboardPanelKind, string> = { relationship: "人物关系", scene: "场景", timeline: "时间线" };

/** v0.4.21+ 三块缩略图卡片标题前的小图标（lucide 系统图标，与常驻面板对应） */
const PANEL_ICON: Record<DashboardPanelKind, string> = { relationship: "users", scene: "map", timeline: "calendar-clock" };

/** v0.4.23+ 仪表盘持久化缓存的载荷＝四块可选数据一次打包（rel/scenes/tl/fs）：
 *  首显命中＝四块直接渲染（三缩略图零读盘，重启后毫秒级）；未命中＝逐份现读＋全齐后回写缓存（main.ts 落盘到插件数据目录）。 */
export interface DashboardAtlasBundle {
	rel: RelSnapshot;
	scenes: SceneSnapshot;
	tl: TlSnapshot;
	fs: ForeshadowItem[];
}

/** 「全书体量」条：段宽占比低于此值＝不写段名（只留色块＋tip），避免省略号挤成残字符 */
const STRUCT_LABEL_MIN_SHARE = 0.04;

/**
 * v0.4.24+ 体量条稀疏模式（美化整改＝章少时每格被拉成 1/N 屏宽的大色块、看着像分段进度条，
 * 和「章节数」卡的点阵格视觉语言脱节）：总章数 ≤ 此值＝**章格等宽**（格宽语言＝点阵格，字数状态交给颜色＋tip）；
 * **三轮整改＝等宽格横向铺满全条**（原来每格封顶 30px＋整条靠左＝右侧一大截空白，用户要求格子横向占满）：
 * 段/标签的 grow 改按章数分（卷格长度仍按里面内容＝章数算）、章格 `flex:1 1 0` 均分各自卷格的全宽。
 * 章多（>此值）＝维持字数占比铺满。
 */
const STRUCT_SPARSE_CELLS = 20;

/** 底部缩略图列表（事件／人物关系／场景）最多渲染多少行＝超出只画前 N 行并给一行「仅列前 N …」提示（容器自身也限高滚动） */
const ATLAS_LIST_LIMIT = 30;

/** v0.4.24+ 头部图标刷新时转圈动画的最短可见时长（ms）＝缓存全命中时刷新几乎瞬时，没有最短时长会像「点了没反应」 */
const MIN_SPIN_MS = 420;

/** v0.4.24+「章节数」卡点阵格的总数（10×3）＝点亮格数按达标率比例取整 */
const TILE_MATRIX_CELLS = 30;

/** v0.4.24+「总字数」卡半圆仪表盘的弧道路径（viewBox 0 0 120 66，圆心 (60,60) 半径 50 的上半圆）＝槽弧与填充弧共用 */
const DIAL_ARC_PATH = "M 10 60 A 50 50 0 0 1 110 60";

/** 「场景」列表左列的层级徽章（列表合并书/卷/章三层《场景.md》＝这一列告诉你这个场景登记在哪一层；完整出处在悬停提示里） */
const SCENE_SCOPE_LABEL: Record<SceneScope, string> = { book: "书", volume: "卷", chapter: "章" };

/** 仪表盘数据来源（main.ts 注入；与写字台同源，避免两套统计口径） */
export interface DashboardSource {
	getSnapshot: () => Promise<StatusSnapshot>;
	getTyping: () => Promise<StatusTyping | null>;
	/** v0.4.19+ 底部「事件 · 关系 · 场景」三块缩略图的数据源（未注入/读失败＝该块显示占位，不影响其余区块） */
	getRelationship?: () => Promise<RelSnapshot>;
	/** v0.4.23+ 入参＝同一刷新周期预读好的时间线文档（refresh 里只扫一遍时间线、场景快照的 eventTimes 复用；未传＝自读） */
	getScenes?: (preloadedTlDocs?: TimelineDocSource[]) => Promise<SceneSnapshot>;
	/** v0.4.23+ 入参同上（预读文档复用） */
	getTimeline?: (preloadedDocs?: TimelineDocSource[]) => Promise<TlSnapshot>;
	/** v0.4.23+ 时间线文档预读入口（去重专用）：refresh 开头按当前书读一次，喂给 getTimeline 与 getScenes；未注入＝各自照旧自读 */
	getTimelineDocs?: (story: string) => Promise<TimelineDocSource[]>;
	/** v0.4.23+ 持久化缓存读取（首显提速）：按当前书取四块打包快照；未命中/未注入＝null（视图回退逐份现读）。
	 *  校验口径＝源文档集合＋(mtime,size) 指纹（纯内存枚举，近零读盘）＝文档没变才信缓存，见 dashboard_cache.ts。 */
	getAtlasBundle?: (story: string) => Promise<DashboardAtlasBundle | null>;
	/** v0.4.23+ 全量重算完成后回写缓存（四块全齐才存；main 侧落盘插件数据目录，失败只留痕不打扰） */
	storeAtlasBundle?: (story: string, bundle: DashboardAtlasBundle) => Promise<void>;
	/** v0.4.21+ 「伏笔台账」数据源：按当前书读《伏笔.md》（纯数据，未注入/读失败＝该块给占位，不影响其余区块） */
	getForeshadows?: (story: string) => Promise<ForeshadowItem[]>;
	/** v0.4.21+ 「伏笔台账」行尾「回收/撤销」按钮＝写回《伏笔.md》对应条目的状态（true=写成功；条目已不在文件里=null 由视图提示） */
	setForeshadowDone?: (story: string, chapterKey: string, index: number, done: boolean) => Promise<boolean>;
	/** v0.4.21+ 「伏笔台账」右上「打开 伏笔.md」（写动作留在 main） */
	openForeshadow?: () => void;
	/** v0.4.19+ 底部缩略图卡片＝打开对应常驻面板（v0.4.24+ 应要求＝单击，原双击＝与行的单击定位操作不一致）（业务实现留在 main.ts，视图只回调） */
	openPanel?: (kind: DashboardPanelKind) => void;
	/** v0.4.21+ 单击事件缩略图里的某一条＝打开时间线面板并定位到该条（按事件名走 `TimelineView.revealEvent`，与场景面板「🕐」区跳转同一入口） */
	openTimelineEvent?: (name: string) => void;
	/** v0.4.21+ 单击「人物关系」列表里的某个人物＝打开人物关系面板并定位到该人物（按名字走 `RelationshipView.revealCharacter`＝图表模式居中＋选中，卡片模式滚到第一张相关卡片） */
	openRelationshipChar?: (name: string) => void;
	/** v0.4.21+ 单击「场景」列表里的某个场景＝打开场景面板并定位到那张卡片（走 `SceneView.revealScene`＝把卡片挪到视口中央＋闪烁，倍率不动）。
	 *  身份用面板快照的 `row.id`（来源路径#scene_id）＝同名场景分处不同层也不会点错；`name` 只用于找不回来时给用户看的提示 */
	openScene?: (sceneId: string, name: string) => void;
	/** v0.4.21+ 「体检」里的章名（最短/最长/最薄/缺项点名）＝单击打开该章正文（按章 key 定位，与「本章进度」横条同一口径） */
	openChapter?: (chapterKey: string) => void;
	/** v0.4.19+ 单击「本章进度」横条＝打开当前章正文准备写作（v0.4.21+ 前＝双击「当前章进度」环；定位与打开文件的实现留在 main） */
	openCurrentChapter?: () => void;
	/** v0.4.21+ 单击「今日码字」卡（v0.4.24+ 起＝日更额度的唯一设置入口，原「每日额度」横条已删）＝弹「设置日更额度」输入（命令同一入口，弹窗实现留在 main） */
	setDailyTarget?: () => void;
	/** v0.4.23+ 单击「写作周期」长条＝弹「设置写作周期」输入（命令 `set-writing-plan` 同一入口，弹窗实现留在 main） */
	setWritingPlan?: () => void;
	/** v0.4.23+ 单击「全书进度」数字卡＝弹「设置全书计划总字数」输入（命令 `set-book-words` 同一入口，弹窗实现留在 main） */
	setBookWords?: () => void;
	/** v0.4.23+ 点头部图标刷新＝后台字数漂移自检（无 words_at＝存量书补扫；正文 mtime 晚于最近字数维护＝视野外改过→补扫）。
	 *  纯 metadata 比对、零逐章读盘；补扫完成后 main 会再做一次局部刷新把数字送进来 */
	wordsDriftCheck?: (story: string) => void;
}

const DASHBOARD_VIEW_TYPE = "articlewriter-dashboard";

/**
 * 仪表盘（v0.4.19+，文档区自绘视图，不再是弹窗）：
 * 一屏显示当前书状态（数字卡＋写作节奏＋全书体量条＋本章进度横条）、体检、码字柱状图与各卷聚合；不显示章节列表、不提供切换书籍、不含码字日历。
 * 入口＝写字台「小说状态」页双击书名行、书籍列表右键「打开仪表盘…」、命令 `dashboard`；在当前文档区新标签打开。
 * 切书/激活章节由 main.ts 遍历已打开视图调 `refresh()`，所以写字台切书后仪表盘立即换书。
 */
export class DashboardView extends ItemView {
	static readonly VIEW_TYPE = DASHBOARD_VIEW_TYPE;
	private src: DashboardSource;
	private snap: StatusSnapshot | null = null;
	private typing: StatusTyping | null = null;
	private docEl!: HTMLElement;
	private subEl!: HTMLElement;
	/** v0.4.24+ 头部强调色图标＝刷新入口（用户要求＝把「刷新」按钮的功能并到仪表盘前面的图标上） */
	private headIconEl: HTMLElement | null = null;
	/** v0.4.24+ 头部行容器＝「今日待办」横条的家（用户要求＝待办放到仪表盘那一行、底对齐） */
	private headEl: HTMLElement | null = null;
	private bodyEl!: HTMLElement;
	private typingEl: HTMLElement | null = null;
	/** v0.4.24+「写作节奏」行的宿主＝「码字统计」区块标题行（h2）末端挂位（用户要求＝连续写作那一行搬进标题行；10 秒刷新重画它） */
	private rhythmHostEl: HTMLElement | null = null;
	/** v0.4.24+「体检」tab 选中项（应要求＝章节体量/文档缺项两项 tab 化、chip 徽章形态挂区块标题行）＝会话内保持、不持久化 */
	private checkTab: "volume" | "gaps" = "volume";
	/** v0.4.21+「今日待办」横条（**v0.4.24+ 应要求从正文顶部搬进头部行**）＝重算上下文（码字 10 秒刷新时拿新 typing 重画）＋「今日码字」卡水位计用的日更额度 */
	private todoEl: HTMLElement | null = null;
	private todoCtx: { m: DashboardModel; h: DashboardChapterHealth; gaps: DashboardGap[] } | null = null;
	private dailyTarget = 0;
	/** 码字柱状图：粒度（日/周/月）在视图会话内保持；滚动位置自动刷新时保留，切书/换粒度回到今天居中（v0.4.24+ 起横轴含未来空桶） */
	private chartUnit: DashboardChartUnit = "day";
	private chartCreatedAt = "";
	private chartBook = "";
	private chartScrollEl: HTMLElement | null = null;
	private chartScrollLeft: number | null = null;
	private chartDragging = false;
	/** 区块折叠态（v0.4.19+，会话内保持不落盘）：key＝`db:<区块标题>` */
	private collapsedSections = new Set<string>();
	/** v0.4.19+ 底部三块缩略图的数据（全量刷新时读取，失败＝null＝该块给占位提示） */
	private rel: RelSnapshot | null = null;
	private scenes: SceneSnapshot | null = null;
	private tl: TlSnapshot | null = null;
	/** v0.4.21+ 「伏笔台账」条目（全量刷新时读；null＝未注入或读失败） */
	private fs: ForeshadowItem[] | null = null;
	/** v0.4.21+ 伏笔台账「只看待回收」筛选（视图会话内保持，不落盘） */
	private fsPendingOnly = false;
	/** v0.4.21+ 当前激活书名（回收按钮写回《伏笔.md》时按它定位书） */
	private activeName = "";
	/** v0.4.21+ 伏笔台账区块正文＋最近一次模型（点「回收」后就地重绘本块，不整页刷新） */
	private fsBody: HTMLElement | null = null;
	/** v0.4.24+ 伏笔台账标题行里的 meta 行宿主（「共 N 条 · 待回收…」＋筛选＋打开链接；v0.4.24+ 应要求从 body 顶部搬进标题 h2＝重绘每轮先 empty、h2 重建后按 isConnected 判旧） */
	private fsMetaEl: HTMLElement | null = null;
	private fsCtx: DashboardModel | null = null;
	/** v0.4.21+ 回收按钮写盘串行链（连点＝按点击顺序写，不互相覆盖） */
	private fsWrite: Promise<void> = Promise.resolve();
	/** v0.4.21+ 回收点击代次（连点时只让最后一次写盘回读重绘＝中间态不闪） */
	private fsGen = 0;
	private timer: number | null = null;
	private busy = false;
	private pending = false;

	constructor(leaf: WorkspaceLeaf, src: DashboardSource) {
		super(leaf);
		this.src = src;
	}

	getViewType(): string {
		return DASHBOARD_VIEW_TYPE;
	}

	getDisplayText(): string {
		return "仪表盘";
	}

	getIcon(): string {
		return "layout-dashboard";
	}

	async onOpen(): Promise<void> {
		this.contentEl.empty();
		this.contentEl.addClass("aw-db-view");
		this.docEl = this.contentEl.createDiv({ cls: "aw-db-doc" });
		this.renderHead();
		this.bodyEl = this.docEl.createDiv({ cls: "aw-db-body" });
		await this.refresh();
		// 码字柱状图（今天的桶）会随敲字走动：10 秒只刷码字统计块，不做全量字数扫描
		this.timer = window.setInterval(() => void this.refreshTyping(), 10_000);
	}

	async onClose(): Promise<void> {
		if (this.timer != null) {
			window.clearInterval(this.timer);
			this.timer = null;
		}
	}

	private renderHead(): void {
		const head = this.docEl.createDiv({ cls: "aw-db-view-head" });
		// v0.4.21+ 图标单独做成强调色方块＝头部一眼定位；v0.4.24+ 用户要求＝这块图标本身就是「刷新」入口
		//  （右侧那颗带文字的「刷新」按钮已删）＝整块可点（手型＋悬停提亮）、单击重读当前书状态与字数统计，
		//  刷新期间 svg 旋转给即时反馈；键盘 Enter/空格同样可触发（role=button＋tabindex）
		const icon = head.createDiv({ cls: "aw-db-view-icon is-clickable" });
		setIcon(icon, "layout-dashboard");
		icon.setAttribute("role", "button");
		icon.setAttribute("tabindex", "0");
		setTooltip(icon, "单击刷新：重新读取当前书状态与字数统计");
		const runRefresh = (): void => void this.refreshFromIcon();
		icon.addEventListener("click", runRefresh);
		icon.addEventListener("keydown", (ev: KeyboardEvent) => {
			if (ev.key !== "Enter" && ev.key !== " ") return;
			ev.preventDefault(); // 空格默认会滚动文档
			runRefresh();
		});
		this.headIconEl = icon;
		this.headEl = head;
		const text = head.createDiv({ cls: "aw-db-view-text" });
		text.createDiv({ text: "仪表盘", cls: "aw-db-view-title" });
		this.subEl = text.createSpan({ cls: "aw-db-view-sub" });
	}

	/** v0.4.24+ 头部图标触发的刷新：转圈动画覆盖「真正那一轮」刷新——
	 *  refresh() 在忙时只置 pending 立即返回，所以这里接着等 busy/pending 都清空再停转（动画不闪），
	 *  并保证最短 MIN_SPIN_MS 的可见时长（缓存全命中时刷新极快，没有最短时长会像「没反应」） */
	private async refreshFromIcon(): Promise<void> {
		const icon = this.headIconEl;
		const started = Date.now();
		icon?.addClass("is-refreshing");
		try {
			await this.refresh();
			while (this.busy || this.pending) await new Promise<void>((resolve) => window.setTimeout(resolve, 80));
			const rest = MIN_SPIN_MS - (Date.now() - started);
			if (rest > 0) await new Promise<void>((resolve) => window.setTimeout(resolve, rest));
		} finally {
			icon?.removeClass("is-refreshing");
		}
	}

	/** 全量刷新：快照（当前书详情/字数）＋码字统计；切书、打开视图、点头部图标（v0.4.24+ 原「刷新」按钮）都走这里 */
	async refresh(): Promise<void> {
		if (this.busy) {
			this.pending = true;
			return;
		}
		this.busy = true;
		try {
			const snap = await this.src.getSnapshot();
			let typing: StatusTyping | null = null;
			try {
				typing = await this.src.getTyping();
			} catch {
				typing = null; // 码字统计读失败不影响其余区块（该块给占位提示）
			}
			this.snap = snap;
			this.typing = typing;
			const activeName = snap.stories.find((s) => s.active)?.name;
			this.activeName = activeName ?? "";
			// v0.4.23+ 首显提速：持久化缓存命中＝四块直接渲染（三缩略图零读盘，重启后毫秒级首显）；未命中＝逐份现读＋全齐后回写缓存
			let bundle: DashboardAtlasBundle | null = null;
			const getAtlas = this.src.getAtlasBundle;
			if (activeName && getAtlas) bundle = await this.readOptional(() => getAtlas(activeName));
			if (bundle) {
				this.rel = bundle.rel;
				this.scenes = bundle.scenes;
				this.tl = bundle.tl;
				this.fs = bundle.fs;
			} else {
				// 同一刷新周期时间线只扫一遍——getTimeline 与 getScenes 的 eventTimes 原先各整读一遍 readTimelineDocs（数百章≈全章目录枚举×2＋全部《时间线》文件×2）
				let tlDocs: TimelineDocSource[] | undefined;
				const getTlDocs = this.src.getTimelineDocs;
				if (activeName && getTlDocs) {
					try {
						tlDocs = await getTlDocs(activeName);
					} catch {
						tlDocs = undefined; // 预读失败＝两份快照各自照旧自读，不拖垮整页
					}
				}
				this.rel = await this.readOptional(this.src.getRelationship);
				const getScenes = this.src.getScenes;
				this.scenes = getScenes ? await this.readOptional(() => getScenes(tlDocs)) : null;
				const getTl = this.src.getTimeline;
				this.tl = getTl ? await this.readOptional(() => getTl(tlDocs)) : null;
				const getFs = this.src.getForeshadows;
				this.fs = activeName && getFs ? await this.readOptional(() => getFs(activeName)) : null;
				// 回写缓存：四块全齐才存（任一块读失败＝null，存下去会把占位冻结进缓存）
				const storeAtlas = this.src.storeAtlasBundle;
				if (activeName && storeAtlas && this.rel && this.scenes && this.tl && this.fs) {
					void storeAtlas(activeName, { rel: this.rel, scenes: this.scenes, tl: this.tl, fs: this.fs });
				}
			}
			if (this.activeName) this.src.wordsDriftCheck?.(this.activeName); // v0.4.23+ 手动刷新＝后台字数漂移自检（补扫完成后 main 再局部刷新）
			this.renderBody();
		} catch (e) {
			this.snap = null;
			this.typing = null;
			this.rel = null;
			this.scenes = null;
			this.tl = null;
			this.fs = null;
			this.renderError(e);
		} finally {
			this.busy = false;
			if (this.pending) {
				this.pending = false;
				void this.refresh();
			}
		}
	}

	/** v0.4.23+ 局部刷新（字数写回后 main 调用）：只重读快照＋码字，复用上次缓存的关系/场景/时间线/伏笔数据重建 body——
	 *  敲字防抖写盘后数字卡/体量条/体检即时更新，且不为四份可选快照再读盘。与 refresh 共用 busy/pending 合并语义 */
	async refreshCounts(): Promise<void> {
		if (this.busy) {
			this.pending = true;
			return;
		}
		this.busy = true;
		try {
			const snap = await this.src.getSnapshot();
			try {
				this.typing = await this.src.getTyping();
			} catch {
				this.typing = null;
			}
			this.snap = snap;
			this.activeName = snap.stories.find((s) => s.active)?.name ?? "";
			this.renderBody();
		} catch (e) {
			this.snap = null;
			this.typing = null;
			this.renderError(e);
		} finally {
			this.busy = false;
			if (this.pending) {
				this.pending = false;
				void this.refresh();
			}
		}
	}

	/** 可选数据源读取（未注入或读失败一律 null＝该块给占位提示，绝不拖垮整页刷新） */
	private async readOptional<T>(fn?: () => Promise<T>): Promise<T | null> {
		if (!fn) return null;
		try {
			return await fn();
		} catch {
			return null;
		}
	}

	/** 只刷码字柱状图（10 秒定时器）：不重扫全书字数、不重建视图头部 */
	private async refreshTyping(): Promise<void> {
		if (!this.typingEl) return;
		if (this.chartDragging) return; // 正在拖图：本轮跳过，避免重建导致拖动中断（下个 10 秒再刷）
		try {
			this.typing = await this.src.getTyping();
		} catch {
			this.typing = null;
		}
		// v0.4.21+「今日待办」跟着码字走（今天进度在涨）＝同一 10 秒节拍用新 typing 重画（上下文＝上次全量刷新的 m/h/gaps）
		if (this.todoEl?.isConnected && this.todoCtx) this.fillTodo();
		this.renderTypingBlock();
	}

	/** v0.4.21+「今日待办」＝一行短指令（至多 3 条）＝先开张、再还欠账；文案全在 `buildDashboardTodo`（有单测），这里只渲染＋挂点击 */
	private fillTodo(): void {
		const el = this.todoEl;
		const ctx = this.todoCtx;
		if (!el || !ctx) return;
		el.empty();
		setIcon(el.createSpan({ cls: "aw-db-todo-icon" }), "list-checks");
		el.createSpan({ text: "今日待办", cls: "aw-db-todo-k" });
		// 今天读数用此刻的 typing（缓存 ctx.m.today 可能已滞后 10 秒）
		const t = this.typing;
		const today = t ? t.daily[t.todayKey] ?? null : ctx.m.today;
		const m = { ...ctx.m, today: today ? { chars: today.chars, activeMs: today.activeMs, pauseMs: today.pauseMs, segments: today.segments, live: today.live } : null };
		const items = buildDashboardTodo(m, ctx.h, ctx.gaps, t ? buildDashboardRhythm(t, Date.now()) : null);
		for (const it of items) {
			const chip = el.createSpan({ text: it.text, cls: `aw-db-todo-item is-${it.kind}` });
			if (it.chapterKey) this.bindChapterOpen(chip, it.chapterKey, "单击打开该章正文");
			else if (it.gapKey) {
				// 补登记条目＝点开对应面板去补（原来这条只有文字、点了没反应）
				const panel = this.gapPanel(it.gapKey);
				if (!panel) continue;
				chip.addClass("is-link");
				setTooltip(chip, `单击打开${PANEL_LABEL[panel]}面板`);
				chip.addEventListener("click", () => this.src.openPanel?.(panel));
			}
		}
		const more = [];
		if (this.dailyTarget <= 0) more.push("想按日更及格线追踪＝点「小说状态」的「今日码字」卡设额度");
		setTooltip(el, more.length ? more.join("\n") : "把体检／节奏／额度里已算好的欠账拼成短句＝先开张、再补最薄、再补登记");
	}

	/**
	 * v0.4.23+「写作周期」长条（用户要求＝《故事状态.md》记录开书到结束的计划、今日待办上方单独一块展示时间进度；
	 * **起点＝本书创建日（created_at）、终点＝plan_end**＝用户拍板只设一个结束时间）：
	 * 头部＝周期区间＋「时间进度 vs 全书进度」读数；中间＝时间条（填充＝已耗时占比，**落后时剩余时间段红色 bad 档**）；尾行＝第几天/剩余天数（或逾期提示）。
	 * 未设置/非法（终点缺失、创建日缺失、终点早于创建日）＝一行可点引导；整行可点＝弹「设置写作周期」输入（命令同一入口）。
	 */
	private renderPlanBar(m: DashboardModel): void {
		const plan = buildDashboardPlan(m.createdAt, m.planEnd, m.bookProgress, Date.now());
		const bookPct = `${String(Math.round(m.bookProgress * 100))}%`;
		const wrap = this.bodyEl.createDiv({ cls: "aw-db-plan" });
		const head = wrap.createDiv({ cls: "aw-db-plan-head" });
		setIcon(head.createSpan({ cls: "aw-db-plan-icon" }), "calendar-days");
		head.createSpan({ text: "写作周期", cls: "aw-db-plan-k" });
		if (!plan) {
			// v0.4.23+ 未设置（或区间非法）＝一行可点引导（入口常在，不然没设过的人永远找不到入口）；未注入回调＝只展示不给手型
			const hint = head.createSpan({ text: "未设置：点这里设定计划完结日（起点＝开书时间自动取；时间进度慢于全书进度时剩余时间段变红提醒）", cls: "aw-db-plan-note" });
			if (this.src.setWritingPlan) {
				wrap.addClass("is-clickable");
				hint.addClass("is-link");
				setTooltip(wrap, "单击设置写作周期（写入《故事状态.md》plan_end；起点＝本书创建时间）");
				wrap.addEventListener("click", () => this.src.setWritingPlan?.());
			}
			return;
		}
		head.createSpan({ text: `${plan.start} → ${plan.end}`, cls: "aw-db-plan-range" });
		if (plan.overdueDays > 0) {
			head.createSpan({ text: `已逾期 ${String(plan.overdueDays)} 天 · 全书进度 ${bookPct}${plan.behind ? " · 落后" : " · 已达成"}`, cls: plan.behind ? "aw-db-plan-num is-bad" : "aw-db-plan-num" });
		} else {
			const timePct = `${String(Math.round(plan.timeRatio * 100))}%`;
			head.createSpan({ text: `时间 ${timePct} · 全书进度 ${bookPct}${plan.behind ? " · 落后" : ""}`, cls: plan.behind ? "aw-db-plan-num is-bad" : "aw-db-plan-num" });
		}
		if (this.src.setWritingPlan) {
			wrap.addClass("is-clickable");
			setTooltip(wrap, `单击修改写作周期（起点＝开书日 ${plan.start}，当前终点 ${plan.end}；输入 0 取消）`);
			wrap.addEventListener("click", () => this.src.setWritingPlan?.());
			head.createSpan({ text: "改", cls: "aw-db-plan-edit" });
		}
		// 紧急色口径（v0.4.23+ 用户改口径＝红色渐变按落后幅度连续变化；**v0.4.24+ 整改＝整体加深**——
		//  原来起步 40%/65% 混色在暖色主题里几乎看不出来，起步提到 55%/80%＝轻微落后也一眼见红、lag≥0.4 封顶 90%/100%）：
		// 不落后＝槽中性、填充统一 tone-progress；落后＝槽红色渐变（浅→深），深浅随 lag 连续变化；
		// 已逾期还落后＝填充铺满 100% 槽的红露不出来，填充也改挂同一红色渐变（整条即「超期」本身）
		wrap.toggleClass("is-behind", plan.behind);
		wrap.toggleClass("is-overdue", plan.overdueDays > 0);
		if (plan.behind) {
			const intensity = Math.min(1, Math.max(0, plan.lag) / 0.4);
			wrap.style.setProperty("--plan-red-a", `${String(Math.round(55 + intensity * 35))}%`);
			wrap.style.setProperty("--plan-red-b", `${String(Math.round(80 + intensity * 20))}%`);
		}
		const track = wrap.createDiv({ cls: "aw-db-plan-track" });
		const fill = track.createDiv({ cls: "aw-db-plan-fill" });
		fill.style.width = `${(plan.timeRatio * 100).toFixed(2)}%`;
		const note = wrap.createDiv({ cls: "aw-db-plan-note is-tail" });
		if (plan.totalDays === 0) note.setText(plan.overdueDays > 0 ? "计划完结日就是当天" : "今天是计划完结日");
		else if (plan.overdueDays > 0) note.setText(`计划 ${plan.end} 完结，已超期 ${String(plan.overdueDays)} 天`);
		else note.setText(`第 ${String(plan.elapsedDays + 1)} / ${String(plan.totalDays + 1)} 天 · 距计划完结还有 ${String(plan.remainingDays)} 天`);
	}

	private renderError(e: unknown): void {
		if (!this.bodyEl) return;
		this.bodyEl.empty();
		this.typingEl = null;
		this.todoEl?.remove(); // v0.4.24+ 待办已搬进头部行＝正文清空带不走它，须显式移除（否则加载失败时头部还挂着旧待办）
		this.todoEl = null;
		this.rhythmHostEl?.empty(); // v0.4.24+ 节奏行同理（挂在「码字统计」标题行里）＝加载失败不留旧数
		this.rhythmHostEl = null;
		this.bodyEl.createDiv({ text: `加载失败：${e instanceof Error ? e.message : String(e)}`, cls: "aw-db-empty aw-db-error" });
	}

	private renderBody(): void {
		if (!this.bodyEl) return;
		this.bodyEl.empty();
		this.typingEl = null;
		this.todoEl?.remove(); // v0.4.24+ 待办挂在头部行、不随 bodyEl.empty() 消失＝每次重建正文前先摘掉旧节点
		this.todoEl = null;
		const snap = this.snap;
		if (!snap || !snap.workDir) {
			this.subEl.setText("");
			this.bodyEl.createDiv({ text: "尚未设置工作目录：请先执行「选择工作目录」命令。", cls: "aw-db-empty" });
			return;
		}
		const active = snap.stories.find((s) => s.active);
		// v0.4.24+ 应要求＝头部「仪表盘」下面的书名加黑：书名单独一个 span（`.aw-db-view-book`＝加粗＋正文色），「· 当前书」尾巴保持淡色小字
		this.subEl.empty();
		if (active) {
			this.subEl.createSpan({ text: active.title, cls: "aw-db-view-book" });
			this.subEl.createSpan({ text: " · 当前书" });
		} else this.subEl.setText("未激活小说");
		if (!active) {
			this.bodyEl.createDiv({ text: "尚未激活小说：在写字台「书籍列表」下拉框选择一本书。", cls: "aw-db-empty" });
			return;
		}
		const detail = snap.details[active.name];
		if (!detail) {
			this.bodyEl.createDiv({ text: `未能加载「${active.title}」的状态，请稍后点「刷新」重试。`, cls: "aw-db-empty" });
			return;
		}
		const model = buildDashboardModel(detail, this.typing);
		this.chartCreatedAt = model.createdAt;
		if (this.chartBook !== active.name) {
			this.chartBook = active.name;
			this.chartScrollLeft = null; // 切书＝回到今天居中（格内滚动位置不留到新书）
		}
		const health = buildDashboardChapterHealth(model.chapters, model.chapterTargetWords, model.chapterMinWords); // 一处算、两处用（数字卡副行＋「体检」块）；v0.4.23+ 第 3 参＝达标线（word_range 下限）
		const gaps = buildDashboardGaps(detail, model); // v0.4.21+ 一处算、两处用（「今日待办」＋「体检」文档缺项）
		// v0.4.23+「写作周期」长条（用户要求＝今日待办上方单独一块）：开书到计划完结的时间进度；落后于时间进度时剩余时间段红色告警
		this.renderPlanBar(model);
		// v0.4.21+「今日待办」横条＝视图顶部（不是可折叠区块；v0.4.23+ 起上方可再有「写作周期」条）；
		// **v0.4.24+ 应要求搬进头部「仪表盘」那一行（标题行右侧、底对齐，CSS＝`.aw-db-view-head .aw-db-todo`）**＝一进仪表盘先看到「今天该干嘛」；10 秒码字刷新会拿新 typing 重算（今天进度在走）
		this.todoCtx = { m: model, h: health, gaps };
		this.todoEl = (this.headEl ?? this.bodyEl).createDiv({ cls: "aw-db-todo" });
		this.fillTodo();
		this.dailyTarget = model.dailyTargetWords; // 柱图及格线与待办引导要用（额度不随 typing 变＝缓存即可）
		this.renderCurrent(model, health);
		this.renderChecks(model, gaps, health); // v0.4.21+「体检」＝章节体量点名＋三层文档缺项（缺什么一目了然，点行直达对应面板）
		this.renderTypingBlock(model); // v0.4.21+ 「写作进度」整块（两枚环）已删＝全书进度在数字卡、本章进度在体量条下面
		this.renderAtlas(); // v0.4.19+ 事件 / 场景 / 关系三块只读缩略图
		this.renderForeshadows(model); // v0.4.21+ 「伏笔台账」放最后一块＝《伏笔.md》全部条目按阅读序（只读；点条目打开埋设章）
	}

	/**
	 * 区块骨架（v0.4.19+ 可折叠）：点标题行开合，收起态只剩标题行。
	 * 折叠态存 `collapsedSections`（会话内保持）＝全量刷新重建区块后按 key 还原；10 秒定时刷新只重绘 body，不动这里的类。
	 */
	private section(title: string, iconName: string): HTMLElement {
		const key = `db:${title}`;
		const collapsed = this.collapsedSections.has(key);
		const sec = this.bodyEl.createDiv({ cls: "aw-db-section" });
		const head = sec.createEl("h2", { cls: "aw-db-sec-head" });
		const caret = head.createSpan({ cls: "aw-db-sec-caret", text: collapsed ? "▸" : "▾" });
		const icon = head.createSpan({ cls: "aw-db-sec-icon" });
		setIcon(icon, iconName);
		head.createSpan({ text: title, cls: "aw-db-sec-title" }); // v0.4.24+ 挂类＝「码字统计」标题行里的节奏块靠它 margin-right:auto 推到行尾
		sec.toggleClass("is-collapsed", collapsed);
		head.addEventListener("click", () => {
			const next = !this.collapsedSections.has(key);
			if (next) this.collapsedSections.add(key);
			else this.collapsedSections.delete(key);
			sec.toggleClass("is-collapsed", next);
			caret.setText(next ? "▸" : "▾");
		});
		return sec.createDiv({ cls: "aw-db-sec-body" });
	}

	/** v0.4.21+「小说状态」（**v0.4.24+ 应要求由「当前状态」改名**）＝图形化：徽章行＋**全书体量条（第一行）＋本章进度横条**＋数字卡＋当前位置（旧版是 7 行 kv 文字，`kv()` 已删） */
	private renderCurrent(m: DashboardModel, health: DashboardChapterHealth): void {
		const body = this.section("小说状态", "book-open");

		// v0.4.24+ 应要求＝书名行搬进区块标题行、紧跟「小说状态」标题（与「码字统计」的节奏行同一套路数）：
		// 宿主＝标题 h2（section() 的 DOM＝h2＋body div）；h2 挂 has-cur＝撤标题 span 的推挤 auto margin（书名紧跟标题不推去右端）；
		// 徽章/更新时间在标题行里整体缩小一档（CSS `.aw-db-sec-head .aw-db-cur-*`）；行内无可点条目＝不拦点击、空白处照样折叠
		const secHead = body.previousElementSibling;
		if (secHead && secHead.instanceOf(HTMLElement)) {
			secHead.classList.add("has-cur");
			const head = secHead.createDiv({ cls: "aw-db-cur-head" });
			// v0.4.24+ 宿主**不挂 stopPropagation**（应要求＝标题行的空白部分也要能点折叠）：行内只剩徽章与更新时间、没有可点条目，
			// 点击（含占满剩余宽的空白区）一律冒泡给 h2＝正常折叠/展开
			const chips = head.createDiv({ cls: "aw-db-chips" });
			if (m.genre) chips.createSpan({ text: m.genre, cls: "aw-db-chip" });
			if (m.writingStyle) chips.createSpan({ text: m.writingStyle, cls: "aw-db-chip is-alt" });
			head.createSpan({ text: `更新于 ${m.updatedAt ? formatLocalDateTime(m.updatedAt, true) : "-"}`, cls: "aw-db-cur-updated" });
		}

		// v0.4.21+ 应要求＝全书体量条提到「小说状态」的第一行（书名行下面第一块）＋本章进度横条仍紧跟其后＝两根条不拆开
		this.renderStructureBar(body, m);
		this.renderChapterBar(body, m); // v0.4.21+ 体量条下面＝本章进度横条（「写作进度」环块已删）

		// 数字卡＝四枚大数字（v0.4.22+ 顺序＝全书进度 / 章节数 / 今日码字 / 总字数），窄屏自动换行
		const rhythm = buildDashboardRhythm(this.typing, Date.now()); // v0.4.21+ 写作节奏＋完成度预测（都只吃《码字记录.md》的按天聚合＝零额外读盘）
		// v0.4.23+ 四枚卡片带进度图形（替代 v0.4.22 的横条）；**v0.4.24+ 用户选定方案 A＝「一义一形」**（点阵/水位计/半圆表盘，全书进度那枚应要求保留圆环）：口径全在纯函数 `buildDashboardCardMeters`，
		// 「总字数」卡分母＝含标点字数（表盘填充弧＝不含标点 ÷ 含标点＝纯文字占比）；分母不成立（无目标/无额度/含标点未同步）＝只画空槽
		const meters = buildDashboardCardMeters(m, health);
		const tiles = body.createDiv({ cls: "aw-db-tiles" });
		// v0.4.22+ 用户要求＝「总字数」挪到最后；**v0.4.24+ 应要求再挪＝「总字数」放到第二位、其余依次后移**＝顺序＝全书进度 → 总字数 → 章节数 → 今日码字
		// （「全书进度」的百分比不封顶（与「本章进度」横条同一口径＝不撒谎）；副标题挂目标字数＋「按近期日均还要多少天」（F））
		const pct = `${String(Math.round(m.bookProgress * 100))}%`;
		const pSub = this.progressSub(m, rhythm);
		this.tile(tiles, "全书进度", pct, pSub, "progress",
			this.tileTip("全书进度", pct, pSub, meters.progress
				? m.bookTargetExplicit
					? "圆环＝总字数 ÷ 全书计划总字数（《故事状态.md》book_words 计划值；命令「设置全书计划总字数」可改），超过 100% 填满"
					: "圆环＝总字数 ÷ 全书目标（章数 × 每章目标），超过 100% 填满"
				: "没设计划总字数、也没有每章目标＝算不出全书目标，这张卡不画进度环（命令「设置全书计划总字数」可设）"),
			meters.progress,
			// v0.4.23+ 用户要求＝仪表盘上给计划总字数一个配置位＝整卡可点（与「今日码字」卡、「写作周期」条同一套「可点＝重新设置」模式）
			this.src.setBookWords ? () => this.src.setBookWords?.() : undefined);
		// v0.4.23+「总字数」卡（用户要求＝显示「含标点字数」和「不含标点字数」的比值）＝填充分母用含标点字数：
		// v0.4.24+ 形状＝半圆表盘：填充弧＝不含标点 ÷ 含标点＝纯文字占比（两者差额＝标点/符号数）；副行把两个数都报出来；含标点字数未同步（旧状态文档）＝只画空弧
		const totalSub = m.totalChars != null
			? `不含标点 ${m.totalWords.toLocaleString()} · 含标点 ${m.totalChars.toLocaleString()} 字`
			: "含标点字数待同步";
		this.tile(tiles, "总字数", m.totalWords.toLocaleString(), totalSub, "chars",
			this.tileTip("总字数", m.totalWords.toLocaleString(), totalSub, meters.total
				? "半圆表盘＝不含标点字数 ÷ 含标点字数（纯文字占比；两数之差＝标点/符号数）\n大数字＝不含标点字数"
				: "含标点字数还没同步（插件启动后的字数漂移自检会自动补扫，保存一次正文也会刷新）＝这张卡暂不画填充弧"),
			meters.total);
		// v0.4.21+ 副行改报「达标 / 未达标章数」＝直接回答「这些章里有几章够字数」；没设每章目标才退回卷数／未归卷口径
		const countSub = health.metCount != null && health.unmetCount != null
			? `达标 ${String(health.metCount)} 章 · 未达标 ${String(health.unmetCount)} 章`
			: m.useVolumes
				? `${String(m.volumes.length)} 卷${m.unassignedChapters ? ` · ${String(m.unassignedChapters)} 章未归卷` : ""}`
				: "无卷模式";
		this.tile(tiles, "章节数", `${String(m.chapterCount)} 章`, countSub, "count",
			[health.metCount != null ? this.countTip(m, health) : "", meters.count
				? `点阵＝达标率（达标章数 ÷ 估算总章数 ${String(plannedChapterTotal(m.bookTargetWords, m.chapterTargetWords))} 章，点亮格数按比例；达标＝字数 ≥ word_range 下限；估算总章数＝全书目标 ÷ 每章目标中值，设了「全书计划总字数」就按它估）`
				: "没有每章目标＝谈不上达标，这张卡点阵全暗"].filter(Boolean).join("\n"),
			meters.count);
		const todaySub = m.today ? `码字 ${durText(m.today.activeMs)}${m.today.live ? "（进行中）" : ""}` : "今天还没有记录";
		// v0.4.24+ 应要求＝日更额度的设置入口搬到这里（原「码字统计」的「每日额度」横条已删）＝整卡可点弹设置（与「全书进度」卡同一套模式）；
		// 水位计分母＝日更及格线（与柱图橙虚线同源）＝这根管就是额度的可视化，设置口放它身上最顺
		this.tile(tiles, "今日码字", m.today ? m.today.chars.toLocaleString() : "0", todaySub, "today",
			this.tileTip("今日码字", m.today ? m.today.chars.toLocaleString() : "0", todaySub,
				m.dailyTargetWords > 0
					? `水位计＝今日码字 ÷ 日更及格线 ${resolveDailyPassWords(m.dailyTargetWords).toLocaleString()} 字（管口橙虚线＝及格线，与柱状图橙色虚线同源：设了日更额度取 daily_words）`
					: `还没设日更额度＝水位计按默认及格线 ${String(DEFAULT_DAILY_WORDS)} 字画（单击这张卡设一个，如 4000）`),
			meters.today,
			this.src.setDailyTarget ? () => this.src.setDailyTarget?.() : undefined);
		// v0.4.21+ 全局美化＝删掉独立的「当前位置」一行：章名与「字数/目标」在上面的「本章进度」行里已经写过一遍（同一屏出现两遍＝噪音），卷名并进本章进度那行
	}

	/** 卡片 tip＝标签＋读数＋副行＋（有进度环时）环口径一行（四枚卡共用同一措辞结构） */
	private tileTip(k: string, v: string, sub: string, bar?: string): string {
		return [`${k} ${v}`, sub, bar].filter(Boolean).join("\n");
	}

	/** 「全书进度」卡的小字＝目标字数（v0.4.23+ book_words 计划值时标「计划目标」）＋（有近期日均时）按日均还要多少天到目标 */
	private progressSub(m: DashboardModel, rhythm: DashboardRhythm | null): string {
		if (m.bookTargetWords <= 0) return "暂无全书目标";
		const target = `${m.bookTargetExplicit ? "计划目标" : "目标"} ${m.bookTargetWords.toLocaleString()} 字`;
		const fc = buildDashboardForecast(m.totalWords, m.bookTargetWords, rhythm?.avg14 ?? 0);
		if (fc.days === 0) return `${target} · 已达目标`;
		if (fc.days == null) return target; // 近 14 天没写＝不猜
		return `${target} · 按 14 天日均约 ${formatForecastDays(fc.days)}`;
	}

	/** 「章节数」卡的 tip＝达标口径说清楚（目标是多少、未达标里有多少是压根没正文的）＝避免只剩两个数字看不懂 */
	private countTip(m: DashboardModel, h: DashboardChapterHealth): string {
		const lines = [`达标线＝每章 ${m.chapterMinWords.toLocaleString()} 字（《故事状态.md》word_range 下限；中值 ${m.chapterTargetWords.toLocaleString()} 字用于本章进度与体量条）`];
		lines.push(`达标 ${String(h.metCount ?? 0)} 章＝字数 ≥ 达标线`);
		lines.push(`未达标 ${String(h.unmetCount ?? 0)} 章＝字数 < 达标线（其中 ${String(h.belowTargetCount)} 章有字但不够、${String(h.emptyCount)} 章还没有正文）`);
		if (m.useVolumes) lines.push(`本书 ${String(m.volumes.length)} 卷${m.unassignedChapters ? ` · ${String(m.unassignedChapters)} 章未归卷` : ""}`); // 副行让位给达标数＝卷数收进 tip
		return lines.join("\n");
	}

	/** v0.4.21+「写作节奏」一行＝连续写作天数 / 近 14 天日均 / 距上次动笔 / 有字天数（没有任何码字记录＝整行不画）。**渲染位置＝「码字统计」区块标题行末端**（v0.4.24+ 应要求从块顶部再上搬＝与标题同一行、放不下自动换行回左缘；数据跟柱状图同源，10 秒定时刷新一起重绘） */
	private renderRhythm(parent: HTMLElement, rhythm: DashboardRhythm | null): void {
		if (!rhythm) return;
		const row = parent.createDiv({ cls: "aw-db-rhythm" });
		const since = rhythm.daysSinceLast;
		const items: Array<[string, string, "good" | "warn" | ""]> = [
			["连续写作", `${String(rhythm.streak)} 天`, rhythm.streak >= 3 ? "good" : ""],
			["近 14 天日均", `${rhythm.avg14.toLocaleString()} 字`, ""],
			["距上次动笔", since == null ? "—" : since === 0 ? "今天" : `${String(since)} 天`, since != null && since >= 3 ? "warn" : ""],
			["有字天数", `${String(rhythm.activeDays)} 天`, ""],
		];
		for (const [k, v, tone] of items) {
			const it = row.createSpan({ cls: `aw-db-rhythm-item${tone ? ` is-${tone}` : ""}` });
			it.createSpan({ text: k, cls: "aw-db-rhythm-k" });
			it.createSpan({ text: v, cls: "aw-db-rhythm-v" });
		}
		setTooltip(row, `连续写作＝从今天往前数连续有字的天数（今天还没写不算断）；日均按自然日计（没写的天算 0）；有字天数＝《码字记录.md》里有净增字数的天数合计`);
	}

	/** v0.4.21+「体检」＝章节体量点名（最短/最长／未达目标／写薄了）＋三层文档缺项清单（缺哪几处、点行直达对应面板）；gaps 由 renderBody 一处算。
	 *  v0.4.24+ 应要求＝「章节体量／文档缺项」两项用 tab 展示（分段选择器＝与柱状图日/周/月按钮同一套路数）：
	 *  选中项会话内记住（`checkTab`）、「文档缺项」tab 带缺项数小徽标（0＝不带）；两 pane 常建、隐的那个挂 `is-hidden` */
	private renderChecks(m: DashboardModel, gaps: DashboardGap[], h: DashboardChapterHealth): void {
		const body = this.section("体检", "clipboard-check");

		const chap = body.createDiv({ cls: "aw-db-check-group" });
		chap.toggleClass("is-hidden", this.checkTab !== "volume");
		this.renderCheckVolume(chap, m, h);
		const doc = body.createDiv({ cls: "aw-db-check-group" });
		doc.toggleClass("is-hidden", this.checkTab !== "gaps");
		this.renderCheckGaps(doc, gaps);

		// v0.4.24+ 应要求＝tab 搬进「体检」区块标题行（与「小说状态」标题行的徽章同一套路数）：
		// 宿主＝标题 h2、挂 has-cur 类＝徽章紧跟标题不推去右端；两枚 chip＝「玄幻仙侠」同款描边徽章（选中＝强调色描边、未选＝弱化描边 is-alt），点击切换；
		// 容器 click stopPropagation＝点 chip 不误触折叠；标题行拿不到（异常路径）＝回落挂 body 顶部
		const secHead = body.previousElementSibling;
		const tabs = secHead && secHead.instanceOf(HTMLElement)
			? (secHead.classList.add("has-cur"), secHead.createDiv({ cls: "aw-db-check-tabs" }))
			: body.createDiv({ cls: "aw-db-check-tabs" });
		tabs.addEventListener("click", (ev) => ev.stopPropagation());
		const entries: Array<{ key: "volume" | "gaps"; btn: HTMLElement; pane: HTMLElement }> = [];
		const addTab = (key: "volume" | "gaps", label: string, badge: number): void => {
			const btn = tabs.createSpan({ cls: `aw-db-chip is-tab${this.checkTab === key ? "" : " is-alt"}` });
			btn.setText(label);
			if (badge > 0) btn.createSpan({ text: ` ${String(badge)}`, cls: "aw-db-check-tab-n" });
			btn.addEventListener("click", () => {
				if (this.checkTab === key) return;
				this.checkTab = key;
				for (const e of entries) {
					e.btn.toggleClass("is-alt", e.key !== key);
					e.pane.toggleClass("is-hidden", e.key !== key);
				}
			});
			entries.push({ key, btn, pane: key === "volume" ? chap : doc });
		};
		addTab("volume", "章节体量", 0);
		addTab("gaps", "文档缺项", gaps.length);
		if (tabs.parentElement === body) body.prepend(tabs); // 回落路径＝挂回 body 最前
	}

	/** 「章节体量」pane＝最短/最长点名行＋药丸组（原「体检」上半段的原样拆出） */
	private renderCheckVolume(chap: HTMLElement, m: DashboardModel, h: DashboardChapterHealth): void {
		const line = chap.createDiv({ cls: "aw-db-check-line" });
		if (!m.chapterCount) {
			line.createSpan({ text: "还没有章节", cls: "aw-db-check-part" }); // 新书＝不摆一串 0，也不给「各章都达到目标」这种空话
		} else {
			if (h.shortest) this.chapterPart(line, "最短", h.shortest);
			if (h.longest && h.longest.key !== h.shortest?.key) this.chapterPart(line, "最长", h.longest);
			const chips = chap.createDiv({ cls: "aw-db-check-chips" });
			const chip = (text: string, tone: "warn" | "bad" | "ok") => chips.createSpan({ text, cls: `aw-db-check-chip is-${tone}` });
			if (m.chapterTargetWords > 0) {
				// 「N 章未达目标」不再重复：那个数已经在「章节数」数字卡副行＝这里只报更细的（不足一半／点名最薄）
				if (h.thinCount) chip(`${String(h.thinCount)} 章不足目标一半`, "bad");
				if (h.thinChapters.length) {
					// 点名最薄的至多三章＝每段章名各自可点＝直接打开那一章正文（点了就能改）
					const names = chips.createSpan({ cls: "aw-db-check-chip is-names" });
					names.appendText("最薄 ");
					h.thinChapters.forEach((ref, i) => {
						if (i) names.appendText("、");
						this.chapterLink(names, ref.key, `第${String(ref.num)}章 ${ref.title || "未命名"}`);
					});
				}
			}
			if (h.emptyCount) chip(`${String(h.emptyCount)} 章还没有正文`, "bad");
			if (!chips.children.length) chip("各章都达到目标", "ok");
		}
	}

	/** 「文档缺项」pane＝三层缺项清单（原「体检」下半段的原样拆出；齐备＝绿色一行带 ✓） */
	private renderCheckGaps(doc: HTMLElement, gaps: DashboardGap[]): void {
		if (!gaps.length) {
			// v0.4.21+ 全局美化＝「齐备」不再用虚线框（虚线在本视图＝缺数据的语义）＝改绿色一行带 ✓
			const ok = doc.createDiv({ cls: "aw-db-check-ok is-good" });
			setIcon(ok.createSpan({ cls: "aw-db-check-ok-icon" }), "check");
			ok.appendText("书 / 卷 / 章三层文档齐备，没有缺项。");
			return;
		}
		for (const g of gaps) this.gapRow(doc, g);
	}

	/** 一行「最短/最长 第N章 标题 · X 字」＝整段可点＝打开该章正文 */
	private chapterPart(parent: HTMLElement, label: string, ref: DashboardChapterRef): void {
		const el = parent.createSpan({ text: `${label} 第${String(ref.num)}章 ${ref.title || "未命名"} · ${ref.words.toLocaleString()} 字`, cls: "aw-db-check-part" });
		this.bindChapterOpen(el, ref.key);
	}

	/** 药丸里的一段可点章名 */
	private chapterLink(parent: HTMLElement, chapterKey: string, text: string): HTMLElement {
		const el = parent.createSpan({ text, cls: "aw-db-chapter-link" });
		this.bindChapterOpen(el, chapterKey);
		return el;
	}

	/** 挂「单击打开该章正文」＝与「本章进度」横条同一打开口径（main.ts 按章 key 找正文文件）；未注入则不挂交互、也不给手型。`tip` 让各处复用同一件、tooltip 各自不同 */
	private bindChapterOpen(el: HTMLElement, chapterKey: string, tip: string = "单击打开该章正文"): void {
		if (!this.src.openChapter) {
			el.addClass("is-plain");
			return;
		}
		el.addClass("is-link");
		setTooltip(el, tip);
		el.addEventListener("click", (ev) => {
			ev.stopPropagation(); // 缺项行整行另有动作（打开对应面板）＝点章名时不串味
			this.src.openChapter?.(chapterKey);
		});
	}

	/** 文档缺项 key → 可打开的常驻面板（「体检」行与「今日待办」的补登记条目共用这一份映射） */
	private gapPanel(key: string): DashboardPanelKind | null {
		if (key.includes("scene")) return "scene";
		if (key.includes("rel")) return "relationship";
		if (key.includes("timeline")) return "timeline";
		return null;
	}

	/** 缺项一行＝标签＋「缺 N 处」＋点名（章名各自可点＝打开该章正文）；标签区单击＝打开对应面板 */
	private gapRow(parent: HTMLElement, g: DashboardGap): void {
		const panel = this.gapPanel(g.key);
		const row = parent.createDiv({ cls: `aw-db-check-row${panel ? " is-actionable" : ""}` });
		row.createSpan({ text: g.label, cls: "aw-db-check-k" });
		if (g.items.length) row.createSpan({ text: `${String(g.items.length)} 处`, cls: "aw-db-check-v" }); // 没有点名单元的缺项（如「还没有引言」）＝不报「0 处」
		const shown = g.items.slice(0, 3);
		if (shown.length) {
			const names = row.createDiv({ cls: "aw-db-check-names" });
			shown.forEach((it, i) => {
				if (i) names.appendText("、");
				if (it.key) this.chapterLink(names, it.key, it.label);
				else names.createSpan({ text: it.label }); // 卷级/引言缺项没有「打开某一章」的落点＝纯文字（原来挂了个不存在的类）
			});
			const rest = g.items.length - shown.length;
			if (rest > 0) names.appendText(` …（共 ${String(g.items.length)} 处）`);
		}
		const all = g.items.map((it) => it.label).join("、");
		setTooltip(row, [all ? all : "", panel ? "单击标签区打开" + PANEL_LABEL[panel] + "面板" : ""].filter(Boolean).join(" · ") || g.label);
		if (!panel) return;
		row.addEventListener("click", () => this.src.openPanel?.(panel));
	}

	/** 数字卡：小标签（前置色点）＋**形状区（v0.4.24+「一义一形」＝按 tone 分派专属形状，见 `renderTileShape`）**＋可选小字说明（四枚共用同一结构＝flex 平分/换行，`tone` 换色点/数字强调色并决定形状） */
	private tile(parent: HTMLElement, k: string, v: string, sub: string, tone: "chars" | "count" | "today" | "progress", tip?: string, meter?: DashboardProgress | null, edit?: () => void): void {
		const t = parent.createDiv({ cls: `aw-db-tile is-tone-${tone}` });
		const lab = t.createDiv({ cls: "aw-db-tile-k" });
		lab.createSpan({ cls: "aw-db-tile-dot" });
		lab.appendText(k);
		// v0.4.24+ 形状区＝「一义一形」（用户选定方案 A；**全书进度那枚用户要求改回 v0.4.23 圆环**）：按 tone 分派＝全书进度圆环/章节数点阵/今日码字水位计/总字数半圆表盘
		this.renderTileShape(t, tone, v, meter ?? null);
		if (sub) t.createDiv({ text: sub, cls: "aw-db-tile-sub" });
		// v0.4.23+ 可编辑入口（用户要求＝在仪表盘上给计划总字数一个配置位）＝整卡可点＋标签行尾「改」小徽标（与「今日码字」卡、「写作周期」条同一套模式）
		let fullTip = tip ?? (sub ? `${k} ${v}\n${sub}` : `${k} ${v}`);
		if (edit) {
			t.addClass("is-clickable");
			lab.createSpan({ text: "改", cls: "aw-db-tile-edit" });
			fullTip += "\n单击＝重新设置";
			t.addEventListener("click", () => edit());
		}
		// 副行最多两行（超出＝省略号）＝卡高一致；完整文案挂 tip
		if (fullTip) setTooltip(t, fullTip);
	}

	/** v0.4.24+ 数字卡形状分派＝「一义一形」（用户选定方案 A＝美化四枚圆环、分别用其它形状展示；
	 *  **全书进度那枚用户要求改回 v0.4.23 圆环**、其余三枚换新形状）：章节数＝点阵格 · 今日码字＝水位计 · 总字数＝半圆表盘。
	 *  配色沿用旧环口径：填充＝本卡自己的 tone（`--aw-db-tile-tone`，与大数字同色；圆环那枚仍走 `--aw-db-bar-fill` 统一色）、槽＝`--aw-db-bar-rest`（本章进度条浅色）；
	 *  `meter` 为 null（分母不成立）＝只画空槽（空环/全暗点阵/空管/空弧），数字与副行照旧 */
	private renderTileShape(t: HTMLElement, tone: "chars" | "count" | "today" | "progress", v: string, meter: DashboardProgress | null): void {
		switch (tone) {
			case "progress":
				this.tileRingShape(t, v, meter);
				break;
			case "count":
				this.tileMatrixShape(t, v, meter);
				break;
			case "today":
				this.tileTubeShape(t, v, meter);
				break;
			case "chars":
				this.tileDialShape(t, v, meter);
				break;
		}
	}

	/** 大数字字号按读数长度分档＝「1,234,567」九字符也塞得进各自形状（环没了、分档规则沿用） */
	private tileVClass(v: string): string {
		return v.length >= 9 ? "aw-db-tile-v is-len-xl" : v.length >= 7 ? "aw-db-tile-v is-len-l" : "aw-db-tile-v";
	}

	/** v0.4.24+ ①「全书进度」＝保留 v0.4.23 圆环进度（用户要求＝改回去；其余三枚换新形状）。
	 *  SVG 槽环＋填充弧，`pathLength="100"` 归一化＝dashoffset 直接按百分比算（沿用已验收几何）；大数字居中在环里、按读数长度分档缩字号 */
	private tileRingShape(t: HTMLElement, v: string, meter: DashboardProgress | null): void {
		const shape = t.createDiv({ cls: "aw-db-tile-shape is-ring" });
		const ring = shape.createDiv({ cls: "aw-db-tile-ring" });
		const svg = ring.createSvg("svg", { cls: "aw-db-tile-ring-svg", attr: { viewBox: "0 0 120 120", "aria-hidden": "true" } });
		svg.createSvg("circle", { cls: "aw-db-tile-ring-track", attr: { cx: "60", cy: "60", r: "52" } });
		if (meter) {
			svg.createSvg("circle", {
				cls: "aw-db-tile-ring-fill",
				attr: { cx: "60", cy: "60", r: "52", pathLength: "100", "stroke-dasharray": "100", "stroke-dashoffset": (100 - meter.fill * 100).toFixed(2) },
			});
		}
		ring.createDiv({ text: v, cls: this.tileVClass(v) });
	}

	/** v0.4.24+ ②「章节数」＝点阵格（10×3＝30 枚小圆角方块）：章是离散计数＝「点亮几格」表达达标率（达标章÷估算总章数），
	 *  越接近计划灯越亮；meter=null（没有每章目标）＝全暗＝空态 */
	private tileMatrixShape(t: HTMLElement, v: string, meter: DashboardProgress | null): void {
		const shape = t.createDiv({ cls: "aw-db-tile-shape is-matrix" });
		shape.createDiv({ text: v, cls: this.tileVClass(v) });
		const grid = shape.createDiv({ cls: "aw-db-matrix" });
		const lit = meter ? Math.round(meter.fill * TILE_MATRIX_CELLS) : 0;
		for (let i = 0; i < TILE_MATRIX_CELLS; i++) {
			grid.createDiv({ cls: i < lit ? "aw-db-matrix-cell is-lit" : "aw-db-matrix-cell" });
		}
	}

	/** v0.4.24+ ③「今日码字」＝竖立「水位计」：今日任务＝把水加满；管口一条橙色虚线＝日更及格线
	 *  （与柱状图橙虚线同源同色 `--aw-db-color-pass`）；水位漫过及格线＝管口亮光环（is-reached）；右侧小字报及格线值＝一眼知道「还差多少到顶」 */
	private tileTubeShape(t: HTMLElement, v: string, meter: DashboardProgress | null): void {
		const shape = t.createDiv({ cls: "aw-db-tile-shape is-tube" });
		const tube = shape.createDiv({ cls: "aw-db-tube" });
		if (meter?.reached) tube.addClass("is-reached");
		tube.createDiv({ cls: "aw-db-tube-cap" });
		if (meter) {
			tube.createDiv({ cls: "aw-db-tube-fill", attr: { style: `height: ${(meter.fill * 100).toFixed(2)}%` } });
		}
		const side = shape.createDiv({ cls: "aw-db-tube-side" });
		side.createDiv({ text: v, cls: this.tileVClass(v) });
		if (meter) side.createDiv({ text: `及格线 ${meter.target.toLocaleString()} 字`, cls: "aw-db-tube-note" });
	}

	/** v0.4.24+ ④「总字数」＝半圆仪表盘（gauge）：占比＝表盘读数；填充弧＝纯文字占比（不含标点 ÷ 含标点），
	 *  `pathLength="100"` 归一化＝dashoffset 直接按百分比算（沿用旧环已验收几何）；大数字坐在弧心底部居中 */
	private tileDialShape(t: HTMLElement, v: string, meter: DashboardProgress | null): void {
		const shape = t.createDiv({ cls: "aw-db-tile-shape is-dial" });
		const svg = shape.createSvg("svg", { cls: "aw-db-dial-svg", attr: { viewBox: "0 0 120 66", "aria-hidden": "true" } });
		svg.createSvg("path", { cls: "aw-db-dial-track", attr: { d: DIAL_ARC_PATH } });
		if (meter) {
			svg.createSvg("path", {
				cls: "aw-db-dial-fill",
				attr: { d: DIAL_ARC_PATH, pathLength: "100", "stroke-dasharray": "100", "stroke-dashoffset": (100 - meter.fill * 100).toFixed(2) },
			});
		}
		shape.createDiv({ text: v, cls: this.tileVClass(v) });
	}

	/**
	 * v0.4.21+「全书体量」条（B＋C）＝一根横条看全书结构：
	 * 段＝卷（宽＝该卷字数占比、当前卷描边、未归卷段单独着色）／格＝章（宽＝该章字数占比、深浅＝字数 vs 每章目标）／
	 * 段内小三角＝当前章位置；上方一行同名标签按同一占比排布＝段名可读又能截断。几何全在 `buildDashboardStructure`（有单测）。
	 * **v0.4.24+ 应要求＝「卷状态」区块并入本条**：有卷时每卷加一圈带边框的「卷格子」包住章格子（`is-frame`，悬停边框＝卷名/章数/字数/占全书%），
	 * 最窄卷格＝与条同高的方形（CSS `min-width: var(--aw-db-struct-h)`）；`renderVolumes`/`volumeRow` 已删。
	 */
	private renderStructureBar(parent: HTMLElement, m: DashboardModel): void {
		const st = buildDashboardStructure(m);
		if (!st.segments.length) return; // 新书一章都没有＝不画条（数字卡已说明状态）
		const wrap = parent.createDiv({ cls: "aw-db-struct" });
		// 格子极窄时（几百章）每格 1px 内描边＝整条变梳齿＝密集模式撤掉格间细线（段间 6px 缝仍在＝卷的边界照样读得出）
		wrap.toggleClass("is-dense", m.chapterCount > 48);
		// v0.4.24+ 稀疏模式：章少＝章格等宽且横向铺满全条（见 STRUCT_SPARSE_CELLS 注释）；与 is-dense 互斥（≤20 vs >48）
		const sparse = m.chapterCount > 0 && m.chapterCount <= STRUCT_SPARSE_CELLS;
		wrap.toggleClass("is-sparse", sparse); // 等宽均分写在 CSS（`.is-sparse .aw-db-struct-cell`＝no-static-styles-assignment 不许内联静态 flex）
		// v0.4.21+ 全局美化＝说明文字拆「标题＋一句短提示」并限一行，完整口径挪进 tip；
		// v0.4.24+ 应要求再改＝「段＝卷 · 格＝章…」那句删掉（完整口径 tip 里都有），四档颜色图例从条底下上搬进标题行、紧跟「全书体量」
		const cap = wrap.createDiv({ cls: "aw-db-struct-cap" });
		cap.createSpan({ text: "全书体量", cls: "aw-db-struct-cap-k" });
		const legend = cap.createDiv({ cls: "aw-db-struct-legend" });
		for (const [cls, text] of [["is-empty", "未写"], ["is-short", "未达目标"], ["is-done", "达标"], ["is-over", "超两倍"]] as [string, string][]) {
			const item = legend.createSpan({ cls: "aw-db-struct-leg-item" });
			item.createSpan({ cls: `aw-db-struct-leg-swatch ${cls}` });
			item.appendText(text);
		}
		setTooltip(cap, "全书体量条：一段＝一卷、段宽＝该卷字数占全书的比例；有卷时每卷一圈带边框的「卷格子」包住里面的章格子（鼠标放在边框上＝该卷的卷名／章数／字数／占全书比例，原「卷状态」区块已并入这里）、最窄的卷格也与高度同宽。段内每格＝一章（格宽＝该章字数占比；章很少时＝等宽方格，字数状态看颜色）、格子深浅＝本章字数对比每章达标线（**word_range 下限**、与「章节数」卡达标判定同一口径；未写／未达线／达标／超两倍四档）、小三角＝当前章位置。未归卷章节排最前、画成灰段；空卷也画＝没有格子的方形空格子（宽＝条高），悬停边框看卷信息。");
		// 只有一段（无卷模式／只有一卷）＝标签行写的就是条本身的意思（「全书」），撤掉一行
		const showLabels = st.segments.length > 1;
		const labels = showLabels ? wrap.createDiv({ cls: "aw-db-struct-labels" }) : null;
		const bar = wrap.createDiv({ cls: "aw-db-struct-bar" });
		for (const seg of st.segments) {
			const grow = (seg.share * 1000).toFixed(3);
			// v0.4.24+ 卷格子＝有卷时每卷一圈边框包住章格子（无卷模式的 flat 段与未归卷灰段不加框）；
			// tip 增补「占全书%·当前卷」＝原「卷状态」区块的信息并入悬停（用户要求＝合并进格子）
			const framed = seg.kind === "volume";
			const tip = `${seg.label} · ${String(seg.chapterCount)} 章 · ${seg.words.toLocaleString()} 字 · 占全书 ${String(Math.round(seg.share * 100))}%${framed && seg.active ? " · 当前卷" : ""}`; // 标签与色块共用同一份 tip
			// 稀疏模式＝段/标签按章数分宽（卷格长度按里面内容算、横向铺满全条）；章多＝按字数占比
			const segGrow = sparse ? String(Math.max(seg.chapterCount, 1)) : grow;
			const lb = labels ? labels.createDiv({ cls: `aw-db-struct-label${seg.active ? " is-current" : ""}` }) : null;
			if (lb) {
				lb.style.flexGrow = segGrow;
				// 段太窄就不写段名（写进去＝省略号只剩一个残字符、看着像乱码）；条上的色块＋悬停 tip 仍然认得出来
				if (seg.share >= STRUCT_LABEL_MIN_SHARE) lb.setText(seg.label);
				setTooltip(lb, tip);
			}
			const s = bar.createDiv({ cls: `aw-db-struct-seg${framed ? " is-frame" : ""}${seg.kind === "ungrouped" ? " is-ungrouped" : ""}${seg.active ? " is-current" : ""}` });
			s.style.flexGrow = segGrow;
			setTooltip(s, tip);
			for (const cell of seg.cells) {
				const c = s.createDiv({ cls: `aw-db-struct-cell is-${cell.heat}${cell.active ? " is-current" : ""}` });
				// v0.4.24+ 稀疏模式＝**等宽方格**（整改：格宽＝字数占比的旧语义在章少时翻车——5 字的章占比 0.1%＝
				// 150px 段里只剩 0.1px 的隐形细丝、「5 章」只露 3 块）：等宽＝点阵格语言，字数状态由颜色深浅＋tip 承担；
				// 三轮整改＝`.is-sparse` 下 CSS `flex:1 1 0` 均分卷格全宽（原封顶 30px 靠左＝右侧留空，用户要求格子横向占满）；
				// 章多＝维持字数占比宽（宽＝体量语义）
				if (!sparse) c.style.flexGrow = (cell.share * 1000).toFixed(3);
				const info = `第${String(cell.num)}章 ${cell.title || "未命名"} · ${cell.words.toLocaleString()} 字${st.metLineWords > 0 ? `（达标线 ${st.metLineWords.toLocaleString()}）` : ""}`;
				if (this.src.openChapter) this.bindChapterOpen(c, cell.key, `${info} · 单击打开该章正文`); // v0.4.21+ 格子＝可点（悬停给章节名＋字数，单击开正文）
				else setTooltip(c, info);
			}
			if (seg.marker != null) {
				const mk = s.createDiv({ cls: "aw-db-struct-marker" });
				mk.style.left = `${(seg.marker * 100).toFixed(3)}%`;
			}
		}
	}

	/**
	 * v0.4.21+「本章进度」横条＝本章字数 ÷ 每章目标，排在「全书体量」条下面（旧的「写作进度」两枚环已删＝全书进度在数字卡里）。
	 * 条的填充按体量条同一套热度配色；整条可单击＝打开当前章正文（承接原来双击环的入口）。
	 */
	private renderChapterBar(parent: HTMLElement, m: DashboardModel): void {
		const cp = buildDashboardChapterProgress(m);
		const wrap = parent.createDiv({ cls: "aw-db-cprog" });
		const head = wrap.createDiv({ cls: "aw-db-cprog-head" });
		head.createSpan({ text: "本章进度", cls: "aw-db-cprog-k" });
		// v0.4.21+ 全局美化＝这一行同时承担「当前位置」＝卷 · 第N章 标题（原来另起一行重复一遍章名＋字数/目标＝噪音）
		head.createSpan({
			text: m.currentChapter
				? `${m.useVolumes ? `${m.currentVolumeName || "未归卷"} · ` : ""}第${String(m.currentChapter.num)}章 ${m.currentChapter.title || "未命名"}`
				: "没有当前章：在写字台点章节行尾的选章圆点选一章",
			cls: "aw-db-cprog-name",
		});
		if (!cp.hasBar) {
			if (m.currentChapter) head.createSpan({ text: "没有每章目标：在《故事状态.md》设字数区间后再看", cls: "aw-db-cprog-note" });
			return;
		}
		head.createSpan({ text: `${cp.chars.toLocaleString()} / ${cp.target.toLocaleString()} 字 · ${String(Math.round(cp.ratio * 100))}%`, cls: "aw-db-cprog-num" });
		const track = wrap.createDiv({ cls: `aw-db-meter is-${dashboardCellHeat(cp.chars, cp.target)}` });
		const fill = track.createDiv({ cls: "aw-db-meter-fill" });
		fill.style.width = `${(cp.fill * 100).toFixed(2)}%`;
		wrap.createDiv({ text: cp.reached ? `已达到每章目标${cp.excess ? ` · 超额 ${cp.excess.toLocaleString()} 字` : ""}` : `还差 ${cp.remaining.toLocaleString()} 字到每章目标`, cls: "aw-db-cprog-note is-tail" });
		wrap.addClass("is-clickable");
		setTooltip(wrap, "单击打开当前章正文准备写作");
		wrap.addEventListener("click", () => this.src.openCurrentChapter?.());
	}

	private renderTypingBlock(m?: DashboardModel): void {
		const body = m ? this.section("码字统计", "feather") : this.typingEl;
		if (!body) return;
		this.typingEl = body;
		if (m) {
			// v0.4.24+ 应要求＝「写作节奏」行搬进区块标题行：宿主＝标题 h2 的末端挂位（section() 的 DOM＝h2＋body div＝body 的前一个兄弟即 h2）；
			//  标题行整行可点＝折叠，节奏块上 stopPropagation＝点它不误触折叠
			const head = body.previousElementSibling;
			this.rhythmHostEl = head && head.instanceOf(HTMLElement) ? head.createDiv({ cls: "aw-db-sec-rhythm" }) : null;
			this.rhythmHostEl?.addEventListener("click", (ev) => ev.stopPropagation());
		}
		// 定时刷新/换粒度重绘前先记住图表横向位置，重绘后还原（换粒度/切书由 chartScrollLeft=null 接管）
		if (this.chartScrollEl && this.chartScrollEl.isConnected) this.chartScrollLeft = this.chartScrollEl.scrollLeft;
		this.chartScrollEl = null;
		body.empty();
		const t = this.typing;
		// v0.4.24+ 节奏行在标题行里、不随 body.empty() 消失＝每轮先清空再画（无记录/读取失败时标题行不留旧数）
		this.rhythmHostEl?.empty();
		if (this.rhythmHostEl && t) this.renderRhythm(this.rhythmHostEl, buildDashboardRhythm(t, Date.now()));
		if (!t) {
			body.createDiv({ text: "无法读取码字统计：尚未激活小说或《码字记录.md》读取失败。", cls: "aw-db-empty" });
			return;
		}
		// v0.4.24+ 应要求＝「每日额度」横条整条删除：额度设置入口改挂「小说状态」的「今日码字」卡（整卡可点＝弹设置）；
		// 及格线读数本来就在水位计（分母＝日更及格线）与柱图橙虚线里＝这块不再重复画一根条
		this.renderChart(body); // v0.4.19+：码字统计只保留柱状图，不再显示文字读数
	}

	/**
	 * 码字柱状图（v0.4.19+）：三项指标同图不同色；x＝时间（书创建日→今天→未来等长空桶，v0.4.24+ 起），y＝该粒度综合值。
	 * 左轴＝字数（只给“码字”柱），右轴＝分钟（码字时长/摸鱼时长共用）；周/月粒度＝桶内逐天求和。
	 * 横向滚动；**v0.4.24+ 默认今天居中**（横轴含未来等长空桶＝当前日期在中间，应要求），定时刷新保留滚动位置。
	 */
	private renderChart(parent: HTMLElement): void {
		if (!this.typing) return;
		this.chartDragging = false; // 重建图表＝旧拖动句柄作废，允许后续定时刷新
		const wrap = parent.createDiv({ cls: "aw-db-chart" });
		const toolbar = wrap.createDiv({ cls: "aw-db-chart-toolbar" });
		const units = toolbar.createDiv({ cls: "aw-db-chart-units" });
		const unitOptions: Array<[DashboardChartUnit, string]> = [["day", "日"], ["week", "周"], ["month", "月"]];
		for (const [unit, label] of unitOptions) {
			const btn = units.createEl("button", { cls: `aw-db-chart-unit${this.chartUnit === unit ? " is-active" : ""}`, text: label });
			btn.addEventListener("click", () => {
				if (this.chartUnit === unit) return;
				this.chartUnit = unit;
				this.chartScrollEl = null; // 阻止下面 renderTypingBlock 把旧位置又捕获回来
				this.chartScrollLeft = null;
				this.renderTypingBlock(); // 只重绘码字统计块（含图表），不碰日历
			});
		}
		const legend = toolbar.createDiv({ cls: "aw-db-chart-legend" });
		// v0.4.21+ 日更及格线（只有日粒度画：周/月柱是累计量，跟「每天写多少」不同口径）＝横线＋字数柱的深浅都按它走
		const pass = this.chartUnit === "day" ? resolveDailyPassWords(this.dailyTarget) : 0;
		this.chartLegendItem(
			legend,
			"码字",
			"is-chars",
			pass > 0
				? `柱子深浅＝离日更及格线（${pass.toLocaleString()} 字）多近：越接近越实，刚好及格＝实心强调色，超 1～2 倍＝强调色压深`
				: "该时间桶内的净增字数（周/月＝桶内求和）",
		);
		this.chartLegendItem(legend, "码字时长", "is-active");
		this.chartLegendItem(legend, "摸鱼时长", "is-pause");
		const buckets = buildDashboardChart(this.typing.daily, this.chartCreatedAt, this.chartUnit, Date.now());
		if (!buckets.length) {
			wrap.createDiv({ text: "还没有码字记录。", cls: "aw-db-empty" });
			return;
		}
		if (pass > 0) this.chartLegendPass(legend, pass);
		const maxChars = Math.max(1, ...buckets.map((b) => b.chars), pass);
		const maxMin = Math.max(1, ...buckets.map((b) => Math.max(b.activeMs, b.pauseMs) / 60_000));
		const main = wrap.createDiv({ cls: "aw-db-chart-main" });
		this.chartAxis(main, maxChars, true);
		const scroll = main.createDiv({ cls: "aw-db-chart-scroll", attr: { "aria-label": "按住鼠标拖动可左右移动时间轴" } });
		this.chartScrollEl = scroll;
		// v0.4.19+ 鼠标拖动平移（原生横向滚动条仍可用；触屏交给系统原生滚动，不接管）
		let drag: { id: number; x: number; left: number } | null = null;
		const endDrag = (): void => {
			this.chartDragging = false;
			if (!drag) return;
			const id = drag.id;
			drag = null;
			scroll.removeClass("is-dragging");
			if (scroll.hasPointerCapture(id)) scroll.releasePointerCapture(id);
		};
		scroll.addEventListener("pointerdown", (e) => {
			if (e.pointerType !== "mouse" || e.button !== 0) return;
			const target = e.target;
			if (!(target instanceof HTMLElement) || !target.closest(".aw-db-chart-plot")) return; // 点在滚动条上＝交给原生滚动条
			drag = { id: e.pointerId, x: e.clientX, left: scroll.scrollLeft };
			this.chartDragging = true;
			scroll.setPointerCapture(e.pointerId);
			scroll.addClass("is-dragging");
			e.preventDefault();
		});
		scroll.addEventListener("pointermove", (e) => {
			if (!drag || e.pointerId !== drag.id) return;
			scroll.scrollLeft = drag.left - (e.clientX - drag.x);
		});
		scroll.addEventListener("pointerup", endDrag);
		scroll.addEventListener("pointercancel", endDrag);
		scroll.addEventListener("lostpointercapture", endDrag);
		const slot = this.chartUnit === "day" ? 26 : this.chartUnit === "week" ? 46 : 64;
		const plot = scroll.createDiv({ cls: "aw-db-chart-plot" });
		plot.setCssStyles({ width: `${String(buckets.length * slot)}px` });
		const grid = plot.createDiv({ cls: "aw-db-chart-grid" });
		for (let i = 0; i < 3; i++) grid.createDiv({ cls: "aw-db-chart-gridline" });
		const bars = plot.createDiv({ cls: "aw-db-chart-bars" });
		if (pass > 0) {
			// 挂在 bars 内（`position:relative`＋高 180px）＝top 百分比与柱高同一坐标系（用 top 不用 bottom：bottom:100% 会把 1px 线身顶出容器被裁掉）
			const line = bars.createDiv({ cls: "aw-db-chart-pass" });
			line.setCssStyles({ top: `${(100 - (pass / maxChars) * 100).toFixed(2)}%` });
		}
		for (const b of buckets) {
			const group = bars.createDiv({ cls: "aw-db-chart-group" });
			group.setCssStyles({ width: `${String(slot)}px` });
			setTooltip(
				group,
				`${b.key} · 码字 ${b.chars.toLocaleString()} 字${pass > 0 ? `（及格线的 ${String(Math.round((b.chars / pass) * 100))}%）` : ""} · 码字 ${durText(b.activeMs)} · 摸鱼 ${durText(b.pauseMs)}`,
			);
			this.chartBar(group, "is-chars", (b.chars / maxChars) * 100, pass > 0 ? dashboardBarColor(b.chars, pass) : undefined);
			this.chartBar(group, "is-active", (b.activeMs / 60_000 / maxMin) * 100);
			this.chartBar(group, "is-pause", (b.pauseMs / 60_000 / maxMin) * 100);
		}
		const labels = plot.createDiv({ cls: "aw-db-chart-labels" });
		for (const b of buckets) {
			const el = labels.createDiv({ text: dashboardChartAxisLabel(b.startMs, this.chartUnit), cls: "aw-db-chart-xlabel" });
			el.setCssStyles({ width: `${String(slot)}px` });
		}
		this.chartAxis(main, maxMin, false);
		// v0.4.24+ 应要求＝默认定位「今天居中」（横轴含未来空桶＝今天本就是全轴正中那桶；原来默认定位最近 20 天＝轴尾）
		const nowMs = Date.now();
		let todayIdx = 0;
		for (let i = 0; i < buckets.length; i++) if (buckets[i].startMs <= nowMs) todayIdx = i;
		const viewport = scroll.clientWidth || scroll.offsetWidth || 640;
		const centered = todayIdx * slot + slot / 2 - viewport / 2;
		const target = this.chartScrollLeft ?? Math.max(0, centered);
		this.chartScrollLeft = target;
		scroll.scrollLeft = target;
		window.requestAnimationFrame(() => { if (scroll.isConnected) scroll.scrollLeft = target; }); // 首帧宽度未定兜底
	}

	private chartLegendItem(parent: HTMLElement, text: string, cls: string, tip?: string): void {
		const item = parent.createDiv({ cls: "aw-db-chart-legend-item" });
		item.createSpan({ cls: `aw-db-chart-dot ${cls}` });
		item.createSpan({ text });
		if (tip) setTooltip(item, tip);
	}

	/** v0.4.21+ 图例里的「日更及格线」一项：虚线色块＋数值，说明横线是什么 */
	private chartLegendPass(parent: HTMLElement, pass: number): void {
		const item = parent.createDiv({ cls: "aw-db-chart-legend-item" });
		item.createSpan({ cls: "aw-db-chart-dash" });
		item.createSpan({ text: `日更及格线 ${pass.toLocaleString()} 字` });
		setTooltip(
			item,
			this.dailyTarget > 0
				? `横线＝本书日更额度（《故事状态.md》daily_words）· 命令「设置日更额度」可改`
				: `横线＝默认及格线 ${pass.toLocaleString()} 字（本书还没设日更额度）· 点「今日码字」卡或命令「设置日更额度」可改`,
		);
	}

	/** 左轴＝字数，右轴＝分钟；三点刻度（max/中值/0），单位写在顶端标签里 */
	private chartAxis(parent: HTMLElement, maxValue: number, isChars: boolean): void {
		const axis = parent.createDiv({ cls: "aw-db-chart-yaxis" });
		const fmt = (v: number): string => {
			if (isChars) return v >= 10_000 ? `${(v / 10_000).toFixed(1)}万` : String(Math.round(v));
			if (v === 0) return "0";
			return `${v >= 10 ? String(Math.round(v)) : v.toFixed(1)} 分`;
		};
		axis.createDiv({ text: fmt(maxValue), cls: "aw-db-chart-axis-val" });
		axis.createDiv({ text: fmt(maxValue / 2), cls: "aw-db-chart-axis-val" });
		axis.createDiv({ text: "0", cls: "aw-db-chart-axis-val" });
	}

	private chartBar(parent: HTMLElement, cls: string, pct: number, background?: string): void {
		const bar = parent.createDiv({ cls: `aw-db-bar ${cls}` });
		const h = pct <= 0 ? 0 : Math.max(1.5, Math.min(100, pct));
		bar.setCssStyles({ height: `${h.toFixed(2)}%` });
		if (background) bar.setCssStyles({ background });
	}

	/** v0.4.21+「伏笔台账」＝《伏笔.md》全部条目按阅读序：先报总数/待回收/已回收，再逐条列「章节 · 角色 · 事由」；点条目＝打开埋设章、行尾按钮＝改回收状态 */
	private renderForeshadows(m: DashboardModel): void {
		if (!this.src.getForeshadows) return; // 未注入＝整块不出现（不给空壳区块）
		this.fsCtx = m;
		this.fsBody = this.section("伏笔台账", "bookmark");
		this.drawForeshadows(this.fsBody, m);
	}

	/** 重绘本区块正文（点「回收/撤销」后就地更新＝不整页刷新、不打断其它块的滚动/折叠态；列表滚动位置保留） */
	private redrawForeshadows(): void {
		const body = this.fsBody;
		const m = this.fsCtx;
		if (!body || !m) return;
		const list = body.querySelector(".aw-db-fs-list");
		const top = list && list.instanceOf(HTMLElement) ? list.scrollTop : 0;
		body.empty();
		this.drawForeshadows(body, m);
		const next = body.querySelector(".aw-db-fs-list");
		if (next && next.instanceOf(HTMLElement)) next.scrollTop = top;
	}

	private drawForeshadows(body: HTMLElement, m: DashboardModel): void {
		const volNames: Record<string, string> = {};
		for (const v of m.volumes) volNames[v.id] = v.name;
		const rows: DashboardForeshadowRow[] = this.fs ? buildDashboardForeshadowRows(this.fs, m.chapters, volNames) : [];
		const pending = rows.filter((r) => !r.done).length;
		const doneCount = rows.length - pending;
		if (pending === 0) this.fsPendingOnly = false; // 没有待回收条目时清掉筛选态＝否则切书后会把整列表藏空
		// v0.4.24+ 应要求＝「共 N 条 · 待回收…」这行搬进「伏笔台账」区块标题行、紧跟标题（与「小说状态」徽章行同一套路数）：
		// 宿主＝标题 h2（has-cur 类撤标题推挤 auto margin）；容器 stopPropagation＝点筛选/打开链接不误触折叠；
		// 回收后就地重绘走 redrawForeshadows（只 empty body）＝meta 挂 h2 里不随 body.empty() 消失、每轮先摘旧的再画
		if (!this.fsMetaEl || !this.fsMetaEl.isConnected) {
			const secHead = body.previousElementSibling;
			if (secHead && secHead.instanceOf(HTMLElement)) {
				secHead.classList.add("has-cur");
				this.fsMetaEl = secHead.createDiv({ cls: "aw-db-fs-meta" });
			} else this.fsMetaEl = body.createDiv({ cls: "aw-db-fs-meta" }); // 异常路径＝回落画在 body 顶部
			this.fsMetaEl.addEventListener("click", (ev) => ev.stopPropagation());
		}
		this.fsMetaEl.empty();
		const head = this.fsMetaEl;
		head.createSpan({ text: `共 ${String(rows.length)} 条 · 待回收 ${String(pending)} · 已回收 ${String(doneCount)}`, cls: "aw-db-fs-count" });
		let list: HTMLElement | null = null; // 筛选 chip 在列表之前创建＝点击时闭包取到下面赋值的列表
		if (pending > 0 && doneCount > 0) {
			const filter = head.createSpan({ text: `只看待回收 (${String(pending)})`, cls: "aw-db-fs-filter" });
			filter.toggleClass("is-on", this.fsPendingOnly);
			setTooltip(filter, "只显示还没回收的伏笔；再点一次显示全部");
			filter.addEventListener("click", () => {
				this.fsPendingOnly = !this.fsPendingOnly;
				filter.toggleClass("is-on", this.fsPendingOnly);
				list?.toggleClass("is-pending-only", this.fsPendingOnly);
			});
		}
		if (this.src.openForeshadow) {
			const open = head.createSpan({ text: "打开 伏笔.md", cls: "aw-db-fs-open is-link" });
			setTooltip(open, "在编辑器打开全书《伏笔.md》（可手工补登/编辑原文）");
			open.addEventListener("click", () => this.src.openForeshadow?.());
		}
		if (!this.fs) {
			body.createDiv({ text: "伏笔记录读取失败：点右上「刷新」重试。", cls: "aw-db-empty aw-db-error" });
			return;
		}
		if (!rows.length) {
			body.createDiv({ text: "还没有伏笔：在大纲里用 [伏]…[/] 包裹会自动登记，也可用「添加伏笔」命令补一条。", cls: "aw-db-empty" });
			return;
		}
		list = body.createDiv({ cls: `aw-db-fs-list${this.fsPendingOnly ? " is-pending-only" : ""}` });
		for (const r of rows) this.foreshadowRow(list, r);
	}

	/**
	 * v0.4.21+ 「回收/撤销」＝改《伏笔.md》对应条目的「状态」。
	 * 连点连改：先就地翻本地状态并立刻重绘（点击即有反馈），写盘按点击顺序串行（`fsWrite`），
	 * 每次写完再回读一次文件（`formatForeshadows` 会按章重编号，回读保证后续点击仍打在同一条上）；失败＝提示并回读真相。
	 */
	private toggleForeshadow(r: DashboardForeshadowRow): void {
		const set = this.src.setForeshadowDone;
		const item = this.fs?.find((i) => i.chapter === r.chapterKey && i.index === r.index);
		if (!set || !item) return;
		const next = !item.done;
		item.done = next; // 乐观更新＝不等写盘
		if (this.fsPendingOnly && next) this.fsPendingOnly = false; // 回收后该行会被筛掉＝顺手退出「只看待回收」，否则看着像点丢了
		this.redrawForeshadows();
		const gen = ++this.fsGen;
		this.fsWrite = this.fsWrite
			.then(() => set(this.activeName, r.chapterKey, r.index, next))
			.then(async (ok) => {
				if (!ok) throw new Error("这条已不在《伏笔.md》里（序号可能被手工改过）");
				if (gen === this.fsGen) await this.reloadForeshadows(); // 还有更新的一次点击＝让它写完后统一回读
			})
			.catch(async (e: unknown) => {
				new Notice(`改回收状态失败：${e instanceof Error ? e.message : String(e)}`, 6000);
				if (gen === this.fsGen) await this.reloadForeshadows();
			});
	}

	/** 回读《伏笔.md》最新内容并重绘本块（写盘后校准序号／写失败时回到文件真相） */
	private async reloadForeshadows(): Promise<void> {
		const get = this.src.getForeshadows;
		if (!get || !this.activeName) return;
		this.fs = await this.readOptional(() => get(this.activeName));
		this.redrawForeshadows();
	}

	/** 伏笔台账一行＝状态点＋章节＋章内序号＋角色＋事由＋回收按钮＋回收状态；已知章整行可点开正文（已删除章＝只留兜底标签＋提示） */
	private foreshadowRow(parent: HTMLElement, r: DashboardForeshadowRow): void {
		const row = parent.createDiv({ cls: `aw-db-fs-row${r.done ? " is-done" : ""}` });
		row.createSpan({ cls: "aw-db-fs-dot" });
		row.createSpan({ text: `${r.volumeName ? `${r.volumeName} · ` : ""}${r.chapterLabel}`, cls: "aw-db-fs-ch" });
		row.createSpan({ text: `#${String(r.ordinal)}`, cls: "aw-db-fs-idx" });
		if (r.character) row.createSpan({ text: r.character, cls: "aw-db-fs-char" });
		row.createSpan({ text: r.reason || "（未写事由）", cls: "aw-db-fs-reason" });
		if (this.src.setForeshadowDone && this.fs) {
			const btn = row.createSpan({ text: r.done ? "撤销" : "回收", cls: `aw-db-fs-btn${r.done ? " is-undo" : ""}` });
			setTooltip(btn, r.done ? "改回「待回收」（写回《伏笔.md》的状态）" : "标记为「已回收」（写回《伏笔.md》的状态）");
			btn.addEventListener("click", (ev) => {
				ev.stopPropagation(); // 整行另有「打开埋设章」动作＝点按钮不串味
				this.toggleForeshadow(r);
			});
		}
		row.createSpan({ text: r.done ? "已回收" : "待回收", cls: "aw-db-fs-status" });
		const where = r.knownChapter ? `${r.volumeName ? `${r.volumeName} · ` : ""}${r.chapterLabel} ${r.chapterTitle || "未命名"}` : `${r.chapterLabel}（这一章已不在本书里）`;
		const tip = `${where} · 伏笔 #${String(r.ordinal)}${r.character ? ` · ${r.character}` : ""}${r.reason ? `\n${r.reason}` : ""}`;
		if (r.knownChapter && this.src.openChapter) this.bindChapterOpen(row, r.chapterKey, `单击打开埋设该伏笔的章节\n${tip}`);
		else setTooltip(row, tip);
	}

	// ---------- 底部三块只读缩略图（v0.4.19+；v0.4.21+ 应要求改顺序＝事件 / 关系 / 场景＝场景挪到最后） ----------

	/** 三块并排：`.aw-db-atlas` 是 grid（`auto-fit`/`minmax(220px,1fr)`）＝宽度够一行三张、不够自动换行 */
	/** v0.4.21+ 三块缩略图共用一次行数据（＋面板健康度＝缺项口径只在 `buildDashboardAtlasHealth` 里算）；顺序＝事件 → 人物关系 → 场景（应要求把场景放到最后） */
	private renderAtlas(): void {
		const body = this.section("事件 · 关系 · 场景", "waypoints");
		const grid = body.createDiv({ cls: "aw-db-atlas" });
		const relRows: RelRow[] = [];
		if (this.rel) for (const g of this.rel.groups) for (const r of g.rows) relRows.push(r);
		const sceneRows = this.scenes?.rows ?? [];
		const tlRows = this.tl?.rows ?? [];
		const ah = buildDashboardAtlasHealth(this.rel?.chars ?? [], relRows, sceneRows, tlRows);
		this.atlasTlCard(grid, tlRows, ah);
		this.atlasRelCard(grid, relRows, ah);
		this.atlasSceneCard(grid, sceneRows, ah);
	}

	/** 缩略图卡片骨架：标题＋计数副标题＋图形区（三张卡宽高口径一致，靠 CSS flex 平分/换行）；
	 *  **v0.4.24+ 应要求＝单击打开对应常驻面板**（原双击＝用户反馈操作不一致：事件/人物关系的行都是单击定位，
	 *  场景卡空着时只剩卡片可点、就得双击才开得动——统一成单击；行的单击定位不受影响＝行上 stopPropagation） */
	private atlasCard(parent: HTMLElement, kind: DashboardPanelKind, title: string, sub: string): HTMLElement {
		const card = parent.createDiv({ cls: "aw-db-atlas-card" });
		setTooltip(card, `单击打开${PANEL_LABEL[kind]}面板`);
		card.addEventListener("click", () => this.src.openPanel?.(kind));
		const head = card.createDiv({ cls: "aw-db-atlas-head" });
		const ico = head.createSpan({ cls: "aw-db-atlas-icon" });
		setIcon(ico, PANEL_ICON[kind]);
		head.createSpan({ text: title, cls: "aw-db-atlas-title" });
		head.createSpan({ text: sub, cls: "aw-db-atlas-sub" });
		return card.createDiv({ cls: "aw-db-atlas-canvas" });
	}

	/**
	 * v0.4.21+「人物关系」缩略图＝**列表**（原来是力导向小关系网＝看不清也点不中人，应要求改成跟「事件」同一形态）：
	 * 一行一个人物＝色点＋关系对象数＋**度条形（v0.4.24+ 美化＝条数÷最大条数的迷你横条，枢纽满格最深、孤点空槽）**＋名字，按对象数从多到少（枢纽在前）；
	 * **单击一行＝打开人物关系面板并定位到那个人物**（`DashboardSource.openRelationshipChar` → main → `RelationshipView.revealCharacter`）。
	 * 副标题的「N 人未挂钩」＝只在《人物.md》登记、从没进过任何一条关系的人物＝他们**不在列表里**（面板里既无节点也无卡片＝跳过去也找不到）。
	 */
	private atlasRelCard(parent: HTMLElement, rows: RelRow[], ah: DashboardAtlasHealth): void {
		const { nodes, edges } = buildRelationGraph(rows);
		const chars = buildDashboardCharRows(nodes);
		const sub = chars.length ? `${String(chars.length)} 人 · ${String(edges.length)} 条${ah.relIsolated ? ` · ${String(ah.relIsolated)} 人未挂钩` : ""}` : "";
		const box = this.atlasCard(parent, "relationship", "人物关系", sub);
		if (!chars.length) {
			box.createDiv({ text: "还没有登记人物关系。", cls: "aw-db-empty" });
			return;
		}
		const list = box.createDiv({ cls: "aw-db-atlas-events" }); // 与事件列表同一套容器/行样式＝两块形态一致（代码重用）
		// v0.4.24+ 美化（方案 A「一卡一形」第二块＝人物关系·度条形）：「N 条」标签后垫一根迷你横条＝条数÷最大条数
		//  （buildDashboardCharRows 已按条数降序＝首行枢纽必满格）；填充不透明度随比例走（枢纽最深、末位最浅）；孤点（0 条）＝槽空灰不画填充
		const maxDeg = chars[0]?.degree ?? 0;
		for (const c of chars.slice(0, ATLAS_LIST_LIMIT)) {
			const row = list.createDiv({ cls: "aw-db-atlas-ev" });
			const dot = row.createSpan({ cls: "aw-db-atlas-evdot" });
			dot.setCssStyles({ background: c.degree ? "var(--interactive-accent)" : "var(--text-faint)" });
			row.createSpan({ text: c.degree ? `${String(c.degree)} 条` : "孤点", cls: "aw-db-atlas-evtime" });
			row.createSpan({ text: c.name, cls: "aw-db-atlas-evname" });
			// v0.4.24+ 度条形（美化方案 A 第二块＋整改＝原来夹在数字和名字中间把行切成三段、名字被挤）：
			// 移到行尾右对齐（CSS margin-left:auto）＝名字左靠获得最大空间、所有条形右缘对齐成一列＝长短对比一眼扫完
			const bar = row.createSpan({ cls: "aw-db-atlas-relbar" });
			if (c.degree && maxDeg > 0) {
				const ratio = c.degree / maxDeg;
				bar.createSpan().setCssStyles({ width: `${(ratio * 100).toFixed(1)}%`, opacity: (0.45 + 0.55 * ratio).toFixed(2) });
			}
			setTooltip(row, c.degree ? `单击在人物关系面板中定位「${c.name}」` : `「${c.name}」只出现在「单角色」条目里＝还没有对手人物（关系图里是虚线孤点），单击仍可定位`);
			row.addEventListener("click", (ev) => {
				ev.stopPropagation(); // 卡片本身没有单击动作＝这里拦下，语义清晰
				if (this.src.openRelationshipChar) this.src.openRelationshipChar(c.name);
				else this.src.openPanel?.("relationship");
			});
		}
		if (chars.length > ATLAS_LIST_LIMIT) box.createDiv({ text: `仅列前 ${String(ATLAS_LIST_LIMIT)} 人（共 ${String(chars.length)} 人）。`, cls: "aw-db-note" });
	}

	/**
	 * v0.4.21+「场景」缩略图＝**列表**（原来是一张按 `- 位置：x,y` 摆的小地图＝小图上点不中也看不出名字，应要求改成跟「事件」「人物关系」同一形态）：
	 * 一行一个场景＝色点＋层级徽章＋名字，**按父子层级展开**＝子场景紧跟父场景并缩进一级（＝地图上「谁在谁里面」在列表里等价保留）；
	 * 色点＝面板那套地形色（`sceneTerrainColor`），没地形时＝有关系（有父/有关联）用强调色、孤点用淡灰；
	 * **单击一行＝打开场景面板并定位到那张卡片**（`DashboardSource.openScene` → main → `SceneView.revealScene`＝把该卡片挪到视口中央＋闪一下，倍率不动）。
	 * 行身份用面板的 `row.id`（来源路径#scene_id）＝同名场景跨层也不会点错。
	 */
	private atlasSceneCard(parent: HTMLElement, rows: SceneRow[], ah: DashboardAtlasHealth): void {
		const scenes = buildDashboardSceneRows(rows);
		const sub = scenes.length ? `${String(scenes.length)} 个${ah.sceneUnlinked ? ` · ${String(ah.sceneUnlinked)} 个未关联` : ""}` : "";
		const box = this.atlasCard(parent, "scene", "场景", sub);
		if (!scenes.length) {
			box.createDiv({ text: "还没有登记场景。", cls: "aw-db-empty" });
			return;
		}
		const byId = new Map(rows.map((r) => [r.id, r])); // 取回原始行＝地形色与完整出处（纯函数只留列表要用的口径）
		const list = box.createDiv({ cls: "aw-db-atlas-events" }); // 与事件／人物列表同一套容器/行样式＝三块形态一致（代码重用）
		for (const s of scenes.slice(0, ATLAS_LIST_LIMIT)) {
			const row = list.createDiv({ cls: `aw-db-atlas-ev${s.depth > 0 ? " is-nested" : ""}` });
			if (s.depth > 0) row.setCssStyles({ marginLeft: `${String(s.depth * 12)}px` }); // 缩进＝层级深度（.is-nested 在左缘画一根细引线）
			const src = byId.get(s.id);
			const dot = row.createSpan({ cls: "aw-db-atlas-evdot" });
			dot.setCssStyles({ background: (src ? sceneTerrainColor(src) : undefined) ?? (s.linked ? "var(--interactive-accent)" : "var(--text-faint)") });
			row.createSpan({ text: SCENE_SCOPE_LABEL[s.scope], cls: "aw-db-atlas-evtime" });
			row.createSpan({ text: s.name, cls: "aw-db-atlas-evname" });
			const tips = [`单击在场景面板中定位「${s.name}」`];
			if (src?.sourceLabel) tips.push(src.sourceLabel);
			if (s.kids) tips.push(`${String(s.kids)} 个子场景`);
			if (!s.linked) tips.push("没有父场景也没有关联＝场景图上的孤点");
			setTooltip(row, tips.join(" · "));
			row.addEventListener("click", (ev) => {
				ev.stopPropagation(); // 卡片本身没有单击动作＝这里拦下，语义清晰
				if (this.src.openScene) this.src.openScene(s.id, s.name);
				else this.src.openPanel?.("scene");
			});
		}
		if (scenes.length > ATLAS_LIST_LIMIT) box.createDiv({ text: `仅列前 ${String(ATLAS_LIST_LIMIT)} 个（共 ${String(scenes.length)} 个）。`, cls: "aw-db-note" });
	}

	/** 事件缩略图：按时间点（年→月→日）升序的极简纵向列表，色点走时间线面板的泳道配色；
	 *  **v0.4.24+ 美化（方案 A「一卡一形」第一块＝事件）＝时间轴主干**：列表容器挂 `.aw-db-atlas-tl` 变体类，
	 *  CSS 在每行色点 x 位置画竖线段、相邻行连成一根脊（首行只画下半、末行只画上半＝脊严格介于首末色点圆心之间） */
	private atlasTlCard(parent: HTMLElement, src: TlRow[], ah: DashboardAtlasHealth): void {
		const rows = src.slice();
		const sub = rows.length ? `${String(rows.length)} 条${ah.tlCoarseTime ? ` · ${String(ah.tlCoarseTime)} 条只写到年` : ""}` : "";
		const box = this.atlasCard(parent, "timeline", "事件", sub);
		if (!rows.length) {
			box.createDiv({ text: "还没有登记时间线事件。", cls: "aw-db-empty" });
			return;
		}
		rows.sort((a, b) => timelinePointEpochMs(a) - timelinePointEpochMs(b));
		const list = box.createDiv({ cls: "aw-db-atlas-events aw-db-atlas-tl" }); // 基类＝三块共用行样式；`-tl`＝事件块专属时间轴主干（见方法注释）
		// v0.4.24+ 时间列缩略（美化整改＝「2139-03-12」10 个字符吃掉半张卡、事件名全被截断）：
		//  日常态只显示「MM-DD」；跨年书只在每年第一条前缀年份（「2139·03-12」）＝年份信息不丢；只有月/年的粗时间点不加前缀（缩略文本本身就是年/月）；完整日期挂悬停 tip
		let lastYear = Number.NaN;
		for (const r of rows.slice(0, ATLAS_LIST_LIMIT)) {
			const name = tlRowName(r) || "未命名事件";
			const row = list.createDiv({ cls: "aw-db-atlas-ev" });
			const dot = row.createSpan({ cls: "aw-db-atlas-evdot" });
			dot.setCssStyles({ background: tlLaneStyle(r.laneIndex).color });
			const year = Math.trunc(r.time);
			const yearChanged = year !== lastYear;
			lastYear = year;
			const timeText = r.month == null ? String(r.time) : yearChanged ? `${String(r.time)}·${timelineTimeTextShort(r)}` : timelineTimeTextShort(r);
			row.createSpan({ text: timeText, cls: "aw-db-atlas-evtime" });
			row.createSpan({ text: name, cls: "aw-db-atlas-evname" });
			// v0.4.21+ 单条事件＝单击跳到时间线面板里的那一条（与场景面板「🕐」区同一入口；无名条目按详情首行匹配）
			// v0.4.24+ 应要求＝tip 换成「完整日期＋事件名」（原来那句点击提示人人皆知、占位没信息量；行本身悬停已有强调色反馈）
			setTooltip(row, `${timelineTimeText(r)} ${name}`);
			row.addEventListener("click", (ev) => {
				ev.stopPropagation(); // 卡片本身没有单击动作＝这里拦下，语义清晰（将来卡片加单击也不串味）
				if (this.src.openTimelineEvent) this.src.openTimelineEvent(name);
				else this.src.openPanel?.("timeline");
			});
		}
		if (rows.length > ATLAS_LIST_LIMIT) box.createDiv({ text: `仅列前 ${String(ATLAS_LIST_LIMIT)} 条（共 ${String(rows.length)} 条）。`, cls: "aw-db-note" });
	}
}
