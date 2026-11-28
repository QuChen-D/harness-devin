# Harness⇄Devin

在 Harness 里点一下「⇄ Devin」，把当前这件事交给本机 Devin CLI 去执行；结果回到对话里，由 AI 分析后继续和你聊。

## 为什么

用 Devin 干活最省事的地方是它有包月额度，但每次都要把提示词从 Harness 手动复制到 Devin、再把结果搬回来。这个插件只做搬运的两端：发送和取回。

- 发送：AI 写一份自包含的提示词，经 `devin -p` / `devin -r <id> -p` 发出去。
- 取回：stdout 就是 Devin 的回复，AI 拿到后分析、继续对话。
- 触发：只有你点按钮或发「⇄Devin」暗号才发，不会自动调用。

## 安装

```
dsh plugin --profile <profile> add harness-devin
```

或者用 Harness 的插件面板「添加插件」填 `harness-devin`。

要求：

- Devin Desktop 已安装，且 `devin auth login` 登录过一次。
- 建议模型 `swe-2-high`（Devin 模型清单里标 Free，不额外计费）。

## 用法

1. 正常和 Harness 对话，讨论到可以动手。
2. 点 AI 回复旁的「⇄ Devin」。
3. AI 生成提示词并发出；Devin 执行完把结果交回来，AI 分析后继续回你。
4. 手机上：消息以「⇄Devin」开头即可。

## 配置

`cordis.patch.yml` 里 `harness-devin` 的 `config`：

| 键 | 默认 | 说明 |
|---|---|---|
| `devinPath` | Desktop 自带 CLI 路径 | Devin CLI 可执行文件 |
| `model` | `swe-2-high` | 传给 `--model` |
| `permissionMode` | `accept-edits` | 权限模式 |
| `cwd` | 空 | Devin 工作目录；空则用会话目录 |
| `timeoutMs` | `900000` | 超时毫秒数 |

## 限制

- CLI 未登录时报错，需要先 `devin auth login`。
- CLI 会话不出现在 Devin Desktop 的会话列表里（两套会话）。
- 同时只允许一条任务；长任务会等到超时。
- 同一目录复用一个 Devin 会话，按目录索引记录在 `$DSH_HOME/harness-devin/state.json`。

## 开发

```
node --check index.js && node --check client.js
```

MIT License.
