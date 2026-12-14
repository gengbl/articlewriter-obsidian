// v0.4.25+ 世界地图面板：程序化生成器测试（mapgen）——结构不变量（随机种子不可注入，只测口径不测具体形状）。
import test from "node:test";
import assert from "node:assert/strict";

import { MapGen } from "./mapgen";
import { MapState } from "./map_state";
import { COUNTRY_COLORS } from "./map_types";
import type { MapPathObj, MapPolygonObj } from "./map_types";

/** 小画布＋关装饰，控制生成耗时 */
function freshState(): MapState {
	const st = new MapState();
	st.doc.canvasWidth = 600;
	st.doc.canvasHeight = 450;
	return st;
}

void test("generate：产出国家/国名/城市/海岸线；图层引用全部有效；海洋在场景最底", () => {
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
	// 海岸线存在（有陆地必有海岸）
	assert.ok(objs.some((o) => o.type === "polygon" && o.coast));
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
