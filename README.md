# 奶蛙算卦独立网站

独立网站，不带 muse.ai，浏览器直接打开。前端排盘在浏览器本地运行：八字、星盘、塔罗、六爻。点「AI解读」时，前端把盘面和问题发到后端接口，由 Cloudflare Worker 代理调用 DeepSeek（优先）或豆包自动解读。接口没接通时，页面会明确提示失败，并保留本地模板解读兜底。

**密钥原则：DeepSeek / 豆包密钥只填在 Cloudflare Worker 的环境变量里，绝不写进前端、仓库或 `worker.js`。**

## 文件

- `index.html` — 前端单文件，部署到 GitHub Pages
- `.nojekyll` — GitHub Pages 标记
- `worker.js` — Cloudflare Worker 后端，代理 AI 解读，含频率限制（每 IP 10 分钟最多 10 次）
- `wrangler.toml` — Worker 部署配置（不含密钥）

## 本地预览

```bash
cd ~/workspace/naiwa-divination-site
python3 -m http.server 8000
```

打开 http://localhost:8000 。本地预览时 AI 接口默认是同源 `/api/interpret`，没有后端会提示没接通，本地模板解读照常显示。

## 第一步：前端部署到 GitHub Pages

1. 在 GitHub 新建仓库，例如 `naiwa-divination`（公开仓库免费开 Pages）。
2. 把 `index.html`、`.nojekyll`、`README.md` 上传到仓库根目录。`worker.js` 和 `wrangler.toml` 可以一并放仓库方便管理，但里面不能有密钥。
   用 git 推送：

```bash
cd ~/workspace/naiwa-divination-site
git init
git add index.html .nojekyll README.md worker.js wrangler.toml
git commit -m "奶蛙算卦独立网站"
git branch -M main
git remote add origin https://github.com/<你的GitHub用户名>/naiwa-divination.git
git push -u origin main
```

3. 仓库 Settings → Pages → Build and deployment → Source 选 Deploy from a branch，Branch 选 main / (root)，保存。
4. 等一两分钟，前端网址一般是 `https://<你的GitHub用户名>.github.io/naiwa-divination/`

## 第二步：后端部署到 Cloudflare Worker

任选一种方式。

### 方式 A：Cloudflare 后台粘贴（不用装工具）

1. 登录 Cloudflare → Workers & Pages → Create → Worker，名字例如 `naiwa-ai`。
2. 把 `worker.js` 的全部内容粘贴进编辑器，Deploy。
3. 记下 Worker 地址，例如 `https://naiwa-ai.<你的子域>.workers.dev`，接口完整地址是 `https://naiwa-ai.<你的子域>.workers.dev/api/interpret`。

### 方式 B：命令行 Wrangler

```bash
cd ~/workspace/naiwa-divination-site
npx wrangler login
npx wrangler deploy
```

## 第三步：在 Cloudflare 后台填环境变量（密钥只填这里）

Worker → Settings → Variables and Secrets → Add：

- `DEEPSEEK_API_KEY` = 你的 DeepSeek 密钥（优先用它；类型选 Secret）
- 或 `DOUBAO_API_KEY` = 你的豆包 / 火山方舟密钥（类型选 Secret）
- 两个都填时先试 DeepSeek，失败自动切豆包。

可选变量：

- `DEEPSEEK_MODEL`，默认 `deepseek-chat`
- `DOUBAO_MODEL`，默认 `doubao-seed-2-1-lite-260915`；如果你的火山方舟要用推理接入点 ID，把它填这里
- `ALLOWED_ORIGIN`，例如 `https://<你的GitHub用户名>.github.io`，填了就只允许这个前端域名调用，防止别人盗用接口

命令行填密钥也可以：

```bash
npx wrangler secret put DEEPSEEK_API_KEY
```

填完重新 Deploy 一次 Worker 让变量生效。

## 第四步：把前端接口地址改成 Worker 地址

前端默认接口是同源 `/api/interpret`。GitHub Pages 和 Worker 不同源，必须改成 Worker 完整地址，二选一：

1. **页面里改（每台设备一次）**：打开网站 → 记录 → AI解读接口设置 → 填 `https://naiwa-ai.<你的子域>.workers.dev/api/interpret` → 保存接口地址。只填地址，绝不要填密钥。
2. **代码里改（所有访客默认生效）**：编辑 `index.html`，把 `const DEFAULT_AI_API_URL="/api/interpret";` 改成 Worker 完整地址，再推送到 GitHub。

改完后：排盘 → 点「AI解读」→ 出现 AI 解读正文，并自动存进记录、复制按钮复制的是 AI 版转发文。

## 常见失败提示

- 「AI解读没接通」：后端没部署、接口地址没改对，或 Worker 环境变量没填。本地模板解读还在页面上兜底。
- 「后端还没填密钥」：去 Cloudflare 后台填 `DEEPSEEK_API_KEY` 或 `DOUBAO_API_KEY` 并重新部署。
- 「调用太频繁」：每 IP 10 分钟最多 10 次，歇一会儿再试。
- 「AI 接口调用失败」：检查密钥、模型名、账户余额；豆包还要确认模型服务已开通。

## 验证记录

- 2008-02-02 05:30 → 丁亥、癸丑、壬申、癸卯 ✓
- 2003-07-12（时辰未知）→ 癸未、己未、丙戌 ✓
- 2008-10-01 12:00 → 戊子、辛酉、甲戌、庚午
- 2007-10-10 07:00 → 丁亥、庚戌、丁丑、甲辰；星盘太阳天秤、月亮天秤、上升天秤
