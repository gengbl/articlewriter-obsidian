import test from "node:test";
import assert from "node:assert/strict";

import { DEFAULT_SKILLS } from "./skills_default";
import { TIMELINE_HIERARCHY_BULLET_HARD, TIMELINE_HIERARCHY_BULLET_V1, TIMELINE_HIERARCHY_BULLET_V2 } from "./skills_default";
import { hardTimelineHierarchyText, stripPromptBlock, TIMELINE_FIX_NOTE_HIERARCHY_V1, TIMELINE_FIX_NOTE_HIERARCHY_V2 } from "./prompts";
import { applyWordRangeVars, buildBookOutlineContinuePrompt, buildBookOutlineExtendPrompt, buildBookOutlineGenPrompt, buildChapterOutlineExpandPrompt, buildChapterPrompt, buildContinuePrompt, buildPlanningGuideContinuePrompt, buildPlanningGuidePrompt, buildReviewPrompt, buildRewritePrompt, buildStoryTypeSystemPrompt, buildTimelineGenPrompt, buildVolOutlineChapterPrompt, buildVolOutlineDesignPrompt, buildWorldviewGenPrompt, buildChapterRefFixPrompt, CHAPTER_OUTLINE_EXPAND_SYSTEM_PROMPT, CHAPTER_REF_BAN, findChapterRefLeaks, findChapterRefSentences, fixChapterRefs, parseChapterWithSummary, wordTargetHint, withSharedContextPrefix, CHAT_TOOL_RULES_CLAUSE_V1, CHAT_TOOL_RULES_CLAUSE_V2, CHAT_TOOL_RULES_CLAUSE_V3, CHAT_TOOL_RULES_CLAUSE_V4, CHAT_TOOL_RULES_HEAD, CHAT_TOOL_RULES_HEAD_V1, STORY_FLOW_PLAN_EVENT_GROUNDING, STORY_FLOW_PLAN_EXTEND_ANCHOR, STORY_FLOW_PLAN_EXTEND_CLAUSE, STORY_FLOW_PLAN_STAGE2_OPEN_V1, TASK_PROMPTS } from "./prompts";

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

void test("chapter outline expansion prompt: 1/4 length target, fixed three-part structure, prev-outline block", () => {
	// v0.4.3+：从大纲生成章节的章大纲扩展——输入＝卷大纲拆出的该章段落，输出＝完整章大纲（长度≈该章正文目标字数 1/4）
	const prompt = buildChapterOutlineExpandPrompt({
		chapterNum: 3,
		chapterTitle: "修不完的系统",
		outlineText: "主角接单去修系统。",
		chapterWords: 4000,
		targetWords: 1000,
		contextDocs: "\n【当前大纲来源（本次拆分/写作依据）】\n第3章：主角接单去修系统。",
		prevOutlines: "第2章 试探\n- 本章目标：试探系统边界",
	});
	assert.match(prompt, /第3章《修不完的系统》/);
	assert.match(prompt, /全文约 1000 字（本章正文目标约 4000 字，章大纲长度取其 1\/4）/);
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
	assert.match(CHAPTER_OUTLINE_EXPAND_SYSTEM_PROMPT, /忠实/);
});

void test("chapter outline expansion prompt: 上下文缺【当前大纲来源】时仍附上本段原文（引用清单配置缺失兜底）", () => {
	const prompt = buildChapterOutlineExpandPrompt({
		chapterNum: 4,
		outlineText: "主角在码头与旧友重逢。",
		chapterWords: 3500,
		targetWords: 875,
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
		["chapter-expand", buildChapterOutlineExpandPrompt({ chapterNum: 2, outlineText: "第2章：主角进城。", chapterWords: 4000, targetWords: 1000, contextDocs: ctx }), "扩写成可直接指导正文写作"],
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
	assert.ok(cur.includes(`${STORY_FLOW_PLAN_EXTEND_ANCHOR}\n${STORY_FLOW_PLAN_EXTEND_CLAUSE}`), "种子落位＝upgradeStoryFlowPlanSkill 换代结果（逐字一致＝幂等）");
	assert.ok(!STORY_FLOW_PLAN_EXTEND_CLAUSE.includes(STORY_FLOW_PLAN_EXTEND_ANCHOR), "锚点与条款不得互为子串（换代 replace 才不会错配）");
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
