// v0.4.25+ 世界地图面板：绘图交互工具（移植自 fantasy-map-editor js/tools.js）。
// 13 种工具：选择/平移/画笔/橡皮/直线/多边形/自由区域/河流/山脉/文字/城市/罗盘/图例。
// 与源工程的差异（DOM 触点适配）：
// - canvas/host 容器由构造注入（host＝canvas 的 position:relative 父容器，内联输入框挂它上面）；
// - window 级 mousemove/mouseup 监听在构造注册、destroy() 注销（视图关闭时调用）；
// - 缩放指示器/选中变化走回调钩子（onZoomChange/onSelectionChange），不直接摸 DOM 查询；
// - 内联输入框用 host.createEl（官方审查 prefer-create-el；createEl 天然落在承载元素的 doc＝prefer-active-doc 语义不变）。

import { Menu, Notice } from "obsidian";
import { MapGen } from "./mapgen";
import { eraseStampClip, polygonDifference } from "./map_clip"; // v0.4.25+ 场景碰撞变形（GH 多边形差：邻居被拖拽场景咬出弹性让位）；v0.4.26+ 橡皮擦局部咬除
import { chaikinOpen, cityRadiusFor, clamp, deepClone, dist, distToSegment, pointInPolygon, riverizePath, simplifyClosedRing, simplifyPolyline } from "./map_utils";
import { RIVER_COLOR, regionType } from "./map_types";
import type { MapCityObj, MapLineObj, MapObject, MapPathObj, MapPoint, MapPolygonObj, MapTextObj } from "./map_types";
import { sceneClipTargets, sceneDescendantIds, sceneKeyOf, screenToWorld, worldToScreen } from "./map_state";
import type { MapState } from "./map_state";
import type { MapRenderer } from "./map_renderer";

/** 国家整组移动的收集结果（名称＋随动对象快照＋旧位置多边形） */
interface CountryMove {
	name: string;
	items: MapObject[];
	oldPolys: MapPoint[][];
}

/** v0.4.26+ 用户要求「拖手柄＝所有关键点按距离梯度偏移」：最远端（手柄轴对侧）顶点的偏移权重下限；
 *  手柄侧恒＝1（包围盒极值顶点全量位移＝虚线框始终跟手），中间按按下时包围盒归一化位置线性插值 */
const BOX_DRAG_FAR_WEIGHT = 0.25;

/** 轴向接近度 t（手柄侧＝1、最远端＝0）→ 偏移权重（手柄侧＝1、最远端＝BOX_DRAG_FAR_WEIGHT） */
const boxDragWeight = (t: number): number => BOX_DRAG_FAR_WEIGHT + (1 - BOX_DRAG_FAR_WEIGHT) * t;

export class MapTools {
	private st: MapState;
	private renderer: MapRenderer;
	private gen: MapGen;
	private canvas: HTMLCanvasElement;
	private host: HTMLElement;

	/** 缩放变化回调（视图同步缩放指示器） */
	onZoomChange: ((pct: number) => void) | null = null;
	/** 选中变化回调（视图同步属性面板；参数＝当前选中对象列表〔v0.4.26+ 多选，空数组＝无选中〕） */
	onSelectionChange: ((objs: MapObject[]) => void) | null = null;
	/** v0.4.25+ 新绘制区域闭合回调（多边形工具点起点闭合／自由区域松手闭合）：视图把区域转场景条目（用户拍板＝全部转场景） */
	onRegionClosed: ((obj: MapPolygonObj | MapPathObj) => void) | null = null;
	/** v0.4.26+ 橡皮擦场景擦除回调（用户拍板「擦掉场景色块后重开不要重建」）：一笔结束若擦过场景标记图形，
	 *  带场景 id 列表回调视图走确认＋连删《场景.md》条目；返回＝条目是否删除成功（false＝取消/失败→本侧把被擦图形按原 z 序恢复） */
	onEraseScenes: ((sceneIds: string[]) => Promise<boolean>) | null = null;
	/** v0.4.26+ 工具复位回调（用户拍板「当前工具不是第一个时，右键恢复成第一个」；**v0.4.26+ 用户拍板：绘制收尾不复位＝保持当前工具**）：
	 *  非选择工具在 右键单击（未拖动）时回调，视图把工具切回第一个（选择）；选择工具自身不触发（maybeResetTool 守卫） */
	onToolReset: (() => void) | null = null;
	/** v0.4.26+ 区域右键菜单「删除区域」回调（用户要求）：带对象 id 回调视图＝置单选后走 Delete 键同一条删除流程
	 *  （场景标记对象＝确认连删《场景.md》条目；普通对象＝直删＋一条撤销档） */
	onDeleteRegion: ((id: string) => void) | null = null;

	// ---- 运行态（不落盘） ----
	private drawing = false;
	private currentPath: MapPathObj | null = null;
	private currentLine: MapLineObj | null = null;
	private currentPoly: MapPolygonObj | null = null;
	private panning = false;
	private panStart: MapPoint | null = null;
	private dragging = false;
	private dragMoved = false;
	private dragStart: MapPoint | null = null;
	/** v0.4.26+ 多选整组拖动：全部选中对象的按下时快照（selectMove 按同一 delta 各自平移；单选＝1 项组） */
	private multiMove: { id: string; snap: MapObject }[] = [];
	/** v0.4.26+ 框选进行中（空白处按下拖动；松开＝选中框内全部对象、小框＝点空白清空） */
	private marquee: { x0: number; y0: number; x1: number; y1: number } | null = null;
	private dragUndoSnap: string | null = null;
	private countryMove: CountryMove | null = null;
	/** v0.4.25+ 场景碰撞变形：被拖场景多边形 id＋同父兄弟的原始点集快照（每帧从快照重算变形，不增量累加） */
	private sceneDrag: { id: string; sibs: { obj: MapPolygonObj; snap: MapPoint[] }[] } | null = null;
	/** v0.4.25+ 场景层级随动：拖场景多边形时快照本场景文字＋全部后代场景的多边形与文字（sceneParent 传递闭包）成组移动；拖文字本身＝独立移动不建组 */
	private sceneGroup: { id: string; snap: MapObject }[] | null = null;
	/** v0.4.25+ 虚线边框调整：手柄方向（dirX/dirY ∈ {-1,0,1}、不同时为 0＝四角或四边中点）＋按下时框中心与全部顶点快照；每帧重算＝该侧一半顶点随动、对侧不动 */
	private boxDrag: { id: string; dirX: -1 | 0 | 1; dirY: -1 | 0 | 1; x0: number; x1: number; y0: number; y1: number; snap: MapPoint[] } | null = null;
	/** v0.4.26+ 顶点编辑：正在拖动的关键点（选中多边形顶点跟随鼠标改形状；其它顶点不动、不触发随动/碰撞） */
	private vertexDrag: { id: string; index: number } | null = null;
	/** v0.4.26+ 右键按下屏幕位置（所有右键按下都记；contextmenu 据此判拖拽阈值：>4px＝平移手势不弹菜单不复位工具。原 rightMenuCandidate 泛化） */
	private rightPress: { x: number; y: number } | null = null;
	/** v0.4.26+ 橡皮擦当前笔画擦掉的场景标记图形（快照＋原下标；笔画结束确认取消/条目删除失败时按原 z 序恢复） */
	private erasedSceneObjs: { obj: MapPolygonObj | MapTextObj; index: number }[] = [];
	private lastPoint: MapPoint | null = null;
	private isEraser = false;
	private polygonPoints: MapPoint[] | null = null;
	private previewPoint: MapPoint | null = null;
	private mtnStart: MapPoint | null = null;
	private mtnLast: MapPoint | null = null;
	private mtnCount = 0;
	private textInput: HTMLInputElement | null = null;

	constructor(st: MapState, renderer: MapRenderer, gen: MapGen, canvas: HTMLCanvasElement, host: HTMLElement) {
		this.st = st;
		this.renderer = renderer;
		this.gen = gen;
		this.canvas = canvas;
		this.host = host;
	}

	/** 注册全部监听（视图 onOpen 调用；与 detach 成对——window 级监听必须注册/注销平衡） */
	attach(): void {
		this.canvas.addEventListener("mousedown", this.onMouseDown);
		window.addEventListener("mousemove", this.onMouseMove);
		window.addEventListener("mouseup", this.onMouseUp);
		this.canvas.addEventListener("wheel", this.onWheel, { passive: false });
		this.canvas.addEventListener("contextmenu", this.onContextMenu);
		this.canvas.addEventListener("dblclick", this.onDblClick);
	}

	/** 注销全部监听并移除内联输入框（视图 onClose 时调用） */
	detach(): void {
		this.canvas.removeEventListener("mousedown", this.onMouseDown);
		window.removeEventListener("mousemove", this.onMouseMove);
		window.removeEventListener("mouseup", this.onMouseUp);
		this.canvas.removeEventListener("wheel", this.onWheel);
		this.canvas.removeEventListener("contextmenu", this.onContextMenu);
		this.canvas.removeEventListener("dblclick", this.onDblClick);
		if (this.textInput) this.textInput.remove();
		this.textInput = null;
	}

	/**
	 * 取消未完成的手绘瞬态（切换工具/按 Esc 时调用）：
	 * 半截多边形连同已建对象一并移除；山脉拖拽轨迹清零；预览线丢弃。
	 */
	cancelTransient(): void {
		if (this.currentPoly) {
			this.st.removeObject(this.currentPoly.id);
			this.currentPoly = null;
			this.polygonPoints = null;
			this.drawing = false;
		}
		this.previewPoint = null;
		this.st.polyPreview = null; // v0.4.26+ 虚边框预览随取消丢弃
		this.mtnStart = null;
		this.mtnLast = null;
		this.mtnCount = 0;
		// v0.4.26+ 框选取消：选择框丢弃（已选对象不动）
		this.marquee = null;
		this.st.marqueeRect = null;
		// v0.4.26+ 顶点拖动取消：进行中的顶点编辑丢弃（已拖位置保留在对象上，与框调整同口径）
		this.vertexDrag = null;
		// v0.4.26+ 右键按下记录丢弃（进行中的右键手势不再弹菜单/复位工具）
		this.rightPress = null;
	}

	// ---- 事件处理（箭头属性＝this 绑定，监听器注销需同引用） ----

	/** v0.4.26+ 恢复成第一个工具（选择）：仅当前非选择工具时回调；**v0.4.26+ 用户拍板＝仅右键单击触发**
	 *  （绘制动作收尾不再自动复位、保持当前工具——撤销此前「使用完工具恢复成第一个」口径） */
	private maybeResetTool(): void {
		if (this.st.tool !== "select") this.onToolReset?.();
	}

	private onContextMenu = (e: MouseEvent): void => {
		e.preventDefault();
		// v0.4.26+ 右键处理：仅当右键按在画布上（onMouseDown 记了 rightPress）且未按拖超过阈值；
		// >4px＝右键拖平移手势（不弹菜单、不复位工具）；空白处右键原＝平移（无位移＝无实际操作）
		const press = this.rightPress;
		this.rightPress = null;
		if (!press) return;
		if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > 4) return;
		// v0.4.26+ 用户要求「多边形绘制过程中，可以使用右键点击结束」：多边形未闭合时右键点击（未拖动）＝收尾闭合
		//（与点起点/双击/回车同口径走 finishPolygon；v0.4.26+ 用户拍板：收尾不复位工具＝保持当前工具，
		// 故本分支也不走下面的复位＋区域菜单；不足 3 点右键＝finishPolygon 按中止清理，与双击/回车一致）
		if (this.isPolygonDrawing()) {
			this.finishPolygon();
			return;
		}
		// v0.4.26+ 用户拍板：右键单击（未拖动）＝恢复成第一个工具（选择）——任何工具下都生效；
		// **v0.4.26+ 用户新要求「当前工具不是第一个时右键结束不要弹菜单」＝区域菜单仅当前工具已是选择时才弹**——
		// 非选择工具右键＝只复位（右键在非选择工具下是「结束当前工具」的手势，不再附带区域菜单）
		const wasSelect = this.st.tool === "select";
		this.maybeResetTool();
		if (!wasSelect) return;
		const pos = this.getPos(e);
		const world = screenToWorld(this.st, pos.x, pos.y);
		const hit = this.regionHitAt(world);
		if (hit) this.openRegionMenu(e, world, hit);
	};

	private getPos(e: { clientX: number; clientY: number }): MapPoint {
		const rect = this.canvas.getBoundingClientRect();
		return { x: e.clientX - rect.left, y: e.clientY - rect.top };
	}

	/* ---------- 鼠标按下 ---------- */

	private onMouseDown = (e: MouseEvent): void => {
		const pos = this.getPos(e);
		const world = screenToWorld(this.st, pos.x, pos.y);
		const st = this.st;

		// v0.4.26+ 右键按下都记录屏幕位置（contextmenu 判拖拽阈值）；选择工具＋按在区域上＝不启动平移
		// （等 contextmenu 弹菜单），其它右键（空白处/非选择工具）照走平移分支＝右键拖动平移不变；
		// 右键单击（未拖动）＝恢复成第一个工具（onContextMenu 里 maybeResetTool）
		if (e.button === 2 && !st.spaceKey) {
			this.rightPress = { x: e.clientX, y: e.clientY };
			if (st.tool === "select" && this.regionHitAt(world)) return;
		}

		// 右键或中键或平移工具或空格按住 → 平移画布
		if (e.button === 1 || e.button === 2 || st.tool === "pan" || st.spaceKey) {
			this.panning = true;
			this.panStart = { x: e.clientX - st.panX, y: e.clientY - st.panY };
			this.canvas.setCssProps({ "--aw-map-cursor": "grabbing" });
			return;
		}

		if (e.button !== 0) return;

		// v0.4.26+ 修复「文字工具一点地图就复位、输入框抢不到焦点」：文字/城市工具要在本次按下里弹出内联输入框，
		// 必须拦截浏览器对 mousedown 的默认焦点行为——否则事件结束后焦点被画布最近的可聚焦祖先（wrapEl，tabIndex=0）
		// 抢走 → 输入框刚 focus 就 blur → finish 空内容收尾把工具复位回选择（用户反馈「一点地图工具栏就切换到第一个」）
		if (st.tool === "text" || st.tool === "city") e.preventDefault();

		switch (st.tool) {
			case "select":
				this.selectDown(world, e.ctrlKey || e.metaKey);
				break;
			case "pen":
				this.penDown(world);
				break;
			case "eraser":
				this.penDown(world);
				break;
			case "line":
				this.lineDown(world);
				break;
			case "polygon":
				this.polygonDown(world);
				break;
			case "freeform":
				this.penDown(world, true);
				break;
			case "river":
				this.penDown(world, false, true);
				break;
			case "mountain":
				this.mountainDown(world);
				break;
			case "text":
				this.textDown(pos.x, pos.y, world);
				break;
			case "city":
				this.cityDown(world);
				break;
			case "compass":
				this.decorDown("compass", world);
				break;
			case "legend":
				this.decorDown("legend", world);
				break;
		}
	};

	/* ---------- 鼠标移动 ---------- */

	private onMouseMove = (e: MouseEvent): void => {
		const st = this.st;
		if (this.panning && this.panStart) {
			st.panX = e.clientX - this.panStart.x;
			st.panY = e.clientY - this.panStart.y;
			this.renderer.render();
			return;
		}

		const pos = this.getPos(e);
		const world = screenToWorld(st, pos.x, pos.y);

		// v0.4.26+ 修「绘制多边形时虚线边框不跟手」：多边形工具＝逐次点击手势（每次 mouseup 后 drawing 被清零、
		// 状态存活在 polygonPoints/currentPoly），旧闸门「非 drawing 即返回」使 polygonMove 在第一次点击后永不执行
		// ＝虚线边框预览冻结。放宽：有半截多边形在画（isPolygonDrawing）也放行→橡皮筋实时跟手
		//（renderer 把 polyPreview 画成闭合虚线框＝已落点边框＋「鼠标→起点」假想闭合边；闭合/取消即消失）
		if (!this.drawing && !this.isPolygonDrawing()) {
			// 更新光标样式
			this.updateCursor(pos.x, pos.y);
			return;
		}

		switch (st.tool) {
			case "select":
				this.selectMove(world);
				break;
			case "pen":
			case "eraser":
			case "freeform":
			case "river":
				this.penMove(world);
				break;
			case "mountain":
				this.mountainMove(world);
				break;
			case "line":
				this.lineMove(world);
				break;
			case "polygon":
				this.polygonMove(world);
				break;
		}
	};

	/* ---------- 鼠标松开 ---------- */

	private onMouseUp = (e: MouseEvent): void => {
		const st = this.st;
		if (this.panning) {
			this.panning = false;
			const pos = this.getPos(e);
			this.updateCursor(pos.x, pos.y);
			return;
		}

		if (!this.drawing) return;

		switch (st.tool) {
			case "select": {
				// v0.4.26+ 框选收尾：选中**完全在框内**（包围盒整体包含）的全部可选对象（v0.4.26+ 用户要求「只有全部在框内时才可以选中」，旧「相交即入」口径已废）；小框（屏幕 <4px）＝点空白清空选择。
				// 框选只改选择态、不改文档＝不压撤销档
				if (this.marquee) {
					const m = this.marquee;
					const tiny = Math.abs(m.x1 - m.x0) * st.zoom < 4 && Math.abs(m.y1 - m.y0) * st.zoom < 4;
					st.selectedIds = tiny ? [] : this.objectsInMarquee(m);
					this.marquee = null;
					st.marqueeRect = null;
					this.dragging = false;
					if (this.onSelectionChange) this.onSelectionChange(this.selectedObjects());
					this.renderer.render();
					break;
				}
				// 只有真正拖动过才记录撤销点（用拖动前的快照）
				if (this.dragging && this.dragMoved && this.dragUndoSnap) {
					if (this.countryMove) {
						// 国家拖动：在新位置重算边界，其它国家边线随之调整
						const cm = this.countryMove;
						const res = this.gen.redivideCountry(cm.name, cm.oldPolys);
						if (res.ok) {
							st.pushUndo(this.dragUndoSnap);
						} else {
							// 退化形状无法安置：还原到拖动前，不留撤销点
							// （拖出画布不再还原——网格与地图范围会随内容扩张）
							st.restore(this.dragUndoSnap);
						}
					} else {
						st.pushUndo(this.dragUndoSnap);
					}
				}
				this.dragging = false;
				this.multiMove = []; // v0.4.26+ 多选整组移动收尾（位移已留在对象上；撤销由 dragUndoSnap 覆盖）
				this.countryMove = null;
				this.sceneGroup = null; // v0.4.25+ 场景层级随动收尾（位移已留在对象上；撤销由 dragUndoSnap 覆盖）
				this.sceneDrag = null; // v0.4.25+ 场景碰撞变形收尾（变形已留在对象点集；撤销由 dragUndoSnap 覆盖）
				this.boxDrag = null; // v0.4.25+ 虚线边框调整收尾（新顶点已留在对象点集；撤销由 dragUndoSnap 覆盖）
				this.vertexDrag = null; // v0.4.26+ 顶点拖动收尾（新位置已留在对象点集；撤销由 dragUndoSnap 覆盖）
				break;
			}
			case "pen":
			case "eraser":
			case "freeform":
			case "river":
				this.penUp();
				break;
			case "mountain":
				this.mountainUp();
				break;
			case "line":
				this.lineUp();
				break;
			case "polygon":
				/* 保持绘制状态，点击闭合 */
				break;
		}
		this.drawing = false;
		this.renderer.render();
	};

	/* ---------- 滚轮缩放 ---------- */

	private onWheel = (e: WheelEvent): void => {
		e.preventDefault();
		const st = this.st;
		const pos = this.getPos(e);
		const before = screenToWorld(st, pos.x, pos.y);

		const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
		st.zoom = clamp(st.zoom * factor, 0.1, 8);

		const after = screenToWorld(st, pos.x, pos.y);
		st.panX += (after.x - before.x) * st.zoom;
		st.panY += (after.y - before.y) * st.zoom;

		if (this.onZoomChange) this.onZoomChange(Math.round(st.zoom * 100));
		this.renderer.render();
	};

	/* ---------- 双击编辑 ---------- */

	private onDblClick = (e: MouseEvent): void => {
		// v0.4.26+ 双击收尾多边形绘制（用户要求「最后一个点自动向起点闭合」）：最后一点自动连回起点；
		// 双击的第二下已经 mousedown 加过一点——与前一点几乎重合（双击常态）先去重再闭合；去重后不足 3 点＝finishPolygon 按中止清理
		if (this.isPolygonDrawing()) {
			e.preventDefault();
			const pts = this.polygonPoints;
			if (pts && this.currentPoly && pts.length > 1) {
				const a = pts[pts.length - 1];
				const b = pts[pts.length - 2];
				if (dist(a.x, a.y, b.x, b.y) < 8 / this.st.zoom) {
					pts.pop();
					this.currentPoly.points.pop();
				}
			}
			this.finishPolygon();
			return;
		}
		if (this.st.tool !== "select") return;
		e.preventDefault();
		const pos = this.getPos(e);
		// v0.4.26+ 标签优先命中（用户反馈「有的国家名双击后没反应」）：双击＝改名手势，
		// 跳过盖在标注上的山脉/河流/城市/图例等不可改名对象直达 text/city（hitTestLabel）；
		// 单击选择仍走 hitTest 视觉层叠口径、不受影响
		const obj = this.renderer.hitTestLabel(pos.x, pos.y);
		if (!obj) return;
		if (obj.type === "text" || obj.type === "city") {
			this.st.selectedIds = [obj.id];
			if (obj.type === "text") this.startTextEdit(obj);
			else this.startCityEdit(obj);
			this.renderer.render();
		}
	};

	/** 快捷键 Enter：编辑当前选中的文字 / 城市名（返回是否消费了按键；仅单选生效） */
	editSelected(): boolean {
		const obj = this.st.singleSelected();
		if (!obj) return false;
		if (obj.type === "text") {
			this.startTextEdit(obj);
			return true;
		}
		if (obj.type === "city") {
			this.startCityEdit(obj);
			return true;
		}
		return false;
	}

	/* ---------- 选择工具 ---------- */

	/**
	 * v0.4.25+ 虚线边框手柄命中测试：只测当前选中多边形虚线选择框的四角＋四边中点手柄
	 * （海洋自动生成形状无手柄、<3 点无面积；**v0.4.26+ 仅单选生效**——多选时各框手柄会歧义、一律不命中）。
	 * 返回命中手柄方向（dirX/dirY ∈ {-1,0,1}、不同时为 0）；未命中返回 null。
	 * 容差 7px（屏幕像素÷zoom，与手柄 4px 半宽留抓取余量）；框位置＝objBounds 外扩 6/zoom（与 drawSelection 画框同一口径）。
	 */
	private boxHandleHit(world: MapPoint): { dirX: -1 | 0 | 1; dirY: -1 | 0 | 1 } | null {
		const st = this.st;
		if (st.selectedIds.length !== 1) return null; // v0.4.26+ 手柄只对单选生效（多选各框独立、手柄会歧义）
		const obj = st.getObject(st.selectedIds[0]);
		if (!obj || obj.type !== "polygon" || obj.ocean || obj.points.length < 3) return null;
		const b = st.objBounds(obj);
		if (!b) return null;
		const pad = 6 / st.zoom;
		const tol = 7 / st.zoom;
		const x0 = b.x0 - pad;
		const y0 = b.y0 - pad;
		const x1 = b.x1 + pad;
		const y1 = b.y1 + pad;
		const spots: { x: number; y: number; dirX: -1 | 0 | 1; dirY: -1 | 0 | 1 }[] = [
			{ x: x0, y: y0, dirX: -1, dirY: -1 },
			{ x: (x0 + x1) / 2, y: y0, dirX: 0, dirY: -1 },
			{ x: x1, y: y0, dirX: 1, dirY: -1 },
			{ x: x1, y: (y0 + y1) / 2, dirX: 1, dirY: 0 },
			{ x: x1, y: y1, dirX: 1, dirY: 1 },
			{ x: (x0 + x1) / 2, y: y1, dirX: 0, dirY: 1 },
			{ x: x0, y: y1, dirX: -1, dirY: 1 },
			{ x: x0, y: (y0 + y1) / 2, dirX: -1, dirY: 0 },
		];
		for (const s of spots) {
			if (Math.hypot(world.x - s.x, world.y - s.y) <= tol) return { dirX: s.dirX, dirY: s.dirY };
		}
		return null;
	}

	/** v0.4.26+ 用户要求「河流的关键点也要可调整、可添加、可简化」：河流＝开放路径（描边＝河色，与 map_doc 序列化判定同口径）。
	 *  河流与闭合多边形共享全部关键点编辑权限（顶点拖动/右键删除·添加·简化） */
	private isRiverObj(obj: MapObject): obj is MapPathObj {
		return obj.type === "path" && !obj.closed && obj.stroke === RIVER_COLOR;
	}

	/**
	 * v0.4.26+ 关键点（顶点）命中测试：选中多边形/**河流（开放折线）**（海洋除外）的全部顶点，容差 7px÷zoom（与边框手柄同口径）。
	 * **多选也可命中**——顶点拖拽无框间歧义（每个顶点属于各自多边形，与边框手柄仅单选不同）；
	 * **v0.4.26+ 直线两端点同权**（index 0/1＝(x1,y1)/(x2,y2)）；
	 * 扫描序＝doc 倒序（与 hitTest 同「从上往下」），最上层多边形的顶点优先。返回 {id, index}；未命中 null。
	 */
	private vertexHit(world: MapPoint): { id: string; index: number } | null {
		const st = this.st;
		if (st.selectedIds.length === 0) return null;
		const sel = new Set(st.selectedIds);
		const tol = 7 / st.zoom;
		const objs = st.doc.objects.slice().reverse();
		for (const obj of objs) {
			if (!sel.has(obj.id)) continue;
			// v0.4.26+ 直线两端点＝关键点（用户要求「直线也需要调整大小，调整两端位置」）：
			// index 0/1 对应 (x1,y1)/(x2,y2)，selectMove vertexDrag 直线分支按 index 写回端点
			if (obj.type === "line") {
				const ends: MapPoint[] = [
					{ x: obj.x1, y: obj.y1 },
					{ x: obj.x2, y: obj.y2 },
				];
				for (let i = 0; i < ends.length; i++) {
					const p = ends[i];
					if (Math.hypot(world.x - p.x, world.y - p.y) <= tol) return { id: obj.id, index: i };
				}
				continue;
			}
			if (obj.type === "polygon") {
				if (obj.ocean) continue;
			} else if (!this.isRiverObj(obj)) continue;
			for (let i = 0; i < obj.points.length; i++) {
				const p = obj.points[i];
				if (Math.hypot(world.x - p.x, world.y - p.y) <= tol) return { id: obj.id, index: i };
			}
		}
		return null;
	}

	/**
	 * v0.4.26+ 右键区域命中：自上而下找最上层可编辑形状（闭合多边形/**河流开放折线**；海洋/隐藏层除外；
	 * 闭合 <3 点、开放 <2 点除外），并判定命中模式——关键点（7px＝左键顶点拖动同容差）＞边界（8px＝hitTest 同容差）
	 * ＞内部（需有填充＝hitTest 同口径、仅闭合）。**v0.4.26+ 开放折线（河流）同权支持**：边界扫描不连「尾点→首点」的假闭合段。
	 * 不限选中态——右键是直接操作入口，点中谁就操作谁。
	 */
	private regionHitAt(world: MapPoint): { obj: MapPolygonObj | MapPathObj; mode: "vertex" | "edge" | "inside"; index: number } | null {
		const st = this.st;
		const objs = st.doc.objects.slice().reverse();
		for (const obj of objs) {
			const layer = st.getLayer(obj.layerId);
			if (layer && !layer.visible) continue;
			const isPoly = obj.type === "polygon";
			if (isPoly) {
				if (obj.ocean) continue;
			} else if (!this.isRiverObj(obj)) continue;
			if (obj.points.length < (isPoly ? 3 : 2)) continue;
			for (let i = 0; i < obj.points.length; i++) {
				const p = obj.points[i];
				if (Math.hypot(world.x - p.x, world.y - p.y) <= 7 / st.zoom) return { obj, mode: "vertex", index: i };
			}
			const n = obj.points.length;
			const segEnd = isPoly ? n : n - 1; // 开放折线＝逐段扫描、不围合
			for (let i = 0; i < segEnd; i++) {
				const a = obj.points[i];
				const b = obj.points[(i + 1) % n];
				if (distToSegment(world.x, world.y, a.x, a.y, b.x, b.y) < 8 / st.zoom) return { obj, mode: "edge", index: i };
			}
			if (isPoly && obj.fill && obj.fill !== "none" && pointInPolygon(world.x, world.y, obj.points)) return { obj, mode: "inside", index: -1 };
		}
		return null;
	}

	/**
	 * v0.4.26+ 区域右键菜单（用户要求）：三种命中模式各有专属项——
	 * 关键点＝「删除关键点」、边界＝「添加关键点」（点击处落最近边上）；**所有区域右键菜单都带「简化关键点」三档**
	 * （轻度/中度/深度＝容差为区域包围盒对角线 ×0.004/0.012/0.03，尺度无关）。
	 * **v0.4.26+ 开放折线（河流）同权**：删除下限＝闭合 3 点/开放 2 点；简化走开放 Douglas-Peucker。
	 * 操作全部走 pushUndo（各一条撤销档）＋onUndoPush→flushSave 防抖落盘（场景色块经 diff 同步写回《场景.md》地图边界）。
	 */
	private openRegionMenu(e: MouseEvent, world: MapPoint, hit: { obj: MapPolygonObj | MapPathObj; mode: "vertex" | "edge" | "inside"; index: number }): void {
		const menu = new Menu();
		const sec = "aw-map-region";
		if (hit.mode === "vertex") {
			const minPts = hit.obj.type === "polygon" ? 3 : 2; // 闭合环至少 3 点、开放折线（河流）至少 2 点
			const canDelete = hit.obj.points.length > minPts;
			menu.addItem((it) =>
				it
					.setSection(sec)
					.setTitle(canDelete ? "删除关键点" : `删除关键点（至少保留 ${minPts} 个）`)
					.setIcon("trash")
					.setDisabled(!canDelete)
					.onClick(() => this.deleteVertexAt(hit.obj.id, hit.index)),
			);
		} else if (hit.mode === "edge") {
			const at = { x: world.x, y: world.y };
			menu.addItem((it) => it.setSection(sec).setTitle("添加关键点").setIcon("plus").onClick(() => this.insertVertexOn(hit.obj.id, at)));
		}
		// 分隔线由 section 变化自动生成（sec → sec-simplify，Obsidian 只在 section 变化处画线）＝无需 addSeparator
		for (const lv of [
			{ title: "轻度", ratio: 0.004 },
			{ title: "中度", ratio: 0.012 },
			{ title: "深度", ratio: 0.03 },
		]) {
			menu.addItem((it) =>
				it
					.setSection(`${sec}-simplify`)
					.setTitle(`简化关键点：${lv.title}`)
					.setIcon("shrink")
					.onClick(() => this.simplifyRegionAt(hit.obj.id, lv.ratio)),
			);
		}
		// v0.4.26+ 用户要求「区域的右键菜单上增加删除区域」：整块删除＝视图 Delete 键同一流程
		// （场景标记对象＝确认连删《场景.md》条目、普通对象＝直删＋撤销档）；河流命中时文案随对象
		menu.addItem((it) =>
			it
				.setSection(`${sec}-delete`)
				.setTitle(hit.obj.type === "path" ? "删除河流" : "删除区域")
				.setIcon("trash")
				.onClick(() => this.onDeleteRegion?.(hit.obj.id)),
		);
		menu.showAtPosition({ x: e.clientX, y: e.clientY });
	}

	/** v0.4.26+ 删除关键点（右键菜单）：删指定多边形/**河流**指定顶点（闭合至少保留 3 点、开放折线至少 2 点；一条撤销档） */
	private deleteVertexAt(id: string, index: number): void {
		const st = this.st;
		const poly = st.getObject(id);
		if (!poly || (poly.type !== "polygon" && !this.isRiverObj(poly))) return;
		if (index < 0 || index >= poly.points.length) return;
		if (poly.points.length <= (poly.type === "polygon" ? 3 : 2)) return;
		st.pushUndo();
		poly.points.splice(index, 1);
		this.renderer.render();
	}

	/** v0.4.26+ 添加关键点（边界右键菜单）：在离点击处最近的边上插入该点（一条撤销档）；
	 *  开放折线（河流）＝只扫真实段、不连「尾点→首点」假闭合段 */
	private insertVertexOn(id: string, at: MapPoint): void {
		const st = this.st;
		const poly = st.getObject(id);
		if (!poly || (poly.type !== "polygon" && !this.isRiverObj(poly))) return;
		let best = 0;
		let bestD = Infinity;
		const n = poly.points.length;
		const segEnd = poly.type === "polygon" ? n : n - 1;
		for (let i = 0; i < segEnd; i++) {
			const a = poly.points[i];
			const b = poly.points[(i + 1) % n];
			const d = distToSegment(at.x, at.y, a.x, a.y, b.x, b.y);
			if (d < bestD) {
				bestD = d;
				best = i;
			}
		}
		st.pushUndo();
		poly.points.splice(best + 1, 0, { x: at.x, y: at.y });
		this.renderer.render();
	}

	/** v0.4.26+ 简化关键点（右键菜单三档）：闭合环 Douglas-Peucker／开放折线（河流）DP（容差＝对角线×ratio）；
	 *  结果不足下限（闭合 3 点/开放 2 点）＝保留原形并提示；无可简＝不压空撤销档 */
	private simplifyRegionAt(id: string, ratio: number): void {
		const st = this.st;
		const poly = st.getObject(id);
		if (!poly || (poly.type !== "polygon" && !this.isRiverObj(poly))) return;
		const isPoly = poly.type === "polygon";
		if (poly.points.length <= (isPoly ? 3 : 2)) return;
		const b = st.objBounds(poly);
		if (!b) return;
		const diag = Math.hypot(b.x1 - b.x0, b.y1 - b.y0);
		let out: MapPoint[] | null;
		if (isPoly) {
			out = simplifyClosedRing(poly.points, diag * ratio);
		} else {
			const s = simplifyPolyline(poly.points, diag * ratio); // DP 恒保留首尾点＝天然 ≥2 点
			out = s.length >= 2 ? s : null;
		}
		if (!out) {
			new Notice("简化过强：该形状的关键点将不足，已取消", 5000);
			return;
		}
		if (out.length === poly.points.length && out.every((p, i) => p.x === poly.points[i].x && p.y === poly.points[i].y)) return;
		st.pushUndo();
		poly.points = out;
		this.renderer.render();
	}

	/** v0.4.26+ `toggle`＝Ctrl/Cmd 按住点选＝把点中对象**加入/移出**选中集合（用户要求；缺省 false＝常规点选） */
	private selectDown(world: MapPoint, toggle = false): void {
		const st = this.st;

		// v0.4.25+ 虚线边框调整：选中多边形虚线框的四角/边中点手柄优先于对象命中（手柄画在选择框上）——
		// 命中＝拉伸（v0.4.26+ 梯度口径：全部顶点按接近手柄程度偏移，见 selectMove boxDrag 分支）；不触发整组随动/碰撞变形
		const handle = this.boxHandleHit(world);
		if (handle) {
			const poly = this.st.singleSelected();
			if (poly && poly.type === "polygon") {
				const b = st.objBounds(poly);
				this.dragging = true;
				this.drawing = true; // 让 mousemove/mouseup 进入拖动分支
				this.dragStart = { x: world.x, y: world.y };
				this.dragMoved = false;
				this.dragUndoSnap = st.snapshot();
				this.countryMove = null;
				this.sceneDrag = null;
				this.sceneGroup = null;
				this.boxDrag = null;
				this.multiMove = []; // 框调整不走整组平移
				this.marquee = null;
				this.boxDrag = b
					? { id: poly.id, dirX: handle.dirX, dirY: handle.dirY, x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1, snap: deepClone(poly.points) }
					: null;
				this.renderer.render();
				return;
			}
		}

		// v0.4.26+ 关键点（顶点）编辑：选中形状的顶点命中优先于对象命中（顶点画在轮廓上、选择工具可见）——
		// 命中＝单顶点跟随鼠标改形状（其它顶点不动；不触发整组随动/碰撞变形/框选；多选也可拖——顶点无框间歧义；
		// v0.4.26+ 直线两端点同权＝拖端点改线的长度/角度）
		const vt = this.vertexHit(world);
		if (vt) {
			this.dragging = true;
			this.drawing = true; // 让 mousemove/mouseup 进入拖动分支
			this.dragStart = { x: world.x, y: world.y };
			this.dragMoved = false;
			this.dragUndoSnap = st.snapshot();
			this.countryMove = null;
			this.sceneDrag = null;
			this.sceneGroup = null;
			this.boxDrag = null;
			this.multiMove = [];
			this.marquee = null;
			this.vertexDrag = vt;
			this.renderer.render();
			return;
		}

		const sp = worldToScreen(st, world.x, world.y);
		const obj = this.renderer.hitTest(sp.x, sp.y);

		if (obj) {
			// v0.4.26+ 多选：点未选中对象＝单选它；点多选集合内对象＝**保留多选**（整组拖动）
			if (toggle) {
				// v0.4.26+ 用户要求「按住Ctrl点选时可以把点中的对象放到或是移除选中集合中」＝增删切换：
				// 未选中→加入集合（随后照常整组拖动）；已选中→移出集合＝纯取消选中、**不启动拖动**
				//（避免「移除后一拖反而把其余选中对象/整个国家拖走」的副作用）
				const idx = st.selectedIds.indexOf(obj.id);
				if (idx >= 0) {
					st.selectedIds.splice(idx, 1);
					if (this.onSelectionChange) this.onSelectionChange(this.selectedObjects());
					this.renderer.render();
					return;
				}
				st.selectedIds.push(obj.id);
			} else if (!st.selectedIds.includes(obj.id)) st.selectedIds = [obj.id];
			this.dragging = true;
			this.drawing = true; // 让 mousemove/mouseup 进入拖动分支
			this.dragStart = { x: world.x, y: world.y };
			this.dragMoved = false;
			// v0.4.26+ 整组拖动快照：全部选中对象各存按下时形态（selectMove 按同一 delta 平移；单选＝1 项组）
			this.multiMove = [];
			for (const id of st.selectedIds) {
				const o = st.getObject(id);
				if (o) this.multiMove.push({ id, snap: deepClone(o) });
			}
			// 记录拖动前的状态快照，拖动真正发生后用它做撤销点
			this.dragUndoSnap = st.snapshot();
			this.marquee = null;

			// 国家：准备整组移动（填充块 + 国名 + 主体在境内的手绘内容，见 collectCountryMove）；
			// v0.4.26+ 归属标注区域（attached）除外＝拖它只动它自己（用户要求「也能单独拖动」）
			this.countryMove = null;
			this.sceneDrag = null;
			this.sceneGroup = null;
			this.boxDrag = null;
			if (obj.type === "polygon" && obj.country && !obj.attached) {
				this.countryMove = this.collectCountryMove(obj.country);
			}
			// v0.4.26+ 用户要求「单独拖动国家名字时，国家名字可以改变位置」：拖国名文字＝只挪文字自己
			//（旧「拖国名＝整国随动」特例已废；拖国家色块等国名仍随国而动〔collectCountryMove 含国名标注〕；
			// 双击改名走 onDblClick，不受影响）
			// v0.4.25+ 场景随动（用户拍板＝单向＋层级）：文字从属于场景区域——拖场景多边形时本场景文字
			// 与**全部后代场景**（多边形＋各自场景名文字，sceneParent 传递闭包）成组刚性随动；
			// 拖子场景不带动父场景（只向下收集、不向上）；拖文字本身＝独立移动、区域不动（不建组、不触发碰撞）。
			// v0.4.25+ 场景口径泛化（用户拍板）：手绘区域多边形（region、未转场景条目）＝伪场景同等待遇
			if (obj.type === "polygon") {
				const dragKey = sceneKeyOf(obj);
				if (dragKey) {
					const dragId = obj.scene || dragKey; // 真实场景 id 或伪场景 id（"#"+对象id）
					// 后代场景 id 传递闭包（公共函数；visited 防脏数据成环死循环）
					const desc = sceneDescendantIds(st.doc.objects, dragId);
					// 组＝本场景文字＋后代场景的多边形与文字（按下时快照；selectMove 按同一 delta 平移）
					const group: { id: string; snap: MapObject }[] = [];
					for (const o of st.doc.objects) {
						if (o.type === "text" && o.scene && (o.scene === dragId || desc.has(o.scene))) group.push({ id: o.id, snap: deepClone(o) });
						else if (o.type === "polygon" && o.scene && desc.has(o.scene)) group.push({ id: o.id, snap: deepClone(o) });
					}
					if (group.length) this.sceneGroup = group;
					// v0.4.26+ 场景碰撞变形（用户拍板＝物理碰撞、无视层级）：快照**同类型组色块**的原始点集
					//（selectMove 每帧重算变形）。收集口径见 sceneClipTargets：按区域类型分组互裁（国家只与国家互裁、
					// 其它区域类型彼此互裁、跨组不咬）；排除＝被拖对象自己的后代（随组刚性随动）＋祖先链（v0.4.26+ 用户要求：子区域不裁父区域）。
					// v0.4.26+ 用户拍板「手绘区域和生成地图按钮生成的区域同样对待、是一种类型的对象」：场景＋伪场景（手绘区域）都建快照都参与被裁
					//（撤销此前「手绘区域完全退出」；层级随动 sceneGroup 不受影响）。
					const sibs: { obj: MapPolygonObj; snap: MapPoint[] }[] = [];
					for (const t of sceneClipTargets(st.doc.objects, dragId, obj.id)) {
						sibs.push({ obj: t, snap: deepClone(t.points) });
					}
					if (sibs.length) this.sceneDrag = { id: obj.id, sibs };
				}
			}
		} else {
			// v0.4.26+ 空白处按下＝框选开始：拖出选择框、松开选中框内全部对象（小框＝点空白清空选择）
			this.dragging = true;
			this.drawing = true;
			this.dragStart = { x: world.x, y: world.y };
			this.dragMoved = false;
			this.marquee = { x0: world.x, y0: world.y, x1: world.x, y1: world.y };
			st.marqueeRect = this.marquee;
			this.multiMove = [];
			this.countryMove = null;
			this.sceneDrag = null;
			this.sceneGroup = null;
			this.boxDrag = null;
		}
		if (this.onSelectionChange) this.onSelectionChange(this.selectedObjects());
		this.renderer.render();
	}

	/** v0.4.26+ 当前选中对象列表（按 selectedIds 顺序；已不存在的 id 跳过）——回调整/属性面板共用 */
	private selectedObjects(): MapObject[] {
		const out: MapObject[] = [];
		for (const id of this.st.selectedIds) {
			const o = this.st.getObject(id);
			if (o) out.push(o);
		}
		return out;
	}

	/**
	 * v0.4.26+ 框选收集：**完全包含**口径（v0.4.26+ 用户要求「只有全部在框内时才可以选中」）＝
	 * 对象包围盒整体落在选择框内才入选（压线/部分露出＝不选；旧「相交即入」口径已废）。
	 * 排除＝海洋底色（背景不可选，与 hitTest 同口径）＋隐藏图层的对象。
	 */
	private objectsInMarquee(m: { x0: number; y0: number; x1: number; y1: number }): string[] {
		const st = this.st;
		const x0 = Math.min(m.x0, m.x1);
		const x1 = Math.max(m.x0, m.x1);
		const y0 = Math.min(m.y0, m.y1);
		const y1 = Math.max(m.y0, m.y1);
		const ids: string[] = [];
		for (const o of st.doc.objects) {
			if (o.type === "polygon" && o.ocean) continue;
			const layer = st.getLayer(o.layerId);
			if (layer && !layer.visible) continue;
			const b = st.objBounds(o);
			if (!b) continue;
			if (b.x0 >= x0 && b.x1 <= x1 && b.y0 >= y0 && b.y1 <= y1) ids.push(o.id);
		}
		return ids;
	}

	/**
	 * 收集随国家一起移动的对象：
	 * - 同国所有填充多边形（大陆块 + 岛屿）
	 * - 国名文字标注
	 * - 显式归属该国的对象（属性面板「归属国家」）
	 * - 触及该国领土的手绘内容：城市、山脉、文字标注、河流、手绘区域、
	 *   直线等（任一顶点/端点在境内即随动，跨边界对象整体跟随）
	 * 不随动：海洋（自动生成）、罗盘/图例（地图装饰）、归属他国的对象。
	 * 同时快照各国形旧位置（重算边界用）→ 排除岛屿：岛屿随国家刚性移动，不参与重划。
	 */
	private collectCountryMove(name: string): CountryMove {
		const objs = this.st.doc.objects;
		const polys = objs.filter((o): o is MapPolygonObj => o.type === "polygon" && o.country === name);
		const moveIds = new Set<string>(polys.map((p) => p.id));

		// 对象几何是否触及本国领土：点状对象（城市/山脉/文字）看落点；
		// 路径/多边形任一顶点在境内即算；直线任一端点在境内即算。
		// 「触及即随动」——跨边界的河流/区域也整体跟随被拖的国家
		//（刚性平移，用户可直接抓取该对象单独微调）。
		const touchesCountry = (o: MapObject): boolean => {
			const pts = this.objPoints(o);
			if (!pts) return false;
			return pts.some((p) => polys.some((q) => pointInPolygon(p.x, p.y, q.points)));
		};

		for (const o of objs) {
			if (moveIds.has(o.id)) continue;
			if (o.type === "polygon" && o.ocean) continue; // 自动生成的海洋底色
			if (o.type === "compass" || o.type === "legend") continue; // 地图装饰不随国家移动
			if (o.type === "polygon" && o.country) {
				// 显式归属某国：本国 → 随动；他国/归属标注（attached，v0.4.26+ 用户要求单独拖动）→ 不动
				if (o.country === name && !o.attached) moveIds.add(o.id);
				continue;
			}
			if (o.type === "text" && o.text === name) {
				moveIds.add(o.id); // 国名标注
				continue;
			}
			if (touchesCountry(o)) moveIds.add(o.id); // 境内（含跨边界）手绘内容随国家移动
		}

		const items: MapObject[] = [];
		for (const o of objs) {
			if (moveIds.has(o.id)) items.push(deepClone(o));
		}
		const oldPolys: MapPoint[][] = polys.filter((p) => !p.island).map((p) => deepClone(p.points));
		return { name, items, oldPolys };
	}

	/** 对象几何点集（polygon/path＝顶点；line＝两端点；点状对象＝落点）；无几何返回 null */
	private objPoints(o: MapObject): MapPoint[] | null {
		switch (o.type) {
			case "polygon":
			case "path":
				return o.points;
			case "line":
				return [
					{ x: o.x1, y: o.y1 },
					{ x: o.x2, y: o.y2 },
				];
			default:
				return [{ x: o.x, y: o.y }]; // text/city/mountain/wave/compass/legend 均有 x/y
		}
	}

	/**
	 * 拖动开始时把该国全部填充多边形（大陆块 + 岛屿）提到国家填充区最上层：
	 * 在同层数组里移到最后一个「背景类」多边形（海洋/区域/国家）之后、
	 * 山川河流等地形符号之前。这样拖动中与落下后该国都盖在其他国家之上，
	 * 接触边界不会透出邻国颜色；重划时邻国新多边形插回其原始位置，仍在此国之下。
	 * 撤销快照在按下时（重排前）采集，撤销可恢复原顺序。
	 */
	private bringCountryToFront(name: string): void {
		const objs = this.st.doc.objects;
		const first = objs.find((o) => o.type === "polygon" && o.country === name);
		if (!first || first.type !== "polygon") return;
		const moved: MapObject[] = [];
		for (let i = objs.length - 1; i >= 0; i--) {
			const o = objs[i];
			if (o.type === "polygon" && o.country === name && o.layerId === first.layerId) {
				moved.unshift(o);
				objs.splice(i, 1);
			}
		}
		// 插入点：同层最后一个背景类多边形之后、第一个地形符号（山/河等）之前
		let insertAt = objs.length;
		for (let i = 0; i < objs.length; i++) {
			const o = objs[i];
			if (o.layerId !== first.layerId) continue;
			if (o.type === "polygon" && (o.ocean || o.region || o.country)) {
				insertAt = i + 1;
				continue;
			}
			break;
		}
		objs.splice(insertAt, 0, ...moved);
	}

	private selectMove(world: MapPoint): void {
		const st = this.st;
		if (!this.dragging || !this.dragStart) return;

		// v0.4.26+ 框选进行中：只更新选择框（不动对象、不压撤销），松开时统一收集选中
		if (this.marquee) {
			this.marquee.x1 = world.x;
			this.marquee.y1 = world.y;
			st.marqueeRect = this.marquee;
			this.renderer.render();
			return;
		}
		// v0.4.26+ 手柄拉伸/顶点拖动都不走整组平移（selectDown 对应分支置空 multiMove）——守卫须放行 boxDrag/vertexDrag，
		// 否则拖小方块/拖关键点早退不生效（前者曾致回归：拖手柄无法改变大小）
		if (this.multiMove.length === 0 && !this.boxDrag && !this.vertexDrag) return;

		const dx = world.x - this.dragStart.x;
		const dy = world.y - this.dragStart.y;
		if (dx !== 0 || dy !== 0) {
			// 国家拖动首次真正移动时：把该国大陆块提到国家填充区最上层，
			// 避免拖动中/落下后在接触边界被邻国盖住（见 bringCountryToFront）
			if (!this.dragMoved && this.countryMove) this.bringCountryToFront(this.countryMove.name);
			this.dragMoved = true;
		}

		// v0.4.25+ 虚线边框调整：每帧从「顶点按下时快照＋当前位移」重算（不增量累加）——
		// **v0.4.26+ 用户要求「拖手柄＝所有关键点按距离梯度偏移」**：不再以包围盒中线二分（旧二分＝中线两侧相邻顶点
		// 偏移差一整份 Δ、形状在中线处起折）；现在全部顶点沿手柄轴动，偏移＝接近度权重×位移——按下时包围盒归一化
		// 位置→权重：手柄侧＝1（极值顶点全量位移、虚线框始终跟手）、最远端＝BOX_DRAG_FAR_WEIGHT（0.25＝「远偏移小」），
		// 中间线性插值（近大远小、平滑无折痕）；角手柄＝两轴各走各的梯度（角部顶点双轴皆 1＝全量位移）；
		// dirX/dirY＝0 的轴不贡献位移；该轴包围盒宽/高为 0（退化）＝全部顶点权重 1；不触发整组随动/碰撞变形（提前返回）
		if (this.boxDrag) {
			const poly = st.getObject(this.boxDrag.id);
			if (poly && poly.type === "polygon") {
				const { dirX, dirY, x0, x1, y0, y1, snap } = this.boxDrag;
				const pts = poly.points;
				const sx = x1 - x0;
				const sy = y1 - y0;
				for (let i = 0; i < pts.length; i++) {
					const sp = snap[i];
					if (!sp) continue;
					// 接近度 t∈[0,1]（手柄侧＝1）→ 权重；t 超界（浮点误差）夹回 [0,1]
					const tx = dirX === 0 ? 0 : sx > 0 ? clamp(dirX === -1 ? (x1 - sp.x) / sx : (sp.x - x0) / sx, 0, 1) : 1;
					const ty = dirY === 0 ? 0 : sy > 0 ? clamp(dirY === -1 ? (y1 - sp.y) / sy : (sp.y - y0) / sy, 0, 1) : 1;
					pts[i] = {
						x: sp.x + (dirX === 0 ? 0 : dx * boxDragWeight(tx)),
						y: sp.y + (dirY === 0 ? 0 : dy * boxDragWeight(ty)),
					};
				}
			}
			this.renderer.render();
			return;
		}

		// v0.4.26+ 顶点拖动：单顶点跟随鼠标（绝对定位——单点拖拽最直接，不做 delta 累积）；
		// 其它顶点/整组/碰撞一概不动；dragMoved 由上方 dx/dy 块置位、松手撤销由 dragUndoSnap 覆盖
		// **v0.4.26+ 直线两端点同权**（用户要求「直线也需要调整大小，调整两端位置」）：index 0/1 写回 (x1,y1)/(x2,y2)
		if (this.vertexDrag) {
			const obj = st.getObject(this.vertexDrag.id);
			if (obj && obj.type === "line") {
				if (this.vertexDrag.index === 0) {
					obj.x1 = world.x;
					obj.y1 = world.y;
				} else if (this.vertexDrag.index === 1) {
					obj.x2 = world.x;
					obj.y2 = world.y;
				}
			} else if (obj && (obj.type === "polygon" || this.isRiverObj(obj))) {
				if (this.vertexDrag.index < obj.points.length) {
					obj.points[this.vertexDrag.index] = { x: world.x, y: world.y };
				}
			}
			this.renderer.render();
			return;
		}

		if (this.countryMove) {
			// 国家整组移动（每个对象基于自己的按下时快照）
			for (const snap of this.countryMove.items) {
				const o = st.getObject(snap.id);
				if (!o) continue;
				this.applyDelta(o, snap, dx, dy);
			}
		}
		// v0.4.26+ 多选整组移动（单选＝1 项组）：每个选中对象基于自己的按下时快照按同一 delta 平移
		//（applyDelta＝绝对定位非增量，与被拖对象同时出现在 countryMove 里也不冲突——同 delta 幂等）
		for (const m of this.multiMove) {
			const o = st.getObject(m.id);
			if (o) this.applyDelta(o, m.snap, dx, dy);
		}
		// v0.4.25+ 场景层级随动：拖场景多边形时本场景文字＋全部后代场景（多边形＋文字）按同一位移刚性随动（快照＝按下时位置）
		if (this.sceneGroup) {
			for (const g of this.sceneGroup) {
				const o = st.getObject(g.id);
				if (o) this.applyDelta(o, g.snap, dx, dy);
			}
		}
		// v0.4.25+ 场景碰撞变形：每帧按「兄弟原始点集＋被拖对象当前点集」重算（不增量累加＝未碰撞部分不退化）；
		// 无碰撞＝polygonDifference 返回原引用 → 兄弟还原原始点集。变形松手后保留，撤销由 dragUndoSnap 覆盖
		if (this.sceneDrag) {
			const dragged = st.getObject(this.sceneDrag.id);
			if (dragged && dragged.type === "polygon") {
				for (const sib of this.sceneDrag.sibs) {
					const live = st.getObject(sib.obj.id);
					if (!live || live.type !== "polygon") continue;
					const next = polygonDifference(sib.snap, dragged.points);
					live.points = next === sib.snap ? deepClone(sib.snap) : next;
				}
			}
		}
		this.renderer.render();
	}

	/** 按快照把对象平移 (dx,dy)：polygon/path 移顶点、line 移两端点、点状对象移落点 */
	private applyDelta(o: MapObject, snap: MapObject, dx: number, dy: number): void {
		if ((o.type === "polygon" || o.type === "path") && (snap.type === "polygon" || snap.type === "path")) {
			o.points = snap.points.map((p) => ({ x: p.x + dx, y: p.y + dy }));
			return;
		}
		if (o.type === "line" && snap.type === "line") {
			o.x1 = snap.x1 + dx;
			o.y1 = snap.y1 + dy;
			o.x2 = snap.x2 + dx;
			o.y2 = snap.y2 + dy;
			return;
		}
		// 点状对象（text/city/mountain/wave/compass/legend）：`in` 收窄到带 x/y 的成员
		if ("x" in o && "x" in snap) {
			o.x = snap.x + dx;
			o.y = snap.y + dy;
		}
	}

	/* ---------- 画笔 / 区域 / 河流工具 ---------- */

	/**
	 * v0.4.26+ 橡皮擦单点擦除（penDown/penMove 共用）：面状对象（polygon 区域／closed path 自由区域）
	 * ＝只咬掉橡皮碰过的部分（12px 圆形图章多边形差、与命中容差同口径；用户拍板「不要把整个区域擦没」）；
	 * 其余对象（开放线条/文字/城市/山脉/装饰）无「局部擦除」语义＝整对象删除。
	 * 被整块删除的场景标记图形（polygon/text 的 scene）额外记快照＋原下标——笔画结束走 onEraseScenes
	 * 确认连删《场景.md》条目，取消/失败时按原 z 序恢复（用户拍板「擦掉场景色块后重开不要重建」）。
	 */
	private eraseAt(world: MapPoint): void {
		const st = this.st;
		const sp = worldToScreen(st, world.x, world.y);
		const hit = this.renderer.hitTest(sp.x, sp.y, 12);
		if (!hit) return;
		if (hit.type === "polygon" || (hit.type === "path" && hit.closed)) {
			this.biteErase(hit, world);
			return;
		}
		if (hit.type === "text" && hit.scene) {
			this.erasedSceneObjs.push({ obj: deepClone(hit), index: st.doc.objects.indexOf(hit) });
		}
		st.removeObject(hit.id);
		this.renderer.render();
	}

	/**
	 * v0.4.26+ 橡皮擦局部咬除（用户拍板「只去掉橡皮碰过的内容」）：以擦除点为心、12px 屏幕半径（÷zoom，
	 * 与 hitTest 容差同口径）的圆形图章对面状对象做 polygonDifference——图章全盖／顶点不足＝整块删除
	 * （eraseWhole：场景标记走确认连删链路）；原引用返回＝本点没咬动（相离/图章全在环内＝挖洞/完全横断
	 * ＝GH 多分量保护）＝跳过继续；新数组＝咬除结果写回 points（同 id 同场景标记，几何变化照常经
	 * scheduleSave→planSceneWriteBacks 写回《场景.md》，重开不重建）。
	 */
	private biteErase(obj: MapPolygonObj | MapPathObj, world: MapPoint): void {
		const st = this.st;
		const next = eraseStampClip(obj.points, world.x, world.y, 12 / Math.max(st.zoom, 1e-6));
		if (next === null) {
			this.eraseWhole(obj);
			return;
		}
		if (next === obj.points) return; // 本点没咬动
		obj.points = next;
		this.renderer.render();
	}

	/** v0.4.26+ 橡皮擦整块删除：场景标记多边形记快照＋原下标（笔画结束 onEraseScenes 确认连删《场景.md》条目；取消按原 z 序恢复） */
	private eraseWhole(obj: MapPolygonObj | MapPathObj): void {
		const st = this.st;
		if (obj.type === "polygon" && obj.scene) {
			this.erasedSceneObjs.push({ obj: deepClone(obj), index: st.doc.objects.indexOf(obj) });
		}
		st.removeObject(obj.id);
		this.renderer.render();
	}

	/**
	 * v0.4.26+ 橡皮擦笔画收尾：本笔擦过场景标记图形 → 回调视图确认＋连删《场景.md》条目（一笔只问一次、不打断擦除手势）；
	 * 确认且删除成功＝结束（重开不重建）；取消/删除失败＝被擦场景图形按原下标（升序插入）恢复——地图与条目一致、同样不重建。
	 * 恢复不另压撤销档：整笔（擦除＋恢复）归 penDown 那一档，Ctrl+Z＝整笔回退到笔画前。
	 */
	private async finishEraseScenes(): Promise<void> {
		const st = this.st;
		const erased = this.erasedSceneObjs;
		this.erasedSceneObjs = [];
		if (!erased.length || !this.onEraseScenes) return;
		const ids: string[] = [];
		for (const e of erased) {
			if (e.obj.scene && !ids.includes(e.obj.scene)) ids.push(e.obj.scene);
		}
		const deleted = await this.onEraseScenes(ids);
		if (deleted) return;
		for (const e of [...erased].sort((a, b) => a.index - b.index)) st.insertObject(e.index, e.obj);
		this.renderer.render();
	}

	private penDown(world: MapPoint, closed = false, river = false): void {
		const st = this.st;
		st.pushUndo();
		this.drawing = true;
		this.isEraser = st.tool === "eraser";

		if (this.isEraser) {
			// 橡皮擦：面状对象局部咬除、其余整对象删除（eraseAt）
			this.eraseAt(world);
			return;
		}

		const obj: MapPathObj = {
			type: "path",
			id: "",
			layerId: "",
			points: [{ x: world.x, y: world.y }],
			closed,
			fill: closed ? (st.noFill ? "none" : st.fill) : "none",
			// v0.4.25+ 应要求：闭合区域无边界轮廓（纯色块；noFill 闭合＝只要轮廓线的除外）
			stroke: river ? RIVER_COLOR : closed && !st.noFill ? "none" : st.stroke,
			strokeWidth: river ? st.strokeWidth : closed ? st.strokeWidth : st.brushSize,
			hand: true, // 手绘线条：可被「曲线化所有线条」处理
		};

		// 闭合区域记录区域类型（图例按类型聚合）
		if (closed) {
			const t = regionType(st.regionTypeId);
			obj.region = t.id;
			obj.dash = t.dash;
		}

		st.addObject(obj); // id/layerId 缺省由 addObject 补齐
		this.currentPath = obj;
		this.lastPoint = { x: world.x, y: world.y };
	}

	private penMove(world: MapPoint): void {
		const st = this.st;
		if (this.isEraser) {
			this.eraseAt(world);
			return;
		}
		if (!this.currentPath || !this.lastPoint) return;

		// 抽稀：距离太近的点不记录
		if (dist(world.x, world.y, this.lastPoint.x, this.lastPoint.y) < 2 / st.zoom) return;
		this.currentPath.points.push({ x: world.x, y: world.y });
		this.lastPoint = { x: world.x, y: world.y };
		this.renderer.render();
	}

	private penUp(): void {
		const st = this.st;
		const p = this.currentPath;
		if (this.isEraser || !p) {
			this.currentPath = null;
			const wasEraser = this.isEraser;
			this.isEraser = false;
			// v0.4.26+ 橡皮擦笔画结束：本笔擦过场景标记图形→确认连删《场景.md》条目（取消/失败恢复图形）
			if (wasEraser) void this.finishEraseScenes();
			return;
		}
		const pts = p.points;
		if (pts.length < 2) {
			// 单个点也保留（画点）
			const q = pts[0];
			pts.push({ x: q.x + 0.1, y: q.y + 0.1 });
		}
		// 自由区域：松手自动闭合成环（渲染/导出才会填充）
		if (st.tool === "freeform") {
			p.closed = true;
		}
		// 曲线平滑：先简化抽掉抖动，再 Chaikin 圆滑，手绘线条不生硬。
		// v0.4.26+ 用户要求「手动绘制的多边形不需要曲线化」：**闭合的多边形/区域只 simplify 抽抖动、不 Chaikin 圆滑**
		//（画成什么样就是什么样；simplify 容差 1.2px＝去手抖不改形状）；只有开放手绘线条（画笔笔画）仍圆滑
		if (pts.length >= 3) {
			const sm = simplifyPolyline(pts, 1.2);
			if (sm.length >= 3) {
				p.points = sm;
				if (!p.closed) {
					p.points = chaikinOpen(sm, 2);
					p.smoothed = true;
				}
			}
		}
		// 河流：平滑后加自然蜿蜒（S 形弯道），太顺直的线变得曲折
		if (st.tool === "river") {
			p.points = riverizePath(p.points);
		} else if (st.zigzag) {
			// v0.4.26+ 曲折绘制开关（用户要求「曲线化所有线条改成可选状态……像绘制河流一样，增加线和多边形的曲折状态」）：
			// 开＝画笔笔画（已平滑）/自由区域收尾时像河流一样加自然蜿蜒；关＝画成什么样就是什么样。
			// 只对之后绘制的生效；短路径（<60px/<3 点）riverizePath 内部自跳过、安全
			p.points = riverizePath(p.points);
		}
		// v0.4.26+ 闭合区域的「轮廓曲折化 regionizePath」已移除（用户要求手绘多边形不变形：
		// 旧逻辑重采样＋±6.5px 蜿蜒＝画好的形状被改得面目全非；函数保留在 map_utils 备用）
		// 「国家」类型区域：画完即转正为正式国家（自动国名 + 国家配色 + 国名标注）
		if (p.region === "country") {
			this.gen.promoteRegionToCountry(p);
		}
		// v0.4.25+ 自由区域闭合＝新场景（用户拍板＝全部转场景；国家类型已被 promoteRegionToCountry 就地转 polygon）
		if (p.closed && this.onRegionClosed) this.onRegionClosed(p);
		this.currentPath = null;
		this.isEraser = false;
	}

	/* ---------- 山脉工具（单击单峰 / 拖动画山脉） ---------- */

	private mountainDown(world: MapPoint): void {
		this.st.pushUndo();
		this.drawing = true;
		this.mtnStart = { x: world.x, y: world.y };
		this.mtnLast = { x: world.x, y: world.y };
		this.mtnCount = 0;
	}

	private mountainMove(world: MapPoint): void {
		if (!this.mtnLast) return;
		const base = this.st.mountainSize;
		const spacing = Math.max(18, base * 2.2);
		if (dist(world.x, world.y, this.mtnLast.x, this.mtnLast.y) < spacing) return;
		// 沿路径散布山峰：位置微偏 + 大小变化，接近自动生成山脉的手感
		const jx = (Math.random() - 0.5) * spacing * 0.4;
		const jy = (Math.random() - 0.5) * spacing * 0.4;
		this.st.addObject({
			type: "mountain",
			layerId: "",
			id: "",
			x: world.x + jx,
			y: world.y + jy,
			size: base * (0.7 + Math.random() * 0.6),
			stroke: "#5a4a35",
		});
		this.mtnCount++;
		this.mtnLast = { x: world.x, y: world.y };
		this.renderer.render();
	}

	private mountainUp(): void {
		// 没有拖动过 → 视为单击，落一座峰
		if (this.mtnCount === 0 && this.mtnStart) {
			const base = this.st.mountainSize;
			this.st.addObject({
				type: "mountain",
				layerId: "",
				id: "",
				x: this.mtnStart.x,
				y: this.mtnStart.y,
				size: base * (0.85 + Math.random() * 0.3),
				stroke: "#5a4a35",
			});
		}
		this.mtnStart = null;
		this.mtnLast = null;
		this.mtnCount = 0;
	}

	/* ---------- 直线工具 ---------- */

	private lineDown(world: MapPoint): void {
		const st = this.st;
		st.pushUndo();
		this.drawing = true;
		const obj: MapLineObj = {
			type: "line",
			id: "",
			layerId: "",
			x1: world.x,
			y1: world.y,
			x2: world.x,
			y2: world.y,
			stroke: st.stroke,
			strokeWidth: st.strokeWidth,
		};
		st.addObject(obj);
		this.currentLine = obj;
	}

	private lineMove(world: MapPoint): void {
		if (!this.currentLine) return;
		this.currentLine.x2 = world.x;
		this.currentLine.y2 = world.y;
		this.renderer.render();
	}

	private lineUp(): void {
		this.currentLine = null;
	}

	/* ---------- 多边形工具（国家边界） ---------- */

	private polygonDown(world: MapPoint): void {
		const st = this.st;
		if (!this.polygonPoints || !this.currentPoly) {
			// 开始新多边形（先记录撤销快照，再创建对象）
			st.pushUndo();
			this.polygonPoints = [{ x: world.x, y: world.y }];
			this.drawing = true;
			const obj: MapPolygonObj = {
				type: "polygon",
				id: "",
				layerId: "",
				points: [{ x: world.x, y: world.y }],
				fill: st.noFill ? "none" : st.fill,
				// v0.4.25+ 应要求：区域多边形无边界轮廓（纯色块＋配色区分；noFill＝只要轮廓线的除外）
				stroke: st.noFill ? st.stroke : "none",
				strokeWidth: st.strokeWidth,
				region: st.regionTypeId, // 区域类型（图例聚合 / 属性面板改类型）
				dash: regionType(st.regionTypeId).dash,
			};
			st.addObject(obj);
			this.currentPoly = obj;
		} else {
			// 检查是否点击起点闭合（v0.4.26+ 双击/回车收尾也走 closePolygon＝最后一点自动向起点闭合）
			const first = this.polygonPoints[0];
			if (dist(world.x, world.y, first.x, first.y) < 12 / st.zoom && this.polygonPoints.length > 2) {
				this.closePolygon();
				return;
			}
			this.polygonPoints.push({ x: world.x, y: world.y });
			this.currentPoly.points.push({ x: world.x, y: world.y });
		}
		this.renderer.render();
	}

	/** v0.4.26+ 多边形闭合（点起点/双击收尾/回车收尾共用；用户要求「最后一个点自动向起点闭合」）：
	 *  国家类型转正→新区域场景化钩子→工具复位选择。
	 *  v0.4.26+ 用户要求「手动绘制的多边形不需要曲线化」：点击顶点**原样保留**——
	 *  旧「轮廓曲折化 regionizePath」（重采样＋±6.5px 蜿蜒）会把画好的形状改变形，已移除 */
	private closePolygon(): void {
		if (!this.currentPoly || !this.polygonPoints) return;
		// v0.4.26+ 曲折绘制开关：开＝多边形轮廓像河流一样加自然蜿蜒（只对之后绘制的生效；
		// 关＝点击顶点原样保留〔与「手动绘制的多边形不需要曲线化」口径一致〕。
		// riverizePath 首尾端点固定＋幅度两端淡出＝闭合缝处自然衔接；<3 点/短线内部自跳过）
		if (this.st.zigzag && this.currentPoly.points.length >= 3) {
			this.currentPoly.points = riverizePath(this.currentPoly.points);
		}
		// 「国家」类型区域：闭合即转正为正式国家（自动国名 + 国家配色 + 国名标注）
		if (this.currentPoly.region === "country") {
			this.gen.promoteRegionToCountry(this.currentPoly);
		}
		const closedPoly = this.currentPoly;
		this.polygonPoints = null;
		this.currentPoly = null;
		this.drawing = false;
		this.previewPoint = null;
		this.st.polyPreview = null; // v0.4.26+ 虚边框随闭合消失（用户要求「绘制完成后消失」）
		this.renderer.render();
		if (this.onRegionClosed) this.onRegionClosed(closedPoly); // v0.4.25+ 新绘制区域＝新场景（用户拍板＝全部转场景）
	}

	/** v0.4.26+ 是否正在绘制多边形（视图 Enter 键判断收尾用） */
	isPolygonDrawing(): boolean {
		return !!this.currentPoly && !!this.polygonPoints;
	}

	/** v0.4.26+ 收尾多边形绘制（回车/双击触发；用户要求「最后一个点自动向起点闭合」）：
	 *  以当前点集闭合＝最后一点自动连回起点；不足 3 点不成面＝按中止清理（与 Esc 取消同口径）。返回是否消费 */
	finishPolygon(): boolean {
		if (!this.currentPoly || !this.polygonPoints) return false;
		if (this.polygonPoints.length < 3) {
			this.cancelTransient(); // 不足 3 点：清理半截多边形
			return true;
		}
		this.closePolygon();
		return true;
	}

	private polygonMove(world: MapPoint): void {
		if (!this.currentPoly || !this.polygonPoints) return;
		// 预览线：从最后一个点到鼠标
		this.previewPoint = { x: world.x, y: world.y };
		// v0.4.26+ 虚边框预览改走 renderer.render 常态绘制（含「鼠标→起点」闭合边；此前=渲染后叠加、任意再渲染即丢）
		this.st.polyPreview = this.polygonPoints.concat([this.previewPoint]);
		this.renderer.render();
	}

	/* ---------- 文字工具 ---------- */

	private textDown(sx: number, sy: number, world: MapPoint): void {
		this.showTextInput(sx, sy, world.x, world.y, null);
	}

	/** 编辑已有文字：输入框居中覆盖在文字上，预填原内容 */
	private startTextEdit(obj: MapTextObj): void {
		const sp = worldToScreen(this.st, obj.x, obj.y);
		this.showTextInput(sp.x, sp.y, obj.x, obj.y, obj);
	}

	private showTextInput(sx: number, sy: number, wx: number, wy: number, existingObj: MapTextObj | null): void {
		const st = this.st;
		// 移除旧的输入框
		if (this.textInput) this.textInput.remove();

		const isEdit = !!existingObj;
		// 官方审查 prefer-create-el：createEl 自带承载元素 doc（prefer-active-doc 语义不变）
		const input = this.host.createEl("input", { type: "text", cls: "canvas-text-input" + (isEdit ? " editing is-centered" : "") });
		input.style.left = sx + "px";
		input.style.top = sy + "px";
		if (isEdit && existingObj) {
			// 编辑模式：居中于原文字位置（.is-centered），预填内容；v0.4.26+ 字号＝对象设置字号（屏幕恒定口径，
			// 不再×zoom——渲染侧文字已不随视图缩放，输入框与画布视觉一致）
			input.value = existingObj.text || "";
			input.setCssProps({ fontSize: Math.max(10, existingObj.fontSize || 16) + "px" });
			input.placeholder = "修改文字，回车确认…";
			st.editingId = existingObj.id; // 画布上隐藏原文字，避免重叠
		} else {
			input.setCssProps({ fontSize: st.fontSize + "px" });
			input.placeholder = "输入文字...";
		}
		this.host.appendChild(input);
		input.focus();
		if (isEdit) input.select();

		let done = false;
		const finish = (): void => {
			if (done) return;
			done = true;
			const text = input.value.trim();
			input.remove();
			this.textInput = null;
			st.editingId = null;

			if (isEdit && existingObj) {
				// 内容为空或与原文相同：保持原样，不污染撤销栈
				if (text && text !== existingObj.text) {
					st.pushUndo();
					const oldText = existingObj.text;
					existingObj.text = text;
					// v0.4.26+ 国名标注改名联动：旧文字＝某国国名 → 全国色块（含归属标注）country 字段同步改名
					//（否则改名后拖国名不带动国家、拖国家不带动新国名、删末块不清标注——三处按文字匹配全断链）
					if (st.doc.objects.some((o) => o.type === "polygon" && o.country === oldText)) {
						for (const o of st.doc.objects) {
							if (o.type === "polygon" && o.country === oldText) o.country = text;
						}
					}
					// v0.4.26+ 场景名文字改名联动：写poly.label → planSceneWriteBacks① 标题写回《场景.md》
					//（否则改名不落盘、且下次场景同步 existing.text=spec.name 又把文字冲回旧名）
					if (existingObj.scene) {
						const poly = st.doc.objects.find((o): o is MapPolygonObj => o.type === "polygon" && o.scene === existingObj.scene);
						if (poly) poly.label = text;
					}
				}
			} else if (text) {
				st.pushUndo();
				st.addObject({
					type: "text",
					id: "",
					layerId: "",
					x: wx,
					y: wy,
					text,
					fontSize: st.fontSize,
					fill: st.stroke,
					halo: true,
					align: "center",
				});
			}
			this.renderer.render();
		};

		const cancel = (): void => {
			if (done) return;
			done = true;
			input.remove();
			this.textInput = null;
			st.editingId = null;
			this.renderer.render();
		};

		input.addEventListener("keydown", (e) => {
			if (e.key === "Enter") finish();
			if (e.key === "Escape") cancel();
		});
		input.addEventListener("blur", finish);
		this.textInput = input;
		this.renderer.render();
	}

	/* ---------- 城市标记工具 ---------- */

	private cityDown(world: MapPoint): void {
		const sp = worldToScreen(this.st, world.x, world.y);
		this.showCityDialog(sp.x, sp.y, world.x, world.y, null);
	}

	/** 编辑已有城市名：输入框出现在城市名位置 */
	private startCityEdit(obj: MapCityObj): void {
		const r = obj.radius || 5;
		const sp = worldToScreen(this.st, obj.x, obj.y + r + 4);
		this.showCityDialog(sp.x, sp.y, obj.x, obj.y, obj);
	}

	private showCityDialog(sx: number, sy: number, wx: number, wy: number, existingObj: MapCityObj | null): void {
		const st = this.st;
		if (this.textInput) this.textInput.remove();

		const isEdit = !!existingObj;
		const input = this.host.createEl("input", { type: "text", cls: "canvas-text-input is-city" + (isEdit ? " editing is-city-edit" : "") });
		input.style.left = sx + "px";
		input.style.top = sy - 30 + "px";
		if (isEdit && existingObj) {
			input.value = existingObj.name || "";
			input.placeholder = "修改城市名，回车确认…";
			st.editingId = existingObj.id; // 画布上隐藏城市名（保留标记圆点）
		} else {
			input.placeholder = "城市名称...";
		}
		this.host.appendChild(input);
		input.focus();
		if (isEdit) input.select();

		let done = false;
		const finish = (): void => {
			if (done) return;
			done = true;
			const name = input.value.trim();
			input.remove();
			this.textInput = null;
			st.editingId = null;

			if (isEdit && existingObj) {
				// 内容为空或与原名相同：保持原样，不污染撤销栈
				if (name && name !== existingObj.name) {
					st.pushUndo();
					existingObj.name = name;
				}
			} else {
				st.pushUndo();
				st.addObject({
					type: "city",
					id: "",
					layerId: "",
					x: wx,
					y: wy,
					name: name || "无名城",
					// v0.4.26+ 城市文字/图标绑「文字大小」属性（用户要求）：字号取当前属性值、半径按字号联动
					radius: cityRadiusFor(st.fontSize),
					fill: "#f5edd8",
					stroke: "#2d2418",
					fontSize: st.fontSize,
				});
			}
			this.renderer.render();
		};

		const cancel = (): void => {
			if (done) return;
			done = true;
			input.remove();
			this.textInput = null;
			st.editingId = null;
			this.renderer.render();
		};

		input.addEventListener("keydown", (e) => {
			if (e.key === "Enter") finish();
			if (e.key === "Escape") cancel();
		});
		input.addEventListener("blur", finish);
		this.textInput = input;
		this.renderer.render();
	}

	/* ---------- 装饰工具（罗盘 / 图例） ---------- */

	private decorDown(kind: "compass" | "legend", world: MapPoint): void {
		const st = this.st;
		st.pushUndo();
		if (kind === "compass") {
			st.addObject({
				type: "compass",
				id: "",
				layerId: "",
				x: world.x,
				y: world.y,
				size: 90,
			});
		} else {
			// 图例以点击点为左上角
			st.addObject({
				type: "legend",
				id: "",
				layerId: "",
				x: world.x,
				y: world.y,
			});
		}
		this.renderer.render();
	}

	/* ---------- 光标样式 ---------- */

	private updateCursor(sx: number, sy: number): void {
		const st = this.st;
		let cursor = "crosshair";
		switch (st.tool) {
			case "pan":
				cursor = "grab";
				break;
			case "select": {
				// v0.4.25+ 手柄悬停显示对应拉伸方向光标（与 boxHandleHit 同一命中口径）：
				// 上下边＝ns-resize、左右边＝ew-resize、角＝nwse/nesw-resize；不在手柄上才走对象 move/default
				const w = screenToWorld(st, sx, sy);
				const handle = this.boxHandleHit(w);
				if (handle) {
					cursor =
						handle.dirX === 0
							? "ns-resize"
							: handle.dirY === 0
								? "ew-resize"
								: handle.dirX === handle.dirY
									? "nwse-resize"
									: "nesw-resize";
				} else if (this.vertexHit(w)) {
					cursor = "crosshair"; // v0.4.26+ 关键点（顶点）悬停＝十字标（用户要求：不要手形；可拖拽改形状）
				} else {
					cursor = this.renderer.hitTest(sx, sy) ? "move" : "default";
				}
				break;
			}
			case "text":
			case "city":
				cursor = "text";
				break;
			case "eraser":
				cursor = "cell";
				break;
			case "compass":
			case "legend":
				cursor = "copy";
				break;
		}
		this.canvas.setCssProps({ "--aw-map-cursor": cursor });
	}
}
