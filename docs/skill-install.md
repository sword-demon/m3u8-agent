# Agent Skill 安装指南：m3u8-download

`m3u8-download` 是随本仓库维护的 agent skill：告诉 agent 如何用本项目的驱动脚本（Playwright + `scripts/live-check.mjs`）从一个 m3u8 链接解析清单并导出 MP4，以及如何用本地加密 fixture 自测。

- 真身目录：`.agents/skills/m3u8-download/`
  - `SKILL.md`：agent 要读的指令（唯一需要维护的文档）
  - `fixture.mjs`：本地 AES-128 HLS 测试源，没有真实链接时用来验证链路
- Claude Code 入口：`.claude/skills/m3u8-download`（指向真身的符号链接）

## 前置条件

skill 本身不下载视频，它驱动本仓库的打包产物。任何 agent 执行前都先确认：

```bash
test -x 'release/mac-arm64/M3U8 Agent.app/Contents/MacOS/M3U8 Agent' && echo app-ok
```

没有 `app-ok` 就先按项目 README 打包，再使用本 skill。

## Claude Code

本仓库内已就绪，无需安装：Claude Code 会从 `.claude/skills/` 自动发现，说「下载这个 m3u8」「解析这个视频链接」即可触发，也可以直接 `/m3u8-download`。

想在别的项目或全局复用，把真身链接到用户级技能目录：

```bash
mkdir -p ~/.claude/skills
ln -s /Volumes/MOVESPEED/study/m3u8-agent/.agents/skills/m3u8-download ~/.claude/skills/m3u8-download
```

不能建符号链接时改为复制（之后 skill 更新需要重新复制）：

```bash
cp -R .agents/skills/m3u8-download ~/.claude/skills/
```

## 其他 Agent

主流 agent 没有统一的 skill 目录，做法都是把一段「使用指引」写进各自的规则/指令文件，指向 `SKILL.md`。可复用的片段：

```markdown
## m3u8 视频下载
需要解析或下载 m3u8/HLS 视频时，先阅读 `.agents/skills/m3u8-download/SKILL.md`，
严格按其中的命令执行（用 `scripts/live-check.mjs`），不要另写下载器。
```

| Agent | 写到哪里 | 备注 |
|---|---|---|
| OpenAI Codex CLI | `AGENTS.md`（仓库根） | Codex 自动读取 |
| OpenCode | `AGENTS.md` | 与 Codex 共用，OpenCode 也读 AGENTS.md |
| Cursor | `.cursor/rules/m3u8-download.mdc` | 需要 frontmatter，见下 |
| GitHub Copilot（VS Code） | `.github/instructions/m3u8-download.instructions.md` 或 `.github/copilot-instructions.md` | instructions 文件需要 `applyTo`，见下 |
| Gemini CLI | `GEMINI.md` | 支持 `@路径` 导入，见下 |
| Windsurf | `.windsurf/rules/m3u8-download.md` | 需要 `trigger`，见下 |
| Cline | `.clinerules/m3u8-download.md` | `.clinerules` 目录内文件全部加载 |
| Roo Code | `.roo/rules/m3u8-download.md` | 目录内文件全部加载 |
| Continue | `.continue/rules/m3u8-download.md` | 需要 frontmatter，见下 |
| Aider | `CONVENTIONS.md` 或 `aider --read .agents/skills/m3u8-download/SKILL.md` | |
| Kiro | `.kiro/steering/m3u8-download.md` | steering 文件全部加载 |

各工具带 frontmatter 的写法（正文均为上面的指引片段）：

**Cursor** — `.cursor/rules/m3u8-download.mdc`

```markdown
---
description: 从 m3u8 链接解析并下载视频
globs:
alwaysApply: false
---
```

**GitHub Copilot** — `.github/instructions/m3u8-download.instructions.md`

```markdown
---
applyTo: "**"
---
```

**Continue** — `.continue/rules/m3u8-download.md`

```markdown
---
description: 从 m3u8 链接解析并下载视频
alwaysApply: false
---
```

**Windsurf** — `.windsurf/rules/m3u8-download.md`

```markdown
---
trigger: model_decision
description: 从 m3u8 链接解析并下载视频
---
```

**Gemini CLI** — `GEMINI.md` 中加入一行导入（路径相对 `GEMINI.md`）：

```markdown
@.agents/skills/m3u8-download/SKILL.md
```

> 以上规则文件写法按各工具当前文档给出；本机实际验证过的只有 Claude Code 的自动发现与端到端下载，其余片段未逐个安装验证。

## 跨目录 / 跨机器

skill 执行时依赖仓库内的 `scripts/live-check.mjs` 和 `release/mac-arm64` 打包产物，所以「安装」只是让 agent 知道入口，执行仍要在仓库根目录下进行。换机器时先准备打包产物（`release/` 不进 git），再按上面的方式注册。

## 验证安装

- Claude Code：`/m3u8-download`，或说「下载这个 m3u8：<链接>」；agent 应先跑前置检查，再执行 `scripts/live-check.mjs`。
- 其他 agent：问「下载 m3u8 视频用什么命令」，回答应指向 `.agents/skills/m3u8-download/SKILL.md` 与 `scripts/live-check.mjs`。

## 维护

- 只改 `.agents/skills/m3u8-download/SKILL.md` 和 `fixture.mjs`；`.claude/skills/m3u8-download` 是符号链接，不用动。
- 改了命令就实跑一遍再提交，`SKILL.md` 里的每个命令都应是能跑通的。
