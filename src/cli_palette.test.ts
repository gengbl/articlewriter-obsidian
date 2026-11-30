import { test } from "node:test";
import assert from "node:assert/strict";

import { buildToolArgs, CLI_ACTIONS, cliActionFromCommand, cliShouldShowToolOutput, cliSuggestions, hotkeyToString, mergedCliActions, parseCliInput, parseHotkeyString } from "./cli_palette";

// v0.4.13+（cli-driver）「命令行」面板的纯口径：动词前缀命中（含别名）、歧义前缀取最长、参数文本→args

void test("cliSuggestions：留空＝全表；输入动词前缀＝命中排前；别名也命中", () => {
	assert.equal(cliSuggestions("").length, CLI_ACTIONS.length);
	const s = cliSuggestions("审阅");
	assert.equal(s[0].target, "review_chapter");
	assert.ok(cliSuggestions("deai")[0].target === "deai_chapter", "英文别名命中");
	assert.equal(cliSuggestions("zzz不存在").length, 0, "动词/hint 都不命中＝空候选");
});

void test("parseCliInput：动词前缀命中取剩余参数；歧义前缀取最长动词（读章大纲 优先于 读章）", () => {
	const a = parseCliInput("审阅 12 逻辑要顺");
	assert.ok(a && a.action.target === "review_chapter" && a.rest === "12 逻辑要顺");
	const b = parseCliInput("读章大纲 5");
	assert.ok(b && b.action.target === "read_chapter_outline" && b.rest === "5", "最长动词优先");
	const c = parseCliInput("编写3");
	assert.ok(c && c.action.target === "write_chapter" && c.rest === "3", "动词后不带空格也命中");
	assert.equal(parseCliInput(""), null);
	assert.equal(parseCliInput("随便说点什么"), null, "动词都不命中＝不执行");
});

void test("buildToolArgs：首个数字段＝chapter_num、剩余文本＝instruction；无数字＝只带 instruction（由界面回落当前章）", () => {
	assert.deepEqual(buildToolArgs({ verb: "审阅", kind: "tool", target: "review_chapter", hint: "", needsChapter: true }, "12 逻辑要顺"), { chapter_num: 12, instruction: "逻辑要顺" });
	assert.deepEqual(buildToolArgs({ verb: "续写", kind: "tool", target: "continue_writing", hint: "", needsChapter: true }, "更紧张一点"), { instruction: "更紧张一点" });
	assert.deepEqual(buildToolArgs({ verb: "续写", kind: "tool", target: "continue_writing", hint: "", needsChapter: true }, ""), {});
});

void test("buildToolArgs：读文档取已知文档名（人物关系 优先包含式误伤）、搜索取整段检索词", () => {
	const doc = { verb: "读文档", kind: "tool" as const, target: "read_doc", hint: "", wantsDoc: true };
	assert.deepEqual(buildToolArgs(doc, "人物关系"), { doc_name: "人物关系" });
	assert.deepEqual(buildToolArgs(doc, "世界观"), { doc_name: "世界观" });
	assert.deepEqual(buildToolArgs(doc, ""), {}, "未指名＝工具自己回错误文本提示清单");
	const q = { verb: "搜索", kind: "tool" as const, target: "search_vault", hint: "", wantsQuery: true };
	assert.deepEqual(buildToolArgs(q, "主角 下山"), { query: "主角 下山" });
});

void test("buildToolArgs：无特殊槽位的动作（生成类）＝剩余文本按 instruction 透传", () => {
	const g = { verb: "生成世界观", kind: "tool" as const, target: "generate_worldview", hint: "" };
	assert.deepEqual(buildToolArgs(g, "偏赛博朋克"), { instruction: "偏赛博朋克" });
	assert.deepEqual(buildToolArgs(g, ""), {});
});

void test("cliActionFromCommand：动词＝命令名（）前短名、别名＝命令 id、kind=cmd、hint＝全名", () => {
	const a = cliActionFromCommand({ id: "volume-manage", name: "管理卷（启用/改名/改描述/分配章节/删除）" });
	assert.equal(a.verb, "管理卷");
	assert.deepEqual(a.alias, ["volume-manage"]);
	assert.equal(a.kind, "cmd");
	assert.equal(a.target, "volume-manage");
	assert.ok(a.hint.includes("启用/改名"));
	const b = cliActionFromCommand({ id: "open-outline", name: "打开总大纲 大纲.md" }); // 无括号＝全名当动词
	assert.equal(b.verb, "打开总大纲 大纲.md");
});

void test("mergedCliActions：手写表在前＋派生补全；target 已被手写覆盖＝不重复派生；派生命令可按 id 键入执行", () => {
	const cmds = [
		{ id: "status", name: "小说状态（标题/类型/当前章节/总字数）" }, // 手写表已有 verb=状态 target=status＝应去重
		{ id: "volume-manage", name: "管理卷（启用/改名/改描述/分配章节/删除）" }, // 手写表 target=volume-manage 也有＝去重
		{ id: "pack-chapters", name: "打包章节合集（/pack：…）" }, // 手写没有＝派生补全
	];
	const merged = mergedCliActions(CLI_ACTIONS, cmds);
	const byTarget = merged.filter((a) => a.target === "status");
	assert.equal(byTarget.length, 1); // 去重＝手写动词优先
	assert.equal(byTarget[0].verb, "状态");
	const pack = merged.find((a) => a.target === "pack-chapters");
	assert.ok(pack && pack.verb === "打包章节合集");
	const m = parseCliInput("pack-chapters 1-5", merged); // 英文 id 别名键入（id 须整段前缀命中）
	assert.ok(m && m.action.target === "pack-chapters" && m.rest === "1-5");
	assert.ok(merged.slice(0, CLI_ACTIONS.length).every((a, i) => a === CLI_ACTIONS[i])); // 手写段顺序不变
	// v0.4.13+ Ctrl+P 核心 12＝手写一等入口（置顶短动词），派生不再重复补
	const cmds2 = [{ id: "status-page", name: "打开写字台（当前书/章节/文件一览，点击小说或章节可切换激活）" }, { id: "set-work-dir", name: "选择工作目录（work_dir，对齐 CLI --work_dir）" }];
	const merged2 = mergedCliActions(CLI_ACTIONS, cmds2);
	const desk = merged2.filter((a) => a.target === "status-page");
	assert.equal(desk.length, 1, "面板命令＝手写优先、派生去重");
	assert.equal(desk[0].verb, "写字台");
	assert.ok(merged2[0].target === "set-work-dir" && merged2[1].target === "llm-chat", "核心 12 一等入口置顶");
	const d1 = parseCliInput("写字台", merged2);
	assert.ok(d1 && d1.action.target === "status-page" && d1.rest === "");
	const d2 = parseCliInput("人物关系面板", merged2);
	assert.ok(d2 && d2.action.target === "relationship-panel", "面板别名整段命中");
	const d3 = parseCliInput("场景管理", merged2);
	assert.ok(d3 && d3.action.target === "scene-manage", "「场景管理」不被短动词「场景」截胡（最长动词优先）");
});

void test("parseHotkeyString：修饰键＋主键（大小写/顺序随意、别名归一）；裸键/缺主键/双主键＝null；hotkeyToString 往返稳定", () => {
	assert.deepEqual(parseHotkeyString("Ctrl+Shift+A"), { modifiers: ["Ctrl", "Shift"], key: "A" });
	assert.deepEqual(parseHotkeyString("shift+a"), { modifiers: ["Shift"], key: "A" });
	assert.deepEqual(parseHotkeyString("A + ctrl"), { modifiers: ["Ctrl"], key: "A" }); // 顺序随意
	assert.deepEqual(parseHotkeyString("Cmd+Alt+F5"), { modifiers: ["Meta", "Alt"], key: "F5" });
	assert.deepEqual(parseHotkeyString("option+esc"), { modifiers: ["Alt"], key: "Escape" }); // 别名：option→Alt、esc→Escape
	assert.deepEqual(parseHotkeyString("mod+_"), { modifiers: ["Mod"], key: "Space" }); // _→Space
	assert.equal(parseHotkeyString("A"), null); // 裸键吞打字＝一律拒
	assert.equal(parseHotkeyString("ctrl+"), null); // 只有修饰键
	assert.equal(parseHotkeyString("ctrl+shift+a+b"), null); // 两个主键
	assert.equal(parseHotkeyString(""), null);
	assert.equal(hotkeyToString({ modifiers: ["Mod", "Shift"], key: "A" }), "Mod+Shift+A");
	const rt = parseHotkeyString(hotkeyToString({ modifiers: ["Ctrl", "Shift"], key: "A" }));
	assert.deepEqual(rt, { modifiers: ["Ctrl", "Shift"], key: "A" }); // 存回来的串可再解析
});

// ---------- v0.4.15+ 候选去重（tool 通道 covers）＋ covers 参与键入匹配＋tool 输出面板闸门 ----------

const CMDS = [
	{ id: "rewrite-chapter", name: "重写本章（/rewrite：基于大纲与旧文整体重构）" },
	{ id: "write-chapter", name: "创作章节（/write：按大纲+指令 LLM 流式生成）" },
	{ id: "deai-clean", name: "去AI味（/deai：含 AI 常用词的句子打回 LLM 重写）" },
	{ id: "timeline-generate", name: "生成时间线（/timeline-generate：AI 流式生成书级《时间线.md》）" },
	{ id: "count-all", name: "统计全书各章字数与合计" },
];

void test("mergedCliActions：tool 条目的 covers 覆盖的命令不再派生候选（修「重写/重写本章」双条）", () => {
	const merged = mergedCliActions(CLI_ACTIONS, CMDS);
	const forId = (id: string) => merged.filter((a) => a.target === id);
	assert.equal(forId("rewrite-chapter").length, 0, "重写本章的派生条目被 covers 吃掉");
	assert.equal(merged.filter((a) => a.verb === "重写").length, 1, "「重写」候选只剩 tool 那一条");
	assert.equal(forId("deai-clean").length, 0, "去AI味同理只剩 tool 条目（此前两条动词一字不差）");
	assert.equal(forId("timeline-generate").length, 0, "生成时间线同理");
	assert.equal(forId("count-all").length, 1, "未被 covers 覆盖的命令照常派生");
});

void test("covers 里的命令 id 仍可直接键入＝落到 tool 通道并带参数（比旧的派生条目更强）", () => {
	const merged = mergedCliActions(CLI_ACTIONS, CMDS);
	const hit = parseCliInput("rewrite-chapter 12 改为反派视角", merged);
	assert.equal(hit?.action.target, "rewrite_chapter", "英文 id 命中重写工具条目");
	assert.equal(hit?.rest, "12 改为反派视角");
	const hit2 = parseCliInput("重写 12 改为反派视角", merged);
	assert.equal(hit2?.action.target, "rewrite_chapter");
	assert.deepEqual(buildToolArgs(hit2?.action ?? CLI_ACTIONS[0], hit2?.rest ?? ""), { chapter_num: 12, instruction: "改为反派视角" });
	assert.ok(cliSuggestions("重写", merged).every((a) => a.target !== "rewrite-chapter"), "候选列表里不再出现派生的重写本章");
});

void test("cliShouldShowToolOutput：读类指令总开面板；写作/生成类成功回灌不再重复弹全文、失败文本照开", () => {
	const read = CLI_ACTIONS.find((a) => a.target === "read_chapter") ?? CLI_ACTIONS[0];
	const write = CLI_ACTIONS.find((a) => a.target === "rewrite_chapter") ?? CLI_ACTIONS[0];
	const consecutive = CLI_ACTIONS.find((a) => a.target === "write_chapters_consecutive") ?? CLI_ACTIONS[0];
	assert.equal(cliShouldShowToolOutput(read, "【第12章 正文】\n……"), true, "读类指令＝产物即文本");
	assert.equal(cliShouldShowToolOutput(read, "   "), false, "空文本不开面板");
	assert.equal(cliShouldShowToolOutput(write, "已执行「重写正文」· 第12章。完整结果已在「生成过程」面板展示，是否保存由用户决定。产出内容如下：\n正文"), false, "写作成功回灌＝产物在生成面板");
	assert.equal(cliShouldShowToolOutput(write, "重写正文（第12章）已结束但没有产出（可能取消、被停止或前置校验未过）。"), true, "软失败必须可见");
	assert.equal(cliShouldShowToolOutput(write, "参数 chapter_num 无效（应为正整数章节号）。"), true, "参数错误必须可见");
	assert.equal(cliShouldShowToolOutput(consecutive, "「连续编写」已执行完毕（正文自动保存）：本轮新写 3 章——……"), false, "连续编写成功＝无产物面板重复");
	assert.equal(cliShouldShowToolOutput(consecutive, "「连续编写」已执行但没有新写入正文（可能缺章节大纲或点了停止）。"), true, "软失败可见");
});
