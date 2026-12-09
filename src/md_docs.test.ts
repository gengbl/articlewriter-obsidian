// 《时间线.md》时间线区（书/卷/章三层通用，v0.3.3+ 合并大事件字段）纯函数测试：解析/序列化往返、旧纯时间点标题兼容、时间点＋事件名标题、字段别名、写回定位（增删改）、时间点改写保留事件名。
import test from "node:test";
import assert from "node:assert/strict";

import {
	applyCharacterMerge,
	CHARACTER_MERGE_ALL,
	CHARACTER_MERGE_EMPTY,
	deleteCharacterBlock,
	deleteRelationshipBlock,
	deleteTimelineBlock,
	docLocationLabel,
	docRelPath,
	formatCharacterBlock,
	formatTimelineBlock,
	formatTimelines,
	formatTlLinks,
	insertTimelineBlock,
	isTimelineDocName,
	mergeBulletsIntoSection,
	parseCharacters,
	parseRelationships,
	parseTimelineHeading,
	parseTimelines,
	parseTlLinks,
	rewriteTimelineEntryTime,
	rewriteTimelineEntryTimes,
	rewriteTimelineOffset,
	rewriteTimelineRelated,
	tlRelatedItems,
	shiftTimelinePointBy,
	sliceVolOutlineChapters,
	splitOutlineByStructure,
	stripLeadingChapterHeading,
	timelineGenFormatOk,
	timelineGenHasHierarchy,
	timelineGenIssues,
	timelineGenScan,
	timelineLaneOf,
	timelineTimeTextShort,
	updateRelationshipBlock,
	updateTimelineBlock,
	tlLinksEqual,
	upsertCharacterBlock,
	type CharacterMergeSource,
	type TimelineEntryInput,
} from "./md_docs";

type Tl = TimelineEntryInput;

const doc = `# 时间线

# 120 黑石城之围
- 人物：张三、李四
- 事件：甲起事

## 120-06
- 事件：经过一

### 120-06-15 旁支丙
- 影响：代价大
- 关联：黑石城之围、经过二
`;

void test("parseTimelines reads levels, title, fields and src location; H1 doc title ignored", () => {
	const es = parseTimelines(doc);
	assert.equal(es.length, 3);
	assert.equal(es[0].level, 1);
	assert.equal(es[0].title, "黑石城之围");
	assert.equal(es[0].time, 120);
	assert.deepEqual(es[0].chars, ["张三", "李四"]);
	assert.equal(es[0].desc, "甲起事"); // 旧 `- 事件：` 内容已并入详情
	assert.equal(es[0].srcHeading, "# 120 黑石城之围");
	assert.equal(es[0].srcOrdinal, 0);
	assert.equal(es[0].done, undefined); // 无 `- 完成：` 行＝字段缺省（往返稳定）
	assert.equal(es[1].title, undefined); // 旧纯时间点标题＝无名
	assert.equal(es[1].month, 6);
	assert.equal(es[1].day, undefined);
	assert.equal(es[2].level, 3);
	assert.equal(es[2].month, 6);
	assert.equal(es[2].day, 15);
	assert.equal(es[2].impact, "代价大");
	assert.deepEqual(es[2].related, ["黑石城之围", "经过二"]);
});

void test("parseTimelineHeading: bare point, point+title, legacy decimals, invalid first token", () => {
	assert.deepEqual(parseTimelineHeading("120"), { point: { time: 120 } });
	assert.deepEqual(parseTimelineHeading("-129-06-15"), { point: { time: -129, month: 6, day: 15 } });
	assert.deepEqual(parseTimelineHeading("120-06-15 黑市陷阱"), { point: { time: 120, month: 6, day: 15 }, title: "黑市陷阱" });
	assert.deepEqual(parseTimelineHeading("1.5 旧写法事件名"), { point: { time: 1.5 }, title: "旧写法事件名" });
	assert.equal(parseTimelineHeading("时间线"), null);
	assert.equal(parseTimelineHeading("概述 里混的数字"), null);
	assert.equal(parseTimelineHeading("120-13 月份越界"), null); // 首 token 非法月份＝整行非时间点标题
	assert.equal(parseTimelineHeading("120-06-32 日越界"), null);
});

void test("parseTimelines honours field aliases and folds free text into nearest field", () => {
	const es = parseTimelines("### -5-03 旧事件\n经过：第一行\n第二行自由文本\n后果：影响一\n影响续写\n- 发生章节：第三章\n- 裸列表项不算正文\n");
	assert.equal(es.length, 1);
	assert.equal(es[0].desc, "第一行\n第二行自由文本"); // 旧「经过」别名并入详情
	assert.equal(es[0].impact, "影响一\n影响续写");
});

void test("parseTimelines honours desc fence and ignores heading-like lines inside code fences", () => {
	const es = parseTimelines("## 10 围栏事件\n- 描述：\n```text\n# 这行不是标题\n围栏正文\n```\n- 事件：事件行\n");
	assert.equal(es.length, 1);
	assert.equal(es[0].desc, "# 这行不是标题\n围栏正文\n事件行"); // 旧 `- 事件：` 与描述围栏同归详情
});

void test("parseTimelines disambiguates identical heading lines via srcOrdinal", () => {
	const es = parseTimelines("## 90 同名\n- 事件：一\n## 90 同名\n- 事件：二\n");
	assert.equal(es.length, 2);
	assert.equal(es[0].srcOrdinal, 0);
	assert.equal(es[1].srcOrdinal, 1);
});

void test("parseTimelines reads done field (aliases and values); empty value counts as checked", () => {
	const es = parseTimelines("# 8 甲\n- 完成：是\n## 9 乙\n- 状态：否\n### 10 丙\n- 完成：\n#### 11 丁\n- 完成状态：已完成\n");
	assert.deepEqual(es.map((x) => x.done), [true, undefined, true, true]); // 「否」＝显式未完成，字段仍缺省（往返稳定）
});

void test("formatTimelineBlock round-trips through parseTimelines (title, fields, level clamp)", () => {
	const e: Tl = { level: 7, time: 100, month: 3, title: " 往返事件 ", chars: ["张三", "李四"], done: true, desc: "起头\n续写", impact: "影响一二", related: ["黑石城之围", "旁支丙"] };
	const back = parseTimelines(formatTimelineBlock(e));
	assert.equal(back.length, 1);
	assert.equal(back[0].level, 6); // 序列化钳制到 ######
	assert.equal(back[0].time, 100);
	assert.equal(back[0].month, 3);
	assert.equal(back[0].title, "往返事件");
	assert.deepEqual(back[0].chars, ["张三", "李四"]);
	assert.equal(back[0].done, true);
	assert.equal(back[0].desc, "起头\n续写");
	assert.equal(back[0].impact, "影响一二");
	assert.deepEqual(back[0].related, ["黑石城之围", "旁支丙"]);
});

void test("旧 `- 事件：`／`- 描述：` 解析时并入详情，写回只出 `- 详情：`", () => {
	const old = "# 时间线\n\n## 120 甲\n- 人物：A\n- 事件：旧简述\n- 描述：旧详细\n- 影响：代价\n";
	const es = parseTimelines(old);
	assert.equal(es.length, 1);
	assert.equal(es[0].desc, "旧简述\n旧详细"); // 两个旧字段按文档顺序合并
	assert.ok(!("event" in es[0]), "解析结果不再有独立 event 字段");
	const upd = updateTimelineBlock(old, "## 120 甲", 0, { level: 2, time: 120, chars: ["A"], desc: es[0].desc, impact: "代价" });
	assert.ok(upd);
	assert.ok(upd.includes("- 详情："));
	assert.ok(!upd.includes("- 事件："), "写回不再落盘事件字段");
	assert.ok(!upd.includes("- 描述："));
	assert.equal(parseTimelines(upd)[0].desc, "旧简述\n旧详细"); // 往返内容不丢
});

void test("formatTimelineBlock keeps old no-title heading and omits undone done-line (round-trip stable)", () => {
	const plain = formatTimelineBlock({ level: 2, time: 77, chars: [], done: false, desc: "详情内容" });
	assert.ok(plain.startsWith("## 77\n"));
	assert.ok(!plain.includes("- 完成：")); // 未完成不写行（往返稳定）
	assert.ok(plain.includes("- 详情：")); // 唯一正文内容字段
	assert.ok(!plain.includes("- 事件："));
	const back = parseTimelines(plain);
	assert.equal(back[0].title, undefined);
	assert.equal(back[0].done, undefined);
});

void test("formatTimelines keeps doc title `# 时间线` and all entries parse back", () => {
	const text = formatTimelines([{ level: 1, time: 1, chars: [], desc: "一" }, { level: 2, time: 2, title: "二", chars: [], desc: "" }]);
	assert.ok(text.startsWith("# 时间线\n"));
	const es = parseTimelines(text);
	assert.equal(es.length, 2);
	assert.equal(es[1].title, "二");
});

void test("rewriteTimelineEntryTime replaces point and keeps event name; null on stale snapshot", () => {
	const upd = rewriteTimelineEntryTime(doc, "## 120-06", 0, { time: 120, month: 6 }, { time: 130, month: 7, day: 3 });
	assert.ok(upd);
	assert.ok(upd.includes("## 130-07-03")); // 旧纯时间点标题：只换时间点

	const named = rewriteTimelineEntryTime(doc, "# 120 黑石城之围", 0, { time: 120 }, { time: 121 });
	assert.ok(named);
	assert.ok(named.includes("# 121 黑石城之围")); // 事件名保留

	assert.equal(rewriteTimelineEntryTime(doc, "# 120 黑石城之围", 0, { time: 999 }, { time: 121 }), null); // 快照过期
	assert.equal(rewriteTimelineEntryTime(doc, "# 不存在", 0, { time: 120 }, { time: 121 }), null);
});

void test("shiftTimelinePointBy：按父事件精度单位平移、子事件保持自身精度（含月末夹取）", () => {
	// 天单位：日精度→精确日期（跨月/跨年自动进位），月精度→落到目标月，年精度→只动年份
	assert.deepEqual(shiftTimelinePointBy({ time: 120, month: 1, day: 31 }, "day", 1), { time: 120, month: 2, day: 1 });
	assert.deepEqual(shiftTimelinePointBy({ time: 120, month: 12, day: 31 }, "day", 1), { time: 121, month: 1, day: 1 });
	assert.deepEqual(shiftTimelinePointBy({ time: 120, month: 6 }, "day", 40), { time: 120, month: 7 }); // 月精度不补日
	assert.deepEqual(shiftTimelinePointBy({ time: 120 }, "day", 400), { time: 121 }); // 年精度只取结果年份
	// 月单位：整月算术（负年份分解正确），月末夹到目标月最后一天
	assert.deepEqual(shiftTimelinePointBy({ time: 120, month: 12 }, "month", 1), { time: 121, month: 1 });
	assert.deepEqual(shiftTimelinePointBy({ time: -1, month: 1 }, "month", -1), { time: -2, month: 12 });
	assert.deepEqual(shiftTimelinePointBy({ time: 121, month: 1, day: 31 }, "month", 1), { time: 121, month: 2, day: 28 });
	assert.deepEqual(shiftTimelinePointBy({ time: 120, month: 3, day: 31 }, "month", -1), { time: 120, month: 2, day: 29 }); // 闰年 2 月 29
	assert.deepEqual(shiftTimelinePointBy({ time: 120 }, "month", 13), { time: 121 }); // 年精度只取年份
	// 年单位：整年加减，闰日夹到平年 2 月 28
	assert.deepEqual(shiftTimelinePointBy({ time: 120, month: 2, day: 29 }, "year", 1), { time: 121, month: 2, day: 28 });
	assert.deepEqual(shiftTimelinePointBy({ time: 120, month: 6 }, "year", 2), { time: 122, month: 6 });
	assert.deepEqual(shiftTimelinePointBy({ time: 120 }, "year", 3), { time: 123 });
	// steps=0 原样返回（含精度字段）
	assert.deepEqual(shiftTimelinePointBy({ time: 120, month: 6, day: 15 }, "year", 0), { time: 120, month: 6, day: 15 });
});

void test("rewriteTimelineEntryTimes：一次批量改写多条（含同名重复标题按出现序号消歧），任一失败整批放弃", () => {
	const dup = `# 时间线\n\n## 120-06\n- 事件：一\n\n## 120-06\n- 事件：二\n`;
	// 两条同名标题：序号 0/1 分别定位到第一/第二条；批量改写不会因先改一条而让另一条的序号漂移
	const both = rewriteTimelineEntryTimes(dup, [
		{ srcHeading: "## 120-06", srcOrdinal: 1, expectOld: { time: 120, month: 6 }, newPoint: { time: 121, month: 7 } },
		{ srcHeading: "## 120-06", srcOrdinal: 0, expectOld: { time: 120, month: 6 }, newPoint: { time: 122, month: 8 } },
	]);
	assert.ok(both);
	const es = parseTimelines(both);
	assert.deepEqual(es.map((x) => [x.time, x.month]), [[122, 8], [121, 7]], "按原序号各自改到正确位置");
	assert.deepEqual(es.map((x) => x.desc), ["一", "二"], "正文不动（旧 - 事件：已并入详情）");
	// 父子同步：父＋两个子事件一起平移
	const tree = rewriteTimelineEntryTimes(doc, [
		{ srcHeading: "# 120 黑石城之围", srcOrdinal: 0, expectOld: { time: 120 }, newPoint: { time: 121 } },
		{ srcHeading: "## 120-06", srcOrdinal: 0, expectOld: { time: 120, month: 6 }, newPoint: { time: 121, month: 6 } },
		{ srcHeading: "### 120-06-15 旁支丙", srcOrdinal: 0, expectOld: { time: 120, month: 6, day: 15 }, newPoint: { time: 121, month: 6, day: 15 } },
	]);
	assert.ok(tree);
	assert.ok(tree.includes("# 121 黑石城之围") && tree.includes("## 121-06\n") && tree.includes("### 121-06-15 旁支丙"));
	// 任一条定位失败/旧值不符/重复目标 → 整批 null（不做部分写回）
	assert.equal(rewriteTimelineEntryTimes(doc, [
		{ srcHeading: "## 120-06", srcOrdinal: 0, expectOld: { time: 120, month: 6 }, newPoint: { time: 121, month: 6 } },
		{ srcHeading: "## 不存在", srcOrdinal: 0, expectOld: { time: 120 }, newPoint: { time: 121 } },
	]), null);
	assert.equal(rewriteTimelineEntryTimes(doc, [
		{ srcHeading: "## 120-06", srcOrdinal: 0, expectOld: { time: 999 }, newPoint: { time: 121, month: 6 } },
	]), null);
	assert.equal(rewriteTimelineEntryTimes(doc, [
		{ srcHeading: "## 120-06", srcOrdinal: 0, expectOld: { time: 120, month: 6 }, newPoint: { time: 121, month: 6 } },
		{ srcHeading: "## 120-06", srcOrdinal: 0, expectOld: { time: 120, month: 6 }, newPoint: { time: 122, month: 6 } },
	]), null);
	assert.equal(rewriteTimelineEntryTimes(doc, []), doc, "空批次＝原样返回");
});

void test("updateTimelineBlock replaces own block keeping children; null on miss", () => {
	const upd = updateTimelineBlock(doc, "## 120-06", 0, { level: 2, time: 121, month: 1, title: "新名", chars: [], desc: "新详情" });
	assert.ok(upd);
	const es = parseTimelines(upd);
	assert.deepEqual(es.map((x) => x.level), [1, 2, 3]);
	assert.equal(es[1].title, "新名");
	assert.ok(upd.includes("### 120-06-15 旁支丙")); // 子块保留

	assert.equal(updateTimelineBlock(doc, "## 不存在", 0, { level: 2, time: 1, chars: [], desc: "" }), null);
});

void test("insertTimelineBlock anchors after full subtree (child/sibling) or appends; null on bad anchor", () => {
	const child = insertTimelineBlock(doc, { level: 2, time: 119, title: "新子事件", chars: [], desc: "x" }, "# 120 黑石城之围", 0);
	assert.ok(child);
	const es = parseTimelines(child);
	assert.deepEqual(es.map((x) => x.level), [1, 2, 3, 2]); // 挂在一级块子树末尾（原 ##/### 之后）

	const tail = insertTimelineBlock(doc, { level: 2, time: 200, title: "末尾事件", chars: [], desc: "" }, null, 0);
	assert.ok(tail);
	const es2 = parseTimelines(tail);
	assert.equal(es2.length, 4);
	assert.equal(es2[3].title, "末尾事件");

	const fromEmpty = insertTimelineBlock("", { level: 2, time: 5, chars: [], desc: "" }, null, 0);
	assert.ok(fromEmpty);
	assert.ok(fromEmpty.startsWith("## 5\n"));

	assert.equal(insertTimelineBlock(doc, { level: 2, time: 1, chars: [], desc: "" }, "## 不存在", 0), null);
});

void test("deleteTimelineBlock removes subtree or own block only; null on miss", () => {
	const whole = deleteTimelineBlock(doc, "## 120-06", 0, 2, true);
	assert.ok(whole);
	assert.ok(!whole.includes("### 120-06-15 旁支丙")); // 后代同删
	assert.deepEqual(parseTimelines(whole).map((x) => x.title), ["黑石城之围"]);

	const root = deleteTimelineBlock(doc, "# 120 黑石城之围", 0, 1, true); // 根＝全部（其余都是后代）
	assert.ok(root);
	assert.equal(parseTimelines(root).length, 0);

	const self = deleteTimelineBlock(doc, "## 120-06", 0, 2, false);
	assert.ok(self);
	assert.ok(!self.includes("\n## 120-06\n")); // 整行判定：### 120-06-15 含同名子串
	assert.deepEqual(parseTimelines(self).map((x) => x.level), [1, 3]);

	assert.equal(deleteTimelineBlock(doc, "## 不存在", 0, 2, true), null);
});

void test("write-back results keep single blank line between blocks and trailing newline", () => {
	for (const res of [
		updateTimelineBlock(doc, "## 120-06", 0, { level: 2, time: 120, month: 6, chars: [], desc: "" }),
		deleteTimelineBlock(doc, "## 120-06", 0, 2, false),
		insertTimelineBlock(doc, { level: 2, time: 120, month: 7, chars: [], desc: "" }, "# 120 黑石城之围", 0),
	]) {
		assert.ok(res);
		assert.ok(!res.includes("\n\n\n"));
		assert.ok(res.endsWith("\n"));
	}
});

void test("mergeBulletsIntoSection: 用户改写过的 bullet（同键不同文）＝不再补；缺项插到段尾（下一 ## 节前）；同键重复行只删逐字默认行", () => {
	const bullets = ["- 事件数量与覆盖：缺省10到20个。", "- 时间点须与因果一致。"];
	const head = "## 内容硬要求";
	const base = `# 技能\n${head}\n- 事件数量与覆盖：用户改成30到40个。\n- 时间点须与因果一致。\n## 完整示例\nx\n`;
	assert.equal(mergeBulletsIntoSection(base, head, bullets), null, "全部 bullet 有同键行（含改写行）＝无改动返回 null（修「每次启动重复追加」）");
	const missing = `# 技能\n${head}\n- 事件数量与覆盖：用户改成30到40个。\n## 完整示例\nx\n`;
	const added = mergeBulletsIntoSection(missing, head, bullets);
	assert.ok(added !== null && added.includes("- 时间点须与因果一致。") && added.indexOf("- 时间点须与因果一致。") < added.indexOf("## 完整示例"), "缺项插到小节段尾（下一 ## 节之前）");
	const dup = `# 技能\n${head}\n- 事件数量与覆盖：用户改成30到40个。\n- 事件数量与覆盖：缺省10到20个。\n## 完整示例\nx\n`;
	const cleaned = mergeBulletsIntoSection(dup, head, bullets);
	assert.ok(cleaned !== null && !cleaned.includes("- 事件数量与覆盖：缺省10到20个。") && cleaned.includes("- 事件数量与覆盖：用户改成30到40个。"), "同键多行＝删逐字等于默认 bullet 的那行、保留用户行");
});

void test("timelineTimeTextShort（v0.4.24+ 事件缩略图窄容器）：有日＝MM-DD、只月＝MM月、只年＝年份原样", () => {
	assert.equal(timelineTimeTextShort({ time: 2139, month: 3, day: 12 }), "03-12");
	assert.equal(timelineTimeTextShort({ time: 2139, month: 11 }), "11月");
	assert.equal(timelineTimeTextShort({ time: -129 }), "-129");
	assert.equal(timelineTimeTextShort({ time: 2139, day: 5 }), "01-05"); // 有日缺月＝按 1 月补
});

void test("timelineGenHasHierarchy: 平铺（只有 #/##）＝false；围栏外 ### 子事件＝true；围栏内 ### 不算", () => {
	assert.equal(timelineGenHasHierarchy("# 时间线\n## 120 甲\n- 详情：x\n## 121 乙\n- 详情：y\n"), false);
	assert.equal(timelineGenHasHierarchy("# 时间线\n## 120 甲\n- 详情：x\n### 120-03 甲一\n- 详情：y\n"), true);
	assert.equal(timelineGenHasHierarchy("# 时间线\n## 120 甲\n```text\n### 120-03 围栏里的不算\n```\n"), false);
});

void test("v0.4.18+ timelineGenScan: 四类标题分别计数（## 大事件／### 合格子事件／###无空格／围栏内），注释与围栏边界都算对", () => {
	const flat = "# 时间线\n## 120 甲\n- 详情：x\n## 121 乙\n- 详情：y\n";
	assert.deepEqual(timelineGenScan(flat), { heads: 2, subheads: 0, looseSubheads: 0, fencedSubheads: 0 });
	assert.deepEqual(timelineGenScan("# 时间线\n## 120 甲\n### 120-03 甲一\n###120-04 甲二\n```\n### 120-05 甲三\n```\n### 120-06 甲四\n"), { heads: 3, subheads: 2, looseSubheads: 1, fencedSubheads: 1 }); // 围栏外的三个「时间点」标题都计 heads（含 ###＝面板也认的事件块）
	// 「##120 甲」这类无空格大事件：面板解析器也不认＝不计 heads（生成侧不能比面板松）
	assert.equal(timelineGenScan("# 时间线\n##120 甲\n").heads, 0);
	// 注释掉的子事件不算数（stripComments 先剥）
	assert.deepEqual(timelineGenScan("# 时间线\n## 120 甲\n<!-- ### 120-03 注释 -->\n"), { heads: 1, subheads: 0, looseSubheads: 0, fencedSubheads: 0 });
	// 3 级以上标题同时计 heads（与旧 timelineGenFormatOk 口径一致＝只有一串 ### 时间点子事件也算有格式）
	assert.equal(timelineGenFormatOk("# 时间线\n### 120-03 甲一\n"), true);
});

void test("v0.4.18+ timelineGenIssues: 三类问题分流（format／hierarchy／fence），一次判齐供 main.ts 合并成一轮重生成", () => {
	const flat = "# 时间线\n## 120 甲\n- 详情：x\n";
	assert.deepEqual(timelineGenIssues(flat, false), []); // 不要求拆分＝平铺合法
	assert.deepEqual(timelineGenIssues(flat, true), ["hierarchy"]);
	assert.deepEqual(timelineGenIssues("# 时间线\n## 120 甲\n```\n### 120-03 甲一\n```\n", true), ["fence"]); // 拆了但写进代码块＝面板读不到
	assert.deepEqual(timelineGenIssues("# 时间线\n## 120 甲\n###120-03 甲一\n", true), ["hierarchy"]); // 「#」后没空格＝同样读不到，走层级注记（内含该提示）
	assert.deepEqual(timelineGenIssues("1. 120 甲\n2. 121 乙\n", true), ["format", "hierarchy"]); // 编号清单＝无标题块，两个问题一次报出
	assert.deepEqual(timelineGenIssues("", true), []); // 空输出交由上游空结果重试处理
});

void test("timelineGenFormatOk: point headings pass; non-point bodies and fenced headings fail", () => {
	assert.equal(timelineGenFormatOk(doc), true);
	assert.equal(timelineGenFormatOk("# 时间线\n概述说明\n## 无时间点标题\n"), false);
	assert.equal(timelineGenFormatOk("# 时间线\n```text\n## 120 围栏里的不算\n```\n"), false);
	assert.equal(timelineGenFormatOk("## 120-06-15 黑市陷阱\n- 事件：甲\n"), true);
	assert.equal(timelineGenFormatOk(""), false);
});

// v0.4.3+：编写文章阶段「前后 N 章大纲节选」切片——前言恒保留、窗口外章块丢弃、标记行原样保留
void test("sliceVolOutlineChapters：按章号窗口取块，前言恒保留，章标记行与围栏内容逐字保留", () => {
	const outline = [
		"# 第一卷 风起 卷大纲",
		"",
		"## 卷设计",
		"本卷从低谷走向反击，止于初次正面交锋。",
		"",
		"## 第1章 开局",
		"主角失业。",
		"",
		"## 第2章 相遇",
		"雨夜相遇。",
		"",
		"## 第3章 交锋",
		"```text",
		"第9章 围栏里的不算标记",
		"```",
		"",
		"## 第4章 低潮",
		"计划失败。",
	].join("\n");
	assert.equal(
		sliceVolOutlineChapters(outline, 2, 3),
		[
			"# 第一卷 风起 卷大纲",
			"",
			"## 卷设计",
			"本卷从低谷走向反击，止于初次正面交锋。",
			"",
			"## 第2章 相遇",
			"雨夜相遇。",
			"",
			"## 第3章 交锋",
			"```text",
			"第9章 围栏里的不算标记",
			"```",
		].join("\n"),
		"窗口 [2,3]：保留前言与第 2/3 章块，第 1/4 章丢弃，围栏内「第9章」不被当作标记",
	);
	assert.equal(sliceVolOutlineChapters(outline, 1, 4), outline.trim(), "窗口覆盖全书 → 与原文等价（调用方据此回退整份）");
	assert.equal(sliceVolOutlineChapters(outline, 9, 12), "# 第一卷 风起 卷大纲\n\n## 卷设计\n本卷从低谷走向反击，止于初次正面交锋。", "窗口无章块 → 只剩前言");
	assert.equal(sliceVolOutlineChapters("## 第1章 甲\n内容\n", 2, 3), "", "无前言且窗口无章块 → 空串");
});

void test("多时间线命名口径（v0.4.7+）：时间线开头文档识别与泳道名解析", () => {
	assert.equal(isTimelineDocName("时间线.md"), true, "默认时间线");
	assert.equal(isTimelineDocName("时间线-战斗线.md"), true, "扩展时间线");
	assert.equal(isTimelineDocName("时间线-.md"), false, "「时间线-」后无名字不算");
	assert.equal(isTimelineDocName("章节时间线.md"), false, "非「时间线」开头不算");
	assert.equal(isTimelineDocName("时间线.md.bak"), false, "非 .md 不算");
	assert.equal(timelineLaneOf("时间线.md"), "默认");
	assert.equal(timelineLaneOf("时间线-战斗线.md"), "战斗线");
	assert.equal(timelineLaneOf("01-初见-时间线.md", ["01-初见"]), "默认", "章节目录旧命名剥前缀后为默认泳道");
	assert.equal(timelineLaneOf("01-初见-时间线-感情线.md", ["01-初见"]), "感情线", "旧命名带泳道名");
	assert.equal(timelineLaneOf("风起-时间线-支线.md", ["风起"]), "支线", "卷目录旧前缀");
	assert.equal(timelineLaneOf("时间线-卷首-序.md"), "卷首-序", "名字里仍可含连字符（只剥第一段前缀）");
});

void test("时间线字段收敛到详情（v0.4.11+）：旧 事件／描述 兼容解析、写回统一出 `- 详情：`", () => {
	const legacy = ["## 120 黑市陷阱", "- 人物：张三", "- 事件：潜入黑市", "- 描述：", "```text", "旧式描述正文", "```"].join("\n");
	const [e] = parseTimelines(legacy);
	assert.equal(e.desc, "潜入黑市\n旧式描述正文", "旧 `- 事件：` 与 `- 描述：` 都并入详情");
	const out = formatTimelineBlock(e);
	assert.ok(out.includes("- 详情："), "写回统一输出 `- 详情：`");
	assert.ok(!out.includes("- 描述：") && !out.includes("- 事件："), "不再输出两个旧字段名");
	const back = parseTimelines(out);
	assert.equal(back[0].desc, "潜入黑市\n旧式描述正文", "新格式解析往返一致");
	const e2 = parseTimelines("## 121 甲\n- 事件：旧事件内容\n- 详情：详情走详情字段\n");
	assert.equal(e2[0].desc, "旧事件内容\n详情走详情字段", "旧「事件」与「详情」同归详情字段（按出现顺序合并）");
});

void test("updateRelationshipBlock/deleteRelationshipBlock：双击连线编辑/右键删除只改目标块（含旧值校验）", () => {
	const doc = [
		"# 人物关系",
		"",
		"## 林川 - 苏晚",
		"- 类型：师徒",
		"- 状态：进行中",
		"- 描述：",
		"```text",
		"初见",
		"```",
		"",
		"## 甲 - 乙",
		"- 类型：朋友",
		"",
	].join("\n");
	const old = { a: "林川", b: "苏晚", type: "师徒", status: "进行中", desc: "初见" };
	const upd = updateRelationshipBlock(doc, old, { ...old, type: "恋人", status: "已结束", desc: "后来" });
	assert.ok(upd);
	const es = parseRelationships(upd);
	assert.equal(es.length, 2, "另一条关系块保留");
	assert.deepEqual([es[0].a, es[0].b, es[0].type, es[0].status, es[0].desc], ["林川", "苏晚", "恋人", "已结束", "后来"]);
	assert.equal(es[1].type, "朋友");
	assert.equal(updateRelationshipBlock(doc, { ...old, a: "不存在" }, old), null, "定位失败返回 null（防快照过期误写）");

	const del = deleteRelationshipBlock(doc, old);
	assert.ok(del);
	const left = parseRelationships(del);
	assert.equal(left.length, 1);
	assert.deepEqual([left[0].a, left[0].b], ["甲", "乙"]);
	assert.equal(deleteRelationshipBlock(doc, { ...old, b: "不存在" }), null);
});

// ---------- v0.4.9+ 「级别／所在文档」文案（场景／时间线／人物关系三个面板的弹窗与行上出处标签共用口径） ----------

void test("docRelPath：剥掉书目录前缀＝从书籍目录起算的位置（不带《工作目录/<书名>/》）", () => {
	const dir = "我的工作/写书计划/曜尽溟回";
	assert.equal(docRelPath(`${dir}/案头资料/时间线.md`, dir), "案头资料/时间线.md");
	assert.equal(docRelPath(`${dir}/书稿/风起-时间线.md`, dir), "书稿/风起-时间线.md");
	assert.equal(docRelPath(`${dir}/案头资料/人物.md`, dir), "案头资料/人物.md", "任何文档同一口径");
});

void test("docRelPath：bookDir 空／路径不在该书目录下＝原样返回（不把异常路径吞成相对）", () => {
	const pth = "我的工作/写书计划/曜尽溟回/案头资料/时间线.md";
	assert.equal(docRelPath(pth, ""), pth, "无书目录＝原样");
	assert.equal(docRelPath(pth, "我的工作/写书计划/别的书"), pth, "书目录对不上＝原样");
	assert.equal(docRelPath(pth, pth), pth, "路径恰等于书目录＝原样（不是其子路径）");
});

void test("docLocationLabel：层级词 · 书内路径（默认书级／卷级／章级＋文件名都在文案里）", () => {
	const dir = "我的工作/写书计划/曜尽溟回";
	assert.equal(docLocationLabel("book", `${dir}/案头资料/时间线.md`, dir), "书级 · 案头资料/时间线.md");
	assert.equal(docLocationLabel("volume", `${dir}/书稿/第一卷 风起/文档/时间线-战斗线.md`, dir), "卷级 · 书稿/第一卷 风起/文档/时间线-战斗线.md");
	assert.equal(docLocationLabel("chapter", `${dir}/书稿/01-初见/01-初见-时间线.md`, dir), "章级 · 书稿/01-初见/01-初见-时间线.md");
});

void test("docLocationLabel：面板自带层级词（人物关系面板＝书籍级）＝同一拼法、换词不换口径", () => {
	const dir = "我的工作/写书计划/曜尽溟回";
	const words = { book: "书籍级", volume: "卷级", chapter: "章级" };
	assert.equal(docLocationLabel("book", `${dir}/案头资料/人物.md`, dir, words), "书籍级 · 案头资料/人物.md");
	assert.equal(docLocationLabel("volume", `${dir}/书稿/第一卷 风起/人物.md`, dir, words), "卷级 · 书稿/第一卷 风起/人物.md");
});

// ---------- 人物块级手术＋合并（v0.4.11+「合并人物信息」）----------

const CHAR_DOC = [
	"# 曜尽溟回 人物",
	"",
	"<!-- 示例：## 角色名 / - 身份： -->",
	"",
	"## 沈砚",
	"- 身份：青云宗外门弟子",
	"- 能力：剑诀、轻身术",
	"",
	"---",
	"",
	"## 柳青娘",
	"- 身份：黑市牙婆",
	"",
].join("\n");

void test("deleteCharacterBlock：只删目标块（连带分隔线），其余块与模板注释原样保留", () => {
	const out = deleteCharacterBlock(CHAR_DOC, "沈砚");
	assert.ok(out, "目标块存在＝应删掉");
	assert.ok(!out.includes("## 沈砚"), "目标块已消失");
	assert.ok(!out.includes("- 身份：青云宗外门弟子"), "其字段行随块一起删");
	assert.ok(out.includes("<!-- 示例"), "HTML 注释模板不受影响");
	assert.ok(out.includes("## 柳青娘"), "邻块原样保留");
	assert.ok(!out.includes("---"), "块尾 `---` 分隔线一并吃掉、不留孤立分隔线");
	const chars = parseCharacters(out, 0);
	assert.deepEqual(Object.keys(chars), ["柳青娘"], "删后解析只剩邻块");
});

void test("deleteCharacterBlock：注释里的同名示例不误命中；找不到＝null（调用方不写盘）", () => {
	assert.equal(deleteCharacterBlock("# 书 人物\n\n<!-- ## 沈砚 -->\n", "沈砚"), null);
	assert.equal(deleteCharacterBlock(CHAR_DOC, "不存在的人"), null);
});

void test("upsertCharacterBlock：已有同名块＝原位替换（顺序不乱）；没有＝追加末尾并补分隔线", () => {
	const replaced = upsertCharacterBlock(CHAR_DOC, { name: "沈砚", chapter: 0, identity: "青云宗内门弟子", abilities: ["剑诀"] });
	assert.ok(replaced.indexOf("## 沈砚") < replaced.indexOf("## 柳青娘"), "沈砚仍在柳青娘之前＝原位替换");
	assert.ok(replaced.includes("- 身份：青云宗内门弟子"), "新值写入");
	assert.ok(!replaced.includes("- 能力：剑诀、轻身术"), "旧字段行被整块换掉");
	assert.ok(replaced.includes("- 能力：剑诀\n\n---\n\n## 柳青娘"), "块间 `---` 分隔行留在原地＝排版不乱");
	assert.deepEqual(Object.keys(parseCharacters(replaced, 0)), ["沈砚", "柳青娘"], "替换后两块都照旧可解析");
	assert.equal(parseCharacters(replaced, 0)["沈砚"].identity, "青云宗内门弟子", "往返可解析");
	const appended = upsertCharacterBlock(CHAR_DOC, { name: "新来的", chapter: 0, notes: "客卿", abilities: [] });
	assert.ok(appended.includes("## 新来的") && appended.indexOf("## 新来的") > appended.indexOf("## 柳青娘"), "追加在末尾");
	assert.ok(appended.split("---").length === CHAR_DOC.split("---").length + 1, "追加时补一条 `---` 分隔行");
	assert.equal(parseCharacters(appended, 0)["新来的"].notes, "客卿", "新块可解析");
});

void test("upsertCharacterBlock：只有注释的空文档＝直接落块、不加分隔线（往返一致）", () => {
	const base = "# 书 人物\n\n<!-- 示例写法：## 角色名\n- 身份：xxx\n-->\n";
	const out = upsertCharacterBlock(base, { name: "阿箬", chapter: 0, abilities: [], gender: "女" });
	assert.ok(!out.includes("---"), "文档里还没有角色块＝不加分隔线");
	const back = parseCharacters(out, 0);
	assert.deepEqual(Object.keys(back), ["阿箬"], "注释示例不算条目、新块算条目");
	assert.equal(formatCharacterBlock(back["阿箬"]), "## 阿箬\n- 性别：女", "序列化往返一致");
});

void test("applyCharacterMerge：逐字段取指定登记／全部保留（去重）／留空；能力取并集", () => {
	const mk = (identity: string, abilities: string[], notes: string) => ({
		path: `p${identity}`,
		label: identity,
		char: { name: "沈砚", chapter: 0, identity, abilities, notes },
	});
	const sources: CharacterMergeSource[] = [
		mk("青云宗外门弟子", ["剑诀"], "话少"),
		mk("青云宗内门弟子", ["剑诀", "轻身术"], "话少"),
	];
	const picked = applyCharacterMerge("沈砚", sources, { identity: 1, notes: CHARACTER_MERGE_EMPTY, abilities: 0 });
	assert.equal(picked.identity, "青云宗内门弟子", "取第 2 份登记的字段");
	assert.equal(picked.notes, undefined, "留空＝字段不写（formatCharacterBlock 会跳过）");
	assert.deepEqual(picked.abilities, ["剑诀"], "能力取指定那份");
	const all = applyCharacterMerge("沈砚", sources, { identity: CHARACTER_MERGE_ALL, notes: CHARACTER_MERGE_ALL, abilities: CHARACTER_MERGE_ALL });
	assert.equal(all.identity, "青云宗外门弟子；青云宗内门弟子", "文本按「；」拼接");
	assert.equal(all.notes, "话少", "两份相同值只留一次");
	assert.deepEqual(all.abilities, ["剑诀", "轻身术"], "能力并集去重");
	const stale = applyCharacterMerge("沈砚", sources, { identity: 9 });
	assert.equal(stale.identity, undefined, "序号越界（快照过期）＝按留空处理、不抛错");
});

// ---------- 正文开头章节号/章节名剥离（保存章节正文时调用，v0.4.15+）----------

void test("stripLeadingChapterHeading：剥正文开头的章节号行（含 Markdown 标题与中文数字）", () => {
	assert.equal(stripLeadingChapterHeading("第12章 北城雾起\n\n夜色压下来。", "北城雾起"), "夜色压下来。");
	assert.equal(stripLeadingChapterHeading("## 第12章 北城雾起\n夜色压下来。", "北城雾起"), "夜色压下来。");
	assert.equal(stripLeadingChapterHeading("第十二章：北城雾起\n\n夜色压下来。", "北城雾起"), "夜色压下来。");
	assert.equal(stripLeadingChapterHeading("第12章\n\n夜色压下来。"), "夜色压下来。");
});

void test("stripLeadingChapterHeading：剥与本章章名同名的首行与「标题：」标注行", () => {
	assert.equal(stripLeadingChapterHeading("北城雾起\n\n夜色压下来。", "北城雾起"), "夜色压下来。");
	assert.equal(stripLeadingChapterHeading("# 北城雾起\n\n夜色压下来。", "北城雾起"), "夜色压下来。");
	assert.equal(stripLeadingChapterHeading("《北城雾起》\n\n夜色压下来。", "北城 雾起"), "夜色压下来。");
	assert.equal(stripLeadingChapterHeading("标题：北城雾起\n\n夜色压下来。"), "夜色压下来。", "未传章名也剥显式「标题：」标注行");
	assert.equal(stripLeadingChapterHeading("第12章 北城雾起\n北城雾起\n\n夜色压下来。", "北城雾起"), "夜色压下来。", "章节号行＋章名回声行连续剥离");
});

void test("stripLeadingChapterHeading：不碰正文（首段不是标题回声、正文中间的章节号引用保留）", () => {
	assert.equal(stripLeadingChapterHeading("北城雾起\n\n夜色压下来。"), "北城雾起\n\n夜色压下来。", "未传章名时不剥无名首行");
	assert.equal(stripLeadingChapterHeading("北城雾起了吗\n\n夜色压下来。", "北城雾起"), "北城雾起了吗\n\n夜色压下来。", "与章名不同名＝正文");
	assert.equal(stripLeadingChapterHeading("夜色压下来，他推开门。\n\n第12章 回忆", "回忆"), "夜色压下来，他推开门。\n\n第12章 回忆", "首段是完整句子、正文中间的章节号引用都不动");
	assert.equal(stripLeadingChapterHeading("雾，夜色压下来\n\n第二行。", "雾"), "雾，夜色压下来\n\n第二行。", "带逗号＝正文叙述");
});

// ---------- v0.4.20+ splitOutlineByStructure：「启用AI」关闭时「从大纲生成章节」的确定性结构拆分 ----------

void test("splitOutlineByStructure：无「第N章」标记时按 H2 标题成章，标题文本即章名、更深标题留在正文", () => {
	const src = [
		"# 第一卷 风起 卷大纲",
		"",
		"- 本卷主线：主角入世，卷入城寨权斗。",
		"",
		"## 起 · 入城",
		"主角押送货物入北城，结识线人。",
		"- 关键场景：城门盘查",
		"",
		"### 支线：旧案",
		"城防旧案被翻出。",
		"",
		"## 承 · 立威",
		"主角在比斗中立威，获得卷宗权限。",
		"",
		"## 转 · 反水",
		"线人反水，主角被通缉。",
	].join("\n");
	const r = splitOutlineByStructure(src);
	assert.equal(r.basis, "heading", "取 H2 粒度（出现 ≥2 的最浅深度）");
	assert.equal(r.segments.length, 3);
	assert.deepEqual(r.segments.map((s) => [s.num, s.title]), [[1, "起 · 入城"], [2, "承 · 立威"], [3, "转 · 反水"]]);
	assert.equal(r.segments[0].content, "主角押送货物入北城，结识线人。\n- 关键场景：城门盘查\n\n### 支线：旧案\n城防旧案被翻出。", "H3 与列表都在所属段正文内");
	assert.equal(r.preamble, "# 第一卷 风起 卷大纲\n\n- 本卷主线：主角入世，卷入城寨权斗。", "首个拆分点前内容归 preamble（H1 不是拆分点；实际调用方读入的大纲已剥 H1）");
});

void test("splitOutlineByStructure：无标题时按顶层列表项成章，子项与续行归所属项", () => {
	const src = [
		"本章走向如下：",
		"",
		"1. 入城：押货入北城，城门盘查。",
		"   - 线人接头",
		"   - 旧案卷宗",
		"2. 立威：比斗中胜出，取得权限。",
		"",
		"3. 反水：线人出卖，全城通缉。",
	].join("\n");
	const r = splitOutlineByStructure(src);
	assert.equal(r.basis, "list");
	assert.deepEqual(r.segments.map((s) => [s.num, s.title]), [[1, "入城"], [2, "立威"], [3, "反水"]], "首句（遇冒号截断）作章名");
	assert.equal(r.segments[0].content, "入城：押货入北城，城门盘查。\n   - 线人接头\n   - 旧案卷宗", "标记行剥离、同行剩余作首行、更深缩进子项归本项且缩进保留");
	assert.equal(r.preamble, "本章走向如下：");
});

void test("splitOutlineByStructure：中文数字与 - 列表同样命中；缩进 ≥4 的子项不再切分", () => {
	const r = splitOutlineByStructure("- 第一幕 相遇\n    - 雨中借伞\n- 第二幕 分离\n    - 车站告别");
	assert.equal(r.basis, "list");
	assert.equal(r.segments.length, 2);
	assert.equal(r.segments[0].content, "第一幕 相遇\n    - 雨中借伞", "子项原文缩进保留");
});

void test("splitOutlineByStructure：无标题无列表 → 按空行段落组成章，首行作章名", () => {
	const r = splitOutlineByStructure("少年背着剑走进城寨，登记时被人认出。\n他隐瞒了出身。\n\n比斗开始，对手是寨主之子。\n他赢了，也结了仇。\n\n夜里寨老召他议事，席间摊牌。");
	assert.equal(r.basis, "paragraph");
	assert.equal(r.segments.length, 3);
	assert.equal(r.segments[1].title, "比斗开始，对手是寨主之子", "首行取首句（遇 ：:。！？；— 截断）作章名，逗号不切");
	assert.equal(r.segments[2].content, "夜里寨老召他议事，席间摊牌。");
});

void test("splitOutlineByStructure：围栏内标题/列表不作拆分点；三种粒度都不足 2 段则 basis=null", () => {
	const fenced = "说明：\n```\n## 示例A\n- 示例B\n```\n只有一段正文。";
	const r = splitOutlineByStructure(fenced);
	assert.equal(r.basis, null, "围栏内的 ## 与 - 不算结构");
	assert.deepEqual(r.segments, []);
	assert.equal(splitOutlineByStructure("## 只有一个标题\n正文。").basis, null, "单标题不足 2 段");
	assert.equal(splitOutlineByStructure("").basis, null);
});

void test("splitOutlineByStructure：章名遇标点截断并限长、去尾部标点；空标题回落空串（建章时按「第N章」）", () => {
	const long = "## " + "雾".repeat(40);
	const r = splitOutlineByStructure(long + "\n正文\n\n## 第二个标题\n正文二");
	assert.equal(r.segments[0].title.length, 30, "超长标题截断至 30 字");
	assert.equal(splitOutlineByStructure("第一章要点：主角入城\n后续\n\n第二章要点：结仇\n后续").segments.map((s) => s.title).join("|"), "第一章要点|第二章要点");
	const empty = splitOutlineByStructure("## ！\n正文\n\n## 第二章 起风\n正文");
	assert.equal(empty.segments[0].title, "", "纯标点标题清空→回落「第N章」");
});

// ---------- v0.4.21+ 时间线画布字段：`- 横偏移：`（相对父事件）／`- 关联：目标（说明）`（**关联即连线**＝面板给关联的事件绘连接线） ----------

const canvasDoc = `# 时间线

# 120 黑石城之围
- 详情：围城

## 120-06 黑市陷阱
- 详情：入黑市
- 关联：黑石城之围（伏笔呼应）
- 横偏移：120

## 120-07 另一条线
- 关联：黑市陷阱
`;

void test("parseTimelines 读关联与横偏移：`名（说明）` 拆进 related/relatedNotes；0 与非法值＝缺省不出字段", () => {
	const es = parseTimelines(canvasDoc);
	assert.equal(es.length, 3);
	assert.deepEqual(es[1].related, ["黑石城之围"]);
	assert.deepEqual(es[1].relatedNotes, { "黑石城之围": "伏笔呼应" }, "括号内＝关系说明（面板连线中点的标签内容）");
	assert.equal(es[1].dx, 120);
	assert.deepEqual(es[2].related, ["黑市陷阱"]);
	assert.equal(es[2].relatedNotes, undefined, "无说明＝relatedNotes 字段缺省（保证往返一致）");
	assert.equal(es[2].dx, undefined);
	assert.equal(es[0].related, undefined);
	assert.equal(es[0].dx, undefined);
	const zero = parseTimelines("# 120 A\n- 横偏移：0\n- 关联：\n");
	assert.equal(zero[0].dx, undefined, "写 0＝缺省不落字段（保证往返一致）");
	assert.equal(zero[0].related, undefined, "空关联＝字段缺省");
	const bad = parseTimelines("# 120 A\n- 横偏移：偏右一点\n");
	assert.equal(bad[0].dx, undefined, "非数字偏移＝忽略");
});

void test("关联别名与旧 `- 连线：` 兼容：`- 相关：`／`- 事件连线：` 同口径合并、同名只留先出现的写法、缺说明时补上", () => {
	const es = parseTimelines("# 120 A\n- 相关：甲（旧怨）、乙\n- 连线：甲、丙（呼应）\n");
	assert.deepEqual(es[0].related, ["甲", "乙", "丙"], "旧 `- 连线：` 行读得到＝用户已连出的线不会丢");
	assert.deepEqual(es[0].relatedNotes, { "甲": "旧怨", "丙": "呼应" });
});

void test("关联项读取辅助：tlRelatedItems 把 related＋relatedNotes 合成 {to,note}[]（面板连线与写回共用）", () => {
	assert.deepEqual(tlRelatedItems(["甲", "乙"], { "甲": "旧怨" }), [{ to: "甲", note: "旧怨" }, { to: "乙" }]);
	assert.deepEqual(tlRelatedItems(undefined), [], "无关联＝空列表");
	assert.deepEqual(tlRelatedItems(["甲"], { "乙": "串台说明" }), [{ to: "甲" }], "说明按名取用：名字不在列表里就不出现");
	assert.deepEqual(tlRelatedItems(["甲", " "], undefined), [{ to: "甲" }], "空白项不进列表");
});

void test("formatTimelineBlock 写回关联（含说明）与横偏移并往返一致", () => {
	const blk = formatTimelineBlock({ level: 2, time: 120, month: 6, day: 15, title: "黑市陷阱", chars: [], dx: -35, related: ["甲", "乙"], relatedNotes: { "甲": "（伏笔）、呼应" } });
	assert.match(blk, /- 关联：甲（伏笔·呼应）、乙/);
	assert.match(blk, /- 横偏移：-35/);
	const back = parseTimelines(`# 时间线\n\n${blk}`);
	assert.equal(back[0].dx, -35);
	assert.deepEqual(back[0].related, ["甲", "乙"]);
	assert.deepEqual(back[0].relatedNotes, { "甲": "伏笔·呼应" });
	assert.doesNotMatch(formatTimelineBlock({ level: 1, time: 1, chars: [], dx: 0, related: [] }), /关联|横偏移/, "空字段不出行");
});

void test("rewriteTimelineOffset：无行时插到块尾、有行时替换、写 0＝删行", () => {
	const head = "## 120-06 黑市陷阱";
	const base = `# 时间线\n\n# 120 黑石城之围\n- 详情：围城\n\n${head}\n- 详情：入黑市\n\n## 120-07 另一条线\n- 详情：接应\n`;
	const once = rewriteTimelineOffset(base, head, 0, null, 120);
	assert.ok(once);
	assert.equal(parseTimelines(once)[1].dx, 120, "新增偏移行落在本条目块内");
	const twice = rewriteTimelineOffset(once, head, 0, 120, -30);
	assert.ok(twice);
	assert.deepEqual(parseTimelines(twice)[1].dx, -30);
	assert.equal((twice.match(/横偏移/g) ?? []).length, 1, "替换而非重复追加");
	const dropped = rewriteTimelineOffset(twice, head, 0, -30, 0);
	assert.ok(dropped);
	assert.equal(parseTimelines(dropped)[1].dx, undefined);
	assert.doesNotMatch(dropped, /横偏移/);
	assert.equal(rewriteTimelineOffset(base, head, 0, 999, 10), null, "expectOld 与原文不符＝快照过期");
	assert.equal(rewriteTimelineOffset(base, "# 不存在的标题", 0, null, 10), null, "定位失败");
	assert.equal(rewriteTimelineOffset("# 时间线\n\n## 1 A\n- 横偏移：10\n- 横偏移：20\n", "## 1 A", 0, 10, 30), null, "重复偏移行＝文档异常，放弃防误写");
	const nested = rewriteTimelineOffset(base, "# 120 黑石城之围", 0, null, 40);
	assert.ok(nested);
	assert.equal(parseTimelines(nested)[0].dx, 40);
	assert.equal(parseTimelines(nested)[1].dx, undefined, "写父块不连带子块");
});

void test("rewriteTimelineRelated：无关联时插块尾、多写法行（含旧 `- 连线：`）归一为一行、清空＝删字段行；围栏与相邻块不动", () => {
	const head = "## 120-07 另一条线";
	const base = "# 时间线\n\n# 120 A\n- 详情：\n```text\n- 关联：围栏里的假关联\n```\n\n" + `${head}\n- 详情：正文\n- 相关：甲（旧怨）\n- 连线：乙\n`;
	const expect = [{ to: "甲", note: "旧怨" }, { to: "乙" }];
	const upd = rewriteTimelineRelated(base, head, 0, expect, [{ to: "甲", note: "旧怨" }, { to: "乙", note: "呼应" }, { to: "丙" }]);
	assert.ok(upd);
	assert.match(upd, /- 关联：甲（旧怨）、乙（呼应）、丙/, "写回＝一行规范 `- 关联：`");
	assert.doesNotMatch(upd, /- 相关：/, "别名行归一（不留双字段）");
	assert.doesNotMatch(upd, /- 连线：/, "旧 `- 连线：` 行就地迁移掉");
	assert.match(upd, /围栏里的假关联/, "围栏内容不动");
	const back = parseTimelines(upd)[1];
	assert.deepEqual(back.related, ["甲", "乙", "丙"]);
	assert.deepEqual(back.relatedNotes, { "甲": "旧怨", "乙": "呼应" });
	const del = rewriteTimelineRelated(upd, head, 0, [{ to: "甲", note: "旧怨" }, { to: "乙", note: "呼应" }, { to: "丙" }], []);
	assert.ok(del);
	assert.equal(parseTimelines(del)[1].related, undefined, "清空＝字段行一并删掉");
	const added = rewriteTimelineRelated(del, head, 0, null, [{ to: "丁" }]);
	assert.ok(added);
	assert.deepEqual(parseTimelines(added)[1].related, ["丁"], "无关联行时插到本条目块尾");
	assert.equal(parseTimelines(added)[0].related, undefined, "不误改相邻块");
	assert.equal(rewriteTimelineRelated(base, head, 0, [{ to: "别" }], [{ to: "甲" }]), null, "expectOld 不符＝快照过期");
	assert.equal(rewriteTimelineRelated(base, head, 0, null, [{ to: "甲" }]), null, "快照说没有关联、原文却有＝文档已变化");
	assert.equal(rewriteTimelineRelated(base, "# 不存在的标题", 0, null, [{ to: "甲" }]), null, "定位失败");
	assert.equal(rewriteTimelineRelated(del, head, 0, null, []), del, "本来没有关联、这次也是空＝原样返回");
});

void test("关联项序列化/解析辅助函数：formatTlLinks、parseTlLinks、tlLinksEqual", () => {
	assert.equal(formatTlLinks([{ to: "甲" }, { to: "乙", note: "a" }]), "甲、乙（a）");
	assert.deepEqual(parseTlLinks("甲（说明一）、乙"), [{ to: "甲", note: "说明一" }, { to: "乙" }]);
	assert.deepEqual(parseTlLinks("甲（说明一）、甲（重复）"), [{ to: "甲", note: "说明一" }], "同名去重");
	assert.equal(tlLinksEqual([{ to: "甲", note: "x" }], [{ to: " 甲 ", note: "x" }]), true);
	assert.equal(tlLinksEqual([{ to: "甲", note: "x" }], [{ to: "甲" }]), false);
});

void test("formatTimelineBlock({layout:false})＝提示词侧只丢纯排版的 `- 横偏移：`，有语义的关联（含说明）照常带", () => {
	const e: Tl = { level: 1, time: 120, title: "黑石城之围", chars: [], dx: 120, related: ["黑市陷阱"], relatedNotes: { "黑市陷阱": "伏笔" } };
	assert.match(formatTimelineBlock(e), /- 横偏移：120/, "默认＝面板写回路径必须带布局字段（整块改写不能抹掉卡片位置）");
	const prompt = formatTimelineBlock(e, { layout: false });
	assert.doesNotMatch(prompt, /横偏移/);
	assert.match(prompt, /- 关联：黑市陷阱（伏笔）/);
});

void test("updateTimelineBlock 带上 dx/relatedNotes＝编辑事件不抹掉卡片位置与关联说明（entryFrom 必须原样携带）", () => {
	const upd = updateTimelineBlock(canvasDoc, "## 120-06 黑市陷阱", 0, { level: 2, time: 120, title: "黑市陷阱改名", chars: [], dx: 120, related: ["黑石城之围"], relatedNotes: { "黑石城之围": "伏笔呼应" } });
	assert.ok(upd);
	const back = parseTimelines(upd).find((e) => e.title === "黑市陷阱改名");
	assert.equal(back?.dx, 120);
	assert.deepEqual(back?.relatedNotes, { "黑石城之围": "伏笔呼应" });
	const bare = updateTimelineBlock(canvasDoc, "## 120-06 黑市陷阱", 0, { level: 2, time: 120, title: "黑市陷阱改名", chars: [] });
	assert.ok(bare);
	assert.equal(parseTimelines(bare).find((e) => e.title === "黑市陷阱改名")?.dx, undefined, "不带 dx/relatedNotes＝整块改写会抹掉这些字段（＝回归断言）");
});
