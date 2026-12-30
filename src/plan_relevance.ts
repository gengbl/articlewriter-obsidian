/**
 * 规划模式书级资料「相关性筛选」（v0.4.28+，纯模块——无 DOM、无 vault、node 可测）。
 *
 * 背景：规划模式系统提示词每轮注入 7 份书级资料全文（世界观/策划指南/人物关系/全书大纲/故事流程/时间线/伏笔），
 * 长篇书籍轻松超出本地模型上下文窗口（当时规划模式不做自动压缩、历史只按条数窗口化；v0.4.44+ 规划模式已接入自动压缩，本模块仍是资料侧筛选/丢弃的第一道闸门），实测一次请求 105k token 被服务端拒绝。
 *
 * 方案（用户确认口径＝注入内容不变、由程序自动筛选）：装配器产出块后逐块处理——
 *  ① 大块（≥ PLAN_SMALL_BLOCK_CHARS 字符且 ≥ PLAN_MIN_ENTRIES 个 H2 小节）按 H2 切条目，用本轮消息的信号打分，只注入命中的条目；
 *     打分：章号命中标题 +4/个；词组命中标题 +3/个；词组命中正文 +1/个；>0 即保留。
 *  ② 未命中的条目不丢语义——折叠成「条目目录」附在块尾（模型可据此在后续消息指明要哪条的完整内容）。
 *  ③ 消息无任何信号（如单说「继续」）＝不筛选，全量注入。
 *  ④ 预算兜底：给了 budgetTokens 而筛完仍放不下＝按分数从低到高继续丢条目（同分先丢靠前＝保留靠后的近期内容），
 *     前言与小条目块（书籍信息等）不参与丢弃。
 *
 * 词组口径：消息先掩掉手动 @ 引用与内置文档关键词（提及《时间线》≠提及时间线内容，见 chat_refs.DOC_KEYWORDS），
 * 再取 CJK 连续段拆双字串（中文无词边界，双字串是人物名/专名 substring 匹配的最低可靠粒度），过停用词表。
 */

import { cnToNum } from "./md_docs";
import { DOC_KEYWORDS, MAX_CHAPTER_REFS, maskManualRefs } from "./chat_refs";
import { estimateTokens } from "./chat_session";
import type { PromptBlock } from "./prompt_files";

/** 低于此字符数的块不筛选（整块注入）：切分收益不抵噪声（书籍信息/短伏笔表等） */
export const PLAN_SMALL_BLOCK_CHARS = 4000;
/** H2 小节数少于该值的块不筛选（切完只剩一两条＝没有筛选意义） */
export const PLAN_MIN_ENTRIES = 3;
/** 「条目目录」最多列出的标题数（超出截断，防目录本身过大） */
export const PLAN_MAX_INDEX_HEADINGS = 120;
/** 打分权重：章号命中标题 / 词组命中标题 / 词组命中正文 */
export const PLAN_SCORE_CHAPTER_HEADING = 4;
export const PLAN_SCORE_TERM_HEADING = 3;
export const PLAN_SCORE_TERM_BODY = 1;

/** 停用双字串：纯功能词与泛化任务词（对相关性无判别力；故事/剧情/主线/流程这类领域词保留） */
const PLAN_STOP_TERMS = new Set([
	"我们", "你们", "他们", "她们", "帮我", "帮忙", "一下", "什么", "怎么", "怎样", "如何", "这个", "那个", "这些", "那些",
	"现在", "可以", "需要", "应该", "继续", "感觉", "觉得", "希望", "就是", "还是", "但是", "如果", "因为", "所以",
	"而且", "然后", "以及", "并且", "一些", "很多", "整个", "全部", "目前", "接下来", "时候", "已经", "没有", "不是",
	"可能", "一个", "关于", "对于", "看看", "这里", "那里", "以后", "之前", "的话", "试试", "还有", "另外", "其他",
	"请问", "麻烦", "帮助", "进行", "相关", "内容", "东西", "部分", "一起", "出来", "起来", "过来", "回来", "下来",
]);

const NUM = "[0-9零一二两三四五六七八九十百千〇]+";

export interface PlanSignals {
	/** 消息里提到的章号（范围已展开、去重、上限 MAX_CHAPTER_REFS） */
	chapters: number[];
	/** 《标题》内容＋章标题整串＋CJK 双字串（停用词已滤、去重） */
	terms: string[];
}

/** 从本轮消息提取相关性信号；chapterTitles＝当前书全部章标题（整串出现在消息里即为信号，如「评价雨夜刺杀」） */
export function extractPlanSignals(message: string, chapterTitles: string[] = []): PlanSignals {
	const text = maskManualRefs(message);
	const chapters: number[] = [];
	const seenCh = new Set<number>();
	const addCh = (n: number | null): void => {
		if (n == null || n <= 0 || seenCh.has(n) || chapters.length >= MAX_CHAPTER_REFS) return;
		seenCh.add(n);
		chapters.push(n);
	};
	// ① 章范围（第1到3章 / 第一章至第三章）：展开后逐章入列（与 chat_refs.detectChatAutoRefs 同口径，那边带 span 消费逻辑不共用）
	const rangeRe = new RegExp(`第(${NUM})[章回]?[到至][第]?(${NUM})[章回]`, "g");
	for (let m = rangeRe.exec(text); m !== null; m = rangeRe.exec(text)) {
		const a = cnToNum(m[1]);
		const b = cnToNum(m[2]);
		if (a == null || b == null) continue;
		const lo = Math.min(a, b);
		for (let n = lo; n <= Math.max(a, b) && chapters.length < MAX_CHAPTER_REFS; n++) addCh(n);
	}
	// ② 单章：第N章（中文/阿拉伯数字）
	const oneRe = new RegExp(`第(${NUM})[章回]`, "g");
	for (let m = oneRe.exec(text); m !== null; m = oneRe.exec(text)) addCh(cnToNum(m[1]));

	const terms: string[] = [];
	const seenT = new Set<string>();
	const addT = (t: string): void => {
		const v = t.trim();
		if (v.length < 2 || PLAN_STOP_TERMS.has(v) || seenT.has(v)) return;
		seenT.add(v);
		terms.push(v);
	};
	// ③ 《标题》内容
	const masked = text.replace(new RegExp(DOC_KEYWORDS.map(([kw]) => kw).join("|"), "g"), (m) => " ".repeat(m.length));
	const bookRe = /《([^》\n]{1,40})》/g;
	for (let m = bookRe.exec(masked); m !== null; m = bookRe.exec(masked)) addT(m[1]);
	// ④ 章标题整串（「评价雨夜刺杀写得怎么样」式提及）
	for (const t of chapterTitles) if (t.trim().length >= 2 && masked.includes(t.trim())) addT(t);
	// ⑤ CJK 连续段 → 双字串（长度 2 的段整体收；>2 拆全部双字串，噪声串匹配不到条目、无害）
	const runs = masked.match(/[\u3400-\u4DBF\u4E00-\u9FFF]+/g) ?? [];
	for (const run of runs) {
		if (run.length === 2) {
			addT(run);
			continue;
		}
		for (let i = 0; i + 2 <= run.length; i++) addT(run.slice(i, i + 2));
	}
	return { chapters, terms };
}

export interface PlanEntry {
	/** H2 标题文本（## 之后；无标题块为空串） */
	heading: string;
	/** 条目全文（标题行＋正文，到下一个 H2 之前；H3 子事件随父条目） */
	text: string;
}

export interface PlanBlockSplit {
	/** 首个 H2 之前的前言（H1 标题行/口径说明等；恒保留、不参与丢弃） */
	preamble: string;
	entries: PlanEntry[];
}

const FENCE_RE = /^\s*(?:```|~~~)/;
const H2_RE = /^## (.+)$/;

/** 按 H2 标题切条目（围栏代码块内的 # 行不算标题；H1 与首个 H2 之间的内容归前言） */
export function splitPlanEntries(text: string): PlanBlockSplit {
	const lines = text.split("\n");
	let fence = false;
	const cuts: number[] = [];
	for (let i = 0; i < lines.length; i++) {
		if (FENCE_RE.test(lines[i])) {
			fence = !fence;
			continue;
		}
		if (!fence && H2_RE.test(lines[i])) cuts.push(i);
	}
	if (!cuts.length) return { preamble: text.trim(), entries: [] };
	const preamble = lines.slice(0, cuts[0]).join("\n").trim();
	const entries: PlanEntry[] = [];
	for (let c = 0; c < cuts.length; c++) {
		const start = cuts[c];
		const end = c + 1 < cuts.length ? cuts[c + 1] : lines.length;
		const heading = H2_RE.exec(lines[start])?.[1].trim() ?? "";
		entries.push({ heading, text: lines.slice(start, end).join("\n").trim() });
	}
	return { preamble, entries };
}

/** 单条目相关性得分：章号命中标题 ×4＋词组命中标题 ×3＋词组命中正文 ×1 */
export function scorePlanEntry(entry: PlanEntry, signals: PlanSignals): number {
	let score = 0;
	for (const n of signals.chapters) {
		if (entry.heading.includes(`第${String(n)}章`) || entry.heading.includes(`第${String(n)}回`)) score += PLAN_SCORE_CHAPTER_HEADING;
	}
	for (const term of signals.terms) {
		if (entry.heading.includes(term)) score += PLAN_SCORE_TERM_HEADING;
		if (entry.text.includes(term)) score += PLAN_SCORE_TERM_BODY;
	}
	return score;
}

export interface PlanFilterResult {
	/** 筛选后的块（header 不变、text 已重组；未达筛选条件的块原样） */
	blocks: PromptBlock[];
	/** 是否有块实际被改动（有条目被折叠进目录）——调用方据此决定导语是否说明「资料已筛选」 */
	changed: boolean;
}

interface WorkBlock {
	block: PromptBlock;
	/** null＝不切分（小块/小节不足/无 H2）＝原样保留 */
	split: PlanBlockSplit | null;
	kept: boolean[];
	scores: number[];
	tokens: number; // 当前渲染文本（header 之外）的 token 估算
}

const renderWorkBlock = (w: WorkBlock): string => {
	if (!w.split) return w.block.text;
	const parts: string[] = [];
	if (w.split.preamble) parts.push(w.split.preamble);
	const dropped: string[] = [];
	for (let i = 0; i < w.split.entries.length; i++) {
		if (w.kept[i]) parts.push(w.split.entries[i].text);
		else dropped.push(w.split.entries[i].heading);
	}
	// 被丢条目（相关性未命中或预算兜底丢弃）折叠成目录：模型可据此在后续消息指明要哪条全文
	if (dropped.length) {
		const listed = dropped.slice(0, PLAN_MAX_INDEX_HEADINGS).map((h) => `- ${h}`).join("\n");
		const more = dropped.length > PLAN_MAX_INDEX_HEADINGS ? `\n……另有 ${String(dropped.length - PLAN_MAX_INDEX_HEADINGS)} 条未列出` : "";
		parts.push(`【条目目录】本轮未展示其余 ${String(dropped.length)} 条——如需其中某条的完整内容，请在后续消息指明条目名：\n${listed}${more}`);
	}
	return parts.join("\n\n");
};

/**
 * 规划模式书级资料块的相关性筛选（入口）。blocks＝assemblePromptFiles 的产出（清洗/去重已完成）；
 * message＝本轮用户消息原文；chapterTitles＝当前书章标题（信号用）；budgetTokens＝资料段可用 token 预算
 * （undefined＝不做预算兜底、只做相关性筛选；给了数值＝筛完仍超预算则继续按分数丢条目，负值＝尽力丢到无可丢）。
 */
export function filterPlanContextBlocks(blocks: PromptBlock[], message: string, chapterTitles: string[], budgetTokens?: number): PlanFilterResult {
	const signals = extractPlanSignals(message, chapterTitles);
	const hasSignal = signals.chapters.length > 0 || signals.terms.length > 0;
	const works: WorkBlock[] = blocks.map((block) => {
		const split = estimateTokens(block.text) >= PLAN_SMALL_BLOCK_CHARS ? splitPlanEntries(block.text) : null;
		if (!split || split.entries.length < PLAN_MIN_ENTRIES) return { block, split: null, kept: [], scores: [], tokens: estimateTokens(block.text) };
		const kept: boolean[] = [];
		const scores: number[] = [];
		for (const e of split.entries) {
			const s = scorePlanEntry(e, signals);
			scores.push(s);
			kept.push(!hasSignal || s > 0); // 无信号＝全保留；有信号＝命中才保留
		}
		const w: WorkBlock = { block, split, kept, scores, tokens: 0 };
		w.tokens = estimateTokens(renderWorkBlock(w));
		return w;
	});

	// 预算兜底：仍超预算＝按分数升序继续丢条目（同分先丢靠前的＝保留靠后的近期内容；前言/小块不动）。
	// budgetTokens 可为负（窗口极小＝资料全丢也装不下）＝尽力丢到无可丢为止
	if (typeof budgetTokens === "number") {
		let total = 0;
		for (const w of works) total += w.tokens + estimateTokens(w.block.header);
		while (total > budgetTokens) {
			let best = -1;
			let bestEntry = -1;
			for (let wi = 0; wi < works.length; wi++) {
				const w = works[wi];
				if (!w.split) continue;
				for (let ei = 0; ei < w.split.entries.length; ei++) {
					if (!w.kept[ei]) continue;
					if (best < 0 || w.scores[ei] < w.scores[best]) {
						best = wi;
						bestEntry = ei;
					}
				}
			}
			if (best < 0) break; // 没有可丢的条目（只剩前言/小块）＝尽力而为
			const w = works[best];
			w.kept[bestEntry] = false;
			const nextTokens = estimateTokens(renderWorkBlock(w));
			total += nextTokens - w.tokens;
			w.tokens = nextTokens;
		}
	}

	// 只有「确有条目被丢」的块才重组文本并计入 changed（无信号/全命中＝原样返回，避免无意义重排把 changed 误置真）
	let changed = false;
	const out: PromptBlock[] = works.map((w) => {
		if (!w.split) return w.block;
		if (w.kept.every(Boolean)) return w.block;
		changed = true;
		return { ...w.block, text: renderWorkBlock(w) };
	});
	return { blocks: out, changed };
}