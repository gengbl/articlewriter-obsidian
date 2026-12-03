import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDashboardChart, buildDashboardModel, dashboardChartAxisLabel } from "./dashboard";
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

void test("buildDashboardChart：日粒度从创建日补到当天，无记录日补 0", () => {
	const now = new Date(2026, 11, 3, 12).getTime();
	const buckets = buildDashboardChart({ "2026-11-29": { chars: 100, activeMs: 600_000, pauseMs: 60_000, segments: 1 } }, "2026-11-29", "day", now);
	assert.deepEqual(buckets.map((b) => b.label), ["11-29", "11-30", "12-01", "12-02", "12-03"]);
	assert.equal(buckets[0].chars, 100);
	assert.equal(buckets[1].chars, 0);
	assert.equal(buckets[0].activeMs, 600_000);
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
	assert.deepEqual(weeks.map((b) => b.label), ["11-23", "11-30"]); // 11-29 属 11-23 周；11-30 起属 11-30 周
	assert.equal(weeks[0].chars, 10);
	assert.equal(weeks[1].chars, 50);
	assert.equal(weeks[1].activeMs, 50_000);
	const months = buildDashboardChart(daily, "2026-11-29", "month", now);
	assert.deepEqual(months.map((b) => b.label), ["2026-11", "2026-12"]);
	assert.equal(months[0].chars, 30);
	assert.equal(months[1].chars, 30);
});

void test("buildDashboardChart：缺创建时间与记录时回落最近 20 天（含今天）", () => {
	const now = new Date(2026, 11, 3, 12).getTime();
	const buckets = buildDashboardChart({}, "", "day", now);
	assert.equal(buckets.length, 20);
	assert.equal(buckets[0].label, "11-14");
	assert.equal(buckets[19].label, "12-03");
});

void test("dashboardChartAxisLabel：1 日显示月份、其它只显示日；周桶含 1 日才显示月份", () => {
	const dec1 = new Date(2026, 11, 1).getTime();
	assert.equal(dashboardChartAxisLabel(dec1, "day"), "12月");
	assert.equal(dashboardChartAxisLabel(new Date(2026, 11, 2).getTime(), "day"), "2");
	assert.equal(dashboardChartAxisLabel(new Date(2026, 10, 23).getTime(), "week"), "23"); // 11-23 周不含 1 日
	assert.equal(dashboardChartAxisLabel(new Date(2026, 10, 30).getTime(), "week"), "12月"); // 11-30 周含 12-01
	assert.equal(dashboardChartAxisLabel(dec1, "month"), "2026-12");
});

void test("storyDisplayName：只显示书名，不补目录名，title 为空回落目录", () => {
	assert.equal(storyDisplayName("剑起长安", "剑起长安"), "剑起长安");
	assert.equal(storyDisplayName("剑起长安", "剑起长安-旧"), "剑起长安");
	assert.equal(storyDisplayName("", "剑起长安"), "剑起长安");
});
