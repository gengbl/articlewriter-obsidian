import type { StatusDetail, StatusTyping } from "./status_view";

/** 仪表盘「卷状态」行：卷内章节数与实时字数（由 StatusDetail.chapters 现场聚合，不读状态文档的过期值） */
export interface DashboardVolumeRow {
	id: string;
	name: string;
	order: number;
	active: boolean;
	chapters: number;
	words: number;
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

/** 仪表盘展示模型（纯数据、无 DOM）：当前状态＋写作进度＋卷状态＋今日码字 */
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
	/** 有卷模式下仍未归卷的章节（书稿根域）——卷状态区据此给一行提示 */
	unassignedChapters: number;
	unassignedWords: number;
	/** 每章目标字数（《故事状态.md》word_range 中值），用于环状进度 */
	chapterTargetWords: number;
	/** 全书目标字数＝章节数 × 每章目标；章节数为 0 时也是 0 */
	bookTargetWords: number;
	/** 写作进度比例（不封顶；渲染环时再 clamp 到 100%） */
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
	const volumes: DashboardVolumeRow[] = detail.volumes
		.map((v) => {
			const own = chapters.filter((c) => c.volumeId === v.id);
			return { id: v.id, name: v.name, order: v.order, active: v.active || detail.currentVolume === v.id, chapters: own.length, words: own.reduce((s, c) => s + c.words, 0) };
		})
		.sort((a, b) => (a.order !== b.order ? a.order - b.order : a.name.localeCompare(b.name, "zh")));
	const currentChapter = chapters.find((c) => c.active) ?? null;
	const unassigned = chapters.filter((c) => !c.volumeId);
	let currentVolumeName = "";
	if (useVolumes) {
		const cv = detail.currentVolume ? volumes.find((v) => v.id === detail.currentVolume) : volumes.find((v) => v.active);
		currentVolumeName = cv?.name ?? currentChapter?.volumeName ?? "";
	}
	const today = typing ? typing.daily[typing.todayKey] ?? null : null;
	const chapterTargetWords = Math.max(0, Math.round(detail.chapterTargetWords));
	const bookTargetWords = chapterTargetWords * chapters.length;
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
		unassignedChapters: unassigned.length,
		unassignedWords: unassigned.reduce((s, c) => s + c.words, 0),
		chapterTargetWords,
		bookTargetWords,
		bookProgress: bookTargetWords > 0 ? detail.totalWords / bookTargetWords : 0,
		chapterProgress: currentChapter && chapterTargetWords > 0 ? currentChapter.words / chapterTargetWords : 0,
		today: today ? { chars: today.chars, activeMs: today.activeMs, pauseMs: today.pauseMs, segments: today.segments, live: today.live } : null,
	};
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
export function dashboardChartAxisLabel(startMs: number, unit: DashboardChartUnit): string {
	const d = new Date(startMs);
	if (unit === "month") return `${String(d.getFullYear())}-${pad2(d.getMonth() + 1)}`;
	if (unit === "day") return d.getDate() === 1 ? `${String(d.getMonth() + 1)}月` : String(d.getDate());
	for (let i = 0; i < 7; i++) {
		const day = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i);
		if (day.getDate() === 1) return `${String(day.getMonth() + 1)}月`;
	}
	return String(d.getDate());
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
	for (let day = start; day <= today; day = addLocalDays(day, 1)) {
		const bucketStart = unit === "day" ? day : unit === "week" ? localWeekStart(day) : localMonthStart(day);
		let b = buckets.get(bucketStart);
		if (!b) {
			const label = unit === "month"
				? `${String(new Date(bucketStart).getFullYear())}-${pad2(new Date(bucketStart).getMonth() + 1)}`
				: `${pad2(new Date(bucketStart).getMonth() + 1)}-${pad2(new Date(bucketStart).getDate())}`;
			b = { key: unit === "month" ? label : localDayKey(bucketStart), label, startMs: bucketStart, chars: 0, activeMs: 0, pauseMs: 0 };
			buckets.set(bucketStart, b);
		}
		const d = daily[localDayKey(day)];
		if (!d) continue;
		b.chars += d.chars;
		b.activeMs += d.activeMs;
		b.pauseMs += d.pauseMs;
	}
	return [...buckets.values()].sort((a, b) => a.startMs - b.startMs);
}
