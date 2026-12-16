// v0.4.25+ 世界地图面板：图例条目计算（移植自 fantasy-map-editor js/renderer.js legendEntries/legendBox）。
// 纯函数（图层＋对象进、条目出）——Canvas 绘制、SVG 导出、对象包围盒（map_state.objBounds）三处共用。

import { regionType } from "./map_types";
import type { MapLayer, MapObject } from "./map_types";

/**
 * 图例条目（判别联合；各 kind 专属字段必填，绘制/导出侧无需再判 undefined）：
 * color＝国家色块 / region＝区域类型色块 / mountain·city·river＝固定图标
 */
export type LegendEntry =
	| { kind: "color"; label: string; color: string }
	| { kind: "region"; label: string; fill: string; stroke: string; dash: number[] | null }
	| { kind: "mountain" | "city" | "river"; label: string };

/**
 * 图例条目（与原实现同口径）：
 * ① 国家多边形按国家名去重取首个填充色（最多 10 条）；
 * ② 有海洋底色 → 加「海域」条目；
 * ③ 非国家区域按类型聚合（最多补到 14 条）；
 * ④ 固定追加 山脉/城市/河流 三条。
 */
export function legendEntries(layers: MapLayer[], objects: MapObject[]): LegendEntry[] {
	const visibleLayers = new Set(layers.filter((l) => l.visible).map((l) => l.id));
	const seen = new Map<string, string>();
	const regions = new Map<string, string>(); // 区域类型 id → 名称
	for (const obj of objects) {
		if (obj.type !== "polygon" || !visibleLayers.has(obj.layerId)) continue;
		// v0.4.26+ 归属标注（attached）不提供国家色样（用户要求：归属＝纯属性、颜色独立）——
		// 否则它顶着自己的颜色冒充国家条目（还可能排在真正国土前面抢先占位）；落到下面按区域类型聚合
		if (obj.country && !obj.attached) {
			if (obj.fill && obj.fill !== "none" && !seen.has(obj.country)) {
				seen.set(obj.country, obj.fill);
			}
		} else if (obj.region && obj.region !== "country" && obj.fill && obj.fill !== "none" && !regions.has(obj.region)) {
			regions.set(obj.region, regionType(obj.region).name);
		}
	}
	const entries: LegendEntry[] = [];
	for (const [label, color] of seen) {
		entries.push({ kind: "color", label, color });
		if (entries.length >= 10) break;
	}
	if (objects.some((o) => o.type === "polygon" && o.ocean && visibleLayers.has(o.layerId) && o.fill && o.fill !== "none")) {
		const sea = regionType("sea");
		entries.push({ kind: "region", label: "海域", fill: sea.fill, stroke: sea.stroke, dash: null });
	}
	for (const [id, name] of regions) {
		const t = regionType(id);
		entries.push({ kind: "region", label: name, fill: t.fill, stroke: t.stroke, dash: t.dash });
		if (entries.length >= 14) break;
	}
	entries.push({ kind: "mountain", label: "山脉" });
	entries.push({ kind: "city", label: "城市" });
	entries.push({ kind: "river", label: "河流" });
	return entries;
}

/** 图例框尺寸（w 固定 200；h＝标题区 46 ＋ 每行 26 ＋ 底边距 12） */
export function legendBoxSize(entries: LegendEntry[]): { w: number; h: number } {
	return { w: 200, h: 46 + entries.length * 26 + 12 };
}