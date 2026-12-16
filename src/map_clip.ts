// v0.4.25+ 世界地图 · 多边形裁剪纯函数（无 DOM 依赖，node 单测可跑）。
// 用户：①场景区域碰撞变形——拖动场景多边形时，同父兄弟场景被「咬掉」重叠部分
// （polygonDifference＝Greiner–Hormann 多边形差；用户拍板：仅同父兄弟互碰、只变形邻居、松手后保留变形）；
// ②v0.4.26+ 橡皮擦局部咬除（eraseStampClip＝圆形图章差，用户拍板「不要把整个区域擦没，只去掉碰过的内容」）。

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
	/** 边 e 上参数 t 处的插值点 */
	const pointAt = (poly: MapPoint[], e: number, t: number): MapPoint => {
		const from = poly[e];
		const to = poly[(e + 1) % poly.length];
		return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
	};
	/** 沿 poly 从边 e0 参数 t0 处正向走到边 e1 参数 t1 处：途中顶点＋终点收入 out（不含起点）。
	 *  e0===e1 且 t1<t0＝绕圈一整圈（下一交点从列表尾部绕回头部，同边两交点咬除的常见形态）——
	 *  须走完全部边，不能当零长度捷径（捷径会丢保留边界、产出错误环被多分量保护拦下＝原样返回）。 */
	const collectForward = (poly: MapPoint[], e0: number, t0: number, e1: number, t1: number): void => {
		const n = poly.length;
		if (e0 === e1 && t1 < t0) {
			out.push(poly[(e0 + 1) % n]); // e0 的终点顶点＝绕圈第一步
			let e = (e0 + 1) % n;
			for (let guard = 0; guard <= n; guard++) {
				if (e === e1) break;
				out.push(poly[(e + 1) % n]);
				e = (e + 1) % n;
			}
			out.push(pointAt(poly, e1, t1));
			return;
		}
		let e = e0;
		for (let guard = 0; guard <= n; guard++) {
			if (e === e1) {
				out.push(pointAt(poly, e1, t1));
				return;
			}
			out.push(poly[(e + 1) % n]);
			e = (e + 1) % n;
		}
	};
	/** 沿 poly 从边 e0 参数 t0 处反向走到边 e1 参数 t1 处：途中顶点＋终点收入 out（不含起点）。
	 *  e0===e1 且 t1>t0＝反向绕圈一整圈（同 collectForward 的绕圈口径）。 */
	const collectReverse = (poly: MapPoint[], e0: number, t0: number, e1: number, t1: number): void => {
		const n = poly.length;
		if (e0 === e1 && t1 > t0) {
			out.push(poly[e0]); // 反向第一步＝当前边的起点顶点
			let e = (e0 - 1 + n) % n;
			for (let guard = 0; guard <= n; guard++) {
				if (e === e1) break;
				out.push(poly[e]);
				e = (e - 1 + n) % n;
			}
			out.push(pointAt(poly, e1, t1));
			return;
		}
		let e = e0;
		for (let guard = 0; guard <= n; guard++) {
			if (e === e1) {
				out.push(pointAt(poly, e1, t1));
				return;
			}
			out.push(poly[e]); // 反向第一步＝当前边的起点顶点
			e = (e - 1 + n) % n;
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
			collectReverse(C, curr.cEdge, curr.cT, nxt.cEdge, nxt.cT);
			curr = nxt;
			onClip = curr.enter; // clip 反向遇 exit＝切回 subj；遇 enter（罕见嵌套）＝继续 clip
		} else {
			const idx = iS.get(curr) ?? 0;
			const nxt = byS[(idx + 1) % byS.length];
			collectForward(S, curr.sEdge, curr.sT, nxt.sEdge, nxt.sT);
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

/**
 * v0.4.26+ 橡皮擦单点局部咬除（用户拍板「不要把整个区域擦没，只去掉橡皮碰过的内容」）：
 * 以 (cx,cy) 为心、r 为半径的圆形图章（segs 边形逼近）对面状目标环做 polygonDifference。
 * 返回三态：
 * - `null`      ＝图章完全盖住目标（或顶点 <3 退化）→ 调用方应整块删除；
 * - 原引用返回 ＝本点无变化（无交点／图章全在环内＝挖洞／完全横断＝多分量保护）→ 调用方跳过；
 * - 新数组     ＝咬除结果（≥3 顶点且面积非退化，可直接回写 points）。
 */
export function eraseStampClip(pts: MapPoint[], cx: number, cy: number, r: number, segs = 12): MapPoint[] | null {
	if (pts.length < 3 || r <= 0) return null;
	const stampAt = (phase: number): MapPoint[] => {
		const out: MapPoint[] = [];
		for (let i = 0; i < segs; i++) {
			const a = phase + (Math.PI * 2 * i) / segs;
			out.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
		}
		return out;
	};
	// 首试半步相位（顶点错开 0°/90°…整角度）：图章顶点恰好压在坐标轴对齐的边上时，
	// segCrossT 端点触碰＝退化丢弃→交点全丢、差集原样返回（GH 咬不动）
	const s1 = stampAt(Math.PI / segs);
	// 图章完全盖住目标＝差集因包含关系原样返回（带洞差语义）→ 交给调用方整块删除
	if (pts.every((p) => pointInPolygon(p.x, p.y, s1))) return null;
	let next = polygonDifference(pts, s1);
	if (next === pts) {
		// 无变化＝真没交（相离/图章全在环内）或顶点压边退化——换整相位再试一次兜底
		next = polygonDifference(pts, stampAt(0));
		if (next === pts) return pts;
	}
	return next;
}