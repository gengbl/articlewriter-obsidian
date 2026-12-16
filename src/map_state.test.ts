// v0.4.25+ 世界地图面板：状态机测试（map_state）——图层/对象/撤销重做/批量操作/动态范围/坐标换算。
import test from "node:test";
import assert from "node:assert/strict";

import { drawTier, hasOceanFill, isTopDrawn, MapState, sceneClipTargets, sceneDescendantIds, sceneKeyOf, screenToWorld, worldToScreen } from "./map_state";
import { emptyMapDoc, RIVER_COLOR } from "./map_types";
import type { MapObject, MapPoint, MapPolygonObj } from "./map_types";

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
	st.selectedIds = ["a"];
	st.pushUndo();
	const doc2 = emptyMapDoc();
	doc2.layers.push({ id: "layer_x", name: "X", visible: true });
	st.loadDoc(doc2);
	assert.equal(st.selectedIds.length, 0);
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

void test("removeObject：删除对象并清选中（多选只摘除被删 id）；singleSelected＝恰单选才返回对象", () => {
	const st = new MapState();
	st.addObject(poly("a", "layer_terrain"));
	st.addObject(poly("b", "layer_terrain"));
	st.selectedIds = ["a", "b"];
	assert.equal(st.singleSelected(), null); // 多选 → 单选语义不生效
	st.removeObject("a");
	assert.equal(st.doc.objects.length, 1);
	assert.deepEqual(st.selectedIds, ["b"]);
	st.selectedIds = ["b"];
	assert.equal(st.singleSelected()?.id, "b");
	st.selectedIds = [];
	st.removeObject("b");
	assert.equal(st.selectedIds.length, 0);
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

void test("onUndoPush 钩子：pushUndo/addLayer/setOcean/clear 均触发", () => {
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
	st.clear();
	assert.equal(pushes, 4);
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

void test("sceneKeyOf：场景标记＝场景 id；手绘区域＝伪场景 #id；国家/海洋/非多边形＝不参与", () => {
	assert.equal(sceneKeyOf(poly("p1", "layer_terrain", { scene: "S1" })), "S1");
	assert.equal(sceneKeyOf(poly("p2", "layer_terrain", { region: "lake" })), "#p2");
	// 手绘区域＋场景标记并存＝按真实场景 id
	assert.equal(sceneKeyOf(poly("p3", "layer_terrain", { scene: "S3", region: "lake" })), "S3");
	// 国家色块（哪怕带区域类型）不参与
	assert.equal(sceneKeyOf(poly("p4", "layer_terrain", { region: "country", country: "艾瑟兰" })), "");
	assert.equal(sceneKeyOf(poly("p5", "layer_terrain", { ocean: true })), "");
	// 普通无标记多边形不参与
	assert.equal(sceneKeyOf(poly("p7", "layer_terrain")), "");
	// 非多边形（path/text 等）不参与
	assert.equal(
		sceneKeyOf({ type: "path", id: "p8", layerId: "layer_terrain", points: [], closed: true, fill: "#fff", stroke: "#000", strokeWidth: 1 }),
		"",
	);
});

void test("sceneClipTargets：物理碰撞无视层级＋按区域类型分组互裁——同组场景＋伪场景（手绘区域）入列；国家跨组出列；排除被拖对象自身后代与祖先链", () => {
	const objs = [
		poly("drag", "layer_terrain", { scene: "S拖", sceneParent: "S父" }), // 被拖（S父 之子、其它组）
		poly("sib", "layer_terrain", { scene: "S兄", sceneParent: "S父" }), // 同父兄弟（其它组）✓
		poly("kid", "layer_terrain", { scene: "S子", sceneParent: "S拖" }), // 被拖的后代 ✗（随组刚性随动）
		poly("grandkid", "layer_terrain", { scene: "S孙", sceneParent: "S子" }), // 被拖的孙后代（传递闭包）✗
		poly("other", "layer_terrain", { scene: "S他", sceneParent: "父Y" }), // 跨分支（其它组）✓（v0.4.26+ 物理碰撞无视层级）
		poly("parent", "layer_terrain", { scene: "S父" }), // 父场景 ✗（v0.4.26+ 用户要求：拖子不裁父）
		poly("top", "layer_terrain", { scene: "S顶" }), // 顶层场景（其它组）✓
		poly("region", "layer_terrain", { region: "lake" }), // 顶层伪场景（手绘区域、其它组）✓（v0.4.26+ 恢复：与生成区域同样对待）
		poly("country", "layer_terrain", { country: "卡泽帝国" }), // 国家（国家组）✗（v0.4.26+ 跨组不咬）
		poly("island", "layer_terrain", { country: "卡泽帝国", island: true }), // 国家岛屿（国家组）✗（跨组不咬）
		poly("ocean", "layer_terrain", { ocean: true }), // 海洋 ✗
		poly("plain", "layer_terrain"), // 普通多边形 ✗
	];
	const ids = sceneClipTargets(objs, "S拖", "drag").map((o) => o.id);
	assert.deepEqual(ids, ["sib", "other", "top", "region"]);
});

void test("sceneClipTargets：祖先链多级排除（拖子场景不裁父/祖父）；成环脏数据不死循环", () => {
	const objs = [
		poly("drag", "layer_terrain", { scene: "S拖", sceneParent: "S父" }), // 被拖
		poly("mid", "layer_terrain", { scene: "S父", sceneParent: "S祖父" }), // 父（中间层）✗
		poly("grand", "layer_terrain", { scene: "S祖父" }), // 祖父（传递上溯）✗
		poly("cousin", "layer_terrain", { scene: "S伯", sceneParent: "S祖父" }), // 父的兄弟（非祖先链）✓
		poly("loopA", "layer_terrain", { scene: "LA", sceneParent: "LB" }), // 环 A→B
		poly("loopB", "layer_terrain", { scene: "LB", sceneParent: "LA" }), // 环 B→A
		poly("dragLoop", "layer_terrain", { scene: "SL", sceneParent: "LA" }), // 被拖（链入环）
	];
	const ids = sceneClipTargets(objs, "S拖", "drag").map((o) => o.id);
	assert.deepEqual(ids, ["cousin", "loopA", "loopB", "dragLoop"]); // dragLoop（SL）不在 S拖 的祖先/后代链上＝照常入列
	// 环案例：拖 SL＝上溯 LA→LB→LA… seen 截断不死循环；drag（S拖）父＝S父、不在 SL 链上＝照常入列
	const ids2 = sceneClipTargets(objs, "SL", "dragLoop").map((o) => o.id);
	assert.deepEqual(ids2, ["drag", "mid", "grand", "cousin"]);
});

void test("sceneClipTargets：拖伪场景（手绘区域、其它组）＝同组真实场景入列；国家跨组出列（v0.4.26+ 恢复伪场景触发裁剪＋类型分组）", () => {
	const objs = [
		poly("drag", "layer_terrain", { region: "region" }), // 伪场景（无 scene 标记、其它组）
		poly("kid", "layer_terrain", { scene: "S子", sceneParent: "S父" }), // 子场景（其它组）✓
		poly("parent", "layer_terrain", { scene: "S父" }), // 父场景（其它组）✓
		poly("country", "layer_terrain", { country: "卡泽帝国" }), // 国家（国家组）✗（跨组不咬）
		poly("lake2", "layer_terrain", { region: "lake" }), // 另一伪场景（其它组）✓
	];
	const ids = sceneClipTargets(objs, "#drag", "drag").map((o) => o.id);
	assert.deepEqual(ids, ["kid", "parent", "lake2"]);
});

void test("sceneClipTargets：国家组只与国家组互裁——被拖＝country 类型时仅收国家色块、其它组（场景/伪场景）跨组出列（v0.4.26+ 用户规则）", () => {
	const objs = [
		poly("dragC", "layer_terrain", { region: "country" }), // 被拖＝country 类型（国家组；无 country 标记仍有 dragKey "#dragC"）
		poly("nat1", "layer_terrain", { country: "甲" }), // 国家色块（国家组）✓
		poly("nat2", "layer_terrain", { country: "乙", island: true }), // 国家岛屿（国家组）✓
		poly("lake1", "layer_terrain", { region: "lake" }), // 伪场景（其它组）✗
		poly("scene1", "layer_terrain", { scene: "S1" }), // 场景（其它组）✗
	];
	const ids = sceneClipTargets(objs, "#dragC", "dragC").map((o) => o.id);
	assert.deepEqual(ids, ["nat1", "nat2"]);
});

void test("sceneDescendantIds：sceneParent 传递闭包（多级）；成环脏数据不死循环", () => {
	const chain = [
		poly("a", "layer_terrain", { scene: "A" }),
		poly("b", "layer_terrain", { scene: "B", sceneParent: "A" }),
		poly("c", "layer_terrain", { scene: "C", sceneParent: "B" }),
		poly("sib", "layer_terrain", { scene: "S", sceneParent: "A" }), // A 的另一子
	];
	assert.deepEqual([...sceneDescendantIds(chain, "A")].sort(), ["B", "C", "S"]);
	assert.deepEqual([...sceneDescendantIds(chain, "B")].sort(), ["C"]);
	assert.equal(sceneDescendantIds(chain, "无此场景").size, 0);
	// 成环脏数据：X↔Y 互父——visited 截断终止（不死循环）
	const loop = [
		poly("x", "layer_terrain", { scene: "X", sceneParent: "Y" }),
		poly("y", "layer_terrain", { scene: "Y", sceneParent: "X" }),
	];
	const d = sceneDescendantIds(loop, "X");
	assert.ok(d.has("Y"));
});

void test("isTopDrawn：山脉与河色开放路径恒顶层；闭合路径/他色路径/其它类型不入列", () => {
	const pts = (): MapPoint[] => [
		{ x: 0, y: 0 },
		{ x: 1, y: 1 },
	];
	const mountain: MapObject = { type: "mountain", id: "m", layerId: "layer_terrain", x: 0, y: 0, size: 14 };
	const river: MapObject = { type: "path", id: "r", layerId: "layer_terrain", points: pts(), closed: false, fill: "none", stroke: RIVER_COLOR, strokeWidth: 2 };
	const closedPath: MapObject = { type: "path", id: "c", layerId: "layer_terrain", points: [...pts(), { x: 0, y: 1 }], closed: true, fill: "none", stroke: RIVER_COLOR, strokeWidth: 2 };
	const otherPath: MapObject = { type: "path", id: "o", layerId: "layer_terrain", points: pts(), closed: false, fill: "none", stroke: "#000000", strokeWidth: 2 };
	const regionPoly = poly("p", "layer_terrain", { region: "lake" });
	assert.ok(isTopDrawn(mountain));
	assert.ok(isTopDrawn(river));
	assert.ok(!isTopDrawn(closedPath)); // 闭合＝手绘区域，不是河流
	assert.ok(!isTopDrawn(otherPath));
	assert.ok(!isTopDrawn(regionPoly));
});

void test("drawTier：文字恒最顶层（2）＞山脉/河流（1）＞区域/普通（0）——v0.4.26+「文字显示到所有区域之上」", () => {
	const text: MapObject = { type: "text", id: "t", layerId: "layer_label", x: 0, y: 0, text: "甲国", fontSize: 22 };
	const mountain: MapObject = { type: "mountain", id: "m", layerId: "layer_terrain", x: 0, y: 0, size: 14 };
	const river: MapObject = {
		type: "path",
		id: "r",
		layerId: "layer_terrain",
		points: [
			{ x: 0, y: 0 },
			{ x: 1, y: 1 },
		],
		closed: false,
		fill: "none",
		stroke: RIVER_COLOR,
		strokeWidth: 2,
	};
	const regionPoly = poly("p", "layer_terrain", { region: "lake" });
	const city: MapObject = { type: "city", id: "c", layerId: "layer_label", x: 0, y: 0, name: "银风港", radius: 5, fill: "#000", stroke: "#fff", fontSize: 12 };
	assert.equal(drawTier(text), 2, "文字＝恒最顶层");
	assert.equal(drawTier(mountain), 1);
	assert.equal(drawTier(river), 1);
	assert.equal(drawTier(regionPoly), 0);
	assert.equal(drawTier(city), 0, "城市不是文字、不入顶层文字层");
});
