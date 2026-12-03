/**
 * 《使用说明.md》内置默认文本来源：独立文档 docs/使用说明.md（面向 vault 内用户阅读，勿引用插件仓库路径）。
 * 构建时由 esbuild 以 text loader 打包进 release/main.js（见 esbuild.config.mjs），运行时按需写盘投放。
 * 修改使用说明请编辑 docs/使用说明.md；每次功能变更须同步该文件（AGENTS.md 全局硬规则）。
 *
 * 图片占位符（v0.4.10+ 二维码、v0.4.20+ 顶部横幅）：导出前替换为 wikilink `![[资源文件名|宽度]]`——
 * Obsidian **阅读模式不渲染 md 内联 data:base64 图片**（试过＝显示空白），所以图片走**同目录资源文件**：
 * 写《使用说明.md》的同时把包内 dataurl（esbuild `.png=dataurl` 内联，运行时 base64→二进制）
 * 投放到该文档旁边（main.ts `writeUsageDoc`/`writeUsageDocAssets`），wikilink 按全库最短路径解析。
 * 换图＝覆盖 docs/ 下同名 png（wechat_qr.png / articlewriter-head.png）再构建，或跑 scripts/make_icons.py 重产；
 * 新增图片＝往 USAGE_BUNDLED_IMAGES 加一项（只有**出现在 md 里的**图片才登记进这张表＝投放文件与引用一一对应，
 * 不落盘的图（如设置页专用的方形图标）只导出 dataurl 常量即可）。
 */
import usageGuideMd from "../docs/使用说明.md";
import wechatQrDataUrl from "../docs/wechat_qr.png";
import headDataUrl from "../docs/articlewriter-head.png";
import iconDataUrl from "../docs/articlewriter-icon.png";

/** 二维码资源文件名（投放到《使用说明.md》同目录；名字带插件前缀避免与用户库内文件撞名） */
export const USAGE_QR_ASSET_NAME = "articlewriter-wechat-qr.png";
/** 「图标＋构文字标」横幅资源文件名（同上，v0.4.20+：说明文档顶部＝横幅而非方块图标；浅色卡片版＝深浅主题都读得清） */
export const USAGE_HEAD_ASSET_NAME = "articlewriter-head.png";

/** 包内二维码图片（dataurl＝`data:image/png;base64,…`，写盘时解码为二进制） */
export const USAGE_QR_DATA_URL = wechatQrDataUrl;
/** 包内顶部横幅图片（同上，投放到《使用说明.md》同目录） */
export const USAGE_HEAD_DATA_URL = headDataUrl;
/** 包内方形图标图片（**不落盘**＝只给设置页顶部品牌块的 DOM `<img>` 用，DOM 不受阅读模式限制） */
export const USAGE_ICON_DATA_URL = iconDataUrl;

/** md 占位符（写 md 时写 `{{key}}`）→ 同目录资源文件＝写盘与替换的唯一事实源，新增图片只动这里 */
export const USAGE_BUNDLED_IMAGES: { key: string; name: string; dataUrl: string; size?: number }[] = [
	{ key: "WECHAT_QR", name: USAGE_QR_ASSET_NAME, dataUrl: USAGE_QR_DATA_URL },
	{ key: "HEAD", name: USAGE_HEAD_ASSET_NAME, dataUrl: USAGE_HEAD_DATA_URL, size: 560 },
];

/** 替换包内 md 的图片占位符（幂等：md 不含占位符时原样返回；用 split/join 避免正则转义坑） */
export function embedUsageGuideImages(md: string): string {
	return USAGE_BUNDLED_IMAGES.reduce((acc, im) => acc.split(`{{${im.key}}}`).join(`![[${im.name}${im.size ? `|${im.size}` : ""}]]`), md);
}

export const DEFAULT_USAGE_GUIDE = embedUsageGuideImages(usageGuideMd);
