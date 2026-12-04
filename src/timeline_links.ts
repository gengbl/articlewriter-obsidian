/**
 * 时间线面板「关联连线」的纯口径（无 DOM／Obsidian 依赖；消费方＝`timeline_view.ts`，单测＝`timeline_links.test.ts`）。
 *  事实源＝《时间线.md》的 `- 关联：目标事件（说明）`（v0.4.21+ 用户口径＝「给关联事件绘制连接线，不是另起一个连线属性」＝关联即连线）。
 *
 * 三件事：
 * ① **折叠归并**：父事件折叠后，它隐藏起来的子事件指向外部事件的连线**改由父事件绘出**；
 *    两端都落在同一个折叠子树内部（＝父子之间／子树内部）的连线**不绘**；同一对可见端点之间的多条连线**合并成一条**（说明文字并列）。
 * ② **锚点几何**：卡片四边中点＝引出点（拖出连线的抓取点与吸附落点），`tlAnchorPoints` 给出四个点、`nearestTlAnchor` 找吸附目标。
 * ③ 连线按**事件名**索引（与 `- 关联：` 同一口径），名字→行 id 的解析由调用方负责（面板持有 `tlRowName` 口径）。
 */

/** 轮廓树里连线投影要看得到的最小结构：行 id ＋子节点（＝`timeline_view` 的 `TlNode` 的子集，无需整条 `TlRow`） */
export interface TlLinkNode {
	id: string;
	children: TlLinkNode[];
}

/** 一条原始连线（端点＝行 id）：`note`＝连线说明，可缺省 */
export interface TlRawLink {
	fromId: string;
	toId: string;
	note?: string;
}

/** 投影后的可见连线：`fromId`/`toId`＝实际画出来的两个端点（可能是被归并到的父事件）；
 *  `notes`＝归并进这条线的全部说明（去重、去空）；`count`＝归并的原始条数（＞1＝这条线代表多条） */
export interface TlLinkEdge {
	fromId: string;
	toId: string;
	notes: string[];
	count: number;
}

/** `id` 在树里的完整路径（根→自身）；不在树里＝null */
function tlNodePath(roots: readonly TlLinkNode[], id: string): TlLinkNode[] | null {
	const walk = (n: TlLinkNode, chain: TlLinkNode[]): TlLinkNode[] | null => {
		const next = [...chain, n];
		if (n.id === id) return next;
		for (const c of n.children) {
			const hit = walk(c, next);
			if (hit) return hit;
		}
		return null;
	};
	for (const r of roots) {
		const hit = walk(r, []);
		if (hit) return hit;
	}
	return null;
}

/** 两端是否**结构上的祖孙**（一方是另一方的祖先）：这种连线表达的层级关系已由子时间线轨道画过一遍＝一律不再画
 *  （与场景面板「父子之间不再画线」同一口径；折叠后它们本来也会塌成同一个点） */
export function tlIsAncestorPair(roots: readonly TlLinkNode[], aId: string, bId: string): boolean {
	if (aId === bId) return true;
	const pa = tlNodePath(roots, aId);
	const pb = tlNodePath(roots, bId);
	if (!pa || !pb) return false;
	return pa.some((n) => n.id === bId) || pb.some((n) => n.id === aId);
}

/**
 * 端点 id → **当前可见的那个代表行 id**：自身可见＝原 id；被祖先折叠隐藏＝链上**最靠上的那条折叠祖先**
 * （再往下的孙事件也归到同一代表＝折叠两层也只归并到看得见的这一层）。
 * 行不在树里（泳道筛选／搜索剪掉）＝null＝调用方丢弃这条连线。
 */
export function tlVisibleRepresentative(roots: readonly TlLinkNode[], id: string, collapsedIds: ReadonlySet<string>): string | null {
	const path = tlNodePath(roots, id);
	if (!path) return null;
	for (const n of path) if (collapsedIds.has(n.id)) return n.id; // 最靠上的折叠祖先＝代表
	return path[path.length - 1].id;
}

/** 无序端点对的合并键（A→B 与 B→A 是同一条线）＝投影去重用；面板侧「投影边 → 它归并了哪几条原始连线（哪个条目的第几条）」的查表也用它（同一个口径） */
export function tlLinkKey(a: string, b: string): string {
	return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}

/**
 * 把全部原始连线投影到当前可见视图（折叠归并）：
 * - 端点解析不到（该条不在当前树里）＝丢弃；
 * - 自身连线（两端同一个点）＝丢弃；
 * - **结构上的祖孙**（一方是另一方的祖先）＝丢弃：这层关系已由子时间线轨道表达（同场景面板「父子不再画线」）；
 * - **两端归并到同一个代表**＝父子之间／同一折叠子树内部的连线＝不绘（用户要求＝折叠后父子的连线不再画）；
 * - 其余按**无序端点对**合并成一条（A→B 与 B→A 是同一条线，说明文字按出现序并列）。
 * 返回顺序＝首次出现序（稳定重绘，不随 Map 迭代顺序漂移）。
 */
export function projectTlLinks(roots: readonly TlLinkNode[], raw: readonly TlRawLink[], collapsedIds: ReadonlySet<string>): TlLinkEdge[] {
	const out: TlLinkEdge[] = [];
	const byKey = new Map<string, TlLinkEdge>();
	for (const l of raw) {
		if (tlIsAncestorPair(roots, l.fromId, l.toId)) continue; // 祖孙之间＝已有子时间线，不再画连线
		const a = tlVisibleRepresentative(roots, l.fromId, collapsedIds);
		const b = tlVisibleRepresentative(roots, l.toId, collapsedIds);
		if (!a || !b || a === b) continue;
		const key = tlLinkKey(a, b);
		const hit = byKey.get(key);
		if (hit) {
			hit.count++;
			const note = (l.note ?? "").trim();
			if (note && !hit.notes.includes(note)) hit.notes.push(note);
			continue;
		}
		const edge: TlLinkEdge = { fromId: a, toId: b, notes: (l.note ?? "").trim() ? [(l.note ?? "").trim()] : [], count: 1 };
		byKey.set(key, edge);
		out.push(edge);
	}
	return out;
}

/** 卡片矩形（＝`list` 内布局坐标，与 `--tl-x`／`.aw-tl-rail` 同一坐标系）；`id`＝行标识 */
export interface TlBox {
	id: string;
	x: number;
	y: number;
	w: number;
	h: number;
}

/** 卡片四边中点（引出点）：`side`＝边名、`x`/`y`＝list 内坐标 */
export interface TlAnchor {
	side: "left" | "right" | "top" | "bottom";
	x: number;
	y: number;
}

/** 某卡片四边中点（引出点）＝四个抓取/落点（用户要求＝卡片四边中点各有一个引出点） */
export function tlAnchorPoints(box: TlBox): TlAnchor[] {
	return [
		{ side: "left", x: box.x, y: box.y + box.h / 2 },
		{ side: "right", x: box.x + box.w, y: box.y + box.h / 2 },
		{ side: "top", x: box.x + box.w / 2, y: box.y },
		{ side: "bottom", x: box.x + box.w / 2, y: box.y + box.h },
	];
}

/** 四边中点按边名取一个（面板从某个引出点起手时要知道它的坐标） */
export function tlAnchorOf(box: TlBox, side: TlAnchor["side"]): TlAnchor {
	return tlAnchorPoints(box).find((a) => a.side === side) ?? { side: "left", x: box.x, y: box.y + box.h / 2 };
}

/** 条目的横向偏移（《时间线.md》`- 横偏移：`＝**相对父事件**的布局 px）：未写/非法值一律按 0＝只继承父事件位置 */
export function tlDxOf(r: { dx?: number }): number {
	return r.dx != null && Number.isFinite(r.dx) ? r.dx : 0;
}

/** 折线 `d`（`scene_geometry.relEdgePathD` 的输出＝纯 `M`/`L` 直角折线）→ 顶点序列（解析口径同 `polylineMidpoint`） */
export function tlPolylinePoints(d: string): Array<{ x: number; y: number }> {
	const nums = d.split(/[ML,\s]+/).filter((s) => s.length > 0).map(Number);
	const pts: Array<{ x: number; y: number }> = [];
	for (let i = 0; i + 1 < nums.length; i += 2) {
		if (!Number.isFinite(nums[i]) || !Number.isFinite(nums[i + 1])) continue;
		pts.push({ x: nums[i], y: nums[i + 1] });
	}
	return pts;
}

/** 点到折线的最短距离（逐段「点到线段」取最小；不足两点＝Infinity）＝面板「双击关联线上任意一处」的命中判定 */
export function tlPolylineDistance(pts: readonly { x: number; y: number }[], p: { x: number; y: number }): number {
	let best = Number.POSITIVE_INFINITY;
	for (let i = 1; i < pts.length; i++) {
		const a = pts[i - 1];
		const b = pts[i];
		const vx = b.x - a.x;
		const vy = b.y - a.y;
		const len2 = vx * vx + vy * vy;
		const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / len2)) : 0;
		const d = Math.hypot(p.x - (a.x + vx * t), p.y - (a.y + vy * t));
		if (d < best) best = d;
	}
	return best;
}

/** 连线上的「再一次按下」算不算同一次双击的第二下（时间差 ≤`maxMs` 且屏幕位移 ≤`maxPx`）＝
 *  面板据此把「单击线上＝弹菜单」让位给「双击线上＝直接改说明」＝不出现菜单与输入框同屏、也不叠两层菜单 */
export function tlIsRepeatClick(last: { ms: number; x: number; y: number } | null, now: { ms: number; x: number; y: number }, maxMs: number, maxPx: number): boolean {
	if (!last) return false;
	return now.ms - last.ms <= maxMs && Math.hypot(now.x - last.x, now.y - last.y) <= maxPx;
}

/** 连线落点吸附：在全部卡片（`excludeId`＝起手那张卡片，不吸附到自己）的四边中点里找离 `pt` 最近、
 *  且距离不超过 `maxDist` 的那一个；都不合格返回 null（＝松手处没有可连的卡片） */
export function nearestTlAnchor(pt: { x: number; y: number }, boxes: readonly TlBox[], excludeId: string, maxDist: number): { id: string; anchor: TlAnchor } | null {
	let best: { id: string; anchor: TlAnchor } | null = null;
	let bestD = Number.POSITIVE_INFINITY;
	for (const b of boxes) {
		if (b.id === excludeId) continue;
		for (const a of tlAnchorPoints(b)) {
			const d = Math.hypot(a.x - pt.x, a.y - pt.y);
			if (d <= maxDist && d < bestD) {
				bestD = d;
				best = { id: b.id, anchor: a };
			}
		}
	}
	return best;
}
