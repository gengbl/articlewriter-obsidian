// v0.4.25+ 世界地图面板：导出模块测试（map_export）——仅纯函数部分（exportTimestamp/buildMapSVG）；
// 位图链路（renderToCanvas/canvasToBlob/withWhiteBase）依赖 DOM canvas，node 环境不覆盖。
import test from "node:test";
import assert from "node:assert/strict";

import { buildMapSVG, exportTimestamp } from "./map_export";
import { MapState } from "./map_state";
import type { MapObject } from "./map_types";

void test("exportTimestamp：YYYYMMDD_HHMMSS 零填充", () => {
	assert.equal(exportTimestamp(new Date(2026, 11, 14, 9, 5, 3)), "20261214_090503");
	assert.equal(exportTimestamp(new Date(2026, 0, 1, 0, 0, 0)), "20260101_000000");
});

void test("buildMapSVG：空场景＝基础画布范围（空场景不加 pad）；骨架完整", () => {
	const st = new MapState();
	const svg = buildMapSVG(st);
	assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
	assert.ok(svg.includes('width="1600" height="1200"')); // 空场景＝基础画布原样
	assert.ok(svg.includes('viewBox="0 0 1600 1200"'));
	assert.ok(svg.replace(/\s+$/, "").endsWith("</svg>"));
	assert.ok(svg.includes("<defs>")); // 羊皮纸渐变/颗粒滤镜常量存在
});

void test("背景四分支：海洋铺海色／羊皮纸渐变／宣纸米白／素色底", () => {
	// 海洋
	const st1 = new MapState();
	st1.setOcean(true);
	const svg1 = buildMapSVG(st1);
	assert.ok(svg1.includes('<rect x="-30" y="-30" width="1660" height="1260" fill="#8caac8"/>'));

	// 羊皮纸（默认）
	const st2 = new MapState();
	const svg2 = buildMapSVG(st2);
	assert.ok(svg2.includes('fill="url(#parch)"'));
	assert.ok(svg2.includes('filter="url(#grain)"'));
	assert.ok(!svg2.includes('fill="url(#xuan)"'));

	// 宣纸（米白；v0.4.26+ 三态切换）
	const st4 = new MapState();
	st4.doc.gen.paperStyle = "xuan";
	const svg4 = buildMapSVG(st4);
	assert.ok(svg4.includes('fill="url(#xuan)"'));
	assert.ok(svg4.includes('filter="url(#xuangrain)"'));
	assert.ok(!svg4.includes('fill="url(#parch)"'));

	// 素色底
	const st3 = new MapState();
	st3.doc.gen.paperStyle = "plain";
	const svg3 = buildMapSVG(st3);
	assert.ok(svg3.includes('fill="#f5efdd"'));
	assert.ok(!svg3.includes('fill="url(#parch)"'));
	assert.ok(!svg3.includes('fill="url(#xuan)"'));
});

void test("对象导出：多边形坐标一位小数；隐藏图层跳过；海洋对象不按点集导出", () => {
	const st = new MapState();
	st.addObject({
		type: "polygon",
		id: "poly1",
		layerId: "layer_terrain",
		points: [
			{ x: 10.25, y: 20.75 },
			{ x: 30, y: 20 },
			{ x: 20, y: 40 },
		],
		fill: "#8fae6a",
		stroke: "#3d3226",
		strokeWidth: 2,
	});
	let svg = buildMapSVG(st);
	assert.ok(svg.includes('<polygon points="10.3,20.8 30.0,20.0 20.0,40.0"'));
	assert.ok(svg.includes('fill="#8fae6a"'));

	// 隐藏图层 → 跳过
	st.getLayer("layer_terrain")!.visible = false;
	svg = buildMapSVG(st);
	assert.ok(!svg.includes("<polygon"));

	// 海洋对象：背景已铺海色，对象本体不重复导出
	st.getLayer("layer_terrain")!.visible = true;
	st.setOcean(true);
	svg = buildMapSVG(st);
	const polyCount = (svg.match(/<polygon points="/g) || []).length;
	assert.equal(polyCount, 1); // 仅 poly1，海洋不出现
});

void test("路径导出：开放不填充无 Z；闭合带 Z 且填充", () => {
	const st = new MapState();
	st.addObject({
		type: "path",
		id: "open1",
		layerId: "layer_border",
		points: [
			{ x: 0, y: 0 },
			{ x: 10, y: 5 },
			{ x: 20, y: 0 },
		],
		closed: false,
		fill: "#8fae6a",
		stroke: "#3d3226",
		strokeWidth: 2,
	});
	st.addObject({
		type: "path",
		id: "closed1",
		layerId: "layer_border",
		points: [
			{ x: 50, y: 50 },
			{ x: 60, y: 50 },
			{ x: 55, y: 60 },
		],
		closed: true,
		fill: "#d6c08a",
		stroke: "#a48c58",
		strokeWidth: 1.2,
	});
	const svg = buildMapSVG(st);
	// 开放路径：M 开头、无 Z、强制不填充
	const openMatch = /<path d="M 0\.0 0\.0[^"]*"[^>]*\/>/.exec(svg);
	assert.ok(openMatch, "缺开放路径片段");
	assert.ok(!openMatch[0].includes(" Z"));
	assert.ok(openMatch[0].includes('fill="none"'));
	// 闭合路径：带 Z 且用对象填充色
	const closedMatch = /<path d="M 50\.0 50\.0[^"]*"[^>]*\/>/.exec(svg);
	assert.ok(closedMatch, "缺闭合路径片段");
	assert.ok(closedMatch[0].includes(" Z"));
	assert.ok(closedMatch[0].includes('fill="#d6c08a"'));
});

void test("文字导出：XML 转义；对齐锚点；光晕描边", () => {
	const st = new MapState();
	st.addObject({
		type: "text",
		id: "t1",
		layerId: "layer_label",
		x: 100,
		y: 100,
		text: 'A&B<C>D"E"',
		fontSize: 22,
		fill: "#2d2418",
		halo: true,
		align: "left",
	});
	const svg = buildMapSVG(st);
	assert.ok(svg.includes(">A&amp;B&lt;C&gt;D&quot;E&quot;</text>"));
	assert.ok(svg.includes('text-anchor="start"')); // left → start
	assert.ok(svg.includes('paint-order="stroke"')); // 光晕
	// 缺省对齐 → middle
	const st2 = new MapState();
	st2.addObject({ type: "text", id: "t2", layerId: "layer_label", x: 0, y: 0, text: "X", fontSize: 16 });
	assert.ok(buildMapSVG(st2).includes('text-anchor="middle"'));
});

void test("rgba 描边 → hex＋stroke-opacity", () => {
	const st = new MapState();
	st.addObject({
		type: "polygon",
		id: "p1",
		layerId: "layer_terrain",
		points: [
			{ x: 0, y: 0 },
			{ x: 10, y: 0 },
			{ x: 10, y: 10 },
		],
		fill: "#8fae6a",
		stroke: "rgba(61,50,38,0.55)",
		strokeWidth: 1.5,
	});
	const svg = buildMapSVG(st);
	assert.ok(svg.includes('stroke="#3d3226"')); // 61,50,38 → 3d3226
	assert.ok(svg.includes('stroke-opacity="0.55"'));
});

void test("装饰对象：直线/城市/山脉/波浪/罗盘/图例 各出片段", () => {
	const st = new MapState();
	const objs: MapObject[] = [
		{ type: "line", id: "l1", layerId: "layer_border", x1: 0, y1: 0, x2: 10, y2: 10, stroke: "#3d3226", strokeWidth: 2 },
		{ type: "city", id: "c1", layerId: "layer_label", x: 100, y: 100, name: "王都", radius: 5, fill: "#f5edd8", stroke: "#2d2418", fontSize: 13 },
		{ type: "mountain", id: "m1", layerId: "layer_terrain", x: 200, y: 200, size: 14 },
		{ type: "wave", id: "w1", layerId: "layer_terrain", x: 300, y: 300, size: 10 },
		{ type: "compass", id: "cp1", layerId: "layer_label", x: 400, y: 100, size: 60 },
		{ type: "legend", id: "lg1", layerId: "layer_label", x: 20, y: 400 },
	];
	for (const o of objs) st.addObject(o);
	const svg = buildMapSVG(st);
	assert.ok(svg.includes('<line x1="0" y1="0" x2="10" y2="10"'));
	assert.ok(svg.includes("<g><circle")); // 城市＝双圆＋名字
	assert.ok(svg.includes(">王都</text>"));
	assert.ok(svg.includes('d="M 186.0 208.4 L 200.0 187.4 L 214.0 208.4 Z"')); // 山脉轮廓（v0.4.26+ mountainGeometry：apex＝-0.9s）
	assert.ok(svg.includes('fill="rgba(255,253,245,0.95)"')); // 雪顶（象牙白）
	assert.ok(svg.includes('fill="rgba(93,76,55,0.35)"')); // 右坡阴影面
	assert.ok(svg.includes(" Q ")); // 波浪二次曲线
	assert.ok(svg.includes('<g transform="translate(400,100)"')); // 罗盘
	assert.ok(svg.includes('width="200"')); // 图例框宽
	assert.ok(svg.includes(">图 例</text>"));
});

void test("图层顺序＝绘制顺序；同层内对象顺序保持", () => {
	const st = new MapState();
	st.addObject({ type: "line", id: "first", layerId: "layer_terrain", x1: 0, y1: 0, x2: 1, y2: 1, stroke: "#3d3226", strokeWidth: 2 });
	st.addObject({ type: "line", id: "second", layerId: "layer_terrain", x1: 5, y1: 5, x2: 6, y2: 6, stroke: "#3d3226", strokeWidth: 2 });
	st.addObject({ type: "line", id: "bgline", layerId: "layer_bg", x1: 9, y1: 9, x2: 10, y2: 10, stroke: "#3d3226", strokeWidth: 2 });
	const svg = buildMapSVG(st);
	// layer_bg 在数组首位 → bgline 先出现
	assert.ok(svg.indexOf("x1=\"9\"") < svg.indexOf("x1=\"0\""));
	assert.ok(svg.indexOf("x1=\"0\"") < svg.indexOf("x1=\"5\""));
});

void test("buildMapSVG：文字恒最顶层（v0.4.26+「文字显示到所有区域之上」）——文档序文字在前也导出在全部区域色块与山脉之后", () => {
	const st = new MapState();
	// 文档序（最坏情况）：文字最先、区域色块其次、山脉最后——三者同层 layer_terrain
	st.addObject({ type: "text", id: "t1", layerId: "layer_terrain", x: 100, y: 100, text: "未命名", fontSize: 22 });
	st.addObject({
		type: "polygon",
		id: "p1",
		layerId: "layer_terrain",
		points: [
			{ x: 0, y: 0 },
			{ x: 200, y: 0 },
			{ x: 200, y: 200 },
		],
		fill: "#8fae6a",
		stroke: "none",
		strokeWidth: 1.5,
		region: "country",
	});
	st.addObject({ type: "mountain", id: "m1", layerId: "layer_terrain", x: 50, y: 50, size: 14 });
	const svg = buildMapSVG(st);
	const iT = svg.indexOf(">未命名</text>");
	const iP = svg.indexOf("<polygon points=");
	const iM = svg.indexOf("<path d="); // 本测试唯一 path＝山脉
	assert.ok(iT >= 0 && iP >= 0 && iM >= 0, "三个对象都应导出");
	assert.ok(iP < iM, "山脉（tier 1）在区域色块（tier 0）之后");
	assert.ok(iP < iT, "文字（tier 2）在区域色块之后＝盖过一切区域");
	assert.ok(iM < iT, "文字也在山脉之后＝标签永远可读");
});
