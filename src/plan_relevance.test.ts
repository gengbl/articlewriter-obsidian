import test from "node:test";
import assert from "node:assert/strict";

import { extractPlanSignals, filterPlanContextBlocks, scorePlanEntry, splitPlanEntries, type PlanSignals } from "./plan_relevance";
import type { PromptBlock } from "./prompt_files";

const block = (text: string, header = "【时间线】"): PromptBlock => ({ file: "", header, text, group: "" });

/** 造大块：前言＋N 个 H2 条目（每条 CJK 填充文 11×reps 字，reps=110 时 4 条整块 ≥4000 token 触发筛选） */
const bigBlock = (headings: string[], reps = 110): PromptBlock => {
	const filler = "灵慧值阵纹宿主系统契约".repeat(reps);
	const parts: string[] = ["# 时间线", "口径说明：条目按事件时间排列。"];
	for (const h of headings) parts.push(`## ${h}\n- 人物：孙铁柱\n- 详情：\n${filler}`);
	return block(parts.join("\n\n"));
};

void test("splitPlanEntries：H2 切条目、前言保留、H3 子事件随父条目", () => {
	const text = "# 时间线\n\n口径说明若干。\n\n## 事件甲\n正文甲\n### 子事件甲1\n子正文\n\n## 事件乙\n正文乙";
	const s = splitPlanEntries(text);
	assert.equal(s.preamble, "# 时间线\n\n口径说明若干。");
	assert.equal(s.entries.length, 2);
	assert.equal(s.entries[0].heading, "事件甲");
	assert.ok(s.entries[0].text.includes("子事件甲1")); // H3 随父条目不单独切
	assert.equal(s.entries[1].heading, "事件乙");
});

void test("splitPlanEntries：围栏代码块内的 ## 不当标题；无 H2＝整块前言", () => {
	const fenced = splitPlanEntries("## 事件甲\n```text\n## 伪标题\n```\n正文");
	assert.equal(fenced.entries.length, 1);
	assert.ok(fenced.entries[0].text.includes("## 伪标题"));
	const flat = splitPlanEntries("# 世界观\n\n一些设定内容");
	assert.deepEqual(flat.entries, []);
	assert.equal(flat.preamble, "# 世界观\n\n一些设定内容");
});

void test("extractPlanSignals：章号阿拉伯/中文/范围展开、逆序交换、去重", () => {
	assert.deepEqual(extractPlanSignals("看看第3章").chapters, [3]);
	assert.deepEqual(extractPlanSignals("第十二章").chapters, [12]);
	assert.deepEqual(extractPlanSignals("第1到3章").chapters, [1, 2, 3]);
	assert.deepEqual(extractPlanSignals("第5到2章").chapters, [2, 3, 4, 5]);
	assert.deepEqual(extractPlanSignals("第3章 和 第三章").chapters, [3]); // 中文/阿拉伯同章去重
});

void test("extractPlanSignals：《标题》、章标题整串、CJK 双字串、停用词与文档关键词掩掉", () => {
	const s = extractPlanSignals("评价《雨夜刺杀》和孙铁柱的线", ["雨夜刺杀"]);
	assert.ok(s.terms.includes("雨夜刺杀")); // 《标题》内容＋章标题整串
	assert.ok(s.terms.includes("孙铁")); // CJK 双字串
	assert.ok(!s.terms.includes("我们")); // 停用词
	assert.ok(extractPlanSignals("评价雨夜刺杀写得怎么样", ["雨夜刺杀"]).terms.includes("雨夜刺杀")); // 无书名号、靠章标题整串
	const masked = extractPlanSignals("时间线梳理一下");
	assert.ok(!masked.terms.includes("时间线")); // 提及文档名≠提及文档内容（DOC_KEYWORDS 掩掉）
	assert.ok(masked.terms.includes("梳理"));
});

void test("extractPlanSignals：手动 @ 引用 token 掩掉、不成信号", () => {
	const s = extractPlanSignals("看 @[[书/第三章 雨夜刺杀.md]] 怎么样", []);
	assert.deepEqual(s.chapters, []);
	assert.ok(!s.terms.includes("雨夜"));
});

void test("scorePlanEntry：章号命中标题 +4、词组命中标题 +3、命中正文 +1", () => {
	const signals: PlanSignals = { chapters: [3], terms: ["雨夜"] };
	assert.equal(scorePlanEntry({ heading: "第3章 雨夜刺杀", text: "正文提及雨夜" }, signals), 8);
	assert.equal(scorePlanEntry({ heading: "第5章 其他", text: "无相关" }, signals), 0);
});

void test("filterPlanContextBlocks：大块按消息相关性筛选、未命中条目折叠成目录、前言恒保留", () => {
	const b = bigBlock(["第1章 起点", "第2章 转折", "第3章 雨夜刺杀", "第4章 终局"]);
	const r = filterPlanContextBlocks([b], "说说第3章的雨夜刺杀", []);
	assert.equal(r.changed, true);
	const text = r.blocks[0].text;
	assert.ok(text.includes("## 第3章 雨夜刺杀")); // 命中条目保留
	assert.ok(!text.includes("## 第1章 起点")); // 未命中条目不注入全文
	assert.ok(text.includes("【条目目录】"));
	assert.ok(text.includes("- 第1章 起点")); // 折叠进目录（模型可指名要全文）
	assert.ok(text.includes("# 时间线")); // 前言保留
	assert.equal(r.blocks[0].header, b.header); // header 不变
});

void test("filterPlanContextBlocks：消息无信号＝全量原样注入、changed=false", () => {
	const b = bigBlock(["第1章 起点", "第2章 转折", "第3章 终局"]);
	const r = filterPlanContextBlocks([b], "继续", []);
	assert.equal(r.changed, false);
	assert.equal(r.blocks[0].text, b.text); // 原样（不重排）
});

void test("filterPlanContextBlocks：小块（低于阈值）与 H2 小节不足的块不筛选", () => {
	const small: PromptBlock = { file: "", header: "【书籍信息】", text: "# 书籍信息\n\n书名：测试", group: "" };
	const r1 = filterPlanContextBlocks([small], "第3章 雨夜刺杀", []);
	assert.equal(r1.changed, false);
	assert.equal(r1.blocks[0].text, small.text);
	const few = bigBlock(["第1章 起点", "第2章 转折"], 200); // ≥4000 字但只 2 个 H2（< PLAN_MIN_ENTRIES）
	const r2 = filterPlanContextBlocks([few], "第1章", []);
	assert.equal(r2.changed, false);
	assert.equal(r2.blocks[0].text, few.text);
});

void test("filterPlanContextBlocks：预算兜底＝超预算继续丢条目（同分先丢靠前），前言不丢", () => {
	const b = bigBlock(["第1章 起点", "第2章 孙铁柱", "第3章 转折", "第4章 终局"]);
	// 信号只命中第2章；预算极小＝命中条目也被预算丢弃，只剩前言＋目录
	const r = filterPlanContextBlocks([b], "说说孙铁柱", [], 10);
	const text = r.blocks[0].text;
	assert.ok(!text.includes("## 第2章 孙铁柱"));
	assert.ok(text.includes("【条目目录】"));
	assert.ok(text.includes("- 第2章 孙铁柱"));
	assert.ok(text.includes("# 时间线")); // 前言不参与丢弃
});

void test("filterPlanContextBlocks：预算充足时不额外丢条目（只做相关性筛选）", () => {
	const b = bigBlock(["第1章 起点", "第2章 转折", "第3章 雨夜刺杀"], 150); // 3 条 ×1650 字填充 ≥4000 阈值
	const r = filterPlanContextBlocks([b], "第3章 雨夜刺杀", [], 100000);
	const text = r.blocks[0].text;
	assert.ok(text.includes("## 第3章 雨夜刺杀")); // 命中条目保留
	assert.ok(text.includes("- 第1章 起点")); // 未命中条目只进目录（预算未触发额外丢弃）
	assert.equal(text.split("【条目目录】").length, 2); // 恰一个目录
});