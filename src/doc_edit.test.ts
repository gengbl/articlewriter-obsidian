import test from "node:test";
import assert from "node:assert/strict";

import { EDIT_MAX_EDITS, EDIT_MAX_FIND_CHARS, appendMdDoc, applyLiteralEdits, chatEditBackupDir, chatEditBlockReason, editOutcomeSummary, listH2Headings, renderEditDiff, updateMdSection } from "./doc_edit";

void test("applyLiteralEdits：唯一命中的字面替换成功并回报行号", () => {
	const text = "# 世界观\n\n她转身离开。\n\n下一段。\n";
	const r = applyLiteralEdits(text, [{ find: "她转身离开。", replace: "她转身离开，没有回头。" }]);
	assert.ok(r.ok, r.errors.join("；"));
	assert.equal(r.newText, "# 世界观\n\n她转身离开，没有回头。\n\n下一段。\n");
	assert.deepEqual(r.located.map((l) => ({ s: l.startLine, e: l.endLine })), [{ s: 3, e: 3 }]);
});

void test("applyLiteralEdits：0 命中／多命中／空改动／find 过长全部拒绝，且不落半截改动", () => {
	const text = "重复行\n重复行\n别的\n";
	const none = applyLiteralEdits(text, [{ find: "没有这段", replace: "x" }]);
	assert.ok(!none.ok && none.newText === text);
	assert.ok(none.errors[0].includes("read_file"));
	const many = applyLiteralEdits(text, [{ find: "重复行", replace: "x" }]);
	assert.ok(!many.ok);
	assert.ok(many.errors[0].includes("第1、2行"), many.errors[0]);
	assert.ok(applyLiteralEdits(text, [{ find: "别的", replace: "别的" }]).errors[0].includes("空改动"));
	const longFind = applyLiteralEdits("x".repeat(EDIT_MAX_FIND_CHARS + 1) + "\n", [{ find: "x".repeat(EDIT_MAX_FIND_CHARS + 1), replace: "y" }]);
	assert.ok(longFind.errors[0].includes(String(EDIT_MAX_FIND_CHARS)));
	const both = applyLiteralEdits(text, [{ find: "没有这段", replace: "x" }, { find: "别的", replace: "另的" }]);
	assert.ok(!both.ok && both.newText === text, "任一处失败＝整批不执行");
});

void test("applyLiteralEdits：处数上限、字符总量上限、区间重叠拒绝", () => {
	const tooMany = applyLiteralEdits("a\n", Array.from({ length: EDIT_MAX_EDITS + 1 }, () => ({ find: "a", replace: "b" })));
	assert.ok(tooMany.errors[0].includes(String(EDIT_MAX_EDITS)));
	const seg = (c: string): string => c.repeat(400);
	const doc = ["A", "B", "C", "D", "E", "F"].map(seg).join("\n") + "\n";
	const over = applyLiteralEdits(doc, ["A", "B", "C", "D", "E", "F"].map((c) => ({ find: seg(c), replace: seg(c.toLowerCase()) })));
	assert.ok(!over.ok && over.errors.some((e) => e.includes("改动总量")), over.errors.join("；"));
	const overlap = applyLiteralEdits("甲乙丙\n", [{ find: "甲乙", replace: "X" }, { find: "甲乙丙", replace: "Y" }]);
	assert.ok(overlap.errors[0].includes("重叠"));
});

void test("applyLiteralEdits：多处改动按原文定位＝前一处替换出的文字不会被后一处误当作锚点", () => {
	const text = "猫\n狗\n";
	const r = applyLiteralEdits(text, [{ find: "猫", replace: "狗" }, { find: "狗", replace: "狼" }]);
	assert.ok(r.ok, r.errors.join("；"));
	assert.equal(r.newText, "狗\n狼\n"); // 第二处改的是原文里的「狗」，不是刚替出来的那个
});

void test("renderEditDiff/editOutcomeSummary：预览带行号与 ± 两侧，回灌只给摘要不给全文", () => {
	const r = applyLiteralEdits("1\n2\n3\n", [{ find: "2", replace: "贰" }]);
	const diff = renderEditDiff(r.located);
	assert.ok(diff.includes("第2行") && diff.includes("-2") && diff.includes("+贰"));
	const sum = editOutcomeSummary("书/世界观.md", r.located);
	assert.ok(sum.includes("已应用 1 处改动") && sum.includes("第2行") && !sum.includes("贰"));
});

void test("updateMdSection：replace 换整节正文、append 只追加、标题定位先精确后包含", () => {
	const doc = "# 世界观\n\n前言。\n\n## 地理\n旧大陆。\n\n## 力量体系\n火。\n";
	const rep = updateMdSection(doc, "地理", "replace", "新大陆。");
	assert.ok(rep.ok, rep.error);
	assert.ok(rep.newText.includes("## 地理\n新大陆。") && rep.newText.includes("## 力量体系\n火。") && rep.newText.includes("前言。"));
	const app = updateMdSection(doc, "地理", "append", "补：北海。");
	assert.ok(app.ok && app.newText.includes("旧大陆。\n\n补：北海。"));
	const loose = updateMdSection(doc, "力量", "append", "水。");
	assert.ok(loose.ok && loose.heading === "力量体系" && loose.newText.includes("水。"));
});

void test("updateMdSection：merge_bullets 复用条目合并（既有正文一字不动）、无 H2/找不到小节回候选", () => {
	const doc = "## 规则\n- 已有A\n- 已有B\n\n## 其他\n正文\n";
	const merged = updateMdSection(doc, "规则", "merge_bullets", "- 新增C\n多余说明行");
	assert.ok(merged.ok, merged.error);
	assert.ok(merged.newText.includes("- 新增C") && merged.newText.includes("- 已有A") && merged.newText.includes("正文"));
	const nothing = updateMdSection(doc, "规则", "merge_bullets", "- 已有A");
	assert.ok(!nothing.ok && nothing.newText === doc);
	const noHead = updateMdSection("只有正文。\n", "规则", "append", "x");
	assert.ok(noHead.error?.includes("H2"));
	const miss = updateMdSection(doc, "不存在的小节名", "append", "x");
	assert.ok(miss.error?.includes("规则") && miss.error?.includes("其他"));
	assert.deepEqual(listH2Headings(doc), ["规则", "其他"]);
});

void test("appendMdDoc：既有内容原样后置追加、空文档按正文起底", () => {
	const a = appendMdDoc("# 标题\n正文。\n", "追加段。\n再一行。");
	assert.ok(a.ok && a.newText === "# 标题\n正文。\n\n追加段。\n再一行。\n");
	assert.ok(appendMdDoc("", "只有正文。").newText === "只有正文。\n");
	assert.ok(!appendMdDoc("x", "   ").ok);
});

void test("chatEditBlockReason：状态文档/使用说明/资源与备份区/非 Markdown 一律拒绝，普通 .md 放行", () => {
	assert.ok(chatEditBlockReason("我的工作/写书计划/书/故事状态.md"));
	assert.ok(chatEditBlockReason("书/story_state.json"));
	assert.ok(chatEditBlockReason("书/使用说明.md"));
	assert.ok(chatEditBlockReason("书/书稿/_resources/a.png"));
	assert.ok(chatEditBlockReason("书/_backup/改书名_2026/a.md"));
	assert.ok(chatEditBlockReason("SKILLS/_bak/旧技能.md"));
	assert.ok(chatEditBlockReason(".obsidian/plugins/x/main.js"));
	assert.equal(chatEditBlockReason("我的工作/写书计划/书/AI提示词/创作章节-write.md"), null);
	assert.equal(chatEditBlockReason("SKILLS/张力工具箱.md"), null);
});

void test("chatEditBackupDir：`操作_YYYYMMDD_HHMMSS` 口径（与改书名/改角色名一致）", () => {
	assert.equal(chatEditBackupDir("对话改稿", new Date(2026, 10, 30, 9, 5, 7)), "对话改稿_20261130_090507");
});

void test("updateMdSection 的 sectionPreview（确认弹窗只给这一节，不是整篇）：三种模式各自的内容", () => {
	const doc = "## 地理\n旧大陆。\n\n## 力量体系\n火。\n";
	assert.equal(updateMdSection(doc, "地理", "replace", "新大陆。").sectionPreview, "## 地理\n新大陆。");
	assert.equal(updateMdSection(doc, "地理", "append", "补：北海。").sectionPreview, "## 地理\n旧大陆。\n\n补：北海。");
	assert.equal(updateMdSection(doc, "地理", "merge_bullets", "- 新条目\n说明行").sectionPreview, "- 新条目");
});
