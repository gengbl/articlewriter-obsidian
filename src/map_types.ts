// v0.4.25+ 世界地图面板（移植自 fantasy-map-editor）：数据模型与常量。
// 事实源＝原 js/state.js＋js/utils.js 的对象结构；字段名去掉原 `_` 前缀内部标记（_ocean→ocean 等），
// md 落盘（map_doc.ts）负责与《场景.md》「@世界地图」段（原《世界地图.md》）的「标记=」属性行互转。
// 纯类型与常量，不做 IO、不依赖 DOM——渲染/交互在 map_renderer/map_tools/map_view。

/** 平面坐标点（世界坐标＝画布像素坐标系） */
export interface MapPoint {
	x: number;
	y: number;
}

/** 图层（背景/地形/边界/标注＋用户自建；绘制顺序＝数组顺序） */
export interface MapLayer {
	id: string;
	name: string;
	visible: boolean;
}

// ---------- 对象类型（9 种；判别联合，渲染/工具/落盘按 type 收窄） ----------

export interface MapPolygonObj {
	type: "polygon";
	id: string;
	layerId: string;
	points: MapPoint[];
	/** 填充色；"none"＝不填 */
	fill: string;
	stroke: string;
	strokeWidth: number;
	/** 虚线样式（区域类型预设带出；null/缺省＝实线） */
	dash?: number[] | null;
	/** 区域类型 id（country/lake/forest/…，图例聚合与属性面板改类型用） */
	region?: string;
	/** 区域显示名（`区域：<名>` 前缀的落点；渲染不用、仅供 md 可读与手改保留） */
	label?: string;
	/** 所属国家名（国家填充多边形；拖动整国/边界重算/图例聚合的口径） */
	country?: string;
	/** 海洋底色标记（整幅海面，动态范围特殊处理） */
	ocean?: boolean;
	/** 国家飞地/小岛标记（不参与整国拖动的陆地重算） */
	island?: boolean;
	/** v0.4.26+ 归属标注标记（用户要求：手工区域设「归属国家」后**保持自己的颜色、可单独拖动**）＝纯归属属性——
	 *  不复制国家配色、拖它不整国随动、国家被拖/整国改色也不带它；落盘「标记=归属」 */
	attached?: boolean;
	/** v0.4.25+ 场景导入标记＝场景 scene_id（幂等重导入按它找到本对象更新；v0.4.25+ 起双向：地图侧改动落盘时写回《场景.md》条目） */
	scene?: string;
	/** v0.4.25+ 场景父级＝父场景 scene_id（缺省＝顶层）。层级随动用（拖父场景＝后代成组随动）；v0.4.26+ 碰撞＝物理互碰、仅排除被拖对象的后代；随场景导入写入/更新 */
	sceneParent?: string;
}

export interface MapPathObj {
	type: "path";
	id: string;
	layerId: string;
	points: MapPoint[];
	/** 闭合与否（闭合手绘区域带 fill；河流/自由线开放） */
	closed: boolean;
	fill: string;
	stroke: string;
	strokeWidth: number;
	/** 虚线样式（闭合区域按区域类型预设带出；null/缺省＝实线） */
	dash?: number[] | null;
	/** 区域类型 id（手绘闭合区域带类型标记；「国家」类型画完即转正为 polygon，不会长期停留在此） */
	region?: string;
	/** 手绘标记（「曲线化所有线条」只处理手绘开放路径） */
	hand?: boolean;
	/** 已平滑标记（曲线化处理后置位，避免重复处理） */
	smoothed?: boolean;
}

export interface MapLineObj {
	type: "line";
	id: string;
	layerId: string;
	x1: number;
	y1: number;
	x2: number;
	y2: number;
	stroke: string;
	strokeWidth: number;
}

export interface MapTextObj {
	type: "text";
	id: string;
	layerId: string;
	x: number;
	y: number;
	text: string;
	fontSize: number;
	/** 文字颜色（原实现复用 fill 字段）；缺省＝深褐 */
	fill?: string;
	/** 光晕描边（地图文字在复杂底色上的可读性） */
	halo?: boolean;
	/** 对齐（现仅 center，国名/标注居中于 x） */
	align?: string;
	/** 字体族（缺省＝PingFang SC/微软雅黑/serif；不落盘，仅运行态渲染用） */
	fontFamily?: string;
	/** v0.4.25+ 场景导入标记＝场景 scene_id（场景名文字标注；幂等重导入按它找到本对象更新） */
	scene?: string;
}

export interface MapCityObj {
	type: "city";
	id: string;
	layerId: string;
	x: number;
	y: number;
	name: string;
	radius: number;
	fill: string;
	stroke: string;
	fontSize: number;
}

export interface MapMountainObj {
	type: "mountain";
	id: string;
	layerId: string;
	x: number;
	y: number;
	size: number;
	stroke?: string;
}

export interface MapWaveObj {
	type: "wave";
	id: string;
	layerId: string;
	x: number;
	y: number;
	size: number;
	stroke?: string;
}

export interface MapCompassObj {
	type: "compass";
	id: string;
	layerId: string;
	x: number;
	y: number;
	size: number;
}

export interface MapLegendObj {
	type: "legend";
	id: string;
	layerId: string;
	x: number;
	y: number;
}

/** 场景对象联合（原 State.objects 元素；type 判别） */
export type MapObject =
	| MapPolygonObj
	| MapPathObj
	| MapLineObj
	| MapTextObj
	| MapCityObj
	| MapMountainObj
	| MapWaveObj
	| MapCompassObj
	| MapLegendObj;

/**
 * addObject 的入参：id 可省略（缺省自动生成；生成器/工具创建对象时不必手写）。
 * 分配映射（naked `T extends MapObject` 条件类型自动对联合分发）保持判别联合结构，不塌缩成公共键交集。
 */
type WithOptionalId<T> = T extends MapObject ? Omit<T, "id"> & { id?: string } : never;
export type MapObjectInput = WithOptionalId<MapObject>;

/** v0.4.26+ 网格线覆盖层间距（世界坐标；「显示网格线（最上层）」选项；渲染/SVG 导出共用） */
export const GRID_GAP = 100;

/** v0.4.26+ 纸质背景风格（用户要求「宣纸背景也要保留、可以切换显示」＝素色/羊皮纸/宣纸三选；取代旧 `parchment` 布尔） */
export type MapPaperStyle = "plain" | "parchment" | "xuan";

/** 纸质背景风格选项（UI 下拉与落盘标签共用；顺序＝下拉顺序） */
export const PAPER_STYLES: Array<{ id: MapPaperStyle; label: string }> = [
	{ id: "plain", label: "素色" },
	{ id: "parchment", label: "羊皮纸" },
	{ id: "xuan", label: "宣纸（米白）" },
];

/** 背景下拉第四项「海洋」的 UI id（v0.4.26+ 用户要求「把海洋也加进去」＝合并原「海洋底色」勾选框；
    不入库 paperStyle——选海洋＝`gen.ocean` 开＋实时铺海面，选纸质背景＝自动移除海洋） */
export const BG_OCEAN_ID = "ocean";

/** 背景下拉四选表（UI 专用＝纸质三选＋海洋；顺序＝下拉顺序） */
export const BACKGROUND_OPTIONS: Array<{ id: string; label: string }> = [
	...PAPER_STYLES,
	{ id: BG_OCEAN_ID, label: "海洋" },
];

/** 落盘标签/选项 id → 风格（宽容解析：三态 id 直通＝下拉框用；宣纸/米白→xuan、羊皮纸→parchment、素色/无/关→plain、旧 true→parchment；未知=null 保留默认） */
export function parsePaperStyle(val: string): MapPaperStyle | null {
	const v = val.trim();
	if (v === "plain" || v === "parchment" || v === "xuan") return v; // v0.4.26+ 修「切素色后再换别的背景回不来」：下拉框 option value＝英文 id，必须直通
	if (v === "宣纸" || v === "米白" || v.startsWith("宣纸")) return "xuan";
	if (v === "羊皮纸") return "parchment";
	if (v === "素色" || v === "素" || v === "无" || v === "关" || v === "false" || v === "0") return "plain";
	if (v === "true" || v === "1") return "parchment"; // 旧「羊皮纸：true」迁移口径
	return null;
}

// ---------- 地图生成参数（生成面板；随文档落盘，下次生成沿用） ----------

export interface MapGenParams {
	countryCount: number; // 国家数（1–12）
	terrain: number; // 地形复杂度（0–100）
	detail: number; // 细节密度（0–100）
	rivers: boolean; // 河流
	mountains: boolean; // 山脉
	paperStyle: MapPaperStyle; // 纸质背景风格（v0.4.26+ 素色/羊皮纸/宣纸三选切换；取代旧 parchment 布尔、旧档「羊皮纸：true/false」解析迁移）
	ocean: boolean; // 海洋底色（非陆地地区铺海）
	islands: boolean; // 近海自动小岛（归属国家）
	borderTerrain: boolean; // 国界沿地形走向（避山沿谷）
	decor: boolean; // 自动罗盘/图例
	grid: boolean; // v0.4.26+ 网格线覆盖层（用户要求「增加显示网络线选项，网络线显示到最上面」：画在一切对象之上）
}

/** 生成参数默认值（与原 State 初值一致） */
export const DEFAULT_GEN_PARAMS: MapGenParams = {
	countryCount: 5,
	terrain: 50,
	detail: 50,
	rivers: true,
	mountains: true,
	paperStyle: "parchment", // v0.4.26+ 默认羊皮纸（与旧 parchment:true 默认一致）
	ocean: true,
	islands: true,
	borderTerrain: true,
	decor: true,
	grid: false, // v0.4.26+ 网格线覆盖层默认关（用户要求新增选项，非默认）
};

/** 地图工程文档（＝《案头资料/世界地图.md》的内存形态；version 预留格式升级） */
export interface MapDoc {
	version: number;
	canvasWidth: number;
	canvasHeight: number;
	/** 国家分离弹性接触阈值（px）：拖动距离低于它相接处不裂开变海洋 */
	elasticContactPx: number;
	layers: MapLayer[];
	objects: MapObject[];
	gen: MapGenParams;
}

/** 空文档（新建面板/文件缺失时的起点；图层结构同原 State.init） */
export function emptyMapDoc(): MapDoc {
	return {
		version: 1,
		canvasWidth: 1600,
		canvasHeight: 1200,
		elasticContactPx: 100,
		layers: [
			{ id: "layer_bg", name: "背景", visible: true },
			{ id: "layer_terrain", name: "地形", visible: true },
			{ id: "layer_border", name: "边界", visible: true },
			{ id: "layer_label", name: "标注", visible: true },
		],
		objects: [],
		gen: { ...DEFAULT_GEN_PARAMS },
	};
}

// ---------- 区域类型预设（区域/多边形工具绘制时可选，也可对已画区域改类型） ----------

export interface RegionType {
	id: string;
	name: string;
	fill: string;
	stroke: string;
	strokeWidth: number;
	dash: number[] | null;
}

export const REGION_TYPES: RegionType[] = [
	// v0.4.26+ 中性「区域」类型＝默认（用户拍板）：手绘区域闭合即转场景、不转正成国家——
	// 「国家」保留为显式选择（选中即闭合转正）；此前默认「国家」致用户把手绘区域画成国家（拖之只走国界重划、不裁场景）
	{ id: "region", name: "区域", fill: "#b8a888", stroke: "none", strokeWidth: 1.5, dash: null },
	{ id: "country", name: "国家", fill: "#8fae6a", stroke: "none", strokeWidth: 1.5, dash: null }, // v0.4.25+ 应要求：国家色块无轮廓
	{ id: "lake", name: "湖泊", fill: "#7a9ebd", stroke: "#46648a", strokeWidth: 1.2, dash: null },
	{ id: "forest", name: "森林", fill: "#608a54", stroke: "#3a5c36", strokeWidth: 1.2, dash: [7, 4] },
	{ id: "desert", name: "沙漠", fill: "#d6c08a", stroke: "#a48c58", strokeWidth: 1.2, dash: [2, 4] },
	{ id: "swamp", name: "沼泽", fill: "#80946c", stroke: "#586c44", strokeWidth: 1.2, dash: [4, 3] },
	{ id: "island", name: "岛屿", fill: "#c8b57e", stroke: "#7a6842", strokeWidth: 1.2, dash: [5, 3] },
	{ id: "sea", name: "海域", fill: "#8caac8", stroke: "#5a7896", strokeWidth: 1.2, dash: [9, 5] },
];

/** 按 id 取区域类型（找不到回退到首个＝中性「区域」） */
export function regionType(id: string): RegionType {
	return REGION_TYPES.find((t) => t.id === id) || REGION_TYPES[0];
}

/** 河流描边色（与 mapgen 自动生成的河流一致） */
export const RIVER_COLOR = "rgba(90,120,150,0.75)";

/** 国家预设配色（奇幻风格；生成时按序轮用，手动改色不受限） */
export const COUNTRY_COLORS = [
	"#8fae6a", // 绿
	"#c97b4a", // 橙棕
	"#a8926b", // 沙
	"#7d9bb0", // 蓝灰
	"#b06a5a", // 红棕
	"#9b8ab8", // 紫
	"#6aab8e", // 青绿
	"#c9b458", // 金黄
	"#8a7d6b", // 灰褐
	"#b8845f", // 浅棕
	"#5f8a8a", // 深青
	"#a86a7d", // 玫
];

/** 默认图层 id（生成器/面板按 id 找图层；找不到回落首层） */
export const LAYER_BG = "layer_bg";
export const LAYER_TERRAIN = "layer_terrain";
export const LAYER_BORDER = "layer_border";
export const LAYER_LABEL = "layer_label";