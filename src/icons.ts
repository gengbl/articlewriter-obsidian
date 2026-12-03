/**
 * 插件自绘图标（v0.4.20+）：注册进 Obsidian 图标库，ribbon／命令／面板共用。
 * 彩色主图＝`res/icons/articlewriter-ribbon.svg`（本文件与它同一几何，改动两处同步）；
 * 单色描线版＝`res/icons/articlewriter-glyph-mono.svg`（面板内小图标/需要吃 currentColor 的场合）；
 * 位图全套（png/ico/icns）＝`scripts/make_icons.py` 从 `res/logo.png` 重产；
 * 品牌 3D 位图成品＝`docs/articlewriter-icon.png`（说明文档/README/设置页用，见 usage_guide_default.ts）。
 *
 * ⚠️ 本文件只放 `<svg>` 内部内容：Obsidian 负责外套 `viewBox="0 0 24 24"`＋`fill=none`＋`stroke=currentColor`
 *    ＋尺寸（ribbon 里 24px）。`addIcon()` 注入的是内联 SVG＝插件 styles.css 的 CSS 变量能用，
 *    所以瓷砖/纸色写成 `var(--aw-icon-*, 兜底色)`，深浅主题各调一档（深色侧栏里深色瓷砖会化进背景）。
 */

/** 图标 ID（喂 addRibbonIcon／ItemView.getIcon／Command.icon／setIcon） */
export const AW_ICON_ID = "articlewriter";

/** 主图标＝品牌彩色版（深色瓷砖＋白纸折角＋两条紫色滑杆）；线宽给 1＝只留一圈跟随主题的描边，保住深底下的轮廓 */
export const AW_ICON_SVG = [
	'<g stroke-width="1" stroke-linecap="round" stroke-linejoin="round">',
	'<rect x="2.7" y="2.7" width="18.6" height="18.6" rx="5.2" fill="var(--aw-icon-tile,#2B303C)" stroke="currentColor"/>',
	'<path d="M8.3 5.9h5.6l2.4 2.4v9.8a1.5 1.5 0 0 1-1.5 1.5H8.3A1.5 1.5 0 0 1 6.8 18.1V7.4A1.5 1.5 0 0 1 8.3 5.9z" fill="var(--aw-icon-paper,#FDFDFC)" stroke="none"/>',
	'<path d="M13.9 5.9l2.4 2.4h-2.4z" fill="var(--aw-icon-fold,#D5D9E2)" stroke="none"/>',
	'<path d="M7.6 12.1h8.8M7.6 16.4h8.8" stroke="var(--aw-icon-accent,#8B5CF6)" stroke-width="1.6"/>',
	'<rect x="9.4" y="10.7" width="3.2" height="2.8" rx="1.1" fill="var(--aw-icon-knob,#7C5CF7)" stroke="none"/>',
	'<rect x="12.6" y="15" width="3.2" height="2.8" rx="1.1" fill="var(--aw-icon-knob,#7C5CF7)" stroke="none"/>',
	"</g>",
].join("");

/** 单色描线版＝吃 currentColor、跟随主题文字色（16/24px 下最清楚的形状；面板内小图标用这个） */
export const AW_ICON_MONO_SVG = [
	'<g stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">',
	'<rect x="2.7" y="2.7" width="18.6" height="18.6" rx="4.6"/>',
	'<path d="M8.4 6.2h5.4l2.2 2.2v9.2a1.3 1.3 0 0 1-1.3 1.3H8.4a1.3 1.3 0 0 1-1.3-1.3V7.5a1.3 1.3 0 0 1 1.3-1.3z"/>',
	'<path d="M13.8 6.2v2.2h2.2"/>',
	'<path d="M7.9 11.2h8.2M7.9 16.1h8.2"/>',
	"</g>",
].join("");
