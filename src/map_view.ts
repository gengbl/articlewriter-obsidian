// v0.4.25+ 世界地图面板：ItemView 视图（移植自 fantasy-map-editor js/app.js 的 UI 装配＋index.html 面板结构）。
// 工程持久化＝书级《案头资料/场景.md》「## @世界地图」段（map_doc 双向序列化；《世界地图.md》已废除、旧文件自动迁移；main.ts 注入 WorldMapIO 负责 vault 读写）。
// 自动落盘：所有变更遵循「先 pushUndo 再变更」纪律 → MapState.onUndoPush 钩子 → 1.5s 防抖写盘（含场景条目写回）；onClose 冲刷。
// 场景双向同步：打开即自动同步（新增/更新/删除移除）；地图侧改动（拖动/变形/改名/改色）落盘时写回《场景.md》条目。
// 导出：SVG/PNG/JPG 落《案头资料/地图导出/》（位图 1x/2x/4x 可选）。
// 快捷键：V/H/P/E/L/G/F/W/M/T/C/O/R 切工具；Ctrl+Z/Y 撤销重做；Delete 删除选中；Esc 取消＋工具复位回第一个（v0.4.26+）；Enter 编辑文字/城市、收尾多边形绘制（自动向起点闭合）；空格+拖动平移。

import { ItemView, Notice, Platform, type WorkspaceLeaf } from "obsidian";
import { buildMapSVG, canvasToBlob, exportTimestamp, renderToCanvas, withWhiteBase } from "./map_export";
import { MapGen } from "./mapgen";
import { MapRenderer } from "./map_renderer";
import { buildScenePolygons, orderScenePolygons, planSceneWriteBacks, SCENE_TEXT_COLOR, SCENE_TEXT_FONT_SIZE, type MapSceneInput, type SceneFieldWrite, type ScenePolySpec } from "./map_scene_import";
import { hasOceanFill, MapState } from "./map_state";
import { MapTools } from "./map_tools";
import { collectSceneDescendants } from "./md_docs";
import { ActionMenuModal, ConfirmModal, type ActionItem } from "./modals";
import { BACKGROUND_OPTIONS, BG_OCEAN_ID, COUNTRY_COLORS, emptyMapDoc, LAYER_LABEL, LAYER_TERRAIN, parsePaperStyle, REGION_TYPES, regionType } from "./map_types";
import type { MapCityObj, MapDoc, MapLineObj, MapObject, MapPoint, MapPathObj, MapPolygonObj, MapTextObj } from "./map_types";
import { cityRadiusFor } from "./map_utils";

/**
 * vault 读写注入（main.ts 实现）：视图不直接摸 vault/app 路径。
 * load 返回 null＝书级《场景.md》无「@世界地图」段且无旧《世界地图.md》；解析失败＝抛错（视图提示并按空文档打开，不覆盖原文件）。
 */
export interface WorldMapIO {
	load(): Promise<MapDoc | null>;
	save(doc: MapDoc): Promise<void>;
	/** 导出落盘《案头资料/地图导出/》；返回完整路径（同名自动加序号）。string＝SVG 文本，ArrayBuffer＝位图 */
	writeExport(fileName: string, data: string | ArrayBuffer): Promise<string>;
	/** v0.4.25+ 场景同步：当前小说三层《场景.md》（书/卷/章）扁平化行（main.ts 把场景面板快照映射成 MapSceneInput） */
	readScenes(): Promise<MapSceneInput[]>;
	/** v0.4.25+ 场景写回：地图改动按差异写回《场景.md》条目（按来源文档合并落盘；返回成功写入条数；静默不弹 Notice） */
	writeSceneBacks(writes: SceneFieldWrite[]): Promise<number>;
	/** v0.4.25+ 工具栏「新区域层级」下拉候选（同场景弹窗级别口径：书级恒在、卷/章级有激活卷/章才在；value＝默认选中） */
	sceneLevels(): Promise<{ options: Array<{ value: string; label: string }>; value: string }>;
	/** v0.4.25+ 新绘制区域 → 场景条目（写入选中层级的《场景.md》：边界/中心/颜色一次写全；返回 sceneId＋来源路径，拒绝＝原因字符串） */
	createSceneForRegion(region: { points: MapPoint[]; fill: string }, levelValue: string): Promise<{ sceneId: string; sourcePath: string } | string>;
	/**
	 * v0.4.26+ 地图侧删场景（用户反馈「删除掉的神思乐土重新打开又出现了」）：从《场景.md》整块删除场景条目
	 * （含正文围栏，**不可撤销**——与场景面板 🗑 删除同口径）；deleteChildren＝true 连全部后代场景一起删，
	 * false＝后代场景保留、仅去掉其 `- 父场景：` 引用行（升为顶层）。返回删除的条目数（含后代）；
	 * 失败＝原因字符串（调用方须保留地图对象并提示——条目没删掉、对象删了重开仍会重建）。
	 */
	deleteScenes(sceneIds: string[], deleteChildren: boolean): Promise<number | string>;
}

/** 13 种工具（id＝MapState.tool 取值；kbd＝快捷键） */
const TOOL_DEFS: Array<{ id: string; icon: string; name: string; kbd: string; title: string }> = [
	{ id: "select", icon: "➤", name: "选择", kbd: "V", title: "选择/移动" },
	{ id: "pan", icon: "✋", name: "平移", kbd: "H", title: "平移画布" },
	{ id: "pen", icon: "✏️", name: "画笔", kbd: "P", title: "画笔（手绘线条）" },
	{ id: "eraser", icon: "🧹", name: "橡皮", kbd: "E", title: "橡皮擦（区域只咬掉碰过的部分；线条/文字整块删除）" },
	{ id: "line", icon: "📏", name: "直线", kbd: "L", title: "直线" },
	{ id: "polygon", icon: "⬠", name: "多边形", kbd: "G", title: "多边形（点起点闭合；双击/回车收尾＝最后一点自动向起点闭合；闭合＝新场景）" },
	{ id: "freeform", icon: "🎨", name: "区域", kbd: "F", title: "自由区域-填色（松手闭合；闭合＝新场景）" },
	{ id: "river", icon: "🌊", name: "河流", kbd: "W", title: "河流（自然蜿蜒；关键点可拖动/右键添加删除/简化）" },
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

/** 场景多边形与导入规格已一致（顶点/填充/描边/父级/标签全同＝无需更新；v0.4.25+ 自动同步只在有实际差异时计更新，避免打开面板即无谓落盘） */
function samePolySpec(o: MapPolygonObj, spec: ScenePolySpec): boolean {
	if (o.label !== spec.name || o.fill !== spec.fill || o.stroke !== spec.stroke || o.strokeWidth !== spec.strokeWidth) return false;
	if ((o.sceneParent ?? "") !== (spec.parent ?? "")) return false;
	if (o.points.length !== spec.points.length) return false;
	for (let i = 0; i < o.points.length; i++) {
		if (Math.abs(o.points[i].x - spec.points[i].x) > 0.005 || Math.abs(o.points[i].y - spec.points[i].y) > 0.005) return false;
	}
	return true;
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
	/** v0.4.25+ 场景快照缓存（每次同步刷新）：flush 写回 diff 的「文件状态」基准＝上次同步读到的场景行 */
	private sceneRows: MapSceneInput[] = [];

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
	/** v0.4.26+ 工具栏国家列表（用户要求「增加国家列表，可以双击定位过去」）：按钮＋弹出面板 */
	private countryListBtnEl!: HTMLElement;
	private countryListEl!: HTMLElement;
	/** 面板外点击关闭所挂的宿主文档（打开时登记、关闭时摘除＝prefer-active-doc 口径） */
	private countryListDoc: Document | null = null;
	/** v0.4.26+ 选中改色撤销合档：取色器手势只在第一次 input 压撤销档，change（手势结束）后重新上弦 */
	private recolorUndoArmed = true;
	/** v0.4.26+ 选中改线宽撤销合档：同 recolorUndoArmed 口径（线条粗细滑杆手势第一次 input 压档、change 后重新上弦） */
	private strokeUndoArmed = true;
	/** v0.4.26+ 选中改边框色撤销合档：同 recolorUndoArmed 口径（边框取色器手势第一次 input 压档、change 后重新上弦） */
	private strokeColorUndoArmed = true;
	/** 线条粗细滑杆 input 引用（v0.4.26+ 选中有线宽对象时反显其当前粗细） */
	private strokeRangeInput!: HTMLInputElement;
	/** 文字大小滑杆 input＋数值显示引用（v0.4.26+ 选中文字/城市对象时反显其当前字号） */
	private fontSizeRangeInput!: HTMLInputElement;
	private fontSizeVal!: HTMLElement;
	/** v0.4.26+ 选中改字号撤销合档：同 strokeUndoArmed 口径（文字大小滑杆手势第一次 input 压档、change 后重新上弦） */
	private fontSizeUndoArmed = true;
	/** v0.4.26+ 地图生成块控件登记（滑杆/勾选框）：控件只在 buildUI 建一次、初值来自默认空文档，
	 * 文档载入（重启/切书）后由 syncPropInputs 从 doc.gen 回填——修复「勾选状态不记住、下次启动回到默认值」 */
	private genRangeCtrls: Array<{ input: HTMLInputElement; valEl: HTMLElement; read: () => number }> = [];
	private genCheckCtrls: Array<{ input: HTMLInputElement; read: () => boolean }> = [];
	private mountainGroupEl!: HTMLElement;
	private smoothGroupEl!: HTMLElement;
	/** v0.4.26+ 曲折绘制开关按钮引用（用户要求「保持显示状态，不用该参数的工具选中时禁用而不是隐藏」＝updatePropGroups 切 disabled） */
	private zigzagBtnEl!: HTMLButtonElement;
	private exportScaleSel!: HTMLSelectElement;
	/** v0.4.26+ 背景下拉引用（v0.4.26+ 用户要求「把海洋也加进去」＝四选：素色/羊皮纸/宣纸/海洋；文档载入后 syncPropInputs 同步初值） */
	private bgSel!: HTMLSelectElement;
	/** v0.4.25+ 工具栏「新区域层级」下拉：新绘制区域成场景时写入哪一层《场景.md》 */
	private newSceneLevelSel!: HTMLSelectElement;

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
		void this.populateSceneLevels(); // v0.4.25+ 「新区域层级」候选按当前书激活卷/章填充（异步，不拦打开）
		await this.reloadDoc(true);
	}

	async onClose(): Promise<void> {
		this.closeCountryList(); // v0.4.26+ 国家面板的 document 级监听随之移除
		this.tools?.detach();
		if (this.ro) {
			this.ro.disconnect();
			this.ro = null;
		}
		await this.flushSave(); // 关面板前把防抖队列里的改动写盘
	}

	/**
	 * 外部触发重载（main.ts 切书时调用）：丢弃待写回定时器（旧书路径已失效），
	 * 按当前书重新加载；新书无地图数据＝空白画布（不自动生成，避免污染新书目录）。
	 */
	async refresh(): Promise<void> {
		if (this.saveTimer != null) {
			window.clearTimeout(this.saveTimer);
			this.saveTimer = null;
		}
		this.fitPending = true;
		void this.populateSceneLevels(); // v0.4.25+ 切书后当前卷/章可能变＝「新区域层级」候选重填
		await this.reloadDoc(false);
	}

	/** v0.4.25+ 「新区域层级」下拉候选填充（io.sceneLevels：书级恒在、卷/章级有激活卷/章才在；失败保留现有候选） */
	private async populateSceneLevels(): Promise<void> {
		try {
			const { options, value } = await this.io.sceneLevels();
			const sel = this.newSceneLevelSel;
			if (!sel || !options.length) return;
			sel.setText("");
			for (const o of options) sel.createEl("option", { value: o.value, text: o.label });
			sel.value = options.some((o) => o.value === value) ? value : (options[0]?.value ?? "book");
		} catch { /* 未激活书/状态读不到＝保留现有候选（书级兜底） */ }
	}

	/**
	 * v0.4.25+ 新绘制区域闭合 → 场景条目（用户拍板＝全部转场景，含国家类型——转正逻辑照旧、场景条目并存）：
	 * ① 自由区域（path）就地转 polygon（场景机制只认 polygon；国家类型已被 promoteRegionToCountry 转过）；
	 * ② io.createSceneForRegion 按工具栏所选层级写《场景.md》（边界/中心/颜色一次写全，sceneId＝场景N 自动生成）；
	 * ③ 成功后对象挂 scene 标记（随下次保存落盘＋后续写回/删除同步接管）；失败＝对象保留为普通区域（Notice 原因）。
	 * 注意：撤销绘制不会删已写的场景条目（下次打开同步会把形状补回来）——条目请走场景面板删除。
	 */
	private async regionClosedToScene(obj: MapPolygonObj | MapPathObj): Promise<void> {
		const st = this.st;
		if (!st) return;
		let poly: MapPolygonObj;
		if (obj.type === "polygon") {
			poly = obj;
		} else {
			// path → polygon 置换（新对象承载 scene 标记所需的全部字段；id/layerId 沿用＝撤销快照兼容）
			const converted: MapPolygonObj = {
				type: "polygon",
				id: obj.id,
				layerId: obj.layerId,
				points: obj.points,
				fill: obj.fill,
				stroke: obj.stroke,
				strokeWidth: obj.strokeWidth,
				region: obj.region,
				dash: obj.dash,
			};
			st.removeObject(obj.id);
			st.addObject(converted);
			poly = converted;
		}
		const level = this.newSceneLevelSel?.value || "book";
		let res: { sceneId: string; sourcePath: string } | string;
		try {
			res = await this.io.createSceneForRegion({ points: poly.points, fill: poly.fill }, level);
		} catch (e) {
			new Notice(`新区域创建场景失败：${errMsg(e)}`);
			return;
		}
		if (typeof res === "string") {
			new Notice(res);
			return;
		}
		poly.scene = res.sceneId;
		this.renderer?.render();
		this.scheduleSave();
		new Notice(`已创建场景「${res.sceneId}」（${this.newSceneLevelSel.selectedOptions[0]?.textContent ?? level}）；双击区域可改名`, 6000);
	}

	/**
	 * 载入文档：initial＝面板首次打开（无数据时生成一张示例地图作起点，与源工程「启动即生成」一致）；
	 * 解析失败＝提示＋空文档打开（绝不覆盖原文件）。载入后自动同步场景（v0.4.25+：新增/更新/删除移除）。
	 */
	private async reloadDoc(initial: boolean): Promise<void> {
		const st = this.st;
		if (!st) return;
		let doc: MapDoc | null;
		try {
			doc = await this.io.load();
		} catch (e) {
			new Notice(`世界地图数据解析失败：${errMsg(e)}；已按空白地图打开（原文件未被覆盖）`, 8000);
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
		// v0.4.25+ 打开即自动同步（失败/拒收必提示）；轻量「新增/移除」提示在此（手动「刷新」按钮另走完整汇总）
		const sync = await this.syncScenes();
		if (sync.added || sync.removed) {
			new Notice(`场景同步：${sync.added ? `新增 ${String(sync.added)} · ` : ""}${sync.removed ? `移除 ${String(sync.removed)}（《场景.md》已删除）` : ""}`.replace(/ · $/, ""));
		}
		this.ensureCountryLabels(); // v0.4.26+ 国名标注自愈（用户要求：国家缺名字文字＝在中心靠上补建）
	}

	/** v0.4.26+ 国名标注自愈：有国家缺名字文字（被擦除/删除/旧数据缺失）＝gen 补建＋render＋落盘；无缺失零动作 */
	private ensureCountryLabels(): void {
		const created = this.gen?.ensureCountryLabels() ?? 0;
		if (created > 0) {
			this.renderer?.render();
			this.scheduleSave();
		}
	}

	private afterDocReloaded(): void {
		this.renderLayers();
		this.syncPropInputs();
		this.updatePropGroups([]);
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

	/** 立即写盘（取消防抖队列）；失败提示不抛出。v0.4.25+：落盘前先把场景对象的改动按差异写回《场景.md》条目（拖动/变形/改名/改色全量持久化） */
	async flushSave(): Promise<void> {
		if (this.saveTimer != null) {
			window.clearTimeout(this.saveTimer);
			this.saveTimer = null;
		}
		const st = this.st;
		if (!st) return;
		try {
			const doc = st.toDoc();
			if (this.sceneRows.length) {
				const writes = planSceneWriteBacks(doc, this.sceneRows);
				if (writes.length) {
					await this.io.writeSceneBacks(writes);
					this.applyWriteBacksToCache(writes); // 乐观更新缓存＝下次 flush 不重复写（外部删块场景由打开同步兜底移除）
				}
			}
			await this.io.save(doc);
		} catch (e) {
			new Notice(`保存世界地图失败：${errMsg(e)}`, 8000);
		}
	}

	/** v0.4.25+ 写回成功后同步场景缓存（写回的字段值＝文件新状态；避免同一改动反复写盘） */
	private applyWriteBacksToCache(writes: SceneFieldWrite[]): void {
		const byId = new Map<string, MapSceneInput>();
		for (const r of this.sceneRows) byId.set(r.sceneId, r);
		for (const w of writes) {
			const r = byId.get(w.sceneId);
			if (!r) continue;
			if (w.title !== undefined) r.title = w.title;
			if (w.mapX !== undefined) r.mapX = w.mapX;
			if (w.mapY !== undefined) r.mapY = w.mapY;
			if (w.mapBoundary !== undefined) r.mapBoundary = w.mapBoundary;
			if (w.mapTextX !== undefined) r.mapTextX = w.mapTextX;
			if (w.mapTextY !== undefined) r.mapTextY = w.mapTextY;
			if (w.color !== undefined) r.color = w.color || undefined;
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
		// v0.4.26+ 用户要求「生成地图后增加刷新功能，把场景.md中内容同步到地图」：生成清空全部对象（含场景区域）→ 点一下重新同步
		mkTopBtn("🔄 刷新", "把《场景.md》的场景内容同步到地图（生成新地图后点一下：场景区域/名字重新出现；《场景.md》删掉的场景也会随之移除）", "", () => void this.refreshScenes());
		mkTopBtn("🗑️ 清空", "移除画布上所有对象（可撤销）；有场景时连《场景.md》场景条目一起删除（不可撤销）", "", () => this.confirmClear());
		mkTopBtn("↩️ 撤销", "撤销 (Ctrl+Z)", "", () => this.doUndo());
		mkTopBtn("↪️ 重做", "重做 (Ctrl+Y)", "", () => this.doRedo());
		// v0.4.25+ 新绘制区域 → 场景（用户拍板＝全部转场景）：层级下拉选写入哪一层《场景.md》；候选异步填充（onOpen/refresh）
		top.createSpan({ cls: "aw-map-export-label", text: "新区域层级：" });
		this.newSceneLevelSel = top.createEl("select", { cls: "aw-map-select", attr: { title: "新绘制的区域（多边形/自由区域）闭合后当成场景条目写入哪一层《场景.md》（书/卷/章级；区域可双击改名）" } });
		this.newSceneLevelSel.createEl("option", { value: "book", text: "书级" });
		// v0.4.26+ 用户要求「工具栏上增加国家列表，可以双击定位过去」：按钮开关弹出面板；
		// 面板每次打开按文档重建（国名随改名/增删变化）；双击条目＝定位该国＋选中它
		top.createSpan({ cls: "aw-map-export-label", text: "国家：" });
		this.countryListBtnEl = top.createEl("button", {
			cls: "aw-map-btn aw-map-country-btn",
			text: "列表 ▾",
			attr: { title: "国家列表：单击国名定位到地图上并选中（列表随地图实时刷新）" },
		});
		this.countryListBtnEl.addEventListener("click", () => this.toggleCountryList());
		this.countryListEl = this.wrapEl.createDiv({ cls: "aw-map-country-list is-hidden" });
		top.createDiv({ cls: "aw-map-spacer" });
		// v0.4.26+ 用户要求「把拖动与分离放到生成地图那个工具栏上，放在导出前面」：
		// 原侧栏「拖动与分离」块（分离阈值）整体挪到顶栏、紧贴导出之前（侧栏对应块已移除）
		top.createSpan({ cls: "aw-map-export-label", text: "分离阈值：" });
		const elasticInput = top.createEl("input", {
			cls: "aw-map-num",
			attr: { title: "拖动相邻国家分离时：拖动距离小于该值，相接处不裂开变海洋（弹性接触，邻国边界弹性跟随）；超过该值才在相接处出现海洋。修改后立即生效。" },
		});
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
		this.tools.onSelectionChange = (objs) => this.updatePropGroups(objs);
		this.tools.onRegionClosed = (obj) => void this.regionClosedToScene(obj); // v0.4.25+ 新绘制区域闭合＝新场景（用户拍板＝全部转场景）
		this.tools.onEraseScenes = (sceneIds) => this.eraseSceneConfirm(sceneIds); // v0.4.26+ 橡皮擦场景擦除→确认连删条目（返回＝是否删成；false＝工具侧恢复图形）
		this.tools.onToolReset = () => this.setTool(TOOL_DEFS[0].id); // v0.4.26+ 用户拍板：右键单击→恢复成第一个工具（选择）；绘制收尾不复位＝保持当前工具
		// v0.4.26+ 用户要求「区域的右键菜单上增加删除区域」：置单选后走 Delete 键同一流程
		// （场景标记对象＝确认连删《场景.md》条目；普通对象＝直删＋一条撤销档）
		this.tools.onDeleteRegion = (id) => {
			if (!this.st) return;
			this.st.selectedIds = [id];
			void this.deleteSelected();
		};

		// 状态变更 → 重渲染（落盘走 onUndoPush 钩子，见下）；
		// v0.4.26+ 用户要求国家列表「根据现有地图上的国家实时刷新」：面板开着时随行重建（关着零开销）
		st.onChange(() => {
			this.renderer?.render();
			this.refreshCountryListIfOpen();
		});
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
			// v0.4.26+ 用户要求：工具按钮只显示图标、不显示文字（名称/快捷键移入悬停提示）
			const b = grid.createEl("button", { cls: "aw-map-tool" + (def.id === st.tool ? " is-active" : ""), attr: { title: `${def.name}：${def.title}（${def.kbd}）` } });
			b.createSpan({ cls: "aw-map-tool-icon", text: def.icon });
			b.addEventListener("click", () => this.setTool(def.id));
			this.toolBtnEls.set(def.id, b);
		}

		/* ---- 场景说明块已移除（v0.4.26+ 用户要求去掉双向同步说明；同步＝打开自动＋顶栏「🔄 刷新」手动，无需常驻说明） ---- */

		/* ---- 侧栏 tab：属性 / 地图生成（v0.4.26+ 用户要求「属性」和「地图生成」做成两个 tab 页、默认显示「属性」、预设配色并入「属性」块） ---- */
		const tabBar = side.createDiv({ cls: "aw-map-tabs" });
		const propsTabBtn = tabBar.createEl("button", { cls: "aw-map-tab is-active", text: "属性", attr: { title: "填充/边框颜色、线宽、区域类型等属性与预设配色" } });
		const genTabBtn = tabBar.createEl("button", { cls: "aw-map-tab", text: "地图生成", attr: { title: "程序化生成参数（国家数/地形/河流/山脉/背景等）" } });
		const propsTab = side.createDiv({ cls: "aw-map-tabpane" });
		const genTab = side.createDiv({ cls: "aw-map-tabpane is-hidden" });
		const showTab = (which: "props" | "gen"): void => {
			propsTabBtn.toggleClass("is-active", which === "props");
			genTabBtn.toggleClass("is-active", which === "gen");
			propsTab.toggleClass("is-hidden", which !== "props");
			genTab.toggleClass("is-hidden", which !== "gen");
		};
		propsTabBtn.addEventListener("click", () => showTab("props"));
		genTabBtn.addEventListener("click", () => showTab("gen"));

		/* ---- 属性（「属性」tab 内容；块标题与 tab 标签重复＝不再重复显示） ---- */
		const propSec = propsTab.createDiv({ cls: "aw-map-sec" });

		// 填充颜色＋边框颜色同一行（v0.4.26+ 用户要求「填充颜色和边框颜色放到同一行」）：
		// 两列各占一半（.aw-map-color-duo 横排、子项 flex:1），列内仍是「标签＋控件」竖排
		const colorDuo = propSec.createDiv({ cls: "aw-map-color-duo" });

		// 填充颜色（色块＋无填充）
		const fillProp = colorDuo.createDiv({ cls: "aw-map-prop" });
		fillProp.createDiv({ cls: "aw-map-prop-label", text: "填充颜色" });
		const colorRow = fillProp.createDiv({ cls: "aw-map-color-row" });
		this.fillInput = colorRow.createEl("input", { cls: "aw-map-color" });
		this.fillInput.type = "color";
		this.fillInput.value = st.fill;
		this.fillInput.addEventListener("input", () => {
			st.fill = this.fillInput.value;
			st.noFill = false;
			// v0.4.26+ 选中色块同步改色（用户反馈「颜色无法修改」）：手势首次压撤销档、后续只改色不重复压
			if (this.recolorUndoArmed && this.hasRecolorTarget()) {
				st.pushUndo();
				this.recolorUndoArmed = false;
			}
			this.recolorSelected(st.fill);
			this.updatePresetActive();
		});
		this.fillInput.addEventListener("change", () => {
			this.recolorUndoArmed = true; // 取色器手势结束
		});
		const noFillBtn = colorRow.createEl("button", { cls: "aw-map-mini-btn", text: "无", attr: { title: "无填充（只描边）" } });
		noFillBtn.addEventListener("click", () => {
			st.noFill = true;
			this.updatePresetActive();
		});

		// 边框颜色
		const strokeProp = colorDuo.createDiv({ cls: "aw-map-prop" });
		strokeProp.createDiv({ cls: "aw-map-prop-label", text: "边框颜色" });
		this.strokeInput = strokeProp.createEl("input", { cls: "aw-map-color" });
		this.strokeInput.type = "color";
		this.strokeInput.value = st.stroke;
		this.strokeInput.addEventListener("input", () => {
			st.stroke = this.strokeInput.value;
			// v0.4.26+ 用户要求「颜色也要能重新配置」：边框色直达全部选中有线对象（直线/手绘路径/多边形）
			// ——语义与填充改色对齐（国家整国同改、attached 只改自己）；撤销合档同口径
			// （v0.4.26+ 城市同权：hasStrokeColorTarget＝有线对象＋城市）
			if (this.strokeColorUndoArmed && this.hasStrokeColorTarget()) {
				st.pushUndo();
				this.strokeColorUndoArmed = false;
			}
			this.restrokeColorSelected(this.strokeInput.value);
		});
		this.strokeInput.addEventListener("change", () => {
			this.strokeColorUndoArmed = true; // 取色器手势结束
		});

		// 线条粗细 / 画笔大小 / 文字大小
		// v0.4.26+ 用户要求「选中的线条的精细也可以由工具栏的属性重新调节」：滑杆改粗细同时落到
		// **全部选中的有线宽对象**（直线/手绘路径/多边形，海洋除外）——撤销合档同选中改色口径
		const strokeRange = this.addRangeRow(propSec, "线条粗细 (px)", 1, 20, st.strokeWidth, (v) => {
			st.strokeWidth = v;
			if (this.strokeUndoArmed && this.hasStrokeTarget()) {
				st.pushUndo();
				this.strokeUndoArmed = false;
			}
			this.restrokeSelected(v);
		}, (valEl) => (this.strokeWidthVal = valEl));
		this.strokeRangeInput = strokeRange;
		strokeRange.addEventListener("change", () => {
			this.strokeUndoArmed = true; // 滑杆手势结束
		});
		this.addRangeRow(propSec, "画笔大小 (px)", 1, 50, st.brushSize, (v) => {
			st.brushSize = v;
		});
		// v0.4.26+ 用户要求「文字大小也应该可以重新设置」：滑杆改字号同时落到
		// **全部选中的文字对象**（文字/城市标注）——撤销合档同选中改线宽口径
		const fontSizeRange = this.addRangeRow(propSec, "文字大小 (px)", 8, 72, st.fontSize, (v) => {
			st.fontSize = v;
			if (this.fontSizeUndoArmed && this.hasTextTarget()) {
				st.pushUndo();
				this.fontSizeUndoArmed = false;
			}
			this.resizeTextSelected(v);
		}, (valEl, input) => {
			this.fontSizeVal = valEl;
			this.fontSizeRangeInput = input;
		});
		fontSizeRange.addEventListener("change", () => {
			this.fontSizeUndoArmed = true; // 滑杆手势结束
		});

		// 区域类型（多边形/区域工具或选中手工区域时显示）
		this.regionGroupEl = propSec.createDiv({ cls: "aw-map-prop is-hidden" });
		this.regionGroupEl.createDiv({ cls: "aw-map-prop-label", text: "区域类型" });
		this.regionSel = this.regionGroupEl.createEl("select", { cls: "aw-map-select" });
		// v0.4.26+ 用户要求「区域类型下拉框中去掉海域」＝下拉不提供「海域」选项
		//（sea 类型本身保留＝海洋底色/图例海域条目/程序化生成的海域色源，见 regionType("sea") 各调用点；
		//  仅从下拉选项与选中定位判据中排除，旧文档里 region="sea" 的色块照常渲染、只是类型下拉定位不回它）
		for (const t of REGION_TYPES) {
			if (t.id === "sea") continue;
			this.regionSel.createEl("option", { value: t.id, text: t.name });
		}
		this.regionSel.value = st.regionTypeId;
		this.regionSel.addEventListener("change", () => this.onRegionTypeChange());

		// 归属国家（选中手工区域时显示）
		this.countryRowEl = this.regionGroupEl.createDiv({ cls: "aw-map-prop is-hidden" });
		this.countryRowEl.createDiv({ cls: "aw-map-prop-label", text: "归属国家" });
		this.countrySel = this.countryRowEl.createEl("select", { cls: "aw-map-select", attr: { title: "把手工区域划归某国（仅作归属标注：保持自己的颜色、可单独拖动；不随国家拖动/改色）" } });
		this.countrySel.addEventListener("change", () => this.onCountryAttrChange());

		// 山脉大小（山脉工具时显示）
		this.mountainGroupEl = propSec.createDiv({ cls: "aw-map-prop is-hidden" });
		this.addRangeRow(this.mountainGroupEl, "山脉大小 (px)", 4, 40, st.mountainSize, (v) => {
			st.mountainSize = v;
		});

		// 曲折绘制开关（v0.4.26+ 用户要求「把曲线化所有线条改成可选状态，此标志只对当前要绘制的线条和多边形起作用，
		// 像绘制河流一样增加线和多边形的曲折状态；原来的平滑功能只对画笔工具画出的线条起作用」）：
		// 原「曲线化所有线条」批量按钮退役→可选状态（激活态高亮）：开＝之后用画笔/自由区域/区域多边形绘制的对象
		// 收尾时像河流一样带自然蜿蜒；只对之后绘制的生效、已绘制对象不受影响；画笔的自动平滑不受此开关影响。
		// v0.4.26+ 用户追加「保持曲折绘制的显示状态，当不用这个参数的工具被选中时，禁用它，而不是隐藏」＝
		// 容器恒显；工具不属于画笔/自由区域/区域多边形（河流恒蜿蜒、直线恒笔直、开关无意义）时按钮 disabled（灰显＋不可点）
		this.smoothGroupEl = propSec.createDiv({ cls: "aw-map-prop" });
		this.zigzagBtnEl = this.smoothGroupEl.createEl("button", { cls: "aw-map-mini-btn", text: "〰️ 曲折绘制", attr: { title: "开启后，新绘制的线条和多边形（画笔/自由区域/区域多边形）像河流一样带自然曲折（只对之后绘制的生效，已绘制的不受影响；画笔的平滑不受影响）" } });
		const syncZigzag = (): void => this.zigzagBtnEl.toggleClass("is-active", st.zigzag);
		this.zigzagBtnEl.addEventListener("click", () => {
			st.zigzag = !st.zigzag;
			syncZigzag();
		});
		syncZigzag();

		/* ---- 预设配色（v0.4.26+ 用户要求并入「属性」tab） ---- */
		const presetSec = propsTab.createDiv({ cls: "aw-map-sec" });
		presetSec.createDiv({ cls: "aw-map-sec-title", text: "预设配色" });
		const presetWrap = presetSec.createDiv({ cls: "aw-map-presets" });
		for (const c of COUNTRY_COLORS) {
			const sw = presetWrap.createDiv({ cls: "aw-map-swatch", attr: { title: c } });
			sw.style.background = c;
			sw.addEventListener("click", () => {
				st.fill = c;
				st.noFill = false;
				// v0.4.26+ 选中色块同步改色（预设色板＝离散点击、每次都压一档撤销）
				if (this.hasRecolorTarget()) st.pushUndo();
				this.recolorSelected(c);
				this.fillInput.value = c;
				this.updatePresetActive();
			});
			this.presetEls.set(c, sw);
		}

		/* ---- 地图生成（「地图生成」tab 内容；块标题与 tab 标签重复＝不再重复显示） ---- */
		const genSec = genTab.createDiv({ cls: "aw-map-sec" });
		this.addRangeRow(genSec, "国家数量", 2, 12, st.doc.gen.countryCount, (v) => {
			st.doc.gen.countryCount = v;
			this.scheduleSave();
		}, (valEl, input) => {
			this.genRangeCtrls.push({ input, valEl, read: () => st.doc.gen.countryCount });
		});
		this.addRangeRow(genSec, "地形起伏 (%)", 0, 100, st.doc.gen.terrain, (v) => {
			st.doc.gen.terrain = v;
			this.scheduleSave();
		}, (valEl, input) => {
			this.genRangeCtrls.push({ input, valEl, read: () => st.doc.gen.terrain });
		});
		this.addRangeRow(genSec, "细节程度 (%)", 0, 100, st.doc.gen.detail, (v) => {
			st.doc.gen.detail = v;
			this.scheduleSave();
		}, (valEl, input) => {
			this.genRangeCtrls.push({ input, valEl, read: () => st.doc.gen.detail });
		});
		this.registerCheckRow(genSec, "生成河流", st.doc.gen.rivers, "", (on) => {
			st.doc.gen.rivers = on;
			this.scheduleSave();
		}, () => st.doc.gen.rivers);
		this.registerCheckRow(genSec, "生成山脉", st.doc.gen.mountains, "", (on) => {
			st.doc.gen.mountains = on;
			this.scheduleSave();
		}, () => st.doc.gen.mountains);
		// v0.4.26+ 用户要求「增加显示网络线选项，网络线显示到最上面」：网格线覆盖层（画在一切对象之上、导出同口径）
		this.registerCheckRow(genSec, "显示网格线（最上层）", st.doc.gen.grid, "在地图上叠加等距网格线（世界坐标每 100 一格）；网格画在所有对象最上层，导出图片同口径带上", (on) => {
			st.doc.gen.grid = on;
			this.renderer?.render();
			this.scheduleSave();
		}, () => st.doc.gen.grid);
		// v0.4.26+ 用户要求「把海洋也加进去」＝原「海洋底色（非陆地=海）」勾选框移除、合并进下面背景下拉框第四项「海洋」
		this.registerCheckRow(genSec, "近海岛屿（归属国家）", st.doc.gen.islands, "", (on) => {
			st.doc.gen.islands = on;
			this.scheduleSave();
		}, () => st.doc.gen.islands);
		this.registerCheckRow(genSec, "国界沿地形走向", st.doc.gen.borderTerrain, "", (on) => {
			st.doc.gen.borderTerrain = on;
			this.scheduleSave();
		}, () => st.doc.gen.borderTerrain);
		this.registerCheckRow(genSec, "自动放置罗盘/图例", st.doc.gen.decor, "", (on) => {
			st.doc.gen.decor = on;
			this.scheduleSave();
		}, () => st.doc.gen.decor);
		// v0.4.26+ 背景四选切换（用户要求「宣纸背景也要保留、可以切换显示」＋「用下拉框、放到地图生成块最下面」＋「把海洋也加进去」）：
		// 素色/羊皮纸/宣纸（米白）/海洋——取代旧「羊皮纸背景」勾选框与「海洋底色」勾选框；
		// 选「海洋」＝gen.ocean 开＋实时铺海面多边形；选纸质背景＝自动移除海洋（均可撤销）
		const paperProp = genSec.createDiv({ cls: "aw-map-prop" });
		paperProp.createDiv({ cls: "aw-map-prop-label", text: "背景" });
		const paperSel = paperProp.createEl("select", {
			cls: "aw-map-select",
			attr: { title: "地图背景：素色＝干净平底；羊皮纸＝土黄复古；宣纸＝米白素净；海洋＝海面铺满整幅（导出图片同口径跟随）" },
		});
		for (const p of BACKGROUND_OPTIONS) paperSel.createEl("option", { value: p.id, text: p.label });
		const syncBgSel = (): void => {
			paperSel.value = st.doc.gen.ocean ? BG_OCEAN_ID : st.doc.gen.paperStyle;
		};
		syncBgSel();
		this.bgSel = paperSel;
		paperSel.addEventListener("change", () => {
			if (paperSel.value === BG_OCEAN_ID) {
				st.setOcean(true); // 实时铺海洋多边形（pushUndo → 落盘钩子）＋生成参数同步
				st.doc.gen.ocean = true;
			} else {
				const v = parsePaperStyle(paperSel.value);
				st.doc.gen.paperStyle = v ?? "plain";
				if (st.doc.gen.ocean || hasOceanFill(st)) {
					st.setOcean(false); // 移除海洋、露出纸质背景
					st.doc.gen.ocean = false;
				}
			}
			this.renderer?.render();
			this.scheduleSave();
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

	/** 滑杆行：标签＋当前值＋range；valEl 回调带回数值显示元素与 input 引用（外部需要同步时记引用；v0.4.26+ 加 input 参数＝地图生成块回填用） */
	private addRangeRow(sec: HTMLElement, label: string, min: number, max: number, value: number, onInput: (v: number) => void, onValEl?: (el: HTMLElement, input: HTMLInputElement) => void): HTMLInputElement {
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
		if (onValEl) onValEl(valEl, input);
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

	/** v0.4.26+ 勾选行＋登记：addCheckRow 建控件＋登记进 genCheckCtrls（文档载入后 syncPropInputs 从 doc.gen 回填） */
	private registerCheckRow(sec: HTMLElement, label: string, checked: boolean, title: string, onChange: (on: boolean) => void, read: () => boolean): void {
		const input = this.addCheckRow(sec, label, checked, title, onChange);
		this.genCheckCtrls.push({ input, read });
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

		const input = nameEl.createEl("input", { type: "text", cls: "aw-map-layer-name-input", value: layer.name });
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
	 * 区域类型＝多边形/区域工具激活或选中手工区域/国家色块（v0.4.26+ 国家也可改类型）；
	 * 归属国家＝选中手工区域；山脉大小＝山脉工具；曲线化按钮＝画笔/河流工具。
	 */
	private updatePropGroups(selObjs: MapObject[]): void {
		const st = this.st;
		if (!st) return;
		const t = st.tool;
		// v0.4.26+ 多选：对象级属性（区域类型定位/归属国家）只对**单选**生效；多选＝按无选中收面板
		const selObj = selObjs.length === 1 ? selObjs[0] : null;
		const isManualRegion = !!(selObj && selObj.type === "polygon" && !selObj.country && !selObj.ocean);
		// v0.4.26+ 国家色块也可改类型（用户反馈「改成国家后无法再修改类型」）＝类型组同显、下拉定位到「国家」；
		// **归属标注（attached）不算国家色块**（用户反馈「改完归属后类型成了国家」）＝下拉定位回它自己的区域类型
		const isCountryPoly = !!(selObj && selObj.type === "polygon" && selObj.country && !selObj.attached);
		// v0.4.26+ 归属标注区域（attached）也显示归属国家行＋类型组＝可看当前归属/改挂他国/选「无」取消归属、可改类型
		const isAttachedPoly = !!(selObj && selObj.type === "polygon" && selObj.attached);
		this.regionGroupEl.toggleClass("is-hidden", !(t === "polygon" || t === "freeform" || isManualRegion || isCountryPoly || isAttachedPoly));
		this.countryRowEl.toggleClass("is-hidden", !(isManualRegion || isAttachedPoly));
		if (selObj && selObj.type === "polygon" && (isManualRegion || isCountryPoly || isAttachedPoly)) {
			if (isManualRegion || isAttachedPoly) this.refreshCountryAttrOptions();
			// 下拉定位到该色块当前类型（改下拉＝改它的类型）
			this.regionSel.value = isCountryPoly ? "country" : selObj.region && REGION_TYPES.some((x) => x.id === selObj.region) ? selObj.region : this.regionSel.value;
		}
		this.mountainGroupEl.toggleClass("is-hidden", t !== "mountain");
		// v0.4.26+ 曲折绘制开关（用户追加「保持显示状态，不用这个参数的工具被选中时禁用它、而不是隐藏」）：
		// 容器恒显；工具不属于画笔/自由区域/区域多边形（河流恒蜿蜒、直线恒笔直、开关无意义）＝按钮 disabled 灰显不可点
		const zigzagOn = t === "pen" || t === "freeform" || t === "polygon";
		this.zigzagBtnEl.disabled = !zigzagOn;
		const toolName = TOOL_DEFS.find((d) => d.id === t)?.name ?? t;
		this.zigzagBtnEl.setAttribute(
			"title",
			zigzagOn
				? "开启后，新绘制的线条和多边形（画笔/自由区域/区域多边形）像河流一样带自然曲折（只对之后绘制的生效，已绘制的不受影响；画笔的平滑不受影响）"
				: `当前工具「${toolName}」不使用曲折绘制参数；切到画笔/区域/多边形工具后可用`,
		);
		// v0.4.26+ 选中线宽反显（用户要求「选中的线条的精细也可以由工具栏的属性重新调节」）：
		// 单选有线宽对象（直线/手绘路径/多边形）＝滑杆定位到它当前粗细（仅显示、不动新绘制默认值 st.strokeWidth；
		// 拖滑杆才两者同改）；无选/多选＝还原新绘制默认值
		const strokeObj =
			selObj && (selObj.type === "line" || selObj.type === "path" || (selObj.type === "polygon" && !selObj.ocean)) ? selObj : null;
		const sw = strokeObj ? strokeObj.strokeWidth : st.strokeWidth;
		this.strokeRangeInput.value = String(Math.min(20, Math.max(1, sw)));
		this.strokeWidthVal.setText(String(sw));
		// v0.4.26+ 选中字号反显（同线宽口径）：单选文字/城市对象＝滑杆定位到它当前字号
		// （仅显示、不动新文字默认值 st.fontSize；拖滑杆才两者同改）；无选/多选＝还原新文字默认值
		const textObj = selObj && (selObj.type === "text" || selObj.type === "city") ? selObj : null;
		const fs = textObj ? textObj.fontSize || (textObj.type === "city" ? 13 : 16) : st.fontSize;
		this.fontSizeRangeInput.value = String(Math.min(72, Math.max(8, fs)));
		this.fontSizeVal.setText(String(fs));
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
		// v0.4.26+ 已归属区域＝下拉定位到当前归属（可改挂/选「无」取消）
		const sel = st.singleSelected();
		this.countrySel.value = sel && sel.type === "polygon" && sel.attached && sel.country && names.includes(sel.country) ? sel.country : "";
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
		// v0.4.26+ 滑杆 input 与数值显示同刷（反显逻辑在 updatePropGroups；无选中时此处保持与预设一致）
		this.strokeRangeInput.value = String(Math.min(20, Math.max(1, t.strokeWidth)));
		this.strokeWidthVal.setText(String(t.strokeWidth));
		this.updatePresetActive();
		// 若当前**单选**了一个色块多边形（非海洋底色）→ 直接改它的类型（多选＝只改绘制默认、不动对象）
		// （v0.4.26+ 国家色块也可改：改成其它类型＝降级 demoteCountryToRegion——用户反馈「改成国家后无法再修改类型」）
		const sel = st.singleSelected();
		if (sel && sel.type === "polygon" && !sel.ocean) {
			// v0.4.26+ 归属标注（attached）＝纯属性：改类型**保持归属**（只换区域类型/样式、country 字段不动、不走降级）
			const isAttached = !!sel.attached;
			const isCountry = !!sel.country && !isAttached;
			if (t.id === "country") {
				if (!sel.country) {
					// 改成「国家」→ 与绘制时闭合即转正一致：自动国名/国家配色/国名标注，
					// 之后可整国拖动（境内手绘内容随动）、参与边界重算与图例聚合
					st.pushUndo();
					this.gen?.promoteRegionToCountry(sel);
				} else if (isAttached) {
					// 归属标注区域显式选「国家」＝转正为真正国家块：先脱归属标注再转正
					//（防残留 attached 的国家块被排除出整国拖动/改色）
					st.pushUndo();
					sel.country = undefined;
					sel.island = undefined;
					sel.attached = undefined;
					this.gen?.promoteRegionToCountry(sel);
				}
				// 已是国家再选「国家」＝无操作（不压空撤销档）
			} else {
				st.pushUndo();
				if (isCountry) {
					this.gen?.demoteCountryToRegion(sel, t);
				} else {
					sel.region = t.id;
					sel.dash = t.dash;
					sel.fill = t.fill;
					sel.stroke = "none"; // v0.4.25+ 应要求：区域无边界轮廓（与绘制同口径）
					sel.strokeWidth = t.strokeWidth;
				}
			}
			this.updatePropGroups(this.selectedObjs()); // 就地变更后面板同步（转正/降级后面板口径随之变）
			this.renderer?.render();
		}
	}

	/** v0.4.26+ 归属国家（用户要求改语义）：把手工区域划归某国＝**纯归属标注**——保持区域自己的颜色、
	 *  可单独拖动（不整国随动；国家被拖/整国改色也不带它）。仅单选生效；
	 *  **已归属区域可改挂他国、选「无」取消归属**（v0.4.26+ 补：归属行对 attached 区块可见＋可操作） */
	private onCountryAttrChange(): void {
		const st = this.st;
		if (!st) return;
		const name = this.countrySel.value;
		const sel = st.singleSelected();
		if (!sel || sel.type !== "polygon" || sel.ocean) {
			this.countrySel.value = "";
			return;
		}
		if (!name) {
			// 选「无」＝取消归属（仅归属标注区域有意义；普通手工区域本就无归属＝空操作）
			if (sel.attached) {
				st.pushUndo();
				sel.country = undefined;
				sel.island = undefined;
				sel.attached = undefined;
				this.updatePropGroups(this.selectedObjs()); // 取消归属 → 回到普通手工区域口径
				this.renderer?.render();
			}
			this.countrySel.value = "";
			return;
		}
		if (sel.country && !sel.attached) {
			// 国家色块本体（非归属标注）＝不参与归属改挂
			this.countrySel.value = "";
			return;
		}
		st.pushUndo();
		sel.country = name; // 新划归（含已归属改挂他国：直接覆盖 country 字段）
		sel.island = true; // 不参与整国拖动的主体重算（飞地语义）
		sel.attached = true; // 纯归属标注：保持原色、单独拖动（v0.4.26+ 用户要求；旧版复制国家配色＋随国拖动已废）
		this.updatePropGroups(this.selectedObjs()); // 面板同步（下拉重新定位到新归属）
		this.renderer?.render();
	}

	/** v0.4.26+ 当前选中对象列表（与 tools 回调同口径；就地变更后面板同步用） */
	private selectedObjs(): MapObject[] {
		const st = this.st;
		if (!st) return [];
		const out: MapObject[] = [];
		for (const id of st.selectedIds) {
			const o = st.getObject(id);
			if (o) out.push(o);
		}
		return out;
	}

	/** v0.4.26+ 选中里有可改色对象（色块/文字/城市）——决定改色要不要压撤销档 */
	private hasRecolorTarget(): boolean {
		return this.selectedPolys().length > 0 || this.selectedTextObjs().length > 0;
	}

	/** v0.4.26+ 选中的城市（唯一 fill＋stroke 双通道可改色对象：填充＝圆点本体、边框＝描边＋内点） */
	private selectedCities(): MapCityObj[] {
		const st = this.st;
		if (!st) return [];
		const out: MapCityObj[] = [];
		for (const id of st.selectedIds) {
			const o = st.getObject(id);
			if (o && o.type === "city") out.push(o);
		}
		return out;
	}

	/** v0.4.26+ 选中的可改边框色对象（有线宽对象＋城市）——边框取色器压档判据 */
	private hasStrokeColorTarget(): boolean {
		return this.selectedStrokeObjs().length > 0 || this.selectedCities().length > 0;
	}

	/** v0.4.26+ 选中的可改线宽对象是否存在（直线/手绘路径/多边形、海洋除外） */
	private hasStrokeTarget(): boolean {
		return this.selectedStrokeObjs().length > 0;
	}

	/** v0.4.26+ 选中的有线宽对象（直线/手绘路径/多边形；海洋不可选中、天然不在 selectedIds） */
	private selectedStrokeObjs(): Array<MapLineObj | MapPathObj | MapPolygonObj> {
		const st = this.st;
		if (!st) return [];
		const out: Array<MapLineObj | MapPathObj | MapPolygonObj> = [];
		for (const id of st.selectedIds) {
			const o = st.getObject(id);
			if (o && (o.type === "line" || o.type === "path" || (o.type === "polygon" && !o.ocean))) out.push(o);
		}
		return out;
	}

	/**
	 * v0.4.26+ 选中改线宽（用户要求「选中的线条的精细也可以由工具栏的属性重新调节」）：
	 * 把粗细落到**全部选中有线宽对象**上（框选多个＝一起改）；场景同步步块改宽后由既有
	 * planSceneWriteBacks 按边界 diff 写回《场景.md》。不压撤销栈（调用方合档后自行 pushUndo）。
	 */
	private restrokeSelected(width: number): void {
		const st = this.st;
		if (!st) return;
		let changed = false;
		for (const o of this.selectedStrokeObjs()) {
			if (o.strokeWidth !== width) {
				o.strokeWidth = width;
				changed = true;
			}
		}
		if (changed) this.renderer?.render();
	}

	/** v0.4.26+ 选中的可改字号对象是否存在（文字/城市标注） */
	private hasTextTarget(): boolean {
		return this.selectedTextObjs().length > 0;
	}

	/** v0.4.26+ 选中的文字对象（文字标注/城市名——两者都带 fontSize 字段、渲染同走字号） */
	private selectedTextObjs(): Array<MapTextObj | MapCityObj> {
		const st = this.st;
		if (!st) return [];
		const out: Array<MapTextObj | MapCityObj> = [];
		for (const id of st.selectedIds) {
			const o = st.getObject(id);
			if (o && (o.type === "text" || o.type === "city")) out.push(o);
		}
		return out;
	}

	/**
	 * v0.4.26+ 选中改字号（用户要求「文字大小也应该可以重新设置」）：把字号落到**全部选中文字对象**
	 * 上（框选多个＝一起改）；**城市＝文字＋图标一体**（用户追加「城市的文字和图标的大小，也要和
	 * 文字大小那个属性绑定」）＝城市半径按 cityRadiusFor 随字号联动；不压撤销栈（调用方合档后自行 pushUndo）。
	 */
	private resizeTextSelected(size: number): void {
		let changed = false;
		for (const o of this.selectedTextObjs()) {
			if (o.fontSize !== size) {
				o.fontSize = size;
				changed = true;
			}
			if (o.type === "city") {
				const r = cityRadiusFor(size);
				if (o.radius !== r) {
					o.radius = r;
					changed = true;
				}
			}
		}
		if (changed) this.renderer?.render();
	}

	/**
	 * v0.4.26+ 选中改边框色（用户要求「颜色也要能重新配置」——此前边框取色器只改新绘制默认值、
	 * 选中对象〔尤其线条〕的描边色改不了）：把描边色落到**全部选中有线对象**上（框选多个＝一起改）；
	 * **国家色块＝整国同改**（同名全部色块含岛屿，与填充改色对称）；**归属标注（attached）只改自己**；
	 * 原 stroke="none" 的区域选新边框色＝边界显形（strokeWidth 沿用）。不压撤销栈（调用方合档后自行 pushUndo）。
	 */
	private restrokeColorSelected(color: string): void {
		const st = this.st;
		if (!st) return;
		const doneCountries = new Set<string>();
		for (const o of this.selectedStrokeObjs()) {
			if (o.type === "polygon" && o.country && !o.attached) {
				if (doneCountries.has(o.country)) continue;
				doneCountries.add(o.country);
				for (const c of st.doc.objects) {
					if (c.type === "polygon" && c.country === o.country && !c.attached) c.stroke = color;
				}
			} else {
				o.stroke = color;
			}
		}
		// v0.4.26+ 城市：边框取色器改它的描边＋内点颜色（用户要求「城市图标的颜色能不能换」）
		for (const o of this.selectedCities()) {
			o.stroke = color;
		}
		this.renderer?.render();
	}

	/** v0.4.26+ 选中的可改色色块（多边形、非海洋） */
	private selectedPolys(): MapPolygonObj[] {
		const st = this.st;
		if (!st) return [];
		const out: MapPolygonObj[] = [];
		for (const id of st.selectedIds) {
			const o = st.getObject(id);
			if (o && o.type === "polygon" && !o.ocean) out.push(o);
		}
		return out;
	}

	/**
	 * v0.4.26+ 选中改色（用户反馈「颜色也无法修改」——此前色板/取色器只改新绘制默认色 st.fill，
	 * 选中已有色块从来改不了色）：把填充色落到**全部选中色块**上（框选多个＝一起改）；
	 * **国家色块＝整国改色**（同名全部色块含岛屿一起换，图例聚合/岛屿原型色跟着一致）；
	 * 场景同步步块改色后由既有 planSceneWriteBacks 写回《场景.md》「- 颜色：」。
	 * 不压撤销栈（调用方合档后自行 pushUndo）。
	 */
	private recolorSelected(fill: string): void {
		const st = this.st;
		if (!st) return;
		const doneCountries = new Set<string>();
		for (const poly of this.selectedPolys()) {
			// v0.4.26+ 归属标注（attached）＝纯归属、颜色独立（用户要求）：选中它改色只改它自己，
			// 不进整国改色分支（旧行为＝选中区域改色反而染了整个国家、选中的自己反倒没变）
			if (poly.country && !poly.attached) {
				if (doneCountries.has(poly.country)) continue;
				doneCountries.add(poly.country);
				for (const o of st.doc.objects) {
					// 归属标注区域保持自己的颜色、不随整国改色（用户要求）
					if (o.type === "polygon" && o.country === poly.country && !o.attached) o.fill = fill;
				}
			} else {
				poly.fill = fill;
			}
		}
		// v0.4.26+ 用户要求「文字的颜色能不能换、城市图标的颜色能不能换」：填充取色器/预设色板
		// 直达选中文字（文字颜色 fill）与城市（圆点本体 fill）——图标描边/内点走边框取色器（见 restrokeColorSelected）
		for (const o of this.selectedTextObjs()) {
			o.fill = fill;
		}
		this.renderer?.render();
	}

	private updatePresetActive(): void {
		const st = this.st;
		if (!st) return;
		for (const [c, el] of this.presetEls) el.toggleClass("is-active", c === st.fill && !st.noFill);
	}

	/** 文档载入后把状态回填到控件（区域类型下拉/背景下拉/颜色＋v0.4.26+ 地图生成块滑杆/勾选框） */
	private syncPropInputs(): void {
		const st = this.st;
		if (!st) return;
		this.regionSel.value = st.regionTypeId;
		// v0.4.26+ 背景下拉（含海洋第四项）初值同步：海洋开＝显示「海洋」、否则＝纸质三态
		this.bgSel.value = st.doc.gen.ocean ? BG_OCEAN_ID : st.doc.gen.paperStyle;
		this.fillInput.value = st.fill;
		this.strokeInput.value = st.stroke;
		// v0.4.26+ 修「地图生成的勾选状态不记住」：控件只在 buildUI 建一次、初值来自默认空文档，
		// 文档载入（重启/切书 reloadDoc）后从 doc.gen 回填滑杆（值＋数字显示）与勾选框。
		// 程序赋值不触发 input/change 事件＝无副作用；数据本就随工程落盘（GEN_KEYS），此处只修 UI 反显
		for (const r of this.genRangeCtrls) {
			const v = r.read();
			r.input.value = String(v);
			r.valEl.setText(String(v));
		}
		for (const c of this.genCheckCtrls) c.input.checked = c.read();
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
		this.updatePropGroups([]);
	}

	/** 浮动工具栏开关：顶栏＋侧栏一起收放（手机端默认收起＝画布全幅） */
	private toggleTopBar(): void {
		const hidden = !this.topEl.hasClass("is-hidden");
		this.topEl.toggleClass("is-hidden", hidden);
		this.sideEl.toggleClass("is-hidden", hidden);
	}

	/**
	 * v0.4.25+ 场景双向同步（《场景.md》↔ 地图）：三层《场景.md》→ 区域多边形＋质心文字，删除同步移除对象。
	 * ① io.readScenes 读快照行（缓存为 flush 写回 diff 基准）；② buildScenePolygons 纯函数算多边形/文字/布点；
	 * ③ 自动布点写回 `- 地图位置：`（io.writeSceneBacks，失败不拦同步）；
	 * ④ 整批一次 pushUndo（一条撤销）：按 scene 标记幂等——已有＝**有实际差异才**就地更新（自动打开零改动不落盘），没有＝新增；
	 * ⑤ 删除同步（用户拍板）：《场景.md》删了的场景 → 地图移除其多边形/文字对象。
	 * auto＝打开面板自动触发（只在有新增/移除时提示）；false＝侧栏按钮手动触发（全量汇总提示）。
	 */
	private async syncScenes(): Promise<{ ok: boolean; added: number; updated: number; removed: number }> {
		const st = this.st;
		if (!st) return { ok: false, added: 0, updated: 0, removed: 0 };
		let rows: MapSceneInput[];
		try {
			rows = await this.io.readScenes();
		} catch (e) {
			// 读取失败必须提示（自动/手动同口径）；ok=false＝调用方不再叠加汇总提示
			new Notice(`读取场景失败：${errMsg(e)}`);
			return { ok: false, added: 0, updated: 0, removed: 0 };
		}
		this.sceneRows = rows;
		const built = rows.length ? buildScenePolygons(rows, st.doc.canvasWidth, st.doc.canvasHeight) : null;
		if (built?.skipped.length) new Notice(`${String(built.skipped.length)} 个场景被拒收（场景名含分段符「；」）`);
		// ③ 自动布点写回（一次性引导；失败仅提示、不拦同步）
		if (built && built.writes.length) {
			try {
				await this.io.writeSceneBacks(built.writes);
				this.applyWriteBacksToCache(built.writes);
			} catch (e) {
				new Notice(`场景地图位置写回失败：${errMsg(e)}（区域仍照常导入）`);
			}
		}
		// ④ 整批一次撤销点；scene 标记幂等
		const specs = built?.polys ?? [];
		const textSpecs = built?.texts ?? [];
		const polyByScene = new Map<string, MapPolygonObj>();
		const textByScene = new Map<string, MapTextObj>();
		for (const obj of st.doc.objects) {
			if (obj.type === "polygon" && obj.scene) polyByScene.set(obj.scene, obj);
			else if (obj.type === "text" && obj.scene) textByScene.set(obj.scene, obj);
		}
		let added = 0;
		let updated = 0;
		const aliveIds = new Set(rows.map((r) => r.sceneId));
		const dead = st.doc.objects.filter((o) => {
			if (o.type !== "polygon" && o.type !== "text") return false;
			return o.scene != null && !aliveIds.has(o.scene);
		});
		const removed = dead.length;
		if (specs.length || dead.length) st.pushUndo(); // 有变更可能＝先压撤销点（addObject/removeObject 自身不压栈）
		for (const spec of specs) {
			const existing = polyByScene.get(spec.sceneId);
			if (existing) {
				if (!samePolySpec(existing, spec)) {
					existing.points = spec.points;
					existing.fill = spec.fill;
					existing.stroke = spec.stroke;
					existing.strokeWidth = spec.strokeWidth;
					existing.label = spec.name;
					existing.sceneParent = spec.parent; // v0.4.25+ 父级同步（undefined＝升顶层；层级随动/碰撞排除后代用）
					updated++;
				}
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
					sceneParent: spec.parent, // v0.4.25+ 父级（层级随动；v0.4.26+ 碰撞＝物理互碰、仅排除被拖对象的后代）
				});
				added++;
			}
		}
		for (const spec of textSpecs) {
			const existing = textByScene.get(spec.sceneId);
			if (existing) {
				if (Math.abs(existing.x - spec.x) > 0.005 || Math.abs(existing.y - spec.y) > 0.005 || existing.text !== spec.name) {
					existing.x = spec.x;
					existing.y = spec.y;
					existing.text = spec.name;
					updated++;
				}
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
				added++;
			}
		}
		// ⑤ 删除同步：《场景.md》已删的场景 → 移除地图对象（用户拍板＝下次打开自动删除）
		for (const o of dead) st.removeObject(o.id);
		const reordered = orderScenePolygons(st.doc); // v0.4.25+ 同步后修 z 序：子场景画在父场景之上（同一撤销点内）
		const anyChange = added > 0 || updated > 0 || removed > 0 || reordered;
		if (anyChange) {
			this.renderer?.render();
			this.scheduleSave();
		}
		// v0.4.26+ 计数返回、提示口径交调用方：自动路径（打开/切书）＝「新增/移除」轻量提示；
		// 顶栏「刷新」按钮（手动＝生成地图后把《场景.md》内容同步到地图）＝完整汇总或「已是最新」
		return { ok: true, added, updated, removed };
	}

	/** v0.4.26+ 顶栏「刷新」按钮（用户要求「生成地图后增加刷新功能，把场景.md中内容同步到地图」）：
	 *  生成会清空全部对象（含场景同步区域）→ 手动重同步；提示＝完整汇总（区别于自动同步的轻量提示） */
	private async refreshScenes(): Promise<void> {
		const r = await this.syncScenes();
		if (!r.ok) return; // 读取失败已有专属提示、不叠加
		const parts: string[] = [];
		if (r.added) parts.push(`新增 ${String(r.added)}`);
		if (r.updated) parts.push(`更新 ${String(r.updated)}`);
		if (r.removed) parts.push(`移除 ${String(r.removed)}（《场景.md》已删除）`);
		new Notice(parts.length ? `场景刷新：${parts.join(" · ")}` : "场景刷新：已是最新（无变更）");
	}

	private doUndo(): void {
		const st = this.st;
		if (!st) return;
		st.undo();
		this.renderer?.render();
		this.renderLayers();
		this.updatePropGroups([]);
		this.scheduleSave(); // undo 不压栈，落盘须显式安排
	}

	private doRedo(): void {
		const st = this.st;
		if (!st) return;
		st.redo();
		this.renderer?.render();
		this.renderLayers();
		this.updatePropGroups([]);
		this.scheduleSave();
	}

	private confirmClear(): void {
		// v0.4.26+ 用户拍板「清空后也要全部清理」：有场景条目时清空画布＋连删《场景.md》全部场景条目（含子场景，条目不可撤销）
		const sceneCount = this.sceneRows.length;
		if (sceneCount > 0) {
			new ConfirmModal(
				this.app,
				"清空画布",
				`将清空画布上的所有对象（可撤销），并删除《场景.md》中的全部 ${String(sceneCount)} 个场景条目（整块含正文、含子场景，不可撤销）。`,
				"全部清空",
				() => {
					void this.clearAllWithScenes();
				},
			).open();
			return;
		}
		new ConfirmModal(this.app, "清空画布", "确定清空画布上的所有对象吗？（可撤销）", "清空", () => {
			const st = this.st;
			if (!st) return;
			st.clear();
			this.renderer?.render();
		}).open();
	}

	/** v0.4.26+ 清空＝全部清理：先删全部场景条目（失败＝保留画布并提示，防「画布清了、条目还在→重开重建」），成功后清空画布＋摘空场景缓存 */
	private async clearAllWithScenes(): Promise<void> {
		const st = this.st;
		if (!st) return;
		const ids = this.sceneRows.map((r) => r.sceneId);
		const res = await this.io.deleteScenes(ids, true);
		if (typeof res === "string") {
			new Notice(`删除场景条目失败：${res}（画布未清空）`, 6000);
			return;
		}
		st.clear();
		this.renderer?.render();
		this.updatePropGroups([]);
		this.pruneSceneRowsCache(ids, true);
		new Notice(`已清空画布并删除全部场景条目（共 ${String(res)} 个；画布可 Ctrl+Z 撤销，场景条目不可撤销）`, 6000);
	}

	/* ---------- 删除选中（v0.4.26+ 场景色块连删《场景.md》条目） ---------- */

	/**
	 * v0.4.26+ Delete 键入口（用户反馈「删除掉的神思乐土重新打开又出现了」）：批量删除选中对象。
	 * 场景色块/场景名文字由《场景.md》驱动——只删地图对象、重开面板会被同步重建，故选中里带 scene 标记时
	 * 必须连场景条目一起删：先 ConfirmModal 确认（点名场景、列出后代），有后代再 ActionMenuModal 二选一
	 * （连后代一起删 / 后代升顶层保留；Esc＝整体放弃），条目删除成功后才删地图对象（一条撤销档）。
	 */
	private async deleteSelected(): Promise<void> {
		const st = this.st;
		if (!st) return;
		const objIds = [...st.selectedIds];
		if (objIds.length === 0) return;
		// 收集选中对象里的场景 id（polygon/text 的 scene 标记；去重保序）
		const sceneIds: string[] = [];
		for (const id of objIds) {
			const o = st.getObject(id);
			if ((o?.type === "polygon" || o?.type === "text") && o.scene && !sceneIds.includes(o.scene)) sceneIds.push(o.scene);
		}
		if (sceneIds.length === 0) {
			this.deleteObjects(objIds); // 纯装饰/手绘对象＝直接删（无场景条目牵连）
			return;
		}
		// 显示名＋后代闭包（确认文案用；真实删除集由 main.ts 按最新快照重算）
		const nameOf = (sid: string): string => this.sceneRows.find((r) => r.sceneId === sid)?.name ?? sid;
		const descs = collectSceneDescendants(this.sceneRows.map((r) => ({ sceneId: r.sceneId, parent: r.parent })), sceneIds);
		const sceneText = sceneIds.map((sid) => `「${nameOf(sid)}」`).join("、");
		const childText = descs.length ? `\n这些场景还有 ${String(descs.length)} 个子场景：${descs.map((d) => nameOf(d)).join("、")}。` : "";
		new ConfirmModal(this.app, "删除场景", `将删除《场景.md》中的场景条目 ${sceneText}（整块含正文，不可撤销），地图上的对应色块一并移除。${childText}`, "删除", () => {
			if (descs.length === 0) {
				void this.deleteSceneEntries(sceneIds, objIds, false);
				return;
			}
			// 有子场景 → 二选一（取消＝整体放弃，什么都还没改）
			const items: ActionItem[] = [
				{ label: "连子场景一起删除", sub: `${String(descs.length)} 个子场景（含它们的子场景）一并删除` },
				{ label: "保留子场景（升为顶层）", sub: "只去掉子场景的「父场景」引用，场景本身保留" },
			];
			new ActionMenuModal(this.app, "子场景如何处理？", items, (i) => {
				if (i === 0) void this.deleteSceneEntries(sceneIds, objIds, true);
				else if (i === 1) void this.deleteSceneEntries(sceneIds, objIds, false);
			}, () => undefined).open();
		}).open();
	}

	/** v0.4.26+ 删场景条目（io 共用通道）→ 成功后批量删地图对象；失败＝提示并保留对象（条目还在、删了对象重开仍会重建） */
	private async deleteSceneEntries(sceneIds: string[], objIds: string[], deleteChildren: boolean): Promise<void> {
		const res = await this.io.deleteScenes(sceneIds, deleteChildren);
		if (typeof res === "string") {
			new Notice(`删除场景条目失败：${res}（地图色块未删除）`, 6000);
			return;
		}
		this.deleteObjects(objIds);
		this.finishSceneEntryDelete(sceneIds, deleteChildren, res, "地图侧可 Ctrl+Z 撤销，场景条目不可撤销");
	}

	/**
	 * v0.4.26+ 橡皮擦场景擦除确认（用户拍板「橡皮擦擦掉场景色块后重开不要重建」）：
	 * 确认文案与 Delete 流程同口径（点名场景＋后代列表＋不可撤销）；有子场景→二选一（Esc/取消＝整体放弃）。
	 * 返回＝条目是否删除成功（false＝取消/删除失败→map_tools 把被擦图形按原 z 序恢复，地图与条目一致）。
	 */
	private eraseSceneConfirm(sceneIds: string[]): Promise<boolean> {
		return new Promise((resolve) => {
			const nameOf = (sid: string): string => this.sceneRows.find((r) => r.sceneId === sid)?.name ?? sid;
			const descs = collectSceneDescendants(this.sceneRows.map((r) => ({ sceneId: r.sceneId, parent: r.parent })), sceneIds);
			const sceneText = sceneIds.map((sid) => `「${nameOf(sid)}」`).join("、");
			const childText = descs.length ? `\n这些场景还有 ${String(descs.length)} 个子场景：${descs.map((d) => nameOf(d)).join("、")}。` : "";
			new ConfirmModal(
				this.app,
				"删除场景",
				`你擦除了场景图形 ${sceneText}。场景由《场景.md》驱动——不删条目的话，重开面板会重建。要一并删除条目吗？（整块含正文，不可撤销）${childText}`,
				"一并删除",
				() => {
					if (descs.length === 0) {
						void this.eraseSceneEntries(sceneIds, false).then(resolve);
						return;
					}
					// 有子场景 → 二选一（取消＝整体放弃，条目保留→map_tools 恢复被擦图形）
					const items: ActionItem[] = [
						{ label: "连子场景一起删除", sub: `${String(descs.length)} 个子场景（含它们的子场景）一并删除` },
						{ label: "保留子场景（升为顶层）", sub: "只去掉子场景的「父场景」引用，场景本身保留" },
					];
					new ActionMenuModal(this.app, "子场景如何处理？", items, (i) => {
						if (i === 0) void this.eraseSceneEntries(sceneIds, true).then(resolve);
						else if (i === 1) void this.eraseSceneEntries(sceneIds, false).then(resolve);
					}, () => resolve(false)).open();
				},
				() => resolve(false),
			).open();
		});
	}

	/** v0.4.26+ 橡皮擦路径的条目删除（图形已被擦除，只剩删条目＋缓存摘除＋提示）；返回＝是否成功 */
	private async eraseSceneEntries(sceneIds: string[], deleteChildren: boolean): Promise<boolean> {
		const res = await this.io.deleteScenes(sceneIds, deleteChildren);
		if (typeof res === "string") {
			new Notice(`删除场景条目失败：${res}（已恢复被擦的场景图形；条目仍在，重开会重建）`, 6000);
			return false;
		}
		this.finishSceneEntryDelete(sceneIds, deleteChildren, res, "场景条目不可撤销");
		return true;
	}

	/**
	 * v0.4.26+ 场景条目删除共用尾部：成功提示＋缓存摘除（Delete 流程与橡皮擦流程共用）。
	 * 不走 syncScenes——它有场景就会压撤销档、会制造「撤销一步无效果」的空档。
	 */
	private finishSceneEntryDelete(sceneIds: string[], deleteChildren: boolean, count: number, note: string): void {
		const nameOf = (sid: string): string => this.sceneRows.find((r) => r.sceneId === sid)?.name ?? sid;
		const names = sceneIds.map((sid) => `「${nameOf(sid)}」`).join("、");
		new Notice(`已删除场景${names}${deleteChildren ? "及其子场景" : ""}（共 ${String(count)} 个条目；${note}）`, 6000);
		this.pruneSceneRowsCache(sceneIds, deleteChildren);
	}

	/** v0.4.26+ sceneRows 缓存摘除（finishSceneEntryDelete 与清空流程共用）：缓存是 flush 写回 diff 基准，
	 *  被删条目必须摘掉防止写回已不存在的块；保留模式的子场景＝父引用已清（缓存同步升顶层） */
	private pruneSceneRowsCache(sceneIds: string[], deleteChildren: boolean): void {
		const removedSet = new Set(sceneIds);
		if (deleteChildren) {
			for (const d of collectSceneDescendants(this.sceneRows.map((r) => ({ sceneId: r.sceneId, parent: r.parent })), sceneIds)) removedSet.add(d);
		}
		this.sceneRows = this.sceneRows
			.filter((r) => !removedSet.has(r.sceneId))
			.map((r) => (r.parent && removedSet.has(r.parent) ? { ...r, parent: undefined } : r));
	}

	/** v0.4.26+ 批量删除地图对象（一条撤销档）＋面板收起 */
	private deleteObjects(objIds: string[]): void {
		const st = this.st;
		if (!st) return;
		st.pushUndo();
		for (const id of objIds) st.removeObject(id);
		this.updatePropGroups([]);
		this.renderer?.render();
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

		// Enter：编辑选中的文字 / 城市名；v0.4.26+ 无可选目标且正在绘制多边形＝收尾（最后一点自动向起点闭合，用户要求）
		if (e.key === "Enter") {
			if (this.tools?.editSelected()) {
				e.preventDefault();
				return;
			}
			if (this.tools?.finishPolygon()) e.preventDefault();
			return;
		}

		const tool = KEY_TOOL_MAP[e.key.toLowerCase()];
		if (tool) {
			this.setTool(tool);
			return;
		}

		if (e.key === "Delete" || e.key === "Backspace") {
			// v0.4.26+ 批量删除：删掉全部选中对象（一条撤销档）；选中里有场景色块/文字＝先走连删《场景.md》条目的确认流程
			if (st.selectedIds.length > 0) {
				e.preventDefault();
				void this.deleteSelected();
			}
			return;
		}

		if (e.key === "Escape") {
			st.selectedIds = [];
			// v0.4.26+ 用户要求「点ESC时，也把工具设置为第一个」＝Esc 除清空选择/取消进行中手势外，
			// 也把工具复位回第一个（选择）；setTool 内部已含 cancelTransient＋updatePropGroups（非多边形工具时），不再重复调用
			this.setTool(TOOL_DEFS[0].id);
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

	/* ---------- 国家列表（v0.4.26+ 工具栏单击定位） ---------- */

	private toggleCountryList(): void {
		if (this.countryListEl.hasClass("is-hidden")) this.openCountryList();
		else this.closeCountryList();
	}

	/** 打开面板＝重建国名列表＋锚定到按钮正下方＋登记面板外点击关闭 */
	private openCountryList(): void {
		this.rebuildCountryList();
		// v0.4.26+ 用户要求「列表显示在按钮下面」：按按钮实际屏幕位置锚定（顶栏 flex-wrap/换行都跟得住）
		const br = this.countryListBtnEl.getBoundingClientRect();
		const wr = this.wrapEl.getBoundingClientRect();
		const left = Math.max(4, Math.min(br.left - wr.left, Math.max(4, wr.width - 160)));
		this.countryListEl.setCssProps({ left: `${String(left)}px`, top: `${String(br.bottom - wr.top + 4)}px` });
		this.countryListEl.removeClass("is-hidden");
		// 面板外点击关闭（宿主文档＝prefer-active-doc 口径、弹出生效）
		this.countryListDoc = this.app.workspace.containerEl.ownerDocument;
		this.countryListDoc.addEventListener("mousedown", this.onCountryListOutside);
	}

	/** 按文档重建国名行（去重保序＝文档首次出现序；打开时与面板开着时的实时刷新共用） */
	private rebuildCountryList(): void {
		const st = this.st;
		if (!st) return;
		this.countryListEl.empty();
		const seen = new Set<string>();
		const names: string[] = [];
		for (const o of st.doc.objects) {
			if (o.type === "polygon" && o.country && !seen.has(o.country)) {
				seen.add(o.country);
				names.push(o.country);
			}
		}
		if (names.length === 0) {
			this.countryListEl.createDiv({ cls: "aw-map-country-empty", text: "地图上还没有国家" });
		}
		for (const n of names) {
			const row = this.countryListEl.createDiv({ cls: "aw-map-country-item", text: n, attr: { title: `单击定位「${n}」` } });
			// v0.4.26+ 用户要求「单击出现的国家名时就要定位过去」（原双击改单击）
			row.addEventListener("click", () => this.focusCountry(n));
		}
	}

	/** v0.4.26+ 用户要求「列表根据现有地图上的国家实时刷新」：面板开着时任何状态变更（改名/增删国家）都重建行；面板关着零开销 */
	private refreshCountryListIfOpen(): void {
		if (!this.countryListEl || this.countryListEl.hasClass("is-hidden")) return;
		this.rebuildCountryList();
	}

	private closeCountryList(): void {
		this.countryListEl?.addClass("is-hidden");
		if (this.countryListDoc) {
			this.countryListDoc.removeEventListener("mousedown", this.onCountryListOutside);
			this.countryListDoc = null;
		}
	}

	/** 面板外点击关闭（document 级监听；打开时登记、关闭/定位/销毁视图时移除） */
	private onCountryListOutside = (e: MouseEvent): void => {
		const t = e.target;
		if (!(t instanceof HTMLElement)) return;
		if (t.closest(".aw-map-country-list") || t.closest(".aw-map-country-btn")) return;
		this.closeCountryList();
	};

	/** v0.4.26+ 双击国名＝定位：该国全部色块包围盒→缩放到视口居中＋选中全部色块 */
	private focusCountry(name: string): void {
		const st = this.st;
		if (!st) return;
		this.closeCountryList();
		// 本国色块（主体＋岛屿优先；无主体时退回归属标注块——国家可能只剩标注在图上）
		let polys = st.doc.objects.filter((o): o is MapPolygonObj => o.type === "polygon" && o.country === name && !o.attached);
		if (polys.length === 0) polys = st.doc.objects.filter((o): o is MapPolygonObj => o.type === "polygon" && o.country === name);
		if (polys.length === 0) {
			new Notice(`未找到国家「${name}」`);
			return;
		}
		let x0 = Infinity;
		let y0 = Infinity;
		let x1 = -Infinity;
		let y1 = -Infinity;
		for (const p of polys) {
			for (const pt of p.points) {
				if (pt.x < x0) x0 = pt.x;
				if (pt.y < y0) y0 = pt.y;
				if (pt.x > x1) x1 = pt.x;
				if (pt.y > y1) y1 = pt.y;
			}
		}
		const w = this.wrapEl.clientWidth;
		const h = this.wrapEl.clientHeight;
		if (w <= 0 || h <= 0) return;
		const bw = Math.max(1, x1 - x0);
		const bh = Math.max(1, y1 - y0);
		// 缩放到恰好容纳（留 30% 边距）并居中；小国不过度放大（≤2x）、大国不过度缩小（≥0.1）
		st.zoom = Math.min(2, Math.max(0.1, Math.min(w / bw, h / bh) * 0.7));
		st.panX = (w - bw * st.zoom) / 2 - x0 * st.zoom;
		st.panY = (h - bh * st.zoom) / 2 - y0 * st.zoom;
		st.selectedIds = polys.map((p) => p.id);
		this.zoomEl.setText(`${String(Math.round(st.zoom * 100))}%`);
		this.updatePropGroups(this.selectedObjs());
		this.renderer?.render();
		new Notice(`已定位「${name}」（${String(polys.length)} 块色块）`);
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
			let canvas = renderToCanvas(st, renderer, this.exportScale(), this.contentEl);
			if (mime === "image/jpeg") canvas = withWhiteBase(canvas, this.contentEl); // JPG 不支持透明，先铺白底
			const blob = await canvasToBlob(canvas, mime, quality);
			const buf = await blob.arrayBuffer();
			const path = await this.io.writeExport(`世界地图_${exportTimestamp()}.${ext}`, buf);
			new Notice(`${ext.toUpperCase()} 已导出：${path}`, 6000);
		} catch (e) {
			new Notice(`${ext.toUpperCase()} 导出失败：${errMsg(e)}`, 8000);
		}
	}
}
