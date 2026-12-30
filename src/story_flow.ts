/**
 * v0.4.27+ AI 规划故事流程：纯模块（命名/归档名/窗口化/提取，零 Obsidian 依赖、可单测）。
 * UI 与 LLM 调用在 LLM 对话面板的**规划模式**（src/llm_chat_view.ts setPlanMode，不另设面板）；方法论提示词事实源＝prompts.ts TASK_PROMPTS
 * 「故事流程规划/系统提示词」（经 SYSTEM_PROMPT_SKILLS 播种到 SKILLS/系统提示词/故事流程规划/系统提示词.md，盘上可编辑、pt() 覆盖生效）。
 * 方法论出处＝workbuddy-novel-skill「long-novel-planner」技能：六阶段规划中取「事件线设置/事件策划/全书脉络」三段，
 * 适配本插件书级文档体系（世界观/策划指南/人物关系/大纲/时间线/伏笔作既定事实注入，产物落书级《案头资料/故事流程.md》）。
 * 「保存方案」只落盘故事流程、不自动改《时间线.md》——时间线由用户显式跑「生成时间线」命令重建（该命令强制注入故事流程作原料）。
 */

import { archiveSessionName, type SessionTurn } from "./chat_session";

/** 会话文件名（不含扩展名）：规划模式固定读写当前书《案头资料/AI会话/故事流程规划.md》——与 LLM 对话面板普通模式《当前对话.md》同目录同格式、互不干扰（各自的选择器只认本模式前缀的文件） */
export const STORY_FLOW_SESSION_NAME = "故事流程规划";

/** 归档会话文件名（不含扩展名）：「清空对话」时旧文件改名《故事流程规划 YYYY-MM-DD HHMM.md》留档 */
export const STORY_FLOW_ARCHIVE_PREFIX = "故事流程规划 ";

/** 产物文档名（书级《案头资料/故事流程.md》）：面板「保存方案」把最新一版完整规划落盘到这里；同时是大纲阶段引用文档 `story_flow` 的注入源（缺文件＝装配器自动跳过） */
export const STORY_FLOW_DOC_NAME = "故事流程.md";

/** 归档名（不含扩展名）：委托 chat_session.archiveSessionName（**单一事实源**，v0.4.27+ 代码重用收口——正则/格式/回落两处不再各自实现），仅传入规划前缀。
 *  由 frontmatter `created_at`（`YYYY-MM-DD HHMMSS`）前 16 字符推出 `故事流程规划 YYYY-MM-DD HHMM`；字段缺失/格式不符回落按当前时刻 */
export function storyFlowArchiveName(createdAt: string, fallback: Date): string {
	return archiveSessionName(createdAt, fallback, STORY_FLOW_ARCHIVE_PREFIX);
}

/** 发送历史的窗口上限（条数）：规划面板不做上下文压缩（对话面板那套摘要压缩不搬）——超出只发最近 N 条，
 *  会话文件里仍存完整对话；规划会话通常被三阶段工作流自然限定，此上限只防小窗口模型被长历史压垮 */
export const PLAN_HISTORY_TURN_CAP = 20;

/** 历史窗口化：返回 { turns（最近 cap 条，原数组不动）, truncated（是否截掉了更早历史） } */
export function windowHistory(turns: SessionTurn[], cap = PLAN_HISTORY_TURN_CAP): { turns: SessionTurn[]; truncated: boolean } {
	return turns.length > cap ? { turns: turns.slice(turns.length - cap), truncated: true } : { turns, truncated: false };
}

/** 最新一条非空助手回复文本（「保存方案」的候选内容）；没有＝""（面板提示先让模型出方案） */
export function latestAssistantText(turns: SessionTurn[]): string {
	for (let i = turns.length - 1; i >= 0; i--) {
		const t = turns[i];
		if (t && t.role === "assistant" && t.content.trim()) return t.content.trim();
	}
	return "";
}

/** 落盘前补 H1：规划文本没有任何一级标题行（`# `开头）时前置「# <书名> · 故事流程」——模型已按输出纪律自带 H1 时原样保留 */
export function ensurePlanDocHeading(text: string, storyTitle: string): string {
	const body = (text || "").trim();
	if (!body) return body;
	return /^#\s/.test(body) ? body : `# ${storyTitle.trim() || "未命名小说"} · 故事流程\n\n${body}`;
}

/** v0.4.34+ 保存意图词：保存/写入/落盘/存到/写进/写到/存档 */
const PLAN_SAVE_INTENT_RE = /保存|写入|落盘|存到|写进|写到|存档/;
/** v0.4.34+ 否定式（子句内「不要/不用/无需…」＋至多 8 字＋保存动词＝该子句不算要求；「别」单字不收＝防「另外保存」误杀） */
const PLAN_SAVE_NEGATE_RE = /(不要|不必|不用|无需|无须|先不|暂不|禁止)[^，。！？!?\n]{0,8}(保存|写入|落盘|存到|写进|写到|存档)/;

/** v0.4.34+ 保存意图判定（规划模式本轮用户消息）：含「保存/写入到文件/落盘」等要求＝**不自动落盘**，改在该条回复气泡下挂
 *  「保存本条回复」按钮（llm_chat_view.ts addInlineSaveButton），用户点击后经与「保存方案」同款流程保存（ConfirmModal 列文件确认）。
 *  按子句（，。！？；、换行）评估：任一子句含意图词且非否定式即算（「不用点保存按钮，直接写入文件」＝真）。 */
export function wantsPlanAutoSave(text: string): boolean {
	const t = text || "";
	if (!PLAN_SAVE_INTENT_RE.test(t)) return false;
	return t.split(/[，。！？!?\n；;、]/).some((clause) => PLAN_SAVE_INTENT_RE.test(clause) && !PLAN_SAVE_NEGATE_RE.test(clause));
}
