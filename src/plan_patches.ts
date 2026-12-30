/**
 * v0.4.45+ 规划模式「文件写入协议（aw-patch 补丁块）」纯口径层（零 Obsidian 依赖、node 可测）。
 * 背景：规划模式原先只有「保存方案」按钮一条落盘路径（人物章/定稿标记两种形态程序识别），
 * 跨文件的检查报告/零散修订落不了地（实测 12-30 会话）。用户口径＝**模型在对话中自行决定
 * 「哪些内容写入哪个文件」→ 插件解析并给出确认 → 用户确认后落盘；不再要显式保存按钮**。
 * 本模块只管「解析」与「纯文本应用」两件事；书内路径定位/确认弹窗/备份/写盘在 main.ts `applyPlanPatches`。
 *
 * 补丁块＝info 串为 aw-patch 的 fenced 代码块，块内先写字段行（文件/方式/节/级别/找到/替换为，中英文键＋全半角冒号）、
 * 其后接内容（写入的完整 Markdown 成品）。四种方式：
 * - 覆盖（replace）：整份文件换成内容（不存在＝新建）；
 * - 替换节（section）：「节」指定小节正文整段换新（标题行保留；小节不存在＝文末新增该节）；
 * - 追加（append）：内容接到文件末尾（「节」存在时接到该小节末尾；小节不存在＝文末新增该节）；
 * - 微调（edit，v0.4.45+）：「找到」原文逐字片段→「替换为」新片段（复用 doc_edit.applyLiteralEdits：
 *   唯一命中才改、0 处/多命中拒绝并回候选行号——小修小补不必整份重输出）。
 * 小节改写复用 doc_edit.updateMdSection（H2/H3、先精确后唯一包含）、文末追加复用 doc_edit.appendMdDoc。
 */

import { appendMdDoc, applyLiteralEdits, updateMdSection } from "./doc_edit";

/** 补丁块 info 串（```aw-patch；大小写不敏感、也认 aw_patch 变体） */
export const PLAN_PATCH_FENCE = "aw-patch";

export type PlanPatchAction = "replace" | "section" | "append" | "edit";

/** 一条解析后的补丁；error 非空＝该块无法解析（不进确认列表、在确认弹窗 notes 里报告给用户） */
export interface PlanPatch {
	path: string; // 原文路径（已剥 《》/反引号/引号/前导 ./；未定位——书内解析在 main.ts）
	action: PlanPatchAction;
	heading: string; // 节标题（section/append 用；已剥行首 #；可空）
	level: number; // 节标题级别（2 或 3；解析不出＝2）
	content: string; // 要写入的 Markdown 成品（已去尾部空白；replace/append 要求非空；edit 不用）
	/** 微调（edit）专用：原文逐字片段（必须全文唯一命中——复用 doc_edit.applyLiteralEdits 口径） */
	find?: string;
	/** 微调（edit）专用：替换后的新片段（可空＝删除该片段） */
	replaceWith?: string;
	error?: string;
}

/** 路径清洗：剥两侧空白/《》/反引号/成对引号/前导 ./；空＝"" */
export function cleanPatchPath(raw: string): string {
	let s = (raw ?? "").trim();
	s = s.replace(/^《+/, "").replace(/》+$/, "");
	s = s.replace(/`/g, "");
	s = s.replace(/^["'「『]+|["'」』]+$/g, "");
	s = s.replace(/^(\.\/)+/, "");
	return s.trim();
}

// ---------- 解析 ----------

/** 字段行键名（中文/英文别名＋全/半角冒号）。「目标」「标题」这类易与正文条目行冲突的词不进键表；
 *  且表头行必须整键命中＋紧跟冒号（「节点：E-017」不会命中「节」——键后必须直接是冒号）。 */
const KEY_PATH = "文件路径|文件|路径|目标文件|file|path|target";
const KEY_ACTION = "方式|动作|操作|方法|action|mode";
const KEY_HEADING = "节标题|小节|节|heading|section";
const KEY_LEVEL = "级别|标题级别|level";
const KEY_FIND = "找到|查找|原文片段|find|search";
const KEY_REPLACE = "替换为|替换成|新文|新片段|replace_with|replacement";
const HEADER_RE = new RegExp(`^(?:${KEY_PATH}|${KEY_ACTION}|${KEY_HEADING}|${KEY_LEVEL}|${KEY_FIND}|${KEY_REPLACE})\\s*[:：]\\s*(.*)$`, "i");

/** 字段行取值清洗：剥加粗记号/首尾空白/尾随注释括号 */
function cleanHeaderVal(raw: string): string {
	return (raw ?? "").replace(/\*\*/g, "").trim();
}

/** 方式词映射（大小写不敏感；认不出＝null）。缺省规则在 parsePatchBlock：有「找到」→edit、有「节」→section、否则→replace */
const ACTION_WORDS: Array<readonly [RegExp, PlanPatchAction]> = [
	[/(微调|局部|精细|edit|fine)/i, "edit"],
	[/(覆盖|整份|全文|重写|replace|overwrite|whole|full)/i, "replace"],
	[/(替换节|更新节|小节|节|section|update_section|replace_section)/i, "section"],
	[/(追加|append)/i, "append"],
];

function mapAction(raw: string): PlanPatchAction | null {
	const s = cleanHeaderVal(raw);
	if (!s) return null;
	for (const [re, act] of ACTION_WORDS) if (re.test(s)) return act;
	return null;
}

/** 围栏 info 行是否 aw-patch（大小写不敏感、认 aw_patch/awpatch 变体、剥首尾空白） */
export function isPatchFenceInfo(info: string): boolean {
	return /^aw[-_]?patch$/i.test((info ?? "").trim());
}

/** 从回复全文解析全部 aw-patch 补丁块（围栏感知：```/~~~ 成对；未闭合围栏收到文末）。
 *  解析失败的块也返回（error 非空、path 为空），由调用方在确认弹窗 notes 里报告——不静默丢。
 *  **过早闭合容错（v0.4.45+ 实测跑偏〔12-30 会话〕）**：本地模型常把字段行写进块里就闭合围栏、
 *  把整份正文写在围栏外——覆盖/追加块内容为空时，把该块闭合围栏之后、下一个 aw-patch 开围栏之前（或文末）
 *  的文本吸收为内容；**首行必须是标题/列表/表格行**才吸收（文档形态判据——模型「先出块再提问/说明」的
 *  散文尾随不吸收，保持报错不静默写坏）。 */
export function parsePlanPatches(text: string): PlanPatch[] {
	const lines = (text ?? "").replace(/\r\n?/g, "\n").split("\n");
	const out: PlanPatch[] = [];
	const spans: Array<{ open: number; close: number }> = []; // 各块开/闭围栏行号（未闭合＝lines.length；供过早闭合容错定吸收范围）
	let inPatch = false;
	let inOtherFence = false;
	let block: string[] = [];
	let openLine = 0;
	const flush = (): void => {
		const parsed = parsePatchBlock(block.join("\n"));
		block = [];
		out.push(parsed);
	};
	for (let li = 0; li < lines.length; li++) {
		const line = lines[li];
		const fence = /^\s*(`{3,}|~{3,})\s*(\S*)\s*$/.exec(line);
		if (fence) {
			if (!inPatch && !inOtherFence) {
				if (isPatchFenceInfo(fence[2] ?? "")) {
					inPatch = true;
					block = [];
					openLine = li;
					continue;
				}
				inOtherFence = true;
				continue;
			}
			if (inPatch) {
				flush();
				spans.push({ open: openLine, close: li });
				inPatch = false;
				continue;
			}
			inOtherFence = false;
			continue;
		}
		if (inPatch) block.push(line);
	}
	if (inPatch) {
		flush();
		spans.push({ open: openLine, close: lines.length });
	} // 未闭合围栏＝收到文末（宽容：本地模型常漏闭合）
	// 过早闭合容错：覆盖/追加块内容为空＝吸收围栏外尾随文档（判据见函数头注释；替换节空内容＝报错不吸收、微调不用内容）
	for (let j = 0; j < out.length; j++) {
		const patch = out[j];
		if (patch.action === "section" || patch.action === "edit" || !patch.path || patch.content.trim()) continue;
		const next = spans.find((s, k) => k !== j && s.open > spans[j].close);
		const end = next ? next.open : lines.length;
		const tail = lines.slice(spans[j].close + 1, end).join("\n").replace(/^\n+/, "").replace(/\s+$/, "");
		if (!tail) continue;
		const firstLine = tail.split("\n", 1)[0];
		if (!/^(#{1,6}\s|[-*+]\s|\|)/.test(firstLine)) continue; // 首行非文档形态（散文提问/说明）＝不吸收、保持报错
		patch.content = tail;
		delete patch.error;
	}
	return out;
}

/** 解析单个补丁块文本：前导字段行（键：值）＋内容。缺「文件」＝error；缺「方式」＝有「找到」→edit、有节→section、无节→replace；
 *  内容＝首个非字段行起到块尾（去首尾空行）。字段行判定＝整键命中＋冒号（列表行「- 目标：」不以键开头、天然不算）。
 *  空内容校验（v0.4.45+ C9）：覆盖/替换节/追加一律要求非空——**替换节空正文不再隐式清空该节**（防模型误删内容）；微调不用内容。 */
function parsePatchBlock(blockText: string): PlanPatch {
	const lines = (blockText ?? "").replace(/\r\n?/g, "\n").split("\n");
	let path = "";
	let actionRaw = "";
	let heading = "";
	let level = 2;
	let find = "";
	let replaceWith = "";
	let i = 0;
	for (; i < lines.length; i++) {
		const line = lines[i];
		const trimmed = line.trim();
		if (!trimmed) continue; // 字段区里的空行跳过（模型爱在字段后空一行）
		if (/^[-*>#]/.test(trimmed)) break; // 列表/引用/标题行＝内容开始
		const m = HEADER_RE.exec(trimmed);
		if (!m) break;
		const keyName = trimmed.replace(/\*\*/g, "").split(/[:：]/)[0].trim().toLowerCase();
		const val = cleanHeaderVal(m[1]);
		if (KEY_PATH.split("|").some((k) => k.toLowerCase() === keyName)) path = cleanPatchPath(val);
		else if (KEY_ACTION.split("|").some((k) => k.toLowerCase() === keyName)) actionRaw = val;
		else if (KEY_HEADING.split("|").some((k) => k.toLowerCase() === keyName)) heading = val.replace(/^#+\s*/, "").trim();
		else if (KEY_LEVEL.split("|").some((k) => k.toLowerCase() === keyName)) level = val === "3" || /三|3/.test(val) ? 3 : 2;
		else if (KEY_FIND.split("|").some((k) => k.toLowerCase() === keyName)) find = val;
		else if (KEY_REPLACE.split("|").some((k) => k.toLowerCase() === keyName)) replaceWith = val;
	}
	// 内容＝剩余行（去首部空行、去尾部空白）
	const content = lines.slice(i).join("\n").replace(/^\n+/, "").replace(/\s+$/, "");
	if (!path) return { path: "", action: "replace", heading: "", level: 2, content, error: "缺「文件」字段行（要写入的书内路径）" };
	const action = mapAction(actionRaw) ?? (find ? "edit" : heading ? "section" : "replace");
	if (action === "edit") {
		if (!find) return { path, action, heading, level, content, find, replaceWith, error: "方式＝微调但缺「找到」字段行（原文逐字片段、须全文唯一命中）" };
		return { path, action, heading, level, content, find, replaceWith };
	}
	if (!content.trim()) return { path, action, heading, level, content, error: action === "section" ? "替换节内容为空（不再隐式清空该节——要给该节的新正文全文；要删整节请走对话工具 update_section 的 delete）" : "内容为空（覆盖/追加至少要给正文——内容必须写在 aw-patch 围栏之内、闭合围栏之前，围栏外的内容插件不读）" };
	if (action === "section" && !heading) return { path, action, heading, level, content, error: "方式＝替换节但缺「节」字段行（小节标题）" };
	return { path, action, heading, level, content };
}

// ---------- 纯文本应用（main.ts 读盘后调用；不碰 vault） ----------

export interface PlanPatchApplyResult {
	ok: boolean;
	next: string;
	error?: string;
	/** true＝目标小节原本不存在、按「文末新增该节」落地（确认弹窗文案区分） */
	appended?: boolean;
	/** 命中的小节标题（updateMdSection 精确/包含匹配后的实际标题；确认弹窗展示用） */
	matchedHeading?: string;
}

/** 小节定位：先按 level 试 updateMdSection（内部先精确后唯一包含）；2 级找不到再试 3 级；
 *  两级都没有＝小节不存在（调用方决定文末新增还是报错）。歧义多命中＝updateMdSection 的 error 原样上抛（不猜）。 */
function trySection(original: string, heading: string, mode: "replace" | "append", body: string, level: number): { res: ReturnType<typeof updateMdSection>; matchedLevel: number } | { none: true } {
	const levels = level === 3 ? [3, 2] : [2, 3];
	for (const lv of levels) {
		const res = updateMdSection(original, heading, mode, body, lv);
		if (res.ok) return { res, matchedLevel: lv };
		// 「对不上唯一小节」（歧义）＝硬错误直接上抛，别降级再试造成双写
		if (res.error && res.error.includes("对不上唯一小节")) return { res, matchedLevel: lv };
	}
	return { none: true };
}

/** 把一条补丁应用到文件原文（纯函数）：覆盖＝整份换；替换节＝小节正文换新（无该节＝文末新增）；
 *  追加＝有节接节尾（无该节＝文末新增该节）/无节接文末；微调＝字面替换（复用 doc_edit.applyLiteralEdits：
 *  原文逐字片段唯一命中才改，0 处/多命中＝拒绝并回候选行号）。error 非空＝未应用（原因给用户看）。 */
export function applyPlanPatchToText(original: string, patch: PlanPatch): PlanPatchApplyResult {
	const src = original ?? "";
	if (patch.error) return { ok: false, next: src, error: patch.error };
	if (patch.action === "edit") {
		const res = applyLiteralEdits(src, [{ find: patch.find ?? "", replace: patch.replaceWith ?? "" }]);
		return res.ok ? { ok: true, next: res.newText } : { ok: false, next: src, error: res.errors.join("；") };
	}
	if (patch.action === "replace") {
		const body = patch.content.replace(/\r\n?/g, "\n").replace(/\s+$/, "");
		if (!body.trim()) return { ok: false, next: src, error: "内容为空（不许把整份文档清空）" };
		return { ok: true, next: `${body}\n` };
	}
	const body = patch.content.replace(/\r\n?/g, "\n").replace(/\s+$/, "");
	if (patch.action === "append" && !body.trim()) return { ok: false, next: src, error: "追加内容为空" };
	// C9（apply 层守卫＝解析层之外的第二道）：替换节空内容＝拒绝，不再隐式清空该节
	if (patch.action === "section" && !body.trim()) return { ok: false, next: src, error: "替换节内容为空（不再隐式清空该节——要给该节的新正文全文；要删整节请走对话工具 update_section 的 delete）" };
	if (patch.action === "append" && !patch.heading) {
		const res = appendMdDoc(src, body);
		return res.ok ? { ok: true, next: res.newText } : { ok: false, next: src, error: res.error };
	}
	// section / append+heading：先按指定级别试，再降级另一级别。
	// replace 模式给 body 前置一个换行＝补回 updateMdSection 丢掉的「标题后空行」（与文末新增该节路径、其余节格式一致）；
	// append 模式 updateMdSection 自带节内空行、不前置（否则双空行）
	const mode = patch.action === "append" ? "append" : "replace";
	const bodyForSection = mode === "replace" && body.trim() ? `\n${body}` : body;
	const hit = trySection(src, patch.heading, mode, bodyForSection, patch.level);
	if ("none" in hit) {
		// 小节不存在＝文末新增该节（宽容落地；确认弹窗标「新增小节」）
		const res = appendMdDoc(src, `${"#".repeat(patch.level === 3 ? 3 : 2)} ${patch.heading}\n\n${body}`);
		return res.ok ? { ok: true, next: res.newText, appended: true } : { ok: false, next: src, error: res.error };
	}
	if (!hit.res.ok) return { ok: false, next: src, error: hit.res.error };
	return { ok: true, next: hit.res.newText, matchedHeading: hit.res.heading };
}


