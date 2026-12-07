// v0.4.23+ 仪表盘持久化缓存纯逻辑测试：指纹/集合校验口径＋文档家族谓词（四种历史命名全认、非源文档一律 false）。
import test from "node:test";
import assert from "node:assert/strict";

import { validateDashboardCache, isLayerDocName, type DashboardCacheFile, type DocFingerprint } from "./dashboard_cache";

const fp = (mtime: number, size: number): DocFingerprint => ({ mtime, size });

function cacheFile(overrides: Partial<DashboardCacheFile> = {}): DashboardCacheFile {
	return {
		v: 1,
		story: "风起",
		savedAt: 1_700_000_000_000,
		docPaths: ["书/案头资料/场景.md", "书/书稿/第01章-初见/01-初见-人物.md"],
		fps: {
			"书/案头资料/场景.md": fp(100, 200),
			"书/书稿/第01章-初见/01-初见-人物.md": fp(300, 400),
		},
		rel: null,
		scenes: null,
		tl: null,
		fs: null,
		...overrides,
	};
}

void test("validateDashboardCache：集合与指纹全相符＝可信", () => {
	const file = cacheFile();
	assert.equal(
		validateDashboardCache(file, "风起", [...file.docPaths], { ...file.fps }),
		true
	);
});

void test("validateDashboardCache：文档集合顺序无关（乱序仍命中）", () => {
	const file = cacheFile();
	assert.equal(
		validateDashboardCache(file, "风起", ["书/书稿/第01章-初见/01-初见-人物.md", "书/案头资料/场景.md"], { ...file.fps }),
		true
	);
});

void test("validateDashboardCache：切书（story 不符）＝无效", () => {
	assert.equal(validateDashboardCache(cacheFile(), "云隐", ["书/案头资料/场景.md", "书/书稿/第01章-初见/01-初见-人物.md"], {}), false);
});

void test("validateDashboardCache：结构版本不符＝无效", () => {
	const file = cacheFile({ v: 2 as 1 });
	assert.equal(validateDashboardCache(file, "风起", [...file.docPaths], { ...file.fps }), false);
});

void test("validateDashboardCache：新增文档（集合变大）＝无效", () => {
	const file = cacheFile();
	assert.equal(
		validateDashboardCache(file, "风起", [...file.docPaths, "书/书稿/第02章-下山/时间线.md"], { ...file.fps }),
		false
	);
});

void test("validateDashboardCache：删除文档（集合变小）＝无效", () => {
	const file = cacheFile();
	assert.equal(validateDashboardCache(file, "风起", ["书/案头资料/场景.md"], { ...file.fps }), false);
});

void test("validateDashboardCache：任一文档 mtime/size 变化＝无效", () => {
	const file = cacheFile();
	assert.equal(
		validateDashboardCache(file, "风起", [...file.docPaths], {
			...file.fps,
			"书/案头资料/场景.md": fp(101, 200), // mtime 变
		}),
		false
	);
	assert.equal(
		validateDashboardCache(file, "风起", [...file.docPaths], {
			...file.fps,
			"书/书稿/第01章-初见/01-初见-人物.md": fp(300, 401), // size 变
		}),
		false
	);
});

void test("validateDashboardCache：缓存里有指纹但文件已不在当前枚举＝无效", () => {
	const file = cacheFile();
	// 集合相同但当前指纹缺失（理论上枚举不会发生，防御性断言）
	assert.equal(validateDashboardCache(file, "风起", [...file.docPaths], {}), false);
});

void test("isLayerDocName：文档家族四种命名形态全认", () => {
	// 裸基名
	for (const n of ["人物.md", "场景.md", "时间线.md", "人物关系.md", "角色关系.md", "伏笔.md"]) {
		assert.equal(isLayerDocName(n), true, n);
	}
	// 新格式标题前缀 / 旧文件夹前缀 / 更旧标题前缀
	assert.equal(isLayerDocName("01-初见-人物.md"), true);
	assert.equal(isLayerDocName("第01章-初见-场景.md"), true);
	assert.equal(isLayerDocName("初见-人物关系.md"), true);
	// 时间线泳道
	assert.equal(isLayerDocName("时间线-战斗线.md"), true);
	assert.equal(isLayerDocName("01-初见-时间线-战斗线.md"), true);
	assert.equal(isLayerDocName("第01章-初见-时间线-日常.md"), true);
});

void test("isLayerDocName：非源文档一律 false（章节/卷/记录/说明类不参与校验）", () => {
	for (const n of ["章节.md", "章节信息.md", "大纲.md", "卷大纲.md", "码字记录.md", "使用说明.md", "世界观.md", "故事状态.md", "卷.md", "场景.mdx", "人物.txt"]) {
		assert.equal(isLayerDocName(n), false, n);
	}
});
