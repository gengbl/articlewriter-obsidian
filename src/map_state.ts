// v0.4.25+ 世界地图面板：编辑器状态机（移植自 fantasy-map-editor js/state.js＋app.js 的批量操作）。
// 职责＝文档数据（MapDoc：画布/图层/对象/生成参数）＋选择态＋视图变换＋撤销/重做＋动态范围。
// 无 DOM 依赖——node 单测可直接跑（map_state.test.ts）；渲染在 map_renderer、交互在 map_tools。

import { legendBoxSize, legendEntries } from "./map_legend";
import { uid } from "./map_utils";
import { emptyMapDoc, RIVER_COLOR, regionType } from "./map_types";
import type { MapDoc, MapLayer, MapObject, MapObjectInput, MapPoint, MapPolygonObj } from "./map_types";

/** 轴对齐包围盒（世界坐标） */
export interface MapBox {
	x0: number;
	y0: number;
	x1: number;
	y1: number;
}

/** 矩形（x/y/w/h）——getMapRect 的返回口径 */
export interface MapRect {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** 撤销快照＝{objects, layers} 的 JSON（画布尺寸/生成参数不进撤销栈，与原实现一致） */
interface UndoSnap {
	objects: MapObject[];
	layers: MapLayer[];
}

export class MapState {
	doc: MapDoc;

	// ---- 选择态（运行态，不落盘） ----
	/** v0.4.26+ 多选：选中对象 id 集合（有序＝选择顺序；框选/整组拖动/批量删除）。单选＝长度 1 */
	selectedIds: string[] = [];
	/** v0.4.26+ 框选进行中（世界坐标矩形；renderer.render 画虚线框；松开/取消置 null） */
	marqueeRect: { x0: number; y0: number; x1: number; y1: number } | null = null;
	/** v0.4.26+ 多边形绘制中的虚边框预览（世界坐标点列＝已落点＋鼠标橡皮筋；renderer.render 画**闭合**虚线框；
	 *  闭合/取消置 null——用户要求「绘制时显示虚边框、完成后消失」；运行态不落盘） */
	polyPreview: MapPoint[] | null = null;
	/** 正在编辑内容的对象 id（编辑时画布隐藏其原文字，输入框接管显示） */
	editingId: string | null = null;

	/** v0.4.26+ 单选语义辅助：恰选 1 个时返回该对象，否则 null（属性面板改类型/手柄拉伸/双击编辑只对单选生效） */
	singleSelected(): MapObject | null {
		if (this.selectedIds.length !== 1) return null;
		return this.getObject(this.selectedIds[0]) ?? null;
	}

	// ---- 视图变换（运行态，不落盘） ----
	zoom = 1;
	panX = 0;
	panY = 0;
	/** 空格键按住中（运行态；按住时空格+拖动＝平移画布，视图键盘事件维护） */
	spaceKey = false;

	// ---- 当前工具与属性（运行态，不落盘） ----
	tool = "select";
	// v0.4.26+ 默认填充＝中性「区域」土色（与默认区域类型/场景默认色一致；此前＝国家绿）
	fill = "#b8a888";
	stroke = "#3d3226";
	strokeWidth = 2;
	brushSize = 4;
	fontSize = 16;
	noFill = false;
	/** 区域类型预设 id（多边形/闭合区域绘制时的预设；v0.4.26+ 默认＝中性「区域」＝闭合转场景不转正成国家） */
	regionTypeId = "region";
	/** 山脉工具的基础尺寸 */
	mountainSize = 12;
	/** v0.4.26+ 曲折绘制开关（运行态不落盘；用户要求「曲线化所有线条改成可选状态……像绘制河流一样，增加线和多边形的曲折状态」）：
	 *  开＝之后绘制的线条/多边形（画笔笔画/自由区域/区域多边形）收尾时加河流式自然蜿蜒；默认关＝画成什么样就是什么样。
	 *  只影响之后绘制的对象、已绘制的不受影响；画笔的自动平滑不受此开关影响（平滑仍只对画笔线条） */
	zigzag = false;

	/** 当前激活图层 id（运行态；载入文档后落到边界层，找不到落首层） */
	activeLayerId: string;

	// ---- 撤销/重做 ----
	maxUndo = 50;
	private undoStack: string[] = [];
	private redoStack: string[] = [];

	private listeners: Array<() => void> = [];

	constructor(doc?: MapDoc) {
		this.doc = doc || emptyMapDoc();
		this.activeLayerId = this.pickDefaultActiveLayer();
	}

	private pickDefaultActiveLayer(): string {
		const border = this.doc.layers.find((l) => l.id === "layer_border");
		return (border || this.doc.layers[0])?.id || "";
	}

	/* ---------- 事件订阅 ---------- */
	onChange(fn: () => void): void {
		this.listeners.push(fn);
	}
	emit(): void {
		for (const fn of this.listeners) fn();
	}

	/* ---------- 文档载入/导出 ---------- */

	/** 载入文档（替换全部数据；撤销栈清空——载入即新起点） */
	loadDoc(doc: MapDoc): void {
		this.doc = doc;
		this.activeLayerId = this.pickDefaultActiveLayer();
		this.selectedIds = [];
		this.marqueeRect = null;
		this.polyPreview = null;
		this.editingId = null;
		this.undoStack = [];
		this.redoStack = [];
		this.emit();
	}

	/** 当前文档的只读快照口径＝doc 本体（落盘由 map_doc 负责） */
	toDoc(): MapDoc {
		return this.doc;
	}

	/* ---------- 图层操作 ---------- */
	getLayer(id: string): MapLayer | undefined {
		return this.doc.layers.find((l) => l.id === id);
	}
	activeLayer(): MapLayer {
		return this.getLayer(this.activeLayerId) || this.doc.layers[0];
	}
	addLayer(): void {
		this.pushUndo(); // 先快照再变更，撤销才能还原
		const layer: MapLayer = { id: uid("layer"), name: "图层 " + (this.doc.layers.length + 1), visible: true };
		this.doc.layers.push(layer);
		this.activeLayerId = layer.id;
		this.emit();
	}
	removeLayer(id: string): void {
		if (this.doc.layers.length <= 1) return;
		this.pushUndo();
		this.doc.objects = this.doc.objects.filter((o) => o.layerId !== id);
		this.doc.layers = this.doc.layers.filter((l) => l.id !== id);
		if (this.activeLayerId === id) this.activeLayerId = this.doc.layers[0].id;
		this.emit();
	}
	/**
	 * 重命名图层（默认图层与新建图层通用）。
	 * 空名 / 纯空白 / 与原名相同 / 与其它图层重名 → 不生效、不记撤销点（重名会让 md 的「名称→图层」映射歧义）；成功改名可撤销。
	 */
	renameLayer(id: string, name: string): boolean {
		const layer = this.getLayer(id);
		const nn = String(name == null ? "" : name).trim();
		if (!layer || !nn || nn === layer.name) return false;
		if (this.doc.layers.some((l) => l.id !== id && l.name === nn)) return false;
		this.pushUndo();
		layer.name = nn;
		this.emit();
		return true;
	}

	/* ---------- 对象操作 ---------- */
	addObject(obj: MapObjectInput): MapObject {
		// obj 已是 MapObjectInput 判别联合成员；补 id 后按 MapObject 入库（联合经赋值无法自动收窄，此处断言非冗余）
		const target = obj as MapObject;
		if (!target.id) target.id = uid();
		if (!target.layerId) target.layerId = this.activeLayerId;
		this.doc.objects.push(target);
		return target;
	}
	removeObject(id: string): void {
		this.doc.objects = this.doc.objects.filter((o) => o.id !== id);
		this.selectedIds = this.selectedIds.filter((x) => x !== id);
	}
	/** v0.4.26+ 按下标插入对象（橡皮擦「保留条目」取消路径把被擦场景图形按原 z 序位置放回；index 越界自动收敛到数组边界） */
	insertObject(index: number, obj: MapObject): void {
		const i = Math.max(0, Math.min(index, this.doc.objects.length));
		this.doc.objects.splice(i, 0, obj);
	}
	getObject(id: string): MapObject | undefined {
		return this.doc.objects.find((o) => o.id === id);
	}
	/** 当前可见图层的对象（按数组顺序＝绘制顺序） */
	visibleObjects(): MapObject[] {
		const visibleLayerIds = new Set(this.doc.layers.filter((l) => l.visible).map((l) => l.id));
		return this.doc.objects.filter((o) => visibleLayerIds.has(o.layerId));
	}

	/* ---------- 批量操作（原 app.js 面板按钮逻辑收编） ---------- */

	/**
	 * 海洋底色开关（原 prop-ocean 勾选逻辑）：勾上→场景无海洋时铺整幅海面；取消→移除全部海洋对象。均可撤销。
	 * 返回是否发生了变更。
	 */
	setOcean(on: boolean): boolean {
		const has = this.doc.objects.some((o) => o.type === "polygon" && o.ocean);
		if (on && !has) {
			this.pushUndo();
			const sea = regionType("sea");
			this.doc.objects.push({
				type: "polygon",
				id: uid(),
				layerId: "layer_terrain",
				points: [
					{ x: 0, y: 0 },
					{ x: this.doc.canvasWidth, y: 0 },
					{ x: this.doc.canvasWidth, y: this.doc.canvasHeight },
					{ x: 0, y: this.doc.canvasHeight },
				],
				fill: sea.fill,
				stroke: sea.fill, // 同色描边（避免边框线）
				strokeWidth: 1,
				ocean: true,
			});
			this.emit();
			return true;
		}
		if (!on && has) {
			this.pushUndo();
			this.doc.objects = this.doc.objects.filter((o) => !(o.type === "polygon" && o.ocean));
			this.emit();
			return true;
		}
		return false;
	}

	/* v0.4.26+ smoothAllPaths 批量曲线化已退役——用户要求「曲线化所有线条改成可选状态」＝侧栏按钮改为
	 * 「曲折绘制」开关（st.zigzag，只对之后绘制的线条/多边形生效、像河流一样加蜿蜒；见 map_tools penUp/closePolygon）。
	 * 批量平滑函数随按钮移除（死代码清理）；收笔平滑/曲折管线在 map_tools、不受影响。 */

	/* ---------- 动态地图范围 ---------- */

	/**
	 * 单个对象的包围盒（世界坐标，含描边余量）。
	 * 文字宽度按字符数估算（CJK≈1em、ASCII≈0.62em），不依赖 canvas 测量，vm/node 环境可独立运行。
	 */
	objBounds(o: MapObject): MapBox | null {
		if (o.type === "polygon" && o.ocean) return null; // 海洋底色跟随动态范围（由 getMapRect 特殊处理）
		// 描边余量＝半宽＋1px（原实现对全部对象取 o.strokeWidth||2；text/mountain 等无此字段的分支用不到 sw，故只在三类有线宽的对象上算）
		const sw = o.type === "polygon" || o.type === "path" || o.type === "line" ? (o.strokeWidth || 2) / 2 + 1 : 2;
		switch (o.type) {
			case "polygon":
			case "path": {
				if (!o.points || !o.points.length) return null;
				let x0 = Infinity;
				let y0 = Infinity;
				let x1 = -Infinity;
				let y1 = -Infinity;
				for (const p of o.points) {
					if (p.x < x0) x0 = p.x;
					if (p.y < y0) y0 = p.y;
					if (p.x > x1) x1 = p.x;
					if (p.y > y1) y1 = p.y;
				}
				return { x0: x0 - sw, y0: y0 - sw, x1: x1 + sw, y1: y1 + sw };
			}
			case "line":
				return {
					x0: Math.min(o.x1, o.x2) - sw,
					y0: Math.min(o.y1, o.y2) - sw,
					x1: Math.max(o.x1, o.x2) + sw,
					y1: Math.max(o.y1, o.y2) + sw,
				};
			case "text": {
				// v0.4.26+ 文字不随视图缩放（drawText 按 fontSize÷zoom 画）＝包围盒同除 zoom，命中/选择框与视觉一致
				const fs = (o.fontSize || 16) / this.zoom;
				let em = 0;
				for (const ch of String(o.text || "")) em += ch.charCodeAt(0) > 255 ? 1 : 0.62;
				const w = em * fs;
				return { x0: o.x - w / 2, y0: o.y - fs * 0.7, x1: o.x + w / 2, y1: o.y + fs * 0.7 };
			}
			case "city": {
				const r = o.radius || 5;
				// v0.4.26+ 城市名同文字口径除 zoom（图标半径 r 仍 world 单位、随地图缩放）
				const fs = (o.fontSize || 13) / this.zoom;
				let em = 0;
				for (const ch of String(o.name || "")) em += ch.charCodeAt(0) > 255 ? 1 : 0.62;
				const halfW = Math.max(r, (em * fs) / 2);
				// 城市名画在圆点下方（y + r + 4÷zoom，textBaseline: top——间距屏幕恒定，与 drawCity 同口径）
				return { x0: o.x - halfW, y0: o.y - r, x1: o.x + halfW, y1: o.y + r + 4 / this.zoom + fs };
			}
			case "mountain": {
				const s = o.size || 14;
				return { x0: o.x - s, y0: o.y - s * 0.7, x1: o.x + s, y1: o.y + s * 0.6 };
			}
			case "wave": {
				const s = o.size || 10;
				return { x0: o.x - s, y0: o.y - s * 0.5, x1: o.x + s, y1: o.y + s * 0.5 };
			}
			case "compass": {
				const R = (o.size || 90) * 1.3; // 含顶端 N 标记
				return { x0: o.x - R, y0: o.y - R * 1.25, x1: o.x + R, y1: o.y + R };
			}
			case "legend": {
				const box = legendBoxSize(legendEntries(this.doc.layers, this.doc.objects));
				return { x0: o.x, y0: o.y, x1: o.x + box.w, y1: o.y + box.h };
			}
			default:
				return null;
		}
	}

	/**
	 * 当前应绘制/导出的地图范围＝所有可见对象包围盒的并集＋边距。
	 * 空场景返回基础画布矩形 (0,0,canvasWidth,canvasHeight)。派生状态：不序列化，每次调用重算。
	 * 有海洋 → 范围至少覆盖基础画布（生成的地图永远有整幅海面），内容超出画布时范围继续扩张、海洋随之铺满。
	 */
	getMapRect(pad = 30): MapRect {
		const visLayers = new Set(this.doc.layers.filter((l) => l.visible).map((l) => l.id));
		let x0 = Infinity;
		let y0 = Infinity;
		let x1 = -Infinity;
		let y1 = -Infinity;
		let hasOcean = false;
		for (const o of this.doc.objects) {
			if (!visLayers.has(o.layerId)) continue;
			if (o.type === "polygon" && o.ocean) {
				hasOcean = true;
				continue; // 海洋不按存储点集算
			}
			const b = this.objBounds(o);
			if (!b) continue;
			if (b.x0 < x0) x0 = b.x0;
			if (b.y0 < y0) y0 = b.y0;
			if (b.x1 > x1) x1 = b.x1;
			if (b.y1 > y1) y1 = b.y1;
		}
		if (hasOcean) {
			x0 = Math.min(x0, 0);
			y0 = Math.min(y0, 0);
			x1 = Math.max(x1, this.doc.canvasWidth);
			y1 = Math.max(y1, this.doc.canvasHeight);
		}
		if (!isFinite(x0)) {
			return { x: 0, y: 0, w: this.doc.canvasWidth, h: this.doc.canvasHeight };
		}
		return {
			x: Math.floor(x0 - pad),
			y: Math.floor(y0 - pad),
			w: Math.ceil(x1 - x0 + pad * 2),
			h: Math.ceil(y1 - y0 + pad * 2),
		};
	}

	/* ---------- 撤销/重做 ---------- */
	/** 当前 {objects, layers} 快照（工具栏拖动前采集撤销点用；公开给交互层） */
	snapshot(): string {
		return JSON.stringify({ objects: this.doc.objects, layers: this.doc.layers });
	}
	pushUndo(snap?: string): void {
		this.undoStack.push(snap || this.snapshot());
		if (this.undoStack.length > this.maxUndo) this.undoStack.shift();
		this.redoStack = [];
		if (this.onUndoPush) this.onUndoPush();
	}

	/**
	 * 撤销点压入回调（v0.4.25+ 视图挂自动落盘）：插件内所有变更都遵循
	 * 「先 pushUndo 再变更」纪律（工具绘制/删除/图层操作/生成/批量平滑/区域改型……），
	 * 故这一处即全量变更的统一信号；undo/redo 本身不压栈，由调用方自行安排落盘。
	 */
	onUndoPush: (() => void) | null = null;
	undo(): void {
		if (this.undoStack.length === 0) return;
		this.redoStack.push(this.snapshot());
		const snap: UndoSnap = JSON.parse(this.undoStack.pop() as string) as UndoSnap;
		this.doc.objects = snap.objects;
		this.doc.layers = snap.layers;
		this.selectedIds = [];
		this.emit();
	}
	/** 还原到给定快照（不触碰撤销/重做栈），用于取消一次失败的拖动 */
	restore(snap: string | UndoSnap): void {
		const data: UndoSnap = typeof snap === "string" ? (JSON.parse(snap) as UndoSnap) : snap;
		this.doc.objects = data.objects;
		this.doc.layers = data.layers;
		this.selectedIds = [];
		this.emit();
	}
	redo(): void {
		if (this.redoStack.length === 0) return;
		this.undoStack.push(this.snapshot());
		const snap: UndoSnap = JSON.parse(this.redoStack.pop() as string) as UndoSnap;
		this.doc.objects = snap.objects;
		this.doc.layers = snap.layers;
		this.selectedIds = [];
		this.emit();
	}

	/* ---------- 清空 ---------- */
	clear(): void {
		this.pushUndo();
		this.doc.objects = [];
		this.selectedIds = [];
		this.emit();
	}
}

/** 视图坐标换算（屏幕↔世界；原 Renderer.screenToWorld/worldToScreen，无 DOM 依赖故收在状态侧） */
export function screenToWorld(st: MapState, sx: number, sy: number): MapPoint {
	return { x: (sx - st.panX) / st.zoom, y: (sy - st.panY) / st.zoom };
}
export function worldToScreen(st: MapState, wx: number, wy: number): MapPoint {
	return { x: wx * st.zoom + st.panX, y: wy * st.zoom + st.panY };
}

/** v0.4.25+ 场景口径（碰撞变形用）：带场景标记的多边形＋**手绘区域多边形同等待遇**（用户拍板）——
 *  有 region 标记且非国家/海洋的多边形＝「伪场景」（伪 id＝"#"+对象id，永不与真实场景 id 撞）；
 *  返回空串＝不参与场景碰撞（国家/海洋/岛屿/普通线条等） */
/** v0.4.26+ 用户要求「山脉河流永远在最上层绘制」：山脉＋河流（描边＝河色的开放路径）恒画在最上层——
 *  渲染（drawScene）/SVG 导出（buildMapSVG）/命中测试（hitTest 优先）三处共用本判定；
 *  组内相对顺序仍按文档序；图层显隐照常生效（只是不再被色块盖住） */
export function isTopDrawn(obj: MapObject): boolean {
	return obj.type === "mountain" || (obj.type === "path" && !obj.closed && obj.stroke === RIVER_COLOR);
}

/**
 * v0.4.26+ 绘制/命中分层（用户要求「文字显示到所有区域之上」）：
 * 0＝普通对象（区域/色块/城市/装饰…按文档序）→ 1＝山脉/河流（isTopDrawn，恒在区域之上）→
 * 2＝**文字（恒最顶层）**——国名/场景名/手写字全部盖过一切区域与地形符号（标签永远可读）。
 * drawScene / buildMapSVG 按 0→1→2 绘制、hitTest 按 2→1→0 命中（视觉层叠＝命中优先）；
 * 组内相对顺序仍按文档序、图层显隐照常生效。
 */
export function drawTier(obj: MapObject): number {
	if (obj.type === "text") return 2;
	return isTopDrawn(obj) ? 1 : 0;
}

export function sceneKeyOf(o: MapObject): string {
	if (o.type !== "polygon" || o.country || o.ocean) return "";
	if (o.scene) return o.scene;
	return o.region ? "#" + o.id : "";
}

/** v0.4.26+ 场景后代 id 传递闭包（sceneParent 链；visited 防脏数据成环死循环）：
 *  「层级随动组」（拖父场景＝全部后代刚性随动）与「裁剪名单排除后代」两处共用 */
export function sceneDescendantIds(objs: MapObject[], rootId: string): Set<string> {
	const desc = new Set<string>();
	const queue: string[] = [rootId];
	while (queue.length > 0) {
		const cur = queue.pop();
		if (cur === undefined) break;
		for (const o of objs) {
			if (o.type === "polygon" && o.scene && o.sceneParent === cur && !desc.has(o.scene)) {
				desc.add(o.scene);
				queue.push(o.scene);
			}
		}
	}
	return desc;
}

/** v0.4.26+ 区域类型分组（用户规则「碰撞计算前先看区域类型：国家区域参与国家区域的裁剪，其它区域类型参加其它区域类型的裁剪」）：
 *  国家组＝带 country 标记的色块（生成/转正国家与岛屿；promoteRegionToCountry 会把 region 清空只留 country）或区域类型仍为「country」；
 *  其它组＝其余一切（场景/伪场景/各类型区域多边形）。**跨组互不裁剪**（国家↔其它类型之间不咬）。 */
function clipGroupOf(o: MapPolygonObj): "country" | "other" {
	return o.country || o.region === "country" ? "country" : "other";
}

/** v0.4.26+ 场景碰撞的裁剪对象收集（selectDown 快照用；用户拍板＝物理碰撞、无视层级）：
 *  ① **按区域类型分组互裁（v0.4.26+ 用户规则）**＝只收与被拖对象**同组**的色块：国家组只与国家组互裁、
 *     其它区域类型（除国家外所有类型）彼此互裁；**跨组不咬**（拖场景不再咬国家色块——国家只随 redivideCountry 与国家互重划）；
 *  ② **场景＋伪场景（手绘区域）都参与（v0.4.26+ 恢复）**＝用户拍板「手绘区域和生成地图按钮生成的区域同样对待、是一种类型的对象」，
 *     故撤销此前「手绘区域完全退出裁剪」；伪场景键＝"#"+id（sceneKeyOf 同口径）；
 *  ③ 例外一＝被拖对象自身的**后代**（sceneParent 传递闭包，sceneDescendantIds）——后代随父场景刚性随动，互碰会破坏嵌套语义；
 *  ④ 例外二＝被拖场景的**祖先链**（v0.4.26+ 用户要求「子区域不要对父区域有裁剪行为」）——沿 sceneParent 上溯、visited 防脏数据成环；
 *  ⑤ 国家色块（country 标记）属国家组：仅当被拖对象也是国家组才入列（实际国家走 redivideCountry 整组移动＋边界重算、不经本函数——
 *     sceneKeyOf 对国家返回 ""）；海洋/普通无标记多边形永不入列（sceneKeyOf=""）。返回按下时待快照的多边形列表（排除被拖对象自身） */
export function sceneClipTargets(objs: MapObject[], dragId: string, dragObjId: string): MapPolygonObj[] {
	const desc = sceneDescendantIds(objs, dragId);
	// 祖先链（sceneParent 上溯；seen 防环）：拖子场景不裁父/祖父场景
	const anc = new Set<string>();
	const seen = new Set<string>();
	let cur: string | undefined = dragId;
	while (cur !== undefined && !seen.has(cur)) {
		seen.add(cur);
		let parent: string | undefined;
		for (const o of objs) {
			if (o.type === "polygon" && o.scene === cur) {
				parent = o.sceneParent;
				break;
			}
		}
		if (parent === undefined || seen.has(parent)) break;
		anc.add(parent);
		cur = parent;
	}
	// 被拖对象的类型组（v0.4.26+ 用户规则）：决定只收同组目标（查不到＝按其它组兜底）
	let dragGroup: "country" | "other" = "other";
	for (const o of objs) {
		if (o.type === "polygon" && o.id === dragObjId) {
			dragGroup = clipGroupOf(o);
			break;
		}
	}
	const out: MapPolygonObj[] = [];
	for (const o of objs) {
		if (o.type !== "polygon" || o.id === dragObjId) continue;
		// 跨组互不裁剪（v0.4.26+ 用户规则：国家只与国家互裁、其它类型只与其它类型互裁）
		if (clipGroupOf(o) !== dragGroup) continue;
		if (o.country) {
			out.push(o);
			continue;
		}
		// 场景/伪场景：键＝scene id 或 "#"+id（海洋/无标记普通多边形 sceneKeyOf=""＝排除）
		const k = sceneKeyOf(o);
		if (!k) continue;
		if (k !== dragId && !desc.has(k) && !anc.has(k)) out.push(o);
	}
	return out;
}

/** 场景中是否有可见且有填充的海洋底色（渲染背景铺法与 SVG 导出共用；图层缺失视为可见） */
export function hasOceanFill(st: MapState): boolean {
	return st.doc.objects.some((o) => {
		if (o.type !== "polygon" || !o.ocean || !o.fill || o.fill === "none") return false;
		const l = st.getLayer(o.layerId);
		return !l || l.visible;
	});
}