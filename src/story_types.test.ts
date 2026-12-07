// v0.4.23+ 字数口径＝Obsidian 状态栏 words 算法（用户拍板）：汉字/假名每字 1、西文单词与数字组各 1、标点符号空白不计。
import test from "node:test";
import assert from "node:assert/strict";

import { countPureWords, countCharsWithPunct } from "./story_types";

void test("countPureWords＝Obsidian 口径：汉字每字 1、中文标点不计", () => {
	assert.equal(countPureWords("你好世界"), 4);
	assert.equal(countPureWords("你好，世界！"), 4, "中文标点不占字数");
	assert.equal(countPureWords("《引言》——第一卷"), 5, "书名号与破折号不占字数");
	assert.equal(countPureWords(""), 0);
});

void test("countPureWords＝Obsidian 口径：西文按词、数字按组（与旧「按字符」口径的分水岭）", () => {
	assert.equal(countPureWords("hello world"), 2, "两个英文单词＝2（旧口径＝10）");
	assert.equal(countPureWords("state-of-the-art"), 1, "连字符连接＝1 个词");
	assert.equal(countPureWords("don't"), 1, "撇号连接＝1 个词");
	assert.equal(countPureWords("2026"), 1, "一串数字＝1（旧口径＝4）");
	assert.equal(countPureWords("3,000"), 1, "千分位数字＝1 组");
	assert.equal(countPureWords("1.5"), 1, "小数＝1 组");
	assert.equal(countPureWords("第3章 OK"), 4, "第+3+章+OK＝4");
});

void test("countPureWords＝Obsidian 口径：假名/韩文/空白处理", () => {
	assert.equal(countPureWords("カタカナ"), 4, "片假名每字 1");
	assert.equal(countPureWords("한글 텍스트"), 2, "韩文连续串＝1 词（同西文口径，逐字的是汉字/假名）");
	assert.equal(countPureWords("  你\n好\t"), 2, "空白不计");
});

void test("countCharsWithPunct 口径不变：全部非空白字符（含标点）", () => {
	assert.equal(countCharsWithPunct("你好，世界！"), 6);
	assert.equal(countCharsWithPunct("a b\tc\nd"), 4);
	assert.equal(countCharsWithPunct(""), 0);
});
