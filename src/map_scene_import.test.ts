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
	planSceneWriteBacks,
	sceneFillFor,
	SCENE_RECT_DEFAULT,
	SCENE_REGION_PAD,
	type MapSceneInput,
} from "./map_scene_import";
import { emptyMapDoc, type MapObject, type MapPolygonObj } from "./map_types";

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
	assert.ok(built.writes[0].mapX != null && built.writes[0].mapY != null); // v0.4.25+ 写回条目＝SceneFieldWrite（mapX/mapY 布点坐标）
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
			stroke: "none", // v0.4.25+ 场景多边形与手绘区域同等待遇＝无轮廓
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

// ---------- v0.4.25+ flush 写回规划（地图 → 《场景.md》条目） ----------

/** 矩形场景多边形（中心＋尺寸；默认填充＝无地形无颜色时的默认色） */
function sceneRect(cx: number, cy: number, w = 80, h = 60, fill = "#b8a888"): MapPolygonObj {
	return {
		type: "polygon",
		id: "p1",
		layerId: "layer_terrain",
		points: [
			{ x: cx - w / 2, y: cy - h / 2 },
			{ x: cx + w / 2, y: cy - h / 2 },
			{ x: cx + w / 2, y: cy + h / 2 },
			{ x: cx - w / 2, y: cy + h / 2 },
		],
		fill,
		stroke: "#3d3226",
		strokeWidth: 1.5,
		scene: "S1",
		label: "S1",
	};
}

void test("planSceneWriteBacks：无改动＝零写回；纯移动/形变都写显式边界（与手绘区域同构）", () => {
	const rows: MapSceneInput[] = [{ sceneId: "S1", name: "S1", mapX: 400, mapY: 300, sourcePath: "书/场景.md" }];
	const doc = emptyMapDoc();
	doc.canvasWidth = W;
	doc.canvasHeight = H;
	// ① 与文件状态一致＝无写回（打开面板不产生落盘）
	doc.objects = [sceneRect(400, 300)];
	assert.deepEqual(planSceneWriteBacks(doc, rows), []);
	// ② 纯移动（整体平移）＝写位置＋写边界（v0.4.25+ 用户拍板：显式边界是绝对坐标，
	//    不写会在重载时按旧边界弹回；写入＝该场景迁移为手绘区域同构）
	doc.objects = [sceneRect(500, 350)];
	let writes = planSceneWriteBacks(doc, rows);
	assert.equal(writes.length, 1);
	assert.ok(Math.abs((writes[0].mapX ?? 0) - 500) < 0.01 && Math.abs((writes[0].mapY ?? 0) - 350) < 0.01);
	assert.ok(writes[0].mapBoundary && writes[0].mapBoundary.length === 4, "纯移动＝写边界（迁移显式边界）");
	assert.equal(writes[0].mapBoundary?.[0].x, 460);
	// ③ 形变（虚线框放大/碰撞咬痕）＝写边界（顶点原样）
	doc.objects = [sceneRect(500, 350, 120, 90)];
	writes = planSceneWriteBacks(doc, rows);
	assert.ok(writes[0].mapBoundary && writes[0].mapBoundary.length === 4, "形变＝写边界");
	assert.equal(writes[0].mapBoundary?.[0].x, 440);
});

void test("planSceneWriteBacks：改名/文字位置/改色写回；地图上无对象＝不写回", () => {
	const rows: MapSceneInput[] = [{ sceneId: "S1", name: "S1", mapX: 400, mapY: 300, sourcePath: "书/场景.md" }];
	const doc = emptyMapDoc();
	doc.canvasWidth = W;
	doc.canvasHeight = H;
	// 双击改名＋拖文字＋改填充色（一次写回三条字段）
	doc.objects = [
		{ ...sceneRect(400, 300), label: "新名字", fill: "#ff0000" },
		{ type: "text", id: "t1", layerId: "layer_label", x: 410, y: 310, text: "新名字", fontSize: 14, fill: "#3d3226", halo: true, align: "center", scene: "S1" },
	];
	const writes = planSceneWriteBacks(doc, rows);
	assert.equal(writes.length, 1);
	assert.equal(writes[0].title, "新名字");
	assert.ok(Math.abs((writes[0].mapTextX ?? 0) - 410) < 0.01 && Math.abs((writes[0].mapTextY ?? 0) - 310) < 0.01);
	assert.equal(writes[0].color, "#ff0000");
	// 地图上无该场景对象（未导入/已删）＝不写回
	const doc2 = emptyMapDoc();
	doc2.canvasWidth = W;
	doc2.canvasHeight = H;
	doc2.objects = [];
	assert.deepEqual(planSceneWriteBacks(doc2, rows), []);
});

void test("planSceneWriteBacks：派生父场景形变/移动也写显式边界（v0.4.25+ 与手绘区域同构、咬痕不再被重算冲回）", () => {
	const kidPts = [
		{ x: 360, y: 270 },
		{ x: 440, y: 270 },
		{ x: 440, y: 330 },
		{ x: 360, y: 330 },
	];
	const rows: MapSceneInput[] = [
		{ sceneId: "P", name: "P", mapX: 400, mapY: 300, sourcePath: "书/场景.md" },
		{ sceneId: "C", name: "C", mapX: 400, mapY: 300, parent: "P", sourcePath: "书/场景.md", mapBoundary: kidPts },
	];
	const doc = emptyMapDoc();
	doc.canvasWidth = W;
	doc.canvasHeight = H;
	// 派生父矩形（文件态）＝子场景包围盒＋外扩；中心 (400,300)
	const parentPts = (cx: number, cy: number) => {
		const w = 80 + 2 * SCENE_REGION_PAD;
		const h = 60 + 2 * SCENE_REGION_PAD;
		return [
			{ x: cx - w / 2, y: cy - h / 2 },
			{ x: cx + w / 2, y: cy - h / 2 },
			{ x: cx + w / 2, y: cy + h / 2 },
			{ x: cx - w / 2, y: cy + h / 2 },
		];
	};
	// 子场景被拖（平移 dx,dy）＋父场景随动（同平移量）＝位置＋显式边界都写（迁移为手绘区域同构）
	const dx = 50;
	const dy = 40;
	const kidMoved: MapPolygonObj = {
		type: "polygon",
		id: "p1",
		layerId: "layer_terrain",
		points: kidPts.map((p) => ({ x: p.x + dx, y: p.y + dy })),
		fill: "#b8a888",
		stroke: "#3d3226",
		strokeWidth: 1.5,
		scene: "C",
		label: "C",
		sceneParent: "P",
	};
	const parentMoved: MapPolygonObj = {
		type: "polygon",
		id: "p0",
		layerId: "layer_terrain",
		points: parentPts(400 + dx, 300 + dy),
		fill: "#b8a888",
		stroke: "#3d3226",
		strokeWidth: 1.5,
		scene: "P",
		label: "P",
	};
	doc.objects = [parentMoved, kidMoved];
	const writes = planSceneWriteBacks(doc, rows);
	assert.equal(writes.length, 2, "P/C 各写一条");
	for (const w of writes) {
		assert.ok(w.mapBoundary && w.mapBoundary.length >= 3, "移动/派生父＝写显式边界（手绘区域同构）");
		assert.equal(w.title, undefined);
	}
	const pw = writes.find((w) => w.sceneId === "P");
	const cw = writes.find((w) => w.sceneId === "C");
	assert.ok(pw && Math.abs((pw.mapX ?? 0) - 450) < 0.01 && Math.abs((pw.mapY ?? 0) - 340) < 0.01, "父场景位置随子场景动");
	assert.ok(cw && Math.abs((cw.mapX ?? 0) - 450) < 0.01 && Math.abs((cw.mapY ?? 0) - 340) < 0.01);

	// 派生父被碰撞咬痕（非平移形变）＝写边界（旧行为＝跳过→下次同步被「随子重算」冲回＝用户报告的 bug）
	const doc2 = emptyMapDoc();
	doc2.canvasWidth = W;
	doc2.canvasHeight = H;
	const bitten = parentPts(400, 300).map((p, i) => (i === 0 ? { x: p.x + 17, y: p.y + 9 } : p)); // 咬掉一角
	doc2.objects = [
		{ ...parentRectObj("P"), points: bitten },
		{ ...parentRectObj("C2"), points: kidPts },
	];
	const writes2 = planSceneWriteBacks(doc2, [
		{ sceneId: "P", name: "P", sourcePath: "书/场景.md" },
		{ sceneId: "C2", name: "C2", parent: "P", sourcePath: "书/场景.md", mapBoundary: kidPts },
	]);
	const pw2 = writes2.find((w) => w.sceneId === "P");
	assert.ok(pw2 && pw2.mapBoundary && pw2.mapBoundary.length === 4, "派生父形变＝写边界（咬痕持久化）");
	assert.equal(pw2?.mapBoundary?.[0].x, parentPts(400, 300)[0].x + 17);
});

/** 派生父测试的对象工厂（位置无关，仅填字段） */
function parentRectObj(scene: string): MapPolygonObj {
	return {
		type: "polygon",
		id: "p_" + scene,
		layerId: "layer_terrain",
		points: [],
		fill: "#b8a888",
		stroke: "none",
		strokeWidth: 1.5,
		scene,
		label: scene,
	};
}
