import { setTooltip } from "obsidian";
import { attachOutsideClose } from "./modals";
import { durText, monthCalendarCells } from "./typing_stats";
import type { StatusTyping } from "./status_view";

/**
 * 码字日历（写字台「码字状态」页与仪表盘共用，v0.4.19+ 抽成独立组件）。
 * - 数据源＝`StatusTyping.daily`（《码字记录.md》按日期列聚合＋当前未落盘段）；翻月只改会话内状态、不落盘。
 * - 月份/选中日期由组件实例自己保持：调用方每次重渲染只 `render(box, typing, onChange)`，
 *   翻月/选格变化由 `onChange` 通知调用方重绘对应区块。
 * - 悬停/点按详情卡挂在 `doc.body` 上，面板/视图卸载时必须显式 `hideTip()`。
 */
export class TypingCalendar {
	private month = 0; // 0＝跟随当前月；>0＝该月 1 日 00:00 的时间戳
	private selectedKey = "";
	private lastTyping: StatusTyping | null = null;
	private tipEl: HTMLElement | null = null;
	private tipOff: (() => void) | null = null;
	private onChange: () => void = () => {};

	/** 重绘月历；`onChange`＝翻月/回本月后由调用方重绘承载区块（避免本组件反向依赖视图） */
	render(box: HTMLElement, t: StatusTyping, onChange: () => void): void {
		this.lastTyping = t;
		this.onChange = onChange;
		this.hideTip();
		const now = new Date();
		const viewMs = this.month > 0 ? this.month : new Date(now.getFullYear(), now.getMonth(), 1).getTime();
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
			this.month = new Date(vd.getFullYear(), vd.getMonth() - 1, 1).getTime();
			this.onChange();
		}, "上一月");
		nav("›", "aw-st-cal-next", () => {
			this.month = new Date(vd.getFullYear(), vd.getMonth() + 1, 1).getTime();
			this.onChange();
		}, isThisMonth ? "下一月（当月之后没有记录）" : "下一月");
		head.createSpan({ text: `${String(vd.getFullYear())} 年 ${String(vd.getMonth() + 1)} 月`, cls: "aw-st-cal-title" });
		if (!isThisMonth) {
			const back = head.createEl("button", { cls: "aw-st-cal-nav aw-st-cal-back", text: "本月" });
			setTooltip(back, "回到当前月");
			back.addEventListener("click", (e) => {
				e.stopPropagation();
				this.month = 0;
				this.onChange();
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
					+ (cell.key === this.selectedKey ? " aw-st-cal-sel" : ""), // 选中态与会话内 selectedKey 绑定（翻月不丢，切回该月仍在）
			});
			c.dataset.key = cell.key; // 详情卡走网格级委托＝格子重建也不用重新挂监听
			c.createDiv({ text: String(Number(cell.key.slice(8))), cls: "aw-st-cal-day" });
			const d = t.daily[cell.key];
			if (d && d.chars > 0) c.createDiv({ text: String(d.chars), cls: "aw-st-cal-num" });
		}
		// 详情卡＝网格级委托（`mouseover` 冒泡＝移到格内的日期号/字数小字上也算悬停；`mouseleave` 只在离开网格时收）
		grid.addEventListener("mouseover", (e) => this.onCalCellEvent(e, false));
		grid.addEventListener("mouseleave", () => this.hideTip());
		grid.addEventListener("click", (e) => {
			e.stopPropagation();
			this.onCalCellEvent(e, true); // 触屏没有 hover＝点按日期显卡；桌面点按额外切换「选中」态
		});
	}

	/** 点按日期＝切换该格的「选中」外框（再点同一格＝取消）。只改 class、不重渲染＝不打断详情卡与滚动位置 */
	private toggleCalSelect(grid: HTMLElement, key: string): void {
		this.selectedKey = this.selectedKey === key ? "" : key;
		for (const el of grid.findAll(".aw-st-cal-cell")) el.toggleClass("aw-st-cal-sel", (el.dataset.key ?? "") === this.selectedKey);
	}

	/** 定位到格子并弹详情卡（`mouseover`/`click` 共用）；补位格与星期头没有 `data-key`＝直接忽略 */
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
		this.hideTip();
		if (!cell.isConnected) return;
		const doc = cell.doc;
		// ⚠️ 不能写 `doc.createDiv({cls, parent: doc.body})`：Obsidian `createEl` 在 Document 上调用时会把节点
		// appendChild 到 document 本身＝抛 HierarchyRequestError（"Only one element on document allowed"）＝卡片弹不出来。
		const el = doc.body.createDiv({ cls: "aw-st-cal-tip" });
		const [y, mo, dd] = key.split("-").map(Number);
		el.createDiv({ text: `${key}（周${"日一二三四五六"[new Date(y, mo - 1, dd).getDay()]}）`, cls: "aw-st-cal-tip-title" });
		const tipRow = (k: string, v: string): void => {
			const r = el.createDiv({ cls: "aw-st-cal-tip-row" });
			r.createSpan({ text: k, cls: "aw-st-cal-tip-k" });
			r.createSpan({ text: v, cls: "aw-st-cal-tip-v" });
		};
		if (!d.segments) el.createDiv({ text: "当天没有码字记录", cls: "aw-st-cal-tip-note" }); // 无记录日也给一张卡＝悬停有反馈
		else {
			tipRow("净增字数", `${String(d.chars)} 字`);
			tipRow("码字时长", durText(d.activeMs));
			tipRow("摸鱼时长", durText(d.pauseMs)); // ＝该天各段停顿合计，与「码字状态」页摸鱼时长同口径
			tipRow("段数", `${String(d.segments)} 段`);
			if (d.activeMs > 0 && d.chars > 0) tipRow("平均速度", `${String(Math.round((d.chars * 3_600_000) / d.activeMs))} 字/小时`);
			if (d.live) el.createDiv({ text: "含尚未落盘的当前段", cls: "aw-st-cal-tip-note" });
		}
		// 定位/显隐全在 styles.css：`.aw-st-cal-tip` 带 position:fixed＋z-index＋pointer-events＋visibility:hidden
		// （＝测量那一帧不闪），加上 `.is-cal-tip-shown` 才可见；这里只算坐标（动态值走 setCssStyles，不写内联静态样式）。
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
		el.setCssStyles({ left: `${String(Math.round(left))}px`, top: `${String(Math.round(top))}px` });
		el.addClass("is-cal-tip-shown");
		this.tipEl = el;
		const onScroll = (): void => this.hideTip();
		doc.addEventListener("scroll", onScroll, true); // 捕获阶段＝面板内层滚动也收得来
		const offOut = attachOutsideClose(el, () => this.hideTip(), [cell]);
		this.tipOff = (): void => {
			doc.removeEventListener("scroll", onScroll, true);
			offOut();
		};
	}

	/** 收详情卡（翻月／重渲染／滚动／点别处／移开鼠标都走这里；拆除句柄一次性的，收完即置空） */
	hideTip(): void {
		if (this.tipOff) {
			this.tipOff();
			this.tipOff = null;
		}
		if (this.tipEl) {
			this.tipEl.remove();
			this.tipEl = null;
		}
	}
}
