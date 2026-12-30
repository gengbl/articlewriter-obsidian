import test from "node:test";
import assert from "node:assert/strict";

import { applyPlanPatchToText, cleanPatchPath, isPatchFenceInfo, parsePlanPatches, type PlanPatch } from "./plan_patches";

const mk = (over: Partial<PlanPatch>): PlanPatch => ({ path: "案头资料/故事流程.md", action: "replace", heading: "", level: 2, content: "", ...over });

void test("parsePlanPatches：中文字段行＋全角冒号＝覆盖补丁", () => {
	const text = "说明文字。\n\n```aw-patch\n文件：案头资料/故事流程.md\n方式：覆盖\n# 书名 · 故事流程\n\n## 事件线总览\n（表）\n```\n\n收尾。";
	const patches = parsePlanPatches(text);
	assert.equal(patches.length, 1);
	assert.equal(patches[0].path, "案头资料/故事流程.md");
	assert.equal(patches[0].action, "replace");
	assert.equal(patches[0].content, "# 书名 · 故事流程\n\n## 事件线总览\n（表）");
	assert.equal(patches[0].error, undefined);
});

void test("parsePlanPatches：英文键＋半角冒号；缺「方式」＝有节→section、无节→replace", () => {
	const text = ["```aw-patch", "path: 案头资料/事件线/顾衍.md", "heading: 相关故事线", "- [[陈辛培#L-001 追查]]", "```"].join("\n");
	const sec = parsePlanPatches(text)[0];
	assert.equal(sec.action, "section");
	assert.equal(sec.heading, "相关故事线");
	const noHead = parsePlanPatches(["```aw-patch", "file: 案头资料/事件线/顾衍.md", "content…"].join("\n"))[0];
	assert.equal(noHead.action, "replace");
	const app = parsePlanPatches(["```aw-patch", "文件: x.md", "方式: append", "尾巴"].join("\n"))[0];
	assert.equal(app.action, "append");
});

void test("parsePlanPatches：多块/其他围栏不碰/未闭合收文末/大小写与 aw_patch 变体", () => {
	const text = [
		"```aw-patch", "文件: a.md", "方式: 覆盖", "AAA", "```",
		"```markdown", "文件: 不该解析.md", "```",
		"```AW_PATCH", "文件: b.md", "方式: 追加", "BBB",
	].join("\n"); // 第三块未闭合
	const patches = parsePlanPatches(text);
	assert.equal(patches.length, 2);
	assert.equal(patches[0].path, "a.md");
	assert.equal(patches[0].content, "AAA");
	assert.equal(patches[1].path, "b.md");
	assert.equal(patches[1].action, "append");
	assert.equal(patches[1].content, "BBB");
	assert.ok(isPatchFenceInfo("aw-patch") && isPatchFenceInfo(" aw_patch ") && isPatchFenceInfo("Aw-Patch"));
	assert.ok(!isPatchFenceInfo("markdown") && !isPatchFenceInfo(""));
});

void test("parsePlanPatches：缺「文件」/覆盖空内容/替换节缺「节」＝error 条目（不静默丢）", () => {
	const noPath = parsePlanPatches("```aw-patch\n方式: 覆盖\n正文\n```")[0];
	assert.ok(noPath.error && noPath.error.includes("文件"));
	const emptyBody = parsePlanPatches("```aw-patch\n文件: a.md\n方式: 覆盖\n```")[0];
	assert.ok(emptyBody.error && emptyBody.error.includes("为空"));
	const noHeading = parsePlanPatches("```aw-patch\n文件: a.md\n方式: 替换节\n正文\n```")[0];
	assert.ok(noHeading.error && noHeading.error.includes("节"));
});

void test("parsePlanPatches：字段行判定不误伤正文——列表行「- 目标：」与「节点：」不算字段", () => {
	const text = ["```aw-patch", "文件: 案头资料/事件线/顾衍.md", "方式: 覆盖", "# 顾衍 · 事件线", "- 目标：追查灵慧值异常", "节点：E-017", "```"].join("\n");
	const p = parsePlanPatches(text)[0];
	assert.equal(p.error, undefined);
	assert.ok(p.content.startsWith("# 顾衍 · 事件线"));
	assert.ok(p.content.includes("- 目标：追查灵慧值异常"));
	assert.ok(p.content.includes("节点：E-017"));
});

void test("parsePlanPatches：过早闭合围栏容错——围栏外尾随文档吸收为内容（实测跑偏夹具 12-30）；散文尾随不吸收；吸收不跨块", () => {
	// 实测跑偏：模型只写字段行就闭合围栏、整份正文写在围栏外 → 首行标题＝文档形态 → 吸收、error 清除
	const drift = [
		"```aw-patch",
		"文件：案头资料/事件线/赵小棠.md",
		"方式：覆盖",
		"```",
		"",
		"## 相关故事线",
		"",
		"| 线 ID | 线名 |",
		"|---|---|",
		"| L-003 | 赵小棠的调查与人情债 |",
	].join("\n");
	const p = parsePlanPatches(drift)[0];
	assert.equal(p.error, undefined);
	assert.ok(p.content.startsWith("## 相关故事线"));
	assert.ok(p.content.includes("| L-003 | 赵小棠的调查与人情债 |"));
	// 散文尾随（先出块再提问/说明）＝非文档形态 → 不吸收、保持报错（不静默写坏）
	const ask = [
		"```aw-patch",
		"文件：案头资料/事件线/赵小棠.md",
		"方式：覆盖",
		"```",
		"",
		"由于需要完整覆盖赵小棠人物档，我需要先看到当前文件的完整原文才能确保不丢失未展示的部分。",
	].join("\n");
	const q = parsePlanPatches(ask)[0];
	assert.ok(q.error && q.error.includes("为空"));
	assert.equal(q.content, "");
	// 吸收范围止于下一个 aw-patch 开围栏（多块不互串）
	const two = [
		"```aw-patch",
		"文件：a.md",
		"方式：覆盖",
		"```",
		"",
		"# A 文档",
		"```aw-patch",
		"文件：b.md",
		"方式：覆盖",
		"内容B",
		"```",
	].join("\n");
	const ps = parsePlanPatches(two);
	assert.equal(ps.length, 2);
	assert.equal(ps[0].error, undefined);
	assert.ok(ps[0].content.startsWith("# A 文档"));
	assert.ok(!ps[0].content.includes("aw-patch"));
	assert.equal(ps[1].content, "内容B");
	// 追加＋列表尾随同样吸收；替换节空内容＝报错不吸收（v0.4.45+ C9：不再隐式清空该节）、微调不用内容
	const app = ["```aw-patch", "文件：a.md", "方式：追加", "```", "", "- 新条目1", "- 新条目2"].join("\n");
	const pa = parsePlanPatches(app)[0];
	assert.equal(pa.error, undefined);
	assert.ok(pa.content.startsWith("- 新条目1"));
	const sec = ["```aw-patch", "文件：a.md", "方式：替换节", "节：某节", "```", "", "## 某节", "围栏外文字"].join("\n");
	const psec = parsePlanPatches(sec)[0];
	assert.ok(psec.error && psec.error.includes("为空"), "替换节空内容＝报错（C9 不再隐式清空）");
	assert.ok(psec.error && psec.error.includes("不再隐式清空"), "报错文案说明新口径");
});

void test("parsePlanPatches：微调（edit）＝找到/替换为字段（中英键＋全半角冒号）；缺「方式」有「找到」＝推断 edit；缺「找到」＝error", () => {
	const p = parsePlanPatches(["```aw-patch", "文件：案头资料/人物档案/赵小棠.md", "方式：微调", "找到：28 岁，售后客服主管", "替换为：30 岁，售后客服主管（刚升职）", "```"].join("\n"))[0];
	assert.equal(p.action, "edit");
	assert.equal(p.find, "28 岁，售后客服主管");
	assert.equal(p.replaceWith, "30 岁，售后客服主管（刚升职）");
	assert.equal(p.error, undefined);
	// 英文键 find/replace_with＋半角冒号；缺「方式」但有「找到」＝推断 edit
	const en = parsePlanPatches(["```aw-patch", "file: a.md", "find: old line", "replace_with: new line", "```"].join("\n"))[0];
	assert.equal(en.action, "edit");
	assert.equal(en.find, "old line");
	assert.equal(en.replaceWith, "new line");
	// 方式＝微调但缺「找到」＝error；替换为可留空（＝删除片段）
	const noFind = parsePlanPatches(["```aw-patch", "文件：a.md", "方式：微调", "替换为：x", "```"].join("\n"))[0];
	assert.ok(noFind.error && noFind.error.includes("找到"));
	const del = parsePlanPatches(["```aw-patch", "文件：a.md", "方式：微调", "找到：废行", "替换为：", "```"].join("\n"))[0];
	assert.equal(del.error, undefined);
	assert.equal(del.replaceWith, "");
});

void test("applyPlanPatchToText：微调＝唯一命中才替换（复用 applyLiteralEdits 口径）；0 处/多命中＝拒绝回候选行号；空节正文＝报错不隐式清空", () => {
	const doc = "# 文档\n\n## 一节\n正文甲。\n\n## 二节\n正文乙。\n";
	const ok = applyPlanPatchToText(doc, { path: "a.md", action: "edit", heading: "", level: 2, content: "", find: "正文甲。", replaceWith: "正文丙。" });
	assert.ok(ok.ok);
	assert.ok(ok.next.includes("正文丙。") && !ok.next.includes("正文甲。"));
	const zero = applyPlanPatchToText(doc, { path: "a.md", action: "edit", heading: "", level: 2, content: "", find: "不存在的内容", replaceWith: "x" });
	assert.ok(!zero.ok && zero.error && zero.error.includes("没有这段文字"), "0 命中＝拒绝并提示重取原文");
	const multi = applyPlanPatchToText("重复行\n另一行\n重复行\n", { path: "a.md", action: "edit", heading: "", level: 2, content: "", find: "重复行", replaceWith: "x" });
	assert.ok(!multi.ok && multi.error, "多命中＝拒绝");
	// C9：替换节空内容＝error（不再隐式清空该节）
	const secEmpty = applyPlanPatchToText(doc, { path: "a.md", action: "section", heading: "一节", level: 2, content: "" });
	assert.ok(!secEmpty.ok && secEmpty.error && secEmpty.error.includes("为空"));
	// 微调空 find＝error（applyLiteralEdits 口径）
	const noFind = applyPlanPatchToText(doc, { path: "a.md", action: "edit", heading: "", level: 2, content: "", find: "", replaceWith: "x" });
	assert.ok(!noFind.ok);
});

void test("cleanPatchPath：剥 《》/反引号/引号/前导 ./", () => {
	assert.equal(cleanPatchPath("《案头资料/故事流程.md》"), "案头资料/故事流程.md");
	assert.equal(cleanPatchPath("`案头资料/事件线/顾衍.md`"), "案头资料/事件线/顾衍.md");
	assert.equal(cleanPatchPath("./案头资料/x.md"), "案头资料/x.md");
	assert.equal(cleanPatchPath("「案头资料/x.md」"), "案头资料/x.md");
	assert.equal(cleanPatchPath("  "), "");
});

void test("applyPlanPatchToText：覆盖＝整份换、空内容拒绝", () => {
	const p = mk({ action: "replace", content: "# 新文档\n内容\n" });
	const r = applyPlanPatchToText("# 旧文档\n旧内容\n", p);
	assert.ok(r.ok);
	assert.equal(r.next, "# 新文档\n内容\n");
	const bad = applyPlanPatchToText("旧\n", mk({ action: "replace", content: "   " }));
	assert.ok(!bad.ok && bad.error?.includes("清空"));
});

void test("applyPlanPatchToText：替换节＝小节正文换新（标题行保留、他节不动）；H3 节按级别命中", () => {
	const doc = "# 顾衍 · 事件线\n\n## 相关故事线\n\n- 旧引用A\n- 旧引用B\n\n## 其他\n\n不动。\n";
	const r = applyPlanPatchToText(doc, mk({ path: "案头资料/事件线/顾衍.md", action: "section", heading: "相关故事线", content: "- 新引用A\n- 新引用B" }));
	assert.ok(r.ok, r.error);
	assert.equal(r.matchedHeading, "相关故事线");
	assert.ok(r.next.includes("## 相关故事线\n\n- 新引用A\n- 新引用B"));
	assert.ok(r.next.includes("## 其他\n\n不动。"));
	assert.ok(!r.next.includes("旧引用A"));
	const h3 = applyPlanPatchToText("## A\n\n### L-001 线\n\n旧字段\n\n### L-002 线\n", mk({ action: "section", heading: "L-001 线", level: 3, content: "新字段" }));
	assert.ok(h3.ok, h3.error);
	assert.ok(h3.next.includes("### L-001 线\n\n新字段") && h3.next.includes("### L-002 线"));
});

void test("applyPlanPatchToText：替换节找不到小节＝文末新增该节（appended=true）；歧义多命中＝拒绝", () => {
	const doc = "## 已有节\n内容\n";
	const r = applyPlanPatchToText(doc, mk({ action: "section", heading: "待确认清单", content: "- 无" }));
	assert.ok(r.ok && r.appended === true, r.error);
	assert.ok(r.next.endsWith("## 已有节\n内容\n\n## 待确认清单\n\n- 无\n"));
	const ambiguous = applyPlanPatchToText("## 事件线总览 A\nx\n\n## 事件线总览 B\ny\n", mk({ action: "section", heading: "事件线总览", content: "z" }));
	assert.ok(!ambiguous.ok && ambiguous.error?.includes("对不上唯一小节"));
});

void test("applyPlanPatchToText：追加＝无节接文末、有节接节尾（节不存在＝新增该节）、空内容拒绝", () => {
	const doc = "## 变更记录\n\n- 旧条目\n\n## 其他\n\nx\n";
	const noHead = applyPlanPatchToText(doc, mk({ action: "append", content: "- 新变更" }));
	assert.ok(noHead.ok);
	assert.ok(noHead.next.endsWith("## 其他\n\nx\n\n- 新变更\n"));
	const withHead = applyPlanPatchToText(doc, mk({ action: "append", heading: "变更记录", content: "- 新条目" }));
	assert.ok(withHead.ok, withHead.error);
	assert.ok(withHead.next.includes("## 变更记录\n\n- 旧条目\n\n- 新条目\n\n## 其他"));
	const missHead = applyPlanPatchToText(doc, mk({ action: "append", heading: "新节", content: "内容" }));
	assert.ok(missHead.ok && missHead.appended === true);
	const empty = applyPlanPatchToText(doc, mk({ action: "append", content: "  " }));
	assert.ok(!empty.ok);
});

void test("端到端：解析定稿回复（人物章补丁＋主文档节补丁）并逐块应用", () => {
	const reply = [
		 "已把修订写入两个文件：",
		"```aw-patch",
		"文件: 案头资料/事件线/赵小棠.md",
		"方式: 覆盖",
		"# 赵小棠 · 事件线",
		"",
		"## 相关故事线",
		"",
		"- [[陈辛培#L-001 追查灵慧值异常流失]]",
		"```",
		"```aw-patch",
		"文件: 案头资料/故事流程.md",
		"方式: 替换节",
		"节: 事件线总览",
		"| L-001 | 追查灵慧值异常流失 | 主线 | 陈辛培 |",
		"```",
	].join("\n");
	const patches = parsePlanPatches(reply);
	assert.equal(patches.length, 2);
	assert.ok(!patches.some((p) => p.error));
	const person = applyPlanPatchToText("", patches[0]);
	assert.ok(person.ok);
	assert.ok(person.next.startsWith("# 赵小棠 · 事件线"));
	const main = applyPlanPatchToText("# 系统售后服务的苦恼 · 故事流程\n\n## 事件线总览\n\n| 旧行 |\n\n## 因果链简图\n\nE-001 → E-002\n", patches[1]);
	assert.ok(main.ok, main.error);
	assert.ok(main.next.includes("## 事件线总览\n\n| L-001 | 追查灵慧值异常流失 | 主线 | 陈辛培 |"));
	assert.ok(main.next.includes("## 因果链简图\n\nE-001 → E-002"));
});
