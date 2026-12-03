import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_USAGE_GUIDE, embedUsageGuideImages, USAGE_ICON_ASSET_NAME, USAGE_QR_ASSET_NAME } from "./usage_guide_default";

void test("使用说明包内文本：{{WECHAT_QR}} 占位符已替换为同目录资源 wikilink（阅读模式不渲染内联 data: 图）", () => {
	assert.ok(!DEFAULT_USAGE_GUIDE.includes("{{WECHAT_QR}}"), "仍残留占位符＝替换未生效");
	assert.ok(DEFAULT_USAGE_GUIDE.includes(`![[${USAGE_QR_ASSET_NAME}]]`), "缺二维码 wikilink 引用");
	assert.ok(!DEFAULT_USAGE_GUIDE.includes("data:image"), "正文不应内联 dataurl 图片");
});

// v0.4.20+：说明文档顶部放一份插件图标（同一条资源投放管道）
void test("使用说明包内文本：{{ICON}} 换成带宽度限制的图标 wikilink，且资源名带插件前缀", () => {
	assert.ok(!DEFAULT_USAGE_GUIDE.includes("{{ICON}}"), "仍残留 {{ICON}} 占位符");
	assert.ok(DEFAULT_USAGE_GUIDE.includes(`![[${USAGE_ICON_ASSET_NAME}|112]]`), "缺图标 wikilink（应带 |112 宽度）");
	assert.ok(USAGE_ICON_ASSET_NAME.startsWith("articlewriter-"), "资源文件名必须带插件前缀防撞名");
});

void test("embedUsageGuideImages 幂等：无占位符的文本原样返回；有占位符则换成 wikilink", () => {
	assert.equal(embedUsageGuideImages("abc"), "abc");
	assert.equal(embedUsageGuideImages("x {{WECHAT_QR}} y"), `x ![[${USAGE_QR_ASSET_NAME}]] y`);
	assert.equal(embedUsageGuideImages("x {{ICON}} y"), `x ![[${USAGE_ICON_ASSET_NAME}|112]] y`);
});
