import test from "node:test";
import assert from "node:assert/strict";
import {
	DEFAULT_USAGE_GUIDE,
	embedUsageGuideImages,
	USAGE_BUNDLED_IMAGES,
	USAGE_HEAD_ASSET_NAME,
	USAGE_QR_ASSET_NAME,
} from "./usage_guide_default";

void test("使用说明包内文本：{{WECHAT_QR}} 占位符已替换为同目录资源 wikilink（阅读模式不渲染内联 data: 图）", () => {
	assert.ok(!DEFAULT_USAGE_GUIDE.includes("{{WECHAT_QR}}"), "仍残留占位符＝替换未生效");
	assert.ok(DEFAULT_USAGE_GUIDE.includes(`![[${USAGE_QR_ASSET_NAME}]]`), "缺二维码 wikilink 引用");
	assert.ok(!DEFAULT_USAGE_GUIDE.includes("data:image"), "正文不应内联 dataurl 图片");
});

// v0.4.20+：说明文档顶部＝「图标＋构文字标」横幅（走同一条资源投放管道）
void test("使用说明包内文本：{{HEAD}} 换成带宽度限制的横幅 wikilink，且资源名带插件前缀", () => {
	assert.ok(!DEFAULT_USAGE_GUIDE.includes("{{HEAD}}"), "仍残留 {{HEAD}} 占位符");
	assert.ok(DEFAULT_USAGE_GUIDE.includes(`![[${USAGE_HEAD_ASSET_NAME}|560]]`), "缺横幅 wikilink（应带 |560 宽度）");
	assert.ok(USAGE_HEAD_ASSET_NAME.startsWith("articlewriter-"), "资源文件名必须带插件前缀防撞名");
});

// 投放表与 md 引用一一对应＝不会往用户工作目录丢没人引用的图片，也不会留空引用的 wikilink
void test("USAGE_BUNDLED_IMAGES 与 md 占位符一一对应（不多投、不漏投）", () => {
	for (const im of USAGE_BUNDLED_IMAGES) {
		assert.ok(!DEFAULT_USAGE_GUIDE.includes(`{{${im.key}}}`), `占位符 {{${im.key}}} 未被替换`);
		assert.ok(DEFAULT_USAGE_GUIDE.includes(`![[${im.name}`), `md 里没有引用 ${im.name}＝不该投放（会成孤儿文件）`);
		assert.ok(im.dataUrl.startsWith("data:image/png;base64,"), `${im.name} 的 dataurl 形状不对＝写盘会失败`);
	}
	const left = DEFAULT_USAGE_GUIDE.match(/\{\{[A-Z_]+\}\}/g) ?? [];
	assert.deepEqual(left, [], `md 里还有未登记的占位符：${left.join(", ")}`);
});

void test("embedUsageGuideImages 幂等：无占位符的文本原样返回；有占位符则换成 wikilink", () => {
	assert.equal(embedUsageGuideImages("abc"), "abc");
	assert.equal(embedUsageGuideImages("x {{WECHAT_QR}} y"), `x ![[${USAGE_QR_ASSET_NAME}]] y`);
	assert.equal(embedUsageGuideImages("x {{HEAD}} y"), `x ![[${USAGE_HEAD_ASSET_NAME}|560]] y`);
});
