// v0.4.18+：「悬停停留」判定的**纯状态层**（无 DOM、node 可测）——DOM 接线在 relationship_view.ts 的图 tip。
//
// 用户要求＝鼠标在人物圆点／关系连线上**悬浮一会儿**才出现 tip，**移动后消失**（旧口径一进就弹＋tip 一路跟手＝扫过图面时满屏浮层闪）。
// 口径：
//  - `startHoverDwell`＝进入元素时建状态：锚点与当前位置都是进入点、累计位移 0；
//  - `moveHoverDwell`＝每次移动返回新状态（不可变），`drift`＝自锚点起的**逐段累计位移**（逐段累加而不是直线距离＝绕一圈也算移动，不被斜向偷渡）；
//  - 位移超过 `HOVER_DWELL_TOL_PX` 就算「移动」＝收起已显示的 tip 并把停留计时**从当前点重新开始**（停下来还会再弹，不用离开元素重进）；
//    没超过＝视为原地抖动（手抖／高 DPI 微动），tip 保持显示并继续跟手。
//  - 停留时长（定时器）由调用方管，这里只给缺省值 `HOVER_DWELL_MS`。

/** 停留多久才弹 tip（ms）：短于这个值＝鼠标只是扫过图面，不该弹 */
export const HOVER_DWELL_MS = 450;

/** 停留期间允许的原地抖动（px）：逐段累计位移超过它就算「移动」＝收起 tip 并重新计时 */
export const HOVER_DWELL_TOL_PX = 8;

/** 一份悬停停留状态（每个可悬停元素各持一份；不可变使用＝`moveHoverDwell` 返回新对象） */
export interface HoverDwell {
	/** 最近一次指针位置（＝tip 该出现的位置，视口坐标） */
	readonly x: number;
	readonly y: number;
	/** 停留锚点（＝最近一次重新计时的起点） */
	readonly ax: number;
	readonly ay: number;
	/** 自锚点起的逐段累计位移（px） */
	readonly drift: number;
}

/** 进入可悬停元素＝建立停留状态（锚点＝进入点） */
export function startHoverDwell(x: number, y: number): HoverDwell {
	return { x, y, ax: x, ay: y, drift: 0 };
}

/** 指针移动＝推进状态：位置更新、累计位移加上这一段（锚点不动） */
export function moveHoverDwell(d: HoverDwell, x: number, y: number): HoverDwell {
	const seg = Math.hypot(x - d.x, y - d.y);
	return { x, y, ax: d.ax, ay: d.ay, drift: d.drift + seg };
}

/** 本次位移是否已越过「移动」阈值（超过＝收起 tip ＋ 从当前点重新计时） */
export function dwellMovedTooFar(d: HoverDwell, tol: number = HOVER_DWELL_TOL_PX): boolean {
	return d.drift > tol;
}
