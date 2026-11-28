/**
 * harness-devin — 把当前对话里的任务交给本机 Devin CLI 执行，结果回到对话里由 AI 分析。
 *
 * 显式触发：只有用户点「⇄ Devin」按钮（或手机端发暗号）才真正调用 Devin。
 * 发送放在宿主进程里做（不在工具沙箱里），走 `devin -p` / `devin -r <id> -p`，stdout 就是回复。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';

export const inject = ['tools', 'webServer'];

const DEFAULT_EXE = 'C:\\app\\Devin\\resources\\app\\extensions\\windsurf\\devin\\bin\\devin.exe';
const DEFAULT_MODEL = 'swe-2-high';
const DEFAULT_TIMEOUT_MS = 15 * 60 * 1000;
const MAX_TEXT = 12000;

const HANDOFF_TEXT = [
  '【Harness⇄Devin】用户点了「交给 Devin」。',
  '请把上一条助手回复对应的任务写成一份自包含的提示词（目标、涉及文件或路径、验收标准、约束），调用 devin_run 发给 Devin；',
  '拿到输出后分析结果（做了什么、有没有失败、下一步），再继续和用户对话。不要原样转述 Devin 的输出。'
].join('');

const WORK_HINT = [
  'Harness⇄Devin：当用户点「⇄ Devin」按钮（你会收到一条以【Harness⇄Devin】开头的用户消息），或用户消息以「⇄Devin」开头时，表示用户要把当前任务交给本机 Devin 执行。',
  '做法：把任务写成一份自包含的提示词（目标、涉及文件或路径、验收标准、约束），调用 devin_run 发出；拿到返回文本后分析结果（做了什么、有没有失败、下一步），再和用户继续对话，不要原样转述。',
  '没有按钮点击或暗号时，不要把内容发给 Devin。'
].join('\n');

function homeDir() {
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
}

function stateFile() {
  return path.join(homeDir(), 'harness-devin', 'state.json');
}

function readState() {
  try {
    const raw = fs.readFileSync(stateFile(), 'utf8');
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object') return { sessions: {}, lastCwd: '' };
    if (!value.sessions || typeof value.sessions !== 'object') value.sessions = {};
    if (typeof value.lastCwd !== 'string') value.lastCwd = '';
    return value;
  } catch {
    return { sessions: {}, lastCwd: '' };
  }
}

function writeState(state) {
  try {
    fs.mkdirSync(path.dirname(stateFile()), { recursive: true });
    fs.writeFileSync(stateFile(), JSON.stringify(state, null, 2), 'utf8');
  } catch {
    // 状态写不进去不影响本次调用。
  }
}

function stripAnsi(text) {
  return String(text || '').replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '');
}

function resolveSettings(config) {
  const value = config && typeof config === 'object' ? config : {};
  return {
    exe: typeof value.devinPath === 'string' && value.devinPath.trim() ? value.devinPath.trim() : DEFAULT_EXE,
    model: typeof value.model === 'string' && value.model.trim() ? value.model.trim() : DEFAULT_MODEL,
    permissionMode: typeof value.permissionMode === 'string' ? value.permissionMode.trim() : 'accept-edits',
    cwd: typeof value.cwd === 'string' && value.cwd.trim() ? path.resolve(value.cwd.trim()) : '',
    timeoutMs: Number.isFinite(value.timeoutMs) && value.timeoutMs > 0 ? value.timeoutMs : DEFAULT_TIMEOUT_MS
  };
}

function runProcess(exe, args, cwd, timeoutMs) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(exe, args, { cwd, windowsHide: true, env: process.env });
    } catch (error) {
      reject(new Error('启动 Devin CLI 失败：' + (error && error.message ? error.message : error)));
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch { /* ignore */ }
      reject(new Error(`Devin 超过 ${Math.round(timeoutMs / 1000)} 秒没有返回，已中止。`));
    }, timeoutMs);
    child.stdout.on('data', chunk => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', chunk => { stderr += chunk.toString('utf8'); });
    child.on('error', error => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error('启动 Devin CLI 失败：' + (error && error.message ? error.message : error)));
    });
    child.on('close', code => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout: stripAnsi(stdout).trim(), stderr: stripAnsi(stderr).trim() });
    });
  });
}

function listSessions(exe, cwd) {
  return runProcess(exe, ['list', '--format', 'json'], cwd, 60000)
    .then(result => {
      if (result.code !== 0) return [];
      const start = result.stdout.indexOf('[');
      if (start < 0) return [];
      try {
        const parsed = JSON.parse(result.stdout.slice(start));
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    })
    .catch(() => []);
}

function newestSession(sessions, cwd) {
  const wanted = String(cwd || '').toLowerCase();
  const sameDir = sessions.filter(s => String(s.working_directory || '').toLowerCase() === wanted);
  const list = sameDir.length > 0 ? sameDir : sessions;
  let best = null;
  for (const session of list) {
    if (!session || typeof session.id !== 'string') continue;
    if (!best || Number(session.last_activity_at || 0) > Number(best.last_activity_at || 0)) best = session;
  }
  return best;
}

export function apply(ctx, config) {
  const settings = resolveSettings(config);
  const state = readState();
  if (settings.cwd) state.lastCwd = settings.cwd;

  let busy = false;

  async function devinRun(args, exec) {
    if (busy) throw new Error('已经有一条任务在 Devin 里跑了，等它结束再发。');
    const prompt = typeof args.prompt === 'string' ? args.prompt.trim() : '';
    if (!prompt) throw new Error('prompt 不能为空');
    const cwd = path.resolve(
      args.cwd || state.lastCwd || settings.cwd || (exec && exec.cwd) || process.cwd()
    );
    let sessionId = state.sessions[cwd.toLowerCase()] || '';
    const timeoutMs = Number.isFinite(args.timeoutSec) && args.timeoutSec > 0
      ? Math.min(args.timeoutSec * 1000, 60 * 60 * 1000)
      : settings.timeoutMs;

    const argv = [];
    if (sessionId) argv.push('-r', sessionId);
    argv.push('-p', prompt);
    argv.push('--model', settings.model);
    argv.push('--respect-workspace-trust', 'false');
    if (settings.permissionMode) argv.push('--permission-mode', settings.permissionMode);

    busy = true;
    state.lastCwd = cwd;
    let result;
    try {
      result = await runProcess(settings.exe, argv, cwd, timeoutMs);
    } finally {
      busy = false;
    }

    if (result.code !== 0) {
      const detail = result.stderr || result.stdout || `Devin 退出码 ${result.code}`;
      throw new Error(detail.slice(0, 2000));
    }

    let text = result.stdout || '(Devin 没有输出文字)';
    if (!sessionId) {
      const sessions = await listSessions(settings.exe, cwd);
      const newest = newestSession(sessions, cwd);
      if (newest) {
        sessionId = newest.id;
        state.sessions[cwd.toLowerCase()] = sessionId;
      }
    }
    writeState(state);

    if (text.length > MAX_TEXT) {
      text = text.slice(0, MAX_TEXT) + `\n\n…（已截断，原文 ${text.length} 字符）`;
    }
    return { text, sessionId, exitCode: result.code, cwd };
  }

  const tool = {
    name: 'devin_run',
    description: '把一份提示词发给本机 Devin CLI 执行并拿回结果。同一工作目录复用同一个 Devin 会话，stdout 就是 Devin 的回复。',
    parameters: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: '自包含的任务提示词：目标、涉及文件或路径、验收标准、约束。必填。'
        },
        cwd: {
          type: 'string',
          description: '在哪个目录跑 Devin；省略时用点按钮时记录的目录或插件配置。'
        },
        timeoutSec: {
          type: 'number',
          description: '超时秒数；省略取插件配置（默认 900 秒）。'
        }
      },
      required: ['prompt'],
      additionalProperties: false
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          sessionId: { type: 'string' },
          exitCode: { type: 'number' },
          cwd: { type: 'string' }
        },
        required: ['text']
      },
      render: (_args, value) => [{ type: 'text', text: value.text }]
    },
    execute: async (args, exec) => devinRun(args || {}, exec || {})
  };

  ctx.effect(() => ctx.tools.register(tool), 'harness-devin: devin_run');

  {
    const prompt = ctx.get('systemPrompt');
    if (prompt) {
      ctx.effect(() => prompt.section({
        name: 'harness-devin:work',
        order: 642,
        text: WORK_HINT
      }), 'harness-devin: 交接约定');
    }
  }

  function rememberCwd(cwd) {
    if (!cwd) return;
    state.lastCwd = cwd;
    writeState(state);
  }

  function handoff(args) {
    const sessionId = typeof args.sessionId === 'string' ? args.sessionId : '';
    const sessions = ctx.get('sessions');
    const session = sessions && sessionId ? sessions.get(sessionId) : undefined;
    const cwd = path.resolve(
      (session && typeof session.cwd === 'string' && session.cwd) || settings.cwd || process.cwd()
    );
    rememberCwd(cwd);

    const agents = ctx.get('agents');
    const agent = agents && sessionId ? agents.get(sessionId) : undefined;
    if (!agent) throw new Error('这个会话不在内存里了，刷新页面再试。');
    if (agent.status && agent.status !== 'idle') throw new Error('上一轮还在跑，等它结束再点。');

    const message = {
      id: randomUUID(),
      role: 'user',
      content: [{ type: 'text', text: HANDOFF_TEXT }],
      source: { kind: 'user' }
    };
    agent.followup(message);
    return { ok: true, cwd, sessionId: state.sessions[cwd.toLowerCase()] || '' };
  }

  function readJsonBody(req) {
    return new Promise((resolve, reject) => {
      let raw = '';
      req.on('data', chunk => { raw += chunk; });
      req.on('end', () => {
        try { resolve(raw ? JSON.parse(raw) : {}); } catch (error) { reject(error); }
      });
      req.on('error', reject);
    });
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: '/harness-devin/api',
    handler: async (req, res) => {
      const send = (status, body) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (req.method !== 'POST') return send(405, { ok: false, error: 'method not allowed' });
      let payload;
      try {
        payload = await readJsonBody(req);
      } catch {
        return send(200, { ok: false, error: '请求体不是合法 JSON' });
      }
      try {
        const method = payload && payload.method;
        const args = (payload && payload.args) || {};
        if (method === 'handoff') return send(200, { ok: true, result: handoff(args) });
        if (method === 'info') {
          return send(200, {
            ok: true,
            result: {
              exe: settings.exe,
              model: settings.model,
              permissionMode: settings.permissionMode,
              cwd: state.lastCwd || settings.cwd,
              sessions: state.sessions
            }
          });
        }
        return send(200, { ok: false, error: `未知方法: ${String(method)}` });
      } catch (error) {
        return send(200, { ok: false, error: error && error.message ? error.message : '未知错误' });
      }
    }
  }), 'harness-devin: /harness-devin/api');
}
