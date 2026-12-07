/**
 * 仪表盘持久化缓存（v0.4.23+）：「落盘总结」的事实源与校验口径。
 *
 * 背景：仪表盘每次启动自动打开（onLayoutReady → ensureDashboardVisible），首显必走一次全量冷计算——
 * 三缩略图（事件/关系/场景）要逐份读《人物/场景/时间线/人物关系/伏笔》文档，数百章书＝几百份小文件串行读盘。
 * 本模块把「一次全量计算的结果」落盘到插件数据目录（dashboard-cache.json，与 data.json 同级、不污染书 vault），
 * 下次启动用**源文档指纹**（path → mtime/size，取自内存 TFile.stat、零磁盘读）＋**文档集合比对**校验：
 * 全命中＝直接渲染（毫秒级首显）；任一源文档变了/文档增减/切书＝无效→现场重算＋回写缓存。
 * 哲学与《故事状态.md》words_at 漂移自检一致＝指纹对得上才信缓存。
 *
 * 本文件保持**纯逻辑**（不 import obsidian）＝可单测；IO（读/写缓存文件、枚举指纹）在 main.ts/story_manager.ts。
 */

/** 单份源文档指纹（mtime/size 取自 Obsidian 内存文件元数据，读取零磁盘 IO） */
export interface DocFingerprint {
	mtime: number;
	size: number;
}

/** 缓存文件结构（JSON 落盘形态）；payload 四块在消费侧带具体类型（main.ts 的 JSON 边界断言），这里保持 unknown＝纯模块不引视图类型 */
export interface DashboardCacheFile {
	/** 结构版本：改形状必须 bump，旧文件版本不符＝直接弃用重算 */
	v: 1;
	/** 快照所属书名（缓存只存当前书；切书＝story 不符＝无效） */
	story: string;
	/** 落盘时刻（ms，仅诊断用） */
	savedAt: number;
	/** 计算时刻的源文档集合（案头资料＋卷目录/文档子目录＋章节目录里文档家族的全部 md 路径） */
	docPaths: string[];
	/** 计算时刻各源文档的指纹（键＝docPaths 子集＝当时存在的那些） */
	fps: Record<string, DocFingerprint>;
	rel: unknown;
	scenes: unknown;
	tl: unknown;
	fs: unknown;
}

/**
 * 校验缓存是否可信（纯函数）：
 * ① 版本＝1 且书名相符；② 当前源文档集合与缓存时刻**完全一致**（增一份/删一份/改路径都不行＝重算）；
 * ③ 缓存里每份指纹与当前 (mtime,size) 逐一相符（文件没了/被改过＝重算）。
 * currentPaths/currentFps 由 story_manager.listLayerDocFingerprints 纯内存枚举给出（零磁盘读）。
 */
export function validateDashboardCache(
	file: DashboardCacheFile,
	story: string,
	currentPaths: string[],
	currentFps: Record<string, DocFingerprint>
): boolean {
	if (!file || file.v !== 1 || file.story !== story) return false;
	if (!Array.isArray(file.docPaths) || !file.fps) return false;
	const a = [...file.docPaths].sort();
	const b = [...currentPaths].sort();
	if (a.length !== b.length || a.some((p, i) => p !== b[i])) return false; // 集合相等（含顺序无关）
	for (const [p, fp] of Object.entries(file.fps)) {
		const cur = currentFps[p];
		if (!cur || cur.mtime !== fp.mtime || cur.size !== fp.size) return false; // 任一文档被改/被删＝无效
	}
	return true;
}

/**
 * 文档家族判定（缓存源枚举用）：书/卷/章三层仪表盘数据源文档＝人物/场景/时间线/人物关系/角色关系/伏笔，
 * 兼容四种历史命名——裸基名（`人物.md`）、新格式标题前缀（`01-初见-人物.md`）、旧文件夹前缀（`第01章-初见-人物.md`）、
 * 时间线泳道（`时间线-战斗线.md`／`01-初见-时间线-战斗线.md`）。
 * 口径＝**宁多勿漏**：误收个别非源文档只会多一次重算（无害），漏收会拿旧缓存当新数据（有害）。
 * 章节.md/章节信息.md/卷大纲.md/码字记录.md/使用说明.md 等不在家族内＝不参与校验（仪表盘不消费它们）。
 */
const LAYER_DOC_NAME_RE = /(?:^|-)(人物关系|角色关系|人物|场景|时间线|伏笔)(?:-[^-]+)?\.md$/;

export function isLayerDocName(name: string): boolean {
	return LAYER_DOC_NAME_RE.test(name);
}
