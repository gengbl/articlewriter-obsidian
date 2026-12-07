// 故事状态.md 的 book_skills（v0.3.4+ 书籍级技能阶段配置）与 auto_book（v0.4.1+ 全自动建书配置）纯函数测试：format/parse 往返、非法结构回落、清洗（trim/去重/丢非法项/白名单键）、固定键序与空省略、extraKeys 白名单、bookSkillPhaseKey 映射、autoBookMissing 缺参判定。
import test from "node:test";
import assert from "node:assert/strict";

import {
	BOOK_SKILL_PHASE_KEYS,
	bookSkillPhaseKey,
	autoBookMissing,
	findChapterByStateKey,
	formatStateDoc,
	parseStateDoc,
	type StoryState,
} from "./state_doc";

const baseState = (): StoryState => ({
	version: 2,
	title: "测试书",
	genre: "科幻",
	writing_style: "冷硬",
	current_chapter: null,
	total_words: 0,
	use_summaries: false,
	use_volumes: false,
	chapters: {},
	created_at: "2026-01-01",
	updated_at: "2026-01-02",
});

void test("book_skills format→parse 往返等值（五阶段各一组技能名）", () => {
	const st = baseState();
	st.book_skills = {
		worldview: ["世界观生成框架"],
		planning: ["反转钩子设计"],
		outline: ["多线叙事", "伏笔埋设"],
		volume_outline: ["卷间张力"],
		writing: ["短句节奏"],
	};
	const doc = formatStateDoc(st);
	const back = parseStateDoc(doc);
	assert.ok(back.state);
	assert.deepEqual(back.state.book_skills, {
		worldview: ["世界观生成框架"],
		planning: ["反转钩子设计"],
		outline: ["多线叙事", "伏笔埋设"],
		volume_outline: ["卷间张力"],
		writing: ["短句节奏"],
	} satisfies StoryState["book_skills"]);
	const st2 = baseState();
	st2.book_skills = { worldview: [], planning: ["甲"], outline: [], volume_outline: [], writing: ["乙"] };
	assert.deepEqual(parseStateDoc(formatStateDoc(st2)).state?.book_skills, { planning: ["甲"], writing: ["乙"] }); // 空数组阶段写出即省略、解析后不再出现
});

void test("format：按 BOOK_SKILL_PHASE_KEYS 固定键序写出；空数组阶段省略；全空则整键省略", () => {
	const st = baseState();
	st.book_skills = { worldview: ["世界观生成框架"], planning: [], outline: [], volume_outline: ["卷级节奏"], writing: ["钩子", "留白"] };
	const doc = formatStateDoc(st);
	const iWV = doc.indexOf("worldview:");
	const iVO = doc.indexOf("volume_outline:");
	const iW = doc.indexOf("writing:");
	assert.ok(iWV >= 0, "worldview 应写出");
	assert.ok(iWV < iVO, "worldview 应在 volume_outline 之前（固定键序首位）");
	assert.ok(iVO >= 0 && iW > iVO, "volume_outline 应在 writing 之前");
	assert.ok(!/^\s+planning:/m.test(doc), "空数组阶段应省略");
	assert.ok(!/^\s+outline:/m.test(doc), "空数组阶段应省略（outline 行不误匹配 volume_outline）");

	const st2 = baseState();
	st2.book_skills = { worldview: [], planning: [], outline: [], volume_outline: [], writing: [] };
	assert.ok(!formatStateDoc(st2).includes("book_skills"), "全空时整个 book_skills 键省略");

	const doc3 = formatStateDoc(baseState()); // 未配置（字段缺省）也不写
	assert.ok(!doc3.includes("book_skills"));
});

void test("parse：非法结构（数组/字符串/null）与未知键回落 undefined；未知键不误入 extra", () => {
	const bad = (bookSkillsYaml: string): string => `---\ntitle: x\nbook_skills: ${bookSkillsYaml}\n---\n正文\n`;
	for (const y of ["[]", '"反转"', "null", "42"]) {
		assert.equal(parseStateDoc(bad(y)).state?.book_skills, undefined, `标量/数组输入应回落：${y}`);
	}
	const r = parseStateDoc(bad("{ unknown_phase: [a], planning: [甲] }"));
	assert.deepEqual(r.state?.book_skills, { planning: ["甲"] });
	assert.equal(r.extra, undefined, "book_skills 属已知键，不应进入 extra");
});

void test("parse 清洗：trim、去重、空串与对象/布尔条目丢弃、裸数字转字符串；清洗后全空回落 undefined", () => {
	const doc = "---\ntitle: x\nbook_skills:\n  planning: [\" 反转 \", 反转, \"\", 5, {a: 1}, null, 钩子]\n  writing: [\"\"]\n---\n";
	const r = parseStateDoc(doc);
	assert.deepEqual(r.state?.book_skills, { planning: ["反转", "5", "钩子"] });

	const doc2 = "---\ntitle: x\nbook_skills:\n  planning: [\" \", \"\"]\n---\n";
	assert.equal(parseStateDoc(doc2).state?.book_skills, undefined);
});

void test("parse：旧文档无 book_skills 键 → 字段缺省（undefined），不影响其余字段", () => {
	const r = parseStateDoc("---\ntitle: 老书\n---\n");
	assert.ok(r.state);
	assert.equal(r.state.book_skills, undefined);
	assert.equal(r.state.title, "老书");
});

void test("BOOK_SKILL_PHASE_KEYS 与 bookSkillPhaseKey：五键固定、下标映射、越界 undefined", () => {
	assert.deepEqual([...BOOK_SKILL_PHASE_KEYS], ["worldview", "planning", "outline", "volume_outline", "writing"]);
	assert.equal(bookSkillPhaseKey(0), "worldview");
	assert.equal(bookSkillPhaseKey(4), "writing");
	assert.equal(bookSkillPhaseKey(5), undefined);
	assert.equal(bookSkillPhaseKey(-1), undefined);
});

// ---------- auto_book（v0.4.1+ 全自动建书配置并入状态文档） ----------

void test("auto_book format→parse 往返等值；format 固定键序（start/end/chapters/volumes/chapter_counts/overwrite）", () => {
	const st = baseState();
	st.use_volumes = true;
	st.one_line = "守桥人每十年换一次桥魂";
	st.auto_book = { start: "planning", end: "bodies", volumes: 3, chapter_counts: [20, 20, 20], overwrite: true };
	const doc = formatStateDoc(st);
	const back = parseStateDoc(doc);
	assert.ok(back.state);
	assert.deepEqual(back.state.auto_book, {
		start: "planning", end: "bodies", volumes: 3, chapter_counts: [20, 20, 20], overwrite: true,
	} satisfies StoryState["auto_book"]);
	// 嵌套键都带两空格缩进：避免误匹配顶层 use_volumes 等包含 "volumes:" 的键
	const iStart = doc.indexOf("\n  start:");
	const iEnd = doc.indexOf("\n  end:");
	const iVol = doc.indexOf("\n  volumes:");
	const iCnt = doc.indexOf("\n  chapter_counts:");
	const iOw = doc.indexOf("\n  overwrite:");
	assert.ok(iStart >= 0 && iStart < iEnd, "start 在 end 之前");
	assert.ok(iEnd < iVol && iVol < iCnt && iCnt < iOw, "end < volumes < chapter_counts < overwrite");
	assert.ok(doc.indexOf("auto_book:") < iStart, "auto_book 键在块内容之前（嵌套写出）");
});

void test("auto_book format：未配置/非法/清洗后全空 → 整键省略；start=worldview 默认值经 parse 归一照常写出", () => {
	assert.ok(!formatStateDoc(baseState()).includes("auto_book"), "字段缺省不写");
	const st = baseState();
	st.auto_book = {};
	assert.ok(!formatStateDoc(st).includes("auto_book"), "空对象不写");
	st.auto_book = { chapters: 0, volumes: -1, chapter_counts: [], start: "nope" as never, overwrite: undefined };
	assert.ok(!formatStateDoc(st).includes("auto_book"), "normalize 清洗后全空不写");
	st.auto_book = { start: "worldview", overwrite: false };
	const doc = formatStateDoc(st);
	assert.ok(doc.includes("start: worldview"), "start=worldview 仍写出（保持键序归一）");
	assert.ok(doc.includes("overwrite: false"), "overwrite=false 是有效配置、写出");
});

void test("auto_book parse：非法结构回落 undefined；未知键不误入 extra；字段非法各自忽略", () => {
	const bad = parseStateDoc("---\nauto_book: true\n---\n");
	assert.ok(bad.state);
	assert.equal(bad.state.auto_book, undefined);
	const arr = parseStateDoc("---\nauto_book: [1, 2]\n---\n");
	assert.equal(arr.state?.auto_book, undefined);
	const doc = parseStateDoc("---\ntitle: 老书\nauto_book:\n  chapters: 30\n  bogus: x\n---\n");
	assert.ok(doc.state);
	assert.deepEqual(doc.state.auto_book, { chapters: 30 }, "非法字段 bogus 忽略、合法字段保留");
	assert.ok(!("bogus" in (doc.extra ?? {})), "auto_book 在白名单：其内部键不误入 extra");
});

void test("auto_book parse 清洗：chapter_counts 数组含非法项整条丢弃 / 分隔字符串（逗号、顿号、空白混用）解析；posInt 宽松；非法 stage 忽略", () => {
	const s1 = parseStateDoc("---\nauto_book:\n  chapter_counts: [10, x, 12]\n---\n");
	assert.equal(s1.state?.auto_book?.chapter_counts, undefined, "数组含非法项整条丢弃");
	const s2 = parseStateDoc("---\nauto_book:\n  chapter_counts: 8，10 12\n---\n");
	assert.deepEqual(s2.state?.auto_book?.chapter_counts, [8, 10, 12], "分隔字符串（顿号/空白）解析");
	const s3 = parseStateDoc("---\nauto_book:\n  chapter_counts: \"[8, 10]\"\n---\n");
	assert.deepEqual(s3.state?.auto_book?.chapter_counts, [8, 10], "带引号的方括号字符串也解析");
	const s4 = parseStateDoc("---\nauto_book:\n  chapters: \"30\"\n  start: nope\n  end: book-outline\n---\n");
	assert.deepEqual(s4.state?.auto_book, { end: "book-outline", chapters: 30 }, "数字字符串接受、非法 stage 忽略");
	const s5 = parseStateDoc("---\nauto_book:\n  chapter_counts: 12\n---\n");
	assert.deepEqual(s5.state?.auto_book?.chapter_counts, [12], "标量单值＝各卷同章数");
});

void test("autoBookMissing：按模式与起始节点判缺参（空数组＝免交互开跑）", () => {
	assert.deepEqual(autoBookMissing("设定", { chapters: 30 }, true, "worldview"), []);
	assert.deepEqual(autoBookMissing("设定", { volumes: 3, chapter_counts: [10] }, false, "worldview"), [], "各卷章数长度 1（末值复制兜底）视为齐全");
	assert.deepEqual(autoBookMissing("", undefined, true, "worldview"), ["一句话设定（one_line）", "全书总章数（auto_book.chapters）"]);
	assert.deepEqual(autoBookMissing("设定", undefined, false, "planning"), ["卷数（auto_book.volumes）", "各卷章数（auto_book.chapter_counts）"]);
	assert.deepEqual(autoBookMissing("", { volumes: 3, chapter_counts: [10, 10, 10] }, false, "bodies"), [], "非 worldview 起跑不要求一句话设定");
	assert.deepEqual(autoBookMissing("设定", { chapters: 30, volumes: 3 }, false, "worldview"), ["各卷章数（auto_book.chapter_counts）"], "分卷模式忽略平铺 chapters 键");
});

// v0.4.3+：书级后 N 章（next_chapters）——与 prev_chapters 同口径：仅显式数字写回、非负整数有效、未配置省略
void test("next_chapters format→parse 往返；未配置不写；0 有意义（关闭后章窗口）", () => {
	const st = baseState();
	st.next_chapters = 2;
	assert.equal(parseStateDoc(formatStateDoc(st)).state?.next_chapters, 2);
	const st0 = baseState();
	st0.next_chapters = 0;
	const doc0 = formatStateDoc(st0);
	assert.match(doc0, /^next_chapters: 0$/m, "0 显式写出（≠未配置）");
	assert.equal(parseStateDoc(doc0).state?.next_chapters, 0);
	assert.ok(!formatStateDoc(baseState()).includes("next_chapters"), "未配置不写");
});

void test("next_chapters 清洗：负数/小数/字符串数字/缺键 → undefined；键在白名单内不落 extra", () => {
	const bad = ["next_chapters: -1", "next_chapters: 1.5", 'next_chapters: "3"', "next_chapters: abc"];
	for (const fm of bad) {
		const r = parseStateDoc(`---\n${fm}\n---\n`);
		assert.equal(r.state?.next_chapters, undefined, fm);
		assert.equal(r.extra, undefined, `${fm} → 不落 extra`);
	}
	const ok = parseStateDoc("---\nnext_chapters: 3\nprev_chapters: 2\n---\n");
	assert.equal(ok.state?.next_chapters, 3);
	assert.equal(ok.state?.prev_chapters, 2, "prev_chapters 收敛到同一清洗函数后行为不变");
});

void test("ai_expand_chapter_outline format→parse 往返；缺省不写；非布尔值视为未设置", () => {
	// v0.4.3+：从大纲生成章节时是否 AI 扩展章大纲（缺省 undefined＝按开处理）
	const st = baseState();
	st.ai_expand_chapter_outline = false;
	const text = formatStateDoc(st);
	assert.match(text, /^ai_expand_chapter_outline: false$/m);
	assert.equal(parseStateDoc(text).state?.ai_expand_chapter_outline, false);
	const on = parseStateDoc("---\nai_expand_chapter_outline: true\n---\n");
	assert.equal(on.state?.ai_expand_chapter_outline, true);
	assert.ok(!formatStateDoc(baseState()).includes("ai_expand_chapter_outline"), "未配置不写（缺省＝开）");
	const bad = parseStateDoc('---\nai_expand_chapter_outline: "yes"\n---\n');
	assert.equal(bad.state?.ai_expand_chapter_outline, undefined);
	assert.equal(bad.extra, undefined, "键在白名单内不落 extra");
});

void test("ai_outline_cast format→parse 往返；缺省不写；非布尔值视为未设置", () => {
	// v0.4.3+：大纲阶段是否抽取人物/关系并分层写入（缺省 undefined＝按开处理）
	const st = baseState();
	st.ai_outline_cast = false;
	const text = formatStateDoc(st);
	assert.match(text, /^ai_outline_cast: false$/m);
	assert.equal(parseStateDoc(text).state?.ai_outline_cast, false);
	assert.equal(parseStateDoc("---\nai_outline_cast: true\n---\n").state?.ai_outline_cast, true);
	assert.ok(!formatStateDoc(baseState()).includes("ai_outline_cast"), "未配置不写（缺省＝开）");
	const bad = parseStateDoc('---\nai_outline_cast: "on"\n---\n');
	assert.equal(bad.state?.ai_outline_cast, undefined);
	assert.equal(bad.extra, undefined, "键在白名单内不落 extra");
});

// ---------- v0.4.9+ findChapterByStateKey（《故事状态.md》current_chapter → 章节清单里的那一章；「新建场景 · 级别」的「章级」候选定位） ----------

const chRows = () => [
	{ key: "1", num: 1 }, // 书级（未归属卷）章
	{ key: "v1:2", num: 2, vol: "v1" },
	{ key: "v2:2", num: 2, vol: "v2" },
];

void test("findChapterByStateKey：复合键精确命中（含 vol 前缀）", () => {
	assert.equal(findChapterByStateKey(chRows(), "v2:2")?.key, "v2:2");
	assert.equal(findChapterByStateKey(chRows(), "1")?.key, "1");
	assert.equal(findChapterByStateKey(chRows(), "  v1:2 ")?.key, "v1:2", "首尾空白先 trim");
});

void test("findChapterByStateKey：旧状态残留的裸数字键按章号兜底（不比卷）", () => {
	// 键 "2" 精确匹配不到（清单里只有 v1:2/v2:2）→ 按章号 2 兜底，取阅读序在前的那条
	assert.equal(findChapterByStateKey(chRows(), "2")?.key, "v1:2");
});

void test("findChapterByStateKey：带卷前缀的键不会命中他卷同章号；空/非法键＝undefined", () => {
	assert.equal(findChapterByStateKey([{ key: "v9:3", num: 3, vol: "v9" }], "v1:3"), undefined, "卷域不同＝不误连");
	assert.equal(findChapterByStateKey(chRows(), ""), undefined);
	assert.equal(findChapterByStateKey(chRows(), null), undefined);
	assert.equal(findChapterByStateKey(chRows(), undefined), undefined);
	assert.equal(findChapterByStateKey(chRows(), "abc"), undefined, "章号 NaN＝未命中");
	assert.equal(findChapterByStateKey(chRows(), "v1:x"), undefined);
});

void test("章节元数据清洗（v0.4.18+ asStr 口径）：title/volume 为对象/数组＝脏数据 → 空串与未定义，不再产出 \"[object Object]\"", () => {
	const doc = ["---", "title: 书", "chapters:", "  '1':", "    title:", "      nested: 1", "    volume:", "      - x", "    words: 12", "---", ""].join("\n");
	const state = parseStateDoc(doc).state;
	const meta = state?.chapters?.["1"];
	assert.ok(meta, "脏字段不该让整条章节被丢");
	assert.equal(meta.title, "", "对象 title → 空串（旧口径会写 \"[object Object]\"）");
	assert.equal(meta.volume, undefined, "数组 volume → 未定义");
	assert.equal(meta.words, 12, "数字字段不受影响");
});

void test("v0.4.23+ chars/words_at 往返：写出含标点字数与字数事实源标记，解析原样回来；旧文档缺键＝undefined 不误造 0", () => {
	const st = baseState();
	st.words_at = "2026-01-03T10:00:00.000Z";
	st.chapters = { "1": { title: "初见", words: 1200, chars: 1500 }, "2": { title: "旧章", words: 900 } }; // 第 2 条未同步＝无 chars
	const doc = formatStateDoc(st);
	const back = parseStateDoc(doc);
	assert.equal(back.state?.words_at, "2026-01-03T10:00:00.000Z");
	assert.equal(back.state?.chapters["1"].chars, 1500);
	assert.equal(back.state?.chapters["2"].chars, undefined, "缺 chars 键＝未同步，不回落 0（展示侧据此隐藏含标点读数）");
	assert.ok(!/words_at:\s*$/.test(doc), "words_at 写出必须带值");
	const old = parseStateDoc("---\ntitle: 老书\nchapters:\n  '1':\n    title: 甲\n    words: 500\n---\n");
	assert.equal(old.state?.words_at, undefined, "旧文档无 words_at＝未做过插件侧字数维护（漂移自检会补扫）");
	assert.equal(old.state?.chapters["1"].chars, undefined);
});

void test("v0.4.23+ chars 清洗：非数字/负数＝丢弃该键；words_at 空白＝省略不写", () => {
	const bad = parseStateDoc("---\nchapters:\n  '1':\n    title: 甲\n    words: 5\n    chars: abc\n---\n");
	assert.equal(bad.state?.chapters["1"].chars, undefined, "chars=abc → 未定义");
	const neg = parseStateDoc("---\nchapters:\n  '1':\n    title: 甲\n    words: 5\n    chars: -3\n---\n");
	assert.equal(neg.state?.chapters["1"].chars, undefined, "负数视为脏数据");
	const st = baseState();
	st.words_at = "   ";
	assert.ok(!formatStateDoc(st).includes("words_at"), "空白 words_at＝不写出");
});

// ---------- v0.4.23+ 写作周期（plan_end：终点＝计划完结日；起点＝created_at 创建日、不存字段） ----------

void test("写作周期 format→parse 往返；未配置整键省略", () => {
	const st = baseState();
	st.plan_end = "2026-12-31";
	const doc = formatStateDoc(st);
	assert.match(doc, /^plan_end: 2026-12-31$/m);
	const back = parseStateDoc(doc);
	assert.equal(back.state?.plan_end, "2026-12-31");
	assert.equal(back.extra, undefined, "plan_end 在白名单内不落 extra");
	assert.ok(!formatStateDoc(baseState()).includes("plan_end"), "未配置不写");
});

void test("写作周期 parse 清洗：非 YYYY-MM-DD / 不存在日历日 / 缺键 → undefined", () => {
	for (const v of ["2026/01/01", "2026-1-1", "2026-02-30", "abc", "26-12-31"]) {
		const r = parseStateDoc(`---\nplan_end: ${v}\n---\n`);
		assert.equal(r.state?.plan_end, undefined, `非法日期回落：${v}`);
	}
	const old = parseStateDoc("---\ntitle: 老书\n---\n");
	assert.equal(old.state?.plan_end, undefined, "旧文档无 plan_end＝未设置（仪表盘走引导态）");
});

// ---------- v0.4.23+ book_words（全书计划总字数：设了＝仪表盘全书进度分母直接用它） ----------

void test("book_words format→parse 往返；未配置不写；与 daily_words 同一正整数清洗", () => {
	const st = baseState();
	st.book_words = 300000;
	const doc = formatStateDoc(st);
	assert.match(doc, /^book_words: 300000$/m);
	assert.equal(parseStateDoc(doc).state?.book_words, 300000);
	assert.ok(!formatStateDoc(baseState()).includes("book_words"), "未配置不写");
});

void test("book_words 清洗：0/负数/小数/非数字字符串 → undefined；键在白名单内不落 extra", () => {
	for (const fm of ["book_words: 0", "book_words: -5", "book_words: 1.5", "book_words: abc", 'book_words: "30万"']) {
		const r = parseStateDoc(`---\n${fm}\n---\n`);
		assert.equal(r.state?.book_words, undefined, fm);
		assert.equal(r.extra, undefined, `${fm} → 不落 extra`);
	}
	const ok = parseStateDoc("---\nbook_words: \"300000\"\n---\n");
	assert.equal(ok.state?.book_words, 300000, "纯数字字符串接受（容错手改 frontmatter）");
});
