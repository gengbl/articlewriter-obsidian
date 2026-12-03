import test from "node:test";
import assert from "node:assert/strict";

import { DEFAULT_SKILLS, PLOT_TIMELINE_RULE_LINES_V1, PLOT_TIMELINE_RULE_LINES_V2, TENSION_TOOLBOX_TAIL, TIMELINE_HIERARCHY_BULLET_V1, TIMELINE_HIERARCHY_BULLET_V2, TIMELINE_SKELETON_BLOCK_V2, TIMELINE_TEMPLATE_CONTENT_SECTION } from "./skills_default";
import { TIMELINE_TEMPLATE_SKILL_LABEL, TIMELINE_TEMPLATE_SKILL_NAME } from "./plugin_config"; // v0.4.14+：时间线模板住 系统提示词/（代码自动加载区），键＝路径、块头＝基名
import { renderInspirationBody } from "./inspiration"; // v0.4.3+ 灵感工具包：内置「灵感模板」技能与渲染器的口径一致性
import { parseTimelines } from "./md_docs";
import { parseBannedWordsMd, findAiWordHits } from "./banned_words"; // v0.4.15+ 内置禁用词清单：条目格式与变体正则可编译性自检
import { buildTimelineGenPrompt, stripPromptBlock, timelineHierarchyRuleSignal } from "./prompts";

void test("v0.4.15+ 内置禁用词清单含「套路化动作词」「套路化句式」两组，变体正则全部可编译且能命中样本", () => {
	const data = parseBannedWordsMd(DEFAULT_SKILLS["网文高频禁用词清单"] ?? "");
	for (const group of ["套路化动作词", "套路化句式"]) {
		assert.ok((data.words[group] ?? []).length >= 9, `组 ${group} 应至少 9 条`);
	}
	// 带省略号的句式词条（「不是……而是……」）词表逐字匹配不到正文＝必须另有变体正则兜住
	for (const frag of ["而?是", "只有", "没有回答", "愣了?一下", "顿了顿", "一下、两下、三下", "更重要的是", "真正的问题在于"]) {
		assert.ok(data.patterns.some((p) => p.re.source.includes(frag)), `缺少变体正则片段：${frag}`);
	}
	const hits = findAiWordHits("他眉头紧皱，深吸一口气，攥紧拳头。她没有回答，只是把杯子放下。更重要的是，真正的问题在于没人肯说。", data);
	for (const w of ["眉头紧皱", "深吸一口气", "攥紧拳头", "更重要的是", "真正的问题在于"]) {
		assert.ok(hits.some((h) => h.word === w || h.word.includes(w)), `样本句未命中：${w}`);
	}
	assert.ok(hits.some((h) => h.word.includes("她没有回答")), "沉默套话应命中");
});

void test("张力工具箱 skill carries the merged tension-rules sections", () => {
	const toolbox = DEFAULT_SKILLS["张力工具箱"] ?? "";
	assert.ok(toolbox.startsWith("# 张力工具箱\n"));
	// 合并版＝原 A–G 手法 + 张力规则独有的「节奏控制」与「用法建议」（旧 TENSION_RULES.md / 书级《张力规则.md》并入）
	for (const heading of ["### A. 赌注升级", "### B. 时间压力", "### C. 盟友变数", "### D. 两难选择", "### E. 悬念反转", "### F. 章末钩子", "### G. 反派塑造", "### H. 节奏控制", "### 用法建议"]) {
		assert.ok(toolbox.includes(heading), `missing heading: ${heading}`);
	}
	assert.ok(toolbox.endsWith(TENSION_TOOLBOX_TAIL), "内置合并版应以 TENSION_TOOLBOX_TAIL 收尾（存量文件补齐与播种共用同一事实源）");
});

void test("张力规则旧条目在合并版里逐条留存", () => {
	const toolbox = DEFAULT_SKILLS["张力工具箱"] ?? "";
	// 旧《张力规则.md》七、节奏控制三条＋用法建议（其余 27 条与 A–G 逐字相同，不重复断言）
	for (const line of ["三章一小紧，十章一大紧", "高潮前让主角失去最重要的东西", "让主角的最低点发生在他最自信的时候", "贯穿全书要用：", "中期轮换用盟友变数类手法", "高潮前把两难选择类手法连着用", "每章必用："]) {
		assert.ok(toolbox.includes(line), `missing merged line: ${line}`);
	}
	// 追加到用户改写过的精简版也不指空：用法建议一律用手法名、不用 A1/F5 之类段落编号
	assert.ok(!/（A\d|（F\d|第\d+条/.test(TENSION_TOOLBOX_TAIL));
});

void test("内置「灵感模板」技能与灵感工具包渲染口径一致：正文不含一二级标题、占位符全替换", () => {
	const tpl = DEFAULT_SKILLS["灵感模板"] ?? "";
	assert.ok(tpl.startsWith("# 灵感模板\n"), "SKILLS/灵感模板.md 播种文本以 H1 开头（渲染时丢弃）");
	const body = renderInspirationBody(tpl, { name: "雨夜追凶", date: "2026-11-16" });
	assert.ok(body.trim(), "内置模板要渲染出非空正文（新增灵感不该写出只有标题的空块）");
	assert.ok(!/^#{1,2}\s/m.test(body), "模板正文里不能有一/二级标题——灵感块的 ## 边界会被破坏（渲染器也会降为 ###）");
	assert.ok(!body.includes("<!--") && !body.includes("{{"), "技能头注释不进块、占位符全部替换");
	assert.ok(body.includes("雨夜追凶"), "{{name}} 由插件替换（日期已经写在块标题里，模板正文不必重复）");
});

void test("v0.4.13+ 内置「时间线模板」技能：骨架/字段口径/示例齐全，且完整示例能被时间线面板解析器 parseTimelines 读出事件（v0.4.18+ 示例含 ### 子事件）", () => {
	const tpl = DEFAULT_SKILLS[TIMELINE_TEMPLATE_SKILL_NAME] ?? ""; // v0.4.14+ 键＝`系统提示词/时间线模板`
	assert.ok(tpl.startsWith(`# ${TIMELINE_TEMPLATE_SKILL_LABEL}\n`), "SKILLS/系统提示词/时间线模板.md 播种文本以 H1 开头（注入时剥除）");
	for (const marker of ["## 文档骨架", "## 字段口径", "## 内容硬要求", "## 完整示例", "- 人物：", "- 详情：", "- 影响：", "- 关联：", "禁止手写「- 完成：」"]) {
		assert.ok(tpl.includes(marker), `missing: ${marker}`);
	}
	assert.ok(tpl.includes(TIMELINE_TEMPLATE_CONTENT_SECTION.trim()), "「## 内容硬要求」段与事实源 TIMELINE_TEMPLATE_CONTENT_SECTION 逐字一致（播种与存量补齐同一事实源）");
	assert.ok(tpl.includes("事件数量与覆盖：缺省 30–40 个大事件"), "数量/覆盖要求已迁进技能「内容硬要求」bullet（存量按条补齐的颗粒度）");
	const entries = parseTimelines(tpl.slice(tpl.indexOf("## 完整示例")));
	assert.equal(entries.length, 4, "示例＝2 条大事件＋2 条 ### 小事件＝面板解析器读得懂（模板与 parseTimelines 口径不脱节）");
	assert.equal(entries[0].title, "黑市陷阱");
	assert.deepEqual(entries[0].chars, ["程野", "姜叙"]);
	assert.ok(entries[0].desc && entries[0].impact, "详情/影响必备");
	assert.ok((entries[1].related ?? []).includes("黑市陷阱"), "关联按事件名互引");
	// v0.4.18+ 核心回归钉：样例必须自己示范层级（旧版示例只有 ## 大事件＝样例在教模型平铺→要求拆分的书首轮必被层级闸门打回）
	assert.deepEqual(entries.filter((e) => e.level === 3).map((e) => e.title), ["假片段入市", "检修井踩点"], "完整示例含 ### 子事件（层级写法的正面样例）");
	assert.ok(entries.every((e) => e.time === 120), "示例子事件时间点落在父事件范围内（同一纪年基准）");
	assert.ok(tpl.includes(TIMELINE_HIERARCHY_BULLET_V2) && !tpl.includes(TIMELINE_HIERARCHY_BULLET_V1), "「层级」条款＝V2（不再写「只在确有分级必要时才用」）");
	assert.ok(tpl.includes(TIMELINE_SKELETON_BLOCK_V2) && tpl.includes("### <时间点> <小事件名>"), "文档骨架里也示范 ### 写法（不只完整示例一处）");
});

void test("v0.4.18+ 内置「情节推进」不再重复时间线拆分口径（唯一展开＝时间线模板＋用户时间线规则技能），V1 锚点逐字保留供存量换代", () => {
	const plot = DEFAULT_SKILLS["情节推进"] ?? "";
	assert.ok(plot.includes(PLOT_TIMELINE_RULE_LINES_V2), "现值＝V2 引用式条款");
	assert.ok(!plot.includes(PLOT_TIMELINE_RULE_LINES_V1), "旧「必须把大事件拆分成小事件」两条已撤出内置");
	// V1 常量必须与换代前的盘上文本逐字一致，否则 upgradePlotTimelineRuleSkill 的锚点永远打不中
	assert.ok(PLOT_TIMELINE_RULE_LINES_V1.includes("生成时间线按大小事件约束生成包含关系") && PLOT_TIMELINE_RULE_LINES_V1.includes("必须把大事件拆分成小事件放到时间线中"), "V1 锚点内容不可改动");
});

void test("v0.4.13+ 时间线生成提示词显式引用【技能 · 时间线模板】（格式细则唯一载体＝技能文件，内联只留简版硬口径）", () => {
	const p = buildTimelineGenPrompt({ bookTitle: "测试书", contextDocs: "\n【技能 · 时间线模板】\n文档骨架…" });
	assert.ok(p.includes("严格照上面【技能 · 时间线模板】的文档骨架"), "指令应指向注入的模板块");
	assert.ok(p.includes("以技能要求为准") && p.includes("必须逐条落实"), "各【技能 · 】块＝内容/结构硬约束且优先级高于内联格式项（用户规则被「不为凑层级而拆」压制的问题修复）");
	assert.ok(p.includes("技能要求明确规定大事件必须拆分为小事件/旁支事件时"), "层级规则不再与技能的拆分要求冲突");
	assert.ok(!p.includes("禁止靠巧合推动剧情") && !p.includes("赌注与代价随时间轴逐步抬升"), "内容/质量类规则（旧内联 5–8）已迁出内联＝唯一载体在时间线模板技能「## 内容硬要求」段");
	assert.ok(p.includes("5. 只输出《时间线》正文本身"), "内联只剩格式项（1–4＋收尾重编号为 5）");
	assert.ok(p.includes("事件数量与须覆盖的节点见上面【技能 · 时间线模板】的「内容硬要求」"), "数量/覆盖（旧内联 1 的数量部分）指向技能段＝唯一事实源");
	const q = buildTimelineGenPrompt({ bookTitle: "测试书", contextDocs: "\n【世界观设定】\n灵气枯竭。" }); // 技能文件被删＝块缺席
	assert.ok(!q.includes("【技能 · 时间线模板】"), "模板块缺席时不出现悬空指涉（内联简版硬口径兜底）");
	assert.ok(q.includes("缺省 30–40 个大事件，须覆盖开篇激励事件"), "块缺席时数量/覆盖回落仍内联（保底不跑偏）");
	const r = buildTimelineGenPrompt({ bookTitle: "测试书", contextDocs: "\n【技能 · 时间线生成规则】\n必须把大事件拆分成小事件放到时间线中", requireHierarchy: true });
	assert.ok(r.includes("每个 ## 大事件下面都要有 ### 小事件") && r.includes("技能没规定条数就拆 2–4 条") && r.includes("没有任何 ### 子事件＝失败输出"), "技能拆分信号开＝内联层级项写成硬性拆分＋条数口径（旧「至少有一条」与用户技能的「3–4 件」对不上）");
	assert.ok(!r.includes("不为凑层级而拆"), "信号开时不再出现软缺省措辞");
	assert.ok(q.includes("「- 人物：」「- 详情：」「- 影响：」「- 关联：」"), "缺席时简版格式硬口径仍在");
});


void test("v0.4.18+ 层级拆分信号只认用户技能：内置时间线模板自身含「小事件／拆分」＝信号必须先剥掉模板块，否则任何书都被强制分级", () => {
	const tplBlock = `【技能 · ${TIMELINE_TEMPLATE_SKILL_LABEL}】\n${DEFAULT_SKILLS[TIMELINE_TEMPLATE_SKILL_NAME] ?? ""}`;
	assert.ok(/拆分|小事件/.test(tplBlock), "前提：模板文本自身含信号词（这正是必须剥离的原因）");
	assert.equal(timelineHierarchyRuleSignal(`【书籍信息】\n书名\n${tplBlock}`), false, "只有模板＝不要求拆分（旧写法在这里恒真＝首轮平铺被打回的根源之一）");
	assert.equal(timelineHierarchyRuleSignal(`【书籍信息】\n书名\n${tplBlock}\n【技能 · 时间线生成规则】\n必须把大事件拆分成 3-4 件小事件`), true, "用户规则技能在场＝要求拆分");
	assert.ok(stripPromptBlock(tplBlock, `【技能 · ${TIMELINE_TEMPLATE_SKILL_LABEL}】`).length < tplBlock.length);
});
