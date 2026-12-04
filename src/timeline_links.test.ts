// 时间线关联连线投影（折叠归并）＋四边中点锚点几何＋折线命中判定 纯函数测试。
import test from "node:test";
import assert from "node:assert/strict";

import { nearestTlAnchor, projectTlLinks, tlAnchorOf, tlAnchorPoints, tlDxOf, tlIsAncestorPair, tlIsRepeatClick, tlLinkKey, tlPolylineDistance, tlPolylinePoints, tlVisibleRepresentative, type TlLinkNode, type TlRawLink } from "./timeline_links";

const leaf = (id: string): TlLinkNode => ({ id, children: [] });
const node = (id: string, ...children: TlLinkNode[]): TlLinkNode => ({ id, children });

// 树：a(a1(a11), a2) 、 b(b1)
const roots: TlLinkNode[] = [node("a", node("a1", leaf("a11")), leaf("a2")), node("b", leaf("b1"))];

void test("tlVisibleRepresentative：未折叠＝自身；被折叠祖先隐藏＝最靠上的折叠祖先（多层折叠也归到看得见的那一层）", () => {
	assert.equal(tlVisibleRepresentative(roots, "a11", new Set<string>()), "a11");
	assert.equal(tlVisibleRepresentative(roots, "a11", new Set(["a1"])), "a1");
	assert.equal(tlVisibleRepresentative(roots, "a11", new Set(["a", "a1"])), "a", "两层折叠＝归到最上面那个可见的");
	assert.equal(tlVisibleRepresentative(roots, "a1", new Set(["a1"])), "a1", "自身折叠＝自己仍然可见");
	assert.equal(tlVisibleRepresentative(roots, "nope", new Set<string>()), null, "不在树里（筛选剪掉）＝null");
});

void test("projectTlLinks：子事件指向外部事件的连线归并到折叠的父事件上绘出", () => {
	const raw: TlRawLink[] = [{ fromId: "a1", toId: "b", note: "呼应" }];
	assert.deepEqual(projectTlLinks(roots, raw, new Set<string>()), [{ fromId: "a1", toId: "b", notes: ["呼应"], count: 1 }]);
	assert.deepEqual(projectTlLinks(roots, raw, new Set(["a"])), [{ fromId: "a", toId: "b", notes: ["呼应"], count: 1 }]);
});

void test("projectTlLinks：父子之间／同一折叠子树内部的连线不绘；自身连线不绘", () => {
	const raw: TlRawLink[] = [{ fromId: "a", toId: "a1" }, { fromId: "a1", toId: "a11" }, { fromId: "b", toId: "b" }];
	assert.deepEqual(projectTlLinks(roots, raw, new Set<string>()), [], "展开态：a→a1 与 a1→a11 都是父子线＝不绘");
	assert.deepEqual(projectTlLinks(roots, raw, new Set(["a"])), [], "折叠 a 之后这三条全部塌成一个点＝一条都不绘");
});

void test("projectTlLinks：同一对可见端点之间的多条连线合并成一条（说明并列去重、count 记条数）；A→B 与 B→A 是同一条", () => {
	const raw: TlRawLink[] = [
		{ fromId: "a1", toId: "b", note: "旧怨" },
		{ fromId: "a11", toId: "b", note: "新仇" },
		{ fromId: "b", toId: "a1", note: "旧怨" },
	];
	const merged = projectTlLinks(roots, raw, new Set(["a"]));
	assert.equal(merged.length, 1);
	assert.deepEqual(merged[0], { fromId: "a", toId: "b", notes: ["旧怨", "新仇"], count: 3 });
});

void test("projectTlLinks：没被折叠的端点保持自己（＝只有隐藏的子孙才归并到可见祖先）；两端各自归并后仍是同一对＝合并成一条", () => {
	const raw: TlRawLink[] = [{ fromId: "a1", toId: "b1" }, { fromId: "b1", toId: "a11" }];
	const merged = projectTlLinks(roots, raw, new Set(["a"]));
	assert.deepEqual(merged, [{ fromId: "a", toId: "b1", notes: [], count: 2 }], "b1 可见＝端点不变；a1/a11 隐藏＝归到 a");
});

void test("projectTlLinks：端点不在当前树里（泳道筛选/搜索剪掉）＝丢弃该连线；返回序＝首次出现序", () => {
	const raw: TlRawLink[] = [{ fromId: "a", toId: "ghost" }, { fromId: "a", toId: "b" }, { fromId: "b1", toId: "a2" }];
	const out = projectTlLinks(roots, raw, new Set<string>());
	assert.deepEqual(out.map((e) => `${e.fromId}>${e.toId}`), ["a>b", "b1>a2"], "ghost 不在树里＝丢弃；其余按出现序");
});

void test("tlIsAncestorPair／projectTlLinks：结构上的祖孙（父子、爷孙）不画连线——层级已由子时间线轨道表达", () => {
	assert.equal(tlIsAncestorPair(roots, "a", "a1"), true);
	assert.equal(tlIsAncestorPair(roots, "a11", "a"), true, "调用序无关");
	assert.equal(tlIsAncestorPair(roots, "a11", "a2"), false, "同父的兄弟不是祖孙");
	assert.equal(tlIsAncestorPair(roots, "a", "b"), false);
	assert.deepEqual(projectTlLinks(roots, [{ fromId: "a", toId: "a11" }], new Set<string>()), [], "爷孙连线也不画");
});

void test("tlLinkKey＝无序端点对的合并键（面板查「这条可见线归并了哪几条原始连线」用同一个口径）", () => {
	assert.equal(tlLinkKey("a", "b"), tlLinkKey("b", "a"));
	assert.notEqual(tlLinkKey("a", "b"), tlLinkKey("a", "c"));
});

void test("tlAnchorOf＝按边名取引出点；tlDxOf＝未写/非有限偏移一律按 0", () => {
	const box = { id: "a", x: 10, y: 20, w: 240, h: 60 };
	assert.deepEqual(tlAnchorOf(box, "right"), { side: "right", x: 250, y: 50 });
	assert.deepEqual(tlAnchorOf(box, "bottom"), { side: "bottom", x: 130, y: 80 });
	assert.equal(tlDxOf({}), 0);
	assert.equal(tlDxOf({ dx: -35 }), -35);
	assert.equal(tlDxOf({ dx: Number.NaN }), 0, "非法值＝按 0（不污染布局）");
});

void test("tlAnchorPoints：四边中点（引出点）落在卡片边界上", () => {
	const pts = tlAnchorPoints({ id: "a", x: 10, y: 20, w: 240, h: 60 });
	assert.deepEqual(pts, [
		{ side: "left", x: 10, y: 50 },
		{ side: "right", x: 250, y: 50 },
		{ side: "top", x: 130, y: 20 },
		{ side: "bottom", x: 130, y: 80 },
	]);
});

void test("nearestTlAnchor：吸附最近的其它卡片中点、超出 maxDist 或不该连自身＝null", () => {
	const boxes = [
		{ id: "src", x: 0, y: 0, w: 100, h: 40 },
		{ id: "near", x: 200, y: 0, w: 100, h: 40 },
		{ id: "far", x: 2000, y: 0, w: 100, h: 40 },
	];
	const hit = nearestTlAnchor({ x: 188, y: 22 }, boxes, "src", 40);
	assert.ok(hit);
	assert.equal(hit.id, "near");
	assert.equal(hit.anchor.side, "left");
	assert.equal(nearestTlAnchor({ x: 400, y: 22 }, boxes, "src", 40), null, "都太远");
	assert.equal(nearestTlAnchor({ x: 100, y: 20 }, boxes, "src", 999)?.id, "near", "绝不吸附回起手的那张卡片");
});

// 「双击关联线上任意一处＝改关联说明」的几何命中判定（面板在 list 的 dblclick 上按折线顶点算距离＝线本身照旧不吃指针）
void test("tlPolylinePoints：`M x y L x y …` → 顶点序列；空串/数字不足＝空表", () => {
	assert.deepEqual(tlPolylinePoints("M 10 20 L 10 90 L 120 90"), [{ x: 10, y: 20 }, { x: 10, y: 90 }, { x: 120, y: 90 }]);
	assert.deepEqual(tlPolylinePoints(""), [], "空 d（relEdgePathD 也可能返回空串）＝空表");
	assert.deepEqual(tlPolylinePoints("M 10"), [], "只有一个点＝展不出段");
	assert.deepEqual(tlPolylinePoints("M NaN 5 L 3 4").length, 1, "非法数字跳过");
});

void test("tlPolylineDistance：点到折线最短距离＝逐段点到线段取最小；拐角与端点外都不误判命中", () => {
	const pts = tlPolylinePoints("M 0 0 L 0 100 L 100 100");
	assert.equal(tlPolylineDistance(pts, { x: 0, y: 50 }), 0, "正落在竖直段上");
	assert.equal(tlPolylineDistance(pts, { x: 50, y: 100 }), 0, "正落在水平段上");
	assert.equal(tlPolylineDistance(pts, { x: 4, y: 50 }), 4, "离竖直段 4px");
	assert.equal(tlPolylineDistance(pts, { x: 60, y: 94 }), 6, "离水平段 6px");
	assert.equal(tlPolylineDistance(pts, { x: -10, y: -10 }), Math.hypot(10, 10), "线段起点外侧＝按端点算，不沿延长线算");
	assert.equal(Number.isFinite(tlPolylineDistance([{ x: 0, y: 0 }], { x: 3, y: 4 })), false, "不足两点＝Infinity＝永不命中");
});

void test("tlIsRepeatClick：连线上的第二次按下算不算同一次双击的第二下（时间＋位置双条件）", () => {
	const a = { ms: 1000, x: 100, y: 200 };
	assert.equal(tlIsRepeatClick(null, a, 350, 8), false, "没有上一次＝不是第二下");
	assert.equal(tlIsRepeatClick(a, { ms: 1200, x: 103, y: 203 }, 350, 8), true, "200ms 内、位置几乎不动＝第二下");
	assert.equal(tlIsRepeatClick(a, { ms: 1350, x: 100, y: 200 }, 350, 8), true, "正好卡在时间上限也算");
	assert.equal(tlIsRepeatClick(a, { ms: 1360, x: 100, y: 200 }, 350, 8), false, "超过时间上限＝两次独立单击");
	assert.equal(tlIsRepeatClick(a, { ms: 1100, x: 120, y: 205 }, 350, 8), false, "位置差太远＝点在别处");
});
