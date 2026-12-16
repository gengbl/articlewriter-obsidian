// v0.4.25+ 世界地图面板：地图数据序列化测试（map_doc）——
// 全对象类型往返、图层名称映射、内容净化、默认值省略、宽容解析与非法输入；
// 《场景.md》内嵌段（formatMapSection/extractMapSection/upsertMapSection，《世界地图.md》废除后的唯一存储位）。
import test from "node:test";
import assert from "node:assert/strict";

import { extractMapSection, formatMapDoc, formatMapSection, MAP_DOC_TITLE, MAP_SECTION_TITLE, parseMapDoc, upsertMapSection } from "./map_doc";
import { BACKGROUND_OPTIONS, BG_OCEAN_ID, emptyMapDoc, parsePaperStyle, RIVER_COLOR } from "./map_types";
import type { MapDoc, MapObject } from "./map_types";

/** 构造一份覆盖全部 9 种对象类型＋自定义图层的文档 */
function sampleDoc(): MapDoc {
	const doc = emptyMapDoc();
	doc.canvasWidth = 800;
	doc.canvasHeight = 600;
	doc.elasticContactPx = 80;
	doc.gen.countryCount = 7;
	doc.gen.rivers = false;
	doc.gen.paperStyle = "plain";
	doc.layers.push({ id: "layer_extra", name: "附加层", visible: false });
	doc.objects = [
		{
			type: "polygon",
			id: "p_ocean",
			layerId: "layer_terrain",
			points: [
				{ x: 0, y: 0 },
				{ x: 800, y: 0 },
				{ x: 800, y: 600 },
				{ x: 0, y: 600 },
			],
			fill: "#8caac8",
			stroke: "#8caac8",
			strokeWidth: 1,
			ocean: true,
		},
		{
			type: "polygon",
			id: "p_country",
			layerId: "layer_terrain",
			points: [
				{ x: 100, y: 100 },
				{ x: 300, y: 120 },
				{ x: 280, y: 300 },
			],
			fill: "#8fae6a",
			stroke: "none", // v0.4.25+ 国家色块一律无轮廓（解析时强制，旧描边剥掉）
			strokeWidth: 1.5,
			country: "艾瑟兰",
		},
		{
			type: "polygon",
			id: "p_region",
			layerId: "layer_extra",
			points: [
				{ x: 400, y: 200 },
				{ x: 460, y: 220 },
				{ x: 440, y: 280 },
				{ x: 390, y: 260 },
			],
			fill: "#7a9ebd",
			stroke: "none",
			strokeWidth: 1.2,
			dash: [7, 4],
			region: "lake",
			label: "澄湖",
		},
		{
			type: "path",
			id: "path_hand",
			layerId: "layer_border",
			points: [
				{ x: 10, y: 10 },
				{ x: 50, y: 30 },
				{ x: 90, y: 12 },
			],
			closed: false,
			fill: "none",
			stroke: "#3d3226",
			strokeWidth: 3,
			hand: true,
			smoothed: true,
		},
		{
			type: "path",
			id: "path_river",
			layerId: "layer_terrain",
			points: [
				{ x: 200, y: 100 },
				{ x: 260, y: 180 },
				{ x: 240, y: 300 },
			],
			closed: false,
			fill: "none",
			stroke: RIVER_COLOR,
			strokeWidth: 2,
		},
		{
			type: "path",
			id: "path_closed",
			layerId: "layer_extra",
			points: [
				{ x: 500, y: 400 },
				{ x: 560, y: 400 },
				{ x: 530, y: 450 },
			],
			closed: true,
			fill: "#d6c08a",
			stroke: "none",
			strokeWidth: 1.2,
			region: "desert",
		},
		{
			type: "line",
			id: "line_1",
			layerId: "layer_border",
			x1: 10,
			y1: 20,
			x2: 110,
			y2: 120,
			stroke: "#3d3226",
			strokeWidth: 2,
		},
		{
			type: "text",
			id: "text_1",
			layerId: "layer_label",
			x: 400,
			y: 50,
			text: "北方要地",
			fontSize: 22,
			fill: "#2d2418",
			halo: true,
			align: "left",
		},
		{
			type: "city",
			id: "city_1",
			layerId: "layer_label",
			x: 150,
			y: 200,
			name: "王都",
			radius: 5,
			fill: "#f5edd8",
			stroke: "#2d2418",
			fontSize: 13,
		},
		{
			type: "mountain",
			id: "mtn_1",
			layerId: "layer_terrain",
			x: 600,
			y: 150,
			size: 16,
		},
		{
			type: "wave",
			id: "wave_1",
			layerId: "layer_terrain",
			x: 700,
			y: 500,
			size: 10,
		},
		{
			type: "compass",
			id: "compass_1",
			layerId: "layer_label",
			x: 720,
			y: 80,
			size: 60,
		},
		{
			type: "legend",
			id: "legend_1",
			layerId: "layer_label",
			x: 20,
			y: 420,
		},
	];
	return doc;
}

/** 去运行态身份比较：对象 id 与图层 id 载入时均重新生成（自定义层名保留）→ 图层换算成名称再比 */
function stripRuntimeIds(doc: MapDoc, objects: MapObject[]): Array<Record<string, unknown>> {
	const nameOf = (id: string): string => doc.layers.find((l) => l.id === id)?.name || "";
	return objects.map((o) => {
		const cp: Record<string, unknown> = { ...o };
		delete cp.id;
		cp.layer = nameOf(o.layerId);
		delete cp.layerId;
		return cp;
	});
}

void test("parseMapDoc：非地图文档返回 null", () => {
	assert.equal(parseMapDoc("# 场景\n\n## 桥下\n- 描述：夜雨\n"), null);
	assert.equal(parseMapDoc(""), null);
	assert.equal(parseMapDoc("随便一段文字，没有任何属性行"), null);
});

void test("画布行解析：×/x/X 通配；非法值忽略", () => {
	const base = "# 世界地图\n\n- 画布：1600×1200\n";
	const d1 = parseMapDoc(base);
	assert.equal(d1?.canvasWidth, 1600);
	assert.equal(d1?.canvasHeight, 1200);
	const d2 = parseMapDoc("# 世界地图\n\n- 画布：800x600\n");
	assert.equal(d2?.canvasWidth, 800);
	const d3 = parseMapDoc("# 世界地图\n\n- 画布：abc\n");
	assert.equal(d3, null); // 非法画布值＋无 H2 段＝不认作地图文档
	const d4 = parseMapDoc("# 世界地图\n\n## 对象\n\n- 画布：abc\n");
	assert.equal(d4?.canvasWidth, 1600); // 有 H2 段时画布行非法不影响默认画布
});

void test("formatMapDoc：标题/画布行/三段结构规范序", () => {
	const text = formatMapDoc(emptyMapDoc());
	const lines = text.split("\n");
	assert.equal(lines[0], "# " + MAP_DOC_TITLE);
	assert.ok(text.includes("- 画布：1600×1200"));
	assert.ok(text.includes("## 生成参数"));
	assert.ok(text.includes("## 图层"));
	assert.ok(text.includes("## 对象"));
	assert.ok(text.includes("- 国家数：5"));
	assert.ok(text.includes("- 河流：开"));
	assert.ok(text.includes("- 弹性接触：100"));
	assert.ok(text.includes("- 背景：显示"));
	assert.ok(text.endsWith("\n"));
});

void test("生成参数解析：越界夹取；开关值宽容（开/是/true/1）", () => {
	const text = [
		"# 世界地图",
		"",
		"## 生成参数",
		"- 国家数：99",
		"- 地形：-5",
		"- 细节：130",
		"- 河流：是",
		"- 山脉：关",
		"- 海洋：1",
		"- 装饰：true",
		"- 弹性接触：42",
		"",
	].join("\n");
	const doc = parseMapDoc(text);
	assert.equal(doc?.gen.countryCount, 12);
	assert.equal(doc?.gen.terrain, 0);
	assert.equal(doc?.gen.detail, 100);
	assert.equal(doc?.gen.rivers, true);
	assert.equal(doc?.gen.mountains, false);
	assert.equal(doc?.gen.ocean, true);
	assert.equal(doc?.gen.decor, true);
	assert.equal(doc?.elasticContactPx, 42);
});

void test("纸质背景三态：新「纸底」行＋旧「羊皮纸」布尔迁移（v0.4.26+）", () => {
	// 新行：素色/羊皮纸/宣纸（米白）
	const mk = (line: string): string | null =>
		parseMapDoc(["# 世界地图", "", "## 生成参数", line, ""].join("\n"))?.gen.paperStyle ?? null;
	assert.equal(mk("- 纸底：素色"), "plain");
	assert.equal(mk("- 纸底：羊皮纸"), "parchment");
	assert.equal(mk("- 纸底：宣纸（米白）"), "xuan");
	// v0.4.26+ 修「切素色后再换别的背景回不来」：下拉框 option value＝英文 id，parsePaperStyle 必须直通
	assert.equal(parsePaperStyle("plain"), "plain");
	assert.equal(parsePaperStyle("parchment"), "parchment");
	assert.equal(parsePaperStyle("xuan"), "xuan");
	// v0.4.26+ 背景下拉四选＝纸质三选＋「海洋」（合并原海洋底色勾选框）
	assert.deepEqual(BACKGROUND_OPTIONS.map((p) => p.id), ["plain", "parchment", "xuan", BG_OCEAN_ID]);
	assert.equal(parsePaperStyle(BG_OCEAN_ID), null); // 「海洋」不是纸质风格、由 UI 特判
	// 旧档迁移：羊皮纸：true→parchment、false→plain
	assert.equal(mk("- 羊皮纸：true"), "parchment");
	assert.equal(mk("- 羊皮纸：false"), "plain");
	// 无行＝默认羊皮纸
	assert.equal(parseMapDoc(["# 世界地图", "", "## 生成参数", "- 国家数：5", ""].join("\n"))?.gen.paperStyle, "parchment");
	// 写盘＝新行（停写旧「羊皮纸」行）
	const text = formatMapDoc(emptyMapDoc());
	assert.ok(text.includes("- 纸底：羊皮纸"));
	assert.ok(!text.includes("- 羊皮纸："));
});

void test("图层：规范名映射规范 id；自定义名生成新 id；隐藏态保留；重名留首个", () => {
	const text = [
		"# 世界地图",
		"",
		"## 图层",
		"- 背景：显示",
		"- 地形：隐藏",
		"- 我的层：显示",
		"- 我的层：显示",
		"",
	].join("\n");
	const doc = parseMapDoc(text);
	assert.equal(doc?.layers.length, 3);
	assert.equal(doc?.layers[0].id, "layer_bg");
	assert.equal(doc?.layers[1].id, "layer_terrain");
	assert.equal(doc?.layers[1].visible, false);
	assert.notEqual(doc?.layers[2].id, "layer_bg");
	assert.equal(doc?.layers[2].name, "我的层");
});

void test("全类型往返：format→parse 数据一致（id 除外）；文本「；」净化为「、」", () => {
	const doc = sampleDoc();
	const text = formatMapDoc(doc);
	const back = parseMapDoc(text);
	assert.ok(back);
	assert.equal(back.canvasWidth, 800);
	assert.equal(back.canvasHeight, 600);
	assert.equal(back.elasticContactPx, 80);
	assert.equal(back.gen.countryCount, 7);
	assert.equal(back.gen.rivers, false);
	assert.equal(back.layers.length, 5);
	// 规范名映射回规范 id；自定义层名称/可见性保留
	assert.equal(back.layers[0].id, "layer_bg");
	const extra = back.layers.find((l) => l.name === "附加层");
	assert.ok(extra);
	assert.equal(extra.visible, false);
	assert.equal(back.objects.length, doc.objects.length);
	assert.deepEqual(stripRuntimeIds(back, back.objects), stripRuntimeIds(doc, doc.objects));
	// 城市默认填充/描边写盘省略、读回按默认补全
	assert.ok(!text.includes("填充=#f5edd8"));
	const city = back.objects.find((o) => o.type === "city");
	assert.equal(city && city.type === "city" ? city.fill : "", "#f5edd8");
});

void test("内容净化：文字/城市名「；」写盘为「、」、换行折叠为空格", () => {
	const doc = emptyMapDoc();
	doc.objects = [
		{ type: "text", id: "t1", layerId: "layer_label", x: 0, y: 0, text: "A；B\nC", fontSize: 16, fill: "#2d2418" },
		{ type: "city", id: "c1", layerId: "layer_label", x: 10, y: 10, name: "城；甲", radius: 5, fill: "#f5edd8", stroke: "#2d2418", fontSize: 13 },
	];
	const text = formatMapDoc(doc);
	assert.ok(text.includes("文字：A、B C"));
	assert.ok(text.includes("城市：城、甲"));
	const back = parseMapDoc(text);
	assert.equal(back?.objects.length, 2);
	const t = back?.objects[0];
	assert.equal(t && t.type === "text" ? t.text : "", "A、B C");
	const c = back?.objects[1];
	assert.equal(c && c.type === "city" ? c.name : "", "城、甲");
});

void test("往返幂等：format(parse(format(doc))) === format(doc)", () => {
	const doc = sampleDoc();
	const t1 = formatMapDoc(doc);
	const t2 = formatMapDoc(parseMapDoc(t1) as MapDoc);
	assert.equal(t2, t1);
});

void test("对象行宽容解析：同义词/全角逗号/键序乱序/未知行跳过", () => {
	const text = [
		"# 世界地图",
		"",
		"## 对象",
		"- 地区；图层=边界；填充=none；描边=#3d3226；线宽=2；顶点=10，20 30,40 50,60", // 全角逗号
		"- 线段；图层=边界；终点=5,5；起点=0,0；描边=#111111；线宽=1", // 键序乱序
		"- 未知类型；顶点=0,0 1,1", // 类型不识别 → 跳过
		"- 多边形；图层=边界；顶点=", // 顶点缺失 → 跳过
		"",
	].join("\n");
	const doc = parseMapDoc(text);
	assert.equal(doc?.objects.length, 2);
	const p = doc?.objects[0];
	assert.equal(p && p.type === "polygon" ? p.points.length : 0, 3);
	assert.deepEqual(p && p.type === "polygon" ? p.points[0] : null, { x: 10, y: 20 });
	const l = doc?.objects[1];
	assert.equal(l && l.type === "line" ? l.x2 : -1, 5);
});

void test("图层名解析不到：对象落首层（不丢对象）", () => {
	const text = [
		"# 世界地图",
		"",
		"## 图层",
		"- 背景：显示",
		"",
		"## 对象",
		"- 直线；图层=不存在层；起点=0,0；终点=9,9；描边=#3d3226；线宽=2",
		"",
	].join("\n");
	const doc = parseMapDoc(text);
	assert.equal(doc?.objects.length, 1);
	assert.equal(doc?.objects[0].layerId, "layer_bg");
});

void test("悬空图层对象写盘跳过（外部删改图层后不写悬空引用）", () => {
	const doc = sampleDoc();
	// 删掉「附加层」但保留其上的对象
	doc.layers = doc.layers.filter((l) => l.id !== "layer_extra");
	const text = formatMapDoc(doc);
	assert.ok(!text.includes("附加层"));
	const back = parseMapDoc(text);
	// 附加层上的 2 个对象（湖泊多边形/闭合沙漠区域）不写盘
	assert.equal(back?.objects.length, doc.objects.length - 2);
});

void test("标记与头部语义：海洋/国家/区域 的头部词与标记位互转；存量海岸线行解析丢弃（v0.4.26+ 自动迁移）", () => {
	const text = [
		"# 世界地图",
		"",
		"## 对象",
		"- 海洋；图层=地形；填充=#8caac8；描边=#8caac8；线宽=1；标记=海洋；顶点=0,0 10,0 10,10",
		"- 海岸线；图层=地形；填充=none；描边=#4a3b28；线宽=2.5；标记=海岸；顶点=0,0 10,0", // v0.4.26+ 废弃系统 → 解析丢弃
		"- 国家：艾瑟兰；图层=地形；填充=#8fae6a；描边=#3d3226；线宽=1.5；国家=艾瑟兰；顶点=0,0 10,0 10,10",
		"- 区域：澄湖；图层=地形；类型=湖泊；填充=#7a9ebd；描边=#46648a；线宽=1.2；顶点=0,0 10,0 10,10",
		"",
	].join("\n");
	const doc = parseMapDoc(text);
	assert.equal(doc?.objects.length, 3); // 海岸线行被丢弃＝存量地图打开即自动迁移
	const [ocean, country, region] = doc.objects;
	assert.equal(ocean.type === "polygon" && ocean.ocean === true ? true : false, true);
	assert.equal(country.type === "polygon" && country.country === "艾瑟兰" ? true : false, true);
	assert.equal(region.type === "polygon" && region.region === "lake" ? true : false, true);
	assert.equal(region.type === "polygon" && region.label === "澄湖" ? true : false, true);
});

void test("虚线解析：「无」/不足两段＝实线；两段以上保留", () => {
	const text = [
		"# 世界地图",
		"",
		"## 对象",
		"- 多边形；图层=边界；填充=none；描边=#3d3226；线宽=2；虚线=无；顶点=0,0 10,0 10,10",
		"- 多边形；图层=边界；填充=none；描边=#3d3226；线宽=2；虚线=7；顶点=0,0 10,0 10,10",
		"- 多边形；图层=边界；填充=none；描边=#3d3226；线宽=2；虚线=7，4；顶点=0,0 10,0 10,10",
		"",
	].join("\n");
	const doc = parseMapDoc(text);
	assert.equal(doc?.objects.length, 3);
	const objs = doc.objects;
	assert.equal(objs[0].type === "polygon" && objs[0].dash == null ? true : false, true);
	assert.equal(objs[1].type === "polygon" && objs[1].dash == null ? true : false, true);
	assert.deepEqual(objs[2].type === "polygon" ? objs[2].dash : null, [7, 4]);
});

void test("v0.4.25+ 《场景.md》内嵌段：formatMapSection 降级标题、extractMapSection 提取、upsertMapSection 替换/追加往返", () => {
	const doc = sampleDoc();
	const section = formatMapSection(doc);
	// 段内无 H1 主标题；段标题降级 ###（避免 h2Blocks 裸切分误判为场景）
	assert.equal(/^#\s+/.test(section), false);
	assert.equal(/^##\s+/.test(section), false);
	assert.ok(section.includes("### 生成参数") && section.includes("### 图层") && section.includes("### 对象"));
	// 段内容可被 parseMapDoc 解析（两级标题兼容）＝往返一致
	const rt = parseMapDoc(section);
	assert.ok(rt);
	assert.equal(rt.canvasWidth, doc.canvasWidth);
	assert.equal(rt.objects.length, doc.objects.length);

	// 提取：场景条目之后、下一条 ## 之前
	const scenes = `# 场景

## 山洞
- 描述：幽深潮湿

## @世界地图

${section}
## 后续场景
- 描述：xxx
`;
	const got = extractMapSection(scenes);
	assert.ok(got);
	assert.equal(parseMapDoc(got)?.objects.length, doc.objects.length);
	assert.equal(extractMapSection("# 场景\n\n## 山洞\n"), null, "无段＝null");

	// upsert：已有段＝原位整段替换（前后场景条目不动）
	const replaced = upsertMapSection(scenes, formatMapSection(emptyMapDoc()));
	assert.ok(replaced.includes("## 山洞") && replaced.includes("## 后续场景"), "段外内容原样保留");
	assert.ok(replaced.indexOf("@世界地图") < replaced.indexOf("## 后续场景"), "段仍在原位置");
	assert.equal(parseMapDoc(extractMapSection(replaced) ?? "")?.objects.length, 0, "替换后段内容生效");
	// upsert：无段＝文末追加（空文档按 "# 场景" 起底）
	const appended = upsertMapSection("", formatMapSection(doc));
	assert.ok(appended.startsWith("# 场景"));
	assert.equal(parseMapDoc(extractMapSection(appended) ?? "")?.objects.length, doc.objects.length);
	// 段标题常量＝解析器跳过口径（@ 前缀）
	assert.equal(MAP_SECTION_TITLE, "@世界地图");
	assert.ok(formatMapDoc(doc).includes("# " + MAP_DOC_TITLE), "独立文件口径不受影响");
});
