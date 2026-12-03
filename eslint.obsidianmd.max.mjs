// 「最严官方档」扫描（v0.4.20+，dev 工具，跑法＝`npm run lint:obsidianmd:max`）：
// 与常驻门禁 eslint.obsidianmd.mjs（官方 recommended＋--max-warnings 0）同源，但更狠三处：
// ①把 eslint-plugin-obsidianmd 全部 42 条规则一律提到 error（recommended 里若干条只是 warn，且 recommended 未纳入 ui/sentence-case-json、ui/sentence-case-locale-module）；
// ②扫描面扩到 manifest.json / LICENSE（recommended 里的 obsidianmd/validate-manifest、obsidianmd/validate-license 只认这两个文件，
//  常驻门禁只扫 src/＝这两条其实从未真正跑过）；
// ③测试文件不参与（recommended 对 *.test.* 主动关掉 obsidianmd/no-nodejs-modules、hardcoded-config-path 等＝测试跑在 Node、不入插件包，
//  这里若一并强制会冒出 67 条与发布产物无关的命中）。
// ui/sentence-case 的 brands＝本插件的真实目录名/术语（工作目录 SKILLS/、书籍级技能目录 案头资料/Skill/），
// 规则默认会把它们改写成小写＝与盘上路径不符，故按官方提供的 brands 机制保形； genuine 的 UI 大小写（如选项文案）仍会被判出。
import obsidianmd from "eslint-plugin-obsidianmd";
import { DEFAULT_BRANDS } from "eslint-plugin-obsidianmd/dist/lib/rules/ui/brands.js"; // 注意＝规则的 `brands` 是**替换**而非追加（util 里 `options.brands ?? DEFAULT_BRANDS`），
// 所以自定义时必须把内置品牌表（Obsidian/Markdown/OpenAI/iOS…）一起列上，否则连「Markdown」这类正字都会被改写成小写
import tseslint from "typescript-eslint";

const allObsidianmdRules = Object.keys(obsidianmd.rules ?? {});

export default tseslint.config(
	...obsidianmd.configs.recommended,
	{
		name: "articlewriter/obsidianmd-max-all-rules",
		files: ["src/**/*.ts"],
		languageOptions: {
			parser: tseslint.parser,
			parserOptions: {
				project: "./tsconfig.json",
				tsconfigRootDir: import.meta.dirname,
			},
		},
		rules: Object.fromEntries(allObsidianmdRules.map((r) => [`obsidianmd/${r}`, "error"])),
	},
	{
		name: "articlewriter/obsidianmd-max-test-files-exempt",
		files: ["src/**/*.test.ts"],
		rules: {
			"obsidianmd/no-nodejs-modules": "off", // 测试用 node:test / node:assert（不入包）
			"obsidianmd/hardcoded-config-path": "off", // 测试夹具里写死 .obsidian/ 路径
		},
	},
	{
		name: "articlewriter/obsidianmd-max-brands",
		files: ["src/**/*.ts"],
		rules: {
			// brands＝本插件的真实目录名/术语（工作目录 `SKILLS/`、书籍级技能目录 `案头资料/Skill/`、UI 术语「Skill」）＝
			// 与盘上路径一致的大小写，规则默认要改成小写＝会把用户看到的目录名写错，故保形；其余 UI 大小写照常判出
			"obsidianmd/ui/sentence-case": ["error", { brands: [...DEFAULT_BRANDS, "Skill", "SKILLS", "SKILL"] }],
		},
	},
);
