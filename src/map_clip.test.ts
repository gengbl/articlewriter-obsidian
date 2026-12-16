// v0.4.25+ 多边形裁剪纯函数测试（map_clip.polygonDifference＝Greiner–Hormann 差）：
// 部分重叠的精确顶点、相离/包含＝原样返回（引用相同）、顺逆时针规整、十字形多交点、咬痕不深入 clip。
import test from "node:test";
import assert from "node:assert/strict";

import { eraseStampClip, polygonDifference } from "./map_clip";
import { pointInPolygon } from "./map_utils";
import type { MapPoint } from "./map_types";

const rect = (x0: number, y0: number, x1: number, y1: number): MapPoint[] => [
	{ x: x0, y: y0 },
	{ x: x1, y: y0 },
	{ x: x1, y: y1 },
	{ x: x0, y: y1 },
];

const area = (poly: MapPoint[]): number => {
	let s = 0;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) s += (poly[j].x + poly[i].x) * (poly[j].y - poly[i].y);
	return Math.abs(s / 2);
};

void test("部分重叠：正方形被右侧条带咬掉左半＝精确顶点", () => {
	const a = rect(0, 0, 10, 10);
	const b = rect(6, -1, 15, 11); // 覆盖 a 的 x∈[6,10] 部分
	const r = polygonDifference(a, b);
	assert.equal(area(r), 60); // a 面积 100 − 重叠 40
	// 顶点集合＝{(0,0),(0,10),(6,0),(6,10)}（顺序/起点不定）
	const want = [
		[0, 0],
		[0, 10],
		[6, 0],
		[6, 10],
	];
	assert.equal(r.length, 4);
	for (const [wx, wy] of want) {
		assert.ok(r.some((p) => Math.abs(p.x - wx) < 1e-6 && Math.abs(p.y - wy) < 1e-6), `缺顶点 ${String(wx)},${String(wy)}`);
	}
});

void test("相离／包含（任一方向）＝原样返回（引用相同）", () => {
	const a = rect(0, 0, 10, 10);
	const far = rect(20, 20, 30, 30);
	assert.equal(polygonDifference(a, far), a, "相离＝同一引用");
	const inside = rect(2, 2, 5, 5);
	assert.equal(polygonDifference(a, inside), a, "clip 在 subj 内（带洞差）＝同一引用");
	const small = rect(2, 2, 5, 5);
	assert.equal(polygonDifference(small, a), small, "subj 被 clip 完全盖住＝同一引用");
});

void test("顺时针输入也能算（入口规整朝向）", () => {
	const a = rect(0, 0, 10, 10).reverse(); // CW
	const b = rect(6, -1, 15, 11).reverse(); // CW
	const r = polygonDifference(a, b);
	assert.equal(area(r), 60);
	assert.equal(r.length, 4);
});

void test("十字贯穿＝subj 被切成两块分离区域：GH 单环无法表达＝原样返回（引用相同）", () => {
	const h = rect(0, 10, 30, 20); // 横条
	const v = rect(10, 0, 20, 30); // 竖条完全横断横条 → 差＝左右两块（不连通）
	assert.equal(polygonDifference(h, v), h, "多分量退化＝同一引用（不产出错误形状）");
	// 反向同理：竖条减横条＝上下两块
	assert.equal(polygonDifference(v, h), v);
});

void test("L 形贯穿（clip 两端穿出 subj）＝多分量＝原样返回", () => {
	const subj: MapPoint[] = [
		{ x: 0, y: 0 },
		{ x: 30, y: 0 },
		{ x: 30, y: 10 },
		{ x: 10, y: 10 },
		{ x: 10, y: 30 },
		{ x: 0, y: 30 },
	]; // L 形：竖臂 x∈[0,10] y∈[0,30] ＋ 横臂 y∈[0,10] x∈[0,30]
	const clip = rect(5, -5, 15, 15); // 从下方穿入、上方穿出，把 L 切成两块
	assert.equal(polygonDifference(subj, clip), subj);
});

void test("斜条带咬角：面积守恒（subj − 重叠），重叠四边形手工可算", () => {
	const a = rect(0, 0, 10, 10);
	const b: MapPoint[] = [
		{ x: 5, y: 5 },
		{ x: 15, y: 3 },
		{ x: 15, y: 13 },
		{ x: 5, y: 15 },
	];
	const r = polygonDifference(a, b);
	// b∩a：b 上斜边 (5,5)→(15,3) 在 x=10 处 y=4；b 左边缘 x=5 切入 a 至 y=10（a 顶边）；
	// b 下斜边 y∈[13,15] 全在 a 外。重叠＝四边形 (5,5),(10,4),(10,10),(5,10)，鞋带面积＝27.5。
	const overlap = [
		{ x: 5, y: 5 },
		{ x: 10, y: 4 },
		{ x: 10, y: 10 },
		{ x: 5, y: 10 },
	];
	assert.ok(Math.abs(area(r) + area(overlap) - 100) < 1e-6, `面积守恒：${String(area(r))}+${String(area(overlap))}≠100`);
	assert.ok(Math.abs(area(r) - 72.5) < 1e-6);
});

void test("退化输入：顶点不足＝原样返回", () => {
	const a = rect(0, 0, 10, 10);
	const degenerate: MapPoint[] = [
		{ x: 0, y: 0 },
		{ x: 1, y: 1 },
	];
	assert.equal(polygonDifference(a, degenerate), a);
	assert.equal(polygonDifference(degenerate, a), degenerate);
});

/* ---------- v0.4.26+ 橡皮擦单点局部咬除（eraseStampClip 三态：null＝整删／原引用＝无变化／新数组＝咬除结果） ---------- */

void test("橡皮图章咬角：区域只掉碰过的角、主体保留", () => {
	const a = rect(0, 0, 10, 10);
	const r = eraseStampClip(a, 10, 10, 3);
	assert.ok(Array.isArray(r) && r !== a, "咬角＝新数组");
	assert.ok(area(r) < 100 && area(r) > 90, `咬掉一角≈圆四分之一：${String(area(r))}`);
	assert.ok(!pointInPolygon(9.5, 9.5, r), "角部被咬掉");
	assert.ok(pointInPolygon(5, 5, r), "主体保留");
});

void test("橡皮图章咬边：边界内缩、内部不动", () => {
	const a = rect(0, 0, 10, 10);
	const r = eraseStampClip(a, 10, 5, 2);
	assert.ok(Array.isArray(r) && r !== a);
	assert.ok(area(r) < 100 && area(r) > 90, `咬掉半圆≈2π：${String(area(r))}`);
	assert.ok(!pointInPolygon(9.5, 5, r), "边内侧被咬掉");
	assert.ok(pointInPolygon(5, 5, r));
});

void test("橡皮图章全盖＝null（整块删除信号）；顶点不足/r≤0 同", () => {
	const a = rect(0, 0, 10, 10);
	assert.equal(eraseStampClip(a, 5, 5, 100), null, "图章全盖＝null");
	assert.equal(eraseStampClip([{ x: 0, y: 0 }, { x: 1, y: 1 }], 0, 0, 3), null, "顶点 <3＝null");
	assert.equal(eraseStampClip(a, 5, 5, 0), null, "r≤0＝null");
});

void test("橡皮图章无变化＝原引用（相离／全在环内＝挖洞不做）", () => {
	const a = rect(0, 0, 10, 10);
	assert.equal(eraseStampClip(a, 50, 50, 1), a, "相离＝同一引用");
	assert.equal(eraseStampClip(a, 5, 5, 1), a, "图章全在环内（带洞差）＝同一引用");
});