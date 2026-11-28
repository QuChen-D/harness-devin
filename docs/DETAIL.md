# Harness⇄Devin

把当前对话里的任务交给本机 Devin CLI 执行，结果回到对话里由 AI 分析。

## 它解决什么

你在 Harness 里和 AI 把活讨论清楚，觉得可以动手了，点一下助手消息旁的「⇄ Devin」：AI 会写一份自包含的提示词，通过本机 Devin CLI（`devin -p`）发出去，拿到 Devin 的输出后分析结果，再继续和你对话。不用再手动复制粘贴。

它只在你明确点按钮（或手机端发「⇄Devin」暗号）时调用 Devin，任何对话都不会自动把内容发出去。

## 使用前提

1. 本机装了 Devin Desktop，并且 CLI 已登录：`devin auth login`（一次性）。
2. 模型建议用 `swe-2-high`：在 Devin 的模型清单里标 Free，不额外计费。可在插件配置里改。

## 安装

```
dsh plugin --profile <你用的 profile> add harness-devin
```

装卸后重启 Harness，在任意对话的助手消息旁会出现「⇄ Devin」按钮。

## 配置

在 profile 的 `cordis.patch.yml` 里改 `harness-devin` 这一行的 `config`：

```yaml
config:
  devinPath: 'C:\app\Devin\resources\app\extensions\windsurf\devin\bin\devin.exe'
  model: swe-2-high
  permissionMode: accept-edits
  cwd: ''
  timeoutMs: 900000
```

- `devinPath`：Devin CLI 可执行文件路径，默认是 Desktop 自带的那份。
- `model`：传给 `--model` 的模型名。
- `permissionMode`：`accept-edits`（默认，允许改代码）/ `auto` / `smart` / `dangerous`。
- `cwd`：Devin 的工作目录；留空则用点按钮时记录的会话目录。
- `timeoutMs`：单次调用的超时毫秒数，默认 15 分钟。

## 会话

同一个工作目录复用同一个 Devin 会话（第一次 `devin -p` 建会话后记下 id，之后用 `-r <id>`）。映射存在 `$DSH_HOME/harness-devin/state.json`，按目录索引，不需要猜。

## 限制

- 需要 Devin CLI 已登录；登录过一次即可。
- Devin 跑的任务不会显示在 Devin Desktop 的会话列表里（CLI 会话与应用会话是两套）。
- 一次只允许一条任务在跑；长任务会一直等到超时。
- 手机上暂时用暗号：消息以「⇄Devin」开头，AI 会按同样流程处理。
