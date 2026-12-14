// v0.4.25+ 世界地图面板：状态机测试（map_state）——图层/对象/撤销重做/批量操作/动态范围/坐标换算。
import test from "node:test";
import assert from "node:assert/strict";

import { hasOceanFill, MapState, screenToWorld, worldToScreen } from "./map_state";
import { emptyMapDoc } from "./map_types";
import type { MapPolygonObj } from "./map_types";

function poly(id: string, layerId: string, extra: Partial<MapPolygonObj> = {}): MapPolygonObj {
	return {
		type: "polygon",
		id,
		layerId,
		points: [
			{ x: 0, y: 0 },
			{ x: 10, y: 0 },
			{ x: 10, y: 10 },
		],
		fill: "#8fae6a",
		stroke: "#3d3226",
		strokeWidth: 2,
		...extra,
	};
}

void test("构造：默认激活图层＝边界层；载入文档重置选择与撤销栈", () => {
	const st = new MapState();
	assert.equal(st.activeLayerId, "layer_border");
	st.addObject(poly("a", "layer_terrain"));
	st.selectedId = "a";
	st.pushUndo();
	const doc2 = emptyMapDoc();
	doc2.layers.push({ id: "layer_x", name: "X", visible: true });
	st.loadDoc(doc2);
	assert.equal(st.selectedId, null);
	assert.equal(st.doc.objects.length, 0);
	st.undo(); // 栈已清空 → 无操作
	assert.equal(st.doc.objects.length, 0);
});

void test("addObject：缺省 id/图层自动补全；显式值保留", () => {
	const st = new MapState();
	st.activeLayerId = "layer_label";
	const o1 = st.addObject({ type: "text", layerId: "", x: 1, y: 2, text: "T", fontSize: 16 });
	assert.ok(o1.id);
	assert.equal(o1.layerId, "layer_label");
	const o2 = st.addObject({ type: "text", id: "fixed", layerId: "layer_bg", x: 0, y: 0, text: "U", fontSize: 12 });
	assert.equal(o2.id, "fixed");
	assert.equal(st.doc.objects.length, 2);
});

void test("removeObject：删除对象并清选中", () => {
	const st = new MapState();
	st.addObject(poly("a", "layer_terrain"));
	st.selectedId = "a";
	st.removeObject("a");
	assert.equal(st.doc.objects.length, 0);
	assert.equal(st.selectedId, null);
});

void test("visibleObjects：隐藏图层的对象被过滤", () => {
	const st = new MapState();
	st.addObject(poly("a", "layer_terrain"));
	st.addObject(poly("b", "layer_label"));
	st.getLayer("layer_terrain")!.visible = false;
	const vis = st.visibleObjects();
	assert.equal(vis.length, 1);
	assert.equal(vis[0].id, "b");
});

void test("undo/redo：pushUndo 后变更可撤销、可重做；undo 不压栈", () => {
	const st = new MapState();
	st.pushUndo();
	st.addObject(poly("a", "layer_terrain"));
	assert.equal(st.doc.objects.length, 1);
	st.undo();
	assert.equal(st.doc.objects.length, 0);
	st.redo();
	assert.equal(st.doc.objects.length, 1);
	assert.equal(st.doc.objects[0].id, "a");
	st.undo();
	st.redo(); // 栈空后再 undo 无操作
	st.undo();
	assert.equal(st.doc.objects.length, 0);
});

void test("undo 栈上限 maxUndo：超出丢最旧", () => {
	const st = new MapState();
	st.maxUndo = 3;
	for (let i = 0; i < 5; i++) {
		st.pushUndo();
		st.addObject(poly("o" + String(i), "layer_terrain"));
	}
	assert.equal(st.doc.objects.length, 5);
	st.undo();
	st.undo();
	st.undo();
	st.undo(); // 第 4 次：栈已空（最旧快照被丢）
	assert.equal(st.doc.objects.length, 2);
});

void test("restore：还原快照但不触碰撤销/重做栈", () => {
	const st = new MapState();
	st.pushUndo();
	st.addObject(poly("a", "layer_terrain"));
	const snap = st.snapshot();
	st.addObject(poly("b", "layer_terrain"));
	st.restore(snap);
	assert.equal(st.doc.objects.length, 1);
	st.redo(); // 栈未动：redo 栈为空 → 无操作
	assert.equal(st.doc.objects.length, 1);
});

void test("onUndoPush 钩子：pushUndo/addLayer/setOcean/clear/smoothAllPaths 均触发", () => {
	const st = new MapState();
	let pushes = 0;
	st.onUndoPush = () => {
		pushes++;
	};
	st.pushUndo();
	assert.equal(pushes, 1);
	st.addLayer();
	assert.equal(pushes, 2);
	st.addObject(poly("a", "layer_terrain", { ocean: true }));
	st.setOcean(false); // 有海洋 → 移除（压栈）
	assert.equal(pushes, 3);
	st.addObject({
		type: "path",
		id: "p1",
		layerId: "layer_terrain",
		points: [
			{ x: 0, y: 0 },
			{ x: 50, y: 0 },
			{ x: 100, y: 0 },
		],
		closed: false,
		fill: "none",
		stroke: "#3d3226",
		strokeWidth: 2,
		hand: true,
	});
	st.smoothAllPaths();
	assert.equal(pushes, 4);
	st.clear();
	assert.equal(pushes, 5);
});

void test("loadDoc 后 activeLayerId 落规范边界层；无边界层落首层", () => {
	const st = new MapState();
	const doc = emptyMapDoc();
	doc.layers = [{ id: "l1", name: "甲", visible: true }];
	st.loadDoc(doc);
	assert.equal(st.activeLayerId, "l1");
});

void test("renameLayer：空名/重名/同名不生效；成功可撤销", () => {
	const st = new MapState();
	assert.equal(st.renameLayer("layer_bg", ""), false);
	assert.equal(st.renameLayer("layer_bg", "  "), false);
	assert.equal(st.renameLayer("layer_bg", "背景"), false); // 同名
	assert.equal(st.renameLayer("layer_bg", "地形"), false); // 与其它层重名
	assert.equal(st.renameLayer("nope", "X"), false); // 图层不存在
	assert.equal(st.renameLayer("layer_bg", "深海"), true);
	assert.equal(st.getLayer("layer_bg")!.name, "深海");
	st.undo();
	assert.equal(st.getLayer("layer_bg")!.name, "背景");
});

void test("removeLayer：末层不可删；连带删对象；激活层回落", () => {
	const st = new MapState();
	st.addObject(poly("a", "layer_terrain"));
	st.removeLayer("layer_terrain");
	assert.equal(st.getLayer("layer_terrain"), undefined);
	assert.equal(st.doc.objects.length, 0); // 其上对象一并移除
	assert.notEqual(st.activeLayerId, "layer_terrain");

	const doc = emptyMapDoc();
	doc.layers = [{ id: "only", name: "唯一", visible: true }];
	const st2 = new MapState(doc);
	st2.removeLayer("only");
	assert.equal(st2.doc.layers.length, 1); // 末层保护
});

void test("setOcean：铺/撤海洋底色，重复调用幂等，均可撤销", () => {
	const st = new MapState();
	assert.equal(st.setOcean(true), true);
	const ocean = st.doc.objects.find((o) => o.type === "polygon" && o.ocean);
	assert.ok(ocean);
	assert.equal(st.setOcean(true), false); // 已有海洋 → 无操作
	assert.equal(st.setOcean(false), true);
	assert.equal(st.doc.objects.filter((o) => o.type === "polygon" && o.ocean).length, 0);
	st.undo();
	assert.equal(st.doc.objects.filter((o) => o.type === "polygon" && o.ocean).length, 1);
});

void test("smoothAllPaths：只处理手绘开放路径；已平滑跳过；返回处理条数", () => {
	const st = new MapState();
	const mk = (id: string, extra: Record<string, unknown>): void => {
		st.addObject({
			type: "path",
			id,
			layerId: "layer_terrain",
			points: [
				{ x: 0, y: 0 },
				{ x: 30, y: 1 },
				{ x: 60, y: 0 },
				{ x: 90, y: 2 },
			],
			closed: false,
			fill: "none",
			stroke: "#3d3226",
			strokeWidth: 2,
			...extra,
		});
	};
	mk("hand1", { hand: true });
	mk("hand2", { hand: true, smoothed: true }); // 已平滑
	mk("closed1", { hand: true, closed: true }); // 闭合
	mk("plain", {}); // 非手绘
	assert.equal(st.smoothAllPaths(), 1);
	const p1 = st.getObject("hand1");
	assert.equal(p1 && p1.type === "path" ? p1.smoothed : false, true);
	assert.ok(p1 && p1.type === "path" ? p1.points.length > 4 : false);
	const p2 = st.getObject("hand2");
	assert.equal(p2 && p2.type === "path" ? p2.points.length : 0, 4); // 未动
	assert.equal(st.smoothAllPaths(), 0); // 再调无目标
});

void test("getMapRect：空场景＝基础画布；有对象扩张；海洋至少覆盖画布", () => {
	const st = new MapState();
	let r = st.getMapRect();
	assert.deepEqual(r, { x: 0, y: 0, w: 1600, h: 1200 });

	st.addObject(poly("big", "layer_terrain", {
		points: [
			{ x: -100, y: -50 },
			{ x: 100, y: -50 },
			{ x: 100, y: 50 },
		],
	}));
	// 包围盒含描边余量 sw＝线宽/2＋1＝2：x0=-102/y0=-52/x1=102/y1=52；pad 30 外扩
	r = st.getMapRect(30);
	assert.deepEqual(r, { x: -132, y: -82, w: 264, h: 164 });
	// 无海洋时范围不强制覆盖画布（对象伸出画布外→范围含负侧）
	assert.ok(r.x < 0 && r.y < 0);

	st.setOcean(true);
	r = st.getMapRect(30);
	assert.ok(r.x <= -130);
	assert.ok(r.x + r.w >= 1600 + 29); // 海洋把右缘拉回画布外
});

void test("hasOceanFill：可见海洋＝true；隐藏/无填充＝false", () => {
	const st = new MapState();
	assert.equal(hasOceanFill(st), false);
	st.setOcean(true);
	assert.equal(hasOceanFill(st), true);
	st.getLayer("layer_terrain")!.visible = false;
	assert.equal(hasOceanFill(st), false);
	st.getLayer("layer_terrain")!.visible = true;
	const ocean = st.doc.objects.find((o) => o.type === "polygon" && o.ocean);
	if (ocean && ocean.type === "polygon") ocean.fill = "none";
	assert.equal(hasOceanFill(st), false);
});

void test("screenToWorld/worldToScreen：互逆", () => {
	const st = new MapState();
	st.zoom = 2.5;
	st.panX = 120;
	st.panY = -40;
	const w = screenToWorld(st, 300, 200);
	const s = worldToScreen(st, w.x, w.y);
	assert.ok(Math.abs(s.x - 300) < 1e-9);
	assert.ok(Math.abs(s.y - 200) < 1e-9);
});
