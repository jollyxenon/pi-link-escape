# pi-link-escape

在 WSL 中运行 Pi Coding Agent、通过 Windows Terminal 打开蓝链（`Ctrl + 点击`）时，自动把不兼容的 Linux / 相对路径链接在渲染前原地改写为 Windows Terminal 可识别的 `file://` URI。

## 转换规则（仅影响显示，不改历史消息与模型上下文）

- `/mnt/<盘符>/...`（含 `file:///mnt/...` 与裸路径）→ `file:///<盘符>:/...`
- 其他 WSL 内 Linux 路径（如 `file:///home/...`、`~/...`）→ `file://wsl.localhost/<WSL发行版名>/...`
- 相对路径与短文件名（如 `[笔记](pep-to-cc-ogm-ls.md)`、`[代码](src/app.ts:42)`）→ 按当前 Pi 会话工作目录（`cwd`）补全后再按上述规则转换
- 自动去掉 Windows 无法直接打开的行号后缀（`:42`、`:42:7`、`#L10-L20`）
- 保留中文等非 ASCII 字符原文，仅转义空格、括号等 ASCII 特殊字符，避免 `wsl.localhost` 路径乱码
- 自动跳过网页链接、锚点、图片、已是合法 Windows/WSL 格式的 `file://` 链接，以及行内代码和代码块

## 安装与验证

```bash
# 安装到 Pi
pi install ~/pi-extension/pi-link-escape

# 运行测试
npm test
```
