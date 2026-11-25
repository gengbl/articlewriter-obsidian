// 对 obsidian.d.ts **未声明但运行时存在**的核心成员做接口合并补型（import type 开头＝模块级 augment 非覆盖）。
// 事实源＝本机安装包 obsidian.asar 内 app.js 实测：默认热键挂在 **`app.hotkeyManager`**（`Commands.addCommand` 源码＝
// `e.hotkeys && this.app.hotkeyManager.addDefaultHotkeys(id, e.hotkeys)`；该类另有 defaultKeys 快照＋baked 缓存）。
// ⚠️ 不在 `app.commands` 上——首版误挂 commands 致运行时 TypeError（removeDefaultHotkeys is not a function）。
// 用途＝插件设置页改「命令行」默认热键后即时重刷核心默认键位（见 main.ts applyCliHotkey；调用侧仍带 typeof 守卫防旧版本核心缺该对象）。
// 规矩＝只补最小形状、禁止 any 化。
import type { Hotkey } from "obsidian";

declare module "obsidian" {
	interface App {
		hotkeyManager: {
			addDefaultHotkeys(id: string, hotkeys: Hotkey[]): void;
			removeDefaultHotkeys(id: string): void;
			getDefaultHotkeys(id: string): Hotkey[] | undefined;
		};
	}
}
