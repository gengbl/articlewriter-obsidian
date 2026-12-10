import type { StatusDetail, StatusTyping } from "./status_view";

/** 仪表盘「卷状态」行：卷内章节数与实时字数（由 StatusDetail.chapters 现场聚合，不读状态文档的过期值） */
export interface DashboardVolumeRow {
	id: string;
	name: string;
	order: number;
	active: boolean;
	chapters: number;
	words: number;
	/** v0.4.21+ 该卷字数 ÷ 全部卷字数（＝「卷状态」条形宽度）；全书零字数＝按卷数等分 */
	share: number;
}

/** 仪表盘「当前章」信息（不再输出整本章节列表，只留当前章与卷归属） */
export interface DashboardChapterRow {
	key: string;
	num: number;
	title: string;
	words: number;
	active: boolean;
	volumeId?: string;
	volumeName: string;
}

/** 仪表盘展示模型（纯数据、无 DOM）：小说状态＋进度比例＋卷状态＋今日码字 */
export interface DashboardModel {
	storyName: string;
	title: string;
	genre: string;
	writingStyle: string;
	createdAt: string;
	updatedAt: string;
	useVolumes: boolean;
	chapterCount: number;
	totalWords: number;
	totalChars?: number;
	currentChapter: DashboardChapterRow | null;
	currentVolumeName: string;
	volumes: DashboardVolumeRow[];
	/** v0.4.21+ 全部章节（阅读序）＝「小说状态」体量条的格子数据（同一份已排好序的列表，不额外读盘） */
	chapters: DashboardChapterRow[];
	/** 有卷模式下仍未归卷的章节（书稿根域）——卷状态区据此给一行提示 */
	unassignedChapters: number;
	unassignedWords: number;
	/** 每章目标字数（《故事状态.md》word_range 中值），用于本章进度与体量条热度 */
	chapterTargetWords: number;
	/** v0.4.23+ 每章字数下限（word_range 下限，用户拍板＝达标判定用下限）＝「章节数」卡的达标线（达标＝本章字数 ≥ 下限）；缺失回落中值 */
	chapterMinWords: number;
	/** v0.4.21+ 日更额度（《故事状态.md》daily_words）；0＝未配置＝水位计按默认及格线 4000 画 */
	dailyTargetWords: number;
	/** v0.4.23+ 全书目标分母来源标记：true＝《故事状态.md》book_words（计划值，章节增减不影响目标）；false＝「章数 × 每章目标」推算（旧口径）——数字卡 tip 据此措辞 */
	bookTargetExplicit: boolean;
	/** v0.4.23+ 写作周期终点（《故事状态.md》plan_end，YYYY-MM-DD）；**起点＝`createdAt` 创建日（不另存字段）**；终点缺失/非法或创建日不可解析＝周期块走未设置引导（判定在 `buildDashboardPlan`） */
	planEnd?: string;
	/** 全书目标字数＝**book_words 计划值优先**（v0.4.23+，设了就直接用），未设＝章节数 × 每章目标（两者都不成立时也是 0） */
	bookTargetWords: number;
	/** 进度比例（不封顶；渲染时按各自口径 clamp＝数字卡显示真值、横条填充封顶） */
	bookProgress: number;
	chapterProgress: number;
	/** 今天的码字聚合（《码字记录.md》按天汇总＋未落盘当前段）；无记录＝null */
	today: { chars: number; activeMs: number; pauseMs: number; segments: number; live?: boolean } | null;
}

/** 章节阅读序：未归卷（书稿根域）在前，其后按《卷.md》order、卷内按本地章号升序（与写字台书稿树同序） */
function chapterSortKey(c: DashboardChapterRow, volOrder: Map<string, number>): number[] {
	return [c.volumeId ? volOrder.get(c.volumeId) ?? Number.MAX_SAFE_INTEGER : -1, c.num];
}

/**
 * 把写字台快照里的当前书详情＋码字统计拼成仪表盘模型（纯函数，供 `dashboard_view` 渲染与单测）。
 * 所有字数取 `StatusDetail` 的实时统计值，不读《故事状态.md》里可能过期的 words/total_words。
 */
export function buildDashboardModel(detail: StatusDetail, typing: StatusTyping | null): DashboardModel {
	const useVolumes = detail.useVolumes !== false;
	const volName = new Map(detail.volumes.map((v) => [v.id, v.name]));
	const volOrder = new Map(detail.volumes.map((v) => [v.id, v.order]));
	const chapters: DashboardChapterRow[] = detail.chapters
		.map((c) => ({ key: c.key, num: c.num, title: c.title, words: c.words, active: c.active, volumeId: c.volumeId, volumeName: c.volumeId ? volName.get(c.volumeId) ?? c.volumeId : "" }))
		.sort((a, b) => { // 按阅读序排序（根域在前、卷按 order、卷内按本地号）
			const [ao, an] = chapterSortKey(a, volOrder);
			const [bo, bn] = chapterSortKey(b, volOrder);
			return ao !== bo ? ao - bo : an !== bn ? an - bn : a.key.localeCompare(b.key);
		});
	const volumesAgg = detail.volumes
		.map((v) => {
			const own = chapters.filter((c) => c.volumeId === v.id);
			return { id: v.id, name: v.name, order: v.order, active: v.active || detail.currentVolume === v.id, chapters: own.length, words: own.reduce((s, c) => s + c.words, 0) };
		})
		.sort((a, b) => (a.order !== b.order ? a.order - b.order : a.name.localeCompare(b.name, "zh")));
	// v0.4.21+「卷状态」条形宽度＝该卷字数占比（新书全书零字数＝按卷数等分，不留空条）
	const volumesTotal = volumesAgg.reduce((s, v) => s + v.words, 0);
	const volumes: DashboardVolumeRow[] = volumesAgg.map((v) => ({ ...v, share: volumesTotal > 0 ? v.words / volumesTotal : volumesAgg.length > 0 ? 1 / volumesAgg.length : 0 }));
	const currentChapter = chapters.find((c) => c.active) ?? null;
	const unassigned = chapters.filter((c) => !c.volumeId);
	let currentVolumeName = "";
	if (useVolumes) {
		const cv = detail.currentVolume ? volumes.find((v) => v.id === detail.currentVolume) : volumes.find((v) => v.active);
		currentVolumeName = cv?.name ?? currentChapter?.volumeName ?? "";
	}
	const today = typing ? typing.daily[typing.todayKey] ?? null : null;
	const chapterTargetWords = Math.max(0, Math.round(detail.chapterTargetWords));
	// v0.4.23+ 全书目标分母＝计划值优先（用户要求＝设了 book_words 就用它算各个进度）：设了＝直接用它（章节增减不影响目标）；未设回落旧口径「章数 × 每章目标」
	const planBookWords = detail.bookWords != null && detail.bookWords > 0 ? detail.bookWords : 0;
	const bookTargetExplicit = planBookWords > 0;
	const bookTargetWords = bookTargetExplicit ? planBookWords : chapterTargetWords * chapters.length;
	return {
		storyName: detail.storyName,
		title: detail.title,
		genre: detail.genre,
		writingStyle: detail.writingStyle,
		createdAt: detail.createdAt,
		updatedAt: detail.updatedAt,
		useVolumes,
		chapterCount: chapters.length,
		totalWords: detail.totalWords,
		totalChars: detail.totalChars,
		currentChapter,
		currentVolumeName,
		volumes,
		chapters,
		unassignedChapters: unassigned.length,
		unassignedWords: unassigned.reduce((s, c) => s + c.words, 0),
		chapterTargetWords,
		chapterMinWords: Math.max(0, Math.round(detail.chapterMinWords ?? 0)) || chapterTargetWords, // v0.4.23+ 达标线＝word_range 下限（缺失/0 回落中值）
		dailyTargetWords: Math.max(0, Math.round(detail.dailyTargetWords ?? 0)),
		bookTargetExplicit, // v0.4.23+ 分母来源＝book_words 计划值（tip 措辞用）
		planEnd: detail.planEnd, // v0.4.23+ 写作周期终点（起点＝createdAt 创建日；有效性在 buildDashboardPlan 判）
		bookTargetWords,
		bookProgress: bookTargetWords > 0 ? detail.totalWords / bookTargetWords : 0,
		chapterProgress: currentChapter && chapterTargetWords > 0 ? currentChapter.words / chapterTargetWords : 0,
		today: today ? { chars: today.chars, activeMs: today.activeMs, pauseMs: today.pauseMs, segments: today.segments, live: today.live } : null,
	};
}

/**
 * v0.4.21+ 「小说状态」体量条（A＋B＋C）＝把全书结构画成一根横条：
 * **段＝卷（宽度∝该卷字数）**、**段内每格＝一章（宽度∝该章字数）**、**格子颜色深浅＝本章字数 vs 每章目标（C）**、
 * **段描边＝当前卷**、**段内小三角＝当前章位置**。纯计算、无 DOM＝可单测；渲染只在 `dashboard_view`。
 * 口径：段序＝阅读序（未归卷在最前，其后按《卷.md》order）；字数全为 0（新书）＝按段数/章数等分，不留空白条；
 * 空卷（0 章）也画段＝方形空格子（v0.4.24+）；格子「达标」档的判定线＝word_range 下限（v0.4.24+ 应要求，与「章节数」卡同口径）。
 */
export type DashboardCellHeat = "empty" | "short" | "done" | "over";

/** 本章字数相对每章目标的档位（0 字＝empty；<目标＝short；1~2 倍＝done；>2 倍＝over）。目标≤0＝一律 done（无目标不比） */
export function dashboardCellHeat(words: number, targetWords: number): DashboardCellHeat {
	if (words <= 0) return "empty";
	if (targetWords <= 0) return "done";
	const ratio = words / targetWords;
	if (ratio < 1) return "short";
	if (ratio > 2) return "over";
	return "done";
}

export interface DashboardStructureCell {
	key: string;
	num: number;
	title: string;
	words: number;
	active: boolean;
	heat: DashboardCellHeat;
	/** 段内宽度占比（按字数；段内字数全为 0＝等分） */
	share: number;
}

export interface DashboardStructureSegment {
	id: string;
	/** `volume`＝一卷一段；`ungrouped`＝有卷模式下还没挂卷的章（灰段＝提醒）；`flat`＝无卷模式下的「全书」单段（v0.4.21+＝与有卷模式同一热度色系，不做灰） */
	kind: "ungrouped" | "volume" | "flat";
	label: string;
	active: boolean;
	chapterCount: number;
	words: number;
	/** 整条里的宽度占比（按字数；全书字数为 0＝按段数等分） */
	share: number;
	cells: DashboardStructureCell[];
	/** 当前章在段内的水平位置（0..1，取该格中心）；该段没有当前章＝null */
	marker: number | null;
}

export interface DashboardStructure {
	segments: DashboardStructureSegment[];
	totalWords: number;
	/** 格子着色的达标线＝`chapterMinWords`（v0.4.24+ 应要求＝达标判定改用 word_range **下限**，与「章节数」卡 metCount 同一口径；不再用中值） */
	metLineWords: number;
}

export function buildDashboardStructure(m: DashboardModel): DashboardStructure {
	const target = m.chapterMinWords; // v0.4.24+ 应要求＝格子「达标」档＝字数 ≥ word_range 下限（原中值）；「超两倍」＝下限的 2 倍，同口径联动
	const groups: { id: string; kind: "ungrouped" | "volume" | "flat"; label: string; active: boolean; items: DashboardChapterRow[] }[] = [];
	const ungrouped = m.useVolumes ? m.chapters.filter((c) => !c.volumeId) : m.chapters.slice(); // 无卷模式＝整本书一段（不按 volumeId 拆）
	// 无卷模式（扁平「书 → 章」）＝这一组是全书本身，不是「漏挂卷」＝kind:flat（走热度着色）；有卷模式下才叫未归卷＝灰段
	if (ungrouped.length) groups.push({ id: "__ungrouped__", kind: m.useVolumes ? "ungrouped" : "flat", label: m.useVolumes ? "未归卷" : "全书", active: false, items: ungrouped });
	for (const v of m.volumes) {
		const items = m.chapters.filter((c) => c.volumeId === v.id);
		// v0.4.24+ 应要求＝空卷也画段（原来 0 章的卷整段跳过＝新建的卷在体量条上看不见）：
		// 空段＝0 格 0 字、share 0（非稀疏下 grow 0），靠 CSS `min-width: var(--aw-db-struct-h)` 兜底成与条同高的方形空格子；悬停 tip 报「0 章 · 0 字」
		groups.push({ id: v.id, kind: "volume", label: v.name, active: v.active, items });
	}
	const totalWords = m.chapters.reduce((s, c) => s + c.words, 0);
	const equalShare = groups.length > 0 ? 1 / groups.length : 0;
	const segments: DashboardStructureSegment[] = groups.map((g) => {
		const words = g.items.reduce((s, c) => s + c.words, 0);
		const cellEqual = g.items.length > 0 ? 1 / g.items.length : 0;
		const activeIndex = g.items.findIndex((c) => c.active);
		return {
			id: g.id,
			kind: g.kind,
			label: g.label,
			active: g.active,
			chapterCount: g.items.length,
			words,
			share: totalWords > 0 ? words / totalWords : equalShare,
			cells: g.items.map((c) => ({
				key: c.key,
				num: c.num,
				title: c.title,
				words: c.words,
				active: c.active,
				heat: dashboardCellHeat(c.words, target),
				share: words > 0 ? c.words / words : cellEqual,
			})),
			marker: activeIndex >= 0 ? (activeIndex + 0.5) / g.items.length : null,
		};
	});
	return { segments, totalWords, metLineWords: target };
}

/** 码字柱状图时间粒度：日/周/月（周＝周一起，与码字日历同口径） */
export type DashboardChartUnit = "day" | "week" | "month";
/** 码字柱状图单个时间桶：三项指标均为该桶内按天数据之和（周/月＝综合统计值） */
export interface DashboardChartBucket {
	key: string;
	label: string;
	startMs: number;
	chars: number;
	activeMs: number;
	pauseMs: number;
}

/**
 * 柱状图 x 轴显示文案（v0.4.19+）：
 * - 日粒度：只在每月 1 日显示「M月」，其它日期只显示日号；
 * - 周粒度：只有包含某月 1 日的那一周显示「M月」，其它周显示周起始日号；
 * - 月粒度：显示「YYYY-MM」。
 */
/**
 * v0.4.24+ 美化整改＝X 轴标签统一「M/D」＋自动疏化（原来＝裸日号与「N月」混排、日桶 26px 一格一条太密）：
 * - 日桶：只在**奇数日**显示「M/D」（≈隔天一标；按日历奇偶判＝不随刷新漂移），疏掉的桶回空串＝占位 div 仍保住对齐；
 * - 周桶：46px 间距放得下＝全显「M/D」（周起点）；
 * - 月桶：64px 间距＝维持「YYYY-MM」（无歧义）。
 * 完整日期悬停 tip 里始终有（渲染层拼），这里只管轴上这一行。
 */
export function dashboardChartAxisLabel(startMs: number, unit: DashboardChartUnit): string {
	const d = new Date(startMs);
	if (unit === "month") return `${String(d.getFullYear())}-${pad2(d.getMonth() + 1)}`;
	if (unit === "day") return d.getDate() % 2 === 1 ? `${String(d.getMonth() + 1)}/${String(d.getDate())}` : "";
	return `${String(d.getMonth() + 1)}/${String(d.getDate())}`;
}

/**
 * v0.4.21+ 柱图「码字」柱的着色＝按离日更及格线的远近连续渐变（有及格线代替热力条看纪律）。
 * 返回可直接喂给 `setCssStyles` 的 background 值（颜色全部走主题 token＝换主题跟着换）：
 * - 未达线＝强调色从 25%（很淡）线性升到 100%（刚好及格＝实心强调色）；
 * - 达线到两倍＝强调色继续混进 `--aw-db-heat-over`（超两倍档＝压深/提亮），越高越深；
 * - 没有及格线（`passWords<=0`）＝退回实心强调色（旧行为）。
 */
export function dashboardBarColor(chars: number, passWords: number): string {
	if (passWords <= 0) return "var(--aw-db-color-chars)";
	const r = Math.max(0, chars) / passWords;
	if (r <= 1) return `color-mix(in srgb, var(--interactive-accent) ${String(25 + Math.round(75 * r))}%, var(--aw-db-surface-2))`;
	const over = Math.min(1, r - 1); // 1 倍→0%，2 倍及以上→100%
	return `color-mix(in srgb, var(--aw-db-heat-over) ${String(Math.round(over * 100))}%, var(--interactive-accent))`;
}

function pad2(n: number): string {
	return n < 10 ? `0${String(n)}` : String(n);
}

function localDayStart(ms: number): number {
	const d = new Date(ms);
	return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function localDayKey(ms: number): string {
	const d = new Date(ms);
	return `${String(d.getFullYear())}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function addLocalDays(ms: number, n: number): number {
	const d = new Date(ms);
	return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime();
}

function localWeekStart(ms: number): number {
	const d = new Date(localDayStart(ms));
	return addLocalDays(localDayStart(ms), -((d.getDay() + 6) % 7));
}

function localMonthStart(ms: number): number {
	const d = new Date(ms);
	return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
}

/** 解析书创建时间：date-only 按本地日；带时间/时区的 ISO 先 Date.parse 再取本地日（防 UTC 日期偏前一天） */
function parseCreatedDay(createdAt: string): number | null {
	const s = createdAt.trim();
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
	if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
	const t = Date.parse(s);
	return Number.isNaN(t) ? null : localDayStart(t);
}

/** 无创建时间时回落到《码字记录.md》最早一天；再没有就从今天往前 20 天（含今天） */
function fallbackChartStart(daily: StatusTyping["daily"], today: number): number {
	let earliest: number | null = null;
	for (const key of Object.keys(daily)) {
		const ms = parseCreatedDay(key);
		if (ms == null || ms > today) continue;
		if (earliest == null || ms < earliest) earliest = ms;
	}
	return earliest ?? addLocalDays(today, -19);
}

/**
 * 码字柱状图数据（纯函数，供仪表盘渲染与单测）：
 * - 起点＝书《故事状态.md》created_at 的本地日；终点＝今天（含）；无创建时间回落最早记录/最近 20 天。
 * - **v0.4.24+ 应要求＝绘制整个横轴、当前日期在中间**：未来补与过去同长（D−1 天）的空桶＝今天恰为全轴正中那桶；
 *   未来的桶三项全 0＝轴与标签照画、柱为空。
 * - 日粒度逐天补齐（无记录日＝0，图不会断）；周/月粒度把区间内各天 `chars/activeMs/pauseMs` 求和。
 * - 周从周一开始，与码字日历一致；月按自然月；首尾桶允许不完整。
 */
export function buildDashboardChart(
	daily: StatusTyping["daily"],
	createdAt: string,
	unit: DashboardChartUnit,
	nowMs: number = Date.now(),
): DashboardChartBucket[] {
	const today = localDayStart(nowMs);
	const created = parseCreatedDay(createdAt);
	let start = created ?? fallbackChartStart(daily, today);
	if (start > today) start = today; // 创建时间在未来/时区异常：至少显示今天
	const buckets = new Map<number, DashboardChartBucket>();
	// 建桶/取桶（过去与未来两段共用＝代码重用）
	const bucketFor = (day: number): DashboardChartBucket => {
		const bucketStart = unit === "day" ? day : unit === "week" ? localWeekStart(day) : localMonthStart(day);
		let b = buckets.get(bucketStart);
		if (!b) {
			const label = unit === "month"
				? `${String(new Date(bucketStart).getFullYear())}-${pad2(new Date(bucketStart).getMonth() + 1)}`
				: `${pad2(new Date(bucketStart).getMonth() + 1)}-${pad2(new Date(bucketStart).getDate())}`;
			b = { key: unit === "month" ? label : localDayKey(bucketStart), label, startMs: bucketStart, chars: 0, activeMs: 0, pauseMs: 0 };
			buckets.set(bucketStart, b);
		}
		return b;
	};
	for (let day = start; day <= today; day = addLocalDays(day, 1)) {
		const b = bucketFor(day);
		const d = daily[localDayKey(day)];
		if (!d) continue;
		b.chars += d.chars;
		b.activeMs += d.activeMs;
		b.pauseMs += d.pauseMs;
	}
	// v0.4.24+ 应要求＝绘制整个横轴、当前日期在中间：未来补与过去同长的空桶
	//  （过去＝start..today 共 D 天、未来补 D−1 天＝今天恰为全轴正中那桶；未来的桶三项全 0＝轴与 X 轴标签照画、
	//  柱自然为空——《码字记录.md》不可能有未来日期的记录，无需特判；周/月粒度按天镜像＝桶数近似对半）
	const futureDays = Math.max(0, Math.round((today - start) / 86_400_000));
	for (let i = 1; i <= futureDays; i++) bucketFor(addLocalDays(today, i));
	return [...buckets.values()].sort((a, b) => a.startMs - b.startMs);
}

// ---------- v0.4.21+「写作节奏 / 完成度预测 / 章节体检 / 待补清单 / 面板健康度」（全部零额外读盘：只吃已有快照） ----------

/** 「写作节奏」＝从《码字记录.md》按天聚合里算出来的习惯指标（无记录＝null，视图不画这一行） */
export interface DashboardRhythm {
	/** 有码字记录的天数（净增字数 > 0 才算写过） */
	activeDays: number;
	/** 连续写作天数：今天没写不断链（今天有字先计今天，再从前一天往前数连续有字的天） */
	streak: number;
	/** 近 7 / 14 个自然日的日均净增字数（没写的天按 0 计入＝真实节奏，不只看有字的日子） */
	avg7: number;
	avg14: number;
	/** 最近一个有字的日子（`YYYY-MM-DD`）；整本没有记录＝null */
	lastActiveKey: string | null;
	/** 距上次动笔 X 天（今天写过＝0；昨天＝1）；无记录＝null */
	daysSinceLast: number | null;
}

/** `YYYY-MM-DD` → 本地零点 ms（非法串＝null） */
function parseDayKey(key: string): number | null {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
	if (!m) return null;
	const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
	return Number.isNaN(d.getTime()) ? null : localDayStart(d.getTime());
}

export function buildDashboardRhythm(typing: StatusTyping | null, nowMs: number): DashboardRhythm | null {
	if (!typing) return null;
	const days = new Map<string, number>(); // 只有净增字数 > 0 的日期才登记（《码字记录.md》零字段不算动笔）
	for (const [key, d] of Object.entries(typing.daily)) if (d.chars > 0) days.set(key, d.chars);
	if (!days.size) return null;
	const today = localDayStart(nowMs);
	const charsOf = (dayMs: number): number => days.get(localDayKey(dayMs)) ?? 0;

	let streak = 0;
	let cursor = today;
	if (charsOf(cursor) > 0) streak++; // 今天有字先记今天；今天还没写＝不记也不断更，从昨天往前数
	cursor = addLocalDays(cursor, -1);
	while (charsOf(cursor) > 0) { streak++; cursor = addLocalDays(cursor, -1); }

	const sumDays = (n: number): number => {
		let s = 0;
		for (let i = 0; i < n; i++) s += charsOf(addLocalDays(today, -i));
		return s;
	};

	let lastMs: number | null = null;
	for (const key of days.keys()) {
		const ms = parseDayKey(key);
		if (ms != null && (lastMs == null || ms > lastMs)) lastMs = ms;
	}
	return {
		activeDays: days.size,
		streak,
		avg7: Math.round(sumDays(7) / 7),
		avg14: Math.round(sumDays(14) / 14),
		lastActiveKey: lastMs != null ? localDayKey(lastMs) : null,
		// DST 日跨度可能不是整 86400000＝用 round 兜掉一小时误差
		daysSinceLast: lastMs != null ? Math.max(0, Math.round((today - lastMs) / 86400000)) : null,
	};
}

/** 未设置日更额度时，图表上的「日更及格线」兜底值（字/天） */
export const DEFAULT_DAILY_WORDS = 4_000;

/**
 * v0.4.21+ 图表「日更及格线」取数＝设了日更额度用额度（《故事状态.md》daily_words），
 * 没设则兜底 {@link DEFAULT_DAILY_WORDS}（4000）＝「今日码字」卡水位计与柱图橙虚线共用这一个分母。
 */
export function resolveDailyPassWords(targetWords: number): number {
	const target = Math.round(targetWords);
	return target > 0 ? target : DEFAULT_DAILY_WORDS;
}

/**
 * v0.4.21+ 通用「进度条」口径＝两根横条（本章进度＋数字卡水位计/形状填充）**共用一份计算与一套样式**（原来各写一遍、逐字段重复；v0.4.24+「每日额度」横条已删＝额度设置口搬进「今日码字」卡）。
 * 填充封顶 100%、超额另报＝不靠缩放撒谎；目标≤0 ＝ `hasBar:false`（视图只画一行引导，不画空条）。
 */
export interface DashboardProgress {
	/** 目标已配置＝true；false＝视图只画一行引导 */
	hasBar: boolean;
	chars: number;
	target: number;
	/** 当前值 ÷ 目标（不封顶，可能 >1） */
	ratio: number;
	/** 填充宽度＝clamp 0..1 */
	fill: number;
	reached: boolean;
	/** 还差多少字（已达到＝0） */
	remaining: number;
	/** 超出目标的字数（未达到＝0） */
	excess: number;
}

export function buildDashboardProgress(chars: number, targetWords: number): DashboardProgress {
	const value = Math.max(0, Math.round(chars));
	const target = Math.max(0, Math.round(targetWords));
	if (target <= 0) return { hasBar: false, chars: value, target: 0, ratio: 0, fill: 0, reached: false, remaining: 0, excess: 0 };
	return {
		hasBar: true,
		chars: value,
		target,
		ratio: value / target,
		fill: Math.min(1, value / target),
		reached: value >= target,
		remaining: Math.max(0, target - value),
		excess: Math.max(0, value - target),
	};
}

/**
 * v0.4.23+「写作周期」（用户要求＝故事状态记录开书到结束的计划，仪表盘正文顶部单独长条展示时间进度（v0.4.24+「今日待办」搬进头部行后＝周期条即正文第一块））：
 * **起点＝本书创建日（`createdAt` 的日期部分，用户拍板＝不另设开始字段）、终点＝《故事状态.md》`plan_end`**。
 * 时间进度＝已耗时 ÷ 计划总时长（线性平均）；**全书进度 < 时间进度＝落后**，视图据此把「剩余时间」段标成紧急色（红色 bad 档）。
 * 日期口径＝本地日历日（YYYY-MM-DD；`plan_end` 已由 `state_doc.normalizePlanDate` 验过、创建日时间戳只取前 10 位，这里再兜一层防脏值）；
 * 天数差按 UTC 零点毫秒差取整＝不受 DST 影响。终点缺失/非法、创建日缺失/非法、或终点早于创建日＝`null`（视图走未设置引导）。
 */
export interface DashboardPlan {
	/** 周期起点＝创建日的日期部分（YYYY-MM-DD） */
	start: string;
	end: string;
	/** 计划总天数＝终点 − 起点（同日＝0） */
	totalDays: number;
	/** 已耗天数＝今天 − 起点（clamp 0..totalDays） */
	elapsedDays: number;
	/** 剩余天数＝totalDays − elapsedDays（已过期＝0） */
	remainingDays: number;
	/** 逾期天数＝今天超过终点的天数（未逾期＝0） */
	overdueDays: number;
	/** 时间进度＝elapsedDays ÷ totalDays（clamp 0..1；totalDays=0 时今天已到终点＝1） */
	timeRatio: number;
	/** 落后＝全书进度 < 时间进度（视图据此给剩余时间段上紧急色） */
	behind: boolean;
	/** v0.4.23+ 落后幅度＝timeRatio − bookProgress（可为负＝领先）；视图据此把红色渐变深浅随落后程度连续变化（越贴近落后线越浅、越深越纯红） */
	lag: number;
}

/** YYYY-MM-DD → UTC 零点毫秒（非法日期/不存在的日历日＝null）；只用正则＋Date.UTC 回环校验，不依赖运行时区 */
function planDayMs(key: string): number | null {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
	if (!m) return null;
	const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
	const d = new Date(ms);
	const canon = `${String(d.getUTCFullYear()).padStart(4, "0")}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
	return canon === key ? ms : null;
}

export function buildDashboardPlan(createdAt: string | undefined, planEnd: string | undefined, bookProgress: number, nowMs: number): DashboardPlan | null {
	if (!planEnd) return null;
	const end = planDayMs(planEnd);
	if (end == null) return null;
	// 起点＝创建日的日期部分（created_at 是本地时间戳 `YYYY-MM-DDTHH:MM:SS…`，取前 10 位即当地日历日）
	const startKey = createdAt ? createdAt.slice(0, 10) : "";
	const s = planDayMs(startKey);
	if (s == null || end < s) return null;
	// 「今天」＝本地日历日（nowMs 的年月日）→ 同一 UTC 轴上比较
	const nd = new Date(nowMs);
	const today = planDayMs(`${nd.getFullYear()}-${String(nd.getMonth() + 1).padStart(2, "0")}-${String(nd.getDate()).padStart(2, "0")}`);
	if (today == null) return null;
	const DAY = 86_400_000;
	const totalDays = Math.round((end - s) / DAY);
	const rawElapsed = Math.round((today - s) / DAY);
	const elapsedDays = Math.min(Math.max(rawElapsed, 0), totalDays);
	const timeRatio = totalDays > 0 ? elapsedDays / totalDays : rawElapsed >= 0 ? 1 : 0;
	return {
		start: startKey,
		end: planEnd,
		totalDays,
		elapsedDays,
		remainingDays: totalDays - elapsedDays,
		overdueDays: rawElapsed > totalDays ? rawElapsed - totalDays : 0,
		timeRatio,
		behind: bookProgress < timeRatio,
		lag: timeRatio - bookProgress, // v0.4.23+ 落后幅度（负＝领先）＝红色渐变深浅的连续量
	};
}

/**
 * v0.4.22+「小说状态」四枚数字卡的进度条口径（用户要求＝卡片用进度条表示进度）；**v0.4.23+ 四枚卡改圆环进度**（用户要求）；**v0.4.24+ 再改「一义一形」**（用户选定方案 A＝章节数/今日码字/总字数改点阵/水位计/半圆表盘，全书进度应要求保留圆环），口径始终不变、只换图形：
 * - **总字数卡（v0.4.23+ 新增分母）**＝不含标点字数 ÷ **含标点字数**（`totalWords`÷`totalChars`）＝纯文字占比（含标点 ≥ 不含标点恒成立＝比值 ≤1 不会溢出）；两者差额＝标点/符号数。`totalChars` 缺失（旧状态文档未同步）＝`null`（只画空槽）。
 * - 全书进度＝总字数 ÷ 全书目标（章数 × 每章目标）；章节数＝**达标章数 ÷ 估算总章数**（v0.4.23+＝全书目标 ÷ word_range 中值，未设计划字数时＝现有章数）；今日码字＝今日码字 ÷ **日更及格线**（v0.4.23+＝设了 daily_words 取它、没设兜底 4000）。
 * 四个分母都走同一个 `buildDashboardProgress`＝填充封顶 100%、超额照实（读数不封顶）。
 * **分母不成立返回 `null`**（没设每章目标／没有章节／含标点字数未同步）＝只画空槽不画填充，卡上的小字已经在说明原因。
 */
export interface DashboardCardMeters {
	/** 「全书进度」卡 */
	progress: DashboardProgress | null;
	/** 「章节数」卡（v0.4.23+ 分母＝估算总章数、分子＝达标章数；未设计划字数时估算总章数＝现有章数＝旧达标率口径不变） */
	count: DashboardProgress | null;
	/** 「今日码字」卡（v0.4.23+ 分母＝日更及格线＝设了 daily_words 取它、没设兜底默认 4000＝形状永远有分母） */
	today: DashboardProgress | null;
	/** 「总字数」卡（v0.4.23+，分母＝含标点字数、分子＝不含标点字数＝纯文字占比；含标点字数未同步＝null） */
	total: DashboardProgress | null;
}

/**
 * v0.4.23+ 估算总章数＝全书目标字数 ÷ 每章目标（《故事状态.md》word_range 中值）——用户要求＝按计划字数估算总章数、
 * 给「章节数」卡的环当分母（达标章数 ÷ 估算总章数）。**未设计划字数时全书目标＝「章数 × 每章目标」推算，
 * 除回来恰＝现有章数＝旧达标率口径原样**；至少 1 章；任一目标为 0＝0（卡不画环）。
 */
export function plannedChapterTotal(bookTargetWords: number, chapterTargetWords: number): number {
	if (bookTargetWords <= 0 || chapterTargetWords <= 0) return 0;
	return Math.max(1, Math.round(bookTargetWords / chapterTargetWords));
}

export function buildDashboardCardMeters(m: DashboardModel, h: DashboardChapterHealth): DashboardCardMeters {
	const bar = (value: number, target: number): DashboardProgress | null => {
		const p = buildDashboardProgress(value, target);
		return p.hasBar ? p : null;
	};
	return {
		progress: bar(m.totalWords, m.bookTargetWords),
		count: h.metCount == null ? null : bar(h.metCount, plannedChapterTotal(m.bookTargetWords, m.chapterTargetWords)),
		// v0.4.23+ 用户要求＝今日码字也按「当前码字 ÷ 及格线」显示：分母＝日更及格线（与柱状图橙色虚线同源＝设了 daily_words 取它、没设兜底 4000）＝环永远有分母
		today: bar(m.today?.chars ?? 0, resolveDailyPassWords(m.dailyTargetWords)),
		total: m.totalChars != null ? bar(m.totalWords, m.totalChars) : null,
	};
}

/**
 * v0.4.21+「今日待办」＝把已算好的聚合数拼成至多 3 条人话（先看有没有开张，再还欠账）。
 * 纯拼装＝零额外读盘；章名带 key＝视图可点开该章正文；文档缺项带 `gapKey`＝视图可点开对应面板（原来这条点了没反应）。
 */
export interface DashboardTodoItem {
	text: string;
	/** 带 key＝视图里可点（打开该章正文） */
	chapterKey: string | null;
	/** 文档缺项的 key（如 `chapter-scene`）＝视图按它打开对应面板；其余条目＝null */
	gapKey: string | null;
	kind: "start" | "quota" | "thin" | "doc" | "ok";
}

export function buildDashboardTodo(m: DashboardModel, h: DashboardChapterHealth, gaps: DashboardGap[], rhythm: DashboardRhythm | null): DashboardTodoItem[] {
	const items: DashboardTodoItem[] = [];
	const chars = m.today?.chars ?? 0;
	const curKey = m.currentChapter?.key ?? null;
	if (chars <= 0) {
		const since = rhythm?.daysSinceLast;
		items.push({ text: since != null && since >= 3 ? `已 ${String(since)} 天没动笔：先写 500 字开张` : "今天还没动笔：先写 500 字开张", chapterKey: curKey, gapKey: null, kind: "start" });
	} else if (m.dailyTargetWords > 0 && chars < m.dailyTargetWords) {
		items.push({ text: `今日日更还差 ${(m.dailyTargetWords - chars).toLocaleString()} 字`, chapterKey: curKey, gapKey: null, kind: "quota" });
	}
	if (h.thinChapters.length) {
		const t = h.thinChapters[0];
		const more = h.thinCount - 1;
		items.push({ text: `先补最薄的第${String(t.num)}章 ${t.title || "未命名"}（${t.words.toLocaleString()} 字）${more > 0 ? `，另 ${String(more)} 章不足目标一半` : ""}`, chapterKey: t.key, gapKey: null, kind: "thin" });
	}
	if (gaps.length) {
		const g = gaps[0];
		items.push({ text: `补登记：${g.label}${g.items.length ? `（${String(g.items.length)} 处）` : ""}`, chapterKey: null, gapKey: g.key, kind: "doc" });
	}
	if (!items.length) items.push({ text: chars > 0 && m.dailyTargetWords > 0 ? "每日额度已达成，没有欠账" : "没有欠账：接着往下写", chapterKey: curKey, gapKey: null, kind: "ok" });
	return items.slice(0, 3);
}

/** 「完成度预测」＝剩余字数 ÷ 近期日均；日均为 0（或没有记录）＝`days:null`，视图只说「暂无法预估」 */
export interface DashboardForecast {
	remaining: number;
	avgDaily: number;
	/** 还需多少个自然日；已达目标＝0；无法预估＝null */
	days: number | null;
}

export function buildDashboardForecast(totalWords: number, targetWords: number, avgDaily: number): DashboardForecast {
	const remaining = Math.max(0, Math.round(targetWords - totalWords));
	if (remaining === 0) return { remaining, avgDaily, days: 0 };
	return { remaining, avgDaily, days: avgDaily > 0 ? Math.ceil(remaining / avgDaily) : null };
}

/** 预测天数说人话＝几十天讲天、几十个月讲月、更久讲年（「约 9268 天」这种数字既读不出感觉又撑破数字卡） */
export function formatForecastDays(days: number | null): string {
	if (days == null) return "";
	if (days <= 60) return `${String(days)} 天`;
	if (days <= 730) return `${String(Math.round(days / 30))} 个月`;
	const years = days / 365;
	return `${String(years >= 10 ? Math.round(years) : Math.round(years * 10) / 10)} 年`;
}

/**
 * 「本章进度」横条（v0.4.21+，替代旧的「写作进度」两枚环＝全书进度已在数字卡里）＝
 * 与本章进度同一份计算（`buildDashboardProgress`）＝填充封顶、超额另报，视图共用同一套条样式。
 * 没有当前章或没设每章目标＝`hasBar:false`（视图只画一行说明，不画条）。
 */
export type DashboardChapterProgress = DashboardProgress;

export function buildDashboardChapterProgress(m: DashboardModel): DashboardChapterProgress {
	const cur = m.currentChapter;
	if (!cur || m.chapterTargetWords <= 0) return { ...buildDashboardProgress(0, 0), ratio: m.chapterProgress };
	return buildDashboardProgress(cur.words, m.chapterTargetWords);
}

/** 「章节体检」＝按字数给章节点名（体量条只看得出深浅，这里给出可行动的章名＋章 key＝点了就能打开） */
export interface DashboardChapterRef {
	key: string;
	num: number;
	title: string;
	words: number;
}

export interface DashboardChapterHealth {
	shortest: DashboardChapterRef | null;
	longest: DashboardChapterRef | null;
	emptyCount: number;
	/** 有字但不足每章目标一半的章数（目标≤0＝不比，恒 0） */
	thinCount: number;
	/** 最薄的至多 3 章（按字数升序）＝点名列表，带 key＝视图可直接打开该章正文 */
	thinChapters: DashboardChapterRef[];
	/** 有字但未达达标线的章数 */
	belowTargetCount: number;
	/** 达标章数（v0.4.23+ words ≥ 达标线＝**word_range 下限**（用户拍板＝用下限算达标，不再用中值）；线≤0＝不比，恒 null） */
	metCount: number | null;
	/** 未达标章数（words < 达标线，含没有正文的章；与 metCount 互补＝两者相加＝总章数） */
	unmetCount: number | null;
}

const toRef = (c: DashboardChapterRow): DashboardChapterRef => ({ key: c.key, num: c.num, title: c.title, words: c.words });

/**
 * v0.4.23+ 达标判定线＝**每章字数下限（word_range 下限）**（用户拍板＝用下限计算，替代原「word_range 中值」）。
 * 第 3 参 `metWords`＝达标线（调用方传 `DashboardModel.chapterMinWords`；缺省回落 `targetWords` 中值＝兼容旧调用）；
 * 「不足目标一半」（thin）与「全书目标」仍走中值口径，只有达标/未达标这一刀切在下限上。
 */
export function buildDashboardChapterHealth(chapters: DashboardChapterRow[], targetWords: number, metWords?: number): DashboardChapterHealth {
	const sorted = [...chapters].sort((a, b) => a.words - b.words || a.num - b.num);
	const empty = chapters.filter((c) => c.words <= 0).length;
	const thin = targetWords > 0 ? chapters.filter((c) => c.words > 0 && c.words < targetWords / 2).sort((a, b) => a.words - b.words || a.num - b.num) : [];
	const metLine = metWords ?? targetWords; // 达标线（v0.4.23+＝下限；未传回落中值）
	const below = metLine > 0 ? chapters.filter((c) => c.words > 0 && c.words < metLine).length : 0;
	// 达标/未达标＝按达标线（下限）一刀切（未达标含 0 字章），两者相加＝总章数＝给「章节数」卡当副行
	const met = metLine > 0 ? chapters.filter((c) => c.words >= metLine).length : null;
	return {
		shortest: sorted[0] ? toRef(sorted[0]) : null,
		longest: sorted.length ? toRef(sorted[sorted.length - 1]) : null,
		emptyCount: empty,
		thinCount: thin.length,
		thinChapters: thin.slice(0, 3).map(toRef),
		belowTargetCount: below,
		metCount: met,
		unmetCount: met === null ? null : chapters.length - met,
	};
}

/** 「待补清单」一行＝一种缺项（缺哪种文档 / 缺引言）；`items`＝缺项处的点名（章级带 `key`＝可点开该章正文，卷级/引言＝`key: null`） */
export interface DashboardGapItem {
	key: string | null;
	label: string;
}

export interface DashboardGap {
	key: string;
	label: string;
	items: DashboardGapItem[];
}

/**
 * 文档名判定＝「裸名或前缀后缀」口径（新格式 `01-初见-场景.md`、旧格式 `第01章-初见-场景.md`、裸名 `场景.md` 都算有），
 * 与写字台着色用的 `chapterLogicalBase`/`volumeLogicalBase` 同一语义，但不依赖章目录名/卷名＝只认物理文件名，
 * 因此这里只判「有没有这类文档」，不参与写回定位（写回仍走 manager 的路径口径）。
 */
function hasDocNamed(names: string[], stems: string[]): boolean {
	const re = new RegExp(`(?:^|-)(?:${stems.join("|")})(?:-[^-]+)?\\.md$`);
	return names.some((n) => re.test(n));
}

/**
 * 「待补清单」＝书/卷/章三层里缺掉的《场景.md》《人物关系.md》《时间线.md》＋还没建的引言＋（有卷模式下）没挂卷的章。
 * 全部取 `StatusDetail` 已带的文件清单（`chapters[].files` / `volumes[].docs` / `prologueFiles`），不额外读盘。
 */
export function buildDashboardGaps(detail: StatusDetail, m: DashboardModel): DashboardGap[] {
	const gaps: DashboardGap[] = [];
	const named = (c: DashboardChapterRow): DashboardGapItem => ({ key: c.key, label: `${m.useVolumes && c.volumeName ? `${c.volumeName} · ` : ""}第${String(c.num)}章 ${c.title || "未命名"}`.trim() }); // 带 key＝视图上这点名可点开该章正文
	const push = (key: string, label: string, items: DashboardGapItem[]): void => {
		if (!items.length) return;
		gaps.push({ key, label, items });
	};

	const chapterNames = new Map<string, string[]>(); // 章 key → 该章目录直属 md 文件名
	for (const c of detail.chapters) chapterNames.set(c.key, c.files.map((f) => f.name));
	const missing = (stems: string[]): DashboardGapItem[] => m.chapters.filter((c) => !hasDocNamed(chapterNames.get(c.key) ?? [], stems)).map(named);
	push("chapter-scene", "缺《场景.md》", missing(["场景"]));
	push("chapter-rel", "缺《人物关系.md》", missing(["人物关系", "角色关系"]));
	push("chapter-timeline", "缺《时间线.md》", missing(["时间线"]));

	if (m.useVolumes) {
		const volDocs = new Map(detail.volumes.map((v) => [v.id, (v.docs ?? []).map((f) => f.name)]));
		const missVol = (stems: string[]): DashboardGapItem[] => m.volumes.filter((v) => !hasDocNamed(volDocs.get(v.id) ?? [], stems)).map((v) => ({ key: null, label: `卷 · ${v.name}` })); // 卷级缺项＝没有「打开某一章」的落点＝key:null
		push("volume-scene", "卷级缺《场景.md》", missVol(["场景"]));
		push("volume-rel", "卷级缺《人物关系.md》", missVol(["人物关系", "角色关系"]));
		if (m.unassignedChapters > 0) push("unassigned", "章节未归卷", m.chapters.filter((c) => !c.volumeId).map(named));
	}
	if (!detail.prologueFiles.length) gaps.push({ key: "prologue", label: "还没有「引言」", items: [] });
	return gaps;
}

/** 三块缩略图的「健康度」副标题素材＝面板快照里顺手能算出来的缺项（都 0＝面板那侧不追加文案） */
export interface DashboardAtlasHealth {
	/** 《人物.md》里登记过、却从没出现在任何一条关系里的人物数 */
	relIsolated: number;
	/** 既没有 `- 父场景：` 也没有 `- 关联：` 的场景数（＝地图上的孤点） */
	sceneUnlinked: number;
	/** 时间点只写到年（没有月/日）的事件数 */
	tlCoarseTime: number;
}

export function buildDashboardAtlasHealth(chars: { name: string }[], relRows: { a: string; b: string }[], scenes: { parent?: string; related?: string[] }[], tlRows: { month?: number; day?: number }[]): DashboardAtlasHealth {
	const linked = new Set<string>();
	for (const r of relRows) {
		linked.add(String(r.a || "").trim());
		linked.add(String(r.b || "").trim());
	}
	return {
		relIsolated: chars.filter((c) => !linked.has(String(c.name || "").trim())).length,
		sceneUnlinked: scenes.filter((s) => !String(s.parent ?? "").trim() && !(s.related ?? []).length).length,
		tlCoarseTime: tlRows.filter((r) => r.month == null && r.day == null).length,
	};
}

/** v0.4.21+「人物关系」缩略图列表的一行＝人物＋其关系对象数 */
export interface DashboardCharRow {
	name: string;
	/** 关系对象数（口径＝面板图的度数＝同一对角色在书/卷/章多层登记只算一个；0＝只出现在「单角色」条目里＝图里的虚线孤点） */
	degree: number;
}

/**
 * 「人物关系」列表口径（v0.4.21+ 应要求把缩略图的小关系网换成列表）＝出现在关系里的人物（`buildRelationGraph` 的节点），
 * 按关系对象数从多到少、同数按名字排＝枢纽在前。
 * ⚠️ 只在《人物.md》登记、从没进过任何一条关系的人物**不进这张表**＝他们在关系面板里既没有节点也没有卡片＝点了跳不到。
 */
export function buildDashboardCharRows(nodes: Array<{ name: string; degree: number }>): DashboardCharRow[] {
	const rows: DashboardCharRow[] = [];
	for (const n of nodes) {
		const name = String(n.name || "").trim();
		if (!name) continue;
		rows.push({ name, degree: Math.max(0, n.degree) });
	}
	rows.sort((x, y) => y.degree - x.degree || x.name.localeCompare(y.name, "zh"));
	return rows;
}

/** 仪表盘「场景」列表的一行＝场景＋它在父子层级里的位置（列表按层级缩进＝把小地图的「谁在谁里面」搬进列表） */
export interface DashboardSceneRow {
	id: string; // ＝面板里的稳定身份（来源路径#scene_id）＝跳转定位的键
	name: string; // 显示名（口径同 `sceneDisplayName`＝有「标题」用标题，否则用 scene_id）
	scope: "book" | "volume" | "chapter";
	/** 0＝顶层场景；≥1＝子场景＝列表里缩进这么多级（面板里它落在父场景的包含框内） */
	depth: number;
	/** 直接子场景数（面板里这张卡片是「区域头」＝虚线框） */
	kids: number;
	/** 有 `- 父场景：` 或 `- 关联：`＝地图上的连线点；false＝孤点（与 `DashboardAtlasHealth.sceneUnlinked` 同一口径） */
	linked: boolean;
}

/**
 * 「场景」列表口径（v0.4.21+ 应要求把小地图换成列表）＝**按父子层级展开的文档序**：
 * 顶层场景按《场景.md》出现序排，子场景紧跟在父场景后面并缩进一级＝地图上「谁在谁里面」在列表里等价保留。
 * 父场景解析口径与场景面板一致＝**同一文档优先** → 全局文档序首个（同名场景跨层不误连、不误认父）；
 * 父场景找不到／成环＝按顶层处理（成环漏掉的按文档序补在末尾＝绝不丢场景、绝不无限递归）。
 */
export function buildDashboardSceneRows(
	rows: Array<{ id: string; sourcePath: string; scene_id: string; title?: string; scope: "book" | "volume" | "chapter"; parent?: string; related?: string[] }>
): DashboardSceneRow[] {
	const byPathId = new Map<string, number>();
	const byFirstId = new Map<string, number>();
	for (let i = 0; i < rows.length; i++) {
		const r = rows[i];
		byPathId.set(`${r.sourcePath}##${r.scene_id}`, i);
		if (!byFirstId.has(r.scene_id)) byFirstId.set(r.scene_id, i);
	}
	const kidsOf = new Map<number, number[]>();
	const parentOf = new Map<number, number>();
	for (let i = 0; i < rows.length; i++) {
		const p = rows[i].parent?.trim();
		if (!p) continue;
		const pi = byPathId.get(`${rows[i].sourcePath}##${p}`) ?? byFirstId.get(p);
		if (pi === undefined || pi === i) continue; // 父找不到／自己指自己＝当顶层
		parentOf.set(i, pi);
		const kids = kidsOf.get(pi) ?? [];
		kids.push(i);
		kidsOf.set(pi, kids);
	}
	const out: DashboardSceneRow[] = [];
	const seen = new Set<number>();
	const emit = (i: number, depth: number): void => {
		if (seen.has(i)) return; // 成环＝走过的不再展开（环里剩下的由下一轮按顶层补上）
		seen.add(i);
		const r = rows[i];
		out.push({
			id: r.id,
			name: (r.title ?? "").trim() || r.scene_id,
			scope: r.scope,
			depth,
			kids: kidsOf.get(i)?.length ?? 0,
			linked: !!r.parent?.trim() || (r.related?.length ?? 0) > 0,
		});
		for (const c of kidsOf.get(i) ?? []) emit(c, depth + 1);
	};
	for (let i = 0; i < rows.length; i++) if (!parentOf.has(i)) emit(i, 0); // 先按文档序发顶层
	for (let i = 0; i < rows.length; i++) emit(i, 0); // 再兜住成环留下的缺口
	return out;
}

/** 「伏笔台账」一行＝一条伏笔＋它在阅读序里的落点（v0.4.21+，只读；章 key 已知＝视图可打开该章正文） */
export interface DashboardForeshadowRow {
	/** 埋设章复合键（`N` / `卷id:N`）＝打开该章正文的键 */
	chapterKey: string;
	/** 该章仍在本书里＝可点；false＝章已删除（只留兜底标签） */
	knownChapter: boolean;
	/** 章节列：已知章＝`第N章`；已删除章＝`[卷名 · ]第N章`（兜底展示，不丢条目） */
	chapterLabel: string;
	/** 已知章的卷名（无卷模式＝空串；已删除章＝空串，卷名已并在 `chapterLabel` 里） */
	volumeName: string;
	/** 已知章的标题（tip 用；空＝未命名） */
	chapterTitle: string;
	/** 章内第几条（1 起＝《伏笔.md》里「伏笔K」的 K） */
	ordinal: number;
	/** 《伏笔.md》解析出的原始序号（0 起）＝写回「回收状态」时按它定位条目 */
	index: number;
	reason: string;
	character: string;
	/** 已回收＝《伏笔.md》里的「状态：已完成」 */
	done: boolean;
}

/**
 * 「伏笔台账」口径（v0.4.21+）＝《伏笔.md》全部条目按**阅读序**排：
 * 先按章在书里的位置（= 同一份已排好的 `chapters`），再按章内序号；已删除章的条目排最后（按复合键兜底展示＝不丢条目）。
 * 纯函数、零额外读盘；完整卷名/章名由视图拼 tip，列表里只留 `第N章`。
 */
export function buildDashboardForeshadowRows(
	items: Array<{ chapter: string; index?: number; character?: string; reason?: string; done: boolean }>,
	chapters: DashboardChapterRow[],
	volNames: Record<string, string> = {},
): DashboardForeshadowRow[] {
	const known = new Map<string, DashboardChapterRow & { order: number }>();
	chapters.forEach((c, i) => known.set(c.key, { ...c, order: i }));
	const fallbackLabel = (key: string): string => {
		const i = key.indexOf(":");
		if (i < 0) return `第${key}章`;
		const vol = volNames[key.slice(0, i)] ?? key.slice(0, i);
		return `${vol} · 第${key.slice(i + 1)}章`;
	};
	const sorted = items.map((it) => {
		const hit = known.get(it.chapter);
		return {
			order: hit ? hit.order : Number.MAX_SAFE_INTEGER,
			index: it.index ?? 0,
			row: {
				chapterKey: it.chapter,
				knownChapter: hit != null,
				chapterLabel: hit ? `第${String(hit.num)}章` : fallbackLabel(it.chapter),
				volumeName: hit?.volumeName ?? "",
				chapterTitle: hit?.title ?? "",
				ordinal: (it.index ?? 0) + 1,
				index: it.index ?? 0,
				reason: (it.reason ?? "").trim(),
				character: (it.character ?? "").trim(),
				done: it.done,
			} satisfies DashboardForeshadowRow,
		};
	});
	sorted.sort((a, b) => a.order - b.order || a.index - b.index);
	return sorted.map((x) => x.row);
}
