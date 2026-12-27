import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export interface LinkEscapeOptions {
	/** Current session working directory used to resolve relative paths. */
	cwd?: string;
	/** User home directory used to expand ~/ paths. */
	home?: string;
	/** WSL distro name used for file://wsl.localhost/<distro>/... URIs. */
	distro?: string;
	/** Override WSL environment detection. */
	wsl?: boolean;
}

const WSL_MNT_RE = /^\/mnt\/([a-z])(?:\/(.*))?$/i;
const WIN_DRIVE_PATH_RE = /^([a-z]):[\\/](.*)$/i;
const NON_FILE_SCHEME_RE = /^(?:[a-z][a-z\d+.-]*:\/\/|(?:mailto|tel|data|javascript|vscode):)/i;
const HOST_OR_WEB_RE = /^(?:localhost|\d{1,3}(?:\.\d{1,3}){3}|\[[\da-f:]+\])(?::\d+)?(?:[/?#]|$)|^www\.|^[^\s/@]+@[^\s/@]+\.[a-z]{2,}$/i;
const FILE_URI_RE = /^file:\/\/([^/?#]*)(\/[^?#]*)(?:[?#].*)?$/i;
const EXT_FRAGMENT_RE = /(\.[a-z\d]+(?::\d+(?:[-:]\d+)?)?)[?#].*$/i;
const LINE_ANCHOR_RE = /#L\d+(?:C\d+)?(?:-L?\d+(?:C\d+)?)?$/i;
const LINE_SUFFIX_RE = /:\d+(?:[-:]\d+)?$/;
const SAFE_URI_ASCII_RE = /[A-Za-z0-9\-._~!$&'*+,;=:@/]/;
const BARE_LINUX_FILE_URI_RE = /^file:\/\/(?:localhost)?\/(?!\/?[A-Za-z]:)[^\s\x00-\x1f"'<>`)\]}]+/i;

/** Detect whether Pi is running inside WSL. */
export function isWslEnvironment(
	env: NodeJS.ProcessEnv = process.env,
	platform: NodeJS.Platform = process.platform,
): boolean {
	return platform === "linux" && Boolean(env.WSL_DISTRO_NAME || env.WSL_INTEROP);
}

/**
 * Percent-encode ASCII characters that break URI or Markdown link parsing,
 * while keeping non-ASCII UTF-8 characters intact so Windows' wsl.localhost
 * bridge does not mojibake CJK filenames.
 */
function escapeUriPath(rawPath: string): string {
	let out = "";
	for (const ch of rawPath) {
		const cp = ch.codePointAt(0);
		if (cp === undefined) continue;
		if (cp > 0x7f || SAFE_URI_ASCII_RE.test(ch)) {
			out += ch;
		} else {
			out += `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`;
		}
	}
	return out;
}

/** Decode percent-escapes when valid; otherwise keep the original string. */
function safeDecodeUri(value: string): string {
	if (!/%[0-9a-fA-F]{2}/.test(value)) return value;
	try {
		return decodeURIComponent(value);
	} catch {
		return value;
	}
}

/** Convert an absolute POSIX path into a Windows Terminal-openable file:// URI. */
function posixPathToFileUri(absPath: string, options: LinkEscapeOptions): string {
	const wsl = options.wsl ?? isWslEnvironment();
	if (wsl) {
		const mnt = WSL_MNT_RE.exec(absPath);
		if (mnt) {
			const drive = mnt[1].toUpperCase();
			const rest = mnt[2] ?? "";
			return `file:///${drive}:/${escapeUriPath(rest)}`;
		}
		const distro = options.distro ?? process.env.WSL_DISTRO_NAME ?? "";
		if (distro) {
			return `file://wsl.localhost/${distro}${escapeUriPath(absPath)}`;
		}
	}
	return pathToFileURL(absPath).href;
}

/**
 * Convert a Markdown link destination into a Windows Terminal-openable file:// URI.
 * Returns undefined when the link should be left untouched.
 */
export function escapeLinkHref(href: string, options: LinkEscapeOptions = {}): string | undefined {
	const trimmed = href.trim();
	if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("?") || trimmed.startsWith("//")) {
		return undefined;
	}

	// 1. Handle existing file:// URIs: keep valid Windows/WSL URIs, convert Linux paths.
	if (/^file:\/\//i.test(trimmed)) {
		const match = FILE_URI_RE.exec(trimmed);
		if (!match) return undefined;
		const host = match[1].toLowerCase();
		if (host !== "" && host !== "localhost") return undefined;

		const rawPath = match[2];
		if (/^\/[a-z]:/i.test(rawPath)) return undefined;

		const posixPath = safeDecodeUri(rawPath).replace(LINE_SUFFIX_RE, "");
		if (!posixPath) return undefined;
		return posixPathToFileUri(resolve(posixPath), options);
	}

	// 2. Leave web links, non-file protocols, hosts, and emails untouched.
	if (NON_FILE_SCHEME_RE.test(trimmed) || HOST_OR_WEB_RE.test(trimmed)) {
		return undefined;
	}

	// 3. Handle explicit Windows drive paths such as D:/foo/bar.md.
	const winDrive = WIN_DRIVE_PATH_RE.exec(trimmed);
	if (winDrive) {
		const drive = winDrive[1].toUpperCase();
		const rest = winDrive[2]
			.replaceAll("\\", "/")
			.replace(EXT_FRAGMENT_RE, "$1")
			.replace(LINE_ANCHOR_RE, "")
			.replace(LINE_SUFFIX_RE, "");
		return `file:///${drive}:/${escapeUriPath(safeDecodeUri(rest))}`;
	}

	// 4. Resolve local absolute, ~/, and relative (including bare file_name) paths.
	let target = trimmed
		.replace(EXT_FRAGMENT_RE, "$1")
		.replace(LINE_ANCHOR_RE, "")
		.replace(LINE_SUFFIX_RE, "");
	if (!target) return undefined;

	target = safeDecodeUri(target);
	const home = options.home ?? homedir();
	if (target === "~" || target.startsWith("~/")) {
		target = home + target.slice(1);
	}

	const cwd = options.cwd ?? process.cwd();
	const absPath = isAbsolute(target) ? resolve(target) : resolve(cwd, target);
	return posixPathToFileUri(absPath, options);
}

/** Find the closing `]` for a Markdown link label starting at `[` (index `start`). */
function findLabelEnd(text: string, start: number): number {
	let depth = 0;
	for (let i = start; i < text.length; i++) {
		const ch = text[i];
		if (ch === "\\") {
			i++;
			continue;
		}
		if (ch === "`") {
			let ticks = 1;
			while (text[i + ticks] === "`") ticks++;
			const close = text.indexOf("`".repeat(ticks), i + ticks);
			if (close !== -1) {
				i = close + ticks - 1;
				continue;
			}
		}
		if (ch === "[") depth++;
		else if (ch === "]") {
			depth--;
			if (depth === 0) return i;
		}
	}
	return -1;
}

/** Parse a Markdown inline link destination starting at `(` (index `openParen`). */
function parseInlineDestination(
	text: string,
	openParen: number,
): { end: number; href: string; titleSuffix: string; angleBracketed: boolean } | undefined {
	let i = openParen + 1;
	while (i < text.length && (text[i] === " " || text[i] === "\t")) i++;

	// Angle-bracket destination: (<path with spaces>)
	if (text[i] === "<") {
		const closeAngle = text.indexOf(">", i + 1);
		if (closeAngle === -1 || text.slice(i + 1, closeAngle).includes("\n")) return undefined;
		const closeParen = text.indexOf(")", closeAngle + 1);
		if (closeParen === -1 || text.slice(closeAngle + 1, closeParen).includes("\n")) return undefined;
		return {
			end: closeParen,
			href: text.slice(i + 1, closeAngle),
			titleSuffix: text.slice(closeAngle + 1, closeParen),
			angleBracketed: true,
		};
	}

	// Standard destination: read until matching `)` on the same line, supporting balanced parens.
	let parenDepth = 0;
	let end = -1;
	for (let j = i; j < text.length; j++) {
		const ch = text[j];
		if (ch === "\n") return undefined;
		if (ch === "\\") {
			j++;
			continue;
		}
		if (ch === "(") parenDepth++;
		else if (ch === ")") {
			if (parenDepth === 0) {
				end = j;
				break;
			}
			parenDepth--;
		}
	}
	if (end === -1) return undefined;

	const rawInside = text.slice(i, end).trimEnd();
	const titleMatch = /^(.*?)([ \t]+(?:"[^"]*"|'[^']*'))$/.exec(rawInside);
	const href = titleMatch ? titleMatch[1] : rawInside;
	const titleSuffix = titleMatch ? titleMatch[2] : "";
	return { end, href, titleSuffix, angleBracketed: false };
}

/** Rewrite local links on a single non-code Markdown line while skipping inline code spans. */
function rewriteLine(line: string, options: LinkEscapeOptions): string {
	// Reference link definition: [id]: destination
	const refMatch = /^([ ]{0,3}\[[^\]]+\]:[ \t]*)(<[^>\n]+>|\S+)(.*)$/.exec(line);
	if (refMatch) {
		const rawDest = refMatch[2];
		const isAngle = rawDest.startsWith("<") && rawDest.endsWith(">");
		const inner = isAngle ? rawDest.slice(1, -1) : rawDest;
		const converted = escapeLinkHref(inner, options);
		if (converted) {
			return `${refMatch[1]}${isAngle ? `<${converted}>` : converted}${refMatch[3]}`;
		}
		return line;
	}

	let out = "";
	let i = 0;
	while (i < line.length) {
		// Skip inline code spans verbatim.
		if (line[i] === "`") {
			let ticks = 1;
			while (line[i + ticks] === "`") ticks++;
			const close = line.indexOf("`".repeat(ticks), i + ticks);
			if (close !== -1) {
				out += line.slice(i, close + ticks);
				i = close + ticks;
				continue;
			}
			out += line.slice(i, i + ticks);
			i += ticks;
			continue;
		}

		// Handle inline links `[label](href)` while skipping images `![alt](src)`.
		if (line[i] === "[") {
			const isImage = i > 0 && line[i - 1] === "!" && (i < 2 || line[i - 2] !== "\\");
			const labelEnd = findLabelEnd(line, i);
			if (!isImage && labelEnd !== -1 && line[labelEnd + 1] === "(") {
				const parsed = parseInlineDestination(line, labelEnd + 1);
				if (parsed) {
					const converted = escapeLinkHref(parsed.href, options);
					if (converted) {
						const labelPart = line.slice(i, labelEnd + 1);
						const destPart = parsed.angleBracketed ? `<${converted}>` : converted;
						out += `${labelPart}(${destPart}${parsed.titleSuffix})`;
						i = parsed.end + 1;
						continue;
					}
					out += line.slice(i, parsed.end + 1);
					i = parsed.end + 1;
					continue;
				}
			}
		}

		// Handle angle-bracket autolinks `<file:///...>`.
		if (line[i] === "<") {
			const closeAngle = line.indexOf(">", i + 1);
			if (closeAngle !== -1) {
				const inner = line.slice(i + 1, closeAngle);
				if (/^file:\/\//i.test(inner)) {
					const converted = escapeLinkHref(inner, options);
					if (converted) {
						out += `<${converted}>`;
						i = closeAngle + 1;
						continue;
					}
				}
			}
		}

		// Handle bare Linux file:// URIs in plain text.
		if ((line[i] === "f" || line[i] === "F") && line.slice(i, i + 7).toLowerCase() === "file://") {
			const bareMatch = BARE_LINUX_FILE_URI_RE.exec(line.slice(i));
			if (bareMatch) {
				const converted = escapeLinkHref(bareMatch[0], options);
				if (converted) {
					out += converted;
					i += bareMatch[0].length;
					continue;
				}
			}
		}

		out += line[i];
		i++;
	}
	return out;
}

/**
 * Rewrite Markdown links in place for display, skipping fenced code blocks and inline code.
 */
export function rewriteMarkdownLinks(markdown: string, options: LinkEscapeOptions = {}): string {
	const lines = markdown.split("\n");
	let fenceChar = "";
	let fenceLen = 0;

	const rewritten = lines.map((line) => {
		const fenceMatch = /^[ ]{0,3}(`{3,}|~{3,})/.exec(line);
		if (fenceMatch) {
			const marker = fenceMatch[1];
			if (!fenceChar) {
				fenceChar = marker[0];
				fenceLen = marker.length;
			} else if (marker[0] === fenceChar && marker.length >= fenceLen && /^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/.test(line)) {
				fenceChar = "";
				fenceLen = 0;
			}
			return line;
		}
		if (fenceChar) return line;
		return rewriteLine(line, options);
	});

	return rewritten.join("\n");
}

/** Pi extension entry: rewrite WSL/relative links before Pi renders Markdown. */
export default function (pi: ExtensionAPI) {
	let cwd = process.cwd();

	pi.on("session_start", (_event, ctx) => {
		cwd = ctx.cwd;
	});

	pi.registerMarkdownTransformer(
		(markdown) => {
			if (!isWslEnvironment()) return markdown;
			return rewriteMarkdownLinks(markdown, { cwd });
		},
		{
			messageTypes: ["assistant", "assistant-thinking", "custom", "summary"],
		},
	);
}
