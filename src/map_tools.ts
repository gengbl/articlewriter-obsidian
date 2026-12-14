// v0.4.25+ 世界地图面板：绘图交互工具（移植自 fantasy-map-editor js/tools.js）。
// 13 种工具：选择/平移/画笔/橡皮/直线/多边形/自由区域/河流/山脉/文字/城市/罗盘/图例。
// 与源工程的差异（DOM 触点适配）：
// - canvas/host 容器由构造注入（host＝canvas 的 position:relative 父容器，内联输入框挂它上面）；
// - window 级 mousemove/mouseup 监听在构造注册、destroy() 注销（视图关闭时调用）；
// - 缩放指示器/选中变化走回调钩子（onZoomChange/onSelectionChange），不直接摸 DOM 查询；
// - 内联输入框用 host.doc.createElement（obsidianmd prefer-active-doc：承载元素的 doc）。

import { MapGen } from "./mapgen";
import { polygonDifference } from "./map_clip"; // v0.4.25+ 场景碰撞变形（GH 多边形差：邻居被拖拽场景咬出弹性让位）
import { chaikinOpen, chaikinSmooth, clamp, deepClone, dist, pointInPolygon, regionizePath, riverizePath, simplifyPolyline } from "./map_utils";
import { RIVER_COLOR, regionType } from "./map_types";
import type { MapCityObj, MapLineObj, MapObject, MapPathObj, MapPoint, MapPolygonObj, MapTextObj } from "./map_types";
import { screenToWorld, worldToScreen } from "./map_state";
import type { MapState } from "./map_state";
import type { MapRenderer } from "./map_renderer";

/** 国家整组移动的收集结果（名称＋随动对象快照＋旧位置多边形） */
interface CountryMove {
	name: string;
	items: MapObject[];
	oldPolys: MapPoint[][];
}

export class MapTools {
	private st: MapState;
	private renderer: MapRenderer;
	private gen: MapGen;
	private canvas: HTMLCanvasElement;
	private host: HTMLElement;

	/** 缩放变化回调（视图同步缩放指示器） */
	onZoomChange: ((pct: number) => void) | null = null;
	/** 选中变化回调（视图同步属性面板；null＝点了空白） */
	onSelectionChange: ((obj: MapObject | null) => void) | null = null;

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
	private snapshotObj: MapObject | null = null;
	private dragUndoSnap: string | null = null;
	private countryMove: CountryMove | null = null;
	/** v0.4.25+ 场景碰撞变形：被拖场景多边形 id＋同父兄弟的原始点集快照（每帧从快照重算变形，不增量累加） */
	private sceneDrag: { id: string; sibs: { obj: MapPolygonObj; snap: MapPoint[] }[] } | null = null;
	/** v0.4.25+ 场景层级随动：拖场景多边形时快照本场景文字＋全部后代场景的多边形与文字（sceneParent 传递闭包）成组移动；拖文字本身＝独立移动不建组 */
	private sceneGroup: { id: string; snap: MapObject }[] | null = null;
	/** v0.4.25+ 虚线边框调整：手柄方向（dirX/dirY ∈ {-1,0,1}、不同时为 0＝四角或四边中点）＋按下时框中心与全部顶点快照；每帧重算＝该侧一半顶点随动、对侧不动 */
	private boxDrag: { id: string; dirX: -1 | 0 | 1; dirY: -1 | 0 | 1; cx: number; cy: number; snap: MapPoint[] } | null = null;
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
		this.mtnStart = null;
		this.mtnLast = null;
		this.mtnCount = 0;
	}

	// ---- 事件处理（箭头属性＝this 绑定，监听器注销需同引用） ----

	private onContextMenu = (e: MouseEvent): void => {
		e.preventDefault();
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

		// 右键或中键或平移工具或空格按住 → 平移画布
		if (e.button === 1 || e.button === 2 || st.tool === "pan" || st.spaceKey) {
			this.panning = true;
			this.panStart = { x: e.clientX - st.panX, y: e.clientY - st.panY };
			this.canvas.setCssProps({ "--aw-map-cursor": "grabbing" });
			return;
		}

		if (e.button !== 0) return;

		switch (st.tool) {
			case "select":
				this.selectDown(world);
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

		if (!this.drawing) {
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
				this.countryMove = null;
				this.sceneGroup = null; // v0.4.25+ 场景层级随动收尾（位移已留在对象上；撤销由 dragUndoSnap 覆盖）
				this.sceneDrag = null; // v0.4.25+ 场景碰撞变形收尾（变形已留在对象点集；撤销由 dragUndoSnap 覆盖）
				this.boxDrag = null; // v0.4.25+ 虚线边框调整收尾（新顶点已留在对象点集；撤销由 dragUndoSnap 覆盖）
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
		if (this.st.tool !== "select") return;
		e.preventDefault();
		const pos = this.getPos(e);
		const obj = this.renderer.hitTest(pos.x, pos.y);
		if (!obj) return;
		if (obj.type === "text" || obj.type === "city") {
			this.st.selectedId = obj.id;
			if (obj.type === "text") this.startTextEdit(obj);
			else this.startCityEdit(obj);
			this.renderer.render();
		}
	};

	/** 快捷键 Enter：编辑当前选中的文字 / 城市名（返回是否消费了按键） */
	editSelected(): boolean {
		if (!this.st.selectedId) return false;
		const obj = this.st.getObject(this.st.selectedId);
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
	 * （海洋/海岸线自动生成形状无手柄、<3 点无面积）。返回命中手柄方向（dirX/dirY ∈ {-1,0,1}、不同时为 0）；未命中返回 null。
	 * 容差 7px（屏幕像素÷zoom，与手柄 4px 半宽留抓取余量）；框位置＝objBounds 外扩 6/zoom（与 drawSelection 画框同一口径）。
	 */
	private boxHandleHit(world: MapPoint): { dirX: -1 | 0 | 1; dirY: -1 | 0 | 1 } | null {
		const st = this.st;
		if (!st.selectedId) return null;
		const obj = st.getObject(st.selectedId);
		if (!obj || obj.type !== "polygon" || obj.ocean || obj.coast || obj.points.length < 3) return null;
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

	private selectDown(world: MapPoint): void {
		const st = this.st;

		// v0.4.25+ 虚线边框调整：选中多边形虚线框的四角/边中点手柄优先于对象命中（手柄画在选择框上）——
		// 命中＝拉伸该侧（该侧一半的顶点随鼠标动、对侧顶点不动）；不触发整组随动/碰撞变形
		const handle = this.boxHandleHit(world);
		if (handle && st.selectedId) {
			const poly = st.getObject(st.selectedId);
			if (poly && poly.type === "polygon") {
				const b = st.objBounds(poly);
				this.dragging = true;
				this.drawing = true; // 让 mousemove/mouseup 进入拖动分支
				this.dragStart = { x: world.x, y: world.y };
				this.dragMoved = false;
				this.snapshotObj = null; // 框调整不走整对象平移
				this.dragUndoSnap = st.snapshot();
				this.countryMove = null;
				this.sceneDrag = null;
				this.sceneGroup = null;
				this.boxDrag = b
					? { id: poly.id, dirX: handle.dirX, dirY: handle.dirY, cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2, snap: deepClone(poly.points) }
					: null;
				this.renderer.render();
				return;
			}
		}

		const sp = worldToScreen(st, world.x, world.y);
		let obj = this.renderer.hitTest(sp.x, sp.y);

		// 海岸线是自动生成的描边轮廓（画在国家色块之上、只测边线）：
		// 在国界附近点击会先命中共海岸线——若直接拖它，国家不动、海岸线还被拖歪。
		// 因此命中共海岸线时落到其下的国家，按整国拖动处理；其下无国家视为点空白。
		if (obj && obj.type === "polygon" && obj.coast) {
			let host: MapObject | null = null;
			for (let i = st.doc.objects.length - 1; i >= 0; i--) {
				const o = st.doc.objects[i];
				if (o.type === "polygon" && o.country && o.fill && o.fill !== "none" && pointInPolygon(world.x, world.y, o.points)) {
					host = o;
					break;
				}
			}
			obj = host;
		}

		if (obj) {
			st.selectedId = obj.id;
			this.dragging = true;
			this.drawing = true; // 让 mousemove/mouseup 进入拖动分支
			this.dragStart = { x: world.x, y: world.y };
			this.dragMoved = false;
			this.snapshotObj = deepClone(obj);
			// 记录拖动前的状态快照，拖动真正发生后用它做撤销点
			this.dragUndoSnap = st.snapshot();

			// 国家：准备整组移动（填充块 + 国名 + 主体在境内的手绘内容，见 collectCountryMove）
			this.countryMove = null;
			this.sceneDrag = null;
			this.sceneGroup = null;
			this.boxDrag = null;
			if (obj.type === "polygon" && obj.country) {
				this.countryMove = this.collectCountryMove(obj.country);
			} else if (obj.type === "text" && st.doc.objects.some((o) => o.type === "polygon" && o.country === obj.text)) {
				// 国名标注代表整个国家：拖动它应整国随动（只挪文字会让国家「不跟着动」）；
				// 双击改名走 onDblClick，不受影响
				this.countryMove = this.collectCountryMove(obj.text);
			}
			// v0.4.25+ 场景随动（用户拍板＝单向＋层级）：文字从属于场景区域——拖场景多边形时本场景文字
			// 与**全部后代场景**（多边形＋各自场景名文字，sceneParent 传递闭包）成组刚性随动；
			// 拖子场景不带动父场景（只向下收集、不向上）；拖文字本身＝独立移动、区域不动（不建组、不触发碰撞）
			if (obj.type === "polygon" && obj.scene) {
				const dragId = obj.scene;
				// 后代场景 id 传递闭包（visited 防脏数据成环死循环）
				const desc = new Set<string>();
				const queue: string[] = [dragId];
				while (queue.length > 0) {
					const cur = queue.pop();
					if (cur === undefined) break;
					for (const o of st.doc.objects) {
						if (o.type === "polygon" && o.scene && o.sceneParent === cur && !desc.has(o.scene)) {
							desc.add(o.scene);
							queue.push(o.scene);
						}
					}
				}
				// 组＝本场景文字＋后代场景的多边形与文字（按下时快照；selectMove 按同一 delta 平移）
				const group: { id: string; snap: MapObject }[] = [];
				for (const o of st.doc.objects) {
					if (o.type === "text" && o.scene && (o.scene === dragId || desc.has(o.scene))) group.push({ id: o.id, snap: deepClone(o) });
					else if (o.type === "polygon" && o.scene && desc.has(o.scene)) group.push({ id: o.id, snap: deepClone(o) });
				}
				if (group.length) this.sceneGroup = group;
				// v0.4.25+ 场景碰撞变形：快照**同父兄弟**的原始点集（selectMove 每帧重算变形）。
				// 兄弟口径＝sceneParent（缺省＝顶层空串）相同且场景不同：父子/跨分支可重叠不互碰；两个都无父＝顶层互碰。
				// clip＝被拖场景当前点集；后代场景随组刚性移动、不单独咬邻居（常规布局下后代⊂父区域，父的咬痕已覆盖）
				const parent = obj.sceneParent ?? "";
				const sibs: { obj: MapPolygonObj; snap: MapPoint[] }[] = [];
				for (const o of st.doc.objects) {
					if (o.type === "polygon" && o.scene && o.id !== obj.id && o.scene !== dragId && (o.sceneParent ?? "") === parent) sibs.push({ obj: o, snap: deepClone(o.points) });
				}
				if (sibs.length) this.sceneDrag = { id: obj.id, sibs };
			}
		} else {
			st.selectedId = null;
		}
		if (this.onSelectionChange) this.onSelectionChange(obj || null);
		this.renderer.render();
	}

	/**
	 * 收集随国家一起移动的对象：
	 * - 同国所有填充多边形（大陆块 + 岛屿）
	 * - 国名文字标注
	 * - 显式归属该国的对象（属性面板「归属国家」）
	 * - 触及该国领土的手绘内容：城市、山脉、文字标注、河流、手绘区域、
	 *   直线等（任一顶点/端点在境内即随动，跨边界对象整体跟随）
	 * 不随动：海洋/海岸线（自动生成）、罗盘/图例（地图装饰）、归属他国的对象。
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
			if (o.type === "polygon" && (o.ocean || o.coast)) continue; // 自动生成的底色/海岸轮廓
			if (o.type === "compass" || o.type === "legend") continue; // 地图装饰不随国家移动
			if (o.type === "polygon" && o.country) {
				// 显式归属某国：本国 → 随动；他国 → 不动
				if (o.country === name) moveIds.add(o.id);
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
		if (!this.dragging || !st.selectedId || !this.dragStart) return;
		const obj = st.getObject(st.selectedId);
		if (!obj) return;

		const dx = world.x - this.dragStart.x;
		const dy = world.y - this.dragStart.y;
		if (dx !== 0 || dy !== 0) {
			// 国家拖动首次真正移动时：把该国大陆块提到国家填充区最上层，
			// 避免拖动中/落下后在接触边界被邻国盖住（见 bringCountryToFront）
			if (!this.dragMoved && this.countryMove) this.bringCountryToFront(this.countryMove.name);
			this.dragMoved = true;
		}

		// v0.4.25+ 虚线边框调整：每帧从「顶点按下时快照＋当前位移」重算（不增量累加）——
		// **按轴分别分界**：边手柄＝单侧顶点沿该轴动（另轴不动）；角手柄＝相邻两边各自沿自己的轴拉伸
		// （角部顶点双轴动、仅上/下半区的顶点只动 y、仅左/右半区的顶点只动 x）——
		// 这样两个方向的包围盒极值顶点总在动，虚线框始终跟手（旧「象限 AND」分类拖角向内收时极值顶点不动、框不缩）；
		// 不触发整组随动/碰撞变形（提前返回）
		if (this.boxDrag) {
			const poly = st.getObject(this.boxDrag.id);
			if (poly && poly.type === "polygon") {
				const { dirX, dirY, cx, cy, snap } = this.boxDrag;
				const pts = poly.points;
				for (let i = 0; i < pts.length; i++) {
					const sp = snap[i];
					if (!sp) continue;
					const inX = dirX === 0 ? false : dirX === -1 ? sp.x <= cx : sp.x >= cx;
					const inY = dirY === 0 ? false : dirY === -1 ? sp.y <= cy : sp.y >= cy;
					pts[i] = { x: sp.x + (inX ? dx : 0), y: sp.y + (inY ? dy : 0) };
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
		} else if (this.snapshotObj) {
			// 移动对象所有点
			this.applyDelta(obj, this.snapshotObj, dx, dy);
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

	private penDown(world: MapPoint, closed = false, river = false): void {
		const st = this.st;
		st.pushUndo();
		this.drawing = true;
		this.isEraser = st.tool === "eraser";

		if (this.isEraser) {
			// 橡皮擦：直接删除命中的对象
			const sp = worldToScreen(st, world.x, world.y);
			const hit = this.renderer.hitTest(sp.x, sp.y, 12);
			if (hit) {
				st.removeObject(hit.id);
				this.renderer.render();
			}
			return;
		}

		const obj: MapPathObj = {
			type: "path",
			id: "",
			layerId: "",
			points: [{ x: world.x, y: world.y }],
			closed,
			fill: closed ? (st.noFill ? "none" : st.fill) : "none",
			stroke: river ? RIVER_COLOR : st.stroke,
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
			const sp = worldToScreen(st, world.x, world.y);
			const hit = this.renderer.hitTest(sp.x, sp.y, 12);
			if (hit) {
				st.removeObject(hit.id);
				this.renderer.render();
			}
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
			this.isEraser = false;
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
		// 曲线平滑：先简化抽掉抖动，再 Chaikin 圆滑，手绘线条不生硬
		if (pts.length >= 3) {
			let sm = simplifyPolyline(pts, 1.2);
			if (sm.length >= 3) {
				sm = p.closed ? chaikinSmooth(sm, 2) : chaikinOpen(sm, 2);
				p.points = sm;
				p.smoothed = true;
			}
		}
		// 河流：平滑后加自然蜿蜒（S 形弯道），太顺直的线变得曲折
		if (st.tool === "river") {
			p.points = riverizePath(p.points);
		}
		// 区域（自由区域）：轮廓曲折化，边界有自然蜿蜒
		if (p.closed && p.region) {
			p.points = regionizePath(p.points);
		}
		// 「国家」类型区域：画完即转正为正式国家（自动国名 + 国家配色 + 国名标注）
		if (p.region === "country") {
			this.gen.promoteRegionToCountry(p);
		}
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
				stroke: st.stroke,
				strokeWidth: st.strokeWidth,
				region: st.regionTypeId, // 区域类型（图例聚合 / 属性面板改类型）
				dash: regionType(st.regionTypeId).dash,
			};
			st.addObject(obj);
			this.currentPoly = obj;
		} else {
			// 检查是否点击起点闭合
			const first = this.polygonPoints[0];
			if (dist(world.x, world.y, first.x, first.y) < 12 / st.zoom && this.polygonPoints.length > 2) {
				// 区域轮廓曲折化：闭合后给边界加自然蜿蜒
				this.currentPoly.points = regionizePath(this.currentPoly.points);
				// 「国家」类型区域：闭合即转正为正式国家（自动国名 + 国家配色 + 国名标注）
				if (this.currentPoly.region === "country") {
					this.gen.promoteRegionToCountry(this.currentPoly);
				}
				// 闭合多边形
				this.polygonPoints = null;
				this.currentPoly = null;
				this.drawing = false;
				this.renderer.render();
				return;
			}
			this.polygonPoints.push({ x: world.x, y: world.y });
			this.currentPoly.points.push({ x: world.x, y: world.y });
		}
		this.renderer.render();
	}

	private polygonMove(world: MapPoint): void {
		if (!this.currentPoly || !this.polygonPoints) return;
		// 预览线：从最后一个点到鼠标
		this.previewPoint = { x: world.x, y: world.y };
		this.renderer.render();
		this.drawPreview();
	}

	/** 橡皮筋预览线（渲染之后叠加绘制，不触发全量重绘） */
	private drawPreview(): void {
		if (!this.previewPoint || !this.polygonPoints) return;
		const st = this.st;
		const ctx = this.renderer.ctx;
		ctx.save();
		ctx.translate(st.panX, st.panY);
		ctx.scale(st.zoom, st.zoom);
		ctx.beginPath();
		const pts = this.polygonPoints.concat([this.previewPoint]);
		ctx.moveTo(pts[0].x, pts[0].y);
		for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
		ctx.strokeStyle = "#c9a227";
		ctx.lineWidth = 1.5 / st.zoom;
		ctx.setLineDash([5 / st.zoom, 5 / st.zoom]);
		ctx.stroke();
		ctx.restore();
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
		const input = this.host.doc.createElement("input"); // 承载元素的 doc（prefer-active-doc）
		input.type = "text";
		input.className = "canvas-text-input" + (isEdit ? " editing is-centered" : "");
		input.style.left = sx + "px";
		input.style.top = sy + "px";
		if (isEdit && existingObj) {
			// 编辑模式：居中于原文字位置（.is-centered），预填内容，字号跟随对象并随缩放
			input.value = existingObj.text || "";
			input.setCssProps({ fontSize: Math.max(10, (existingObj.fontSize || 16) * st.zoom) + "px" });
			input.placeholder = "修改文字，回车确认…";
			st.editingId = existingObj.id; // 画布上隐藏原文字，避免重叠
		} else {
			input.setCssProps({ fontSize: st.fontSize * st.zoom + "px" });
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
					existingObj.text = text;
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
		const input = this.host.doc.createElement("input");
		input.type = "text";
		input.className = "canvas-text-input is-city" + (isEdit ? " editing is-city-edit" : "");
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
					radius: 5,
					fill: "#f5edd8",
					stroke: "#2d2418",
					fontSize: 13,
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
		let cursor = "crosshair";
		switch (this.st.tool) {
			case "pan":
				cursor = "grab";
				break;
			case "select":
				cursor = this.renderer.hitTest(sx, sy) ? "move" : "default";
				break;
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
