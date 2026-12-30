import test from "node:test";
import assert from "node:assert/strict";

import { appendPendingTensionIssues, formatPlanTensionIssues, scanPlanTension } from "./plan_tension";

/** 全部达标的完整定稿样例（保存模式＝full，v0.4.33+ 彻底分工格式）：人物章×2（交汇双向、暗线带揭示节点、
 *  事件详表＝线下「#### E-…」小节、按人「### 人物弧」）＋主文档只留事件引用与关系章节（事件总表/升级节点/
 *  人物弧与张力/结局收口清单）；各变体用例在 GOLDEN 上做定点替换 */
const GOLDEN = [
	"# 听潮人 · 故事流程",
	"",
	"## 事件线 · 沈潮",
	"",
	"### L-001 灯塔守夜人",
	"- 类型：主线",
	"- 主次：主",
	"- 关联人物：沈潮、顾衍",
	"- 目标：守住灯塔直到潮汛结束",
	"- 线级里程碑：M1 接过灯守之位",
	"- 交汇线：L-003",
	"- 确认状态：已确认",
	"",
	"#### E-001 潮汛之夜",
	"- 级别：核心",
	"- 阻力：风浪阻路",
	"- 代价：老船工受伤",
	"",
	"#### E-002 灯守交接",
	"- 级别：转折",
	"- 阻力：同门质疑",
	"- 代价：失去继承资格",
	"",
	"### L-002 潮声低语",
	"- 类型：暗线",
	"- 主次：次",
	"- 关联人物：沈潮",
	"- 目标：弄清潮声来源",
	"- 交汇线：L-003",
	"- 揭示节点：第三卷开卷 E-014",
	"- 确认状态：草案",
	"",
	"### 人物弧",
	"- A-001 沈潮：从被动接位到主动守夜（认知/目标/关系三重不可逆）",
	"",
	"## 事件线 · 顾衍",
	"",
	"### L-003 海图残页",
	"- 类型：主线",
	"- 主次：主",
	"- 关联人物：顾衍、沈潮",
	"- 目标：拼合海图找到沉船",
	"- 交汇线：L-001、L-002",
	"- 确认状态：已确认",
	"",
	"### 人物弧",
	"- A-002 顾衍：从独吞海图到共享真相（认知/关系）",
	"",
	"## 事件总表",
	"",
	"| ID | 事件名 |",
	"| --- | --- |",
	"| E-001 | 潮汛之夜 |",
	"",
	"## 升级节点",
	"",
	"| 事件 | 层级 | 说明 |",
	"| --- | --- | --- |",
	"| E-003 | **个人层面** | 沈潮认知改变 |",
	"| E-008 | **势力层面** | 灯塔势力易主 |",
	"| E-015 | **世界规则层面** | 潮汛规则显现 |",
	"| E-014 | **重大反转** | 潮声来自未来 |",
	"",
	"## 人物弧与张力",
	"",
	"张力值 2 5 3 6 4 9 3 7 4 10",
	"",
	"## 结局收口清单",
	"",
	"- 核心命题：E-022",
	"",
	"## 待确认清单",
	"",
	"无",
	"",
].join("\n");

/** v0.4.29 旧格式样例（事件详表在主文档、无人物章）：兼容路径回归用 */
const LEGACY_GOLDEN = [
	"# 听潮人 · 故事流程",
	"",
	"## 事件线总表",
	"",
	"| L-001 | 主线 | 灯塔守夜人 | 沈潮 |",
	"",
	"## 事件详表",
	"",
	"### E-001 潮汛之夜",
	"- 级别：核心",
	"- 阻力：风浪阻路",
	"- 代价：老船工受伤",
	"",
	"### E-002 灯守交接",
	"- 级别：转折",
	"- 阻力：同门质疑",
	"",
	"## 人物弧与张力",
	"",
	"张力值 2 5 3 6 4 9 3 7 4 10",
	"",
].join("\n");

void test("scanPlanTension：全达标定稿＝零问题", () => {
	assert.deepEqual(scanPlanTension(GOLDEN), []);
});

void test("scanPlanTension：空文本＝零问题", () => {
	assert.deepEqual(scanPlanTension("   "), []);
});

void test("scanPlanTension：旧格式（无人物章/无标记节）宽容放行", () => {
	const plain = ["# 旧书 · 故事流程", "", "## 事件线总表", "", "| L-001 | 主线 | 旧表 |", "", "## 人物弧与张力", "", "（曲线从略）", ""].join("\n");
	assert.deepEqual(scanPlanTension(plain), []);
});

void test("scanPlanTension：张力曲线单调上行＝峰数不足", () => {
	const bad = GOLDEN.replace("张力值 2 5 3 6 4 9 3 7 4 10", "张力值 3 4 5 6 7 8 9 10");
	const issues = scanPlanTension(bad);
	assert.equal(issues.length, 1);
	assert.equal(issues[0]?.kind, "tensionCurve");
	assert.match(issues[0]?.detail ?? "", /峰数不足/);
});

void test("scanPlanTension：张力曲线最高峰落在前段＝不在后三分之一", () => {
	const bad = GOLDEN.replace("张力值 2 5 3 6 4 9 3 7 4 10", "张力值 10 3 6 4 7 5 8 6");
	const issues = scanPlanTension(bad);
	assert.equal(issues.length, 1);
	assert.equal(issues[0]?.kind, "tensionCurve");
	assert.match(issues[0]?.detail ?? "", /不在后三分之一/);
});

void test("scanPlanTension：围栏内 ASCII 曲线可解析（章节编号表头不误判）", () => {
	const fenced = GOLDEN.replace(
		"张力值 2 5 3 6 4 9 3 7 4 10",
		["```text", "章节   1   2   3   4   5   6   7   8   9   10", "张力值 2   5   3   6   4   9   3   7   4   10", "```"].join("\n"),
	);
	assert.deepEqual(scanPlanTension(fenced), []);
	const badFenced = fenced.replace("张力值 2   5   3   6   4   9   3   7   4   10", "张力值 3   4   5   6   7   8   9   10");
	const issues = scanPlanTension(badFenced);
	assert.equal(issues.length, 1);
	assert.equal(issues[0]?.kind, "tensionCurve");
});

void test("scanPlanTension：表格行张力曲线（| 张力 | 值 |…）可解析", () => {
	const table = GOLDEN.replace("张力值 2 5 3 6 4 9 3 7 4 10", "| 张力 | 2 | 5 | 3 | 6 | 4 | 9 | 3 | 7 | 4 | 10 |");
	assert.deepEqual(scanPlanTension(table), []);
});

void test("scanPlanTension：无数值序列时回落峰谷说明（末峰非最高＝问题）", () => {
	const notes = GOLDEN.replace(
		"张力值 2 5 3 6 4 9 3 7 4 10",
		["**张力峰谷说明**", "- 峰1（E-003，5）：认知改变", "- 峰2（E-008，9）：势力易主", "- 峰3（E-022，7）：收束回落"].join("\n"),
	);
	const issues = scanPlanTension(notes);
	assert.equal(issues.length, 1);
	assert.equal(issues[0]?.kind, "tensionCurve");
	assert.match(issues[0]?.detail ?? "", /最高峰不在收尾位置/);
	// 峰谷说明达标（末峰即最高）＝零问题
	const okNotes = notes.replace("- 峰3（E-022，7）：收束回落", "- 峰3（E-022，10）：终局高潮");
	assert.deepEqual(scanPlanTension(okNotes), []);
});

void test("scanPlanTension：张力节解析不出（散文描述）＝放行", () => {
	const prose = GOLDEN.replace("张力值 2 5 3 6 4 9 3 7 4 10", "本弧张力随卷次推进整体上行，高潮在终卷。");
	assert.deepEqual(scanPlanTension(prose), []);
});

void test("scanPlanTension：升级节点缺层面/缺重大反转分别报", () => {
	const noWorld = GOLDEN.replace("| E-015 | **世界规则层面** | 潮汛规则显现 |\n", "");
	const issues1 = scanPlanTension(noWorld);
	assert.equal(issues1.length, 1);
	assert.equal(issues1[0]?.kind, "escalation");
	assert.match(issues1[0]?.detail ?? "", /缺 世界规则/);

	const noReversal = GOLDEN.replace("| E-014 | **重大反转** | 潮声来自未来 |\n", "");
	const issues2 = scanPlanTension(noReversal);
	assert.equal(issues2.length, 1);
	assert.equal(issues2[0]?.kind, "escalation");
	assert.match(issues2[0]?.detail ?? "", /缺「重大反转」/);
});

void test("scanPlanTension：升级节点无关键字/无该节＝放行", () => {
	const noSection = GOLDEN.replace(/## 升级节点[\s\S]*?(?=\n## )/, "");
	assert.deepEqual(scanPlanTension(noSection), []);
	const vague = GOLDEN.replace(
		/## 升级节点[\s\S]*?(?=\n## )/,
		"## 升级节点\n\n（本节从略，见变更记录）\n",
	);
	assert.deepEqual(scanPlanTension(vague), []);
});

void test("scanPlanTension：事件缺代价/阻力字段分别报（占位值「无」也算缺）", () => {
	const noCost = GOLDEN.replace("- 代价：失去继承资格\n", "");
	const issues1 = scanPlanTension(noCost);
	assert.equal(issues1.length, 1);
	assert.equal(issues1[0]?.kind, "eventField");
	assert.match(issues1[0]?.detail ?? "", /E-002 缺非空「代价」/);

	const placeholder = GOLDEN.replace("- 阻力：同门质疑", "- 阻力：无");
	const issues2 = scanPlanTension(placeholder);
	assert.equal(issues2.length, 1);
	assert.match(issues2[0]?.detail ?? "", /E-002 缺非空「阻力」/);
});

void test("scanPlanTension：事件块加粗字段标签可解析；无 E 块（纯表格）＝放行", () => {
	const bold = GOLDEN.replace("- 级别：转折\n- 阻力：同门质疑\n- 代价：失去继承资格", "- **级别**：转折\n- **阻力**：同门质疑\n- **代价**：失去继承资格");
	assert.deepEqual(scanPlanTension(bold), []);
	const tableOnly = LEGACY_GOLDEN.replace(
		/## 事件详表[\s\S]*?(?=\n## )/,
		"## 事件详表\n\n| ID | 事件名 | 代价 | 阻力 |\n| --- | --- | --- | --- |\n| E-001 | 潮汛之夜 | 受伤 | 风浪 |\n",
	);
	assert.deepEqual(scanPlanTension(tableOnly), []);
});

void test("scanPlanTension：旧格式主文档「事件详表」照扫（v0.4.33+ 兼容路径）", () => {
	// LEGACY_GOLDEN 的 E-002 缺代价——主文档节与人物章两处都扫，旧书不回归
	const issues = scanPlanTension(LEGACY_GOLDEN);
	assert.equal(issues.length, 1);
	assert.equal(issues[0]?.kind, "eventField");
	assert.match(issues[0]?.detail ?? "", /事件 E-002 缺非空「代价」字段/);
	assert.doesNotMatch(issues[0]?.detail ?? "", /阻力/);
});

void test("scanPlanTension：人物章与主文档同 ID 事件块＝去重只报一次", () => {
	// 畸形输出容错：同一 E-ID 同时出现在人物章与主文档「事件详表」＝只取先者、不重复报
	const dup = GOLDEN.replace("## 事件总表", "## 事件详表\n\n#### E-002 灯守交接\n- 级别：转折\n- 阻力：同门质疑\n\n## 事件总表");
	const issues = scanPlanTension(dup);
	assert.equal(issues.length, 1);
	assert.match(issues[0]?.detail ?? "", /E-002 缺非空「代价」/);
});

void test("scanPlanTension：人物章非 E 的 #### 小节终止事件块（字段不跨节泄漏）", () => {
	const leak = GOLDEN.replace(
		"#### E-002 灯守交接\n- 级别：转折\n- 阻力：同门质疑\n- 代价：失去继承资格",
		"#### E-002 灯守交接\n- 级别：转折\n\n#### 备注\n- 代价：失去继承资格",
	);
	const issues = scanPlanTension(leak);
	const kinds = issues.map((it) => it.kind);
	assert.ok(kinds.includes("eventField"), "E-002 的字段被 #### 备注节隔断＝应报缺代价/阻力");
	assert.match(issues.find((it) => it.kind === "eventField")?.detail ?? "", /E-002/);
});

void test("scanPlanTension：暗线缺揭示节点＝报；主线不要求", () => {
	const noReveal = GOLDEN.replace("- 揭示节点：第三卷开卷 E-014\n", "");
	const issues = scanPlanTension(noReveal);
	assert.equal(issues.length, 1);
	assert.equal(issues[0]?.kind, "revealNode");
	assert.match(issues[0]?.detail ?? "", /L-002 潮声低语/);
	// 加粗标签的揭示节点同样命中（fieldOf 容忍 **）
	const boldReveal = GOLDEN.replace("- 揭示节点：第三卷开卷 E-014", "- **揭示节点**：第三卷开卷 E-014");
	assert.deepEqual(scanPlanTension(boldReveal), []);
});

void test("scanPlanTension：交汇单向＝不对称；引用不存在的线＝悬空", () => {
	const asym = GOLDEN.replace("- 交汇线：L-001、L-002", "- 交汇线：L-001"); // L-002→L-003 有、L-003 未回指 L-002
	const issues1 = scanPlanTension(asym);
	assert.equal(issues1.length, 1);
	assert.equal(issues1[0]?.kind, "crossAsym");
	assert.match(issues1[0]?.detail ?? "", /L-002[\s\S]*L-003[\s\S]*未回指 L-002/);

	const dangling = GOLDEN.replace("- 交汇线：L-003", "- 交汇线：L-099"); // L-001→L-099 不存在；L-003→L-001 失去回指
	const issues2 = scanPlanTension(dangling);
	const kinds = issues2.map((it) => it.kind).sort();
	assert.deepEqual(kinds, ["crossAsym", "crossDangling"]);
});

void test("scanPlanTension：无人填交汇线＝放行", () => {
	const noCross = GOLDEN.replace(/- 交汇线：L-\d+(、L-\d+)?\n/g, "");
	assert.deepEqual(scanPlanTension(noCross), []);
});

void test("formatPlanTensionIssues：编号清单＋类别标签", () => {
	const text = formatPlanTensionIssues([
		{ kind: "escalation", detail: "缺 世界规则" },
		{ kind: "crossAsym", detail: "L-002 未回指" },
	]);
	assert.equal(text, "1. 【升级节点】缺 世界规则\n2. 【交汇对称】L-002 未回指");
});

void test("appendPendingTensionIssues：空问题＝原样返回", () => {
	assert.equal(appendPendingTensionIssues(GOLDEN, []), GOLDEN);
});

void test("appendPendingTensionIssues：待确认清单为「无」＝整行替换", () => {
	const issues = scanPlanTension(GOLDEN.replace("- 代价：失去继承资格\n", ""));
	assert.ok(issues.length);
	const out = appendPendingTensionIssues(GOLDEN.replace("- 代价：失去继承资格\n", ""), issues);
	assert.match(out, /## 待确认清单/);
	assert.match(out, /【阻断项 · 张力结构检查】事件字段：事件 E-002 缺非空「代价」字段/);
	assert.doesNotMatch(out, /## 待确认清单\n\n无\n/);
});

void test("appendPendingTensionIssues：已有条目＝节末追加不覆盖", () => {
	const base = GOLDEN.replace("无\n", "阻塞项：待用户定书名\n");
	const out = appendPendingTensionIssues(base, [{ kind: "escalation", detail: "缺 重大反转" }]);
	assert.match(out, /阻塞项：待用户定书名/);
	assert.match(out, /【阻断项 · 张力结构检查】升级节点：缺 重大反转/);
});

void test("appendPendingTensionIssues：无待确认节＝文末补专节", () => {
	const noSection = GOLDEN.replace(/## 待确认清单[\s\S]*$/, "");
	const out = appendPendingTensionIssues(noSection, [{ kind: "revealNode", detail: "暗线 L-002 缺揭示节点" }]);
	assert.match(out, /## 待确认清单（插件张力结构检查 · 未决项）/);
	assert.match(out, /【阻断项 · 张力结构检查】暗线揭示：暗线 L-002 缺揭示节点/);
	// 原正文各节保留
	assert.match(out, /## 事件总表/);
	assert.match(out, /## 结局收口清单/);
});