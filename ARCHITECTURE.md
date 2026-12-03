# 工程结构图（articlewriter-obsidian）

> 图版速览；职责与行数的文字版见 [agents/code-structure.md](./agents/code-structure.md)，行为约定按 [agents/l1-overview.md](./agents/l1-overview.md) 功能路由。图语法＝Mermaid（Obsidian 阅读模式/ GitHub 可直接渲染）。

## ① 运行时模块分层

依赖实测 L3→L0 单向无环；面板视图不 import story_manager，数据经 main.ts 快照注入、动作经 `handleStatusAction` 分发。

```mermaid
flowchart TD
    MAIN["main.ts ＝ L3 入口<br/>87 条命令收口 awCommands／命令行／设置页<br/>面板快照 get*Snapshot ＋ 动作分发 handleStatusAction"]

    subgraph VIEWS["面板视图层（ItemView，不 import manager，数据/动作经 main 注入）"]
        SV["status_view 写字台"]
        REL["relationship_view 人物关系"]
        TL["timeline_view 时间线"]
        SCV["scene_view 场景"]
        CHAT["llm_chat_view LLM 对话"]
        GPV["gen_progress_view 生成过程"]
    end

    subgraph UIK["弹窗与共用件"]
        MOD["modals 32 弹窗＋树 DOM 件＋浮层收口"]
        CLIP["cli_palette 命令行动作表"]
        NAV["editor_nav · touch_tips · err"]
    end

    subgraph ALGO["纯算法层（无 DOM／vault，node 可单测）"]
        CANV["panel_canvas 画布平移缩放捏合"]
        GEOS["graph_layout · scene_geometry · scene_tree<br/>timeline_lanes · outline_tree"]
        ANA["typing_stats · cast_analyzer · outline_cast · chat_session<br/>chat_tools · chat_intent · chat_refs"]
    end

    subgraph PIPE["提示词管线"]
        PR["prompts 各 build*Prompt"]
        PF["prompt_files 装配器：读盘→清洗→去重→包装"]
        SKD["skills_default SKILLS 播种事实源"]
        WORDS["banned_words · sensitive_words"]
    end

    SM["story_manager ＝ L2 磁盘结构层<br/>书/卷/章 CRUD · 状态文档 · 章节重排(chapter_moves) · 打包 · 扫描"]
    LC["llm_client OpenAI 兼容流式＋前缀缓存"]

    subgraph L0["L0 叶子（零内部依赖）"]
        MDD["md_docs 解析↔序列化＋块级写回"]
        SDOC["state_doc · story_types · plugin_config"]
        SEED["usage_guide_default · usage_doc_stamp<br/>内置 md/png 经 loader 内联播种"]
    end

    MAIN --> VIEWS
    MAIN --> UIK
    MAIN --> PIPE
    MAIN --> SM
    MAIN --> LC
    VIEWS --> ALGO
    VIEWS --> UIK
    CHAT --> LC
    SM --> L0
    SM --> PR
    PR --> MDD
    PF --> MDD
    PIPE --> SDOC
    LC --> SDOC
```

## ② 构建与发布链

```mermaid
flowchart LR
    SRC["src/ 唯一入口 main.ts<br/>tsconfig include = src/**/*.ts"] -->|"npm run build<br/>＝ tsc -noEmit 门禁先行 ＋ esbuild --production"| EB["esbuild bundle<br/>format cjs · target es2018 · external obsidian 等<br/>loader：.md=text ／ .png=dataurl"]
    EB --> REL["release/<br/>main.js＋manifest.json＋styles.css（gitignore）"]
    EB --> DIST["dist/main.js<br/>社区目录校验器副本"]
    TEST["npm test：package.json entries 全部 src/*.test.ts → node --test"] --> GATE["发布门禁<br/>tsc 零错误 · node --check · lint 四类 no-unsafe-* 零违规"]
    GATE --> REL
    REL -->|"覆盖复制 ＋ md5 核对"| VAULT["vault 部署<br/>geng_bl/.obsidian/plugins/articlewriter/"]
    REL -->|"git tag 无 v 前缀触发 release.yml"| GHG["GitHub CI 从源码重建＋attestation<br/>Release 资产＝三个散文件"]
```

## 读图要点

- 三个收口点：命令＝`awCmd/awCommands`（仅 PALETTE_IDS 12 条进 Ctrl+P，其余走「命令行」）；上下文＝`orderRefDocSpecs` → `prompt_files` 装配器；三面板＝main 快照注入＋`handleStatusAction` 分发。
- `prompts ← story_manager` 单向（manager 只消费组装结果与 `CleanReport`）。
- 规则外置：禁用词／张力／时间线模板等内容规则全部走 `SKILLS/`（事实源 `skills_default.ts` 播种＋用户编辑），代码内联只留文档形态约束。
- 目标 es2018（iOS Safari <16.4 约束：正则禁 lookbehind，flatMap/trimEnd/matchAll 被 lint 拦）。
- 纯算法层全部可 `node --test` 单测（＝`npm test` 基线），新增同类逻辑优先放进这一层。
