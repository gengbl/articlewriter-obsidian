// Obsidian 官方规则扫描（**强制门禁**，v0.4.18+）：eslint-plugin-obsidianmd recommended ＋ `--max-warnings 0`。
// 与另一道门禁 eslint.config.mjs（四类 no-unsafe-*＋ES2019 API 黑名单）并列：**两者都必须零 problem** 才能提交/发布
// （见 AGENTS.md「全局硬规则」与 RELEASE.md「发布门禁」；一把梭跑全部＝`npm run gate`）。
// 本扫描覆盖 Obsidian 特化约定：prefer-active-doc（`document.*` 在 popout 窗里挂错文档→用 `xxx.doc`/`containerEl.doc`）、
// prefer-instanceof（`el instanceof HTMLElement` 跨窗假阴性→用 Obsidian 的 `node.instanceOf(...)`／`ev.targetNode`）、
// prefer-create-el、no-floating-promises（`void test(...)`／显式 void）、no-useless-assignment（删掉读不到的初值）、
// no-base-to-string（`String(unknown)` 可能输出 `[object Object]`）、no-static-styles-assignment（内联静态样式→CSS 类）等。
// 历史：v0.4.17 前定位是 advisory（只看命中不阻塞），欠账 208 处（145 floating／40 active-doc／19 useless-assignment／3 instanceof／1 base-to-string），
// v0.4.18 全量清零后升级为硬门禁。prefer-create-el 等类型感知规则需 project 配置，故保留 tsconfig 解析。
// 注意：ESLint 10 flat config 不支持 `extends` 键，必须展开 recommended 数组。
import obsidianmd from "eslint-plugin-obsidianmd";
import tseslint from "typescript-eslint";

export default tseslint.config(
	...obsidianmd.configs.recommended,
	{
		name: "articlewriter/obsidianmd-scan",
		files: ["src/**/*.ts"],
		languageOptions: {
			parser: tseslint.parser,
			parserOptions: {
				project: "./tsconfig.json",
				tsconfigRootDir: import.meta.dirname,
			},
		},
	},
);
