# Twitter/X 视频下载 —— 事实调研

- 参考仓库：`/tmp/tw-video-ref`（XiaomingX/twitter-video-download，单 commit `1bd289c`）
- 目标仓库：`/Volumes/MOVESPEED/study/m3u8-agent`（Electron 45 + Vue 3 + TS，HLS 检视/播放/下载）
- 调研方式：只读抓包探测（curl / python3 / node），未改动 `src/`、`package.json`
- 本地样本：调研期间抓取的 40 条真实 `tweet-result` 响应（含敏感/受限内容，已按审计要求删除，不入库）
- 探测时间：2026-12-11

---

## 1. 结论摘要

1. **参考仓库没有任何「提取」能力**：它把推文 URL 丢给第三方 `twitsave.com/info`，用 BeautifulSoup 取 HTML 里第一个 `<a>` 的 href（被 twitsave 用 base64 包了一层），再 `requests.get(stream=True)` 写盘。全程无官方 API、无登录、无错误处理、无多视频、无分页、无断点续传、无画质选择逻辑。（已验证）
2. **twitsave 页面按画质降序排列**，所以 `quality_links[0]` 恰好等于最高画质。实测该页面给 1920x1080、1280x720、640x360、480x270 四档，`[0]` 即 1080p——但代码里没有任何「取最高」的判断，完全依赖第三方 DOM 顺序。（已验证）
3. **推荐主路径**：`GET https://cdn.syndication.twimg.com/tweet-result?id=<id>&lang=en&token=<non-empty>`。无需登录/Cookie/Referer，返回 `mediaDetails[].video_info.variants[]`，同时含 1 条 `application/x-mpegURL` 与 3–4 条 `video/mp4`（按分辨率与码率升序）。（已验证，40 条样本）
4. **token 不被服务端校验**：`token=` 空值 → `200 {}`；`token=0`、`token=x`、`token=1`、`token=%20` → 均 `200` 且返回完整 JSON。因此「token 公式在大 ID 上精度不安全」这个问题在功能上不成立——只要非空。（已验证）
5. **失败响应的判别特征清晰可依**：不存在 → `404 text/html`（X 错误页）；非法/超长 id → `400 {"error":"Bad request."}`；已删除 → `200 TweetTombstone` 且 `tombstone.text` 有文案；**敏感/年龄限制/不可用 → `200 TweetTombstone` 且 `tombstone` 为 `{}`**（已用 fxtwitter 交叉验证这些推文确实存在）。（已验证）
6. **画质上限不是 720p**：实测存在 `1920x1080 / 10368000bps` 的 progressive mp4（ycombinator 2025 年推文，59s ≈ 8.9MB）；14 条媒体条目逐一比对，**mp4 阶梯与 m3u8 阶梯完全一致，没有任何一条 m3u8 高于 mp4**。（已验证）
7. **HLS 音频是独立 rendition**（`TYPE=AUDIO`，32000/64000/128000 三档），而 progressive mp4 是 h264+aac 混流。所以默认走 mp4 可省掉 HLS 下载 + ffmpeg 合流；UI 不需要「HLS 模式」。（已验证）
8. **请求约束**：`cdn.syndication.twimg.com` 要求非空 `User-Agent`（无 UA → `400`，curl 默认 UA 与 Electron UA 均 `200`）；不需要 Referer。响应头 `access-control-allow-origin: https://platform.twitter.com`——**渲染进程直接 fetch 会被 CORS 拦断，必须在主进程发起**。（已验证）
9. **`video.twimg.com` 完全匿名可下**：无 UA/Cookie 限制，`accept-ranges: bytes`，Range → `206` 且 `content-range` 精确，无重定向，`content-length` 可信，`?tag=` 可省，2020 年的旧链接在 2026 年仍可用。连续与并发 10 次请求均无 429。（已验证）
10. **合规边界**：`x.com/robots.txt` 对 `User-agent: *` 是 `Disallow: /`，`video.twimg.com/robots.txt` 同样 `Disallow: /`；X ToS 明确「未经书面许可不得抓取/爬取，不得绕开技术限制」。功能应限定为**用户主动粘贴的单条公开推文**，不做账号时间线/批量/搜索抓取，不登录、不伪造 Cookie。（已验证 robots/TOS 文案）

---

## 2. 逐项证据

### 2.1 参考仓库原理（逐行）

`/tmp/tw-video-ref/main.py`（40 行，无任何测试/配置）：

| 行 | 代码 | 作用与问题 |
|---|---|---|
| 8-21 | `download_video(url, name)` | `requests.get(stream=True)` → 取 `content-length` → `tqdm` 进度 → 1024 字节分块写 `os.getcwd()/name` |
| 9 | `requests.get(video_url, stream=True)` | **没有 `raise_for_status()`**：403/404 也会把错误页写进 .mp4 |
| 10 | `int(response.headers.get("content-length", 0))` | 无 `content-length` 时进度条为 0；不校验实际字节数 |
| 15-17 | `iter_content(1024)` + `open(...,"wb")` | 无 `.part` 临时文件、无 Range 续传、无重试、无超时、无并发 |
| 23-32 | `download_twitter_video(twitter_post_url)` | 全部「解析」逻辑就这 10 行 |
| 24 | `f"https://twitsave.com/info?url={twitter_post_url}"` | 依赖第三方站点，URL 未 `quote()`，参数里带 `&` 会截断 |
| 26 | `bs4.BeautifulSoup(response.text,"html.parser")` | 页面结构一变即挂（`IndexError`） |
| 27 | `find_all("div", class_="origin-top-right")[0]` | 硬编码 Tailwind 类名；无 `.get()` 保护，找不到直接抛异常 |
| 28-29 | `quality_links[0].get("href")` | 取第一个下载按钮，**不解析分辨率**；空列表 → `IndexError` |
| 30-31 | `timestamp = int(time.time())` → `f"{timestamp}.mp4"` | 文件名无推文 ID/作者/画质；同秒并发会互相覆盖 |
| 35 | `main()` 里硬编码 `https://x.com/readswithravi/status/2007511934011351360` | 无 CLI 参数、无批量、无输出目录配置 |

**twitsave 实际给的链接（该推文 `1927771905756369154`）**——把 `?file=` 的 base64 解码后按 DOM 顺序：

```
#0 1920x1080  .../vid/avc1/1920x1080/ADobq9PgvdzH0GJG.mp4
#1 1280x720   .../vid/avc1/1280x720/Bc1khWFqcsA1U1YO.mp4
#2 640x360    .../vid/avc1/640x360/MXCLTJaoWgCGXRK2.mp4
#3 480x270    .../vid/avc1/480x270/AfWUVGf5geEPvYhy.mp4
```

结论：`quality_links[0]` 这次拿到 1080p（因为站点自己降序），但这是**巧合性正确**，不是实现保证；同时它把「解析」外包给了 twitsave，等于把可用性、限流、合规风险全部外置。

复现：

```bash
curl -sS "https://twitsave.com/info?url=https%3A%2F%2Fx.com%2Fycombinator%2Fstatus%2F1927771905756369154" -o ts.html
python3 - <<'PY'
import re,base64,urllib.parse
h=open('ts.html',encoding='utf-8',errors='ignore').read()
for i,l in enumerate(re.findall(r'href="(https://twitsave\.com/download\?file=[^"]+)"',h)):
    b=urllib.parse.unquote(l.split('file=')[1]); b+='='*(-len(b)%4)
    u=base64.urlsafe_b64decode(b).decode()
    print(i,re.search(r'/(\d+x\d+)/',u).group(1))
PY
# → 0 1920x1080 / 1 1280x720 / 2 640x360 / 3 480x270
```

---

### 2.2 提取路径对比

| 路径 | 端点 | 登录 | 第三方 | 返回 | 结论 |
|---|---|---|---|---|---|
| a | `cdn.syndication.twimg.com/tweet-result?id=&lang=&token=` | 否 | **否（X 自家 CDN）** | 完整 tweet JSON，含 `mediaDetails[].video_info.variants` | **推荐** |
| b1 | `cdn.syndication.twimg.com/tweetresult/<token>/result` | 否 | 否 | `404`，空 body | 已下线 |
| b2 | `syndication.twitter.com/tweets.json?ids=` | 否 | 否 | `200`，0 字节 | 已下线 |
| c1 | `api.fxtwitter.com/i/status/<id>` | 否 | 是（第三方代理） | `tweet.media.videos[]`（每条只给**最高**一档 mp4 + width/height） | 可用，但多一跳 |
| c2 | `api.vxtwitter.com/i/status/<id>` | 否 | 是 | `mediaURLs[]` + `media_extended[]`（同样只给最高档） | 可用，但多一跳 |
| d | `publish.twitter.com/oembed?url=` → **301** → `publish.x.com/oembed?url=` | 否 | 是（X 官方 oEmbed） | 只有 `html`（blockquote）+ `author_name`，**没有任何媒体 URL/分辨率** | 不可用于提取 |

关键实测：

```bash
ID=1927771905756369154; TK=$(node token.mjs $ID | awk '{print $2}')

# (b1) 旧 tweetresult 路径
curl -sS -o /dev/null -w "%{http_code}\n" "https://cdn.syndication.twimg.com/tweetresult/$TK/result?id=$ID&lang=en"
# → 404，0 字节
# (b2) 旧 tweets.json
curl -sS -o /dev/null -w "%{http_code} %{size_download}\n" "https://syndication.twitter.com/tweets.json?ids=$ID"
# → 200 0

# (c1) fxtwitter：只给最高档
curl -sS "https://api.fxtwitter.com/i/status/$ID"
# → {"code":200,...,"media":{"videos":[{"type":"video","url":"https://video.twimg.com/amplify_video/1927770223043837952/vid/avc1/1920x1080/ADobq9PgvdzH0GJG.mp4?tag=21","width":1920,"height":1080}],"m3u8":null}}

# (c2) vxtwitter
curl -sS "https://api.vxtwitter.com/i/status/$ID"
# → mediaURLs: [".../1920x1080/ADobq9PgvdzH0GJG.mp4"]，media_extended[0].size={width:1920,height:1080}

# (d) oEmbed
curl -sS -o /dev/null -w "%{http_code} %{redirect_url}\n" "https://publish.twitter.com/oembed?url=https%3A%2F%2Fx.com%2Fycombinator%2Fstatus%2F$ID"
# → 301 https://publish.x.com/oembed?...
curl -sS "https://publish.x.com/oembed?url=https%3A%2F%2Fx.com%2Fycombinator%2Fstatus%2F$ID"
# → {"url":...,"author_name":"Y Combinator","html":"<blockquote class=\"twitter-tweet\">...","type":"rich","width":550}
```

多视频推文 `2130578948488876505`（4 个视频）横向对比：fxtwitter `media.videos` = 4 条，vxtwitter `mediaURLs` = 4 条，均只给各视频的最高档；`tweet-result` 的 `mediaDetails` = 4 条且每条带完整阶梯。

**响应字段差异**：a 给全阶梯（可自选画质、可回退）；c1/c2 只给最高档（省事但丢失分辨率信息、且被第三方加了缓存与可用性风险）；d 完全无媒体信息。

**推荐 a**，理由：X 自有 CDN、无第三方依赖、字段最全、可本地判定画质与多视频；c1/c2 可作为「a 返回异常时的可选降级」（需注意它们会拿到 syndication 返回 tombstone 的推文内容，见 2.4）。

---

### 2.3 syndication token 算法

**结论：token 不被校验，只要参数存在且非空。** 因此公式正确性、Number 精度都不是阻塞项。

实测（`ID=1927771905756369154`）：

```
token=            → HTTP 200, body = {}
token=0           → HTTP 200, 3893 B, 完整 JSON
token=x           → HTTP 200, 3893 B, 完整 JSON
token=1           → HTTP 200, 3893 B, 完整 JSON
token=%20 (空格)  → HTTP 200, 3893 B, 完整 JSON
token=abc123      → HTTP 200, 3893 B, 完整 JSON
```

复现：

```bash
ID=1927771905756369154
for t in "" "0" "x" "1" "%20" "abc123"; do
  printf "token=[%s] -> " "$t"
  curl -sS -o /tmp/t.json -w "HTTP %{http_code} %{size_download}B " \
    "https://cdn.syndication.twimg.com/tweet-result?id=$ID&lang=en&token=$t"
  head -c 20 /tmp/t.json; echo
done
```

**公式仍可用（若要与社区实现保持一致）**：

```
token = ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '')
```

多个真实 ID 的计算结果（`node token.mjs <id>`，输出 `<id> <token>`，本机 Node 生成）：

| tweet id | 计算出的 token | 请求结果 | `__typename` | 含 video_info |
|---|---|---|---|---|
| `2007511934011351360` | `4v6s91dsr7` | 200 | `Tweet` | 有 |
| `1927771905756369154` | `4o89v6eep6` | 200 | `Tweet` | 有 |
| `1845148138358624315` | `4hpc66mpiv` | 200 | `Tweet` | 有 |
| `2130578948488876505` | `55xesvnuofh` | 200 | `Tweet` | 有 |
| `20` | `6dq1a2xwd93` | 200 | `Tweet` | 无 |

**Number vs 高精度（BigInt）**：对全部测试 ID，`Number(id)` 与精确十进制实现产出的 token **都不相同**（19 位 ID 超出 `2^53`，`Number()` 会丢低位；且极小值走 JS 的指数表示分支，例如 `id=20` 时两种实现完全不可比）。用 `node token-compare.mjs` 可复现：

```
2007511934011351360 num=… big=4v6s91dsr7kuom  DIFF
1927771905756369154 num=… big=4o89v6eep8we83  DIFF
1845148138358624315 num=4hpc66mpiv big=4hpc66mpiw35t7  DIFF
2130578948488876505 num=55xesvnuofh big=55xesvnuofig8qq  DIFF
20                  num=… big=6dq1  DIFF
```

→ 结论：**不要把 token 当校验凭据**。实现上二选一即可：
- 最省事且已实测可用：常量 `token=1`（或任意固定字符）；
- 追求与网络既有实现一致：用 JS `Number` 语义实现公式（必须 `Number`，不能用 BigInt，否则 token 反而与社区样例不同）。

推荐前者 + 注释说明「服务端仅要求非空」，避免后来者误以为需要精确算法。

---

### 2.4 响应 schema 的各种分支

样本目录 `samples/` 共 40 条真实响应（含 12 条 tombstone、1 条 article、2 条 note tweet、1 条 4 视频、1 条 2 视频、5 条 animated_gif）。

#### (1) 普通视频 `type: "video"`

```jsonc
{
  "__typename": "Tweet",
  "id_str": "1927771905756369154",
  "user": { "screen_name": "ycombinator", ... },
  "text": "BOND is the AI Chief of Staff ...",
  "possibly_sensitive": false,
  "mediaDetails": [{
    "type": "video",
    "media_url_https": "https://pbs.twimg.com/amplify_video_thumb/1927770223043837952/img/RJ8UEfJpWxvGkr6z.jpg",
    "original_info": { "width": 1920, "height": 1080 },
    "video_info": {
      "aspect_ratio": [16, 9],
      "duration_millis": 59175,
      "variants": [
        { "content_type": "application/x-mpegURL", "url": "https://video.twimg.com/amplify_video/.../pl/PnhMh_rhF-tb7l84.m3u8?v=9d8" },
        { "content_type": "video/mp4", "bitrate": 256000,   "url": ".../vid/avc1/480x270/AfWUVGf5geEPvYhy.mp4" },
        { "content_type": "video/mp4", "bitrate": 832000,   "url": ".../vid/avc1/640x360/MXCLTJaoWgCGXRK2.mp4" },
        { "content_type": "video/mp4", "bitrate": 2176000,  "url": ".../vid/avc1/1280x720/Bc1khWFqcsA1U1YO.mp4" },
        { "content_type": "video/mp4", "bitrate": 10368000, "url": ".../vid/avc1/1920x1080/ADobq9PgvdzH0GJG.mp4" }
      ]
    }
  }],
  "photos": [],
  "video": { /* 仅镜像 mediaDetails[0]，字段名是 camelCase：aspectRatio / durationMs / variants[].type / .src */ }
}
```

- `variants` 顺序：m3u8 在首位，mp4 按分辨率/码率**升序**。
- **顶层 `video` 只镜像第一条媒体**：4 视频推文 `2130578948488876505` 的顶层 `video.variants` 只有 2 条（第 1 个视频的），`mediaDetails` 才是 4 条全量。**必须遍历 `mediaDetails`，不能用顶层 `video`。**（已验证）

#### (2) `animated_gif`

样本 `2120350754926129386`：

```jsonc
"mediaDetails": [{
  "type": "animated_gif",
  "media_url_https": "https://pbs.twimg.com/tweet_video_thumb/HWtlBQLXYAA7vhn.jpg",
  "video_info": {
    "aspect_ratio": [120, 119],
    "variants": [{ "bitrate": 0, "content_type": "video/mp4",
                   "url": "https://video.twimg.com/tweet_video/HWtlBQLXYAA7vhn.mp4" }]
  }
}]
```

- 只有 **1 条** variant、**没有 m3u8**、**没有音轨**、`duration_millis` **缺失**、URL 形如 `video.twimg.com/tweet_video/<id>.mp4`（没有 `amplify_video`/`ext_tw_video` 目录）。下载后 ffprobe 确认：`480x476, 3.40s, 只有 1 条 Video 流，无 Audio`。
- 顶层 `video.contentType = "gif"`，`durationMs = 0`。
- 实现上必须把 `animated_gif` 与 `video` 同等对待，否则「GIF 推文」会被当图片漏掉。

#### (3) 仅图片

样本 `1418667693016711170`（SpaceX 图文推）：

```jsonc
"mediaDetails": [{ "type": "photo", "media_url_https": "https://pbs.twimg.com/media/E7AdwdkUYAAqxy3.jpg",
                   "video_info": {} }],
"photos": [{ ... }]          // 图片另有 photos 数组
"video"                      // 该字段不存在
```

- `mediaDetails` 存在、`video_info` 为 `{}`（空对象而非缺失）；`photos` 非空；无 `video` 字段。
- 判断「有无视频」应看 `mediaDetails[].type`，而不是 `photos.length === 0`：本批样本里 `photos` 非空仅出现在纯图片推文（未观测到图片+视频混合），但 `photos` 与 `mediaDetails` 是两套字段，用 `mediaDetails` 判定更稳。

#### (4) 一条推文多个视频 / 混合媒体

样本 `2130578948488876505`（4 个视频）、`1845148138358624315`（2 个视频）、`2130714089076686983`（4 个 GIF）：

- `mediaDetails.length` = 媒体条数，**顺序即推文内展示顺序**；每条的 `video_info` 各自独立、`media id` 各不相同（`/amplify_video/2130566993149673472/`、`...474`、`...840`、`...104`）。
- 每条媒体的 `expanded_url` 带 `.../video/<1-based index>`，可作为排序/命名辅助。
- 混合媒体（图片+视频）未在样本中出现；按 `type` 逐条分流即可，不需要特判。
- **不存在「一个 mediaDetails 聚合多个视频」的情况**：扫描全部 40 个样本，没有任何一条 `mediaDetails` 的 variants 跨多个媒体 id（判断依据：解析 URL 中的 `/amplify_video|ext_tw_video|tweet_video/<digits>/`，distinct id 恒为 1）。所以 `variants` 里出现多个 id ≠ 聚合，只是不同媒体条目。

#### (5) 转推 / 引用推文 / 长文（note tweet）/ Article

- **引用推文**（`1845148201042534603`、`1998242901000908805`）：顶层 `mediaDetails` 为空，被引推文放在 `quoted_tweet`，其结构与顶层 Tweet 相同（含自己的 `mediaDetails`/`video`）。→ 若要支持「引用里才有视频」，需回退读 `quoted_tweet.mediaDetails`。
- **长文 note tweet**（`1845148201042534603`、`1927771905756369154`）：顶层只多一个 `note_tweet: { id: "Tm90ZVR3ZWV0..." }`，`text` 被截断到 **280 字符**（实测 `text.length = 280`，句子在中间断掉），`note_tweet` 里**没有正文**。→ 长文正文取不到；媒体字段仍按普通推文规则出现在 `mediaDetails`。
- **Article（X 新版文章）**（`2059312764448051555`）：顶层出现 `article` 对象（`title` / `preview_text` / `cover_media`），`text` 只是 `t.co` 短链，`mediaDetails` 为空。
- **转推**：未取得真实转推 ID 样本（GitHub issue 里搜集到的链接都是原推），**未验证**（见 §4）。

#### (6) 已删除 / 受保护 / 敏感 / 年龄限制 / 不存在 / 非法 ID

| 情况 | HTTP | Content-Type | body 特征 | 样本 |
|---|---|---|---|---|
| 正常 | 200 | `application/json` | `__typename: "Tweet"` + `mediaDetails` | 多条 |
| **token 为空** | 200 | json | `{}`（2 字节） | — |
| **已删除**（作者删除） | 200 | json | `{"__typename":"TweetTombstone","tombstone":{"text":{"entities":[…],"rtl":false,"text":"This post was deleted by the post author. Learn more"}}}` | `1266821069823975430` |
| **受保护/敏感/年龄限制/不可用** | 200 | json | `{"__typename":"TweetTombstone","tombstone":{}}`（**空对象，无文案**） | `1849381239284797838`、`2023022843261554734`、`1961497524193145080` |
| **不存在** | **404** | `text/html` | 3656 B 的 X 错误页（`<html class="dog">`，`<title>X / ?</title>`） | `1234567890123456789`、`1` |
| **非法 ID**（非数字，或 ≥20 位） | **400** | json | `{"error":"Bad request."}`（24 B） | `id=abc`、`id=99999999999999999999` |

空 tombstone 的语义由第三方交叉验证：这 3 条在 `api.fxtwitter.com` 均返回 `code:200` 且带完整媒体（其中 `1849381239284797838` 的 `possibly_sensitive = true`，另两条 `false` 但内容属血腥/争议类），说明「推文存在但对访客不可见」。**这是敏感/受限内容的可用判别特征：`tombstone` 为空对象。**

复现：

```bash
curl -sS "https://cdn.syndication.twimg.com/tweet-result?id=1234567890123456789&lang=en&token=1" -o /tmp/a.html -w "%{http_code} %{content_type}\n"   # 404 text/html
curl -sS "https://cdn.syndication.twimg.com/tweet-result?id=abc&lang=en&token=1" -w " %{http_code}\n"                                                # 400 {"error":"Bad request."}
curl -sS "https://cdn.syndication.twimg.com/tweet-result?id=1266821069823975430&lang=en&token=1"                                                     # 200 删除 tombstone（带 text）
curl -sS "https://cdn.syndication.twimg.com/tweet-result?id=1849381239284797838&lang=en&token=1"                                                     # 200 tombstone {}
curl -sS "https://cdn.syndication.twimg.com/tweet-result?id=1927771905756369154&lang=en"                                                             # 200 {}
```

---

### 2.5 画质上限与 HLS

**1080p 确实存在**（样本 `1927771905756369154`，ycombinator，2025-05-28，59.175s）：

```
application/x-mpegURL  -          .../pl/PnhMh_rhF-tb7l84.m3u8?v=9d8
video/mp4  256000      .../vid/avc1/480x270/AfWUVGf5geEPvYhy.mp4
video/mp4  832000      .../vid/avc1/640x360/MXCLTJaoWgCGXRK2.mp4
video/mp4  2176000     .../vid/avc1/1280x720/Bc1khWFqcsA1U1YO.mp4
video/mp4  10368000    .../vid/avc1/1920x1080/ADobq9PgvdzH0GJG.mp4     ← 8,915,412 B
```

完整下载后 ffprobe（`ffmpeg 8.1.3-Jellyfin`）：

```
Duration: 00:00:59.22, bitrate: 1204 kb/s
Stream #0:0 Video: h264 (High) (avc1), 1920x1080, 59.94 fps
Stream #0:1 Audio: aac (LC) (mp4a), 48000 Hz, stereo, 128 kb/s
```

→ **progressive mp4 是 h264+aac 混流**，直接落盘即可播放。

**m3u8（同一条推文）**：

```
#EXT-X-MEDIA:NAME="Audio",TYPE=AUDIO,GROUP-ID="audio-32000",URI="/amplify_video/.../pl/mp4a/32000/....m3u8"
#EXT-X-MEDIA:NAME="Audio",TYPE=AUDIO,GROUP-ID="audio-64000",URI=".../mp4a/64000/....m3u8"
#EXT-X-MEDIA:NAME="Audio",TYPE=AUDIO,GROUP-ID="audio-128000",URI=".../mp4a/128000/....m3u8"
#EXT-X-STREAM-INF:RESOLUTION=480x270,  CODECS="mp4a.40.2,avc1.4D401E",AUDIO="audio-32000"
#EXT-X-STREAM-INF:RESOLUTION=640x360,  CODECS="mp4a.40.2,avc1.4D401F",AUDIO="audio-64000"
#EXT-X-STREAM-INF:RESOLUTION=1280x720, CODECS="mp4a.40.2,avc1.640020",AUDIO="audio-128000"
#EXT-X-STREAM-INF:RESOLUTION=1920x1080,CODECS="mp4a.40.2,avc1.640032",AUDIO="audio-128000"
```

**14 条样本逐条比对 mp4 最高档 vs m3u8 阶梯**（脚本见 §5）：

```
1497743032803753990 mp4_max=1280x720  hls=[480x270, 640x360, 1280x720]        audio=3
1790637656616943991 mp4_max=728x720   hls=[272x270, 364x360, 728x720]         audio=3
1792744751076417813 mp4_max=848x470   hls=[486x270, 848x470]                  audio=2
1793054150277857513 mp4_max=720x1280  hls=[320x568, 480x852, 720x1280]        audio=3
1845148138358624315 mp4_max=720x1280  hls=[…, 720x1280]（2 个视频各自一套）    audio=3
1927771905756369154 mp4_max=1920x1080 hls=[480x270, 640x360, 1280x720, 1920x1080] audio=3
1961497526051185122 mp4_max=576x1024  hls=[320x568, 480x852, 576x1024]        audio=3
1963188200819605523 mp4_max=720x1280  hls=[…, 720x1280]                       audio=3
1981732108931411977 mp4_max=576x1024  hls=[…, 576x1024]                       audio=3
2003941502826041405 mp4_max=720x1280  hls=[…, 720x1280]                       audio=3
2023016968757096584 mp4_max=720x1280  hls=[…, 720x1280]                       audio=3
2024085997013577806 mp4_max=720x990   hls=[…, 720x990]                        audio=3
2095957790141383056 mp4_max=640x480   hls=[360x270, 480x360, 640x480]         audio=3
```

**结论（已验证）**：
- mp4 与 m3u8 的分辨率阶梯**完全一致**，没有任何一条 m3u8 提供更高分辨率；「mp4 只到 720p、要更高只能 HLS」不成立（1080p 在 mp4 里就有）。
- m3u8 **总是**把音频拆成独立 rendition（2–3 档），且音频本身是 **fMP4**（`#EXT-X-MAP` 指向 `.../aud/mp4a/0/0/128000/....mp4` 初始化段）；走 HLS 必须下载视频分片 + 音频分片再 ffmpeg 合流。
- 因此 **UI 不需要「HLS 模式」开关**；默认取 mp4 最高档即可。保留 HLS 只作为未来「某条推文恰好没有 mp4 variant」的兜底（该情况在 14/14 条媒体条目中未出现，未验证）。
- `animated_gif` 没有 m3u8，只有 1 条 mp4（无音轨）。

---

### 2.6 请求约束

| 测试 | 结果 |
|---|---|
| `cdn.syndication` + curl 默认 UA | `200`，3893 B |
| `cdn.syndication` + **无 UA**（`-H "User-Agent:"`） | **`400`，0 字节** |
| `cdn.syndication` + Electron UA（`…Electron/45.6.1 Chrome/140.0.0.0…`） | `200`，3893 B |
| `cdn.syndication` + `Referer: https://x.com/` | 无影响（video.twimg 亦然，`206`） |
| `cdn.syndication` HEAD | `200` |
| `cdn.syndication` 省略 `lang` | `200`（媒体字段不变；是否影响文案未逐语言比对，属推测） |
| `video.twimg.com` 无 UA | `200`（HEAD 正常） |
| `video.twimg.com` 无 Cookie | 正常下载（匿名） |

响应头（`tweet-result`）：

```
HTTP/2 200
content-type: application/json; charset=utf-8
cache-control: must-revalidate, max-age=60
access-control-allow-origin: https://platform.twitter.com     ← 只允许 platform.twitter.com
vary: Accept-Encoding, Accept-Language
```

`video.twimg.com`（mp4 HEAD）：

```
HTTP/2 200
content-type: video/mp4
cache-control: max-age=604800, must-revalidate
access-control-allow-origin: *                                ← 允许任意来源
access-control-expose-headers: Content-Length
accept-ranges: bytes
content-length: 8915412
```

**速率限制**：
- `tweet-result` 连续 10 次串行：10/10 `200`，ttfb 0.39–0.94 s，无 429，无 `x-rate-limit-*` 头。
- `tweet-result` 并发 10 次：10/10 `200`，0.64–1.36 s。
- `video.twimg.com` 并发 10 个 Range：10/10 `206`，0.27–0.68 s。
- 对照：`syndication.twitter.com/srv/timeline-profile/screen-name/NASA` 返回 `429`，带 `x-rate-limit-limit: 30`、`x-rate-limit-remaining: 0` —— **被限流的是时间线/嵌入页接口，不是 `tweet-result`**。但说明 X 会对同类嵌入/时间线接口限流，功能不应做批量时间线抓取。

**CORS 影响（重要）**：`access-control-allow-origin: https://platform.twitter.com` 意味着渲染进程（`file://` 或 `app://` 源）直接 `fetch` 会被浏览器拦断；必须走主进程 `net.fetch`（本项目 `src/main/hls/http.ts` 已是主进程路径，可直接复用）。

---

### 2.7 下载端（`video.twimg.com` mp4）

```bash
U="https://video.twimg.com/amplify_video/1927770223043837952/vid/avc1/1920x1080/ADobq9PgvdzH0GJG.mp4"

curl -sSI "$U" | grep -iE "HTTP|content-length|accept-ranges|access-control-allow-origin|location"
# HTTP/2 200 … content-length: 8915412 … accept-ranges: bytes … access-control-allow-origin: *

curl -sS -r 0-1023 -o /dev/null -D - "$U" | grep -iE "HTTP|content-range|content-length"
# HTTP/2 206 … content-range: bytes 0-1023/8915412 … content-length: 1024

curl -sS -r 8800000- -o /dev/null -D - "$U" | grep -iE "HTTP|content-range|content-length"
# HTTP/2 206 … content-range: bytes 8800000-8915411/8915412 … content-length: 115412
```

- **断点续传可行**：`206` + 精确 `content-range`，尾部请求也正确。
- **无重定向**（无 `location`），`content-length` 与实际字节一致（8915412 = 完整文件）。
- **无鉴权**：不带任何 Cookie 也能下；`?tag=` 可省（去掉 `?tag=10` 仍 `206`）。
- **URL 长期有效**：2020-02 推文的 mp4 链接（`ext_tw_video/1229369724728795137/pu/vid/1280x720/...`）在 2026-12 仍 `206`。
- 文件名建议：`<screen_name>_<tweet_id>_<height>p.mp4`，多视频加 `_1/_2`；复用现有 `sanitizeFileName` / `ensureMp4Extension` / `availableFilePath`（`src/shared/filename.ts`、`src/main/download/filename.ts`）。不要用 `timestamp.mp4`（参考仓库做法会互相覆盖）。

---

### 2.8 合规边界

`x.com/robots.txt`（通配段）：

```
User-agent: *
Disallow: /
Crawl-delay: 1
```

`video.twimg.com/robots.txt`：

```
User-agent: *
Disallow: /
```

X ToS（`https://x.com/en/tos` 抓取原文）：

- "you cannot **scrape** the Services without X's express written permission, try to work around any technical limitations we impose…"
- "(NOTE: **crawling or scraping the Services in any form, for any purpose without our prior written consent is expressly prohibited**)"
- "access or search … the Services by any means (automated or otherwise) **other than through our currently available, published interfaces** that are provided by us"

功能边界声明（建议写进 UI/README，非法律意见）：
- 仅处理**用户主动粘贴的单条公开推文**；不提供账号时间线、搜索、批量、定时抓取（`robots.txt` 全站 `Disallow` 的对象是爬虫，用户单次点按不构成抓取，但批量会）。
- 不登录、不要求也不保存 Cookie / Token 凭据；不绕过任何访问控制（敏感/受限内容直接报「不可用」）。
- 不代理下载站资源、不内置任何第三方解析服务；只直连 X 自有 CDN。
- 提示用户自行确认内容版权与二次使用授权。

---

## 3. 推荐实现参数

### 3.1 解析（主进程）

| 项 | 值 |
|---|---|
| Endpoint | `GET https://cdn.syndication.twimg.com/tweet-result?id={id}&lang=en&token=1` |
| 超时 | 15–20 s（实测 ttfb < 1 s） |
| UA | 必须非空。用 Electron 默认 UA 或固定 `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36` |
| 其他头 | `Accept: application/json`；**不要**设 `Origin`/`Referer`；不需要 Cookie |
| 执行位置 | **主进程**（`net.fetch`），不可在渲染进程直连（CORS `ACAO: platform.twitter.com`） |
| 缓存 | 响应 `max-age=60`；应用内可按 id 缓存 60 s |

URL → id 解析（覆盖常见形态）：

```
/^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/(?:[A-Za-z0-9_]{1,20}|i(?:/web)?)\/status(?:es)?\/(\d{1,19})/
```

即支持 `x.com/<user>/status/<id>`、`twitter.com/<user>/status/<id>`、`x.com/i/status/<id>`、`x.com/i/web/status/<id>`，忽略 `?s=20`、`/video/1`、`/photo/1` 后缀；`id` 长度 1–19。

### 3.2 token

```
token = '1'    // 服务端仅校验「非空」；实测 0/x/1/空格 均返回完整 JSON
```

若必须与社区公式一致：`((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '')`（必须用 JS `Number`，不能用 BigInt）。

### 3.3 响应 → 领域模型

```ts
// 判断顺序（严格照此，避免误判）
1. typeof body !== 'object' || body === null        → 解析失败
2. body.__typename === 'TweetTombstone'
     tombstone.text?.text 存在  → DELETED（"推文已被作者删除"）
     tombstone = {}             → UNAVAILABLE（"该内容受保护或含敏感媒体，无法在未登录状态下获取"）
3. body.__typename !== 'Tweet'                      → UNEXPECTED
4. medias = body.mediaDetails ?? []
   过滤 m.type ∈ {'video','animated_gif'} 且 m.video_info?.variants?.length
   为空 → NO_VIDEO（图片/纯文字；纯文字时 mediaDetails 缺失）
5. 每条媒体：
   mp4s = variants.filter(v => v.content_type === 'video/mp4')
   从 URL 解析 /(\d+)x(\d+)/ 得 width/height；height 缺失（异常）则按 bitrate 排序
   排序：height desc → bitrate desc
   hls  = variants.find(v => v.content_type === 'application/x-mpegURL')?.url
   duration = video_info.duration_millis ?? null   // gif 为 undefined
   aspect   = video_info.aspect_ratio ?? null
```

### 3.4 错误映射

| 观测 | 应用内错误码 | 用户文案（中文） |
|---|---|---|
| HTTP 404 `text/html` | `NOT_FOUND` | 推文不存在或链接有误 |
| HTTP 400 `{"error":"Bad request."}` | `BAD_ID` | 推文 ID 格式不正确（应为 1–19 位数字） |
| 200 `{}` | `EMPTY` | 解析失败：接口未返回数据（检查 token 是否为空） |
| 200 `TweetTombstone` + `tombstone.text` | `DELETED` | 推文已被作者删除 |
| 200 `TweetTombstone` + `tombstone:{}` | `UNAVAILABLE` | 内容受保护或含敏感媒体，未登录状态下不可获取 |
| 200 `Tweet` 但无视频媒体 | `NO_VIDEO` | 该推文不含视频 |
| 200 `Tweet` 有 `quoted_tweet.mediaDetails` 视频 | （策略）`QUOTED_ONLY` | 可选：提示「视频在引用推文中」，并提供解析被引推文 |
| 网络超时 / 5xx | `NETWORK` | 网络错误，请重试（可复用 `HttpError.transient` 判定） |

### 3.5 画质策略

- **默认**：每条媒体取 `height` 最大的 mp4（同 height 取 `bitrate` 最大），UI 展示各档（height + 估算体积 = `bitrate/8 × duration_s`）。
- **不提供「HLS 模式」**：实测 HLS 阶梯不高于 mp4，且音频分离，需 ffmpeg 合流，收益为负。仅当某条媒体 **没有 mp4 variant 但有 m3u8** 时，才把 m3u8 交给现有 HLS 会话（该情况未观测到，作为兜底分支保留）。
- `animated_gif`：直接下唯一 mp4（无音轨），文件名仍用 `.mp4`，UI 标注「GIF」。
- 多视频：列表化，逐条选择/下载；顶层 `video` 字段一律忽略。

### 3.6 下载实现（与现有 Downloads 的差异）

现有 `DownloadJob`（`src/main/download/job.ts`）面向 HLS 分片（task 列表 + key 解密 + ffmpeg remux），**不能直接复用**。Twitter 需要一条「单文件直链」通道：

- 先 `HEAD` 或首字节 `Range: bytes=0-0` 拿 `content-length` 与 `accept-ranges`；
- 以 1–4 MB 分块 `Range` 并发/串行拉取，写 `<name>.mp4.part`，记录已写字节，支持暂停/续传（服务端 206 支持）；
- 完成后 `rename` 为最终名，冲突时用 `availableFilePath`；
- 进度事件可复用 `DownloadEvent` 形状（status/progress/bytes），UI 复用 `DownloadBar`；
- 失败重试沿用 `isTransientError`（429/5xx/超时）；`video.twimg.com` 实测无 429，但保留退避。

### 3.7 需要注意的负向信号（不要做）

- 不要用 `quality_links[0]` 式「页面顺序 = 画质」的假设（本仓库参考实现的做法）。
- 不要依赖 `photos.length` 或顶层 `video` 判断是否有视频。
- 不要把 `animated_gif` 当图片跳过。
- 不要重建模 `note_tweet` 正文（接口只给 id，`text` 截断 280 字）。
- 不要在渲染进程直接请求 `cdn.syndication.twimg.com`（CORS）。
- 不要把 `token` 当鉴权参数做校验/重试逻辑。

---

## 4. 未验证 / 推测清单

| 项 | 状态 | 说明 |
|---|---|---|
| 受保护账号推文 | **未验证** | 无可用受保护账号 ID。推测与敏感内容同路径（`200` + `tombstone {}`）或 `404`；错误文案应合并到「不可用」，不要区分。 |
| 转推（retweet） | **未验证** | 未取得真实转推 ID。推测：syndication 按原推内容返回（可能带 `retweeted_tweet`），需要时按 `retweeted_tweet.mediaDetails ?? mediaDetails` 兜底。 |
| note tweet 自带的视频媒体 | **部分验证** | 已验证 `text` 截断 280 字、`note_tweet` 只有 id；带视频的长文样本未取到，`mediaDetails` 是否完整未验证（推测完整，因为媒体与正文分离）。 |
| 仅 m3u8、无 mp4 的推文 | **未验证（未发现）** | 14/14 样本都有 mp4。兜底分支保留即可。 |
| >1080p（4K / HEVC / AV1） | **未验证（未发现）** | 全部样本最高 1920x1080、`avc1`。若未来出现，按 `height` 排序的逻辑天然兼容。 |
| `tweet-result` 的限流阈值 | **未验证** | 20 次（串行+并发）无 429；阈值未知。功能侧加 60 s 缓存与单条请求即可。 |
| 敏感内容判定的边界 | **部分验证** | 3 条空 tombstone 中 1 条 `possibly_sensitive=true`，2 条为 false 但内容敏感。判定应依赖「tombstone 为空」；`possibly_sensitive` 不能作为依据（正常返回的样本全是 false，只有 tombstone 场景见过 true，字段语义不等价于「访客不可见」）。 |
| Electron `net.fetch` 实际发出的头 | **未直接验证** | 用 curl 模拟 Electron UA 通过；Electron 默认 UA 会带 `Electron/x`，实测同形态 UA `200`。若担心，显式设置 UA。 |
| 代理 / 网络模式 | **未验证** | 现有 `fetchResource` 有 `system`/`direct` 两种 `NetworkMode`；Twitter 走哪种未测（建议沿用系统代理，失败时允许切 direct）。 |

---

## 5. 复现命令清单

> 说明：调研用的 `samples/`、`probe.py`、`analyze.py`、`token*.mjs` 已清理（避免把第三方推文正文入库），下面的命令可按需重建。


```bash
# 工作目录
cd /Volumes/MOVESPEED/study/m3u8-agent/.scratch/twitter-video

# 1) token（node）
cat > token.mjs <<'EOF'
const id = process.argv[2]
console.log(id, ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, ''))
EOF
node token.mjs 1927771905756369154      # 输出 "<id> <token>"

# 2) 解析（无需真实 token）
curl -sS "https://cdn.syndication.twimg.com/tweet-result?id=1927771905756369154&lang=en&token=1" | python3 -m json.tool

# 3) token 不校验
curl -sS "https://cdn.syndication.twimg.com/tweet-result?id=1927771905756369154&lang=en"        # {}
curl -sS "https://cdn.syndication.twimg.com/tweet-result?id=1927771905756369154&lang=en&token=x" # 全量

# 4) 批量结构汇总（本文件用的脚本）
python3 analyze.py <id> [<id> ...]

# 5) mp4 下载 + 音轨检查
curl -sS -o /tmp/t.mp4 "https://video.twimg.com/amplify_video/1927770223043837952/vid/avc1/1920x1080/ADobq9PgvdzH0GJG.mp4"
/Volumes/MOVESPEED/study/m3u8-agent/node_modules/@seydx/node-av-ffmpeg-lgpl-darwin-arm64/ffmpeg -hide_banner -i /tmp/t.mp4 2>&1 | grep -E "Duration|Stream"

# 6) Range / 续传
curl -sS -r 8800000- -o /dev/null -D - "https://video.twimg.com/amplify_video/1927770223043837952/vid/avc1/1920x1080/ADobq9PgvdzH0GJG.mp4" | grep -i content-range
```

**关键样本索引**（`samples/`）：

| 样本 ID | 特征 |
|---|---|
| `1927771905756369154` | 1080p mp4 + HLS + note_tweet |
| `1497743032803753990` | 720p 上限、横屏 |
| `1792744751076417813` | 非标准分辨率 848x470、仅 2 档 |
| `1793054150277857513` / `1961497526051185122` | 竖屏 720x1280 / 576x1024 |
| `1845148138358624315` | **2 个视频**、`ext_tw_video` |
| `2130578948488876505` | **4 个视频**，顶层 `video` 只镜像第一条 |
| `2130714089076686983` | 4 个 animated_gif |
| `2120350754926129386` | 单个 animated_gif（无 m3u8、无音轨） |
| `1418667693016711170` | 仅图片（`video_info: {}`） |
| `1845148201042534603` | note_tweet（text 截断 280）+ 引用推文带 2 视频 |
| `2059312764448051555` | X Article，无 mediaDetails |
| `1266821069823975430` | 已删除（tombstone 带文案） |
| `1849381239284797838` / `2022843261554734`* / `1961497524193145080` | 敏感/受限（tombstone `{}`） |

\* 完整 ID：`2023022843261554734`
