// v0.4.25+ 世界地图面板：图例条目计算测试（map_legend）——国家去重/海域/区域聚合/固定三条/框尺寸。
import test from "node:test";
import assert from "node:assert/strict";

import { legendBoxSize, legendEntries, type LegendEntry } from "./map_legend";
import { emptyMapDoc } from "./map_types";
import type { MapObject, MapPolygonObj } from "./map_types";

function countryPoly(id: string, country: string, fill: string, layerId = "layer_terrain", island = false): MapPolygonObj {
	return {
		type: "polygon",
		id,
		layerId,
		points: [
			{ x: 0, y: 0 },
			{ x: 10, y: 0 },
			{ x: 10, y: 10 },
		],
		fill,
		stroke: "#3d3226",
		strokeWidth: 1.5,
		country,
		...(island ? { island: true } : {}),
	};
}

void test("国家条目：按国名去重取首个填充色；顺序＝首次出现序", () => {
	const objects: MapObject[] = [
		countryPoly("a", "艾瑟兰", "#8fae6a"),
		countryPoly("b", "艾瑟兰", "#c97b4a"), // 同国不同块 → 不重复
		countryPoly("c", "砂之国", "#a8926b"),
	];
	const entries = legendEntries(emptyMapDoc().layers, objects);
	const colorEntries = entries.filter((e) => e.kind === "color");
	assert.equal(colorEntries.length, 2);
	assert.deepEqual(colorEntries[0], { kind: "color", label: "艾瑟兰", color: "#8fae6a" });
	assert.deepEqual(colorEntries[1], { kind: "color", label: "砂之国", color: "#a8926b" });
});

void test("国家条目上限 10 条", () => {
	const objects: MapObject[] = [];
	for (let i = 0; i < 15; i++) objects.push(countryPoly("p" + String(i), "国" + String(i), "#8fae6a"));
	const entries = legendEntries(emptyMapDoc().layers, objects);
	assert.equal(entries.filter((e) => e.kind === "color").length, 10);
});

void test("fill=none 的国家块不进图例", () => {
	const objects: MapObject[] = [countryPoly("a", "空国", "none")];
	const entries = legendEntries(emptyMapDoc().layers, objects);
	assert.equal(entries.filter((e) => e.kind === "color").length, 0);
});

void test("归属标注（attached）不提供国家色样＝落到区域类型聚合（v0.4.26+ 用户要求：归属＝纯属性、颜色独立）", () => {
	// attached 区域排在中国土之前——旧行为会顶着自己的颜色抢先占据「艾瑟兰」条目
	const attached: MapPolygonObj = { ...countryPoly("att", "艾瑟兰", "#7fa8a0"), attached: true, region: "forest" };
	const objects: MapObject[] = [attached, countryPoly("a", "艾瑟兰", "#8fae6a")];
	const entries = legendEntries(emptyMapDoc().layers, objects);
	const colorEntries = entries.filter((e) => e.kind === "color");
	assert.equal(colorEntries.length, 1);
	assert.deepEqual(colorEntries[0], { kind: "color", label: "艾瑟兰", color: "#8fae6a" }); // 国家条目＝真正国土色
	// attached 自己的颜色按区域类型（forest）聚合进 region 条目
	assert.ok(entries.some((e) => e.kind === "region" && e.label === "森林"));
});

void test("海域条目：存在可见海洋底色才追加（国家条目之后）", () => {
	const layers = emptyMapDoc().layers;
	const noOcean = legendEntries(layers, [countryPoly("a", "艾瑟兰", "#8fae6a")]);
	assert.equal(noOcean.some((e) => e.kind === "region" && e.label === "海域"), false);

	const ocean: MapPolygonObj = {
		type: "polygon",
		id: "sea",
		layerId: "layer_terrain",
		points: [
			{ x: 0, y: 0 },
			{ x: 100, y: 0 },
			{ x: 100, y: 100 },
		],
		fill: "#8caac8",
		stroke: "#8caac8",
		strokeWidth: 1,
		ocean: true,
	};
	const withOcean = legendEntries(layers, [ocean, countryPoly("a", "艾瑟兰", "#8fae6a")]);
	const seaIdx = withOcean.findIndex((e) => e.kind === "region" && e.label === "海域");
	const firstCountry = withOcean.findIndex((e) => e.kind === "color");
	assert.ok(seaIdx > firstCountry); // 国家色块在前、海域在后
});

void test("区域条目：非国家区域按类型聚合去重；隐藏图层不参与", () => {
	const doc = emptyMapDoc();
	const layers = doc.layers;
	layers[1].visible = false; // 地形层隐藏
	const lake: MapPolygonObj = {
		type: "polygon",
		id: "lake1",
		layerId: "layer_terrain",
		points: [
			{ x: 0, y: 0 },
			{ x: 5, y: 0 },
			{ x: 5, y: 5 },
		],
		fill: "#7a9ebd",
		stroke: "#46648a",
		strokeWidth: 1.2,
		region: "lake",
	};
	const forest: MapPolygonObj = {
		type: "polygon",
		id: "forest1",
		layerId: "layer_border", // 可见层
		points: [
			{ x: 0, y: 0 },
			{ x: 5, y: 0 },
			{ x: 5, y: 5 },
		],
		fill: "#608a54",
		stroke: "#3a5c36",
		strokeWidth: 1.2,
		region: "forest",
	};
	const forest2: MapPolygonObj = { ...forest, id: "forest2" }; // 同类型第二块 → 聚合去重
	const entries = legendEntries(layers, [lake, forest, forest2]);
	const regionLabels = entries.filter((e) => e.kind === "region").map((e) => (e.kind === "region" ? e.label : ""));
	assert.deepEqual(regionLabels, ["森林"]); // 湖泊在隐藏层 → 不出现；森林去重为一条
	const forestEntry = entries.find((e) => e.kind === "region");
	assert.deepEqual(forestEntry, { kind: "region", label: "森林", fill: "#608a54", stroke: "#3a5c36", dash: [7, 4] });
});

void test("region=country 的多边形不走区域聚合（由国家或忽略）", () => {
	const obj: MapPolygonObj = {
		type: "polygon",
		id: "x",
		layerId: "layer_terrain",
		points: [
			{ x: 0, y: 0 },
			{ x: 5, y: 0 },
			{ x: 5, y: 5 },
		],
		fill: "#8fae6a",
		stroke: "#3d3226",
		strokeWidth: 1.5,
		region: "country",
	};
	const entries = legendEntries(emptyMapDoc().layers, [obj]);
	assert.equal(entries.filter((e) => e.kind === "region").length, 0);
});

void test("固定尾部三条：山脉/城市/河流（顺序固定）", () => {
	const entries = legendEntries(emptyMapDoc().layers, []);
	assert.equal(entries.length, 3);
	assert.deepEqual(entries.map((e) => e.label), ["山脉", "城市", "河流"]);
	assert.deepEqual(entries[0], { kind: "mountain", label: "山脉" });
	assert.deepEqual(entries[1], { kind: "city", label: "城市" });
	assert.deepEqual(entries[2], { kind: "river", label: "河流" });
});

void test("legendBoxSize：w 固定 200；h＝46＋26×条数＋12", () => {
	assert.deepEqual(legendBoxSize([]), { w: 200, h: 58 });
	const five: LegendEntry[] = [];
	for (let i = 0; i < 5; i++) five.push({ kind: "mountain", label: "x" });
	assert.deepEqual(legendBoxSize(five), { w: 200, h: 46 + 5 * 26 + 12 });
});
