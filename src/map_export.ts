// v0.4.25+ 世界地图面板：导出模块（移植自 fantasy-map-editor js/export.js）。
// SVG＝纯字符串构建（node 单测可跑）；位图＝离屏 canvas 复用渲染器 drawScene（与画布所见一致）。
// 与源工程的差异：不触发浏览器下载——产物交给调用方（视图→main.ts→vault 落盘《案头资料/地图导出/》）。

import { legendBoxSize, legendEntries } from "./map_legend";
import type { LegendEntry } from "./map_legend";
import { drawTier, hasOceanFill } from "./map_state";
import { mountainGeometry } from "./map_utils";
import type { Pt } from "./map_utils";
import { GRID_GAP, regionType } from "./map_types";
import type { MapCompassObj, MapLegendObj, MapLayer, MapObject } from "./map_types";
import type { MapState } from "./map_state";
import type { MapRenderer } from "./map_renderer";

/** 导出文件名时间戳（YYYYMMDD_HHMMSS） */
export function exportTimestamp(d = new Date()): string {
	const pad = (n: number): string => String(n).padStart(2, "0");
	return `${String(d.getFullYear())}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

/* ============ SVG 导出 ============ */

/** rgba(...) → SVG 兼容 hex（透明度另行用 stroke-opacity 表达） */
function svgColor(c: string | undefined): string {
	if (!c || c === "none") return "none";
	const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(String(c));
	if (m) {
		return "#" + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("");
	}
	return String(c);
}

/** 从颜色串提取 alpha（无 rgba() 包裹＝1） */
function svgOpacity(c: string | undefined): string {
	const m = /rgba\(\d+,\s*\d+,\s*\d+,\s*([\d.]+)\)/.exec(String(c || ""));
	return m ? m[1] : "1";
}

function fillAttr(c: string | undefined): string {
	return c && c !== "none" ? ` fill="${svgColor(c)}"` : ' fill="none"';
}

/** XML 文本转义 */
function esc(s: string): string {
	return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** 单对象 → SVG 片段（不支持/空几何返回空串；图例条目需要全文档上下文，随参数带入） */
function objToSVG(obj: MapObject, layers: MapLayer[], objects: MapObject[]): string {
	switch (obj.type) {
		case "polygon": {
			if (!obj.points || obj.points.length < 3) return "";
			const pts = obj.points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
			const dash = obj.dash ? ` stroke-dasharray="${obj.dash.join(",")}"` : "";
			return `<polygon points="${pts}"${fillAttr(obj.fill)} stroke="${svgColor(obj.stroke)}" stroke-opacity="${svgOpacity(obj.stroke)}" stroke-width="${obj.strokeWidth || 2}" stroke-linejoin="round"${dash}/>`;
		}
		case "path": {
			if (!obj.points || obj.points.length < 2) return "";
			let d = `M ${obj.points[0].x.toFixed(1)} ${obj.points[0].y.toFixed(1)}`;
			for (let i = 1; i < obj.points.length; i++) {
				d += ` L ${obj.points[i].x.toFixed(1)} ${obj.points[i].y.toFixed(1)}`;
			}
			if (obj.closed) d += " Z";
			// 开放路径不填充；闭合自由区域才填充
			const pathFill = obj.closed ? obj.fill : "none";
			const dash = obj.dash ? ` stroke-dasharray="${obj.dash.join(",")}"` : "";
			return `<path d="${d}"${fillAttr(pathFill)} stroke="${svgColor(obj.stroke)}" stroke-opacity="${svgOpacity(obj.stroke)}" stroke-width="${obj.strokeWidth || 2}" stroke-linecap="round" stroke-linejoin="round"${dash}/>`;
		}
		case "line":
			return `<line x1="${obj.x1}" y1="${obj.y1}" x2="${obj.x2}" y2="${obj.y2}" stroke="${svgColor(obj.stroke)}" stroke-width="${obj.strokeWidth || 2}" stroke-linecap="round"/>`;
		case "text": {
			const anchor = obj.align === "left" ? "start" : obj.align === "right" ? "end" : "middle";
			let halo = "";
			if (obj.halo) {
				halo = ' stroke="#f0e6c8" stroke-opacity="0.85" stroke-width="3" paint-order="stroke"';
			}
			return `<text x="${obj.x}" y="${obj.y}" font-size="${obj.fontSize || 16}" text-anchor="${anchor}" dominant-baseline="middle" fill="${svgColor(obj.fill)}"${halo}>${esc(obj.text)}</text>`;
		}
		case "city": {
			const r = obj.radius || 5;
			let s = `<circle cx="${obj.x}" cy="${obj.y}" r="${r}" fill="${svgColor(obj.fill)}" stroke="${svgColor(obj.stroke)}" stroke-width="1.5"/>`;
			s += `<circle cx="${obj.x}" cy="${obj.y}" r="${(r * 0.4).toFixed(1)}" fill="${svgColor(obj.stroke)}"/>`;
			if (obj.name) {
				s += `<text x="${obj.x}" y="${obj.y + r + 12}" font-size="${obj.fontSize || 13}" text-anchor="middle" fill="#2d2418" stroke="#f0e6c8" stroke-opacity="0.85" stroke-width="3" paint-order="stroke">${esc(obj.name)}</text>`;
			}
			return `<g>${s}</g>`;
		}
		case "mountain": {
			// v0.4.26+ 用户要求「山更漂亮的形状」：与画布 drawMountain 同几何（mountainGeometry 共用）＝雪顶＋阴影面＋山脊＋轮廓
			const s = obj.size || 14;
			const x = obj.x;
			const y = obj.y;
			const stroke = svgColor(obj.stroke);
			const g = mountainGeometry(s);
			const f = (n: number): string => n.toFixed(1);
			const path = (pts: Pt[], close: boolean): string => {
				let d = `M ${f(x + pts[0].x)} ${f(y + pts[0].y)}`;
				for (let i = 1; i < pts.length; i++) d += ` L ${f(x + pts[i].x)} ${f(y + pts[i].y)}`;
				if (close) d += " Z";
				return d;
			};
			return `<g><path d="${path(g.shadow, true)}" fill="rgba(93,76,55,0.35)"/><path d="${path(g.snow, true)}" fill="rgba(255,253,245,0.95)"/><path d="${path(g.ridge, false)}" fill="none" stroke="${stroke}" stroke-width="0.8" stroke-opacity="0.55"/><path d="${path(g.silhouette, true)}" fill="none" stroke="${stroke}" stroke-width="1.4" stroke-linejoin="round"/></g>`;
		}
		case "wave": {
			const s = obj.size || 10;
			const x = obj.x;
			const y = obj.y;
			const d = `M ${(x - s).toFixed(1)} ${y.toFixed(1)} Q ${(x - s / 2).toFixed(1)} ${(y - s * 0.5).toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)} T ${(x + s).toFixed(1)} ${y.toFixed(1)}`;
			return `<path d="${d}" fill="none" stroke="${svgColor(obj.stroke)}" stroke-opacity="${svgOpacity(obj.stroke)}" stroke-width="1.2"/>`;
		}
		case "compass":
			return compassToSVG(obj);
		case "legend":
			return legendToSVG(obj, legendEntries(layers, objects));
		default:
			return "";
	}
}

/** 罗盘 SVG（几何与渲染器 drawCompass 一致） */
function compassToSVG(obj: MapCompassObj): string {
	const R = obj.size || 90;
	const f = (n: number): number => +n.toFixed(2);
	const o: string[] = [];
	o.push(`<g transform="translate(${obj.x},${obj.y})" stroke-linejoin="round">`);
	o.push(`<circle r="${R}" fill="#fff6dc" fill-opacity="0.5" stroke="#6b5638" stroke-width="${f(Math.max(1, R * 0.02))}"/>`);
	o.push(`<circle r="${f(R * 0.88)}" fill="none" stroke="#6b5638" stroke-width="${f(Math.max(0.6, R * 0.01))}"/>`);
	// 刻度
	for (let i = 0; i < 16; i++) {
		const a = (i / 16) * Math.PI * 2;
		const r1 = R * (i % 4 === 0 ? 0.76 : 0.82);
		o.push(`<line x1="${f(Math.cos(a) * r1)}" y1="${f(Math.sin(a) * r1)}" x2="${f(Math.cos(a) * R * 0.88)}" y2="${f(Math.sin(a) * R * 0.88)}" stroke="#8a7350" stroke-width="${f(Math.max(0.5, R * 0.01))}"/>`);
	}
	// 主指针（黑白菱形）
	for (let i = 0; i < 4; i++) {
		const a = (i * Math.PI) / 2 - Math.PI / 2;
		const tipX = f(Math.cos(a) * R * 0.8);
		const tipY = f(Math.sin(a) * R * 0.8);
		const px = f(Math.cos(a + Math.PI / 2) * R * 0.09);
		const py = f(Math.sin(a + Math.PI / 2) * R * 0.09);
		o.push(`<polygon points="0,0 ${tipX},${tipY} ${px},${py}" fill="#5c4a30"/>`);
		o.push(`<polygon points="0,0 ${tipX},${tipY} ${f(-px)},${f(-py)}" fill="#e9dcba" stroke="#5c4a30" stroke-width="${f(Math.max(0.5, R * 0.008))}"/>`);
	}
	// 副指针
	for (let i = 0; i < 4; i++) {
		const a = (i * Math.PI) / 2 - Math.PI / 4;
		const tipX = f(Math.cos(a) * R * 0.52);
		const tipY = f(Math.sin(a) * R * 0.52);
		const px = f(Math.cos(a + Math.PI / 2) * R * 0.06);
		const py = f(Math.sin(a + Math.PI / 2) * R * 0.06);
		o.push(`<polygon points="0,0 ${tipX},${tipY} ${f(-px)},${f(-py)}" fill="#78623e" fill-opacity="0.7"/>`);
		o.push(`<polygon points="0,0 ${tipX},${tipY} ${px},${py}" fill="#78623e" fill-opacity="0.7"/>`);
	}
	o.push(`<text x="0" y="${f(-R * 1.16)}" font-size="${f(R * 0.22)}" font-weight="bold" font-family="Georgia,serif" text-anchor="middle" dominant-baseline="central" fill="#8a3b2e">N</text>`);
	o.push(`<circle r="${f(R * 0.06)}" fill="#e9dcba" stroke="#5c4a30" stroke-width="${f(Math.max(0.6, R * 0.012))}"/>`);
	o.push("</g>");
	return o.join("");
}

/** 图例 SVG（布局与渲染器 drawLegend 一致） */
function legendToSVG(obj: MapLegendObj, entries: LegendEntry[]): string {
	const { w, h } = legendBoxSize(entries);
	const x = obj.x;
	const y = obj.y;
	const o: string[] = [];
	o.push("<g>");
	o.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#f2e6c6" fill-opacity="0.9" stroke="#5a4628" stroke-width="2"/>`);
	o.push(`<rect x="${x + 4}" y="${y + 4}" width="${w - 8}" height="${h - 8}" fill="none" stroke="#5a4628" stroke-width="0.8"/>`);
	o.push(`<text x="${x + 14}" y="${y + 24}" font-size="16" font-weight="bold" dominant-baseline="middle" fill="#3d3226">${esc("图 例")}</text>`);
	o.push(`<line x1="${x + 12}" y1="${y + 38}" x2="${x + w - 12}" y2="${y + 38}" stroke="#5a4628" stroke-opacity="0.6" stroke-width="1"/>`);
	entries.forEach((en, i) => {
		const cy = y + 52 + i * 26;
		if (en.kind === "color") {
			o.push(`<rect x="${x + 14}" y="${cy - 7}" width="22" height="14" fill="${svgColor(en.color)}" stroke="#5a4628" stroke-width="1"/>`);
		} else if (en.kind === "region") {
			const dash = en.dash ? ` stroke-dasharray="${en.dash.join(",")}"` : "";
			o.push(`<rect x="${x + 14}" y="${cy - 7}" width="22" height="14" fill="${svgColor(en.fill)}" stroke="${svgColor(en.stroke)}" stroke-width="1"${dash}/>`);
		} else if (en.kind === "mountain") {
			o.push(`<path d="M ${x + 14} ${cy + 6} L ${x + 25} ${cy - 7} L ${x + 36} ${cy + 6}" fill="none" stroke="#5a4a35" stroke-width="1.3" stroke-linejoin="round"/>`);
		} else if (en.kind === "city") {
			o.push(`<circle cx="${x + 25}" cy="${cy}" r="5" fill="#f5edd8" stroke="#2d2418" stroke-width="1.3"/>`);
			o.push(`<circle cx="${x + 25}" cy="${cy}" r="2" fill="#2d2418"/>`);
		} else if (en.kind === "river") {
			o.push(`<path d="M ${x + 14} ${cy} Q ${x + 20} ${cy - 5} ${x + 25} ${cy} T ${x + 36} ${cy}" fill="none" stroke="#5a7896" stroke-opacity="0.85" stroke-width="1.5"/>`);
		}
		o.push(`<text x="${x + 46}" y="${cy}" font-size="13" dominant-baseline="middle" fill="#3d3226">${esc(en.label)}</text>`);
	});
	o.push("</g>");
	return o.join("");
}

/**
 * 构建整幅地图 SVG（矢量；尺寸＝动态地图范围，viewBox 平移到范围原点）。
 * 背景口径与画布渲染一致：有海洋→海面铺满范围；纸质背景三态（v0.4.26+ 素色/羊皮纸/宣纸可切换）＝羊皮纸（渐变＋颗粒＋晕影＋双边框）/宣纸（米白渐变＋细颗粒＋轻晕影＋单细边框）/素色底。
 */
export function buildMapSVG(st: MapState): string {
	const r = st.getMapRect();
	const W = r.w;
	const H = r.h;

	const out: string[] = [];
	out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="${r.x} ${r.y} ${W} ${H}" font-family="'PingFang SC','Microsoft YaHei',serif">`);

	/* ---- defs ---- */
	// v0.4.26+ 纸质背景三态切换（素色/羊皮纸/宣纸）：两套 defs 常量都内联（体积小、用哪套由背景分支决定）
	out.push("<defs>");
	out.push(`<radialGradient id="parch" cx="50%" cy="50%" r="75%">
      <stop offset="0%" stop-color="#e2d3ae"/>
      <stop offset="70%" stop-color="#d5c299"/>
      <stop offset="100%" stop-color="#bfa87c"/>
    </radialGradient>`);
	out.push(`<radialGradient id="vig" cx="50%" cy="50%" r="72%">
      <stop offset="0%" stop-color="#503c1e" stop-opacity="0"/>
      <stop offset="100%" stop-color="#503c1e" stop-opacity="0.35"/>
    </radialGradient>`);
	out.push(`<filter id="grain" x="0" y="0" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="2" seed="7" result="n"/>
      <feColorMatrix in="n" type="matrix" values="0 0 0 0 0.45  0 0 0 0 0.38  0 0 0 0 0.25  0 0 0 0.05 0"/>
    </filter>`);
	out.push(`<radialGradient id="xuan" cx="50%" cy="50%" r="75%">
      <stop offset="0%" stop-color="#f8f3e6"/>
      <stop offset="70%" stop-color="#f3edd9"/>
      <stop offset="100%" stop-color="#e7ddc2"/>
    </radialGradient>`);
	out.push(`<radialGradient id="xuanvig" cx="50%" cy="50%" r="72%">
      <stop offset="0%" stop-color="#7d6c48" stop-opacity="0"/>
      <stop offset="100%" stop-color="#7d6c48" stop-opacity="0.16"/>
    </radialGradient>`);
	out.push(`<filter id="xuangrain" x="0" y="0" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="2" seed="7" result="n"/>
      <feColorMatrix in="n" type="matrix" values="0 0 0 0 0.55  0 0 0 0 0.48  0 0 0 0 0.32  0 0 0 0.05 0"/>
    </filter>`);
	out.push("</defs>");

	/* ---- 背景（跟随动态范围） ---- */
	// 有海洋底色 → 海面铺满整个范围（与画布渲染一致，范围撑大多大海洋就铺多大）
	if (hasOceanFill(st)) {
		out.push(`<rect x="${r.x}" y="${r.y}" width="${W}" height="${H}" fill="${regionType("sea").fill}"/>`);
	} else if (st.doc.gen.paperStyle === "parchment") {
		out.push(`<rect x="${r.x}" y="${r.y}" width="${W}" height="${H}" fill="url(#parch)"/>`);
		out.push(`<rect x="${r.x}" y="${r.y}" width="${W}" height="${H}" filter="url(#grain)"/>`);
		out.push(`<rect x="${r.x}" y="${r.y}" width="${W}" height="${H}" fill="url(#vig)"/>`);
		out.push(`<rect x="${r.x + 12}" y="${r.y + 12}" width="${W - 24}" height="${H - 24}" fill="none" stroke="#5a4628" stroke-opacity="0.5" stroke-width="3"/>`);
		out.push(`<rect x="${r.x + 20}" y="${r.y + 20}" width="${W - 40}" height="${H - 40}" fill="none" stroke="#5a4628" stroke-opacity="0.5" stroke-width="1"/>`);
	} else if (st.doc.gen.paperStyle === "xuan") {
		out.push(`<rect x="${r.x}" y="${r.y}" width="${W}" height="${H}" fill="url(#xuan)"/>`);
		out.push(`<rect x="${r.x}" y="${r.y}" width="${W}" height="${H}" filter="url(#xuangrain)"/>`);
		out.push(`<rect x="${r.x}" y="${r.y}" width="${W}" height="${H}" fill="url(#xuanvig)"/>`);
		out.push(`<rect x="${r.x + 16}" y="${r.y + 16}" width="${W - 32}" height="${H - 32}" fill="none" stroke="#7a663e" stroke-opacity="0.4" stroke-width="1.5"/>`);
	} else {
		out.push(`<rect x="${r.x}" y="${r.y}" width="${W}" height="${H}" fill="#f5efdd"/>`);
	}

	/* ---- 对象 ---- */
	// v0.4.26+ 与画布渲染同口径分层（drawTier）：普通对象 → 山脉/河流 → **文字恒最顶层**
	//（用户要求「山脉河流永远在最上层」＋「文字显示到所有区域之上」；导出与所见一致）
	for (const tier of [0, 1, 2]) {
		for (const layer of st.doc.layers) {
			if (!layer.visible) continue;
			for (const obj of st.doc.objects) {
				if (obj.layerId !== layer.id) continue;
				if (obj.type === "polygon" && obj.ocean) continue; // 海洋由背景矩形铺满，不按存储点集导出
				if (drawTier(obj) !== tier) continue;
				const s = objToSVG(obj, st.doc.layers, st.doc.objects);
				if (s) out.push(s);
			}
		}
	}

	// v0.4.26+ 网格线覆盖层（「显示网格线（最上层）」选项）：与画布同口径——画在一切对象之上、
	// 世界坐标等距（GRID_GAP 一格）、导出为最细线宽
	if (st.doc.gen.grid) {
		const gap = GRID_GAP;
		out.push(`<g stroke="rgba(90,75,50,0.18)" stroke-width="1">`);
		const gx0 = Math.ceil(r.x / gap) * gap;
		for (let x = gx0; x <= r.x + r.w; x += gap) {
			out.push(`<line x1="${x}" y1="${r.y}" x2="${x}" y2="${r.y + r.h}"/>`);
		}
		const gy0 = Math.ceil(r.y / gap) * gap;
		for (let y = gy0; y <= r.y + r.h; y += gap) {
			out.push(`<line x1="${r.x}" y1="${y}" x2="${r.x + r.w}" y2="${y}"/>`);
		}
		out.push(`</g>`);
	}

	out.push("</svg>");
	return out.join("\n");
}

/* ============ 位图导出（PNG / JPG） ============ */

/**
 * 离屏渲染当前地图到位图画布（scale 倍分辨率；内容紧贴动态范围包围盒）。
 * 复用渲染器 drawScene＝导出与画布所见一致（含海洋/羊皮纸背景）。
 * host 参数＝承载元素（官方审查 prefer-create-el：createEl 天然落在其 doc＝prefer-active-doc 语义不变、不用全局 document）。
 */
export function renderToCanvas(st: MapState, renderer: MapRenderer, scale: number, host: HTMLElement): HTMLCanvasElement {
	const r = st.getMapRect();
	const canvas = host.createEl("canvas");
	canvas.width = Math.max(1, Math.round(r.w * scale));
	canvas.height = Math.max(1, Math.round(r.h * scale));
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("世界地图：离屏 canvas 2d 上下文不可用");
	ctx.scale(scale, scale);
	ctx.translate(-r.x, -r.y); // 位图紧贴内容包围盒：平移到范围原点
	renderer.drawScene(ctx);
	return canvas;
}

/** canvas → Blob（PNG/JPG；JPG 传 quality）。toBlob 回调转 Promise。 */
export function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality?: number): Promise<Blob> {
	return new Promise((resolve, reject) => {
		canvas.toBlob((b) => {
			if (b) resolve(b);
			else reject(new Error("世界地图：位图编码失败"));
		}, mime, quality);
	});
}

/** JPG 不支持透明：白底垫底后再画内容（源工程同语义，改为在离屏画布上先铺白底；host＝承载元素，同 renderToCanvas） */
export function withWhiteBase(canvas: HTMLCanvasElement, host: HTMLElement): HTMLCanvasElement {
	const out = host.createEl("canvas");
	out.width = canvas.width;
	out.height = canvas.height;
	const ctx = out.getContext("2d");
	if (!ctx) throw new Error("世界地图：离屏 canvas 2d 上下文不可用");
	ctx.fillStyle = "#ffffff";
	ctx.fillRect(0, 0, out.width, out.height);
	ctx.drawImage(canvas, 0, 0);
	return out;
}