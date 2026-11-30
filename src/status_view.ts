import { ItemView, setTooltip, TFile, WorkspaceLeaf } from "obsidian"; // activeDocument（＝当前活动文档，popout 窗下才是 document）是 obsidian.d.ts 的全局声明＝直接引用
import { addTreeCaretPh, addTreeIcon, attachOutsideClose } from "./modals"; // v0.4.11+：树节点前导图标／隐形 caret 占位＋「点外部即收」共用件＝与弹窗里的场景树同一套（modals 不 import 本文件＝无循环依赖）
import { formatLocalDateTime } from "./story_types";
import { PROMPT_DOCS_CHAPTER, PROMPT_DOCS_ROOT, PROMPT_DOCS_VOLUME } from "./prompts";
import { INSPIRATION_FOLDER_NAME } from "./inspiration"; // v0.4.3+：「案头资料/灵感」文件夹行的「灵感工具包…」入口（inspiration.ts 纯数据模块）
import { durText, monthCalendarCells, type DailyStats } from "./typing_stats"; // v0.4.5+：写字台底部「写作状态」区复用打字统计纯模块的时长人读化（同一措辞口径）；v0.4.14+ monthCalendarCells＝月历网格、DailyStats＝按天聚合的格子口径（字数/码字/摸鱼/段数）

/** v0.4.5+ 「写作状态」区时间戳：今天内＝HH:MM，跨天＝MM-DD HH:MM */
function fmtTypingStamp(ms: number, withDate: boolean): string {
	const d = new Date(ms);
	const p = (n: number): string => (n < 10 ? `0${String(n)}` : String(n));
	const hm = `${p(d.getHours())}:${p(d.getMinutes())}`;
	return withDate ? `${p(d.getMonth() + 1)}-${p(d.getDate())} ${hm}` : hm;
}

const CH_SUFFIX_TO_BASE: Record<string, string> = { "大纲.md": "章节大纲.md", "信息.md": "章节信息.md", "人物.md": "人物.md", "人物关系.md": "人物关系.md", "场景.md": "场景.md" };
const VOL_SUFFIX_TO_BASE: Record<string, string> = { "大纲.md": "卷大纲.md", "人物.md": "人物.md", "人物关系.md": "人物关系.md", "场景.md": "场景.md" };

/** 章节内物理文件名 → 逻辑基名（用于比对 PROMPT_DOCS_CHAPTER）；兼容新数字前缀（01-初见-大纲.md）、旧文件夹前缀（第01章-初见-大纲.md）、旧标题前缀（初见-章节大纲.md）、裸名（章节大纲.md） */
function chapterLogicalBase(name: string, folder: string, title: string): string {
	const prefix = folder.replace(/^第(\d+)章-/, "$1-"); // 第01章-初见 → 01-初见
	if (name === `${prefix}.md`) return "章节.md"; // 新格式正文
	if (name.startsWith(`${prefix}-`)) {
		const b = CH_SUFFIX_TO_BASE[name.slice(prefix.length + 1)];
		if (b) return b;
	}
	if (name === `${folder}.md`) return "章节.md"; // 旧文件夹前缀正文
	if (name.startsWith(`${folder}-`)) {
		const b = CH_SUFFIX_TO_BASE[name.slice(folder.length + 1)];
		if (b) return b;
	}
	if (name.startsWith(`${title}-`)) {
		const b = name.slice(title.length + 1);
		if (PROMPT_DOCS_CHAPTER.has(b)) return b; // 旧标题前缀
	}
	return name;
}

/** 卷内物理文件名 → 逻辑基名（用于比对 PROMPT_DOCS_VOLUME）；兼容新格式（风起-大纲.md）、旧前缀（风起-卷大纲.md）、裸名 */
function volumeLogicalBase(name: string, volName: string): string {
	if (name.startsWith(`${volName}-`)) {
		const rest = name.slice(volName.length + 1);
		if (VOL_SUFFIX_TO_BASE[rest]) return VOL_SUFFIX_TO_BASE[rest];
		if (PROMPT_DOCS_VOLUME.has(rest)) return rest;
	}
	return name;
}

/** 状态页数据快照（main.ts 非交互读取构建；只含展示字段与 vault 相对路径） */
export interface StatusFileEntry {
	path: string;
	name: string;
}
export interface StatusFolderEntry {
	path: string;
	name: string;
	files?: StatusFileEntry[]; // v0.2.23+：该文件夹直属 md 文件（按名排序），供写字台文件夹行点击展开查看；缺失/空=无文件，行不可展开
}
export interface StatusChapterEntry {
	key: string; // v0.0.15：复合键 "volId:N" / "N"（章节唯一身份）
	num: number; // 卷内本地章号（仅展示用）
	title: string;
	words: number;
	active: boolean;
	volumeId?: string; // 归属卷 ID（按章节目录物理位置判定）；缺失/空 = 未归属，平铺在章节小节下
	files: StatusFileEntry[];
}
export interface StatusVolumeEntry {
	id: string;
	name: string;
	order: number;
	active: boolean; // 是否为当前卷（current_volume）
	docs?: StatusFileEntry[]; // v0.1.3+：该卷实体目录下的直属 md 文件（非章节目录，含建卷时播种的设定五件套等），供写字台在卷节点下以「文档」子节点展示；缺失/空=无
}
export interface StatusDetail {
	storyName: string;
	title: string;
	genre: string;
	writingStyle: string;
	currentChapter: string | null; // v0.0.15：复合键
	currentVolume: string; // current_volume；""=无当前卷
	totalWords: number;
	totalChars?: number; // 含标点符号的总字符数（非空白字符；与 totalWords 的差额即标点/符号数）；缺失时状态行不显示
	updatedAt: string;
	volumes: StatusVolumeEntry[];
	chapters: StatusChapterEntry[];
	globalFiles: StatusFileEntry[];
	globalFolders: StatusFolderEntry[]; // 「案头资料/」内文件夹 ∪ 书根剩余文件夹（排除「案头资料」「书稿」两容器、章节目录、卷实体目录、引言目录）；空数组=尚无
	prologueFiles: StatusFileEntry[]; // 书根「引言」文件夹直属 md（全书唯一）；空数组=尚无引言
	useVolumes?: boolean; // v0.0.16+：false=无卷模式（纯 书→章），隐藏全部「新建卷」入口；缺省/true=有卷
}
export interface StatusStoryEntry {
	name: string;
	title: string;
	chapterCount: number;
	currentChapter: string | null; // v0.0.15：复合键
	words: number;
	active: boolean;
}
export interface StatusSnapshot {
	workDir: string;
	stories: StatusStoryEntry[];
	/** 当前激活书的详情（章节/文件树）——视图只渲染激活书小节，故快照仅含该书；切书后重新拉取。缺失=加载失败或未设工作目录 */
	details: Record<string, StatusDetail>;
	/** v0.4.13+「系统技能」小节数据＝<work_dir>/SKILLS/ 顶层 .md＋子文件夹（内置播种＋用户自建，含 题材/编写类型/系统提示词 子目录）；
	 *  工作目录级唯一，渲染在当前激活书树下与「案头资料」「书稿」同级。缺失/空＝SKILLS/ 未播种 */
	skills?: StatusSkillsGroup;
	/** v0.4.14+ 设置项「写字台右键挂 AI 命令」生效值（缺省/未定义＝关）：开＝各菜单补回 AI 入口（编写/续写/润色/转成剧本、生成书籍大纲、自动生成卷大纲、连续编写、从书级大纲生成卷） */
	aiContextMenu?: boolean;
}
/** v0.4.13+ 系统技能小节条目：文件/文件夹形态与案头资料同款（StatusFileEntry/StatusFolderEntry），仅打开与开合、不带书籍级右键动作 */
export interface StatusSkillsGroup {
	files: StatusFileEntry[];
	folders: StatusFolderEntry[];
}

/**
 * v0.4.5+ 写字台「码字状态」Tab 数据（main.ts 打字统计侧算好后注入：本次会话累加＋《码字记录.md》全文汇总）；
 * null=无法给出（无激活小说）。`started=false`=本次写作尚未开始（该会话内还没有第一次有效键入），本次各项显示占位
 */
export interface StatusTyping {
	/** 本次是否已开始（＝该会话内是否已有第一次有效键入；写字台打开/切书/停笔超过段长都会结束本次） */
	started: boolean;
	/** 本次写作开始时刻（＝本次内第一次有效键入的时刻；epoch ms；未开始=0） */
	sessionStartAt: number;
	/** 本次码字总数（有效非空白字符，含尚未落盘的当前段） */
	sessionChars: number;
	/** 本次码字（活跃）时长：各已完成段（跨度−停顿）＋当前段写到此刻 */
	sessionActiveMs: number;
	/** 摸鱼时长（v0.4.14+）＝总时长 − 活跃码字时长（本次开始至今的非码字部分，含正在进行的停笔） */
	sessionIdleMs: number;
	/** 总时长＝此刻 − 本次开始（墙钟跨度） */
	wallMs: number;
	/** 本次平均码字速度（字/小时）；无字数或无活跃时长 → null（显示「—」） */
	avgSpeed: number | null;
	/** 本次会话内最近一个已完成段（无 → null） */
	lastSeg: { start: number; end: number; chars: number; speed: number | null } | null;
	/** v0.4.14+ 此刻是不是正在敲字：距本次最后一次有效键入 ≤ `typing_stats.PAUSE_MS`（30 秒）＝真（码字），否则＝假（摸鱼）。
	 *  本次未开始（还没有首次键入）一律＝假＝「摸鱼」。写字台 10 秒刷新一次，标签最长滞后 10 秒 */
	typingNow: boolean;
	/** 写作总时长＝《码字记录.md》全部段的活跃时长＋当前未落盘段（本书口径） */
	totalActiveMs: number;
	/** 本书累计字数＝《码字记录.md》全部段的净增字数＋当前未落盘段（与 totalActiveMs 同口径，不只读文件以免恒落后一个段长） */
	totalChars: number;
	/** 段长（分钟，设置项当前生效值） */
	segmentMin: number;
	/** 该书《码字记录.md》路径（点标题行打开） */
	recordPath: string;
	/** v0.4.14+ 码字日历：按天聚合的码字量（key＝本地 `YYYY-MM-DD`，《码字记录.md》各行＋未落盘当前段）；无记录的日期不在表内 */
	daily: Record<string, DailyStats & { live?: boolean }>;
	/** 今天（本地 `YYYY-MM-DD`）＝日历里「当天」格的高亮依据 */
	todayKey: string;
}

/** 状态页右键快捷菜单触发的写操作（由 main.ts handleStatusAction 执行，语义与对应命令一致） */
export type StatusAction =
	| { kind: "new-story" }
	| { kind: "rename-story"; name: string } // 书籍列表标题行右键「改名」：改书名（状态文档 title + 顶层目录同步改名 + 大纲起始标题行）
	| { kind: "edit-story-meta"; story: string } // 书籍列表标题行右键「修改题材/编写类型…」：下拉来自 SKILLS/题材、SKILLS/编写类型
	| { kind: "delete-story"; name: string }
	| { kind: "new-chapter"; story: string; volId?: string } // volId=卷节点右键建章：直接落该卷实体目录并设为当前卷；缺省走当前卷
	| { kind: "create-volume"; story: string } // 新建卷（名称+描述两问，语义对齐 /volume add），建成即设当前卷
	| { kind: "rename-volume"; story: string; id: string } // 改卷名并重命名卷实体目录（对齐 /volume manage→重命名卷）
	| { kind: "delete-volume"; story: string; id: string } // 级联删除卷：其归属章节一并移入回收站（先弹确认框列明受影响章节）
	| { kind: "activate-volume"; story: string; id: string } // 行尾 Radio 选中：设 current_volume 并跳到该卷最后一章（对齐 /volume use）
	| { kind: "export-volume"; story: string; id: string } // 卷节点右键「导出…」：该卷内所选范围《章节.md》正文合一 MD——只问一个范围输入框（不预填、留空/all=该卷全部章节），不问输出路径/不支持改名，默认 <书名>-<卷名>-范围.md（经 packStory forcedVolId 锁定本卷）
	| { kind: "export-story"; story: string } // 「书稿」小节标题右键「导出书稿…」：整本书稿口径——问范围〔留空/all=整本〕+输出路径两问，有卷模式输出含「第N卷 · 卷名」标题行；限定某卷时默认名 <书名>-<卷名>-范围.md、整本 <书名>-书稿.md
	// v0.4.14+：以下 AI 类动作只在设置项「写字台右键挂 AI 命令」（快照 `aiContextMenu`）开启时才挂菜单；关闭时菜单不渲染这些项，一律走命令面板同名命令
	| { kind: "vol-outline-generate"; story: string } // 「书稿」标题行右键「自动生成卷大纲…」：书级语义（无卷→按书级《大纲.md》声明自动建卷并逐卷生成；有卷→当前卷或选择器）
	| { kind: "book-outline-generate"; story: string } // 「书稿」标题行右键「生成书籍大纲…」：AI 生成书级《大纲.md》——平铺逐章规划、有卷输出卷声明，两模式通用
	| { kind: "write-consecutive"; story: string; id?: string } // 「连续编写」：id=卷节点右键限该卷；缺省=「书稿」标题行右键全书语义
	| { kind: "book-outline-to-volumes"; story: string } // 「书籍列表」标题行右键「从书级大纲生成卷…」：解析卷声明逐卷建卷并生成卷大纲（缺失卷自动创建、只补缺失章）
	| { kind: "chapter-to-screenplay"; story: string; key: string } // 章节行右键「转成剧本…」：该章正文生成“原文件名+剧本.md”
	| { kind: "llm-write" | "llm-continue" | "llm-polish"; story: string; key: string } // 章节行右键「编写本章…／续写本章…／润色本章…」：先激活该书/章再走对应命令交互流程
	| { kind: "vol-outline-to-chapters"; story: string; id?: string } // 卷节点右键「从卷大纲生成章节」：按「第N章」标记拆分本卷《卷大纲.md》并创建缺失章节；id 缺省=平铺（无卷）模式「书稿」标题行右键「从书级大纲生成章节…」——拆书级《大纲.md》、章节落书根
	| { kind: "vol-outline-sync"; story: string; id: string } // 卷节点右键「同步卷大纲章节」：本卷大纲追加后把新增「第N章」标记建成新章
	| { kind: "rename-chapter"; story: string; key: string } // 改写章名：重命名目录并同步文档引用（对齐 /chapter rename）；key=复合键
	| { kind: "delete-chapter"; story: string; key: string }
	| { kind: "new-file"; story: string; key: string | null; folder?: string } // key=null → 书根目录；否则该章节目录；folder 指定 → 在该文件夹内新建（案头资料文件夹行右键）
	| { kind: "sensitive-check"; story: string; key: string } // v0.4.6+ 章节行右键「检测敏感词」：零 LLM 扫描该章正文、命中落标色标记
	| { kind: "delete-file"; path: string }
	| { kind: "delete-folder"; path: string } // 案头资料文件夹行右键「删除」：整个文件夹移入回收站（先确认框）
	| { kind: "new-volume-doc"; story: string; volId: string } // 卷节点 / 卷内「文档」分组右键：在该卷实体目录下的「文档」子目录新建 .md（v0.4.7+：落点与写字台卷内文档列表一致，旧实现写卷根导致「建了看不到」；语义同 new-file，落点为卷文档目录而非章节目录）
	| { kind: "complete-volume-docs"; story: string; volId: string } // 卷内「文档」命名头右键「补全卷文档」：检查该卷下缺失的设定模板（卷大纲/人物/人物关系/场景/时间线五件套）并创建，已存在不覆盖
	| { kind: "complete-root-docs"; story: string } // 案头资料节点右键「补全资料」：检查书根缺失的默认资料文件（大纲/策划指南/世界观/伏笔/笔记/人物/人物关系/场景/时间线九件套；张力规则已并入系统技能张力工具箱）并按模板创建，已存在不覆盖
	| { kind: "skill-new"; story: string } // 案头资料节点右键「新建 Skill…」：打开新建技能弹窗（预填格式模板，保存只落盘不进配置），与命令面板同义
	| { kind: "book-skill-phases"; story: string } // 案头资料节点右键「书籍 Skill 阶段配置…」：直达四阶段选用配置（写 故事状态.md book_skills），与命令面板同义
	| { kind: "inspiration-kit"; story: string } // v0.4.3+ 案头资料标题行／「灵感」文件夹行右键「灵感工具包…」：打开该书的《案头资料/灵感/灵感.md》工具包弹窗（打开/定位/改名/删除/新增灵感块）
	| { kind: "complete-outline-docs"; story: string } // 「书稿」小节标题右键「补全大纲资料…」：检查参与大纲生成的四件资料（大纲/策划指南/世界观/人物关系）并按模板补缺，已存在不覆盖
	| { kind: "new-prologue"; story: string } // 「书稿」标题行右键「新建引言…」：书根建「引言」文件夹 + 正文《引言.md》（幂等；已存在仅提示）
	| { kind: "delete-prologue"; story: string } // 引言节点右键「删除引言」：整个「引言」文件夹移入回收站（先确认框）
	| { kind: "new-prologue-doc"; story: string } // 引言节点 / 其文件行右键「新建引言内文档…」：在「引言」文件夹内新建 .md（仅自定义文件名）
	| { kind: "complete-chapter-docs"; story: string; key: string } // 章节行右键「补全文档」：检查该章节目录缺失的标准模板文档（章节/章节大纲/人物/人物关系/场景/章节信息/时间线七件套）并按模板创建，已存在不覆盖
	| { kind: "insert-chapter"; story: string; key: string; pos: "before" | "after" } // 章节行右键在其之前/之后插入新空章（本容器内后续号自动顺延）
	| { kind: "open-typing-record" } // v0.4.5+ 底部「写作状态」标题行点击／右键：在编辑器打开该书《案头资料/码字记录.md》
	| { kind: "open-panel"; panel: "timeline" | "relationship" | "scene" | "llm" }; // v0.4.14+ 快捷行按钮＝调出时间线／人物关系／场景面板（四个常驻面板 ribbon 图标均已移除＝走快捷行或命令面板/命令行）；「AI对话」（panel "llm"）与右键 AI 入口同受设置项 deskAiMenu 控制，关闭时该按钮不渲染

/**
 * 写字台面板（自定义 ItemView，可停靠任意区域、重载保留位置）：
 * 显示工作目录、全部小说列表（点击切换当前小说）、当前小说的运行状态（题材/编写类型/总字数/更新时间），
 * 章节列表（点击激活该章并同步所属卷）与各文件（点击在编辑器中打开）。
 * 数据经构造注入的 getter 实时读取；写操作（切书/切章）由 main.ts 回盘后刷新本视图。
 */
export class StatusView extends ItemView {
	static readonly VIEW_TYPE = "articlewriter-status";

	private getData: () => Promise<StatusSnapshot>;
	private onSwitchStory: (name: string) => Promise<void>;
	private onActivateChapter: (storyName: string, key: string) => Promise<string>;
	private onAction: (a: StatusAction) => Promise<void>;
	/** v0.4.5+ 「码字状态」Tab 数据源（打字统计会话快照）与「写字台打开/重开＝结束上次本次写作」通知回调 */
	private getTyping: () => Promise<StatusTyping | null>;
	private onDeskOpen: () => void;
	private built = false;
	private rootEl!: HTMLElement;
	/** 固定头部区（工作目录行 + 小说状态 + 书籍列表标题行含下拉框）：不随滚动移动 */
	private topEl!: HTMLElement;
	/** 可滚动树主体区（案头资料 / 书稿小节）：仅此区域内部滚动 */
	private treeEl!: HTMLElement;
	/** v0.4.5+ 「小说状态 / 码字状态 / 码字日历」Tab（会话内保持、不落盘；默认码字状态）。STATUS_TAB_KEY 为该区折叠键 */
	private tab: "story" | "typing" | "cal" = "typing";
	/** 当前 Tab 页正文容器（render() 建立、renderTyping() 只写它；Tab=小说状态或区收起时为 null） */
	private typingBox: HTMLElement | null = null;
	private typingTimer: number | null = null;
	private typingBusy = false;
	private lastTyping: StatusTyping | null = null;
	/** v0.4.14+ 码字日历正在查看的月（epoch ms＝该月某时刻）；0＝跟随当前月（点 ←/→ 翻月后不再自动跟今天） */
	private calMonth = 0;
	/** v0.4.14+ 码字日历「选中」的日期（点按切换、再点取消；只会话内保持、不落盘，与 `calMonth` 同口径）。空＝无选中 */
	private calSelectedKey = "";
	/** v0.4.14+ 「本次码字」行尾状态标签的 span（`renderTyping` 里赋值；切页/重渲染即置 null）。敲字事件靠它就地改字 */
	private typingStateEl: HTMLElement | null = null;
	/** v0.4.14+ 码字日历格子的**自绘详情卡**（body 下浮层）＋其拆除句柄（「点外部即收」＋滚动即收）。
	 *  不用内核 `setTooltip`＝它只接 string（`aria-label`），多行文案挤成一行、排版无法控制 */
	private calTipEl: HTMLElement | null = null;
	private calTipOff: (() => void) | null = null;
	private busy = false;
	/** 折叠状态（会话内保持，不落盘；各书小节/章节键均带书名前缀互不连动）：collapsed 键="stories"/"gdocs:<书名>"/"chapters:<书名>"（分组标题收起态）、"vol:<书名>:<卷ID>"（卷节点下章节列表收起态，默认展开），expanded 键="c:<书名>:<章号>"（章节文件列表，默认折叠）、"gf:<书名>:<文件夹路径>"（案头资料文件夹文件列表 v0.2.23+，默认折叠）。小说切换只走「书籍列表」标题行下拉框，组内仅渲染当前激活小说的小节 */
	private collapsed = new Set<string>();
	private expanded = new Set<string>();

	/** v0.4.13+ 已渲染过的小节键：用于「默认折叠」小节（系统技能）只在首次渲染时置入 collapsed，之后完全由用户点击决定 */
	private seenSections = new Set<string>();
	/** 最近一次成功拉取的快照：开合是纯展示态，优先用它本地重渲染、不再读盘（getData 要逐章统计字数，手机上明显卡顿） */
	private lastSnap: StatusSnapshot | null = null;
	/** v0.4.14+ 设置项「写字台挂 AI 入口」在本次渲染的生效值（render 里从快照刷新）＝各右键菜单是否追加 AI 项、快捷行是否挂「AI对话」按钮的唯一判定 */
	private aiMenu = false;
	private menuEl: HTMLElement | null = null;
	private menuDetach: (() => void) | null = null; // 「点外部即收」的拆除句柄（共用件 attachOutsideClose＝pointerdown＋activeDocument）
	private escKeyHandler = (e: KeyboardEvent): void => {
		if (e.key === "Escape") this.closeMenu();
	};

	constructor(leaf: WorkspaceLeaf, getData: () => Promise<StatusSnapshot>, onSwitchStory: (name: string) => Promise<void>, onActivateChapter: (storyName: string, key: string) => Promise<string>, onAction: (a: StatusAction) => Promise<void>, getTyping: () => Promise<StatusTyping | null>, onDeskOpen: () => void) {
		super(leaf);
		this.getData = getData;
		this.onSwitchStory = onSwitchStory;
		this.onActivateChapter = onActivateChapter;
		this.onAction = onAction;
		this.getTyping = getTyping;
		this.onDeskOpen = onDeskOpen;
	}

	getViewType(): string {
		return StatusView.VIEW_TYPE;
	}

	getDisplayText(): string {
		return "写字台";
	}

	getIcon(): string {
		return "book-open";
	}

	async onOpen(): Promise<void> {
		if (!this.built) this.buildUI(this.contentEl);
		this.onDeskOpen(); // v0.4.5+：写字台打开/重开＝结束上一次「本次写作」（下次敲字重新锚定，见 main.ts endTypeSession/anchorTypeSession）
		void this.refresh();
		void this.refreshTyping();
		if (this.typingTimer == null) this.typingTimer = this.registerInterval(window.setInterval(() => void this.refreshTyping(), 10_000)); // 时长/速度实时走动：只重绘底部区，不动树区（registerInterval 随组件卸载自动清）
	}

	async onClose(): Promise<void> {
		this.closeMenu();
		this.hideCalTip(); // 详情卡挂在 body 上＝面板卸载不会自动带走，必须显式收（含其 document 级监听）
		if (this.typingTimer != null) {
			window.clearInterval(this.typingTimer);
			this.typingTimer = null;
		}
	}

	private buildUI(parent: HTMLElement): void {
		this.built = true;
		this.rootEl = parent.createDiv({ cls: "aw-status-view" }); // 「刷新」按钮随工作目录行在 render() 中创建
		this.topEl = this.rootEl.createDiv({ cls: "aw-st-top" }); // 固定头部：工作目录行 / 「小说状态·码字状态」Tab 区 / 书籍列表标题行（含下拉框）
		this.treeEl = this.rootEl.createDiv({ cls: "aw-st-tree" }); // 滚动主体：案头资料 / 书稿树，仅此区域内部滚动
		// 小说级及以上的兜底菜单（面板空白处、无专属右键的区域）：仅「新建小说…」；删除只出现在被点中的具体条目上，各下层区域有自己的菜单并 stopPropagation
		this.rootEl.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			this.showContextMenu(e, [{ label: "新建小说…", run: () => this.runStatusAction({ kind: "new-story" }) }]);
		});
	}

	/** 树节点前导图标（v0.4.3+）：统一挂 .aw-st-icon 容器（尺寸/对齐见 styles.css）；SVG 颜色继承所在行文字色（v0.4.3+ 统一着色口径、全树天然一种颜色）。
	 *  v0.4.11+ 实现抽到共用件 `addTreeIcon`（modals.ts）＝本面板与弹窗里的场景树同一套 DOM/样式 */
	private addIcon(parent: HTMLElement, name: string): void {
		addTreeIcon(parent, name);
	}

	/** 叶子行（无子节点）的隐形 caret 占位（v0.4.3+）：占与真 caret 完全相同的盒子（宽 1em+0.35em），使同层「有子节点」与「无子节点」节点的前导图标/文字严格对齐（典型：案头资料组文件行 vs 文件夹行）；v0.4.11+ 走共用件 `addTreeCaretPh` */
	private addCaretPh(parent: HTMLElement): void {
		addTreeCaretPh(parent);
	}

	/** 某目录下「新建」类右键项（标签不带位置提示；文章级与章节级之间用横线隔开；不含任何删除——删除只挂在被点中的条目自身）。volId=该条目所在卷（新建章节落该卷；缺省走当前卷/书根） */
	private createItems(story: string, key: string | null, volId?: string): Array<{ label: string; run: () => void } | { sep: true }> {
		// v0.4.14+：章节节点右键＝「新建章节…」置顶（最常点的动作排最前），其后才是目录级「新建文章…」
		return [
			{ label: "新建章节…", run: () => this.runStatusAction(volId ? { kind: "new-chapter", story, volId } : { kind: "new-chapter", story }) }, // 在该章所在卷内新建（与右键对象同容器），缺省才走当前卷
			{ sep: true },
			{ label: "新建文章…", run: () => this.runStatusAction({ kind: "new-file", story, key }) },
		];
	}

	/** 重新拉取快照并重渲染；「刷新」按钮与插件侧的文件变更防抖（写作落盘后字数实时跟进）都会调到这里 */
	async refresh(): Promise<void> {
		if (this.busy || !this.built) return;
		this.busy = true;
		try {
			const snap = await this.getData();
			this.lastSnap = snap; // 缓存供开合时本地重渲染（免读盘）
			this.render(snap);
		} catch (e) {
			this.lastSnap = null; // 失败清缓存：避免后续开合拿旧数据覆盖错误提示 UI，回落到完整刷新重试
			this.topEl.empty();
			this.treeEl.empty();
			this.topEl.createDiv({ text: `加载失败：${e instanceof Error ? e.message : String(e)}`, cls: "aw-st-error" });
		} finally {
			this.busy = false;
		}
	}

	/** 展开/折叠只改展示态不产生数据变更：用最近快照立即本地重渲染（省掉 getData 的全库字数扫描 IO），无缓存才走完整 refresh */
	private rerenderLocal(): void {
		if (this.built && this.lastSnap) this.render(this.lastSnap);
		else void this.refresh();
	}

	/**
	 * v0.4.5+ 只重绘「码字状态」Tab 正文（不碰树区，避免打断滚动/重算字数）；
	 * 触发源＝打开写字台、10 秒定时器、打字统计落盘后（main.ts 主动调）。
	 * Tab 停在「小说状态」或该区收起时只缓存数据，切回 Tab／展开时由 render() 用缓存立即补画。
	 * Tab＝「码字日历」时同一份数据只画月历（v0.4.14+ 月历独立成页）。
	 */
	async refreshTyping(): Promise<void> {
		if (!this.built || this.typingBusy) return;
		this.typingBusy = true;
		try {
			this.lastTyping = await this.getTyping();
			this.renderTyping(this.lastTyping);
		} catch {
			this.renderTyping(null); // 读取失败只把该页退回占位态，不影响写字台其它部分
		} finally {
			this.typingBusy = false;
		}
	}

	/**
	 * v0.4.14+ 状态标签（「本次码字」行尾的 码字／摸鱼）就地改字：由 main.ts 在**敲字事件**上调用
	 * （摸鱼→码字 立刻可见，不等 10 秒定时器）；反向（码字→摸鱼）由定时器重渲染兜，故这里只写文字。
	 * 标签 span 不在页上（其它 Tab／区收起／未激活书）＝什么都不做。
	 */
	markTypingActivity(typing: boolean): void {
		const el = this.typingStateEl;
		if (!el || !el.isConnected) return;
		el.setText(typing ? "码字" : "摸鱼");
		el.toggleClass("is-typing", typing);
	}

	private renderTyping(t: StatusTyping | null): void {
		const box = this.typingBox;
		if (!box) return; // 当前 Tab 不是「码字状态」（或整区收起）：数据已缓存，等切回时再画
		this.hideCalTip(); // 重渲染＝旧格子连同其悬停详情卡一起作废（格子被摘掉后 mouseleave 不会触发）
		this.typingStateEl = null; // 旧标签 span 随 box.empty() 摘掉＝不能再用它改字
		box.empty();
		if (!t) {
			box.createDiv({ text: "无法统计本次写作：尚未激活小说（用下方「书籍列表」标题行右侧的下拉框选择激活）。", cls: "aw-dim aw-st-hint" });
			return;
		}
		if (this.tab === "cal") {
			// v0.4.14+ 「码字日历」Tab：整页＝月历（不重复六行读数，也不加页头说明段）
			this.renderCalendar(box, t);
			return;
		}
		// 本次尚未开始（懒锚定）：本次各项给占位，「写作总时长」仍按《码字记录.md》如实显示
		if (!t.started) box.createDiv({ text: "本次未开始：在正文里敲下第一个字即开始计时（打开/重开写字台、切书、或停笔超过一个段长＝结束本次）。", cls: "aw-dim aw-st-hint" });
		const row = (k: string, v: string, sub?: string, cls?: string): HTMLElement | null => {
			const r = box.createDiv({ cls: "aw-st-typing-row" + (cls ? ` ${cls}` : "") });
			r.createSpan({ text: k, cls: "aw-st-typing-k" });
			const val = r.createSpan({ cls: "aw-st-typing-v" });
			val.appendText(v);
			if (!sub) return null;
			return val.createSpan({ text: sub, cls: "aw-st-typing-sub" }); // 返回旁注 span＝状态标签可被敲字事件就地改字
		};
		const dash = (v: string): string => (t.started ? v : "—"); // 未开始＝本次各值无意义，统一「—」
		row("本次开始", t.started ? (new Date(t.sessionStartAt).toDateString() !== new Date().toDateString() ? fmtTypingStamp(t.sessionStartAt, true) : fmtTypingStamp(t.sessionStartAt, false)) : "未开始");
		// 「本次码字」行尾＝此刻的状态标签（距最后一次有效键入 ≤30 秒＝码字，否则＝摸鱼；本次未开始＝摸鱼）。
		// 记进 typingStateEl＝敲字事件可就地改字（摸鱼→码字 不等 10 秒刷新）；反向由刷新重渲染兜
		this.typingStateEl = row("本次码字", dash(`${String(t.sessionChars)} 字`), t.typingNow ? "码字" : "摸鱼");
		this.typingStateEl?.toggleClass("is-typing", t.typingNow);
		row("本次时长", dash(durText(t.sessionActiveMs)), "码字（不含停顿）");
		row("总时长", dash(durText(t.wallMs)), "开始至现在");
		row("码字速度", t.avgSpeed == null ? "—" : `${String(t.avgSpeed)} 字/小时`, t.lastSeg ? `最近段 ${t.lastSeg.speed == null ? "—" : String(t.lastSeg.speed)}` : "本次平均");
		// v0.4.14+ 摸鱼时长高亮（强调色）＝本次里没在敲字的时间，紧跟本次/总时长语境之后、写作总时长之前
		row("摸鱼时长", dash(durText(t.sessionIdleMs)), "开始至现在−码字", "aw-st-typing-idle");
		row("写作总时长", durText(t.totalActiveMs), `本书累计 ${String(t.totalChars)} 字`);
		// 行尾脚注：段长标记（点击＝打开该书《案头资料/码字记录.md》，缺失先按表头创建）
		const foot = box.createDiv({ cls: "aw-st-typing-foot" });
		const chip = foot.createSpan({ text: `段长 ${String(t.segmentMin)} 分钟`, cls: "aw-st-typing-unit" });
		chip.title = `打开《码字记录.md》（每 ${String(t.segmentMin)} 分钟一行的原始记录）\n${t.recordPath}`;
		chip.addEventListener("click", (e) => {
			e.stopPropagation();
			void this.runStatusAction({ kind: "open-typing-record" });
		});
		foot.appendText("点击段长标记查看原始记录");
	}

	/**
	 * v0.4.14+ 码字日历（写字台第三个 Tab 页＝「码字日历」，排在「码字状态」之后）：月历网格（周一起），每格＝日期号＋下方小字净增字数；
	 * 悬停（触屏＝点按，走 obsidian setTooltip 的 touch_tips 通道）＝当天码字状态（净增字数／码字时长／段数／平均速度／未落盘标记）。
	 * 数据源＝StatusTyping.daily（《码字记录.md》按日期列聚合＋当前未落盘段），翻月只改会话内的 calMonth、不落盘。
	 * 抬头右侧＝当月小结（字数／有记录天数／码字时长）。
	 */
	private renderCalendar(box: HTMLElement, t: StatusTyping): void {
		const now = new Date();
		const viewMs = this.calMonth > 0 ? this.calMonth : new Date(now.getFullYear(), now.getMonth(), 1).getTime();
		const vd = new Date(viewMs);
		const isThisMonth = vd.getFullYear() === now.getFullYear() && vd.getMonth() === now.getMonth();
		const cells = monthCalendarCells(new Date(vd.getFullYear(), vd.getMonth(), 1).getTime());
		let monChars = 0;
		let monActive = 0;
		let monPause = 0;
		let monDays = 0;
		for (const c of cells) {
			const d = t.daily[c.key];
			if (!d) continue;
			monChars += d.chars;
			monActive += d.activeMs;
			monPause += d.pauseMs; // 本月摸鱼＝当月各段停顿合计（与格子详情卡同口径）
			if (d.chars > 0) monDays++;
		}
		const wrap = box.createDiv({ cls: "aw-st-cal" });
		const head = wrap.createDiv({ cls: "aw-st-cal-head" });
		const nav = (label: string, cls: string, run: () => void, title: string): void => {
			const b = head.createEl("button", { cls: "aw-st-cal-nav " + cls, text: label });
			setTooltip(b, title);
			b.addEventListener("click", (e) => {
				e.stopPropagation();
				run();
			});
		};
		nav("‹", "aw-st-cal-prev", () => {
			this.calMonth = new Date(vd.getFullYear(), vd.getMonth() - 1, 1).getTime();
			this.renderTyping(this.lastTyping);
		}, "上一月");
		nav("›", "aw-st-cal-next", () => {
			this.calMonth = new Date(vd.getFullYear(), vd.getMonth() + 1, 1).getTime();
			this.renderTyping(this.lastTyping);
		}, isThisMonth ? "下一月（当月之后没有记录）" : "下一月");
		head.createSpan({ text: `${String(vd.getFullYear())} 年 ${String(vd.getMonth() + 1)} 月`, cls: "aw-st-cal-title" });
		if (!isThisMonth) {
			const back = head.createEl("button", { cls: "aw-st-cal-nav aw-st-cal-back", text: "本月" });
			setTooltip(back, "回到当前月");
			back.addEventListener("click", (e) => {
				e.stopPropagation();
				this.calMonth = 0;
				this.renderTyping(this.lastTyping);
			});
		}
		head.createSpan({
			text: `本月 ${String(monChars)} 字 · ${String(monDays)} 天有记录 · 码字 ${durText(monActive)} · 摸鱼 ${durText(monPause)}`,
			cls: "aw-st-cal-sum",
		});
		const grid = wrap.createDiv({ cls: "aw-st-cal-grid" });
		for (const w of ["一", "二", "三", "四", "五", "六", "日"]) grid.createDiv({ text: w, cls: "aw-st-cal-wd" });
		for (const cell of cells) {
			if (cell.blank) {
				grid.createDiv({ cls: "aw-st-cal-cell aw-st-cal-blank" });
				continue;
			}
			const c = grid.createDiv({
				cls: "aw-st-cal-cell"
					+ (cell.key === t.todayKey ? " aw-st-cal-today" : "")
					+ (cell.key === this.calSelectedKey ? " aw-st-cal-sel" : ""), // 选中态与会话内的 calSelectedKey 绑定（翻月不丢，切回该月仍在）
			});
			c.dataset.key = cell.key; // 详情卡走网格级委托＝格子重建也不用重新挂监听
			c.createDiv({ text: String(Number(cell.key.slice(8))), cls: "aw-st-cal-day" });
			const d = t.daily[cell.key];
			if (d && d.chars > 0) c.createDiv({ text: String(d.chars), cls: "aw-st-cal-num" });
		}
		// 详情卡＝网格级委托（`mouseover` 冒泡＝移到格内的日期号/字数小字上也算悬停；`mouseleave` 只在离开网格时收）
		grid.addEventListener("mouseover", (e) => this.onCalCellEvent(e, false));
		grid.addEventListener("mouseleave", () => this.hideCalTip());
		grid.addEventListener("click", (e) => {
			e.stopPropagation();
			this.onCalCellEvent(e, true); // 触屏没有 hover＝点按日期显卡；桌面点按额外切换「选中」态
		});
	}

	/**
	 * 点按日期＝切换该格的「选中」外框（再点同一格＝取消）。只改 class、不重渲染＝不打断详情卡与滚动位置；
	 * 外框颜色与「今天」分开（今天＝强调色实线，选中＝另一色＋内圈环，两者同时命中时两种标记都看得见）。
	 */
	private toggleCalSelect(grid: HTMLElement, key: string): void {
		this.calSelectedKey = this.calSelectedKey === key ? "" : key;
		for (const el of grid.findAll(".aw-st-cal-cell")) el.toggleClass("aw-st-cal-sel", (el.dataset.key ?? "") === this.calSelectedKey);
	}

	/** 定位到格子并弹它的详情卡（`mouseover`/`click` 共用）；补位格与星期头没有 `data-key`＝直接忽略。`fromClick`＝额外切换选中态 */
	private onCalCellEvent(ev: Event, fromClick: boolean): void {
		const target = ev.target;
		if (!(target instanceof HTMLElement)) return;
		const cell = target.closest<HTMLElement>(".aw-st-cal-cell");
		if (!cell) return;
		const key = cell.dataset.key ?? "";
		if (!key) return;
		if (fromClick) {
			const grid = ev.currentTarget; // 委托挂在网格上＝currentTarget 就是网格
			if (grid instanceof HTMLElement) this.toggleCalSelect(grid, key);
		}
		this.showCalTip(cell, key, this.lastTyping?.daily[key] ?? { chars: 0, activeMs: 0, pauseMs: 0, segments: 0 });
	}

	/** 显／换当前详情卡：先收旧的，再按格子位置定位（下方放不下就翻到上方，左右夹在视口内） */
	private showCalTip(cell: HTMLElement, key: string, d: StatusTyping["daily"][string]): void {
		this.hideCalTip();
		if (!cell.isConnected) return;
		const doc = cell.doc;
		// ⚠️ 不能写 `doc.createDiv({cls, parent: doc.body})`：Obsidian `createEl` 在 Document 上调用时会把节点
		// appendChild 到 document 本身＝抛 HierarchyRequestError（"Only one element on document allowed"）＝卡片弹不出来。
		// 正解＝直接在 body 上创建（`Node.createDiv` 走正常分支，popout 窗下也指对文档）。
		const el = doc.body.createDiv({ cls: "aw-st-cal-tip" });
		const [y, mo, dd] = key.split("-").map(Number);
		el.createDiv({ text: `${key}（周${"日一二三四五六"[new Date(y, mo - 1, dd).getDay()]}）`, cls: "aw-st-cal-tip-title" });
		const tipRow = (k: string, v: string): void => {
			const r = el.createDiv({ cls: "aw-st-cal-tip-row" });
			r.createSpan({ text: k, cls: "aw-st-cal-tip-k" });
			r.createSpan({ text: v, cls: "aw-st-cal-tip-v" });
		};
		if (!d.segments) el.createDiv({ text: "当天没有码字记录", cls: "aw-st-cal-tip-note" }); // 无记录日也给一张卡＝悬停有反馈，不至于「什么都没弹」
		else {
			tipRow("净增字数", `${String(d.chars)} 字`);
			tipRow("码字时长", durText(d.activeMs));
			tipRow("摸鱼时长", durText(d.pauseMs)); // ＝该天各段停顿合计（当天跨度 − 码字时长），与「码字状态」页摸鱼时长同口径
			tipRow("段数", `${String(d.segments)} 段`);
			if (d.activeMs > 0 && d.chars > 0) tipRow("平均速度", `${String(Math.round((d.chars * 3_600_000) / d.activeMs))} 字/小时`);
			if (d.live) el.createDiv({ text: "含尚未落盘的当前段", cls: "aw-st-cal-tip-note" });
		}
		el.style.position = "fixed"; // 定位三件套写在内联样式里＝哪怕 styles.css 没随插件重载，卡片也能弹在格子旁（只是没配色）；`visibility:hidden` 保证测量那一帧不闪
		el.style.zIndex = "999";
		el.style.pointerEvents = "none";
		el.style.visibility = "hidden";
		const r = cell.getBoundingClientRect();
		const vw = doc.documentElement.clientWidth;
		const vh = doc.documentElement.clientHeight;
		const w = el.offsetWidth;
		const h = el.offsetHeight;
		let left = r.left + r.width / 2 - w / 2;
		if (left < 6) left = 6;
		if (left + w > vw - 6) left = vw - w - 6;
		let top = r.bottom + 6;
		if (top + h > vh - 6) top = r.top - h - 6;
		if (top < 6) top = 6;
		el.style.left = `${String(Math.round(left))}px`;
		el.style.top = `${String(Math.round(top))}px`;
		el.style.visibility = "";
		this.calTipEl = el;
		const onScroll = (): void => this.hideCalTip();
		doc.addEventListener("scroll", onScroll, true); // 捕获阶段＝面板内层滚动也收得来
		const offOut = attachOutsideClose(el, () => this.hideCalTip(), [cell]);
		this.calTipOff = (): void => {
			doc.removeEventListener("scroll", onScroll, true);
			offOut();
		};
	}

	/** 收详情卡（翻月／重渲染／滚动／点别处／移开鼠标都走这里；拆除句柄一次性的，收完即置空） */
	private hideCalTip(): void {
		if (this.calTipOff) {
			this.calTipOff();
			this.calTipOff = null;
		}
		if (this.calTipEl) {
			this.calTipEl.remove();
			this.calTipEl = null;
		}
	}

	private render(snap: StatusSnapshot): void {
		const savedScroll = this.treeEl.scrollTop; // 自动刷新重渲染后恢复树区滚动位置，不打断用户浏览
		this.topEl.empty(); // 固定头部与工作目录行、小说状态、书籍列表标题行（含下拉框）
		this.treeEl.empty(); // 滚动主体与案头资料 / 书稿树
		this.aiMenu = snap.aiContextMenu === true; // v0.4.14+ 每次渲染刷新 AI 右键入口开关（菜单构建函数读 this.aiMenu）
		// v0.4.14+ 面板快捷行（工作目录行之上）：调出时间线／人物关系／场景面板（＋开关开启时的「AI对话」），
		// 与命令面板「打开××面板」同一打开实现（main.ts handleStatusAction "open-panel"）；未设工作目录时不渲染（面板无数据源）
		// v0.4.14+：第四按钮「AI对话」（panel: "llm"）与右键 AI 入口同一开关＝设置项 deskAiMenu（快照 aiContextMenu→this.aiMenu）；关＝LLM 对话走命令面板/命令行 `llm-chat`
		if (snap.workDir) {
			const pbar = this.topEl.createDiv({ cls: "aw-st-panelbar" });
			const panelBtn = (label: string, icon: string, panel: "timeline" | "relationship" | "scene" | "llm"): void => {
				const b = pbar.createEl("button", { cls: "aw-st-panel-btn" });
				this.addIcon(b, icon);
				setTooltip(b, label); // v0.4.14+ 只显图标＝名称挂 tooltip（桌面悬停／触屏走 touch_tips 点按通道；共用 obsidian setTooltip 函数＝与 modals 同口径）
				b.addEventListener("click", () => void this.runStatusAction({ kind: "open-panel", panel }));
			};
			panelBtn("时间线", "history", "timeline");
			panelBtn("人物关系", "users", "relationship");
			panelBtn("场景地图", "map", "scene");
			if (this.aiMenu) panelBtn("AI对话", "message-square", "llm"); // 开关开启才挂（与右键 AI 入口同步）
		}
		// 工作目录行常驻（未设置/无小说时也保留，路径缺省显「-」），右侧「刷新」按钮始终可用；异常状态提示统一放在该行下方
		const wd = this.topEl.createDiv({ cls: "aw-st-workdir" });
		wd.createSpan({ text: "工作目录：", cls: "aw-st-wd-label" });
		wd.createSpan({ text: snap.workDir || "-", cls: "aw-st-wd-path" + (snap.workDir ? "" : " aw-dim") });
		const btns = wd.createSpan({ cls: "aw-st-actions" });
		btns.createEl("button", { text: "刷新" }).addEventListener("click", () => void this.refresh());
		if (!snap.workDir) {
			this.topEl.createDiv({ text: "未设置工作目录：请先执行「选择工作目录」命令。", cls: "aw-dim aw-st-hint" });
			this.treeEl.scrollTop = savedScroll;
			return;
		}

		// 「小说状态 / 码字状态 / 码字日历」区（v0.4.5+ 合并码字状态，v0.4.14+ 月历再独立成页）：一个标题行、三个 Tab 按钮
		// （默认「码字状态」，切换会话内保持、不落盘）；行首 caret 控制整区折叠/展开（与「案头资料」「书稿」小节同款开合），
		// 点 Tab 不触发折叠。与工作目录行、书籍列表各以横线分隔
		const active = snap.stories.find((s) => s.active);
		const ad = active ? snap.details[active.name] : undefined;
		const statusKey = "status-info";
		const statusOpen = !this.collapsed.has(statusKey);
		const statBox = this.topEl.createDiv({ cls: "aw-st-status" + (statusOpen ? "" : " is-collapsed") });
		const statusHead = statBox.createDiv({ cls: "aw-st-status-head" });
		statusHead.createSpan({ text: statusOpen ? "▾" : "▸", cls: "aw-st-caret" }); // 纯视觉指示符，状态随 open 切换
		statusHead.addEventListener("click", () => {
			this.toggleCollapse(statusKey); // 点标题行空白处/caret＝折叠展开（Tab 按钮自身 stopPropagation，不冲突）
			this.rerenderLocal();
		});
		const tabBtn = (id: "story" | "typing" | "cal", label: string, icon: string): void => {
			const b = statusHead.createEl("button", { cls: "aw-st-tab-btn" + (this.tab === id ? " is-active" : "") });
			this.addIcon(b, icon);
			b.appendText(label);
			b.addEventListener("click", (e) => {
				e.stopPropagation(); // 点 Tab 不连带触发整区折叠
				if (this.tab === id) { // 再点当前 Tab＝折叠/展开整区（与 caret 同效）
					this.toggleCollapse(statusKey);
					this.rerenderLocal();
					return;
				}
				this.tab = id;
				this.collapsed.delete(statusKey); // 切页顺带展开，避免切到空白
				this.rerenderLocal(); // 本地重渲染不读盘：只换 Tab 正文
				if (id === "typing" || id === "cal") void this.refreshTyping(); // 切到码字/日历页立刻取最新（时长、字数与月历小字可能已走动）
			});
		};
		tabBtn("story", "小说状态", "book-open");
		tabBtn("typing", "码字状态", "feather");
		tabBtn("cal", "码字日历", "calendar"); // v0.4.14+：月历独立成页（排在码字状态之后），数据与码字状态同源
		this.typingBox = null; // 每次重渲染都重建正文容器，旧引用作废
		if (statusOpen) {
			if (this.tab === "typing") {
				this.typingBox = statBox.createDiv({ cls: "aw-st-typing" });
				this.renderTyping(this.lastTyping); // 先用上次取到的数据同步画（自动刷新/折叠重渲染时不留白），定时器与落盘跟进再由 refreshTyping 覆盖
			} else if (this.tab === "cal") {
				// v0.4.14+ 「码字日历」Tab：只画月历（数据同 `getStatusTyping`，10 秒定时器与落盘跟进都照旧走 refreshTyping）
				this.typingBox = statBox.createDiv({ cls: "aw-st-typing aw-st-calbox" });
				if (this.lastTyping) this.renderTyping(this.lastTyping);
				else this.typingBox.createDiv({ text: "正在读取《码字记录.md》…", cls: "aw-dim aw-st-hint" });
			} else if (!ad) {
				statBox.createDiv({ text: active ? `未能加载「${active.title}」的状态` : "暂无当前小说：用下方「书籍列表」标题行右侧的下拉框选择激活。", cls: "aw-dim aw-st-hint" });
			} else {
				this.renderStatusLines(statBox, ad);
			}
		}

		// 「书籍列表」分组：标题行右侧下拉框占满剩余空间，选择即激活该小说；组内只展示当前激活小说的「案头资料/书稿」两个小节（不再枚举全部书名树）
		const headItems = (): Array<{ label: string; danger?: boolean; run: () => void } | { sep: true }> => {
			const arr: Array<{ label: string; danger?: boolean; run: () => void } | { sep: true }> = [
				{ label: "新建小说…", run: () => this.runStatusAction({ kind: "new-story" }) },
			];
			if (active) {
				const volMode = ad?.useVolumes !== false; // v0.0.16+：仅「有卷模式」才提供建卷入口（无卷=纯 书→章）
				if (volMode) {
					arr.push({ label: "新建卷…", run: () => this.runStatusAction({ kind: "create-volume", story: active.name }) }); // 对当前激活书建卷（无激活书/无卷模式时不显示，无处可挂）
					if (this.aiMenu) arr.push({ label: "从书级大纲生成卷…", run: () => this.runStatusAction({ kind: "book-outline-to-volumes", story: active.name }) }); // v0.4.14+ AI 入口＝设置项「写字台右键挂 AI 命令」开启才挂（解析书级《大纲.md》卷声明，逐卷生成全部卷及其卷大纲）
				}
				arr.push(
					{ sep: true },
					{ label: `改名「${active.name}」…`, run: () => this.runStatusAction({ kind: "rename-story", name: active.name }) }, // 修改书籍名称：状态文档 title + 顶层目录同步改名
					{ label: "修改题材/编写类型…", run: () => this.runStatusAction({ kind: "edit-story-meta", story: active.name }) }, // v0.4.3+：下拉来自 SKILLS/题材、SKILLS/编写类型
					{ sep: true },
					{ label: `删除小说「${active.name}」`, danger: true, run: () => this.runStatusAction({ kind: "delete-story", name: active.name }) }
				);
			}
			return arr;
		};
		const storyBody = this.sectionHead(this.topEl, `书籍列表（${String(snap.stories.length)}）`, "stories", (e) => this.showContextMenu(e, headItems()), (head) => {
			if (!snap.stories.length) return;
			const sel = head.createEl("select", { cls: "aw-st-select" }); // 下拉框占满标题行剩余空间，选择即激活该小说（已选中项再选不重复切换）
			for (const s of snap.stories) {
				const o = sel.createEl("option");
				o.setText(s.title);
				o.value = s.name;
				if (s.active) o.selected = true;
			}
			sel.addEventListener("click", (e) => e.stopPropagation()); // 操作下拉框不触发分组折叠/展开与右键菜单
			sel.addEventListener("contextmenu", (e) => e.stopPropagation());
			sel.addEventListener("change", () => {
				const name = sel.value;
				const cur = snap.stories.find((x) => x.active)?.name;
				if (name && name !== cur) void this.doSwitchStory(name);
			});
		}, "library");
		if (storyBody) {
			this.treeEl.appendChild(storyBody); // 标题行留在固定头部，组内树体移入可滚动区域
			if (!snap.stories.length) {
				storyBody.createDiv({ text: "该目录下还没有小说，可用「创建新小说」开始。", cls: "aw-dim aw-st-hint" });
			} else if (!ad) {
				storyBody.createDiv({ text: active ? `未能加载「${active.title}」的状态` : "暂无当前小说：用上方标题行的下拉框选择激活。", cls: "aw-dim aw-st-hint" });
			} else {
				this.renderStorySections(storyBody, ad, true, snap.skills); // 「系统技能」「案头资料」「书稿」小节（v0.4.13+ 系统技能＝SKILLS/ 树排最前、默认折叠）
			}
		}
		this.treeEl.scrollTop = savedScroll;
	}

	/** 「小说状态」区的概要信息行（书名 + 题材/编写类型 + 章数·当前章·总字数·更新时间） */
	private renderStatusLines(parent: HTMLElement, d: StatusDetail): void {
		// 书名行：名称左对齐 + 更新时间右对齐（本地时间含年份），flex space-between
		const titleRow = parent.createDiv({ cls: "aw-st-status-title" });
		titleRow.createSpan({ text: `${d.title}（${d.storyName}）` });
		titleRow.createSpan({ text: d.updatedAt ? `更新 ${formatLocalDateTime(d.updatedAt, true)}` : "-", cls: "aw-dim aw-st-status-time" });
		// 题材/编写类型与当前卷合并到同一行展示；当前卷仅有卷模式才附（无卷模式不占该行，对齐 v0.0.16+ 口径）
		let infoLine = `题材：${d.genre || "-"} 编写类型：${d.writingStyle || "-"}`;
		if (d.useVolumes !== false) {
			let av = d.currentVolume ? d.volumes.find((v) => v.id === d.currentVolume) : undefined;
			if (!av) av = d.volumes.find((v) => v.active);
			infoLine += ` 当前卷：${av ? av.name : "无"}`;
		}
		parent.createDiv({ text: infoLine, cls: "aw-dim aw-st-info-line" });
		const cur = d.chapters.find((c) => c.active);
		parent.createDiv({
			text: `${String(d.chapters.length)}章 · ${cur ? `当前 第${String(cur.num)}章「${cur.title || "未命名"}」` : "无当前章"}`,
			cls: "aw-dim aw-st-info-line",
		});
		parent.createDiv({ // 总字数单独换行显示
			text: `总字数 ${d.totalWords.toLocaleString()}字${d.totalChars != null ? `（含标点 ${d.totalChars.toLocaleString()} 字）` : ""}`,
			cls: "aw-dim aw-st-info-line",
		});
	}

	/** 「系统技能」「案头资料」「书稿」小节（v0.4.13+ 系统技能排在案头资料之上、默认折叠）；isActive=该书是否为当前激活小说（仅其下章节/卷可被 Radio 选中激活）。书稿小节按归属卷渲染为树节点（卷名行 + 缩进章节），未归属章节平铺兜底 */
	private renderStorySections(parent: HTMLElement, d: StatusDetail, isActive: boolean, skills?: StatusSkillsGroup): void {
		if (skills && (skills.files.length || skills.folders.length)) {
			// v0.4.13+「系统技能」小节：SKILLS/ 顶层文件＋子文件夹（内置播种＋自建，含 题材/编写类型 等子目录），挂在激活书下与「案头资料」「书稿」同级、排最前；
			// 行只有开合＋点击打开编辑器，无新建/删除右键（防误删内置技能；新建走标题行右键「新建 Skill…」，删除可在文件系统层进行）
			const sKey = `skills:${d.storyName}`;
			if (!this.seenSections.has(sKey)) { this.seenSections.add(sKey); this.collapsed.add(sKey); } // 默认折叠＝首次渲染时置入 collapsed；用户点开后 toggleCollapse 移除、本会话保持展开
			const sItems = (): Array<{ label: string; run: () => void }> => [
				{ label: "新建 Skill…", run: () => this.runStatusAction({ kind: "skill-new", story: d.storyName }) }, // 新建技能弹窗（目标可选 SKILLS/ 或 案头资料/Skill/，预填格式模板）
			];
			const sBody = this.sectionHead(parent, `系统技能（${String(skills.files.length + skills.folders.length)}）`, sKey, (e) => this.showContextMenu(e, sItems()), undefined, "brain");
			if (sBody) {
				sBody.addClass("aw-st-kids"); // 与案头资料/书稿同款缩进＋左侧指示线
				sBody.addEventListener("contextmenu", (e) => {
					e.stopPropagation();
					this.showContextMenu(e, sItems());
				});
				for (const f of skills.files) this.appendFileRow(sBody, f); // ctx 缺省＝无 npdoc 着色、无文件行右键
				for (const folder of skills.folders) this.appendFolderRow(sBody, folder, null); // storyName=null＝书籍级右键不挂，仅开合
			}
		}

		if (d.globalFiles.length || d.globalFolders.length) {
			// 案头资料分组：标题行与组内空白右键=「补全资料」（书根默认资料九件套补缺、已存在不覆盖）+「新建资料…」（v0.1.6+：不再提供新建章节/新建卷——建章在书稿具体章节/卷节点上、建卷在书籍列表标题行或书稿小节标题）
			const gItems = (): Array<{ label: string; run: () => void } | { sep: true }> => [
				{ label: "补全资料", run: () => this.runStatusAction({ kind: "complete-root-docs", story: d.storyName }) }, // 检查缺失的默认资料文件并创建，已存在保留不覆盖
				{ label: "新建 Skill…", run: () => this.runStatusAction({ kind: "skill-new", story: d.storyName }) }, // v0.3.4+：新建技能弹窗（案头资料/Skill/ 或 SKILLS/，预填格式模板；创建与配置解耦）
				{ label: "书籍 Skill 阶段配置…", run: () => this.runStatusAction({ kind: "book-skill-phases", story: d.storyName }) }, // v0.3.4+：直达四阶段选用配置（写 故事状态.md book_skills）
				{ label: "灵感工具包…", run: () => this.runStatusAction({ kind: "inspiration-kit", story: d.storyName }) }, // v0.4.3+：该书《案头资料/灵感/灵感.md》——打开/定位/改名/删除/新增灵感块
				{ sep: true },
				{ label: "新建资料…", run: () => this.runStatusAction({ kind: "new-file", story: d.storyName, key: null }) },
			];
			const gBody = this.sectionHead(parent, `案头资料（${String(d.globalFiles.length + d.globalFolders.length)}）`, `gdocs:${d.storyName}`, (e) => this.showContextMenu(e, gItems()), undefined, "archive");
			if (gBody) {
				gBody.addClass("aw-st-kids"); // 展开后文件列表带左侧指示线
				gBody.addEventListener("contextmenu", (e) => {
					e.stopPropagation();
					this.showContextMenu(e, gItems());
				});
				for (const f of d.globalFiles) this.appendFileRow(gBody, f, { story: d.storyName, key: null });
				for (const folder of d.globalFolders) this.appendFolderRow(gBody, folder, d.storyName);
			}
		}

		const chBody = this.sectionHead(parent, `书稿（${String(d.chapters.length)}）`, `chapters:${d.storyName}`, (e) =>
			this.showContextMenu(e, [
				// 新建项随工作模式切换：无卷（平铺）书稿标题的新建=「新建章节…」（落书根），有卷=「新建卷…」
				// v0.4.14+：AI 入口（生成书籍大纲／自动生成卷大纲／连续编写）按设置项「写字台右键挂 AI 命令」条件挂载（关＝只走命令面板同名命令）
				...(d.useVolumes === false
					? [
						{ label: "新建章节…", run: () => this.runStatusAction({ kind: "new-chapter", story: d.storyName }) },
						...(this.aiMenu ? [{ label: "生成书籍大纲…", run: () => this.runStatusAction({ kind: "book-outline-generate", story: d.storyName }) }] : []), // AI 生成书级《大纲.md》（平铺＝逐章规划）
						{ label: "从书级大纲生成章节…", run: () => this.runStatusAction({ kind: "vol-outline-to-chapters", story: d.storyName }) }, // id 缺省 → 拆书级《大纲.md》、章节落书根（确定性拆分、非 AI）
					]
					: [
						{ label: "新建卷…", run: () => this.runStatusAction({ kind: "create-volume", story: d.storyName }) },
						...(this.aiMenu ? [
							{ label: "自动生成卷大纲…", run: () => this.runStatusAction({ kind: "vol-outline-generate", story: d.storyName }) }, // 书级语义：无卷→按书级《大纲.md》声明自动建卷并逐卷生成；有卷→当前卷/选择器
							{ label: "生成书籍大纲…", run: () => this.runStatusAction({ kind: "book-outline-generate", story: d.storyName }) }, // AI 生成含卷声明行的书级《大纲.md》，供「从书级大纲生成卷」建卷
						] : []),
					]),
				...(!d.prologueFiles.length ? [{ label: "新建引言…", run: () => this.runStatusAction({ kind: "new-prologue", story: d.storyName }) }] : []), // 书根建「引言」文件夹+正文（尚无引言时才显示）
				...(this.aiMenu ? [{ label: "连续编写", run: () => this.runStatusAction({ kind: "write-consecutive", story: d.storyName }) }] : []), // 全书语义：从当前章起按阅读序逐章推进（与命令面板同义）
				{ label: "补全大纲资料…", run: () => this.runStatusAction({ kind: "complete-outline-docs", story: d.storyName }) }, // 大纲/策划指南/世界观/人物关系 缺失者按模板补建（已存在不覆盖）
				{ label: "导出书稿…", run: () => this.runStatusAction({ kind: "export-story", story: d.storyName }) }, // 全部/所选范围章节《章节.md》正文合一 MD，有卷模式带卷号+卷名标题行
			]), undefined, "feather");
		if (!chBody) return;
		chBody.addClass("aw-st-kids"); // 与「案头资料」同款：子节点（卷/平铺章）整体缩进并带左侧指示线，体现与标题的包含关系
		if (!d.chapters.length && !d.volumes.length && !d.prologueFiles.length) {
			chBody.createDiv({ text: d.useVolumes === false ? "还没有章节，可用「新建章节」创建。" : "还没有章节，可用「新建章节」「新建卷」创建。", cls: "aw-dim aw-st-hint" });
			return;
		}
		this.renderPrologue(chBody, d); // 「引言」节点恒置顶（尚无引言时显示淡色提示行；存在时为可折叠文档列表）
		const volIds = new Set(d.volumes.map((v) => v.id));
		let shown = 0;
		d.volumes.forEach((v, i) => {
			const chs = d.chapters.filter((c) => c.volumeId === v.id);
			this.renderVolume(chBody, d, v, i + 1, chs, isActive);
			shown += chs.length;
		});
		for (const c of d.chapters) {
			if (c.volumeId && volIds.has(c.volumeId)) continue; // 已挂在对应卷节点下（volumeId 指向不存在的卷=脏数据，落入平铺兜底）
			const block = chBody.createDiv({ cls: "aw-st-chap-block" }); // 每章一个容器：行+文件行的组内空白右键=该目录新建项（不含删除）
			block.addEventListener("contextmenu", (e) => {
				e.stopPropagation();
				this.showContextMenu(e, this.createItems(d.storyName, c.key, c.volumeId || undefined));
			});
			this.renderChapter(block, d.storyName, c, isActive);
			shown++;
		}
		if (!shown) chBody.createDiv({ text: "还没有章节，可用「新建章节」创建。", cls: "aw-dim aw-st-hint" });
	}

	/** 「章节」小节内的卷树节点：卷名行（序号·名称·章数 + 激活 Radio）可折叠其下章节列表；行与块内空白右键均为本卷管理菜单 */
	private renderVolume(parent: HTMLElement, d: StatusDetail, v: StatusVolumeEntry, seq: number, chs: StatusChapterEntry[], isActiveStory: boolean): void {
		const key = `vol:${d.storyName}:${v.id}`; // 含书名+卷ID：不同书/卷互不连动；不在 collapsed 中=展开
		const open = !this.collapsed.has(key);
		const docs = v.docs ?? []; // v0.1.3+：该卷实体目录直属 md（非章节目录）；「文档」子节点恒存在，无文档时列表为空
		const volItems = (): Array<{ label: string; danger?: boolean; run: () => void } | { sep: true }> => [
			{ label: `在本卷新建章节…`, run: () => this.runStatusAction({ kind: "new-chapter", story: d.storyName, volId: v.id }) },
			{ label: "新建卷…", run: () => this.runStatusAction({ kind: "create-volume", story: d.storyName }) },
			{ sep: true },
			{ label: "从卷大纲生成章节", run: () => this.runStatusAction({ kind: "vol-outline-to-chapters", story: d.storyName, id: v.id }) }, // 按「第N章」标记拆分本卷大纲建缺失章（确定性、非 AI）
			{ label: "同步卷大纲章节", run: () => this.runStatusAction({ kind: "vol-outline-sync", story: d.storyName, id: v.id }) }, // 大纲追加后把新增「第N章」建成新章
			...(this.aiMenu ? [{ label: "连续编写", run: () => this.runStatusAction({ kind: "write-consecutive", story: d.storyName, id: v.id }) }] : []), // v0.4.14+ AI 入口按设置项开关挂载：限本卷内连续编写（当前章属本卷则从之、否则从本卷首章）
			{ sep: true },
			{ label: "重命名本卷…", run: () => this.runStatusAction({ kind: "rename-volume", story: d.storyName, id: v.id }) },
			{ label: "导出…", run: () => this.runStatusAction({ kind: "export-volume", story: d.storyName, id: v.id }) }, // 只问范围（留空/all=该卷全章），默认 <书名>-<卷名>-范围.md；空卷由 manager 报错提示先整理归位
			{ label: `删除本卷「${v.name}」（级联删其 ${String(chs.length)} 章）`, danger: true, run: () => this.runStatusAction({ kind: "delete-volume", story: d.storyName, id: v.id }) },
		];
		const block = parent.createDiv({ cls: "aw-st-vol-block" }); // 块内空白右键=卷管理菜单（与行一致，同章节块的目录新建项模式）
		block.addEventListener("contextmenu", (e) => {
			e.stopPropagation();
			this.showContextMenu(e, volItems());
		});
		const row = block.createDiv({ cls: "aw-st-vol" + (v.active && isActiveStory ? " is-active" : "") });
		row.addEventListener("contextmenu", (e) => { // 卷名节点右键：直接挂本卷管理菜单（含「在本卷新建章节…」），不依赖冒泡到 block
			e.stopPropagation(); // 不透传到所在小节/面板兜底菜单
			this.showContextMenu(e, volItems());
		});
		row.createSpan({ text: open ? "▾" : "▸", cls: "aw-st-caret" }).addEventListener("click", (e) => {
			e.stopPropagation(); // 点箭头只折叠/展开本卷内容（章节与文档），不激活卷
			this.toggleCollapse(key);
			this.rerenderLocal();
		});
		this.addIcon(row, "layers");
		row.appendText(`第${seq}卷 · ${v.name}${chs.length ? `（${String(chs.length)}章）` : ""}`);
		if (isActiveStory) {
			// 行尾 Radio：选中即激活该卷（设 current_volume 并跳到其最后一章），与章节 Radio 同款互斥组
			const radio = row.createEl("input", { type: "radio", cls: "aw-st-radio" });
			radio.name = `aw-vol-${d.storyName}`;
			radio.checked = v.active;
			radio.addEventListener("click", (e) => e.stopPropagation());
			radio.addEventListener("change", () => {
				if (!v.active) this.runStatusAction({ kind: "activate-volume", story: d.storyName, id: v.id });
			});
		}
		row.addEventListener("click", () => {
			this.toggleCollapse(key); // 树状结构：点行只折叠/展开本卷内容（章节+文档），激活一律走行尾 Radio
			this.rerenderLocal();
		});
		if (open) {
			const kids = block.createDiv({ cls: "aw-st-kids" }); // 缩进 + 左侧指示线表示从属层级（文档在前、章节在后）
			this.renderVolumeDocs(kids, d.storyName, v.id, v.name, docs); // 卷内「文档」子节点恒存在且固定置顶（无文档时列表为空），章节目录排在其后
			for (const c of chs) {
				const cb = kids.createDiv({ cls: "aw-st-chap-block" }); // 卷内章节同样带「该目录新建项」块菜单
				cb.addEventListener("contextmenu", (e) => {
					e.stopPropagation();
					this.showContextMenu(e, this.createItems(d.storyName, c.key, v.id));
				});
				this.renderChapter(cb, d.storyName, c, isActiveStory);
			}
		}
	}

	/** 卷内「文档」子节点（v0.1.3+）：**恒存在**的可独立折叠子节点，列出该卷实体目录下的直属 md（非章节目录，含建卷播种的设定五件套等）；无文档时列表为空。命名头左有 ▾/▸ 箭头点它或整行切换开合（键 voldocs:<书>:<卷ID>，默认展开），文件行仅在展开且有文档时渲染；命名头右键=在本卷新建文档…，文件行点击在编辑器打开、右键可新建/删除。缩进由外层 .aw-st-kids 提供 */
	private renderVolumeDocs(parent: HTMLElement, storyName: string, volId: string, volName: string, docs: StatusFileEntry[]): void {
		const key = `voldocs:${storyName}:${volId}`; // v0.1.3+：与章节/卷各自互不连动；不在 collapsed 中=展开（默认展开）
		const open = !this.collapsed.has(key);
		const head = parent.createDiv({ cls: "aw-st-chap" }); // 命名头直接复用章节名行同款类（同一显示风格，不重复定义样式）；整行可点击开合
		head.createSpan({ text: open ? "▾" : "▸", cls: "aw-st-caret" }); // 纯视觉指示符，状态随 open 切换
		this.addIcon(head, "file-stack");
		head.appendText(`文档（${String(docs.length)}）`); // v0.1.3+：与前导 caret(自带 margin-right:0.35em)后紧跟文本，写法同章节名行(.aw-st-chap)，保证标签左缘与其完全一致
		head.addEventListener("click", () => { // v0.1.3+：鼠标点整行即展开/收起本组文档列表（与所在卷的开合互不影响）
			this.toggleCollapse(key);
			this.rerenderLocal();
		});
		head.addEventListener("contextmenu", (e) => {
			e.stopPropagation(); // 不透传到所在卷块菜单
			this.showContextMenu(e, [
				{ label: "补全卷文档", run: () => this.runStatusAction({ kind: "complete-volume-docs", story: storyName, volId }) }, // 检查缺失的设定模板并创建，已存在不覆盖
				{ sep: true },
				{ label: "在本卷新建文档…", run: () => this.runStatusAction({ kind: "new-volume-doc", story: storyName, volId }) },
			]);
		});
		if (!open || !docs.length) return; // 收起或无文档时只显示命名头，不渲染空的列表容器
		const list = parent.createDiv({ cls: "aw-st-kids" }); // v0.1.3+：再嵌一层 .aw-st-kids，让文档行的对齐/缩进与「章节名下的文档」完全一致
		for (const f of docs) {
			const el = list.createDiv({ cls: "aw-st-file" });
			this.addCaretPh(el);
			this.addIcon(el, "file-text");
			el.appendText(f.name);
			if (!PROMPT_DOCS_VOLUME.has(volumeLogicalBase(f.name, volName))) { // 反向口径（v0.4.3+ 统一着色、不再以颜色区分）：不参与写作提示词的卷级文件仅加悬停 title 说明，.aw-st-npdoc 保留作自定义 CSS 挂钩；新格式卷文件按逻辑基名比对
				el.addClass("aw-st-npdoc");
				el.setAttribute("title", "不参与写作提示词生成");
			}
			el.addEventListener("click", (e) => {
				e.stopPropagation(); // 点文件不触发所在卷行的开合
				void this.openFile(f.path);
			});
			el.addEventListener("contextmenu", (e) => {
				e.stopPropagation(); // 不透传到所在分组/卷块的菜单
				this.showContextMenu(e, [
					{ label: "在本卷新建文档…", run: () => this.runStatusAction({ kind: "new-volume-doc", story: storyName, volId }) },
					{ sep: true },
					{ label: `删除 ${f.name}`, danger: true, run: () => this.runStatusAction({ kind: "delete-file", path: f.path }) },
				]);
			});
		}
	}

	/** 「引言」节点（v0.2.x+）：「书稿」小节恒置顶，列书根「引言」文件夹直属 md；尚无引言时显示淡色提示行（可经「书稿」标题右键创建）；存在时为可独立折叠的命名头（key prologue:<书>，默认展开），文件行仅展开时渲染。命名头与块内空白右键=新建引言内文档…/删除引言；文件行点击在编辑器打开、右键可新建/删除 */
	private renderPrologue(parent: HTMLElement, d: StatusDetail): void {
		if (!d.prologueFiles.length) {
			parent.createDiv({ text: "尚无引言，可在「书稿」标题右键「新建引言…」创建。", cls: "aw-dim aw-st-hint" });
			return;
		}
		const key = `prologue:${d.storyName}`; // 每书唯一；不在 collapsed 中=展开（默认展开）
		const open = !this.collapsed.has(key);
		const docs = d.prologueFiles;
		const items = (): Array<{ label: string; danger?: boolean; run: () => void } | { sep: true }> => [
			{ label: "新建引言内文档…", run: () => this.runStatusAction({ kind: "new-prologue-doc", story: d.storyName }) },
			{ sep: true },
			{ label: "删除引言", danger: true, run: () => this.runStatusAction({ kind: "delete-prologue", story: d.storyName }) },
		];
		const block = parent.createDiv({ cls: "aw-st-vol-block" }); // 块内空白右键=引言菜单（与卷/章块同款模式）
		block.addEventListener("contextmenu", (e) => {
			e.stopPropagation();
			this.showContextMenu(e, items());
		});
		const head = block.createDiv({ cls: "aw-st-chap" }); // 命名头复用章节名行同款类（同一显示风格，不重复定义样式）；整行可点击开合
		head.createSpan({ text: open ? "▾" : "▸", cls: "aw-st-caret" });
		this.addIcon(head, "quote");
		head.appendText(`引言（${String(docs.length)}）`);
		head.addEventListener("click", () => {
			this.toggleCollapse(key);
			this.rerenderLocal();
		});
		head.addEventListener("contextmenu", (e) => {
			e.stopPropagation(); // 不透传到书稿小节兜底菜单
			this.showContextMenu(e, items());
		});
		if (!open) return;
		const list = block.createDiv({ cls: "aw-st-kids" }); // 缩进 + 左侧指示线，与卷文档下的文件行对齐
		for (const f of docs) {
			const el = list.createDiv({ cls: "aw-st-file" });
			this.addCaretPh(el);
			this.addIcon(el, "file-text");
			el.appendText(f.name);
			el.addEventListener("click", (e) => {
				e.stopPropagation(); // 点文件不触发所在引言行的开合
				void this.openFile(f.path);
			});
			el.addEventListener("contextmenu", (e) => {
				e.stopPropagation(); // 不透传到块菜单
				this.showContextMenu(e, [
					{ label: "新建引言内文档…", run: () => this.runStatusAction({ kind: "new-prologue-doc", story: d.storyName }) },
					{ sep: true },
					{ label: `删除 ${f.name}`, danger: true, run: () => this.runStatusAction({ kind: "delete-file", path: f.path }) },
				]);
			});
		}
	}

	private renderChapter(parent: HTMLElement, storyName: string, c: StatusChapterEntry, isActiveStory: boolean): void {
		const key = `c:${storyName}:${c.key}`; // v0.0.15：复合键含卷归属——不同书/卷的同号章节互不连动
		// 章节的文件列表默认折叠（expanded 记手动展开态）
		const open = this.expanded.has(key);
		const row = parent.createDiv({ cls: "aw-st-chap" + (c.active ? " is-active" : "") });
		row.createSpan({ text: open && c.files.length ? "▾" : "▸", cls: "aw-st-caret" }).addEventListener("click", (e) => {
			e.stopPropagation(); // 点箭头只展开/折叠文件列表，不激活章节
			this.toggleChapFiles(key, open, c.files.length > 0);
		});
		this.addIcon(row, "scroll-text");
		row.appendText(`第${String(c.num).padStart(2, "0")}章 ${c.title}`); // 本地号展示；激活态仅用灰底+选中Radio标识
		row.createSpan({ text: `${c.words.toLocaleString()}字`, cls: "aw-dim" });
		// RadioButton 放在行尾右对齐：选中它才激活该章（写回 current_chapter）；点它不触发行的树状开合
		const radio = row.createEl("input", { type: "radio", cls: "aw-st-radio" });
		radio.name = `aw-chap-${storyName}`; // 同名互斥：一本书内只有一个当前章
		radio.checked = c.active && isActiveStory;
		radio.addEventListener("click", (e) => e.stopPropagation());
		radio.addEventListener("change", () => {
			if (!isActiveStory || c.active) return;
			void this.doActivateChapter(storyName, c.key);
		});
		row.addEventListener("click", () => {
			// 树状结构：点行（含章节名）只展开/折叠本章文件列表，激活一律走行首 Radio
			this.toggleChapFiles(key, open, c.files.length > 0);
		});
		row.addEventListener("contextmenu", (e) => {
			e.stopPropagation(); // 不透传到所在章节块/面板空白处菜单；右键永不触发切换/激活
				this.showContextMenu(e, [
					...this.createItems(storyName, c.key, c.volumeId || undefined),
					{ label: "补全文档", run: () => this.runStatusAction({ kind: "complete-chapter-docs", story: storyName, key: c.key }) }, // 检查该章节目录缺失的标准模板文档并按模板创建，已存在不覆盖
					{ label: `在本章前插入章节…（成为第${String(c.num)}章）`, run: () => this.runStatusAction({ kind: "insert-chapter", story: storyName, key: c.key, pos: "before" }) }, // 本容器内≥本号的各章 +1、引用同步
					{ label: `在本章后插入章节…（成为第${String(c.num + 1)}章）`, run: () => this.runStatusAction({ kind: "insert-chapter", story: storyName, key: c.key, pos: "after" }) },
					{ sep: true },
					// v0.4.14+：AI 入口（编写本章／续写本章／润色本章／转成剧本）按设置项「写字台右键挂 AI 命令」条件挂载（关＝走命令面板 write-chapter / continue-writing / polish-text / chapter-to-screenplay）
					...(this.aiMenu ? [
						{ label: "编写本章…", run: () => this.runStatusAction({ kind: "llm-write", story: storyName, key: c.key }) }, // /write：先激活该书/章再走创作流程
						{ label: "续写本章…", run: () => this.runStatusAction({ kind: "llm-continue", story: storyName, key: c.key }) }, // /continue
						{ label: "润色本章…", run: () => this.runStatusAction({ kind: "llm-polish", story: storyName, key: c.key }) }, // /polish
						{ label: "转成剧本…", run: () => this.runStatusAction({ kind: "chapter-to-screenplay", story: storyName, key: c.key }) },
					] : []),
					{ label: "检测敏感词", run: () => this.runStatusAction({ kind: "sensitive-check", story: storyName, key: c.key }) }, // v0.4.6+：零 LLM 扫描该章正文（词表＝SKILLS/敏感词清单.md），命中落标色标记
					{ sep: true },
					{ label: "重命名本章…", run: () => this.runStatusAction({ kind: "rename-chapter", story: storyName, key: c.key }) }, // /chapter rename：改写章名，同步目录与文档引用
					{ label: `删除本章（第${String(c.num)}章）`, danger: true, run: () => this.runStatusAction({ kind: "delete-chapter", story: storyName, key: c.key }) }, // 删除只作用于被点中的这一章
				]);
		});
		if (open) {
			const kids = parent.createDiv({ cls: "aw-st-kids" }); // 展开后文件列表缩进并带左侧指示线
			const folder = `第${String(c.num).padStart(2, "0")}章-${c.title}`;
			for (const f of c.files) this.appendFileRow(kids, f, { story: storyName, key: c.key, folder, title: c.title });
		}
	}

	/** 可折叠文件列表开合（点行与点箭头共用；章节文件列表与案头资料文件夹文件列表同一机制）：expanded 记手动展开态，无文件者不可展开；重渲染走缓存不走读盘 */
	private toggleChapFiles(key: string, open: boolean, hasFiles: boolean): void {
		if (open) this.expanded.delete(key);
		else if (hasFiles) this.expanded.add(key); // 收起且无文件时点了也不变
		this.rerenderLocal();
	}

	/** 可折叠小节标题行：点击整行切换展开/折叠；onContext 提供时为标题行挂右键菜单（stopPropagation 不落到面板兜底菜单）；icon 提供时在 caret 后渲染前导图标；返回子项容器（已折叠时返回 null，调用方跳过构建） */
	private sectionHead(parent: HTMLElement, label: string, key: string, onContext?: (e: MouseEvent) => void, afterLabel?: (head: HTMLElement) => void, icon?: string): HTMLElement | null {
		const head = parent.createDiv({ cls: key === "stories" ? "aw-st-section-head aw-st-section" : "aw-st-vol aw-st-subsection" }); // 「书籍列表」为顶层分组（分隔线样式）；「案头资料」「书稿」小节标题直接复用卷名行同款类 .aw-st-vol（同一显示风格），仅留 .aw-st-subsection 作纵向间距
		head.createSpan({ text: this.collapsed.has(key) ? "▸" : "▾", cls: "aw-st-caret" });
		if (icon) this.addIcon(head, icon);
		head.appendText(label);
		if (afterLabel) afterLabel(head);
		head.addEventListener("click", () => {
			this.toggleCollapse(key);
			this.rerenderLocal(); // 分组折叠同为纯展示态：本地重渲染不读盘
		});
		if (onContext) {
			head.addEventListener("contextmenu", (e) => {
				e.stopPropagation();
				onContext(e);
			});
		}
		return this.collapsed.has(key) ? null : parent.createDiv();
	}

	private toggleCollapse(key: string): void {
		if (this.collapsed.has(key)) this.collapsed.delete(key);
		else this.collapsed.add(key);
	}

	private appendFileRow(parent: HTMLElement, f: StatusFileEntry, ctx?: { story: string; key: string | null; folder?: string; title?: string }): void {
		const el = parent.createDiv({ cls: "aw-st-file" });
		this.addCaretPh(el);
		this.addIcon(el, "file-text");
		el.appendText(f.name);
		const promptDoc = ctx == null ? true : (ctx.key == null
			? (ctx.folder != null ? false : PROMPT_DOCS_ROOT.has(f.name)) // 书根：资料文档名不前缀；文件夹内文件不参与写作提示词注入（loadWritingData 只按固定路径读顶层）
			: PROMPT_DOCS_CHAPTER.has(chapterLogicalBase(f.name, ctx.folder ?? "", ctx.title ?? "")));
		if (ctx && !promptDoc) { // 反向口径（v0.4.3+ 统一着色、不再以颜色区分）：书根（案头资料）/章节目录中不参与写作提示词的文件仅加悬停 title 说明，.aw-st-npdoc 保留作自定义 CSS 挂钩；章节文件按新格式逻辑基名比对
			el.addClass("aw-st-npdoc");
			el.setAttribute("title", "不参与写作提示词生成");
		}
		el.addEventListener("click", (e) => {
			e.stopPropagation(); // 点文件不触发所在章节行的激活
			void this.openFile(f.path);
		});
		if (ctx) {
			el.addEventListener("contextmenu", (e) => {
				e.stopPropagation(); // 不透传到所在分组/章节块的菜单
				this.showContextMenu(e, [
					{ label: "新建文章…", run: () => this.runStatusAction({ kind: "new-file", story: ctx.story, key: ctx.key, folder: ctx.folder }) }, // folder 仅文件夹内文件行有值：新建落该文件夹（书根/章节目录行为 undefined 走原口径）
					{ label: `删除 ${f.name}`, danger: true, run: () => this.runStatusAction({ kind: "delete-file", path: f.path }) },
				]);
			});
		}
	}

	private appendFolderRow(parent: HTMLElement, folder: StatusFolderEntry, storyName: string | null): void {
		const key = storyName ? `gf:${storyName}:${folder.path}` : `sf:${folder.path}`; // v0.2.23+：文件夹文件列表默认折叠（expanded 记手动展开态）；不同书/文件夹互不连动；v0.4.13+ 系统技能文件夹（storyName=null）按 SKILLS/ 路径记态
		const files = folder.files ?? [];
		const open = this.expanded.has(key);
		const el = parent.createDiv({ cls: "aw-st-folder" });
		el.createSpan({ text: open && files.length ? "▾" : "▸", cls: "aw-st-caret" }).addEventListener("click", (e) => {
			e.stopPropagation(); // 点箭头只展开/折叠文件列表
			this.toggleChapFiles(key, open, files.length > 0);
		});
		this.addIcon(el, open && files.length ? "folder-open" : "folder");
		el.appendText(folder.name);
		el.addEventListener("click", () => {
			this.toggleChapFiles(key, open, files.length > 0); // 点行同样开合（与箭头共用）；文件夹无激活语义，开合即全部点击动作
		});
		if (open) {
			const kids = parent.createDiv({ cls: "aw-st-kids" });
			for (const f of files) this.appendFileRow(kids, f, storyName ? { story: storyName, key: null, folder: folder.path } : undefined); // 书籍文件夹文件行走书根口径（key=null）+ folder 落点：右键「新建文章…」建在该文件夹内；系统技能文件行无 ctx＝无右键
		}
		if (!storyName) return; // v0.4.13+ 系统技能文件夹：不挂「新建文章/删除」等书籍级右键（防误删内置技能目录）
		el.addEventListener("contextmenu", (e) => {
			e.stopPropagation();
			this.showContextMenu(e, [
				// v0.4.3+：「案头资料/灵感」文件夹行专用入口——直接开该书灵感工具包（不必先切当前书）
				...(folder.name === INSPIRATION_FOLDER_NAME ? [{ label: "灵感工具包…", run: () => this.runStatusAction({ kind: "inspiration-kit", story: storyName }) }] : []),
				{ label: "新建文章…", run: () => this.runStatusAction({ kind: "new-file", story: storyName, key: null, folder: folder.path }) },
				{ label: `删除「${folder.name}」`, danger: true, run: () => this.runStatusAction({ kind: "delete-folder", path: folder.path }) },
			]);
		});
	}

	/** 执行右键菜单动作（main.ts handleStatusAction），完成后刷新视图；失败追加错误行 */
	private runStatusAction(a: StatusAction): void {
		void (async () => {
			try {
				await this.onAction(a);
				await this.refresh();
			} catch (e) {
				this.treeEl.createDiv({ text: `操作失败：${e instanceof Error ? e.message : String(e)}`, cls: "aw-st-error" }); // 错误提示放滚动区，不撑破固定头部布局
			}
		})();
	}

	/** 简易右键上下文菜单：fixed 定位跟随鼠标，点外部/Esc/关闭面板时收起；`{ sep: true }` 项渲染为横线分隔（用于隔开不同级别的菜单项） */
	private showContextMenu(e: MouseEvent, items: Array<{ label: string; danger?: boolean; run: () => void } | { sep: true }>): void {
		if (!items.length) return;
		this.closeMenu();
		e.preventDefault();
		const menu = activeDocument.body.createDiv({ cls: "aw-st-menu" });
		for (const it of items) {
			if ("sep" in it) {
				menu.createDiv({ cls: "aw-st-menu-sep" });
				continue;
			}
			const el = menu.createDiv({ cls: "aw-st-menu-item" + (it.danger ? " is-danger" : "") });
			el.setText(it.label);
			el.addEventListener("click", () => {
				this.closeMenu();
				it.run();
			});
		}
		menu.style.left = `${Math.max(8, Math.min(e.clientX, window.innerWidth - menu.offsetWidth - 8))}px`;
		menu.style.top = `${Math.max(8, Math.min(e.clientY, window.innerHeight - menu.offsetHeight - 8))}px`;
		this.menuEl = menu;
		this.menuDetach = attachOutsideClose(menu, () => this.closeMenu()); // pointerdown（捕获）＋activeDocument＝触屏也收得来（共用件，见 modals.ts）
		activeDocument.addEventListener("keydown", this.escKeyHandler, true);
	}

	private closeMenu(): void {
		if (!this.menuEl) return;
		this.menuEl.remove();
		this.menuEl = null;
		this.menuDetach?.();
		this.menuDetach = null;
		activeDocument.removeEventListener("keydown", this.escKeyHandler, true);
	}

	private async doSwitchStory(name: string): Promise<void> {
		try {
			await this.onSwitchStory(name);
			await this.refresh();
		} catch (e) {
			this.treeEl.createDiv({ text: `切换小说失败：${e instanceof Error ? e.message : String(e)}`, cls: "aw-st-error" }); // 错误提示放滚动区，不撑破固定头部布局
		}
	}

	private async doActivateChapter(storyName: string, key: string): Promise<void> {
		try {
			await this.onActivateChapter(storyName, key);
			await this.refresh();
		} catch (e) {
			this.treeEl.createDiv({ text: `激活章节失败：${e instanceof Error ? e.message : String(e)}`, cls: "aw-st-error" }); // 错误提示放滚动区，不撑破固定头部布局
		}
	}

	private async openFile(path: string): Promise<void> {
		const f = this.app.vault.getAbstractFileByPath(path);
		if (!(f instanceof TFile)) return;
		await this.app.workspace.getLeaf().openFile(f);
	}
}
