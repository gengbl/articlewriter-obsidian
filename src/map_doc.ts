// v0.4.25+ 世界地图面板：地图数据的解析与格式化（纯函数，node 单测可跑）。
// 存储位（v0.4.25+ 起）＝书级《案头资料/场景.md》「## @世界地图」段（《世界地图.md》已废除、旧文件自动迁移）：
// formatMapSection 把整份文档降级为段内文（H1 去掉、`## ` 段标题→`### `）；extractMapSection/upsertMapSection 负责段提取/替换/追加。
// 格式＝用户确认的「场景属性行风格」变体：H1＋画布属性行＋三个 H2 段（生成参数/图层/对象）；
// 对象一行一个：首段 `类型[：名称]`，其后 `键=值` 以「；」分隔；顶点＝空格分隔的 `x,y` 对（取整）。
// 设计要点：
// - 图层按名称落盘（`- 背景：显示`）；载入时规范名映射回规范 id（layer_bg…），其余生成新 id——对象按名称解析回图层。
// - 对象 id 不落盘（纯运行态身份，载入时重新生成）；文档内无跨对象 id 引用，安全。
// - 文字/城市名前缀内容里的「；」写盘时替换为「、」（分段符冲突，画布文字本就不应含全角分号）。
// - 城市 填充/描边 等于标准默认值（#f5edd8/#2d2418）时省略不写（与确认样例一致），解析侧按同默认值补全。
// - 写盘是规范序（本模块定义的唯一事实源）；解析对键序/同义词宽容（手改过的文档也能读回）。

import { uid } from "./map_utils";
import { DEFAULT_GEN_PARAMS, emptyMapDoc, PAPER_STYLES, parsePaperStyle, REGION_TYPES, RIVER_COLOR, regionType } from "./map_types";
import type { MapDoc, MapGenParams, MapLayer, MapMountainObj, MapObject, MapPathObj, MapPoint, MapPolygonObj, MapTextObj, MapWaveObj } from "./map_types";

/** 文档主标题（写盘固定；解析不校验） */
export const MAP_DOC_TITLE = "世界地图";

/** 规范图层名 → 规范 id（与原 State.init 的四个默认图层一致） */
const CANONICAL_LAYER_IDS: Record<string, string> = {
	背景: "layer_bg",
	地形: "layer_terrain",
	边界: "layer_border",
	标注: "layer_label",
};

// ---------- 数值/文本小工具 ----------

/** 数字格式化：最多 2 位小数、去尾零 */
function fmtNum(v: number): string {
	if (!Number.isFinite(v)) return "0";
	return String(Math.round(v * 100) / 100);
}

/** 坐标取整（像素画布上无损观感；md 体积减半） */
function fmtCoord(v: number): string {
	if (!Number.isFinite(v)) return "0";
	return String(Math.round(v));
}

function fmtPoints(points: MapPoint[]): string {
	const parts: string[] = [];
	for (const p of points) parts.push(fmtCoord(p.x) + "," + fmtCoord(p.y));
	return parts.join(" ");
}

/** 解析 `x,y`（兼容全角逗号）；失败返回 null */
function parsePoint(text: string): MapPoint | null {
	const m = /^\s*(-?\d+(?:\.\d+)?)\s*[,，]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(String(text ?? ""));
	if (!m) return null;
	const x = Number(m[1]);
	const y = Number(m[2]);
	if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
	return { x, y };
}

/** 解析顶点串（空格分隔的 x,y 对；兼容多空格/全角逗号）；无效对跳过 */
function parsePoints(text: string): MapPoint[] {
	const out: MapPoint[] = [];
	for (const tok of String(text ?? "").split(/\s+/)) {
		if (!tok) continue;
		const p = parsePoint(tok);
		if (p) out.push(p);
	}
	return out;
}

/** 前缀内容净化：分段符「；」换「、」、换行折叠为空格（保证往返可解析） */
function sanitizeInline(text: string): string {
	return String(text ?? "").replace(/；/g, "、").replace(/\s*[\r\n]+\s*/g, " ").trim();
}

/** 区域类型：中文名→id（找不到回退原样字符串，再由 regionType 兜底） */
function regionIdFromName(name: string): string {
	const t = REGION_TYPES.find((rt) => rt.name === name);
	return t ? t.id : name;
}

/** 区域类型：id→中文名 */
function regionNameFromId(id: string): string {
	return regionType(id).name;
}

/** 布尔属性行值：开/关 */
function fmtBool(on: boolean): string {
	return on ? "开" : "关";
}

function parseBool(text: string): boolean {
	const s = String(text ?? "").trim();
	return s === "开" || s === "是" || s === "true" || s === "1" || s === "显示";
}

/** 数字属性行取值（解析失败返回 null） */
function parseNum(text: string): number | null {
	const m = /^\s*(-?\d+(?:\.\d+)?)\s*$/.exec(String(text ?? ""));
	if (!m) return null;
	const v = Number(m[1]);
	return Number.isFinite(v) ? v : null;
}

// ---------- 属性段拆分 ----------

/** 对象行拆段：首段＝`类型[：名称]`，其后＝`键=值`（兼容 `键：值`）。返回 [类型词, 名称, 键值对数组] */
function splitObjectLine(line: string): { head: string; headName: string; keys: Array<[string, string]> } {
	const segments = String(line ?? "").split("；");
	const head = (segments[0] || "").trim();
	const ci = head.search(/[：:]/);
	const typeWord = (ci >= 0 ? head.slice(0, ci) : head).trim();
	const headName = ci >= 0 ? head.slice(ci + 1).trim() : "";
	const keys: Array<[string, string]> = [];
	for (let i = 1; i < segments.length; i++) {
		const seg = segments[i].trim();
		if (!seg) continue;
		const mi = seg.search(/[=：:]/);
		if (mi < 0) continue; // 无键值分隔＝无效段，跳过
		keys.push([seg.slice(0, mi).trim(), seg.slice(mi + 1).trim()]);
	}
	return { head: typeWord, headName, keys };
}

/** 首段类型词 → 对象 type（同义词宽容；未知＝跳过该行） */
function typeFromKeyword(word: string): string | null {
	switch (word) {
		case "海洋":
		case "海岸线":
		case "区域":
		case "国家":
		case "多边形":
		case "地区":
			return "polygon";
		case "河流":
		case "线条":
		case "路径":
		case "手绘线":
			return "path";
		case "直线":
		case "线段":
			return "line";
		case "文字":
		case "文本":
			return "text";
		case "城市":
		case "城":
			return "city";
		case "山脉":
		case "山峰":
			return "mountain";
		case "波浪":
		case "波纹":
			return "wave";
		case "罗盘":
		case "指北针":
			return "compass";
		case "图例":
			return "legend";
		default:
			return null;
	}
}

/** 虚线串解析（`7,4`；「无」/不足两段＝null 实线） */
function parseDash(text: string | undefined): number[] | null {
	if (!text || text === "无") return null;
	const ds: number[] = [];
	for (const s of text.split(/[,，\s]+/)) {
		const v = parseNum(s);
		if (v != null) ds.push(v);
	}
	return ds.length >= 2 ? ds : null;
}

/** 对齐文字 → 对齐值（中/左/右；其它原样） */
function alignFromText(text: string | undefined): string {
	const t = String(text ?? "").trim();
	if (t === "中" || t === "center") return "center";
	if (t === "左" || t === "left") return "left";
	if (t === "右" || t === "right") return "right";
	return t;
}

// ---------- 对象行 → 对象 ----------

/**
 * 解析一条对象行。图层名解析不到（缺行/手改错名）＝落到 fallbackLayerId（首层），不丢对象；
 * 顶点/端点等必要数据缺失或非法＝返回 null（调用方跳过该行）。
 */
function parseObjectLine(line: string, layerIdByName: Record<string, string>, fallbackLayerId: string): MapObject | null {
	const { head, headName, keys } = splitObjectLine(line.replace(/^\s*-\s*/, ""));
	const type = typeFromKeyword(head);
	if (!type) return null;
	const get = (k: string): string | undefined => {
		for (const [kk, vv] of keys) if (kk === k) return vv;
		return undefined;
	};
	const getAll = (k: string): string[] => {
		const out: string[] = [];
		for (const [kk, vv] of keys) if (kk === k) out.push(vv);
		return out;
	};
	const layerName = get("图层");
	const layerId = (layerName && layerIdByName[layerName]) || fallbackLayerId;
	const flags = new Set<string>();
	for (const f of getAll("标记")) flags.add(f.trim());
	const dash = parseDash(get("虚线"));

	if (type === "polygon") {
		const points = parsePoints(get("顶点") || "");
		if (points.length < 2) return null;
		const regionKey = get("类型");
		const ocean = flags.has("海洋") || head === "海洋";
		// v0.4.26+ 海岸线系统移除（用户拍板＝海陆交界天然就是海岸线、不再单独绘制）：
		// 存量文档里的旧海岸线行（头部词「海岸线」/标记=海岸）解析时一律丢弃＝自动迁移
		const coast = flags.has("海岸") || flags.has("海岸线") || head === "海岸线";
		if (coast) return null;
		const island = flags.has("岛屿") || flags.has("小岛") || flags.has("飞地");
		const country = get("国家") || (head === "国家" ? headName : "");
		const fillText = get("填充");
		const scenePoly = !!(get("场景") || "").trim(); // v0.4.25+ 场景同步多边形＝与手绘区域同等待遇（无轮廓）
		const obj: MapPolygonObj = {
			type: "polygon",
			id: uid(),
			layerId,
			points,
			fill: fillText || (ocean ? regionType("sea").fill : regionKey ? regionType(regionIdFromName(regionKey)).fill : "#8fae6a"),
			// v0.4.25+ 应要求：国家/区域/场景同步步块一律无轮廓（描边强制 "none"，落盘旧描边也剥掉＝存量地图打开即生效；填充 none＝只要轮廓线的除外）
			stroke:
				country || ((regionKey || scenePoly) && (fillText || "") !== "none")
					? "none"
					: get("描边") || "#3d3226",
			strokeWidth: parseNum(get("线宽") || "") ?? 2,
		};
		if (dash) obj.dash = dash;
		if (regionKey) obj.region = regionIdFromName(regionKey);
		if (country) obj.country = country;
		if (headName && head !== "国家") obj.label = sanitizeInline(headName);
		if (ocean) obj.ocean = true;
		if (island) obj.island = true;
		if (flags.has("归属")) obj.attached = true; // v0.4.26+ 归属标注（与「国家=」配对往返）
		const sceneMark = get("场景"); // v0.4.25+ 场景导入标记（幂等重导入按 scene_id 找对象）
		if (sceneMark && sceneMark.trim()) obj.scene = sceneMark.trim();
		const parentMark = get("父场景"); // v0.4.25+ 场景父级（层级随动；v0.4.26+ 碰撞排除被拖对象的后代）
		if (parentMark && parentMark.trim()) obj.sceneParent = parentMark.trim();
		return obj;
	}

	if (type === "path") {
		const points = parsePoints(get("顶点") || "");
		if (points.length < 2) return null;
		const isRiver = head === "河流" || get("描边") === RIVER_COLOR;
		const closedPath = parseBool(get("闭合") || "");
		const regionKey = get("类型");
		const obj: MapPathObj = {
			type: "path",
			id: uid(),
			layerId,
			points,
			closed: closedPath,
			fill: get("填充") || "none",
			// v0.4.25+ 应要求：闭合区域无边界轮廓（noFill 闭合＝只要轮廓线的除外；存量地图打开即生效）
			stroke:
				closedPath && regionKey && (get("填充") || "none") !== "none"
					? "none"
					: get("描边") || (isRiver ? RIVER_COLOR : "#3d3226"),
			strokeWidth: parseNum(get("线宽") || "") ?? 2,
		};
		if (dash) obj.dash = dash;
		if (regionKey) obj.region = regionIdFromName(regionKey);
		if (flags.has("手绘") || head === "手绘线") obj.hand = true;
		if (flags.has("曲线")) obj.smoothed = true;
		return obj;
	}

	if (type === "line") {
		const a = parsePoint(get("起点") || "");
		const b = parsePoint(get("终点") || "");
		if (!a || !b) return null;
		return {
			type: "line",
			id: uid(),
			layerId,
			x1: a.x,
			y1: a.y,
			x2: b.x,
			y2: b.y,
			stroke: get("描边") || "#3d3226",
			strokeWidth: parseNum(get("线宽") || "") ?? 2,
		};
	}

	const pos = parsePoint(get("位置") || "") || { x: 0, y: 0 };
	const fontSize = parseNum(get("字号") || "");

	if (type === "text") {
		const obj: MapTextObj = {
			type: "text",
			id: uid(),
			layerId,
			x: pos.x,
			y: pos.y,
			text: sanitizeInline(headName || get("文字") || get("内容") || ""),
			fontSize: fontSize ?? 16,
			fill: get("颜色") || "#2d2418",
			halo: parseBool(get("光晕") || ""),
			align: alignFromText(get("对齐")),
		};
		const sceneMark = get("场景"); // v0.4.25+ 场景导入标记（场景名文字）
		if (sceneMark && sceneMark.trim()) obj.scene = sceneMark.trim();
		return obj;
	}

	if (type === "city") {
		return {
			type: "city",
			id: uid(),
			layerId,
			x: pos.x,
			y: pos.y,
			name: sanitizeInline(headName || get("名称") || ""),
			radius: parseNum(get("半径") || "") ?? 5,
			fill: get("填充") || "#f5edd8",
			stroke: get("描边") || "#2d2418",
			fontSize: fontSize ?? 13,
		};
	}

	if (type === "mountain") {
		const obj: MapMountainObj = { type: "mountain", id: uid(), layerId, x: pos.x, y: pos.y, size: parseNum(get("大小") || "") ?? 14 };
		const st = get("描边");
		if (st) obj.stroke = st;
		return obj;
	}

	if (type === "wave") {
		const obj: MapWaveObj = { type: "wave", id: uid(), layerId, x: pos.x, y: pos.y, size: parseNum(get("大小") || "") ?? 10 };
		const st = get("描边");
		if (st) obj.stroke = st;
		return obj;
	}

	if (type === "compass") {
		return { type: "compass", id: uid(), layerId, x: pos.x, y: pos.y, size: parseNum(get("大小") || "") ?? 90 };
	}

	// legend
	return { type: "legend", id: uid(), layerId, x: pos.x, y: pos.y };
}

// ---------- 文档级解析 ----------

/** 生成参数键 → 字段（写盘与解析共用同一套中文名） */
const GEN_KEYS: Array<[string, keyof MapGenParams]> = [
	["国家数", "countryCount"],
	["地形", "terrain"],
	["细节", "detail"],
	["河流", "rivers"],
	["山脉", "mountains"],
	["海洋", "ocean"],
	["岛屿", "islands"],
	["国界沿地形", "borderTerrain"],
	["装饰", "decor"],
	["网格线", "grid"], // v0.4.26+ 网格线覆盖层（旧档无此行＝默认 false）
	// 纸质背景不在 GEN_KEYS：v0.4.26+ 从布尔升级三态 paperStyle＝解析特判（旧「羊皮纸：true/false」迁移＋新「纸底：」行，见下）
];

/**
 * 解析《世界地图.md》→ MapDoc。
 * 宽容口径：未识别的行/段跳过；图层名解析不到落首层；顶点缺失的对象行丢弃。
 * 全文既无画布行也无三个 H2 段＝不是地图文档，返回 null（调用方按「无工程」处理）。
 */
export function parseMapDoc(text: string): MapDoc | null {
	const doc = emptyMapDoc();
	const lines = String(text ?? "").split(/\r?\n/);
	let section = "";
	let sawSection = false;
	let canvasSeen = false;
	const layerLines: Array<{ name: string; visible: boolean }> = [];
	const objectLines: string[] = [];

	for (const raw of lines) {
		const line = raw.trim();
		if (!line) continue;
		const h2 = /^#{2,3}\s+(.+)$/.exec(line); // v0.4.25+ 兼容 ###：地图数据内嵌《场景.md》「## @世界地图」段时标题降级为 ###（h2Blocks 裸切分会把 ## 行当场景标题）
		if (h2) {
			section = h2[1].trim();
			if (section === "生成参数" || section === "图层" || section === "对象") sawSection = true;
			continue;
		}
		if (/^#\s+/.test(line)) continue; // H1 主标题不校验
		if (!line.startsWith("-")) continue;
		if (section === "对象") {
			objectLines.push(line); // 对象行交 parseObjectLine 解析（首段＝类型[：名称]，可无「：」，不走键值门）
			continue;
		}
		const body = line.slice(1).trim();
		const ci = body.search(/[：:]/);
		if (ci < 0) continue;
		const key = body.slice(0, ci).trim();
		const val = body.slice(ci + 1).trim();

		if (!section) {
			if (key === "画布") {
				const m = /^(\d+)\s*[×xX*]\s*(\d+)$/.exec(val);
				if (m) {
					doc.canvasWidth = Math.max(1, parseInt(m[1], 10));
					doc.canvasHeight = Math.max(1, parseInt(m[2], 10));
					canvasSeen = true;
				}
			}
			continue;
		}
		if (section === "生成参数") {
			let handled = false;
			for (const [cn, field] of GEN_KEYS) {
				if (key !== cn) continue;
				handled = true;
				if (field === "countryCount") doc.gen.countryCount = clampInt(parseNum(val), 1, 12, DEFAULT_GEN_PARAMS.countryCount);
				else if (field === "terrain") doc.gen.terrain = clampInt(parseNum(val), 0, 100, DEFAULT_GEN_PARAMS.terrain);
				else if (field === "detail") doc.gen.detail = clampInt(parseNum(val), 0, 100, DEFAULT_GEN_PARAMS.detail);
				else (doc.gen as unknown as Record<string, boolean>)[field] = parseBool(val);
			}
			if (!handled && key === "弹性接触") {
				const v = parseNum(val);
				if (v != null && v >= 0) doc.elasticContactPx = v;
			}
			// v0.4.26+ 纸质背景三态：新「纸底：素色/羊皮纸/宣纸（米白）」行；旧档「羊皮纸：true/false」迁移
			//（true→parchment、false→plain；两行同时存在＝后行者胜，写盘只写新行）
			if (!handled && (key === "纸底" || key === "羊皮纸")) {
				const ps = parsePaperStyle(val);
				if (ps) doc.gen.paperStyle = ps;
			}
			continue;
		}
		if (section === "图层") {
			if (key) layerLines.push({ name: key, visible: parseBool(val) });
		}
	}

	if (!sawSection && !canvasSeen) return null; // 不是地图文档

	// 图层：名称→id（规范名映射规范 id，其余生成新 id；重名留首个）
	const layerIdByName: Record<string, string> = {};
	if (layerLines.length) {
		const layers: MapLayer[] = [];
		for (const { name, visible } of layerLines) {
			if (layerIdByName[name] != null) continue;
			const id = CANONICAL_LAYER_IDS[name] || uid("layer");
			layerIdByName[name] = id;
			layers.push({ id, name, visible });
		}
		if (layers.length) {
			doc.layers = layers;
			for (const l of layers) layerIdByName[l.name] = l.id;
		}
	} else {
		for (const l of doc.layers) layerIdByName[l.name] = l.id;
	}
	const fallbackLayerId = doc.layers[0]?.id || "";

	for (const ol of objectLines) {
		const obj = parseObjectLine(ol, layerIdByName, fallbackLayerId);
		if (obj) doc.objects.push(obj);
	}
	return doc;
}

/** 整数夹取（解析失败/越界回退默认值） */
function clampInt(v: number | null, lo: number, hi: number, fallback: number): number {
	if (v == null || !Number.isFinite(v)) return fallback;
	const n = Math.round(v);
	return Math.max(lo, Math.min(hi, n));
}

// ---------- 文档级格式化（写盘） ----------

function fmtPoint(p: MapPoint): string {
	return fmtCoord(p.x) + "," + fmtCoord(p.y);
}

/** 单个对象 → 对象行（规范序＝本函数定义的唯一事实源；解析侧键序宽容） */
function formatObjectLine(obj: MapObject, layerNameOf: (id: string) => string | undefined): string | null {
	const layerName = layerNameOf(obj.layerId);
	if (layerName == null) return null; // 图层已不存在（外部删改）＝跳过，不写悬空引用
	const segs: string[] = [];

	if (obj.type === "polygon") {
		const marks: string[] = [];
		if (obj.ocean) marks.push("海洋");
		if (obj.island) marks.push("岛屿");
		if (obj.attached) marks.push("归属"); // v0.4.26+ 归属标注（纯属性：不随国拖动/改色、保持自己的颜色）
		if (obj.ocean) segs.push("海洋");
		else if (obj.country) segs.push("国家：" + obj.country);
		else if (obj.region && obj.region !== "country") segs.push(obj.label ? "区域：" + obj.label : "区域");
		else segs.push(obj.label ? "多边形：" + obj.label : "多边形");
		segs.push("图层=" + layerName);
		segs.push("填充=" + obj.fill);
		segs.push("描边=" + obj.stroke);
		segs.push("线宽=" + fmtNum(obj.strokeWidth));
		if (obj.dash && obj.dash.length) segs.push("虚线=" + obj.dash.join(","));
		if (obj.region && (obj.region !== "country" || !obj.country)) segs.push("类型=" + regionNameFromId(obj.region));
		if (obj.country) segs.push("国家=" + obj.country);
		for (const m of marks) segs.push("标记=" + m);
		if (obj.scene && !obj.scene.includes("；")) segs.push("场景=" + obj.scene); // v0.4.25+ 场景导入标记（含分段符的 id 导入侧已拒收，此处兜底防写坏行）
		if (obj.sceneParent && !obj.sceneParent.includes("；")) segs.push("父场景=" + obj.sceneParent); // v0.4.25+ 场景父级（层级随动；同兜底防写坏行）
		segs.push("顶点=" + fmtPoints(obj.points));
		return "- " + segs.join("；");
	}

	if (obj.type === "path") {
		const isRiver = !obj.hand && obj.stroke === RIVER_COLOR;
		segs.push(isRiver ? "河流" : obj.hand ? "手绘线" : "线条");
		segs.push("图层=" + layerName);
		segs.push("描边=" + obj.stroke);
		segs.push("线宽=" + fmtNum(obj.strokeWidth));
		if (obj.fill && obj.fill !== "none") segs.push("填充=" + obj.fill);
		if (obj.closed) segs.push("闭合=是");
		if (obj.dash && obj.dash.length) segs.push("虚线=" + obj.dash.join(","));
		if (obj.region && obj.region !== "country") segs.push("类型=" + regionNameFromId(obj.region));
		if (obj.hand) segs.push("标记=手绘");
		if (obj.smoothed) segs.push("标记=曲线");
		segs.push("顶点=" + fmtPoints(obj.points));
		return "- " + segs.join("；");
	}

	if (obj.type === "line") {
		segs.push("直线");
		segs.push("图层=" + layerName);
		segs.push("起点=" + fmtCoord(obj.x1) + "," + fmtCoord(obj.y1));
		segs.push("终点=" + fmtCoord(obj.x2) + "," + fmtCoord(obj.y2));
		segs.push("描边=" + obj.stroke);
		segs.push("线宽=" + fmtNum(obj.strokeWidth));
		return "- " + segs.join("；");
	}

	if (obj.type === "text") {
		segs.push("文字：" + sanitizeInline(obj.text));
		segs.push("图层=" + layerName);
		segs.push("位置=" + fmtPoint({ x: obj.x, y: obj.y }));
		segs.push("字号=" + fmtNum(obj.fontSize));
		segs.push("颜色=" + (obj.fill || "#2d2418"));
		if (obj.halo) segs.push("光晕=是");
		if (obj.align && obj.align !== "center") segs.push("对齐=" + (obj.align === "left" ? "左" : obj.align === "right" ? "右" : obj.align));
		if (obj.scene && !obj.scene.includes("；")) segs.push("场景=" + obj.scene); // v0.4.25+ 场景导入标记（场景名文字）
		return "- " + segs.join("；");
	}

	if (obj.type === "city") {
		segs.push("城市：" + sanitizeInline(obj.name));
		segs.push("图层=" + layerName);
		segs.push("位置=" + fmtPoint({ x: obj.x, y: obj.y }));
		segs.push("半径=" + fmtNum(obj.radius));
		segs.push("字号=" + fmtNum(obj.fontSize));
		if (obj.fill && obj.fill !== "#f5edd8") segs.push("填充=" + obj.fill); // 标准默认值省略（与确认样例一致）
		if (obj.stroke && obj.stroke !== "#2d2418") segs.push("描边=" + obj.stroke);
		return "- " + segs.join("；");
	}

	if (obj.type === "mountain") {
		segs.push("山脉");
		segs.push("图层=" + layerName);
		segs.push("位置=" + fmtPoint({ x: obj.x, y: obj.y }));
		segs.push("大小=" + fmtNum(obj.size));
		if (obj.stroke && obj.stroke !== "#5a4a35") segs.push("描边=" + obj.stroke);
		return "- " + segs.join("；");
	}

	if (obj.type === "wave") {
		segs.push("波浪");
		segs.push("图层=" + layerName);
		segs.push("位置=" + fmtPoint({ x: obj.x, y: obj.y }));
		segs.push("大小=" + fmtNum(obj.size));
		if (obj.stroke && obj.stroke !== "rgba(90,110,130,0.5)") segs.push("描边=" + obj.stroke);
		return "- " + segs.join("；");
	}

	if (obj.type === "compass") {
		segs.push("罗盘");
		segs.push("图层=" + layerName);
		segs.push("位置=" + fmtPoint({ x: obj.x, y: obj.y }));
		segs.push("大小=" + fmtNum(obj.size));
		return "- " + segs.join("；");
	}

	// legend
	segs.push("图例");
	segs.push("图层=" + layerName);
	segs.push("位置=" + fmtPoint({ x: obj.x, y: obj.y }));
	return "- " + segs.join("；");
}

/** MapDoc → 《世界地图.md》全文（尾换行收尾；与 parseMapDoc 往返一致——坐标取整口径内幂等） */
export function formatMapDoc(doc: MapDoc): string {
	const lines: string[] = ["# " + MAP_DOC_TITLE, "", "- 画布：" + doc.canvasWidth + "×" + doc.canvasHeight, ""];
	lines.push("## 生成参数", "");
	const g = doc.gen;
	lines.push("- 国家数：" + g.countryCount);
	lines.push("- 地形：" + g.terrain);
	lines.push("- 细节：" + g.detail);
	lines.push("- 河流：" + fmtBool(g.rivers));
	lines.push("- 山脉：" + fmtBool(g.mountains));
	lines.push("- 海洋：" + fmtBool(g.ocean));
	lines.push("- 岛屿：" + fmtBool(g.islands));
	lines.push("- 国界沿地形：" + fmtBool(g.borderTerrain));
	lines.push("- 装饰：" + fmtBool(g.decor));
	lines.push("- 网格线：" + fmtBool(g.grid)); // v0.4.26+ 网格线覆盖层
	// v0.4.26+ 纸质背景三态（旧「- 羊皮纸：」行停写＝旧档解析迁移兼容；新档只写本行）
	lines.push("- 纸底：" + (PAPER_STYLES.find((p) => p.id === g.paperStyle)?.label ?? "羊皮纸"));
	lines.push("- 弹性接触：" + fmtNum(doc.elasticContactPx));
	lines.push("");
	lines.push("## 图层", "");
	const nameById: Record<string, string> = {};
	for (const l of doc.layers) {
		nameById[l.id] = l.name;
		lines.push("- " + l.name + "：" + (l.visible ? "显示" : "隐藏"));
	}
	const layerNameOf = (id: string): string | undefined => nameById[id];
	lines.push("");
	lines.push("## 对象", "");
	for (const obj of doc.objects) {
		const line = formatObjectLine(obj, layerNameOf);
		if (line) lines.push(line);
	}
	return lines.join("\n").replace(/\s+$/, "") + "\n";
}

// ---------- v0.4.25+ 《场景.md》内嵌地图数据段（《世界地图.md》彻底废除后的唯一存储位）----------

/** 书级《案头资料/场景.md》里地图数据段的保留标题（`## ` 前缀 @ ＝场景面板解析器跳过；段内标题一律降级 ###，避免 h2Blocks 裸切分误判） */
export const MAP_SECTION_TITLE = "@世界地图";

/** MapDoc → 内嵌段正文（formatMapDoc 去 H1 主标题、`## ` 段标题降级 `### `；parseMapDoc 两级标题都收＝往返一致） */
export function formatMapSection(doc: MapDoc): string {
	const out: string[] = [];
	for (const l of formatMapDoc(doc).split("\n")) {
		if (/^#\s+/.test(l)) continue; // H1 主标题不嵌（段标题已是 ## @世界地图）
		out.push(l.replace(/^##\s+/, "### "));
	}
	return out.join("\n").replace(/^\n+/, "").replace(/\s+$/, "") + "\n";
}

/** 从《场景.md》全文提取地图数据段正文（`## @世界地图` 之后、下一条 `## ` 标题或文末之前；### 行属段内）。无段/空段返回 null */
export function extractMapSection(text: string): string | null {
	const lines = String(text ?? "").split(/\r?\n/);
	const start = lines.findIndex((l) => /^##\s+@世界地图\s*$/.test(l.trim()));
	if (start < 0) return null;
	let end = lines.length;
	for (let i = start + 1; i < lines.length; i++) {
		if (/^##\s+/.test(lines[i].trim())) { end = i; break; }
	}
	const body = lines.slice(start + 1, end).join("\n").replace(/^\n+/, "").replace(/\s+$/, "");
	return body.trim() ? body : null;
}

/** 把地图数据段正文写回《场景.md》全文：已有段＝原位整段替换；无段＝文末追加（空文本按 "# 场景" 起底）。正文内的 `### ` 标题不影响切块 */
export function upsertMapSection(text: string, body: string): string {
	const src = String(text ?? "");
	const lines = src.split(/\r?\n/);
	const start = lines.findIndex((l) => /^##\s+@世界地图\s*$/.test(l.trim()));
	const section = ["## " + MAP_SECTION_TITLE, "", ...body.replace(/\s+$/, "").split("\n"), ""];
	if (start >= 0) {
		let end = lines.length;
		for (let i = start + 1; i < lines.length; i++) {
			if (/^##\s+/.test(lines[i].trim())) { end = i; break; }
		}
		lines.splice(start, end - start, ...section);
		return lines.join("\n").replace(/\n{3,}/g, "\n\n").replace(/\s+$/, "") + "\n";
	}
	const base = src.trim() ? src.replace(/\s+$/, "") : "# 场景";
	return `${base}\n\n${section.join("\n")}`.replace(/\n{3,}/g, "\n\n").replace(/\s+$/, "") + "\n";
}