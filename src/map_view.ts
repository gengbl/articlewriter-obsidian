// v0.4.25+ 世界地图面板：ItemView 视图（移植自 fantasy-map-editor js/app.js 的 UI 装配＋index.html 面板结构）。
// 工程持久化＝书目录《案头资料/世界地图.md》（map_doc 双向序列化；main.ts 注入 WorldMapIO 负责 vault 读写）。
// 自动落盘：所有变更遵循「先 pushUndo 再变更」纪律 → MapState.onUndoPush 钩子 → 1.5s 防抖写盘；onClose 冲刷。
// 导出：SVG/PNG/JPG 落《案头资料/地图导出/》（位图 1x/2x/4x 可选）。
// 快捷键：V/H/P/E/L/G/F/W/M/T/C/O/R 切工具；Ctrl+Z/Y 撤销重做；Delete 删除选中；Esc 取消；Enter 编辑文字/城市；空格+拖动平移。

import { ItemView, Notice, Platform, type WorkspaceLeaf } from "obsidian";
import { buildMapSVG, canvasToBlob, exportTimestamp, renderToCanvas, withWhiteBase } from "./map_export";
import { MapGen } from "./mapgen";
import { MapRenderer } from "./map_renderer";
import { buildScenePolygons, orderScenePolygons, SCENE_TEXT_COLOR, SCENE_TEXT_FONT_SIZE, type MapSceneInput, type ScenePlacementWrite } from "./map_scene_import";
import { MapState } from "./map_state";
import { MapTools } from "./map_tools";
import { ConfirmModal } from "./modals";
import { COUNTRY_COLORS, emptyMapDoc, LAYER_LABEL, LAYER_TERRAIN, REGION_TYPES, regionType } from "./map_types";
import type { MapDoc, MapObject, MapPolygonObj, MapTextObj } from "./map_types";

/**
 * vault 读写注入（main.ts 实现）：视图不直接摸 vault/app 路径。
 * load 返回 null＝《世界地图.md》不存在；解析失败＝抛错（视图提示并按空文档打开，不覆盖原文件）。
 */
export interface WorldMapIO {
	load(): Promise<MapDoc | null>;
	save(doc: MapDoc): Promise<void>;
	/** 导出落盘《案头资料/地图导出/》；返回完整路径（同名自动加序号）。string＝SVG 文本，ArrayBuffer＝位图 */
	writeExport(fileName: string, data: string | ArrayBuffer): Promise<string>;
	/** v0.4.25+ 场景导入：当前小说三层《场景.md》（书/卷/章）扁平化行（main.ts 把场景面板快照映射成 MapSceneInput） */
	readScenes(): Promise<MapSceneInput[]>;
	/** v0.4.25+ 场景导入：自动布点写回 `- 地图位置：`（按来源文档合并落盘；返回成功写入条数） */
	writeSceneMapPositions(writes: ScenePlacementWrite[]): Promise<number>;
}

/** 13 种工具（id＝MapState.tool 取值；kbd＝快捷键） */
const TOOL_DEFS: Array<{ id: string; icon: string; name: string; kbd: string; title: string }> = [
	{ id: "select", icon: "➤", name: "选择", kbd: "V", title: "选择/移动" },
	{ id: "pan", icon: "✋", name: "平移", kbd: "H", title: "平移画布" },
	{ id: "pen", icon: "✏️", name: "画笔", kbd: "P", title: "画笔（手绘线条）" },
	{ id: "eraser", icon: "🧹", name: "橡皮", kbd: "E", title: "橡皮擦（点掉对象）" },
	{ id: "line", icon: "📏", name: "直线", kbd: "L", title: "直线" },
	{ id: "polygon", icon: "⬠", name: "多边形", kbd: "G", title: "多边形-国界（点起点闭合）" },
	{ id: "freeform", icon: "🎨", name: "区域", kbd: "F", title: "自由区域-填色" },
	{ id: "river", icon: "🌊", name: "河流", kbd: "W", title: "河流（自然蜿蜒）" },
	{ id: "mountain", icon: "⛰️", name: "山脉", kbd: "M", title: "山脉-单击单峰/拖动画山脉" },
	{ id: "text", icon: "T", name: "文字", kbd: "T", title: "文字标注" },
	{ id: "city", icon: "📍", name: "城市", kbd: "C", title: "城市标记" },
	{ id: "compass", icon: "🧭", name: "罗盘", kbd: "O", title: "罗盘玫瑰-装饰" },
	{ id: "legend", icon: "🗒️", name: "图例", kbd: "R", title: "图例-装饰" },
];

/** 快捷键 → 工具 id（与源工程一致） */
const KEY_TOOL_MAP: Record<string, string> = {
	v: "select",
	h: "pan",
	p: "pen",
	e: "eraser",
	l: "line",
	g: "polygon",
	f: "freeform",
	w: "river",
	m: "mountain",
	t: "text",
	c: "city",
	o: "compass",
	r: "legend",
};

/** 错误消息提取（Notice 用） */
function errMsg(e: unknown): string {
	return e instanceof Error ? e.message : String(e);
}

export class WorldMapView extends ItemView {
	static readonly VIEW_TYPE = "articlewriter-worldmap";

	private io: WorldMapIO;
	private built = false;
	private fitPending = false; // 待执行「适应视图」（打开/切书后置位；RO 与文档载入谁先到谁执行，只执行一次）
	private st: MapState | null = null;
	private renderer: MapRenderer | null = null;
	private tools: MapTools | null = null;
	private gen: MapGen | null = null;
	private ro: ResizeObserver | null = null;
	private saveTimer: number | null = null;
	/** 正在改名的图层 id（改名期间点击列表不切换选中、不重建） */
	private renamingLayerId: string | null = null;

	// ---- DOM 引用 ----
	private wrapEl!: HTMLElement;
	private zoomEl!: HTMLElement;
	private topEl!: HTMLElement; // 浮动顶栏（与侧栏同开关收放）
	private sideEl!: HTMLElement; // 浮动侧栏（absolute 右侧，脱离文档流＝画布占满面板）
	private topToggleEl!: HTMLElement; // 工具栏开关（全平台可见；收放顶栏＋侧栏）
	private layerListEl!: HTMLElement;
	private toolBtnEls = new Map<string, HTMLElement>();
	private presetEls = new Map<string, HTMLElement>();
	private fillInput!: HTMLInputElement;
	private strokeInput!: HTMLInputElement;
	private strokeWidthInput!: HTMLInputElement;
	private strokeWidthVal!: HTMLElement;
	private regionGroupEl!: HTMLElement;
	private regionSel!: HTMLSelectElement;
	private countryRowEl!: HTMLElement;
	private countrySel!: HTMLSelectElement;
	private mountainGroupEl!: HTMLElement;
	private smoothGroupEl!: HTMLElement;
	private exportScaleSel!: HTMLSelectElement;
	private oceanCheck!: HTMLInputElement;

	constructor(leaf: WorkspaceLeaf, io: WorldMapIO) {
		super(leaf);
		this.io = io;
	}

	getViewType(): string {
		return WorldMapView.VIEW_TYPE;
	}

	getDisplayText(): string {
		return "世界地图";
	}

	getIcon(): string {
		return "globe";
	}
	async onOpen(): Promise<void> {
		if (!this.built) this.buildUI(this.contentEl);
		this.tools?.attach();
		this.fitPending = true;
		await this.reloadDoc(true);
	}

	async onClose(): Promise<void> {
		this.tools?.detach();
		if (this.ro) {
			this.ro.disconnect();
			this.ro = null;
		}
		await this.flushSave(); // 关面板前把防抖队列里的改动写盘
	}

	/**
	 * 外部触发重载（main.ts 切书时调用）：丢弃待写回定时器（旧书路径已失效），
	 * 按当前书重新加载；新书无《世界地图.md》＝空白画布（不自动生成，避免污染新书目录）。
	 */
	async refresh(): Promise<void> {
		if (this.saveTimer != null) {
			window.clearTimeout(this.saveTimer);
			this.saveTimer = null;
		}
		this.fitPending = true;
		await this.reloadDoc(false);
	}

	/**
	 * 载入文档：initial＝面板首次打开（无文件时生成一张示例地图作起点，与源工程「启动即生成」一致）；
	 * 解析失败＝提示＋空文档打开（绝不覆盖原文件）。
	 */
	private async reloadDoc(initial: boolean): Promise<void> {
		const st = this.st;
		if (!st) return;
		let doc: MapDoc | null;
		try {
			doc = await this.io.load();
		} catch (e) {
			new Notice(`《世界地图.md》解析失败：${errMsg(e)}；已按空白地图打开（原文件未被覆盖）`, 8000);
			st.loadDoc(emptyMapDoc());
			this.afterDocReloaded();
			return;
		}
		if (doc) {
			orderScenePolygons(doc); // v0.4.25+ 载入即修 z 序：子场景画在父场景之上（旧文档对象序可能是父在后＝盖住子场景；幂等、不强制落盘，下次保存自然带上）
			st.loadDoc(doc);
		} else if (initial) {
			this.gen?.generate(); // pushUndo → onUndoPush → 防抖落盘（首次打开即写入示例地图）
		}
		this.afterDocReloaded();
	}

	private afterDocReloaded(): void {
		this.renderLayers();
		this.syncPropInputs();
		this.updatePropGroups(null);
		this.renderer?.render();
		this.tryFit();
	}

	/* ---------- 自动落盘 ---------- */

	/** 防抖落盘（1.5s；变更钩子 onUndoPush 与显式调用共用） */
	private scheduleSave(): void {
		if (this.saveTimer != null) window.clearTimeout(this.saveTimer);
		this.saveTimer = window.setTimeout(() => {
			this.saveTimer = null;
			void this.flushSave();
		}, 1500);
	}

	/** 立即写盘（取消防抖队列）；失败提示不抛出 */
	async flushSave(): Promise<void> {
		if (this.saveTimer != null) {
			window.clearTimeout(this.saveTimer);
			this.saveTimer = null;
		}
		const st = this.st;
		if (!st) return;
		try {
			await this.io.save(st.toDoc());
		} catch (e) {
			new Notice(`保存《世界地图.md》失败：${errMsg(e)}`, 8000);
		}
	}

	/* ---------- UI 构建 ---------- */

	private buildUI(parent: HTMLElement): void {
		this.built = true;
		const root = parent.createDiv({ cls: "aw-map-view" });

		// 状态/工具/生成器（DOM 就绪后建；canvas 注入渲染器）
		const st = new MapState();
		this.st = st;

		/* ---- 主区：画布 + 右侧面板（先建——浮动顶栏要挂进 canvas-wrap 内，absolute 锚点＝wrap） ---- */
		const main = root.createDiv({ cls: "aw-map-main" });
		this.wrapEl = main.createDiv({ cls: "aw-map-canvas-wrap" });
		this.wrapEl.tabIndex = 0; // 键盘快捷键载体（聚焦后生效）
		const canvas = this.wrapEl.createEl("canvas", { cls: "aw-map-canvas" });

		/* ---- 顶部工具栏（v0.4.25+ 浮动化：挂 canvas-wrap 内 absolute 浮在画布上，不占布局高度） ---- */
		this.topEl = this.wrapEl.createDiv({ cls: "aw-map-top" });
		const top = this.topEl;
		const mkTopBtn = (text: string, title: string, cls: string, onClick: () => void): void => {
			const b = top.createEl("button", { cls: "aw-map-btn " + cls, text, attr: { title } });
			b.addEventListener("click", () => onClick());
		};
		mkTopBtn("✨ 生成地图", "按右侧「地图生成」参数程序化生成一张新地图（可撤销）", "is-accent", () => {
			this.gen?.generate();
			this.renderer?.render();
			this.renderLayers();
		});
		mkTopBtn("🗑️ 清空", "移除画布上所有对象（可撤销）", "", () => this.confirmClear());
		mkTopBtn("↩️ 撤销", "撤销 (Ctrl+Z)", "", () => this.doUndo());
		mkTopBtn("↪️ 重做", "重做 (Ctrl+Y)", "", () => this.doRedo());
		top.createDiv({ cls: "aw-map-spacer" });
		top.createSpan({ cls: "aw-map-export-label", text: "导出：" });
		this.exportScaleSel = top.createEl("select", { cls: "aw-map-select", attr: { title: "位图导出分辨率（SVG 为矢量，不受影响）" } });
		for (const s of [1, 2, 4]) this.exportScaleSel.createEl("option", { value: String(s), text: `${String(s)}x` });
		this.exportScaleSel.value = "1";
		mkTopBtn("SVG", "导出为 SVG 矢量图（落《案头资料/地图导出/》）", "is-export", () => void this.exportSVG());
		mkTopBtn("PNG", "导出为 PNG 位图（落《案头资料/地图导出/》）", "is-export", () => void this.exportPNG());
		mkTopBtn("JPG", "导出为 JPG 位图（白底；落《案头资料/地图导出/》）", "is-export", () => void this.exportJPG());

		/* ---- 浮动工具栏开关（顶栏＋侧栏一起收放；桌面默认展开、手机端默认收起＝画布全幅） ---- */
		this.topToggleEl = this.wrapEl.createEl("button", {
			cls: "aw-map-top-toggle",
			text: "⋯ 工具栏",
			attr: { title: "显示/隐藏顶部工具栏与侧栏" },
		});
		this.topToggleEl.addEventListener("click", () => this.toggleTopBar());

		this.wrapEl.createDiv({ cls: "aw-map-hint", text: "左键绘制 · 右键/空格+拖动平移 · 滚轮缩放 · 双击文字/城市编辑 · 点缩放数字适应视图" });
		this.zoomEl = this.wrapEl.createDiv({ cls: "aw-map-zoom", text: "100%", attr: { title: "点击适应视图" } });
		this.zoomEl.addEventListener("click", () => this.fitView());

		this.renderer = new MapRenderer(st, canvas);
		this.gen = new MapGen(st);
		this.tools = new MapTools(st, this.renderer, this.gen, canvas, this.wrapEl);
		this.tools.onZoomChange = (pct) => this.zoomEl.setText(`${String(pct)}%`);
		this.tools.onSelectionChange = (obj) => this.updatePropGroups(obj);

		// 状态变更 → 重渲染（落盘走 onUndoPush 钩子，见下）
		st.onChange(() => this.renderer?.render());
		st.onUndoPush = () => this.scheduleSave();

		// 画布尺寸跟随容器（ResizeObserver 首触发即完成初始尺寸＋首次适应视图）
		this.ro = new ResizeObserver(() => {
			const w = this.wrapEl.clientWidth;
			const h = this.wrapEl.clientHeight;
			if (w > 0 && h > 0) this.renderer?.resize(w, h);
			this.tryFit();
		});
		this.ro.observe(this.wrapEl);

		// 快捷键（wrap 聚焦时生效；点画布即聚焦）
		canvas.addEventListener("mousedown", () => this.wrapEl.focus());
		this.wrapEl.addEventListener("keydown", (e: KeyboardEvent) => this.onKeyDown(e));
		this.wrapEl.addEventListener("keyup", (e: KeyboardEvent) => {
			if (e.key === " " && this.st) this.st.spaceKey = false;
		});

		this.sideEl = root.createDiv({ cls: "aw-map-side" });
		this.buildSidePanel(this.sideEl);
		if (Platform.isMobileApp) {
			// 手机端初始收起顶栏＋侧栏＝画布全幅（开关在画布底部居中）
			this.topEl.addClass("is-hidden");
			this.sideEl.addClass("is-hidden");
		}
	}

	/* ---------- 右侧面板 ---------- */

	private buildSidePanel(side: HTMLElement): void {
		const st = this.st;
		if (!st) return;

		/* ---- 工具 ---- */
		const toolSec = side.createDiv({ cls: "aw-map-sec" });
		toolSec.createDiv({ cls: "aw-map-sec-title", text: "工具" });
		const grid = toolSec.createDiv({ cls: "aw-map-tool-grid" });
		for (const def of TOOL_DEFS) {
			const b = grid.createEl("button", { cls: "aw-map-tool" + (def.id === st.tool ? " is-active" : ""), attr: { title: `${def.title} (${def.kbd})` } });
			b.createSpan({ cls: "aw-map-tool-icon", text: def.icon });
			b.createSpan({ cls: "aw-map-tool-name", text: def.name });
			b.addEventListener("click", () => this.setTool(def.id));
			this.toolBtnEls.set(def.id, b);
		}

		/* ---- 场景（v0.4.25+ 单向导入：三层《场景.md》→ 区域多边形） ---- */
		const sceneSec = side.createDiv({ cls: "aw-map-sec" });
		sceneSec.createDiv({ cls: "aw-map-sec-title", text: "场景" });
		const importBtn = sceneSec.createEl("button", { cls: "aw-map-btn", text: "⤓ 导入场景", attr: { title: "把书/卷/章三层《场景.md》的场景导入为地图区域：有「- 地图边界：」按边界、没有＝四边形；缺「- 地图位置：」自动布点并写回。重复导入＝按场景 id 更新已有区域（不叠加）" } });
		importBtn.addEventListener("click", () => {
			void this.importScenes();
		});
		sceneSec.createDiv({ cls: "aw-map-sec-hint", text: "单向导入：地图是唯一编辑入口，导入后的改动不写回《场景.md》（仅首次自动布点写回一次位置）。" });

		/* ---- 属性 ---- */
		const propSec = side.createDiv({ cls: "aw-map-sec" });
		propSec.createDiv({ cls: "aw-map-sec-title", text: "属性" });

		// 填充颜色（色块＋无填充）
		const fillProp = propSec.createDiv({ cls: "aw-map-prop" });
		fillProp.createDiv({ cls: "aw-map-prop-label", text: "填充颜色" });
		const colorRow = fillProp.createDiv({ cls: "aw-map-color-row" });
		this.fillInput = colorRow.createEl("input", { cls: "aw-map-color" });
		this.fillInput.type = "color";
		this.fillInput.value = st.fill;
		this.fillInput.addEventListener("input", () => {
			st.fill = this.fillInput.value;
			st.noFill = false;
			this.updatePresetActive();
		});
		const noFillBtn = colorRow.createEl("button", { cls: "aw-map-mini-btn", text: "无", attr: { title: "无填充（只描边）" } });
		noFillBtn.addEventListener("click", () => {
			st.noFill = true;
			this.updatePresetActive();
		});

		// 边框颜色
		const strokeProp = propSec.createDiv({ cls: "aw-map-prop" });
		strokeProp.createDiv({ cls: "aw-map-prop-label", text: "边框颜色" });
		this.strokeInput = strokeProp.createEl("input", { cls: "aw-map-color" });
		this.strokeInput.type = "color";
		this.strokeInput.value = st.stroke;
		this.strokeInput.addEventListener("input", () => {
			st.stroke = this.strokeInput.value;
		});

		// 线条粗细 / 画笔大小 / 文字大小
		this.addRangeRow(propSec, "线条粗细 (px)", 1, 20, st.strokeWidth, (v) => {
			st.strokeWidth = v;
		}, (valEl) => (this.strokeWidthVal = valEl));
		this.addRangeRow(propSec, "画笔大小 (px)", 1, 50, st.brushSize, (v) => {
			st.brushSize = v;
		});
		this.addRangeRow(propSec, "文字大小 (px)", 8, 72, st.fontSize, (v) => {
			st.fontSize = v;
		});

		// 区域类型（多边形/区域工具或选中手工区域时显示）
		this.regionGroupEl = propSec.createDiv({ cls: "aw-map-prop is-hidden" });
		this.regionGroupEl.createDiv({ cls: "aw-map-prop-label", text: "区域类型" });
		this.regionSel = this.regionGroupEl.createEl("select", { cls: "aw-map-select" });
		for (const t of REGION_TYPES) this.regionSel.createEl("option", { value: t.id, text: t.name });
		this.regionSel.value = st.regionTypeId;
		this.regionSel.addEventListener("change", () => this.onRegionTypeChange());

		// 归属国家（选中手工区域时显示）
		this.countryRowEl = this.regionGroupEl.createDiv({ cls: "aw-map-prop is-hidden" });
		this.countryRowEl.createDiv({ cls: "aw-map-prop-label", text: "归属国家" });
		this.countrySel = this.countryRowEl.createEl("select", { cls: "aw-map-select", attr: { title: "把手工区域划归某国：用该国颜色、随国家拖动" } });
		this.countrySel.addEventListener("change", () => this.onCountryAttrChange());

		// 山脉大小（山脉工具时显示）
		this.mountainGroupEl = propSec.createDiv({ cls: "aw-map-prop is-hidden" });
		this.addRangeRow(this.mountainGroupEl, "山脉大小 (px)", 4, 40, st.mountainSize, (v) => {
			st.mountainSize = v;
		});

		// 曲线化所有线条（画笔/河流工具时显示）
		this.smoothGroupEl = propSec.createDiv({ cls: "aw-map-prop is-hidden" });
		const smoothBtn = this.smoothGroupEl.createEl("button", { cls: "aw-map-mini-btn", text: "〰️ 曲线化所有线条", attr: { title: "对所有手绘开放线条（画笔/河流）做曲线平滑（已平滑的跳过）" } });
		smoothBtn.addEventListener("click", () => {
			const n = st.smoothAllPaths();
			if (n > 0) new Notice(`已曲线化 ${String(n)} 条手绘线条`, 3000);
		});

		/* ---- 预设配色 ---- */
		const presetSec = side.createDiv({ cls: "aw-map-sec" });
		presetSec.createDiv({ cls: "aw-map-sec-title", text: "预设配色" });
		const presetWrap = presetSec.createDiv({ cls: "aw-map-presets" });
		for (const c of COUNTRY_COLORS) {
			const sw = presetWrap.createDiv({ cls: "aw-map-swatch", attr: { title: c } });
			sw.style.background = c;
			sw.addEventListener("click", () => {
				st.fill = c;
				st.noFill = false;
				this.fillInput.value = c;
				this.updatePresetActive();
			});
			this.presetEls.set(c, sw);
		}

		/* ---- 地图生成 ---- */
		const genSec = side.createDiv({ cls: "aw-map-sec" });
		genSec.createDiv({ cls: "aw-map-sec-title", text: "地图生成" });
		this.addRangeRow(genSec, "国家数量", 2, 12, st.doc.gen.countryCount, (v) => {
			st.doc.gen.countryCount = v;
			this.scheduleSave();
		});
		this.addRangeRow(genSec, "地形起伏 (%)", 0, 100, st.doc.gen.terrain, (v) => {
			st.doc.gen.terrain = v;
			this.scheduleSave();
		});
		this.addRangeRow(genSec, "细节程度 (%)", 0, 100, st.doc.gen.detail, (v) => {
			st.doc.gen.detail = v;
			this.scheduleSave();
		});
		this.addCheckRow(genSec, "生成河流", st.doc.gen.rivers, "", (on) => {
			st.doc.gen.rivers = on;
			this.scheduleSave();
		});
		this.addCheckRow(genSec, "生成山脉", st.doc.gen.mountains, "", (on) => {
			st.doc.gen.mountains = on;
			this.scheduleSave();
		});
		this.addCheckRow(genSec, "羊皮纸背景", st.doc.gen.parchment, "", (on) => {
			st.doc.gen.parchment = on;
			this.renderer?.render();
			this.scheduleSave();
		});
		this.oceanCheck = this.addCheckRow(genSec, "海洋底色（非陆地=海）", st.doc.gen.ocean, "勾选=铺整幅海面；取消=移除海洋（均可撤销）", (on) => {
			st.setOcean(on); // 场景实时同步（pushUndo → 落盘钩子）
		});
		this.addCheckRow(genSec, "近海岛屿（归属国家）", st.doc.gen.islands, "", (on) => {
			st.doc.gen.islands = on;
			this.scheduleSave();
		});
		this.addCheckRow(genSec, "国界沿地形走向", st.doc.gen.borderTerrain, "", (on) => {
			st.doc.gen.borderTerrain = on;
			this.scheduleSave();
		});
		this.addCheckRow(genSec, "自动放置罗盘/图例", st.doc.gen.decor, "", (on) => {
			st.doc.gen.decor = on;
			this.scheduleSave();
		});

		/* ---- 拖动与分离 ---- */
		const elasticSec = side.createDiv({ cls: "aw-map-sec" });
		elasticSec.createDiv({ cls: "aw-map-sec-title", text: "拖动与分离" });
		const elasticProp = elasticSec.createDiv({ cls: "aw-map-prop" });
		const elasticLab = elasticProp.createDiv({ cls: "aw-map-prop-label", attr: { title: "拖动相邻国家分离时：拖动距离小于该值，相接处不裂开变海洋（弹性接触，邻国边界弹性跟随）；超过该值才在相接处出现海洋。修改后立即生效。" } });
		elasticLab.createSpan({ text: "分离阈值 (px) " });
		const elasticInput = elasticProp.createEl("input", { cls: "aw-map-num" });
		elasticInput.type = "number";
		elasticInput.min = "0";
		elasticInput.max = "500";
		elasticInput.step = "1";
		elasticInput.value = String(st.doc.elasticContactPx);
		elasticInput.addEventListener("change", () => {
			const v = Number.parseInt(elasticInput.value, 10);
			if (!Number.isNaN(v) && v >= 0) {
				st.doc.elasticContactPx = v;
				this.scheduleSave();
			}
		});

		/* ---- 图层 ---- */
		const layerSec = side.createDiv({ cls: "aw-map-sec" });
		layerSec.createDiv({ cls: "aw-map-sec-title", text: "图层" });
		this.layerListEl = layerSec.createDiv({ cls: "aw-map-layers" });
		const addLayerBtn = layerSec.createEl("button", { cls: "aw-map-btn aw-map-btn-wide", text: "＋ 新建图层" });
		addLayerBtn.addEventListener("click", () => {
			st.addLayer(); // pushUndo → 落盘钩子；emit → 重渲染
			this.renderLayers();
		});
	}

	/** 滑杆行：标签＋当前值＋range；valEl 回调带回数值显示元素（外部需要同步时记引用） */
	private addRangeRow(sec: HTMLElement, label: string, min: number, max: number, value: number, onInput: (v: number) => void, onValEl?: (el: HTMLElement) => void): HTMLInputElement {
		const prop = sec.createDiv({ cls: "aw-map-prop" });
		const lab = prop.createDiv({ cls: "aw-map-prop-label" });
		lab.createSpan({ text: `${label} ` });
		const valEl = lab.createSpan({ cls: "aw-map-prop-val", text: String(value) });
		const input = prop.createEl("input", { cls: "aw-map-range" });
		input.type = "range";
		input.min = String(min);
		input.max = String(max);
		input.value = String(value);
		input.addEventListener("input", () => {
			const v = Number(input.value);
			valEl.setText(String(v));
			onInput(v);
		});
		if (onValEl) onValEl(valEl);
		return input;
	}

	/** 勾选行：checkbox＋文字 */
	private addCheckRow(sec: HTMLElement, label: string, checked: boolean, title: string, onChange: (on: boolean) => void): HTMLInputElement {
		const row = sec.createEl("label", { cls: "aw-map-check-row", attr: title ? { title } : {} });
		const input = row.createEl("input");
		input.type = "checkbox";
		input.checked = checked;
		row.appendText(` ${label}`);
		input.addEventListener("change", () => onChange(input.checked));
		return input;
	}

	/* ---------- 图层列表 ---------- */

	private renderLayers(): void {
		const st = this.st;
		if (!st) return;
		this.layerListEl.empty();
		// 手动双击检测（列表会重建，不能依赖 DOM 节点同一性）
		let lastClick: { id: string; t: number } = { id: "", t: 0 };
		for (const layer of st.doc.layers) {
			const item = this.layerListEl.createDiv({ cls: "aw-map-layer" + (layer.id === st.activeLayerId ? " is-active" : "") });
			const visBtn = item.createEl("button", { cls: "aw-map-layer-btn", text: layer.visible ? "👁" : "—", attr: { title: layer.visible ? "隐藏图层" : "显示图层" } });
			visBtn.addEventListener("click", (e) => {
				e.stopPropagation();
				layer.visible = !layer.visible;
				this.scheduleSave(); // 可见性不进撤销栈（与源工程一致），单独落盘
				this.renderer?.render();
				this.renderLayers();
			});
			const name = item.createSpan({ cls: "aw-map-layer-name", text: layer.name, attr: { title: "双击重命名" } });
			const delBtn = item.createEl("button", { cls: "aw-map-layer-btn", text: "✕", attr: { title: "删除图层（连同其上对象；可撤销）" } });
			delBtn.addEventListener("click", (e) => {
				e.stopPropagation();
				st.removeLayer(layer.id);
				this.renderLayers();
			});
			item.addEventListener("click", () => {
				if (this.renamingLayerId === layer.id) return; // 改名输入框内的点击：不切换选中、不重建列表
				const now = Date.now();
				if (lastClick.id === layer.id && now - lastClick.t < 400) {
					lastClick = { id: "", t: 0 };
					this.startLayerRename(layer.id, name);
					return;
				}
				lastClick = { id: layer.id, t: now };
				if (st.activeLayerId !== layer.id) {
					st.activeLayerId = layer.id;
					this.renderLayers();
				}
			});
		}
	}

	/** 图层名内联编辑：Enter/失焦提交，Esc 取消；空名或重名不生效（md 名称映射须唯一） */
	private startLayerRename(layerId: string, nameEl: HTMLElement): void {
		const st = this.st;
		if (!st || this.renamingLayerId) return;
		const layer = st.getLayer(layerId);
		if (!layer || !nameEl.parentNode) return;
		this.renamingLayerId = layerId;

		const input = nameEl.doc.createElement("input"); // 承载元素的 doc（prefer-active-doc）
		input.type = "text";
		input.className = "aw-map-layer-name-input";
		input.value = layer.name;
		nameEl.replaceWith(input);
		input.focus();
		input.select();

		let done = false;
		const finish = (commit: boolean): void => {
			if (done) return;
			done = true;
			this.renamingLayerId = null;
			if (commit && !st.renameLayer(layerId, input.value)) {
				new Notice("图层名为空或已被其它图层使用，未改名", 3000);
			}
			this.renderLayers();
		};
		input.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.key === "Enter") finish(true);
			else if (e.key === "Escape") finish(false);
		});
		input.addEventListener("blur", () => finish(true));
	}

	/* ---------- 属性面板同步 ---------- */

	/**
	 * 工具相关属性组的显隐（与源工程 updatePropGroups 同口径）：
	 * 区域类型＝多边形/区域工具激活或选中手工区域；归属国家＝选中手工区域；
	 * 山脉大小＝山脉工具；曲线化按钮＝画笔/河流工具。
	 */
	private updatePropGroups(selObj: MapObject | null): void {
		const st = this.st;
		if (!st) return;
		const t = st.tool;
		const isManualRegion = !!(selObj && selObj.type === "polygon" && !selObj.country && !selObj.coast && !selObj.ocean);
		this.regionGroupEl.toggleClass("is-hidden", !(t === "polygon" || t === "freeform" || isManualRegion));
		this.countryRowEl.toggleClass("is-hidden", !isManualRegion);
		if (isManualRegion && selObj && selObj.type === "polygon") {
			this.refreshCountryAttrOptions();
			// 下拉定位到该区域当前类型（改下拉＝改它的类型）
			if (selObj.region && REGION_TYPES.some((x) => x.id === selObj.region)) this.regionSel.value = selObj.region;
		}
		this.mountainGroupEl.toggleClass("is-hidden", t !== "mountain");
		this.smoothGroupEl.toggleClass("is-hidden", !(t === "pen" || t === "river"));
	}

	/** 归属国家下拉候选＝全部国家名（去重） */
	private refreshCountryAttrOptions(): void {
		const st = this.st;
		if (!st) return;
		const names: string[] = [];
		const seen = new Set<string>();
		for (const o of st.doc.objects) {
			if (o.type === "polygon" && o.country && !seen.has(o.country)) {
				seen.add(o.country);
				names.push(o.country);
			}
		}
		this.countrySel.empty();
		this.countrySel.createEl("option", { value: "", text: "无" });
		for (const n of names) this.countrySel.createEl("option", { value: n, text: n });
		this.countrySel.value = "";
	}

	/** 区域类型切换：预设样式同步到绘制属性；选中手工区域→直接改它的类型（「国家」＝转正） */
	private onRegionTypeChange(): void {
		const st = this.st;
		if (!st) return;
		const t = regionType(this.regionSel.value);
		st.regionTypeId = t.id;
		// 同步预设样式到绘制属性
		st.fill = t.fill;
		st.noFill = false;
		st.stroke = t.stroke;
		st.strokeWidth = t.strokeWidth;
		this.fillInput.value = t.fill;
		this.strokeInput.value = t.stroke;
		this.strokeWidthVal.setText(String(t.strokeWidth));
		this.updatePresetActive();
		// 若当前选中了一个手工区域（非国家/海岸线/海洋底色）→ 直接改它的类型
		const sel = st.selectedId ? st.getObject(st.selectedId) : null;
		if (sel && sel.type === "polygon" && !sel.country && !sel.coast && !sel.ocean) {
			st.pushUndo();
			if (t.id === "country") {
				// 改成「国家」→ 与绘制时闭合即转正一致：自动国名/国家配色/国名标注，
				// 之后可整国拖动（境内手绘内容随动）、参与边界重算与图例聚合
				this.gen?.promoteRegionToCountry(sel);
			} else {
				sel.region = t.id;
				sel.dash = t.dash;
				sel.fill = t.fill;
				sel.stroke = t.stroke;
				sel.strokeWidth = t.strokeWidth;
			}
			this.updatePropGroups(sel || null); // 转正后区域面板应收起（就地变更，引用仍是同一对象）
			this.renderer?.render();
		}
	}

	/** 归属国家：把手工区域划归某国 → 用该国颜色、随国家拖动 */
	private onCountryAttrChange(): void {
		const st = this.st;
		if (!st) return;
		const name = this.countrySel.value;
		const sel = st.selectedId ? st.getObject(st.selectedId) : null;
		if (!name || !sel || sel.type !== "polygon" || sel.country || sel.coast || sel.ocean) {
			this.countrySel.value = "";
			return;
		}
		const proto = st.doc.objects.find((o) => o.type === "polygon" && o.country === name);
		st.pushUndo();
		sel.country = name;
		sel.island = true;
		if (proto && proto.type === "polygon") {
			sel.fill = proto.fill;
			sel.stroke = proto.stroke;
			sel.strokeWidth = proto.strokeWidth;
			sel.dash = null;
		}
		this.countrySel.value = "";
		this.updatePropGroups(sel || null); // 已属国家 → 区域面板收起
		this.renderer?.render();
	}

	private updatePresetActive(): void {
		const st = this.st;
		if (!st) return;
		for (const [c, el] of this.presetEls) el.toggleClass("is-active", c === st.fill && !st.noFill);
	}

	/** 文档载入后把控件初值同步到状态（区域类型下拉/海洋勾选等） */
	private syncPropInputs(): void {
		const st = this.st;
		if (!st) return;
		this.regionSel.value = st.regionTypeId;
		this.oceanCheck.checked = st.doc.gen.ocean;
		this.fillInput.value = st.fill;
		this.strokeInput.value = st.stroke;
		this.updatePresetActive();
	}

	/* ---------- 工具切换 / 撤销重做 / 清空 ---------- */

	private setTool(tool: string): void {
		const st = this.st;
		if (!st) return;
		st.tool = tool;
		for (const [id, el] of this.toolBtnEls) el.toggleClass("is-active", id === tool);
		// 切到非多边形工具时取消未完成的多边形（移除半截图形）；多边形工具自身保留续画
		if (tool !== "polygon") this.tools?.cancelTransient();
		this.updatePropGroups(null);
	}

	/** 浮动工具栏开关：顶栏＋侧栏一起收放（手机端默认收起＝画布全幅） */
	private toggleTopBar(): void {
		const hidden = !this.topEl.hasClass("is-hidden");
		this.topEl.toggleClass("is-hidden", hidden);
		this.sideEl.toggleClass("is-hidden", hidden);
	}

	/**
	 * v0.4.25+ 场景导入（单向）：三层《场景.md》→ 地图区域多边形＋质心场景名文字。
	 * ① io.readScenes 读快照行；② buildScenePolygons 纯函数算多边形/文字/布点；
	 * ③ 自动布点写回 `- 地图位置：`（io.writeSceneMapPositions，失败不拦导入）；
	 * ④ 整批一次 pushUndo（一条撤销）：按 scene 标记幂等——已有＝就地更新，没有＝新增（地形层/标注层）；
	 * ⑤ 《场景.md》已删的场景在地图上的对象保留（Notice 计数，不自动删——地图侧可能已有手工改动）。
	 */
	private async importScenes(): Promise<void> {
		const st = this.st;
		if (!st) return;
		let rows: MapSceneInput[];
		try {
			rows = await this.io.readScenes();
		} catch (e) {
			new Notice(`读取场景失败：${errMsg(e)}`);
			return;
		}
		if (!rows.length) {
			new Notice("《场景.md》（书/卷/章三层）没有场景条目");
			return;
		}
		const built = buildScenePolygons(rows, st.doc.canvasWidth, st.doc.canvasHeight);
		if (!built.polys.length) {
			new Notice(built.skipped.length ? `${String(built.skipped.length)} 个场景被拒收（场景名含分段符「；」）` : "没有可导入的场景");
			return;
		}
		// ③ 自动布点写回（一次性引导；失败仅提示、不拦导入）
		let written = 0;
		if (built.writes.length) {
			try {
				written = await this.io.writeSceneMapPositions(built.writes);
			} catch (e) {
				new Notice(`场景地图位置写回失败：${errMsg(e)}（区域仍照常导入）`);
			}
		}
		// ④ 整批一次撤销点；scene 标记幂等
		st.pushUndo();
		const polyByScene = new Map<string, MapPolygonObj>();
		const textByScene = new Map<string, MapTextObj>();
		for (const obj of st.doc.objects) {
			if (obj.type === "polygon" && obj.scene) polyByScene.set(obj.scene, obj);
			else if (obj.type === "text" && obj.scene) textByScene.set(obj.scene, obj);
		}
		let added = 0;
		let updated = 0;
		for (const spec of built.polys) {
			const existing = polyByScene.get(spec.sceneId);
			if (existing) {
				existing.points = spec.points;
				existing.fill = spec.fill;
				existing.stroke = spec.stroke;
				existing.strokeWidth = spec.strokeWidth;
				existing.label = spec.name;
				existing.sceneParent = spec.parent; // v0.4.25+ 父级同步（undefined＝升顶层；同级碰撞判定用）
				updated++;
			} else {
				st.addObject({
					type: "polygon",
					layerId: LAYER_TERRAIN,
					points: spec.points,
					fill: spec.fill,
					stroke: spec.stroke,
					strokeWidth: spec.strokeWidth,
					label: spec.name,
					scene: spec.sceneId,
					sceneParent: spec.parent, // v0.4.25+ 同级碰撞判定（仅同父兄弟互碰）
				});
				added++;
			}
		}
		for (const spec of built.texts) {
			const existing = textByScene.get(spec.sceneId);
			if (existing) {
				existing.x = spec.x;
				existing.y = spec.y;
				existing.text = spec.name;
			} else {
				st.addObject({
					type: "text",
					layerId: LAYER_LABEL,
					x: spec.x,
					y: spec.y,
					text: spec.name,
					fontSize: SCENE_TEXT_FONT_SIZE,
					fill: SCENE_TEXT_COLOR,
					halo: true,
					align: "center",
					scene: spec.sceneId,
				});
			}
		}
		orderScenePolygons(st.doc); // v0.4.25+ 导入后修 z 序：子场景画在父场景之上（同一撤销点内，撤销可回退旧序）
		// ⑤ 陈旧标记计数（《场景.md》已删的场景；对象保留）
		const alive = new Set(rows.map((r) => r.sceneId));
		let stale = 0;
		for (const obj of st.doc.objects) {
			if ((obj.type === "polygon" || obj.type === "text") && obj.scene && !alive.has(obj.scene)) stale++;
		}
		this.renderer?.render();
		this.scheduleSave();
		const parts = [`新增 ${String(added)}`, `更新 ${String(updated)}`];
		if (written) parts.push(`写回位置 ${String(written)}`);
		if (built.skipped.length) parts.push(`拒收 ${String(built.skipped.length)}`);
		if (stale) parts.push(`保留陈旧标记 ${String(stale)}`);
		new Notice(`场景导入完成：${parts.join(" · ")}`);
	}

	private doUndo(): void {
		const st = this.st;
		if (!st) return;
		st.undo();
		this.renderer?.render();
		this.renderLayers();
		this.updatePropGroups(null);
		this.scheduleSave(); // undo 不压栈，落盘须显式安排
	}

	private doRedo(): void {
		const st = this.st;
		if (!st) return;
		st.redo();
		this.renderer?.render();
		this.renderLayers();
		this.updatePropGroups(null);
		this.scheduleSave();
	}

	private confirmClear(): void {
		new ConfirmModal(this.app, "清空画布", "确定清空画布上的所有对象吗？（可撤销）", "清空", () => {
			const st = this.st;
			if (!st) return;
			st.clear();
			this.renderer?.render();
		}).open();
	}

	/* ---------- 键盘快捷键 ---------- */

	private onKeyDown(e: KeyboardEvent): void {
		const st = this.st;
		if (!st) return;
		// 输入框/下拉框聚焦时不触发快捷键（内联文字编辑/图层改名/区域下拉）
		// 跨窗安全的目标类型判定（prefer-instanceof：EventTarget 无 instanceOf，用 in 收窄取 tagName）
		const tgt = e.target;
		const tag = tgt && typeof tgt === "object" && "tagName" in tgt ? String(tgt.tagName) : "";
		if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

		if (e.ctrlKey || e.metaKey) {
			if (e.key === "z" || e.key === "Z") {
				e.preventDefault();
				this.doUndo();
			} else if (e.key === "y" || e.key === "Y") {
				e.preventDefault();
				this.doRedo();
			}
			return;
		}

		// 空格按住＝平移修饰（tools 的 mousedown 据此进入平移分支）
		if (e.key === " ") {
			st.spaceKey = true;
			e.preventDefault();
			return;
		}

		// Enter：编辑选中的文字 / 城市名
		if (e.key === "Enter") {
			if (this.tools?.editSelected()) e.preventDefault();
			return;
		}

		const tool = KEY_TOOL_MAP[e.key.toLowerCase()];
		if (tool) {
			this.setTool(tool);
			return;
		}

		if (e.key === "Delete" || e.key === "Backspace") {
			if (st.selectedId) {
				e.preventDefault();
				st.pushUndo();
				st.removeObject(st.selectedId);
				this.renderer?.render();
			}
			return;
		}

		if (e.key === "Escape") {
			st.selectedId = null;
			this.tools?.cancelTransient();
			this.updatePropGroups(null);
			this.renderer?.render();
		}
	}

	/* ---------- 视图适配 ---------- */

	/** 待适配且容器已有尺寸＋文档已载入时执行一次 fitView（RO 首触发与文档载入完成两条路径共用） */
	private tryFit(): void {
		if (!this.fitPending || !this.st) return;
		if (this.wrapEl.clientWidth <= 0 || this.wrapEl.clientHeight <= 0) return;
		this.fitPending = false;
		this.fitView();
	}

	/** 按当前动态地图范围把视图缩放到恰好容纳（留 8% 边距）并居中 */
	private fitView(): void {
		const st = this.st;
		if (!st) return;
		const w = this.wrapEl.clientWidth;
		const h = this.wrapEl.clientHeight;
		if (w <= 0 || h <= 0) return;
		const rect = st.getMapRect();
		st.zoom = Math.min(w / rect.w, h / rect.h) * 0.92;
		st.panX = (w - rect.w * st.zoom) / 2 - rect.x * st.zoom;
		st.panY = (h - rect.h * st.zoom) / 2 - rect.y * st.zoom;
		this.zoomEl.setText(`${String(Math.round(st.zoom * 100))}%`);
		this.renderer?.render();
	}

	/* ---------- 导出（落《案头资料/地图导出/》） ---------- */

	private exportScale(): number {
		return Math.min(4, Math.max(1, Number.parseInt(this.exportScaleSel.value, 10) || 1));
	}

	private async exportSVG(): Promise<void> {
		const st = this.st;
		if (!st) return;
		try {
			const svg = buildMapSVG(st);
			const path = await this.io.writeExport(`世界地图_${exportTimestamp()}.svg`, svg);
			new Notice(`SVG 已导出：${path}`, 6000);
		} catch (e) {
			new Notice(`SVG 导出失败：${errMsg(e)}`, 8000);
		}
	}

	private async exportPNG(): Promise<void> {
		await this.exportBitmap("image/png", "png");
	}

	private async exportJPG(): Promise<void> {
		await this.exportBitmap("image/jpeg", "jpg", 0.92);
	}

	/** 位图导出共用：离屏渲染→（JPG 白底垫底）→编码→vault 落盘 */
	private async exportBitmap(mime: string, ext: string, quality?: number): Promise<void> {
		const st = this.st;
		const renderer = this.renderer;
		if (!st || !renderer) return;
		try {
			let canvas = renderToCanvas(st, renderer, this.exportScale(), this.contentEl.doc);
			if (mime === "image/jpeg") canvas = withWhiteBase(canvas, this.contentEl.doc); // JPG 不支持透明，先铺白底
			const blob = await canvasToBlob(canvas, mime, quality);
			const buf = await blob.arrayBuffer();
			const path = await this.io.writeExport(`世界地图_${exportTimestamp()}.${ext}`, buf);
			new Notice(`${ext.toUpperCase()} 已导出：${path}`, 6000);
		} catch (e) {
			new Notice(`${ext.toUpperCase()} 导出失败：${errMsg(e)}`, 8000);
		}
	}
}
