/**
 * 浏览器端零服务器负载双引擎隔离沙箱（Web Worker）：
 * 1) 原生 JS/TS-lite 极速隔离 Worker（0 下载、毫秒级启动、超时强制 terminate）
 * 2) 按需懒加载 Pyodide WebAssembly Worker（仅用户显式运行 Python 时才从 CDN 拉取）
 * 3) 代码片段 URL / sessionStorage 编解码（支持文章代码块一键带入 /lab）
 */

export type LabLanguage = 'javascript' | 'python';

export interface SandboxExecutionResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  returnValue?: string;
  durationMs: number;
  timedOut?: boolean;
  engine: 'js-worker' | 'pyodide-worker';
}

export type PyodideRuntimeState = 'idle' | 'loading-runtime' | 'ready' | 'running' | 'error';

const PYTHON_LANGS = new Set(['python', 'py', 'py3', 'python3']);
const JS_LANGS = new Set(['javascript', 'js', 'jsx', 'mjs', 'cjs', 'typescript', 'ts', 'tsx']);

const SNIPPET_STORAGE_PREFIX = 'devlog_lab_snippet_';
const MAX_URL_ENCODED_CODE_LEN = 2600;
const PYODIDE_VERSION = '0.26.4';
const PYODIDE_INDEX_URL = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;

/** 将代码块语言标识归一化为沙箱支持的执行语言，不支持（含 mermaid/bash/json 等）返回 null */
export function normalizeLabLanguage(raw?: string | null): LabLanguage | null {
  if (!raw) return null;
  const cleaned = String(raw).trim().toLowerCase().replace(/^language-/, '');
  if (PYTHON_LANGS.has(cleaned)) return 'python';
  if (JS_LANGS.has(cleaned)) return 'javascript';
  return null;
}

/** 判断代码块语言是否可直接送入浏览器沙箱执行 */
export function isLabRunnableLanguage(raw?: string | null): boolean {
  return normalizeLabLanguage(raw) !== null;
}

/** UTF-8 安全的 URL-safe Base64 编码（避免多行代码和中文注释在 query 中被破坏） */
export function encodeCodeForUrl(code: string): string {
  const trimmed = code.replace(/\r\n/g, '\n');
  const bytes = new TextEncoder().encode(trimmed);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  const base64 = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `b64u:${base64}`;
}

/** 解码 URL query 中的 code 参数（兼容 b64u: 与明文 URI 字符串） */
export function decodeCodeFromUrl(encoded: string): string {
  if (!encoded) return '';
  if (!encoded.startsWith('b64u:')) {
    return encoded;
  }
  try {
    const raw = encoded.slice(5).replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (raw.length % 4)) % 4;
    const padded = raw + '='.repeat(padLen);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return encoded;
  }
}

/** 读取通过 sessionStorage 传递的大段代码（避免超长代码块触发 URL 长度限制） */
export function readStoredLabSnippet(sid: string): { code: string; lang: LabLanguage; source?: string } | null {
  if (!sid || typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(`${SNIPPET_STORAGE_PREFIX}${sid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const lang = normalizeLabLanguage(parsed?.lang) ?? 'javascript';
    if (typeof parsed?.code !== 'string') return null;
    return {
      code: parsed.code,
      lang,
      source: typeof parsed?.source === 'string' ? parsed.source : undefined,
    };
  } catch {
    return null;
  }
}

/** 构建文章代码块跳转至 /lab 沙箱的 URL */
export function buildCodeLabUrl(code: string, rawLang?: string | null, sourceLabel?: string): string {
  const lang = normalizeLabLanguage(rawLang) ?? 'javascript';
  const normalizedCode = code.replace(/\r\n/g, '\n').trim();
  const params = new URLSearchParams();
  params.set('preset', 'playground');
  params.set('lang', lang);

  if (sourceLabel) {
    params.set('from', sourceLabel.slice(0, 60));
  }

  const encoded = encodeCodeForUrl(normalizedCode);
  if (encoded.length <= MAX_URL_ENCODED_CODE_LEN) {
    params.set('code', encoded);
    return `/lab?${params.toString()}`;
  }

  // 超长代码片段走 sessionStorage 中转，并保留截断预览兜底
  const sid = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(
        `${SNIPPET_STORAGE_PREFIX}${sid}`,
        JSON.stringify({ code: normalizedCode, lang, source: sourceLabel || '' }),
      );
      params.set('sid', sid);
      return `/lab?${params.toString()}`;
    } catch {
      // sessionStorage 不可用时退回截断 URL 传参
    }
  }

  params.set('code', encodeCodeForUrl(normalizedCode.slice(0, 1600)));
  return `/lab?${params.toString()}`;
}

/** 生成隔离的 JavaScript Web Worker 源码 */
function buildJsWorkerSource(): string {
  return `
    const formatValue = (val) => {
      if (val === undefined) return 'undefined';
      if (val === null) return 'null';
      if (typeof val === 'string') return val;
      if (typeof val === 'number' || typeof val === 'boolean' || typeof val === 'bigint') return String(val);
      if (val instanceof Error) return val.stack || val.message || String(val);
      try {
        return JSON.stringify(val, (_k, v) => (typeof v === 'bigint' ? v.toString() + 'n' : v), 2);
      } catch {
        return String(val);
      }
    };

    self.onmessage = async (event) => {
      const { id, code } = event.data || {};
      const outLines = [];
      const errLines = [];
      const MAX_LINES = 500;
      const pushOut = (...args) => {
        if (outLines.length < MAX_LINES) {
          outLines.push(args.map(formatValue).join(' '));
        } else if (outLines.length === MAX_LINES) {
          outLines.push('... [输出已截断，最多保留 500 行]');
        }
      };
      const pushErr = (...args) => {
        if (errLines.length < MAX_LINES) {
          errLines.push(args.map(formatValue).join(' '));
        }
      };

      const sandboxConsole = {
        log: pushOut,
        info: pushOut,
        debug: pushOut,
        warn: (...a) => pushErr('[warn]', ...a),
        error: (...a) => pushErr('[error]', ...a),
        table: (data) => pushOut(formatValue(data)),
      };
      const print = pushOut;

      const t0 = performance.now();
      try {
        const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
        // 屏蔽 Worker 网络访问（纯本地计算沙箱）
        const fn = new AsyncFunction('console', 'print', 'fetch', 'XMLHttpRequest', 'importScripts', '"use strict";\\n' + code);
        const result = await fn(
          sandboxConsole,
          print,
          () => { throw new Error('沙箱策略：已禁用网络请求 fetch()，仅允许纯本地算法计算'); },
          undefined,
          undefined,
        );
        const durationMs = Math.max(0, performance.now() - t0);
        self.postMessage({
          id,
          ok: true,
          stdout: outLines.join('\\n'),
          stderr: errLines.join('\\n'),
          returnValue: result !== undefined ? formatValue(result) : undefined,
          durationMs,
        });
      } catch (err) {
        const durationMs = Math.max(0, performance.now() - t0);
        const msg = err && err.stack ? String(err.stack) : String(err);
        errLines.push(msg);
        self.postMessage({
          id,
          ok: false,
          stdout: outLines.join('\\n'),
          stderr: errLines.join('\\n'),
          durationMs,
        });
      }
    };
  `;
}

/** 生成按需加载 Pyodide WASM 的隔离 Worker 源码 */
function buildPyodideWorkerSource(): string {
  return `
    let pyodideReadyPromise = null;

    async function ensurePyodide() {
      if (!pyodideReadyPromise) {
        self.postMessage({ type: 'status', state: 'loading-runtime' });
        pyodideReadyPromise = (async () => {
          importScripts(${JSON.stringify(`${PYODIDE_INDEX_URL}pyodide.js`)});
          const pyodide = await self.loadPyodide({
            indexURL: ${JSON.stringify(PYODIDE_INDEX_URL)},
          });
          self.postMessage({ type: 'status', state: 'ready' });
          return pyodide;
        })();
      }
      return pyodideReadyPromise;
    }

    self.onmessage = async (event) => {
      const { id, code } = event.data || {};
      const outChunks = [];
      const errChunks = [];
      let t0 = performance.now();
      try {
        const pyodide = await ensurePyodide();
        self.postMessage({ type: 'status', state: 'running' });
        t0 = performance.now();

        pyodide.setStdout({
          batched: (msg) => {
            if (outChunks.length < 500) outChunks.push(msg);
          },
        });
        pyodide.setStderr({
          batched: (msg) => {
            if (errChunks.length < 500) errChunks.push(msg);
          },
        });

        const result = await pyodide.runPythonAsync(code);
        let returnValue = undefined;
        if (result !== undefined && result !== null) {
          returnValue = typeof result === 'object' && typeof result.toString === 'function'
            ? result.toString()
            : String(result);
          if (typeof result.destroy === 'function') {
            try { result.destroy(); } catch {}
          }
        }
        const durationMs = Math.max(0, performance.now() - t0);
        self.postMessage({
          type: 'result',
          id,
          ok: true,
          stdout: outChunks.join('\\n'),
          stderr: errChunks.join('\\n'),
          returnValue,
          durationMs,
        });
      } catch (err) {
        const durationMs = Math.max(0, performance.now() - t0);
        errChunks.push(err && err.message ? String(err.message) : String(err));
        self.postMessage({
          type: 'result',
          id,
          ok: false,
          stdout: outChunks.join('\\n'),
          stderr: errChunks.join('\\n'),
          durationMs,
        });
      }
    };
  `;
}

export interface ActiveExecutionHandle {
  promise: Promise<SandboxExecutionResult>;
  terminate: () => void;
}

/**
 * 在独立 Web Worker 中执行 JavaScript 代码（带强超时 terminate 保护）。
 * 每次执行完立即回收临时 Worker，零内存泄漏；遇到 while(true) 可立刻强制杀死。
 */
export function runJavaScriptInWorker(code: string, timeoutMs = 4000): ActiveExecutionHandle {
  if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    return {
      promise: Promise.resolve({
        ok: false,
        stdout: '',
        stderr: '当前运行环境不支持 Web Worker（请在现代浏览器中使用交互沙箱）',
        durationMs: 0,
        engine: 'js-worker',
      }),
      terminate: () => {},
    };
  }

  const blob = new Blob([buildJsWorkerSource()], { type: 'application/javascript' });
  const workerUrl = URL.createObjectURL(blob);
  const worker = new Worker(workerUrl);
  const id = `js_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const cleanup = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    try {
      worker.terminate();
    } catch {
      // ignore
    }
    URL.revokeObjectURL(workerUrl);
  };

  let resolveFn!: (res: SandboxExecutionResult) => void;
  const promise = new Promise<SandboxExecutionResult>((resolve) => {
    resolveFn = resolve;
  });

  const finish = (res: SandboxExecutionResult) => {
    if (settled) return;
    settled = true;
    cleanup();
    resolveFn(res);
  };

  worker.onmessage = (event) => {
    const data = event.data || {};
    if (data.id !== id) return;
    finish({
      ok: Boolean(data.ok),
      stdout: String(data.stdout ?? ''),
      stderr: String(data.stderr ?? ''),
      returnValue: data.returnValue,
      durationMs: Number(data.durationMs ?? 0),
      engine: 'js-worker',
    });
  };

  worker.onerror = (err) => {
    finish({
      ok: false,
      stdout: '',
      stderr: err.message || 'JavaScript Worker 执行异常',
      durationMs: 0,
      engine: 'js-worker',
    });
  };

  timer = setTimeout(() => {
    finish({
      ok: false,
      stdout: '',
      stderr: `执行超过 ${timeoutMs}ms，已调用 worker.terminate() 强制终止（防止死循环卡死页面）`,
      durationMs: timeoutMs,
      timedOut: true,
      engine: 'js-worker',
    });
  }, timeoutMs);

  worker.postMessage({ id, code });

  return {
    promise,
    terminate: () => {
      finish({
        ok: false,
        stdout: '',
        stderr: '已手动强制终止隔离 Worker',
        durationMs: 0,
        timedOut: true,
        engine: 'js-worker',
      });
    },
  };
}

/**
 * 按需懒加载 Pyodide WASM 控制器：
 * - 页面首屏不创建 Worker、不发起任何 CDN 请求；
 * - 首次 run() 时实例化并复用 Worker；
 * - 超时或手动终止时调用 worker.terminate() 销毁并允许下次干净重建。
 */
export class PyodideSandboxController {
  private worker: Worker | null = null;
  private workerUrl: string | null = null;
  private state: PyodideRuntimeState = 'idle';
  private activeRejectCleanup: (() => void) | null = null;
  private onStateChange?: (state: PyodideRuntimeState) => void;

  constructor(onStateChange?: (state: PyodideRuntimeState) => void) {
    this.onStateChange = onStateChange;
  }

  public getState(): PyodideRuntimeState {
    return this.state;
  }

  private setState(next: PyodideRuntimeState) {
    this.state = next;
    this.onStateChange?.(next);
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const blob = new Blob([buildPyodideWorkerSource()], { type: 'application/javascript' });
    this.workerUrl = URL.createObjectURL(blob);
    this.worker = new Worker(this.workerUrl);
    return this.worker;
  }

  public terminate(reason = '已手动强制终止 Python WASM Worker') {
    if (this.activeRejectCleanup) {
      const fn = this.activeRejectCleanup;
      this.activeRejectCleanup = null;
      fn();
    }
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // ignore
      }
      this.worker = null;
    }
    if (this.workerUrl) {
      URL.revokeObjectURL(this.workerUrl);
      this.workerUrl = null;
    }
    this.setState('idle');
    return reason;
  }

  public run(code: string, timeoutMs = 8000): Promise<SandboxExecutionResult> {
    if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
      return Promise.resolve({
        ok: false,
        stdout: '',
        stderr: '当前环境不支持 Web Worker / WebAssembly',
        durationMs: 0,
        engine: 'pyodide-worker',
      });
    }

    const isColdStart = !this.worker;
    const effectiveTimeout = isColdStart ? Math.max(timeoutMs, 35000) : timeoutMs;
    const worker = this.ensureWorker();
    const id = `py_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    return new Promise<SandboxExecutionResult>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const clearTimers = () => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        this.activeRejectCleanup = null;
      };

      const finish = (res: SandboxExecutionResult, resetWorker = false) => {
        if (settled) return;
        settled = true;
        clearTimers();
        if (resetWorker) {
          this.terminate();
        } else {
          this.setState(res.ok ? 'ready' : 'ready');
        }
        resolve(res);
      };

      this.activeRejectCleanup = () => {
        if (settled) return;
        settled = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        resolve({
          ok: false,
          stdout: '',
          stderr: '已强制终止 Python 隔离 Worker（下次点击运行将重新拉起干净实例）',
          durationMs: 0,
          timedOut: true,
          engine: 'pyodide-worker',
        });
      };

      const handleMessage = (event: MessageEvent) => {
        const data = event.data || {};
        if (data.type === 'status' && data.state) {
          this.setState(data.state as PyodideRuntimeState);
          // 运行时加载完成后，切换为严格的执行期超时倒计时
          if (data.state === 'running' && timer !== null) {
            clearTimeout(timer);
            timer = setTimeout(() => {
              worker.removeEventListener('message', handleMessage);
              worker.removeEventListener('error', handleError);
              finish(
                {
                  ok: false,
                  stdout: '',
                  stderr: `Python 执行超过 ${timeoutMs}ms，已强制终止 WASM Worker（防死循环保护）`,
                  durationMs: timeoutMs,
                  timedOut: true,
                  engine: 'pyodide-worker',
                },
                true,
              );
            }, timeoutMs);
          }
          return;
        }

        if (data.type === 'result' && data.id === id) {
          worker.removeEventListener('message', handleMessage);
          worker.removeEventListener('error', handleError);
          finish({
            ok: Boolean(data.ok),
            stdout: String(data.stdout ?? ''),
            stderr: String(data.stderr ?? ''),
            returnValue: data.returnValue,
            durationMs: Number(data.durationMs ?? 0),
            engine: 'pyodide-worker',
          });
        }
      };

      const handleError = (err: ErrorEvent) => {
        worker.removeEventListener('message', handleMessage);
        worker.removeEventListener('error', handleError);
        this.setState('error');
        finish(
          {
            ok: false,
            stdout: '',
            stderr: `Pyodide WASM 运行时加载或执行失败：${err.message || '网络或脚本异常（请确认可访问 jsDelivr CDN）'}`,
            durationMs: 0,
            engine: 'pyodide-worker',
          },
          true,
        );
      };

      worker.addEventListener('message', handleMessage);
      worker.addEventListener('error', handleError);

      timer = setTimeout(() => {
        worker.removeEventListener('message', handleMessage);
        worker.removeEventListener('error', handleError);
        finish(
          {
            ok: false,
            stdout: '',
            stderr: isColdStart
              ? `Pyodide 运行时加载/执行超时（>${Math.round(effectiveTimeout / 1000)}s），已自动终止 Worker`
              : `Python 执行超过 ${timeoutMs}ms，已强制终止 WASM Worker（防死循环保护）`,
            durationMs: effectiveTimeout,
            timedOut: true,
            engine: 'pyodide-worker',
          },
          true,
        );
      }, effectiveTimeout);

      worker.postMessage({ id, code });
    });
  }
}
