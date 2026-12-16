// v0.4.25+ 世界地图面板：程序化地图生成器（移植自 fantasy-map-editor js/mapgen.js）。
// 全链路：噪声高度图 → 海洋掩码/内陆湖填充 → 陆块轮廓 → 最远点采样国家种子 →
// 地形成本 Dijkstra（或域扭曲 Voronoi）国界划分 → 国家/国名/城市/山脉/河流/岛屿/波纹/罗盘图例。
// v0.4.26+ 起**不再单独绘制海岸线**（用户拍板＝没有陆地的地方就是海洋、海陆交界天然就是海岸线）：
// 海洋底色＋国家色块的边缘即海岸线视觉，少一层描边对象、删国家也不再残留旧轮廓。
// 另含拖动国家后的边界重算（redivideCountry：面积守恒＋弹性接触＋碎块桥接）
// 与手绘区域转正（promoteRegionToCountry）。无 DOM 依赖——node 单测可跑（mapgen.test.ts）。

import { legendBoxSize, legendEntries } from "./map_legend";
import { chaikinSmooth, clamp, dist, makeRng, PerlinNoise, pointInPolygon, polygonArea, polygonCentroid, simplifyPolyline, uid } from "./map_utils";
import { COUNTRY_COLORS, RIVER_COLOR, regionType } from "./map_types";
import type { MapObject, MapPoint, MapPolygonObj, RegionType } from "./map_types";
import type { MapState } from "./map_state";

/**
 * Marching Squares 等值线提取。
 * field：高度/掩码场（Float32Array 高度图或 Uint8Array 国家/并集掩码，均按 [y*width+x] 索引）；threshold：阈值。
 * 返回轮廓数组，每个轮廓为 [{x,y},...]（网格坐标）。
 */
export function contourField(field: ArrayLike<number>, width: number, height: number, threshold: number): MapPoint[][] {
	const segments: Array<[MapPoint, MapPoint]> = [];
	const val = (x: number, y: number): number => field[y * width + x];

	for (let y = 0; y < height - 1; y++) {
		for (let x = 0; x < width - 1; x++) {
			const tl = val(x, y);
			const tr = val(x + 1, y);
			const br = val(x + 1, y + 1);
			const bl = val(x, y + 1);

			let c = 0;
			if (tl >= threshold) c |= 1;
			if (tr >= threshold) c |= 2;
			if (br >= threshold) c |= 4;
			if (bl >= threshold) c |= 8;
			if (c === 0 || c === 15) continue;

			const T = (): MapPoint => ({ x: x + (threshold - tl) / (tr - tl), y });
			const R = (): MapPoint => ({ x: x + 1, y: y + (threshold - tr) / (br - tr) });
			const B = (): MapPoint => ({ x: x + (threshold - bl) / (br - bl), y: y + 1 });
			const L = (): MapPoint => ({ x, y: y + (threshold - tl) / (bl - tl) });

			switch (c) {
				case 1:
				case 14:
					segments.push([L(), T()]);
					break;
				case 2:
				case 13:
					segments.push([T(), R()]);
					break;
				case 3:
				case 12:
					segments.push([L(), R()]);
					break;
				case 4:
				case 11:
					segments.push([R(), B()]);
					break;
				case 6:
				case 9:
					segments.push([T(), B()]);
					break;
				case 7:
				case 8:
					segments.push([L(), B()]);
					break;
				case 5:
					segments.push([L(), T()]);
					segments.push([R(), B()]);
					break;
				case 10:
					segments.push([T(), R()]);
					segments.push([L(), B()]);
					break;
			}
		}
	}
	return chainSegments(segments);
}

/** 将线段链成闭合轮廓（端点键 1e-4 精度归并；≤3 点的退化环丢弃） */
export function chainSegments(segments: Array<[MapPoint, MapPoint]>): MapPoint[][] {
	const key = (p: MapPoint): string => Math.round(p.x * 1e4) + "," + Math.round(p.y * 1e4);
	const adj = new Map<string, Array<{ i: number; p: MapPoint }>>();
	segments.forEach((seg, i) => {
		const ka = key(seg[0]);
		const kb = key(seg[1]);
		if (!adj.has(ka)) adj.set(ka, []);
		if (!adj.has(kb)) adj.set(kb, []);
		(adj.get(ka) as Array<{ i: number; p: MapPoint }>).push({ i, p: seg[1] });
		(adj.get(kb) as Array<{ i: number; p: MapPoint }>).push({ i, p: seg[0] });
	});

	const used = new Array<boolean>(segments.length).fill(false);
	const contours: MapPoint[][] = [];

	for (let i = 0; i < segments.length; i++) {
		if (used[i]) continue;
		used[i] = true;
		const contour: MapPoint[] = [segments[i][0]];
		let cur = segments[i][1];
		contour.push(cur);

		for (;;) {
			const nbs = adj.get(key(cur)) || [];
			let next: { i: number; p: MapPoint } | null = null;
			for (const nb of nbs) {
				if (!used[nb.i]) {
					next = nb;
					break;
				}
			}
			if (!next) break;
			used[next.i] = true;
			const seg = segments[next.i];
			cur = key(seg[0]) === key(cur) ? seg[1] : seg[0];
			contour.push(cur);
		}
		if (contour.length > 3) contours.push(contour);
	}
	return contours;
}

/** 简易二叉堆（Dijkstra 用；[距离, 节点] 对） */
class MinHeap {
	private a: Array<[number, number]> = [];
	get size(): number {
		return this.a.length;
	}
	push(d: number, v: number): void {
		const a = this.a;
		a.push([d, v]);
		let i = a.length - 1;
		while (i > 0) {
			const p = (i - 1) >> 1;
			if (a[p][0] <= a[i][0]) break;
			const t = a[p];
			a[p] = a[i];
			a[i] = t;
			i = p;
		}
	}
	pop(): [number, number] {
		const a = this.a;
		const top = a[0];
		const last = a.pop() as [number, number];
		if (a.length) {
			a[0] = last;
			let i = 0;
			for (;;) {
				const l = i * 2 + 1;
				const r = l + 1;
				let m = i;
				if (l < a.length && a[l][0] < a[m][0]) m = l;
				if (r < a.length && a[r][0] < a[m][0]) m = r;
				if (m === i) break;
				const t = a[m];
				a[m] = a[i];
				a[i] = t;
				i = m;
			}
		}
		return top;
	}
}

/**
 * 短距离分离的「弹性接触」默认阈值（世界像素）。
 * 拖动距离 < 该值时，被拖国家让出的接触条带不变成海洋，而是划给相邻国家
 * （邻国边界弹性跟随、保持接触）；≥ 该值才让相接部分裂开出现海洋。
 * 用户可在面板「拖动与分离」中修改（doc.elasticContactPx），立即生效。
 */
export const ELASTIC_CONTACT_PX = 100;

/** 生成期国家（轮廓＋质心＋配色＋国名） */
interface GenCountry {
	seedIdx: number;
	polys: MapPoint[][];
	centroid: MapPoint;
	color: string;
	name: string;
}

/** 生成的陆块（网格坐标轮廓＋面积） */
interface ContourArea {
	pts: MapPoint[];
	area: number;
}

export class MapGen {
	private st: MapState;

	constructor(st: MapState) {
		this.st = st;
	}

	/** 按规范 id 找图层（找不到回落首层——用户删了默认图层也不崩） */
	private layerId(id: string): string {
		const layers = this.st.doc.layers;
		return (layers.find((l) => l.id === id) || layers[0]).id;
	}

	generate(): void {
		const doc = this.st.doc;
		const W = doc.canvasWidth;
		const H = doc.canvasHeight;
		const gen = doc.gen;
		const seed = Math.random();
		const rng = makeRng(seed);
		const noise = new PerlinNoise(seed);

		this.st.pushUndo();
		doc.objects = [];

		const L_BG = this.layerId("layer_bg");
		const L_TERRAIN = this.layerId("layer_terrain");
		const L_LABEL = this.layerId("layer_label");

		/* ---------- 0. 海洋底色 ---------- */
		// 铺满画布的海域多边形放在场景最底部：陆地国家色块盖在上面，
		// 露出的部分即海洋——海陆交界天然就是海岸线（v0.4.26+ 不再单独绘制海岸线对象）
		if (gen.ocean) {
			const sea = regionType("sea");
			this.st.addObject({
				type: "polygon",
				layerId: L_TERRAIN,
				points: [
					{ x: 0, y: 0 },
					{ x: W, y: 0 },
					{ x: W, y: H },
					{ x: 0, y: H },
				],
				fill: sea.fill,
				stroke: sea.fill, // 同色描边（避免边框线）
				strokeWidth: 1,
				ocean: true,
			});
		}

		/* ---------- 1. 高度图 ---------- */
		const cell = 5;
		const gw = Math.floor(W / cell);
		const gh = Math.floor(H / cell);
		const height = new Float32Array(gw * gh);

		const terrainScale = 2.2 + (gen.detail / 100) * 3.0;
		const edgeSharpness = 0.6 + (gen.terrain / 100) * 0.4; // 起伏大→海岸更破碎

		for (let gy = 0; gy < gh; gy++) {
			for (let gx = 0; gx < gw; gx++) {
				const nx = (gx / gw) * terrainScale;
				const ny = (gy / gh) * terrainScale;
				let h = noise.fbm(nx, ny, 5, 2.0, 0.5);

				// 温和的大陆衰减：中心高、边缘低，但保留足够大的陆地
				const dx = (gx / gw - 0.5) * 2;
				const dy = (gy / gh - 0.5) * 2;
				const d = Math.sqrt(dx * dx + dy * dy); // 0 ~ ~1.4
				const falloff = clamp(1.15 - d * edgeSharpness, 0, 1);
				h = h * (0.5 + 0.5 * falloff);

				height[gy * gw + gx] = h;
			}
		}

		// 用分位数确定海平面 → 陆地占比稳定在 ~45%，不受噪声统计影响
		const sortedH = Float32Array.from(height).sort(); // TypedArray 默认数值排序
		const landFraction = 0.45;
		const seaLevel = sortedH[Math.floor((1 - landFraction) * sortedH.length)];

		// 强制网格边缘为海洋（留洋边距）→ 保证所有轮廓都是闭合环线，
		// 否则陆地触边会产生开放轮廓，渲染时被直线 chord 封口
		const border = 4;
		for (let gy = 0; gy < gh; gy++) {
			for (let gx = 0; gx < gw; gx++) {
				if (gx < border || gy < border || gx >= gw - border || gy >= gh - border) {
					height[gy * gw + gx] = -1; // 必定低于海平面
				}
			}
		}

		/* ---------- 2. 陆地掩码 ---------- */
		const landMask = new Uint8Array(gw * gh);
		let landCount = 0;
		for (let i = 0; i < gw * gh; i++) {
			landMask[i] = height[i] > seaLevel ? 1 : 0;
			landCount += landMask[i];
		}
		if (landCount < gw * gh * 0.05) {
			// 陆地太少，降低海平面重试一次
			this.generate();
			return;
		}

		/* ---------- 2.5 填充内陆湖与封闭海湾 ---------- */
		// 先将陆地掩码膨胀两格（封死狭窄水道），再从边界泛洪找"与开阔大洋相连"的水域；
		// 未被触及的原始水域（内陆湖、窄海峡后的海湾）一律填成陆地，
		// 保证国家连贯、大陆完整，避免大陆内部出现米色"空洞"
		{
			// 陆地膨胀两格（切比雪夫距离 ≤2 的水格视为被封锁）
			const dilated = new Uint8Array(gw * gh);
			for (let gy = 0; gy < gh; gy++) {
				for (let gx = 0; gx < gw; gx++) {
					const i = gy * gw + gx;
					if (landMask[i]) {
						dilated[i] = 1;
						continue;
					}
					let blocked = false;
					for (let dy = -2; dy <= 2 && !blocked; dy++) {
						for (let dx = -2; dx <= 2; dx++) {
							const nx = gx + dx;
							const ny = gy + dy;
							if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
							if (landMask[ny * gw + nx]) {
								blocked = true;
								break;
							}
						}
					}
					if (blocked) dilated[i] = 1;
				}
			}

			const visited = new Uint8Array(gw * gh);
			const queue: number[] = [];
			const push = (i: number): void => {
				if (!visited[i]) {
					visited[i] = 1;
					queue.push(i);
				}
			};
			for (let gx = 0; gx < gw; gx++) {
				push(gx);
				push((gh - 1) * gw + gx);
			}
			for (let gy = 0; gy < gh; gy++) {
				push(gy * gw);
				push(gy * gw + gw - 1);
			}

			let head = 0;
			while (head < queue.length) {
				const i = queue[head++];
				const x = i % gw;
				const y = (i - x) / gw;
				if (x > 0 && !dilated[i - 1] && !visited[i - 1]) push(i - 1);
				if (x < gw - 1 && !dilated[i + 1] && !visited[i + 1]) push(i + 1);
				if (y > 0 && !dilated[i - gw] && !visited[i - gw]) push(i - gw);
				if (y < gh - 1 && !dilated[i + gw] && !visited[i + gw]) push(i + gw);
			}

			// 泛洪未触及的原始水域 = 内陆湖/封闭海湾 → 填陆
			for (let i = 0; i < gw * gh; i++) {
				if (!landMask[i] && !visited[i]) {
					landMask[i] = 1;
					height[i] = seaLevel + 0.02; // 抬到海平面之上（低海拔平原）
				}
			}

			// 强制恢复边缘洋边距：膨胀封锁可能把贴岸的窄水条误判为内陆湖，
			// 而边缘 border 格禁止为陆，保证陆地不贴近画布边缘（四周留海洋边距）
			for (let gy = 0; gy < gh; gy++) {
				for (let gx = 0; gx < gw; gx++) {
					if (gx < border || gy < border || gx >= gw - border || gy >= gh - border) {
						landMask[gy * gw + gx] = 0;
						height[gy * gw + gx] = -1;
					}
				}
			}
		}

		/* ---------- 3. 陆块轮廓（平滑高度场等值线；近海岛屿候选用） ---------- */
		// v0.4.26+ 海岸线对象已废（海陆交界即海岸线）：轮廓提取只服务第 11.5 步的近海岛屿候选
		const allContours: ContourArea[] = contourField(height, gw, gh, seaLevel).map((c) => ({ pts: c, area: polygonArea(c) }));

		// 转换为世界坐标 → 平滑 → 简化（控制顶点数）
		const toWorld = (pts: MapPoint[]): MapPoint[] => pts.map((p) => ({ x: p.x * cell, y: p.y * cell }));
		const smoothPoly = (pts: MapPoint[]): MapPoint[] => simplifyPolyline(chaikinSmooth(toWorld(pts), 2), 2);

		/* ---------- 4. 国家种子点（最远点采样） ---------- */
		const nCountries = gen.countryCount;
		const landCells: Array<{ gx: number; gy: number }> = [];
		for (let gy = 0; gy < gh; gy++) {
			for (let gx = 0; gx < gw; gx++) {
				if (landMask[gy * gw + gx]) landCells.push({ gx, gy });
			}
		}

		const seeds: Array<{ gx: number; gy: number }> = [];
		// 第一个种子：离中心最近的陆地格
		let first = landCells[0];
		let bestD = Infinity;
		for (const lc of landCells) {
			const d = dist(lc.gx, lc.gy, gw / 2, gh / 2);
			if (d < bestD) {
				bestD = d;
				first = lc;
			}
		}
		seeds.push(first);
		// 最远点采样
		while (seeds.length < nCountries && seeds.length < landCells.length) {
			let far: { gx: number; gy: number } | null = null;
			let farD = -1;
			// 随机抽样加速（陆地格太多时）
			const samples =
				landCells.length > 3000
					? Array.from({ length: 3000 }, () => landCells[Math.floor(rng() * landCells.length)])
					: landCells;
			for (const lc of samples) {
				let minD = Infinity;
				for (const s of seeds) {
					const d = dist(lc.gx, lc.gy, s.gx, s.gy);
					if (d < minD) minD = d;
				}
				if (minD > farD) {
					farD = minD;
					far = lc;
				}
			}
			if (!far || farD < 3) break;
			seeds.push(far);
		}

		/* ---------- 5. 国家划分 ---------- */
		// 国界成本场：地形起伏开启时，国界按"累计通行成本"划分（多源 Dijkstra）——
		// 高地成本高、谷地成本低，国界因此绕开山脉、沿河谷低地蜿蜒，
		// 与河流走向天然吻合；关闭时退回带域扭曲的欧氏 Voronoi。
		let borderCost: Float32Array | null = null;
		if (gen.borderTerrain) {
			let maxElev = 1e-3;
			for (let i = 0; i < gw * gh; i++) {
				if (landMask[i]) maxElev = Math.max(maxElev, height[i] - seaLevel);
			}
			borderCost = new Float32Array(gw * gh);
			for (let gy = 0; gy < gh; gy++) {
				for (let gx = 0; gx < gw; gx++) {
					const i = gy * gw + gx;
					if (!landMask[i]) continue;
					// 有机抖动：让国界保持自然弯曲，不呈锯齿状
					const wig = 0.8 + 0.4 * (noise.noise2d(gx * 0.09 + 13.7, gy * 0.09 + 71.1) * 0.5 + 0.5);
					// 海拔惩罚：越高越难穿越（山脉成为天然国界屏障）
					const e = clamp((height[i] - seaLevel) / maxElev, 0, 1);
					borderCost[i] = wig * (1 + 6 * e * e);
				}
			}
		}

		const assignCountries = (seedList: Array<{ gx: number; gy: number }>): Uint8Array[] => {
			if (!borderCost) {
				// 传统路径：域扭曲 Voronoi
				const masks = seedList.map(() => new Uint8Array(gw * gh));
				const warpAmp = 8 + (gen.detail / 100) * 10;
				const warpFreq = 0.055;
				for (let gy = 0; gy < gh; gy++) {
					for (let gx = 0; gx < gw; gx++) {
						if (!landMask[gy * gw + gx]) continue;
						const wx = gx + noise.noise2d(gx * warpFreq, gy * warpFreq) * warpAmp;
						const wy = gy + noise.noise2d(gx * warpFreq + 37.7, gy * warpFreq + 91.3) * warpAmp;
						let best = 0;
						let bd = Infinity;
						for (let s = 0; s < seedList.length; s++) {
							const dx = wx - seedList[s].gx;
							const dy = wy - seedList[s].gy;
							const d = dx * dx + dy * dy;
							if (d < bd) {
								bd = d;
								best = s;
							}
						}
						masks[best][gy * gw + gx] = 1;
					}
				}
				return masks;
			}
			// 地形成本路径：从所有种子做多源 Dijkstra，国界=成本等分线
			const owner = new Int32Array(gw * gh).fill(-1);
			const distArr = new Float32Array(gw * gh).fill(Infinity);
			const heap = new MinHeap();
			seedList.forEach((s, idx) => {
				const i = s.gy * gw + s.gx;
				if (distArr[i] === 0) return;
				distArr[i] = 0;
				owner[i] = idx;
				heap.push(0, i);
			});
			while (heap.size) {
				const [d, i] = heap.pop();
				if (d > distArr[i]) continue;
				const gx = i % gw;
				const gy = (i - gx) / gw;
				for (let dy = -1; dy <= 1; dy++) {
					for (let dx = -1; dx <= 1; dx++) {
						if (dx === 0 && dy === 0) continue;
						const nx = gx + dx;
						const ny = gy + dy;
						if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
						const j = ny * gw + nx;
						if (!landMask[j]) continue;
						const step = dx !== 0 && dy !== 0 ? 1.4142 : 1;
						const nd = d + borderCost[j] * step;
						if (nd < distArr[j]) {
							distArr[j] = nd;
							owner[j] = owner[i];
							heap.push(nd, j);
						}
					}
				}
			}
			// 兜底：被开阔海湾彻底隔断、Dijkstra 无法抵达的陆地块，
			// 按欧氏距离并入最近种子所属国家（与 Voronoi 行为一致）
			for (let gy = 0; gy < gh; gy++) {
				for (let gx = 0; gx < gw; gx++) {
					const i = gy * gw + gx;
					if (!landMask[i] || owner[i] >= 0) continue;
					let best = 0;
					let bd = Infinity;
					for (let s = 0; s < seedList.length; s++) {
						const dx = gx - seedList[s].gx;
						const dy = gy - seedList[s].gy;
						const d = dx * dx + dy * dy;
						if (d < bd) {
							bd = d;
							best = s;
						}
					}
					owner[i] = best;
				}
			}
			const masks = seedList.map(() => new Uint8Array(gw * gh));
			for (let i = 0; i < gw * gh; i++) {
				if (owner[i] >= 0) masks[owner[i]][i] = 1;
			}
			return masks;
		};

		let activeSeeds = seeds.slice();
		let countryMask = assignCountries(activeSeeds);

		// 裁剪过小的国家（如落在小孤岛上的种子）：移除其种子，土地并入最近国家
		const minCountryArea = landCount * 0.03;
		while (activeSeeds.length > 2) {
			const counts = countryMask.map((m) => {
				let c = 0;
				for (let i = 0; i < m.length; i++) c += m[i];
				return c;
			});
			const minIdx = counts.indexOf(Math.min(...counts));
			if (counts[minIdx] >= minCountryArea) break;
			activeSeeds.splice(minIdx, 1);
			countryMask = assignCountries(activeSeeds);
		}

		/* ---------- 6. 提取每个国家的轮廓 ---------- */
		const countries: GenCountry[] = [];
		const usedCountryNames = new Set<string>(); // v0.4.26+ 国名去重登记（未命名/未命名2/…序号区分）
		for (let s = 0; s < activeSeeds.length; s++) {
			const mask = countryMask[s];
			const contours = contourField(mask, gw, gh, 0.5)
				.map((c) => ({ pts: c, area: polygonArea(c) }))
				.filter((c) => c.area > 30)
				.sort((a, b) => b.area - a.area);

			// 主轮廓 + 飞地（最多保留3块），平滑后简化
			const polys = contours.slice(0, 3).map((c) => smoothPoly(c.pts));
			if (!polys.length) continue;

			const mainPoly = polys[0];
			const centroid = polygonCentroid(mainPoly);
			countries.push({
				seedIdx: s,
				polys,
				centroid,
				color: COUNTRY_COLORS[s % COUNTRY_COLORS.length],
				name: this.nextCountryName(usedCountryNames), // v0.4.26+ 用户要求：生成国家默认「未命名」、重复加序号
			});
		}

		/* ---------- 7. 写入对象：国家填充 ---------- */
		for (const country of countries) {
			for (const poly of country.polys) {
				this.st.addObject({
					type: "polygon",
					layerId: L_TERRAIN,
					points: poly,
					fill: country.color,
					stroke: "none", // v0.4.25+ 应要求：国家色块无轮廓（v0.4.26+ 海岸线对象已废：色块边缘即海岸线视觉）
					strokeWidth: 1.5,
					country: country.name,
				});
			}
		}

		/* ---------- 8. 国家名称 ---------- */
		for (const country of countries) {
			this.st.addObject({
				type: "text",
				layerId: L_LABEL,
				x: country.centroid.x,
				y: country.centroid.y - 30,
				text: country.name,
				fontSize: 22,
				fill: "#3d3226",
				halo: true,
				align: "center",
			});
		}

		/* ---------- 9. 城市 ---------- */
		const usedNames = new Set<string>();
		for (const country of countries) {
			const nCities = 2 + Math.floor(rng() * 3);
			for (let i = 0; i < nCities; i++) {
				const pt = this.randomPointInPolygon(country.polys[0], rng);
				if (!pt) continue;
				let name = this.cityName(rng);
				while (usedNames.has(name)) name = this.cityName(rng);
				usedNames.add(name);
				this.st.addObject({
					type: "city",
					layerId: L_LABEL,
					x: pt.x,
					y: pt.y,
					name,
					radius: 4 + rng() * 3,
					fill: "#f5edd8",
					stroke: "#2d2418",
					fontSize: 12,
				});
			}
		}

		/* ---------- 10. 山脉 ---------- */
		if (gen.mountains) {
			this.placeMountains(height, gw, gh, cell, landMask, seaLevel, rng, L_TERRAIN);
		}

		/* ---------- 11. 河流 ---------- */
		if (gen.rivers) {
			this.placeRivers(height, gw, gh, cell, landMask, seaLevel, rng, L_TERRAIN);
		}

		/* ---------- 11.5 近海岛屿 ---------- */
		// 岛屿 = 自然形成的小陆块（面积低于大陆阈值）+ 近海补足的有机小岛；
		// 归属最近的国家、使用该国颜色（图例自动并入国家条目）；
		// 标记 island：拖动国家时随国家刚性移动，不参与边界重划重提取；
		// 放在波纹/装饰之前并把格子写回 landMask → 罗盘/图例/波纹自动避开岛屿
		if (gen.islands && countries.length) {
			const IW = gw * cell;
			const IH = gh * cell;
			const islandMaxArea = gw * gh * 0.002; // 小陆块阈值（超过＝大陆、不足＝岛屿候选）
			const MIN_ISLAND = 16; // 小于此面积为噪声碎块
			const drawnPolys = doc.objects.filter((o): o is MapPolygonObj => o.type === "polygon" && !!o.country);
			const islands: Array<{ pts: MapPoint[]; ctr: MapPoint; r: number }> = [];

			// 1) 自然小陆块（跳过已被国家填充覆盖的飞地）
			const cand = allContours
				.filter((c) => c.area >= MIN_ISLAND && c.area <= islandMaxArea)
				.sort((a, b) => b.area - a.area)
				.map((c) => {
					const pts = smoothPoly(c.pts);
					return { pts, ctr: polygonCentroid(toWorld(c.pts)), r: Math.sqrt(c.area / Math.PI) * cell };
				})
				.filter(
					(c) =>
						c.pts.length >= 3 &&
						!drawnPolys.some((o) => pointInPolygon(c.ctr.x, c.ctr.y, o.points)),
				);
			for (const c of cand) {
				if (islands.length >= 6) break;
				if (islands.some((ch) => dist(c.ctr.x, c.ctr.y, ch.ctr.x, ch.ctr.y) < 70)) continue;
				islands.push(c);
			}

			// 2) 人工补足（目标 3~6 座）：从陆地格向外步进到海面，生成噪声扰动轮廓
			const want = 3 + Math.floor(rng() * 4);
			let tries = 0;
			while (islands.length < want && tries < 500) {
				tries++;
				const lc = landCells[Math.floor(rng() * landCells.length)];
				const ang = rng() * Math.PI * 2;
				const d = (3 + rng() * 8) * cell; // 离陆地 15~55px
				const cx = lc.gx * cell + Math.cos(ang) * d;
				const cy = lc.gy * cell + Math.sin(ang) * d;
				const r = (2.5 + rng() * 2.5) * cell; // 岛半径 12~25px
				if (cx < 50 || cy < 50 || cx > IW - 50 || cy > IH - 50) continue;
				// 圆盘范围（含 8px 余量）必须全是海
				let ok = true;
				const rr = r + 8;
				const gx0 = Math.max(0, Math.floor((cx - rr) / cell));
				const gx1 = Math.min(gw - 1, Math.floor((cx + rr) / cell));
				const gy0 = Math.max(0, Math.floor((cy - rr) / cell));
				const gy1 = Math.min(gh - 1, Math.floor((cy + rr) / cell));
				for (let gy = gy0; gy <= gy1 && ok; gy++) {
					for (let gx = gx0; gx <= gx1; gx++) {
						if (!landMask[gy * gw + gx]) continue;
						if (dist(gx * cell + cell / 2, gy * cell + cell / 2, cx, cy) <= rr) {
							ok = false;
							break;
						}
					}
				}
				if (!ok) continue;
				// 与已有岛屿保持间距
				if (islands.some((ch) => dist(cx, cy, ch.ctr.x, ch.ctr.y) < r + ch.r + 30)) continue;
				const n = 10;
				const seedOff = rng() * 100;
				const raw: MapPoint[] = [];
				for (let i = 0; i < n; i++) {
					const a = ((i / n) * Math.PI * 2);
					const w = noise.noise2d(Math.cos(a) * 1.4 + seedOff, Math.sin(a) * 1.4 + seedOff);
					const rad = r * (0.72 + 0.45 * (w * 0.5 + 0.5));
					raw.push({ x: cx + Math.cos(a) * rad, y: cy + Math.sin(a) * rad });
				}
				const pts = simplifyPolyline(chaikinSmooth(raw, 2), 1.2);
				if (pts.length < 3) continue;
				islands.push({ pts, ctr: { x: cx, y: cy }, r });
			}

			// 3) 写入场景：归属最近国家（岛心到国家多边形顶点的最小距离）、用该国颜色
			for (const isl of islands) {
				let best: GenCountry | null = null;
				let bestD2 = Infinity;
				for (const country of countries) {
					for (const poly of country.polys) {
						for (const p of poly) {
							const dd = dist(isl.ctr.x, isl.ctr.y, p.x, p.y);
							if (dd < bestD2) {
								bestD2 = dd;
								best = country;
							}
						}
					}
				}
				if (!best) continue;
				this.st.addObject({
					type: "polygon",
					layerId: L_TERRAIN,
					points: isl.pts,
					fill: best.color,
					stroke: "none", // v0.4.25+ 应要求：国家色块无轮廓（岛屿归属国家、同口径）
					strokeWidth: 1.5,
					country: best.name,
					island: true,
				});
				// 写回 landMask：波纹/罗盘/图例自动避开岛屿
				let x0 = Infinity;
				let y0 = Infinity;
				let x1 = -Infinity;
				let y1 = -Infinity;
				for (const p of isl.pts) {
					if (p.x < x0) x0 = p.x;
					if (p.y < y0) y0 = p.y;
					if (p.x > x1) x1 = p.x;
					if (p.y > y1) y1 = p.y;
				}
				for (let gy = Math.max(0, Math.floor(y0 / cell)); gy <= Math.min(gh - 1, Math.floor(y1 / cell)); gy++) {
					for (let gx = Math.max(0, Math.floor(x0 / cell)); gx <= Math.min(gw - 1, Math.floor(x1 / cell)); gx++) {
						if (pointInPolygon(gx * cell + cell / 2, gy * cell + cell / 2, isl.pts)) {
							landMask[gy * gw + gx] = 1;
						}
					}
				}
			}
		}

		/* ---------- 12. 海洋波纹 ---------- */
		this.placeWaves(gw, gh, cell, landMask, rng, L_BG);

		/* ---------- 13. 罗盘与图例装饰 ---------- */
		if (gen.decor) {
			this.placeDecorations(gw, gh, cell, landMask, L_LABEL);
		}

		this.st.emit();
	}

	/* ============ 拖动国家后：在新位置重算边界 ============ */

	/** 建覆盖「基础画布 ∪ 全部给定环并集」的光栅网格（redivideCountry 用）：
	 *  原点对齐格子边界（≤ 内容范围）、四周各留 2 格余量；格子总数超预算时逐级加大格子（边界精度下降但不会卡死） */
	private fitContentGrid(rings: MapPoint[][]): { cell: number; gw: number; gh: number; ox: number; oy: number } {
		const doc = this.st.doc;
		let x0 = 0;
		let y0 = 0;
		let x1 = doc.canvasWidth;
		let y1 = doc.canvasHeight;
		for (const ring of rings) {
			for (const p of ring) {
				if (p.x < x0) x0 = p.x;
				if (p.y < y0) y0 = p.y;
				if (p.x > x1) x1 = p.x;
				if (p.y > y1) y1 = p.y;
			}
		}
		let cell = 5;
		let gw = 0;
		let gh = 0;
		let ox = 0;
		let oy = 0;
		const fit = (): void => {
			ox = Math.floor((x0 - cell * 2) / cell) * cell;
			oy = Math.floor((y0 - cell * 2) / cell) * cell;
			gw = Math.ceil((x1 + cell * 2 - ox) / cell);
			gh = Math.ceil((y1 + cell * 2 - oy) / cell);
		};
		fit();
		const CELL_BUDGET = 400000;
		while (gw * gh > CELL_BUDGET && cell < 1280) {
			cell *= 2;
			fit();
		}
		return { cell, gw, gh, ox, oy };
	}

	/**
	 * 把一个拖动到新位置的国家重新纳入划分（面积守恒语义）：
	 *  1. 各国填充多边形扫描线光栅化为格子归属表
	 *     （网格覆盖 基础画布 ∪ 所有国家多边形：拖出画布 → 网格随之扩张）
	 *  2. 被拖动国家旧格腾空；新位置格归它（重叠时优先于原属国）
	 *  3. 腾空的陆地区留作海洋、不由邻国接管（用户确认的语义）；邻国只在
	 *     与新位置实际重叠处让出接触边界。例外——短距离分离的「弹性接触」：
	 *     拖动距离 < elasticContactPx 时，腾空中与邻国相接的条带划给邻国
	 *     （边界弹性跟随、相接处不裂开）；≥ 阈值才让相接部分出现海洋
	 *  4. 被拖国家永不重提取（保留刚性平移的多边形，区域大小不变）；
	 *     格子集合有变化的其它国家重提轮廓、原位替换场景对象
	 *     （v0.4.26+ 海岸线对象已废：原「海岸线按并集重提」步骤移除）
	 * @param name 被拖动国家名
	 * @param oldPolys 拖动前该国所有多边形的 points（mousedown 时捕获）
	 * @returns ok=false 表示形状退化（无有效多边形），调用方应还原
	 */
	redivideCountry(name: string, oldPolys: MapPoint[][]): { ok: boolean; changed: number } {
		const doc = this.st.doc;
		const FREE = -2;

		// 1. 按国名分组填充多边形（岛屿不参与边界重算：随国家刚性移动）
		const polysOf = new Map<string, MapPoint[][]>();
		for (const o of doc.objects) {
			if (o.type === "polygon" && o.country && !o.island) {
				if (!polysOf.has(o.country)) polysOf.set(o.country, []);
				(polysOf.get(o.country) as MapPoint[][]).push(o.points);
			}
		}
		const names = Array.from(polysOf.keys());
		const kMoved = names.indexOf(name);
		if (kMoved < 0) return { ok: false, changed: 0 };

		// 2. 网格覆盖并集（基础画布 ∪ 所有国家多边形 ∪ 拖动前位置）：
		//    把国家拖出原画布时，网格随之扩张，边界重算不再局限于旧画布
		const allRings: MapPoint[][] = [];
		for (const rings of polysOf.values()) allRings.push(...rings);
		allRings.push(...oldPolys);
		const { cell, gw, gh, ox, oy } = this.fitContentGrid(allRings);
		const N = gw * gh;

		// 3. 光栅化各国（被拖动国家用捕获的旧位置 + 当前新位置分别处理）
		const owner = new Int32Array(N).fill(-1);
		const masks: Uint8Array[] = [];
		for (let k = 0; k < names.length; k++) {
			const mask = new Uint8Array(N);
			this.rasterizePolys(polysOf.get(names[k]), mask, gw, gh, cell, ox, oy);
			masks.push(mask);
			if (k !== kMoved) {
				for (let i = 0; i < N; i++) if (mask[i]) owner[i] = k;
			}
		}

		// 新位置格 → 被拖动国家主张
		const newMask = new Uint8Array(N);
		this.rasterizePolys(polysOf.get(name), newMask, gw, gh, cell, ox, oy);
		let newCount = 0;
		for (let i = 0; i < N; i++) if (newMask[i]) newCount++;
		if (newCount === 0) return { ok: false, changed: 0 }; // 退化形状（无有效多边形）

		// 4. 旧格腾空、新格归属
		const oldMask = new Uint8Array(N);
		this.rasterizePolys(oldPolys, oldMask, gw, gh, cell, ox, oy);
		const final = Int32Array.from(owner);
		for (let i = 0; i < N; i++) {
			if (oldMask[i]) final[i] = FREE;
			if (newMask[i]) final[i] = kMoved;
		}

		// 4.5 腾空区域处理：被拖国家让出的旧领地留作海洋、不被邻国接管
		//     （用户确认的语义）。例外——短距离分离的「弹性接触」：
		//     拖动距离 < 阈值时，腾空中与邻国相接的条带划给邻国
		//     （邻国边界弹性跟随、保持接触，相接部分不出现海洋）；
		//     面向开阔海洋的腾空格仍留作海洋。
		//     超过阈值则条带全部变海洋——相接部分此时才裂开。
		const dragDist = this.dragDistancePx(oldPolys, polysOf.get(name));
		const elasticPx = doc.elasticContactPx != null ? doc.elasticContactPx : ELASTIC_CONTACT_PX;
		if (dragDist < elasticPx) this.elasticContactFill(final, kMoved, gw, gh);

		// 6. 找出格子集合有变化的国家（无变化则保留刚拖动的刚性位移，不重采样）
		const changed: number[] = [];
		for (let k = 0; k < names.length; k++) {
			const m = masks[k];
			let diff = false;
			for (let i = 0; i < N; i++) {
				if ((m[i] ? 1 : 0) !== (final[i] === k ? 1 : 0)) {
					diff = true;
					break;
				}
			}
			if (diff) changed.push(k);
		}

		// 7. 重提有变化国家的轮廓，原位替换场景对象（保持绘制顺序）
		//    - 被拖动国家永不重提取：其最终格子恒等于刚性平移结果，重提取只会把
		//      同一轮廓重采样一遍、无谓地改变面积 → 保留刚平移的多边形
		//    - 其它国家：仅当领土确实被拖动国家的新位置压占（超过 sliver 级伪影
		//      阈值）时才重提取让出接触边界。生成期平滑多边形之间存在少量重叠，
		//      腾空/压占都会带来 0.x% 量级的格子差异；一律重提取会让邻国整条
		//      轮廓无谓抖动，故用阈值过滤（压占达百分级、sliver 仅千分位以下）。
		//      例外：弹性接触划入的格子（gained）非零时必须重提取——否则场景
		//      多边形盖不住归属网格里的接触条带
		const toWorld = (pts: MapPoint[]): MapPoint[] => pts.map((p) => ({ x: ox + p.x * cell, y: oy + p.y * cell }));
		const L_TERRAIN = this.layerId("layer_terrain");
		const reextract: number[] = [];
		for (let k = 0; k < names.length; k++) {
			if (k === kMoved) continue;
			let lost = 0;
			let gained = 0;
			let total = 0;
			for (let i = 0; i < N; i++) {
				if (masks[k][i]) {
					total++;
					if (newMask[i]) lost++;
				} else if (final[i] === k) gained++;
			}
			if (lost > Math.max(30, total * 0.005) || gained > 0) reextract.push(k);
		}
		for (const k of reextract) {
			const nm = names[k];
			const mask = new Uint8Array(N);
			for (let i = 0; i < N; i++) mask[i] = final[i] === k ? 1 : 0;

			// 贴身碎块合并进主体：逐碎块 BFS 桥接（只跨纯海洋格，不碰 FREE 腾空区/他国格——
			// 腾空留海洋语义不变）。只有真正能把碎块与主体连成一体的桥接格才划入本国；
			// 桥接不上的碎块（被被拖国家领土或腾空区隔开）原样保留为飞地，不删除。
			const rBridge = Math.min(6, Math.max(2, Math.round(20 / cell)));
			this.bridgeFragments(mask, final, gw, gh, rBridge);
			// 桥接格写回归属网格（海洋 → 本国），重提的轮廓才能跟上新形状
			for (let i = 0; i < N; i++) if (mask[i] && final[i] === -1) final[i] = k;

			// 碎块不再删除：仅滤掉单格噪点；也不再 slice(0,3) 截断——
			// 桥接不上的碎块保留为本国飞地（归属网格说了算，视觉必须一致）
			const contours = contourField(mask, gw, gh, 0.5)
				.map((c) => ({ pts: c, area: polygonArea(c) }))
				.filter((c) => c.area > 1)
				.sort((a, b) => b.area - a.area);
			const polys = contours.map((c) =>
				c.area <= 4
					? toWorld(c.pts) // 微小飞地：保留原始轮廓点，避免 chaikin 平滑把它磨成不可见小点
					: simplifyPolyline(chaikinSmooth(toWorld(c.pts), 2), 2),
			);

			// v0.4.26+ 用户要求「两个国家的边界线在接触部分使用相同的数据」＝接触边界共用被拖国家边缘：
			// 平滑后的轮廓顶点投影到被拖国家多边形边缘（接触边界的点直接取自该国边界数据）。
			// 取代两版旧方案：①格子量化+平滑内缩→缝隙；②mask 膨胀补缝→拉开后残留重叠（膨胀量永久留在邻国几何里）。
			// 放在平滑之后＝接触边严格落在被拖国家边缘上（不再被平滑拉回）；
			// 只在接触边缘附近生效（≤2 格）：海岸/开阔地顶点离被拖国家边缘远，不受影响。
			const aRings = polysOf.get(name) ?? [];
			for (const poly of polys) {
				for (const p of poly) {
					const q = this.projectToRings(p, aRings, 2 * cell);
					if (q) {
						p.x = q.x;
						p.y = q.y;
					}
				}
			}

			// 保留原对象的外观属性（图层/配色/描边）；岛屿对象不动，只取大陆块做样式原型
			const oldObjs = doc.objects.filter((o): o is MapPolygonObj => o.type === "polygon" && o.country === nm && !o.island);
			const proto = oldObjs[0];
			const firstIdx = proto ? doc.objects.indexOf(proto) : -1;
			const style = proto
				? { layerId: proto.layerId, fill: proto.fill, stroke: proto.stroke, strokeWidth: proto.strokeWidth }
				: {
						layerId: L_TERRAIN,
						fill: COUNTRY_COLORS[k % COUNTRY_COLORS.length],
						stroke: "none", // v0.4.25+ 应要求：国家色块无轮廓（与自动生成同口径）
						strokeWidth: 1.5,
					};

			// 岛屿随国家刚性移动（拖动时已平移），不参与重划重提取 → 原位保留
			doc.objects = doc.objects.filter((o) => !(o.type === "polygon" && o.country === nm && !o.island));
			if (!polys.length) {
				// 领土被完全挤占 → 同时移除其国名标注
				doc.objects = doc.objects.filter((o) => !(o.type === "text" && o.text === nm));
				continue;
			}
			const insertAt = firstIdx >= 0 ? Math.min(firstIdx, doc.objects.length) : doc.objects.length;
			const inserted: MapPolygonObj[] = polys.map((pts) => ({
				id: uid(),
				type: "polygon" as const,
				layerId: style.layerId,
				fill: style.fill,
				stroke: style.stroke,
				strokeWidth: style.strokeWidth,
				points: pts,
				country: nm,
			}));
			doc.objects.splice(insertAt, 0, ...inserted);
		}

		// v0.4.26+ 海岸线对象已废（海陆交界即海岸线）：原第 8 步「海岸线按并集重提」移除——
		// 腾空领地变海洋后国家色块边缘自然就是新海岸线，无需重提描边对象

		return { ok: true, changed: changed.length };
	}

	/**
	 * 拖动位移（世界像素）：新旧位置多边形顶点均值之差。
	 * 刚性平移下两多边形顶点一一对应，均值差恰好等于拖动向量。
	 */
	private dragDistancePx(oldPolys: MapPoint[][], newPolys: MapPoint[][] | undefined): number {
		const avg = (rings: MapPoint[][] | undefined): MapPoint | null => {
			let x = 0;
			let y = 0;
			let n = 0;
			for (const ring of rings || []) {
				for (const p of ring) {
					x += p.x;
					y += p.y;
					n++;
				}
			}
			return n ? { x: x / n, y: y / n } : null;
		};
		const a = avg(oldPolys);
		const b = avg(newPolys);
		if (!a || !b) return 0;
		return Math.hypot(a.x - b.x, a.y - b.y);
	}

	/**
	 * 短距离分离的「弹性接触」：把腾空的 FREE 格中与其它国家陆地相连的
	 * 部分划给该国（其边界弹性跟随拖动方向、与被拖国家保持接触，
	 * 相接部分不出现海洋）。面向开阔海洋的腾空格保持 FREE（海洋）。
	 * - BFS 源 = 其它国家的格子（被拖国家 kMoved 不作源：它保持刚性平移、
	 *   面积守恒，不收回自己的腾空领地——那会让它无中生有地扩张）
	 * - 只穿过 FREE 格扩展（8-邻接）：腾空条带整体跟随接触到的国家；
	 *   条带宽度 ≤ 拖动距离 < 阈值，不会 runaway
	 * - 仅在拖动距离 < 弹性阈值时由 redivideCountry 调用
	 */
	private elasticContactFill(final: Int32Array, kMoved: number, gw: number, gh: number): void {
		const N = gw * gh;
		const FREE = -2;
		const queue: number[] = [];
		for (let i = 0; i < N; i++) {
			if (final[i] >= 0 && final[i] !== kMoved) queue.push(i);
		}
		let head = 0;
		while (head < queue.length) {
			const c = queue[head++];
			const k = final[c];
			const cx = c % gw;
			const cy = (c - cx) / gw;
			for (let dy = -1; dy <= 1; dy++) {
				for (let dx = -1; dx <= 1; dx++) {
					if (!dx && !dy) continue;
					const nx = cx + dx;
					const ny = cy + dy;
					if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
					const ni = ny * gw + nx;
					if (final[ni] === FREE) {
						final[ni] = k;
						queue.push(ni);
					}
				}
			}
		}
	}

	/**
	 * 扫描线奇偶填充：把若干环（世界坐标）光栅化为 0/1 掩码。
	 * 每行求环边交点排序后成对填充区间，天然支持 hole 环与飞地（独立环）。
	 * 格子 (gx,gy) 覆盖世界区域 [ox+gx*cell, ox+(gx+1)*cell) × [oy+gy*cell, oy+(gy+1)*cell)。
	 */
	private rasterizePolys(polys: MapPoint[][] | undefined, mask: Uint8Array, gw: number, gh: number, cell: number, ox = 0, oy = 0): void {
		const edges: Array<{ ax: number; ay: number; bx: number; by: number }> = [];
		for (const ring of polys || []) {
			const n = ring.length;
			for (let i = 0, j = n - 1; i < n; j = i++) {
				const a = ring[j];
				const b = ring[i];
				if (a.y !== b.y) edges.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y });
			}
		}
		if (!edges.length) return;

		const xs: number[] = [];
		const half = cell / 2;
		for (let gy = 0; gy < gh; gy++) {
			const y = oy + gy * cell + half; // 格子中心
			xs.length = 0;
			for (const e of edges) {
				if (e.ay > y !== e.by > y) {
					xs.push(e.ax + ((y - e.ay) * (e.bx - e.ax)) / (e.by - e.ay));
				}
			}
			if (xs.length < 2) continue;
			xs.sort((p, q) => p - q);
			for (let s = 0; s + 1 < xs.length; s += 2) {
				const g0 = Math.max(0, Math.ceil((xs[s] - ox - half) / cell));
				const g1 = Math.min(gw - 1, Math.floor((xs[s + 1] - ox - half) / cell));
				for (let gx = g0; gx <= g1; gx++) mask[gy * gw + gx] = 1;
			}
		}
	}

	/**
	 * v0.4.26+ 接触边界共用数据：把点 p 投影到若干环的边缘（线段上最近点）。
	 * 距所有边缘都超过 maxDist 时返回 null（远离被拖国家边缘的海岸/开阔地顶点不投影）。
	 * 重划邻国的接触轮廓顶点经此落到被拖国家多边形边缘＝两国接触边界使用相同的数据。
	 */
	private projectToRings(p: MapPoint, rings: MapPoint[][], maxDist: number): MapPoint | null {
		let best: MapPoint | null = null;
		let bestD2 = maxDist * maxDist;
		for (const ring of rings) {
			const n = ring.length;
			for (let i = 0, j = n - 1; i < n; j = i++) {
				const ax = ring[j].x;
				const ay = ring[j].y;
				const ex = ring[i].x - ax;
				const ey = ring[i].y - ay;
				const len2 = ex * ex + ey * ey;
				if (len2 === 0) continue;
				let t = ((p.x - ax) * ex + (p.y - ay) * ey) / len2;
				t = Math.max(0, Math.min(1, t));
				const qx = ax + t * ex;
				const qy = ay + t * ey;
				const d2 = (p.x - qx) * (p.x - qx) + (p.y - qy) * (p.y - qy);
				if (d2 < bestD2) {
					bestD2 = d2;
					best = { x: qx, y: qy };
				}
			}
		}
		return best;
	}

	/**
	 * 贴身碎块桥接进主体（合并而非删除）：
	 * 对最大分量（主体）以外的每个碎块，在「纯海洋」格上 BFS 找一条到主体的
	 * 最短通路（4-邻接，长度 ≤ 2r）；找到则把通路格及其外扩一圈（仅海洋格）
	 * 划为本国陆地，碎块即与主体连成一体。
	 * - 只跨海洋格：不占他国格、被拖国家格、FREE（腾空→海洋）格——腾空留海洋语义不变
	 * - 桥接不上的碎块（被被拖国家领土或腾空区隔开）原样保留为飞地，不删除
	 * - 不做全量闭运算：那会无谓填充海岸线凹口、让邻国领土无故扩张
	 * 直接修改 mask（新增桥接格）；final 的写回由调用方负责。
	 */
	private bridgeFragments(mask: Uint8Array, final: Int32Array, gw: number, gh: number, r: number): void {
		const N = gw * gh;
		const budget = 2 * r;
		const lab = new Int32Array(N);
		const distArr = new Int32Array(N);
		const parent = new Int32Array(N);
		for (;;) {
			// 1. 连通分量（4-邻接）
			lab.fill(-1);
			const sizes: number[] = [];
			const compCells: number[][] = [];
			const stack: number[] = [];
			for (let i = 0; i < N; i++) {
				if (!mask[i] || lab[i] >= 0) continue;
				const id = sizes.length;
				sizes.push(0);
				compCells.push([]);
				stack.length = 0;
				stack.push(i);
				lab[i] = id;
				while (stack.length) {
					const c = stack.pop() as number;
					sizes[id]++;
					compCells[id].push(c);
					const cx = c % gw;
					if (cx > 0 && mask[c - 1] && lab[c - 1] < 0) {
						lab[c - 1] = id;
						stack.push(c - 1);
					}
					if (cx < gw - 1 && mask[c + 1] && lab[c + 1] < 0) {
						lab[c + 1] = id;
						stack.push(c + 1);
					}
					if (c >= gw && mask[c - gw] && lab[c - gw] < 0) {
						lab[c - gw] = id;
						stack.push(c - gw);
					}
					if (c + gw < N && mask[c + gw] && lab[c + gw] < 0) {
						lab[c + gw] = id;
						stack.push(c + gw);
					}
				}
			}
			if (sizes.length <= 1) return; // 已是一体，无需桥接（也不填充任何凹口）

			// 2. 主体 = 最大分量
			let mainId = 0;
			for (let id = 1; id < sizes.length; id++) if (sizes[id] > sizes[mainId]) mainId = id;

			// 3. 碎块按大小降序逐个尝试桥接到主体
			const fragIds: number[] = [];
			for (let id = 0; id < sizes.length; id++) if (id !== mainId) fragIds.push(id);
			fragIds.sort((a, b) => sizes[b] - sizes[a]);

			let bridged = false;
			for (const fid of fragIds) {
				const path = this.bfsBridgePath(compCells[fid], lab, mainId, mask, final, distArr, parent, gw, gh, budget);
				if (!path) continue;
				// 4. 桥接格 = 通路格 + 外扩一圈（仅海洋格）；写入 mask
				for (const c of path) {
					const cx = c % gw;
					for (let dy = -1; dy <= 1; dy++) {
						const ny = ((c - cx) / gw) + dy;
						if (ny < 0 || ny >= gh) continue;
						for (let dx = -1; dx <= 1; dx++) {
							const nx = cx + dx;
							if (nx < 0 || nx >= gw) continue;
							const ni = ny * gw + nx;
							if (final[ni] === -1) mask[ni] = 1; // 只把海洋格变陆地
						}
					}
				}
				bridged = true;
				break; // mask 已变化 → 重算分量，继续桥接其余碎块
			}
			if (!bridged) return; // 没有可桥接的碎块了
		}
	}

	/**
	 * 从碎块格子出发、只经「纯海洋」格的 BFS 最短通路，到达主体分量即返回
	 * （返回通路上的海洋格序列；不通或超出预算返回 null）。
	 */
	private bfsBridgePath(
		startCells: number[],
		lab: Int32Array,
		mainId: number,
		mask: Uint8Array,
		final: Int32Array,
		distArr: Int32Array,
		parent: Int32Array,
		gw: number,
		gh: number,
		budget: number,
	): number[] | null {
		distArr.fill(-1);
		const queue: number[] = [];
		for (const c of startCells) {
			if (distArr[c] < 0) {
				distArr[c] = 0;
				parent[c] = -1;
				queue.push(c);
			}
		}
		let head = 0;
		while (head < queue.length) {
			const c = queue[head++];
			const d = distArr[c];
			const cx = c % gw;
			const cy = (c - cx) / gw;
			for (let dir = 0; dir < 4; dir++) {
				const nx = cx + (dir === 0 ? 1 : dir === 1 ? -1 : 0);
				const ny = cy + (dir === 2 ? 1 : dir === 3 ? -1 : 0);
				if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
				const ni = ny * gw + nx;
				if (distArr[ni] >= 0) continue;
				if (lab[ni] === mainId) {
					// 到达主体：回溯通路上的海洋格（dist ≥ 1 的祖先链）
					const path: number[] = [];
					let cur = c;
					while (cur >= 0 && distArr[cur] > 0) {
						path.push(cur);
						cur = parent[cur];
					}
					path.reverse();
					return path;
				}
				if (d < budget && !mask[ni] && final[ni] === -1) {
					distArr[ni] = d + 1;
					parent[ni] = c;
					queue.push(ni);
				}
			}
		}
		return null;
	}

	/* ============ 生成辅助 ============ */

	/** 国名生成（前缀＋可选中缀＋后缀，源工程词库原样移植） */
	/**
	 * v0.4.26+ 国名命名（用户要求「生成国家时默认使用未命名；重复的未命名在后面加序号区分」）：
	 * 首个＝「未命名」、其后依次「未命名2」「未命名3」…（跳过已用名）；用过的名字登记进 used 集合。
	 * 生成（generate）与转正（promoteRegionToCountry）共用；旧随机译名词库已废。
	 */
	private nextCountryName(used: Set<string>): string {
		let name = "未命名";
		let i = 2;
		while (used.has(name)) {
			name = "未命名" + String(i);
			i++;
		}
		used.add(name);
		return name;
	}

	/** 城市名生成（字＋地貌＋可选后缀，源工程词库原样移植） */
	private cityName(rng: () => number): string {
		const a = ["银", "铁", "风", "霜", "火", "星", "月", "龙", "鹰", "雪", "阳", "暗"];
		const b = ["风", "河", "港", "关", "堡", "城", "湾", "谷", "岭", "原"];
		const c = ["诺", "利亚", "米亚", "多", "拉斯", "达尔", "姆", "西亚"];
		let name = a[Math.floor(rng() * a.length)] + b[Math.floor(rng() * b.length)];
		if (rng() > 0.5) name += c[Math.floor(rng() * c.length)];
		return name;
	}

	/** 在多边形内随机取点（包围盒拒绝采样 40 次，失败回退质心；城市放置用） */
	private randomPointInPolygon(poly: MapPoint[], rng: () => number): MapPoint | null {
		// 借 MapState.objBounds 求包围盒（合成探针对象只为复用几何，不进文档）
		const probe: MapPolygonObj = { type: "polygon", id: "", layerId: "", points: poly, fill: "", stroke: "", strokeWidth: 0 };
		const b = this.st.objBounds(probe);
		if (!b) return null;
		for (let tries = 0; tries < 40; tries++) {
			const x = b.x0 + rng() * (b.x1 - b.x0);
			const y = b.y0 + rng() * (b.y1 - b.y0);
			if (pointInPolygon(x, y, poly)) return { x, y };
		}
		return polygonCentroid(poly);
	}

	/** 放置山脉：高海拔陆地格洗牌后按间距铺开，每峦 2–4 峰 */
	private placeMountains(height: Float32Array, gw: number, gh: number, cell: number, landMask: Uint8Array, seaLevel: number, rng: () => number, layerId: string): void {
		const placed: MapPoint[] = [];
		const target = 25 + Math.floor(rng() * 25);

		// 收集高海拔陆地格（隔行采样即可，山脉本就稀疏）
		const highCells: Array<{ gx: number; gy: number }> = [];
		for (let gy = 2; gy < gh - 2; gy += 2) {
			for (let gx = 2; gx < gw - 2; gx += 2) {
				const i = gy * gw + gx;
				if (landMask[i] && height[i] > seaLevel + 0.12) highCells.push({ gx, gy });
			}
		}
		// shuffle
		for (let i = highCells.length - 1; i > 0; i--) {
			const j = Math.floor(rng() * (i + 1));
			const t = highCells[i];
			highCells[i] = highCells[j];
			highCells[j] = t;
		}

		for (const hc of highCells) {
			if (placed.length >= target) break;
			const x = hc.gx * cell;
			const y = hc.gy * cell;
			// 避免重叠
			let ok = true;
			for (const p of placed) {
				if (dist(x, y, p.x, p.y) < 28) {
					ok = false;
					break;
				}
			}
			if (!ok) continue;
			placed.push({ x, y });
			// 每个山峦画 2–4 个峰
			const peaks = 2 + Math.floor(rng() * 3);
			for (let k = 0; k < peaks; k++) {
				this.st.addObject({
					type: "mountain",
					layerId,
					x: x + (rng() - 0.5) * 30,
					y: y + (rng() - 0.5) * 20,
					size: 8 + rng() * 8,
					stroke: "#5a4a35",
				});
			}
		}
	}

	/** 放置河流：高海拔起点沿梯度下降走到海（局部最低点/入海/超长即止），简化后成 path */
	private placeRivers(height: Float32Array, gw: number, gh: number, cell: number, landMask: Uint8Array, seaLevel: number, rng: () => number, layerId: string): void {
		const nRivers = 3 + Math.floor(rng() * 4);

		for (let r = 0; r < nRivers; r++) {
			// 找高海拔起点
			let start: { gx: number; gy: number } | null = null;
			for (let tries = 0; tries < 200; tries++) {
				const gx = Math.floor(rng() * gw);
				const gy = Math.floor(rng() * gh);
				const i = gy * gw + gx;
				if (landMask[i] && height[i] > seaLevel + 0.15) {
					start = { gx, gy };
					break;
				}
			}
			if (!start) continue;

			// 沿梯度下降走
			const path: MapPoint[] = [{ x: start.gx * cell, y: start.gy * cell }];
			let gx = start.gx;
			let gy = start.gy;
			const step = 3 + Math.floor(rng() * 4);

			for (let s = 0; s < 300; s++) {
				let lowest = { gx, gy, h: height[gy * gw + gx] };
				for (let dy = -1; dy <= 1; dy++) {
					for (let dx = -1; dx <= 1; dx++) {
						if (dx === 0 && dy === 0) continue;
						const nx = gx + dx;
						const ny = gy + dy;
						if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
						const h = height[ny * gw + nx];
						if (h < lowest.h) lowest = { gx: nx, gy: ny, h };
					}
				}
				if (lowest.h >= height[gy * gw + gx]) break; // 局部最低点（湖泊/源头）
				gx = lowest.gx;
				gy = lowest.gy;
				path.push({ x: gx * cell, y: gy * cell });

				if (!landMask[gy * gw + gx]) break; // 入海
				if (path.length > step * 60) break;
			}

			if (path.length < 8) continue;

			// 简化（描边用 RIVER_COLOR：md 序列化据此识别「河流」前缀）
			const simplified = simplifyPolyline(path, 2);
			this.st.addObject({
				type: "path",
				layerId,
				points: simplified,
				closed: false,
				fill: "none",
				stroke: RIVER_COLOR,
				strokeWidth: 1.5 + rng() * 1.5,
			});
		}
	}

	/** 放置海洋波纹：靠近陆地边缘的海格上撒装饰（背景层） */
	private placeWaves(gw: number, gh: number, cell: number, landMask: Uint8Array, rng: () => number, layerId: string): void {
		const target = 40;
		let placed = 0;
		let tries = 0;

		while (placed < target && tries < 2000) {
			tries++;
			const gx = Math.floor(rng() * gw);
			const gy = Math.floor(rng() * gh);
			if (landMask[gy * gw + gx]) continue;
			// 靠近陆地边缘的海洋才画波纹
			let nearLand = false;
			for (let dy = -4; dy <= 4 && !nearLand; dy++) {
				for (let dx = -4; dx <= 4 && !nearLand; dx++) {
					const nx = gx + dx;
					const ny = gy + dy;
					if (nx >= 0 && ny >= 0 && nx < gw && ny < gh && landMask[ny * gw + nx]) {
						nearLand = true;
					}
				}
			}
			if (!nearLand) continue;
			placed++;
			this.st.addObject({
				type: "wave",
				layerId,
				x: gx * cell,
				y: gy * cell,
				size: 8 + rng() * 6,
				stroke: "rgba(100,115,130,0.4)",
			});
		}
	}

	/**
	 * 放置罗盘与图例装饰。
	 * 罗盘：优先三角部候选区随机撒点找全海圆盘，找不到全图粗扫描取陆地侵入最少处
	 * （装饰层允许轻微压盖，严重覆盖才放弃）；图例：避开罗盘、按「陆地覆盖＋与罗盘
	 * 重叠惩罚」评分选址。两处选址都用 Math.random（与源工程一致，装饰无需可复现）。
	 */
	private placeDecorations(gw: number, gh: number, cell: number, landMask: Uint8Array, layerId: string): void {
		const W = gw * cell;
		const H = gh * cell;

		// 检查以 (gx,gy) 为圆心、半径 r 格的圆形区域是否全是海洋
		const seaAreaFree = (gx: number, gy: number, r: number): boolean => {
			if (gx - r < 1 || gy - r < 1 || gx + r >= gw - 1 || gy + r >= gh - 1) return false;
			for (let dy = -r; dy <= r; dy++) {
				for (let dx = -r; dx <= r; dx++) {
					if (dx * dx + dy * dy > r * r) continue;
					if (landMask[(gy + dy) * gw + gx + dx]) return false;
				}
			}
			return true;
		};

		// 罗盘：优先角部，找不到则全图扫描，选陆地覆盖最少的海洋位置
		const compassR = 85;
		const compassRad = Math.ceil((compassR * 1.3) / cell);
		const findSeaSpot = (x0: number, x1: number, y0: number, y1: number, r: number): { x: number; y: number } | null => {
			for (let t = 0; t < 200; t++) {
				const gx = Math.round(x0 + Math.random() * (x1 - x0));
				const gy = Math.round(y0 + Math.random() * (y1 - y0));
				if (seaAreaFree(gx, gy, r)) return { x: gx * cell, y: gy * cell };
			}
			return null;
		};
		let compassSpot =
			findSeaSpot(gw * 0.68, gw * 0.88, gh * 0.66, gh * 0.86, compassRad) ||
			findSeaSpot(gw * 0.12, gw * 0.32, gh * 0.66, gh * 0.86, compassRad) ||
			findSeaSpot(gw * 0.68, gw * 0.88, gh * 0.14, gh * 0.34, compassRad);
		if (!compassSpot) {
			// 全图粗扫描：统计每个候选点的陆地侵入格数，取最少者
			let bestLand = Infinity;
			for (let gy = compassRad + 1; gy < gh - compassRad - 1; gy += 2) {
				for (let gx = compassRad + 1; gx < gw - compassRad - 1; gx += 2) {
					let n = 0;
					for (let dy = -compassRad; dy <= compassRad && n < bestLand; dy += 2) {
						for (let dx = -compassRad; dx <= compassRad; dx += 2) {
							if (dx * dx + dy * dy > compassRad * compassRad) continue;
							if (landMask[(gy + dy) * gw + gx + dx]) n++;
						}
					}
					if (n < bestLand) {
						bestLand = n;
						compassSpot = { x: gx * cell, y: gy * cell };
					}
				}
			}
			// 罗盘是装饰层，允许轻微压盖；只有被陆地严重覆盖时才放弃
			const discCells = Math.PI * compassRad * compassRad;
			if (compassSpot && bestLand > discCells * 0.05) compassSpot = null;
		}
		if (compassSpot) {
			this.st.addObject({
				type: "compass",
				layerId,
				x: compassSpot.x,
				y: compassSpot.y,
				size: compassR,
			});
		}

		// 图例：避开罗盘所在角，在其余角部区域选陆地覆盖最少的位置
		// （图例底板不透明，允许少量压盖；旧地图的图例框本来就常压在陆地上）
		const legendW = 200;
		const legendH = legendBoxSize(legendEntries(this.st.doc.layers, this.st.doc.objects)).h;
		const rx = Math.ceil(legendW / cell / 2) + 1;
		const ry = Math.ceil(legendH / cell / 2) + 1;
		const landInRect = (gx: number, gy: number): number => {
			let n = 0;
			for (let dy = -ry; dy <= ry; dy++) {
				const yy = clamp(gy + dy, 0, gh - 1);
				for (let dx = -rx; dx <= rx; dx++) {
					if (landMask[yy * gw + clamp(gx + dx, 0, gw - 1)]) n++;
				}
			}
			return n;
		};
		const areas = !compassSpot
			? [[0.06, 0.36, 0.64, 0.9], [0.64, 0.94, 0.64, 0.9], [0.64, 0.94, 0.1, 0.36], [0.06, 0.36, 0.1, 0.36]]
			: compassSpot.x > W / 2
				? [[0.06, 0.36, 0.64, 0.9], [0.06, 0.36, 0.1, 0.36], [0.64, 0.94, 0.1, 0.36], [0.64, 0.94, 0.64, 0.9]]
				: [[0.64, 0.94, 0.64, 0.9], [0.64, 0.94, 0.1, 0.36], [0.06, 0.36, 0.1, 0.36], [0.06, 0.36, 0.64, 0.9]];
		// 评分选址：陆地覆盖越少越好；与罗盘重叠则严厉惩罚
		// （罗盘可能因全图扫描落在任意位置，不能只靠「避开所在角」）
		const legendCx = compassSpot ? compassSpot.x : -1e9;
		const legendCy = compassSpot ? compassSpot.y : -1e9;
		const legendMinDist = compassR + Math.hypot(legendW, legendH) / 2 + 20;
		let legendSpot: { x: number; y: number } | null = null;
		let bestScore = Infinity;
		for (const [a, b, c, d] of areas) {
			for (let t = 0; t < 150; t++) {
				const gx = Math.round(gw * (a + Math.random() * (b - a)));
				const gy = Math.round(gh * (c + Math.random() * (d - c)));
				const wx = gx * cell;
				const wy = gy * cell;
				const overlapPenalty = dist(wx, wy, legendCx, legendCy) < legendMinDist ? 1e6 : 0;
				const score = landInRect(gx, gy) + overlapPenalty;
				if (score < bestScore) {
					bestScore = score;
					legendSpot = { x: wx - legendW / 2, y: wy - legendH / 2 };
					if (score === 0) break;
				}
			}
			if (bestScore === 0) break;
		}
		if (legendSpot) {
			legendSpot.x = clamp(legendSpot.x, 30, W - legendW - 30);
			legendSpot.y = clamp(legendSpot.y, 30, H - legendH - 30);
			this.st.addObject({
				type: "legend",
				layerId,
				x: legendSpot.x,
				y: legendSpot.y,
			});
		}
	}

	/* ============ 手绘区域转正 ============ */

	/**
	 * 手绘「国家」类型区域画完后（或属性面板把区域改成「国家」时），立即转正为正式国家
	 * （与自动生成国家同等待遇）：
	 *  - 分配不重复的国名（避开现有国家），国家配色填充（优先未被占用的颜色）
	 *  - 移除区域标记（region/label/dash/hand），描边规范为国家色块样式；
	 *    自由区域的 path 类型就地提升为 polygon（才能参与国家体系）
	 *  - 在质心上方添加国名文字标注（随国家拖动、双击可改）
	 * 之后该区域完整参与国家计算：选择工具可整体拖动（面积守恒＋边界重算）、
	 * 拖动置顶 z-order、图例按国家聚合显示。
	 * 就地变更（不替换数组元素）：调用方（工具/属性面板）持有对象引用。
	 */
	promoteRegionToCountry(obj: MapObject): string {
		const doc = this.st.doc;
		const existingNames = new Set<string>();
		const usedFills = new Set<string>();
		for (const o of doc.objects) {
			if (o.type === "polygon" && o.country) {
				existingNames.add(o.country);
				if (o.fill && o.fill !== "none") usedFills.add(o.fill);
			}
		}
		// v0.4.26+ 转正国名（用户要求）＝默认「未命名」、重复加序号（与生成同一命名函数；旧随机译名已废）
		const name = this.nextCountryName(existingNames);
		const color = COUNTRY_COLORS.find((c) => !usedFills.has(c)) || COUNTRY_COLORS[existingNames.size % COUNTRY_COLORS.length];

		// 转正：path → polygon、去掉区域/手绘标记、国家色块样式。
		// 判别类型的就地变更超出 TS 收窄能力，path/polygon 字段兼容（points/id/layerId 共用），断言接管。
		let poly: MapPolygonObj;
		if (obj.type === "polygon") {
			poly = obj;
		} else if (obj.type === "path") {
			poly = obj as unknown as MapPolygonObj;
			poly.type = "polygon";
			Reflect.deleteProperty(poly, "closed");
			Reflect.deleteProperty(poly, "hand");
			Reflect.deleteProperty(poly, "smoothed");
		} else {
			return ""; // 非区域对象（调用方保证入参为 path/polygon；兜底不改）
		}
		poly.region = undefined;
		poly.label = undefined;
		poly.dash = null;
		poly.fill = color;
		poly.stroke = "none"; // v0.4.25+ 应要求：国家色块无轮廓（与自动生成同口径）
		poly.strokeWidth = 1.5;
		poly.country = name;

		// 国名标注（与自动生成国家同样式：质心上方 30px）
		const L_LABEL = this.layerId("layer_label");
		const c = polygonCentroid(poly.points);
		this.st.addObject({
			type: "text",
			layerId: L_LABEL,
			x: c.x,
			y: c.y - 30,
			text: name,
			fontSize: 22,
			fill: "#3d3226",
			halo: true,
			align: "center",
		});
		return name;
	}

	/**
	 * v0.4.26+ 国家降级为区域（用户反馈「类型改成国家后无法再修改类型」＝promoteRegionToCountry 的逆操作）：
	 *  选中多边形去掉国家/岛屿标记（**只降级选中的这一块**——同国其它色块/岛屿不受影响）、
	 *  套用目标区域类型样式（region/dash/fill/stroke＝none/strokeWidth，与绘制同口径）；
	 *  该国**不再有任何其它色块**时顺带删除国名标注（恰等于国名的文字；用户改名过的文字是另一对象、不误删）。
	 * 就地变更、不压撤销栈（调用方先 pushUndo）。返回 false＝入参不是带国家标记的多边形。
	 */
	demoteCountryToRegion(obj: MapObject, target: RegionType): boolean {
		if (obj.type !== "polygon" || !obj.country) return false;
		const name = obj.country;
		// 国名标注只在「该国最后一块色块被降级」时删除（多块国家降级其中一块＝国还在、标注保留）
		const hasOthers = this.st.doc.objects.some((o) => o !== obj && o.type === "polygon" && o.country === name);
		if (!hasOthers) {
			this.st.doc.objects = this.st.doc.objects.filter((o) => !(o.type === "text" && o.text === name));
		}
		obj.country = undefined;
		obj.island = undefined;
		obj.attached = undefined; // v0.4.26+ 归属标注随降级清除（残留会落盘无主的「标记=归属」）
		obj.region = target.id;
		obj.label = undefined;
		obj.dash = target.dash;
		obj.fill = target.fill;
		obj.stroke = "none"; // v0.4.25+ 应要求：区域形状无边界轮廓（与绘制同口径）
		obj.strokeWidth = target.strokeWidth;
		return true;
	}

	/**
	 * v0.4.26+ 国名标注自愈（用户要求「如果地图上没有某个国家的名字的文字，就在国家的中心靠上的位置创建一个」）：
	 * 扫描全部国家（带 country 标记的多边形；归属标注块 attached 不算国家）——某国名缺对应文字标注
	 * （名字被橡皮擦/Delete 删掉、或旧地图数据本就缺失）时，在该国**主体色块（大陆优先、面积最大）
	 * 质心上方 30px** 补建一条，样式与自动生成/转正完全一致。返回补建条数（0＝所有国家都有名字；
	 * 调用方据此决定是否 render/落盘）。addObject 不压撤销栈——载入后自愈属一致性修复、不是用户手势。
	 */
	ensureCountryLabels(): number {
		const st = this.st;
		let created = 0;
		const seen = new Set<string>();
		for (const o of st.doc.objects) {
			if (o.type !== "polygon" || !o.country || o.attached) continue;
			const name = o.country;
			if (seen.has(name)) continue;
			seen.add(name);
			if (st.doc.objects.some((t) => t.type === "text" && t.text === name)) continue; // 已有名字文字
			// 国家色块（归属标注除外）：大陆（非岛屿）优先、取面积最大者的质心
			const polys = st.doc.objects.filter((p): p is MapPolygonObj => p.type === "polygon" && p.country === name && !p.attached);
			if (!polys.length) continue;
			const mainland = polys.filter((p) => !p.island);
			const pool = mainland.length ? mainland : polys;
			let main = pool[0];
			for (const p of pool) if (polygonArea(p.points) > polygonArea(main.points)) main = p;
			const c = polygonCentroid(main.points);
			st.addObject({
				type: "text",
				layerId: this.layerId("layer_label"),
				x: c.x,
				y: c.y - 30,
				text: name,
				fontSize: 22,
				fill: "#3d3226",
				halo: true,
				align: "center",
			});
			created++;
		}
		return created;
	}
}