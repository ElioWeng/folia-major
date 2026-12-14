import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import type { IncomingMessage, ServerResponse } from 'http';
import { type ConfigEnv, type UserConfig, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';
import { commandPinyinPlugin } from './dev/pinyin/commandPinyinPlugin.mjs';
import { traditionalLocalePlugin } from './dev/i18n/traditionalLocalePlugin.mjs';
import { icuFoliaDataPlugin } from './dev/icuFolia/icuFoliaDataPlugin.mjs';
import { nebbiaStrokesPlugin } from './dev/nebbia/nebbiaStrokesPlugin.mjs';
import { normalizeBuildCommit, resolveBuildKind, resolveBuildRepo, resolveDevBuildKindOverride } from './dev/build/buildIdentity.mjs';
import { VitePWA } from 'vite-plugin-pwa';
import { execSync } from 'child_process';
import { createHash } from 'crypto';
import fs from 'fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const LYRIC_PROXY_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,OPTIONS,PATCH,DELETE,POST,PUT',
  'Access-Control-Allow-Headers': [
    'X-CSRF-Token',
    'X-Requested-With',
    'Accept',
    'Accept-Version',
    'Content-Length',
    'Content-MD5',
    'Content-Type',
    'Date',
    'X-Api-Version',
    'KG-Rec',
    'KG-RC',
    'KG-CLIENTTIMEMS',
    'mid',
    'x-router',
  ].join(', '),
};

const LYRIC_PROXY_IGNORED_FORWARD_HEADERS = ['host', 'connection', 'content-length', 'origin', 'referer'];

function isAllowedLyricProxyHost(hostname: string): boolean {
  return hostname === 'qq.com' || hostname.endsWith('.qq.com') ||
    hostname === 'y.gtimg.cn' ||
    hostname === 'kugou.com' || hostname.endsWith('.kugou.com') ||
    hostname === 'kgimg.com' || hostname.endsWith('.kgimg.com');
}

function setLyricProxyCorsHeaders(res: import('http').ServerResponse): void {
  Object.entries(LYRIC_PROXY_CORS_HEADERS).forEach(([key, value]) => {
    res.setHeader(key, value);
  });
}

function sendLyricProxyJson(res: import('http').ServerResponse, statusCode: number, body: unknown): void {
  setLyricProxyCorsHeaders(res);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

function readDevRequestBody(req: import('http').IncomingMessage): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on('end', () => resolve(new Uint8Array(Buffer.concat(chunks))));
    req.on('error', reject);
  });
}

function devKugouApiPlugin() {
  return {
    name: 'folia-dev-kugou-api',
    apply: 'serve' as const,
    configureServer(server: ViteDevServer) {
      server.middlewares.use((req, res, next) => {
        const requestUrl = new URL(req.url ?? '/', 'http://localhost');
        if (requestUrl.pathname !== '/api/kugou' && !requestUrl.pathname.startsWith('/api/kugou/')) {
          next();
          return;
        }
        void handleKugouDevRequest(req, res);
      });
    },
  };
}

// vite dev 下的 /api/kugou：没有这层中间件，照 .env.example 配了 VITE_KUGOU_API_BASE=/api/kugou
// 的开发环境会在 SPA fallback 返回 index.html 后解析失败（invalid-response）。与 lyric-proxy
// 的 dev 中间件同款做法，只是这里直接跑 Vercel 用的生成入口，不再写一份转发逻辑。
async function handleKugouDevRequest(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  try {
    // Dev runs the same generated entry Vercel runs (api/kugou.js): edit
    // api-ts/kugou.ts, then run `npm run build:vercel-api` to refresh it. The
    // specifier is computed at runtime so the config bundler does not try to
    // bundle the wrapper or the 168 modules it loads.
    const entryUrl = pathToFileURL(path.join(__dirname, 'api', 'kugou.js')).href;
    const { default: kugouHandler } = await import(entryUrl) as {
      default: (req: unknown, res: unknown) => Promise<void>;
    };
    await kugouHandler(req, res);
  } catch (error) {
    console.error('Vite KuGou API request failed:', error);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'KuGou request failed' }));
  }
}

function devLyricProxyPlugin() {
  return {
    name: 'folia-dev-lyric-proxy',
    apply: 'serve' as const,
    configureServer(server: ViteDevServer) {
      server.middlewares.use(async (req, res, next) => {
        const requestUrl = new URL(req.url ?? '/', 'http://localhost');
        if (requestUrl.pathname !== '/api/lyric-proxy') {
          next();
          return;
        }

        if (req.method === 'OPTIONS') {
          setLyricProxyCorsHeaders(res);
          res.statusCode = 200;
          res.end();
          return;
        }

        // Audio branch: a request carrying ?audioUrl= runs the generated lyric-proxy
        // entry (api/lyric-proxy.js), which routes it to the trial-audio relay. The
        // hand-rolled fetch below only knows ?url=, so without this the audio branch
        // would answer 400 'Missing url parameter' in dev.
        if (requestUrl.searchParams.has('audioUrl')) {
          void handleLyricProxyAudioDevRequest(req, res);
          return;
        }

        const targetUrlStr = requestUrl.searchParams.get('url');
        if (!targetUrlStr) {
          sendLyricProxyJson(res, 400, { error: 'Missing url parameter' });
          return;
        }

        try {
          const targetUrl = new URL(targetUrlStr);
          if (!isAllowedLyricProxyHost(targetUrl.hostname)) {
            sendLyricProxyJson(res, 403, { error: 'Forbidden: Domain not allowed' });
            return;
          }

          const headers = new Headers();
          for (const [key, value] of Object.entries(req.headers)) {
            if (!LYRIC_PROXY_IGNORED_FORWARD_HEADERS.includes(key.toLowerCase()) && value) {
              headers.set(key, Array.isArray(value) ? value.join(', ') : value);
            }
          }

          const hasBody = ['POST', 'PUT', 'PATCH'].includes(req.method ?? '');
          const response = await fetch(targetUrl.toString(), {
            method: req.method,
            headers,
            body: hasBody ? await readDevRequestBody(req) : undefined,
          });

          setLyricProxyCorsHeaders(res);

          res.statusCode = response.status;
          res.statusMessage = response.statusText;
          const contentType = response.headers.get('content-type');
          if (contentType) {
            res.setHeader('Content-Type', contentType);
          }

          const buffer = Buffer.from(await response.arrayBuffer());
          res.end(buffer);
        } catch (error) {
          console.error('Vite lyric proxy request failed:', error);
          sendLyricProxyJson(res, 500, { error: 'Proxy request failed', details: String(error) });
        }
      });
    },
  };
}

// vite dev 下的 /api/lyric-proxy?audioUrl=：没有这层中间件，浏览器在开发环境里 GET
// 同源地址会在手写歌词代理里报 400 'Missing url parameter'。与歌词裁判的 dev 中间件
// 同款做法，直接跑 Vercel 用的生成入口（api/lyric-proxy.js），由它路由到试听音频
// 分支。这个入口是 GET、无请求体，不用像裁判那样先读 body。
async function handleLyricProxyAudioDevRequest(
    req: IncomingMessage,
    res: ServerResponse,
): Promise<void> {
    try {
        // Dev runs the same generated entry Vercel runs (api/lyric-proxy.js): edit
        // api-ts/lyric-proxy.ts, then run `npm run build:vercel-api` to refresh it. The
        // specifier is computed at runtime so the config bundler does not try to
        // bundle the wrapper.
        const entryUrl = pathToFileURL(path.join(__dirname, 'api', 'lyric-proxy.js')).href;
        const { default: lyricProxyHandler } = await import(entryUrl) as {
            default: (req: unknown, res: unknown) => Promise<void>;
        };
        await lyricProxyHandler(req, res);
    } catch (error) {
        console.error('Vite lyric proxy audio request failed:', error);
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: 'Lyric proxy audio request failed' }));
    }
}

function devLyricsJudgePlugin() {
    return {
        name: 'folia-dev-lyrics-judge',
        apply: 'serve' as const,
        configureServer(server: ViteDevServer) {
            server.middlewares.use((req, res, next) => {
                const requestUrl = new URL(req.url ?? '/', 'http://localhost');
                if (requestUrl.pathname !== '/api/lyrics-judge') {
                    next();
                    return;
                }
                void handleLyricsJudgeDevRequest(req, res);
            });
        },
    };
}

// vite dev 下的 /api/lyrics-judge：没有这层中间件，浏览器在开发环境里 POST 同源
// 地址会在 SPA fallback 返回 index.html 后解析失败。与酷狗的 dev 中间件同款做法，
// 直接跑 Vercel 用的生成入口（api/lyrics-judge.js），只是这里要先把 POST 的 body
// 读出来、解析成 JSON 后挂在 req.body 上——Vercel 的 Node 函数会自己解析 JSON
// 请求体，开发环境里没有这一步，得手动补上。凭据照样读进程环境变量，开发机上
// 没有配就回 503，前端静默回落，不影响开发。
async function handleLyricsJudgeDevRequest(
    req: IncomingMessage,
    res: ServerResponse,
): Promise<void> {
    try {
        const raw = await readDevRequestBody(req);
        let body: unknown;
        try {
            body = raw.length ? JSON.parse(new TextDecoder().decode(raw)) : undefined;
        } catch {
            body = undefined;
        }
        (req as unknown as { body?: unknown }).body = body;

        // Dev runs the same generated entry Vercel runs (api/lyrics-judge.js): edit
        // api-ts/lyrics-judge.ts, then run `npm run build:vercel-api` to refresh it. The
        // specifier is computed at runtime so the config bundler does not try to
        // bundle the wrapper.
        const entryUrl = pathToFileURL(path.join(__dirname, 'api', 'lyrics-judge.js')).href;
        const { default: lyricsJudgeHandler } = await import(entryUrl) as {
            default: (req: unknown, res: unknown) => Promise<void>;
        };
        await lyricsJudgeHandler(req, res);
    } catch (error) {
        console.error('Vite lyrics judge request failed:', error);
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: 'Lyrics judge request failed' }));
    }
}

function devAppleResolvePlugin() {
    return {
        name: 'folia-dev-apple-resolve',
        apply: 'serve' as const,
        configureServer(server: ViteDevServer) {
            server.middlewares.use((req, res, next) => {
                const requestUrl = new URL(req.url ?? '/', 'http://localhost');
                if (requestUrl.pathname !== '/api/apple/resolve') {
                    next();
                    return;
                }
                void handleAppleResolveDevRequest(req, res);
            });
        },
    };
}

// vite dev 下的 /api/apple/resolve：没有这层中间件，浏览器在开发环境里 GET 同源
// 地址会在 SPA fallback 返回 index.html 后解析失败。与歌词裁判的 dev 中间件同款做法，
// 直接跑 Vercel 用的生成入口（api/apple/resolve.js）。这个入口是 GET、无请求体，
// 不用像裁判那样先读 body。
async function handleAppleResolveDevRequest(
    req: IncomingMessage,
    res: ServerResponse,
): Promise<void> {
    try {
        // Dev runs the same generated entry Vercel runs (api/apple/resolve.js): edit
        // api-ts/apple/resolve.ts, then run `npm run build:vercel-api` to refresh it. The
        // specifier is computed at runtime so the config bundler does not try to
        // bundle the wrapper.
        const entryUrl = pathToFileURL(path.join(__dirname, 'api', 'apple', 'resolve.js')).href;
        const { default: appleResolveHandler } = await import(entryUrl) as {
            default: (req: unknown, res: unknown) => Promise<void>;
        };
        await appleResolveHandler(req, res);
    } catch (error) {
        console.error('Vite apple resolve request failed:', error);
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: 'Apple resolve request failed' }));
    }
}

function devTrackPlugin() {
    return {
        name: 'folia-dev-track',
        apply: 'serve' as const,
        configureServer(server: ViteDevServer) {
            server.middlewares.use((req, res, next) => {
                const requestUrl = new URL(req.url ?? '/', 'http://localhost');
                if (requestUrl.pathname !== '/api/track') {
                    next();
                    return;
                }
                void handleTrackDevRequest(req, res);
            });
        },
    };
}

// vite dev 下的 /api/track：与歌词裁判、Apple resolve 的 dev 中间件同款做法，
// 直接跑 Vercel 用的生成入口（api/track.js）。这个入口是 GET、无请求体。
// 本地联调汽水音乐时，把 QISHUI_API_BASE 指向本地 qishui-api
// （如 http://localhost:3300）再启动 dev server。
async function handleTrackDevRequest(
    req: IncomingMessage,
    res: ServerResponse,
): Promise<void> {
    try {
        // Dev runs the same generated entry Vercel runs (api/track.js): edit
        // api-ts/track.ts (or api-ts/_qishui.ts), then run `npm run build:vercel-api`
        // to refresh it. The specifier is computed at runtime so the config
        // bundler does not try to bundle the wrapper.
        const entryUrl = pathToFileURL(path.join(__dirname, 'api', 'track.js')).href;
        const { default: trackHandler } = await import(entryUrl) as {
            default: (req: unknown, res: unknown) => Promise<void>;
        };
        await trackHandler(req, res);
    } catch (error) {
        console.error('Vite track request failed:', error);
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: 'Track request failed' }));
    }
}

function devQishuiRecommendPlugin() {
    return {
        name: 'folia-dev-qishui-recommend',
        apply: 'serve' as const,
        configureServer(server: ViteDevServer) {
            server.middlewares.use((req, res, next) => {
                const requestUrl = new URL(req.url ?? '/', 'http://localhost');
                if (requestUrl.pathname !== '/api/qishuiRecommend') {
                    next();
                    return;
                }
                void handleQishuiRecommendDevRequest(req, res);
            });
        },
    };
}

// vite dev 下的 /api/qishuiRecommend：与 /api/track 的 dev 中间件同款做法，
// 直接跑 Vercel 用的生成入口（api/qishuiRecommend.js）。这个入口是 GET、无请求体。
async function handleQishuiRecommendDevRequest(
    req: IncomingMessage,
    res: ServerResponse,
): Promise<void> {
    try {
        // Dev runs the same generated entry Vercel runs (api/qishuiRecommend.js): edit
        // api-ts/qishuiRecommend.ts (or api-ts/_qishui.ts), then run `npm run build:vercel-api`
        // to refresh it. The specifier is computed at runtime so the config
        // bundler does not try to bundle the wrapper.
        const entryUrl = pathToFileURL(path.join(__dirname, 'api', 'qishuiRecommend.js')).href;
        const { default: qishuiRecommendHandler } = await import(entryUrl) as {
            default: (req: unknown, res: unknown) => Promise<void>;
        };
        await qishuiRecommendHandler(req, res);
    } catch (error) {
        console.error('Vite qishui recommend request failed:', error);
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: 'Qishui recommend request failed' }));
    }
}

function devQqApiPlugin() {
  return {
    name: 'folia-dev-qq-api',
    apply: 'serve' as const,
    configureServer(server: ViteDevServer) {
      server.middlewares.use((req, res, next) => {
        const requestUrl = new URL(req.url ?? '/', 'http://localhost');
        if (requestUrl.pathname !== '/api/qq' && !requestUrl.pathname.startsWith('/api/qq/')) {
          next();
          return;
        }
        void handleQqDevRequest(req, res);
      });
    },
  };
}

// vite dev 下的 /api/qq：没有这层中间件，照 .env.example 配了 VITE_QQ_API_BASE=/api/qq
// 的开发环境会在 SPA fallback 返回 index.html 后解析失败。做法与 devLyricProxyPlugin
// 同款，只是这里直接跑 Vercel 用的生成入口，不再写一份转发逻辑。
// 与酷狗的 Node 风格入口不同，QQ 入口是 Edge 风格 `(request: Request) => Response`，
// 所以多一层 Node <-> Fetch 适配：按 vercel.json 的 rewrite 把 `/api/qq/<path>` 还原成
// `/api/qq?path=/<path>`，把 Node 请求包成 Fetch Request 交给 api/qq.js，再把回的
// Response 写回 Node 响应。api/qq.js 只用 Request / Response / URL 与 process.env，
// 在 Node 的 dev 环境里都能用，不需要 Edge 专属 API；哪天它用上了 Edge 专属 API，
// 这里会明确报 500 而不是静默回 SPA 页面。VITE_QQ_API_BASE 填了完整外部地址时，
// 前端根本不走同源 /api/qq，这层中间件不会被命中，不需要另外的外部实例回退。
async function handleQqDevRequest(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  try {
    const requestUrl = new URL(req.url ?? '/', 'http://localhost');
    const params = new URLSearchParams(requestUrl.search);
    if (!params.has('path')) {
      const backendPath = requestUrl.pathname === '/api/qq' ? '/' : requestUrl.pathname.slice('/api/qq'.length);
      params.set('path', backendPath);
    }

    // Dev runs the same generated entry Vercel runs (api/qq.js): edit
    // api-ts/qq.ts, then run `npm run build:vercel-api` to refresh it. The
    // specifier is computed at runtime so the config bundler does not try to
    // bundle the wrapper or the QQ backend it loads.
    const entryUrl = pathToFileURL(path.join(__dirname, 'api', 'qq.js')).href;
    const { default: qqHandler } = await import(entryUrl) as {
      default: (request: Request) => Promise<Response>;
    };

    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (['host', 'connection', 'content-length'].includes(key.toLowerCase()) || !value) continue;
      headers.set(key, Array.isArray(value) ? value.join(', ') : value);
    }

    const hasBody = ['POST', 'PUT', 'PATCH'].includes(req.method ?? '');
    const fetchRequest = new Request(`http://localhost/api/qq?${params.toString()}`, {
      method: req.method,
      headers,
      body: hasBody ? await readDevRequestBody(req) : undefined,
    });
    const response = await qqHandler(fetchRequest);

    res.statusCode = response.status;
    const setCookie = (response.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
    response.headers.forEach((value, key) => {
      if (key.toLowerCase() === 'set-cookie') return;
      res.setHeader(key, value);
    });
    if (setCookie.length > 0) res.setHeader('Set-Cookie', setCookie);
    const buffer = Buffer.from(await response.arrayBuffer());
    res.end(buffer);
  } catch (error) {
    console.error('[QQ] Vite QQ API request failed:', error);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'QQ request failed' }));
    }
  }
}

export default async function viteConfig(_config: ConfigEnv): Promise<UserConfig> {
  let commitHash = '';
  if (process.env.VERCEL_GIT_COMMIT_SHA) {
    commitHash = process.env.VERCEL_GIT_COMMIT_SHA.substring(0, 7);
  } else {
    try {
      commitHash = execSync('git rev-parse --short HEAD').toString().trim();
    } catch (e) {
      console.warn('Could not get commit hash:', e);
      commitHash = 'unknown, probably dev version';
    }
  }

  let gitBranch = '';
  if (process.env.VERCEL_GIT_COMMIT_REF) {
    gitBranch = process.env.VERCEL_GIT_COMMIT_REF;
  } else {
    try {
      gitBranch = execSync('git rev-parse --abbrev-ref HEAD').toString().trim();
    } catch (e) {
      console.warn('Could not get git branch:', e);
      gitBranch = 'unknown';
    }
  }

  let commitSuffix = '';
  const canResolveCommitName = /^[0-9a-f]{7,40}$/i.test(commitHash) && !/^0+$/.test(commitHash);
  if (canResolveCommitName) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2000);
      const res = await fetch(`https://namoe.izuna.top/api/namoe?hash=${commitHash}`, {
        signal: controller.signal
      });
      clearTimeout(timeout);

      if (res.ok) {
        const data = await res.json() as { name?: string };
        if (data?.name) {
          commitSuffix = `/${data.name}`;
        }
      }
    } catch (e) {
      // Ignore errors during fetch to prevent build failure
    }
  }
  if (process.env.REQUIRE_COMMIT_NAME === 'true' && canResolveCommitName && !commitSuffix) {
    throw new Error(`Could not resolve the commit name for ${commitHash}`);
  }

  // 请求 AMLL 官方 API 时 UA 里的构建身份，见 dev/build/buildIdentity.mjs
  const buildRepo = resolveBuildRepo(process.env, () => execSync('git remote get-url origin', { stdio: ['ignore', 'pipe', 'ignore'] }).toString());
  const buildCommit = normalizeBuildCommit(commitHash);
  // 官方 / 自部署 / 非官方：设置里的版本号、扫码诊断报告和反馈入口都会读它
  // 开发服务器可以用 FOLIA_DEV_BUILD_KIND 钉住（Playwright 用）；vite build 不认这个变量。
  const buildKind = resolveDevBuildKindOverride(_config.command, process.env) ?? resolveBuildKind(process.env);

  const appVersionLabel = process.env.APP_VERSION_LABEL?.trim() || 'Realeco';
  const appReleaseChannel = process.env.APP_RELEASE_CHANNEL?.trim().toLowerCase() || 'realeco';
  const dockerStackVersion = process.env.DOCKER_STACK_VERSION?.trim() || '';

  // The /__folia_cover/ route (public/folia-cover-sw.js) runs inside the PWA worker instead of as a
  // worker of its own: a scope holds one registration, so a second script at '/' replaced sw.js and
  // left the precache with nothing to serve it offline. The query is the file's content hash: an edit
  // to it alone still changes sw.js, and the new copy is not taken from the HTTP cache (imported
  // scripts go through it under the default updateViaCache).
  const localCoverWorkerImport = `folia-cover-sw.js?v=${createHash('sha256')
    .update(fs.readFileSync(path.resolve(__dirname, 'public/folia-cover-sw.js')))
    .digest('hex')
    .slice(0, 12)}`;

  return {
    base: process.env.ELECTRON === 'true' ? './' : '/',
    worker: {
      format: 'es'
    },
    optimizeDeps: {
      // The app's own pages only. Left to its default (every **/*.html under the root) the startup
      // dep scan also crawls each git worktree under .claude/worktrees, a whole copy of the app apiece.
      entries: ['*.html'],
      // Only metadataParser.worker.ts imports music-metadata, and the startup dep scan does not
      // follow worker entries. Left out, the first local import discovers it at runtime, Vite
      // re-optimizes, and every open page is force-reloaded ("optimized dependencies changed").
      include: ['music-metadata'],
    },
    build: {
      rollupOptions: {
        input: {
          main: 'index.html',
          stageClient: 'stage-client.html',
          modExport: 'mod-export.html',
        },
        output: {
          // Rolldown ignores manualChunks once codeSplitting is set, so every manual split lives here.
          codeSplitting: {
            groups: [
              // three.js is a large dependency used only by the diorama 3D visualizer. Split it into its
              // own chunk so it doesn't bloat the main bundle past the PWA precache size limit (each file
              // must stay under workbox.maximumFileSizeToCacheInBytes to be cached for offline use).
              { name: 'three', test: /[\\/]node_modules[\\/]three[\\/]/ },
              // lucide's dynamicIconImports (folium.ui.icon, theme lyricsIcons) makes every icon a dynamic
              // entry, so rolldown gives each icon a chunk of its own - the ones the app imports by name
              // too, which turns them into ~200 single-file startup requests the precache leaves out.
              // An icon referenced by more than its own loader is one the app imports: keep those in
              // one ordinary chunk.
              {
                name: 'lucide-icons',
                test: /[\\/]node_modules[\\/]lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/]/,
                minShareCount: 2,
              },
            ],
          },
          // Icons only reachable through dynamicIconImports stay one chunk each (~1600 of them), loaded
          // when a mod or a theme's lyricsIcons asks for that icon. They live in one directory so the
          // PWA precache can leave them out; workbox.runtimeCaching keeps the ones that get used.
          chunkFileNames(chunk) {
            return chunk.moduleIds.some(id => id.includes('/node_modules/lucide-react/dist/esm/icons/'))
              && chunk.moduleIds.length === 1
              ? 'assets/folium-icons/[name]-[hash].js'
              : 'assets/[name]-[hash].js';
          },
        },
      },
    },
    server: {
      port: 3000,
      host: '0.0.0.0',
      watch: {
        // Build output and model weights are not sources, and watching them breaks packaging: the
        // watcher opens a handle on every directory it finds, and electron-builder packages by
        // extracting Electron into release/win-unpacked.tmp and renaming it to release/win-unpacked.
        // On Windows that rename fails with EPERM while anything holds the directory - so a dev
        // server left running in another terminal kills every `npm run build:electron`.
        // .claude holds the git worktrees of parallel sessions, each a full checkout of the repo:
        // watched, they cost one handle per file (hundreds of thousands on Windows), and setting
        // those up starves the dev server for minutes before it answers the first page.
        ignored: ['**/release/**', '**/models/**', '**/.claude/**'],
      },
    },
    plugins: [
      devQqApiPlugin(),
      devKugouApiPlugin(),
      devLyricProxyPlugin(),
            devLyricsJudgePlugin(),
            devAppleResolvePlugin(),
            devTrackPlugin(),
            devQishuiRecommendPlugin(),
      commandPinyinPlugin(),
      traditionalLocalePlugin(),
      icuFoliaDataPlugin(),
      nebbiaStrokesPlugin(),
      react(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icon.svg', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-512-maskable.png'],
        devOptions: {
          enabled: true
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 5000000,
          importScripts: [localCoverWorkerImport],
          // A new deploy must take over instead of leaving the old worker
          // serving stale app shells: registerType autoUpdate already implies
          // clientsClaim + skipWaiting, but they are spelled out so a later
          // edit cannot silently drop them.
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          // Docker serves this file dynamically; it must never be pinned in the PWA precache.
          // The cover route is stored with the worker script itself, so precaching it is redundant.
          globIgnores: ['**/runtime-config.js', '**/assets/folium-icons/**', '**/folia-cover-sw.js'],
          runtimeCaching: [{
            // Per-icon chunks load on demand. Their names are content-hashed, so an icon cached on
            // first use can be served as-is when the app later starts offline.
            urlPattern: /\/assets\/folium-icons\/[^/]+\.js$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'folia-lucide-icons',
              expiration: { maxEntries: 400 },
            },
          }, {
            // API answers are per-request and often carry short-lived URLs:
            // never serve them from the worker cache.
            urlPattern: ({ url }) => url.pathname.startsWith('/api/'),
            handler: 'NetworkOnly',
          }, {
            // Audio streams likewise: a cached range response goes stale and
            // can replay a dead signed URL.
            urlPattern: ({ request }) => request.destination === 'audio',
            handler: 'NetworkOnly',
          }],
          // API navigations must reach the deployment platform instead of the SPA shell. Opening a
          // local cover in its own tab is a navigation too, and the cover route already answers it.
          navigateFallbackDenylist: [/^\/api(?:\/|$)/, /^\/__folia_cover\//]
        },
        manifest: {
          name: 'Folia',
          short_name: 'Folia',
          description: 'A beautiful AI-themed music player',
          theme_color: '#09090b',
          background_color: '#09090b',
          display: 'standalone',
          icons: [
            {
              src: 'icon-192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any'
            },
            {
              src: 'icon-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any'
            },
            {
              src: 'icon-512-maskable.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable'
            }
          ]
        }
      })
    ],
    define: {
      '__COMMIT_HASH__': JSON.stringify(commitHash + commitSuffix),
      '__GIT_BRANCH__': JSON.stringify(gitBranch),
      '__BUILD_REPO__': JSON.stringify(buildRepo),
      '__BUILD_COMMIT__': JSON.stringify(buildCommit),
      '__BUILD_KIND__': JSON.stringify(buildKind.kind),
      '__BUILD_HOST__': JSON.stringify(buildKind.host ?? ''),
      '__APP_VERSION__': JSON.stringify(JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8')).version),
      '__APP_VERSION_LABEL__': JSON.stringify(appVersionLabel),
      '__APP_RELEASE_CHANNEL__': JSON.stringify(appReleaseChannel),
      '__DOCKER_STACK_VERSION__': JSON.stringify(dockerStackVersion)
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      }
    }
  };
}
