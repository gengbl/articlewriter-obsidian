import test from "node:test";
import assert from "node:assert/strict";

import {
	ensurePlanDocHeading,
	latestAssistantText,
	PLAN_HISTORY_TURN_CAP,
	storyFlowArchiveName,
	wantsPlanAutoSave,
	windowHistory,
	STORY_FLOW_DOC_NAME,
	STORY_FLOW_SESSION_NAME,
} from "./story_flow";
import type { SessionTurn } from "./chat_session";

const T = (role: SessionTurn["role"], content: string): SessionTurn => ({ role, content });

void test("会话/文档常量：规划会话名与产物文档名固定", () => {
	assert.equal(STORY_FLOW_SESSION_NAME, "故事流程规划");
	assert.equal(STORY_FLOW_DOC_NAME, "故事流程.md");
});

void test("storyFlowArchiveName：created_at 前 16 字符推归档名", () => {
	assert.equal(storyFlowArchiveName("2026-12-23 101530", new Date(0)), "故事流程规划 2026-12-23 1015");
});

void test("storyFlowArchiveName：字段缺失/格式不符回落当前时刻", () => {
	const now = new Date(2026, 11, 23, 10, 15, 30);
	assert.equal(storyFlowArchiveName("", now), "故事流程规划 2026-12-23 1015");
	assert.equal(storyFlowArchiveName("not-a-timestamp", now), "故事流程规划 2026-12-23 1015");
});

void test("windowHistory：不超窗原样返回、超窗截最近 N 条并标 truncated", () => {
	const turns = Array.from({ length: 5 }, (_, i) => T("user", `t${String(i)}`));
	const small = windowHistory(turns, 10);
	assert.equal(small.truncated, false);
	assert.equal(small.turns.length, 5);
	assert.deepEqual(small.turns, turns); // 不超窗＝原样（内容逐条一致）

	const big = Array.from({ length: 25 }, (_, i) => T("user", `t${String(i)}`));
	const win = windowHistory(big);
	assert.equal(win.truncated, true);
	assert.equal(win.turns.length, PLAN_HISTORY_TURN_CAP);
	assert.equal(win.turns[0].content, `t${String(25 - PLAN_HISTORY_TURN_CAP)}`); // 保留的是最近若干条
	assert.equal(big.length, 25); // 原数组未被改动
});

void test("latestAssistantText：取最新一条非空助手回复；summary 不算、空回复跳过", () => {
	const turns = [
		T("user", "问题一"),
		T("assistant", "方案一"),
		T("user", "问题二"),
		T("assistant", "   "),
		T("summary", "摘要不算"),
	];
	assert.equal(latestAssistantText(turns), "方案一");
	assert.equal(latestAssistantText([]), "");
	assert.equal(latestAssistantText([T("user", "只有用户")]), "");
	// trim 后返回
	assert.equal(latestAssistantText([T("assistant", "\n方案二\n\n")]), "方案二");
});

void test("ensurePlanDocHeading：无 H1 前置「# 书名 · 故事流程」，已有 H1 原样保留", () => {
	const withH1 = "# 仙一 · 故事流程\n\n## 事件线总表\n…";
	assert.equal(ensurePlanDocHeading(withH1, "仙一"), withH1);
	const noH1 = "## 事件线总表\n| 线 ID |…";
	assert.equal(ensurePlanDocHeading(noH1, "仙一"), `# 仙一 · 故事流程\n\n${noH1}`);
	assert.equal(ensurePlanDocHeading("  \n  ", "仙一"), ""); // 空文本原样（空串）
	assert.equal(ensurePlanDocHeading(noH1, "  "), "# 未命名小说 · 故事流程\n\n" + noH1); // 书名空白回落
});

void test("wantsPlanAutoSave：保存/写入/落盘等要求＝真（含实测原句）", () => {
	// 用户实测原句（《系统售后服务的苦恼》规划会话）
	assert.equal(wantsPlanAutoSave("先按管理员人物分解事件并保存到文件，阻断项保留"), true);
	assert.equal(wantsPlanAutoSave("写入文件"), true);
	assert.equal(wantsPlanAutoSave("这版落盘吧"), true);
	assert.equal(wantsPlanAutoSave("把结果存到文件"), true);
	assert.equal(wantsPlanAutoSave("写进《故事流程.md》"), true);
	assert.equal(wantsPlanAutoSave("分析完存档"), true);
});

void test("wantsPlanAutoSave：无意图词/空文本＝假", () => {
	assert.equal(wantsPlanAutoSave("继续"), false);
	assert.equal(wantsPlanAutoSave(""), false);
	assert.equal(wantsPlanAutoSave("怎么规划事件线？"), false);
});

void test("wantsPlanAutoSave：否定式子句不算要求", () => {
	assert.equal(wantsPlanAutoSave("不用保存，先给我看草案"), false);
	assert.equal(wantsPlanAutoSave("先不要写入文件"), false);
	assert.equal(wantsPlanAutoSave("无需落盘，再改一轮"), false);
});

void test("wantsPlanAutoSave：按子句评估——否定子句不掩盖后面的肯定要求", () => {
	assert.equal(wantsPlanAutoSave("不用点保存按钮，直接写入文件"), true);
	assert.equal(wantsPlanAutoSave("不要保存；把定稿写入文件"), true);
});

void test("wantsPlanAutoSave：「另外保存」不被裸「别」误杀", () => {
	assert.equal(wantsPlanAutoSave("另外保存一版对照稿"), true);
});
