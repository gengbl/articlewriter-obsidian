// v0.4.25+ 世界地图 · 多边形裁剪纯函数（无 DOM 依赖，node 单测可跑）。
// 目前唯一用户：场景区域碰撞变形——拖动场景多边形时，同父兄弟场景被「咬掉」重叠部分
// （polygonDifference＝Greiner–Hormann 多边形差；用户拍板：仅同父兄弟互碰、只变形邻居、松手后保留变形）。

import { distToSegment, pointInPolygon } from "./map_utils";
import type { MapPoint } from "./map_types";

/** 两线段的真交点（不含端点触碰/平行/共线＝null）；t/u＝交点在各自线段上的参数（0..1） */
function segCrossT(a: MapPoint, b: MapPoint, c: MapPoint, d: MapPoint): { t: number; u: number; p: MapPoint } | null {
	const rx = b.x - a.x;
	const ry = b.y - a.y;
	const sx = d.x - c.x;
	const sy = d.y - c.y;
	const denom = rx * sy - ry * sx;
	if (Math.abs(denom) < 1e-12) return null;
	const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / denom;
	const u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / denom;
	const EPS = 1e-9;
	if (t <= EPS || t >= 1 - EPS || u <= EPS || u >= 1 - EPS) return null; // 端点触碰/平行/共线＝退化，不作交点
	return { t, u, p: { x: a.x + t * rx, y: a.y + t * ry } };
}

/** 有向面积（>0＝逆时针）；GH 遍历依赖统一朝向，入口先规整 */
function signedArea(poly: MapPoint[]): number {
	let s = 0;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) s += (poly[j].x + poly[i].x) * (poly[j].y - poly[i].y);
	return s / 2;
}

/** 交点记录：subj 边 (sEdge,sT) 与 clip 边 (cEdge,cT) 的一次真穿越（同一几何事件一条记录） */
interface XItem {
	sEdge: number;
	sT: number;
	cEdge: number;
	cT: number;
	p: MapPoint;
	/** 沿 subj 正向走是否「进入 clip 内部」（true＝enter＝切 clip 的切换点；false＝exit＝继续 subj） */
	enter: boolean;
}

/**
 * Greiner–Hormann 多边形差：返回 `subj` 减去 `clip` 后的边界——重叠部分被「咬掉」、
 * 咬痕沿 clip 边缘走（场景拖动让位的变形曲线）。要求两多边形均为简单多边形（不自交）。
 *
 * 口径与退化（以下情形一律**原样返回 subj＝引用相同**，调用方据此跳过写回）：
 * - 无边界交点＝两区域相离、或一方完全包含另一方（含邻居被完全盖住、clip 完全在 subj 内＝带洞差）；
 * - 输出顶点 <3 或面积≈0（剪成细丝/空集）＝原样返回，防画布出现垃圾形状；
 * - **多分量保护**：clip 把 subj 完全横断成两块以上分离区域时（如十字贯穿），GH 单环只能表达
 *   其一——用 subj 顶点做内外自洽校验（clip 外顶点须落在结果环内或环边上），发现走丢分量即原样返回。
 *
 * 遍历（两多边形先规整为逆时针）：从任一 enter 交点出发切上 clip **反向**走，遇 exit 交点
 * （enter=false）切回 subj **正向**走、遇 enter 继续 clip，交替直至绕回起点——
 * subj 正向边段＝结果保留部分，clip 反向边段＝咬痕曲线。
 * enter/exit 用交点两侧 ε 探针的 pointInPolygon 实测（不依赖手性推导）。
 */
export function polygonDifference(subj: MapPoint[], clip: MapPoint[]): MapPoint[] {
	const n = subj.length;
	const m = clip.length;
	if (n < 3 || m < 3) return subj;
	const S = signedArea(subj) >= 0 ? subj : [...subj].reverse();
	const C = signedArea(clip) >= 0 ? clip : [...clip].reverse();

	// ① 收集交点（包围盒快速排斥＋真穿越判定＋ε 探针定 enter/exit；同边近重合去重）
	const xs: XItem[] = [];
	for (let i = 0; i < n; i++) {
		const a = S[i];
		const b = S[(i + 1) % n];
		for (let j = 0; j < m; j++) {
			const c = C[j];
			const d = C[(j + 1) % m];
			if (Math.max(a.x, b.x) < Math.min(c.x, d.x) || Math.min(a.x, b.x) > Math.max(c.x, d.x)) continue;
			if (Math.max(a.y, b.y) < Math.min(c.y, d.y) || Math.min(a.y, b.y) > Math.max(c.y, d.y)) continue;
			const hit = segCrossT(a, b, c, d);
			if (!hit) continue;
			if (xs.some((x) => x.sEdge === i && Math.abs(x.sT - hit.t) < 1e-7)) continue;
			const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
			const eps = Math.max(len * 1e-3, 1e-4);
			const dx = (b.x - a.x) / len;
			const dy = (b.y - a.y) / len;
			const enter = !pointInPolygon(hit.p.x - dx * eps, hit.p.y - dy * eps, C) && pointInPolygon(hit.p.x + dx * eps, hit.p.y + dy * eps, C);
			xs.push({ sEdge: i, sT: hit.t, cEdge: j, cT: hit.u, p: hit.p, enter });
		}
	}
	const start = xs.find((x) => x.enter);
	if (!xs.length || !start) return subj; // 相离或包含关系（带洞差）＝不处理

	// ② 遍历序：subj 按 (边序,参数) 正向排、clip 同排但反向走；索引表免每次线性找
	const byS = [...xs].sort((p, q) => p.sEdge - q.sEdge || p.sT - q.sT);
	const byC = [...xs].sort((p, q) => p.cEdge - q.cEdge || p.cT - q.cT);
	const iS = new Map<XItem, number>();
	const iC = new Map<XItem, number>();
	byS.forEach((x, i) => iS.set(x, i));
	byC.forEach((x, i) => iC.set(x, i));

	const out: MapPoint[] = [];
	/** 沿 poly 从边 e0 正向走到边 e1 的参数 t1 处：途中顶点＋终点收入 out（不含起点） */
	const collectForward = (poly: MapPoint[], e0: number, e1: number, t1: number): void => {
		let e = e0;
		for (let guard = 0; guard <= poly.length; guard++) {
			if (e === e1) {
				const from = poly[e1];
				const to = poly[(e1 + 1) % poly.length];
				out.push({ x: from.x + (to.x - from.x) * t1, y: from.y + (to.y - from.y) * t1 });
				return;
			}
			out.push(poly[(e + 1) % poly.length]);
			e = (e + 1) % poly.length;
		}
	};
	/** 沿 poly 从边 e0 反向走到边 e1 的参数 t1 处：途中顶点＋终点收入 out（不含起点） */
	const collectReverse = (poly: MapPoint[], e0: number, e1: number, t1: number): void => {
		let e = e0;
		for (let guard = 0; guard <= poly.length; guard++) {
			if (e === e1) {
				const from = poly[e1];
				const to = poly[(e1 + 1) % poly.length];
				out.push({ x: from.x + (to.x - from.x) * t1, y: from.y + (to.y - from.y) * t1 });
				return;
			}
			out.push(poly[e]); // 反向第一步＝当前边的起点顶点
			e = (e - 1 + poly.length) % poly.length;
		}
	};

	// 从 enter 交点出发：差集边界在 enter 交点处由 subj 正向切上 clip 反向（subj incoming 段＝保留边、
	// clip outgoing 段＝咬痕）；此后遇 exit 切回 subj 正向、遇 enter 继续 clip，交替直至绕回起点。
	let curr = start;
	let onClip = true; // start＝enter 交点：第一步就切上 clip 反向走
	let guard = xs.length * 2 + 8;
	while (guard-- > 0) {
		if (onClip) {
			const idx = iC.get(curr) ?? 0;
			const nxt = byC[(idx - 1 + byC.length) % byC.length];
			collectReverse(C, curr.cEdge, nxt.cEdge, nxt.cT);
			curr = nxt;
			onClip = curr.enter; // clip 反向遇 exit＝切回 subj；遇 enter（罕见嵌套）＝继续 clip
		} else {
			const idx = iS.get(curr) ?? 0;
			const nxt = byS[(idx + 1) % byS.length];
			collectForward(S, curr.sEdge, nxt.sEdge, nxt.sT);
			curr = nxt;
			if (curr === start) break; // 绕回起点＝一圈闭合
			onClip = curr.enter; // subj 正向遇 enter＝切 clip；遇 exit＝继续 subj
		}
	}
	if (guard < 0) return subj; // 游走未闭合（交点病态配置）＝不处理

	// ③ 多分量保护：subj 原始顶点与输出环的内外关系必须自洽——clip 外的保留顶点应落在环内
	// （或环边上），clip 内的被咬顶点应在环外。clip 把 subj 完全横断成多块时（十字贯穿）GH
	// 单环只能走回含起点的一块、其余分量走丢，顶点关系必然矛盾——兜底原样返回，绝不产出缺角形状。
	for (const v of S) {
		const insideC = pointInPolygon(v.x, v.y, C);
		let onRing = false;
		for (let k = 0; k < out.length && !onRing; k++) {
			const p = out[k];
			const q = out[(k + 1) % out.length];
			onRing = distToSegment(v.x, v.y, p.x, p.y, q.x, q.y) < 1e-7;
		}
		if (onRing) continue; // 顶点恰在环边（退化接触）＝不判定
		if (pointInPolygon(v.x, v.y, out) === insideC) return subj;
	}

	// ④ 收尾：去相邻重复点；退化输出（细丝/空/顶点不足）原样返回
	const dedup: MapPoint[] = [];
	for (const p of out) {
		const last = dedup[dedup.length - 1];
		if (!last || Math.abs(last.x - p.x) > 1e-9 || Math.abs(last.y - p.y) > 1e-9) dedup.push(p);
	}
	if (dedup.length >= 3 && Math.abs(signedArea(dedup)) > 1e-6) return dedup;
	return subj;
}