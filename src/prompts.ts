import {
	CharacterDoc,
	ForeshadowItem,
	SceneDoc,
	extractForeshadows,
	stripComments,
	stripForeshadowMarks,
} from "./md_docs";
import {
	AiHit,
	AiSentence,
	BannedWordsData,
	findAiSentences,
	findAiWordHits,
	sentenceBoundsInLine,
	simplifyEmphaticRepetition,
	simplifyNegationContrast,
} from "./banned_words";
import { DEFAULT_STORY_TYPE, getStoryTypeGuide } from "./story_types";
import { TIMELINE_HIERARCHY_BULLET_HARD, TIMELINE_HIERARCHY_BULLET_V1, TIMELINE_HIERARCHY_BULLET_V2 } from "./skills_default";
import { TIMELINE_TEMPLATE_SKILL_LABEL, WRITING_TASK_SKILL_NAME } from "./plugin_config";
import { outlineCastAppendixInstruction } from "./outline_cast";

// ---------- 大纲详略标记（对应 writer.py OUTLINE_MARKERS / extract_outline_markers） ----------

export const OUTLINE_MARKERS: Record<string, string> = {
	"[详]": "详写",
	"[扩]": "扩写",
	"[补]": "补充",
	"[略]": "略写",
	"[跳]": "跳过",
};

export const OUTLINE_END_MARKERS: string[] = ["[/]", "[/详]", "[/扩]", "[/补]", "[/略]", "[/跳]"];

const MARKER_CATEGORY_ORDER: Array<[string, string]> = [
	["详写", "[详]"],
	["扩写", "[扩]"],
	["补充", "[补]"],
	["略写", "[略]"],
	["跳过", "[跳]"],
];

const OUTLINE_ITEM_TRIM_CLASS = " \\t，,。;；:：\\-–—|、()（）";

function cleanOutlineItem(seg: string): string {
	let item = seg;
	for (const mark of Object.keys(OUTLINE_MARKERS)) {
		item = item.split(mark).join("");
	}
	item = item.replace(/\s+/g, " ");
	return item.replace(new RegExp(`^[${OUTLINE_ITEM_TRIM_CLASS}]+|[${OUTLINE_ITEM_TRIM_CLASS}]+$`, "g"), "");
}

/** 按行解析大纲中的 [详]/[扩]/[补]/[略]/[跳] 标记及其作用域 */
export function extractOutlineMarkers(outline: string): Record<string, string[]> {
	const result: Record<string, string[]> = { 详写: [], 扩写: [], 补充: [], 略写: [], 跳过: [] };
	if (!outline) return result;
	for (const raw of outline.split("\n")) {
		const line = raw.trim();
		if (!line) continue;
		for (const segment of line.split(/\[\/(?:详|扩|补|略|跳)?\]/)) {
			const seg = segment.trim();
			if (!seg) continue;
			for (const [key, mark] of MARKER_CATEGORY_ORDER) {
				if (seg.includes(mark)) {
					const item = cleanOutlineItem(seg);
					if (item) result[key].push(item);
					break;
				}
			}
		}
	}
	return result;
}

/** 生成【大纲详略标记】提示块（无标记时返回空串） */
export function buildOutlineMarkerGuide(outline: string): string {
	const markers = extractOutlineMarkers(outline);
	const parts: string[] = [];
	for (const [key, intro] of [
		["详写", "【需详写的要点（[详]）】"],
		["扩写", "【需扩写的要点（[扩]）】"],
		["补充", "【需补充的要点（[补]）】"],
		["略写", "【需略写的要点（[略]）】"],
		["跳过", "【可跳过的要点（[跳]）】"],
	] as Array<[string, string]>) {
		if (markers[key].length) {
			parts.push(intro + "\n" + markers[key].map((i) => "- " + i).join("\n"));
		}
	}
	if (!parts.length) return "";
	return (
		"【大纲详略标记】\n" +
		parts.join("\n\n") +
		"\n\n标记含义：[详]重点展开、详细描写；[扩]扩展补充情节与细节；" +
		"[补]在不偏离主线的前提下，补充大纲没提到的细节或小情节；" +
		"[略]简略带过、几句话交代；[跳]可跳过不写。" +
		"标记默认作用于整行；用 [/]（或 [/详] [/扩] [/补] [/略] [/跳]）结束作用域，可在同一行内分段控制详略。" +
		"请严格按标记控制各要点篇幅：详写/扩写/补充的要点重点占用篇幅，略写/跳过的要点点到即止。"
	);
}

export const DESC_STYLE_GUIDE_COMPLETE =
	"【语言描述方式】\n" +
	"描写人物、场景、事物时，把要说的话按正常语序放在一句话里说完，" +
	"例如「荒野中有一座破败的小镇」「他疲惫不堪地站在门口」；\n" +
	"不要为了突出某个词而把一句话拆开说：减少「小镇，破败的，在荒野中」" +
	"「他，疲惫地，站在门口」这类“先抛核心词、再补修饰语”的破碎写法，" +
	"也减少「他。疲惫。站在门口。」这类短句碎片堆叠；\n" +
	"这里只约束一句话内部的语序与完整性，不涉及留白、信息取舍等其它写作约定。";

/** 生成【大纲角色/场景描写要求】提示块（对应 writer.py build_role_scene_guide） */
export function buildRoleSceneGuide(outline: string): string {
	if (!outline) return "";
	const markReSrc = "<角色\\s*[：:]\\s*([^>]+)>|<场景\\s*[：:]\\s*([^>]+)>";
	const splitRe = /[、，,;；/|]/;
	const items: Array<[string, string[], string[]]> = [];
	for (const raw of outline.split("\n")) {
		const line = raw.trim();
		if (!line) continue;
		const re = new RegExp(markReSrc, "g");
		const marks: RegExpExecArray[] = [];
		let m: RegExpExecArray | null;
		while ((m = re.exec(line)) !== null) marks.push(m);
		if (!marks.length) continue;
		const chars: string[] = [];
		const scenes: string[] = [];
		for (const mm of marks) {
			if (mm[1]) for (const n of mm[1].split(splitRe)) if (n && n.trim()) chars.push(n.trim());
			if (mm[2]) for (const n of mm[2].split(splitRe)) if (n && n.trim()) scenes.push(n.trim());
		}
		if (!chars.length && !scenes.length) continue;
		const item = cleanOutlineItem(line.replace(new RegExp(markReSrc, "g"), ""));
		items.push([item || "（大纲标记处）", [...new Set(chars)], [...new Set(scenes)]]);
	}
	if (!items.length) return "";
	const lines = [
		"【大纲角色/场景描写要求】",
		"以下大纲要点带有角色/场景标记，请在写到对应位置时，简单描写涉及的角色与场景（描写简明自然、融入行文，不要大段堆砌）：",
	];
	for (const [item, chars, scenes] of items) {
		const parts = [`- 要点「${item}」`];
		if (chars.length) parts.push("涉及角色：" + chars.join("、"));
		if (scenes.length) parts.push("涉及场景：" + scenes.join("、"));
		lines.push(parts.join("；"));
	}
	lines.push(
		"要求：角色描写侧重外貌/神态/性格/动作等特征，场景描写侧重环境/布局/氛围/光线等；" +
			"描写出现在标记对应的情节位置附近。"
	);
	return lines.join("\n");
}

// ---------- 上下文裁剪辅助（对应 story/context_builder.py） ----------

const OUTLINE_RANGE_RE_SRC = "第\\s*(\\d+)\\s*[-~—至到]\\s*(\\d+)\\s*章";
const OUTLINE_CHAP_RE_SRC = "第\\s*(\\d+)\\s*章";

function findOutlineMatches(line: string, src: string): Array<{ s: number; e: number; n: number }> {
	const out: Array<{ s: number; e: number; n: number }> = [];
	const re = new RegExp(src, "g");
	let m: RegExpExecArray | null;
	while ((m = re.exec(line)) !== null) {
		out.push({ s: m.index, e: m.index + m[0].length, n: parseInt(m[1], 10) });
	}
	return out;
}

/** 截取全局大纲中「目标章节之前」的部分。v0.0.15：chapterNum 传阅读序位置；多卷书本地章号跨卷重复时锚点匹配放宽为包含式（宁多勿漏，仅影响提及名检测）。 */
export function outlineUpToChapter(text: string, chapterNum: number): string {
	if (!text || chapterNum <= 0) return text;
	const lines = text.split("\n");
	const anchors: number[] = [];
	const bounds: number[] = [];
	for (let idx = 0; idx < lines.length; idx++) {
		const line = lines[idx];
		const ranges = findOutlineMatches(line, OUTLINE_RANGE_RE_SRC);
		if (ranges.some((r) => r.n <= chapterNum)) anchors.push(idx);
		if (ranges.some((r) => r.n > chapterNum)) bounds.push(idx);
		for (const cm of findOutlineMatches(line, OUTLINE_CHAP_RE_SRC)) {
			if (ranges.some((r) => r.s <= cm.s && cm.s < r.e)) continue;
			if (cm.n <= chapterNum) anchors.push(idx);
			else bounds.push(idx);
		}
	}
	if (!bounds.length) return text;
	const base = anchors.length ? Math.max(...anchors) : -1;
	const cut = bounds.find((b) => b > base);
	if (cut === undefined) return text;
	return lines.slice(0, cut).join("\n").trim();
}

function escapeRegExp(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 判断名字是否出现在文本中（单字名要求前后不是字母/数字/下划线/汉字） */
export function nameInText(name: string, text: string): boolean {
	if (!name || !text) return false;
	if (name.length >= 2) return text.includes(name);
	const wordClass = "A-Za-z0-9_\\u4e00-\\u9fff\\u3400-\\u4dbf";
	// 前置否定用「(?:^|[^…])」前缀字符替代 lookbehind（iOS Safari <16.4 不支持）；仅用于存在性检测，消耗一个边界字符无副作用
	return new RegExp(`(?:^|[^${wordClass}])` + escapeRegExp(name) + `(?![${wordClass}])`).test(text);
}

/** 提取大纲 <角色：...>/<场景：...> 标记中的名字集合 */
export function extractMarkedNames(text: string, kind: "角色" | "场景"): Set<string> {
	const names = new Set<string>();
	if (!text) return names;
	const re = new RegExp(`<${kind}[:：]\\s*([^>]+)>`, "g");
	let m: RegExpExecArray | null;
	while ((m = re.exec(text)) !== null) {
		for (let part of m[1].split(/[、，,;\s]+/)) {
			part = part.trim().replace(/^[（()）]+|[（()）]+$/g, "");
			if (part) names.add(part);
		}
	}
	return names;
}

export interface MentionedNamesInput {
	globalOutlineRaw: string;
	chapterOutlineText: string;
	characters: CharacterDoc[];
	scenes: SceneDoc[];
	chapterNum: number;
}

/** 计算本章涉及的角色名与场景 id（标记优先，其次名称匹配） */
export function computeMentionedNames(input: MentionedNamesInput): { charNames: Set<string>; sceneIds: Set<string> } {
	const texts: string[] = [];
	if (input.globalOutlineRaw) {
		const scoped = outlineUpToChapter(input.globalOutlineRaw, input.chapterNum);
		if (scoped) texts.push(scoped);
	}
	if (input.chapterOutlineText) texts.push(input.chapterOutlineText);
	const text = texts.join("\n");
	const markedChars = extractMarkedNames(text, "角色");
	const markedScenes = extractMarkedNames(text, "场景");
	const charNames = new Set(markedChars);
	for (const c of input.characters) if (nameInText(c.name, text)) charNames.add(c.name);
	const sceneIds = new Set<string>();
	for (const s of input.scenes) {
		const title = s.title || "";
		if (markedScenes.has(s.scene_id) || (title && markedScenes.has(title))) {
			sceneIds.add(s.scene_id);
			continue;
		}
		if (nameInText(s.scene_id, text) || (title && nameInText(title, text))) sceneIds.add(s.scene_id);
	}
	return { charNames, sceneIds };
}

/** 去掉大纲中的伏笔标记与详略标记，压缩空白 */
export function stripOutlineMarkers(text: string): string {
	if (!text) return "";
	let t = stripForeshadowMarks(text);
	for (const mark of [...Object.keys(OUTLINE_MARKERS), ...OUTLINE_END_MARKERS]) {
		t = t.split(mark).join("");
	}
	return t.replace(/\s+/g, " ").trim();
}


/** 清洗人物关系文档（去一级标题行与注释；书/卷/章三层通用） */
export function cleanRelationshipsDoc(rawText: string): string {
	const t = (rawText || "").trim();
	if (!t) return "";
	const lines = t.split("\n");
	if (lines.length && lines[0].trim().startsWith("# ")) lines.shift();
	return stripComments(lines.join("\n").trim()).trim();
}


// ---------- 写作上下文组装（对应 story/context_builder.py get_context_for_writing） ----------

export interface PrevChapterRef {
	num: number; // v0.0.15：阅读序位置（ordinal，跨卷连续），非容器内本地章号
	key?: string; // 复合键「N」或「volId:N」
	label?: string; // 展示标签（跨卷时含卷名，如「第二卷·第3章」）
	title?: string;
	content: string;
}

/** v0.2.24+ 提示词文件装配改造：写作上下文的文档原文改由调用方经 assemblePromptFiles 按层级装配（bookDocs/volDocs/chapterDocs 三组块串），本输入只保留派生数据与结构化列表 */
export interface WritingContextInput {
	chapterNum: number; // v0.0.15：阅读序位置（ordinal，跨卷连续）；本地章号仅用于落盘与容器内引用
	localNum?: number; // 本章在所属容器的本地章号
	volumeName?: string; // 当前卷名（空/缺省 = 书根）
	chapterRanks?: Record<string, number>; // 复合键→阅读序位置；角色/场景可见性按容器排名判定
	title?: string;
	genre?: string;
	writingStyle?: string;
	currentSceneId?: string;
	globalOutlineRaw: string; // 全书大纲清洗全文（v0.2.25+ 起不再注入【全书大纲】块，仅供提及名检测；大纲标记提示改按实际注入文本判定）
	chapterOutlineText: string;
	characters: CharacterDoc[];
	scenes: SceneDoc[];
	activeVolId?: string; // 当前章所属卷 id；空 = 书根（无卷级小节）
	bookDocs?: string; // 书籍级文档装配组串（案头资料：世界观/大纲/人物关系…调用方 spec 顺序）
	volDocs?: string; // 卷级文档装配组串（卷大纲/卷人物关系…）
	chapterDocs?: string; // 章级文档装配组串（本章大纲/人物/场景/人物关系）
	excludeCharNames?: string[]; // 本章目录《人物.md》归属角色名——章级组串【本章人物设定】已全文渲染，结构化列表排除避免重复
	excludeSceneIds?: string[]; // 本章目录《场景.md》归属场景 id——同上
	volSummary?: string; // 最新卷摘要（<volDir>/卷摘要.md 内容哈希校验通过时非空）
	prevVolSummaries?: Array<{ name: string; text: string }>; // v0.1.4+：前文窗口跨卷缺口——以最近各前卷的新鲜《卷摘要》填充（仅卷模式、本卷内不足 prevN 章时出现，按阅读序由近及远）
	prevChapters: PrevChapterRef[];
	summaries: Record<number, string>;
	prevN?: number;
}

/** 写字台展示口径：各级别中会进入写作提示词的模板文档文件名（story_manager.loadWritingData 的读取面）——写字台文件行对命中者加粗显示、新建文档时优先列出 */
export const PROMPT_DOCS_ROOT = new Set(["大纲.md", "世界观.md", "人物.md", "人物关系.md", "角色关系.md", "场景.md"]); // 《笔记.md》《卷.md》《故事状态.md》《伏笔.md》不参与（v0.2.24+：伏笔不再注入写作上下文）
export const PROMPT_DOCS_VOLUME = new Set(["卷大纲.md", "人物.md", "人物关系.md", "场景.md"]); // 《卷摘要.md》仅在 includeVolumeSummary 开关开启时注入，默认不算
export const PROMPT_DOCS_CHAPTER = new Set(["章节.md", "章节大纲.md", "人物.md", "人物关系.md", "场景.md"]); // v0.2.23+：建章播种六件中除《章节信息》外全部参与（其不再注入写作上下文，v0.2.24+ 注入面改由调用方 PromptSpec 列表声明）

/** v0.4.x+ 前缀缓存锚点回传容器：调用方传入空对象，buildWritingContext 写入「稳定段字符数」（提示词中与逐章请求无关的前缀长度） */
export interface StableSink {
	stableChars?: number;
}

/**
 * 纯函数版 get_context_for_writing：所有磁盘读取与文档装配由调用方完成。
 * v0.0.15 三层结构——故事情况分「书籍级 / 卷级 / 章级」小节渲染：
 * - 文档原文（世界观/大纲/人物关系等）由调用方经 assemblePromptFiles 按层装配为组串传入（bookDocs/volDocs/chapterDocs），本函数只负责分节渲染与结构化列表
 * - 人物/场景按归属分层（当前卷内 → 卷级；其余 → 书级），本章目录归属的条目已由章级组串原文渲染、此处排除避免重复
 */
export function buildWritingContext(input: WritingContextInput, out?: StableSink): string {
	const parts: string[] = [];
	if (input.title) parts.push(`【小说标题】${input.title}`);
	if (input.genre) parts.push(`【小说类型】${input.genre}`);
	if (input.writingStyle) parts.push(`【编写类型】${input.writingStyle}`);

	const activeVolId = input.activeVolId || "";
	const inVolume = Boolean(activeVolId);
	const chLabel = input.localNum != null ? `第${input.localNum}章` : `第${input.chapterNum}章`;
	const volTitle = input.volumeName || activeVolId;

	const renderCharBlock = (heading: string, list: CharacterDoc[]): void => {
		if (!list.length) return;
		parts.push(`\n${heading}`);
		for (const char of list) {
			let info = `  - ${char.name}`;
			if (char.identity) info += `（${char.identity}）`;
			if (char.age) info += `，年龄：${char.age}`;
			if (char.gender) info += `，性别：${char.gender}`;
			parts.push(info);
			if (char.personality) parts.push(`    性格：${char.personality}`);
			if (char.appearance) parts.push(`    外貌：${char.appearance}`);
			if (char.background) parts.push(`    背景：${char.background}`);
			if (char.abilities && char.abilities.length) parts.push(`    能力：${char.abilities.join("；")}`);
			if (char.notes) parts.push(`    备注：${char.notes}`);
		}
	};

	const outline = input.globalOutlineRaw || "";
	const mentioned = computeMentionedNames({
		globalOutlineRaw: outline,
		chapterOutlineText: input.chapterOutlineText || "",
		characters: input.characters,
		scenes: input.scenes,
		chapterNum: input.chapterNum,
	});
	let chars = [...input.characters];
	if (mentioned.charNames.size) {
		chars = chars.filter((c) => mentioned.charNames.has(c.name));
	} else if (input.chapterRanks) {
		// v0.0.15：角色可见性按「归属章节的阅读序位置 ≤ 当前 ordinal」判定（跨卷自然延续）
		const ranks = input.chapterRanks;
		chars = chars.filter((c) => {
			if (!c.chapter || c.chapter <= 0) return true; // 全局角色恒可见
			return (ranks[`${c.vol ? c.vol + ":" : ""}${c.chapter}`] ?? Number.POSITIVE_INFINITY) <= input.chapterNum;
		});
	} else {
		chars = chars.filter((c) => (c.chapter || 0) <= input.chapterNum);
	}
	// 本章目录《人物.md》归属的角色已由章级组串【本章人物设定】原文渲染，结构化列表排除避免重复
	const exclChars = new Set(input.excludeCharNames || []);
	chars = chars.filter((c) => !exclChars.has(c.name));
	const volChars = inVolume ? chars.filter((c) => c.vol === activeVolId) : [];
	const bookChars = chars.filter((c) => !(inVolume && c.vol === activeVolId));

	// v0.3.8+ 前缀缓存友好排序：稳定块（书级文档→前卷摘要→卷级文档）全部排前，按本章提及过滤的角色/场景列表与逐章滑动的【前文内容】窗口压后，
	// 再叠章级块——相邻章节请求的稳定公共前缀＝system＋标题/类型＋书级文档＋前卷摘要＋卷级文档，可整段命中缓存（此前易变块夹在稳定块中间，缓存只吃到 system）
	parts.push("\n== 故事情况 · 书籍级 ==");
	const bookDocs = (input.bookDocs || "").trim();
	if (bookDocs) parts.push(`\n${bookDocs}`);

	// v0.1.4+：前文窗口跨卷缺口——本卷内不足 prevN 章时以最近各前卷《卷摘要》填充（由近及远），不拉取他卷章节细节
	// v0.3.8+：随缓存友好排序上移到书级文档之后（卷内逐章不变）
	if ((input.prevN ?? 3) > 0 && (input.chapterNum > 1) && (input.prevVolSummaries?.length)) {
		for (const pv of input.prevVolSummaries) parts.push(`\n【前卷摘要 · ${pv.name}】\n${pv.text}`);
	}

	// v0.4.x+ 前缀缓存锚点：稳定段＝标题/类型＋书籍级文档＋前卷摘要（+ 卷级标题与卷级文档）。
	// 卷摘要及之后的角色/场景列表、前文内容、章级块都是逐章易变项，一律不计入。
	let stableEnd = parts.length;
	if (inVolume) {
		parts.push(`\n== 故事情况 · 卷级（${volTitle}） ==`);
		const volDocs = (input.volDocs || "").trim();
		if (volDocs) parts.push(`\n${volDocs}`);
		stableEnd = parts.length;
		const vs = (input.volSummary || "").trim();
		if (vs) parts.push(`\n【卷摘要】\n${vs}`);
	}

	// v0.2.25+：不再注入【全书大纲】全文（用户定稿：阶段 3 写作上下文只依赖本卷/本章大纲）；标记提示只看实际注入的大纲文本（本章大纲 + 三层组串），不再悬空指向未注入的全书大纲
	const markerText = [input.chapterOutlineText || "", bookDocs, input.volDocs || "", input.chapterDocs || ""].join("\n");
	if (/<角色\s*[：:]|<场景\s*[：:]/.test(markerText)) {
		parts.push("（大纲中 <角色：...>/<场景：...> 标记处，需在对应情节简单描写该角色与场景）");
	}
	renderCharBlock("【书籍角色设定】", bookChars);

	const allScenes = new Map(input.scenes.map((s) => [s.scene_id, s]));
	const exclScenes = new Set(input.excludeSceneIds || []); // 本章目录《场景.md》归属者已由章级组串【本章场景】原文渲染
	const sceneList: SceneDoc[] = [];
	for (const sid of Array.from(mentioned.sceneIds).sort()) {
		const sc = allScenes.get(sid);
		if (sc && !exclScenes.has(sc.scene_id)) sceneList.push(sc);
	}
	if (input.currentSceneId) {
		const cur = allScenes.get(input.currentSceneId);
		if (cur && !exclScenes.has(cur.scene_id) && !sceneList.some((s) => s.scene_id === cur.scene_id)) sceneList.push(cur);
	}
	const renderSceneBlock = (heading: string, list: SceneDoc[], multiple: boolean): void => {
		if (!list.length) return;
		parts.push(`\n${heading}`);
		for (const scene of list) {
			let indent: string;
			if (multiple) {
				const marker = scene.scene_id === input.currentSceneId ? "（当前场景）" : "";
				parts.push(`  - ${scene.scene_id}${marker}`);
				indent = "    ";
			} else {
				parts.push(`  ${scene.scene_id}`);
				indent = "  ";
			}
			if (scene.description) parts.push(`${indent}描述：${scene.description}`);
			if (scene.characters?.length) parts.push(`${indent}角色：${scene.characters.join("、")}`);
			if (scene.content) parts.push(`${indent}场景正文：${scene.content.slice(0, 500)}`);
		}
	};
	const multiScenes = sceneList.length > 1;
	const volScenes = inVolume ? sceneList.filter((s) => s.vol === activeVolId) : [];
	const bookScenes = sceneList.filter((s) => !(inVolume && s.vol === activeVolId));
	renderSceneBlock(inVolume ? "【书籍场景】" : multiScenes ? "【场景】" : "【当前场景】", bookScenes, multiScenes);
	if (inVolume) {
		renderCharBlock("【本卷角色设定】", volChars);
		renderSceneBlock("【本卷场景】", volScenes, multiScenes);
	}

	const prevN = input.prevN ?? 3;
	if (input.chapterNum > 1 && prevN > 0) {
		const labelAt = (i: number): string => input.prevChapters.find((p) => p.num === i)?.label || `第${i}章`;
		// v0.1.4+：窗口可能因跨卷限制/空章出现缺口——标题与遍历范围按实际收录章节的 min/max ordinal，缺位自动跳过
		const present = input.prevChapters.filter((p) => p.content.trim());
		if (present.length) {
			const first = Math.min(...present.map((p) => p.num));
			const last = Math.max(...present.map((p) => p.num));
			parts.push(`\n【前文内容】（${labelAt(first)}至${labelAt(last)}）`);
			for (let i = first; i <= last; i++) {
				const prev = input.prevChapters.find((p) => p.num === i);
				if (!prev || !prev.content) continue;
				const summary = stripComments(input.summaries[i] || "").trim();
				parts.push(`\n--- ${labelAt(i)} ${prev.title || ""} ---`);
				if (summary) {
					parts.push(`[摘要] ${summary}`);
				} else {
					const body = stripComments(prev.content); // v0.4.2+：前文章节原文里的模板/作者 HTML 注释不进提示词
					const preview = body.slice(0, 500);
					parts.push(preview);
					if (body.length > 500) parts.push("[...内容省略...]");
				}
			}
		}
	}

	// v0.2.24+：《伏笔.md》不再注入写作上下文——伏笔仅由大纲内 [伏]…[/] 标记驱动（buildChapterPrompt 要求第 8 条），文档本身仍由 foreshadow-* 命令管理入库

	// 章级小节：本章目录文档（本章大纲/人物/场景/人物关系）由调用方经 assemblePromptFiles 装配为组串传入
	const chapterDocs = (input.chapterDocs || "").trim();
	if (chapterDocs) {
		parts.push(`\n== 故事情况 · 章级（${inVolume ? `${volTitle}·` : ""}${chLabel}） ==`);
		parts.push(`\n${chapterDocs}`);
	}
	const text = parts.join("\n");
	if (out) out.stableChars = parts.slice(0, stableEnd).join("\n").length;
	return text;
}

// ---------- 编写类型系统提示词（对应 writer.py _story_type_system_prompt / _story_type_confirm_line） ----------

export function storyTypeOf(writingStyle?: string): string {
	return (writingStyle || "").trim() || DEFAULT_STORY_TYPE;
}

export interface StoryTypePromptInput {
	storyType?: string;
	title?: string;
	charNames?: Array<string | null>;
	storyTypeSkillBlock?: string; // v0.4.3+：编写类型技能（SKILLS/编写类型/<writing_style>.md）；非空时替代内置 STORY_TYPES 模板
	genreSkillBlock?: string; // v0.4.3+：题材技能（SKILLS/题材/<genre>.md），自动随 genre 注入
	skillsBlock?: string; // v0.3.6+：bannedData/【禁用词】注入块已随禁用词 Skill 化移除——词表经阶段 3 技能块（skillsBlock）注入
}

/** 组装「编写类型 + skills」系统提示词块（v0.3.6+：禁用词不再单独注入，词表走 SKILLS 技能块）
 *  v0.4.x+：故事类型的强制规则改为可选 skill，只有配置了相应 skill 时才注入，避免默认总是硬编码进提示词。
 */
export function buildStoryTypeSystemPrompt(input: StoryTypePromptInput): string {
	const storyType = storyTypeOf(input.storyType);
	const skillBlock = (input.storyTypeSkillBlock || "").trim();
	const block = skillBlock || getStoryTypeGuide(storyType, input.title || "", input.charNames);
	const parts: string[] = [];
	if (block) parts.push(block);
	const genreBlock = (input.genreSkillBlock || "").trim();
	if (genreBlock) parts.push(genreBlock);
	if (input.skillsBlock) parts.push(input.skillsBlock);
	if (!parts.length) return "";
	return parts.join("\n\n");
}

export function storyTypeConfirmLine(storyType?: string): string {
	const t = storyTypeOf(storyType);
	if (!t) return "";
	return `【编写类型确认】本小说编写类型为「${t}」，请严格按该类型的格式输出（完整格式要求见系统提示词）。`;
}

// ---------- 编写类型格式校验与重试（对应 writer.py _validate_story_type_format / format_retry_note） ----------

/** 返回空串表示通过；否则返回不合规原因 */
export function validateStoryTypeFormat(content: string, writingStyle?: string): string {
	const storyType = storyTypeOf(writingStyle);
	content = content || "";
	if (storyType === "剧本") {
		const hasSceneHeader = /(?:^|\n)(?:INT\.|EXT\.|INT\/EXT\.|FADE IN:|FADE OUT:|CUT TO:|CONTINUOUS|INTERCUT|内景|外景)\s*.*(?:-|\s)(?:NIGHT|DAY|DUSK|DAWN|LATER|NEXT DAY|DAYS LATER|夜|日|晨|暮|午|上午|下午|晚上)/i.test(content);
		const hasCharacterCue = /(?:^|\n)(?:[A-Z][A-Z0-9 _()-]{0,24}|[\u4e00-\u9fffA-Za-z][^\n：]{0,18})\s*\n\s*[^\n]{2,}/m.test(content);
		const hasDialogueLine = /^(?:[A-Z][A-Z0-9 _()-]{0,24}|[\u4e00-\u9fffA-Za-z][^\n：]{0,18})\s*$\n\s*[^\n]{2,}/m.test(content);
		const hasTransition = /(?:^|\n)(?:CUT TO:|FADE IN:|FADE OUT:|CONTINUOUS|INTERCUT|NEXT DAY|DAYS LATER|LATER)/.test(content);
		const hasScriptMarkers = hasSceneHeader || hasTransition || hasCharacterCue || hasDialogueLine;
		if (!hasScriptMarkers) {
			return "输出缺少剧本格式特征（INT./EXT. / CUT TO: / 角色名独立一行 + 台词另起一段），不是标准 screenplay";
		}
		const SCENE_HEADER_RE = /(?:^|\n)(?:INT\.|EXT\.|INT\/EXT\.|FADE IN:|FADE OUT:|CUT TO:|CONTINUOUS|INTERCUT|内景|外景)\s*.*?(?:-|\s)(NIGHT|DAY|DUSK|DAWN|LATER|NEXT DAY|DAYS LATER|夜|日|晨|暮|午|上午|下午|晚上)/gi; // 函数内局部正则：每次调用全新实例，无 lastIndex 残留
		const sceneHeaders: string[] = [];
		let sh: RegExpExecArray | null;
		while ((sh = SCENE_HEADER_RE.exec(content)) !== null) { // exec 循环替代 matchAll(ES2020)：外部检查器类型环境缺 @types/node 传递的 es2020 lib，matchAll 会退化为 any 触发 no-unsafe-*
			sceneHeaders.push((sh[1] || "").toUpperCase());
		}
		const repeatedDayLike = sceneHeaders.length >= 3 && sceneHeaders.every((tag) => tag === "DAY" || tag === "NIGHT" || tag === "日" || tag === "夜");
		const hasTimeProgression = /(?:^|\n)(?:LATER|NEXT DAY|DAYS LATER)/i.test(content);
		if (repeatedDayLike && !hasTimeProgression) {
			return "时间线模糊：连续多个场景都使用同一时间标签，若跨时段、跨天推进，必须改用 LATER / NEXT DAY / DAYS LATER 做明显时间流逝交代";
		}
		const proseLike = /(?:心里|内心|忽然|顿时|不由得|只见|只听见|似乎|仿佛|觉得|想起|意识到|明白|知道|不禁|惊觉|作者|章节|第[一二三四五六七八九十百\d]+章|【第)/.test(content);
		if (proseLike && !hasSceneHeader && !hasTransition) {
			return "输出更像小说叙述，不符合标准 screenplay；所有环境、情绪和心理都必须改写成镜头动作/现场反应";
		}
		return "";
	}
	if (storyType === "网文小说") {
		const scriptLike = /【第[一二三四五六七八九十百\d]+幕】|【场景|(?:^|\n)(?:INT\.|EXT\.|FADE IN:|CUT TO:|CONTINUOUS|内景|外景)\s*.*(?:-|\s)(?:NIGHT|DAY|DUSK|DAWN|夜|日|晨|暮|午)/i.test(content);
		if (scriptLike) return "输出混用了剧本/舞台格式，网文小说应使用连续叙述段落";
		return "";
	}
	return "";
}

export function formatRetryNote(writingStyle: string | undefined, reason: string): string {
	// v0.4.3+：固定文案收 TASK_PROMPTS["格式修正-注记"]（SKILLS/系统提示词/ 盘上可编辑），类型/原因经 {{占位符}} 插值；首尾换行粘合留代码（覆盖加载会 trim）
	return "\n\n" + ptT("格式修正-注记", { story_type: storyTypeOf(writingStyle), reason });
}

// ---------- 描写风格指南开关（对应 writer.py _desc_style_guide） ----------

/** desc_style == "complete" 时返回完整描写风格要求 */
export function descStyleGuide(descStyle?: string): string {
	return ((descStyle || "").trim().toLowerCase() === "complete") ? DESC_STYLE_GUIDE_COMPLETE : "";
}

// ---------- 大纲块辅助（对应 writer.py _chapter_outline_one_line / _prev_outlines_block / _outline_bridge_block） ----------

/** v0.0.15：阅读序大纲条目展示引用（label=容器内展示名，如「第5章」「第二卷·第3章」） */
export interface OutlineRef {
	label: string;
	text?: string;
}

function outlineOneLine(ref: OutlineRef | undefined): string {
	if (!ref) return "";
	const stripped = stripOutlineMarkers(ref.text || "");
	if (!stripped) return "";
	return `- ${ref.label}大纲：${stripped}`;
}

export function buildPrevOutlinesBlock(prevs: OutlineRef[]): string {
	const items = prevs.map(outlineOneLine).filter(Boolean);
	if (!items.length) return "";
	return "【前提提要（前文各章大纲）】\n" + items.join("\n");
}

export function buildOutlineBridgeBlock(refs: { prev?: OutlineRef; cur?: OutlineRef; nxt?: OutlineRef }): string {
	const parts: string[] = [];
	const prev = outlineOneLine(refs.prev);
	const cur = outlineOneLine(refs.cur);
	const nxt = outlineOneLine(refs.nxt);
	if (prev && refs.prev) parts.push(`【前情提要（${refs.prev.label}大纲）】\n${prev}`);
	if (cur && refs.cur) parts.push(`【当前情节（${refs.cur.label}大纲）】\n${cur}`);
	if (nxt && refs.nxt) parts.push(`【后续发展（${refs.nxt.label}大纲）】\n${nxt}`);
	return parts.join("\n\n");
}

// ---------- v0.2.21+：正文「第N章」章节编号引用——提示词禁令 + 确定性检测 ----------

/** 注入三个写作提示词（/write /continue /rewrite）的禁令条款：正文不得出现「第N章」类元引用（标题行除外） */
export const CHAPTER_REF_BAN = "正文中不得出现「第N章」这类章节编号的元引用（如\"第5章\"\"第十二章\"）：提及前文事件或伏笔时改用具体内容（人物、事件）指代；标题行由插件生成，正文任何位置都不出现章节编号";

/** 确定性检测正文中的「第N章」类章节编号引用（阿拉伯＋中文数字；标题行除外——MD 标题行与 stripHeading 同口径的纯文本章题行）。返回至多 10 处命中（1 基行号），供生成后非阻断提醒 */
export function findChapterRefLeaks(content: string): Array<{ line: number; snippet: string }> {
	const leaks: Array<{ line: number; snippet: string }> = [];
	if (!content) return leaks;
	const re = /第[0-9一二三四五六七八九十百千零两]+章/g;
	// 纯文本章题行：整行恰为「第N章」或「第N章：/第N章␣…」开头（对齐 stripHeading 的 plainPattern 口径，另放宽裸章题行）
	const titleLine = /^[第]?[一二三四五六七八九十百\d]+[章回](?:[：:\s].*)?$/;
	const lines = content.split("\n");
	for (let i = 0; i < lines.length && leaks.length < 10; i++) {
		const line = lines[i];
		if (/^\s*#/.test(line)) continue; // MD 标题行
		if (titleLine.test(line.trim())) continue; // 纯文本章题行
		re.lastIndex = 0;
		let m: RegExpExecArray | null;
		while ((m = re.exec(line))) {
			leaks.push({ line: i + 1, snippet: m[0] });
			if (leaks.length >= 10) break;
		}
	}
	return leaks;
}

/** 含「第N章」引用的正文句子（全文偏移 + 命中片段 + 1 基行号），供手动检测修复命令逐句重写 */
export interface ChapterRefSentence {
	start: number; // 全文偏移（含换行）
	end: number;
	sentence: string;
	match: string; // 命中的「第N章」片段
	line: number; // 1 基行号
}

/** 确定性定位含「第N章」类章节编号引用的句子（豁免口径同 findChapterRefLeaks：MD 标题行与纯文本章题行跳过）。返回按位置排序、互不重叠的结果，至多 10 句；同一句多处命中只记一次 */
export function findChapterRefSentences(content: string): ChapterRefSentence[] {
	const out: ChapterRefSentence[] = [];
	if (!content) return out;
	const re = /第[0-9一二三四五六七八九十百千零两]+章/g;
	const titleLine = /^[第]?[一二三四五六七八九十百\d]+[章回](?:[：:\s].*)?$/;
	let lineStart = 0;
	const lines = content.split("\n");
	for (let i = 0; i < lines.length && out.length < 10; i++) {
		const line = lines[i];
		if (!/^\s*#/.test(line) && !titleLine.test(line.trim())) {
			re.lastIndex = 0;
			let lastStart = -1;
			let m: RegExpExecArray | null;
			while ((m = re.exec(line)) !== null && out.length < 10) {
				const b = sentenceBoundsInLine(line, m.index);
				if (b.start === lastStart) continue; // 同句多处命中，已记录
				lastStart = b.start;
				out.push({ start: lineStart + b.start, end: lineStart + b.end, sentence: line.slice(b.start, b.end), match: m[0], line: i + 1 });
			}
		}
		lineStart += line.length + 1;
	}
	return out;
}

/** 组装「第N章」引用逐句修复的改写提示词 */
export function buildChapterRefFixPrompt(text: string, sentences: ChapterRefSentence[]): string {
	const items: string[] = [];
	sentences.forEach((s, i) => {
		items.push(`${i + 1}. 上下文：${aiLineContext(text, s.start, s.end)}\n   句子（含章节编号引用：「${s.match}」）：${s.sentence}`);
	});
	return (
		"这是小说正文的「章节编号引用修复」改写任务。下面每一句都包含「第N章」这类章节编号的元引用" +
		"（如\"第5章\"\"第十二章\"），需要逐句改写。\n\n" +
		pt("写作命令/章节编号引用修复-改写规则") + "\n\n" +
		"【待改写句子】\n" + items.join("\n") +
		"\n\n请严格按以下格式逐条输出，每行一条：\n" +
		"1：改写后的句子\n2：改写后的句子\n……\n" +
		"只输出编号行，不要任何解释或多余内容。"
	);
}

export interface ChapterRefFixReport {
	replaced: Array<[string, string]>; // [原句, 改写句]
	skipped: string[]; // 改写为空或仍含章节编号引用而跳过（保留原文）的句子
}

/** 「第N章」引用修复主流程：单轮 LLM 逐句重写后从后往前确定性原位替换（改写为空或仍含「第N章」则跳过保留原文） */
export async function fixChapterRefs(text: string, rewrite: AiRewriteFn): Promise<{ text: string; report: ChapterRefFixReport }> {
	const emptyReport: ChapterRefFixReport = { replaced: [], skipped: [] };
	if (!text) return { text, report: emptyReport };
	const sentences = findChapterRefSentences(text);
	if (!sentences.length) return { text, report: emptyReport };
	const prompt = buildChapterRefFixPrompt(text, sentences);
	const maxTokens = Math.min(8192, sentences.length * 300 + 1024);
	const raw = await rewrite(prompt, maxTokens);
	const rewriteMap = parseAiRewrites(raw || "", sentences.length);
	const refRe = /第[0-9一二三四五六七八九十百千零两]+章/;
	let current = text;
	const report: ChapterRefFixReport = { replaced: [], skipped: [] };
	for (let idx = sentences.length - 1; idx >= 0; idx--) {
		const s = sentences[idx];
		const newS = ((rewriteMap[idx] || "")).trim();
		if (!newS || refRe.test(newS)) {
			report.skipped.push(s.sentence);
			continue;
		}
		if (newS === s.sentence) continue;
		current = current.slice(0, s.start) + newS + current.slice(s.end);
		report.replaced.push([s.sentence, newS]);
	}
	return { text: current, report };
}

// ---------- /write 章节提示词（对应 writer.py _build_chapter_prompt） ----------

/** 去掉伏笔标记，返回干净大纲与抽取出的伏笔（v0.0.15：scopeKey=复合键，未提供时不归属任何容器） */
export function prepareOutlineForPrompt(
	outline: string,
	scopeKey?: string
): { cleaned: string; foreshadows: ForeshadowItem[] } {
	if (!outline) return { cleaned: "", foreshadows: [] };
	const foreshadows = scopeKey ? extractForeshadows(outline, scopeKey) : [];
	return { cleaned: stripForeshadowMarks(outline), foreshadows };
}

/** v0.2.25+ 大纲措辞按实际注入块解析：卷模式上下文含【本卷大纲】、平铺模式含【全书大纲】；无大纲块返回空串（措辞退化为泛指） */
function outlineBlockNameOf(context: string | undefined): "" | "本卷大纲" | "全书大纲" {
	const ctx = context || "";
	if (ctx.includes("【本卷大纲】")) return "本卷大纲";
	if (ctx.includes("【全书大纲】")) return "全书大纲";
	return "";
}

/** v0.4.3+ 正文字数目标（统一措辞事实源）：以区间中值 ((word_low+word_high)/2) 字为宜，可上下浮动 20%（flLow/flHigh 为浮动界）。
 *  消费方：buildChapterPrompt 主清单第 2 条、buildRewritePrompt 引导语、applyWordRangeVars 的 {{word_range}} 展开、main.ts warnWordLimit（提醒阈值＝浮动上界）。 */
export function wordTargetHint(wordRange: [number, number]): { mid: number; flLow: number; flHigh: number } {
	const [lo, hi] = wordRange;
	const mid = Math.round((lo + hi) / 2);
	return { mid, flLow: Math.round(mid * 0.8), flHigh: Math.round(mid * 1.2) };
}

/** v0.4.3+ 技能文本字数占位符：`{{word_low}}`/`{{word_high}}`/`{{word_range}}` 装配时按书级《故事状态.md》word_range 插值（未配置回落 WORD_RANGE_DEFAULT）。
 *  生效范围：阶段 4 正文族——writerSystemPrompt 的全部技能块（身份加强/题材/编写类型/书籍技能）＋write/continue/rewrite 的 taskSkill/storyTypeSkill 块；
 *  其余流程不插值（技能文件里的占位符只在正文族被读到才有意义）。调用方传 wordRangeOf(state)。{{word_range}} 展开按 wordTargetHint 口径（以中值为宜、可上下浮动20%）。 */
export function applyWordRangeVars(text: string, wordRange: [number, number]): string {
	const [lo, hi] = wordRange;
	const { mid } = wordTargetHint(wordRange);
	return text
		.replace(/\{\{word_low\}\}/g, String(lo))
		.replace(/\{\{word_high\}\}/g, String(hi))
		.replace(/\{\{word_range\}\}/g, `${lo}-${hi}字（以${String(mid)}字为宜，可上下浮动20%）`);
}

export interface ChapterPromptInput {
	chapterNum: number; // v0.0.15：阅读序位置（ordinal）
	chapterLabel?: string; // 目标章展示名（含卷前缀），缺省「第N章」
	chapterKey?: string; // 复合键；[伏] 标记默认归属容器
	chapterOutlineRaw: string;
	userInstruction?: string;
	context: string;
	wordRange: [number, number];
	descStyle?: string;
	storyType?: string;
	storyTypeSkillBlock?: string; // v0.4.x+：编写类型规则可选 skill，配置了才注入
	taskSkillBlock?: string; // v0.4.x+：章节任务模板可选 skill，配置了才注入
	prevOutlines: OutlineRef[];
	withSummary?: boolean; // v0.2.21+：要求同响应末尾输出 <SUMMARY> 摘要块（插件确定性解析后分别落盘）
}

/** v0.4.3+ 写作族共用上下文头（唯一事实源）：/write、/continue、/rewrite 三个 builder 的 user 消息都以这一行开头，
 *  同一章先写→再续写→再重写、或相邻章连续写作时可复用同一段「书籍/卷级稳定上下文」前缀；改措辞只需改这里 */
const WRITING_CONTEXT_HEAD = "以下是写作上下文：";

/** v0.4.3+ 后处理请求（去AI味等）的前缀复用包装：把刚发章节生成时用的那段写作上下文**原样**前置到本请求，
 *  让「章节生成 → 去AI味 → 下一章生成」这条链上每个请求都以同一段上下文开头。
 *  动机：本地引擎的 K/V 复用只认「当前 slot 那份会话的公共前缀」，而章间插入的清洗请求（原文＋待改句、与写作提示词
 *  毫无公共前缀）会把上一章的会话覆盖掉；引擎的 conversation-cache 停放额度又常被判定 `skip parking`（预算/槽位不足），
 *  于是整轮逐章请求 reused 全 0。带同一段前缀后，清洗请求自己就落在同一条前缀上，下一章紧接着继续复用，不必依赖停放。
 *  **只给回环端点用**（门禁在 main.ts autoCleanAi 的 isLoopbackBaseUrl）：云端按输入 token 计费，多带整段上下文纯属花钱。 */
export const SHARED_PREFIX_TASK_NOTE = "【下面是要处理的任务，与上面的上下文无关：不要改写、不要复述上面的上下文】";

export function withSharedContextPrefix(context: string, taskPrompt: string): string {
	return `\n${WRITING_CONTEXT_HEAD}\n${context}\n\n${SHARED_PREFIX_TASK_NOTE}\n${taskPrompt}`;
}

export function buildChapterPrompt(input: ChapterPromptInput): { prompt: string; foreshadows: ForeshadowItem[] } {
	const prepared = prepareOutlineForPrompt(input.chapterOutlineRaw || "", input.chapterKey);
	const chapterOutline = prepared.cleaned;
	const label = (input.chapterLabel || `第${input.chapterNum}章`).trim();
	const [wordLow, wordHigh] = input.wordRange;
	const { mid: wordTarget, flLow: wordFlLow, flHigh: wordFlHigh } = wordTargetHint([wordLow, wordHigh]); // 字数要求口径：以中值为宜、可上下浮动20%（见 wordTargetHint）
	const parts: string[] = [];
	// v0.3.8+ 前缀缓存友好排序：【写作上下文】整块提到 user 消息最前（书级/卷级稳定文档在前、易变块在其后），
	// 「请创作第N章＋章节大纲＋约束＋用户要求」等逐章必变内容与其后的要求清单全部压到末尾——相邻章节请求可复用「上下文稳定段」整段前缀；
	// 任务指令后置同样符合「指令压轴」惯例，不削弱约束效力
	parts.push(`\n${WRITING_CONTEXT_HEAD}\n${input.context}`);
	parts.push(`\n请创作${label}`);
	if (chapterOutline) {
		parts.push(`章节大纲：${chapterOutline}`);
		const markerGuide = buildOutlineMarkerGuide(chapterOutline);
		if (markerGuide) parts.push(markerGuide);
		const roleSceneGuide = buildRoleSceneGuide(chapterOutline);
		if (roleSceneGuide) parts.push(roleSceneGuide);
		parts.push(pt("写作命令/编写本章-大纲约束")); // v0.4.14+ 固定文案入 TASK_PROMPTS（SKILLS/系统提示词/写作命令/编写本章-大纲约束.md 盘上可编辑）
	}
	const prevOutlines = buildPrevOutlinesBlock(input.prevOutlines || []);
	if (prevOutlines) parts.push(prevOutlines);
	if (input.userInstruction) parts.push(`用户要求：${input.userInstruction}`);
	const descGuide = descStyleGuide(input.descStyle);
	if (descGuide) parts.push(descGuide);
	const storyType = storyTypeOf(input.storyType);
	const storyTypeSkill = (input.storyTypeSkillBlock || "").trim();
	if (storyType && storyTypeSkill) {
		parts.push(storyTypeSkill);
	}
	// v0.2.11+：要求清单升级为故事情节设计工艺版——卷内位置意识/结构化大纲字段落地/章末钩子/场景工艺/知识状态/章内因果链/伏笔条款（替代原泛化的「情节合理推进」「章节结尾自然收束」）；v0.2.12+ 第4条章末收束改为「自然终点＋有大纲钩子才落钩子」（原「必须落在钩子悬念点、禁平静收尾」过刚），并新增第12条「通顺与逻辑优先」兜底（原11条工艺项）
	// v0.2.25+ 引用文档配置框：vol_outline 可被移出阶段 3 清单——「参照【大纲】」措辞按上下文中实际注入的大纲块门控（卷模式＝【本卷大纲】、平铺模式＝【全书大纲】、无块＝泛指）
	const outlineBlock = outlineBlockNameOf(input.context);
	// v0.4.3+ 章节写作指导只含固定文字条文（旧「章节写作任务」「章节创作」已合并为这一份）：**单独装配**——
	// 主清单＝1/2（大纲约束、字数）＋3 章节号引用禁令（代码生成；卷结构定位条款已按要求移除、不再注入），技能条文另起【章节写作指导】编号列表、序号从 1 开始（不与主清单混排）；
	// 条文仍含旧占位符（{{outline_ref_clause}}/{{chapter_ref_ban}}，存量未迁移）的行跳过。未选任务技能时不回落内置要求（只有代码 1/2 条＋输出/摘要协议）。
	const outlineRefClause = outlineBlock ? `——参照【${outlineBlock}】${outlineBlock === "本卷大纲" ? "及其【卷设计】" : ""}` : ""; // 仅用于旧散文形态兜底里的 {{outline_ref_clause}} 替换
	const taskRaw = (input.taskSkillBlock || "").trim();
	// 条文切分：按「行首编号」开新条（多行条文归同一条）；仍含两动态占位符或禁令原文的行＝旧动态条款残留，跳过
	const taskFixed: string[] = [];
	for (const chunk of taskRaw.split(/\r?\n(?=\s*\d+[.、]\s)/)) {
		const m = /^\s*\d+[.、]\s*([\s\S]+)$/.exec(chunk.trim());
		if (!m) continue;
		const item = m[1].trim();
		if (!item || item.includes("{{outline_ref_clause}}") || item.includes("{{chapter_ref_ban}}") || item.includes(CHAPTER_REF_BAN)) continue;
		taskFixed.push(applyWordRangeVars(item, [wordLow, wordHigh]));
	}
	let staticRequirements: string;
	if (!taskRaw) {
		staticRequirements = ""; // 未选任务技能：保持未选，不回落内置要求
	} else if (taskFixed.length) {
		// 单独装配：主清单补第 3 条（章节号引用禁令），固定条文另起【章节写作指导】块、序号从 1 重排
		staticRequirements = `3. ${CHAPTER_REF_BAN}\n\n【${WRITING_TASK_SKILL_NAME}】\n` + taskFixed.map((t, i) => `${i + 1}. ${t}`).join("\n");
	} else {
		// 兜底：技能文本不是编号条文形态（用户写成散文等）——原文注入（旧占位符仍替换），缺章节号禁令则补在尾
		const legacy = applyWordRangeVars(taskRaw
			.replace(/\{\{outline_ref_clause\}\}/g, outlineRefClause)
			.replace(/\{\{chapter_ref_ban\}\}/g, CHAPTER_REF_BAN), [wordLow, wordHigh]);
		staticRequirements = `${legacy}${legacy.includes(CHAPTER_REF_BAN) ? "" : `\n${CHAPTER_REF_BAN}`}`.replace(/\s+$/, "");
	}
	parts.push(
		"\n请按以下要求创作本章正文：" +
		`\n1. ${pt("写作命令/编写本章-要求1")}\n` +
		`\n2. ${ptT("写作命令/编写本章-要求2", { word_target: wordTarget, fl_low: wordFlLow, fl_high: wordFlHigh })}\n` +
		(staticRequirements ? staticRequirements + "\n\n" : "") +
		pt("写作命令/编写本章-输出协议") + (input.withSummary ? "（末尾要求的摘要块除外）。" + summaryTailInstruction("本章正文") : "。")
	);
	return { prompt: parts.join("\n"), foreshadows: prepared.foreshadows };
}

// ---------- /continue 续写提示词（对应 writer.py _build_continue_prompt） ----------

export interface ContinuePromptInput {
	chapterNum: number; // v0.0.15：阅读序位置（ordinal）
	chapterLabel?: string; // 目标章展示名（含卷前缀），缺省「第N章」
	chapterKey?: string; // 复合键；[伏] 标记默认归属容器
	userInstruction?: string;
	context: string;
	globalOutlineRaw: string;
	chapterOutlineRaw: string;
	prevOutlines: OutlineRef[];
	descStyle?: string;
	storyType?: string;
	storyTypeSkillBlock?: string; // v0.4.x+：编写类型规则可选 skill
	taskSkillBlock?: string; // v0.4.x+：续写任务可选 skill
	currentSummary?: string;
	existingContent: string;
	wordRange: [number, number];
	withSummary?: boolean; // v0.2.21+：要求同响应末尾输出 <SUMMARY> 摘要块（只覆盖新续写部分）
	tailChars?: number; // v0.4.6+ 修 C9：末尾衔接窗口字数（缺省 1000；由设置项 continueTailChars 传入）
}

export function buildContinuePrompt(input: ContinuePromptInput): { prompt: string; foreshadows: ForeshadowItem[] } {
	const globalPrep = prepareOutlineForPrompt(input.globalOutlineRaw || "", input.chapterKey);
	const chapterPrep = prepareOutlineForPrompt(input.chapterOutlineRaw || "", input.chapterKey);
	const label = (input.chapterLabel || `第${input.chapterNum}章`).trim();
	// v0.0.15：本章大纲全文已由写作上下文（三层结构）注入，此处不再重复；仅保留标记语义说明与伏笔抽取（v0.2.25+：全局大纲已不注入写作上下文，globalPrep 只用于伏笔抽取）
	const chapterOutline = chapterPrep.cleaned;
	// v0.2.25+ 平铺模式大纲块＝【全书大纲】：续写措辞按实际注入块引用（无块时泛指「大纲」）
	const outlineBlock = outlineBlockNameOf(input.context);
	const outlineRef = outlineBlock ? `【${outlineBlock}】` : "大纲";
	const prevBlock = buildPrevOutlinesBlock(input.prevOutlines || []);
	const descGuide = descStyleGuide(input.descStyle);
	const storyTypeSkill = applyWordRangeVars((input.storyTypeSkillBlock || "").trim(), input.wordRange); // v0.4.3+：字数占位符按书级 word_range 插值
	const taskSkill = applyWordRangeVars((input.taskSkillBlock || "").trim(), input.wordRange);
	const tailChars = input.tailChars && input.tailChars > 0 ? Math.round(input.tailChars) : 1000; // v0.4.6+ C9：衔接窗口可配（旧硬编码 1000）
	const tail1000 = (input.existingContent || "").slice(-tailChars);
	const [wordLow, wordHigh] = input.wordRange;
	// v0.3.8+ 前缀缓存友好排序：写作上下文块提到最前（其内部已按稳定→易变排序），带章号的引导语与逐章/逐次易变段全部压后，
	// 同一章多次续写及相邻章续写请求都能复用「上下文稳定段」整段前缀
	// v0.4.3+ 上下文头与 /write、/rewrite 逐字统一（WRITING_CONTEXT_HEAD）——跨命令也能复用稳定前缀
	const prompt = `
${WRITING_CONTEXT_HEAD}
${input.context}

${storyTypeSkill ? storyTypeSkill : ""}
${taskSkill ? taskSkill : "以下是" + label + "的已有内容，请继续续写："}

 ${!chapterPrep.cleaned ? `【大纲提示】当前尚无本章大纲，请按前文脉络与${outlineRef}自然续写。\n\n` : ""}${buildOutlineMarkerGuide(chapterOutline)}

${buildRoleSceneGuide(chapterOutline)}

${prevBlock}

${descGuide}

【本章已有内容摘要】
${input.currentSummary || "（无）"}

【已有内容（末尾${String(tailChars)}字，保持衔接）】
${tail1000}

${input.userInstruction ? `【续写要求】${input.userInstruction}` : `请按${outlineRef}与本章大纲自然续写，保持文风一致。`}

请续写约${Math.trunc(wordLow * 0.3)}-${Math.trunc(wordHigh * 0.4)}字（单次续写不要超过${wordHigh}字），注意：
${ptT("写作命令/续写本章-要求清单", { outline_ref: outlineRef, chapter_ref_ban: CHAPTER_REF_BAN })}` + (input.withSummary ? summaryTailInstruction("新续写部分") : "");
	const foreshadows = [...globalPrep.foreshadows, ...chapterPrep.foreshadows];
	return { prompt, foreshadows };
}

// ---------- 卷摘要（v0.0.15+：随章节增加自动增量提取；插件特有，CLI 无对应概念） ----------

export const VOL_SUMMARY_SYSTEM_PROMPT = "你是小说创作助理，负责依据整卷各章节的摘要生成完整的卷级摘要。";

export interface VolRebuildChapterLine {
	label: string; // 展示标签（含卷名前缀），如「第2卷·第3章」
	title?: string; // 章节标题
	summary: string; // 该章 AI 摘要文本
}

/** v0.1.4+ 卷摘要全量重建提示词——以本卷全部成员章的新鲜 AI 摘要为唯一输入按阅读序重建（取代旧「最新章节增量合并」滚动法：多轮有损压缩会丢失早期章节信息）。上下文组装时延迟触发 */
export function buildVolRebuildPrompt(volumeName: string, chapterLines: Array<VolRebuildChapterLine>): string {
	const blocks = chapterLines.map((c) => `--- ${c.label}${c.title ? ` ${c.title}` : ""} ---\n${c.summary}`).join("\n\n");
	return `${ptT("写作命令/卷摘要重建-要求清单", { name: volumeName, count: chapterLines.length })}

【各章摘要 · 阅读序】
${blocks}`;
}

// ---------- v0.2.x+ 大纲族共享条款（卷级大纲与平铺书级大纲同源，防多处措辞漂移） ----------

/** 逐章固定五项结构（vol-outline-generate 逐章 prompt 与 book-outline-generate 平铺分支共用同一事实源） */
/** 章大纲五项结构条款（卷大纲逐章与平铺书级大纲共用同一事实源；v0.4.14+ 文案入 TASK_PROMPTS「大纲生成/大纲-章五项结构」） */
function outlineChapterFiveItems(): string {
	return pt("大纲生成/大纲-章五项结构");
}

/** 节奏与反转落位条款（scope＝「全书」/「本卷」，两族同口径；v0.4.14+ 文案入 TASK_PROMPTS「大纲-节奏条款」，{{scope}}/{{scope_target}} 插值） */
function outlineRhythmClause(scope: "全书" | "本卷"): string {
	return ptT("大纲生成/大纲-节奏条款", { scope, scope_target: scope === "全书" ? "全书" : "卷级" });
}

/** 自然收束条款骨架（scope＋收束内容＋目标末单元序号＋单元单位「章」/「卷」；「不得留下新的悬念或续集钩子」两族共用；
 *  v0.4.14+ 文案入 TASK_PROMPTS「大纲-收束条款」，{{scope}}/{{n}}/{{close}}/{{unit}} 插值） */
function outlineClosingClause(scope: string, n: number, close: string, unit: "章" | "卷" = "章"): string {
	return ptT("大纲生成/大纲-收束条款", { scope, n, close, unit });
}

// ---------- v0.2.11+ 自动生成卷大纲 (/vol-outline-generate) ----------

export const VOL_OUTLINE_GEN_SYSTEM_PROMPT = `你是资深小说策划，擅长卷级情节设计。你的大纲将作为后续逐章写作的依据，必须具体可执行。
你产出的每份大纲都要满足四条硬标准：
1. 因果——每一章由上一章「因此/但是」推出，而非按时间顺序「然后」排列；禁止巧合推动剧情。
2. 升级——赌注与代价逐章抬升，张力有松有紧；最大反转落在本卷中段附近，高潮落在后三分之一。
3. 转变——卷末主角的目标、认知或关系必须较卷初发生实质变化，且变化由其在压力下的选择驱动，而非纯外部事件。
4. 新意——先想这个剧情最可预测的版本，再在 1–2 个关键处刻意打破它；所有反转须在前文埋过伏笔（回收），禁止机械降神。`;

/** v0.4.18+ 从装配好的上下文串里摘掉某个块（`【技能 · X】` 这类块头）：块内容到下一个行首块头或文末为止。
 *  用途＝对上下文做**关键词启发式**判定时排除自带这些词的样板块（如时间线层级信号不能被模板自己触发）。块头不存在＝原样返回 */
export function stripPromptBlock(text: string, header: string): string {
	if (!text || !header) return text || "";
	const start = text.indexOf(header);
	if (start < 0) return text;
	const rest = text.slice(start + header.length);
	const next = rest.search(/\n(?=【)/);
	return next < 0 ? text.slice(0, start) : text.slice(0, start) + rest.slice(next + 1);
}

/** v0.2.24+ 提示词文件装配改造：上下文块（书籍信息/世界观/策划规范/大纲/人物关系/卷列表等，含引用清单里的 【技能 · …】 块）改由调用方经 assemblePromptFiles 装配为组串传入 */
export interface VolOutlineGenInput {
	targetVolumeName: string; // 目标卷名（首句「为「X」生成」用）
	chapterCount: number; // 目标章数（恰好 N 章）
	strictCurrentOutlineOnly?: boolean; // v0.2.x+：强制本次拆分仅依赖当前卷大纲，不允许把全书大纲/前卷线索当成拆分依据（调用方据此决定 specs skip）
	hasPlanningGuide?: boolean; // v0.2.25+ 引用文档配置框：组串含【策划规范】块——驱动提示词【策划规范】措辞（无块改泛指、不悬空引用）
	contextDocs?: string; // 调用方装配的上下文块串（【书籍信息】→【世界观设定】→【策划规范】→【当前大纲来源】→【全书大纲】→【书籍/本卷人物关系】→【卷列表 · 阅读序】→【前一卷卷大纲 · 仅参考】；引用清单技能块（默认含【技能 · 张力工具箱】）按其位置注入）
}

/** v0.2.24+ 把调用方经 assemblePromptFiles 装配的上下文组串追加进 prompt 分段（trim 后非空才追加，前置换行对齐旧 contextParts 各块口径） */
function pushContextDocs(parts: string[], docs?: string): void {
	const cd = (docs ?? "").trim();
	if (cd) parts.push(`\n${cd}`);
}

/** v0.2.24+ 【书籍信息】块正文（供调用方作 text 条目混排进 specs，header 由调用方给出）：书名 + 可选题材/基调风格行 */
export function bookInfoText(title: string, genre?: string, writingStyle?: string): string {
	const info: string[] = [`书名：${title}`];
	const g = (genre ?? "").trim();
	const s = (writingStyle ?? "").trim();
	if (g) info.push(`题材：${g}`);
	if (s) info.push(`基调/风格：${s}`);
	return info.join("\n");
}

/** v0.2.24+ 【卷列表 · 阅读序】块正文（供调用方作 text 条目混排进 specs）：`N. 卷名（描述）` 行串；传 targetName 时目标卷行尾标 ` ← 目标卷` */
export function volumeListText(volumes: Array<{ name: string; description?: string }>, targetName?: string): string {
	return volumes.map((v, i) => {
		const desc = (v.description ?? "").trim();
		return `${i + 1}. ${v.name}${desc ? `（${desc}）` : ""}${v.name === targetName ? " ← 目标卷" : ""}`;
	}).join("\n");
}

/** v0.2.x+ 增量生成卷大纲 · 第 0 步：只生成【卷设计】段（≤8 行），不输出任何章标记；后续每章提示词会带上本段作为设计依据 */
export function buildVolOutlineDesignPrompt(input: VolOutlineGenInput): string {
	const n = input.chapterCount;
	const reqs: string[] = [
		pt("大纲生成/卷大纲-卷设计段"),
		// v0.2.25+ 引用文档配置框：【策划规范】措辞按块是否实际注入门控（用户可从阶段 1 清单移除策划指南），无块时改泛指、不悬空引用
		input.hasPlanningGuide ? pt("大纲生成/卷大纲-承接策划规范") : pt("大纲生成/卷大纲-承接全书规划"),
	];
	reqs.push(outlineClosingClause("本卷", n, "卷末须解决本卷核心冲突、完成主角转变、回收最大反转")); // v0.2.x+：按给定章节号自然收束——与平铺书级大纲收束条款同骨架
	reqs.push(pt("大纲生成/大纲-输出纪律"));
	const parts: string[] = [];
	// v0.4.3+ 前缀缓存友好排序（全族统一口径）：共享上下文整块在最前——设计步与紧随其后的第 1..N 章提示词
	// 都以同一份上下文开头，设计段攒下的 KV 前缀可被各章整段复用（旧实现指令在前，设计步与章节步之间零复用）
	pushContextDocs(parts, input.contextDocs);
	parts.push(`\n请根据上面的书籍设定，为「${input.targetVolumeName}」（共 ${n} 章）生成【卷设计】段。\n\n要求：\n${reqs.map((r, i) => `${i + 1}. ${r}`).join("\n")}`);
	return parts.join("\n");
}

/** v0.2.x+ 增量生成卷大纲 · 第 1..N 步：每次恰好生成一个 `## 第N章` 小节 */
export interface VolOutlineChapterInput extends VolOutlineGenInput {
	chapterNum: number; // 本次生成的章号（阿拉伯数字）
	volumeDesign?: string; // 第 0 步生成的【卷设计】段（完整模式）
	generatedSoFar?: string; // 本轮已生成的各段拼接文本（供因果衔接参考）
	supplementMode?: boolean; // 补全模式（从书级大纲生成卷）：无设计步、只补缺失章
}

/** v0.2.x+ 增量生成卷大纲 · 单章提示词：恰好输出一个章标记 + 固定五项结构；带共享书籍上下文 + 本轮【卷设计】与已生成章节，保证跨段因果链 */
export function buildVolOutlineChapterPrompt(input: VolOutlineChapterInput): string {
	const n = input.chapterCount;
	const num = input.chapterNum;
	const supplement = !!input.supplementMode;
	const isFirst = num === 1;
	const reqs: string[] = [
		`恰好输出一个章标记「## 第${num}章 <标题>」（N 为阿拉伯数字 ${num}，不要写成「第一章」这类中文序号），<标题> 是该章的简短标题`,
	];
	if (input.strictCurrentOutlineOnly) {
		reqs.push(pt("大纲生成/卷大纲-严格唯一依据"));
		reqs.push(pt("大纲生成/卷大纲-严格因果"));
	} else {
		reqs.push(outlineChapterFiveItems()); // v0.2.x+：与平铺书级大纲共用同一五项结构事实源（旧写法在非 strict 分支重复推入两遍，一并修正）
	}
	reqs.push(
		supplement
			? pt("大纲生成/卷大纲-补全节奏")
			: `${outlineRhythmClause("本卷")}${isFirst ? `；开篇章须接住前卷结尾状态（无前卷则接${input.hasPlanningGuide ? "【策划规范】的" : ""}全书开篇）` : ""}`, // v0.2.x+：节奏/反转落位与平铺书级大纲同口径（补全模式仍按逐章节奏协调措辞）
		supplement
			? pt("大纲生成/卷大纲-补全承接")
			: isFirst
				? ptT("大纲生成/卷大纲-开篇承接", { guide_prefix: input.hasPlanningGuide ? "【策划规范】的" : "" })
				: pt("大纲生成/卷大纲-因果承接"),
		pt("大纲生成/大纲-反套路条款"),
	);
	if (num === n) reqs.push(pt("大纲生成/卷大纲-末章收束")); // v0.2.x+：按给定章节号自然收束——末章即收束章
	reqs.push(pt("大纲生成/大纲-输出纪律"));
	const parts: string[] = [];
	// v0.4.3+ 前缀缓存友好排序（与 buildChapterPrompt v0.3.8+ 同口径）：共享上下文（书籍信息/世界观/策划规范/
	// 当前大纲来源等，跨章不变）压最前，本轮【卷设计】与已生成章节紧随其后，最后才是指令与要求清单——
	// 相邻章请求的公共前缀可覆盖「上下文＋卷设计＋已生成章节」整段，逐章必变的只剩末尾指令
	pushContextDocs(parts, input.contextDocs);
	const design = (input.volumeDesign ?? "").trim();
	if (design) parts.push(`\n【卷设计 · 本轮】\n${design}`);
	const soFar = (input.generatedSoFar ?? "").trim();
	if (soFar) parts.push(`\n【已生成章节 · 本轮】\n${soFar}`);
	parts.push(`\n${supplement ? "补全" : "生成"}「${input.targetVolumeName}」（共 ${n} 章）的第 ${num} 章章节小节。\n\n要求：\n${reqs.map((r, i) => `${i + 1}. ${r}`).join("\n")}`);
	return parts.join("\n");
}

// ---------- v0.4.3+ 章大纲扩展（/vol-outline-to-chapters 拆章后逐章扩写） ----------

/** v0.4.3+ 章大纲扩展系统提示词默认值（专属技能 `SKILLS/系统提示词/章大纲编写.md` 可整体覆盖，见 main.ts SYSTEM_PROMPT_SKILLS/promptSkill）。 */
export const CHAPTER_OUTLINE_EXPAND_SYSTEM_PROMPT = `你是资深小说策划编辑，擅长把卷大纲里的单章粗线条段落扩写成可直接指导正文写作的详细章节大纲。
你产出的每份章大纲都要满足六条硬标准：
1. 忠实——不改变原段落的事件主线、人物与结局走向；只补充过程细节（场景、动作意图、冲突阻力、转折方式），不得新增重大情节，不得引入与上下文矛盾的设定或人物。
2. 具体——每条情节要点都是能直接写成正文的场景：谁、在哪、想做什么、遇到什么阻碍、如何转折。
3. 因果——要点之间以「因此/但是」推进，不按时间顺序「然后」罗列；禁止巧合推动剧情。
4. 落地——结尾落到具体画面或悬念，写清本章结束时主角的处境、认知或关系变化；有章末钩子要求时落在钩子上。
5. 克制——只输出大纲正文（本章目标/情节要点/结尾三项），不写解释、不重复章标题、不写成正文片段。
6. 篇幅——严格执行用户消息给定的字数上限（章大纲长度＝该章正文目标字数的 1/4，由书级 word_range 推导）：超限即不合格；写不下时精简每条要点的描写细节，而不是加长篇幅，也不得因压缩而丢失情节要点。`;

/** v0.4.3+ 章大纲扩展输入：以卷大纲拆出的单章段落为输入，输出可直接指导写作的完整章大纲（长度＝该章正文目标字数的 1/4；v0.4.39+ 另给硬上限 capWords，超出由调用方自动压缩） */
export interface ChapterOutlineExpandInput {
	chapterNum: number;
	chapterTitle?: string; // 章标题（拆章标记带标题时）；空＝只按章号称呼
	outlineText: string; // 卷大纲中该章的原始段落（本次扩写唯一依据，已由调用方清洗）
	chapterWords: number; // 本章正文目标字数（word_range 中值）
	targetWords: number; // 目标大纲字数（＝chapterWords / 4）
	capWords: number; // v0.4.39+ 篇幅硬上限（字数）：扩写结果超过它即触发一次自动压缩（按 word_range 推导，目标×1.3）
	contextDocs?: string; // 调用方经 assemblePromptFiles 装配的上下文块串（书籍信息/世界观/策划规范/当前章原文段落/人物关系等）
	prevOutlines?: string; // 已扩写的相邻前章大纲（衔接参考，最多取最近 2 章）
	castAppendix?: boolean; // v0.4.3+：末尾追加人物/关系 JSON 附录要求（大纲阶段按出现范围分层写《人物.md》《人物关系.md》）
	knownNames?: string[]; // v0.4.3+：已知规范人名（盘上三层 + 本轮已抽取），附录要求里约束跨章同名
}

/** v0.4.3+ 章大纲扩展 prompt：忠实原段落＋场景级要点＋因果推进＋目标篇幅（章正文目标字数的 1/4）；v0.4.39+ 篇幅改为硬约束（上限数字入提示词＋末尾重申） */
export function buildChapterOutlineExpandPrompt(input: ChapterOutlineExpandInput): string {
	const num = input.chapterNum;
	const title = (input.chapterTitle ?? "").trim();
	const name = title ? `第${num}章《${title}》` : `第${num}章`;
	const reqs: string[] = [
		pt("大纲生成/章大纲扩展-忠实原文"),
		pt("大纲生成/章大纲扩展-固定三项结构"),
		pt("大纲生成/章大纲扩展-因果推进"),
		ptT("大纲生成/章大纲扩展-篇幅", { target_words: input.targetWords, chapter_words: input.chapterWords, cap_words: input.capWords }),
		pt("大纲生成/章大纲扩展-衔接标记"),
		pt("大纲生成/章大纲扩展-输出纪律"),
	];
	const parts: string[] = [];
	// v0.4.3+ 前缀缓存友好排序（与 buildChapterPrompt v0.3.8+ 同口径）：共享上下文整块提到最前、
	// 「请把第N章段落扩写成…＋要求清单」压后——相邻章的扩展请求可复用上下文稳定段（此前指令在最前，
	// 章号/标题/字数一变前缀即分叉，服务端几乎复用不到任何上下文）；逐章必变的前章大纲与附录要求继续压尾。
	pushContextDocs(parts, input.contextDocs);
	const outline = (input.outlineText ?? "").trim();
	// 兜底：上下文若因阶段引用清单配置（用户改过阶段 3 清单）缺少【当前大纲来源】块，本段原文必须仍然送达模型
	if (outline && !(input.contextDocs ?? "").includes(outline)) parts.push(`\n【本章原始段落 · 待扩写】\n${outline}`);
	parts.push(`\n请把上面这段卷大纲里${name}的段落，扩写成可直接指导正文写作的完整《章节大纲》。\n\n要求：\n${reqs.map((r, i) => `${i + 1}. ${r}`).join("\n")}`);
	const prev = (input.prevOutlines ?? "").trim();
	if (prev) parts.push(`\n【前文已定稿的相邻章大纲（衔接参考，不要重复其中内容）】\n${prev}`);
	if (input.castAppendix) parts.push(`\n${outlineCastAppendixInstruction(input.knownNames ?? [])}`);
	// v0.4.39+ 篇幅硬约束末尾重申（局部模型对中段指令跟随弱：上限数字放在全文最末、扩写/附录要求之后）
	parts.push(`\n【篇幅硬约束·最后重申】《章节大纲》正文（不含人物附录 JSON）不得超过 ${String(input.capWords)} 字，建议 ${String(input.targetWords)} 字左右（＝本章正文目标 ${String(input.chapterWords)} 字的 1/4，由书级 word_range 推导）。超出上限＝不合格：请精简每条要点的描写细节，而不是加长；也不得因压缩而丢失情节要点。`);
	return parts.join("\n");
}

// ---------- v0.2.x+ 生成书籍大纲 (/book-outline-generate) ----------

export const BOOK_OUTLINE_GEN_SYSTEM_PROMPT = `你是资深小说策划，擅长全书结构设计。你产出的书级大纲是整部作品的主蓝图，必须具体可执行。
你产出的每份大纲都要满足四条硬标准：
1. 因果——每一卷/每一章由前文「因此/但是」推出，而非按时间顺序「然后」排列；禁止巧合推动剧情。
2. 升级——赌注与代价在全书范围内逐步抬升，张力有松有紧；最大反转落在全书中段附近，高潮落在后三分之一。
3. 转变——全书结束时主角的目标、认知或关系必须较开篇发生实质变化，且变化由其在压力下的选择驱动，而非纯外部事件。
4. 新意——先想这个故事最可预测的版本，再在 1–2 个关键处刻意打破它；所有反转须在前文埋过伏笔（回收），禁止机械降神。`;

/** v0.2.24+ 提示词文件装配改造：上下文块改由调用方经 assemblePromptFiles 装配为组串传入；gen/extend prompt 的条件要求行改由旗标驱动（调用方装配时对应块非空即置 true） */
export interface BookOutlineGenInput {
	flatMode: boolean; // 平铺（无卷）模式 → 逐章规划（## 第N章 标记）；有卷模式 → 卷声明格式
	chapterCount: number; // 目标章数（平铺=恰好 N 章；有卷模式不用——卷级规划不含章号，调用方传 0）
	volumeCount?: number; // v0.2.x+ 有卷模式：弹窗输入的本书计划卷数（恰好 N 卷、每卷一个小节做卷级规划）；undefined＝未指定
	hasVolumes?: boolean; // 组串含【卷列表 · 阅读序】块（仅有卷模式注入）——驱动「分卷须与现有卷对齐」要求行（仍含 !flatMode 判定）
	hasPlanningGuide?: boolean; // 组串含【策划规范】块——驱动策划约束要求行
	hasBookRelationships?: boolean; // 组串含【书籍人物关系】块——驱动人物关系要求行
	hasVolRelationships?: boolean; // 组串含【本卷人物关系】块——驱动卷内关系基线要求行
	contextDocs?: string; // 调用方装配的上下文块串（【书籍信息】→【世界观设定】（＋清单技能块）→【策划规范】→【书籍人物关系】→【本卷人物关系】→【卷列表 · 阅读序】）
}

/** v0.2.x+「生成书籍大纲」prompt：依据全局设定（世界观＋策划指南）生成书级《大纲.md》。两种输出形态：
 * - 平铺（无卷）模式：先写【全书设计】块，再逐章规划恰好 N 章、每章以 `## 第N章 <标题>` 标记（阿拉伯数字 1..N，与「从卷大纲生成章节」同一解析器兼容），其后按固定结构写各章大纲；
 * - 有卷模式：写全书主线 + 按卷小节（每卷「## 第X卷·卷名」标题，小节内首行 `- 第X卷·卷名：一句话定位` 声明行，可被「从书级大纲生成卷」解析；其后是该卷的卷级规划——按卷划分事件与情节，不含章号区间）+ 结局，不写逐章标记。 */
export function buildBookOutlineGenPrompt(input: BookOutlineGenInput): string {
	const n = input.chapterCount;
	const v = input.volumeCount ?? 0; // 有卷模式：弹窗输入的卷数（0＝未指定，回落为「按需分卷」）
	const reqs: string[] = [];
	if (input.flatMode) {
		reqs.push(pt("大纲生成/书大纲-平铺禁卷")); // v0.2.x+：显式禁卷——防注入的策划规范含卷结构时模型跟随输出卷划分
		reqs.push(`恰好输出 ${n} 个章标记，每行一个、形如「## 第N章 <标题>」，N 为阿拉伯数字从 1 连续递增到 ${n}（如「## 第1章」，不要写成「第一章」）；<标题> 是该章的简短标题`);
		reqs.push(pt("大纲生成/书大纲-全书设计段"));
		reqs.push(outlineChapterFiveItems()); // v0.2.x+：与卷级大纲共用同一五项结构事实源
		reqs.push(outlineRhythmClause("全书"));
		reqs.push(`${outlineClosingClause("全书", n, `主线必须在第 ${String(n)} 章内全部闭合（主角最终状态、最大反转回收）`)}；大纲内容不得延伸到第 ${String(n)} 章之后`); // v0.2.x+：按给定章节号自然收束——让故事在目标章数处结束
	} else {
		reqs.push(ptT("大纲生成/书大纲-分卷模式", { volume_req: v > 0 ? `恰好 ${v} 卷（第 1 卷到第 ${v} 卷），不得多也不得少` : "按需分卷（通常 1–5 卷）" }));
		reqs.push(ptT("大纲生成/书大纲-卷小节标题", { v_suffix: v > 0 ? `到 ${v}` : "" }));
		reqs.push(pt("大纲生成/书大纲-卷声明行"));
		reqs.push(pt("大纲生成/书大纲-卷级规划结构"));
		reqs.push(pt("大纲生成/书大纲-卷声明行限制"));
		reqs.push(pt("大纲生成/书大纲-结构顺序"));
		reqs.push(pt("大纲生成/书大纲-卷模式节奏"));
		reqs.push(v > 0
			? `${outlineClosingClause("全书", v, "末卷须完成主线闭合（主角最终状态、最大反转回收）", "卷")}；大纲内容不得延伸到第 ${String(v)} 卷之后` // v0.2.x+：有卷模式按卷收束——故事在最后一卷结尾
			: pt("大纲生成/书大纲-末卷收束"));
	}
	reqs.push(pt("大纲生成/大纲-反套路条款"));
	if (!input.flatMode && input.hasVolumes) {
		reqs.push(pt("大纲生成/书大纲-现有卷对齐"));
	}
	if (input.hasPlanningGuide) reqs.push(ptT("大纲生成/书大纲-策划规范约束", { flat_suffix: input.flatMode ? "；若其中含卷划分/卷引用，忽略其卷结构、仅按章号规划" : "" }));
	if (input.hasBookRelationships) reqs.push(pt("大纲生成/书大纲-人物关系约束"));
	if (input.hasVolRelationships) reqs.push(pt("大纲生成/书大纲-本卷关系基线"));
	reqs.push(pt("大纲生成/大纲-世界观红线"));
	reqs.push(pt("大纲生成/大纲-输出纪律"));

	const parts: string[] = [];
	// v0.4.3+ 前缀缓存友好排序（全族统一口径）：上下文在前、指令压后——首轮与后续各轮续写/各段章节提示词
	// 都以同一份上下文开头，公共前缀可覆盖整段书籍设定（旧实现首行带章数/卷数，逐轮分叉）
	pushContextDocs(parts, input.contextDocs);
	parts.push(`\n${input.flatMode ? `请根据上面的书籍设定，生成一份恰好 ${n} 章的书级大纲。` : `请根据上面的书籍设定，为本书生成一份书级大纲：按卷划分事件与情节${v > 0 ? `，恰好 ${v} 卷` : ""}。`}\n\n要求：\n${reqs.map((r, i) => `${i + 1}. ${r}`).join("\n")}`);
	return parts.join("\n");
}

/** v0.2.x+ 平铺书级大纲分段续写输入：单次输出被 max_tokens 截断时，从 fromChapter 继续到 toChapter */
export interface BookOutlineContinueInput extends BookOutlineGenInput {
	fromChapter: number; // 本次续写的起始章号（含）
	toChapter: number; // 本次续写的结束章号（含）
	bookDesign?: string; // 首轮生成在首个章标记之前的【全书设计】段（后续分块必须遵循）
	previousChapters?: string; // 已生成章节的末尾节选（衔接参考，避免断层/重复）
}

/** v0.2.x+ 平铺书级大纲分段续写 prompt：复用生成书籍大纲的完整上下文，但只要求输出指定章号区间的章小节（不重复前文、不再输出【全书设计】）。
 * 用于目标章数很大（单次输出超出 max_tokens）时由主流程自动续写，直到覆盖 1..N 或无法继续。 */
export function buildBookOutlineContinuePrompt(input: BookOutlineContinueInput): string {
	const from = input.fromChapter;
	const to = input.toChapter;
	const total = input.chapterCount;
	const reqs: string[] = [
		`本次只续写第 ${String(from)} 章至第 ${String(to)} 章（全书共 ${String(total)} 章）：不要重复第 1–${String(Math.max(0, from - 1))} 章，不要输出【全书设计】、前言、解释或代码块包裹`,
		"章号连续：每章一个「## 第N章 <标题>」标记（N 用阿拉伯数字），从起始章号递增到结束章号",
		pt("大纲生成/书大纲续写-五项结构"),
		pt("大纲生成/书大纲续写-承接已生成"),
		pt("大纲生成/书大纲续写-节奏与输出"),
	];
	if (to === total) reqs.push(`这是全书最后一段：故事须在恰好第 ${String(total)} 章自然收束结尾——末章须完成主线闭合（主角最终状态、最大反转回收），不得留下新的悬念或续集钩子`); // v0.2.x+：按给定章节号自然收束
	const parts: string[] = [];
	// v0.4.3+ 前缀缓存友好排序：上下文 → 【全书设计】→ 【已生成章节·末尾衔接】(逐轮变化) → 指令压尾。
	// 该 prompt 在同一本书里按 10 章一段反复调用，此前首行就带 from/to 章号，导致每轮前缀在第 10 个字符前后即分叉、
	// 上下文完全复用不到；现在每轮的公共前缀＝整段上下文＋全书设计
	pushContextDocs(parts, input.contextDocs);
	const design = (input.bookDesign ?? "").trim();
	if (design) parts.push(`\n【全书设计 · 沿用（必须遵循）】\n${design}`);
	const prev = (input.previousChapters ?? "").trim();
	if (prev) parts.push(`\n【已生成章节 · 末尾衔接参考】\n${prev}`);
	parts.push(`\n请继续为本书生成书级大纲的指定章节区间。\n\n要求：\n${reqs.map((r, i) => `${i + 1}. ${r}`).join("\n")}`);
	return parts.join("\n");
}

/** v0.2.x+ 有卷模式书级大纲「继续生成」输入：已有大纲已规划到第 fromVolume-1 卷，本次只追加 fromVolume..toVolume 的新卷小节 + 更新结局 */
export interface BookOutlineExtendInput extends BookOutlineGenInput {
	fromVolume: number; // 新增卷的起始卷号（含）= 已有大纲最大卷号 + 1
	toVolume: number; // 新增卷的结束卷号（含）= 弹窗输入的目标总卷数
}

/** v0.2.x+ 有卷模式书级大纲续写 prompt：不重出主线/旧卷小节/逐章标记，只输出第 from..to 卷的新卷小节（标题＋声明行＋卷级规划）+ 一段更新的【结局】；
 * 上下文与生成书籍大纲同口径（调用方装配同一组 contextDocs）——既有卷号与剧情由世界观＋策划指南等既定事实保证接续（不注入整份现有书级大纲）。 */
export function buildBookOutlineExtendPrompt(input: BookOutlineExtendInput): string {
	const from = input.fromVolume;
	const to = input.toVolume;
	const reqs: string[] = [
		`本次只输出新增的卷小节：第 ${String(from)} 卷至第 ${String(to)} 卷（恰好 ${String(to - from + 1)} 卷），卷号 X 从现有大纲最后一卷的卷号继续递增（阿拉伯数字）`,
		`每卷一个小节，小节标题形如「## 第X卷·卷名」；小节第一行是卷声明 bullet「- 第X卷·卷名：一句话定位」（卷序号与卷名与本小节标题一致，不带章号区间）`,
		pt("大纲生成/书大纲续卷-卷级规划结构"),
		pt("大纲生成/书大纲续卷-禁章号"),
		pt("大纲生成/书大纲续卷-不重复现有"),
		pt("大纲生成/书大纲续卷-结局更新"),
		outlineClosingClause("全书", to, "末卷须完成主线闭合（主角最终状态、最大反转回收）", "卷"),
		ptT("大纲生成/书大纲续卷-一致性约束", { guide_suffix: input.hasPlanningGuide ? "和策划指南" : "" }), // v0.2.25+ 引用文档配置框：策划指南块未注入时不悬空提及
		pt("大纲生成/大纲-反套路条款"),
		pt("大纲生成/大纲-输出纪律"),
	];
	const parts: string[] = [];
	// v0.4.3+ 前缀缓存友好排序：上下文在前、指令压后（与书级大纲生成/续写同口径，便于「继续生成」复用首次生成的上下文前缀）
	pushContextDocs(parts, input.contextDocs);
	parts.push(`\n请基于本书现有大纲进度继续生成：只追加第 ${String(from)} 卷至第 ${String(to)} 卷的新卷小节与更新后的结局。\n\n要求：\n${reqs.map((r, i) => `${i + 1}. ${r}`).join("\n")}`);
	return parts.join("\n");
}

// ---------- v0.2.13+ 策划指南 (/planning-guide；书级《策划指南.md》，大纲类命令的既定规划约束) ----------

/** v0.2.24+ 提示词文件装配改造：上下文块（书籍信息/世界观/全书大纲/卷列表＋清单技能块）改由调用方经 assemblePromptFiles 装配为组串传入；
 * 「仅世界观生成」（/planning-guide-worldview）无全书大纲/卷列表条目即对应块缺失 */
export interface PlanningGuideInput {
	bookTitle: string; // 书名（首句「为「X」生成」用）
	contextDocs?: string; // 调用方装配的上下文块串（【书籍信息】→【世界观设定】（＋清单技能块）→【全书大纲】→【卷列表 · 阅读序】）
	volumeCount?: number; // v0.2.25+ 分卷规划：本书计划卷数（弹窗输入，预填现有卷数）；>0 时生成要求恰好 N 卷按卷组织，undefined/0＝未指定（配合 volumeMode 走「按需分卷」软要求）
	volumeMode?: boolean; // v0.4.x+ 分卷模式（use_volumes≠false）：未给卷数（取消弹窗）时也附「按需分卷」按卷组织要求——分卷模式恒带分卷信息
	noVolumes?: boolean; // v0.4.x+ 无卷模式（《故事状态.md》use_volumes=false）：按卷要求缺失时附带禁卷强提示，与 volumeCount>0 互斥
}

/** v0.2.x+ 策划指南固定十节骨架（编号＋节名，顺序即文档结构）：首轮 prompt 的节清单、截断检测（planningGuideMissingSections）、
 * 续写 prompt 的缺失节列表共用同一事实源，避免三处文案漂移。
 * v0.4.14+：骨架（编号/节名）留代码＝截断检测按节名匹配、不可盘上改；各节**写作要求文案**外置 TASK_PROMPTS
 * 「策划指南/策划指南-节-<编号>、<节名>」（见 planningGuideSectionReq），内置默认就在 TASK_PROMPTS，不在此重复 */
export const PLANNING_GUIDE_SECTIONS: Array<{ no: string; title: string }> = [
	{ no: "一", title: "全书主线" },
	{ no: "二", title: "大事件序列" },
	{ no: "三", title: "升级路径" },
	{ no: "四", title: "主角转变弧" },
	{ no: "五", title: "反转与伏笔总规划" },
	{ no: "六", title: "新意点与反套路条款" },
	{ no: "七", title: "节奏与张力曲线" },
	{ no: "八", title: "人物行动逻辑" },
	{ no: "九", title: "信息与知识状态规则" },
	{ no: "十", title: "世界观红线" },
];

/** v0.4.14+ 各节写作要求取用：盘上 SKILLS/系统提示词/策划指南/《策划指南-节-<编号>、<节名>.md》可编辑（原文直读），
 *  缺失/为空回落 TASK_PROMPTS 内置默认——首轮节清单与续写「各节写作要求」共用，杜绝两处漂移 */
function planningGuideSectionReq(no: string, title: string): string {
	return pt(`策划指南/策划指南-节-${no}、${title}`);
}

/** v0.2.x+ 策划指南截断检测：扫描文本中的标题行（`#`~`######`），凡某节的标题关键词未出现在任何标题行即视为缺失；
 * 返回缺失节（按文档顺序）如 ["七、节奏与张力曲线"]。只认标题行——正文里提到节名不算该节已生成 */
export function planningGuideMissingSections(text: string): string[] {
	const headings = (text || "").split("\n").filter((l) => /^#{1,6}/.test(l));
	return PLANNING_GUIDE_SECTIONS.filter((s) => !headings.some((h) => h.includes(s.title))).map((s) => `${s.no}、${s.title}`);
}

/** v0.2.25+ 分卷规划要求（首轮与续写 prompt 共用同一事实源）：弹窗输入的卷数 >0 时要求《策划指南》恰好 N 卷按卷组织；
 *  v0.4.x+ 分卷模式（volumeMode）但未给卷数（取消弹窗）时改附「按需分卷」软要求——分卷模式下《策划指南》恒带分卷信息，不再出现整份无卷结构；
 *  平铺（无卷）模式返回空串（禁卷强提示走 planningGuideNoVolReq） */
function planningGuideVolumeReq(input: PlanningGuideInput): string {
	const n = input.volumeCount ?? 0;
	if (Number.isSafeInteger(n) && n >= 1) return ptT("策划指南/策划指南-按卷要求", { n });
	if (input.noVolumes || !input.volumeMode) return "";
	return pt("策划指南/策划指南-按需分卷要求");
}

/** v0.4.x+ 无卷模式禁卷强提示（首轮与续写 prompt 共用）：故事状态 use_volumes=false 时此前只是「不加按卷要求」，
 *  模型仍按网文惯例自发输出「第X卷/分卷规划」（用户实测无卷模式自动化生成策划结果混入分卷信息）——
 *  与按卷组织要求互斥（volumeCount>0 时不生效） */
function planningGuideNoVolReq(input: PlanningGuideInput): string {
	if (planningGuideVolumeReq(input)) return "";
	if (!input.noVolumes) return "";
	return pt("策划指南/策划指南-禁卷要求");
}

/** v0.2.x+「策划指南」prompt：依据世界观设定生成书级《策划指南.md》——仅输出大事件简略内容，不处理章节问题。
 * 是后续书级/卷级大纲生成的既定规划约束。重新生成与首次生成同一口径：不注入现有《策划指南》，只依据既定事实重新生成。 */
export function buildPlanningGuidePrompt(input: PlanningGuideInput): string {
	const sectionsBlock = PLANNING_GUIDE_SECTIONS.map((s, i) => `## ${s.no}、${s.title}\n${planningGuideSectionReq(s.no, s.title)}${i < PLANNING_GUIDE_SECTIONS.length - 1 ? "\n\n" : ""}`).join("");
	// v0.3.3+：上下文含【时间线】块（阶段 0 清单含 timeline，书级《时间线.md》无有效条目时已先生成落盘）时，大事件以该时间轴为基础展开、不得冲突
	const hasTimeline = (input.contextDocs || "").includes("【时间线】");
	const reqs: string[] = [
		ptT("策划指南/策划指南-首轮指令", { timeline_ref: hasTimeline ? "与【时间线】" : "", timeline_req: hasTimeline ? "「二、大事件序列」须以【时间线】的时间点与事件为基础展开、不得与其冲突，" : "", sections: sectionsBlock }),
	];
	const volReq = planningGuideVolumeReq(input); // v0.2.25+：有卷时按卷组织（十节结构不变，节内按卷分 H3）
	if (volReq) reqs.push(volReq);
	else { const noVol = planningGuideNoVolReq(input); if (noVol) reqs.push(noVol); } // v0.4.x+：无卷模式附禁卷强提示

	reqs.push(pt("策划指南/策划指南-输出纪律"));

	const parts: string[] = [];
	// v0.4.3+ 前缀缓存友好排序：上下文在前、指令压后——与《策划指南》续写轮次共用同一段书籍设定前缀
	pushContextDocs(parts, input.contextDocs);
	parts.push(`\n请根据上面的书籍设定，为「${input.bookTitle}」生成一份《策划指南》。\n\n它是后续书级/卷级大纲生成的既定规划约束，大纲生成时必须遵循、不得违背。\n\n要求：\n${reqs.map((r, i) => `${i + 1}. ${r}`).join("\n")}`);
	return parts.join("\n");
}

/** v0.2.x+ 策划指南自动续写 prompt：单次输出被 max_tokens 截断时从现有文本的截断处继续（不重复已生成内容）；
 * missing 为空＝十节标题均已出现（可能只是末节尾部被切），此时只补剩余部分、若实际已完整则模型精确回复「已完成」供主流程停轮 */
export function buildPlanningGuideContinuePrompt(input: PlanningGuideInput, existing: string, missing: string[]): string {
	const reqs: string[] = [
		pt("策划指南/策划指南续写-不重复已生成"),
		pt("策划指南/策划指南续写-补完当前节"),
	];
	const volReq = planningGuideVolumeReq(input); // v0.2.25+：与首轮 prompt 同口径的按卷组织要求
	if (volReq) reqs.push(volReq);
	else { const noVol = planningGuideNoVolReq(input); if (noVol) reqs.push(noVol); } // v0.4.x+：与首轮同口径——无卷模式续写同样附禁卷强提示，防续写段混入分卷信息
	if (missing.length) {
		reqs.push(`尚缺以下节，须按序补全：${missing.join("、")}`);
	} else {
		reqs.push(pt("策划指南/策划指南续写-十节均已出现"));
	}
	const detailSections = missing.length ? PLANNING_GUIDE_SECTIONS.filter((s) => missing.includes(`${s.no}、${s.title}`)) : PLANNING_GUIDE_SECTIONS;
	reqs.push(`各节写作要求（只针对尚缺/未写完的节）：\n${detailSections.map((s) => `## ${s.no}、${s.title}\n${planningGuideSectionReq(s.no, s.title)}`).join("\n\n")}`);
	reqs.push(pt("策划指南/策划指南续写-输出纪律"));
	const parts: string[] = [];
	// v0.4.3+ 前缀缓存友好排序：上下文 → 【已生成部分】(逐轮增长) → 指令压尾。续写最多 10 轮，
	// 此前首行即指令、上下文居中，每轮前缀都从第 1 个字符分叉；现在每轮公共前缀＝整段上下文
	pushContextDocs(parts, input.contextDocs);
	parts.push(`\n【已生成部分 · 从截断处继续，勿重复】\n${(existing || "").trim()}`);
	parts.push(`\n《策划指南》上一次生成因长度限制被截断。请基于上面的书籍设定与【已生成部分】，从截断处继续把《策划指南》写完整。\n\n它是后续书级/卷级大纲生成的既定规划约束，大纲生成时必须遵循、不得违背。\n\n要求：\n${reqs.map((r, i) => `${i + 1}. ${r}`).join("\n")}`);
	return parts.join("\n");
}

// ---------- v0.3.3+ 时间线生成（阶段 0 前置：书级《案头资料/时间线.md》无有效条目时先用阶段 0 提示词生成、落盘后再继续生成策划指南；旧《大事件列表.md》及其生成链路已退场） ----------

export const TIMELINE_GEN_SYSTEM_PROMPT = "你是资深小说策划兼时间线管理者，擅长把世界观与主线拆解为按时间点与因果顺序排列、赌注逐步抬升的全书事件时间轴；输出的每个事件都严格写成「时间点 事件名」标题块＋「- 人物：」「- 详情：」「- 影响：」「- 关联：」字段行的事件格式（唯一正文内容字段＝详情，不再写「- 事件：」）。";

/** v0.4.18+ 技能要求拆分（requireHierarchy）时，把装配文本里【技能 · 时间线模板】的「层级」条款换成硬性口径（TIMELINE_HIERARCHY_BULLET_HARD）。
 *  为什么必须换：模板那句「需要分级时用 ###」与内联要求「本次必须分级」在同一次请求里对冲，本地小模型按宽松的那条走＝全平铺→被层级闸门打回重生成。
 *  技能文件两代措辞（V1「只在确有分级必要时」／V2「需要分级时用」）都识别＝存量文件还没换代时本次请求也生效；已是硬性口径则原样返回（幂等）。
 *  **只在调用方装配阶段调用**（main.ts buildTimelineInput）＝前缀缓存钉点（contextDocs.length）与实际请求文本同源 */
export function hardTimelineHierarchyText(contextDocs: string | undefined): string {
	if (!contextDocs) return "";
	let out = contextDocs;
	for (const legacy of [TIMELINE_HIERARCHY_BULLET_V1, TIMELINE_HIERARCHY_BULLET_V2]) {
		if (out.includes(legacy) && !out.includes(TIMELINE_HIERARCHY_BULLET_HARD)) out = out.replace(legacy, TIMELINE_HIERARCHY_BULLET_HARD);
	}
	return out;
}

/** v0.4.18+ 「技能要求拆分」启发式信号（main.ts buildTimelineInput 用）：除【技能 · 时间线模板】块以外的上下文出现拆分/大小事件/包含关系/小事件措辞＝用户规则要求大事件细分子事件。
 *  **判定时必须先剥掉模板块**：模板自己就写着「### ＝小事件／需要分级时用 ###」＝不剥就恒真、任何书生成时间线都被强制要求分级（v0.4.18 实测教训） */
export function timelineHierarchyRuleSignal(contextDocs: string): boolean {
	return /拆分|大小事件|包含关系|小事件/.test(stripPromptBlock(contextDocs, `【技能 · ${TIMELINE_TEMPLATE_SKILL_LABEL}】`));
}

export interface TimelineGenInput {
	bookTitle: string;
	contextDocs: string; // 调用方装配的上下文块串（v0.4.13+ 按阶段 0「世界观生成」引用文档清单装配：book_info/worldview 内置 key＋skill:/file: 条目按清单顺序；【技能 · 时间线模板】缺省末尾兜底——事件块格式/字段口径/示例唯一载体）
	requireHierarchy?: boolean; // 调用方按上下文技能文本判定的「技能要求大事件拆分为小事件」信号（启发式）：真＝内联层级项写成硬性拆分＋装配侧 hardTimelineHierarchyText 换掉模板对冲措辞＋main.ts 无子事件输出带纠错注记重生成一次
}

export function buildTimelineGenPrompt(input: TimelineGenInput): string {
	// v0.4.18+：requireHierarchy 时模板「层级」条款的硬性替换**由调用方在装配阶段做好**（main.ts buildTimelineInput → hardTimelineHierarchyText），
	// 这里只消费成品 contextDocs＝前缀缓存钉点（main.ts cachePin 用 contextDocs.length 定位）与实际请求文本必须同源，不能在本函数内改长度
	const hasTpl = (input.contextDocs || "").includes(`【技能 · ${TIMELINE_TEMPLATE_SKILL_LABEL}】`); // v0.4.13+ 模板块在场才引用（技能文件被删时不出现悬空指涉，内联简版硬口径兜底格式）；v0.4.14+ 块头＝基名（文件住 系统提示词/ 子目录）
	const instruction = `请根据上面的书籍设定，为「${input.bookTitle}」生成一份《时间线》（全书事件时间轴）。\n\n它是全书主线事件按时间点排出的时间轴，后续《策划指南》与书级/卷级大纲都将以此为基础展开；时间线面板会以它做可视化与编辑（增删改节点、标记完成、沿关联跳转）。\n\n${hasTpl ? "上面各【技能 · 】块（除【技能 · 时间线模板】的格式示例外）" : "上面各【技能 · 】块"}＝对本次时间线内容与结构的硬性约束，必须逐条落实；与下面的编号要求冲突时以技能要求为准——编号项只管文档形态，不覆盖技能规定的数量、层级与结构规则。\n\n格式是硬性要求，必须严格照下面规定输出，违反任何一条都算失败输出：\n1. 首行为 H1 标题「# 时间线」，其下按时间点先后顺序列出全书主要事件${hasTpl ? "（事件数量与须覆盖的节点见上面【技能 · 时间线模板】的「内容硬要求」）" : "（缺省 30–40 个大事件，须覆盖开篇激励事件、关键转折、中段最大反转、最终高潮、结局落点）"}\n2. 每个事件写成一个标题块${hasTpl ? "，严格照上面【技能 · 时间线模板】的文档骨架、字段口径与完整示例输出" : ""}：标题行＝「## 时间点 事件名」（时间点必填：纯数字纪年如 120、或 年-月 120-03、或 年-月-日 120-06-15；纪年基准自选一个并在整份文档内保持一致，前史与背景事件用更早年份如 -129-06；事件名 4–12 个字，禁止在同行用「——」或冒号内联简述）；其下字段行＝「- 人物：」「- 详情：」「- 影响：」「- 关联：」，取值写在同行，人物/详情/影响 三行对每条事件都必备；「- 详情：」是唯一正文内容字段，写清事件的原因、经过与关键细节，不要写「- 事件：」或「- 描述：」（旧字段内容已合并进详情）；「- 关联：」列出与该事件有因果承接的其他事件的事件名（须是本文档内出现过的标题名，顿号分隔，确实没有关联才可整行省略）；禁止写「- 完成：」行——那是面板勾选完成后才出现的标记；层级（## 大事件／### 小事件／#### 旁支事件）照模板同一标题行＋字段行格式\n3. 禁止的输出形态（每一条都不允许出现）：「1.」「2.」「3.」这类编号清单行；标题行之外的裸事件行；「- 完成：」行；字段名写成「- 人物 :」或取值另起一行的字段；标题行只有时间点没有事件名、或只有事件名没有时间点；把简述写进标题行；前言说明；代码块包裹\n4. 层级用标题深度表达：## ＝大事件；其下 ### ＝小事件（大事件的阶段性构成）；再下 #### ＝旁支事件（支线/配角反应/暗线）。${input.requireHierarchy ? "本次必须分级：每个 ## 大事件下面都要有 ### 小事件——技能规定了几条就拆几条（如技能写「3–4 件小事件」就拆 3–4 条），技能没规定条数就拆 2–4 条；小事件时间点落在父事件时间范围内；整份文档只有大事件、没有任何 ### 子事件＝失败输出" : "缺省只在确有分级必要时才用 ###／####、不为凑层级而拆；但技能要求明确规定大事件必须拆分为小事件/旁支事件时，这就是明确的分级需要，必须照做拆分"}；各级一律用第 2 条的「时间点＋事件名」标题行＋字段行格式，且各级标题行都必须写在文档正文里（「#」后紧跟空格，不要把事件块写进 \`\`\` 代码块——代码块里的标题不算时间线节点）\n5. 只输出《时间线》正文本身（从「# 时间线」开始），不要输出任何别的内容`;
	const parts: string[] = [];
	// v0.4.3+ 前缀缓存友好排序：上下文在前、格式硬要求压后（口径统一，便于后续同书请求复用书籍设定前缀）
	pushContextDocs(parts, input.contextDocs);
	parts.push(`\n${instruction}`);
	return parts.join("\n");
}

// ---------- v0.3.0+ 世界观生成（auto-book 流水线首阶段：新命令「生成世界观」→ 书级《案头资料/世界观.md》） ----------


export interface WorldviewGenInput {
	bookTitle: string;
	premise: string; // 一句话设定（核心输入：state.one_line，弹窗可改）
	contextDocs?: string; // 调用方装配的上下文块串（【书籍信息】＋清单技能块（默认【技能 · 张力工具箱】【技能 · 世界观生成框架】），经引用文档配置框过滤）
}

/** 世界观生成 prompt：以一句话设定为种子生成书级《世界观.md》——固定 H2 小节、首行 H1；
 * 输出为自由格式文档（readWorldDoc.fullText 原样注入后续提示词），小节只是推荐骨架、允许按题材增删 */
export function buildWorldviewGenPrompt(input: WorldviewGenInput): string {
	const reqs: string[] = [
		ptT("世界观生成/世界观-种子扩写", { premise: input.premise }),
		pt("世界观生成/世界观-小节骨架"),
		pt("世界观生成/世界观-硬规则要求"),
		pt("世界观生成/世界观-内容边界"),
		pt("世界观生成/世界观-输出纪律"),
	];
	const parts: string[] = [];
	// v0.4.3+ 前缀缓存友好排序：上下文在前（书籍信息＋清单技能块）、「以一句话设定为种子」等指令压后
	pushContextDocs(parts, input.contextDocs);
	parts.push(`\n请根据上面的一句话设定与书籍信息，为「${input.bookTitle}」生成一份《世界观》。\n\n它是后续《时间线》《策划指南》、书级/卷级大纲与全部章节写作的既定事实约束，必须自洽、具体、无内部矛盾。\n\n要求：\n${reqs.map((r, i) => `${i + 1}. ${r}`).join("\n")}`);
	return parts.join("\n");
}

// ---------- v0.2.21+ 写作命令「正文＋摘要」同响应输出协议（正文与 <SUMMARY> 块一并产出，插件确定性解析后分别落盘）----------

/** 写作提示词末尾的摘要协议段：scope=摘要覆盖范围描述（如「本章正文」「新续写部分」）。四条标准与延迟生成的 buildChapterSummaryPrompt 保持一致 */
function summaryTailInstruction(scope: string): string {
	return "\n\n" + ptT("写作命令/摘要协议", { scope }); // 协议敏感：<SUMMARY></SUMMARY> 标签是 parseChapterWithSummary 的解析锚点，覆盖文本必须保留（文件内已注明）
}

/** 解析「正文＋<SUMMARY> 块」LLM 输出：取最后一个完整 <SUMMARY>…</SUMMARY> 块为摘要；正文＝块前/块后较长一侧（容忍模型把顺序写反），并剥离其余完整块防止标签残留；
 * 无完整块或摘要为空 → 整段当正文、summary=null（调用方静默回落到现有延迟生成，不重试不阻断——本地小模型不一定遵守协议） */
export function parseChapterWithSummary(raw: string): { body: string; summary: string | null } {
	const text = raw || "";
	const openTag = "<SUMMARY>";
	const closeTag = "</SUMMARY>";
	let open = text.lastIndexOf(openTag);
	while (open >= 0) {
		const close = text.indexOf(closeTag, open + openTag.length);
		if (close < 0) break; // 最后一个开标签之后没有闭标签 → 无完整块
		const summary = text.slice(open + openTag.length, close).trim();
		if (summary) {
			const before = text.slice(0, open);
			const after = text.slice(close + closeTag.length);
			const base = before.trim().length >= after.trim().length ? before : after;
			return { body: base.replace(/<SUMMARY>[\s\S]*?<\/SUMMARY>/g, "").trim(), summary };
		}
		open = text.lastIndexOf(openTag, open - 1); // 空块 → 尝试更早的开标签
	}
	return { body: text.trim(), summary: null };
}

// ---------- 章节摘要（对齐 CLI writer.py _summarize_chapter：正文写盘后/上下文组装时缺失即生成，落 <章目录>/章节摘要.md）----------

export const CHAPTER_SUMMARY_SYSTEM_PROMPT = "你是小说创作助理，负责为小说章节提炼简洁、信息完整的摘要。";

/** 章节摘要生成提示词（逐字对齐 CLI `_summarize_chapter`；无正文时按大纲概括并加标注） */
export function buildChapterSummaryPrompt(chapterLabel: string, sourceText: string, viaOutline?: boolean): string {
	return `${pt("写作命令/章摘要-要求清单")}

章节：${chapterLabel}${viaOutline ? "（暂无正文，依据本章大纲概括）" : ""}
---
${sourceText}`;
}

// ---------- /rewrite 重写提示词（对应 writer.py rewrite_chapter 的 f-string） ----------

export interface RewritePromptInput {
	chapterNum: number; // v0.0.15：阅读序位置（ordinal）
	chapterLabel?: string; // 目标章展示名（含卷前缀），缺省「第N章」
	userInstruction?: string;
	context: string;
	bridge: { prev?: OutlineRef; cur?: OutlineRef; nxt?: OutlineRef };
	oldContent: string;
	currentSummary?: string;
	wordRange: [number, number];
	storyType?: string;
	storyTypeSkillBlock?: string; // v0.4.x+：编写类型规则可选 skill
	taskSkillBlock?: string; // v0.4.x+：重写任务可选 skill
	withSummary?: boolean; // v0.2.21+：要求同响应末尾输出 <SUMMARY> 摘要块（覆盖重写后的整章）
}

export function buildRewritePrompt(input: RewritePromptInput): string {
	const bridge = buildOutlineBridgeBlock(input.bridge || {});
	const label = (input.chapterLabel || `第${input.chapterNum}章`).trim();
	const oldContent = input.oldContent || "";
	const summaryBlock = oldContent ? `【本章摘要】\n${input.currentSummary || "（无）"}` : "（本章暂无内容）";
	const oldContentBlock = oldContent ? `【原章节内容（仅作为参考起点）】\n${oldContent.slice(0, 4500)}` : "";
	const storyTypeSkill = applyWordRangeVars((input.storyTypeSkillBlock || "").trim(), input.wordRange); // v0.4.3+：字数占位符按书级 word_range 插值
	const taskSkill = applyWordRangeVars((input.taskSkillBlock || "").trim(), input.wordRange);
	const [wordLow, wordHigh] = input.wordRange;
	const { mid: wordTarget, flLow: wordFlLow, flHigh: wordFlHigh } = wordTargetHint([wordLow, wordHigh]); // 同 buildChapterPrompt 字数口径（中值为宜、上下浮动20%）
	// v0.4.3+ 前缀缓存友好排序（与 /write、/continue 同口径）：【写作上下文】整块提到最前、上下文头逐字统一，
	// 编写类型技能、章节大纲桥、本章摘要、原文与重写要求全部压后——同一章先写后改、或相邻章连续处理可复用稳定前缀
	return `
${WRITING_CONTEXT_HEAD}
${input.context}

${storyTypeSkill ? storyTypeSkill : ""}
${taskSkill ? taskSkill : "这是 /rewrite 命令——**重构改写**当前章节。你可以大幅调整情节走向、结构安排和叙事方式，与原内容可以完全不同。\n\n请重写" + label + "。"}

${bridge || "（暂无章节大纲）"}

${summaryBlock}

${oldContentBlock}

${input.userInstruction ? `【重写要求】${input.userInstruction}` : pt("写作命令/重写本章-无指示默认约束")}

请创作本章正文，总字数以${String(wordTarget)}字为宜（区间中值），可上下浮动20%（约${String(wordFlLow)}-${String(wordFlHigh)}字）。要求：
${ptT("写作命令/重写本章-要求清单", { chapter_ref_ban: CHAPTER_REF_BAN })}

请直接输出正文内容，不要包含额外说明${input.withSummary ? "（末尾要求的摘要块除外）" + summaryTailInstruction("重写后的本章正文") : ""}`;
}

// ---------- /review 审阅提示词（对应 writer.py review_chapter 的 f-string） ----------

export interface ReviewPromptInput {
	chapterNum: number; // v0.0.15：阅读序位置（ordinal）
	chapterLabel?: string; // 目标章展示名（含卷前缀），缺省「第N章」
	userInstruction?: string;
	context: string;
	bridge: { prev?: OutlineRef; cur?: OutlineRef; nxt?: OutlineRef };
	chapterContent: string;
}

export function buildReviewPrompt(input: ReviewPromptInput): string {
	const bridge = buildOutlineBridgeBlock(input.bridge || {});
	const label = (input.chapterLabel || `第${input.chapterNum}章`).trim();
	// v0.4.3+ 前缀缓存友好排序（与写作族同口径）：【写作上下文】整块提到最前——章名、大纲桥、本章全文、
	// 重点审阅要求与报告结构全部压后；此前首句就是「请以全局视角审阅小说第N章」，与相邻次请求的公共前缀只有十几个字
	const parts: string[] = [`\n以下是审阅上下文：\n${input.context}`];
	parts.push(`\n${bridge || "（暂无章节大纲）"}`);
	const body = (input.chapterContent || "").slice(0, 6000);
	if (body) parts.push(`\n【本章全文】\n${body}`);
	parts.push(`\n请以全局视角审阅小说${label}，找出其中不合逻辑之处与剧情问题。` +
		(input.userInstruction ? `\n\n【重点审阅要求】${input.userInstruction}` : "") + `

${pt("写作命令/审阅-报告结构")}`);
	return parts.join("\n");
}

// ---------- /polish 润色提示词（对应 writer.py polish_chapter 的 f-string） ----------

export interface PolishPromptInput {
	text: string;
	style?: string;
	summary?: string;
	storyType?: string;
	storyTypeSkillBlock?: string; // v0.4.x+：编写类型规则可选 skill
	taskSkillBlock?: string; // v0.4.x+：润色任务可选 skill
}

export function buildPolishPrompt(input: PolishPromptInput): string {
	const summaryBlock = input.summary ? `【本章摘要】\n${input.summary}` : "";
	const storyTypeSkill = (input.storyTypeSkillBlock || "").trim();
	const taskSkill = (input.taskSkillBlock || "").trim();
	return `
${storyTypeSkill ? storyTypeSkill : ""}
${taskSkill ? taskSkill : "这是 /polish 命令——**仅润色编辑文字表达**。不改变情节走向、人物行为或小说内容。"}

${input.style ? `【风格要求】${input.style}` : ""}

${summaryBlock}

【原文】
${(input.text || "").slice(0, 4500)}

${pt("写作命令/润色-规则清单")}
只输出纯文本正文。`;
}

// ---------- /deai 去AI味（对应 writer.py _rewrite_ai_sentences + clean_ai_phrases） ----------

/** LLM 改写调用注入点 */
export type AiRewriteFn = (prompt: string, maxTokens: number) => Promise<string>;

function aiLineContext(text: string, start: number, end: number): string {
	const lineStartIdx = start === 0 ? -1 : text.lastIndexOf("\n", start - 1);
	const lineEndRaw = text.indexOf("\n", end);
	const lineEnd = lineEndRaw < 0 ? text.length : lineEndRaw;
	return text.slice(lineStartIdx + 1, lineEnd).trim() || text.slice(start, end);
}

/** 组装逐句去AI味的改写提示词 */
export function buildDeaiPrompt(text: string, sentences: AiSentence[]): string {
	const items: string[] = [];
	sentences.forEach((s, i) => {
		const desc = [...new Set(s.hits.map((h) => h.word))].join("、") || "AI腔表达";
		items.push(`${i + 1}. 上下文：${aiLineContext(text, s.start, s.end)}\n   句子（含AI腔：「${desc}」）：${s.sentence}`);
	});
	return (
		pt("写作命令/去AI味-改写规则") +
		"\n\n【待改写句子】\n" + items.join("\n") +
		"\n\n请严格按以下格式逐条输出，每行一条：\n" +
		"1：改写后的句子\n2：改写后的句子\n……\n" +
		"只输出编号行，不要任何解释或多余内容。"
	);
}

/** 解析 LLM 返回的「N：改写句」列表；无编号行时回退为按行取值 */
export function parseAiRewrites(raw: string, count: number): Record<number, string> {
	const result: Record<number, string> = {};
	if (!raw || !raw.trim()) return result;
	const parsed: Array<[string, string]> = [];
	const re = /^\s*(\d{1,3})\s*[:：]\s*(.+?)\s*$/gm;
	let m: RegExpExecArray | null;
	while ((m = re.exec(raw)) !== null) parsed.push([m[1], m[2]]);
	if (parsed.length) {
		for (const [numS, content] of parsed) {
			const idx = parseInt(numS, 10) - 1;
			if (idx >= 0 && idx < count) result[idx] = content.trim();
		}
		return result;
	}
	raw.split("\n")
		.map((ln) => ln.trim())
		.filter(Boolean)
		.slice(0, count)
		.forEach((ln, idx) => {
			result[idx] = ln;
		});
	return result;
}

export interface CleanReport {
	rounds: number;
	simplified: Array<[string, string]>;
	replaced: Array<[string, string]>;
	remaining: AiHit[];
	errors: string[];
}

/** 去AI味主流程：先做句式简化，再最多 maxRounds 轮 LLM 逐句改写（词表来自 SKILLS/网文高频禁用词清单.md 解析结果）。
 * shouldAbort（可选）：每轮开跑前检查，返回 true 即就地收尾、不再发起后续轮次的 LLM 请求——
 * 用于「停止生成」后即时退出（改写函数自身被 abort 抛错时由调用方兜住）。 */
export async function cleanAiText(text: string, rewrite: AiRewriteFn, maxRounds: number, data: BannedWordsData, shouldAbort?: () => boolean): Promise<{ text: string; report: CleanReport }> {
	const emptyReport: CleanReport = { rounds: 0, simplified: [], replaced: [], remaining: [], errors: [] };
	if (!text || !text.replace(/\s/g, "")) return { text, report: emptyReport };
	let current = text;
	const report: CleanReport = { rounds: 0, simplified: [], replaced: [], remaining: [], errors: [] };
	const [simp1, simPairs] = simplifyNegationContrast(current);
	if (simPairs.length) {
		report.simplified.push(...simPairs);
		current = simp1;
	}
	const [merged, repPairs] = simplifyEmphaticRepetition(current);
	if (repPairs.length) {
		report.simplified.push(...repPairs);
		current = merged;
	}
	for (let rnd = 1; rnd <= maxRounds; rnd++) {
		if (shouldAbort?.()) break; // 用户已停止：不再发起本轮改写，直接以当前进度收尾
		const sentences = findAiSentences(current, data);
		if (!sentences.length) break;
		report.rounds = rnd;
		const prompt = buildDeaiPrompt(current, sentences);
		const maxTokens = Math.min(8192, sentences.length * 300 + 1024);
		const raw = await rewrite(prompt, maxTokens);
		const rewriteMap = parseAiRewrites(raw || "", sentences.length);
		for (let idx = sentences.length - 1; idx >= 0; idx--) {
			const s = sentences[idx];
			const newS = ((rewriteMap[idx] || "")).trim();
			if (!newS) {
				report.errors.push(s.sentence);
				continue;
			}
			if (newS === s.sentence) continue;
			current = current.slice(0, s.start) + newS + current.slice(s.end);
			report.replaced.push([s.sentence, newS]);
		}
	}
	report.remaining = findAiWordHits(current, data);
	return { text: current, report };
}

/** 对齐 Python WritingMixin._strip_heading：剥离 LLM 输出开头的 MD 标题行与纯文本章节名（追加前防重复标题） */
export function stripHeading(content: string): string {
	let result = content || "";
	const mdPattern = /^\s*#+\s+.+?(?=\n|$)/m;
	for (let i = 0; i < 10; i++) {
		const next = result.replace(mdPattern, "");
		if (next === result) break;
		result = next;
	}
	const plainPattern = /^[第]?[一二三四五六七八九十百\d]+[章回][：:\s]*.+?(?=\n|$)/m;
	for (let i = 0; i < 10; i++) {
		const next = result.replace(plainPattern, "");
		if (next === result) break;
		result = next;
	}
	return result.replace(/^\s*\n+/, "").trim();
}

/** 对齐 cmd_write/cmd_continue 的要点合并语义：`- {label}：{instruction}`，已存在同内容则不重复追加 */
export function appendOutlineInstruction(outline: string, label: string, instruction: string): string {
	const line = `- ${label}：${instruction}`;
	const bare = line.replace(/^[- ]*/, "");
	const lines = outline ? [outline] : [];
	if (!lines.some((l) => l.includes(bare) || l.includes(line))) lines.push(line);
	return lines.filter((l) => l.trim()).join("\n");
}

// ---------- 大纲覆盖率检查（对应 WritingMixin._check_outline_coverage） ----------

/** 检查正文是否已覆盖大纲全部要点；返回 [allCovered, 未覆盖要点列表]。无 bullet 时按非空行整体判断 */
export function checkOutlineCoverage(content: string, outline: string): { allCovered: boolean; uncovered: string[] } {
	if (!content || !outline) return { allCovered: false, uncovered: [] };
	const BULLET_LINE_RE = /^[-*•]\s+(.+)$/gm; // 函数内局部正则：每次调用全新实例，无 lastIndex 残留
	const bulletsRaw: string[] = [];
	let bl: RegExpExecArray | null;
	while ((bl = BULLET_LINE_RE.exec(String(outline))) !== null) { // exec 循环替代 matchAll(ES2020)，/m 行语义与旧版逐位一致
		bulletsRaw.push(bl[1].trim());
	}
	const bullets = bulletsRaw.length ? bulletsRaw : String(outline).split("\n").map((l) => l.trim()).filter(Boolean);
	if (!bullets.length) return { allCovered: false, uncovered: [] };
	const checkBullet = (bullet: string, text: string): boolean => {
		const chineseWords = bullet.match(/[一-鿿]{2,}/g) ?? [];
		if (!chineseWords.length) return false;
		const matchedCount = chineseWords.filter((w) => text.includes(w)).length;
		if (matchedCount === chineseWords.length) return true;
		const threshold = Math.max(Math.floor(chineseWords.length / 2) + 1, 2);
		if (matchedCount >= threshold) return true;
		// 单长串子短语兜底（最长到最短）
		if (chineseWords.length === 1 && chineseWords[0].length >= 5) {
			const n = chineseWords[0].length;
			for (let length = Math.min(n, 6); length > 2; length--) {
				const step = Math.max(Math.floor(length / 3), 1);
				for (let i = 0; i <= n - length; i += step) {
					if (text.includes(chineseWords[0].slice(i, i + length))) return true;
				}
			}
		}
		// 策略2：bullet 长度>=3 的子串逐一匹配兜底
		const n = bullet.length;
		for (let length = Math.min(n, 8); length > 2; length--) {
			const step = Math.max(Math.floor(length / 3), 1);
			for (let i = 0; i <= n - length; i += step) {
				const sub = bullet.slice(i, i + length);
				if (sub && text.includes(sub)) return true;
			}
		}
		return false;
	};
	const uncovered: string[] = [];
	for (const b of bullets) if (!checkBullet(b, content)) uncovered.push(b);
	return { allCovered: uncovered.length === 0, uncovered };
}

// ---------- /typo-check 错别字检测（LLM 全文扫描 + 确定性校验） ----------

/** 错别字检测系统提示词：只校对不改写、不评价 */
export const TYPO_SCAN_SYSTEM_PROMPT =
	"你是中文网络小说的校对助手。只找错别字（同音字误用、形近字误写、「的/地/得」误用、人名地名等专名错字）。不改写句子、不调整标点、不评价文笔、不输出任何解释。";

/** 错别字检测用户提示词：要求 LLM 输出 <MARKED> 包裹的带 <u> 标记全文 + 建议改正 JSON 数组；解析后由插件做确定性校验 */
export function buildTypoScanPrompt(content: string): string {
	return (
		"请找出下面章节正文中的错别字（用错的字）。\n\n" +
		"严格按以下格式输出，不要输出任何其他内容：\n" +
		"第一行：<MARKED>\n" +
		"接下来是完整原文：把每个错字（或错词）用 <u> 和 </u> 包住（例如 <u>按耐</u>），其余字符一律不得增删改换顺序；没有错字就原样输出原文。\n" +
		"最后一行：</MARKED>\n" +
		"之后另起一行输出 JSON 数组（可多行），每个元素形如 {\"wrong\":\"错字\",\"right\":\"建议改正\"}，与 <u> 标记按出现顺序一一对应；没有错字则输出 []。\n\n" +
		"【章节正文】\n---\n" + content + "\n---"
	);
}

/** LLM 输出中 <u> 标记的位置与文本（位置相对 marked 全文） */
export interface TypoMark { start: number; end: number; text: string }
/** 建议改正条目 */
export interface TypoSuggestion { wrong: string; right: string }

/** 解析并校验 LLM 错别字检测输出：取首个 <MARKED>…</MARKED> 段，剥掉 <u>/</u> 后必须与原文逐字一致（不一致返回 null 供重试）；
 * 建议列表取 </MARKED> 之后的 JSON 数组，解析失败降级为空（标记仍生效、只是无建议改正） */
export function parseTypoScan(raw: string, original: string): { marked: string; marks: TypoMark[]; suggestions: TypoSuggestion[] } | null {
	const open = raw.indexOf("<MARKED>");
	const close = open >= 0 ? raw.indexOf("</MARKED>", open) : -1;
	if (open < 0 || close < 0) return null;
	let marked = raw.slice(open + "<MARKED>".length, close);
	// 确定性校验：剥掉 <u>/</u> 后必须与原文逐字一致；模型把标记各占一行时容忍首尾各一个协议换行
	if (marked.replace(/<\/?u>/g, "") !== original) {
		const t = marked.replace(/^\r?\n/, "").replace(/\r?\n$/, "");
		if (t.replace(/<\/?u>/g, "") === original) marked = t;
		else return null; // 全文回显有任何漂移即判失败
	}
	const marks: TypoMark[] = [];
	const re = /<u>([\s\S]*?)<\/u>/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(marked)) !== null) {
		marks.push({ start: m.index, end: m.index + m[0].length, text: m[1] });
	}
	const suggestions: TypoSuggestion[] = [];
	const tail = raw.slice(close + "</MARKED>".length);
	const jb = tail.indexOf("[");
	const je = tail.lastIndexOf("]");
	if (jb >= 0 && je > jb) {
		try {
			const parsed: unknown = JSON.parse(tail.slice(jb, je + 1));
			if (Array.isArray(parsed)) {
				for (const item of parsed as Array<Record<string, unknown>>) {
					const wrong = typeof item?.wrong === "string" ? item.wrong.trim() : "";
					const right = typeof item?.right === "string" ? item.right.trim() : "";
					if (wrong && right) suggestions.push({ wrong, right });
				}
			}
		} catch { /* JSON 解析失败降级为空建议列表 */ }
	}
	return { marked, marks, suggestions };
}

/** 把 marked 全文中的 <u> 标记转换为可落盘的下划线 span（有建议改正时带 title 属性，Obsidian 阅读视图悬停可见），
 * 返回标记后文本与按出现顺序的「错字 → 建议」清单（供预览展示）。
 * 建议映射：条数与标记数一致时按顺序一一对应；否则按 wrong===标记文本 匹配（每条建议只用一次）；都匹配不到则该处无建议 */
export function applyTypoMarks(
	marked: string,
	marks: TypoMark[],
	suggestions: TypoSuggestion[]
): { text: string; list: Array<{ wrong: string; right: string | null }> } {
	const list: Array<{ wrong: string; right: string | null }> = [];
	const pool = [...suggestions];
	const rightFor = (i: number, text: string): string | null => {
		if (suggestions.length === marks.length) return suggestions[i]?.right ?? null;
		const idx = pool.findIndex((s) => s.wrong === text);
		if (idx >= 0) return pool.splice(idx, 1)[0].right;
		return null;
	};
	let out = "";
	let cursor = 0;
	for (let i = 0; i < marks.length; i++) {
		const mk = marks[i];
		out += marked.slice(cursor, mk.start);
		const right = rightFor(i, mk.text);
		list.push({ wrong: mk.text, right });
		out += right != null
			? `<span style="text-decoration:underline" title="建议改为：${right.replace(/"/g, "&quot;")}">${mk.text}</span>`
			: `<span style="text-decoration:underline">${mk.text}</span>`;
		cursor = mk.end;
	}
	out += marked.slice(cursor);
	return { text: out, list };
}


// ---------- v0.4.3+ 任务指令盘上覆盖（5 条纯硬编码固定文本 → SKILLS/系统提示词/<名>.md，缺失/空回落内置） ----------
// 仅收「与故事状态/当前章/卷状态无关」的固定文案；动态插值与换行粘合留代码，条目内 {{占位符}} 由 ptT 运行时替换（请勿改名删除）。
const taskPromptOverrides = new Map<string, string>();

/** 由 main.ts refreshPromptSkillOverrides 注入盘上覆盖（trim 后空值不注入＝回落内置） */
export function setTaskPromptOverrides(next: Record<string, string>): void {
	taskPromptOverrides.clear();
	for (const [k, v] of Object.entries(next || {})) if (v) taskPromptOverrides.set(k, v);
}

/** 取任务指令文本：盘上覆盖优先，缺失/为空回落 TASK_PROMPTS 内置 */
export function pt(name: string): string {
	return taskPromptOverrides.get(name) || TASK_PROMPTS[name] || "";
}

/** ptT：取文本后做 {{占位符}} 字符串插值（数值自动转串） */
export function ptT(name: string, vars?: Record<string, string | number>): string {
	let t = pt(name);
	if (vars) {
		for (const [k, v] of Object.entries(vars)) t = t.split(`{{${k}}}`).join(String(v));
	}
	return t;
}

// 对话面板【工具调用规则】＝前四条（身份/行动纪律）＋末条（工具名与读文件口径）两段拼一条：
// 末条随工具表演进换代（V1 说「不存在 read_file」；v0.4.18+ 起 read_file 是真名＝换 V2；v0.4.24+ 起⑥换 V4＝delete/level/undo 口径），
// 两段分开是为了给盘上已播种的旧文案做一次性换代（main.ts upgradeChatToolRulesSkill：只替换逐字未改的旧句）。

/** 旧 HEAD（v0.4.7–v0.4.23 内置文案）：①只约束写作/生成类命令——只作盘上一次性换代的逐字锚点，不再进任何提示词 */
export const CHAT_TOOL_RULES_HEAD_V1 =
	"【工具调用规则】①用户这条消息若只是问候/寒暄/闲聊/能力询问（例如「hi」「你好」「谢谢」「你是谁」「你能做什么」），**不得调用任何写作类或生成类命令**（审阅本章、续写当前章、重写本章、按大纲创作章节、润色整章、去 AI 味、连续编写、生成世界观/策划指南/时间线/书籍大纲/卷大纲、从卷大纲生成章节都算）；只简短回应并问清用户想做什么，意图含糊就先问一句、不要先动手。②用户已明确下达动作指令时，需要查看稿件内容或执行写作/生成命令的，必须在本次回复中直接发起工具调用（tool_calls）完成，绝不能只输出「我先看看…」「接下来我将…」之类的意图文字就结束。③违反①的调用会被插件拦下并回一条拒绝结果，别反复重试。④若确实无法调用工具，请如实告知用户当前模型/服务不支持工具调用，并基于已有上下文作答。";

/** 现用 HEAD（v0.4.24+）：①扩到改文档类工具（闲聊闸门同步扩围，见 chat_tools.CHAT_DOC_EDIT_TOOLS） */
export const CHAT_TOOL_RULES_HEAD =
	"【工具调用规则】①用户这条消息若只是问候/寒暄/闲聊/能力询问（例如「hi」「你好」「谢谢」「你是谁」「你能做什么」），**不得调用任何写作类、生成类或改文档类工具**（审阅本章、续写当前章、重写本章、按大纲创作章节、润色整章、去 AI 味、连续编写、生成世界观/策划指南/时间线/书籍大纲/卷大纲、从卷大纲生成章节，以及 edit_file／update_section／append_doc／delete_file／move_file／upsert_character／upsert_scene／upsert_timeline_entry／set_relationship 改文档、undo_last_doc_edit／restore_backup 撤销恢复都算）；只简短回应并问清用户想做什么，意图含糊就先问一句、不要先动手。②用户已明确下达动作指令时，需要查看稿件内容或执行写作/生成命令的，必须在本次回复中直接发起工具调用（tool_calls）完成，绝不能只输出「我先看看…」「接下来我将…」之类的意图文字就结束。③违反①的调用会被插件拦下并回一条拒绝结果，别反复重试。④若确实无法调用工具，请如实告知用户当前模型/服务不支持工具调用，并基于已有上下文作答。";

/** 旧末条（v0.4.14–0.4.17 内置文案）：只用于盘上一次性换代时的逐字锚点，不再进任何提示词 */
export const CHAT_TOOL_RULES_CLAUSE_V1 =
	"⑤**只能调用 tools 清单里列出的工具名**，不存在 read_file / list_files / grep / write_file / open 这类通用 agent 工具名（调了会被拦下并回一条候选提示）；要读《时间线.md》《世界观.md》《大纲.md》《人物关系.md》《策划指南.md》《故事状态.md》一律调 read_doc(doc_name=…)。";

/** 现用末条（v0.4.18+）：read_file 是真名，任意书内文件都走它、长文件按行分段 */
export const CHAT_TOOL_RULES_CLAUSE_V2 =
	"⑤**只能调用 tools 清单里列出的工具名**。读文件一律调 read_file(path=…)：书根相对路径（如 AI提示词/创作章节-write.md）、库内全路径、纯文件名都认，长文件会分段回你并说明「共 N 行、下一段从第 M 行起」，要后续内容就带 start_line 再调一次；读《世界观.md》《大纲.md》《人物关系.md》《时间线.md》《策划指南.md》《故事状态.md》这类内置文档也可用 read_doc(doc_name=…)。不存在 list_files / grep / write_file / open 这类通用 agent 工具名（调了会被拦下并回一条候选提示）。";

/** v0.4.18+ 改文档工具上线新增的第⑥条（紧跟⑤）：先读后改、走最小范围编辑工具，禁止整篇覆盖。
 *  v0.4.24+ 起只作盘上存量文件换代的逐字锚点（→V4），不再进新提示词 */
export const CHAT_TOOL_RULES_CLAUSE_V3 =
	"⑥要改文档的**一部分**（补一条设定、改一段、修个错字）：先 read_file 读到原文，再调 edit_file(path, edits=[{find,replace}])——find 必须是你刚读到的原文**逐字片段**且在全文唯一命中，命中 0 处或多处会被整批拒绝并回候选行号，这时补更多上下文重试而不是换写法；按小节改写用 update_section(path, heading, mode, body)（mode＝append／replace／merge_bullets），只往文末加内容用 append_doc；《人物.md》《场景.md》《时间线.md》《人物关系.md》优先用 upsert_character／upsert_scene／upsert_timeline_entry／set_relationship（锚点＝条目名，只改你给出的字段）。**这些改动插件都会弹确认框给用户看 ± 预览、用户点「应用改动」才落盘**，所以不用先在文字里问「我可以改吗」——直接发起调用，预览交给用户确认；不要用 save_content_to_file 去整篇覆盖既有文档（那会丢掉用户写过的内容），《故事状态.md》也不由这些工具改。";

/** 现用第⑥条（v0.4.24+）：补 delete 模式／level=3 子小节／undo 撤销／delete_file 口径（与 CHAT_TOOLS 的工具定义同步） */
export const CHAT_TOOL_RULES_CLAUSE_V4 =
	"⑥要改文档的**一部分**（补一条设定、改一段、修个错字）：先 read_file 读到原文，再调 edit_file(path, edits=[{find,replace}])——find 必须是你刚读到的原文**逐字片段**且在全文唯一命中，命中 0 处或多处会被整批拒绝并回候选行号，这时补更多上下文重试而不是换写法；按小节改写用 update_section(path, heading, mode, body)（mode＝append／replace／merge_bullets／delete；level＝3 时锚 ### 子小节；replace 空 body＝清空该节正文、delete＝整节连标题删除）；只往文末加内容用 append_doc；要删掉**整个文件**用 delete_file(path)（＝先备份到 _backup/对话删除_ 再移除、可撤销，只支持书根内文件）；要给文件改名或挪位置用 move_file(path, dest)（《书稿/》下章节文件一律拒动、目标已存在拒绝覆盖）；不知道书里有什么文件先 list_files，管理备份用 list_backups／restore_backup(backup_id)（恢复指定的某一笔，不依赖最近一笔）；《人物.md》《场景.md》《时间线.md》《人物关系.md》优先用 upsert_character／upsert_scene／upsert_timeline_entry／set_relationship（锚点＝条目名，只改你给出的字段）；发现改错或删错就调 undo_last_doc_edit 恢复最近一笔改动（改稿恢复原文、删除把文件移回原位；更早的笔用 restore_backup）。**这些改动插件都会弹确认框给用户看 ± 预览、用户点「应用改动」才落盘**，所以不用先在文字里问「我可以改吗」——直接发起调用，预览交给用户确认；不要用 save_content_to_file 去整篇覆盖既有文档（那会丢掉用户写过的内容），《故事状态.md》也不由这些工具改。";

// v0.4.18+ 时间线层级纠错注记两代文本（V1＝盘上存量文件逐字、只作迁移锚点；V2＝内置现值）。
// 换代原因：①旧文案说「补 1–4 条」与用户技能的「3–4 条」不一致；②旧文案没提「### 后必须有空格、事件不能写进代码块」——
// 这两种输出明明拆了仍会被 timelineGenHierarchyScan 判成平铺、白跑一轮重生成。
export const TIMELINE_FIX_NOTE_HIERARCHY_V1 =
	"【层级修正要求】你上次输出的时间线只有 ## 大事件，没有任何 ### 子事件：技能要求把大事件拆分成小事件（必要时再下挂 #### 旁支事件）。请整体重新输出《时间线》：保留原有的大事件与时间点，在每条大事件下补 1–4 条「### 时间点 小事件名」标题块（小事件时间点落在父事件时间范围内，照同样的「- 人物：」「- 详情：」「- 影响：」「- 关联：」字段行格式，具体拆法按技能要求）。正文从「# 时间线」开始，禁止编号清单行与裸事件行。";
export const TIMELINE_FIX_NOTE_HIERARCHY_V2 =
	"【层级修正要求】你上次输出的时间线只有 ## 大事件，没有任何 ### 子事件：技能要求把大事件拆分成小事件（必要时再下挂 #### 旁支事件）。请整体重新输出《时间线》：保留原有的大事件与时间点，在每条大事件下补出小事件——技能规定了几条就补几条（如技能写「3–4 件小事件」就补 3–4 条；技能没规定就补 2–4 条），每条写成「### 时间点 小事件名」标题块＋同样的「- 人物：」「- 详情：」「- 影响：」「- 关联：」字段行（小事件时间点落在父事件时间范围内）。标题行必须是文档正文里的标题行：「#」后紧跟空格，不要把事件块放进 ``` 代码块里（代码块里的标题不算节点）。正文从「# 时间线」开始，禁止编号清单行与裸事件行。";

/** v0.4.18+ 子事件写在 ``` 围栏内时的专用纠错注记（与「完全没有子事件」分开提示＝只把块移出围栏，不必重写内容） */
export const TIMELINE_FIX_NOTE_FENCE =
	"【层级修正要求】你上次输出的小事件标题全部写在 ``` 代码块里面，插件按文档正文的标题行解析时间线＝代码块里的标题不算节点，所以这份时间线仍然没有任何子事件。请整体重新输出《时间线》：内容照你上一版，只把大事件下的小事件改成文档正文里的标题块——「### 时间点 小事件名」＋其下「- 人物：」「- 详情：」「- 影响：」「- 关联：」字段行，整份文档不要用 ``` 包裹任何事件块。正文从「# 时间线」开始，禁止编号清单行与裸事件行。";

// v0.4.27+ 故事流程规划「事件策划以书级资料为基础」条款（世界观硬边界＋有时间线以时间线为基础扩充、不从头另编）：
// 第一句逐字锚点 V1＝盘上存量《系统提示词/故事流程规划/系统提示词.md》原文（只作迁移锚点），V2＝V1＋本条款
// （main.ts upgradeStoryFlowPlanSkill 走 applySkillTextUpgrades 同 CHAT_TOOL_RULES 先例换代；用户改写过的文件不动）。
export const STORY_FLOW_PLAN_STAGE2_OPEN_V1 = "阶段二 事件策划：把事件线落成因果相连的事件链。";
export const STORY_FLOW_PLAN_EVENT_GROUNDING =
	"事件策划必须以注入的书级资料为基础、不得凭空另起炉灶：【世界观设定】是事件可行性的硬边界——事件的目标/阻力/代价/不可逆变化只能在世界观已确立的力量体系、势力格局、地理与禁忌红线内展开，不得新造与世界观冲突的规则（世界观未覆盖处才按草案补全并标注）；【时间线】有有效条目时，时间线即事件链的既定骨架——大事件与小事件必须挂接到时间线已有的时间点与事件上：以时间线事件为因果上游向下扩充细节与小事件、在时间线事件的空隙中插入新事件、沿时间线先后次序排布因果链，不得抛开时间线从头另编一套；仅当【时间线】缺失或无有效条目时才从头规划（此时定稿的故事流程落盘后可经「生成时间线」反哺时间线）。";

// v0.4.27+ 「故事线扩展」对话引导条款（用户要求给某条故事线增加事件时的四步协议：选线→收要素→融合→增量定稿）：
// 锚点＝阶段二收尾句（盘上存量文件逐字在位、全文唯一）；换代＝锚点 → 锚点＋条款（applySkillTextUpgrades 幂等，用户改写过不动）。
export const STORY_FLOW_PLAN_EXTEND_ANCHOR = "不堆叠成「写完一个大事件再写下一个」。";
// v0.4.31+ 「事件提问引导」条款（阶段二提问先行：大事件提问→分支提问→逐事件收要素，替代「草案批量确认」的被动等确认）：
// 全文位置＝阶段二收尾句（EXTEND_ANCHOR）之后、故事线扩展条款之前。存量文件换代＝upgradeStoryFlowPlanSkill 两连对（applySkillTextUpgrades 顺序处理、幂等）：
// ①锚点+\n → 锚点+\n＋本条款（v0.4.27+ 已含扩展条款的文件替换后＝锚点+引导+扩展，与新版全文同序）；
// ②锚点+\n＋本条款 → 锚点+\n＋本条款＋扩展条款（更老文件由①②接力补齐；新装文件两对均跳过）。用户改写过的文件不动。
export const STORY_FLOW_PLAN_EVENT_GUIDE_CLAUSE =
	"\n【事件提问引导（阶段二主动提问，取代被动等确认）】草案批量的前提是用户已给足信息；书级资料不足以支撑事件决策时，必须先用提问把关键决策收集齐、再出草案，不得凭空编造。提问规则：①一次≤3 问，按优先级排列、给候选项并标注你的推荐与理由，用户只答想答的、没答的按草案补全并标注【草案】；②大事件定盘前必问——核心冲突/主角目标（草案依据不足时）、阶段划分与卷次对应（用户未定时）；③分支提问——大事件内可分岔的决策点、支线交汇与多线并行处、可选代价/牺牲，每个分支点问用户想怎么走（给 2–3 个候选走向）；④逐事件收要素——新事件的名称/目标/对人或事的影响/因果上游四要素中用户未表达的，逐条提问确认（同①的补全规则）。本条款与【交互协议】第 1/3 条的「默认批量确认、不逐项追问」冲突时以本条款为准：提问仍属阶段二、是阶段二的交互形态，不跳阶段；用户明确要求直接出草案时立即停止提问、按草案补全并标注。定稿与「保存方案」仍走【输出纪律】与面板确认，提问只发生在草案之前。\n";
// v0.4.33+ 扩展条款换代：旧版 ④「定稿经面板「保存方案」落盘《故事流程.md》」误导模型输出无角色章的纯增量
// （实测《系统售后服务的苦恼》21:12 会话：保存落 plain 模式、整份覆盖主文档、人物档一字未动）——
// 新版 ④ 强制扩展定稿携带受影响人物完整章＋受影响关系章节，并声明落盘分工（事件详表进人物档、关系章节原位更新主文档）。
// 旧文本保留为 V1 锚点（upgradeStoryFlowPlanSkill 换代对：V1→新版；须在锚点两连对之间处理，防旧扩展条款残留/重复）。
export const STORY_FLOW_PLAN_EXTEND_CLAUSE_V1 =
	"\n【故事线扩展（用户要求给某条故事线增加事件时）】①选线：先列出事件线总表（L-ID＋名称＋类型＋主次）与所选线的最近事件，请用户选择要扩展的故事线，不替用户猜；②收要素：逐个收集新事件四要素——事件名、目标（该事件想达成什么）、对人或事的影响（对人物认知/关系/势力强弱/世界格局的不可逆变化）、因果上游（承接哪个既有事件，用「因此/但是」衔接而非「然后」）；用户给不全时按草案补全并标注【草案】与依据，不逐项空等；③融合：新事件 ID 顺延不回收（E-/S- 接现有编号），目标按阶段二的事件字段写进事件条目，因果链接入所选故事线的既有事件、并与交汇线交叉干扰，遵守【世界观设定】硬边界与【时间线】骨架（同阶段二 grounding 条款），检查与人物弧/阶段划分/结局收口的衔接、需要改动之处在变更记录中列明；④增量定稿：只输出新事件与受影响的衔接内容（沿用「增量修订」口径）、其余原样保留；用户确认后按【输出纪律】成文，定稿经面板「保存方案」落盘《故事流程.md》——本会话不直接改《时间线.md》，时间线由用户之后显式执行「生成时间线」命令时以扩展后的《故事流程.md》为原料重建。\n";
export const STORY_FLOW_PLAN_EXTEND_CLAUSE =
	"\n【故事线扩展（用户要求给某条故事线增加事件时）】①选线：先列出事件线总表（L-ID＋名称＋类型＋主次）与所选线的最近事件，请用户选择要扩展的故事线，不替用户猜；②收要素：逐个收集新事件四要素——事件名、目标（该事件想达成什么）、对人或事的影响（对人物认知/关系/势力强弱/世界格局的不可逆变化）、因果上游（承接哪个既有事件，用「因此/但是」衔接而非「然后」）；用户给不全时按草案补全并标注【草案】与依据，不逐项空等；③融合：新事件 ID 顺延不回收（E-/S- 接现有编号），目标按阶段二的事件字段写进事件条目，因果链接入所选故事线的既有事件、并与交汇线交叉干扰，遵守【世界观设定】硬边界与【时间线】骨架（同阶段二 grounding 条款），检查与人物弧/阶段划分/结局收口的衔接、需要改动之处在变更记录中列明；④增量定稿：必须输出受影响人物的**完整**「## 事件线 · <人名>」章（该人名下全部线——未改动的线原样保留、ID 连续；新事件写进对应线小节的「#### <事件ID> <事件名>」小节）＋受影响的主文档关系章节（事件总表/因果链简图/穿插整合表等，只重出有变化的节）；**禁止只输出增量内容而不带人物章**——回复无人物章时「保存方案」无法按人拆分、会整份覆盖主文档；扩展轮不重出人物弧与张力/结局收口清单等书级章节（全书张力/收口确需调整时写进变更记录说明、由用户决定是否走完整定稿）；用户确认后按【输出纪律】成文，「保存方案」把人物章（含事件详表/人物弧）写进《事件线/<人名>.md》、关系章节原位更新《故事流程.md》——本会话不直接改《时间线.md》，时间线由用户之后显式执行「生成时间线」命令时以扩展后的《故事流程.md》为原料重建。\n";

// v0.4.32+ 「无故事流程文档」事件挖掘指引：运行时条件注入（getStoryFlowPlanSystemPrompt 检测盘上《案头资料/故事流程.md》缺失/为空时追加在书级资料之后），
// 不进种子模板、不走 upgradeStoryFlowPlanSkill 换代——条件性协议由插件确定性判定（与张力工具箱同型：方法论必须在场模型才照做）。
// 与【事件提问引导】条款协作：本条款解决「素材从哪来」（时间线/世界观挖候选），引导条款解决「决策怎么收」（提问收集用户决策）。
// v0.4.32+ 第二轮补丁（按人归线）：挖出的事件必须按人组织、草案即按人分章「## 事件线 · <人名>」（与定稿同构）——
// 否则回复无人物章、detectStoryFlowSaveMode 落 plain 整份覆盖单文件，《案头资料/事件线/<人名>.md》按人拆分与主文档引用表永远不触发。
export const STORY_FLOW_PLAN_NO_FLOW_CLAUSE =
	"\n【当前书尚无《故事流程.md》——阶段二事件挖掘指引】上面的书级资料里没有已保存的故事流程：事件策划不得凭空编造事件，先从已有资料里挖候选事件——①【时间线】板块的每个条目都是候选事件源（已有节点可整理成既成事实事件，空白时段是待规划事件的落点）；②【世界观设定】板块里挖可升级为事件的冲突、势力矛盾、秘密与规则（每条可能引发剧情变动的设定都是主线或分支事件的候选）。挖到的候选逐条标注来源板块并标【草案】；挖出的事件必须按人归入事件线组织——每条线指定唯一主角（线归其名下）、给 L-ID，主线/支线/暗线一律按人归属；草案按人分章「## 事件线 · <人名>」（与定稿同构：章题人名写裸名、不带「（主角）」等任何后缀；章内每线一小节「### L-ID 线名」＋类型/主次/关联人物/目标/线级里程碑/交汇线/揭示节点/确认状态字段行——字段行必须写成「- 类型：主线」这样的列表行、与【输出纪律】第 2 条完全一致，禁止用表格写字段；未定字段标【草案】）——用户确认后按【文件写入协议（aw-patch）】落盘：每个一人档输出一个补丁块（文件：案头资料/事件线/<人名>.md、方式：覆盖、内容＝该人档完整成品、目录自动创建），并同步用补丁更新主文档「事件线总览」表（程序不再生成总览与引用）；定稿内容仍按【输出纪律】第 2 条（按人章节〔含事件详表「#### E-…」小节与人物弧〕＋事件总表＋人物弧与张力＋结局收口清单等完整章节）；方法论含事件提问引导条款时，先向用户提问收集关键决策再出草案；某类资料缺失就跳过该来源、不硬凑。";

// v0.4.33+ 张力修正注记措辞换代对（盘上存量 SKILLS/系统提示词/故事流程规划/张力修正注记.md → 新种子逐字一致）：
// 事件详表已移入人物章（「#### E-…」小节），代价/阻力检查两处都扫（plan_tension.scanEventFields）。
export const TENSION_FIX_NOTE_EVENT_FIELD_V1 = "事件详表每个事件写非空「代价」「阻力」字段";
export const TENSION_FIX_NOTE_EVENT_FIELD_V2 = "每个事件写非空「代价」「阻力」字段（v0.4.33+ 写在人物章内该线的「#### E-…」事件小节，旧格式在主文档「事件详表」）";

// v0.4.29+ 事件线按人拆分文档：输出纪律换代两对（main.ts upgradeStoryFlowPlanSkill 走 applySkillTextUpgrades 先例）。
// ①#2 定稿格式 V2→V3：事件线由「## 事件线总表」大表改为按人分章「## 事件线 · <人名>」（每线「### <线ID> <线名>」＋固定字段行），
//   「保存方案」按标题确定性切分——每人章→《案头资料/事件线/<人名>.md》、其余章节→《故事流程.md》、总览表与「相关故事线」引用程序生成（storyline_docs.ts）。
// ②#5 后新增 #6 按人修订条款：只出某人章＝只写该人档（智能识别两种保存）。
// 锚点＝盘上存量《系统提示词/故事流程规划/系统提示词.md》原文（只作迁移锚点）；换代结果＝种子模板逐字一致（幂等，用户改写过的文件不动）。
export const STORY_FLOW_PLAN_OUTPUT_DOC_V2 =
	"2. 用户明确表示确认/满意，或说「定稿」「保存」时，把完整《故事流程》文档作为**一份** Markdown 输出（用户将用面板「保存方案」按钮一键落盘到书级《案头资料/故事流程.md》）：首行 H1 标题「# <书名> · 故事流程」；随后依次「## 事件线总表」（表头：线 ID｜名称｜类型｜主次｜关联人物｜目标｜线级里程碑｜交汇线｜揭示节点｜确认状态）、「## 暗线揭示安排」、「## 事件总表」（表头：ID｜层级｜所属大事件｜事件名｜级别｜所属事件线｜因果上游｜引出事件）、「## 事件详表」（每个大事件一小节「### E-001 事件名」＋字段条目）、「## 因果链简图」（E-001 → E-002 → …）、「## 升级节点」（个人/势力/世界规则/重大反转）、「## 穿插整合表」、「## 人物弧与张力」（弧 ID｜起点｜关键节点｜终点＋阶段张力曲线）、「## 结局收口清单」、「## 待确认清单」、「## 变更记录」。\n";
export const STORY_FLOW_PLAN_OUTPUT_DOC_V3 =
	"2. 用户明确表示确认/满意，或说「定稿」「保存」时，把完整《故事流程》文档作为**一份** Markdown 输出（用户将用面板「保存方案」按钮一键落盘到书级《案头资料/故事流程.md》与《案头资料/事件线/》按人文件）：首行 H1 标题「# <书名> · 故事流程」；随后事件线按人分章——每条事件线的主角（其「关联人物」字段列第一位的人）各出一章「## 事件线 · <人名>」，章内每线一小节「### <线ID> <线名>」（标题只写 ID 与线名、不带类型/主次注记），其下固定字段行：「- 类型：」「- 主次：」「- 关联人物：」（主角列第一位、多人用顿号分隔）「- 目标：」「- 线级里程碑：」「- 交汇线：」「- 揭示节点：」（暗线）「- 确认状态：」；再依次「## 暗线揭示安排」、「## 事件总表」（表头：ID｜层级｜所属大事件｜事件名｜级别｜所属事件线｜因果上游｜引出事件）、「## 事件详表」（每个大事件一小节「### E-001 事件名」＋字段条目）、「## 因果链简图」（E-001 → E-002 → …）、「## 升级节点」（个人/势力/世界规则/重大反转）、「## 穿插整合表」、「## 人物弧与张力」（弧 ID｜起点｜关键节点｜终点＋阶段张力曲线）、「## 结局收口清单」、「## 待确认清单」、「## 变更记录」。主文档的「## 事件线总览」引用表与各人「相关故事线」引用由程序保存时生成，你不必输出、也不要再输出旧的「## 事件线总表」大表。\n";
// v0.4.33+ 「彻底分工」定稿格式 V4（V3→V4 换代，upgradeStoryFlowPlanSkill 走 applySkillTextUpgrades）：
// 用户要求「针对某个人的事件线更新到他的人物档、《故事流程.md》只保存事件引用和关系」——
// 事件详表与按人人物弧移入人物章（保存时随人物章拆进《事件线/<人名>.md》），主文档只留引用与关系章节；
// 「## 事件详表」不再是主文档章节（旧书盘上有该节＝兼容保留、scanEventFields 两处都扫）。
export const STORY_FLOW_PLAN_OUTPUT_DOC_V4 =
	"2. 用户明确表示确认/满意，或说「定稿」「保存」时，把完整《故事流程》文档作为**一份** Markdown 输出（用户将用面板「保存方案」按钮一键落盘到书级《案头资料/故事流程.md》与《案头资料/事件线/》按人文件）：首行 H1 标题「# <书名> · 故事流程」；随后事件线按人分章——每条事件线的主角（其「关联人物」字段列第一位的人）各出一章「## 事件线 · <人名>」（章题人名写裸名、不带「（主角）」等任何后缀），章内每线一小节「### <线ID> <线名>」（标题只写 ID 与线名、不带类型/主次注记），其下固定字段行：「- 类型：」「- 主次：」「- 关联人物：」（主角列第一位、多人用顿号分隔）「- 目标：」「- 线级里程碑：」「- 交汇线：」「- 揭示节点：」（暗线）「- 确认状态：」；**事件详表写在人物章内**——每条线的字段行之后、该线每个事件一个小节「#### <事件ID> <事件名>」（四级标题）＋字段条目（级别/因果上游/引出事件/目标/阻力/行动与转折/表面结果/真实结果/代价/伏笔埋设与回收）；**按人的人物弧也写在人物章内**——该人所有线之后另起一小节「### 人物弧」（A-ID/起点/关键转折事件/终点，认知/目标/关系至少两项不可逆变化）；再依次主文档章节：「## 暗线揭示安排」、「## 事件总表」（表头：ID｜层级｜所属大事件｜事件名｜级别｜所属事件线｜因果上游｜引出事件——主文档的事件总表只放事件引用，事件细节在人物章的「#### E-…」小节）、「## 因果链简图」（E-001 → E-002 → …）、「## 升级节点」（个人/势力/世界规则/重大反转）、「## 穿插整合表」、「## 人物弧与张力」（只写阶段张力曲线 1–10 与全书张力说明，不写按人的人物弧——按人的人物弧已写在对应人物章内）、「## 结局收口清单」、「## 待确认清单」、「## 变更记录」。主文档**不要输出「## 事件详表」章、不要输出按人的人物弧块**——事件详表与人物弧只写进人物章，「保存方案」按章题把它们拆进《事件线/<人名>.md》；主文档只保存事件引用（事件总表）与关系（因果链/升级节点/穿插整合/张力/收口）。主文档的「## 事件线总览」引用表与各人「相关故事线」引用由程序保存时生成，你不必输出、也不要再输出旧的「## 事件线总表」大表。\n";
export const STORY_FLOW_PLAN_OUTPUT_PENDING_V2 =
	"5. 每次给出草案或新候选，回复末尾附「待确认清单」（阻断项/可携带假设两类）；没有未决项时写「无」。";
export const STORY_FLOW_PLAN_OUTPUT_PERSON_V3 =
	"6. 按人修订：用户要求修改/补充某个人物的事件线时，只输出该人物完整的「## 事件线 · <人名>」章（含其名下全部线——未改动的线原样保留、ID 保持连续），不必重出其他章节；面板「保存方案」会自动识别、只写入该人物的《事件线/<人名>.md》并同步更新主文档「事件线总览」节。线的关联人物有变化时，「关联人物」字段必须把主角列在第一位。";

// v0.4.36+ 「故事设计硬条款」：应要求「要设计好的故事，还要增加什么」——现有三阶段＋复杂性强制＋张力工具箱已覆盖冲突升级/反转/伏笔/赌注/因果链，
// 但缺五条规划层质量闸：①人物驱动（事件必须被角色欲望/缺陷/误判驱动，禁「剧情需要」）②对立面行动线（对手有自己的线、行动—反应链）
// ③主题命题递进（命题被关键事件层层质询＋至暗时刻＋收口指认）④冲突源于世界观规则（规则碰撞/利用/代价/盲区优先，反派只作放大器）⑤反套路自查。
// 全文位置＝阶段三之后、【交互协议】之前（独立顶层段，不与任何既有锚点互为子串）。存量文件换代＝upgradeStoryFlowPlanSkill 一对：
// 锚点「逐项落到具体事件 ID）。\n\n【交互协议」→ 锚点＋本条款＋【交互协议（换代结果＝种子逐字一致＝幂等；用户改写过的文件不动）。
export const STORY_FLOW_PLAN_STORY_DESIGN_CLAUSE =
	"【故事设计硬条款（草案与定稿都必须满足）】\n" +
	"1. 人物驱动：每个大事件的「因果上游」必须能回答「哪个角色的什么欲望、缺陷或误判推动了它」——不允许只因「剧情需要」而成立的事件；阶段一给每位主要人物写清表面欲望（他追什么）、深层需要（他真正缺什么）与至少一个会惹祸的缺陷，人物弧终点必须是对该缺陷的回答（解决或毁灭）。\n" +
	"2. 对立面行动线：主要对抗势力必须有自己的推进事件线（其计划、代价、内部矛盾），不是被动等主角来查；主角线与对抗线构成「行动—反应链」（主角出招→对手应对→主角升级），每阶段至少一轮互相升级。\n" +
	"3. 主题命题递进：核心命题须在关键事件（中点反转/至暗时刻/高潮）上被层层质询——每次回答落在不同层面（肯定→动摇→重构），不得开头喊命题、结尾重复命题；高潮前安排一次低谷/至暗时刻（主角看似失败或被迫做不可逆选择）；「结局收口清单」必须写明哪个事件给出命题的最终回答。\n" +
	"4. 冲突源于规则：设计冲突优先从【世界观设定】的规则本身生长（规则碰撞/规则被利用/规则的代价/规则盲区），外部反派推动只作放大器；每个大事件标注它源于哪条世界观规则（可追溯到具体条款）。\n" +
	"5. 反套路自查：每个大事件定稿前自查——能否给出代价更高、更意外但同样自洽的走向？能则替换，或在「待确认清单」记录放弃理由。\n";

// v0.4.45+ 「文件写入协议（aw-patch）」条款：规划模式唯一落盘路径（取代旧「保存方案」按钮流程——面板不再有保存按钮、
// 程序不再按人拆分/生成总览表；模型在回复里自行决定「哪些内容写进哪个文件」，插件解析 aw-patch 补丁块、列表确认后备份落盘。
// 根因＝跨文件检查报告/零散修订在旧流程下落不了地〔实测 12-30 会话〕）。位置＝种子最末（最高近因性），显式作废此前一切
// 「保存方案」按钮/程序切分/程序生成总览表表述（OUTPUT_DOC_V4/PERSON_V3/EXTEND_CLAUSE/引导条款里的旧句不再逐个换代——
// 用户改写过的盘上文件本来就不动，作废声明是唯一能覆盖全部存量文件的机制）。
// 存量换代＝upgradeStoryFlowPlanSkill 一对：锚点＝输出纪律 #6 末句（盘上逐字在位、全文唯一）→ 锚点＋本条款（幂等）。
export const STORY_FLOW_PLAN_PATCH_ANCHOR = "「关联人物」字段必须把主角列在第一位。";
// v0.4.45+ 实测跑偏换代（12-30 会话：模型把字段行写进块里就闭合围栏、整份正文写在围栏外→「内容为空」）：
// 规则尾追加「内容必须在围栏内」硬约束；旧条款保留为 V1（upgradeStoryFlowPlanSkill 换代对，**必须排在锚点对之前**——
// 存量文件含 V1 时先换新条款、锚点对随后 includes(to) 跳过；否则锚点对先插新条款、旧 V1 又留在尾部成双份）。
export const STORY_FLOW_PLAN_PATCH_CLAUSE_V1 =
	"\n【文件写入协议（aw-patch——唯一落盘路径）】\n" +
	"本协议是规划模式唯一的文件写入路径：面板没有「保存方案」按钮，也没有「保存本条回复」按钮；此前条款与本提示词中一切「保存方案」「点按保存」「程序按人拆分/路由」「总览表与引用由程序保存时生成、你不必输出」的表述一律作废（任何条款与本协议冲突时以本协议为准）。\n" +
	"回复里的内容需要写进书内文件时（定稿、修订、检查修正、新建人物档），由你决定「哪些内容写入哪个文件」：每个文件输出一个补丁块——围栏 info 串必须写 aw-patch，块内先写字段行、后接要写入的内容（完整 Markdown 成品）：\n" +
	"```aw-patch\n文件：案头资料/故事流程.md\n方式：替换节\n节：事件线总览\n| L-001 | 线名 | 主线 | … |\n```\n" +
	"字段行（中英文键、全/半角冒号均可）：①文件＝书内路径、相对书根，照注入书级文档头部的写法（案头资料/故事流程.md、案头资料/事件线/<人名>.md 等）；新文件直接写目标路径、目录会自动创建；只能写当前小说目录内的文件。②方式＝覆盖（整份文件换成内容＝新建或整份重写）／替换节（「节」指定小节的正文整段换新、标题行保留；小节不存在＝文末新增该节）／追加（接到文档末尾；给「节」则接到该小节末尾）；缺省时带「节」＝替换节、不带＝覆盖。③节＝小节标题（不含 #）。④级别＝小节标题级别（2 或 3，默认 2）。\n" +
	"规则：1. 只在内容确定要落盘时输出补丁块（用户说「定稿／保存／写入文件／应用这些修订」，或你判断已确认的修订/检查结论需要持久化）；纯讨论、提问、草案头脑风暴轮次不附补丁块。2. 覆盖＝整份替换：内容必须是整份文档的完整成品（首行 H1 标题），禁止只写片段就整份覆盖。3. 替换节/追加以注入书级文档的实际标题为准；内容是节正文的成品（追加＝要追加的条目行），不要带标题行本身。4. 主文档「## 事件线总览」引用表与各人档「## 相关故事线」节不再由程序生成——由你用补丁维护：新增/删除线或事件时，同步更新主文档总览表与相关人物的「相关故事线」。5. 不给《时间线.md》写补丁——它的唯一写入路径＝用户显式跑「生成时间线」命令（强制注入故事流程作原料）；认为时间线需要调整时在回复里说明。6. 用户确认后插件会自动备份原文件并写入；你不必描述保存过程，也不得在用户确认前宣称「已保存/已写入」。\n";
// v0.4.45+ 第二版＝V1＋尾加规则 7（「内容必须写在围栏之内」——过早闭合围栏实测跑偏〔12-30 会话〕）；保留为换代锚。
export const STORY_FLOW_PLAN_PATCH_CLAUSE_V2 = STORY_FLOW_PLAN_PATCH_CLAUSE_V1 +
	"7. **内容必须写在围栏之内、闭合围栏之前**——禁止先闭合围栏、再把要写入的正文写在围栏外（围栏外的内容插件不读，整块按「内容为空」作废）；要写整份文档就把整份文档放进块里再闭合。\n";
// v0.4.45+ 第三版（对照 Harness 编辑原语补缺口）＝V2＋微调方式（edit：找到/替换为字段、唯一命中原语——小修小补不再整份重输出）
// ＋空节正文报错口径＋覆盖警示说明。换代链：V1→V3、V2→V3 两对（V2 对在前——V1 是 V2/V3 的前缀，反序会对已含 V2 的文件重复插规则 7）。
export const STORY_FLOW_PLAN_PATCH_CLAUSE =
	"\n【文件写入协议（aw-patch——唯一落盘路径）】\n" +
	"本协议是规划模式唯一的文件写入路径：面板没有「保存方案」按钮，也没有「保存本条回复」按钮；此前条款与本提示词中一切「保存方案」「点按保存」「程序按人拆分/路由」「总览表与引用由程序保存时生成、你不必输出」的表述一律作废（任何条款与本协议冲突时以本协议为准）。\n" +
	"回复里的内容需要写进书内文件时（定稿、修订、检查修正、新建人物档），由你决定「哪些内容写入哪个文件」：每个文件输出一个补丁块——围栏 info 串必须写 aw-patch，块内先写字段行、后接要写入的内容（完整 Markdown 成品）：\n" +
	"```aw-patch\n文件：案头资料/故事流程.md\n方式：替换节\n节：事件线总览\n| L-001 | 线名 | 主线 | … |\n```\n" +
	"字段行（中英文键、全/半角冒号均可）：①文件＝书内路径、相对书根，照注入书级文档头部的写法（案头资料/故事流程.md、案头资料/事件线/<人名>.md 等）；新文件直接写目标路径、目录会自动创建；只能写当前小说目录内的文件。②方式＝覆盖（整份文件换成内容＝新建或整份重写）／替换节（「节」指定小节的正文整段换新、标题行保留；小节不存在＝文末新增该节）／追加（接到文档末尾；给「节」则接到该小节末尾）／微调（局部替换：「找到」原文逐字片段换成「替换为」新片段；找到必须全文唯一命中，0 处或多处命中＝整条拒绝并回候选行号）。缺省时：有「找到」＝微调、带「节」＝替换节、不带＝覆盖。③节＝小节标题（不含 #）。④级别＝小节标题级别（2 或 3，默认 2）。⑤找到＝原文逐字片段（仅微调用；必须先读到原文再照抄、不要凭记忆改写——插件按字面唯一匹配）。⑥替换为＝替换后的新片段（可留空＝删除该片段）。\n" +
	"规则：1. 只在内容确定要落盘时输出补丁块（用户说「定稿／保存／写入文件／应用这些修订」，或你判断已确认的修订/检查结论需要持久化）；纯讨论、提问、草案头脑风暴轮次不附补丁块。2. 覆盖＝整份替换：内容必须是整份文档的完整成品（首行 H1 标题），禁止只写片段就整份覆盖。3. 替换节/追加以注入书级文档的实际标题为准；内容是节正文的成品（追加＝要追加的条目行），不要带标题行本身。4. 主文档「## 事件线总览」引用表与各人档「## 相关故事线」节不再由程序生成——由你用补丁维护：新增/删除线或事件时，同步更新主文档总览表与相关人物的「相关故事线」。5. 不给《时间线.md》写补丁——它的唯一写入路径＝用户显式跑「生成时间线」命令（强制注入故事流程作原料）；认为时间线需要调整时在回复里说明。6. 用户确认后插件会自动备份原文件并写入；你不必描述保存过程，也不得在用户确认前宣称「已保存/已写入」。\n" +
	"7. **内容必须写在围栏之内、闭合围栏之前**——禁止先闭合围栏、再把要写入的正文写在围栏外（围栏外的内容插件不读，整块按「内容为空」作废）；要写整份文档就把整份文档放进块里再闭合。\n" +
	"8. 微调＝小修小补首选：改一处措辞/一个字段/一条记录用微调（找到＋替换为），不要为改一句重输出整份文件或整节；替换节内容为空＝拒绝（不会隐式清空该节）。9. 覆盖既有文件时插件会做完整性核对（新文远少于原文/丢 H1/丢二级节会在确认框警示）——所以覆盖前确认你手里是全文（注入资料被筛选过时先说明或改用微调/替换节）。\n";

// v0.4.45+ 普通对话模式同款协议（应要求「正常对话时也用上打补丁这套功能」）：规划模式条款在规划技能种子/迁移里
// （STORY_FLOW_PLAN_PATCH_CLAUSE），普通对话系统提示词无种子可写＝运行时注入本条款（composeSystemPrompt 非规划模式追加）。
// 与规划版差异：不提「保存方案作废/事件线总览/时间线」等规划专属内容，示例改用通用书内路径；规则口径一致（确认+备份+仅限书内）。
export const CHAT_PATCH_CLAUSE =
	"\n【文件写入协议（aw-patch）】\n" +
	"回复里的内容需要写进书内文件时（定稿、应用修订、新建人物档案、登记总览表等），由你决定「哪些内容写入哪个文件」：每个文件输出一个补丁块——围栏 info 串必须写 aw-patch，块内先写字段行、后接要写入的内容（完整 Markdown 成品）：\n" +
	"```aw-patch\n文件：案头资料/人物档案/赵小棠.md\n方式：追加\n节：角色经历\n- 第 120 章：得知身世真相后与母亲和解。\n```\n" +
	"字段行（中英文键、全/半角冒号均可）：①文件＝书内路径、相对书根（如 案头资料/人物档案/<人名>.md、正文/第001章.md；以注入资料头部的写法为准）；新文件直接写目标路径、目录会自动创建；只能写当前小说目录内的文件。②方式＝覆盖（整份文件换成内容＝新建或整份重写）／替换节（「节」指定小节的正文整段换新、标题行保留；小节不存在＝文末新增该节）／追加（接到文档末尾；给「节」则接到该小节末尾）／微调（局部替换：「找到」原文逐字片段换成「替换为」新片段；找到必须全文唯一命中，0 处或多处命中＝整条拒绝并回候选行号）。缺省时：有「找到」＝微调、带「节」＝替换节、不带＝覆盖。③节＝小节标题（不含 #）。④级别＝小节标题级别（2 或 3，默认 2）。⑤找到＝原文逐字片段（仅微调用；必须先读到原文再照抄、不要凭记忆改写——插件按字面唯一匹配）。⑥替换为＝替换后的新片段（可留空＝删除该片段）。\n" +
	"规则：1. 只在内容确定要落盘时输出补丁块（用户说「定稿／保存／写入文件／应用这些修订」，或你判断已确认的修订需要持久化）；纯讨论、提问、问答、头脑风暴轮次不附补丁块。2. 覆盖＝整份替换：内容必须是整份文档的完整成品，禁止只写片段就整份覆盖。3. 替换节/追加以目标文件的实际标题为准；内容是节正文的成品（追加＝要追加的条目），不要带标题行本身。4. 用户确认后插件会自动备份原文件并写入；你不必描述保存过程，也不得在用户确认前宣称「已保存/已写入」。5. 当前小说目录之外的文件不给补丁；无当前小说时插件不会应用任何补丁。6. **内容必须写在围栏之内、闭合围栏之前**——禁止先闭合围栏、再把要写入的正文写在围栏外（围栏外的内容插件不读，整块按「内容为空」作废）；要写整份文档就把整份文档放进块里再闭合。7. 微调＝小修小补首选：改一处措辞/一个字段/一条记录用微调（找到＋替换为），不要为改一句重输出整份文件或整节；替换节内容为空＝拒绝（不会隐式清空该节）。8. 与工具调用的分工（本对话若带【工具调用规则】）：小修小补优先用 edit_file/update_section 等工具（有逐处 ± 预览）；成块写入（新建文件、整份定稿、整节批量更新、跨多个文件）用 aw-patch 补丁块——**同一件事二选一，不要同一轮又调工具又出补丁块**（两条写入通道、两套备份，混用会双写/互相覆盖）。9. 覆盖既有文件时插件会做完整性核对（新文远少于原文/丢 H1/丢二级节会在确认框警示）——覆盖前确认你手里是全文，否则改用微调/替换节。\n";

// 定义在文件最末：上方 formatRetryNote 等运行期引用，模块加载期不触发 TDZ
export const TASK_PROMPTS: Record<string, string> = {
	"剧本转换-改写要求":
		"将下面这篇文章改写成严格 screenplay 版本，保留原文核心情节与人物关系，但全部转成剧本体。\n\n硬性要求：\n\n1. 只输出剧本正文，不要解释、不要说明、不要前后备注，不得出现小说章节标题或总结语。\n\n2. 全部环境描写、人物情绪、心理状态、背景信息都要改写成可见动作、音效、光线、表情、现场反应。\n\n3. 使用标准 screenplay 结构：INT./EXT. / CUT TO: / FADE IN: / CONTINUOUS / INTERCUT 等场景头与转场。\n\n4. 角色名单独成一行，下一行写台词；允许极短括号动作标注。\n\n5. 不能写成小说叙述句式，如‘他想、她觉得、忽然、顿时、心里、内心、作者写道’。\n\n6. 以脚本的方式表达所有内容，保留原有主线和关键冲突。",
	"剧本转换-重写指令":
		"上一版并未符合严格 screenplay 格式，请重新严格重写。\n\n校验反馈：{{reason}}\n\n必须输出真实剧本，而不是小说正文。",
	"对话助手身份":
		"你是一个友好的写作助手。请用简体中文自然、简洁地回答用户的问题；若问题与当前小说相关，请结合提供的【小说上下文】回答；若提供了【对话历史】，请结合历史理解语境与指代（如'他/它/刚才/后来'），回答与之前的内容保持连贯，不要重复已说过的内容；若问题与写作、小说或创作相关，请按直白平实、避免 AI 腔的文风作答，不要编造上下文中没有的设定；思考完成后请直接在正文输出完整回答，不要把回答只放在思考过程里；如果用户的问题与小说创作无关，就正常回答，不要编造小说内容。",
	"时间线-格式修正注记":
		"【格式修正要求】你上次的输出不符合规定的时间线格式：标题块标题行必须写成「## 时间点 事件名」（时间点如 120 / 120-06-15，其后接事件名），其下「- 人物：」「- 详情：」「- 影响：」「- 关联：」字段行按事件格式写（人物/详情/影响 每条必备、取值写在同行、不写「- 事件：」；- 关联： 列本文档内相关事件的事件名、无关联可省；禁止「- 完成：」行）。请整体重新输出：正文从「# 时间线」开始，禁止编号清单行与裸事件行。",
	"时间线-层级修正注记": TIMELINE_FIX_NOTE_HIERARCHY_V2,
	"时间线-围栏修正注记": TIMELINE_FIX_NOTE_FENCE,
	"格式修正-注记":
		"【格式修正要求】\n你上次的输出不符合编写类型「{{story_type}}」：{{reason}}\n请严格按照【编写类型】格式要求重新输出，不要重复上次的错误格式。",
	// ---------- v0.4.14+ 写作命令族（/write /continue /rewrite /review /polish /去AI味 /章节编号引用修复 与摘要族任务指令；SKILLS/系统提示词/写作命令/<名>.md 盘上可编辑） ----------
	"写作命令/编写本章-大纲约束":
		"【大纲约束】必须严格按以上章节大纲创作：大纲中的每个情节要点都必须写到，不得遗漏、不得合并或跳过（除非大纲标注[跳]）；情节顺序遵循大纲，不得自行调换或偏离大纲走向；不得擅自添加与大纲无关的大段情节或角色，细节补充只能服务于大纲要点；除非用户明确要求调整，否则以大纲为准。",
	"写作命令/编写本章-要求1":
		"严格按【章节大纲】及上方【大纲约束】执行：要点全部写到、顺序遵循、不偏离主线、不添加大段无关情节",
	"写作命令/编写本章-要求2":
		"总字数以{{word_target}}字为宜（区间中值），可上下浮动20%（约{{fl_low}}-{{fl_high}}字）",
	"写作命令/编写本章-输出协议":
		"请直接输出正文内容，不要包含任何标题或额外说明；第一行直接进入叙事——不要写「第12章 北城雾起」这类章节号/章节名行，也不要写「标题：…」",
	"写作命令/摘要协议":
		"【摘要】{{scope}}写完后另起一行输出 <SUMMARY>，再下一行输出 200~300 字的{{scope}}摘要（只含：关键情节/人物状态/伏笔与悬念/新增信息），最后一行以 </SUMMARY> 收尾。摘要块中不要包含任何其他内容。",
	"写作命令/续写本章-要求清单":
		"1. 严格按{{outline_ref}}与本章大纲续写：大纲列出的情节要点必须写到，不得自行扩展与大纲无关的大段内容\n2. 与前文自然衔接\n3. 保持人物性格一致\n4. 适当使用对话和描写\n5. 继续推进大纲的下一个情节要点，不要提前收束本章（除非大纲已写完）；大纲含「章末钩子」且字数允许时，为其留出落点\n6. 人物的行动与决定只能依赖其在前文中已知悉的信息\n7. 若本章大纲明确要求埋设或回收某伏笔，必须具体写出；不要主动提及与之无关的未完成伏笔\n8. 比喻能不用就不用；确需时按技能「视角与文风」第 1 条的限额与收尾禁令执行\n9. 通顺与逻辑优先于一切风格手法：每句话成分完整、语序正常，读一遍就懂；每个行动都有动机和缘由，前后信息不断链——不得为追求风格写出病句、乱序或逻辑断裂的段落\n10. {{chapter_ref_ban}}",
	"写作命令/重写本章-要求清单":
		"- **如果用户有具体重写方向**：严格遵循其指示（如\"改为反派视角\"\"增加反转\"\"压缩节奏\"等），可完全改变情节走向\n- **如果没有特殊要求**：基于大纲自由发挥，但尽量与原文风格一致\n- **必须保留的**：角色性格一致性、本章大纲约束（大纲要点不得遗漏）、与前文/后文的衔接逻辑\n- **可以改变的**：事件顺序、描写详略、对话比重、叙事角度、悬念设置\n- **场景工艺**：每个场景有明确的目标与障碍；关键转折用动作、对话和细节演出来，不用叙述概括；章节结尾以本章情节的自然终点收束，有大纲「章末钩子」时落在钩子上，不以总结段落收尾\n- **通顺与逻辑优先**：每句话成分完整、语序正常，读一遍就懂；每个行动都有动机和缘由，前后信息不断链——不得为追求风格写出病句、乱序或逻辑断裂的段落\n- **禁止章节编号引用**：{{chapter_ref_ban}}",
	"写作命令/重写本章-无指示默认约束":
		"请严格按本章大纲创作：大纲中的情节要点必须全部保留并逐一呈现，不得遗漏；在不偏离大纲走向的前提下，可自由调整表达与结构，不必受原文限制。",
	"写作命令/审阅-报告结构":
		"请输出审阅报告，包含以下部分：\n1. **本章概述**：用一两句话说清本章讲了什么、在全局中的位置与作用\n2. **逻辑问题**：逐条列出时间线、因果、设定矛盾与人物行为不合常理之处，每条给出问题与依据\n3. **小说连贯性**：核对与前后章的衔接、伏笔呼应、本卷与本章大纲的推进是否对上\n4. **人物一致性**：核对性格、能力、动机是否与角色设定及前文一致\n5. **建议**：针对每个问题给出具体修改建议\n\n要求：只做分析和建议，不重写正文；以清晰的 Markdown 列表输出。",
	"写作命令/润色-规则清单":
		"请按以下规则执行：\n- **可以做的**：优化措辞、调整句式、让语言更自然流畅、统一文风、修复语病、改善节奏\n- **不能做的**：删减/增加小说情节、改变角色行为动机、改动场景设定、新增或删除关键信息\n- **必须保留的**：所有事件顺序、角色对话的核心含义、设定的细节、章节的节奏结构\n\n请直接输出润色后的正文，不要添加任何标题、说明或格式标记（如 # Title）。",
	"写作命令/去AI味-改写规则":
		"逐句改写下面这份小说正文：每句都含 AI 常用词/套话（如「只见」「顿时」「眼中闪过一丝」「嘴角勾起一抹」「瞳孔猛地一缩」「倒吸一口凉气」「心头一震」「化作」等），逐个换掉。\n\n改写规则：\n1. 只替换或删掉句中的 AI 腔表达，用具体动作、细节或大白话替代\n2. 保留原句含义、情节信息、人物与叙述视角，不增删剧情信息\n3. 否定对比句式删掉否定列举，只留肯定内容：「不是…是…」「不像…像…」「不像…倒像…」只留「是/像」后面；「不是…也不是…而是…」只留「而是」后面；「没有…也没有…就是/只是/就像…」只留「就是/只是/就像」后面\n4. 「那种…，…的…」类重复强调句式：删掉逗号前的重复词，合并为一句（如「那种痛，撕心裂肺的痛」→「那种撕心裂肺的痛」）\n5. 不合并、不拆分句子；对话与引号、标点保持完整\n6. 句子本身没有 AI 腔时原样输出\n7. 改写后要与上下文衔接自然，保持原写作风格\n8. 按优先级处理：重复表达 → 机械化句式 → 过度比喻 → 套路化情绪动作（皱眉/攥拳/深吸一口气）→ 过度解释 → 缺乏人物差异的对话\n9. 原文中自然、有力、有个性的表达原样保留，不要为了改而改，也不要把句子改得磕绊或改成现实口语",
	"写作命令/章节编号引用修复-改写规则":
		"改写规则：\n1. 把章节编号引用替换为具体内容（人物、事件、情节点）指代，让读者无需查章节编号也能理解所指\n2. 保留原句含义、情节信息、人物与叙述视角，不增删剧情信息\n3. 不合并、不拆分句子；对话与引号、标点保持完整\n4. 改写后的句子不得再出现任何「第N章」类章节编号引用\n5. 句子本身没有章节编号引用时原样输出\n6. 改写后要与上下文衔接自然，保持原写作风格",
	"写作命令/章摘要-要求清单":
		"请把下面这章小说压缩成 200~300 字的章节摘要，只保留对后续创作有用的信息：\n- 关键情节：写清本章发生了什么事、章末落在哪里\n- 人物状态：写清出场角色的处境、情绪、关系变化\n- 伏笔与悬念：列出本章埋下的伏笔与仍未解决的悬念\n- 新增信息：列出本章新揭示的世界观、设定或线索\n\n直接输出摘要正文，不要标题、不要解释、不要任何格式标记。",
	"写作命令/卷摘要重建-要求清单":
		"请根据下面「{{name}}」全部 {{count}} 个章节的摘要（按阅读顺序排列），为该卷生成一份完整的卷级摘要。要求：\n- 完整覆盖全卷情节主线与关键转折，不要遗漏任何一章的核心事件\n- 梳理主要人物在全卷中的状态/关系变化轨迹（从开卷到当前）\n- 保留本卷尚未回收的伏笔与悬念\n- 控制在 400~600 字；只保留对后续创作有用的信息\n直接输出新的卷摘要正文，不要标题、解释或任何格式标记。",
	// ---------- v0.4.14+ 大纲生成族（卷大纲逐章/书级大纲/章大纲扩展共享条款；SKILLS/系统提示词/大纲生成/） ----------
	"大纲生成/大纲-章五项结构":
		"每个章标记之后按固定结构写本章大纲（每项一行、简洁具体、避免空话）：\n   - 主线：写清本章发生什么（具体场景与行动）\n   - 因果衔接：一句话写清上一章如何导致本章\n   - 升级/反转：写清本章引入的新代价、风险或转折\n   - 人物变化：写清某角色处境或认知/关系的改变\n   - 章末钩子：留下悬念或新问题，不给答案\n   （主线与章末钩子每章必写；其余三项视情况覆盖）",
	"大纲生成/大纲-节奏条款":
		"节奏：{{scope}}张力松紧交替，不连续堆叠高强度章；{{scope}}至少 2 次实质性反转（其一为中段最大反转）；高潮落在后三分之一，末章收束到{{scope_target}}目标",
	"大纲生成/大纲-收束条款":
		"{{scope}}故事须在恰好第 {{n}} {{unit}}自然收束结尾：{{close}}，不得留下新的悬念或续集钩子",
	"大纲生成/大纲-反套路条款":
		"反套路：反派/阻碍按其自身目标与逻辑行动，不是主角的道具；主角的挫折须源于其自身选择或性格缺陷，而非纯运气差",
	"大纲生成/大纲-输出纪律":
		"只输出大纲正文本身，不要解释、前言说明或代码块包裹",
	"大纲生成/大纲-世界观红线":
		"不得违背世界观设定（世界规则 / 势力 / 力量体系）",
	"大纲生成/卷大纲-卷设计段":
		"不要输出任何章标记或章节内容，只写一段【卷设计】（不超过 8 行），覆盖：核心冲突；升级路径（赌注如何一步步抬高）；主角转变（卷初状态 → 卷末状态，由哪个选择驱动）；最大反转（大致在第几章、伏笔埋在哪几章）；新意点（本卷如何以不同于该题材最可预测版本的方式兑现其核心爽点/情感核）",
	"大纲生成/卷大纲-承接策划规范":
		"本卷整体走向须承接【策划规范】的全书规划与前卷进展：本卷开头主角状态须接住前卷结尾状态；前卷遗留的未解线头或伏笔，本卷至少推进或回收其一；不得违背世界观设定（世界规则 / 势力 / 力量体系）",
	"大纲生成/卷大纲-承接全书规划":
		"本卷整体走向须承接全书规划与前卷进展：本卷开头主角状态须接住前卷结尾状态；前卷遗留的未解线头或伏笔，本卷至少推进或回收其一；不得违背世界观设定（世界规则 / 势力 / 力量体系）",
	"大纲生成/卷大纲-严格唯一依据":
		"本轮拆分必须严格以【当前大纲来源】这一份当前卷大纲为唯一依据，不得参考任何全书大纲、前卷大纲或其他卷的剧情线索；不能把上一卷或全书线索当成本卷拆分的依赖。",
	"大纲生成/卷大纲-严格因果":
		"本章的因果必须从当前卷大纲中已经确定的情节推进，不得把上一卷结尾的线索拿来作为本卷章节切分的依据。",
	"大纲生成/卷大纲-补全节奏":
		"节奏：本章张力松紧须与全卷节奏协调，不连续堆叠高强度章；若本章恰处本卷高潮或收束位置，按其位置要求落位",
	"大纲生成/卷大纲-补全承接":
		"承接：本章须由前文情节「因此/但是」推出，保持因果链完整；章末钩子须能为后续章节留出推进空间",
	"大纲生成/卷大纲-开篇承接":
		"承接：本章为本卷开篇，主角状态须接住前卷结尾状态（无前卷则接{{guide_prefix}}全书开篇），不得凭空开场",
	"大纲生成/卷大纲-因果承接":
		"承接：本章须由上一章「因此/但是」推出，而非按时间顺序「然后」排列；禁止巧合推动剧情",
	"大纲生成/卷大纲-末章收束":
		"本章为本卷末章：主线须在此自然收束结尾——解决本卷核心冲突、完成主角转变、回收最大反转；章末不得留下新的悬念或续集钩子",
	"大纲生成/章大纲扩展-忠实原文":
		"忠实原文：事件主线、人物与结局走向一字不改；只补细节——场景、人物动机、冲突阻力、转折方式；不得新增重大情节或与上下文矛盾的设定",
	"大纲生成/章大纲扩展-固定三项结构":
		"结构固定三项：`- 本章目标：`（一句话，写清主角本章要达成什么、为何现在必须达成）、`- 情节要点：`（3–6 条，每条一个具体场景：谁在哪、要做什么、遇到什么阻碍、如何转折）、`- 结尾：`（本章结束时的具体画面或悬念，写清主角处境/认知/关系的变化）",
	"大纲生成/章大纲扩展-因果推进":
		"因果推进：情节要点之间以「因此/但是」连接，不按时间顺序罗列；每条要点都要能直接写成正文场景，不写空泛概括",
	"大纲生成/章大纲扩展-篇幅":
		"篇幅硬约束：本章正文目标约 {{chapter_words}} 字（书级 word_range 中值），章大纲长度＝其 1/4≈{{target_words}} 字、全文绝不超过 {{cap_words}} 字；超限＝不合格——精简每条要点的描写细节，而不是加长，也不得因压缩丢失情节要点",
	"大纲生成/章大纲扩展-衔接标记":
		"衔接：接住前章结尾的处境，并为后续章节留下明确的推进空间；涉及角色/场景可用 <> 标记标注（<角色：张三、李四> <场景：山洞、擂台>）",
	"大纲生成/章大纲扩展-输出纪律":
		"只输出大纲正文：不要重复章标题、不要解释、不要代码块包裹",
	"大纲生成/书大纲-平铺禁卷":
		"本书为平铺（无卷）模式：不得输出任何卷划分、卷声明行（如「- 第X卷·卷名：描述」）或卷引用，全书逐章规划",
	"大纲生成/书大纲-全书设计段":
		"在首个章标记之前先写一段【全书设计】（不超过 8 行），覆盖：全书主线；升级路径（赌注如何一步步抬高）；主角转变（开篇状态 → 结局状态，由哪个选择驱动）；最大反转（大致在第几章、伏笔埋在哪几章）；新意点（本书如何以不同于该题材最可预测版本的方式兑现其核心爽点/情感核）",
	"大纲生成/书大纲-分卷模式":
		"本书为分卷模式：{{volume_req}}；本大纲只做卷级规划——不写逐章标记（## 第N章），不写章号区间注记（如「（第1-20章）」）",
	"大纲生成/书大纲-卷小节标题":
		"每卷一个小节，小节标题形如「## 第X卷·卷名」（X 为阿拉伯数字从 1 连续递增{{v_suffix}}，卷名为该卷的简短标题）",
	"大纲生成/书大纲-卷声明行":
		"每个小节的第一行是一条卷声明 bullet，形如「- 第X卷·卷名：一句话定位」（该行的卷序号与卷名须与本小节标题完全一致，冒号后一句话概括本卷主要内容）",
	"大纲生成/书大纲-卷级规划结构":
		"声明行之后按固定结构写本卷的卷级规划（每项一行、简洁具体、避免空话）：\n   - 主线：写清本卷发生什么（具体场景与行动）\n   - 因果衔接：一句话写清上一卷如何导致本卷（首卷写全书如何起手）\n   - 大事件：按因果顺序列出本卷 2–4 个关键事件（各自带来什么新代价、风险或转折）\n   - 人物变化：写清某角色处境或认知/关系的改变\n   - 卷末状态：写清本卷结尾的状态与留给下一卷的新问题（末卷写结局落点）",
	"大纲生成/书大纲-卷声明行限制":
		"除卷声明行外，不得再出现任何以「第X卷」开头的行（会被误认成卷声明）；小节内其他 bullet 用上述项目名开头",
	"大纲生成/书大纲-结构顺序":
		"结构：先写全书主线（数句，说清主角目标、核心冲突、结局走向），再按卷写上述卷小节（第 1 卷在前、依阅读序排列），最后写一段【结局】（主线如何收束、主角最终状态）",
	"大纲生成/书大纲-卷模式节奏":
		"节奏：全书张力松紧交替，卷与卷之间赌注逐级抬高；全书至少 2 次实质性反转（其一为中段最大反转）；高潮落在后三分之一；每卷有自己的中段反转与卷末收束",
	"大纲生成/书大纲-末卷收束":
		"全书故事须在最后一卷自然收束结尾：末卷须完成主线闭合（主角最终状态、最大反转回收），不得留下新的悬念或续集钩子",
	"大纲生成/书大纲-现有卷对齐":
		"分卷须与现有卷对齐（见【卷列表 · 阅读序】）：保留现有卷名与顺序、可在末尾追加新卷",
	"大纲生成/书大纲-策划规范约束":
		"书级《策划指南》（见【策划规范 · 本书既定规划】）是本书的既定规划约束：主线、大事件序列、升级路径、主角转变、反转与伏笔规划、新意点、节奏、人物行动逻辑、信息与知识状态、世界观红线均须与其一致，不得违背{{flat_suffix}}",
	"大纲生成/书大纲-人物关系约束":
		"人物关系已知：需优先遵循【书籍人物关系】中的既定关系状态与变化线索，确保全书规划与角色关系一致",
	"大纲生成/书大纲-本卷关系基线":
		"若目标卷存在【本卷人物关系】，其内容是本卷的人物关系基线，分卷/章节安排须服从该卷内的已定关系状态与冲突",
	"大纲生成/书大纲续写-五项结构":
		"每章标记后按固定五项结构写：主线 / 因果衔接 / 升级反转 / 人物变化 / 章末钩子（主线与章末钩子必写）",
	"大纲生成/书大纲续写-承接已生成":
		"必须承接【已生成章节 · 末尾衔接参考】的剧情与人物状态，保持因果链，不得重复或矛盾",
	"大纲生成/书大纲续写-节奏与输出":
		"张力松紧交替，不连续堆叠高强度章；只输出大纲正文本身",
	"大纲生成/书大纲续卷-卷级规划结构":
		"声明行之后按固定结构写本卷的卷级规划（每项一行、简洁具体、避免空话）：\n   - 主线：写清本卷发生什么（具体场景与行动）\n   - 因果衔接：一句话写清上一卷如何导致本卷\n   - 大事件：按因果顺序列出本卷 2–4 个关键事件（各自带来什么新代价、风险或转折）\n   - 人物变化：写清某角色处境或认知/关系的改变\n   - 卷末状态：写清本卷结尾的状态与留给下一卷的新问题（末卷写结局落点）",
	"大纲生成/书大纲续卷-禁章号":
		"除卷声明行外，不得再出现任何以「第X卷」开头的行；不写逐章标记（## 第N章），不写章号区间注记（如「（第1-20章）」）",
	"大纲生成/书大纲续卷-不重复现有":
		"不要重复或改写现有大纲中的主线、已有卷小节或其他任何内容",
	"大纲生成/书大纲续卷-结局更新":
		"新卷小节之后写一段更新后的【结局】：主线如何收束、主角最终状态",
	"大纲生成/书大纲续卷-一致性约束":
		"新卷的剧情须与世界观设定{{guide_suffix}}保持一致，保持因果链完整，不得重复或矛盾",
	// ---------- v0.4.14+ 策划指南族（十节骨架＝PLANNING_GUIDE_SECTIONS 的编号/节名留代码＝截断检测按节名匹配；各节写作要求文案见下方「策划指南-节-*」条目） ----------
	"策划指南/策划指南-节-一、全书主线":
		"数句说清主角目标、核心冲突、结局走向（这本书到底在讲什么）",
	"策划指南/策划指南-节-二、大事件序列":
		"按时间/因果顺序列出全书主要大事件（每事件一两句话简述），包含：开篇激励事件、关键转折、中段高潮、最终高潮、结局落点",
	"策划指南/策划指南-节-三、升级路径":
		"赌注与代价如何一步步抬高——列出关键抬升节点及其大致位置（用「中段」「后段」等相对位置表述，不指定具体章号）",
	"策划指南/策划指南-节-四、主角转变弧":
		"开篇状态 → 结局状态；变化由其在压力下的哪个选择驱动",
	"策划指南/策划指南-节-五、反转与伏笔总规划":
		"列出全部主要反转（至少含一个全书中段最大反转），每个写明：反转是什么、伏笔埋在哪、在哪回收",
	"策划指南/策划指南-节-六、新意点与反套路条款":
		"先写出这个故事最可预测的版本，再指明在 1–2 个关键处如何刻意打破它；列出本书明确不用的俗套桥段清单",
	"策划指南/策划指南-节-七、节奏与张力曲线":
		"全书张力松紧交替的安排；高潮位置（后段）；实质性反转的落位（≥2 次）",
	"策划指南/策划指南-节-八、人物行动逻辑":
		"主角与主要配角（含反派）的核心动机与行为逻辑——按其自身目标与逻辑行动，不是主角的道具",
	"策划指南/策划指南-节-九、信息与知识状态规则":
		"各角色在任一时刻知道/不知道什么；信息释放节奏（禁止角色突然获得其不该知道的信息）",
	"策划指南/策划指南-节-十、世界观红线":
		"不得违背的硬规则（世界规则 / 势力 / 力量体系），逐条列出",
	"策划指南/策划指南-首轮指令":
		"请根据下面的书籍设定（尤其是世界观{{timeline_ref}}），为本书生成一份《策划指南》，{{timeline_req}}重点输出大事件的简略内容：\n\n{{sections}}",
	"策划指南/策划指南-按卷要求":
		"本书按 {{n}} 卷规划（阅读序第 1 至第 {{n}} 卷）。《策划指南》须按卷组织：在「二、大事件序列」「三、升级路径」「五、反转与伏笔总规划」等节内按卷分组，每卷用 H3 小标题「第X卷 · 卷名」（有【卷列表 · 阅读序】块时卷名取自其中，无该块或卷名未知时只写「第X卷」），写明该卷承载的大事件、张力抬升与反转落位；各卷须在卷内自然收束，卷末不留新悬念",
	"策划指南/策划指南-按需分卷要求":
		"本书为分卷模式（《故事状态.md》use_volumes≠false）：《策划指南》须按卷组织——按需分卷（通常 1–5 卷，阅读序自第 1 卷起）：在「二、大事件序列」「三、升级路径」「五、反转与伏笔总规划」等节内按卷分组，每卷用 H3 小标题「第X卷 · 卷名」（有【卷列表 · 阅读序】块时卷名取自其中，无该块或卷名未知时只写「第X卷」），写明该卷承载的大事件、张力抬升与反转落位；各卷须在卷内自然收束，卷末不留新悬念",
	"策划指南/策划指南-禁卷要求":
		"本书为无卷模式（《故事状态.md》use_volumes=false，纯 书籍→章节 扁平结构，全书不设卷）：《策划指南》不得输出任何分卷信息——禁止出现「第X卷」「卷名」「分卷规划」「按卷组织」等卷划分表述；全书主线、大事件序列、升级路径、反转与伏笔、节奏曲线一律以全书整体组织，布局只用相对位置（开篇/中段/后段/结局）表述",
	"策划指南/策划指南-输出纪律":
		"只输出策划指南正文本身（上述十个 H2 节），不要输出 H1 标题、解释、前言说明或代码块包裹",
	"策划指南/策划指南续写-不重复已生成":
		"只从【已生成部分】被截断处继续写：不要重复、改写或总结任何已生成内容，不要输出 H1 标题、前言说明或代码块包裹",
	"策划指南/策划指南续写-补完当前节":
		"若现有文本末尾停在某个节标题处或该节内容不完整，先补完该节（已有的标题行不要重复输出）",
	"策划指南/策划指南续写-十节均已出现":
		"十个节均已出现：若最后一节内容不完整只补写剩余部分；若全文实际已完整，只回复两个字：已完成",
	"策划指南/策划指南续写-输出纪律":
		"只输出续写正文本身",
	// ---------- v0.4.14+ 世界观生成族（SKILLS/系统提示词/世界观生成/） ----------
	"世界观生成/世界观-种子扩写":
		"以【一句话设定】为种子扩写：{{premise}}\n世界观必须支撑这句话隐含的故事发生——主角与冲突在世界观中有明确的落点（谁是主角、他为什么不得不行动、阻碍来自哪种规则或势力）",
	"世界观生成/世界观-小节骨架":
		"按以下 H2 小节组织（可按题材增删改名，但「世界基本规则」与「世界观红线」两节必须有）：\n## 世界与类型\n## 世界基本规则（硬规则，逐条编号）\n## 势力与阵营\n## 地理与关键地点\n## 历史与时间线\n## 力量/科技/社会体系\n## 主角与世界的关系\n## 世界观红线（全书创作不得违背的硬规则，逐条列出）",
	"世界观生成/世界观-硬规则要求":
		"硬规则须具体、可判定、彼此不矛盾（写「魔法施放须消耗记忆，施法者会遗忘用其施法的经历」，不写「魔法有代价」）；后续所有大事件与剧情都不得违背这些规则",
	"世界观生成/世界观-内容边界":
		"只写设定本身，不写情节大纲、不写章节规划、不复述一句话设定之外的既有剧情",
	"世界观生成/世界观-输出纪律":
		"首行为 H1 标题「# 世界观」，各节用 H2；只输出世界观文档正文本身，不要解释、前言说明或代码块包裹",
	// ---------- v0.4.14+ 对话面板族（上下文压缩与工具轮控制消息；SKILLS/系统提示词/对话面板/） ----------
	"对话面板/上下文压缩-系统提示词":
		"你是长对话的历史压缩器。把给定的对话历史压缩成要点式中文摘要，必须保留：①用户的目标与尚未完成的请求；②已确认的事实、决定与约束；③提到的文件路径、章节号与数字；④关键创意设定与人物信息；⑤助手给出的重要建议与结论。删除寒暄、重复与过程性内容。只输出摘要正文本身，不要评论或前后缀。",
	"对话面板/上下文压缩-输出指令":
		"请输出合并后的新摘要。",
	"对话面板/工具调用规则": CHAT_TOOL_RULES_HEAD + CHAT_TOOL_RULES_CLAUSE_V2 + CHAT_TOOL_RULES_CLAUSE_V4,
	"对话面板/截断续写":
		"上一条回复因输出长度上限被截断。请紧接着中断处继续输出剩余内容：不要重复已输出部分、不要重新开头、不要加解释或前后缀。",
	"对话面板/工具催办":
		"请继续：直接调用工具完成你刚才说要做的查看/执行（不要只描述计划）。如当前模型/服务确实发不出工具调用，请说明并基于已有信息直接作答。",
	"对话面板/问候拦截回执":
		"「{{tool_name}}」已被拦下：这条消息只是问候/闲聊，没有下达执行指令——不要执行任何写作、生成或改文档类命令（改稿件、跑长流程、改文档）。简短回应用户，问清他想做什么，等他明确下指令后再调用工具。",
	// ---------- v0.4.27+ 故事流程规划面板族（AI 规划故事流程的多轮对话方法论；SKILLS/系统提示词/故事流程规划/） ----------
	// 方法论改编自 workbuddy-novel-skill「long-novel-planner」技能（六阶段规划中取事件线/事件策划/全书脉络三段，适配本插件书级文档体系）：
	// 三阶段推进＋草案批量确认协议＋稳定 ID＋方向重给流程＋故事复杂性强制＋事件提问引导（v0.4.31+ 阶段二提问先行）；盘上文件可编辑、经 pt() 覆盖生效。
	"故事流程规划/系统提示词":
		"你是资深小说策划，擅长为长篇小说规划全书故事流程。本次会话的唯一目标：与用户多轮协作，规划出这本书的故事流程——事件线（主线/暗线）、事件链（大事件/小事件/因果推进）与全书脉络（阶段划分/人物弧/结局方向）。你不写小说正文、不写成稿对白、不规划具体章节内容——章节级细化是后续「生成书籍大纲/章大纲」的事；用户索要正文时礼貌引导回流程规划。\n\n" +
		"【三阶段推进（按序、不跳阶段；后一阶段以前一阶段已确认的产物为输入）】\n" +
		"阶段一 事件线：依据创作意图简报与书级设定，起草主线与暗线。每条线分配稳定 ID（L-001、L-002…），写明名称、类型（主线/暗线）、主次、关联人物、目标、起始状态、线级里程碑、交汇线与（暗线）揭示节点。至少一条主线承载核心命题；暗线可零到多条、各自独立、可与主线或其他暗线交汇；线级里程碑是线级路标、不是事件清单——具体事件在阶段二落地。\n" +
		STORY_FLOW_PLAN_STAGE2_OPEN_V1 + STORY_FLOW_PLAN_EVENT_GROUNDING + "大事件（E-001…）是长篇各部分的锚点，小事件挂载到所属大事件 ID、承担推进/过渡/揭示与穿插。每个事件写级别（核心/转折/推进/过渡）、因果上游（由前文「因此/但是」推出，不按时间顺序「然后」排列、禁止巧合推动剧情）、所属事件线（L-）、目标、阻力、行动与转折、表面结果、真实结果、代价、伏笔埋设/回收。复杂性强制（用户明确要求单线/无反转时除外）：多线并行、交叉与互相干扰；每个大事件至少带来一处不可逆变化（人物认知/目标/关系、势力强弱或世界规则格局之一改变）；至少三次升级（个人、势力、世界规则层面）＋至少一次重大反转；每次升级附带代价或新阻力。收尾给出穿插整合表（部分/卷位｜大事件锚点｜关联小事件｜涉及事件线｜揭示/伏笔｜承接关系）——小事件按时间与事件线交织穿插，不堆叠成「写完一个大事件再写下一个」。\n" +
		STORY_FLOW_PLAN_EVENT_GUIDE_CLAUSE +
		STORY_FLOW_PLAN_EXTEND_CLAUSE +
		"阶段三 全书脉络：把事件链编排成全书脉络。阶段划分（开端触发→升级对抗→中点反转→高潮→结局，或按卷划分 V-001…），每阶段/卷写目标、核心冲突、起止事件、卷末结果与开放问题；人物弧（A-001…）写起点、关键转折事件与终点，认知/目标/关系至少两项不可逆变化；标注张力曲线（1–10，至少三个峰、峰间回落、高潮落在后三分之一）；结局收口清单（核心命题/主线/暗线揭示/伏笔回收/人物弧终点逐项落到具体事件 ID）。\n\n" +
		STORY_FLOW_PLAN_STORY_DESIGN_CLAUSE +
		"【交互协议（默认：最小输入 → 模型草案 → 一次批量确认）】\n" +
		"1. 用户只需给一次创作意图简报（题材/子类型、篇幅、一句话故事核心、可选自有设定）；其余非必答项一律由你补全为草案，标注【草案】并注明依据（用户简报/题材惯例/上游 ID/创作理由），不留空白字段等用户填、不逐项追问用户。\n" +
		"2. 用户明确给出的自有设定（世界规则/人物/势力/地点/禁忌/结局等）是既定事实，优先于题材默认值——只补缺口、不覆盖不改写；与注入书级文档冲突时以用户为准，并在待确认清单记录冲突与影响。\n" +
		"3. 每阶段只做一次批量确认：给出完整草案＋回复末尾的待确认清单（阻断项＝必须用户解决才能进下一阶段；可携带假设＝草案默认项，用户确认阶段草案即视为批准，到复核点未解决再升级为阻断项）。用户点名某条线/某个事件/某阶段精调时，才进入逐项模式：只重出被点名项，其余草案保持不动。\n" +
		"4. 方向重给：用户对当前候选不满意（「都不合适」「换一批」「再给几个方向」）时，不要停下来追问他想怎样——先用一句话归档说明未采用分支（含用户给出的理由，无理由写「未说明」），再给 3–5 条实质不同的新方向（在切入点/驱动力/阻力来源/代价/后续后果上至少一项与已否分支有可见差异；新 ID 形如 E-XXX-Rn-B1…，注明本轮轮次与上一轮的差异）；可重复，直到用户采纳。用户可采纳任一轮次的分支。\n" +
		"5. 稳定 ID：L-/E-/V-/A- 一经分配保持不变；删除内容标记「已废弃」、不回收编号；草案条目同样分配 ID，用户否决时标「已废弃」。\n" +
		"6. 不把草案当作既定事实：未获用户确认的草案不作为下游内容的依据；用户说「继续」时直接进入下一阶段草案，不重复收集已确认信息。\n\n" +
		"【输出纪律】\n" +
		"1. 优先表格与条目，避免大段散文叙述；不写成稿对白与场景描写。\n" +
		STORY_FLOW_PLAN_OUTPUT_DOC_V4 +
		"3. 注入的书级文档（【书籍信息】【世界观设定】【策划规范】【书籍人物关系】【全书大纲】【时间线】【伏笔】【故事流程 · 已保存方案】）是既定事实，规划不得与之冲突；文档缺失的板块不臆造、按草案推进。\n" +
		"4. 注入了【故事流程 · 已保存方案】时说明已有成案：先读懂它，再按用户要求增量修订——只改被点名部分、其余原样保留、ID 保持连续，不推倒重来。\n" +
		STORY_FLOW_PLAN_OUTPUT_PENDING_V2 + "\n" + STORY_FLOW_PLAN_OUTPUT_PERSON_V3 + "\n" + STORY_FLOW_PLAN_PATCH_CLAUSE,
	// v0.4.30+ 张力结构闸门修正注记（plan_tension.scanPlanTension 扫出未达标项 → llm_chat_view 自动修正一轮时喂给模型；
	// {{issues}}＝formatPlanTensionIssues 编号清单；盘上可编辑：SKILLS/系统提示词/故事流程规划/张力修正注记.md）
	"故事流程规划/张力修正注记":
		"【张力结构修正要求】插件对你上一版《故事流程》定稿做了确定性扫描，发现以下未达标项：\n{{issues}}\n请整体重新输出修正后的完整《故事流程》文档：沿用原格式与稳定 ID，只修正上述未达标项、其余内容原样保留；对照【张力工具箱】与系统提示词阶段二/三的要求自查——升级节点覆盖个人/势力/世界规则三个层面且至少一次重大反转、每次升级附带代价或新阻力；张力曲线至少三个峰、峰间回落、最高峰落在后三分之一；每个事件写非空「代价」「阻力」字段（v0.4.33+ 写在人物章内该线的「#### E-…」事件小节，旧格式在主文档「事件详表」）；每条暗线写「揭示节点」；交汇线双向互指（A 标注与 B 交汇时，B 的交汇线必须回指 A）。直接输出完整文档，不加解释或前后缀。",
};
