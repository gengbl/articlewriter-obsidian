/**
 * 插件自绘图标（v0.4.20+）：注册进 Obsidian 图标库，ribbon／命令／面板共用。
 * 事实源＝`res/icons/articlewriter-glyph-mono.svg`（同一几何：圆角瓷砖＋白纸折角＋两条滑杆）；
 * 品牌 3D 位图＝`docs/articlewriter-icon.png`（说明文档/README 用，见 usage_guide_default.ts）。
 * 改图标＝同时改 res/icons/*.svg 与本文件（本文件只放 `<svg>` 内部内容，Obsidian 负责外套 24×24 viewBox 与 stroke=currentColor）。
 */

/** 图标 ID（喂 addRibbonIcon／Command.icon／setIcon） */
export const AW_ICON_ID = "articlewriter";

/** 图标内部 SVG（继承 Obsidian 外套的 viewBox 0 0 24 24、fill=none、stroke=currentColor；线宽 1.7＝在 18px 瓷砖里放四组元素仍读得清） */
export const AW_ICON_SVG = [
	'<g stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">',
	'<rect x="2.7" y="2.7" width="18.6" height="18.6" rx="4.6"/>',
	'<path d="M8.4 6.2h5.4l2.2 2.2v9.2a1.3 1.3 0 0 1-1.3 1.3H8.4a1.3 1.3 0 0 1-1.3-1.3V7.5a1.3 1.3 0 0 1 1.3-1.3z"/>',
	'<path d="M13.8 6.2v2.2h2.2"/>',
	'<path d="M7.9 11.2h8.2M7.9 16.1h8.2"/>',
	"</g>",
].join("");
