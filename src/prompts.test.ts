import test from "node:test";
import assert from "node:assert/strict";

import { DEFAULT_SKILLS } from "./skills_default";
import { TIMELINE_HIERARCHY_BULLET_HARD, TIMELINE_HIERARCHY_BULLET_V1, TIMELINE_HIERARCHY_BULLET_V2 } from "./skills_default";
import { hardTimelineHierarchyText, stripPromptBlock, TIMELINE_FIX_NOTE_HIERARCHY_V1, TIMELINE_FIX_NOTE_HIERARCHY_V2 } from "./prompts";
import { applyWordRangeVars, buildBookOutlineContinuePrompt, buildBookOutlineExtendPrompt, buildBookOutlineGenPrompt, buildChapterOutlineExpandPrompt, buildChapterPrompt, buildContinuePrompt, buildPlanningGuideContinuePrompt, buildPlanningGuidePrompt, buildReviewPrompt, buildRewritePrompt, buildStoryTypeSystemPrompt, buildTimelineGenPrompt, buildVolOutlineChapterPrompt, buildVolOutlineDesignPrompt, buildWorldviewGenPrompt, buildChapterRefFixPrompt, CHAPTER_OUTLINE_EXPAND_SYSTEM_PROMPT, CHAPTER_REF_BAN, findChapterRefLeaks, findChapterRefSentences, fixChapterRefs, parseChapterWithSummary, wordTargetHint, withSharedContextPrefix, CHAT_TOOL_RULES_CLAUSE_V1, CHAT_TOOL_RULES_CLAUSE_V2, CHAT_TOOL_RULES_CLAUSE_V3, CHAT_TOOL_RULES_CLAUSE_V4, CHAT_TOOL_RULES_HEAD, CHAT_TOOL_RULES_HEAD_V1, STORY_FLOW_PLAN_EVENT_GROUNDING, STORY_FLOW_PLAN_EVENT_GUIDE_CLAUSE, STORY_FLOW_PLAN_EXTEND_ANCHOR, STORY_FLOW_PLAN_EXTEND_CLAUSE, STORY_FLOW_PLAN_EXTEND_CLAUSE_V1, STORY_FLOW_PLAN_NO_FLOW_CLAUSE, STORY_FLOW_PLAN_OUTPUT_DOC_V2, STORY_FLOW_PLAN_OUTPUT_DOC_V3, STORY_FLOW_PLAN_OUTPUT_DOC_V4, STORY_FLOW_PLAN_PATCH_ANCHOR, STORY_FLOW_PLAN_PATCH_CLAUSE, STORY_FLOW_PLAN_STAGE2_OPEN_V1, STORY_FLOW_PLAN_STORY_DESIGN_CLAUSE, TENSION_FIX_NOTE_EVENT_FIELD_V1, TENSION_FIX_NOTE_EVENT_FIELD_V2, TASK_PROMPTS, CHAT_PATCH_CLAUSE, STORY_FLOW_PLAN_PATCH_CLAUSE_V1, STORY_FLOW_PLAN_PATCH_CLAUSE_V2 } from "./prompts";

void test("default seeded skills preserve every opt-in skill extracted from hardcoded prompts", () => {
	assert.ok(DEFAULT_SKILLS["编写类型与格式规则"], "story type skill must be seeded by default");
	assert.ok(DEFAULT_SKILLS["章节写作指导"], "chapter task skill must be seeded by default");
	assert.match(DEFAULT_SKILLS["编写类型与格式规则"] ?? "", /【编写类型确认】/);
	assert.match(DEFAULT_SKILLS["章节写作指导"] ?? "", /若大纲含「升级反转」/);
	assert.match(DEFAULT_SKILLS["章节写作指导"] ?? "", /^1\. /m); // v0.4.3+ 固定条文序号从 1 起（单独装配块；主清单 1–4 条由代码生成）
	assert.doesNotMatch(DEFAULT_SKILLS["章节写作指导"] ?? "", /\{\{outline_ref_clause\}\}|\{\{chapter_ref_ban\}\}/, "种子只含固定文字条文、不带动态占位符");
});

void test("genre / writing-style skill folders are seeded and override the hardcoded type template", () => {
	assert.ok(DEFAULT_SKILLS["题材/玄幻仙侠"], "genre folder skill must be seeded");
	assert.ok(DEFAULT_SKILLS["编写类型/网文小说"], "writing-style folder skill must be seeded");
	const prompt = buildStoryTypeSystemPrompt({
		storyType: "网文小说",
		storyTypeSkillBlock: "【编写类型 · 网文小说】\nSKILL_TYPE",
		genreSkillBlock: "【题材 · 玄幻仙侠】\nSKILL_GENRE",
	});
	assert.match(prompt, /SKILL_TYPE/);
	assert.match(prompt, /SKILL_GENRE/);
	assert.doesNotMatch(prompt, /请严格按网络小说的格式与风格创作/, "skill block should replace the hardcoded STORY_TYPES template");
});

void test("strictCurrentOutlineOnly keeps the prompt anchored to the current volume outline only", () => {
	const prompt = buildVolOutlineChapterPrompt({
		targetVolumeName: "第2卷",
		chapterCount: 3,
		strictCurrentOutlineOnly: true,
		chapterNum: 1,
		contextDocs: "\n【当前大纲来源（本次拆分/写作依据）】\n卷2大纲：主角潜入学院，寻找失踪的钥匙。",
	});

	assert.match(prompt, /【当前大纲来源（本次拆分\/写作依据）】/);
	assert.doesNotMatch(prompt, /【全书大纲】/);
	assert.doesNotMatch(prompt, /【前一卷卷大纲 · 仅参考】/);
	assert.doesNotMatch(prompt, /【目标卷现有大纲 · /);
	assert.match(prompt, /本轮拆分必须严格以【当前大纲来源】这一份当前卷大纲为唯一依据/);
	assert.match(prompt, /当前卷大纲/);
	// v0.4.3+ 前缀缓存友好排序：上下文在前、指令压后（逐章变化的内容排在末尾才可复用上下文稳定段）
	assert.ok(prompt.indexOf("【当前大纲来源（本次拆分/写作依据）】") < prompt.indexOf("生成「第2卷」"));
});

void test("chapter outline expansion prompt: 1/4 length target + hard cap, fixed three-part structure, prev-outline block", () => {
	// v0.4.3+：从大纲生成章节的章大纲扩展——输入＝卷大纲拆出的该章段落，输出＝完整章大纲（长度＝该章正文目标字数 1/4）
	// v0.4.39+：篇幅改硬约束——上限数字进要求清单＋全文末尾重申
	const prompt = buildChapterOutlineExpandPrompt({
		chapterNum: 3,
		chapterTitle: "修不完的系统",
		outlineText: "主角接单去修系统。",
		chapterWords: 4000,
		targetWords: 1000,
		capWords: 1300,
		contextDocs: "\n【当前大纲来源（本次拆分/写作依据）】\n第3章：主角接单去修系统。",
		prevOutlines: "第2章 试探\n- 本章目标：试探系统边界",
	});
	assert.match(prompt, /第3章《修不完的系统》/);
	assert.match(prompt, /篇幅硬约束：本章正文目标约 4000 字（书级 word_range 中值），章大纲长度＝其 1\/4≈1000 字、全文绝不超过 1300 字/);
	assert.match(prompt, /【篇幅硬约束·最后重申】《章节大纲》正文（不含人物附录 JSON）不得超过 1300 字，建议 1000 字左右/);
	assert.match(prompt, /- 本章目标：/);
	assert.match(prompt, /- 情节要点：/);
	assert.match(prompt, /3–6 条/);
	assert.match(prompt, /【前文已定稿的相邻章大纲/);
	assert.match(prompt, /【当前大纲来源（本次拆分\/写作依据）】/);
	// v0.4.3+ 前缀缓存友好排序：共享上下文在最前、逐章指令压后（相邻章扩展请求才能复用上下文稳定段）
	const ctxAt = prompt.indexOf("【当前大纲来源（本次拆分/写作依据）】");
	const instrAt = prompt.indexOf("请把上面这段卷大纲里第3章");
	assert.ok(ctxAt >= 0 && instrAt > ctxAt, "上下文块必须排在「请把…扩写成…」指令之前");
	assert.ok(prompt.indexOf("【前文已定稿的相邻章大纲") > instrAt, "逐章变化的前章大纲仍排在指令之后");
	// v0.4.39+ 篇幅重申压全文最末（局部模型对中段指令跟随弱，末尾重申才生效）
	assert.ok(prompt.lastIndexOf("【篇幅硬约束·最后重申】") > prompt.indexOf("【前文已定稿的相邻章大纲"), "篇幅硬约束重申必须排在最后");
	assert.match(CHAPTER_OUTLINE_EXPAND_SYSTEM_PROMPT, /忠实/);
	assert.match(CHAPTER_OUTLINE_EXPAND_SYSTEM_PROMPT, /六条硬标准/);
	assert.match(CHAPTER_OUTLINE_EXPAND_SYSTEM_PROMPT, /篇幅——严格执行用户消息给定的字数上限/);
});

void test("chapter outline expansion prompt: 上下文缺【当前大纲来源】时仍附上本段原文（引用清单配置缺失兜底）", () => {
	const prompt = buildChapterOutlineExpandPrompt({
		chapterNum: 4,
		outlineText: "主角在码头与旧友重逢。",
		chapterWords: 3500,
		targetWords: 875,
		capWords: 1138,
		contextDocs: "【书籍信息】\n书名：测试书",
	});
	assert.match(prompt, /【本章原始段落 · 待扩写】\n主角在码头与旧友重逢。/);
	assert.ok(prompt.indexOf("【书籍信息】") < prompt.indexOf("【本章原始段落 · 待扩写】"));
	// 上下文已含原文时不重复附（避免双份注入）
	const dup = buildChapterOutlineExpandPrompt({
		chapterNum: 4,
		outlineText: "主角在码头与旧友重逢。",
		chapterWords: 3500,
		targetWords: 875,
		capWords: 1138,
		contextDocs: "【当前大纲来源（本次拆分/写作依据）】\n主角在码头与旧友重逢。",
	});
	assert.doesNotMatch(dup, /【本章原始段落 · 待扩写】/);
});

void test("chapter outline expansion prompt: castAppendix 追加人物/关系附录要求，默认不追加", () => {
	const base = {
		chapterNum: 3,
		chapterTitle: "修不完的系统",
		outlineText: "主角接单去修系统。",
		chapterWords: 4000,
		targetWords: 1000,
		capWords: 1300,
	};
	const withCast = buildChapterOutlineExpandPrompt({ ...base, castAppendix: true, knownNames: ["甲", "乙"] });
	assert.match(withCast, /【人物与关系附录（硬性要求，必须输出）】/);
	assert.match(withCast, /===人物关系附录===/);
	assert.match(withCast, /已知规范人名（务必沿用同一写法）：甲、乙/);
	const plain = buildChapterOutlineExpandPrompt(base);
	assert.doesNotMatch(plain, /人物与关系附录/);
});

void test("non-strict mode still includes broader context for normal generation", () => {
	const prompt = buildVolOutlineChapterPrompt({
		targetVolumeName: "第2卷",
		chapterCount: 2,
		chapterNum: 1,
		contextDocs: "\n【当前大纲来源（本次拆分/写作依据）】\n卷2大纲：主角潜入学院，寻找失踪的钥匙。\n\n【全书大纲】\n全书主线：主角要去完成大反派任务。\n\n【前一卷卷大纲 · 仅参考】\n上一卷：主角刚离开都市。",
	});

	assert.match(prompt, /【全书大纲】/);
	assert.match(prompt, /【前一卷卷大纲 · 仅参考】/);
	assert.doesNotMatch(prompt, /【目标卷现有大纲 · /); // 目标文档不进生成提示词（回归护栏）
});

void test("vol outline chapter prompt never injects existing-chapter anchor blocks", () => {
	const base = {
		targetVolumeName: "第2卷",
		chapterCount: 5,
		chapterNum: 3,
		supplementMode: true,
		contextDocs: "\n【当前大纲来源（本次拆分/写作依据）】\n卷2大纲：主角潜入学院，寻找失踪的钥匙。",
	};
	const prompt = buildVolOutlineChapterPrompt(base);
	// 回归护栏：已有章节一律不进大纲提示词（补全/继续模式亦然），只依据世界观＋策划指南等既定事实
	assert.doesNotMatch(prompt, /【前序已有章 · 衔接参考】/);
	assert.doesNotMatch(prompt, /【后续已有章 · 衔接参考】/);
	assert.doesNotMatch(prompt, /【本卷最近已有章 · 衔接参考】/);
	assert.doesNotMatch(prompt, /【目标卷现有大纲 · /);
});

void test("book outline extend prompt never injects last volume declaration anchor", () => {
	const base = { flatMode: false, chapterCount: 10, fromVolume: 3, toVolume: 5 };
	const prompt = buildBookOutlineExtendPrompt(base);
	// 回归护栏：续写不再注入最后一卷声明锚点，接续依据世界观＋策划指南等既定事实
	assert.doesNotMatch(prompt, /【最后一卷声明 · 衔接锚点】/);
});

void test("book outline gen prompt (volume mode) plans by volume, no chapter markers or ranges", () => {
	const prompt = buildBookOutlineGenPrompt({ flatMode: false, chapterCount: 40, volumeCount: 3 });
	assert.match(prompt, /恰好 3 卷/);
	assert.match(prompt, /## 第X卷·卷名/);
	assert.match(prompt, /- 第X卷·卷名：一句话定位/);
	// 卷级规划不含章号区间注记、不写逐章标记
	assert.doesNotMatch(prompt, /（第A-B章）/);
	assert.match(prompt, /不写逐章标记/);
});

// ---------- v0.4.3+ 全族提示词排序护栏：上下文在前、逐次易变段居中、指令压尾 ----------

void test("all contextDocs builders put shared context before the instruction block (prefix-cache reuse)", () => {
	const ctx = "\n【书籍信息】\n书名：测试书\n\n【世界观设定】\n灵气枯竭。";
	const cases: Array<[string, string, string]> = [
		// [名称, prompt, 指令块里独有的字样]
		["vol-design", buildVolOutlineDesignPrompt({ targetVolumeName: "第1卷", chapterCount: 12, contextDocs: ctx }), "生成【卷设计】段"],
		["vol-chapter", buildVolOutlineChapterPrompt({ targetVolumeName: "第1卷", chapterCount: 12, chapterNum: 2, contextDocs: ctx }), "章节小节"],
		["chapter-expand", buildChapterOutlineExpandPrompt({ chapterNum: 2, outlineText: "第2章：主角进城。", chapterWords: 4000, targetWords: 1000, capWords: 1300, contextDocs: ctx }), "扩写成可直接指导正文写作"],
		["book-gen", buildBookOutlineGenPrompt({ flatMode: true, chapterCount: 20, contextDocs: ctx }), "生成一份恰好 20 章的书级大纲"],
		["book-continue", buildBookOutlineContinuePrompt({ flatMode: true, chapterCount: 20, contextDocs: ctx, fromChapter: 11, toChapter: 20, bookDesign: "设计", previousChapters: "第10章 …" }), "请继续为本书生成书级大纲的指定章节区间"],
		["book-extend", buildBookOutlineExtendPrompt({ flatMode: false, chapterCount: 0, volumeCount: 5, contextDocs: ctx, fromVolume: 3, toVolume: 5 }), "只追加第 3 卷至第 5 卷"],
		["planning-guide", buildPlanningGuidePrompt({ bookTitle: "测试书", contextDocs: ctx }), "生成一份《策划指南》"],
		["planning-guide-continue", buildPlanningGuideContinuePrompt({ bookTitle: "测试书", contextDocs: ctx }, "一、全书主线\n…", ["二、大事件序列"]), "从截断处继续把《策划指南》写完整"],
		["timeline", buildTimelineGenPrompt({ bookTitle: "测试书", contextDocs: ctx }), "生成一份《时间线》"],
		["worldview", buildWorldviewGenPrompt({ bookTitle: "测试书", premise: "一句话设定", contextDocs: ctx }), "生成一份《世界观》"],
		["review", buildReviewPrompt({ chapterNum: 3, context: ctx, bridge: {}, chapterContent: "正文…" }), "请以全局视角审阅小说第3章"],
	];
	for (const [name, prompt, marker] of cases) {
		const ctxAt = prompt.indexOf("【书籍信息】");
		const instrAt = prompt.indexOf(marker);
		assert.ok(ctxAt >= 0, `${name}: 上下文块必须注入`);
		assert.ok(instrAt > ctxAt, `${name}: 指令块必须排在共享上下文之后（否则前缀缓存逐次分叉）`);
	}
});

void test("write / continue / rewrite share the exact writing-context head (cross-command prefix reuse)", () => {
	const context = "【书籍信息】\n书名：测试书\n\n【世界观设定】\n灵气枯竭。";
	const write = buildChapterPrompt({
		chapterNum: 1, chapterKey: "1", context, chapterOutlineRaw: "- 本章目标：进城", wordRange: [2000, 3000],
		prevOutlines: [], storyType: "玄幻",
	});
	const cont = buildContinuePrompt({
		chapterNum: 1, chapterKey: "1", context, chapterOutlineRaw: "- 本章目标：进城", wordRange: [2000, 3000],
		prevOutlines: [], existingContent: "已有正文…", globalOutlineRaw: "",
	});
	const rewrite = buildRewritePrompt({
		chapterNum: 1, context, bridge: {}, oldContent: "原正文…", wordRange: [2000, 3000],
	});
	const head = `以下是写作上下文：\n${context}`;
	for (const [name, prompt] of [["write", write.prompt], ["continue", cont.prompt], ["rewrite", rewrite]] as Array<[string, string]>) {
		assert.ok(prompt.startsWith(`\n${head}`), `${name}: 必须与写作族共用同一上下文头，实际开头：${prompt.slice(0, 40)}`);
	}
});

void test("去AI味 前缀复用：清洗请求与刚发出的章节请求共享同一整段前缀（连续编写逐章不断链）", () => {
	const context = "【书籍信息】\n书名：测试书\n\n【世界观设定】\n灵气枯竭之后的修真界，宗门以灵石配额制维系统治。".repeat(20);
	const write = buildChapterPrompt({
		chapterNum: 1, chapterKey: "1", context, chapterOutlineRaw: "- 本章目标：进城", wordRange: [2000, 3000],
		prevOutlines: [], storyType: "玄幻",
	}).prompt;
	const clean = withSharedContextPrefix(context, "请把下面标出的句子改写成更口语的说法，只输出改写结果：\n原文片段…");
	const ctxEnd = write.indexOf(context) + context.length;
	assert.ok(ctxEnd > 600, "上下文要够长才有复用价值（cachePin 的 ≥600 字符门槛）");
	assert.ok(clean.startsWith(write.slice(0, ctxEnd)), "清洗请求必须逐字包含章节请求的「上下文头＋整段上下文」，否则引擎按公共前缀复用时断链");
	assert.ok(clean.indexOf("请把下面标出的句子") > ctxEnd, "清洗指令必须排在上下文之后（钉点落在上下文结束处才有效）");
	assert.match(clean, /不要改写|不要复述/, "要显式禁止模型改写/复述上下文段");
});

// ---------- v0.2.21+ 写作命令「正文＋<SUMMARY> 块」解析与提示词协议 ----------

void test("parseChapterWithSummary extracts trailing summary block and keeps body", () => {
	const raw = "主角走进学院，夜色正浓。\n\n<SUMMARY>\n关键情节：主角进入学院。\n人物状态：警惕。\n伏笔：地下室的门。\n</SUMMARY>";
	const parsed = parseChapterWithSummary(raw);
	assert.equal(parsed.summary, "关键情节：主角进入学院。\n人物状态：警惕。\n伏笔：地下室的门。");
	assert.equal(parsed.body, "主角走进学院，夜色正浓。");
});

void test("parseChapterWithSummary treats whole text as body when no complete block", () => {
	const parsed = parseChapterWithSummary("只有正文，没有任何标记。");
	assert.equal(parsed.summary, null);
	assert.equal(parsed.body, "只有正文，没有任何标记。");
});

void test("parseChapterWithSummary tolerates reversed order by taking the longer side as body", () => {
	const raw = "<SUMMARY>\n摘要内容。\n</SUMMARY>\n\n这是写在前面的正文，比摘要长得多，所以会被判定为正文一侧。";
	const parsed = parseChapterWithSummary(raw);
	assert.equal(parsed.summary, "摘要内容。");
	assert.match(parsed.body, /这是写在前面的正文/);
});

void test("parseChapterWithSummary backtracks over an empty last block to an earlier one", () => {
	const raw = "这是一段足够长的正文文本，主角进入学院并遭遇危机，随后决定深入调查真相。\n<SUMMARY>\n关键情节。\n</SUMMARY>\n<SUMMARY>\n\n</SUMMARY>";
	const parsed = parseChapterWithSummary(raw);
	assert.equal(parsed.summary, "关键情节。");
	assert.match(parsed.body, /这是一段足够长的正文文本/);
});

void test("parseChapterWithSummary takes the last complete block when several exist", () => {
	const raw = "正文。\n<SUMMARY>\n第一份摘要\n</SUMMARY>\n<SUMMARY>\n第二份摘要\n</SUMMARY>";
	const parsed = parseChapterWithSummary(raw);
	assert.equal(parsed.summary, "第二份摘要");
	assert.equal(parsed.body, "正文。");
});

void test("parseChapterWithSummary returns null summary for unclosed tag", () => {
	const parsed = parseChapterWithSummary("正文。\n<SUMMARY>\n未写完的摘要");
	assert.equal(parsed.summary, null);
	assert.equal(parsed.body, "正文。\n<SUMMARY>\n未写完的摘要");
});

void test("buildChapterPrompt appends summary protocol only when withSummary is set", () => {
	const base = {
		chapterNum: 1,
		chapterLabel: "第1章",
		chapterKey: "1",
		chapterOutlineRaw: "主角进入学院。",
		context: "上下文",
		wordRange: [2000, 3000] as [number, number],
		prevOutlines: [],
	};
	const withTail = buildChapterPrompt({ ...base, withSummary: true }).prompt;
	assert.match(withTail, /【摘要】本章正文写完后另起一行输出 <SUMMARY>/);
	assert.match(withTail, /<\/SUMMARY> 收尾/);
	const withoutTail = buildChapterPrompt(base).prompt;
	assert.doesNotMatch(withoutTail, /<SUMMARY>/);
});

void test("writing rules and chapter task are skill-gated and only appear when injected", () => {
	const base = {
		chapterNum: 1,
		chapterLabel: "第1章",
		chapterKey: "1",
		chapterOutlineRaw: "主角进入学院。",
		context: "上下文",
		wordRange: [2000, 3000] as [number, number],
		prevOutlines: [],
	};
	const defaultPrompt = buildChapterPrompt(base).prompt;
	assert.doesNotMatch(defaultPrompt, /【编写类型确认】/);
	assert.doesNotMatch(defaultPrompt, /4\. 若大纲含「升级反转」/); // 未选章节写作指导时不回落内置 3–13
	assert.doesNotMatch(defaultPrompt, /^3\. /m);

	const injected = buildChapterPrompt({
		...base,
		storyTypeSkillBlock: "【技能 · 编写类型与格式规则】\n【编写类型确认】本小说编写类型为「网文小说」，请严格按该类型输出。",
		taskSkillBlock: "4. 自定义静态要求：单独装配、序号从 1 重排",
	}).prompt;
	assert.match(injected, /【编写类型确认】/);
	assert.match(injected, /^1\. 自定义静态要求/m);
	assert.doesNotMatch(injected, /5\. 每个场景有明确的目标与障碍/);
});

void test("buildContinuePrompt appends summary protocol only when withSummary is set", () => {
	const base = {
		chapterNum: 1,
		chapterLabel: "第1章",
		chapterKey: "1",
		context: "上下文",
		globalOutlineRaw: "",
		chapterOutlineRaw: "",
		prevOutlines: [],
		existingContent: "已有正文……",
		wordRange: [2000, 3000] as [number, number],
	};
	const withTail = buildContinuePrompt({ ...base, withSummary: true }).prompt;
	assert.match(withTail, /【摘要】新续写部分写完后另起一行输出 <SUMMARY>/);
	const withoutTail = buildContinuePrompt(base).prompt;
	assert.doesNotMatch(withoutTail, /<SUMMARY>/);
});

void test("buildRewritePrompt appends summary protocol only when withSummary is set", () => {
	const base = {
		chapterNum: 1,
		chapterLabel: "第1章",
		context: "上下文",
		bridge: {},
		oldContent: "旧正文",
		currentSummary: "",
		wordRange: [2000, 3000] as [number, number],
	};
	const withTail = buildRewritePrompt({ ...base, withSummary: true });
	assert.match(withTail, /【摘要】重写后的本章正文写完后另起一行输出 <SUMMARY>/);
	assert.doesNotMatch(buildRewritePrompt(base), /<SUMMARY>/);
});

void test("findChapterRefLeaks flags chapter-number references in prose but skips title lines", () => {
	const content = [
		"# 第五章 风起", // MD 标题行 → 豁免
		"第五章：风起", // 纯文本章题行 → 豁免
		"第五章", // 裸章题行 → 豁免
		"他想起第5章，他终于到了。", // 阿拉伯数字正文引用 → 命中
		"伏笔早在第十二章就埋下了。", // 中文数字正文引用 → 命中
	].join("\n");
	assert.deepEqual(findChapterRefLeaks(content), [
		{ line: 4, snippet: "第5章" },
		{ line: 5, snippet: "第十二章" },
	]);
});

void test("findChapterRefLeaks returns empty for clean text and caps at 10 hits", () => {
	assert.deepEqual(findChapterRefLeaks(""), []);
	assert.deepEqual(findChapterRefLeaks("# 第一章\n一切如常，没有编号引用。"), []);
	const many = Array.from({ length: 12 }, (_, i) => `第${i + 1}章又出现了。`).join("\n");
	const leaks = findChapterRefLeaks(many);
	assert.equal(leaks.length, 10);
	assert.equal(leaks[0].line, 1);
	assert.equal(leaks[9].line, 10);
});

void test("findChapterRefSentences locates sentences with offsets, skips title lines, dedupes multi-hit sentences", () => {
	const content = [
		"# 第五章 风起", // MD 标题行 → 豁免
		"第五章：风起", // 纯文本章题行 → 豁免
		"他想起第5章。然后到了。", // 首句命中
		"伏笔早在第十二章就埋下了，第13章才揭晓。", // 同句两处命中 → 只记一次
	].join("\n");
	assert.deepEqual(findChapterRefSentences(content), [
		{ start: 16, end: 23, sentence: "他想起第5章。", match: "第5章", line: 3 },
		{ start: 29, end: 50, sentence: "伏笔早在第十二章就埋下了，第13章才揭晓。", match: "第十二章", line: 4 },
	]);
	assert.deepEqual(findChapterRefSentences(""), []);
	const many = Array.from({ length: 12 }, (_, i) => `第${i + 1}章又出现了。`).join("\n");
	assert.equal(findChapterRefSentences(many).length, 10);
});

void test("buildChapterRefFixPrompt lists each hit sentence with context and strict output format", () => {
	const text = "他想起第5章。然后到了。\n伏笔早在第十二章就埋下了。";
	const prompt = buildChapterRefFixPrompt(text, findChapterRefSentences(text));
	assert.ok(prompt.includes("章节编号引用修复"));
	assert.ok(prompt.includes("「第5章」"));
	assert.ok(prompt.includes("「第十二章」"));
	assert.ok(prompt.includes("他想起第5章。"));
	assert.ok(prompt.includes("1：改写后的句子"));
});

void test("fixChapterRefs replaces sentences in place (back to front) after a single LLM round", async () => {
	const text = "他想起第5章。然后到了。\n伏笔早在第十二章就埋下了。";
	let calls = 0;
	const r = await fixChapterRefs(text, async () => {
		calls++;
		return "1：他想起那场雨夜的对峙。\n2：伏笔早在雪夜的密谈里就埋下了。";
	});
	assert.equal(calls, 1);
	assert.equal(r.text, "他想起那场雨夜的对峙。然后到了。\n伏笔早在雪夜的密谈里就埋下了。");
	assert.deepEqual(r.report.replaced, [
		["伏笔早在第十二章就埋下了。", "伏笔早在雪夜的密谈里就埋下了。"],
		["他想起第5章。", "他想起那场雨夜的对峙。"],
	]);
	assert.deepEqual(r.report.skipped, []);
});

void test("fixChapterRefs keeps original when rewrite is empty or still contains a chapter ref", async () => {
	const text = "他想起第5章。然后到了。\n伏笔早在第十二章就埋下了。";
	const r = await fixChapterRefs(text, async () => "2：伏笔早在第12章就埋下了。");
	assert.equal(r.text, text);
	assert.deepEqual(r.report.replaced, []);
	assert.deepEqual(r.report.skipped, ["伏笔早在第十二章就埋下了。", "他想起第5章。"]);
});

void test("fixChapterRefs is a no-op when no chapter refs are found", async () => {
	let called = false;
	const r = await fixChapterRefs("一切如常，没有编号引用。", async () => {
		called = true;
		return "";
	});
	assert.equal(called, false);
	assert.equal(r.text, "一切如常，没有编号引用。");
	assert.deepEqual(r.report, { replaced: [], skipped: [] });
});

void test("writing prompts all carry the chapter-ref ban clause", () => {
	const chapterInput = {
		chapterNum: 1,
		chapterLabel: "第1章",
		chapterKey: "1",
		chapterOutlineRaw: "主角进入学院。",
		context: "上下文",
		wordRange: [2000, 3000] as [number, number],
		prevOutlines: [],
	};
	const chapter = buildChapterPrompt(chapterInput).prompt;
	assert.ok(!chapter.includes(CHAPTER_REF_BAN), "未选择章节写作指导时不应回落内置 3–13（含第 13 条禁令）");
	const chapterWithTask = buildChapterPrompt({ ...chapterInput, taskSkillBlock: DEFAULT_SKILLS["章节写作指导"] }).prompt;
	assert.ok(chapterWithTask.includes(CHAPTER_REF_BAN));
	const continued = buildContinuePrompt({
		chapterNum: 1,
		chapterLabel: "第1章",
		chapterKey: "1",
		context: "上下文",
		globalOutlineRaw: "",
		chapterOutlineRaw: "",
		prevOutlines: [],
		existingContent: "已有正文……",
		wordRange: [2000, 3000] as [number, number],
	}).prompt;
	assert.ok(continued.includes(CHAPTER_REF_BAN));
	const rewritten = buildRewritePrompt({
		chapterNum: 1,
		chapterLabel: "第1章",
		context: "上下文",
		bridge: {},
		oldContent: "旧正文",
		currentSummary: "",
		wordRange: [2000, 3000] as [number, number],
	});
	assert.ok(rewritten.includes(CHAPTER_REF_BAN));
});

void test("word-range placeholders in phase-4 skill text interpolate from book word_range", () => {
	// v0.4.3+：applyWordRangeVars——技能文本 {{word_low}}/{{word_high}}/{{word_range}} 装配时按书级《故事状态.md》word_range 插值；{{word_range}} 口径＝中值宜写±20%
	assert.equal(
		applyWordRangeVars("下限{{word_low}}、上限{{word_high}}、目标{{word_range}}", [3000, 4000]),
		"下限3000、上限4000、目标3000-4000字（以3500字为宜，可上下浮动20%）"
	);
	// wordTargetHint：中值＝(low+high)/2、浮动界＝中值×0.8/×1.2
	assert.deepEqual(wordTargetHint([3000, 4000]), { mid: 3500, flLow: 2800, flHigh: 4200 });
	assert.deepEqual(wordTargetHint([2000, 3000]), { mid: 2500, flLow: 2000, flHigh: 3000 });
	assert.doesNotMatch(DEFAULT_SKILLS["身份加强·编写文章"] ?? "", /字数要求|\{\{word_/, "v0.4.3+ 身份加强·编写文章不带字数要求（字数约束唯一出处＝代码主清单第 2 条）");
	// buildChapterPrompt：主清单第 2 条＝「以中值字为宜（区间中值），可上下浮动20%（约X-Y字）」＋占位符插值
	const built = buildChapterPrompt({ chapterNum: 1, chapterOutlineRaw: "## 第1章 测试", context: "", wordRange: [3000, 4000], prevOutlines: [], taskSkillBlock: "3. 全章 {{word_range}}，上限 {{word_high}} 字" });
	assert.ok(built.prompt.includes("全章 3000-4000字（以3500字为宜，可上下浮动20%），上限 4000 字"), "task skill word vars interpolated");
	assert.match(built.prompt, /2\. 总字数以3500字为宜（区间中值），可上下浮动20%（约2800-4200字）/, "主清单第 2 条＝宜写字数口径");
	assert.doesNotMatch(built.prompt, /严禁超限|严禁超过/, "不再使用硬性上限措辞");
	// 重写命令引导语同口径
	const rewritten = buildRewritePrompt({ chapterNum: 1, chapterLabel: "第1章", context: "", wordRange: [3000, 4000], bridge: {}, currentSummary: "", oldContent: "旧文……" });
	assert.match(rewritten, /总字数以3500字为宜（区间中值），可上下浮动20%（约2800-4200字）/);
});

void test("章节写作指导 assembled as standalone block numbered from 1 (v0.4.3+)", () => {
	// 单独装配：主清单补第 3 条（章节号引用禁令；卷结构定位条款已移除），固定条文另起【章节写作指导】块、序号从 1 重排
	const legacy = [
		"3. 先判断本章在卷结构中的位置与功能（铺垫/升级/反转/高潮/收束{{outline_ref_clause}}），强度与叙事重心与之匹配", // 旧动态条款行：跳过
		"4. 与前后文保持连贯，人物性格一致，性格变化要有依据。", // 用户定制条文：原样保留
		"12. {{chapter_ref_ban}}", // 旧禁令行：跳过
	].join("\n");
	const built = buildChapterPrompt({
		chapterNum: 1,
		chapterLabel: "第1章",
		chapterKey: "1",
		chapterOutlineRaw: "主角进入学院。",
		context: "【本卷大纲】……",
		wordRange: [2000, 3000],
		prevOutlines: [],
		taskSkillBlock: legacy,
	}).prompt;
	assert.doesNotMatch(built, /先判断本章在卷结构中的位置与功能/, "卷结构定位条款已移除、不再注入");
	assert.ok(new RegExp(`^3\\. ${CHAPTER_REF_BAN.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m").test(built), "主清单第 3 条＝章节号引用禁令");
	assert.match(built, /^【章节写作指导】$/m, "固定条文另起单独块");
	assert.match(built, /^1\. 与前后文保持连贯，人物性格一致，性格变化要有依据。$/m, "固定条文序号从 1 重排、定制文字不动");
	assert.doesNotMatch(built, /\{\{outline_ref_clause\}\}|\{\{chapter_ref_ban\}\}/, "占位符不外泄");
	// 种子端到端：主清单 4＝禁令；单独块条文 1–9
	const seeded = buildChapterPrompt({
		chapterNum: 1,
		chapterLabel: "第1章",
		chapterKey: "1",
		chapterOutlineRaw: "主角进入学院。",
		context: "",
		wordRange: [2000, 3000],
		prevOutlines: [],
		taskSkillBlock: DEFAULT_SKILLS["章节写作指导"],
	}).prompt;
	assert.match(seeded, /^【章节写作指导】\n1\. 若大纲含/m, "种子块内首条＝1");
	assert.match(seeded, /^8\. 通顺与逻辑优先/m, "种子 8 条固定条文收尾于 8（比喻阈值不在本块重复，唯一出处＝技能「视角与文风」第 1 条）");
	// 兜底：非编号形态（散文）原文注入＋头尾补动态条款
	const prose = buildChapterPrompt({
		chapterNum: 1,
		chapterLabel: "第1章",
		chapterKey: "1",
		chapterOutlineRaw: "主角进入学院。",
		context: "",
		wordRange: [2000, 3000],
		prevOutlines: [],
		taskSkillBlock: "本章必须全部用对话推进。",
	}).prompt;
	assert.ok(prose.includes("本章必须全部用对话推进。"), "散文原文注入");
	assert.doesNotMatch(prose, /先判断本章在卷结构中的位置与功能/, "兜底也不再注入卷结构定位条款");
	assert.ok(prose.includes(CHAPTER_REF_BAN), "兜底也补章节号禁令");
});

// v0.4.6+ C9：续写末尾衔接窗口可配（旧硬编码末尾 1000 字，长章只见开头 1/4）
void test("buildContinuePrompt honors tailChars for the continuity window (default 1000)", () => {
	const base = { chapterNum: 1, chapterKey: "1", context: "CTX", chapterOutlineRaw: "", wordRange: [4000, 5000] as [number, number], prevOutlines: [], globalOutlineRaw: "" };
	const long = "甲".repeat(5000);
	const dflt = buildContinuePrompt({ ...base, existingContent: long }).prompt;
	assert.ok(dflt.includes("末尾1000字"), "缺省窗口 1000");
	assert.ok(dflt.includes("甲".repeat(1000)) && !dflt.includes("甲".repeat(1001)), "缺省只注入末尾 1000 字");
	const wide = buildContinuePrompt({ ...base, existingContent: long, tailChars: 3000 }).prompt;
	assert.ok(wide.includes("末尾3000字"), "标题随 tailChars");
	assert.ok(wide.includes("甲".repeat(3000)) && !wide.includes("甲".repeat(3001)), "注入末尾 3000 字");
});

void test("「对话面板/工具调用规则」文案换代锚点（v0.4.24+）：内置＝新HEAD①–④＋⑤＋⑥V4，V1/旧HEAD/V3 只留作盘上迁移锚点", () => {
	const cur = TASK_PROMPTS["对话面板/工具调用规则"] ?? "";
	assert.ok(cur.length > 100);
	assert.ok(cur.includes(CHAT_TOOL_RULES_HEAD), "HEAD ① 已扩到改文档类工具");
	assert.ok(cur.includes(CHAT_TOOL_RULES_CLAUSE_V2) && cur.includes(CHAT_TOOL_RULES_CLAUSE_V4), "⑤是 read_file 版、⑥是 delete/level/undo 版");
	assert.ok(!cur.includes(CHAT_TOOL_RULES_CLAUSE_V1) && !cur.includes(CHAT_TOOL_RULES_HEAD_V1) && !cur.includes(CHAT_TOOL_RULES_CLAUSE_V3), "旧版条款不得再进任何提示词");
	assert.ok(CHAT_TOOL_RULES_CLAUSE_V1.includes("不存在 read_file"), "V1 逐字锚点是 upgradeChatToolRulesSkill 的比对依据，改动它＝存量文件不再换代");
	assert.ok(CHAT_TOOL_RULES_HEAD_V1.includes("写作类或生成类命令"), "旧 HEAD 逐字锚点同上");
	assert.ok(CHAT_TOOL_RULES_CLAUSE_V4.includes("delete") && CHAT_TOOL_RULES_CLAUSE_V4.includes("undo_last_doc_edit"), "V4 覆盖新能力");
	assert.ok(!CHAT_TOOL_RULES_CLAUSE_V3.includes("merge_bullets/delete") && !CHAT_TOOL_RULES_CLAUSE_V4.includes("merge_bullets）"), "V3 与 V4 不得互为子串（换代 replace 才不会错配）");
	assert.match(cur, /edit_file[\s\S]*?update_section[\s\S]*?append_doc/);
	assert.match(cur, /点「应用改动」才落盘/);
});

void test("v0.4.27+ 「故事流程规划/系统提示词」事件策划书级资料条款：内置阶段二含世界观硬边界＋时间线为基础扩充；V1 逐字锚点留作盘上迁移", () => {
	const cur = TASK_PROMPTS["故事流程规划/系统提示词"] ?? "";
	assert.ok(cur.includes(STORY_FLOW_PLAN_EVENT_GROUNDING), "阶段二含书级资料基础条款");
	assert.ok(STORY_FLOW_PLAN_EVENT_GROUNDING.includes("【世界观设定】是事件可行性的硬边界"), "条款约束世界观硬边界");
	assert.ok(STORY_FLOW_PLAN_EVENT_GROUNDING.includes("时间线即事件链的既定骨架") && STORY_FLOW_PLAN_EVENT_GROUNDING.includes("不得抛开时间线从头另编一套"), "条款要求有时间线以时间线为基础扩充");
	assert.ok(cur.includes(STORY_FLOW_PLAN_STAGE2_OPEN_V1 + STORY_FLOW_PLAN_EVENT_GROUNDING), "条款紧跟阶段二首句（与盘上 upgradeStoryFlowPlanSkill 换代同一位置）");
	assert.ok(STORY_FLOW_PLAN_STAGE2_OPEN_V1 === "阶段二 事件策划：把事件线落成因果相连的事件链。", "V1 逐字锚点是 upgradeStoryFlowPlanSkill 的比对依据，改动它＝存量文件不再换代");
	assert.ok(!STORY_FLOW_PLAN_EVENT_GROUNDING.includes(STORY_FLOW_PLAN_STAGE2_OPEN_V1), "锚点与条款不得互为子串（换代 replace 才不会错配）");
	assert.equal(cur.split(STORY_FLOW_PLAN_STAGE2_OPEN_V1).length - 1, 1, "阶段二首句全文唯一（replace 只换第一处也换对）");
});

void test("v0.4.27+ 「故事线扩展」对话引导条款：四步协议在阶段二收尾后；定稿只落盘故事流程、时间线仅由显式「生成时间线」重建", () => {
	const cur = TASK_PROMPTS["故事流程规划/系统提示词"] ?? "";
	assert.ok(cur.includes(STORY_FLOW_PLAN_EXTEND_CLAUSE), "种子含故事线扩展条款（对话内协议、无独立向导命令）");
	assert.ok(STORY_FLOW_PLAN_EXTEND_CLAUSE.includes("①选线") && STORY_FLOW_PLAN_EXTEND_CLAUSE.includes("②收要素") && STORY_FLOW_PLAN_EXTEND_CLAUSE.includes("③融合") && STORY_FLOW_PLAN_EXTEND_CLAUSE.includes("④增量定稿"), "选线→收要素→融合→增量定稿四步协议完整");
	assert.ok(STORY_FLOW_PLAN_EXTEND_CLAUSE.includes("事件名、目标") && STORY_FLOW_PLAN_EXTEND_CLAUSE.includes("对人或事的影响") && STORY_FLOW_PLAN_EXTEND_CLAUSE.includes("因果上游"), "新事件四要素齐全（事件名/目标/对人或事的影响/因果上游）");
	assert.ok(!STORY_FLOW_PLAN_EXTEND_CLAUSE.includes("并同步更新时间线"), "条款不再承诺保存时同步更新时间线（保存只落盘故事流程）");
	assert.ok(STORY_FLOW_PLAN_EXTEND_CLAUSE.includes("本会话不直接改《时间线.md》") && STORY_FLOW_PLAN_EXTEND_CLAUSE.includes("「生成时间线」"), "时间线仅由用户显式跑「生成时间线」重建");
	assert.equal(cur.split(STORY_FLOW_PLAN_EXTEND_ANCHOR).length - 1, 1, "阶段二收尾锚点全文唯一（换代 replace 只换第一处也换对）");
	assert.ok(cur.includes(`${STORY_FLOW_PLAN_EXTEND_ANCHOR}\n${STORY_FLOW_PLAN_EVENT_GUIDE_CLAUSE}${STORY_FLOW_PLAN_EXTEND_CLAUSE}`), "种子落位＝锚点→事件提问引导→故事线扩展（与 upgradeStoryFlowPlanSkill 换代结果逐字一致＝幂等）");
	assert.ok(!STORY_FLOW_PLAN_EXTEND_CLAUSE.includes(STORY_FLOW_PLAN_EXTEND_ANCHOR), "锚点与条款不得互为子串（换代 replace 才不会错配）");
});

void test("v0.4.31+ 「事件提问引导」条款：阶段二提问先行（大事件必问→分支提问→逐事件收要素）；与交互协议默认批量确认冲突时以本条款为准", () => {
	const cur = TASK_PROMPTS["故事流程规划/系统提示词"] ?? "";
	assert.ok(cur.includes(STORY_FLOW_PLAN_EVENT_GUIDE_CLAUSE), "种子含事件提问引导条款");
	assert.ok(STORY_FLOW_PLAN_EVENT_GUIDE_CLAUSE.includes("一次≤3 问") && STORY_FLOW_PLAN_EVENT_GUIDE_CLAUSE.includes("给候选项并标注你的推荐与理由"), "提问规则：限量＋候选项＋推荐");
	assert.ok(STORY_FLOW_PLAN_EVENT_GUIDE_CLAUSE.includes("②大事件定盘前必问"), "大事件定盘前必问（核心冲突/目标、阶段划分）");
	assert.ok(STORY_FLOW_PLAN_EVENT_GUIDE_CLAUSE.includes("③分支提问") && STORY_FLOW_PLAN_EVENT_GUIDE_CLAUSE.includes("给 2–3 个候选走向"), "分支事件以提问引导（分支点＋候选走向）");
	assert.ok(STORY_FLOW_PLAN_EVENT_GUIDE_CLAUSE.includes("④逐事件收要素") && STORY_FLOW_PLAN_EVENT_GUIDE_CLAUSE.includes("名称/目标/对人或事的影响/因果上游"), "逐事件收四要素");
	assert.ok(STORY_FLOW_PLAN_EVENT_GUIDE_CLAUSE.includes("以本条款为准"), "与【交互协议】第 1/3 条默认批量确认的优先关系明确");
	assert.ok(STORY_FLOW_PLAN_EVENT_GUIDE_CLAUSE.includes("用户明确要求直接出草案时立即停止提问"), "用户可一票停止提问");
	assert.ok(cur.includes(`${STORY_FLOW_PLAN_EXTEND_ANCHOR}\n${STORY_FLOW_PLAN_EVENT_GUIDE_CLAUSE}`), "引导条款紧跟阶段二收尾锚点（upgradeStoryFlowPlanSkill 换代对的 from 锚点）");
	assert.ok(!STORY_FLOW_PLAN_EVENT_GUIDE_CLAUSE.includes(STORY_FLOW_PLAN_EXTEND_ANCHOR), "锚点与条款不得互为子串（换代 replace 才不会错配）");
	assert.ok(!STORY_FLOW_PLAN_EVENT_GUIDE_CLAUSE.includes(STORY_FLOW_PLAN_EXTEND_CLAUSE), "引导条款与故事线扩展条款不得互为子串");
});

void test("v0.4.32+ 「无故事流程文档」事件挖掘指引：运行时条件注入（不进种子）；从【时间线】【世界观设定】挖候选事件、标来源＋【草案】；挖出的事件按人归线、草案按人分章（v0.4.45+ 经 aw-patch 补丁块落盘）", () => {
	const cur = TASK_PROMPTS["故事流程规划/系统提示词"] ?? "";
	assert.ok(!cur.includes(STORY_FLOW_PLAN_NO_FLOW_CLAUSE), "挖掘指引是运行时条件注入、不进种子模板（种子无条件含它会对已有方案的书误触发）");
	assert.ok(STORY_FLOW_PLAN_NO_FLOW_CLAUSE.includes("不得凭空编造事件"), "无已保存方案时禁止凭空编造");
	assert.ok(STORY_FLOW_PLAN_NO_FLOW_CLAUSE.includes("【时间线】板块的每个条目都是候选事件源") && STORY_FLOW_PLAN_NO_FLOW_CLAUSE.includes("空白时段是待规划事件的落点"), "时间线挖事件：既成节点＋空白落点");
	assert.ok(STORY_FLOW_PLAN_NO_FLOW_CLAUSE.includes("【世界观设定】板块里挖可升级为事件的冲突、势力矛盾、秘密与规则"), "世界观挖事件：冲突/势力/秘密/规则");
	assert.ok(STORY_FLOW_PLAN_NO_FLOW_CLAUSE.includes("逐条标注来源板块并标【草案】"), "候选事件标来源＋【草案】");
	assert.ok(STORY_FLOW_PLAN_NO_FLOW_CLAUSE.includes("必须按人归入事件线组织"), "挖出的事件按人归线");
	assert.ok(STORY_FLOW_PLAN_NO_FLOW_CLAUSE.includes("每条线指定唯一主角") && STORY_FLOW_PLAN_NO_FLOW_CLAUSE.includes("主线/支线/暗线一律按人归属"), "每线唯一主角、主线/支线/暗线都按人归属");
	assert.ok(STORY_FLOW_PLAN_NO_FLOW_CLAUSE.includes("草案按人分章「## 事件线 · <人名>」") && STORY_FLOW_PLAN_NO_FLOW_CLAUSE.includes("与定稿同构"), "草案按人分章（与定稿同构）——补丁块按人档落盘的内容基础");
	assert.ok(STORY_FLOW_PLAN_NO_FLOW_CLAUSE.includes("类型/主次/关联人物/目标/线级里程碑/交汇线/揭示节点/确认状态字段行"), "线字段行齐全（parseLineBlocks 按这些字段解析）");
	assert.ok(STORY_FLOW_PLAN_NO_FLOW_CLAUSE.includes("字段行必须写成「- 类型：主线」这样的列表行") && STORY_FLOW_PLAN_NO_FLOW_CLAUSE.includes("禁止用表格写字段"), "字段行＝列表行格式（禁止表格——实测本地模型用表格写字段、fieldOf 解析为空）");
	assert.ok(STORY_FLOW_PLAN_NO_FLOW_CLAUSE.includes("章题人名写裸名、不带「（主角）」等任何后缀"), "章题人名＝裸名（后缀会进人物档文件名/H1/wikilink）");
	assert.ok(STORY_FLOW_PLAN_NO_FLOW_CLAUSE.includes("按【文件写入协议（aw-patch）】落盘：每个一人档输出一个补丁块（文件：案头资料/事件线/<人名>.md、方式：覆盖") && STORY_FLOW_PLAN_NO_FLOW_CLAUSE.includes("并同步用补丁更新主文档「事件线总览」表（程序不再生成总览与引用）"), "落盘形态＝aw-patch 补丁块（按人档覆盖＋总览表同步维护）");
	assert.ok(STORY_FLOW_PLAN_NO_FLOW_CLAUSE.includes("定稿内容仍按【输出纪律】第 2 条") && !STORY_FLOW_PLAN_NO_FLOW_CLAUSE.includes("保存方案"), "定稿格式仍按输出纪律第 2 条；旧「保存方案」表述已随 v0.4.45+ 协议移除");
	assert.ok(STORY_FLOW_PLAN_NO_FLOW_CLAUSE.includes("事件提问引导条款时，先向用户提问收集关键决策"), "与事件提问引导条款协作（挖出候选后提问收决策）");
	assert.ok(STORY_FLOW_PLAN_NO_FLOW_CLAUSE.includes("某类资料缺失就跳过该来源、不硬凑"), "资料缺失容错");
	assert.ok(!STORY_FLOW_PLAN_NO_FLOW_CLAUSE.includes(STORY_FLOW_PLAN_EXTEND_ANCHOR) && !STORY_FLOW_PLAN_NO_FLOW_CLAUSE.includes(STORY_FLOW_PLAN_EVENT_GUIDE_CLAUSE), "与锚点/引导条款不互为子串");
});

void test("v0.4.33+ 彻底分工：输出纪律 #2 定稿格式 V4（事件详表/人物弧写进人物章、主文档只存事件引用与关系）；V3/V2 只留作盘上迁移锚点", () => {
	const cur = TASK_PROMPTS["故事流程规划/系统提示词"] ?? "";
	assert.ok(cur.includes(STORY_FLOW_PLAN_OUTPUT_DOC_V4), "种子含 V4 定稿格式");
	assert.ok(!cur.includes(STORY_FLOW_PLAN_OUTPUT_DOC_V3) && !cur.includes(STORY_FLOW_PLAN_OUTPUT_DOC_V2), "旧版格式只作盘上迁移锚点、不再进种子");
	assert.ok(STORY_FLOW_PLAN_OUTPUT_DOC_V4.includes("**事件详表写在人物章内**") && STORY_FLOW_PLAN_OUTPUT_DOC_V4.includes("#### <事件ID> <事件名>"), "事件详表＝人物章内「#### E-…」小节");
	assert.ok(STORY_FLOW_PLAN_OUTPUT_DOC_V4.includes("**按人的人物弧也写在人物章内**") && STORY_FLOW_PLAN_OUTPUT_DOC_V4.includes("### 人物弧"), "按人的人物弧写在人物章内");
	assert.ok(STORY_FLOW_PLAN_OUTPUT_DOC_V4.includes("不要输出「## 事件详表」章") && STORY_FLOW_PLAN_OUTPUT_DOC_V4.includes("主文档只保存事件引用（事件总表）与关系"), "主文档＝事件引用＋关系章节");
	assert.ok(STORY_FLOW_PLAN_OUTPUT_DOC_V4.includes("章题人名写裸名、不带「（主角）」等任何后缀"), "章题裸名（与 v0.4.32 splitPlanOutput 剥后缀口径一致）");
	// 换代 replace 防错配：相邻两代不得互为子串（V2→V3→V4 接力链逐字可换）
	assert.ok(!STORY_FLOW_PLAN_OUTPUT_DOC_V4.includes(STORY_FLOW_PLAN_OUTPUT_DOC_V3) && !STORY_FLOW_PLAN_OUTPUT_DOC_V3.includes(STORY_FLOW_PLAN_OUTPUT_DOC_V4), "V3 与 V4 不得互为子串");
	assert.ok(!STORY_FLOW_PLAN_OUTPUT_DOC_V3.includes(STORY_FLOW_PLAN_OUTPUT_DOC_V2) && !STORY_FLOW_PLAN_OUTPUT_DOC_V2.includes(STORY_FLOW_PLAN_OUTPUT_DOC_V3), "V2 与 V3 不得互为子串");
	assert.ok(STORY_FLOW_PLAN_OUTPUT_DOC_V3.includes("## 事件详表」（每个大事件一小节"), "V3 逐字锚点保留＝upgradeStoryFlowPlanSkill 的比对依据");
});

void test("v0.4.33+ 扩展条款换代：④强制带受影响人物完整章、禁止纯增量输出；V1 旧 ④ 留作迁移锚点", () => {
	const cur = TASK_PROMPTS["故事流程规划/系统提示词"] ?? "";
	assert.ok(cur.includes(STORY_FLOW_PLAN_EXTEND_CLAUSE) && !cur.includes(STORY_FLOW_PLAN_EXTEND_CLAUSE_V1), "种子用新版扩展条款、V1 只作锚点");
	assert.ok(STORY_FLOW_PLAN_EXTEND_CLAUSE.includes("必须输出受影响人物的**完整**「## 事件线 · <人名>」章"), "④强制带受影响人物完整章");
	assert.ok(STORY_FLOW_PLAN_EXTEND_CLAUSE.includes("禁止只输出增量内容而不带人物章"), "禁止纯增量输出（21:12 整份覆盖事故根因）");
	assert.ok(STORY_FLOW_PLAN_EXTEND_CLAUSE.includes("把人物章（含事件详表/人物弧）写进《事件线/<人名>.md》、关系章节原位更新《故事流程.md》"), "落盘分工：人物章→按人档、关系章节→主文档原位");
	assert.ok(STORY_FLOW_PLAN_EXTEND_CLAUSE_V1.includes("只输出新事件与受影响的衔接内容"), "V1 逐字锚点＝旧 ④ 措辞（换代比对依据）");
	assert.ok(!STORY_FLOW_PLAN_EXTEND_CLAUSE.includes(STORY_FLOW_PLAN_EXTEND_CLAUSE_V1) && !STORY_FLOW_PLAN_EXTEND_CLAUSE_V1.includes(STORY_FLOW_PLAN_EXTEND_CLAUSE), "V1 与新版不得互为子串");
});

void test("v0.4.33+ 张力修正注记措辞换代：代价/阻力字段写在人物章事件小节（V1 锚点留作盘上迁移）", () => {
	const cur = TASK_PROMPTS["故事流程规划/张力修正注记"] ?? "";
	assert.ok(cur.includes(TENSION_FIX_NOTE_EVENT_FIELD_V2), "种子含新措辞");
	assert.ok(!cur.includes(TENSION_FIX_NOTE_EVENT_FIELD_V1), "V1 旧句不再进种子");
	assert.ok(TENSION_FIX_NOTE_EVENT_FIELD_V2.includes("#### E-…") && TENSION_FIX_NOTE_EVENT_FIELD_V2.includes("事件详表"), "新措辞指路人物章小节＋兼容旧格式");
	assert.ok(!TENSION_FIX_NOTE_EVENT_FIELD_V2.includes(TENSION_FIX_NOTE_EVENT_FIELD_V1), "V1 与 V2 不得互为子串");
});

void test("v0.4.18+ hardTimelineHierarchyText：要求拆分时把模板「层级」条款换成硬性口径（V1/V2 两代都认、已换过不动＝幂等）", () => {
	const withTpl = "【技能 · 时间线模板】\n" + TIMELINE_HIERARCHY_BULLET_V2 + "\n\n【技能 · 其他】\nx";
	const hard = hardTimelineHierarchyText(withTpl);
	assert.ok(hard.includes(TIMELINE_HIERARCHY_BULLET_HARD) && !hard.includes(TIMELINE_HIERARCHY_BULLET_V2), "宽松措辞被替换");
	assert.equal(hardTimelineHierarchyText(hard), hard, "已是硬性口径不再二次替换");
	assert.ok(hardTimelineHierarchyText("【技能 · 时间线模板】\n" + TIMELINE_HIERARCHY_BULLET_V1).includes(TIMELINE_HIERARCHY_BULLET_HARD), "存量盘上还是 V1 措辞时也生效（本次请求不必等启动迁移）");
	assert.equal(hardTimelineHierarchyText("【书籍信息】\n无模板"), "【书籍信息】\n无模板", "没有该条款＝原样返回");
});

void test("v0.4.18+ stripPromptBlock：摘掉指定块到下一个块头为止（层级信号不能被模板自身触发）", () => {
	const ctx = "【书籍信息】\n书名\n【技能 · 时间线模板】\n小事件 拆分\n【技能 · 时间线生成规则】\n必须把大事件拆成小事件";
	assert.ok(!stripPromptBlock(ctx, "【技能 · 时间线模板】").includes("小事件 拆分"), "模板块内容被摘掉");
	assert.ok(stripPromptBlock(ctx, "【技能 · 时间线模板】").includes("必须把大事件拆成小事件"), "其余块保持原位");
	assert.equal(stripPromptBlock(ctx, "【技能 · 不存在的块】"), ctx, "块头不存在＝原样返回");
	assert.ok(!stripPromptBlock("【技能 · 时间线模板】\n拆分 小事件", "【技能 · 时间线模板】").includes("拆分"), "文件级最后一个块也能摘干净");
});

void test("v0.4.18+ 时间线层级要求：拆分条数按技能（未规定时 2–4 条）＋「#」后要空格、不能进代码块；纠错注记按情形分流且 V1 锚点保留", () => {
	const hard = buildTimelineGenPrompt({ bookTitle: "测试书", contextDocs: "【技能 · 时间线模板】\nx", requireHierarchy: true });
	const plain = buildTimelineGenPrompt({ bookTitle: "测试书", contextDocs: "【技能 · 时间线模板】\nx" });
	assert.ok(hard.includes("技能规定了几条就拆几条") && hard.includes("技能没规定条数就拆 2–4 条"), "数量口径与用户技能（3–4 件）对齐，不再只说「至少一条」");
	assert.ok(plain.includes("不为凑层级而拆"), "不要求拆分时保持宽松");
	for (const p of [hard, plain]) assert.ok(p.includes("代码块里的标题不算时间线节点"), "两种情形都提醒「#」后空格／不能写进代码块");
	assert.equal(TASK_PROMPTS["时间线-层级修正注记"], TIMELINE_FIX_NOTE_HIERARCHY_V2, "层级注记＝V2");
	assert.ok(TIMELINE_FIX_NOTE_HIERARCHY_V2.includes("紧跟空格") && TIMELINE_FIX_NOTE_HIERARCHY_V2.includes("不要把事件块放进") && TIMELINE_FIX_NOTE_HIERARCHY_V2.includes("补 3–4 条"), "V2 说清条数与两种「拆了但不算」的写法");
	assert.ok(!TIMELINE_FIX_NOTE_HIERARCHY_V2.includes("补 1–4 条"), "旧「补 1–4 条」口径已废");
	assert.ok(TIMELINE_FIX_NOTE_HIERARCHY_V1.includes("补 1–4 条"), "V1 逐字锚点保留＝upgradeTimelineFixNoteSkill 的比对依据");
	assert.match(TASK_PROMPTS["时间线-围栏修正注记"] ?? "", /代码块/);
});

void test("v0.4.36+ 「故事设计硬条款」：种子含五条质量闸且落位＝阶段三后/交互协议前；换代对锚点唯一、换代结果与种子逐字一致（幂等）", () => {
	const cur = TASK_PROMPTS["故事流程规划/系统提示词"] ?? "";
	assert.ok(cur.includes(STORY_FLOW_PLAN_STORY_DESIGN_CLAUSE), "种子含故事设计硬条款");
	for (const key of ["1. 人物驱动", "2. 对立面行动线", "3. 主题命题递进", "4. 冲突源于规则", "5. 反套路自查"]) {
		assert.ok(STORY_FLOW_PLAN_STORY_DESIGN_CLAUSE.includes(key), `五条齐备：${key}`);
	}
	assert.ok(STORY_FLOW_PLAN_STORY_DESIGN_CLAUSE.includes("不允许只因「剧情需要」而成立的事件") && STORY_FLOW_PLAN_STORY_DESIGN_CLAUSE.includes("行动—反应链") && STORY_FLOW_PLAN_STORY_DESIGN_CLAUSE.includes("至暗时刻") && STORY_FLOW_PLAN_STORY_DESIGN_CLAUSE.includes("规则碰撞/规则被利用/规则的代价/规则盲区") && STORY_FLOW_PLAN_STORY_DESIGN_CLAUSE.includes("代价更高、更意外但同样自洽"), "五条实质内容齐全（人物驱动/行动—反应链/至暗时刻/规则冲突源/反套路）");
	// 落位：阶段三收尾句 → 硬条款 → 【交互协议】标题（与 upgradeStoryFlowPlanSkill 换代结果同序；
	// 注意 EVENT_GUIDE_CLAUSE 内文也提到「【交互协议】」字样，落位判定须用完整协议标题）
	const stage3Tail = "逐项落到具体事件 ID）。\n\n";
	const protocolHead = "【交互协议（默认：最小输入 → 模型草案 → 一次批量确认）】";
	const iStage3 = cur.indexOf(stage3Tail);
	const iClause = cur.indexOf(STORY_FLOW_PLAN_STORY_DESIGN_CLAUSE);
	const iProtocol = cur.indexOf(protocolHead);
	assert.ok(iStage3 >= 0 && iClause > iStage3 && iProtocol > iClause, "落位＝阶段三之后、【交互协议】之前");
	// 换代锚点唯一性（锚点在「无条款旧文本」中全文唯一）＋换代结果与种子逐字一致（对旧文本模拟 applySkillTextUpgrades 单对替换）
	const anchor = "逐项落到具体事件 ID）。\n\n【交互协议";
	const oldText = cur.replace(STORY_FLOW_PLAN_STORY_DESIGN_CLAUSE, "");
	assert.ok(!oldText.includes(STORY_FLOW_PLAN_STORY_DESIGN_CLAUSE), "去掉条款＝存量旧文本形态");
	assert.equal(oldText.split(anchor).length - 1, 1, "换代锚点在旧文本中全文唯一");
	const upgraded = oldText.replace(anchor, `逐项落到具体事件 ID）。\n\n${STORY_FLOW_PLAN_STORY_DESIGN_CLAUSE}【交互协议`);
	assert.equal(upgraded, cur, "单对换代结果＝种子逐字一致（新装文件 includes(to) 跳过、存量文件换代后幂等）");
	assert.ok(!STORY_FLOW_PLAN_STORY_DESIGN_CLAUSE.includes(anchor), "锚点与条款不互为子串（replace 不错配）");
	assert.equal(cur.split(STORY_FLOW_PLAN_STORY_DESIGN_CLAUSE).length - 1, 1, "条款在种子中只出现一次");
});

void test("v0.4.45+ 「文件写入协议（aw-patch）」条款：唯一落盘路径＝补丁块＋面板确认；种子含条款且落位最末；换代对锚点唯一、换代结果与种子逐字一致（幂等）", () => {
	const cur = TASK_PROMPTS["故事流程规划/系统提示词"] ?? "";
	assert.ok(cur.includes(STORY_FLOW_PLAN_PATCH_CLAUSE), "种子含文件写入协议条款");
	assert.ok(STORY_FLOW_PLAN_PATCH_CLAUSE.includes("aw-patch"), "条款指明围栏 info 串 aw-patch");
	assert.ok(STORY_FLOW_PLAN_PATCH_CLAUSE.includes("覆盖（整份文件换成内容") && STORY_FLOW_PLAN_PATCH_CLAUSE.includes("替换节") && STORY_FLOW_PLAN_PATCH_CLAUSE.includes("追加"), "三种写入方式齐备（覆盖/替换节/追加）");
	assert.ok(STORY_FLOW_PLAN_PATCH_CLAUSE.includes("唯一的文件写入路径") && STORY_FLOW_PLAN_PATCH_CLAUSE.includes("面板没有「保存方案」按钮") && STORY_FLOW_PLAN_PATCH_CLAUSE.includes("一律作废"), "唯一路径声明＋旧「保存方案」表述作废");
	assert.ok(STORY_FLOW_PLAN_PATCH_CLAUSE.includes("案头资料/事件线/<人名>.md") && STORY_FLOW_PLAN_PATCH_CLAUSE.includes("目录会自动创建"), "按人档路径＋新文件目录自动创建");
	assert.ok(STORY_FLOW_PLAN_PATCH_CLAUSE.includes("不再由程序生成") && STORY_FLOW_PLAN_PATCH_CLAUSE.includes("由你用补丁维护"), "总览表/相关故事线引用改由模型补丁维护");
	assert.ok(STORY_FLOW_PLAN_PATCH_CLAUSE.includes("不给《时间线.md》写补丁"), "时间线不做补丁写入（唯一路径＝生成时间线命令）");
	assert.ok(STORY_FLOW_PLAN_PATCH_CLAUSE.includes("纯讨论、提问、草案头脑风暴轮次不附补丁块"), "草案轮次不附补丁块");
	// 落位＝种子最末（输出纪律 #6 之后、最高近因性）；换代模拟＝对旧文本（种子去掉尾部「\n＋条款」）单对替换
	const suffix = `\n${STORY_FLOW_PLAN_PATCH_CLAUSE}`;
	assert.ok(cur.endsWith(suffix), "条款落位＝种子最末");
	const oldText = cur.slice(0, cur.length - suffix.length);
	assert.equal(oldText.split(STORY_FLOW_PLAN_PATCH_ANCHOR).length - 1, 1, "换代锚点在旧文本中全文唯一");
	const upgraded = oldText.replace(STORY_FLOW_PLAN_PATCH_ANCHOR, `${STORY_FLOW_PLAN_PATCH_ANCHOR}${suffix}`);
	assert.equal(upgraded, cur, "单对换代结果＝种子逐字一致（新装文件 includes(to) 跳过、存量文件换代后幂等）");
	assert.equal(cur.split(STORY_FLOW_PLAN_PATCH_CLAUSE).length - 1, 1, "条款在种子中只出现一次");
});

void test("v0.4.45+ 普通对话版 aw-patch 条款（CHAT_PATCH_CLAUSE）：三方式齐备＋确认备份口径＋与规划版差异（不提保存方案作废/总览表/时间线）", () => {
	assert.ok(CHAT_PATCH_CLAUSE.includes("aw-patch"), "条款指明围栏 info 串 aw-patch");
	assert.ok(CHAT_PATCH_CLAUSE.includes("覆盖（整份文件换成内容") && CHAT_PATCH_CLAUSE.includes("替换节") && CHAT_PATCH_CLAUSE.includes("追加"), "三种写入方式齐备（覆盖/替换节/追加）");
	assert.ok(CHAT_PATCH_CLAUSE.includes("只能写当前小说目录内的文件") && CHAT_PATCH_CLAUSE.includes("目录会自动创建"), "书内限界＋新文件目录自动创建");
	assert.ok(CHAT_PATCH_CLAUSE.includes("纯讨论、提问、问答、头脑风暴轮次不附补丁块"), "问答/讨论轮次不附补丁块");
	assert.ok(CHAT_PATCH_CLAUSE.includes("不得在用户确认前宣称「已保存/已写入」"), "确认前不得宣称已写入（确认+备份口径与规划版一致）");
	assert.ok(!CHAT_PATCH_CLAUSE.includes("保存方案") && !CHAT_PATCH_CLAUSE.includes("事件线总览") && !CHAT_PATCH_CLAUSE.includes("时间线"), "规划专属内容不进普通对话版（无按钮可作废、无总览表/时间线特则）");
	assert.ok(!STORY_FLOW_PLAN_PATCH_CLAUSE.includes("案头资料/人物档案/<人名>.md"), "规划版与对话版示例路径不同（各自贴用）");
	assert.ok(CHAT_PATCH_CLAUSE.includes("内容必须写在围栏之内、闭合围栏之前"), "普通对话版含规则「内容必须在围栏内」（v0.4.45+ 过早闭合跑偏）");
});

void test("v0.4.45+ 条款换代链 V1→V3／V2→V3（规则 7 围栏内＋微调方式）：新版前缀链成立；两种存量形态按对序（V2 对在前）换代＝种子逐字一致（幂等、不双份）", () => {
	const cur = TASK_PROMPTS["故事流程规划/系统提示词"] ?? "";
	assert.ok(STORY_FLOW_PLAN_PATCH_CLAUSE.includes(STORY_FLOW_PLAN_PATCH_CLAUSE_V2.split("\n").pop() ?? "§"), "V3 保留 V2 的尾行（规则 7 原文在位）");
	assert.ok(!STORY_FLOW_PLAN_PATCH_CLAUSE_V1.includes("内容必须写在围栏之内"), "V1 无规则 7");
	assert.ok(STORY_FLOW_PLAN_PATCH_CLAUSE_V2.includes("内容必须写在围栏之内"), "V2 含规则 7");
	assert.ok(STORY_FLOW_PLAN_PATCH_CLAUSE.includes("内容必须写在围栏之内、闭合围栏之前"), "规则 7 在位");
	assert.ok(STORY_FLOW_PLAN_PATCH_CLAUSE.includes("微调（局部替换") && STORY_FLOW_PLAN_PATCH_CLAUSE.includes("找到＝原文逐字片段"), "V3 含微调方式＋找到/替换为字段");
	assert.ok(CHAT_PATCH_CLAUSE.includes("内容必须写在围栏之内、闭合围栏之前"), "普通对话版含规则「内容必须在围栏内」");
	assert.ok(CHAT_PATCH_CLAUSE.includes("微调（局部替换") && CHAT_PATCH_CLAUSE.includes("同一件事二选一"), "普通对话版含微调方式＋工具分工条款");
	assert.ok(!CHAT_PATCH_CLAUSE.includes("保存方案") && !CHAT_PATCH_CLAUSE.includes("事件线总览") && !CHAT_PATCH_CLAUSE.includes("时间线"), "规划专属内容不进普通对话版");
	// 模拟 applySkillTextUpgrades 对序（includes(to) 先跳过）：V1 形态与 V2 形态两种存量文件都换代＝种子逐字一致
	const applyPairs = (text: string): string => {
		let next = text;
		const pairs: Array<[string, string]> = [
			[STORY_FLOW_PLAN_PATCH_CLAUSE_V2, STORY_FLOW_PLAN_PATCH_CLAUSE],
			[STORY_FLOW_PLAN_PATCH_CLAUSE_V1, STORY_FLOW_PLAN_PATCH_CLAUSE],
		];
		for (const [from, to] of pairs) {
			if (next.includes(to) || !next.includes(from)) continue;
			next = next.replace(from, to);
		}
		return next;
	};
	const v1File = cur.replace(STORY_FLOW_PLAN_PATCH_CLAUSE, STORY_FLOW_PLAN_PATCH_CLAUSE_V1);
	const v2File = cur.replace(STORY_FLOW_PLAN_PATCH_CLAUSE, STORY_FLOW_PLAN_PATCH_CLAUSE_V2);
	assert.equal(applyPairs(v1File), cur, "V1 存量（锚点+V1）换代＝种子逐字一致");
	assert.equal(applyPairs(v2File), cur, "V2 存量（锚点+V2）换代＝种子逐字一致（V2 对先跑、V1 对 includes(to) 跳过、规则 7 不双份）");
	assert.equal(applyPairs(cur), cur, "新装文件两对均跳过（幂等）");
});
