/**
 * v0.4.29+ 事件线按人拆分文档：纯模块（零 Obsidian 依赖、node 可测）。
 *
 * 背景：事件线（主线/暗线）原先与事件链/人物弧/结局收口混在一份《故事流程.md》里——
 * 「以人为单位编辑他的故事线」没法聚焦，全量注入也挤占上下文窗口（v0.4.28 相关性筛选按 H2 条目切，
 * 人物档案混在事件文档里筛不干净）。v0.4.29+ 按人拆分：
 *  - 《案头资料/事件线/<人名>.md》：一人一档，存其名下（＝关联人物列第一位的主角）事件线全文；
 *    每线一节 H2「## <线ID> <线名>」＋字段行（类型/主次/关联人物/目标/线级里程碑/交汇线/揭示节点/确认状态）；
 *    v0.4.33+「彻底分工」：事件详表（线下「#### E-…」事件小节）与按人的人物弧也写在人物章内、随章拆进人物档；
 *  - 《故事流程.md》主文档：事件线总览节＝程序生成的引用表（线ID｜线名｜类型｜主角｜人物文件链接｜确认状态），
 *    其余章节只保存**事件引用与关系**（事件总表/暗线揭示安排/因果链简图/升级节点/穿插整合表/人物弧与张力〔仅张力曲线〕/结局收口清单）；
 *    v0.4.33+ 不再存事件详表与按人人物理弧（移入人物档）；「事件详表」旧节兼容保留（scanEventFields 两处都扫）；
 *  - 一线关联多人时归主角档，其他关联人物的档追加「## 相关故事线」引用节（wikilink 锚到主角档的线节）。
 *
 * 生成方式：规划模式输出纪律要求定稿的事件线按人分章「## 事件线 · <人名>」（每线「### <线ID> <线名>」＋字段行），
 * 「保存方案」按标题确定性切分（比解析大表稳）：每人章→对应人物档；其余章节→主文档；总览表与引用节由程序反向生成。
 * v0.4.35+ 切分容错（本地模型实测跑偏形态兜底，「每次保存都按事件相关人物路由」）：
 *  - 人物章题宽容匹配：H1–H4 级、「事件线 · <人名>」/「<人名> · 事件线」倒装词序（·/・/：/: 分隔）都认；
 *  - 选择性拆围栏：整章被 ```markdown 代码块包裹（模型「每人一个代码块」形态）时，仅当围栏区域同时含
 *    可信人名的章题与 L-/E-/S- 线题才移除围栏标记（ASCII 张力曲线/占位符示例围栏不动）；未闭合围栏按到文末处理；
 *  - 章内标题级别归一化：线题非 ### 级时章内标题整体平移回规范形态（下游解析零改动）；
 *  - 孤儿线节路由：无人物章包裹的「## L-…」节按「关联人物」首位可信人名归入对应人物章（合成规范章）。
 * 智能识别两种保存（detectStoryFlowSaveMode）：回复含完整定稿标记（人物弧与张力/结局收口清单——只有整份定稿才带这两个重章节；
 * v0.4.33+ 事件总表/事件详表不再作标记：扩展/按人修订轮会合法携带事件总表更新事件引用）＝整份拆分写全部人物档＋主文档；
 * 只含人物章＝按人修订/扩展轮（只写该人物档＋主文档原位更新总览节与回复携带的关系章节）。
 *
 * 注入：全部人物档合成一个【事件线 · 按人】块（buildMergedPersonBlock，每人＝一个 H2 节），
 * 复用 plan_relevance 的相关性筛选——消息点名某人时该人节命中标题保留（+3），其余折叠进【条目目录】。
 */

/** 故事线文件夹名（书级《案头资料/事件线/》）：写字台树自动显示案头资料下任意子文件夹（globalFolders 扫描），无需注册 */
export const STORYLINE_FOLDER_NAME = "事件线";

/** 人物档 H1 模板：「# 沈潮 · 事件线」 */
export const personFileHeading = (name: string): string => `# ${name} · 事件线`;

/** 人物章标题（v0.4.35+ 宽容匹配）：H1–H4 级、「事件线 · <人名>」与「<人名> · 事件线」两种词序都认
 *  （·/・/：/: 分隔；词序二「事件线」后允许括号注记——「## 戊 · 事件线（配角）」）。
 *  ——实测本地模型会把人物章写成 H1 倒装「# 陈辛培 · 事件线」且整章包在 ```markdown 围栏里，
 *  旧正则只认 H2「## 事件线 · <人名>」→ 判不出人物章 → 落 plain 整份覆盖主文档。人名捕获后剥括号注记与加粗记号。 */
const PERSON_CHAPTER_RE = /^#{1,4}\s*(?:事件线\s*[·・:：]\s*(\S.*?)|(\S+?)\s*[·・:：]\s*事件线(?:\s*[（(].*)?)\s*$/;

/** 人名剥括号注记：「陈辛培（主角）」→「陈辛培」、「方滤(镜像)」→「方滤」——章题/关联人物/孤儿线路由共用口径 */
const stripPersonNote = (raw: string): string => raw.replace(/[（(].*$/, "").trim();

/** 人物章标题行判定：命中返回 {name（剥注记后人名）, raw（原始捕获）}；非人物章＝null。
 *  「## 事件线总览（自动生成：…）」不误判——词序二要求「事件线」位于标题末尾（可带括号注记，但「事件线总览」
 *  的「事件线」后是「总览」非分隔符/注记）、词序一要求「事件线」后紧跟分隔符。
 *  v0.4.35+ 人名再剥 `**` 加粗记号（模型给章题人名加粗时不致落盘「**人名**.md」）。 */
function personChapterAt(line: string): { name: string; raw: string } | null {
	const m = PERSON_CHAPTER_RE.exec(line);
	if (!m) return null;
	const raw = (m[1] ?? m[2]).trim();
	const bare = stripPersonNote(raw).replace(/\*\*/g, "").trim();
	return { name: bare || raw, raw };
}

/** v0.4.35+ 人名可信判定（只用于「选择性拆围栏」的闸门，不用于人物章识别——「（草案）」这类人名照样成章）：
 *  含占位符标记（<>…×*【】等）或＝占位词＝不可信（格式示例围栏里的「## 事件线 · <人名>」不拆） */
const PLACEHOLDER_NAME_RE = /[<〈〉》…×＊*【】[\]]/;
function plausiblePersonName(name: string): boolean {
	const bare = name.replace(/\*\*/g, "").trim();
	if (!bare || PLACEHOLDER_NAME_RE.test(bare)) return false;
	return !["人名", "某某", "角色", "主角", "线名"].includes(bare);
}

/** 线/事件标题行（任何级别、围栏外才算——调用方保证）：L-001 / E-003 / S-002c */
const LINE_OR_EVENT_RE = /^#{1,6}\s+(?:L|E|S)-\d+/;

/** v0.4.35+ 选择性拆围栏：模型有时把整章人物线包进 ```markdown 代码块（实测「每人一个代码块，直接覆盖对应文件即可」），
 *  围栏感知的一切标题识别都会漏掉章内容→落 plain 整份覆盖。规则＝围栏区域同时含「可信人名的物章标题」与「≥1 条 L-/E-/S- 线/事件标题」
 *  才移除该区域的围栏标记行（内容原样保留）；ASCII 张力曲线围栏（无线/事件标题）与占位符示例围栏（人名不可信）原样不动。
 *  未闭合围栏按到文末处理。 */
function unwrapPlanFences(text: string): string {
	const lines = text.split("\n");
	const regions: Array<{ markers: number[]; content: string[] }> = [];
	let open: { markers: number[]; content: string[] } | null = null;
	for (let i = 0; i < lines.length; i++) {
		if (FENCE_RE.test(lines[i])) {
			if (!open) open = { markers: [i], content: [] };
			else {
				open.markers.push(i);
				regions.push(open);
				open = null;
			}
			continue;
		}
		if (open) open.content.push(lines[i]);
	}
	if (open) regions.push(open);
	const drop = new Set<number>();
	for (const r of regions) {
		let hasChapter = false;
		let hasLineOrEvent = false;
		for (const ln of r.content) {
			const pc = personChapterAt(ln);
			if (pc && plausiblePersonName(pc.name)) hasChapter = true;
			if (LINE_OR_EVENT_RE.test(ln)) hasLineOrEvent = true;
		}
		if (hasChapter && hasLineOrEvent) for (const m of r.markers) drop.add(m);
	}
	if (!drop.size) return text;
	return lines.filter((_, i) => !drop.has(i)).join("\n");
}

/** v0.4.35+ 人物章标题级别归一化：章内首条 L- 线标题的实际级别≠规范级别（###）时，章内所有标题整体平移
 *  （实测 H1 章「# X · 事件线」＋H2 线「## L-001」＋H3 事件「### E-003」→ 全体 +1＝规范 V4 形态），
 *  下游 buildPersonFile（-1/minLevel3 降级）与 parseLineBlocks(level=3) 零改动。无线标题＝不动（delta 0）。 */
function normalizeChapterBody(body: string): string {
	const lines = body.split("\n");
	let lineLevel = 0;
	let fence = false;
	for (const line of lines) {
		if (FENCE_RE.test(line)) {
			fence = !fence;
			continue;
		}
		if (fence) continue;
		const h = headingAt(line);
		if (h && /^L-\d+/.test(h.text)) {
			lineLevel = h.level;
			break;
		}
	}
	if (!lineLevel || lineLevel === 3) return body;
	return shiftHeadings(body, 3 - lineLevel, 1);
}

/** 引用节标题前缀（程序生成、换代时整节重建；parsePersonFile 据此识别旧内容） */
export const REFS_SECTION_PREFIX = "相关故事线";

/** 完整定稿标记：回复的主文档章节里出现其一即判「整份拆分」保存（按人修订/扩展轮不会带这些重章节）。
 *  v0.4.33+ 只留「人物弧与张力」「结局收口清单」——输出纪律 #2 规定整份定稿必出这两章，而扩展/修订轮会合法携带
 *  「事件总表」（更新事件引用），旧标记里的 事件总表/事件详表 会把扩展轮误判成整份重写（主文档丢失未重出章节）。 */
const FULL_DOC_MARKERS = ["人物弧与张力", "结局收口清单"];

/** v0.4.33+ 主文档「事件引用与关系」章节白名单（彻底分工——《故事流程.md》只保存事件引用和关系）：
 *  person 模式下回复携带的关系章节原位替换主文档同名节（无该节＝追加文末），其余回复章节（待确认清单/变更记录等会话内容）忽略。
 *  「事件详表」保留在白名单＝旧书主文档上的旧节兼容原位更新（新格式定稿不再输出该章、事件详表在人物章内）。 */
const RELATION_DOC_MARKERS = ["事件总表", "事件详表", "暗线揭示安排", "因果链", "升级节点", "穿插整合", "人物弧与张力", "结局收口"];

/** v0.4.35+ 人物章关闭标记：人物章进行中出现这些 H2＝主文档章节开始（事件引用/关系章节/会话节），不再算章内容。
 *  章内合法 H2（## L-001 线标题、## 人物弧 等）不在表内＝归章内容（实测模型把线与人物弧都写成 H2）。
 *  声明位置必须在 RELATION_DOC_MARKERS 之后（模块初始化期展开、tdz）。 */
const PERSON_SECTION_CLOSE_MARKERS = [
	...RELATION_DOC_MARKERS,
	"事件线总表",
	"事件线总览",
	"待确认清单",
	"变更记录",
];

const FENCE_RE = /^\s*(?:```|~~~)/;

/** 标题行（调用方已保证非围栏行）：返回级别（# 个数）与标题文本；非标题行返回 null */
function headingAt(line: string): { level: number; text: string } | null {
	const m = /^(#{1,6})\s+(.*)$/.exec(line);
	if (!m) return null;
	return { level: m[1].length, text: m[2].trim() };
}

export interface DocSection {
	/** H2 标题文本（不含 ##） */
	heading: string;
	/** 节全文（含 H2 标题行本身，到下一个 H2 之前） */
	body: string;
}

export interface DocSplit {
	/** 首个 H2 之前的前言（H1 标题行等；恒保留） */
	preamble: string;
	sections: DocSection[];
}

/** 按 H2 切节（围栏感知；无 H2＝preamble 为全文、sections 空）。节 body 含标题行，重组时原样拼回不丢内容 */
export function splitDocByH2(text: string): DocSplit {
	const lines = text.split("\n");
	const cuts: number[] = [];
	let fence = false;
	for (let i = 0; i < lines.length; i++) {
		if (FENCE_RE.test(lines[i])) {
			fence = !fence;
			continue;
		}
		if (!fence && /^##\s/.test(lines[i])) cuts.push(i);
	}
	if (!cuts.length) return { preamble: text.trim(), sections: [] };
	const preamble = lines.slice(0, cuts[0]).join("\n").trim();
	const sections: DocSection[] = [];
	for (let c = 0; c < cuts.length; c++) {
		const start = cuts[c];
		const end = c + 1 < cuts.length ? cuts[c + 1] : lines.length;
		const h = headingAt(lines[start]);
		sections.push({ heading: h ? h.text : "", body: lines.slice(start, end).join("\n").trim() });
	}
	return { preamble, sections };
}

/** 级别 ≥minLevel 的标题整体加/减 delta（封顶 1–6；围栏感知；非标题行原样）。
 *  人物档落盘：###→##（minLevel=3、delta=-1，章内游离 H2 保持不动、不会降出第二个 H1）；注入合成：##→###（minLevel=2、delta=+1） */
function shiftHeadings(text: string, delta: number, minLevel: number): string {
	const lines = text.split("\n");
	let fence = false;
	for (let i = 0; i < lines.length; i++) {
		if (FENCE_RE.test(lines[i])) {
			fence = !fence;
			continue;
		}
		if (fence) continue;
		const m = /^(#{1,6})(\s+)/.exec(lines[i]);
		if (!m || m[1].length < minLevel) continue;
		const level = Math.min(6, Math.max(1, m[1].length + delta));
		lines[i] = "#".repeat(level) + lines[i].slice(m[1].length);
	}
	return lines.join("\n");
}

// ---------- 拆分 AI 定稿输出 ----------

export interface PlanOutputSplit {
	/** 首个分节标题之前（H1「# <书名> · 故事流程」等；v0.4.35+ 含模型口语前言） */
	preamble: string;
	/** 非人物章（主文档章节，按回复原序；body 含 H2 标题行） */
	main: DocSection[];
	/** 人物章（v0.4.35+ 宽容识别：H1–H4、「事件线 · <人名>」/「<人名> · 事件线」两种词序、围栏包裹先选择性拆围栏；
	 *  body 含章标题行、标题级别已归一化〔线＝###〕，按回复原序） */
	persons: Array<{ name: string; body: string }>;
}

/** 拆分规划回复（v0.4.35+ 宽容版）：先 `unwrapPlanFences` 选择性拆围栏（模型把整章包进 ```markdown 代码块的实测形态），
 *  再逐行扫描——人物章标题（`personChapterAt`，H1–H4 两种词序）＝人物章切点；H2＝主文档章节切点，
 *  但人物章进行中的 H2 只有命中 `PERSON_SECTION_CLOSE_MARKERS`（关系章节/引用表/会话节）才关闭人物章，
 *  其余 H2（## L-001 线标题、## 人物弧——实测模型常把这些写成 H2）归章内容；无章状态下 H2 一律主文档章节（旧行为）。
 *  人物章 body 经 `normalizeChapterBody` 归一化（线标题非 ### 级时章内标题整体平移），下游解析零改动。
 *  v0.4.32+ 人名剥括号注记：「## 事件线 · 陈辛培（主角）」→ 人名「陈辛培」（与 buildCrossRefs 对关联人物的剥注记口径一致）。 */
export function splitPlanOutput(text: string): PlanOutputSplit {
	const lines = unwrapPlanFences(text).split("\n");
	const preambleLines: string[] = [];
	const main: DocSection[] = [];
	const persons: PlanOutputSplit["persons"] = [];
	let fence = false;
	let curPerson: { name: string; lines: string[] } | null = null;
	let curMain: { heading: string; lines: string[] } | null = null;
	const curLines = (): string[] => (curPerson ? curPerson.lines : curMain ? curMain.lines : preambleLines);
	const flushPerson = (): void => {
		if (!curPerson) return;
		persons.push({ name: curPerson.name, body: normalizeChapterBody(curPerson.lines.join("\n").trim()) });
		curPerson = null;
	};
	const flushMain = (): void => {
		if (!curMain) return;
		main.push({ heading: curMain.heading, body: curMain.lines.join("\n").trim() });
		curMain = null;
	};
	for (const line of lines) {
		if (FENCE_RE.test(line)) {
			fence = !fence;
			curLines().push(line);
			continue;
		}
		if (!fence) {
			const pc = personChapterAt(line);
			if (pc) {
				flushMain();
				flushPerson();
				curPerson = { name: pc.name, lines: [line] };
				continue;
			}
			const h = headingAt(line);
			if (h && h.level === 2 && (!curPerson || PERSON_SECTION_CLOSE_MARKERS.some((m) => h.text.includes(m)))) {
				flushPerson();
				flushMain();
				curMain = { heading: h.text, lines: [line] };
				continue;
			}
		}
		curLines().push(line);
	}
	flushPerson();
	flushMain();
	return routeOrphanLineSections({ preamble: preambleLines.join("\n").trim(), main, persons });
}

/** v0.4.35+ 孤儿线节路由（「每次保存都按事件相关人物路由」的兜底）：人物章之外的 H2 节、标题为线题
 *  （## L-001 …——模型平铺清单形态、无人物章包裹）按「关联人物」首位可信人名（＝主角）归入对应人物章；
 *  无关联人物字段/全为占位名的节留在 main（person 模式落 ignoredMainHeadings、确认弹窗可见——不静默丢弃）。
 *  合成章用规范形态（## 事件线 · <人名> ＋ ### 线/#### 事件，shiftHeadings +1/minLevel2），下游
 *  parseLineBlocks(level=3)/buildPersonFile/parseEventBlocks 零改动；同名真实人物章已存在时孤儿线追加进该章
 *  （避免两个同名章在 planStoryFlowSave 里互相覆盖）。有任一真实人物章时同样执行（孤儿节定义上不在章内、不会重复路由）。 */
function routeOrphanLineSections(split: PlanOutputSplit): PlanOutputSplit {
	const keptMain: DocSection[] = [];
	const groups = new Map<string, DocSection[]>();
	const order: string[] = [];
	for (const s of split.main) {
		if (!/^L-\d+/.test(s.heading)) {
			keptMain.push(s);
			continue;
		}
		const owner = splitRelated(fieldOf(s.body, "关联人物"))
			.map(stripPersonNote)
			.find((name) => plausiblePersonName(name));
		if (!owner) {
			keptMain.push(s);
			continue;
		}
		const list = groups.get(owner);
		if (list) list.push(s);
		else {
			groups.set(owner, [s]);
			order.push(owner);
		}
	}
	if (!order.length) return split;
	const persons = split.persons.map((p) => ({ name: p.name, body: p.body }));
	for (const name of order) {
		const sections = (groups.get(name) ?? []).map((s) => shiftHeadings(s.body, 1, 2)); // ## L-→### L-、### E-→#### E-
		const idx = persons.findIndex((p) => p.name === name);
		if (idx >= 0) persons[idx] = { name, body: `${persons[idx].body}\n\n${sections.join("\n\n")}` };
		else persons.push({ name, body: [`## 事件线 · ${name}`, "", ...sections].join("\n\n").trim() });
	}
	return { preamble: split.preamble, main: keptMain, persons };
}

/** 保存模式：plain＝无人物章且无可路由孤儿线节（真·无规划结构，旧行为整份覆盖主文档；v0.4.35+ splitPlanOutput
 *  已含宽容识别与孤儿线路由，含规划结构的回复不再落 plain）；full＝有完整定稿标记（整份拆分）；person＝只有人物章（按人修订轮） */
export type StoryFlowSaveMode = "plain" | "full" | "person";

export function detectStoryFlowSaveMode(split: PlanOutputSplit): StoryFlowSaveMode {
	if (!split.persons.length) return "plain";
	const heads = split.main.map((s) => s.heading);
	for (const marker of FULL_DOC_MARKERS) {
		for (const h of heads) {
			if (h.includes(marker)) return "full";
		}
	}
	return "person";
}

/**
 * v0.4.38+ 保存时按人路由兜底：当前回复不含人物章（模型出摘要/定稿忘带人物章——实测 12-30 14:12 人物档被静默跳过路由）时，
 * 从会话历史里**新→旧**找最近一条含人物章的回复（historyTexts 序＝旧→新），取其人物章供保存时写人物档；主文档节仍用当前回复
 * （调用方自行滤掉「事件线总览」节防与程序生成总览双份）。全历史无含人物章回复＝null（按原逻辑保存）。
 */
export function pickPersonRoutingFallback(current: PlanOutputSplit, historyTexts: string[]): { persons: PlanOutputSplit["persons"]; source: number } | null {
	if (current.persons.length) return null;
	for (let i = historyTexts.length - 1; i >= 0; i--) {
		const s = splitPlanOutput(historyTexts[i]);
		if (s.persons.length) return { persons: s.persons, source: i };
	}
	return null;
}

// ---------- 线条目解析 ----------

export interface StorylineRef {
	/** 线 ID（L-001…） */
	id: string;
	/** 线名（H 标题里 ID 之后的全部文本，可能带类型注记——原样保留不丢信息） */
	name: string;
	/** 关联人物（「- 关联人物：」字段按 、/，/, 拆；已去空项） */
	related: string[];
	/** 类型字段原文（** 加粗记号已剥；缺＝""） */
	type: string;
	/** 确认状态字段原文（缺＝""） */
	status: string;
	/** 揭示节点字段原文（v0.4.30+：规划模式张力闸门查「暗线必有揭示节点」用；缺＝""） */
	reveal: string;
	/** 交汇线字段原文（v0.4.30+：交汇双向对称检查用；缺＝""） */
	cross: string;
	/** 主角＝所属人物章/人物档的人名（解析函数调用方填入） */
	owner: string;
}

const LINE_TITLE_RE_CACHE: Record<number, RegExp> = {};
function lineTitleRe(level: number): RegExp {
	let re = LINE_TITLE_RE_CACHE[level];
	if (!re) {
		re = new RegExp(`^${"#".repeat(level)}\\s+(L-\\d+)\\s+(\\S.*)$`);
		LINE_TITLE_RE_CACHE[level] = re;
	}
	return re;
}

const stripMarks = (v: string): string => v.replace(/\*\*/g, "").trim();

/** 字段行取值：「- 关联人物：沈潮、顾衍」→「沈潮、顾衍」（缺＝""）。
 *  v0.4.30+ 标签容忍加粗记号：「- **揭示节点**：E-017」同样命中（真实模型输出常给字段标签加粗）。
 *  v0.4.32+ 表格行容错：「| **类型** | 主线 |」同样命中——本地模型阶段一草案常把字段写成两列表格
 *  （实测《系统售后服务的苦恼》规划会话），不容错则总览表/交叉引用/张力检查的字段全解析为空。 */
function fieldOf(block: string, label: string): string {
	const re = new RegExp(`^[-*]\\s*\\*{0,2}\\s*${label}\\s*\\*{0,2}\\s*[：:]\\s*(.+)$`, "m");
	const m = re.exec(block);
	if (m) return stripMarks(m[1]);
	const tre = new RegExp(`^\\|\\s*\\*{0,2}\\s*${label}\\s*\\*{0,2}\\s*\\|\\s*(.+?)\\s*\\|\\s*$`, "m");
	const tm = tre.exec(block);
	return tm ? stripMarks(tm[1]) : "";
}

/** 关联人物拆分：按 、，, 拆、去空、去纯记号项 */
function splitRelated(value: string): string[] {
	if (!value) return [];
	const out: string[] = [];
	for (const part of value.split(/[、，,]/)) {
		const v = part.trim();
		if (v) out.push(v);
	}
	return out;
}

/**
 * 解析线条目：在 text 里找 level 级、标题形如「L-001 线名」的标题块（到下一个 ≤level 级标题为止），
 * 逐块取关联人物/类型/确认状态字段。人物章内用 level=3（### L-…）；人物档文件内用 level=2（## L-…）。
 * owner 由调用方统一填（人物章＝章名；人物档＝档名）。围栏代码块内的标题不算。
 */
export function parseLineBlocks(text: string, level: number, owner: string): StorylineRef[] {
	const titleRe = lineTitleRe(level);
	const lines = text.split("\n");
	const out: StorylineRef[] = [];
	let fence = false;
	let cur: { id: string; name: string; block: string[] } | null = null;
	const flush = (): void => {
		if (!cur) return;
		const block = cur.block.join("\n");
		out.push({
			id: cur.id,
			name: cur.name,
			related: splitRelated(fieldOf(block, "关联人物")),
			type: fieldOf(block, "类型"),
			status: fieldOf(block, "确认状态"),
			reveal: fieldOf(block, "揭示节点"),
			cross: fieldOf(block, "交汇线"),
			owner,
		});
		cur = null;
	};
	for (const line of lines) {
		if (FENCE_RE.test(line)) {
			fence = !fence;
			continue;
		}
		if (fence) continue;
		const h = headingAt(line);
		if (h && h.level <= level) {
			const m = h.level === level ? titleRe.exec(line) : null;
			if (m) {
				flush();
				cur = { id: m[1], name: m[2].trim(), block: [line] };
				continue;
			}
			flush(); // 其他同级/更高级标题＝当前线块结束
			continue;
		}
		if (cur) cur.block.push(line);
	}
	flush();
	return out;
}

// ---------- 引用（他人档里的「相关故事线」节） ----------

const cell = (v: string): string => (v.trim() ? v.replace(/\|/g, "｜").trim() : "—");
/** wikilink 锚文本里的 `|` 会截断表格单元格/链接——线名进链接前同样全角化 */
const linkSafe = (v: string): string => v.replace(/\|/g, "｜");

/** 交叉引用：线的关联人物（去掉括号注记后与已有档名精确匹配）里非主角且人物档存在者，
 *  在对方档生成一行引用。knownPersons＝本次保存后存在的全部人物档名（回复人物 ∪ 现存档）。 */
export function buildCrossRefs(entries: StorylineRef[], knownPersons: Set<string>): Map<string, string[]> {
	const map = new Map<string, string[]>();
	for (const e of entries) {
		const seen = new Set<string>();
		for (const raw of e.related) {
			const key = stripPersonNote(raw); // 「方滤(镜像)」→「方滤」：与档名精确匹配
			if (!key || key === e.owner || seen.has(key) || !knownPersons.has(key)) continue;
			seen.add(key);
			const line = `- ${e.id} ${linkSafe(e.name)}（主角：${e.owner}）→ [[${STORYLINE_FOLDER_NAME}/${e.owner}#${e.id} ${linkSafe(e.name)}]]`;
			const list = map.get(key);
			if (list) list.push(line);
			else map.set(key, [line]);
		}
	}
	return map;
}

/** 引用节全文（refs 空＝空串＝不写该节） */
export function buildRefsSection(refs: string[]): string {
	if (!refs.length) return "";
	return `## ${REFS_SECTION_PREFIX}（自动生成：他人为主角、你为关联人物的线——全文见对应人物档）\n\n${refs.join("\n")}`;
}

/** 从现有人物档文本里取出引用节 body（无该节＝null）；与 buildRefsSection 的产物对比即可判定是否需重写 */
export function parseRefsSection(fileText: string): string | null {
	const split = splitDocByH2(fileText);
	for (const s of split.sections) {
		if (s.heading.startsWith(REFS_SECTION_PREFIX)) {
			const body = s.body.replace(/^##\s.*\n?/, "").trim();
			return body || null;
		}
	}
	return null;
}

/** 人物档整体替换/追加/移除引用节（refs 空＝移除既有节）；其余内容（含手改的线块）原样保留 */
export function replaceRefsSection(fileText: string, refs: string[]): string {
	const section = buildRefsSection(refs);
	const split = splitDocByH2(fileText);
	const has = split.sections.some((s) => s.heading.startsWith(REFS_SECTION_PREFIX));
	if (!section) {
		if (!has) return fileText;
		const kept = [split.preamble, ...split.sections.filter((s) => !s.heading.startsWith(REFS_SECTION_PREFIX)).map((s) => s.body)].filter((p) => p.trim());
		return kept.join("\n\n").replace(/\n+$/, "") + "\n";
	}
	if (!has) return `${fileText.replace(/\n+$/, "")}\n\n${section}\n`;
	const parts = [split.preamble];
	for (const s of split.sections) {
		if (s.heading.startsWith(REFS_SECTION_PREFIX)) parts.push(section);
		else parts.push(s.body);
	}
	return parts.filter((p) => p.trim()).join("\n\n").replace(/\n+$/, "") + "\n";
}

// ---------- 人物档构建 ----------

/** 人物档全文：H1「# <人名> · 事件线」＋人物章内容（去掉章 H2 行、标题级别整体降一层 ###→##）＋引用节（refs 非空时） */
export function buildPersonFile(name: string, chapterBody: string, refs: string[]): string {
	const lines = chapterBody.split("\n");
	const out: string[] = [];
	let fence = false;
	for (const line of lines) {
		if (FENCE_RE.test(line)) {
			fence = !fence;
			out.push(line);
			continue;
		}
		if (!fence && PERSON_CHAPTER_RE.test(line)) continue; // 章 H2 由文件 H1 承担
		out.push(line);
	}
	const body = shiftHeadings(out.join("\n"), -1, 3).trim(); // ###→##、####→###（章 H2 已删；游离 H2 以下不动，不会降出第二个 H1）
	const section = buildRefsSection(refs);
	const parts = [personFileHeading(name), body];
	if (section) parts.push(section);
	return parts.filter((p) => p.trim()).join("\n\n").replace(/\n+$/, "") + "\n";
}

/** 解析现有人物档：档名（H1「# X · 事件线」剥后缀；无 H1＝""）＋线条目（## L-… ）＋引用节 body */
export function parsePersonFile(fileText: string): { name: string; entries: StorylineRef[]; refsBody: string | null } {
	let name = "";
	const m = /^#\s+(.+?)\s*·\s*事件线\s*$/m.exec(fileText);
	if (m) name = m[1].trim();
	return { name, entries: parseLineBlocks(fileText, 2, name), refsBody: parseRefsSection(fileText) };
}

// ---------- 主文档总览表 ----------

/** 事件线总览节（程序生成、主文档专用）：全部线一行一条，按输入顺序（回复人物章顺序→现存档顺序） */
export function buildOverviewTable(entries: StorylineRef[]): string {
	const rows = entries.map((e) => {
		const name = linkSafe(e.name);
		return `| ${cell(e.id)} | ${cell(e.name)} | ${cell(e.type)} | ${cell(e.owner)} | [[${STORYLINE_FOLDER_NAME}/${e.owner}#${e.id} ${name}]] | ${cell(e.status)} |`;
	});
	return [
		`## 事件线总览（自动生成：全文按主角分存《案头资料/${STORYLINE_FOLDER_NAME}/》人物档；改某人的线以该人档为准）`,
		"",
		"| 线 ID | 线名 | 类型 | 主角 | 人物档 | 确认状态 |",
		"| --- | --- | --- | --- | --- | --- |",
		...rows,
	].join("\n");
}

/** 主文档总览节原位替换：已有「## 事件线总览…」节→整节换新；没有→插在前言（H1）之后、首个其他 H2 之前 */
export function replaceOverviewSection(mainText: string, overview: string): string {
	const split = splitDocByH2(mainText);
	const parts: string[] = split.preamble.trim() ? [split.preamble.trim()] : [];
	let inserted = false;
	for (const s of split.sections) {
		if (s.heading.startsWith("事件线总览")) {
			parts.push(overview);
			inserted = true;
		} else {
			parts.push(s.body);
		}
	}
	if (!inserted) parts.splice(1, 0, overview); // 无前言占位时（理论不发生）插最前也不丢内容
	return parts.filter((p) => p.trim()).join("\n\n").replace(/\n+$/, "") + "\n";
}

/** 主文档关系章节原位替换（v0.4.33+ 彻底分工）：现存主文中有标题含 marker 的 H2 节→整节换成 newBody；无该节→追加文末。
 *  其余章节（含手改内容）原样保留；回复未携带的章节不动。 */
export function replaceMainSectionByKey(mainText: string, marker: string, newBody: string): string {
	const split = splitDocByH2(mainText);
	const idx = split.sections.findIndex((s) => s.heading.includes(marker));
	if (idx >= 0) {
		const parts = [split.preamble, ...split.sections.map((s, i) => (i === idx ? newBody : s.body))];
		return parts.filter((p) => p.trim()).join("\n\n").replace(/\n+$/, "") + "\n";
	}
	return `${mainText.replace(/\n+$/, "")}\n\n${newBody}\n`;
}

/** v0.4.35+ 主文档净化（person 模式保存前）：历史 plain 误覆盖可能把整份人物章内容（含 ```markdown 围栏包裹形态）灌进《故事流程.md》——
 *  凡本次保存已全量重建人物档的人名（dropNames），其内联人物章整章移除（内容已写入人物档、不丢）；
 *  章结束条件与 splitPlanOutput 扫描器同规（下一人物章标题、或命中关闭标记的 H2）；
 *  其余内容（前言/关系章节/未涉及人的内联章/手改章节）原样保留。dropNames 空＝原样返回。 */
export function sanitizeMainPersonChapters(text: string, dropNames: Set<string>): string {
	if (!dropNames.size) return text;
	const lines = unwrapPlanFences(text).split("\n");
	const out: string[] = [];
	let fence = false;
	let dropping = false;
	for (const line of lines) {
		if (FENCE_RE.test(line)) {
			fence = !fence;
			if (!dropping) out.push(line);
			continue;
		}
		if (!fence) {
			const pc = personChapterAt(line);
			if (pc) {
				dropping = dropNames.has(pc.name);
				if (!dropping) out.push(line);
				continue;
			}
			const h = headingAt(line);
			if (dropping && h && h.level === 2 && PERSON_SECTION_CLOSE_MARKERS.some((m) => h.text.includes(m))) {
				dropping = false; // 关闭标记 H2＝主文档章节开始，保留
			}
		}
		if (!dropping) out.push(line);
	}
	return out.join("\n");
}

// ---------- 注入合成（【事件线 · 按人】块） ----------

/** 全部人物档合成一个注入块：每人＝一个 H2 节（档内标题整体降一层，避免与人物节平级被 relevance 筛选拆碎）。
 *  persons＝文件名（不含扩展）→ 档全文，调用方按文件名排序传入；空表＝空串（调用方不注入该块）。 */
export function buildMergedPersonBlock(persons: Map<string, string>): string {
	const names = Array.from(persons.keys());
	if (!names.length) return "";
	const parts: string[] = [`（书级《案头资料/${STORYLINE_FOLDER_NAME}/》故事线全文，按人分节：每节一人、节内每线一小节「L-ID 线名」＋字段行。用户点名某人时以其章节为准；需要未展示者的全文，在消息里指明人名或线 ID 即可。）`];
	for (const name of names) {
		const text = persons.get(name) ?? "";
		const body = text.replace(/^#\s+.*$/m, "").trim(); // 去档 H1（人名已由节标题承担）
		const demoted = body ? shiftHeadings(body, 1, 2) : "";
		parts.push(demoted ? `## ${name}\n\n${demoted}` : `## ${name}\n\n（空档）`);
	}
	return parts.join("\n\n");
}

// ---------- 保存计划（纯编排：main.ts 负责读盘/确认/写盘） ----------

export interface ExistingPersonFile {
	/** 人名（＝文件名不含扩展） */
	name: string;
	/** 档全文 */
	text: string;
}

export interface StoryFlowSavePlan {
	/** 主文档新全文；null＝本次不动主文档（person 模式且总览无变化/主文档尚不存在） */
	mainText: string | null;
	/** 需要写入的人物档（全量重建或仅引用节变化） */
	personWrites: Array<{ name: string; text: string }>;
	/** person 模式：回复里带而未写入主文档的章节标题（如「待确认清单」——会话性内容、不属文档） */
	ignoredMainHeadings: string[];
}

/**
 * 保存计划编排（纯函数）：
 *  - full：回复人物章全量重建对应人物档；回复未涉及现存档只按需更新引用节；主文档＝前言＋新总览表＋回复主章节；
 *  - person：只重建回复里的人物章对应档；其余现存档仅引用节变化时重写；主文档＝在现存全文上原位换总览节＋回复携带的关系章节原位更新
 *    （v0.4.33+ 彻底分工：无变化/无主文档＝null；无主文档时关系章节随最小主文档落盘）；
 *  - 引用与总览的口径＝回复新线 ＋ 现存档解析线（未涉及者原样保留、不删档）。
 */
export function planStoryFlowSave(mode: "full" | "person", split: PlanOutputSplit, existing: ExistingPersonFile[], existingMainText: string | null): StoryFlowSavePlan {
	const targetNames = new Set<string>();
	for (const p of split.persons) targetNames.add(p.name);

	// 全部线条目：回复人物章（新事实）优先，其余现存档解析保留
	const entries: StorylineRef[] = [];
	for (const p of split.persons) entries.push(...parseLineBlocks(p.body, 3, p.name));
	for (const f of existing) {
		if (targetNames.has(f.name)) continue;
		entries.push(...parsePersonFile(f.text).entries);
	}
	const known = new Set<string>(targetNames);
	for (const f of existing) known.add(f.name);
	const refsMap = buildCrossRefs(entries, known);

	const personWrites: StoryFlowSavePlan["personWrites"] = [];
	for (const p of split.persons) {
		personWrites.push({ name: p.name, text: buildPersonFile(p.name, p.body, refsMap.get(p.name) ?? []) });
	}
	for (const f of existing) {
		if (targetNames.has(f.name)) continue; // 目标档已全量重建
		const newRefs = refsMap.get(f.name) ?? [];
		const oldRefs = parseRefsSection(f.text);
		const newSection = buildRefsSection(newRefs);
		const newBody = newSection ? newSection.replace(/^##\s.*\n?/, "").trim() : null;
		if ((oldRefs ?? null) === (newBody ?? null)) continue; // 引用节无变化＝不碰（保护档内手改内容）
		personWrites.push({ name: f.name, text: replaceRefsSection(f.text, newRefs) });
	}

	let mainText: string | null = null;
	const ignoredMainHeadings: string[] = [];
	const overview = buildOverviewTable(entries);
	if (mode === "full") {
		const parts = [split.preamble.trim(), overview];
		for (const s of split.main) parts.push(s.body);
		mainText = parts.filter((p) => p.trim()).join("\n\n").replace(/\n+$/, "") + "\n";
	} else {
		// v0.4.33+ 彻底分工：回复携带的「事件引用与关系」章节原位替换主文档同名节（无该节＝追加），
		// 其余章节（待确认清单/变更记录等会话内容）忽略；主文档不存在时关系章节随「前言＋总览」最小主文档落盘。
		const relMarkerOf = (heading: string): string => RELATION_DOC_MARKERS.find((m) => heading.includes(m)) ?? "";
		const relSections: Array<{ marker: string; body: string }> = [];
		const usedMarkers = new Set<string>();
		for (const s of split.main) {
			const marker = relMarkerOf(s.heading);
			if (!marker) {
				ignoredMainHeadings.push(s.heading);
				continue;
			}
			if (usedMarkers.has(marker)) continue; // 同标记重复章节＝取第一个（畸形输出容错）
			usedMarkers.add(marker);
			relSections.push({ marker, body: s.body });
		}
		if (existingMainText != null && existingMainText.trim()) {
			// v0.4.35+ 先净化：历史 plain 误覆盖灌进主文档的内联人物章（本次已全量重建对应人物档＝内容不丢）整章移除
			let next = sanitizeMainPersonChapters(existingMainText, targetNames);
			next = replaceOverviewSection(next, overview);
			for (const r of relSections) next = replaceMainSectionByKey(next, r.marker, r.body);
			if (next !== existingMainText) mainText = next; // 总览/关系章节/净化均无变化＝不动主文档
		} else {
			// 主文档尚不存在：建「前言（H1）＋总览表＋关系章节」最小主文档，总览不丢
			const parts = [split.preamble.trim(), overview, ...relSections.map((r) => r.body)];
			mainText = parts.filter((p) => p.trim()).join("\n\n").replace(/\n+$/, "") + "\n";
		}
	}
	return { mainText, personWrites, ignoredMainHeadings };
}