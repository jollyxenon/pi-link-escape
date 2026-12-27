import assert from "node:assert/strict";
import test from "node:test";
import { rewriteMarkdownLinks } from "./index.ts";

const wslOnD = {
	cwd: "/mnt/d/UndergraduateStudy/SI152/Project",
	home: "/home/xenon",
	distro: "Ubuntu",
	wsl: true,
};

const wslOnHome = {
	cwd: "/home/xenon/AskQuestions",
	home: "/home/xenon",
	distro: "Ubuntu",
	wsl: true,
};

test("rewrites WSL file://, relative file names, ~/, POSIX paths, and strips line anchors", () => {
	const input = [
		"查看 [笔记](file:///mnt/d/UndergraduateStudy/SI152/Project/pep-to-cc-ogm-ls.md)",
		"相对文件名 [pep](pep-to-cc-ogm-ls.md) 与 [带行号](src/app.ts:42:7) 和 [锚点](pep-to-cc-ogm-ls.md#L10-L20)",
		"WSL 内路径 [配置](file:///home/xenon/.pi/agent/settings.json) 与 [家目录](~/.pi/agent/settings.json)",
		"中文与括号 [文档](file:///mnt/d/课程/笔记 (1).md#L5)",
		"裸路径 [直接](/mnt/c/Users/xenon/a.txt) 和参考链接 [ref]",
		"",
		"[ref]: file:///mnt/d/UndergraduateStudy/SI152/Project/ref.md",
	].join("\n");

	const expected = [
		"查看 [笔记](file:///D:/UndergraduateStudy/SI152/Project/pep-to-cc-ogm-ls.md)",
		"相对文件名 [pep](file:///D:/UndergraduateStudy/SI152/Project/pep-to-cc-ogm-ls.md) 与 [带行号](file:///D:/UndergraduateStudy/SI152/Project/src/app.ts) 和 [锚点](file:///D:/UndergraduateStudy/SI152/Project/pep-to-cc-ogm-ls.md)",
		"WSL 内路径 [配置](file://wsl.localhost/Ubuntu/home/xenon/.pi/agent/settings.json) 与 [家目录](file://wsl.localhost/Ubuntu/home/xenon/.pi/agent/settings.json)",
		"中文与括号 [文档](file:///D:/课程/笔记%20%281%29.md)",
		"裸路径 [直接](file:///C:/Users/xenon/a.txt) 和参考链接 [ref]",
		"",
		"[ref]: file:///D:/UndergraduateStudy/SI152/Project/ref.md",
	].join("\n");

	assert.equal(rewriteMarkdownLinks(input, wslOnD), expected);
});

test("resolves relative file_name under WSL Linux cwd to wsl.localhost and decodes percent-encoded UTF-8", () => {
	const input = [
		"[readme](README.md)",
		"[nested](./docs/指南.md)",
		"[encoded](file:///home/xenon/%E6%96%87%E6%A1%A3/a%20b.md)",
		"裸链接 file:///mnt/d/foo/bar.md",
	].join("\n");

	const expected = [
		"[readme](file://wsl.localhost/Ubuntu/home/xenon/AskQuestions/README.md)",
		"[nested](file://wsl.localhost/Ubuntu/home/xenon/AskQuestions/docs/指南.md)",
		"[encoded](file://wsl.localhost/Ubuntu/home/xenon/文档/a%20b.md)",
		"裸链接 file:///D:/foo/bar.md",
	].join("\n");

	assert.equal(rewriteMarkdownLinks(input, wslOnHome), expected);
});

test("leaves web links, anchors, images, valid Windows URIs, and code untouched", () => {
	const input = [
		"[Web](https://example.com:8080/a.md) [Mail](mailto:a@b.com) [Anchor](#sec) [Local](localhost:3000)",
		"[Win](file:///D:/ok.md) [WSL](file://wsl.localhost/Ubuntu/home/xenon/ok.md)",
		"![图](diagram.png)",
		"行内代码 `[不改](file:///mnt/d/a.md)` 和 `[不改](README.md)`",
		"```md",
		"[代码块不改](file:///mnt/d/a.md)",
		"[代码块相对路径不改](README.md)",
		"```",
	].join("\n");

	assert.equal(rewriteMarkdownLinks(input, wslOnD), input);
});
