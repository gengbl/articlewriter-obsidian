// v0.4.25+ 世界地图面板：纯函数工具库测试（map_utils）——随机源确定性/几何/折线处理/曲折化。
import test from "node:test";
import assert from "node:assert/strict";

import {
	chaikinOpen,
	chaikinSmooth,
	clamp,
	deepClone,
	dist,
	distToSegment,
	lerp,
	makeRng,
	mountainGeometry,
	PerlinNoise,
	pointInPolygon,
	polygonArea,
	polygonCentroid,
	regionizePath,
	resamplePolyline,
	riverizePath,
	simplifyClosedRing,
	simplifyPolyline,
	uid,
	type Pt,
} from "./map_utils";

void test("makeRng：同种子同序列、异种子异序列；值域 [0,1)", () => {
	const a = makeRng(0.42);
	const b = makeRng(0.42);
	for (let i = 0; i < 50; i++) {
		const va = a();
		assert.equal(va, b());
		assert.ok(va >= 0 && va < 1);
	}
	const seqA: number[] = [];
	const seqC: number[] = [];
	const d = makeRng(0.42);
	const e = makeRng(0.77);
	for (let i = 0; i < 5; i++) {
		seqA.push(d());
		seqC.push(e());
	}
	assert.notDeepEqual(seqA, seqC);
});

void test("PerlinNoise：同种子噪声一致；fbm 值域 [0,1]", () => {
	const n1 = new PerlinNoise(0.5);
	const n2 = new PerlinNoise(0.5);
	for (let i = 0; i < 30; i++) {
		const x = i * 0.37;
		const y = i * 0.61;
		assert.equal(n1.noise2d(x, y), n2.noise2d(x, y));
		assert.ok(n1.noise2d(x, y) >= -1 && n1.noise2d(x, y) <= 1);
		const f = n1.fbm(x, y);
		assert.ok(f >= 0 && f <= 1);
	}
	const n3 = new PerlinNoise(0.1);
	assert.notEqual(n1.noise2d(1.5, 2.5), n3.noise2d(1.5, 2.5));
});

void test("dist/distToSegment：垂距与端点距", () => {
	assert.equal(dist(0, 0, 3, 4), 5);
	assert.equal(distToSegment(1, 1, 0, 0, 2, 0), 1); // (1,1) 到 x 轴线段
	assert.equal(distToSegment(5, 0, 0, 0, 2, 0), 3); // 投影落线段外→取端点
	assert.equal(distToSegment(1, 1, 1, 1, 1, 1), 0); // 退化线段＝点距
});

void test("pointInPolygon：射线法内外判定", () => {
	const sq: Pt[] = [
		{ x: 0, y: 0 },
		{ x: 10, y: 0 },
		{ x: 10, y: 10 },
		{ x: 0, y: 10 },
	];
	assert.ok(pointInPolygon(5, 5, sq));
	assert.ok(!pointInPolygon(15, 5, sq));
	assert.ok(!pointInPolygon(-1, -1, sq));
	// 凹多边形（L 形）的凹陷外侧
	const lShape: Pt[] = [
		{ x: 0, y: 0 },
		{ x: 10, y: 0 },
		{ x: 10, y: 5 },
		{ x: 5, y: 5 },
		{ x: 5, y: 10 },
		{ x: 0, y: 10 },
	];
	assert.ok(pointInPolygon(2, 2, lShape));
	assert.ok(!pointInPolygon(8, 8, lShape)); // 缺口处
});

void test("polygonArea：绕向无关取绝对值", () => {
	const sq: Pt[] = [
		{ x: 0, y: 0 },
		{ x: 2, y: 0 },
		{ x: 2, y: 2 },
		{ x: 0, y: 2 },
	];
	const rev: Pt[] = [...sq].reverse();
	assert.equal(polygonArea(sq), 4);
	assert.equal(polygonArea(rev), 4);
});

void test("polygonCentroid：正方形＝几何中心；退化＝顶点平均", () => {
	const sq: Pt[] = [
		{ x: 0, y: 0 },
		{ x: 4, y: 0 },
		{ x: 4, y: 4 },
		{ x: 0, y: 4 },
	];
	const c = polygonCentroid(sq);
	assert.ok(Math.abs(c.x - 2) < 1e-9);
	assert.ok(Math.abs(c.y - 2) < 1e-9);
	// 共线（面积 0）→ 顶点平均
	const line: Pt[] = [
		{ x: 0, y: 0 },
		{ x: 2, y: 0 },
		{ x: 4, y: 0 },
	];
	const lc = polygonCentroid(line);
	assert.equal(lc.x, 2);
	assert.equal(lc.y, 0);
});

void test("simplifyPolyline：容差内的抖动被抹平为端点连线", () => {
	const pts: Pt[] = [
		{ x: 0, y: 0 },
		{ x: 10, y: 0.3 },
		{ x: 20, y: -0.2 },
		{ x: 30, y: 0 },
	];
	const out = simplifyPolyline(pts, 1.5);
	assert.equal(out.length, 2);
	assert.deepEqual(out[0], pts[0]);
	assert.deepEqual(out[out.length - 1], pts[pts.length - 1]);
	// 大容差不过度简化：明显折线保留拐点
	const zig: Pt[] = [
		{ x: 0, y: 0 },
		{ x: 10, y: 50 },
		{ x: 20, y: 0 },
	];
	assert.equal(simplifyPolyline(zig, 1).length, 3);
	assert.equal(simplifyPolyline(pts.slice(0, 2), 1.5).length, 2); // ≤2 点原样
});

void test("simplifyClosedRing：闭环简化剥重复尾点；过强返回 null；≤3 点原样", () => {
	// 正方形环（不存重复首点）＋每边中点抖动＝8 点
	const sq: Pt[] = [
		{ x: 0, y: 0 },
		{ x: 10, y: 0.2 },
		{ x: 20, y: 0 },
		{ x: 20.1, y: 10 },
		{ x: 20, y: 20 },
		{ x: 10, y: 19.8 },
		{ x: 0, y: 20 },
		{ x: -0.1, y: 10 },
	];
	const light = simplifyClosedRing(sq, 0.5);
	assert.ok(light);
	assert.ok(light.length < sq.length && light.length >= 4); // 轻度：抹平抖动、保留转角
	assert.deepEqual(light[0], sq[0]);
	// 尾点不得与首点重复（环语义）
	const lastP = light[light.length - 1];
	assert.ok(!(lastP.x === sq[0].x && lastP.y === sq[0].y));
	// 深度容差（对角线量级）＝简化过强 → null
	assert.equal(simplifyClosedRing(sq, 30), null);
	// 零容差＝原样（不动点）
	const zero = simplifyClosedRing(sq, 0);
	assert.ok(zero);
	assert.equal(zero.length, sq.length);
	// ≤3 点原样返回（无可简）
	const tri: Pt[] = [
		{ x: 0, y: 0 },
		{ x: 10, y: 0 },
		{ x: 0, y: 10 },
	];
	assert.deepEqual(simplifyClosedRing(tri, 5), tri);
});

void test("chaikinOpen：保留首尾端点、迭代加长；点不足不动", () => {
	const pts: Pt[] = [
		{ x: 0, y: 0 },
		{ x: 10, y: 0 },
		{ x: 20, y: 0 },
	];
	const out = chaikinOpen(pts, 2);
	assert.deepEqual(out[0], pts[0]);
	assert.deepEqual(out[out.length - 1], pts[2]);
	assert.equal(out.length, 12); // 每轮长度＝2＋2(n−1)：3→6→12
	assert.equal(chaikinOpen(pts.slice(0, 2), 2).length, 2); // <3 点原样返回
});

void test("chaikinSmooth：闭合环绕、每迭代点数翻倍（无端点保留语义）", () => {
	const tri: Pt[] = [
		{ x: 0, y: 0 },
		{ x: 10, y: 0 },
		{ x: 5, y: 10 },
	];
	const out1 = chaikinSmooth(tri, 1);
	assert.equal(out1.length, 6);
	const out2 = chaikinSmooth(tri, 2);
	assert.equal(out2.length, 12);
	// 平滑后面积收缩但仍在原点集凸包内（不飞点）
	for (const p of out2) {
		assert.ok(p.x >= -1 && p.x <= 11);
		assert.ok(p.y >= -1 && p.y <= 11);
	}
});

void test("resamplePolyline：等弧长采样且首尾端点保留", () => {
	const pts: Pt[] = [];
	for (let i = 0; i <= 10; i++) pts.push({ x: i * 10, y: 0 }); // 100px 直线
	const out = resamplePolyline(pts, 25);
	assert.deepEqual(out[0], { x: 0, y: 0 });
	assert.deepEqual(out[out.length - 1], { x: 100, y: 0 });
	for (let i = 1; i < out.length; i++) {
		const step = out[i].x - out[i - 1].x;
		assert.ok(step <= 25 + 1e-9);
	}
	assert.equal(resamplePolyline([{ x: 0, y: 0 }], 5).length, 1); // <2 点原样
});

void test("riverizePath：短线不处理；长线重采样蜿蜒且端点基本固定", () => {
	const short: Pt[] = [
		{ x: 0, y: 0 },
		{ x: 10, y: 0 },
		{ x: 20, y: 0 },
	];
	assert.equal(riverizePath(short).length, 3); // 总长 20 < 60 → 原样

	const long: Pt[] = [];
	for (let i = 0; i <= 20; i++) long.push({ x: i * 20, y: 0 }); // 400px
	const out = riverizePath(long, { amp: 9, step: 12 });
	assert.ok(out.length > long.length);
	// 端点淡出到 0：首尾几乎不动
	assert.ok(Math.abs(out[0].y) < 0.01 && Math.abs(out[0].x) < 0.01);
	const last = out[out.length - 1];
	assert.ok(Math.abs(last.y) < 0.01 && Math.abs(last.x - 400) < 0.01);
	// 蜿蜒幅度受 amp 约束（法向偏移 ≤ amp*1.0 量级）
	for (const p of out) assert.ok(Math.abs(p.y) <= 9 * 1.5 + 1e-6);
});

void test("regionizePath：短周长不处理；长环重采样后仍闭合连续", () => {
	const small: Pt[] = [
		{ x: 0, y: 0 },
		{ x: 10, y: 0 },
		{ x: 5, y: 10 },
	];
	assert.equal(regionizePath(small).length, 3); // 周长 ~37 < 120 → 原样

	// 大圆环（周长 ~628）：输出点数＝round(周长/step)
	const big: Pt[] = [];
	for (let i = 0; i < 64; i++) {
		const a = (i / 64) * Math.PI * 2;
		big.push({ x: 100 + Math.cos(a) * 100, y: 100 + Math.sin(a) * 100 });
	}
	const out = regionizePath(big, { amp: 6.5, step: 12 });
	assert.equal(out.length, Math.max(3, Math.round(regionPerimeter(big) / 12)));
	for (const p of out) {
		const r = Math.hypot(p.x - 100, p.y - 100);
		assert.ok(r > 100 - 6.5 * 1.2 - 1e-6 && r < 100 + 6.5 * 1.2 + 1e-6); // 偏移受 amp 约束
	}
});

function regionPerimeter(pts: Pt[]): number {
	let total = 0;
	for (let i = 0; i < pts.length; i++) {
		const a = pts[i];
		const b = pts[(i + 1) % pts.length];
		total += dist(a.x, a.y, b.x, b.y);
	}
	return total;
}

void test("uid：前缀＋唯一性", () => {
	const a = uid("layer");
	const b = uid("layer");
	assert.notEqual(a, b);
	assert.ok(a.startsWith("layer_"));
	assert.ok(uid().startsWith("obj_"));
});

void test("clamp/lerp/deepClone：夹取/插值/深拷贝隔离", () => {
	assert.equal(clamp(5, 0, 3), 3);
	assert.equal(clamp(-5, 0, 3), 0);
	assert.equal(clamp(2, 0, 3), 2);
	assert.equal(lerp(0, 10, 0.25), 2.5);
	const src = { a: 1, nested: { b: [1, 2, 3] } };
	const cp = deepClone(src);
	cp.nested.b.push(4);
	cp.a = 99;
	assert.equal(src.a, 1);
	assert.equal(src.nested.b.length, 3);
});

void test("mountainGeometry：雪顶山峰四部件几何不变量（v0.4.26+「山更漂亮的形状」）", () => {
	const s = 14;
	const g = mountainGeometry(s);
	const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9;
	// 轮廓三角＝[左基点, 主峰, 右基点]
	assert.equal(g.silhouette.length, 3);
	assert.ok(near(g.silhouette[0].x, -s) && near(g.silhouette[0].y, 0.6 * s));
	assert.ok(near(g.silhouette[1].x, 0) && near(g.silhouette[1].y, -0.9 * s));
	assert.ok(near(g.silhouette[2].x, s) && near(g.silhouette[2].y, 0.6 * s));
	// 阴影面＝[主峰, 山脊脚(右坡内), 右基点]
	assert.equal(g.shadow.length, 3);
	assert.ok(near(g.shadow[0].x, 0) && near(g.shadow[0].y, -0.9 * s));
	assert.ok(g.shadow[1].x > 0 && g.shadow[1].x < s && near(g.shadow[1].y, 0.6 * s));
	// 雪顶＝[主峰, 左雪线, …锯齿雪舌, 右雪线]；雪线两端 y 相同、x 对称；中间锯齿交替上下
	assert.equal(g.snow.length, 8);
	assert.ok(near(g.snow[0].x, 0) && near(g.snow[0].y, -0.9 * s));
	assert.ok(near(g.snow[1].x, -g.snow[7].x) && near(g.snow[1].y, g.snow[7].y));
	assert.ok(g.snow[1].y > -0.9 * s && g.snow[1].y < 0);
	// 雪线端点恰落两坡上：左坡 x = −s＋t·s，t=(y−0.6s)/(−1.5s)（hw=0.367s 为三位小数取整→容差 0.01s）
	const t = (g.snow[1].y - 0.6 * s) / (-1.5 * s);
	assert.ok(Math.abs(-(1 - t) * s - g.snow[1].x) < 0.01 * s);
	// 山脊线＝[主峰, 山脊脚]（与阴影面共用顶点）
	assert.equal(g.ridge.length, 2);
	assert.ok(near(g.ridge[0].x, g.shadow[0].x) && near(g.ridge[0].y, g.shadow[0].y));
	assert.ok(near(g.ridge[1].x, g.shadow[1].x) && near(g.ridge[1].y, g.shadow[1].y));
});
