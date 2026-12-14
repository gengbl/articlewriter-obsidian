// v0.4.25+ 世界地图 · 场景导入纯函数测试（map_scene_import）：
// 自动布点（地图位置原样/面板坐标缩放/绕父环排/网格兜底）、多边形构建（边界优先/四边形兜底/父场景区域框/成环保护）、
// 填充色口径、分段符拒收、写回清单、scene 标记的 map_doc 往返。
import test from "node:test";
import assert from "node:assert/strict";

import { formatMapDoc, parseMapDoc } from "./map_doc";
import {
	autoLayoutSceneMaps,
	buildScenePolygons,
	orderScenePolygons,
	sceneFillFor,
	SCENE_RECT_DEFAULT,
	SCENE_REGION_PAD,
	type MapSceneInput,
} from "./map_scene_import";
import { emptyMapDoc, type MapObject } from "./map_types";

const W = 1600;
const H = 1200;

void test("sceneFillFor：颜色优先 → 地形色板 → 默认浅土黄", () => {
	assert.equal(sceneFillFor({ sceneId: "a", name: "a", color: "#123456" }), "#123456");
	assert.equal(sceneFillFor({ sceneId: "b", name: "b", terrain: "森林" }), "#3f9b46"); // 精确命中色板
	assert.equal(sceneFillFor({ sceneId: "c", name: "c" }), "#b8a888");
});

void test("autoLayout：有地图位置＝原样且不写回；面板坐标＝缩放映射进画布", () => {
	const rows: MapSceneInput[] = [
		{ sceneId: "A", name: "A", mapX: 100, mapY: 200 },
		{ sceneId: "B", name: "B", x: 0, y: 0 },
		{ sceneId: "C", name: "C", x: 1000, y: 2000 },
	];
	const pl = autoLayoutSceneMaps(rows, W, H);
	const a = pl.get("A");
	const b = pl.get("B");
	const c = pl.get("C");
	assert.ok(a && b && c);
	assert.equal(a.x, 100);
	assert.equal(a.y, 200);
	assert.equal(a.needWriteBack, false); // 已有地图位置＝不写回
	assert.equal(b.needWriteBack, true);
	// 面板坐标包围盒线性映射（边距 M＝min(100, W/10, H/10)＝100）：角点落边距框两角
	assert.ok(Math.abs(b.x - 100) < 0.01 && Math.abs(b.y - 100) < 0.01);
	assert.ok(Math.abs(c.x - (W - 100)) < 0.01 && Math.abs(c.y - (H - 100)) < 0.01);
});

void test("autoLayout：未布点子场景绕已布点父场景环排（兄弟分角度/半径阶梯）", () => {
	const rows: MapSceneInput[] = [
		{ sceneId: "P", name: "P", mapX: 800, mapY: 600 },
		{ sceneId: "C1", name: "C1", parent: "P" },
		{ sceneId: "C2", name: "C2", parent: "P" },
	];
	const pl = autoLayoutSceneMaps(rows, W, H);
	const c1 = pl.get("C1");
	const c2 = pl.get("C2");
	assert.ok(c1 && c2);
	assert.equal(c1.needWriteBack, true);
	const d1 = Math.hypot(c1.x - 800, c1.y - 600);
	const d2 = Math.hypot(c2.x - 800, c2.y - 600);
	assert.ok(Math.abs(d1 - 90) < 0.01); // idx0 → 半径 90
	assert.ok(Math.abs(d2 - 116) < 0.01); // idx1 → 半径 90+26
});

void test("autoLayout：无父可挂＝画布内网格兜底（不重不漏）", () => {
	const rows: MapSceneInput[] = [
		{ sceneId: "X1", name: "X1" },
		{ sceneId: "X2", name: "X2" },
		{ sceneId: "X3", name: "X3" },
	];
	const pl = autoLayoutSceneMaps(rows, W, H);
	const pts: string[] = [];
	for (const id of ["X1", "X2", "X3"]) {
		const p = pl.get(id);
		assert.ok(p);
		assert.ok(p.x >= 0 && p.x <= W && p.y >= 0 && p.y <= H);
		assert.equal(p.needWriteBack, true);
		pts.push(`${String(p.x)},${String(p.y)}`);
	}
	assert.equal(new Set(pts).size, 3);
});

void test("build：边界优先；无边界＝四边形（地图大小/默认尺寸）", () => {
	const boundary = [
		{ x: 0, y: 0 },
		{ x: 50, y: 0 },
		{ x: 25, y: 40 },
	];
	const rows: MapSceneInput[] = [
		{ sceneId: "A", name: "A", mapX: 100, mapY: 100, mapBoundary: boundary },
		{ sceneId: "B", name: "B", mapX: 300, mapY: 300, mapW: 120, mapH: 60 },
		{ sceneId: "C", name: "C", mapX: 500, mapY: 500 },
	];
	const built = buildScenePolygons(rows, W, H);
	assert.equal(built.polys.length, 3);
	assert.deepEqual(built.polys[0].points, boundary); // 边界原样
	const bpts = built.polys[1].points;
	assert.equal(bpts.length, 4); // 四边形
	const bw = Math.max(...bpts.map((p) => p.x)) - Math.min(...bpts.map((p) => p.x));
	const bcx = bpts.reduce((s, p) => s + p.x, 0) / 4;
	assert.equal(bw, 120);
	assert.ok(Math.abs(bcx - 300) < 0.01); // 以地图位置为中心
	const cpts = built.polys[2].points;
	const cw = Math.max(...cpts.map((p) => p.x)) - Math.min(...cpts.map((p) => p.x));
	assert.equal(cw, SCENE_RECT_DEFAULT.w); // 默认 80×60
});

void test("build：父场景区域框＝子场景包围盒＋外扩（父在文档序前也成立）", () => {
	const rows: MapSceneInput[] = [
		{ sceneId: "P", name: "P" }, // 父在前、自己无任何坐标
		{ sceneId: "C1", name: "C1", parent: "P", mapX: 100, mapY: 100 },
		{ sceneId: "C2", name: "C2", parent: "P", mapX: 300, mapY: 200 },
	];
	const built = buildScenePolygons(rows, W, H);
	const p = built.polys.find((q) => q.sceneId === "P");
	assert.ok(p);
	// 子场景默认四边形：x∈[60,340]（宽 280）、y∈[70,230]（高 160）；区域框再外扩 2×PAD
	const bw = Math.max(...p.points.map((q) => q.x)) - Math.min(...p.points.map((q) => q.x));
	const bh = Math.max(...p.points.map((q) => q.y)) - Math.min(...p.points.map((q) => q.y));
	assert.equal(bw, 280 + 2 * SCENE_REGION_PAD);
	assert.equal(bh, 160 + 2 * SCENE_REGION_PAD);
});

void test("build：分段符拒收＋成环保护＋文字在质心＋写回清单", () => {
	const rows: MapSceneInput[] = [
		{ sceneId: "坏；名", name: "坏；名", mapX: 10, mapY: 10 }, // 含分段符「；」→ 拒收
		{ sceneId: "P", name: "P", mapX: 800, mapY: 600, parent: "C" }, // 成环 P↔C
		{ sceneId: "C", name: "C", mapX: 400, mapY: 300, parent: "P" },
		{ sceneId: "D", name: "D", x: 0, y: 0, sourcePath: "书/场景.md" }, // 自动布点 → 写回
	];
	const built = buildScenePolygons(rows, W, H);
	assert.deepEqual(built.skipped, ["坏；名"]);
	const ids = built.polys.map((q) => q.sceneId);
	assert.ok(ids.includes("P") && ids.includes("C")); // 成环保护＝断环处按叶子解出四边形（P 得 C 的区域框），不死循环
	const t = built.texts.find((q) => q.sceneId === "C");
	assert.ok(t);
	assert.ok(Math.abs(t.x - 400) < 0.01 && Math.abs(t.y - 300) < 0.01); // 质心＝地图位置
	assert.equal(built.writes.length, 1);
	assert.equal(built.writes[0].sceneId, "D");
	assert.equal(built.writes[0].sourcePath, "书/场景.md");
	assert.equal(built.writes[0].expectOld, null);
});

void test("map_doc：scene 标记往返（多边形＋文字）", () => {
	const doc = emptyMapDoc();
	doc.objects = [
		{
			type: "polygon",
			id: "p_scene",
			layerId: "layer_terrain",
			points: [
				{ x: 0, y: 0 },
				{ x: 10, y: 0 },
				{ x: 5, y: 10 },
			],
			fill: "#123456",
			stroke: "#3d3226",
			strokeWidth: 1.5,
			label: "山洞",
			scene: "山洞",
		},
		{
			type: "text",
			id: "t_scene",
			layerId: "layer_label",
			x: 5,
			y: 5,
			text: "山洞",
			fontSize: 14,
			fill: "#3d3226",
			halo: true,
			align: "center",
			scene: "山洞",
		},
	];
	const parsed = parseMapDoc(formatMapDoc(doc));
	assert.ok(parsed);
	const poly = parsed.objects.find((o) => o.type === "polygon");
	const text = parsed.objects.find((o) => o.type === "text");
	assert.ok(poly && poly.type === "polygon");
	assert.ok(text && text.type === "text");
	assert.equal(poly.type === "polygon" ? poly.scene : undefined, "山洞");
	assert.equal(text.type === "text" ? text.scene : undefined, "山洞");
	assert.equal(poly.type === "polygon" ? poly.label : undefined, "山洞"); // 名称仍走 label
});

void test("orderScenePolygons：子场景排到父场景之后（z 序子在上）；非场景对象槽位不动", () => {
	const doc = emptyMapDoc();
	const poly = (id: string, scene: string, parent?: string): MapObject => ({
		type: "polygon",
		id,
		layerId: "layer_terrain",
		points: [
			{ x: 0, y: 0 },
			{ x: 10, y: 0 },
			{ x: 5, y: 10 },
		],
		fill: "#123456",
		stroke: "#3d3226",
		strokeWidth: 1.5,
		scene,
		...(parent ? { sceneParent: parent } : {}),
	});
	const plain: MapObject = {
		type: "polygon",
		id: "p_non",
		layerId: "layer_terrain",
		points: [
			{ x: 0, y: 0 },
			{ x: 10, y: 0 },
			{ x: 5, y: 10 },
		],
		fill: "#123456",
		stroke: "#3d3226",
		strokeWidth: 1.5,
	};
	// 旧文档序：子在前、父在后（父会盖住子）＋中间夹一个非场景多边形
	doc.objects = [poly("p1", "子A", "父"), plain, poly("p2", "父"), poly("p3", "子B", "父")];
	assert.equal(orderScenePolygons(doc), true);
	// 场景槽位 [0,2,3] 按深度回填：父（深度0）在前、子（深度1）稳定序在后；非场景对象原位不动
	assert.deepEqual(doc.objects.map((o) => o.id), ["p2", "p_non", "p1", "p3"]);
	assert.equal(orderScenePolygons(doc), false); // 幂等：已有序＝不再重排
});

void test("orderScenePolygons：祖父链深度排序＋环保护＋不足两个场景多边形＝不动", () => {
	const doc = emptyMapDoc();
	const poly = (id: string, scene: string, parent?: string): MapObject => ({
		type: "polygon",
		id,
		layerId: "layer_terrain",
		points: [
			{ x: 0, y: 0 },
			{ x: 10, y: 0 },
			{ x: 5, y: 10 },
		],
		fill: "#123456",
		stroke: "#3d3226",
		strokeWidth: 1.5,
		scene,
		...(parent ? { sceneParent: parent } : {}),
	});
	// 孙→子→父 倒序输入＋一对互环（防环截断、不死循环）；深度序＝父→子→孙，环对同深度按原序
	doc.objects = [poly("p3", "孙", "子"), poly("p2", "子", "父"), poly("p1", "父"), poly("p4", "环A", "环B"), poly("p5", "环B", "环A")];
	assert.equal(orderScenePolygons(doc), true);
	assert.deepEqual(doc.objects.map((o) => o.id), ["p1", "p2", "p4", "p5", "p3"]);
	// 不足两个场景多边形＝直接 false 不动
	doc.objects = [poly("only", "独苗")];
	assert.equal(orderScenePolygons(doc), false);
});
