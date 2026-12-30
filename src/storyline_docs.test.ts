import test from "node:test";
import assert from "node:assert/strict";

import {
	buildCrossRefs,
	buildMergedPersonBlock,
	buildOverviewTable,
	buildPersonFile,
	buildRefsSection,
	detectStoryFlowSaveMode,
	parseLineBlocks,
	parsePersonFile,
	parseRefsSection,
	pickPersonRoutingFallback,
	planStoryFlowSave,
	replaceOverviewSection,
	replaceRefsSection,
	sanitizeMainPersonChapters,
	splitDocByH2,
	splitPlanOutput,
	STORYLINE_FOLDER_NAME,
} from "./storyline_docs";

/** 完整定稿回复样例（v0.4.33+ 彻底分工格式）：人物章（沈潮/顾衍——线下「#### E-…」事件小节＋「### 人物弧」）
 *  ＋主文档章节（事件总表＋人物弧与张力＝full 标记）＋会话章节（待确认清单） */
const FULL_REPLY = [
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
	"### L-002 潮声低语",
	"- 类型：暗线",
	"- 主次：次",
	"- 关联人物：沈潮、方滤(镜像)",
	"- 目标：弄清潮声来源",
	"- 揭示节点：第三卷开卷",
	"- 确认状态：草案",
	"",
	"### 人物弧",
	"- A-001 沈潮：从被动接位到主动守夜（认知/目标/关系）",
	"",
	"## 事件线：顾衍",
	"",
	"### L-003 海图残页",
	"- 类型：主线",
	"- 主次：主",
	"- 关联人物：顾衍、沈潮",
	"- 目标：拼合海图找到沉船",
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
	"## 人物弧与张力",
	"",
	"张力值 2 5 3 6 4 9 3 7 4 10",
	"",
	"## 待确认清单",
	"",
	"无",
].join("\n");

/** 按人修订轮回复样例：只有沈潮人物章（含其名下全部线、L-001 已修订）＋会话章节，无完整定稿标记 */
const PERSON_REPLY = [
	"# 听潮人 · 故事流程",
	"",
	"## 事件线 · 沈潮",
	"",
	"### L-001 灯塔守夜人（修订）",
	"- 类型：主线",
	"- 关联人物：沈潮、顾衍",
	"- 确认状态：已确认",
	"",
	"### L-002 潮声低语",
	"- 类型：暗线",
	"- 关联人物：沈潮",
	"- 确认状态：草案",
	"",
	"## 待确认清单",
	"",
	"- L-002 揭示节点是否提前",
].join("\n");

/** 现存人物档样例：方滤（无引用节、有一条自己的线 L-009） */
const FANG_FILE = [
	"# 方滤 · 事件线",
	"",
	"## L-009 镜像回声",
	"- 类型：暗线",
	"- 主次：次",
	"- 关联人物：方滤",
	"- 确认状态：已确认",
].join("\n") + "\n";

/** 现存主文档样例：旧总览节（原位替换目标）＋其他章节（必须原样保留） */
const EXISTING_MAIN = [
	"# 听潮人 · 故事流程",
	"",
	"## 事件线总览（旧表）",
	"",
	"| 线 ID | 线名 |",
	"| --- | --- |",
	"| L-001 | 灯塔守夜人 |",
	"",
	"## 事件总表",
	"",
	"| ID |",
].join("\n") + "\n";

void test("splitPlanOutput：人物章/主文档章/前言三分、·与：变体都认", () => {
	const split = splitPlanOutput(FULL_REPLY);
	assert.equal(split.preamble, "# 听潮人 · 故事流程");
	assert.deepEqual(split.persons.map((p) => p.name), ["沈潮", "顾衍"]);
	assert.deepEqual(split.main.map((s) => s.heading), ["事件总表", "人物弧与张力", "待确认清单"]);
	assert.ok(split.persons[0].body.startsWith("## 事件线 · 沈潮"));
});

/** v0.4.38+ 无人物章回复样例（模型出摘要/定稿忘带人物章的实测形态）：只有主文档节、无任何人物章 */
const SUMMARY_REPLY = [
	"# 听潮人 · 故事流程",
	"",
	"## 事件线总览",
	"",
	"| 线 ID | 线名 |",
	"| --- | --- |",
	"| L-001 | 灯塔守夜人 |",
	"",
	"## 待确认清单",
	"",
	"无",
].join("\n");

void test("pickPersonRoutingFallback：当前回复含人物章＝不需要兜底（null）", () => {
	const current = splitPlanOutput(FULL_REPLY);
	assert.equal(pickPersonRoutingFallback(current, [SUMMARY_REPLY, PERSON_REPLY]), null);
	assert.equal(pickPersonRoutingFallback(splitPlanOutput(PERSON_REPLY), []), null);
});

void test("pickPersonRoutingFallback：当前无人物章→取历史最近一条含人物章回复（新→旧扫描）", () => {
	const current = splitPlanOutput(SUMMARY_REPLY);
	assert.equal(current.persons.length, 0);
	// historyTexts 序＝旧→新：最近一条（index 1）含人物章→取它
	const hit = pickPersonRoutingFallback(current, [SUMMARY_REPLY, FULL_REPLY]);
	assert.ok(hit);
	assert.equal(hit?.source, 1);
	assert.deepEqual(hit?.persons.map((p) => p.name), ["沈潮", "顾衍"]);
	// 旧→新＝[完整定稿, 摘要, 按人修订]：最新一条含人物章＝按人修订（只沈潮），优先于更旧的完整定稿
	const newest = pickPersonRoutingFallback(current, [FULL_REPLY, SUMMARY_REPLY, PERSON_REPLY]);
	assert.equal(newest?.source, 2);
	assert.deepEqual(newest?.persons.map((p) => p.name), ["沈潮"]);
});

void test("pickPersonRoutingFallback：全历史无含人物章回复/空历史＝null（按原逻辑保存）", () => {
	const current = splitPlanOutput(SUMMARY_REPLY);
	assert.equal(pickPersonRoutingFallback(current, [SUMMARY_REPLY, SUMMARY_REPLY]), null);
	assert.equal(pickPersonRoutingFallback(current, []), null);
});

void test("splitPlanOutput：围栏代码块内的 ## 不当节标题；「事件线总览」不误判为人物章", () => {
	const fenced = splitPlanOutput("## 事件线 · 甲\n```text\n## 事件线 · 乙\n```\n正文");
	assert.equal(fenced.persons.length, 1);
	assert.equal(fenced.persons[0].name, "甲");
	assert.ok(fenced.persons[0].body.includes("## 事件线 · 乙"));
	const overview = splitPlanOutput("## 事件线总览（自动生成）\n表");
	assert.equal(overview.persons.length, 0);
	assert.equal(overview.main.length, 1);
});

void test("detectStoryFlowSaveMode：无人物章=plain、带完整定稿标记=full、只有人物章=person", () => {
	assert.equal(detectStoryFlowSaveMode(splitPlanOutput("# 书\n\n## 事件总表\n表")), "plain");
	assert.equal(detectStoryFlowSaveMode(splitPlanOutput(FULL_REPLY)), "full");
	assert.equal(detectStoryFlowSaveMode(splitPlanOutput(PERSON_REPLY)), "person");
	// v0.4.33+ 扩展轮：人物章＋事件总表（事件引用更新）但无「人物弧与张力/结局收口清单」＝person，
	// 不再误判 full（旧标记含 事件总表 会把扩展轮当整份重写、丢未重出章节）
	const extend = splitPlanOutput("# 书\n\n## 事件线 · 沈潮\n\n### L-001 x\n- 类型：主线\n\n## 事件总表\n\n| ID |\n");
	assert.equal(detectStoryFlowSaveMode(extend), "person");
});

void test("parseLineBlocks：字段取值（类型/关联人物拆分/确认状态）、围栏内伪线不算", () => {
	const split = splitPlanOutput(FULL_REPLY);
	const shen = parseLineBlocks(split.persons[0].body, 3, "沈潮");
	assert.equal(shen.length, 2);
	assert.equal(shen[0].id, "L-001");
	assert.equal(shen[0].name, "灯塔守夜人");
	assert.equal(shen[0].type, "主线");
	assert.equal(shen[0].status, "已确认");
	assert.deepEqual(shen[0].related, ["沈潮", "顾衍"]);
	assert.deepEqual(shen[1].related, ["沈潮", "方滤(镜像)"]); // 括号注记原样保留、由 buildCrossRefs 剥离
	assert.equal(shen[0].owner, "沈潮");
	const fenced = parseLineBlocks("### L-001 真线\n- 类型：主线\n```text\n### L-099 伪线\n```\n### L-002 真线二", 3, "甲");
	assert.deepEqual(fenced.map((e) => e.id), ["L-001", "L-002"]);
});

void test("buildCrossRefs：主角跳过、无档跳过、括号注记剥后匹配、wikilink 格式", () => {
	const split = splitPlanOutput(FULL_REPLY);
	const entries = [
		...parseLineBlocks(split.persons[0].body, 3, "沈潮"),
		...parseLineBlocks(split.persons[1].body, 3, "顾衍"),
	];
	const map = buildCrossRefs(entries, new Set(["沈潮", "顾衍", "方滤"]));
	// 沈潮档会收到他人线（L-003 主角顾衍）的引用，但绝不含自己为主角的线的自引用
	const shenRefs = map.get("沈潮") ?? [];
	assert.equal(shenRefs.length, 1);
	assert.ok(shenRefs[0].includes("L-003 海图残页（主角：顾衍）"));
	assert.ok(!shenRefs.some((r) => r.includes("L-001")));
	assert.deepEqual(map.get("顾衍"), ["- L-001 灯塔守夜人（主角：沈潮）→ [[事件线/沈潮#L-001 灯塔守夜人]]"]);
	const fang = map.get("方滤") ?? [];
	assert.equal(fang.length, 1);
	assert.ok(fang[0].includes("L-002 潮声低语（主角：沈潮）"));
	const unknown = buildCrossRefs(entries, new Set(["沈潮"])); // 顾衍无档→不生成引用
	assert.ok(!unknown.has("顾衍"));
});

void test("buildPersonFile：H1 档头、章 H2 剥除、###→## 降级、引用节追加", () => {
	const split = splitPlanOutput(FULL_REPLY);
	const file = buildPersonFile("沈潮", `${split.persons[0].body}\n#### 阶段一\n子内容`, ["- L-003 海图残页（主角：顾衍）→ [[事件线/顾衍#L-003 海图残页]]"]);
	assert.ok(file.startsWith("# 沈潮 · 事件线\n"));
	assert.ok(!file.includes("## 事件线 · 沈潮"));
	assert.ok(file.includes("## L-001 灯塔守夜人"));
	assert.ok(file.includes("### 阶段一")); // ####→###
	assert.ok(file.includes("### E-001 潮汛之夜")); // v0.4.33+ 人物章内事件小节（####）随档降级落盘
	assert.ok(file.includes("## 人物弧")); // ###→##：按人的人物弧进人物档
	assert.ok(file.includes("## 相关故事线"));
	assert.ok(file.includes("[[事件线/顾衍#L-003 海图残页]]"));
});

void test("parsePersonFile：buildPersonFile 产物可回读（档名/线条目/引用节）", () => {
	const split = splitPlanOutput(FULL_REPLY);
	const file = buildPersonFile("沈潮", split.persons[0].body, ["- L-003 海图残页（主角：顾衍）→ x"]);
	const parsed = parsePersonFile(file);
	assert.equal(parsed.name, "沈潮");
	assert.deepEqual(parsed.entries.map((e) => e.id), ["L-001", "L-002"]);
	assert.equal(parsed.entries[0].owner, "沈潮");
	assert.ok(parsed.refsBody != null && parsed.refsBody.includes("L-003"));
});

void test("buildOverviewTable：引用表行格式、线名内 | 全角化防截断", () => {
	const entries = parseLineBlocks("### L-005 A|B 线\n- 类型：主线\n- 确认状态：草案", 3, "甲");
	const table = buildOverviewTable(entries);
	assert.ok(table.startsWith("## 事件线总览"));
	assert.ok(table.includes("| L-005 | A｜B 线 | 主线 | 甲 | [[事件线/甲#L-005 A｜B 线]] | 草案 |"));
});

void test("replaceOverviewSection：已有总览节原位换新、无总览节插前言后、其余章节保留", () => {
	const entries = parseLineBlocks("### L-001 灯塔守夜人\n- 类型：主线", 3, "沈潮");
	const overview = buildOverviewTable(entries);
	const replaced = replaceOverviewSection(EXISTING_MAIN, overview);
	assert.ok(!replaced.includes("旧表"));
	assert.ok(replaced.includes("[[事件线/沈潮#L-001 灯塔守夜人]]"));
	assert.ok(replaced.includes("## 事件总表")); // 其他章节原样
	assert.ok(replaced.startsWith("# 听潮人 · 故事流程"));
	const inserted = replaceOverviewSection("# 书\n\n## 事件总表\n表", overview);
	assert.ok(inserted.indexOf("## 事件线总览") < inserted.indexOf("## 事件总表"));
	assert.ok(inserted.includes("## 事件总表"));
});

void test("buildMergedPersonBlock：每人一个 H2 节、档内标题降一层、空表=空串", () => {
	const split = splitPlanOutput(FULL_REPLY);
	const shenFile = buildPersonFile("沈潮", split.persons[0].body, []);
	const persons = new Map<string, string>([["沈潮", shenFile], ["方滤", FANG_FILE]]);
	const block = buildMergedPersonBlock(persons);
	assert.ok(block.includes("## 沈潮"));
	assert.ok(block.includes("## 方滤"));
	assert.ok(block.includes("### L-001 灯塔守夜人")); // ##→### 降级，relevance 按人节切不碎
	assert.ok(!block.includes("# 沈潮 · 事件线")); // 档 H1 剥除（人名由节标题承担）
	assert.equal(buildMergedPersonBlock(new Map<string, string>()), "");
});

void test("replaceRefsSection：无→追加、有→整节替换（余内容保留）、refs 空→移除/幂等", () => {
	const appended = replaceRefsSection(FANG_FILE, ["- L-002 潮声低语（主角：沈潮）→ x"]);
	assert.ok(appended.includes("## L-009 镜像回声"));
	assert.ok(appended.includes("## 相关故事线"));
	const replaced = replaceRefsSection(appended, ["- L-004 新引用 → y"]);
	assert.ok(!replaced.includes("L-002 潮声低语"));
	assert.ok(replaced.includes("L-004 新引用"));
	assert.ok(replaced.includes("## L-009 镜像回声"));
	const removed = replaceRefsSection(replaced, []);
	assert.ok(!removed.includes("相关故事线"));
	assert.ok(removed.includes("## L-009 镜像回声"));
	assert.equal(replaceRefsSection(FANG_FILE, []), FANG_FILE); // 无节且无引用＝原样
	assert.equal(buildRefsSection([]), "");
	assert.equal(parseRefsSection(FANG_FILE), null);
});

void test("planStoryFlowSave full：人物章全量重建＋他人档仅引用节变化时重写＋主文档=前言+总览+章节", () => {
	const split = splitPlanOutput(FULL_REPLY);
	const plan = planStoryFlowSave("full", split, [{ name: "方滤", text: FANG_FILE }], null);
	assert.deepEqual(plan.personWrites.map((w) => w.name), ["沈潮", "顾衍", "方滤"]);
	const byName = new Map(plan.personWrites.map((w) => [w.name, w.text]));
	const shen = byName.get("沈潮") ?? "";
	assert.ok(shen.startsWith("# 沈潮 · 事件线\n"));
	assert.ok(shen.includes("## L-002 潮声低语"));
	const gu = byName.get("顾衍") ?? "";
	assert.ok(gu.includes("## 相关故事线")); // L-001 关联顾衍→顾衍档得引用节
	assert.ok(gu.includes("[[事件线/沈潮#L-001 灯塔守夜人]]"));
	const fang = byName.get("方滤") ?? "";
	assert.ok(fang.includes("## L-009 镜像回声")); // 原内容保留
	assert.ok(fang.includes("L-002 潮声低语（主角：沈潮）")); // 仅追加引用节
	assert.ok(plan.mainText != null);
	assert.ok(plan.mainText.startsWith("# 听潮人 · 故事流程"));
	assert.ok(plan.mainText.indexOf("## 事件线总览") < plan.mainText.indexOf("## 事件总表"));
	assert.ok(plan.mainText.includes("| L-009 | 镜像回声")); // 现存档的线也进总览
	assert.ok(plan.mainText.includes("## 人物弧与张力")); // v0.4.33+ 主文档只留引用与关系章节
	assert.ok(!plan.mainText.includes("#### E-001")); // 事件详表不在主文档（已随人物章进人物档）
	assert.ok(shen.includes("### E-001 潮汛之夜")); // 人物档内含事件小节（####→###）
	assert.ok(shen.includes("## 人物弧"));
	assert.deepEqual(plan.ignoredMainHeadings, []);
});

void test("planStoryFlowSave person：只写回复人物档、引用无变化的档不碰、主文档原位换总览、会话章节列忽略", () => {
	const split = splitPlanOutput(PERSON_REPLY);
	const shenOld = buildPersonFile("沈潮", split.persons[0].body.replace("（修订）", ""), []);
	const plan = planStoryFlowSave("person", split, [{ name: "沈潮", text: shenOld }, { name: "方滤", text: FANG_FILE }], EXISTING_MAIN);
	assert.deepEqual(plan.personWrites.map((w) => w.name), ["沈潮"]); // 方滤引用节无变化→不写（保护手改内容）
	assert.deepEqual(plan.ignoredMainHeadings, ["待确认清单"]);
	assert.ok(plan.mainText != null);
	assert.ok(plan.mainText.includes("灯塔守夜人（修订）"));
	assert.ok(!plan.mainText.includes("旧表"));
	assert.ok(plan.mainText.includes("## 事件总表"));
});

void test("planStoryFlowSave person：主文档尚不存在时建「前言+总览」最小主文档", () => {
	const split = splitPlanOutput(PERSON_REPLY);
	const plan = planStoryFlowSave("person", split, [], null);
	assert.ok(plan.mainText != null);
	assert.ok(plan.mainText.startsWith("# 听潮人 · 故事流程"));
	assert.ok(plan.mainText.includes("## 事件线总览"));
	assert.ok(!plan.mainText.includes("待确认清单")); // 会话章节不落盘
});

/** v0.4.33+ 扩展轮回复样例：人物章＋事件总表（事件引用更新）＋会话章节——无「人物弧与张力」＝person 模式 */
const EXTEND_REPLY = [
	"# 听潮人 · 故事流程",
	"",
	"## 事件线 · 沈潮",
	"",
	"### L-001 灯塔守夜人（修订）",
	"- 类型：主线",
	"- 关联人物：沈潮、顾衍",
	"- 确认状态：已确认",
	"",
	"## 事件总表",
	"",
	"| ID | 事件名 |",
	"| --- | --- |",
	"| E-009 | 新增事件 |",
	"",
	"## 待确认清单",
	"",
	"无",
].join("\n");

void test("planStoryFlowSave person：回复携带的关系章节原位替换主文档同名节（其余章节保留）", () => {
	const split = splitPlanOutput(EXTEND_REPLY);
	const plan = planStoryFlowSave("person", split, [], EXISTING_MAIN);
	assert.ok(plan.mainText != null);
	assert.ok(plan.mainText.includes("| E-009 | 新增事件 |")); // 事件总表原位更新（事件引用进主文档）
	assert.ok(!plan.mainText.includes("旧表")); // 总览节原位替换
	assert.ok(plan.mainText.includes("## 事件总表"));
	assert.deepEqual(plan.ignoredMainHeadings, ["待确认清单"]); // 会话章节忽略
	// 主文档无该关系节＝追加文末
	const bare = planStoryFlowSave("person", split, [], "# 听潮人 · 故事流程\n\n## 事件线总览\n\n| 线 ID |\n");
	assert.ok(bare.mainText != null);
	assert.ok(bare.mainText.indexOf("## 事件总表") > bare.mainText.indexOf("## 事件线总览"));
	// 主文档尚不存在：关系章节随「前言＋总览」最小主文档落盘
	const noMain = planStoryFlowSave("person", split, [], null);
	assert.ok(noMain.mainText != null);
	assert.ok(noMain.mainText.includes("## 事件总表"));
	assert.ok(!noMain.mainText.includes("待确认清单"));
});

void test("splitDocByH2：无 H2=整块前言；节 body 含标题行、重组不丢内容", () => {
	const flat = splitDocByH2("# 世界观\n\n设定内容");
	assert.deepEqual(flat.sections, []);
	assert.equal(flat.preamble, "# 世界观\n\n设定内容");
	const text = "# 书\n\n## 甲\nA1\n\n## 乙\nB1";
	const split = splitDocByH2(text);
	assert.equal(split.sections.length, 2);
	assert.equal(split.sections[0].body, "## 甲\nA1");
	assert.equal([split.preamble, ...split.sections.map((s) => s.body)].join("\n\n"), text);
});

void test("STORYLINE_FOLDER_NAME 与引用节标题约定稳定（main.ts/写字台树依赖）", () => {
	assert.equal(STORYLINE_FOLDER_NAME, "事件线");
	assert.ok(buildRefsSection(["x"]).startsWith("## 相关故事线"));
});

/** v0.4.32+ 实测样例：本地模型（loca-qwen4）阶段一草案把字段写成两列表格、章题带「（主角）」后缀 */
const TABLE_REPLY = [
	"# 书 · 故事流程",
	"",
	"## 事件线 · 陈辛培（主角）",
	"",
	"### L-001 灵慧值追查与制度反叛",
	"| 字段 | 内容 |",
	"|------|------|",
	"| **类型** | 主线 |",
	"| **主次** | 主 |",
	"| **关联人物** | 陈辛培、秦楚楚（宿主） |",
	"| **目标** | 保住工号、解决系统故障 |",
	"| **确认状态** | 待确认 |",
].join("\n");

void test("v0.4.32+ splitPlanOutput：章题人名剥括号注记（「陈辛培（主角）」→「陈辛培」）；裸名不变、剥空回落原名", () => {
	const split = splitPlanOutput(TABLE_REPLY);
	assert.equal(split.persons.length, 1);
	assert.equal(split.persons[0].name, "陈辛培");
	const plain = splitPlanOutput("## 事件线 · 顾衍\n\n### L-001 x\n- 类型：主线");
	assert.equal(plain.persons[0].name, "顾衍");
	const empty = splitPlanOutput("## 事件线 · （草案）\n正文");
	assert.equal(empty.persons[0].name, "（草案）");
});

void test("v0.4.32+ parseLineBlocks：表格行字段容错（「| **类型** | 主线 |」照样解析；列表行优先不变）", () => {
	const split = splitPlanOutput(TABLE_REPLY);
	const entries = parseLineBlocks(split.persons[0].body, 3, split.persons[0].name);
	assert.equal(entries.length, 1);
	assert.equal(entries[0].id, "L-001");
	assert.equal(entries[0].type, "主线");
	assert.deepEqual(entries[0].related, ["陈辛培", "秦楚楚（宿主）"]);
	assert.equal(entries[0].status, "待确认");
	// 列表行与表格行并存时各取各的（列表行优先）
	const mixed = "### L-002 x\n- 类型：暗线\n| **类型** | 主线 |";
	const mixedEntries = parseLineBlocks(mixed, 3, "甲");
	assert.equal(mixedEntries[0].type, "暗线");
});

// ---------- v0.4.35+ 保存路由容错（实测跑偏形态兜底：每次保存都按事件相关人物路由） ----------

/** 实测跑偏夹具（11:16《系统售后服务的苦恼》plain 误覆盖真实现场缩样）：口语话术前导＋每人章包 ```markdown 围栏、
 *  章题 H1 倒装「# 陈辛培 · 事件线」、线 H2、事件 H3、章末 H2「## 人物弧」、末围栏未闭合（模型输出截断） */
const DRIFT_REPLY = [
	"# 系统售后服务的苦恼 · 故事流程",
	"",
	"好的，以下是完整事件线文件。每人一个代码块，直接覆盖对应文件即可。",
	"",
	"```markdown",
	"# 陈辛培 · 事件线",
	"",
	"## L-001 追查灵慧值异常流失",
	"- 类型：主线",
	"- 关联人物：陈辛培、赵小棠",
	"- 确认状态：已确认",
	"",
	"### E-003 陈辛培晋升管理员",
	"- 级别：核心",
	"- 阻力：刑宪堂介入",
	"- 代价：被停职",
	"",
	"## 人物弧",
	"- A-001 陈辛培：从查案者到觉醒者（认知）",
	"```",
	"",
	"```markdown",
	"# 赵小棠 · 事件线",
	"",
	"## L-007 护短与信念重建",
	"- 类型：支线",
	"- 关联人物：赵小棠、陈辛培",
	"",
	"### S-007a 刑宪堂警告",
	"- 级别：日常",
	"- 阻力：调查叫停",
	"- 代价：人脉崩溃",
	"",
	"## 人物弧",
	"- A-007 赵小棠：从护短到立界（关系）",
].join("\n"); // 末围栏不闭合：按到文末处理

void test("v0.4.35+ splitPlanOutput：H1 倒装章题＋```markdown 围栏包裹（实测跑偏）——选择性拆围栏、级别归一化、不再 plain", () => {
	const split = splitPlanOutput(DRIFT_REPLY);
	assert.deepEqual(split.persons.map((p) => p.name), ["陈辛培", "赵小棠"]);
	assert.ok(split.preamble.includes("好的，以下是完整事件线文件"), "口语话术入 preamble（不落人物档）");
	const chen = split.persons[0].body;
	assert.ok(chen.includes("## 陈辛培 · 事件线"), "章题 H1→H2 归一化");
	assert.ok(chen.includes("### L-001 追查灵慧值异常流失"), "线 H2→### 归一化");
	assert.ok(chen.includes("#### E-003 陈辛培晋升管理员"), "事件 H3→#### 归一化");
	assert.ok(chen.includes("### 人物弧"), "章末 H2 人物弧归章内容（### 形态）");
	assert.ok(!chen.includes("```"), "围栏标记移除");
	assert.ok(!split.persons[1].body.includes("```"), "未闭合围栏同样移除");
	assert.equal(detectStoryFlowSaveMode(split), "person");
});

void test("v0.4.35+ buildPersonFile：跑偏章归一化后落盘形态与成功保存一致（## 线/### 事件/## 人物弧）", () => {
	const split = splitPlanOutput(DRIFT_REPLY);
	const file = buildPersonFile("陈辛培", split.persons[0].body, []);
	assert.ok(file.startsWith("# 陈辛培 · 事件线"));
	assert.ok(file.includes("## L-001 追查灵慧值异常流失"));
	assert.ok(file.includes("### E-003 陈辛培晋升管理员"));
	assert.ok(file.includes("## 人物弧"));
	assert.ok(!file.includes("```"));
	const parsed = parsePersonFile(file);
	assert.equal(parsed.name, "陈辛培");
	assert.deepEqual(parsed.entries.map((e) => e.id), ["L-001"]);
	assert.deepEqual(parsed.entries[0].related, ["陈辛培", "赵小棠"]);
});

void test("v0.4.35+ 选择性拆围栏闸门：ASCII 张力曲线围栏与占位符示例围栏原样不拆", () => {
	// ASCII 曲线围栏：区域内无线/事件标题 → 闸门不过 → 围栏保留
	const ascii = splitPlanOutput("## 事件线 · 甲\n\n```text\n   ╱╲　曲线\n  ╱　　╲\n```\n");
	assert.ok(ascii.persons[0].body.includes("```text"), "ASCII 围栏不拆");
	// 占位符示例围栏：人名「<人名>」不可信 → 不拆 → 判不出人物章 → plain（旧行为兜底）
	const example = splitPlanOutput("```markdown\n## 事件线 · <人名>\n### L-001 示例\n- 关联人物：某人\n```\n");
	assert.equal(example.persons.length, 0);
	assert.equal(detectStoryFlowSaveMode(example), "plain");
	assert.ok(example.preamble.includes("<人名>"));
});

void test("v0.4.35+ 人物章题宽容匹配：H1–H4、倒装词序、·/：分隔、加粗人名、尾注记都认；事件线总览/书名 H1 不误判", () => {
	const names = (text: string): string[] => splitPlanOutput(text).persons.map((p) => p.name);
	assert.deepEqual(names("# 甲 · 事件线\n"), ["甲"]);
	assert.deepEqual(names("## 甲 · 事件线\n"), ["甲"]);
	assert.deepEqual(names("#### 事件线：乙\n"), ["乙"]);
	assert.deepEqual(names("### 事件线·丙\n"), ["丙"]);
	assert.deepEqual(names("## 事件线 · **丁**\n"), ["丁"]);
	assert.deepEqual(names("## 戊 ・ 事件线（配角）\n"), ["戊"]);
	assert.deepEqual(names("## 事件线总览（自动生成：…）\n表"), []);
	assert.deepEqual(names("# 系统售后服务的苦恼 · 故事流程\n"), []);
});

void test("v0.4.35+ 孤儿线节路由：无人物章包裹的平铺 ## L-… 按关联人物首位可信名归人档；无关联人物留 main", () => {
	const split = splitPlanOutput([
		"# 书",
		"",
		"## L-001 甲线",
		"- 类型：主线",
		"- 关联人物：甲、乙",
		"",
		"### E-001 甲线事件",
		"- 阻力：R",
		"- 代价：C",
		"",
		"## L-002 乙线",
		"- 类型：暗线",
		"- 关联人物：乙",
		"",
		"## L-003 丙线",
		"- 类型：主线",
		"",
		"## 事件总表",
		"",
		"| ID |",
	].join("\n"));
	assert.deepEqual(split.persons.map((p) => p.name), ["甲", "乙"]);
	assert.deepEqual(split.main.map((s) => s.heading), ["L-003 丙线", "事件总表"], "无关联人物＝路由不出＝留 main（确认弹窗可见）");
	assert.ok(split.persons[0].body.includes("### L-001 甲线"));
	assert.ok(split.persons[0].body.includes("#### E-001 甲线事件"), "事件随线块归一化");
	assert.equal(detectStoryFlowSaveMode(split), "person");
	const plan = planStoryFlowSave("person", split, [], null);
	assert.equal(plan.personWrites.length, 2);
	const yi = plan.personWrites.find((w) => w.name === "乙");
	assert.ok(yi && yi.text.includes("## L-002 乙线"), "乙档含自己为主角的线");
	assert.ok(yi && yi.text.includes("[[事件线/甲#L-001 甲线]]"), "乙档收 L-001（关联人物）交叉引用");
});

void test("v0.4.35+ 孤儿线路由：关闭标记节之后的孤儿线追加进同名真实章（不产生第二个同名章互相覆盖）", () => {
	const split = splitPlanOutput([
		"# 书",
		"",
		"## 事件线 · 甲",
		"",
		"### L-001 甲线",
		"- 类型：主线",
		"- 关联人物：甲",
		"",
		"## 事件总表",
		"",
		"| ID |",
		"",
		"## L-005 甲的第二条线",
		"- 类型：主线",
		"- 关联人物：甲",
	].join("\n"));
	assert.equal(split.persons.length, 1);
	assert.equal(split.persons[0].name, "甲");
	assert.ok(split.persons[0].body.includes("### L-001 甲线"));
	assert.ok(split.persons[0].body.includes("### L-005 甲的第二条线"), "孤儿线追加进真实章（级别归一 ###）");
	const entries = parseLineBlocks(split.persons[0].body, 3, "甲");
	assert.deepEqual(entries.map((e) => e.id), ["L-001", "L-005"]);
});

void test("v0.4.35+ sanitizeMainPersonChapters：历史 plain 误覆盖的内联人物章按重建人名移除；其余内容原样保留", () => {
	const dirty = [
		"# 系统售后服务的苦恼 · 故事流程",
		"",
		"好的，以下是完整事件线文件。",
		"",
		"```markdown",
		"# 陈辛培 · 事件线",
		"",
		"## L-001 追查",
		"- 关联人物：陈辛培",
		"```",
		"",
		"```markdown",
		"# 赵小棠 · 事件线",
		"",
		"## L-007 护短",
		"- 关联人物：赵小棠",
		"```",
		"",
		"## 事件总表",
		"",
		"| ID |",
	].join("\n");
	const cleaned = sanitizeMainPersonChapters(dirty, new Set(["陈辛培"]));
	assert.ok(!cleaned.includes("陈辛培 · 事件线"), "重建者内联章整章移除");
	assert.ok(!cleaned.includes("L-001 追查"), "章内容（已写入人物档）随章移除");
	assert.ok(cleaned.includes("赵小棠 · 事件线"), "非重建者内联章保留");
	assert.ok(cleaned.includes("## 事件总表"), "关系章节保留");
	assert.ok(cleaned.includes("好的，以下是完整事件线文件。"), "前言保留");
	// 关闭标记 H2＝移除终止符：其后内容不误删
	const noFence = "# 书\n\n# 甲 · 事件线\n\n## L-001 x\n\n## 事件总表\n\n| ID |\n";
	const cleaned2 = sanitizeMainPersonChapters(noFence, new Set(["甲"]));
	assert.ok(!cleaned2.includes("L-001 x"));
	assert.ok(cleaned2.includes("## 事件总表"));
	assert.ok(cleaned2.includes("| ID |"));
	// 空 dropNames＝原样返回
	assert.equal(sanitizeMainPersonChapters(dirty, new Set()), dirty);
});

void test("v0.4.35+ planStoryFlowSave person：历史 plain 污染的主文档保存时一次净化（内联章移除＋总览重建）", () => {
	const split = splitPlanOutput(DRIFT_REPLY);
	const dirty = [
		"# 系统售后服务的苦恼 · 故事流程",
		"",
		"```markdown",
		"# 陈辛培 · 事件线",
		"",
		"## L-001 追查",
		"- 关联人物：陈辛培",
		"```",
		"",
		"## 事件总表",
		"",
		"| ID |",
	].join("\n");
	const plan = planStoryFlowSave("person", split, [], dirty);
	assert.ok(plan.mainText != null);
	const main = plan.mainText;
	assert.ok(!main.includes("· 事件线"), "内联人物章已净化（总览表题头＝事件线总览、不含「· 事件线」）");
	assert.ok(main.includes("| L-001 |"), "总览表重建（陈辛培线）");
	assert.ok(main.includes("| L-007 |"), "总览表重建（赵小棠线）");
	assert.ok(main.includes("## 事件总表"), "现存关系章节保留");
	assert.equal(plan.personWrites.length, 2);
});