/**
 * 对话工具「改文档部分内容」的纯口径层（v0.4.18+，无 DOM、无 vault、node 可测）。
 * 三件事：①字面替换（锚点必须全文唯一命中＝绝不做模糊匹配/diff 推算）＋改动预览渲染；
 * ②小节级改写（v0.4.24+ 泛化到 H2/H3 两级：replace／append／merge_bullets／delete，merge_bullets 复用 md_docs.mergeBulletsIntoSection）；
 * ③文末追加＋「哪些文件不许 AI 改」的判定。
 * 落盘（确认弹窗＋_backup 备份）在 main.ts，见 chatToolEditFile / commitChatDocEdit。
 */

/** 单次 edit_file 最多几处改动（超了＝模型在批量重写，改走 save_content_to_file 全文替换或让用户分次） */
export const EDIT_MAX_EDITS = 20;
/** 单次 edit_file 全部改动的字符总量上限（find＋replace 合计） */
export const EDIT_MAX_CHANGED_CHARS = 4000;
/** 单处 find 的最大长度：过长＝模型在复述整段，锚点极易与盘上原文差一字而失配 */
export const EDIT_MAX_FIND_CHARS = 1200;

/** 一处改动请求：find 必须是盘上原文逐字片段（来自 read_file 的行号正文） */
export interface LiteralEdit {
	find: string;
	replace: string;
}

/** 已定位的一处改动（行号＝原文中的 1 基行号） */
export interface LocatedEdit {
	find: string;
	replace: string;
	startLine: number;
	endLine: number;
}

export interface EditApplyResult {
	ok: boolean;
	newText: string;
	located: LocatedEdit[];
	errors: string[]; // 逐条拒绝原因（含候选行号），整批不提交＝要么全改要么不改
}

/** 行首偏移表（二分用），把字符下标换算成 1 基行号 */
function lineStartOffsets(text: string): number[] {
	const starts = [0];
	for (let i = 0; i < text.length; i++) if (text[i] === "\n") starts.push(i + 1);
	return starts;
}

function lineOfOffset(starts: number[], offset: number): number {
	let lo = 0;
	let hi = starts.length - 1;
	while (lo < hi) {
		const mid = (lo + hi + 1) >> 1;
		if (starts[mid] <= offset) lo = mid;
		else hi = mid - 1;
	}
	return lo + 1;
}

/** 某段偏移区间覆盖的行号范围 */
function spanLines(starts: number[], start: number, end: number): { startLine: number; endLine: number } {
	return { startLine: lineOfOffset(starts, start), endLine: lineOfOffset(starts, Math.max(start, end - 1)) };
}

/** 列出某锚点在原文里出现的所有行号（最多报 8 个），用于「命中多处」的纠正提示 */
function occurrenceLines(text: string, needle: string, limit = 8): number[] {
	const starts = lineStartOffsets(text);
	const out: number[] = [];
	for (let i = text.indexOf(needle); i >= 0 && out.length < limit; i = text.indexOf(needle, i + 1)) out.push(lineOfOffset(starts, i));
	return out;
}

/**
 * 字面替换主入口：**先在原文上定位、再一次性重建**（不在已被改过的文本上继续找，防后一处被前一处的产物误命中）。
 * 规则：find 非空且与 replace 不同、单处 ≤EDIT_MAX_FIND_CHARS、原文内**唯一命中**（0 命中/多命中都拒绝并回候选行号）、
 * 各处改动区间不得重叠、累计字符 ≤EDIT_MAX_CHANGED_CHARS。
 */
export function applyLiteralEdits(text: string, edits: LiteralEdit[]): EditApplyResult {
	const errors: string[] = [];
	const src = text ?? "";
	if (!Array.isArray(edits) || !edits.length) return { ok: false, newText: src, located: [], errors: ["没有给出任何改动（edits 为空）。"] };
	if (edits.length > EDIT_MAX_EDITS) return { ok: false, newText: src, located: [], errors: [`单次最多 ${String(EDIT_MAX_EDITS)} 处改动（本次 ${String(edits.length)} 处）。请分多次调用，或改用 save_content_to_file 整篇替换。`] };
	const starts = lineStartOffsets(src);
	type Match = { start: number; end: number; ed: LiteralEdit };
	const matches: Match[] = [];
	let budget = 0;
	for (const [i, ed] of edits.entries()) {
		const tag = `第${String(i + 1)}处`;
		const find = ed?.find ?? "";
		const replace = ed?.replace ?? "";
		if (!find.trim()) {
			errors.push(`${tag}：find 为空——必须给盘上原文的逐字片段（先用 read_file 读到带行号正文，取行号 Tab 之后的内容）。`);
			continue;
		}
		if (find === replace) {
			errors.push(`${tag}：find 与 replace 相同＝空改动。`);
			continue;
		}
		if (find.length > EDIT_MAX_FIND_CHARS) {
			errors.push(`${tag}：find 长 ${String(find.length)} 字＞上限 ${String(EDIT_MAX_FIND_CHARS)}——别整段复述，挑最小可定位的片段。`);
			continue;
		}
		const at = src.indexOf(find);
		if (at < 0) {
			errors.push(`${tag}：原文里没有这段文字，改动未执行。先 read_file 重新取原文（文档可能已被编辑），再逐字复制 find。`);
			continue;
		}
		if (src.indexOf(find, at + 1) >= 0) {
			const lines = occurrenceLines(src, find);
			errors.push(`${tag}：这段文字在原文出现多次（第${lines.join("、")}行）——请扩find带上足够上下文直到唯一。`);
			continue;
		}
		budget += find.length + replace.length;
		if (budget > EDIT_MAX_CHANGED_CHARS) {
			errors.push(`改动总量超过 ${String(EDIT_MAX_CHANGED_CHARS)} 字（本次累计 ${String(budget)} 字）——请减少改动处数。`);
			break;
		}
		matches.push({ start: at, end: at + find.length, ed });
	}
	if (errors.length) return { ok: false, newText: src, located: [], errors };
	matches.sort((a, b) => a.start - b.start);
	for (let i = 1; i < matches.length; i++) {
		if (matches[i].start < matches[i - 1].end) {
			return { ok: false, newText: src, located: [], errors: ["有两处改动的定位区间重叠（find 互相包含），无法确定先后。请合并成一处或换锚点。"] };
		}
	}
	let out = "";
	let cursor = 0;
	const located: LocatedEdit[] = [];
	for (const m of matches) {
		out += src.slice(cursor, m.start) + m.ed.replace;
		cursor = m.end;
		const span = spanLines(starts, m.start, m.end);
		located.push({ find: m.ed.find, replace: m.ed.replace, startLine: span.startLine, endLine: span.endLine });
	}
	return { ok: true, newText: out + src.slice(cursor), located, errors: [] };
}

/** 改动预览文本（确认弹窗与回灌给模型都用它）：逐处「第N行 −原文 +新文」，每侧最多 cap 行 */
export function renderEditDiff(located: LocatedEdit[], cap = 14): string {
	const clip = (s: string): string => {
		const ls = s.replace(/\r\n?/g, "\n").replace(/\s+$/, "").split("\n");
		const cut = ls.length > cap ? [...ls.slice(0, cap), `…（共 ${String(ls.length)} 行）`] : ls;
		return cut.join("\n");
	};
	const blocks = located.map((l, i) => `【${String(i + 1)}】第${String(l.startLine)}${l.endLine > l.startLine ? `–${String(l.endLine)}` : ""}行\n-${clip(l.find)}\n+${clip(l.replace)}`);
	return blocks.join("\n\n");
}

/** 回灌给模型的改动摘要（不含全文，只说改了哪几行、多少字） */
export function editOutcomeSummary(path: string, located: LocatedEdit[]): string {
	const where = located.map((l) => `第${String(l.startLine)}${l.endLine > l.startLine ? `–${String(l.endLine)}` : ""}行`).join("、");
	return `${path}：已应用 ${String(located.length)} 处改动（${where}）。`;
}

// ---------- H2 小节级改写 ----------

export type SectionMode = "replace" | "append" | "merge_bullets" | "delete";

export interface SectionResult {
	ok: boolean;
	newText: string;
	error?: string;
	heading?: string; // 命中的小节标题（不含 ##）
	mode?: SectionMode;
	sectionPreview?: string; // 确认弹窗用：append/replace＝改后该节正文；merge_bullets＝本次要并入的条目行
}

/** 列出文档里指定层级的标题（跳过 ``` 围栏内的 # 行），用于「找不到小节」时回候选 */
export function listSectionHeadings(text: string, level = 2): string[] {
	return scanSectionBlocks(text, level).map((b) => b.title);
}

interface SectionBlock {
	title: string;
	bodyStart: number; // 标题行的下一行
	end: number; // 下一个层级 ≤ level 的标题之前（不含）
}

/** 按指定层级标题切块（v0.4.24+ 由只认 H2 泛化为 H2/H3；围栏内 # 行不算标题）；H1 前言段不在结果里。
 *  标题行＝恰好 level 个 # 后跟空白（`####` 不算 level=3 的标题）；块到下一个层级 ≤ level 的标题行为止 */
function scanSectionBlocks(text: string, level: number): SectionBlock[] {
	const lines = (text ?? "").split(/\r?\n/);
	const lv = Number.isFinite(level) && level >= 2 ? Math.trunc(level) : 2;
	const headRe = new RegExp(`^#{${lv}}\\s+(.*)$`);
	const endRe = new RegExp(`^#{1,${lv}}\\s+`);
	const out: SectionBlock[] = [];
	let inFence = false;
	for (let i = 0; i < lines.length; i++) {
		if (/^\s*```/.test(lines[i])) {
			inFence = !inFence;
			continue;
		}
		if (inFence) continue;
		const m = headRe.exec(lines[i]);
		if (!m) continue;
		let end = lines.length;
		for (let j = i + 1; j < lines.length; j++) {
			if (/^\s*```/.test(lines[j])) {
				inFence = !inFence;
				continue;
			}
			if (inFence) continue;
			if (endRe.test(lines[j])) {
				end = j;
				break;
			}
		}
		out.push({ title: m[1].trim(), bodyStart: i + 1, end });
	}
	return out;
}

/**
 * 改一份 Markdown 的某级小节（v0.4.24+：level=2 认 `## `、level=3 认 `### `）：
 *  - replace＝保留标题行、小节正文整段换成 body；**body 为空＝清空该节正文（保留标题行）**；
 *  - append＝小节现有正文原样保留、文末追加 body；
 *  - merge_bullets＝只把 body 里的条目行（`- x`）并进该节（既有正文一字不动、同键条目不重复加；**只增不删**——
 *    不复用 md_docs.mergeBulletsIntoSection＝那个函数为模板补齐设计（带「删逐字重复行」行为、且节尾硬编码找 `\n## `
 *    对 H3 小节不成立），对话改稿语境下只增不删更安全）；
 *  - delete＝**整节删除（标题行＋正文一并移除）**，不需要 body（v0.4.24+ 补「删小节」能力；此前只能拿 edit_file 复述整节当 find）。
 * 标题定位：先精确（去空白）、再包含式且必须唯一；命中 0 个＝回候选标题清单，包含式多命中＝拒绝并回清单。
 */
export function updateMdSection(text: string, heading: string, mode: SectionMode, body: string, level = 2): SectionResult {
	const src = text ?? "";
	const want = (heading ?? "").trim();
	if (!want) return { ok: false, newText: src, error: "参数 heading 为空：给小节标题（不含 #）。" };
	const lv = level === 3 ? 3 : 2;
	const marks = "#".repeat(lv);
	const blocks = scanSectionBlocks(src, lv);
	if (!blocks.length) return { ok: false, newText: src, error: `这份文档里没有 H${lv}（${marks} ）小节，用不了 update_section；改用 edit_file 或 append_doc。` };
	let picked: SectionBlock | null = blocks.find((b) => b.title === want) ?? null;
	if (!picked) {
		const loose = blocks.filter((b) => b.title.includes(want) || want.includes(b.title));
		if (loose.length === 1) picked = loose[0];
		else if (loose.length > 1) return { ok: false, newText: src, error: `「${want}」对不上唯一小节，可能是：${loose.slice(0, 8).map((b) => b.title).join("、")}——请给完整小节标题。` };
	}
	if (!picked) {
		const cands = blocks.map((b) => b.title).slice(0, 15);
		return { ok: false, newText: src, error: `没有找到「${want}」小节。文档里现有小节：${cands.join("、")}${blocks.length > 15 ? `…（共 ${String(blocks.length)} 节）` : ""}。` };
	}
	const bodyText = (body ?? "").replace(/\r\n?/g, "\n").replace(/\s+$/, "");
	const lines = src.split(/\r?\n/);
	if (mode === "delete") {
		// 整节删除：标题行（bodyStart-1）到下一同级标题前（end）一并移除；body 给了也忽略
		const removed = lines.slice(picked.bodyStart - 1, picked.end).join("\n").replace(/\s+$/, "");
		const next = [...lines.slice(0, picked.bodyStart - 1), ...lines.slice(picked.end)].join("\n").replace(/\n{3,}/g, "\n\n").replace(/\s+$/, "");
		return { ok: true, newText: next ? `${next}\n` : next, heading: picked.title, mode, sectionPreview: removed };
	}
	if (mode === "merge_bullets") {
		const bullets = bodyText
			.split("\n")
			.map((l) => l.trim())
			.filter((l) => /^[-*]\s+\S/.test(l));
		if (!bullets.length) return { ok: false, newText: src, error: "merge_bullets 需要 body 里给出条目行（每行以「- 」开头）。" };
		// 只增不删：节内已有 bullet（去前缀后前 8 字为键）不重复加；其余内容一字不动
		const bare = (s: string): string => s.trim().replace(/^[-*]\s+/, "");
		const sectionLines = lines.slice(picked.bodyStart, picked.end);
		const existingKeys = new Set(sectionLines.filter((l) => /^[-*]\s+\S/.test(l.trim())).map((l) => bare(l).slice(0, 8)));
		const toAdd = bullets.filter((b) => !existingKeys.has(bare(b).slice(0, 8)));
		if (!toAdd.length) return { ok: false, newText: src, error: `小节「${picked.title}」没有需要补的条目（给出的条目已在文档里）——本次未改动。` };
		const trailing = sectionLines.join("\n").replace(/\s+$/, "");
		const mid = [...(trailing ? trailing.split("\n") : []), "", ...toAdd]; // 与 append 同口径：既有条目与新条目之间空一行、节尾与下一标题之间也留空行
		const next = [...lines.slice(0, picked.bodyStart), ...mid, "", ...lines.slice(picked.end)].join("\n").replace(/\n{3,}/g, "\n\n").replace(/\s+$/, "");
		return { ok: true, newText: `${next}\n`, heading: picked.title, mode, sectionPreview: toAdd.join("\n") };
	}
	const head = lines.slice(0, picked.bodyStart); // 含标题行本身
	const keep = lines.slice(picked.bodyStart, picked.end); // 该节现有正文
	const tail = lines.slice(picked.end); // 下一个同级（或更高级）标题起
	let mid: string[];
	if (mode === "append") {
		const trailing = keep.join("\n").replace(/\s+$/, "");
		mid = [...(trailing ? trailing.split("\n") : []), "", ...bodyText.split("\n")];
	} else {
		// replace：body 为空＝清空该节正文（保留标题行；要整节删除请用 mode=delete）
		mid = bodyText.trim() ? bodyText.split("\n") : [];
	}
	const next = [...head, ...mid, "", ...tail].join("\n").replace(/\n{3,}/g, "\n\n").replace(/\s+$/, "");
	return { ok: true, newText: `${next}\n`, heading: picked.title, mode, sectionPreview: mid.length ? `${marks} ${picked.title}\n${mid.join("\n")}` : `${marks} ${picked.title}` };
}

/** 文末追加（完全不碰既有文字＝最安全的一档）：既有内容 trim 后原样，空文档按 body 起底 */
export function appendMdDoc(text: string, body: string): { ok: boolean; newText: string; error?: string } {
	const src = text ?? "";
	const add = (body ?? "").replace(/\r\n?/g, "\n").trim();
	if (!add) return { ok: false, newText: src, error: "参数 text/body 为空：没有要追加的内容。" };
	const base = src.replace(/\s+$/, "");
	return { ok: true, newText: `${base ? `${base}\n\n` : ""}${add}\n` };
}

// ---------- 可改范围判定 ----------

/** 不许对话工具改的文件（返回拒绝原因，null＝可改）：状态文档被写坏＝全书状态乱，资源/备份/插件文件一律不碰 */
export function chatEditBlockReason(path: string): string | null {
	const p = (path ?? "").replace(/^\//, "");
	const base = p.slice(p.lastIndexOf("/") + 1).toLowerCase();
	if (base === "故事状态.md" || base === "story_state.json") return "《故事状态.md》/story_state.json 不让对话工具改（frontmatter 被写坏＝全书章节/卷/字数全乱）。改当前章请用 set_current_chapter，改字数请用 set-word-range 命令。";
	if (base === "使用说明.md") return "《使用说明.md》由插件按版本重建，手改会被覆盖；要改说明请改插件文档源。";
	if (/(^|\/)_resources\//.test(p)) return "_resources/ 是图片等资源目录，不可改。";
	if (/(^|\/)_backup\//.test(p)) return "_backup/ 是备份区，只读。";
	if (/(^|\/)_bak\//.test(p)) return "SKILLS/_bak/ 是技能整理备份区，只读。";
	if (/(^|\/)\.[^/]+\//.test(p)) return "隐藏目录（如插件配置目录）内的文件不可由对话工具改。";
	if (/\.(json|css|js|png|jpg|jpeg|gif|webp|svg)$/i.test(base)) return "非 Markdown 正文文件不可由对话工具改。";
	return null;
}

/** 备份目录名：`_backup/<操作>_<时间戳>/`（与改书名/改角色名同一口径，可回滚） */
export function chatEditBackupDir(op: string, at: Date = new Date()): string {
	const pad = (n: number): string => String(n).padStart(2, "0");
	const ts = `${String(at.getFullYear())}${pad(at.getMonth() + 1)}${pad(at.getDate())}_${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`;
	return `${op}_${ts}`;
}
