// v0.4.25+ 世界地图面板：Canvas 渲染器（移植自 fantasy-map-editor js/renderer.js）。
// 与源工程的差异：canvas 由构造注入（不自行摸 DOM）、resize 由视图带容器尺寸调用、
// 坐标变换/包围盒复用 MapState（screenToWorld/objBounds）、图例条目复用 map_legend 纯函数。
// drawScene 为 public：导出图片时复用它把内容画到离屏画布上（与源工程同语义）。

import { legendBoxSize, legendEntries } from "./map_legend";
import { distToSegment, PerlinNoise, pointInPolygon } from "./map_utils";
import { hasOceanFill, screenToWorld } from "./map_state";
import { regionType } from "./map_types";
import type { MapCityObj, MapCompassObj, MapLegendObj, MapLineObj, MapMountainObj, MapObject, MapPathObj, MapPoint, MapPolygonObj, MapTextObj, MapWaveObj } from "./map_types";
import type { MapState } from "./map_state";

/** 画布文字默认字体族（与源工程一致） */
const DEFAULT_FONT_FAMILY = '"PingFang SC","Microsoft YaHei",serif';

export class MapRenderer {
	private st: MapState;
	private canvas: HTMLCanvasElement;
	/** 2d 上下文（公开：多边形工具的橡皮筋预览线在其上叠加绘制） */
	readonly ctx: CanvasRenderingContext2D;
	private viewW = 0;
	private viewH = 0;

	constructor(st: MapState, canvas: HTMLCanvasElement) {
		this.st = st;
		this.canvas = canvas;
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("世界地图：canvas 2d 上下文不可用");
		this.ctx = ctx;
	}

	/** 按容器 CSS 尺寸重设画布（dpr 缩放；视图 onResize 时调用） */
	resize(cssW: number, cssH: number): void {
		const dpr = window.devicePixelRatio || 1;
		this.viewW = cssW;
		this.viewH = cssH;
		this.canvas.width = Math.max(1, Math.round(cssW * dpr));
		this.canvas.height = Math.max(1, Math.round(cssH * dpr));
		this.canvas.style.width = cssW + "px";
		this.canvas.style.height = cssH + "px";
		this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		this.render();
	}

	/* ---------- 主渲染 ---------- */

	render(): void {
		const ctx = this.ctx;
		const st = this.st;
		ctx.clearRect(0, 0, this.viewW, this.viewH);

		ctx.save();
		ctx.translate(st.panX, st.panY);
		ctx.scale(st.zoom, st.zoom);

		// 画布底板（地图区域随内容动态调整）
		const rect = st.getMapRect();
		ctx.fillStyle = "#0f0e0d";
		ctx.fillRect(rect.x - 2, rect.y - 2, rect.w + 4, rect.h + 4);

		this.drawScene(ctx);

		// 选中高亮
		if (st.selectedId) {
			const obj = st.getObject(st.selectedId);
			if (obj) this.drawSelection(ctx, obj);
		}

		ctx.restore();
	}

	/**
	 * 绘制场景本体（海洋/羊皮纸 + 所有对象），不含视图变换。
	 * 导出图片时复用它，把内容画到离屏画布上。
	 */
	drawScene(ctx: CanvasRenderingContext2D): void {
		const st = this.st;
		// 海洋底色：场景中存在 → 铺满整个动态范围（罗盘/图例等把范围撑大，海洋跟着涨）
		if (this.hasOcean()) {
			const r = st.getMapRect();
			ctx.fillStyle = regionType("sea").fill;
			ctx.fillRect(r.x, r.y, r.w, r.h);
		} else if (st.doc.gen.parchment) {
			this.drawParchment(ctx);
		}

		// 按图层顺序绘制对象（海洋对象由背景铺满，不再按存储点集绘制）
		for (const layer of st.doc.layers) {
			if (!layer.visible) continue;
			for (const obj of st.doc.objects) {
				if (obj.layerId !== layer.id) continue;
				if (obj.type === "polygon" && obj.ocean) continue;
				this.drawObject(ctx, obj);
			}
		}
	}

	/** 场景中是否有可见且有填充的海洋底色（委托纯函数 hasOceanFill；渲染/SVG 导出共用） */
	hasOcean(): boolean {
		return hasOceanFill(this.st);
	}

	/* ---------- 羊皮纸背景 ---------- */

	private drawParchment(ctx: CanvasRenderingContext2D): void {
		const r = this.st.getMapRect();
		const W = r.w;
		const H = r.h;

		// 基础渐变
		const grad = ctx.createRadialGradient(r.x + W / 2, r.y + H / 2, Math.min(W, H) * 0.2, r.x + W / 2, r.y + H / 2, Math.max(W, H) * 0.75);
		grad.addColorStop(0, "#e2d3ae");
		grad.addColorStop(0.7, "#d5c299");
		grad.addColorStop(1, "#bfa87c");
		ctx.fillStyle = grad;
		ctx.fillRect(r.x, r.y, W, H);

		// 噪点纹理（用固定种子保证一致；按世界坐标采样 → 范围变化时纹理不闪烁）
		const noise = new PerlinNoise(42);
		ctx.save();
		ctx.globalAlpha = 0.06;
		const step = 8;
		for (let y = 0; y < H; y += step) {
			for (let x = 0; x < W; x += step) {
				const n = noise.fbm((r.x + x) / 120, (r.y + y) / 120, 3);
				ctx.fillStyle = n > 0.5 ? "#8a744e" : "#f0e6c8";
				ctx.fillRect(r.x + x, r.y + y, step, step);
			}
		}
		ctx.restore();

		// 边缘暗角
		const vignette = ctx.createRadialGradient(r.x + W / 2, r.y + H / 2, Math.min(W, H) * 0.45, r.x + W / 2, r.y + H / 2, Math.max(W, H) * 0.72);
		vignette.addColorStop(0, "rgba(80,60,30,0)");
		vignette.addColorStop(1, "rgba(80,60,30,0.35)");
		ctx.fillStyle = vignette;
		ctx.fillRect(r.x, r.y, W, H);

		// 边框双线
		ctx.strokeStyle = "rgba(90,70,40,0.5)";
		ctx.lineWidth = 3;
		ctx.strokeRect(r.x + 12, r.y + 12, W - 24, H - 24);
		ctx.lineWidth = 1;
		ctx.strokeRect(r.x + 20, r.y + 20, W - 40, H - 40);
	}

	/* ---------- 绘制单个对象 ---------- */

	drawObject(ctx: CanvasRenderingContext2D, obj: MapObject): void {
		ctx.save();
		ctx.lineJoin = "round";
		ctx.lineCap = "round";

		switch (obj.type) {
			case "path":
				this.drawPath(ctx, obj);
				break;
			case "polygon":
				this.drawPolygon(ctx, obj);
				break;
			case "line":
				this.drawLine(ctx, obj);
				break;
			case "text":
				this.drawText(ctx, obj);
				break;
			case "city":
				this.drawCity(ctx, obj);
				break;
			case "mountain":
				this.drawMountain(ctx, obj);
				break;
			case "wave":
				this.drawWave(ctx, obj);
				break;
			case "compass":
				this.drawCompass(ctx, obj);
				break;
			case "legend":
				this.drawLegend(ctx, obj);
				break;
		}
		ctx.restore();
	}

	private drawPath(ctx: CanvasRenderingContext2D, obj: MapPathObj): void {
		if (obj.points.length < 2) return;
		ctx.beginPath();
		ctx.moveTo(obj.points[0].x, obj.points[0].y);
		for (let i = 1; i < obj.points.length; i++) {
			ctx.lineTo(obj.points[i].x, obj.points[i].y);
		}
		if (obj.closed) ctx.closePath();

		if (obj.fill && obj.fill !== "none" && obj.closed) {
			ctx.fillStyle = obj.fill;
			ctx.fill();
		}
		ctx.strokeStyle = obj.stroke || "#3d3226";
		ctx.lineWidth = obj.strokeWidth || 2;
		if (obj.dash) ctx.setLineDash(obj.dash);
		ctx.stroke();
	}

	private drawPolygon(ctx: CanvasRenderingContext2D, obj: MapPolygonObj): void {
		if (obj.points.length < 2) return;
		ctx.beginPath();
		ctx.moveTo(obj.points[0].x, obj.points[0].y);
		for (let i = 1; i < obj.points.length; i++) {
			ctx.lineTo(obj.points[i].x, obj.points[i].y);
		}
		ctx.closePath();
		if (obj.fill && obj.fill !== "none") {
			ctx.fillStyle = obj.fill;
			ctx.fill();
		}
		ctx.strokeStyle = obj.stroke || "#3d3226";
		ctx.lineWidth = obj.strokeWidth || 2;
		if (obj.dash) ctx.setLineDash(obj.dash);
		ctx.stroke();
	}

	private drawLine(ctx: CanvasRenderingContext2D, obj: MapLineObj): void {
		ctx.beginPath();
		ctx.moveTo(obj.x1, obj.y1);
		ctx.lineTo(obj.x2, obj.y2);
		ctx.strokeStyle = obj.stroke || "#3d3226";
		ctx.lineWidth = obj.strokeWidth || 2;
		ctx.stroke();
	}

	private drawText(ctx: CanvasRenderingContext2D, obj: MapTextObj): void {
		if (this.st.editingId === obj.id) return; // 编辑中：隐藏原文字（输入框显示内容）
		ctx.font = `${obj.fontSize || 16}px ${obj.fontFamily || DEFAULT_FONT_FAMILY}`;
		// align 落盘口径只有 左/中/右（map_doc 解析侧保证）；非法值 canvas 会静默忽略
		ctx.textAlign = (obj.align || "center") as CanvasTextAlign;
		ctx.textBaseline = "middle";
		// 文字描边（让文字在地图上更清晰）
		if (obj.halo) {
			ctx.strokeStyle = "rgba(240,230,200,0.85)";
			ctx.lineWidth = 3;
			ctx.strokeText(obj.text, obj.x, obj.y);
		}
		ctx.fillStyle = obj.fill || "#2d2418";
		ctx.fillText(obj.text, obj.x, obj.y);
	}

	private drawCity(ctx: CanvasRenderingContext2D, obj: MapCityObj): void {
		const r = obj.radius || 5;
		// 外圈
		ctx.beginPath();
		ctx.arc(obj.x, obj.y, r, 0, Math.PI * 2);
		ctx.fillStyle = obj.fill || "#f5edd8";
		ctx.fill();
		ctx.strokeStyle = obj.stroke || "#2d2418";
		ctx.lineWidth = 1.5;
		ctx.stroke();
		// 内点
		ctx.beginPath();
		ctx.arc(obj.x, obj.y, r * 0.4, 0, Math.PI * 2);
		ctx.fillStyle = obj.stroke || "#2d2418";
		ctx.fill();
		// 城市名（编辑中隐藏名字，保留标记圆点）
		if (obj.name && this.st.editingId !== obj.id) {
			ctx.font = `${obj.fontSize || 13}px ${DEFAULT_FONT_FAMILY}`;
			ctx.textAlign = "center";
			ctx.textBaseline = "top";
			ctx.strokeStyle = "rgba(240,230,200,0.85)";
			ctx.lineWidth = 3;
			ctx.strokeText(obj.name, obj.x, obj.y + r + 4);
			ctx.fillStyle = "#2d2418";
			ctx.fillText(obj.name, obj.x, obj.y + r + 4);
		}
	}

	private drawMountain(ctx: CanvasRenderingContext2D, obj: MapMountainObj): void {
		const s = obj.size || 14;
		ctx.beginPath();
		ctx.moveTo(obj.x - s, obj.y + s * 0.6);
		ctx.lineTo(obj.x, obj.y - s * 0.7);
		ctx.lineTo(obj.x + s, obj.y + s * 0.6);
		ctx.closePath();
		ctx.strokeStyle = obj.stroke || "#5a4a35";
		ctx.lineWidth = 1.5;
		ctx.stroke();
		// 雪顶线
		ctx.beginPath();
		ctx.moveTo(obj.x - s * 0.3, obj.y - s * 0.25);
		ctx.lineTo(obj.x, obj.y - s * 0.7);
		ctx.lineTo(obj.x + s * 0.3, obj.y - s * 0.25);
		ctx.stroke();
	}

	private drawWave(ctx: CanvasRenderingContext2D, obj: MapWaveObj): void {
		// 海洋波纹装饰
		ctx.beginPath();
		const s = obj.size || 10;
		ctx.moveTo(obj.x - s, obj.y);
		ctx.quadraticCurveTo(obj.x - s / 2, obj.y - s * 0.5, obj.x, obj.y);
		ctx.quadraticCurveTo(obj.x + s / 2, obj.y + s * 0.5, obj.x + s, obj.y);
		ctx.strokeStyle = obj.stroke || "rgba(90,110,130,0.5)";
		ctx.lineWidth = 1.2;
		ctx.stroke();
	}

	private drawCompass(ctx: CanvasRenderingContext2D, obj: MapCompassObj): void {
		const R = obj.size || 90;
		ctx.save();
		ctx.translate(obj.x, obj.y);
		ctx.lineJoin = "round";

		// 底盘
		ctx.fillStyle = "rgba(255,246,220,0.5)";
		ctx.strokeStyle = "#6b5638";
		ctx.lineWidth = Math.max(1, R * 0.02);
		ctx.beginPath();
		ctx.arc(0, 0, R, 0, Math.PI * 2);
		ctx.fill();
		ctx.stroke();
		ctx.lineWidth = Math.max(0.6, R * 0.01);
		ctx.beginPath();
		ctx.arc(0, 0, R * 0.88, 0, Math.PI * 2);
		ctx.stroke();

		// 刻度
		ctx.strokeStyle = "#8a7350";
		ctx.lineWidth = Math.max(0.5, R * 0.01);
		for (let i = 0; i < 16; i++) {
			const a = (i / 16) * Math.PI * 2;
			const r1 = R * (i % 4 === 0 ? 0.76 : 0.82);
			ctx.beginPath();
			ctx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
			ctx.lineTo(Math.cos(a) * R * 0.88, Math.sin(a) * R * 0.88);
			ctx.stroke();
		}

		// 四个主方位指针（黑白菱形，指北针风格）
		for (let i = 0; i < 4; i++) {
			const a = (i * Math.PI) / 2 - Math.PI / 2;
			const tipX = Math.cos(a) * R * 0.8;
			const tipY = Math.sin(a) * R * 0.8;
			const px = Math.cos(a + Math.PI / 2) * R * 0.09;
			const py = Math.sin(a + Math.PI / 2) * R * 0.09;
			ctx.beginPath();
			ctx.moveTo(0, 0);
			ctx.lineTo(tipX, tipY);
			ctx.lineTo(px, py);
			ctx.closePath();
			ctx.fillStyle = "#5c4a30";
			ctx.fill();
			ctx.beginPath();
			ctx.moveTo(0, 0);
			ctx.lineTo(tipX, tipY);
			ctx.lineTo(-px, -py);
			ctx.closePath();
			ctx.fillStyle = "#e9dcba";
			ctx.fill();
			ctx.strokeStyle = "#5c4a30";
			ctx.lineWidth = Math.max(0.5, R * 0.008);
			ctx.stroke();
		}
		// 四个副方位短针
		for (let i = 0; i < 4; i++) {
			const a = (i * Math.PI) / 2 - Math.PI / 4;
			const tipX = Math.cos(a) * R * 0.52;
			const tipY = Math.sin(a) * R * 0.52;
			const px = Math.cos(a + Math.PI / 2) * R * 0.06;
			const py = Math.sin(a + Math.PI / 2) * R * 0.06;
			ctx.beginPath();
			ctx.moveTo(0, 0);
			ctx.lineTo(tipX, tipY);
			ctx.lineTo(-px, -py);
			ctx.closePath();
			ctx.moveTo(0, 0);
			ctx.lineTo(tipX, tipY);
			ctx.lineTo(px, py);
			ctx.closePath();
			ctx.fillStyle = "rgba(120,98,62,0.7)";
			ctx.fill();
		}

		// 北向标记
		ctx.fillStyle = "#8a3b2e";
		ctx.font = "bold " + Math.round(R * 0.22) + "px Georgia, serif";
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";
		ctx.fillText("N", 0, -R * 1.16);

		// 中心轴点
		ctx.beginPath();
		ctx.arc(0, 0, R * 0.06, 0, Math.PI * 2);
		ctx.fillStyle = "#e9dcba";
		ctx.fill();
		ctx.strokeStyle = "#5c4a30";
		ctx.lineWidth = Math.max(0.6, R * 0.012);
		ctx.stroke();
		ctx.restore();
	}

	private drawLegend(ctx: CanvasRenderingContext2D, obj: MapLegendObj): void {
		const entries = legendEntries(this.st.doc.layers, this.st.doc.objects);
		const { w, h } = legendBoxSize(entries);
		const x = obj.x;
		const y = obj.y;

		// 底板（半透明羊皮纸）
		ctx.fillStyle = "rgba(242,230,198,0.9)";
		ctx.strokeStyle = "#5a4628";
		ctx.lineWidth = 2;
		ctx.fillRect(x, y, w, h);
		ctx.strokeRect(x, y, w, h);
		ctx.lineWidth = 0.8;
		ctx.strokeRect(x + 4, y + 4, w - 8, h - 8);

		// 标题
		ctx.fillStyle = "#3d3226";
		ctx.font = "bold 16px " + DEFAULT_FONT_FAMILY;
		ctx.textAlign = "left";
		ctx.textBaseline = "middle";
		ctx.fillText("图 例", x + 14, y + 24);
		ctx.strokeStyle = "rgba(90,70,40,0.6)";
		ctx.lineWidth = 1;
		ctx.beginPath();
		ctx.moveTo(x + 12, y + 38);
		ctx.lineTo(x + w - 12, y + 38);
		ctx.stroke();

		// 条目
		ctx.font = "13px " + DEFAULT_FONT_FAMILY;
		entries.forEach((en, i) => {
			const cy = y + 52 + i * 26; // 条目垂直中心
			if (en.kind === "color") {
				ctx.fillStyle = en.color;
				ctx.fillRect(x + 14, cy - 7, 22, 14);
				ctx.strokeStyle = "#5a4628";
				ctx.lineWidth = 1;
				ctx.strokeRect(x + 14, cy - 7, 22, 14);
			} else if (en.kind === "region") {
				ctx.fillStyle = en.fill;
				ctx.fillRect(x + 14, cy - 7, 22, 14);
				ctx.strokeStyle = en.stroke;
				ctx.lineWidth = 1;
				if (en.dash) ctx.setLineDash(en.dash);
				ctx.strokeRect(x + 14, cy - 7, 22, 14);
				ctx.setLineDash([]);
			} else if (en.kind === "mountain") {
				ctx.strokeStyle = "#5a4a35";
				ctx.lineWidth = 1.3;
				ctx.beginPath();
				ctx.moveTo(x + 14, cy + 6);
				ctx.lineTo(x + 25, cy - 7);
				ctx.lineTo(x + 36, cy + 6);
				ctx.stroke();
			} else if (en.kind === "city") {
				ctx.beginPath();
				ctx.arc(x + 25, cy, 5, 0, Math.PI * 2);
				ctx.fillStyle = "#f5edd8";
				ctx.fill();
				ctx.strokeStyle = "#2d2418";
				ctx.lineWidth = 1.3;
				ctx.stroke();
				ctx.beginPath();
				ctx.arc(x + 25, cy, 2, 0, Math.PI * 2);
				ctx.fillStyle = "#2d2418";
				ctx.fill();
			} else if (en.kind === "river") {
				ctx.strokeStyle = "rgba(90,120,150,0.85)";
				ctx.lineWidth = 1.5;
				ctx.beginPath();
				ctx.moveTo(x + 14, cy);
				ctx.quadraticCurveTo(x + 20, cy - 5, x + 25, cy);
				ctx.quadraticCurveTo(x + 31, cy + 5, x + 36, cy);
				ctx.stroke();
			}
			ctx.fillStyle = "#3d3226";
			ctx.textAlign = "left";
			ctx.textBaseline = "middle";
			ctx.fillText(en.label, x + 46, cy);
		});
	}

	/* ---------- 选中框 ---------- */

	drawSelection(ctx: CanvasRenderingContext2D, obj: MapObject): void {
		ctx.save();
		ctx.strokeStyle = "#c9a227";
		ctx.lineWidth = 1.5 / this.st.zoom;
		ctx.setLineDash([6 / this.st.zoom, 4 / this.st.zoom]);

		const b = this.st.objBounds(obj);
		if (b) {
			const pad = 6 / this.st.zoom;
			ctx.strokeRect(b.x0 - pad, b.y0 - pad, b.x1 - b.x0 + pad * 2, b.y1 - b.y0 + pad * 2);
		}

		// v0.4.25+ 虚线边框调整手柄：选中多边形（海洋/海岸线除外、<3 点除外）的虚线选择框上，
		// 四角＋四边中点共 8 个方形手柄（屏幕恒定尺寸 ÷zoom）。拖手柄＝拉伸该侧：该侧一半的顶点随鼠标动、
		// 对侧顶点不动（交互在 map_tools boxDrag）。drawSelection 只在 render() 调用、不在 drawScene() 里——导出不带手柄
		if (obj.type === "polygon" && !obj.ocean && !obj.coast && obj.points.length >= 3) {
			const bb = this.st.objBounds(obj);
			if (bb) {
				ctx.setLineDash([]);
				const pad = 6 / this.st.zoom;
				const r = 4 / this.st.zoom;
				const x0 = bb.x0 - pad;
				const y0 = bb.y0 - pad;
				const x1 = bb.x1 + pad;
				const y1 = bb.y1 + pad;
				const spots: MapPoint[] = [
					{ x: x0, y: y0 }, { x: (x0 + x1) / 2, y: y0 }, { x: x1, y: y0 }, { x: x1, y: (y0 + y1) / 2 },
					{ x: x1, y: y1 }, { x: (x0 + x1) / 2, y: y1 }, { x: x0, y: y1 }, { x: x0, y: (y0 + y1) / 2 },
				];
				ctx.fillStyle = "#fff6dc";
				ctx.strokeStyle = "#c9a227";
				ctx.lineWidth = 1 / this.st.zoom;
				for (const s of spots) {
					ctx.fillRect(s.x - r, s.y - r, r * 2, r * 2);
					ctx.strokeRect(s.x - r, s.y - r, r * 2, r * 2);
				}
			}
		}
		ctx.restore();
	}

	/* ---------- 命中测试 ---------- */

	/** 判断屏幕坐标点中了哪个对象（从上层往下找；海洋是背景底色不可选中） */
	hitTest(sx: number, sy: number, tolerance = 8): MapObject | null {
		const st = this.st;
		const world = screenToWorld(st, sx, sy);
		const tol = tolerance / st.zoom;

		// 从上层往下找
		const objs = st.doc.objects.slice().reverse();
		for (const obj of objs) {
			const layer = st.getLayer(obj.layerId);
			if (layer && !layer.visible) continue;
			if (obj.type === "polygon" && obj.ocean) continue; // 海洋是背景底色，不可选中

			if (obj.type === "path" || obj.type === "polygon") {
				const n = obj.points.length;
				// polygon 恒为闭合环（含尾→首边）；path 按 closed 字段
				const segs = obj.type === "polygon" || (obj.type === "path" && obj.closed) ? n : n - 1;
				for (let i = 0; i < segs; i++) {
					const a = obj.points[i];
					const b = obj.points[(i + 1) % n];
					if (distToSegment(world.x, world.y, a.x, a.y, b.x, b.y) < tol) return obj;
				}
				// 内部命中：polygon 看有无填充（国家区块靠这个选中拖动；海岸线 fill:none 仍只测边），
				// path 看 closed 字段（闭合手绘区域内部可命中）
				const interiorHit = obj.type === "polygon" ? !!(obj.fill && obj.fill !== "none") : obj.closed;
				if (interiorHit && pointInPolygon(world.x, world.y, obj.points)) return obj;
			} else if (obj.type === "line") {
				if (distToSegment(world.x, world.y, obj.x1, obj.y1, obj.x2, obj.y2) < tol) return obj;
			} else if (obj.type === "text" || obj.type === "legend") {
				const b = st.objBounds(obj);
				if (b && world.x >= b.x0 - tol && world.x <= b.x1 + tol && world.y >= b.y0 - tol && world.y <= b.y1 + tol) return obj;
			} else if (obj.type === "city") {
				if (Math.hypot(world.x - obj.x, world.y - obj.y) < tol + (obj.radius || 5)) return obj;
			} else if (obj.type === "mountain" || obj.type === "wave") {
				if (Math.hypot(world.x - obj.x, world.y - obj.y) < tol + (obj.size || 14)) return obj;
			} else if (obj.type === "compass") {
				if (Math.hypot(world.x - obj.x, world.y - obj.y) < tol + (obj.size || 90)) return obj;
			}
		}
		return null;
	}
}
