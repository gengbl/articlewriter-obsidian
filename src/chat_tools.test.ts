import test from "node:test";
import assert from "node:assert/strict";

import { CHAT_DOC_EDIT_TOOLS, CHAT_TOOLS, CHAT_TOOLS_PAYLOAD, CHAT_WRITING_TOOLS, CHAPTER_NUM_ARG_KEYS, type ChatToolDef, DOC_NAME_ARG_KEYS, FILE_PATH_ARG_KEYS, LINE_END_ARG_KEYS, LINE_START_ARG_KEYS, MAX_TOOL_ROUNDS, READ_FILE_PAGE_CHARS, normalizeDocName, normalizeFilePath, nearestToolNames, paginateFileText, parseToolArgs, pickLiteralEdits, pickNumberArg, pickStringArg, pickStringArrayArg, resolveToolName, TOOL_NAME_ALIASES, TOOL_RESULT_MAX_CHARS, unknownToolHint } from "./chat_tools";

void test("parseToolArgs：合法 JSON/空串/非法 JSON/数组与非对象均安全", () => {
	assert.deepEqual(parseToolArgs('{"chapter_num": 3}'), { chapter_num: 3 });
	assert.deepEqual(parseToolArgs(""), {});
	assert.deepEqual(parseToolArgs("{坏 JSON"), {});
	assert.deepEqual(parseToolArgs("[1,2]"), {});
	assert.deepEqual(parseToolArgs('"字符串"'), {});
	assert.deepEqual(parseToolArgs("null"), {});
});

void test("工具清单：名字唯一、均带 object 参数模式与描述（function calling 契约形状）", () => {
	const names = CHAT_TOOLS.map((t) => t.name);
	assert.equal(new Set(names).size, names.length);
	for (const t of CHAT_TOOLS) {
		assert.ok(t.description.length > 10, t.name);
		assert.equal(t.parameters.type, "object");
	}
	assert.deepEqual(
		names,
		["read_chapter", "read_doc", "read_file", "list_chapters", "list_files", "search_vault", "review_chapter", "continue_writing", "rewrite_chapter", "write_chapter", "polish_chapter", "deai_chapter", "read_chapter_outline", "read_volume_outline", "set_current_chapter", "save_content_to_file", "edit_file", "update_section", "append_doc", "delete_file", "upsert_character", "upsert_scene", "upsert_timeline_entry", "set_relationship", "undo_last_doc_edit", "list_backups", "restore_backup", "move_file", "generate_worldview", "generate_planning_guide", "generate_timeline", "generate_book_outline", "generate_vol_outline", "outline_to_chapters", "write_chapters_consecutive"]
	);
});

void test("轮次与结果上限常量在合理区间（read_file 分段必须留出自头部/尾部的头寸）", () => {
	assert.equal(MAX_TOOL_ROUNDS, 5);
	assert.ok(TOOL_RESULT_MAX_CHARS >= 4000 && TOOL_RESULT_MAX_CHARS <= 20000);
	assert.ok(READ_FILE_PAGE_CHARS < TOOL_RESULT_MAX_CHARS, "分段上限低于总截断上限，否则尾部「下一段从第 N 行」会被裁掉");
});

void test("CHAT_TOOLS_PAYLOAD：OpenAI function calling 包裹形状与登记表一致", () => {
	assert.equal(CHAT_TOOLS_PAYLOAD.length, CHAT_TOOLS.length);
	CHAT_TOOLS_PAYLOAD.forEach((p, i) => {
		assert.equal(p.type, "function");
		assert.equal(p.function.name, CHAT_TOOLS[i].name);
		assert.equal(typeof p.function.parameters, "object");
	});
});

void test("TOOL_NAME_ALIASES（v0.4.7+ 工具名容错）：别名一律指向登记表里真实存在的工具", () => {
	const real = new Set(CHAT_TOOLS.map((d) => d.name));
	for (const [from, to] of Object.entries(TOOL_NAME_ALIASES)) {
		assert.ok(real.has(to), `别名「${from}」指向不存在的工具「${to}」`);
		assert.ok(!real.has(from), `别名「${from}」本身就是真工具名（应删该条）`);
	}
});

void test("CHAT_DOC_EDIT_TOOLS（v0.4.24+ 闲聊闸门名单）：全部是真工具、与写作/生成名单不重叠", () => {
	const real = new Set(CHAT_TOOLS.map((d) => d.name));
	for (const n of CHAT_DOC_EDIT_TOOLS) assert.ok(real.has(n), `「${n}」不在 CHAT_TOOLS 登记表里`);
	const overlap = [...CHAT_DOC_EDIT_TOOLS, ...CHAT_WRITING_TOOLS, "generate_worldview"];
	assert.equal(new Set(overlap).size, overlap.length, "改文档/写作/生成名单互斥（闸门按名单拦，重叠＝口径漂移）");
	for (const n of ["edit_file", "update_section", "append_doc", "delete_file", "move_file", "upsert_character", "upsert_scene", "upsert_timeline_entry", "set_relationship", "undo_last_doc_edit", "restore_backup"]) {
		assert.ok(CHAT_DOC_EDIT_TOOLS.includes(n), `改文档工具「${n}」必须在名单里`);
	}
});

void test("resolveToolName：真名原样、别名改派、未知原样返回（v0.4.18+ read_file 已是真名）", () => {
	assert.deepEqual(resolveToolName("read_doc"), { name: "read_doc", mapped: false });
	assert.deepEqual(resolveToolName("read_file"), { name: "read_file", mapped: false });
	assert.deepEqual(resolveToolName("edit_file"), { name: "edit_file", mapped: false }); // v0.4.18+ 改文档工具是真名，不再改派到 save_content_to_file
	assert.deepEqual(resolveToolName("append_file"), { name: "append_doc", mapped: true });
	assert.deepEqual(resolveToolName("add_character"), { name: "upsert_character", mapped: true });
	assert.deepEqual(resolveToolName("cat"), { name: "read_file", mapped: true });
	assert.deepEqual(resolveToolName("GREP"), { name: "search_vault", mapped: true });
	assert.deepEqual(resolveToolName("teleport"), { name: "teleport", mapped: false });
});

void test("nearestToolNames/unknownToolHint：读文件类拼错名指向 read_file/read_doc，提示里带全量名单", () => {
	const c = nearestToolNames("read_all");
	assert.ok(c.length >= 2);
	assert.ok(c.includes("read_file"), "read_file 上线后应进候选");
	assert.ok(c.includes("read_doc"));
	const hint = unknownToolHint("read_all");
	assert.ok(hint.includes("没有名为「read_all」的工具"));
	assert.ok(hint.includes("read_file"));
	assert.ok(hint.includes("可用工具："));
	assert.ok(unknownToolHint("teleportzzz").includes("可用工具："));
});

void test("normalizeDocName：去《》/.md/目录前缀＋同义表", () => {
	assert.equal(normalizeDocName("《时间线.md》"), "时间线");
	assert.equal(normalizeDocName("我的工作/写书计划/书/案头资料/世界观.md"), "世界观");
	assert.equal(normalizeDocName("书籍大纲"), "大纲");
	assert.equal(normalizeDocName("年表"), "时间线");
	assert.equal(normalizeDocName(" 故事状态 "), "故事状态");
	assert.equal(normalizeDocName("瞎写的"), "瞎写的");
	assert.equal(normalizeDocName(""), "");
});

void test("pickStringArg/pickNumberArg：参数键与写法都宽松", () => {
	assert.equal(pickStringArg({ path: "时间线" }, DOC_NAME_ARG_KEYS), "时间线");
	assert.equal(pickStringArg({ name: " 世界观 ", doc_name: "" }, DOC_NAME_ARG_KEYS), "世界观");
	assert.equal(pickStringArg({}, DOC_NAME_ARG_KEYS), "");
	assert.equal(pickNumberArg({ chapter_num: 3 }, CHAPTER_NUM_ARG_KEYS), 3);
	assert.equal(pickNumberArg({ chapter: "第18章" }, CHAPTER_NUM_ARG_KEYS), 18);
	assert.equal(pickNumberArg({ n: "12" }, CHAPTER_NUM_ARG_KEYS), 12);
	assert.ok(Number.isNaN(pickNumberArg({ foo: "abc" }, CHAPTER_NUM_ARG_KEYS)));
});

void test("normalizeFilePath（v0.4.18+ read_file）：剥引号/《》、缺扩展名补 .md、基名用于文件名匹配", () => {
	assert.deepEqual(normalizeFilePath("《AI提示词/创作章节-write.md》"), { cleaned: "AI提示词/创作章节-write.md", variants: ["AI提示词/创作章节-write.md"], base: "创作章节-write" });
	assert.deepEqual(normalizeFilePath(" AI提示词/创作章节-write "), {
		cleaned: "AI提示词/创作章节-write",
		variants: ["AI提示词/创作章节-write", "AI提示词/创作章节-write.md"],
		base: "创作章节-write",
	});
	assert.deepEqual(normalizeFilePath("时间线"), { cleaned: "时间线", variants: ["时间线", "时间线.md"], base: "时间线" });
	assert.deepEqual(normalizeFilePath("/AI提示词/x.md"), { cleaned: "AI提示词/x.md", variants: ["AI提示词/x.md"], base: "x" }); // 库内路径都是相对的：开头斜杠剥掉
	assert.deepEqual(normalizeFilePath(""), { cleaned: "", variants: [], base: "" });
	assert.equal(pickStringArg({ file: "AI提示词/x.md" }, FILE_PATH_ARG_KEYS), "AI提示词/x.md");
	assert.equal(pickNumberArg({ start: 12 }, LINE_START_ARG_KEYS), 12);
	assert.equal(pickNumberArg({ to: 40 }, LINE_END_ARG_KEYS), 40);
});

void test("paginateFileText：默认整段、行号内联、按 maxChars 分段并回报 hasMore", () => {
	const five = "a\nb\nc\nd\ne";
	const all = paginateFileText(five, null, null, 9000);
	assert.deepEqual({ start: all.start, end: all.end, total: all.total, hasMore: all.hasMore }, { start: 1, end: 5, total: 5, hasMore: false });
	assert.equal(all.body, "1\ta\n2\tb\n3\tc\n4\td\n5\te");
	const win = paginateFileText(five, 3, 4, 9000);
	assert.deepEqual({ start: win.start, end: win.end, hasMore: win.hasMore }, { start: 3, end: 4, hasMore: true });
	assert.equal(win.body, "3\tc\n4\td");
	const long = Array.from({ length: 5 }, () => "x".repeat(100)).join("\n");
	const page = paginateFileText(long, null, null, 250); // 每行开销 100+8＝108 → 两行封不住第三行
	assert.deepEqual({ start: page.start, end: page.end, hasMore: page.hasMore }, { start: 1, end: 2, hasMore: true });
	assert.ok(page.body.length <= 250);
	const next = paginateFileText(long, page.end + 1, null, 250);
	assert.deepEqual({ start: next.start, end: next.end, hasMore: next.hasMore }, { start: 3, end: 4, hasMore: true });
});

void test("paginateFileText 边界：超出总行数回落末行、超长单行至少给一行、endLine<start 视为整段", () => {
	const five = "a\nb\nc\nd\ne";
	const over = paginateFileText(five, 99, null, 9000);
	assert.deepEqual({ start: over.start, end: over.end, hasMore: over.hasMore }, { start: 5, end: 5, hasMore: false });
	const one = paginateFileText("x".repeat(500), null, null, 100);
	assert.deepEqual({ start: one.start, end: one.end, total: one.total, hasMore: one.hasMore }, { start: 1, end: 1, total: 1, hasMore: false });
	const lo = paginateFileText(five, null, 0, 9000);
	assert.deepEqual({ start: lo.start, end: lo.end }, { start: 1, end: 5 });
	assert.equal(paginateFileText("", null, null, 9000).total, 1);
	assert.equal(paginateFileText(five, Number.NaN, null, 9000).start, 1);
});

void test("pickLiteralEdits／pickStringArrayArg（v0.4.18+ 改文档工具参数容错）：键名宽松、非对象项跳过", () => {
	assert.deepEqual(pickLiteralEdits({ edits: [{ find: "甲", replace: "乙" }, { old: "旧", new_text: "新" }, "垃圾", null] }), [{ find: "甲", replace: "乙" }, { find: "旧", replace: "新" }]);
	assert.deepEqual(pickLiteralEdits({ changes: [{ find: "a", replace: "b" }] }), [{ find: "a", replace: "b" }]);
	assert.deepEqual(pickLiteralEdits({}), []);
	assert.deepEqual(pickStringArrayArg({ abilities: [" 剑修 ", "", 3] }, ["abilities"]), ["剑修", "3"]);
	assert.deepEqual(pickStringArrayArg({ chars: "单值不算数组" }, ["chars"]), []);
});

void test("v0.4.18+ 改文档工具登记表：六个新工具齐备、必填参数与 scope enum 在位", () => {
	const byName = (n: string): ChatToolDef | undefined => CHAT_TOOLS.find((d) => d.name === n);
	// parameters 是 JSON Schema（Record<string, unknown>）＝只能逐层收窄，不做整体断言
	const requiredOf = (d: ChatToolDef): string[] => (Array.isArray(d.parameters.required) ? d.parameters.required.map(String) : []);
	const enumOf = (d: ChatToolDef, key: string): string[] => {
		const props = d.parameters.properties;
		const prop = typeof props === "object" && props !== null ? (props as Record<string, unknown>)[key] : undefined;
		const en = typeof prop === "object" && prop !== null ? (prop as Record<string, unknown>).enum : undefined;
		return Array.isArray(en) ? en.map(String) : [];
	};
	const expected: Record<string, string[]> = {
		edit_file: ["path", "edits"],
		update_section: ["path", "heading"], // v0.4.24+：body 不再必填（delete 不需要、replace 空 body＝清空该节）
		delete_file: ["path"], // v0.4.24+：删除文件＝移入 _backup/对话删除_<ts>/（可撤销）
		move_file: ["path", "dest"], // v0.4.24+：改名/移动（书稿章节文件拒动、目标已存在拒覆盖）
		restore_backup: ["backup_id"], // v0.4.24+：恢复指定某笔备份
		append_doc: ["path", "text"],
		upsert_character: ["name"],
		upsert_scene: ["scene_id"],
		upsert_timeline_entry: ["time", "title"],
		set_relationship: ["a", "b"],
	};
	for (const [name, req] of Object.entries(expected)) {
		const d = byName(name);
		assert.ok(d, `缺少工具 ${name}`);
		if (!d) continue;
		assert.deepEqual(requiredOf(d), req, `${name} 必填参数`);
	}
	for (const n of ["upsert_character", "upsert_scene", "upsert_timeline_entry", "set_relationship"]) {
		const d = byName(n);
		assert.ok(d);
		if (d) assert.deepEqual(enumOf(d, "scope"), ["book", "volume", "chapter"], `${n} 的 scope enum`);
	}
	const sec = byName("update_section");
	assert.ok(sec);
	if (sec) assert.deepEqual(enumOf(sec, "mode"), ["append", "replace", "merge_bullets", "delete"]); // v0.4.24+：delete＝整节删除
});
