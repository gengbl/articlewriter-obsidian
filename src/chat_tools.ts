/**
 * LLM 对话面板工具调用（v0.4.6+）：纯模块——OpenAI function calling 的工具清单与参数解析。
 * 定义在此、执行在 main.ts chatExecTool（书级读盘＋写作命令复用），面板只负责把 tool_calls 转交给注入的执行器并续轮。
 * 写类工具（审阅/续写/重写）走各命令同款流程：结果先在「生成过程」面板预览、用户点「保存/不保存」才落盘——工具只把产出回灌给模型做后续推理。
 */

export interface ChatToolDef {
	name: string;
	description: string;
	parameters: Record<string, unknown>; // JSON Schema（OpenAI function 格式）
}

const numParam = { type: "number", description: "章节号（阿拉伯数字，如 3）" };
const instrParam = { type: "string", description: "补充要求/要点（可留空）" };

export const CHAT_TOOLS: ChatToolDef[] = [
	{
		name: "read_chapter",
		description:
			"读取小说某章正文全文。chapter_num 为章节号；同书多卷时默认取当前卷/最先出现的同号章。长章按行分段：结果头部带文件路径与行号（「第X–Y行 / 共 N 行」），尾部说明「下一段从第 M 行起」——要继续读就带 start_line=M 再调一次（或改用 read_file(path=…)）。",
		parameters: {
			type: "object",
			properties: { chapter_num: numParam, start_line: { type: "number", description: "起始行（从 1 起，可省＝从头读）" }, end_line: { type: "number", description: "结束行（可省＝读到单次上限为止）" } },
			required: ["chapter_num"],
		},
	},
	{
		name: "read_doc",
		description: "读取书级内置文档：doc_name 取 世界观 / 大纲（全书大纲）/ 人物关系 / 时间线 / 策划指南 / 故事状态（进度摘要）。",
		parameters: {
			type: "object",
			properties: { doc_name: { type: "string", enum: ["世界观", "大纲", "人物关系", "时间线", "策划指南", "故事状态"] } },
			required: ["doc_name"],
		},
	},
	{
		name: "read_file",
		description:
			"按路径读取库内任意 Markdown/文本文件全文（内置文档、案头资料、AI提示词/、SKILLS/ 等都可读）。path 三种写法皆可：书根相对（AI提示词/创作章节-write.md）、库内全路径、纯文件名（自动在小说目录内匹配）。长文件自动分段：start_line/end_line 指定行区间；不给就从第 1 行读到单次上限，结果会说明「共 N 行、已读到第 M 行」，要后续内容就带 start_line=M+1 再调一次。",
		parameters: {
			type: "object",
			properties: {
				path: { type: "string", description: "文件路径（书根相对／库内全路径／文件名皆可，.md 可省）" },
				start_line: { type: "number", description: "起始行（从 1 起，可省＝从头读）" },
				end_line: { type: "number", description: "结束行（可省＝读到单次上限为止）" },
			},
			required: ["path"],
		},
	},
	{
		name: "list_chapters",
		description: "列出当前小说全部章节（章节号、标题、字数、所属卷）。",
		parameters: { type: "object", properties: {} },
	},
	{
		name: "list_files",
		description:
			"列出书目录下某个目录里的文件与子目录（v0.4.24+）：path 省＝书根；给书根相对路径（如「案头资料」「书稿」）或库内全路径。返回按目录在前、文件在后排序的清单（文件带相对书根的路径与字数），最多 150 条、超出如实说明——找文件不再靠 search_vault 碰运气。",
		parameters: {
			type: "object",
			properties: { path: { type: "string", description: "目录路径（省＝书根；书根相对／库内全路径都认）" } },
		},
	},
	{
		name: "search_vault",
		description: "在当前小说目录内按关键词搜索（返回命中文件与上下文行，用于找设定/人物出现处）。keyword 为要搜的词或短语。",
		parameters: {
			type: "object",
			properties: { keyword: { type: "string", description: "搜索关键词/短语" }, limit: { type: "number", description: "最多返回条数（默认 20，上限 50）" } },
			required: ["keyword"],
		},
	},
	{
		name: "review_chapter",
		description: "调用「审阅本章」写作命令：全局视角审阅某章逻辑/连贯性并出报告（结果展示在生成过程面板）。chapter_num 指定章。",
		parameters: { type: "object", properties: { chapter_num: numParam, instruction: instrParam }, required: ["chapter_num"] },
	},
	{
		name: "continue_writing",
		description: "调用「续写当前章」写作命令：在该章正文末尾按大纲继续生成（结果进生成过程面板，用户确认保存）。chapter_num 指定章（会先设为当前章）。",
		parameters: { type: "object", properties: { chapter_num: numParam, instruction: instrParam }, required: ["chapter_num"] },
	},
	{
		name: "rewrite_chapter",
		description: "调用「重写本章」写作命令：基于大纲与旧文整体重构该章（结果进生成过程面板，用户确认保存）。chapter_num 指定章（会先设为当前章）。",
		parameters: { type: "object", properties: { chapter_num: numParam, instruction: instrParam }, required: ["chapter_num"] },
	},
	{
		name: "write_chapter",
		description: "调用「创作章节 (/write)」命令：按该章《章节大纲》写整章正文（结果进生成过程面板，用户确认保存）。chapter_num 指定章（会先设为当前章；全新章节可能弹标题输入框）。",
		parameters: { type: "object", properties: { chapter_num: numParam, instruction: instrParam }, required: ["chapter_num"] },
	},
	{
		name: "polish_chapter",
		description: "调用「润色」命令：对某章全文按风格要求润色重写（结果进生成过程面板，用户确认保存）。chapter_num 指定章（会先设为当前章）。",
		parameters: { type: "object", properties: { chapter_num: numParam, style: { type: "string", description: "润色风格要求，如「更简洁有力、更有画面感」（可留空）" } }, required: ["chapter_num"] },
	},
	{
		name: "deai_chapter",
		description: "调用「去 AI 味」命令：检测并清洗某章正文里的 AI 常用词（结果进生成过程面板，用户确认保存）。chapter_num 指定章。",
		parameters: { type: "object", properties: { chapter_num: numParam }, required: ["chapter_num"] },
	},
	{
		name: "read_chapter_outline",
		description: "读取某章的《章节大纲》全文（写作要点/情节点），用于判断该章要写什么或已写了什么要点。",
		parameters: { type: "object", properties: { chapter_num: numParam }, required: ["chapter_num"] },
	},
	{
		name: "read_volume_outline",
		description: "读取某卷的《卷大纲》全文。volume_name 为卷名（留空＝当前卷；平铺结构无卷大纲）。",
		parameters: { type: "object", properties: { volume_name: { type: "string", description: "卷名（可留空取当前卷）" } } },
	},
	{
		name: "set_current_chapter",
		description: "把某章设为「当前章」（影响后续续写/润色/编写与面板上下文）。用户明确要切章时使用。",
		parameters: { type: "object", properties: { chapter_num: numParam }, required: ["chapter_num"] },
	},
	{
		name: "save_content_to_file",
		description: "把给出的 content 保存为 vault 内 Markdown 文件：会弹「保存到文件」确认框由用户定路径/覆盖，未经用户确认不会落盘。suggested_path 为建议路径（相对 vault，可留空默认当前书目录）。",
		parameters: {
			type: "object",
			properties: {
				content: { type: "string", description: "要保存的完整文件内容（Markdown）" },
				suggested_path: { type: "string", description: "建议保存路径（vault 相对路径，无扩展名自动补 .md），可留空" },
			},
			required: ["content"],
		},
	},
	{
		name: "edit_file",
		description:
			"在文档内做最小范围的字面替换（补一句设定、改一段、修错字首选；别整篇重写）。path 三种写法同 read_file。edits＝[{find,replace}…]：find 必须是 read_file 读到的原文逐字片段，且在全文**唯一命中**（0 处命中或多处命中都会被拒绝并回候选行号，然后你补更多上下文重试）。最多 20 处、合计 ≤4000 字。改动先弹确认框给用户看 ± 预览，用户点「应用改动」才落盘（取消＝一字不动），落盘前自动备份。",
		parameters: {
			type: "object",
			properties: {
				path: { type: "string", description: "文件路径（书根相对／库内全路径／文件名皆可）" },
				edits: {
					type: "array",
					description: "改动列表（每处 {find, replace}；find 全文唯一）",
					items: {
						type: "object",
						properties: {
							find: { type: "string", description: "原文逐字片段（取自 read_file 正文、全文唯一）" },
							replace: { type: "string", description: "替换后的文字" },
						},
						required: ["find", "replace"],
					},
				},
			},
			required: ["path", "edits"],
		},
	},
	{
		name: "update_section",
		description:
			"改 Markdown 里某级小节，锚点＝小节标题（不必逐字复述原文）。level＝2（默认，认 ## 小节）／3（认 ### 子小节）。mode＝replace 整节正文换成 body（body 留空＝清空该节正文、保留标题行）／append 在节末追加 body／merge_bullets 只把 body 里以「- 」开头的条目并进该节（既有正文一字不动、已有条目不重复加）／delete 整节删除（标题行＋正文一并移除，不需要 body）。找不到小节会回现有小节清单。同样弹确认框。",
		parameters: {
			type: "object",
			properties: {
				path: { type: "string", description: "文件路径（同 read_file 三写法）" },
				heading: { type: "string", description: "小节标题（不含 #）" },
				level: { type: "number", description: "标题层级：2＝## 小节（默认）／3＝### 子小节" },
				mode: { type: "string", enum: ["append", "replace", "merge_bullets", "delete"], description: "可省＝append" },
				body: { type: "string", description: "新内容（merge_bullets 时每行以「- 」开头；replace 留空＝清空该节；delete 不需要）" },
			},
			required: ["path", "heading"],
		},
	},
	{
		name: "append_doc",
		description: "只在文档末尾追加内容、绝不改动既有文字（最安全的一档）：给文档补一节备注/攒设定素材。path 三种写法同 read_file。同样弹确认框。",
		parameters: {
			type: "object",
			properties: {
				path: { type: "string", description: "文件路径（同 read_file 三写法；不存在则新建）" },
				text: { type: "string", description: "要追加的 Markdown 文本" },
			},
			required: ["path", "text"],
		},
	},
	{
		name: "delete_file",
		description:
			"删除书内的一个文档文件（v0.4.24+）。**不是硬删除**：文件先整体移动到 书根/_backup/对话删除_<时间戳>/ 再从原位置移除，随时可用 undo_last_doc_edit 撤销恢复。删除前弹确认框由用户把关；只支持书根内的文件，《故事状态.md》/《使用说明.md》/资源与备份目录等黑名单文件一律拒删。",
		parameters: {
			type: "object",
			properties: { path: { type: "string", description: "要删除的文件路径（同 read_file 三写法；必须在当前小说书根内）" } },
			required: ["path"],
		},
	},
	{
		name: "upsert_character",
		description: "写入/更新《人物.md》里的一条人物条目。scope＝book（书级《人物.md》）／volume（配 volume_name）／chapter（配 chapter_num）；name 已存在＝更新该条目（只改你给出的字段，没给的保留原样），不存在＝新增一条。同样弹确认框。",
		parameters: {
			type: "object",
			properties: {
				name: { type: "string", description: "人物名（＝条目标题）" },
				scope: { type: "string", enum: ["book", "volume", "chapter"], description: "写哪一级《人物.md》，可省＝book" },
				volume_name: { type: "string", description: "scope=volume 时的卷名" },
				chapter_num: { type: "number", description: "scope=chapter 时的章号" },
				identity: { type: "string", description: "身份" },
				age: { type: "string", description: "年龄" },
				gender: { type: "string", description: "性别" },
				personality: { type: "string", description: "性格" },
				appearance: { type: "string", description: "外貌" },
				background: { type: "string", description: "背景" },
				abilities: { type: "array", items: { type: "string" }, description: "能力/金手指条目" },
				notes: { type: "string", description: "备注" },
			},
			required: ["name"],
		},
	},
	{
		name: "upsert_scene",
		description: "写入/更新《场景.md》里的一条场景（scope 同 upsert_character）。scene_id＝场景标识（标题行）；已存在＝只改给出的字段，不存在＝新增场景块。同样弹确认框。",
		parameters: {
			type: "object",
			properties: {
				scene_id: { type: "string", description: "场景标识（## 标题行的名字，唯一）" },
				scope: { type: "string", enum: ["book", "volume", "chapter"], description: "可省＝book" },
				volume_name: { type: "string", description: "scope=volume 时的卷名" },
				chapter_num: { type: "number", description: "scope=chapter 时的章号" },
				title: { type: "string", description: "显示名" },
				description: { type: "string", description: "场景描述（可多行）" },
				characters: { type: "array", items: { type: "string" }, description: "出场角色" },
				notes: { type: "string", description: "备注" },
				content: { type: "string", description: "正文（```text 围栏）" },
			},
			required: ["scene_id"],
		},
	},
	{
		name: "upsert_timeline_entry",
		description: "往《时间线.md》新增或更新一条事件（scope 同 upsert_character）。time＝年份数字（可负/小数），month/day 可选，title＝事件名；同一小节里同时间点同名的条目会被更新，否则新增。同样弹确认框。",
		parameters: {
			type: "object",
			properties: {
				time: { type: "number", description: "时间点（年份数字）" },
				month: { type: "number", description: "月份 1-12（可省）" },
				day: { type: "number", description: "日期 1-31（可省）" },
				title: { type: "string", description: "事件名" },
				level: { type: "number", description: "层级 1–6（默认 2）" },
				chars: { type: "array", items: { type: "string" }, description: "涉及人物" },
				desc: { type: "string", description: "详情" },
				impact: { type: "string", description: "影响/后果" },
				scope: { type: "string", enum: ["book", "volume", "chapter"], description: "可省＝book" },
				volume_name: { type: "string", description: "scope=volume 时的卷名" },
				chapter_num: { type: "number", description: "scope=chapter 时的章号" },
			},
			required: ["time", "title"],
		},
	},
	{
		name: "set_relationship",
		description: "写入/更新《人物关系.md》里 A↔B 的关系块（scope 同 upsert_character）：已存在＝更新类型/状态/描述，不存在＝新增。同样弹确认框。",
		parameters: {
			type: "object",
			properties: {
				a: { type: "string", description: "角色1" },
				b: { type: "string", description: "角色2" },
				type: { type: "string", description: "关系类型（如 师徒/队友）" },
				status: { type: "string", description: "关系状态（如 进行中/已结束）" },
				desc: { type: "string", description: "关系描述" },
				scope: { type: "string", enum: ["book", "volume", "chapter"], description: "可省＝book" },
				volume_name: { type: "string", description: "scope=volume 时的卷名" },
				chapter_num: { type: "number", description: "scope=chapter 时的章号" },
			},
			required: ["a", "b"],
		},
	},
	{
		name: "undo_last_doc_edit",
		description:
			"撤销最近一次改动：书根 _backup/ 下按时间戳取最近一笔——是「对话改稿_／文件补丁_」就把它备份的改前原文恢复回原文件，是「对话删除_」就把被删的文件移回原位置。恢复前会先把当前状态备份到 _backup/对话撤销_<时间戳>/，并弹确认框看预览，用户确认才落盘；用过的备份目录随后标记为「已撤销」（同一笔不会重复撤）。要恢复更早的某一笔用 list_backups＋restore_backup。无参数。",
		parameters: { type: "object", properties: {} },
	},
	{
		name: "list_backups",
		description:
			"列出当前小说 书根/_backup/ 下的全部备份目录（v0.4.24+）：每行＝目录名 · 类型（对话改稿／对话删除／文件补丁／对话撤销／已撤销／其他）· 文件数 · 内含文件（前 8 个）。配合 restore_backup(backup_id) 恢复指定的某一笔（不依赖「最近一笔」）。无参数。",
		parameters: { type: "object", properties: {} },
	},
	{
		name: "restore_backup",
		description:
			"恢复 _backup/ 下指定的某一笔备份（v0.4.24+）：backup_id＝目录名（如「对话删除_20261209_153000」，可只给唯一能匹配的后缀）。对话改稿/文件补丁/对话撤销＝把备份内容写回原文件（目标必须现存）；对话删除＝把被删文件移回原位置（原位已有同名文件＝拒绝覆盖）。恢复前弹确认框、当前状态先另备份，用户确认才落盘；恢复后该备份目录改名「已撤销_…」。",
		parameters: {
			type: "object",
			properties: { backup_id: { type: "string", description: "备份目录名（list_backups 里第一列；支持唯一后缀匹配）" } },
			required: ["backup_id"],
		},
	},
	{
		name: "move_file",
		description:
			"给书内文件改名或移动（v0.4.24+）：dest＝新文件名（同目录改名）或书根内新相对路径（如「案头资料/新名.md」＝移动＋改名）。**《书稿/》下的章节文件一律拒动**（文件名与《故事状态.md》映射耦合，改名/移动请走章节命令）；目标已存在＝拒绝覆盖；只支持书根内文件。弹确认框，用户确认才执行。",
		parameters: {
			type: "object",
			properties: {
				path: { type: "string", description: "原文件路径（同 read_file 三写法）" },
				dest: { type: "string", description: "新文件名或书根内新相对路径（键名也认 new_path/to/new_name）" },
			},
			required: ["path", "dest"],
		},
	},
	{
		name: "generate_worldview",
		description: "调用「生成世界观」命令：以一句话设定为种子 AI 生成书级《世界观.md》（结果进生成过程面板，用户确认保存）。premise 给一句话设定（主角是谁/为何行动/阻碍来自什么）；留空则弹输入框由用户提供。",
		parameters: { type: "object", properties: { premise: { type: "string", description: "一句话设定（生成种子）" } } },
	},
	{
		name: "generate_planning_guide",
		description: "调用「生成策划指南」命令：依据世界观/设定 AI 生成书级《策划指南.md》（流式生成，结果进生成过程面板，用户确认保存；所需输入会弹窗向用户询问）。",
		parameters: { type: "object", properties: {} },
	},
	{
		name: "generate_timeline",
		description: "调用「生成时间线」命令：以书籍信息与世界观为上下文 AI 生成书级《时间线.md》（已有有效条目会先弹确认再覆盖；生成参数弹窗由用户回答）。",
		parameters: { type: "object", properties: {} },
	},
	{
		name: "generate_book_outline",
		description: "调用「生成书籍大纲」命令：依据全局设定与已有章节 AI 生成书级《大纲.md》（生成模式与目标章数等弹窗由用户回答；结果进生成过程面板，用户确认保存）。",
		parameters: { type: "object", properties: {} },
	},
	{
		name: "generate_vol_outline",
		description: "调用「自动生成卷大纲」命令：依据全局设定 AI 生成目标卷的 N 章《卷大纲.md》（目标卷/模式/章数弹窗由用户回答；无卷时会按书级大纲自动建卷逐卷生成）。",
		parameters: { type: "object", properties: {} },
	},
	{
		name: "outline_to_chapters",
		description: "调用「从卷大纲生成章节」命令：按卷大纲里的「第N章」标记拆章、自动创建缺失章节并写入各章《章节大纲》；若上次中断会弹「继续/清理重生成」由用户选择。volume_name 指定卷名（留空＝按命令默认：当前卷/书级大纲）。",
		parameters: { type: "object", properties: { volume_name: { type: "string", description: "卷名（可留空）" } } },
	},
	{
		name: "write_chapters_consecutive",
		description: "调用「连续编写」命令：按阅读顺序逐章自动写作「已有章节大纲但正文为空」的章节（每章自动保存、免逐个确认，整轮结束后统一去 AI 味；已有正文的章自动跳过）。用户说「连续编写/继续写下去/把后面的章写完」时使用。volume_name 指定卷名（留空＝全书范围）。",
		parameters: { type: "object", properties: { volume_name: { type: "string", description: "卷名（可留空＝全书）" } } },
	},
];

/** 走「命令代跑」路径的写作类工具（main.ts runChatWritingTool：chatToolCtx 接缝＋生成面板确认） */
export const CHAT_WRITING_TOOLS = ["review_chapter", "continue_writing", "rewrite_chapter", "write_chapter", "polish_chapter", "deai_chapter"];

/** 书级生成类命令工具（main.ts runChatGenerationTool：弹窗交互默认留给用户，仅 worldview 可预答一句话设定） */
export const CHAT_GENERATION_TOOLS = ["generate_worldview", "generate_planning_guide", "generate_timeline", "generate_book_outline", "generate_vol_outline", "outline_to_chapters", "write_chapters_consecutive"];

/** 改文档类工具名单（v0.4.24+）：通用三件套＋delete_file＋move_file＋结构化四壳＋撤销/备份恢复。**闲聊闸门按它拦「用户只是打招呼就调工具改文档」**——
 *  与写作/生成名单同口径（确认框只是最后一道兜底，闸门在发起前就拦下） */
export const CHAT_DOC_EDIT_TOOLS = ["edit_file", "update_section", "append_doc", "delete_file", "move_file", "upsert_character", "upsert_scene", "upsert_timeline_entry", "set_relationship", "undo_last_doc_edit", "restore_backup"];

/** 发给端点的 tools 参数形状（OpenAI function calling：每项 {type:"function", function:{…}}；CHAT_TOOLS 是平铺登记表） */
export const CHAT_TOOLS_PAYLOAD = CHAT_TOOLS.map((t) => ({ type: "function" as const, function: { name: t.name, description: t.description, parameters: t.parameters } }));

/** 一轮对话最多执行几轮工具调用（防模型反复调用不收口） */
export const MAX_TOOL_ROUNDS = 5;

/** 面板回答被输出上限截断（finish_reason=length）时自动续写的最多次数（再截断则提示调大 max_tokens） */
export const MAX_TRUNCATION_CONTINUES = 3;

/** 工具结果回灌给模型前的截断上限（字符）——章正文/搜索结果可能很长，防单条 tool 消息炸窗口 */
export const TOOL_RESULT_MAX_CHARS = 12000;

/** read_file 单次回灌的正文字符上限（比 TOOL_RESULT_MAX_CHARS 留头寸＝路径头＋行号前缀＋「下一段从第 N 行起」尾巴也不会被 clipToolResult 拦腰截掉） */
export const READ_FILE_PAGE_CHARS = 9000;

/** read_file 的一段结果（行号已内联进 body，与 @ 引用同款「N\t正文」口径） */
export interface FileTextPage {
	start: number; // 实际起始行（1 起）
	end: number; // 实际结束行
	total: number; // 全文行数
	body: string; // 带行号正文
	hasMore: boolean; // end 之后文件里还有内容
}

/** 按行切片并限量：startLine/endLine 缺省＝从 startLine 读到 maxChars 为止；至少给一行（超长单行也照给），到上限就断并回报 hasMore */
export function paginateFileText(text: string, startLine: number | null, endLine: number | null, maxChars: number = READ_FILE_PAGE_CHARS): FileTextPage {
	const lines = (text ?? "").split(/\r?\n/);
	const total = lines.length;
	const from = startLine != null && Number.isFinite(startLine) ? Math.trunc(startLine) : 1; // 非法/缺省起始行＝从第 1 行起（别让 NaN 串进切片）
	const start = Math.min(Math.max(1, from), Math.max(1, total));
	const wantEnd = endLine != null && Number.isFinite(endLine) && endLine >= start ? Math.min(Math.trunc(endLine), total) : total;
	let end = start - 1;
	let used = 0;
	for (let i = start; i <= wantEnd; i++) {
		const cost = lines[i - 1].length + 8; // 8＝行号前缀「N\t」与换行的粗估开销
		if (end >= start && used + cost > maxChars) break;
		end = i;
		used += cost;
	}
	const body = lines
		.slice(start - 1, end)
		.map((l, i) => `${String(start + i)}\t${l}`)
		.join("\n");
	return { start, end, total, body, hasMore: end < total };
}

/** 宽松解析 tool_calls 的 arguments（模型偶发输出非法 JSON/空串）；失败返回 {} */
export function parseToolArgs(raw: string): Record<string, unknown> {
	const t = (raw ?? "").trim();
	if (!t) return {};
	try {
		const v: unknown = JSON.parse(t);
		return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
	} catch {
		return {};
	}
}

/** ---------- v0.4.7+ 工具名与参数容错（模型训练语料里通用 agent 都叫 read_file/grep/write_file，容易串名） ---------- */

/** 常见幻觉工具名 → 本插件真实工具名。命中＝改派（参数由各工具自己宽松接收）。
 *  **删除类幻觉名仍不改派**（delete_file 是真工具、模型写对名字即可，模糊的「delete」不值得赌）；
 *  v0.4.18+ 起 `read_file` 已是真名（走上面的原名分支、不再出现在此表）；其余读文件类幻觉名一律改派到它。
 *  v0.4.24+：`list_files` 升真名（原「list_files→list_chapters」条目删除）、rename 类近名改派到 `move_file`。 */
export const TOOL_NAME_ALIASES: Record<string, string> = {
	read: "read_file",
	view_file: "read_file",
	open_file: "read_file",
	cat: "read_file",
	show_file: "read_file",
	list_documents: "list_chapters",
	// v0.4.24+：list_files 升真名；目录列举的近名改派到它
	ls: "list_files",
	list_dir: "list_files",
	list_directory: "list_files",
	grep: "search_vault",
	glob: "search_vault",
	find: "search_vault",
	search: "search_vault",
	search_files: "search_vault",
	write_file: "save_content_to_file",
	create_file: "save_content_to_file",
	save_file: "save_content_to_file",
	// v0.4.18+：edit_file／append_doc／update_section 已是真名，别名只收「没注册但模型爱写」的近名
	append_file: "append_doc",
	append: "append_doc",
	edit_section: "update_section",
	replace_section: "update_section",
	update_chapter_section: "update_section",
	add_character: "upsert_character",
	set_character: "upsert_character",
	add_scene: "upsert_scene",
	add_timeline_entry: "upsert_timeline_entry",
	add_event: "upsert_timeline_entry",
	set_character_relationship: "set_relationship",
	// v0.4.24+：撤销工具的近名（模型爱写 undo/revert/rollback）
	undo: "undo_last_doc_edit",
	revert: "undo_last_doc_edit",
	rollback: "undo_last_doc_edit",
	// v0.4.24+：move_file 的近名（改名/移动是一家）
	rename: "move_file",
	rename_file: "move_file",
	move: "move_file",
};

/** 工具名解析：真名原样返回；命中别名→改派（mapped=true，供状态行标注）；未知→原样返回（调用方走 unknownToolHint） */
export function resolveToolName(raw: string): { name: string; mapped: boolean } {
	const t = (raw ?? "").trim();
	if (CHAT_TOOLS.some((d) => d.name === t)) return { name: t, mapped: false };
	const alias = TOOL_NAME_ALIASES[t.toLowerCase()];
	return alias ? { name: alias, mapped: true } : { name: t, mapped: false };
}

function levenshtein(a: string, b: string): number {
	const prev: number[] = [];
	for (let j = 0; j <= b.length; j++) prev[j] = j;
	for (let i = 1; i <= a.length; i++) {
		let diag = prev[0];
		prev[0] = i;
		for (let j = 1; j <= b.length; j++) {
			const up = prev[j];
			prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
			diag = up;
		}
	}
	return prev[b.length];
}

/** 拼错/串名时按编辑距离给候选（含前缀共享加分），用于纠正提示里列「最接近的工具」 */
export function nearestToolNames(raw: string, limit = 3): string[] {
	const t = (raw ?? "").trim().toLowerCase();
	if (!t) return [];
	const scored = CHAT_TOOLS.map((d) => {
		const n = d.name.toLowerCase();
		const base = 1 - levenshtein(t, n) / Math.max(t.length, n.length);
		const bonus = n.startsWith(t) || t.startsWith(n.slice(0, n.indexOf("_") + 1)) ? 0.25 : 0;
		return { name: d.name, score: base + bonus };
	})
		.filter((x) => x.score >= 0.4)
		.sort((a, b) => b.score - a.score);
	return scored.slice(0, Math.max(0, limit)).map((x) => x.name);
}

/** 未知工具名的纠正型 tool 结果：列候选＋全量名单，让下一轮自己改对（比「未知工具：x」这种死胡同强） */
export function unknownToolHint(raw: string): string {
	const cands = nearestToolNames(raw, 3)
		.map((n) => {
			const d = CHAT_TOOLS.find((x) => x.name === n);
			return d ? `${n}（${d.description.slice(0, 70)}）` : n;
		})
		.join("；");
	const all = CHAT_TOOLS.map((d) => d.name).join("、");
	return `没有名为「${raw}」的工具，这次调用未执行。${cands ? `\n最接近的候选：${cands}` : ""}\n可用工具：${all}。请按这些名字和参数重新调用——不存在 list_files / grep / write_file / open 这类通用 agent 工具名（读任意文件用 read_file(path=…)）。`;
}

/** read_doc 文档名的常见参数键（模型爱写成 name/path/file） */
export const DOC_NAME_ARG_KEYS = ["doc_name", "docName", "doc", "docname", "name", "doc_type", "file", "filename", "file_name", "path"];

/** read_file 路径类参数的常见键（模型爱写成 file/filename/path/file_path） */
export const FILE_PATH_ARG_KEYS = ["path", "file_path", "filePath", "file", "filename", "file_name", "filepath", "relative_path", "doc_name", "name"];

/** 行区间参数的常见键 */
export const LINE_START_ARG_KEYS = ["start_line", "startLine", "start", "from", "from_line", "begin", "line_start", "first_line"];
export const LINE_END_ARG_KEYS = ["end_line", "endLine", "end", "to", "to_line", "stop", "line_end", "last_line"];

/** edit_file 的 edits 数组里「原文片段」与「替换文本」的常见键名（模型爱写 old/new、old_text/new_text） */
export const FIND_ARG_KEYS = ["find", "old", "old_text", "oldString", "original", "search"];
export const REPLACE_ARG_KEYS = ["replace", "new", "new_text", "newString", "replacement", "to"];

/** edit_file 参数归一：edits／changes 数组都认，数组项的键名宽松；非对象项直接跳过（不臆造改动） */
export function pickLiteralEdits(args: Record<string, unknown>): Array<{ find: string; replace: string }> {
	const list = Array.isArray(args.edits) ? args.edits : Array.isArray(args.changes) ? args.changes : [];
	const out: Array<{ find: string; replace: string }> = [];
	for (const item of list) {
		if (item === null || typeof item !== "object") continue;
		const o = item as Record<string, unknown>;
		out.push({ find: pickStringArg(o, FIND_ARG_KEYS), replace: pickStringArg(o, REPLACE_ARG_KEYS) });
	}
	return out;
}

/** 字符串数组类参数（abilities／characters／chars）：非数组＝空，元素转串并去掉空白项 */
export function pickStringArrayArg(args: Record<string, unknown>, keys: string[]): string[] {
	for (const k of keys) {
		const v = args[k];
		if (!Array.isArray(v)) continue;
		return v.map((x) => (typeof x === "string" ? x : String(x ?? "")).trim()).filter((x) => x.length > 0);
	}
	return [];
}

/** 三层实体文档的级别参数（book／volume／chapter；模型也爱写 level/layer/scope_type） */
export const SCOPE_ARG_KEYS = ["scope", "scope_type", "level", "layer", "level_scope"];

/** search_vault 检索词参数的常见键（命令行 buildToolArgs 送的是 query，模型常写 keyword/q） */
export const SEARCH_KEYWORD_ARG_KEYS = ["keyword", "query", "q", "kw", "search", "search_word", "text"];

/** read_file 路径归一（纯函数）：剥《》〔〕引号与首尾空白，产出「要试的写法」（原样＋缺扩展名时补 .md）与「文件名匹配用的基名」 */
export function normalizeFilePath(raw: string): { cleaned: string; variants: string[]; base: string } {
	const cleaned = (raw ?? "").replace(/[《》【】"'`「」]/g, "").trim().replace(/^\/+/, ""); // 库内路径都是相对的：模型偶尔写成 /AI提示词/x.md，剥掉开头斜杠
	const variants = cleaned ? [cleaned] : [];
	if (cleaned && !/\.[A-Za-z0-9]{1,5}$/.test(cleaned)) variants.push(`${cleaned}.md`);
	const base = cleaned.slice(cleaned.lastIndexOf("/") + 1).replace(/\.(md|txt)$/i, "").toLowerCase();
	return { cleaned, variants, base };
}

/** 章节号类参数的常见键 */
export const CHAPTER_NUM_ARG_KEYS = ["chapter_num", "chapter", "chapter_number", "chapterNo", "num", "n", "chapter_id"];

/** 卷名类参数的常见键 */
export const VOL_NAME_ARG_KEYS = ["volume_name", "volume", "volumeName", "vol", "vol_name", "name"];

/** 取第一个非空字符串参数（键名宽松） */
export function pickStringArg(args: Record<string, unknown>, keys: string[]): string {
	for (const k of keys) {
		const v = args[k];
		if (typeof v === "string" && v.trim()) return v.trim();
	}
	return "";
}

/** 取第一个可转成正整数的参数（接受 "18"、"第18章"、"chapter 18" 这类写法）；取不到返回 NaN */
export function pickNumberArg(args: Record<string, unknown>, keys: string[]): number {
	for (const k of keys) {
		const v = args[k];
		if (typeof v === "number" && Number.isFinite(v)) return Math.trunc(v);
		if (typeof v === "string" && v.trim()) {
			const digits = v.replace(/[^\d]/g, "");
			if (digits) {
				const n = Number(digits);
				if (Number.isFinite(n)) return n;
			}
		}
	}
	return NaN;
}

/** 内置文档名同义写法（含模型常写的文件名形式） */
export const DOC_NAME_SYNONYMS: Record<string, string> = {
	世界设定: "世界观",
	设定: "世界观",
	书籍大纲: "大纲",
	全书大纲: "大纲",
	总大纲: "大纲",
	book_outline: "大纲",
	目录: "大纲",
	关系: "人物关系",
	人物: "人物关系",
	年表: "时间线",
	timeline: "时间线",
	指南: "策划指南",
	规划指南: "策划指南",
	状态: "故事状态",
	进度: "故事状态",
	story_state: "故事状态",
};

/** 文档名归一：去《》〔〕引号与 .md 与目录前缀，再过同义表；结果仍可能是原词（交给调用方判有效） */
export function normalizeDocName(raw: string): string {
	let s = (raw ?? "").replace(/[《》【】[\]"'`「」]/g, "").trim(); // v0.4.7+ 社区 lint：`[` 类内直接写字面量、`]` 用 `\]`（`[` 的转义才是 useless-escape）
	s = s.replace(/\.md$/i, "");
	const slash = s.lastIndexOf("/");
	if (slash >= 0) s = s.slice(slash + 1);
	s = s.trim();
	return DOC_NAME_SYNONYMS[s] ?? DOC_NAME_SYNONYMS[s.toLowerCase()] ?? s;
}
