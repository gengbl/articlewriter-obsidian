// v0.4.25+ 世界地图面板：纯函数工具库（移植自 fantasy-map-editor js/utils.js）。
// 噪声/几何/折线处理全部无 DOM 依赖——node 单测可直接跑（map_utils.test.ts）。

/** 柏林噪声生成器（改进版 Perlin Noise；种子确定性——同种子同排列，生成地图可复现） */
export class PerlinNoise {
	seed: number;
	private p: number[];

	constructor(seed = Math.random()) {
		this.seed = seed;
		this.p = this.buildPermutation(seed);
	}

	/** 用种子生成确定性洗牌序列（Lehmer 随机源），并加倍避免索引越界 */
	private buildPermutation(seed: number): number[] {
		let s = Math.floor(seed * 2147483647) || 1;
		const rand = (): number => {
			s = (s * 16807) % 2147483647;
			return (s - 1) / 2147483646;
		};
		const perm: number[] = [];
		for (let i = 0; i < 256; i++) perm[i] = i;
		for (let i = 255; i > 0; i--) {
			const j = Math.floor(rand() * (i + 1));
			const tmp = perm[i];
			perm[i] = perm[j];
			perm[j] = tmp;
		}
		return perm.concat(perm);
	}

	private fade(t: number): number {
		return t * t * t * (t * (t * 6 - 15) + 10);
	}

	private lerp(a: number, b: number, t: number): number {
		return a + t * (b - a);
	}

	private grad(hash: number, x: number, y: number): number {
		const h = hash & 3;
		const u = h < 2 ? x : y;
		const v = h < 2 ? y : x;
		return (h & 1 ? -u : u) + (h & 2 ? -v : v);
	}

	/** 2D 噪声，返回 [-1, 1] */
	noise2d(x: number, y: number): number {
		const X = Math.floor(x) & 255;
		const Y = Math.floor(y) & 255;
		x -= Math.floor(x);
		y -= Math.floor(y);
		const u = this.fade(x);
		const v = this.fade(y);
		const p = this.p;
		const A = p[X] + Y;
		const B = p[X + 1] + Y;
		return this.lerp(
			this.lerp(this.grad(p[A], x, y), this.grad(p[B], x - 1, y), u),
			this.lerp(this.grad(p[A + 1], x, y - 1), this.grad(p[B + 1], x - 1, y - 1), u),
			v,
		);
	}

	/** 分形噪声（多层叠加），返回 [0, 1] */
	fbm(x: number, y: number, octaves = 4, lacunarity = 2, gain = 0.5): number {
		let amp = 1;
		let freq = 1;
		let sum = 0;
		let max = 0;
		for (let i = 0; i < octaves; i++) {
			sum += amp * this.noise2d(x * freq, y * freq);
			max += amp;
			amp *= gain;
			freq *= lacunarity;
		}
		return (sum / max + 1) / 2;
	}
}

/** 简单可复现随机数生成器（Lehmer；seed∈(0,1) 归一） */
export function makeRng(seed: number): () => number {
	let s = Math.floor(seed * 2147483647) || 12345;
	return (): number => {
		s = (s * 16807) % 2147483647;
		return (s - 1) / 2147483646;
	};
}

// ---------- 几何工具 ----------

/** 两点距离 */
export function dist(x1: number, y1: number, x2: number, y2: number): number {
	return Math.hypot(x2 - x1, y2 - y1);
}

/** 点到线段距离 */
export function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
	const dx = x2 - x1;
	const dy = y2 - y1;
	const lenSq = dx * dx + dy * dy;
	if (lenSq === 0) return dist(px, py, x1, y1);
	let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
	t = Math.max(0, Math.min(1, t));
	return dist(px, py, x1 + t * dx, y1 + t * dy);
}

export interface Pt {
	x: number;
	y: number;
}

/** 点是否在多边形内（射线法） */
export function pointInPolygon(px: number, py: number, polygon: Pt[]): boolean {
	let inside = false;
	for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
		const xi = polygon[i].x;
		const yi = polygon[i].y;
		const xj = polygon[j].x;
		const yj = polygon[j].y;
		if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
			inside = !inside;
		}
	}
	return inside;
}

/** 多边形面积（绝对值） */
export function polygonArea(polygon: Pt[]): number {
	let area = 0;
	for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
		area += (polygon[j].x + polygon[i].x) * (polygon[j].y - polygon[i].y);
	}
	return Math.abs(area / 2);
}

/** 多边形质心（退化＝取顶点平均） */
export function polygonCentroid(polygon: Pt[]): Pt {
	let cx = 0;
	let cy = 0;
	let area = 0;
	for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
		const f = polygon[j].x * polygon[i].y - polygon[i].x * polygon[j].y;
		area += f;
		cx += (polygon[j].x + polygon[i].x) * f;
		cy += (polygon[j].y + polygon[i].y) * f;
	}
	area *= 0.5;
	if (Math.abs(area) < 1e-9) {
		let sx = 0;
		let sy = 0;
		for (const p of polygon) {
			sx += p.x;
			sy += p.y;
		}
		return { x: sx / polygon.length, y: sy / polygon.length };
	}
	return { x: cx / (6 * area), y: cy / (6 * area) };
}

/** 道格拉斯-普克折线简化 */
export function simplifyPolyline(points: Pt[], tolerance = 1.5): Pt[] {
	if (points.length <= 2) return points;

	const sqTol = tolerance * tolerance;

	const getSqSegDist = (p: Pt, a: Pt, b: Pt): number => {
		let x = a.x;
		let y = a.y;
		let dx = b.x - x;
		let dy = b.y - y;
		if (dx !== 0 || dy !== 0) {
			const t = ((p.x - x) * dx + (p.y - y) * dy) / (dx * dx + dy * dy);
			if (t > 1) {
				x = b.x;
				y = b.y;
			} else if (t > 0) {
				x += dx * t;
				y += dy * t;
			}
		}
		dx = p.x - x;
		dy = p.y - y;
		return dx * dx + dy * dy;
	};

	const reduce = (pts: Pt[]): Pt[] => {
		if (pts.length < 3) return pts;
		let dmax = 0;
		let index = 0;
		const end = pts.length - 1;
		for (let i = 1; i < end; i++) {
			const d = getSqSegDist(pts[i], pts[0], pts[end]);
			if (d > dmax) {
				index = i;
				dmax = d;
			}
		}
		if (dmax > sqTol) {
			const left = reduce(pts.slice(0, index + 1));
			const right = reduce(pts.slice(index));
			return left.slice(0, -1).concat(right);
		}
		return [pts[0], pts[end]];
	};

	return reduce(points);
}

/**
 * v0.4.26+ 闭合环 Douglas-Peucker 简化（世界地图区域右键「简化关键点」三档共用）：
 * 尾→首补一点成闭环跑 RDP，再剥掉与首点重复的尾点（环不存重复首点）。
 * 结果不足 3 点返回 null＝简化过强（调用方保留原形并提示）；≤3 点原样返回（无可简）。
 */
export function simplifyClosedRing(points: Pt[], tolerance: number): Pt[] | null {
	if (points.length <= 3) return points;
	let sm = simplifyPolyline([...points, points[0]], tolerance);
	if (sm.length > 1) {
		const last = sm[sm.length - 1];
		const first = points[0];
		if (last.x === first.x && last.y === first.y) sm = sm.slice(0, -1);
	}
	return sm.length >= 3 ? sm : null;
}

/** 开放折线 Chaikin 平滑（保留首尾端点，用于手绘河流/自由线） */
export function chaikinOpen(points: Pt[], iterations = 2): Pt[] {
	let pts = points;
	for (let it = 0; it < iterations; it++) {
		if (pts.length < 3) break;
		const out: Pt[] = [pts[0]];
		for (let i = 0; i < pts.length - 1; i++) {
			const p = pts[i];
			const q = pts[i + 1];
			out.push({ x: p.x * 0.75 + q.x * 0.25, y: p.y * 0.75 + q.y * 0.25 });
			out.push({ x: p.x * 0.25 + q.x * 0.75, y: p.y * 0.25 + q.y * 0.75 });
		}
		out.push(pts[pts.length - 1]);
		pts = out;
	}
	return pts;
}

/** 闭合环 Chaikin 平滑（区域/国家轮廓；首尾环绕、不保留端点——闭合环无端点。原 mapgen chaikinSmooth） */
export function chaikinSmooth(points: Pt[], iterations = 2): Pt[] {
	let pts = points;
	for (let it = 0; it < iterations; it++) {
		const n = pts.length;
		const out: Pt[] = [];
		for (let i = 0; i < n; i++) {
			const p = pts[i];
			const q = pts[(i + 1) % n];
			out.push({ x: p.x * 0.75 + q.x * 0.25, y: p.y * 0.75 + q.y * 0.25 });
			out.push({ x: p.x * 0.25 + q.x * 0.75, y: p.y * 0.25 + q.y * 0.75 });
		}
		pts = out;
	}
	return pts;
}

/** 等弧长重采样折线（终点强制保留，保证首尾不动） */
export function resamplePolyline(points: Pt[], step: number): Pt[] {
	if (points.length < 2 || step <= 0) return points.slice();
	const out: Pt[] = [{ x: points[0].x, y: points[0].y }];
	let prev = points[0];
	let remain = step; // 距下一个采样点还需走的弧长
	for (let i = 1; i < points.length; i++) {
		const b = points[i];
		let segLen = dist(prev.x, prev.y, b.x, b.y);
		while (segLen >= remain && segLen > 0) {
			const t = remain / segLen;
			prev = { x: prev.x + (b.x - prev.x) * t, y: prev.y + (b.y - prev.y) * t };
			out.push({ x: prev.x, y: prev.y });
			segLen = dist(prev.x, prev.y, b.x, b.y);
			remain = step;
		}
		remain -= segLen;
		prev = b;
	}
	// 末段处理：终点距最后采样点太近 → 直接替换；太远 → 补一个终点
	const last = points[points.length - 1];
	const lp = out[out.length - 1];
	if (dist(lp.x, lp.y, last.x, last.y) > step * 0.4) {
		out.push({ x: last.x, y: last.y });
	} else if (lp.x !== last.x || lp.y !== last.y) {
		out[out.length - 1] = { x: last.x, y: last.y };
	}
	return out;
}

/**
 * 河流曲折化：沿路径法线叠加蜿蜒（双正弦 + 随机抖动），
 * 让手绘的顺直线变成自然河流的 S 形弯道。
 * - 首尾端点固定（幅度在两端 15% 内淡出到 0）
 * - 太短的线（<60px）不做处理，避免小弯变成一团
 */
export function riverizePath(points: Pt[], opts: { amp?: number; step?: number } = {}): Pt[] {
	if (points.length < 3) return points;
	const amp = opts.amp !== undefined ? opts.amp : 9;
	const step = opts.step || 12;

	let total = 0;
	for (let i = 1; i < points.length; i++) {
		total += dist(points[i - 1].x, points[i - 1].y, points[i].x, points[i].y);
	}
	if (total < 60) return points;

	const pts = resamplePolyline(points, step);
	if (pts.length < 3) return points;

	// 随机蜿蜒参数：主波长 + 副波长（约 2.7 倍频）+ 相位
	const waveLen = 45 + Math.random() * 45;
	const phase = Math.random() * Math.PI * 2;
	const n = pts.length;
	const out: Pt[] = [];
	let acc = 0; // 累计弧长，驱动正弦

	for (let i = 0; i < n; i++) {
		const p = pts[i];
		const prev = pts[Math.max(0, i - 1)];
		const next = pts[Math.min(n - 1, i + 1)];
		let dx = next.x - prev.x;
		let dy = next.y - prev.y;
		const len = Math.hypot(dx, dy) || 1;
		dx /= len;
		dy /= len;
		const nx = -dy;
		const ny = dx;

		const t = i / (n - 1);
		const fade = Math.min(1, Math.min(t, 1 - t) / 0.15);

		const wave =
			Math.sin(((acc / waveLen) * Math.PI * 2 + phase)) * 0.7 +
			Math.sin(((acc / (waveLen * 0.37)) * Math.PI * 2 + phase * 1.7)) * 0.3;
		const jitter = (Math.random() - 0.5) * 0.5;
		const off = amp * fade * (wave + jitter);

		out.push({ x: p.x + nx * off, y: p.y + ny * off });
		if (i < n - 1) {
			acc += dist(p.x, p.y, pts[i + 1].x, pts[i + 1].y);
		}
	}
	return out;
}

/**
 * 区域轮廓曲折化（闭合环）：沿法线叠加周期蜿蜒，让区域边界有自然曲折。
 * - 蜿蜒取整数个周期 → 首尾接缝处波形连续，闭合不裂
 * - 周长太短（<120px）不处理，避免小区域变形
 */
export function regionizePath(points: Pt[], opts: { amp?: number; step?: number } = {}): Pt[] {
	if (points.length < 3) return points;
	const amp = opts.amp !== undefined ? opts.amp : 6.5;
	const step = opts.step || 12;

	let total = 0;
	const n0 = points.length;
	for (let i = 0; i < n0; i++) {
		const a = points[i];
		const b = points[(i + 1) % n0];
		total += dist(a.x, a.y, b.x, b.y);
	}
	if (total < 120) return points;

	// 闭合环等弧长重采样：nSamples 个点均匀分布（含接缝处，间距均匀）
	const nSamples = Math.max(3, Math.round(total / step));
	const pts: Pt[] = [];
	let seg = 0; // 当前边索引
	let segStart = 0; // 当前边起点累计弧长
	let segLen = dist(points[0].x, points[0].y, points[1 % n0].x, points[1 % n0].y);
	for (let s = 0; s < nSamples; s++) {
		const target = (s * total) / nSamples;
		while (seg < n0 - 1 && target >= segStart + segLen) {
			segStart += segLen;
			seg++;
			segLen = dist(points[seg].x, points[seg].y, points[(seg + 1) % n0].x, points[(seg + 1) % n0].y);
		}
		const t = segLen > 0 ? Math.min(1, (target - segStart) / segLen) : 0;
		const a = points[seg];
		const b = points[(seg + 1) % n0];
		pts.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
	}
	const n = pts.length;

	// 蜿蜒参数：整数主周期（约 70px 一弯）+ 双倍频小弯，随机相位
	const periods = Math.max(2, Math.round(total / 70));
	const phase = Math.random() * Math.PI * 2;

	const out: Pt[] = [];
	let acc = 0;
	for (let i = 0; i < n; i++) {
		const p = pts[i];
		const prev = pts[(i - 1 + n) % n];
		const next = pts[(i + 1) % n];
		let dx = next.x - prev.x;
		let dy = next.y - prev.y;
		const len = Math.hypot(dx, dy) || 1;
		dx /= len;
		dy /= len;
		const nx = -dy;
		const ny = dx;

		const wave =
			Math.sin(((acc / total) * periods * Math.PI * 2 + phase)) * 0.7 +
			Math.sin(((acc / total) * periods * 2 * Math.PI * 2 + phase * 1.7)) * 0.22 +
			Math.sin(((acc / total) * periods * 3 * Math.PI * 2 + phase * 2.3)) * 0.08;
		const off = amp * wave;

		out.push({ x: p.x + nx * off, y: p.y + ny * off });
		if (i < n - 1) acc += dist(p.x, p.y, pts[i + 1].x, pts[i + 1].y);
	}
	return out;
}

// ---------- 杂项 ----------

let _idCounter = 1;

/** 生成唯一 ID（对象/图层通用；计数器＋时间戳防跨会话碰撞） */
export function uid(prefix = "obj"): string {
	return prefix + "_" + _idCounter++ + "_" + Date.now().toString(36);
}

/** 数值限制 */
export function clamp(v: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, v));
}

/** 线性插值 */
export function lerp(a: number, b: number, t: number): number {
	return a + t * (b - a);
}

/**
 * 深拷贝（JSON 口径；地图对象均为纯数据——数字/字符串/数组，无损）。
 * 拖动快照/国家整组移动前的旧位置捕获用。
 */
export function deepClone<T>(v: T): T {
	return JSON.parse(JSON.stringify(v)) as T;
}

/** v0.4.26+ 雪顶山峰几何（画布渲染与 SVG 导出共用，保证两处视觉一致；用户要求「山更漂亮的形状」）：
 *  主峰高耸、雪顶（底缘锯齿雪舌、象牙白）、右坡阴影面（山脊为界）、干净三角轮廓。
 *  返回相对原点（山峰定位点）的有序点列（y 向下），调用方按各自绘制目标拼路径。
 *  尺寸经验值来自预览栅格化目检：小尺寸（size≈8）仍清晰、大尺寸（≈40）优雅。 */
export interface MountainGeom {
	/** 轮廓三角：[左基点, 主峰, 右基点]（闭合） */
	silhouette: Pt[];
	/** 阴影面（山脊右侧）：[主峰, 山脊脚, 右基点]（闭合） */
	shadow: Pt[];
	/** 雪顶：[主峰, 左雪线, …锯齿雪舌, 右雪线]（闭合；雪线两端恰落两坡上） */
	snow: Pt[];
	/** 山脊线：[主峰, 山脊脚] */
	ridge: Pt[];
}
export function mountainGeometry(s: number): MountainGeom {
	const apex: Pt = { x: 0, y: -0.9 * s };
	const bl: Pt = { x: -s, y: 0.6 * s };
	const br: Pt = { x: s, y: 0.6 * s };
	const ridgeFoot: Pt = { x: 0.25 * s, y: 0.6 * s };
	const sl = -0.35 * s; // 雪线高度
	const hw = 0.367 * s; // 雪线半宽（恰落两坡）
	return {
		silhouette: [bl, apex, br],
		shadow: [apex, ridgeFoot, br],
		snow: [
			apex,
			{ x: -hw, y: sl },
			{ x: -0.24 * s, y: -0.2 * s },
			{ x: -0.12 * s, y: -0.4 * s },
			{ x: 0, y: -0.16 * s },
			{ x: 0.12 * s, y: -0.4 * s },
			{ x: 0.24 * s, y: -0.2 * s },
			{ x: hw, y: sl },
		],
		ridge: [apex, ridgeFoot],
	};
}

/** v0.4.26+ 城市图标半径按字号联动（用户要求「城市的文字和图标的大小，也要和文字大小那个属性绑定」）：
 *  城市＝文字＋图标一体、随字号同缩放——比例 0.4（默认字号 13→半径 5，与历史默认城市观感一致）、
 *  下限 3 保可点选；创建（map_tools）与选中改字号（map_view）两处共用。 */
export function cityRadiusFor(fontSize: number): number {
	return Math.max(3, Math.round(fontSize * 0.4));
}