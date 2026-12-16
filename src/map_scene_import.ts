// v0.4.25+ 世界地图 · 场景双向同步：纯函数（无 DOM/Obsidian 依赖，node 单测可跑）。
// 口径（用户拍板）：《场景.md》＝地图唯一存储（《世界地图.md》已废除；地图数据内嵌书级《场景.md》「## @世界地图」段）；
// - 场景＝手绘多边形区域：有 `- 地图边界：` 用边界、没有＝四边形（以中心点为心）；
// - 位置坐标：`- 地图位置：` 独立于场景面板 `- 位置：`（两套坐标系互不干扰）；
//   缺地图位置的场景＝自动布点（有场景面板坐标的按其包围盒缩放映射；其余挂父场景环排/网格）并写回 `- 地图位置：`；
// - 父场景无边界时＝全部子场景多边形的包围盒＋外扩（场景面板包含框同口径，层级自动成立）；
// - 着色复用场景面板口径：`- 颜色：` 优先 → `- 地形：` 查 SCENE_TERRAIN_COLORS 色板；
// - 全量写回（planSceneWriteBacks）：拖动/虚线框调整/碰撞变形/双击改名/改色/拖文字 → 落盘时按差异写回场景条目；
// - 删除同步：《场景.md》删了的场景，地图下次打开同步移除对象（syncScenes）。

import { sceneTerrainColor } from "./md_docs";
import { polygonCentroid } from "./map_utils";
import type { MapDoc, MapPoint, MapPolygonObj, MapTextObj } from "./map_types";

/** 场景输入（main.ts 把场景面板快照行映射成本结构；地图模块不依赖 scene_view 行类型） */
export interface MapSceneInput {
	sceneId: string;
	name: string; // 显示名（`## id` 或 `- 标题：`）
	title?: string; // v0.4.25+ 原始 `- 标题：`（写回 diff 用：显示名＝title||id；缺＝未设标题行）
	x?: number; // 场景面板画布坐标（仅作首次自动布点的相对参照）
	y?: number;
	parent?: string;
	terrain?: string;
	color?: string; // `- 颜色：#hex`（优先于地形）
	sourcePath?: string; // 来源《场景.md》路径（自动布点写回按文档合并用；main.ts 从快照行带入）
	mapX?: number; // `- 地图位置：`
	mapY?: number;
	mapBoundary?: MapPoint[]; // `- 地图边界：`（≥3 点才生效）
	mapW?: number; // `- 地图大小：`（无边界时默认四边形尺寸）
	mapH?: number;
	mapTextX?: number; // `- 地图文字：`（场景名文字位置；写回 diff 用）
	mapTextY?: number;
}

/** 无边界且无 `- 地图大小：` 时的默认四边形尺寸（世界地图坐标单位） */
export const SCENE_RECT_DEFAULT = { w: 80, h: 60 };
/** 父场景（无边界）区域矩形＝子场景包围盒的外扩量 */
export const SCENE_REGION_PAD = 28;
/** 场景名文字（字号/颜色/光晕；与生成地图国名标注同风格小一号） */
export const SCENE_TEXT_FONT_SIZE = 14;
export const SCENE_TEXT_COLOR = "#3d3226";
/** 场景区域描边（与生成地图区域规范色一致） */
export const SCENE_STROKE = "none"; // v0.4.25+ 应要求：同步的场景与手绘区域同等待遇＝无边界轮廓（纯色块）
export const SCENE_STROKE_WIDTH = 1.5;
/** 自动布点的画布边距（缩放映射与网格都留白） */
const LAYOUT_MARGIN = 100;
/** 环排参数（子场景挂在已布点父场景周围：黄金角＋半径阶梯） */
const RING_BASE = 90;
const RING_STEP = 26;
const GOLDEN_ANGLE = 2.399963229728653;

/** 自动布点结果：sceneId → 地图坐标＋是否需要写回（＝原本没有 `- 地图位置：`） */
export type ScenePlacementMap = Map<string, { x: number; y: number; needWriteBack: boolean }>;

/** 单个场景的多边形规格（导入落对象用） */
export interface ScenePolySpec {
	sceneId: string;
	name: string;
	points: MapPoint[];
	fill: string;
	stroke: string;
	strokeWidth: number;
	/** v0.4.25+ 父场景 scene_id（缺省＝顶层）：落对象 `sceneParent` 供层级随动；v0.4.26+ 碰撞＝物理互碰、仅排除被拖对象的后代 */
	parent?: string;
}

/** 场景名文字规格（质心处标注） */
export interface SceneTextSpec {
	sceneId: string;
	name: string;
	x: number;
	y: number;
}

/**
 * v0.4.25+ 场景条目写回条目（地图 → 《场景.md》；自动布点与 flush 全量写回共用）。
 * main.ts 按 sourcePath 分组、`md_docs.updateSceneBlock` 落盘（undefined 字段＝不动）。
 */
export interface SceneFieldWrite {
	sceneId: string;
	sourcePath: string; // 来源《场景.md》路径（按文档合并，同文档一次落盘）
	title?: string; // 双击改名写回 `- 标题：`（undefined＝不动）
	mapX?: number; // `- 地图位置：x,y`（拖动/布点）
	mapY?: number;
	mapBoundary?: MapPoint[]; // `- 地图边界：…`（形状与文件态推得不一致＝写边界，含纯移动/派生父＝迁移为显式边界；undefined＝不动）
	mapTextX?: number; // `- 地图文字：x,y`（场景名文字被拖）
	mapTextY?: number;
	color?: string; // `- 颜色：#hex`（填充色被改；undefined＝不动）
}

export interface SceneImportBuild {
	polys: ScenePolySpec[];
	texts: SceneTextSpec[];
	placements: ScenePlacementMap;
	/** 需要写回 `- 地图位置：` 的条目（自动布点的场景；带来源路径供按文档合并落盘） */
	writes: SceneFieldWrite[];
	/** 因 scene_id 含分段符「；」被拒收的场景（对象行格式冲突，防写坏文档） */
	skipped: string[];
}

/** 矩形四点（中心＋宽高；顺时针闭合序） */
function rectPoints(cx: number, cy: number, w: number, h: number): MapPoint[] {
	return [
		{ x: cx - w / 2, y: cy - h / 2 },
		{ x: cx + w / 2, y: cy - h / 2 },
		{ x: cx + w / 2, y: cy + h / 2 },
		{ x: cx - w / 2, y: cy + h / 2 },
	];
}

function bboxOf(points: MapPoint[]): { minX: number; minY: number; maxX: number; maxY: number } {
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const p of points) {
		if (p.x < minX) minX = p.x;
		if (p.y < minY) minY = p.y;
		if (p.x > maxX) maxX = p.x;
		if (p.y > maxY) maxY = p.y;
	}
	return { minX, minY, maxX, maxY };
}

/** 场景区域填充色＝场景面板同口径（`- 颜色：` 优先 → `- 地形：` 色板）；都无＝默认浅土黄 */
export function sceneFillFor(scene: MapSceneInput): string {
	return sceneTerrainColor({ terrain: scene.terrain, color: scene.color }) ?? "#b8a888";
}

/**
 * 自动布点（缺 `- 地图位置：` 的场景给出初始地图坐标）：
 * ① 有 `- 地图位置：`＝原样（needWriteBack=false）；
 * ② 只有场景面板 `- 位置：`＝按其全体包围盒线性缩放映射进画布（留边 LAYOUT_MARGIN；单轴退化＝居中）——
 *    保留用户在场景面板摆过的相对格局，作为地图上的初始参照（写回后两面板互不干扰）；
 * ③ 其余：父场景已布点＝绕父环排（黄金角＋半径阶梯）；无父可挂＝画布内网格。
 */
export function autoLayoutSceneMaps(rows: MapSceneInput[], canvasW: number, canvasH: number): ScenePlacementMap {
	const out: ScenePlacementMap = new Map();
	const W = Math.max(canvasW, 1);
	const H = Math.max(canvasH, 1);
	const M = Math.min(LAYOUT_MARGIN, W * 0.1, H * 0.1);

	// ① 已有地图位置
	for (const r of rows) {
		if (Number.isFinite(r.mapX) && Number.isFinite(r.mapY) && r.mapX != null && r.mapY != null) {
			out.set(r.sceneId, { x: r.mapX, y: r.mapY, needWriteBack: false });
		}
	}

	// ② 场景面板坐标缩放映射
	const panelRows = rows.filter((r) => !out.has(r.sceneId) && Number.isFinite(r.x) && Number.isFinite(r.y) && r.x != null && r.y != null);
	if (panelRows.length) {
		const xs = panelRows.map((r) => r.x as number);
		const ys = panelRows.map((r) => r.y as number);
		const b = { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
		const sx = b.maxX > b.minX ? (W - 2 * M) / (b.maxX - b.minX) : 0;
		const sy = b.maxY > b.minY ? (H - 2 * M) / (b.maxY - b.minY) : 0;
		for (const r of panelRows) {
			const px = (r.x as number - b.minX) * (sx > 0 ? sx : 0.5) + (sx > 0 ? M : W / 2);
			const py = (r.y as number - b.minY) * (sy > 0 ? sy : 0.5) + (sy > 0 ? M : H / 2);
			out.set(r.sceneId, { x: px, y: py, needWriteBack: true });
		}
	}

	// ③ 其余：父场景已布点＝环排（多趟收敛：父链逐层挂上）；无父可挂＝网格
	const byId = new Map<string, MapSceneInput>();
	for (const r of rows) if (!byId.has(r.sceneId)) byId.set(r.sceneId, r);
	let pending = rows.filter((r) => !out.has(r.sceneId) && !r.sceneId.includes("；"));
	let guard = pending.length + 1;
	while (pending.length && guard-- > 0) {
		const before = pending.length;
		const stillPending: MapSceneInput[] = [];
		for (const r of pending) {
			const parent = r.parent ? byId.get(r.parent) : undefined;
			if (parent && parent.sceneId !== r.sceneId && out.has(parent.sceneId)) {
				// 绕父环排：同父兄弟按出现序分角度/半径阶梯
				const sibs = pending.filter((q) => q.parent === r.parent);
				const idx = Math.max(0, sibs.indexOf(r));
				const angle = GOLDEN_ANGLE * (idx + 1);
				const radius = RING_BASE + RING_STEP * idx;
				const pp = out.get(parent.sceneId);
				if (pp) out.set(r.sceneId, { x: pp.x + Math.cos(angle) * radius, y: pp.y + Math.sin(angle) * radius, needWriteBack: true });
				continue;
			}
			stillPending.push(r);
		}
		pending = stillPending;
		if (pending.length === before && pending.length) {
			// 无父可挂（或父链未收敛）＝网格兜底
			const n = pending.length;
			const cols = Math.max(1, Math.ceil(Math.sqrt(n)));
			const rowCount = Math.max(1, Math.ceil(n / cols));
			pending.forEach((r, i) => {
				const ci = i % cols;
				const ri = Math.floor(i / cols);
				const x = M + ((W - 2 * M) * (ci + 0.5)) / cols;
				const y = M + ((H - 2 * M) * (ri + 0.5)) / rowCount;
				out.set(r.sceneId, { x, y, needWriteBack: true });
			});
			pending = [];
		}
	}

	return out;
}

/**
 * 构建导入规格：多边形（边界优先/四边形兜底/父场景区域框）＋质心文字＋布点写回清单。
 * 父场景多边形先递归算子场景（文档序不保证父在前；环保护＝成环者按无子处理）。
 */
export function buildScenePolygons(rows: MapSceneInput[], canvasW: number, canvasH: number): SceneImportBuild {
	const placements = autoLayoutSceneMaps(rows, canvasW, canvasH);
	const byId = new Map<string, MapSceneInput>();
	for (const r of rows) if (!byId.has(r.sceneId)) byId.set(r.sceneId, r);
	const childrenOf = (id: string): MapSceneInput[] => rows.filter((r) => r.parent === id && r.sceneId !== id);

	const ptsCache = new Map<string, MapPoint[]>();
	const computing = new Set<string>();
	const pointsFor = (row: MapSceneInput): MapPoint[] | null => {
		const cached = ptsCache.get(row.sceneId);
		if (cached) return cached;
		if (computing.has(row.sceneId)) return null; // 成环保护
		computing.add(row.sceneId);
		let pts: MapPoint[] | null = null;
		if (row.mapBoundary && row.mapBoundary.length >= 3) {
			pts = row.mapBoundary;
		} else {
			const kidPts: MapPoint[] = [];
			for (const k of childrenOf(row.sceneId)) {
				const kp = pointsFor(k);
				if (kp) kidPts.push(...kp);
			}
			const pl = placements.get(row.sceneId);
			if (kidPts.length) {
				// 父场景区域＝子场景包围盒＋外扩（场景面板包含框同口径）
				const b = bboxOf(kidPts);
				pts = rectPoints((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, b.maxX - b.minX + 2 * SCENE_REGION_PAD, b.maxY - b.minY + 2 * SCENE_REGION_PAD);
			} else if (pl) {
				const w = row.mapW != null && row.mapH != null && row.mapW > 0 && row.mapH > 0 ? row.mapW : SCENE_RECT_DEFAULT.w;
				const h = row.mapW != null && row.mapH != null && row.mapW > 0 && row.mapH > 0 ? row.mapH : SCENE_RECT_DEFAULT.h;
				pts = rectPoints(pl.x, pl.y, w, h);
			}
		}
		computing.delete(row.sceneId);
		if (pts) ptsCache.set(row.sceneId, pts);
		return pts;
	};

	const polys: ScenePolySpec[] = [];
	const texts: SceneTextSpec[] = [];
	const skipped: string[] = [];
	for (const row of rows) {
		if (row.sceneId.includes("；")) {
			skipped.push(row.sceneId); // 对象行分段符冲突：拒收防写坏《世界地图.md》
			continue;
		}
		const pts = pointsFor(row);
		if (!pts || pts.length < 3) continue; // 无位置也无子场景参照＝布点缺失（不应发生，防御跳过）
		const c = polygonCentroid(pts);
		polys.push({ sceneId: row.sceneId, name: row.name, points: pts, fill: sceneFillFor(row), stroke: SCENE_STROKE, strokeWidth: SCENE_STROKE_WIDTH, parent: row.parent || undefined });
		texts.push({ sceneId: row.sceneId, name: row.name, x: c.x, y: c.y });
	}

	const writes: SceneFieldWrite[] = [];
	for (const row of rows) {
		const pl = placements.get(row.sceneId);
		if (!pl || !pl.needWriteBack) continue;
		if (!row.sourcePath) continue; // 无来源路径＝无法写回（防御；正常快照行都带）
		writes.push({ sceneId: row.sceneId, sourcePath: row.sourcePath, mapX: pl.x, mapY: pl.y });
	}

	return { polys, texts, placements, writes, skipped };
}

/** 两串顶点是否逐点一致（容差 0.005＝写回 diff 口径）。v0.4.25+ 取代旧「平移不变比较」：
 *  显式边界是绝对坐标，纯移动也须写回（否则重载按旧边界弹回） */
function samePoints(a: MapPoint[], b: MapPoint[]): boolean {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) {
		if (Math.abs(a[i].x - b[i].x) > 0.005 || Math.abs(a[i].y - b[i].y) > 0.005) return false;
	}
	return true;
}

/**
 * v0.4.25+ flush 写回规划（地图 → 《场景.md》条目）：逐场景对比「地图现状 vs 文件状态推得的应有形态」，
 * 只产出有差异的字段（main.ts 按来源文档合并 updateSceneBlock 落盘）。差异口径：
 * - 标题：多边形 label ≠ 文件显示名（title||id）＝双击改过名；
 * - 地图位置：多边形质心 ≠ 文件 mapX/mapY（拖过/随父动过；2 位小数容差）；
 * - 地图边界：多边形顶点 ≠ 按文件状态推得的形状（**逐点比较**——v0.4.25+ 用户拍板＝原场景与手绘区域同构：
 *   形变/纯移动/派生父场景一律写显式边界＝首次改动后条目获得 `- 地图边界：`、形状永久生效）；
 * - 地图文字：场景名文字对象位置 ≠ 文件 mapTextX/mapTextY（文字被独立拖过）；
 * - 颜色：填充色 ≠ 地形/颜色推得色＝属性面板改过色（`none` 无填充不写——无持久化字段）。
 * 地图上无对象的场景（未导入/已删）不写回。
 */
export function planSceneWriteBacks(doc: MapDoc, rows: MapSceneInput[]): SceneFieldWrite[] {
	const expected = buildScenePolygons(rows, doc.canvasWidth, doc.canvasHeight);
	const expByScene = new Map<string, ScenePolySpec>();
	for (const p of expected.polys) expByScene.set(p.sceneId, p);
	const polyByScene = new Map<string, MapPolygonObj>();
	const textByScene = new Map<string, MapTextObj>();
	for (const obj of doc.objects) {
		if (obj.type === "polygon" && obj.scene) polyByScene.set(obj.scene, obj);
		else if (obj.type === "text" && obj.scene) textByScene.set(obj.scene, obj);
	}
	const writes: SceneFieldWrite[] = [];
	for (const row of rows) {
		if (!row.sourcePath) continue;
		const poly = polyByScene.get(row.sceneId);
		if (!poly) continue;
		const w: SceneFieldWrite = { sceneId: row.sceneId, sourcePath: row.sourcePath };
		let dirty = false;
		// ① 标题（双击改名）
		const dispName = row.title && row.title.trim() ? row.title.trim() : row.sceneId;
		if (poly.label && poly.label !== dispName) {
			w.title = poly.label;
			dirty = true;
		}
		// ② 中心位置（拖动/随父随动）
		const c = polygonCentroid(poly.points);
		if (row.mapX == null || row.mapY == null || Math.abs(row.mapX - c.x) > 0.005 || Math.abs(row.mapY - c.y) > 0.005) {
			w.mapX = c.x;
			w.mapY = c.y;
			dirty = true;
		}
		// ③ 边界（v0.4.25+ 用户拍板：原场景与手绘区域同构——形状与文件态推得不一致就写显式边界：
		//    形变/纯移动/派生父场景一律写＝首次改动后条目获得 `- 地图边界：`，形状永久生效、
		//    不再被「父场景区域框随子重算」冲回；旧「平移不变比较/派生父豁免」废除——
		//    有显式边界的场景纯移动不写边界会按旧边界弹回原位＝潜在回跳 bug，一并修复）
		const exp = expByScene.get(row.sceneId);
		if (exp && !samePoints(exp.points, poly.points)) {
			w.mapBoundary = poly.points;
			dirty = true;
		}
		// ④ 文字位置（拖文字独立移动）
		const text = textByScene.get(row.sceneId);
		if (text && (row.mapTextX == null || row.mapTextY == null || Math.abs(row.mapTextX - text.x) > 0.005 || Math.abs(row.mapTextY - text.y) > 0.005)) {
			w.mapTextX = text.x;
			w.mapTextY = text.y;
			dirty = true;
		}
		// ⑤ 填充色（属性面板改色；无填充不写）
		if (poly.fill !== "none" && poly.fill !== sceneFillFor(row)) {
			w.color = poly.fill;
			dirty = true;
		}
		if (dirty) writes.push(w);
	}
	return writes;
}

/**
 * v0.4.25+ 场景层级 z 序：把场景多边形按「祖先在前、后代在后」重排（子场景画在父场景之上、命中优先）。
 * 背景：导入按《场景.md》行序落对象，父场景可能排在子场景之后 → 父场景填充盖住子场景（用户反馈）。
 * 算法：场景多边形按层级深度（sceneParent 上溯、只数地图上的场景、visited 防环）稳定升序，
 * 回填它们原来占用的槽位——非场景对象位置一律不动。返回是否发生重排（调用方据此决定要不要落盘）。
 * 渲染（drawScene 按数组序）与命中（hitTest 逆序＝上层优先）共用同一数组序，重排一处两效。
 */
export function orderScenePolygons(doc: MapDoc): boolean {
	const objs = doc.objects;
	const slots: number[] = [];
	const entries: { obj: MapPolygonObj; id: string }[] = [];
	for (let i = 0; i < objs.length; i++) {
		const o = objs[i];
		if (o.type === "polygon" && o.scene) {
			slots.push(i);
			entries.push({ obj: o, id: o.scene });
		}
	}
	if (entries.length < 2) return false;
	const byId = new Map<string, MapPolygonObj>();
	for (const e of entries) byId.set(e.id, e.obj);
	/** 深度＝沿 sceneParent 上溯、地图上存在的祖先链长度（自环/互环由 seen 截断） */
	const depth = (e: { obj: MapPolygonObj; id: string }): number => {
		let d = 0;
		const seen = new Set<string>([e.id]);
		let cur = e.obj.sceneParent ? byId.get(e.obj.sceneParent) : undefined;
		while (cur && cur.scene) {
			if (seen.has(cur.scene)) break;
			seen.add(cur.scene);
			d++;
			cur = cur.sceneParent ? byId.get(cur.sceneParent) : undefined;
		}
		return d;
	};
	const sorted = entries.slice().sort((a, b) => depth(a) - depth(b)); // sort 稳定＝同深度保持原有相对顺序
	let changed = false;
	for (let k = 0; k < slots.length; k++) {
		if (objs[slots[k]] !== sorted[k].obj) {
			objs[slots[k]] = sorted[k].obj;
			changed = true;
		}
	}
	return changed;
}