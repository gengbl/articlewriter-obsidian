import { ItemView, setIcon, setTooltip, WorkspaceLeaf } from "obsidian";
import { buildDashboardChart, buildDashboardModel, dashboardChartAxisLabel, type DashboardChartUnit, type DashboardModel } from "./dashboard";
import { edgeCurvePath, forceLayout, type GraphLayoutNode } from "./graph_layout";
import { sceneTerrainColor, timelinePointEpochMs, timelineTimeText } from "./md_docs";
import { buildRelationGraph } from "./relationship_view"; // v0.4.19+ 底部缩略图复用关系面板的聚合口径（同一份节点/边合并规则）
import type { RelRow, RelSnapshot } from "./relationship_view";
import { sceneDisplayName } from "./scene_view";
import type { SceneRow, SceneSnapshot } from "./scene_view";
import { formatLocalDateTime, storyDisplayName } from "./story_types";
import { tlLaneStyle, tlRowName } from "./timeline_view";
import type { TlSnapshot } from "./timeline_view";
import { durText } from "./typing_stats";
import type { StatusSnapshot, StatusTyping } from "./status_view";

/** v0.4.19+ 底部缩略图双击可打开的常驻面板（关系 / 场景 / 时间线） */
export type DashboardPanelKind = "relationship" | "scene" | "timeline";

/** 三个面板的显示名（双击提示文案用） */
const PANEL_LABEL: Record<DashboardPanelKind, string> = { relationship: "人物关系", scene: "场景", timeline: "时间线" };

/** 仪表盘数据来源（main.ts 注入；与写字台同源，避免两套统计口径） */
export interface DashboardSource {
	getSnapshot: () => Promise<StatusSnapshot>;
	getTyping: () => Promise<StatusTyping | null>;
	/** v0.4.19+ 底部「关系 · 场景 · 事件」三块缩略图的数据源（未注入/读失败＝该块显示占位，不影响其余区块） */
	getRelationship?: () => Promise<RelSnapshot>;
	getScenes?: () => Promise<SceneSnapshot>;
	getTimeline?: () => Promise<TlSnapshot>;
	/** v0.4.19+ 双击底部缩略图卡片＝打开对应常驻面板（业务实现留在 main.ts，视图只回调） */
	openPanel?: (kind: DashboardPanelKind) => void;
	/** v0.4.19+ 双击「当前章进度」环＝打开当前章正文准备写作（定位与打开文件的实现留在 main） */
	openCurrentChapter?: () => void;
}

const DASHBOARD_VIEW_TYPE = "articlewriter-dashboard";

/**
 * 仪表盘（v0.4.19+，文档区自绘视图，不再是弹窗）：
 * 一屏显示当前书状态、环状写作进度、码字柱状图与各卷聚合；不显示章节列表、不提供切换书籍、不含码字日历。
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
	private bodyEl!: HTMLElement;
	private typingEl: HTMLElement | null = null;
	/** 码字柱状图：粒度（日/周/月）在视图会话内保持；滚动位置自动刷新时保留，切书/换粒度回到最近 20 天 */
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
		const title = head.createDiv({ cls: "aw-db-view-title" });
		const icon = title.createSpan({ cls: "aw-db-view-icon" });
		setIcon(icon, "layout-dashboard");
		title.createSpan({ text: "仪表盘" });
		this.subEl = head.createSpan({ cls: "aw-db-view-sub" });
		const refreshBtn = head.createEl("button", { text: "刷新", cls: "aw-db-refresh" });
		setTooltip(refreshBtn, "重新读取当前书状态与字数统计");
		refreshBtn.addEventListener("click", () => void this.refresh());
	}

	/** 全量刷新：快照（当前书详情/字数）＋码字统计；切书、打开视图、点「刷新」都走这里 */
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
			this.rel = await this.readOptional(this.src.getRelationship);
			this.scenes = await this.readOptional(this.src.getScenes);
			this.tl = await this.readOptional(this.src.getTimeline);
			this.renderBody();
		} catch (e) {
			this.snap = null;
			this.typing = null;
			this.rel = null;
			this.scenes = null;
			this.tl = null;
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
		this.renderTypingBlock();
	}

	private renderError(e: unknown): void {
		if (!this.bodyEl) return;
		this.bodyEl.empty();
		this.typingEl = null;
		this.bodyEl.createDiv({ text: `加载失败：${e instanceof Error ? e.message : String(e)}`, cls: "aw-db-empty aw-db-error" });
	}

	private renderBody(): void {
		if (!this.bodyEl) return;
		this.bodyEl.empty();
		this.typingEl = null;
		const snap = this.snap;
		if (!snap || !snap.workDir) {
			this.subEl.setText("");
			this.bodyEl.createDiv({ text: "尚未设置工作目录：请先执行「选择工作目录」命令。", cls: "aw-db-empty" });
			return;
		}
		const active = snap.stories.find((s) => s.active);
		this.subEl.setText(active ? `${active.title} · 当前书` : "未激活小说");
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
			this.chartScrollLeft = null; // 切书＝回到最近 20 天（格内滚动位置不留到新书）
		}
		this.renderCurrent(model);
		this.renderVolumes(model); // v0.4.19+ 卷状态紧跟当前状态
		this.renderProgress(model);
		this.renderTypingBlock(model);
		this.renderAtlas(); // v0.4.19+ 最下面：关系 / 场景 / 事件三块只读缩略图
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
		head.createSpan({ text: title });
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

	private kv(parent: HTMLElement, k: string, v: string, cls?: string): void {
		const row = parent.createDiv({ cls: "aw-db-kv" });
		row.createSpan({ text: k, cls: "aw-db-k" });
		row.createSpan({ text: v, cls: `aw-db-v${cls ? ` ${cls}` : ""}` });
	}

	private renderCurrent(m: DashboardModel): void {
		const body = this.section("当前状态", "book-open");
		this.kv(body, "书名", storyDisplayName(m.title, m.storyName));
		this.kv(body, "题材 / 编写类型", `${m.genre || "-"} / ${m.writingStyle || "-"}`);
		this.kv(body, "当前卷", m.useVolumes ? m.currentVolumeName || "无" : "无卷模式");
		this.kv(body, "当前章", m.currentChapter ? `第${String(m.currentChapter.num)}章 ${m.currentChapter.title || "未命名"}` : "无当前章");
		this.kv(body, "章节数", `${String(m.chapterCount)} 章`);
		this.kv(body, "总字数", `${m.totalWords.toLocaleString()} 字${m.totalChars != null ? `（含标点 ${m.totalChars.toLocaleString()} 字）` : ""}`);
		this.kv(body, "更新时间", m.updatedAt ? formatLocalDateTime(m.updatedAt, true) : "-");
	}

	private renderProgress(m: DashboardModel): void {
		const body = this.section("写作进度", "target");
		const wrap = body.createDiv({ cls: "aw-db-rings" });
		const bookSub = m.bookTargetWords > 0
			? `${m.totalWords.toLocaleString()} / 目标约 ${m.bookTargetWords.toLocaleString()} 字（${String(m.chapterCount)} 章 × 每章 ${m.chapterTargetWords.toLocaleString()} 字）`
			: "暂无章节目标（章节数为 0）";
		this.ringCard(wrap, "全书进度", m.bookProgress, bookSub);
		const chapterSub = m.currentChapter
			? `第${String(m.currentChapter.num)}章 ${m.currentChapter.title || "未命名"} · ${m.currentChapter.words.toLocaleString()} / ${m.chapterTargetWords.toLocaleString()} 字`
			: "无当前章";
		// v0.4.19+ 双击「当前章进度」＝打开当前章正文准备写作（无当前章时不挂交互）
		this.ringCard(wrap, "当前章进度", m.chapterProgress, chapterSub, m.currentChapter ? () => this.src.openCurrentChapter?.() : undefined);
	}

	/** 环卡片；onDblClick 存在时＝可双击（光标＋悬停提示＋强调描边），当前只有「当前章进度」用 */
	private ringCard(parent: HTMLElement, title: string, ratio: number, sub: string, onDblClick?: () => void): void {
		const pct = Math.max(0, Math.min(1, ratio));
		const card = parent.createDiv({ cls: "aw-db-ring-card" });
		if (onDblClick) {
			card.addClass("is-clickable");
			setTooltip(card, "双击打开当前章准备写作");
			card.addEventListener("dblclick", onDblClick);
		}
		const ring = card.createDiv({ cls: "aw-db-ring" });
		const svg = ring.createSvg("svg", { cls: "aw-db-ring-svg", attr: { viewBox: "0 0 120 120", "aria-hidden": "true" } });
		svg.createSvg("circle", { cls: "aw-db-ring-bg", attr: { cx: "60", cy: "60", r: "52" } });
		svg.createSvg("circle", { cls: "aw-db-ring-fg", attr: { cx: "60", cy: "60", r: "52", pathLength: "100", "stroke-dasharray": "100", "stroke-dashoffset": (100 - pct * 100).toFixed(2) } });
		const label = ring.createDiv({ cls: "aw-db-ring-label" });
		label.createDiv({ text: `${String(Math.round(ratio * 100))}%`, cls: "aw-db-ring-pct" });
		label.createDiv({ text: "进度", cls: "aw-db-ring-cap" });
		card.createDiv({ text: title, cls: "aw-db-ring-title" });
		card.createDiv({ text: sub, cls: "aw-db-ring-sub" });
	}

	private renderTypingBlock(m?: DashboardModel): void {
		const body = m ? this.section("码字统计", "feather") : this.typingEl;
		if (!body) return;
		this.typingEl = body;
		// 定时刷新/换粒度重绘前先记住图表横向位置，重绘后还原（换粒度/切书由 chartScrollLeft=null 接管）
		if (this.chartScrollEl && this.chartScrollEl.isConnected) this.chartScrollLeft = this.chartScrollEl.scrollLeft;
		this.chartScrollEl = null;
		body.empty();
		const t = this.typing;
		if (!t) {
			body.createDiv({ text: "无法读取码字统计：尚未激活小说或《码字记录.md》读取失败。", cls: "aw-db-empty" });
			return;
		}
		this.renderChart(body); // v0.4.19+：码字统计只保留柱状图，不再显示文字读数
	}

	/**
	 * 码字柱状图（v0.4.19+）：三项指标同图不同色；x＝时间（书创建日→今天），y＝该粒度综合值。
	 * 左轴＝字数（只给“码字”柱），右轴＝分钟（码字时长/摸鱼时长共用）；周/月粒度＝桶内逐天求和。
	 * 横向滚动；默认滚到最近 20 个时间桶（日粒度即最近 20 天），定时刷新保留滚动位置。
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
		this.chartLegendItem(legend, "码字", "is-chars");
		this.chartLegendItem(legend, "码字时长", "is-active");
		this.chartLegendItem(legend, "摸鱼时长", "is-pause");
		const buckets = buildDashboardChart(this.typing.daily, this.chartCreatedAt, this.chartUnit, Date.now());
		if (!buckets.length) {
			wrap.createDiv({ text: "还没有码字记录。", cls: "aw-db-empty" });
			return;
		}
		const maxChars = Math.max(1, ...buckets.map((b) => b.chars));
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
		for (const b of buckets) {
			const group = bars.createDiv({ cls: "aw-db-chart-group" });
			group.setCssStyles({ width: `${String(slot)}px` });
			setTooltip(group, `${b.key} · 码字 ${b.chars.toLocaleString()} 字 · 码字 ${durText(b.activeMs)} · 摸鱼 ${durText(b.pauseMs)}`);
			this.chartBar(group, "is-chars", (b.chars / maxChars) * 100);
			this.chartBar(group, "is-active", (b.activeMs / 60_000 / maxMin) * 100);
			this.chartBar(group, "is-pause", (b.pauseMs / 60_000 / maxMin) * 100);
		}
		const labels = plot.createDiv({ cls: "aw-db-chart-labels" });
		for (const b of buckets) {
			const el = labels.createDiv({ text: dashboardChartAxisLabel(b.startMs, this.chartUnit), cls: "aw-db-chart-xlabel" });
			el.setCssStyles({ width: `${String(slot)}px` });
		}
		this.chartAxis(main, maxMin, false);
		const target = this.chartScrollLeft ?? Math.max(0, scroll.scrollWidth - slot * 20);
		this.chartScrollLeft = target;
		scroll.scrollLeft = target;
		window.requestAnimationFrame(() => { if (scroll.isConnected) scroll.scrollLeft = target; }); // 首帧宽度未定兜底
	}

	private chartLegendItem(parent: HTMLElement, text: string, cls: string): void {
		const item = parent.createDiv({ cls: "aw-db-chart-legend-item" });
		item.createSpan({ cls: `aw-db-chart-dot ${cls}` });
		item.createSpan({ text });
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

	private chartBar(parent: HTMLElement, cls: string, pct: number): void {
		const bar = parent.createDiv({ cls: `aw-db-bar ${cls}` });
		const h = pct <= 0 ? 0 : Math.max(1.5, Math.min(100, pct));
		bar.setCssStyles({ height: `${h.toFixed(2)}%` });
	}

	private renderVolumes(m: DashboardModel): void {
		if (!m.useVolumes) return; // v0.4.19+ 无卷模式（纯「书籍 → 章节」扁平结构）＝整块不显示
		const body = this.section("卷状态", "layers");
		if (!m.volumes.length) {
			body.createDiv({ text: "还没有卷：可在写字台「书籍列表」标题右键「新建卷…」创建。", cls: "aw-db-empty" });
			return;
		}
		const list = body.createDiv({ cls: "aw-db-list" });
		for (const v of m.volumes) this.volumeRow(list, v);
		if (m.unassignedChapters) {
			body.createDiv({ text: `另有 ${String(m.unassignedChapters)} 章未归卷 · ${m.unassignedWords.toLocaleString()} 字`, cls: "aw-db-note" });
		}
	}

	private volumeRow(parent: HTMLElement, v: DashboardModel["volumes"][number]): void {
		const row = parent.createDiv({ cls: `aw-db-row${v.active ? " is-current" : ""}` });
		row.createSpan({ text: v.name, cls: "aw-db-row-main" });
		row.createSpan({ text: `${String(v.chapters)} 章 · ${v.words.toLocaleString()} 字`, cls: "aw-db-row-meta" });
		if (v.active) row.createSpan({ text: "当前", cls: "aw-db-badge" });
	}

	// ---------- 底部三块只读缩略图（v0.4.19+：关系 / 场景 / 事件） ----------

	/** 三块并排：`.aw-db-atlas` 是 flex-wrap 容器＝宽度够就一行三张，不够自动换行 */
	private renderAtlas(): void {
		const body = this.section("关系 · 场景 · 事件", "waypoints");
		const grid = body.createDiv({ cls: "aw-db-atlas" });
		this.atlasRelCard(grid);
		this.atlasSceneCard(grid);
		this.atlasTlCard(grid);
	}

	/** 缩略图卡片骨架：标题＋计数副标题＋图形区（三张卡宽高口径一致，靠 CSS flex 平分/换行）；双击＝打开对应常驻面板 */
	private atlasCard(parent: HTMLElement, kind: DashboardPanelKind, title: string, sub: string): HTMLElement {
		const card = parent.createDiv({ cls: "aw-db-atlas-card" });
		setTooltip(card, `双击打开${PANEL_LABEL[kind]}面板`);
		card.addEventListener("dblclick", () => this.src.openPanel?.(kind));
		const head = card.createDiv({ cls: "aw-db-atlas-head" });
		head.createSpan({ text: title, cls: "aw-db-atlas-title" });
		head.createSpan({ text: sub, cls: "aw-db-atlas-sub" });
		return card.createDiv({ cls: "aw-db-atlas-canvas" });
	}

	/** 人物关系缩略图：复用 `buildRelationGraph`（与关系面板同一套合并口径）+ graph_layout 的力导向与弧线 */
	private atlasRelCard(parent: HTMLElement): void {
		const rows: RelRow[] = [];
		if (this.rel) for (const g of this.rel.groups) for (const r of g.rows) rows.push(r);
		const { nodes, edges } = buildRelationGraph(rows);
		const box = this.atlasCard(parent, "relationship", "人物关系", nodes.length ? `${String(nodes.length)} 人 · ${String(edges.length)} 条` : "");
		if (!nodes.length) {
			box.createDiv({ text: "还没有登记人物关系。", cls: "aw-db-empty" });
			return;
		}
		const W = 320;
		const H = 150;
		const svg = box.createSvg("svg", { cls: "aw-db-atlas-svg", attr: { viewBox: `0 0 ${String(W)} ${String(H)}`, preserveAspectRatio: "xMidYMid meet", "aria-label": "人物关系缩略图" } });
		const layout = forceLayout(
			nodes.map((n) => ({ name: n.name, degree: n.degree })),
			edges.map((e) => ({ a: e.a, b: e.b, weight: e.count })),
			{ width: W, height: H, pad: 24, iterations: 220, hubUp: 0.24 },
		);
		const pos = new Map<string, GraphLayoutNode>();
		for (const p of layout) pos.set(p.name, p);
		for (const e of edges) {
			const pa = pos.get(e.a);
			const pb = pos.get(e.b);
			if (!pa || !pb) continue;
			// 注意：createSvg 的 cls 会原样交给 classList.add，**不能带空格**（多类名必须 setAttribute("class", …)）
			svg.createSvg("path", { cls: "aw-db-atlas-edge", attr: { d: edgeCurvePath(pa, pb) } });
		}
		const labelled = nodes.slice(0, 6).map((n) => n.name); // 只给度数最高的几个人物标名，缩略图里全标会糊
		for (const p of layout) {
			const deg = nodes.find((n) => n.name === p.name)?.degree ?? 0;
			const r = Math.min(6.5, 2.4 + deg * 0.7);
			const dot = svg.createSvg("circle", { cls: "aw-db-atlas-dot", attr: { cx: String(p.x), cy: String(p.y), r: String(r) } });
			const tip = dot.createSvg("title");
			tip.textContent = `${p.name}（${String(deg)} 条）`;
			if (labelled.includes(p.name)) {
				const t = svg.createSvg("text", { cls: "aw-db-atlas-label", attr: { x: String(p.x), y: String(p.y + r + 9), "text-anchor": "middle" } });
				t.textContent = p.name;
			}
		}
	}

	/** 场景缩略图：有画布坐标（`- 位置：x,y`）的场景按真实相对位置落点，其余按网格兜底；关联/父子连线画淡线 */
	private atlasSceneCard(parent: HTMLElement): void {
		const rows = this.scenes ? this.scenes.rows : [];
		const box = this.atlasCard(parent, "scene", "场景", rows.length ? `${String(rows.length)} 个` : "");
		if (!rows.length) {
			box.createDiv({ text: "还没有登记场景。", cls: "aw-db-empty" });
			return;
		}
		const W = 320;
		const H = 150;
		const PAD = 14;
		const pts = this.sceneThumbPoints(rows, PAD, W - PAD, PAD, H - PAD);
		const svg = box.createSvg("svg", { cls: "aw-db-atlas-svg", attr: { viewBox: `0 0 ${String(W)} ${String(H)}`, preserveAspectRatio: "xMidYMid meet", "aria-label": "场景缩略图" } });
		for (const p of pts) {
			for (const other of [p.row.parent, ...(p.row.related ?? [])]) {
				if (!other) continue;
				const q = pts.find((x) => x.row.scene_id === other);
				if (!q) continue;
				svg.createSvg("line", { cls: "aw-db-atlas-link", attr: { x1: String(p.x), y1: String(p.y), x2: String(q.x), y2: String(q.y) } });
			}
		}
		for (const p of pts) {
			const color = sceneTerrainColor(p.row);
			const dot = svg.createSvg("rect", { cls: "aw-db-atlas-scene", attr: { x: String(p.x - 6), y: String(p.y - 4), width: "12", height: "8", rx: "2" } });
			if (color) dot.setAttribute("fill", color);
			const tip = dot.createSvg("title");
			tip.textContent = `${sceneDisplayName(p.row)}${p.row.parent ? "（子场景）" : ""}`;
		}
	}

	/** 场景落点：全无坐标＝等比网格；有坐标＝按真实包围盒等比映射（无坐标的补在包围盒内的网格位上） */
	private sceneThumbPoints(rows: SceneRow[], x0: number, x1: number, y0: number, y1: number): Array<{ row: SceneRow; x: number; y: number }> {
		const real = rows.filter((r) => typeof r.x === "number" && typeof r.y === "number");
		if (!real.length) return this.sceneGridPoints(rows, x0, x1, y0, y1);
		let minX = Infinity;
		let minY = Infinity;
		let maxX = -Infinity;
		let maxY = -Infinity;
		for (const r of real) {
			const rx = r.x ?? 0;
			const ry = r.y ?? 0;
			minX = Math.min(minX, rx);
			minY = Math.min(minY, ry);
			maxX = Math.max(maxX, rx);
			maxY = Math.max(maxY, ry);
		}
		const spanX = maxX - minX;
		const spanY = maxY - minY;
		const mapX = (v: number): number => (spanX <= 0 ? (x0 + x1) / 2 : x0 + ((v - minX) / spanX) * (x1 - x0));
		const mapY = (v: number): number => (spanY <= 0 ? (y0 + y1) / 2 : y0 + ((v - minY) / spanY) * (y1 - y0));
		const out = rows.map((r) => ({ row: r, x: mapX(r.x ?? minX), y: mapY(r.y ?? minY) }));
		const spare = out.filter((p) => typeof p.row.x !== "number" || typeof p.row.y !== "number");
		if (spare.length) {
			// 无坐标的场景：在包围盒内按网格摊开（不与真实点重合到同一像素）
			const grid = this.sceneGridPoints(spare.map((p) => p.row), x0, x1, y0, y1);
			for (let i = 0; i < spare.length; i++) {
				spare[i].x = grid[i].x;
				spare[i].y = grid[i].y;
			}
		}
		return out;
	}

	/** 网格落点（无坐标退化布局）：列数≈√n，格子中心均匀铺满给定框 */
	private sceneGridPoints(rows: SceneRow[], x0: number, x1: number, y0: number, y1: number): Array<{ row: SceneRow; x: number; y: number }> {
		const cols = Math.max(1, Math.ceil(Math.sqrt(rows.length)));
		const lineCount = Math.max(1, Math.ceil(rows.length / cols));
		return rows.map((row, i) => ({
			row,
			x: x0 + (((i % cols) + 0.5) / cols) * (x1 - x0),
			y: y0 + ((Math.floor(i / cols) + 0.5) / lineCount) * (y1 - y0),
		}));
	}

	/** 事件缩略图：按时间点（年→月→日）升序的极简纵向列表，色点走时间线面板的泳道配色 */
	private atlasTlCard(parent: HTMLElement): void {
		const rows = this.tl ? this.tl.rows.slice() : [];
		const box = this.atlasCard(parent, "timeline", "事件", rows.length ? `${String(rows.length)} 条` : "");
		if (!rows.length) {
			box.createDiv({ text: "还没有登记时间线事件。", cls: "aw-db-empty" });
			return;
		}
		rows.sort((a, b) => timelinePointEpochMs(a) - timelinePointEpochMs(b));
		const LIMIT = 30;
		const list = box.createDiv({ cls: "aw-db-atlas-events" });
		for (const r of rows.slice(0, LIMIT)) {
			const row = list.createDiv({ cls: "aw-db-atlas-ev" });
			const dot = row.createSpan({ cls: "aw-db-atlas-evdot" });
			dot.setCssStyles({ background: tlLaneStyle(r.laneIndex).color });
			row.createSpan({ text: timelineTimeText(r), cls: "aw-db-atlas-evtime" });
			row.createSpan({ text: tlRowName(r) || "未命名事件", cls: "aw-db-atlas-evname" });
		}
		if (rows.length > LIMIT) box.createDiv({ text: `仅列前 ${String(LIMIT)} 条（共 ${String(rows.length)} 条）。`, cls: "aw-db-note" });
	}
}
