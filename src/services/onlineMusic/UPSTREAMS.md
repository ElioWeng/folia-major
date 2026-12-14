# 各平台依赖的上游

每个在线平台靠什么拿到数据和音频、版本钉在哪里、我们在上面包了或改了什么、上游变了怎么跟。平台清单以 `providerRegistry.ts` 为准；接入一个新平台见同目录 `README.md` 的“接入一个新平台”。

几条各平台通用的事实：

- 版本以 `package-lock.json` 为准。`npm ci` 按锁文件装，`package.json` 里写的范围只在改依赖时起作用。
- 网页版的六个平台（网易云、酷狗、QQ、波点、KKBOX、Deezer）要一个部署好的服务，地址写在环境变量里（`.env.example` 的 `VITE_NETEASE_API_BASE`、`VITE_KUGOU_API_BASE`、`VITE_QQ_API_BASE`、`VITE_BODIAN_API_BASE`、`VITE_KKBOX_API_BASE`、`VITE_DEEZER_API_BASE`；网易云、波点、KKBOX 与 Deezer 是随站部署的同源 Serverless 包装器，地址填 `/api/music-data`（中性名，旧值 `/api/netease` 客户端自动映射，未填也默认它）、`/api/bodian`、`/api/kkbox` 与 `/api/deezer`）。Audius 与 iTunes 不用后端：浏览器直连公开接口。Docker 部署的那份在 `deploy/docker/<平台>-api/package.json`，版本和根目录的分开钉，升级时两处都要改。
- `deploy/docker/**` 有改动时，CI 的 `docker-stack-check` 会构建镜像，并用 `deploy/docker/scripts/smoke-test.sh` 请求一次 `/netease/`、`/kugou/`、`/qq/login/status`。
- 下面“哪些测试能抓到”只算单元测试。大多数测试用替身代替上游的包，上游换了答复的样子它们照样通过；这种情况写明“抓不到”，升级后要在应用里用真账号试。

## 网易云（`netease`）

- **上游**：第三方库 `@neteasecloudmusicapienhanced/api`（仓库 NeteaseCloudMusicApiEnhanced/api-enhanced），它代我们向网易云自己的接口（例如 `interface.music.163.com`）发请求。
- **版本**：4.41.1，根目录 `package.json`（钉死）和 `deploy/docker/netease-api/package.json` 都是。升级时两处和各自的锁文件一起改。
- **桌面端怎么用**：主进程在工作线程里加载这个包，起一个只听 `127.0.0.1` 的本地服务（`electron/netease/neteaseApiWorker.cjs`，线程由 `neteaseApiHost.cjs` 开）；页面直接向 `http://127.0.0.1:<端口>` 发 HTTP（`netease/netease.ts`）。网页版发到 `VITE_NETEASE_API_BASE`。
- **我们改了什么**（都在 `electron/netease/`）：
  - 加载前替换包内部的 `util/request` 导出（`withoutImplicitClientIp`）：只有显式要求随机国内 IP 的请求才带伪造的来源 IP，其余请求不写 `X-Real-IP` / `X-Forwarded-For`。原因写在 `neteaseApiStartup.cjs`：上游默认的写法会让扫码确认失败。Docker 镜像用 `deploy/docker/scripts/patch-music-api-client-ip.mjs` 对包的 `server.js` 做同样的事。
  - 推迟加载包依赖的 jsdom，到收藏歌单这类带 checkToken 的请求才加载（`lazyJsdom.cjs`）。
  - 启动时刷新匿名 token 和 xeapi 公钥，每个网络请求有时限（`neteaseApiStartup.cjs`），因为上游的启动请求本身没有超时。
  - 登录诊断包在请求外面（`neteaseLoginDiagnostics.cjs`）。
- **上游变了怎么跟**：
  - `neteaseApiWorker.cjs` 直接 require 包里的这几个路径：`util/request`、`main`、`util/xeapiKey`、`util/index`、`server`；补丁脚本改的是 `server.js`。升级前先看这些文件还在不在、导出的名字变没变。
  - 升级要改三处：根目录 `package.json` 和锁文件、`deploy/docker/netease-api/package.json` 和它的锁文件。
  - 模组的实验接口 `platform.raw`（Folium 1.7）按包里 `module/` 的文件名直通后端：哪些模块能读、能写、永远拒绝，记在 `netease/neteaseRaw.ts` 的分类表里，表外的一律拒绝。上游新增模块、有人要用时在表里补一行；改名或删掉的模块，`test/unit/onlineMusic/neteaseRaw.test.ts` 读包的 `module/` 目录会报出来。那里报给模组的后端名字和版本取自包自己的 `package.json`，升级后不用改。
  - 测试：`test/unit/electron/neteaseApiStartup.test.ts`、`neteaseApiHost.test.ts`、`lazyJsdom.test.ts`、`neteaseLoginDiagnostics.test.ts` 都用替身，抓不到上游的变化。`npm run probe:netease-xeapi`（`test/manual/netease_xeapi_probe.cjs`）是手动跑的诊断，看 xeapi key 接口在不同网络路径下的答复。

## 酷狗（`kugou`）

- **上游**：第三方库 KuGouMusicApi（MakcRe/KuGouMusicApi），包名 `kugoumusicapi`。另有一处直接调酷狗旧的公开手机接口 `https://m.kugou.com/app/i/getSongInfo.php`，在 `/song/url` 拒绝一个 hash 时用来取播放地址（`kugou/kugouTransport.ts` 的 `requestKugouLegacyPlayInfo`）。
- **版本**：v1.6.0。不是从 npm 装的，是 GitHub 上这个标签的源码包：根目录 `package.json` 和 `deploy/docker/kugou-api/package.json` 都写 `https://github.com/MakcRe/KuGouMusicApi/archive/refs/tags/v1.6.0.tar.gz`。
- **桌面端怎么用**：主进程直接 require 这个包、调用它的函数，不起本地服务（`electron/kugou/kugouApiBridge.cjs`，加载前设 `process.env.platform = 'lite'`）。设备 cookie 和登录态由桥接层存，用系统加密。网页版发到 `VITE_KUGOU_API_BASE`。
- **网页版后端（Vercel Serverless）**：`api-ts/kugou.ts`（`npm run build:vercel-api` 编成入库的 `api/kugou.js`，Node Runtime，`vercel.json` 把 `/api/kugou/:path*` rewrite 到扁平入口），`VITE_KUGOU_API_BASE` 填 `/api/kugou`。包装层只暴露 transport 37 个操作里除 `logout` 外的 36 个（`logout` 上游没有模块，包装层直接答成功）；每次调用补 server.js 同款设备身份（GUID/MID/DEV/MAC/WEBGL，容器内只生成一次），不设 `platform='lite'`（实测 lite 路径挂起，默认 android 路径才通）；上游调用 8 秒超时（`KUGOU_API_TIMEOUT_MS` 可覆盖），库内没有超时；酷狗答了话的失败（含 error_code，如 20028）HTTP 200 透传（仅做 JSON 安全化：丢掉 undefined 与函数值，Error 截断为 200 字），让 transport 的重注册重试跑到，没答上话才回结构化 502/504/429。`vercel.json` 的 `functions.api/kugou.js.includeFiles` 把 `module/` 打进包，防 nft 漏掉 `main.js` 动态 require 的模块（真实 Vercel 打包未验证）。与桌面桥接层有一处分歧：桥（`electron/kugou/kugouApiBridge.cjs`）在 `playlist_track_all` 缺失时回落到 `playlist_track_all_new`，包装层不回落——两个上游模块是不同接口（旧模块公开歌单、参数 `id`；新模块本人歌单、参数 `listid` + `userid`/`token`），拿同一批参数调后者会静默返回另一份歌单，包装层缺模块时直接回 502 `operation-unavailable`。桥的同款回落是否一并修，需另行决定，本轮不改桥。
- **我们改了什么**：桌面端没有改包；Docker 镜像跑同一个 `patch-music-api-client-ip.mjs`，改包的 `server.js`。
- **上游变了怎么跟**：
  - 接口的参数和答复按 `docs/ku-go-api-docs.md` 对；开发时怎么用真的服务对齐，见 skill `kugou-provider-alignment`。
  - 升级改两处的源码包地址和各自的锁文件。
  - 测试：`test/unit/electron/kugouApiBridge.test.ts` 用替身代替包，`test/unit/onlineMusic/kugouTransport.test.ts`、`kugouProvider.test.ts` 用替身代替请求：抓得到我们自己的解析错，抓不到上游改了答复。包装层单测 `test/unit/onlineMusic/kugouServerless.test.ts` 用替身代替包，守路径映射、设备注入、超时和错误分类；同样抓不到上游改了答复。

## QQ 音乐（`qq`）

- **上游**：第三方库 `@yakult-green-tea/qq-music-api`（仓库 yakult-green-tea/qq-music-api），代我们向 QQ 音乐的接口发请求。
- **版本**：3.3.9，根目录 `package.json`（钉死）和 `deploy/docker/qq-api/package.json` 都是。
- **怎么用**：
  - 桌面端：主进程 require 这个包，包在 require 时自己起一个 HTTP 服务（`electron/qq/qqApiStartup.cjs`）；页面经 `window.electron.getQqPort` 拿到端口，向 `http://127.0.0.1:<端口>` 发请求（`qq/qqTransport.ts`）。登录会话由 `electron/qq/qqAuthSessionRepository.cjs` 存。
  - 网页版：用包的 `./serverless` 导出，Vercel 的入口是 `api-ts/qq.ts`（编译成入库的 `api/qq.js`），Cloudflare 的是 `worker/qq.ts`，扫码登录通道在 `worker/qqQrChannel.ts`。两边都挂在 `/api/qq`，`VITE_QQ_API_BASE` 填 `/api/qq`。
  - 有两处不经后端，直接向 QQ 的 musicu 发匿名请求：匿名搜歌与歌词（`qq/qqLyricProvider.ts`）、按数字 songid 查歌和批量查歌（`qq/qqTransport.ts` 的 `requestQqMusicu`）。桌面端直连 `u.y.qq.com`，网页版经前端同源的 `/api/lyric-proxy`。
- **我们改了什么**：不改包。`api-ts/qq.ts` 和 `worker/qq.ts` 只把宿主的路径还原成包认识的路径。部署细节（Vercel、Cloudflare、Docker、裸 Node 四种）在 [`docs/qq-music-deployment.md`](../../../docs/qq-music-deployment.md)。
- **上游变了怎么跟**：
  - `test/unit/onlineMusic/qqServerlessClosure.test.ts` 读真的包：`./serverless` 的依赖里不能有别的 npm 包和 `node:*`，`process.env.*` 要能在编译时换掉，入库的 `api/qq.js` 要存在。升级后这条最先告诉你网页版还能不能部署。
  - `test/unit/onlineMusic/qqServerlessAdapter.test.ts`、`qqTransport.test.ts`、`test/unit/electron/qqApiStartup.test.ts` 用替身，抓不到包的接口变化。
  - 包的路径（`/getMusicPlay/:songmid` 这类）写在 `qq/qqTransport.ts` 开头的操作表里，包改了路径要跟着改这张表。
  - 升级改根目录和 `deploy/docker/qq-api/` 两处，再按 `npm run build:vercel-api` 重新生成 `api/qq.js`。
  - 按数字 songid 查歌不走后端：3.3.3 的 `/getSongInfo` 把 songid 当字符串交给 QQ，QQ 只认数字（2026-10-21 实测），serverless 的这条路由 songmid 必填。上游修好后也不改回来：用户自己部署的后端版本跟不上。QQ 改了 musicu 的协议或子请求上限时，用 `node test/manual/qq_musicu_song_detail_probe.mjs` 复查（加 `--relay <网页部署的源>` 查中转出口）。

## 波点（`bodian`，桌面端 + 网页版）

- **上游**：库 `bodian-music-api`（仓库 Mintcolour/bodian-music-api），请求签名、扫码、目录、播放、曲库、写入和歌词解码都在包里。
- **版本**：0.1.2，钉死在根目录 `package.json`。Docker 里没有波点。
- **怎么用**：
  - 桌面端：主进程直接调包，不起服务也不开端口（`electron/bodian/bodianApiBridge.cjs`）；IPC 只放行包导出的 `BODIAN_OPERATIONS` 里的操作。会话存在 `electron/bodian/session.cjs`，音频和封面的跨域在 `electron/bodian/mediaCors.cjs`。
  - 网页版：Vercel Serverless 包装器 `api-ts/bodian.ts`（`npm run build:vercel-api` 编成入库的 `api/bodian.js`，Node Runtime，`vercel.json` 把 `/api/bodian/:path*` rewrite 到扁平入口），`VITE_BODIAN_API_BASE` 填 `/api/bodian`。包装层只暴露 transport 的 27 个操作（操作表与 transport 的 `BODIAN_OPERATIONS` 双向核对）；会话不在服务端留存，前端每次 POST 都在 body 里带上 `{ uid, token, user }` 全套，包装器按请求建内存 store 种子，应答信封 `{ status, body, session }` 回当前会话，包清掉会话时回 null，前端跟着清；扫码四个操作走 handler 内单例（码存在包实例的内存 Map 里，轮询要打到同一暖容器，与酷狗“设备身份容器内只生成一次”同一假设；单例只假设单用户使用——同一暖容器上多人同时确认扫码，理论上可能读到对方刚写入的会话，本应用是 Ma 单人使用，不追）；设备标识容器内只生成一次（32 位小写 hex，`BODIAN_DEVICE_ID` 可覆盖）；上游调用默认 8 秒超时（`BODIAN_API_TIMEOUT_MS` 可覆盖），`audio` 一次操作连调两次上游、单独给 20 秒；写操作（喜欢/歌单增删）超时后前端不自动重试（调用可能已在服务端生效，重试会重复写入）；包答了话的失败 HTTP 200 透传 `{ error: { code, message } }`，没答上话才回结构化 502/504；上游限流被包折成 200 + `{ error: { code: 'network' } }`，包装器不回 429，transport 的 429/`Retry-After` 分支只防中间层（CDN/代理自己回 429）。包体积约 1.7MB（包 112K + `qrcode` 888K + 其子依赖 656K），远小于 50MB 上限。
- **我们改了什么**：不改包。协议上的问题在包的仓库里修好、发新版本，Folia 再升级依赖。
- **上游变了怎么跟**：规则和验收步骤见 [`docs/bodian.md`](../../../docs/bodian.md) 的“会话”“验证”两节（版本必须钉死，锁文件只用 npm 上的版本）。测试里 `test/unit/onlineMusic/bodianAlbumPaging.test.ts`、`test/unit/gridView/bodianCollectionPaging.test.ts`、`test/unit/onlineMusic/loginFailurePlatforms.test.ts` 用真的 `createBodianApi`，只把发请求的那一层换成测试里写好的答复：包的接口或翻页规则变了，这几条会失败。`test/unit/electron/bodianApiBridge.test.ts` 管 IPC 和会话。网页版包装层单测 `test/unit/onlineMusic/bodianServerless.test.ts` 用替身代替包，守路径映射、会话随请求走、扫码单例、超时和错误分类，另有一组用真包 + 测试里写好的 HTTP 答复跑扫码全程；同样抓不到上游改了答复。匿名搜索、匿名免费曲整首播放地址与 VIP 试听的实测见工作日志 `~/workspace/folia-bodian-worklog.md`（2026-11-25）。

## YouTube Music（`ytm`，仅桌面端）

- **上游**：
  - `youtubei.js`（仓库 LuanRT/YouTube.js）：向 YouTube 自己的 InnerTube 接口发请求，解析答复。
  - `googlevideo`：按 SABR 读音频流（`electron/ytm/ytmApiBridge.cjs` 里和 youtubei.js 一起按需加载）。
  - `bgutils-js`（仓库 LuanRT/BgUtils）：跑 Google 的 BotGuard 脚本，做出音频服务器要的 proof-of-origin 令牌（`electron/ytm/poToken.cjs`）。
  - YouTube 自己的播放器脚本和 BotGuard 脚本：第三方代码，随时会变，放在没有 Node、没有网络的隐藏页面里跑（`electron/ytm/sandbox.cjs`）。
- **版本**：根目录 `package.json` 钉死 `youtubei.js` 18.1.0、`googlevideo` 4.1.1、`bgutils-js` 4.0.3。
- **我们包了什么**（都在 `electron/ytm/`）：
  - 把 youtubei.js 的 `Platform.shim.eval` 换成在沙箱页面里执行（`ytmApiBridge.cjs`）。
  - 取逐行时间的歌词时冒充手机 App：`MOBILE_CLIENT` 写死 `ANDROID_MUSIC` 7.21.50（同一文件），网页客户端只给纯文本歌词。
  - 网页登录、收藏、列表页、探索页由我们自己的文件读网页客户端的答复（`webSignIn.cjs`、`webSaves.cjs`、`webPages.cjs`、`webExplore.cjs`），目录节点由 `tiles.cjs`、`catalog.cjs` 读。
- **上游变了怎么跟**：
  - 先看 youtubei.js 和 BgUtils 的发布说明，再在应用里用访客和登录的账号各放一首歌。
  - `test/unit/ytm/` 下的测试都用替身或裁剪过的样本（例如 `ytmTiles.test.ts` 直接把样本交给 `tiles.cjs`、`catalog.cjs`，不跑 youtubei.js），上游改了解析结果它们抓不到。
  - YouTube 改了播放器或 BotGuard，表现是音频请求 403 或歌放不出来；日志都以 `[Ytm]` 开头。
  - 平台条目里更多实测（音质档位、会员判断、登录方式）在同目录 `README.md` 的 `ytm/ytmProvider.ts` 一条。

## Spotify（`spotify`，仅桌面端）

- **上游**：
  - Spotify 自己应用用的两个服务，没有公开文档：查询服务 `https://api-partner.spotify.com/pathfinder/v2/query` 和 `https://spclient.wg.spotify.com`（`electron/spotify/spotifyApiBridge.cjs`）。公开的 Web API 对这种登录一律答 429（那个文件开头记着 2026-10-08 实测）。
  - 登录走 `https://accounts.spotify.com/authorize` 和 `/api/token`（`electron/spotify/signIn.cjs`）。
  - 音频：`@lox-audioserver/node-librespot`（仓库 lox-audioserver/node-librespot），librespot 的 Node 原生模块，用账号连上 Spotify 拿到文件位置和密钥；文件从 CDN 按范围读、边读边解密（`electron/spotify/audio.cjs`）。
  - 备用的播放方式：Spotify 官方的 Soloist 程序（文档 https://developer.spotify.com/documentation/soloist），给 Spotify 不发音频密钥的账号用。用的人自己下载、自己生成 API 密钥；Folia 启动它、经它的本机 WebSocket 控制接口播放（`electron/spotify/soloist.cjs`）。
- **版本**：
  - 查询服务：每个查询的名字和哈希写在 `spotifyApiBridge.cjs` 的 `QUERIES`（改账号的那些在同一文件的另一张表），注释写着 2026-10-08 读到的。这就是“钉住的版本”。
  - `@lox-audioserver/node-librespot` 0.5.1，在根目录 `package.json` 的 `optionalDependencies`：没有现成构建的系统上装不上也不让整个安装失败。现成构建是 win32-x64、darwin-arm64、linux-x64 和 linux-arm64（glibc），没有 darwin-x64；打包时这些 `.node` 文件放在 `asarUnpack` 里。
  - Soloist 不随 Folia 分发（Spotify 不许转发它的压缩包和程序），也就没有钉住的版本：用的人选哪个构建就是哪个。每个构建从构建日起 90 天后拒绝启动（退出码 10），版本号和构建时间从 `soloist --version` 读（`soloistBuild.cjs`，输出格式没有文档，读法是宽松的）。
- **我们包了什么**：查询和改动只能经桥接层发，页面只能发 `QUERIES` 里的名字；token 不出主进程。歌曲缓存存的是 Spotify 加密过的文件，密钥不落盘（`audioFiles.cjs`）。Soloist 的 API 密钥用系统钥匙串加密存在主进程，不回给页面；它的控制接口只开在 `127.0.0.1` 上、端口由系统挑，页面不知道端口。
- **上游变了怎么跟**：
  - Spotify 换掉一个查询时答复里带 `PersistedQueryNotFound`，主进程记一行 `[Spotify] query <名字> failed`。要改的是 `QUERIES` 里那个哈希，以及 `spotify/spotifyNormalize.ts` 里读答复的地方。新的哈希从哪里读到，代码和文档都没写：不清楚。
  - `test/unit/spotify/` 下的测试（`spotifyApiBridge.test.ts`、`spotifyAudio.test.ts`、`spotifyAudioFiles.test.ts` 等）用替身，抓不到 Spotify 改了查询或答复。
  - 升级 node-librespot 前看它支持哪些系统；平台条目里的实测在同目录 `README.md` 的 `spotify/spotifyProvider.ts` 一条。
  - Soloist 的命令行参数和控制接口（`-n` 设备名、`-k`、`-D`、`-C`、`-z`（0 或 100 以上的 MB）、`-i` 初始音量、`-w 127.0.0.1:0` 与数据目录里的 `ws.port`，命令 `play` / `pause` / `seek` / `set_volume` / `set_repeat_*`，事件 `auth_state` / `playback_state` / `track_changed` / `position_sync`）照 2026-11 的官方文档写；它改了，`soloist.cjs` 跟着改。它没有曲目结束事件、会自己续播推荐，结束是按位置判断的；`test/unit/spotify/soloist.test.ts` 用替身，抓不到它改了协议。

## 汽水音乐（`qishui`，仅桌面端）

- **上游**：[`qishui-music-api`](https://github.com/GSQZ/qishui-music-api)，MIT 许可，独立维护车机 HTTP 协议、客户端参数、票据签名、主动扫码授权、目录分页、推荐状态及未加密音频地址选择，不依赖官方客户端安装。
- **版本**：0.2.1，钉死在根目录 `package.json`，锁文件使用 npm Registry 的 tarball 和 integrity，不使用本地文件、tarball 或 Git 分支引用。包没有传递的运行时依赖；网页版和 Docker 不调用它。
- **怎么用**：`electron/qishui/qishuiApiBridge.cjs` 直接调用 `createQishuiApi`，注入设备标识、会话仓库和 Electron `net.fetch`，只放行包导出的 `QISHUI_OPERATIONS`。`session.cjs` 保留原来的存储键和 safeStorage 加密，设备标识由包生成和校验；加密不可用时会话只在内存中保存。`mediaCors.cjs` 只登记已签发音频地址及公共图片域名。渲染进程只从包导入类型，不加载协议代码。
- **我们不改包**：Folia 不覆盖包内文件，不保留平台客户端标识、签名或协议实现。包只使用主动扫码授权的会话，不读取其他应用凭据、不加载官方客户端原生模块、不解密受保护音频；没有接口的写入能力保持关闭。
- **上游变了怎么跟**：在独立仓库修复协议并发布新版本，Folia 明确升级钉死版本后回归。确认扫码、会话恢复、搜索、自己的歌单及下一页、逐字歌词、标准音质地址、试听标记与片段歌词起点、场景切换和补歌，以及红心、自建歌单增删、最近播放分页和可播性检查；场景目录仍从包读取，不在界面写死。打包后核对 npm 包及其运行时依赖进入产物。
- **测试**：协议、扫码、推荐流和受保护音频拒绝的单测跟随独立包。Folia 的 `test/unit/electron/qishuiApiBridge.test.ts` 测操作白名单、会话加密恢复、内存回退和音频登记；`test/unit/qishui/packagePaging.test.ts` 使用真实包、桥和 renderer adapter，只替换 HTTP 答复，核对不透明游标、喜欢列表、最近播放分页和新增写入操作。`test/unit/qishui/` 其余测试覆盖归一化、歌词时间、本地匹配、歌词源可用性、电台目录和 Omni 能力边界。0.2.0 接入后已启动 macOS Electron 开发版，确认加载新版包、恢复登录、读取喜欢列表并打开最近播放，用户本地测试反馈未发现问题；0.2.1 补上公共客户端票据过期重取与失效后的有界重试，已核对 Registry 发布内容并做宿主回归；Windows、Linux、完整安装包和真实长期续期仍需人工验收。

## Spotify Web 版（`spotifyWeb`，已接通，浏览器直连）

- **上游**：Spotify Web API（`https://api.spotify.com/v1`，搜索 `/v1/search`、歌曲 `/v1/tracks`、专辑 `/v1/albums`、歌手 `/v1/artists`、歌单 `/v1/playlists`、歌单详情 `/v1/playlists/{id}`、歌单曲目 `/v1/playlists/{id}/tracks`、我的歌单 `/v1/me/playlists`、喜欢的歌 `/v1/me/tracks`、个人资料 `/v1/me`、启动播放 `PUT /v1/me/player/play`、加进队列 `POST /v1/me/player/queue`）+ Web Playback SDK（`https://sdk.scdn.co/spotify-player.js`，页面内播放器，动态加载，不钉版本）。Web API 没有歌词端点，歌词不由 Spotify 提供；曲目只带 30 秒试听地址 `preview_url`。与桌面版 `spotify` 的上游（librespot 原生模块 + 未公开的 partner 接口）无关，不复用。权限是 `streaming user-read-email user-read-private user-modify-playback-state playlist-read-private user-library-read`（只读的歌单与喜欢列表；加 scope 后旧 token 不自动升级，须重新授权；喜欢的歌写入另有 scope，本次不申请）。
- **版本**：无可钉死的版本：Web API 不带版本号，SDK 由 Spotify 的 CDN 直供当前构建。access token 有效期 1 小时，由浏览器用 refresh token 续期（两个 token 都存 localStorage，见 README 的信任边界）；PKCE 的 verifier 也存在 localStorage（回跳在新标签页处理，sessionStorage 按标签页隔离）；redirect URI 固定为部署域名根路径，须在 Spotify 开发者应用里登记。
- **怎么用**：Route B 浏览器直连：`src/services/onlineMusic/spotifyWeb/` 的 Provider、Transport、归一化、失败分类、PKCE 授权（`spotifyWebAuth.ts`）与外部播放 steering 都是真实实现；搜索/歌单搜索/歌曲详情直接调 `https://api.spotify.com/v1`，登录走浏览器直连 PKCE，播放由 Web Playback SDK 的页面内播放器代播（`externalPlayback: true`、`playback: false`，DRM，无音频地址），且只对 Premium 订阅者播全曲。歌单与曲库走 `spotifyWebLibrary.ts` 的 `library` / `catalog`（用户歌单、歌单曲目分页、喜欢的歌整份读 + 总数、歌单详情；曲目归一化带 `duration_ms` 原值与 `sourceRef.providerId: 'spotifyWeb'`，供跨源匹配直接消费）；`playback` 成员只有 `getSongDetail`（按 id 查歌，查不到回 null，`getAudioSource` 回 null）；搜索页粘贴框走通用的 `searchLinkPaste` 能力（`omni.resolvePastedLink` → `spotifyWebLinkPaste.ts` 解析 `open.spotify.com` / `spotify:` 链接，单曲进队列准备、歌单进歌单页，专辑与歌手链接只解析）。
- **前置条件（上线前）**：① Spotify 开发者应用与 Client ID（免费创建，`VITE_SPOTIFY_CLIENT_ID`，部署时在 Vercel 环境变量里设置）；② redirect URI 登记并指向部署域名根路径；③ 用户需 Spotify Premium 订阅才能播全曲，否则仅 30 秒试听。`VITE_SPOTIFY_WEB_API_BASE` 保持空着不用，不把桌面版的 librespot / partner 接口调用抠出来复用到 Web。
- **测试**：`test/unit/spotifyWeb/` 覆盖归一化、能力边界、失败分类、PKCE 授权（假 Client ID + mock fetch，不发真实请求）、transport（401 续期重试、403 `PREMIUM_REQUIRED`、429 `Retry-After`）与外部播放 steering（假 `window.Spotify` 播放器）；`library.test.ts` 覆盖用户歌单分页、歌单曲目分页（含空曲目与播客单集跳过）、歌单详情 404 回 null、喜欢的歌整份读与总数；`linkPaste.test.ts` 覆盖四种链接解析、非法输入与粘贴解析（单曲进队列、歌单进歌单页）。

## KKBOX（`kkbox`，窄版 Phase 1：元数据 + 跳官方播放）

- **上游**：KKBOX Open API v1.1（`https://api.kkbox.com/v1.1/`，搜索 `/v1.1/search`、歌曲 `/v1.1/tracks/{id}`、歌手 `/v1.1/artists/{id}`、专辑 `/v1.1/albums/{id}`、排行榜 `/v1.1/charts`、精选歌单 `/v1.1/featured-playlists`、新歌歌单 `/v1.1/new-hits-playlists`、分享歌单 `/v1.1/shared-playlists/{id}`、曲风/心情电台 `/v1.1/genre-stations`、`/v1.1/mood-stations`）。官方 API 参考：https://docs-en.kkbox.codes/v1.1/reference；开发者站：https://developer.kkbox.com/；JS SDK 文档：https://kkbox.github.io/OpenAPI-JavaScript/。
- **版本**：无 npm 包可钉：Open API 是 HTTP 接口，不带版本号。**不依赖任何 KKBOX SDK**（官方 SDK 均无播放/歌词类，且停更风险高）；前端只依赖上述端点路径与响应字段，见 `kkbox/kkboxTransport.ts` 的操作表与 `kkbox/kkboxNormalize.ts`。
- **怎么用**：浏览器只调同源后端中间层 `VITE_KKBOX_API_BASE`（默认 `/api/kkbox`，`api-ts/kkbox.ts` 代理到 `api.kkbox.com` 并持有应用级 Token）。认证服务器不支持 CORS，Client Secret 绝不能进浏览器代码或 `VITE_` 环境变量；Client Credentials 只能访问公开数据，不能访问用户私人数据，不能播放。Token 有效期（`expires_in` 的语义）、限流/配额数字、MY 在马来西亚停服后是否仍有效，均须真实密钥/响应核实，不编数字。
- **能力边界**：只开 `search`。`playback: false`（Open API 无音频 URL，Track 只有指向 KKBOX 网页的 `url`）、`externalPlayback: false`（无官方可 steering 的播放器）、`lyrics: false`（无歌词端点；歌词走 Folia 现有的跨源自动匹配，标注实际提供方，绝不写“KKBOX 歌词”）、`auth: false`（无用户登录）。曲目详情用 `Track.url` 提供“在 KKBOX 打开”跳转（方案 D），不承诺站内播放。**不做** `/recommendations`（无官方 SDK 佐证）。Territory：TW/HK/SG/MY/JP，默认 TW，无 CN；MY 以 JS/Go SDK 为准，Python SDK 的 MA 疑似笔误，须以官方参考或真实响应核实。
- **上游变了怎么跟**：官方改了端点路径或响应字段，`kkboxTransport.ts` 的操作表与 `kkboxNormalize.ts` 的字段读取要跟着改；改之前先以真实密钥复核官方 API 参考（docs-en 站为 JS 渲染页，须人工在浏览器里核对端点正文）。`duration` 的单位官方未注明，前端按毫秒处理，须以真实响应核实。
- **测试**：`test/unit/kkbox/` 覆盖归一化、翻页、失败分类与 Provider 能力边界（mock fetch，不发真实请求）；`test/unit/onlineMusic/omniArchitecture.test.ts` 认得 `kkboxTransport`；`test/unit/i18n/providerName.test.ts` 要求四份语言文件都有 `onlineProviderName.kkbox`。这些测试抓不到上游改了答复、Token 换取失败或中间层未部署：上线前须以真实 Client ID/Secret 在 Preview 上实测搜索、详情跳转与 401/429 行为。

## Deezer（`deezer`：搜索 + 元数据 + 30 秒试听）

- **上游**：Deezer 公开 API（`https://api.deezer.com/`，免 key、无需认证；搜索 `/search`、分类搜索 `/search/album`、`/search/playlist`、歌曲 `/track/{id}`、专辑 `/album/{id}` 及其曲目 `/album/{id}/tracks`、歌手 `/artist/{id}` 及其热门 `/artist/{id}/top` 与专辑 `/artist/{id}/albums`、歌单 `/playlist/{id}` 及其曲目 `/playlist/{id}/tracks`）。官方 API 参考：https://developers.deezer.com/api。
- **版本**：无 npm 包可钉：公开 API 是 HTTP 接口，不带版本号。**不依赖任何 Deezer SDK**；前端只依赖上述端点路径与响应字段，见 `deezer/deezerTransport.ts` 的操作表与 `deezer/deezerNormalize.ts`。
- **怎么用**：浏览器只调同源后端中间层 `VITE_DEEZER_API_BASE`（`.env.example` 的值是 `/api/deezer`，须在 Vercel 环境变量里设置；未设置时 transport 报 not-configured，Deezer 不可用。`api-ts/deezer.ts` 代理到 `api.deezer.com`）。必须走中间层：2026-12-01 实测 `api.deezer.com` 的响应头没有 `Access-Control-Allow-Origin`，浏览器跨域读不到响应；试听音频走同源 `/api/lyric-proxy` 中继（`cdnt-preview.dzcdn.net` 已在服务端白名单里，只放行 .mp3、2MB 上限、流式转发 Range，与网易云试听同一路），不再直连该 CDN。没有任何凭据：公开端点不要 key，中间层不读密钥环境变量。
- **能力边界**：开 `search`、`playback`、`albums`、`artists`。`playback` 只有 30 秒试听：`preview` 是官方给的 30 秒 MP3（`ProviderAudioSource.preview: true`，只列 `standard` 一档），界面以 `status.deezerPreviewOnly` 明示“试听 30 秒”，全曲链接是 `link` 指向的 deezer.com 页面（需 Premium 在 Deezer 侧播放；官方指南明文禁止经 API 暴露全曲 URL，这里不编全曲地址）。`lyrics: false`（无官方歌词接口，绝不接第三方歌词；歌词走 Folia 现有的跨源自动匹配，标注实际提供方，绝不写“Deezer 歌词”）、`auth: false`（无用户登录）、`externalPlayback: false`（无官方可 steering 的播放器）。试听地址带签名过期参数（hdnea），播放时每次重新问详情拿新鲜地址，不缓存。地区：`available_countries` 213 个、无 CN——Deezer 不服务中国大陆，界面与文档都要明示；`readable: false` 的歌只报 `unknown` + `restricted`（从不是“下架”），无试听地址时报 `no-audio` 加“可能限地区”的提示，不用共享的 `region-restricted` 文案（那句写的是“仅限大陆”，与 Deezer 相反）。华语曲库薄：实测搜周杰伦 total=2（真实数据），Adele total=300。
- **上游变了怎么跟**：官方改了端点路径或响应字段，`deezerTransport.ts` 的操作表与 `deezerNormalize.ts` 的字段读取要跟着改；改之前以真实响应复核官方 API 参考。速率限制官方未给明确数字：不编数字，前端 transport 把请求串行化，429 按 Retry-After 退避。
- **测试**：`test/unit/onlineMusic/deezer*.test.ts` 覆盖归一化、翻页、失败分类、Provider 能力边界与中间层路由/入参/429/504（mock fetch，不发真实请求）；`test/unit/onlineMusic/omniArchitecture.test.ts` 认得 `deezerTransport`；`test/unit/i18n/providerName.test.ts` 要求四份语言文件都有 `onlineProviderName.deezer`。这些测试抓不到上游改了答复或中间层未部署：上线前须在 Preview 上实测搜索、详情、试听播放与 429 行为；大陆可访问性须真人实测（中间层在 Vercel，`readable` 反映的是服务器地区，不是听者地区）。

## Audius（`audius`：搜索 + 元数据 + 整曲播放）

- **上游**：Audius 公开 API（`https://api.audius.co/v1/`，免 key、无需认证；曲目搜索 `/tracks/search`、歌单搜索 `/playlists/search`、曲目 `/tracks/{id}`、歌单 `/playlists/{id}` 及其曲目 `/playlists/{id}/tracks`、用户 `/users/{id}` 及其曲目 `/users/{id}/tracks` 与歌单 `/users/{id}/playlists`）。每个请求须带 `app_name`：只是自报的应用名（这里固定填 `Folia`），不用注册、不是密钥。官方文档：https://docs.audius.co（免费档：每秒 10 次、每月 50 万次）。
- **版本**：无 npm 包可钉：公开 API 是 HTTP 接口，不带版本号。**不依赖任何 Audius SDK**；前端只依赖上述端点路径与响应字段，见 `audius/audiusTransport.ts` 的操作表与 `audius/audiusNormalize.ts`。
- **怎么用**：浏览器直连，不用后端中间层、不用环境变量：2026-12-02 实测，带 Origin 的搜索/详情响应都带 `Access-Control-Allow-Origin: *`，浏览器跨域读得到；整曲音频的内容节点直链同样直接播。`getAvailability` 恒为已配置。没有任何凭据：公开端点不要 key。每个请求带 `app_name=Folia`：只是自报的应用名，不用注册、不是密钥。
- **能力边界**：开 `search`、`playback`、`albums`、`artists`。`playback` 是整曲：曲目详情自带的 `stream.url` 是带签名参数的内容节点直链（`ProviderAudioSource.preview: false`，只列 `standard` 一档），播放时每次重新问详情拿新鲜地址，不缓存。`lyrics: false`（无官方歌词接口，绝不接第三方歌词；歌词走 Folia 现有的跨源自动匹配，标注实际提供方，绝不写“Audius 歌词”）、`auth: false`（无用户登录）、`externalPlayback: false`（无官方可 steering 的播放器）。曲库以独立音乐人、混音与翻唱为主，不是主流大厂目录；专辑不是一等资源，标成专辑的歌单（`is_album: true`）按歌单 id 读详情与曲目；歌手是上传曲目的用户。歌单详情上游回的是单元素数组，transport 拆包。`is_delete` 的歌报 `unavailable`（下架）；`is_streamable` 为 false 或 `is_stream_gated` 为 true 的歌报 `unknown` + `restricted`（从不是“下架”），无整曲地址时报 `no-audio`。分页没有总数：`hasMore` 按本页是否满额认，总数恰为 limit 倍数时会多报一页空页（与 iTunes 一样）。地区：Audius 是去中心化网络，不按国家提供服务，无地区限制声明；大陆可访问性须真人实测。
- **上游变了怎么跟**：官方改了端点路径或响应字段，`audiusTransport.ts` 的操作表与 `audiusNormalize.ts` 的字段读取要跟着改；改之前以真实响应复核官方文档。速率限制官方给了免费档数字（每秒 10 次、每月 50 万次）：前端 transport 把请求串行化，远低于这个数，429 按 Retry-After 退避。
- **测试**：`test/unit/onlineMusic/audius*.test.ts` 覆盖归一化、翻页、失败分类与 Provider 能力边界（mock fetch，不发真实请求）；`test/unit/onlineMusic/omniArchitecture.test.ts` 认得 `audiusTransport`；`test/unit/i18n/providerName.test.ts` 要求四份语言文件都有 `onlineProviderName.audius`。这些测试抓不到上游改了答复：上线前须在 Preview 上实测搜索、详情、整曲播放与 429 行为；大陆可访问性须真人实测。

## iTunes（`itunes`：搜索 + 元数据 + 30 秒试听，浏览器直连）

- **上游**：iTunes Search API（`https://itunes.apple.com/`，免 key、无需认证；搜索 `/search`（`media=music`，`entity=song|album`）、按 id 查 `/lookup`（`entity=song|album`，专辑曲目与歌手歌曲/专辑都在一条 lookup 回答里，第一条是被查的资源本身））。官方文档：https://developer.apple.com/library/archive/documentation/AudioVideo/Conceptual/iTuneSearchAPI/（英文）。
- **版本**：无 npm 包可钉：公开 API 是 HTTP 接口，不带版本号。**不依赖任何 iTunes SDK**；前端只依赖上述端点路径与响应字段，见 `itunes/itunesTransport.ts` 的操作表与 `itunes/itunesNormalize.ts`。
- **怎么用**：浏览器直连，不用后端中间层、不用环境变量：2026-12-02 实测搜索响应带 `Access-Control-Allow-Origin: *`，浏览器跨域读得到；试听音频的 CDN 同样允许跨域读。`getAvailability` 恒为已配置。没有任何凭据：公开端点不要 key。搜索与 lookup 都没有 offset 参数：transport 按 `offset + limit` 多要（单次上限 200 条）、再切出本页；`hasMore` 按“要到的条数有没有到顶”认，恰好到顶时可能多报一页空页，不谎报总数。商店默认用美国区（`country=US`，与接口默认值一致，曲库最全）。
- **能力边界**：开 `search`、`playback`、`albums`、`artists`。`playback` 只有 30 秒试听：`previewUrl` 是官方给的 30 秒 AAC（`ProviderAudioSource.preview: true`，只列 `standard` 一档），界面以 `status.itunesPreviewOnly` 明示“试听 30 秒”，全曲链接是 `trackViewUrl` 指向的商店页面（购买或订阅后在商店侧播放；这里不编全曲地址）。Apple 的 Search API 条款只允许用预览等推广内容为商店内容引流、不作娱乐播放，sound samples 须紧邻商店徽章：播放面板上正在放的歌名下方有一条可见的“在 iTunes 商店听完整版”链接（`SongCredits.tsx`，经 `getSongPageUrl` 接 `trackViewUrl`），试听提示本身只是无操作位的状态 toast、不另挂链接；这里不捆 Apple 商标素材。歌手歌曲（`getArtistSongs`）是 lookup `entity=song` 的返回顺序，不保证按热度排，界面上的歌手歌曲栏只标“歌曲”、不标“热门歌曲”。试听地址是静态 CDN 地址，没有签名过期参数：归一化时留底就能直接播，只有没有留底的歌才重新问详情。`lyrics: false`（无官方歌词接口，绝不接第三方歌词；歌词走 Folia 现有的跨源自动匹配，标注实际提供方，绝不写“iTunes 歌词”）、`auth: false`（无用户登录）、`externalPlayback: false`（无官方可 steering 的播放器）。封面只取 `artworkUrl100`，按官方图片地址的尺寸后缀换成 600 像素一档。地区：商店内容按国家区划，美国区默认；大陆可访问性须真人实测。
- **上游变了怎么跟**：官方改了端点路径或响应字段，`itunesTransport.ts` 的操作表与 `itunesNormalize.ts` 的字段读取要跟着改；改之前以真实响应复核官方文档。速率限制官方文档写 Search API 约 20 次/分钟：前端 transport 把请求串行化（搜索框防抖由界面层做），不另加硬性间隔（3 秒一挡会拖慢翻页，超限后端回 429 时按 Retry-After 退避已覆盖）。
- **测试**：`test/unit/onlineMusic/itunes*.test.ts` 覆盖归一化、翻页、失败分类与 Provider 能力边界（mock fetch，不发真实请求）；`test/unit/onlineMusic/omniArchitecture.test.ts` 认得 `itunesTransport`；`test/unit/i18n/providerName.test.ts` 要求四份语言文件都有 `onlineProviderName.itunes`。这些测试抓不到上游改了答复：上线前须在 Preview 上实测搜索、详情、试听播放与 429 行为；大陆可访问性须真人实测。

## YouTube（`youtube`：粘贴链接 + 官方嵌入播放，浏览器直连）

- **上游**：YouTube oEmbed 公开端点（`https://www.youtube.com/oembed?url=<watch>&format=json`，免 key、无需认证；只读标题、频道、封面，不给时长）与官方 IFrame Player API（`https://www.youtube.com/iframe_api`，视频在 YouTube 自己的 iframe 里播，带广告、走 YouTube 自己的会员规则）。官方文档：https://developers.google.com/youtube/iframe_api_reference 与 https://oembed.com/（YouTube 的 oEmbed 提供方）。
- **版本**：无 npm 包可钉：两个都是 HTTP/脚本接口，不带版本号。**不依赖任何 YouTube SDK**；前端只依赖 oEmbed 的响应字段与 IFrame API 的 `YT.Player` 方法（`loadVideoById` / `playVideo` / `pauseVideo` / `seekTo` / `setVolume` / `getCurrentTime` / `getDuration`）及状态/错误码，见 `youtube/youtubeTransport.ts` 与 `youtube/youtubeEmbedPlayer.ts`。IFrame 脚本不钉版本（YouTube 只提供一个当前构建）。
- **怎么用**：浏览器直连，不用后端中间层、不用环境变量：2026-12-07 实测 oEmbed 响应按 Origin 回 `Access-Control-Allow-Origin`，浏览器跨域读得到；`getAvailability` 恒为已配置。没有任何凭据：公开端点不要 key，IFrame 播放器不要 token。**关键词搜索没有**：它要 YouTube Data API v3 与 API key（客户端放 key 会暴露；服务端 key 要一个新的 Serverless Function，Hobby 免费版 12 个函数已满；建 key 须 Ma 本人在 Google Cloud 控制台操作），所以 `capabilities.search` 为 false，`searchSongs` 直接报 `unsupported`，搜索页只给粘贴入口（`linkPaste: true`，见 `omni.isLinkPasteProvider`）。
- **能力边界**：开 `linkPaste`、`externalPlayback`。`playback` 只有详情（按 id 查歌，`getAudioSource` 回 null：音频永不经过 Folia，IFrame 播放器里播）。`lyrics: false`（YouTube 没有官方歌词接口，绝不接第三方歌词；歌词走 Folia 现有的跨源自动匹配，标注实际提供方，绝不写“YouTube 歌词”）、`auth: false`（无用户登录）。歌曲一定标 `isVideo: true`（行标签读 “MV”，绝不说成纯音频）；`durationMs` 为 0（oEmbed 不给时长，播放器上报后才有）；`playbackStatus` 以 `free-full` 打在歌上（oEmbed 只对允许嵌入的视频回 200）。不可嵌入的视频两道门都拦：oEmbed 401/403 时粘贴解析回 `not-embeddable`，不成歌；播放器内报错 101/150 时 `getStatus` 抛错，绝不显示成在播。播放器是可见的浮动视频窗（右下角 320x180，YouTube 视频在播时才显示），不是隐藏的音频管道。地区与广告：以 YouTube 自己的嵌入与地区规则为准，不绕过；大陆可访问性须真人实测（youtube.com 在大陆须 VPN）。
- **上游变了怎么跟**：oEmbed 改了响应字段，`youtubeTransport.ts` 与 `youtubeNormalize.ts` 要跟着改；IFrame API 改了方法或状态码，`youtubeEmbedPlayer.ts` 要跟着改；改之前以真实响应复核官方文档。oEmbed 没有公布的速率限制：粘贴与详情都是用户触发的单次请求，不批量发；429 按 Retry-After 退避。
- **测试**：`test/unit/youtube/` 覆盖链接解析、归一化、transport（mock fetch，不发真实请求）、失败分类、Provider 能力边界与粘贴解析（含 401 的 not-embeddable）及嵌入播放器的 steering（stub `window.YT`，不加载真实脚本）；`test/unit/onlineMusic/omniArchitecture.test.ts` 认得 `youtubeTransport`；`test/unit/i18n/providerName.test.ts` 要求四份语言文件都有 `onlineProviderName.youtube`。这些测试抓不到上游改了答复或 IFrame 脚本行为：上线前须在 Preview 上实测粘贴、播放、暂停/进度/音量与不可嵌入视频；大陆可访问性须真人实测。

## Navidrome（不是 Omni 的 provider）

- **上游**：用户自己的 Navidrome 服务，走 Subsonic API（`/rest/<接口>`），入口是 `src/services/navidromeService.ts`。歌词等扩展先问 `getOpenSubsonicExtensions` 再决定用不用。
- **版本**：请求里写 `v=1.16.1`（Subsonic API 版本）、`c=Folia`；鉴权用 `md5(密码 + salt)` 的 token。没有要装的包。
- **上游变了怎么跟**：Subsonic 是公开的协议，服务端版本由用户自己定。`test/unit/navidrome/navidromeService.test.ts` 用替身代替服务端，管的是我们拼请求和读答复的写法。

## Apple Music（`appleMusic`）原生宿主

- **上游**：Apple Music 官方网页与页面内 MusicKit；网页会变化，没有固定版本。macOS 使用系统 WKWebView，不引入独立浏览器 SDK。
- **Windows SDK**：`Microsoft.Web.WebView2` 固定为 `1.0.4314.35`，在 `electron/appleMusic/windows/FoliaAppleMusicCompanion.csproj` 用 NuGet 精确版本区间 `[1.0.4314.35]` 声明。升级时只改这个宿主的 SDK 声明，并重新构建及执行 Windows 验收。
- **Windows 运行时**：使用本机 WebView2 Evergreen，独立于 SDK 更新；不随仓库分发浏览器。需要系统 .NET Framework 4.8。源码已提供，未在 Windows 编译或验证 DRM，默认入口停用；实验开关与验收见 `electron/appleMusic/windows/README.md`。
- **哪些测试能抓到**：Vitest 覆盖父进程请求、队列、协议与平台可用性分支；抓不到 C# 编译、WebView2 登录/DRM 出声或运行时升级造成的网页行为变化，必须在 Windows 实机验收。

## 飞牛音乐（`fnmusic`，仅桌面端）

- **上游**：用户自己的飞牛（fnOS）NAS 上的飞牛音乐服务，走其网页端 HTTP API（`/music/api/v1/...`，fnOS 内网服务）。登录 `POST /music/api/v1/user/password-login`（SHA-256 密码摘要 + 32hex deviceId；2026-10-28 实测不需要 `authx` 签名），后续请求带设备 Cookie（`music-token`）。
- **版本**：无外部 npm 包；协议按用户机器上运行的 fnOS 网页端实测（接口路径与答复字段记录在 `src/services/onlineMusic/fnmusic/` 下）。没有要装的依赖。
- **怎么用**：`electron/fnmusic/fnmusicApiBridge.cjs` 导出 `createFnmusicApiBridge({ store, safeStorage })`，凭据用 `safeStorage` 加密保存，地址与 token 都从主进程读取，不从 URL 取。播放与封面走 `folia-fnmusic://` 自定义协议（主进程 `protocol.handle` 实时转发、带 Cookie，无需本地 HTTP 代理）。渲染进程的 `fnmusicTransport.ts` 只发操作名，不经手凭据与 token。
- **我们不改上游**：Folia 不覆盖 fnOS 网页端文件，不保留客户端标识、签名或协议实现，只适配其公开 HTTP 接口。
- **上游变了怎么跟**：fnOS 网页端改接口或字段后，`fnmusicApiBridge.cjs` 的请求与 `fnmusicProvider.ts` 的归一化要跟着改；登录失败、接口返回变化以 `[FnMusic]` 前缀日志为准。
- **测试**：`test/unit/fnmusic/` 覆盖归一化、登录参数构造、翻页与可播性检查；桥接层逻辑在 `test/unit/electron/` 下用替身测操作白名单与加密配置恢复。
