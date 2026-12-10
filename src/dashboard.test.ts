import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDashboardAtlasHealth, buildDashboardCardMeters, buildDashboardCharRows, buildDashboardChapterHealth, buildDashboardForeshadowRows, buildDashboardSceneRows, buildDashboardChapterProgress, buildDashboardChart, buildDashboardForecast, buildDashboardGaps, buildDashboardModel, buildDashboardPlan, buildDashboardProgress, buildDashboardRhythm, buildDashboardStructure, buildDashboardTodo, dashboardBarColor, dashboardCellHeat, dashboardChartAxisLabel, formatForecastDays, plannedChapterTotal, DEFAULT_DAILY_WORDS, resolveDailyPassWords } from "./dashboard";
import { storyDisplayName } from "./story_types";
import type { StatusChapterEntry, StatusDetail, StatusTyping } from "./status_view";

function chapter(key: string, num: number, title: string, words: number, volumeId?: string, active = false): StatusChapterEntry {
	return { key, num, title, words, active, volumeId, files: [] };
}

function detail(over: Partial<StatusDetail> = {}): StatusDetail {
	return {
		storyName: "剑起长安",
		title: "剑起长安",
		genre: "历史武侠",
		writingStyle: "金庸风",
		currentChapter: "v2:1",
		currentVolume: "v2",
		totalWords: 670,
		totalChars: 700,
		chapterTargetWords: 4500,
		createdAt: "2026-11-29T09:00:00.000Z",
		updatedAt: "2026-12-03T10:00:00.000Z",
		volumes: [
			{ id: "v2", name: "第二卷 · 长安", order: 2, active: false },
			{ id: "v1", name: "第一卷 · 少年", order: 1, active: false },
		],
		chapters: [
			chapter("1", 1, "楔子", 100),
			chapter("v2:1", 1, "入城", 300, "v2", true),
			chapter("v1:1", 1, "拜师", 200, "v1"),
			chapter("v1:2", 2, "下山", 50, "v1"),
			chapter("v2:2", 2, "夜宴", 20, "v2"),
		],
		globalFiles: [],
		globalFolders: [],
		prologueFiles: [],
		useVolumes: true,
		...over,
	};
}

function typing(over: Partial<StatusTyping> = {}): StatusTyping {
	return {
		started: true,
		sessionStartAt: 1_800_000_000_000,
		sessionChars: 120,
		sessionActiveMs: 1_800_000,
		sessionIdleMs: 600_000,
		wallMs: 2_400_000,
		avgSpeed: 240,
		lastSeg: null,
		typingNow: true,
		totalActiveMs: 7_200_000,
		totalChars: 5200,
		segmentMin: 10,
		recordPath: "剑起长安/案头资料/码字记录.md",
		daily: { "2026-12-03": { chars: 42, activeMs: 900_000, pauseMs: 120_000, segments: 2, live: true } },
		todayKey: "2026-12-03",
		...over,
	};
}

void test("buildDashboardModel：卷聚合、当前卷/章与未归卷统计", () => {
	const m = buildDashboardModel(detail(), typing());
	assert.equal(m.useVolumes, true);
	assert.deepEqual(m.volumes.map((v) => v.name), ["第一卷 · 少年", "第二卷 · 长安"]); // 按 order 而非传入序
	assert.deepEqual(m.volumes.map((v) => v.chapters), [2, 2]);
	assert.deepEqual(m.volumes.map((v) => v.words), [250, 320]);
	assert.equal(m.currentChapter?.title, "入城");
	assert.equal(m.currentVolumeName, "第二卷 · 长安");
	assert.equal(m.unassignedChapters, 1);
	assert.equal(m.unassignedWords, 100);
});

void test("buildDashboardModel：环状进度＝总字数/（章数×每章目标），当前章同理", () => {
	const m = buildDashboardModel(detail(), typing());
	assert.equal(m.chapterTargetWords, 4500);
	assert.equal(m.bookTargetWords, 22500);
	assert.equal(m.bookProgress, 670 / 22500);
	assert.equal(m.chapterProgress, 300 / 4500);
});

void test("buildDashboardModel：无卷模式不报当前卷，无当前章时进度为 0", () => {
	const d = detail({ useVolumes: false, chapters: [chapter("1", 1, "开篇", 0)] });
	const m = buildDashboardModel(d, null);
	assert.equal(m.useVolumes, false);
	assert.equal(m.currentVolumeName, "");
	assert.equal(m.currentChapter, null);
	assert.equal(m.chapterProgress, 0);
	assert.equal(m.today, null);
});

void test("buildDashboardModel：今日码字取 daily[todayKey]（含未落盘当前段标记）", () => {
	const m = buildDashboardModel(detail(), typing());
	assert.deepEqual(m.today, { chars: 42, activeMs: 900_000, pauseMs: 120_000, segments: 2, live: true });
});

void test("buildDashboardChart：日粒度从创建日补到当天＋未来等长空桶（今天＝全轴正中），无记录日补 0", () => {
	const now = new Date(2026, 11, 3, 12).getTime();
	const buckets = buildDashboardChart({ "2026-11-29": { chars: 100, activeMs: 600_000, pauseMs: 60_000, segments: 1 } }, "2026-11-29", "day", now);
	// v0.4.24+ 过去 5 天（11-29..12-03）＋未来 4 天空桶（12-04..12-07）＝今天（下标 4）恰为 9 桶的正中
	assert.deepEqual(buckets.map((b) => b.label), ["11-29", "11-30", "12-01", "12-02", "12-03", "12-04", "12-05", "12-06", "12-07"]);
	assert.equal(buckets.length % 2, 1);
	assert.equal(buckets[(buckets.length - 1) / 2].label, "12-03"); // 正中桶＝今天
	assert.equal(buckets[0].chars, 100);
	assert.equal(buckets[1].chars, 0);
	assert.equal(buckets[0].activeMs, 600_000);
	assert.equal(buckets[8].chars, 0); // 未来桶＝全 0（轴照画、柱为空）
	assert.equal(buckets[8].activeMs, 0);
});

void test("buildDashboardChart：周/月粒度＝区间内按天求和（周一起、自然月）", () => {
	const now = new Date(2026, 11, 3, 12).getTime();
	const daily = {
		"2026-11-28": { chars: 1, activeMs: 1_000, pauseMs: 0, segments: 1 }, // 创建前：不纳入
		"2026-11-29": { chars: 10, activeMs: 10_000, pauseMs: 1_000, segments: 1 },
		"2026-11-30": { chars: 20, activeMs: 20_000, pauseMs: 2_000, segments: 1 },
		"2026-12-02": { chars: 30, activeMs: 30_000, pauseMs: 3_000, segments: 1 },
	};
	const weeks = buildDashboardChart(daily, "2026-11-29", "week", now);
	// v0.4.24+ 未来空桶按天镜像（12-04..12-07）：12-04..06 并入 11-30 周、12-07（周一）自成一桶
	assert.deepEqual(weeks.map((b) => b.label), ["11-23", "11-30", "12-07"]); // 11-29 属 11-23 周；11-30 起属 11-30 周
	assert.equal(weeks[0].chars, 10);
	assert.equal(weeks[1].chars, 50);
	assert.equal(weeks[1].activeMs, 50_000);
	assert.equal(weeks[2].chars, 0); // 未来周桶＝空
	const months = buildDashboardChart(daily, "2026-11-29", "month", now);
	assert.deepEqual(months.map((b) => b.label), ["2026-11", "2026-12"]); // 未来 4 天仍在 12 月＝不添新桶
	assert.equal(months[0].chars, 30);
	assert.equal(months[1].chars, 30);
});

void test("buildDashboardChart：缺创建时间与记录时回落最近 20 天（含今天）＋未来 19 天空桶", () => {
	const now = new Date(2026, 11, 3, 12).getTime();
	const buckets = buildDashboardChart({}, "", "day", now);
	assert.equal(buckets.length, 39); // 过去 20（11-14..12-03）＋未来 19（12-04..12-22）
	assert.equal(buckets[0].label, "11-14");
	assert.equal(buckets[19].label, "12-03"); // 今天＝下标 19＝39 桶的正中
	assert.equal(buckets[38].label, "12-22");
});

void test("dashboardChartAxisLabel：日桶＝奇数日显 M/D、偶数日空（疏化）；周桶全显 M/D；月桶 YYYY-MM", () => {
	const dec1 = new Date(2026, 11, 1).getTime();
	assert.equal(dashboardChartAxisLabel(dec1, "day"), "12/1"); // 1 日＝奇数＝显（不再 special-case「N月」）
	assert.equal(dashboardChartAxisLabel(new Date(2026, 11, 2).getTime(), "day"), ""); // 偶数日＝疏掉
	assert.equal(dashboardChartAxisLabel(new Date(2026, 11, 25).getTime(), "day"), "12/25");
	assert.equal(dashboardChartAxisLabel(new Date(2026, 10, 23).getTime(), "week"), "11/23"); // 周桶＝周起点 M/D、全显
	assert.equal(dashboardChartAxisLabel(new Date(2026, 10, 30).getTime(), "week"), "11/30");
	assert.equal(dashboardChartAxisLabel(dec1, "month"), "2026-12");
});

void test("storyDisplayName：只显示书名，不补目录名，title 为空回落目录", () => {
	assert.equal(storyDisplayName("剑起长安", "剑起长安"), "剑起长安");
	assert.equal(storyDisplayName("剑起长安", "剑起长安-旧"), "剑起长安");
	assert.equal(storyDisplayName("", "剑起长安"), "剑起长安");
});

// ---------- v0.4.21+「当前状态」图形化＝数字卡＋全书体量条（数据与几何都在 dashboard.ts 纯函数里） ----------

void test("buildDashboardModel 暴露 chapters（阅读序＝未归卷在前、卷按 order、卷内按章号）＝体量条数据源", () => {
	const m = buildDashboardModel(detail(), null);
	assert.deepEqual(m.chapters.map((c) => c.key), ["1", "v1:1", "v1:2", "v2:1", "v2:2"]);
});

void test("buildDashboardStructure：未归卷段在最前、卷按 order、段宽＝字数占比、空卷也画段（v0.4.24+ 应要求＝0 章卷兜底方形空格子）", () => {
	const d = detail({ volumes: [...detail().volumes, { id: "v3", name: "第三卷 · 空", order: 3, active: false }] });
	const st = buildDashboardStructure(buildDashboardModel(d, null));
	assert.deepEqual(st.segments.map((s) => s.label), ["未归卷", "第一卷 · 少年", "第二卷 · 长安", "第三卷 · 空"]); // v3 零章＝照画（视图靠 min-width 兜底成方形）
	assert.equal(st.totalWords, 670);
	const [un, v1, v2, v3] = st.segments;
	assert.equal(un.kind, "ungrouped");
	assert.deepEqual([un.chapterCount, v1.chapterCount, v2.chapterCount, v3.chapterCount], [1, 2, 2, 0]);
	assert.deepEqual(v3.cells, []);
	assert.equal(v3.share, 0); // 空卷不占字数占比宽度（min-width 兜底）
	assert.ok(Math.abs(st.segments.reduce((a, s) => a + s.share, 0) - 1) < 1e-9, "段宽占比合计＝1");
	assert.ok(Math.abs(v2.share - 320 / 670) < 1e-9);
	assert.equal(v2.active, true); // 当前卷（current_volume=v2）＝段描边
	assert.equal(v1.active, false);
	assert.deepEqual(v1.cells.map((c) => c.key), ["v1:1", "v1:2"]); // 格子带章 key＝视图上每格都能点开该章正文
});

void test("buildDashboardStructure：格宽＝段内字数占比；三角＝当前章在段内中心；全书零字数＝按段/章等分", () => {
	const st = buildDashboardStructure(buildDashboardModel(detail(), null));
	const v1 = st.segments.find((s) => s.id === "v1")!;
	assert.ok(Math.abs(v1.cells[0].share - 200 / 250) < 1e-9);
	assert.ok(Math.abs(v1.cells[1].share - 50 / 250) < 1e-9);
	const v2 = st.segments.find((s) => s.id === "v2")!;
	assert.equal(v2.marker, 0.25); // 当前章 v2:1 是该段第 1 格 → (0+0.5)/2
	assert.equal(v1.marker, null);
	// v0.4.24+ 空卷也画段＝零字数时按段等分把空卷 v2 也算进去（未归卷/v1/v2 三段各 1/3）
	const zero = buildDashboardStructure(buildDashboardModel(detail({ chapters: [chapter("1", 1, "起", 0), chapter("v1:1", 1, "承", 0, "v1")] }), null));
	assert.deepEqual(zero.segments.map((s) => Number(s.share.toFixed(4))), [0.3333, 0.3333, 0.3333]);
	assert.deepEqual(zero.segments[1].cells.map((c) => Number(c.share.toFixed(4))), [1]);
});

void test("buildDashboardStructure：格子着色达标线＝word_range 下限（v0.4.24+ 应要求＝与「章节数」卡达标判定同口径；缺下限回落中值）", () => {
	const st = buildDashboardStructure(buildDashboardModel(detail({ chapterMinWords: 150 }), null));
	assert.equal(st.metLineWords, 150);
	const heatOf = (id: string): Array<[string, string]> => st.segments.find((s) => s.id === id)!.cells.map((c) => [c.key, c.heat]);
	assert.deepEqual(heatOf("v1"), [["v1:1", "done"], ["v1:2", "short"]]); // 200 ≥ 150＝达标；50 < 150＝未达线（旧中值口径 200<4500 会全 short）
	assert.deepEqual(heatOf("v2"), [["v2:1", "done"], ["v2:2", "short"]]);
	// 下限缺失＝回落中值＝旧口径不变
	const bare = buildDashboardStructure(buildDashboardModel(detail(), null));
	assert.equal(bare.metLineWords, 4500);
	assert.equal(bare.segments.find((s) => s.id === "v1")!.cells[0].heat, "short");
});

void test("dashboardCellHeat＝章节着色口径：0 字/不足目标/1~2 倍/超两倍；无目标不比", () => {
	assert.equal(dashboardCellHeat(0, 4500), "empty");
	assert.equal(dashboardCellHeat(4499, 4500), "short");
	assert.equal(dashboardCellHeat(4500, 4500), "done");
	assert.equal(dashboardCellHeat(9000, 4500), "done"); // 正好 2 倍不算超
	assert.equal(dashboardCellHeat(9001, 4500), "over");
	assert.equal(dashboardCellHeat(10, 0), "done");
});

void test("buildDashboardModel：卷行带 share（该卷字数 ÷ 全部卷字数）＝「卷状态」条宽度；全书零字数＝按卷数等分", () => {
	const m = buildDashboardModel(detail(), null);
	assert.ok(Math.abs(m.volumes.reduce((a, v) => a + v.share, 0) - 1) < 1e-9, "占比合计＝1");
	assert.ok(Math.abs((m.volumes.find((v) => v.id === "v2") ?? m.volumes[0]).share - 320 / 570) < 1e-9);
	const zero = buildDashboardModel(detail({ chapters: [] }), null);
	assert.deepEqual(zero.volumes.map((v) => Number(v.share.toFixed(4))), [0.5, 0.5]);
});

void test("buildDashboardStructure：无卷模式＝「全书」单段 kind:flat（走热度着色、不做灰段）；有卷模式下未归卷仍 kind:ungrouped", () => {
	const flat = buildDashboardStructure(buildDashboardModel(detail({ useVolumes: false, volumes: [] }), null));
	assert.equal(flat.segments.length, 1);
	const seg = flat.segments[0];
	assert.equal(seg.kind, "flat");
	assert.equal(seg.label, "全书");
	assert.equal(seg.share, 1);
	assert.equal(seg.chapterCount, 5); // 无卷模式不按 volumeId 拆段＝五章全在这一段里
	assert.deepEqual(seg.cells.map((c) => c.heat), ["short", "short", "short", "short", "short"]);
	const vol = buildDashboardStructure(buildDashboardModel(detail(), null));
	assert.equal(vol.segments.find((x) => x.id === "__ungrouped__")?.kind, "ungrouped");
});

const dayNoon = (y: number, m: number, d: number): number => new Date(y, m - 1, d, 12, 0, 0).getTime(); // 本地正午＝避开 DST/时区边界（节奏按天算）

void test("buildDashboardRhythm：连续天数今天没写不断链、日均按自然日（含 0 天）、距上次动笔按天数差", () => {
	const now = dayNoon(2026, 12, 3);
	const rec = (chars: number) => ({ chars, activeMs: 600_000, pauseMs: 0, segments: 1 });
	const r = buildDashboardRhythm(typing({
		todayKey: "2026-12-03",
		daily: { "2026-12-03": rec(500), "2026-12-02": rec(1000), "2026-12-01": rec(0), "2026-11-30": rec(700), "2026-11-20": rec(90) },
	}), now);
	assert.ok(r);
	assert.equal(r.streak, 2); // 12-03＋12-02，12-01 是 0 字＝断
	assert.equal(r.activeDays, 4); // 只有净增字数 > 0 的日期计数（12-01 的 0 字不算）
	assert.equal(r.avg7, Math.round(2200 / 7));
	assert.equal(r.avg14, Math.round(2290 / 14));
	assert.equal(r.daysSinceLast, 0);
	assert.equal(r.lastActiveKey, "2026-12-03");
	const gapToday = buildDashboardRhythm(typing({ todayKey: "2026-12-03", daily: { "2026-12-02": rec(800), "2026-12-01": rec(300) } }), now);
	assert.ok(gapToday);
	assert.equal(gapToday.streak, 2); // 今天还没写＝从今天往前数，不算断更
	assert.equal(gapToday.daysSinceLast, 1);
	assert.equal(buildDashboardRhythm(typing({ daily: {} }), now), null);
	assert.equal(buildDashboardRhythm(null, now), null);
});

void test("buildDashboardForecast：剩余字数 ÷ 近期日均＝还需天数；日均 0＝无法预估；已达目标＝0 天", () => {
	const f = buildDashboardForecast(670, 22_500, 314);
	assert.equal(f.remaining, 21_830);
	assert.equal(f.days, 70);
	assert.equal(buildDashboardForecast(1000, 1000, 0).days, 0);
	assert.equal(buildDashboardForecast(1000, 2000, 0).days, null);
	assert.equal(buildDashboardForecast(3000, 2000, 300).remaining, 0);
});

void test("buildDashboardChapterProgress：本章进度横条＝填充封顶 100%、超额另报；没有当前章或没有每章目标＝不画条", () => {
	const m = buildDashboardModel(detail(), null); // 当前章「入城」300 字、每章目标 4500
	const cp = buildDashboardChapterProgress(m);
	assert.equal(cp.hasBar, true);
	assert.equal(cp.chars, 300); // 与「每日额度」共用字段＝视图不用再自己取 currentChapter
	assert.equal(cp.target, 4500);
	assert.equal(Number(cp.fill.toFixed(3)), 0.067);
	assert.equal(cp.reached, false);
	assert.equal(cp.remaining, 4200);
	assert.equal(cp.excess, 0);

	const over = buildDashboardChapterProgress(buildDashboardModel(detail({ chapters: [chapter("v2:1", 1, "入城", 10_000, "v2", true)] }), null));
	assert.equal(Number(over.ratio.toFixed(2)), 2.22); // 数字不封顶＝如实显示 222%
	assert.equal(over.fill, 1); // 条只封顶填满，超出部分靠「超额 N 字」说明
	assert.equal(over.reached, true);
	assert.equal(over.remaining, 0);
	assert.equal(over.excess, 5500);

	assert.equal(buildDashboardChapterProgress(buildDashboardModel(detail({ chapters: [chapter("1", 1, "楔子", 100)] }), null)).hasBar, false); // 没有 active 章＝没有当前章
	assert.equal(buildDashboardChapterProgress(buildDashboardModel(detail({ chapterTargetWords: 0 }), null)).hasBar, false);
});

void test("buildDashboardChapterHealth：最短/最长章点名、零字章、低于目标一半（按字数升序点名至多 3 章）、达标/未达标计数", () => {
	const m = buildDashboardModel(detail(), null);
	const h = buildDashboardChapterHealth(m.chapters, 4500);
	assert.equal(h.shortest?.title, "夜宴");
	assert.equal(h.shortest?.key, "v2:2"); // 点名带章 key＝视图可直接打开该章正文
	assert.equal(h.shortest?.words, 20);
	assert.equal(h.longest?.title, "入城");
	assert.equal(h.emptyCount, 0);
	assert.equal(h.thinCount, 5);
	assert.deepEqual(h.thinChapters.map((c) => `第${String(c.num)}章 ${c.title}`), ["第2章 夜宴", "第2章 下山", "第1章 楔子"]); // 最薄的先点名
	assert.equal(h.belowTargetCount, 5);
	assert.deepEqual([h.metCount, h.unmetCount], [0, 5]); // 「章节数」卡副行＝达标/未达标（这里五章都没到 4500）
	assert.equal((h.metCount ?? 0) + (h.unmetCount ?? 0), m.chapters.length); // 互补＝相加＝总章数
	const mixed = buildDashboardChapterHealth(m.chapters, 200); // 目标降到 200＝达标的算达标（≥ 目标，正好等于也算）
	assert.deepEqual([mixed.metCount, mixed.unmetCount], [2, 3]);
	const withZero = buildDashboardChapterHealth([{ key: "k", num: 3, title: "空章", words: 0, active: false, volumeName: "" }], 3000);
	assert.equal(withZero.emptyCount, 1);
	assert.equal(withZero.thinCount, 0); // 0 字单独统计＝不混进「写薄了」
	assert.deepEqual([withZero.metCount, withZero.unmetCount], [0, 1]); // 0 字章算「未达标」（＝卡上「未达标 N 章」含没正文的）
	const noTarget = buildDashboardChapterHealth(m.chapters, 0);
	assert.equal(noTarget.thinCount, 0); // 没设每章目标＝不比
	assert.deepEqual([noTarget.metCount, noTarget.unmetCount], [null, null]); // 没目标＝不报达标数＝视图退回「N 卷 / 无卷模式」
});

void test("formatForecastDays＝预测天数说人话（≤60 天讲天、≤730 天讲月、更久讲年；null＝空串）", () => {
	assert.equal(formatForecastDays(null), "");
	assert.equal(formatForecastDays(0), "0 天");
	assert.equal(formatForecastDays(45), "45 天");
	assert.equal(formatForecastDays(60), "60 天");
	assert.equal(formatForecastDays(61), "2 个月");
	assert.equal(formatForecastDays(200), "7 个月");
	assert.equal(formatForecastDays(730), "24 个月");
	assert.equal(formatForecastDays(1000), "2.7 年");
	assert.equal(formatForecastDays(9268), "25 年"); // 用户截图里那句「按 14 天日均约 9268 天」
});

void test("buildDashboardGaps：三层缺文档＋未归卷＋缺引言（文档名判定认前缀格式，如 01-初见-场景.md / 时间线-战斗线.md）", () => {
	const m = buildDashboardModel(detail(), null);
	const g = buildDashboardGaps(detail(), m);
	assert.deepEqual(g.map((x) => x.key), ["chapter-scene", "chapter-rel", "chapter-timeline", "volume-scene", "volume-rel", "unassigned", "prologue"]);
	const scene = g.find((x) => x.key === "chapter-scene");
	assert.equal(scene?.items.length, 5);
	assert.deepEqual(scene?.items.map((i) => i.label), ["第1章 楔子", "第一卷 · 少年 · 第1章 拜师", "第一卷 · 少年 · 第2章 下山", "第二卷 · 长安 · 第1章 入城", "第二卷 · 长安 · 第2章 夜宴"]); // 阅读序点名（未归卷在最前）
	assert.equal(scene?.items[0].key, "1"); // 章级点名带 key＝可点开该章正文
	const volScene = g.find((x) => x.key === "volume-scene");
	assert.equal(volScene?.items.length, 2); // 两卷的 docs 都没有《场景.md》
	assert.equal(volScene?.items[0].key, null); // 卷级缺项没有「打开某一章」的落点

	const full = detail({
		prologueFiles: [{ path: "p/引言.md", name: "引言.md" }],
		volumes: [
			{ id: "v1", name: "第一卷 · 少年", order: 1, active: false, docs: [{ path: "d/第一卷 · 少年-场景.md", name: "第一卷 · 少年-场景.md" }, { path: "d/人物关系.md", name: "人物关系.md" }] },
			{ id: "v2", name: "第二卷 · 长安", order: 2, active: false, docs: [{ path: "d/风起-场景.md", name: "风起-场景.md" }, { path: "d/风起-角色关系.md", name: "风起-角色关系.md" }] },
		],
		chapters: [
			{ ...chapter("1", 1, "楔子", 100), files: [{ path: "a/场景.md", name: "场景.md" }] }, // 裸名＝有《场景.md》；缺另外两份
			{ ...chapter("v1:1", 1, "拜师", 200, "v1"), files: [{ path: "b/01-拜师-场景.md", name: "01-拜师-场景.md" }, { path: "b/01-拜师-人物关系.md", name: "01-拜师-人物关系.md" }, { path: "b/01-拜师-时间线-战斗线.md", name: "01-拜师-时间线-战斗线.md" }] }, // 前缀格式＋泳道时间线都算「有」
		],
	});
	const mFull = buildDashboardModel(full, null);
	const gapsFull = buildDashboardGaps(full, mFull);
	// 卷级文档齐备（含 角色关系.md 旧别名）、引言已建＝只剩楔子缺两份＋一章未归卷
	assert.deepEqual(gapsFull.map((x) => x.key), ["chapter-rel", "chapter-timeline", "unassigned"]);
	assert.deepEqual(gapsFull[0].items.map((i) => i.label), ["第1章 楔子"]);
	assert.equal(gapsFull[2].items.length, 1);
});

void test("buildDashboardAtlasHealth：未挂钩人物 / 未关联场景 / 只写到年的时间点", () => {
	const h = buildDashboardAtlasHealth(
		[{ name: "林昭" }, { name: "  " }, { name: "周平" }],
		[{ a: "林昭", b: " 周平 " }],
		[{ parent: "", related: [] }, { parent: "甲" }, { related: ["乙"] }, {}],
		[{ month: undefined, day: undefined }, { month: 3 }, {}, { day: 5 }],
	);
	assert.equal(h.relIsolated, 1); // 只有「周平/林昭」挂上了关系，空白名不算
	assert.equal(h.sceneUnlinked, 2);
	assert.equal(h.tlCoarseTime, 2); // 没有 month 也没有 day
});

void test("buildDashboardCharRows＝「人物关系」列表口径（关系对象数多的在前、空名剔除、负度数归零）", () => {
	const rows = buildDashboardCharRows([
		{ name: "周平", degree: 1 },
		{ name: " 林昭 ", degree: 3 }, // 名字两侧空白＝入库前一律 trim
		{ name: "", degree: 9 },
		{ name: "   ", degree: 2 },
		{ name: "张三", degree: -2 },
		{ name: "阿九", degree: 3 },
	]);
	assert.equal(rows.length, 4); // 空名/纯空白名不进列表
	assert.deepEqual([rows[0].degree, rows[1].degree], [3, 3]); // 度数从多到少（枢纽在前）
	assert.deepEqual(new Set([rows[0].name, rows[1].name]), new Set(["林昭", "阿九"])); // 同度数之间按名字排（不假设 ICU 具体顺序）
	assert.equal(rows[2].name, "周平");
	assert.deepEqual(rows[3], { name: "张三", degree: 0 }); // 负数度数＝脏值＝归零，列表里显示成「孤点」
});

void test("buildDashboardSceneRows＝「场景」列表口径（按父子层级展开、同文档优先认父、找不到父与成环都不丢场景）", () => {
	type S = { id: string; sourcePath: string; scene_id: string; title?: string; scope: "book" | "volume" | "chapter"; parent?: string; related?: string[] };
	const sc = (over: { id: string; scene_id: string; sourcePath?: string; scope?: S["scope"]; title?: string; parent?: string; related?: string[] }): S => ({
		sourcePath: over.sourcePath ?? "卷一/场景.md",
		scope: over.scope ?? "volume",
		id: over.id,
		scene_id: over.scene_id,
		title: over.title,
		parent: over.parent,
		related: over.related,
	});
	const out = buildDashboardSceneRows([
		sc({ id: "A#城", scene_id: "城", title: " 长安城 ", scope: "book" }),
		sc({ id: "A#庙", scene_id: "庙", parent: "城" }),
		sc({ id: "A#栈", scene_id: "栈", parent: "庙" }),
		sc({ id: "B#庙", scene_id: "旧庙", parent: "没登记的父" }), // 父找不到＝按顶层处理
		sc({ id: "B#环1", scene_id: "环1", parent: "环2" }), // 两个互相指对方＝成环
		sc({ id: "B#环2", scene_id: "环2", parent: "环1" }),
		sc({ id: "C#野", scene_id: "野", related: ["城"] }),
	]);
	assert.deepEqual(out.map((r) => [r.id, r.depth]), [
		["A#城", 0],
		["A#庙", 1], // 子场景紧跟父场景＝地图上的「谁在谁里面」搬进列表（缩进＝depth）
		["A#栈", 2],
		["B#庙", 0],
		["C#野", 0], // 真正的顶层场景按《场景.md》出现序排
		["B#环1", 0], // 成环的两个都不是「顶层」＝兜底轮按文档序补在末尾（绝不无限递归、绝不丢场景）
		["B#环2", 1],
	]);
	assert.equal(out[0].name, "长安城"); // 显示名口径同 `sceneDisplayName`＝「标题」trim 后优先，否则 scene_id
	assert.deepEqual([out[0].kids, out[1].kids], [1, 1]);
	assert.deepEqual([out[0].linked, out[1].linked, out[6].linked], [false, true, true]); // 没有 `- 父场景：` 也没有 `- 关联：`＝孤点（同副标题「N 个未关联」口径）；只有关联也算有关系
	// 认父口径同场景面板＝**同一文档优先**→全局首个（同名场景跨层不误连）
	const dup = buildDashboardSceneRows([
		sc({ id: "A#庙", scene_id: "庙", scope: "book" }),
		sc({ id: "B#栈", scene_id: "栈", sourcePath: "B/场景.md", parent: "庙" }),
		sc({ id: "B#庙", scene_id: "庙", sourcePath: "B/场景.md" }),
	]);
	assert.deepEqual(dup.map((r) => [r.id, r.depth]), [["A#庙", 0], ["B#庙", 0], ["B#栈", 1]]);
});

void test("buildDashboardForeshadowRows＝「伏笔台账」口径（按阅读序＋章内序号、卷名/标题带回、已删除章兜底不丢）", () => {
	const m = buildDashboardModel(detail(), null);
	const rows = buildDashboardForeshadowRows([
		{ chapter: "v2:1", index: 1, character: " 林昭 ", reason: " 玉玺来历 ", done: false },
		{ chapter: "1", index: 0, character: "", reason: "楔子里的信", done: true },
		{ chapter: "v1:2", index: 0, character: "周平", reason: "下山", done: false },
		{ chapter: "v9:3", index: 0, character: "阿九", reason: "已删章", done: false }, // 章已不在本书里＝兜底排最后
		{ chapter: "v2:1", index: 0, character: "林昭", reason: "入城前的玉佩", done: false },
	], m.chapters, { v1: "第一卷 · 少年" });
	assert.deepEqual(rows.map((r) => r.chapterKey), ["1", "v1:2", "v2:1", "v2:1", "v9:3"]); // 阅读序优先、同章按序号
	assert.deepEqual([rows[0].chapterLabel, rows[0].volumeName, rows[0].ordinal, rows[0].done], ["第1章", "", 1, true]);
	assert.deepEqual([rows[1].chapterLabel, rows[1].volumeName, rows[1].chapterTitle, rows[1].ordinal], ["第2章", "第一卷 · 少年", "下山", 1]);
	assert.deepEqual([rows[2].reason, rows[2].character, rows[2].ordinal], ["入城前的玉佩", "林昭", 1]); // 同章 index 0 在前、文本 trim
	assert.deepEqual([rows[3].reason, rows[3].character, rows[3].ordinal], ["玉玺来历", "林昭", 2]);
	assert.deepEqual([rows[2].index, rows[3].index], [0, 1]); // 写回用的原始序号（0 起）原样带回＝点「回收」按它定位文件条目
	assert.deepEqual([rows[4].knownChapter, rows[4].chapterLabel, rows[4].volumeName, rows[4].chapterTitle], [false, "v9 · 第3章", "", ""]); // 删章＝复合键兜底展示
	assert.deepEqual(buildDashboardForeshadowRows([], m.chapters), []);
});


void test("buildDashboardProgress＝本章进度与数字卡水位计共用同一口径（未设目标 hasBar false；填充封顶、超额另报）", () => {
	const p = buildDashboardProgress(4000, 4000);
	assert.deepEqual([p.hasBar, p.reached, p.fill, p.remaining, p.excess], [true, true, 1, 0, 0]);
	const none = buildDashboardProgress(1234, 0); // 没设目标＝不画条，但当前值仍带回
	assert.deepEqual([none.hasBar, none.chars, none.target, none.fill], [false, 1234, 0, 0]);
	// 封顶/超额/还差字数的口径（原「每日额度」条的用例迁到这里＝横条 v0.4.24+ 已删、计算同一份）
	const mid = buildDashboardProgress(2300, 4000);
	assert.equal(mid.reached, false);
	assert.equal(mid.remaining, 1700);
	assert.ok(Math.abs(mid.fill - 0.575) < 1e-9);
	const over = buildDashboardProgress(5200, 4000);
	assert.equal(over.reached, true);
	assert.equal(over.fill, 1); // 填充封顶＝超额靠数字说话
	assert.equal(over.excess, 1200);
	assert.equal(over.remaining, 0);
	assert.ok(Math.abs(over.ratio - 1.3) < 1e-9);
});

void test("buildDashboardCardMeters＝四枚数字卡的进度环口径（全书＝总字数÷全书目标、章节数＝达标章数÷估算总章数、今日＝今日码字÷日更及格线、总字数＝不含标点÷含标点；无分母＝null）", () => {
	const m = buildDashboardModel(detail({ dailyTargetWords: 2000 }), typing());
	const h = buildDashboardChapterHealth(m.chapters, m.chapterTargetWords);
	const cm = buildDashboardCardMeters(m, h);
	// 全书进度卡＝总字数 ÷（章数 × 每章目标）
	assert.ok(cm.progress);
	assert.deepEqual([cm.progress.chars, cm.progress.target], [670, 5 * 4500]);
	// 章节数卡＝达标章数 ÷ 估算总章数（v0.4.23+；未设计划字数＝估算总章数恰为现有章数 5＝旧口径不变；每章目标 4500＝本例没有一章达标）
	assert.ok(cm.count);
	assert.deepEqual([cm.count.chars, cm.count.target], [0, 5]);
	// 今日码字卡＝今日 42 ÷ 日更额度 2000
	assert.ok(cm.today);
	assert.deepEqual([cm.today.chars, cm.today.target], [42, 2000]);
	// 总字数卡（v0.4.23+）＝不含标点 670 ÷ 含标点 700＝纯文字占比（fill ≤1、reached＝只有没有标点才成立）
	assert.ok(cm.total);
	assert.deepEqual([cm.total.chars, cm.total.target], [670, 700]);
	assert.ok(cm.total.fill <= 1 && cm.total.fill > 0.95);
	assert.equal(cm.total.reached, false);
	// 超额＝条封顶填满、ratio 照实（不靠缩放撒谎）
	const rich = buildDashboardModel(detail({ dailyTargetWords: 2000 }), typing({ daily: { "2026-12-03": { chars: 5000, activeMs: 0, pauseMs: 0, segments: 1 } } }));
	const over = buildDashboardCardMeters(rich, h).today;
	assert.ok(over);
	assert.deepEqual([over.fill, over.ratio], [1, 2.5]);
	// 没有分母＝该格不画环（没设每章目标＝连带没有全书目标）；今日码字环 v0.4.23+ 起分母＝及格线（没设额度兜底 4000＝永远有分母）
	const bare = buildDashboardModel(detail({ chapterTargetWords: 0, dailyTargetWords: 0 }), typing());
	const none = buildDashboardCardMeters(bare, buildDashboardChapterHealth(bare.chapters, bare.chapterTargetWords));
	assert.equal(none.progress, null);
	assert.equal(none.count, null);
	assert.ok(none.today);
	assert.deepEqual([none.today.chars, none.today.target], [42, 4000], "没设日更额度＝及格线兜底 4000");
	// 总字数卡的分母＝含标点字数：未同步（undefined）＝null；同步过但全书还没有字（0）＝也没有分母
	assert.equal(buildDashboardCardMeters(buildDashboardModel(detail({ totalChars: undefined }), typing()), h).total, null);
	const empty = buildDashboardModel(detail({ totalWords: 0, totalChars: 0, chapters: [] }), typing());
	assert.equal(buildDashboardCardMeters(empty, buildDashboardChapterHealth(empty.chapters, empty.chapterTargetWords)).total, null);
});

void test("resolveDailyPassWords＝图表及格线：设了跟日更额度，没设兜底 4000", () => {
	assert.equal(DEFAULT_DAILY_WORDS, 4_000);
	assert.equal(resolveDailyPassWords(0), 4_000); // 未设置＝兜底默认
	assert.equal(resolveDailyPassWords(-5), 4_000); // 脏值同按未设置
	assert.equal(resolveDailyPassWords(2500), 2_500);
	assert.equal(resolveDailyPassWords(4000.4), 4_000); // 取整
});

void test("dashboardBarColor＝柱图字数柱按及格线连续渐变（未达线＝淡→实心、1~2 倍＝强调色压深、无及格线＝原样）", () => {
	assert.equal(dashboardBarColor(1234, 0), "var(--aw-db-color-chars)"); // 没有及格线＝不渐变
	assert.equal(dashboardBarColor(0, 4000), "color-mix(in srgb, var(--interactive-accent) 25%, var(--aw-db-surface-2))");
	assert.equal(dashboardBarColor(-9, 4000), "color-mix(in srgb, var(--interactive-accent) 25%, var(--aw-db-surface-2))"); // 脏值同按 0
	assert.equal(dashboardBarColor(2000, 4000), "color-mix(in srgb, var(--interactive-accent) 63%, var(--aw-db-surface-2))"); // 半程
	assert.equal(dashboardBarColor(4000, 4000), "color-mix(in srgb, var(--interactive-accent) 100%, var(--aw-db-surface-2))"); // 刚好及格＝实心
	assert.equal(dashboardBarColor(6000, 4000), "color-mix(in srgb, var(--aw-db-heat-over) 50%, var(--interactive-accent))"); // 1.5 倍
	assert.equal(dashboardBarColor(8000, 4000), "color-mix(in srgb, var(--aw-db-heat-over) 100%, var(--interactive-accent))"); // 2 倍封顶
	assert.equal(dashboardBarColor(99999, 4000), "color-mix(in srgb, var(--aw-db-heat-over) 100%, var(--interactive-accent))"); // 更高不越过
});

void test("buildDashboardTodo＝先开张再还欠账（断更提醒／额度缺口／最薄章点名／补登记），封顶 3 条；全清给一句安心话", () => {
	const m0 = buildDashboardModel(detail(), null); // 今日没写
	const h0 = buildDashboardChapterHealth(m0.chapters, m0.chapterTargetWords);
	const g0 = buildDashboardGaps(detail(), m0);
	const items0 = buildDashboardTodo(m0, h0, g0, { activeDays: 4, streak: 0, avg7: 100, avg14: 50, lastActiveKey: "2026-11-29", daysSinceLast: 5 });
	assert.equal(items0[0].kind, "start");
	assert.ok(items0[0].text.includes("已 5 天没动笔"));
	assert.equal(items0[0].chapterKey, "v2:1"); // 当前章＝开张落点
	// 今天 1000 字但额度 4000＝先报缺口；最薄＝夜宴 20 字；缺文档＝点名
	const m1 = buildDashboardModel(detail({ dailyTargetWords: 4000 }), typing({ daily: { "2026-12-03": { chars: 1000, activeMs: 1, pauseMs: 0, segments: 1 } } }));
	const items1 = buildDashboardTodo(m1, buildDashboardChapterHealth(m1.chapters, m1.chapterTargetWords), buildDashboardGaps(detail({ dailyTargetWords: 4000 }), m1), null);
	assert.deepEqual(items1.map((i) => i.kind), ["quota", "thin", "doc"]); // 三条正好占满上限
	assert.ok(items1[0].text.includes("3,000"));
	assert.equal(items1[1].chapterKey, "v2:2");
	assert.ok(items1[1].text.includes("夜宴"));
	assert.equal(items1[2].gapKey, "chapter-scene"); // 补登记条目带上缺项 key＝视图能据此打开对应面板
	// 全清＝各章够字数＋文档齐备＋额度已达成
	const full = detail({
		useVolumes: false,
		dailyTargetWords: 4000,
		chapters: [chapter("1", 1, "第一章", 5000, undefined, true)],
		globalFiles: [],
		globalFolders: [],
		prologueFiles: [{ name: "引言.md", path: "p" }],
	});
	full.chapters[0].files = [{ name: "场景.md", path: "p" }, { name: "人物关系.md", path: "p" }, { name: "时间线.md", path: "p" }];
	const m2 = buildDashboardModel(full, typing({ daily: { "2026-12-03": { chars: 5000, activeMs: 1, pauseMs: 0, segments: 1 } }, todayKey: "2026-12-03" }));
	const items2 = buildDashboardTodo(m2, buildDashboardChapterHealth(m2.chapters, m2.chapterTargetWords), buildDashboardGaps(full, m2), null);
	assert.equal(items2.length, 1);
	assert.equal(items2[0].kind, "ok");
	assert.ok(items2[0].text.includes("每日额度已达成"));
});

// ---------- v0.4.23+ 写作周期（buildDashboardPlan：起点＝创建日 createdAt、终点＝plan_end；时间进度＝已耗时÷计划总时长；全书进度落后＝behind→剩余时间段紧急色） ----------

const localNoon = (y: number, m: number, d: number): number => new Date(y, m - 1, d, 12, 0, 0).getTime();

void test("buildDashboardPlan：终点缺失/非法/早于创建日、创建日缺失/非法＝null（视图走未设置引导）", () => {
	assert.equal(buildDashboardPlan("2026-01-01T09:00:00.000", undefined, 0.5, localNoon(2026, 7, 2)), null, "终点未设置");
	assert.equal(buildDashboardPlan(undefined, "2026-12-31", 0.5, localNoon(2026, 7, 2)), null, "旧文档无创建时间＝算不出起点");
	assert.equal(buildDashboardPlan("2026/01/01T09:00:00", "2026-12-31", 0.5, localNoon(2026, 7, 2)), null, "创建日格式非法");
	assert.equal(buildDashboardPlan("2026-01-01T09:00:00.000", "2026-02-30", 0.5, localNoon(2026, 7, 2)), null, "不存在的日历日＝null（防手改脏值）");
	assert.equal(buildDashboardPlan("2026-12-31T09:00:00.000", "2026-01-01", 0.5, localNoon(2026, 7, 2)), null, "终点早于创建日＝非法区间");
});

void test("buildDashboardPlan：进行中＝天数/比例/落后判定（起点取创建日的时间戳前 10 位）", () => {
	// 创建 2026-01-01（时间戳取日期部分）→ 终点 2026-12-31＝364 天（非闰年）；今天 2026-07-02＝已耗 182 天，恰一半
	const p = buildDashboardPlan("2026-01-01T21:02:10.617196", "2026-12-31", 0.4, localNoon(2026, 7, 2));
	assert.ok(p);
	assert.equal(p.start, "2026-01-01", "起点＝createdAt 的日期部分");
	assert.equal(p.totalDays, 364);
	assert.equal(p.elapsedDays, 182);
	assert.equal(p.remainingDays, 182);
	assert.equal(p.overdueDays, 0);
	assert.equal(p.timeRatio, 0.5);
	assert.equal(p.behind, true, "全书 40% < 时间 50%＝落后");
	assert.equal(buildDashboardPlan("2026-01-01T21:02:10.617196", "2026-12-31", 0.6, localNoon(2026, 7, 2))?.behind, false, "全书 60% ≥ 时间 50%＝不落后");
	assert.equal(buildDashboardPlan("2026-01-01T21:02:10.617196", "2026-12-31", 0.5, localNoon(2026, 7, 2))?.behind, false, "持平不算落后");
});

void test("buildDashboardPlan：已逾期＝overdueDays 报超期天数、时间进度封顶 1、进度未满即落后", () => {
	// 终点 2026-12-31 已过 10 天（今天 2027-01-10）
	const p = buildDashboardPlan("2026-01-01T09:00:00.000", "2026-12-31", 0.8, localNoon(2027, 1, 10));
	assert.ok(p);
	assert.equal(p.overdueDays, 10);
	assert.equal(p.elapsedDays, 364, "已耗封顶＝总天数");
	assert.equal(p.remainingDays, 0);
	assert.equal(p.timeRatio, 1);
	assert.equal(p.behind, true, "逾期且全书 80%<100%＝落后");
	assert.equal(buildDashboardPlan("2026-01-01T09:00:00.000", "2026-12-31", 1, localNoon(2027, 1, 10))?.behind, false, "逾期但目标已达＝不算落后（不上紧急色）");
});

void test("buildDashboardPlan：创建日＝终点当天（totalDays=0）＝当天 100%、过点即逾期", () => {
	const on = buildDashboardPlan("2026-05-05T08:30:00.000", "2026-05-05", 0.5, localNoon(2026, 5, 5));
	assert.ok(on);
	assert.equal(on.totalDays, 0);
	assert.equal(on.timeRatio, 1);
	assert.equal(on.behind, true);
	const after = buildDashboardPlan("2026-05-05T08:30:00.000", "2026-05-05", 0.5, localNoon(2026, 5, 7));
	assert.ok(after);
	assert.equal(after.overdueDays, 2);
});

// ---------- v0.4.23+ 全书计划总字数（book_words 计划值＝全书进度分母优先；未设回落「章数×每章目标」） ----------

void test("buildDashboardModel：设了 book_words＝分母直接用它（章节增减不影响目标）、bookTargetExplicit=true", () => {
	const m = buildDashboardModel(detail({ bookWords: 1000, chapterTargetWords: 4500 }), null);
	assert.equal(m.bookTargetExplicit, true);
	assert.equal(m.bookTargetWords, 1000, "计划值优先于「5 章 × 4500」推算");
	assert.equal(m.bookProgress, 0.67, "全书进度＝670 ÷ 1000");
});

void test("buildDashboardModel：book_words 未设/0＝回落「章数 × 每章目标」、bookTargetExplicit=false", () => {
	const fallback = buildDashboardModel(detail({ chapterTargetWords: 200 }), null);
	assert.equal(fallback.bookTargetExplicit, false);
	assert.equal(fallback.bookTargetWords, 1000, "5 章 × 200");
	const zero = buildDashboardModel(detail({ bookWords: 0 }), null);
	assert.equal(zero.bookTargetExplicit, false, "0＝未配置（清洗层已挡、这里再兜一层）");
});

void test("buildDashboardModel：没章节但设了 book_words＝进度照算（旧口径此时分母为 0 画不出环）", () => {
	const m = buildDashboardModel(detail({ bookWords: 2000, chapters: [] }), null);
	assert.equal(m.bookTargetExplicit, true);
	assert.equal(m.bookTargetWords, 2000);
	assert.equal(m.bookProgress, 670 / 2000);
});

// ---------- v0.4.23+ 落后幅度 lag（红色渐变深浅的连续量：timeRatio − bookProgress，可负＝领先） ----------

void test("buildDashboardPlan：lag＝时间进度−全书进度（落后为正、领先为负、持平为 0）", () => {
	const mk = (book: number) => buildDashboardPlan("2026-01-01T09:00:00.000", "2026-12-31", book, localNoon(2026, 7, 2));
	assert.ok(mk);
	assert.ok(Math.abs((mk(0.4)?.lag ?? 0) - 0.1) < 1e-9, "时间 50% − 全书 40%＝落后 10 个百分点");
	assert.equal(mk(0.5)?.lag, 0, "持平＝0");
	assert.ok(Math.abs((mk(0.6)?.lag ?? 0) + 0.1) < 1e-9, "领先＝负值");
	const od = buildDashboardPlan("2026-01-01T09:00:00.000", "2026-12-31", 0.8, localNoon(2027, 1, 10));
	assert.ok(Math.abs((od?.lag ?? 0) - 0.2) < 1e-9, "逾期且时间封顶 100% − 全书 80%＝落后 20 个百分点");
});

// ---------- v0.4.23+ 估算总章数（plannedChapterTotal＝全书目标 ÷ word_range 中值；「章节数」卡环分母） ----------

void test("plannedChapterTotal：四舍五入、至少 1 章、任一目标为 0＝0", () => {
	assert.equal(plannedChapterTotal(300000, 4500), 67); // 66.67 → 67
	assert.equal(plannedChapterTotal(100, 4500), 1, "至少 1 章");
	assert.equal(plannedChapterTotal(0, 4500), 0);
	assert.equal(plannedChapterTotal(300000, 0), 0);
});

void test("buildDashboardCardMeters：设了 book_words＝章节数卡分母换估算总章数（达标章数 ÷ 计划字数÷每章目标）", () => {
	const m = buildDashboardModel(detail({ bookWords: 20000, chapterTargetWords: 4000 }), typing());
	// 20000 ÷ 4000＝估算 5 章；全书目标 22500 推算 ÷4000 恰等于章数，故必须用计划值才看得出差别
	assert.equal(m.bookTargetWords, 20000);
	const cm = buildDashboardCardMeters(m, buildDashboardChapterHealth(m.chapters, m.chapterTargetWords));
	assert.ok(cm.count);
	assert.deepEqual([cm.count.chars, cm.count.target], [0, 5], "达标 0 ÷ 估算总章数 5");
	// 计划 100 章的量级＝分母远大于现有章数（环只填一小截）
	const big = buildDashboardModel(detail({ bookWords: 400000, chapterTargetWords: 4000 }), typing());
	const cm2 = buildDashboardCardMeters(big, buildDashboardChapterHealth(big.chapters, big.chapterTargetWords));
	assert.ok(cm2.count);
	assert.equal(cm2.count.target, 100);
	// 没章节但设了计划字数＝照画环（旧口径此时分母 0 画不出）
	const empty = buildDashboardModel(detail({ bookWords: 20000, chapterTargetWords: 4000, chapters: [] }), typing());
	const cm3 = buildDashboardCardMeters(empty, buildDashboardChapterHealth(empty.chapters, empty.chapterTargetWords));
	assert.ok(cm3.count, "空书＋计划字数＝有分母");
	assert.equal(cm3.count.target, 5);
});

// ---------- v0.4.23+ 今日码字卡环分母＝日更及格线（设了 daily_words 取它、没设兜底默认 4000＝与柱状图虚线同源） ----------

void test("buildDashboardCardMeters：今日卡分母＝及格线（额度设了取额度、没设兜底 4000）", () => {
	const withQuota = buildDashboardModel(detail({ dailyTargetWords: 3000 }), typing());
	const cm1 = buildDashboardCardMeters(withQuota, buildDashboardChapterHealth(withQuota.chapters, withQuota.chapterTargetWords));
	assert.ok(cm1.today);
	assert.deepEqual([cm1.today.chars, cm1.today.target], [42, 3000], "设了额度＝及格线取额度");
	const noQuota = buildDashboardModel(detail({ dailyTargetWords: 0 }), typing());
	const cm2 = buildDashboardCardMeters(noQuota, buildDashboardChapterHealth(noQuota.chapters, noQuota.chapterTargetWords));
	assert.ok(cm2.today);
	assert.deepEqual([cm2.today.chars, cm2.today.target], [42, 4000], "没设额度＝及格线兜底默认 4000（环永远有分母）");
});

// ---------- v0.4.23+ 达标线＝word_range 下限（用户拍板＝用下限算达标，替代中值） ----------

void test("buildDashboardChapterHealth：第 3 参达标线＝下限时按它一刀切（未传回落中值＝旧行为）", () => {
	const m = buildDashboardModel(detail({ chapterMinWords: 150 }), null);
	// 章字数＝100/300/200/50/20：中值 4500 一刀切全不达标；下限 150 一刀切＝300、200 两章达标
	const byMedian = buildDashboardChapterHealth(m.chapters, m.chapterTargetWords);
	assert.equal(byMedian.metCount, 0, "未传达标线＝回落中值＝旧口径");
	const byMin = buildDashboardChapterHealth(m.chapters, m.chapterTargetWords, m.chapterMinWords);
	assert.equal(byMin.metCount, 2, "≥ 下限 150＝300/200 两章达标");
	assert.equal(byMin.unmetCount, 3);
	assert.equal(byMin.belowTargetCount, 3, "有字但 < 下限 150＝100/50/20 三章（0 字章不算「有字但不够」）");
	// thin（不足目标一半）仍走中值口径＝不受达标线影响
	assert.equal(byMin.thinCount, byMedian.thinCount);
});

void test("DashboardModel.chapterMinWords：透传下限、缺失/0 回落中值", () => {
	assert.equal(buildDashboardModel(detail({ chapterMinWords: 3000 }), null).chapterMinWords, 3000);
	assert.equal(buildDashboardModel(detail({ chapterMinWords: 0 }), null).chapterMinWords, 4500, "0＝回落中值");
	assert.equal(buildDashboardModel(detail(), null).chapterMinWords, 4500, "缺失＝回落中值");
});
