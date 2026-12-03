import test from "node:test";
import assert from "node:assert/strict";
import { HOVER_DWELL_MS, HOVER_DWELL_TOL_PX, dwellMovedTooFar, moveHoverDwell, startHoverDwell } from "./hover_dwell";

void test("停留起始态：锚点＝当前位置、累计位移 0＝未越阈值", () => {
	const d = startHoverDwell(100, 200);
	assert.deepEqual({ x: d.x, y: d.y, ax: d.ax, ay: d.ay, drift: d.drift }, { x: 100, y: 200, ax: 100, ay: 200, drift: 0 });
	assert.ok(!dwellMovedTooFar(d), "刚进入不该算移动");
});

void test("原地抖动（手抖）：累计位移在阈值内＝不算移动、tip 保持", () => {
	let d = startHoverDwell(0, 0);
	d = moveHoverDwell(d, 2, 0);
	d = moveHoverDwell(d, 2, 2);
	d = moveHoverDwell(d, 4, 2);
	assert.equal(d.drift, 6);
	assert.ok(!dwellMovedTooFar(d));
	assert.deepEqual({ x: d.x, y: d.y }, { x: 4, y: 2 }, "位置跟着走（tip 跟手用这个）");
	assert.deepEqual({ ax: d.ax, ay: d.ay }, { ax: 0, ay: 0 }, "锚点不动＝位移按进入点累计");
});

void test("真的挪开：单次大位移即越阈值，且锚点仍是原进入点", () => {
	const d = moveHoverDwell(startHoverDwell(10, 10), 40, 10);
	assert.equal(d.drift, 30);
	assert.ok(dwellMovedTooFar(d));
	assert.equal(d.ax, 10);
});

void test("逐段累计＝绕一圈也算移动（直线距离小不算数）：多段小步累计超阈值", () => {
	let d = startHoverDwell(0, 0);
	for (let i = 1; i <= 4; i++) d = moveHoverDwell(d, i * 3, 0); // 每段 3px，累计 12px（>8）
	assert.equal(d.drift, 12);
	assert.ok(dwellMovedTooFar(d), "每段都在阈值内、累计越界＝按移动处理");
});

void test("回到锚点不清零累计位移（要重新开始只能重新计时）", () => {
	let d = startHoverDwell(0, 0);
	d = moveHoverDwell(d, 6, 0);
	d = moveHoverDwell(d, 0, 0);
	assert.equal(d.drift, 12, "去 6 回 6＝累计 12");
	assert.ok(dwellMovedTooFar(d));
});

void test("自定义阈值＋缺省常量：tol 传小值更敏感；缺省值＝模块常量", () => {
	const d = moveHoverDwell(startHoverDwell(0, 0), 5, 0);
	assert.ok(dwellMovedTooFar(d, 4));
	assert.ok(!dwellMovedTooFar(d)); // 缺省 8
	assert.equal(HOVER_DWELL_TOL_PX, 8);
	assert.ok(HOVER_DWELL_MS >= 300 && HOVER_DWELL_MS <= 900, "停留时长取半秒量级：太短＝扫过也弹，太长＝想要时不出来");
});
