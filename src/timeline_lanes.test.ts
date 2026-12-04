import test from "node:test";
import assert from "node:assert/strict";
import { assignTlLaneXs, tlRailTieGeom, type TlLaneInterval } from "./timeline_lanes";

// v0.4.11+ 子时间线轨道通道分配（用户要求＝「连续轨道＋小出针」＋处理「不同一级事件的子时间线在时间上重叠」）
const it = (id: string, parentId: string | null, top: number, bottom: number): TlLaneInterval => ({ id, parentId, top, bottom });

void test("一级事件的子轨道＝主轴 X ＋ 一个列距", () => {
	const m = assignTlLaneXs([it("a", null, 100, 300)], 4, 56, 8);
	assert.equal(m.get("a"), 60);
});

void test("时间上互不重叠的两棵子树复用同一条通道（不无谓右移）", () => {
	const m = assignTlLaneXs([it("a", null, 0, 100), it("b", null, 200, 320)], 4, 56, 8);
	assert.equal(m.get("a"), 60);
	assert.equal(m.get("b"), 60);
});

void test("时间上重叠的两棵子树各占一条通道（用户要求＝不同一级事件的子时间线不得糊成一条）", () => {
	const m = assignTlLaneXs([it("a", null, 0, 300), it("b", null, 100, 400)], 4, 56, 8);
	assert.equal(m.get("a"), 60);
	assert.equal(m.get("b"), 116);
});

void test("纵向间距小于安全间距 vgap 也算重叠（两段几乎相接的同列线＝视觉上仍是一条）", () => {
	const tight = assignTlLaneXs([it("a", null, 0, 100), it("b", null, 105, 200)], 4, 56, 8);
	assert.equal(tight.get("b"), 116);
	const loose = assignTlLaneXs([it("a", null, 0, 100), it("b", null, 110, 200)], 4, 56, 8);
	assert.equal(loose.get("b"), 60);
});

void test("更深一层以父轨道为基准递推（先序传入＝父的已分配 X 可用）", () => {
	const m = assignTlLaneXs([it("a", null, 0, 400), it("a1", "a", 50, 400)], 4, 56, 8);
	assert.equal(m.get("a"), 60);
	assert.equal(m.get("a1"), 116); // 60 ＋ step
});

void test("三条互相重叠的轨道依次右移一个列距", () => {
	const m = assignTlLaneXs([it("a", null, 0, 300), it("b", null, 50, 350), it("c", null, 100, 400)], 4, 56, 8);
	assert.equal(m.get("a"), 60);
	assert.equal(m.get("b"), 116);
	assert.equal(m.get("c"), 172);
});

void test("先占用的窄通道不会把后来者无限右推（局部性＝只与同 X 上已放置的轨道比较）", () => {
	const m = assignTlLaneXs([it("a", null, 0, 300), it("b", null, 50, 120), it("c", null, 400, 500)], 4, 56, 8);
	assert.equal(m.get("a"), 60);
	assert.equal(m.get("b"), 116);
	assert.equal(m.get("c"), 60); // a 的区间早已结束、b 在另一条 X 上 ⇒ c 复用 60
});

void test("空输入＝空映射（全是叶子事件时不产生任何轨道）", () => {
	assert.equal(assignTlLaneXs([], 4, 56, 8).size, 0);
});

void test("dx（v0.4.21+ 手动横向偏移）＝并进基准：该事件及其全部后代的通道一起右移，缺省 0 与旧口径完全一致", () => {
	const plain = assignTlLaneXs([
		{ id: "p", parentId: null, top: 0, bottom: 100 },
		{ id: "c", parentId: "p", top: 40, bottom: 80 },
	], 4, 56, 8);
	assert.equal(plain.get("p"), 60);
	assert.equal(plain.get("c"), 116);
	const shifted = assignTlLaneXs([
		{ id: "p", parentId: null, top: 0, bottom: 100, dx: 100 },
		{ id: "c", parentId: "p", top: 40, bottom: 80 },
	], 4, 56, 8);
	assert.equal(shifted.get("p"), 160, "一级事件偏移 100 ⇒ 它的子轨道整体右移 100");
	assert.equal(shifted.get("c"), 216, "子事件没存偏移＝跟着父事件走（默认偏移＝相对父事件再进一个列距）");
	const nested = assignTlLaneXs([
		{ id: "p", parentId: null, top: 0, bottom: 100, dx: 100 },
		{ id: "c", parentId: "p", top: 40, bottom: 80, dx: 20 },
	], 4, 56, 8);
	assert.equal(nested.get("c"), 236, "子事件自己的偏移在继承值之上再叠 20");
	const nan = assignTlLaneXs([{ id: "p", parentId: null, top: 0, bottom: 10, dx: Number.NaN }], 4, 56, 8);
	assert.equal(nan.get("p"), 60, "非有限偏移＝按 0 兜底");
});

void test("tlRailTieGeom＝「轨道竖线 → 被横偏移摆开的子事件」的水平连接线（v0.4.21+ 用户要求＝原来的竖线保留、水平线从竖线连接到子事件）", () => {
	assert.deepEqual(tlRailTieGeom(60, 150), { left: 61, width: 89 }, "右摆 90px＝从竖线右缘（60+1）画到卡片左缘＝子事件圆点圆心（150）");
	assert.deepEqual(tlRailTieGeom(60, 10), { left: 10, width: 49 }, "左摆＝从卡片左缘画到竖线左缘（60-1）");
	assert.equal(tlRailTieGeom(60, 60), null, "卡片正挂在轨道上＝不需要连接段");
	assert.equal(tlRailTieGeom(60, 61), null, "只差 1px＝同样不画（否则会画出一条 0 宽线）");
	assert.deepEqual(tlRailTieGeom(60.4, 150.6), { left: 61, width: 90 }, "先取整再作差＝与布局其它处同一取整口径");
});
