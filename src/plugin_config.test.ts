import test from "node:test";
import assert from "node:assert/strict";

import { CHAT_REF_DOC_CATALOG, filterEnabledLlmConfigs, getVisibleLlmFields, IDENTITY_BOOST_SKILL_PREFIX, isLlmConfigEnabled, LEGACY_WRITING_TASK_SKILL_NAMES, normalizeLlmProvider, PALETTE_COMMAND_IDS, PHASE_REF_DOC_CATALOGS, PHASE_REF_DOC_DEFAULTS, REF_DOC_KEY_RENAMES, REF_DOC_LABELS, renameLlmConfig, resolveChatToolsMode, selectEnabledLlmName, setLlmConfigEnabled, TENSION_TOOLBOX_SKILL_NAME, toggleLlmConfigEnabled, WRITING_PHASE_LABELS, WRITING_TASK_SKILL_NAME } from "./plugin_config";
import { DEFAULT_SKILLS, SKILL_IDENTITY_FOLDER } from "./skills_default";

void test("normalizeLlmProvider maps legacy values to canonical model types", () => {
	assert.equal(normalizeLlmProvider("openai"), "openai-compatible");
	assert.equal(normalizeLlmProvider("deepseek"), "deepseek");
	assert.equal(normalizeLlmProvider("qwen"), "qwen");
	assert.equal(normalizeLlmProvider("qwen-dashscope"), "qwen");
	assert.equal(normalizeLlmProvider("openai-compatible"), "openai-compatible");
	assert.equal(normalizeLlmProvider("unknown"), "openai-compatible");
});

void test("visible fields vary by model type and hide irrelevant settings", () => {
	assert.deepEqual(getVisibleLlmFields("openai-compatible"), [
		"base_url",
		"model_name",
		"api_key",
		"temperature",
		"max_tokens",
		"top_p",
		"repeat_penalty",
		"reasoning_effort",
		"context_window",
		"chat_tools",
	]);
	assert.deepEqual(getVisibleLlmFields("deepseek"), [
		"base_url",
		"model_name",
		"api_key",
		"temperature",
		"max_tokens",
		"top_p",
		"repeat_penalty",
		"reasoning_effort",
		"context_window",
		"chat_tools",
		"thinking",
	]);
	assert.deepEqual(getVisibleLlmFields("qwen"), [
		"base_url",
		"model_name",
		"api_key",
		"temperature",
		"max_tokens",
		"top_p",
		"repeat_penalty",
		"reasoning_effort",
		"context_window",
		"chat_tools",
	]);
});

void test("chat_tools 判定：全局为默认、模型配置为覆盖（off/on），未知值按启用", () => {
	assert.equal(resolveChatToolsMode({}, {}), ""); // 两者都留空＝启用（v0.4.18 前行为）
	assert.equal(resolveChatToolsMode({ chat_tools: "off" }, {}), "off"); // 全局 off、该模型跟随
	assert.equal(resolveChatToolsMode({ chat_tools: "off" }, { chat_tools: "on" }), ""); // 单模型覆盖回带
	assert.equal(resolveChatToolsMode({ chat_tools: "" }, { chat_tools: "off" }), "off"); // 单模型覆盖成不带
	assert.equal(resolveChatToolsMode({ chat_tools: "off" }, { chat_tools: " OFF " }), "off"); // 大小写/空白归一
	assert.equal(resolveChatToolsMode({ chat_tools: "off" }, { chat_tools: "随便" }), "off"); // 非法值不误开＝跟随全局
	assert.equal(resolveChatToolsMode(undefined, undefined), "");
});

void test("disabled llm configs are filtered out and default reasoning is off", () => {
	assert.equal(isLlmConfigEnabled({ enabled: false }), false);
	assert.equal(isLlmConfigEnabled({ enabled: true }), true);
	assert.equal(isLlmConfigEnabled({}), true);
	assert.equal(toggleLlmConfigEnabled({ enabled: true }), false);
	assert.equal(toggleLlmConfigEnabled({ enabled: false }), true);
	assert.equal(toggleLlmConfigEnabled({}), false);
	assert.deepEqual(filterEnabledLlmConfigs([
		{ name: "enabled", enabled: true },
		{ name: "disabled", enabled: false },
		{ name: "implicit" },
	]), [
		{ name: "enabled", enabled: true },
		{ name: "implicit" },
	]);
	assert.equal(selectEnabledLlmName([
		{ name: "enabled", enabled: true },
		{ name: "disabled", enabled: false },
	], "disabled"), "enabled");
	assert.equal(selectEnabledLlmName([
		{ name: "enabled", enabled: true },
		{ name: "disabled", enabled: false },
	], "missing"), "enabled");
	const conf = { active_llm: "disabled", chat_model: "disabled", writing_phases: [{ name: "phase", llm_config_name: "disabled" }], llm_configs: [
		{ name: "enabled", enabled: true },
		{ name: "disabled", enabled: true },
	] };
	setLlmConfigEnabled(conf, conf.llm_configs[1], false);
	assert.equal(conf.chat_model, undefined);
	assert.equal(conf.active_llm, "enabled");
	assert.equal(conf.writing_phases[0].llm_config_name, undefined);
});

void test("renaming a config follows every name reference (chat_model / active_llm / phase mappings)", () => {
	const conf = { active_llm: "local", chat_model: "local", writing_phases: [{ name: "phase", llm_config_name: "local" }, { name: "p2", llm_config_name: "deepseek" }], llm_configs: [
		{ name: "local" },
		{ name: "deepseek" },
	] };
	renameLlmConfig(conf, conf.llm_configs[0], "local-72b");
	assert.equal(conf.llm_configs[0].name, "local-72b");
	assert.equal(conf.chat_model, "local-72b");
	assert.equal(conf.active_llm, "local-72b");
	assert.equal(conf.writing_phases[0].llm_config_name, "local-72b");
	assert.equal(conf.writing_phases[1].llm_config_name, "deepseek"); // 其它配置的引用不动
	renameLlmConfig(conf, conf.llm_configs[1], "deepseek"); // 同名＝无操作
	assert.equal(conf.chat_model, "local-72b");
});

void test("tension_rules built-in key retired in favour of the 张力工具箱 skill", () => {
	assert.equal(TENSION_TOOLBOX_SKILL_NAME, "张力工具箱");
	assert.equal(REF_DOC_KEY_RENAMES.tension_rules, `skill:${TENSION_TOOLBOX_SKILL_NAME}`); // 存量清单原位改写（loadSettings）
	assert.equal(REF_DOC_KEY_RENAMES.events_list, "timeline");
	assert.ok(!Object.keys(REF_DOC_LABELS).includes("tension_rules"));
	for (const catalog of PHASE_REF_DOC_CATALOGS) assert.ok(!Object.keys(catalog).includes("tension_rules"));
	assert.ok(!Object.keys(CHAT_REF_DOC_CATALOG).includes("tension_rules"));
	assert.ok(!PHASE_REF_DOC_DEFAULTS.reduce<string[]>((acc, list) => acc.concat(list), []).includes("tension_rules")); // 不用 flat＝ES2019，见 eslint.config.mjs 黑名单
	for (const phase of [0, 1, 2, 3]) assert.ok(PHASE_REF_DOC_DEFAULTS[phase].includes(`skill:${TENSION_TOOLBOX_SKILL_NAME}`), `phase ${phase} default list`);
});

void test("story_flow（故事流程）v0.4.27+ 应要求：策划（阶段 1）不引用，时间线强制注入、大纲（阶段 2）目录候选保持", () => {
	// 阶段 1 策划方案生成：目录候选与默认清单都不含 story_flow（pairs 也删＝设置页加不回来；存量清单由 migrateStoryFlowRefDoc 移除）
	assert.ok(!Object.keys(PHASE_REF_DOC_CATALOGS[1]).includes("story_flow"), "阶段 1 目录不含 story_flow");
	assert.ok(!PHASE_REF_DOC_DEFAULTS[1].includes("story_flow"), "阶段 1 默认清单不含 story_flow");
	for (const k of ["book_info", "worldview", "timeline"]) assert.ok(PHASE_REF_DOC_DEFAULTS[1].includes(k), `阶段 1 默认清单仍含 ${k}`);
	// 阶段 2 大纲生成：目录候选保持（手动添加注入）；显示词表保留（时间线强制注入与阶段 2 共用 label）
	assert.equal(PHASE_REF_DOC_CATALOGS[2].story_flow, REF_DOC_LABELS.story_flow);
	assert.ok(REF_DOC_LABELS.story_flow.includes("故事流程"), "story_flow 显示名保留");
});

void test("章节写作任务＋章节创作 merged into single 章节写作指导 skill (v0.4.3+)", () => {
	assert.equal(WRITING_TASK_SKILL_NAME, "章节写作指导");
	assert.deepEqual(LEGACY_WRITING_TASK_SKILL_NAMES, ["章节创作", "章节写作任务"]); // 旧名只用于清单 key 改写与文件清理
	for (const old of LEGACY_WRITING_TASK_SKILL_NAMES) {
		assert.equal(REF_DOC_KEY_RENAMES[`skill:${old}`], `skill:${WRITING_TASK_SKILL_NAME}`); // 存量清单条目原位改写（loadSettings）
		assert.ok(DEFAULT_SKILLS[old] === undefined, `DEFAULT_SKILLS 不应再含旧技能 ${old}`);
	}
	assert.doesNotMatch(DEFAULT_SKILLS[WRITING_TASK_SKILL_NAME] ?? "", /\{\{chapter_ref_ban\}\}|\{\{outline_ref_clause\}\}/, "v0.4.3+ 动态条款（卷结构定位/章节号禁令）移出技能文件、由代码生成");
});

void test("identity-boost skills seeded under 身份/ folder and NOT auto-injected by default lists", () => {
	// v0.4.14+：身份加强系列正位＝SKILLS/身份/身份加强·<阶段名>（DEFAULT_SKILLS 字面键含 `身份/` 前缀）；
	// 五阶段默认清单不再含身份加强条目＝使用时由用户「添加技能…」配置；旧清单条目由 migrateRefDocKeys 改写为 `skill:身份/身份加强·X` 原位保留
	WRITING_PHASE_LABELS.forEach((label, i) => {
		assert.ok(!PHASE_REF_DOC_DEFAULTS[i].some((k) => k.startsWith(`skill:${IDENTITY_BOOST_SKILL_PREFIX}`)), `phase ${i} must not auto-inject identity-boost`);
		assert.ok(!PHASE_REF_DOC_DEFAULTS[i].some((k) => k.includes(IDENTITY_BOOST_SKILL_PREFIX)), `phase ${i} must not reference identity-boost at all`);
		assert.ok(DEFAULT_SKILLS[`${SKILL_IDENTITY_FOLDER}/${IDENTITY_BOOST_SKILL_PREFIX}${label}`] !== undefined, `DEFAULT_SKILLS key 身份/身份加强·${label}`);
	});
});

void test("v0.4.15+ 系统命令面板（Ctrl+P／移动端命令面板／快捷键设置）只留「命令行」一条入口", () => {
	// 其余插件命令不再 addCommand＝不进 Ctrl+P，只在插件「命令行」面板键入（候选＝CLI_ACTIONS 手写表＋awCommands 全表派生）
	assert.deepEqual([...PALETTE_COMMAND_IDS], ["cli"], "系统命令面板白名单应只剩 cli；要把某命令放回 Ctrl+P 需显式改 PALETTE_COMMAND_IDS");
});
