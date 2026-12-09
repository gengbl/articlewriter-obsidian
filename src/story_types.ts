// 移植自 Python 版 fsutil.safe_filename 与 story_types.count_pure_words

const WINDOWS_RESERVED_NAMES = new Set([
	"CON", "PRN", "AUX", "NUL",
	"COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
	"LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
]);

// 规避 lint no-control-regex（新版校验器连 new RegExp 字符串内的 \uXXXX 转义也会解析）：C0 区间改用 fromCharCode 运行时拼接，源码零控制字符；字符集与 Python fsutil.safe_filename 完全一致（仅 C0 控制符 U+0000-U+001F，不含 DEL/C1）
const FN_BAD_CHARS_RE = new RegExp("[<>:\"/\\\\|?*" + String.fromCharCode(0) + "-" + String.fromCharCode(31) + "]", "g");

/**
 * 生成在 Windows / Linux 上均可安全使用的文件名：
 * 去掉 <>:"/\|?* 与控制字符、结尾的点与空格、Windows 保留设备名。
 */
export function safeFilename(name: string, fallback = "未命名"): string {
	if (!name) return fallback;
	let cleaned = name.replace(FN_BAD_CHARS_RE, "").replace(/\.+$/, "");
	cleaned = cleaned.replace(/\s+$/g, "");
	if (!cleaned) return fallback;
	const dotIdx = cleaned.lastIndexOf(".");
	const base = dotIdx >= 0 ? cleaned.slice(0, dotIdx) : cleaned;
	const ext = dotIdx >= 0 ? cleaned.slice(dotIdx) : "";
	return (WINDOWS_RESERVED_NAMES.has(base.toUpperCase()) ? "_" + base : base) + ext;
}

/** 章节目录名正则（第NN章-标题）：story_manager 再导出为 CHAPTER_DIR_RE，多处共用一份口径 */
export const CHAPTER_DIR_RE = /^第(\d{1,6})章-(.+)$/;

/**
 * v0.4.23+ 判定「章节目录 folder 内的物理文件 name 是否该章正文」——四种历史命名形态全认：
 * ① 裸基名 `章节.md`；② 旧文件夹前缀 `第01章-初见.md`；③ 更旧标题前缀 `初见-章节.md`；④ 新格式 `01-初见.md`。
 * 与 story_manager.resolveChapterDocPath 的《章节.md》候选序列一致；大纲/信息/摘要等兄弟文档（带 -大纲.md 等后缀）一律 false。
 */
export function isChapterBodyFileName(folder: string, name: string): boolean {
	if (!name.endsWith(".md")) return false;
	const m = CHAPTER_DIR_RE.exec(folder);
	if (!m) return false;
	return name === "章节.md" || name === `${folder}.md` || name === `${m[2]}-章节.md` || name === `${folder.replace(/^第(\d{1,6})章-/, "$1-")}.md`;
}

const SPACE_RE = /\s/u;

// v0.4.23+ Obsidian 状态栏「words」计数正则（**逐字取自本机 Obsidian 1.11 安装包 obsidian.asar 的 word-count worker**，用户拍板＝字数口径改成 Obsidian 算法）：
//   汉字（4E00-9FD5）/假名/藏文/韩文 syllable 等（H9 类）＝每字计 1；西文/数字连续串（含 - ' ’ 连接符，「3,000」「1.5」算一组）＝计 1 个词；
//   标点/符号/空白不计。t4＝西文/希腊/西里尔/阿拉伯等词构成字符类（Obsidian 原文、4KB 不再精简＝保真优先）。
const OBS_WORD_RE = /(?:[0-9]+(?:(?:,|\.)[0-9]+)*|[-'\u2019A-Za-z\u00AA\u00B5\u00BA\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02C1\u02C6-\u02D1\u02E0-\u02E4\u02EC\u02EE\u0370-\u0374\u0376\u0377\u037A-\u037D\u037F\u0386\u0388-\u038A\u038C\u038E-\u03A1\u03A3-\u03F5\u03F7-\u0481\u048A-\u052F\u0531-\u0556\u0559\u0561-\u0587\u05D0-\u05EA\u05F0-\u05F2\u0620-\u064A\u066E\u066F\u0671-\u06D3\u06D5\u06E5\u06E6\u06EE\u06EF\u06FA-\u06FC\u06FF\u0710\u0712-\u072F\u074D-\u07A5\u07B1\u07CA-\u07EA\u07F4\u07F5\u07FA\u0800-\u0815\u081A\u0824\u0828\u0840-\u0858\u08A0-\u08B4\u0904-\u0939\u093D\u0950\u0958-\u0961\u0971-\u0980\u0985-\u098C\u098F\u0990\u0993-\u09A8\u09AA-\u09B0\u09B2\u09B6-\u09B9\u09BD\u09CE\u09DC\u09DD\u09DF-\u09E1\u09F0\u09F1\u0A05-\u0A0A\u0A0F\u0A10\u0A13-\u0A28\u0A2A-\u0A30\u0A32\u0A33\u0A35\u0A36\u0A38\u0A39\u0A59-\u0A5C\u0A5E\u0A72-\u0A74\u0A85-\u0A8D\u0A8F-\u0A91\u0A93-\u0AA8\u0AAA-\u0AB0\u0AB2\u0AB3\u0AB5-\u0AB9\u0ABD\u0AD0\u0AE0\u0AE1\u0AF9\u0B05-\u0B0C\u0B0F\u0B10\u0B13-\u0B28\u0B2A-\u0B30\u0B32\u0B33\u0B35-\u0B39\u0B3D\u0B5C\u0B5D\u0B5F-\u0B61\u0B71\u0B83\u0B85-\u0B8A\u0B8E-\u0B90\u0B92-\u0B95\u0B99\u0B9A\u0B9C\u0B9E\u0B9F\u0BA3\u0BA4\u0BA8-\u0BAA\u0BAE-\u0BB9\u0BD0\u0C05-\u0C0C\u0C0E-\u0C10\u0C12-\u0C28\u0C2A-\u0C39\u0C3D\u0C58-\u0C5A\u0C60\u0C61\u0C85-\u0C8C\u0C8E-\u0C90\u0C92-\u0CA8\u0CAA-\u0CB3\u0CB5-\u0CB9\u0CBD\u0CDE\u0CE0\u0CE1\u0CF1\u0CF2\u0D05-\u0D0C\u0D0E-\u0D10\u0D12-\u0D3A\u0D3D\u0D4E\u0D5F-\u0D61\u0D7A-\u0D7F\u0D85-\u0D96\u0D9A-\u0DB1\u0DB3-\u0DBB\u0DBD\u0DC0-\u0DC6\u0E01-\u0E30\u0E32\u0E33\u0E40-\u0E46\u0E81\u0E82\u0E84\u0E87\u0E88\u0E8A\u0E8D\u0E94-\u0E97\u0E99-\u0E9F\u0EA1-\u0EA3\u0EA5\u0EA7\u0EAA\u0EAB\u0EAD-\u0EB0\u0EB2\u0EB3\u0EBD\u0EC0-\u0EC4\u0EC6\u0EDC-\u0EDF\u1000-\u102A\u103F\u1050-\u1055\u105A-\u105D\u1061\u1065\u1066\u106E-\u1070\u1075-\u1081\u108E\u10A0-\u10C5\u10C7\u10CD\u10D0-\u10FA\u10FC-\u1248\u124A-\u124D\u1250-\u1256\u1258\u125A-\u125D\u1260-\u1288\u128A-\u128D\u1290-\u12B0\u12B2-\u12B5\u12B8-\u12BE\u12C0\u12C2-\u12C5\u12C8-\u12D6\u12D8-\u1310\u1312-\u1315\u1318-\u135A\u1380-\u138F\u13A0-\u13F5\u13F8-\u13FD\u1401-\u166C\u166F-\u167F\u1681-\u169A\u16A0-\u16EA\u16F1-\u16F8\u1700-\u170C\u170E-\u1711\u1720-\u1731\u1740-\u1751\u1760-\u176C\u176E-\u1770\u1780-\u17B3\u17D7\u17DC\u1820-\u1877\u1880-\u18A8\u18AA\u18B0-\u18F5\u1900-\u191E\u1950-\u196D\u1970-\u1974\u1980-\u19AB\u19B0-\u19C9\u1A00-\u1A16\u1A20-\u1A54\u1AA7\u1B05-\u1B33\u1B45-\u1B4B\u1B83-\u1BA0\u1BAE\u1BAF\u1BBA-\u1BE5\u1C00-\u1C23\u1C4D-\u1C4F\u1C5A-\u1C7D\u1CE9-\u1CEC\u1CEE-\u1CF1\u1CF5\u1CF6\u1D00-\u1DBF\u1E00-\u1F15\u1F18-\u1F1D\u1F20-\u1F45\u1F48-\u1F4D\u1F50-\u1F57\u1F59\u1F5B\u1F5D\u1F5F-\u1F7D\u1F80-\u1FB4\u1FB6-\u1FBC\u1FBE\u1FC2-\u1FC4\u1FC6-\u1FCC\u1FD0-\u1FD3\u1FD6-\u1FDB\u1FE0-\u1FEC\u1FF2-\u1FF4\u1FF6-\u1FFC\u2071\u207F\u2090-\u209C\u2102\u2107\u210A-\u2113\u2115\u2119-\u211D\u2124\u2126\u2128\u212A-\u212D\u212F-\u2139\u213C-\u213F\u2145-\u2149\u214E\u2183\u2184\u2C00-\u2C2E\u2C30-\u2C5E\u2C60-\u2CE4\u2CEB-\u2CEE\u2CF2\u2CF3\u2D00-\u2D25\u2D27\u2D2D\u2D30-\u2D67\u2D6F\u2D80-\u2D96\u2DA0-\u2DA6\u2DA8-\u2DAE\u2DB0-\u2DB6\u2DB8-\u2DBE\u2DC0-\u2DC6\u2DC8-\u2DCE\u2DD0-\u2DD6\u2DD8-\u2DDE\u2E2F\u3005\u3006\u3031-\u3035\u303B\u303C\u3105-\u312D\u3131-\u318E\u31A0-\u31BA\u31F0-\u31FF\u3400-\u4DB5\uA000-\uA48C\uA4D0-\uA4FD\uA500-\uA60C\uA610-\uA61F\uA62A\uA62B\uA640-\uA66E\uA67F-\uA69D\uA6A0-\uA6E5\uA717-\uA71F\uA722-\uA788\uA78B-\uA7AD\uA7B0-\uA7B7\uA7F7-\uA801\uA803-\uA805\uA807-\uA80A\uA80C-\uA822\uA840-\uA873\uA882-\uA8B3\uA8F2-\uA8F7\uA8FB\uA8FD\uA90A-\uA925\uA930-\uA946\uA984-\uA9B2\uA9CF\uA9E0-\uA9E4\uA9E6-\uA9EF\uA9FA-\uA9FE\uAA00-\uAA28\uAA40-\uAA42\uAA44-\uAA4B\uAA60-\uAA76\uAA7A\uAA7E-\uAAAF\uAAB1\uAAB5\uAAB6\uAAB9-\uAABD\uAAC0\uAAC2\uAADB-\uAADD\uAAE0-\uAAEA\uAAF2-\uAAF4\uAB01-\uAB06\uAB09-\uAB0E\uAB11-\uAB16\uAB20-\uAB26\uAB28-\uAB2E\uAB30-\uAB5A\uAB5C-\uAB65\uAB70-\uABE2\uD7CB-\uD7FB\uF900-\uFA6D\uFA70-\uFAD9\uFB00-\uFB06\uFB13-\uFB17\uFB1D\uFB1F-\uFB28\uFB2A-\uFB36\uFB38-\uFB3C\uFB3E\uFB40\uFB41\uFB43\uFB44\uFB46-\uFBB1\uFBD3-\uFD3D\uFD50-\uFD8F\uFD92-\uFDC7\uFDF0-\uFDFB\uFE70-\uFE74\uFE76-\uFEFC\uFF21-\uFF3A\uFF41-\uFF5A\uFF66-\uFFBE\uFFC2-\uFFC7\uFFCA-\uFFCF\uFFD2-\uFFD7\uFFDA-\uFFDC\u0B80-\u0BFF\uAC00-\uD7A3\uA960-\uA97C\uD7B0-\uD7C6])+|[\u0F00\u0F40-\u0F47\u0F49-\u0F6C\u0F88-\u0F8C\u3041-\u3096\u309D-\u309F\u30A1-\u30FA\u30FC-\u30FF\u4E00-\u9FD5\uAC00-\uD7A3\uA960-\uA97C\uD7B0-\uD7C6]/g;

/**
 * v0.4.23+ 字数口径＝**Obsidian 状态栏 words 算法**（用户拍板；替代旧「纯文字数」＝西文/数字按字符逐个计）：
 * 汉字/假名等每字 1、西文单词与数字组各 1、标点符号空白不计（正则全文见 {@link OBS_WORD_RE}，与 Obsidian worker 一致）。
 * ⚠️ Obsidian 数的是原始源码（markdown 符号本身不计入）；本插件仍先剥 AI 错别字标记再数（自家标注不该占字数＝与 Obsidian 的已知差异点）。
 * 旧口径注释「对齐 Python count_pure_words」已作废。
 */
export function countPureWords(text: string): number {
	if (!text) return 0;
	const m = text.match(OBS_WORD_RE);
	return m ? m.length : 0;
}

/** 统计含标点符号的总字符数：计全部非空白字符（汉字/字母/数字 + 标点/符号），仅排除空格/换行/制表等空白（与纯文字字数的差额即标点符号数） */
export function countCharsWithPunct(text: string): number {
	if (!text) return 0;
	let n = 0;
	for (const ch of text) {
		if (SPACE_RE.test(ch)) continue;
		n++;
	}
	return n;
}

/** ISO 时间串 → 本地时间展示文本（存储恒为 UTC ISO，仅显示层换算；解析失败退回原串截断）。full=false: MM-DD HH:mm；full=true: YYYY-MM-DD HH:mm */
/**
 * 书名展示（v0.4.19+）：只显示书名（《故事状态.md》的 title），title 为空时回落目录名；不拼「（目录：xxx）」。
 * 写字台「小说状态」页书名行与仪表盘「小说状态」区块书名行共用（v0.4.24+ 仪表盘区块由「当前状态」改名）。
 */
export function storyDisplayName(title: string, storyName: string): string {
	return (title || "").trim() || (storyName || "").trim();
}

export function formatLocalDateTime(iso: string, full = false): string {
	const d = new Date(iso);
	if (isNaN(d.getTime())) return iso.slice(0, full ? 16 : 11).replace("T", " ");
	const p = (n: number) => String(n).padStart(2, "0");
	return `${full ? `${d.getFullYear()}-` : ""}${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// ===== 新建小说模板文档（HTML 注释为示例说明，程序读取时过滤）=====

/** 总大纲模板（对齐 CLI create_book_docs：标题行用书名 + 示例注释 + 文末大纲详略标记帮助） */
export const outlineTemplate = (title: string): string =>
	appendOutlineMarkerHelp(
		`# ${title.trim() || "未命名小说"} 大纲\n\n` +
			"<!-- 示例（按需填充；填充内容会自动注入 /write /continue /review /rewrite /edit 的提示词）：\n" +
			"- 全书主线：……\n" +
			"- 卷/篇章划分：\n" +
			"  - 第1-10章：……\n" +
			"- 结局：……\n" +
			"- 涉及角色/场景用标记标注：<角色：张三、李四> <场景：山洞、擂台>（多个名字用 、 分隔；标记处写作时会提示简单描写角色与场景，详见文末帮助）\n" +
			"-->\n"
	);

export const WORLD_TEMPLATE = `# 世界观

<!--
世界观编写模板：在注释外填写实际设定即可被注入提示词。

## 背景
（时代、地点、社会结构）

## 力量体系
\`\`\`text
（多行内容用三反引号 text 围栏包裹）
\`\`\`

## 历史
\`\`\`text
（重大事件时间线）
\`\`\`
-->
`;

export const VOLUME_TEMPLATE = `# 卷

<!--
卷是分组容器（小说->卷->章节）。格式：每行一个卷
## 卷ID | 名称 | 描述
例：## v01 | 第一卷 风起 | 主角入世
每个卷在书根下拥有同名实体目录 <书名>/<卷名>/，归属该卷的章节目录存放其中；未归属章节留在书根。章号按容器独立编号（各卷内从第01章重新起算、互不冲突），跨卷引用须写明卷名（如「第二卷·第5章」）。卷名须唯一（作为目录名）且不得含冒号。
-->
`;

/** 卷级大纲模板（v0.0.15：卷目录下 卷大纲.md，写作时注入当前卷上下文；v0.2.10+：支持「从卷大纲生成章节」按章号拆分） */
export const VOL_OUTLINE_TEMPLATE = (volName: string): string =>
	`# ${volName} 卷大纲\n\n` +
	"<!-- 示例（按需填充；本卷整体走向会注入 /write /continue /review 等提示词的卷级上下文）：\n" +
	"- 本卷主线：……\n" +
	"- 关键节点：\n" +
	"  - ……\n" +
	"- 收束目标：……\n" +
	"\n" +
	"若要用「从卷大纲生成章节」（/vol-outline-to-chapters）把本大纲自动拆入各章《章节大纲.md》，建议为每章写一个「第N章」标记（N 为本卷内本地章号），两种格式均可：\n" +
	"## 第1章 <章节标题>          ← H2 标题式（推荐）：标题成为章节名，其下正文即该章大纲\n" +
	"- 本章主线：……\n" +
	"- 关键场景：……\n" +
	"\n" +
	"第2章 <章节标题>：……      ← 普通段落式：整段作为该章大纲\n" +
	"（若完全没写「第N章」标记：开启「启用AI」时执行命令会自动调用 AI 把整段文字拆分成章节（大纲里声明目标章数如「共5章」会优先采用，未声明则弹窗询问）；未启用 AI 时按本大纲自带结构直接拆分——同级标题（H2/H3…）→ 顶层列表项（`-`/`1.`/`一、`）→ 空行段落组，取第一个能出 2 段以上的粒度，章名取标题或列表项首句）\n" +
	"-->\n";

/** 卷级人物模板（卷目录下 人物.md，与全局/章节级人物合并进入提示词） */
export const VOL_CHARACTERS_TEMPLATE = `# 人物

<!--
归属本卷的角色设定（卷内通用角色放这里，单章专属角色仍放各章节目录的 人物.md）。格式：每行一个字段
## 角色名
- 身份：
- 性别：
- 性格：
- 外貌：
- 背景：
- 能力：
- 备注：
-->
`;

/** 卷级人物关系模板（卷目录下 人物关系.md） */
export const VOL_RELATIONSHIPS_TEMPLATE = `# 人物关系

<!--
本卷涉及的人物关系。格式固定为「## 角色A - 角色B」+ 类型/状态/描述三行（人物关系面板按此汇总展示）：
## 林川 - 苏晚
- 类型：兄妹
- 状态：active
- 描述：
\`\`\`text
因古玺失散多年
\`\`\`
状态建议用 active（进行中）/ pending（铺垫中）/ ended（已结束），也可写中文；类型如 师徒、朋友、队友、敌对、恋人等。
-->
`;

/** 卷级场景模板（卷目录下 场景.md） */
export const VOL_SCENES_TEMPLATE = (volName: string): string =>
	`# ${volName} 场景\n\n` +
	"<!--\n" +
	"本卷出现的场景（跨多章复用的地点放这里；单章场景仍放各章节目录的 场景.md）。示例：\n" +
	"## scene_01\n" +
	"- 描述：……\n" +
	"-->\n";

/** 《时间线》文档模板（书根 / 卷目录 / 章节目录三层播种同一来源，H1 由调用方拼好传入；注释内为用法示例——面板解析经 stripComments 过滤、不参与展示） */
export const timelineTemplate = (h1Title: string): string =>
	`# ${(h1Title || "时间线").trim()}\n\n` +
	"<!--\n" +
	"记录本层发生的事件。「时间线」面板会把书/卷/章三层的《时间线.md》合并成一条纵向时间轴，并可在面板里直接新增/编辑/删除事件、勾选完成、跳转关联事件；面板写回只改动对应块，本注释与正文自由文本不受影响。\n" +
	"\n" +
	"写法：每条事件一个块。标题行＝`#`×级别＋空格＋时间点＋空格＋事件名（时间点支持 `年`、`年-月`、`年-月-日`，如 120 / 120-03 / -129-06-15；只写时间点不写事件名也兼容）。\n" +
	"标题深度即事件级别（`#`=一级、`##`=二级、`###`=三级，最深六级＝更细的子事件）；面板按「父＝其前最近一条级别更小的条目」嵌套展示，点击圆点可折叠/展开子事件。\n" +
	"块内字段行（取值写在同行；`- 详情：` 是唯一正文内容字段，面板条目内直接显示、悬停也可看到；旧写法 `- 事件：`／`- 描述：` 会被自动并入详情；可接 ```text 围栏写多行）：\n" +
	"`- 人物：` 登场人物，顿号/逗号分隔；`- 详情：` 事件内容；`- 影响：` 后果与代价；`- 关联：` 相关事件的事件名，顿号/逗号分隔（面板显示为关联标签，点击跳到对应事件）；`- 完成：` 是/否，记该事件是否已写完。\n" +
	"示例：\n" +
	"# -129 边陲惊变\n" +
	"- 人物：林某\n" +
	"- 详情：一级主线事件（顶层，最大圆点＋加粗正文）。\n" +
	"- 影响：边陲局势由此失控。\n" +
	"- 关联：雾夜追踪\n" +
	"## -129-06-15 雾夜追踪\n" +
	"- 人物：林某、赵某\n" +
	"- 详情：二级事件（挂在前面一级条目下的子事件）；该事件的详细内容（面板条目内显示，悬停也可看到）。\n" +
	"- 完成：否\n" +
	"### -129-06-15 密探现形\n" +
	"- 人物：赵某\n" +
	"- 详情：三级子事件（更细的分支细节）。\n" +
	"\n" +
	"非有效时间点的标题块整块忽略；删除或改写本注释不影响解析。\n" +
	"-->\n";

export const FORESHADOW_TEMPLATE = `# 伏笔记录

<!--
伏笔字段：章节 / 人物 / 事由 / 是否完成。示例：
| 章节 | 人物 | 事由 | 状态 |
| --- | --- | --- | --- |
| 1 | 林川 | 古玺来历不明 | 未完成 |
-->
`;

export const NOTES_TEMPLATE = `# 笔记

<!-- 随手记录灵感与备忘 -->
`;

export const CHAPTER_BODY_TEMPLATE = (num: number, title: string) =>
	`# 第${num}章 ${title}\n\n`;

/** 策划指南空模板（建书播种 /「补全大纲资料」创建；正文由 AI 生成或手写，读回时注释视为空 → 首次大纲生成前会自动生成内容） */
export const PLANNING_GUIDE_TEMPLATE = `# 策划指南

<!--
本文件参与书级/卷级大纲生成（既定规划约束：全书主线 / 大事件序列 / 升级路径 / 主角转变弧 / 反转与伏笔总规划 / 新意点与反套路条款 / 节奏与张力曲线 / 人物行动逻辑 / 信息与知识状态规则 / 世界观红线）。
可留空——首次生成大纲前会自动 AI 生成并写回；也可直接手写内容。
-->
`;

/** 引言正文模板（书根「引言」文件夹内的主文文件；引言为全书级实体，与卷/章无关，不参与章节编号与提示词注入） */
export const PROLOGUE_TEMPLATE = `# 引言

<!--
引言正文写在这里。引言位于全书最前、所有章节之前，不计入章节编号。
-->
`;

/** 章节大纲模板（对齐 CLI create_chapter_dir：标题行「第N章 标题 大纲」+ 示例注释 + 文末大纲详略标记帮助） */
export const chapterOutlineTemplate = (num: number, title: string): string => {
	const heading = title.trim() ? `第${num}章 ${title}` : `第${num}章`;
	return appendOutlineMarkerHelp(
		`# ${heading} 大纲\n\n` +
			"<!-- 示例（按需填充；填充内容会自动注入 /write /continue /review /rewrite /edit 的提示词）：\n" +
			"- 本章目标：……\n" +
			"- 情节要点：\n" +
			"  - ……\n" +
			"- 结尾：……\n" +
			"- 涉及角色/场景用标记标注：<角色：张三、李四> <场景：山洞、擂台>（多个名字用 、 分隔；标记处写作时会提示简单描写角色与场景，详见文末帮助）\n" +
			"-->\n"
	);
};

export const CHAPTER_CHARACTERS_TEMPLATE = `# 人物

<!--
归属本章节的角色设定。格式：每行一个字段
## 角色名
- 身份：
- 性别：
- 性格：
- 外貌：
- 背景：
- 能力：
- 备注：
-->
`;

export const CHAPTER_RELATIONSHIPS_TEMPLATE = `# 人物关系

<!--
本章节涉及的人物关系（本模板亦用于书籍级《人物关系.md》）。格式固定为「## 角色A - 角色B」+ 类型/状态/描述三行（人物关系面板按此汇总展示）：
## 林川 - 苏晚
- 类型：兄妹
- 状态：active
- 描述：
\`\`\`text
因古玺失散多年
\`\`\`
状态建议用 active（进行中）/ pending（铺垫中）/ ended（已结束），也可写中文；类型如 师徒、朋友、队友、敌对、恋人等。
-->
`;

export const CHAPTER_SCENES_TEMPLATE = `# 场景

<!--
本章出现的场景。示例：
## 山洞
- 描述：幽深潮湿，石壁上有古老刻痕
- 角色：
\`\`\`text
（多行正文用三反引号 text 围栏包裹）
\`\`\`
-->
`;

export const CHAPTER_INFO_TEMPLATE = (num: number) => `# 章节信息

- 章节号：${num}
- 卷：
- 标签：
- 备注：
`;

// ===== 大纲详略标记使用帮助（写入 大纲.md / 章节大纲.md，HTML 注释包裹）=====
export const OUTLINE_MARKER_HELP = `<!--
# 大纲详略标记使用帮助
在大纲（总大纲 / 章节大纲）中使用以下标记，可控制生成正文时各要点的篇幅分配：

- [详] 重点展开、详细描写
- [扩] 扩展补充情节与细节
- [补] 在不偏离主线的前提下，补充大纲没提到的细节或小情节
- [略] 简略带过、几句话交代
- [跳] 可跳过不写
- [伏] 标注伏笔：内容自动记入伏笔记录（根目录 伏笔.md），如 [伏]人物：铁拐李 事由：丢失拐杖[/]

角色/场景标记（用于提取写作上下文）：
- <角色：张三、李四> 标注本段涉及的角色名
- <场景：山洞、擂台> 标注涉及场景名（多个名字用 、 或 ， 分隔）

用法示例：
- 第1章：山间遇袭 [详]打斗场面，招式往来，双方心理博弈 [略]赶路回村 [跳]村口闲聊
- 标记默认作用于整行；用 [/]（或 [/详] [/扩] [/补] [/略] [/跳]）结束作用域，
  可在同一行内分段控制详略，如：[详]打斗场面 [/详] [略]赶路回村

生成正文时，程序会自动把标记转化为显式篇幅要求注入提示词：
详写/扩写/补充的要点重点占用篇幅，略写/跳过的要点点到即止。
-->`;

/** 在文档末尾追加大纲标记使用帮助（已存在则不重复） */
export function appendOutlineMarkerHelp(text: string): string {
	if (!text || text.includes("大纲详略标记使用帮助")) return text;
	const sep = text.endsWith("\n") ? "\n" : "\n\n";
	return text + sep + OUTLINE_MARKER_HELP + "\n";
}

// ===== 预设编写类型（键=存储值 writing_style；值=[展示名, 说明, 格式模板]）=====
export const STORY_TYPES: Record<string, [string, string, string]> = {
	网文小说: [
		"网文小说",
		"适合连载的通俗小说，章节长、节奏快、爽点密（默认）",
		"【编写类型：网文小说】\n" +
			"请严格按网络小说的格式与风格创作：\n" +
			"1. 采用第三人称叙述，语言通俗流畅，多用短句与口语化表达，读起来轻松不费力\n" +
			"2. 节奏明快：每章要有明确推进（新信息、冲突、转折或小高潮），避免大段静态描写\n" +
			"3. 对话占比高、生动直白，符合角色性格；心理活动点到为止\n" +
			"4. 每章篇幅按提示词给定的目标字数区间控制，段落3-5行，场景转换用空行分隔\n" +
			"5. 不要用华丽书面语，形容词能省则省，具体细节优先",
	],
	剧本: [
		"剧本",
		"严格 screenplay：scene heading + action + character + dialogue + transition",
		"【编写类型：严格 screenplay】\n" +
			"请输出真实电影/舞台剧脚本，不能写成小说。必须遵循行业级 screenplay 格式：\n" +
			"1. 每个镜头必须以场景头开头，格式必须是：INT. 地点 - NIGHT / EXT. 地点 - DAY / EXT. 地点 - LATER / INT. 地点 - NEXT DAY / EXT. 地点 - DAYS LATER\n" +
			"2. 场景头之后直接写动作段，必须是镜头可见的画面：人物动作、环境、光线、声音、地点变化、表情。动作句必须短、清晰、可拍摄，不允许长篇叙述、作者旁白、心理分析、总结性评语\n" +
			"3. 所有非格式性内容都必须按剧本样式呈现：环境描写、人物情绪、心理状态、背景信息，都要转成可见的动作、镜头感、音效、光线、表情或现场反应，而不是小说叙述句\n" +
			"4. 例如：写‘他心里很慌’ 是错误；应写成‘手心出汗，指节发白，呼吸急促；他不敢抬头’。写‘雨很大，烟雨朦胧’ 是错误；应写成‘雨点击打玻璃，水雾模糊了车窗’。\n" +
			"5. 角色名必须单独成一行，下一行写角色台词；允许角色名前后加极短动作注释，如：老韩（低头） / 周远航（停住）\n" +
			"6. 台词必须纯粹是角色发言，不得夹杂说明、解说、作者话语、心理推演。每段对白要简洁、冲突感强、可直接念出来\n" +
			"7. 时间推进必须明确写出：场景若跨天、跨时段、跨多个行程段落，必须使用 DAY / NIGHT / LATER / NEXT DAY / DAYS LATER 等时间标记更新；不能连续多个场景都写成 DAY，造成全片都像同一天发生\n" +
			"8. 场景转换必须明示：CUT TO: / CONTINUOUS / INTERCUT / FADE OUT: / FADE IN: / LATER / NEXT DAY / DAYS LATER\n" +
			"9. 不允许出现小说体段落：‘他想到了…’、‘她觉得…’、‘忽然…’、‘作者写道…’、章节标题、总结语、解说语、附言、纲要式开头\n" +
			"10. 只保留脚本正文：scene heading / action / character / dialogue / transition。不得出现“第X章”“序言”“总结”这类非脚本内容\n" +
			"11. 仅允许极短括号动作标注，不能写成小说的描写段落；括号内容只保留动作、情绪、语气，不允许写说明性的叙述\n" +
			"12. 规范模板如下：\n" +
			"INT. 小区地下车库 - NIGHT\n" +
			"昏黄灯光一闪一闪。水泥柱上贴着禁止停车的告示。\n" +
			"周远航从电梯口出来，手里攥着手机，身后残留一丝湿气。\n" +
			"老韩（低头）\n" +
			"大半夜的，你光脚？\n" +
			"周远航（停住）\n" +
			"猫跑了。\n" +
			"CUT TO:\n" +
			"EXT. 官道山脚下 - DAY\n" +
			"晨雾未散，泥路被人和牲口踩出一条新痕。\n" +
			"LATER\n" +
			"EXT. 官道山脚下 - DAY\n" +
			"流民们已在路边搭起临时棚。有人被赶走，剩下的人正忙着搬木头和石块。\n" +
			"NEXT DAY\n" +
			"EXT. 官道山脚下 - DAY\n" +
			"周员外扛着米袋过来，几名流民挤在一旁把米分开。\n" +
			"13. 绝对禁止混用小说叙事体。如果看起来像小说章节、散文段落或大纲描述，就视为不合格，必须重写。",
	],
	普通小说: [
		"普通小说",
		"传统文学小说，注重叙事、人物与细节",
		"【编写类型：普通小说】\n" +
			"请严格按传统小说的格式与风格创作：\n" +
			"1. 采用第三人称叙事，语言平实耐读，可以有克制的书面表达，但不堆砌辞藻\n" +
			"2. 注重人物塑造与细节：通过动作、对话、环境传递情绪，表现胜于告知\n" +
			"3. 节奏从容，允许留白与跳跃，不需要每章都有强冲突\n" +
			"4. 对话自然有潜台词，符合人物性格与身份\n" +
			"5. 段落3-5行，场景转换用空行分隔，章节结尾自然收束\n" +
			"6. 避免套路化桥段与模板化煽情，情感靠细节自然流露",
	],
	散文随笔: [
		"散文随笔",
		"散文随笔，重意境、语言与个人表达",
		"【编写类型：散文随笔】\n" +
			"请严格按散文随笔的风格创作：\n" +
			"1. 以作者视角展开，语言自然有文气，可以有个性化的修辞，但不矫饰\n" +
			"2. 重在写意：环境、情绪、思绪并重，允许大段内心独白与联想\n" +
			"3. 不追求强情节，以情绪与意境的流动推进\n" +
			"4. 句子长短错落，有个人印记，避免四平八稳的范文腔\n" +
			"5. 篇幅灵活，以完整表达一个情境或心绪为准\n" +
			"6. 结尾留有余韵，不强行总结或升华",
	],
};

/** 类型列表顺序（创建新书时的选择菜单） */
export const STORY_TYPE_KEYS = Object.keys(STORY_TYPES);
/** 默认类型（未选择/旧数据未设置时回退） */
export const DEFAULT_STORY_TYPE = "网文小说";

// 自定义类型的格式提示词模板
const CUSTOM_TYPE_TEMPLATE = (storyType: string) =>
	`【编写类型：${storyType}】\n` +
	`请严格按“${storyType}”的格式与风格创作。\n` +
	"如果这是一种文类或文体，请遵循该类别的通行格式、叙事方式与语言风格；" +
	"如果是你自定义的风格要求，请严格按其描述执行。";

/** 返回类型的展示名（预设类型返回展示名，未知类型原样返回） */
export function getStoryTypeDisplay(storyType: string): string {
	if (STORY_TYPES[storyType]) return STORY_TYPES[storyType][0];
	return storyType || "";
}

/** 返回类型的简短说明（未知类型返回空串） */
export function getStoryTypeDescription(storyType: string): string {
	if (STORY_TYPES[storyType]) return STORY_TYPES[storyType][1];
	return "";
}

/**
 * 根据编写类型生成注入提示词的【编写类型】格式要求块。
 * 优先级：内置模板 > 自定义类型模板。
 * v0.3.5+：旧「写作指南中的对应类型区块优先」一层已随写作指南体系废弃（题材要点改走 SKILLS/ 技能）。
 */
export function getStoryTypeGuide(
	storyType: string,
	title = "",
	charNames?: Array<string | null>,
): string {
	storyType = (storyType || "").trim();
	if (!storyType) return "";
	let guide = STORY_TYPES[storyType]?.[2] ?? CUSTOM_TYPE_TEMPLATE(storyType);
	guide = guide.replace("{title}", title || "");
	guide = guide.replace(
		"{char_names}",
		charNames ? charNames.filter((n) => n).map(String).join("、") : "",
	);
	return guide;
}

// ---------- MD5（章节摘要过期检测哈希，对齐 Python hashlib.md5().hexdigest()）----------

/** 剥离 /deai 写入正文的 AI 用语标红标签、/typo-check 写入的错别字下划线标签与 v0.4.6+「检测敏感词」写入的敏感词底色标签（title 属性可缺省），读回内存时恢复纯净文本 */
export function stripAiWordMarks(text: string): string {
	return String(text ?? "")
		.replace(/<span style="color:red">/g, "")
		.replace(/<span style="text-decoration:underline"(?:\s+title="[^"]*")?>/g, "")
		.replace(/<span style="background-color:#f2b8b5"(?:\s+title="[^"]*")?>/g, "")
		.replace(/<\/span>/g, "");
}

const MD5_S: number[] = [];
for (const grp of [
	[7, 12, 17, 22],
	[5, 9, 14, 20],
	[4, 11, 16, 23],
	[6, 10, 15, 21],
]) {
	for (let r = 0; r < 4; r++) for (const v of grp) MD5_S.push(v);
}
const MD5_K: number[] = [];
for (let i = 0; i < 64; i++) MD5_K.push(Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296));

/** RFC 1321；输入按 UTF-8 编码，输出小写十六进制 */
export function md5(input: string): string {
	const data = new TextEncoder().encode(input);
	const len = data.length;
	const paddedLen = (((len + 8) >> 6) + 1) << 6;
	const buf = new Uint8Array(paddedLen);
	buf.set(data);
	buf[len] = 0x80;
	const dv = new DataView(buf.buffer);
	dv.setUint32(paddedLen - 8, (len * 8) >>> 0, true);
	dv.setUint32(paddedLen - 4, Math.floor((len * 8) / 4294967296), true);

	let a0 = 0x67452301;
	let b0 = 0xefcdab89;
	let c0 = 0x98badcfe;
	let d0 = 0x10325476;
	for (let off = 0; off < paddedLen; off += 64) {
		const M: number[] = [];
		for (let j = 0; j < 16; j++) M.push(dv.getUint32(off + j * 4, true));
		let A = a0;
		let B = b0;
		let C = c0;
		let D = d0;
		for (let i = 0; i < 64; i++) {
			let F: number;
			let g: number;
			if (i < 16) {
				F = (B & C) | (~B & D);
				g = i;
			} else if (i < 32) {
				F = (D & B) | (~D & C);
				g = (5 * i + 1) % 16;
			} else if (i < 48) {
				F = B ^ C ^ D;
				g = (3 * i + 5) % 16;
			} else {
				F = C ^ (B | ~D);
				g = (7 * i) % 16;
			}
			let t = (A + F + MD5_K[i] + M[g]) >>> 0;
			t = ((t << MD5_S[i]) | (t >>> (32 - MD5_S[i]))) >>> 0;
			t = (t + B) >>> 0;
			A = D;
			D = C;
			C = B;
			B = t;
		}
		a0 = (a0 + A) >>> 0;
		b0 = (b0 + B) >>> 0;
		c0 = (c0 + C) >>> 0;
		d0 = (d0 + D) >>> 0;
	}
	const out: string[] = [];
	for (const v of [a0, b0, c0, d0]) {
		out.push(
			(v & 0xff).toString(16).padStart(2, "0"),
			((v >> 8) & 0xff).toString(16).padStart(2, "0"),
			((v >> 16) & 0xff).toString(16).padStart(2, "0"),
			((v >> 24) & 0xff).toString(16).padStart(2, "0")
		);
	}
	return out.join("");
}
