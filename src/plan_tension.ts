/**
 * v0.4.30+ 故事流程规划「张力结构闸门」：纯模块（零 Obsidian 依赖、node 可测）。
 *
 * 背景：规划模式方法论（系统提示词阶段二/三）要求升级节点覆盖个人/势力/世界规则三层＋至少一次重大反转、
 * 张力曲线至少三个峰且最高峰落在后三分之一、每个事件写代价/阻力、每条暗线写揭示节点、交汇线双向——
 * 此前全靠模型自觉，定稿不合要求要点「保存方案」后才发现、返工成本高。本模块对定稿做确定性扫描
 * （仅保存模式＝full 时由 llm_chat_view 触发）：命中问题 → 发修正注记让模型自动修正一轮
 * （镜像时间线生成 timelineGenIssues 的「扫描→纠错注记→重试一轮」闸门）；一轮后仍不达标 → 软处理
 * （状态行警告、不阻断），「保存方案」时把剩余未达标项程序追加进文档「待确认清单」（appendPendingTensionIssues）。
 *
 * 宽容解析原则（真实模型输出会偏离 V3 格式——自定义节名、围栏内 ASCII 曲线、加粗字段标签、表格事件行）：
 * 解析不了的节一律静默放行，只报「明确可解析且明确不达标」的项。各检查按标题关键字定位节：
 *  - 张力曲线：标题含「张力」的节；数值序列取「含『张力』且拆出 ≥5 个 1–10 纯整数」的行/表格行
 *    （ASCII 曲线与表格通吃；「| 章节 | 1 | 2 |…」表头不含「张力」天然跳过）；无完整序列回落「峰N（E-xxx，N）」峰谷说明；
 *  - 升级节点：标题含「升级」的节；数三层关键字（个人/势力/世界规则层面）与重大反转；整节解析不了＝放行；
 *  - 事件字段：标题含「事件详」的节；每个「### E-…」块的代价/阻力字段非空非占位（标签容忍加粗）；无 E 块＝放行；
 *  - 暗线揭示节点/交汇对称：storyline_docs.parseLineBlocks 解析人物章（## 事件线 · <人名> / ### L-…）的字段。
 */

import { parseLineBlocks, splitDocByH2, splitPlanOutput, type DocSection, type StorylineRef } from "./storyline_docs";

/** 单条未达标项：kind＝检查类别（修正注记里的标签），detail＝人话描述（逐条列进修正注记） */
export interface PlanTensionIssue {
	kind: "tensionCurve" | "escalation" | "eventField" | "revealNode" | "crossAsym" | "crossDangling";
	detail: string;
}

/** 检查类别 → 修正注记/待确认清单里的中文标签 */
const KIND_LABELS: Record<PlanTensionIssue["kind"], string> = {
	tensionCurve: "张力曲线",
	escalation: "升级节点",
	eventField: "事件字段",
	revealNode: "暗线揭示",
	crossAsym: "交汇对称",
	crossDangling: "交汇引用",
};

/** 修正注记正文＝编号清单（每行一条），喂 TASK_PROMPTS「故事流程规划/张力修正注记」的 {{issues}} 占位符 */
export function formatPlanTensionIssues(issues: PlanTensionIssue[]): string {
	return issues.map((it, i) => `${String(i + 1)}. 【${KIND_LABELS[it.kind]}】${it.detail}`).join("\n");
}

const FENCE_RE = /^\s*(?:```|~~~)/;

/** 空占位值：空/纯连接符/「无、待定、暂缺、TBD、N/A」等＝视为没写 */
const BLANK_VALUE_RE = /^[\s—–\-/*、。]*$|^(?:无|没有|待定|暂缺|暂无|TBD|N\/?A)$/i;

// ---------- 张力曲线 ----------

/** 1–10 纯整数（张力值域）；否则 null */
function tensionValue(token: string): number | null {
	if (!/^\d{1,2}$/.test(token)) return null;
	const n = parseInt(token, 10);
	return n >= 1 && n <= 10 ? n : null;
}

/** 单行张力数值序列：行内含「张力」且按空白/竖线/箭头/逗号/顿号拆出 ≥5 个 1–10 纯整数。
 *  覆盖 ASCII 曲线行「张力值 3 4 5 …」（围栏内也扫）、表格行「| 张力 | 3 | 4 | …」、箭头式「张力：3→4→5」；
 *  「| 章节 | 1 | 2 |…」这类表头行不含「张力」，天然跳过（防章节编号误判成曲线）。 */
function tensionSeriesFromLine(line: string): number[] | null {
	if (!line.includes("张力")) return null;
	const cleaned = line.replace(/[→>➜：:]/g, " ");
	const nums: number[] = [];
	for (const token of cleaned.split(/[\s|,，、]+/)) {
		const v = tensionValue(token);
		if (v !== null) nums.push(v);
	}
	return nums.length >= 5 ? nums : null;
}

/** 节内最长的一条数值序列（围栏标记行本身跳过、围栏内照扫——ASCII 曲线通常包在代码块里） */
function longestTensionSeries(section: DocSection): number[] | null {
	let best: number[] | null = null;
	let fence = false;
	for (const line of section.body.split("\n")) {
		if (FENCE_RE.test(line)) {
			fence = !fence;
			continue;
		}
		const s = tensionSeriesFromLine(line);
		if (s && (!best || s.length > best.length)) best = s;
	}
	return best;
}

/** 局部极大值计数（平台峰只计首点；首/尾边界按单邻比较） */
function countTensionPeaks(series: number[]): number {
	let peaks = 0;
	for (let i = 0; i < series.length; i++) {
		const prev = i > 0 ? series[i - 1] : -1;
		const next = i < series.length - 1 ? series[i + 1] : -1;
		if (series[i] > prev && series[i] >= next) peaks++;
	}
	return peaks;
}

/** 最大值最后一次出现的下标 */
function lastIndexOfMax(series: number[]): number {
	let idx = 0;
	for (let i = 1; i < series.length; i++) if (series[i] >= series[idx]) idx = i;
	return idx;
}

/** 峰谷说明回落：「峰1(E-007, 7)」「终极峰（E-022，10）」括号内逗号后的 1–10 数值，按出现顺序 */
function tensionPeaksFromNotes(body: string): number[] {
	const out: number[] = [];
	const re = /峰\s*\d*\s*[（(][^）)\n]*[，,]\s*(\d{1,2})\s*[）)]/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(body)) !== null) {
		const v = tensionValue(m[1]);
		if (v !== null) out.push(v);
	}
	return out;
}

function scanTensionCurve(text: string): PlanTensionIssue[] {
	const out: PlanTensionIssue[] = [];
	for (const sec of splitDocByH2(text).sections) {
		if (!sec.heading.includes("张力")) continue;
		const series = longestTensionSeries(sec);
		if (series) {
			if (series.length < 6) continue; // 序列太短＝不可靠，放行
			const peaks = countTensionPeaks(series);
			if (peaks < 3) {
				out.push({ kind: "tensionCurve", detail: `「${sec.heading}」的张力曲线峰数不足（识别到 ${String(peaks)} 个峰；要求至少三个峰、峰间有回落）` });
				continue;
			}
			const maxIdx = lastIndexOfMax(series);
			const need = Math.floor((2 * series.length) / 3); // 后三分之一的起始下标
			if (maxIdx < need) {
				out.push({ kind: "tensionCurve", detail: `「${sec.heading}」的张力曲线最高峰落在第 ${String(maxIdx + 1)}/${String(series.length)} 位、不在后三分之一（要求高潮落在后三分之一）` });
			}
			continue;
		}
		// 无完整数值序列：回落峰谷说明（说明也解析不出＝放行）
		const peaks = tensionPeaksFromNotes(sec.body);
		if (peaks.length < 3) continue;
		if (peaks[peaks.length - 1] < Math.max(...peaks)) {
			out.push({ kind: "tensionCurve", detail: `「${sec.heading}」按峰谷说明识别到 ${String(peaks.length)} 个峰，但最高峰不在收尾位置（要求高潮落在后三分之一）` });
		}
	}
	return out;
}

// ---------- 升级节点 ----------

/** 升级节点三层关键字（方法论：「至少三次升级（个人、势力、世界规则层面）」） */
const ESCALATION_LEVELS: Array<{ label: string; re: RegExp }> = [
	{ label: "个人", re: /个人\s*(?:层面|层级|维度)/ },
	{ label: "势力", re: /势力\s*(?:层面|层级|维度)/ },
	{ label: "世界规则", re: /世界规则?\s*(?:层面|层级|维度)/ },
];
const MAJOR_REVERSAL_RE = /(?:重大|实质性)\s*反转/;

function scanEscalation(text: string): PlanTensionIssue[] {
	const sec = splitDocByH2(text).sections.find((s) => s.heading.includes("升级"));
	if (!sec) return []; // 无升级节点节＝放行（宽容）
	const levels = new Set<string>();
	let reversals = 0;
	let fence = false;
	for (const line of sec.body.split("\n")) {
		if (FENCE_RE.test(line)) {
			fence = !fence;
			continue;
		}
		if (fence) continue;
		if (MAJOR_REVERSAL_RE.test(line)) reversals++;
		for (const lv of ESCALATION_LEVELS) if (lv.re.test(line)) levels.add(lv.label);
	}
	if (!levels.size && !reversals) return []; // 整节解析不出三层关键字与反转＝放行
	const out: PlanTensionIssue[] = [];
	const missing = ESCALATION_LEVELS.filter((lv) => !levels.has(lv.label)).map((lv) => lv.label);
	if (missing.length) {
		out.push({ kind: "escalation", detail: `「升级节点」节未覆盖全部三个层面：缺 ${missing.join("、")}（要求至少三次升级覆盖个人/势力/世界规则）` });
	}
	if (reversals < 1) {
		out.push({ kind: "escalation", detail: `「升级节点」节缺「重大反转」（要求至少一次）` });
	}
	return out;
}

// ---------- 事件详表/人物章事件小节：代价/阻力 ----------

/** 事件小节块：「### E-001 事件名」或「#### E-001 事件名」（v0.4.33+ 事件详表移入人物章＝四级标题；ID 允许 E-004a 式小写后缀）
 *  到下一个任意标题行为止（#### 级标题同样终止当前块——字段不跨小节泄漏） */
interface EventBlock {
	id: string;
	body: string;
}

function parseEventBlocks(body: string): EventBlock[] {
	const out: EventBlock[] = [];
	let fence = false;
	let cur: EventBlock | null = null;
	const flush = (): void => {
		if (cur) out.push(cur);
		cur = null;
	};
	for (const line of body.split("\n")) {
		if (FENCE_RE.test(line)) {
			fence = !fence;
			continue;
		}
		if (fence) continue;
		const m = /^#{3,4}\s+(E-\d+[a-z]?)(?:[\s：:]|$)/.exec(line);
		if (m) {
			flush();
			cur = { id: m[1], body: `${line}\n` };
			continue;
		}
		if (cur) {
			if (/^#{4,}\s/.test(line)) flush(); // 任何 #### 级标题（含非 E-）终止当前事件小节——字段不跨节泄漏
			else cur.body += `${line}\n`;
			continue;
		}
		if (/^#{1,3}\s/.test(line)) {
			flush(); // 其他 ≤### 级标题＝当前块结束
			continue;
		}
	}
	flush();
	return out;
}

/** 字段非空且非占位值（标签容忍加粗；口径与 storyline_docs.fieldOf 一致） */
function hasFilledField(block: string, label: string): boolean {
	const re = new RegExp(`^[-*]\\s*\\*{0,2}\\s*${label}\\s*\\*{0,2}\\s*[：:]\\s*(.+)$`, "m");
	const m = re.exec(block);
	if (!m) return false;
	const v = m[1].replace(/\*\*/g, "").trim();
	return !BLANK_VALUE_RE.test(v);
}

function scanEventFields(text: string): PlanTensionIssue[] {
	// v0.4.33+ 彻底分工：事件详表移入人物章（「#### E-…」小节）——主文档旧「事件详表」节与人物章两处都扫、按 ID 去重
	const blocks: EventBlock[] = [];
	const seen = new Set<string>();
	const collect = (list: EventBlock[]): void => {
		for (const b of list) {
			if (seen.has(b.id)) continue;
			seen.add(b.id);
			blocks.push(b);
		}
	};
	const sec = splitDocByH2(text).sections.find((s) => s.heading.includes("事件详"));
	if (sec) collect(parseEventBlocks(sec.body));
	for (const p of splitPlanOutput(text).persons) collect(parseEventBlocks(p.body));
	if (!blocks.length) return []; // 无 E-… 块（纯表格等其他格式）＝解析不了，放行
	const missingCost: string[] = [];
	const missingRes: string[] = [];
	for (const b of blocks) {
		if (!hasFilledField(b.body, "代价")) missingCost.push(b.id);
		if (!hasFilledField(b.body, "阻力")) missingRes.push(b.id);
	}
	const out: PlanTensionIssue[] = [];
	if (missingCost.length) out.push({ kind: "eventField", detail: `事件 ${missingCost.join("、")} 缺非空「代价」字段（写在该线的「#### E-…」事件小节或主文档「事件详表」）` });
	if (missingRes.length) out.push({ kind: "eventField", detail: `事件 ${missingRes.join("、")} 缺非空「阻力」字段（写在该线的「#### E-…」事件小节或主文档「事件详表」）` });
	return out;
}

// ---------- 人物章：暗线揭示节点 / 交汇对称 ----------

/** 人物章全部线条目（## 事件线 · <人名> / ### L-…）；无人物章＝空表 */
function collectLineEntries(text: string): StorylineRef[] {
	const out: StorylineRef[] = [];
	for (const p of splitPlanOutput(text).persons) {
		for (const e of parseLineBlocks(p.body, 3, p.name)) out.push(e);
	}
	return out;
}

function scanRevealNodes(entries: StorylineRef[]): PlanTensionIssue[] {
	const missing: string[] = [];
	for (const e of entries) {
		if (e.type.includes("暗线") && BLANK_VALUE_RE.test(e.reveal.trim())) missing.push(`${e.id} ${e.name}`);
	}
	if (!missing.length) return [];
	return [{ kind: "revealNode", detail: `暗线 ${missing.join("、")} 缺「揭示节点」字段或取值为空（要求每条暗线写明揭示节点）` }];
}

/** 交汇线字段 → 引用的 L-ID（去重、剔自引） */
function crossRefsOf(e: StorylineRef): string[] {
	const found = e.cross.match(/L-\d+/g) ?? [];
	const seen = new Set<string>();
	const out: string[] = [];
	for (const id of found) {
		if (id === e.id || seen.has(id)) continue;
		seen.add(id);
		out.push(id);
	}
	return out;
}

function scanCrossings(entries: StorylineRef[]): PlanTensionIssue[] {
	if (!entries.some((e) => e.cross.trim())) return []; // 没有任何线填了交汇线＝解析不了，放行
	const byId = new Map<string, StorylineRef>();
	for (const e of entries) byId.set(e.id, e);
	const out: PlanTensionIssue[] = [];
	const seen = new Set<string>();
	const push = (it: PlanTensionIssue): void => {
		const key = `${it.kind}|${it.detail}`;
		if (seen.has(key)) return;
		seen.add(key);
		out.push(it);
	};
	for (const e of entries) {
		for (const refId of crossRefsOf(e)) {
			const other = byId.get(refId);
			if (!other) {
				push({ kind: "crossDangling", detail: `${e.id}（${e.name}）的交汇线引用了不存在的线 ${refId}` });
				continue;
			}
			if (!crossRefsOf(other).includes(e.id)) {
				push({ kind: "crossAsym", detail: `交汇不对称：${e.id}（${e.name}）标注与 ${refId}（${other.name}）交汇，但 ${refId} 的交汇线未回指 ${e.id}` });
			}
		}
	}
	return out;
}

// ---------- 入口 ----------

/** 张力结构闸门：对完整定稿做确定性扫描（调用方须先判定保存模式＝full 再调）。返回空＝全部达标（或可解析节均达标） */
export function scanPlanTension(text: string): PlanTensionIssue[] {
	if (!text.trim()) return [];
	const entries = collectLineEntries(text);
	const issues: PlanTensionIssue[] = [];
	for (const fn of [scanTensionCurve, scanEscalation, scanEventFields]) issues.push(...fn(text));
	issues.push(...scanRevealNodes(entries));
	issues.push(...scanCrossings(entries));
	return issues;
}

/** v0.4.30+ 「保存方案」把张力结构检查的剩余未达标项程序追加进文档「待确认清单」节（阻断项）：
 *  无该节＝文末补一个专节；有该节且正文为「无」＝替换该行；否则节末追加。issues 空＝原样返回。 */
export function appendPendingTensionIssues(text: string, issues: PlanTensionIssue[]): string {
	if (!issues.length || !text.trim()) return text;
	const lines = issues.map((it) => `- 【阻断项 · 张力结构检查】${KIND_LABELS[it.kind]}：${it.detail}（插件确定性扫描结果；请人工确认或让 AI 重新规划该项）`);
	const split = splitDocByH2(text);
	const idx = split.sections.findIndex((s) => s.heading.includes("待确认"));
	if (idx < 0) {
		const parts = [split.preamble, ...split.sections.map((s) => s.body)].filter((p) => p.trim());
		parts.push(`## 待确认清单（插件张力结构检查 · 未决项）\n\n${lines.join("\n")}`);
		return parts.join("\n\n").replace(/\n+$/, "") + "\n";
	}
	const sec = split.sections[idx];
	const nl = sec.body.indexOf("\n");
	const head = nl < 0 ? sec.body : sec.body.slice(0, nl);
	const body = (nl < 0 ? "" : sec.body.slice(nl + 1)).trim();
	sec.body = body && !/^\s*无\s*$/.test(body) ? `${head}\n\n${body}\n\n${lines.join("\n")}` : `${head}\n\n${lines.join("\n")}`;
	const kept = [split.preamble, ...split.sections.map((s) => s.body)].filter((p) => p.trim());
	return kept.join("\n\n").replace(/\n+$/, "") + "\n";
}