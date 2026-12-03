// v0.4.13+（cli-driver 分支）「命令行（面板内）」的**纯口径模块**（无 DOM／无 obsidian import＝node 可测）。
//
// 定位（用户口径＝贴合 Obsidian 插件哲学）：不引入任何外部进程／URI 通道——插件的一切照旧走命令面板哲学，
// 这里只是在 Obsidian 窗口内补一个「带参数的指令输入框」：新命令 `articlewriter:cli` 调起 modals.ts 的
// CliPaletteModal（SuggestModal＝命令面板同款界面：输入框＋实时候选），敲「审阅 12」「续写」「编写 3 要点」
// 这类指令回车执行。执行两条通道（代码重用，不另写业务）：
//   ① kind=tool → main.ts `chatExecTool(name, argsJson)`＝对话面板 21 工具的同一条代跑路径
//      （章定位/弹窗预答已封好；写作/生成命令产物进「生成过程」面板等你点保存＝人证闸门不变）；
//   ② kind=cmd → main.ts `awCommands` 注册表直调回调＝等价命令面板执行该命令（弹窗在界面完成）。
// v0.4.13+ 命令收口：插件 87 条命令默认只注册进 awCommands 表、不进 Ctrl+P（仅 PALETTE_IDS 核心 12 条进面板）；
//   命令行候选＝手写动作表＋`mergedCliActions` 从命令表派生的补全（动词＝命令名（）前短名、别名＝命令 id）＝全覆盖。
// 本模块只含：动作表＋候选排序＋参数解析＋命令→动作派生；界面与执行在 main.ts／modals.ts。

/** 一条可执行动作（表驱动＝新增动作只改这里；界面按 kind 分派两条现成通道） */
export interface CliAction {
	verb: string; // 主动词（用户键入的词）
	alias?: string[]; // 别名（英文助记等，命中即同动作）
	kind: "tool" | "cmd"; // tool＝chatExecTool 代跑；cmd＝main.ts awCommands 注册表直调回调（弹窗在界面完成）
	target: string; // tool＝对话工具名；cmd＝插件命令 id
	hint: string; // 候选列表里的用法提示
	needsChapter?: boolean; // 需要章节号参数；缺省由 main.ts 回落「当前章」
	wantsDoc?: boolean; // read_doc 的文档名参数
	wantsQuery?: boolean; // search_vault 的检索词参数
	wantsPath?: boolean; // read_file 的路径参数（尾部可跟「起-止」行区间）
	textOut?: boolean; // tool 返回文本值得直接展示（读类指令＝文本面板；写作/生成类产物在生成面板）
	covers?: string[]; // **本条 tool 动作代跑的插件命令 id**（＝派生层不再为这些命令生成候选＝去重的唯一依据）；
	//  同时这些 id 直接参与键入匹配（见 cliActionKeys）＝敲英文 id 也走本条参数化通道，比旧派生条目（弹窗、不吃参数）更强
	ai?: boolean; // v0.4.20+：本动作需要 LLM（＝受全局「启用AI」总开关管制）。关闭时 main.ts 按此字段把候选整条摘掉（键入也命不中）；
	//  确定性动作（如「展开大纲」＝vol-outline-to-chapters 的结构拆分）不标＝AI 关闭后仍可用
}

/** 候选的键入匹配词＝主动词＋别名＋covers 里的命令 id（去重后不丢英文入口） */
export function cliActionKeys(action: CliAction): string[] {
	return [action.verb, ...(action.alias ?? []), ...(action.covers ?? [])];
}

/** 动作表（顺序＝留空浏览时的展示顺序；动词互不前缀撞车，前缀歧义交给候选排序解决） */
export const CLI_ACTIONS: CliAction[] = [
	// —— v0.4.13+ Ctrl+P 核心 12 条的命令行一等入口（置顶＝留空浏览最先看到；短动词＋id 别名。
	//    其余 6 条本表已有：换书/建书/停止自动写作（cmd）＋编写/续写（tool 等价）＋cli（派生即可）——
	{ verb: "工作目录", alias: ["选择工作目录", "set-work-dir"], kind: "cmd", target: "set-work-dir", hint: "选择/切换工作目录（弹文件夹选择器）" },
	{ verb: "对话", alias: ["打开对话窗口", "llm-chat"], kind: "cmd", target: "llm-chat", hint: "打开 LLM 对话窗口（常驻面板，可停靠）", ai: true },
	{ verb: "写字台", alias: ["状态页", "status-page"], kind: "cmd", target: "status-page", hint: "打开写字台（当前书/章节/文件一览）" },
	{ verb: "人物关系", alias: ["人物关系面板", "relationship-panel"], kind: "cmd", target: "relationship-panel", hint: "打开人物关系面板（书/卷/章三层）" },
	{ verb: "时间线", alias: ["时间线面板", "timeline-panel"], kind: "cmd", target: "timeline-panel", hint: "打开时间线面板（事件流，可增删改）" },
	{ verb: "场景", alias: ["场景面板", "scene-panel"], kind: "cmd", target: "scene-panel", hint: "打开场景面板（卡片/画布视图）" },
	// —— LLM 写作命令（tool 通道；产物进「生成过程」面板，保存按钮人证不变。
	//    covers＝该 tool 代跑的命令 id＝派生层不再重复出候选，见 CliAction.covers 注释）——
	{ verb: "审阅", alias: ["review"], kind: "tool", target: "review_chapter", hint: "审阅 12 ［要点］；不写章号＝当前章", needsChapter: true, covers: ["review-chapter"], ai: true },
	{ verb: "续写", alias: ["continue"], kind: "tool", target: "continue_writing", hint: "续写 ［要点］；对当前章末尾续写", needsChapter: true, covers: ["continue-writing"], ai: true },
	{ verb: "重写", alias: ["rewrite"], kind: "tool", target: "rewrite_chapter", hint: "重写 12 ［要点］", needsChapter: true, covers: ["rewrite-chapter"], ai: true },
	{ verb: "编写", alias: ["write", "写章", "创作"], kind: "tool", target: "write_chapter", hint: "编写 3 ［创作要点］；按章大纲写整章", needsChapter: true, covers: ["write-chapter"], ai: true },
	{ verb: "润色", alias: ["polish"], kind: "tool", target: "polish_chapter", hint: "润色 12 ［要求］", needsChapter: true, covers: ["polish-text"], ai: true },
	{ verb: "去AI味", alias: ["deai", "去味"], kind: "tool", target: "deai_chapter", hint: "去AI味 12", needsChapter: true, covers: ["deai-clean"], ai: true },
	{ verb: "连续编写", alias: ["consecutive"], kind: "tool", target: "write_chapters_consecutive", hint: "连续编写；逐章生成并自动保存（弹窗问范围）", covers: ["write-chapters-consecutive"], ai: true },
	// —— 生成类命令（tool 通道）——
	{ verb: "生成世界观", alias: ["worldview"], kind: "tool", target: "generate_worldview", hint: "生成世界观", covers: ["worldview-generate"], ai: true },
	{ verb: "生成策划", alias: ["planning"], kind: "tool", target: "generate_planning_guide", hint: "生成策划指南", covers: ["planning-guide-worldview"], ai: true },
	{ verb: "生成大纲", kind: "tool", target: "generate_book_outline", hint: "生成全书大纲", covers: ["book-outline-generate"], ai: true },
	{ verb: "生成卷大纲", kind: "tool", target: "generate_vol_outline", hint: "生成当前卷大纲", covers: ["vol-outline-generate"], ai: true },
	{ verb: "展开大纲", alias: ["分章"], kind: "tool", target: "outline_to_chapters", hint: "卷大纲→逐章章大纲", covers: ["volume-outline-to-chapters"] },
	{ verb: "生成时间线", alias: ["timeline"], kind: "tool", target: "generate_timeline", hint: "生成时间线", covers: ["timeline-generate"], ai: true },
	// —— 读类指令（tool 通道；返回文本→文本面板）——
	{ verb: "读章", alias: ["read"], kind: "tool", target: "read_chapter", hint: "读章 12；正文全文", needsChapter: true, textOut: true },
	{ verb: "读文档", alias: ["doc"], kind: "tool", target: "read_doc", hint: "读文档 世界观｜大纲｜人物关系｜时间线｜策划指南｜故事状态", wantsDoc: true, textOut: true },
	{ verb: "读文件", alias: ["file", "read-file"], kind: "tool", target: "read_file", hint: "读文件 路径 [起-止行]（书根相对／库内全路径／文件名都认）", wantsPath: true, textOut: true },
	{ verb: "读章大纲", kind: "tool", target: "read_chapter_outline", hint: "读章大纲 12", needsChapter: true, textOut: true },
	{ verb: "读卷大纲", kind: "tool", target: "read_volume_outline", hint: "读卷大纲 ［卷名］", textOut: true },
	{ verb: "搜索", alias: ["search"], kind: "tool", target: "search_vault", hint: "搜索 关键词（vault 内检索）", wantsQuery: true, textOut: true },
	{ verb: "设当前章", kind: "tool", target: "set_current_chapter", hint: "设当前章 12", needsChapter: true },
	// —— 确定性命令（cmd 通道＝等价命令面板执行；弹窗/面板在 Obsidian 界面完成）——
	{ verb: "状态", alias: ["status"], kind: "cmd", target: "status", hint: "查看书籍状态/进度" },
	{ verb: "字数", kind: "cmd", target: "count-all", hint: "全书字数统计" },
	{ verb: "本章字数", kind: "cmd", target: "count-current", hint: "当前章字数" },
	{ verb: "保存本章", kind: "cmd", target: "save-current", hint: "保存当前编辑器内容" },
	{ verb: "下一章", alias: ["next"], kind: "cmd", target: "next-chapter", hint: "切到下一章" },
	{ verb: "上一章", alias: ["prev"], kind: "cmd", target: "prev-chapter", hint: "切到上一章" },
	{ verb: "章节列表", alias: ["list"], kind: "cmd", target: "list-chapters", hint: "章节列表（选择打开）" },
	{ verb: "新建章节", kind: "cmd", target: "new-chapter", hint: "新建章节（弹窗定标题）" },
	{ verb: "删除章节", kind: "cmd", target: "chapter-delete", hint: "删除章节（弹窗确认）" },
	{ verb: "重命名章节", kind: "cmd", target: "chapter-rename", hint: "重命名章节（弹窗）" },
	{ verb: "换书", alias: ["切换小说", "switch-story"], kind: "cmd", target: "switch-story", hint: "切换当前书" },
	{ verb: "建书", alias: ["新建小说", "new-story"], kind: "cmd", target: "new-story", hint: "新建书（弹窗）" },
	{ verb: "卷管理", kind: "cmd", target: "volume-manage", hint: "卷增删/模式/管理" },
	{ verb: "场景管理", kind: "cmd", target: "scene-manage", hint: "场景增删改" },
	{ verb: "人物管理", kind: "cmd", target: "character-manage", hint: "人物增删改/合并" },
	{ verb: "伏笔管理", kind: "cmd", target: "foreshadow-manage", hint: "伏笔增删改" },
	{ verb: "分析人物场景", alias: ["analyze"], kind: "cmd", target: "analyze-cast", hint: "逐章 LLM 分析人物/场景", ai: true },
	{ verb: "重新扫描", kind: "cmd", target: "rescan-story", hint: "重扫章节目录" },
	{ verb: "更新状态文档", kind: "cmd", target: "update-state-doc", hint: "刷新《故事状态.md》" },
	{ verb: "补全状态", kind: "cmd", target: "state-complete", hint: "补全缺失的状态资料" },
	{ verb: "错别字检查", kind: "cmd", target: "typo-check", hint: "当前章错别字检测", ai: true },
	{ verb: "敏感词检查", kind: "cmd", target: "sensitive-check", hint: "当前章敏感词检查" },
	{ verb: "设置风格", kind: "cmd", target: "set-style", hint: "设置本书编写风格" },
	{ verb: "设置字数区间", kind: "cmd", target: "set-word-range", hint: "设置章节字数区间" },
	{ verb: "灵感工具箱", kind: "cmd", target: "inspiration-kit", hint: "灵感套件面板" },
	{ verb: "自动写作", kind: "cmd", target: "auto-book-run", hint: "启动自动写作流水线", ai: true },
	{ verb: "停止自动写作", kind: "cmd", target: "auto-book-stop", hint: "停止自动写作" },
	{ verb: "转剧本", kind: "cmd", target: "article-to-screenplay", hint: "当前章转剧本格式", ai: true },
	{ verb: "打开章节大纲", kind: "cmd", target: "open-chapter-outline", hint: "打开《章节大纲》" },
	{ verb: "补全章节引用", kind: "cmd", target: "fix-chapter-refs", hint: "修复章节引用", ai: true },
];

/** read_doc 支持的文档名（与 chat_tools 的 doc_name enum 同集合；按长度降序＝先匹配「人物关系」再「大纲」式包含） */
export const CLI_DOC_NAMES = ["人物关系", "策划指南", "故事状态", "世界观", "时间线", "大纲"];

/** 插件注册命令的极简描述（main.ts `awCommands` 表喂入＝v0.4.13+ 命令收口后命令行的全覆盖来源） */
export interface CliCommandDef {
	id: string; // 命令 id（不含插件前缀）
	name: string; // 命令全名（中文，可带（括号补充说明））
	ai?: boolean; // v0.4.20+：该命令需要 LLM＝事实源在 main.ts `awCommands` 注册表（awCmd 第 4 参 opts.ai），派生候选据此带上同一标记
}

/** 把一条注册命令派生成候选动作：动词＝命令名首段（去（）补充）、别名＝命令 id（英文可键入）、kind=cmd。
 *  hint＝命令全名（候选列表里直接读完整语义）；ai 标记透传（＝「启用AI」关闭时同样不出候选） */
export function cliActionFromCommand(cmd: CliCommandDef): CliAction {
	const paren = cmd.name.indexOf("（");
	const short = (paren > 0 ? cmd.name.slice(0, paren) : cmd.name).trim();
	return { verb: short, alias: [cmd.id], kind: "cmd", target: cmd.id, hint: cmd.name, ...(cmd.ai === true ? { ai: true } : {}) };
}

/** v0.4.20+「启用AI」硬开关：关闭时把 AI 类候选整条摘掉（候选列表与键入解析都基于这份表＝键入英文 id 也命不中）。
 *  ⚠️ 必须在 `mergedCliActions` **之后**调用：去重依据 `covers` 要用完整动作表算，先过滤会让被代跑的命令又冒出派生候选 */
export function cliFilterAiActions(actions: CliAction[], aiEnabled: boolean): CliAction[] {
	return aiEnabled ? actions : actions.filter((a) => a.ai !== true);
}

/** 合并候选＝手写表在前（浏览顺序稳定）＋派生命令补全未覆盖的命令。
 *  去重两条依据：①`target` 相同（手写 cmd 条目已指向该命令 id）；②该命令 id 出现在某条 tool 条目的 `covers` 里
 *  （＝tool 通道已代跑该命令，再派生一条＝用户看到的「重写 / 重写本章」式重复，v0.4.15+ 收口） */
export function mergedCliActions(actions: CliAction[], cmds: CliCommandDef[]): CliAction[] {
	const covered = new Set<string>();
	for (const a of actions) {
		covered.add(a.target);
		for (const id of a.covers ?? []) covered.add(id); // flatMap 属 ES2019 黑名单（lint no-restricted-properties）＝显式两层循环
	}
	return actions.concat(cmds.filter((c) => !covered.has(c.id)).map(cliActionFromCommand));
}

// ---------- v0.4.13+ 「命令行默认热键」设置的解析/序列化（纯口径＝main.ts 设置页消费；结构对齐 obsidian Hotkey＝可直接喂 addCommand/addDefaultHotkeys） ----------

export interface CliHotkey {
	modifiers: ("Mod" | "Ctrl" | "Meta" | "Shift" | "Alt")[]; // 与 obsidian.d.ts `type Modifier` 同集合
	key: string; // 主键（字母大写/数字/功能键名，如 "A"、"F5"、"Space"、"PageUp"）
}

const HOTKEY_MODS = new Map<string, CliHotkey["modifiers"][number]>([
	["mod", "Mod"], ["cmd", "Meta"], ["meta", "Meta"], ["command", "Meta"], ["win", "Meta"], ["super", "Meta"],
	["ctrl", "Ctrl"], ["control", "Ctrl"], ["alt", "Alt"], ["option", "Alt"], ["shift", "Shift"],
]);

// 特殊键名归一化（用户可写 Esc/Escape、空格写 Space 或下划线）
const HOTKEY_KEYS = new Map<string, string>([
	["escape", "Escape"], ["esc", "Escape"], ["enter", "Enter"], ["return", "Enter"], ["tab", "Tab"],
	["space", "Space"], ["_", "Space"], ["backspace", "Backspace"], ["delete", "Delete"], ["del", "Delete"],
	["up", "ArrowUp"], ["down", "ArrowDown"], ["left", "ArrowLeft"], ["right", "ArrowRight"], ["pageup", "PageUp"], ["pagedown", "PageDown"], ["home", "Home"], ["end", "End"],
]);

/** 解析「Ctrl+Shift+A」「mod+p」「Cmd+Alt+F5」这类热键串（大小写不敏感、顺序随意）→ CliHotkey。
 *  ⚠️ 必须至少一个修饰键——核心默认热键表按「修饰键,主键」匹配，裸键（如 "A"）会在输入框吞掉所有字母，一律拒。
 *  主键＝最后一个非修饰 token：单字符字母自动大写；非法修饰键/无主键/多主键＝null（调用方拒绝保存） */
export function parseHotkeyString(s: string): CliHotkey | null {
	const tokens = (s ?? "").split(/[+\-\s]+/).filter(Boolean);
	if (tokens.length < 2) return null;
	const mods: CliHotkey["modifiers"] = [];
	let key = "";
	for (const t of tokens) {
		const mod = HOTKEY_MODS.get(t.toLowerCase());
		if (mod) {
			if (!mods.includes(mod)) mods.push(mod);
			continue;
		}
		if (key) return null; // 两个非修饰段＝写法错误
		key = HOTKEY_KEYS.get(t.toLowerCase()) ?? (t.length === 1 ? t.toUpperCase() : t);
	}
	if (!key || mods.length === 0) return null;
	return { modifiers: mods, key };
}

/** 反序列化给用户看/存设置项：核心展示习惯修饰键在前（Ctrl+Shift+A） */
export function hotkeyToString(hk: CliHotkey): string {
	return [...hk.modifiers, hk.key].join("+");
}

/** 命中结果：action＋动词之后的剩余参数文本 */
export interface CliMatch {
	action: CliAction;
	rest: string;
}

const norm = (s: string): string => (s ?? "").trim().toLowerCase();

/** 动词命中文本长度（动词/别名/covers 里的命令 id 是输入前缀＝「审阅 12」；输入是它们的前缀＝打了一半「审阅」）。0=不命中 */
function verbHitLen(action: CliAction, q: string): number {
	if (!q) return 0;
	const words = cliActionKeys(action);
	let best = 0;
	for (const w of words) {
		const wl = norm(w);
		if (q.startsWith(wl) && wl.length > best) best = wl.length; // 「审阅 12」→动词是前缀
		else if (wl.startsWith(q) && q.length > best) best = q.length; // 「审阅」→输入是动词前缀
	}
	return best;
}

/** 候选列表（输入框实时调用）：留空＝全表按声明顺序；有输入＝动词命中的排前、动词长的排前、其余按 hint 包含兜底 */
export function cliSuggestions(query: string, actions: CliAction[] = CLI_ACTIONS): CliAction[] {
	const q = norm(query);
	if (!q) return actions.slice();
	const hits = actions
		.map((a) => ({ a, len: verbHitLen(a, q) }))
		.filter((x) => x.len > 0);
	if (hits.length > 0) {
		return hits
			.sort((x, y) => y.len - x.len)
			.map((x) => x.a);
	}
	return actions.filter((a) => norm(a.hint).includes(q) || cliActionKeys(a).some((w) => norm(w).includes(q)));
}

/** 执行前解析：动词前缀命中→取剩余参数文本（「审阅 12 逻辑顺一点」→rest="12 逻辑顺一点"）。歧义前缀取最长动词 */
export function parseCliInput(input: string, actions: CliAction[] = CLI_ACTIONS): CliMatch | null {
	const q = norm(input);
	if (!q) return null;
	const raw = (input ?? "").trim();
	let best: { action: CliAction; rest: string; verbLen: number } | null = null;
	for (const a of actions) {
		for (const w of cliActionKeys(a)) {
			const wl = norm(w);
			if (wl && q.startsWith(wl) && (!best || wl.length > best.verbLen)) {
				best = { action: a, rest: raw.slice(wl.length).trim(), verbLen: wl.length };
			}
		}
	}
	return best ? { action: best.action, rest: best.rest } : null;
}

/** tool 通道跑完后是否还要开「文本面板」（main.ts runCliInvocation 消费）：
 *  ①读类指令（`textOut`）＝返回文本本身就是产物，照开；
 *  ②写作/生成类＝产物已经在「生成过程」面板里（还有保存确认闸门），只有当返回文本是失败/软失败说明时才开——
 *    成功回灌再弹一份全文＝重复展示、盖住生成面板（v0.4.15+ 修：`textOut` 字段此前声明了但没人消费）。
 *  ⚠️ 成功口径与 main.ts `runChatWritingTool`/`runChatGenerationTool` 的回灌措辞耦合（成功文本含「结果已在」或「已执行完毕」，
 *  失败/软失败文本不含）＝改那两处措辞须同步改 `CLI_TOOL_OK_MARKS`，`src/cli_palette.test.ts` 钉住两侧样例。 */
export const CLI_TOOL_OK_MARKS = ["结果已在", "已执行完毕"];

export function cliShouldShowToolOutput(action: CliAction, out: string): boolean {
	const t = (out ?? "").trim();
	if (!t) return false;
	if (action.textOut === true) return true;
	return !CLI_TOOL_OK_MARKS.some((m) => t.includes(m));
}

/** 把剩余参数文本组装成 chatExecTool 的 args（键名＝对话面板同一套宽松键）：
 *  章节号取首个数字段；读文档取已知文档名；检索词/要点＝剩余文本（去掉已消费的章节号）。 */
export function buildToolArgs(action: CliAction, rest: string): Record<string, unknown> {
	const args: Record<string, unknown> = {};
	const text = (rest ?? "").trim();
	if (action.needsChapter) {
		const m = text.match(/\d+/);
		if (m) {
			const idx = m.index ?? 0; // RegExpMatchArray.index 类型上是可选的（strict 下需兜底）
			args.chapter_num = Number(m[0]);
			const cut = (text.slice(0, idx) + " " + text.slice(idx + m[0].length)).trim();
			if (cut) args.instruction = cut;
		} else if (text) {
			args.instruction = text; // 无章号＝由 main.ts 回落当前章，但文本仍按「要点」传进去
		}
		return args;
	}
	if (action.wantsDoc) {
		for (const d of CLI_DOC_NAMES) {
			if (text.includes(d)) {
				args.doc_name = d;
				return args;
			}
		}
		return args; // 未指名＝工具自己回错误文本提示可选清单
	}
	if (action.wantsPath) {
		// 尾部可跟行区间「起-止」或单行「N」（前面是空白或冒号）：从尾部拆走，剩下的整段＝路径（路径本身可含空格）
		const range = text.match(/(?:^|\s|:)(\d{1,4})\s*-\s*(\d{1,4})\s*$/);
		const one = range ? null : text.match(/(?:^|\s|:)(\d{1,4})\s*$/);
		const cut = range ?? one;
		const path = (cut ? text.slice(0, cut.index ?? 0) : text).trim(); // RegExpMatchArray.index 类型上是可选的（strict 下需兜底）
		if (path) args.path = path;
		if (range) {
			args.start_line = Number(range[1]);
			args.end_line = Number(range[2]);
		} else if (one) {
			args.start_line = Number(one[1]);
		}
		return args;
	}
	if (action.wantsQuery) {
		args.query = text;
		return args;
	}
	if (text) args.instruction = text;
	return args;
}
