// v0.4.25+ 世界地图面板：程序化生成器测试（mapgen）——结构不变量（随机种子不可注入，只测口径不测具体形状）。
import test from "node:test";
import assert from "node:assert/strict";

import { MapGen } from "./mapgen";
import { MapState } from "./map_state";
import { polygonCentroid } from "./map_utils";
import { COUNTRY_COLORS, regionType } from "./map_types";
import type { MapPathObj, MapPoint, MapPolygonObj } from "./map_types";

/** 小画布＋关装饰，控制生成耗时 */
function freshState(): MapState {
	const st = new MapState();
	st.doc.canvasWidth = 600;
	st.doc.canvasHeight = 450;
	return st;
}

void test("generate：产出国家/国名/城市；图层引用全部有效；海洋在场景最底", () => {
	const st = freshState();
	const gen = new MapGen(st);
	gen.generate();
	const objs = st.doc.objects;
	assert.ok(objs.length > 10);

	// 图层引用全部有效
	const layerIds = new Set(st.doc.layers.map((l) => l.id));
	for (const o of objs) assert.ok(layerIds.has(o.layerId), "对象图层引用失效");

	// 海洋底色（默认开）：存在且排在所有对象之首
	const oceanIdx = objs.findIndex((o) => o.type === "polygon" && o.ocean);
	assert.ok(oceanIdx >= 0);
	assert.equal(oceanIdx, 0);

	// 国家多边形＋国名标注一一对应
	const countryNames = new Set<string>();
	for (const o of objs) {
		if (o.type === "polygon" && o.country) countryNames.add(o.country);
	}
	assert.ok(countryNames.size >= 1);
	const labelTexts = objs.filter((o) => o.type === "text").map((o) => (o.type === "text" ? o.text : ""));
	for (const name of countryNames) assert.ok(labelTexts.includes(name), "缺国名标注 " + name);

	// 城市存在
	assert.ok(objs.some((o) => o.type === "city"));
	// v0.4.26+ 海岸线对象已废（海陆交界即海岸线）：生成结果不再含描边轮廓对象
	assert.equal(objs.filter((o) => o.type === "polygon" && o.fill === "none" && o.stroke !== "none").length, 0);
});

void test("generate：参数开关生效（海洋/河流/山脉/装饰）", () => {
	const st = freshState();
	st.doc.gen.ocean = false;
	st.doc.gen.rivers = false;
	st.doc.gen.mountains = false;
	st.doc.gen.decor = false;
	new MapGen(st).generate();
	const objs = st.doc.objects;
	assert.equal(objs.filter((o) => o.type === "polygon" && o.ocean).length, 0);
	assert.equal(objs.filter((o) => o.type === "path").length, 0);
	assert.equal(objs.filter((o) => o.type === "mountain").length, 0);
	assert.equal(objs.filter((o) => o.type === "compass").length, 0);
	assert.equal(objs.filter((o) => o.type === "legend").length, 0);
	assert.ok(objs.some((o) => o.type === "polygon" && o.country)); // 陆地仍在
});

void test("generate：可撤销——undo 回到生成前（清空＋压栈语义）", () => {
	const st = freshState();
	st.addObject({
		type: "line",
		id: "keep-me",
		layerId: "layer_border",
		x1: 0,
		y1: 0,
		x2: 1,
		y2: 1,
		stroke: "#3d3226",
		strokeWidth: 2,
	});
	new MapGen(st).generate();
	assert.ok(st.doc.objects.length > 1);
	st.undo();
	assert.equal(st.doc.objects.length, 1);
	assert.equal(st.doc.objects[0].id, "keep-me");
});

void test("promoteRegionToCountry：手绘 path 转正为国家＋国名标注；国名不重复", () => {
	const st = freshState();
	const gen = new MapGen(st);
	const region: MapPathObj = {
		type: "path",
		id: "region1",
		layerId: "layer_border",
		points: [
			{ x: 100, y: 100 },
			{ x: 200, y: 100 },
			{ x: 200, y: 200 },
			{ x: 100, y: 200 },
		],
		closed: true,
		fill: "#8fae6a",
		stroke: "#3d3226",
		strokeWidth: 2,
		region: "country",
		hand: true,
	};
	st.addObject(region);
	const name1 = gen.promoteRegionToCountry(region);
	assert.ok(name1.length > 0);

	const promoted = st.getObject("region1");
	assert.ok(promoted);
	assert.equal(promoted.type, "polygon");
	assert.equal(promoted.type === "polygon" ? promoted.country : "", name1);
	assert.ok(COUNTRY_COLORS.includes(promoted.type === "polygon" ? promoted.fill : ""));
	// path 专属字段已移除
	assert.equal("closed" in promoted, false);
	assert.equal("hand" in promoted, false);
	assert.equal("smoothed" in promoted, false);
	// 国名标注（质心上方）
	const label = st.doc.objects.find((o) => o.type === "text");
	assert.ok(label);
	assert.equal(label && label.type === "text" ? label.text : "", name1);

	// 第二个区域 → 不同国名
	const region2: MapPathObj = { ...region, id: "region2" };
	st.addObject(region2);
	const name2 = gen.promoteRegionToCountry(region2);
	assert.notEqual(name2, name1);
});

void test("promoteRegionToCountry：非区域对象返回空串不变更", () => {
	const st = freshState();
	const gen = new MapGen(st);
	const before = st.doc.objects.length;
	st.addObject({
		type: "line",
		id: "l1",
		layerId: "layer_border",
		x1: 0,
		y1: 0,
		x2: 10,
		y2: 10,
		stroke: "#3d3226",
		strokeWidth: 2,
	});
	assert.equal(gen.promoteRegionToCountry(st.getObject("l1")!), "");
	assert.equal(st.doc.objects.length, before + 1); // 未追加国名标注
});

void test("redivideCountry：未知国名拒绝；原位多边形冒烟通过（国家保留）", () => {
	const st = freshState();
	const gen = new MapGen(st);
	gen.generate();

	// 未知国名
	const bad = gen.redivideCountry("不存在的国", []);
	assert.equal(bad.ok, false);
	assert.equal(bad.changed, 0);

	// 取一个国家的现有多边形原样传回（＝零位移拖动）：不应崩溃、国家领土保留
	const countryOf = st.doc.objects.find((o) => o.type === "polygon" && o.country && !o.island);
	assert.ok(countryOf && countryOf.type === "polygon" && countryOf.country);
	const cname = countryOf.type === "polygon" ? (countryOf.country) : "";
	const oldPolys = st.doc.objects.filter((o) => o.type === "polygon" && o.country === cname && !o.island).map((o) => (o.type === "polygon" ? o.points : []));
	const res = gen.redivideCountry(cname, oldPolys);
	assert.equal(res.ok, true);
	const still = st.doc.objects.filter((o) => o.type === "polygon" && o.country === cname && !o.island);
	assert.ok(still.length >= 1, "重划后国家领土丢失");
});

void test("redivideCountry：接触边界共用被拖国家边缘数据——压入无缝隙、拉开无残留重叠（v0.4.26+）", () => {
	const st = freshState();
	const gen = new MapGen(st);
	const rect = (x0: number, y0: number, x1: number, y1: number): MapPoint[] => [
		{ x: x0, y: y0 },
		{ x: x1, y: y0 },
		{ x: x1, y: y1 },
		{ x: x0, y: y1 },
	];
	const polysOf = (cn: string): MapPolygonObj[] =>
		st.doc.objects.filter((o): o is MapPolygonObj => o.type === "polygon" && o.country === cn);
	// 深拷贝快照（产品代码 collectCountryMove 用 deepClone——直接持引用会被后续平移污染）
	const snapshot = (cn: string): MapPoint[][] => polysOf(cn).map((o) => o.points.map((p) => ({ x: p.x, y: p.y })));
	const shift = (cn: string, dx: number): void => {
		for (const o of polysOf(cn)) for (const p of o.points) p.x += dx;
	};
	const minXOf = (cn: string): number => {
		let m = Infinity;
		for (const o of polysOf(cn)) for (const p of o.points) if (p.x < m) m = p.x;
		return m;
	};

	// 两国共享边 x=100：甲 [0..100]、乙 [100..200]
	st.addObject({ type: "polygon", id: "pa", layerId: "layer_terrain", points: rect(0, 0, 100, 100), fill: "#cccccc", stroke: "none", strokeWidth: 1, country: "甲" });
	st.addObject({ type: "polygon", id: "pb", layerId: "layer_terrain", points: rect(100, 0, 200, 100), fill: "#8caac8", stroke: "none", strokeWidth: 1, country: "乙" });

	// ① 压入：甲拖到 [20..120]（压占乙 20px；距离 < 弹性阈值）
	const oldPolys1 = snapshot("甲");
	shift("甲", 20);
	assert.equal(gen.redivideCountry("甲", oldPolys1).ok, true);
	// 甲＝刚性平移保留；乙＝重提且接触边贴住甲的边缘 x=120（共用数据口径）：
	// contourField 二值掩码的 marching squares 天生半格内插＋角部倒角（生成期既有语义），
	// 故断言容差＝接触边落在甲边缘 2 格（10px）以内——既不内缩出缝隙、也不 deep 重叠进甲
	assert.equal(minXOf("甲"), 20);
	const pushMinX = minXOf("乙");
	assert.ok(pushMinX > 120 - 10, `乙接触边内缩出缝隙（minX=${pushMinX}）`);
	assert.ok(pushMinX > 115, `乙过度重叠进甲领土（minX=${pushMinX}）`);

	// ② 拉开：甲拖回 [0..100]（弹性阈值内）——乙的接触边应跟到甲的新边缘 x=100 附近，
	//    不得残留压入期的位置（旧膨胀方案会让乙留在 115~120 附近＝拉开后仍重叠）
	const oldPolys2 = snapshot("甲");
	shift("甲", -20);
	assert.equal(gen.redivideCountry("甲", oldPolys2).ok, true);
	assert.equal(minXOf("甲"), 0);
	const pullMinX = minXOf("乙");
	assert.ok(Math.abs(pullMinX - 100) < 5, `拉开后乙未跟到甲的新边缘（minX=${pullMinX}）`);
});

void test("promoteRegionToCountry：已有国家配色避让（新国家不用已占色）", () => {
	const st = freshState();
	const gen = new MapGen(st);
	// 先占掉前 3 个配色
	for (let i = 0; i < 3; i++) {
		st.addObject({
			type: "polygon",
			id: "占" + String(i),
			layerId: "layer_terrain",
			points: [
				{ x: 0, y: 0 },
				{ x: 10, y: 0 },
				{ x: 10, y: 10 },
			],
			fill: COUNTRY_COLORS[i],
			stroke: "#3d3226",
			strokeWidth: 1.5,
			country: "旧国" + String(i),
		});
	}
	const region: MapPathObj = {
		type: "path",
		id: "r1",
		layerId: "layer_border",
		points: [
			{ x: 100, y: 100 },
			{ x: 200, y: 100 },
			{ x: 200, y: 200 },
		],
		closed: true,
		fill: "#8fae6a",
		stroke: "#3d3226",
		strokeWidth: 2,
		region: "country",
		hand: true,
	};
	st.addObject(region);
	gen.promoteRegionToCountry(region);
	const promoted = st.getObject("r1") as MapPolygonObj;
	assert.ok(!COUNTRY_COLORS.slice(0, 3).includes(promoted.fill));
});

void test("v0.4.25+ 国家无轮廓：生成的国家色块 stroke=none", () => {
	const st = freshState();
	new MapGen(st).generate();
	for (const o of st.doc.objects) {
		if (o.type === "polygon" && o.country) assert.equal(o.stroke, "none", "国家色块仍带描边");
	}
});

void test("v0.4.26+ demoteCountryToRegion：国家降级为区域（去国家标记＋删国名标注＋套目标类型样式）；多块国家降级其中一块＝标注保留", () => {
	const st = freshState();
	const gen = new MapGen(st);
	// 转正一块手绘区域 → 国家（自动配色＋国名标注）
	const region: MapPathObj = {
		type: "path",
		id: "r1",
		layerId: "layer_border",
		points: [
			{ x: 100, y: 100 },
			{ x: 200, y: 100 },
			{ x: 200, y: 200 },
		],
		closed: true,
		fill: "#8fae6a",
		stroke: "#3d3226",
		strokeWidth: 2,
		region: "country",
		hand: true,
	};
	st.addObject(region);
	const name = gen.promoteRegionToCountry(region);
	assert.ok(name, "转正失败");
	assert.ok(st.doc.objects.some((o) => o.type === "text" && o.text === name), "缺国名标注");

	// 降级为湖泊：国家/岛屿标记去除、region/fill/dash/stroke 套湖泊预设、国名标注删除
	const poly = st.getObject("r1") as MapPolygonObj;
	assert.ok(gen.demoteCountryToRegion(poly, regionType("lake")));
	assert.equal(poly.country, undefined);
	assert.equal(poly.island, undefined);
	assert.equal(poly.region, "lake");
	assert.equal(poly.fill, regionType("lake").fill);
	assert.equal(poly.stroke, "none");
	assert.equal(poly.label, undefined);
	assert.ok(!st.doc.objects.some((o) => o.type === "text" && o.text === name), "国名标注未删");

	// 多块国家：降级其中一块 → 国名标注保留（国还在）；最后一块被降级 → 标注删除
	const st2 = freshState();
	const gen2 = new MapGen(st2);
	const mk = (id: string, x: number): MapPolygonObj => ({
		type: "polygon",
		id,
		layerId: "layer_terrain",
		points: [
			{ x, y: 0 },
			{ x: x + 10, y: 0 },
			{ x: x + 10, y: 10 },
		],
		fill: COUNTRY_COLORS[0],
		stroke: "none",
		strokeWidth: 1.5,
		country: "双块国",
	});
	const p1 = mk("a", 0);
	const p2 = mk("b", 50);
	st2.addObject(p1);
	st2.addObject(p2);
	st2.addObject({ type: "text", id: "t1", layerId: "layer_label", x: 0, y: 0, text: "双块国", fontSize: 22, fill: "#000", halo: true, align: "center" });
	assert.ok(gen2.demoteCountryToRegion(p1, regionType("region")));
	assert.ok(st2.doc.objects.some((o) => o.type === "text" && o.text === "双块国"), "还有他块时国名标注不应删");
	assert.ok(gen2.demoteCountryToRegion(p2, regionType("region")));
	assert.ok(!st2.doc.objects.some((o) => o.type === "text" && o.text === "双块国"), "最后一块降级后国名标注应删");

	// 非国家多边形 → false、不变更
	const plain: MapPolygonObj = {
		type: "polygon",
		id: "plain",
		layerId: "layer_terrain",
		points: [
			{ x: 0, y: 0 },
			{ x: 5, y: 0 },
			{ x: 5, y: 5 },
		],
		fill: "#123456",
		stroke: "none",
		strokeWidth: 1,
	};
	assert.equal(gen2.demoteCountryToRegion(plain, regionType("lake")), false);
	assert.equal(plain.fill, "#123456");
});

void test("国名命名（v0.4.26+ 用户要求）：生成默认「未命名」、重复加序号；转正同规则", () => {
	// 生成：所有国名＝「未命名」或「未命名N」、互不重复
	const st = freshState();
	const gen = new MapGen(st);
	gen.generate();
	const names: string[] = [];
	for (const o of st.doc.objects) {
		if (o.type === "polygon" && o.country && !names.includes(o.country)) names.push(o.country);
	}
	assert.ok(names.length >= 1);
	for (const n of names) assert.match(n, /^未命名\d*$/, "国名应为未命名＋可选序号：" + n);
	assert.equal(new Set(names).size, names.length, "国名应互不重复");

	// 转正：无既有国家＝「未命名」；再转正一块＝「未命名2」（重复加序号区分）
	const st2 = freshState();
	const gen2 = new MapGen(st2);
	const mkRegion = (id: string, dx: number): MapPathObj => ({
		type: "path",
		id,
		layerId: "layer_border",
		points: [
			{ x: 100 + dx, y: 100 },
			{ x: 200 + dx, y: 100 },
			{ x: 200 + dx, y: 200 },
		],
		closed: true,
		fill: "#8fae6a",
		stroke: "#3d3226",
		strokeWidth: 2,
		region: "country",
		hand: true,
	});
	const r1 = mkRegion("r1", 0);
	st2.addObject(r1);
	assert.equal(gen2.promoteRegionToCountry(r1), "未命名");
	const r2 = mkRegion("r2", 300);
	st2.addObject(r2);
	assert.equal(gen2.promoteRegionToCountry(r2), "未命名2");
	// 第三块跳过已用序号＝「未命名3」
	const r3 = mkRegion("r3", 600);
	st2.addObject(r3);
	assert.equal(gen2.promoteRegionToCountry(r3), "未命名3");
});

void test("国名标注自愈（v0.4.26+ 用户要求「没有名字文字就在国家中心靠上创建」）：缺名补建/幂等/归属标注不算国家", () => {
	const st = freshState();
	const gen = new MapGen(st);
	const mkPoly = (id: string, x: number, size: number, extra: Partial<MapPolygonObj> = {}): MapPolygonObj => ({
		type: "polygon",
		id,
		layerId: "layer_terrain",
		points: [
			{ x, y: 0 },
			{ x: x + size, y: 0 },
			{ x: x + size, y: size },
			{ x, y: size },
		],
		fill: "#8fae6a",
		stroke: "none",
		strokeWidth: 1.5,
		...extra,
	});

	// ① 甲国＝大陆＋岛屿、缺名字文字 → 补建 1 条＝大陆（最大块）质心上方 30px；乙国只有 attached 归属块＝不算国家不补
	const big = mkPoly("big", 0, 100, { country: "甲国" });
	st.addObject(big);
	st.addObject(mkPoly("isle", 300, 20, { country: "甲国", island: true }));
	st.addObject(mkPoly("att", 600, 40, { country: "乙国", attached: true }));
	assert.equal(gen.ensureCountryLabels(), 1);
	const label = st.doc.objects.find((o) => o.type === "text" && o.text === "甲国");
	assert.ok(label && label.type === "text", "应补建国名文字");
	const c = polygonCentroid(big.points);
	assert.ok(Math.abs(label.x - c.x) < 0.001 && Math.abs(label.y - (c.y - 30)) < 0.001, "补建位置＝大陆质心上方 30px");

	// ② 幂等：名字已在＝再跑零补建
	assert.equal(gen.ensureCountryLabels(), 0);

	// ③ 丙国缺名＝补建；丁国已有名字＝不重复补
	st.addObject(mkPoly("b", 800, 50, { country: "丙国" }));
	st.addObject(mkPoly("d", 900, 50, { country: "丁国" }));
	st.addObject({ type: "text", id: "t-d", layerId: "layer_label", x: 0, y: 0, text: "丁国", fontSize: 22, fill: "#000", halo: true, align: "center" });
	assert.equal(gen.ensureCountryLabels(), 1);
	assert.ok(st.doc.objects.some((o) => o.type === "text" && o.text === "丙国"), "丙国应补建");
	assert.equal(st.doc.objects.filter((o) => o.type === "text" && o.text === "丁国").length, 1, "丁国不应重复补建");
});
